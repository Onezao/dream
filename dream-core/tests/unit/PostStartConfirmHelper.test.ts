/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { describe, expect, it, jest } from '@jest/globals';
import {
  assertPostStartConfirmed,
  evaluatePostStartTimeslots,
  isTimeslotNotClosed,
  LeaveAndRescheduleService,
  mergePostStartContext,
  SchedulingEngineService,
  SubstitutionService,
  type AttendanceActorContext,
  type SchedulingActorContext,
  type TimeslotRecord,
} from '../../src/index.js';

function makeTimeslot(overrides: Partial<TimeslotRecord> = {}): TimeslotRecord {
  const now = new Date('2026-12-20T10:30:00.000Z');
  return {
    id: 'ts-00000001',
    slotKind: 'ONE_ON_ONE',
    status: 'SCHEDULED',
    orderId: 'ord-00000001',
    studentProfileId: 'stu-00000001',
    classId: null,
    holderAccountId: 'acc-00000001',
    priceTierPoints: 100,
    extraPrepFeePoints: 0,
    totalPoints: 100,
    scheduleKind: 'TEMP',
    cancelledReason: null,
    lessonDate: '2026-12-20',
    slotStartAt: '18:00',
    slotEndAt: '18:30',
    lessonStartAt: new Date('2026-12-20T10:00:00.000Z'), // 30m before now
    lessonEndAt: new Date('2026-12-20T10:30:00.000Z'),
    originalTeacherId: 'tch-00000001',
    currentTeacherId: 'tch-00000001',
    actualStudentProfileId: 'stu-00000001',
    leaveState: 'NONE',
    scheduleBatchId: null,
    completedAt: null,
    transferNote: null,
    handoverTransferOrderId: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const monitorActor: AttendanceActorContext = {
  accountId: 'acc-mon-0001',
  accountName: 'Monitor A',
  role: 'MONITOR',
  monitorProfileId: 'mon-00000001',
  teacherProfileId: null,
};

const adminActor: AttendanceActorContext = {
  accountId: 'acc-adm-0001',
  accountName: 'Admin A',
  role: 'ADMIN',
  monitorProfileId: null,
  teacherProfileId: null,
};

const teacherActor: AttendanceActorContext = {
  accountId: 'acc-tch-0001',
  accountName: 'Teacher A',
  role: 'TEACHER',
  monitorProfileId: null,
  teacherProfileId: 'tch-00000001',
};

const parentActor: AttendanceActorContext = {
  accountId: 'acc-par-0001',
  accountName: 'Parent A',
  role: 'PARENT',
  monitorProfileId: null,
  teacherProfileId: null,
  studentProfileIds: ['stu-00000001'],
};

const mockClient = {} as never;
const mockDb = {
  executeTx: async <T>(fn: (client: never) => Promise<T>): Promise<T> => fn(mockClient),
} as never;

describe('PostStartConfirmHelper', () => {
  const now = new Date('2026-12-20T10:35:00.000Z');

  it('classifies only COMPLETED and CANCELLED as closed', () => {
    expect(isTimeslotNotClosed('SCHEDULED')).toBe(true);
    expect(isTimeslotNotClosed('UNSCHEDULED')).toBe(true);
    expect(isTimeslotNotClosed('COMPLETED')).toBe(false);
    expect(isTimeslotNotClosed('CANCELLED')).toBe(false);
  });

  it('returns isPostStart=false before lesson start', () => {
    const res = evaluatePostStartTimeslots(
      [makeTimeslot({ lessonStartAt: new Date('2026-12-20T10:35:01.000Z') })],
      now
    );
    expect(res).toEqual({ isPostStart: false, minutesSinceStart: 0, timeslotIds: [] });
  });

  it('returns isPostStart=true and minutesSinceStart=0 at exact start', () => {
    const res = evaluatePostStartTimeslots([makeTimeslot({ lessonStartAt: now })], now);
    expect(res).toEqual({
      isPostStart: true,
      minutesSinceStart: 0,
      timeslotIds: ['ts-00000001'],
    });
  });

  it('computes minutesSinceStart after start and excludes closed/missing-start slots', () => {
    const res = evaluatePostStartTimeslots(
      [
        makeTimeslot({ id: 'ts-future', lessonStartAt: new Date('2026-12-20T11:00:00.000Z') }),
        makeTimeslot({ id: 'ts-closed', status: 'COMPLETED', lessonStartAt: new Date('2026-12-20T09:00:00.000Z') }),
        makeTimeslot({ id: 'ts-cancelled', status: 'CANCELLED', lessonStartAt: new Date('2026-12-20T09:00:00.000Z') }),
        makeTimeslot({ id: 'ts-missing', lessonStartAt: null }),
        makeTimeslot({ id: 'ts-10m', lessonStartAt: new Date('2026-12-20T10:25:00.000Z') }),
        makeTimeslot({ id: 'ts-42m', lessonStartAt: new Date('2026-12-20T09:53:00.000Z') }),
      ],
      now
    );
    expect(res).toEqual({
      isPostStart: true,
      minutesSinceStart: 42,
      timeslotIds: ['ts-10m', 'ts-42m'],
    });
  });

  it('throws 409 POST_START_CONFIRM_REQUIRED when unconfirmed', () => {
    expect(() => assertPostStartConfirmed([makeTimeslot()], undefined, now)).toThrow(
      expect.objectContaining({
        statusCode: 409,
        errorCode: 'POST_START_CONFIRM_REQUIRED',
        details: { minutesSinceStart: 35, timeslotIds: ['ts-00000001'] },
      })
    );
  });

  it('mergePostStartContext preserves existing keys and adds audit markers only when postStart', () => {
    expect(mergePostStartContext({ timeslotId: 'ts-1', keep: 'yes' }, { isPostStart: false, minutesSinceStart: 0, timeslotIds: [] })).toEqual({
      timeslotId: 'ts-1',
      keep: 'yes',
    });
    expect(
      mergePostStartContext(
        { timeslotId: 'ts-1', keep: 'yes' },
        { isPostStart: true, minutesSinceStart: 12, timeslotIds: ['ts-1'] }
      )
    ).toEqual({
      timeslotId: 'ts-1',
      keep: 'yes',
      postStart: true,
      minutesSinceStart: 12,
    });
  });
});

describe('LeaveAndRescheduleService post-start confirmation & audit trail', () => {
  const now = new Date('2026-12-20T10:25:00.000Z'); // 25m after 10:00 start

  function buildDeps(timeslots: TimeslotRecord[]) {
    const timeslotMapper = {
      findByIdsForUpdate: jest.fn(async () => timeslots),
      findByIdForUpdate: jest.fn(async () => timeslots[0] ?? null),
      findTeacherScheduledOnDateForUpdate: jest.fn(async () => timeslots),
      unscheduleToPool: jest.fn(async () => timeslots[0]),
      cancelScheduledByIds: jest.fn(async () => 1),
      hasStudent1v1Conflict: jest.fn(async () => false),
      rescheduleSameTeacher: jest.fn(async () => timeslots[0]),
      changeActualStudent: jest.fn(async () => timeslots[0]),
      updateLeaveState: jest.fn(async () => timeslots[0]),
    };
    const occupancyMapper = {
      deleteByTimeslotId: jest.fn(async () => 1),
      findBusyTeacherIdsInSlots: jest.fn(async () => new Set<string>()),
      insertOccupanciesStrict: jest.fn(async () => undefined),
      findByTeacherAndDatesForUpdate: jest.fn(async () => []),
      findConflictTimeslotIds: jest.fn(async () => new Set<string>()),
    };
    const substitutionTicketMapper = {
      findActiveByTimeslotIdForUpdate: jest.fn(async () => null),
      markCancelled: jest.fn(async () => null),
      create: jest.fn(async () => ({ id: 'tkt-00000001' })),
    };
    const teacherLeaveRequestMapper = {
      create: jest.fn(async () => ({ id: 'lvr-00000001' })),
    };
    const teacherLeaveSlotMapper = {
      findActiveByTimeslotIdForUpdate: jest.fn(async () => null),
      bulkInsertActive: jest.fn(async () => undefined),
    };
    const attendanceAnomalyMapper = {
      create: jest.fn(async () => ({ id: 'ano-00000001' })),
    };
    const entityStateLogMapper = {
      append: jest.fn(async () => ({ id: 'esl-00000001' })),
    };
    const operationRecordMapper = {
      append: jest.fn(async () => ({ id: 'opr-00000001' })),
    };
    const teacherOwnershipPort = {
      getTeacherOwnership: jest.fn(async () => ({
        teacherId: 'tch-00000001',
        monitorProfileId: 'mon-00000001',
        status: 'ACTIVE',
        resignationDate: null,
      })),
    };
    const service = new LeaveAndRescheduleService({
      db: mockDb,
      now: () => now,
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: occupancyMapper as never,
      substitutionTicketMapper: substitutionTicketMapper as never,
      teacherLeaveRequestMapper: teacherLeaveRequestMapper as never,
      teacherLeaveSlotMapper: teacherLeaveSlotMapper as never,
      attendanceAnomalyMapper: attendanceAnomalyMapper as never,
      entityStateLogMapper: entityStateLogMapper as never,
      operationRecordMapper: operationRecordMapper as never,
      teacherOwnershipPort,
    });
    return { service, timeslotMapper, occupancyMapper, entityStateLogMapper, operationRecordMapper, teacherLeaveRequestMapper };
  }

  it('submitOneOnOneLeave throws 409 with zero DB writes when unconfirmed', async () => {
    const { service, occupancyMapper, timeslotMapper, operationRecordMapper, entityStateLogMapper } = buildDeps([makeTimeslot()]);
    await expect(
      service.submitOneOnOneLeave({ timeslotIds: ['ts-00000001'], reason: 'sick' }, monitorActor)
    ).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'POST_START_CONFIRM_REQUIRED',
      details: { minutesSinceStart: 25, timeslotIds: ['ts-00000001'] },
    });
    expect(occupancyMapper.deleteByTimeslotId).not.toHaveBeenCalled();
    expect(timeslotMapper.unscheduleToPool).not.toHaveBeenCalled();
    expect(entityStateLogMapper.append).not.toHaveBeenCalled();
    expect(operationRecordMapper.append).not.toHaveBeenCalled();
  });

  it('submitOneOnOneLeave merges postStart audit fields when confirmPostStart is true', async () => {
    const { service, entityStateLogMapper, operationRecordMapper } = buildDeps([makeTimeslot()]);
    await service.submitOneOnOneLeave(
      { timeslotIds: ['ts-00000001'], reason: 'sick', confirmPostStart: true },
      monitorActor
    );
    expect(entityStateLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        contextJson: { disposition: 'LENIENT_RETURN', postStart: true, minutesSinceStart: 25 },
      }),
      mockClient
    );
    expect(operationRecordMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        contextJson: expect.objectContaining({
          timeslotIds: ['ts-00000001'],
          postStart: true,
          minutesSinceStart: 25,
        }),
      }),
      mockClient
    );
  });

  it('submitTeacherLeave does NOT trigger 409 or write postStart for teacher self-leave', async () => {
    const { service, entityStateLogMapper, operationRecordMapper } = buildDeps([makeTimeslot()]);
    await service.submitTeacherLeave(
      { teacherId: 'tch-00000001', lessonDate: '2026-12-20', slotStartAts: ['18:00'], reason: 'ill' },
      teacherActor
    );
    const eslCtx = (
      entityStateLogMapper.append.mock.calls as unknown[][]
    )[0]?.[0] as { contextJson?: Record<string, unknown> } | undefined;
    const opCtx = (
      operationRecordMapper.append.mock.calls as unknown[][]
    )[0]?.[0] as { contextJson?: Record<string, unknown> } | undefined;
    expect(eslCtx?.contextJson?.postStart).toBeUndefined();
    expect(opCtx?.contextJson?.postStart).toBeUndefined();
  });

  it('submitTeacherLeave throws 409 for monitor proxy without flag and merges postStart with flag', async () => {
    const unconfirmed = buildDeps([makeTimeslot()]);
    await expect(
      unconfirmed.service.submitTeacherLeave(
        { teacherId: 'tch-00000001', lessonDate: '2026-12-20', slotStartAts: ['18:00'], reason: 'proxy' },
        monitorActor
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'POST_START_CONFIRM_REQUIRED' });
    expect(unconfirmed.teacherLeaveRequestMapper.create).not.toHaveBeenCalled();

    const confirmed = buildDeps([makeTimeslot()]);
    await confirmed.service.submitTeacherLeave(
      { teacherId: 'tch-00000001', lessonDate: '2026-12-20', slotStartAts: ['18:00'], reason: 'proxy', confirmPostStart: true },
      monitorActor
    );
    expect(confirmed.entityStateLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        contextJson: expect.objectContaining({ postStart: true, minutesSinceStart: 25 }),
      }),
      mockClient
    );
    expect(confirmed.operationRecordMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        contextJson: expect.objectContaining({ postStart: true, minutesSinceStart: 25 }),
      }),
      mockClient
    );
  });

  it('changeStudent checks postStart confirmation and merges context_json', async () => {
    const unconfirmed = buildDeps([makeTimeslot()]);
    await expect(
      unconfirmed.service.changeStudent(
        { timeslotId: 'ts-00000001', targetStudentProfileId: 'stu-00000002' },
        adminActor
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'POST_START_CONFIRM_REQUIRED' });
    expect(unconfirmed.timeslotMapper.changeActualStudent).not.toHaveBeenCalled();

    const confirmed = buildDeps([makeTimeslot()]);
    await confirmed.service.changeStudent(
      { timeslotId: 'ts-00000001', targetStudentProfileId: 'stu-00000002', confirmPostStart: true },
      adminActor
    );
    expect(confirmed.operationRecordMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        contextJson: expect.objectContaining({
          timeslotId: 'ts-00000001',
          toStudentProfileId: 'stu-00000002',
          isCrossFamily: false,
          postStart: true,
          minutesSinceStart: 25,
        }),
      }),
      mockClient
    );
  });
});

