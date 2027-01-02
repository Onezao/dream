/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import { formatDateOnly } from '../types/teacherProfile.types.js';
import type {
  ReverseReallocationCandidateDto,
  TimeslotCancelledReason,
  TimeslotKind,
  TimeslotLeaveState,
  TimeslotRecord,
  TimeslotRow,
  TimeslotScheduleKind,
  TimeslotStatus,
  UnscheduledTimeslotGroupSummary,
  UnscheduledTimeslotSummaryRow,
} from '../modules/orders/orders.types.js';

export interface CreateUnscheduledTimeslotDbInput {
  id?: string;
  slotKind: TimeslotKind;
  orderId: string;
  studentProfileId?: string | null;
  classId?: string | null;
  holderAccountId: string;
  priceTierPoints: number | null;
  extraPrepFeePoints: 0 | 10;
  totalPoints: number;
}

function normalizeDateOnly(val: Date | string | null | undefined): string | null {
  return formatDateOnly(val);
}

function normalizeTimeHm(val: string | null | undefined): string | null {
  if (!val) {
    return null;
  }
  const trimmed = String(val).trim();
  return trimmed ? trimmed.slice(0, 5) : null;
}

function parseOptionalTimestamp(val: Date | string | null | undefined): Date | null {
  if (!val) {
    return null;
  }
  return val instanceof Date ? val : new Date(val);
}

export interface MarkTimeslotScheduledDbInput {
  id: string;
  scheduleKind: TimeslotScheduleKind;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAt: Date;
  lessonEndAt: Date;
  originalTeacherId: string;
  currentTeacherId: string;
  actualStudentProfileId: string | null;
  scheduleBatchId: string | null;
}

export interface ParentUpcomingLessonRowRecord {
  id: string;
  slotKind: TimeslotKind;
  studentProfileId: string;
  studentNickname: string;
  classId: string | null;
  className: string | null;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAt: Date;
  lessonEndAt: Date | null;
  teacherId: string;
  teacherDisplayName: string;
  teacherClassinQrKey: string | null;
  monitorProfileId: string | null;
  monitorWechatQrKey: string | null;
  leaveState: TimeslotLeaveState;
}

export interface FutureScheduledGroupSlotRowRecord {
  classId: string;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAt: Date;
}

export interface TeacherDashboardSlotRowRecord {
  id: string;
  slotKind: TimeslotKind;
  status: TimeslotStatus;
  studentProfileId: string | null;
  classId: string | null;
  studentNickname: string;
  studentNote: string;
  className: string | null;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  originalTeacherId: string | null;
  currentTeacherId: string | null;
}

export interface TeacherWeeklySummaryCounts {
  currentCompleted: number;
  currentEffective: number;
  lastCompleted: number;
  lastEffective: number;
}

export interface TeacherStudentCycleCounts {
  completedCount: number;
  totalCount: number;
}

export interface ParentBookedTimeslotRecord {
  tsId: string;
  studentProfileId: string;
  studentNickname: string;
  lessonDate: string;
  startTime: string;
  endTime: string;
  teacherId?: string;
  teacherDisplayName: string;
  kind: '1v1' | 'group_class';
  status: string;
}

export function mapRowToTimeslotRecord(row: TimeslotRow): TimeslotRecord {
  return {
    id: row.id,
    slotKind: row.slot_kind as TimeslotKind,
    status: row.status as TimeslotStatus,
    orderId: row.order_id,
    studentProfileId: row.student_profile_id ?? null,
    classId: row.class_id ?? null,
    holderAccountId: row.holder_account_id,
    priceTierPoints: row.price_tier_points !== null ? Number(row.price_tier_points) : null,
    extraPrepFeePoints: Number(row.extra_prep_fee_points) === 10 ? 10 : 0,
    totalPoints: Number(row.total_points),
    scheduleKind: (row.schedule_kind as TimeslotScheduleKind | null) ?? null,
    cancelledReason: (row.cancelled_reason as TimeslotCancelledReason | null) ?? null,
    lessonDate: normalizeDateOnly(row.lesson_date),
    slotStartAt: normalizeTimeHm(row.slot_start_at),
    slotEndAt: normalizeTimeHm(row.slot_end_at),
    lessonStartAt: parseOptionalTimestamp(row.lesson_start_at),
    lessonEndAt: parseOptionalTimestamp(row.lesson_end_at),
    originalTeacherId: row.original_teacher_id ?? null,
    currentTeacherId: row.current_teacher_id ?? null,
    actualStudentProfileId: row.actual_student_profile_id ?? null,
    leaveState: (row.leave_state as TimeslotLeaveState | undefined) ?? 'NONE',
    scheduleBatchId: row.schedule_batch_id ?? null,
    completedAt: parseOptionalTimestamp(row.completed_at),
    transferNote: row.transfer_note ?? null,
    handoverTransferOrderId: row.handover_transfer_order_id ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
  };
}

/**
 * Single-table mapper for `dream.timeslots` (M2 minimal financial & asset skeleton).
 */
