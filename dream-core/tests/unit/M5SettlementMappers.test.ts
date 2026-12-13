/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import type { PoolClient } from 'pg';
import {
  SalaryAdjustmentMapper,
  TeacherSalaryItemMapper,
  TeacherSalaryReportMapper,
  TimeslotMapper,
  TransferOrderItemMapper,
  TransferOrderMapper,
} from '../../src/db/index.js';

function createMockClient(rows: unknown[] = []) {
  return {
    query: jest.fn().mockResolvedValue({ rows }),
  } as unknown as PoolClient & { query: jest.Mock };
}

function createMockDb(rows: unknown[] = []) {
  return {
    executeQuery: jest.fn().mockResolvedValue(rows),
    getOne: jest.fn().mockResolvedValue(rows[0] ?? null),
  } as unknown as DatabaseService & { executeQuery: jest.Mock; getOne: jest.Mock };
}

describe('M5 Settlement Mappers (DI White-Box)', () => {
  it('TransferOrderMapper creates and queries dream.transfer_orders', async () => {
    const now = new Date('2026-12-01T03:30:00.000Z');
    const row = {
      id: 'tr_001',
      order_no: 'TR-20261123-001',
      order_type: 'WEEKLY',
      holder_account_id: 'acc_mon1',
      week_start_date: '2026-11-23',
      week_end_date: '2026-11-29',
      status: 'DRAFT_PENDING_PAY',
      total_points: 120,
      pre_pooled_points: 20,
      cash_due_points: 100,
      total_slot_count: 3,
      proof_file_keys_json: null,
      proxy_submitted_by: null,
      proxy_note: null,
      reject_reason: null,
      void_reason: null,
      approved_by: null,
      approved_at: null,
      due_at: now,
      created_at: now,
      updated_at: now,
    };

    const client = createMockClient([row]);
    const mapper = new TransferOrderMapper();
    const created = await mapper.create(
      {
        id: 'tr_001',
        orderNo: 'TR-20261123-001',
        orderType: 'WEEKLY',
        holderAccountId: 'acc_mon1',
        weekStartDate: '2026-11-23',
        weekEndDate: '2026-11-29',
        totalPoints: 120,
        prePooledPoints: 20,
        cashDuePoints: 100,
        totalSlotCount: 3,
        dueAt: now,
      },
      client
    );

    expect(created.id).toBe('tr_001');
    expect(created.status).toBe('DRAFT_PENDING_PAY');
    expect(created.cashDuePoints).toBe(100);
    expect(client.query.mock.calls[0][0]).toContain('dream.transfer_orders');

    const db = createMockDb([row]);
    const dbMapper = new TransferOrderMapper(db);
    const listed = await dbMapper.list({ holderAccountId: 'acc_mon1', status: 'DRAFT_PENDING_PAY' });
    expect(listed).toHaveLength(1);
    expect(db.executeQuery.mock.calls[0][0]).toContain('dream.transfer_orders');
  });

  it('TransferOrderItemMapper inserts and soft-releases bindings on dream.transfer_order_items', async () => {
    const now = new Date('2026-12-01T03:30:00.000Z');
    const itemRow = {
      id: 'toi_001',
      transfer_order_id: 'tr_001',
      timeslot_id: 'ts_001',
      is_active_binding: true,
      released_reason: null,
      released_at: null,
      pool_source_tag: 'MONITOR_COLLECTED_DUE',
      source_ref_no: null,
      slot_kind: 'ONE_ON_ONE',
      student_profile_id: 'stu_001',
      class_id: null,
      teacher_id: 'tch_001',
      lesson_date: '2026-11-28',
      points_snapshot: 40,
      created_at: now,
    };

    const client = createMockClient([itemRow]);
    const mapper = new TransferOrderItemMapper();
    const inserted = await mapper.bulkInsert(
      [
        {
          id: 'toi_001',
          transferOrderId: 'tr_001',
          timeslotId: 'ts_001',
          poolSourceTag: 'MONITOR_COLLECTED_DUE',
          slotKind: 'ONE_ON_ONE',
          studentProfileId: 'stu_001',
          teacherId: 'tch_001',
          lessonDate: '2026-11-28',
          pointsSnapshot: 40,
        },
      ],
      client
    );
    expect(inserted).toHaveLength(1);
    expect(client.query.mock.calls[0][0]).toContain('dream.transfer_order_items');

    const releasedClient = createMockClient([
      { ...itemRow, is_active_binding: false, released_reason: 'ANOMALY_REFUND', released_at: now },
    ]);
    const released = await mapper.softReleaseByTimeslotId('ts_001', 'ANOMALY_REFUND', releasedClient);
    expect(released?.isActiveBinding).toBe(false);
    expect(released?.releasedReason).toBe('ANOMALY_REFUND');
    expect(releasedClient.query.mock.calls[0][0]).toContain('is_active_binding = FALSE');

    const handoverReleasedClient = createMockClient([
      { ...itemRow, is_active_binding: false, released_reason: 'HANDOVER_REBOUND', released_at: now },
    ]);
    const handoverReleased = await mapper.softReleaseByOrderAndTimeslotIds(
      'tr_001',
      ['ts_001'],
      'HANDOVER_REBOUND',
      handoverReleasedClient
    );
    expect(handoverReleased).toHaveLength(1);
    expect(handoverReleased[0].releasedReason).toBe('HANDOVER_REBOUND');
    expect(handoverReleasedClient.query.mock.calls[0][0]).toContain(
      "ts.status IN ('UNSCHEDULED', 'SCHEDULED')"
    );

    const allItemsDb = createMockDb([
      itemRow,
      { ...itemRow, id: 'toi_002', timeslot_id: 'ts_002', is_active_binding: false, released_reason: 'HANDOVER_REBOUND', released_at: now },
    ]);
    const allItemsMapper = new TransferOrderItemMapper(allItemsDb);
    const allItems = await allItemsMapper.listAllByOrderId('tr_001');
    expect(allItems).toHaveLength(2);
    expect(allItems[1].releasedReason).toBe('HANDOVER_REBOUND');
    expect(allItemsDb.executeQuery.mock.calls[0][0]).not.toContain('is_active_binding = TRUE');
  });

  it('TransferOrderItemMapper.listDetailedByOrderId joins live lesson assets and toggles inactive filter', async () => {
    const now = new Date('2026-12-01T03:30:00.000Z');
    const detailedRow = {
      id: 'toi_001',
      transfer_order_id: 'tr_001',
      timeslot_id: 'ts_001',
      is_active_binding: true,
      released_reason: null,
      released_at: null,
      pool_source_tag: 'MONITOR_COLLECTED_DUE',
      source_ref_no: null,
      slot_kind: 'ONE_ON_ONE',
      student_profile_id: 'stu_001',
      class_id: null,
      teacher_id: 'tch_001',
      lesson_date: '2026-11-28',
      points_snapshot: 40,
      created_at: now,
      parent_account_id: 'acc_parent1',
      student_canonical_name: 'Alice',
      actual_student_canonical_name: 'Bob',
      teacher_price_tier_points: 40,
      is_substitute: true,
      original_teacher_name: 'Teacher Orig',
      class_name: 'Group A',
      class_dissolved: true,
    };

    const db = createMockDb([detailedRow]);
    const mapper = new TransferOrderItemMapper(db);
    const activeItems = await mapper.listDetailedByOrderId('tr_001', false);
    const activeSql = db.executeQuery.mock.calls[0][0] as string;

    expect(activeItems).toHaveLength(1);
    expect(activeItems[0].studentCanonicalName).toBe('Alice');
    expect(activeItems[0].actualStudentCanonicalName).toBe('Bob');
    expect(activeItems[0].teacherPriceTierPoints).toBe(40);
    expect(activeItems[0].isSubstitute).toBe(true);
    expect(activeItems[0].originalTeacherName).toBe('Teacher Orig');
    expect(activeItems[0].className).toBe('Group A');
    expect(activeItems[0].classDissolved).toBe(true);
    expect(activeItems[0].parentAccountId).toBe('acc_parent1');
    expect(activeItems[0].payingParentName).toBe('');
    expect(activeSql).toContain('dream.transfer_order_items');
    expect(activeSql).toContain('LEFT JOIN dream.timeslots');
    expect(activeSql).toContain('LEFT JOIN dream.student_profiles sp_orig');
    expect(activeSql).toContain('LEFT JOIN dream.student_profiles sp_act');
    expect(activeSql).toContain('LEFT JOIN dream.teacher_profiles tp_orig');
    expect(activeSql).toContain('LEFT JOIN dream.classes c');
    expect(activeSql).toContain('LEFT JOIN dream.course_orders co');
    expect(activeSql).toContain("COALESCE(c.status = 'DISSOLVED_EARLY', FALSE)");
    expect(activeSql).toContain('AND toi.is_active_binding = TRUE');
    expect(activeSql).toContain('ORDER BY toi.lesson_date ASC NULLS LAST, toi.id ASC');

    await mapper.listDetailedByOrderId('tr_001', true);
    const allSql = db.executeQuery.mock.calls[1][0] as string;
    expect(allSql).not.toContain('AND toi.is_active_binding = TRUE');
  });

  it('TransferOrderMapper.countPendingConfirmByHolder counts PENDING_CONFIRM orders', async () => {
    const db = createMockDb([{ cnt: 3 }]);
    const mapper = new TransferOrderMapper(db);
    const count = await mapper.countPendingConfirmByHolder('acc_mon1');
    expect(count).toBe(3);
    const sql = db.getOne.mock.calls[0][0] as string;
    expect(sql).toContain('dream.transfer_orders');
    expect(sql).toContain("status = 'PENDING_CONFIRM'");
  });

  it('TimeslotMapper.rebindHolderAndHandoverOrder excludes COMPLETED timeslots', async () => {
    const client = createMockClient([{ id: 'ts_1' }]);
    const timeslotMapper = new TimeslotMapper();
    const count = await timeslotMapper.rebindHolderAndHandoverOrder(
      ['ts_1', 'ts_2'],
      'acc_super',
      'rh_1',
      client
    );
    expect(count).toBe(1);
    const sql = client.query.mock.calls[0][0] as string;
    expect(sql).toContain('dream.timeslots');
    expect(sql).toContain("status IN ('UNSCHEDULED', 'SCHEDULED')");
    expect(sql).not.toContain('COMPLETED');
  });

  it('TeacherSalaryReportMapper, TeacherSalaryItemMapper, and SalaryAdjustmentMapper target dream.* tables', async () => {
    const now = new Date('2026-12-01T03:00:00.000Z');
    const reportRow = {
      id: 'sr_001',
      report_no: 'SR-2026W48-001',
      teacher_id: 'tch_001',
      iso_week_code: '2026-W48',
      week_start_date: '2026-11-23',
      week_end_date: '2026-11-29',
      status: 'DRAFT_REVIEW',
      one_on_one_regular_count: 2,
      sub_cover_count: 1,
      sub_1v1_count: 0,
      sub_group_count: 1,
      group_regular_count: 3,
      extra_prep_fee_count: 1,
      actual_attendance_total_count: 6,
      adjustment_net_count: 0,
      payout_settlement_total_count: 6,
      has_irregular_warning: false,
      manual_1v1_rate_points: null,
      manual_group_rate_points: null,
      trial_total_points: null,
      proof_file_key: null,
      payout_note: null,
      warning_message: null,
      paid_by: null,
      paid_at: null,
      created_at: now,
      updated_at: now,
    };

    const client = createMockClient([reportRow]);
    const reportMapper = new TeacherSalaryReportMapper();
    const report = await reportMapper.create(
      {
        id: 'sr_001',
        reportNo: 'SR-2026W48-001',
        teacherId: 'tch_001',
        isoWeekCode: '2026-W48',
        weekStartDate: '2026-11-23',
        weekEndDate: '2026-11-29',
        oneOnOneRegularCount: 2,
        subCoverCount: 1,
        sub1v1Count: 0,
        subGroupCount: 1,
        groupRegularCount: 3,
        extraPrepFeeCount: 1,
        actualAttendanceTotalCount: 6,
        payoutSettlementTotalCount: 6,
        hasIrregularWarning: false,
      },
      client
    );
    expect(report.groupRegularCount).toBe(3);
    expect(client.query.mock.calls[0][0]).toContain('dream.teacher_salary_reports');

    const itemClient = createMockClient([
      {
        id: 'tsi_001',
        salary_report_id: 'sr_001',
        timeslot_id: 'ts_001',
        slot_kind: 'GROUP',
        is_substitute: false,
        original_teacher_id: 'tch_001',
        has_extra_prep_fee: false,
        student_english_name: null,
        class_name: 'Group A',
        lesson_date: '2026-11-28',
        slot_start_at: '10:00',
        slot_end_at: '10:30',
        created_at: now,
      },
    ]);
    const itemMapper = new TeacherSalaryItemMapper();
    const items = await itemMapper.bulkInsert(
      [
        {
          id: 'tsi_001',
          salaryReportId: 'sr_001',
          timeslotId: 'ts_001',
          slotKind: 'GROUP',
          isSubstitute: false,
          originalTeacherId: 'tch_001',
          hasExtraPrepFee: false,
          className: 'Group A',
          lessonDate: '2026-11-28',
          slotStartAt: '10:00',
          slotEndAt: '10:30',
        },
      ],
      itemClient
    );
    expect(items[0].slotKind).toBe('GROUP');
    expect(itemClient.query.mock.calls[0][0]).toContain('dream.teacher_salary_items');

    const adjClient = createMockClient([
      {
        id: 'adj_001',
        salary_report_id: 'sr_001',
        adjustment_category: 'GROUP',
        delta_count: 1,
        reason: 'Make-up credit',
        approval_ref: 'APR-1',
        created_by: 'acc_admin',
        created_at: now,
      },
    ]);
    const adjMapper = new SalaryAdjustmentMapper();
    const adj = await adjMapper.create(
      {
        id: 'adj_001',
        salaryReportId: 'sr_001',
        adjustmentCategory: 'GROUP',
        deltaCount: 1,
        reason: 'Make-up credit',
        approvalRef: 'APR-1',
        createdBy: 'acc_admin',
      },
      adjClient
    );
    expect(adj.deltaCount).toBe(1);
    expect(adjClient.query.mock.calls[0][0]).toContain('dream.salary_adjustments');
  });

  it('TimeslotMapper M5 helpers execute advisory lock, daily close, and holder rebind', async () => {
    const client = createMockClient([{ id: 'ts_1' }]);
    const mapper = new TimeslotMapper();

    const closedIds = await mapper.closeCompletedLessonsForDate('2026-11-30', client);
    expect(closedIds).toEqual(['ts_1']);
    expect(client.query.mock.calls[0][0]).toContain("status = 'COMPLETED'");
    expect(client.query.mock.calls[0][0]).toContain("leave_state = 'NONE'");

    const lockClient = createMockClient([]);
    await mapper.acquireSettlementTsAdvisoryLock('ts_1', lockClient);
    expect(lockClient.query.mock.calls[0][0]).toContain("dream:settlement:ts:");
  });
});
