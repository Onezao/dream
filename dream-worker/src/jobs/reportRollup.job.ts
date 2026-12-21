/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import {
  addDaysToIsoDate,
  createSqlAvailabilityPort,
  formatReportUtc8Date,
  MAX_TASK_RELAY_DELAY_MS,
  ReportJobStepMapper,
  ReportMetricFactMapper,
  ReportOrchestrator,
  ReportPeriodMapper,
  ReportPeriodResolver,
  ReportRollupService,
  ReportSnapshotService,
  ReportSourceMapper,
  SystemConfigService,
  type ReportContinuationPayload,
  type ReportContinuationSchedulerPort,
  type ReportOrchestratorResult,
} from '@topeetop/dream-core';
import type { TaskRelayDelayClient } from '../adapters/taskDelayScheduler.adapter.js';
import type { JobExecutionContext } from './types.js';

export const REPORT_ROLLUP_JOB_KEY = 'report-rollup';
export const REPORT_ROLLUP_CRON = '0 4 * * *';
export const REPORT_ROLLUP_TIMEZONE = 'Asia/Shanghai';

export const DEFAULT_REPORT_RECOMPUTE_WINDOW_DAYS = 7;
export const DEFAULT_REPORT_SETTLEMENT_WINDOW_DAYS = 84;
export const DEFAULT_REPORT_SOFT_BUDGET_MS = 1_200_000;
export const DEFAULT_REPORT_MAX_CONTINUATIONS = 6;
export const REPORT_CAPACITY_ENABLED_FROM_CONFIG_KEY = 'report_capacity_enabled_from';

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface ReportRollupTuningConfig {
  windowDays?: number;
  maxSettlementDays?: number;
  softBudgetMs?: number;
  maxContinuations?: number;
}

export interface ReportRollupRunRequest {
  logicalDate: string;
  continuationAttempt: number;
  backfillStartDate?: string;
  backfillEndDate?: string;
}

export interface ReportRollupJobPort {
  run(input: ReportRollupRunRequest): Promise<ReportOrchestratorResult>;
}

export interface ReportRollupRuntimeDeps {
  db?: DatabaseService;
  sourceMapper?: ReportSourceMapper;
  periodMapper?: ReportPeriodMapper;
  factMapper?: ReportMetricFactMapper;
  jobStepMapper?: ReportJobStepMapper;
  snapshotService?: ReportSnapshotService;
  rollupService?: ReportRollupService;
  systemConfigService?: Pick<SystemConfigService, 'getGlobalCycleAnchorMonday'> &
    Partial<Pick<SystemConfigService, 'getConfigValue'>>;
  continuationScheduler?: ReportContinuationSchedulerPort;
  tuning?: ReportRollupTuningConfig;
  now?: () => Date;
}

