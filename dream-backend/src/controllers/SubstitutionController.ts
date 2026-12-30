/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  SubstitutionService,
  type AttendanceActorContext,
  type GroupPauseInput,
  type OneStepSubstitutionInput,
} from '@topeetop/dream-core';
import type { AuthUser } from '../middlewares/auth.middleware.js';

export interface SubstitutionControllerDeps {
  substitutionService?: SubstitutionService;
}

export interface SubstitutionCandidatesQuery {
  timeslotIds: string | string[];
  keyword?: string;
}

export interface AssignTicketBody {
  subTeacherId: string;
  attribution?: 'TEACHER_REASON' | 'ADMIN_ADJUST';
  reason?: string;
  confirmPostStart?: boolean;
}

export interface RevokeTicketBody {
  reason: string;
  confirmPostStart?: boolean;
}

export interface PendingReleaseBody {
  timeslotId?: string;
  timeslotIds?: string[];
  reason?: string;
}

/**
 * HTTP controller for M3B substitute candidate ranking, one-step substitution, and ticket assignment/revocation.
 */
export class SubstitutionController {
  private readonly substitutionService: SubstitutionService;

  constructor(deps: SubstitutionControllerDeps = {}) {
    this.substitutionService = deps.substitutionService ?? new SubstitutionService();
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

  private buildActor(request: FastifyRequest): AttendanceActorContext {
    const accountId = this.getAuthenticatedAccountId(request);
    const roles = this.getEffectiveRoles(request);
    const user = request.user as AuthUser | undefined;
    const monitorProfileId = request.identity?.monitorProfile?.id ?? null;
    const teacherProfileId = request.identity?.teacherProfile?.id ?? null;
    const accountName =
      request.identity?.adminAccount?.displayName ??
      request.identity?.monitorProfile?.displayName ??
      request.identity?.teacherProfile?.displayName ??
      user?.email ??
      accountId;

    if (roles.includes('admin')) {
      return {
        accountId,
        accountName,
        role: 'ADMIN',
        monitorProfileId,
        teacherProfileId,
      };
    }
    if (roles.includes('monitor')) {
      return {
        accountId,
        accountName,
        role: 'MONITOR',
        monitorProfileId,
        teacherProfileId,
      };
    }
    if (roles.includes('teacher')) {
      return {
        accountId,
        accountName,
        role: 'TEACHER',
        monitorProfileId,
        teacherProfileId,
      };
    }
    return {
      accountId,
      accountName,
      role: 'PARENT',
      monitorProfileId: null,
      teacherProfileId: null,
      studentProfileIds: request.currentProfileId ? [request.currentProfileId] : undefined,
    };
  }

  getCandidates = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const query = (request.query ?? {}) as SubstitutionCandidatesQuery;
    const rawIds = Array.isArray(query.timeslotIds)
      ? query.timeslotIds
      : String(query.timeslotIds ?? '')
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean);

    const result = await this.substitutionService.findCandidateTeachers(
      {
        timeslotIds: rawIds,
        keyword: query.keyword,
      },
      actor
    );
    reply.status(200).send(result);
  };

  executeOneStep = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = request.body as OneStepSubstitutionInput;
    const result = await this.substitutionService.executeOneStep(body, actor);
    reply.status(200).send(result);
  };

  assignTicket = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const params = request.params as { id: string };
    const body = request.body as AssignTicketBody;
    const result = await this.substitutionService.assignTicket(
      {
        ticketId: params.id,
        subTeacherId: body.subTeacherId,
        attribution: body.attribution,
        reason: body.reason,
        confirmPostStart: body.confirmPostStart,
      },
      actor
    );
    reply.status(200).send(result);
  };

  revokeTicket = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const params = request.params as { id: string };
    const body = request.body as RevokeTicketBody;
    const result = await this.substitutionService.revokeSubstitution(
      {
        ticketId: params.id,
        reason: body.reason,
        confirmPostStart: body.confirmPostStart,
      },
      actor
    );
    reply.status(200).send(result);
  };

  releasePendingTimeslot = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = (request.body ?? {}) as PendingReleaseBody;
    const rawIds = [
      ...(typeof body.timeslotId === 'string' && body.timeslotId.trim().length > 0
        ? [body.timeslotId.trim()]
        : []),
      ...(Array.isArray(body.timeslotIds)
        ? body.timeslotIds
            .map((id) => (typeof id === 'string' ? id.trim() : ''))
            .filter((id) => id.length > 0)
        : []),
    ];
    const timeslotIds = Array.from(new Set(rawIds));
    const result = await this.substitutionService.releasePendingTimeslots(
      { timeslotIds, reason: body.reason },
      actor
    );
    reply.status(200).send({
      timeslotId: result.timeslotId,
      ticketId: result.ticketId,
      timeslotIds: result.timeslotIds,
      ticketIds: result.ticketIds,
      releasedCount: result.releasedCount,
      operationRecordId: result.operationRecordId,
    });
  };

  pauseGroupTimeslots = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = request.body as GroupPauseInput;
    const result = await this.substitutionService.pauseGroupTimeslots(body, actor);
    reply.status(200).send(result);
  };
}
