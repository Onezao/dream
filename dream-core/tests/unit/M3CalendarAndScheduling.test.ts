/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import type { PoolClient } from 'pg';
import {
  CalendarGridService,
  ScheduleHoldService,
  SchedulingEngineService,
  SlotOverrideService,
  TimeSlotClock,
  type TeacherScheduleContext,
} from '../../src/modules/scheduling/index.js';
import { TeacherScheduleQueryAdapter } from '../../src/modules/workflows/TeacherScheduleQueryAdapter.js';
import type { TimeslotRecord } from '../../src/modules/orders/orders.types.js';

function createFakeDb() {
  const client = { query: jest.fn() } as unknown as PoolClient;
  const db = {
    executeTx: jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client)),
  } as unknown as DatabaseService;
  return { db, client };
}

function makeTeacherCtx(overrides: Partial<TeacherScheduleContext> = {}): TeacherScheduleContext {
  return {
    teacherId: 'tch_1',
    monitorProfileId: 'mon_1',
    status: 'ACTIVE',
    resignationDate: null,
    currentPriceTierId: 'tier_100',
    currentPricePoints: 100,
    pendingPriceSchedule: null,
    weeklyTemplate: {
      '1': ['09:00', '09:30', '10:00'],
      '2': ['09:00', '14:00'],
      '3': ['09:00'],
      '4': [],
      '5': [],
      '6': ['18:00', '18:30'],
      '7': [],
    },
    ...overrides,
  };
}

