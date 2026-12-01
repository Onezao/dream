/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyPluginAsync } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  MarkAllReadSchema,
  NotificationCenterService,
  NotificationIdParamSchema,
  NotificationInboxQuerySchema,
} from '@topeetop/dream-core';
import { authenticateAndResolveProfile } from '../middlewares/auth.middleware.js';
import { NotificationsController } from '../controllers/NotificationsController.js';

export interface NotificationsRouteOptions {
  notificationCenterService?: NotificationCenterService;
}

export const notificationsRoutes: FastifyPluginAsync<NotificationsRouteOptions> = async (
  fastify,
  options
): Promise<void> => {
  const controller = new NotificationsController({
    notificationCenterService: options?.notificationCenterService,
  });
  const server = fastify.withTypeProvider<ZodTypeProvider>();

  server.addHook('preHandler', authenticateAndResolveProfile);

  server.get(
    '/notifications',
    {
      schema: {
        querystring: NotificationInboxQuerySchema,
      },
    },
    controller.getInbox
  );

  server.post(
    '/notifications/:id/read',
    {
      schema: {
        params: NotificationIdParamSchema,
      },
    },
    controller.markAsRead
  );

  server.post(
    '/notifications/:id/unread',
    {
      schema: {
        params: NotificationIdParamSchema,
      },
    },
    controller.markAsUnread
  );

  server.post(
    '/notifications/read-all',
    {
      schema: {
        body: MarkAllReadSchema.optional(),
      },
    },
    controller.markAllAsRead
  );

  server.get(
    '/notifications/:id/resolve-action',
    {
      schema: {
        params: NotificationIdParamSchema,
      },
    },
    controller.resolveAction
  );
};
