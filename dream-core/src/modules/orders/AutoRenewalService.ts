/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;
const UTC8_OFFSET_MS = 8 * MS_PER_HOUR;
const CYCLE_LENGTH_DAYS = 28;
const REGULAR_WEEK_COVERAGE = 2;
const MULTI_SLOT_WEEK_COVERAGE = 3;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface AutoRenewalLesson {
  lessonDate: string;
  slotStartAt: string;
  scheduleKind: 'FIXED' | 'TEMP' | null;
  slotKind: 'ONE_ON_ONE' | 'GROUP';
  status: 'SCHEDULED' | 'COMPLETED';
  originalTeacherId: string | null;
  currentTeacherId: string | null;
}

export interface NextCyclePatternSlot {
  weekday: number;
  slotStartAt: string;
  weekIndexes: number[];
}

export interface NextCycleSlotsResult {
  stopped: boolean;
  basisWeek: 1 | 2 | 3 | 4 | null;
  slots: NextCyclePatternSlot[];
  weeklySlotCount: number;
  lessonCount: number;
}

interface SlotGroup {
  weekday: number;
  slotStartAt: string;
  weeks: Set<number>;
}

function parseCycleDateToDayIndex(dateStr: string, errorCode: string): number {
  if (typeof dateStr !== 'string') {
    throw new ApiError('Cycle date must be a YYYY-MM-DD string', 400, errorCode);
  }

  const match = DATE_PATTERN.exec(dateStr.trim());
  if (!match) {
    throw new ApiError(
      `Invalid cycle date '${dateStr}': expected YYYY-MM-DD`,
      400,
      errorCode
    );
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMidnightMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  const check = new Date(utcMidnightMs);

  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new ApiError(
      `Invalid cycle date '${dateStr}': calendar date does not exist`,
      400,
      errorCode
    );
  }

  return Math.floor(utcMidnightMs / MS_PER_DAY);
}

function formatDayIndex(dayIndex: number): string {
  return new Date(dayIndex * MS_PER_DAY).toISOString().slice(0, 10);
}

function getIsoWeekday(dayIndex: number): number {
  const dayOfWeek = new Date(dayIndex * MS_PER_DAY).getUTCDay();
  return dayOfWeek === 0 ? 7 : dayOfWeek;
}

function toUtc8MidnightMs(dayIndex: number): number {
  return dayIndex * MS_PER_DAY - UTC8_OFFSET_MS;
}

function toUtc8MondaySweepMs(dayIndex: number): number {
  return toUtc8MidnightMs(dayIndex) + MS_PER_HOUR;
}

/**
 * Compares ascending week sets lexicographically, preferring the later week at
 * the first difference. Used to order regular slots with 3 or 4 covered weeks.
 */
function compareWeekIndexesLexicographic(a: number[], b: number[]): number {
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const aValue = index < a.length ? a[index] : -1;
    const bValue = index < b.length ? b[index] : -1;
    if (aValue !== bValue) {
      return bValue - aValue;
    }
  }
  return 0;
}

/**
 * 2v2 tie-break: the group whose latest covered week is later wins; a tie on
 * that latest week falls back to the earlier slotStartAt, then weekday.
 */
function compareTwoWeekGroups(a: SlotGroup, b: SlotGroup): number {
  const aMaxWeek = Math.max(...a.weeks);
  const bMaxWeek = Math.max(...b.weeks);
  if (aMaxWeek !== bMaxWeek) {
    return bMaxWeek - aMaxWeek;
  }

  const startOrder = a.slotStartAt.localeCompare(b.slotStartAt);
  if (startOrder !== 0) {
    return startOrder;
  }

  return a.weekday - b.weekday;
}

function compareSlotGroups(a: SlotGroup, b: SlotGroup): number {
  if (a.weeks.size !== b.weeks.size) {
    return b.weeks.size - a.weeks.size;
  }

  const weekOrder = compareWeekIndexesLexicographic(
    [...a.weeks].sort((left, right) => left - right),
    [...b.weeks].sort((left, right) => left - right)
  );
  if (weekOrder !== 0) {
    return weekOrder;
  }

  const startOrder = a.slotStartAt.localeCompare(b.slotStartAt);
  if (startOrder !== 0) {
    return startOrder;
  }

  return a.weekday - b.weekday;
}