function makeTimeslot(overrides: Partial<TimeslotRecord> = {}): TimeslotRecord {
  return {
    id: 'ts_1',
    slotKind: 'ONE_ON_ONE',
    status: 'SCHEDULED',
    orderId: 'ord_1',
    studentProfileId: 'stu_1',
    classId: null,
    holderAccountId: 'mon_1',
    priceTierPoints: 100,
    extraPrepFeePoints: 0,
    totalPoints: 100,
    scheduleKind: 'FIXED',
    cancelledReason: null,
    lessonDate: '2026-12-01',
    slotStartAt: '09:00',
    slotEndAt: '09:30',
    lessonStartAt: TimeSlotClock.computeSlot30m('2026-12-01', '09:00').lessonStartAt,
    lessonEndAt: TimeSlotClock.computeSlot30m('2026-12-01', '09:00').lessonEndAt,
    originalTeacherId: 'tch_1',
    currentTeacherId: 'tch_1',
    actualStudentProfileId: 'stu_1',
    leaveState: 'NONE',
    scheduleBatchId: 'bat_1',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('TimeSlotClock', () => {
  it('computes 30m and 60m UTC+8 slots including 23:30-24:00 boundary', () => {
    const midnightBoundary = TimeSlotClock.computeSlot30m('2026-12-01', '23:30');
    expect(midnightBoundary.slotEndAt).toBe('24:00');
    expect(midnightBoundary.lessonStartAt.toISOString()).toBe('2026-12-01T15:30:00.000Z');
    expect(midnightBoundary.lessonEndAt.toISOString()).toBe('2026-12-01T16:00:00.000Z');

    expect(() => TimeSlotClock.computeSlot60m('2026-12-01', '23:30')).toThrow(
      'Group lesson cannot start at 23:30 across midnight'
    );
  });
});

describe('CalendarGridService', () => {
  const fixedNow = () => new Date('2026-12-01T02:00:00.000Z').getTime(); // 2026-12-01 10:00 UTC+8 (Tuesday)

  it('renders 3-layer priority, 7-color DTO, cross-group desensitization, and gap folding', async () => {
    const timeslotMapper = {
      findTeacherLessonsInRange: jest.fn().mockResolvedValue([
        makeTimeslot({
          id: 'ts_fixed',
          lessonDate: '2026-11-30',
          slotStartAt: '09:00',
          scheduleKind: 'FIXED',
        }),
        makeTimeslot({
          id: 'ts_subbed',
          lessonDate: '2026-12-01',
          slotStartAt: '09:00',
          originalTeacherId: 'tch_1',
          currentTeacherId: 'tch_2',
        }),
        makeTimeslot({
          id: 'ts_cover',
          lessonDate: '2026-12-02',
          slotStartAt: '09:00',
          originalTeacherId: 'tch_2',
          currentTeacherId: 'tch_1',
        }),
        makeTimeslot({
          id: 'ts_group',
          slotKind: 'GROUP',
          classId: 'cls_1',
          lessonDate: '2026-12-05',
          slotStartAt: '18:00',
          slotEndAt: '19:00',
        }),
      ]),
    };
    const occupancyMapper = {
      findByTeacherInRange: jest.fn().mockResolvedValue([
        {
          id: 'occ_hold',
          teacherId: 'tch_1',
          lessonDate: '2026-11-30',
          slotStartAt: '10:00',
          slotEndAt: '10:30',
          occupancyKind: 'RENEWAL_HOLD',
          renewalOrderId: 'ord_ren',
          holdStudentProfileId: 'stu_1',
          holdClassId: null,
        },
      ]),
    };
    const slotOverrideMapper = {
      findByTeacherInRange: jest.fn().mockResolvedValue([
        {
          teacherId: 'tch_1',
          lessonDate: '2026-12-01',
          slotStartAt: '14:00',
          overrideType: 'LEAVE_UNAVAILABLE',
        },
      ]),
    };
    const classMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'cls_1',
        shortName: 'G-A',
        monitorProfileId: 'mon_other',
      }),
    };
    const monitorProfileMapper = {
      findById: jest.fn().mockResolvedValue({ id: 'mon_other', displayName: 'Alice' }),
    };

    const service = new CalendarGridService({
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: occupancyMapper as never,
      slotOverrideMapper: slotOverrideMapper as never,
      classMapper: classMapper as never,
      monitorProfileMapper: monitorProfileMapper as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(
          makeTeacherCtx({ resignationDate: '2026-12-06' })
        ),
      },
      now: fixedNow,
    });

    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_1', cycleOffset: 0, weekIndex: 4, anchorDate: '2026-11-09' },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );

    expect(grid.days[0].cells['09:00'].color).toBe('ORANGE_FIXED');
    expect(grid.days[0].cells['09:30'].color).toBe('GREEN_OPEN');
    expect(grid.days[0].cells['10:00'].color).toBe('RENEWAL_HOLD');
    expect(grid.days[1].cells['09:00'].color).toBe('BLUE_SUBBED');
    expect(grid.days[1].cells['14:00'].color).toBe('RED_LEAVE');
    expect(grid.days[2].cells['09:00'].color).toBe('PURPLE_SUB_COVER');
    // Group lesson spans 2 rows and hides cross-group monitorDisplayName
    expect(grid.days[5].cells['18:00'].color).toBe('TEAL_GROUP');
    expect(grid.days[5].cells['18:00'].spanRows).toBe(2);
    expect(grid.days[5].cells['18:00'].monitorDisplayName).toBeNull();
    expect(grid.days[5].cells['18:30'].coveredByPrevSlot).toBe(true);
    // >= 2h gap between 14:30 and 18:00 is folded, and visibleTimeSlots keeps gap slots for UI matching
    expect(grid.foldedGaps.some((g) => g.startAt === '14:30' && g.endAt === '18:00')).toBe(true);
    expect(grid.visibleTimeSlots).toContain('14:30');
    expect(grid.visibleTimeSlots).toContain('17:30');
  });

  it('returns 10:00-16:00 (12 slots) with no foldedGaps when entire week is GRAY_OFF', async () => {
    const timeslotMapper = { findTeacherLessonsInRange: jest.fn().mockResolvedValue([]) };
    const occupancyMapper = { findByTeacherInRange: jest.fn().mockResolvedValue([]) };
    const slotOverrideMapper = { findByTeacherInRange: jest.fn().mockResolvedValue([]) };

    const service = new CalendarGridService({
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: occupancyMapper as never,
      slotOverrideMapper: slotOverrideMapper as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(
          makeTeacherCtx({
            weeklyTemplate: {
              '1': [],
              '2': [],
              '3': [],
              '4': [],
              '5': [],
              '6': [],
              '7': [],
            },
          })
        ),
      },
      now: fixedNow,
    });

    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_1', cycleOffset: 0, weekIndex: 4, anchorDate: '2026-11-09' },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );

    expect(grid.minTimeSlot).toBe('10:00');
    expect(grid.maxTimeSlot).toBe('16:00');
    expect(grid.visibleTimeSlots).toHaveLength(12);
    expect(grid.visibleTimeSlots[0]).toBe('10:00');
    expect(grid.visibleTimeSlots[11]).toBe('15:30');
    expect(grid.foldedGaps).toEqual([]);
  });

  it('enforces TEACHER IDOR check on getTeacherWeekGrid', async () => {
    const service = new CalendarGridService({ now: fixedNow });
    await expect(
      service.getTeacherWeekGrid(
        { teacherId: 'tch_1' },
        { accountId: 'acc_t2', role: 'TEACHER', teacherProfileId: 'tch_2' }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });
  });

  it('applies parent 1v1-over-group overlap and marks non-overlapping half GRAY_GROUP_OCCUPIED', async () => {
    const studentProfileMapper = {
      isOwnedByAccount: jest.fn().mockResolvedValue(true),
    };
    const classStudentMapper = {
      listActiveClassIdsByStudent: jest.fn().mockResolvedValue(['cls_1']),
    };
    const timeslotMapper = {
      findStudent1v1LessonsInRange: jest.fn().mockResolvedValue([
        makeTimeslot({
          id: 'ts_1v1',
          lessonDate: '2026-12-05',
          slotStartAt: '18:00',
          scheduleKind: 'TEMP',
        }),
      ]),
      findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([
        makeTimeslot({
          id: 'ts_grp',
          slotKind: 'GROUP',
          classId: 'cls_1',
          lessonDate: '2026-12-05',
          slotStartAt: '18:00',
          slotEndAt: '19:00',
        }),
      ]),
    };
    const occupancyMapper = {
      findHoldsByStudentInRange: jest.fn().mockResolvedValue([]),
    };

    const service = new CalendarGridService({
      studentProfileMapper: studentProfileMapper as never,
      classStudentMapper: classStudentMapper as never,
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: occupancyMapper as never,
      now: fixedNow,
    });

    const grid = await service.getStudentWeekGrid(
      { studentProfileId: 'stu_1', cycleOffset: 0, weekIndex: 4, anchorDate: '2026-11-09' },
      { accountId: 'acc_parent', role: 'PARENT' }
    );

    const saturday = grid.days[5];
    expect(saturday.cells['18:00'].color).toBe('YELLOW_TEMP');
    expect(saturday.cells['18:30'].color).toBe('GRAY_GROUP_OCCUPIED');
    expect(saturday.cells['18:30'].isReadOnly).toBe(true);
  });

  it('marks dayOffset=-1 as read-only history and classifies 3 dispatch anomaly types', async () => {
    const timeslotMapper = {
      findLessonsByDateForDispatch: jest.fn().mockResolvedValue([
        makeTimeslot({
          id: 'ts_rescue',
          lessonDate: '2026-11-30',
          slotStartAt: '10:30',
          lessonStartAt: new Date('2026-12-01T02:30:00.000Z'), // within 3h of fixedNow
          leaveState: 'PENDING_REASSIGN',
        }),
        makeTimeslot({
          id: 'ts_att',
          lessonDate: '2026-11-30',
          slotStartAt: '08:00',
          lessonStartAt: new Date('2026-11-30T00:00:00.000Z'),
          lessonEndAt: new Date('2026-11-30T00:30:00.000Z'), // past
          status: 'SCHEDULED',
          leaveState: 'NONE',
        }),
      ]),
    };

    const service = new CalendarGridService({
      timeslotMapper: timeslotMapper as never,
      now: fixedNow,
    });

    const dispatch = await service.getTodayDispatch(
      { dayOffset: -1, viewMode: 'TEACHER' },
      { accountId: 'acc_admin', role: 'ADMIN' }
    );

    expect(dispatch.isReadOnlyHistory).toBe(true);
    expect(dispatch.lessonDate).toBe('2026-11-30');
    expect(dispatch.anomalies).toHaveLength(2);
    expect(dispatch.anomalies[0].anomalyType).toBe('EMERGENCY_RESCUE');
    expect(dispatch.anomalies[1].anomalyType).toBe('ATTENDANCE_ANOMALY');
  });
});

