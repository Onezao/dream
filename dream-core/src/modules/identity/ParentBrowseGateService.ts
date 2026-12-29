/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import { ClassStudentMapper } from '../../db/ClassStudentMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import { UserPreferenceMapper } from '../../db/UserPreferenceMapper.js';
import type {
  ParentBrowseAccessDto,
  ParentBrowseMonitorContactDto,
  ParentBrowseUnlockSource,
} from './identity.types.js';

export interface ParentBrowseGateServiceDeps {
  userPreferenceMapper?: UserPreferenceMapper;
  courseOrderMapper?: CourseOrderMapper;
  studentProfileMapper?: StudentProfileMapper;
  classStudentMapper?: ClassStudentMapper;
  timeslotMapper?: TimeslotMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  monitorProfileMapper?: MonitorProfileMapper;
}

export interface ResolveParentBrowseAccessInput {
  accountId: string;
  effectiveRoles: readonly string[];
  includeMonitorContact?: boolean;
  prefetchedUnlockedAt?: Date | null;
}

export interface AssertParentBrowseAccessInput {
  accountId: string;
  effectiveRoles: readonly string[];
}

const HISTORICAL_TIMESLOT_LOOKUP_LIMIT = 500;

/**
 * Single authoritative service evaluating parent browse eligibility for teachers and open classes.
 * Strictly one-way dependency: MUST NOT depend on IdentityContextService.
 */
export class ParentBrowseGateService {
  private readonly userPreferenceMapper: UserPreferenceMapper;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;

  constructor(deps: ParentBrowseGateServiceDeps = {}) {
    this.userPreferenceMapper = deps.userPreferenceMapper ?? new UserPreferenceMapper();
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper();
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper();
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper();
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper();
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper();
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper();
  }

  /**
   * Resolves whether the caller can browse teachers and open group classes using a persisted
   * fast-path marker with lazy backfill on first-time fallback probe hits.
   */
  async resolveBrowseAccess(
    input: ResolveParentBrowseAccessInput
  ): Promise<ParentBrowseAccessDto> {
    const {
      accountId,
      effectiveRoles,
      includeMonitorContact = false,
      prefetchedUnlockedAt,
    } = input;

    // Step 0: Active admin or active monitor exempt with zero SQL queries.
    if (effectiveRoles.includes('admin') || effectiveRoles.includes('monitor')) {
      return {
        canBrowse: true,
        unlockSource: 'STAFF_EXEMPT',
        monitorContact: null,
      };
    }

    // Step 1: Persisted unlock fast-path (reuses prefetched value when provided).
    const unlockedAt =
      prefetchedUnlockedAt !== undefined
        ? prefetchedUnlockedAt
        : (await this.userPreferenceMapper.findByAccountId(accountId))?.parentBrowseUnlockedAt ??
          null;

    if (unlockedAt !== null) {
      return {
        canBrowse: true,
        unlockSource: 'PERSISTED_UNLOCK',
        monitorContact: null,
      };
    }

    // Step 2: Run 3-in-1 fallback probes only when persisted marker is NULL.
    const probeResult = await this.runFallbackUnlockProbes(accountId);
    if (probeResult.unlockSource !== null) {
      // Step 3: Best-effort lazy backfill of irreversible unlock marker.
      await this.persistUnlockBestEffort(accountId, effectiveRoles);
      return {
        canBrowse: true,
        unlockSource: probeResult.unlockSource,
        monitorContact: null,
      };
    }

    // Step 4: Locked — optionally resolve minimally scoped associated active monitor contact.
    const monitorContact =
      includeMonitorContact && probeResult.studentIds.length > 0
        ? await this.resolveLockedMonitorContact(accountId, probeResult.studentIds)
        : null;

    return {
      canBrowse: false,
      unlockSource: 'LOCKED',
      monitorContact,
    };
  }

  /**
   * Guards protected browse endpoints. Throws 403 PARENT_BROWSE_LOCKED when access is denied.
   */
  async assertCanBrowse(input: AssertParentBrowseAccessInput): Promise<ParentBrowseAccessDto> {
    const access = await this.resolveBrowseAccess({
      accountId: input.accountId,
      effectiveRoles: input.effectiveRoles,
      includeMonitorContact: false,
    });

    if (!access.canBrowse) {
      throw new ApiError(
        'Parent browse access requires a completed first purchase, historical lesson schedule, or group class enrollment',
        403,
        'PARENT_BROWSE_LOCKED'
      );
    }

    return access;
  }

