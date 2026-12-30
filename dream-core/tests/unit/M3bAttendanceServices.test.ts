/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import type { PoolClient } from 'pg';
import {
  AttendanceAnomalyMapper,
  ClassMapper,
  ClassStudentMapper,
  EntityStateLogMapper,
  LearningProgressMapper,
  OperationRecordMapper,
  SlotOverrideMapper,
  StudentProfileMapper,
  SubstitutionTicketMapper,
  TeacherLeaveRequestMapper,
  TeacherLeaveSlotMapper,
  TeacherSalaryItemMapper,
  TeacherSalaryReportMapper,
  TeacherSlotOccupancyMapper,
  TeacherWeeklyTemplateMapper,
  TimeslotMapper,
} from '../../src/db/index.js';
import {
  AttendanceService,
  FailClosedSettlementFreezeStub,
  LeaveAndRescheduleService,
  type SettlementFreezeCheckPort,
  type TeacherNotesPort,
  SubstitutionService,
  TeacherHistoryService,
} from '../../src/modules/attendance/index.js';
import type { TimeslotRecord } from '../../src/modules/orders/orders.types.js';

function createMockDb(): DatabaseService {
  const client = { query: jest.fn().mockResolvedValue({ rows: [] }) } as unknown as PoolClient;
  return {
    executeTx: jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client)),
    executeQuery: jest.fn().mockResolvedValue([]),
    getOne: jest.fn().mockResolvedValue(null),
  } as unknown as DatabaseService;
}

function makeTimeslot(overrides: Partial<TimeslotRecord> = {}): TimeslotRecord {
  const now = new Date('2026-12-02T00:00:00.000Z');
  return {
    id: 'ts_001',
    slotKind: 'ONE_ON_ONE',
    status: 'SCHEDULED',
    orderId: 'ord_001',
    studentProfileId: 'stu_001',
    classId: null,
    holderAccountId: 'mon_acc_1',
    priceTierPoints: 100,
    extraPrepFeePoints: 0,
    totalPoints: 100,
    scheduleKind: 'TEMP',
    cancelledReason: null,
    lessonDate: '2026-12-02',
    slotStartAt: '10:00',
    slotEndAt: '10:30',
    lessonStartAt: new Date('2026-12-02T02:00:00.000Z'), // 10:00 UTC+8
    lessonEndAt: new Date('2026-12-02T02:30:00.000Z'),
    originalTeacherId: 'tch_1',
    currentTeacherId: 'tch_1',
    actualStudentProfileId: 'stu_001',
    leaveState: 'NONE',
    scheduleBatchId: 'bat_1',
    completedAt: null,
    transferNote: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('M3B LeaveAndRescheduleService', () => {
  it('blocks parent 1v1 leave under 24h and allows >= 24h', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({
      lessonStartAt: new Date('2026-12-02T02:00:00.000Z'), // 10h after fixedNow
    });

    const timeslotMapper = {
      findByIdsForUpdate: jest.fn().mockResolvedValue([ts]),
      unscheduleToPool: jest.fn().mockResolvedValue(ts),
    } as unknown as TimeslotMapper;

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper,
      occupancyMapper: { deleteByTimeslotId: jest.fn() } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
      } as unknown as SubstitutionTicketMapper,
      attendanceAnomalyMapper: { create: jest.fn() } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_1' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      studentOwnershipPort: {
        getStudentOwnership: jest.fn().mockResolvedValue({
          studentProfileId: 'stu_001',
          accountId: 'par_acc_1',
          monitorProfileId: 'mon_1',
        }),
      },
      now: () => new Date('2026-12-01T16:00:00.000Z'),
    });

    await expect(
      service.submitOneOnOneLeave(
        { timeslotIds: ['ts_001'] },
        { accountId: 'par_acc_1', role: 'PARENT' }
      )
    ).rejects.toMatchObject({ errorCode: 'PARENT_LEAVE_UNDER_24H', statusCode: 403 });

    const tsFar = makeTimeslot({
      lessonStartAt: new Date('2026-12-03T02:00:00.000Z'), // 34h after fixedNow
    });
    (timeslotMapper.findByIdsForUpdate as jest.Mock).mockResolvedValueOnce([tsFar]);
    const ok = await service.submitOneOnOneLeave(
      { timeslotIds: ['ts_001'] },
      { accountId: 'par_acc_1', role: 'PARENT' }
    );
    expect(ok.disposition).toBe('UNSCHEDULED');
  });

  it('supports monitor <3h STUDENT_ABSENT_DEDUCT and cross-monitor rescue vs >=3h block', async () => {
    const db = createMockDb();
    const tsUnder3h = makeTimeslot({
      lessonStartAt: new Date('2026-12-02T02:00:00.000Z'), // 2h after now
    });
    const tsOver3h = makeTimeslot({
      id: 'ts_002',
      lessonStartAt: new Date('2026-12-02T06:00:00.000Z'), // 6h after now
    });

    const timeslotMapper = {
      findByIdsForUpdate: jest.fn().mockResolvedValue([tsUnder3h]),
      cancelScheduledByIds: jest.fn().mockResolvedValue([tsUnder3h]),
    } as unknown as TimeslotMapper;

    const anomalyMapper = { create: jest.fn() } as unknown as AttendanceAnomalyMapper;
    const opMapper = {
      append: jest.fn().mockResolvedValue({ id: 'opr_2' }),
    } as unknown as OperationRecordMapper;

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper,
      occupancyMapper: { deleteByTimeslotId: jest.fn() } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
      } as unknown as SubstitutionTicketMapper,
      attendanceAnomalyMapper: anomalyMapper,
      operationRecordMapper: opMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      teacherOwnershipPort: {
        getTeacherOwnership: jest.fn().mockResolvedValue({
          teacherId: 'tch_1',
          monitorProfileId: 'mon_owner',
          status: 'ACTIVE',
          resignationDate: null,
        }),
      },
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    const res = await service.submitOneOnOneLeave(
      { timeslotIds: ['ts_001'], under3hDisposition: 'STUDENT_ABSENT_DEDUCT' },
      { accountId: 'mon_acc_2', role: 'MONITOR', monitorProfileId: 'mon_other' }
    );
    expect(res.disposition).toBe('STUDENT_ABSENT_DEDUCT');
    expect(res.isCrossGroupRescue).toBe(true);
    expect((anomalyMapper.create as jest.Mock).mock.calls[0][0]).toMatchObject({
      recordDomain: 'STUDENT',
      anomalyType: 'STUDENT_ABSENT',
      isIrregularCounted: false,
    });

    (timeslotMapper.findByIdsForUpdate as jest.Mock).mockResolvedValueOnce([tsOver3h]);
    await expect(
      service.submitOneOnOneLeave(
        { timeslotIds: ['ts_002'] },
        { accountId: 'mon_acc_2', role: 'MONITOR', monitorProfileId: 'mon_other' }
      )
    ).rejects.toMatchObject({ errorCode: 'FORBIDDEN_CROSS_MONITOR_ACTION', statusCode: 403 });
  });

  it('requires 1-200 char note for cross-family changeStudent and forbids cross-monitor', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({
      lessonStartAt: new Date('2026-12-02T01:00:00.000Z'), // even <3h
    });

    const dispatchAfterCommit = jest.fn(async () => {});
    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue(ts),
        hasStudent1v1Conflict: jest.fn().mockResolvedValue(false),
        changeActualStudent: jest.fn().mockResolvedValue(ts),
      } as unknown as TimeslotMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_3' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      teacherOwnershipPort: {
        getTeacherOwnership: jest.fn().mockResolvedValue({
          teacherId: 'tch_1',
          monitorProfileId: 'mon_owner',
          status: 'ACTIVE',
          resignationDate: null,
        }),
      },
      studentOwnershipPort: {
        getStudentOwnership: jest.fn().mockImplementation(async (id: string) => ({
          studentProfileId: id,
          accountId: id === 'stu_001' ? 'par_1' : 'par_2',
          monitorProfileId: 'mon_owner',
        })),
      },
      notificationPort: { dispatchAfterCommit },
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    await expect(
      service.changeStudent(
        { timeslotId: 'ts_001', targetStudentProfileId: 'stu_002', crossFamilyNote: 'ok' },
        { accountId: 'mon_acc_2', role: 'MONITOR', monitorProfileId: 'mon_other' }
      )
    ).rejects.toMatchObject({ errorCode: 'FORBIDDEN_CROSS_MONITOR_ACTION', statusCode: 403 });

    await expect(
      service.changeStudent(
        { timeslotId: 'ts_001', targetStudentProfileId: 'stu_002' },
        { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_owner' }
      )
    ).rejects.toMatchObject({ errorCode: 'CROSS_FAMILY_NOTE_REQUIRED', statusCode: 400 });

    const ok = await service.changeStudent(
      {
        timeslotId: 'ts_001',
        targetStudentProfileId: 'stu_002',
        crossFamilyNote: 'Parent A agreed to swap with Parent B',
      },
      { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_owner' }
    );
    expect(ok.isCrossFamily).toBe(true);
    expect(ok.actualStudentProfileId).toBe('stu_002');
    expect(dispatchAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'CHANGE_STUDENT',
        timeslotIds: ['ts_001'],
        payload: expect.objectContaining({
          previousStudentProfileId: 'stu_001',
          actualStudentProfileId: 'stu_002',
          isCrossFamily: true,
        }),
      })
    );
  });

  it('resumeTeacherLeave never auto-cancels already ASSIGNED substitutions', async () => {
    const db = createMockDb();
    const tsPending = makeTimeslot({
      id: 'ts_pending',
      slotStartAt: '10:00',
      leaveState: 'PENDING_REASSIGN',
    });
    const tsAssigned = makeTimeslot({
      id: 'ts_assigned',
      slotStartAt: '10:30',
      currentTeacherId: 'tch_2',
      leaveState: 'NONE',
    });

    const ticketMapper = {
      findActiveByTimeslotIdForUpdate: jest
        .fn()
        .mockResolvedValueOnce({ id: 'sub_pending', status: 'PENDING_ASSIGN' })
        .mockResolvedValueOnce({ id: 'sub_assigned', status: 'ASSIGNED' }),
      markCancelled: jest.fn(),
    } as unknown as SubstitutionTicketMapper;

    const slotOverridePort = {
      applyTeacherLeaveOverrides: jest.fn(),
      restoreTeacherLeaveOverrides: jest.fn(),
    };

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findTeacherLessonsInRange: jest.fn().mockResolvedValue([tsPending, tsAssigned]),
        findByIdsForUpdate: jest.fn().mockResolvedValue([tsPending, tsAssigned]),
        updateLeaveState: jest.fn(),
      } as unknown as TimeslotMapper,
      substitutionTicketMapper: ticketMapper,
      teacherLeaveSlotMapper: {
        deactivateByTimeslotIds: jest.fn(),
        countActiveByLeaveRequestId: jest.fn().mockResolvedValue(0),
      } as unknown as TeacherLeaveSlotMapper,
      teacherLeaveRequestMapper: {
        findActiveByTeacherAndDateForUpdate: jest.fn().mockResolvedValue([{ id: 'tlr_1' }]),
        updateStatus: jest.fn(),
      } as unknown as TeacherLeaveRequestMapper,
      attendanceAnomalyMapper: {
        revokeActiveByTimeslot: jest.fn(),
      } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_4' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      slotOverridePort,
    });

    const res = await service.resumeTeacherLeave(
      { teacherId: 'tch_1', lessonDate: '2026-12-02', slotStartAts: ['10:00', '10:30', '11:00'] },
      { accountId: 'tch_acc_1', role: 'TEACHER', teacherProfileId: 'tch_1' }
    );

    expect(res.resumedTimeslotIds).toEqual(['ts_pending']);
    expect(res.skippedAssignedTimeslotIds).toEqual(['ts_assigned']);
    expect(res.restoredIdleSlots).toEqual(['11:00']);
    expect(ticketMapper.markCancelled).toHaveBeenCalledTimes(1);
    expect(slotOverridePort.restoreTeacherLeaveOverrides).toHaveBeenCalledTimes(1);
  });

  it('persists handoff notes in the leave transaction and retains the snapshot', async () => {
    const db = createMockDb();
    const ts1 = makeTimeslot({
      id: 'ts_h1',
      slotStartAt: '10:00',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      actualStudentProfileId: 'stu_h1',
    });
    const tsGrp = makeTimeslot({
      id: 'ts_hg',
      slotKind: 'GROUP',
      studentProfileId: null,
      actualStudentProfileId: null,
      classId: 'cls_h1',
      slotStartAt: '11:00',
      slotEndAt: '12:00',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
    });

    const create = jest.fn().mockResolvedValue({ id: 'tlr_h1' });
    const applyHandoffNotes = jest
      .fn()
      .mockResolvedValue({ applied: 2, skippedTargetKeys: [] });

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findTeacherScheduledOnDateForUpdate: jest.fn().mockResolvedValue([ts1, tsGrp]),
        updateLeaveState: jest.fn().mockResolvedValue(ts1),
      } as unknown as TimeslotMapper,
      teacherLeaveRequestMapper: { create } as unknown as TeacherLeaveRequestMapper,
      teacherLeaveSlotMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        bulkInsertActive: jest.fn(),
      } as unknown as TeacherLeaveSlotMapper,
      substitutionTicketMapper: {
        create: jest.fn().mockResolvedValue({ id: 'sub_h' }),
      } as unknown as SubstitutionTicketMapper,
      attendanceAnomalyMapper: { create: jest.fn() } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_h' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      teacherNotesPort: { applyHandoffNotes } as unknown as TeacherNotesPort,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    const res = await service.submitTeacherLeave(
      {
        teacherId: 'tch_1',
        lessonDate: '2026-12-02',
        slotStartAts: ['10:00', '11:00'],
        reason: 'Fever',
        handoffNotes: [
          {
            targetType: 'STUDENT',
            targetKey: 'stu_h1',
            studentNote: 'Preview new words',
            processNote: 'Unit 3 warmup',
          },
          { targetType: 'CLASS', targetKey: 'cls_h1', processNote: 'Group warmup' },
        ],
      },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(res.leaveRequestId).toBe('tlr_h1');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        handoffSnapshot: { items: expect.any(Array) },
      }),
      expect.anything()
    );
    expect(applyHandoffNotes).toHaveBeenCalledWith(
      { items: expect.any(Array), actor: expect.objectContaining({ role: 'ADMIN' }) },
      expect.anything()
    );
    const snapshot = create.mock.calls[0][0].handoffSnapshot;
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.items[0]).toMatchObject({ targetType: 'STUDENT', targetKey: 'stu_h1' });
    expect(snapshot.items[1]).toMatchObject({ targetType: 'CLASS', targetKey: 'cls_h1' });
  });

  it('rejects handoff notes for unaffected targets with 400 and creates no leave request', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({
      id: 'ts_aff',
      slotStartAt: '10:00',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      actualStudentProfileId: 'stu_aff',
    });
    const create = jest.fn();

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findTeacherScheduledOnDateForUpdate: jest.fn().mockResolvedValue([ts]),
      } as unknown as TimeslotMapper,
      teacherLeaveRequestMapper: { create } as unknown as TeacherLeaveRequestMapper,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    await expect(
      service.submitTeacherLeave(
        {
          teacherId: 'tch_1',
          lessonDate: '2026-12-02',
          slotStartAts: ['10:00'],
          reason: 'Fever',
          handoffNotes: [
            { targetType: 'STUDENT', targetKey: 'stu_other', studentNote: 'should not apply' },
          ],
        },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'INVALID_HANDOFF_TARGET', statusCode: 400 });
    expect(create).not.toHaveBeenCalled();
  });

  it('keeps the leave when handoff targets are skipped (archived/dissolved) but still retains the snapshot', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({
      id: 'ts_sk',
      slotStartAt: '10:00',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      actualStudentProfileId: 'stu_sk',
    });
    const create = jest.fn().mockResolvedValue({ id: 'tlr_sk' });
    const applyHandoffNotes = jest
      .fn()
      .mockResolvedValue({ applied: 0, skippedTargetKeys: ['stu_sk'] });

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findTeacherScheduledOnDateForUpdate: jest.fn().mockResolvedValue([ts]),
        updateLeaveState: jest.fn().mockResolvedValue(ts),
      } as unknown as TimeslotMapper,
      teacherLeaveRequestMapper: { create } as unknown as TeacherLeaveRequestMapper,
      teacherLeaveSlotMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        bulkInsertActive: jest.fn(),
      } as unknown as TeacherLeaveSlotMapper,
      substitutionTicketMapper: {
        create: jest.fn().mockResolvedValue({ id: 'sub_sk' }),
      } as unknown as SubstitutionTicketMapper,
      attendanceAnomalyMapper: { create: jest.fn() } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_sk' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      teacherNotesPort: { applyHandoffNotes } as unknown as TeacherNotesPort,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    const res = await service.submitTeacherLeave(
      {
        teacherId: 'tch_1',
        lessonDate: '2026-12-02',
        slotStartAts: ['10:00'],
        reason: 'Fever',
        handoffNotes: [{ targetType: 'STUDENT', targetKey: 'stu_sk', studentNote: 'note' }],
      },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(res.leaveRequestId).toBe('tlr_sk');
    expect(applyHandoffNotes).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].handoffSnapshot).toEqual({ items: expect.any(Array) });
  });

  it('rejects handoff notes longer than 3000 characters via Zod validation', async () => {
    const db = createMockDb();
    const create = jest.fn();
    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findTeacherScheduledOnDateForUpdate: jest.fn().mockResolvedValue([]),
      } as unknown as TimeslotMapper,
      teacherLeaveRequestMapper: { create } as unknown as TeacherLeaveRequestMapper,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    const err = await service
      .submitTeacherLeave(
        {
          teacherId: 'tch_1',
          lessonDate: '2026-12-02',
          slotStartAts: ['10:00'],
          reason: 'Fever',
          handoffNotes: [
            { targetType: 'STUDENT', targetKey: 'stu_1', studentNote: 'x'.repeat(3001) },
          ],
        },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
      .catch((e) => e);

    expect(err.issues).toBeDefined();
    expect(create).not.toHaveBeenCalled();
  });

  it('getTeacherLeaveHandoffContext dedupes targets, sorts slotStarts, and scopes teachers to self', async () => {
    const db = createMockDb();
    const tsA = makeTimeslot({
      id: 'ts_ctx_a',
      slotStartAt: '10:00',
      actualStudentProfileId: 'stu_1',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
    });
    const tsB = makeTimeslot({
      id: 'ts_ctx_b',
      slotStartAt: '09:30',
      actualStudentProfileId: 'stu_1',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
    });
    const tsOtherTeacher = makeTimeslot({
      id: 'ts_ctx_c',
      slotStartAt: '11:00',
      actualStudentProfileId: 'stu_2',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_other',
    });
    const tsGrp = makeTimeslot({
      id: 'ts_ctx_g',
      slotKind: 'GROUP',
      studentProfileId: null,
      actualStudentProfileId: null,
      classId: 'cls_1',
      slotStartAt: '11:30',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
    });

    const studentProfileMapper = {
      findById: jest.fn().mockImplementation(async (id: string) => ({
        id,
        englishName: id === 'stu_1' ? 'Alice' : 'Bob',
        status: 'ACTIVE',
        deletedAt: null,
      })),
    } as unknown as StudentProfileMapper;
    const classMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'cls_1',
        shortName: 'Lions',
        status: 'ACTIVE',
        deletedAt: null,
      }),
    } as unknown as ClassMapper;

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findTeacherLessonsInRange: jest
          .fn()
          .mockResolvedValue([tsA, tsB, tsOtherTeacher, tsGrp]),
      } as unknown as TimeslotMapper,
      studentProfileMapper,
      classMapper,
    });

    const res = await service.getTeacherLeaveHandoffContext(
      { teacherId: 'tch_1', lessonDate: '2026-12-02' },
      { accountId: 'tch_acc', role: 'TEACHER', teacherProfileId: 'tch_1' }
    );

    expect(res.targets).toHaveLength(2);
    expect(res.targets.map((target) => target.targetId)).not.toContain('stu_2');
    const stuTarget = res.targets.find((t) => t.targetType === 'STUDENT');
    const clsTarget = res.targets.find((t) => t.targetType === 'CLASS');
    expect(stuTarget).toMatchObject({
      targetType: 'STUDENT',
      targetId: 'stu_1',
      displayName: 'Alice',
      slotStarts: ['09:30', '10:00'],
    });
    expect(clsTarget).toMatchObject({
      targetType: 'CLASS',
      targetId: 'cls_1',
      displayName: 'Lions',
      slotStarts: ['11:30'],
    });

    // Teachers can only view their own context.
    await expect(
      service.getTeacherLeaveHandoffContext(
        { teacherId: 'tch_2', lessonDate: '2026-12-02' },
        { accountId: 'tch_acc', role: 'TEACHER', teacherProfileId: 'tch_1' }
      )
    ).rejects.toMatchObject({ errorCode: 'FORBIDDEN', statusCode: 403 });

    // Monitors and admins are allowed.
    await expect(
      service.getTeacherLeaveHandoffContext(
        { teacherId: 'tch_1', lessonDate: '2026-12-02' },
        { accountId: 'mon_acc', role: 'MONITOR', monitorProfileId: 'mon_1' }
      )
    ).resolves.toMatchObject({ targets: expect.any(Array) });
    await expect(
      service.getTeacherLeaveHandoffContext(
        { teacherId: 'tch_1', lessonDate: '2026-12-02' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).resolves.toMatchObject({ targets: expect.any(Array) });
  });

  it('getTeacherLeaveHandoffContext uses the current teacher like submit, not the original teacher', async () => {
    const db = createMockDb();
    const substitutedIn = makeTimeslot({
      id: 'ts_ctx_in',
      slotStartAt: '09:00',
      actualStudentProfileId: 'stu_in',
      originalTeacherId: 'tch_other',
      currentTeacherId: 'tch_1',
    });
    const substitutedAway = makeTimeslot({
      id: 'ts_ctx_away',
      slotStartAt: '09:30',
      actualStudentProfileId: 'stu_away',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_other',
    });

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findTeacherLessonsInRange: jest
          .fn()
          .mockResolvedValue([substitutedIn, substitutedAway]),
      } as unknown as TimeslotMapper,
      studentProfileMapper: {
        findById: jest.fn().mockImplementation(async (id: string) => ({
          id,
          englishName: id === 'stu_in' ? 'Current Student' : 'Original Student',
          status: 'ACTIVE',
          deletedAt: null,
        })),
      } as unknown as StudentProfileMapper,
      classMapper: {
        findById: jest.fn(),
      } as unknown as ClassMapper,
    });

    const res = await service.getTeacherLeaveHandoffContext(
      { teacherId: 'tch_1', lessonDate: '2026-12-02' },
      { accountId: 'tch_acc', role: 'TEACHER', teacherProfileId: 'tch_1' }
    );

    expect(res.targets).toEqual([
      {
        targetType: 'STUDENT',
        targetId: 'stu_in',
        displayName: 'Current Student',
        slotStarts: ['09:00'],
      },
    ]);
  });
});

