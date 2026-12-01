/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';

export type TeacherLeaveSourceType = 'TEACHER_SELF' | 'MONITOR_PROXY' | 'ONE_STEP_ARCHIVE';
export type TeacherLeaveStatus = 'ACTIVE' | 'REVOKED_BY_RESUME' | 'CLOSED';

export interface TeacherLeaveRequestRow extends QueryResultRow {
  id: string;
  teacher_id: string;
  lesson_date: Date | string;
  source_type: string;
  status: string;
  reason: string;
  slot_starts_json: string[] | string;
  affected_timeslot_ids_json: string[] | string;
  handoff_snapshot_json: Record<string, unknown> | string | null;
  created_by: string;
  created_role: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface TeacherLeaveRequestRecord {
  id: string;
  teacherId: string;
  lessonDate: string;
  sourceType: TeacherLeaveSourceType;
  status: TeacherLeaveStatus;
  reason: string;
  slotStarts: string[];
  affectedTimeslotIds: string[];
  handoffSnapshot: Record<string, unknown> | null;
  createdBy: string;
  createdRole: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateTeacherLeaveRequestDbInput {
  id?: string;
  teacherId: string;
  lessonDate: string;
  sourceType: TeacherLeaveSourceType;
  status: TeacherLeaveStatus;
  reason: string;
  slotStarts: string[];
  affectedTimeslotIds: string[];
  handoffSnapshot?: Record<string, unknown> | null;
  createdBy: string;
  createdRole: string;
}

function normalizeDateOnly(val: Date | string): string {
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  return String(val).trim().slice(0, 10);
}

function parseJsonArray(val: string[] | string | null | undefined): string[] {
  if (Array.isArray(val)) {
    return val.map((item) => String(item));
  }
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function parseJsonObject(
  val: Record<string, unknown> | string | null | undefined
): Record<string, unknown> | null {
  if (val === null || val === undefined) {
    return null;
  }
  if (typeof val === 'object') {
    return val;
  }
  try {
    const parsed = JSON.parse(val);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function mapRowToTeacherLeaveRequestRecord(
  row: TeacherLeaveRequestRow
): TeacherLeaveRequestRecord {
  return {
    id: row.id,
    teacherId: row.teacher_id,
    lessonDate: normalizeDateOnly(row.lesson_date),
    sourceType: row.source_type as TeacherLeaveSourceType,
    status: row.status as TeacherLeaveStatus,
    reason: row.reason,
    slotStarts: parseJsonArray(row.slot_starts_json),
    affectedTimeslotIds: parseJsonArray(row.affected_timeslot_ids_json),
    handoffSnapshot: parseJsonObject(row.handoff_snapshot_json),
    createdBy: row.created_by,
    createdRole: row.created_role,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
  };
}

/**
 * Single-table mapper for `dream.teacher_leave_requests`.
 */
export class TeacherLeaveRequestMapper extends BaseMapper<TeacherLeaveRequestRow> {
  protected readonly tableName = 'teacher_leave_requests';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async create(
    input: CreateTeacherLeaveRequestDbInput,
    client: PoolClient
  ): Promise<TeacherLeaveRequestRecord> {
    const id = input.id || generateShortUuid();
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        teacher_id,
        lesson_date,
        source_type,
        status,
        reason,
        slot_starts_json,
        affected_timeslot_ids_json,
        handoff_snapshot_json,
        created_by,
        created_role,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3::date, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10, $11, NOW(), NOW()
      )
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TeacherLeaveRequestRow>(
      sql,
      [
        id,
        input.teacherId,
        input.lessonDate,
        input.sourceType,
        input.status,
        input.reason,
        JSON.stringify(input.slotStarts),
        JSON.stringify(input.affectedTimeslotIds),
        input.handoffSnapshot ? JSON.stringify(input.handoffSnapshot) : null,
        input.createdBy,
        input.createdRole,
      ],
      client
    );
    if (!row) {
      throw new Error('Failed to create teacher leave request: no row returned');
    }
    return mapRowToTeacherLeaveRequestRecord(row);
  }

  async findByIdForUpdate(
    id: string,
    client: PoolClient
  ): Promise<TeacherLeaveRequestRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1
      FOR UPDATE;
    `;
    const row = await this.executeQuerySingle<TeacherLeaveRequestRow>(sql, [id], client);
    return row ? mapRowToTeacherLeaveRequestRecord(row) : null;
  }

  async findActiveByTeacherAndDateForUpdate(
    teacherId: string,
    lessonDate: string,
    client: PoolClient
  ): Promise<TeacherLeaveRequestRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE teacher_id = $1
        AND lesson_date = $2::date
        AND status = 'ACTIVE'
      ORDER BY created_at ASC, id ASC
      FOR UPDATE;
    `;
    const rows = await this.executeQuery<TeacherLeaveRequestRow>(
      sql,
      [teacherId, lessonDate],
      client
    );
    return rows.map(mapRowToTeacherLeaveRequestRecord);
  }

  async findEffectiveArchiveForTimeslot(
    timeslotId: string,
    client: PoolClient
  ): Promise<TeacherLeaveRequestRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE affected_timeslot_ids_json ? $1
        AND (
          status = 'ACTIVE'
          OR (status = 'CLOSED' AND source_type = 'ONE_STEP_ARCHIVE')
        )
      ORDER BY created_at DESC, id DESC
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<TeacherLeaveRequestRow>(sql, [timeslotId], client);
    return row ? mapRowToTeacherLeaveRequestRecord(row) : null;
  }

  async updateStatus(
    id: string,
    status: TeacherLeaveStatus,
    client: PoolClient
  ): Promise<TeacherLeaveRequestRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = $2,
          updated_at = NOW()
      WHERE id = $1
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TeacherLeaveRequestRow>(sql, [id, status], client);
    return row ? mapRowToTeacherLeaveRequestRecord(row) : null;
  }
}
