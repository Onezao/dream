/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

/**
 * Settlement weeks are anchored to UTC+8, matching the backend
 * `formatSettlementUtc8Date` / `getPreviousIsoWeekBounds` helpers.
 */
const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface IsoWeekBounds {
  weekStartDate: string;
  weekEndDate: string;
  isoWeekCode: string;
}

export interface IsoWeekOption extends IsoWeekBounds {
  value: string;
  label: string;
}

/**
 * Formats a Date shifted to UTC+8 as `YYYY-MM-DD`.
 */
export function formatSettlementUtc8Date(date: Date): string {
  const shifted = new Date(date.getTime() + UTC8_OFFSET_MS);
  return shifted.toISOString().slice(0, 10);
}

/**
 * Returns the ISO week (`YYYY-Www`) and Monday..Sunday bounds for a `YYYY-MM-DD` date.
 */
export function getIsoWeekBoundsForDate(dateStr: string): IsoWeekBounds {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = utcDate.getUTCDay() || 7; // 1 (Mon) .. 7 (Sun)
  const mondayMs = utcDate.getTime() - (dayOfWeek - 1) * MS_PER_DAY;
  const sundayMs = mondayMs + 6 * MS_PER_DAY;

  const weekStartDate = new Date(mondayMs).toISOString().slice(0, 10);
  const weekEndDate = new Date(sundayMs).toISOString().slice(0, 10);

  // ISO week number calculation using Thursday of the week.
  const thursday = new Date(mondayMs + 3 * MS_PER_DAY);
  const isoYear = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7;
  const week1MondayMs = jan4.getTime() - (jan4Day - 1) * MS_PER_DAY;
  const weekNumber = Math.floor((mondayMs - week1MondayMs) / (7 * MS_PER_DAY)) + 1;

  return {
    weekStartDate,
    weekEndDate,
    isoWeekCode: `${isoYear}-W${String(weekNumber).padStart(2, '0')}`,
  };
}

/**
 * Returns the previous ISO week bounds relative to `now` (UTC+8).
 */
export function getPreviousIsoWeekBounds(now: Date = new Date()): IsoWeekBounds {
  const currentUtc8Date = formatSettlementUtc8Date(now);
  const currentBounds = getIsoWeekBoundsForDate(currentUtc8Date);
  const [y, m, d] = currentBounds.weekStartDate.split('-').map(Number);
  const previousSunday = new Date(Date.UTC(y, m - 1, d) - MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
  return getIsoWeekBoundsForDate(previousSunday);
}

/**
 * Returns the Monday (`YYYY-MM-DD`) one week before the supplied week start.
 */
export function getPreviousWeekStartDate(weekStartDate: string): string {
  const [y, m, d] = weekStartDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - 7 * MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * Builds a descending list of the most recent ISO weeks (previous week first).
 */
export function buildRecentIsoWeekOptions(now: Date = new Date(), count = 16): IsoWeekOption[] {
  const safeCount = Math.max(1, Math.floor(count));
  const options: IsoWeekOption[] = [];
  let bounds = getPreviousIsoWeekBounds(now);

  for (let index = 0; index < safeCount; index += 1) {
    options.push({
      value: bounds.weekStartDate,
      label: bounds.isoWeekCode,
      isoWeekCode: bounds.isoWeekCode,
      weekStartDate: bounds.weekStartDate,
      weekEndDate: bounds.weekEndDate,
    });
    bounds = getIsoWeekBoundsForDate(getPreviousWeekStartDate(bounds.weekStartDate));
  }

  return options;
}