  private async runFallbackUnlockProbes(accountId: string): Promise<{
    unlockSource: Exclude<ParentBrowseUnlockSource, 'STAFF_EXEMPT' | 'PERSISTED_UNLOCK' | 'LOCKED'> | null;
    studentIds: string[];
  }> {
    // Condition 1: at least one PAID ONE_ON_ONE course order.
    const hasPaidOrder = await this.courseOrderMapper.hasPaidOneOnOneOrderByParentAccount(accountId);
    if (hasPaidOrder) {
      return { unlockSource: 'PAID_ONE_ON_ONE_ORDER', studentIds: [] };
    }

    // Load all non-deleted student profile IDs (includes ACTIVE and ARCHIVED).
    const studentIds = await this.studentProfileMapper.findAllNonDeletedIdsByAccountId(accountId);
    if (studentIds.length === 0) {
      return { unlockSource: null, studentIds: [] };
    }

    // Parallel check for Condition 3 (any group class binding) and Condition 2 (current SCHEDULED/COMPLETED).
    const [hasClassBinding, hasScheduledOrCompleted] = await Promise.all([
      this.classStudentMapper.hasAnyBindingByStudentIds(studentIds),
      this.timeslotMapper.hasScheduledOrCompletedByStudentIds(studentIds),
    ]);

    if (hasClassBinding) {
      return { unlockSource: 'GROUP_CLASS_BINDING', studentIds };
    }

    if (hasScheduledOrCompleted) {
      return { unlockSource: 'SCHEDULED_OR_COMPLETED_TIMESLOT', studentIds };
    }

    // Fallback for Condition 2: historical transition to SCHEDULED (prevents relock after leave return).
    const timeslotIds = await this.timeslotMapper.findIdsByStudentIds(
      studentIds,
      HISTORICAL_TIMESLOT_LOOKUP_LIMIT
    );
    if (timeslotIds.length > 0) {
      const hasHistoricalSchedule = await this.entityStateLogMapper.hasAnyTransitionToStatus(
        'TIMESLOT',
        timeslotIds,
        'SCHEDULED'
      );
      if (hasHistoricalSchedule) {
        return { unlockSource: 'HISTORICAL_SCHEDULE_LOG', studentIds };
      }
    }

    return { unlockSource: null, studentIds };
  }

  private async persistUnlockBestEffort(
    accountId: string,
    effectiveRoles: readonly string[]
  ): Promise<void> {
    const defaultLocale: 'zh-CN' | 'en-US' =
      effectiveRoles[0] === 'teacher' ? 'en-US' : 'zh-CN';
    try {
      await this.userPreferenceMapper.markParentBrowseUnlocked(accountId, defaultLocale);
    } catch {
      // best-effort: never block verified unlock
    }
  }

  private async resolveLockedMonitorContact(
    accountId: string,
    studentIds: string[]
  ): Promise<ParentBrowseMonitorContactDto | null> {
    // Priority 1: Holder account of the latest PENDING_CONFIRM order.
    const pendingHolderAccountId =
      await this.courseOrderMapper.findLatestPendingHolderAccountIdByStudentIds(studentIds);
    if (pendingHolderAccountId) {
      const holderMonitor = await this.monitorProfileMapper.findByAccountId(pendingHolderAccountId);
      const contact = this.toContactDto(holderMonitor);
      if (contact) {
        return contact;
      }
    }

    // Priority 2: Trial owner monitor profile of the most recently updated non-deleted student profile.
    const trialOwnerMonitorId =
      await this.studentProfileMapper.findLatestTrialOwnerMonitorIdByAccountId(accountId);
    if (trialOwnerMonitorId) {
      const trialMonitor = await this.monitorProfileMapper.findById(trialOwnerMonitorId);
      const contact = this.toContactDto(trialMonitor);
      if (contact) {
        return contact;
      }
    }

    return null;
  }

  private toContactDto(
    monitor: { id: string; status: string; displayName: string; wechatQrKey: string | null } | null
  ): ParentBrowseMonitorContactDto | null {
    if (!monitor || monitor.status === 'RESIGNED') {
      return null;
    }
    const qrKey = monitor.wechatQrKey?.trim() ?? '';
    if (!qrKey) {
      return null;
    }
    return {
      monitorProfileId: monitor.id,
      monitorDisplayName: monitor.displayName,
      monitorWechatQrKey: qrKey,
    };
  }
}
