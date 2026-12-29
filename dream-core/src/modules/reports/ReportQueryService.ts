/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import { ReportMetricFactMapper } from '../../db/ReportMetricFactMapper.js';
import { ReportPeriodMapper } from '../../db/ReportPeriodMapper.js';
import { ReportSourceMapper } from '../../db/ReportSourceMapper.js';
import { buildRatiosForMetrics, computePreviousRatio, computeRatioPercent } from './ReportCalculators.js';
import {
  REPORT_DICT_VERSION,
  REPORT_METRIC_BY_KEY,
  REPORT_RATIO_CATALOG,
  isMetricVisibleToRole,
} from './ReportMetricCatalog.js';
import {
  formatReportUtc8Date,
  ReportPeriodResolver,
  type ResolvedReportPeriod,
} from './ReportPeriodResolver.js';
import type {
  ReportDomain,
  ReportDto,
  ReportFinanceState,
  ReportListItemDto,
  ReportListKey,
  ReportListSectionDto,
  ReportMetricFactRecord,
  ReportMonitorComparisonRowDto,
  ReportPeriodRecord,
  ReportPeriodsListDto,
  ReportPeriodSummaryDto,
  ReportPeriodsListQuery,
  ReportQuery,
  ReportScopeDto,
  ReportScopeType,
  ReportSectionDto,
  ReportSectionsDto,
  ReportViewerRole,
} from './reports.types.js';

export interface ReportActorContext {
  role: ReportViewerRole;
  accountId: string;
  teacherProfileId?: string;
}

export interface ReportEntityDisplayPort {
  resolveStudentNames(ids: string[]): Promise<Map<string, string>>;
  resolveTeacherNames(ids: string[]): Promise<Map<string, string>>;
  resolveClassNames(ids: string[]): Promise<Map<string, string>>;
  resolveMonitorDisplayByAccountIds?: (
    accountIds: string[]
  ) => Promise<Map<string, { displayName: string; isMonitor: boolean }>>;
}

export interface ReportQueryServiceOptions {
  anchorMonday?: string;
  now?: () => Date;
  lookbackMonths?: number;
}

const REPORT_DISCLAIMER =
  'Report figures are summary references. Underlying business records take precedence if any discrepancy exists.';

const LIST_METRIC_KEY_MAP: Record<ReportListKey, { metricKey: string; entityType: 'student' | 'class' }> = {
  sleeping_students: { metricKey: 'sleeping_student_ids', entityType: 'student' },
  unclaimed_trials: { metricKey: 'unclaimed_trial_ids', entityType: 'student' },
  classes_ending_cycle: { metricKey: 'class_ending_cycle_ids', entityType: 'class' },
  classes_pool_empty: { metricKey: 'class_pool_empty_ids', entityType: 'class' },
  classes_sub_pause_threshold: { metricKey: 'class_sub_pause_threshold_ids', entityType: 'class' },
};

const PRIMARY_ADMIN_ONLY_KEYS = new Set([
  'salary_cost_points',
  'salary_covered_lessons',
  'salary_covered_consumed_points',
  'salary_coverage_ratio',
  'reference_margin_points',
]);

const REMOVED_METRIC_KEYS = new Set([
  'late_change_over_24h',
  'late_change_under_3h_rate',
]);

const TEACHER_ALLOWED_LESSON_KEYS = new Set([
  'completed_total',
  'completed_1v1_fixed',
  'completed_1v1_temp',
  'completed_1v1_trial',
  'completed_group',
  'sub_covered_count',
  'sub_received_count',
  'rollback_teacher_count',
]);

const TEACHER_ALLOWED_TEACHER_KEYS = new Set([
  'salary_1v1_regular',
  'salary_sub_cover',
  'salary_group_regular',
  'salary_prep_fee_count',
  'original_lessons',
  'leave_under_3h',
  'leave_3h_24h',
  'leave_over_24h',
  'leave_irregular_count',
  'irregular_direct_sub_count',
  'teacher_absent_count',
  'teacher_late_count',
  'teacher_early_leave_count',
  'normal_attendance_count',
  'open_slots_band_1',
  'open_slots_band_2',
  'open_slots_band_3',
  'capacity_used_slots',
  'capacity_open_slots',
]);

