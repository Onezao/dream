/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type {
  ReportJobStepRecord,
  ReportJobStepStatus,
} from '../modules/reports/reports.types.js';

export interface ReportJobStepRow extends QueryResultRow {
  id: string;
  job_key: string;
  logical_date: Date | string;
  run_id: string;
  run_started_at: Date | string;
  step_key: string;
  step_order: number;
  status: ReportJobStepStatus;
  attempt: number;
  lease_until: Date | string | null;
  started_at: Date | string | null;
  finished_at: Date | string | null;
  rows_written: number | null;
  error_code: string | null;
  error_message: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface RegisterJobStepInput {
  id?: string;
  jobKey: string;
  logicalDate: string;
  runId: string;
  runStartedAt: Date;
  stepKey: string;
  stepOrder: number;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function toIsoDate(value: Date | string): string {
  if (typeof value === 'string') {
    return value.slice(0, 10);
  }
  return value.toISOString().slice(0, 10);
}

function mapRowToStepRecord(row: ReportJobStepRow): ReportJobStepRecord {
  return {
    id: row.id,
    jobKey: row.job_key,
    logicalDate: toIsoDate(row.logical_date),
    runId: row.run_id,
    runStartedAt: toDate(row.run_started_at),
    stepKey: row.step_key,
    stepOrder: Number(row.step_order),
    status: row.status,
    attempt: Number(row.attempt),
    leaseUntil: row.lease_until ? toDate(row.lease_until) : null,
    startedAt: row.started_at ? toDate(row.started_at) : null,
    finishedAt: row.finished_at ? toDate(row.finished_at) : null,
    rowsWritten: row.rows_written === null || row.rows_written === undefined ? null : Number(row.rows_written),
    errorCode: row.error_code ?? null,
    errorMessage: row.error_message ?? null,
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
  };
}

/**
 * Single-table mapper for resumable report job step ledgers (`dream.report_job_steps`).
 */
export class ReportJobStepMapper extends BaseMapper<ReportJobStepRow> {
  protected readonly tableName = 'report_job_steps';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Idempotently registers all steps for a `(job_key, logical_date)` run.
   * Existing step rows are preserved untouched so resumed runs keep their original `run_id`.
   */
  async registerStepsIdempotent(
    steps: RegisterJobStepInput[],
    client?: PoolClient
  ): Promise<number> {
    if (steps.length === 0) {
      return 0;
    }

    const valueTuples: string[] = [];
    const params: unknown[] = [];

    steps.forEach((step, index) => {
      const b = index * 7;
      valueTuples.push(
        `($${b + 1}, $${b + 2}, $${b + 3}::date, $${b + 4}, $${b + 5}::timestamptz, $${b + 6}, $${b + 7}, 'PENDING', 0, NOW(), NOW())`
      );
      params.push(
        step.id || generateShortUuid(),
        step.jobKey,
        step.logicalDate,
        step.runId,
        step.runStartedAt.toISOString(),
        step.stepKey,
        step.stepOrder
      );
    });

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        job_key,
        logical_date,
        run_id,
        run_started_at,
        step_key,
        step_order,
        status,
        attempt,
        created_at,
        updated_at
      ) VALUES ${valueTuples.join(', ')}
      ON CONFLICT (job_key, logical_date, step_key) DO NOTHING
      RETURNING id;
    `;
    const rows = await this.executeQuery<{ id: string }>(sql, params, client);
    return rows.length;
  }

  /**
   * Attempts to acquire an execution lease across all steps of `(job_key, logical_date)` via CAS.
   */
  async acquireLease(
    jobKey: string,
    logicalDate: string,
    leaseDurationSeconds: number,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET lease_until = NOW() + ($3 * INTERVAL '1 second'),
          updated_at = NOW()
      WHERE job_key = $1
        AND logical_date = $2::date
        AND (lease_until IS NULL OR lease_until < NOW())
      RETURNING id;
    `;
    const rows = await this.executeQuery<{ id: string }>(
      sql,
      [jobKey, logicalDate, Math.max(30, Math.trunc(leaseDurationSeconds))],
      client
    );
    return rows.length > 0;
  }

  /**
   * Extends the lease on all steps of `(job_key, logical_date)` after completing a step.
   */
  async renewLease(
    jobKey: string,
    logicalDate: string,
    leaseDurationSeconds: number,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET lease_until = NOW() + ($3 * INTERVAL '1 second'),
          updated_at = NOW()
      WHERE job_key = $1
        AND logical_date = $2::date
      RETURNING id;
    `;
    const rows = await this.executeQuery<{ id: string }>(
      sql,
      [jobKey, logicalDate, Math.max(30, Math.trunc(leaseDurationSeconds))],
      client
    );
    return rows.length;
  }

  /**
   * Transitions a step to RUNNING and increments its attempt counter.
   */
  async markStepRunning(stepId: string, client?: PoolClient): Promise<ReportJobStepRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'RUNNING',
          attempt = attempt + 1,
          started_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<ReportJobStepRow>(sql, [stepId], client);
    return row ? mapRowToStepRecord(row) : null;
  }

  /**
   * Marks a step as DONE with the number of fact rows written.
   */
  async markStepDone(
    stepId: string,
    rowsWritten: number,
    client?: PoolClient
  ): Promise<ReportJobStepRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'DONE',
          rows_written = $2,
          error_code = NULL,
          error_message = NULL,
          finished_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<ReportJobStepRow>(
      sql,
      [stepId, Math.trunc(rowsWritten)],
      client
    );
    return row ? mapRowToStepRecord(row) : null;
  }

  /**
   * Marks a step as FAILED and records a truncated error code and message.
   */
  async markStepFailed(
    stepId: string,
    errorCode: string,
    errorMessage: string,
    client?: PoolClient
  ): Promise<ReportJobStepRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'FAILED',
          error_code = $2,
          error_message = $3,
          finished_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<ReportJobStepRow>(
      sql,
      [stepId, errorCode.slice(0, 64), errorMessage.slice(0, 300)],
      client
    );
    return row ? mapRowToStepRecord(row) : null;
  }

  /**
   * Marks a step as DEFERRED (e.g. waiting for upstream daily lesson close).
   */
  async markStepDeferred(
    stepId: string,
    errorCode: string,
    errorMessage: string,
    client?: PoolClient
  ): Promise<ReportJobStepRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'DEFERRED',
          error_code = $2,
          error_message = $3,
          finished_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<ReportJobStepRow>(
      sql,
      [stepId, errorCode.slice(0, 64), errorMessage.slice(0, 300)],
      client
    );
    return row ? mapRowToStepRecord(row) : null;
  }

  /**
   * Marks unfinished steps from older logical dates as SKIPPED when a newer run exists.
   */
  async skipSupersededRuns(
    jobKey: string,
    currentLogicalDate: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'SKIPPED',
          finished_at = NOW(),
          updated_at = NOW()
      WHERE job_key = $1
        AND logical_date < $2::date
        AND status IN ('PENDING', 'RUNNING', 'DEFERRED', 'FAILED')
      RETURNING id;
    `;
    const rows = await this.executeQuery<{ id: string }>(
      sql,
      [jobKey, currentLogicalDate],
      client
    );
    return rows.length;
  }

  /**
   * Lists all steps belonging to a specific `run_id` in execution order.
   */
  async listStepsByRun(runId: string, client?: PoolClient): Promise<ReportJobStepRecord[]> {
    const sql = `
      SELECT id, job_key, logical_date, run_id, run_started_at, step_key, step_order,
             status, attempt, lease_until, started_at, finished_at, rows_written,
             error_code, error_message, created_at, updated_at
      FROM ${this.fullTableName}
      WHERE run_id = $1
      ORDER BY step_order ASC;
    `;
    const rows = await this.executeQuery<ReportJobStepRow>(sql, [runId], client);
    return rows.map(mapRowToStepRecord);
  }

  /**
   * Returns the latest run metadata and steps for `(job_key, logical_date)`.
   */
  async findLatestRunForJobDate(
    jobKey: string,
    logicalDate: string,
    client?: PoolClient
  ): Promise<{ runId: string; runStartedAt: Date; steps: ReportJobStepRecord[] } | null> {
    const sql = `
      SELECT id, job_key, logical_date, run_id, run_started_at, step_key, step_order,
             status, attempt, lease_until, started_at, finished_at, rows_written,
             error_code, error_message, created_at, updated_at
      FROM ${this.fullTableName}
      WHERE job_key = $1 AND logical_date = $2::date
      ORDER BY step_order ASC;
    `;
    const rows = await this.executeQuery<ReportJobStepRow>(sql, [jobKey, logicalDate], client);
    if (rows.length === 0) {
      return null;
    }
    const steps = rows.map(mapRowToStepRecord);
    return {
      runId: steps[0].runId,
      runStartedAt: steps[0].runStartedAt,
      steps,
    };
  }
}
