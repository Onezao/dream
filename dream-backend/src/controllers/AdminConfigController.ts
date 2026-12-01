/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { telemetryContext } from '@topeetop/telemetry-core';
import { SystemConfigService, UpdateSystemConfigInput } from '@topeetop/dream-core';
import { AuthUser } from '../middlewares/auth.middleware.js';

export interface AdminConfigControllerDeps {
  systemConfigService?: SystemConfigService;
}

export class AdminConfigController {
  private readonly service: SystemConfigService;

  constructor(deps: AdminConfigControllerDeps = {}) {
    this.service = deps.systemConfigService ?? new SystemConfigService();
  }

  private getAuthenticatedUser(request: FastifyRequest): AuthUser {
    const user = request.user as AuthUser | undefined;
    if (!user?.id) {
      throw new ApiError('Authentication token is required', 401, 'UNAUTHORIZED');
    }
    return user;
  }

  private resolveTraceId(request: FastifyRequest): string | undefined {
    const fromContext = telemetryContext.getTraceId();
    if (fromContext) {
      return fromContext;
    }
    const header = request.headers['x-trace-id'];
    return typeof header === 'string' && header ? header : request.id;
  }

  listConfigs = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    this.getAuthenticatedUser(request);
    const data = await this.service.listConfigs();
    return reply.status(200).send({ data });
  };

  updateConfig = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const params = request.params as { key: string };
    const body = request.body as UpdateSystemConfigInput;
    const data = await this.service.updateMutableConfig(
      params.key,
      body.valueJson,
      body.reason,
      user.id,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };
}
