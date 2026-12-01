/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  NotificationCenterService,
  type MarkAllReadInput,
  type NotificationIdParamInput,
  type NotificationInboxQueryInput,
} from '@topeetop/dream-core';
import type { AuthUser } from '../middlewares/auth.middleware.js';

export interface NotificationsControllerDeps {
  notificationCenterService?: NotificationCenterService;
}

/**
 * HTTP controller for M4 Notification Center (`/api/dream/v1/notifications/*`).
 */
export class NotificationsController {
  private readonly notificationCenterService: NotificationCenterService;

  constructor(deps: NotificationsControllerDeps = {}) {
    this.notificationCenterService =
      deps.notificationCenterService ?? new NotificationCenterService();
  }

  private getAuthenticatedAccountId(request: FastifyRequest): string {
    const user = request.user as AuthUser | undefined;
    const accountId = request.identity?.accountId ?? user?.id;
    if (!accountId) {
      throw new ApiError('Authentication token is required', 401, 'UNAUTHORIZED');
    }
    return accountId;
  }

  private getEffectiveRoles(request: FastifyRequest): string[] {
    if (request.identity?.effectiveRoles) {
      return request.identity.effectiveRoles;
    }
    const user = request.user as AuthUser | undefined;
    return Array.isArray(user?.roles) ? user.roles : [];
  }

  getInbox = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const accountId = this.getAuthenticatedAccountId(request);
    const query = (request.query ?? {}) as Partial<NotificationInboxQueryInput>;
    const data = await this.notificationCenterService.getInbox(accountId, query);
    return reply.status(200).send({ data });
  };

  markAsRead = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const accountId = this.getAuthenticatedAccountId(request);
    const params = request.params as NotificationIdParamInput;
    const data = await this.notificationCenterService.markAsRead(params.id, accountId);
    return reply.status(200).send({ data });
  };

  markAsUnread = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const accountId = this.getAuthenticatedAccountId(request);
    const params = request.params as NotificationIdParamInput;
    const data = await this.notificationCenterService.markAsUnread(params.id, accountId);
    return reply.status(200).send({ data });
  };

  markAllAsRead = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const accountId = this.getAuthenticatedAccountId(request);
    const body = (request.body ?? {}) as MarkAllReadInput;
    const data = await this.notificationCenterService.markAllAsRead(accountId, body);
    return reply.status(200).send({ data });
  };

  resolveAction = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const accountId = this.getAuthenticatedAccountId(request);
    const effectiveRoles = this.getEffectiveRoles(request);
    const params = request.params as NotificationIdParamInput;
    const data = await this.notificationCenterService.resolveAction(
      params.id,
      accountId,
      effectiveRoles
    );
    return reply.status(200).send({ data });
  };
}
