/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { ApiError, generateShortUuid } from '@topeetop/shared-core';
import {
  CreateFileUploadUrlSchema,
  CreatePrivateReadUrlSchema,
  FILE_BIZ_POLICY_MAP,
  FileAccessGuardPort,
  FileUploadUrlDto,
  PrivateReadUrlDto,
  PrivateResourceType,
} from './shared.types.js';

type AwsS3Module = typeof import('@aws-sdk/client-s3');
let awsS3ModulePromise: Promise<AwsS3Module> | null = null;
function loadAwsS3Module(): Promise<AwsS3Module> {
  awsS3ModulePromise ??= import('@aws-sdk/client-s3');
  return awsS3ModulePromise;
}

export interface BucketStorageConfig {
  bucket: string;
  region: string;
  endpoint?: string;
  forcePathStyle?: boolean;
  accessKeyId?: string;
  secretAccessKey?: string;
}

export interface DualBucketFileStorageConfig {
  public: BucketStorageConfig & { publicDomain: string };
  private?: BucketStorageConfig;
  allowSameBucketForTest?: boolean;
}

export interface LegacyFileStorageConfig {
  publicBucket: string;
  privateBucket: string;
  region: string;
  endpoint?: string;
  publicDomain: string;
  forcePathStyle?: boolean;
  accessKeyId?: string;
  secretAccessKey?: string;
}

export type FileStorageConfig = DualBucketFileStorageConfig | LegacyFileStorageConfig;

export type SignedUrlGenerator = (
  client: S3Client,
  command: PutObjectCommand | GetObjectCommand,
  options: { expiresIn: number }
) => Promise<string>;

export interface FileStorageServiceDeps {
  storageConfig: FileStorageConfig;
  publicS3Client?: S3Client;
  privateS3Client?: S3Client;
  s3Client?: S3Client;
  getSignedUrl?: SignedUrlGenerator;
  fileAccessGuard?: FileAccessGuardPort;
  now?: () => Date;
}

export interface CreatePrivateReadUrlOptions {
  actorAccountId?: string;
  resourceType?: PrivateResourceType;
  resourceId?: string;
}

interface ResolvedBucketConfigs {
  publicConfig: BucketStorageConfig & { publicDomain: string };
  privateConfig: BucketStorageConfig | null;
  allowSameBucketForTest: boolean;
  isDualConfig: boolean;
}

function resolveBucketConfigs(storageConfig: FileStorageConfig): ResolvedBucketConfigs {
  if ('public' in storageConfig) {
    return {
      publicConfig: storageConfig.public,
      privateConfig: storageConfig.private ?? null,
      allowSameBucketForTest: Boolean(storageConfig.allowSameBucketForTest),
      isDualConfig: true,
    };
  }

  return {
    publicConfig: {
      bucket: storageConfig.publicBucket,
      region: storageConfig.region,
      endpoint: storageConfig.endpoint,
      forcePathStyle: storageConfig.forcePathStyle,
      accessKeyId: storageConfig.accessKeyId,
      secretAccessKey: storageConfig.secretAccessKey,
      publicDomain: storageConfig.publicDomain,
    },
    privateConfig: storageConfig.privateBucket
      ? {
          bucket: storageConfig.privateBucket,
          region: storageConfig.region,
          endpoint: storageConfig.endpoint,
          forcePathStyle: storageConfig.forcePathStyle,
          accessKeyId: storageConfig.accessKeyId,
          secretAccessKey: storageConfig.secretAccessKey,
        }
      : null,
    allowSameBucketForTest: true,
    isDualConfig: false,
  };
}

/**
 * Normalizes S3/COS endpoints by stripping trailing slashes and removing a redundant
 * leading `<bucket>.` host prefix when virtual-hosted style (`!forcePathStyle`) is used.
 */
