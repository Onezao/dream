/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import { ReportMetricFactMapper } from '../../db/ReportMetricFactMapper.js';
import { ReportPeriodMapper } from '../../db/ReportPeriodMapper.js';
import { ReportSourceMapper } from '../../db/ReportSourceMapper.js';
import {
  buildClassFacts,
  buildFinanceFacts,
  buildLessonFacts,
  buildStudentFacts,
  buildTeacherFacts,
  type ReportMetricFactInput,
} from './ReportCalculators.js';
import { REPORT_DICT_VERSION, REPORT_METRIC_BY_KEY } from './ReportMetricCatalog.js';
import {
  addDaysToIsoDate,
  ReportPeriodResolver,
  type ResolvedReportPeriod,
} from './ReportPeriodResolver.js';
import type { ReportDomain } from './reports.types.js';

export interface RecomputeDomainStepInput {
  period: ResolvedReportPeriod;
  domain: ReportDomain;
  runId: string;
  asOfAt: Date;
  latestSnapshotDate?: string;
  isCurrentPeriod?: boolean;
  capacityEnabledFrom?: string;
}

export interface RecomputeDomainStepResult {
  rowsWritten: number;
  attachedSnapshotKey: string | null;
}

export interface PublishPeriodInput {
  period: ResolvedReportPeriod;
  runId: string;
  runStartedAt: Date;
  asOfOccurrenceAt: Date;
  asOfSettlementAt: Date;
  asOfSnapshotAt: Date | null;
  completedDomains: ReadonlySet<ReportDomain>;
  requiredDomains: readonly ReportDomain[];
}

/**
 * Recomputes a single (period, domain) rollup slice and publishes completed periods atomically.
 */
export class ReportRollupService {
  constructor(
    private readonly sourceMapper: ReportSourceMapper,
    private readonly periodMapper: ReportPeriodMapper,
    private readonly factMapper: ReportMetricFactMapper,
    private readonly db?: DatabaseService
  ) {}

