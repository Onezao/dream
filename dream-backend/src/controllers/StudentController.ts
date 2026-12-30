/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { telemetryContext } from '@topeetop/telemetry-core';
import {
  EntityDisplayCacheService,
  ListStudentsByRoleOptions,
  parseCanonicalNickname,
  StudentArchiveClassCleanupAdapter,
  StudentArchivePropagationPort,
  StudentActor,
  StudentActorRole,
  StudentAssetCheckPort,
  StudentLifecycleService,
  StudentProfileService,
  StaffAccountCheckPort,
  SystemConfigService,
  TeacherStudentAccessPort,
  TrialStudentService,
} from '@topeetop/dream-core';
import type { AuthUser } from '../middlewares/auth.middleware.js';
import { AuthStaffAccountCheckAdapter } from '../adapters/authAccount.adapter.js';

export interface StudentControllerDeps {
  studentProfileService?: StudentProfileService;
  trialStudentService?: TrialStudentService;
  studentLifecycleService?: StudentLifecycleService;
  staffAccountCheckPort?: StaffAccountCheckPort;
  teacherStudentAccessPort?: TeacherStudentAccessPort;
  systemConfigService?: SystemConfigService;
  studentAssetCheckPort?: StudentAssetCheckPort;
  studentArchivePropagationPort?: StudentArchivePropagationPort;
  entityDisplayCacheService?: EntityDisplayCacheService;
}

export class StudentController {
  private readonly profileService: StudentProfileService;
  private readonly trialService: TrialStudentService;
  private readonly lifecycleService: StudentLifecycleService;