function parseNonNegativeInt(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) {
    return raw;
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const parsed = parseInt(raw.trim(), 10);
    if (Number.isInteger(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return undefined;
}

function parsePositiveIntEnv(envName: string, fallback: number): number {
  const raw = process.env[envName]?.trim();
  if (!raw) {
    return fallback;
  }
  const parsed = parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeIntEnv(envName: string, fallback: number): number {
  const raw = process.env[envName]?.trim();
  if (!raw) {
    return fallback;
  }
  const parsed = parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function parseIsoDateParam(raw: unknown): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  return ISO_DATE_PATTERN.test(trimmed) ? trimmed : undefined;
}

function diffIsoDatesInDays(startDate: string, endDate: string): number {
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  return Math.round((endMs - startMs) / MS_PER_DAY);
}

/**
 * Reads `report_capacity_enabled_from` from system config with graceful fallback
 * to `undefined` when missing or malformed.
 */
async function resolveCapacityEnabledFrom(
  systemConfigService: NonNullable<ReportRollupRuntimeDeps['systemConfigService']>
): Promise<string | undefined> {
  if (typeof systemConfigService.getConfigValue !== 'function') {
    return undefined;
  }
  try {
    const raw = await systemConfigService.getConfigValue<unknown>(
      REPORT_CAPACITY_ENABLED_FROM_CONFIG_KEY
    );
    return parseIsoDateParam(raw);
  } catch (error) {
    if (error instanceof ApiError && error.errorCode === 'CONFIG_NOT_FOUND') {
      return undefined;
    }
    console.warn(
      `[ReportRollup] Failed to read ${REPORT_CAPACITY_ENABLED_FROM_CONFIG_KEY}; falling back to undefined.`,
      error instanceof Error ? error.message : String(error)
    );
    return undefined;
  }
}

/**
 * Resolves `logicalDate`, `continuationAttempt`, and optional backfill range
 * from the job payload or `scheduledAt` header.
 */
export function resolveReportRollupPayload(
  ctx?: JobExecutionContext,
  nowMs: number = Date.now()
): ReportRollupRunRequest {
  const bodyRecord =
    ctx?.body && typeof ctx.body === 'object'
      ? (ctx.body as Record<string, unknown>)
      : null;

  const logicalDate =
    parseIsoDateParam(bodyRecord?.logicalDate) ??
    formatReportUtc8Date(ctx?.scheduledAt ?? new Date(nowMs));

  const continuationAttempt =
    parseNonNegativeInt(bodyRecord?.continuationAttempt) ??
    parseNonNegativeInt(bodyRecord?.continuationIndex) ??
    0;

  const backfillStartDate = parseIsoDateParam(bodyRecord?.backfillStartDate);
  const backfillEndDate = parseIsoDateParam(bodyRecord?.backfillEndDate);

  return {
    logicalDate,
    continuationAttempt,
    ...(backfillStartDate ? { backfillStartDate } : {}),
    ...(backfillEndDate ? { backfillEndDate } : {}),
  };
}

export interface ReportContinuationSchedulerAdapterDeps {
  relayClient: Pick<TaskRelayDelayClient, 'createTask' | 'queuePath'> | null;
  workerPublicBaseUrl?: string;
  queueName?: string;
  now?: () => number;
}

/**
 * Adapts TaskRelay delayed task creation into `ReportContinuationSchedulerPort`,
 * posting continuation payloads directly to `/internal/jobs/report-rollup`.
 */
export function createReportContinuationSchedulerAdapter(
  deps: ReportContinuationSchedulerAdapterDeps
): ReportContinuationSchedulerPort {
  const workerPublicBaseUrl = deps.workerPublicBaseUrl?.trim() ?? '';
  const queueName = deps.queueName?.trim() || 'dream-cron-jobs';
  const now = deps.now ?? (() => Date.now());

  return {
    async enqueueContinuation(payload: ReportContinuationPayload): Promise<void> {
      if (!deps.relayClient || !workerPublicBaseUrl) {
        console.warn(
          `[ReportRollup] Continuation scheduler not ready; skipping ${payload.logicalDate} attempt=${payload.continuationAttempt}.`
        );
        return;
      }

      const delayMs = Math.max(1, payload.delaySeconds) * 1000;
      if (delayMs > MAX_TASK_RELAY_DELAY_MS) {
        console.warn(
          `[ReportRollup] Continuation delay exceeds max 7d window; skipping ${payload.logicalDate} attempt=${payload.continuationAttempt}.`
        );
        return;
      }

      const scheduleAt = new Date(now() + delayMs);
      const baseUrl = workerPublicBaseUrl.replace(/\/+$/, '');
      const url = `${baseUrl}/internal/jobs/${REPORT_ROLLUP_JOB_KEY}`;

      await deps.relayClient.createTask({
        parent: deps.relayClient.queuePath(queueName),
        task: {
          idempotencyKey: payload.idempotencyKey,
          scheduleTime: scheduleAt.toISOString(),
          httpRequest: {
            url,
            httpMethod: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: {
              job: REPORT_ROLLUP_JOB_KEY,
              logicalDate: payload.logicalDate,
              continuationAttempt: payload.continuationAttempt,
              continuationIndex: payload.continuationAttempt,
              reason: payload.reason,
            },
          },
        },
      });
    },
  };
}

/**
 * Instantiates the default rollup port backed by `ReportOrchestrator`, services, and mappers.
 */
export function createReportRollupPort(
  deps: ReportRollupRuntimeDeps = {}
): ReportRollupJobPort {
  const sourceMapper = deps.sourceMapper ?? new ReportSourceMapper(deps.db);
  const periodMapper = deps.periodMapper ?? new ReportPeriodMapper(deps.db);
  const factMapper = deps.factMapper ?? new ReportMetricFactMapper(deps.db);
  const jobStepMapper = deps.jobStepMapper ?? new ReportJobStepMapper(deps.db);
  const snapshotService =
    deps.snapshotService ??
    new ReportSnapshotService(
      sourceMapper,
      periodMapper,
      factMapper,
      createSqlAvailabilityPort(sourceMapper),
      deps.db
    );
  const rollupService =
    deps.rollupService ??
    new ReportRollupService(sourceMapper, periodMapper, factMapper, deps.db);
  const systemConfigService = deps.systemConfigService ?? new SystemConfigService();

  const orchestrator = new ReportOrchestrator(
    sourceMapper,
    periodMapper,
    factMapper,
    jobStepMapper,
    rollupService,
    snapshotService,
    deps.continuationScheduler
  );

  const windowDays =
    deps.tuning?.windowDays ??
    parsePositiveIntEnv('REPORT_RECOMPUTE_WINDOW_DAYS', DEFAULT_REPORT_RECOMPUTE_WINDOW_DAYS);
  const maxSettlementDays =
    deps.tuning?.maxSettlementDays ??
    parsePositiveIntEnv('REPORT_SETTLEMENT_WINDOW_DAYS', DEFAULT_REPORT_SETTLEMENT_WINDOW_DAYS);
  const softBudgetMs =
    deps.tuning?.softBudgetMs ??
    parsePositiveIntEnv('REPORT_SOFT_BUDGET_MS', DEFAULT_REPORT_SOFT_BUDGET_MS);
  const maxContinuations =
    deps.tuning?.maxContinuations ??
    parseNonNegativeIntEnv('REPORT_MAX_CONTINUATIONS', DEFAULT_REPORT_MAX_CONTINUATIONS);

  return {
    async run(input: ReportRollupRunRequest): Promise<ReportOrchestratorResult> {
      const ready = await sourceMapper.checkTablesReady();
      if (!ready) {
        console.warn(
          `[ReportRollup] Report tables are not ready (migration_v020 not applied); skipping ${input.logicalDate}.`
        );
        return {
          status: 'NOT_READY',
          runId: null,
          stepsDone: 0,
          rowsWritten: 0,
          durationMs: 0,
          periodsPublished: [],
        };
      }

      const anchorMonday = await systemConfigService.getGlobalCycleAnchorMonday();
      const capacityEnabledFrom = await resolveCapacityEnabledFrom(systemConfigService);

      let effectiveLogicalDate = input.logicalDate;
      let effectiveWindowDays = windowDays;
      if (input.backfillStartDate && input.backfillEndDate) {
        const spanDays = diffIsoDatesInDays(input.backfillStartDate, input.backfillEndDate);
        if (spanDays >= 0) {
          effectiveLogicalDate = addDaysToIsoDate(input.backfillEndDate, 1);
          effectiveWindowDays = spanDays + 1;
          const backfillPeriods = ReportPeriodResolver.buildRecomputeSet(
            effectiveLogicalDate,
            anchorMonday,
            { windowDays: effectiveWindowDays }
          );
          console.info(
            `[ReportRollup] Backfill requested ${input.backfillStartDate}..${input.backfillEndDate} -> ${backfillPeriods.length} period(s) via logicalDate=${effectiveLogicalDate}, windowDays=${effectiveWindowDays}.`
          );
        } else {
          console.warn(
            `[ReportRollup] Ignoring invalid backfill range ${input.backfillStartDate}..${input.backfillEndDate} (start > end).`
          );
        }
      }

      return orchestrator.run({
        jobKey: REPORT_ROLLUP_JOB_KEY,
        logicalDate: effectiveLogicalDate,
        anchorMonday,
        continuationAttempt: input.continuationAttempt,
        windowDays: effectiveWindowDays,
        maxSettlementDays,
        softBudgetMs,
        maxContinuations,
        capacityEnabledFrom,
        now: deps.now,
        onWarning: (message, context) => {
          console.warn(`[ReportRollup] ${message}`, context ?? {});
        },
      });
    },
  };
}

/**
 * Creates the daily 04:00 Asia/Shanghai Operations Report rollup handler.
 */
export function createReportRollupHandler(
  port?: ReportRollupJobPort | null,
  now: () => number = () => Date.now()
): (ctx?: JobExecutionContext) => Promise<ReportOrchestratorResult | undefined> {
  return async (ctx?: JobExecutionContext) => {
    if (!port) {
      console.warn(
        '[ReportRollup] reportRollupPort is not initialized; skipping 04:00 rollup.'
      );
      return undefined;
    }

    const request = resolveReportRollupPayload(ctx, now());
    return port.run(request);
  };
}
