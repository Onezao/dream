/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { ClassStudentMapper } from '../../db/ClassStudentMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { StudentProfileStatusLogMapper } from '../../db/StudentProfileStatusLogMapper.js';
import type {
  StudentArchiveReasonType,
  StudentProfileRecord,
} from '../../types/studentProfile.types.js';
import { SystemConfigService } from '../shared/SystemConfigService.js';
import { MAX_OFFICIAL_PROFILES_PER_ACCOUNT } from './StudentProfileService.js';
import {
  FailClosedStudentAssetCheckStub,
  NoopStudentArchivePropagationStub,
  ParentStudentDto,
  StudentActor,
  StudentArchivePropagationPort,
  StudentAssetCheckPort,
  StudentBlockingAssetCounts,
  mapRecordToParentDto,
} from './student.types.js';

export const DEFAULT_TRIAL_PROFILE_ARCHIVE_DAYS = 30;
export const SYSTEM_ACTOR_ACCOUNT_ID = 'system-worker';

export interface DailyTrialExpiryBatchResult {
  skipped: boolean;
  reason?: string;
  archivedCount: number;
  skippedActiveAssetsCount: number;
}

export interface StudentLifecycleServiceDeps {
  db?: DatabaseService;
  studentProfileMapper?: StudentProfileMapper;
  studentProfileStatusLogMapper?: StudentProfileStatusLogMapper;
  auditLogMapper?: AuditLogMapper;
  classStudentMapper?: ClassStudentMapper;
  systemConfigService?: SystemConfigService;
  studentAssetCheckPort?: StudentAssetCheckPort;
  studentArchivePropagationPort?: StudentArchivePropagationPort;
  logger?: { warn: (msg: string, meta?: Record<string, unknown>) => void };
}

function hasBlockingAssets(counts: StudentBlockingAssetCounts): boolean {
  return (
    counts.unscheduledLessons > 0 ||
    counts.scheduledLessons > 0 ||
    counts.renewalHolds > 0 ||
    counts.activeOrders > 0 ||
    counts.unsettledSettlements > 0
  );
}

/**
 * Returns the integer day index (days since Unix epoch) of a Date in Asia/Shanghai timezone.
 */
export function getShanghaiDayIndex(date: Date): number {
  const formatted = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  const [yearStr, monthStr, dayStr] = formatted.split('-');
  const utcMs = Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr));
  return Math.floor(utcMs / 86_400_000);
}

function getTrialExpiryBaselineDate(
  profile: StudentProfileRecord,
  latestClassExitAt?: Date
): Date {
  const candidates = [profile.createdAt];
  if (profile.reactivatedAt) {
    candidates.push(profile.reactivatedAt);
  }
  if (profile.lastTrialTsSettledAt) {
    candidates.push(profile.lastTrialTsSettledAt);
  }
  if (latestClassExitAt) {
    candidates.push(latestClassExitAt);
  }
  return candidates.reduce((latest, current) =>
    current.getTime() > latest.getTime() ? current : latest
  );
}

export class StudentLifecycleService {
  private readonly db?: DatabaseService;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly studentProfileStatusLogMapper: StudentProfileStatusLogMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly systemConfigService: SystemConfigService;
  private readonly studentAssetCheckPort: StudentAssetCheckPort;
  private readonly studentArchivePropagationPort: StudentArchivePropagationPort;
  private readonly logger: { warn: (msg: string, meta?: Record<string, unknown>) => void };

