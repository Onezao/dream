/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  CalendarGridService,
  compactCalendarWeekGrid,
  hydrateCalendarWeekGrid,
  TimeSlotClock,
} from '../../src/index.js';
import type { TimeslotRecord } from '../../src/modules/orders/orders.types.js';
import type { TeacherSlotOccupancyRecord } from '../../src/db/TeacherSlotOccupancyMapper.js';

function makeTimeslot(overrides: Partial<TimeslotRecord>): TimeslotRecord {
  const lessonDate = overrides.lessonDate ?? '2026-12-28';
  const slotStartAt = overrides.slotStartAt ?? '10:00';
  const slotEndAt = overrides.slotEndAt ?? '10:30';
  const { lessonStartAt, lessonEndAt } = TimeSlotClock.computeSlot30m(lessonDate, slotStartAt);
  return {
    id: 'ts0000000001',
    orderId: 'ord000000001',
    slotKind: 'ONE_ON_ONE',
    scheduleKind: 'FIXED',
    status: 'SCHEDULED',
    leaveState: 'NONE',
    originalTeacherId: 'tch000000001',
    currentTeacherId: 'tch000000001',
    studentProfileId: 'stu000000001',
    actualStudentProfileId: 'stu000000001',
    classId: null,
    holderAccountId: 'accMonA00001',
    priceTierPoints: 18,
    extraPrepFeePoints: 0,
    totalPoints: 18,
    cancelledReason: null,
    lessonDate,
    slotStartAt,
    slotEndAt,
    lessonStartAt,
    lessonEndAt,
    createdAt: new Date('2026-12-20T00:00:00.000Z'),
    updatedAt: new Date('2026-12-20T00:00:00.000Z'),
    ...overrides,
  };
}

function makeHold(
  overrides: Partial<TeacherSlotOccupancyRecord>
): TeacherSlotOccupancyRecord {
  const lessonDate = overrides.lessonDate ?? '2026-12-28';
  const slotStartAt = overrides.slotStartAt ?? '14:00';
  const { slotEndAt, lessonStartAt, lessonEndAt } = TimeSlotClock.computeSlot30m(
    lessonDate,
    slotStartAt
  );
  return {
    id: 'occ000000001',
    teacherId: 'tch000000001',
    lessonDate,
    slotStartAt,
    slotEndAt,
    lessonStartAt,
    lessonEndAt,
    occupancyKind: 'PRE_SCHEDULE_HOLD',
    timeslotId: null,
    renewalOrderId: 'ord000000099',
    holdStudentProfileId: 'stu000000001',
    holdClassId: null,
    createdAt: new Date('2026-12-20T00:00:00.000Z'),
    updatedAt: new Date('2026-12-20T00:00:00.000Z'),
    ...overrides,
  };
}

