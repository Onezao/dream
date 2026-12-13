/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type {
  CreditDeductionOrderSliceDetailRecord,
  CreditDeductionOrderSliceRecord,
  CreditDeductionOrderSliceRow,
} from '../modules/orders/orders.types.js';

export interface CreateDeductionOrderSliceDbInput {
  id?: string;
  orderId: string;
  holderAccountId: string;
  lessonCount: number;
  points: number;
}

export function mapRowToDeductionSliceRecord(
  row: CreditDeductionOrderSliceRow
): CreditDeductionOrderSliceRecord {
  return {
    id: row.id,
    deductionId: row.deduction_id,
    orderId: row.order_id,
    holderAccountId: row.holder_account_id,
    lessonCount: Number(row.lesson_count),
    points: Number(row.points),
  };
}

/**
 * Single-table mapper for `dream.credit_deduction_order_slices`.
 */
export class CreditDeductionOrderSliceMapper extends BaseMapper<CreditDeductionOrderSliceRow> {
  protected readonly tableName = 'credit_deduction_order_slices';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async bulkInsert(
    deductionId: string,
    slices: CreateDeductionOrderSliceDbInput[],
    client: PoolClient
  ): Promise<CreditDeductionOrderSliceRecord[]> {
    if (slices.length === 0) {
      return [];
    }

    const valuesClauses: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    for (const slice of slices) {
      const id = slice.id || generateShortUuid();
      valuesClauses.push(
        `($${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++})`
      );
      params.push(
        id,
        deductionId,
        slice.orderId,
        slice.holderAccountId,
        slice.lessonCount,
        slice.points
      );
    }

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        deduction_id,
        order_id,
        holder_account_id,
        lesson_count,
        points
      ) VALUES ${valuesClauses.join(', ')}
      RETURNING *;
    `;

    const rows = await this.executeQuery<CreditDeductionOrderSliceRow>(sql, params, client);
    return rows.map(mapRowToDeductionSliceRecord);
  }

  async listByDeductionId(
    deductionId: string,
    client?: PoolClient
  ): Promise<CreditDeductionOrderSliceRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE deduction_id = $1
      ORDER BY id ASC;
    `;
    const rows = await this.executeQuery<CreditDeductionOrderSliceRow>(sql, [deductionId], client);
    return rows.map(mapRowToDeductionSliceRecord);
  }

  async listByOrderId(
    orderId: string,
    client?: PoolClient
  ): Promise<CreditDeductionOrderSliceRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE order_id = $1
      ORDER BY id ASC;
    `;
    const rows = await this.executeQuery<CreditDeductionOrderSliceRow>(sql, [orderId], client);
    return rows.map(mapRowToDeductionSliceRecord);
  }

  /**
   * Lists deduction slices for an order enriched with the parent deduction's creation time,
   * operator display name, and finance remark for the order-detail read path.
   */
  async listDetailedByOrderId(
    orderId: string,
    client?: PoolClient
  ): Promise<CreditDeductionOrderSliceDetailRecord[]> {
    const sql = `
      SELECT
        cdo.id,
        cdo.deduction_id,
        cdo.order_id,
        cdo.holder_account_id,
        cdo.lesson_count,
        cdo.points,
        cd.created_at AS deduction_created_at,
        COALESCE(mp.display_name, aa.display_name, cd.operator_account_id) AS operator_name,
        cd.finance_remark
      FROM ${this.fullTableName} cdo
      JOIN dream.credit_deductions cd
        ON cd.id = cdo.deduction_id
      LEFT JOIN dream.monitor_profiles mp
        ON mp.account_id = cd.operator_account_id
       AND mp.deleted_at IS NULL
      LEFT JOIN dream.admin_accounts aa
        ON aa.account_id = cd.operator_account_id
       AND aa.deleted_at IS NULL
      WHERE cdo.order_id = $1
      ORDER BY cd.created_at DESC, cdo.id ASC;
    `;
    const rows = await this.executeQuery<CreditDeductionOrderSliceRow & {
      deduction_created_at: Date | string;
      operator_name: string;
      finance_remark: string;
    }>(sql, [orderId], client);
    return rows.map((row) => ({
      ...mapRowToDeductionSliceRecord(row),
      createdAt:
        row.deduction_created_at instanceof Date
          ? row.deduction_created_at
          : new Date(row.deduction_created_at),
      operatorName: row.operator_name,
      financeRemark: row.finance_remark ?? '',
    }));
  }
}