  constructor(deps: StudentLifecycleServiceDeps = {}) {
    this.db = deps.db;
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.studentProfileStatusLogMapper =
      deps.studentProfileStatusLogMapper ?? new StudentProfileStatusLogMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(deps.db);
    this.systemConfigService =
      deps.systemConfigService ?? new SystemConfigService({ db: deps.db });
    this.studentAssetCheckPort =
      deps.studentAssetCheckPort ?? new FailClosedStudentAssetCheckStub();
    this.studentArchivePropagationPort =
      deps.studentArchivePropagationPort ?? new NoopStudentArchivePropagationStub();
    this.logger = deps.logger ?? {
      warn: (msg: string, meta?: Record<string, unknown>) => {
        console.warn(msg, meta ?? '');
      },
    };
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  private assertGuardReady(): void {
    if (!this.studentAssetCheckPort.isReady()) {
      throw new ApiError('Student asset guard is not ready', 503, 'GUARD_NOT_READY');
    }
  }

  /**
   * Archives an ACTIVE or UNBOUND student profile after verifying the asset guard is ready
   * and all 5 blocking asset categories are zero.
   */
  async archiveProfile(
    actor: StudentActor,
    profileId: string,
    traceId?: string
  ): Promise<ParentStudentDto> {
    this.assertGuardReady();

    if (actor.role === 'teacher') {
      throw new ApiError('Teachers cannot archive student profiles', 403, 'PROFILE_ACCESS_DENIED');
    }

    const archived = await this.runTx(async (client) => {
      const profile = await this.studentProfileMapper.findByIdForUpdate(profileId, client);
      if (!profile) {
        throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
      }

      if (profile.status === 'ARCHIVED') {
        throw new ApiError('Student profile is already archived', 409, 'PROFILE_ALREADY_ARCHIVED');
      }

      if (actor.role === 'parent') {
        if (profile.accountId !== actor.accountId || profile.status !== 'ACTIVE') {
          throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
        }
      } else if (actor.role === 'monitor') {
        if (
          profile.status !== 'UNBOUND' ||
          !actor.monitorProfileId ||
          profile.trialOwnerMonitorId !== actor.monitorProfileId
        ) {
          throw new ApiError('Access denied to trial student profile', 403, 'PROFILE_ACCESS_DENIED');
        }
      }

      const assetCounts = await this.studentAssetCheckPort.getBlockingAssetCounts(
        profileId,
        client
      );
      if (hasBlockingAssets(assetCounts)) {
        throw new ApiError(
          'Cannot archive student profile with active assets',
          409,
          'ARCHIVE_BLOCKED_ACTIVE_ASSETS',
          assetCounts
        );
      }

      const archiveReasonType: StudentArchiveReasonType =
        profile.status === 'ACTIVE' ? 'OFFICIAL_PAUSED' : 'TRIAL_EXPIRED';

      const updated = await this.studentProfileMapper.archiveProfile(
        profileId,
        archiveReasonType,
        client
      );
      if (!updated) {
        throw new ApiError('Failed to archive student profile', 409, 'PROFILE_ALREADY_ARCHIVED');
      }

      await this.studentArchivePropagationPort.onStudentArchivedOrDeleted(
        profileId,
        actor.accountId,
        client
      );

      await this.studentProfileStatusLogMapper.append(
        {
          studentProfileId: profileId,
          fromStatus: profile.status,
          toStatus: 'ARCHIVED',
          archiveReasonType,
          triggerSource: 'ARCHIVE_MANUAL',
          actorAccountId: actor.accountId,
          metadata: { assetCounts },
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId: actor.accountId,
          module: 'M1A',
          action: 'STUDENT_PROFILE_ARCHIVED',
          targetType: 'student_profile',
          targetId: profileId,
          beforeState: { status: profile.status },
          afterState: { status: 'ARCHIVED', archiveReasonType },
          traceId: traceId ?? null,
        },
        client
      );

      return updated;
    });

    return mapRecordToParentDto(archived);
  }

  /**
   * Reactivates an ARCHIVED student profile back to ACTIVE (OFFICIAL_PAUSED) or UNBOUND (TRIAL_EXPIRED).
   * Enforces archive-type matching and the 10-profile limit for official profiles.
   */
  async reactivateProfile(
    actor: StudentActor,
    profileId: string,
    traceId?: string
  ): Promise<ParentStudentDto> {
    if (actor.role === 'teacher') {
      throw new ApiError(
        'Teachers cannot reactivate student profiles',
        403,
        'PROFILE_ACCESS_DENIED'
      );
    }

    const reactivated = await this.runTx(async (client) => {
      const profile = await this.studentProfileMapper.findByIdForUpdate(profileId, client);
      if (!profile) {
        throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
      }

      if (profile.status !== 'ARCHIVED') {
        throw new ApiError('Student profile is not archived', 409, 'PROFILE_NOT_ARCHIVED');
      }

      if (profile.archiveReasonType === 'OFFICIAL_PAUSED') {
        if (actor.role === 'monitor') {
          throw new ApiError(
            'Monitor cannot reactivate an official paused profile',
            400,
            'ARCHIVE_TYPE_REACTIVATION_MISMATCH'
          );
        }
        if (actor.role === 'parent' && profile.accountId !== actor.accountId) {
          throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
        }
        if (!profile.accountId) {
          throw new ApiError(
            'Archive reason does not match account binding state',
            400,
            'ARCHIVE_TYPE_REACTIVATION_MISMATCH'
          );
        }

        await this.studentProfileMapper.lockAccountScope(profile.accountId, client);
        const activeCount = await this.studentProfileMapper.countOfficialActiveByAccount(
          profile.accountId,
          client
        );
        if (activeCount >= MAX_OFFICIAL_PROFILES_PER_ACCOUNT) {
          throw new ApiError(
            'Maximum active official student profiles limit reached',
            409,
            'PROFILE_LIMIT_EXCEEDED'
          );
        }
      } else if (profile.archiveReasonType === 'TRIAL_EXPIRED') {
        if (actor.role === 'parent') {
          throw new ApiError(
            'Parent cannot reactivate an expired trial profile',
            400,
            'ARCHIVE_TYPE_REACTIVATION_MISMATCH'
          );
        }
        if (
          actor.role === 'monitor' &&
          (!actor.monitorProfileId || profile.trialOwnerMonitorId !== actor.monitorProfileId)
        ) {
          throw new ApiError('Access denied to trial student profile', 403, 'PROFILE_ACCESS_DENIED');
        }
        if (profile.accountId !== null) {
          throw new ApiError(
            'Archive reason does not match account binding state',
            400,
            'ARCHIVE_TYPE_REACTIVATION_MISMATCH'
          );
        }
      } else {
        throw new ApiError(
          'Unsupported archive reason type for reactivation',
          400,
          'ARCHIVE_TYPE_REACTIVATION_MISMATCH'
        );
      }

      const updated = await this.studentProfileMapper.reactivateProfile(profileId, client);
      if (!updated) {
        throw new ApiError('Failed to reactivate student profile', 409, 'PROFILE_NOT_ARCHIVED');
      }

      await this.studentProfileStatusLogMapper.append(
        {
          studentProfileId: profileId,
          fromStatus: 'ARCHIVED',
          toStatus: updated.status,
          triggerSource: 'REACTIVATE',
          actorAccountId: actor.accountId,
          metadata: { previousArchiveReasonType: profile.archiveReasonType },
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId: actor.accountId,
          module: 'M1A',
          action: 'STUDENT_PROFILE_REACTIVATED',
          targetType: 'student_profile',
          targetId: profileId,
          beforeState: {
            status: 'ARCHIVED',
            archiveReasonType: profile.archiveReasonType,
          },
          afterState: { status: updated.status },
          traceId: traceId ?? null,
        },
        client
      );

      return updated;
    });

    return mapRecordToParentDto(reactivated);
  }

  /**
   * Soft-deletes a student profile only when the asset guard is ready and the profile has zero history.
   */
  async softDeleteEmptyProfile(
    parentAccountId: string,
    profileId: string,
    traceId?: string
  ): Promise<{ deleted: true }> {
    this.assertGuardReady();

    await this.runTx(async (client) => {
      const profile = await this.studentProfileMapper.findByIdForUpdate(profileId, client);
      if (!profile) {
        throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
      }
      if (profile.accountId !== parentAccountId) {
        throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
      }
      if (profile.status === 'ARCHIVED') {
        throw new ApiError(
          'Cannot delete an archived student profile',
          409,
          'DELETE_BLOCKED_ARCHIVED'
        );
      }

      await this.performEmptyProfileSoftDelete(profile, parentAccountId, traceId, client, {
        accountScopeId: parentAccountId,
      });
    });

    return { deleted: true };
  }

  /**
   * Soft-deletes an empty student profile on behalf of the authenticated actor.
   * - parent: only the profile owned by the actor's account.
   * - monitor: only an UNBOUND trial profile owned by the actor's monitor profile.
   * - admin: any non-ARCHIVED profile.
   * - teacher: always denied.
   * The underlying delete is not account-scoped because authorization already ran.
   */
  async softDeleteEmptyProfileForActor(
    actor: StudentActor,
    profileId: string,
    traceId?: string
  ): Promise<{ deleted: true }> {
    if (actor.role === 'teacher') {
      throw new ApiError(
        'Teachers cannot delete student profiles',
        403,
        'PROFILE_ACCESS_DENIED'
      );
    }

    this.assertGuardReady();

    await this.runTx(async (client) => {
      const profile = await this.studentProfileMapper.findByIdForUpdate(profileId, client);
      if (!profile) {
        throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
      }

      this.assertActorCanSoftDelete(actor, profile);

      await this.performEmptyProfileSoftDelete(profile, actor.accountId, traceId, client);
    });

    return { deleted: true };
  }

  private assertActorCanSoftDelete(actor: StudentActor, profile: StudentProfileRecord): void {
    if (actor.role === 'teacher') {
      throw new ApiError(
        'Teachers cannot delete student profiles',
        403,
        'PROFILE_ACCESS_DENIED'
      );
    }

    if (actor.role === 'parent') {
      if (profile.accountId !== actor.accountId) {
        throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
      }
    } else if (actor.role === 'monitor') {
      if (
        !actor.monitorProfileId ||
        profile.status !== 'UNBOUND' ||
        profile.trialOwnerMonitorId !== actor.monitorProfileId
      ) {
        throw new ApiError('Access denied to trial student profile', 403, 'PROFILE_ACCESS_DENIED');
      }
    } else if (actor.role !== 'admin') {
      // Defensive default-deny for any role outside the known union.
      throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
    }

    // Archived profiles are never deletable by any role. This runs after role/ownership
    // checks, so a monitor on an ARCHIVED profile still fails the UNBOUND ownership guard (403).
    if (profile.status === 'ARCHIVED') {
      throw new ApiError(
        'Cannot delete an archived student profile',
        409,
        'DELETE_BLOCKED_ARCHIVED'
      );
    }
  }

  private async performEmptyProfileSoftDelete(
    profile: StudentProfileRecord,
    actorAccountId: string,
    traceId: string | undefined,
    client: PoolClient,
    options: { accountScopeId?: string } = {}
  ): Promise<void> {
    const hasHistory = await this.studentAssetCheckPort.hasAnyHistory(profile.id, client);
    if (hasHistory) {
      throw new ApiError(
        'Cannot delete student profile with historical records',
        409,
        'DELETE_BLOCKED_HAS_HISTORY'
      );
    }

    const deleted = options.accountScopeId
      ? await this.studentProfileMapper.softDelete(profile.id, options.accountScopeId, client)
      : await this.studentProfileMapper.softDelete(profile.id, client);
    if (!deleted) {
      throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
    }

    await this.studentArchivePropagationPort.onStudentArchivedOrDeleted(
      profile.id,
      actorAccountId,
      client
    );

    await this.studentProfileStatusLogMapper.append(
      {
        studentProfileId: profile.id,
        fromStatus: profile.status,
        toStatus: profile.status,
        triggerSource: 'SOFT_DELETE',
        actorAccountId,
        traceId: traceId ?? null,
      },
      client
    );

    await this.auditLogMapper.append(
      {
        actorAccountId,
        module: 'M1A',
        action: 'STUDENT_PROFILE_SOFT_DELETED',
        targetType: 'student_profile',
        targetId: profile.id,
        beforeState: { status: profile.status, deletedAt: null },
        afterState: { deleted: true },
        traceId: traceId ?? null,
      },
      client
    );
  }

  private async resolveTrialArchiveDays(): Promise<number> {
    try {
      const raw = await this.systemConfigService.getConfigValue<unknown>(
        'trial_profile_archive_days'
      );
      if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) {
        return raw;
      }
    } catch (error) {
      if (ApiError.isApiError(error) && error.errorCode === 'CONFIG_NOT_FOUND') {
        return DEFAULT_TRIAL_PROFILE_ARCHIVE_DAYS;
      }
      throw error;
    }
    return DEFAULT_TRIAL_PROFILE_ARCHIVE_DAYS;
  }

