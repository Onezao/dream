/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { RoleResolutionSnapshot } from '../identity/identity.types.js';
import { CycleAnchorCalculator } from '../shared/CycleAnchorCalculator.js';
import { SystemConfigService } from '../shared/SystemConfigService.js';
import {
  type AdminOpsTodosQueryInput,
  EmptyOpsCapsulePort,
  EmptyOpsTodoAggregatePort,
  EmptyParentHomeFeedPort,
  EmptyTeacherDashboardPort,
  type MonitorOpsTodosQueryInput,
  type OpsCapsuleDto,
  type OpsCapsulePort,
  type OpsTodoAggregatePort,
  type OpsTodoItemDto,
  type OpsTodoRawItem,
  type OpsTodosResponseDto,
  type ParentAssetsAndBillsDto,
  type ParentAssetsQueryInput,
  type ParentHomeFeedCourseCardDto,
  type ParentHomeFeedDto,
  type ParentHomeFeedPort,
  type ParentHomeFeedQueryInput,
  type ParentRawLessonCandidate,
  type PolicySummaryDto,
  type TeacherCoursewareCardDto,
  type TeacherDashboardPort,
  type TeacherDashboardQueryInput,
  type TeacherHomeDashboardDto,
  type TeacherLessonCardDto,
  type TeacherRawCoursewareCandidate,
  type TeacherRawLessonSlot,
  type TeachingCycleDto,
} from './workspace.types.js';

const MS_PER_HOUR = 3_600_000;
const CROSS_GROUP_RESCUE_WINDOW_MS = 3 * MS_PER_HOUR;
const CROSS_GROUP_RESCUE_MIN_GRACE_MS = 1 * MS_PER_HOUR;
const ADJACENT_CLASS_MAX_GAP_MINUTES = 30;
const SUMMARY_PREVIEW_MAX_LENGTH = 40;
const GLOBAL_CYCLE_ANCHOR_CONFIG_KEY = 'global_4week_anchor_monday';
const CAN_LEAVE_MIN_SECONDS = 24 * 60 * 60;
const CAN_RESCHEDULE_MIN_SECONDS = 3 * 60 * 60;

const DEFAULT_POLICY_SUMMARY: PolicySummaryDto = {
  about: {
    version: '1.0.0',
    effectiveDate: '2026-01-01',
    url: '/policies/about',
  },
  terms: {
    version: '1.0.0',
    effectiveDate: '2026-01-01',
    url: '/policies/terms',
  },
  privacy: {
    version: '1.0.0',
    effectiveDate: '2026-01-01',
    url: '/policies/privacy',
  },
};

export interface WorkspaceHomeServiceDeps {
  systemConfigService?: SystemConfigService;
  parentHomeFeedPort?: ParentHomeFeedPort;
  teacherDashboardPort?: TeacherDashboardPort;
  opsCapsulePort?: OpsCapsulePort;
  opsTodoAggregatePort?: OpsTodoAggregatePort;
  policySummary?: PolicySummaryDto;
  now?: () => number;
}

function truncateSummaryPreview(rawNote: string): string {
  const collapsed = rawNote.replace(/[\r\n]+/g, ' ').trim();
  if (collapsed.length <= SUMMARY_PREVIEW_MAX_LENGTH) {
    return collapsed;
  }
  return collapsed.slice(0, SUMMARY_PREVIEW_MAX_LENGTH);
}

function parseTimeToMinutes(timeStr: string): number {
  const parts = timeStr.trim().split(':');
  const hours = Number(parts[0] ?? 0);
  const minutes = Number(parts[1] ?? 0);
  return hours * 60 + minutes;
}

function candidatesOverlap(a: ParentRawLessonCandidate, b: ParentRawLessonCandidate): boolean {
  if (a.studentProfileId !== b.studentProfileId || a.lessonDate !== b.lessonDate) {
    return false;
  }
  const aStart = parseTimeToMinutes(a.startTime);
  const aEnd = parseTimeToMinutes(a.endTime);
  const bStart = parseTimeToMinutes(b.startTime);
  const bEnd = parseTimeToMinutes(b.endTime);
  return aStart < bEnd && bStart < aEnd;
}

