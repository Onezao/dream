/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type {
  ReportPeriodRecord,
  ReportPeriodStatus,
  ReportPeriodType,
} from '../modules/reports/reports.types.js';

export interface ReportPeriodRow extends QueryResultRow {
  id: string;
  period_type: ReportPeriodType;
  period_key: string;
  period_start: Date | string;
  period_end: Date | string;
  status: ReportPeriodStatus;
  published_run_id: string | null;
  published_run_started_at: Date | string | null;
  dict_version: number;
  as_of_occurrence_at: Date | string | null;
  as_of_settlement_at: Date | string | null;
  as_of_snapshot_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface UpsertPendingPeriodInput {
  id?: string;
  periodType: ReportPeriodType;
  periodKey: string;
  periodStart: string;
  periodEnd: string;
  dictVersion: number;
}

export interface PublishRunMonotonicInput {
  periodType: ReportPeriodType;
  periodKey: string;
  runId: string;
  runStartedAt: Date;
  dictVersion: number;
  asOfOccurrenceAt?: Date | null;
  asOfSettlementAt?: Date | null;
  asOfSnapshotAt?: Date | null;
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

function mapRowToReportPeriodRecord(row: ReportPeriodRow): ReportPeriodRecord {
  return {
    id: row.id,
    periodType: row.period_type,
    periodKey: row.period_key,
    periodStart: toIsoDate(row.period_start),
    periodEnd: toIsoDate(row.period_end),
    status: row.status,
    publishedRunId: row.published_run_id ?? null,
    publishedRunStartedAt: row.published_run_started_at
      ? toDate(row.published_run_started_at)
      : null,
    dictVersion: Number(row.dict_version),
    asOfOccurrenceAt: row.as_of_occurrence_at ? toDate(row.as_of_occurrence_at) : null,
    asOfSettlementAt: row.as_of_settlement_at ? toDate(row.as_of_settlement_at) : null,
    asOfSnapshotAt: row.as_of_snapshot_at ? toDate(row.as_of_snapshot_at) : null,
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
  };
}

/**
 * Single-table mapper for report period publication gates (`dream.report_periods`).
 */
export class ReportPeriodMapper extends BaseMapper<ReportPeriodRow> {
  protected readonly tableName = 'report_periods';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Inserts a period row as PENDING if absent; preserves existing status if already registered.
   */
  async upsertPending(
    input: UpsertPendingPeriodInput,
    client?: PoolClient
  ): Promise<ReportPeriodRecord> {
    const id = input.id || generateShortUuid();
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        period_type,
        period_key,
        period_start,
        period_end,
        status,
        dict_version,
        created_at,
        updated_at
      ) VALUES ($1, $2, $3, $4::date, $5::date, 'PENDING', $6, NOW(), NOW())
      ON CONFLICT (period_type, period_key) DO UPDATE SET
        updated_at = NOW()
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<ReportPeriodRow>(
      sql,
      [id, input.periodType, input.periodKey, input.periodStart, input.periodEnd, input.dictVersion],
      client
    );
    if (!row) {
      throw new Error(
        `Failed to upsert pending report period ${input.periodType}:${input.periodKey}`
      );
    }
    return mapRowToReportPeriodRecord(row);
  }

  /**
   * Lists report periods of the given type ordered by period_start descending.
   */
  async listByType(
    periodType: ReportPeriodType,
    limit: number = 30,
    client?: PoolClient
  ): Promise<ReportPeriodRecord[]> {
    const sql = `
      SELECT id, period_type, period_key, period_start, period_end, status,
             published_run_id, published_run_started_at, dict_version,
             as_of_occurrence_at, as_of_settlement_at, as_of_snapshot_at,
             created_at, updated_at
      FROM ${this.fullTableName}
      WHERE period_type = $1
      ORDER BY period_start DESC
      LIMIT $2;
    `;
    const rows = await this.executeQuery<ReportPeriodRow>(sql, [periodType, limit], client);
    return rows.map(mapRowToReportPeriodRecord);
  }

  /**
   * Finds a single report period by its composite natural key.
   */
  async findByKey(
    periodType: ReportPeriodType,
    periodKey: string,
    client?: PoolClient
  ): Promise<ReportPeriodRecord | null> {
    const sql = `
      SELECT id, period_type, period_key, period_start, period_end, status,
             published_run_id, published_run_started_at, dict_version,
             as_of_occurrence_at, as_of_settlement_at, as_of_snapshot_at,
             created_at, updated_at
      FROM ${this.fullTableName}
      WHERE period_type = $1 AND period_key = $2
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<ReportPeriodRow>(
      sql,
      [periodType, periodKey],
      client
    );
    return row ? mapRowToReportPeriodRecord(row) : null;
  }

  /**
   * Atomically switches the published run pointer with a monotonic guard so stale runs
   * cannot overwrite newer published versions.
   */
  async publishRunMonotonic(
    input: PublishRunMonotonicInput,
    client?: PoolClient
  ): Promise<ReportPeriodRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'PUBLISHED',
          published_run_id = $3,
          published_run_started_at = $4::timestamptz,
          dict_version = $5,
          as_of_occurrence_at = COALESCE($6::timestamptz, as_of_occurrence_at),
          as_of_settlement_at = COALESCE($7::timestamptz, as_of_settlement_at),
          as_of_snapshot_at = COALESCE($8::timestamptz, as_of_snapshot_at),
          updated_at = NOW()
      WHERE period_type = $1
        AND period_key = $2
        AND (published_run_started_at IS NULL OR published_run_started_at <= $4::timestamptz)
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<ReportPeriodRow>(
      sql,
      [
        input.periodType,
        input.periodKey,
        input.runId,
        input.runStartedAt.toISOString(),
        input.dictVersion,
        input.asOfOccurrenceAt ? input.asOfOccurrenceAt.toISOString() : null,
        input.asOfSettlementAt ? input.asOfSettlementAt.toISOString() : null,
        input.asOfSnapshotAt ? input.asOfSnapshotAt.toISOString() : null,
      ],
      client
    );
    return row ? mapRowToReportPeriodRecord(row) : null;
  }

  /**
   * Marks a PENDING period as FAILED. Published periods keep their last good version.
   */
  async markFailed(
    periodType: ReportPeriodType,
    periodKey: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'FAILED',
          updated_at = NOW()
      WHERE period_type = $1
        AND period_key = $2
        AND status <> 'PUBLISHED'
      RETURNING id;
    `;
    const rows = await this.executeQuery<{ id: string }>(sql, [periodType, periodKey], client);
    return rows.length > 0;
  }
}