function buildService(options?: {
  lessons?: TimeslotRecord[];
  occupancies?: TeacherSlotOccupancyRecord[];
  ownedChildIds?: string[];
}) {
  const lessons = options?.lessons ?? [];
  const occupancies = options?.occupancies ?? [];
  const ownedChildIds = options?.ownedChildIds ?? ['stu000000001'];

  const studentsById = new Map([
    [
      'stu000000001',
      {
        id: 'stu000000001',
        englishName: 'Bob',
        nickname: 'BobL8',
        studentNote: 'Likes space',
        status: 'ACTIVE',
      },
    ],
    [
      'stu000000002',
      {
        id: 'stu000000002',
        englishName: 'Chris',
        nickname: 'ChristopherW10',
        studentNote: null,
        status: 'ACTIVE',
      },
    ],
  ]);

  const classesById = new Map([
    [
      'cls000000001',
      {
        id: 'cls000000001',
        name: 'Super Reading Club',
        shortName: 'SRC',
        monitorProfileId: 'mon000000001',
        teacherProfileId: 'tch000000001',
        status: 'OPEN',
        feePointsPerLesson: 20,
      },
    ],
    [
      'cls000000002',
      {
        id: 'cls000000002',
        name: 'Secret Phonics Group',
        shortName: 'SPG',
        monitorProfileId: 'mon000000002',
        teacherProfileId: 'tch000000001',
        status: 'OPEN',
        feePointsPerLesson: 20,
      },
    ],
  ]);

  const teachersById = new Map([
    [
      'tch000000001',
      {
        id: 'tch000000001',
        displayName: 'Teacher Alice',
        monitorProfileId: 'mon000000001',
        classinQrKey: null,
        status: 'ACTIVE',
      },
    ],
  ]);

  const monitorsById = new Map([
    ['mon000000001', { id: 'mon000000001', displayName: 'Monitor A', wechatQrKey: null }],
    ['mon000000002', { id: 'mon000000002', displayName: 'Monitor B', wechatQrKey: null }],
  ]);

  const ordersById = new Map([
    [
      'ord000000099',
      {
        id: 'ord000000099',
        preScheduleKind: 'FIXED' as const,
        overdueCancelAt: new Date('2026-12-27T12:00:00.000Z'),
        hasProof: false,
        holderAccountId: 'accMonA00001',
      },
    ],
  ]);

  const service = new CalendarGridService({
    cycleAnchorDate: '2026-12-28',
    now: () => Date.parse('2026-12-28T00:00:00.000Z'),
    timeslotMapper: {
      findTeacherLessonsInRange: async () => lessons,
      findStudent1v1LessonsInRange: async () =>
        lessons.filter((l) => l.slotKind === 'ONE_ON_ONE' && l.studentProfileId === 'stu000000001'),
      findGroupLessonsByClassIdsInRange: async (classIds: string[]) =>
        lessons.filter((l) => l.slotKind === 'GROUP' && l.classId && classIds.includes(l.classId)),
      listUnscheduledSummaryByStudent: async () => [],
      countUnscheduledByClasses: async () => new Map<string, number>(),
    } as never,
    occupancyMapper: {
      findByTeacherInRange: async () => occupancies,
      findHoldsByStudentInRange: async () =>
        occupancies.filter((o) => o.holdStudentProfileId === 'stu000000001'),
      findHoldsByClassIdsInRange: async () => [],
    } as never,
    slotOverrideMapper: {
      findByTeacherInRange: async () => [],
    } as never,
    studentProfileMapper: {
      findById: async (id: string) => studentsById.get(id) ?? null,
      findByIds: async (ids: string[]) => {
        const map = new Map();
        for (const id of ids) {
          const rec = studentsById.get(id);
          if (rec) map.set(id, rec);
        }
        return map;
      },
      listByParentAccount: async () =>
        ownedChildIds.map((id) => studentsById.get(id)).filter(Boolean),
    } as never,
    classMapper: {
      findById: async (id: string) => classesById.get(id) ?? null,
    } as never,
    classStudentMapper: {
      listStudentGroupMemberships: async () => [],
    } as never,
    monitorProfileMapper: {
      findById: async (id: string) => monitorsById.get(id) ?? null,
    } as never,
    teacherProfileMapper: {
      findById: async (id: string) => teachersById.get(id) ?? null,
      findAllWithDetails: async () => [...teachersById.values()],
    } as never,
    teacherWeeklyTemplateMapper: {
      findByTeacherId: async () => ({}),
    } as never,
    attendanceAnomalyMapper: {
      findActiveByTimeslotIds: async () => [],
    } as never,
    substitutionTicketMapper: {
      findLatestByTimeslotIds: async () => new Map(),
    } as never,
    learningProgressMapper: {
      listActiveByTarget: async () => [],
    } as never,
    courseOrderMapper: {
      findById: async (id: string) => ordersById.get(id) ?? null,
      hasPaidOneOnOneOrderByParentAccount: async () => true,
      summarizeUnscheduledByStudent: async () => [],
      countUnscheduledByClassId: async () => 0,
    } as never,
    scheduleBatchTaskMapper: {
      listRecentFixedByTeacherIdSince: async () => [],
      listRecentFixedByStudentProfileIdSince: async () => [],
    } as never,
    teacherScheduleQueryPort: {
      getScheduleContext: async (teacherId: string) => ({
        teacherId,
        displayName: 'Teacher Alice',
        monitorProfileId: 'mon000000001',
        status: 'ACTIVE',
        resignationDate: null,
        currentPriceTierId: 'tier18',
        currentPricePoints: 18,
        pendingPriceSchedule: null,
        weeklyTemplate: {
          1: [],
          2: [],
          3: [],
          4: [],
          5: [],
          6: [],
          7: [],
        },
      }),
    },
  });

  return service;
}

