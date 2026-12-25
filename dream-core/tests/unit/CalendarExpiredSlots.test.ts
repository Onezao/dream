/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  CalendarGridService,
  SchedulingEngineService,
  SlotOverrideService,
  TimeSlotClock,
  type SchedulingActorContext,
  type SlotOverrideAction,
} from '../../src/index.js';

function createMockActor(role: SchedulingActorContext['role'] = 'ADMIN'): SchedulingActorContext {
  return {
    accountId: 'acc_admin001',
    role,
    monitorProfileId: role === 'MONITOR' ? 'mon_00000001' : null,
    teacherProfileId: role === 'TEACHER' ? 'tch_00000001' : null,
  };
}

function buildBaseServiceDeps(nowMs: number, overrides: Record<string, unknown> = {}) {
  return {
    now: () => nowMs,
    cycleAnchorDate: '2026-12-07',
    timeslotMapper: {
      findTeacherLessonsInRange: jest.fn().mockResolvedValue([]),
      findStudent1v1LessonsInRange: jest.fn().mockResolvedValue([]),
      findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([]),
      findLessonsByDateForDispatch: jest.fn().mockResolvedValue([]),
      countWeeklyBookedByTeachers: jest.fn().mockResolvedValue(new Map()),
      ...(overrides.timeslotMapper as object),
    },
    occupancyMapper: {
      findByTeacherInRange: jest.fn().mockResolvedValue([]),
      findHoldsByStudentInRange: jest.fn().mockResolvedValue([]),
      findHoldsByClassIdsInRange: jest.fn().mockResolvedValue([]),
      findHoldsByDate: jest.fn().mockResolvedValue([]),
      ...(overrides.occupancyMapper as object),
    },
    slotOverrideMapper: {
      findByTeacherInRange: jest.fn().mockResolvedValue([]),
      findByDateForTeachers: jest.fn().mockResolvedValue([]),
      ...(overrides.slotOverrideMapper as object),
    },
    studentProfileMapper: {
      findById: jest.fn().mockResolvedValue({
        id: 'stu_00000001',
        englishName: 'Mia',
        nickname: 'Mia',
        status: 'ACTIVE',
        trialOwnerMonitorId: null,
        parentAccountId: 'acc_parent01',
      }),
      findByIds: jest.fn().mockResolvedValue(new Map()),
      findNamesByIds: jest.fn().mockResolvedValue(new Map()),
      findIdsByParentAccount: jest.fn().mockResolvedValue([]),
      hasMonitorDynamicAccess: jest.fn().mockResolvedValue(true),
      ...(overrides.studentProfileMapper as object),
    },
    classMapper: {
      findById: jest.fn().mockResolvedValue({
        id: 'cls_00000001',
        name: 'Group A',
        shortName: 'GA',
        monitorProfileId: 'mon_00000001',
        teacherProfileId: 'tch_00000001',
        status: 'ACTIVE',
      }),
      findByIds: jest.fn().mockResolvedValue(new Map()),
      ...(overrides.classMapper as object),
    },
    classStudentMapper: {
      listStudentGroupMemberships: jest.fn().mockResolvedValue([]),
      listActiveClassIdsByStudent: jest.fn().mockResolvedValue([]),
      ...(overrides.classStudentMapper as object),
    },
    monitorProfileMapper: {
      findById: jest.fn().mockResolvedValue(null),
      findAll: jest.fn().mockResolvedValue([]),
      ...(overrides.monitorProfileMapper as object),
    },
    teacherProfileMapper: {
      findById: jest.fn().mockResolvedValue({
        id: 'tch_00000001',
        displayName: 'Alice Teacher',
        monitorProfileId: 'mon_00000001',
        priceTierPoints: 18,
        status: 'ACTIVE',
        resignationDate: null,
        classinQrKey: null,
      }),
      findAllWithDetails: jest.fn().mockResolvedValue([
        {
          id: 'tch_00000001',
          displayName: 'Alice Teacher',
          monitorProfileId: 'mon_00000001',
          priceTierPoints: 18,
          status: 'ACTIVE',
          resignationDate: null,
          classinQrKey: null,
        },
      ]),
      ...(overrides.teacherProfileMapper as object),
    },
    teacherWeeklyTemplateMapper: {
      findByTeacherId: jest.fn().mockResolvedValue({
        teacherId: 'tch_00000001',
        slotsByDay: { '1': ['13:00', '14:00', '15:00'], '2': ['14:00', '14:30'] },
      }),
      findAllByTeacherIds: jest.fn().mockResolvedValue(
        new Map([
          [
            'tch_00000001',
            { '1': ['10:00', '13:00', '14:00', '15:00'], '2': ['14:00', '14:30'] },
          ],
        ])
      ),
      ...(overrides.teacherWeeklyTemplateMapper as object),
    },
    attendanceAnomalyMapper: {
      findByTimeslotIds: jest.fn().mockResolvedValue([]),
      ...(overrides.attendanceAnomalyMapper as object),
    },
    substitutionTicketMapper: {
      findByTimeslotIds: jest.fn().mockResolvedValue([]),
      findActivePendingByTimeslotId: jest.fn().mockResolvedValue(null),
      ...(overrides.substitutionTicketMapper as object),
    },
    learningProgressMapper: {
      listActiveByTarget: jest.fn().mockResolvedValue([]),
      ...(overrides.learningProgressMapper as object),
    },
    coursewareMapper: {
      findByIds: jest.fn().mockResolvedValue(new Map()),
      ...(overrides.coursewareMapper as object),
    },
    coursewareLevelMapper: {
      findByIds: jest.fn().mockResolvedValue(new Map()),
      ...(overrides.coursewareLevelMapper as object),
    },
    courseOrderMapper: {
      findUnscheduledSummaryByStudent: jest.fn().mockResolvedValue([]),
      findUnscheduledCountByClassIds: jest.fn().mockResolvedValue(new Map()),
      hasPaidOneOnOneOrderByParentAccount: jest.fn().mockResolvedValue(false),
      ...(overrides.courseOrderMapper as object),
    },
    teacherScheduleQueryPort: {
      getScheduleContext: jest.fn().mockResolvedValue({
        teacherId: 'tch_00000001',
        displayName: 'Alice Teacher',
        monitorProfileId: 'mon_00000001',
        status: 'ACTIVE',
        resignationDate: null,
        currentPriceTierId: 'tier_18',
        currentPricePoints: 18,
        pendingPriceSchedule: null,
        weeklyTemplate: {
          '1': ['10:00', '13:00', '14:00', '15:00'],
          '2': ['14:00', '14:30'],
        },
      }),
      ...(overrides.teacherScheduleQueryPort as object),
    },
  };
}

