/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';

export interface LessonAggregateRow extends QueryResultRow {
  holder_account_id: string;
  current_teacher_id: string | null;
  original_teacher_id: string | null;
  slot_kind: 'ONE_ON_ONE' | 'GROUP';
  schedule_kind: 'FIXED' | 'TEMP' | null;
  status: 'COMPLETED' | 'CANCELLED';
  cancelled_reason: string | null;
  extra_prep_fee_points: number;
  has_teacher_rollback_anomaly: boolean;
  is_trial_student_lesson: boolean;
  lesson_count: string;
  total_points_sum: string;
}

export interface LateChangeAggregateRow extends QueryResultRow {
  holder_account_id: string;
  original_teacher_id: string | null;
  time_window_bucket: 'UNDER_3H' | 'H3_TO_24H' | 'OVER_24H';
  change_count: string;
}

export interface StudentLessonActivityRow extends QueryResultRow {
  student_profile_id: string;
  is_trial_lesson: boolean;
  first_completed_date: Date | string | null;
  claimed_at: Date | string | null;
}

export interface RenewalAggregateRow extends QueryResultRow {
  holder_account_id: string;
  renewal_generated_count: string;
  renewal_paid_count: string;
  renewal_pending_count?: string;
}

export interface TeacherAttendanceAggregateRow extends QueryResultRow {
  teacher_id: string | null;
  record_domain: 'TEACHER' | 'STUDENT';
  anomaly_type: string;
  time_window_bucket: 'UNDER_3H' | 'H3_TO_24H' | 'OVER_24H';
  is_irregular_counted: boolean;
  anomaly_count: string;
}

export interface TeacherNormalAttendanceRow extends QueryResultRow {
  current_teacher_id: string;
  completed_count: string;
  normal_attendance_count: string;
}

export interface ClassAggregateRow extends QueryResultRow {
  class_id: string;
  monitor_profile_id: string;
  teacher_profile_id: string | null;
  max_students: number;
  status: string;
  active_bound_count: string;
  completed_count: string;
  unscheduled_count: string;
}

export interface FinancePurchaseAggregateRow extends QueryResultRow {
  holder_account_id: string;
  order_kind: 'ONE_ON_ONE' | 'GROUP';
  source: 'MANUAL' | 'AUTO_RENEWAL' | 'QUICK_BOOKING' | 'PRE_SCHEDULED';
  is_trial_at_paid: boolean;
  received_points_sum: string;
}

export interface FinanceDeductionAggregateRow extends QueryResultRow {
  holder_account_id: string;
  deduction_lessons_sum: string;
  deduction_points_sum: string;
}

export interface FinanceTransferAggregateRow extends QueryResultRow {
  holder_account_id: string;
  transfer_due_points_sum: string;
  transfer_deposited_points_sum: string;
  unsettled_count: string;
}

export interface FinanceSalaryAggregateRow extends QueryResultRow {
  teacher_id: string;
  trial_total_points_sum: string;
  covered_lessons_count: string;
  covered_consumed_points_sum?: string;
  unpaid_report_count: string;
  report_count: string;
}

export interface TeacherOpenSlotsSnapshotRow {
  teacherProfileId: string;
  band1: number;
  band2: number;
  band3: number;
  todayOpenSlots: number;
}

export interface DailySnapshotData {
  unscheduledPool: Array<{
    holderAccountId: string;
    unscheduled1v1Count: number;
    unscheduledGroupCount: number;
    unconsumedLessons: number;
    unconsumedPoints: number;
  }>;
  renewalHoldCounts: Array<{
    holderAccountId: string;
    holdCount: number;
  }>;
  sleepingStudentIds: string[];
  unclaimedTrialIds: string[];
  unclaimedTrialExpiringIds: string[];
  overdueTransferPoints: Array<{
    holderAccountId: string;
    overduePoints: number;
  }>;
  activeClasses: Array<{
    classId: string;
    monitorProfileId: string;
    boundCount: number;
    maxStudents: number;
    unscheduledCount: number;
  }>;
}

/**
 * Strictly read-only aggregation mapper for Operations Reports.
 * Contains zero write statements against any table.
 */
export class ReportSourceMapper extends BaseMapper<QueryResultRow> {
  protected readonly tableName = 'timeslots';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Applies local statement and lock timeouts inside an active transaction.
   */
  async setStatementTimeouts(
    client: PoolClient,
    statementMs: number = 10000,
    lockMs: number = 2000
  ): Promise<void> {
    const safeStatementMs = Math.max(100, Math.trunc(statementMs));
    const safeLockMs = Math.max(100, Math.trunc(lockMs));
    await client.query(`SET LOCAL statement_timeout = ${safeStatementMs};`);
    await client.query(`SET LOCAL lock_timeout = ${safeLockMs};`);
  }

