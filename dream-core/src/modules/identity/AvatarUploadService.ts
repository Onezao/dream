/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { S3Client } from '@aws-sdk/client-s3';
import { ApiError } from '@topeetop/shared-core';
import { FileStorageService } from '../shared/FileStorageService.js';
import { AvatarUploadUrlDto, RequestAvatarUploadUrlSchema } from './identity.types.js';

export interface AvatarStorageConfig {
  bucket: string;
  region: string;
  endpoint: string;
  publicDomain: string;
  forcePathStyle?: boolean;
  accessKeyId?: string;
  secretAccessKey?: string;
}

export type AvatarUploadServiceDeps =
  | {
      fileStorageService: FileStorageService;
    }
  | {
      storageConfig: AvatarStorageConfig;
      presignPutUrl?: (key: string, contentType: string, expiresInSeconds: number) => Promise<string>;
      now?: () => Date;
    };

export class AvatarUploadService {
  private readonly fileStorageService: FileStorageService;

  constructor(deps: AvatarUploadServiceDeps) {
    if ('fileStorageService' in deps) {
      this.fileStorageService = deps.fileStorageService;
      return;
    }

    const { storageConfig, presignPutUrl, now } = deps;
    this.fileStorageService = new FileStorageService({
      storageConfig: {
        public: {
          bucket: storageConfig.bucket,
          region: storageConfig.region,
          endpoint: storageConfig.endpoint,
          publicDomain: storageConfig.publicDomain,
          forcePathStyle: storageConfig.forcePathStyle,
          accessKeyId: storageConfig.accessKeyId,
          secretAccessKey: storageConfig.secretAccessKey,
        },
      },
      publicS3Client: presignPutUrl ? ({} as S3Client) : undefined,
      getSignedUrl: presignPutUrl
        ? async (_client, command, options) => {
            const key = command.input.Key ?? '';
            const contentType =
              'ContentType' in command.input && command.input.ContentType
                ? command.input.ContentType
                : 'image/webp';
            return presignPutUrl(key, contentType, options.expiresIn);
          }
        : undefined,
      now,
    });
  }

  /**
   * Generates a 300s S3 presigned PUT URL locked to `image/webp` for cropped browser avatar uploads.
   */
  async createAvatarUploadUrl(accountId: string, rawInput: unknown): Promise<AvatarUploadUrlDto> {
    const parsed = RequestAvatarUploadUrlSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const dto = await this.fileStorageService.createUploadUrl(accountId, {
      bizType: 'account_avatar',
      contentType: parsed.data.contentType,
      fileSizeBytes: parsed.data.fileSizeBytes,
    });

    return {
      uploadUrl: dto.uploadUrl,
      key: dto.key,
      publicUrl: dto.publicUrl ?? '',
      expiresInSeconds: dto.expiresInSeconds,
    };
  }
}
