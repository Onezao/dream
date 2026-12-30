/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import type { PoolClient } from 'pg';
import { StudentProfileMapper, TeacherSlotOccupancyMapper, TimeslotMapper } from '../../src/db/index.js';
import {
  AvailabilityBoardService,
  CalendarGridService,
  ClassScheduleService,
  ScheduleHoldService,
  SchedulingEngineService,
  SlotOverrideService,
  TimeSlotClock,
  type TeacherScheduleContext,
} from '../../src/modules/scheduling/index.js';
import { SubstitutionService } from '../../src/modules/attendance/index.js';
import { EntityDisplayCacheService } from '../../src/modules/shared/EntityDisplayCacheService.js';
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
    expect(grid.days[0].cells['09:30'].color).toBe('GRAY_EXPIRED');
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

  it('sets isLocked: true only for LOCKED_UNAVAILABLE overrides in non-parent week grid views', async () => {
    const fixedNow = () => Date.parse('2026-11-30T01:30:00.000Z');
    const slotOverrideMapper = {
      findByTeacherInRange: jest.fn().mockResolvedValue([
        {
          teacherId: 'tch_1',
          lessonDate: '2026-12-01',
          slotStartAt: '15:00',
          overrideType: 'LOCKED_UNAVAILABLE',
        },
      ]),
    };

    const service = new CalendarGridService({
      timeslotMapper: { findTeacherLessonsInRange: jest.fn().mockResolvedValue([]) } as never,
      occupancyMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      slotOverrideMapper: slotOverrideMapper as never,
      classMapper: { findById: jest.fn().mockResolvedValue(null) } as never,
      monitorProfileMapper: { findById: jest.fn().mockResolvedValue(null) } as never,
      studentProfileMapper: { listByParentAccount: jest.fn().mockResolvedValue([]) } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(
          makeTeacherCtx({
            weeklyTemplate: { '1': [], '2': ['15:00', '15:30'], '3': [], '4': [], '5': [], '6': [], '7': [] },
          })
        ),
      },
      now: fixedNow,
    });

    const params = { teacherId: 'tch_1', cycleOffset: 0, weekIndex: 4, anchorDate: '2026-11-09' };
    const monGrid = await service.getTeacherWeekGrid(params, {
      accountId: 'acc_mon',
      role: 'MONITOR',
      monitorProfileId: 'mon_1',
    });
    expect(monGrid.days[1].cells['15:00'].color).toBe('GRAY_OFF');
    expect(monGrid.days[1].cells['15:00'].isLocked).toBe(true);
    expect(monGrid.days[1].cells['15:00'].isReadOnly).toBeUndefined();
    expect(monGrid.days[1].cells['16:00'].color).toBe('GRAY_OFF');
    expect(monGrid.days[1].cells['16:00'].isLocked).toBeUndefined();

    const teacherGrid = await service.getTeacherWeekGrid(params, {
      accountId: 'acc_tch',
      role: 'TEACHER',
      teacherProfileId: 'tch_1',
    });
    expect(teacherGrid.days[1].cells['15:00'].color).toBe('GRAY_OFF');
    expect(teacherGrid.days[1].cells['15:00'].isLocked).toBe(true);
    expect(teacherGrid.days[1].cells['15:00'].isReadOnly).toBe(true);

    const parentGrid = await service.getTeacherWeekGrid(params, {
      accountId: 'acc_parent',
      role: 'PARENT',
    });
    expect(parentGrid.days[1].cells['15:00'].color).toBe('GRAY_OFF');
    expect(parentGrid.days[1].cells['15:00'].isLocked).toBeUndefined();
    expect(parentGrid.days[1].cells['15:00'].isReadOnly).toBe(true);
  });

  it('returns 06:00-24:00 (36 slots) with morning/evening foldedGaps when entire teacher week is GRAY_OFF', async () => {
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

    expect(grid.minTimeSlot).toBe('06:00');
    expect(grid.maxTimeSlot).toBe('24:00');
    expect(grid.visibleTimeSlots).toHaveLength(36);
    expect(grid.visibleTimeSlots[0]).toBe('06:00');
    expect(grid.visibleTimeSlots[35]).toBe('23:30');
    expect(grid.foldedGaps).toEqual([
      { startAt: '06:00', endAt: '10:00', slotCount: 8 },
      { startAt: '16:00', endAt: '24:00', slotCount: 16 },
    ]);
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

  it('exposes monitor QR and pending ticket only on parent-owned 1v1 PENDING_REASSIGN cells', async () => {
    const timeslotMapper = {
      findTeacherLessonsInRange: jest.fn().mockResolvedValue([
        makeTimeslot({
          id: 'ts_own',
          lessonDate: '2026-12-01',
          slotStartAt: '09:00',
          actualStudentProfileId: 'stu_1',
          leaveState: 'PENDING_REASSIGN',
        }),
        makeTimeslot({
          id: 'ts_other',
          lessonDate: '2026-12-01',
          slotStartAt: '10:00',
          actualStudentProfileId: 'stu_2',
          leaveState: 'PENDING_REASSIGN',
        }),
        makeTimeslot({
          id: 'ts_group',
          slotKind: 'GROUP',
          classId: 'cls_1',
          studentProfileId: null,
          actualStudentProfileId: null,
          lessonDate: '2026-12-01',
          slotStartAt: '18:00',
          slotEndAt: '19:00',
        }),
      ]),
    };
    const occupancyMapper = {
      findByTeacherInRange: jest.fn().mockResolvedValue([]),
    };
    const slotOverrideMapper = {
      findByTeacherInRange: jest.fn().mockResolvedValue([]),
    };
    const studentProfileMapper = {
      listByParentAccount: jest.fn().mockResolvedValue([{ id: 'stu_1' }]),
    };
    const monitorProfileMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'mon_1',
        displayName: 'Monitor One',
        wechatQrKey: 'private/qr/monitor1.webp',
      }),
    };
    const substitutionTicketMapper = {
      findActiveByTimeslotId: jest.fn().mockResolvedValue({
        id: 'sub_pending',
        timeslotId: 'ts_own',
        status: 'PENDING_ASSIGN',
      }),
    };

    const service = new CalendarGridService({
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: occupancyMapper as never,
      slotOverrideMapper: slotOverrideMapper as never,
      studentProfileMapper: studentProfileMapper as never,
      monitorProfileMapper: monitorProfileMapper as never,
      substitutionTicketMapper: substitutionTicketMapper as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(makeTeacherCtx({ monitorProfileId: 'mon_1' })),
      },
      now: fixedNow,
    });

    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_1', cycleOffset: 0, weekIndex: 4, anchorDate: '2026-11-09' },
      { accountId: 'acc_parent', role: 'PARENT' }
    );

    const owned = grid.days[1].cells['09:00'];
    expect(owned.timeslotId).toBe('ts_own');
    expect(owned.isReadOnly).toBe(false);
    expect(owned.monitorProfileId).toBe('mon_1');
    expect(owned.monitorWechatQrKey).toBe('private/qr/monitor1.webp');
    expect(owned.ticketId).toBe('sub_pending');

    const other = grid.days[1].cells['10:00'];
    expect(other.color).toBe('GRAY_OFF');
    expect(other.monitorProfileId).toBeUndefined();
    expect(other.monitorWechatQrKey).toBeUndefined();
    expect(other.ticketId).toBeUndefined();

    const groupCell = grid.days[1].cells['18:00'];
    expect(groupCell.color).toBe('GRAY_OFF');
    expect(groupCell.monitorProfileId).toBeUndefined();
    expect(groupCell.ticketId).toBeUndefined();
  });

  it('attaches monitor QR and PENDING_ASSIGN tickets to parent student-week cells only', async () => {
    const studentProfileMapper = {
      isOwnedByAccount: jest.fn().mockResolvedValue(true),
    };
    const classStudentMapper = {
      listActiveClassIdsByStudent: jest.fn().mockResolvedValue(['cls_1']),
    };
    const timeslotMapper = {
      findStudent1v1LessonsInRange: jest.fn().mockResolvedValue([
        makeTimeslot({
          id: 'ts_pending',
          lessonDate: '2026-12-01',
          slotStartAt: '09:00',
          currentTeacherId: 'tch_1',
          actualStudentProfileId: 'stu_1',
          leaveState: 'PENDING_REASSIGN',
        }),
        makeTimeslot({
          id: 'ts_assigned_ticket',
          lessonDate: '2026-12-01',
          slotStartAt: '10:00',
          currentTeacherId: 'tch_1',
          actualStudentProfileId: 'stu_1',
          leaveState: 'PENDING_REASSIGN',
        }),
      ]),
      findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([
        makeTimeslot({
          id: 'ts_group',
          slotKind: 'GROUP',
          classId: 'cls_1',
          studentProfileId: null,
          actualStudentProfileId: null,
          lessonDate: '2026-12-05',
          slotStartAt: '18:00',
          slotEndAt: '19:00',
        }),
      ]),
    };
    const occupancyMapper = {
      findHoldsByStudentInRange: jest.fn().mockResolvedValue([]),
    };
    const teacherProfileMapper = {
      findById: jest.fn(async (id: string) =>
        id === 'tch_1' ? { id: 'tch_1', monitorProfileId: 'mon_1' } : null
      ),
    };
    const monitorProfileMapper = {
      findById: jest.fn(async (id: string) => {
        if (id === 'mon_1') {
          return { id: 'mon_1', displayName: 'Monitor One', wechatQrKey: 'private/qr/m1.webp' };
        }
        if (id === 'mon_class') {
          return { id: 'mon_class', displayName: 'Class Monitor', wechatQrKey: 'private/qr/class.webp' };
        }
        return null;
      }),
    };
    const classMapper = {
      findById: jest.fn().mockResolvedValue({ id: 'cls_1', monitorProfileId: 'mon_class' }),
    };
    const substitutionTicketMapper = {
      findActiveByTimeslotId: jest.fn(async (timeslotId: string) => {
        if (timeslotId === 'ts_pending') {
          return { id: 'sub_pending', timeslotId, status: 'PENDING_ASSIGN' };
        }
        if (timeslotId === 'ts_assigned_ticket') {
          return { id: 'sub_assigned', timeslotId, status: 'ASSIGNED' };
        }
        return null;
      }),
    };

    const service = new CalendarGridService({
      studentProfileMapper: studentProfileMapper as never,
      classStudentMapper: classStudentMapper as never,
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: occupancyMapper as never,
      teacherProfileMapper: teacherProfileMapper as never,
      monitorProfileMapper: monitorProfileMapper as never,
      classMapper: classMapper as never,
      substitutionTicketMapper: substitutionTicketMapper as never,
      now: fixedNow,
    });

    const params = {
      studentProfileId: 'stu_1',
      cycleOffset: 0,
      weekIndex: 4,
      anchorDate: '2026-11-09',
    };
    const parentGrid = await service.getStudentWeekGrid(params, {
      accountId: 'acc_parent',
      role: 'PARENT',
    });

    const pendingCell = parentGrid.days[1].cells['09:00'];
    expect(pendingCell.monitorProfileId).toBe('mon_1');
    expect(pendingCell.monitorWechatQrKey).toBe('private/qr/m1.webp');
    expect(pendingCell.ticketId).toBe('sub_pending');

    const assignedCell = parentGrid.days[1].cells['10:00'];
    expect(assignedCell.monitorProfileId).toBe('mon_1');
    expect(assignedCell.ticketId).toBeUndefined();

    const groupCell = parentGrid.days[5].cells['18:00'];
    expect(groupCell.color).toBe('TEAL_GROUP');
    expect(groupCell.monitorProfileId).toBe('mon_class');
    expect(groupCell.monitorWechatQrKey).toBe('private/qr/class.webp');
    expect(groupCell.ticketId).toBeUndefined();

    const adminGrid = await service.getStudentWeekGrid(params, {
      accountId: 'acc_admin',
      role: 'ADMIN',
    });
    expect(adminGrid.days[1].cells['09:00'].monitorProfileId).toBeUndefined();
    expect(adminGrid.days[1].cells['09:00'].monitorWechatQrKey).toBeUndefined();
    expect(adminGrid.days[1].cells['09:00'].ticketId).toBeUndefined();
    expect(adminGrid.days[5].cells['18:00'].monitorProfileId).toBeUndefined();
    expect(adminGrid.days[5].cells['18:00'].monitorWechatQrKey).toBeUndefined();
  });

  it('gates parent calendar teacherClassinQrKey on PAID ONE_ON_ONE orders while keeping staff keys', async () => {
    const studentProfileMapper = {
      isOwnedByAccount: jest.fn().mockResolvedValue(true),
      findByIds: jest.fn().mockResolvedValue(new Map()),
      listByParentAccount: jest.fn().mockResolvedValue([{ id: 'stu_1' }]),
    };
    const classStudentMapper = {
      listActiveClassIdsByStudent: jest.fn().mockResolvedValue(['cls_1']),
    };
    const oneOnOneLesson = makeTimeslot({
      id: 'ts_parent_1v1',
      lessonDate: '2026-12-01',
      slotStartAt: '09:00',
      slotKind: 'ONE_ON_ONE',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      studentProfileId: 'stu_1',
      actualStudentProfileId: 'stu_1',
    });
    const groupLesson = makeTimeslot({
      id: 'ts_parent_group',
      lessonDate: '2026-12-05',
      slotStartAt: '18:00',
      slotEndAt: '19:00',
      slotKind: 'GROUP',
      classId: 'cls_1',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      studentProfileId: null,
      actualStudentProfileId: null,
    });
    const timeslotMapper = {
      findTeacherLessonsInRange: jest.fn().mockResolvedValue([oneOnOneLesson]),
      findStudent1v1LessonsInRange: jest.fn().mockResolvedValue([oneOnOneLesson]),
      findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([groupLesson]),
    };
    const occupancyMapper = {
      findByTeacherInRange: jest.fn().mockResolvedValue([]),
      findHoldsByStudentInRange: jest.fn().mockResolvedValue([]),
    };
    const slotOverrideMapper = {
      findByTeacherInRange: jest.fn().mockResolvedValue([]),
    };
    const classMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'cls_1',
        shortName: 'G1',
        monitorProfileId: 'mon_1',
      }),
    };
    const monitorProfileMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'mon_1',
        displayName: 'Monitor One',
        wechatQrKey: null,
      }),
    };
    const teacherProfileMapper = {
      findAllWithDetails: jest.fn().mockResolvedValue([
        {
          id: 'tch_1',
          displayName: 'Teacher One',
          monitorProfileId: 'mon_1',
          classinQrKey: 'qr_teacher_1',
        },
      ]),
    };
    const courseOrderMapper = {
      hasPaidOneOnOneOrderByParentAccount: jest
        .fn()
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false),
    };

    const service = new CalendarGridService({
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: occupancyMapper as never,
      slotOverrideMapper: slotOverrideMapper as never,
      classMapper: classMapper as never,
      monitorProfileMapper: monitorProfileMapper as never,
      teacherProfileMapper: teacherProfileMapper as never,
      studentProfileMapper: studentProfileMapper as never,
      classStudentMapper: classStudentMapper as never,
      courseOrderMapper: courseOrderMapper as never,
      now: fixedNow,
    });

    const teacherWeekParams = {
      teacherId: 'tch_1',
      cycleOffset: 0,
      weekIndex: 4,
      anchorDate: '2026-11-09',
    };
    const studentWeekParams = {
      studentProfileId: 'stu_1',
      cycleOffset: 0,
      weekIndex: 4,
      anchorDate: '2026-11-09',
    };
    const parentActor = { accountId: 'acc_parent', role: 'PARENT' as const };

    const unpaidTeacherGrid = await service.getTeacherWeekGrid(teacherWeekParams, parentActor);
    expect(unpaidTeacherGrid.days[1].cells['09:00'].teacherClassinQrKey).toBeNull();

    const paidTeacherGrid = await service.getTeacherWeekGrid(teacherWeekParams, parentActor);
    expect(paidTeacherGrid.days[1].cells['09:00'].teacherClassinQrKey).toBe('qr_teacher_1');

    const groupOnlyStudentGrid = await service.getStudentWeekGrid(
      studentWeekParams,
      parentActor
    );
    expect(groupOnlyStudentGrid.days[1].cells['09:00'].teacherClassinQrKey).toBeNull();
    expect(groupOnlyStudentGrid.days[5].cells['18:00'].teacherClassinQrKey).toBeNull();

    const adminStudentGrid = await service.getStudentWeekGrid(studentWeekParams, {
      accountId: 'acc_admin',
      role: 'ADMIN',
    });
    expect(adminStudentGrid.days[1].cells['09:00'].teacherClassinQrKey).toBe('qr_teacher_1');

    expect(courseOrderMapper.hasPaidOneOnOneOrderByParentAccount).toHaveBeenCalledTimes(3);
    expect(courseOrderMapper.hasPaidOneOnOneOrderByParentAccount).toHaveBeenNthCalledWith(
      1,
      'acc_parent'
    );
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
      teacherProfileMapper: {
        findById: jest.fn().mockResolvedValue({ id: 'tch_1', monitorProfileId: 'mon_1' }),
      } as never,
      monitorProfileMapper: {
        findById: jest.fn().mockResolvedValue({ id: 'mon_1', wechatQrKey: null }),
      } as never,
      classMapper: {
        findById: jest.fn().mockResolvedValue({ id: 'cls_1', monitorProfileId: 'mon_1' }),
      } as never,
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
    expect(grid.unscheduledSummary).toEqual([]);
  });

  it('aggregates, sorts, filters, and strips holder/total fields for student unscheduledSummary', async () => {
    const studentProfileMapper = {
      isOwnedByAccount: jest.fn().mockResolvedValue(true),
    };
    const classStudentMapper = {
      listActiveClassIdsByStudent: jest.fn().mockResolvedValue([]),
    };
    const timeslotMapper = {
      findStudent1v1LessonsInRange: jest.fn().mockResolvedValue([]),
      findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([]),
      listUnscheduledSummaryByStudent: jest.fn().mockResolvedValue([
        {
          priceTierPoints: 120,
          extraPrepFeePoints: 10 as const,
          holderAccountId: 'acc_mon_2',
          lessonCount: 1,
          totalPoints: 130,
        },
        {
          priceTierPoints: 80,
          extraPrepFeePoints: 0 as const,
          holderAccountId: 'acc_mon_1',
          lessonCount: 3,
          totalPoints: 240,
        },
        {
          priceTierPoints: 80,
          extraPrepFeePoints: 0 as const,
          holderAccountId: 'acc_mon_2',
          lessonCount: 2,
          totalPoints: 160,
        },
        {
          priceTierPoints: 80,
          extraPrepFeePoints: 10 as const,
          holderAccountId: 'acc_mon_1',
          lessonCount: 4,
          totalPoints: 360,
        },
        {
          priceTierPoints: null,
          extraPrepFeePoints: 0 as const,
          holderAccountId: 'acc_platform',
          lessonCount: 2,
          totalPoints: 0,
        },
        {
          priceTierPoints: 100,
          extraPrepFeePoints: 0 as const,
          holderAccountId: 'acc_mon_1',
          lessonCount: 0,
          totalPoints: 0,
        },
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

    expect(timeslotMapper.listUnscheduledSummaryByStudent).toHaveBeenCalledWith('stu_1');
    expect(grid.unscheduledSummary).toEqual([
      { priceTierPoints: 80, extraPrepFeePoints: 0, count: 5 },
      { priceTierPoints: 80, extraPrepFeePoints: 10, count: 4 },
      { priceTierPoints: 120, extraPrepFeePoints: 10, count: 1 },
    ]);
    for (const item of grid.unscheduledSummary ?? []) {
      expect(Object.keys(item).sort()).toEqual(['count', 'extraPrepFeePoints', 'priceTierPoints']);
      expect('holderAccountId' in item).toBe(false);
      expect('orderId' in item).toBe(false);
      expect('totalPoints' in item).toBe(false);
    }
  });

  it('returns empty unscheduledSummary array when student has no unscheduled 1v1 lessons and omits it on teacher/group grids', async () => {
    const studentProfileMapper = {
      isOwnedByAccount: jest.fn().mockResolvedValue(true),
      findById: jest
        .fn()
        .mockResolvedValue({ id: 'stu_empty', status: 'ACTIVE', trialOwnerMonitorId: null }),
      hasMonitorDynamicAccess: jest.fn().mockResolvedValue(true),
    };
    const classStudentMapper = {
      listActiveClassIdsByStudent: jest.fn().mockResolvedValue([]),
    };
    const listUnscheduledSummaryByStudent = jest.fn().mockResolvedValue([]);
    const timeslotMapper = {
      findStudent1v1LessonsInRange: jest.fn().mockResolvedValue([]),
      findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([]),
      findTeacherLessonsInRange: jest.fn().mockResolvedValue([]),
      listUnscheduledSummaryByStudent,
    };
    const occupancyMapper = {
      findHoldsByStudentInRange: jest.fn().mockResolvedValue([]),
      findByTeacherInRange: jest.fn().mockResolvedValue([]),
      findHoldsByClassIdsInRange: jest.fn().mockResolvedValue([]),
    };
    const slotOverrideMapper = {
      findByTeacherInRange: jest.fn().mockResolvedValue([]),
    };
    const classMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'cls_1',
        shortName: 'G-A',
        monitorProfileId: 'mon_1',
      }),
    };

    const service = new CalendarGridService({
      studentProfileMapper: studentProfileMapper as never,
      monitorProfileMapper: {
        findById: jest
          .fn()
          .mockResolvedValue({ id: 'mon_1', accountId: 'acc_mon', status: 'ACTIVE' }),
      } as never,
      classStudentMapper: classStudentMapper as never,
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: occupancyMapper as never,
      slotOverrideMapper: slotOverrideMapper as never,
      classMapper: classMapper as never,
      now: fixedNow,
    });

    const studentGrid = await service.getStudentWeekGrid(
      { studentProfileId: 'stu_empty', cycleOffset: 0, weekIndex: 4, anchorDate: '2026-11-09' },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(studentGrid.unscheduledSummary).toEqual([]);
    expect(listUnscheduledSummaryByStudent).toHaveBeenCalledTimes(1);

    const teacherGrid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_1', cycleOffset: 0, weekIndex: 4, anchorDate: '2026-11-09' },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect('unscheduledSummary' in teacherGrid).toBe(false);
    expect(teacherGrid.unscheduledSummary).toBeUndefined();

    const groupGrid = await service.getGroupClassWeekGrid(
      { classId: 'cls_1', cycleOffset: 0, weekIndex: 4, anchorDate: '2026-11-09' },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect('unscheduledSummary' in groupGrid).toBe(false);
    expect(groupGrid.unscheduledSummary).toBeUndefined();
    expect(listUnscheduledSummaryByStudent).toHaveBeenCalledTimes(1);
  });

  describe('getStudentWeekGrid monitor ownership guard', () => {
    const buildService = (
      options: {
        profile?: { id: string; status: string; trialOwnerMonitorId: string | null } | null;
        monitorStatus?: string | null;
        hasDynamicAccess?: boolean;
        ownedByParent?: boolean;
      } = {}
    ) => {
      const studentProfileMapper = {
        findById: jest
          .fn()
          .mockResolvedValue(
            options.profile === undefined
              ? { id: 'stu_1', status: 'ACTIVE', trialOwnerMonitorId: null }
              : options.profile
          ),
        hasMonitorDynamicAccess: jest.fn().mockResolvedValue(options.hasDynamicAccess ?? false),
        isOwnedByAccount: jest.fn().mockResolvedValue(options.ownedByParent ?? false),
      };
      const monitorProfileMapper = {
        findById: jest
          .fn()
          .mockResolvedValue(
            options.monitorStatus === null
              ? null
              : { id: 'mon_1', accountId: 'acc_mon', status: options.monitorStatus ?? 'ACTIVE' }
          ),
      };
      const service = new CalendarGridService({
        studentProfileMapper: studentProfileMapper as never,
        monitorProfileMapper: monitorProfileMapper as never,
        classStudentMapper: {
          listActiveClassIdsByStudent: jest.fn().mockResolvedValue([]),
        } as never,
        timeslotMapper: {
          findStudent1v1LessonsInRange: jest.fn().mockResolvedValue([]),
          findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([]),
        } as never,
        occupancyMapper: {
          findHoldsByStudentInRange: jest.fn().mockResolvedValue([]),
        } as never,
        now: fixedNow,
      });
      return { service, studentProfileMapper, monitorProfileMapper };
    };

    const monitorActor = { accountId: 'acc_mon', role: 'MONITOR' as const, monitorProfileId: 'mon_1' };
    const weekParams = {
      studentProfileId: 'stu_1',
      cycleOffset: 0,
      weekIndex: 4,
      anchorDate: '2026-11-09',
    };

    it('rejects a MONITOR with no dynamic access to an unrelated ACTIVE student (403 PROFILE_ACCESS_DENIED)', async () => {
      const { service } = buildService({ hasDynamicAccess: false });

      await expect(service.getStudentWeekGrid(weekParams, monitorActor)).rejects.toMatchObject({
        statusCode: 403,
        errorCode: 'PROFILE_ACCESS_DENIED',
      });
    });

    it('rejects a MONITOR reading another monitor\'s UNBOUND trial student (403 PROFILE_ACCESS_DENIED)', async () => {
      const { service } = buildService({
        profile: { id: 'stu_1', status: 'UNBOUND', trialOwnerMonitorId: 'mon_other' },
      });

      await expect(service.getStudentWeekGrid(weekParams, monitorActor)).rejects.toMatchObject({
        statusCode: 403,
        errorCode: 'PROFILE_ACCESS_DENIED',
      });
    });

    it('allows a MONITOR reading their own UNBOUND trial student (200)', async () => {
      const { service } = buildService({
        profile: { id: 'stu_1', status: 'UNBOUND', trialOwnerMonitorId: 'mon_1' },
      });

      const grid = await service.getStudentWeekGrid(weekParams, monitorActor);
      expect(grid.days).toHaveLength(7);
    });

    it('allows a MONITOR reading an ACTIVE student granted via dynamic association (including own child) (200)', async () => {
      const { service, studentProfileMapper } = buildService({ hasDynamicAccess: true });

      const grid = await service.getStudentWeekGrid(weekParams, monitorActor);
      expect(grid.days).toHaveLength(7);
      expect(studentProfileMapper.hasMonitorDynamicAccess).toHaveBeenCalledWith(
        'mon_1',
        'acc_mon',
        'stu_1'
      );
    });

    it('rejects a RESIGNED MONITOR even when dynamic access would otherwise resolve (403 PROFILE_ACCESS_DENIED)', async () => {
      const { service, studentProfileMapper } = buildService({
        monitorStatus: 'RESIGNED',
        hasDynamicAccess: true,
      });

      await expect(service.getStudentWeekGrid(weekParams, monitorActor)).rejects.toMatchObject({
        statusCode: 403,
        errorCode: 'PROFILE_ACCESS_DENIED',
      });
      expect(studentProfileMapper.hasMonitorDynamicAccess).not.toHaveBeenCalled();
    });

    it('rejects every monitor when the MONITOR profile record no longer exists (403 PROFILE_ACCESS_DENIED)', async () => {
      const { service } = buildService({ monitorStatus: null, hasDynamicAccess: true });

      await expect(service.getStudentWeekGrid(weekParams, monitorActor)).rejects.toMatchObject({
        statusCode: 403,
        errorCode: 'PROFILE_ACCESS_DENIED',
      });
    });

    it('allows ADMIN global access without consulting monitor or student ownership mappers (200)', async () => {
      const { service, studentProfileMapper, monitorProfileMapper } = buildService();

      const grid = await service.getStudentWeekGrid(weekParams, {
        accountId: 'acc_adm',
        role: 'ADMIN',
      });
      expect(grid.days).toHaveLength(7);
      expect(studentProfileMapper.findById).not.toHaveBeenCalled();
      expect(monitorProfileMapper.findById).not.toHaveBeenCalled();
    });

    it('rejects a PARENT whose account does not own the student (403)', async () => {
      const { service } = buildService({ ownedByParent: false });

      await expect(
        service.getStudentWeekGrid(weekParams, { accountId: 'acc_parent', role: 'PARENT' })
      ).rejects.toMatchObject({ statusCode: 403 });
    });

    it('returns 404 PROFILE_NOT_FOUND for a missing or soft-deleted student profile', async () => {
      const { service } = buildService({ profile: null });

      await expect(service.getStudentWeekGrid(weekParams, monitorActor)).rejects.toMatchObject({
        statusCode: 404,
        errorCode: 'PROFILE_NOT_FOUND',
      });
    });
  });

  it('marks dayOffset=-1 as read-only history and applies yesterday anomaly rules (attendanceMark or <3h only, ignoring >3h PENDING_REASSIGN)', async () => {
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
          id: 'ts_pending_old',
          lessonDate: '2026-11-30',
          slotStartAt: '09:00',
          lessonStartAt: new Date('2026-11-30T01:00:00.000Z'), // > 3h ago
          lessonEndAt: new Date('2026-11-30T01:30:00.000Z'),
          status: 'COMPLETED',
          leaveState: 'PENDING_REASSIGN',
        }),
        makeTimeslot({
          id: 'ts_att',
          lessonDate: '2026-11-30',
          slotStartAt: '08:00',
          lessonStartAt: new Date('2026-11-30T00:00:00.000Z'),
          lessonEndAt: new Date('2026-11-30T00:30:00.000Z'), // past
          status: 'COMPLETED',
          leaveState: 'NONE',
        }),
      ]),
      countWeeklyBookedByTeachers: jest.fn().mockResolvedValue(new Map()),
    };

    const service = new CalendarGridService({
      timeslotMapper: timeslotMapper as never,
      teacherProfileMapper: { findAllWithDetails: jest.fn().mockResolvedValue([]) } as never,
      occupancyMapper: { findHoldsByDate: jest.fn().mockResolvedValue([]) } as never,
      teacherWeeklyTemplateMapper: {
        findAllByTeacherIds: jest.fn().mockResolvedValue(new Map()),
      } as never,
      slotOverrideMapper: { findByDateForTeachers: jest.fn().mockResolvedValue([]) } as never,
      studentProfileMapper: {
        findMinimalByIds: jest.fn().mockResolvedValue(new Map([['stu_1', { id: 'stu_1', nickname: 'Leo01' }]])),
      } as never,
      classMapper: { findByIds: jest.fn().mockResolvedValue(new Map()) } as never,
      monitorProfileMapper: { findByIds: jest.fn().mockResolvedValue(new Map()) } as never,
      attendanceAnomalyMapper: {
        findActiveByTimeslotIds: jest.fn().mockResolvedValue([
          {
            id: 'ano_att',
            timeslotId: 'ts_att',
            anomalyType: 'STUDENT_ABSENT',
            timeWindowBucket: 'OVER_24H',
            status: 'ACTIVE',
          },
        ]),
      } as never,
      substitutionTicketMapper: {
        findLatestByTimeslotIds: jest.fn().mockResolvedValue(new Map()),
      } as never,
      now: fixedNow,
    });

    const dispatch = await service.getTodayDispatch(
      { dayOffset: -1, viewMode: 'TEACHER' },
      { accountId: 'acc_admin', role: 'ADMIN' }
    );

    expect(dispatch.isReadOnlyHistory).toBe(true);
    expect(dispatch.lessonDate).toBe('2026-11-30');
    expect(dispatch.serverNowHm).toBe('10:00');
    expect(dispatch.serverNowUtc8).toBe('2026-12-01T10:00:00+08:00');
    expect(dispatch.anomalies).toHaveLength(2);
    expect(dispatch.anomalies[0].anomalyType).toBe('EMERGENCY_RESCUE');
    expect(dispatch.anomalies[0].isCrossGroupRescue).toBe(false);
    expect(dispatch.anomalies[1].anomalyType).toBe('ATTENDANCE_ANOMALY');
    expect(dispatch.anomalies[1].attendanceMark).toBe('STUDENT_ABSENT');
    expect(dispatch.anomalies[1].canAnomalyRefund).toBe(true);
    const oldPending = dispatch.items.find((i) => i.timeslotId === 'ts_pending_old');
    expect(oldPending?.anomalyType).toBeNull();
  });

  it('builds O(1) multi-column today dispatch grid with scope, cross-group masking/rescue, all cell priorities, and zero PII', async () => {
    const timeslotMapper = {
      findLessonsByDateForDispatch: jest.fn().mockResolvedValue([
        makeTimeslot({
          id: 'ts_1v1_own',
          lessonDate: '2026-12-01',
          slotStartAt: '09:00',
          slotEndAt: '09:30',
          lessonStartAt: new Date('2026-12-01T01:00:00.000Z'), // 09:00 UTC+8 (past vs 10:00)
          lessonEndAt: new Date('2026-12-01T01:30:00.000Z'),
          status: 'COMPLETED',
          scheduleKind: 'FIXED',
          originalTeacherId: 'tch_own',
          currentTeacherId: 'tch_own',
          actualStudentProfileId: 'stu_own',
          holderAccountId: 'acc_other_mon',
        }),
        makeTimeslot({
          id: 'ts_subbed',
          lessonDate: '2026-12-01',
          slotStartAt: '10:30',
          slotEndAt: '11:00',
          lessonStartAt: new Date('2026-12-01T02:30:00.000Z'), // 10:30 UTC+8 (<3h)
          lessonEndAt: new Date('2026-12-01T03:00:00.000Z'),
          status: 'SCHEDULED',
          scheduleKind: 'TEMP',
          originalTeacherId: 'tch_own',
          currentTeacherId: 'tch_other',
          actualStudentProfileId: 'stu_own',
        }),
        makeTimeslot({
          id: 'ts_grp_masked',
          slotKind: 'GROUP',
          classId: 'cls_other',
          studentProfileId: null,
          actualStudentProfileId: null,
          lessonDate: '2026-12-01',
          slotStartAt: '18:00',
          slotEndAt: '19:00',
          lessonStartAt: new Date('2026-12-01T10:00:00.000Z'), // 18:00 UTC+8 (>=3h)
          lessonEndAt: new Date('2026-12-01T11:00:00.000Z'),
          status: 'SCHEDULED',
          originalTeacherId: 'tch_other',
          currentTeacherId: 'tch_other',
        }),
        makeTimeslot({
          id: 'ts_grp_rescue',
          slotKind: 'GROUP',
          classId: 'cls_other_rescue',
          studentProfileId: null,
          actualStudentProfileId: null,
          lessonDate: '2026-12-01',
          slotStartAt: '11:00',
          slotEndAt: '12:00',
          lessonStartAt: new Date('2026-12-01T03:00:00.000Z'), // 11:00 UTC+8 (<3h)
          lessonEndAt: new Date('2026-12-01T04:00:00.000Z'),
          status: 'SCHEDULED',
          leaveState: 'PENDING_REASSIGN',
          originalTeacherId: 'tch_other',
          currentTeacherId: 'tch_other',
        }),
      ]),
      countWeeklyBookedByTeachers: jest.fn().mockResolvedValue(
        new Map([
          ['tch_own', 5],
          ['tch_other', 3],
        ])
      ),
    };

    const service = new CalendarGridService({
      timeslotMapper: timeslotMapper as never,
      teacherProfileMapper: {
        findAllWithDetails: jest.fn().mockResolvedValue([
          {
            id: 'tch_own',
            displayName: 'Alice Smith',
            monitorProfileId: 'mon_1',
            monitorDisplayName: 'Monitor One',
            priceTierPoints: 18,
            status: 'ACTIVE',
            resignationDate: null,
          },
          {
            id: 'tch_other',
            displayName: 'Bob Jones',
            monitorProfileId: 'mon_2',
            monitorDisplayName: 'Monitor Two',
            priceTierPoints: 21,
            status: 'ACTIVE',
            resignationDate: null,
          },
        ]),
      } as never,
      occupancyMapper: {
        findHoldsByDate: jest.fn().mockResolvedValue([
          {
            id: 'occ_hold',
            teacherId: 'tch_own',
            lessonDate: '2026-12-01',
            slotStartAt: '14:00',
            slotEndAt: '14:30',
            occupancyKind: 'RENEWAL_HOLD',
            renewalOrderId: 'ord_ren',
            holdStudentProfileId: 'stu_own',
            holdClassId: null,
          },
        ]),
      } as never,
      teacherWeeklyTemplateMapper: {
        findAllByTeacherIds: jest.fn().mockResolvedValue(
          new Map([
            ['tch_own', { '1': [], '2': ['09:00', '09:30', '15:00'], '3': [], '4': [], '5': [], '6': [], '7': [] }],
            ['tch_other', { '1': [], '2': ['10:00'], '3': [], '4': [], '5': [], '6': [], '7': [] }],
          ])
        ),
      } as never,
      slotOverrideMapper: {
        findByDateForTeachers: jest.fn().mockResolvedValue([
          {
            teacherId: 'tch_own',
            lessonDate: '2026-12-01',
            slotStartAt: '15:00',
            overrideType: 'LEAVE_UNAVAILABLE',
          },
          {
            teacherId: 'tch_own',
            lessonDate: '2026-12-01',
            slotStartAt: '16:00',
            overrideType: 'LOCKED_UNAVAILABLE',
          },
        ]),
      } as never,
      studentProfileMapper: {
        findMinimalByIds: jest.fn().mockResolvedValue(
          new Map([['stu_own', { id: 'stu_own', nickname: 'AliceL12' }]])
        ),
      } as never,
      classMapper: {
        findByIds: jest.fn().mockResolvedValue(
          new Map([
            [
              'cls_other',
              {
                id: 'cls_other',
                shortName: 'GA1',
                name: 'Secret Other Class',
                monitorProfileId: 'mon_2',
              },
            ],
            [
              'cls_other_rescue',
              {
                id: 'cls_other_rescue',
                shortName: 'GB2',
                name: 'Rescue Class',
                monitorProfileId: 'mon_2',
              },
            ],
          ])
        ),
      } as never,
      monitorProfileMapper: {
        findByIds: jest.fn().mockResolvedValue(new Map()),
      } as never,
      attendanceAnomalyMapper: {
        findActiveByTimeslotIds: jest.fn().mockResolvedValue([
          {
            id: 'ano_1',
            timeslotId: 'ts_1v1_own',
            anomalyType: 'TEACHER_LATE',
            timeWindowBucket: 'UNDER_3H',
            status: 'ACTIVE',
          },
        ]),
      } as never,
      substitutionTicketMapper: {
        findLatestByTimeslotIds: jest.fn().mockResolvedValue(
          new Map([
            [
              'ts_subbed',
              {
                id: 'tkt_sub',
                timeslotId: 'ts_subbed',
                status: 'ASSIGNED',
                isUnder3h: true,
              },
            ],
          ])
        ),
      } as never,
      now: fixedNow,
    });

    const managed = await service.getTodayDispatch(
      { dayOffset: 0, viewMode: 'TEACHER', scope: 'MANAGED' },
      { accountId: 'acc_mon_1', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(managed.scope).toBe('MANAGED');
    expect(managed.teachers.map((t) => t.teacherId)).toEqual(['tch_own']);
    expect(managed.groupClasses).toEqual([]); // cross-group classes excluded from groupClasses[]
    expect(managed.students.map((s) => s.nickname)).toEqual(['AliceL12']);

    const tchOwn = managed.teachers[0];
    expect(tchOwn.shortName).toBe('Alice');
    expect(tchOwn.weeklyBookedCount).toBe(5);
    expect(tchOwn.abnormalCount).toBe(2); // ts_1v1_own + ts_subbed (<3h)
    expect(tchOwn.earliestAbnormalSlot).toBe('09:00');
    expect(tchOwn.cells['09:00'].color).toBe('ORANGE_FIXED');
    expect(tchOwn.cells['09:00'].attendanceMark).toBe('TEACHER_LATE');
    expect(tchOwn.cells['09:00'].canAnomalyRefund).toBe(true);
    expect(tchOwn.cells['09:30'].color).toBe('GRAY_EXPIRED');
    expect(tchOwn.cells['10:30'].color).toBe('BLUE_SUBBED');
    expect(tchOwn.cells['10:30'].ticketId).toBe('tkt_sub');
    expect(tchOwn.cells['14:00'].color).toBe('RENEWAL_HOLD');
    expect(tchOwn.cells['15:00'].color).toBe('RED_LEAVE');
    expect(tchOwn.cells['16:00'].color).toBe('GRAY_LOCKED');

    const allScope = await service.getTodayDispatch(
      { dayOffset: 0, viewMode: 'TEACHER', scope: 'ALL' },
      { accountId: 'acc_mon_1', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(allScope.teachers.map((t) => t.teacherId)).toEqual(['tch_own', 'tch_other']);
    expect(allScope.groupClasses).toEqual([]); // still excluded for MONITOR

    const bob = allScope.teachers[1];
    expect(bob.cells['10:30'].color).toBe('PURPLE_SUB_COVER');
    expect(bob.cells['11:00'].color).toBe('RED_LEAVE_PENDING');
    expect(bob.cells['11:00'].spanRows).toBe(2);
    expect(bob.cells['11:30'].coveredByPrevSlot).toBe(true);
    expect(bob.cells['11:00'].isCrossGroupRescue).toBe(true);
    expect(bob.cells['11:00'].monitorDisplayName).toBe('Monitor Two');
    expect(bob.cells['18:00'].color).toBe('TEAL_GROUP');
    expect(bob.cells['18:00'].isCrossGroupMasked).toBe(true);
    expect(bob.cells['18:00'].classShortName).toBe('[G] GA1');
    expect(bob.cells['18:00'].className).toBeNull();
    expect(bob.cells['18:00'].monitorDisplayName).toBeNull();
    expect(bob.cells['18:30'].coveredByPrevSlot).toBe(true);

    const rawJson = JSON.stringify(allScope);
    expect(rawJson).not.toContain('realName');
    expect(rawJson).not.toContain('holderAccountId');
  });

  it('defaults dispatch visibleTimeSlots to 09:00-16:30 when day is completely empty', async () => {
    const service = new CalendarGridService({
      timeslotMapper: {
        findLessonsByDateForDispatch: jest.fn().mockResolvedValue([]),
        countWeeklyBookedByTeachers: jest.fn().mockResolvedValue(new Map()),
      } as never,
      teacherProfileMapper: { findAllWithDetails: jest.fn().mockResolvedValue([]) } as never,
      occupancyMapper: { findHoldsByDate: jest.fn().mockResolvedValue([]) } as never,
      teacherWeeklyTemplateMapper: {
        findAllByTeacherIds: jest.fn().mockResolvedValue(new Map()),
      } as never,
      slotOverrideMapper: { findByDateForTeachers: jest.fn().mockResolvedValue([]) } as never,
      studentProfileMapper: { findMinimalByIds: jest.fn().mockResolvedValue(new Map()) } as never,
      classMapper: { findByIds: jest.fn().mockResolvedValue(new Map()) } as never,
      monitorProfileMapper: { findByIds: jest.fn().mockResolvedValue(new Map()) } as never,
      attendanceAnomalyMapper: {
        findActiveByTimeslotIds: jest.fn().mockResolvedValue([]),
      } as never,
      substitutionTicketMapper: {
        findLatestByTimeslotIds: jest.fn().mockResolvedValue(new Map()),
      } as never,
      now: fixedNow,
    });

    const emptyDispatch = await service.getTodayDispatch(
      { dayOffset: 1, viewMode: 'STUDENT_CLASS' },
      { accountId: 'acc_admin', role: 'ADMIN' }
    );
    expect(emptyDispatch.visibleTimeSlots).toHaveLength(16);
    expect(emptyDispatch.visibleTimeSlots[0]).toBe('09:00');
    expect(emptyDispatch.visibleTimeSlots[15]).toBe('16:30');
  });

  it('masks cross-group GROUP lessons on dayOffset=-1 even with PENDING_REASSIGN or isNearUnder3h, and scopes visibleTimeSlots to visible columns only', async () => {
    const timeslotMapper = {
      findLessonsByDateForDispatch: jest.fn().mockResolvedValue([
        makeTimeslot({
          id: 'ts_yest_grp_pending',
          slotKind: 'GROUP',
          classId: 'cls_other',
          studentProfileId: null,
          actualStudentProfileId: null,
          lessonDate: '2026-11-30',
          slotStartAt: '20:00',
          slotEndAt: '21:00',
          lessonStartAt: new Date('2026-12-01T02:30:00.000Z'), // within 3h of fixedNow -> isNearUnder3h=true
          lessonEndAt: new Date('2026-12-01T03:30:00.000Z'),
          status: 'SCHEDULED',
          leaveState: 'PENDING_REASSIGN',
          originalTeacherId: 'tch_other',
          currentTeacherId: 'tch_other',
        }),
        makeTimeslot({
          id: 'ts_yest_own_1v1',
          lessonDate: '2026-11-30',
          slotStartAt: '10:00',
          slotEndAt: '10:30',
          lessonStartAt: new Date('2026-11-30T02:00:00.000Z'),
          lessonEndAt: new Date('2026-11-30T02:30:00.000Z'),
          status: 'COMPLETED',
          originalTeacherId: 'tch_own',
          currentTeacherId: 'tch_own',
          actualStudentProfileId: 'stu_own',
        }),
      ]),
      countWeeklyBookedByTeachers: jest.fn().mockResolvedValue(new Map()),
    };

    const service = new CalendarGridService({
      timeslotMapper: timeslotMapper as never,
      teacherProfileMapper: {
        findAllWithDetails: jest.fn().mockResolvedValue([
          {
            id: 'tch_own',
            displayName: 'Alice',
            monitorProfileId: 'mon_1',
            monitorDisplayName: 'Monitor One',
            priceTierPoints: 18,
            status: 'ACTIVE',
            resignationDate: null,
          },
          {
            id: 'tch_other',
            displayName: 'Bob',
            monitorProfileId: 'mon_2',
            monitorDisplayName: 'Monitor Two',
            priceTierPoints: 21,
            status: 'ACTIVE',
            resignationDate: null,
          },
        ]),
      } as never,
      occupancyMapper: { findHoldsByDate: jest.fn().mockResolvedValue([]) } as never,
      teacherWeeklyTemplateMapper: {
        findAllByTeacherIds: jest.fn().mockResolvedValue(new Map()),
      } as never,
      slotOverrideMapper: { findByDateForTeachers: jest.fn().mockResolvedValue([]) } as never,
      studentProfileMapper: {
        findMinimalByIds: jest.fn().mockResolvedValue(
          new Map([['stu_own', { id: 'stu_own', nickname: 'OwnKid' }]])
        ),
      } as never,
      classMapper: {
        findByIds: jest.fn().mockResolvedValue(
          new Map([
            [
              'cls_other',
              {
                id: 'cls_other',
                shortName: 'GO9',
                name: 'Other Group Secret',
                monitorProfileId: 'mon_2',
              },
            ],
          ])
        ),
      } as never,
      monitorProfileMapper: { findByIds: jest.fn().mockResolvedValue(new Map()) } as never,
      attendanceAnomalyMapper: {
        findActiveByTimeslotIds: jest.fn().mockResolvedValue([]),
      } as never,
      substitutionTicketMapper: {
        findLatestByTimeslotIds: jest.fn().mockResolvedValue(new Map()),
      } as never,
      now: fixedNow,
    });

    const dispatch = await service.getTodayDispatch(
      { dayOffset: -1, viewMode: 'TEACHER', scope: 'MANAGED' },
      { accountId: 'acc_mon_1', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );

    const maskedItem = dispatch.items.find((i) => i.timeslotId === 'ts_yest_grp_pending');
    expect(maskedItem?.isCrossGroupRescue).toBe(false);
    expect(maskedItem?.isCrossGroupMasked).toBe(true);
    expect(maskedItem?.className).toBeNull();
    expect(maskedItem?.monitorDisplayName).toBeNull();
    expect(maskedItem?.classShortName).toBe('[G] GO9');

    // scope=MANAGED excludes tch_other (at 20:00), so visibleTimeSlots must NOT stretch to 20:00
    expect(dispatch.teachers.map((t) => t.teacherId)).toEqual(['tch_own']);
    expect(dispatch.visibleTimeSlots).toEqual(['09:30', '10:00', '10:30']);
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
      occupancyMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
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
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'SLOT_EXPIRED',
      details: { lessonDate: '2026-11-30', slotStartAt: '09:00' },
    });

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

  it('rejects MONITOR when teacherScheduleQueryPort is missing and blocks cross-group MONITOR on non-rescue actions', async () => {
    const { db } = createFakeDb();
    const unconfigured = new SlotOverrideService({
      db,
      slotOverrideMapper: { findOneForUpdate: jest.fn() } as never,
      now: fixedNow,
    });

    await expect(
      unconfigured.applyAction(
        { teacherId: 'tch_1', lessonDate: '2026-12-02', slotStartAt: '09:00', action: 'LOCK' },
        { accountId: 'acc_m2', role: 'MONITOR', monitorProfileId: 'mon_other' }
      )
    ).rejects.toMatchObject({ statusCode: 503, errorCode: 'GUARD_NOT_READY' });

    const service = new SlotOverrideService({
      db,
      slotOverrideMapper: {
        findOneForUpdate: jest.fn(),
        upsertOverride: jest.fn(),
        deleteOverride: jest.fn(),
      } as never,
      occupancyMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(makeTeacherCtx({ monitorProfileId: 'mon_1' })),
      },
      operationRecordMapper: { append: jest.fn() } as never,
      now: fixedNow,
    });

    const crossMonitor = {
      accountId: 'acc_m2',
      accountName: 'Monitor Two',
      role: 'MONITOR' as const,
      monitorProfileId: 'mon_other',
    };

    for (const action of ['LOCK', 'OPEN', 'RESTORE_OFF', 'UNLOCK', 'CANCEL_LEAVE'] as const) {
      await expect(
        service.applyAction(
          { teacherId: 'tch_1', lessonDate: '2026-12-02', slotStartAt: '09:00', action },
          crossMonitor
        )
      ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_CROSS_MONITOR_ACTION' });
    }
  });

  it('blocks cross-group MONITOR LEAVE when >= 3h and allows < 3h rescue with audit flags', async () => {
    const { db, client } = createFakeDb();
    const slotOverrideMapper = {
      findOneForUpdate: jest.fn().mockResolvedValue(null),
      upsertOverride: jest.fn(async (input) => ({ id: 'ovr_leave', ...input })),
    };
    const operationRecordMapper = {
      append: jest.fn().mockResolvedValue({ id: 'op_1' }),
    };

    const service = new SlotOverrideService({
      db,
      slotOverrideMapper: slotOverrideMapper as never,
      occupancyMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(makeTeacherCtx({ monitorProfileId: 'mon_1' })),
      },
      operationRecordMapper: operationRecordMapper as never,
      // fixedNow = 2026-12-01T02:00:00.000Z = 2026-12-01 10:00 UTC+8
      now: fixedNow,
    });

    const crossMonitor = {
      accountId: 'acc_m2',
      accountName: 'Monitor Two',
      role: 'MONITOR' as const,
      monitorProfileId: 'mon_other',
    };

    // 13:00 UTC+8 is exactly 3h away (>= 3h) -> 403
    await expect(
      service.applyAction(
        { teacherId: 'tch_1', lessonDate: '2026-12-01', slotStartAt: '13:00', action: 'LEAVE', reason: 'Urgent' },
        crossMonitor
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_CROSS_MONITOR_ACTION' });

    // 12:30 UTC+8 is 2.5h away (< 3h) -> allowed with isCrossGroupRescue: true, isUnder3h: true
    const res = await service.applyAction(
      { teacherId: 'tch_1', lessonDate: '2026-12-01', slotStartAt: '12:30', action: 'LEAVE', reason: 'Sick' },
      crossMonitor
    );
    expect(res?.overrideType).toBe('LEAVE_UNAVAILABLE');
    expect(operationRecordMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        operatorId: 'acc_m2',
        operatorName: 'Monitor Two',
        operatorRole: 'MONITOR',
        actionType: 'TEACHER_LEAVE_PROXY',
        responsibleTeacherId: 'tch_1',
        isUnder3h: true,
        isCrossGroupRescue: true,
        reason: 'Sick',
      }),
      client
    );
  });

  it('blocks LEAVE when target slot has active RENEWAL_HOLD or GROUP_HOLD', async () => {
    const { db } = createFakeDb();
    const service = new SlotOverrideService({
      db,
      slotOverrideMapper: {
        findOneForUpdate: jest.fn().mockResolvedValue(null),
        upsertOverride: jest.fn(),
      } as never,
      occupancyMapper: {
        findByTeacherInRange: jest.fn().mockResolvedValue([
          { slotStartAt: '11:00', occupancyKind: 'RENEWAL_HOLD' },
        ]),
      } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(makeTeacherCtx({ monitorProfileId: 'mon_1' })),
      },
      operationRecordMapper: { append: jest.fn() } as never,
      now: fixedNow,
    });

    await expect(
      service.applyAction(
        { teacherId: 'tch_1', lessonDate: '2026-12-02', slotStartAt: '11:00', action: 'LEAVE' },
        { accountId: 'acc_m1', role: 'MONITOR', monitorProfileId: 'mon_1' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'SLOT_CONFLICT_DETECTED' });
  });

  it('writes operation_records for same-group MONITOR and ADMIN on LOCK, UNLOCK, LEAVE, CANCEL_LEAVE when state changes', async () => {
    const { db, client } = createFakeDb();
    const slotOverrideMapper = {
      findOneForUpdate: jest
        .fn()
        .mockResolvedValueOnce(null) // LOCK
        .mockResolvedValueOnce({ overrideType: 'LOCKED_UNAVAILABLE', sourceBefore: null }) // UNLOCK
        .mockResolvedValueOnce(null) // UNLOCK no-op
        .mockResolvedValueOnce(null) // LEAVE
        .mockResolvedValueOnce({ overrideType: 'LEAVE_UNAVAILABLE', sourceBefore: 'TEMPLATE' }), // CANCEL_LEAVE
      upsertOverride: jest.fn(async (input) => ({ id: 'ovr_1', ...input })),
      deleteOverride: jest.fn().mockResolvedValue(undefined),
    };
    const operationRecordMapper = {
      append: jest.fn().mockResolvedValue({ id: 'op_1' }),
    };

    const service = new SlotOverrideService({
      db,
      slotOverrideMapper: slotOverrideMapper as never,
      occupancyMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(makeTeacherCtx({ monitorProfileId: 'mon_1' })),
      },
      operationRecordMapper: operationRecordMapper as never,
      now: fixedNow,
    });

    const monitorActor = {
      accountId: 'acc_m1',
      accountName: 'Monitor One',
      role: 'MONITOR' as const,
      monitorProfileId: 'mon_1',
    };
    const adminActor = {
      accountId: 'acc_adm',
      role: 'ADMIN' as const,
    };

    await service.applyAction(
      { teacherId: 'tch_1', lessonDate: '2026-12-02', slotStartAt: '09:00', action: 'LOCK', reason: 'Hold' },
      monitorActor
    );
    await service.applyAction(
      { teacherId: 'tch_1', lessonDate: '2026-12-02', slotStartAt: '09:00', action: 'UNLOCK' },
      monitorActor
    );
    await service.applyAction(
      { teacherId: 'tch_1', lessonDate: '2026-12-02', slotStartAt: '09:00', action: 'UNLOCK' },
      monitorActor
    ); // no-op, should not append
    await service.applyAction(
      { teacherId: 'tch_1', lessonDate: '2026-12-02', slotStartAt: '10:00', action: 'LEAVE', reason: 'Admin proxy' },
      adminActor
    );
    await service.applyAction(
      { teacherId: 'tch_1', lessonDate: '2026-12-02', slotStartAt: '10:00', action: 'CANCEL_LEAVE' },
      adminActor
    );

    expect(operationRecordMapper.append).toHaveBeenCalledTimes(4);
    expect(operationRecordMapper.append).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        operatorId: 'acc_m1',
        operatorName: 'Monitor One',
        operatorRole: 'MONITOR',
        actionType: 'SLOT_LOCK',
        isCrossGroupRescue: false,
        isUnder3h: false,
        reason: 'Hold',
      }),
      client
    );
    expect(operationRecordMapper.append).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        operatorId: 'acc_m1',
        operatorRole: 'MONITOR',
        actionType: 'SLOT_UNLOCK',
        isCrossGroupRescue: false,
      }),
      client
    );
    expect(operationRecordMapper.append).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        operatorId: 'acc_adm',
        operatorName: 'acc_adm',
        operatorRole: 'ADMIN',
        actionType: 'TEACHER_LEAVE_PROXY',
        isCrossGroupRescue: false,
        reason: 'Admin proxy',
      }),
      client
    );
    expect(operationRecordMapper.append).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({
        operatorId: 'acc_adm',
        operatorName: 'acc_adm',
        operatorRole: 'ADMIN',
        actionType: 'TEACHER_LEAVE_RESUME',
        isCrossGroupRescue: false,
      }),
      client
    );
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

  describe('swapHolds', () => {
    interface SwapServiceOptions {
      timeslotMapper?: Record<string, unknown>;
      occupancyMapper?: Record<string, unknown>;
      slotOverrideMapper?: Record<string, unknown>;
      studentProfileMapper?: Record<string, unknown>;
      classStudentMapper?: Record<string, unknown>;
      conflictChecker?: Record<string, unknown>;
    }

    function makeSwapService(options: SwapServiceOptions = {}) {
      const timeslotMapper = {
        findStudent1v1Conflicts: jest.fn().mockResolvedValue([]),
        findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([]),
        ...options.timeslotMapper,
      };
      const occupancyMapper = {
        deleteByOrderId: jest.fn().mockResolvedValue(2),
        findStudentHoldConflicts: jest.fn().mockResolvedValue([]),
        tryInsertHoldOccupancies: jest
          .fn()
          .mockImplementation(async (inputs: Array<{ lessonDate: string; slotStartAt: string }>) =>
            inputs.map((input, idx) => ({
              id: `occ_new_${idx}`,
              lessonDate: input.lessonDate,
              slotStartAt: input.slotStartAt,
            }))
          ),
        ...options.occupancyMapper,
      };
      const slotOverrideMapper = {
        lockByTeacherSlots: jest.fn().mockResolvedValue([]),
        ...options.slotOverrideMapper,
      };
      const studentProfileMapper = {
        findByIdForUpdate: jest.fn().mockImplementation(async (id: string) => ({ id })),
        ...options.studentProfileMapper,
      };
      const classStudentMapper = {
        listByClassId: jest.fn().mockResolvedValue([]),
        listActiveClassIdsByStudent: jest.fn().mockResolvedValue([]),
        ...options.classStudentMapper,
      };
      const conflictChecker = options.conflictChecker
        ? ({
            assertNoOverlap: jest.fn().mockResolvedValue(undefined),
            assertNoGroupOverlap: jest.fn().mockResolvedValue(undefined),
            ...options.conflictChecker,
          } as never)
        : undefined;

      const service = new ScheduleHoldService({
        timeslotMapper: timeslotMapper as never,
        occupancyMapper: occupancyMapper as never,
        slotOverrideMapper: slotOverrideMapper as never,
        studentProfileMapper: studentProfileMapper as never,
        classStudentMapper: classStudentMapper as never,
        conflictChecker,
      });
      return {
        service,
        timeslotMapper,
        occupancyMapper,
        slotOverrideMapper,
        studentProfileMapper,
        classStudentMapper,
        conflictChecker: conflictChecker as unknown as {
          assertNoOverlap: jest.Mock;
          assertNoGroupOverlap: jest.Mock;
        },
      };
    }

    const oneOnOneParams = {
      orderId: 'ord_ren',
      slotKind: 'ONE_ON_ONE' as const,
      teacherId: 'tch_1',
      studentProfileId: 'stu_1',
      nextCycleStartUtc8: '2026-12-07',
      slots: [{ weekday: 1, startSlot: 36, weekIndex: 1 }],
      reason: 'RENEWAL_RESCHEDULE',
    };

    it('locks the student first, then releases the old 1v1 HOLD, checks, and inserts', async () => {
      const { client } = createFakeDb();
      const { service, occupancyMapper, studentProfileMapper, conflictChecker } = makeSwapService({
        conflictChecker: {},
      });

      const res = await service.swapHolds(client, oneOnOneParams);

      expect(res.skippedWeeks).toEqual([]);
      expect(res.reservedSlots).toEqual([
        {
          weekIndex: 1,
          weekday: 1,
          startSlot: 36,
          lessonStartAtUtc8: TimeSlotClock.computeSlot30m('2026-12-07', '18:00').lessonStartAt,
        },
      ]);

      expect(occupancyMapper.deleteByOrderId).toHaveBeenCalledWith('ord_ren', client);
      expect(studentProfileMapper.findByIdForUpdate).toHaveBeenCalledWith('stu_1', client);
      expect(conflictChecker.assertNoOverlap).toHaveBeenCalledWith(
        ['stu_1'],
        [
          expect.objectContaining({
            lessonDate: '2026-12-07',
            slotStartAt: '18:00',
            slotEndAt: '18:30',
          }),
        ],
        client
      );
      expect(occupancyMapper.tryInsertHoldOccupancies).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            teacherId: 'tch_1',
            lessonDate: '2026-12-07',
            slotStartAt: '18:00',
            occupancyKind: 'RENEWAL_HOLD',
            renewalOrderId: 'ord_ren',
            holdStudentProfileId: 'stu_1',
            holdClassId: null,
          }),
        ],
        client
      );

      const releaseOrder = occupancyMapper.deleteByOrderId.mock.invocationCallOrder[0];
      const lockOrder = studentProfileMapper.findByIdForUpdate.mock.invocationCallOrder[0];
      const checkOrder = conflictChecker.assertNoOverlap.mock.invocationCallOrder[0];
      const insertOrder = occupancyMapper.tryInsertHoldOccupancies.mock.invocationCallOrder[0];
      expect(lockOrder).toBeLessThan(releaseOrder);
      expect(releaseOrder).toBeLessThan(checkOrder);
      expect(checkOrder).toBeLessThan(insertOrder);
    });

    it('throws SLOT_CONFLICT_DETECTED when the student already has a 1v1 lesson', async () => {
      const { client } = createFakeDb();
      const { service, occupancyMapper } = makeSwapService({
        timeslotMapper: {
          findStudent1v1Conflicts: jest
            .fn()
            .mockResolvedValue([makeTimeslot({ id: 'ts_busy', actualStudentProfileId: 'stu_1' })]),
        },
      });

      await expect(service.swapHolds(client, oneOnOneParams)).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'SLOT_CONFLICT_DETECTED',
      });
      expect(occupancyMapper.deleteByOrderId).toHaveBeenCalledWith('ord_ren', client);
      expect(occupancyMapper.tryInsertHoldOccupancies).not.toHaveBeenCalled();
    });

    it('throws SLOT_CONFLICT_DETECTED when another order holds the same student slot', async () => {
      const { client } = createFakeDb();
      const { service, occupancyMapper } = makeSwapService({
        occupancyMapper: {
          findStudentHoldConflicts: jest.fn().mockResolvedValue([{ teacherId: 'tch_2' }]),
        },
      });

      await expect(service.swapHolds(client, oneOnOneParams)).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'SLOT_CONFLICT_DETECTED',
      });
      expect(occupancyMapper.tryInsertHoldOccupancies).not.toHaveBeenCalled();
    });

    it('throws SLOT_CONFLICT_DETECTED when the teacher slot is locked by an override', async () => {
      const { client } = createFakeDb();
      const { service, occupancyMapper } = makeSwapService({
        slotOverrideMapper: {
          lockByTeacherSlots: jest.fn().mockResolvedValue([
            {
              lessonDate: '2026-12-07',
              slotStartAt: '18:00',
              overrideType: 'LOCKED_UNAVAILABLE',
            },
          ]),
        },
        conflictChecker: {},
      });

      await expect(service.swapHolds(client, oneOnOneParams)).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'SLOT_CONFLICT_DETECTED',
      });
      expect(occupancyMapper.tryInsertHoldOccupancies).not.toHaveBeenCalled();
    });

    it('locks sorted, deduped group students and reserves both 30m halves per group slot', async () => {
      const { client } = createFakeDb();
      const { service, occupancyMapper, studentProfileMapper, classStudentMapper } = makeSwapService({
        classStudentMapper: {
          listByClassId: jest.fn().mockResolvedValue([
            { studentProfileId: 'stu_b' },
            { studentProfileId: 'stu_a' },
            { studentProfileId: 'stu_b' },
          ]),
        },
        conflictChecker: {},
      });

      const res = await service.swapHolds(client, {
        orderId: 'ord_grp',
        slotKind: 'GROUP',
        teacherId: 'tch_1',
        classId: 'cls_1',
        nextCycleStartUtc8: '2026-12-07',
        slots: [{ weekday: 1, startSlot: 36, weekIndex: 1 }],
        reason: 'RENEWAL_RESCHEDULE',
      });

      expect(classStudentMapper.listByClassId).toHaveBeenCalledWith('cls_1', ['ACTIVE'], client);
      expect(studentProfileMapper.findByIdForUpdate.mock.calls.map((call) => call[0])).toEqual([
        'stu_a',
        'stu_b',
      ]);
      expect(occupancyMapper.tryInsertHoldOccupancies).toHaveBeenCalledWith(
        [
          expect.objectContaining({ lessonDate: '2026-12-07', slotStartAt: '18:00' }),
          expect.objectContaining({ lessonDate: '2026-12-07', slotStartAt: '18:30' }),
        ],
        client
      );
      expect(res.reservedSlots).toHaveLength(1);
    });

    it('group swap throws SLOT_CONFLICT_DETECTED on group-vs-group student overlap', async () => {
      const { client } = createFakeDb();
      const { service, occupancyMapper } = makeSwapService({
        classStudentMapper: {
          listByClassId: jest.fn().mockResolvedValue([{ studentProfileId: 'stu_a' }]),
          listActiveClassIdsByStudent: jest.fn().mockResolvedValue(['cls_other']),
        },
        timeslotMapper: {
          findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([
            { lessonDate: '2026-12-07', slotStartAt: '09:00', classId: 'cls_other' },
          ]),
        },
      });

      await expect(
        service.swapHolds(client, {
          orderId: 'ord_grp',
          slotKind: 'GROUP',
          teacherId: 'tch_1',
          classId: 'cls_1',
          nextCycleStartUtc8: '2026-12-07',
          slots: [{ weekday: 1, startSlot: 18, weekIndex: 1 }],
          reason: 'RENEWAL_RESCHEDULE',
        })
      ).rejects.toMatchObject({ statusCode: 409, errorCode: 'SLOT_CONFLICT_DETECTED' });
      expect(occupancyMapper.tryInsertHoldOccupancies).not.toHaveBeenCalled();
    });

    it('group swap allows an overlapping 1v1 lesson (M3D arbitration)', async () => {
      const { client } = createFakeDb();
      const { service, occupancyMapper } = makeSwapService({
        classStudentMapper: {
          listByClassId: jest.fn().mockResolvedValue([{ studentProfileId: 'stu_a' }]),
        },
        timeslotMapper: {
          findStudent1v1Conflicts: jest
            .fn()
            .mockResolvedValue([makeTimeslot({ id: 'ts_1v1', actualStudentProfileId: 'stu_a' })]),
        },
      });

      await expect(
        service.swapHolds(client, {
          orderId: 'ord_grp',
          slotKind: 'GROUP',
          teacherId: 'tch_1',
          classId: 'cls_1',
          nextCycleStartUtc8: '2026-12-07',
          slots: [{ weekday: 1, startSlot: 36, weekIndex: 1 }],
          reason: 'RENEWAL_RESCHEDULE',
        })
      ).resolves.toMatchObject({ skippedWeeks: [] });
      expect(occupancyMapper.tryInsertHoldOccupancies).toHaveBeenCalledTimes(1);
    });

    it('rejects missing studentProfileId, missing classId, empty slots, and missing student profiles', async () => {
      const { client } = createFakeDb();

      const { service: emptySlotsService, occupancyMapper: emptySlotsOccupancy } =
        makeSwapService({ conflictChecker: {} });
      await expect(
        emptySlotsService.swapHolds(client, { ...oneOnOneParams, slots: [] })
      ).rejects.toMatchObject({
        message: 'At least one slot is required for hold swap',
        statusCode: 400,
        errorCode: 'VALIDATION_FAILED',
      });
      expect(emptySlotsOccupancy.deleteByOrderId).not.toHaveBeenCalled();

      const { service: oneOnOneService } = makeSwapService({ conflictChecker: {} });
      await expect(
        oneOnOneService.swapHolds(client, { ...oneOnOneParams, studentProfileId: null })
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_FAILED' });

      const { service: groupService } = makeSwapService({ conflictChecker: {} });
      await expect(
        groupService.swapHolds(client, {
          orderId: 'ord_grp',
          slotKind: 'GROUP',
          teacherId: 'tch_1',
          classId: null,
          nextCycleStartUtc8: '2026-12-07',
          slots: [{ weekday: 1, startSlot: 36, weekIndex: 1 }],
          reason: 'RENEWAL_RESCHEDULE',
        })
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_FAILED' });

      const { service: missingStudentService } = makeSwapService({
        studentProfileMapper: { findByIdForUpdate: jest.fn().mockResolvedValue(null) },
        conflictChecker: {},
      });
      await expect(
        missingStudentService.swapHolds(client, oneOnOneParams)
      ).rejects.toMatchObject({
        message: 'Student profile not found',
        statusCode: 404,
        errorCode: 'STUDENT_NOT_FOUND',
      });
    });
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
      findStudentHoldConflicts: jest.fn().mockResolvedValue([]),
      insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
    };
    const timeslotMapper = {
      findStudent1v1Conflicts: jest.fn().mockResolvedValue([]),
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
    const classMapper = {
      findByIdForShare: jest.fn().mockResolvedValue({ id: 'cls_1', monitorProfileId: 'mon_1' }),
    };
    const occupancyMapper = { deleteByTimeslotId: jest.fn().mockResolvedValue(2) };
    const timeslotMapper = {
      findByIdForUpdate: jest
        .fn()
        .mockResolvedValue(
          makeTimeslot({
            id: 'ts_g1',
            slotKind: 'GROUP',
            classId: 'cls_1',
            lessonStartAt: new Date(Date.now() + 24 * 3_600_000),
          })
        ),
      unscheduleToPool: jest
        .fn()
        .mockResolvedValue(
          makeTimeslot({ id: 'ts_g1', slotKind: 'GROUP', classId: 'cls_1', status: 'UNSCHEDULED' })
        ),
    };
    const classSchedulePort = { syncFirstScheduledAt: jest.fn().mockResolvedValue(null) };
    const substitutionTicketMapper = {
      findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
      markCancelled: jest.fn(),
    };
    const operationRecordMapper = { append: jest.fn().mockResolvedValue({ id: 'op_1' }) };

    const engine = new SchedulingEngineService({
      db,
      classMapper: classMapper as never,
      occupancyMapper: occupancyMapper as never,
      timeslotMapper: timeslotMapper as never,
      entityStateLogMapper: { append: jest.fn() } as never,
      substitutionTicketMapper: substitutionTicketMapper as never,
      operationRecordMapper: operationRecordMapper as never,
      classSchedulePort,
    });

    const result = await engine.unscheduleTimeslot('ts_g1', {
      accountId: 'acc_mon',
      accountName: 'Monitor One',
      role: 'MONITOR',
      monitorProfileId: 'mon_1',
    });

    expect(result.status).toBe('UNSCHEDULED');
    expect(classMapper.findByIdForShare).toHaveBeenCalledWith('cls_1', client);
    expect(occupancyMapper.deleteByTimeslotId).toHaveBeenCalledWith('ts_g1', client);
    expect(classSchedulePort.syncFirstScheduledAt).toHaveBeenCalledWith(client, 'cls_1');
  });

  it('rejects cross-monitor unscheduleTimeslot for GROUP and ONE_ON_ONE and 503s when ownership port is missing', async () => {
    const { db } = createFakeDb();
    const groupEngine = new SchedulingEngineService({
      db,
      classMapper: {
        findByIdForShare: jest.fn().mockResolvedValue({ id: 'cls_1', monitorProfileId: 'mon_other' }),
      } as never,
      timeslotMapper: {
        findByIdForUpdate: jest
          .fn()
          .mockResolvedValue(makeTimeslot({ id: 'ts_g1', slotKind: 'GROUP', classId: 'cls_1' })),
      } as never,
    });

    await expect(
      groupEngine.unscheduleTimeslot('ts_g1', {
        accountId: 'acc_mon1',
        role: 'MONITOR',
        monitorProfileId: 'mon_1',
      })
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_CROSS_MONITOR_ACTION' });

    const oneOnOneNoPortEngine = new SchedulingEngineService({
      db,
      timeslotMapper: {
        findByIdForUpdate: jest
          .fn()
          .mockResolvedValue(makeTimeslot({ id: 'ts_1v1', slotKind: 'ONE_ON_ONE', originalTeacherId: 'tch_1' })),
      } as never,
    });

    await expect(
      oneOnOneNoPortEngine.unscheduleTimeslot('ts_1v1', {
        accountId: 'acc_mon1',
        role: 'MONITOR',
        monitorProfileId: 'mon_1',
      })
    ).rejects.toMatchObject({ statusCode: 503, errorCode: 'GUARD_NOT_READY' });

    const oneOnOneCrossEngine = new SchedulingEngineService({
      db,
      timeslotMapper: {
        findByIdForUpdate: jest
          .fn()
          .mockResolvedValue(makeTimeslot({ id: 'ts_1v1', slotKind: 'ONE_ON_ONE', originalTeacherId: 'tch_other' })),
      } as never,
      teacherOwnershipPort: {
        getTeacherOwnership: jest.fn().mockResolvedValue({ teacherId: 'tch_other', monitorProfileId: 'mon_other' }),
      },
    });

    await expect(
      oneOnOneCrossEngine.unscheduleTimeslot('ts_1v1', {
        accountId: 'acc_mon1',
        role: 'MONITOR',
        monitorProfileId: 'mon_1',
      })
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_CROSS_MONITOR_ACTION' });
  });

  it('unscheduleTimeslot cancels active SubstitutionTicket, appends operation_records, and notifies post-commit', async () => {
    const { db, client } = createFakeDb();
    const timeslot = makeTimeslot({
      id: 'ts_sub_1',
      slotKind: 'ONE_ON_ONE',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_2',
      lessonDate: '2026-12-01',
      slotStartAt: '11:00',
      lessonStartAt: new Date('2026-12-01T03:00:00.000Z'), // 11:00 UTC+8, 1h from fixedNow (10:00 UTC+8) => isUnder3h = true
    });
    const timeslotMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(timeslot),
      unscheduleToPool: jest.fn().mockResolvedValue({ ...timeslot, status: 'UNSCHEDULED' }),
    };
    const occupancyMapper = { deleteByTimeslotId: jest.fn().mockResolvedValue(1) };
    const substitutionTicketMapper = {
      findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue({
        id: 'tkt_1',
        timeslotId: 'ts_sub_1',
        status: 'ASSIGNED',
      }),
      markCancelled: jest.fn().mockResolvedValue({ id: 'tkt_1', status: 'CANCELLED' }),
    };
    const entityStateLogMapper = { append: jest.fn().mockResolvedValue({ id: 'log_1' }) };
    const operationRecordMapper = { append: jest.fn().mockResolvedValue({ id: 'op_1' }) };
    const notificationPort = {
      notifyBatchScheduled: jest.fn(),
      notifyScheduleConflicts: jest.fn(),
      notifyTimeslotUnscheduled: jest.fn().mockResolvedValue(undefined),
    };

    const engine = new SchedulingEngineService({
      db,
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: occupancyMapper as never,
      substitutionTicketMapper: substitutionTicketMapper as never,
      entityStateLogMapper: entityStateLogMapper as never,
      operationRecordMapper: operationRecordMapper as never,
      teacherOwnershipPort: {
        getTeacherOwnership: jest.fn().mockResolvedValue({ teacherId: 'tch_1', monitorProfileId: 'mon_1' }),
      },
      notificationPort: notificationPort as never,
      now: fixedNow,
    });

    const result = await engine.unscheduleTimeslot('ts_sub_1', {
      accountId: 'acc_mon1',
      accountName: 'Monitor One',
      role: 'MONITOR',
      monitorProfileId: 'mon_1',
    });

    expect(result.status).toBe('UNSCHEDULED');
    expect(substitutionTicketMapper.findActiveByTimeslotIdForUpdate).toHaveBeenCalledWith('ts_sub_1', client);
    expect(substitutionTicketMapper.markCancelled).toHaveBeenCalledWith(
      {
        id: 'tkt_1',
        cancelCode: 'RETURNED_OR_MOVED',
        cancelReason: 'UNSCHEDULE_TO_POOL',
        handledBy: 'acc_mon1',
        handledByName: 'Monitor One',
      },
      client
    );
    expect(entityStateLogMapper.append).toHaveBeenCalledWith(
      {
        entityType: 'SUBSTITUTION_TICKET',
        entityId: 'tkt_1',
        fromStatus: 'ASSIGNED',
        toStatus: 'CANCELLED',
        actorAccountId: 'acc_mon1',
        reason: 'UNSCHEDULE_TO_POOL',
      },
      client
    );
    expect(operationRecordMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        operatorId: 'acc_mon1',
        operatorName: 'Monitor One',
        operatorRole: 'MONITOR',
        actionType: 'UNSCHEDULE_TO_POOL',
        targetSummary: 'Timeslot ts_sub_1',
        responsibleTeacherId: 'tch_1',
        isUnder3h: true,
        isCrossGroupRescue: false,
        reason: 'UNSCHEDULE_TO_POOL',
        contextJson: expect.objectContaining({
          timeslotId: 'ts_sub_1',
          lessonDate: '2026-12-01',
          slotStartAt: '11:00',
          slotKind: 'ONE_ON_ONE',
          teacherId: 'tch_1',
          hadActiveSubstitution: true,
          cancelledTicketId: 'tkt_1',
        }),
      }),
      client
    );
    expect(notificationPort.notifyTimeslotUnscheduled).toHaveBeenCalledWith({
      timeslotId: 'ts_sub_1',
      slotKind: 'ONE_ON_ONE',
      lessonDate: '2026-12-01',
      slotStartAt: '11:00',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_2',
      studentProfileId: 'stu_1',
      classId: null,
      actorAccountId: 'acc_mon1',
      cancelledTicketId: 'tkt_1',
    });
  });

  function buildGroupEngine(overrides: {
    classRecord?: Record<string, unknown>;
    members?: Array<{ studentProfileId: string }>;
    oneV1ByStudent?: Record<string, Array<Record<string, unknown>>>;
    holdsByStudent?: Record<string, Array<Record<string, unknown>>>;
    activeClassIdsByStudent?: Record<string, string[]>;
    groupLessons?: Array<Record<string, unknown>>;
    notificationPort?: { notifyBatchScheduled: jest.Mock; notifyScheduleConflicts: jest.Mock };
    teacherOwnershipPort?: { getTeacherOwnership: jest.Mock };
  } = {}) {
    const { db } = createFakeDb();
    const classMapper = {
      findByIdForShare: jest.fn().mockResolvedValue(
        overrides.classRecord ?? {
          id: 'cls_1',
          teacherProfileId: 'tch_1',
          monitorProfileId: 'mon_1',
        }
      ),
    };
    const classStudentMapper = {
      listByClassId: jest.fn().mockResolvedValue(
        overrides.members ?? [{ studentProfileId: 'stu_1' }, { studentProfileId: 'stu_2' }]
      ),
      listActiveClassIdsByStudent: jest.fn().mockImplementation(async (sid: string) => {
        if (overrides.activeClassIdsByStudent) {
          return overrides.activeClassIdsByStudent[sid] ?? [];
        }
        return [];
      }),
    };
    const timeslotMapper = {
      findStudent1v1Conflicts: jest.fn().mockImplementation(async (sid: string) => {
        if (overrides.oneV1ByStudent) {
          return overrides.oneV1ByStudent[sid] ?? [];
        }
        return [];
      }),
      findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue(
        overrides.groupLessons ?? []
      ),
      lockUnscheduledGroupByClassLimit: jest.fn().mockResolvedValue([
        makeTimeslot({ id: 'ts_g1', slotKind: 'GROUP', classId: 'cls_1', status: 'UNSCHEDULED' }),
      ]),
      markScheduled: jest.fn().mockResolvedValue(makeTimeslot({ id: 'ts_g1' })),
    };
    const occupancyMapper = {
      findStudentHoldConflicts: jest.fn().mockImplementation(async (sid: string) => {
        if (overrides.holdsByStudent) {
          return overrides.holdsByStudent[sid] ?? [];
        }
        return [];
      }),
      insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
    };
    const notificationPort = overrides.notificationPort ?? {
      notifyBatchScheduled: jest.fn().mockResolvedValue(undefined),
      notifyScheduleConflicts: jest.fn().mockResolvedValue(undefined),
    };
    const teacherOwnershipPort = overrides.teacherOwnershipPort ?? {
      getTeacherOwnership: jest.fn().mockImplementation(async (teacherId: string) => ({
        teacherId,
        monitorProfileId: teacherId === 'tch_9' ? 'mon_9' : 'mon_1',
        status: 'ACTIVE',
        resignationDate: null,
      })),
    };

    const engine = new SchedulingEngineService({
      db,
      scheduleBatchTaskMapper: {
        findByIdempotencyKey: jest.fn().mockResolvedValue(null),
        insert: jest.fn().mockResolvedValue({ id: 'bat_new' }),
      } as never,
      classMapper: classMapper as never,
      classStudentMapper: classStudentMapper as never,
      studentProfileMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'stu_1' }),
      } as never,
      slotOverrideMapper: {
        lockByTeacherSlots: jest.fn().mockResolvedValue([
          { lessonDate: '2026-12-07', slotStartAt: '18:00', overrideType: 'TEMP_OPEN' },
          { lessonDate: '2026-12-07', slotStartAt: '18:30', overrideType: 'TEMP_OPEN' },
        ]),
      } as never,
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: occupancyMapper as never,
      entityStateLogMapper: { append: jest.fn() } as never,
      classSchedulePort: { syncFirstScheduledAt: jest.fn().mockResolvedValue(new Date()) },
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(makeTeacherCtx()),
      },
      teacherOwnershipPort: teacherOwnershipPort as never,
      notificationPort: notificationPort as never,
      now: fixedNow,
    });

    return { engine, notificationPort, classMapper };
  }

  it('schedules a group batch with 1v1 member overlaps as conflict warnings and notifies both monitors', async () => {
    const { engine, notificationPort } = buildGroupEngine({
      oneV1ByStudent: {
        stu_1: [{ id: 'ts_1v1', originalTeacherId: 'tch_9', currentTeacherId: 'tch_9' }],
      },
    });

    const res = await engine.submitBatch(
      {
        mode: 'GROUP_4W',
        teacherId: 'tch_1',
        classId: 'cls_1',
        slots: [{ lessonDate: '2026-12-07', slotStartAt: '18:00' }],
      },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );

    expect(res.idempotent).toBe(false);
    expect(res.conflictWarnings).toEqual([{ studentProfileId: 'stu_1', conflictType: '1V1' }]);
    expect(notificationPort.notifyScheduleConflicts).toHaveBeenCalledTimes(1);
    const args = notificationPort.notifyScheduleConflicts.mock.calls[0][0] as {
      classId: string;
      batchId: string;
      actorAccountId: string;
      conflicts: Array<{ studentProfileId: string; conflictType: string }>;
      notifyMonitorProfileIds: string[];
    };
    expect(args.classId).toBe('cls_1');
    expect(args.batchId).toBe(res.batchId);
    expect(args.actorAccountId).toBe('acc_mon');
    expect(args.conflicts).toEqual([{ studentProfileId: 'stu_1', conflictType: '1V1' }]);
    expect([...args.notifyMonitorProfileIds].sort()).toEqual(['mon_1', 'mon_9']);
  });

  it('blocks a group batch when a member overlaps another group class', async () => {
    const { engine, notificationPort } = buildGroupEngine({
      activeClassIdsByStudent: { stu_1: ['cls_other'] },
      groupLessons: [
        { lessonDate: '2026-12-07', slotStartAt: '18:00', classId: 'cls_other', currentTeacherId: 'tch_2' },
      ],
    });

    await expect(
      engine.submitBatch(
        {
          mode: 'GROUP_4W',
          teacherId: 'tch_1',
          classId: 'cls_1',
          slots: [{ lessonDate: '2026-12-07', slotStartAt: '18:00' }],
        },
        { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'SLOT_CONFLICT_DETECTED' });
    expect(notificationPort.notifyScheduleConflicts).not.toHaveBeenCalled();
  });

  it('keeps 1v1 mode blocking on 1V1/HOLD/GROUP overlaps (regression)', async () => {
    const { db } = createFakeDb();
    const build1v1Engine = (overrides: { oneV1?: boolean; hold?: boolean; group?: boolean }) =>
      new SchedulingEngineService({
        db,
        scheduleBatchTaskMapper: {
          findByIdempotencyKey: jest.fn().mockResolvedValue(null),
        } as never,
        studentProfileMapper: {
          findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'stu_1' }),
        } as never,
        slotOverrideMapper: {
          lockByTeacherSlots: jest.fn().mockResolvedValue([]),
        } as never,
        classStudentMapper: {
          listActiveClassIdsByStudent: jest
            .fn()
            .mockResolvedValue(overrides.group ? ['cls_x'] : []),
        } as never,
        timeslotMapper: {
          findStudent1v1Conflicts: jest
            .fn()
            .mockResolvedValue(
              overrides.oneV1
                ? [{ id: 'ts_1v1', originalTeacherId: 'tch_1', currentTeacherId: 'tch_1' }]
                : []
            ),
          findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue(
            overrides.group
              ? [{ lessonDate: '2026-12-07', slotStartAt: '09:00', classId: 'cls_x', currentTeacherId: 'tch_2' }]
              : []
          ),
        } as never,
        occupancyMapper: {
          findStudentHoldConflicts: jest
            .fn()
            .mockResolvedValue(overrides.hold ? [{ teacherId: 'tch_1' }] : []),
        } as never,
        teacherScheduleQueryPort: {
          getScheduleContext: jest.fn().mockResolvedValue(makeTeacherCtx()),
        },
        now: fixedNow,
      });

    const input = {
      mode: 'FIXED_4W' as const,
      teacherId: 'tch_1',
      studentProfileId: 'stu_1',
      slots: [{ lessonDate: '2026-12-07', slotStartAt: '09:00' }],
    };
    const actor = { accountId: 'acc_mon', role: 'MONITOR' as const, monitorProfileId: 'mon_1' };

    await expect(build1v1Engine({ oneV1: true }).submitBatch(input, actor)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'SLOT_CONFLICT_DETECTED',
    });
    await expect(build1v1Engine({ hold: true }).submitBatch(input, actor)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'SLOT_CONFLICT_DETECTED',
    });
    await expect(build1v1Engine({ group: true }).submitBatch(input, actor)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'SLOT_CONFLICT_DETECTED',
    });
  });

  it('rejects a group batch when the class teacher does not match the assigned teacher', async () => {
    const { engine } = buildGroupEngine({
      classRecord: { id: 'cls_1', teacherProfileId: 'tch_other', monitorProfileId: 'mon_1' },
    });

    await expect(
      engine.submitBatch(
        {
          mode: 'GROUP_MAKEUP',
          teacherId: 'tch_1',
          classId: 'cls_1',
          slots: [{ lessonDate: '2026-12-07', slotStartAt: '18:00' }],
        },
        { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'INVALID_TIMESLOT_STATE' });
  });

  it('forbids a non-owner MONITOR from scheduling a group class while ADMIN is allowed', async () => {
    const { engine } = buildGroupEngine({
      classRecord: { id: 'cls_1', teacherProfileId: 'tch_1', monitorProfileId: 'mon_1' },
    });

    await expect(
      engine.submitBatch(
        {
          mode: 'GROUP_4W',
          teacherId: 'tch_1',
          classId: 'cls_1',
          slots: [{ lessonDate: '2026-12-07', slotStartAt: '18:00' }],
        },
        { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_other' }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_CROSS_MONITOR_ACTION' });

    const adminEngine = buildGroupEngine();
    const adminRes = await adminEngine.engine.submitBatch(
      {
        mode: 'GROUP_4W',
        teacherId: 'tch_1',
        classId: 'cls_1',
        slots: [{ lessonDate: '2026-12-07', slotStartAt: '18:00' }],
      },
      { accountId: 'acc_admin', role: 'ADMIN', monitorProfileId: null }
    );
    expect(adminRes.idempotent).toBe(false);
  });
});

