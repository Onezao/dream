/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type { AnomalyType } from './AttendanceAnomalyMapper.js';

export interface QueryAdminOpsBadgesParams {
  isMasterAdmin: boolean;
  minLessonStartAt: Date;
  todayUtc8: string;
  dispatchAnomalyTypes: readonly AnomalyType[];
}

export interface QueryMonitorOpsBadgesParams {
  monitorProfileId: string;
  holderAccountId: string;
  minLessonStartAt: Date;
  todayUtc8: string;
  dispatchAnomalyTypes: readonly AnomalyType[];
}

export interface AdminOpsBadgeFlags {
  hasPendingDispatchTicket: boolean;
  hasTodayDispatchAnomaly: boolean;
  hasPendingCourseOrder: boolean;
  hasPendingAdminTransferAudit: boolean;
  hasPendingSalaryPayout: boolean;
  hasAbnormalRollback: boolean;
}

export interface MonitorOpsBadgeFlags {
  hasPendingDispatchTicket: boolean;
  hasTodayDispatchAnomaly: boolean;
  hasPendingCourseOrder: boolean;
  hasPendingMonitorTransfer: boolean;
}

interface AdminOpsBadgeFlagsRow extends QueryResultRow {
  has_pending_dispatch_ticket: boolean | null;
  has_today_dispatch_anomaly: boolean | null;
  has_pending_course_order: boolean | null;
  has_pending_admin_transfer_audit: boolean | null;
  has_pending_salary_payout: boolean | null;
  has_abnormal_rollback: boolean | null;
}

interface MonitorOpsBadgeFlagsRow extends QueryResultRow {
  has_pending_dispatch_ticket: boolean | null;
  has_today_dispatch_anomaly: boolean | null;
  has_pending_course_order: boolean | null;
  has_pending_monitor_transfer: boolean | null;
}

/**
 * Read-only aggregate mapper dedicated exclusively to home-badges ops red-dot probes.
 * Contains zero write operations and must NOT be reused by write-path business services.
 */
export class HomeBadgeReadMapper extends BaseMapper<QueryResultRow> {
  protected readonly tableName = 'substitution_tickets';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Computes all admin ops badge booleans in a single SQL round-trip.
   * Non-master admins short-circuit finance/salary probes to literal FALSE.
   * Today's dispatch anomaly probe is reversed to drive from dream.timeslots(lesson_date).
   */
  async queryAdminOpsBadges(
    params: QueryAdminOpsBadgesParams,
    client?: PoolClient
  ): Promise<AdminOpsBadgeFlags> {
    const adminTransferAuditExpr = params.isMasterAdmin
      ? `EXISTS (
          SELECT 1
          FROM dream.transfer_orders
          WHERE status = 'PENDING_CONFIRM'
        )`
      : 'FALSE';

    const salaryPayoutExpr = params.isMasterAdmin
      ? `EXISTS (
          SELECT 1
          FROM dream.teacher_salary_reports
          WHERE status IN ('DRAFT_REVIEW', 'READY_TO_PAY')
        )`
      : 'FALSE';

    const sql = `
      SELECT
        EXISTS (
          SELECT 1
          FROM dream.substitution_tickets st
          INNER JOIN dream.timeslots ts ON ts.id = st.timeslot_id
          WHERE st.status = 'PENDING_ASSIGN'
            AND ts.status = 'SCHEDULED'
            AND ts.leave_state = 'PENDING_REASSIGN'
            AND ts.lesson_start_at >= $1::timestamptz
        ) AS has_pending_dispatch_ticket,
        EXISTS (
          SELECT 1
          FROM dream.timeslots ts
          WHERE ts.lesson_date = $2::date
            AND EXISTS (
              SELECT 1
              FROM dream.attendance_anomalies a
              WHERE a.timeslot_id = ts.id
                AND a.status = 'ACTIVE'
                AND a.anomaly_type = ANY($3::text[])
            )
        ) AS has_today_dispatch_anomaly,
        EXISTS (
          SELECT 1
          FROM dream.course_orders
          WHERE status = 'PENDING_CONFIRM'
        ) AS has_pending_course_order,
        ${adminTransferAuditExpr} AS has_pending_admin_transfer_audit,
        ${salaryPayoutExpr} AS has_pending_salary_payout,
        EXISTS (
          SELECT 1
          FROM dream.attendance_anomalies
          WHERE status = 'ACTIVE'
        ) AS has_abnormal_rollback;
    `;

    const row = await this.executeQuerySingle<AdminOpsBadgeFlagsRow>(
      sql,
      [params.minLessonStartAt, params.todayUtc8, [...params.dispatchAnomalyTypes]],
      client
    );

    if (!row) {
      return {
        hasPendingDispatchTicket: false,
        hasTodayDispatchAnomaly: false,
        hasPendingCourseOrder: false,
        hasPendingAdminTransferAudit: false,
        hasPendingSalaryPayout: false,
        hasAbnormalRollback: false,
      };
    }

    return {
      hasPendingDispatchTicket: Boolean(row.has_pending_dispatch_ticket),
      hasTodayDispatchAnomaly: Boolean(row.has_today_dispatch_anomaly),
      hasPendingCourseOrder: Boolean(row.has_pending_course_order),
      hasPendingAdminTransferAudit: Boolean(row.has_pending_admin_transfer_audit),
      hasPendingSalaryPayout: Boolean(row.has_pending_salary_payout),
      hasAbnormalRollback: Boolean(row.has_abnormal_rollback),
    };
  }

