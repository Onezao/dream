/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type {
  CourseOrderItemRecord,
  CourseOrderItemRow,
} from '../modules/orders/orders.types.js';

export interface CreateCourseOrderItemDbInput {
  id?: string;
  lineNo: number;
  priceTierId: string;
  priceTierPoints: number;
  lessonCount: number;
  allocatedPoints: number;
}

export function mapRowToCourseOrderItemRecord(row: CourseOrderItemRow): CourseOrderItemRecord {
  return {
    id: row.id,
    orderId: row.order_id,
    lineNo: Number(row.line_no),
    priceTierId: row.price_tier_id,
    priceTierPoints: Number(row.price_tier_points),
    lessonCount: Number(row.lesson_count),
    allocatedPoints: Number(row.allocated_points),
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

/**
 * Single-table mapper for `dream.course_order_items`.
 */
export class CourseOrderItemMapper extends BaseMapper<CourseOrderItemRow> {
  protected readonly tableName = 'course_order_items';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async bulkInsert(
    orderId: string,
    items: CreateCourseOrderItemDbInput[],
    client: PoolClient
  ): Promise<CourseOrderItemRecord[]> {
    if (items.length === 0) {
      return [];
    }

    const valuesClauses: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    for (const item of items) {
      const id = item.id || generateShortUuid();
      valuesClauses.push(
        `($${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, NOW())`
      );
      params.push(
        id,
        orderId,
        item.lineNo,
        item.priceTierId,
        item.priceTierPoints,
        item.lessonCount,
        item.allocatedPoints
      );
    }

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        order_id,
        line_no,
        price_tier_id,
        price_tier_points,
        lesson_count,
        allocated_points,
        created_at
      ) VALUES ${valuesClauses.join(', ')}
      RETURNING *;
    `;

    const rows = await this.executeQuery<CourseOrderItemRow>(sql, params, client);
    return rows.map(mapRowToCourseOrderItemRecord);
  }

  async listByOrderId(orderId: string, client?: PoolClient): Promise<CourseOrderItemRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE order_id = $1
      ORDER BY line_no ASC;
    `;
    const rows = await this.executeQuery<CourseOrderItemRow>(sql, [orderId], client);
    return rows.map(mapRowToCourseOrderItemRecord);
  }

  async deleteByOrderId(orderId: string, client: PoolClient): Promise<void> {
    const sql = `
      DELETE FROM ${this.fullTableName}
      WHERE order_id = $1;
    `;
    await this.executeQuery(sql, [orderId], client);
  }

  /**
   * Checks whether a price tier is referenced by any order item whose parent order is not CANCELLED.
   */
  async existsByPriceTierInNonCancelledOrder(
    tierId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} coi
      JOIN dream.course_orders co ON co.id = coi.order_id
      WHERE coi.price_tier_id = $1
        AND co.status <> 'CANCELLED'
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<QueryResultRow>(sql, [tierId], client);
    return Boolean(row);
  }
}