describe('SchedulingEngineService.submitBatch server-side guards (P3a)', () => {
  const fixedNow = () => new Date('2026-12-01T02:00:00.000Z').getTime(); // 2026-12-01 10:00 UTC+8

  interface Build1v1Options {
    teacherCtx?: Partial<TeacherScheduleContext>;
    timeslotCount?: number;
    balance?: number;
    priceTierPoints?: number;
    insertOccupanciesError?: unknown;
    idempotencyResult?: {
      id: string;
      scheduledCount: number;
      remainingUnscheduledCount: number;
      slotSnapshotsJson: Array<{ timeslotId: string }>;
      replacedRenewalOrderId: string | null;
    } | null;
    notificationPort?: {
      notifyBatchScheduled: jest.Mock;
      notifyScheduleConflicts: jest.Mock;
    };
  }

  function build1v1Engine(opts: Build1v1Options = {}) {
    const { db, client } = createFakeDb();
    const scheduleBatchTaskMapper = {
      findByIdempotencyKey: jest.fn().mockResolvedValue(opts.idempotencyResult ?? null),
      insert: jest.fn().mockResolvedValue({ id: 'bat_new' }),
    };
    const timeslotMapper = {
      findStudent1v1Conflicts: jest.fn().mockResolvedValue([]),
      lockUnscheduled1v1ForScheduling: jest.fn().mockImplementation(
        async (_sid: string, _tier: number | null, limit: number) =>
          Array.from({ length: Math.min(limit, opts.timeslotCount ?? limit) }, (_, i) =>
            makeTimeslot({ id: `ts_${i + 1}`, status: 'UNSCHEDULED' })
          )
      ),
      lockUnscheduled1v1ForTempCrossTier: jest.fn().mockImplementation(
        async (_sid: string, _tier: number | null, limit: number) =>
          Array.from({ length: Math.min(limit, opts.timeslotCount ?? limit) }, (_, i) =>
            makeTimeslot({ id: `ts_${i + 1}`, status: 'UNSCHEDULED' })
          )
      ),
      markScheduled: jest.fn().mockResolvedValue(makeTimeslot()),
      countEffectiveByStudent: jest.fn().mockResolvedValue(opts.balance ?? 0),
    };
    const occupancyMapper = {
      findStudentHoldConflicts: jest.fn().mockResolvedValue([]),
      insertOccupanciesStrict:
        opts.insertOccupanciesError !== undefined
          ? jest.fn().mockRejectedValue(opts.insertOccupanciesError)
          : jest.fn().mockResolvedValue([]),
    };
    const entityStateLogMapper = { append: jest.fn() };
    const notificationPort = opts.notificationPort ?? {
      notifyBatchScheduled: jest.fn().mockResolvedValue(undefined),
      notifyScheduleConflicts: jest.fn().mockResolvedValue(undefined),
    };

    const engine = new SchedulingEngineService({
      db,
      scheduleBatchTaskMapper: scheduleBatchTaskMapper as never,
      studentProfileMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'stu_1' }),
        isOwnedByAccount: jest.fn().mockResolvedValue(true),
      } as never,
      slotOverrideMapper: {
        lockByTeacherSlots: jest.fn().mockImplementation(
          async (_tid: string, slots: Array<{ lessonDate: string; slotStartAt: string }>) =>
            slots.map((s) => ({ ...s, overrideType: 'TEMP_OPEN' }))
        ),
      } as never,
      classStudentMapper: {
        listActiveClassIdsByStudent: jest.fn().mockResolvedValue([]),
      } as never,
      occupancyMapper: occupancyMapper as never,
      timeslotMapper: timeslotMapper as never,
      entityStateLogMapper: entityStateLogMapper as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(makeTeacherCtx(opts.teacherCtx)),
      },
      notificationPort: notificationPort as never,
      now: fixedNow,
    });

    return {
      engine,
      scheduleBatchTaskMapper,
      timeslotMapper,
      occupancyMapper,
      entityStateLogMapper,
      notificationPort,
      client,
      db,
    };
  }

  it('blocks a non-owner MONITOR from FIXED_4W with no writes', async () => {
    const crossMonitor = build1v1Engine({
      teacherCtx: { monitorProfileId: 'mon_owner' },
    });
    await expect(
      crossMonitor.engine.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_1',
          studentProfileId: 'stu_1',
          slots: [{ lessonDate: '2026-12-07', slotStartAt: '09:00' }],
        },
        { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_other' }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_CROSS_MONITOR_FIXED' });
    expect(crossMonitor.scheduleBatchTaskMapper.insert).not.toHaveBeenCalled();
    expect(crossMonitor.timeslotMapper.markScheduled).not.toHaveBeenCalled();
  });

  it('rejects FIXED_4W when the selected price tier mismatches the teacher with no writes', async () => {
    const priceMismatch = build1v1Engine({
      teacherCtx: { currentPriceTierId: 'tier_18', currentPricePoints: 18 },
      priceTierPoints: 21,
    });
    await expect(
      priceMismatch.engine.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_1',
          studentProfileId: 'stu_1',
          priceTierPoints: 21,
          slots: [{ lessonDate: '2026-12-07', slotStartAt: '09:00' }],
        },
        { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'PRICE_TIER_MISMATCH' });
    expect(priceMismatch.scheduleBatchTaskMapper.insert).not.toHaveBeenCalled();
    expect(priceMismatch.timeslotMapper.markScheduled).not.toHaveBeenCalled();
  });

  it('rejects FIXED_4W when unscheduled timeslots are insufficient with no writes', async () => {
    const insufficient = build1v1Engine({ timeslotCount: 2 });
    await expect(
      insufficient.engine.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_1',
          studentProfileId: 'stu_1',
          slots: [
            { lessonDate: '2026-12-07', slotStartAt: '09:00' },
            { lessonDate: '2026-12-07', slotStartAt: '09:30' },
            { lessonDate: '2026-12-07', slotStartAt: '10:00' },
            { lessonDate: '2026-12-07', slotStartAt: '10:30' },
          ],
        },
        { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'INSUFFICIENT_UNSCHEDULED_TS' });
    expect(insufficient.timeslotMapper.markScheduled).not.toHaveBeenCalled();
    expect(insufficient.scheduleBatchTaskMapper.insert).not.toHaveBeenCalled();
  });

  it('enforces TEMP_1V1 booking window and continuity with OUTSIDE_BOOKING_WINDOW', async () => {
    const actor = { accountId: 'acc_mon', role: 'MONITOR' as const, monitorProfileId: 'mon_1' };
    const base = { mode: 'TEMP_1V1' as const, teacherId: 'tch_1', studentProfileId: 'stu_1' };

    // 5 slots exceed the 1..4 limit.
    await expect(
      build1v1Engine().engine.submitBatch(
        {
          ...base,
          slots: [
            { lessonDate: '2026-12-07', slotStartAt: '09:00' },
            { lessonDate: '2026-12-07', slotStartAt: '09:30' },
            { lessonDate: '2026-12-07', slotStartAt: '10:00' },
            { lessonDate: '2026-12-07', slotStartAt: '10:30' },
            { lessonDate: '2026-12-07', slotStartAt: '11:00' },
          ],
        },
        actor
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'OUTSIDE_BOOKING_WINDOW' });

    // Past same-day slot (09:00 < 10:00 fixedNow) is rejected with SLOT_EXPIRED.
    await expect(
      build1v1Engine().engine.submitBatch(
        { ...base, slots: [{ lessonDate: '2026-12-01', slotStartAt: '09:00' }] },
        actor
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'SLOT_EXPIRED',
      details: { lessonDate: '2026-12-01', slotStartAt: '09:00' },
    });

    // Parent cannot book same-day even for future slots (11:00 > 10:00 fixedNow).
    await expect(
      build1v1Engine().engine.submitBatch(
        { ...base, slots: [{ lessonDate: '2026-12-01', slotStartAt: '11:00' }] },
        { accountId: 'acc_par', role: 'PARENT' }
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'OUTSIDE_BOOKING_WINDOW' });

    // Parent +8 days is outside the 1..7 day window.
    await expect(
      build1v1Engine().engine.submitBatch(
        { ...base, slots: [{ lessonDate: '2026-12-09', slotStartAt: '09:00' }] },
        { accountId: 'acc_par', role: 'PARENT' }
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'OUTSIDE_BOOKING_WINDOW' });

    // Staff +15 days is outside the 0..14 day window.
    await expect(
      build1v1Engine().engine.submitBatch(
        { ...base, slots: [{ lessonDate: '2026-12-16', slotStartAt: '09:00' }] },
        actor
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'OUTSIDE_BOOKING_WINDOW' });

    // Staff +14 days is allowed within the 0..14 day window.
    await expect(
      build1v1Engine().engine.submitBatch(
        { ...base, slots: [{ lessonDate: '2026-12-15', slotStartAt: '09:00' }] },
        actor
      )
    ).resolves.toMatchObject({ scheduledCount: 1 });

    // Slots spanning two dates are not consecutive on one date.
    await expect(
      build1v1Engine().engine.submitBatch(
        {
          ...base,
          slots: [
            { lessonDate: '2026-12-07', slotStartAt: '09:00' },
            { lessonDate: '2026-12-08', slotStartAt: '09:00' },
          ],
        },
        actor
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'OUTSIDE_BOOKING_WINDOW' });

    // Non-adjacent slots on the same date are not consecutive.
    await expect(
      build1v1Engine().engine.submitBatch(
        {
          ...base,
          slots: [
            { lessonDate: '2026-12-07', slotStartAt: '09:00' },
            { lessonDate: '2026-12-07', slotStartAt: '10:00' },
          ],
        },
        actor
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'OUTSIDE_BOOKING_WINDOW' });
  });

  it('allows MONITOR and ADMIN same-day (diff=0) future TEMP_1V1 and quickBookWithTempOrder, rejecting past/started slots', async () => {
    const base = { mode: 'TEMP_1V1' as const, teacherId: 'tch_1', studentProfileId: 'stu_1' };

    // MONITOR books today 11:00 (> 10:00 fixedNow)
    const monRes = await build1v1Engine().engine.submitBatch(
      { ...base, slots: [{ lessonDate: '2026-12-01', slotStartAt: '11:00' }] },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(monRes.scheduledCount).toBe(1);

    // ADMIN books today 11:00 (> 10:00 fixedNow)
    const adminRes = await build1v1Engine().engine.submitBatch(
      { ...base, slots: [{ lessonDate: '2026-12-01', slotStartAt: '11:00' }] },
      { accountId: 'acc_adm', role: 'ADMIN' }
    );
    expect(adminRes.scheduledCount).toBe(1);

    // MONITOR exact start time (10:00 === 10:00 fixedNow) is rejected with SLOT_EXPIRED
    await expect(
      build1v1Engine().engine.submitBatch(
        { ...base, slots: [{ lessonDate: '2026-12-01', slotStartAt: '10:00' }] },
        { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'SLOT_EXPIRED',
      details: { lessonDate: '2026-12-01', slotStartAt: '10:00' },
    });

    // quickBookWithTempOrder same-day future (11:00) succeeds, past (09:00) rejects
    const { db } = createFakeDb();
    const qbEngine = new SchedulingEngineService({
      db,
      scheduleBatchTaskMapper: {
        findByIdempotencyKey: jest.fn().mockResolvedValue(null),
        insert: jest.fn().mockResolvedValue({ id: 'bat_qb_today' }),
      } as never,
      studentProfileMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'stu_1' }),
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
        markScheduled: jest.fn().mockResolvedValue(makeTimeslot()),
      } as never,
      entityStateLogMapper: { append: jest.fn() } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(makeTeacherCtx()),
      },
      orderDeductionPort: {
        checkActiveAutoRenewalOrders: jest.fn(),
        cancelOrderWithClient: jest.fn(),
        createPaidTempOrderAndMintTimeslots: jest.fn().mockResolvedValue({
          orderId: 'ord_today',
          timeslotIds: ['ts_today'],
          priceTierPoints: 100,
        }),
      },
      now: fixedNow,
    });

    const qbToday = await qbEngine.quickBookWithTempOrder(
      {
        studentProfileId: 'stu_1',
        teacherId: 'tch_1',
        lessonDate: '2026-12-01',
        slotStartAt: '14:00',
        count: 1,
        idempotencyKey: 'idem_qb_today_ok',
      },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(qbToday.orderId).toBe('ord_today');

    await expect(
      qbEngine.quickBookWithTempOrder(
        {
          studentProfileId: 'stu_1',
          teacherId: 'tch_1',
          lessonDate: '2026-12-01',
          slotStartAt: '09:00',
          count: 1,
          idempotencyKey: 'idem_qb_today_past',
        },
        { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'SLOT_EXPIRED',
      details: { lessonDate: '2026-12-01', slotStartAt: '09:00' },
    });
  });

  it('accepts 1..4 consecutive TEMP_1V1 slots', async () => {
    for (const count of [1, 2, 3, 4]) {
      const { engine, timeslotMapper } = build1v1Engine();
      const slots = Array.from({ length: count }, (_, i) => ({
        lessonDate: '2026-12-07',
        slotStartAt: TimeSlotClock.slotIndexToHm(18 + i),
      }));
      const res = await engine.submitBatch(
        {
          mode: 'TEMP_1V1',
          teacherId: 'tch_1',
          studentProfileId: 'stu_1',
          slots,
        },
        { accountId: 'acc_adm', role: 'ADMIN' }
      );
      expect(res.idempotent).toBe(false);
      expect(res.scheduledCount).toBe(count);
      expect(res.slotIds).toHaveLength(count);
      expect(timeslotMapper.markScheduled).toHaveBeenCalledTimes(count);
    }
  });

  it('returns an existing batch idempotently without re-scheduling or notifying', async () => {
    const existing = {
      id: 'bat_existing',
      scheduledCount: 2,
      remainingUnscheduledCount: 0,
      slotSnapshotsJson: [{ timeslotId: 'ts_a' }, { timeslotId: 'ts_b' }],
      replacedRenewalOrderId: null,
    };
    const { engine, scheduleBatchTaskMapper, timeslotMapper, notificationPort } =
      build1v1Engine();
    // First lookup (pre-transaction) misses; the in-transaction re-check hits the existing batch.
    scheduleBatchTaskMapper.findByIdempotencyKey = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(existing);

    const res = await engine.submitBatch(
      {
        mode: 'TEMP_1V1',
        teacherId: 'tch_1',
        studentProfileId: 'stu_1',
        idempotencyKey: 'idem_1',
        slots: [{ lessonDate: '2026-12-07', slotStartAt: '09:00' }],
      },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );

    expect(res.idempotent).toBe(true);
    expect(res.batchId).toBe('bat_existing');
    expect(res.slotIds).toEqual(['ts_a', 'ts_b']);
    expect(scheduleBatchTaskMapper.insert).not.toHaveBeenCalled();
    expect(timeslotMapper.markScheduled).not.toHaveBeenCalled();
    expect(notificationPort.notifyBatchScheduled).not.toHaveBeenCalled();
  });

  it('maps 23505 to SLOT_CONFLICT_DETECTED with zero batch/entity-log/notification side effects', async () => {
    const { engine, scheduleBatchTaskMapper, entityStateLogMapper, notificationPort } =
      build1v1Engine({ insertOccupanciesError: { code: '23505' } });

    await expect(
      engine.submitBatch(
        {
          mode: 'TEMP_1V1',
          teacherId: 'tch_1',
          studentProfileId: 'stu_1',
          slots: [{ lessonDate: '2026-12-07', slotStartAt: '09:00' }],
        },
        { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'SLOT_CONFLICT_DETECTED' });
    expect(scheduleBatchTaskMapper.insert).not.toHaveBeenCalled();
    expect(entityStateLogMapper.append).not.toHaveBeenCalled();
    expect(notificationPort.notifyBatchScheduled).not.toHaveBeenCalled();
  });

  it('partially schedules a 4-week batch leaving the remaining balance unscheduled', async () => {
    const { engine, scheduleBatchTaskMapper, timeslotMapper } = build1v1Engine({ balance: 4 });

    const res = await engine.submitBatch(
      {
        mode: 'FIXED_4W',
        teacherId: 'tch_1',
        studentProfileId: 'stu_1',
        slots: [
          { lessonDate: '2026-12-07', slotStartAt: '09:00' },
          { lessonDate: '2026-12-07', slotStartAt: '09:30' },
          { lessonDate: '2026-12-07', slotStartAt: '10:00' },
        ],
      },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );

    expect(res.scheduledCount).toBe(3);
    expect(res.remainingUnscheduledCount).toBe(1);
    expect(res.slotIds).toHaveLength(3);
    expect(timeslotMapper.markScheduled).toHaveBeenCalledTimes(3);

    const insertArg = scheduleBatchTaskMapper.insert.mock.calls[0][0] as {
      scheduledCount: number;
      slotSnapshotsJson: unknown[];
    };
    expect(insertArg.scheduledCount).toBe(3);
    expect(insertArg.slotSnapshotsJson).toHaveLength(3);
  });

  it('schedules a GROUP_MAKEUP slot as one 60m lesson with two 30m occupancies and syncs first_scheduled_at', async () => {
    const { db, client } = createFakeDb();
    const occupancyMapper = {
      findStudentHoldConflicts: jest.fn().mockResolvedValue([]),
      insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
    };
    const classSchedulePort = { syncFirstScheduledAt: jest.fn().mockResolvedValue(new Date()) };
    const engine = new SchedulingEngineService({
      db,
      scheduleBatchTaskMapper: {
        findByIdempotencyKey: jest.fn().mockResolvedValue(null),
        insert: jest.fn().mockResolvedValue({ id: 'bat_new' }),
      } as never,
      classMapper: {
        findByIdForShare: jest.fn().mockResolvedValue({
          id: 'cls_1',
          teacherProfileId: 'tch_1',
          monitorProfileId: 'mon_1',
        }),
      } as never,
      classStudentMapper: {
        listByClassId: jest.fn().mockResolvedValue([{ studentProfileId: 'stu_1' }]),
        listActiveClassIdsByStudent: jest.fn().mockResolvedValue([]),
      } as never,
      studentProfileMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'stu_1' }),
      } as never,
      slotOverrideMapper: {
        lockByTeacherSlots: jest.fn().mockImplementation(
          async (_tid: string, slots: Array<{ lessonDate: string; slotStartAt: string }>) =>
            slots.map((s) => ({ ...s, overrideType: 'TEMP_OPEN' }))
        ),
      } as never,
      timeslotMapper: {
        findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([]),
        findStudent1v1Conflicts: jest.fn().mockResolvedValue([]),
        lockUnscheduledGroupByClassLimit: jest.fn().mockResolvedValue([
          makeTimeslot({ id: 'ts_g1', slotKind: 'GROUP', classId: 'cls_1', status: 'UNSCHEDULED' }),
        ]),
        markScheduled: jest.fn().mockResolvedValue(makeTimeslot({ id: 'ts_g1' })),
      } as never,
      occupancyMapper: occupancyMapper as never,
      entityStateLogMapper: { append: jest.fn() } as never,
      classSchedulePort,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(makeTeacherCtx()),
      },
      now: fixedNow,
    });

    const res = await engine.submitBatch(
      {
        mode: 'GROUP_MAKEUP',
        teacherId: 'tch_1',
        classId: 'cls_1',
        slots: [{ lessonDate: '2026-12-07', slotStartAt: '18:00' }],
      },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );

    expect(res.scheduledCount).toBe(1);
    const occupancyArg = occupancyMapper.insertOccupanciesStrict.mock.calls[0][0] as unknown[];
    expect(occupancyArg).toHaveLength(2);
    expect(classSchedulePort.syncFirstScheduledAt).toHaveBeenCalledWith(client, 'cls_1');
  });

  it('notifies the responsible monitor of a cross-group TEMP_1V1 booking (AC-3D-24)', async () => {
    // Cross-group: MONITOR mon_A books a teacher owned by mon_B.
    const crossGroup = build1v1Engine({
      teacherCtx: { monitorProfileId: 'mon_B' },
    });
    const crossRes = await crossGroup.engine.submitBatch(
      {
        mode: 'TEMP_1V1',
        teacherId: 'tch_1',
        studentProfileId: 'stu_1',
        slots: [{ lessonDate: '2026-12-07', slotStartAt: '09:00' }],
      },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_A' }
    );
    expect(crossRes.idempotent).toBe(false);
    expect(crossGroup.notificationPort.notifyBatchScheduled).toHaveBeenCalledTimes(1);
    expect(crossGroup.notificationPort.notifyBatchScheduled.mock.calls[0][0]).toMatchObject({
      crossGroup: true,
      targetMonitorProfileId: 'mon_B',
    });

    // Own-group MONITOR: no cross-group flag.
    const ownGroup = build1v1Engine({
      teacherCtx: { monitorProfileId: 'mon_B' },
    });
    await ownGroup.engine.submitBatch(
      {
        mode: 'TEMP_1V1',
        teacherId: 'tch_1',
        studentProfileId: 'stu_1',
        slots: [{ lessonDate: '2026-12-07', slotStartAt: '09:00' }],
      },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_B' }
    );
    expect(ownGroup.notificationPort.notifyBatchScheduled.mock.calls[0][0]).toMatchObject({
      crossGroup: false,
      targetMonitorProfileId: 'mon_B',
    });

    // ADMIN: cross-group flag is true when target teacher has an assigned monitor.
    const admin = build1v1Engine({
      teacherCtx: { monitorProfileId: 'mon_B' },
    });
    await admin.engine.submitBatch(
      {
        mode: 'TEMP_1V1',
        teacherId: 'tch_1',
        studentProfileId: 'stu_1',
        slots: [{ lessonDate: '2026-12-07', slotStartAt: '09:00' }],
      },
      { accountId: 'acc_adm', role: 'ADMIN' }
    );
    expect(admin.notificationPort.notifyBatchScheduled.mock.calls[0][0]).toMatchObject({
      crossGroup: true,
      targetMonitorProfileId: 'mon_B',
    });
  });

  it('writes CLASS entity_state_log for GROUP_MAKEUP and forwards replacedRenewalOrderId, firstLessonStartAtMs, and conflict slot details', async () => {
    const { db } = createFakeDb();
    const entityStateLogMapper = { append: jest.fn().mockResolvedValue(undefined) };
    const notificationPort = {
      notifyBatchScheduled: jest.fn().mockResolvedValue(undefined),
      notifyScheduleConflicts: jest.fn().mockResolvedValue(undefined),
    };

    // 1) GROUP_MAKEUP writes CLASS log + passes firstLessonStartAtMs
    const groupMakeupEngine = new SchedulingEngineService({
      db,
      scheduleBatchTaskMapper: {
        findByIdempotencyKey: jest.fn().mockResolvedValue(null),
        insert: jest.fn().mockResolvedValue({ id: 'bat_gm' }),
      } as never,
      classMapper: {
        findByIdForShare: jest.fn().mockResolvedValue({
          id: 'cls_1',
          teacherProfileId: 'tch_1',
          monitorProfileId: 'mon_1',
        }),
      } as never,
      classStudentMapper: {
        listByClassId: jest.fn().mockResolvedValue([{ studentProfileId: 'stu_1' }]),
        listActiveClassIdsByStudent: jest.fn().mockResolvedValue(['cls_1']),
      } as never,
      studentProfileMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'stu_1' }),
      } as never,
      slotOverrideMapper: {
        lockByTeacherSlots: jest.fn().mockResolvedValue([
          { lessonDate: '2026-12-07', slotStartAt: '18:00', overrideType: 'TEMP_OPEN' },
          { lessonDate: '2026-12-07', slotStartAt: '18:30', overrideType: 'TEMP_OPEN' },
        ]),
      } as never,
      timeslotMapper: {
        findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([]),
        findStudent1v1Conflicts: jest.fn().mockResolvedValue([
          {
            id: 'ts_1v1',
            originalTeacherId: 'tch_9',
            currentTeacherId: 'tch_9',
            lessonDate: '2026-12-07',
            slotStartAt: '18:00',
          },
        ]),
        lockUnscheduledGroupByClassLimit: jest.fn().mockResolvedValue([makeTimeslot({ id: 'ts_gm_1', slotKind: 'GROUP' })]),
        markScheduled: jest.fn().mockResolvedValue(undefined),
      } as never,
      occupancyMapper: {
        findStudentHoldConflicts: jest.fn().mockResolvedValue([]),
        insertOccupanciesStrict: jest.fn().mockResolvedValue(undefined),
      } as never,
      entityStateLogMapper: entityStateLogMapper as never,
      classSchedulePort: { syncFirstScheduledAt: jest.fn().mockResolvedValue(new Date()) },
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(makeTeacherCtx({ monitorProfileId: 'mon_1' })),
      },
      teacherOwnershipPort: {
        getTeacherOwnership: jest.fn().mockResolvedValue({
          teacherId: 'tch_9',
          monitorProfileId: 'mon_9',
          status: 'ACTIVE',
          resignationDate: null,
        }),
      } as never,
      notificationPort: notificationPort as never,
      now: fixedNow,
    });

    const gmResult = await groupMakeupEngine.submitBatch(
      {
        mode: 'GROUP_MAKEUP',
        teacherId: 'tch_1',
        classId: 'cls_1',
        slots: [{ lessonDate: '2026-12-07', slotStartAt: '18:00' }],
      },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );

    expect(entityStateLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'CLASS',
        entityId: 'cls_1',
        toStatus: 'GROUP_MAKEUP_SCHEDULED',
        actorAccountId: 'acc_mon',
        reason: 'GROUP_MAKEUP_SCHEDULED',
        contextJson: expect.objectContaining({
          action: 'GROUP_MAKEUP_SCHEDULED',
          batchId: gmResult.batchId,
          timeslotIds: ['ts_gm_1'],
          scheduledCount: 1,
          remainingUnscheduledCount: 0,
        }),
      }),
      expect.anything()
    );

    const expectedFirstMs = TimeSlotClock.computeSlot30m('2026-12-07', '18:00').lessonStartAt.getTime();
    expect(notificationPort.notifyBatchScheduled).toHaveBeenCalledWith(
      expect.objectContaining({
        batchId: gmResult.batchId,
        mode: 'GROUP_MAKEUP',
        classId: 'cls_1',
        actorAccountId: 'acc_mon',
        replacedRenewalOrderId: null,
        firstLessonStartAtMs: expectedFirstMs,
      })
    );
    expect(notificationPort.notifyScheduleConflicts).toHaveBeenCalledWith(
      expect.objectContaining({
        classId: 'cls_1',
        batchId: gmResult.batchId,
        firstLessonStartAtMs: expectedFirstMs,
        conflicts: [
          {
            studentProfileId: 'stu_1',
            conflictType: '1V1',
            lessonDate: '2026-12-07',
            slotStartAt: '18:00',
          },
        ],
      })
    );

    // 2) FIXED_4W passes replacedRenewalOrderId + firstLessonStartAtMs to notifyBatchScheduled
    const fixedNotificationPort = {
      notifyBatchScheduled: jest.fn().mockResolvedValue(undefined),
      notifyScheduleConflicts: jest.fn().mockResolvedValue(undefined),
    };
    const fixedEngine = new SchedulingEngineService({
      db,
      scheduleBatchTaskMapper: {
        findByIdempotencyKey: jest.fn().mockResolvedValue(null),
        insert: jest.fn().mockResolvedValue({ id: 'bat_fx' }),
      } as never,
      classStudentMapper: {
        listActiveClassIdsByStudent: jest.fn().mockResolvedValue([]),
      } as never,
      studentProfileMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'stu_1' }),
      } as never,
      slotOverrideMapper: {
        lockByTeacherSlots: jest.fn().mockResolvedValue([
          { lessonDate: '2026-12-07', slotStartAt: '09:00', overrideType: 'TEMP_OPEN' },
        ]),
      } as never,
      timeslotMapper: {
        findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([]),
        findStudent1v1Conflicts: jest.fn().mockResolvedValue([]),
        findStudentGroupConflicts: jest.fn().mockResolvedValue([]),
        lockUnscheduled1v1ForScheduling: jest
          .fn()
          .mockResolvedValue([makeTimeslot({ id: 'ts_fx_1', slotKind: 'ONE_ON_ONE' })]),
        markScheduled: jest.fn().mockResolvedValue(undefined),
        countEffectiveByStudent: jest.fn().mockResolvedValue(4),
      } as never,
      occupancyMapper: {
        findStudentHoldConflicts: jest.fn().mockResolvedValue([]),
        insertOccupanciesStrict: jest.fn().mockResolvedValue(undefined),
      } as never,
      entityStateLogMapper: { append: jest.fn().mockResolvedValue(undefined) } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(makeTeacherCtx({ monitorProfileId: 'mon_1' })),
      },
      orderDeductionPort: {
        checkActiveAutoRenewalOrders: jest.fn().mockResolvedValue({
          hasProofPendingOrder: false,
          pendingOrderIds: ['ord_ren_1'],
        }),
        cancelOrderWithClient: jest.fn().mockResolvedValue(undefined),
        createPaidTempOrderAndMintTimeslots: jest.fn(),
      },
      notificationPort: fixedNotificationPort as never,
      now: fixedNow,
    });

    await fixedEngine.submitBatch(
      {
        mode: 'FIXED_4W',
        teacherId: 'tch_1',
        studentProfileId: 'stu_1',
        slots: [{ lessonDate: '2026-12-07', slotStartAt: '09:00' }],
      },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );

    expect(fixedNotificationPort.notifyBatchScheduled).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'FIXED_4W',
        replacedRenewalOrderId: 'ord_ren_1',
        firstLessonStartAtMs: TimeSlotClock.computeSlot30m('2026-12-07', '09:00').lessonStartAt.getTime(),
      })
    );

    // 3) quickBookWithTempOrder for ADMIN sets crossGroup=true and passes firstLessonStartAtMs + full metadata
    const qbNotificationPort = {
      notifyBatchScheduled: jest.fn().mockResolvedValue(undefined),
      notifyScheduleConflicts: jest.fn().mockResolvedValue(undefined),
    };
    const qbAdminEngine = new SchedulingEngineService({
      db,
      scheduleBatchTaskMapper: {
        findByIdempotencyKey: jest.fn().mockResolvedValue(null),
        insert: jest.fn().mockResolvedValue({ id: 'bat_qb_adm' }),
      } as never,
      studentProfileMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'stu_1' }),
      } as never,
      slotOverrideMapper: {
        lockByTeacherSlots: jest.fn().mockResolvedValue([]),
      } as never,
      classStudentMapper: {
        listActiveClassIdsByStudent: jest.fn().mockResolvedValue([]),
      } as never,
      timeslotMapper: {
        findStudent1v1Conflicts: jest.fn().mockResolvedValue([]),
        markScheduled: jest.fn().mockResolvedValue(undefined),
      } as never,
      occupancyMapper: {
        findStudentHoldConflicts: jest.fn().mockResolvedValue([]),
        insertOccupanciesStrict: jest.fn().mockResolvedValue(undefined),
      } as never,
      entityStateLogMapper: { append: jest.fn().mockResolvedValue(undefined) } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(makeTeacherCtx({ monitorProfileId: 'mon_B' })),
      },
      orderDeductionPort: {
        checkActiveAutoRenewalOrders: jest.fn(),
        cancelOrderWithClient: jest.fn(),
        createPaidTempOrderAndMintTimeslots: jest.fn().mockResolvedValue({
          orderId: 'ord_qb_adm',
          timeslotIds: ['ts_qb_1'],
          priceTierPoints: 100,
        }),
      },
      notificationPort: qbNotificationPort as never,
      now: fixedNow,
    });

    const qbAdmRes = await qbAdminEngine.quickBookWithTempOrder(
      {
        studentProfileId: 'stu_1',
        teacherId: 'tch_1',
        lessonDate: '2026-12-02',
        slotStartAt: '09:00',
        count: 1,
        idempotencyKey: 'idem_qb_adm',
      },
      { accountId: 'acc_adm', role: 'ADMIN' }
    );

    expect(qbAdmRes.crossGroup).toBe(true);
    expect(qbNotificationPort.notifyBatchScheduled).toHaveBeenCalledWith({
      teacherId: 'tch_1',
      batchId: qbAdmRes.batchId,
      mode: 'QUICK_BOOK_ORDER',
      scheduledCount: 1,
      crossGroup: true,
      targetMonitorProfileId: 'mon_B',
      actorAccountId: 'acc_adm',
      actorName: 'acc_adm',
      studentProfileId: 'stu_1',
      slotSummary: '2026-12-02 09:00-09:30',
      classId: null,
      replacedRenewalOrderId: null,
      firstLessonStartAtMs: TimeSlotClock.computeSlot30m('2026-12-02', '09:00').lessonStartAt.getTime(),
    });
  });

  it('still returns the committed result when the post-commit notification throws', async () => {
    const { engine, notificationPort } = build1v1Engine({
      notificationPort: {
        notifyBatchScheduled: jest.fn().mockRejectedValue(new Error('notify down')),
        notifyScheduleConflicts: jest.fn().mockResolvedValue(undefined),
      },
    });

    const res = await engine.submitBatch(
      {
        mode: 'TEMP_1V1',
        teacherId: 'tch_1',
        studentProfileId: 'stu_1',
        slots: [{ lessonDate: '2026-12-07', slotStartAt: '09:00' }],
      },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );

    expect(res.idempotent).toBe(false);
    expect(res.scheduledCount).toBe(1);
    expect(notificationPort.notifyBatchScheduled).toHaveBeenCalledTimes(1);
  });
});