export function normalizeS3Endpoint(
  endpoint: string | undefined,
  bucket: string,
  forcePathStyle: boolean
): string | undefined {
  const trimmed = endpoint?.trim();
  if (!trimmed) {
    return undefined;
  }

  const url = new URL(trimmed);
  if (!forcePathStyle && bucket) {
    const bucketPrefix = `${bucket.toLowerCase()}.`;
    if (url.hostname.toLowerCase().startsWith(bucketPrefix)) {
      url.hostname = url.hostname.slice(bucketPrefix.length);
    }
  }

  const cleanPath = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '');
  return `${url.protocol}//${url.host}${cleanPath}`;
}

const UPLOAD_URL_TTL_SECONDS = 300;
const PRIVATE_READ_URL_TTL_SECONDS = 180;

const MIME_EXTENSION_MAP: Record<string, string> = {
  'image/webp': 'webp',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'video/mp4': 'mp4',
  'application/pdf': 'pdf',
};

function resolveExtensionForMime(mimeType: string): string {
  return MIME_EXTENSION_MAP[mimeType] ?? 'bin';
}

/**
 * Dual-bucket S3/R2 object storage presign service enforcing public vs private bucket isolation,
 * per-bizType MIME/size policies, and private key prefix validation.
 */
export class FileStorageService {
  private readonly publicConfig: BucketStorageConfig & { publicDomain: string };
  private readonly privateConfig: BucketStorageConfig | null;
  private readonly getSignedUrlFn: SignedUrlGenerator;
  private readonly fileAccessGuard?: FileAccessGuardPort;
  private readonly now: () => Date;
  private publicS3Client: S3Client | null;
  private privateS3Client: S3Client | null;

  constructor(deps: FileStorageServiceDeps) {
    const resolved = resolveBucketConfigs(deps.storageConfig);
    if (
      resolved.isDualConfig &&
      resolved.privateConfig?.bucket &&
      resolved.publicConfig.bucket === resolved.privateConfig.bucket &&
      !resolved.allowSameBucketForTest
    ) {
      throw new ApiError(
        'Public and private storage buckets must be distinct',
        500,
        'STORAGE_BUCKET_CONFLICT'
      );
    }

    this.publicConfig = resolved.publicConfig;
    this.privateConfig = resolved.privateConfig;
    this.publicS3Client = deps.publicS3Client ?? deps.s3Client ?? null;
    this.privateS3Client = deps.privateS3Client ?? deps.s3Client ?? null;
    this.getSignedUrlFn =
      deps.getSignedUrl ??
      (async (client, command, options) => {
        const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
        return getSignedUrl(client, command, options);
      });
    this.fileAccessGuard = deps.fileAccessGuard;
    this.now = deps.now ?? (() => new Date());
  }

  private async getS3ClientFor(visibility: 'public' | 'private'): Promise<S3Client> {
    const existing = visibility === 'private' ? this.privateS3Client : this.publicS3Client;
    if (existing) {
      return existing;
    }

    const cfg = visibility === 'private' ? this.privateConfig : this.publicConfig;
    if (!cfg || !cfg.bucket || !cfg.accessKeyId || !cfg.secretAccessKey) {
      throw new ApiError(
        'Object storage credentials are not configured',
        503,
        'STORAGE_NOT_CONFIGURED'
      );
    }

    const { S3Client } = await loadAwsS3Module();
    const client = new S3Client({
      region: cfg.region || 'auto',
      endpoint: normalizeS3Endpoint(cfg.endpoint, cfg.bucket, Boolean(cfg.forcePathStyle)),
      forcePathStyle: cfg.forcePathStyle ?? false,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
    });

    if (visibility === 'private') {
      this.privateS3Client = client;
    } else {
      this.publicS3Client = client;
    }
    return client;
  }

  private buildObjectKey(prefix: string, contentType: string): string {
    const dt = this.now();
    const yyyy = String(dt.getUTCFullYear());
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    const ext = resolveExtensionForMime(contentType);
    const cleanPrefix = prefix.replace(/\/+$/, '');
    return `${cleanPrefix}/${yyyy}${mm}/${dd}/${generateShortUuid()}.${ext}`;
  }