export class TimeslotMapper extends BaseMapper<TimeslotRow> {
  protected readonly tableName = 'timeslots';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Atomically mints UNSCHEDULED timeslots upon payment confirmation or quick booking.
   */
  async bulkInsertUnscheduled(
    snapshots: CreateUnscheduledTimeslotDbInput[],
    client: PoolClient
  ): Promise<TimeslotRecord[]> {
    if (snapshots.length === 0) {
      return [];
    }

    const valuesClauses: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    for (const snap of snapshots) {
      const id = snap.id || generateShortUuid();
      valuesClauses.push(
        `($${paramIndex++}, $${paramIndex++}, 'UNSCHEDULED', $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, NOW(), NOW())`
      );
      params.push(
        id,
        snap.slotKind,
        snap.orderId,
        snap.studentProfileId ?? null,
        snap.classId ?? null,
        snap.holderAccountId,
        snap.priceTierPoints,
        snap.extraPrepFeePoints,
        snap.totalPoints
      );
    }

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        slot_kind,
        status,
        order_id,
        student_profile_id,
        class_id,
        holder_account_id,
        price_tier_points,
        extra_prep_fee_points,
        total_points,
        created_at,
        updated_at
      ) VALUES ${valuesClauses.join(', ')}
      RETURNING *;
    `;

    const rows = await this.executeQuery<TimeslotRow>(sql, params, client);
    return rows.map(mapRowToTimeslotRecord);
  }

  async listByOrderId(orderId: string, client?: PoolClient): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE order_id = $1
      ORDER BY created_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [orderId], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  /**
   * Lists UNSCHEDULED 1v1 timeslots for an order in FIFO creation order.
   */
  async listUnscheduledByOrder(
    orderId: string,
    client?: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE order_id = $1
        AND status = 'UNSCHEDULED'
        AND slot_kind = 'ONE_ON_ONE'
      ORDER BY created_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [orderId], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  /**
   * Locks UNSCHEDULED 1v1 timeslots for FIFO deduction strictly scoped to a single order,
   * student, price tier, and extra prep fee.
   */
  async lockUnscheduledForOrderFifo(
    orderId: string,
    studentProfileId: string,
    priceTierPoints: number,
    extraPrepFeePoints: 0 | 10,
    limit: number,
    client: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE order_id = $1
        AND student_profile_id = $2
        AND status = 'UNSCHEDULED'
        AND slot_kind = 'ONE_ON_ONE'
        AND price_tier_points = $3
        AND extra_prep_fee_points = $4
      ORDER BY created_at ASC, id ASC
      LIMIT $5
      FOR UPDATE;
    `;
    const rows = await this.executeQuery<TimeslotRow>(
      sql,
      [orderId, studentProfileId, priceTierPoints, extraPrepFeePoints, limit],
      client
    );
    return rows.map(mapRowToTimeslotRecord);
  }

  /**
   * Counts future SCHEDULED 1v1 timeslots for a student belonging to orders other than `excludeOrderId`.
   */
  async countFutureScheduledOtherOrders(
    studentProfileId: string,
    excludeOrderId: string,
    fromDateUtc8: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1
        AND order_id <> $2
        AND status = 'SCHEDULED'
        AND slot_kind = 'ONE_ON_ONE'
        AND lesson_date >= $3::date;
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [studentProfileId, excludeOrderId, fromDateUtc8],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Lists candidate reverse-reallocation buckets where timeslots currently assigned to
   * `fromStudentProfileId` originally came from a PAID 1v1 order owned by `toStudentProfileId`.
   */
  async listReverseReallocationCandidates(
    fromStudentProfileId: string,
    toStudentProfileId: string,
    holderAccountId?: string,
    client?: PoolClient
  ): Promise<ReverseReallocationCandidateDto[]> {
    const params: unknown[] = [fromStudentProfileId, toStudentProfileId];
    let holderFilter = '';
    if (holderAccountId !== undefined) {
      params.push(holderAccountId);
      holderFilter = `\n        AND ts.holder_account_id = $${params.length}`;
    }

    const sql = `
      SELECT
        ts.order_id,
        ts.price_tier_points,
        ts.extra_prep_fee_points,
        COUNT(*)::int AS refundable_count
      FROM ${this.fullTableName} ts
      JOIN dream.course_orders o ON o.id = ts.order_id
      WHERE ts.student_profile_id = $1
        AND ts.status = 'UNSCHEDULED'
        AND ts.slot_kind = 'ONE_ON_ONE'
        AND o.student_profile_id = $2
        AND o.status = 'PAID'
        AND o.order_kind = 'ONE_ON_ONE'${holderFilter}
      GROUP BY ts.order_id, ts.price_tier_points, ts.extra_prep_fee_points
      ORDER BY ts.order_id ASC, ts.price_tier_points ASC, ts.extra_prep_fee_points ASC;
    `;

    const rows = await this.executeQuery<
      QueryResultRow & {
        order_id: string;
        price_tier_points: number | string;
        extra_prep_fee_points: number | string;
        refundable_count: number | string;
      }
    >(sql, params, client);

    return rows.map((row) => ({
      orderId: row.order_id,
      priceTierPoints: Number(row.price_tier_points),
      extraPrepFeePoints: Number(row.extra_prep_fee_points) === 10 ? 10 : 0,
      refundableCount: Number(row.refundable_count),
    }));
  }

  /**
   * Locks UNSCHEDULED 1v1 timeslots for FIFO reallocation (across holders if holderAccountId omitted,
   * optionally restricted to a specific source order).
   */
  async lockUnscheduledForReallocation(
    studentProfileId: string,
    priceTierPoints: number,
    extraPrepFeePoints: 0 | 10,
    limit: number,
    client: PoolClient,
    holderAccountId?: string,
    sourceOrderId?: string
  ): Promise<TimeslotRecord[]> {
    const params: unknown[] = [studentProfileId, priceTierPoints, extraPrepFeePoints];
    let holderFilter = '';
    if (holderAccountId !== undefined) {
      params.push(holderAccountId);
      holderFilter = `\n        AND holder_account_id = $${params.length}`;
    }
    let orderFilter = '';
    if (sourceOrderId !== undefined) {
      params.push(sourceOrderId);
      orderFilter = `\n        AND order_id = $${params.length}`;
    }
    params.push(limit);
    const limitParamIndex = params.length;

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1
        AND status = 'UNSCHEDULED'
        AND slot_kind = 'ONE_ON_ONE'
        AND price_tier_points = $2
        AND extra_prep_fee_points = $3${holderFilter}${orderFilter}
      ORDER BY created_at ASC, id ASC
      LIMIT $${limitParamIndex}
      FOR UPDATE;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, params, client);
    return rows.map(mapRowToTimeslotRecord);
  }

  /**
   * Locks all UNSCHEDULED GROUP timeslots for a class.
   */
  async lockUnscheduledGroupByClass(
    classId: string,
    client: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND status = 'UNSCHEDULED'
        AND slot_kind = 'GROUP'
      ORDER BY created_at ASC, id ASC
      FOR UPDATE;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [classId], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  /**
   * Locks all uncompleted (UNSCHEDULED or SCHEDULED) GROUP timeslots for a class
   * during early dissolution.
   */
  async lockUncompletedGroupByClass(
    classId: string,
    client: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND status IN ('UNSCHEDULED', 'SCHEDULED')
        AND slot_kind = 'GROUP'
      ORDER BY created_at ASC, id ASC
      FOR UPDATE;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [classId], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  /**
   * Checks whether a funds-holder account holds at least one non-cancelled (valid or historical)
   * 1v1 timeslot for the given student profile.
   */
  async hasHeldOneOnOneTimeslotForStudent(
    holderAccountId: string,
    studentProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE slot_kind = 'ONE_ON_ONE'
        AND holder_account_id = $1
        AND (student_profile_id = $2 OR actual_student_profile_id = $2)
        AND status <> 'CANCELLED'
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [holderAccountId, studentProfileId],
      client
    );
    return Boolean(row);
  }

  /**
   * Checks whether a teacher currently has access to a student through a non-CANCELLED 1v1 lesson.
   * Matches either the assigned student or the actual (transferred) student, and either the
   * original or current teacher so substitute lessons and historical non-cancelled lessons count.
   */
  async hasActiveStudentAccessForTeacher(
    teacherProfileId: string,
    studentProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE slot_kind = 'ONE_ON_ONE'
        AND status <> 'CANCELLED'
        AND (student_profile_id = $2 OR actual_student_profile_id = $2)
        AND (original_teacher_id = $1 OR current_teacher_id = $1)
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [teacherProfileId, studentProfileId],
      client
    );
    return Boolean(row);
  }

  /**
   * Checks whether a student has an uncompleted SCHEDULED 1v1 lesson currently held by the
   * given teacher. `current_teacher_id` is authoritative once a substitute takes over, so a
   * replaced original teacher no longer matches.
   */
  async hasScheduledOneOnOneForTeacher(
    studentProfileId: string,
    teacherProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE slot_kind = 'ONE_ON_ONE'
        AND status = 'SCHEDULED'
        AND (student_profile_id = $1 OR actual_student_profile_id = $1)
        AND COALESCE(current_teacher_id, original_teacher_id) = $2
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [studentProfileId, teacherProfileId],
      client
    );
    return Boolean(row);
  }

  /**
   * Checks whether a student has a COMPLETED 1v1 lesson held by the given teacher
   * within the trailing `days` window (default 7 days). `current_teacher_id` is
   * authoritative once a substitute takes over, so a replaced original teacher no longer matches.
   */
  async hasRecentCompletedOneOnOneForTeacher(
    studentProfileId: string,
    teacherProfileId: string,
    days: number = 7,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE slot_kind = 'ONE_ON_ONE'
        AND status = 'COMPLETED'
        AND (student_profile_id = $1 OR actual_student_profile_id = $1)
        AND COALESCE(current_teacher_id, original_teacher_id) = $2
        AND lesson_date >= CURRENT_DATE - ($3 * INTERVAL '1 day')
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [studentProfileId, teacherProfileId, days],
      client
    );
    return Boolean(row);
  }

  /**
   * Checks whether a class has an uncompleted SCHEDULED lesson currently held by the given
   * teacher. Only the current holder (substitute after reassignment) matches.
   */
  async hasScheduledClassForTeacher(
    classId: string,
    teacherProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND status = 'SCHEDULED'
        AND COALESCE(current_teacher_id, original_teacher_id) = $2
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [classId, teacherProfileId],
      client
    );
    return Boolean(row);
  }

  /**
   * Checks whether a student has any non-CANCELLED 1v1 lesson whose current or original
   * teacher belongs to the given monitor.
   */
  async hasNonCancelledLessonUnderMonitor(
    studentProfileId: string,
    monitorProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} ts
      JOIN dream.teacher_profiles tp
        ON (tp.id = ts.current_teacher_id OR tp.id = ts.original_teacher_id)
      WHERE ts.slot_kind = 'ONE_ON_ONE'
        AND ts.status <> 'CANCELLED'
        AND (ts.student_profile_id = $1 OR ts.actual_student_profile_id = $1)
        AND tp.monitor_profile_id = $2
        AND tp.deleted_at IS NULL
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [studentProfileId, monitorProfileId],
      client
    );
    return Boolean(row);
  }

  /**
   * Reassigns UNSCHEDULED timeslots to a sibling student profile without altering holder_account_id or order_id.
   */
  async transferStudentByIds(
    ids: string[],
    toStudentProfileId: string,
    client: PoolClient
  ): Promise<TimeslotRecord[]> {
    if (ids.length === 0) {
      return [];
    }
    const sql = `
      UPDATE ${this.fullTableName}
      SET student_profile_id = $2,
          updated_at = NOW()
      WHERE id = ANY($1::text[])
        AND status = 'UNSCHEDULED'
      RETURNING *;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [ids, toStudentProfileId], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  /**
   * Permanently cancels UNSCHEDULED timeslots for deduction or class dissolution.
   */
  async cancelByIds(
    ids: string[],
    reason: TimeslotCancelledReason,
    client: PoolClient
  ): Promise<TimeslotRecord[]> {
    if (ids.length === 0) {
      return [];
    }
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'CANCELLED',
          cancelled_reason = $2,
          updated_at = NOW()
      WHERE id = ANY($1::text[])
        AND status = 'UNSCHEDULED'
      RETURNING *;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [ids, reason], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  /**
   * Counts effective (non-CANCELLED) timeslots belonging to both the order and the given student.
   * Dual filtering prevents reallocated lessons from inflating the original student's quota.
   */
  async countEffectiveByOrder(
    orderId: string,
    studentProfileId: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE order_id = $1
        AND student_profile_id = $2
        AND status <> 'CANCELLED';
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [orderId, studentProfileId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Returns whether a student has any active (`UNSCHEDULED`/`SCHEDULED`) timeslot whose
   * current or original teacher belongs to the given monitor.
   */
  async hasActiveTeacherUnderMonitor(
    studentProfileId: string,
    monitorProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} ts
      JOIN dream.teacher_profiles t
        ON t.id = COALESCE(ts.current_teacher_id, ts.original_teacher_id)
      WHERE ts.student_profile_id = $1
        AND ts.status IN ('UNSCHEDULED', 'SCHEDULED')
        AND t.monitor_profile_id = $2
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [studentProfileId, monitorProfileId],
      client
    );
    return row !== null;
  }

  /**
   * Counts all effective (non-CANCELLED) timeslots currently owned by a student.
   */
  async countEffectiveByStudent(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1
        AND status <> 'CANCELLED';
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [studentProfileId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  async countTotalByClass(classId: string, client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE class_id = $1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [classId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Counts UNSCHEDULED timeslots owned by a student (student asset guard: pending refunds).
   */
  async countUnscheduledByStudent(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1
        AND status = 'UNSCHEDULED';
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [studentProfileId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Counts SCHEDULED timeslots owned by a student on or after the given UTC+8 date
   * (student asset guard: scheduled lessons).
   */
  async countScheduledFromDateByStudent(
    studentProfileId: string,
    fromDate: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1
        AND status = 'SCHEDULED'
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
   * Counts all historical timeslots for a student regardless of status (including CANCELLED).
   */
  async countTotalByStudent(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [studentProfileId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Whether the class has any SCHEDULED lesson on or after the given UTC+8 date.
   * Used by the overdue auto-renewal release sweep to only pause auto-renewal when the
   * class has no future schedule left (consecutive overdue cancellations).
   */
  async hasFutureScheduledByClass(
    classId: string,
    fromDateUtc8: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND status = 'SCHEDULED'
        AND lesson_date >= $2::date
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [classId, fromDateUtc8],
      client
    );
    return Boolean(row);
  }

  async listUnscheduledSummaryByStudent(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<UnscheduledTimeslotGroupSummary[]> {
    const sql = `
      SELECT
        price_tier_points,
        extra_prep_fee_points,
        holder_account_id,
        COUNT(*)::int AS lesson_count,
        COALESCE(SUM(total_points), 0)::int AS total_points
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1
        AND status = 'UNSCHEDULED'
        AND slot_kind = 'ONE_ON_ONE'
      GROUP BY price_tier_points, extra_prep_fee_points, holder_account_id
      ORDER BY price_tier_points ASC NULLS LAST, extra_prep_fee_points ASC, holder_account_id ASC;
    `;
    const rows = await this.executeQuery<UnscheduledTimeslotSummaryRow>(
      sql,
      [studentProfileId],
      client
    );
    return rows.map((row) => ({
      priceTierPoints: row.price_tier_points !== null ? Number(row.price_tier_points) : null,
      extraPrepFeePoints: Number(row.extra_prep_fee_points) === 10 ? 10 : 0,
      holderAccountId: row.holder_account_id,
      lessonCount: Number(row.lesson_count),
      totalPoints: Number(row.total_points),
      // Actor-dependent fields are resolved by the service layer; the mapper stays actor-free.
      holderDisplayName: '',
      isOwnedByActor: false,
      requiresAdminFallbackProof: false,
    }));
  }

  // =========================================================================
  // M3A & M3D Calendar & Scheduling Methods
  // =========================================================================

  async findByIdForUpdate(id: string, client: PoolClient): Promise<TimeslotRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1
      FOR UPDATE;
    `;
    const row = await this.executeQuerySingle<TimeslotRow>(sql, [id], client);
    return row ? mapRowToTimeslotRecord(row) : null;
  }

  async findByScheduleBatchId(
    batchId: string,
    client?: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE schedule_batch_id = $1
      ORDER BY id ASC;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [batchId], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  async findByScheduleBatchIdForUpdate(
    batchId: string,
    client: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE schedule_batch_id = $1
      ORDER BY id ASC
      FOR UPDATE;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [batchId], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  async findTeacherLessonsInRange(
    teacherId: string,
    startDate: string,
    endDate: string,
    client?: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE (original_teacher_id = $1 OR current_teacher_id = $1)
        AND status IN ('SCHEDULED', 'COMPLETED')
        AND lesson_date >= $2::date
        AND lesson_date <= $3::date
      ORDER BY lesson_date ASC, slot_start_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [teacherId, startDate, endDate], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  async findStudent1v1LessonsInRange(
    studentProfileId: string,
    startDate: string,
    endDate: string,
    client?: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE actual_student_profile_id = $1
        AND slot_kind = 'ONE_ON_ONE'
        AND status IN ('SCHEDULED', 'COMPLETED')
        AND lesson_date >= $2::date
        AND lesson_date <= $3::date
      ORDER BY lesson_date ASC, slot_start_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<TimeslotRow>(
      sql,
      [studentProfileId, startDate, endDate],
      client
    );
    return rows.map(mapRowToTimeslotRecord);
  }

  async findGroupLessonsByClassIdsInRange(
    classIds: string[],
    startDate: string,
    endDate: string,
    client?: PoolClient
  ): Promise<TimeslotRecord[]> {
    if (classIds.length === 0) {
      return [];
    }
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE class_id = ANY($1::text[])
        AND slot_kind = 'GROUP'
        AND status IN ('SCHEDULED', 'COMPLETED')
        AND lesson_date >= $2::date
        AND lesson_date <= $3::date
      ORDER BY lesson_date ASC, slot_start_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [classIds, startDate, endDate], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  async findLessonsByDateForDispatch(
    lessonDate: string,
    client?: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE lesson_date = $1::date
        AND status IN ('SCHEDULED', 'COMPLETED')
      ORDER BY slot_start_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [lessonDate], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  /**
   * Lists fixed/group lessons (SCHEDULED or COMPLETED) within a cycle date range [start, end).
   * TEMP/FIXED filtering is intentionally left to the caller's pure functions (A1).
   */
  async listFixedCycleLessonsForRenewal(
    cycleStartDate: string,
    cycleEndDate: string,
    client?: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE lesson_date >= $1::date
        AND lesson_date < $2::date
        AND status IN ('SCHEDULED', 'COMPLETED')
        AND slot_kind IN ('ONE_ON_ONE', 'GROUP')
      ORDER BY lesson_date ASC, slot_start_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<TimeslotRow>(
      sql,
      [cycleStartDate, cycleEndDate],
      client
    );
    return rows.map(mapRowToTimeslotRecord);
  }

  /**
   * Lists distinct parent account IDs with a fixed 1v1 lesson under the teacher within
   * `[fromDate, toDateExclusive)`. Used to notify affected parents of price changes.
   */
  async listFixedLessonParentAccountIdsByTeacher(
    teacherId: string,
    fromDate: string,
    toDateExclusive: string,
    client?: PoolClient
  ): Promise<string[]> {
    const sql = `
      SELECT DISTINCT sp.account_id
      FROM ${this.fullTableName} ts
      JOIN dream.student_profiles sp
        ON sp.id = ts.student_profile_id
      WHERE ts.slot_kind = 'ONE_ON_ONE'
        AND ts.schedule_kind = 'FIXED'
        AND ts.status IN ('SCHEDULED', 'COMPLETED')
        AND (ts.original_teacher_id = $1 OR ts.current_teacher_id = $1)
        AND ts.lesson_date >= $2::date
        AND ts.lesson_date < $3::date
        AND sp.account_id IS NOT NULL
      ORDER BY sp.account_id ASC;
    `;
    const rows = await this.executeQuery<QueryResultRow & { account_id: string }>(
      sql,
      [teacherId, fromDate, toDateExclusive],
      client
    );
    return rows.map((row) => row.account_id);
  }

  async lockUnscheduled1v1ForScheduling(
    studentProfileId: string,
    priceTierPoints: number | null,
    limit: number,
    client: PoolClient
  ): Promise<TimeslotRecord[]> {
    const params: unknown[] = [studentProfileId];
    let tierFilter = '';
    if (priceTierPoints !== null) {
      params.push(priceTierPoints);
      tierFilter = `AND price_tier_points = $${params.length}`;
    }
    params.push(limit);

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1
        AND status = 'UNSCHEDULED'
        AND slot_kind = 'ONE_ON_ONE'
        ${tierFilter}
      ORDER BY created_at ASC, id ASC
      LIMIT $${params.length}
      FOR UPDATE;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, params, client);
    return rows.map(mapRowToTimeslotRecord);
  }

  /**
   * FIFO-locks UNSCHEDULED 1v1 timeslots for Monitor/Admin cross-tier TEMP_1V1 scheduling,
   * preferring matching price_tier_points first and falling back FIFO across any remaining tiers.
   */
  async lockUnscheduled1v1ForTempCrossTier(
    studentProfileId: string,
    preferredPriceTierPoints: number | null,
    limit: number,
    client: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1
        AND status = 'UNSCHEDULED'
        AND slot_kind = 'ONE_ON_ONE'
      ORDER BY
        CASE WHEN $2::int IS NOT NULL AND price_tier_points = $2 THEN 0 ELSE 1 END ASC,
        created_at ASC,
        id ASC
      LIMIT $3
      FOR UPDATE;
    `;
    const rows = await this.executeQuery<TimeslotRow>(
      sql,
      [studentProfileId, preferredPriceTierPoints, limit],
      client
    );
    return rows.map(mapRowToTimeslotRecord);
  }

  async lockUnscheduledGroupByClassLimit(
    classId: string,
    limit: number,
    client: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND status = 'UNSCHEDULED'
        AND slot_kind = 'GROUP'
      ORDER BY created_at ASC, id ASC
      LIMIT $2
      FOR UPDATE;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [classId, limit], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  async lockUnscheduledByOrderId(
    orderId: string,
    client: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE order_id = $1
        AND status = 'UNSCHEDULED'
      ORDER BY created_at ASC, id ASC
      FOR UPDATE;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [orderId], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  async markScheduled(
    input: MarkTimeslotScheduledDbInput,
    client: PoolClient
  ): Promise<TimeslotRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'SCHEDULED',
          schedule_kind = $2,
          lesson_date = $3::date,
          slot_start_at = $4::time,
          slot_end_at = $5::time,
          lesson_start_at = $6,
          lesson_end_at = $7,
          original_teacher_id = $8,
          current_teacher_id = $9,
          actual_student_profile_id = $10,
          leave_state = 'NONE',
          schedule_batch_id = $11,
          updated_at = NOW()
      WHERE id = $1
        AND status = 'UNSCHEDULED'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TimeslotRow>(
      sql,
      [
        input.id,
        input.scheduleKind,
        input.lessonDate,
        input.slotStartAt,
        input.slotEndAt,
        input.lessonStartAt,
        input.lessonEndAt,
        input.originalTeacherId,
        input.currentTeacherId,
        input.actualStudentProfileId,
        input.scheduleBatchId,
      ],
      client
    );
    return row ? mapRowToTimeslotRecord(row) : null;
  }

  async unscheduleToPool(id: string, client: PoolClient): Promise<TimeslotRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'UNSCHEDULED',
          schedule_kind = NULL,
          lesson_date = NULL,
          slot_start_at = NULL,
          slot_end_at = NULL,
          lesson_start_at = NULL,
          lesson_end_at = NULL,
          original_teacher_id = NULL,
          current_teacher_id = NULL,
          actual_student_profile_id = NULL,
          leave_state = 'NONE',
          schedule_batch_id = NULL,
          updated_at = NOW()
      WHERE id = $1
        AND status = 'SCHEDULED'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TimeslotRow>(sql, [id], client);
    return row ? mapRowToTimeslotRecord(row) : null;
  }

  async findEarliestScheduledAtByClass(
    classId: string,
    client?: PoolClient
  ): Promise<Date | null> {
    const sql = `
      SELECT MIN(lesson_start_at) AS min_start
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND slot_kind = 'GROUP'
        AND status IN ('SCHEDULED', 'COMPLETED');
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { min_start: Date | string | null }>(
      sql,
      [classId],
      client
    );
    if (!row || !row.min_start) {
      return null;
    }
    return row.min_start instanceof Date ? row.min_start : new Date(row.min_start);
  }

  async hasStudent1v1Conflict(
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
      FROM ${this.fullTableName} t
      JOIN UNNEST($2::date[], $3::time[]) AS req(lesson_date, slot_start_at)
        ON t.lesson_date = req.lesson_date AND t.slot_start_at = req.slot_start_at
      WHERE t.actual_student_profile_id = $1
        AND t.slot_kind = 'ONE_ON_ONE'
        AND t.status = 'SCHEDULED'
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
   * Returns the matching SCHEDULED 1v1 lessons (same predicate as hasStudent1v1Conflict)
   * for a student against the requested (lessonDate, slotStartAt) pairs.
   */
  async findStudent1v1Conflicts(
    studentProfileId: string,
    slots: Array<{ lessonDate: string; slotStartAt: string }>,
    client?: PoolClient
  ): Promise<TimeslotRecord[]> {
    if (slots.length === 0) {
      return [];
    }
    const dates = slots.map((s) => s.lessonDate);
    const starts = slots.map((s) => s.slotStartAt);
    const sql = `
      SELECT *
      FROM ${this.fullTableName} t
      JOIN UNNEST($2::date[], $3::time[]) AS req(lesson_date, slot_start_at)
        ON t.lesson_date = req.lesson_date AND t.slot_start_at = req.slot_start_at
      WHERE t.actual_student_profile_id = $1
        AND t.slot_kind = 'ONE_ON_ONE'
        AND t.status = 'SCHEDULED'
      ORDER BY t.lesson_date ASC, t.slot_start_at ASC, t.id ASC;
    `;
    const rows = await this.executeQuery<TimeslotRow>(
      sql,
      [studentProfileId, dates, starts],
      client
    );
    return rows.map(mapRowToTimeslotRecord);
  }

  // =========================================================================
  // M3B Attendance, Leave & Substitution Methods
  // =========================================================================

  async findByIds(ids: string[], client?: PoolClient): Promise<TimeslotRecord[]> {
    if (ids.length === 0) {
      return [];
    }
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = ANY($1::text[])
      ORDER BY id ASC;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [ids], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  async findByIdsForUpdate(ids: string[], client: PoolClient): Promise<TimeslotRecord[]> {
    if (ids.length === 0) {
      return [];
    }
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = ANY($1::text[])
      ORDER BY id ASC
      FOR UPDATE;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [ids], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  async findTeacherScheduledOnDateForUpdate(
    teacherId: string,
    lessonDate: string,
    client: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE current_teacher_id = $1
        AND lesson_date = $2::date
        AND status = 'SCHEDULED'
      ORDER BY slot_start_at ASC, id ASC
      FOR UPDATE;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [teacherId, lessonDate], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  async updateLeaveState(
    id: string,
    leaveState: TimeslotLeaveState,
    client: PoolClient
  ): Promise<TimeslotRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET leave_state = $2,
          updated_at = NOW()
      WHERE id = $1
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TimeslotRow>(sql, [id, leaveState], client);
    return row ? mapRowToTimeslotRecord(row) : null;
  }

  async cancelScheduledByIds(
    ids: string[],
    reason: TimeslotCancelledReason,
    client: PoolClient
  ): Promise<TimeslotRecord[]> {
    if (ids.length === 0) {
      return [];
    }
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'CANCELLED',
          cancelled_reason = $2,
          leave_state = 'NONE',
          updated_at = NOW()
      WHERE id = ANY($1::text[])
        AND status = 'SCHEDULED'
      RETURNING *;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [ids, reason], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  async assignSubstituteTeacher(
    id: string,
    substituteTeacherId: string,
    client: PoolClient
  ): Promise<TimeslotRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET current_teacher_id = $2,
          leave_state = 'NONE',
          updated_at = NOW()
      WHERE id = $1
        AND status = 'SCHEDULED'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TimeslotRow>(
      sql,
      [id, substituteTeacherId],
      client
    );
    return row ? mapRowToTimeslotRecord(row) : null;
  }

  async restoreOriginalTeacher(
    id: string,
    leaveState: TimeslotLeaveState,
    client: PoolClient
  ): Promise<TimeslotRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET current_teacher_id = original_teacher_id,
          leave_state = $2,
          updated_at = NOW()
      WHERE id = $1
        AND status = 'SCHEDULED'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TimeslotRow>(sql, [id, leaveState], client);
    return row ? mapRowToTimeslotRecord(row) : null;
  }

  async rescheduleSameTeacher(
    input: {
      id: string;
      lessonDate: string;
      slotStartAt: string;
      slotEndAt: string;
      lessonStartAt: Date;
      lessonEndAt: Date;
      scheduleKind?: TimeslotScheduleKind;
    },
    client: PoolClient
  ): Promise<TimeslotRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET lesson_date = $2::date,
          slot_start_at = $3::time,
          slot_end_at = $4::time,
          lesson_start_at = $5,
          lesson_end_at = $6,
          schedule_kind = COALESCE($7, schedule_kind),
          current_teacher_id = original_teacher_id,
          leave_state = 'NONE',
          updated_at = NOW()
      WHERE id = $1
        AND status = 'SCHEDULED'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TimeslotRow>(
      sql,
      [
        input.id,
        input.lessonDate,
        input.slotStartAt,
        input.slotEndAt,
        input.lessonStartAt,
        input.lessonEndAt,
        input.scheduleKind ?? null,
      ],
      client
    );
    return row ? mapRowToTimeslotRecord(row) : null;
  }

  async changeActualStudent(
    id: string,
    actualStudentProfileId: string,
    transferNote: string | null,
    client: PoolClient
  ): Promise<TimeslotRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET actual_student_profile_id = $2,
          transfer_note = $3,
          updated_at = NOW()
      WHERE id = $1
        AND status = 'SCHEDULED'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TimeslotRow>(
      sql,
      [id, actualStudentProfileId, transferNote],
      client
    );
    return row ? mapRowToTimeslotRecord(row) : null;
  }

  async findExpiredPendingReassign1v1(
    now: Date,
    client?: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE slot_kind = 'ONE_ON_ONE'
        AND status = 'SCHEDULED'
        AND leave_state = 'PENDING_REASSIGN'
        AND lesson_end_at <= $1
      ORDER BY lesson_end_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [now], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  async findTeacherHistoryLessons(
    params: {
      teacherId: string;
      now: Date;
      startAt?: Date;
      endAt?: Date;
      studentProfileId?: string;
    },
    client?: PoolClient
  ): Promise<TimeslotRecord[]> {
    const conditions: string[] = [
      '(original_teacher_id = $1 OR current_teacher_id = $1)',
      'lesson_start_at < $2',
      "status IN ('SCHEDULED', 'COMPLETED', 'CANCELLED')",
    ];
    const values: unknown[] = [params.teacherId, params.now];

    if (params.startAt) {
      values.push(params.startAt);
      conditions.push(`lesson_start_at >= $${values.length}`);
    }
    if (params.endAt) {
      values.push(params.endAt);
      conditions.push(`lesson_start_at < $${values.length}`);
    }
    if (params.studentProfileId) {
      values.push(params.studentProfileId);
      conditions.push(`actual_student_profile_id = $${values.length}`);
    }

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE ${conditions.join(' AND ')}
      ORDER BY lesson_start_at DESC, id DESC;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, values, client);
    return rows.map(mapRowToTimeslotRecord);
  }

  async findTaughtBeforeTeacherIds(
    studentProfileId: string | null,
    classId: string | null,
    client?: PoolClient
  ): Promise<Set<string>> {
    if (!studentProfileId && !classId) {
      return new Set<string>();
    }
    const sql = studentProfileId
      ? `
        SELECT DISTINCT current_teacher_id AS teacher_id
        FROM ${this.fullTableName}
        WHERE actual_student_profile_id = $1
          AND status = 'COMPLETED'
          AND current_teacher_id IS NOT NULL;
      `
      : `
        SELECT DISTINCT current_teacher_id AS teacher_id
        FROM ${this.fullTableName}
        WHERE class_id = $1
          AND status = 'COMPLETED'
          AND current_teacher_id IS NOT NULL;
      `;
    const rows = await this.executeQuery<QueryResultRow & { teacher_id: string }>(
      sql,
      [studentProfileId ?? classId],
      client
    );
    return new Set(rows.map((r) => r.teacher_id));
  }

  async countWeeklyBookedByTeachers(
    teacherIds: string[],
    weekStartDate: string,
    weekEndDate: string,
    client?: PoolClient
  ): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (teacherIds.length === 0) {
      return counts;
    }
    const sql = `
      SELECT current_teacher_id AS teacher_id, COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE current_teacher_id = ANY($1::text[])
        AND status IN ('SCHEDULED', 'COMPLETED')
        AND lesson_date >= $2::date
        AND lesson_date <= $3::date
      GROUP BY current_teacher_id;
    `;
    const rows = await this.executeQuery<
      QueryResultRow & { teacher_id: string; cnt: number | string }
    >(sql, [teacherIds, weekStartDate, weekEndDate], client);
    for (const row of rows) {
      counts.set(row.teacher_id, Number(row.cnt));
    }
    return counts;
  }

  /**
   * Lists the class's remaining SCHEDULED group lessons, earliest lesson start first.
   */
  async listScheduledByClass(
    classId: string,
    client?: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND slot_kind = 'GROUP'
        AND status = 'SCHEDULED'
      ORDER BY lesson_start_at ASC NULLS LAST, id ASC;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [classId], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  async countScheduledByClass(classId: string, client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND status = 'SCHEDULED';
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [classId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Counts future `SCHEDULED` timeslots for a class (`lesson_start_at > NOW()`).
   * Archive guard: future scheduled lessons must be settled first.
   */
  async countFutureScheduledByClass(classId: string, client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND status = 'SCHEDULED'
        AND lesson_start_at > NOW();
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [classId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Counts started but uncompleted `SCHEDULED` timeslots for a class
   * (`lesson_start_at <= NOW()`). Archive/dissolve guard: started lessons must be settled.
   */
  async countStartedUnsettledByClass(classId: string, client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND status = 'SCHEDULED'
        AND lesson_start_at <= NOW();
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [classId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Counts `UNSCHEDULED` pool timeslots for a class. Archive guard: no unscheduled pool may remain.
   */
  async countUnscheduledByClass(classId: string, client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND status = 'UNSCHEDULED';
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [classId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Lists up to `limit` future `SCHEDULED` timeslot IDs for a class, oldest lesson first.
   */
  async listFutureScheduledIdsByClass(
    classId: string,
    limit: number,
    client?: PoolClient
  ): Promise<string[]> {
    const sql = `
      SELECT id
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND status = 'SCHEDULED'
        AND lesson_start_at > NOW()
      ORDER BY lesson_start_at ASC, id ASC
      LIMIT $2;
    `;
    const rows = await this.executeQuery<QueryResultRow & { id: string }>(
      sql,
      [classId, limit],
      client
    );
    return rows.map((row) => row.id);
  }

  /**
   * Lists up to `limit` started-but-uncompleted `SCHEDULED` timeslot IDs for a class.
   */
  async listStartedScheduledIdsByClass(
    classId: string,
    limit: number,
    client?: PoolClient
  ): Promise<string[]> {
    const sql = `
      SELECT id
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND status = 'SCHEDULED'
        AND lesson_start_at <= NOW()
      ORDER BY lesson_start_at ASC, id ASC
      LIMIT $2;
    `;
    const rows = await this.executeQuery<QueryResultRow & { id: string }>(
      sql,
      [classId, limit],
      client
    );
    return rows.map((row) => row.id);
  }

  /**
   * Counts `SCHEDULED` timeslots for a class whose `lesson_start_at` is NULL.
   * Archive guard catch-all: such rows evade both the future and started partitions.
   */
  async countScheduledWithNullStartByClass(
    classId: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND status = 'SCHEDULED'
        AND lesson_start_at IS NULL;
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [classId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Lists up to `limit` `SCHEDULED` timeslot IDs with NULL `lesson_start_at` for a class.
   */
  async listScheduledWithNullStartIdsByClass(
    classId: string,
    limit: number,
    client?: PoolClient
  ): Promise<string[]> {
    const sql = `
      SELECT id
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND status = 'SCHEDULED'
        AND lesson_start_at IS NULL
      ORDER BY created_at ASC, id ASC
      LIMIT $2;
    `;
    const rows = await this.executeQuery<QueryResultRow & { id: string }>(
      sql,
      [classId, limit],
      client
    );
    return rows.map((row) => row.id);
  }

  /**
   * Lists up to `limit` `UNSCHEDULED` pool timeslot IDs for a class.
   */
  async listUnscheduledIdsByClass(
    classId: string,
    limit: number,
    client?: PoolClient
  ): Promise<string[]> {
    const sql = `
      SELECT id
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND status = 'UNSCHEDULED'
      ORDER BY created_at ASC, id ASC
      LIMIT $2;
    `;
    const rows = await this.executeQuery<QueryResultRow & { id: string }>(
      sql,
      [classId, limit],
      client
    );
    return rows.map((row) => row.id);
  }

  /**
   * Batch aggregates UNSCHEDULED 1v1 timeslots per student grouped by orthogonal price_tier_points.
   */
  async listUnscheduledTierSummariesByStudents(
    studentIds: string[],
    client?: PoolClient
  ): Promise<Map<string, Record<number, number>>> {
    const summaries = new Map<string, Record<number, number>>();
    if (studentIds.length === 0) {
      return summaries;
    }

    const sql = `
      SELECT student_profile_id, price_tier_points, COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE student_profile_id = ANY($1::text[])
        AND status = 'UNSCHEDULED'
        AND slot_kind = 'ONE_ON_ONE'
        AND price_tier_points IS NOT NULL
      GROUP BY student_profile_id, price_tier_points;
    `;
    const rows = await this.executeQuery<
      QueryResultRow & {
        student_profile_id: string;
        price_tier_points: number | string;
        cnt: number | string;
      }
    >(sql, [studentIds], client);

    for (const row of rows) {
      const studentId = row.student_profile_id;
      const tierPoints = Number(row.price_tier_points);
      const count = Number(row.cnt);
      const existing = summaries.get(studentId) ?? {};
      existing[tierPoints] = count;
      summaries.set(studentId, existing);
    }

    return summaries;
  }

  /**
   * Batch aggregates remaining GROUP lesson counts per class ID:
   * UNSCHEDULED pool slots and SCHEDULED lessons.
   */
  async countLessonSummaryByClasses(
    classIds: string[],
    client?: PoolClient
  ): Promise<Map<string, { unscheduledCount: number; scheduledCount: number }>> {
    const summary = new Map<
      string,
      { unscheduledCount: number; scheduledCount: number }
    >();
    if (classIds.length === 0) {
      return summary;
    }

    const sql = `
      SELECT
        class_id,
        COUNT(*) FILTER (WHERE status = 'UNSCHEDULED')::int AS unscheduled_count,
        COUNT(*) FILTER (WHERE status = 'SCHEDULED')::int AS scheduled_count
      FROM ${this.fullTableName}
      WHERE class_id = ANY($1::text[])
        AND slot_kind = 'GROUP'
        AND status IN ('UNSCHEDULED', 'SCHEDULED')
      GROUP BY class_id;
    `;
    const rows = await this.executeQuery<
      QueryResultRow & {
        class_id: string;
        unscheduled_count: number | string;
        scheduled_count: number | string;
      }
    >(sql, [classIds], client);

    for (const row of rows) {
      summary.set(row.class_id, {
        unscheduledCount: Number(row.unscheduled_count),
        scheduledCount: Number(row.scheduled_count),
      });
    }
    return summary;
  }

  /**
   * Batch counts UNSCHEDULED GROUP timeslots per class ID.
   */
  async countUnscheduledByClasses(
    classIds: string[],
    client?: PoolClient
  ): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (classIds.length === 0) {
      return counts;
    }

    const sql = `
      SELECT class_id, COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE class_id = ANY($1::text[])
        AND status = 'UNSCHEDULED'
        AND slot_kind = 'GROUP'
      GROUP BY class_id;
    `;
    const rows = await this.executeQuery<
      QueryResultRow & { class_id: string; cnt: number | string }
    >(sql, [classIds], client);

    for (const row of rows) {
      counts.set(row.class_id, Number(row.cnt));
    }

    return counts;
  }

  /**
   * Checks whether a teacher has ever taught or covered a GROUP lesson in the given class.
   */
  async hasTeacherTaughtInClass(
    classId: string,
    teacherProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1 AS hit
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND slot_kind = 'GROUP'
        AND status IN ('SCHEDULED', 'COMPLETED')
        AND (original_teacher_id = $2 OR current_teacher_id = $2)
      LIMIT 1;
    `;
    const rows = await this.executeQuery<QueryResultRow>(sql, [classId, teacherProfileId], client);
    return rows.length > 0;
  }

  /**
   * Resolves the latest 1v1 funds-holder monitor info per student profile.
   */
  async findLastPaid1v1HoldersByStudents(
    studentProfileIds: string[],
    client?: PoolClient
  ): Promise<
    Map<
      string,
      {
        holderAccountId: string;
        holderMonitorProfileId: string | null;
        holderMonitorName: string | null;
      }
    >
  > {
    const result = new Map<
      string,
      {
        holderAccountId: string;
        holderMonitorProfileId: string | null;
        holderMonitorName: string | null;
      }
    >();
    if (studentProfileIds.length === 0) {
      return result;
    }

    const sql = `
      SELECT DISTINCT ON (ts.student_profile_id)
        ts.student_profile_id,
        ts.holder_account_id,
        mp.id AS holder_monitor_profile_id,
        mp.display_name AS holder_monitor_name
      FROM ${this.fullTableName} ts
      LEFT JOIN dream.monitor_profiles mp
        ON mp.account_id = ts.holder_account_id
        AND mp.deleted_at IS NULL
      WHERE ts.student_profile_id = ANY($1::text[])
        AND ts.slot_kind = 'ONE_ON_ONE'
      ORDER BY ts.student_profile_id, ts.created_at DESC, ts.id DESC;
    `;
    const rows = await this.executeQuery<
      QueryResultRow & {
        student_profile_id: string;
        holder_account_id: string;
        holder_monitor_profile_id: string | null;
        holder_monitor_name: string | null;
      }
    >(sql, [studentProfileIds], client);

    for (const row of rows) {
      result.set(row.student_profile_id, {
        holderAccountId: row.holder_account_id,
        holderMonitorProfileId: row.holder_monitor_profile_id ?? null,
        holderMonitorName: row.holder_monitor_name ?? null,
      });
    }
    return result;
  }

  async acquireSettlementTsAdvisoryLock(timeslotId: string, client: PoolClient): Promise<void> {
    const sql = "SELECT pg_advisory_xact_lock(hashtext('dream:settlement:ts:' || $1));";
    await this.executeQuery(sql, [timeslotId], client);
  }

  async lockTimeslotForSettlement(
    timeslotId: string,
    client: PoolClient
  ): Promise<TimeslotRecord | null> {
    await this.acquireSettlementTsAdvisoryLock(timeslotId, client);
    return this.findByIdForUpdate(timeslotId, client);
  }

  /**
   * Batch-counts the teacher's cycle lessons per linked student across both association paths:
   * 1) 1v1 lessons where the teacher is the original or current teacher;
   * 2) GROUP lessons of an ACTIVE class taught by the teacher, attributed to its ACTIVE members.
   * Only `SCHEDULED`/`COMPLETED` lessons inside `[cycleStartDate, cycleEndDateExclusive)` count.
   * Returns one aggregate row per student, so callers never issue per-student queries (no N+1).
   */
  async countTeacherStudentCycleLessons(
    teacherProfileId: string,
    cycleStartDate: string,
    cycleEndDateExclusive: string,
    client?: PoolClient
  ): Promise<Map<string, TeacherStudentCycleCounts>> {
    const counts = new Map<string, TeacherStudentCycleCounts>();

    const sql = `
      WITH teacher_cycle_lessons AS (
        SELECT
          ts.id,
          ts.status,
          ts.slot_kind,
          ts.student_profile_id,
          ts.actual_student_profile_id,
          ts.class_id
        FROM ${this.fullTableName} ts
        WHERE ts.lesson_date >= $2::date
          AND ts.lesson_date < $3::date
          AND ts.status IN ('SCHEDULED', 'COMPLETED')
          AND (
            (
              ts.slot_kind = 'ONE_ON_ONE'
              AND (ts.original_teacher_id = $1 OR ts.current_teacher_id = $1)
            )
            OR (
              ts.slot_kind = 'GROUP'
              AND EXISTS (
                SELECT 1
                FROM dream.classes c
                WHERE c.id = ts.class_id
                  AND c.teacher_profile_id = $1
                  AND c.status = 'ACTIVE'
                  AND c.deleted_at IS NULL
              )
            )
          )
      ),
      attributed AS (
        SELECT DISTINCT timeslot_id, student_profile_id, status
        FROM (
          SELECT
            tcl.id AS timeslot_id,
            linked.student_profile_id AS student_profile_id,
            tcl.status AS status
          FROM teacher_cycle_lessons tcl
          CROSS JOIN LATERAL (
            VALUES (tcl.student_profile_id), (tcl.actual_student_profile_id)
          ) AS linked(student_profile_id)
          WHERE tcl.slot_kind = 'ONE_ON_ONE'
            AND linked.student_profile_id IS NOT NULL

          UNION ALL

          SELECT
            tcl.id AS timeslot_id,
            cs.student_profile_id AS student_profile_id,
            tcl.status AS status
          FROM teacher_cycle_lessons tcl
          JOIN dream.class_students cs
            ON cs.class_id = tcl.class_id
           AND cs.status = 'ACTIVE'
          WHERE tcl.slot_kind = 'GROUP'
        ) attributed_rows
      )
      SELECT
        student_profile_id,
        COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed_count,
        COUNT(*) FILTER (WHERE status IN ('SCHEDULED', 'COMPLETED'))::int AS total_count
      FROM attributed
      GROUP BY student_profile_id;
    `;

    const rows = await this.executeQuery<
      QueryResultRow & {
        student_profile_id: string;
        completed_count: number | string;
        total_count: number | string;
      }
    >(sql, [teacherProfileId, cycleStartDate, cycleEndDateExclusive], client);

    for (const row of rows) {
      counts.set(row.student_profile_id, {
        completedCount: Number(row.completed_count),
        totalCount: Number(row.total_count),
      });
    }
    return counts;
  }

  /**
   * Resolves the distinct UNBOUND (trial-unclaimed) actual attendees of the given
   * just-closed timeslots. Used by the daily close batch to stamp trial settlement.
   * `COALESCE(actual_student_profile_id, student_profile_id)` is deliberate: when a 1v1 lesson
   * was reassigned, only the actual attendee is settled; the original non-attending student must
   * not have its 30-day trial expiry postponed.
   */
  async findTrialStudentProfileIdsByTimeslotIds(
    timeslotIds: string[],
    client?: PoolClient
  ): Promise<string[]> {
    if (timeslotIds.length === 0) {
      return [];
    }

    const sql = `
      SELECT DISTINCT sp.id AS student_profile_id
      FROM ${this.fullTableName} ts
      JOIN dream.student_profiles sp
        ON sp.id = COALESCE(ts.actual_student_profile_id, ts.student_profile_id)
       AND sp.status = 'UNBOUND'
       AND sp.deleted_at IS NULL
      WHERE ts.id = ANY($1::text[]);
    `;

    const rows = await this.executeQuery<QueryResultRow & { student_profile_id: string }>(
      sql,
      [timeslotIds],
      client
    );
    return rows.map((row) => row.student_profile_id);
  }

  async closeCompletedLessonsForDate(lessonDate: string, client: PoolClient): Promise<string[]> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'COMPLETED',
          completed_at = NOW(),
          updated_at = NOW()
      WHERE lesson_date = $1::date
        AND status = 'SCHEDULED'
        AND leave_state = 'NONE'
      RETURNING id;
    `;
    const rows = await this.executeQuery<QueryResultRow & { id: string }>(
      sql,
      [lessonDate],
      client
    );
    return rows.map((row) => row.id);
  }

  async markCancelledAnomalyRollback(
    timeslotId: string,
    client: PoolClient
  ): Promise<TimeslotRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'CANCELLED',
          cancelled_reason = 'ABNORMAL_ROLLBACK',
          updated_at = NOW()
      WHERE id = $1
        AND status = 'COMPLETED'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TimeslotRow>(sql, [timeslotId], client);
    return row ? mapRowToTimeslotRecord(row) : null;
  }

  async findCompletedUnpackedForTransfer(
    weekStartDate: string,
    weekEndDate: string,
    client: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT ts.*
      FROM ${this.fullTableName} ts
      WHERE ts.status = 'COMPLETED'
        AND ts.lesson_date >= $1::date
        AND ts.lesson_date <= $2::date
        AND NOT EXISTS (
          SELECT 1
          FROM dream.transfer_order_items toi
          JOIN dream.transfer_orders t ON t.id = toi.transfer_order_id
          WHERE toi.timeslot_id = ts.id
            AND toi.is_active_binding = TRUE
            AND t.status <> 'VOIDED'
        )
      ORDER BY ts.id ASC;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [weekStartDate, weekEndDate], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  async findResignationPackableByHolder(
    holderAccountId: string,
    client: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT ts.*
      FROM ${this.fullTableName} ts
      WHERE ts.holder_account_id = $1
        AND (
          ts.status IN ('UNSCHEDULED', 'SCHEDULED')
          OR (
            ts.status = 'COMPLETED'
            AND NOT EXISTS (
              SELECT 1
              FROM dream.transfer_order_items toi
              JOIN dream.transfer_orders t ON t.id = toi.transfer_order_id
              WHERE toi.timeslot_id = ts.id
                AND toi.is_active_binding = TRUE
                AND t.status <> 'VOIDED'
            )
          )
        )
      ORDER BY ts.id ASC;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [holderAccountId], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  async rebindHolderAndHandoverOrder(
    timeslotIds: string[],
    newHolderAccountId: string,
    handoverTransferOrderId: string,
    client: PoolClient
  ): Promise<number> {
    if (timeslotIds.length === 0) {
      return 0;
    }
    const sql = `
      UPDATE ${this.fullTableName}
      SET holder_account_id = $2,
          handover_transfer_order_id = $3,
          updated_at = NOW()
      WHERE id = ANY($1::text[])
        AND status IN ('UNSCHEDULED', 'SCHEDULED')
      RETURNING id;
    `;
    const rows = await this.executeQuery<QueryResultRow & { id: string }>(
      sql,
      [timeslotIds, newHolderAccountId, handoverTransferOrderId],
      client
    );
    return rows.length;
  }

  async findCompletedForSalaryWeek(
    weekStartDate: string,
    weekEndDate: string,
    client: PoolClient
  ): Promise<TimeslotRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE status = 'COMPLETED'
        AND lesson_date >= $1::date
        AND lesson_date <= $2::date
        AND current_teacher_id IS NOT NULL
      ORDER BY id ASC;
    `;
    const rows = await this.executeQuery<TimeslotRow>(sql, [weekStartDate, weekEndDate], client);
    return rows.map(mapRowToTimeslotRecord);
  }

  /**
   * Checks whether a teacher (original or current) has a SCHEDULED 1v1 lesson of the given
   * schedule kind on or after the provided UTC+8 date.
   */
  async hasScheduledTeacherLessonFromDate(
    teacherId: string,
    scheduleKind: TimeslotScheduleKind,
    fromDate: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE slot_kind = 'ONE_ON_ONE'
        AND schedule_kind = $2
        AND status = 'SCHEDULED'
        AND lesson_date >= $3::date
        AND (original_teacher_id = $1 OR current_teacher_id = $1)
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [teacherId, scheduleKind, fromDate],
      client
    );
    return Boolean(row);
  }

  /**
   * Checks whether a group class still has an unfinished schedule: any UNSCHEDULED GROUP
   * timeslot, or a SCHEDULED GROUP timeslot on or after the provided UTC+8 date.
   */
  async hasBlockingGroupTsByClass(
    classId: string,
    fromDate: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND slot_kind = 'GROUP'
        AND status IN ('UNSCHEDULED', 'SCHEDULED')
        AND (status = 'UNSCHEDULED' OR lesson_date >= $2::date)
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [classId, fromDate],
      client
    );
    return Boolean(row);
  }

  async hasBlockingTimeslotsForMonitorResign(
    holderAccountId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} ts
      WHERE ts.holder_account_id = $1
        AND (
          ts.status IN ('UNSCHEDULED', 'SCHEDULED')
          OR (
            ts.status = 'COMPLETED'
            AND NOT EXISTS (
              SELECT 1
              FROM dream.transfer_order_items toi
              JOIN dream.transfer_orders t ON t.id = toi.transfer_order_id
              WHERE toi.timeslot_id = ts.id
                AND toi.is_active_binding = TRUE
                AND t.status = 'COMPLETED_DEPOSITED'
            )
          )
        )
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(sql, [holderAccountId], client);
    return Boolean(row);
  }

  /**
   * Batch finds upcoming SCHEDULED 1v1 and group lessons for the given students and classes.
   */
  async findUpcomingLessonsForStudents(
    studentProfileIds: string[],
    classIds: string[],
    fromUtc8Iso: string,
    client?: PoolClient
  ): Promise<ParentUpcomingLessonRowRecord[]> {
    if (studentProfileIds.length === 0 && classIds.length === 0) {
      return [];
    }

    const sql = `
      SELECT
        ts.id,
        ts.slot_kind,
        COALESCE(ts.actual_student_profile_id, cs.student_profile_id) AS resolved_student_profile_id,
        ts.class_id,
        c.name AS class_name,
        ts.lesson_date,
        ts.slot_start_at,
        ts.slot_end_at,
        ts.lesson_start_at,
        ts.lesson_end_at,
        COALESCE(ts.current_teacher_id, ts.original_teacher_id) AS teacher_id,
        COALESCE(tp.display_name, '') AS teacher_display_name,
        tp.classin_qr_key AS teacher_classin_qr_key,
        COALESCE(c.monitor_profile_id, tp.monitor_profile_id) AS monitor_profile_id,
        mp.wechat_qr_key AS monitor_wechat_qr_key,
        ts.leave_state
      FROM ${this.fullTableName} ts
      LEFT JOIN dream.class_students cs
        ON ts.slot_kind = 'GROUP'
       AND cs.class_id = ts.class_id
       AND cs.status = 'ACTIVE'
       AND cs.student_profile_id = ANY($1::varchar[])
      LEFT JOIN dream.classes c
        ON c.id = ts.class_id
       AND c.deleted_at IS NULL
      LEFT JOIN dream.teacher_profiles tp
        ON tp.id = COALESCE(ts.current_teacher_id, ts.original_teacher_id)
       AND tp.deleted_at IS NULL
      LEFT JOIN dream.monitor_profiles mp
        ON mp.id = COALESCE(c.monitor_profile_id, tp.monitor_profile_id)
       AND mp.deleted_at IS NULL
      WHERE ts.status = 'SCHEDULED'
        AND ts.lesson_start_at >= $3::timestamptz
        AND (
          (ts.slot_kind = 'ONE_ON_ONE' AND ts.actual_student_profile_id = ANY($1::varchar[]))
          OR (ts.slot_kind = 'GROUP' AND ts.class_id = ANY($2::varchar[]) AND cs.student_profile_id IS NOT NULL)
        )
      ORDER BY ts.lesson_start_at ASC, ts.id ASC
      LIMIT 50;
    `;

    const rows = await this.executeQuery<
      QueryResultRow & {
        id: string;
        slot_kind: TimeslotKind;
        resolved_student_profile_id: string;
        class_id: string | null;
        class_name: string | null;
        lesson_date: Date | string;
        slot_start_at: string;
        slot_end_at: string;
        lesson_start_at: Date | string;
        lesson_end_at: Date | string | null;
        teacher_id: string;
        teacher_display_name: string;
        teacher_classin_qr_key: string | null;
        monitor_profile_id: string | null;
        monitor_wechat_qr_key: string | null;
        leave_state: TimeslotLeaveState;
      }
    >(sql, [studentProfileIds, classIds, fromUtc8Iso], client);

    return rows.map((row) => ({
      id: row.id,
      slotKind: row.slot_kind,
      studentProfileId: row.resolved_student_profile_id,
      studentNickname: '',
      classId: row.class_id ?? null,
      className: row.class_name ?? null,
      lessonDate: normalizeDateOnly(row.lesson_date) ?? '',
      slotStartAt: normalizeTimeHm(row.slot_start_at) ?? '',
      slotEndAt: normalizeTimeHm(row.slot_end_at) ?? '',
      lessonStartAt:
        row.lesson_start_at instanceof Date ? row.lesson_start_at : new Date(row.lesson_start_at),
      lessonEndAt: parseOptionalTimestamp(row.lesson_end_at),
      teacherId: row.teacher_id ?? '',
      teacherDisplayName: row.teacher_display_name,
      teacherClassinQrKey: row.teacher_classin_qr_key ?? null,
      monitorProfileId: row.monitor_profile_id ?? null,
      monitorWechatQrKey: row.monitor_wechat_qr_key ?? null,
      leaveState: row.leave_state ?? 'NONE',
    }));
  }

  /**
   * Lists teacher dashboard slots within a UTC+8 date range with total count.
   */
  async findTeacherDashboardSlots(
    params: {
      teacherProfileId: string;
      status: 'SCHEDULED' | 'COMPLETED';
      fromDate: string;
      toDate: string;
      order: 'ASC' | 'DESC';
      limit: number;
      offset: number;
    },
    client?: PoolClient
  ): Promise<{ rows: TeacherDashboardSlotRowRecord[]; total: number }> {
    const safeLimit = Math.min(Math.max(1, Math.floor(params.limit)), 50);
    const safeOffset = Math.max(0, Math.floor(params.offset));
    const orderSql = params.order === 'DESC' ? 'DESC' : 'ASC';

    const countSql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName} ts
      WHERE ts.current_teacher_id = $1
        AND ts.status = $2
        AND ts.lesson_date >= $3::date
        AND ts.lesson_date <= $4::date;
    `;

    const dataSql = `
      SELECT
        ts.id,
        ts.slot_kind,
        ts.status,
        ts.actual_student_profile_id,
        ts.class_id,
        COALESCE(sp.nickname, '') AS student_nickname,
        COALESCE(sp.student_note, '') AS student_note,
        ts.lesson_date,
        ts.slot_start_at,
        ts.slot_end_at,
        ts.original_teacher_id,
        ts.current_teacher_id
      FROM ${this.fullTableName} ts
      LEFT JOIN dream.student_profiles sp
        ON sp.id = ts.actual_student_profile_id
       AND sp.deleted_at IS NULL
      WHERE ts.current_teacher_id = $1
        AND ts.status = $2
        AND ts.lesson_date >= $3::date
        AND ts.lesson_date <= $4::date
      ORDER BY ts.lesson_date ${orderSql}, ts.slot_start_at ${orderSql}, ts.id ${orderSql}
      LIMIT $5 OFFSET $6;
    `;

    const baseParams = [params.teacherProfileId, params.status, params.fromDate, params.toDate];
    const [countRow, rows] = await Promise.all([
      this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(countSql, baseParams, client),
      this.executeQuery<
        QueryResultRow & {
          id: string;
          slot_kind: TimeslotKind;
          status: TimeslotStatus;
          actual_student_profile_id: string | null;
          class_id: string | null;
          student_nickname: string;
          student_note: string;
          lesson_date: Date | string;
          slot_start_at: string;
          slot_end_at: string;
          original_teacher_id: string | null;
          current_teacher_id: string | null;
        }
      >(dataSql, [...baseParams, safeLimit, safeOffset], client),
    ]);

    return {
      total: Number(countRow?.cnt ?? 0),
      rows: rows.map((row) => ({
        id: row.id,
        slotKind: row.slot_kind,
        status: row.status,
        studentProfileId: row.actual_student_profile_id ?? null,
        classId: row.class_id ?? null,
        studentNickname: row.student_nickname,
        studentNote: row.student_note ?? '',
        className: null,
        lessonDate: normalizeDateOnly(row.lesson_date) ?? '',
        slotStartAt: normalizeTimeHm(row.slot_start_at) ?? '',
        slotEndAt: normalizeTimeHm(row.slot_end_at) ?? '',
        originalTeacherId: row.original_teacher_id ?? null,
        currentTeacherId: row.current_teacher_id ?? null,
      })),
    };
  }

  /**
   * Counts completed and effective (SCHEDULED + COMPLETED) slots for current and last week.
   */
  async countTeacherWeeklySummary(
    teacherProfileId: string,
    currentWeekStart: string,
    currentWeekEnd: string,
    lastWeekStart: string,
    lastWeekEnd: string,
    client?: PoolClient
  ): Promise<TeacherWeeklySummaryCounts> {
    const sql = `
      SELECT
        COUNT(*) FILTER (
          WHERE status = 'COMPLETED' AND lesson_date >= $2::date AND lesson_date <= $3::date
        )::int AS current_completed,
        COUNT(*) FILTER (
          WHERE status IN ('SCHEDULED', 'COMPLETED') AND lesson_date >= $2::date AND lesson_date <= $3::date
        )::int AS current_effective,
        COUNT(*) FILTER (
          WHERE status = 'COMPLETED' AND lesson_date >= $4::date AND lesson_date <= $5::date
        )::int AS last_completed,
        COUNT(*) FILTER (
          WHERE status IN ('SCHEDULED', 'COMPLETED') AND lesson_date >= $4::date AND lesson_date <= $5::date
        )::int AS last_effective
      FROM ${this.fullTableName}
      WHERE current_teacher_id = $1
        AND status IN ('SCHEDULED', 'COMPLETED')
        AND lesson_date >= LEAST($2::date, $4::date)
        AND lesson_date <= GREATEST($3::date, $5::date);
    `;

    const row = await this.executeQuerySingle<
      QueryResultRow & {
        current_completed: number | string;
        current_effective: number | string;
        last_completed: number | string;
        last_effective: number | string;
      }
    >(sql, [teacherProfileId, currentWeekStart, currentWeekEnd, lastWeekStart, lastWeekEnd], client);

    return {
      currentCompleted: Number(row?.current_completed ?? 0),
      currentEffective: Number(row?.current_effective ?? 0),
      lastCompleted: Number(row?.last_completed ?? 0),
      lastEffective: Number(row?.last_effective ?? 0),
    };
  }

  /**
   * Lists booked (SCHEDULED) timeslots for parent assets-and-bills view.
   */
  async findBookedTimeslotsByStudents(
    studentProfileIds: string[],
    fromDate: string,
    limit = 50,
    client?: PoolClient
  ): Promise<ParentBookedTimeslotRecord[]> {
    if (studentProfileIds.length === 0) {
      return [];
    }
    const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 100);

    const sql = `
      SELECT
        ts.id AS ts_id,
        COALESCE(ts.actual_student_profile_id, cs.student_profile_id) AS resolved_student_profile_id,
        ts.lesson_date,
        ts.slot_start_at,
        ts.slot_end_at,
        COALESCE(ts.current_teacher_id, ts.original_teacher_id) AS teacher_id,
        ts.slot_kind,
        ts.status
      FROM ${this.fullTableName} ts
      LEFT JOIN dream.class_students cs
        ON ts.slot_kind = 'GROUP'
       AND cs.class_id = ts.class_id
       AND cs.status = 'ACTIVE'
       AND cs.student_profile_id = ANY($1::varchar[])
      WHERE ts.status = 'SCHEDULED'
        AND ts.lesson_date >= $2::date
        AND (
          (ts.slot_kind = 'ONE_ON_ONE' AND ts.actual_student_profile_id = ANY($1::varchar[]))
          OR (ts.slot_kind = 'GROUP' AND cs.student_profile_id IS NOT NULL)
        )
      ORDER BY ts.lesson_date ASC, ts.slot_start_at ASC, ts.id ASC
      LIMIT $3;
    `;

    const rows = await this.executeQuery<
      QueryResultRow & {
        ts_id: string;
        resolved_student_profile_id: string;
        lesson_date: Date | string;
        slot_start_at: string;
        slot_end_at: string;
        teacher_id: string;
        slot_kind: TimeslotKind;
        status: string;
      }
    >(sql, [studentProfileIds, fromDate, safeLimit], client);

    return rows.map((row) => ({
      tsId: row.ts_id,
      studentProfileId: row.resolved_student_profile_id,
      studentNickname: '',
      lessonDate: normalizeDateOnly(row.lesson_date) ?? '',
      startTime: normalizeTimeHm(row.slot_start_at) ?? '',
      endTime: normalizeTimeHm(row.slot_end_at) ?? '',
      teacherId: row.teacher_id ?? '',
      teacherDisplayName: '',
      kind: row.slot_kind === 'GROUP' ? 'group_class' : '1v1',
      status: row.status,
    }));
  }

  /**
   * Batch-lists future SCHEDULED GROUP timeslots for the given class IDs to build schedule summaries.
   * Note: `dream.timeslots` has no `deleted_at` column.
   */
  async listFutureScheduledGroupSlotsByClassIds(
    classIds: string[],
    client?: PoolClient
  ): Promise<FutureScheduledGroupSlotRowRecord[]> {
    if (classIds.length === 0) {
      return [];
    }

    const sql = `
      SELECT class_id, lesson_date, slot_start_at, slot_end_at, lesson_start_at
      FROM ${this.fullTableName}
      WHERE class_id = ANY($1::text[])
        AND slot_kind = 'GROUP'
        AND status = 'SCHEDULED'
        AND lesson_start_at >= NOW()
      ORDER BY class_id ASC, lesson_date ASC, slot_start_at ASC, id ASC;
    `;

    const rows = await this.executeQuery<
      QueryResultRow & {
        class_id: string;
        lesson_date: Date | string;
        slot_start_at: string;
        slot_end_at: string;
        lesson_start_at: Date | string;
      }
    >(sql, [classIds], client);

    return rows.map((row) => ({
      classId: row.class_id,
      lessonDate: normalizeDateOnly(row.lesson_date) ?? '',
      slotStartAt: normalizeTimeHm(row.slot_start_at) ?? '',
      slotEndAt: normalizeTimeHm(row.slot_end_at) ?? '',
      lessonStartAt:
        row.lesson_start_at instanceof Date ? row.lesson_start_at : new Date(row.lesson_start_at),
    }));
  }

  /**
   * Checks whether any of the given students has a SCHEDULED or COMPLETED timeslot
   * as either the assigned student or the actual (transferred) student.
   * Single-table probe used by ParentBrowseGateService.
   */
  async hasScheduledOrCompletedByStudentIds(
    studentProfileIds: string[],
    client?: PoolClient
  ): Promise<boolean> {
    if (studentProfileIds.length === 0) {
      return false;
    }
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE status IN ('SCHEDULED', 'COMPLETED')
        AND (
          student_profile_id = ANY($1::varchar[])
          OR actual_student_profile_id = ANY($1::varchar[])
        )
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(sql, [studentProfileIds], client);
    return Boolean(row);
  }

  /**
   * Lists timeslot IDs associated with the given students (assigned or actual), ordered by recency.
   * Single-table probe used by ParentBrowseGateService for historical schedule log fallback.
   */
  async findIdsByStudentIds(
    studentProfileIds: string[],
    limit: number = 500,
    client?: PoolClient
  ): Promise<string[]> {
    if (studentProfileIds.length === 0) {
      return [];
    }
    const safeLimit = Math.max(1, Math.trunc(limit));
    const sql = `
      SELECT id
      FROM ${this.fullTableName}
      WHERE student_profile_id = ANY($1::varchar[])
         OR actual_student_profile_id = ANY($1::varchar[])
      ORDER BY updated_at DESC, id DESC
      LIMIT $2;
    `;
    const rows = await this.executeQuery<QueryResultRow & { id: string }>(
      sql,
      [studentProfileIds, safeLimit],
      client
    );
    return rows.map((row) => row.id);
  }

  /**
   * Checks whether any timeslot references the teacher (all-time, any status)
   * as either original or current teacher. Used by inactive teacher deletion guard.
   */
  async existsAnyByTeacherId(teacherId: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE original_teacher_id = $1
         OR current_teacher_id = $1
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(sql, [teacherId], client);
    return Boolean(row);
  }
}
