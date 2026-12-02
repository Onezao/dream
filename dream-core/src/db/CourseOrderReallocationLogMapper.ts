/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type {
  CourseOrderReallocationLogRecord,
  CourseOrderReallocationLogRow,
  ReallocationSliceDetail,
} from '../modules/orders/orders.types.js';

export interface CreateReallocationLogDbInput {
  id?: string;
  fromStudentProfileId: string;
  toStudentProfileId: string;
  primaryHolderAccountId: string | null;
  totalLessons: number;
  detailJson: ReallocationSliceDetail[];
  remark: string;
  createdBy: string;
}

function parseDetailJson(val: ReallocationSliceDetail[] | string): ReallocationSliceDetail[] {
  if (Array.isArray(val)) {
    return val;
  }
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? (parsed as ReallocationSliceDetail[]) : [];
  } catch {
    return [];
  }
}

export function mapRowToReallocationLogRecord(
  row: CourseOrderReallocationLogRow
): CourseOrderReallocationLogRecord {
  return {
    id: row.id,
    fromStudentProfileId: row.from_student_profile_id,
    toStudentProfileId: row.to_student_profile_id,
    primaryHolderAccountId: row.primary_holder_account_id ?? null,
    totalLessons: Number(row.total_lessons),
    detailJson: parseDetailJson(row.detail_json),
    remark: row.remark,
    createdBy: row.created_by,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

/**
 * Single-table mapper for `dream.course_order_reallocation_logs`.
 */
export class CourseOrderReallocationLogMapper extends BaseMapper<CourseOrderReallocationLogRow> {
  protected readonly tableName = 'course_order_reallocation_logs';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async create(
    data: CreateReallocationLogDbInput,
    client: PoolClient
  ): Promise<CourseOrderReallocationLogRecord> {
    const id = data.id || generateShortUuid();
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        from_student_profile_id,
        to_student_profile_id,
        primary_holder_account_id,
        total_lessons,
        detail_json,
        remark,
        created_by,
        created_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6::jsonb, $7, $8, NOW()
      )
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      data.fromStudentProfileId,
      data.toStudentProfileId,
      data.primaryHolderAccountId,
      data.totalLessons,
      JSON.stringify(data.detailJson),
      data.remark,
      data.createdBy,
    ];

    const row = await this.executeQuerySingle<CourseOrderReallocationLogRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to create reallocation log: no row returned');
    }
    return mapRowToReallocationLogRecord(row);
  }

  async listByStudent(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<CourseOrderReallocationLogRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE from_student_profile_id = $1 OR to_student_profile_id = $1
      ORDER BY created_at DESC, id DESC;
    `;
    const rows = await this.executeQuery<CourseOrderReallocationLogRow>(
      sql,
      [studentProfileId],
      client
    );
    return rows.map(mapRowToReallocationLogRecord);
  }
}
