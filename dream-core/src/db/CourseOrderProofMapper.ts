/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type {
  CourseOrderProofRecord,
  CourseOrderProofRow,
  ProofUploaderRole,
} from '../modules/orders/orders.types.js';

export interface CreateCourseOrderProofDbInput {
  id?: string;
  objectKey: string;
  uploadedBy: string;
  uploaderRole: ProofUploaderRole;
}

export function mapRowToCourseOrderProofRecord(row: CourseOrderProofRow): CourseOrderProofRecord {
  return {
    id: row.id,
    orderId: row.order_id,
    objectKey: row.object_key,
    uploadedBy: row.uploaded_by,
    uploaderRole: row.uploader_role as ProofUploaderRole,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

/**
 * Single-table mapper for `dream.course_order_proofs`.
 */
export class CourseOrderProofMapper extends BaseMapper<CourseOrderProofRow> {
  protected readonly tableName = 'course_order_proofs';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async bulkInsert(
    orderId: string,
    proofs: CreateCourseOrderProofDbInput[],
    client: PoolClient
  ): Promise<CourseOrderProofRecord[]> {
    if (proofs.length === 0) {
      return [];
    }

    const valuesClauses: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    for (const proof of proofs) {
      const id = proof.id || generateShortUuid();
      valuesClauses.push(
        `($${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, NOW())`
      );
      params.push(id, orderId, proof.objectKey, proof.uploadedBy, proof.uploaderRole);
    }

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        order_id,
        object_key,
        uploaded_by,
        uploader_role,
        created_at
      ) VALUES ${valuesClauses.join(', ')}
      RETURNING *;
    `;

    const rows = await this.executeQuery<CourseOrderProofRow>(sql, params, client);
    return rows.map(mapRowToCourseOrderProofRecord);
  }

  async listByOrderId(orderId: string, client?: PoolClient): Promise<CourseOrderProofRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE order_id = $1
      ORDER BY created_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<CourseOrderProofRow>(sql, [orderId], client);
    return rows.map(mapRowToCourseOrderProofRecord);
  }

  async countByOrderId(orderId: string, client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE order_id = $1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [orderId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Deletes a single proof by order and object key, returning whether a row was removed.
   */
  async deleteByOrderIdAndKey(
    orderId: string,
    objectKey: string,
    client: PoolClient
  ): Promise<boolean> {
    const sql = `
      DELETE FROM ${this.fullTableName}
      WHERE order_id = $1
        AND object_key = $2
      RETURNING id;
    `;
    const rows = await this.executeQuery<QueryResultRow>(sql, [orderId, objectKey], client);
    return rows.length > 0;
  }
}