  async recomputeDomainStep(input: RecomputeDomainStepInput): Promise<RecomputeDomainStepResult> {
    const runWork = async (client: PoolClient): Promise<RecomputeDomainStepResult> => {
      await this.sourceMapper.setStatementTimeouts(client);
      await this.periodMapper.upsertPending(
        {
          periodType: input.period.periodType,
          periodKey: input.period.periodKey,
          periodStart: input.period.periodStart,
          periodEnd: input.period.periodEnd,
          dictVersion: REPORT_DICT_VERSION,
        },
        client
      );

      let facts: ReportMetricFactInput[] = [];
      if (input.domain === 'LESSON') {
        const bundle = await this.sourceMapper.findLessonAggregates(
          input.period.periodStart,
          input.period.periodEnd,
          client
        );
        facts = buildLessonFacts(bundle, input.asOfAt);
      } else if (input.domain === 'STUDENT') {
        const bundle = await this.sourceMapper.findStudentAggregates(
          input.period.periodStart,
          input.period.periodEnd,
          client
        );
        facts = buildStudentFacts(
          bundle,
          input.period.periodStart,
          input.period.periodEnd,
          input.asOfAt
        );
      } else if (input.domain === 'TEACHER') {
        const [attendance, lessonBundle] = await Promise.all([
          this.sourceMapper.findTeacherAttendanceAggregates(
            input.period.periodStart,
            input.period.periodEnd,
            client
          ),
          this.sourceMapper.findLessonAggregates(
            input.period.periodStart,
            input.period.periodEnd,
            client
          ),
        ]);
        facts = buildTeacherFacts(
          {
            anomalies: attendance.anomalies,
            normalAttendance: attendance.normalAttendance,
            lessonRows: lessonBundle.lessons,
          },
          input.asOfAt
        );
      } else if (input.domain === 'CLASS') {
        const rows = await this.sourceMapper.findClassAggregates(
          input.period.periodStart,
          input.period.periodEnd,
          client
        );
        facts = buildClassFacts(rows, input.asOfAt);
      } else if (input.domain === 'FINANCE') {
        const [finance, lessonBundle] = await Promise.all([
          this.sourceMapper.findFinanceAggregates(
            input.period.periodStart,
            input.period.periodEnd,
            client
          ),
          this.sourceMapper.findLessonAggregates(
            input.period.periodStart,
            input.period.periodEnd,
            client
          ),
        ]);
        facts = buildFinanceFacts(
          {
            ...finance,
            lessonRows: lessonBundle.lessons,
          },
          input.asOfAt
        );
      }

      let attachedSnapshotKey: string | null = null;
      if (
        (input.period.periodType === 'WEEK' || input.period.periodType === 'CYCLE') &&
        input.latestSnapshotDate
      ) {
        const snapshotKey = ReportPeriodResolver.resolveSnapshotKeyForPeriod(
          input.period,
          Boolean(input.isCurrentPeriod),
          input.latestSnapshotDate
        );
        const snapshotPeriod = await this.periodMapper.findByKey('SNAPSHOT', snapshotKey, client);
        if (snapshotPeriod && snapshotPeriod.status === 'PUBLISHED' && snapshotPeriod.publishedRunId) {
          attachedSnapshotKey = snapshotKey;
          const snapshotFacts = await this.factMapper.findPublishedFactsByPeriod(
            'SNAPSHOT',
            snapshotKey,
            snapshotPeriod.publishedRunId,
            { domain: input.domain },
            client
          );
          const existingKeys = new Set(
            facts.map((f) => `${f.scopeType}|${f.scopeId ?? ''}|${f.metricKey}`)
          );
          for (const sf of snapshotFacts) {
            const def = REPORT_METRIC_BY_KEY.get(sf.metricKey);
            if (!def || !def.isSnapshot) {
              continue;
            }
            const k = `${sf.scopeType}|${sf.scopeId}|${sf.metricKey}`;
            if (!existingKeys.has(k)) {
              facts.push({
                scopeType: sf.scopeType,
                scopeId: sf.scopeId,
                metricKey: sf.metricKey,
                valueNum: sf.valueNum,
                valueJson: sf.valueJson,
                asOfAt: sf.asOfAt,
              });
            }
          }
        }
      }

      if (
        input.domain === 'TEACHER' &&
        (input.period.periodType === 'WEEK' || input.period.periodType === 'CYCLE')
      ) {
        const enabledFrom = input.capacityEnabledFrom;
        if (!enabledFrom || input.period.periodEnd >= enabledFrom) {
          const effectiveStart =
            enabledFrom && enabledFrom > input.period.periodStart
              ? enabledFrom
              : input.period.periodStart;
          const capSums = new Map<string, { scopeType: 'PLATFORM' | 'TEACHER_CURRENT'; scopeId: string; total: number }>();
          let cursor = effectiveStart;
          while (cursor <= input.period.periodEnd) {
            const daySnap = await this.periodMapper.findByKey('SNAPSHOT', cursor, client);
            if (daySnap && daySnap.status === 'PUBLISHED' && daySnap.publishedRunId) {
              const dayFacts = await this.factMapper.findPublishedFactsByPeriod(
                'SNAPSHOT',
                cursor,
                daySnap.publishedRunId,
                { domain: 'TEACHER' },
                client
              );
              for (const df of dayFacts) {
                if (df.metricKey !== 'capacity_open_slots') {
                  continue;
                }
                if (df.scopeType !== 'PLATFORM' && df.scopeType !== 'TEACHER_CURRENT') {
                  continue;
                }
                if (typeof df.valueNum !== 'number' || !Number.isFinite(df.valueNum)) {
                  continue;
                }
                const key = `${df.scopeType}|${df.scopeId}`;
                const existing = capSums.get(key);
                if (existing) {
                  existing.total += Math.trunc(df.valueNum);
                } else {
                  capSums.set(key, {
                    scopeType: df.scopeType,
                    scopeId: df.scopeId,
                    total: Math.trunc(df.valueNum),
                  });
                }
              }
            }
            cursor = addDaysToIsoDate(cursor, 1);
          }

          for (const entry of capSums.values()) {
            facts.push({
              scopeType: entry.scopeType,
              scopeId: entry.scopeId,
              metricKey: 'capacity_open_slots',
              valueNum: entry.total,
              valueJson: null,
              asOfAt: input.asOfAt,
            });
          }
        }
      }

      const rowsWritten = await this.factMapper.replaceDomainFacts(
        {
          periodType: input.period.periodType,
          periodKey: input.period.periodKey,
          runId: input.runId,
          domain: input.domain,
          facts,
        },
        client
      );

      return { rowsWritten, attachedSnapshotKey };
    };

    if (this.db) {
      return this.db.executeTx((client) => runWork(client as PoolClient));
    }
    return runWork({ query: async () => ({ rows: [] }) } as unknown as PoolClient);
  }

  /**
   * Publishes a period only when all required domain steps for that period have completed.
   */
  async publishPeriodIfComplete(input: PublishPeriodInput): Promise<boolean> {
    for (const domain of input.requiredDomains) {
      if (!input.completedDomains.has(domain)) {
        return false;
      }
    }

    const published = await this.periodMapper.publishRunMonotonic({
      periodType: input.period.periodType,
      periodKey: input.period.periodKey,
      runId: input.runId,
      runStartedAt: input.runStartedAt,
      dictVersion: REPORT_DICT_VERSION,
      asOfOccurrenceAt: input.asOfOccurrenceAt,
      asOfSettlementAt: input.asOfSettlementAt,
      asOfSnapshotAt: input.asOfSnapshotAt,
    });

    if (published) {
      await this.factMapper.deleteUnpublishedByRun(
        input.period.periodType,
        input.period.periodKey,
        input.runId
      );
      return true;
    }

    return false;
  }
}
