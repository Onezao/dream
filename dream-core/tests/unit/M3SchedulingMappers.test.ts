/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import type { PoolClient } from 'pg';
import {
  AttendanceAnomalyMapper,
  ClassMapper,
  ClassStudentMapper,
  MonitorProfileMapper,
  ScheduleBatchTaskMapper,
  SlotOverrideMapper,
  StudentProfileMapper,
  SubstitutionTicketMapper,
  TeacherSlotOccupancyMapper,
  TeacherWeeklyTemplateMapper,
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

describe('M3A & M3D Mappers (DI White-Box)', () => {
  it('TimeslotMapper.countLessonSummaryByClasses aggregates FILTER counts and short-circuits empty input', async () => {
    const mockDb = createMockDb([
      { class_id: 'cls000000001', unscheduled_count: 3, scheduled_count: '2' },
    ]);
    const mapper = new TimeslotMapper(mockDb);

    const summary = await mapper.countLessonSummaryByClasses([
      'cls000000001',
      'cls000000002',
    ]);
    expect(summary.get('cls000000001')).toEqual({
      unscheduledCount: 3,
      scheduledCount: 2,
    });
    expect(summary.has('cls000000002')).toBe(false);

    const [sql, params] = mockDb.executeQuery.mock.calls[0];
    expect(sql).toContain('FROM dream.timeslots');
    expect(sql).toContain('class_id = ANY($1::text[])');
    expect(sql).toContain("slot_kind = 'GROUP'");
    expect(sql).toContain("status IN ('UNSCHEDULED', 'SCHEDULED')");
    expect(sql).toContain("COUNT(*) FILTER (WHERE status = 'UNSCHEDULED')::int");
    expect(sql).toContain("COUNT(*) FILTER (WHERE status = 'SCHEDULED')::int");
    expect(sql).toContain('GROUP BY class_id');
    expect(params).toEqual([['cls000000001', 'cls000000002']]);

    mockDb.executeQuery.mockClear();
    const empty = await mapper.countLessonSummaryByClasses([]);
    expect(empty.size).toBe(0);
    expect(mockDb.executeQuery).not.toHaveBeenCalled();
  });

  it('TimeslotMapper queries dream.timeslots for teacher week, student 1v1, and group lessons', async () => {
    const mockDb = createMockDb([]);
    const mapper = new TimeslotMapper(mockDb);

    await mapper.findTeacherLessonsInRange('t1', '2026-12-01', '2026-12-07');
    expect(mockDb.executeQuery).toHaveBeenCalledWith(
      expect.stringContaining('FROM dream.timeslots'),
      ['t1', '2026-12-01', '2026-12-07']
    );

    await mapper.findStudent1v1LessonsInRange('s1', '2026-12-01', '2026-12-07');
    expect(mockDb.executeQuery).toHaveBeenCalledWith(
      expect.stringContaining("slot_kind = 'ONE_ON_ONE'"),
      ['s1', '2026-12-01', '2026-12-07']
    );

    const emptyGroup = await mapper.findGroupLessonsByClassIdsInRange([], '2026-12-01', '2026-12-07');
    expect(emptyGroup).toEqual([]);
  });

  it('TimeslotMapper.listScheduledByClass selects SCHEDULED group lessons ordered by start then id', async () => {
    const now = new Date('2026-12-01T00:00:00.000Z');
    const lessonStartAt = new Date('2026-12-20T01:00:00.000Z');
    const mockDb = createMockDb([
      {
        id: 'ts_group_1',
        slot_kind: 'GROUP',
        status: 'SCHEDULED',
        order_id: 'ord_1',
        student_profile_id: null,
        class_id: 'cls_group_1',
        holder_account_id: 'acc_1',
        price_tier_points: 100,
        extra_prep_fee_points: 0,
        total_points: 100,
        schedule_kind: 'FIXED',
        cancelled_reason: null,
        lesson_date: '2026-12-20',
        slot_start_at: '09:00:00',
        slot_end_at: '10:00:00',
        lesson_start_at: lessonStartAt,
        lesson_end_at: new Date('2026-12-20T02:00:00.000Z'),
        original_teacher_id: 'tch_1',
        current_teacher_id: 'tch_1',
        actual_student_profile_id: null,
        leave_state: 'NONE',
        schedule_batch_id: null,
        completed_at: null,
        transfer_note: null,
        handover_transfer_order_id: null,
        created_at: now,
        updated_at: now,
      },
    ]);
    const mapper = new TimeslotMapper(mockDb);

    const result = await mapper.listScheduledByClass('cls_group_1');

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('ts_group_1');
    expect(result[0].lessonStartAt).toEqual(lessonStartAt);
    expect(result[0].lessonStartAt).toBeInstanceOf(Date);
    const [sql, params] = mockDb.executeQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('FROM dream.timeslots');
    expect(sql).toContain('WHERE class_id = $1');
    expect(sql).toContain("slot_kind = 'GROUP'");
    expect(sql).toContain("status = 'SCHEDULED'");
    expect(sql).toContain('ORDER BY lesson_start_at ASC NULLS LAST, id ASC');
    expect(params).toEqual(['cls_group_1']);
  });

  it('TimeslotMapper.listFutureScheduledByStudent maps blocking slots with teacherId and no teacher/monitor joins', async () => {
    const mockDb = createMockDb([
      {
        timeslot_id: 'ts_9',
        lesson_date: '2026-12-20',
        start_time: '09:00',
        end_time: '10:00',
        teacher_id: 'tp_1',
      },
    ]);
    const mapper = new TimeslotMapper(mockDb);

    const result = await mapper.listFutureScheduledByStudent('stu_1', '2026-12-13');

    expect(result).toEqual([
      {
        timeslotId: 'ts_9',
        lessonDate: '2026-12-20',
        startTime: '09:00',
        endTime: '10:00',
        teacherId: 'tp_1',
      },
    ]);
    const [sql, params] = mockDb.executeQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('FROM dream.timeslots ts');
    expect(sql).toContain("ts.status = 'SCHEDULED'");
    expect(sql).toContain('ts.lesson_date >= $2::date');
    expect(sql).toContain('COALESCE(ts.current_teacher_id, ts.original_teacher_id) AS teacher_id');
    expect(sql).toContain("TO_CHAR(ts.slot_start_at, 'HH24:MI')");
    expect(sql).not.toContain('dream.teacher_profiles');
    expect(sql).not.toContain('dream.monitor_profiles');
    expect(params).toEqual(['stu_1', '2026-12-13']);
  });

  it('TimeslotMapper.hasFutureScheduledByStudent scopes the blocker to the UTC+8 date', async () => {
    const mockDb = createMockDb([{ blocked: 1 }]);
    const mapper = new TimeslotMapper(mockDb);

    const result = await mapper.hasFutureScheduledByStudent('stu_1', '2026-12-13');

    expect(result).toBe(true);
    const [sql, params] = mockDb.getOne.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('FROM dream.timeslots');
    expect(sql).toContain("status = 'SCHEDULED'");
    expect(sql).toContain('lesson_date >= $2::date');
    expect(params).toEqual(['stu_1', '2026-12-13']);
  });

  it('TimeslotMapper.listUnscheduledSummaryByStudent fills actor-neutral placeholders', async () => {
    const mockDb = createMockDb([
      {
        price_tier_points: 100,
        extra_prep_fee_points: 0,
        holder_account_id: 'acc_1',
        lesson_count: 2,
        total_points: 200,
      },
    ]);
    const mapper = new TimeslotMapper(mockDb);

    const result = await mapper.listUnscheduledSummaryByStudent('stu_1');

    expect(result).toEqual([
      {
        priceTierPoints: 100,
        extraPrepFeePoints: 0,
        holderAccountId: 'acc_1',
        lessonCount: 2,
        totalPoints: 200,
        holderDisplayName: '',
        isOwnedByActor: false,
        requiresAdminFallbackProof: false,
      },
    ]);
  });

  it('TimeslotMapper.hasActiveTeacherUnderMonitor uses current/original teacher and active statuses', async () => {    const mockDb = createMockDb([{ '?column?': 1 }]);
    const mapper = new TimeslotMapper(mockDb);

    const found = await mapper.hasActiveTeacherUnderMonitor('stu_1', 'mon_1');

    expect(found).toBe(true);
    const sql = mockDb.getOne.mock.calls[0][0] as string;
    expect(sql).toContain('FROM dream.timeslots ts');
    expect(sql).toContain('JOIN dream.teacher_profiles t');
    expect(sql).toContain('COALESCE(ts.current_teacher_id, ts.original_teacher_id)');
    expect(sql).toContain("ts.status IN ('UNSCHEDULED', 'SCHEDULED')");
    expect(sql).toContain('t.monitor_profile_id = $2');
    expect(mockDb.getOne.mock.calls[0][1]).toEqual(['stu_1', 'mon_1']);
  });

  it('TimeslotMapper.updateHelper only matches the current holder, not a replaced original teacher', async () => {
    const mockDb = createMockDb([{ '?column?': 1 }]);
    const mapper = new TimeslotMapper(mockDb);

    await expect(
      mapper.hasScheduledOneOnOneForTeacher('stu_1', 'tch_sub')
    ).resolves.toBe(true);
    const oneOnOneSql = mockDb.getOne.mock.calls[0][0] as string;
    expect(oneOnOneSql).toContain(
      'COALESCE(current_teacher_id, original_teacher_id) = $2'
    );
    expect(oneOnOneSql).not.toContain('original_teacher_id = $2 OR');
    expect(mockDb.getOne.mock.calls[0][1]).toEqual(['stu_1', 'tch_sub']);

    await expect(mapper.hasScheduledClassForTeacher('cls_1', 'tch_sub')).resolves.toBe(true);
    const classSql = mockDb.getOne.mock.calls[1][0] as string;
    expect(classSql).toContain(
      'COALESCE(current_teacher_id, original_teacher_id) = $2'
    );
    expect(classSql).not.toContain('original_teacher_id = $2 OR');
    expect(mockDb.getOne.mock.calls[1][1]).toEqual(['cls_1', 'tch_sub']);
  });

  it('ClassStudentMapper finds student membership under a SCHEDULED class lesson held by the teacher', async () => {
    const mockDb = createMockDb([{ '?column?': 1 }]);
    const mapper = new ClassStudentMapper(mockDb);

    await expect(
      mapper.hasActiveMembershipInScheduledClassForTeacher('stu_1', 'tch_sub')
    ).resolves.toBe(true);

    const sql = mockDb.getOne.mock.calls[0][0] as string;
    expect(sql).toContain('FROM dream.class_students cs');
    expect(sql).toContain('JOIN dream.classes c');
    expect(sql).toContain('JOIN dream.timeslots ts ON ts.class_id = c.id');
    expect(sql).toContain("cs.status = 'ACTIVE'");
    expect(sql).toContain("c.status = 'ACTIVE'");
    expect(sql).toContain("ts.status = 'SCHEDULED'");
    expect(sql).toContain(
      'COALESCE(ts.current_teacher_id, ts.original_teacher_id) = $2'
    );
    expect(mockDb.getOne.mock.calls[0][1]).toEqual(['stu_1', 'tch_sub']);
  });

  it('TimeslotMapper markScheduled and unscheduleToPool update dream.timeslots atomically', async () => {
    const client = createMockClient([
      {
        id: 'ts_001',
        slot_kind: 'ONE_ON_ONE',
        status: 'SCHEDULED',
        order_id: 'ord_1',
        student_profile_id: 'stu_1',
        class_id: null,
        holder_account_id: 'mon_1',
        price_tier_points: 100,
        extra_prep_fee_points: 0,
        total_points: 100,
        schedule_kind: 'FIXED',
        cancelled_reason: null,
        lesson_date: '2026-12-02',
        slot_start_at: '09:00:00',
        slot_end_at: '09:30:00',
        lesson_start_at: '2026-12-02T01:00:00.000Z',
        lesson_end_at: '2026-12-02T01:30:00.000Z',
        original_teacher_id: 'tch_1',
        current_teacher_id: 'tch_1',
        actual_student_profile_id: 'stu_1',
        leave_state: 'NONE',
        schedule_batch_id: 'bat_1',
        created_at: new Date(),
        updated_at: new Date(),
      },
    ]);
    const mapper = new TimeslotMapper();

    const scheduled = await mapper.markScheduled(
      {
        id: 'ts_001',
        scheduleKind: 'FIXED',
        lessonDate: '2026-12-02',
        slotStartAt: '09:00',
        slotEndAt: '09:30',
        lessonStartAt: new Date('2026-12-02T01:00:00.000Z'),
        lessonEndAt: new Date('2026-12-02T01:30:00.000Z'),
        originalTeacherId: 'tch_1',
        currentTeacherId: 'tch_1',
        actualStudentProfileId: 'stu_1',
        scheduleBatchId: 'bat_1',
      },
      client
    );
    expect(scheduled?.status).toBe('SCHEDULED');
    expect(scheduled?.slotStartAt).toBe('09:00');
    expect(client.query.mock.calls[0][0]).toContain('UPDATE dream.timeslots');

    await mapper.unscheduleToPool('ts_001', client);
    expect(client.query.mock.calls[1][0]).toContain("SET status = 'UNSCHEDULED'");
  });

  it('TeacherSlotOccupancyMapper inserts 12-char IDs into dream.teacher_slot_occupancies', async () => {
    const client = createMockClient([
      {
        id: 'occ123456789',
        teacher_id: 'tch_1',
        lesson_date: '2026-12-02',
        slot_start_at: '09:00:00',
        slot_end_at: '09:30:00',
        lesson_start_at: new Date('2026-12-02T01:00:00.000Z'),
        lesson_end_at: new Date('2026-12-02T01:30:00.000Z'),
        occupancy_kind: 'LESSON_PRIMARY',
        timeslot_id: 'ts_1',
        renewal_order_id: null,
        hold_student_profile_id: null,
        hold_class_id: null,
        created_at: new Date(),
        updated_at: new Date(),
      },
    ]);
    const mapper = new TeacherSlotOccupancyMapper();

    const rows = await mapper.insertOccupanciesStrict(
      [
        {
          teacherId: 'tch_1',
          lessonDate: '2026-12-02',
          slotStartAt: '09:00',
          slotEndAt: '09:30',
          lessonStartAt: new Date('2026-12-02T01:00:00.000Z'),
          lessonEndAt: new Date('2026-12-02T01:30:00.000Z'),
          occupancyKind: 'LESSON_PRIMARY',
          timeslotId: 'ts_1',
        },
      ],
      client
    );
    expect(rows).toHaveLength(1);
    expect(client.query.mock.calls[0][0]).toContain('INSERT INTO dream.teacher_slot_occupancies');
    const insertedId = client.query.mock.calls[0][1][0] as string;
    expect(insertedId).toHaveLength(12);
  });

  it('SlotOverrideMapper upserts and deletes expired overrides in dream.slot_overrides', async () => {
    const client = createMockClient([
      {
        id: 'ovr123456789',
        teacher_id: 'tch_1',
        lesson_date: '2026-12-05',
        slot_start_at: '10:00:00',
        slot_end_at: '10:30:00',
        lesson_start_at: new Date('2026-12-05T02:00:00.000Z'),
        lesson_end_at: new Date('2026-12-05T02:30:00.000Z'),
        override_type: 'TEMP_OPEN',
        source_before: null,
        reason: null,
        created_by: 'acc_1',
        created_at: new Date(),
        updated_at: new Date(),
      },
    ]);
    const mockDb = createMockDb([{ id: 'old_1' }]);
    const mapper = new SlotOverrideMapper(mockDb);

    const record = await mapper.upsertOverride(
      {
        teacherId: 'tch_1',
        lessonDate: '2026-12-05',
        slotStartAt: '10:00',
        slotEndAt: '10:30',
        lessonStartAt: new Date('2026-12-05T02:00:00.000Z'),
        lessonEndAt: new Date('2026-12-05T02:30:00.000Z'),
        overrideType: 'TEMP_OPEN',
        createdBy: 'acc_1',
      },
      client
    );
    expect(record.overrideType).toBe('TEMP_OPEN');
    expect(client.query.mock.calls[0][0]).toContain('ON CONFLICT (teacher_id, lesson_date, slot_start_at)');

    const deleted = await mapper.deleteExpiredBeforeDate('2026-09-01');
    expect(deleted).toBe(1);
    expect(mockDb.executeQuery).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM dream.slot_overrides'),
      ['2026-09-01']
    );
  });

  it('ScheduleBatchTaskMapper inserts and queries by idempotency_key in dream.schedule_batch_tasks', async () => {
    const client = createMockClient([
      {
        id: 'bat123456789',
        idempotency_key: 'idem_key_1',
        batch_mode: 'FIXED_4W',
        operator_id: 'acc_1',
        operator_role: 'MONITOR',
        teacher_id: 'tch_1',
        student_profile_id: 'stu_1',
        class_id: null,
        price_tier_points: 100,
        scheduled_count: 1,
        remaining_unscheduled_count: 3,
        replaced_renewal_order_id: null,
        pre_scheduled_order_id: 'ordpre000001',
        slot_snapshots_json: [
          { timeslotId: 'ts_1', lessonDate: '2026-12-05', slotStartAt: '09:00', slotEndAt: '09:30' },
        ],
        created_at: new Date(),
      },
    ]);
    const mapper = new ScheduleBatchTaskMapper();

    const created = await mapper.insert(
      {
        idempotencyKey: 'idem_key_1',
        batchMode: 'FIXED_4W',
        operatorId: 'acc_1',
        operatorRole: 'MONITOR',
        teacherId: 'tch_1',
        studentProfileId: 'stu_1',
        priceTierPoints: 100,
        scheduledCount: 1,
        remainingUnscheduledCount: 3,
        preScheduledOrderId: 'ordpre000001',
        slotSnapshotsJson: [
          { timeslotId: 'ts_1', lessonDate: '2026-12-05', slotStartAt: '09:00', slotEndAt: '09:30' },
        ],
      },
      client
    );
    expect(created.batchMode).toBe('FIXED_4W');
    expect(created.preScheduledOrderId).toBe('ordpre000001');
    expect(client.query.mock.calls[0][0]).toContain('INSERT INTO dream.schedule_batch_tasks');
    expect(client.query.mock.calls[0][0]).toContain('pre_scheduled_order_id');
    expect(client.query.mock.calls[0][1]).toContain('ordpre000001');
  });

  it('batch dispatch mappers issue parameterized dream.* queries, populate Maps, and never expose real_name', async () => {
    const mockDb = createMockDb([]);
    const now = new Date('2026-12-01T02:00:00.000Z');

    mockDb.executeQuery.mockResolvedValueOnce([
      {
        id: 'tpl_1',
        teacher_profile_id: 'tch_1',
        slots_by_day: { '1': ['09:00', '09:30'], '2': ['10:00'] },
        version: 1,
        updated_by: null,
        created_at: now,
        updated_at: now,
      },
    ]);
    const tplMapper = new TeacherWeeklyTemplateMapper(mockDb);
    const tplMap = await tplMapper.findAllByTeacherIds(['tch_1']);
    expect(mockDb.executeQuery).toHaveBeenLastCalledWith(
      expect.stringContaining('FROM dream.teacher_weekly_templates'),
      [['tch_1']]
    );
    expect(tplMap.get('tch_1')?.['1']).toEqual(['09:00', '09:30']);
    expect(tplMap.get('tch_1')?.['2']).toEqual(['10:00']);

    const ovMapper = new SlotOverrideMapper(mockDb);
    await ovMapper.findByDateForTeachers('2026-12-01', ['tch_1']);
    expect(mockDb.executeQuery).toHaveBeenLastCalledWith(
      expect.stringContaining('FROM dream.slot_overrides'),
      ['2026-12-01', ['tch_1']]
    );

    const occMapper = new TeacherSlotOccupancyMapper(mockDb);
    await occMapper.findHoldsByDate('2026-12-01');
    expect(mockDb.executeQuery).toHaveBeenLastCalledWith(
      expect.stringContaining("occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')"),
      ['2026-12-01']
    );

    mockDb.executeQuery.mockResolvedValueOnce([{ id: 'stu_1', nickname: 'AliceL12' }]);
    const stuMapper = new StudentProfileMapper(mockDb);
    const stuMap = await stuMapper.findMinimalByIds(['stu_1']);
    const stuSql = mockDb.executeQuery.mock.calls[mockDb.executeQuery.mock.calls.length - 1][0] as string;
    expect(stuSql).toContain('SELECT id, nickname');
    expect(stuSql).not.toContain('real_name');
    expect(stuMap.get('stu_1')).toEqual({ id: 'stu_1', nickname: 'AliceL12' });

    const clsMapper = new ClassMapper(mockDb);
    await clsMapper.findByIds(['cls_1']);
    expect(mockDb.executeQuery).toHaveBeenLastCalledWith(
      expect.stringContaining('FROM dream.classes'),
      [['cls_1']]
    );

    const monMapper = new MonitorProfileMapper(mockDb);
    await monMapper.findByIds(['mon_1']);
    expect(mockDb.executeQuery).toHaveBeenLastCalledWith(
      expect.stringContaining('FROM dream.monitor_profiles'),
      [['mon_1']]
    );

    const anoMapper = new AttendanceAnomalyMapper(mockDb);
    await anoMapper.findActiveByTimeslotIds(['ts_1']);
    expect(mockDb.executeQuery).toHaveBeenLastCalledWith(
      expect.stringContaining("status = 'ACTIVE'"),
      [['ts_1']]
    );

    mockDb.executeQuery.mockResolvedValueOnce([
      {
        id: 'tkt_1',
        timeslot_id: 'ts_1',
        leave_request_id: null,
        slot_kind: 'ONE_ON_ONE',
        original_teacher_id: 'tch_1',
        substitute_teacher_id: 'tch_2',
        status: 'ASSIGNED',
        attribution: 'TEACHER_REASON',
        cancel_code: null,
        is_under_3h: true,
        is_cross_group_rescue: false,
        is_cross_high_tier: false,
        cancel_reason: null,
        handled_by: 'acc_mon_1',
        handled_by_name: 'Monitor Alpha',
        created_at: now,
        updated_at: now,
      },
    ]);
    const tktMapper = new SubstitutionTicketMapper(mockDb);
    const tktMap = await tktMapper.findLatestByTimeslotIds(['ts_1']);
    expect(mockDb.executeQuery).toHaveBeenLastCalledWith(
      expect.stringContaining('SELECT DISTINCT ON (timeslot_id)'),
      [['ts_1']]
    );
    expect(tktMap.get('ts_1')).toMatchObject({
      id: 'tkt_1',
      timeslotId: 'ts_1',
      status: 'ASSIGNED',
      isUnder3h: true,
    });
  });

  it('ClassStudentMapper.listStudentGroupMemberships returns ACTIVE and CLASS_ARCHIVED_READONLY rows', async () => {
    const mockDb = createMockDb([
      {
        class_id: 'cls_active',
        status: 'ACTIVE',
        bound_at: '2026-12-01T00:00:00.000Z',
        unbound_at: null,
      },
      {
        class_id: 'cls_arch',
        status: 'CLASS_ARCHIVED_READONLY',
        bound_at: '2026-11-01T00:00:00.000Z',
        unbound_at: '2026-12-05T00:00:00.000Z',
      },
    ]);

    const mapper = new ClassStudentMapper(mockDb);
    const memberships = await mapper.listStudentGroupMemberships('stu_1');

    expect(mockDb.executeQuery).toHaveBeenCalledWith(
      expect.stringContaining('FROM dream.class_students'),
      ['stu_1']
    );
    expect(mockDb.executeQuery).toHaveBeenCalledWith(
      expect.stringContaining("status IN ('ACTIVE', 'CLASS_ARCHIVED_READONLY')"),
      ['stu_1']
    );
    expect(memberships).toHaveLength(2);
    expect(memberships[0]).toMatchObject({
      classId: 'cls_active',
      status: 'ACTIVE',
      unboundAt: null,
    });
    expect(memberships[0].boundAt).toBeInstanceOf(Date);
    expect(memberships[1]).toMatchObject({
      classId: 'cls_arch',
      status: 'CLASS_ARCHIVED_READONLY',
    });
    expect(memberships[1].unboundAt).toBeInstanceOf(Date);
  });

  it('TimeslotMapper.lockUnscheduledForReallocation scopes by holder_account_id when provided', async () => {
    const client = createMockClient([]);
    const mapper = new TimeslotMapper(createMockDb());

    await mapper.lockUnscheduledForReallocation('stu_1', 100, 0, 2, client);
    expect(client.query).toHaveBeenLastCalledWith(
      expect.not.stringContaining('holder_account_id ='),
      ['stu_1', 100, 0, 2]
    );

    await mapper.lockUnscheduledForReallocation('stu_1', 100, 0, 2, client, 'acc_mon_1');
    const [sql, params] = client.query.mock.calls[1] as [string, unknown[]];
    expect(sql).toContain('AND holder_account_id = $4');
    expect(sql).toContain('LIMIT $5');
    expect(params).toEqual(['stu_1', 100, 0, 'acc_mon_1', 2]);
  });

  it('TimeslotMapper.findBookedTimeslotsByStudents omits student/teacher JOINs while keeping class_students', async () => {
    const mockDb = createMockDb([
      {
        ts_id: 'ts_001',
        resolved_student_profile_id: 'stu_001',
        lesson_date: '2026-04-01',
        slot_start_at: '19:00',
        slot_end_at: '19:25',
        teacher_id: 'tch_001',
        slot_kind: 'ONE_ON_ONE',
        status: 'SCHEDULED',
      },
    ]);
    const mapper = new TimeslotMapper(mockDb);

    const rows = await mapper.findBookedTimeslotsByStudents(['stu_001'], '2026-04-01', 20);
    const [sql] = (mockDb.executeQuery as jest.Mock).mock.calls[0] as [string, unknown[]];

    expect(sql).toContain('LEFT JOIN dream.class_students cs');
    expect(sql).not.toContain('LEFT JOIN dream.student_profiles');
    expect(sql).not.toContain('LEFT JOIN dream.teacher_profiles');
    expect(sql).not.toContain('student_nickname');
    expect(sql).not.toContain('teacher_display_name');
    expect(rows[0]).toEqual({
      tsId: 'ts_001',
      studentProfileId: 'stu_001',
      studentNickname: '',
      lessonDate: '2026-04-01',
      startTime: '19:00',
      endTime: '19:25',
      teacherId: 'tch_001',
      teacherDisplayName: '',
      kind: '1v1',
      status: 'SCHEDULED',
    });
  });

  it('TimeslotMapper.findUpcomingLessonsForStudents omits student_profiles JOIN while keeping cs/c/tp/mp', async () => {
    const mockDb = createMockDb([
      {
        id: 'ts_up_01',
        slot_kind: 'GROUP',
        resolved_student_profile_id: 'stu_001',
        class_id: 'cls_001',
        class_name: 'Group A',
        lesson_date: '2026-04-01',
        slot_start_at: '19:00',
        slot_end_at: '19:25',
        lesson_start_at: '2026-04-01T11:00:00.000Z',
        lesson_end_at: '2026-04-01T11:25:00.000Z',
        teacher_id: 'tch_001',
        teacher_display_name: 'Teacher A',
        teacher_classin_qr_key: 'qr_tch',
        monitor_profile_id: 'mon_001',
        monitor_wechat_qr_key: 'qr_mon',
        leave_state: 'NONE',
      },
    ]);
    const mapper = new TimeslotMapper(mockDb);

    const rows = await mapper.findUpcomingLessonsForStudents(
      ['stu_001'],
      ['cls_001'],
      '2026-04-01T00:00:00.000Z'
    );
    const [sql] = (mockDb.executeQuery as jest.Mock).mock.calls[0] as [string, unknown[]];

    expect(sql).not.toContain('LEFT JOIN dream.student_profiles');
    expect(sql).not.toContain('student_nickname');
    expect(sql).toContain('LEFT JOIN dream.class_students cs');
    expect(sql).toContain('LEFT JOIN dream.classes c');
    expect(sql).toContain('LEFT JOIN dream.teacher_profiles tp');
    expect(sql).toContain('LEFT JOIN dream.monitor_profiles mp');
    expect(sql).toContain('tp.classin_qr_key');
    expect(sql).toContain('mp.wechat_qr_key');
    expect(rows[0].studentNickname).toBe('');
    expect(rows[0].teacherClassinQrKey).toBe('qr_tch');
    expect(rows[0].monitorWechatQrKey).toBe('qr_mon');
  });

  it('TimeslotMapper.findTeacherDashboardSlots omits classes JOIN while keeping student_profiles for student_note', async () => {
    const mockDb = {
      getOne: jest.fn().mockResolvedValue({ cnt: 1 }),
      executeQuery: jest.fn().mockResolvedValue([
        {
          id: 'ts_td_01',
          slot_kind: 'ONE_ON_ONE',
          status: 'SCHEDULED',
          actual_student_profile_id: 'stu_001',
          class_id: null,
          student_nickname: 'Alice',
          student_note: 'Needs phonics review',
          lesson_date: '2026-04-01',
          slot_start_at: '19:00',
          slot_end_at: '19:25',
          original_teacher_id: 'tch_001',
          current_teacher_id: 'tch_001',
        },
      ]),
    } as unknown as DatabaseService;
    const mapper = new TimeslotMapper(mockDb);

    const res = await mapper.findTeacherDashboardSlots({
      teacherProfileId: 'tch_001',
      status: 'SCHEDULED',
      fromDate: '2026-04-01',
      toDate: '2026-04-07',
      order: 'ASC',
      limit: 10,
      offset: 0,
    });
    const [dataSql] = (mockDb.executeQuery as jest.Mock).mock.calls[0] as [string, unknown[]];

    expect(dataSql).not.toContain('LEFT JOIN dream.classes');
    expect(dataSql).not.toContain('class_name');
    expect(dataSql).toContain('LEFT JOIN dream.student_profiles sp');
    expect(dataSql).toContain('sp.student_note');
    expect(res.rows[0].studentNote).toBe('Needs phonics review');
    expect(res.rows[0].className).toBeNull();
  });
});
