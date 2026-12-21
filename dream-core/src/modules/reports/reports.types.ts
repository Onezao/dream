/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { z } from 'zod';

export type ReportPeriodType = 'DAY' | 'WEEK' | 'CYCLE' | 'SNAPSHOT';
export type ReportApiPeriod = 'daily' | 'weekly' | 'cycle';
export type ReportDomain = 'LESSON' | 'STUDENT' | 'TEACHER' | 'CLASS' | 'FINANCE';
export type ReportScopeType =
  | 'PLATFORM'
  | 'HOLDER'
  | 'TEACHER_CURRENT'
  | 'TEACHER_ORIGINAL'
  | 'CLASS';
export type ReportPeriodStatus = 'PENDING' | 'PUBLISHED' | 'FAILED';
export type ReportJobStepStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'DONE'
  | 'FAILED'
  | 'DEFERRED'
  | 'SKIPPED';

export type ReportFinanceState = 'READY' | 'PENDING_SETTLEMENT' | 'PENDING_RATES';

export type ReportListKey =
  | 'sleeping_students'
  | 'unclaimed_trials'
  | 'classes_ending_cycle'
  | 'classes_pool_empty'
  | 'classes_sub_pause_threshold';

export type ReportViewerRole = 'PRIMARY_ADMIN' | 'ADMIN' | 'MONITOR' | 'TEACHER';

export interface ReportPeriodRecord {
  id: string;
  periodType: ReportPeriodType;
  periodKey: string;
  periodStart: string;
  periodEnd: string;
  status: ReportPeriodStatus;
  publishedRunId: string | null;
  publishedRunStartedAt: Date | null;
  dictVersion: number;
  asOfOccurrenceAt: Date | null;
  asOfSettlementAt: Date | null;
  asOfSnapshotAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ReportMetricFactRecord {
  id: string;
  periodType: ReportPeriodType;
  periodKey: string;
  runId: string;
  domain: ReportDomain;
  scopeType: ReportScopeType;
  scopeId: string;
  metricKey: string;
  valueNum: number | null;
  valueJson: unknown;
  asOfAt: Date;
  createdAt: Date;
}

export interface ReportJobStepRecord {
  id: string;
  jobKey: string;
  logicalDate: string;
  runId: string;
  runStartedAt: Date;
  stepKey: string;
  stepOrder: number;
  status: ReportJobStepStatus;
  attempt: number;
  leaseUntil: Date | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  rowsWritten: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
}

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
  teachers?: Array<Record<string, unknown>>;
  classes?: Array<Record<string, unknown>>;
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

export const shortIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{12}$/, 'Must be a valid 12-character short ID');

export const reportPeriodSchema = z.enum(['daily', 'weekly', 'cycle']);

export const reportListKeySchema = z.enum([
  'sleeping_students',
  'unclaimed_trials',
  'classes_ending_cycle',
  'classes_pool_empty',
  'classes_sub_pause_threshold',
]);

export const reportPeriodQuerySchema = z.object({
  period: reportPeriodSchema,
});

export const reportPeriodsListQuerySchema = z.object({
  period: reportPeriodSchema,
  limit: z.coerce.number().int().min(1).max(120).default(30),
});

export const reportQuerySchema = z
  .object({
    period: reportPeriodSchema,
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD')
      .optional(),
    week: z
      .string()
      .regex(/^\d{4}-W\d{2}$/, 'week must be YYYY-Www')
      .optional(),
    cycle: z.coerce.number().int().min(0).optional(),
    monitorId: shortIdSchema.optional(),
    listKey: reportListKeySchema.optional(),
    listOffset: z.coerce.number().int().min(0).default(0),
    listLimit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .superRefine((value, ctx) => {
    if (value.period === 'daily') {
      if (value.week !== undefined || value.cycle !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'daily period only accepts date parameter',
          path: ['period'],
        });
      }
      return;
    }

    if (value.period === 'weekly') {
      if (value.date !== undefined || value.cycle !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'weekly period only accepts week parameter',
          path: ['period'],
        });
      }
      return;
    }

    if (value.period === 'cycle') {
      if (value.date !== undefined || value.week !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'cycle period only accepts cycle parameter',
          path: ['period'],
        });
      }
    }
  });

export type ReportPeriodQuery = z.infer<typeof reportPeriodQuerySchema>;
export type ReportPeriodsListQuery = z.infer<typeof reportPeriodsListQuerySchema>;
export type ReportQuery = z.infer<typeof reportQuerySchema>;
