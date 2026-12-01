/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyPluginAsync } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  CreateFileUploadUrlSchema,
  CreatePrivateReadUrlSchema,
  FileAccessGuardPort,
  FileStorageService,
} from '@topeetop/dream-core';
import { authenticateAndResolveProfile } from '../middlewares/auth.middleware.js';
import { FileController } from '../controllers/FileController.js';

export interface FilesRouteOptions {
  fileStorageService?: FileStorageService;
  fileAccessGuard?: FileAccessGuardPort;
}

export const filesRoutes: FastifyPluginAsync<FilesRouteOptions> = async (
  fastify,
  options
): Promise<void> => {
  const controller = new FileController({
    fileStorageService: options?.fileStorageService,
    fileAccessGuard: options?.fileAccessGuard,
  });
  const server = fastify.withTypeProvider<ZodTypeProvider>();

  server.addHook('preHandler', authenticateAndResolveProfile);

  server.post(
    '/files/upload-url',
    {
      schema: {
        body: CreateFileUploadUrlSchema,
      },
    },
    controller.createUploadUrl
  );

  server.post(
    '/files/read-url',
    {
      schema: {
        body: CreatePrivateReadUrlSchema,
      },
    },
    controller.createReadUrl
  );
};