  /**
   * Generates a 300s presigned PUT URL routed to either `public` or `private` bucket/client
   * according to `FILE_BIZ_POLICY_MAP`.
   */
  async createUploadUrl(_accountId: string, rawInput: unknown): Promise<FileUploadUrlDto> {
    const parsed = CreateFileUploadUrlSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const { bizType, contentType, fileSizeBytes } = parsed.data;
    const policy = FILE_BIZ_POLICY_MAP[bizType];

    if (!policy.allowedMimeTypes.includes(contentType)) {
      throw new ApiError(
        `Unsupported content type '${contentType}' for bizType '${bizType}'`,
        400,
        'UNSUPPORTED_FILE_TYPE'
      );
    }

    if (fileSizeBytes > policy.maxSizeBytes) {
      throw new ApiError(
        `File size ${fileSizeBytes} exceeds limit of ${policy.maxSizeBytes} bytes for bizType '${bizType}'`,
        400,
        'FILE_SIZE_EXCEEDED'
      );
    }

    const visibility = policy.visibility;
    const isPrivate = visibility === 'private';
    const targetConfig = isPrivate ? this.privateConfig : this.publicConfig;
    const bucket = targetConfig?.bucket;
    if (!bucket) {
      throw new ApiError(
        'Target object storage bucket is not configured',
        503,
        'STORAGE_NOT_CONFIGURED'
      );
    }

    const key = this.buildObjectKey(policy.keyPrefix, contentType);
    const client = await this.getS3ClientFor(visibility);
    const { PutObjectCommand } = await loadAwsS3Module();
    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      ContentType: contentType,
    });

    const uploadUrl = await this.getSignedUrlFn(client, command, {
      expiresIn: UPLOAD_URL_TTL_SECONDS,
    });

    const domainBase = this.publicConfig.publicDomain.replace(/\/+$/, '');
    return {
      uploadUrl,
      key,
      isPrivate,
      publicUrl: isPrivate ? null : `${domainBase}/${key}`,
      expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
    };
  }

  /**
   * Generates a 180s presigned GET URL from `private` bucket/client for keys under `private/dream/`.
   */
  async createPrivateReadUrl(
    key: string,
    options: CreatePrivateReadUrlOptions = {}
  ): Promise<PrivateReadUrlDto> {
    const parsed = CreatePrivateReadUrlSchema.safeParse({
      key,
      resourceType: options.resourceType,
      resourceId: options.resourceId,
    });

    if (!parsed.success) {
      throw new ApiError(
        'Invalid private object key',
        400,
        'INVALID_PRIVATE_KEY',
        parsed.error.flatten()
      );
    }

    if (this.fileAccessGuard) {
      if (!options.actorAccountId || !parsed.data.resourceType || !parsed.data.resourceId) {
        throw new ApiError('Access to private file is forbidden', 403, 'FORBIDDEN');
      }
      await this.fileAccessGuard.assertCanRead({
        actorAccountId: options.actorAccountId,
        resourceType: parsed.data.resourceType,
        resourceId: parsed.data.resourceId,
        key: parsed.data.key,
      });
    }

    if (!this.privateConfig?.bucket) {
      throw new ApiError(
        'Private object storage bucket is not configured',
        503,
        'STORAGE_NOT_CONFIGURED'
      );
    }

    const client = await this.getS3ClientFor('private');
    const { GetObjectCommand } = await loadAwsS3Module();
    const command = new GetObjectCommand({
      Bucket: this.privateConfig.bucket,
      Key: parsed.data.key,
    });

    const readUrl = await this.getSignedUrlFn(client, command, {
      expiresIn: PRIVATE_READ_URL_TTL_SECONDS,
    });

    return {
      readUrl,
      key: parsed.data.key,
      expiresInSeconds: PRIVATE_READ_URL_TTL_SECONDS,
    };
  }
}