function compareParentCandidates(a: ParentRawLessonCandidate, b: ParentRawLessonCandidate): number {
  if (a.lessonDate !== b.lessonDate) {
    return a.lessonDate < b.lessonDate ? -1 : 1;
  }
  const aStart = parseTimeToMinutes(a.startTime);
  const bStart = parseTimeToMinutes(b.startTime);
  if (aStart !== bStart) {
    return aStart - bStart;
  }
  if (a.kind !== b.kind) {
    return a.kind === '1v1' ? -1 : 1;
  }
  return 0;
}

function selectPrimaryCourseware(
  candidates: TeacherRawCoursewareCandidate[],
  currentTeacherId: string,
  isSub: boolean,
  originalTeacherId: string | null
): TeacherCoursewareCardDto | null {
  if (candidates.length === 0) {
    return null;
  }

  const sorted = [...candidates].sort((a, b) => {
    // 1. Primary update teacher is current teacher
    const aIsCurrent = a.primaryUpdateTeacherId === currentTeacherId ? 1 : 0;
    const bIsCurrent = b.primaryUpdateTeacherId === currentTeacherId ? 1 : 0;
    if (aIsCurrent !== bIsCurrent) {
      return bIsCurrent - aIsCurrent;
    }

    // 2. For Sub lessons, original teacher's primary courseware
    if (isSub && originalTeacherId) {
      const aIsOrig = a.primaryUpdateTeacherId === originalTeacherId ? 1 : 0;
      const bIsOrig = b.primaryUpdateTeacherId === originalTeacherId ? 1 : 0;
      if (aIsOrig !== bIsOrig) {
        return bIsOrig - aIsOrig;
      }
    }

    // 3. Latest progressUpdatedAt DESC
    const aUpdated = a.progressUpdatedAt ? Date.parse(a.progressUpdatedAt) : -1;
    const bUpdated = b.progressUpdatedAt ? Date.parse(b.progressUpdatedAt) : -1;
    if (aUpdated !== bUpdated) {
      return bUpdated - aUpdated;
    }

    // 4. Binding sortOrder ASC
    return a.sortOrder - b.sortOrder;
  });

  const primary = sorted[0];
  return {
    totalActiveCourses: candidates.length,
    primaryTitle: primary.title,
    summaryPreview: truncateSummaryPreview(primary.rawNote),
    fullNote: primary.rawNote,
    updatedAt: primary.progressUpdatedAt,
  };
}

function canMergeTeacherSlots(prev: TeacherRawLessonSlot, curr: TeacherRawLessonSlot): boolean {
  if (prev.lessonDate !== curr.lessonDate || prev.kind !== curr.kind) {
    return false;
  }

  const sameStudent =
    prev.kind === '1v1' &&
    Boolean(prev.studentProfileId) &&
    prev.studentProfileId === curr.studentProfileId;
  const sameClass =
    prev.kind === 'group_class' && Boolean(prev.classId) && prev.classId === curr.classId;

  if (!sameStudent && !sameClass) {
    return false;
  }

  const prevEnd = parseTimeToMinutes(prev.endTime);
  const currStart = parseTimeToMinutes(curr.startTime);
  const gap = currStart - prevEnd;
  return gap <= ADJACENT_CLASS_MAX_GAP_MINUTES;
}

