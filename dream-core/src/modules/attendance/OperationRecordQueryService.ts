/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  OperationRecordMapper,
  type ListOperationRecordsFilter,
  type OperationRecordEntity,
  type OperationRecordMonitorFacet,
} from '../../db/OperationRecordMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type { TimeslotRecord } from '../orders/orders.types.js';
import { TimeSlotClock } from '../scheduling/scheduling.types.js';
import { EntityDisplayCacheService } from '../shared/EntityDisplayCacheService.js';
import type { AttendanceActorContext } from './attendance.types.js';

export const OPERATION_RECORD_CATEGORIES = [
  'SUBSTITUTION',
  'LEAVE_RESCHEDULE',
  'ANOMALY',
  'SCHEDULING',
] as const;

export type OperationRecordCategory = (typeof OPERATION_RECORD_CATEGORIES)[number];

/**
 * Exhaustive mapping from the 4 filter categories to all active operation record action codes.
 * Zero dead enums (`SCHEDULE_BATCH` removed).
 */
export const OPERATION_RECORD_CATEGORY_ACTION_TYPES: Record<OperationRecordCategory, string[]> = {
  LEAVE_RESCHEDULE: [
    'ONE_ON_ONE_LEAVE',
    'STUDENT_ABSENT_DEDUCT',
    'SAME_TEACHER_MOVE',
    'CHANGE_STUDENT',
    'TEACHER_LEAVE',
    'TEACHER_LEAVE_RESUME',
    'TEACHER_LEAVE_PROXY',
  ],
  SUBSTITUTION: [
    'ONE_STEP_SUB_ASSIGN',
    'ONE_STEP_LEAVE_ONLY',
    'ASSIGN_SUB',
    'REVOKE_SUB',
    'GROUP_PAUSE',
    'PARENT_PENDING_RELEASE',
  ],
  ANOMALY: [
    'STUDENT_ABSENT',
    'TEACHER_ABSENT',
    'TEACHER_LATE',
    'TEACHER_EARLY_LEAVE',
    'RESTORE_NORMAL',
    'ANOMALY_REFUND',
    'ANOMALY_REFUND_UNATTENDED',
  ],
  SCHEDULING: ['UNSCHEDULE_TO_POOL', 'UNSCHEDULE_BATCH', 'SLOT_LOCK', 'SLOT_UNLOCK'],
};

/**
 * Actions whose underlying `timeslots` row is mutated or cleared (set to NULL)
 * during execution. Legacy rows missing write-time `context_json` snapshots MUST NOT
 * fall back to mutable `timeslots` columns for display or date/entity navigation.
 */
const NO_MUTABLE_TIMESLOT_FALLBACK_ACTIONS = new Set<string>([
  'ONE_ON_ONE_LEAVE',
  'STUDENT_ABSENT_DEDUCT',
  'UNSCHEDULE_TO_POOL',
  'UNSCHEDULE_BATCH',
  'SAME_TEACHER_MOVE',
  'CHANGE_STUDENT',
]);

const SINGLE_SLOT_CALENDAR_NAV_ACTIONS = new Set<string>([
  'SLOT_LOCK',
  'SLOT_UNLOCK',
  'TEACHER_LEAVE_PROXY',
  'TEACHER_LEAVE',
  'TEACHER_LEAVE_RESUME',
]);

const LEGACY_ASSIGN_SUB_REGEX = /Assigned substitute ([A-Za-z0-9_-]{8,12})/;
const LEGACY_UNSCHEDULE_DETAIL_REGEX =
  /Unscheduled\s+(ONE_ON_ONE|GROUP)\s+timeslot\s+(\d{4}-\d{2}-\d{2})\s+([01]\d|2[0-3]):(00|30)/;
const ISO_DATE_REGEX = /(\d{4}-\d{2}-\d{2})/;

export interface OperationRecordsQuery {
  from?: string;
  to?: string;
  category?: OperationRecordCategory;
  sort?: 'newest' | 'oldest';
  monitorId?: string;
  page?: number;
  pageSize?: number;
}

export interface OperationRecordDisplayDto {
  lessonDate: string | null;
  slotStartAt: string | null;
  slotEndAt: string | null;
  slotCount: number | null;
  slotKind: string | null;
  studentNickname: string | null;
  teacherName: string | null;
  subTeacherName: string | null;
  className: string | null;
  classShortName: string | null;
  responsibility: string | null;
  targetDate: string | null;
  targetSlotStartAt: string | null;
  targetStudentNickname: string | null;
  isCrossFamily: boolean;
  returnedToPool: boolean;
  counts: Record<string, number> | null;
  legacyFallbackText: string | null;
}