describe('M3B SubstitutionService', () => {
  it('ranks candidate teachers deterministically and flags >= +2 tier warning', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({ priceTierPoints: 100 });

    const service = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdsForUpdate: jest.fn().mockResolvedValue([ts]),
        findTaughtBeforeTeacherIds: jest.fn().mockResolvedValue(new Set(['tch_familiar'])),
        countWeeklyBookedByTeachers: jest.fn().mockResolvedValue(
          new Map([
            ['tch_familiar', 10],
            ['tch_same', 5],
            ['tch_minus1', 2],
            ['tch_plus2', 1],
          ])
        ),
      } as unknown as TimeslotMapper,
      occupancyMapper: {
        findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set()),
      } as unknown as TeacherSlotOccupancyMapper,
      candidateTeacherPoolPort: {
        listActiveTeachers: jest.fn().mockResolvedValue([
          {
            teacherId: 'tch_plus2',
            displayName: 'Plus2',
            monitorProfileId: 'mon_1',
            status: 'ACTIVE',
            resignationDate: null,
            currentPriceTierId: 'tier_150',
            currentPricePoints: 150,
          },
          {
            teacherId: 'tch_minus1',
            displayName: 'Minus1',
            monitorProfileId: 'mon_1',
            status: 'ACTIVE',
            resignationDate: null,
            currentPriceTierId: 'tier_80',
            currentPricePoints: 80,
          },
          {
            teacherId: 'tch_same',
            displayName: 'Same',
            monitorProfileId: 'mon_1',
            status: 'ACTIVE',
            resignationDate: null,
            currentPriceTierId: 'tier_100',
            currentPricePoints: 100,
          },
          {
            teacherId: 'tch_familiar',
            displayName: 'Familiar',
            monitorProfileId: 'mon_1',
            status: 'ACTIVE',
            resignationDate: null,
            currentPriceTierId: 'tier_120',
            currentPricePoints: 120,
          },
        ]),
        listActivePriceTiers: jest.fn().mockResolvedValue([
          { id: 'tier_80', points: 80 },
          { id: 'tier_100', points: 100 },
          { id: 'tier_120', points: 120 },
          { id: 'tier_150', points: 150 },
        ]),
      },
      now: () => new Date('2026-12-01T00:00:00.000Z'),
    });

    const result = await service.findCandidateTeachers(
      { timeslotIds: ['ts_001'] },
      { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );

    expect(result.requiresHighTierWarning).toBe(true);
    expect(result.candidates.map((c) => c.teacherId)).toEqual([
      'tch_familiar',
      'tch_same',
      'tch_minus1',
      'tch_plus2',
    ]);
    expect(result.candidates[3].isCrossHighTier).toBe(true);
  });

  it('rejects concurrent claim with HANDLED_BY_OTHER_MONITOR', async () => {
    const db = createMockDb();
    const service = new SubstitutionService({
      db,
      substitutionTicketMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({
          id: 'sub_1',
          timeslotId: 'ts_001',
          status: 'ASSIGNED',
          handledByName: 'Monitor Alice',
        }),
      } as unknown as SubstitutionTicketMapper,
    });

    await expect(
      service.assignTicket(
        { ticketId: 'sub_1', subTeacherId: 'tch_2' },
        { accountId: 'mon_2', role: 'MONITOR', monitorProfileId: 'mon_2' }
      )
    ).rejects.toMatchObject({
      errorCode: 'HANDLED_BY_OTHER_MONITOR',
      statusCode: 409,
    });
  });

  it('revokeSubstitution branches to PENDING_ASSIGN when teacher is still on leave, else CANCELLED', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({ currentTeacherId: 'tch_2', originalTeacherId: 'tch_1' });
    const ticketMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue({
        id: 'sub_1',
        timeslotId: 'ts_001',
        status: 'ASSIGNED',
        attribution: 'TEACHER_REASON',
      }),
      revertToPendingAssign: jest.fn(),
      markCancelled: jest.fn(),
    } as unknown as SubstitutionTicketMapper;
    const leaveSlotMapper = {
      findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue({ id: 'tls_1' }),
    } as unknown as TeacherLeaveSlotMapper;

    const service = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue(ts),
        restoreOriginalTeacher: jest.fn(),
      } as unknown as TimeslotMapper,
      occupancyMapper: {
        deleteByTimeslotIdAndKind: jest.fn(),
      } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: ticketMapper,
      teacherLeaveSlotMapper: leaveSlotMapper,
      teacherLeaveRequestMapper: {
        findEffectiveArchiveForTimeslot: jest.fn().mockResolvedValue(null),
      } as unknown as TeacherLeaveRequestMapper,
      operationRecordMapper: { append: jest.fn() } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      now: () => new Date('2026-12-02T01:00:00.000Z'),
    });

    const onLeaveRes = await service.revokeSubstitution(
      { ticketId: 'sub_1', reason: 'Sub unavailable' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );
    expect(onLeaveRes.resultingTicketStatus).toBe('PENDING_ASSIGN');
    expect(onLeaveRes.resultingLeaveState).toBe('PENDING_REASSIGN');

    (leaveSlotMapper.findActiveByTimeslotIdForUpdate as jest.Mock).mockResolvedValueOnce(null);
    const adminAdjustRes = await service.revokeSubstitution(
      { ticketId: 'sub_1', reason: 'Restore original teacher' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );
    expect(adminAdjustRes.resultingTicketStatus).toBe('CANCELLED');
    expect(adminAdjustRes.resultingLeaveState).toBe('NONE');
  });

  it('releaseExpiredPendingSubstitutions unschedules expired 1v1 PENDING_REASSIGN timeslots', async () => {
    const db = createMockDb();
    const expiredTs = makeTimeslot({
      leaveState: 'PENDING_REASSIGN',
      lessonEndAt: new Date('2026-12-02T01:30:00.000Z'),
    });
    const tsMapper = {
      findExpiredPendingReassign1v1: jest.fn().mockResolvedValue([expiredTs]),
      findByIdForUpdate: jest.fn().mockResolvedValue(expiredTs),
      unscheduleToPool: jest.fn().mockResolvedValue(expiredTs),
    } as unknown as TimeslotMapper;
    const ticketMapper = {
      findActiveByTimeslotIdForUpdate: jest
        .fn()
        .mockResolvedValue({ id: 'sub_exp', status: 'PENDING_ASSIGN' }),
      markCancelled: jest.fn(),
    } as unknown as SubstitutionTicketMapper;

    const service = new SubstitutionService({
      db,
      timeslotMapper: tsMapper,
      occupancyMapper: {
        deleteByTimeslotIdAndKind: jest.fn(),
      } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: ticketMapper,
      teacherLeaveSlotMapper: {
        deactivateByTimeslotIds: jest.fn().mockResolvedValue([{ leaveRequestId: 'tlr_1' }]),
        countActiveByLeaveRequestId: jest.fn().mockResolvedValue(0),
      } as unknown as TeacherLeaveSlotMapper,
      teacherLeaveRequestMapper: {
        updateStatus: jest.fn(),
      } as unknown as TeacherLeaveRequestMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      now: () => new Date('2026-12-02T02:00:00.000Z'),
    });

    const res = await service.releaseExpiredPendingSubstitutions();
    expect(res.releasedTimeslotIds).toEqual(['ts_001']);
    expect(ticketMapper.markCancelled).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sub_exp', cancelCode: 'TIMEOUT_RELEASE' }),
      expect.anything()
    );
  });

  it('releasePendingTimeslotForParent releases a PENDING_REASSIGN 1v1 back to pool', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({ leaveState: 'PENDING_REASSIGN' });

    const timeslotMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(ts),
      unscheduleToPool: jest.fn().mockResolvedValue(ts),
    } as unknown as TimeslotMapper;
    const occupancyMapper = {
      deleteByTimeslotId: jest.fn(),
    } as unknown as TeacherSlotOccupancyMapper;
    const ticketMapper = {
      findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue({
        id: 'sub_1',
        timeslotId: 'ts_001',
        status: 'PENDING_ASSIGN',
      }),
      markCancelled: jest.fn(),
    } as unknown as SubstitutionTicketMapper;
    const leaveSlotMapper = {
      findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue({ id: 'tls_1', leaveRequestId: 'tlr_1' }),
      deactivateByTimeslotIds: jest.fn().mockResolvedValue([{ leaveRequestId: 'tlr_1' }]),
      countActiveByLeaveRequestId: jest.fn().mockResolvedValue(0),
    } as unknown as TeacherLeaveSlotMapper;
    const teacherLeaveRequestMapper = {
      findByIdForUpdate: jest.fn(),
      updateStatus: jest.fn(),
    } as unknown as TeacherLeaveRequestMapper;
    const entityStateLogMapper = {
      append: jest.fn(),
    } as unknown as EntityStateLogMapper;
    const operationRecordMapper = {
      append: jest.fn().mockResolvedValue({ id: 'opr_1' }),
    } as unknown as OperationRecordMapper;
    const studentProfileMapper = {
      isOwnedByAccount: jest.fn().mockResolvedValue(true),
    } as unknown as StudentProfileMapper;
    const notificationPort = {
      dispatchAfterCommit: jest.fn().mockResolvedValue(undefined),
    };

    const service = new SubstitutionService({
      db,
      timeslotMapper,
      occupancyMapper,
      substitutionTicketMapper: ticketMapper,
      teacherLeaveSlotMapper: leaveSlotMapper,
      teacherLeaveRequestMapper,
      entityStateLogMapper,
      operationRecordMapper,
      studentProfileMapper,
      notificationPort,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    const res = await service.releasePendingTimeslotForParent(
      { timeslotId: 'ts_001', reason: 'Family trip' },
      { accountId: 'par_acc_1', role: 'PARENT' }
    );

    expect(res).toEqual({ timeslotId: 'ts_001', ticketId: 'sub_1' });
    expect(occupancyMapper.deleteByTimeslotId).toHaveBeenCalledWith('ts_001', expect.anything());
    expect(timeslotMapper.unscheduleToPool).toHaveBeenCalledWith('ts_001', expect.anything());
    expect(ticketMapper.markCancelled).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sub_1', cancelCode: 'RETURNED_OR_MOVED' }),
      expect.anything()
    );
    expect(leaveSlotMapper.deactivateByTimeslotIds).toHaveBeenCalledWith(['ts_001'], expect.anything());
    expect(teacherLeaveRequestMapper.updateStatus).toHaveBeenCalledWith('tlr_1', 'CLOSED', expect.anything());
    expect(entityStateLogMapper.append).toHaveBeenCalledTimes(2);
    expect(operationRecordMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'PARENT_PENDING_RELEASE', responsibleTeacherId: 'tch_1' }),
      expect.anything()
    );
    expect(notificationPort.dispatchAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'PARENT_PENDING_RELEASE' })
    );
  });

  it('releasePendingTimeslotForParent rejects other parents, ASSIGNED tickets, and non-pending timeslots', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({ leaveState: 'PENDING_REASSIGN' });

    const timeslotMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(ts),
      unscheduleToPool: jest.fn().mockResolvedValue(ts),
    } as unknown as TimeslotMapper;
    const ticketMapper = {
      findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue({
        id: 'sub_1',
        timeslotId: 'ts_001',
        status: 'PENDING_ASSIGN',
      }),
    } as unknown as SubstitutionTicketMapper;
    const studentProfileMapper = {
      isOwnedByAccount: jest.fn().mockResolvedValue(false),
    } as unknown as StudentProfileMapper;

    const service = new SubstitutionService({
      db,
      timeslotMapper,
      substitutionTicketMapper: ticketMapper,
      studentProfileMapper,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    // Non-owning parent -> 403 FORBIDDEN
    await expect(
      service.releasePendingTimeslotForParent(
        { timeslotId: 'ts_001' },
        { accountId: 'par_other', role: 'PARENT' }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });

    // ASSIGNED ticket -> 409 INVALID_TICKET_STATE
    const assignedService = new SubstitutionService({
      db,
      timeslotMapper,
      occupancyMapper: { deleteByTimeslotId: jest.fn() } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue({
          id: 'sub_1',
          timeslotId: 'ts_001',
          status: 'ASSIGNED',
        }),
      } as unknown as SubstitutionTicketMapper,
      studentProfileMapper: {
        isOwnedByAccount: jest.fn().mockResolvedValue(true),
      } as unknown as StudentProfileMapper,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });
    await expect(
      assignedService.releasePendingTimeslotForParent(
        { timeslotId: 'ts_001' },
        { accountId: 'par_acc_1', role: 'PARENT' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'INVALID_TICKET_STATE' });

    // TS not PENDING_REASSIGN -> 409 INVALID_TIMESLOT_STATE
    const nonPendingTs = makeTimeslot({ leaveState: 'NONE' });
    const nonPendingService = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue(nonPendingTs),
      } as unknown as TimeslotMapper,
      studentProfileMapper: {
        isOwnedByAccount: jest.fn().mockResolvedValue(true),
      } as unknown as StudentProfileMapper,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });
    await expect(
      nonPendingService.releasePendingTimeslotForParent(
        { timeslotId: 'ts_001' },
        { accountId: 'par_acc_1', role: 'PARENT' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'INVALID_TIMESLOT_STATE' });
  });

  it('releasePendingTimeslots atomically releases 2 consecutive PENDING_REASSIGN slots with 1 op record and 1 notification', async () => {
    const db = createMockDb();
    const ts1 = makeTimeslot({
      id: 'ts_001',
      leaveState: 'PENDING_REASSIGN',
      slotStartAt: '18:00',
      slotEndAt: '18:30',
      lessonStartAt: new Date('2026-12-02T01:30:00.000Z'),
      lessonEndAt: new Date('2026-12-02T02:00:00.000Z'),
    });
    const ts2 = makeTimeslot({
      id: 'ts_002',
      leaveState: 'PENDING_REASSIGN',
      slotStartAt: '18:30',
      slotEndAt: '19:00',
      lessonStartAt: new Date('2026-12-02T02:00:00.000Z'),
      lessonEndAt: new Date('2026-12-02T02:30:00.000Z'),
    });
    const lockOrder: string[] = [];

    const timeslotMapper = {
      findByIdForUpdate: jest.fn(async (id: string) => {
        lockOrder.push(id);
        return id === 'ts_001' ? ts1 : id === 'ts_002' ? ts2 : null;
      }),
      unscheduleToPool: jest.fn(async (id: string) => (id === 'ts_001' ? ts1 : ts2)),
    } as unknown as TimeslotMapper;
    const occupancyMapper = {
      deleteByTimeslotId: jest.fn().mockResolvedValue(undefined),
    } as unknown as TeacherSlotOccupancyMapper;
    const ticketMapper = {
      findActiveByTimeslotIdForUpdate: jest.fn(async (id: string) => ({
        id: id === 'ts_001' ? 'sub_1' : 'sub_2',
        timeslotId: id,
        status: 'PENDING_ASSIGN',
      })),
      markCancelled: jest.fn().mockResolvedValue(undefined),
    } as unknown as SubstitutionTicketMapper;
    const leaveSlotMapper = {
      findActiveByTimeslotIdForUpdate: jest.fn(async (id: string) => ({
        id: id === 'ts_001' ? 'tls_1' : 'tls_2',
        leaveRequestId: 'tlr_1',
      })),
      deactivateByTimeslotIds: jest.fn().mockResolvedValue([{ leaveRequestId: 'tlr_1' }]),
      countActiveByLeaveRequestId: jest.fn().mockResolvedValue(0),
    } as unknown as TeacherLeaveSlotMapper;
    const teacherLeaveRequestMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'tlr_1', status: 'ACTIVE' }),
      updateStatus: jest.fn().mockResolvedValue(undefined),
    } as unknown as TeacherLeaveRequestMapper;
    const entityStateLogMapper = {
      append: jest.fn().mockResolvedValue(undefined),
    } as unknown as EntityStateLogMapper;
    const operationRecordMapper = {
      append: jest.fn().mockResolvedValue({ id: 'opr_batch_1' }),
    } as unknown as OperationRecordMapper;
    const teacherOwnershipPort = {
      getTeacherOwnership: jest.fn().mockResolvedValue({
        teacherId: 'tch_1',
        monitorProfileId: 'mon_1',
        monitorDisplayName: 'Monitor One',
        status: 'ACTIVE',
        resignationDate: null,
      }),
    };
    const notificationPort = {
      dispatchAfterCommit: jest.fn().mockResolvedValue(undefined),
    };

    const service = new SubstitutionService({
      db,
      timeslotMapper,
      occupancyMapper,
      substitutionTicketMapper: ticketMapper,
      teacherLeaveSlotMapper: leaveSlotMapper,
      teacherLeaveRequestMapper,
      entityStateLogMapper,
      operationRecordMapper,
      teacherOwnershipPort,
      notificationPort,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    // Pass IDs in descending order to verify ascending lock order.
    const res = await service.releasePendingTimeslots(
      { timeslotIds: ['ts_002', 'ts_001'], reason: 'Teacher emergency' },
      { accountId: 'mon_acc_1', accountName: 'Monitor One', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );

    expect(lockOrder).toEqual(['ts_001', 'ts_002']);
    expect(res).toEqual({
      timeslotId: 'ts_001',
      ticketId: 'sub_1',
      timeslotIds: ['ts_001', 'ts_002'],
      ticketIds: ['sub_1', 'sub_2'],
      releasedCount: 2,
      operationRecordId: 'opr_batch_1',
    });
    expect(occupancyMapper.deleteByTimeslotId).toHaveBeenCalledTimes(2);
    expect(timeslotMapper.unscheduleToPool).toHaveBeenCalledTimes(2);
    expect(ticketMapper.markCancelled).toHaveBeenCalledTimes(2);
    expect(leaveSlotMapper.deactivateByTimeslotIds).toHaveBeenCalledWith(
      ['ts_001', 'ts_002'],
      expect.anything()
    );
    expect(teacherLeaveRequestMapper.updateStatus).toHaveBeenCalledWith(
      'tlr_1',
      'CLOSED',
      expect.anything()
    );
    expect(entityStateLogMapper.append).toHaveBeenCalledTimes(4);
    expect(operationRecordMapper.append).toHaveBeenCalledTimes(1);
    expect(operationRecordMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: 'PARENT_PENDING_RELEASE',
        isUnder3h: true,
        isCrossGroupRescue: false,
        contextJson: expect.objectContaining({
          timeslotIds: ['ts_001', 'ts_002'],
          ticketIds: ['sub_1', 'sub_2'],
          releasedCount: 2,
        }),
      }),
      expect.anything()
    );
    expect(notificationPort.dispatchAfterCommit).toHaveBeenCalledTimes(1);
    expect(notificationPort.dispatchAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'PARENT_PENDING_RELEASE',
        timeslotIds: ['ts_001', 'ts_002'],
        payload: { ticketId: 'sub_1', ticketIds: ['sub_1', 'sub_2'] },
      })
    );
  });

  it('releasePendingTimeslots rejects mixed invalid states without partial mutation and enforces validation/cross-group guards', async () => {
    const db = createMockDb();
    const validTs = makeTimeslot({
      id: 'ts_001',
      leaveState: 'PENDING_REASSIGN',
      lessonStartAt: new Date('2026-12-02T02:00:00.000Z'),
    });
    const invalidStateTs = makeTimeslot({
      id: 'ts_002',
      leaveState: 'NONE',
      lessonStartAt: new Date('2026-12-02T02:30:00.000Z'),
    });
    const assignedTicketTs = makeTimeslot({
      id: 'ts_003',
      leaveState: 'PENDING_REASSIGN',
      lessonStartAt: new Date('2026-12-02T02:30:00.000Z'),
    });
    const over3hTs = makeTimeslot({
      id: 'ts_004',
      leaveState: 'PENDING_REASSIGN',
      lessonStartAt: new Date('2026-12-02T03:00:00.000Z'),
    });
    const otherStudentTs = makeTimeslot({
      id: 'ts_005',
      studentProfileId: 'stu_002',
      actualStudentProfileId: 'stu_002',
      leaveState: 'PENDING_REASSIGN',
      lessonStartAt: new Date('2026-12-02T02:30:00.000Z'),
    });

    const tsMap: Record<string, ReturnType<typeof makeTimeslot>> = {
      ts_001: validTs,
      ts_002: invalidStateTs,
      ts_003: assignedTicketTs,
      ts_004: over3hTs,
      ts_005: otherStudentTs,
    };

    const deleteByTimeslotId = jest.fn();
    const unscheduleToPool = jest.fn();
    const markCancelled = jest.fn();
    const appendOp = jest.fn();
    const dispatchAfterCommit = jest.fn();

    const service = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdForUpdate: jest.fn(async (id: string) => tsMap[id] ?? null),
        unscheduleToPool,
      } as unknown as TimeslotMapper,
      occupancyMapper: { deleteByTimeslotId } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn(async (id: string) => ({
          id: `sub_${id}`,
          timeslotId: id,
          status: id === 'ts_003' ? 'ASSIGNED' : 'PENDING_ASSIGN',
        })),
        markCancelled,
      } as unknown as SubstitutionTicketMapper,
      operationRecordMapper: { append: appendOp } as unknown as OperationRecordMapper,
      studentProfileMapper: {
        isOwnedByAccount: jest.fn().mockResolvedValue(true),
      } as unknown as StudentProfileMapper,
      teacherOwnershipPort: {
        getTeacherOwnership: jest.fn().mockResolvedValue({
          teacherId: 'tch_1',
          monitorProfileId: 'mon_owner',
          monitorDisplayName: 'Owner Monitor',
          status: 'ACTIVE',
          resignationDate: null,
        }),
      },
      notificationPort: { dispatchAfterCommit },
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    // Empty / >4 unique / blank IDs -> 400 VALIDATION_FAILED
    await expect(
      service.releasePendingTimeslots(
        { timeslotIds: [] },
        { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_owner' }
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_FAILED' });

    await expect(
      service.releasePendingTimeslots(
        { timeslotIds: ['ts_1', 'ts_2', 'ts_3', 'ts_4', 'ts_5'] },
        { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_owner' }
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_FAILED' });

    await expect(
      service.releasePendingTimeslots(
        { timeslotIds: ['   '] },
        { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_owner' }
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_FAILED' });

    // Mixed valid + invalid leaveState -> 409 INVALID_TIMESLOT_STATE, zero mutations
    await expect(
      service.releasePendingTimeslots(
        { timeslotIds: ['ts_001', 'ts_002'] },
        { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_owner' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'INVALID_TIMESLOT_STATE' });

    // Mixed valid PENDING_ASSIGN + ASSIGNED ticket -> 409 INVALID_TICKET_STATE, zero mutations
    await expect(
      service.releasePendingTimeslots(
        { timeslotIds: ['ts_001', 'ts_003'] },
        { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_owner' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'INVALID_TICKET_STATE' });

    // Cross-group monitor where one slot is >= 3h -> 403 FORBIDDEN_CROSS_MONITOR_ACTION
    await expect(
      service.releasePendingTimeslots(
        { timeslotIds: ['ts_001', 'ts_004'] },
        { accountId: 'mon_other', role: 'MONITOR', monitorProfileId: 'mon_other' }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_CROSS_MONITOR_ACTION' });

    // Parent attempting to release slots from different students -> 400 VALIDATION_FAILED
    await expect(
      service.releasePendingTimeslots(
        { timeslotIds: ['ts_001', 'ts_005'] },
        { accountId: 'par_acc_1', role: 'PARENT' }
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_FAILED' });

    expect(deleteByTimeslotId).not.toHaveBeenCalled();
    expect(unscheduleToPool).not.toHaveBeenCalled();
    expect(markCancelled).not.toHaveBeenCalled();
    expect(appendOp).not.toHaveBeenCalled();
    expect(dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('releasePendingTimeslots deduplicates IDs, allows cross-group <3h batch, and groups notifications by student', async () => {
    const db = createMockDb();
    const ts1 = makeTimeslot({
      id: 'ts_001',
      studentProfileId: 'stu_001',
      actualStudentProfileId: 'stu_001',
      leaveState: 'PENDING_REASSIGN',
      lessonStartAt: new Date('2026-12-02T01:30:00.000Z'),
    });
    const ts2 = makeTimeslot({
      id: 'ts_002',
      studentProfileId: 'stu_002',
      actualStudentProfileId: 'stu_002',
      leaveState: 'PENDING_REASSIGN',
      lessonStartAt: new Date('2026-12-02T02:00:00.000Z'),
    });
    const tsMap: Record<string, ReturnType<typeof makeTimeslot>> = {
      ts_001: ts1,
      ts_002: ts2,
    };

    const appendOp = jest.fn().mockResolvedValue({ id: 'opr_rescue_1' });
    const dispatchAfterCommit = jest.fn().mockResolvedValue(undefined);

    const service = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdForUpdate: jest.fn(async (id: string) => tsMap[id] ?? null),
        unscheduleToPool: jest.fn(async (id: string) => tsMap[id] ?? null),
      } as unknown as TimeslotMapper,
      occupancyMapper: {
        deleteByTimeslotId: jest.fn().mockResolvedValue(undefined),
      } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn(async (id: string) => ({
          id: id === 'ts_001' ? 'sub_1' : 'sub_2',
          timeslotId: id,
          status: 'PENDING_ASSIGN',
        })),
        markCancelled: jest.fn().mockResolvedValue(undefined),
      } as unknown as SubstitutionTicketMapper,
      teacherLeaveSlotMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
      } as unknown as TeacherLeaveSlotMapper,
      entityStateLogMapper: {
        append: jest.fn().mockResolvedValue(undefined),
      } as unknown as EntityStateLogMapper,
      operationRecordMapper: { append: appendOp } as unknown as OperationRecordMapper,
      teacherOwnershipPort: {
        getTeacherOwnership: jest.fn().mockResolvedValue({
          teacherId: 'tch_1',
          monitorProfileId: 'mon_owner',
          monitorDisplayName: 'Owner Monitor',
          status: 'ACTIVE',
          resignationDate: null,
        }),
      },
      notificationPort: { dispatchAfterCommit },
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    const dedupRes = await service.releasePendingTimeslots(
      { timeslotIds: ['ts_001', 'ts_001'] },
      { accountId: 'mon_other', role: 'MONITOR', monitorProfileId: 'mon_other' }
    );
    expect(dedupRes.releasedCount).toBe(1);
    expect(dedupRes.timeslotIds).toEqual(['ts_001']);
    expect(appendOp).toHaveBeenCalledWith(
      expect.objectContaining({
        isCrossGroupRescue: true,
        origOwnerName: 'Owner Monitor',
      }),
      expect.anything()
    );

    appendOp.mockClear();
    dispatchAfterCommit.mockClear();

    const multiStudentRes = await service.releasePendingTimeslots(
      { timeslotIds: ['ts_001', 'ts_002'] },
      { accountId: 'mon_other', role: 'MONITOR', monitorProfileId: 'mon_other' }
    );
    expect(multiStudentRes.releasedCount).toBe(2);
    expect(appendOp).toHaveBeenCalledTimes(1);
    expect(dispatchAfterCommit).toHaveBeenCalledTimes(2);
    expect(dispatchAfterCommit).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        eventType: 'PARENT_PENDING_RELEASE',
        timeslotIds: ['ts_001'],
        isCrossGroupRescue: true,
        origOwnerMonitorId: 'mon_owner',
        payload: { ticketId: 'sub_1', ticketIds: ['sub_1'] },
      })
    );
    expect(dispatchAfterCommit).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        eventType: 'PARENT_PENDING_RELEASE',
        timeslotIds: ['ts_002'],
        isCrossGroupRescue: true,
        origOwnerMonitorId: 'mon_owner',
        payload: { ticketId: 'sub_2', ticketIds: ['sub_2'] },
      })
    );
  });

  it('assignTicket releases leave locks and closes the request when active slots reach zero', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({ originalTeacherId: 'tch_1', currentTeacherId: 'tch_1' });

    const updateStatus = jest.fn();
    const deactivateByTimeslotIds = jest.fn().mockResolvedValue([{ leaveRequestId: 'tlr_1' }]);
    const countActiveByLeaveRequestId = jest.fn().mockResolvedValue(0);

    const service = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue(ts),
        assignSubstituteTeacher: jest.fn().mockResolvedValue(ts),
      } as unknown as TimeslotMapper,
      occupancyMapper: {
        findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set()),
        insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
      } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({
          id: 'sub_1',
          timeslotId: 'ts_001',
          status: 'PENDING_ASSIGN',
          attribution: null,
          handledByName: null,
        }),
        markAssigned: jest.fn().mockResolvedValue({ id: 'sub_1', status: 'ASSIGNED' }),
      } as unknown as SubstitutionTicketMapper,
      teacherLeaveSlotMapper: {
        findActiveByTimeslotIdForUpdate: jest
          .fn()
          .mockResolvedValue({ id: 'tls_1', leaveRequestId: 'tlr_1' }),
        deactivateByTimeslotIds,
        countActiveByLeaveRequestId,
      } as unknown as TeacherLeaveSlotMapper,
      teacherLeaveRequestMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'tlr_1', status: 'ACTIVE' }),
        updateStatus,
      } as unknown as TeacherLeaveRequestMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_1' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      now: () => new Date('2026-12-02T01:00:00.000Z'),
    });

    await service.assignTicket(
      { ticketId: 'sub_1', subTeacherId: 'tch_2' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(deactivateByTimeslotIds).toHaveBeenCalledWith(['ts_001'], expect.anything());
    expect(countActiveByLeaveRequestId).toHaveBeenCalledWith('tlr_1', expect.anything());
    expect(updateStatus).toHaveBeenCalledWith('tlr_1', 'CLOSED', expect.anything());
  });

  it('assignTicket keeps the leave request open when other active slots remain', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({ originalTeacherId: 'tch_1', currentTeacherId: 'tch_1' });

    const updateStatus = jest.fn();
    const deactivateByTimeslotIds = jest.fn().mockResolvedValue([{ leaveRequestId: 'tlr_1' }]);
    const countActiveByLeaveRequestId = jest.fn().mockResolvedValue(2);

    const service = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue(ts),
        assignSubstituteTeacher: jest.fn().mockResolvedValue(ts),
      } as unknown as TimeslotMapper,
      occupancyMapper: {
        findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set()),
        insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
      } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({
          id: 'sub_1',
          timeslotId: 'ts_001',
          status: 'PENDING_ASSIGN',
          attribution: null,
          handledByName: null,
        }),
        markAssigned: jest.fn().mockResolvedValue({ id: 'sub_1', status: 'ASSIGNED' }),
      } as unknown as SubstitutionTicketMapper,
      teacherLeaveSlotMapper: {
        findActiveByTimeslotIdForUpdate: jest
          .fn()
          .mockResolvedValue({ id: 'tls_1', leaveRequestId: 'tlr_1' }),
        deactivateByTimeslotIds,
        countActiveByLeaveRequestId,
      } as unknown as TeacherLeaveSlotMapper,
      teacherLeaveRequestMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'tlr_1', status: 'ACTIVE' }),
        updateStatus,
      } as unknown as TeacherLeaveRequestMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_1' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      now: () => new Date('2026-12-02T01:00:00.000Z'),
    });

    await service.assignTicket(
      { ticketId: 'sub_1', subTeacherId: 'tch_2' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(deactivateByTimeslotIds).toHaveBeenCalledWith(['ts_001'], expect.anything());
    expect(countActiveByLeaveRequestId).toHaveBeenCalledWith('tlr_1', expect.anything());
    expect(updateStatus).not.toHaveBeenCalled();
  });

  it('one-step LEAVE_ONLY creates an ACTIVE leave request, active slots, and links the ticket', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({ originalTeacherId: 'tch_1', currentTeacherId: 'tch_1' });

    const create = jest.fn().mockResolvedValue({ id: 'tlr_new' });
    const bulkInsertActive = jest.fn().mockResolvedValue([
      { id: 'tls_new', leaveRequestId: 'tlr_new', timeslotId: 'ts_001', isActive: true },
    ]);
    const ticketCreate = jest.fn().mockImplementation(async (input: any) => ({
      id: 'sub_new',
      leaveRequestId: input.leaveRequestId,
      status: 'PENDING_ASSIGN',
    }));

    const service = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdsForUpdate: jest.fn().mockResolvedValue([ts]),
        updateLeaveState: jest.fn().mockResolvedValue(ts),
      } as unknown as TimeslotMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        create: ticketCreate,
      } as unknown as SubstitutionTicketMapper,
      teacherLeaveRequestMapper: { create } as unknown as TeacherLeaveRequestMapper,
      teacherLeaveSlotMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        bulkInsertActive,
      } as unknown as TeacherLeaveSlotMapper,
      attendanceAnomalyMapper: { create: jest.fn() } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_1' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    const res = await service.executeOneStep(
      { timeslotIds: ['ts_001'], mode: 'LEAVE_ONLY', reason: 'Teacher sick' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        teacherId: 'tch_1',
        lessonDate: '2026-12-02',
        sourceType: 'MONITOR_PROXY',
        status: 'ACTIVE',
        reason: 'Teacher sick',
        slotStarts: ['10:00'],
        affectedTimeslotIds: ['ts_001'],
        createdBy: 'adm_1',
        createdRole: 'ADMIN',
      }),
      expect.anything()
    );
    expect(bulkInsertActive).toHaveBeenCalledWith('tlr_new', ['ts_001'], expect.anything());
    expect(ticketCreate).toHaveBeenCalledWith(
      expect.objectContaining({ timeslotId: 'ts_001', leaveRequestId: 'tlr_new' }),
      expect.anything()
    );
    expect(res.ticketIds).toEqual(['sub_new']);
  });

  it('one-step LEAVE_ONLY reuses an existing active leave slot without creating a duplicate request', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({ originalTeacherId: 'tch_1', currentTeacherId: 'tch_1' });

    const create = jest.fn();
    const bulkInsertActive = jest.fn();
    const ticketCreate = jest.fn().mockImplementation(async (input: any) => ({
      id: 'sub_existing',
      leaveRequestId: input.leaveRequestId,
      status: 'PENDING_ASSIGN',
    }));

    const service = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdsForUpdate: jest.fn().mockResolvedValue([ts]),
        updateLeaveState: jest.fn().mockResolvedValue(ts),
      } as unknown as TimeslotMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        create: ticketCreate,
      } as unknown as SubstitutionTicketMapper,
      teacherLeaveRequestMapper: { create } as unknown as TeacherLeaveRequestMapper,
      teacherLeaveSlotMapper: {
        findActiveByTimeslotIdForUpdate: jest
          .fn()
          .mockResolvedValue({ id: 'tls_existing', leaveRequestId: 'tlr_existing' }),
        bulkInsertActive,
      } as unknown as TeacherLeaveSlotMapper,
      attendanceAnomalyMapper: { create: jest.fn() } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_1' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    await service.executeOneStep(
      { timeslotIds: ['ts_001'], mode: 'LEAVE_ONLY', reason: 'Teacher sick' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(create).not.toHaveBeenCalled();
    expect(bulkInsertActive).not.toHaveBeenCalled();
    expect(ticketCreate).toHaveBeenCalledWith(
      expect.objectContaining({ timeslotId: 'ts_001', leaveRequestId: null }),
      expect.anything()
    );
  });

  it('one-step ASSIGN releases an existing leave slot and closes the request', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({ originalTeacherId: 'tch_1', currentTeacherId: 'tch_1' });

    const deactivateByTimeslotIds = jest.fn().mockResolvedValue([{ leaveRequestId: 'tlr_1' }]);
    const countActiveByLeaveRequestId = jest.fn().mockResolvedValue(0);
    const updateStatus = jest.fn();

    const service = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdsForUpdate: jest.fn().mockResolvedValue([ts]),
        assignSubstituteTeacher: jest.fn().mockResolvedValue(ts),
      } as unknown as TimeslotMapper,
      occupancyMapper: {
        findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set()),
        insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
      } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'sub_1', status: 'ASSIGNED' }),
      } as unknown as SubstitutionTicketMapper,
      teacherLeaveRequestMapper: {
        create: jest.fn().mockResolvedValue({ id: 'tlr_archive' }),
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'tlr_1', status: 'ACTIVE' }),
        updateStatus,
      } as unknown as TeacherLeaveRequestMapper,
      teacherLeaveSlotMapper: {
        findActiveByTimeslotIdForUpdate: jest
          .fn()
          .mockResolvedValue({ id: 'tls_1', leaveRequestId: 'tlr_1' }),
        deactivateByTimeslotIds,
        countActiveByLeaveRequestId,
      } as unknown as TeacherLeaveSlotMapper,
      attendanceAnomalyMapper: { create: jest.fn() } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_1' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    await service.executeOneStep(
      { timeslotIds: ['ts_001'], mode: 'ASSIGN', subTeacherId: 'tch_2', reason: 'Cover' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(deactivateByTimeslotIds).toHaveBeenCalledWith(['ts_001'], expect.anything());
    expect(countActiveByLeaveRequestId).toHaveBeenCalledWith('tlr_1', expect.anything());
    expect(updateStatus).toHaveBeenCalledWith('tlr_1', 'CLOSED', expect.anything());
  });

  it('closes a multi-slot leave request only once after its last active slot is released', async () => {
    const db = createMockDb();
    const ts1 = makeTimeslot({ id: 'ts_001', originalTeacherId: 'tch_1', currentTeacherId: 'tch_1' });
    const ts2 = makeTimeslot({
      id: 'ts_002',
      slotStartAt: '10:30',
      slotEndAt: '11:00',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
    });

    const updateStatus = jest.fn();
    const countActiveByLeaveRequestId = jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0);

    const service = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdsForUpdate: jest.fn().mockResolvedValue([ts1, ts2]),
        assignSubstituteTeacher: jest.fn().mockResolvedValue(ts1),
      } as unknown as TimeslotMapper,
      occupancyMapper: {
        findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set()),
        insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
      } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async (input: any) => ({
          id: `sub_${input.timeslotId}`,
          status: 'ASSIGNED',
        })),
      } as unknown as SubstitutionTicketMapper,
      teacherLeaveRequestMapper: {
        create: jest.fn().mockResolvedValue({ id: 'tlr_archive' }),
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'tlr_1', status: 'ACTIVE' }),
        updateStatus,
      } as unknown as TeacherLeaveRequestMapper,
      teacherLeaveSlotMapper: {
        findActiveByTimeslotIdForUpdate: jest
          .fn()
          .mockImplementation(async (timeslotId: string) => ({
            id: `tls_${timeslotId}`,
            leaveRequestId: 'tlr_1',
          })),
        deactivateByTimeslotIds: jest.fn().mockResolvedValue([{ leaveRequestId: 'tlr_1' }]),
        countActiveByLeaveRequestId,
      } as unknown as TeacherLeaveSlotMapper,
      attendanceAnomalyMapper: { create: jest.fn() } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_multi' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    await service.executeOneStep(
      { timeslotIds: ['ts_001', 'ts_002'], mode: 'ASSIGN', subTeacherId: 'tch_2', reason: 'Cover' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(countActiveByLeaveRequestId).toHaveBeenCalledTimes(2);
    expect(updateStatus).toHaveBeenCalledTimes(1);
    expect(updateStatus).toHaveBeenCalledWith('tlr_1', 'CLOSED', expect.anything());
  });

  it('one-step ASSIGN records the cross-high-tier flag in the operation record context', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      priceTierPoints: 100,
    });
    const operationRecordAppend = jest.fn().mockResolvedValue({ id: 'opr_cross' });

    const service = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdsForUpdate: jest.fn().mockResolvedValue([ts]),
        assignSubstituteTeacher: jest.fn().mockResolvedValue(ts),
      } as unknown as TimeslotMapper,
      occupancyMapper: {
        findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set()),
        insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
      } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'sub_cross', status: 'ASSIGNED' }),
      } as unknown as SubstitutionTicketMapper,
      teacherLeaveRequestMapper: {
        create: jest.fn().mockResolvedValue({ id: 'tlr_archive' }),
        findByIdForUpdate: jest.fn().mockResolvedValue(null),
      } as unknown as TeacherLeaveRequestMapper,
      teacherLeaveSlotMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
      } as unknown as TeacherLeaveSlotMapper,
      attendanceAnomalyMapper: { create: jest.fn() } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: operationRecordAppend,
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      teacherPricingQueryPort: {
        getEffectiveTierOnDate: jest.fn().mockResolvedValue({ pricePoints: 150 }),
      },
      candidateTeacherPoolPort: {
        listActiveTeachers: jest.fn().mockResolvedValue([]),
        listActivePriceTiers: jest
          .fn()
          .mockResolvedValue([
            { id: 'tier_80', points: 80 },
            { id: 'tier_100', points: 100 },
            { id: 'tier_120', points: 120 },
            { id: 'tier_150', points: 150 },
          ]),
      },
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    const res = await service.executeOneStep(
      { timeslotIds: ['ts_001'], mode: 'ASSIGN', subTeacherId: 'tch_high', reason: 'Cover' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(res.crossTierMarked).toBe(true);
    expect(operationRecordAppend).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: 'ONE_STEP_SUB_ASSIGN',
        contextJson: expect.objectContaining({
          timeslotIds: ['ts_001'],
          isCrossHighTier: true,
        }),
      }),
      expect.anything()
    );
  });
});