describe('TimeSlotClock.isSlotExpired', () => {
  it('evaluates exact boundary at slot start time in UTC+8', () => {
    // 2026-12-07 14:00:00.000 UTC+8 === 2026-12-07T06:00:00.000Z
    const exactStartMs = Date.parse('2026-12-07T06:00:00.000Z');
    expect(TimeSlotClock.isSlotExpired('2026-12-07', '14:00', exactStartMs - 1)).toBe(false);
    expect(TimeSlotClock.isSlotExpired('2026-12-07', '14:00', exactStartMs)).toBe(true);
    expect(TimeSlotClock.isSlotExpired('2026-12-07', '14:00', exactStartMs + 1)).toBe(true);
  });

  it('handles cross-day and cross-month UTC+8 boundaries accurately', () => {
    // 2027-01-01 00:00:00.000 UTC+8 === 2026-12-31T16:00:00.000Z
    const newYearUtc8Ms = Date.parse('2026-12-31T16:00:00.000Z');
    expect(TimeSlotClock.isSlotExpired('2026-12-31', '23:30', newYearUtc8Ms - 1)).toBe(true);
    expect(TimeSlotClock.isSlotExpired('2027-01-01', '00:00', newYearUtc8Ms - 1)).toBe(false);
    expect(TimeSlotClock.isSlotExpired('2027-01-01', '00:00', newYearUtc8Ms)).toBe(true);

    // 2026-12-01 00:30:00.000 UTC+8 === 2026-11-30T16:30:00.000Z
    const crossMonthMs = Date.parse('2026-11-30T16:30:00.000Z');
    expect(TimeSlotClock.isSlotExpired('2026-11-30', '23:30', crossMonthMs)).toBe(true);
    expect(TimeSlotClock.isSlotExpired('2026-12-01', '00:30', crossMonthMs - 1)).toBe(false);
    expect(TimeSlotClock.isSlotExpired('2026-12-01', '00:30', crossMonthMs)).toBe(true);
  });
});

