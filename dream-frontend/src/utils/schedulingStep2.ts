/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  CalendarGridCellDto,
  CalendarWeekGridDto,
  FoldedGapDto,
} from '../api/calendar';
import type {
  AvailabilityContextClassDto,
  AvailabilityContextStudentDto,
  PreferredScheduleSlotDto,
  SchedulingBatchMode,
} from '../api/scheduling';
import { getUtc8TodayIso, getUtc8WeekRange } from './availabilityBoard';
import { isSlotExpiredUtc8, parseSlotStartMsUtc8 } from './slotExpiry';

export const DEFAULT_CYCLE_ANCHOR = '2026-12-28';

const GRID_MIN_SLOT_INDEX = 12; // 06:00
const GRID_MAX_SLOT_INDEX = 47; // 23:30
const DEFAULT_EMPTY_MIN_SLOT_INDEX = 20; // 10:00
const DEFAULT_EMPTY_MAX_SLOT_INDEX = 31; // 15:30
const FOLD_MIN_SLOTS = 4;
const MS_PER_DAY = 86_400_000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function hmToSlotIndex(hm: string): number {
  const [hStr, mStr] = hm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return -1;
  return h * 2 + (m >= 30 ? 1 : 0);
}

export function slotIndexToHm(index: number): string {
  const totalMinutes = index * 30;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${pad2(hours)}:${pad2(minutes)}`;
}

export const ALL_36_SLOTS: string[] = Array.from(
  { length: GRID_MAX_SLOT_INDEX - GRID_MIN_SLOT_INDEX + 1 },
  (_, idx) => slotIndexToHm(GRID_MIN_SLOT_INDEX + idx)
);

export function addDaysIso(isoDate: string, days: number): string {
  const match = DATE_PATTERN.exec(isoDate);
  if (!match) return isoDate;
  const dt = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days)
  );
  return dt.toISOString().slice(0, 10);
}

function parseIsoDateToDayIndex(dateStr: string): number {
  const match = DATE_PATTERN.exec(dateStr.trim());
  if (!match) {
    throw new Error(`Invalid ISO date: ${dateStr}`);
  }
  const utcMs = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Math.floor(utcMs / MS_PER_DAY);
}

export function getWeekdayIso(isoDate: string): number {
  const match = DATE_PATTERN.exec(isoDate);
  if (!match) return 1;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  const day = dt.getUTCDay();
  return day === 0 ? 7 : day;
}

export function locateCycleWeekByOffset(
  weekOffset: 0 | 1,
  nowMs?: number
): { cycleOffset: number; weekIndex: number; targetMonday: string } {
  const todayUtc8 = getUtc8TodayIso(nowMs);
  const targetMonday = getUtc8WeekRange(weekOffset, nowMs).dateFrom;

  const anchorDayIndex = parseIsoDateToDayIndex(DEFAULT_CYCLE_ANCHOR);
  const todayDayIndex = parseIsoDateToDayIndex(todayUtc8);
  const targetDayIndex = parseIsoDateToDayIndex(targetMonday);

  const currentCycleIndex = Math.floor((todayDayIndex - anchorDayIndex) / 28);
  const targetDelta = targetDayIndex - anchorDayIndex;
  const targetCycleIndex = Math.floor(targetDelta / 28);
  const weekIndex = Math.floor((targetDelta - 28 * targetCycleIndex) / 7) + 1;

  return {
    cycleOffset: targetCycleIndex - currentCycleIndex,
    weekIndex,
    targetMonday,
  };
}

export function resolveBatchEntryCycle(
  weekOffset: 0 | 1,
  nowMs?: number
): { cycleOffset: number; weekIndex: 4 } {
  const located0 = locateCycleWeekByOffset(0, nowMs);
  if (located0.weekIndex === 4) {
    return { cycleOffset: 1, weekIndex: 4 };
  }
  const located = locateCycleWeekByOffset(weekOffset, nowMs);
  if (located.cycleOffset > 0) {
    return { cycleOffset: located.cycleOffset, weekIndex: 4 };
  }
  return { cycleOffset: 0, weekIndex: 4 };
}

export function isCycleBlockedForNewBatch(
  cycleOffset: number,
  isRenewalMode: boolean,
  nowMs?: number
): boolean {
  if (isRenewalMode) return false;
  if (cycleOffset < 0) return true;
  if (cycleOffset === 0 && locateCycleWeekByOffset(0, nowMs).weekIndex === 4) {
    return true;
  }
  return false;
}

function hasPreChangeDateForEffectiveDate(
  cycleGridsByWeek: Record<number, CalendarWeekGridDto>,
  effectiveDate: string
): boolean {
  for (const w of [1, 2, 3, 4] as const) {
    const g = cycleGridsByWeek[w];
    if (g?.days?.some((d) => d.lessonDate < effectiveDate)) {
      return true;
    }
  }
  return false;
}

export function resolveTemplateWeekIndex(params: {
  cycleGridsByWeek: Record<number, CalendarWeekGridDto>;
  serverNowMs: number;
  isClass?: boolean;
  isRenewalMode?: boolean;
}): 1 | 2 | 3 | 4 | null {
  const { cycleGridsByWeek, serverNowMs } = params;
  const todayUtc8 = getUtc8TodayIso(serverNowMs);

  for (const weekIdx of [4, 3, 2, 1] as const) {
    const grid = cycleGridsByWeek[weekIdx];
    if (!grid || !grid.days || grid.days.length === 0) continue;

    // Only reject days >= pendingPriceSchedule.effectiveDate when the cycle is
    // split by a mid-cycle price change (some loaded week has dates < effDate).
    // If an entire cycle (e.g. next cycle pre-schedule) is >= effectiveDate,
    // Week 4 MUST remain eligible.
    const effDate = grid.pendingPriceSchedule?.effectiveDate;
    const hasPreChange = effDate
      ? hasPreChangeDateForEffectiveDate(cycleGridsByWeek, effDate)
      : false;

    const hasEligibleDay = grid.days.some(
      (day) =>
        day.lessonDate >= todayUtc8 &&
        !(grid.resignationDate && day.lessonDate >= grid.resignationDate) &&
        !(hasPreChange && effDate && day.lessonDate >= effDate)
    );
    if (hasEligibleDay) {
      return weekIdx;
    }
  }

  return null;
}

/**
 * Validates whether a string is a real YYYY-MM-DD calendar date.
 */
function isValidIsoDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Resolves a target date's 28-day cycle offset relative to the cycle containing
 * "today" in UTC+8. Renewal reschedules start from the order's renewal cycle.
 */
export function resolveCycleOffsetForDate(date: string, nowMs?: number): number {
  const todayUtc8 = getUtc8TodayIso(nowMs);
  const anchorDayIndex = parseIsoDateToDayIndex(DEFAULT_CYCLE_ANCHOR);
  const todayDayIndex = parseIsoDateToDayIndex(todayUtc8);
  const targetDayIndex = parseIsoDateToDayIndex(date);
  const currentCycleIndex = Math.floor((todayDayIndex - anchorDayIndex) / 28);
  const targetCycleIndex = Math.floor((targetDayIndex - anchorDayIndex) / 28);
  return targetCycleIndex - currentCycleIndex;
}

/**
 * Resolves a target ISO date (YYYY-MM-DD) to its global 4-week cycle offset
 * (relative to today in UTC+8) and week index (1..4). Invalid or omitted dates
 * safely fall back to today (UTC+8).
 */
export function resolveCycleWeekForDate(
  dateIso?: string,
  nowMs?: number
): { cycleOffset: number; weekIndex: number } {
  const trimmed = typeof dateIso === 'string' ? dateIso.trim() : '';
  const resolvedDate = trimmed && isValidIsoDate(trimmed) ? trimmed : getUtc8TodayIso(nowMs);

  const anchorDayIndex = parseIsoDateToDayIndex(DEFAULT_CYCLE_ANCHOR);
  const targetDelta = parseIsoDateToDayIndex(resolvedDate) - anchorDayIndex;
  const targetCycleIndex = Math.floor(targetDelta / 28);
  const weekIndex = Math.floor((targetDelta - 28 * targetCycleIndex) / 7) + 1;

  return {
    cycleOffset: resolveCycleOffsetForDate(resolvedDate, nowMs),
    weekIndex,
  };
}

export function resolveBatchCycleOffsetFromGrid(
  grid: Pick<CalendarWeekGridDto, 'weekStartDate'> | null | undefined,
  _weekIndex: number,
  currentCycleOffset: number,
  nowMs?: number
): number {
  if (!grid?.weekStartDate) {
    return resolveBatchEntryCycle(0, nowMs).cycleOffset;
  }
  const located0 = locateCycleWeekByOffset(0, nowMs);
  if (located0.weekIndex === 4 && currentCycleOffset <= 0) {
    return 1;
  }
  if (currentCycleOffset < 0) {
    return 0;
  }
  return currentCycleOffset;
}

export function isWithinTempWindowUtc8(
  lessonDate: string,
  nowMs?: number,
  allowStaffWindow = false
): boolean {
  const todayUtc8 = getUtc8TodayIso(nowMs);
  if (allowStaffWindow) {
    const maxDate = addDaysIso(todayUtc8, 14);
    return lessonDate >= todayUtc8 && lessonDate <= maxDate;
  }
  const maxDate = addDaysIso(todayUtc8, 7);
  return lessonDate > todayUtc8 && lessonDate <= maxDate;
}

export function isStudentPreferredSlot(
  preferredScheduleSlots: PreferredScheduleSlotDto[] | undefined | null,
  weekday: number,
  slotStartAt: string
): boolean {
  if (!preferredScheduleSlots || preferredScheduleSlots.length === 0) return false;
  return preferredScheduleSlots.some(
    (pref) =>
      pref.weekday === weekday &&
      slotStartAt >= pref.startTime &&
      slotStartAt < pref.endTime
  );
}

export interface TempDurationOption {
  count: 1 | 2 | 3 | 4;
  slotRangeText: string;
  available: boolean;
  disabledReason?: string;
  hitsPreference?: boolean;
}

export function evaluateTempDurationOptions(params: {
  grid: CalendarWeekGridDto | null;
  lessonDate: string;
  slotStartAt: string;
  availableCredits: number;
  studentPreferredSlots?: PreferredScheduleSlotDto[] | null;
  locale?: 'zh' | 'en';
}): TempDurationOption[] {
  const {
    grid,
    lessonDate,
    slotStartAt,
    availableCredits,
    studentPreferredSlots,
    locale = 'zh',
  } = params;
  const isEn = locale === 'en';
  const startIdx = hmToSlotIndex(slotStartAt);
  const day = grid?.days.find((d) => d.lessonDate === lessonDate) ?? null;
  const weekday = day?.weekday ?? getWeekdayIso(lessonDate);
  const counts: Array<1 | 2 | 3 | 4> = [1, 2, 3, 4];

  return counts.map((count) => {
    const endIdx = startIdx + count;
    const slotRangeText =
      startIdx >= 0 ? `${slotStartAt}~${slotIndexToHm(endIdx)}` : slotStartAt;

    if (!day || startIdx < GRID_MIN_SLOT_INDEX || endIdx - 1 > GRID_MAX_SLOT_INDEX) {
      return {
        count,
        slotRangeText,
        available: false,
        disabledReason: isEn ? 'Unavailable later slots' : '后续时段不可约',
      };
    }

    if (
      (grid?.resignationDate && lessonDate >= grid.resignationDate) ||
      (grid?.pendingPriceSchedule && lessonDate >= grid.pendingPriceSchedule.effectiveDate)
    ) {
      return {
        count,
        slotRangeText,
        available: false,
        disabledReason: isEn ? 'Blocked after cutoff' : '预约截止已锁定',
      };
    }

    let consecutiveOk = true;
    let hitsPreference = false;
    for (let i = 0; i < count; i += 1) {
      const hm = slotIndexToHm(startIdx + i);
      const cell = day.cells[hm];
      if (!cell || cell.color !== 'GREEN_OPEN') {
        consecutiveOk = false;
        break;
      }
      if (isStudentPreferredSlot(studentPreferredSlots, weekday, hm)) {
        hitsPreference = true;
      }
    }

    if (!consecutiveOk) {
      return {
        count,
        slotRangeText,
        available: false,
        disabledReason: isEn ? 'Unavailable later slots' : '后续时段已被占用',
      };
    }

    if (availableCredits < count) {
      return {
        count,
        slotRangeText,
        available: false,
        disabledReason: isEn ? 'Insufficient credits' : '待排课次不足',
        hitsPreference,
      };
    }

    return {
      count,
      slotRangeText,
      available: true,
      hitsPreference,
    };
  });
}

function describeNonBookableCell(
  cell: CalendarGridCellDto | undefined,
  locale: 'zh' | 'en' = 'zh'
): string {
  const isEn = locale === 'en';
  if (!cell) return isEn ? 'Unavailable slot' : '该时段不可约';
  if (cell.color === 'GRAY_EXPIRED') return isEn ? 'This slot has passed' : '已过期时段';
  if (cell.color === 'GRAY_OFF') return isEn ? 'Off / Unavailable' : '休息 / 不可约';
  if (cell.color === 'RENEWAL_HOLD') {
    return cell.isGroupHold
      ? isEn
        ? 'Group HOLD'
        : '小班预占中'
      : isEn
        ? 'Renewal HOLD'
        : '续费预占中';
  }
  if (cell.color === 'PRE_SCHEDULE_FIXED_HOLD') {
    return isEn ? 'Fixed Pre-schedule Hold' : '固定位预占中';
  }
  if (cell.color === 'PRE_SCHEDULE_TEMP_HOLD') {
    return isEn ? 'Temp Pre-schedule Hold' : '临时课预占中';
  }
  if (cell.color === 'RED_LEAVE' || cell.color === 'RED_LEAVE_PENDING') {
    return isEn ? 'Teacher on leave' : '老师请假';
  }
  return isEn ? 'Slot occupied' : '已被占用';
}

export function checkCellBookable(
  grid: CalendarWeekGridDto,
  lessonDate: string,
  slotStartAt: string,
  isClass: boolean,
  isTempMode: boolean,
  serverNowMs: number,
  locale: 'zh' | 'en' = 'zh',
  renewalOrderId?: string,
  allowStaffTempWindow = false,
  allowPostPriceCycle = false
): { ok: boolean; reason?: string } {
  const isEn = locale === 'en';
  const todayUtc8 = getUtc8TodayIso(serverNowMs);
  const expiredReason = isEn ? 'This slot has passed' : '已过期时段';
  const isOwnRenewalHold = (cell: CalendarGridCellDto | undefined): boolean =>
    Boolean(renewalOrderId && cell?.orderId === renewalOrderId);
  const otherRenewalHoldReason = isEn
    ? 'This slot is held by another renewal order'
    : '该时段已被其他续费单预占';

  if (grid.resignationDate && lessonDate >= grid.resignationDate) {
    return {
      ok: false,
      reason: isEn
        ? 'Teacher resignation date reached; scheduling blocked'
        : '老师已预约离职，当日及之后不可排课',
    };
  }

  if (
    !isTempMode &&
    !allowPostPriceCycle &&
    grid.pendingPriceSchedule &&
    lessonDate >= grid.pendingPriceSchedule.effectiveDate
  ) {
    return {
      ok: false,
      reason: isEn
        ? 'Cannot schedule across pending price change date'
        : '跨越调价生效日，不可跨调价轮次排课',
    };
  }

  if (isTempMode && allowStaffTempWindow) {
    if (lessonDate < todayUtc8) {
      return {
        ok: false,
        reason: isEn ? 'Past dates cannot be scheduled' : '过去日期不可排课',
      };
    }
    const maxDate = addDaysIso(todayUtc8, 14);
    if (lessonDate > maxDate) {
      return {
        ok: false,
        reason: isEn
          ? 'Temporary lessons can only be booked 0–14 days ahead'
          : '仅支持预约 0-14 天内的临时课',
      };
    }
    if (grid.pendingPriceSchedule && lessonDate >= grid.pendingPriceSchedule.effectiveDate) {
      return {
        ok: false,
        reason: isEn
          ? 'Cannot schedule across pending price change date'
          : '跨越调价生效日，不可跨调价轮次排课',
      };
    }
  } else if (isTempMode) {
    if (lessonDate <= todayUtc8) {
      return {
        ok: false,
        reason: isEn ? 'Today and past dates cannot be scheduled' : '当天及过去日期不可排课',
      };
    }
    const maxDate = addDaysIso(todayUtc8, 7);
    if (lessonDate > maxDate) {
      return {
        ok: false,
        reason: isEn
          ? 'Temporary lessons can only be booked 1–7 days ahead'
          : '仅支持提前 1-7 天预约临时课',
      };
    }
    if (grid.pendingPriceSchedule && lessonDate >= grid.pendingPriceSchedule.effectiveDate) {
      return {
        ok: false,
        reason: isEn
          ? 'Cannot schedule across pending price change date'
          : '跨越调价生效日，不可跨调价轮次排课',
      };
    }
  } else if (lessonDate < todayUtc8) {
    return {
      ok: false,
      reason: isEn ? 'Past dates cannot be scheduled' : '过去日期不可排课',
    };
  }

  const day = grid.days.find((d) => d.lessonDate === lessonDate);
  if (!day) {
    return { ok: false, reason: isEn ? 'Date not in current week' : '日期不在当前周内' };
  }

  const cell = day.cells[slotStartAt];
  if (!cell) {
    return { ok: false, reason: isEn ? 'Unavailable slot' : '该时段不可约' };
  }

  if (isClass) {
    if (cell.color === 'RENEWAL_HOLD' && cell.isGroupHold) {
      if (isSlotExpiredUtc8(lessonDate, slotStartAt, serverNowMs)) {
        return { ok: false, reason: expiredReason };
      }
      // Renewal reschedule: only this order's own group HOLD is editable.
      if (!renewalOrderId) {
        return { ok: false, reason: describeNonBookableCell(cell, locale) };
      }
      if (!isOwnRenewalHold(cell)) {
        return { ok: false, reason: otherRenewalHoldReason };
      }
      const holdStartIdx = hmToSlotIndex(slotStartAt);
      if (holdStartIdx < GRID_MIN_SLOT_INDEX || holdStartIdx + 1 > GRID_MAX_SLOT_INDEX) {
        return { ok: false, reason: isEn ? 'Next slot unavailable' : '下格不可用' };
      }
      const holdNextHm = slotIndexToHm(holdStartIdx + 1);
      const holdNextCell = day.cells[holdNextHm];
      if (!holdNextCell || !isOwnRenewalHold(holdNextCell)) {
        return { ok: false, reason: otherRenewalHoldReason };
      }
      if (isSlotExpiredUtc8(lessonDate, holdNextHm, serverNowMs)) {
        return { ok: false, reason: expiredReason };
      }
      return { ok: true };
    }
    if (cell.color !== 'GREEN_OPEN') {
      return { ok: false, reason: describeNonBookableCell(cell, locale) };
    }
    if (isSlotExpiredUtc8(lessonDate, slotStartAt, serverNowMs)) {
      return { ok: false, reason: expiredReason };
    }
    const startIdx = hmToSlotIndex(slotStartAt);
    if (startIdx < GRID_MIN_SLOT_INDEX || startIdx + 1 > GRID_MAX_SLOT_INDEX) {
      return { ok: false, reason: isEn ? 'Next slot unavailable' : '下格不可用' };
    }
    const nextHm = slotIndexToHm(startIdx + 1);
    const nextCell = day.cells[nextHm];
    if (!nextCell || nextCell.color !== 'GREEN_OPEN') {
      return {
        ok: false,
        reason: nextCell
          ? isEn
            ? `Next slot: ${describeNonBookableCell(nextCell, locale)}`
            : `下格${describeNonBookableCell(nextCell, locale)}`
          : isEn
            ? 'Next slot unavailable'
            : '下格不可用',
      };
    }
    if (isSlotExpiredUtc8(lessonDate, nextHm, serverNowMs)) {
      return { ok: false, reason: expiredReason };
    }
    return { ok: true };
  }

  // 1v1
  if (cell.color === 'GREEN_OPEN') {
    if (isSlotExpiredUtc8(lessonDate, slotStartAt, serverNowMs)) {
      return { ok: false, reason: expiredReason };
    }
    return { ok: true };
  }
  if (!isTempMode && cell.color === 'RENEWAL_HOLD' && !cell.isGroupHold) {
    if (isSlotExpiredUtc8(lessonDate, slotStartAt, serverNowMs)) {
      return { ok: false, reason: expiredReason };
    }
    if (!renewalOrderId) {
      return { ok: true };
    }
    if (isOwnRenewalHold(cell)) {
      return { ok: true };
    }
    return { ok: false, reason: otherRenewalHoldReason };
  }
  if (
    !isTempMode &&
    cell.color === 'PRE_SCHEDULE_FIXED_HOLD' &&
    renewalOrderId &&
    isOwnRenewalHold(cell)
  ) {
    if (isSlotExpiredUtc8(lessonDate, slotStartAt, serverNowMs)) {
      return { ok: false, reason: expiredReason };
    }
    return { ok: true };
  }
  if (
    isTempMode &&
    cell.color === 'PRE_SCHEDULE_TEMP_HOLD' &&
    renewalOrderId &&
    isOwnRenewalHold(cell)
  ) {
    if (isSlotExpiredUtc8(lessonDate, slotStartAt, serverNowMs)) {
      return { ok: false, reason: expiredReason };
    }
    return { ok: true };
  }

  return { ok: false, reason: describeNonBookableCell(cell, locale) };
}

export interface Step2DraftSlotItem {
  lessonDate: string;
  slotStartAt: string;
}

export interface TemplateSlotPattern {
  weekday: number;
  slotStartAt: string;
}

export type Step2WeekPlanStatus =
  | 'TEMPLATE'
  | 'FOLLOW_TEMPLATE'
  | 'ADJUSTED'
  | 'CONFLICT_PENDING'
  | 'EXPIRED';

export interface PreSchedulePlanContext {
  enabled: boolean;
  availableSameTierCredits: number;
  useExistingCreditsFirst: boolean;
}

export interface WeekPlanConflict {
  lessonDate: string;
  weekday: number;
  slotStartAt: string;
  reason: string;
}

export interface WeekPlanSummary {
  weekIndex: 1 | 2 | 3 | 4;
  status: Step2WeekPlanStatus;
  slots: Step2DraftSlotItem[];
  conflicts: WeekPlanConflict[];
  expiredSkippedCount: number;
  preScheduleTooCloseSkippedCount: number;
  isHardBlockedWeek?: boolean;
}

export interface FourWeekPlanResult {
  plansByWeek: Record<number, WeekPlanSummary>;
  weeks: WeekPlanSummary[];
  templateWeekIndex: 1 | 2 | 3 | 4 | null;
  totalSelectedCount: number;
  potentialCount: number;
  remainingCount: number;
  totalExpiredSkippedCount: number;
  totalPreScheduleTooCloseSkippedCount: number;
}

const PRE_SCHEDULE_FIXED_LEAD_MS = 24 * 3_600_000;

export function computeFourWeekPlans(params: {
  templateSlots: TemplateSlotPattern[];
  cycleGridsByWeek: Record<number, CalendarWeekGridDto>;
  weekAdjusted: Record<number, boolean>;
  weekManualSlots: Record<number, Step2DraftSlotItem[]>;
  isClass: boolean;
  isBatchMode: boolean;
  serverNowMs: number;
  locale?: 'zh' | 'en';
  studentOccupiedKeys?: Set<string>;
  renewalOrderId?: string;
  templateWeekIndex?: 1 | 2 | 3 | 4 | null;
  preScheduleContext?: PreSchedulePlanContext | null;
}): FourWeekPlanResult {
  const {
    templateSlots,
    cycleGridsByWeek,
    weekAdjusted,
    weekManualSlots,
    isClass,
    isBatchMode,
    serverNowMs,
    locale = 'zh',
    studentOccupiedKeys,
    renewalOrderId,
    preScheduleContext,
  } = params;
  const todayUtc8 = getUtc8TodayIso(serverNowMs);
  const fallbackUnavailable = locale === 'en' ? 'Unavailable' : '不可排';
  const studentConflictReason =
    locale === 'en'
      ? 'Student already has a lesson at this time'
      : '学员该时段已有其他课程';
  const isStudentOccupied = (lessonDate: string, slotStartAt: string): boolean =>
    Boolean(studentOccupiedKeys?.has(`${lessonDate}|${slotStartAt}`));
  const isWeekAllPast = (grid: CalendarWeekGridDto | undefined): boolean =>
    Boolean(grid && grid.days.length > 0 && grid.days.every((d) => d.lessonDate < todayUtc8));
  const isTemplateSlotExpired = (lessonDate: string, slotStartAt: string): boolean => {
    if (lessonDate < todayUtc8) return true;
    if (isSlotExpiredUtc8(lessonDate, slotStartAt, serverNowMs)) return true;
    if (isClass) {
      const startIdx = hmToSlotIndex(slotStartAt);
      if (startIdx >= 0 && isSlotExpiredUtc8(lessonDate, slotIndexToHm(startIdx + 1), serverNowMs)) {
        return true;
      }
    }
    return false;
  };

  const resolvedTemplateWeekIndex: 1 | 2 | 3 | 4 | null =
    params.templateWeekIndex !== undefined
      ? params.templateWeekIndex
      : resolveTemplateWeekIndex({
          cycleGridsByWeek,
          serverNowMs,
          isClass,
          isRenewalMode: Boolean(renewalOrderId),
        });

  const canAllowPostPriceCycle = (grid: CalendarWeekGridDto): boolean => {
    const effDate = grid.pendingPriceSchedule?.effectiveDate;
    if (!effDate) return false;
    if (hasPreChangeDateForEffectiveDate(cycleGridsByWeek, effDate)) return false;
    return Boolean(preScheduleContext?.enabled || !renewalOrderId);
  };

  const plansByWeek: Record<number, WeekPlanSummary> = {};
  const weeks: WeekPlanSummary[] = [];

  for (const weekIdx of [1, 2, 3, 4] as const) {
    const grid = cycleGridsByWeek[weekIdx];

    if (!isBatchMode) {
      const emptyPlan: WeekPlanSummary = {
        weekIndex: weekIdx,
        status: weekIdx === resolvedTemplateWeekIndex ? 'TEMPLATE' : 'FOLLOW_TEMPLATE',
        slots: [],
        conflicts: [],
        expiredSkippedCount: 0,
        preScheduleTooCloseSkippedCount: 0,
      };
      plansByWeek[weekIdx] = emptyPlan;
      weeks.push(emptyPlan);
      continue;
    }

    if (resolvedTemplateWeekIndex === null || weekIdx > resolvedTemplateWeekIndex) {
      const blockedPlan: WeekPlanSummary = {
        weekIndex: weekIdx,
        status: isWeekAllPast(grid) ? 'EXPIRED' : 'CONFLICT_PENDING',
        slots: [],
        conflicts: [],
        expiredSkippedCount: 0,
        preScheduleTooCloseSkippedCount: 0,
        isHardBlockedWeek: true,
      };
      plansByWeek[weekIdx] = blockedPlan;
      weeks.push(blockedPlan);
      continue;
    }

    if (weekIdx === resolvedTemplateWeekIndex) {
      const slots: Step2DraftSlotItem[] = [];
      const conflicts: WeekPlanConflict[] = [];
      for (const tpl of templateSlots) {
        const day = grid?.days.find((d) => d.weekday === tpl.weekday);
        if (!grid || !day) continue;
        if (isStudentOccupied(day.lessonDate, tpl.slotStartAt)) {
          conflicts.push({
            lessonDate: day.lessonDate,
            weekday: tpl.weekday,
            slotStartAt: tpl.slotStartAt,
            reason: studentConflictReason,
          });
          continue;
        }
        const check = checkCellBookable(
          grid,
          day.lessonDate,
          tpl.slotStartAt,
          isClass,
          false,
          serverNowMs,
          locale,
          renewalOrderId,
          false,
          canAllowPostPriceCycle(grid)
        );
        if (check.ok) {
          slots.push({ lessonDate: day.lessonDate, slotStartAt: tpl.slotStartAt });
        } else {
          conflicts.push({
            lessonDate: day.lessonDate,
            weekday: tpl.weekday,
            slotStartAt: tpl.slotStartAt,
            reason: check.reason ?? fallbackUnavailable,
          });
        }
      }
      const plan: WeekPlanSummary = {
        weekIndex: weekIdx,
        status: 'TEMPLATE',
        slots,
        conflicts,
        expiredSkippedCount: 0,
        preScheduleTooCloseSkippedCount: 0,
      };
      plansByWeek[weekIdx] = plan;
      weeks.push(plan);
      continue;
    }

    // Earlier weeks (weekIdx < resolvedTemplateWeekIndex)
    if (weekAdjusted[weekIdx]) {
      const manual = [...(weekManualSlots[weekIdx] ?? [])];
      const slots: Step2DraftSlotItem[] = [];
      const conflicts: WeekPlanConflict[] = [];
      for (const item of manual) {
        if (isStudentOccupied(item.lessonDate, item.slotStartAt)) {
          conflicts.push({
            lessonDate: item.lessonDate,
            weekday: getWeekdayIso(item.lessonDate),
            slotStartAt: item.slotStartAt,
            reason: studentConflictReason,
          });
          continue;
        }
        // Renewal reschedule: a manual slot can go stale (for example it has
        // become another order's HOLD), so re-check the grid in renewal mode.
        if (grid && renewalOrderId) {
          const check = checkCellBookable(
            grid,
            item.lessonDate,
            item.slotStartAt,
            isClass,
            false,
            serverNowMs,
            locale,
            renewalOrderId,
            false,
            canAllowPostPriceCycle(grid)
          );
          if (!check.ok) {
            conflicts.push({
              lessonDate: item.lessonDate,
              weekday: getWeekdayIso(item.lessonDate),
              slotStartAt: item.slotStartAt,
              reason: check.reason ?? fallbackUnavailable,
            });
            continue;
          }
        }
        slots.push(item);
      }
      const plan: WeekPlanSummary = {
        weekIndex: weekIdx,
        status: conflicts.length > 0 ? 'CONFLICT_PENDING' : 'ADJUSTED',
        slots,
        conflicts,
        expiredSkippedCount: 0,
        preScheduleTooCloseSkippedCount: 0,
      };
      plansByWeek[weekIdx] = plan;
      weeks.push(plan);
      continue;
    }

    // Backward propagation from template week
    const slots: Step2DraftSlotItem[] = [];
    const conflicts: WeekPlanConflict[] = [];
    let expiredSkippedCount = 0;

    for (const tpl of templateSlots) {
      const day = grid?.days.find((d) => d.weekday === tpl.weekday);
      if (!grid || !day) continue;
      if (isTemplateSlotExpired(day.lessonDate, tpl.slotStartAt)) {
        expiredSkippedCount += 1;
        continue;
      }
      if (isStudentOccupied(day.lessonDate, tpl.slotStartAt)) {
        conflicts.push({
          lessonDate: day.lessonDate,
          weekday: tpl.weekday,
          slotStartAt: tpl.slotStartAt,
          reason: studentConflictReason,
        });
        continue;
      }
      const check = checkCellBookable(
        grid,
        day.lessonDate,
        tpl.slotStartAt,
        isClass,
        false,
        serverNowMs,
        locale,
        renewalOrderId,
        false,
        canAllowPostPriceCycle(grid)
      );
      if (check.ok) {
        slots.push({ lessonDate: day.lessonDate, slotStartAt: tpl.slotStartAt });
      } else {
        conflicts.push({
          lessonDate: day.lessonDate,
          weekday: tpl.weekday,
          slotStartAt: tpl.slotStartAt,
          reason: check.reason ?? fallbackUnavailable,
        });
      }
    }

    let status: Step2WeekPlanStatus = 'FOLLOW_TEMPLATE';
    if (
      isWeekAllPast(grid) ||
      (templateSlots.length > 0 && expiredSkippedCount > 0 && slots.length === 0 && conflicts.length === 0)
    ) {
      status = 'EXPIRED';
    } else if (conflicts.length > 0) {
      status = 'CONFLICT_PENDING';
    }

    const plan: WeekPlanSummary = {
      weekIndex: weekIdx,
      status,
      slots,
      conflicts,
      expiredSkippedCount,
      preScheduleTooCloseSkippedCount: 0,
    };
    plansByWeek[weekIdx] = plan;
    weeks.push(plan);
  }

  // 1v1 Pre-schedule <24h auto-skip for auto-propagated earlier-week slots
  if (
    isBatchMode &&
    !isClass &&
    !renewalOrderId &&
    preScheduleContext?.enabled &&
    resolvedTemplateWeekIndex !== null
  ) {
    const candidates: Array<{
      weekIdx: 1 | 2 | 3 | 4;
      lessonDate: string;
      slotStartAt: string;
      isAutoPropagated: boolean;
    }> = [];

    for (const weekIdx of [1, 2, 3, 4] as const) {
      const plan = plansByWeek[weekIdx];
      if (!plan || plan.isHardBlockedWeek) continue;
      if (weekIdx < resolvedTemplateWeekIndex && !weekAdjusted[weekIdx]) {
        for (const s of plan.slots) {
          candidates.push({
            weekIdx,
            lessonDate: s.lessonDate,
            slotStartAt: s.slotStartAt,
            isAutoPropagated: true,
          });
        }
      } else if (weekIdx < resolvedTemplateWeekIndex && weekAdjusted[weekIdx]) {
        for (const s of plan.slots) {
          candidates.push({
            weekIdx,
            lessonDate: s.lessonDate,
            slotStartAt: s.slotStartAt,
            isAutoPropagated: false,
          });
        }
      } else if (weekIdx === resolvedTemplateWeekIndex) {
        for (const s of plan.slots) {
          candidates.push({
            weekIdx,
            lessonDate: s.lessonDate,
            slotStartAt: s.slotStartAt,
            isAutoPropagated: false,
          });
        }
      }
    }

    candidates.sort((a, b) => {
      if (a.lessonDate !== b.lessonDate) {
        return a.lessonDate.localeCompare(b.lessonDate);
      }
      return a.slotStartAt.localeCompare(b.slotStartAt);
    });

    const coveredCount = preScheduleContext.useExistingCreditsFirst
      ? Math.max(0, preScheduleContext.availableSameTierCredits)
      : 0;

    const dropKeysByWeek = new Map<number, Set<string>>();
    for (let i = 0; i < candidates.length; i += 1) {
      if (i < coveredCount) continue;
      const item = candidates[i];
      if (!item.isAutoPropagated) continue;
      const startMs = parseSlotStartMsUtc8(item.lessonDate, item.slotStartAt);
      if (startMs !== null && startMs - serverNowMs < PRE_SCHEDULE_FIXED_LEAD_MS) {
        let dropSet = dropKeysByWeek.get(item.weekIdx);
        if (!dropSet) {
          dropSet = new Set<string>();
          dropKeysByWeek.set(item.weekIdx, dropSet);
        }
        dropSet.add(`${item.lessonDate}|${item.slotStartAt}`);
      }
    }

    for (const [weekIdx, dropSet] of dropKeysByWeek.entries()) {
      const plan = plansByWeek[weekIdx];
      if (!plan) continue;
      const beforeLen = plan.slots.length;
      plan.slots = plan.slots.filter((s) => !dropSet.has(`${s.lessonDate}|${s.slotStartAt}`));
      plan.preScheduleTooCloseSkippedCount += beforeLen - plan.slots.length;
    }
  }

  const totalSelectedCount = weeks.reduce((sum, w) => sum + w.slots.length, 0);
  const potentialCount =
    isBatchMode && resolvedTemplateWeekIndex !== null
      ? templateSlots.length * resolvedTemplateWeekIndex
      : 0;
  const remainingCount = Math.max(0, potentialCount - totalSelectedCount);
  const totalExpiredSkippedCount = weeks.reduce((sum, w) => sum + w.expiredSkippedCount, 0);
  const totalPreScheduleTooCloseSkippedCount = weeks.reduce(
    (sum, w) => sum + w.preScheduleTooCloseSkippedCount,
    0
  );

  return {
    plansByWeek,
    weeks,
    templateWeekIndex: resolvedTemplateWeekIndex,
    totalSelectedCount,
    potentialCount,
    remainingCount,
    totalExpiredSkippedCount,
    totalPreScheduleTooCloseSkippedCount,
  };
}

export interface BatchConflictSummary {
  oneOnOne: number;
  hold: number;
  total: number;
}

export function summarizeBatchConflictWarnings(
  warnings?: Array<{ conflictType: '1V1' | 'HOLD' }>
): BatchConflictSummary {
  let oneOnOne = 0;
  let hold = 0;
  for (const warning of warnings ?? []) {
    if (warning.conflictType === '1V1') {
      oneOnOne += 1;
    } else if (warning.conflictType === 'HOLD') {
      hold += 1;
    }
  }
  return { oneOnOne, hold, total: oneOnOne + hold };
}

export interface BatchSlotSelectionCheck {
  ok: boolean;
  reasonKey?: string;
  reasonParams?: Record<string, number>;
}

export function canSelectAnotherBatchSlot(params: {
  mode: 'FIXED_4W' | 'GROUP_4W';
  totalSelectedCount: number;
  teacherTierCredits: number | null;
  groupUnscheduledCount: number | null;
  slotsToAdd?: number;
  renewalLessonCount?: number;
}): BatchSlotSelectionCheck {
  const {
    mode,
    totalSelectedCount,
    teacherTierCredits,
    groupUnscheduledCount,
    slotsToAdd = 1,
    renewalLessonCount,
  } = params;
  const nextCount = totalSelectedCount + slotsToAdd;

  if (renewalLessonCount !== undefined) {
    if (nextCount > renewalLessonCount) {
      return {
        ok: false,
        reasonKey: 'calendar.step2.renewalLimitError',
        reasonParams: { need: nextCount, left: renewalLessonCount },
      };
    }
    return { ok: true };
  }

  if (mode === 'FIXED_4W' && teacherTierCredits !== null && nextCount > teacherTierCredits) {
    return {
      ok: false,
      reasonKey: 'calendar.step2.assetLimitError',
      reasonParams: { need: nextCount, left: teacherTierCredits },
    };
  }

  if (
    mode === 'GROUP_4W' &&
    groupUnscheduledCount !== null &&
    nextCount > groupUnscheduledCount
  ) {
    return {
      ok: false,
      reasonKey: 'calendar.step2.assetLimitError',
      reasonParams: { need: nextCount, left: groupUnscheduledCount },
    };
  }

  return { ok: true };
}

export interface Step2VisibleRowsResult {
  visibleSlots: string[];
  foldedGaps: FoldedGapDto[];
  hiddenSlots: Set<string>;
}

export function computeStep2VisibleRows(params: {
  grid: CalendarWeekGridDto | null;
  allCycleGrids?: Record<number, CalendarWeekGridDto>;
  isBatchMode: boolean;
  onlyAvailable: boolean;
  isClass: boolean;
  isTempMode: boolean;
  serverNowMs: number;
  expandedGaps?: Record<string, boolean>;
  renewalOrderId?: string;
  allowStaffTempWindow?: boolean;
}): Step2VisibleRowsResult {
  const {
    grid,
    allCycleGrids,
    isBatchMode,
    onlyAvailable,
    isClass,
    isTempMode,
    serverNowMs,
    expandedGaps = {},
    renewalOrderId,
    allowStaffTempWindow = false,
  } = params;

  if (!onlyAvailable) {
    return {
      visibleSlots: [...ALL_36_SLOTS],
      foldedGaps: [],
      hiddenSlots: new Set<string>(),
    };
  }

  const gridsToScan: CalendarWeekGridDto[] = [];
  if (isBatchMode && allCycleGrids) {
    for (const w of [1, 2, 3, 4]) {
      const g = allCycleGrids[w];
      if (g) gridsToScan.push(g);
    }
  }
  if (gridsToScan.length === 0 && grid) {
    gridsToScan.push(grid);
  }

  const rowHasAvailable = ALL_36_SLOTS.map((slotTime) => {
    for (const g of gridsToScan) {
      for (const day of g.days) {
        if (
          checkCellBookable(
            g,
            day.lessonDate,
            slotTime,
            isClass,
            isTempMode,
            serverNowMs,
            'zh',
            renewalOrderId,
            allowStaffTempWindow
          ).ok
        ) {
          return true;
        }
      }
    }
    return false;
  });

  // Ensure the 2nd half of any bookable 60m class slot is kept visible as part of the row span
  const rowNeeded = [...rowHasAvailable];
  if (isClass) {
    for (let i = 0; i < rowHasAvailable.length - 1; i += 1) {
      if (rowHasAvailable[i]) {
        rowNeeded[i + 1] = true;
      }
    }
  }

  let minArrIdx = -1;
  let maxArrIdx = -1;
  for (let i = 0; i < rowNeeded.length; i += 1) {
    if (rowNeeded[i]) {
      if (minArrIdx === -1) minArrIdx = i;
      maxArrIdx = i;
    }
  }

  if (minArrIdx === -1 || maxArrIdx === -1) {
    const defaultStart = DEFAULT_EMPTY_MIN_SLOT_INDEX - GRID_MIN_SLOT_INDEX;
    const defaultEnd = DEFAULT_EMPTY_MAX_SLOT_INDEX - GRID_MIN_SLOT_INDEX;
    return {
      visibleSlots: ALL_36_SLOTS.slice(defaultStart, defaultEnd + 1),
      foldedGaps: [],
      hiddenSlots: new Set<string>(),
    };
  }

  const visibleSlots: string[] = [];
  const foldedGaps: FoldedGapDto[] = [];
  let cursor = minArrIdx;

  while (cursor <= maxArrIdx) {
    if (rowNeeded[cursor]) {
      visibleSlots.push(ALL_36_SLOTS[cursor]);
      cursor += 1;
      continue;
    }

    let runEnd = cursor;
    while (runEnd + 1 <= maxArrIdx && !rowNeeded[runEnd + 1]) {
      runEnd += 1;
    }

    const runLength = runEnd - cursor + 1;
    if (runLength >= FOLD_MIN_SLOTS) {
      foldedGaps.push({
        startAt: ALL_36_SLOTS[cursor],
        endAt: slotIndexToHm(GRID_MIN_SLOT_INDEX + runEnd + 1),
        slotCount: runLength,
      });
    }

    for (let k = cursor; k <= runEnd; k += 1) {
      visibleSlots.push(ALL_36_SLOTS[k]);
    }
    cursor = runEnd + 1;
  }

  const hiddenSlots = new Set<string>();
  for (const gap of foldedGaps) {
    if (expandedGaps[gap.startAt]) continue;
    for (const slot of visibleSlots) {
      if (slot > gap.startAt && slot < gap.endAt) {
        hiddenSlots.add(slot);
      }
    }
  }

  return {
    visibleSlots,
    foldedGaps,
    hiddenSlots,
  };
}

export interface Step2BlockingResult {
  reason: string;
  isWarning: boolean;
  canSubmit: boolean;
}

export function evaluateStep2BlockingReason(params: {
  mode: SchedulingBatchMode;
  role: 'admin' | 'monitor' | 'parent' | 'teacher';
  myMonitorId?: string | null;
  teacherMonitorId?: string | null;
  teacherPriceTier: number | null;
  selectedStudent: AvailabilityContextStudentDto | null;
  selectedClass: AvailabilityContextClassDto | null;
  templateSlotsCount: number;
  totalSelectedCount: number;
  hasRenewalProofPending?: boolean;
  isOnline?: boolean;
  locale?: 'zh' | 'en';
  renewalLessonCount?: number;
  renewalOrderId?: string;
  allowPreSchedule?: boolean;
  isCurrentCycleWeek4Blocked?: boolean;
}): Step2BlockingResult {
  const {
    mode,
    role,
    myMonitorId,
    teacherMonitorId,
    teacherPriceTier,
    selectedStudent,
    selectedClass,
    totalSelectedCount,
    hasRenewalProofPending = false,
    isOnline = true,
    locale = 'zh',
    renewalLessonCount,
    allowPreSchedule = false,
    isCurrentCycleWeek4Blocked = false,
  } = params;
  const isRenewalMode = renewalLessonCount !== undefined;
  const isEn = locale === 'en';

  const isClass = mode === 'GROUP_4W' || mode === 'GROUP_MAKEUP' || Boolean(selectedClass);
  const isBatch = mode === 'FIXED_4W' || mode === 'GROUP_4W';

  if (!isOnline) {
    return {
      reason: isEn ? 'Cannot submit scheduling while offline' : '离线模式不可提交排课',
      isWarning: true,
      canSubmit: false,
    };
  }

  if (isBatch && isCurrentCycleWeek4Blocked) {
    return {
      reason: isEn
        ? 'Current cycle is in its final week. Fixed-slot scheduling is disabled for this cycle; book the next cycle or use single-week temporary lessons.'
        : '本轮已进入最后一周，不支持批量排固定位；请排下一轮固定位，或切至「仅排单周 / 临时课」安排本周课程',
      isWarning: true,
      canSubmit: false,
    };
  }

  if (!selectedStudent && !selectedClass && !params.renewalOrderId) {
    return {
      reason: isEn ? 'Please select a student or group class' : '请先选择学员或小班',
      isWarning: false,
      canSubmit: false,
    };
  }

  if (selectedClass && !selectedClass.teacherProfileId) {
    return {
      reason: isEn
        ? 'Assign a lead teacher in Group Class Management first'
        : '请先在小班管理中委任授课老师后再排课',
      isWarning: true,
      canSubmit: false,
    };
  }

  if (
    role === 'monitor' &&
    !isClass &&
    mode === 'FIXED_4W' &&
    teacherMonitorId !== (myMonitorId ?? null)
  ) {
    return {
      reason: isEn
        ? 'Only the assigned monitor or admin can schedule 1v1 fixed slots'
        : '仅该老师所属负责班长或平台管理员可排 1v1 固定位',
      isWarning: true,
      canSubmit: false,
    };
  }

  if (isBatch && hasRenewalProofPending) {
    return {
      reason: isEn
        ? 'Pending renewal proof awaiting review; verify in Order Management first'
        : '关联自动续费单已传打款凭证待核，请先前往购课单管理核实收款或驳回作废后再重排',
      isWarning: true,
      canSubmit: false,
    };
  }

  if (renewalLessonCount !== undefined && totalSelectedCount > renewalLessonCount) {
    return {
      reason: isEn
        ? `Selected ${totalSelectedCount} lesson(s), exceeding the order lesson count ${renewalLessonCount}`
        : `已选 ${totalSelectedCount} 节，超过订单购买节数 ${renewalLessonCount} 节`,
      isWarning: true,
      canSubmit: false,
    };
  }

  if (!isRenewalMode && mode === 'FIXED_4W' && selectedStudent) {
    const tierCredits =
      teacherPriceTier !== null
        ? (selectedStudent.tiersByPrice[String(teacherPriceTier)] ?? 0)
        : selectedStudent.totalUnscheduledCount;

    if (
      !allowPreSchedule &&
      teacherPriceTier !== null &&
      tierCredits === 0 &&
      selectedStudent.totalUnscheduledCount > 0
    ) {
      return {
        reason: isEn
          ? 'Lesson price tier must strictly match teacher active price tier'
          : '原价位档位与老师生效价位不一致，禁止跨价位混扣',
        isWarning: true,
        canSubmit: false,
      };
    }

    if (!allowPreSchedule && totalSelectedCount > tierCredits) {
      return {
        reason: isEn
          ? `Insufficient credits in this tier (need ${totalSelectedCount}, ${tierCredits} left)`
          : `该价位待排课次不足（需 ${totalSelectedCount} 节，仅剩 ${tierCredits} 节）`,
        isWarning: true,
        canSubmit: false,
      };
    }
  }

  if (!isRenewalMode && (mode === 'GROUP_4W' || mode === 'GROUP_MAKEUP') && selectedClass) {
    if (totalSelectedCount > selectedClass.unscheduledCount) {
      return {
        reason: isEn
          ? `Insufficient group class credits (need ${totalSelectedCount}, ${selectedClass.unscheduledCount} left)`
          : `小班待排课次不足（需 ${totalSelectedCount} 节，仅剩 ${selectedClass.unscheduledCount} 节）`,
        isWarning: true,
        canSubmit: false,
      };
    }
  }

  if (isBatch) {
    if (totalSelectedCount === 0) {
      return {
        reason: isEn ? 'No bookable slots selected' : '没有可落单的已选时段',
        isWarning: false,
        canSubmit: false,
      };
    }
  } else if (mode === 'GROUP_MAKEUP') {
    if (totalSelectedCount === 0) {
      return {
        reason: isEn
          ? 'Tap consecutive double slots on the grid'
          : '请在课表中点选连续双格',
        isWarning: false,
        canSubmit: false,
      };
    }
  } else {
    // TEMP_1V1
    return {
      reason: isEn
        ? 'Tap an open slot to pick consecutive lessons and book immediately'
        : '点选空闲绿格选择连约节数后即时预约',
      isWarning: false,
      canSubmit: false,
    };
  }

  return { reason: '', isWarning: false, canSubmit: true };
}

const WEEKDAY_SHORT_ZH = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const WEEKDAY_SHORT_EN = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function formatSlotDisplay(
  lessonDate: string,
  slotStartAt: string,
  isClass: boolean,
  locale: 'zh' | 'en' = 'zh'
): string {
  const wd = getWeekdayIso(lessonDate);
  const wdLabel = (locale === 'en' ? WEEKDAY_SHORT_EN : WEEKDAY_SHORT_ZH)[wd] ?? '';
  if (!isClass) {
    return `${wdLabel} ${slotStartAt}`;
  }
  const idx = hmToSlotIndex(slotStartAt);
  const endHm = idx >= 0 ? slotIndexToHm(idx + 2) : slotStartAt;
  return `${wdLabel} ${slotStartAt}~${endHm}`;
}

export function formatSlotDisplayZh(
  lessonDate: string,
  slotStartAt: string,
  isClass: boolean
): string {
  return formatSlotDisplay(lessonDate, slotStartAt, isClass, 'zh');
}

export interface Step2ConfirmationSummary {
  teacherName: string;
  typeLabel: string;
  objectLabel: string;
  weekSummaries: string[];
}

export function buildStep2ConfirmationSummary(params: {
  mode: SchedulingBatchMode;
  teacherName: string;
  selectedStudent: AvailabilityContextStudentDto | null;
  selectedClass: AvailabilityContextClassDto | null;
  planResult: FourWeekPlanResult | null;
  makeupSlots?: Step2DraftSlotItem[];
  locale?: 'zh' | 'en';
}): Step2ConfirmationSummary {
  const {
    mode,
    teacherName,
    selectedStudent,
    selectedClass,
    planResult,
    makeupSlots = [],
    locale = 'zh',
  } = params;
  const isEn = locale === 'en';
  const isClass = mode === 'GROUP_4W' || mode === 'GROUP_MAKEUP';

  const typeLabelMap: Record<SchedulingBatchMode, string> = isEn
    ? {
        TEMP_1V1: '1v1 Temporary',
        FIXED_4W: '1v1 Fixed',
        GROUP_4W: 'Group Class Batch',
        GROUP_MAKEUP: 'GC Makeup',
      }
    : {
        TEMP_1V1: '1v1 临时课',
        FIXED_4W: '1v1 固定位',
        GROUP_4W: '小班整班',
        GROUP_MAKEUP: '小班单节补排',
      };

  const objectLabel =
    selectedStudent?.nickname || selectedClass?.name || (isEn ? 'Unselected' : '未选对象');

  const weekSummaries: string[] = [];

  if ((mode === 'FIXED_4W' || mode === 'GROUP_4W') && planResult) {
    const statusTextMap: Record<Step2WeekPlanStatus, string> = isEn
      ? {
          TEMPLATE: 'Unselected',
          FOLLOW_TEMPLATE: 'None open',
          ADJUSTED: 'Cleared',
          CONFLICT_PENDING: 'Conflict',
          EXPIRED: 'Passed',
        }
      : {
          TEMPLATE: '未选',
          FOLLOW_TEMPLATE: '无可用',
          ADJUSTED: '已清空',
          CONFLICT_PENDING: '冲突待补',
          EXPIRED: '已过',
        };
    for (const weekPlan of planResult.weeks) {
      const weekPrefix = isEn ? `Week ${weekPlan.weekIndex}` : `第${weekPlan.weekIndex}周`;
      if (weekPlan.slots.length > 0) {
        const timeList = weekPlan.slots
          .map((s) => formatSlotDisplay(s.lessonDate, s.slotStartAt, isClass, locale))
          .join(isEn ? ', ' : '、');
        weekSummaries.push(`${weekPrefix} ${timeList}`);
      } else {
        weekSummaries.push(`${weekPrefix} ${statusTextMap[weekPlan.status]}`);
      }
    }
  } else if (mode === 'GROUP_MAKEUP' && makeupSlots.length > 0) {
    for (const s of makeupSlots) {
      weekSummaries.push(
        `${s.lessonDate.slice(5)} ${formatSlotDisplay(s.lessonDate, s.slotStartAt, true, locale)}`
      );
    }
  }

  return {
    teacherName: teacherName || (isEn ? 'Teacher' : '老师'),
    typeLabel: typeLabelMap[mode],
    objectLabel,
    weekSummaries,
  };
}
