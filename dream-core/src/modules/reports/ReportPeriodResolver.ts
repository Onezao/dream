/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import { getIsoWeekBoundsForDate } from '../settlement/settlement.utils.js';
import { CycleAnchorCalculator } from '../shared/CycleAnchorCalculator.js';
import type { ReportApiPeriod, ReportPeriodType } from './reports.types.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEK_PATTERN = /^(\d{4})-W(\d{2})$/;
const CYCLE_PATTERN = /^C(\d+)$/;

export const DEFAULT_RECOMPUTE_WINDOW_DAYS = 7;
export const DEFAULT_MAX_SETTLEMENT_DAYS = 84;
export const DEFAULT_LOOKBACK_MONTHS = 12;

export interface ResolvedReportPeriod {
  periodType: ReportPeriodType;
  periodKey: string;
  periodStart: string;
  periodEnd: string;
  label: string;
}

export interface RecomputeSetOptions {
  windowDays?: number;
  maxSettlementDays?: number;
  unsettledPeriods?: Array<{ periodType: ReportPeriodType; periodKey: string }>;
}

/**
 * Formats a Date into UTC+8 calendar date `YYYY-MM-DD`.
 */
export function formatReportUtc8Date(date: Date = new Date()): string {
  return new Date(date.getTime() + UTC8_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Adds a signed integer number of calendar days to a `YYYY-MM-DD` string.
 */
export function addDaysToIsoDate(dateStr: string, deltaDays: number): string {
  const match = DATE_PATTERN.exec(dateStr);
  if (!match) {
    throw new ApiError(`Invalid date format '${dateStr}': expected YYYY-MM-DD`, 400, 'VALIDATION_FAILED');
  }
  const utcMs = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return new Date(utcMs + deltaDays * MS_PER_DAY).toISOString().slice(0, 10);
}

function validateIsoDate(dateStr: string): string {
  const match = DATE_PATTERN.exec(dateStr);
  if (!match) {
    throw new ApiError(`Invalid date '${dateStr}': expected YYYY-MM-DD`, 400, 'VALIDATION_FAILED');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new ApiError(`Invalid calendar date '${dateStr}'`, 400, 'VALIDATION_FAILED');
  }
  return dateStr;
}

function getIsoWeekBoundsByCode(isoWeekCode: string): {
  weekStartDate: string;
  weekEndDate: string;
  isoWeekCode: string;
} {
  const match = WEEK_PATTERN.exec(isoWeekCode);
  if (!match) {
    throw new ApiError(`Invalid ISO week '${isoWeekCode}': expected YYYY-Www`, 400, 'VALIDATION_FAILED');
  }
  const isoYear = Number(match[1]);
  const weekNum = Number(match[2]);
  if (weekNum < 1 || weekNum > 53) {
    throw new ApiError(`Invalid ISO week number '${isoWeekCode}'`, 400, 'VALIDATION_FAILED');
  }
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7;
  const week1MondayMs = jan4.getTime() - (jan4Day - 1) * MS_PER_DAY;
  const targetMonday = new Date(week1MondayMs + (weekNum - 1) * 7 * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
  const bounds = getIsoWeekBoundsForDate(targetMonday);
  if (bounds.isoWeekCode !== isoWeekCode) {
    throw new ApiError(`ISO week '${isoWeekCode}' does not exist in calendar`, 400, 'VALIDATION_FAILED');
  }
  return bounds;
}

/**
 * Pure UTC+8 period key and date-bounds resolver for Operations Reports.
 */
export class ReportPeriodResolver {
  static isValidCycleKey(periodKey: string): boolean {
    return CYCLE_PATTERN.test(periodKey);
  }

  static apiPeriodToType(apiPeriod: ReportApiPeriod): ReportPeriodType {
    switch (apiPeriod) {
      case 'daily':
        return 'DAY';
      case 'weekly':
        return 'WEEK';
      case 'cycle':
        return 'CYCLE';
    }
  }

  static typeToApiPeriod(periodType: ReportPeriodType): ReportApiPeriod | null {
    switch (periodType) {
      case 'DAY':
        return 'daily';
      case 'WEEK':
        return 'weekly';
      case 'CYCLE':
        return 'cycle';
      case 'SNAPSHOT':
        return null;
    }
  }

  static resolvePeriodBounds(
    periodType: ReportPeriodType,
    periodKey: string,
    anchorMonday?: string
  ): ResolvedReportPeriod {
    if (periodType === 'DAY' || periodType === 'SNAPSHOT') {
      const valid = validateIsoDate(periodKey);
      return {
        periodType,
        periodKey: valid,
        periodStart: valid,
        periodEnd: valid,
        label: valid,
      };
    }

    if (periodType === 'WEEK') {
      const bounds = getIsoWeekBoundsByCode(periodKey);
      return {
        periodType,
        periodKey: bounds.isoWeekCode,
        periodStart: bounds.weekStartDate,
        periodEnd: bounds.weekEndDate,
        label: `${bounds.isoWeekCode} (${bounds.weekStartDate.slice(5)} ~ ${bounds.weekEndDate.slice(5)})`,
      };
    }

    const match = CYCLE_PATTERN.exec(periodKey);
    if (!match) {
      throw new ApiError(`Invalid cycle key '${periodKey}': expected C{n}`, 400, 'VALIDATION_FAILED');
    }
    if (!anchorMonday) {
      throw new ApiError(
        'Cycle anchor Monday is required to resolve CYCLE period bounds',
        400,
        'INVALID_CYCLE_ANCHOR_DATE'
      );
    }
    CycleAnchorCalculator.validateAnchorDate(anchorMonday);
    const cycleIndex = Number(match[1]);
    const periodStart = addDaysToIsoDate(anchorMonday, cycleIndex * 28);
    const periodEnd = addDaysToIsoDate(periodStart, 27);
    return {
      periodType: 'CYCLE',
      periodKey: `C${cycleIndex}`,
      periodStart,
      periodEnd,
      label: `C${cycleIndex} (${periodStart.slice(5)} ~ ${periodEnd.slice(5)})`,
    };
  }

  static resolvePeriodForDate(
    periodType: ReportPeriodType,
    dateStr: string,
    anchorMonday?: string
  ): ResolvedReportPeriod {
    const valid = validateIsoDate(dateStr);

    if (periodType === 'DAY' || periodType === 'SNAPSHOT') {
      return {
        periodType,
        periodKey: valid,
        periodStart: valid,
        periodEnd: valid,
        label: valid,
      };
    }

    if (periodType === 'WEEK') {
      const bounds = getIsoWeekBoundsForDate(valid);
      return {
        periodType: 'WEEK',
        periodKey: bounds.isoWeekCode,
        periodStart: bounds.weekStartDate,
        periodEnd: bounds.weekEndDate,
        label: `${bounds.isoWeekCode} (${bounds.weekStartDate.slice(5)} ~ ${bounds.weekEndDate.slice(5)})`,
      };
    }

    if (!anchorMonday) {
      throw new ApiError(
        'Cycle anchor Monday is required to resolve CYCLE period for date',
        400,
        'INVALID_CYCLE_ANCHOR_DATE'
      );
    }
    const meta = CycleAnchorCalculator.calculateCycle(anchorMonday, valid);
    return {
      periodType: 'CYCLE',
      periodKey: `C${meta.cycleIndex}`,
      periodStart: meta.cycleStartDate,
      periodEnd: meta.cycleEndDate,
      label: `C${meta.cycleIndex} (${meta.cycleStartDate.slice(5)} ~ ${meta.cycleEndDate.slice(5)})`,
    };
  }

  static resolvePreviousPeriod(
    periodType: ReportPeriodType,
    periodKey: string,
    anchorMonday?: string
  ): ResolvedReportPeriod | null {
    const current = ReportPeriodResolver.resolvePeriodBounds(periodType, periodKey, anchorMonday);
    const prevDate = addDaysToIsoDate(current.periodStart, -1);

    if (periodType === 'CYCLE') {
      const match = CYCLE_PATTERN.exec(current.periodKey);
      if (!match || Number(match[1]) <= 0) {
        return null;
      }
    }

    return ReportPeriodResolver.resolvePeriodForDate(periodType, prevDate, anchorMonday);
  }

  /**
   * Checks whether `periodStart` is within the trailing `lookbackMonths` window relative to `todayUtc8`.
   */
  static isWithinLookback(
    periodStart: string,
    todayUtc8: string,
    lookbackMonths: number = DEFAULT_LOOKBACK_MONTHS
  ): boolean {
    const validStart = validateIsoDate(periodStart);
    const validToday = validateIsoDate(todayUtc8);
    if (validStart > validToday) {
      return false;
    }

    const [ty, tm, td] = validToday.split('-').map(Number);
    const cutoffMonthDate = new Date(Date.UTC(ty, tm - 1 - lookbackMonths, 1));
    const lastDayOfCutoffMonth = new Date(
      Date.UTC(cutoffMonthDate.getUTCFullYear(), cutoffMonthDate.getUTCMonth() + 1, 0)
    ).getUTCDate();
    const clampedDay = Math.min(td, lastDayOfCutoffMonth);
    const cutoffDate = new Date(
      Date.UTC(cutoffMonthDate.getUTCFullYear(), cutoffMonthDate.getUTCMonth(), clampedDay)
    )
      .toISOString()
      .slice(0, 10);

    return validStart >= cutoffDate;
  }

  static isFuturePeriod(periodStart: string, todayUtc8: string): boolean {
    return validateIsoDate(periodStart) > validateIsoDate(todayUtc8);
  }

  /**
   * Resolves the snapshot date key used for point-in-time metrics of a period.
   * Ended periods use `periodEnd + 1 day`; in-progress periods use `latestSnapshotDate`.
   */
  static resolveSnapshotKeyForPeriod(
    period: ResolvedReportPeriod,
    isCurrent: boolean,
    latestSnapshotDate: string
  ): string {
    if (isCurrent) {
      return validateIsoDate(latestSnapshotDate);
    }
    return addDaysToIsoDate(period.periodEnd, 1);
  }

  /**
   * Builds the deduplicated set of DAY/WEEK/CYCLE periods to recompute for a nightly rollup run.
   * Combines the trailing `windowDays` (default 7) with any unsettled period keys within `maxSettlementDays` (default 84).
   */
  static buildRecomputeSet(
    todayUtc8: string,
    anchorMonday: string,
    options: RecomputeSetOptions = {}
  ): ResolvedReportPeriod[] {
    const validToday = validateIsoDate(todayUtc8);
    const windowDays = options.windowDays ?? DEFAULT_RECOMPUTE_WINDOW_DAYS;
    const maxSettlementDays = options.maxSettlementDays ?? DEFAULT_MAX_SETTLEMENT_DAYS;
    const settlementCutoff = addDaysToIsoDate(validToday, -maxSettlementDays);
    const resultMap = new Map<string, ResolvedReportPeriod>();

    const addPeriod = (period: ResolvedReportPeriod): void => {
      const mapKey = `${period.periodType}:${period.periodKey}`;
      if (!resultMap.has(mapKey)) {
        resultMap.set(mapKey, period);
      }
    };

    for (let offset = windowDays; offset >= 1; offset -= 1) {
      const dateStr = addDaysToIsoDate(validToday, -offset);
      addPeriod(ReportPeriodResolver.resolvePeriodForDate('DAY', dateStr, anchorMonday));
      addPeriod(ReportPeriodResolver.resolvePeriodForDate('WEEK', dateStr, anchorMonday));
      if (dateStr >= anchorMonday) {
        const cycle = ReportPeriodResolver.resolvePeriodForDate('CYCLE', dateStr, anchorMonday);
        if (ReportPeriodResolver.isValidCycleKey(cycle.periodKey)) {
          addPeriod(cycle);
        }
      }
    }

    if (options.unsettledPeriods && options.unsettledPeriods.length > 0) {
      for (const entry of options.unsettledPeriods) {
        if (entry.periodType === 'SNAPSHOT') {
          continue;
        }
        if (
          entry.periodType === 'CYCLE' &&
          !ReportPeriodResolver.isValidCycleKey(entry.periodKey)
        ) {
          continue;
        }
        const resolved = ReportPeriodResolver.resolvePeriodBounds(
          entry.periodType,
          entry.periodKey,
          anchorMonday
        );
        if (resolved.periodEnd >= settlementCutoff && resolved.periodStart <= validToday) {
          addPeriod(resolved);
        }
      }
    }

    const typeRank: Record<ReportPeriodType, number> = {
      DAY: 1,
      WEEK: 2,
      CYCLE: 3,
      SNAPSHOT: 4,
    };

    return Array.from(resultMap.values()).sort((a, b) => {
      if (typeRank[a.periodType] !== typeRank[b.periodType]) {
        return typeRank[a.periodType] - typeRank[b.periodType];
      }
      return a.periodStart.localeCompare(b.periodStart);
    });
  }
}