describe('CalendarGridService display fields & masking (Task 4)', () => {
  const oneOnOneOwn = makeTimeslot({
    id: 'ts0000000001',
    slotStartAt: '10:00',
    slotEndAt: '10:30',
    studentProfileId: 'stu000000001',
    actualStudentProfileId: 'stu000000001',
  });
  const oneOnOneOther = makeTimeslot({
    id: 'ts0000000002',
    slotStartAt: '10:30',
    slotEndAt: '11:00',
    studentProfileId: 'stu000000002',
    actualStudentProfileId: 'stu000000002',
  });
  const groupOwn = makeTimeslot({
    id: 'ts0000000003',
    slotKind: 'GROUP',
    slotStartAt: '11:00',
    slotEndAt: '12:00',
    studentProfileId: null,
    actualStudentProfileId: null,
    classId: 'cls000000001',
  });
  const groupOther = makeTimeslot({
    id: 'ts0000000004',
    slotKind: 'GROUP',
    slotStartAt: '12:00',
    slotEndAt: '13:00',
    studentProfileId: null,
    actualStudentProfileId: null,
    classId: 'cls000000002',
  });
  const preScheduleHold = makeHold({
    lessonDate: '2026-12-28',
    slotStartAt: '14:00',
    holdStudentProfileId: 'stu000000001',
    renewalOrderId: 'ord000000099',
  });

  it('populates studentNickname and className on authorized teacher-week cells and survives compact/hydrate roundtrip', async () => {
    const service = buildService({
      lessons: [oneOnOneOwn, groupOwn],
      occupancies: [preScheduleHold],
    });

    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch000000001', cycleOffset: 0, weekIndex: 1 },
      { accountId: 'accAdmin0001', role: 'ADMIN' }
    );

    const dayCells = grid.days[0].cells;
    expect(dayCells['10:00'].studentNickname).toBe('BobL8');
    expect(dayCells['10:00'].className).toBeUndefined();
    expect(dayCells['11:00'].className).toBe('Super Reading Club');
    expect(dayCells['11:00'].studentNickname).toBeUndefined();
    expect(dayCells['14:00'].studentNickname).toBe('BobL8');

    const compacted = compactCalendarWeekGrid(grid);
    expect(compacted.compactVersion).toBe(1);
    expect(compacted.days[0].cells['10:00'].studentNickname).toBe('BobL8');
    expect(compacted.days[0].cells['11:00'].className).toBe('Super Reading Club');
    expect(compacted.days[0].cells['14:00'].studentNickname).toBe('BobL8');

    const hydrated = hydrateCalendarWeekGrid(compacted);
    expect(hydrated.days[0].cells['10:00'].studentNickname).toBe('BobL8');
    expect(hydrated.days[0].cells['11:00'].className).toBe('Super Reading Club');
    expect(hydrated.days[0].cells['14:00'].studentNickname).toBe('BobL8');
  });

  it('does NOT leak studentNickname or className on parent masked cells', async () => {
    const service = buildService({
      lessons: [oneOnOneOwn, oneOnOneOther, groupOwn],
      occupancies: [preScheduleHold],
      ownedChildIds: ['stu000000001'],
    });

    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch000000001', cycleOffset: 0, weekIndex: 1 },
      { accountId: 'accParent001', role: 'PARENT' }
    );

    const dayCells = grid.days[0].cells;
    // Own child 1v1 cell retains nickname
    expect(dayCells['10:00'].studentNickname).toBe('BobL8');
    // Other child 1v1 masked cell leaks nothing
    expect(dayCells['10:30'].color).toBe('GRAY_OFF');
    expect(dayCells['10:30'].studentNickname).toBeUndefined();
    expect(dayCells['10:30'].className).toBeUndefined();
    // Group masked cell leaks nothing
    expect(dayCells['11:00'].color).toBe('GRAY_OFF');
    expect(dayCells['11:00'].studentNickname).toBeUndefined();
    expect(dayCells['11:00'].className).toBeUndefined();
    // Hold masked cell leaks nothing
    expect(dayCells['14:00'].color).toBe('GRAY_OFF');
    expect(dayCells['14:00'].studentNickname).toBeUndefined();
    expect(dayCells['14:00'].className).toBeUndefined();
  });

  it('does NOT leak studentNickname or className on cross-group non-owner half-masked [G] cells', async () => {
    const service = buildService({
      lessons: [groupOwn, groupOther],
    });

    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch000000001', cycleOffset: 0, weekIndex: 1 },
      {
        accountId: 'accMonA00001',
        role: 'MONITOR',
        monitorProfileId: 'mon000000001',
      }
    );

    const dayCells = grid.days[0].cells;
    // Own group shows full className
    expect(dayCells['11:00'].className).toBe('Super Reading Club');
    // Cross-group non-owner [G] cell is half-masked and must NOT expose className or studentNickname
    expect(dayCells['12:00'].className).toBeUndefined();
    expect(dayCells['12:00'].studentNickname).toBeUndefined();
  });

  it('populates studentNickname and className in student-week and group-class-week grids', async () => {
    const service = buildService({
      lessons: [oneOnOneOwn, groupOwn],
      occupancies: [preScheduleHold],
    });

    const studentGrid = await service.getStudentWeekGrid(
      { studentProfileId: 'stu000000001', cycleOffset: 0, weekIndex: 1 },
      { accountId: 'accAdmin0001', role: 'ADMIN' }
    );
    expect(studentGrid.days[0].cells['10:00'].studentNickname).toBe('BobL8');
    expect(studentGrid.days[0].cells['14:00'].studentNickname).toBe('BobL8');

    const groupGrid = await service.getGroupClassWeekGrid(
      { classId: 'cls000000001', cycleOffset: 0, weekIndex: 1 },
      { accountId: 'accAdmin0001', role: 'ADMIN' }
    );
    expect(groupGrid.days[0].cells['11:00'].className).toBe('Super Reading Club');
  });

  it('masks studentNickname on cross-monitor pre-schedule hold cells', async () => {
    const service = buildService({
      lessons: [],
      occupancies: [preScheduleHold],
    });

    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch000000001', cycleOffset: 0, weekIndex: 1 },
      {
        accountId: 'accMonB00001',
        role: 'MONITOR',
        monitorProfileId: 'mon000000002',
      }
    );

    const holdCell = grid.days[0].cells['14:00'];
    expect(holdCell.color).toBe('PRE_SCHEDULE_FIXED_HOLD');
    expect(holdCell.studentNickname).toBeUndefined();
    expect(holdCell.className).toBeUndefined();
  });
});
