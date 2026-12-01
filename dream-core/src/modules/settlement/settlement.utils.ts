/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Formats a Date shifted to UTC+8 as `YYYY-MM-DD`.
 */
export function formatSettlementUtc8Date(date: Date): string {
  const shifted = new Date(date.getTime() + UTC8_OFFSET_MS);
  return shifted.toISOString().slice(0, 10);
}

/**
 * Returns the previous calendar date (`YYYY-MM-DD`) relative to a UTC+8 timestamp.
 */
export function getPreviousUtc8Date(scheduledTimeUtc8: Date = new Date()): string {
  const shifted = new Date(scheduledTimeUtc8.getTime() + UTC8_OFFSET_MS - MS_PER_DAY);
  return shifted.toISOString().slice(0, 10);
}

/**
 * Computes the ISO week (`YYYY-Www`) and `[weekStartDate, weekEndDate]` (Monday..Sunday)
 * for a given `YYYY-MM-DD` date string.
 */
export function getIsoWeekBoundsForDate(dateStr: string): {
  weekStartDate: string;
  weekEndDate: string;
  isoWeekCode: string;
} {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = utcDate.getUTCDay() || 7; // 1 (Mon) .. 7 (Sun)
  const mondayMs = utcDate.getTime() - (dayOfWeek - 1) * MS_PER_DAY;
  const sundayMs = mondayMs + 6 * MS_PER_DAY;

  const weekStartDate = new Date(mondayMs).toISOString().slice(0, 10);
  const weekEndDate = new Date(sundayMs).toISOString().slice(0, 10);

  // ISO week number calculation using Thursday of the week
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
 * Returns the previous ISO week bounds relative to `referenceDate` (in UTC+8).
 */
export function getPreviousIsoWeekBounds(referenceDate: Date = new Date()): {
  weekStartDate: string;
  weekEndDate: string;
  isoWeekCode: string;
} {
  const currentUtc8Date = formatSettlementUtc8Date(referenceDate);
  const currentBounds = getIsoWeekBoundsForDate(currentUtc8Date);
  const [y, m, d] = currentBounds.weekStartDate.split('-').map(Number);
  const prevSunday = new Date(Date.UTC(y, m - 1, d) - MS_PER_DAY).toISOString().slice(0, 10);
  return getIsoWeekBoundsForDate(prevSunday);
}