describe('M3B AttendanceService & TeacherHistoryService', () => {
  it('enforces lesson_start_at gate, teacher self-anomaly ban, completed rejection, and Fail-Closed settlement guard', async () => {
    const db = createMockDb();
    const tsScheduled = makeTimeslot({
      status: 'SCHEDULED',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_sub_B',
      lessonStartAt: new Date('2026-12-02T02:00:00.000Z'),
    });
    const tsCompleted = makeTimeslot({
      status: 'COMPLETED',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_sub_B',
      lessonStartAt: new Date('2026-12-02T02:00:00.000Z'),
    });

    const timeslotMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(tsScheduled),
    } as unknown as TimeslotMapper;

    const service = new AttendanceService({
      db,
      timeslotMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn(),
        markCancelled: jest.fn(),
      } as unknown as SubstitutionTicketMapper,
      attendanceAnomalyMapper: {
        create: jest.fn().mockResolvedValue({ id: 'ano_1' }),
        revokeActiveByTimeslot: jest.fn(),
      } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_5' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      settlementFreezePort: new FailClosedSettlementFreezeStub(),
      now: () => new Date('2026-12-02T01:00:00.000Z'), // before lessonStartAt
    });

    await expect(
      service.markException(
        { timeslotId: 'ts_001', action: 'TEACHER_ABSENT' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'ATTENDANCE_BEFORE_LESSON_START', statusCode: 400 });

    await expect(
      service.markException(
        { timeslotId: 'ts_001', action: 'TEACHER_ABSENT' },
        { accountId: 'tch_acc', role: 'TEACHER', teacherProfileId: 'tch_sub_B' }
      )
    ).rejects.toMatchObject({ errorCode: 'TEACHER_SELF_ANOMALY_FORBIDDEN', statusCode: 403 });

    const completedUnschedule = jest.fn();
    const completedDeleteOccupancy = jest.fn();
    const afterStartService = new AttendanceService({
      db,
      timeslotMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue(tsCompleted),
        unscheduleToPool: completedUnschedule,
      } as unknown as TimeslotMapper,
      occupancyMapper: {
        deleteByTimeslotId: completedDeleteOccupancy,
      } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn(),
        markCancelled: jest.fn(),
      } as unknown as SubstitutionTicketMapper,
      attendanceAnomalyMapper: {
        create: jest.fn().mockResolvedValue({ id: 'ano_2' }),
        revokeActiveByTimeslot: jest.fn(),
      } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_6' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      settlementFreezePort: new FailClosedSettlementFreezeStub(),
      now: () => new Date('2026-12-02T03:00:00.000Z'),
    });

    await expect(
      afterStartService.markException(
        { timeslotId: 'ts_001', action: 'TEACHER_ABSENT', reason: 'Substitute no-show' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'INVALID_TIMESLOT_STATE', statusCode: 409 });
    expect(completedUnschedule).not.toHaveBeenCalled();
    expect(completedDeleteOccupancy).not.toHaveBeenCalled();

    await expect(
      afterStartService.markException(
        { timeslotId: 'ts_001', action: 'RESTORE_NORMAL' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'SETTLEMENT_GUARD_NOT_READY', statusCode: 503 });

    const frozenGuard: SettlementFreezeCheckPort = {
      isReady: () => true,
      checkAndLockUnfrozenForAnomalyRefund: jest.fn().mockResolvedValue({ isFrozen: true }),
    };
    const frozenService = new AttendanceService({
      db,
      timeslotMapper: { findByIdForUpdate: jest.fn().mockResolvedValue(tsSubCompleted()) } as unknown as TimeslotMapper,
      settlementFreezePort: frozenGuard,
      now: () => new Date('2026-12-02T03:00:00.000Z'),
    });
    await expect(
      frozenService.refundAnomalyUnattended(
        { timeslotId: 'ts_001', responsibility: 'TEACHER', reason: 'Unattended' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'SETTLEMENT_ALREADY_FROZEN', statusCode: 409 });
  });

  function tsSubCompleted(): TimeslotRecord {
    return makeTimeslot({
      status: 'COMPLETED',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_sub_B',
      lessonStartAt: new Date('2026-12-02T02:00:00.000Z'),
    });
  }

  it('returns a regular 1v1 timeslot to the unscheduled pool on teacher absence', async () => {
    const db = createMockDb();
    const ts = makeTimeslot();
    const pooled = makeTimeslot({
      status: 'UNSCHEDULED',
      originalTeacherId: null,
      currentTeacherId: null,
      lessonDate: null,
      slotStartAt: null,
      slotEndAt: null,
      lessonStartAt: null,
      lessonEndAt: null,
    } as Partial<TimeslotRecord>);

    const timeslotMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(ts),
      unscheduleToPool: jest.fn().mockResolvedValue(pooled),
    } as unknown as TimeslotMapper;
    const occupancyMapper = {
      deleteByTimeslotId: jest.fn().mockResolvedValue(1),
    } as unknown as TeacherSlotOccupancyMapper;
    const ticketMapper = {
      findActiveByTimeslotIdForUpdate: jest.fn(),
      markCancelled: jest.fn(),
    } as unknown as SubstitutionTicketMapper;
    const anomalyMapper = {
      create: jest.fn().mockResolvedValue({ id: 'ano_reg' }),
    } as unknown as AttendanceAnomalyMapper;
    const opMapper = {
      append: jest.fn().mockResolvedValue({ id: 'opr_reg' }),
    } as unknown as OperationRecordMapper;
    const entityLogMapper = { append: jest.fn() } as unknown as EntityStateLogMapper;

    const service = new AttendanceService({
      db,
      timeslotMapper,
      occupancyMapper,
      substitutionTicketMapper: ticketMapper,
      attendanceAnomalyMapper: anomalyMapper,
      operationRecordMapper: opMapper,
      entityStateLogMapper: entityLogMapper,
      now: () => new Date('2026-12-02T03:00:00.000Z'),
    });

    const res = await service.markException(
      { timeslotId: 'ts_001', action: 'TEACHER_ABSENT', reason: 'No show' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(res.attributedTeacherId).toBe('tch_1');
    expect(anomalyMapper.create).toHaveBeenCalledWith(
      expect.objectContaining({
        recordDomain: 'TEACHER',
        teacherId: 'tch_1',
        anomalyType: 'TEACHER_ABSENT',
      }),
      expect.anything()
    );
    expect(occupancyMapper.deleteByTimeslotId).toHaveBeenCalledWith('ts_001', expect.anything());
    expect(timeslotMapper.unscheduleToPool).toHaveBeenCalledWith('ts_001', expect.anything());
    expect(ticketMapper.findActiveByTimeslotIdForUpdate).not.toHaveBeenCalled();
    expect(ticketMapper.markCancelled).not.toHaveBeenCalled();
    expect(entityLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'TIMESLOT',
        entityId: 'ts_001',
        fromStatus: 'SCHEDULED',
        toStatus: 'UNSCHEDULED',
        reason: 'TEACHER_ABSENT',
        contextJson: expect.objectContaining({
          attributedTeacherId: 'tch_1',
          slotKind: 'ONE_ON_ONE',
          previousCurrentTeacherId: 'tch_1',
        }),
      }),
      expect.anything()
    );
    expect(opMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        detailSummary: expect.stringContaining('returned to unscheduled pool'),
        contextJson: expect.objectContaining({ returnedToPool: true }),
      }),
      expect.anything()
    );
  });

  it('cancels the substitution ticket and returns the timeslot to the pool on substitute teacher absence', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_B',
    });
    const timeslotMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(ts),
      unscheduleToPool: jest.fn().mockResolvedValue(makeTimeslot({ status: 'UNSCHEDULED' })),
    } as unknown as TimeslotMapper;
    const occupancyMapper = {
      deleteByTimeslotId: jest.fn().mockResolvedValue(2),
    } as unknown as TeacherSlotOccupancyMapper;
    const ticketMapper = {
      findActiveByTimeslotIdForUpdate: jest
        .fn()
        .mockResolvedValue({ id: 'sub_1', status: 'ASSIGNED' }),
      markCancelled: jest.fn().mockResolvedValue({ id: 'sub_1', status: 'CANCELLED' }),
    } as unknown as SubstitutionTicketMapper;
    const anomalyMapper = {
      create: jest.fn().mockResolvedValue({ id: 'ano_sub' }),
    } as unknown as AttendanceAnomalyMapper;
    const entityLogMapper = { append: jest.fn() } as unknown as EntityStateLogMapper;

    const service = new AttendanceService({
      db,
      timeslotMapper,
      occupancyMapper,
      substitutionTicketMapper: ticketMapper,
      attendanceAnomalyMapper: anomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_sub' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: entityLogMapper,
      now: () => new Date('2026-12-02T03:00:00.000Z'),
    });

    const res = await service.markException(
      { timeslotId: 'ts_001', action: 'TEACHER_ABSENT', reason: 'Substitute no-show' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(res.attributedTeacherId).toBe('tch_B');
    expect(anomalyMapper.create).toHaveBeenCalledWith(
      expect.objectContaining({ recordDomain: 'TEACHER', teacherId: 'tch_B' }),
      expect.anything()
    );
    expect(ticketMapper.markCancelled).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sub_1', cancelCode: 'SUBSTITUTE_ABSENT' }),
      expect.anything()
    );
    expect(occupancyMapper.deleteByTimeslotId).toHaveBeenCalledWith('ts_001', expect.anything());
    expect(timeslotMapper.unscheduleToPool).toHaveBeenCalledWith('ts_001', expect.anything());
    expect(entityLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'SUBSTITUTION_TICKET',
        entityId: 'sub_1',
        toStatus: 'CANCELLED',
      }),
      expect.anything()
    );
    expect(entityLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'TIMESLOT',
        entityId: 'ts_001',
        fromStatus: 'SCHEDULED',
        toStatus: 'UNSCHEDULED',
        reason: 'TEACHER_ABSENT',
      }),
      expect.anything()
    );
  });

  it('does not return teacher late or early leave timeslots to the pool', async () => {
    const db = createMockDb();
    const ts = makeTimeslot();
    const unscheduleToPool = jest.fn();
    const deleteByTimeslotId = jest.fn();
    const timeslotMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(ts),
      unscheduleToPool,
    } as unknown as TimeslotMapper;

    const service = new AttendanceService({
      db,
      timeslotMapper,
      occupancyMapper: { deleteByTimeslotId } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: {} as unknown as SubstitutionTicketMapper,
      attendanceAnomalyMapper: {
        create: jest.fn().mockResolvedValue({ id: 'ano_late' }),
      } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_late' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      now: () => new Date('2026-12-02T03:00:00.000Z'),
    });

    await service.markException(
      { timeslotId: 'ts_001', action: 'TEACHER_LATE', reason: 'Late' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(unscheduleToPool).not.toHaveBeenCalled();
    expect(deleteByTimeslotId).not.toHaveBeenCalled();
  });

  it('rejects with 409 and performs no follow-up writes when the pool return loses the concurrency race', async () => {
    const db = createMockDb();
    const ts = makeTimeslot();
    const timeslotMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(ts),
      unscheduleToPool: jest.fn().mockResolvedValue(null),
    } as unknown as TimeslotMapper;
    const opMapper = { append: jest.fn() } as unknown as OperationRecordMapper;
    const entityLogMapper = { append: jest.fn() } as unknown as EntityStateLogMapper;

    const service = new AttendanceService({
      db,
      timeslotMapper,
      occupancyMapper: {
        deleteByTimeslotId: jest.fn().mockResolvedValue(1),
      } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: {} as unknown as SubstitutionTicketMapper,
      attendanceAnomalyMapper: {
        create: jest.fn().mockResolvedValue({ id: 'ano_race' }),
      } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: opMapper,
      entityStateLogMapper: entityLogMapper,
      now: () => new Date('2026-12-02T03:00:00.000Z'),
    });

    await expect(
      service.markException(
        { timeslotId: 'ts_001', action: 'TEACHER_ABSENT' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'INVALID_TIMESLOT_STATE', statusCode: 409 });

    expect(opMapper.append).not.toHaveBeenCalled();
    expect(entityLogMapper.append).not.toHaveBeenCalled();
  });

  it('TeacherHistoryService groups consecutive slots and updates notes for COMPLETED lessons only', async () => {
    const db = createMockDb();
    const s1 = makeTimeslot({
      id: 'ts_a',
      status: 'COMPLETED',
      slotStartAt: '19:00',
      slotEndAt: '19:30',
      lessonStartAt: new Date('2026-12-01T11:00:00.000Z'),
      lessonEndAt: new Date('2026-12-01T11:30:00.000Z'),
    });
    const s2 = makeTimeslot({
      id: 'ts_b',
      status: 'COMPLETED',
      slotStartAt: '19:30',
      slotEndAt: '20:00',
      lessonStartAt: new Date('2026-12-01T11:30:00.000Z'),
      lessonEndAt: new Date('2026-12-01T12:00:00.000Z'),
    });

    const teacherNotesPort = {
      updatePostLessonNotes: jest.fn().mockResolvedValue(undefined),
      applyHandoffNotes: jest.fn().mockResolvedValue({ applied: 0, skippedTargetKeys: [] }),
    };

    const historyService = new TeacherHistoryService({
      db,
      timeslotMapper: {
        findTeacherHistoryLessons: jest.fn().mockResolvedValue([s2, s1]),
        findByIdForUpdate: jest.fn().mockResolvedValue(s1),
      } as unknown as TimeslotMapper,
      teacherNotesPort,
      studentProfileMapper: {
        findById: jest
          .fn()
          .mockResolvedValue({ studentNote: '', status: 'ACTIVE', deletedAt: null }),
      } as unknown as StudentProfileMapper,
      classMapper: {
        findById: jest.fn().mockResolvedValue(null),
      } as unknown as ClassMapper,
      learningProgressMapper: {
        listActiveByTarget: jest.fn().mockResolvedValue([]),
      } as unknown as LearningProgressMapper,
      teacherSalaryItemMapper: {
        listByTimeslotIds: jest.fn().mockResolvedValue([]),
      } as unknown as TeacherSalaryItemMapper,
      teacherSalaryReportMapper: {
        findByIds: jest.fn().mockResolvedValue([]),
      } as unknown as TeacherSalaryReportMapper,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    const listRes = await historyService.listTeachingHistory(
      { range: 'THIS_MONTH' },
      { accountId: 'tch_acc', role: 'TEACHER', teacherProfileId: 'tch_1' }
    );
    expect(listRes.items).toHaveLength(1);
    expect(listRes.items[0].startSlot).toBe('19:00');
    expect(listRes.items[0].endSlot).toBe('20:00');
    expect(listRes.items[0].slotCount).toBe(2);
    expect(listRes.items[0].primaryTimeslotId).toBe('ts_a');
    expect(listRes.summaryStats.normalCount).toBe(2);

    const noteRes = await historyService.updatePostLessonNotes(
      'ts_a',
      { studentNote: 'Great pronunciation today' },
      { accountId: 'tch_acc', role: 'TEACHER', teacherProfileId: 'tch_1' }
    );
    expect(noteRes.updated).toBe(true);
    expect(teacherNotesPort.updatePostLessonNotes).toHaveBeenCalledTimes(1);
  });

  it('maps teaching-history ranges to UTC+8 boundary startAt/endAt', async () => {
    const findTeacherHistoryLessons = jest.fn().mockResolvedValue([]);
    const historyService = new TeacherHistoryService({
      timeslotMapper: { findTeacherHistoryLessons } as unknown as TimeslotMapper,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    const actor = { accountId: 'tch_acc', role: 'TEACHER' as const, teacherProfileId: 'tch_1' };
    const cases: Array<[string, string, string]> = [
      // Monday 00:00 UTC+8 (2026-11-30) through Sunday 24:00 UTC+8 (2026-12-07 00:00)
      ['THIS_WEEK', '2026-11-29T16:00:00.000Z', '2026-12-06T16:00:00.000Z'],
      ['LAST_WEEK', '2026-11-22T16:00:00.000Z', '2026-11-29T16:00:00.000Z'],
      // Month boundaries: 1st 00:00 UTC+8 through next-month 1st 00:00 UTC+8
      ['THIS_MONTH', '2026-11-30T16:00:00.000Z', '2026-12-31T16:00:00.000Z'],
      ['LAST_MONTH', '2026-10-31T16:00:00.000Z', '2026-11-30T16:00:00.000Z'],
      ['2026-10', '2026-09-30T16:00:00.000Z', '2026-10-31T16:00:00.000Z'],
    ];

    for (const [range, startIso, endIso] of cases) {
      findTeacherHistoryLessons.mockClear();
      await historyService.listTeachingHistory({ range }, actor);
      const call = findTeacherHistoryLessons.mock.calls[0][0];
      expect(call.startAt).toEqual(new Date(startIso));
      expect(call.endAt).toEqual(new Date(endIso));
      expect(call.teacherId).toBe('tch_1');
      expect(call.now).toEqual(new Date('2026-12-02T00:00:00.000Z'));
    }
  });

  it('computes summaryStats for NORMAL, SUB_COVER, and SUBBED fulfilled lessons', async () => {
    const db = createMockDb();
    const normal = makeTimeslot({
      id: 'ts_normal',
      status: 'COMPLETED',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
    });
    const subCover = makeTimeslot({
      id: 'ts_cover',
      status: 'COMPLETED',
      originalTeacherId: 'tch_other',
      currentTeacherId: 'tch_1',
    });
    const subbed = makeTimeslot({
      id: 'ts_subbed',
      status: 'SCHEDULED',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_other',
    });

    const historyService = new TeacherHistoryService({
      db,
      timeslotMapper: {
        findTeacherHistoryLessons: jest.fn().mockResolvedValue([normal, subCover, subbed]),
      } as unknown as TimeslotMapper,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    const res = await historyService.listTeachingHistory(
      { range: 'THIS_MONTH' },
      { accountId: 'tch_acc', role: 'TEACHER', teacherProfileId: 'tch_1' }
    );

    expect(res.summaryStats).toEqual({
      normalCount: 1,
      subCoverCount: 1,
      subbedCount: 1,
      exceptionCount: 0,
      billableCount: 2,
    });
  });
});

describe('M3B GROUP Double-Slot Concurrency Fixes', () => {
  it('SubstitutionService expands GROUP timeslots into 2 consecutive 30m slots across findCandidateTeachers, executeOneStep, and assignTicket', async () => {
    const db = createMockDb();
    const grpTs = makeTimeslot({
      id: 'ts_grp_1',
      slotKind: 'GROUP',
      studentProfileId: null,
      actualStudentProfileId: null,
      classId: 'cls_1',
      lessonDate: '2026-12-02',
      slotStartAt: '18:00',
      slotEndAt: '19:00',
      lessonStartAt: new Date('2026-12-02T10:00:00.000Z'), // 18:00 UTC+8
      lessonEndAt: new Date('2026-12-02T11:00:00.000Z'),
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      priceTierPoints: 100,
    });

    const findBusyTeacherIdsInSlots = jest.fn().mockResolvedValue(new Set(['tch_half']));
    const insertOccupanciesStrict = jest.fn().mockResolvedValue([]);
    const assignSubstituteTeacher = jest.fn().mockResolvedValue(grpTs);

    const subService = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdsForUpdate: jest.fn().mockResolvedValue([grpTs]),
        findByIdForUpdate: jest.fn().mockResolvedValue(grpTs),
        assignSubstituteTeacher,
        findTaughtBeforeTeacherIds: jest.fn().mockResolvedValue(new Set()),
        countWeeklyBookedByTeachers: jest.fn().mockResolvedValue(new Map()),
      } as unknown as TimeslotMapper,
      occupancyMapper: {
        findBusyTeacherIdsInSlots,
        insertOccupanciesStrict,
      } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        findByIdForUpdate: jest.fn().mockResolvedValue({
          id: 'tkt_grp_1',
          timeslotId: 'ts_grp_1',
          status: 'PENDING_ASSIGN',
        }),
        create: jest.fn().mockResolvedValue({ id: 'tkt_grp_created', status: 'ASSIGNED' }),
        markAssigned: jest.fn().mockResolvedValue({ id: 'tkt_grp_1', status: 'ASSIGNED' }),
      } as unknown as SubstitutionTicketMapper,
      teacherLeaveRequestMapper: {
        create: jest.fn().mockResolvedValue({ id: 'tlr_arc_1' }),
      } as unknown as TeacherLeaveRequestMapper,
      attendanceAnomalyMapper: { create: jest.fn() } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_sub_grp' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      classOwnershipPort: {
        getClassOwnership: jest.fn().mockResolvedValue({
          classId: 'cls_1',
          monitorProfileId: 'mon_1',
        }),
      },
      candidateTeacherPoolPort: {
        listActiveTeachers: jest.fn().mockResolvedValue([
          {
            teacherId: 'tch_half',
            displayName: 'Half Busy',
            monitorProfileId: 'mon_1',
            status: 'ACTIVE',
            resignationDate: null,
            currentPriceTierId: 'tier_100',
            currentPricePoints: 100,
          },
          {
            teacherId: 'tch_free',
            displayName: 'Free Teacher',
            monitorProfileId: 'mon_1',
            status: 'ACTIVE',
            resignationDate: null,
            currentPriceTierId: 'tier_100',
            currentPricePoints: 100,
          },
        ]),
        listActivePriceTiers: jest.fn().mockResolvedValue([{ id: 'tier_100', points: 100 }]),
      },
      now: () => new Date('2026-12-01T00:00:00.000Z'),
    });

    const candRes = await subService.findCandidateTeachers(
      { timeslotIds: ['ts_grp_1'] },
      { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(findBusyTeacherIdsInSlots).toHaveBeenCalledWith(
      ['tch_half', 'tch_free'],
      [
        { lessonDate: '2026-12-02', slotStartAt: '18:00' },
        { lessonDate: '2026-12-02', slotStartAt: '18:30' },
      ],
      expect.anything()
    );
    expect(candRes.candidates.map((c) => c.teacherId)).toEqual(['tch_free']);

    // One-step ASSIGN inserts 2 strictly 30-min LESSON_SUB_COVER rows
    findBusyTeacherIdsInSlots.mockResolvedValueOnce(new Set());
    await subService.executeOneStep(
      {
        timeslotIds: ['ts_grp_1'],
        mode: 'ASSIGN',
        subTeacherId: 'tch_free',
        attribution: 'TEACHER_REASON',
        reason: 'Group teacher leave',
      },
      { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(insertOccupanciesStrict).toHaveBeenCalledTimes(1);
    const oneStepRows = insertOccupanciesStrict.mock.calls[0][0];
    expect(oneStepRows).toHaveLength(2);
    expect(oneStepRows[0]).toMatchObject({
      teacherId: 'tch_free',
      slotStartAt: '18:00',
      slotEndAt: '18:30',
      occupancyKind: 'LESSON_SUB_COVER',
      timeslotId: 'ts_grp_1',
    });
    expect(oneStepRows[1]).toMatchObject({
      teacherId: 'tch_free',
      slotStartAt: '18:30',
      slotEndAt: '19:00',
      occupancyKind: 'LESSON_SUB_COVER',
      timeslotId: 'ts_grp_1',
    });

    // Two-step assignTicket checks both halves and inserts 2 strictly 30-min rows
    findBusyTeacherIdsInSlots.mockResolvedValueOnce(new Set(['tch_half']));
    await expect(
      subService.assignTicket(
        { ticketId: 'tkt_grp_1', subTeacherId: 'tch_half', attribution: 'TEACHER_REASON' },
        { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_1' }
      )
    ).rejects.toMatchObject({ errorCode: 'SUBSTITUTE_TEACHER_NOT_AVAILABLE', statusCode: 409 });

    findBusyTeacherIdsInSlots.mockResolvedValueOnce(new Set());
    await subService.assignTicket(
      { ticketId: 'tkt_grp_1', subTeacherId: 'tch_free', attribution: 'TEACHER_REASON' },
      { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(insertOccupanciesStrict).toHaveBeenCalledTimes(2);
    expect(insertOccupanciesStrict.mock.calls[1][0]).toHaveLength(2);
  });

  it('LeaveAndRescheduleService.moveSameTeacher supports GROUP double-slot move with ascending student locks, conflict checks, and cross-monitor guard', async () => {
    const db = createMockDb();
    const grpTs = makeTimeslot({
      id: 'ts_grp_move',
      slotKind: 'GROUP',
      studentProfileId: null,
      actualStudentProfileId: null,
      classId: 'cls_1',
      lessonDate: '2026-12-02',
      slotStartAt: '18:00',
      slotEndAt: '19:00',
      lessonStartAt: new Date('2026-12-02T10:00:00.000Z'), // 18:00 UTC+8
      lessonEndAt: new Date('2026-12-02T11:00:00.000Z'),
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
    });

    const lockOrder: string[] = [];
    const studentProfileMapper = {
      findByIdForUpdate: jest.fn(async (id: string) => {
        lockOrder.push(id);
        return { id };
      }),
    } as unknown as StudentProfileMapper;

    const hasStudent1v1Conflict = jest.fn().mockResolvedValue(false);
    const findGroupLessonsByClassIdsInRange = jest.fn().mockResolvedValue([grpTs]);
    const lockByTeacherSlots = jest.fn().mockResolvedValue([]);
    const findBusyTeacherIdsInSlots = jest.fn().mockResolvedValue(new Set());
    const deleteByTimeslotId = jest.fn().mockResolvedValue(2);
    const insertOccupanciesStrict = jest.fn().mockResolvedValue([]);
    const rescheduleSameTeacher = jest.fn().mockResolvedValue(grpTs);

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findByIdsForUpdate: jest.fn().mockResolvedValue([grpTs]),
        hasStudent1v1Conflict,
        findGroupLessonsByClassIdsInRange,
        rescheduleSameTeacher,
      } as unknown as TimeslotMapper,
      occupancyMapper: {
        deleteByTimeslotId,
        hasStudent1v1HoldConflict: jest.fn().mockResolvedValue(false),
        findBusyTeacherIdsInSlots,
        insertOccupanciesStrict,
      } as unknown as TeacherSlotOccupancyMapper,
      classMapper: {
        findByIdForShare: jest.fn().mockResolvedValue({
          id: 'cls_1',
          monitorProfileId: 'mon_1',
        }),
      } as unknown as ClassMapper,
      classStudentMapper: {
        listByClassId: jest.fn().mockResolvedValue([
          { studentProfileId: 'stu_b' },
          { studentProfileId: 'stu_a' },
        ]),
        listActiveClassIdsByStudent: jest.fn().mockResolvedValue(['cls_1']),
      } as unknown as ClassStudentMapper,
      studentProfileMapper,
      slotOverrideMapper: {
        lockByTeacherSlots,
      } as unknown as SlotOverrideMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
      } as unknown as SubstitutionTicketMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_grp_move' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      now: () => new Date('2026-12-01T00:00:00.000Z'),
    });

    // Rejects cross-monitor >=3h
    await expect(
      service.moveSameTeacher(
        {
          timeslotIds: ['ts_grp_move'],
          targetLessonDate: '2026-12-02',
          targetSlotStartAt: '19:00',
        },
        { accountId: 'mon_acc_2', role: 'MONITOR', monitorProfileId: 'mon_other' }
      )
    ).rejects.toMatchObject({ errorCode: 'FORBIDDEN_CROSS_MONITOR_ACTION', statusCode: 403 });

    // Rejects 23:30 start for GROUP
    await expect(
      service.moveSameTeacher(
        {
          timeslotIds: ['ts_grp_move'],
          targetLessonDate: '2026-12-02',
          targetSlotStartAt: '23:30',
        },
        { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_1' }
      )
    ).rejects.toMatchObject({ errorCode: 'INVALID_SLOT_TIME', statusCode: 400 });

    // Allows overlapping self-move (18:00 -> 18:30) and locks students ASC, writes 2x30m rows, updates +60m
    const res = await service.moveSameTeacher(
      {
        timeslotIds: ['ts_grp_move'],
        targetLessonDate: '2026-12-02',
        targetSlotStartAt: '18:30',
      },
      { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(res.movedTimeslotIds).toEqual(['ts_grp_move']);
    expect(lockOrder).toEqual(['stu_a', 'stu_b']);
    expect(deleteByTimeslotId).toHaveBeenCalledWith('ts_grp_move', expect.anything());
    expect(insertOccupanciesStrict).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          slotStartAt: '18:30',
          slotEndAt: '19:00',
          occupancyKind: 'LESSON_PRIMARY',
        }),
        expect.objectContaining({
          slotStartAt: '19:00',
          slotEndAt: '19:30',
          occupancyKind: 'LESSON_PRIMARY',
        }),
      ],
      expect.anything()
    );
    expect(rescheduleSameTeacher).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'ts_grp_move',
        lessonDate: '2026-12-02',
        slotStartAt: '18:30',
        slotEndAt: '19:30',
      }),
      expect.anything()
    );

    // Rejects if an active student has a 1v1 conflict in target slot
    hasStudent1v1Conflict.mockResolvedValueOnce(true);
    await expect(
      service.moveSameTeacher(
        {
          timeslotIds: ['ts_grp_move'],
          targetLessonDate: '2026-12-02',
          targetSlotStartAt: '20:00',
        },
        { accountId: 'acc_adm', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'STUDENT_SLOT_CONFLICT', statusCode: 409 });

    // Rejects if teacher has LEAVE_UNAVAILABLE override in target slot
    lockByTeacherSlots.mockResolvedValueOnce([
      { lessonDate: '2026-12-02', slotStartAt: '20:30', overrideType: 'LEAVE_UNAVAILABLE' },
    ]);
    await expect(
      service.moveSameTeacher(
        {
          timeslotIds: ['ts_grp_move'],
          targetLessonDate: '2026-12-02',
          targetSlotStartAt: '20:00',
        },
        { accountId: 'acc_adm', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'SLOT_CONFLICT_DETECTED', statusCode: 409 });
  });
});

describe('M3B TeacherHistoryService DTO contract & settlement badges', () => {
  interface HistoryServiceOpts {
    lessons?: TimeslotRecord[];
    timeslotForUpdate?: TimeslotRecord;
    salaryItems?: Array<{ timeslotId: string; salaryReportId: string }>;
    salaryReports?: Array<{ id: string; isoWeekCode: string; status: string }>;
    studentProfile?: { studentNote: string; status: string; deletedAt: Date | null } | null;
    classRecord?: { status: string } | null;
    learningProgress?: Array<{ processNote: string }>;
    now?: () => Date;
  }

  function makeHistoryService(opts: HistoryServiceOpts = {}) {
    const db = createMockDb();
    const notesPort = {
      updatePostLessonNotes: jest.fn().mockResolvedValue(undefined),
      applyHandoffNotes: jest.fn().mockResolvedValue({ applied: 0, skippedTargetKeys: [] }),
    };
    const service = new TeacherHistoryService({
      db,
      timeslotMapper: {
        findTeacherHistoryLessons: jest.fn().mockResolvedValue(opts.lessons ?? []),
        findByIdForUpdate: jest.fn().mockResolvedValue(opts.timeslotForUpdate ?? null),
      } as unknown as TimeslotMapper,
      teacherNotesPort: notesPort,
      studentProfileMapper: {
        findById: jest.fn().mockResolvedValue(
          opts.studentProfile === undefined ? null : opts.studentProfile
        ),
      } as unknown as StudentProfileMapper,
      classMapper: {
        findById: jest.fn().mockResolvedValue(opts.classRecord ?? null),
      } as unknown as ClassMapper,
      learningProgressMapper: {
        listActiveByTarget: jest.fn().mockResolvedValue(opts.learningProgress ?? []),
      } as unknown as LearningProgressMapper,
      teacherSalaryItemMapper: {
        listByTimeslotIds: jest.fn().mockResolvedValue(opts.salaryItems ?? []),
      } as unknown as TeacherSalaryItemMapper,
      teacherSalaryReportMapper: {
        findByIds: jest.fn().mockResolvedValue(opts.salaryReports ?? []),
      } as unknown as TeacherSalaryReportMapper,
      now: opts.now ?? (() => new Date('2026-12-02T00:00:00.000Z')),
    });
    return { service, notesPort };
  }

  const teacherActor = { accountId: 'tch_acc', role: 'TEACHER' as const, teacherProfileId: 'tch_1' };

  it('returns the full DTO card with groupKey/startSlot/endSlot/slotCount/primaryTimeslotId/status', async () => {
    const s1 = makeTimeslot({
      id: 'ts_a',
      status: 'COMPLETED',
      lessonDate: '2026-12-01',
      slotStartAt: '19:00',
      slotEndAt: '19:30',
      lessonStartAt: new Date('2026-12-01T11:00:00.000Z'),
      lessonEndAt: new Date('2026-12-01T11:30:00.000Z'),
      completedAt: new Date('2026-12-01T11:30:00.000Z'),
    });
    const s2 = makeTimeslot({
      id: 'ts_b',
      status: 'COMPLETED',
      lessonDate: '2026-12-01',
      slotStartAt: '19:30',
      slotEndAt: '20:00',
      lessonStartAt: new Date('2026-12-01T11:30:00.000Z'),
      lessonEndAt: new Date('2026-12-01T12:00:00.000Z'),
      completedAt: new Date('2026-12-01T12:05:00.000Z'),
    });

    const { service } = makeHistoryService({ lessons: [s2, s1] });
    const res = await service.listTeachingHistory({ range: 'THIS_MONTH' }, teacherActor);

    expect(res.items).toHaveLength(1);
    const card = res.items[0];
    expect(card.groupKey).toBe('2026-12-01:1V1:stu_001:NORMAL:ts_a');
    expect(card.startSlot).toBe('19:00');
    expect(card.endSlot).toBe('20:00');
    expect(card.slotCount).toBe(2);
    expect(card.timeslotIds).toEqual(['ts_a', 'ts_b']);
    expect(card.primaryTimeslotId).toBe('ts_a');
    expect(card.slotKind).toBe('ONE_ON_ONE');
    expect(card.studentProfileId).toBe('stu_001');
    expect(card.status).toBe('COMPLETED');
    expect(card.completedAt).toBe('2026-12-01T12:05:00.000Z');
  });

  it('merges consecutive 1v1 slots with null actualStudentProfileId using the resolved studentProfileId', async () => {
    const s1 = makeTimeslot({
      id: 'ts_res_a',
      status: 'COMPLETED',
      lessonDate: '2026-12-01',
      studentProfileId: 'stu_001',
      actualStudentProfileId: null,
      slotStartAt: '19:00',
      slotEndAt: '19:30',
      lessonStartAt: new Date('2026-12-01T11:00:00.000Z'),
      lessonEndAt: new Date('2026-12-01T11:30:00.000Z'),
    });
    const s2 = makeTimeslot({
      id: 'ts_res_b',
      status: 'COMPLETED',
      lessonDate: '2026-12-01',
      studentProfileId: 'stu_001',
      actualStudentProfileId: null,
      slotStartAt: '19:30',
      slotEndAt: '20:00',
      lessonStartAt: new Date('2026-12-01T11:30:00.000Z'),
      lessonEndAt: new Date('2026-12-01T12:00:00.000Z'),
    });

    const { service } = makeHistoryService({ lessons: [s2, s1] });
    const res = await service.listTeachingHistory({ range: 'THIS_MONTH' }, teacherActor);

    expect(res.items).toHaveLength(1);
    expect(res.items[0].slotCount).toBe(2);
    expect(res.items[0].studentProfileId).toBe('stu_001');
    expect(res.items[0].groupKey).toBe('2026-12-01:1V1:stu_001:NORMAL:ts_res_a');
  });

  it('reads 1v1 student note and the first ACTIVE process note, marking the card editable', async () => {
    const ts = makeTimeslot({ status: 'COMPLETED' });
    const { service } = makeHistoryService({
      lessons: [ts],
      studentProfile: { studentNote: 'Student note X', status: 'ACTIVE', deletedAt: null },
      learningProgress: [{ processNote: 'First binding' }, { processNote: 'Second binding' }],
    });

    const res = await service.listTeachingHistory({ range: 'THIS_MONTH' }, teacherActor);
    expect(res.items[0].studentNote).toBe('Student note X');
    expect(res.items[0].processNote).toBe('First binding');
    expect(res.items[0].isEditable).toBe(true);
  });

  it('returns null student note and the group process note for small classes', async () => {
    const ts = makeTimeslot({
      slotKind: 'GROUP',
      studentProfileId: null,
      actualStudentProfileId: null,
      classId: 'cls_1',
      status: 'COMPLETED',
    });
    const { service } = makeHistoryService({
      lessons: [ts],
      classRecord: { status: 'ACTIVE' },
      learningProgress: [{ processNote: 'Group process note' }],
    });

    const res = await service.listTeachingHistory({ range: 'THIS_MONTH' }, teacherActor);
    expect(res.items[0].studentNote).toBeNull();
    expect(res.items[0].processNote).toBe('Group process note');
    expect(res.items[0].isEditable).toBe(true);
  });

  it.each([
    ['SUBBED', 'NOT_PAYABLE', null],
    ['CANCELLED', 'NOT_PAYABLE', null],
    ['NO_ITEM', 'PENDING_REPORT', null],
    ['DRAFT_REVIEW', 'REPORT_DRAFT', '2026-W48'],
    ['READY_TO_PAY', 'REPORT_READY', '2026-W48'],
    ['PAID', 'PAID', '2026-W48'],
  ] as const)('maps settlement badge for %s', async (scenario, expectedState, isoWeekCode) => {
    const lesson =
      scenario === 'SUBBED'
        ? makeTimeslot({ status: 'COMPLETED', originalTeacherId: 'tch_1', currentTeacherId: 'tch_2' })
        : makeTimeslot({ status: scenario === 'CANCELLED' ? 'CANCELLED' : 'COMPLETED' });

    const salaryItems =
      scenario === 'NO_ITEM'
        ? []
        : [{ timeslotId: 'ts_001', salaryReportId: 'rep_1' }];
    const salaryReports =
      scenario === 'DRAFT_REVIEW' || scenario === 'READY_TO_PAY' || scenario === 'PAID'
        ? [{ id: 'rep_1', isoWeekCode: '2026-W48', status: scenario }]
        : [];

    const { service } = makeHistoryService({ lessons: [lesson], salaryItems, salaryReports });
    const res = await service.listTeachingHistory({ range: 'THIS_MONTH' }, teacherActor);
    expect(res.items[0].settlement.state).toBe(expectedState);
    expect(res.items[0].settlement.isoWeekCode).toBe(isoWeekCode);
    if (expectedState === 'PENDING_REPORT' || expectedState === 'NOT_PAYABLE') {
      expect(res.items[0].settlement.salaryReportId).toBeNull();
    } else {
      expect(res.items[0].settlement.salaryReportId).toBe('rep_1');
    }
  });

  it('disables editing for ARCHIVED students and rejects PATCH notes with 409', async () => {
    const ts = makeTimeslot({ status: 'COMPLETED' });
    const { service, notesPort } = makeHistoryService({
      lessons: [ts],
      timeslotForUpdate: ts,
      studentProfile: { studentNote: '', status: 'ARCHIVED', deletedAt: null },
    });

    const res = await service.listTeachingHistory({ range: 'THIS_MONTH' }, teacherActor);
    expect(res.items[0].isEditable).toBe(false);

    await expect(
      service.updatePostLessonNotes('ts_001', { studentNote: 'Should not write' }, teacherActor)
    ).rejects.toMatchObject({ errorCode: 'INVALID_TIMESLOT_STATE', statusCode: 409 });
    expect(notesPort.updatePostLessonNotes).not.toHaveBeenCalled();
  });

  it('disables editing for dissolved classes and rejects PATCH notes with 409', async () => {
    const ts = makeTimeslot({
      slotKind: 'GROUP',
      studentProfileId: null,
      actualStudentProfileId: null,
      classId: 'cls_1',
      status: 'COMPLETED',
    });
    const { service, notesPort } = makeHistoryService({
      lessons: [ts],
      timeslotForUpdate: ts,
      classRecord: { status: 'DISSOLVED_EARLY' },
    });

    const res = await service.listTeachingHistory({ range: 'THIS_MONTH' }, teacherActor);
    expect(res.items[0].isEditable).toBe(false);

    await expect(
      service.updatePostLessonNotes('ts_001', { processNote: 'Should not write' }, teacherActor)
    ).rejects.toMatchObject({ errorCode: 'INVALID_TIMESLOT_STATE', statusCode: 409 });
    expect(notesPort.updatePostLessonNotes).not.toHaveBeenCalled();
  });

  it('keeps 20-item pagination with hasMore and totalGrouped intact', async () => {
    const lessons: TimeslotRecord[] = [];
    for (let i = 1; i <= 25; i += 1) {
      const day = String(i).padStart(2, '0');
      lessons.push(
        makeTimeslot({
          id: `ts_pg_${i}`,
          status: 'COMPLETED',
          lessonDate: `2026-12-${day}`,
          slotStartAt: '10:00',
          slotEndAt: '10:30',
          lessonStartAt: new Date(`2026-12-${day}T02:00:00.000Z`),
          lessonEndAt: new Date(`2026-12-${day}T02:30:00.000Z`),
        })
      );
    }

    const { service } = makeHistoryService({ lessons });
    const res = await service.listTeachingHistory({ range: 'THIS_MONTH', offset: 0 }, teacherActor);
    expect(res.items).toHaveLength(20);
    expect(res.hasMore).toBe(true);
    expect(res.totalGrouped).toBe(25);
  });
});

describe('M3B teacher leave idle/scheduled split & anomaly buckets', () => {
  const twelveSlots = [
    '08:00', '08:30', '09:00', '09:30', '10:00', '10:30',
    '11:00', '11:30', '12:00', '12:30', '13:00', '13:30',
  ];

  it('splits idle vs scheduled slots, only overrides idle slots, and writes one ticket/anomaly', async () => {
    const db = createMockDb();
    const tsScheduled = makeTimeslot({
      id: 'ts_1100',
      slotStartAt: '11:00',
      slotEndAt: '11:30',
      lessonStartAt: new Date('2026-12-02T03:00:00.000Z'),
      lessonEndAt: new Date('2026-12-02T03:30:00.000Z'),
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      actualStudentProfileId: 'stu_1',
    });

    const applyTeacherLeaveOverrides = jest.fn().mockResolvedValue(undefined);
    const ticketCreate = jest.fn().mockResolvedValue({ id: 'sub_1' });
    const anomalyCreate = jest.fn().mockResolvedValue({ id: 'ano_1' });
    const opAppend = jest.fn().mockResolvedValue({ id: 'opr_1' });

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findTeacherScheduledOnDateForUpdate: jest.fn().mockResolvedValue([tsScheduled]),
        updateLeaveState: jest.fn().mockResolvedValue(tsScheduled),
      } as unknown as TimeslotMapper,
      teacherLeaveRequestMapper: {
        create: jest.fn().mockResolvedValue({ id: 'tlr_1' }),
      } as unknown as TeacherLeaveRequestMapper,
      teacherLeaveSlotMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        bulkInsertActive: jest.fn().mockResolvedValue([]),
      } as unknown as TeacherLeaveSlotMapper,
      substitutionTicketMapper: {
        create: ticketCreate,
      } as unknown as SubstitutionTicketMapper,
      attendanceAnomalyMapper: { create: anomalyCreate } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: { append: opAppend } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      slotOverridePort: { applyTeacherLeaveOverrides, restoreTeacherLeaveOverrides: jest.fn() },
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    const res = await service.submitTeacherLeave(
      {
        teacherId: 'tch_1',
        lessonDate: '2026-12-02',
        slotStartAts: ['10:00', '10:30', '11:00'],
        reason: 'Sick',
      },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(res.idleSlotStarts).toEqual(['10:00', '10:30']);
    expect(applyTeacherLeaveOverrides).toHaveBeenCalledTimes(1);
    expect(applyTeacherLeaveOverrides).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        teacherId: 'tch_1',
        slots: [
          { lessonDate: '2026-12-02', slotStartAt: '10:00' },
          { lessonDate: '2026-12-02', slotStartAt: '10:30' },
        ],
        reason: 'Sick',
        actorAccountId: 'adm_1',
      })
    );
    expect(ticketCreate).toHaveBeenCalledTimes(1);
    expect(anomalyCreate).toHaveBeenCalledTimes(1);
    expect(anomalyCreate).toHaveBeenCalledWith(
      expect.objectContaining({ timeslotId: 'ts_1100', teacherId: 'tch_1' }),
      expect.anything()
    );
    expect(opAppend).toHaveBeenCalledTimes(1);
  });

  it('accepts 12 all-idle slots with no ticket/anomaly/leave-request writes', async () => {
    const db = createMockDb();
    const applyTeacherLeaveOverrides = jest.fn().mockResolvedValue(undefined);
    const ticketCreate = jest.fn();
    const anomalyCreate = jest.fn();
    const leaveCreate = jest.fn();

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findTeacherScheduledOnDateForUpdate: jest.fn().mockResolvedValue([]),
      } as unknown as TimeslotMapper,
      teacherLeaveRequestMapper: { create: leaveCreate } as unknown as TeacherLeaveRequestMapper,
      substitutionTicketMapper: { create: ticketCreate } as unknown as SubstitutionTicketMapper,
      attendanceAnomalyMapper: { create: anomalyCreate } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_12' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      slotOverridePort: { applyTeacherLeaveOverrides, restoreTeacherLeaveOverrides: jest.fn() },
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    const res = await service.submitTeacherLeave(
      { teacherId: 'tch_1', lessonDate: '2026-12-02', slotStartAts: twelveSlots, reason: 'Sick' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(res.leaveRequestId).toBeNull();
    expect(res.idleSlotStarts).toHaveLength(12);
    expect(applyTeacherLeaveOverrides).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ slots: expect.any(Array) })
    );
    expect(applyTeacherLeaveOverrides.mock.calls[0][1].slots).toHaveLength(12);
    expect(ticketCreate).not.toHaveBeenCalled();
    expect(anomalyCreate).not.toHaveBeenCalled();
    expect(leaveCreate).not.toHaveBeenCalled();
  });

  it('rejects 13 leave slots via Zod validation before any write', async () => {
    const db = createMockDb();
    const create = jest.fn();
    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findTeacherScheduledOnDateForUpdate: jest.fn().mockResolvedValue([]),
      } as unknown as TimeslotMapper,
      teacherLeaveRequestMapper: { create } as unknown as TeacherLeaveRequestMapper,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    const err = await service
      .submitTeacherLeave(
        {
          teacherId: 'tch_1',
          lessonDate: '2026-12-02',
          slotStartAts: [...twelveSlots, '14:00'],
          reason: 'Sick',
        },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
      .catch((e) => e);

    expect(err.issues).toBeDefined();
    expect(create).not.toHaveBeenCalled();
  });

  it('buckets teacher-leave anomalies as UNDER_3H / H3_TO_24H / OVER_24H with matching irregular counts', async () => {
    const db = createMockDb();
    const ts2h = makeTimeslot({
      id: 'ts_2h',
      slotStartAt: '10:00',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      lessonStartAt: new Date('2026-12-02T02:00:00.000Z'),
      lessonEndAt: new Date('2026-12-02T02:30:00.000Z'),
    });
    const ts10h = makeTimeslot({
      id: 'ts_10h',
      slotStartAt: '11:00',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      lessonStartAt: new Date('2026-12-02T10:00:00.000Z'),
      lessonEndAt: new Date('2026-12-02T10:30:00.000Z'),
    });
    const ts30h = makeTimeslot({
      id: 'ts_30h',
      slotStartAt: '12:00',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      lessonStartAt: new Date('2026-12-03T06:00:00.000Z'),
      lessonEndAt: new Date('2026-12-03T06:30:00.000Z'),
    });

    const anomalyCreate = jest.fn().mockResolvedValue({ id: 'ano_1' });

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findTeacherScheduledOnDateForUpdate: jest.fn().mockResolvedValue([ts2h, ts10h, ts30h]),
        updateLeaveState: jest.fn().mockResolvedValue(ts2h),
      } as unknown as TimeslotMapper,
      teacherLeaveRequestMapper: {
        create: jest.fn().mockResolvedValue({ id: 'tlr_1' }),
      } as unknown as TeacherLeaveRequestMapper,
      teacherLeaveSlotMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        bulkInsertActive: jest.fn().mockResolvedValue([]),
      } as unknown as TeacherLeaveSlotMapper,
      substitutionTicketMapper: {
        create: jest.fn().mockResolvedValue({ id: 'sub_1' }),
      } as unknown as SubstitutionTicketMapper,
      attendanceAnomalyMapper: { create: anomalyCreate } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_1' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    await service.submitTeacherLeave(
      {
        teacherId: 'tch_1',
        lessonDate: '2026-12-02',
        slotStartAts: ['10:00', '11:00', '12:00'],
        reason: 'Sick',
      },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(anomalyCreate).toHaveBeenCalledTimes(3);
    expect(anomalyCreate.mock.calls[0][0]).toMatchObject({
      recordDomain: 'TEACHER',
      teacherId: 'tch_1',
      timeWindowBucket: 'UNDER_3H',
      isIrregularCounted: true,
    });
    expect(anomalyCreate.mock.calls[1][0]).toMatchObject({
      recordDomain: 'TEACHER',
      teacherId: 'tch_1',
      timeWindowBucket: 'H3_TO_24H',
      isIrregularCounted: true,
    });
    expect(anomalyCreate.mock.calls[2][0]).toMatchObject({
      recordDomain: 'TEACHER',
      teacherId: 'tch_1',
      timeWindowBucket: 'OVER_24H',
      isIrregularCounted: false,
    });
  });
});