  /**
   * Daily cron batch job: archives UNBOUND trial profiles past `trial_profile_archive_days`
   * (Asia/Shanghai natural day difference). Fail-Closed: skips with warning if guard is not ready.
   */
  async runDailyTrialExpiryBatch(now: Date = new Date()): Promise<DailyTrialExpiryBatchResult> {
    if (!this.studentAssetCheckPort.isReady()) {
      this.logger.warn(
        'Skipping daily trial expiry batch because StudentAssetCheckPort is not ready (GUARD_NOT_READY)'
      );
      return {
        skipped: true,
        reason: 'GUARD_NOT_READY',
        archivedCount: 0,
        skippedActiveAssetsCount: 0,
      };
    }

    const archiveDays = await this.resolveTrialArchiveDays();
    const todayDayIndex = getShanghaiDayIndex(now);
    const candidates = await this.studentProfileMapper.findUnboundTrialCandidatesForExpiry();
    const latestClassExitMap =
      candidates.length > 0
        ? await this.classStudentMapper.findLatestClassExitAtByStudentIds(
            candidates.map((candidate) => candidate.id)
          )
        : new Map<string, Date>();

    let archivedCount = 0;
    let skippedActiveAssetsCount = 0;

    for (const candidate of candidates) {
      const baseline = getTrialExpiryBaselineDate(candidate, latestClassExitMap.get(candidate.id));
      const elapsedDays = todayDayIndex - getShanghaiDayIndex(baseline);
      if (elapsedDays <= archiveDays) {
        continue;
      }

      const outcome = await this.runTx(async (client) => {
        const locked = await this.studentProfileMapper.findByIdForUpdate(candidate.id, client);
        if (!locked || locked.status !== 'UNBOUND') {
          return 'noop' as const;
        }

        const assetCounts = await this.studentAssetCheckPort.getBlockingAssetCounts(
          locked.id,
          client
        );
        if (hasBlockingAssets(assetCounts)) {
          return 'blocked' as const;
        }

        const hasActiveClass = await this.classStudentMapper.hasActiveGroupClassMembership(
          locked.id,
          client
        );
        if (hasActiveClass) {
          return 'blocked' as const;
        }

        const archived = await this.studentProfileMapper.archiveProfile(
          locked.id,
          'TRIAL_EXPIRED',
          client
        );
        if (!archived) {
          return 'noop' as const;
        }

        await this.studentArchivePropagationPort.onStudentArchivedOrDeleted(
          locked.id,
          SYSTEM_ACTOR_ACCOUNT_ID,
          client
        );

        await this.studentProfileStatusLogMapper.append(
          {
            studentProfileId: locked.id,
            fromStatus: 'UNBOUND',
            toStatus: 'ARCHIVED',
            archiveReasonType: 'TRIAL_EXPIRED',
            triggerSource: 'ARCHIVE_30D_CRON',
            actorAccountId: null,
            metadata: { elapsedDays, archiveDays },
            traceId: null,
          },
          client
        );

        await this.auditLogMapper.append(
          {
            actorAccountId: SYSTEM_ACTOR_ACCOUNT_ID,
            module: 'M1A',
            action: 'TRIAL_PROFILE_AUTO_ARCHIVED',
            targetType: 'student_profile',
            targetId: locked.id,
            beforeState: { status: 'UNBOUND' },
            afterState: { status: 'ARCHIVED', archiveReasonType: 'TRIAL_EXPIRED' },
            traceId: null,
          },
          client
        );

        return 'archived' as const;
      });

      if (outcome === 'archived') {
        archivedCount += 1;
      } else if (outcome === 'blocked') {
        skippedActiveAssetsCount += 1;
      }
    }

    return {
      skipped: false,
      archivedCount,
      skippedActiveAssetsCount,
    };
  }
}