describe('SlotOverrideService', () => {
  const fixedNow = () => new Date('2026-12-01T02:00:00.000Z').getTime();

  it('supports OPEN, LEAVE (preserving sourceBefore=TEMP_OPEN), and CANCEL_LEAVE restore', async () => {
    const { db } = createFakeDb();
    const slotOverrideMapper = {
      findOneForUpdate: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ overrideType: 'TEMP_OPEN', sourceBefore: null })
        .mockResolvedValueOnce({ overrideType: 'LEAVE_UNAVAILABLE', sourceBefore: 'TEMP_OPEN' }),
      upsertOverride: jest.fn(async (input) => ({ id: 'ovr_1', ...input })),
      deleteOverride: jest.fn(),
    };

    const service = new SlotOverrideService({
      db,
      slotOverrideMapper: slotOverrideMapper as never,
      now: fixedNow,
    });

    const actor = { accountId: 'acc_t1', role: 'TEACHER' as const, teacherProfileId: 'tch_1' };

    const opened = await service.applyAction(
      { teacherId: 'tch_1', lessonDate: '2026-12-02', slotStartAt: '11:00', action: 'OPEN' },
      actor
    );
    expect(opened?.overrideType).toBe('TEMP_OPEN');

    const left = await service.applyAction(
      { teacherId: 'tch_1', lessonDate: '2026-12-02', slotStartAt: '11:00', action: 'LEAVE' },
      actor
    );
    expect(left?.overrideType).toBe('LEAVE_UNAVAILABLE');
    expect(left?.sourceBefore).toBe('TEMP_OPEN');

    const cancelled = await service.applyAction(
      {
        teacherId: 'tch_1',
        lessonDate: '2026-12-02',
        slotStartAt: '11:00',
        action: 'CANCEL_LEAVE',
      },
      actor
    );
    expect(cancelled?.overrideType).toBe('TEMP_OPEN');
  });

  it('blocks past dates and resignation date D, and cleans up >90 day overrides in UTC+8', async () => {
    const slotOverrideMapper = {
      deleteExpiredBeforeDate: jest.fn().mockResolvedValue(5),
    };
    const service = new SlotOverrideService({
      slotOverrideMapper: slotOverrideMapper as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest
          .fn()
          .mockResolvedValue(makeTeacherCtx({ resignationDate: '2026-12-10' })),
      },
      now: fixedNow,
    });

    await expect(
      service.applyAction(
        { teacherId: 'tch_1', lessonDate: '2026-11-30', slotStartAt: '09:00', action: 'OPEN' },
        { accountId: 'acc_adm', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'OUTSIDE_BOOKING_WINDOW' });

    await expect(
      service.applyAction(
        { teacherId: 'tch_1', lessonDate: '2026-12-10', slotStartAt: '09:00', action: 'OPEN' },
        { accountId: 'acc_adm', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'TEACHER_RESIGNATION_BLOCKED' });

    const cleaned = await service.cleanupExpiredOverrides();
    expect(cleaned).toBe(5);
    expect(slotOverrideMapper.deleteExpiredBeforeDate).toHaveBeenCalledWith('2026-09-02');
  });
});

