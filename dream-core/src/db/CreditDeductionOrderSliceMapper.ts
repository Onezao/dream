/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type {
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
}