function toPatternSlot(group: SlotGroup): NextCyclePatternSlot {
  return {
    weekday: group.weekday,
    slotStartAt: group.slotStartAt,
    weekIndexes: [...group.weeks].sort((left, right) => left - right),
  };
}

function buildResult(
  slots: NextCyclePatternSlot[],
  basisWeek: 1 | 2 | 3 | 4 | null
): NextCycleSlotsResult {
  return {
    stopped: false,
    basisWeek,
    slots,
    weeklySlotCount: slots.length,
    lessonCount: slots.length * 4,
  };
}

/**
 * Deterministically derives the next-cycle recurring slots from the lessons of
 * the current 4-week cycle (4-week majority vote, 2v2 tie-break, week fallback).
 */
export function extractNextCycleSlots(params: {
  kind: 'ONE_ON_ONE' | 'GROUP';
  cycleStartDate: string;
  targetTeacherId?: string;
  targetClassId?: string;
  lessons: AutoRenewalLesson[];
}): NextCycleSlotsResult {
  const { kind, cycleStartDate, targetTeacherId, lessons } = params;
  const cycleStartDayIndex = parseCycleDateToDayIndex(
    cycleStartDate,
    'INVALID_CYCLE_START_DATE'
  );
  const cycleEndDayIndex = cycleStartDayIndex + CYCLE_LENGTH_DAYS;

  const eligibleWeeks: Array<{ weekday: number; slotStartAt: string; week: number }> = [];

  for (const lesson of lessons) {
    if (
      lesson.slotKind !== kind ||
      (lesson.status !== 'SCHEDULED' && lesson.status !== 'COMPLETED')
    ) {
      continue;
    }

    if (kind === 'ONE_ON_ONE') {
      // Only fixed lessons define a one-on-one recurring slot; TEMP and null
      // schedule kinds are excluded (TDD §5.2).
      if (lesson.scheduleKind !== 'FIXED') {
        continue;
      }
      if (
        targetTeacherId !== undefined &&
        lesson.originalTeacherId !== targetTeacherId
      ) {
        continue;
      }
    } else if (lesson.scheduleKind === 'TEMP') {
      // Temp/make-up group sessions never contribute to the recurring pattern.
      continue;
    }

    let lessonDayIndex: number;
    try {
      lessonDayIndex = parseCycleDateToDayIndex(
        lesson.lessonDate,
        'INVALID_LESSON_DATE'
      );
    } catch {
      continue;
    }

    if (lessonDayIndex < cycleStartDayIndex || lessonDayIndex >= cycleEndDayIndex) {
      continue;
    }

    eligibleWeeks.push({
      weekday: getIsoWeekday(lessonDayIndex),
      slotStartAt: lesson.slotStartAt,
      week: Math.floor((lessonDayIndex - cycleStartDayIndex) / 7) + 1,
    });
  }

  if (eligibleWeeks.length === 0) {
    return {
      stopped: true,
      basisWeek: null,
      slots: [],
      weeklySlotCount: 0,
      lessonCount: 0,
    };
  }

  const groupsByKey = new Map<string, SlotGroup>();
  for (const entry of eligibleWeeks) {
    const key = `${entry.weekday}|${entry.slotStartAt}`;
    const existing = groupsByKey.get(key);
    if (existing) {
      existing.weeks.add(entry.week);
    } else {
      groupsByKey.set(key, {
        weekday: entry.weekday,
        slotStartAt: entry.slotStartAt,
        weeks: new Set([entry.week]),
      });
    }
  }

  const groups = [...groupsByKey.values()];
  const regularGroups = groups.filter(
    (group) => group.weeks.size >= REGULAR_WEEK_COVERAGE
  );

  if (regularGroups.length > 0) {
    const multiWeekGroups = regularGroups.filter(
      (group) => group.weeks.size >= MULTI_SLOT_WEEK_COVERAGE
    );

    let selectedGroups: SlotGroup[];
    if (multiWeekGroups.length > 0) {
      const bestCoverage = Math.max(
        ...multiWeekGroups.map((group) => group.weeks.size)
      );
      selectedGroups = multiWeekGroups
        .filter((group) => group.weeks.size === bestCoverage)
        .sort(compareSlotGroups);
    } else {
      // Every regular group covers exactly 2 weeks: explicit 2v2 tie-break on
      // the later maximum week, then slotStartAt, then weekday.
      selectedGroups = [...regularGroups].sort(compareTwoWeekGroups).slice(0, 1);
    }

    return buildResult(selectedGroups.map(toPatternSlot), null);
  }

  for (const week of [4, 3, 2, 1] as const) {
    const weekSlots = groups
      .filter((group) => group.weeks.has(week))
      .sort(compareSlotGroups);

    if (weekSlots.length > 0) {
      return buildResult(weekSlots.map(toPatternSlot), week);
    }
  }

  return {
    stopped: true,
    basisWeek: null,
    slots: [],
    weeklySlotCount: 0,
    lessonCount: 0,
  };
}