function mergeTeacherSlots(
  slots: TeacherRawLessonSlot[],
  currentTeacherId: string,
  candidatesByTarget: Record<string, TeacherRawCoursewareCandidate[]>
): TeacherLessonCardDto[] {
  if (slots.length === 0) {
    return [];
  }

  const sorted = [...slots].sort((a, b) => {
    if (a.lessonDate !== b.lessonDate) {
      return a.lessonDate < b.lessonDate ? -1 : 1;
    }
    return parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime);
  });

  const groups: TeacherRawLessonSlot[][] = [];
  for (const slot of sorted) {
    const lastGroup = groups[groups.length - 1];
    if (lastGroup && canMergeTeacherSlots(lastGroup[lastGroup.length - 1], slot)) {
      lastGroup.push(slot);
    } else {
      groups.push([slot]);
    }
  }

  return groups.map((group) => {
    const first = group[0];
    let latestEndSlot = first;
    let totalMinutes = 0;
    let isSub = false;
    let originalTeacherId: string | null = first.originalTeacherId;
    const allCandidates: TeacherRawCoursewareCandidate[] = [];
    const seenCoursewareIds = new Set<string>();

    for (const slot of group) {
      const startMin = parseTimeToMinutes(slot.startTime);
      const endMin = parseTimeToMinutes(slot.endTime);
      totalMinutes += Math.max(0, endMin - startMin);

      if (parseTimeToMinutes(slot.endTime) > parseTimeToMinutes(latestEndSlot.endTime)) {
        latestEndSlot = slot;
      }
      if (slot.isSub) {
        isSub = true;
        if (!originalTeacherId && slot.originalTeacherId) {
          originalTeacherId = slot.originalTeacherId;
        }
      }

      const targetKey = slot.kind === 'group_class' ? slot.classId : slot.studentProfileId;
      const slotCandidates =
        slot.coursewareCandidates ?? (targetKey ? candidatesByTarget[targetKey] : undefined) ?? [];
      for (const cw of slotCandidates) {
        if (!seenCoursewareIds.has(cw.coursewareId)) {
          seenCoursewareIds.add(cw.coursewareId);
          allCandidates.push(cw);
        }
      }
    }

    return {
      cardId: first.tsId,
      tsIds: group.map((s) => s.tsId),
      kind: first.kind,
      studentProfileId: first.studentProfileId,
      classId: first.classId,
      studentNickname: first.studentNickname,
      ...(first.studentNote !== undefined ? { studentNote: first.studentNote } : {}),
      lessonDate: first.lessonDate,
      startTime: first.startTime,
      endTime: latestEndSlot.endTime,
      slotCount: group.length,
      totalMinutes,
      isSub,
      originalTeacherId,
      courseware: selectPrimaryCourseware(
        allCandidates,
        currentTeacherId,
        isSub,
        originalTeacherId
      ),
    };
  });
}

function sanitizeOpsTodoItem(item: OpsTodoRawItem): OpsTodoItemDto {
  return {
    todoId: item.todoId,
    ...(item.tsId !== undefined ? { tsId: item.tsId } : {}),
    ...(item.timeslotIds !== undefined ? { timeslotIds: item.timeslotIds } : {}),
    ...(item.ticketIds !== undefined ? { ticketIds: item.ticketIds } : {}),
    ...(item.lessonCount !== undefined ? { lessonCount: item.lessonCount } : {}),
    ...(item.slots !== undefined ? { slots: item.slots } : {}),
    ...(item.isGroup !== undefined ? { isGroup: item.isGroup } : {}),
    ...(item.className !== undefined ? { className: item.className } : {}),
    tierRank: item.tierRank,
    severity: item.severity,
    todoType: item.todoType,
    isCrossGroupRescue: item.isCrossGroupRescue,
    ownerMonitorName: item.ownerMonitorName,
    ...(item.studentNickname !== undefined ? { studentNickname: item.studentNickname } : {}),
    ...(item.teacherDisplayName !== undefined
      ? { teacherDisplayName: item.teacherDisplayName }
      : {}),
    ...(item.lessonDate !== undefined ? { lessonDate: item.lessonDate } : {}),
    ...(item.startTime !== undefined ? { startTime: item.startTime } : {}),
    ...(item.endTime !== undefined ? { endTime: item.endTime } : {}),
    ...(item.category !== undefined ? { category: item.category } : {}),
    ...(item.studentProfileId !== undefined ? { studentProfileId: item.studentProfileId } : {}),
    ...(item.classId !== undefined ? { classId: item.classId } : {}),
    ...(item.teacherId !== undefined ? { teacherId: item.teacherId } : {}),
    ...(item.orderId !== undefined ? { orderId: item.orderId } : {}),
    ...(item.transferOrderId !== undefined ? { transferOrderId: item.transferOrderId } : {}),
    ...(item.salaryReportId !== undefined ? { salaryReportId: item.salaryReportId } : {}),
    ...(item.overdueAt !== undefined ? { overdueAt: item.overdueAt } : {}),
    ...(item.badgeCode !== undefined ? { badgeCode: item.badgeCode } : {}),
    rescueAllowed: item.rescueAllowed,
  };
}

/**
 * Domain aggregation service for the M0 workspace shell across all 4 roles.
 * Enforces DTO desensitization, 1v1 priority over group classes, adjacent slot merging,
 * deterministic 4-level courseware selection, and strict <3h cross-group rescue visibility.
 */
