/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { StudentClaimGuardMapper } from '../../db/StudentClaimGuardMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { StudentProfileStatusLogMapper } from '../../db/StudentProfileStatusLogMapper.js';
import type { StudentProfileRecord } from '../../types/studentProfile.types.js';
import {
  MAX_OFFICIAL_PROFILES_PER_ACCOUNT,
  generateCanonicalNickname,
  parseCanonicalNickname,
} from './StudentProfileService.js';
import {
  AdminStudentDto,
  ClaimByEmailSchema,
  CreateTrialStudentSchema,
  MonitorStudentDto,
  ParentStudentDto,
  SelfClaimSchema,
  StaffAccountCheckPort,
  StudentActor,
  StudentMonitorAssociationDto,
  mapRecordToAdminDto,
  mapRecordToMonitorDto,
  mapRecordToParentDto,
  mapScheduleSlotPreferencesToDb,
} from './student.types.js';

export const CLAIM_MAX_FAILS = 5;
export const CLAIM_LOCK_MINUTES = 30;

export interface SelfClaimPreviewDto {
  profileId: string;
  nickname: string;
  age: number;
  gender: string;
}

export interface AdminTrialSegmentsDto {
  pendingClaim: AdminStudentDto[];
  inTrial: AdminStudentDto[];
  converted: AdminStudentDto[];
  archived: AdminStudentDto[];
}

export interface TrialStudentServiceDeps {
  db?: DatabaseService;
  studentProfileMapper?: StudentProfileMapper;
  studentProfileStatusLogMapper?: StudentProfileStatusLogMapper;
  studentClaimGuardMapper?: StudentClaimGuardMapper;
  auditLogMapper?: AuditLogMapper;
  courseOrderMapper?: CourseOrderMapper;
  staffAccountCheckPort: StaffAccountCheckPort;
}

export class TrialStudentService {
  private readonly db?: DatabaseService;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly studentProfileStatusLogMapper: StudentProfileStatusLogMapper;
  private readonly studentClaimGuardMapper: StudentClaimGuardMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly staffAccountCheckPort: StaffAccountCheckPort;