describe('M3B substitution attribution guard & exemption', () => {
  it('skips TEACHER anomaly for ADMIN_ADJUST one-step and writes it for TEACHER_REASON', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      lessonStartAt: new Date('2026-12-03T06:00:00.000Z'),
      lessonEndAt: new Date('2026-12-03T06:30:00.000Z'),
    });

    function makeService(anomalyCreate: jest.Mock) {
      return new SubstitutionService({
        db,
        timeslotMapper: {
          findByIdsForUpdate: jest.fn().mockResolvedValue([ts]),
          assignSubstituteTeacher: jest.fn().mockResolvedValue(ts),
        } as unknown as TimeslotMapper,
        occupancyMapper: {
          findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set()),
          insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
        } as unknown as TeacherSlotOccupancyMapper,
        substitutionTicketMapper: {
          findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'sub_1' }),
        } as unknown as SubstitutionTicketMapper,
        teacherLeaveRequestMapper: {
          create: jest.fn().mockResolvedValue({ id: 'tlr_arc' }),
        } as unknown as TeacherLeaveRequestMapper,
        teacherLeaveSlotMapper: {
          findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        } as unknown as TeacherLeaveSlotMapper,
        attendanceAnomalyMapper: { create: anomalyCreate } as unknown as AttendanceAnomalyMapper,
        operationRecordMapper: {
          append: jest.fn().mockResolvedValue({ id: 'opr_1' }),
        } as unknown as OperationRecordMapper,
        entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
        now: () => new Date('2026-12-02T00:00:00.000Z'),
      });
    }

    const adminAnomaly = jest.fn().mockResolvedValue({ id: 'ano_admin' });
    await makeService(adminAnomaly).executeOneStep(
      {
        timeslotIds: ['ts_001'],
        mode: 'ASSIGN',
        subTeacherId: 'tch_2',
        attribution: 'ADMIN_ADJUST',
        reason: 'Admin adjust',
      },
      { accountId: 'adm_1', role: 'ADMIN' }
    );
    expect(adminAnomaly).not.toHaveBeenCalled();

    const reasonAnomaly = jest.fn().mockResolvedValue({ id: 'ano_reason' });
    await makeService(reasonAnomaly).executeOneStep(
      {
        timeslotIds: ['ts_001'],
        mode: 'ASSIGN',
        subTeacherId: 'tch_2',
        attribution: 'TEACHER_REASON',
        reason: 'Sick',
      },
      { accountId: 'adm_1', role: 'ADMIN' }
    );
    expect(reasonAnomaly).toHaveBeenCalledTimes(1);
    expect(reasonAnomaly).toHaveBeenCalledWith(
      expect.objectContaining({
        recordDomain: 'TEACHER',
        teacherId: 'tch_1',
        anomalyType: 'TEACHER_LEAVE',
        isIrregularCounted: false,
      }),
      expect.anything()
    );
  });

  it('requires explicit attribution for >=24h one-step and two-step substitutions, defaulting under 24h', async () => {
    const db = createMockDb();
    const now = () => new Date('2026-12-02T00:00:00.000Z');
    const tsFar = makeTimeslot({
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      lessonStartAt: new Date('2026-12-03T06:00:00.000Z'),
      lessonEndAt: new Date('2026-12-03T06:30:00.000Z'),
    });
    const tsNear = makeTimeslot({
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      lessonStartAt: new Date('2026-12-02T02:00:00.000Z'),
      lessonEndAt: new Date('2026-12-02T02:30:00.000Z'),
    });

    function makeOneStep(
      timeslot: TimeslotRecord,
      ticketCreate: jest.Mock,
      anomalyCreate: jest.Mock
    ) {
      return new SubstitutionService({
        db,
        timeslotMapper: {
          findByIdsForUpdate: jest.fn().mockResolvedValue([timeslot]),
          assignSubstituteTeacher: jest.fn().mockResolvedValue(timeslot),
        } as unknown as TimeslotMapper,
        occupancyMapper: {
          findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set()),
          insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
        } as unknown as TeacherSlotOccupancyMapper,
        substitutionTicketMapper: {
          findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
          create: ticketCreate,
        } as unknown as SubstitutionTicketMapper,
        teacherLeaveRequestMapper: {
          create: jest.fn().mockResolvedValue({ id: 'tlr_arc' }),
        } as unknown as TeacherLeaveRequestMapper,
        teacherLeaveSlotMapper: {
          findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        } as unknown as TeacherLeaveSlotMapper,
        attendanceAnomalyMapper: { create: anomalyCreate } as unknown as AttendanceAnomalyMapper,
        operationRecordMapper: {
          append: jest.fn().mockResolvedValue({ id: 'opr_d' }),
        } as unknown as OperationRecordMapper,
        entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
        now,
      });
    }

    // >=24h without attribution -> 400
    await expect(
      makeOneStep(tsFar, jest.fn(), jest.fn()).executeOneStep(
        { timeslotIds: ['ts_001'], mode: 'ASSIGN', subTeacherId: 'tch_2', reason: 'Cover' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'VALIDATION_FAILED', statusCode: 400 });

    // >=24h with attribution -> success
    const farRes = await makeOneStep(tsFar, jest.fn().mockResolvedValue({ id: 'sub_1' }), jest.fn()).executeOneStep(
      {
        timeslotIds: ['ts_001'],
        mode: 'ASSIGN',
        subTeacherId: 'tch_2',
        attribution: 'ADMIN_ADJUST',
        reason: 'Cover',
      },
      { accountId: 'adm_1', role: 'ADMIN' }
    );
    expect(farRes.ticketIds).toEqual(['sub_1']);

    // <24h without attribution -> success with TEACHER_REASON default
    const nearTicket = jest.fn().mockImplementation(async (input: any) => ({
      id: 'sub_1',
      attribution: input.attribution,
    }));
    await makeOneStep(tsNear, nearTicket, jest.fn()).executeOneStep(
      { timeslotIds: ['ts_001'], mode: 'ASSIGN', subTeacherId: 'tch_2', reason: 'Cover' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );
    expect(nearTicket).toHaveBeenCalledWith(
      expect.objectContaining({ attribution: 'TEACHER_REASON' }),
      expect.anything()
    );

    // Two-step assignTicket >=24h without attribution -> 400 and no writes
    const markAssigned = jest.fn();
    const assignService = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue(tsFar),
        assignSubstituteTeacher: jest.fn(),
      } as unknown as TimeslotMapper,
      occupancyMapper: {
        findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set()),
        insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
      } as unknown as TeacherSlotOccupancyMapper,
      substitutionTicketMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({
          id: 'sub_1',
          timeslotId: 'ts_001',
          status: 'PENDING_ASSIGN',
          attribution: null,
          handledByName: null,
        }),
        markAssigned,
      } as unknown as SubstitutionTicketMapper,
      teacherLeaveSlotMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
      } as unknown as TeacherLeaveSlotMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_a' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      now,
    });
    await expect(
      assignService.assignTicket(
        { ticketId: 'sub_1', subTeacherId: 'tch_2' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'VALIDATION_FAILED', statusCode: 400 });
    expect(markAssigned).not.toHaveBeenCalled();
  });

  it('treats exactly 24h as requiring attribution and just-under-24h as TEACHER_REASON default', async () => {
    const db = createMockDb();
    const now = () => new Date('2026-12-02T00:00:00.000Z');
    const ts24 = makeTimeslot({
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      lessonStartAt: new Date('2026-12-03T00:00:00.000Z'), // exactly 24h
      lessonEndAt: new Date('2026-12-03T00:30:00.000Z'),
    });
    const tsUnder = makeTimeslot({
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      lessonStartAt: new Date('2026-12-02T23:59:24.000Z'), // 23.99h
      lessonEndAt: new Date('2026-12-03T00:29:24.000Z'),
    });

    function makeService(timeslot: TimeslotRecord, ticketCreate: jest.Mock) {
      return new SubstitutionService({
        db,
        timeslotMapper: {
          findByIdsForUpdate: jest.fn().mockResolvedValue([timeslot]),
          assignSubstituteTeacher: jest.fn().mockResolvedValue(timeslot),
        } as unknown as TimeslotMapper,
        occupancyMapper: {
          findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set()),
          insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
        } as unknown as TeacherSlotOccupancyMapper,
        substitutionTicketMapper: {
          findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
          create: ticketCreate,
        } as unknown as SubstitutionTicketMapper,
        teacherLeaveRequestMapper: {
          create: jest.fn().mockResolvedValue({ id: 'tlr_arc' }),
        } as unknown as TeacherLeaveRequestMapper,
        teacherLeaveSlotMapper: {
          findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        } as unknown as TeacherLeaveSlotMapper,
        attendanceAnomalyMapper: { create: jest.fn() } as unknown as AttendanceAnomalyMapper,
        operationRecordMapper: {
          append: jest.fn().mockResolvedValue({ id: 'opr_b' }),
        } as unknown as OperationRecordMapper,
        entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
        now,
      });
    }

    await expect(
      makeService(ts24, jest.fn()).executeOneStep(
        { timeslotIds: ['ts_001'], mode: 'ASSIGN', subTeacherId: 'tch_2', reason: 'Cover' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'VALIDATION_FAILED', statusCode: 400 });

    const underTicket = jest.fn().mockImplementation(async (input: any) => ({
      id: 'sub_1',
      attribution: input.attribution,
    }));
    await makeService(tsUnder, underTicket).executeOneStep(
      { timeslotIds: ['ts_001'], mode: 'ASSIGN', subTeacherId: 'tch_2', reason: 'Cover' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );
    expect(underTicket).toHaveBeenCalledWith(
      expect.objectContaining({ attribution: 'TEACHER_REASON' }),
      expect.anything()
    );
  });

  it('handles mixed-window one-step with per-slot attribution resolution', async () => {
    const db = createMockDb();
    const now = () => new Date('2026-12-02T00:00:00.000Z');
    const tsNear = makeTimeslot({
      id: 'ts_near',
      slotStartAt: '10:00',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      lessonStartAt: new Date('2026-12-02T02:00:00.000Z'),
      lessonEndAt: new Date('2026-12-02T02:30:00.000Z'),
    });
    const tsFar = makeTimeslot({
      id: 'ts_far',
      slotStartAt: '11:00',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      lessonStartAt: new Date('2026-12-03T06:00:00.000Z'),
      lessonEndAt: new Date('2026-12-03T06:30:00.000Z'),
    });

    function makeService(ticketCreate: jest.Mock) {
      return new SubstitutionService({
        db,
        timeslotMapper: {
          findByIdsForUpdate: jest.fn().mockResolvedValue([tsNear, tsFar]),
          assignSubstituteTeacher: jest.fn().mockResolvedValue(tsNear),
        } as unknown as TimeslotMapper,
        occupancyMapper: {
          findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set()),
          insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
        } as unknown as TeacherSlotOccupancyMapper,
        substitutionTicketMapper: {
          findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
          create: ticketCreate,
        } as unknown as SubstitutionTicketMapper,
        teacherLeaveRequestMapper: {
          create: jest.fn().mockResolvedValue({ id: 'tlr_arc' }),
        } as unknown as TeacherLeaveRequestMapper,
        teacherLeaveSlotMapper: {
          findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        } as unknown as TeacherLeaveSlotMapper,
        attendanceAnomalyMapper: { create: jest.fn() } as unknown as AttendanceAnomalyMapper,
        operationRecordMapper: {
          append: jest.fn().mockResolvedValue({ id: 'opr_m' }),
        } as unknown as OperationRecordMapper,
        entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
        now,
      });
    }

    await expect(
      makeService(jest.fn().mockResolvedValue({ id: 'sub_1', attribution: 'TEACHER_REASON' })).executeOneStep(
        { timeslotIds: ['ts_near', 'ts_far'], mode: 'ASSIGN', subTeacherId: 'tch_2', reason: 'Cover' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'VALIDATION_FAILED', statusCode: 400 });

    const ticketCreate = jest.fn().mockImplementation(async (input: any) => ({
      id: `sub_${input.timeslotId}`,
      attribution: input.attribution,
    }));
    await makeService(ticketCreate).executeOneStep(
      {
        timeslotIds: ['ts_near', 'ts_far'],
        mode: 'ASSIGN',
        subTeacherId: 'tch_2',
        attribution: 'ADMIN_ADJUST',
        reason: 'Cover',
      },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    const nearCall = ticketCreate.mock.calls.find((c) => c[0].timeslotId === 'ts_near');
    const farCall = ticketCreate.mock.calls.find((c) => c[0].timeslotId === 'ts_far');
    expect(nearCall[0].attribution).toBe('TEACHER_REASON');
    expect(farCall[0].attribution).toBe('ADMIN_ADJUST');
  });

  it('two-step assignTicket success applies explicit and default attribution', async () => {
    const db = createMockDb();
    const now = () => new Date('2026-12-02T00:00:00.000Z');
    const tsFar = makeTimeslot({
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      lessonStartAt: new Date('2026-12-03T06:00:00.000Z'),
      lessonEndAt: new Date('2026-12-03T06:30:00.000Z'),
    });
    const tsNear = makeTimeslot({
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      lessonStartAt: new Date('2026-12-02T02:00:00.000Z'),
      lessonEndAt: new Date('2026-12-02T02:30:00.000Z'),
    });

    function makeAssignService(timeslot: TimeslotRecord, markAssigned: jest.Mock) {
      return new SubstitutionService({
        db,
        timeslotMapper: {
          findByIdForUpdate: jest.fn().mockResolvedValue(timeslot),
          assignSubstituteTeacher: jest.fn().mockResolvedValue(timeslot),
        } as unknown as TimeslotMapper,
        occupancyMapper: {
          findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set()),
          insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
        } as unknown as TeacherSlotOccupancyMapper,
        substitutionTicketMapper: {
          findByIdForUpdate: jest.fn().mockResolvedValue({
            id: 'sub_1',
            timeslotId: 'ts_001',
            status: 'PENDING_ASSIGN',
            attribution: null,
            handledByName: null,
          }),
          markAssigned,
        } as unknown as SubstitutionTicketMapper,
        teacherLeaveSlotMapper: {
          findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        } as unknown as TeacherLeaveSlotMapper,
        operationRecordMapper: {
          append: jest.fn().mockResolvedValue({ id: 'opr_2s' }),
        } as unknown as OperationRecordMapper,
        entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
        now,
      });
    }

    const farMark = jest.fn().mockResolvedValue({ id: 'sub_1', status: 'ASSIGNED' });
    await makeAssignService(tsFar, farMark).assignTicket(
      { ticketId: 'sub_1', subTeacherId: 'tch_2', attribution: 'ADMIN_ADJUST' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );
    expect(farMark).toHaveBeenCalledWith(
      expect.objectContaining({ attribution: 'ADMIN_ADJUST', substituteTeacherId: 'tch_2' }),
      expect.anything()
    );

    const nearMark = jest.fn().mockResolvedValue({ id: 'sub_1', status: 'ASSIGNED' });
    await makeAssignService(tsNear, nearMark).assignTicket(
      { ticketId: 'sub_1', subTeacherId: 'tch_2' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );
    expect(nearMark).toHaveBeenCalledWith(
      expect.objectContaining({ attribution: 'TEACHER_REASON', substituteTeacherId: 'tch_2' }),
      expect.anything()
    );
  });
});

describe('M3B same-teacher move unbind & parent assign guards', () => {
  it('unbinds a substituted timeslot on same-teacher move back to the original teacher', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({
      id: 'ts_move',
      originalTeacherId: 'tch_orig',
      currentTeacherId: 'tch_sub',
      actualStudentProfileId: 'stu_1',
      studentProfileId: 'stu_1',
    });

    const markCancelled = jest.fn();
    const insertOccupanciesStrict = jest.fn().mockResolvedValue([]);
    const rescheduleSameTeacher = jest.fn().mockResolvedValue(ts);
    const dispatchAfterCommit = jest.fn().mockResolvedValue(undefined);

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findByIdsForUpdate: jest.fn().mockResolvedValue([ts]),
        hasStudent1v1Conflict: jest.fn().mockResolvedValue(false),
        rescheduleSameTeacher,
      } as unknown as TimeslotMapper,
      occupancyMapper: {
        deleteByTimeslotId: jest.fn(),
        findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set()),
        insertOccupanciesStrict,
      } as unknown as TeacherSlotOccupancyMapper,
      slotOverrideMapper: {
        lockByTeacherSlots: jest.fn().mockResolvedValue([]),
      } as unknown as SlotOverrideMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue({
          id: 'sub_1',
          timeslotId: 'ts_move',
          status: 'ASSIGNED',
        }),
        markCancelled,
      } as unknown as SubstitutionTicketMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_move' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      notificationPort: { dispatchAfterCommit },
      now: () => new Date('2026-12-01T00:00:00.000Z'),
    });

    const res = await service.moveSameTeacher(
      { timeslotIds: ['ts_move'], targetLessonDate: '2026-12-02', targetSlotStartAt: '14:00' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(res.movedTimeslotIds).toEqual(['ts_move']);
    expect(markCancelled).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sub_1', cancelCode: 'RETURNED_OR_MOVED' }),
      expect.anything()
    );
    expect(insertOccupanciesStrict).toHaveBeenCalledWith(
      [expect.objectContaining({ teacherId: 'tch_orig', occupancyKind: 'LESSON_PRIMARY' })],
      expect.anything()
    );
    expect(dispatchAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'SAME_TEACHER_MOVE' })
    );
  });

  it('rejects same-teacher move into a student-conflicted slot without any writes', async () => {
    const db = createMockDb();
    const ts = makeTimeslot({
      id: 'ts_move',
      originalTeacherId: 'tch_orig',
      currentTeacherId: 'tch_sub',
      actualStudentProfileId: 'stu_1',
      studentProfileId: 'stu_1',
    });

    const markCancelled = jest.fn();
    const insertOccupanciesStrict = jest.fn();
    const rescheduleSameTeacher = jest.fn();
    const deleteByTimeslotId = jest.fn();

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findByIdsForUpdate: jest.fn().mockResolvedValue([ts]),
        hasStudent1v1Conflict: jest.fn().mockResolvedValue(true),
        rescheduleSameTeacher,
      } as unknown as TimeslotMapper,
      occupancyMapper: {
        deleteByTimeslotId,
        findBusyTeacherIdsInSlots: jest.fn(),
        insertOccupanciesStrict,
      } as unknown as TeacherSlotOccupancyMapper,
      slotOverrideMapper: {
        lockByTeacherSlots: jest.fn(),
      } as unknown as SlotOverrideMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn(),
        markCancelled,
      } as unknown as SubstitutionTicketMapper,
      operationRecordMapper: { append: jest.fn() } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      now: () => new Date('2026-12-01T00:00:00.000Z'),
    });

    await expect(
      service.moveSameTeacher(
        { timeslotIds: ['ts_move'], targetLessonDate: '2026-12-02', targetSlotStartAt: '14:00' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'STUDENT_SLOT_CONFLICT', statusCode: 409 });

    expect(markCancelled).not.toHaveBeenCalled();
    expect(insertOccupanciesStrict).not.toHaveBeenCalled();
    expect(rescheduleSameTeacher).not.toHaveBeenCalled();
    expect(deleteByTimeslotId).not.toHaveBeenCalled();
  });

  it('moveSameTeacher rejects parent batch move, non-consecutive/mismatched batch, and bound group overlap', async () => {
    const tsA = makeTimeslot({
      id: 'ts_b1',
      slotKind: 'ONE_ON_ONE',
      status: 'SCHEDULED',
      lessonDate: '2026-12-02',
      slotStartAt: '09:00',
      slotEndAt: '09:30',
      lessonStartAt: new Date('2026-12-02T01:00:00.000Z'),
      lessonEndAt: new Date('2026-12-02T01:25:00.000Z'),
      originalTeacherId: 'tch_1',
      studentProfileId: 'stu_1',
      actualStudentProfileId: 'stu_1',
    });
    const tsNonConsecutive = makeTimeslot({
      id: 'ts_b2',
      slotKind: 'ONE_ON_ONE',
      status: 'SCHEDULED',
      lessonDate: '2026-12-02',
      slotStartAt: '10:30',
      slotEndAt: '11:00',
      lessonStartAt: new Date('2026-12-02T02:30:00.000Z'),
      lessonEndAt: new Date('2026-12-02T02:55:00.000Z'),
      originalTeacherId: 'tch_1',
      studentProfileId: 'stu_1',
      actualStudentProfileId: 'stu_1',
    });
    const db = createMockDb();
    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findByIdsForUpdate: jest.fn(async (ids: string[]) =>
          ids.includes('ts_b2') ? [tsA, tsNonConsecutive] : [tsA]
        ),
        hasStudent1v1Conflict: jest.fn().mockResolvedValue(false),
        findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([
          { id: 'ts_grp', lessonDate: '2026-12-02', slotStartAt: '13:30' },
        ]),
        rescheduleSameTeacher: jest.fn(),
      } as unknown as TimeslotMapper,
      classStudentMapper: {
        listActiveClassIdsByStudent: jest.fn().mockResolvedValue(['cls_1']),
      } as unknown as ClassStudentMapper,
      occupancyMapper: {
        deleteByTimeslotId: jest.fn(),
        findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue([]),
        insertOccupanciesStrict: jest.fn(),
      } as unknown as TeacherSlotOccupancyMapper,
      slotOverrideMapper: {
        lockByTeacherSlots: jest.fn(),
      } as unknown as SlotOverrideMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn(),
        markCancelled: jest.fn(),
      } as unknown as SubstitutionTicketMapper,
      operationRecordMapper: { append: jest.fn() } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      now: () => new Date('2026-12-01T00:00:00.000Z'),
    });

    await expect(
      service.moveSameTeacher(
        {
          timeslotIds: ['ts_b1', 'ts_b2'],
          targetLessonDate: '2026-12-02',
          targetSlotStartAt: '15:00',
        },
        { accountId: 'par_1', role: 'PARENT' }
      )
    ).rejects.toMatchObject({ errorCode: 'PARENT_BATCH_MOVE_FORBIDDEN', statusCode: 403 });

    await expect(
      service.moveSameTeacher(
        {
          timeslotIds: ['ts_b1', 'ts_b2'],
          targetLessonDate: '2026-12-02',
          targetSlotStartAt: '15:00',
        },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'INVALID_BATCH_MOVE_SELECTION', statusCode: 400 });

    // Target 14:00 overlaps second half of group lesson starting at 13:30.
    await expect(
      service.moveSameTeacher(
        {
          timeslotIds: ['ts_b1'],
          targetLessonDate: '2026-12-02',
          targetSlotStartAt: '14:00',
        },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'STUDENT_SLOT_CONFLICT', statusCode: 409 });
  });

  it('parent assignTicket enforces same-tier and >=3h guards', async () => {
    const db = createMockDb();
    const tsFar = makeTimeslot({
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      priceTierPoints: 100,
      lessonStartAt: new Date('2026-12-02T05:00:00.000Z'),
      lessonEndAt: new Date('2026-12-02T05:30:00.000Z'),
    });
    const tsNear = makeTimeslot({
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      priceTierPoints: 100,
      lessonStartAt: new Date('2026-12-02T02:00:00.000Z'),
      lessonEndAt: new Date('2026-12-02T02:30:00.000Z'),
    });

    const insertOccupanciesStrict = jest.fn().mockResolvedValue([]);
    const assignSubstituteTeacher = jest.fn().mockResolvedValue(tsFar);
    const markAssigned = jest.fn().mockResolvedValue({ id: 'sub_1', status: 'ASSIGNED' });

    function makeParentService(timeslot: TimeslotRecord, tierPoints: number) {
      return new SubstitutionService({
        db,
        timeslotMapper: {
          findByIdForUpdate: jest.fn().mockResolvedValue(timeslot),
          assignSubstituteTeacher,
        } as unknown as TimeslotMapper,
        occupancyMapper: {
          findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set()),
          insertOccupanciesStrict,
        } as unknown as TeacherSlotOccupancyMapper,
        substitutionTicketMapper: {
          findByIdForUpdate: jest.fn().mockResolvedValue({
            id: 'sub_1',
            timeslotId: 'ts_001',
            status: 'PENDING_ASSIGN',
            attribution: null,
            handledByName: null,
          }),
          markAssigned,
        } as unknown as SubstitutionTicketMapper,
        teacherLeaveSlotMapper: {
          findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        } as unknown as TeacherLeaveSlotMapper,
        teacherPricingQueryPort: {
          getEffectiveTierOnDate: jest
            .fn()
            .mockResolvedValue({ priceTierId: 'tier', pricePoints: tierPoints }),
        },
        operationRecordMapper: {
          append: jest.fn().mockResolvedValue({ id: 'opr_p' }),
        } as unknown as OperationRecordMapper,
        entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
        now: () => new Date('2026-12-02T00:00:00.000Z'),
      });
    }

    // Different tier -> 403, no occupancy/assign writes
    await expect(
      makeParentService(tsFar, 200).assignTicket(
        { ticketId: 'sub_1', subTeacherId: 'tch_2' },
        { accountId: 'par_1', role: 'PARENT' }
      )
    ).rejects.toMatchObject({ errorCode: 'SAME_TIER_REQUIRED_FOR_PARENT', statusCode: 403 });
    expect(insertOccupanciesStrict).not.toHaveBeenCalled();
    expect(assignSubstituteTeacher).not.toHaveBeenCalled();

    // Same tier -> success
    await makeParentService(tsFar, 100).assignTicket(
      { ticketId: 'sub_1', subTeacherId: 'tch_2' },
      { accountId: 'par_1', role: 'PARENT' }
    );
    expect(markAssigned).toHaveBeenCalledWith(
      expect.objectContaining({ attribution: 'TEACHER_REASON', substituteTeacherId: 'tch_2' }),
      expect.anything()
    );

    // <3h -> 403 PARENT_MOVE_UNDER_3H
    await expect(
      makeParentService(tsNear, 100).assignTicket(
        { ticketId: 'sub_1', subTeacherId: 'tch_2' },
        { accountId: 'par_1', role: 'PARENT' }
      )
    ).rejects.toMatchObject({ errorCode: 'PARENT_MOVE_UNDER_3H', statusCode: 403 });
  });
});

