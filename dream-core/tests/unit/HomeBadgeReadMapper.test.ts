/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import { HomeBadgeReadMapper, type AnomalyType } from '../../src/index.js';

const DISPATCH_TYPES: readonly AnomalyType[] = [
  'TEACHER_ABSENT',
  'TEACHER_LATE',
  'TEACHER_EARLY_LEAVE',
  'STUDENT_ABSENT',
];

function createMockDb(returnRow: Record<string, unknown> | null) {
  const getOne = jest.fn(async () => returnRow);
  const executeQuery = jest.fn(async () => (returnRow ? [returnRow] : []));
  return {
    db: { getOne, executeQuery } as unknown as DatabaseService,
    getOne,
    executeQuery,
  };
}

describe('HomeBadgeReadMapper', () => {
  const minLessonStartAt = new Date('2027-01-02T03:00:00.000Z');
  const todayUtc8 = '2027-01-02';

  it('queryAdminOpsBadges (master admin) queries all 6 flags in a single SQL round-trip with reversed timeslots driver', async () => {
    const { db, getOne } = createMockDb({
      has_pending_dispatch_ticket: false,
      has_today_dispatch_anomaly: true,
      has_pending_course_order: true,
      has_pending_admin_transfer_audit: true,
      has_pending_salary_payout: false,
      has_abnormal_rollback: true,
    });
    const mapper = new HomeBadgeReadMapper(db);

    const flags = await mapper.queryAdminOpsBadges({
      isMasterAdmin: true,
      minLessonStartAt,
      todayUtc8,
      dispatchAnomalyTypes: DISPATCH_TYPES,
    });

    expect(flags).toEqual({
      hasPendingDispatchTicket: false,
      hasTodayDispatchAnomaly: true,
      hasPendingCourseOrder: true,
      hasPendingAdminTransferAudit: true,
      hasPendingSalaryPayout: false,
      hasAbnormalRollback: true,
    });
    expect(getOne).toHaveBeenCalledTimes(1);

    const [sql, params] = getOne.mock.calls[0] as unknown as [string, unknown[]];
    expect(params).toEqual([minLessonStartAt, todayUtc8, [...DISPATCH_TYPES]]);
    expect(sql).toContain('FROM dream.substitution_tickets st');
    expect(sql).toContain('INNER JOIN dream.timeslots ts ON ts.id = st.timeslot_id');
    expect(sql).toContain('FROM dream.timeslots ts');
    expect(sql).toContain('ts.lesson_start_at >= $1::timestamptz');
    expect(sql).toContain('WHERE ts.lesson_date = $2::date');
    expect(sql).toContain('FROM dream.attendance_anomalies a');
    expect(sql).toContain('a.anomaly_type = ANY($3::text[])');
    expect(sql).toContain('FROM dream.course_orders');
    expect(sql).toContain('FROM dream.transfer_orders');
    expect(sql).toContain('FROM dream.teacher_salary_reports');
    expect(sql).toContain("status IN ('DRAFT_REVIEW', 'READY_TO_PAY')");
  });

  it('queryAdminOpsBadges (non-master admin) short-circuits finance and salary probes to literal FALSE', async () => {
    const { db, getOne } = createMockDb({
      has_pending_dispatch_ticket: true,
      has_today_dispatch_anomaly: false,
      has_pending_course_order: false,
      has_pending_admin_transfer_audit: false,
      has_pending_salary_payout: false,
      has_abnormal_rollback: true,
    });
    const mapper = new HomeBadgeReadMapper(db);

    const flags = await mapper.queryAdminOpsBadges({
      isMasterAdmin: false,
      minLessonStartAt,
      todayUtc8,
      dispatchAnomalyTypes: DISPATCH_TYPES,
    });

    expect(flags).toEqual({
      hasPendingDispatchTicket: true,
      hasTodayDispatchAnomaly: false,
      hasPendingCourseOrder: false,
      hasPendingAdminTransferAudit: false,
      hasPendingSalaryPayout: false,
      hasAbnormalRollback: true,
    });
    expect(getOne).toHaveBeenCalledTimes(1);

    const [sql] = getOne.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain('FALSE AS has_pending_admin_transfer_audit');
    expect(sql).toContain('FALSE AS has_pending_salary_payout');
    expect(sql).not.toContain('dream.transfer_orders');
    expect(sql).not.toContain('dream.teacher_salary_reports');
  });

  it('queryAdminOpsBadges falls back to all-false when query returns null', async () => {
    const { db } = createMockDb(null);
    const mapper = new HomeBadgeReadMapper(db);

    const flags = await mapper.queryAdminOpsBadges({
      isMasterAdmin: true,
      minLessonStartAt,
      todayUtc8,
      dispatchAnomalyTypes: DISPATCH_TYPES,
    });

    expect(flags).toEqual({
      hasPendingDispatchTicket: false,
      hasTodayDispatchAnomaly: false,
      hasPendingCourseOrder: false,
      hasPendingAdminTransferAudit: false,
      hasPendingSalaryPayout: false,
      hasAbnormalRollback: false,
    });
  });

  it('queryMonitorOpsBadges pushes down ownership checks and reverses timeslots -> attendance_anomalies', async () => {
    const { db, getOne } = createMockDb({
      has_pending_dispatch_ticket: true,
      has_today_dispatch_anomaly: false,
      has_pending_course_order: true,
      has_pending_monitor_transfer: true,
    });
    const mapper = new HomeBadgeReadMapper(db);

    const flags = await mapper.queryMonitorOpsBadges({
      monitorProfileId: 'mon_00000001',
      holderAccountId: 'acc_mon_0001',
      minLessonStartAt,
      todayUtc8,
      dispatchAnomalyTypes: DISPATCH_TYPES,
    });

    expect(flags).toEqual({
      hasPendingDispatchTicket: true,
      hasTodayDispatchAnomaly: false,
      hasPendingCourseOrder: true,
      hasPendingMonitorTransfer: true,
    });
    expect(getOne).toHaveBeenCalledTimes(1);

    const [sql, params] = getOne.mock.calls[0] as unknown as [string, unknown[]];
    expect(params).toEqual([
      'mon_00000001',
      todayUtc8,
      [...DISPATCH_TYPES],
      'acc_mon_0001',
      minLessonStartAt,
    ]);
    expect(sql).toContain('c.monitor_profile_id = $1');
    expect(sql).toContain('c.deleted_at IS NULL');
    expect(sql).toContain('tp.monitor_profile_id = $1');
    expect(sql).toContain('tp.deleted_at IS NULL');
    expect(sql).toContain('COALESCE(ts.current_teacher_id, ts.original_teacher_id)');
    expect(sql).toContain('WHERE ts.lesson_date = $2::date');
    expect(sql).toContain('holder_account_id = $4');
    expect(sql).toContain("status IN ('DRAFT_PENDING_PAY', 'PENDING_CONFIRM')");
    expect(sql).toContain('ts.lesson_start_at >= $5::timestamptz');
  });

  it('queryMonitorOpsBadges falls back to all-false when query returns null', async () => {
    const { db } = createMockDb(null);
    const mapper = new HomeBadgeReadMapper(db);

    const flags = await mapper.queryMonitorOpsBadges({
      monitorProfileId: 'mon_00000001',
      holderAccountId: 'acc_mon_0001',
      minLessonStartAt,
      todayUtc8,
      dispatchAnomalyTypes: DISPATCH_TYPES,
    });

    expect(flags).toEqual({
      hasPendingDispatchTicket: false,
      hasTodayDispatchAnomaly: false,
      hasPendingCourseOrder: false,
      hasPendingMonitorTransfer: false,
    });
  });
});