describe('SubstitutionService post-start confirmation & audit trail', () => {
  const now = new Date('2026-12-20T10:15:00.000Z'); // 15m after start

  function buildDeps(ticketStatus: 'PENDING_ASSIGN' | 'ASSIGNED' = 'PENDING_ASSIGN') {
    const ts = makeTimeslot();
    const ticket = {
      id: 'tkt-00000001',
      timeslotId: ts.id,
      leaveRequestId: null,
      slotKind: 'ONE_ON_ONE',
      originalTeacherId: 'tch-00000001',
      substituteTeacherId: ticketStatus === 'ASSIGNED' ? 'tch-00000002' : null,
      status: ticketStatus,
      attribution: 'TEACHER_REASON',
      handledByName: 'Monitor A',
    };
    const timeslotMapper = {
      findByIdsForUpdate: jest.fn(async () => [ts]),
      findByIdForUpdate: jest.fn(async () => ts),
      assignSubstituteTeacher: jest.fn(async () => ts),
      restoreOriginalTeacher: jest.fn(async () => ts),
      updateLeaveState: jest.fn(async () => ts),
      unscheduleToPool: jest.fn(async () => ts),
    };
    const occupancyMapper = {
      findBusyTeacherIdsInSlots: jest.fn(async () => new Set<string>()),
      insertOccupanciesStrict: jest.fn(async () => undefined),
      deleteByTimeslotIdAndKind: jest.fn(async () => 1),
      deleteByTimeslotId: jest.fn(async () => 1),
    };
    const substitutionTicketMapper = {
      findByIdForUpdate: jest.fn(async () => ticket),
      findActiveByTimeslotIdForUpdate: jest.fn(async () => null),
      markAssigned: jest.fn(async () => ({ ...ticket, status: 'ASSIGNED' })),
      markCancelled: jest.fn(async () => ({ ...ticket, status: 'CANCELLED' })),
      revertToPendingAssign: jest.fn(async () => ({ ...ticket, status: 'PENDING_ASSIGN' })),
      create: jest.fn(async () => ticket),
    };
    const teacherLeaveRequestMapper = {
      create: jest.fn(async () => ({ id: 'lvr-00000001' })),
      findEffectiveArchiveForTimeslot: jest.fn(async () => null),
    };
    const teacherLeaveSlotMapper = {
      findActiveByTimeslotIdForUpdate: jest.fn(async () => null),
      bulkInsertActive: jest.fn(async () => undefined),
      releaseActiveByTimeslotIds: jest.fn(async () => 0),
    };
    const attendanceAnomalyMapper = { create: jest.fn(async () => ({ id: 'ano-00000001' })) };
    const entityStateLogMapper = { append: jest.fn(async () => ({ id: 'esl-00000001' })) };
    const operationRecordMapper = { append: jest.fn(async () => ({ id: 'opr-00000001' })) };
    const teacherOwnershipPort = {
      getTeacherOwnership: jest.fn(async () => ({
        teacherId: 'tch-00000001',
        monitorProfileId: 'mon-00000001',
        status: 'ACTIVE',
        resignationDate: null,
      })),
    };
    const service = new SubstitutionService({
      db: mockDb,
      now: () => now,
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: occupancyMapper as never,
      substitutionTicketMapper: substitutionTicketMapper as never,
      teacherLeaveRequestMapper: teacherLeaveRequestMapper as never,
      teacherLeaveSlotMapper: teacherLeaveSlotMapper as never,
      attendanceAnomalyMapper: attendanceAnomalyMapper as never,
      entityStateLogMapper: entityStateLogMapper as never,
      operationRecordMapper: operationRecordMapper as never,
      teacherOwnershipPort,
    });
    return { service, occupancyMapper, entityStateLogMapper, operationRecordMapper, substitutionTicketMapper };
  }

  it('assignTicket preserves parent <3h block instead of returning 409', async () => {
    const { service } = buildDeps('PENDING_ASSIGN');
    await expect(
      service.assignTicket({ ticketId: 'tkt-00000001', subTeacherId: 'tch-00000002' }, parentActor)
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'PARENT_MOVE_UNDER_3H' });
  });

  it('assignTicket throws 409 without flag and writes postStart with flag for monitor', async () => {
    const unconfirmed = buildDeps('PENDING_ASSIGN');
    await expect(
      unconfirmed.service.assignTicket({ ticketId: 'tkt-00000001', subTeacherId: 'tch-00000002' }, monitorActor)
    ).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'POST_START_CONFIRM_REQUIRED',
      details: { minutesSinceStart: 15, timeslotIds: ['ts-00000001'] },
    });
    expect(unconfirmed.occupancyMapper.insertOccupanciesStrict).not.toHaveBeenCalled();

    const confirmed = buildDeps('PENDING_ASSIGN');
    await confirmed.service.assignTicket(
      { ticketId: 'tkt-00000001', subTeacherId: 'tch-00000002', confirmPostStart: true },
      monitorActor
    );
    expect(confirmed.entityStateLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        contextJson: { subTeacherId: 'tch-00000002', postStart: true, minutesSinceStart: 15 },
      }),
      mockClient
    );
    expect(confirmed.operationRecordMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        contextJson: expect.objectContaining({
          timeslotId: 'ts-00000001',
          isCrossHighTier: false,
          postStart: true,
          minutesSinceStart: 15,
        }),
      }),
      mockClient
    );
  });

  it('revokeSubstitution throws 409 without flag and writes postStart with flag', async () => {
    const unconfirmed = buildDeps('ASSIGNED');
    await expect(
      unconfirmed.service.revokeSubstitution({ ticketId: 'tkt-00000001', reason: 'fix' }, monitorActor)
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'POST_START_CONFIRM_REQUIRED' });
    expect(unconfirmed.occupancyMapper.deleteByTimeslotIdAndKind).not.toHaveBeenCalled();

    const confirmed = buildDeps('ASSIGNED');
    await confirmed.service.revokeSubstitution(
      { ticketId: 'tkt-00000001', reason: 'fix', confirmPostStart: true },
      monitorActor
    );
    expect(confirmed.operationRecordMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        contextJson: expect.objectContaining({
          timeslotId: 'ts-00000001',
          postStart: true,
          minutesSinceStart: 15,
        }),
      }),
      mockClient
    );
  });

  it('executeOneStep throws 409 without flag and writes postStart with flag', async () => {
    const unconfirmed = buildDeps('PENDING_ASSIGN');
    await expect(
      unconfirmed.service.executeOneStep(
        { timeslotIds: ['ts-00000001'], mode: 'LEAVE_ONLY', reason: 'urgent' },
        monitorActor
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'POST_START_CONFIRM_REQUIRED' });

    const confirmed = buildDeps('PENDING_ASSIGN');
    await confirmed.service.executeOneStep(
      { timeslotIds: ['ts-00000001'], mode: 'LEAVE_ONLY', reason: 'urgent', confirmPostStart: true },
      monitorActor
    );
    expect(confirmed.entityStateLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        contextJson: { timeslotId: 'ts-00000001', mode: 'LEAVE_ONLY', postStart: true, minutesSinceStart: 15 },
      }),
      mockClient
    );
    expect(confirmed.operationRecordMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        contextJson: expect.objectContaining({ postStart: true, minutesSinceStart: 15 }),
      }),
      mockClient
    );
  });
});