describe('ScheduleHoldService', () => {
  it('reserves 2-row GROUP holds, skips conflicted weeks, and converts future holds to SCHEDULED', async () => {
    const { client } = createFakeDb();
    const slotOverrideMapper = {
      lockByTeacherSlots: jest.fn().mockResolvedValue([]),
    };
    const occupancyMapper = {
      tryInsertHoldOccupancies: jest
        .fn()
        // Week 1: 2 rows inserted
        .mockResolvedValueOnce([
          { id: 'occ_w1_1', lessonDate: '2026-12-07', slotStartAt: '18:00' },
          { id: 'occ_w1_2', lessonDate: '2026-12-07', slotStartAt: '18:30' },
        ])
        // Week 2: partial conflict (only 1 of 2 inserted) -> skipped
        .mockResolvedValueOnce([{ id: 'occ_w2_1', lessonDate: '2026-12-14', slotStartAt: '18:00' }]),
      deleteByIds: jest.fn().mockResolvedValue(1),
      lockHoldsByOrderId: jest.fn().mockResolvedValue([
        {
          id: 'occ_w1_1',
          teacherId: 'tch_1',
          lessonDate: '2026-12-07',
          slotStartAt: '18:00',
          slotEndAt: '18:30',
          lessonStartAt: TimeSlotClock.computeSlot30m('2026-12-07', '18:00').lessonStartAt,
          lessonEndAt: TimeSlotClock.computeSlot30m('2026-12-07', '18:00').lessonEndAt,
          occupancyKind: 'RENEWAL_HOLD',
          holdClassId: 'cls_1',
          holdStudentProfileId: null,
        },
        {
          id: 'occ_w1_2',
          teacherId: 'tch_1',
          lessonDate: '2026-12-07',
          slotStartAt: '18:30',
          slotEndAt: '19:00',
          lessonStartAt: TimeSlotClock.computeSlot30m('2026-12-07', '18:30').lessonStartAt,
          lessonEndAt: TimeSlotClock.computeSlot30m('2026-12-07', '18:30').lessonEndAt,
          occupancyKind: 'RENEWAL_HOLD',
          holdClassId: 'cls_1',
          holdStudentProfileId: null,
        },
      ]),
      upgradeHoldIdsToLessonPrimary: jest.fn().mockResolvedValue([]),
    };
    const timeslotMapper = {
      lockUnscheduledByOrderId: jest.fn().mockResolvedValue([
        makeTimeslot({ id: 'ts_g1', slotKind: 'GROUP', status: 'UNSCHEDULED', classId: 'cls_1' }),
      ]),
      markScheduled: jest.fn().mockResolvedValue(makeTimeslot({ id: 'ts_g1' })),
    };
    const classSchedulePort = {
      syncFirstScheduledAt: jest.fn().mockResolvedValue(new Date()),
    };

    const service = new ScheduleHoldService({
      occupancyMapper: occupancyMapper as never,
      slotOverrideMapper: slotOverrideMapper as never,
      timeslotMapper: timeslotMapper as never,
      classSchedulePort,
    });

    expect(service.isReady()).toBe(true);

    const res = await service.reserveHolds(client, {
      orderId: 'ord_ren',
      slotKind: 'GROUP',
      teacherId: 'tch_1',
      classId: 'cls_1',
      nextCycleStartUtc8: '2026-12-07',
      slots: [
        { weekday: 1, startSlot: 36, weekIndex: 1 },
        { weekday: 1, startSlot: 36, weekIndex: 2 },
      ],
    });

    expect(res.reservedSlots).toHaveLength(1);
    expect(res.skippedWeeks).toEqual([2]);
    expect(occupancyMapper.deleteByIds).toHaveBeenCalledWith(['occ_w2_1'], client);

    const converted = await service.convertHoldsToScheduled(client, {
      orderId: 'ord_ren',
      nowUtc8: new Date('2026-12-01T00:00:00.000Z'),
    });
    expect(converted).toBe(1);
    expect(occupancyMapper.upgradeHoldIdsToLessonPrimary).toHaveBeenCalledWith(
      ['occ_w1_1', 'occ_w1_2'],
      'ts_g1',
      client
    );
    expect(classSchedulePort.syncFirstScheduledAt).toHaveBeenCalledWith(client, 'cls_1');
  });
});