  /**
   * Computes all monitor ops badge booleans in a single SQL round-trip with ownership pushdown.
   * Today's dispatch anomaly probe is reversed to drive from dream.timeslots(lesson_date).
   * Class and teacher ownership checks preserve soft-delete filtering (deleted_at IS NULL).
   */
  async queryMonitorOpsBadges(
    params: QueryMonitorOpsBadgesParams,
    client?: PoolClient
  ): Promise<MonitorOpsBadgeFlags> {
    const sql = `
      SELECT
        EXISTS (
          SELECT 1
          FROM dream.substitution_tickets st
          INNER JOIN dream.timeslots ts ON ts.id = st.timeslot_id
          WHERE st.status = 'PENDING_ASSIGN'
            AND ts.status = 'SCHEDULED'
            AND ts.leave_state = 'PENDING_REASSIGN'
            AND ts.lesson_start_at >= $5::timestamptz
            AND (
              (
                ts.slot_kind = 'GROUP'
                AND EXISTS (
                  SELECT 1
                  FROM dream.classes c
                  WHERE c.id = ts.class_id
                    AND c.monitor_profile_id = $1
                    AND c.deleted_at IS NULL
                )
              )
              OR (
                ts.slot_kind <> 'GROUP'
                AND EXISTS (
                  SELECT 1
                  FROM dream.teacher_profiles tp
                  WHERE tp.id = COALESCE(ts.current_teacher_id, ts.original_teacher_id)
                    AND tp.monitor_profile_id = $1
                    AND tp.deleted_at IS NULL
                )
              )
            )
        ) AS has_pending_dispatch_ticket,
        EXISTS (
          SELECT 1
          FROM dream.timeslots ts
          WHERE ts.lesson_date = $2::date
            AND (
              (
                ts.slot_kind = 'GROUP'
                AND EXISTS (
                  SELECT 1
                  FROM dream.classes c
                  WHERE c.id = ts.class_id
                    AND c.monitor_profile_id = $1
                    AND c.deleted_at IS NULL
                )
              )
              OR (
                ts.slot_kind <> 'GROUP'
                AND EXISTS (
                  SELECT 1
                  FROM dream.teacher_profiles tp
                  WHERE tp.id = COALESCE(ts.current_teacher_id, ts.original_teacher_id)
                    AND tp.monitor_profile_id = $1
                    AND tp.deleted_at IS NULL
                )
              )
            )
            AND EXISTS (
              SELECT 1
              FROM dream.attendance_anomalies a
              WHERE a.timeslot_id = ts.id
                AND a.status = 'ACTIVE'
                AND a.anomaly_type = ANY($3::text[])
            )
        ) AS has_today_dispatch_anomaly,
        EXISTS (
          SELECT 1
          FROM dream.course_orders
          WHERE status = 'PENDING_CONFIRM'
            AND holder_account_id = $4
        ) AS has_pending_course_order,
        EXISTS (
          SELECT 1
          FROM dream.transfer_orders
          WHERE holder_account_id = $4
            AND status IN ('DRAFT_PENDING_PAY', 'PENDING_CONFIRM')
        ) AS has_pending_monitor_transfer;
    `;

    const row = await this.executeQuerySingle<MonitorOpsBadgeFlagsRow>(
      sql,
      [
        params.monitorProfileId,
        params.todayUtc8,
        [...params.dispatchAnomalyTypes],
        params.holderAccountId,
        params.minLessonStartAt,
      ],
      client
    );

    if (!row) {
      return {
        hasPendingDispatchTicket: false,
        hasTodayDispatchAnomaly: false,
        hasPendingCourseOrder: false,
        hasPendingMonitorTransfer: false,
      };
    }

    return {
      hasPendingDispatchTicket: Boolean(row.has_pending_dispatch_ticket),
      hasTodayDispatchAnomaly: Boolean(row.has_today_dispatch_anomaly),
      hasPendingCourseOrder: Boolean(row.has_pending_course_order),
      hasPendingMonitorTransfer: Boolean(row.has_pending_monitor_transfer),
    };
  }
}