describe('SchedulingEngineService.unscheduleTimeslot post-start confirmation', () => {
  const nowMs = new Date('2026-12-20T10:20:00.000Z').getTime(); // 20m after start

  function buildService() {
    const ts = makeTimeslot();
    const timeslotMapper = {
      findByIdForUpdate: jest.fn(async () => ts),
      unscheduleToPool: jest.fn(async () => ({ ...ts, status: 'UNSCHEDULED' as const })),
    };
    const substitutionTicketMapper = {
      findActiveByTimeslotIdForUpdate: jest.fn(async () => null),
      markCancelled: jest.fn(async () => null),
    };
    const occupancyMapper = {
      deleteByTimeslotId: jest.fn(async () => 1),
    };
    const entityStateLogMapper = { append: jest.fn(async () => ({ id: 'esl-00000001' })) };
    const operationRecordMapper = { append: jest.fn(async () => ({ id: 'opr-00000001' })) };
    const teacherOwnershipPort = {
      getTeacherOwnership: jest.fn(async () => ({
        teacherId: 'tch-00000001',
        monitorProfileId: 'mon-00000001',
        status: 'ACTIVE',
        resignationDate: null,
      })),
    };
    const service = new SchedulingEngineService({
      db: mockDb,
      now: () => nowMs,
      timeslotMapper: timeslotMapper as never,
      substitutionTicketMapper: substitutionTicketMapper as never,
      occupancyMapper: occupancyMapper as never,
      entityStateLogMapper: entityStateLogMapper as never,
      operationRecordMapper: operationRecordMapper as never,
      teacherOwnershipPort,
    });
    return { service, occupancyMapper, entityStateLogMapper, operationRecordMapper };
  }

  const schedMonitor: SchedulingActorContext = {
    accountId: 'acc-mon-0001',
    accountName: 'Monitor A',
    role: 'MONITOR',
    isPermanentMasterAdmin: false,
    monitorProfileId: 'mon-00000001',
    teacherProfileId: null,
  };

  const otherMonitor: SchedulingActorContext = {
    ...schedMonitor,
    accountId: 'acc-mon-0002',
    monitorProfileId: 'mon-00000002',
  };

  it('returns 403 FORBIDDEN_CROSS_MONITOR_ACTION before 409 for unauthorized monitor', async () => {
    const { service } = buildService();
    await expect(service.unscheduleTimeslot('ts-00000001', otherMonitor)).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'FORBIDDEN_CROSS_MONITOR_ACTION',
    });
  });

  it('throws 409 without flag and writes postStart audit fields with flag', async () => {
    const unconfirmed = buildService();
    await expect(unconfirmed.service.unscheduleTimeslot('ts-00000001', schedMonitor)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'POST_START_CONFIRM_REQUIRED',
      details: { minutesSinceStart: 20, timeslotIds: ['ts-00000001'] },
    });
    expect(unconfirmed.occupancyMapper.deleteByTimeslotId).not.toHaveBeenCalled();

    const confirmed = buildService();
    await confirmed.service.unscheduleTimeslot('ts-00000001', schedMonitor, { confirmPostStart: true });
    expect(confirmed.entityStateLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        contextJson: { postStart: true, minutesSinceStart: 20 },
      }),
      mockClient
    );
    expect(confirmed.operationRecordMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        contextJson: expect.objectContaining({
          timeslotId: 'ts-00000001',
          hadActiveSubstitution: false,
          cancelledTicketId: null,
          postStart: true,
          minutesSinceStart: 20,
        }),
      }),
      mockClient
    );
  });
});