describe('SchedulingEngineService', () => {
  const fixedNow = () => new Date('2026-12-01T02:00:00.000Z').getTime(); // 2026-12-01 10:00 UTC+8

  it('blocks FIXED_4W when RENEWAL_PROOF_PENDING_REVIEW or CROSS_PRICE_CYCLE_FORBIDDEN', async () => {
    const { db } = createFakeDb();

    const engineProof = new SchedulingEngineService({
      db,
      scheduleBatchTaskMapper: { findByIdempotencyKey: jest.fn().mockResolvedValue(null) } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(makeTeacherCtx()),
      },
      orderDeductionPort: {
        checkActiveAutoRenewalOrders: jest.fn().mockResolvedValue({
          pendingOrderIds: ['ord_p'],
          hasProofPendingOrder: true,
        }),
        cancelOrderWithClient: jest.fn(),
        createPaidTempOrderAndMintTimeslots: jest.fn(),
      },
      now: fixedNow,
    });

    await expect(
      engineProof.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_1',
          studentProfileId: 'stu_1',
          slots: [{ lessonDate: '2026-12-07', slotStartAt: '09:00' }],
        },
        { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'RENEWAL_PROOF_PENDING_REVIEW' });

    const engineCrossPrice = new SchedulingEngineService({
      db,
      scheduleBatchTaskMapper: { findByIdempotencyKey: jest.fn().mockResolvedValue(null) } as never,
      studentProfileMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'stu_1' }),
      } as never,
      slotOverrideMapper: { lockByTeacherSlots: jest.fn().mockResolvedValue([]) } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(
          makeTeacherCtx({
            pendingPriceSchedule: {
              effectiveDate: '2026-12-07',
              toPriceTierId: 'tier_120',
              toPricePoints: 120,
            },
          })
        ),
      },
      now: fixedNow,
    });

    await expect(
      engineCrossPrice.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_1',
          studentProfileId: 'stu_1',
          slots: [{ lessonDate: '2026-12-07', slotStartAt: '09:00' }],
        },
        { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'CROSS_PRICE_CYCLE_FORBIDDEN' });
  });

  it('executes quickBookWithTempOrder idempotently and maps 23505 to SLOT_CONFLICT_DETECTED', async () => {
    const { db } = createFakeDb();
    const scheduleBatchTaskMapper = {
      findByIdempotencyKey: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'bat_existing',
          slotSnapshotsJson: [
            { timeslotId: 'ts_1', orderId: 'ord_quick', lessonDate: '2026-12-02', slotStartAt: '09:00', slotEndAt: '09:30' },
          ],
          priceTierPoints: 100,
        }),
      insert: jest.fn().mockResolvedValue({ id: 'bat_new' }),
    };
    const occupancyMapper = {
      hasStudent1v1HoldConflict: jest.fn().mockResolvedValue(false),
      insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
    };
    const timeslotMapper = {
      hasStudent1v1Conflict: jest.fn().mockResolvedValue(false),
      markScheduled: jest.fn().mockResolvedValue(makeTimeslot()),
    };

    const engine = new SchedulingEngineService({
      db,
      scheduleBatchTaskMapper: scheduleBatchTaskMapper as never,
      studentProfileMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'stu_1' }),
      } as never,
      slotOverrideMapper: { lockByTeacherSlots: jest.fn().mockResolvedValue([]) } as never,
      classStudentMapper: { listActiveClassIdsByStudent: jest.fn().mockResolvedValue([]) } as never,
      occupancyMapper: occupancyMapper as never,
      timeslotMapper: timeslotMapper as never,
      entityStateLogMapper: { append: jest.fn() } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(makeTeacherCtx()),
      },
      orderDeductionPort: {
        checkActiveAutoRenewalOrders: jest.fn(),
        cancelOrderWithClient: jest.fn(),
        createPaidTempOrderAndMintTimeslots: jest.fn().mockResolvedValue({
          orderId: 'ord_quick',
          timeslotIds: ['ts_1'],
          priceTierPoints: 100,
        }),
      },
      now: fixedNow,
    });

    const first = await engine.quickBookWithTempOrder(
      {
        studentProfileId: 'stu_1',
        teacherId: 'tch_1',
        lessonDate: '2026-12-02',
        slotStartAt: '09:00',
        count: 1,
        idempotencyKey: 'idem_qb_001',
      },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(first.idempotent).toBe(false);
    expect(first.orderId).toBe('ord_quick');

    const second = await engine.quickBookWithTempOrder(
      {
        studentProfileId: 'stu_1',
        teacherId: 'tch_1',
        lessonDate: '2026-12-02',
        slotStartAt: '09:00',
        count: 1,
        idempotencyKey: 'idem_qb_001',
      },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(second.idempotent).toBe(true);
    expect(second.batchId).toBe('bat_existing');

    // Simulate 23505 unique conflict
    scheduleBatchTaskMapper.findByIdempotencyKey.mockResolvedValue(null);
    occupancyMapper.insertOccupanciesStrict.mockRejectedValueOnce({ code: '23505' });

    await expect(
      engine.quickBookWithTempOrder(
        {
          studentProfileId: 'stu_1',
          teacherId: 'tch_1',
          lessonDate: '2026-12-02',
          slotStartAt: '09:00',
          count: 1,
          idempotencyKey: 'idem_qb_002',
        },
        { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'SLOT_CONFLICT_DETECTED' });
  });

  it('unschedules a GROUP timeslot, deletes occupancies, and syncs first_scheduled_at', async () => {
    const { db, client } = createFakeDb();
    const classMapper = { findByIdForShare: jest.fn().mockResolvedValue({ id: 'cls_1' }) };
    const occupancyMapper = { deleteByTimeslotId: jest.fn().mockResolvedValue(2) };
    const timeslotMapper = {
      findByIdForUpdate: jest
        .fn()
        .mockResolvedValue(makeTimeslot({ id: 'ts_g1', slotKind: 'GROUP', classId: 'cls_1' })),
      unscheduleToPool: jest
        .fn()
        .mockResolvedValue(
          makeTimeslot({ id: 'ts_g1', slotKind: 'GROUP', classId: 'cls_1', status: 'UNSCHEDULED' })
        ),
    };
    const classSchedulePort = { syncFirstScheduledAt: jest.fn().mockResolvedValue(null) };

    const engine = new SchedulingEngineService({
      db,
      classMapper: classMapper as never,
      occupancyMapper: occupancyMapper as never,
      timeslotMapper: timeslotMapper as never,
      entityStateLogMapper: { append: jest.fn() } as never,
      classSchedulePort,
    });

    const result = await engine.unscheduleTimeslot('ts_g1', {
      accountId: 'acc_mon',
      role: 'MONITOR',
    });

    expect(result.status).toBe('UNSCHEDULED');
    expect(classMapper.findByIdForShare).toHaveBeenCalledWith('cls_1', client);
    expect(occupancyMapper.deleteByTimeslotId).toHaveBeenCalledWith('ts_g1', client);
    expect(classSchedulePort.syncFirstScheduledAt).toHaveBeenCalledWith(client, 'cls_1');
  });
});