export interface OperationRecordNavigationDto {
  timeslotId: string | null;
  studentProfileId: string | null;
  teacherId: string | null;
  classId: string | null;
  lessonDate: string | null;
}

export interface OperationRecordListItemDto {
  id: string;
  operatorId: string;
  operatorName: string;
  operatorRole: string;
  actionType: string;
  cardVariant: string;
  targetSummary: string;
  detailSummary: string;
  responsibleTeacherId: string | null;
  isUnder3h: boolean;
  isPostStart: boolean;
  isCrossGroupRescue: boolean;
  isCrossHighTier: boolean;
  origOwnerName: string | null;
  reason: string | null;
  createdAt: Date;
  display: OperationRecordDisplayDto;
  navigation: OperationRecordNavigationDto;
}

export interface ListOperationRecordsResult {
  items: OperationRecordListItemDto[];
  total: number;
  page: number;
  pageSize: number;
  monitorFacets: OperationRecordMonitorFacet[];
}

export interface OperationRecordQueryServiceDeps {
  operationRecordMapper?: OperationRecordMapper;
  timeslotMapper?: TimeslotMapper;
  entityDisplayCacheService?: EntityDisplayCacheService;
  now?: () => Date;
}

/** UTC+8 natural-day start (00:00 +08:00) as a UTC instant. */
function utc8DayStart(dateStr: string): Date {
  const { year, month, day } = TimeSlotClock.parseIsoDate(dateStr);
  return new Date(Date.UTC(year, month - 1, day, -8, 0, 0, 0));
}

/** UTC+8 natural-day end (23:59:59.999 +08:00, inclusive) as a UTC instant. */
function utc8DayEnd(dateStr: string): Date {
  const { year, month, day } = TimeSlotClock.parseIsoDate(dateStr);
  return new Date(Date.UTC(year, month - 1, day, 16, 0, 0, 0) - 1);
}