describe('TeacherScheduleQueryAdapter', () => {
  it('loads schedule context with currentPricePoints, pendingPriceSchedule, and weeklyTemplate', async () => {
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'tch_1',
        displayName: 'Teacher Alice',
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
      displayName: 'Teacher Alice',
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
      findStudent1v1Conflicts: jest.fn().mockImplementation(async (sid: string) =>
        sid === 'stu_1v1'
          ? [{ id: 'ts_1v1', originalTeacherId: 'tch_1', currentTeacherId: 'tch_1' }]
          : []
      ),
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
      findStudentHoldConflicts: jest.fn().mockImplementation(async (sid: string) =>
        sid === 'stu_hold' ? [{ teacherId: 'tch_2' }] : []
      ),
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
        tiersByPrice: [],
        contactPhoneLast4: null,
        lastPaid1v1HolderMonitorName: null,
        isCrossMonitorLastHolder: false,
      },
      {
        id: 'stu_hold',
        nickname: 'AliHold',
        status: 'ACTIVE',
        availableLessonCount: 0,
        hasSlotConflict: true,
        tiersByPrice: [],
        contactPhoneLast4: null,
        lastPaid1v1HolderMonitorName: null,
        isCrossMonitorLastHolder: false,
      },
      {
        id: 'stu_grp',
        nickname: 'AliGrp',
        status: 'ACTIVE',
        availableLessonCount: 0,
        hasSlotConflict: true,
        tiersByPrice: [],
        contactPhoneLast4: null,
        lastPaid1v1HolderMonitorName: null,
        isCrossMonitorLastHolder: false,
      },
      {
        id: 'stu_ok',
        nickname: 'AliOk',
        status: 'UNBOUND',
        availableLessonCount: 4,
        hasSlotConflict: false,
        tiersByPrice: [],
        contactPhoneLast4: null,
        lastPaid1v1HolderMonitorName: null,
        isCrossMonitorLastHolder: false,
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

describe('M3D Availability Board Mappers, Calendar teacherMeta & AvailabilityBoardService', () => {
  it('TimeslotMapper batch aggregates unscheduled 1v1 tier summaries and group class counts via DI mockDb', async () => {
    const executeQuery = jest.fn();
    const mockDb = { executeQuery, getOne: jest.fn() } as unknown as DatabaseService;
    const mapper = new TimeslotMapper(mockDb);

    expect(await mapper.listUnscheduledTierSummariesByStudents([])).toEqual(new Map());
    expect(await mapper.countUnscheduledByClasses([])).toEqual(new Map());
    expect(executeQuery).not.toHaveBeenCalled();

    executeQuery.mockResolvedValueOnce([
      { student_profile_id: 'stu_1', price_tier_points: 18, cnt: 3 },
      { student_profile_id: 'stu_1', price_tier_points: 24, cnt: 2 },
      { student_profile_id: 'stu_2', price_tier_points: 18, cnt: 1 },
    ]);
    const tierMap = await mapper.listUnscheduledTierSummariesByStudents(['stu_1', 'stu_2']);
    expect(executeQuery).toHaveBeenCalledTimes(1);
    expect(executeQuery.mock.calls[0][0]).toContain('FROM dream.timeslots');
    expect(executeQuery.mock.calls[0][0]).toContain("status = 'UNSCHEDULED'");
    expect(executeQuery.mock.calls[0][0]).toContain("slot_kind = 'ONE_ON_ONE'");
    expect(tierMap.get('stu_1')).toEqual({ 18: 3, 24: 2 });
    expect(tierMap.get('stu_2')).toEqual({ 18: 1 });

    executeQuery.mockResolvedValueOnce([
      { class_id: 'cls_1', cnt: 6 },
      { class_id: 'cls_2', cnt: 2 },
    ]);
    const classCounts = await mapper.countUnscheduledByClasses(['cls_1', 'cls_2']);
    expect(executeQuery).toHaveBeenCalledTimes(2);
    expect(executeQuery.mock.calls[1][0]).toContain('FROM dream.timeslots');
    expect(executeQuery.mock.calls[1][0]).toContain("slot_kind = 'GROUP'");
    expect(classCounts.get('cls_1')).toBe(6);
    expect(classCounts.get('cls_2')).toBe(2);
  });

  it('TimeslotMapper.findStudent1v1Conflicts and TeacherSlotOccupancyMapper.findStudentHoldConflicts short-circuit on empty slots and pass UNNEST date/time arrays', async () => {
    const executeQuery = jest.fn();
    const mockDb = { executeQuery, getOne: jest.fn() } as unknown as DatabaseService;

    const tsMapper = new TimeslotMapper(mockDb);
    expect(await tsMapper.findStudent1v1Conflicts('stu_1', [])).toEqual([]);
    expect(executeQuery).not.toHaveBeenCalled();

    const occMapper = new TeacherSlotOccupancyMapper(mockDb);
    expect(await occMapper.findStudentHoldConflicts('stu_1', [])).toEqual([]);
    expect(executeQuery).not.toHaveBeenCalled();

    executeQuery.mockResolvedValueOnce([
      {
        id: 'ts_x',
        slot_kind: 'ONE_ON_ONE',
        status: 'SCHEDULED',
        order_id: 'ord_1',
        student_profile_id: 'stu_1',
        class_id: null,
        holder_account_id: 'acc_h',
        price_tier_points: 100,
        extra_prep_fee_points: 0,
        total_points: 100,
        schedule_kind: 'FIXED',
        cancelled_reason: null,
        lesson_date: '2026-12-08',
        slot_start_at: '09:00',
        slot_end_at: '09:30',
        lesson_start_at: new Date('2026-12-08T01:00:00.000Z'),
        lesson_end_at: new Date('2026-12-08T01:30:00.000Z'),
        original_teacher_id: 'tch_1',
        current_teacher_id: 'tch_1',
        actual_student_profile_id: 'stu_1',
        leave_state: 'NONE',
        schedule_batch_id: 'bat_1',
        completed_at: null,
        transfer_note: null,
        handover_transfer_order_id: null,
        created_at: new Date('2026-12-01T00:00:00.000Z'),
        updated_at: new Date('2026-12-01T00:00:00.000Z'),
      },
    ]);
    const tsConflicts = await tsMapper.findStudent1v1Conflicts('stu_1', [
      { lessonDate: '2026-12-08', slotStartAt: '09:00' },
    ]);
    expect(executeQuery).toHaveBeenCalledTimes(1);
    expect(executeQuery.mock.calls[0][0]).toContain('FROM dream.timeslots');
    expect(executeQuery.mock.calls[0][0]).toContain('UNNEST($2::date[], $3::time[])');
    expect(executeQuery.mock.calls[0][1]).toEqual(['stu_1', ['2026-12-08'], ['09:00']]);
    expect(tsConflicts).toHaveLength(1);
    expect(tsConflicts[0].id).toBe('ts_x');
    expect(tsConflicts[0].currentTeacherId).toBe('tch_1');

    executeQuery.mockResolvedValueOnce([
      {
        id: 'occ_x',
        teacher_id: 'tch_2',
        lesson_date: '2026-12-08',
        slot_start_at: '09:00',
        slot_end_at: '09:30',
        lesson_start_at: new Date('2026-12-08T01:00:00.000Z'),
        lesson_end_at: new Date('2026-12-08T01:30:00.000Z'),
        occupancy_kind: 'RENEWAL_HOLD',
        timeslot_id: null,
        renewal_order_id: 'ord_ren',
        hold_student_profile_id: 'stu_1',
        hold_class_id: null,
        created_at: new Date('2026-12-01T00:00:00.000Z'),
        updated_at: new Date('2026-12-01T00:00:00.000Z'),
      },
    ]);
    const holdConflicts = await occMapper.findStudentHoldConflicts('stu_1', [
      { lessonDate: '2026-12-08', slotStartAt: '09:00' },
    ]);
    expect(executeQuery).toHaveBeenCalledTimes(2);
    expect(executeQuery.mock.calls[1][0]).toContain('FROM dream.teacher_slot_occupancies');
    expect(executeQuery.mock.calls[1][0]).toContain("occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')");
    expect(executeQuery.mock.calls[1][0]).toContain('UNNEST($2::date[], $3::time[])');
    expect(executeQuery.mock.calls[1][1]).toEqual(['stu_1', ['2026-12-08'], ['09:00']]);
    expect(holdConflicts).toHaveLength(1);
    expect(holdConflicts[0].teacherId).toBe('tch_2');
  });

  it('StudentProfileMapper availability methods project zero PII and enforce prefix/monitor scopes via DI mockDb', async () => {
    const executeQuery = jest.fn();
    const mockDb = { executeQuery, getOne: jest.fn() } as unknown as DatabaseService;
    const mapper = new StudentProfileMapper(mockDb);

    // < 3 chars returns [] without querying DB
    expect(await mapper.searchAvailabilityCandidatesByNickname('ab', null)).toEqual([]);
    expect(executeQuery).not.toHaveBeenCalled();

    executeQuery.mockResolvedValueOnce([
      {
        id: 'stu_a',
        nickname: 'Alpha01',
        status: 'ACTIVE',
        trial_owner_monitor_id: null,
        preferred_schedule_slots: [{ weekday: 1, startTime: '09:00', endTime: '10:00' }],
      },
    ]);
    const allRes = await mapper.listAllActiveOrUnboundForAvailability();
    expect(executeQuery.mock.calls[0][0]).toContain('FROM dream.student_profiles');
    expect(executeQuery.mock.calls[0][0]).not.toContain('real_name');
    expect(executeQuery.mock.calls[0][0]).not.toContain('contact_info');
    expect(executeQuery.mock.calls[0][0]).not.toContain('trial_contact');
    expect(allRes).toEqual([
      {
        id: 'stu_a',
        nickname: 'Alpha01',
        status: 'ACTIVE',
        trialOwnerMonitorId: null,
        preferredScheduleSlots: [{ weekday: 1, startTime: '09:00', endTime: '10:00' }],
      },
    ]);

    executeQuery.mockResolvedValueOnce([
      {
        id: 'stu_b',
        nickname: 'Beta01',
        status: 'UNBOUND',
        trial_owner_monitor_id: 'mon_1',
        preferred_schedule_slots: [],
      },
    ]);
    const dynRes = await mapper.listDynamicForMonitorAvailability('mon_1', 'acc_mon_1');
    expect(executeQuery.mock.calls[1][0]).toContain('dream.timeslots');
    expect(executeQuery.mock.calls[1][0]).toContain('dream.teacher_profiles');
    expect(executeQuery.mock.calls[1][1]).toEqual(['mon_1', 'acc_mon_1']);
    expect(dynRes[0].trialOwnerMonitorId).toBe('mon_1');

    executeQuery.mockResolvedValueOnce([]);
    await mapper.searchAvailabilityCandidatesByNickname(' Al%_\\ ', 'mon_1', 25);
    expect(executeQuery.mock.calls[2][0]).toContain('trial_owner_monitor_id = $3');
    expect(executeQuery.mock.calls[2][1]).toEqual(['Al\\%\\_\\\\', 10, 'mon_1']);
  });

  it('CalendarGridService.getTeacherWeekGrid enriches teacherMeta from TeacherScheduleContext', async () => {
    const service = new CalendarGridService({
      timeslotMapper: { findTeacherLessonsInRange: jest.fn().mockResolvedValue([]) } as never,
      occupancyMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      slotOverrideMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(
          makeTeacherCtx({
            teacherId: 'tch_meta',
            displayName: 'Teacher Meta',
            currentPricePoints: 24,
            monitorProfileId: 'mon_9',
          })
        ),
      },
      now: () => new Date('2026-12-01T02:00:00.000Z').getTime(),
    });

    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_meta', cycleOffset: 0, weekIndex: 4, anchorDate: '2026-11-09' },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_9' }
    );
    expect(grid.teacherMeta).toEqual({
      teacherId: 'tch_meta',
      displayName: 'Teacher Meta',
      priceTierPoints: 24,
      monitorProfileId: 'mon_9',
      status: 'ACTIVE',
    });
  });

  it('AvailabilityBoardService enforces past and expired today cutoff, calculates weeklyCapacity/weeklyBookedCount/taughtBefore, and sorts deterministically', async () => {
    // 2026-12-07 10:00 UTC+8 (Monday)
    const fixedNow = () => new Date('2026-12-07T02:00:00.000Z').getTime();

    const teacherProfileMapper = {
      findAllWithDetails: jest.fn().mockResolvedValue([
        {
          id: 'tch_1',
          displayName: 'Teacher One',
          monitorProfileId: 'mon_1',
          priceTierPoints: 18,
          status: 'ACTIVE',
          resignationDate: null,
        },
        {
          id: 'tch_2',
          displayName: 'Teacher Two',
          monitorProfileId: 'mon_1',
          priceTierPoints: 18,
          status: 'ACTIVE',
          resignationDate: '2026-12-09',
        },
        {
          id: 'tch_inactive',
          displayName: 'Teacher Inactive',
          monitorProfileId: 'mon_1',
          priceTierPoints: 18,
          status: 'ON_LEAVE',
          resignationDate: null,
        },
      ]),
    };

    const teacherWeeklyTemplateMapper = {
      findByTeacherId: jest.fn().mockImplementation(async (id: string) => ({
        teacherProfileId: id,
        slotsByDay: {
          '1': ['09:00', '09:30'], // 2026-12-07 (today -> cutoff!)
          '2': id === 'tch_1' ? ['10:00'] : ['10:00', '10:30', '11:00'], // 2026-12-08 (tomorrow)
          '3': ['14:00'], // 2026-12-09 (tch_2 resigned)
          '4': [],
          '5': [],
          '6': [],
          '7': [],
        },
      })),
    };

    const slotOverrideMapper = {
      findByTeacherInRange: jest.fn().mockImplementation(async (id: string) =>
        id === 'tch_1'
          ? [
              {
                teacherId: 'tch_1',
                lessonDate: '2026-12-08',
                slotStartAt: '15:00',
                overrideType: 'TEMP_OPEN',
              },
            ]
          : []
      ),
    };

    const occupancyMapper = {
      findByTeacherInRange: jest.fn().mockResolvedValue([]),
    };

    const timeslotMapper = {
      countWeeklyBookedByTeachers: jest.fn().mockResolvedValue(
        new Map<string, number>([
          ['tch_1', 2],
          ['tch_2', 1],
        ])
      ),
      findTaughtBeforeTeacherIds: jest.fn().mockResolvedValue(new Set<string>(['tch_1'])),
      findTeacherLessonsInRange: jest.fn().mockImplementation(async (id: string) =>
        id === 'tch_2'
          ? [
              {
                id: 'ts_booked',
                slotKind: 'ONE_ON_ONE',
                lessonDate: '2026-12-08',
                slotStartAt: '10:00',
              },
            ]
          : []
      ),
    };

    const studentProfileMapper = {
      isOwnedByAccount: jest.fn().mockResolvedValue(false),
    };

    const teacherPriceScheduleMapper = {
      findAllPending: jest.fn().mockResolvedValue([]),
    };

    const service = new AvailabilityBoardService({
      teacherProfileMapper: teacherProfileMapper as never,
      teacherPriceScheduleMapper: teacherPriceScheduleMapper as never,
      teacherWeeklyTemplateMapper: teacherWeeklyTemplateMapper as never,
      slotOverrideMapper: slotOverrideMapper as never,
      occupancyMapper: occupancyMapper as never,
      timeslotMapper: timeslotMapper as never,
      studentProfileMapper: studentProfileMapper as never,
      now: fixedNow,
    });

    await expect(
      service.getAvailabilityBoard(
        { dateFrom: '2026-12-07', dateTo: '2026-12-09' },
        { accountId: 'acc_t1', role: 'TEACHER', teacherProfileId: 'tch_1' }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });

    await expect(
      service.getAvailabilityBoard(
        { studentProfileId: 'stu_other' },
        { accountId: 'acc_p1', role: 'PARENT' }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });

    await expect(
      service.getAvailabilityBoard(
        { dateFrom: '2026-12-09', dateTo: '2026-12-07' },
        { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'INVALID_DATE_RANGE' });

    const board = await service.getAvailabilityBoard(
      { studentProfileId: 'stu_1', dateFrom: '2026-12-07', dateTo: '2026-12-09', priceTier: 18 },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );

    expect(board.teachers).toHaveLength(2);
    // tch_1 sorted first because taughtBefore=true even though tch_2 may have same openSlotCount
    expect(board.teachers[0].teacherId).toBe('tch_1');
    expect(board.teachers[0].taughtBefore).toBe(true);
    expect(board.teachers[0].weeklyBookedCount).toBe(2);
    // 2026-12-07 (2 template) + 2026-12-08 (1 template + 1 TEMP_OPEN) + 2026-12-09 (1 template) = 5
    expect(board.teachers[0].weeklyCapacity).toBe(5);
    // Today 2026-12-07 is [] because 09:00/09:30 are expired at 10:00
    expect(board.teachers[0].availableByDate['2026-12-07']).toEqual([]);
    expect(board.teachers[0].availableByDate['2026-12-08']).toEqual(['10:00', '15:00']);
    expect(board.teachers[0].availableByDate['2026-12-09']).toEqual(['14:00']);
    expect(board.teachers[0].openSlotCount).toBe(3);

    expect(board.teachers[1].teacherId).toBe('tch_2');
    expect(board.teachers[1].taughtBefore).toBe(false);
    expect(board.teachers[1].weeklyBookedCount).toBe(1);
    expect(board.teachers[1].availableByDate['2026-12-07']).toEqual([]);
    expect(board.teachers[1].availableByDate['2026-12-08']).toEqual(['10:30', '11:00']);
    expect(board.teachers[1].availableByDate['2026-12-09']).toEqual([]);
    expect(board.teachers[1].openSlotCount).toBe(2);
  });

  it('AvailabilityBoardService shows today unexpired free slots only for MONITOR/ADMIN and keeps today empty for PARENT', async () => {
    // 2026-12-07 10:00 UTC+8 (Monday)
    const fixedNow = () => new Date('2026-12-07T02:00:00.000Z').getTime();

    const teacherProfileMapper = {
      findAllWithDetails: jest.fn().mockResolvedValue([
        {
          id: 'tch_1',
          displayName: 'Teacher One',
          monitorProfileId: 'mon_1',
          priceTierPoints: 18,
          status: 'ACTIVE',
          resignationDate: null,
        },
      ]),
    };
    const teacherWeeklyTemplateMapper = {
      findByTeacherId: jest.fn().mockResolvedValue({
        teacherProfileId: 'tch_1',
        slotsByDay: {
          '1': ['09:00', '10:00', '10:30', '11:00', '11:30'], // 2026-12-07 (today)
          '2': ['10:00'], // 2026-12-08 (tomorrow)
          '3': [],
          '4': [],
          '5': [],
          '6': [],
          '7': ['09:00'], // 2026-12-06 (past)
        },
      }),
    };
    const occupancyMapper = {
      findByTeacherInRange: jest.fn().mockResolvedValue([
        {
          id: 'occ_busy',
          teacherId: 'tch_1',
          lessonDate: '2026-12-07',
          slotStartAt: '11:30',
          occupancyKind: 'LESSON_PRIMARY',
        },
      ]),
    };
    const timeslotMapper = {
      countWeeklyBookedByTeachers: jest.fn().mockResolvedValue(new Map()),
      findTaughtBeforeTeacherIds: jest.fn().mockResolvedValue(new Set()),
      findTeacherLessonsInRange: jest.fn().mockResolvedValue([]),
    };

    const service = new AvailabilityBoardService({
      teacherProfileMapper: teacherProfileMapper as never,
      teacherPriceScheduleMapper: { findAllPending: jest.fn().mockResolvedValue([]) } as never,
      teacherWeeklyTemplateMapper: teacherWeeklyTemplateMapper as never,
      slotOverrideMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      occupancyMapper: occupancyMapper as never,
      timeslotMapper: timeslotMapper as never,
      studentProfileMapper: { isOwnedByAccount: jest.fn().mockResolvedValue(true) } as never,
      now: fixedNow,
    });

    const query = { studentProfileId: 'stu_1', dateFrom: '2026-12-06', dateTo: '2026-12-08' };

    const parentBoard = await service.getAvailabilityBoard(query, {
      accountId: 'acc_p',
      role: 'PARENT',
    });
    const parentTeacher = parentBoard.teachers[0];
    expect(parentTeacher.availableByDate['2026-12-06']).toEqual([]);
    expect(parentTeacher.availableByDate['2026-12-07']).toEqual([]);
    expect(parentTeacher.availableByDate['2026-12-08']).toEqual(['10:00']);
    expect(parentTeacher.openSlotCount).toBe(1);
    expect(parentTeacher.weeklyCapacity).toBe(7);

    for (const actor of [
      { accountId: 'acc_mon', role: 'MONITOR' as const, monitorProfileId: 'mon_1' },
      { accountId: 'acc_adm', role: 'ADMIN' as const },
    ]) {
      const board = await service.getAvailabilityBoard(query, actor);
      const teacher = board.teachers[0];
      // Past date stays empty; today excludes expired (09:00, 10:00) and occupied (11:30) slots.
      expect(teacher.availableByDate['2026-12-06']).toEqual([]);
      expect(teacher.availableByDate['2026-12-07']).toEqual(['10:30', '11:00']);
      expect(teacher.availableByDate['2026-12-08']).toEqual(['10:00']);
      expect(teacher.openSlotCount).toBe(3);
      expect(teacher.weeklyCapacity).toBe(7);
    }
  });

  it('AvailabilityBoardService resolves per-date effective price tier across pendingPriceSchedule.effectiveDate', async () => {
    const fixedNow = () => new Date('2026-12-07T02:00:00.000Z').getTime();
    const teacherProfileMapper = {
      findAllWithDetails: jest.fn().mockResolvedValue([
        {
          id: 'tch_partial',
          displayName: 'Teacher Partial',
          status: 'ACTIVE',
          priceTierPoints: 18,
          monitorProfileId: 'mon_1',
          resignationDate: null,
        },
        {
          id: 'tch_due_today',
          displayName: 'Domer',
          status: 'ACTIVE',
          priceTierPoints: 18,
          monitorProfileId: 'mon_1',
          resignationDate: null,
        },
      ]),
    };

    const teacherPriceScheduleMapper = {
      findAllPending: jest.fn().mockResolvedValue([
        {
          id: 'tps_partial',
          teacherProfileId: 'tch_partial',
          fromPriceTierId: 'prt_18',
          toPriceTierId: 'prt_21',
          effectiveDate: '2026-12-09',
          status: 'PENDING',
        },
        {
          id: 'tps_due_today',
          teacherProfileId: 'tch_due_today',
          fromPriceTierId: 'prt_18',
          toPriceTierId: 'prt_21',
          effectiveDate: '2026-12-07',
          status: 'PENDING',
        },
      ]),
    };

    const priceTierMapper = {
      listActive: jest.fn().mockResolvedValue([
        { id: 'prt_18', points: 18 },
        { id: 'prt_21', points: 21 },
      ]),
    };

    const teacherWeeklyTemplateMapper = {
      findByTeacherId: jest.fn().mockImplementation(async (teacherId: string) => ({
        teacherId,
        slotsByDay: {
          '1': ['09:00'],
          '2': ['10:00'],
          '3': ['14:00', '14:30'],
          '4': ['15:00'],
          '5': [],
          '6': [],
          '7': [],
        },
      })),
    };

    const service = new AvailabilityBoardService({
      teacherProfileMapper: teacherProfileMapper as never,
      teacherPriceScheduleMapper: teacherPriceScheduleMapper as never,
      priceTierMapper: priceTierMapper as never,
      teacherWeeklyTemplateMapper: teacherWeeklyTemplateMapper as never,
      slotOverrideMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      occupancyMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      timeslotMapper: {
        countWeeklyBookedByTeachers: jest.fn().mockResolvedValue(new Map()),
        listTaughtBeforeTeacherIds: jest.fn().mockResolvedValue(new Set()),
        findTeacherLessonsInRange: jest.fn().mockResolvedValue([]),
      } as never,
      studentProfileMapper: { isOwnedByAccount: jest.fn().mockResolvedValue(false) } as never,
      now: fixedNow, // 2026-12-07
    });

    const boardAll = await service.getAvailabilityBoard(
      { dateFrom: '2026-12-07', dateTo: '2026-12-10', mode: 'TEMP' },
      { accountId: 'acc_adm', role: 'ADMIN' }
    );

    const partialAll = boardAll.teachers.find((t) => t.teacherId === 'tch_partial');
    expect(partialAll?.availableByDate['2026-12-07']).toEqual([]);
    expect(partialAll?.availableByDate['2026-12-08']).toEqual(['10:00']);
    expect(partialAll?.availableByDate['2026-12-09']).toEqual(['14:00', '14:30']);
    expect(partialAll?.availableByDate['2026-12-10']).toEqual(['15:00']);
    expect(partialAll?.openSlotCount).toBe(4);
    expect(partialAll?.weeklyCapacity).toBe(5);

    // Filtering by priceTier=21 returns only dates >= effectiveDate (2026-12-09, 2026-12-10 for tch_partial)
    const board21 = await service.getAvailabilityBoard(
      { dateFrom: '2026-12-07', dateTo: '2026-12-10', mode: 'TEMP', priceTier: 21 },
      { accountId: 'acc_adm', role: 'ADMIN' }
    );
    const partial21 = board21.teachers.find((t) => t.teacherId === 'tch_partial');
    expect(partial21?.availableByDate['2026-12-08']).toEqual([]);
    expect(partial21?.availableByDate['2026-12-09']).toEqual(['14:00', '14:30']);
    expect(partial21?.availableByDate['2026-12-10']).toEqual(['15:00']);
    const dueToday21 = board21.teachers.find((t) => t.teacherId === 'tch_due_today');
    expect(dueToday21?.availableByDate['2026-12-08']).toEqual(['10:00']);
    expect(dueToday21?.availableByDate['2026-12-09']).toEqual(['14:00', '14:30']);
  });

  it('AvailabilityBoardService.getAvailabilityContexts enforces role isolation, sorting, and zero PII', async () => {
    const studentProfileMapper = {
      listAllActiveOrUnboundForAvailability: jest.fn().mockResolvedValue([
        {
          id: 'stu_z',
          nickname: 'Zack',
          status: 'ACTIVE',
          trialOwnerMonitorId: null,
          preferredScheduleSlots: [],
        },
        {
          id: 'stu_a',
          nickname: 'Alice',
          status: 'UNBOUND',
          trialOwnerMonitorId: 'mon_1',
          preferredScheduleSlots: [],
        },
      ]),
      listDynamicForMonitorAvailability: jest.fn().mockResolvedValue([
        {
          id: 'stu_zero',
          nickname: 'Aaron',
          status: 'ACTIVE',
          trialOwnerMonitorId: null,
          preferredScheduleSlots: [],
        },
        {
          id: 'stu_has',
          nickname: 'Zoe',
          status: 'ACTIVE',
          trialOwnerMonitorId: null,
          preferredScheduleSlots: [],
        },
      ]),
      searchAvailabilityCandidatesByNickname: jest.fn().mockResolvedValue([
        {
          id: 'stu_srch',
          nickname: 'Marcus',
          status: 'ACTIVE',
          trialOwnerMonitorId: null,
          preferredScheduleSlots: [],
        },
      ]),
      listByParentAccount: jest.fn().mockResolvedValue([
        {
          id: 'stu_p1',
          nickname: 'KidOne',
          status: 'ACTIVE',
          realName: 'Sensitive Real Name',
          contactInfo: '13800138000',
          trialContact: 'wx_secret',
          preferredScheduleSlots: [{ weekday: 6, startTime: '10:00', endTime: '11:00' }],
        },
        {
          id: 'stu_p_arch',
          nickname: 'KidPaused',
          status: 'ARCHIVED',
          preferredScheduleSlots: [],
        },
      ]),
    };

    const timeslotMapper = {
      listUnscheduledTierSummariesByStudents: jest
        .fn()
        .mockImplementation(async (ids: string[]) => {
          const m = new Map<string, Record<number, number>>();
          if (ids.includes('stu_has')) {
            m.set('stu_has', { 18: 4, 24: 1 });
          }
          if (ids.includes('stu_p1')) {
            m.set('stu_p1', { 18: 2 });
          }
          return m;
        }),
      countUnscheduledByClasses: jest.fn().mockResolvedValue(new Map([['cls_1', 5]])),
    };

    const classMapper = {
      listByFilter: jest.fn().mockResolvedValue([
        {
          id: 'cls_1',
          name: 'Reading Group A',
          shortName: 'RG-A',
          monitorProfileId: 'mon_1',
          teacherProfileId: 'tch_1',
          feePointsPerLesson: 12,
        },
      ]),
    };

    const teacherProfileMapper = {
      findAllWithDetails: jest.fn().mockResolvedValue([
        { id: 'tch_1', displayName: 'Teacher Alice' },
      ]),
    };

    const priceTierMapper = {
      listActive: jest.fn().mockResolvedValue([
        { id: 'pt_21', points: 21 },
        { id: 'pt_16', points: 16 },
        { id: 'pt_16_dup', points: 16 },
      ]),
    };

    const service = new AvailabilityBoardService({
      studentProfileMapper: studentProfileMapper as never,
      timeslotMapper: timeslotMapper as never,
      classMapper: classMapper as never,
      teacherProfileMapper: teacherProfileMapper as never,
      priceTierMapper: priceTierMapper as never,
    });

    await expect(
      service.getAvailabilityContexts({}, { accountId: 'acc_t1', role: 'TEACHER' })
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });

    // MONITOR default: students with totalUnscheduledCount > 0 sorted first
    const monCtx = await service.getAvailabilityContexts(
      {},
      { accountId: 'acc_m1', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(monCtx.activePriceTiers).toEqual([16, 21]);
    expect(monCtx.students.map((s) => s.id)).toEqual(['stu_has', 'stu_zero']);
    expect(monCtx.students[0].tiersByPrice).toEqual({ '18': 4, '24': 1 });
    expect(monCtx.students[0].totalUnscheduledCount).toBe(5);
    expect(monCtx.classes).toEqual([
      {
        id: 'cls_1',
        name: 'Reading Group A',
        shortName: 'RG-A',
        monitorProfileId: 'mon_1',
        teacherProfileId: 'tch_1',
        teacherDisplayName: 'Teacher Alice',
        feePointsPerLesson: 12,
        unscheduledCount: 5,
      },
    ]);

    // MONITOR search q >= 3
    const monSearch = await service.getAvailabilityContexts(
      { q: 'Mar' },
      { accountId: 'acc_m1', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(studentProfileMapper.searchAvailabilityCandidatesByNickname).toHaveBeenCalledWith(
      'Mar',
      'mon_1',
      10
    );
    expect(monSearch.students.map((s) => s.id)).toEqual(['stu_srch']);

    // ADMIN A-Z sort
    const adminCtx = await service.getAvailabilityContexts(
      {},
      { accountId: 'acc_adm', role: 'ADMIN' }
    );
    expect(adminCtx.students.map((s) => s.id)).toEqual(['stu_a', 'stu_z']);

    // PARENT: own ACTIVE kids, zero classes, zero PII
    const parentCtx = await service.getAvailabilityContexts(
      {},
      { accountId: 'acc_p1', role: 'PARENT' }
    );
    expect(parentCtx.classes).toEqual([]);
    expect(parentCtx.students).toEqual([
      {
        id: 'stu_p1',
        nickname: 'KidOne',
        status: 'ACTIVE',
        tiersByPrice: { '18': 2 },
        totalUnscheduledCount: 2,
        preferredScheduleSlots: [{ weekday: 6, startTime: '10:00', endTime: '11:00' }],
      },
    ]);
    const serialized = JSON.stringify(parentCtx);
    expect(serialized).not.toContain('Sensitive Real Name');
    expect(serialized).not.toContain('13800138000');
    expect(serialized).not.toContain('wx_secret');
  });

  it('TimeslotMapper.lockUnscheduled1v1ForTempCrossTier orders preferred tier first then FIFO across tiers via DI mockDb', async () => {
    const query = jest.fn().mockResolvedValue({
      rows: [
        {
          id: 'ts_21',
          slot_kind: 'ONE_ON_ONE',
          status: 'UNSCHEDULED',
          order_id: 'ord_21',
          student_profile_id: 'stu_1',
          class_id: null,
          holder_account_id: 'acc_mon',
          price_tier_points: 21,
          extra_prep_fee_points: 0,
          total_points: 21,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ],
    });
    const client = { query } as unknown as PoolClient;
    const mapper = new TimeslotMapper();

    const rows = await mapper.lockUnscheduled1v1ForTempCrossTier('stu_1', 16, 1, client);
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('FROM dream.timeslots');
    expect(sql).toContain("status = 'UNSCHEDULED'");
    expect(sql).toContain("slot_kind = 'ONE_ON_ONE'");
    expect(sql).toContain('CASE WHEN $2::int IS NOT NULL AND price_tier_points = $2 THEN 0 ELSE 1 END ASC');
    expect(sql).toContain('FOR UPDATE');
    expect(params).toEqual(['stu_1', 16, 1]);
    expect(rows).toHaveLength(1);
    expect(rows[0].priceTierPoints).toBe(21);
  });

  it('SchedulingEngineService.submitBatch uses cross-tier lock for MONITOR/ADMIN TEMP_1V1 and strict lock for PARENT TEMP_1V1 and FIXED_4W', async () => {
    const { db, client } = createFakeDb();
    const fixedNow = () => new Date('2026-12-01T02:00:00.000Z').getTime();

    const makeEngine = () => {
      const timeslotMapper = {
        findStudent1v1Conflicts: jest.fn().mockResolvedValue([]),
        lockUnscheduled1v1ForTempCrossTier: jest
          .fn()
          .mockResolvedValue([makeTimeslot({ id: 'ts_21', status: 'UNSCHEDULED', priceTierPoints: 21, totalPoints: 21 })]),
        lockUnscheduled1v1ForScheduling: jest
          .fn()
          .mockResolvedValue([makeTimeslot({ id: 'ts_16', status: 'UNSCHEDULED', priceTierPoints: 16, totalPoints: 16 })]),
        markScheduled: jest.fn().mockResolvedValue(makeTimeslot()),
        countEffectiveByStudent: jest.fn().mockResolvedValue(2),
      };
      const engine = new SchedulingEngineService({
        db,
        scheduleBatchTaskMapper: {
          findByIdempotencyKey: jest.fn().mockResolvedValue(null),
          insert: jest.fn().mockResolvedValue({ id: 'bat_1' }),
        } as never,
        studentProfileMapper: {
          findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'stu_1' }),
          isOwnedByAccount: jest.fn().mockResolvedValue(true),
        } as never,
        slotOverrideMapper: { lockByTeacherSlots: jest.fn().mockResolvedValue([]) } as never,
        classStudentMapper: { listActiveClassIdsByStudent: jest.fn().mockResolvedValue([]) } as never,
        occupancyMapper: {
          findStudentHoldConflicts: jest.fn().mockResolvedValue([]),
          insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
        } as never,
        timeslotMapper: timeslotMapper as never,
        entityStateLogMapper: { append: jest.fn() } as never,
        teacherScheduleQueryPort: {
          getScheduleContext: jest.fn().mockResolvedValue(
            makeTeacherCtx({ currentPriceTierId: 'tier_16', currentPricePoints: 16 })
          ),
        },
        now: fixedNow,
      });
      return { engine, timeslotMapper };
    };

    // 1. MONITOR TEMP_1V1 uses cross-tier lock (teacher is 16 pts, student credit is 21 pts)
    const monCase = makeEngine();
    const monRes = await monCase.engine.submitBatch(
      {
        mode: 'TEMP_1V1',
        teacherId: 'tch_1',
        studentProfileId: 'stu_1',
        priceTierPoints: 21,
        slots: [{ lessonDate: '2026-12-02', slotStartAt: '09:00' }],
      },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(monRes.scheduledCount).toBe(1);
    expect(monCase.timeslotMapper.lockUnscheduled1v1ForTempCrossTier).toHaveBeenCalledWith(
      'stu_1',
      21,
      1,
      client
    );
    expect(monCase.timeslotMapper.lockUnscheduled1v1ForScheduling).not.toHaveBeenCalled();

    // 2. ADMIN TEMP_1V1 uses cross-tier lock
    const admCase = makeEngine();
    await admCase.engine.submitBatch(
      {
        mode: 'TEMP_1V1',
        teacherId: 'tch_1',
        studentProfileId: 'stu_1',
        slots: [{ lessonDate: '2026-12-02', slotStartAt: '09:00' }],
      },
      { accountId: 'acc_adm', role: 'ADMIN' }
    );
    expect(admCase.timeslotMapper.lockUnscheduled1v1ForTempCrossTier).toHaveBeenCalledWith(
      'stu_1',
      16,
      1,
      client
    );

    // 3. PARENT TEMP_1V1 uses strict single-tier lock
    const parCase = makeEngine();
    await parCase.engine.submitBatch(
      {
        mode: 'TEMP_1V1',
        teacherId: 'tch_1',
        studentProfileId: 'stu_1',
        slots: [{ lessonDate: '2026-12-02', slotStartAt: '09:00' }],
      },
      { accountId: 'acc_par', role: 'PARENT' }
    );
    expect(parCase.timeslotMapper.lockUnscheduled1v1ForScheduling).toHaveBeenCalledWith(
      'stu_1',
      16,
      1,
      client
    );
    expect(parCase.timeslotMapper.lockUnscheduled1v1ForTempCrossTier).not.toHaveBeenCalled();

    // 4. MONITOR FIXED_4W uses strict single-tier lock
    const fixedCase = makeEngine();
    await fixedCase.engine.submitBatch(
      {
        mode: 'FIXED_4W',
        teacherId: 'tch_1',
        studentProfileId: 'stu_1',
        slots: [{ lessonDate: '2026-12-07', slotStartAt: '09:00' }],
      },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(fixedCase.timeslotMapper.lockUnscheduled1v1ForScheduling).toHaveBeenCalledWith(
      'stu_1',
      16,
      1,
      client
    );
    expect(fixedCase.timeslotMapper.lockUnscheduled1v1ForTempCrossTier).not.toHaveBeenCalled();
  });

  it('CalendarGridService.getTeacherWeekGrid returns privacy-masked grid for PARENT role', async () => {
    const fixedNow = () => new Date('2026-12-01T02:00:00.000Z').getTime();

    const timeslotMapper = {
      findTeacherLessonsInRange: jest.fn().mockResolvedValue([
        makeTimeslot({
          id: 'ts_own_child',
          lessonDate: '2026-11-30',
          slotStartAt: '09:00',
          scheduleKind: 'FIXED',
          actualStudentProfileId: 'stu_own',
          studentProfileId: 'stu_own',
          orderId: 'ord_secret_own',
        }),
        makeTimeslot({
          id: 'ts_other_child',
          lessonDate: '2026-12-01',
          slotStartAt: '09:00',
          scheduleKind: 'TEMP',
          actualStudentProfileId: 'stu_other',
          studentProfileId: 'stu_other',
          orderId: 'ord_secret_other',
        }),
        makeTimeslot({
          id: 'ts_group_other',
          slotKind: 'GROUP',
          classId: 'cls_secret',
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
          renewalOrderId: 'ord_ren_secret',
          holdStudentProfileId: 'stu_other',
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
    const studentProfileMapper = {
      listByParentAccount: jest.fn().mockResolvedValue([{ id: 'stu_own', status: 'ACTIVE' }]),
    };

    const service = new CalendarGridService({
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: occupancyMapper as never,
      slotOverrideMapper: slotOverrideMapper as never,
      studentProfileMapper: studentProfileMapper as never,
      monitorProfileMapper: {
        findById: jest.fn().mockResolvedValue({
          id: 'mon_1',
          displayName: 'Monitor One',
          wechatQrKey: null,
        }),
      } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(
          makeTeacherCtx({
            displayName: 'Teacher One',
            pendingPriceSchedule: {
              effectiveDate: '2026-12-28',
              toPriceTierId: 'tier_24',
              toPricePoints: 24,
            },
          })
        ),
      },
      now: fixedNow,
    });

    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_1', cycleOffset: 0, weekIndex: 4, anchorDate: '2026-11-09' },
      { accountId: 'acc_par_1', role: 'PARENT' }
    );

    expect(grid.pendingPriceSchedule).toBeNull();
    expect(grid.teacherMeta?.displayName).toBe('Teacher One');

    // Own child 1v1 stays actionable for parent self-service while masking order/monitor identity
    const ownCell = grid.days[0].cells['09:00'];
    expect(ownCell.color).toBe('ORANGE_FIXED');
    expect(ownCell.timeslotId).toBe('ts_own_child');
    expect(ownCell.studentProfileId).toBe('stu_own');
    expect(ownCell.orderId).toBeUndefined();
    expect(ownCell.monitorDisplayName).toBeNull();
    expect(ownCell.isReadOnly).toBe(false);

    // Past template slot renders GRAY_EXPIRED (still carries isReadOnly: false from open template)
    const openCell = grid.days[0].cells['09:30'];
    expect(openCell.color).toBe('GRAY_EXPIRED');
    expect(openCell.isReadOnly).toBe(false);

    // Renewal hold masked to GRAY_OFF read-only
    const holdCell = grid.days[0].cells['10:00'];
    expect(holdCell.color).toBe('GRAY_OFF');
    expect(holdCell.isReadOnly).toBe(true);
    expect(holdCell.orderId).toBeUndefined();
    expect(holdCell.studentProfileId).toBeUndefined();

    // Other student's 1v1 masked to GRAY_OFF read-only
    const otherCell = grid.days[1].cells['09:00'];
    expect(otherCell.color).toBe('GRAY_OFF');
    expect(otherCell.isReadOnly).toBe(true);
    expect(otherCell.timeslotId).toBeUndefined();
    expect(otherCell.studentProfileId).toBeUndefined();

    // Teacher leave masked to GRAY_OFF read-only
    const leaveCell = grid.days[1].cells['14:00'];
    expect(leaveCell.color).toBe('GRAY_OFF');
    expect(leaveCell.isReadOnly).toBe(true);

    // Group double slot masked to GRAY_OFF read-only on both halves
    const grpFirst = grid.days[5].cells['18:00'];
    const grpSecond = grid.days[5].cells['18:30'];
    expect(grpFirst.color).toBe('GRAY_OFF');
    expect(grpFirst.spanRows).toBe(1);
    expect(grpFirst.isReadOnly).toBe(true);
    expect(grpFirst.classId).toBeUndefined();
    expect(grpFirst.classShortName).toBeUndefined();
    expect(grpSecond.color).toBe('GRAY_OFF');
    expect(grpSecond.coveredByPrevSlot).toBeUndefined();
    expect(grpSecond.isReadOnly).toBe(true);
  });
});

describe('SubstitutionService parent candidate IDOR', () => {
  const now = () => new Date('2026-12-01T00:00:00.000Z');

  function buildService(timeslots: TimeslotRecord[], isOwnedByAccount: jest.Mock): SubstitutionService {
    const timeslotMapper = {
      findByIdsForUpdate: jest.fn().mockResolvedValue(timeslots),
      findTaughtBeforeTeacherIds: jest.fn().mockResolvedValue(new Set<string>()),
      countWeeklyBookedByTeachers: jest.fn().mockResolvedValue(new Map<string, number>()),
    };
    return new SubstitutionService({
      db: createFakeDb().db,
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: {
        findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set<string>()),
      } as never,
      studentProfileMapper: {
        isOwnedByAccount: isOwnedByAccount as never,
      } as never,
      candidateTeacherPoolPort: {
        listActiveTeachers: jest.fn().mockResolvedValue([
          {
            teacherId: 'tch_2',
            displayName: 'Teacher Two',
            monitorProfileId: 'mon_1',
            status: 'ACTIVE',
            resignationDate: null,
            currentPriceTierId: 'tier_100',
            currentPricePoints: 100,
          },
        ]),
        listActivePriceTiers: jest.fn().mockResolvedValue([{ id: 'tier_100', points: 100 }]),
      },
      now,
    });
  }

  it('allows owned students, rejects other-parent students, and keeps <3h rejection', async () => {
    const ownedTs = makeTimeslot({
      id: 'ts_own',
      actualStudentProfileId: 'stu_owned',
      priceTierPoints: 100,
      lessonStartAt: new Date('2026-12-01T04:00:00.000Z'), // 4h before? no: 4h AFTER now
    });

    const isOwnedByAccount = jest.fn(async (id: string) => id === 'stu_owned');

    const service = buildService([ownedTs], isOwnedByAccount);
    const ownedRes = await service.findCandidateTeachers(
      { timeslotIds: ['ts_own'] },
      { accountId: 'acc_parent', role: 'PARENT' }
    );
    expect(ownedRes.candidates).toHaveLength(1);
    expect(isOwnedByAccount).toHaveBeenCalledWith('stu_owned', 'acc_parent', expect.anything());

    const otherTs = makeTimeslot({
      id: 'ts_other',
      actualStudentProfileId: 'stu_other',
      priceTierPoints: 100,
      lessonStartAt: new Date('2026-12-01T04:00:00.000Z'),
    });
    const otherService = buildService([otherTs], isOwnedByAccount);
    await expect(
      otherService.findCandidateTeachers(
        { timeslotIds: ['ts_other'] },
        { accountId: 'acc_parent', role: 'PARENT' }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });

    const under3hTs = makeTimeslot({
      id: 'ts_under',
      actualStudentProfileId: 'stu_owned',
      priceTierPoints: 100,
      lessonStartAt: new Date('2026-12-01T02:00:00.000Z'), // 2h after now
    });
    const under3hService = buildService([under3hTs], isOwnedByAccount);
    await expect(
      under3hService.findCandidateTeachers(
        { timeslotIds: ['ts_under'] },
        { accountId: 'acc_parent', role: 'PARENT' }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'PARENT_MOVE_UNDER_3H' });
  });
});

describe('Step 1 M3A-1 & M3A-5 CalendarGridService DTO enrichment & projection', () => {
  const fixedNow = () => new Date('2026-12-01T02:00:00.000Z').getTime();

  it('enriches teacher grid with isTempOpen, names, notes, courseware, QR, telemetry, and locks parent monitor QR to originalTeacherId', async () => {
    const timeslotMapper = {
      findTeacherLessonsInRange: jest.fn().mockResolvedValue([
        makeTimeslot({
          id: 'ts_1v1_own',
          slotKind: 'ONE_ON_ONE',
          scheduleKind: 'FIXED',
          status: 'COMPLETED',
          lessonDate: '2026-11-30',
          slotStartAt: '09:00',
          slotEndAt: '09:30',
          lessonStartAt: new Date('2026-11-30T01:00:00.000Z'),
          originalTeacherId: 'tch_orig',
          currentTeacherId: 'tch_cover',
          studentProfileId: 'stu_own',
          actualStudentProfileId: 'stu_own',
          holderAccountId: 'acc_mon_orig',
        }),
        makeTimeslot({
          id: 'ts_grp_cross',
          slotKind: 'GROUP',
          scheduleKind: 'FIXED',
          status: 'SCHEDULED',
          lessonDate: '2026-12-02',
          slotStartAt: '18:00',
          slotEndAt: '19:00',
          lessonStartAt: new Date('2026-12-02T10:00:00.000Z'),
          originalTeacherId: 'tch_cover',
          currentTeacherId: 'tch_cover',
          classId: 'cls_other',
          studentProfileId: null,
          actualStudentProfileId: null,
        }),
      ]),
    };

    const occupancyMapper = {
      findByTeacherInRange: jest.fn().mockResolvedValue([]),
    };

    const slotOverrideMapper = {
      findByTeacherInRange: jest.fn().mockResolvedValue([
        {
          id: 'ov_temp_open',
          teacherId: 'tch_cover',
          lessonDate: '2026-11-30',
          slotStartAt: '10:00',
          overrideType: 'TEMP_OPEN',
          reason: null,
          createdBy: 'acc_mon',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]),
    };

    const classMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'cls_other',
        shortName: 'G-Cross',
        monitorProfileId: 'mon_other',
      }),
    };

    const monitorProfileMapper = {
      findById: jest.fn(async (id: string) => {
        if (id === 'mon_orig') return { id: 'mon_orig', displayName: 'OrigMon', wechatQrKey: 'qr_orig_mon' };
        if (id === 'mon_cover') return { id: 'mon_cover', displayName: 'CoverMon', wechatQrKey: 'qr_cover_mon' };
        if (id === 'mon_other') return { id: 'mon_other', displayName: 'OtherMon', wechatQrKey: 'qr_other_mon' };
        return null;
      }),
    };

    const teacherProfileMapper = {
      findAllWithDetails: jest.fn().mockResolvedValue([
        {
          id: 'tch_orig',
          displayName: 'Orig Teacher',
          monitorProfileId: 'mon_orig',
          classinQrKey: 'qr_classin_orig',
        },
        {
          id: 'tch_cover',
          displayName: 'Cover Teacher',
          monitorProfileId: 'mon_cover',
          classinQrKey: 'qr_classin_cover',
        },
      ]),
    };

    const studentProfileMapper = {
      listByParentAccount: jest.fn().mockResolvedValue([{ id: 'stu_own' }]),
      findByIds: jest.fn().mockResolvedValue(
        new Map([
          ['stu_own', { id: 'stu_own', englishName: 'Leo', studentNote: 'Keep calm', status: 'ACTIVE' }],
        ])
      ),
    };

    const learningProgressMapper = {
      listActiveByTarget: jest.fn(async (targetType: string, targetId: string) => {
        if (targetType === 'STUDENT' && targetId === 'stu_own') {
          return [{ coursewareId: 'cw_1', processNote: 'Unit 3 done' }];
        }
        if (targetType === 'CLASS' && targetId === 'cls_other') {
          return [{ coursewareId: 'cw_1', processNote: 'Secret group note' }];
        }
        return [];
      }),
    };

    const coursewareMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'cw_1',
        nameEn: 'Phonics L1',
        nameZh: '自然拼读 L1',
        coverKey: 'cw/phonics.png',
      }),
    };

    const attendanceAnomalyMapper = {
      findActiveByTimeslotIds: jest.fn().mockResolvedValue([
        {
          id: 'anom_1',
          timeslotId: 'ts_1v1_own',
          anomalyType: 'TEACHER_LATE',
          timeWindowBucket: 'UNDER_3H',
        },
      ]),
    };

    const substitutionTicketMapper = {
      findLatestByTimeslotIds: jest.fn().mockResolvedValue(new Map()),
      findActiveByTimeslotId: jest.fn().mockResolvedValue(null),
    };

    const service = new CalendarGridService({
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: occupancyMapper as never,
      slotOverrideMapper: slotOverrideMapper as never,
      classMapper: classMapper as never,
      monitorProfileMapper: monitorProfileMapper as never,
      teacherProfileMapper: teacherProfileMapper as never,
      studentProfileMapper: studentProfileMapper as never,
      learningProgressMapper: learningProgressMapper as never,
      coursewareMapper: coursewareMapper as never,
      attendanceAnomalyMapper: attendanceAnomalyMapper as never,
      substitutionTicketMapper: substitutionTicketMapper as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(
          makeTeacherCtx({
            teacherId: 'tch_cover',
            displayName: 'Cover Teacher',
            monitorProfileId: 'mon_cover',
          })
        ),
      },
      now: fixedNow,
    });

    const monGrid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_cover', cycleOffset: 0, weekIndex: 4, anchorDate: '2026-11-09' },
      { accountId: 'acc_mon_orig', role: 'MONITOR', monitorProfileId: 'mon_orig' }
    );

    expect(monGrid.serverNowMs).toBe(fixedNow());
    // Past template/override open slots render GRAY_EXPIRED while preserving isTempOpen metadata
    expect(monGrid.days[0].cells['09:30'].color).toBe('GRAY_EXPIRED');
    expect(monGrid.days[0].cells['09:30'].isTempOpen).toBe(false);
    expect(monGrid.days[0].cells['10:00'].color).toBe('GRAY_EXPIRED');
    expect(monGrid.days[0].cells['10:00'].isTempOpen).toBe(true);

    const mon1v1 = monGrid.days[0].cells['09:00'];
    expect(mon1v1).toMatchObject({
      color: 'PURPLE_SUB_COVER',
      studentEnglishName: 'Leo',
      teacherShortName: 'Cover Teacher',
      originalTeacherId: 'tch_orig',
      currentTeacherId: 'tch_cover',
      originalTeacherName: 'Orig Teacher',
      currentTeacherName: 'Cover Teacher',
      status: 'COMPLETED',
      lessonStartAt: '2026-11-30T01:00:00.000Z',
      canAnomalyRefund: true,
      attendanceMark: 'TEACHER_LATE',
      isNearUnder3h: true,
      coursewareTitle: 'Phonics L1',
      coursewareUrl: 'cw/phonics.png',
      processNote: 'Unit 3 done',
      coursewares: [
        {
          coursewareId: 'cw_1',
          title: 'Phonics L1',
          coverKey: 'cw/phonics.png',
          levelId: null,
          levelNameEn: null,
          sampleImageKeys: [],
          processNote: 'Unit 3 done',
        },
      ],
      studentNote: 'Keep calm',
      teacherClassinQrKey: 'qr_classin_cover',
    });

    // Cross-group masked GROUP cell hides notes/courseware/studentNote
    const crossGrp = monGrid.days[2].cells['18:00'];
    expect(crossGrp.color).toBe('TEAL_GROUP');
    expect(crossGrp.studentEnglishName).toBeNull();
    expect(crossGrp.studentNote).toBeNull();
    expect(crossGrp.processNote).toBeNull();
    expect(crossGrp.coursewareTitle).toBeNull();
    expect(crossGrp.coursewareUrl).toBeNull();
    expect(crossGrp.coursewares).toEqual([]);

    // Parent view: monitor QR locks to originalTeacherId (mon_orig), not currentTeacherId (mon_cover)
    const parentGrid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_cover', cycleOffset: 0, weekIndex: 4, anchorDate: '2026-11-09' },
      { accountId: 'acc_parent', role: 'PARENT' }
    );
    const parentOwnCell = parentGrid.days[0].cells['09:00'];
    expect(parentOwnCell.monitorProfileId).toBe('mon_orig');
    expect(parentOwnCell.monitorWechatQrKey).toBe('qr_orig_mon');
    expect(parentOwnCell.studentEnglishName).toBe('Leo');
    expect(parentOwnCell.monitorDisplayName).toBeNull();
  });

  it('returns ordered multi-courseware lists with levels, sample keys, notes, and legacy primary fields for teacher cells', async () => {
    const timeslotMapper = {
      findTeacherLessonsInRange: jest.fn().mockResolvedValue([
        makeTimeslot({
          id: 'ts_multi_1v1',
          slotKind: 'ONE_ON_ONE',
          scheduleKind: 'FIXED',
          status: 'SCHEDULED',
          lessonDate: '2026-11-30',
          slotStartAt: '09:00',
          slotEndAt: '09:30',
          lessonStartAt: new Date('2026-11-30T01:00:00.000Z'),
          originalTeacherId: 'tch_1',
          currentTeacherId: 'tch_1',
          studentProfileId: 'stu_multi',
          actualStudentProfileId: 'stu_multi',
        }),
        makeTimeslot({
          id: 'ts_multi_group',
          slotKind: 'GROUP',
          scheduleKind: 'FIXED',
          status: 'SCHEDULED',
          lessonDate: '2026-11-30',
          slotStartAt: '18:00',
          slotEndAt: '19:00',
          lessonStartAt: new Date('2026-11-30T10:00:00.000Z'),
          originalTeacherId: 'tch_1',
          currentTeacherId: 'tch_1',
          classId: 'cls_own',
        }),
      ]),
    };
    const learningProgressMapper = {
      listActiveByTarget: jest.fn(async (targetType: string, targetId: string) => {
        if (targetType === 'STUDENT' && targetId === 'stu_multi') {
          return [
            { coursewareId: 'cw_a', currentLevelId: 'lvl_a', processNote: 'First note' },
            { coursewareId: 'cw_b', currentLevelId: null, processNote: 'Second note' },
            { coursewareId: 'cw_c', currentLevelId: 'lvl_missing', processNote: '' },
          ];
        }
        if (targetType === 'CLASS' && targetId === 'cls_own') {
          return [{ coursewareId: 'cw_b', currentLevelId: 'lvl_b', processNote: 'Class note' }];
        }
        return [];
      }),
    };
    const coursewareMapper = {
      findById: jest.fn(async (id: string) => {
        if (id === 'cw_a') {
          return { id: 'cw_a', nameEn: 'Algebra A', nameZh: '代数A', coverKey: 'cw/a.png' };
        }
        if (id === 'cw_b') {
          return { id: 'cw_b', nameEn: '', nameZh: '几何B', coverKey: null };
        }
        if (id === 'cw_c') {
          return { id: 'cw_c', nameEn: 'English C', nameZh: '英语C', coverKey: 'cw/c.png' };
        }
        return null;
      }),
    };
    const coursewareLevelMapper = {
      findById: jest.fn(async (id: string) => {
        if (id === 'lvl_a') {
          return { id: 'lvl_a', nameEn: 'Level A1', sampleImageKeys: ['s1', 's2', 's3'] };
        }
        if (id === 'lvl_b') {
          return { id: 'lvl_b', nameEn: 'Level B1', sampleImageKeys: ['b1'] };
        }
        return null;
      }),
    };
    const service = new CalendarGridService({
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      slotOverrideMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      classMapper: {
        findById: jest.fn().mockResolvedValue({
          id: 'cls_own',
          shortName: 'Own',
          monitorProfileId: 'mon_own',
        }),
      } as never,
      monitorProfileMapper: {
        findById: jest.fn().mockResolvedValue({ id: 'mon_own', displayName: 'Owner' }),
      } as never,
      teacherProfileMapper: {
        findAllWithDetails: jest.fn().mockResolvedValue([]),
        findById: jest.fn().mockResolvedValue(null),
      } as never,
      studentProfileMapper: {
        findByIds: jest.fn().mockResolvedValue(new Map()),
      } as never,
      learningProgressMapper: learningProgressMapper as never,
      coursewareMapper: coursewareMapper as never,
      coursewareLevelMapper: coursewareLevelMapper as never,
      now: fixedNow,
    });

    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_1', cycleOffset: 0, weekIndex: 4, anchorDate: '2026-11-09' },
      { accountId: 'acc_admin', role: 'ADMIN' }
    );

    const studentCell = grid.days[0].cells['09:00'];
    expect(studentCell.coursewares).toEqual([
      {
        coursewareId: 'cw_a',
        title: 'Algebra A',
        coverKey: 'cw/a.png',
        levelId: 'lvl_a',
        levelNameEn: 'Level A1',
        sampleImageKeys: ['s1', 's2', 's3'],
        processNote: 'First note',
      },
      {
        coursewareId: 'cw_b',
        title: '几何B',
        coverKey: null,
        levelId: null,
        levelNameEn: null,
        sampleImageKeys: [],
        processNote: 'Second note',
      },
      {
        coursewareId: 'cw_c',
        title: 'English C',
        coverKey: 'cw/c.png',
        levelId: 'lvl_missing',
        levelNameEn: null,
        sampleImageKeys: [],
        processNote: '',
      },
    ]);
    // Legacy primary fields derive from the first binding
    expect(studentCell.coursewareTitle).toBe('Algebra A');
    expect(studentCell.coursewareUrl).toBe('cw/a.png');
    expect(studentCell.processNote).toBe('First note');

    const groupCell = grid.days[0].cells['18:00'];
    expect(groupCell.coursewares).toEqual([
      {
        coursewareId: 'cw_b',
        title: '几何B',
        coverKey: null,
        levelId: 'lvl_b',
        levelNameEn: 'Level B1',
        sampleImageKeys: ['b1'],
        processNote: 'Class note',
      },
    ]);
    expect(groupCell.coursewareTitle).toBe('几何B');
    expect(groupCell.coursewareUrl).toBeNull();
    expect(groupCell.processNote).toBe('Class note');

    expect(learningProgressMapper.listActiveByTarget).toHaveBeenCalledWith(
      'STUDENT',
      'stu_multi'
    );
    expect(learningProgressMapper.listActiveByTarget).toHaveBeenCalledWith('CLASS', 'cls_own');
    // Unique courseware IDs and level IDs are each fetched once across students/classes
    expect(coursewareMapper.findById).toHaveBeenCalledTimes(3);
    expect(coursewareLevelMapper.findById).toHaveBeenCalledTimes(3);
  });

  it('populates coursewares on student grid 1v1 and group cells and returns empty lists when no material exists', async () => {
    const timeslotMapper = {
      findStudent1v1LessonsInRange: jest.fn().mockResolvedValue([
        makeTimeslot({
          id: 'ts_stu_1v1',
          slotKind: 'ONE_ON_ONE',
          scheduleKind: 'TEMP',
          status: 'SCHEDULED',
          lessonDate: '2026-11-30',
          slotStartAt: '09:00',
          slotEndAt: '09:30',
          lessonStartAt: new Date('2026-11-30T01:00:00.000Z'),
          originalTeacherId: 'tch_1',
          currentTeacherId: 'tch_1',
          studentProfileId: 'stu_1',
          actualStudentProfileId: 'stu_1',
        }),
      ]),
      findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([
        makeTimeslot({
          id: 'ts_stu_group',
          slotKind: 'GROUP',
          scheduleKind: 'FIXED',
          status: 'SCHEDULED',
          lessonDate: '2026-12-02',
          slotStartAt: '18:00',
          slotEndAt: '19:00',
          lessonStartAt: new Date('2026-12-02T10:00:00.000Z'),
          originalTeacherId: 'tch_1',
          currentTeacherId: 'tch_1',
          classId: 'cls_1',
        }),
      ]),
    };
    const classStudentMapper = {
      listStudentGroupMemberships: jest.fn().mockResolvedValue([
        { classId: 'cls_1', status: 'ACTIVE', boundAt: null, unboundAt: null },
      ]),
    };
    const learningProgressMapper = {
      listActiveByTarget: jest.fn(async (targetType: string, targetId: string) => {
        if (targetType === 'STUDENT' && targetId === 'stu_1') {
          return [
            { coursewareId: 'cw_stu', currentLevelId: 'lvl_stu', processNote: 'Student note' },
          ];
        }
        if (targetType === 'CLASS' && targetId === 'cls_1') {
          return [{ coursewareId: 'cw_cls', currentLevelId: 'lvl_cls', processNote: 'Class note' }];
        }
        return [];
      }),
    };
    const coursewareMapper = {
      findById: jest.fn(async (id: string) =>
        id === 'cw_stu'
          ? { id, nameEn: 'Student CW', nameZh: '', coverKey: 'cw/stu.png' }
          : { id, nameEn: 'Class CW', nameZh: '', coverKey: 'cw/cls.png' }
      ),
    };
    const coursewareLevelMapper = {
      findById: jest.fn(async (id: string) =>
        id === 'lvl_stu'
          ? { id, nameEn: 'Stu Level', sampleImageKeys: ['st1'] }
          : { id, nameEn: 'Cls Level', sampleImageKeys: ['cl1', 'cl2'] }
      ),
    };
    const service = new CalendarGridService({
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: { findHoldsByStudentInRange: jest.fn().mockResolvedValue([]) } as never,
      classStudentMapper: classStudentMapper as never,
      classMapper: {
        findById: jest.fn().mockResolvedValue({
          id: 'cls_1',
          shortName: 'G1',
          monitorProfileId: 'mon_1',
        }),
      } as never,
      monitorProfileMapper: {
        findById: jest.fn().mockResolvedValue({ id: 'mon_1', displayName: 'Mon' }),
      } as never,
      teacherProfileMapper: {
        findAllWithDetails: jest.fn().mockResolvedValue([]),
        findById: jest.fn().mockResolvedValue(null),
      } as never,
      studentProfileMapper: {
        findByIds: jest.fn().mockResolvedValue(
          new Map([['stu_1', { id: 'stu_1', englishName: 'Mia', studentNote: null }]])
        ),
      } as never,
      learningProgressMapper: learningProgressMapper as never,
      coursewareMapper: coursewareMapper as never,
      coursewareLevelMapper: coursewareLevelMapper as never,
      now: fixedNow,
    });

    const grid = await service.getStudentWeekGrid(
      { studentProfileId: 'stu_1', cycleOffset: 0, weekIndex: 4, anchorDate: '2026-11-09' },
      { accountId: 'acc_admin', role: 'ADMIN' }
    );

    const oneOnOneCell = grid.days[0].cells['09:00'];
    expect(oneOnOneCell.coursewares).toEqual([
      {
        coursewareId: 'cw_stu',
        title: 'Student CW',
        coverKey: 'cw/stu.png',
        levelId: 'lvl_stu',
        levelNameEn: 'Stu Level',
        sampleImageKeys: ['st1'],
        processNote: 'Student note',
      },
    ]);
    expect(oneOnOneCell.coursewareTitle).toBe('Student CW');
    expect(oneOnOneCell.processNote).toBe('Student note');

    const groupCell = grid.days[2].cells['18:00'];
    expect(groupCell.coursewares).toEqual([
      {
        coursewareId: 'cw_cls',
        title: 'Class CW',
        coverKey: 'cw/cls.png',
        levelId: 'lvl_cls',
        levelNameEn: 'Cls Level',
        sampleImageKeys: ['cl1', 'cl2'],
        processNote: 'Class note',
      },
    ]);
    expect(groupCell.coursewareTitle).toBe('Class CW');
    expect(groupCell.processNote).toBe('Class note');

    // Empty material => empty coursewares list and null legacy fields
    const emptyService = new CalendarGridService({
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: { findHoldsByStudentInRange: jest.fn().mockResolvedValue([]) } as never,
      classStudentMapper: {
        listStudentGroupMemberships: jest.fn().mockResolvedValue([]),
      } as never,
      classMapper: { findById: jest.fn().mockResolvedValue(null) } as never,
      teacherProfileMapper: {
        findAllWithDetails: jest.fn().mockResolvedValue([]),
        findById: jest.fn().mockResolvedValue(null),
      } as never,
      studentProfileMapper: {
        findByIds: jest.fn().mockResolvedValue(
          new Map([['stu_1', { id: 'stu_1', englishName: 'Mia', studentNote: null }]])
        ),
      } as never,
      learningProgressMapper: {
        listActiveByTarget: jest.fn().mockResolvedValue([]),
      } as never,
      coursewareMapper: { findById: jest.fn() } as never,
      coursewareLevelMapper: { findById: jest.fn() } as never,
      now: fixedNow,
    });
    const emptyGrid = await emptyService.getStudentWeekGrid(
      { studentProfileId: 'stu_1', cycleOffset: 0, weekIndex: 4, anchorDate: '2026-11-09' },
      { accountId: 'acc_admin', role: 'ADMIN' }
    );
    const emptyCell = emptyGrid.days[0].cells['09:00'];
    expect(emptyCell.coursewares).toEqual([]);
    expect(emptyCell.coursewareTitle).toBeNull();
    expect(emptyCell.coursewareUrl).toBeNull();
    expect(emptyCell.processNote).toBeNull();
  });

  it('populates group class week grid lesson cells with class coursewares', async () => {
    const classMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'cls_1',
        name: 'Alpha Group',
        shortName: 'ALP',
        monitorProfileId: 'mon_1',
        teacherProfileId: null,
        status: 'ACTIVE',
      }),
    };
    const timeslotMapper = {
      findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([
        makeTimeslot({
          id: 'ts_group_grid',
          slotKind: 'GROUP',
          scheduleKind: 'FIXED',
          status: 'SCHEDULED',
          lessonDate: '2026-11-30',
          slotStartAt: '10:00',
          slotEndAt: '11:00',
          lessonStartAt: new Date('2026-11-30T02:00:00.000Z'),
          originalTeacherId: 'tch_1',
          currentTeacherId: 'tch_1',
          classId: 'cls_1',
        }),
      ]),
      countUnscheduledByClasses: jest.fn().mockResolvedValue(new Map([['cls_1', 0]])),
    };
    const service = new CalendarGridService({
      classMapper: classMapper as never,
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: {
        findHoldsByClassIdsInRange: jest.fn().mockResolvedValue([]),
      } as never,
      slotOverrideMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      teacherProfileMapper: {
        findByIds: jest.fn().mockResolvedValue([]),
        findById: jest.fn().mockResolvedValue(null),
      } as never,
      learningProgressMapper: {
        listActiveByTarget: jest.fn().mockResolvedValue([
          { coursewareId: 'cw_grp', currentLevelId: 'lvl_grp', processNote: 'Group note' },
        ]),
      } as never,
      coursewareMapper: {
        findById: jest
          .fn()
          .mockResolvedValue({ id: 'cw_grp', nameEn: 'Group CW', nameZh: '', coverKey: 'cw/g.png' }),
      } as never,
      coursewareLevelMapper: {
        findById: jest.fn().mockResolvedValue({
          id: 'lvl_grp',
          nameEn: 'Group Level',
          sampleImageKeys: ['g1', 'g2'],
        }),
      } as never,
      now: fixedNow,
    });

    const grid = await service.getGroupClassWeekGrid(
      { classId: 'cls_1', anchorDate: '2026-11-30' },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );

    const cell = grid.days[0].cells['10:00'];
    expect(cell.color).toBe('TEAL_GROUP');
    expect(cell.coursewares).toEqual([
      {
        coursewareId: 'cw_grp',
        title: 'Group CW',
        coverKey: 'cw/g.png',
        levelId: 'lvl_grp',
        levelNameEn: 'Group Level',
        sampleImageKeys: ['g1', 'g2'],
        processNote: 'Group note',
      },
    ]);
    expect(cell.coursewareTitle).toBe('Group CW');
    expect(cell.coursewareUrl).toBe('cw/g.png');
    expect(cell.processNote).toBe('Group note');
  });

  it('truncates student group lessons before bound_at, marks CLASS_ARCHIVED_READONLY, and locks parent QR to originalTeacherId', async () => {
    const timeslotMapper = {
      findStudent1v1LessonsInRange: jest.fn().mockResolvedValue([
        makeTimeslot({
          id: 'ts_stu_1v1',
          slotKind: 'ONE_ON_ONE',
          scheduleKind: 'TEMP',
          status: 'SCHEDULED',
          lessonDate: '2026-12-01',
          slotStartAt: '09:00',
          slotEndAt: '09:30',
          lessonStartAt: new Date('2026-12-01T01:00:00.000Z'),
          originalTeacherId: 'tch_orig',
          currentTeacherId: 'tch_cover',
          studentProfileId: 'stu_1',
          actualStudentProfileId: 'stu_1',
        }),
      ]),
      findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([
        // Before boundAt (2026-12-02) -> MUST be truncated
        makeTimeslot({
          id: 'ts_grp_before_bound',
          slotKind: 'GROUP',
          scheduleKind: 'FIXED',
          status: 'COMPLETED',
          lessonDate: '2026-12-01',
          slotStartAt: '18:00',
          slotEndAt: '19:00',
          lessonStartAt: new Date('2026-12-01T10:00:00.000Z'),
          originalTeacherId: 'tch_orig',
          currentTeacherId: 'tch_orig',
          classId: 'cls_active',
        }),
        // On/after boundAt -> MUST be projected
        makeTimeslot({
          id: 'ts_grp_after_bound',
          slotKind: 'GROUP',
          scheduleKind: 'FIXED',
          status: 'SCHEDULED',
          lessonDate: '2026-12-03',
          slotStartAt: '18:00',
          slotEndAt: '19:00',
          lessonStartAt: new Date('2026-12-03T10:00:00.000Z'),
          originalTeacherId: 'tch_orig',
          currentTeacherId: 'tch_orig',
          classId: 'cls_active',
        }),
        // Archived readonly class lesson before unboundAt -> MUST be projected with isGroupArchivedReadOnly + isReadOnly
        makeTimeslot({
          id: 'ts_grp_archived',
          slotKind: 'GROUP',
          scheduleKind: 'FIXED',
          status: 'COMPLETED',
          lessonDate: '2026-12-02',
          slotStartAt: '19:00',
          slotEndAt: '20:00',
          lessonStartAt: new Date('2026-12-02T11:00:00.000Z'),
          originalTeacherId: 'tch_orig',
          currentTeacherId: 'tch_orig',
          classId: 'cls_arch',
        }),
      ]),
    };

    const classStudentMapper = {
      listStudentGroupMemberships: jest.fn().mockResolvedValue([
        {
          classId: 'cls_active',
          status: 'ACTIVE',
          boundAt: new Date('2026-12-02T00:00:00.000Z'),
          unboundAt: null,
        },
        {
          classId: 'cls_arch',
          status: 'CLASS_ARCHIVED_READONLY',
          boundAt: new Date('2026-11-01T00:00:00.000Z'),
          unboundAt: new Date('2026-12-05T00:00:00.000Z'),
        },
      ]),
    };

    const service = new CalendarGridService({
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: { findHoldsByStudentInRange: jest.fn().mockResolvedValue([]) } as never,
      classStudentMapper: classStudentMapper as never,
      studentProfileMapper: {
        isOwnedByAccount: jest.fn().mockResolvedValue(true),
        findByIds: jest.fn().mockResolvedValue(
          new Map([
            ['stu_1', { id: 'stu_1', englishName: 'Mia', studentNote: 'Private 1v1 note', status: 'ACTIVE' }],
          ])
        ),
      } as never,
      teacherProfileMapper: {
        findAllWithDetails: jest.fn().mockResolvedValue([
          { id: 'tch_orig', displayName: 'Orig T', monitorProfileId: 'mon_orig', classinQrKey: 'qr_1' },
          { id: 'tch_cover', displayName: 'Cover T', monitorProfileId: 'mon_cover', classinQrKey: 'qr_2' },
        ]),
      } as never,
      classMapper: {
        findById: jest.fn(async (cid: string) => ({
          id: cid,
          shortName: cid === 'cls_arch' ? 'G-Arch' : 'G-Act',
          monitorProfileId: 'mon_grp',
        })),
      } as never,
      monitorProfileMapper: {
        findById: jest.fn(async (mid: string) => ({
          id: mid,
          displayName: mid,
          wechatQrKey: `qr_${mid}`,
        })),
      } as never,
      now: fixedNow,
    });

    const grid = await service.getStudentWeekGrid(
      { studentProfileId: 'stu_1', cycleOffset: 0, weekIndex: 4, anchorDate: '2026-11-09' },
      { accountId: 'acc_parent', role: 'PARENT' }
    );

    expect(grid.serverNowMs).toBe(fixedNow());
    expect(grid.isArchivedReadOnly).toBe(false);

    // 1v1 subbed cell locks monitor QR to originalTeacherId (mon_orig)
    const cell1v1 = grid.days[1].cells['09:00'];
    expect(cell1v1.monitorProfileId).toBe('mon_orig');
    expect(cell1v1.monitorWechatQrKey).toBe('qr_mon_orig');
    expect(cell1v1.studentEnglishName).toBe('Mia');
    expect(cell1v1.studentNote).toBe('Private 1v1 note');

    // Pre-boundAt group lesson (2026-12-01 18:00) was truncated -> GRAY_OFF
    expect(grid.days[1].cells['18:00'].color).toBe('GRAY_OFF');

    // Post-boundAt active group lesson (2026-12-03 18:00) is projected, with studentNote: null
    const activeGrp = grid.days[3].cells['18:00'];
    expect(activeGrp.color).toBe('TEAL_GROUP');
    expect(activeGrp.studentNote).toBeNull();
    expect(activeGrp.isGroupArchivedReadOnly).toBeUndefined();

    // CLASS_ARCHIVED_READONLY lesson (2026-12-02 19:00) is projected with isGroupArchivedReadOnly & isReadOnly
    const archGrp = grid.days[2].cells['19:00'];
    expect(archGrp.color).toBe('TEAL_GROUP');
    expect(archGrp.isGroupArchivedReadOnly).toBe(true);
    expect(archGrp.isReadOnly).toBe(true);
    expect(archGrp.studentNote).toBeNull();
  });
});

