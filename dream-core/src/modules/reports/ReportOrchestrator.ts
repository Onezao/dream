/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { generateShortUuid } from '@topeetop/shared-core';
import { ReportJobStepMapper, type RegisterJobStepInput } from '../../db/ReportJobStepMapper.js';
import { ReportMetricFactMapper } from '../../db/ReportMetricFactMapper.js';
import { ReportPeriodMapper } from '../../db/ReportPeriodMapper.js';
import { ReportSourceMapper } from '../../db/ReportSourceMapper.js';
import {
  addDaysToIsoDate,
  DEFAULT_RECOMPUTE_WINDOW_DAYS,
  ReportPeriodResolver,
  type ResolvedReportPeriod,
} from './ReportPeriodResolver.js';
import { ReportRollupService } from './ReportRollupService.js';
import { ReportSnapshotService } from './ReportSnapshotService.js';
import type { ReportDomain } from './reports.types.js';

export type ReportOrchestratorStatus =
  | 'COMPLETED'
  | 'DEFERRED'
  | 'CONTINUED'
  | 'SKIPPED_LEASE'
  | 'EXHAUSTED'
  | 'NOT_READY';

export interface ReportContinuationPayload {
  jobKey: string;
  logicalDate: string;
  continuationAttempt: number;
  delaySeconds: number;
  reason: 'PRECONDITION_DEFERRED' | 'SOFT_BUDGET_REACHED';
  idempotencyKey: string;
}

export interface ReportContinuationSchedulerPort {
  enqueueContinuation(payload: ReportContinuationPayload): Promise<void>;
}

export interface ReportOrchestratorInput {
  jobKey?: string;
  logicalDate: string;
  anchorMonday: string;
  continuationAttempt?: number;
  windowDays?: number;
  maxSettlementDays?: number;
  softBudgetMs?: number;
  maxContinuations?: number;
  leaseDurationSeconds?: number;
  orphanRetentionDays?: number;
  capacityEnabledFrom?: string;
  now?: () => Date;
  onWarning?: (message: string, context?: Record<string, unknown>) => void;
}

export interface ReportOrchestratorResult {
  status: ReportOrchestratorStatus;
  runId: string | null;
  stepsDone: number;
  rowsWritten: number;
  durationMs: number;
  periodsPublished: string[];
}

const DEFAULT_JOB_KEY = 'REPORTS_DAILY_ROLLUP';
const DEFAULT_SOFT_BUDGET_MS = 1_200_000;
const DEFAULT_MAX_CONTINUATIONS = 6;
const DEFAULT_LEASE_DURATION_SECONDS = 300;
const DEFAULT_ORPHAN_RETENTION_DAYS = 7;
const DEFERRED_RETRY_DELAY_SECONDS = 600;
const CONTINUATION_RETRY_DELAY_SECONDS = 120;
const PRECONDITION_STEP_KEY = 'GUARD:D_MINUS_1_CLOSED';

const ROLLUP_DOMAINS: readonly ReportDomain[] = ['LESSON', 'STUDENT', 'TEACHER', 'CLASS', 'FINANCE'];

function domainStepKey(period: ResolvedReportPeriod, domain: ReportDomain): string {
  return `${period.periodType}:${period.periodKey}:${domain}`;
}

/**
 * Coordinates resumable Operations Report rollup runs with lease CAS,
 * precondition guards, soft time budget continuation, monotonic publication, and cleanup.
 */
export class ReportOrchestrator {
  constructor(
    private readonly sourceMapper: ReportSourceMapper,
    private readonly periodMapper: ReportPeriodMapper,
    private readonly factMapper: ReportMetricFactMapper,
    private readonly jobStepMapper: ReportJobStepMapper,
    private readonly rollupService: ReportRollupService,
    private readonly snapshotService: ReportSnapshotService,
    private readonly continuationScheduler?: ReportContinuationSchedulerPort
  ) {}