describe('M3B teacher leave mixed-state convergence', () => {
  it('closes a mixed leave request when one slot stays substituted and revokes the resumed anomaly', async () => {
    const db = createMockDb();
    const tsAssigned = makeTimeslot({
      id: 'ts_1',
      slotStartAt: '10:00',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_sub',
      leaveState: 'NONE',
    });
    const tsPending = makeTimeslot({
      id: 'ts_2',
      slotStartAt: '10:30',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      leaveState: 'PENDING_REASSIGN',
    });

    const updateStatus = jest.fn();
    const revokeActiveByTimeslot = jest.fn().mockResolvedValue([]);

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findTeacherLessonsInRange: jest.fn().mockResolvedValue([tsAssigned, tsPending]),
        findByIdsForUpdate: jest.fn().mockResolvedValue([tsAssigned, tsPending]),
        updateLeaveState: jest.fn(),
      } as unknown as TimeslotMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockImplementation(async (id: string) =>
          id === 'ts_1'
            ? { id: 'sub_1', status: 'ASSIGNED' }
            : { id: 'sub_2', status: 'PENDING_ASSIGN' }
        ),
        markCancelled: jest.fn(),
      } as unknown as SubstitutionTicketMapper,
      teacherLeaveSlotMapper: {
        deactivateByTimeslotIds: jest.fn(),
        countActiveByLeaveRequestId: jest.fn().mockResolvedValue(0),
      } as unknown as TeacherLeaveSlotMapper,
      teacherLeaveRequestMapper: {
        findActiveByTeacherAndDateForUpdate: jest.fn().mockResolvedValue([{ id: 'tlr_1' }]),
        updateStatus,
      } as unknown as TeacherLeaveRequestMapper,
      attendanceAnomalyMapper: {
        revokeActiveByTimeslot,
      } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_r' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
    });

    const res = await service.resumeTeacherLeave(
      { teacherId: 'tch_1', lessonDate: '2026-12-02', slotStartAts: ['10:00', '10:30'] },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(res.resumedTimeslotIds).toEqual(['ts_2']);
    expect(res.skippedAssignedTimeslotIds).toEqual(['ts_1']);
    expect(updateStatus).toHaveBeenCalledWith('tlr_1', 'CLOSED', expect.anything());
    expect(revokeActiveByTimeslot).toHaveBeenCalledWith('ts_2', expect.anything(), ['TEACHER_LEAVE']);
  });

  it('revokes a fully-resumed leave request when no substitution remains', async () => {
    const db = createMockDb();
    const ts1 = makeTimeslot({
      id: 'ts_1',
      slotStartAt: '10:00',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      leaveState: 'PENDING_REASSIGN',
    });
    const ts2 = makeTimeslot({
      id: 'ts_2',
      slotStartAt: '10:30',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      leaveState: 'PENDING_REASSIGN',
    });

    const updateStatus = jest.fn();

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findTeacherLessonsInRange: jest.fn().mockResolvedValue([ts1, ts2]),
        findByIdsForUpdate: jest.fn().mockResolvedValue([ts1, ts2]),
        updateLeaveState: jest.fn(),
      } as unknown as TimeslotMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest
          .fn()
          .mockResolvedValue({ id: 'sub_p', status: 'PENDING_ASSIGN' }),
        markCancelled: jest.fn(),
      } as unknown as SubstitutionTicketMapper,
      teacherLeaveSlotMapper: {
        deactivateByTimeslotIds: jest.fn(),
        countActiveByLeaveRequestId: jest.fn().mockResolvedValue(0),
      } as unknown as TeacherLeaveSlotMapper,
      teacherLeaveRequestMapper: {
        findActiveByTeacherAndDateForUpdate: jest.fn().mockResolvedValue([{ id: 'tlr_1' }]),
        updateStatus,
      } as unknown as TeacherLeaveRequestMapper,
      attendanceAnomalyMapper: {
        revokeActiveByTimeslot: jest.fn().mockResolvedValue([]),
      } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: jest.fn().mockResolvedValue({ id: 'opr_r2' }),
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
    });

    const res = await service.resumeTeacherLeave(
      { teacherId: 'tch_1', lessonDate: '2026-12-02', slotStartAts: ['10:00', '10:30'] },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(res.resumedTimeslotIds).toEqual(['ts_1', 'ts_2']);
    expect(res.skippedAssignedTimeslotIds).toEqual([]);
    expect(updateStatus).toHaveBeenCalledWith('tlr_1', 'REVOKED_BY_RESUME', expect.anything());
  });
});

