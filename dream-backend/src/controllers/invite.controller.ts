/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError, CacheServiceFactory } from '@topeetop/shared-core';
import { telemetryContext } from '@topeetop/telemetry-core';
import {
  AuthAccountPort,
  AuthSignupPort,
  InviteActor,
  InviteLinkService,
  InviteRegistrationOrchestrator,
  StaffRoleInvalidationPort,
} from '@topeetop/dream-core';
import { AuthAccountAdapter } from '../adapters/authAccount.adapter.js';
import type { AuthUser } from '../middlewares/auth.middleware.js';
import {
  assertPasswordComplexity,
  assertValidNickname,
} from '../plugins/dreamValidation.service.js';

export interface InviteRateLimitCache {
  incr(key: string, ttlSeconds?: number): Promise<number>;
}

export interface InviteControllerDeps {
  inviteLinkService?: InviteLinkService;
  inviteRegistrationOrchestrator?: InviteRegistrationOrchestrator;
  authAccountPort?: AuthAccountPort;
  authSignupPort?: AuthSignupPort;
  staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  rateLimitCache?: InviteRateLimitCache;
}

const PUBLIC_CHECK_LIMIT_PER_MIN = 60;
const PUBLIC_REGISTER_LIMIT_PER_MIN = 10;

function createDefaultRateLimitCache(): InviteRateLimitCache {
  return CacheServiceFactory.create({
    driver: process.env.CACHE_DRIVER === 'redis' ? 'redis' : 'memory',
    redisUrl: process.env.REDIS_URL,
  });
}

export class InviteController {
  private readonly inviteLinkService: InviteLinkService;
  private readonly inviteRegistrationOrchestrator: InviteRegistrationOrchestrator;
  private readonly rateLimitCache: InviteRateLimitCache;

  constructor(deps: InviteControllerDeps = {}) {
    const authAccountPort = deps.authAccountPort ?? new AuthAccountAdapter();

    this.inviteLinkService =
      deps.inviteLinkService ??
      new InviteLinkService({
        authAccountPort,
      });

    this.inviteRegistrationOrchestrator =
      deps.inviteRegistrationOrchestrator ??
      new InviteRegistrationOrchestrator({
        authAccountPort,
        authSignupPort: deps.authSignupPort,
        staffRoleInvalidationPort: deps.staffRoleInvalidationPort,
      });

    this.rateLimitCache = deps.rateLimitCache ?? createDefaultRateLimitCache();
  }

  private resolveTraceId(request: FastifyRequest): string | undefined {
    const fromContext = telemetryContext.getTraceId();
    if (fromContext) {
      return fromContext;
    }
    const header = request.headers['x-trace-id'];
    return typeof header === 'string' && header ? header : request.id;
  }

  private async enforceRateLimit(
    request: FastifyRequest,
    keyPrefix: string,
    limit: number
  ): Promise<void> {
    const ip = (request.ip || 'unknown').trim();
    const key = `${keyPrefix}:${ip}`;
    const count = await this.rateLimitCache.incr(key, 60);
    if (count > limit) {
      throw new ApiError('Too many requests', 429, 'RATE_LIMIT_EXCEEDED');
    }
  }

  private resolveInviteActor(request: FastifyRequest): InviteActor {
    const user = request.user as AuthUser | undefined;
    if (!user?.id) {
      throw new ApiError('Authentication token is required', 401, 'UNAUTHORIZED');
    }

    const effectiveRoles = request.identity?.effectiveRoles ?? [];
    if (effectiveRoles.includes('admin')) {
      return {
        accountId: user.id,
        role: 'admin',
        monitorProfileId: request.identity?.monitorProfile?.id ?? null,
      };
    }

    if (effectiveRoles.includes('monitor')) {
      return {
        accountId: user.id,
        role: 'monitor',
        monitorProfileId: request.identity?.monitorProfile?.id ?? null,
      };
    }

    throw new ApiError('Insufficient permissions', 403, 'FORBIDDEN');
  }

  // ==========================================
  // Public endpoints (rate-limited, no internalNote leak)
  // ==========================================

  inspectInvitePublic = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    await this.enforceRateLimit(request, 'rl:public_invite_check', PUBLIC_CHECK_LIMIT_PER_MIN);
    const { token } = request.params as { token: string };
    const result = await this.inviteLinkService.inspectInviteTokenPublic(token);
    return reply.status(200).send({
      valid: result.valid,
      status: result.status,
      targetRoleHint: result.targetRoleHint,
      defaultLocale: result.defaultLocale,
    });
  };

  registerWithInvite = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    await this.enforceRateLimit(request, 'rl:public_invite_reg', PUBLIC_REGISTER_LIMIT_PER_MIN);
    const { token } = request.params as { token: string };
    const rawBody = (request.body ?? {}) as Record<string, unknown>;
    const normalizedBody: Record<string, unknown> = {
      ...rawBody,
      nickname: assertValidNickname(rawBody.nickname),
    };
    if (typeof normalizedBody.password === 'string') {
      assertPasswordComplexity(normalizedBody.password);
    }
    const data = await this.inviteRegistrationOrchestrator.registerWithInvite(
      token,
      normalizedBody,
      this.resolveTraceId(request)
    );
    return reply.status(201).send(data);
  };

  // ==========================================
  // Staff endpoints (admin / monitor)
  // ==========================================

  listInvites = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.resolveInviteActor(request);
    const data = await this.inviteLinkService.listInviteLinks(actor, request.query);
    return reply.status(200).send({ data });
  };

  createInvite = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.resolveInviteActor(request);
    const data = await this.inviteLinkService.createInviteLink(
      actor,
      request.body,
      this.resolveTraceId(request)
    );
    return reply.status(201).send({ data });
  };

  updateInviteNote = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.resolveInviteActor(request);
    const { id } = request.params as { id: string };
    const data = await this.inviteLinkService.updateInternalNote(
      actor,
      id,
      request.body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  revokeInvite = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.resolveInviteActor(request);
    const { id } = request.params as { id: string };
    const data = await this.inviteLinkService.revokeInviteLink(
      actor,
      id,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };
}