export class WorkspaceHomeService {
  private readonly systemConfigService: SystemConfigService;
  private readonly parentHomeFeedPort: ParentHomeFeedPort;
  private readonly teacherDashboardPort: TeacherDashboardPort;
  private readonly opsCapsulePort: OpsCapsulePort;
  private readonly opsTodoAggregatePort: OpsTodoAggregatePort;
  private readonly policySummary: PolicySummaryDto;
  private readonly now: () => number;

  constructor(deps: WorkspaceHomeServiceDeps = {}) {
    this.systemConfigService = deps.systemConfigService ?? new SystemConfigService();
    this.parentHomeFeedPort = deps.parentHomeFeedPort ?? new EmptyParentHomeFeedPort();
    this.teacherDashboardPort = deps.teacherDashboardPort ?? new EmptyTeacherDashboardPort();
    this.opsCapsulePort = deps.opsCapsulePort ?? new EmptyOpsCapsulePort();
    this.opsTodoAggregatePort = deps.opsTodoAggregatePort ?? new EmptyOpsTodoAggregatePort();
    this.policySummary = deps.policySummary ?? DEFAULT_POLICY_SUMMARY;
    this.now = deps.now ?? (() => Date.now());
  }

  /**
   * Computes current and next 4-week teaching cycles in Asia/Shanghai.
   * Exposes `anchorMonday` only when `identity.primaryRole === 'admin'`.
   */
  async getTeachingCycle(identity: RoleResolutionSnapshot): Promise<TeachingCycleDto> {
    const rawConfig = await this.systemConfigService.getConfigValue<unknown>(
      GLOBAL_CYCLE_ANCHOR_CONFIG_KEY
    );

    let anchorMonday: string | undefined;
    if (typeof rawConfig === 'string') {
      anchorMonday = rawConfig;
    } else if (rawConfig && typeof rawConfig === 'object') {
      const record = rawConfig as Record<string, unknown>;
      if (typeof record.anchorMonday === 'string') {
        anchorMonday = record.anchorMonday;
      } else if (typeof record.date === 'string') {
        anchorMonday = record.date;
      }
    }

    if (!anchorMonday) {
      throw new ApiError(
        'Invalid global_4week_anchor_monday system config value',
        500,
        'INVALID_CYCLE_ANCHOR_CONFIG'
      );
    }

    const currentMeta = CycleAnchorCalculator.calculateCycle(anchorMonday, this.now());
    const nextMeta = CycleAnchorCalculator.calculateCycle(
      anchorMonday,
      currentMeta.nextCycleStartDate
    );

    const dto: TeachingCycleDto = {
      timezone: 'Asia/Shanghai',
      currentCycle: {
        startDate: currentMeta.cycleStartDate,
        endDate: currentMeta.cycleEndDate,
        weekIndex: currentMeta.weekInCycle as 1 | 2 | 3 | 4,
      },
      nextCycle: {
        startDate: nextMeta.cycleStartDate,
        endDate: nextMeta.cycleEndDate,
      },
    };

    if (identity.primaryRole === 'admin') {
      dto.anchorMonday = currentMeta.anchorDate;
    }

    return dto;
  }

  /**
   * Returns current public policy document versions and effective dates.
   */
  async getCurrentPolicies(): Promise<PolicySummaryDto> {
    return this.policySummary;
  }