function isAdminRole(role: ReportViewerRole): boolean {
  return role === 'PRIMARY_ADMIN' || role === 'ADMIN';
}

function toIsoStringOrNull(date: Date | null): string | null {
  return date ? date.toISOString() : null;
}

function toPeriodSummaryDto(
  resolved: ResolvedReportPeriod,
  record: ReportPeriodRecord | null,
  todayUtc8: string
): ReportPeriodSummaryDto {
  const apiPeriod = ReportPeriodResolver.typeToApiPeriod(resolved.periodType) ?? 'daily';
  return {
    type: apiPeriod,
    key: resolved.periodKey,
    label: resolved.label,
    start: resolved.periodStart,
    end: resolved.periodEnd,
    isCurrent: resolved.periodStart <= todayUtc8 && resolved.periodEnd >= todayUtc8,
    status: record?.status ?? 'PENDING',
    dictVersion: record?.dictVersion ?? REPORT_DICT_VERSION,
    asOf: {
      occurrence: toIsoStringOrNull(record?.asOfOccurrenceAt ?? null),
      settlement: toIsoStringOrNull(record?.asOfSettlementAt ?? null),
      snapshot: toIsoStringOrNull(record?.asOfSnapshotAt ?? null),
    },
  };
}

function collectMetricsMap(facts: ReportMetricFactRecord[]): Record<string, number | null> {
  const metrics: Record<string, number | null> = {};
  for (const fact of facts) {
    metrics[fact.metricKey] = fact.valueNum;
  }
  return metrics;
}

function extractStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === 'string');
}

/**
 * Read-only query service for Operations Reports with strict RBAC scope resolution
 * and server-side DTO trimming.
 */
export class ReportQueryService {
  constructor(
    private readonly sourceMapper: ReportSourceMapper,
    private readonly periodMapper: ReportPeriodMapper,
    private readonly factMapper: ReportMetricFactMapper,
    private readonly displayPort?: ReportEntityDisplayPort,
    private readonly options: ReportQueryServiceOptions = {}
  ) {}

  private getTodayUtc8(): string {
    const now = this.options.now ? this.options.now() : new Date();
    return formatReportUtc8Date(now);
  }

  private async ensureTablesReady(): Promise<void> {
    const ready = await this.sourceMapper.checkTablesReady();
    if (!ready) {
      throw new ApiError('Reports tables are not initialized', 503, 'REPORT_NOT_READY');
    }
  }

  private resolveRequestedPeriod(query: ReportQuery, todayUtc8: string): ResolvedReportPeriod {
    const periodType = ReportPeriodResolver.apiPeriodToType(query.period);
    if (query.period === 'daily') {
      return ReportPeriodResolver.resolvePeriodForDate(
        periodType,
        query.date ?? todayUtc8,
        this.options.anchorMonday
      );
    }
    if (query.period === 'weekly') {
      if (query.week) {
        return ReportPeriodResolver.resolvePeriodBounds(
          periodType,
          query.week,
          this.options.anchorMonday
        );
      }
      return ReportPeriodResolver.resolvePeriodForDate(
        periodType,
        todayUtc8,
        this.options.anchorMonday
      );
    }
    if (query.cycle !== undefined) {
      return ReportPeriodResolver.resolvePeriodBounds(
        periodType,
        `C${query.cycle}`,
        this.options.anchorMonday
      );
    }
    return ReportPeriodResolver.resolvePeriodForDate(
      periodType,
      todayUtc8,
      this.options.anchorMonday
    );
  }

