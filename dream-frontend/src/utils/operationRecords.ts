/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  MonitorRecordFacet,
  OperationRecordDisplayDto,
  OperationRecordItem,
} from '../api/attendance';

export type OperationRecordRange = '7d' | '30d' | 'all';

export type OperationRecordCategory =
  | 'SUBSTITUTION'
  | 'LEAVE_RESCHEDULE'
  | 'ANOMALY'
  | 'SCHEDULING';

export type OperationRecordSort = 'newest' | 'oldest';

export const OPERATION_RECORD_CARD_VARIANTS = [
  'ONE_ON_ONE_LEAVE',
  'STUDENT_ABSENT_DEDUCT',
  'SAME_TEACHER_MOVE',
  'CHANGE_STUDENT',
  'TEACHER_LEAVE',
  'TEACHER_LEAVE_RESUME',
  'TEACHER_LEAVE_PROXY',
  'ONE_STEP_SUB_ASSIGN',
  'ONE_STEP_LEAVE_ONLY',
  'ASSIGN_SUB',
  'REVOKE_SUB',
  'GROUP_PAUSE',
  'PARENT_PENDING_RELEASE',
  'STUDENT_ABSENT',
  'TEACHER_ABSENT',
  'TEACHER_LATE',
  'TEACHER_EARLY_LEAVE',
  'RESTORE_NORMAL',
  'ANOMALY_REFUND',
  'ANOMALY_REFUND_UNATTENDED',
  'UNSCHEDULE_TO_POOL',
  'UNSCHEDULE_BATCH',
  'SLOT_LOCK',
  'SLOT_UNLOCK',
] as const;

export type OperationRecordCardVariant = (typeof OPERATION_RECORD_CARD_VARIANTS)[number];

const OPERATION_RECORD_CARD_VARIANT_SET = new Set<string>(OPERATION_RECORD_CARD_VARIANTS);

export interface OperationRecordsQueryInput {
  range?: OperationRecordRange;
  category?: OperationRecordCategory;
  sort?: OperationRecordSort;
  monitorId?: string;
  page?: number;
  pageSize?: number;
  todayUtc8: string;
}

export interface OperationRecordsQuery {
  from?: string;
  to?: string;
  category?: OperationRecordCategory;
  sort?: OperationRecordSort;
  monitorId?: string;
  page?: number;
  pageSize?: number;
}

export interface FormattedOperationRecordCard {
  variant: string;
  title: string;
  detail: string;
}

type TranslateFn = (key: string, params?: Record<string, string | number>) => string;

/** Adds (or subtracts) whole days from a `YYYY-MM-DD` date string without timezone drift. */
function addDaysIsoDate(isoDate: string, deltaDays: number): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day) + deltaDays * 86_400_000);
  return shifted.toISOString().slice(0, 10);
}

/**
 * Resolves a preset range into inclusive `from`/`to` calendar dates.
 * `7d` passes no bounds so the server applies its default 7-day window.
 * `30d` covers today plus the previous 29 days. `all` starts from 2000-01-01.
 */
export function resolveOperationRecordRange(
  range: OperationRecordRange,
  todayUtc8: string
): { from?: string; to?: string } {
  switch (range) {
    case '30d':
      return { from: addDaysIsoDate(todayUtc8, -29), to: todayUtc8 };
    case 'all':
      return { from: '2000-01-01', to: todayUtc8 };
    case '7d':
    default:
      return {};
  }
}

/**
 * Builds the server query for the operation-records list.
 * Presets map to date bounds; the remaining filters pass through untouched.
 */
export function buildOperationRecordsQuery(
  input: OperationRecordsQueryInput
): OperationRecordsQuery {
  const { from, to } = resolveOperationRecordRange(input.range ?? '7d', input.todayUtc8);
  const query: OperationRecordsQuery = {};
  if (from) query.from = from;
  if (to) query.to = to;
  if (input.category) query.category = input.category;
  if (input.sort) query.sort = input.sort;
  if (input.monitorId) query.monitorId = input.monitorId;
  if (input.page !== undefined) query.page = input.page;
  if (input.pageSize !== undefined) query.pageSize = input.pageSize;
  return query;
}

/**
 * Returns the monitor facets to render. Expanded shows every facet in server
 * order; collapsed shows the first three plus the selected facet when it falls
 * outside the top three, so an active filter never loses its pill.
 */
export function visibleMonitorFacets(
  facets: readonly MonitorRecordFacet[],
  expanded: boolean,
  selectedOperatorId?: string
): MonitorRecordFacet[] {
  if (expanded) return [...facets];
  const top = facets.slice(0, 3);
  if (!selectedOperatorId || top.some((f) => f.operatorId === selectedOperatorId)) {
    return top;
  }
  const selected = facets.find((f) => f.operatorId === selectedOperatorId);
  return selected ? [...top, selected] : top;
}

