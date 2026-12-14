/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;
const UTC8_OFFSET_MS = 8 * MS_PER_HOUR;
const CYCLE_LENGTH_DAYS = 28;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface CycleMetadata {
  anchorDate: string;
  targetDate: string;
  cycleIndex: number;
  weekInCycle: number;
  cycleStartDate: string;
  cycleEndDate: string;
  nextCycleStartDate: string;
}

export interface NextCyclePriceCutoff {
  cycleStartDate: string;
  cycleEndDate: string;
  nextCycleStartDate: string;
  /** UTC instant of the current cycle's week-4 Monday 08:30:00 UTC+8. */
  cutoffAt: Date;
}

function parseIsoDateToDayIndex(dateStr: string): number | null {
  const match = DATE_PATTERN.exec(dateStr);
  if (!match) {
    return null;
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
    return null;
  }

  return Math.floor(utcMidnightMs / MS_PER_DAY);
}

function formatDayIndexToIsoDate(dayIndex: number): string {
  return new Date(dayIndex * MS_PER_DAY).toISOString().slice(0, 10);
}

function resolveTargetDayIndex(target: Date | number | string): number {
  if (typeof target === 'string') {
    const trimmed = target.trim();
    const dateOnlyDayIndex = parseIsoDateToDayIndex(trimmed);
    if (dateOnlyDayIndex !== null) {
      return dateOnlyDayIndex;
    }
    const parsedMs = Date.parse(trimmed);
    if (Number.isNaN(parsedMs)) {
      throw new ApiError(
        'Target date must be a valid ISO date or timestamp',
        400,
        'INVALID_TARGET_DATE'
      );
    }
    return Math.floor((parsedMs + UTC8_OFFSET_MS) / MS_PER_DAY);
  }

  const utcMs = target instanceof Date ? target.getTime() : target;
  if (!Number.isFinite(utcMs)) {
    throw new ApiError(
      'Target timestamp must be a valid finite Date or number',
      400,
      'INVALID_TARGET_DATE'
    );
  }

  return Math.floor((utcMs + UTC8_OFFSET_MS) / MS_PER_DAY);
}

/**
 * Pure UTC+8 28-day (4-week) cycle calculator anchored to a natural Monday.
 */
export class CycleAnchorCalculator {
  private readonly anchorDate: string;
  private readonly anchorDayIndex: number;

  constructor(anchorDate: string) {
    this.anchorDayIndex = CycleAnchorCalculator.validateAnchorDate(anchorDate);
    this.anchorDate = anchorDate;
  }

  /**
   * Validates that `anchorDate` is a valid `YYYY-MM-DD` natural Monday in UTC+8
   * and returns its integer day index.
   */
  static validateAnchorDate(anchorDate: string): number {
    if (typeof anchorDate !== 'string') {
      throw new ApiError(
        'Cycle anchor date must be a YYYY-MM-DD string',
        400,
        'INVALID_CYCLE_ANCHOR_DATE'
      );
    }

    const dayIndex = parseIsoDateToDayIndex(anchorDate.trim());
    if (dayIndex === null) {
      throw new ApiError(
        `Invalid cycle anchor date '${anchorDate}': expected YYYY-MM-DD`,
        400,
        'INVALID_CYCLE_ANCHOR_DATE'
      );
    }

    const dayOfWeek = new Date(dayIndex * MS_PER_DAY).getUTCDay();
    if (dayOfWeek !== 1) {
      throw new ApiError(
        `Invalid cycle anchor date '${anchorDate}': must be a Monday in UTC+8`,
        400,
        'INVALID_CYCLE_ANCHOR_DATE'
      );
    }

    return dayIndex;
  }

  /**
   * Calculates 4-week cycle metadata for a given target Date, UTC ms, or ISO date/timestamp.
   */
  static calculateCycle(anchorDate: string, target: Date | number | string): CycleMetadata {
    const anchorDayIndex = CycleAnchorCalculator.validateAnchorDate(anchorDate);
    const targetDayIndex = resolveTargetDayIndex(target);

    const delta = targetDayIndex - anchorDayIndex;
    const cycleIndex = Math.floor(delta / CYCLE_LENGTH_DAYS);
    const cycleStartDay = anchorDayIndex + CYCLE_LENGTH_DAYS * cycleIndex;
    const cycleEndDay = cycleStartDay + CYCLE_LENGTH_DAYS - 1;
    const weekInCycle = Math.floor((delta - CYCLE_LENGTH_DAYS * cycleIndex) / 7) + 1;
    const nextCycleStartDay = anchorDayIndex + CYCLE_LENGTH_DAYS * (cycleIndex + 1);

    return {
      anchorDate: anchorDate.trim(),
      targetDate: formatDayIndexToIsoDate(targetDayIndex),
      cycleIndex,
      weekInCycle,
      cycleStartDate: formatDayIndexToIsoDate(cycleStartDay),
      cycleEndDate: formatDayIndexToIsoDate(cycleEndDay),
      nextCycleStartDate: formatDayIndexToIsoDate(nextCycleStartDay),
    };
  }

  /**
   * Instance helper calculating cycle metadata against the configured anchor date.
   */
  calculate(target: Date | number | string): CycleMetadata {
    return CycleAnchorCalculator.calculateCycle(this.anchorDate, target);
  }

  /**
   * Resolves the current cycle's price-schedule cutoff: week-4 Monday 08:30:00 UTC+8,
   * expressed as the UTC instant `cycleStartDate + 21 days` at `00:30:00Z`.
   */
  static getNextCyclePriceCutoff(
    anchorDate: string,
    target: Date | number | string
  ): NextCyclePriceCutoff {
    const meta = CycleAnchorCalculator.calculateCycle(anchorDate, target);
    const cycleStartDayIndex = parseIsoDateToDayIndex(meta.cycleStartDate);
    if (cycleStartDayIndex === null) {
      throw new ApiError(
        `Invalid cycle start date '${meta.cycleStartDate}'`,
        400,
        'INVALID_CYCLE_ANCHOR_DATE'
      );
    }

    const cutoffAt = new Date(
      (cycleStartDayIndex + 21) * MS_PER_DAY + 30 * 60_000
    );

    return {
      cycleStartDate: meta.cycleStartDate,
      cycleEndDate: meta.cycleEndDate,
      nextCycleStartDate: meta.nextCycleStartDate,
      cutoffAt,
    };
  }

  /**
   * Whether a next-cycle price schedule may still be written at `nowMs`.
   * The window closes at the current cycle's week-4 Monday 08:30:00 UTC+8.
   */
  static isNextCyclePriceScheduleOpen(
    anchorDate: string,
    nowMs: number
  ): boolean {
    const { cutoffAt } = CycleAnchorCalculator.getNextCyclePriceCutoff(anchorDate, nowMs);
    return nowMs < cutoffAt.getTime();
  }

  /**
   * Returns the validated anchor day index.
   */
  getAnchorDayIndex(): number {
    return this.anchorDayIndex;
  }
}
