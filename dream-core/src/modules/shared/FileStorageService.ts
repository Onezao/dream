/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl as defaultGetSignedUrl } from '@aws-sdk/s3-request-presigner';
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

export interface FileStorageConfig {
  publicBucket: string;
  privateBucket: string;
  region: string;
  endpoint?: string;
  publicDomain: string;
  forcePathStyle?: boolean;
  accessKeyId?: string;
  secretAccessKey?: string;
}

export type SignedUrlGenerator = (
  client: S3Client,
  command: PutObjectCommand | GetObjectCommand,
  options: { expiresIn: number }
) => Promise<string>;

export interface FileStorageServiceDeps {
  storageConfig: FileStorageConfig;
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
  private readonly storageConfig: FileStorageConfig;
  private readonly getSignedUrlFn: SignedUrlGenerator;
  private readonly fileAccessGuard?: FileAccessGuardPort;
  private readonly now: () => Date;
  private s3Client: S3Client | null;

  constructor(deps: FileStorageServiceDeps) {
    this.storageConfig = deps.storageConfig;
    this.s3Client = deps.s3Client ?? null;
    this.getSignedUrlFn =
      deps.getSignedUrl ??
      ((client, command, options) => defaultGetSignedUrl(client, command, options));
    this.fileAccessGuard = deps.fileAccessGuard;
    this.now = deps.now ?? (() => new Date());
  }

  private getS3Client(): S3Client {
    if (this.s3Client) {
      return this.s3Client;
    }

    const { accessKeyId, secretAccessKey, region, endpoint, forcePathStyle } = this.storageConfig;
    if (!accessKeyId || !secretAccessKey) {
      throw new ApiError(
        'Object storage credentials are not configured',
        503,
        'STORAGE_NOT_CONFIGURED'
      );
    }

    this.s3Client = new S3Client({
      region: region || 'auto',
      endpoint: endpoint || undefined,
      forcePathStyle: forcePathStyle ?? false,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
    });
    return this.s3Client;
  }

  private buildObjectKey(prefix: string, contentType: string): string {
    const dt = this.now();
    const yyyy = String(dt.getUTCFullYear());
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    const ext = resolveExtensionForMime(contentType);
    const cleanPrefix = prefix.replace(/\/+$/, '');
    return `${cleanPrefix}/${yyyy}/${mm}/${dd}/${generateShortUuid()}.${ext}`;
  }

  /**
   * Generates a 300s presigned PUT URL routed to either `publicBucket` or `privateBucket`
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

    const isPrivate = policy.visibility === 'private';
    const bucket = isPrivate ? this.storageConfig.privateBucket : this.storageConfig.publicBucket;
    if (!bucket) {
      throw new ApiError(
        'Target object storage bucket is not configured',
        503,
        'STORAGE_NOT_CONFIGURED'
      );
    }

    const key = this.buildObjectKey(policy.keyPrefix, contentType);
    const client = this.getS3Client();
    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      ContentType: contentType,
    });

    const uploadUrl = await this.getSignedUrlFn(client, command, {
      expiresIn: UPLOAD_URL_TTL_SECONDS,
    });

    const domainBase = this.storageConfig.publicDomain.replace(/\/+$/, '');
    return {
      uploadUrl,
      key,
      isPrivate,
      publicUrl: isPrivate ? null : `${domainBase}/${key}`,
      expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
    };
  }

  /**
   * Generates a 180s presigned GET URL from `privateBucket` for keys under `private/dream/`.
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

    if (
      this.fileAccessGuard &&
      options.actorAccountId &&
      parsed.data.resourceType &&
      parsed.data.resourceId
    ) {
      await this.fileAccessGuard.assertCanRead({
        actorAccountId: options.actorAccountId,
        resourceType: parsed.data.resourceType,
        resourceId: parsed.data.resourceId,
        key: parsed.data.key,
      });
    }

    if (!this.storageConfig.privateBucket) {
      throw new ApiError(
        'Private object storage bucket is not configured',
        503,
        'STORAGE_NOT_CONFIGURED'
      );
    }

    const client = this.getS3Client();
    const command = new GetObjectCommand({
      Bucket: this.storageConfig.privateBucket,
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