/** True when more than three monitor facets exist and an expand toggle is needed. */
export function shouldShowMonitorExpand(facets: readonly MonitorRecordFacet[]): boolean {
  return facets.length > 3;
}

/**
 * 3-tier card border priority:
 * 1. rose: isUnder3h || isPostStart
 * 2. amber: isCrossGroupRescue || isCrossHighTier
 * 3. neutral: default
 */
export function resolveOperationRecordCardVariant(
  rec: Pick<OperationRecordItem, 'isUnder3h' | 'isPostStart' | 'isCrossGroupRescue' | 'isCrossHighTier'>
): 'rose' | 'amber' | 'neutral' {
  if (rec.isUnder3h || rec.isPostStart === true) return 'rose';
  if (rec.isCrossGroupRescue || rec.isCrossHighTier) return 'amber';
  return 'neutral';
}

/**
 * Returns a display-safe reason string for an operation record, or `null` when
 * the reason is blank or merely duplicates an internal action/variant enum key
 * (e.g. legacy rows storing `"UNSCHEDULE_TO_POOL"` in `reason`).
 */
export function formatOperationRecordReason(
  rec: Pick<OperationRecordItem, 'reason' | 'actionType' | 'cardVariant'>
): string | null {
  const trimmed = rec.reason?.trim();
  if (!trimmed) return null;
  if (trimmed === rec.actionType || trimmed === rec.cardVariant) return null;
  if (OPERATION_RECORD_CARD_VARIANT_SET.has(trimmed)) return null;
  return trimmed;
}

/** True when the operation record has enough navigation fields to jump to `/calendar`. */
export function hasOperationRecordScheduleTarget(
  rec: Pick<OperationRecordItem, 'navigation'>
): boolean {
  const nav = rec.navigation;
  if (!nav) return false;
  if (nav.teacherId && nav.lessonDate) return true;
  const hasTimePointer = Boolean(nav.timeslotId || nav.lessonDate);
  return hasTimePointer && Boolean(nav.studentProfileId || nav.classId);
}

function buildTimeLabel(display: OperationRecordDisplayDto | undefined): string {
  if (!display) return '';
  const parts: string[] = [];
  if (display.lessonDate) parts.push(display.lessonDate);
  if (display.slotStartAt && display.slotEndAt) {
    parts.push(`${display.slotStartAt}–${display.slotEndAt}`);
  } else if (display.slotStartAt) {
    parts.push(display.slotStartAt);
  }
  return parts.join(' ');
}

function buildTargetTimeLabel(display: OperationRecordDisplayDto | undefined): string {
  if (!display) return '';
  return [display.targetDate, display.targetSlotStartAt].filter(Boolean).join(' ');
}

function resolveEntityLabel(display: OperationRecordDisplayDto | undefined, t: TranslateFn): string {
  if (!display) return t('m3b.cards.unknownTarget');
  if (display.className) return display.className;
  if (display.classShortName) return display.classShortName;
  if (display.studentNickname) return display.studentNickname;
  if (display.teacherName) return display.teacherName;
  return t('m3b.cards.unknownTarget');
}

function localizeResponsibility(
  raw: string | null | undefined,
  t: TranslateFn
): string {
  if (!raw) return t('m3b.cards.respUnspecified');
  const key = `m3b.cards.responsibilities.${raw}`;
  const translated = t(key);
  return translated !== key ? translated : t('m3b.cards.respUnspecified');
}

/**
 * Formats an operation record into clean localized card title & detail text
 * strictly from the structured `cardVariant` + `display` fields.
 * Never leaks raw internal timeslot IDs or uppercase enum identifiers.
 */
