/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { request } from './auth';

const API_PREFIX = '/api/dream/v1';

export type ReportWorkspace = 'admin' | 'monitor' | 'teacher';
export type ReportApiPeriod = 'daily' | 'weekly' | 'cycle';
export type ReportPeriodStatus = 'PENDING' | 'PUBLISHED' | 'FAILED';
export type ReportFinanceState = 'READY' | 'PENDING_SETTLEMENT' | 'PENDING_RATES';
export type ReportViewerRole = 'PRIMARY_ADMIN' | 'ADMIN' | 'MONITOR' | 'TEACHER';

export type ReportListKey =
  | 'sleeping_students'
  | 'unclaimed_trials'
  | 'classes_ending_cycle'
  | 'classes_pool_empty'
  | 'classes_sub_pause_threshold';

export interface ReportAsOfDto {
  occurrence: string | null;
  settlement: string | null;
  snapshot: string | null;
}

export interface ReportPeriodSummaryDto {
  type: ReportApiPeriod;
  key: string;
  label: string;
  start: string;
  end: string;
  isCurrent: boolean;
  status: ReportPeriodStatus;
  dictVersion: number;
  asOf: ReportAsOfDto;
}

export interface ReportPeriodsListDto {
  period: ReportApiPeriod;
  items: ReportPeriodSummaryDto[];
}

export interface ReportScopeDto {
  role: ReportViewerRole;
  holderAccountId?: string;
  teacherProfileId?: string;
}

export interface ReportBreakdownRowDto {
  id?: string;
  teacherProfileId?: string;
  classId?: string;
  displayName?: string;
  name?: string;
  metrics?: Record<string, number | null>;
  ratios?: Record<string, number | null>;
  [key: string]: unknown;
}

export interface ReportMonitorComparisonRowDto {
  holderAccountId: string;
  displayName: string;
  isPlatformCustody: boolean;
  completedTotal: number;
  consumedPoints: number;
  transferDuePoints: number;
  transferDepositedPoints: number;
  transferOverduePoints: number;
  rollbackCount: number;
  lateChangeCount: number;
}

export interface ReportSectionDto {
  metrics: Record<string, number | null>;
  ratios?: Record<string, number | null>;
  previous?: Record<string, number | null>;
  teachers?: ReportBreakdownRowDto[];
  classes?: ReportBreakdownRowDto[];
  monitorComparison?: ReportMonitorComparisonRowDto[];
  state?: ReportFinanceState;
  uncoveredLessons?: number;
  coverageRatio?: number | null;
}

export interface ReportListItemDto {
  id: string;
  displayName?: string;
  meta?: Record<string, unknown>;
}

export interface ReportListSectionDto {
  total: number;
  items: ReportListItemDto[];
  hasMore: boolean;
}

export interface ReportSectionsDto {
  lesson?: ReportSectionDto;
  student?: ReportSectionDto;
  teacher?: ReportSectionDto;
  class?: ReportSectionDto;
  finance?: ReportSectionDto;
}

export interface ReportDto {
  period: ReportPeriodSummaryDto;
  scope: ReportScopeDto;
  sections: ReportSectionsDto;
  lists: Partial<Record<ReportListKey, ReportListSectionDto>>;
  notes: string[];
}

export interface FetchReportParams {
  period: ReportApiPeriod;
  date?: string;
  week?: string;
  cycle?: number;
  monitorId?: string;
  listKey?: ReportListKey;
  listOffset?: number;
  listLimit?: number;
}

function buildQueryString(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export async function fetchReportPeriods(
  workspace: ReportWorkspace,
  period: ReportApiPeriod,
  limit = 30
): Promise<ReportPeriodsListDto> {
  const query = buildQueryString({ period, limit });
  return request<ReportPeriodsListDto>(`${API_PREFIX}/${workspace}/reports/periods${query}`, {
    method: 'GET',
  });
}

export async function fetchReport(
  workspace: ReportWorkspace,
  params: FetchReportParams
): Promise<ReportDto> {
  const query = buildQueryString({
    period: params.period,
    date: params.date,
    week: params.week,
    cycle: params.cycle,
    monitorId: params.monitorId,
    listKey: params.listKey,
    listOffset: params.listOffset,
    listLimit: params.listLimit,
  });
  return request<ReportDto>(`${API_PREFIX}/${workspace}/reports${query}`, {
    method: 'GET',
  });
}