  private resolveScope(actor: ReportActorContext, requestedMonitorId?: string): {
    scopeDto: ReportScopeDto;
    primaryScopeType: ReportScopeType;
    primaryScopeId: string;
    teacherProfileId?: string;
  } {
    if (requestedMonitorId && !isAdminRole(actor.role)) {
      throw new ApiError(
        'Only administrators can filter reports by monitorId',
        403,
        'REPORT_SCOPE_FORBIDDEN'
      );
    }

    if (isAdminRole(actor.role)) {
      if (requestedMonitorId) {
        return {
          scopeDto: { role: actor.role, holderAccountId: requestedMonitorId },
          primaryScopeType: 'HOLDER',
          primaryScopeId: requestedMonitorId,
        };
      }
      return {
        scopeDto: { role: actor.role },
        primaryScopeType: 'PLATFORM',
        primaryScopeId: '',
      };
    }

    if (actor.role === 'MONITOR') {
      return {
        scopeDto: { role: actor.role, holderAccountId: actor.accountId },
        primaryScopeType: 'HOLDER',
        primaryScopeId: actor.accountId,
      };
    }

    if (!actor.teacherProfileId) {
      throw new ApiError('Teacher profile context is required', 403, 'REPORT_SCOPE_FORBIDDEN');
    }
    return {
      scopeDto: { role: actor.role, teacherProfileId: actor.teacherProfileId },
      primaryScopeType: 'TEACHER_CURRENT',
      primaryScopeId: actor.teacherProfileId,
      teacherProfileId: actor.teacherProfileId,
    };
  }

  async listPeriods(query: ReportPeriodsListQuery, actor: ReportActorContext): Promise<ReportPeriodsListDto> {
    await this.ensureTablesReady();
    void actor;
    const todayUtc8 = this.getTodayUtc8();
    const periodType = ReportPeriodResolver.apiPeriodToType(query.period);
    const records = await this.periodMapper.listByType(periodType, query.limit);

    const items: ReportPeriodSummaryDto[] = [];
    for (const record of records) {
      if (
        record.periodType === 'CYCLE' &&
        !ReportPeriodResolver.isValidCycleKey(record.periodKey)
      ) {
        continue;
      }
      const resolved = ReportPeriodResolver.resolvePeriodBounds(
        record.periodType,
        record.periodKey,
        this.options.anchorMonday
      );
      items.push(toPeriodSummaryDto(resolved, record, todayUtc8));
    }

    return {
      period: query.period,
      items,
    };
  }