describe('TeacherScheduleQueryAdapter', () => {
  it('loads schedule context with currentPricePoints, pendingPriceSchedule, and weeklyTemplate', async () => {
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'tch_1',
        monitorProfileId: 'mon_1',
        status: 'ACTIVE',
        resignationDate: '2026-12-31',
        currentPriceTierId: 'tier_18',
      }),
    };
    const priceTierMapper = {
      findById: jest
        .fn()
        .mockResolvedValueOnce({ id: 'tier_18', points: 18 })
        .mockResolvedValueOnce({ id: 'tier_24', points: 24 }),
    };
    const teacherPriceScheduleMapper = {
      findPendingByTeacherId: jest.fn().mockResolvedValue({
        id: 'tps_1',
        toPriceTierId: 'tier_24',
        effectiveDate: '2026-12-28',
      }),
    };
    const teacherWeeklyTemplateMapper = {
      findByTeacherId: jest.fn().mockResolvedValue({
        slotsByDay: {
          '1': ['09:00', '09:30'],
          '2': [],
          '3': [],
          '4': [],
          '5': [],
          '6': [],
          '7': [],
        },
      }),
    };

    const adapter = new TeacherScheduleQueryAdapter({
      teacherProfileMapper: teacherProfileMapper as never,
      priceTierMapper: priceTierMapper as never,
      teacherPriceScheduleMapper: teacherPriceScheduleMapper as never,
      teacherWeeklyTemplateMapper: teacherWeeklyTemplateMapper as never,
    });

    const ctx = await adapter.getScheduleContext('tch_1');
    expect(ctx).toEqual({
      teacherId: 'tch_1',
      monitorProfileId: 'mon_1',
      status: 'ACTIVE',
      resignationDate: '2026-12-31',
      currentPriceTierId: 'tier_18',
      currentPricePoints: 18,
      pendingPriceSchedule: {
        effectiveDate: '2026-12-28',
        toPriceTierId: 'tier_24',
        toPricePoints: 24,
      },
      weeklyTemplate: {
        '1': ['09:00', '09:30'],
        '2': [],
        '3': [],
        '4': [],
        '5': [],
        '6': [],
        '7': [],
      },
    });
  });

  it('throws 404 TEACHER_NOT_FOUND when teacher is missing and falls back to empty template when absent', async () => {
    const teacherProfileMapper = {
      findById: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'tch_2',
          monitorProfileId: null,
          status: 'ACTIVE',
          resignationDate: null,
          currentPriceTierId: null,
        }),
    };
    const adapter = new TeacherScheduleQueryAdapter({
      teacherProfileMapper: teacherProfileMapper as never,
      priceTierMapper: { findById: jest.fn() } as never,
      teacherPriceScheduleMapper: { findPendingByTeacherId: jest.fn().mockResolvedValue(null) } as never,
      teacherWeeklyTemplateMapper: { findByTeacherId: jest.fn().mockResolvedValue(null) } as never,
    });

    await expect(adapter.getScheduleContext('missing')).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'TEACHER_NOT_FOUND',
    });

    const ctx = await adapter.getScheduleContext('tch_2');
    expect(ctx.currentPricePoints).toBeNull();
    expect(ctx.pendingPriceSchedule).toBeNull();
    expect(ctx.weeklyTemplate).toEqual({
      '1': [],
      '2': [],
      '3': [],
      '4': [],
      '5': [],
      '6': [],
      '7': [],
    });
  });

  it('SchedulingEngineService.searchStudentCandidates validates >=3 chars and returns availableLessonCount and 1V1/HOLD/GROUP conflicts without PII', async () => {
    const studentProfileMapper = {
      searchOrderCandidatesByNickname: jest.fn().mockResolvedValue([
        { id: 'stu_1v1', nickname: 'Ali1v1', status: 'ACTIVE' },
        { id: 'stu_hold', nickname: 'AliHold', status: 'ACTIVE' },
        { id: 'stu_grp', nickname: 'AliGrp', status: 'ACTIVE' },
        { id: 'stu_ok', nickname: 'AliOk', status: 'UNBOUND' },
      ]),
    };
    const timeslotMapper = {
      listUnscheduledSummaryByStudent: jest.fn().mockImplementation(async (sid: string) => {
        if (sid === 'stu_1v1') {
          return [{ lessonCount: 3 }, { lessonCount: 2 }];
        }
        if (sid === 'stu_ok') {
          return [{ lessonCount: 4 }];
        }
        return [];
      }),
      hasStudent1v1Conflict: jest.fn().mockImplementation(async (sid: string) => sid === 'stu_1v1'),
      findGroupLessonsByClassIdsInRange: jest
        .fn()
        .mockImplementation(async (classIds: string[]) => {
          if (classIds.includes('cls_overlap')) {
            return [{ lessonDate: '2026-12-08', slotStartAt: '09:00' }];
          }
          return [];
        }),
    };
    const occupancyMapper = {
      hasStudent1v1HoldConflict: jest
        .fn()
        .mockImplementation(async (sid: string) => sid === 'stu_hold'),
    };
    const classStudentMapper = {
      listActiveClassIdsByStudent: jest.fn().mockImplementation(async (sid: string) => {
        if (sid === 'stu_grp') {
          return ['cls_overlap'];
        }
        return [];
      }),
    };

    const engine = new SchedulingEngineService({
      studentProfileMapper: studentProfileMapper as never,
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: occupancyMapper as never,
      classStudentMapper: classStudentMapper as never,
    });

    const actor = { accountId: 'acc_mon_1', role: 'MONITOR' as const, monitorProfileId: 'mon_1' };

    await expect(
      engine.searchStudentCandidates(
        { q: 'Al', lessonDate: '2026-12-08', slotStartAt: '09:30', count: 2 },
        actor
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_FAILED' });

    const res = await engine.searchStudentCandidates(
      { q: 'Ali', lessonDate: '2026-12-08', slotStartAt: '09:30', count: 2 },
      actor
    );

    expect(res.items).toEqual([
      {
        id: 'stu_1v1',
        nickname: 'Ali1v1',
        status: 'ACTIVE',
        availableLessonCount: 5,
        hasSlotConflict: true,
      },
      {
        id: 'stu_hold',
        nickname: 'AliHold',
        status: 'ACTIVE',
        availableLessonCount: 0,
        hasSlotConflict: true,
      },
      {
        id: 'stu_grp',
        nickname: 'AliGrp',
        status: 'ACTIVE',
        availableLessonCount: 0,
        hasSlotConflict: true,
      },
      {
        id: 'stu_ok',
        nickname: 'AliOk',
        status: 'UNBOUND',
        availableLessonCount: 4,
        hasSlotConflict: false,
      },
    ]);

    for (const item of res.items) {
      const record = item as unknown as Record<string, unknown>;
      expect(record.contactInfo).toBeUndefined();
      expect(record.contactMask).toBeUndefined();
      expect(record.lastPaidHolderType).toBeUndefined();
      expect(record.lastPaidHolderName).toBeUndefined();
    }
  });
});
