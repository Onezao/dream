/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import { formatDateOnly } from '../types/teacherProfile.types.js';

export type OccupancyKind =
  | 'LESSON_PRIMARY'
  | 'LESSON_SUB_COVER'
  | 'RENEWAL_HOLD'
  | 'PRE_SCHEDULE_HOLD';

export type HoldOccupancyKind = 'RENEWAL_HOLD' | 'PRE_SCHEDULE_HOLD';

export interface TeacherSlotOccupancyRow extends QueryResultRow {
  id: string;
  teacher_id: string;
  lesson_date: Date | string;
  slot_start_at: string;
  slot_end_at: string;
  lesson_start_at: Date | string;
  lesson_end_at: Date | string;
  occupancy_kind: string;
  timeslot_id: string | null;
  renewal_order_id: string | null;
  hold_student_profile_id: string | null;
  hold_class_id: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface TeacherSlotOccupancyRecord {
  id: string;
  teacherId: string;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAt: Date;
  lessonEndAt: Date;
  occupancyKind: OccupancyKind;
  timeslotId: string | null;
  renewalOrderId: string | null;
  holdStudentProfileId: string | null;
  holdClassId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateTeacherSlotOccupancyDbInput {
  id?: string;
  teacherId: string;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAt: Date;
  lessonEndAt: Date;
  occupancyKind: OccupancyKind;
  timeslotId?: string | null;
  renewalOrderId?: string | null;
  holdStudentProfileId?: string | null;
  holdClassId?: string | null;
}

function normalizeDateOnly(val: Date | string): string {
  return formatDateOnly(val) ?? '';
}

function normalizeTimeHm(val: string): string {
  return String(val).trim().slice(0, 5);
}

export function mapRowToTeacherSlotOccupancyRecord(
  row: TeacherSlotOccupancyRow
): TeacherSlotOccupancyRecord {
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
    occupancyKind: row.occupancy_kind as OccupancyKind,
    timeslotId: row.timeslot_id ?? null,
    renewalOrderId: row.renewal_order_id ?? null,
    holdStudentProfileId: row.hold_student_profile_id ?? null,
    holdClassId: row.hold_class_id ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
  };
}

/**
 * Single-table mapper for `dream.teacher_slot_occupancies`.
 * Strictly enforces 30-minute grain rows for LESSON_PRIMARY, LESSON_SUB_COVER,
 * RENEWAL_HOLD, and PRE_SCHEDULE_HOLD.
 */
export class TeacherSlotOccupancyMapper extends BaseMapper<TeacherSlotOccupancyRow> {
  protected readonly tableName = 'teacher_slot_occupancies';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async findByTeacherInRange(
    teacherId: string,
    startDate: string,
    endDate: string,
    client?: PoolClient
  ): Promise<TeacherSlotOccupancyRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE teacher_id = $1
        AND lesson_date >= $2::date
        AND lesson_date <= $3::date
      ORDER BY lesson_date ASC, slot_start_at ASC;
    `;
    const rows = await this.executeQuery<TeacherSlotOccupancyRow>(
      sql,
      [teacherId, startDate, endDate],
      client
    );
    return rows.map(mapRowToTeacherSlotOccupancyRecord);
  }

  async findHoldsByDate(
    lessonDate: string,
    client?: PoolClient
  ): Promise<TeacherSlotOccupancyRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE lesson_date = $1::date
        AND occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')
      ORDER BY teacher_id ASC, slot_start_at ASC;
    `;
    const rows = await this.executeQuery<TeacherSlotOccupancyRow>(sql, [lessonDate], client);
    return rows.map(mapRowToTeacherSlotOccupancyRecord);
  }