describe('M3B-2 Smart Teacher Filter (Weekly Template + SlotOverride + Occupancy)', () => {
  it('validates weekly template, slot_overrides, resignation, and occupancy, returning unavailableCandidates with reasons', async () => {
    const db = createMockDb();
    // 2026-12-02 is Wednesday (ISO weekday '3')
    const grpTs = makeTimeslot({
      id: 'ts_grp_f1',
      slotKind: 'GROUP',
      studentProfileId: null,
      actualStudentProfileId: null,
      classId: 'cls_1',
      lessonDate: '2026-12-02',
      slotStartAt: '18:00',
      slotEndAt: '19:00',
      lessonStartAt: new Date('2026-12-02T10:00:00.000Z'),
      lessonEndAt: new Date('2026-12-02T11:00:00.000Z'),
      originalTeacherId: 'tch_orig',
      currentTeacherId: 'tch_orig',
      priceTierPoints: 100,
    });

    const service = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdsForUpdate: jest.fn().mockResolvedValue([grpTs]),
        findTaughtBeforeTeacherIds: jest.fn().mockResolvedValue(new Set()),
        countWeeklyBookedByTeachers: jest.fn().mockResolvedValue(new Map([['tch_temp_open', 2]])),
      } as unknown as TimeslotMapper,
      teacherWeeklyTemplateMapper: {
        findAllByTeacherIds: jest.fn().mockResolvedValue(
          new Map([
            ['tch_temp_open', { '1': [], '2': [], '3': ['18:00'], '4': [], '5': [], '6': [], '7': [] }],
            ['tch_leave', { '1': [], '2': [], '3': ['18:00', '18:30'], '4': [], '5': [], '6': [], '7': [] }],
            ['tch_rest', { '1': [], '2': [], '3': ['18:00'], '4': [], '5': [], '6': [], '7': [] }],
            ['tch_busy', { '1': [], '2': [], '3': ['18:00', '18:30'], '4': [], '5': [], '6': [], '7': [] }],
          ])
        ),
      } as unknown as TeacherWeeklyTemplateMapper,
      slotOverrideMapper: {
        findByDateForTeachers: jest.fn().mockResolvedValue([
          {
            teacherId: 'tch_temp_open',
            lessonDate: '2026-12-02',
            slotStartAt: '18:30',
            overrideType: 'TEMP_OPEN',
          },
          {
            teacherId: 'tch_leave',
            lessonDate: '2026-12-02',
            slotStartAt: '18:30',
            overrideType: 'LEAVE_UNAVAILABLE',
          },
        ]),
      } as unknown as SlotOverrideMapper,
      occupancyMapper: {
        findBusySlotsByTeacherIds: jest
          .fn()
          .mockResolvedValue(new Map([['tch_busy', ['18:30']]])),
      } as unknown as TeacherSlotOccupancyMapper,
      candidateTeacherPoolPort: {
        listActiveTeachers: jest.fn().mockResolvedValue([
          {
            teacherId: 'tch_orig',
            displayName: 'Original Teacher',
            monitorProfileId: 'mon_1',
            status: 'ACTIVE',
            resignationDate: null,
            currentPriceTierId: 'tier_100',
            currentPricePoints: 100,
          },
          {
            teacherId: 'tch_resigned',
            displayName: 'Resigned Teacher',
            monitorProfileId: 'mon_1',
            status: 'ACTIVE',
            resignationDate: '2026-12-02',
            currentPriceTierId: 'tier_100',
            currentPricePoints: 100,
          },
          {
            teacherId: 'tch_leave',
            displayName: 'Leave Teacher',
            monitorProfileId: 'mon_1',
            status: 'ACTIVE',
            resignationDate: null,
            currentPriceTierId: 'tier_100',
            currentPricePoints: 100,
          },
          {
            teacherId: 'tch_rest',
            displayName: 'Rest Teacher',
            monitorProfileId: 'mon_1',
            status: 'ACTIVE',
            resignationDate: null,
            currentPriceTierId: 'tier_100',
            currentPricePoints: 100,
          },
          {
            teacherId: 'tch_busy',
            displayName: 'Busy Teacher',
            monitorProfileId: 'mon_1',
            status: 'ACTIVE',
            resignationDate: null,
            currentPriceTierId: 'tier_100',
            currentPricePoints: 100,
          },
          {
            teacherId: 'tch_temp_open',
            displayName: 'TempOpen Teacher',
            monitorProfileId: 'mon_1',
            status: 'ACTIVE',
            resignationDate: null,
            currentPriceTierId: 'tier_100',
            currentPricePoints: 100,
          },
        ]),
        listActivePriceTiers: jest.fn().mockResolvedValue([{ id: 'tier_100', points: 100 }]),
      },
      now: () => new Date('2026-12-01T00:00:00.000Z'),
    });

    const full = await service.findCandidateTeachers(
      { timeslotIds: ['ts_grp_f1'] },
      { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );

    expect(full.candidates.map((c) => c.teacherId)).toEqual(['tch_temp_open']);
    expect(full.unavailableCandidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          teacherId: 'tch_orig',
          selectable: false,
          disabledReasonCode: 'EXCLUDED',
        }),
        expect.objectContaining({
          teacherId: 'tch_resigned',
          selectable: false,
          disabledReasonCode: 'RESIGNED',
        }),
        expect.objectContaining({
          teacherId: 'tch_leave',
          selectable: false,
          disabledReasonCode: 'LEAVE_OR_LOCKED',
          conflictSlots: ['18:30'],
        }),
        expect.objectContaining({
          teacherId: 'tch_rest',
          selectable: false,
          disabledReasonCode: 'REST_SLOT',
          conflictSlots: ['18:30'],
        }),
        expect.objectContaining({
          teacherId: 'tch_busy',
          selectable: false,
          disabledReasonCode: 'SLOT_CONFLICT',
          conflictSlots: ['18:30'],
        }),
      ])
    );

    const kw = await service.findCandidateTeachers(
      { timeslotIds: ['ts_grp_f1'], keyword: 'Busy' },
      { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(kw.candidates).toEqual([]);
    expect(kw.unavailableCandidates).toHaveLength(1);
    expect(kw.unavailableCandidates[0].teacherId).toBe('tch_busy');
  });
});