describe('CalendarGridService expired slot mapping', () => {
  // 2026-12-07 14:00:00.000 UTC+8 (Monday)
  const NOW_MS = Date.parse('2026-12-07T06:00:00.000Z');

  it('maps only expired GREEN_OPEN cells to GRAY_EXPIRED in getTeacherWeekGrid and preserves other colors', async () => {
    const deps = buildBaseServiceDeps(NOW_MS, {
      timeslotMapper: {
        findTeacherLessonsInRange: jest.fn().mockResolvedValue([
          {
            id: 'ts_past00001',
            orderId: 'ord_00000001',
            lessonDate: '2026-12-07',
            slotStartAt: '10:00',
            slotEndAt: '10:30',
            lessonStartAt: new Date('2026-12-07T02:00:00.000Z'),
            slotKind: 'ONE_ON_ONE',
            scheduleKind: 'FIXED',
            status: 'SCHEDULED',
            leaveState: 'NONE',
            originalTeacherId: 'tch_00000001',
            currentTeacherId: 'tch_00000001',
            studentProfileId: 'stu_00000001',
            classId: null,
          },
        ]),
      },
      occupancyMapper: {
        findByTeacherInRange: jest.fn().mockResolvedValue([
          {
            lessonDate: '2026-12-07',
            slotStartAt: '11:00',
            occupancyKind: 'RENEWAL_HOLD',
            renewalOrderId: 'ord_hold0001',
            holdStudentProfileId: 'stu_00000001',
            holdClassId: null,
          },
        ]),
      },
      slotOverrideMapper: {
        findByTeacherInRange: jest.fn().mockResolvedValue([
          {
            lessonDate: '2026-12-07',
            slotStartAt: '12:00',
            overrideType: 'LEAVE_UNAVAILABLE',
          },
          {
            lessonDate: '2026-12-07',
            slotStartAt: '16:00',
            overrideType: 'LEAVE_UNAVAILABLE',
          },
        ]),
      },
    });
    const service = new CalendarGridService(deps as never);
    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_00000001', weekIndex: 1 },
      createMockActor('ADMIN')
    );

    expect(grid.serverNowMs).toBe(NOW_MS);
    const mon = grid.days[0].cells;
    expect(mon['10:00']?.color).toBe('ORANGE_FIXED'); // lesson unchanged
    expect(mon['11:00']?.color).toBe('RENEWAL_HOLD'); // hold unchanged
    expect(mon['12:00']?.color).toBe('RED_LEAVE'); // expired RED_LEAVE stays RED_LEAVE
    expect(mon['13:00']?.color).toBe('GRAY_EXPIRED'); // expired GREEN_OPEN -> GRAY_EXPIRED
    expect(mon['13:30']?.color).toBe('GRAY_OFF'); // expired GRAY_OFF stays GRAY_OFF
    expect(mon['14:00']?.color).toBe('GRAY_EXPIRED'); // exact start GREEN_OPEN -> GRAY_EXPIRED
    expect(mon['15:00']?.color).toBe('GREEN_OPEN'); // future open unchanged
    expect(mon['15:30']?.color).toBe('GRAY_OFF'); // future off unchanged
    expect(mon['16:00']?.color).toBe('RED_LEAVE'); // future leave unchanged
  });

  it('keeps COMPLETED lesson color intact and keeps expired RED_LEAVE in bounding box while folding >=2h middle gap', async () => {
    const deps = buildBaseServiceDeps(NOW_MS, {
      timeslotMapper: {
        findTeacherLessonsInRange: jest.fn().mockResolvedValue([
          {
            id: 'ts_done00001',
            orderId: 'ord_00000001',
            lessonDate: '2026-12-07',
            slotStartAt: '13:00',
            slotEndAt: '13:30',
            lessonStartAt: new Date('2026-12-07T05:00:00.000Z'),
            slotKind: 'ONE_ON_ONE',
            scheduleKind: 'FIXED',
            status: 'COMPLETED',
            leaveState: 'NONE',
            originalTeacherId: 'tch_00000001',
            currentTeacherId: 'tch_00000001',
            studentProfileId: 'stu_00000001',
            classId: null,
          },
        ]),
      },
      slotOverrideMapper: {
        findByTeacherInRange: jest.fn().mockResolvedValue([
          {
            lessonDate: '2026-12-07',
            slotStartAt: '09:00',
            overrideType: 'LEAVE_UNAVAILABLE',
          },
          {
            lessonDate: '2026-12-07',
            slotStartAt: '12:00',
            overrideType: 'LEAVE_UNAVAILABLE',
          },
        ]),
      },
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue({
          teacherId: 'tch_00000001',
          displayName: 'Alice Teacher',
          monitorProfileId: 'mon_00000001',
          status: 'ACTIVE',
          resignationDate: null,
          currentPriceTierId: 'tier_18',
          currentPricePoints: 18,
          pendingPriceSchedule: null,
          weeklyTemplate: {
            '1': ['13:00'],
          },
        }),
      },
    });
    const service = new CalendarGridService(deps as never);
    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_00000001', weekIndex: 1 },
      createMockActor('ADMIN')
    );

    const mon = grid.days[0].cells;
    expect(mon['09:00']?.color).toBe('RED_LEAVE');
    expect(mon['12:00']?.color).toBe('RED_LEAVE');
    expect(mon['13:00']?.color).toBe('ORANGE_FIXED'); // COMPLETED lesson keeps original color
    expect(grid.minTimeSlot).toBe('06:00');
    expect(grid.maxTimeSlot).toBe('24:00');
    expect(grid.visibleTimeSlots).toHaveLength(36);
    expect(grid.foldedGaps.some((g) => g.startAt === '09:30' && g.endAt === '12:00')).toBe(true);
  });

  it('keeps expired GRAY_OFF cells as GRAY_OFF in getStudentWeekGrid and returns serverNowMs', async () => {
    const deps = buildBaseServiceDeps(NOW_MS, {
      timeslotMapper: {
        findStudent1v1LessonsInRange: jest.fn().mockResolvedValue([
          {
            id: 'ts_stu000001',
            orderId: 'ord_00000001',
            lessonDate: '2026-12-07',
            slotStartAt: '10:00',
            slotEndAt: '10:30',
            lessonStartAt: new Date('2026-12-07T02:00:00.000Z'),
            slotKind: 'ONE_ON_ONE',
            scheduleKind: 'TEMP',
            status: 'SCHEDULED',
            leaveState: 'NONE',
            originalTeacherId: 'tch_00000001',
            currentTeacherId: 'tch_00000001',
            studentProfileId: 'stu_00000001',
            classId: null,
          },
        ]),
      },
    });
    const service = new CalendarGridService(deps as never);
    const grid = await service.getStudentWeekGrid(
      { studentProfileId: 'stu_00000001', weekIndex: 1 },
      createMockActor('ADMIN')
    );

    expect(grid.serverNowMs).toBe(NOW_MS);
    const mon = grid.days[0].cells;
    expect(mon['10:00']?.color).toBe('YELLOW_TEMP'); // lesson unchanged
    expect(mon['13:00']?.color).toBe('GRAY_OFF'); // expired GRAY_OFF stays GRAY_OFF
    expect(mon['14:00']?.color).toBe('GRAY_OFF'); // exact start GRAY_OFF stays GRAY_OFF
    expect(mon['15:00']?.color).toBe('GRAY_OFF'); // future empty unchanged
  });

  it('maps only expired GREEN_OPEN cells to GRAY_EXPIRED in getGroupClassWeekGrid and preserves GRAY_OFF/holds/lessons', async () => {
    const deps = buildBaseServiceDeps(NOW_MS, {
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue({
          teacherId: 'tch_00000001',
          displayName: 'Alice Teacher',
          monitorProfileId: 'mon_00000001',
          status: 'ACTIVE',
          resignationDate: null,
          currentPriceTierId: 'tier_18',
          currentPricePoints: 18,
          pendingPriceSchedule: null,
          weeklyTemplate: {
            '1': ['13:00', '13:30', '14:00', '14:30', '15:00', '15:30'],
          },
        }),
      },
      occupancyMapper: {
        findHoldsByClassIdsInRange: jest.fn().mockResolvedValue([
          {
            lessonDate: '2026-12-07',
            slotStartAt: '11:00',
            occupancyKind: 'RENEWAL_HOLD',
            renewalOrderId: 'ord_holdgrp1',
            holdStudentProfileId: null,
            holdClassId: 'cls_00000001',
          },
        ]),
      },
    });
    const service = new CalendarGridService(deps as never);
    const grid = await service.getGroupClassWeekGrid(
      { classId: 'cls_00000001', weekIndex: 1 },
      createMockActor('ADMIN')
    );

    expect(grid.serverNowMs).toBe(NOW_MS);
    const mon = grid.days[0].cells;
    expect(mon['11:00']?.color).toBe('RENEWAL_HOLD');
    expect(mon['12:00']?.color).toBe('GRAY_OFF'); // expired GRAY_OFF stays GRAY_OFF
    expect(mon['13:00']?.color).toBe('GRAY_EXPIRED'); // expired 60m open -> GRAY_EXPIRED
    expect(mon['14:00']?.color).toBe('GRAY_EXPIRED'); // exact start -> GRAY_EXPIRED
    expect(mon['15:00']?.color).toBe('GREEN_OPEN'); // future 60m open unchanged
  });

  it('maps only expired GREEN_OPEN cells to GRAY_EXPIRED in getTodayDispatch and preserves GRAY_OFF/GRAY_LOCKED/RED_LEAVE', async () => {
    const deps = buildBaseServiceDeps(NOW_MS, {
      timeslotMapper: {
        findLessonsByDateForDispatch: jest.fn().mockResolvedValue([
          {
            id: 'ts_disp00001',
            orderId: 'ord_00000001',
            lessonDate: '2026-12-07',
            slotStartAt: '10:00',
            slotEndAt: '10:30',
            lessonStartAt: new Date('2026-12-07T02:00:00.000Z'),
            lessonEndAt: new Date('2026-12-07T02:30:00.000Z'),
            slotKind: 'ONE_ON_ONE',
            scheduleKind: 'FIXED',
            status: 'SCHEDULED',
            leaveState: 'NONE',
            originalTeacherId: 'tch_00000001',
            currentTeacherId: 'tch_00000001',
            studentProfileId: 'stu_00000001',
            classId: null,
          },
        ]),
      },
      occupancyMapper: {
        findHoldsByDate: jest.fn().mockResolvedValue([
          {
            teacherId: 'tch_00000001',
            lessonDate: '2026-12-07',
            slotStartAt: '11:00',
            occupancyKind: 'RENEWAL_HOLD',
            renewalOrderId: 'ord_hold0001',
            holdStudentProfileId: 'stu_00000001',
            holdClassId: null,
          },
        ]),
      },
      slotOverrideMapper: {
        findByDateForTeachers: jest.fn().mockResolvedValue([
          {
            teacherId: 'tch_00000001',
            lessonDate: '2026-12-07',
            slotStartAt: '12:00',
            overrideType: 'LEAVE_UNAVAILABLE',
          },
          {
            teacherId: 'tch_00000001',
            lessonDate: '2026-12-07',
            slotStartAt: '12:30',
            overrideType: 'LOCKED_UNAVAILABLE',
          },
          {
            teacherId: 'tch_00000001',
            lessonDate: '2026-12-07',
            slotStartAt: '16:00',
            overrideType: 'LOCKED_UNAVAILABLE',
          },
        ]),
      },
    });
    const service = new CalendarGridService(deps as never);
    const dispatch = await service.getTodayDispatch(
      { dayOffset: 0, viewMode: 'TEACHER', scope: 'ALL' },
      createMockActor('ADMIN')
    );

    expect(dispatch.serverNowMs).toBe(NOW_MS);
    const teacherCells = dispatch.teachers[0].cells;
    expect(teacherCells['10:00']?.color).toBe('ORANGE_FIXED'); // lesson unchanged
    expect(teacherCells['11:00']?.color).toBe('RENEWAL_HOLD'); // hold unchanged
    expect(teacherCells['12:00']?.color).toBe('RED_LEAVE'); // expired RED_LEAVE stays RED_LEAVE
    expect(teacherCells['12:30']?.color).toBe('GRAY_LOCKED'); // expired GRAY_LOCKED stays GRAY_LOCKED
    expect(teacherCells['13:00']?.color).toBe('GRAY_EXPIRED'); // expired GREEN_OPEN -> GRAY_EXPIRED
    expect(teacherCells['13:30']?.color).toBe('GRAY_OFF'); // expired GRAY_OFF stays GRAY_OFF
    expect(teacherCells['14:00']?.color).toBe('GRAY_EXPIRED'); // exact start GREEN_OPEN -> GRAY_EXPIRED
    expect(teacherCells['15:00']?.color).toBe('GREEN_OPEN'); // future open unchanged
    expect(teacherCells['15:30']?.color).toBe('GRAY_OFF'); // future off unchanged
    expect(teacherCells['16:00']?.color).toBe('GRAY_LOCKED'); // future locked unchanged
  });
});

