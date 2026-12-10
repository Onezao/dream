/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { MonitorRecordFacet } from '../api/attendance';

export type OperationRecordRange = '7d' | '30d' | 'all';

export type OperationRecordCategory =
  | 'SUBSTITUTION'
  | 'LEAVE_RESCHEDULE'
  | 'ANOMALY'
  | 'SCHEDULING';

export type OperationRecordSort = 'newest' | 'oldest';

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