  /**
   * Aggregates the parent workspace home feed with 1v1 priority over group classes,
   * group class privacy stripping, account-level paid-order QR gating, and 40-char note truncation.
   */
  async getParentHomeFeed(
    identity: RoleResolutionSnapshot,
    query: ParentHomeFeedQueryInput
  ): Promise<ParentHomeFeedDto> {
    const raw = await this.parentHomeFeedPort.getRawHomeFeed({
      accountId: identity.accountId,
      studentProfileId: query.studentProfileId,
    });

    let courseCard: ParentHomeFeedCourseCardDto | null = null;
    if (raw.nextLessonCandidates.length > 0) {
      const sorted = [...raw.nextLessonCandidates].sort(compareParentCandidates);
      let selected = sorted[0];

      // If a 1v1 lesson overlaps with the selected group_class for the same child/slot, prioritize 1v1
      if (selected.kind === 'group_class') {
        const overlapping1v1 = sorted.find(
          (candidate) => candidate.kind === '1v1' && candidatesOverlap(candidate, selected)
        );
        if (overlapping1v1) {
          selected = overlapping1v1;
        }
      }

      // Merge adjacent same-day, same-student, same-teacher, same-kind lessons (gap <= 30m)
      const sameTeacher = (a: ParentRawLessonCandidate, b: ParentRawLessonCandidate): boolean => {
        if (a.teacherId && b.teacherId) {
          return a.teacherId === b.teacherId;
        }
        return a.teacherDisplayName === b.teacherDisplayName;
      };

      const selectedStartMin = parseTimeToMinutes(selected.startTime);
      const mergeable = sorted
        .filter(
          (candidate) =>
            candidate.lessonDate === selected.lessonDate &&
            candidate.studentProfileId === selected.studentProfileId &&
            candidate.kind === selected.kind &&
            sameTeacher(candidate, selected) &&
            parseTimeToMinutes(candidate.startTime) >= selectedStartMin
        )
        .sort((a, b) => parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime));

      let mergedEndTime = selected.endTime;
      let mergedEndMin = parseTimeToMinutes(selected.endTime);
      let mergedSlotCount = 0;

      for (const candidate of mergeable) {
        const candStartMin = parseTimeToMinutes(candidate.startTime);
        if (mergedSlotCount === 0) {
          mergedSlotCount += candidate.slotCount ?? 1;
          const candEndMin = parseTimeToMinutes(candidate.endTime);
          if (candEndMin > mergedEndMin) {
            mergedEndMin = candEndMin;
            mergedEndTime = candidate.endTime;
          }
          continue;
        }
        if (candStartMin - mergedEndMin <= ADJACENT_CLASS_MAX_GAP_MINUTES) {
          mergedSlotCount += candidate.slotCount ?? 1;
          const candEndMin = parseTimeToMinutes(candidate.endTime);
          if (candEndMin > mergedEndMin) {
            mergedEndMin = candEndMin;
            mergedEndTime = candidate.endTime;
          }
        } else {
          break;
        }
      }

      if (mergedSlotCount === 0) {
        mergedSlotCount = selected.slotCount ?? 1;
      }

      const isGroup = selected.kind === 'group_class';
      courseCard = {
        kind: selected.kind,
        studentProfileId: selected.studentProfileId,
        studentNickname: selected.studentNickname,
        lessonDate: selected.lessonDate,
        startTime: selected.startTime,
        endTime: mergedEndTime,
        ...(selected.teacherId !== undefined ? { teacherId: selected.teacherId } : {}),
        teacherDisplayName: selected.teacherDisplayName,
        countdownSeconds: selected.countdownSeconds,
        accountHasPaidOrder: raw.accountHasPaidOrder,
        teacherClassinQrKey: raw.accountHasPaidOrder ? selected.teacherClassinQrKey : null,
        monitorWechatQrKey: selected.monitorWechatQrKey,
        monitorProfileId: selected.monitorProfileId ?? null,
        canLeave:
          !isGroup &&
          selected.countdownSeconds >= CAN_LEAVE_MIN_SECONDS &&
          (selected.canLeave ?? true),
        canReschedule:
          !isGroup &&
          selected.countdownSeconds >= CAN_RESCHEDULE_MIN_SECONDS &&
          (selected.canReschedule ?? true),
        slotCount: mergedSlotCount,
        ...(selected.otherChildrenCount !== undefined
          ? { otherChildrenCount: selected.otherChildrenCount }
          : {}),
      };
    }

    const coursewareCard = raw.coursewareCandidate
      ? {
          totalActiveCourses: raw.coursewareCandidate.totalActiveCourses,
          isGroupReadOnly: raw.coursewareCandidate.isGroupReadOnly,
          primaryTitle: raw.coursewareCandidate.primaryTitle,
          summaryPreview: truncateSummaryPreview(raw.coursewareCandidate.rawNote),
          updatedAt: raw.coursewareCandidate.updatedAt,
          ...(raw.coursewareCandidate.items !== undefined
            ? { items: raw.coursewareCandidate.items }
            : {}),
        }
      : null;