describe('M3B-3 SubstitutionService.pauseGroupTimeslots', () => {
  it('pauses scheduled GROUP timeslots atomically, cancels active ticket, logs operation, and emits GROUP_PAUSE', async () => {
    const db = createMockDb();
    const ts1 = makeTimeslot({
      id: 'ts_gp_1',
      slotKind: 'GROUP',
      classId: 'cls_gp_1',
      studentProfileId: null,
      actualStudentProfileId: null,
      lessonDate: '2026-12-05',
      slotStartAt: '18:00',
      slotEndAt: '19:00',
      lessonStartAt: new Date('2026-12-05T10:00:00.000Z'),
      lessonEndAt: new Date('2026-12-05T11:00:00.000Z'),
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_2',
    });
    const ts2 = makeTimeslot({
      id: 'ts_gp_2',
      slotKind: 'GROUP',
      classId: 'cls_gp_1',
      studentProfileId: null,
      actualStudentProfileId: null,
      lessonDate: '2026-12-05',
      slotStartAt: '19:00',
      slotEndAt: '20:00',
      lessonStartAt: new Date('2026-12-05T11:00:00.000Z'),
      lessonEndAt: new Date('2026-12-05T12:00:00.000Z'),
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
    });

    const deleteByTimeslotId = jest.fn().mockResolvedValue(2);
    const unscheduleToPool = jest.fn().mockImplementation(async (id: string) => (id === 'ts_gp_1' ? ts1 : ts2));
    const markCancelled = jest.fn();
    const appendOp = jest.fn().mockResolvedValue({ id: 'opr_gp_1' });
    const dispatchAfterCommit = jest.fn();

    const service = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdsForUpdate: jest.fn().mockResolvedValue([ts1, ts2]),
        unscheduleToPool,
      } as unknown as TimeslotMapper,
      occupancyMapper: { deleteByTimeslotId } as unknown as TeacherSlotOccupancyMapper,
      classStudentMapper: {
        listByClassId: jest.fn().mockResolvedValue([
          { studentProfileId: 'stu_a' },
          { studentProfileId: 'stu_b' },
        ]),
      } as unknown as ClassStudentMapper,
      substitutionTicketMapper: {
        findActiveByTimeslotIdForUpdate: jest
          .fn()
          .mockResolvedValueOnce({ id: 'sub_gp_1', status: 'ASSIGNED' })
          .mockResolvedValueOnce(null),
        markCancelled,
      } as unknown as SubstitutionTicketMapper,
      teacherLeaveSlotMapper: {
        findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
      } as unknown as TeacherLeaveSlotMapper,
      entityStateLogMapper: { append: jest.fn() } as unknown as EntityStateLogMapper,
      operationRecordMapper: { append: appendOp } as unknown as OperationRecordMapper,
      classOwnershipPort: {
        getClassOwnership: jest.fn().mockResolvedValue({
          classId: 'cls_gp_1',
          monitorProfileId: 'mon_1',
        }),
      },
      notificationPort: { dispatchAfterCommit },
      now: () => new Date('2026-12-01T00:00:00.000Z'),
    });

    const res = await service.pauseGroupTimeslots(
      { timeslotIds: ['ts_gp_1', 'ts_gp_2'], reason: 'Teacher sick leave' },
      { accountId: 'mon_acc_1', accountName: 'Monitor One', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );

    expect(res).toEqual({
      pausedCount: 2,
      classId: 'cls_gp_1',
      operationRecordId: 'opr_gp_1',
    });
    expect(deleteByTimeslotId).toHaveBeenCalledTimes(2);
    expect(unscheduleToPool).toHaveBeenCalledTimes(2);
    expect(markCancelled).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sub_gp_1', cancelCode: 'RETURNED_OR_MOVED' }),
      expect.anything()
    );
    expect(appendOp).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: 'GROUP_PAUSE',
        reason: 'Teacher sick leave',
        contextJson: expect.objectContaining({
          classId: 'cls_gp_1',
          timeslotIds: ['ts_gp_1', 'ts_gp_2'],
          lessonDate: '2026-12-05',
          slotStarts: ['18:00', '19:00'],
          affectedStudentProfileIds: ['stu_a', 'stu_b'],
        }),
      }),
      expect.anything()
    );
    expect(dispatchAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'GROUP_PAUSE',
        timeslotIds: ['ts_gp_1', 'ts_gp_2'],
        payload: expect.objectContaining({
          classId: 'cls_gp_1',
          affectedStudentProfileIds: ['stu_a', 'stu_b'],
          originalTeacherId: 'tch_1',
          previousTeacherId: 'tch_1',
        }),
      })
    );
  });

  it('rejects non-GROUP, mixed-class, already-started, and unauthorized pauseGroupTimeslots calls', async () => {
    const db = createMockDb();
    const oneOnOne = makeTimeslot({ id: 'ts_1v1', slotKind: 'ONE_ON_ONE', classId: null });
    const startedGrp = makeTimeslot({
      id: 'ts_started',
      slotKind: 'GROUP',
      classId: 'cls_1',
      lessonStartAt: new Date('2026-11-30T10:00:00.000Z'),
    });

    const service1 = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdsForUpdate: jest.fn().mockResolvedValue([oneOnOne]),
      } as unknown as TimeslotMapper,
      now: () => new Date('2026-12-01T00:00:00.000Z'),
    });
    await expect(
      service1.pauseGroupTimeslots(
        { timeslotIds: ['ts_1v1'], reason: 'Pause' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'INVALID_TIMESLOT_STATE' });

    const service2 = new SubstitutionService({
      db,
      timeslotMapper: {
        findByIdsForUpdate: jest.fn().mockResolvedValue([startedGrp]),
      } as unknown as TimeslotMapper,
      now: () => new Date('2026-12-01T00:00:00.000Z'),
    });
    await expect(
      service2.pauseGroupTimeslots(
        { timeslotIds: ['ts_started'], reason: 'Pause' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ errorCode: 'LESSON_ALREADY_STARTED' });

    await expect(
      service2.pauseGroupTimeslots(
        { timeslotIds: ['ts_started'], reason: 'Pause' },
        { accountId: 'par_1', role: 'PARENT' }
      )
    ).rejects.toMatchObject({ errorCode: 'FORBIDDEN' });
  });
});