describe('Step 2 M3A-2/3/4 Cross-Price-Change, M1B Penetration, Group Grid & Monitor Load', () => {
  const fixedNow = () => new Date('2026-12-01T02:00:00.000Z').getTime(); // 2026-12-01 10:00 UTC+8

  it('PARENT TEMP_1V1 submitBatch matches effective price tier on >= pendingEffectiveDate without CROSS_PRICE_CYCLE_FORBIDDEN', async () => {
    const { db, client } = createFakeDb();
    const timeslotMapper = {
      lockUnscheduled1v1ForScheduling: jest.fn().mockResolvedValue([makeTimeslot({ id: 'ts_new_120' })]),
      lockUnscheduled1v1ForTempCrossTier: jest.fn(),
      markScheduled: jest.fn().mockResolvedValue(undefined),
      countEffectiveByStudent: jest.fn().mockResolvedValue(2),
      countUnscheduledByStudent: jest.fn().mockResolvedValue(2),
    };
    const engine = new SchedulingEngineService({
      db,
      scheduleBatchTaskMapper: {
        findByIdempotencyKey: jest.fn().mockResolvedValue(null),
        insert: jest.fn().mockResolvedValue({ id: 'batch_1' }),
      } as never,
      studentProfileMapper: {
        isOwnedByAccount: jest.fn().mockResolvedValue(true),
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'stu_1' }),
      } as never,
      slotOverrideMapper: { lockByTeacherSlots: jest.fn().mockResolvedValue([]) } as never,
      occupancyMapper: {
        insertOccupanciesStrict: jest.fn().mockResolvedValue(undefined),
        findStudentHoldConflicts: jest.fn().mockResolvedValue([]),
      } as never,
      timeslotMapper: timeslotMapper as never,
      classStudentMapper: { listActiveClassIdsByStudent: jest.fn().mockResolvedValue([]) } as never,
      studentScheduleConflictChecker: {
        assertNoOverlap: jest.fn().mockResolvedValue(undefined),
      } as never,
      entityStateLogMapper: { append: jest.fn().mockResolvedValue(undefined) } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(
          makeTeacherCtx({
            currentPricePoints: 100,
            pendingPriceSchedule: {
              effectiveDate: '2026-12-04',
              toPriceTierId: 'tier_120',
              toPricePoints: 120,
            },
            weeklyTemplate: {
              '1': [],
              '2': [],
              '3': [],
              '4': [],
              '5': ['09:00'],
              '6': [],
              '7': [],
            },
          })
        ),
      },
      now: fixedNow,
    });

    // 2026-12-04 is Friday (>= effectiveDate 2026-12-04 -> effective price 120)
    await expect(
      engine.submitBatch(
        {
          mode: 'TEMP_1V1',
          teacherId: 'tch_1',
          studentProfileId: 'stu_1',
          priceTierPoints: 100,
          slots: [{ lessonDate: '2026-12-04', slotStartAt: '09:00' }],
        },
        { accountId: 'acc_parent', role: 'PARENT' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'PRICE_TIER_MISMATCH' });

    const res = await engine.submitBatch(
      {
        mode: 'TEMP_1V1',
        teacherId: 'tch_1',
        studentProfileId: 'stu_1',
        priceTierPoints: 120,
        slots: [{ lessonDate: '2026-12-04', slotStartAt: '09:00' }],
      },
      { accountId: 'acc_parent', role: 'PARENT' }
    );
    expect(res.scheduledCount).toBe(1);
    expect(timeslotMapper.lockUnscheduled1v1ForScheduling).toHaveBeenCalledWith(
      'stu_1',
      120,
      1,
      client
    );
  });

  it('getTeacherWeekGrid populates dateEffectivePriceMap and marks M1B PARENT_TEACHER_PICK child conflicts (including group half-slots) and out-of-window slots', async () => {
    // 2026-12-01 is Tuesday; weekStart=2026-11-30 (Mon) .. 2026-12-06 (Sun)
    // 1..7 days from 2026-12-01 = 2026-12-02 .. 2026-12-08
    // So 2026-11-30 (Mon) and 2026-12-01 (Tue) are outside 1..7 days -> GRAY_OFF in PARENT_TEACHER_PICK
    const service = new CalendarGridService({
      timeslotMapper: {
        findTeacherLessonsInRange: jest.fn().mockResolvedValue([]),
        findStudent1v1LessonsInRange: jest.fn().mockResolvedValue([
          makeTimeslot({
            id: 'ts_stu_1v1',
            lessonDate: '2026-12-02',
            slotStartAt: '09:00',
            slotEndAt: '09:30',
          }),
        ]),
        findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([
          makeTimeslot({
            id: 'ts_stu_grp',
            slotKind: 'GROUP',
            classId: 'cls_1',
            lessonDate: '2026-12-03',
            slotStartAt: '14:00',
            slotEndAt: '15:00',
          }),
        ]),
      } as never,
      occupancyMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      slotOverrideMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      studentProfileMapper: {
        listByParentAccount: jest.fn().mockResolvedValue([{ id: 'stu_1' }]),
        findByIds: jest.fn().mockResolvedValue([]),
      } as never,
      classStudentMapper: {
        listStudentGroupMemberships: jest.fn().mockResolvedValue([
          { classId: 'cls_1', status: 'ACTIVE', boundAt: null, unboundAt: null },
        ]),
      } as never,
      teacherProfileMapper: { findByIds: jest.fn().mockResolvedValue([]) } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(
          makeTeacherCtx({
            currentPricePoints: 100,
            pendingPriceSchedule: {
              effectiveDate: '2026-12-04',
              toPriceTierId: 'tier_120',
              toPricePoints: 120,
            },
            weeklyTemplate: {
              '1': ['09:00'], // 2026-11-30 (outside 1..7)
              '2': ['09:00'], // 2026-12-01 (today, outside 1..7)
              '3': ['09:00', '10:00'], // 2026-12-02 (09:00 1v1 conflict, 10:00 open)
              '4': ['14:00', '14:30'], // 2026-12-03 (both group halves conflict)
              '5': ['09:00'], // 2026-12-04 (open, price 120)
              '6': [],
              '7': [],
            },
          })
        ),
      },
      now: fixedNow,
    });

    const grid = await service.getTeacherWeekGrid(
      {
        teacherId: 'tch_1',
        anchorDate: '2026-11-30',
        studentProfileId: 'stu_1',
        bookingMode: 'PARENT_TEACHER_PICK',
      },
      { accountId: 'acc_parent', role: 'PARENT' }
    );

    expect(grid.dateEffectivePriceMap).toEqual({
      '2026-11-30': 100,
      '2026-12-01': 100,
      '2026-12-02': 100,
      '2026-12-03': 100,
      '2026-12-04': 120,
      '2026-12-05': 120,
      '2026-12-06': 120,
    });

    // Outside 1..7 days -> GRAY_OFF without CHILD_CONFLICT (only GREEN_OPEN maps to GRAY_EXPIRED)
    expect(grid.days[0].cells['09:00'].color).toBe('GRAY_OFF');
    expect(grid.days[0].cells['09:00'].conflictReason).toBeUndefined();
    expect(grid.days[1].cells['09:00'].color).toBe('GRAY_OFF');

    // 2026-12-02: 09:00 conflicts with 1v1, 10:00 is GREEN_OPEN
    expect(grid.days[2].cells['09:00'].color).toBe('GRAY_OFF');
    expect(grid.days[2].cells['09:00'].conflictReason).toBe('CHILD_CONFLICT');
    expect(grid.days[2].cells['10:00'].color).toBe('GREEN_OPEN');

    // 2026-12-03: 14:00 and 14:30 (second half of group lesson) both marked CHILD_CONFLICT
    expect(grid.days[3].cells['14:00'].color).toBe('GRAY_OFF');
    expect(grid.days[3].cells['14:00'].conflictReason).toBe('CHILD_CONFLICT');
    expect(grid.days[3].cells['14:30'].color).toBe('GRAY_OFF');
    expect(grid.days[3].cells['14:30'].conflictReason).toBe('CHILD_CONFLICT');

    // 2026-12-04: GREEN_OPEN
    expect(grid.days[4].cells['09:00'].color).toBe('GREEN_OPEN');
  });

  it('getGroupClassWeekGrid overlays lead teacher 2-slot open windows, fixes G-HOLD spanRows=2, returns groupMeta, and allows teacher read-only only for archived/dissolved classes', async () => {
    const classMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'cls_1',
        name: 'Alpha Group',
        shortName: 'ALP',
        monitorProfileId: 'mon_1',
        teacherProfileId: 'tch_1',
        status: 'ACTIVE',
      }),
    };
    const timeslotMapper = {
      findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([]),
      countUnscheduledByClasses: jest.fn().mockResolvedValue(new Map([['cls_1', 3]])),
      findTeacherLessonsInRange: jest.fn().mockResolvedValue([]),
      hasTeacherTaughtInClass: jest.fn().mockResolvedValue(false),
    };
    const occupancyMapper = {
      findHoldsByClassIdsInRange: jest.fn().mockResolvedValue([
        {
          id: 'occ_hold',
          lessonDate: '2026-12-02',
          slotStartAt: '10:00',
          occupancyKind: 'RENEWAL_HOLD',
          renewalOrderId: 'ord_h1',
        },
      ]),
      findByTeacherInRange: jest.fn().mockResolvedValue([]),
    };

    const service = new CalendarGridService({
      classMapper: classMapper as never,
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: occupancyMapper as never,
      slotOverrideMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      teacherProfileMapper: {
        findByIds: jest.fn().mockResolvedValue([{ id: 'tch_1', displayName: 'Alice' }]),
      } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(
          makeTeacherCtx({
            displayName: 'Alice',
            weeklyTemplate: {
              '1': ['09:00', '09:30', '11:00'], // 09:00+09:30 -> 2-slot GREEN_OPEN; 11:00 alone -> GRAY_OFF
              '2': [],
              '3': ['10:00', '10:30'], // occupied by G-HOLD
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

    // Teacher blocked on ACTIVE class
    await expect(
      service.getGroupClassWeekGrid(
        { classId: 'cls_1', anchorDate: '2026-11-30' },
        { accountId: 'acc_tch', role: 'TEACHER', teacherProfileId: 'tch_1' }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });

    const monGrid = await service.getGroupClassWeekGrid(
      { classId: 'cls_1', anchorDate: '2026-11-30' },
      { accountId: 'acc_mon', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(monGrid.groupMeta).toEqual({
      classId: 'cls_1',
      className: 'Alpha Group',
      shortName: 'ALP',
      unscheduledCount: 3,
      isArchivedReadOnly: false,
      leadTeacherId: 'tch_1',
      leadTeacherName: 'Alice',
    });
    // Mon 09:00 (past 2026-11-30) -> GRAY_EXPIRED spanRows 2; 09:30 -> coveredByPrevSlot
    expect(monGrid.days[0].cells['09:00'].color).toBe('GRAY_EXPIRED');
    expect(monGrid.days[0].cells['09:00'].spanRows).toBe(2);
    expect(monGrid.days[0].cells['09:30'].coveredByPrevSlot).toBe(true);
    // Mon 11:00 single-slot fragment (past) -> GRAY_OFF (only GREEN_OPEN maps to GRAY_EXPIRED)
    expect(monGrid.days[0].cells['11:00'].color).toBe('GRAY_OFF');
    // Wed 10:00 G-HOLD -> spanRows 2 and 10:30 coveredByPrevSlot
    expect(monGrid.days[2].cells['10:00'].color).toBe('RENEWAL_HOLD');
    expect(monGrid.days[2].cells['10:00'].spanRows).toBe(2);
    expect(monGrid.days[2].cells['10:30'].coveredByPrevSlot).toBe(true);

    // Archived class: allow covering teacher read-only
    classMapper.findById.mockResolvedValueOnce({
      id: 'cls_1',
      name: 'Alpha Group',
      shortName: 'ALP',
      monitorProfileId: 'mon_1',
      teacherProfileId: 'tch_other',
      status: 'ARCHIVED',
    });
    timeslotMapper.hasTeacherTaughtInClass.mockResolvedValueOnce(true);
    const tchGrid = await service.getGroupClassWeekGrid(
      { classId: 'cls_1', anchorDate: '2026-11-30' },
      { accountId: 'acc_tch_cov', role: 'TEACHER', teacherProfileId: 'tch_cov' }
    );
    expect(tchGrid.isArchivedReadOnly).toBe(true);
    expect(tchGrid.groupMeta?.isArchivedReadOnly).toBe(true);
  });

  it('getMonitorTeachersWeeklyLoad aggregates scoped teachers weeklyBookedCount & weeklyCapacity and searchStudentCandidates returns tiersByPrice, contactPhoneLast4 & holder info', async () => {
    const gridService = new CalendarGridService({
      teacherProfileMapper: {
        findAllWithDetails: jest.fn().mockResolvedValue([
          {
            id: 'tch_1',
            displayName: 'Alice',
            priceTierPoints: 100,
            status: 'ACTIVE',
            resignationDate: null,
            monitorProfileId: 'mon_1',
          },
          {
            id: 'tch_2',
            displayName: 'Bob',
            priceTierPoints: 120,
            status: 'ACTIVE',
            resignationDate: null,
            monitorProfileId: 'mon_2',
          },
        ]),
      } as never,
      timeslotMapper: {
        countWeeklyBookedByTeachers: jest.fn().mockResolvedValue(new Map([['tch_1', 3]])),
      } as never,
      teacherWeeklyTemplateMapper: {
        findByTeacherId: jest.fn().mockResolvedValue({
          teacherId: 'tch_1',
          slotsByDay: { '1': ['09:00', '09:30'], '2': ['10:00'], '3': [], '4': [], '5': [], '6': [], '7': [] },
        }),
      } as never,
      slotOverrideMapper: {
        findByTeacherInRange: jest.fn().mockResolvedValue([
          { lessonDate: '2026-12-01', slotStartAt: '10:00', overrideType: 'LEAVE_UNAVAILABLE' },
          { lessonDate: '2026-12-03', slotStartAt: '14:00', overrideType: 'TEMP_OPEN' },
        ]),
      } as never,
    });

    const load = await gridService.getMonitorTeachersWeeklyLoad('2026-11-30', {
      accountId: 'acc_mon_1',
      role: 'MONITOR',
      monitorProfileId: 'mon_1',
    });
    expect(load).toEqual([
      {
        teacherId: 'tch_1',
        displayName: 'Alice',
        priceTierPoints: 100,
        status: 'ACTIVE',
        resignationDate: null,
        weeklyBookedCount: 3,
        weeklyCapacity: 3, // 2 (Mon) + 0 (Tue leave) + 1 (Thu temp open) = 3
      },
    ]);

    const engine = new SchedulingEngineService({
      studentProfileMapper: {
        searchOrderCandidatesByNickname: jest.fn().mockResolvedValue([
          { id: 'stu_1', nickname: 'Mia', status: 'ACTIVE', contactPhoneLast4: '5678' },
        ]),
      } as never,
      timeslotMapper: {
        listUnscheduledSummaryByStudent: jest.fn().mockResolvedValue([
          { priceTierPoints: 100, extraPrepFeePoints: 0, lessonCount: 2 },
          { priceTierPoints: 120, extraPrepFeePoints: 0, lessonCount: 1 },
        ]),
        findLastPaid1v1HoldersByStudents: jest.fn().mockResolvedValue(
          new Map([
            [
              'stu_1',
              {
                holderAccountId: 'acc_mon_2',
                holderMonitorProfileId: 'mon_2',
                holderMonitorName: 'Monitor Two',
              },
            ],
          ])
        ),
      } as never,
      studentScheduleConflictChecker: {
        findOverlap: jest.fn().mockResolvedValue(null),
      } as never,
    });

    const searchRes = await engine.searchStudentCandidates(
      { q: 'Mia', lessonDate: '2026-12-02', slotStartAt: '09:00', count: 1 },
      { accountId: 'acc_mon_1', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    expect(searchRes.items).toEqual([
      {
        id: 'stu_1',
        nickname: 'Mia',
        status: 'ACTIVE',
        availableLessonCount: 3,
        hasSlotConflict: false,
        tiersByPrice: [
          { priceTierPoints: 100, unscheduledCount: 2 },
          { priceTierPoints: 120, unscheduledCount: 1 },
        ],
        contactPhoneLast4: '5678',
        lastPaid1v1HolderMonitorName: 'Monitor Two',
        isCrossMonitorLastHolder: true,
      },
    ]);
  });
});

describe('ClassScheduleService & SlotOverrideService leave override lifecycle', () => {
  it('syncFirstScheduledAt backfills null firstScheduledAt and avoids overwriting existing date', async () => {
    const { client } = createFakeDb();
    const earliest = new Date('2026-12-10T01:00:00.000Z');
    const findEarliestScheduledAtByClass = jest.fn();
    const findById = jest.fn();
    const updateClass = jest.fn().mockResolvedValue(undefined);

    const svc = new ClassScheduleService({
      timeslotMapper: { findEarliestScheduledAtByClass } as unknown as TimeslotMapper,
      classMapper: { findById, updateClass } as never,
    });

    findEarliestScheduledAtByClass.mockResolvedValueOnce(null);
    await expect(svc.syncFirstScheduledAt(client, 'cls_empty')).resolves.toBeNull();
    expect(findById).not.toHaveBeenCalled();

    findEarliestScheduledAtByClass.mockResolvedValueOnce(earliest);
    findById.mockResolvedValueOnce(null);
    await expect(svc.syncFirstScheduledAt(client, 'cls_missing')).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'CLASS_NOT_FOUND',
    });

    findEarliestScheduledAtByClass.mockResolvedValueOnce(earliest);
    findById.mockResolvedValueOnce({ id: 'cls_1', firstScheduledAt: null });
    await expect(svc.syncFirstScheduledAt(client, 'cls_1')).resolves.toEqual(earliest);
    expect(updateClass).toHaveBeenCalledWith('cls_1', { firstScheduledAt: earliest }, client);

    updateClass.mockClear();
    findEarliestScheduledAtByClass.mockResolvedValueOnce(earliest);
    findById.mockResolvedValueOnce({ id: 'cls_2', firstScheduledAt: earliest });
    await expect(svc.syncFirstScheduledAt(client, 'cls_2')).resolves.toEqual(earliest);
    expect(updateClass).not.toHaveBeenCalled();
  });

  it('applyTeacherLeaveOverrides & restoreTeacherLeaveOverrides preserve TEMP_OPEN and clean TEMPLATE', async () => {
    const { client } = createFakeDb();
    const lockByTeacherSlots = jest.fn();
    const upsertOverride = jest.fn().mockResolvedValue({});
    const deleteOverride = jest.fn().mockResolvedValue(1);

    const svc = new SlotOverrideService({
      slotOverrideMapper: {
        lockByTeacherSlots,
        upsertOverride,
        deleteOverride,
      } as never,
    });

    await svc.applyTeacherLeaveOverrides(client, {
      teacherId: 'tch_1',
      slots: [],
      actorAccountId: 'acc_adm',
    });
    expect(lockByTeacherSlots).not.toHaveBeenCalled();

    lockByTeacherSlots.mockResolvedValueOnce([
      {
        lessonDate: '2026-12-20',
        slotStartAt: '09:00',
        overrideType: 'TEMP_OPEN',
      },
    ]);
    await svc.applyTeacherLeaveOverrides(client, {
      teacherId: 'tch_1',
      slots: [
        { lessonDate: '2026-12-20', slotStartAt: '10:00' },
        { lessonDate: '2026-12-20', slotStartAt: '09:00' },
      ],
      reason: 'Sick leave',
      actorAccountId: 'acc_adm',
    });
    expect(upsertOverride).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        slotStartAt: '09:00',
        overrideType: 'LEAVE_UNAVAILABLE',
        sourceBefore: 'TEMP_OPEN',
      }),
      client
    );
    expect(upsertOverride).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        slotStartAt: '10:00',
        overrideType: 'LEAVE_UNAVAILABLE',
        sourceBefore: 'TEMPLATE',
      }),
      client
    );

    upsertOverride.mockClear();
    await svc.restoreTeacherLeaveOverrides(client, { teacherId: 'tch_1', slots: [] });

    lockByTeacherSlots.mockResolvedValueOnce([
      {
        lessonDate: '2026-12-20',
        slotStartAt: '09:00',
        overrideType: 'LEAVE_UNAVAILABLE',
        sourceBefore: 'TEMP_OPEN',
        reason: 'Extra',
        createdBy: 'acc_tch',
      },
      {
        lessonDate: '2026-12-20',
        slotStartAt: '10:00',
        overrideType: 'LEAVE_UNAVAILABLE',
        sourceBefore: 'TEMPLATE',
      },
      {
        lessonDate: '2026-12-20',
        slotStartAt: '11:00',
        overrideType: 'LOCKED_UNAVAILABLE',
        sourceBefore: 'TEMPLATE',
      },
    ]);

    await svc.restoreTeacherLeaveOverrides(client, {
      teacherId: 'tch_1',
      slots: [
        { lessonDate: '2026-12-20', slotStartAt: '09:00' },
        { lessonDate: '2026-12-20', slotStartAt: '10:00' },
        { lessonDate: '2026-12-20', slotStartAt: '11:00' },
      ],
    });
    expect(upsertOverride).toHaveBeenCalledTimes(1);
    expect(upsertOverride).toHaveBeenCalledWith(
      expect.objectContaining({
        slotStartAt: '09:00',
        overrideType: 'TEMP_OPEN',
        sourceBefore: null,
      }),
      client
    );
    expect(deleteOverride).toHaveBeenCalledTimes(1);
    expect(deleteOverride).toHaveBeenCalledWith('tch_1', '2026-12-20', '10:00', client);
  });

  it('CalendarGridService.getTodayDispatch uses EntityDisplayCacheService (zero petName) and preserves live studentNote/status boundary', async () => {
    const fixedNow = () => new Date('2026-03-16T01:00:00.000Z').getTime(); // 2026-03-16 09:00 UTC+8

    const findMinimalByIds = jest.fn();
    const findMonitorByIds = jest.fn();
    const findStudentByIds = jest.fn().mockResolvedValue(
      new Map([
        [
          'stu_1',
          {
            id: 'stu_1',
            nickname: 'Leo01',
            englishName: 'Leo01',
            realName: 'SecretPetName',
            studentNote: 'Live DB Note',
            status: 'ACTIVE',
          },
        ],
      ])
    );

    const cache = new EntityDisplayCacheService({
      studentProfileMapper: {
        findByIds: jest.fn().mockResolvedValue(
          new Map([
            [
              'stu_1',
              {
                id: 'stu_1',
                nickname: 'LeoCached',
                realName: 'SecretPetName',
                status: 'ACTIVE',
              },
            ],
          ])
        ) as never,
      },
      classMapper: {
        findByIds: jest.fn().mockResolvedValue(
          new Map([
            [
              'cls_1',
              {
                id: 'cls_1',
                name: 'GroupAlphaCached',
                shortName: 'GA',
                monitorProfileId: 'mon_2',
              },
            ],
          ])
        ) as never,
      },
      monitorProfileMapper: {
        findByIds: jest.fn().mockResolvedValue(
          new Map([['mon_2', { id: 'mon_2', displayName: 'MonitorTwoCached' }]])
        ) as never,
      },
    });

    const getStudentDisplaySpy = jest.spyOn(cache, 'getStudentDisplayByIds');
    const getStudentParentDisplaySpy = jest.spyOn(cache, 'getStudentParentDisplayByIds');
    const getClassDisplaySpy = jest.spyOn(cache, 'getClassDisplayByIds');
    const getMonitorDisplaySpy = jest.spyOn(cache, 'getMonitorDisplayByIds');

    const service = new CalendarGridService({
      teacherProfileMapper: {
        findAllWithDetails: jest.fn().mockResolvedValue([
          {
            id: 'tch_1',
            displayName: 'TeacherOne',
            monitorProfileId: 'mon_2',
            monitorDisplayName: null,
            priceTierPoints: 40,
            resignationDate: null,
          },
        ]),
      } as never,
      timeslotMapper: {
        findLessonsByDateForDispatch: jest.fn().mockResolvedValue([
          {
            id: 'ts_1',
            slotKind: 'ONE_ON_ONE',
            lessonDate: '2026-03-16',
            slotStartAt: '10:00',
            slotEndAt: '10:30',
            lessonStartAt: new Date('2026-03-16T02:00:00.000Z'),
            status: 'SCHEDULED',
            leaveState: 'NONE',
            originalTeacherId: 'tch_1',
            currentTeacherId: 'tch_1',
            studentProfileId: 'stu_1',
            actualStudentProfileId: 'stu_1',
            classId: null,
            holderAccountId: 'acc_mon_2',
          },
          {
            id: 'ts_2',
            slotKind: 'GROUP',
            lessonDate: '2026-03-16',
            slotStartAt: '11:00',
            slotEndAt: '12:00',
            lessonStartAt: new Date('2026-03-16T03:00:00.000Z'),
            status: 'SCHEDULED',
            leaveState: 'NONE',
            originalTeacherId: 'tch_1',
            currentTeacherId: 'tch_1',
            studentProfileId: null,
            actualStudentProfileId: null,
            classId: 'cls_1',
            holderAccountId: 'acc_mon_2',
          },
        ]),
        countWeeklyBookedByTeachers: jest.fn().mockResolvedValue(new Map()),
        findTeacherLessonsInRange: jest.fn().mockResolvedValue([
          {
            id: 'ts_1',
            slotKind: 'ONE_ON_ONE',
            lessonDate: '2026-03-16',
            slotStartAt: '10:00',
            slotEndAt: '10:30',
            lessonStartAt: new Date('2026-03-16T02:00:00.000Z'),
            status: 'SCHEDULED',
            leaveState: 'NONE',
            originalTeacherId: 'tch_1',
            currentTeacherId: 'tch_1',
            studentProfileId: 'stu_1',
            actualStudentProfileId: 'stu_1',
            classId: null,
            holderAccountId: 'acc_mon_2',
          },
        ]),
      } as never,
      occupancyMapper: {
        findByDateForTeachers: jest.fn().mockResolvedValue([]),
        findByTeacherInRange: jest.fn().mockResolvedValue([]),
      } as never,
      teacherWeeklyTemplateMapper: {
        findAllByTeacherIds: jest.fn().mockResolvedValue(new Map()),
        findAllByTeacherId: jest.fn().mockResolvedValue({}),
      } as never,
      slotOverrideMapper: {
        findByDateForTeachers: jest.fn().mockResolvedValue([]),
        findByTeacherInRange: jest.fn().mockResolvedValue([]),
      } as never,
      studentProfileMapper: {
        findMinimalByIds,
        findByIds: findStudentByIds,
        findNamesByIds: jest.fn().mockResolvedValue(new Map()),
      } as never,
      classMapper: {
        findByIds: jest.fn().mockResolvedValue(
          new Map([
            [
              'cls_1',
              {
                id: 'cls_1',
                name: 'GroupAlphaStale',
                shortName: 'GA',
                monitorProfileId: 'mon_2',
              },
            ],
          ])
        ),
      } as never,
      monitorProfileMapper: {
        findByIds: findMonitorByIds,
      } as never,
      attendanceAnomalyMapper: {
        findActiveByTimeslotIds: jest.fn().mockResolvedValue([]),
      } as never,
      substitutionTicketMapper: {
        findLatestByTimeslotIds: jest.fn().mockResolvedValue(new Map()),
      } as never,
      now: fixedNow,
      entityDisplayCacheService: cache,
    });

    const dispatch = await service.getTodayDispatch(
      { dayOffset: 0, viewMode: 'TEACHER', scope: 'ALL' },
      { role: 'ADMIN', accountId: 'acc_admin' }
    );

    expect(getStudentDisplaySpy).toHaveBeenCalledWith(['stu_1']);
    expect(getStudentParentDisplaySpy).not.toHaveBeenCalled();
    expect(getClassDisplaySpy).toHaveBeenCalledWith(['cls_1']);
    expect(getMonitorDisplaySpy).toHaveBeenCalledWith(['mon_2']);
    expect(findMinimalByIds).not.toHaveBeenCalled();
    expect(findMonitorByIds).not.toHaveBeenCalled();

    const serialized = JSON.stringify(dispatch);
    expect(serialized).not.toContain('SecretPetName');
    expect(serialized).toContain('LeoCached');
    expect(serialized).toContain('GroupAlphaCached');
    expect(serialized).toContain('MonitorTwoCached');

    // Live studentNote/status boundary in getTeacherWeekGrid still queries studentProfileMapper.findByIds directly.
    await service.getTeacherWeekGrid(
      { teacherId: 'tch_1', cycleOffset: 0 },
      { role: 'ADMIN', accountId: 'acc_admin' }
    );
    expect(findStudentByIds).toHaveBeenCalledWith(['stu_1']);
  });

  it('CalendarGridService.getTeacherWeekGrid resolves coursewares and levels via EntityDisplayCacheService without N+1 findById calls', async () => {
    const fixedNow = () => new Date('2026-12-01T02:00:00.000Z').getTime();
    const cwFindById = jest.fn();
    const lvlFindById = jest.fn();
    const cwFindByIds = jest.fn().mockResolvedValue(
      new Map([
        [
          'cw_1',
          {
            id: 'cw_1',
            nameEn: 'Cached Phonics',
            nameZh: 'Cached Phonics ZH',
            coverKey: 'cw/cached.webp',
          },
        ],
      ])
    );
    const lvlFindByIds = jest.fn().mockResolvedValue(
      new Map([
        [
          'lvl_1',
          {
            id: 'lvl_1',
            coursewareId: 'cw_1',
            nameEn: 'Level 1 Cached',
            sampleImageKeys: ['lvl/1.webp'],
          },
        ],
      ])
    );

    const cache = new EntityDisplayCacheService({
      coursewareMapper: { findByIds: cwFindByIds } as never,
      coursewareLevelMapper: { findByIds: lvlFindByIds } as never,
    });
    const getCwSpy = jest.spyOn(cache, 'getCoursewareDisplayByIds');
    const getLvlSpy = jest.spyOn(cache, 'getCoursewareLevelDisplayByIds');

    const service = new CalendarGridService({
      timeslotMapper: {
        findTeacherLessonsInRange: jest.fn().mockResolvedValue([
          makeTimeslot({
            id: 'ts_cw_cache',
            slotKind: 'ONE_ON_ONE',
            scheduleKind: 'FIXED',
            status: 'SCHEDULED',
            lessonDate: '2026-12-01',
            slotStartAt: '10:00',
            slotEndAt: '10:30',
            lessonStartAt: new Date('2026-12-01T02:00:00.000Z'),
            originalTeacherId: 'tch_1',
            currentTeacherId: 'tch_1',
            studentProfileId: 'stu_1',
            actualStudentProfileId: 'stu_1',
          }),
        ]),
      } as never,
      occupancyMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      slotOverrideMapper: { findByTeacherInRange: jest.fn().mockResolvedValue([]) } as never,
      teacherProfileMapper: {
        findAllWithDetails: jest.fn().mockResolvedValue([
          { id: 'tch_1', displayName: 'TeacherOne', monitorProfileId: null },
        ]),
      } as never,
      studentProfileMapper: {
        findByIds: jest.fn().mockResolvedValue(
          new Map([
            ['stu_1', { id: 'stu_1', englishName: 'Leo', studentNote: '', status: 'ACTIVE' }],
          ])
        ),
      } as never,
      learningProgressMapper: {
        listActiveByTarget: jest.fn().mockResolvedValue([
          {
            coursewareId: 'cw_1',
            currentLevelId: 'lvl_1',
            processNote: 'Unit 1',
          },
        ]),
      } as never,
      coursewareMapper: { findById: cwFindById } as never,
      coursewareLevelMapper: { findById: lvlFindById } as never,
      attendanceAnomalyMapper: { findActiveByTimeslotIds: jest.fn().mockResolvedValue([]) } as never,
      substitutionTicketMapper: { findLatestByTimeslotIds: jest.fn().mockResolvedValue(new Map()) } as never,
      entityDisplayCacheService: cache,
      now: fixedNow,
    });

    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_1', cycleOffset: 0 },
      { role: 'ADMIN', accountId: 'acc_admin' }
    );

    expect(getCwSpy).toHaveBeenCalledWith(['cw_1']);
    expect(getLvlSpy).toHaveBeenCalledWith(['lvl_1']);
    expect(cwFindById).not.toHaveBeenCalled();
    expect(lvlFindById).not.toHaveBeenCalled();

    const cell = grid.days.find((d) => d.lessonDate === '2026-12-01')?.cells['10:00'];
    expect(cell?.coursewareTitle).toBe('Cached Phonics');
    expect(cell?.coursewareUrl).toBe('cw/cached.webp');
    expect(cell?.coursewares?.[0]).toMatchObject({
      coursewareId: 'cw_1',
      title: 'Cached Phonics',
      coverKey: 'cw/cached.webp',
      levelId: 'lvl_1',
      levelNameEn: 'Level 1 Cached',
      sampleImageKeys: ['lvl/1.webp'],
    });
  });
});