  async getReport(query: ReportQuery, actor: ReportActorContext): Promise<ReportDto> {
    await this.ensureTablesReady();
    const todayUtc8 = this.getTodayUtc8();
    const { scopeDto, primaryScopeType, primaryScopeId, teacherProfileId } = this.resolveScope(
      actor,
      query.monitorId
    );
    const resolved = this.resolveRequestedPeriod(query, todayUtc8);

    if (
      ReportPeriodResolver.isFuturePeriod(resolved.periodStart, todayUtc8) ||
      !ReportPeriodResolver.isWithinLookback(
        resolved.periodStart,
        todayUtc8,
        this.options.lookbackMonths
      )
    ) {
      throw new ApiError(
        `Report period '${resolved.periodKey}' is outside the allowed query range`,
        400,
        'REPORT_PERIOD_OUT_OF_RANGE'
      );
    }

    const periodRecord = await this.periodMapper.findByKey(
      resolved.periodType,
      resolved.periodKey
    );
    const periodSummary = toPeriodSummaryDto(resolved, periodRecord, todayUtc8);

    if (!periodRecord || periodRecord.status !== 'PUBLISHED' || !periodRecord.publishedRunId) {
      return {
        period: periodSummary,
        scope: scopeDto,
        sections: {},
        lists: {},
        notes: [REPORT_DISCLAIMER],
      };
    }

    const allFacts = await this.factMapper.findPublishedFactsByPeriod(
      resolved.periodType,
      resolved.periodKey,
      periodRecord.publishedRunId
    );

    const prevResolved = ReportPeriodResolver.resolvePreviousPeriod(
      resolved.periodType,
      resolved.periodKey,
      this.options.anchorMonday
    );
    let prevFacts: ReportMetricFactRecord[] = [];
    if (prevResolved) {
      const prevRecord = await this.periodMapper.findByKey(
        prevResolved.periodType,
        prevResolved.periodKey
      );
      if (prevRecord && prevRecord.status === 'PUBLISHED' && prevRecord.publishedRunId) {
        prevFacts = await this.factMapper.findPublishedFactsByPeriod(
          prevResolved.periodType,
          prevResolved.periodKey,
          prevRecord.publishedRunId
        );
      }
    }

    const filterForActor = (facts: ReportMetricFactRecord[], domain: ReportDomain): ReportMetricFactRecord[] => {
      return facts.filter((fact) => {
        if (fact.domain !== domain) {
          return false;
        }
        if (actor.role === 'TEACHER') {
          if (fact.scopeId !== teacherProfileId) {
            return false;
          }
          if (fact.scopeType !== 'TEACHER_CURRENT' && fact.scopeType !== 'TEACHER_ORIGINAL') {
            return false;
          }
          return true;
        }
        return fact.scopeType === primaryScopeType && fact.scopeId === primaryScopeId;
      });
    };

    const trimMetrics = (
      metrics: Record<string, number | null>,
      domain: ReportDomain
    ): Record<string, number | null> => {
      const trimmed: Record<string, number | null> = {};
      for (const [key, value] of Object.entries(metrics)) {
        if (REMOVED_METRIC_KEYS.has(key)) {
          continue;
        }
        const def = REPORT_METRIC_BY_KEY.get(key);
        if (key === 'trial_converted_ids' && resolved.periodType !== 'CYCLE') {
          continue;
        }
        if (actor.role === 'TEACHER') {
          if (domain === 'LESSON' && !TEACHER_ALLOWED_LESSON_KEYS.has(key)) {
            continue;
          }
          if (domain === 'TEACHER' && !TEACHER_ALLOWED_TEACHER_KEYS.has(key)) {
            continue;
          }
          if (domain === 'STUDENT' || domain === 'CLASS' || domain === 'FINANCE') {
            continue;
          }
          trimmed[key] = value;
          continue;
        }

        if (actor.role === 'ADMIN' && PRIMARY_ADMIN_ONLY_KEYS.has(key)) {
          continue;
        }

        if (def && !isMetricVisibleToRole(key, actor.role)) {
          continue;
        }

        trimmed[key] = value;
      }
      return trimmed;
    };

    const trimRatios = (
      ratios: Record<string, number | null>,
      domain: ReportDomain
    ): Record<string, number | null> => {
      const trimmed: Record<string, number | null> = {};
      for (const def of REPORT_RATIO_CATALOG) {
        if (def.domain !== domain) {
          continue;
        }
        if (def.availablePeriods && !def.availablePeriods.includes(resolved.periodType)) {
          continue;
        }
        if (!def.visibleRoles.includes(actor.role)) {
          continue;
        }
        if (def.key in ratios) {
          trimmed[def.key] = ratios[def.key];
        }
      }
      return trimmed;
    };

    const buildSection = (domain: ReportDomain): ReportSectionDto => {
      const domainFacts = filterForActor(allFacts, domain);
      const prevDomainFacts = filterForActor(prevFacts, domain);
      const rawMetrics = collectMetricsMap(domainFacts);
      const rawPrevMetrics = collectMetricsMap(prevDomainFacts);
      const rawRatios = buildRatiosForMetrics(domain, rawMetrics);
      const previousRatios: Record<string, number | null> = {};
      for (const def of REPORT_RATIO_CATALOG) {
        if (
          def.domain === domain &&
          (!def.availablePeriods || def.availablePeriods.includes(resolved.periodType)) &&
          def.visibleRoles.includes(actor.role)
        ) {
          previousRatios[def.key] = computePreviousRatio(rawPrevMetrics, def);
        }
      }

      const section: ReportSectionDto = {
        metrics: trimMetrics(rawMetrics, domain),
        ratios: trimRatios(rawRatios, domain),
        previous: previousRatios,
      };

      if (domain === 'FINANCE') {
        const settlementReady = rawMetrics['settlement_ready'];
        const state: ReportFinanceState = settlementReady === 1 ? 'READY' : 'PENDING_SETTLEMENT';
        section.state = state;

        if (actor.role === 'PRIMARY_ADMIN') {
          const coveredConsumed = rawMetrics['salary_covered_consumed_points'] ?? 0;
          const salaryCost = rawMetrics['salary_cost_points'] ?? 0;
          const completedTotal = allFacts.find(
            (f) =>
              f.domain === 'LESSON' &&
              f.scopeType === primaryScopeType &&
              f.scopeId === primaryScopeId &&
              f.metricKey === 'completed_total'
          )?.valueNum ?? 0;
          const coveredLessons = rawMetrics['salary_covered_lessons'] ?? 0;
          const coverageRatio = computeRatioPercent(coveredLessons, completedTotal);
          section.uncoveredLessons = Math.max(0, completedTotal - coveredLessons);
          section.coverageRatio = coverageRatio;
          section.metrics['salary_coverage_ratio'] = coverageRatio;
          section.metrics['reference_margin_points'] =
            coveredLessons > 0 ? coveredConsumed - salaryCost : null;
        } else {
          for (const key of PRIMARY_ADMIN_ONLY_KEYS) {
            delete section.metrics[key];
          }
        }
      }

      return section;
    };

    const sections: ReportSectionsDto = {};
    sections.lesson = buildSection('LESSON');
    sections.teacher = buildSection('TEACHER');

    if (actor.role !== 'TEACHER') {
      sections.student = buildSection('STUDENT');
      sections.class = buildSection('CLASS');
      sections.finance = buildSection('FINANCE');

      if (primaryScopeType === 'PLATFORM') {
        const teacherIds = Array.from(
          new Set(
            allFacts
              .filter(
                (f) =>
                  f.domain === 'TEACHER' &&
                  (f.scopeType === 'TEACHER_CURRENT' || f.scopeType === 'TEACHER_ORIGINAL') &&
                  f.scopeId
              )
              .map((f) => f.scopeId)
          )
        ).sort((a, b) => a.localeCompare(b));

        const teacherNames =
          teacherIds.length > 0 && this.displayPort
            ? await this.displayPort.resolveTeacherNames(teacherIds)
            : new Map<string, string>();

        if (sections.teacher && teacherIds.length > 0) {
          sections.teacher.teachers = teacherIds.map((id) => {
            const metrics: Record<string, number | null> = {};
            for (const fact of allFacts) {
              if (
                fact.domain === 'TEACHER' &&
                fact.scopeId === id &&
                (fact.scopeType === 'TEACHER_CURRENT' || fact.scopeType === 'TEACHER_ORIGINAL')
              ) {
                metrics[fact.metricKey] = fact.valueNum;
              }
            }
            return {
              id,
              displayName: teacherNames.get(id) ?? id,
              metrics,
            };
          });
        }

        const classIds = Array.from(
          new Set(
            allFacts
              .filter((f) => f.domain === 'CLASS' && f.scopeType === 'CLASS' && f.scopeId)
              .map((f) => f.scopeId)
          )
        ).sort((a, b) => a.localeCompare(b));

        const classNames =
          classIds.length > 0 && this.displayPort
            ? await this.displayPort.resolveClassNames(classIds)
            : new Map<string, string>();

        if (sections.class && classIds.length > 0) {
          sections.class.classes = classIds.map((id) => {
            const metrics: Record<string, number | null> = {};
            for (const fact of allFacts) {
              if (fact.domain === 'CLASS' && fact.scopeType === 'CLASS' && fact.scopeId === id) {
                metrics[fact.metricKey] = fact.valueNum;
              }
            }
            return {
              id,
              displayName: classNames.get(id) ?? id,
              metrics,
            };
          });
        }

        if (isAdminRole(actor.role) && query.period !== 'daily' && sections.finance) {
          const holderFacts = allFacts.filter(
            (f) =>
              f.scopeType === 'HOLDER' &&
              f.scopeId &&
              (f.domain === 'LESSON' || f.domain === 'FINANCE')
          );
          const holderIds = Array.from(new Set(holderFacts.map((f) => f.scopeId))).sort((a, b) =>
            a.localeCompare(b)
          );
          const displayMap =
            holderIds.length > 0 && this.displayPort?.resolveMonitorDisplayByAccountIds
              ? await this.displayPort.resolveMonitorDisplayByAccountIds(holderIds)
              : new Map<string, { displayName: string; isMonitor: boolean }>();

          const comparisonRows: ReportMonitorComparisonRowDto[] = [];
          const platformCustodyRow: ReportMonitorComparisonRowDto = {
            holderAccountId: '__PLATFORM__',
            displayName: 'PLATFORM_CUSTODY',
            isPlatformCustody: true,
            completedTotal: 0,
            consumedPoints: 0,
            transferDuePoints: 0,
            transferDepositedPoints: 0,
            transferOverduePoints: 0,
            rollbackCount: 0,
            lateChangeCount: 0,
          };
          let hasPlatformCustody = false;

          for (const holderId of holderIds) {
            const metrics = collectMetricsMap(holderFacts.filter((f) => f.scopeId === holderId));
            const completedTotal = metrics['completed_total'] ?? 0;
            const consumedPoints = metrics['consumed_points'] ?? 0;
            const transferDuePoints = metrics['transfer_due_points'] ?? 0;
            const transferDepositedPoints = metrics['transfer_deposited_points'] ?? 0;
            const transferOverduePoints = metrics['transfer_overdue_points'] ?? 0;
            const rollbackCount = metrics['rollback_teacher_count'] ?? 0;
            const lateChangeCount =
              (metrics['late_change_under_3h'] ?? 0) + (metrics['late_change_3h_24h'] ?? 0);

            const info = displayMap.get(holderId);
            if (info?.isMonitor) {
              comparisonRows.push({
                holderAccountId: holderId,
                displayName: info.displayName,
                isPlatformCustody: false,
                completedTotal,
                consumedPoints,
                transferDuePoints,
                transferDepositedPoints,
                transferOverduePoints,
                rollbackCount,
                lateChangeCount,
              });
            } else {
              hasPlatformCustody = true;
              platformCustodyRow.completedTotal += completedTotal;
              platformCustodyRow.consumedPoints += consumedPoints;
              platformCustodyRow.transferDuePoints += transferDuePoints;
              platformCustodyRow.transferDepositedPoints += transferDepositedPoints;
              platformCustodyRow.transferOverduePoints += transferOverduePoints;
              platformCustodyRow.rollbackCount += rollbackCount;
              platformCustodyRow.lateChangeCount += lateChangeCount;
            }
          }

          if (hasPlatformCustody) {
            comparisonRows.push(platformCustodyRow);
          }

          sections.finance.monitorComparison = comparisonRows;
        }
      }
    }

    const lists: Partial<Record<ReportListKey, ReportListSectionDto>> = {};
    if (actor.role !== 'TEACHER' && primaryScopeType === 'PLATFORM') {
      const targetKeys: ReportListKey[] = query.listKey
        ? [query.listKey]
        : (Object.keys(LIST_METRIC_KEY_MAP) as ReportListKey[]);

      for (const listKey of targetKeys) {
        const config = LIST_METRIC_KEY_MAP[listKey];
        const fact = allFacts.find(
          (f) => f.scopeType === 'PLATFORM' && f.metricKey === config.metricKey
        );
        if (!fact) {
          continue;
        }
        const ids = extractStringArray(fact.valueJson);
        const total = ids.length;
        const pageIds = query.listKey
          ? ids.slice(query.listOffset, query.listOffset + query.listLimit)
          : ids.slice(0, query.listLimit);
        const names =
          pageIds.length > 0 && this.displayPort
            ? config.entityType === 'student'
              ? await this.displayPort.resolveStudentNames(pageIds)
              : await this.displayPort.resolveClassNames(pageIds)
            : new Map<string, string>();

        const items: ReportListItemDto[] = pageIds.map((id) => ({
          id,
          displayName: names.get(id) ?? id,
        }));
        const effectiveOffset = query.listKey ? query.listOffset : 0;
        lists[listKey] = {
          total,
          items,
          hasMore: effectiveOffset + items.length < total,
        };
      }
    }

    return {
      period: periodSummary,
      scope: scopeDto,
      sections,
      lists,
      notes: [REPORT_DISCLAIMER],
    };
  }
}