describe('M3B-4 & M3B-5 Backend Support', () => {
  it('getTeacherLeaveHandoffContext returns daySlots combining weekly template, slot overrides, and booked lessons', async () => {
    const db = createMockDb();
    // 2026-12-02 is Wednesday (weekday '3')
    const bookedTs = makeTimeslot({
      id: 'ts_booked_1',
      slotKind: 'ONE_ON_ONE',
      status: 'SCHEDULED',
      lessonDate: '2026-12-02',
      slotStartAt: '10:00',
      slotEndAt: '10:30',
      studentProfileId: 'stu_1',
      actualStudentProfileId: 'stu_1',
      currentTeacherId: 'tch_1',
      leaveState: 'NONE',
    });

    const service = new LeaveAndRescheduleService({
      db,
      timeslotMapper: {
        findTeacherLessonsInRange: jest.fn().mockResolvedValue([bookedTs]),
      } as unknown as TimeslotMapper,
      studentProfileMapper: {
        findById: jest.fn().mockResolvedValue({ id: 'stu_1', englishName: 'Alice' }),
      } as unknown as StudentProfileMapper,
      classMapper: { findById: jest.fn() } as unknown as ClassMapper,
      teacherWeeklyTemplateMapper: {
        findByTeacherId: jest.fn().mockResolvedValue({
          id: 'twt_1',
          teacherProfileId: 'tch_1',
          slotsByDay: {
            '1': [],
            '2': [],
            '3': ['09:00', '10:00', '11:00', '12:00'],
            '4': [],
            '5': [],
            '6': [],
            '7': [],
          },
          version: 1,
          updatedBy: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      } as unknown as TeacherWeeklyTemplateMapper,
      slotOverrideMapper: {
        findByTeacherInRange: jest.fn().mockResolvedValue([
          {
            id: 'ov_1',
            teacherId: 'tch_1',
            lessonDate: '2026-12-02',
            slotStartAt: '11:00',
            slotEndAt: '11:30',
            lessonStartAt: new Date(),
            lessonEndAt: new Date(),
            overrideType: 'LEAVE_UNAVAILABLE',
            sourceBefore: 'TEMPLATE',
            reason: 'Doctor',
            createdBy: 'tch_acc',
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          {
            id: 'ov_2',
            teacherId: 'tch_1',
            lessonDate: '2026-12-02',
            slotStartAt: '12:00',
            slotEndAt: '12:30',
            lessonStartAt: new Date(),
            lessonEndAt: new Date(),
            overrideType: 'LOCKED_UNAVAILABLE',
            sourceBefore: 'TEMPLATE',
            reason: 'Locked',
            createdBy: 'mon_acc',
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          {
            id: 'ov_3',
            teacherId: 'tch_1',
            lessonDate: '2026-12-02',
            slotStartAt: '14:00',
            slotEndAt: '14:30',
            lessonStartAt: new Date(),
            lessonEndAt: new Date(),
            overrideType: 'TEMP_OPEN',
            sourceBefore: null,
            reason: null,
            createdBy: 'tch_acc',
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ]),
      } as unknown as SlotOverrideMapper,
    });

    const res = await service.getTeacherLeaveHandoffContext(
      { teacherId: 'tch_1', lessonDate: '2026-12-02' },
      { accountId: 'tch_acc', role: 'TEACHER', teacherProfileId: 'tch_1' }
    );

    const byStart = new Map(res.daySlots.map((s) => [s.slotStartAt, s]));
    expect(res.daySlots[0].slotStartAt).toBe('06:00');
    expect(res.daySlots[res.daySlots.length - 1].slotStartAt).toBe('23:30');
    expect(byStart.get('08:00')?.status).toBe('REST');
    expect(byStart.get('09:00')?.status).toBe('AVAILABLE');
    expect(byStart.get('10:00')).toEqual({
      slotStartAt: '10:00',
      slotEndAt: '10:30',
      status: 'BOOKED',
      targetSummary: 'Alice',
    });
    expect(byStart.get('11:00')?.status).toBe('LEAVE');
    expect(byStart.get('12:00')?.status).toBe('LOCKED');
    expect(byStart.get('14:00')?.status).toBe('AVAILABLE');
  });

  it('OperationRecordMapper.countStudentRecentLeaveAndUnder3hChanges & getStudentRecentChangeStats enforce RBAC and filter student actions', async () => {
    const mockDb = {
      executeQuery: jest.fn().mockResolvedValue([]),
      executeTx: jest.fn(),
      getOne: jest.fn().mockResolvedValue({ leave_count: 3, under_3h_count: 2 }),
    } as unknown as DatabaseService;

    const mapper = new OperationRecordMapper(mockDb);
    const sinceDate = new Date('2026-11-02T00:00:00.000Z');
    const counts = await mapper.countStudentRecentLeaveAndUnder3hChanges('stu_1', sinceDate);
    expect(counts).toEqual({ leaveCount30d: 3, under3hCount30d: 2 });

    const [sql, params] = (mockDb.getOne as jest.Mock).mock.calls[0];
    expect(sql).toContain('dream.operation_records');
    expect(sql).toContain('dream.timeslots');
    expect(params[0]).toBe('stu_1');
    expect(params[1]).toBe(sinceDate);
    expect(params[2]).toEqual(['ONE_ON_ONE_LEAVE', 'STUDENT_ABSENT_DEDUCT']);
    expect(params[3]).not.toContain('TEACHER_LEAVE');

    const service = new LeaveAndRescheduleService({
      db: mockDb,
      operationRecordMapper: mapper,
      studentOwnershipPort: {
        getStudentOwnership: jest.fn().mockResolvedValue({
          studentProfileId: 'stu_1',
          accountId: 'par_acc_1',
          monitorProfileId: 'mon_1',
        }),
      },
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    });

    await expect(
      service.getStudentRecentChangeStats('stu_1', {
        accountId: 'mon_acc_1',
        role: 'MONITOR',
        monitorProfileId: 'mon_1',
      })
    ).resolves.toEqual({ leaveCount30d: 3, under3hCount30d: 2 });

    await expect(
      service.getStudentRecentChangeStats('stu_1', {
        accountId: 'mon_acc_2',
        role: 'MONITOR',
        monitorProfileId: 'mon_2',
      })
    ).rejects.toMatchObject({ errorCode: 'FORBIDDEN', statusCode: 403 });

    await expect(
      service.getStudentRecentChangeStats('stu_1', {
        accountId: 'par_acc_1',
        role: 'PARENT',
      })
    ).rejects.toMatchObject({ errorCode: 'FORBIDDEN', statusCode: 403 });

    await expect(
      service.getStudentRecentChangeStats('stu_1', {
        accountId: 'adm_acc_1',
        role: 'ADMIN',
      })
    ).resolves.toEqual({ leaveCount30d: 3, under3hCount30d: 2 });
  });

  it('TeacherHistoryService populates canonical names, billableCount, EXCEPTION filter/stats, and enforces group processNote privacy scan', async () => {
    const db = createMockDb();
    const normal1v1 = makeTimeslot({
      id: 'ts_norm',
      slotKind: 'ONE_ON_ONE',
      status: 'COMPLETED',
      studentProfileId: 'stu_1',
      actualStudentProfileId: 'stu_1',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      lessonStartAt: new Date('2026-12-01T02:00:00.000Z'),
      lessonEndAt: new Date('2026-12-01T02:30:00.000Z'),
    });
    const subCoverGrp = makeTimeslot({
      id: 'ts_cover',
      slotKind: 'GROUP',
      status: 'COMPLETED',
      studentProfileId: null,
      actualStudentProfileId: null,
      classId: 'cls_1',
      originalTeacherId: 'tch_other',
      currentTeacherId: 'tch_1',
      lessonStartAt: new Date('2026-12-01T04:00:00.000Z'),
      lessonEndAt: new Date('2026-12-01T04:30:00.000Z'),
      slotStartAt: '12:00',
      slotEndAt: '12:30',
    });
    const cancelledEx = makeTimeslot({
      id: 'ts_exc',
      slotKind: 'ONE_ON_ONE',
      status: 'CANCELLED',
      studentProfileId: 'stu_1',
      actualStudentProfileId: 'stu_1',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      lessonStartAt: new Date('2026-12-01T06:00:00.000Z'),
      lessonEndAt: new Date('2026-12-01T06:30:00.000Z'),
      slotStartAt: '14:00',
      slotEndAt: '14:30',
    });

    const notesPort: TeacherNotesPort = {
      updatePostLessonNotes: jest.fn().mockResolvedValue(undefined),
      applyHandoffNotes: jest.fn().mockResolvedValue({ applied: 0, skippedTargetKeys: [] }),
    };

    const classStudentMapper = {
      listByClassId: jest.fn().mockResolvedValue([
        { studentProfileId: 'stu_1', status: 'ACTIVE' },
        { studentProfileId: 'stu_2', status: 'ACTIVE' },
      ]),
    };

    const historyService = new TeacherHistoryService({
      db,
      timeslotMapper: {
        findTeacherHistoryLessons: jest
          .fn()
          .mockResolvedValue([normal1v1, subCoverGrp, cancelledEx]),
        findByIdForUpdate: jest.fn().mockResolvedValue(subCoverGrp),
      } as unknown as TimeslotMapper,
      teacherNotesPort: notesPort,
      studentProfileMapper: {
        findById: jest.fn().mockImplementation(async (id: string) => {
          if (id === 'stu_1') {
            return {
              id: 'stu_1',
              englishName: 'Alice',
              realName: 'Zhang San',
              nickname: 'Ali',
              status: 'ACTIVE',
              studentNote: 'Good',
              deletedAt: null,
            };
          }
          if (id === 'stu_2') {
            return {
              id: 'stu_2',
              englishName: 'Bob',
              realName: 'Li Si',
              nickname: 'Bobby',
              status: 'ACTIVE',
              studentNote: '',
              deletedAt: null,
            };
          }
          return null;
        }),
      } as unknown as StudentProfileMapper,
      classMapper: {
        findById: jest.fn().mockResolvedValue({
          id: 'cls_1',
          name: 'Lions Phonics A',
          shortName: 'Lions',
          status: 'ACTIVE',
        }),
      } as unknown as ClassMapper,
      classStudentMapper: classStudentMapper as unknown as ClassStudentMapper,

      learningProgressMapper: {
        listActiveByTarget: jest.fn().mockResolvedValue([]),
      } as unknown as LearningProgressMapper,
      teacherSalaryItemMapper: {
        listByTimeslotIds: jest.fn().mockResolvedValue([]),
      } as unknown as TeacherSalaryItemMapper,
      teacherSalaryReportMapper: {
        findByIds: jest.fn().mockResolvedValue([]),
      } as unknown as TeacherSalaryReportMapper,
      now: () => new Date('2026-12-05T00:00:00.000Z'),
    });

    const teacherActor = {
      accountId: 'tch_acc_1',
      role: 'TEACHER' as const,
      teacherProfileId: 'tch_1',
    };

    const allRes = await historyService.listTeachingHistory(
      { range: 'THIS_MONTH' },
      teacherActor
    );
    expect(allRes.summaryStats).toEqual({
      normalCount: 1,
      subCoverCount: 1,
      subbedCount: 0,
      exceptionCount: 1,
      billableCount: 2,
    });
    const normCard = allRes.items.find((i) => i.primaryTimeslotId === 'ts_norm');
    const grpCard = allRes.items.find((i) => i.primaryTimeslotId === 'ts_cover');
    expect(normCard?.studentEnglishName).toBe('Alice');
    expect(normCard?.className).toBeNull();
    expect(grpCard?.className).toBe('Lions Phonics A');
    expect(grpCard?.studentEnglishName).toBeNull();

    const excOnlyRes = await historyService.listTeachingHistory(
      { range: 'THIS_MONTH', fulfillmentType: 'EXCEPTION' },
      teacherActor
    );
    expect(excOnlyRes.items).toHaveLength(1);
    expect(excOnlyRes.items[0].fulfillmentType).toBe('EXCEPTION');
    expect(excOnlyRes.items[0].settlement.state).toBe('NOT_PAYABLE');

    // Privacy scan intercepts unconfirmed student name in active GROUP processNote
    await expect(
      historyService.updatePostLessonNotes(
        'ts_cover',
        { processNote: 'Alice did great today' },
        teacherActor
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED',
      details: { matchedWords: ['Alice'] },
    });
    expect(notesPort.updatePostLessonNotes).not.toHaveBeenCalled();

    // Confirmed matchedWords allows save
    await expect(
      historyService.updatePostLessonNotes(
        'ts_cover',
        {
          processNote: 'Alice did great today',
          confirmMatchedWords: ['Alice'],
          progressId: 'lp_1',
        },
        teacherActor
      )
    ).resolves.toEqual({ timeslotId: 'ts_cover', updated: true });
    expect(notesPort.updatePostLessonNotes).toHaveBeenCalledTimes(1);
    expect(notesPort.updatePostLessonNotes).toHaveBeenCalledWith(
      expect.objectContaining({
        processNote: 'Alice did great today',
        confirmMatchedWords: ['Alice'],
        progressId: 'lp_1',
      }),
      expect.anything()
    );
    expect(classStudentMapper.listByClassId).toHaveBeenCalledWith(
      'cls_1',
      ['ACTIVE', 'REMOVED', 'CLASS_ARCHIVED_READONLY'],
      expect.anything()
    );
  });
});

describe('M3B AttendanceService.refundAnomalyUnattended & guards', () => {
  const buildRefundService = (overrides?: {
    isReady?: boolean;
    isFrozen?: boolean;
    ts?: ReturnType<typeof makeTimeslot> | null;
    latestTicket?: { id: string; status: string } | null;
    notificationPort?: { dispatchAfterCommit: jest.Mock };
    monitorPort?: { getTeacherOwnership: jest.Mock };
  }) => {
    const db = createMockDb();
    const markCancelled = jest.fn().mockResolvedValue(undefined);
    const appendStateLog = jest.fn().mockResolvedValue(undefined);
    const createAnomaly = jest.fn().mockResolvedValue({ id: 'ano_refund_1' });
    const appendOp = jest.fn().mockResolvedValue({ id: 'opr_refund_1' });

    const settlementFreezePort = {
      isReady: jest.fn().mockReturnValue(overrides?.isReady ?? true),
      checkAndLockUnfrozenForAnomalyRefund: jest.fn().mockResolvedValue({
        isFrozen: overrides?.isFrozen ?? false,
      }),
    };

    const service = new AttendanceService({
      db,
      timeslotMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue(
          overrides?.ts === undefined ? makeTimeslot({ status: 'COMPLETED' }) : overrides.ts
        ),
      } as unknown as TimeslotMapper,
      substitutionTicketMapper: {
        findLatestByTimeslotIdForUpdate: jest
          .fn()
          .mockResolvedValue(overrides?.latestTicket ?? null),
        markCancelled,
      } as unknown as SubstitutionTicketMapper,
      attendanceAnomalyMapper: {
        create: createAnomaly,
      } as unknown as AttendanceAnomalyMapper,
      operationRecordMapper: {
        append: appendOp,
      } as unknown as OperationRecordMapper,
      entityStateLogMapper: {
        append: appendStateLog,
      } as unknown as EntityStateLogMapper,
      teacherOwnershipPort: (overrides?.monitorPort ?? {
        getTeacherOwnership: jest.fn().mockResolvedValue({ monitorProfileId: 'mon_1' }),
      }) as any,
      settlementFreezePort: settlementFreezePort as any,
      notificationPort: overrides?.notificationPort as any,
      now: () => new Date('2026-12-02T03:00:00.000Z'),
    });

    return {
      service,
      markCancelled,
      appendStateLog,
      createAnomaly,
      appendOp,
    };
  };

  it('rejects with 503 when settlement freeze guard is not ready and 409 when timeslot is frozen', async () => {
    const notReady = buildRefundService({ isReady: false });
    await expect(
      notReady.service.refundAnomalyUnattended(
        { timeslotId: 'ts_001', responsibility: 'TEACHER', reason: 'Unattended' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ statusCode: 503, errorCode: 'SETTLEMENT_GUARD_NOT_READY' });

    const frozen = buildRefundService({ isFrozen: true });
    await expect(
      frozen.service.refundAnomalyUnattended(
        { timeslotId: 'ts_001', responsibility: 'TEACHER', reason: 'Unattended' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'SETTLEMENT_ALREADY_FROZEN' });
  });

  it('rejects 404 when timeslot is missing and 409 when status is not COMPLETED', async () => {
    const missing = buildRefundService({ ts: null });
    await expect(
      missing.service.refundAnomalyUnattended(
        { timeslotId: 'ts_001', responsibility: 'PLATFORM', reason: 'Missing' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ statusCode: 404, errorCode: 'TIMESLOT_NOT_FOUND' });

    const notCompleted = buildRefundService({ ts: makeTimeslot({ status: 'SCHEDULED' }) });
    await expect(
      notCompleted.service.refundAnomalyUnattended(
        { timeslotId: 'ts_001', responsibility: 'PLATFORM', reason: 'Not completed' },
        { accountId: 'adm_1', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'INVALID_TIMESLOT_STATE' });
  });

  it('cancels FULFILLED substitution ticket, records TEACHER anomaly, and dispatches notification', async () => {
    const dispatchAfterCommit = jest.fn().mockResolvedValue(undefined);
    const { service, markCancelled, appendStateLog, createAnomaly, appendOp } = buildRefundService({
      ts: makeTimeslot({
        id: 'ts_comp_1',
        status: 'COMPLETED',
        originalTeacherId: 'tch_1',
        currentTeacherId: 'tch_sub_B',
        lessonStartAt: new Date('2026-12-02T01:00:00.000Z'),
      }),
      latestTicket: { id: 'sub_tkt_1', status: 'FULFILLED' },
      notificationPort: { dispatchAfterCommit },
    });

    const result = await service.refundAnomalyUnattended(
      { timeslotId: 'ts_comp_1', responsibility: 'TEACHER', reason: 'Teacher absent after close' },
      { accountId: 'adm_1', accountName: 'Admin One', role: 'ADMIN' }
    );

    expect(result).toEqual({
      timeslotId: 'ts_comp_1',
      cancelledTicketId: 'sub_tkt_1',
      anomalyId: 'ano_refund_1',
      operationRecordId: 'opr_refund_1',
    });
    expect(markCancelled).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'sub_tkt_1',
        cancelCode: 'ANOMALY_REFUND',
      }),
      expect.anything()
    );
    expect(appendStateLog).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'SUBSTITUTION_TICKET',
        fromStatus: 'FULFILLED',
        toStatus: 'CANCELLED',
      }),
      expect.anything()
    );
    expect(createAnomaly).toHaveBeenCalledWith(
      expect.objectContaining({
        anomalyType: 'ANOMALY_REFUND_TEACHER',
        teacherId: 'tch_sub_B',
      }),
      expect.anything()
    );
    expect(appendOp).toHaveBeenCalledTimes(1);
    expect(dispatchAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'ANOMALY_REFUND_UNATTENDED',
        timeslotIds: ['ts_comp_1'],
      })
    );
  });

  it('skips teacher anomaly creation when responsibility is PLATFORM', async () => {
    const { service, markCancelled, createAnomaly, appendOp } = buildRefundService({
      ts: makeTimeslot({
        id: 'ts_comp_2',
        status: 'COMPLETED',
        lessonStartAt: new Date('2026-12-02T01:00:00.000Z'),
      }),
      latestTicket: null,
    });

    const result = await service.refundAnomalyUnattended(
      { timeslotId: 'ts_comp_2', responsibility: 'PLATFORM', reason: 'Platform waiver' },
      { accountId: 'adm_1', role: 'ADMIN' }
    );

    expect(result.cancelledTicketId).toBeNull();
    expect(result.anomalyId).toBeNull();
    expect(markCancelled).not.toHaveBeenCalled();
    expect(createAnomaly).not.toHaveBeenCalled();
    expect(appendOp).toHaveBeenCalledTimes(1);
  });
});
