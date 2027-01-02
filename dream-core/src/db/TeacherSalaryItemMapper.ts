/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type { TimeslotKind } from '../modules/orders/orders.types.js';
import type {
  TeacherSalaryItemRecord,
  TeacherSalaryItemRow,
  TeacherSalaryReportStatus,
} from '../modules/settlement/settlement.types.js';

export interface CreateTeacherSalaryItemDbInput {
  id?: string;
  salaryReportId: string;
  timeslotId: string;
  slotKind: TimeslotKind;
  isSubstitute: boolean;
  originalTeacherId?: string | null;
  hasExtraPrepFee: boolean;
  studentEnglishName?: string | null;
  className?: string | null;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
}

export interface SalaryItemBindingLookup {
  item: TeacherSalaryItemRecord;
  reportNo: string;
  reportStatus: TeacherSalaryReportStatus;
}

function normalizeDateOnly(val: Date | string): string {
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  return String(val).trim().slice(0, 10);
}

function normalizeTimeHm(val: string): string {
  return String(val).trim().slice(0, 5);
}

export function mapRowToTeacherSalaryItemRecord(
  row: TeacherSalaryItemRow
): TeacherSalaryItemRecord {
  return {
    id: row.id,
    salaryReportId: row.salary_report_id,
    timeslotId: row.timeslot_id,
    slotKind: row.slot_kind as TimeslotKind,
    isSubstitute: Boolean(row.is_substitute),
    originalTeacherId: row.original_teacher_id ?? null,
    hasExtraPrepFee: Boolean(row.has_extra_prep_fee),
    studentEnglishName: row.student_english_name ?? null,
    className: row.class_name ?? null,
    lessonDate: normalizeDateOnly(row.lesson_date),
    slotStartAt: normalizeTimeHm(row.slot_start_at),
    slotEndAt: normalizeTimeHm(row.slot_end_at),
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

/**
 * Single-table mapper for `dream.teacher_salary_items`.
 */
export class TeacherSalaryItemMapper extends BaseMapper<TeacherSalaryItemRow> {
  protected readonly tableName = 'teacher_salary_items';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async bulkInsert(
    items: CreateTeacherSalaryItemDbInput[],
    client: PoolClient
  ): Promise<TeacherSalaryItemRecord[]> {
    if (items.length === 0) {
      return [];
    }

    const valuesClauses: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    for (const item of items) {
      const id = item.id || generateShortUuid();
      valuesClauses.push(
        `($${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}::date, $${paramIndex++}::time, $${paramIndex++}::time, NOW())`
      );
      params.push(
        id,
        item.salaryReportId,
        item.timeslotId,
        item.slotKind,
        Boolean(item.isSubstitute),
        item.originalTeacherId ?? null,
        Boolean(item.hasExtraPrepFee),
        item.studentEnglishName ?? null,
        item.className ?? null,
        item.lessonDate,
        item.slotStartAt,
        item.slotEndAt
      );
    }

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        salary_report_id,
        timeslot_id,
        slot_kind,
        is_substitute,
        original_teacher_id,
        has_extra_prep_fee,
        student_english_name,
        class_name,
        lesson_date,
        slot_start_at,
        slot_end_at,
        created_at
      ) VALUES ${valuesClauses.join(', ')}
      RETURNING *;
    `;
    const rows = await this.executeQuery<TeacherSalaryItemRow>(sql, params, client);
    return rows.map(mapRowToTeacherSalaryItemRecord);
  }

  async listByReportId(
    salaryReportId: string,
    client?: PoolClient
  ): Promise<TeacherSalaryItemRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE salary_report_id = $1
      ORDER BY lesson_date ASC, slot_start_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<TeacherSalaryItemRow>(sql, [salaryReportId], client);
    return rows.map(mapRowToTeacherSalaryItemRecord);
  }

  async listByTimeslotIds(
    timeslotIds: string[],
    client?: PoolClient
  ): Promise<TeacherSalaryItemRecord[]> {
    if (timeslotIds.length === 0) {
      return [];
    }
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE timeslot_id = ANY($1::text[]);
    `;
    const rows = await this.executeQuery<TeacherSalaryItemRow>(sql, [timeslotIds], client);
    return rows.map(mapRowToTeacherSalaryItemRecord);
  }

  async findByTimeslotId(
    timeslotId: string,
    client?: PoolClient
  ): Promise<SalaryItemBindingLookup | null> {
    const sql = `
      SELECT
        tsi.*,
        tsr.report_no AS _report_no,
        tsr.status AS _report_status
      FROM ${this.fullTableName} tsi
      JOIN dream.teacher_salary_reports tsr ON tsr.id = tsi.salary_report_id
      WHERE tsi.timeslot_id = $1
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<
      TeacherSalaryItemRow & {
        _report_no: string;
        _report_status: string;
      }
    >(sql, [timeslotId], client);

    if (!row) {
      return null;
    }

    return {
      item: mapRowToTeacherSalaryItemRecord(row),
      reportNo: row._report_no,
      reportStatus: row._report_status as TeacherSalaryReportStatus,
    };
  }

  async hasPaidReportByTimeslotId(timeslotId: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} tsi
      JOIN dream.teacher_salary_reports tsr ON tsr.id = tsi.salary_report_id
      WHERE tsi.timeslot_id = $1
        AND tsr.status = 'PAID'
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(sql, [timeslotId], client);
    return Boolean(row);
  }

  async deleteByTimeslotId(
    timeslotId: string,
    client: PoolClient
  ): Promise<TeacherSalaryItemRecord | null> {
    const sql = `
      DELETE FROM ${this.fullTableName}
      WHERE timeslot_id = $1
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TeacherSalaryItemRow>(sql, [timeslotId], client);
    return row ? mapRowToTeacherSalaryItemRecord(row) : null;
  }

  /**
   * Checks whether any salary item references the teacher (either as original_teacher_id
   * or through its parent salary report). Used by inactive teacher deletion guard.
   */
  async existsAnyByTeacherId(teacherId: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} tsi
      LEFT JOIN dream.teacher_salary_reports tsr ON tsr.id = tsi.salary_report_id
      WHERE tsi.original_teacher_id = $1
         OR tsr.teacher_id = $1
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(sql, [teacherId], client);
    return Boolean(row);
  }
}