  constructor(deps: TrialStudentServiceDeps) {
    this.db = deps.db;
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.studentProfileStatusLogMapper =
      deps.studentProfileStatusLogMapper ?? new StudentProfileStatusLogMapper(deps.db);
    this.studentClaimGuardMapper =
      deps.studentClaimGuardMapper ?? new StudentClaimGuardMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.staffAccountCheckPort = deps.staffAccountCheckPort;
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Creates an UNBOUND trial student profile inside an existing DB transaction client.
   * Reused by both {@link createTrialProfile} and atomic cross-module workflows.
   */
  async createTrialProfileWithClient(
    client: PoolClient,
    monitorProfileId: string,
    actorAccountId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<StudentProfileRecord> {
    const parsed = CreateTrialStudentSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const input = parsed.data;
    const quickInput = 'mode' in input && input.mode === 'quick' ? input : null;
    const fullInput = quickInput ? null : (input as Exclude<typeof input, { mode: 'quick' }>);
    const identity = quickInput
      ? parseCanonicalNickname(quickInput.canonicalNickname)
      : {
          englishName: fullInput!.englishName,
          surnameInitial: fullInput!.surnameInitial,
          nicknameSuffix: fullInput!.nicknameSuffix,
          age: fullInput!.age,
        };

    const nickname = quickInput
      ? quickInput.canonicalNickname
      : generateCanonicalNickname(
          identity.englishName,
          identity.surnameInitial,
          identity.nicknameSuffix,
          identity.age
        );

    const contactInfo = (input.contactInfo ?? input.trialContact ?? '').trim();

    const nicknameExists = await this.studentProfileMapper.existsByNicknameCaseInsensitive(
      nickname,
      undefined,
      client
    );
    if (nicknameExists) {
      throw new ApiError('Canonical nickname already exists', 409, 'NICKNAME_ALREADY_EXISTS');
    }

    const profile = await this.studentProfileMapper.create(
      {
        accountId: null,
        status: 'UNBOUND',
        realName: fullInput ? fullInput.realName : '',
        englishName: identity.englishName,
        surnameInitial: identity.surnameInitial,
        nicknameSuffix: identity.nicknameSuffix,
        age: identity.age,
        nickname,
        gender: fullInput ? fullInput.gender : 'undisclosed',
        birthDate: fullInput ? (fullInput.birthDate ?? null) : null,
        avatarKey: fullInput ? (fullInput.avatarKey ?? null) : null,
        preferredCourseTypeIds: fullInput ? fullInput.preferredCourseTypeIds : [],
        preferredScheduleSlots: fullInput
          ? mapScheduleSlotPreferencesToDb(fullInput.preferredScheduleSlots)
          : [],
        trialOwnerMonitorId: monitorProfileId,
        contactInfo,
        trialContact: contactInfo,
        classinQrKey: input.classinQrKey ?? null,
      },
      client
    );

    await this.studentProfileStatusLogMapper.append(
      {
        studentProfileId: profile.id,
        fromStatus: null,
        toStatus: 'UNBOUND',
        triggerSource: 'TRIAL_CREATE',
        actorAccountId,
        metadata: {
          nickname: profile.nickname,
          mode: quickInput ? 'quick' : 'full',
          monitorProfileId,
        },
        traceId: traceId ?? null,
      },
      client
    );

    await this.auditLogMapper.append(
      {
        actorAccountId,
        module: 'M1A',
        action: 'TRIAL_STUDENT_CREATED',
        targetType: 'student_profile',
        targetId: profile.id,
        beforeState: null,
        afterState: {
          nickname: profile.nickname,
          status: 'UNBOUND',
          trialOwnerMonitorId: monitorProfileId,
        },
        traceId: traceId ?? null,
      },
      client
    );

    return profile;
  }

  /**
   * Creates an UNBOUND trial student profile owned by the creating monitor.
   * Supports both full profile creation and quick canonicalNickname creation.
   */
  async createTrialProfile(
    monitorProfileId: string,
    actorAccountId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<MonitorStudentDto> {
    const created = await this.runTx((client) =>
      this.createTrialProfileWithClient(client, monitorProfileId, actorAccountId, rawInput, traceId)
    );

    return mapRecordToMonitorDto(created);
  }

  /**
   * Channel A: Monitor or Admin claims an UNBOUND trial student profile to a parent account by email.
   */
  async claimByEmail(
    actor: StudentActor,
    profileId: string,
    emailOrInput: string | { email: string },
    traceId?: string
  ): Promise<MonitorStudentDto> {
    if (actor.role !== 'monitor' && actor.role !== 'admin') {
      throw new ApiError('Only monitors or admins can claim by email', 403, 'PROFILE_ACCESS_DENIED');
    }

    const rawPayload = typeof emailOrInput === 'string' ? { email: emailOrInput } : emailOrInput;
    const parsed = ClaimByEmailSchema.safeParse(rawPayload);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const targetEmail = parsed.data.email;
    const staffCheck = await this.staffAccountCheckPort.checkEmailForTrialClaim(targetEmail);
    if (staffCheck.isForbiddenStaff) {
      throw new ApiError(
        staffCheck.reason || 'Cannot claim trial profile to an active or frozen staff/admin account',
        400,
        'CLAIM_TARGET_STAFF_FORBIDDEN'
      );
    }
    if (!staffCheck.accountId) {
      throw new ApiError('Target parent account not found', 404, 'ACCOUNT_NOT_FOUND');
    }
    if (staffCheck.accountStatus && staffCheck.accountStatus !== 'ACTIVE') {
      throw new ApiError('Target account is not active', 400, 'CLAIM_TARGET_ACCOUNT_INACTIVE');
    }

    const targetAccountId = staffCheck.accountId;

    const claimed = await this.runTx(async (client) => {
      await this.studentProfileMapper.lockAccountScope(targetAccountId, client);

      const profile = await this.studentProfileMapper.findByIdForUpdate(profileId, client);
      if (!profile) {
        throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
      }
      if (
        actor.role === 'monitor' &&
        (!actor.monitorProfileId || profile.trialOwnerMonitorId !== actor.monitorProfileId)
      ) {
        throw new ApiError('Access denied to trial student profile', 403, 'PROFILE_ACCESS_DENIED');
      }
      if (profile.status !== 'UNBOUND') {
        throw new ApiError(
          'Student profile is already claimed or archived',
          409,
          'PROFILE_ALREADY_CLAIMED'
        );
      }

      const activeCount = await this.studentProfileMapper.countOfficialActiveByAccount(
        targetAccountId,
        client
      );
      if (activeCount >= MAX_OFFICIAL_PROFILES_PER_ACCOUNT) {
        throw new ApiError(
          'Target parent account has reached the maximum active student profile limit',
          409,
          'PROFILE_LIMIT_EXCEEDED'
        );
      }

      const updated = await this.studentProfileMapper.atomicClaimToParent(
        profileId,
        targetAccountId,
        client
      );
      if (!updated) {
        throw new ApiError(
          'Student profile is already claimed or archived',
          409,
          'PROFILE_ALREADY_CLAIMED'
        );
      }

      await this.courseOrderMapper.backfillParentByStudent(updated.id, targetAccountId, client);

      await this.studentProfileStatusLogMapper.append(
        {
          studentProfileId: updated.id,
          fromStatus: 'UNBOUND',
          toStatus: 'ACTIVE',
          triggerSource: 'CLAIM_EMAIL',
          actorAccountId: actor.accountId,
          metadata: { targetAccountId },
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId: actor.accountId,
          module: 'M1A',
          action: 'TRIAL_STUDENT_CLAIMED_BY_EMAIL',
          targetType: 'student_profile',
          targetId: updated.id,
          beforeState: { status: 'UNBOUND', accountId: null },
          afterState: { status: 'ACTIVE', accountId: targetAccountId },
          traceId: traceId ?? null,
        },
        client
      );

      return updated;
    });

    return mapRecordToMonitorDto(claimed);
  }

  private async verifySelfClaimCooldownAndMatch(
    parentAccountId: string,
    rawInput: unknown
  ): Promise<StudentProfileRecord> {
    const parsed = SelfClaimSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const guard = await this.studentClaimGuardMapper.getByAccountId(parentAccountId);
    if (guard?.lockedUntil && guard.lockedUntil.getTime() > Date.now()) {
      throw new ApiError(
        'Too many failed claim attempts; please try again later',
        429,
        'CLAIM_RATE_LIMITED',
        { lockedUntil: guard.lockedUntil.toISOString() }
      );
    }

    const profile = await this.studentProfileMapper.findByNickname(parsed.data.nickname);
    const effectiveContact = (profile?.contactInfo || profile?.trialContact || '').trim();
    const contactMatches =
      profile !== null &&
      profile.status === 'UNBOUND' &&
      effectiveContact.length >= 4 &&
      effectiveContact.slice(-4).toLowerCase() === parsed.data.contactLast4.toLowerCase();

    if (!contactMatches || !profile) {
      await this.studentClaimGuardMapper.recordFailure(
        parentAccountId,
        CLAIM_MAX_FAILS,
        CLAIM_LOCK_MINUTES
      );
      throw new ApiError('No matching trial student profile found', 404, 'CLAIM_MATCH_NOT_FOUND');
    }

    return profile;
  }

  /**
   * Channel B (Step 1): Previews an UNBOUND trial profile matching canonical nickname and last 4 chars of contact.
   * Enforces 5-failure / 30-minute cooldown lock via StudentClaimGuardMapper.
   */
  async previewSelfClaim(
    parentAccountId: string,
    rawInput: unknown
  ): Promise<SelfClaimPreviewDto> {
    const profile = await this.verifySelfClaimCooldownAndMatch(parentAccountId, rawInput);
    return {
      profileId: profile.id,
      nickname: profile.nickname,
      age: profile.age,
      gender: profile.gender,
    };
  }

  /**
   * Channel B (Step 2): Atomically claims an UNBOUND trial profile for the authenticated parent account.
   */
  async confirmSelfClaim(
    parentAccountId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<ParentStudentDto> {
    const matched = await this.verifySelfClaimCooldownAndMatch(parentAccountId, rawInput);

    const claimed = await this.runTx(async (client) => {
      await this.studentProfileMapper.lockAccountScope(parentAccountId, client);

      const lockedProfile = await this.studentProfileMapper.findByIdForUpdate(matched.id, client);
      if (!lockedProfile || lockedProfile.status !== 'UNBOUND') {
        throw new ApiError(
          'Student profile is already claimed or archived',
          409,
          'PROFILE_ALREADY_CLAIMED'
        );
      }

      const activeCount = await this.studentProfileMapper.countOfficialActiveByAccount(
        parentAccountId,
        client
      );
      if (activeCount >= MAX_OFFICIAL_PROFILES_PER_ACCOUNT) {
        throw new ApiError(
          'Maximum active official student profiles limit reached',
          409,
          'PROFILE_LIMIT_EXCEEDED'
        );
      }

      const updated = await this.studentProfileMapper.atomicClaimToParent(
        matched.id,
        parentAccountId,
        client
      );
      if (!updated) {
        throw new ApiError(
          'Student profile is already claimed or archived',
          409,
          'PROFILE_ALREADY_CLAIMED'
        );
      }

      await this.studentClaimGuardMapper.resetOnSuccess(parentAccountId, client);

      await this.courseOrderMapper.backfillParentByStudent(updated.id, parentAccountId, client);

      await this.studentProfileStatusLogMapper.append(
        {
          studentProfileId: updated.id,
          fromStatus: 'UNBOUND',
          toStatus: 'ACTIVE',
          triggerSource: 'CLAIM_SELF',
          actorAccountId: parentAccountId,
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId: parentAccountId,
          module: 'M1A',
          action: 'TRIAL_STUDENT_SELF_CLAIMED',
          targetType: 'student_profile',
          targetId: updated.id,
          beforeState: { status: 'UNBOUND', accountId: null },
          afterState: { status: 'ACTIVE', accountId: parentAccountId },
          traceId: traceId ?? null,
        },
        client
      );

      return updated;
    });

    return mapRecordToParentDto(claimed);
  }

  /**
   * Reassigns all UNBOUND trial profiles from a departing monitor to a successor monitor inside a transaction.
   * Called by M1B MonitorHandoverWorkflow.
   */
  async reassignTrialOwner(
    fromMonitorId: string,
    toMonitorId: string,
    actorAccountId: string,
    client: PoolClient,
    traceId?: string
  ): Promise<MonitorStudentDto[]> {
    const reassigned = await this.studentProfileMapper.reassignTrialOwner(
      fromMonitorId,
      toMonitorId,
      client
    );

    for (const profile of reassigned) {
      await this.studentProfileStatusLogMapper.append(
        {
          studentProfileId: profile.id,
          fromStatus: 'UNBOUND',
          toStatus: 'UNBOUND',
          triggerSource: 'MONITOR_HANDOVER_REBIND',
          actorAccountId,
          metadata: { fromMonitorId, toMonitorId },
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1A',
          action: 'TRIAL_OWNER_REASSIGNED',
          targetType: 'student_profile',
          targetId: profile.id,
          beforeState: { trialOwnerMonitorId: fromMonitorId },
          afterState: { trialOwnerMonitorId: toMonitorId },
          traceId: traceId ?? null,
        },
        client
      );
    }

    return reassigned.map(mapRecordToMonitorDto);
  }

  /**
   * Partitions the admin trial pool into 4 mutually exclusive, SQL-filtered segments:
   * - inTrial: UNBOUND with at least one uncompleted (UNSCHEDULED or SCHEDULED) timeslot;
   * - pendingClaim: UNBOUND with no uncompleted timeslot;
   * - converted: ACTIVE profiles claimed within the last 30 days (archived excluded);
   * - archived: ARCHIVED with archive_reason_type = TRIAL_EXPIRED only
   *   (OFFICIAL_PAUSED and every other archive reason never leak into the trial pool).
   * All four segments are resolved by a single UNION ALL mapper statement with a `segment`
   * discriminator, so they always come from one database snapshot and their union is disjoint:
   * a concurrent claim or schedule change cannot make the same student appear in two segments
   * of the same response. Filtering stays in SQL; the service only groups the projected rows.
   */
  async listAdminTrialSegments(): Promise<AdminTrialSegmentsDto> {
    const entries = await this.studentProfileMapper.listAdminTrialSegments();
    const segments: AdminTrialSegmentsDto = {
      pendingClaim: [],
      inTrial: [],
      converted: [],
      archived: [],
    };

    if (entries.length === 0) {
      return segments;
    }

    // One batch association query across all four segments so the frontend admin merge never
    // overwrites trial students' associations with an empty array (no N+1).
    const associationRows = await this.studentProfileMapper.listMonitorAssociationsByStudentIds(
      entries.map(({ record }) => record.id)
    );
    const associationsByStudent = new Map<string, StudentMonitorAssociationDto[]>();
    for (const association of associationRows) {
      const list = associationsByStudent.get(association.studentProfileId) ?? [];
      list.push({
        monitorProfileId: association.monitorProfileId,
        displayName: association.displayName,
        relation: association.relation,
      });
      associationsByStudent.set(association.studentProfileId, list);
    }

    for (const { segment, record } of entries) {
      segments[segment].push(
        mapRecordToAdminDto(record, associationsByStudent.get(record.id) ?? [])
      );
    }

    return segments;
  }
}