function readString(
  ctx: Record<string, unknown> | null,
  key: string
): string | null {
  if (!ctx) {
    return null;
  }
  const val = ctx[key];
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

function readNumber(
  ctx: Record<string, unknown> | null,
  key: string
): number | null {
  if (!ctx) {
    return null;
  }
  const val = ctx[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function readStringArray(
  ctx: Record<string, unknown> | null,
  key: string
): string[] {
  if (!ctx) {
    return [];
  }
  const val = ctx[key];
  if (!Array.isArray(val)) {
    return [];
  }
  const result: string[] = [];
  for (const entry of val) {
    if (typeof entry === 'string') {
      const trimmed = entry.trim();
      if (trimmed.length > 0) {
        result.push(trimmed);
      }
    }
  }
  return result;
}

/** Extracts the primary timeslot ID pointer from `contextJson`. */
function extractPrimaryTimeslotId(
  contextJson: Record<string, unknown> | null
): string | null {
  const single = readString(contextJson, 'timeslotId');
  if (single) {
    return single;
  }
  const ids = readStringArray(contextJson, 'timeslotIds');
  if (ids.length > 0) {
    return ids[0];
  }
  const target = readString(contextJson, 'targetTimeslotId');
  if (target) {
    return target;
  }
  const cancelled = readString(contextJson, 'cancelledTimeslotId');
  if (cancelled) {
    return cancelled;
  }
  const affected = readStringArray(contextJson, 'affectedTimeslotIds');
  if (affected.length > 0) {
    return affected[0];
  }
  const resumed = readStringArray(contextJson, 'resumedTimeslotIds');
  if (resumed.length > 0) {
    return resumed[0];
  }
  const undone = readStringArray(contextJson, 'undoneSlotIds');
  if (undone.length > 0) {
    return undone[0];
  }
  return null;
}

function extractLegacySubTeacherId(item: OperationRecordEntity): string | null {
  if (item.actionType !== 'ASSIGN_SUB') {
    return null;
  }
  const match = LEGACY_ASSIGN_SUB_REGEX.exec(item.detailSummary);
  return match ? match[1] : null;
}

function extractLegacyUnscheduleMeta(
  item: OperationRecordEntity
): { slotKind: string; lessonDate: string; slotStartAt: string } | null {
  if (item.actionType !== 'UNSCHEDULE_TO_POOL') {
    return null;
  }
  const match = LEGACY_UNSCHEDULE_DETAIL_REGEX.exec(item.detailSummary);
  if (!match) {
    return null;
  }
  return {
    slotKind: match[1],
    lessonDate: match[2],
    slotStartAt: `${match[3]}:${match[4]}`,
  };
}

function extractCounts(
  actionType: string,
  ctx: Record<string, unknown> | null
): Record<string, number> | null {
  if (!ctx) {
    return null;
  }
  if (actionType === 'TEACHER_LEAVE') {
    const affected = readStringArray(ctx, 'affectedTimeslotIds');
    const idle = readStringArray(ctx, 'idleSlotStarts');
    if (affected.length > 0 || idle.length > 0) {
      return { scheduled: affected.length, idle: idle.length };
    }
    return null;
  }
  if (actionType === 'TEACHER_LEAVE_RESUME') {
    const resumed = readStringArray(ctx, 'resumedTimeslotIds');
    const restoredIdle = readStringArray(ctx, 'restoredIdleSlots');
    const skipped = readStringArray(ctx, 'skippedAssignedTimeslotIds');
    if (resumed.length > 0 || restoredIdle.length > 0 || skipped.length > 0) {
      return {
        resumed: resumed.length,
        restoredIdle: restoredIdle.length,
        skipped: skipped.length,
      };
    }
    return null;
  }
  if (actionType === 'UNSCHEDULE_BATCH') {
    const undone = readNumber(ctx, 'undoneCount');
    const skipped = readNumber(ctx, 'skippedCount');
    if (undone !== null || skipped !== null) {
      return { undone: undone ?? 0, skipped: skipped ?? 0 };
    }
    return null;
  }
  return null;
}

/**
 * Query service for paginated, IDOR-scoped, and display-enriched operation records.
 * Enforces anti-tampering rules: prefers write-time immutable `context_json` snapshots,
 * never reads mutable `timeslots` columns for cleared/overwritten actions, and never
 * fabricates missing `origOwnerName`.
 */
export class OperationRecordQueryService {
  private readonly operationRecordMapper: OperationRecordMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly entityDisplayCacheService: EntityDisplayCacheService;
  private readonly now: () => Date;

  constructor(deps: OperationRecordQueryServiceDeps = {}) {
    this.operationRecordMapper = deps.operationRecordMapper ?? new OperationRecordMapper();
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper();
    this.entityDisplayCacheService =
      deps.entityDisplayCacheService ?? new EntityDisplayCacheService();
    this.now = deps.now ?? (() => new Date());
  }

  async listOperationRecords(
    actor: AttendanceActorContext,
    query: OperationRecordsQuery = {}
  ): Promise<ListOperationRecordsResult> {
    if (actor.role !== 'ADMIN' && actor.role !== 'MONITOR') {
      throw new ApiError('Only monitors and admins can view operation records', 403, 'FORBIDDEN');
    }

    const page = query.page ?? 1;
    const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 50);
    const offset = (page - 1) * pageSize;
    // Monitor is always scoped to self; admin may optionally filter by a monitor.
    const operatorId = actor.role === 'ADMIN' ? query.monitorId : actor.accountId;

    const currentNow = this.now();
    const from = query.from
      ? utc8DayStart(query.from)
      : utc8DayStart(TimeSlotClock.addDaysIsoDate(TimeSlotClock.getTodayDateUtc8(currentNow), -7));
    const to = query.to ? utc8DayEnd(query.to) : currentNow;
    const actionTypes = query.category
      ? OPERATION_RECORD_CATEGORY_ACTION_TYPES[query.category]
      : undefined;

    const filter: ListOperationRecordsFilter = {
      operatorId,
      actionTypes,
      from,
      to,
      sort: query.sort ?? 'newest',
      limit: pageSize,
      offset,
    };

    // Facets are admin-only and intentionally ignore `monitorId`, so selecting a
    // monitor never shrinks the set of selectable monitors. A facet failure must
    // not block the list, so it degrades to an empty array.
    const monitorFacetsPromise: Promise<OperationRecordMonitorFacet[]> =
      actor.role === 'ADMIN'
        ? this.operationRecordMapper
            .listMonitorFacets({ actionTypes, from, to })
            .catch(() => [] as OperationRecordMonitorFacet[])
        : Promise.resolve([]);

    const [rows, total, monitorFacets] = await Promise.all([
      this.operationRecordMapper.list(filter),
      this.operationRecordMapper.count(filter),
      monitorFacetsPromise,
    ]);

    const items = await this.enrichRecords(rows);
    return {
      items,
      total,
      page,
      pageSize,
      monitorFacets,
    };
  }

  private async enrichRecords(
    items: OperationRecordEntity[]
  ): Promise<OperationRecordListItemDto[]> {
    if (items.length === 0) {
      return [];
    }

    // 1. Collect all timeslot IDs across single & array context fields (max 1 batch query).
    const timeslotIds = new Set<string>();
    for (const item of items) {
      const tsId = extractPrimaryTimeslotId(item.contextJson);
      if (tsId) {
        timeslotIds.add(tsId);
      }
    }

    const timeslotsById = new Map<string, TimeslotRecord>();
    if (timeslotIds.size > 0) {
      const records = await this.timeslotMapper.findByIds([...timeslotIds]);
      for (const record of records) {
        timeslotsById.set(record.id, record);
      }
    }

    // 2. Collect entity IDs for at most 1 round of EntityDisplayCacheService batch lookups.
    const teacherIds = new Set<string>();
    const studentIds = new Set<string>();
    const classIds = new Set<string>();

    for (const item of items) {
      const ctx = item.contextJson;
      const blockMutableTs = NO_MUTABLE_TIMESLOT_FALLBACK_ACTIONS.has(item.actionType);
      const tsId = extractPrimaryTimeslotId(ctx);
      const ts = !blockMutableTs && tsId ? timeslotsById.get(tsId) : undefined;

      const teacherId =
        readString(ctx, 'teacherId') ??
        readString(ctx, 'origTeacherId') ??
        item.responsibleTeacherId ??
        ts?.originalTeacherId ??
        null;
      if (teacherId) {
        teacherIds.add(teacherId);
      }

      const subTeacherId = readString(ctx, 'subTeacherId') ?? extractLegacySubTeacherId(item);
      if (subTeacherId) {
        teacherIds.add(subTeacherId);
      }

      const studentId =
        readString(ctx, 'fromStudentProfileId') ??
        readString(ctx, 'studentProfileId') ??
        ts?.actualStudentProfileId ??
        ts?.studentProfileId ??
        null;
      if (studentId) {
        studentIds.add(studentId);
      }

      const targetStudentId = readString(ctx, 'toStudentProfileId');
      if (targetStudentId) {
        studentIds.add(targetStudentId);
      }

      const classId = readString(ctx, 'classId') ?? ts?.classId ?? null;
      if (classId) {
        classIds.add(classId);
      }
    }

    const [teacherMap, studentMap, classMap] = await Promise.all([
      teacherIds.size > 0
        ? this.entityDisplayCacheService.getTeacherDisplayByIds([...teacherIds])
        : Promise.resolve(new Map()),
      studentIds.size > 0
        ? this.entityDisplayCacheService.getStudentDisplayByIds([...studentIds])
        : Promise.resolve(new Map()),
      classIds.size > 0
        ? this.entityDisplayCacheService.getClassDisplayByIds([...classIds])
        : Promise.resolve(new Map()),
    ]);

    return items.map((item) => {
      const ctx = item.contextJson;
      const blockMutableTs = NO_MUTABLE_TIMESLOT_FALLBACK_ACTIONS.has(item.actionType);
      const tsId = extractPrimaryTimeslotId(ctx);
      const ts = !blockMutableTs && tsId ? timeslotsById.get(tsId) : undefined;

      const legacyUnschedule = extractLegacyUnscheduleMeta(item);
      const isMove = item.actionType === 'SAME_TEACHER_MOVE';
      const isChangeStudent = item.actionType === 'CHANGE_STUDENT';

      const lessonDate = isMove
        ? readString(ctx, 'origLessonDate')
        : (readString(ctx, 'lessonDate') ??
            ts?.lessonDate ??
            legacyUnschedule?.lessonDate ??
            (SINGLE_SLOT_CALENDAR_NAV_ACTIONS.has(item.actionType)
              ? (ISO_DATE_REGEX.exec(item.targetSummary)?.[1] ?? null)
              : null));

      const slotStartAt = isMove
        ? readString(ctx, 'origSlotStartAt')
        : (readString(ctx, 'slotStartAt') ??
            ts?.slotStartAt ??
            legacyUnschedule?.slotStartAt ??
            null);

      const slotEndAt = isMove
        ? null
        : (readString(ctx, 'slotEndAt') ?? ts?.slotEndAt ?? null);

      const slotCount =
        readNumber(ctx, 'slotCount') ??
        (readStringArray(ctx, 'timeslotIds').length > 0
          ? readStringArray(ctx, 'timeslotIds').length
          : readStringArray(ctx, 'undoneSlotIds').length > 0
            ? readStringArray(ctx, 'undoneSlotIds').length
            : tsId
              ? 1
              : null);

      const slotKind =
        readString(ctx, 'slotKind') ?? ts?.slotKind ?? legacyUnschedule?.slotKind ?? null;

      const teacherId =
        readString(ctx, 'teacherId') ??
        readString(ctx, 'origTeacherId') ??
        item.responsibleTeacherId ??
        ts?.originalTeacherId ??
        null;

      const subTeacherId = readString(ctx, 'subTeacherId') ?? extractLegacySubTeacherId(item);

      const studentId = isChangeStudent
        ? readString(ctx, 'fromStudentProfileId')
        : (readString(ctx, 'studentProfileId') ??
            ts?.actualStudentProfileId ??
            ts?.studentProfileId ??
            null);

      const targetStudentId = isChangeStudent ? readString(ctx, 'toStudentProfileId') : null;
      const classId = readString(ctx, 'classId') ?? ts?.classId ?? null;

      const teacherDisplay = teacherId ? teacherMap.get(teacherId) : undefined;
      const subTeacherDisplay = subTeacherId ? teacherMap.get(subTeacherId) : undefined;
      const studentDisplay = studentId ? studentMap.get(studentId) : undefined;
      const targetStudentDisplay = targetStudentId ? studentMap.get(targetStudentId) : undefined;
      const classDisplay = classId ? classMap.get(classId) : undefined;

      const targetDate = isMove ? readString(ctx, 'targetLessonDate') : null;
      const targetSlotStartAt = isMove ? readString(ctx, 'targetSlotStartAt') : null;
      const responsibility = readString(ctx, 'responsibility');
      const isCrossFamily = ctx?.isCrossFamily === true;
      const returnedToPool = ctx?.returnedToPool === true;
      const counts = extractCounts(item.actionType, ctx);

      const missingRequiredSnapshot =
        blockMutableTs &&
        !lessonDate &&
        !slotStartAt &&
        !targetDate &&
        !targetStudentId &&
        !studentId &&
        !classId;

      const legacyFallbackText = missingRequiredSnapshot
        ? item.detailSummary || item.targetSummary || null
        : null;

      const navigation: OperationRecordNavigationDto = {
        timeslotId: tsId,
        studentProfileId: isChangeStudent ? (targetStudentId ?? studentId) : studentId,
        teacherId: SINGLE_SLOT_CALENDAR_NAV_ACTIONS.has(item.actionType)
          ? (readString(ctx, 'teacherId') ?? item.responsibleTeacherId ?? teacherId)
          : teacherId,
        classId,
        lessonDate,
      };

      const { contextJson: _rawContext, ...rest } = item;
      void _rawContext;

      return {
        ...rest,
        cardVariant: item.actionType,
        isPostStart: ctx?.postStart === true,
        isCrossHighTier: ctx?.isCrossHighTier === true,
        origOwnerName: item.origOwnerName ?? null,
        display: {
          lessonDate,
          slotStartAt,
          slotEndAt,
          slotCount,
          slotKind,
          studentNickname: studentDisplay?.canonicalEnglishName ?? null,
          teacherName: teacherDisplay?.displayName ?? null,
          subTeacherName: subTeacherDisplay?.displayName ?? null,
          className: classDisplay?.className ?? null,
          classShortName: classDisplay?.shortName ?? null,
          responsibility,
          targetDate,
          targetSlotStartAt,
          targetStudentNickname: targetStudentDisplay?.canonicalEnglishName ?? null,
          isCrossFamily,
          returnedToPool,
          counts,
          legacyFallbackText,
        },
        navigation,
      };
    });
  }
}