  async findHoldsByStudentInRange(
    studentProfileId: string,
    startDate: string,
    endDate: string,
    client?: PoolClient
  ): Promise<TeacherSlotOccupancyRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')
        AND hold_student_profile_id = $1
        AND lesson_date >= $2::date
        AND lesson_date <= $3::date
      ORDER BY lesson_date ASC, slot_start_at ASC;
    `;
    const rows = await this.executeQuery<TeacherSlotOccupancyRow>(
      sql,
      [studentProfileId, startDate, endDate],
      client
    );
    return rows.map(mapRowToTeacherSlotOccupancyRecord);
  }

  async findHoldsByClassIdsInRange(
    classIds: string[],
    startDate: string,
    endDate: string,
    client?: PoolClient
  ): Promise<TeacherSlotOccupancyRecord[]> {
    if (classIds.length === 0) {
      return [];
    }
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')
        AND hold_class_id = ANY($1::text[])
        AND lesson_date >= $2::date
        AND lesson_date <= $3::date
      ORDER BY lesson_date ASC, slot_start_at ASC;
    `;
    const rows = await this.executeQuery<TeacherSlotOccupancyRow>(
      sql,
      [classIds, startDate, endDate],
      client
    );
    return rows.map(mapRowToTeacherSlotOccupancyRecord);
  }

  /**
   * Counts active RENEWAL_HOLD (G-HOLD) occupancies reserved for a class.
   * Archive guard: pending class renewal holds must be released first.
   */
  async countActiveRenewalHoldsByClass(
    classId: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE hold_class_id = $1
        AND occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD');
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [classId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Counts active RENEWAL_HOLD occupancies for a student on or after the given UTC+8 date
   * (student asset guard: pending refunds).
   */
  async countActiveHoldsByStudent(
    studentProfileId: string,
    fromDate: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE hold_student_profile_id = $1
        AND occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')
        AND lesson_date >= $2::date;
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [studentProfileId, fromDate],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Counts RENEWAL_HOLD occupancies assigned to a teacher on or after the given UTC+8 date
   * (teacher resignation guard: outstanding renewal holds).
   */
  async countHoldsByTeacher(
    teacherId: string,
    fromDate: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE teacher_id = $1
        AND occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')
        AND lesson_date >= $2::date;
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [teacherId, fromDate],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Checks whether a holder account has any RENEWAL_HOLD occupancy funded by one of its
   * course orders (monitor resignation guard: financial settlement).
   */
  async hasHoldsByHolderAccount(
    accountId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} o
      JOIN dream.course_orders co ON co.id = o.renewal_order_id
      WHERE co.holder_account_id = $1
        AND o.occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(sql, [accountId], client);
    return Boolean(row);
  }

  async hasActiveHoldsByOrderId(orderId: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE renewal_order_id = $1
        AND occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(sql, [orderId], client);
    return Boolean(row);
  }

  /**
   * Lists the active RENEWAL_HOLD occupancies reserved by a renewal order, in schedule order.
   */
  async listActiveHoldsByOrderId(
    orderId: string,
    client?: PoolClient
  ): Promise<TeacherSlotOccupancyRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE renewal_order_id = $1
        AND occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')
      ORDER BY lesson_date ASC, slot_start_at ASC;
    `;
    const rows = await this.executeQuery<TeacherSlotOccupancyRow>(sql, [orderId], client);
    return rows.map(mapRowToTeacherSlotOccupancyRecord);
  }

  async lockHoldsByOrderId(
    orderId: string,
    client: PoolClient
  ): Promise<TeacherSlotOccupancyRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE renewal_order_id = $1
        AND occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')
      ORDER BY lesson_date ASC, slot_start_at ASC
      FOR UPDATE;
    `;
    const rows = await this.executeQuery<TeacherSlotOccupancyRow>(sql, [orderId], client);
    return rows.map(mapRowToTeacherSlotOccupancyRecord);
  }

  async hasStudent1v1HoldConflict(
    studentProfileId: string,
    slots: Array<{ lessonDate: string; slotStartAt: string }>,
    client?: PoolClient
  ): Promise<boolean> {
    if (slots.length === 0) {
      return false;
    }
    const dates = slots.map((s) => s.lessonDate);
    const starts = slots.map((s) => s.slotStartAt);
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} o
      JOIN UNNEST($2::date[], $3::time[]) AS req(lesson_date, slot_start_at)
        ON o.lesson_date = req.lesson_date AND o.slot_start_at = req.slot_start_at
      WHERE o.occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')
        AND o.hold_student_profile_id = $1
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [studentProfileId, dates, starts],
      client
    );
    return Boolean(row);
  }

  /**
   * Returns matching RENEWAL_HOLD occupancies for a student against the requested
   * (lessonDate, slotStartAt) pairs (same predicate as hasStudent1v1HoldConflict).
   */
  async findStudentHoldConflicts(
    studentProfileId: string,
    slots: Array<{ lessonDate: string; slotStartAt: string }>,
    client?: PoolClient
  ): Promise<TeacherSlotOccupancyRecord[]> {
    if (slots.length === 0) {
      return [];
    }
    const dates = slots.map((s) => s.lessonDate);
    const starts = slots.map((s) => s.slotStartAt);
    const sql = `
      SELECT *
      FROM ${this.fullTableName} o
      JOIN UNNEST($2::date[], $3::time[]) AS req(lesson_date, slot_start_at)
        ON o.lesson_date = req.lesson_date AND o.slot_start_at = req.slot_start_at
      WHERE o.occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')
        AND o.hold_student_profile_id = $1
      ORDER BY o.lesson_date ASC, o.slot_start_at ASC, o.id ASC;
    `;
    const rows = await this.executeQuery<TeacherSlotOccupancyRow>(
      sql,
      [studentProfileId, dates, starts],
      client
    );
    return rows.map(mapRowToTeacherSlotOccupancyRecord);
  }

  async insertOccupanciesStrict(
    inputs: CreateTeacherSlotOccupancyDbInput[],
    client: PoolClient
  ): Promise<TeacherSlotOccupancyRecord[]> {
    if (inputs.length === 0) {
      return [];
    }

    const valuesClauses: string[] = [];
    const params: unknown[] = [];
    let idx = 1;

    for (const item of inputs) {
      const id = item.id || generateShortUuid();
      valuesClauses.push(
        `($${idx++}, $${idx++}, $${idx++}::date, $${idx++}::time, $${idx++}::time, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, NOW(), NOW())`
      );
      params.push(
        id,
        item.teacherId,
        item.lessonDate,
        item.slotStartAt,
        item.slotEndAt,
        item.lessonStartAt,
        item.lessonEndAt,
        item.occupancyKind,
        item.timeslotId ?? null,
        item.renewalOrderId ?? null,
        item.holdStudentProfileId ?? null,
        item.holdClassId ?? null
      );
    }

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        teacher_id,
        lesson_date,
        slot_start_at,
        slot_end_at,
        lesson_start_at,
        lesson_end_at,
        occupancy_kind,
        timeslot_id,
        renewal_order_id,
        hold_student_profile_id,
        hold_class_id,
        created_at,
        updated_at
      ) VALUES ${valuesClauses.join(', ')}
      RETURNING *;
    `;

    const rows = await this.executeQuery<TeacherSlotOccupancyRow>(sql, params, client);
    return rows.map(mapRowToTeacherSlotOccupancyRecord);
  }

  async tryInsertHoldOccupancies(
    inputs: Array<
      Omit<CreateTeacherSlotOccupancyDbInput, 'occupancyKind'> & {
        occupancyKind?: OccupancyKind;
      }
    >,
    client: PoolClient
  ): Promise<TeacherSlotOccupancyRecord[]> {
    if (inputs.length === 0) {
      return [];
    }

    const valuesClauses: string[] = [];
    const params: unknown[] = [];
    let idx = 1;

    for (const item of inputs) {
      const id = item.id || generateShortUuid();
      const occupancyKind: HoldOccupancyKind =
        item.occupancyKind === 'PRE_SCHEDULE_HOLD' ? 'PRE_SCHEDULE_HOLD' : 'RENEWAL_HOLD';
      if (
        item.occupancyKind !== undefined &&
        item.occupancyKind !== 'RENEWAL_HOLD' &&
        item.occupancyKind !== 'PRE_SCHEDULE_HOLD'
      ) {
        throw new Error(
          `tryInsertHoldOccupancies only supports RENEWAL_HOLD or PRE_SCHEDULE_HOLD, got ${item.occupancyKind}`
        );
      }
      valuesClauses.push(
        `($${idx++}, $${idx++}, $${idx++}::date, $${idx++}::time, $${idx++}::time, $${idx++}, $${idx++}, $${idx++}, NULL, $${idx++}, $${idx++}, $${idx++}, NOW(), NOW())`
      );
      params.push(
        id,
        item.teacherId,
        item.lessonDate,
        item.slotStartAt,
        item.slotEndAt,
        item.lessonStartAt,
        item.lessonEndAt,
        occupancyKind,
        item.renewalOrderId ?? null,
        item.holdStudentProfileId ?? null,
        item.holdClassId ?? null
      );
    }

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        teacher_id,
        lesson_date,
        slot_start_at,
        slot_end_at,
        lesson_start_at,
        lesson_end_at,
        occupancy_kind,
        timeslot_id,
        renewal_order_id,
        hold_student_profile_id,
        hold_class_id,
        created_at,
        updated_at
      ) VALUES ${valuesClauses.join(', ')}
      ON CONFLICT (teacher_id, lesson_date, slot_start_at) DO NOTHING
      RETURNING *;
    `;

    const rows = await this.executeQuery<TeacherSlotOccupancyRow>(sql, params, client);
    return rows.map(mapRowToTeacherSlotOccupancyRecord);
  }

  async upgradeHoldIdsToLessonPrimary(
    occupancyIds: string[],
    timeslotId: string,
    client: PoolClient
  ): Promise<TeacherSlotOccupancyRecord[]> {
    if (occupancyIds.length === 0) {
      return [];
    }
    const sql = `
      UPDATE ${this.fullTableName}
      SET occupancy_kind = 'LESSON_PRIMARY',
          timeslot_id = $2,
          renewal_order_id = NULL,
          hold_student_profile_id = NULL,
          hold_class_id = NULL,
          updated_at = NOW()
      WHERE id = ANY($1::text[])
        AND occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')
      RETURNING *;
    `;
    const rows = await this.executeQuery<TeacherSlotOccupancyRow>(
      sql,
      [occupancyIds, timeslotId],
      client
    );
    return rows.map(mapRowToTeacherSlotOccupancyRecord);
  }

  async deleteByIds(ids: string[], client: PoolClient): Promise<number> {
    if (ids.length === 0) {
      return 0;
    }
    const sql = `
      DELETE FROM ${this.fullTableName}
      WHERE id = ANY($1::text[])
      RETURNING id;
    `;
    const rows = await this.executeQuery<QueryResultRow>(sql, [ids], client);
    return rows.length;
  }

  async deleteByOrderId(orderId: string, client: PoolClient): Promise<number> {
    const sql = `
      DELETE FROM ${this.fullTableName}
      WHERE renewal_order_id = $1
        AND occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')
      RETURNING id;
    `;
    const rows = await this.executeQuery<QueryResultRow>(sql, [orderId], client);
    return rows.length;
  }

  async deleteByTimeslotId(timeslotId: string, client: PoolClient): Promise<number> {
    const sql = `
      DELETE FROM ${this.fullTableName}
      WHERE timeslot_id = $1
      RETURNING id;
    `;
    const rows = await this.executeQuery<QueryResultRow>(sql, [timeslotId], client);
    return rows.length;
  }

  async deleteByTimeslotIds(timeslotIds: string[], client: PoolClient): Promise<number> {
    if (timeslotIds.length === 0) {
      return 0;
    }
    const sql = `
      DELETE FROM ${this.fullTableName}
      WHERE timeslot_id = ANY($1::text[])
      RETURNING id;
    `;
    const rows = await this.executeQuery<QueryResultRow>(sql, [timeslotIds], client);
    return rows.length;
  }

  async deleteByTimeslotIdAndKind(
    timeslotId: string,
    occupancyKind: OccupancyKind,
    client: PoolClient
  ): Promise<number> {
    const sql = `
      DELETE FROM ${this.fullTableName}
      WHERE timeslot_id = $1
        AND occupancy_kind = $2
      RETURNING id;
    `;
    const rows = await this.executeQuery<QueryResultRow>(
      sql,
      [timeslotId, occupancyKind],
      client
    );
    return rows.length;
  }

  async findBusyTeacherIdsInSlots(
    teacherIds: string[],
    slots: Array<{ lessonDate: string; slotStartAt: string }>,
    client?: PoolClient
  ): Promise<Set<string>> {
    if (teacherIds.length === 0 || slots.length === 0) {
      return new Set<string>();
    }
    const dates = slots.map((s) => s.lessonDate);
    const starts = slots.map((s) => s.slotStartAt);
    const sql = `
      SELECT DISTINCT o.teacher_id
      FROM ${this.fullTableName} o
      JOIN UNNEST($2::date[], $3::time[]) AS req(lesson_date, slot_start_at)
        ON o.lesson_date = req.lesson_date AND o.slot_start_at = req.slot_start_at
      WHERE o.teacher_id = ANY($1::text[]);
    `;
    const rows = await this.executeQuery<QueryResultRow & { teacher_id: string }>(
      sql,
      [teacherIds, dates, starts],
      client
    );
    return new Set(rows.map((r) => r.teacher_id));
  }

  /**
   * Returns a map from teacherId to sorted list of conflicting slotStartAt (HH:mm) strings
   * across the requested (lessonDate, slotStartAt) pairs.
   */
  async findBusySlotsByTeacherIds(
    teacherIds: string[],
    slots: Array<{ lessonDate: string; slotStartAt: string }>,
    client?: PoolClient
  ): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    if (teacherIds.length === 0 || slots.length === 0) {
      return result;
    }
    const dates = slots.map((s) => s.lessonDate);
    const starts = slots.map((s) => s.slotStartAt);
    const sql = `
      SELECT DISTINCT o.teacher_id, o.slot_start_at
      FROM ${this.fullTableName} o
      JOIN UNNEST($2::date[], $3::time[]) AS req(lesson_date, slot_start_at)
        ON o.lesson_date = req.lesson_date AND o.slot_start_at = req.slot_start_at
      WHERE o.teacher_id = ANY($1::text[])
      ORDER BY o.teacher_id ASC, o.slot_start_at ASC;
    `;
    const rows = await this.executeQuery<
      QueryResultRow & { teacher_id: string; slot_start_at: string }
    >(sql, [teacherIds, dates, starts], client);

    for (const row of rows) {
      const hm = normalizeTimeHm(row.slot_start_at);
      const list = result.get(row.teacher_id);
      if (list) {
        if (!list.includes(hm)) {
          list.push(hm);
        }
      } else {
        result.set(row.teacher_id, [hm]);
      }
    }
    return result;
  }

  /**
   * Checks whether any occupancy row exists for the teacher (all-time).
   * Used by inactive teacher deletion guard.
   */
  async existsAnyByTeacherId(teacherId: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE teacher_id = $1
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(sql, [teacherId], client);
    return Boolean(row);
  }
}
