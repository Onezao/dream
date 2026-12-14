/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type { TimeslotKind } from '../modules/orders/orders.types.js';

export type AnomalyDomain = 'TEACHER' | 'STUDENT';

export type AnomalyType =
  | 'TEACHER_LEAVE'
  | 'IRREGULAR_DIRECT_SUB'
  | 'TEACHER_ABSENT'
  | 'TEACHER_LATE'
  | 'TEACHER_EARLY_LEAVE'
  | 'ANOMALY_REFUND_TEACHER'
  | 'STUDENT_UNDER_3H_CHANGE'
  | 'STUDENT_SAME_DAY_LEAVE'
  | 'STUDENT_ABSENT';

export type TimeWindowBucket = 'UNDER_3H' | 'H3_TO_24H' | 'OVER_24H';
export type AnomalyStatus = 'ACTIVE' | 'REVOKED';

export interface AttendanceAnomalyRow extends QueryResultRow {
  id: string;
  record_domain: string;
  teacher_id: string | null;
  student_profile_id: string | null;
  timeslot_id: string;
  slot_kind: string;
  anomaly_type: string;
  time_window_bucket: string;
  hours_before_start: string | number;
  is_irregular_counted: boolean;
  week_start_date: Date | string;
  source_role: string;
  operator_id: string;
  reason: string;
  disposition_result: string | null;
  status: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface AttendanceAnomalyRecord {
  id: string;
  recordDomain: AnomalyDomain;
  teacherId: string | null;
  studentProfileId: string | null;
  timeslotId: string;
  slotKind: TimeslotKind;
  anomalyType: AnomalyType;
  timeWindowBucket: TimeWindowBucket;
  hoursBeforeStart: number;
  isIrregularCounted: boolean;
  weekStartDate: string;
  sourceRole: string;
  operatorId: string;
  reason: string;
  dispositionResult: string | null;
  status: AnomalyStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateAttendanceAnomalyDbInput {
  id?: string;
  recordDomain: AnomalyDomain;
  teacherId?: string | null;
  studentProfileId?: string | null;
  timeslotId: string;
  slotKind: TimeslotKind;
  anomalyType: AnomalyType;
  timeWindowBucket: TimeWindowBucket;
  hoursBeforeStart: number;
  isIrregularCounted: boolean;
  weekStartDate: string;
  sourceRole: string;
  operatorId: string;
  reason: string;
  dispositionResult?: string | null;
}

export interface ListAttendanceAnomaliesFilter {
  teacherId?: string;
  studentProfileId?: string;
  recordDomain?: AnomalyDomain;
  weekStartDate?: string;
  status?: AnomalyStatus;
}

function normalizeDateOnly(val: Date | string): string {
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  return String(val).trim().slice(0, 10);
}

export function mapRowToAttendanceAnomalyRecord(
  row: AttendanceAnomalyRow
): AttendanceAnomalyRecord {
  return {
    id: row.id,
    recordDomain: row.record_domain as AnomalyDomain,
    teacherId: row.teacher_id ?? null,
    studentProfileId: row.student_profile_id ?? null,
    timeslotId: row.timeslot_id,
    slotKind: row.slot_kind as TimeslotKind,
    anomalyType: row.anomaly_type as AnomalyType,
    timeWindowBucket: row.time_window_bucket as TimeWindowBucket,
    hoursBeforeStart: Number(row.hours_before_start),
    isIrregularCounted: Boolean(row.is_irregular_counted),
    weekStartDate: normalizeDateOnly(row.week_start_date),
    sourceRole: row.source_role,
    operatorId: row.operator_id,
    reason: row.reason,
    dispositionResult: row.disposition_result ?? null,
    status: row.status as AnomalyStatus,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
  };
}

/**
 * Single-table mapper for `dream.attendance_anomalies`.
 */
export class AttendanceAnomalyMapper extends BaseMapper<AttendanceAnomalyRow> {
  protected readonly tableName = 'attendance_anomalies';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async create(
    input: CreateAttendanceAnomalyDbInput,
    client: PoolClient
  ): Promise<AttendanceAnomalyRecord> {
    const id = input.id || generateShortUuid();
    const isIrregular = input.recordDomain === 'STUDENT' ? false : Boolean(input.isIrregularCounted);
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        record_domain,
        teacher_id,
        student_profile_id,
        timeslot_id,
        slot_kind,
        anomaly_type,
        time_window_bucket,
        hours_before_start,
        is_irregular_counted,
        week_start_date,
        source_role,
        operator_id,
        reason,
        disposition_result,
        status,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, $12, $13, $14, $15, 'ACTIVE', NOW(), NOW()
      )
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<AttendanceAnomalyRow>(
      sql,
      [
        id,
        input.recordDomain,
        input.teacherId ?? null,
        input.studentProfileId ?? null,
        input.timeslotId,
        input.slotKind,
        input.anomalyType,
        input.timeWindowBucket,
        input.hoursBeforeStart,
        isIrregular,
        input.weekStartDate,
        input.sourceRole,
        input.operatorId,
        input.reason,
        input.dispositionResult ?? null,
      ],
      client
    );
    if (!row) {
      throw new Error('Failed to create attendance anomaly: no row returned');
    }
    return mapRowToAttendanceAnomalyRecord(row);
  }

  async revokeActiveByTimeslot(
    timeslotId: string,
    client: PoolClient,
    anomalyTypes?: AnomalyType[]
  ): Promise<AttendanceAnomalyRecord[]> {
    const params: unknown[] = [timeslotId];
    let typeClause = '';
    if (anomalyTypes && anomalyTypes.length > 0) {
      params.push(anomalyTypes);
      typeClause = `AND anomaly_type = ANY($2::text[])`;
    }
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'REVOKED',
          updated_at = NOW()
      WHERE timeslot_id = $1
        AND status = 'ACTIVE'
        ${typeClause}
      RETURNING *;
    `;
    const rows = await this.executeQuery<AttendanceAnomalyRow>(sql, params, client);
    return rows.map(mapRowToAttendanceAnomalyRecord);
  }

  async findWeeklyAnomaliesForSalary(
    teacherIds: string[],
    weekStartDate: string,
    weekEndDate: string,
    client?: PoolClient
  ): Promise<AttendanceAnomalyRecord[]> {
    if (teacherIds.length === 0) {
      return [];
    }
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE record_domain = 'TEACHER'
        AND teacher_id = ANY($1::text[])
        AND week_start_date >= $2::date
        AND week_start_date <= $3::date
        AND status = 'ACTIVE'
      ORDER BY created_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<AttendanceAnomalyRow>(
      sql,
      [teacherIds, weekStartDate, weekEndDate],
      client
    );
    return rows.map(mapRowToAttendanceAnomalyRecord);
  }

  async list(
    filter: ListAttendanceAnomaliesFilter,
    client?: PoolClient
  ): Promise<AttendanceAnomalyRecord[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filter.teacherId) {
      params.push(filter.teacherId);
      conditions.push(`teacher_id = $${params.length}`);
    }
    if (filter.studentProfileId) {
      params.push(filter.studentProfileId);
      conditions.push(`student_profile_id = $${params.length}`);
    }
    if (filter.recordDomain) {
      params.push(filter.recordDomain);
      conditions.push(`record_domain = $${params.length}`);
    }
    if (filter.weekStartDate) {
      params.push(filter.weekStartDate);
      conditions.push(`week_start_date = $${params.length}::date`);
    }
    if (filter.status) {
      params.push(filter.status);
      conditions.push(`status = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      ${whereClause}
      ORDER BY created_at DESC, id DESC;
    `;
    const rows = await this.executeQuery<AttendanceAnomalyRow>(sql, params, client);
    return rows.map(mapRowToAttendanceAnomalyRecord);
  }

  /**
   * Counts ACTIVE attendance anomalies for a student (student asset guard: unsettled settlements).
   */
  async countActiveByStudent(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1
        AND status = 'ACTIVE';
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [studentProfileId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Counts ACTIVE teacher anomaly-refund records whose timeslot belongs to a class.
   * Archive guard: in-flight anomaly refunds must settle before the class is archived.
   */
  async countActiveRefundAnomaliesByClass(
    classId: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName} a
      JOIN dream.timeslots t ON t.id = a.timeslot_id
      WHERE t.class_id = $1
        AND a.status = 'ACTIVE'
        AND a.anomaly_type = 'ANOMALY_REFUND_TEACHER';
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [classId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Lists up to `limit` distinct timeslot IDs with ACTIVE teacher anomaly refunds for a class.
   */
  async listActiveRefundTimeslotIdsByClass(
    classId: string,
    limit: number,
    client?: PoolClient
  ): Promise<string[]> {
    const sql = `
      SELECT a.timeslot_id
      FROM ${this.fullTableName} a
      JOIN dream.timeslots t ON t.id = a.timeslot_id
      WHERE t.class_id = $1
        AND a.status = 'ACTIVE'
        AND a.anomaly_type = 'ANOMALY_REFUND_TEACHER'
      GROUP BY a.timeslot_id
      ORDER BY MIN(a.created_at) ASC, a.timeslot_id ASC
      LIMIT $2;
    `;
    const rows = await this.executeQuery<QueryResultRow & { timeslot_id: string }>(
      sql,
      [classId, limit],
      client
    );
    return rows.map((row) => row.timeslot_id);
  }

  async findActiveByTimeslotIds(
    timeslotIds: string[],
    client?: PoolClient
  ): Promise<AttendanceAnomalyRecord[]> {
    if (timeslotIds.length === 0) {
      return [];
    }
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE timeslot_id = ANY($1::text[])
        AND status = 'ACTIVE'
      ORDER BY created_at DESC;
    `;
    const rows = await this.executeQuery<AttendanceAnomalyRow>(sql, [timeslotIds], client);
    return rows.map(mapRowToAttendanceAnomalyRecord);
  }
}
