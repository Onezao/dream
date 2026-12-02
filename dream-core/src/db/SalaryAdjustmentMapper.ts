/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type {
  AdjustmentCategory,
  SalaryAdjustmentRecord,
  SalaryAdjustmentRow,
} from '../modules/settlement/settlement.types.js';

export interface CreateSalaryAdjustmentDbInput {
  id?: string;
  salaryReportId: string;
  adjustmentCategory: AdjustmentCategory;
  deltaCount: number;
  reason: string;
  approvalRef?: string | null;
  createdBy: string;
}

export interface SalaryAdjustmentSummary {
  adj1v1: number;
  adjGroup: number;
  netCount: number;
}

export function mapRowToSalaryAdjustmentRecord(
  row: SalaryAdjustmentRow
): SalaryAdjustmentRecord {
  return {
    id: row.id,
    salaryReportId: row.salary_report_id,
    adjustmentCategory: row.adjustment_category as AdjustmentCategory,
    deltaCount: Number(row.delta_count),
    reason: row.reason,
    approvalRef: row.approval_ref ?? null,
    createdBy: row.created_by,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

/**
 * Single-table append-only mapper for `dream.salary_adjustments`.
 */
export class SalaryAdjustmentMapper extends BaseMapper<SalaryAdjustmentRow> {
  protected readonly tableName = 'salary_adjustments';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async create(
    input: CreateSalaryAdjustmentDbInput,
    client: PoolClient
  ): Promise<SalaryAdjustmentRecord> {
    const id = input.id || generateShortUuid();
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        salary_report_id,
        adjustment_category,
        delta_count,
        reason,
        approval_ref,
        created_by,
        created_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, NOW()
      )
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<SalaryAdjustmentRow>(
      sql,
      [
        id,
        input.salaryReportId,
        input.adjustmentCategory,
        input.deltaCount,
        input.reason,
        input.approvalRef ?? null,
        input.createdBy,
      ],
      client
    );
    if (!row) {
      throw new Error('Failed to create salary adjustment: no row returned');
    }
    return mapRowToSalaryAdjustmentRecord(row);
  }

  async listByReportId(
    salaryReportId: string,
    client?: PoolClient
  ): Promise<SalaryAdjustmentRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE salary_report_id = $1
      ORDER BY created_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<SalaryAdjustmentRow>(sql, [salaryReportId], client);
    return rows.map(mapRowToSalaryAdjustmentRecord);
  }

  async sumByReportId(
    salaryReportId: string,
    client?: PoolClient
  ): Promise<SalaryAdjustmentSummary> {
    const sql = `
      SELECT
        COALESCE(SUM(CASE WHEN adjustment_category = '1V1' THEN delta_count ELSE 0 END), 0)::int AS adj_1v1,
        COALESCE(SUM(CASE WHEN adjustment_category = 'GROUP' THEN delta_count ELSE 0 END), 0)::int AS adj_group,
        COALESCE(SUM(delta_count), 0)::int AS net_count
      FROM ${this.fullTableName}
      WHERE salary_report_id = $1;
    `;
    const row = await this.executeQuerySingle<
      QueryResultRow & {
        adj_1v1: number | string;
        adj_group: number | string;
        net_count: number | string;
      }
    >(sql, [salaryReportId], client);

    if (!row) {
      return { adj1v1: 0, adjGroup: 0, netCount: 0 };
    }
    return {
      adj1v1: Number(row.adj_1v1),
      adjGroup: Number(row.adj_group),
      netCount: Number(row.net_count),
    };
  }
}
