/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import { formatDateOnly } from '../types/teacherProfile.types.js';

export type SlotOverrideType = 'TEMP_OPEN' | 'LOCKED_UNAVAILABLE' | 'LEAVE_UNAVAILABLE';
export type SlotOverrideSourceBefore = 'TEMPLATE' | 'TEMP_OPEN';

export interface SlotOverrideRow extends QueryResultRow {
  id: string;
  teacher_id: string;
  lesson_date: Date | string;
  slot_start_at: string;
  slot_end_at: string;
  lesson_start_at: Date | string;
  lesson_end_at: Date | string;
  override_type: string;
  source_before: string | null;
  reason: string | null;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface SlotOverrideRecord {
  id: string;
  teacherId: string;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAt: Date;
  lessonEndAt: Date;
  overrideType: SlotOverrideType;
  sourceBefore: SlotOverrideSourceBefore | null;
  reason: string | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpsertSlotOverrideDbInput {
  teacherId: string;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAt: Date;
  lessonEndAt: Date;
  overrideType: SlotOverrideType;
  sourceBefore?: SlotOverrideSourceBefore | null;
  reason?: string | null;
  createdBy: string;
}

function normalizeDateOnly(val: Date | string): string {
  return formatDateOnly(val) ?? '';
}

function normalizeTimeHm(val: string): string {
  return String(val).trim().slice(0, 5);
}

export function mapRowToSlotOverrideRecord(row: SlotOverrideRow): SlotOverrideRecord {
  return {
    id: row.id,
    teacherId: row.teacher_id,
    lessonDate: normalizeDateOnly(row.lesson_date),
    slotStartAt: normalizeTimeHm(row.slot_start_at),
    slotEndAt: normalizeTimeHm(row.slot_end_at),
    lessonStartAt:
      row.lesson_start_at instanceof Date ? row.lesson_start_at : new Date(row.lesson_start_at),
    lessonEndAt:
      row.lesson_end_at instanceof Date ? row.lesson_end_at : new Date(row.lesson_end_at),
    overrideType: row.override_type as SlotOverrideType,
    sourceBefore: (row.source_before as SlotOverrideSourceBefore | null) ?? null,
    reason: row.reason ?? null,
    createdBy: row.created_by,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
  };
}

/**
 * Single-table mapper for `dream.slot_overrides` (3-state teacher availability SSOT).
 */
export class SlotOverrideMapper extends BaseMapper<SlotOverrideRow> {
  protected readonly tableName = 'slot_overrides';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async findByTeacherInRange(
    teacherId: string,
    startDate: string,
    endDate: string,
    client?: PoolClient
  ): Promise<SlotOverrideRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE teacher_id = $1
        AND lesson_date >= $2::date
        AND lesson_date <= $3::date
      ORDER BY lesson_date ASC, slot_start_at ASC;
    `;
    const rows = await this.executeQuery<SlotOverrideRow>(
      sql,
      [teacherId, startDate, endDate],
      client
    );
    return rows.map(mapRowToSlotOverrideRecord);
  }

  async findByDateForTeachers(
    lessonDate: string,
    teacherIds: string[],
    client?: PoolClient
  ): Promise<SlotOverrideRecord[]> {
    if (teacherIds.length === 0) {
      return [];
    }
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE lesson_date = $1::date
        AND teacher_id = ANY($2::text[])
      ORDER BY teacher_id ASC, slot_start_at ASC;
    `;
    const rows = await this.executeQuery<SlotOverrideRow>(
      sql,
      [lessonDate, teacherIds],
      client
    );
    return rows.map(mapRowToSlotOverrideRecord);
  }

  async findOneForUpdate(
    teacherId: string,
    lessonDate: string,
    slotStartAt: string,
    client: PoolClient
  ): Promise<SlotOverrideRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE teacher_id = $1
        AND lesson_date = $2::date
        AND slot_start_at = $3::time
      FOR UPDATE;
    `;
    const row = await this.executeQuerySingle<SlotOverrideRow>(
      sql,
      [teacherId, lessonDate, slotStartAt],
      client
    );
    return row ? mapRowToSlotOverrideRecord(row) : null;
  }

  async lockByTeacherSlots(
    teacherId: string,
    slots: Array<{ lessonDate: string; slotStartAt: string }>,
    client: PoolClient
  ): Promise<SlotOverrideRecord[]> {
    if (slots.length === 0) {
      return [];
    }
    const dates = slots.map((s) => s.lessonDate);
    const starts = slots.map((s) => s.slotStartAt);
    const sql = `
      SELECT o.*
      FROM ${this.fullTableName} o
      JOIN UNNEST($2::date[], $3::time[]) AS req(lesson_date, slot_start_at)
        ON o.lesson_date = req.lesson_date AND o.slot_start_at = req.slot_start_at
      WHERE o.teacher_id = $1
      ORDER BY o.lesson_date ASC, o.slot_start_at ASC
      FOR UPDATE OF o;
    `;
    const rows = await this.executeQuery<SlotOverrideRow>(
      sql,
      [teacherId, dates, starts],
      client
    );
    return rows.map(mapRowToSlotOverrideRecord);
  }

  async upsertOverride(
    input: UpsertSlotOverrideDbInput,
    client: PoolClient
  ): Promise<SlotOverrideRecord> {
    const id = generateShortUuid();
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        teacher_id,
        lesson_date,
        slot_start_at,
        slot_end_at,
        lesson_start_at,
        lesson_end_at,
        override_type,
        source_before,
        reason,
        created_by,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3::date, $4::time, $5::time, $6, $7, $8, $9, $10, $11, NOW(), NOW()
      )
      ON CONFLICT (teacher_id, lesson_date, slot_start_at)
      DO UPDATE SET
        slot_end_at = EXCLUDED.slot_end_at,
        lesson_start_at = EXCLUDED.lesson_start_at,
        lesson_end_at = EXCLUDED.lesson_end_at,
        override_type = EXCLUDED.override_type,
        source_before = EXCLUDED.source_before,
        reason = EXCLUDED.reason,
        created_by = EXCLUDED.created_by,
        updated_at = NOW()
      RETURNING *;
    `;
    const rows = await this.executeQuery<SlotOverrideRow>(
      sql,
      [
        id,
        input.teacherId,
        input.lessonDate,
        input.slotStartAt,
        input.slotEndAt,
        input.lessonStartAt,
        input.lessonEndAt,
        input.overrideType,
        input.sourceBefore ?? null,
        input.reason ?? null,
        input.createdBy,
      ],
      client
    );
    return mapRowToSlotOverrideRecord(rows[0]);
  }

  async deleteOverride(
    teacherId: string,
    lessonDate: string,
    slotStartAt: string,
    client: PoolClient
  ): Promise<boolean> {
    const sql = `
      DELETE FROM ${this.fullTableName}
      WHERE teacher_id = $1
        AND lesson_date = $2::date
        AND slot_start_at = $3::time
      RETURNING id;
    `;
    const rows = await this.executeQuery<QueryResultRow>(
      sql,
      [teacherId, lessonDate, slotStartAt],
      client
    );
    return rows.length > 0;
  }

  async deleteExpiredBeforeDate(cutoffDateUtc8: string, client?: PoolClient): Promise<number> {
    const sql = `
      DELETE FROM ${this.fullTableName}
      WHERE lesson_date < $1::date
      RETURNING id;
    `;
    const rows = await this.executeQuery<QueryResultRow>(sql, [cutoffDateUtc8], client);
    return rows.length;
  }
}