  async run(input: ReportOrchestratorInput): Promise<ReportOrchestratorResult> {
    const nowFn = input.now ?? (() => new Date());
    const startTime = nowFn().getTime();
    const jobKey = input.jobKey ?? DEFAULT_JOB_KEY;
    const continuationAttempt = input.continuationAttempt ?? 0;
    const softBudgetMs = input.softBudgetMs ?? DEFAULT_SOFT_BUDGET_MS;
    const maxContinuations = input.maxContinuations ?? DEFAULT_MAX_CONTINUATIONS;
    const leaseDurationSeconds = input.leaseDurationSeconds ?? DEFAULT_LEASE_DURATION_SECONDS;
    const orphanRetentionDays = input.orphanRetentionDays ?? DEFAULT_ORPHAN_RETENTION_DAYS;

    const elapsedMs = (): number => Math.max(0, nowFn().getTime() - startTime);

    const ready = await this.sourceMapper.checkTablesReady();
    if (!ready) {
      return {
        status: 'NOT_READY',
        runId: null,
        stepsDone: 0,
        rowsWritten: 0,
        durationMs: elapsedMs(),
        periodsPublished: [],
      };
    }

    if (continuationAttempt > maxContinuations) {
      return {
        status: 'EXHAUSTED',
        runId: null,
        stepsDone: 0,
        rowsWritten: 0,
        durationMs: elapsedMs(),
        periodsPublished: [],
      };
    }

    await this.jobStepMapper.skipSupersededRuns(jobKey, input.logicalDate);

    const cutoffDate = addDaysToIsoDate(input.logicalDate, -(input.maxSettlementDays ?? 84));
    const unsettledStarts = await this.sourceMapper.findUnsettledPeriodBounds(cutoffDate);
    const unsettledPeriods = unsettledStarts.flatMap((weekStart) => {
      const entries: Array<{ periodType: 'WEEK' | 'CYCLE'; periodKey: string }> = [
        {
          periodType: 'WEEK',
          periodKey: ReportPeriodResolver.resolvePeriodForDate(
            'WEEK',
            weekStart,
            input.anchorMonday
          ).periodKey,
        },
      ];
      if (weekStart >= input.anchorMonday) {
        const cycleKey = ReportPeriodResolver.resolvePeriodForDate(
          'CYCLE',
          weekStart,
          input.anchorMonday
        ).periodKey;
        if (ReportPeriodResolver.isValidCycleKey(cycleKey)) {
          entries.push({ periodType: 'CYCLE', periodKey: cycleKey });
        }
      }
      return entries;
    });

    const periods = ReportPeriodResolver.buildRecomputeSet(input.logicalDate, input.anchorMonday, {
      windowDays: input.windowDays ?? DEFAULT_RECOMPUTE_WINDOW_DAYS,
      maxSettlementDays: input.maxSettlementDays,
      unsettledPeriods,
    });

    const newRunId = generateShortUuid();
    const runStartedAt = nowFn();
    const stepInputs: RegisterJobStepInput[] = [
      {
        jobKey,
        logicalDate: input.logicalDate,
        runId: newRunId,
        runStartedAt,
        stepKey: PRECONDITION_STEP_KEY,
        stepOrder: 0,
      },
    ];

    let stepOrder = 1;
    for (const period of periods) {
      for (const domain of ROLLUP_DOMAINS) {
        stepInputs.push({
          jobKey,
          logicalDate: input.logicalDate,
          runId: newRunId,
          runStartedAt,
          stepKey: domainStepKey(period, domain),
          stepOrder,
        });
        stepOrder += 1;
      }
    }

    await this.jobStepMapper.registerStepsIdempotent(stepInputs);

    const leaseAcquired = await this.jobStepMapper.acquireLease(
      jobKey,
      input.logicalDate,
      leaseDurationSeconds
    );
    if (!leaseAcquired) {
      return {
        status: 'SKIPPED_LEASE',
        runId: null,
        stepsDone: 0,
        rowsWritten: 0,
        durationMs: elapsedMs(),
        periodsPublished: [],
      };
    }

    const latestRun = await this.jobStepMapper.findLatestRunForJobDate(jobKey, input.logicalDate);
    if (!latestRun) {
      return {
        status: 'SKIPPED_LEASE',
        runId: null,
        stepsDone: 0,
        rowsWritten: 0,
        durationMs: elapsedMs(),
        periodsPublished: [],
      };
    }

    const { runId, runStartedAt: effectiveRunStartedAt, steps } = latestRun;
    const stepByKey = new Map(steps.map((s) => [s.stepKey, s]));
    const preconditionStep = stepByKey.get(PRECONDITION_STEP_KEY);
    const yesterday = addDaysToIsoDate(input.logicalDate, -1);

    const hasPendingLessons = await this.sourceMapper.hasPendingScheduledLessonsForDate(yesterday);
    if (hasPendingLessons) {
      if (preconditionStep) {
        await this.jobStepMapper.markStepDeferred(
          preconditionStep.id,
          'PENDING_D_MINUS_1_LESSONS',
          `Lessons for ${yesterday} are still pending close`
        );
      }
      if (this.continuationScheduler) {
        try {
          await this.continuationScheduler.enqueueContinuation({
            jobKey,
            logicalDate: input.logicalDate,
            continuationAttempt: continuationAttempt + 1,
            delaySeconds: DEFERRED_RETRY_DELAY_SECONDS,
            reason: 'PRECONDITION_DEFERRED',
            idempotencyKey: `${jobKey}:${input.logicalDate}:defer:${continuationAttempt + 1}`,
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          input.onWarning?.('Failed to schedule deferred report continuation', {
            jobKey,
            logicalDate: input.logicalDate,
            reason: 'PRECONDITION_DEFERRED',
            error: message,
          });
        }
      } else {
        input.onWarning?.('Continuation scheduler not configured for deferred report run', {
          jobKey,
          logicalDate: input.logicalDate,
          reason: 'PRECONDITION_DEFERRED',
        });
      }
      return {
        status: 'DEFERRED',
        runId,
        stepsDone: 0,
        rowsWritten: 0,
        durationMs: elapsedMs(),
        periodsPublished: [],
      };
    }

    if (preconditionStep && preconditionStep.status !== 'DONE') {
      await this.jobStepMapper.markStepDone(preconditionStep.id, 0);
    }

    let asOfSnapshotAt: Date | null = null;
    const existingSnapshot = await this.periodMapper.findByKey('SNAPSHOT', input.logicalDate);
    if (existingSnapshot && existingSnapshot.status === 'PUBLISHED') {
      asOfSnapshotAt = existingSnapshot.asOfSnapshotAt;
    } else {
      const snapResult = await this.snapshotService.runDailySnapshot(
        input.logicalDate,
        runId,
        effectiveRunStartedAt
      );
      asOfSnapshotAt = snapResult.asOfSnapshotAt;
    }

    let stepsDone = 0;
    let rowsWritten = 0;
    const periodsPublished: string[] = [];
    const completedDomainsByPeriod = new Map<string, Set<ReportDomain>>();

    for (const period of periods) {
      const periodKeyCombined = `${period.periodType}:${period.periodKey}`;
      const completedDomains = new Set<ReportDomain>();
      completedDomainsByPeriod.set(periodKeyCombined, completedDomains);

      for (const domain of ROLLUP_DOMAINS) {
        const key = domainStepKey(period, domain);
        const step = stepByKey.get(key);
        if (!step) {
          continue;
        }
        if (step.status === 'DONE') {
          completedDomains.add(domain);
          continue;
        }

        if (elapsedMs() >= softBudgetMs) {
          if (continuationAttempt + 1 > maxContinuations) {
            return {
              status: 'EXHAUSTED',
              runId,
              stepsDone,
              rowsWritten,
              durationMs: elapsedMs(),
              periodsPublished,
            };
          }
          if (this.continuationScheduler) {
            try {
              await this.continuationScheduler.enqueueContinuation({
                jobKey,
                logicalDate: input.logicalDate,
                continuationAttempt: continuationAttempt + 1,
                delaySeconds: CONTINUATION_RETRY_DELAY_SECONDS,
                reason: 'SOFT_BUDGET_REACHED',
                idempotencyKey: `${jobKey}:${input.logicalDate}:cont:${continuationAttempt + 1}`,
              });
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              input.onWarning?.('Failed to schedule soft-budget report continuation', {
                jobKey,
                logicalDate: input.logicalDate,
                reason: 'SOFT_BUDGET_REACHED',
                error: message,
              });
            }
          } else {
            input.onWarning?.('Continuation scheduler not configured for soft-budget continuation', {
              jobKey,
              logicalDate: input.logicalDate,
              reason: 'SOFT_BUDGET_REACHED',
            });
          }
          return {
            status: 'CONTINUED',
            runId,
            stepsDone,
            rowsWritten,
            durationMs: elapsedMs(),
            periodsPublished,
          };
        }

        await this.jobStepMapper.markStepRunning(step.id);
        try {
          const isCurrentPeriod =
            period.periodStart <= input.logicalDate && period.periodEnd >= input.logicalDate;
          const result = await this.rollupService.recomputeDomainStep({
            period,
            domain,
            runId,
            asOfAt: effectiveRunStartedAt,
            latestSnapshotDate: input.logicalDate,
            isCurrentPeriod,
            capacityEnabledFrom: input.capacityEnabledFrom,
          });
          await this.jobStepMapper.markStepDone(step.id, result.rowsWritten);
          await this.jobStepMapper.renewLease(jobKey, input.logicalDate, leaseDurationSeconds);
          stepsDone += 1;
          rowsWritten += result.rowsWritten;
          completedDomains.add(domain);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await this.jobStepMapper.markStepFailed(step.id, 'STEP_EXECUTION_FAILED', message);
          throw error;
        }
      }

      const published = await this.rollupService.publishPeriodIfComplete({
        period,
        runId,
        runStartedAt: effectiveRunStartedAt,
        asOfOccurrenceAt: effectiveRunStartedAt,
        asOfSettlementAt: effectiveRunStartedAt,
        asOfSnapshotAt,
        completedDomains,
        requiredDomains: ROLLUP_DOMAINS,
      });
      if (published) {
        periodsPublished.push(periodKeyCombined);
      }
    }

    const orphanCutoff = new Date(nowFn().getTime() - orphanRetentionDays * 24 * 60 * 60 * 1000);
    await this.factMapper.deleteOrphanFactsOlderThan(orphanCutoff);

    return {
      status: 'COMPLETED',
      runId,
      stepsDone,
      rowsWritten,
      durationMs: elapsedMs(),
      periodsPublished,
    };
  }
}