describe('Expired slot write gates (SLOT_EXPIRED)', () => {
  // 2026-12-07 14:00:00 UTC+8 (06:00:00 UTC)
  const NOW_MS = Date.UTC(2026, 11, 7, 6, 0, 0, 0);
  const ALL_ACTIONS: SlotOverrideAction[] = [
    'OPEN',
    'RESTORE_OFF',
    'LOCK',
    'UNLOCK',
    'LEAVE',
    'CANCEL_LEAVE',
  ];

  function createOverrideService() {
    const db = {
      executeTx: jest.fn(async (fn: (client: unknown) => Promise<unknown>) => fn({})),
    };
    const slotOverrideMapper = {
      findOneForUpdate: jest.fn().mockResolvedValue(null),
      upsertOverride: jest.fn().mockResolvedValue({ id: 'ov_00000001' }),
      deleteOverride: jest.fn().mockResolvedValue(1),
    };
    const occupancyMapper = {
      findByTeacherInRange: jest.fn().mockResolvedValue([]),
    };
    const operationRecordMapper = {
      append: jest.fn().mockResolvedValue({ id: 'opr_00000001' }),
    };
    const teacherScheduleQueryPort = {
      getScheduleContext: jest.fn().mockResolvedValue({
        teacherId: 'tch_00000001',
        monitorProfileId: 'mon_00000001',
        status: 'ACTIVE',
        resignationDate: null,
        currentPriceTierId: 'tier_1',
        currentPricePoints: 18,
        pendingPriceSchedule: null,
        weeklyTemplate: { '1': ['13:00', '14:00', '15:00'] },
      }),
    };
    const service = new SlotOverrideService({
      db: db as never,
      slotOverrideMapper: slotOverrideMapper as never,
      occupancyMapper: occupancyMapper as never,
      operationRecordMapper: operationRecordMapper as never,
      teacherScheduleQueryPort,
      now: () => NOW_MS,
    });
    return { service, db, slotOverrideMapper, operationRecordMapper };
  }

  function createSchedulingEngine() {
    const db = {
      executeTx: jest.fn(async (fn: (client: unknown) => Promise<unknown>) => fn({})),
    };
    const scheduleBatchTaskMapper = {
      findByIdempotencyKey: jest.fn().mockResolvedValue(null),
      insert: jest.fn().mockResolvedValue({ id: 'bat_00000001' }),
    };
    const engine = new SchedulingEngineService({
      db: db as never,
      scheduleBatchTaskMapper: scheduleBatchTaskMapper as never,
      studentProfileMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'stu_00000001' }),
        isOwnedByAccount: jest.fn().mockResolvedValue(true),
      } as never,
      slotOverrideMapper: { lockByTeacherSlots: jest.fn().mockResolvedValue([]) } as never,
      classStudentMapper: { listActiveClassIdsByStudent: jest.fn().mockResolvedValue([]) } as never,
      occupancyMapper: {
        findStudentHoldConflicts: jest.fn().mockResolvedValue([]),
        insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
      } as never,
      timeslotMapper: {
        findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([]),
        findStudent1v1Conflicts: jest.fn().mockResolvedValue([]),
        markScheduled: jest.fn(),
        lockUnscheduled1v1ForScheduling: jest
          .fn()
          .mockResolvedValue([{ id: 'ts_00000001', orderId: 'ord_00000001' }]),
        countEffectiveByStudent: jest.fn().mockResolvedValue(1),
      } as never,
      entityStateLogMapper: { append: jest.fn() } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue({
          teacherId: 'tch_00000001',
          monitorProfileId: 'mon_00000001',
          status: 'ACTIVE',
          resignationDate: null,
          currentPriceTierId: 'tier_1',
          currentPricePoints: 18,
          pendingPriceSchedule: null,
          weeklyTemplate: { '1': ['13:00', '14:00', '15:00'] },
        }),
      },
      orderDeductionPort: {
        checkActiveAutoRenewalOrders: jest
          .fn()
          .mockResolvedValue({ hasProofPendingOrder: false, pendingOrderIds: [] }),
        cancelOrderWithClient: jest.fn(),
        createPaidTempOrderAndMintTimeslots: jest.fn(),
      },
      now: () => NOW_MS,
    });
    return { engine, db, scheduleBatchTaskMapper };
  }

  it.each(ALL_ACTIONS)(
    'SlotOverrideService rejects expired same-day and past slots for action %s with zero DB writes',
    async (action) => {
      const { service, db, slotOverrideMapper, operationRecordMapper } = createOverrideService();
      const admin = createMockActor('ADMIN');

      // Exact start time (14:00 === now)
      await expect(
        service.applyAction(
          { teacherId: 'tch_00000001', lessonDate: '2026-12-07', slotStartAt: '14:00', action },
          admin
        )
      ).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'SLOT_EXPIRED',
        details: { lessonDate: '2026-12-07', slotStartAt: '14:00' },
      });

      // Earlier same day (13:30 < now)
      await expect(
        service.applyAction(
          { teacherId: 'tch_00000001', lessonDate: '2026-12-07', slotStartAt: '13:30', action },
          admin
        )
      ).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'SLOT_EXPIRED',
        details: { lessonDate: '2026-12-07', slotStartAt: '13:30' },
      });

      // Past date
      await expect(
        service.applyAction(
          { teacherId: 'tch_00000001', lessonDate: '2026-12-06', slotStartAt: '20:00', action },
          admin
        )
      ).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'SLOT_EXPIRED',
        details: { lessonDate: '2026-12-06', slotStartAt: '20:00' },
      });

      expect(db.executeTx).not.toHaveBeenCalled();
      expect(slotOverrideMapper.upsertOverride).not.toHaveBeenCalled();
      expect(slotOverrideMapper.deleteOverride).not.toHaveBeenCalled();
      expect(operationRecordMapper.append).not.toHaveBeenCalled();
    }
  );

  it('SlotOverrideService still allows future slot on the same day', async () => {
    const { service, slotOverrideMapper } = createOverrideService();
    await service.applyAction(
      { teacherId: 'tch_00000001', lessonDate: '2026-12-07', slotStartAt: '14:30', action: 'OPEN' },
      createMockActor('ADMIN')
    );
    expect(slotOverrideMapper.upsertOverride).toHaveBeenCalledTimes(1);
  });

  it('SchedulingEngineService rejects GROUP_4W and GROUP_MAKEUP batches containing an expired same-day slot before DB write', async () => {
    for (const mode of ['GROUP_4W', 'GROUP_MAKEUP'] as const) {
      const { engine, db } = createSchedulingEngine();
      await expect(
        engine.submitBatch(
          {
            mode,
            teacherId: 'tch_00000001',
            classId: 'cls_00000001',
            slots: [
              { lessonDate: '2026-12-08', slotStartAt: '15:00' },
              { lessonDate: '2026-12-07', slotStartAt: '14:00' },
            ],
          },
          createMockActor('ADMIN')
        )
      ).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'SLOT_EXPIRED',
        details: { lessonDate: '2026-12-07', slotStartAt: '14:00' },
      });
      expect(db.executeTx).not.toHaveBeenCalled();
    }
  });

  it('SchedulingEngineService rejects TEMP_1V1 and quickBookWithTempOrder expired slots with SLOT_EXPIRED and details', async () => {
    const { engine, db } = createSchedulingEngine();
    await expect(
      engine.submitBatch(
        {
          mode: 'TEMP_1V1',
          teacherId: 'tch_00000001',
          studentProfileId: 'stu_00000001',
          slots: [{ lessonDate: '2026-12-07', slotStartAt: '14:00' }],
        },
        createMockActor('MONITOR')
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'SLOT_EXPIRED',
      details: { lessonDate: '2026-12-07', slotStartAt: '14:00' },
    });

    await expect(
      engine.quickBookWithTempOrder(
        {
          studentProfileId: 'stu_00000001',
          teacherId: 'tch_00000001',
          lessonDate: '2026-12-07',
          slotStartAt: '14:00',
          count: 1,
          idempotencyKey: 'idem_exp_qb_01',
        },
        createMockActor('MONITOR')
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'SLOT_EXPIRED',
      details: { lessonDate: '2026-12-07', slotStartAt: '14:00' },
    });
    expect(db.executeTx).not.toHaveBeenCalled();
  });

  it('keeps time-window errors returning OUTSIDE_BOOKING_WINDOW', async () => {
    const { engine } = createSchedulingEngine();

    // Parent booking today (future slot)
    await expect(
      engine.submitBatch(
        {
          mode: 'TEMP_1V1',
          teacherId: 'tch_00000001',
          studentProfileId: 'stu_00000001',
          slots: [{ lessonDate: '2026-12-07', slotStartAt: '15:00' }],
        },
        createMockActor('PARENT')
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'OUTSIDE_BOOKING_WINDOW' });

    // Monitor booking +15 days (outside 0..14 day window)
    await expect(
      engine.submitBatch(
        {
          mode: 'TEMP_1V1',
          teacherId: 'tch_00000001',
          studentProfileId: 'stu_00000001',
          slots: [{ lessonDate: '2026-12-22', slotStartAt: '15:00' }],
        },
        createMockActor('MONITOR')
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'OUTSIDE_BOOKING_WINDOW' });

    // Parent booking +8 days (outside 1..7 day window)
    await expect(
      engine.submitBatch(
        {
          mode: 'TEMP_1V1',
          teacherId: 'tch_00000001',
          studentProfileId: 'stu_00000001',
          slots: [{ lessonDate: '2026-12-15', slotStartAt: '15:00' }],
        },
        createMockActor('PARENT')
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'OUTSIDE_BOOKING_WINDOW' });

    // Fixed 4-week past date
    await expect(
      engine.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_00000001',
          studentProfileId: 'stu_00000001',
          slots: [{ lessonDate: '2026-12-06', slotStartAt: '15:00' }],
        },
        createMockActor('ADMIN')
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'OUTSIDE_BOOKING_WINDOW' });
  });

  it('SchedulingEngineService rejects expired same-day FIXED_4W slots with SLOT_EXPIRED and zero DB writes', async () => {
    const { engine, db } = createSchedulingEngine();
    await expect(
      engine.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_00000001',
          studentProfileId: 'stu_00000001',
          slots: [
            { lessonDate: '2026-12-08', slotStartAt: '15:00' },
            { lessonDate: '2026-12-07', slotStartAt: '14:00' },
          ],
        },
        createMockActor('ADMIN')
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'SLOT_EXPIRED',
      details: { lessonDate: '2026-12-07', slotStartAt: '14:00' },
    });
    expect(db.executeTx).not.toHaveBeenCalled();
  });

  it('SchedulingEngineService allows same-day future FIXED_4W slots to enter the transaction and persist', async () => {
    const { engine, db } = createSchedulingEngine();
    const result = await engine.submitBatch(
      {
        mode: 'FIXED_4W',
        teacherId: 'tch_00000001',
        studentProfileId: 'stu_00000001',
        slots: [{ lessonDate: '2026-12-07', slotStartAt: '15:00' }],
      },
      createMockActor('ADMIN')
    );
    expect(db.executeTx).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      scheduledCount: 1,
      slotIds: ['ts_00000001'],
      idempotent: false,
    });
  });
});