  constructor(deps: StudentControllerDeps = {}) {
    this.profileService =
      deps.studentProfileService ??
      new StudentProfileService({
        teacherStudentAccessPort: deps.teacherStudentAccessPort,
        systemConfigService: deps.systemConfigService,
        entityDisplayCacheService: deps.entityDisplayCacheService,
      });

    this.trialService =
      deps.trialStudentService ??
      new TrialStudentService({
        staffAccountCheckPort: deps.staffAccountCheckPort ?? new AuthStaffAccountCheckAdapter(),
      });

    this.lifecycleService =
      deps.studentLifecycleService ??
      new StudentLifecycleService({
        studentAssetCheckPort: deps.studentAssetCheckPort,
        studentArchivePropagationPort:
          deps.studentArchivePropagationPort ?? new StudentArchiveClassCleanupAdapter(),
      });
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

  private buildActor(request: FastifyRequest, role: StudentActorRole): StudentActor {
    const user = this.getAuthenticatedUser(request);
    return {
      accountId: user.id,
      role,
      monitorProfileId: request.identity?.monitorProfile?.id,
      teacherProfileId: request.identity?.teacherProfile?.id,
    };
  }

  listParentStudents = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request, 'parent');
    const query = (request.query ?? {}) as { includeArchived?: string | boolean };
    const includeArchivedPaused =
      query.includeArchived === true || query.includeArchived === 'true';
    const data = await this.profileService.listByRole(actor, { includeArchivedPaused });
    return reply.status(200).send({ data });
  };

  createParentStudent = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const data = await this.profileService.createOfficialProfile(
      user.id,
      request.body,
      this.resolveTraceId(request)
    );
    return reply.status(201).send({ data });
  };

  checkNicknameAvailability = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    this.getAuthenticatedUser(request);
    const query = (request.query ?? {}) as { nickname?: string; excludeProfileId?: string };
    const rawNickname = typeof query.nickname === 'string' ? query.nickname.trim() : '';
    if (!rawNickname) {
      throw new ApiError('Nickname query parameter is required', 400, 'VALIDATION_FAILED');
    }
    const excludeProfileId =
      typeof query.excludeProfileId === 'string' && query.excludeProfileId.trim()
        ? query.excludeProfileId.trim()
        : undefined;
    if (excludeProfileId) {
      const effectiveRoles = request.identity?.effectiveRoles ?? [];
      const isAdmin = effectiveRoles.includes('admin');
      const isMonitor = effectiveRoles.includes('monitor');
      if (!isAdmin && !isMonitor) {
        throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
      }
      const actor = this.buildActor(request, isAdmin ? 'admin' : 'monitor');
      await this.profileService.assertCanAccessProfile(actor, excludeProfileId);
    }
    const parsed = parseCanonicalNickname(rawNickname);
    const data = excludeProfileId
      ? await this.profileService.checkNicknameAvailability(
          parsed.englishName,
          parsed.surnameInitial,
          parsed.age,
          parsed.nicknameSuffix,
          excludeProfileId
        )
      : await this.profileService.checkNicknameAvailability(
          parsed.englishName,
          parsed.surnameInitial,
          parsed.age,
          parsed.nicknameSuffix
        );
    return reply.status(200).send({ data });
  };

  previewSelfClaim = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const data = await this.trialService.previewSelfClaim(user.id, request.body);
    return reply.status(200).send({ data });
  };

  confirmSelfClaim = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const data = await this.trialService.confirmSelfClaim(
      user.id,
      request.body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  updateParentStudent = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const params = request.params as { id: string };
    const data = await this.profileService.updateOfficialProfile(
      user.id,
      params.id,
      request.body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  deleteParentStudent = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const params = request.params as { id: string };
    await this.lifecycleService.softDeleteEmptyProfile(
      user.id,
      params.id,
      this.resolveTraceId(request)
    );
    return reply.status(204).send();
  };

  listStudentsForRole = (role: StudentActorRole, options?: ListStudentsByRoleOptions) => {
    return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const actor = this.buildActor(request, role);
      const data = options
        ? await this.profileService.listByRole(actor, options)
        : await this.profileService.listByRole(actor);
      return reply.status(200).send({ data });
    };
  };

  listAdminTrialSegments = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    this.buildActor(request, 'admin');
    const data = await this.trialService.listAdminTrialSegments();
    return reply.status(200).send({ data });
  };

  createMonitorTrialStudent = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const actor = this.buildActor(request, 'monitor');
    if (!actor.monitorProfileId) {
      throw new ApiError('Monitor profile is required', 403, 'PROFILE_ACCESS_DENIED');
    }
    const data = await this.trialService.createTrialProfile(
      actor.monitorProfileId,
      actor.accountId,
      request.body,
      this.resolveTraceId(request)
    );
    return reply.status(201).send({ data });
  };

  createAdminTrialStudent = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const actor = this.buildActor(request, 'admin');
    const bodyObj =
      request.body && typeof request.body === 'object'
        ? (request.body as Record<string, unknown>)
        : {};
    const ownerMonitorId =
      typeof bodyObj.trialOwnerMonitorId === 'string' && bodyObj.trialOwnerMonitorId.trim()
        ? bodyObj.trialOwnerMonitorId.trim()
        : (actor.monitorProfileId ?? request.identity?.adminAccount?.id ?? actor.accountId);
    const data = await this.trialService.createTrialProfile(
      ownerMonitorId,
      actor.accountId,
      request.body,
      this.resolveTraceId(request)
    );
    return reply.status(201).send({ data });
  };

  claimByEmailForRole = (role: 'monitor' | 'admin') => {
    return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const actor = this.buildActor(request, role);
      const params = request.params as { id: string };
      const data = await this.trialService.claimByEmail(
        actor,
        params.id,
        request.body as { email: string },
        this.resolveTraceId(request)
      );
      return reply.status(200).send({ data });
    };
  };

  archiveForRole = (role: 'parent' | 'monitor' | 'admin') => {
    return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const actor = this.buildActor(request, role);
      const params = request.params as { id: string };
      const data = await this.lifecycleService.archiveProfile(
        actor,
        params.id,
        this.resolveTraceId(request)
      );
      return reply.status(200).send({ data });
    };
  };

  reactivateForRole = (role: 'parent' | 'monitor' | 'admin') => {
    return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const actor = this.buildActor(request, role);
      const params = request.params as { id: string };
      const data = await this.lifecycleService.reactivateProfile(
        actor,
        params.id,
        this.resolveTraceId(request)
      );
      return reply.status(200).send({ data });
    };
  };

  getDrawerForRole = (role: StudentActorRole) => {
    return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const actor = this.buildActor(request, role);
      const params = request.params as { id: string };
      const data = await this.profileService.getDrawerDto(actor, params.id);
      return reply.status(200).send({ data });
    };
  };

  updateNoteForRole = (role: StudentActorRole) => {
    return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const actor = this.buildActor(request, role);
      const params = request.params as { id: string };
      const data = await this.profileService.updateStudentNote(
        actor,
        params.id,
        request.body,
        this.resolveTraceId(request)
      );
      return reply.status(200).send({ data });
    };
  };

  getLogsForRole = (role: 'monitor' | 'admin') => {
    return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const actor = this.buildActor(request, role);
      const params = request.params as { id: string };
      const drawer = await this.profileService.getDrawerDto(actor, params.id);
      return reply.status(200).send({ data: drawer.statusLogs });
    };
  };

  updateStaffStudent = (role: 'monitor' | 'admin') => {
    return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const actor = this.buildActor(request, role);
      const params = request.params as { id: string };
      const data = await this.profileService.updateProfileByStaff(
        actor,
        params.id,
        request.body,
        this.resolveTraceId(request)
      );
      return reply.status(200).send({ data });
    };
  };

  updateStaffStudentNickname = (role: 'monitor' | 'admin') => {
    return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const actor = this.buildActor(request, role);
      const params = request.params as { id: string };
      const data = await this.profileService.updateCanonicalNicknameByStaff(
        actor,
        params.id,
        request.body,
        this.resolveTraceId(request)
      );
      return reply.status(200).send({ data });
    };
  };

  updateSchedulePrefsForRole = (role: 'parent' | 'monitor' | 'admin') => {
    return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const actor = this.buildActor(request, role);
      const params = request.params as { id: string };
      const data = await this.profileService.updateSchedulePrefs(
        actor,
        params.id,
        request.body,
        this.resolveTraceId(request)
      );
      return reply.status(200).send({ data });
    };
  };

  deleteStudentForRole = (role: 'monitor' | 'admin') => {
    return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const actor = this.buildActor(request, role);
      const params = request.params as { id: string };
      await this.lifecycleService.softDeleteEmptyProfileForActor(
        actor,
        params.id,
        this.resolveTraceId(request)
      );
      return reply.status(204).send();
    };
  };
}
