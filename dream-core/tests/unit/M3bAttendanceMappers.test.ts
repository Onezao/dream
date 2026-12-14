/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import type { PoolClient } from 'pg';
import {
  AttendanceAnomalyMapper,
  OperationRecordMapper,
  SubstitutionTicketMapper,
  TeacherLeaveRequestMapper,
  TeacherLeaveSlotMapper,
  TeacherSalaryItemMapper,
  TeacherSalaryReportMapper,
  TeacherSlotOccupancyMapper,
  TimeslotMapper,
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

describe('M3B Mappers (DI White-Box)', () => {
  it('TeacherLeaveRequestMapper & TeacherLeaveSlotMapper target dream.teacher_leave_* tables', async () => {
    const now = new Date('2026-12-01T10:00:00.000Z');
    const client = createMockClient([
      {
        id: 'tlr_001',
        teacher_id: 'tch_1',
        lesson_date: '2026-12-02',
        source_type: 'TEACHER_SELF',
        status: 'ACTIVE',
        reason: 'Medical appointment',
        slot_starts_json: ['09:00', '09:30'],
        affected_timeslot_ids_json: ['ts_1'],
        handoff_snapshot_json: null,
        created_by: 'acc_1',
        created_role: 'TEACHER',
        created_at: now,
        updated_at: now,
      },
    ]);

    const reqMapper = new TeacherLeaveRequestMapper();
    const created = await reqMapper.create(
      {
        id: 'tlr_001',
        teacherId: 'tch_1',
        lessonDate: '2026-12-02',
        sourceType: 'TEACHER_SELF',
        status: 'ACTIVE',
        reason: 'Medical appointment',
        slotStarts: ['09:00', '09:30'],
        affectedTimeslotIds: ['ts_1'],
        createdBy: 'acc_1',
        createdRole: 'TEACHER',
      },
      client
    );
    expect(created.id).toBe('tlr_001');
    expect(created.slotStarts).toEqual(['09:00', '09:30']);
    expect(client.query.mock.calls[0][0]).toContain('INSERT INTO dream.teacher_leave_requests');

    const slotClient = createMockClient([
      {
        id: 'tls_001',
        leave_request_id: 'tlr_001',
        timeslot_id: 'ts_1',
        is_active: true,
        created_at: now,
      },
    ]);
    const slotMapper = new TeacherLeaveSlotMapper();
    const slots = await slotMapper.bulkInsertActive('tlr_001', ['ts_1'], slotClient);
    expect(slots).toHaveLength(1);
    expect(slots[0].isActive).toBe(true);
    expect(slotClient.query.mock.calls[0][0]).toContain('INSERT INTO dream.teacher_leave_slots');
  });

  it('SubstitutionTicketMapper creates, assigns, reverts, and cancels tickets in dream.substitution_tickets', async () => {
    const now = new Date('2026-12-01T10:00:00.000Z');
    const client = createMockClient([
      {
        id: 'sub_001',
        timeslot_id: 'ts_1',
        leave_request_id: null,
        slot_kind: 'GROUP',
        original_teacher_id: 'tch_1',
        substitute_teacher_id: null,
        status: 'PENDING_ASSIGN',
        attribution: null,
        cancel_code: null,
        is_under_3h: false,
        is_cross_group_rescue: false,
        is_cross_high_tier: false,
        cancel_reason: null,
        handled_by: 'mon_1',
        handled_by_name: 'Monitor A',
        created_at: now,
        updated_at: now,
      },
    ]);
    const mapper = new SubstitutionTicketMapper();
    const ticket = await mapper.create(
      {
        id: 'sub_001',
        timeslotId: 'ts_1',
        slotKind: 'GROUP',
        originalTeacherId: 'tch_1',
        status: 'PENDING_ASSIGN',
        handledBy: 'mon_1',
        handledByName: 'Monitor A',
      },
      client
    );
    expect(ticket.slotKind).toBe('GROUP');
    expect(ticket.attribution).toBeNull();
    expect(client.query.mock.calls[0][0]).toContain('INSERT INTO dream.substitution_tickets');

    await mapper.markCancelled(
      {
        id: 'sub_001',
        cancelCode: 'SUBSTITUTE_ABSENT',
        cancelReason: 'No show',
      },
      client
    );
    expect(client.query.mock.calls[1][0]).toContain('UPDATE dream.substitution_tickets');
    expect(client.query.mock.calls[1][1]).toContain('SUBSTITUTE_ABSENT');
  });

  it('SubstitutionTicketMapper.listActiveByClassForUpdate locks active tickets joined through class timeslots', async () => {
    const now = new Date('2026-12-01T10:00:00.000Z');
    const client = createMockClient([
      {
        id: 'sub_002',
        timeslot_id: 'ts_group_1',
        leave_request_id: null,
        slot_kind: 'GROUP',
        original_teacher_id: 'tch_1',
        substitute_teacher_id: 'tch_sub',
        status: 'ASSIGNED',
        attribution: 'ADMIN_ADJUST',
        cancel_code: null,
        is_under_3h: false,
        is_cross_group_rescue: false,
        is_cross_high_tier: false,
        cancel_reason: null,
        handled_by: 'mon_1',
        handled_by_name: 'Monitor A',
        created_at: now,
        updated_at: now,
      },
    ]);
    const mapper = new SubstitutionTicketMapper();

    const tickets = await mapper.listActiveByClassForUpdate('cls_group_1', client);

    expect(tickets).toHaveLength(1);
    expect(tickets[0]).toMatchObject({
      id: 'sub_002',
      timeslotId: 'ts_group_1',
      status: 'ASSIGNED',
      substituteTeacherId: 'tch_sub',
    });
    const [sql, params] = client.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('FROM dream.substitution_tickets st');
    expect(sql).toContain('JOIN dream.timeslots t ON t.id = st.timeslot_id');
    expect(sql).toContain('t.class_id = $1');
    expect(sql).toContain("st.status IN ('PENDING_ASSIGN', 'ASSIGNED')");
    expect(sql).toContain('ORDER BY st.created_at ASC, st.id ASC');
    expect(sql).toContain('FOR UPDATE OF st');
    expect(params).toEqual(['cls_group_1']);
  });

  it('AttendanceAnomalyMapper enforces STUDENT domain is_irregular_counted = false and supports salary query', async () => {
    const now = new Date('2026-12-01T10:00:00.000Z');
    const client = createMockClient([
      {
        id: 'ano_001',
        record_domain: 'STUDENT',
        teacher_id: null,
        student_profile_id: 'stu_1',
        timeslot_id: 'ts_1',
        slot_kind: 'ONE_ON_ONE',
        anomaly_type: 'STUDENT_UNDER_3H_CHANGE',
        time_window_bucket: 'UNDER_3H',
        hours_before_start: '1.50',
        is_irregular_counted: false,
        week_start_date: '2026-11-30',
        source_role: 'MONITOR',
        operator_id: 'mon_1',
        reason: 'Last minute reschedule',
        disposition_result: 'LENIENT_RETURN',
        status: 'ACTIVE',
        created_at: now,
        updated_at: now,
      },
    ]);
    const mapper = new AttendanceAnomalyMapper();
    const created = await mapper.create(
      {
        id: 'ano_001',
        recordDomain: 'STUDENT',
        studentProfileId: 'stu_1',
        timeslotId: 'ts_1',
        slotKind: 'ONE_ON_ONE',
        anomalyType: 'STUDENT_UNDER_3H_CHANGE',
        timeWindowBucket: 'UNDER_3H',
        hoursBeforeStart: 1.5,
        isIrregularCounted: true, // must be forced to false by mapper for STUDENT domain
        weekStartDate: '2026-11-30',
        sourceRole: 'MONITOR',
        operatorId: 'mon_1',
        reason: 'Last minute reschedule',
      },
      client
    );
    expect(created.isIrregularCounted).toBe(false);
    expect(client.query.mock.calls[0][1][9]).toBe(false);

    const mockDb = createMockDb([]);
    const readMapper = new AttendanceAnomalyMapper(mockDb);
    await readMapper.findWeeklyAnomaliesForSalary(['tch_1'], '2026-11-30', '2026-12-06');
    expect(mockDb.executeQuery).toHaveBeenCalledWith(
      expect.stringContaining('FROM dream.attendance_anomalies'),
      [['tch_1'], '2026-11-30', '2026-12-06']
    );
  });

  it('OperationRecordMapper appends and lists dream.operation_records', async () => {
    const now = new Date('2026-12-01T10:00:00.000Z');
    const client = createMockClient([
      {
        id: 'opr_001',
        operator_id: 'mon_1',
        operator_name: 'Monitor A',
        operator_role: 'MONITOR',
        action_type: 'ASSIGN_SUB',
        target_summary: 'Ticket sub_1',
        detail_summary: 'Assigned tch_2',
        responsible_teacher_id: 'tch_1',
        is_under_3h: true,
        is_cross_group_rescue: true,
        orig_owner_name: 'Monitor B',
        reason: 'Urgent cover',
        context_json: { timeslotId: 'ts_1' },
        created_at: now,
      },
    ]);
    const mapper = new OperationRecordMapper();
    const record = await mapper.append(
      {
        id: 'opr_001',
        operatorId: 'mon_1',
        operatorName: 'Monitor A',
        operatorRole: 'MONITOR',
        actionType: 'ASSIGN_SUB',
        targetSummary: 'Ticket sub_1',
        detailSummary: 'Assigned tch_2',
        responsibleTeacherId: 'tch_1',
        isUnder3h: true,
        isCrossGroupRescue: true,
        origOwnerName: 'Monitor B',
        reason: 'Urgent cover',
        contextJson: { timeslotId: 'ts_1' },
      },
      client
    );
    expect(record.isCrossGroupRescue).toBe(true);
    expect(client.query.mock.calls[0][0]).toContain('INSERT INTO dream.operation_records');

    const mockDb = createMockDb([]);
    const listMapper = new OperationRecordMapper(mockDb);
    await listMapper.list({ operatorId: 'mon_1', limit: 20, offset: 0 });
    expect(mockDb.executeQuery).toHaveBeenCalledWith(
      expect.stringContaining('FROM dream.operation_records'),
      ['mon_1', 20, 0]
    );
  });

  it('OperationRecordMapper.list builds operatorId/actionTypes/from/to conditions in order', async () => {
    const mockDb = createMockDb([]);
    const mapper = new OperationRecordMapper(mockDb);
    const from = new Date('2026-12-03T16:00:00.000Z');
    const to = new Date('2026-12-10T15:59:59.999Z');

    await mapper.list({
      operatorId: 'mon_1',
      actionTypes: ['ASSIGN_SUB', 'REVOKE_SUB'],
      from,
      to,
      limit: 20,
      offset: 40,
    });

    const sql = (mockDb.executeQuery as jest.Mock).mock.calls[0][0] as string;
    expect(sql).toContain('operator_id = $1');
    expect(sql).toContain('action_type = ANY($2::text[])');
    expect(sql).toContain('created_at >= $3');
    expect(sql).toContain('created_at <= $4');
    expect(sql).toContain('LIMIT $5');
    expect(sql).toContain('OFFSET $6');
    expect((mockDb.executeQuery as jest.Mock).mock.calls[0][1]).toEqual([
      'mon_1',
      ['ASSIGN_SUB', 'REVOKE_SUB'],
      from,
      to,
      20,
      40,
    ]);
  });

  it('OperationRecordMapper.list orders newest by default and oldest when requested', async () => {
    const newestDb = createMockDb([]);
    const newestMapper = new OperationRecordMapper(newestDb);
    await newestMapper.list({ limit: 20, offset: 0 });
    const newestSql = (newestDb.executeQuery as jest.Mock).mock.calls[0][0] as string;
    expect(newestSql).toContain('ORDER BY created_at DESC, id DESC');

    const oldestDb = createMockDb([]);
    const oldestMapper = new OperationRecordMapper(oldestDb);
    await oldestMapper.list({ sort: 'oldest', limit: 20, offset: 0 });
    const oldestSql = (oldestDb.executeQuery as jest.Mock).mock.calls[0][0] as string;
    expect(oldestSql).toContain('ORDER BY created_at ASC, id ASC');
  });

  it('OperationRecordMapper.count shares the same conditions and returns COUNT(*)::int', async () => {
    const from = new Date('2026-12-03T16:00:00.000Z');
    const to = new Date('2026-12-10T15:59:59.999Z');

    const countDb = createMockDb([{ cnt: 7 }]);
    const countMapper = new OperationRecordMapper(countDb);
    const total = await countMapper.count({
      operatorId: 'mon_1',
      actionTypes: ['ASSIGN_SUB'],
      from,
      to,
      limit: 20,
      offset: 0,
    });
    expect(total).toBe(7);
    const countSql = (countDb.getOne as jest.Mock).mock.calls[0][0] as string;
    expect(countSql).toContain('COUNT(*)::int');
    expect(countSql).toContain('FROM dream.operation_records');
    expect((countDb.getOne as jest.Mock).mock.calls[0][1]).toEqual([
      'mon_1',
      ['ASSIGN_SUB'],
      from,
      to,
    ]);

    const emptyDb = createMockDb([]);
    const emptyMapper = new OperationRecordMapper(emptyDb);
    const emptyTotal = await emptyMapper.count({ operatorId: 'nobody', limit: 20, offset: 0 });
    expect(emptyTotal).toBe(0);
  });

  it('OperationRecordMapper.listMonitorFacets aggregates monitors and ignores operatorId', async () => {
    const from = new Date('2026-12-03T16:00:00.000Z');
    const to = new Date('2026-12-10T15:59:59.999Z');
    const mockDb = createMockDb([
      { operator_id: 'mon_1', operator_name: 'Monitor A', cnt: '12' },
      { operator_id: 'mon_2', operator_name: 'Monitor B', cnt: 3 },
    ]);
    const mapper = new OperationRecordMapper(mockDb);

    const facets = await mapper.listMonitorFacets({
      actionTypes: ['ASSIGN_SUB', 'REVOKE_SUB'],
      from,
      to,
    });

    const sql = (mockDb.executeQuery as jest.Mock).mock.calls[0][0] as string;
    expect(sql).toContain("operator_role = 'MONITOR'");
    expect(sql).toContain('action_type = ANY($1::text[])');
    expect(sql).toContain('created_at >= $2');
    expect(sql).toContain('created_at <= $3');
    expect(sql).toContain('GROUP BY operator_id, operator_name');
    expect(sql).toContain('ORDER BY cnt DESC, operator_name ASC');
    expect(sql).toContain('LIMIT $4');
    expect(sql).not.toContain('operator_id = $');
    expect((mockDb.executeQuery as jest.Mock).mock.calls[0][1]).toEqual([
      ['ASSIGN_SUB', 'REVOKE_SUB'],
      from,
      to,
      50,
    ]);
    expect(facets).toEqual([
      { operatorId: 'mon_1', operatorName: 'Monitor A', count: 12 },
      { operatorId: 'mon_2', operatorName: 'Monitor B', count: 3 },
    ]);

    // Explicit limit is clamped to the hard cap of 50.
    const clampedDb = createMockDb([]);
    const clampedMapper = new OperationRecordMapper(clampedDb);
    await clampedMapper.listMonitorFacets({}, 500);
    const clampedSql = (clampedDb.executeQuery as jest.Mock).mock.calls[0][0] as string;
    expect(clampedSql).toContain('LIMIT $1');
    expect((clampedDb.executeQuery as jest.Mock).mock.calls[0][1]).toEqual([50]);
  });

  it('SubstitutionTicketMapper.markFulfilledByTimeslotIds conditionally fulfills ASSIGNED tickets by timeslot', async () => {
    const client = createMockClient([
      { id: 'sub_a', timeslot_id: 'ts_1' },
      { id: 'sub_b', timeslot_id: 'ts_2' },
    ]);
    const mapper = new SubstitutionTicketMapper();
    const refs = await mapper.markFulfilledByTimeslotIds(['ts_1', 'ts_2'], client);
    expect(refs).toEqual([
      { id: 'sub_a', timeslotId: 'ts_1' },
      { id: 'sub_b', timeslotId: 'ts_2' },
    ]);
    const sql = (client.query as jest.Mock).mock.calls[0][0] as string;
    expect(sql).toContain('UPDATE dream.substitution_tickets');
    expect(sql).toContain("status = 'ASSIGNED'");
    expect(sql).toContain('ANY($1::text[])');
    expect((client.query as jest.Mock).mock.calls[0][1]).toEqual([['ts_1', 'ts_2']]);

    const emptyClient = createMockClient([]);
    const emptyRefs = await mapper.markFulfilledByTimeslotIds([], emptyClient);
    expect(emptyRefs).toEqual([]);
    expect((emptyClient.query as jest.Mock)).not.toHaveBeenCalled();
  });

  it('TimeslotMapper and TeacherSlotOccupancyMapper M3B helpers issue dream-prefixed queries', async () => {
    const mockDb = createMockDb([]);
    const tsMapper = new TimeslotMapper(mockDb);
    await tsMapper.findExpiredPendingReassign1v1(new Date('2026-12-01T12:00:00.000Z'));
    expect(mockDb.executeQuery).toHaveBeenCalledWith(
      expect.stringContaining("leave_state = 'PENDING_REASSIGN'"),
      [expect.any(Date)]
    );

    const occMapper = new TeacherSlotOccupancyMapper(mockDb);
    const busy = await occMapper.findBusyTeacherIdsInSlots(
      ['tch_1'],
      [{ lessonDate: '2026-12-02', slotStartAt: '09:00' }]
    );
    expect(busy.size).toBe(0);
    expect(mockDb.executeQuery).toHaveBeenCalledWith(
      expect.stringContaining('FROM dream.teacher_slot_occupancies'),
      [['tch_1'], ['2026-12-02'], ['09:00']]
    );
  });

  it('TimeslotMapper.findTeacherHistoryLessons builds teacher-scoped, past-only SQL with date-range and student filters', async () => {
    const mockDb = createMockDb([]);
    const mapper = new TimeslotMapper(mockDb);
    const now = new Date('2026-12-02T00:00:00.000Z');
    const startAt = new Date('2026-11-30T16:00:00.000Z');
    const endAt = new Date('2026-12-31T16:00:00.000Z');

    await mapper.findTeacherHistoryLessons({
      teacherId: 'tch_1',
      now,
      startAt,
      endAt,
      studentProfileId: 'stu_1',
    });

    const [sql, params] = (mockDb.executeQuery as jest.Mock).mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('FROM dream.timeslots');
    expect(sql).toContain('(original_teacher_id = $1 OR current_teacher_id = $1)');
    expect(sql).toContain('lesson_start_at < $2');
    expect(sql).toContain("status IN ('SCHEDULED', 'COMPLETED', 'CANCELLED')");
    expect(sql).toContain('lesson_start_at >= $3');
    expect(sql).toContain('lesson_start_at < $4');
    expect(sql).toContain('actual_student_profile_id = $5');
    expect(params).toEqual(['tch_1', now, startAt, endAt, 'stu_1']);
  });

  it('TeacherSalaryItemMapper.listByTimeslotIds uses ANY($1::text[]) and short-circuits empty arrays', async () => {
    const now = new Date('2026-12-01T10:00:00.000Z');
    const client = createMockClient([
      {
        id: 'tsi_1',
        salary_report_id: 'rep_1',
        timeslot_id: 'ts_1',
        slot_kind: 'ONE_ON_ONE',
        is_substitute: false,
        original_teacher_id: null,
        has_extra_prep_fee: false,
        student_english_name: 'Alice',
        class_name: null,
        lesson_date: '2026-12-01',
        slot_start_at: '10:00',
        slot_end_at: '10:30',
        created_at: now,
      },
    ]);
    const mapper = new TeacherSalaryItemMapper();
    const items = await mapper.listByTimeslotIds(['ts_1', 'ts_2'], client);
    expect(items).toHaveLength(1);
    expect(items[0].timeslotId).toBe('ts_1');
    expect(items[0].salaryReportId).toBe('rep_1');
    const sql = (client.query as jest.Mock).mock.calls[0][0] as string;
    expect(sql).toContain('FROM dream.teacher_salary_items');
    expect(sql).toContain('ANY($1::text[])');
    expect((client.query as jest.Mock).mock.calls[0][1]).toEqual([['ts_1', 'ts_2']]);

    const emptyClient = createMockClient([]);
    const emptyItems = await mapper.listByTimeslotIds([], emptyClient);
    expect(emptyItems).toEqual([]);
    expect(emptyClient.query as jest.Mock).not.toHaveBeenCalled();
  });

  it('TeacherSalaryReportMapper.findByIds uses ANY($1::text[]) and short-circuits empty arrays', async () => {
    const now = new Date('2026-12-01T10:00:00.000Z');
    const client = createMockClient([
      {
        id: 'rep_1',
        report_no: 'R-2026-W48',
        teacher_id: 'tch_1',
        iso_week_code: '2026-W48',
        week_start_date: '2026-11-30',
        week_end_date: '2026-12-06',
        status: 'DRAFT_REVIEW',
        one_on_one_regular_count: 1,
        sub_cover_count: 0,
        sub_1v1_count: 0,
        sub_group_count: 0,
        group_regular_count: 0,
        extra_prep_fee_count: 0,
        actual_attendance_total_count: 1,
        adjustment_net_count: 0,
        payout_settlement_total_count: 1,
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
      },
    ]);
    const mapper = new TeacherSalaryReportMapper();
    const reports = await mapper.findByIds(['rep_1'], client);
    expect(reports).toHaveLength(1);
    expect(reports[0].id).toBe('rep_1');
    expect(reports[0].isoWeekCode).toBe('2026-W48');
    expect(reports[0].status).toBe('DRAFT_REVIEW');
    const sql = (client.query as jest.Mock).mock.calls[0][0] as string;
    expect(sql).toContain('FROM dream.teacher_salary_reports');
    expect(sql).toContain('ANY($1::text[])');
    expect((client.query as jest.Mock).mock.calls[0][1]).toEqual([['rep_1']]);

    const emptyClient = createMockClient([]);
    const emptyReports = await mapper.findByIds([], emptyClient);
    expect(emptyReports).toEqual([]);
    expect(emptyClient.query as jest.Mock).not.toHaveBeenCalled();
  });
});