/**
 * Computes the UTC+8 instant after which an unpaid auto-renewal order is voided.
 */
export function computeOverdueCancelAt(params: {
  kind: 'ONE_ON_ONE' | 'GROUP';
  nextCycleStartDate: string;
  reservedSlots: Array<{ lessonStartAt: Date }>;
}): Date {
  const { kind, nextCycleStartDate, reservedSlots } = params;
  const nextCycleStartDayIndex = parseCycleDateToDayIndex(
    nextCycleStartDate,
    'INVALID_NEXT_CYCLE_START_DATE'
  );

  if (reservedSlots.length === 0) {
    return new Date(toUtc8MidnightMs(nextCycleStartDayIndex - 1));
  }

  let earliestStartMs = Number.POSITIVE_INFINITY;
  for (const slot of reservedSlots) {
    const startMs = slot.lessonStartAt instanceof Date ? slot.lessonStartAt.getTime() : NaN;
    if (!Number.isFinite(startMs)) {
      throw new ApiError(
        'Reserved slot lessonStartAt must be a valid Date',
        400,
        'INVALID_RESERVED_SLOT'
      );
    }
    earliestStartMs = Math.min(earliestStartMs, startMs);
  }

  const lessonDeadlineMs = earliestStartMs - 24 * MS_PER_HOUR;
  if (kind === 'GROUP') {
    return new Date(lessonDeadlineMs);
  }

  const mondaySweepMs = toUtc8MondaySweepMs(nextCycleStartDayIndex);
  return new Date(Math.min(lessonDeadlineMs, mondaySweepMs));
}

/**
 * Prices the next cycle from the effective tier (1v1) or class fee (group).
 */
export function computeRenewalPricing(params: {
  kind: 'ONE_ON_ONE' | 'GROUP';
  lessonCount: number;
  tierPoints?: number | null;
  groupFeePointsPerLesson?: number | null;
}): { expectedPoints: number } | { error: 'NO_EFFECTIVE_TIER' } {
  const { kind, lessonCount, tierPoints, groupFeePointsPerLesson } = params;
  const unitPoints = kind === 'ONE_ON_ONE' ? tierPoints : groupFeePointsPerLesson;

  if (
    typeof unitPoints !== 'number' ||
    !Number.isInteger(unitPoints) ||
    unitPoints <= 0 ||
    !Number.isInteger(lessonCount) ||
    lessonCount <= 0
  ) {
    return { error: 'NO_EFFECTIVE_TIER' };
  }

  return { expectedPoints: unitPoints * lessonCount };
}

/**
 * Returns the Monday that starts the cycle following `cycleStartDate`.
 */
export function getNextCycleStartDate(cycleStartDate: string): string {
  const cycleStartDayIndex = parseCycleDateToDayIndex(
    cycleStartDate,
    'INVALID_CYCLE_START_DATE'
  );
  return formatDayIndex(cycleStartDayIndex + CYCLE_LENGTH_DAYS);
}

/**
 * Whether the UTC+8 calendar day of `nowUtc8` falls in week 4 of the cycle.
 */
export function isWithinWeek4(cycleStartDate: string, nowUtc8: Date): boolean {
  const cycleStartDayIndex = parseCycleDateToDayIndex(
    cycleStartDate,
    'INVALID_CYCLE_START_DATE'
  );
  const nowMs = nowUtc8 instanceof Date ? nowUtc8.getTime() : NaN;
  if (!Number.isFinite(nowMs)) {
    throw new ApiError('nowUtc8 must be a valid Date', 400, 'INVALID_NOW');
  }

  const nowDayIndex = Math.floor((nowMs + UTC8_OFFSET_MS) / MS_PER_DAY);
  return (
    nowDayIndex >= cycleStartDayIndex + 21 &&
    nowDayIndex < cycleStartDayIndex + CYCLE_LENGTH_DAYS
  );
}
