/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';

export type WeeklyDayKey = '1' | '2' | '3' | '4' | '5' | '6' | '7';

export type SlotsByDayMap = Record<WeeklyDayKey, string[]>;

export interface TeacherWeeklyTemplateRow extends QueryResultRow {
  id: string;
  teacher_profile_id: string;
  slots_by_day: SlotsByDayMap | Record<string, string[]> | string;
  version: number;
  updated_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface TeacherWeeklyTemplateRecord {
  id: string;
  teacherProfileId: string;
  slotsByDay: SlotsByDayMap;
  version: number;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const DAY_KEYS: readonly WeeklyDayKey[] = ['1', '2', '3', '4', '5', '6', '7'];

export function createEmptySlotsByDay(): SlotsByDayMap {
  return {
    '1': [],
    '2': [],
    '3': [],
    '4': [],
    '5': [],
    '6': [],
    '7': [],
  };
}

function parseSlotsByDay(val: unknown): SlotsByDayMap {
  const result = createEmptySlotsByDay();
  let source: Record<string, unknown> | null = null;

  if (val && typeof val === 'object' && !Array.isArray(val)) {
    source = val as Record<string, unknown>;
  } else if (typeof val === 'string') {
    try {
      const parsed: unknown = JSON.parse(val);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        source = parsed as Record<string, unknown>;
      }
    } catch {
      return result;
    }
  }

  if (!source) {
    return result;
  }

  for (const key of DAY_KEYS) {
    const rawDay = source[key];
    if (Array.isArray(rawDay)) {
      result[key] = rawDay.filter((slot): slot is string => typeof slot === 'string');
    }
  }

  return result;
}

export function mapRowToTeacherWeeklyTemplateRecord(
  row: TeacherWeeklyTemplateRow
): TeacherWeeklyTemplateRecord {
  return {
    id: row.id,
    teacherProfileId: row.teacher_profile_id,
    slotsByDay: parseSlotsByDay(row.slots_by_day),
    version: Number(row.version),
    updatedBy: row.updated_by ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
  };
}

/**
 * Single-table mapper for `dream.teacher_weekly_templates`.
 */
export class TeacherWeeklyTemplateMapper extends BaseMapper<TeacherWeeklyTemplateRow> {
  protected readonly tableName = 'teacher_weekly_templates';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Finds the weekly availability template for a teacher.
   */
  async findByTeacherId(
    teacherProfileId: string,
    client?: PoolClient
  ): Promise<TeacherWeeklyTemplateRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE teacher_profile_id = $1
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<TeacherWeeklyTemplateRow>(
      sql,
      [teacherProfileId],
      client
    );
    return row ? mapRowToTeacherWeeklyTemplateRecord(row) : null;
  }

  /**
   * Batch-loads weekly availability templates for multiple teachers.
   */
  async findAllByTeacherIds(
    teacherProfileIds: string[],
    client?: PoolClient
  ): Promise<Map<string, SlotsByDayMap>> {
    const result = new Map<string, SlotsByDayMap>();
    if (teacherProfileIds.length === 0) {
      return result;
    }

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE teacher_profile_id = ANY($1::text[]);
    `;
    const rows = await this.executeQuery<TeacherWeeklyTemplateRow>(
      sql,
      [teacherProfileIds],
      client
    );
    for (const row of rows) {
      const record = mapRowToTeacherWeeklyTemplateRecord(row);
      result.set(record.teacherProfileId, record.slotsByDay);
    }
    return result;
  }

  /**
   * Atomically inserts or updates a teacher's weekly template with optimistic version check.
   * Returns null if an existing row has a different version (optimistic lock conflict).
   */
  async upsertOptimistic(
    teacherProfileId: string,
    slotsByDay: SlotsByDayMap,
    expectedVersion: number,
    updatedBy: string | null,
    client?: PoolClient
  ): Promise<TeacherWeeklyTemplateRecord | null> {
    const id = generateShortUuid();
    const slotsJson = JSON.stringify(slotsByDay);

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        teacher_profile_id,
        slots_by_day,
        version,
        updated_by,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3::jsonb, 1, $4, NOW(), NOW()
      )
      ON CONFLICT (teacher_profile_id) DO UPDATE
      SET slots_by_day = EXCLUDED.slots_by_day,
          version = ${this.fullTableName}.version + 1,
          updated_by = EXCLUDED.updated_by,
          updated_at = NOW()
      WHERE ${this.fullTableName}.version = $5
      RETURNING *;
    `;

    const params: unknown[] = [id, teacherProfileId, slotsJson, updatedBy, expectedVersion];
    const row = await this.executeQuerySingle<TeacherWeeklyTemplateRow>(sql, params, client);
    return row ? mapRowToTeacherWeeklyTemplateRecord(row) : null;
  }
}
