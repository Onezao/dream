/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { CourseOrderDto } from '../api/orders';

const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;
const MONTH_PATTERN = /^(\d{4})-(\d{2})$/;

function formatYearMonth(year: number, monthIndex0: number): string {
  const totalMonths = year * 12 + monthIndex0;
  const normalizedYear = Math.floor(totalMonths / 12);
  const normalizedMonth = ((totalMonths % 12) + 12) % 12;
  return `${String(normalizedYear).padStart(4, '0')}-${String(normalizedMonth + 1).padStart(2, '0')}`;
}

export function getCurrentUtc8Month(nowMs?: number): string {
  const baseMs = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
  const shifted = new Date(baseMs + UTC8_OFFSET_MS);
  return formatYearMonth(shifted.getUTCFullYear(), shifted.getUTCMonth());
}

export function getOffsetUtc8Month(baseMonth: string, offsetMonths: number): string {
  const match = MONTH_PATTERN.exec(baseMonth.trim());
  if (!match) return baseMonth;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return baseMonth;
  }
  return formatYearMonth(year, month - 1 + offsetMonths);
}

export function getRecentUtc8Months(count = 12, nowMs?: number): string[] {
  if (!Number.isInteger(count) || count <= 0) return [];
  const current = getCurrentUtc8Month(nowMs);
  const months: string[] = [];
  for (let i = 0; i < count; i += 1) {
    months.push(getOffsetUtc8Month(current, -i));
  }
  return months;
}

export function mergeUniqueOrdersById(
  existing: CourseOrderDto[],
  incoming: CourseOrderDto[]
): CourseOrderDto[] {
  const seen = new Set(existing.map((order) => order.id));
  const merged = existing.slice();
  for (const order of incoming) {
    if (seen.has(order.id)) continue;
    seen.add(order.id);
    merged.push(order);
  }
  return merged;
}

export function isOrderMonthFilterBypassed(params: {
  statusFilter: string;
  hasRefundableUnscheduled: boolean;
  studentProfileIdFilter: string;
}): boolean {
  return (
    params.statusFilter === 'PENDING_CONFIRM' ||
    params.hasRefundableUnscheduled === true ||
    params.studentProfileIdFilter.trim().length > 0
  );
}
