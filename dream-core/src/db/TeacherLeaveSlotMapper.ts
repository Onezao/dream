/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';

export interface TeacherLeaveSlotRow extends QueryResultRow {
  id: string;
  leave_request_id: string;
  timeslot_id: string;
  is_active: boolean;
  created_at: Date | string;
}

export interface TeacherLeaveSlotRecord {
  id: string;
  leaveRequestId: string;
  timeslotId: string;
  isActive: boolean;
  createdAt: Date;
}

export function mapRowToTeacherLeaveSlotRecord(row: TeacherLeaveSlotRow): TeacherLeaveSlotRecord {
  return {
    id: row.id,
    leaveRequestId: row.leave_request_id,
    timeslotId: row.timeslot_id,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

/**
 * Single-table mapper for `dream.teacher_leave_slots` (active leave mutual-exclusion guard).
 */
export class TeacherLeaveSlotMapper extends BaseMapper<TeacherLeaveSlotRow> {
  protected readonly tableName = 'teacher_leave_slots';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async bulkInsertActive(
    leaveRequestId: string,
    timeslotIds: string[],
    client: PoolClient
  ): Promise<TeacherLeaveSlotRecord[]> {
    if (timeslotIds.length === 0) {
      return [];
    }

    const valuesClauses: string[] = [];
    const params: unknown[] = [];
    let idx = 1;

    for (const timeslotId of timeslotIds) {
      const id = generateShortUuid();
      valuesClauses.push(`($${idx++}, $${idx++}, $${idx++}, TRUE, NOW())`);
      params.push(id, leaveRequestId, timeslotId);
    }

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        leave_request_id,
        timeslot_id,
        is_active,
        created_at
      ) VALUES ${valuesClauses.join(', ')}
      RETURNING *;
    `;
    const rows = await this.executeQuery<TeacherLeaveSlotRow>(sql, params, client);
    return rows.map(mapRowToTeacherLeaveSlotRecord);
  }

  async findActiveByTimeslotIdForUpdate(
    timeslotId: string,
    client: PoolClient
  ): Promise<TeacherLeaveSlotRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE timeslot_id = $1
        AND is_active = TRUE
      FOR UPDATE;
    `;
    const row = await this.executeQuerySingle<TeacherLeaveSlotRow>(sql, [timeslotId], client);
    return row ? mapRowToTeacherLeaveSlotRecord(row) : null;
  }

  async deactivateByTimeslotIds(
    timeslotIds: string[],
    client: PoolClient
  ): Promise<TeacherLeaveSlotRecord[]> {
    if (timeslotIds.length === 0) {
      return [];
    }
    const sql = `
      UPDATE ${this.fullTableName}
      SET is_active = FALSE
      WHERE timeslot_id = ANY($1::text[])
        AND is_active = TRUE
      RETURNING *;
    `;
    const rows = await this.executeQuery<TeacherLeaveSlotRow>(sql, [timeslotIds], client);
    return rows.map(mapRowToTeacherLeaveSlotRecord);
  }

  async countActiveByLeaveRequestId(
    leaveRequestId: string,
    client: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE leave_request_id = $1
        AND is_active = TRUE;
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [leaveRequestId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }
}
