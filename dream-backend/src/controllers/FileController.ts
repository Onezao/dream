/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  CreatePrivateReadUrlInput,
  FileAccessGuardPort,
  FileStorageService,
} from '@topeetop/dream-core';
import { getConfig } from '../config/env.config.js';
import { AuthUser } from '../middlewares/auth.middleware.js';

export interface FileControllerDeps {
  fileStorageService?: FileStorageService;
  fileAccessGuard?: FileAccessGuardPort;
}

const DEFAULT_FAIL_CLOSED_GUARD: FileAccessGuardPort = {
  async assertCanRead(): Promise<void> {
    throw new ApiError('Access to private file is forbidden', 403, 'FORBIDDEN');
  },
};

export function createDefaultFileStorageService(config = getConfig()): FileStorageService {
  return new FileStorageService({
    storageConfig: {
      public: {
        bucket: config.S3_PUB_BUCKET,
        region: config.S3_PUB_REGION,
        endpoint: config.S3_PUB_ENDPOINT,
        publicDomain: config.S3_PUB_PUBLIC_DOMAIN,
        forcePathStyle: config.S3_PUB_FORCE_PATH_STYLE,
        accessKeyId: config.S3_PUB_ACCESS_KEY_ID,
        secretAccessKey: config.S3_PUB_SECRET_ACCESS_KEY,
      },
      private: config.S3_PRI_BUCKET
        ? {
            bucket: config.S3_PRI_BUCKET,
            region: config.S3_PRI_REGION,
            endpoint: config.S3_PRI_ENDPOINT,
            forcePathStyle: config.S3_PRI_FORCE_PATH_STYLE,
            accessKeyId: config.S3_PRI_ACCESS_KEY_ID,
            secretAccessKey: config.S3_PRI_SECRET_ACCESS_KEY,
          }
        : undefined,
      allowSameBucketForTest: config.NODE_ENV !== 'production',
    },
  });
}

export class FileController {
  private readonly fileAccessGuard: FileAccessGuardPort;
  private readonly fileStorageService: FileStorageService;

  constructor(deps: FileControllerDeps = {}) {
    this.fileAccessGuard = deps.fileAccessGuard ?? DEFAULT_FAIL_CLOSED_GUARD;
    this.fileStorageService = deps.fileStorageService ?? createDefaultFileStorageService();
  }

  private getAuthenticatedUser(request: FastifyRequest): AuthUser {
    const user = request.user as AuthUser | undefined;
    if (!user?.id) {
      throw new ApiError('Authentication token is required', 401, 'UNAUTHORIZED');
    }
    return user;
  }

  createUploadUrl = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const data = await this.fileStorageService.createUploadUrl(user.id, request.body);
    return reply.status(200).send({ data });
  };

  createReadUrl = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const body = request.body as CreatePrivateReadUrlInput;

    if (!body.resourceType || !body.resourceId) {
      throw new ApiError('Access to private file is forbidden', 403, 'FORBIDDEN');
    }

    await this.fileAccessGuard.assertCanRead({
      actorAccountId: user.id,
      resourceType: body.resourceType,
      resourceId: body.resourceId,
      key: body.key,
    });

    const data = await this.fileStorageService.createPrivateReadUrl(body.key, {
      actorAccountId: user.id,
      resourceType: body.resourceType,
      resourceId: body.resourceId,
    });

    return reply.status(200).send({ data });
  };
}
