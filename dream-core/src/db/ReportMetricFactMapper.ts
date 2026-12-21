/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type {
  ReportDomain,
  ReportMetricFactRecord,
  ReportPeriodType,
  ReportScopeType,
} from '../modules/reports/reports.types.js';

export interface ReportMetricFactRow extends QueryResultRow {
  id: string;
  period_type: ReportPeriodType;
  period_key: string;
  run_id: string;
  domain: ReportDomain;
  scope_type: ReportScopeType;
  scope_id: string;
  metric_key: string;
  value_num: string | number | null;
  value_json: unknown;
  as_of_at: Date | string;
  created_at: Date | string;
}

export interface ReportMetricFactWriteItem {
  id?: string;
  scopeType: ReportScopeType;
  scopeId?: string;
  metricKey: string;
  valueNum?: number | null;
  valueJson?: unknown;
  asOfAt: Date;
}

export interface ReplaceDomainFactsInput {
  periodType: ReportPeriodType;
  periodKey: string;
  runId: string;
  domain: ReportDomain;
  facts: ReportMetricFactWriteItem[];
}

export interface FindPublishedFactsOptions {
  domain?: ReportDomain;
  scopeType?: ReportScopeType;
  scopeId?: string;
  scopeIds?: string[];
}

const BATCH_INSERT_CHUNK_SIZE = 200;

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function mapRowToFactRecord(row: ReportMetricFactRow): ReportMetricFactRecord {
  return {
    id: row.id,
    periodType: row.period_type,
    periodKey: row.period_key,
    runId: row.run_id,
    domain: row.domain,
    scopeType: row.scope_type,
    scopeId: row.scope_id,
    metricKey: row.metric_key,
    valueNum: row.value_num === null || row.value_num === undefined ? null : Number(row.value_num),
    valueJson: row.value_json ?? null,
    asOfAt: toDate(row.as_of_at),
    createdAt: toDate(row.created_at),
  };
}

/**
 * Single-table mapper for versioned report metric facts (`dream.report_metric_facts`).
 */
export class ReportMetricFactMapper extends BaseMapper<ReportMetricFactRow> {
  protected readonly tableName = 'report_metric_facts';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Replaces all facts for a `(period_type, period_key, run_id, domain)` slice inside the caller's transaction.
   */
  async replaceDomainFacts(
    input: ReplaceDomainFactsInput,
    client: PoolClient
  ): Promise<number> {
    const deleteSql = `
      DELETE FROM ${this.fullTableName}
      WHERE period_type = $1
        AND period_key = $2
        AND run_id = $3
        AND domain = $4;
    `;
    await this.executeQuery(
      deleteSql,
      [input.periodType, input.periodKey, input.runId, input.domain],
      client
    );

    if (input.facts.length === 0) {
      return 0;
    }

    let inserted = 0;
    for (let offset = 0; offset < input.facts.length; offset += BATCH_INSERT_CHUNK_SIZE) {
      const chunk = input.facts.slice(offset, offset + BATCH_INSERT_CHUNK_SIZE);
      const valueTuples: string[] = [];
      const params: unknown[] = [];

      chunk.forEach((item, index) => {
        const b = index * 11;
        valueTuples.push(
          `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7}, $${b + 8}, $${b + 9}::bigint, $${b + 10}::jsonb, $${b + 11}::timestamptz)`
        );
        params.push(
          item.id || generateShortUuid(),
          input.periodType,
          input.periodKey,
          input.runId,
          input.domain,
          item.scopeType,
          item.scopeId ?? '',
          item.metricKey,
          item.valueNum === undefined || item.valueNum === null ? null : Math.trunc(item.valueNum),
          item.valueJson === undefined || item.valueJson === null
            ? null
            : JSON.stringify(item.valueJson),
          item.asOfAt.toISOString()
        );
      });

      const insertSql = `
        INSERT INTO ${this.fullTableName} (
          id,
          period_type,
          period_key,
          run_id,
          domain,
          scope_type,
          scope_id,
          metric_key,
          value_num,
          value_json,
          as_of_at
        ) VALUES ${valueTuples.join(', ')};
      `;
      await this.executeQuery(insertSql, params, client);
      inserted += chunk.length;
    }

    return inserted;
  }

  /**
   * Reads facts for a specific published run of a period, leveraging the unique-index prefix.
   */
  async findPublishedFactsByPeriod(
    periodType: ReportPeriodType,
    periodKey: string,
    runId: string,
    options: FindPublishedFactsOptions = {},
    client?: PoolClient
  ): Promise<ReportMetricFactRecord[]> {
    const conditions: string[] = ['period_type = $1', 'period_key = $2', 'run_id = $3'];
    const params: unknown[] = [periodType, periodKey, runId];

    if (options.domain) {
      params.push(options.domain);
      conditions.push(`domain = $${params.length}`);
    }
    if (options.scopeType) {
      params.push(options.scopeType);
      conditions.push(`scope_type = $${params.length}`);
    }
    if (options.scopeId !== undefined) {
      params.push(options.scopeId);
      conditions.push(`scope_id = $${params.length}`);
    } else if (options.scopeIds && options.scopeIds.length > 0) {
      params.push(options.scopeIds);
      conditions.push(`scope_id = ANY($${params.length}::varchar[])`);
    }

    const sql = `
      SELECT id, period_type, period_key, run_id, domain, scope_type, scope_id,
             metric_key, value_num, value_json, as_of_at, created_at
      FROM ${this.fullTableName}
      WHERE ${conditions.join(' AND ')}
      ORDER BY domain ASC, scope_type ASC, scope_id ASC, metric_key ASC;
    `;
    const rows = await this.executeQuery<ReportMetricFactRow>(sql, params, client);
    return rows.map(mapRowToFactRecord);
  }

  /**
   * Removes older run versions for a period after a newer run has been published.
   */
  async deleteUnpublishedByRun(
    periodType: ReportPeriodType,
    periodKey: string,
    keepRunId: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      DELETE FROM ${this.fullTableName}
      WHERE period_type = $1
        AND period_key = $2
        AND run_id <> $3
      RETURNING id;
    `;
    const rows = await this.executeQuery<{ id: string }>(
      sql,
      [periodType, periodKey, keepRunId],
      client
    );
    return rows.length;
  }

  /**
   * Cleans up orphaned fact rows from aborted runs older than the given cutoff timestamp.
   */
  async deleteOrphanFactsOlderThan(cutoffAt: Date, client?: PoolClient): Promise<number> {
    const sql = `
      DELETE FROM ${this.fullTableName} f
      WHERE f.created_at < $1::timestamptz
        AND NOT EXISTS (
          SELECT 1
          FROM dream.report_periods p
          WHERE p.period_type = f.period_type
            AND p.period_key = f.period_key
            AND p.published_run_id = f.run_id
        )
      RETURNING f.id;
    `;
    const rows = await this.executeQuery<{ id: string }>(
      sql,
      [cutoffAt.toISOString()],
      client
    );
    return rows.length;
  }
}