export function formatOperationRecordCard(
  rec: OperationRecordItem,
  t: TranslateFn
): FormattedOperationRecordCard {
  const variant = rec.cardVariant || rec.actionType;
  const d = rec.display;
  const target = resolveEntityLabel(d, t);
  const time = buildTimeLabel(d);
  const targetTime = buildTargetTimeLabel(d);
  const slotKindLabel =
    d?.slotKind === 'GROUP'
      ? t('m3b.cards.slotKindGroup')
      : d?.slotKind === 'ONE_ON_ONE'
        ? t('m3b.cards.slotKind1v1')
        : t('m3b.cards.slotKindGeneric');
  const count = d?.slotCount ?? 1;
  const teacher = d?.teacherName || t('m3b.cards.unknownTeacher');
  const subTeacher = d?.subTeacherName || t('m3b.cards.unknownTeacher');
  const student = d?.studentNickname || t('m3b.cards.unknownStudent');
  const targetStudent = d?.targetStudentNickname || t('m3b.cards.unknownStudent');
  const titleWithTime = time ? `${target} · ${time}` : target;

  // Build detail strictly by variant
  let detail = '';
  switch (variant) {
    case 'ONE_ON_ONE_LEAVE':
      detail = t('m3b.cards.details.ONE_ON_ONE_LEAVE', { student, teacher, count });
      break;
    case 'STUDENT_ABSENT_DEDUCT':
      detail = t('m3b.cards.details.STUDENT_ABSENT_DEDUCT', { student, teacher, count });
      break;
    case 'SAME_TEACHER_MOVE':
      detail = t('m3b.cards.details.SAME_TEACHER_MOVE', {
        target,
        teacher,
        targetTime: targetTime || t('m3b.cards.newSlotFallback'),
      });
      break;
    case 'CHANGE_STUDENT':
      detail = t(
        d?.isCrossFamily
          ? 'm3b.cards.details.CHANGE_STUDENT_CROSS'
          : 'm3b.cards.details.CHANGE_STUDENT',
        { fromStudent: student, toStudent: targetStudent, teacher }
      );
      break;
    case 'TEACHER_LEAVE':
      detail = t('m3b.cards.details.TEACHER_LEAVE', { teacher, count });
      break;
    case 'TEACHER_LEAVE_PROXY':
      detail = t('m3b.cards.details.TEACHER_LEAVE_PROXY', { teacher, count });
      break;
    case 'TEACHER_LEAVE_RESUME':
      detail = t('m3b.cards.details.TEACHER_LEAVE_RESUME', { teacher, count });
      break;
    case 'ONE_STEP_SUB_ASSIGN':
      detail = t('m3b.cards.details.ONE_STEP_SUB_ASSIGN', {
        target,
        teacher,
        subTeacher,
        resp: localizeResponsibility(d?.responsibility, t),
      });
      break;
    case 'ONE_STEP_LEAVE_ONLY':
      detail = t('m3b.cards.details.ONE_STEP_LEAVE_ONLY', {
        target,
        teacher,
        resp: localizeResponsibility(d?.responsibility, t),
      });
      break;
    case 'ASSIGN_SUB':
      detail = t('m3b.cards.details.ASSIGN_SUB', { target, teacher, subTeacher });
      break;
    case 'REVOKE_SUB':
      detail = t('m3b.cards.details.REVOKE_SUB', { target, teacher, subTeacher });
      break;
    case 'GROUP_PAUSE':
      detail = t('m3b.cards.details.GROUP_PAUSE', { target, count });
      break;
    case 'PARENT_PENDING_RELEASE':
      detail = t('m3b.cards.details.PARENT_PENDING_RELEASE', { target, count });
      break;
    case 'STUDENT_ABSENT':
      detail = t('m3b.cards.details.STUDENT_ABSENT', { student, teacher });
      break;
    case 'TEACHER_ABSENT':
      detail = t('m3b.cards.details.TEACHER_ABSENT', { target, teacher });
      break;
    case 'TEACHER_LATE':
      detail = t('m3b.cards.details.TEACHER_LATE', { target, teacher });
      break;
    case 'TEACHER_EARLY_LEAVE':
      detail = t('m3b.cards.details.TEACHER_EARLY_LEAVE', { target, teacher });
      break;
    case 'RESTORE_NORMAL':
      detail = t('m3b.cards.details.RESTORE_NORMAL', { target, teacher });
      break;
    case 'ANOMALY_REFUND':
      detail = t('m3b.cards.details.ANOMALY_REFUND', {
        target,
        resp: localizeResponsibility(d?.responsibility, t),
      });
      break;
    case 'ANOMALY_REFUND_UNATTENDED':
      detail = t('m3b.cards.details.ANOMALY_REFUND_UNATTENDED', {
        target,
        resp: localizeResponsibility(d?.responsibility, t),
      });
      break;
    case 'UNSCHEDULE_TO_POOL':
      detail = t('m3b.cards.details.UNSCHEDULE_TO_POOL', {
        target,
        slotKind: slotKindLabel,
      });
      break;
    case 'UNSCHEDULE_BATCH': {
      const counts = d?.counts ?? {};
      detail = t('m3b.cards.details.UNSCHEDULE_BATCH', {
        target,
        count: counts.unscheduledCount ?? count,
      });
      break;
    }
    case 'SLOT_LOCK':
      detail = t('m3b.cards.details.SLOT_LOCK', { teacher });
      break;
    case 'SLOT_UNLOCK':
      detail = t('m3b.cards.details.SLOT_UNLOCK', { teacher });
      break;
    default:
      detail = d?.legacyFallbackText || t('m3b.cards.details.DEFAULT', { target });
      break;
  }

  return {
    variant,
    title: titleWithTime,
    detail,
  };
}