    return {
      filterStudentProfileId: query.studentProfileId ?? raw.filterStudentProfileId,
      notificationCard: raw.notificationCard,
      courseCard,
      reminderCard: raw.reminderCard,
      assetCard: raw.assetCard,
      coursewareCard,
      ...(raw.emptyCourseMonitorContact !== undefined
        ? { emptyCourseMonitorContact: raw.emptyCourseMonitorContact }
        : {}),
    };
  }

  /**
   * Delegates parent assets, booked timeslots, orders, and movements to ParentHomeFeedPort.
   */
  async getParentAssetsAndBills(
    identity: RoleResolutionSnapshot,
    query: ParentAssetsQueryInput
  ): Promise<ParentAssetsAndBillsDto> {
    return this.parentHomeFeedPort.getAssetsAndBills({
      accountId: identity.accountId,
      query,
    });
  }

  /**
   * Aggregates teacher weekly summary and upcoming/completed lesson cards.
   * Merges adjacent same-day classes (<= 30m gap), strips studentRealName,
   * and selects primary courseware deterministically across 4 priority levels.
   */
  async getTeacherHomeDashboard(
    identity: RoleResolutionSnapshot,
    query: TeacherDashboardQueryInput
  ): Promise<TeacherHomeDashboardDto> {
    const teacherProfileId = identity.teacherProfile?.id ?? identity.accountId;
    const raw = await this.teacherDashboardPort.getRawDashboard({
      accountId: identity.accountId,
      teacherProfileId,
      upcomingOffset: query.upcomingOffset,
      completedOffset: query.completedOffset,
      limit: query.limit,
    });

    const candidatesByTarget = raw.coursewareCandidatesByTarget ?? {};

    return {
      weeklySummary: raw.weeklySummary,
      upcomingClasses: mergeTeacherSlots(
        raw.upcomingSlots,
        teacherProfileId,
        candidatesByTarget
      ),
      completedClasses: mergeTeacherSlots(
        raw.completedSlots,
        teacherProfileId,
        candidatesByTarget
      ),
      upcomingTotal: raw.upcomingTotal,
      completedTotal: raw.completedTotal,
      hasMoreUpcoming: raw.hasMoreUpcoming,
      hasMoreCompleted: raw.hasMoreCompleted,
    };
  }

  /**
   * Delegates monitor/admin 36px home overview capsule counts to OpsCapsulePort.
   */
  async getOpsCapsule(
    identity: RoleResolutionSnapshot,
    targetRole?: 'monitor' | 'admin'
  ): Promise<OpsCapsuleDto> {
    const role = targetRole ?? (identity.primaryRole === 'admin' ? 'admin' : 'monitor');
    return this.opsCapsulePort.getOpsCapsule({
      accountId: identity.accountId,
      role,
      monitorProfileId: identity.monitorProfile?.id,
    });
  }

  /**
   * Aggregates monitor Tab 3 ops todos, enforcing strict <3h cross-group rescue visibility
   * and stripping PII fields on all returned items.
   */
  async getMonitorOpsTodos(
    identity: RoleResolutionSnapshot,
    query: MonitorOpsTodosQueryInput
  ): Promise<OpsTodosResponseDto> {
    const nowMs = this.now();
    const raw = await this.opsTodoAggregatePort.getOpsTodos({
      role: 'monitor',
      accountId: identity.accountId,
      monitorProfileId: identity.monitorProfile?.id,
      nowMs,
      query,
    });

    const filteredItems = raw.items
      .filter((item) => {
        if (!item.isCrossGroupRescue) {
          return true;
        }
        if (item.lessonStartAtMs === undefined) {
          return false;
        }
        return (
          item.lessonStartAtMs - nowMs < CROSS_GROUP_RESCUE_WINDOW_MS &&
          item.lessonStartAtMs - nowMs >= -CROSS_GROUP_RESCUE_MIN_GRACE_MS
        );
      })
      .map(sanitizeOpsTodoItem);

    return {
      counts: raw.counts,
      items: filteredItems,
      nextCursor: raw.nextCursor,
      hasMore: raw.hasMore,
    };
  }

  /**
   * Aggregates admin Tab 3 school-wide ops todos and strips raw PII fields.
   */
  async getAdminOpsTodos(
    identity: RoleResolutionSnapshot,
    query: AdminOpsTodosQueryInput
  ): Promise<OpsTodosResponseDto> {
    const nowMs = this.now();
    const raw = await this.opsTodoAggregatePort.getOpsTodos({
      role: 'admin',
      accountId: identity.accountId,
      monitorProfileId: identity.monitorProfile?.id,
      nowMs,
      query,
    });

    return {
      counts: raw.counts,
      items: raw.items.map(sanitizeOpsTodoItem),
      nextCursor: raw.nextCursor,
      hasMore: raw.hasMore,
    };
  }
}