describe('SchedulingEngineService Week-4 current-cycle block guard', () => {
  const ANCHOR = '2026-12-28';
  const adminActor = { accountId: 'acc_admin', role: 'ADMIN' as const };

  function makeGuardTestEngine(opts: {
    nowIsoUtc: string;
    cycleAnchorDate?: string;
    systemConfigService?: { getGlobalCycleAnchorMonday: jest.Mock };
  }) {
    const { db } = createFakeDb();
    const teacherCtx = makeTeacherCtx({
      weeklyTemplate: {
        '1': ['09:00', '09:30', '10:00', '10:30'],
        '2': ['09:00', '09:30', '10:00', '10:30'],
        '3': ['09:00', '09:30', '10:00', '10:30'],
        '4': ['09:00', '09:30', '10:00', '10:30'],
        '5': ['09:00', '09:30', '10:00', '10:30'],
        '6': ['09:00', '09:30', '10:00', '10:30'],
        '7': ['09:00', '09:30', '10:00', '10:30'],
      },
    });
    const scheduleBatchTaskMapper = {
      findByIdempotencyKey: jest.fn().mockResolvedValue(null),
      insert: jest.fn().mockResolvedValue({}),
    };
    const studentProfileMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'stu_1' }),
    };
    const classMapper = {
      findByIdForShare: jest.fn().mockResolvedValue({
        id: 'cls_1',
        teacherProfileId: 'tch_1',
        monitorProfileId: 'mon_1',
      }),
    };
    const classStudentMapper = {
      listByClassId: jest.fn().mockResolvedValue([{ studentProfileId: 'stu_1' }]),
    };
    const slotOverrideMapper = {
      lockByTeacherSlots: jest.fn().mockResolvedValue([]),
    };
    const timeslotMapper = {
      lockUnscheduled1v1ForScheduling: jest.fn().mockResolvedValue([makeTimeslot({ id: 'ts_1' })]),
      lockUnscheduled1v1ForTempCrossTier: jest.fn().mockResolvedValue([makeTimeslot({ id: 'ts_1' })]),
      lockUnscheduledGroupByClassLimit: jest
        .fn()
        .mockResolvedValue([makeTimeslot({ id: 'ts_g1', slotKind: 'GROUP', classId: 'cls_1' })]),
      markScheduled: jest.fn().mockResolvedValue({}),
      countEffectiveByStudent: jest.fn().mockResolvedValue(1),
    };
    const occupancyMapper = {
      insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
    };
    const entityStateLogMapper = {
      append: jest.fn().mockResolvedValue({}),
    };
    const orderDeductionPort = {
      checkActiveAutoRenewalOrders: jest
        .fn()
        .mockResolvedValue({ hasProofPendingOrder: false, pendingOrderIds: [] }),
      cancelOrderWithClient: jest.fn().mockResolvedValue(undefined),
      createPreScheduledOrderWithClient: jest.fn().mockResolvedValue({
        id: 'ord_pre_1',
        source: 'PRE_SCHEDULED',
        preScheduleKind: 'FIXED',
        status: 'PENDING_PAYMENT',
        totalLessons: 1,
        expectedPoints: 100,
        receivedPoints: 0,
        overdueCancelAt: null,
        holderAccountId: 'acc_admin',
        parentAccountId: null,
      }),
    };
    const scheduleHoldPort = {
      isReady: jest.fn().mockReturnValue(true),
      releaseHolds: jest.fn().mockResolvedValue(undefined),
      reserveExplicitHolds: jest.fn().mockResolvedValue(undefined),
    };
    const conflictChecker = {
      assertNoOverlap: jest.fn().mockResolvedValue(undefined),
      collectGroupWarnings: jest.fn().mockResolvedValue([]),
    };

    const engine = new SchedulingEngineService({
      db,
      scheduleBatchTaskMapper: scheduleBatchTaskMapper as never,
      studentProfileMapper: studentProfileMapper as never,
      classMapper: classMapper as never,
      classStudentMapper: classStudentMapper as never,
      slotOverrideMapper: slotOverrideMapper as never,
      timeslotMapper: timeslotMapper as never,
      occupancyMapper: occupancyMapper as never,
      entityStateLogMapper: entityStateLogMapper as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue(teacherCtx),
      },
      orderDeductionPort: orderDeductionPort as never,
      scheduleHoldPort: scheduleHoldPort as never,
      studentScheduleConflictChecker: conflictChecker as never,
      cycleAnchorDate: opts.cycleAnchorDate ?? ANCHOR,
      systemConfigService: opts.systemConfigService as never,
      now: () => new Date(opts.nowIsoUtc).getTime(),
    });

    return engine;
  }

  it.each([
    { label: 'Week 1', nowIsoUtc: '2026-12-28T02:00:00.000Z', lessonDate: '2026-12-29' },
    { label: 'Week 2', nowIsoUtc: '2027-01-04T02:00:00.000Z', lessonDate: '2027-01-05' },
    { label: 'Week 3', nowIsoUtc: '2027-01-11T02:00:00.000Z', lessonDate: '2027-01-12' },
  ])('allows FIXED_4W and GROUP_4W for current cycle during $label', async ({ nowIsoUtc, lessonDate }) => {
    const engine = makeGuardTestEngine({ nowIsoUtc });

    await expect(
      engine.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_1',
          studentProfileId: 'stu_1',
          slots: [{ lessonDate, slotStartAt: '09:00' }],
        },
        adminActor
      )
    ).resolves.toMatchObject({ scheduledCount: 1 });

    await expect(
      engine.submitBatch(
        {
          mode: 'GROUP_4W',
          teacherId: 'tch_1',
          classId: 'cls_1',
          slots: [{ lessonDate, slotStartAt: '09:00' }],
        },
        adminActor
      )
    ).resolves.toMatchObject({ scheduledCount: 1 });
  });

  it('rejects FIXED_4W for current cycle during Week 4 with 400 CURRENT_CYCLE_WEEK4_FIXED_BLOCKED', async () => {
    const engine = makeGuardTestEngine({ nowIsoUtc: '2027-01-18T02:00:00.000Z' }); // Week 4 Mon

    await expect(
      engine.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_1',
          studentProfileId: 'stu_1',
          slots: [{ lessonDate: '2027-01-20', slotStartAt: '09:00' }],
        },
        adminActor
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'CURRENT_CYCLE_WEEK4_FIXED_BLOCKED',
    });
  });

  it('rejects GROUP_4W for current cycle during Week 4 with 400 CURRENT_CYCLE_WEEK4_FIXED_BLOCKED', async () => {
    const engine = makeGuardTestEngine({ nowIsoUtc: '2027-01-18T02:00:00.000Z' }); // Week 4 Mon

    await expect(
      engine.submitBatch(
        {
          mode: 'GROUP_4W',
          teacherId: 'tch_1',
          classId: 'cls_1',
          slots: [{ lessonDate: '2027-01-20', slotStartAt: '09:00' }],
        },
        adminActor
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'CURRENT_CYCLE_WEEK4_FIXED_BLOCKED',
    });
  });

  it('rejects FIXED_4W pre-schedule for current cycle during Week 4 with 400 CURRENT_CYCLE_WEEK4_FIXED_BLOCKED', async () => {
    const engine = makeGuardTestEngine({ nowIsoUtc: '2027-01-18T02:00:00.000Z' }); // Week 4 Mon

    await expect(
      engine.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_1',
          studentProfileId: 'stu_1',
          slots: [{ lessonDate: '2027-01-20', slotStartAt: '09:00' }],
          preSchedule: { enabled: true },
        },
        adminActor
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'CURRENT_CYCLE_WEEK4_FIXED_BLOCKED',
    });
  });

  it('allows FIXED_4W and GROUP_4W for next cycle during Week 4', async () => {
    const engine = makeGuardTestEngine({ nowIsoUtc: '2027-01-18T02:00:00.000Z' }); // Week 4 Mon

    await expect(
      engine.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_1',
          studentProfileId: 'stu_1',
          slots: [{ lessonDate: '2027-01-25', slotStartAt: '09:00' }], // Next cycle Week 1
        },
        adminActor
      )
    ).resolves.toMatchObject({ scheduledCount: 1 });

    await expect(
      engine.submitBatch(
        {
          mode: 'GROUP_4W',
          teacherId: 'tch_1',
          classId: 'cls_1',
          slots: [{ lessonDate: '2027-01-25', slotStartAt: '09:00' }], // Next cycle Week 1
        },
        adminActor
      )
    ).resolves.toMatchObject({ scheduledCount: 1 });
  });

  it('allows TEMP_1V1 and GROUP_MAKEUP for current cycle during Week 4', async () => {
    const engine = makeGuardTestEngine({ nowIsoUtc: '2027-01-18T02:00:00.000Z' }); // Week 4 Mon

    await expect(
      engine.submitBatch(
        {
          mode: 'TEMP_1V1',
          teacherId: 'tch_1',
          studentProfileId: 'stu_1',
          slots: [{ lessonDate: '2027-01-20', slotStartAt: '09:00' }],
        },
        adminActor
      )
    ).resolves.toMatchObject({ scheduledCount: 1 });

    await expect(
      engine.submitBatch(
        {
          mode: 'GROUP_MAKEUP',
          teacherId: 'tch_1',
          classId: 'cls_1',
          slots: [{ lessonDate: '2027-01-20', slotStartAt: '09:00' }],
        },
        adminActor
      )
    ).resolves.toMatchObject({ scheduledCount: 1 });
  });

  it('respects custom injected systemConfigService.getGlobalCycleAnchorMonday()', async () => {
    const getGlobalCycleAnchorMonday = jest.fn().mockResolvedValue('2027-01-04');
    // Under default anchor 2026-12-28, 2027-01-25 is Cycle 1 Week 1 (allowed).
    // Under custom anchor 2027-01-04, 2027-01-25 is Cycle 0 Week 4 (blocked for 2027-01-26).
    const engine = makeGuardTestEngine({
      nowIsoUtc: '2027-01-25T02:00:00.000Z',
      cycleAnchorDate: '2026-12-28',
      systemConfigService: { getGlobalCycleAnchorMonday },
    });

    await expect(
      engine.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_1',
          studentProfileId: 'stu_1',
          slots: [{ lessonDate: '2027-01-26', slotStartAt: '09:00' }],
        },
        adminActor
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'CURRENT_CYCLE_WEEK4_FIXED_BLOCKED',
    });

    expect(getGlobalCycleAnchorMonday).toHaveBeenCalledTimes(1);
  });

  it('rejects mixed-cycle slots when at least one slot falls in Week-4 current cycle', async () => {
    const engine = makeGuardTestEngine({ nowIsoUtc: '2027-01-18T02:00:00.000Z' }); // Week 4 Mon

    await expect(
      engine.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_1',
          studentProfileId: 'stu_1',
          slots: [
            { lessonDate: '2027-01-25', slotStartAt: '09:00' }, // Next cycle Week 1
            { lessonDate: '2027-01-20', slotStartAt: '09:30' }, // Current cycle Week 4
          ],
        },
        adminActor
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'CURRENT_CYCLE_WEEK4_FIXED_BLOCKED',
    });
  });
});