  /**
   * Checks whether any scheduled non-leave lessons remain unclosed for the given UTC+8 date.
   */
  async hasPendingScheduledLessonsForDate(
    lessonDate: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT EXISTS (
        SELECT 1
        FROM dream.timeslots t
        WHERE t.lesson_date = $1::date
          AND t.status = 'SCHEDULED'
          AND t.leave_state = 'NONE'
      ) AS has_pending;
    `;
    const row = await this.executeQuerySingle<{ has_pending: boolean }>(sql, [lessonDate], client);
    return Boolean(row?.has_pending);
  }

  /**
   * Verifies that all three Operations Report tables exist in the `dream` schema.
   */
  async checkTablesReady(client?: PoolClient): Promise<boolean> {
    const sql = `
      SELECT
        to_regclass('dream.report_periods') IS NOT NULL AS periods_ok,
        to_regclass('dream.report_metric_facts') IS NOT NULL AS facts_ok,
        to_regclass('dream.report_job_steps') IS NOT NULL AS steps_ok;
    `;
    const row = await this.executeQuerySingle<{
      periods_ok: boolean;
      facts_ok: boolean;
      steps_ok: boolean;
    }>(sql, [], client);
    return Boolean(row?.periods_ok && row?.facts_ok && row?.steps_ok);
  }

  /**
   * Aggregates completed and abnormally rolled-back lessons within `[startDate, endDate]`.
   */
  async findLessonAggregates(
    startDate: string,
    endDate: string,
    client?: PoolClient
  ): Promise<{ lessons: LessonAggregateRow[]; lateChanges: LateChangeAggregateRow[] }> {
    const lessonsSql = `
      SELECT
        t.holder_account_id,
        t.current_teacher_id,
        t.original_teacher_id,
        t.slot_kind,
        t.schedule_kind,
        t.status,
        t.cancelled_reason,
        t.extra_prep_fee_points,
        EXISTS (
          SELECT 1
          FROM dream.attendance_anomalies aa
          WHERE aa.timeslot_id = t.id
            AND aa.anomaly_type = 'ANOMALY_REFUND_TEACHER'
            AND aa.status = 'ACTIVE'
        ) AS has_teacher_rollback_anomaly,
        (
          t.slot_kind = 'ONE_ON_ONE'
          AND sp.id IS NOT NULL
          AND (sp.claimed_at IS NULL OR sp.claimed_at > COALESCE(t.completed_at, t.lesson_end_at))
        ) AS is_trial_student_lesson,
        COUNT(*)::text AS lesson_count,
        COALESCE(SUM(t.total_points), 0)::text AS total_points_sum
      FROM dream.timeslots t
      LEFT JOIN dream.student_profiles sp
        ON sp.id = t.actual_student_profile_id
      WHERE t.lesson_date >= $1::date
        AND t.lesson_date <= $2::date
        AND (
          t.status = 'COMPLETED'
          OR (t.status = 'CANCELLED' AND t.cancelled_reason = 'ABNORMAL_ROLLBACK')
        )
      GROUP BY
        t.holder_account_id,
        t.current_teacher_id,
        t.original_teacher_id,
        t.slot_kind,
        t.schedule_kind,
        t.status,
        t.cancelled_reason,
        t.extra_prep_fee_points,
        has_teacher_rollback_anomaly,
        is_trial_student_lesson;
    `;

    const lateChangesSql = `
      SELECT
        t.holder_account_id,
        t.original_teacher_id,
        aa.time_window_bucket,
        COUNT(*)::text AS change_count
      FROM dream.attendance_anomalies aa
      INNER JOIN dream.timeslots t
        ON t.id = aa.timeslot_id
      WHERE aa.status = 'ACTIVE'
        AND aa.record_domain = 'STUDENT'
        AND aa.anomaly_type IN ('STUDENT_UNDER_3H_CHANGE', 'STUDENT_SAME_DAY_LEAVE')
        AND t.lesson_date >= $1::date
        AND t.lesson_date <= $2::date
      GROUP BY t.holder_account_id, t.original_teacher_id, aa.time_window_bucket;
    `;

    const [lessons, lateChanges] = await Promise.all([
      this.executeQuery<LessonAggregateRow>(lessonsSql, [startDate, endDate], client),
      this.executeQuery<LateChangeAggregateRow>(lateChangesSql, [startDate, endDate], client),
    ]);

    return { lessons, lateChanges };
  }

  /**
   * Aggregates student attendance, trial conversions, and auto-renewal order counts for `[startDate, endDate]`.
   */
  async findStudentAggregates(
    startDate: string,
    endDate: string,
    client?: PoolClient
  ): Promise<{
    activities: StudentLessonActivityRow[];
    convertedStudentIds: string[];
    renewals: RenewalAggregateRow[];
  }> {
    const activitiesSql = `
      WITH period_students AS (
        SELECT DISTINCT
          t.actual_student_profile_id AS student_profile_id,
          BOOL_OR(
            sp.claimed_at IS NULL
            OR sp.claimed_at > COALESCE(t.completed_at, t.lesson_end_at)
          ) AS is_trial_lesson
        FROM dream.timeslots t
        INNER JOIN dream.student_profiles sp
          ON sp.id = t.actual_student_profile_id
        WHERE t.slot_kind = 'ONE_ON_ONE'
          AND t.status = 'COMPLETED'
          AND t.lesson_date >= $1::date
          AND t.lesson_date <= $2::date
        GROUP BY t.actual_student_profile_id
        UNION
        SELECT DISTINCT
          cs.student_profile_id,
          FALSE AS is_trial_lesson
        FROM dream.timeslots t
        INNER JOIN dream.class_students cs
          ON cs.class_id = t.class_id
         AND cs.bound_at <= t.lesson_end_at
         AND (cs.unbound_at IS NULL OR cs.unbound_at >= t.lesson_start_at)
        WHERE t.slot_kind = 'GROUP'
          AND t.status = 'COMPLETED'
          AND t.lesson_date >= $1::date
          AND t.lesson_date <= $2::date
      ),
      all_completed_dates AS (
        SELECT
          t_1v1.actual_student_profile_id AS student_profile_id,
          t_1v1.lesson_date
        FROM dream.timeslots t_1v1
        WHERE t_1v1.slot_kind = 'ONE_ON_ONE'
          AND t_1v1.status = 'COMPLETED'
          AND t_1v1.actual_student_profile_id IS NOT NULL
        UNION ALL
        SELECT
          cs_all.student_profile_id,
          t_grp.lesson_date
        FROM dream.timeslots t_grp
        INNER JOIN dream.class_students cs_all
          ON cs_all.class_id = t_grp.class_id
         AND cs_all.bound_at <= t_grp.lesson_end_at
         AND (cs_all.unbound_at IS NULL OR cs_all.unbound_at >= t_grp.lesson_start_at)
        WHERE t_grp.slot_kind = 'GROUP'
          AND t_grp.status = 'COMPLETED'
      )
      SELECT
        ps.student_profile_id,
        BOOL_OR(ps.is_trial_lesson) AS is_trial_lesson,
        MIN(acd.lesson_date) AS first_completed_date,
        sp.claimed_at
      FROM period_students ps
      INNER JOIN dream.student_profiles sp
        ON sp.id = ps.student_profile_id
      LEFT JOIN all_completed_dates acd
        ON acd.student_profile_id = ps.student_profile_id
      GROUP BY ps.student_profile_id, sp.claimed_at;
    `;

    const convertedSql = `
      SELECT sp.id AS student_profile_id
      FROM dream.student_profiles sp
      WHERE sp.deleted_at IS NULL
        AND sp.claimed_at IS NOT NULL
        AND (sp.claimed_at AT TIME ZONE 'Asia/Shanghai')::date >= $1::date
        AND (sp.claimed_at AT TIME ZONE 'Asia/Shanghai')::date <= $2::date;
    `;

    const renewalsSql = `
      SELECT
        co.holder_account_id,
        COUNT(*)::text AS renewal_generated_count,
        COUNT(*) FILTER (WHERE co.status = 'PAID')::text AS renewal_paid_count,
        COUNT(*) FILTER (WHERE co.status = 'PENDING_CONFIRM')::text AS renewal_pending_count
      FROM dream.course_orders co
      WHERE co.source = 'AUTO_RENEWAL'
        AND (co.created_at AT TIME ZONE 'Asia/Shanghai')::date >= $1::date
        AND (co.created_at AT TIME ZONE 'Asia/Shanghai')::date <= $2::date
      GROUP BY co.holder_account_id;
    `;

    const [activities, convertedRows, renewals] = await Promise.all([
      this.executeQuery<StudentLessonActivityRow>(activitiesSql, [startDate, endDate], client),
      this.executeQuery<{ student_profile_id: string }>(convertedSql, [startDate, endDate], client),
      this.executeQuery<RenewalAggregateRow>(renewalsSql, [startDate, endDate], client),
    ]);

    return {
      activities,
      convertedStudentIds: convertedRows.map((row) => row.student_profile_id),
      renewals,
    };
  }

  /**
   * Aggregates teacher attendance anomalies and normal attendance numerators for `[startDate, endDate]`.
   */
  async findTeacherAttendanceAggregates(
    startDate: string,
    endDate: string,
    client?: PoolClient
  ): Promise<{
    anomalies: TeacherAttendanceAggregateRow[];
    normalAttendance: TeacherNormalAttendanceRow[];
  }> {
    const anomaliesSql = `
      SELECT
        COALESCE(aa.teacher_id, t.current_teacher_id) AS teacher_id,
        aa.record_domain,
        aa.anomaly_type,
        aa.time_window_bucket,
        aa.is_irregular_counted,
        COUNT(*)::text AS anomaly_count
      FROM dream.attendance_anomalies aa
      INNER JOIN dream.timeslots t
        ON t.id = aa.timeslot_id
      WHERE aa.status = 'ACTIVE'
        AND t.lesson_date >= $1::date
        AND t.lesson_date <= $2::date
      GROUP BY
        COALESCE(aa.teacher_id, t.current_teacher_id),
        aa.record_domain,
        aa.anomaly_type,
        aa.time_window_bucket,
        aa.is_irregular_counted;
    `;

    const normalAttendanceSql = `
      SELECT
        t.current_teacher_id,
        COUNT(*)::text AS completed_count,
        COUNT(*) FILTER (
          WHERE NOT EXISTS (
            SELECT 1
            FROM dream.attendance_anomalies aa
            WHERE aa.timeslot_id = t.id
              AND aa.status = 'ACTIVE'
              AND aa.record_domain = 'TEACHER'
              AND aa.anomaly_type IN ('TEACHER_ABSENT', 'TEACHER_LATE', 'TEACHER_EARLY_LEAVE')
          )
        )::text AS normal_attendance_count
      FROM dream.timeslots t
      WHERE t.status = 'COMPLETED'
        AND t.current_teacher_id IS NOT NULL
        AND t.lesson_date >= $1::date
        AND t.lesson_date <= $2::date
      GROUP BY t.current_teacher_id;
    `;

    const [anomalies, normalAttendance] = await Promise.all([
      this.executeQuery<TeacherAttendanceAggregateRow>(anomaliesSql, [startDate, endDate], client),
      this.executeQuery<TeacherNormalAttendanceRow>(normalAttendanceSql, [startDate, endDate], client),
    ]);

    return { anomalies, normalAttendance };
  }

  /**
   * Aggregates group class fill counts, completed lessons, and unscheduled pools for `[startDate, endDate]`.
   */
  async findClassAggregates(
    startDate: string,
    endDate: string,
    client?: PoolClient
  ): Promise<ClassAggregateRow[]> {
    const sql = `
      SELECT
        c.id AS class_id,
        c.monitor_profile_id,
        c.teacher_profile_id,
        c.max_students,
        c.status,
        (
          SELECT COUNT(*)::text
          FROM dream.class_students cs
          WHERE cs.class_id = c.id AND cs.status = 'ACTIVE'
        ) AS active_bound_count,
        (
          SELECT COUNT(*)::text
          FROM dream.timeslots t
          WHERE t.class_id = c.id
            AND t.slot_kind = 'GROUP'
            AND t.status = 'COMPLETED'
            AND t.lesson_date >= $1::date
            AND t.lesson_date <= $2::date
        ) AS completed_count,
        (
          SELECT COUNT(*)::text
          FROM dream.timeslots t
          WHERE t.class_id = c.id
            AND t.slot_kind = 'GROUP'
            AND t.status = 'UNSCHEDULED'
        ) AS unscheduled_count
      FROM dream.classes c
      WHERE c.deleted_at IS NULL;
    `;
    return this.executeQuery<ClassAggregateRow>(sql, [startDate, endDate], client);
  }

  /**
   * Aggregates financial inflows, deductions, transfer orders, and salary cost snapshots for `[startDate, endDate]`.
   */
  async findFinanceAggregates(
    startDate: string,
    endDate: string,
    client?: PoolClient
  ): Promise<{
    purchases: FinancePurchaseAggregateRow[];
    deductions: FinanceDeductionAggregateRow[];
    transfers: FinanceTransferAggregateRow[];
    salaries: FinanceSalaryAggregateRow[];
  }> {
    const purchasesSql = `
      WITH paid_events AS (
        SELECT
          esl.entity_id AS order_id,
          MIN(esl.created_at) AS paid_at
        FROM dream.entity_state_logs esl
        WHERE esl.entity_type = 'COURSE_ORDER'
          AND esl.to_status = 'PAID'
          AND esl.created_at >= ($1::date AT TIME ZONE 'Asia/Shanghai')
          AND esl.created_at < (($2::date + 1) AT TIME ZONE 'Asia/Shanghai')
        GROUP BY esl.entity_id
      )
      SELECT
        co.holder_account_id,
        co.order_kind,
        co.source,
        (
          co.order_kind = 'ONE_ON_ONE'
          AND sp.id IS NOT NULL
          AND (sp.claimed_at IS NULL OR sp.claimed_at > pe.paid_at)
        ) AS is_trial_at_paid,
        COALESCE(SUM(co.received_points), 0)::text AS received_points_sum
      FROM paid_events pe
      INNER JOIN dream.course_orders co
        ON co.id = pe.order_id
      LEFT JOIN dream.student_profiles sp
        ON sp.id = co.student_profile_id
      GROUP BY co.holder_account_id, co.order_kind, co.source, is_trial_at_paid;
    `;

    const deductionsSql = `
      SELECT
        s.holder_account_id,
        COALESCE(SUM(s.lesson_count), 0)::text AS deduction_lessons_sum,
        COALESCE(SUM(s.points), 0)::text AS deduction_points_sum
      FROM dream.credit_deductions cd
      INNER JOIN dream.credit_deduction_order_slices s
        ON s.deduction_id = cd.id
      WHERE (cd.created_at AT TIME ZONE 'Asia/Shanghai')::date >= $1::date
        AND (cd.created_at AT TIME ZONE 'Asia/Shanghai')::date <= $2::date
      GROUP BY s.holder_account_id;
    `;

    const transfersSql = `
      SELECT
        to_ord.holder_account_id,
        COALESCE(SUM(to_ord.total_points), 0)::text AS transfer_due_points_sum,
        COALESCE(
          SUM(to_ord.total_points) FILTER (WHERE to_ord.status = 'COMPLETED_DEPOSITED'),
          0
        )::text AS transfer_deposited_points_sum,
        COUNT(*) FILTER (
          WHERE to_ord.status IN ('DRAFT_PENDING_PAY', 'PENDING_CONFIRM')
        )::text AS unsettled_count
      FROM dream.transfer_orders to_ord
      WHERE to_ord.status <> 'VOIDED'
        AND to_ord.week_start_date >= $1::date
        AND to_ord.week_start_date <= $2::date
      GROUP BY to_ord.holder_account_id;
    `;

    const salariesSql = `
      SELECT
        tsr.teacher_id,
        COALESCE(SUM(tsr.trial_total_points), 0)::text AS trial_total_points_sum,
        COALESCE(
          (
            SELECT COUNT(*)
            FROM dream.teacher_salary_items tsi
            WHERE tsi.salary_report_id = tsr.id
              AND tsr.manual_1v1_rate_points IS NOT NULL
              AND tsr.manual_group_rate_points IS NOT NULL
          ),
          0
        )::text AS covered_lessons_count,
        COALESCE(
          (
            SELECT SUM(t.total_points)
            FROM dream.teacher_salary_items tsi
            INNER JOIN dream.timeslots t
              ON t.id = tsi.timeslot_id
            WHERE tsi.salary_report_id = tsr.id
              AND tsr.trial_total_points IS NOT NULL
          ),
          0
        )::text AS covered_consumed_points_sum,
        COUNT(*) FILTER (WHERE tsr.status <> 'PAID')::text AS unpaid_report_count,
        COUNT(*)::text AS report_count
      FROM dream.teacher_salary_reports tsr
      WHERE tsr.week_start_date >= $1::date
        AND tsr.week_start_date <= $2::date
      GROUP BY tsr.teacher_id, tsr.id, tsr.manual_1v1_rate_points, tsr.manual_group_rate_points;
    `;

    const [purchases, deductions, transfers, salaries] = await Promise.all([
      this.executeQuery<FinancePurchaseAggregateRow>(purchasesSql, [startDate, endDate], client),
      this.executeQuery<FinanceDeductionAggregateRow>(deductionsSql, [startDate, endDate], client),
      this.executeQuery<FinanceTransferAggregateRow>(transfersSql, [startDate, endDate], client),
      this.executeQuery<FinanceSalaryAggregateRow>(salariesSql, [startDate, endDate], client),
    ]);

    return { purchases, deductions, transfers, salaries };
  }

  /**
   * Collects point-in-time snapshot data for the `00:02` daily snapshot job.
   */
  async findDailySnapshotData(
    snapshotDate: string,
    client?: PoolClient,
    archiveDays: number = 30
  ): Promise<DailySnapshotData> {
    const assetPoolSql = `
      SELECT
        t.holder_account_id,
        COUNT(*) FILTER (WHERE t.status = 'UNSCHEDULED' AND t.slot_kind = 'ONE_ON_ONE')::text AS unscheduled_1v1_count,
        COUNT(*) FILTER (WHERE t.status = 'UNSCHEDULED' AND t.slot_kind = 'GROUP')::text AS unscheduled_group_count,
        COUNT(*)::text AS unconsumed_lessons,
        COALESCE(SUM(t.total_points), 0)::text AS unconsumed_points
      FROM dream.timeslots t
      WHERE t.status IN ('UNSCHEDULED', 'SCHEDULED')
      GROUP BY t.holder_account_id;
    `;

    const holdSql = `
      SELECT
        co.holder_account_id,
        COUNT(*)::text AS hold_count
      FROM dream.teacher_slot_occupancies occ
      INNER JOIN dream.course_orders co
        ON co.id = occ.renewal_order_id
      WHERE occ.occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')
      GROUP BY co.holder_account_id;
    `;

    const sleepingSql = `
      SELECT t.student_profile_id
      FROM dream.timeslots t
      WHERE t.slot_kind = 'ONE_ON_ONE'
        AND t.status = 'UNSCHEDULED'
        AND t.student_profile_id IS NOT NULL
      GROUP BY t.student_profile_id
      HAVING COUNT(*) >= 2
        AND NOT EXISTS (
          SELECT 1
          FROM dream.timeslots recent
          WHERE recent.actual_student_profile_id = t.student_profile_id
            AND recent.status IN ('SCHEDULED', 'COMPLETED')
            AND recent.lesson_date >= ($1::date - INTERVAL '7 days')
        );
    `;

    const unclaimedTrialSql = `
      SELECT sp.id AS student_profile_id
      FROM dream.student_profiles sp
      WHERE sp.deleted_at IS NULL
        AND sp.status = 'UNBOUND';
    `;

    const unclaimedTrialExpiringSql = `
      SELECT sp.id AS student_profile_id
      FROM dream.student_profiles sp
      LEFT JOIN (
        SELECT
          cs.student_profile_id,
          MAX(cs.unbound_at) AS latest_class_exit_at
        FROM dream.class_students cs
        WHERE cs.status IN ('REMOVED', 'CLASS_ARCHIVED_READONLY')
          AND cs.unbound_at IS NOT NULL
        GROUP BY cs.student_profile_id
      ) exit_agg ON exit_agg.student_profile_id = sp.id
      WHERE sp.deleted_at IS NULL
        AND sp.status = 'UNBOUND'
        AND NOT EXISTS (
          SELECT 1
          FROM dream.timeslots ts
          WHERE (ts.student_profile_id = sp.id OR ts.actual_student_profile_id = sp.id)
            AND ts.slot_kind = 'ONE_ON_ONE'
            AND ts.status IN ('UNSCHEDULED', 'SCHEDULED')
        )
        AND NOT EXISTS (
          SELECT 1
          FROM dream.class_students cs
          JOIN dream.classes c ON c.id = cs.class_id
          WHERE cs.student_profile_id = sp.id
            AND cs.status = 'ACTIVE'
            AND c.status = 'ACTIVE'
            AND c.deleted_at IS NULL
        )
        AND (
          $2::int - (
            $1::date - (
              GREATEST(
                sp.created_at,
                COALESCE(sp.reactivated_at, sp.created_at),
                COALESCE(sp.last_trial_ts_settled_at, sp.created_at),
                COALESCE(exit_agg.latest_class_exit_at, sp.created_at)
              ) AT TIME ZONE 'Asia/Shanghai'
            )::date
          )
        ) <= 5;
    `;

    const overdueTransferSql = `
      SELECT
        to_ord.holder_account_id,
        COALESCE(SUM(to_ord.total_points), 0)::text AS overdue_points
      FROM dream.transfer_orders to_ord
      WHERE to_ord.status IN ('DRAFT_PENDING_PAY', 'PENDING_CONFIRM')
        AND to_ord.due_at IS NOT NULL
        AND to_ord.due_at < ($1::date AT TIME ZONE 'Asia/Shanghai')
      GROUP BY to_ord.holder_account_id;
    `;

    const activeClassesSql = `
      SELECT
        c.id AS class_id,
        c.monitor_profile_id,
        c.max_students,
        (
          SELECT COUNT(*)::text
          FROM dream.class_students cs
          WHERE cs.class_id = c.id AND cs.status = 'ACTIVE'
        ) AS bound_count,
        (
          SELECT COUNT(*)::text
          FROM dream.timeslots t
          WHERE t.class_id = c.id AND t.slot_kind = 'GROUP' AND t.status = 'UNSCHEDULED'
        ) AS unscheduled_count
      FROM dream.classes c
      WHERE c.deleted_at IS NULL
        AND c.status = 'ACTIVE';
    `;

    const [
      assetRows,
      holdRows,
      sleepingRows,
      unclaimedRows,
      unclaimedExpiringRows,
      overdueRows,
      classRows,
    ] =
      await Promise.all([
        this.executeQuery<{
          holder_account_id: string;
          unscheduled_1v1_count: string;
          unscheduled_group_count: string;
          unconsumed_lessons: string;
          unconsumed_points: string;
        }>(assetPoolSql, [], client),
        this.executeQuery<{ holder_account_id: string; hold_count: string }>(holdSql, [], client),
        this.executeQuery<{ student_profile_id: string }>(sleepingSql, [snapshotDate], client),
        this.executeQuery<{ student_profile_id: string }>(unclaimedTrialSql, [], client),
        this.executeQuery<{ student_profile_id: string }>(
          unclaimedTrialExpiringSql,
          [snapshotDate, archiveDays],
          client
        ),
        this.executeQuery<{ holder_account_id: string; overdue_points: string }>(
          overdueTransferSql,
          [snapshotDate],
          client
        ),
        this.executeQuery<{
          class_id: string;
          monitor_profile_id: string;
          max_students: number;
          bound_count: string;
          unscheduled_count: string;
        }>(activeClassesSql, [], client),
      ]);

    return {
      unscheduledPool: assetRows.map((row) => ({
        holderAccountId: row.holder_account_id,
        unscheduled1v1Count: Number(row.unscheduled_1v1_count),
        unscheduledGroupCount: Number(row.unscheduled_group_count),
        unconsumedLessons: Number(row.unconsumed_lessons),
        unconsumedPoints: Number(row.unconsumed_points),
      })),
      renewalHoldCounts: holdRows.map((row) => ({
        holderAccountId: row.holder_account_id,
        holdCount: Number(row.hold_count),
      })),
      sleepingStudentIds: sleepingRows.map((row) => row.student_profile_id),
      unclaimedTrialIds: unclaimedRows.map((row) => row.student_profile_id),
      unclaimedTrialExpiringIds: unclaimedExpiringRows.map((row) => row.student_profile_id),
      overdueTransferPoints: overdueRows.map((row) => ({
        holderAccountId: row.holder_account_id,
        overduePoints: Number(row.overdue_points),
      })),
      activeClasses: classRows.map((row) => ({
        classId: row.class_id,
        monitorProfileId: row.monitor_profile_id,
        boundCount: Number(row.bound_count),
        maxStudents: Number(row.max_students),
        unscheduledCount: Number(row.unscheduled_count),
      })),
    };
  }

  /**
   * Computes open bookable 30m slots across `[snapshotDate, snapshotDate + 6 days]`
   * and on `snapshotDate` itself (`todayOpenSlots`) per ACTIVE teacher.
   */
  async findTeacherOpenSlotsForSnapshot(
    snapshotDate: string,
    client?: PoolClient
  ): Promise<TeacherOpenSlotsSnapshotRow[]> {
    const teachersSql = `
      SELECT
        tp.id AS teacher_profile_id,
        twt.slots_by_day
      FROM dream.teacher_profiles tp
      LEFT JOIN dream.teacher_weekly_templates twt
        ON twt.teacher_profile_id = tp.id
      WHERE tp.status = 'ACTIVE'
        AND tp.deleted_at IS NULL
      ORDER BY tp.id ASC;
    `;

    const overridesSql = `
      SELECT
        so.teacher_id,
        so.lesson_date::text AS lesson_date,
        so.slot_start_at::text AS slot_start_at,
        so.override_type
      FROM dream.slot_overrides so
      WHERE so.lesson_date >= $1::date
        AND so.lesson_date <= ($1::date + 6);
    `;

    const occupanciesSql = `
      SELECT
        occ.teacher_id,
        occ.lesson_date::text AS lesson_date,
        occ.slot_start_at::text AS slot_start_at
      FROM dream.teacher_slot_occupancies occ
      WHERE occ.lesson_date >= $1::date
        AND occ.lesson_date <= ($1::date + 6);
    `;

    const [teachers, overrides, occupancies] = await Promise.all([
      this.executeQuery<{
        teacher_profile_id: string;
        slots_by_day: Record<string, unknown> | string | null;
      }>(teachersSql, [], client),
      this.executeQuery<{
        teacher_id: string;
        lesson_date: string;
        slot_start_at: string;
        override_type: string;
      }>(overridesSql, [snapshotDate], client),
      this.executeQuery<{
        teacher_id: string;
        lesson_date: string;
        slot_start_at: string;
      }>(occupanciesSql, [snapshotDate], client),
    ]);

    const overrideMap = new Map<string, string>();
    for (const row of overrides) {
      const hm = String(row.slot_start_at).slice(0, 5);
      const dateStr = String(row.lesson_date).slice(0, 10);
      overrideMap.set(`${row.teacher_id}|${dateStr}|${hm}`, row.override_type);
    }

    const occupiedSet = new Set<string>();
    for (const row of occupancies) {
      const hm = String(row.slot_start_at).slice(0, 5);
      const dateStr = String(row.lesson_date).slice(0, 10);
      occupiedSet.add(`${row.teacher_id}|${dateStr}|${hm}`);
    }

    const baseDateMs = Date.parse(`${snapshotDate}T00:00:00Z`);
    const days: Array<{ dateStr: string; weekdayKey: string }> = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const d = new Date(baseDateMs + offset * 24 * 60 * 60 * 1000);
      const dateStr = d.toISOString().slice(0, 10);
      const weekdayIso = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
      days.push({ dateStr, weekdayKey: String(weekdayIso) });
    }

    const allHmSlots: string[] = [];
    for (let hour = 6; hour < 24; hour += 1) {
      const hh = String(hour).padStart(2, '0');
      allHmSlots.push(`${hh}:00`, `${hh}:30`);
    }

    const results: TeacherOpenSlotsSnapshotRow[] = [];
    for (const teacher of teachers) {
      let parsedSlots: Record<string, unknown> = {};
      if (teacher.slots_by_day && typeof teacher.slots_by_day === 'object') {
        parsedSlots = teacher.slots_by_day;
      } else if (typeof teacher.slots_by_day === 'string') {
        try {
          const parsed: unknown = JSON.parse(teacher.slots_by_day);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            parsedSlots = parsed as Record<string, unknown>;
          }
        } catch {
          parsedSlots = {};
        }
      }

      let band1 = 0;
      let band2 = 0;
      let band3 = 0;
      let todayOpenSlots = 0;

      for (const { dateStr, weekdayKey } of days) {
        const rawDay = parsedSlots[weekdayKey];
        const templateSet = new Set<string>();
        if (Array.isArray(rawDay)) {
          for (const item of rawDay) {
            if (typeof item === 'string') {
              templateSet.add(item.slice(0, 5));
            }
          }
        }

        for (const hm of allHmSlots) {
          const key = `${teacher.teacher_profile_id}|${dateStr}|${hm}`;
          const overrideType = overrideMap.get(key);
          const isUnavailableOverride =
            overrideType === 'LOCKED_UNAVAILABLE' || overrideType === 'LEAVE_UNAVAILABLE';
          const isOpenByRule =
            (overrideType === 'TEMP_OPEN' || templateSet.has(hm)) && !isUnavailableOverride;

          if (!isOpenByRule || occupiedSet.has(key)) {
            continue;
          }

          const hour = Number(hm.slice(0, 2));
          if (hour >= 6 && hour < 12) {
            band1 += 1;
          } else if (hour >= 12 && hour < 18) {
            band2 += 1;
          } else if (hour >= 18 && hour < 24) {
            band3 += 1;
          }

          if (dateStr === snapshotDate) {
            todayOpenSlots += 1;
          }
        }
      }

      results.push({
        teacherProfileId: teacher.teacher_profile_id,
        band1,
        band2,
        band3,
        todayOpenSlots,
      });
    }

    return results;
  }

  /**
   * Returns distinct week start dates that still have non-terminal settlement records
   * on or after `cutoffDate`.
   */
  async findUnsettledPeriodBounds(cutoffDate: string, client?: PoolClient): Promise<string[]> {
    const sql = `
      SELECT DISTINCT week_start_date::text AS week_start_date
      FROM (
        SELECT week_start_date
        FROM dream.transfer_orders
        WHERE status IN ('DRAFT_PENDING_PAY', 'PENDING_CONFIRM')
          AND week_start_date IS NOT NULL
          AND week_start_date >= $1::date
        UNION
        SELECT week_start_date
        FROM dream.teacher_salary_reports
        WHERE status <> 'PAID'
          AND week_start_date >= $1::date
      ) unsettled
      ORDER BY week_start_date ASC;
    `;
    const rows = await this.executeQuery<{ week_start_date: string }>(sql, [cutoffDate], client);
    return rows.map((row) => row.week_start_date.slice(0, 10));
  }
}
