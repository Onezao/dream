/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  CalendarGridService,
  compactCalendarWeekGrid,
  type SchedulingActorContext,
} from '../../src/index.js';

function makeTimeslot(lessonDate: string, slotStartAt: string, id: string) {
  const [hh, mm] = slotStartAt.split(':').map(Number);
  const start = new Date(`${lessonDate}T${slotStartAt}:00+08:00`);
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  const endHour = Math.floor((hh * 60 + mm + 30) / 60);
  const endMin = (hh * 60 + mm + 30) % 60;
  const slotEndAt = `${String(endHour).padStart(2, '0')}:${String(endMin).padStart(2, '0')}`;
  return {
    id,
    orderId: 'ord_00000001',
    slotKind: 'ONE_ON_ONE' as const,
    status: 'SCHEDULED' as const,
    scheduleKind: 'FIXED' as const,
    leaveState: 'NONE' as const,
    lessonDate,
    slotStartAt,
    slotEndAt,
    lessonStartAt: start,
    lessonEndAt: end,
    originalTeacherId: 'tch_00000001',
    currentTeacherId: 'tch_00000001',
    studentProfileId: 'stu_00000001',
    classId: null,
  };
}

function createService(lessons: Array<ReturnType<typeof makeTimeslot>>) {
  const nowMs = new Date('2026-12-07T00:00:00+08:00').getTime();
  return new CalendarGridService({
    now: () => nowMs,
    cycleAnchorDate: '2026-12-07',
    timeslotMapper: {
      findStudent1v1LessonsInRange: jest.fn().mockResolvedValue(lessons),
      findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([]),
      findTeacherLessonsInRange: jest.fn().mockResolvedValue([]),
      listUnscheduledSummaryByStudent: jest.fn().mockResolvedValue([]),
    } as never,
    occupancyMapper: {
      findHoldsByStudentInRange: jest.fn().mockResolvedValue([]),
      findByTeacherInRange: jest.fn().mockResolvedValue([]),
    } as never,
    slotOverrideMapper: {
      findByTeacherInRange: jest.fn().mockResolvedValue([]),
    } as never,
    classStudentMapper: {
      listStudentGroupMemberships: jest.fn().mockResolvedValue([]),
      listActiveClassIdsByStudent: jest.fn().mockResolvedValue([]),
    } as never,
    studentProfileMapper: {
      isOwnedByAccount: jest.fn().mockResolvedValue(true),
      findByIds: jest.fn().mockResolvedValue(
        new Map([['stu_00000001', { id: 'stu_00000001', englishName: 'Mia', studentNote: null, status: 'ACTIVE' }]])
      ),
    } as never,
    teacherProfileMapper: {
      findAllWithDetails: jest.fn().mockResolvedValue([
        { id: 'tch_00000001', displayName: 'Teacher A', monitorProfileId: 'mon_00000001', classinQrKey: null },
      ]),
    } as never,
    monitorProfileMapper: {
      findById: jest.fn().mockResolvedValue({ id: 'mon_00000001', displayName: 'Monitor A', wechatQrKey: null }),
    } as never,
    teacherScheduleQueryPort: {
      getScheduleContext: jest.fn().mockResolvedValue({
        teacherId: 'tch_00000001',
        displayName: 'Teacher A',
        monitorProfileId: 'mon_00000001',
        priceTierPoints: 18,
        pendingPriceSchedule: null,
        resignationDate: null,
        weeklyTemplate: {
          '1': [],
          '2': [],
          '3': [],
          '4': [],
          '5': [],
          '6': [],
          '7': [],
        },
      }),
    },
  });
}

const parentActor: SchedulingActorContext = {
  accountId: 'acc_parent01',
  role: 'PARENT',
};

describe('getStudentWeekGrid full-day smart fold (06:00-24:00, min 6h)', () => {
  it('returns all 36 slots and folds 06:00-16:00 (20) and 22:00-24:00 (4) for an empty student week', async () => {
    const service = createService([]);
    const grid = await service.getStudentWeekGrid(
      { studentProfileId: 'stu_00000001', cycleOffset: 0, weekIndex: 1, anchorDate: '2026-12-07' },
      parentActor
    );

    expect(grid.minTimeSlot).toBe('06:00');
    expect(grid.maxTimeSlot).toBe('24:00');
    expect(grid.visibleTimeSlots).toHaveLength(36);
    expect(grid.visibleTimeSlots[0]).toBe('06:00');
    expect(grid.visibleTimeSlots[35]).toBe('23:30');
    expect(grid.foldedGaps).toEqual([
      { startAt: '06:00', endAt: '16:00', slotCount: 20 },
      { startAt: '22:00', endAt: '24:00', slotCount: 4 },
    ]);

    const compact = compactCalendarWeekGrid(grid);
    expect(compact.visibleTimeSlots).toHaveLength(36);
    expect(compact.foldedGaps).toEqual(grid.foldedGaps);
  });

  it('expands a single early class (07:30-08:00) to at least 12 slots and emits morning/evening gaps', async () => {
    const service = createService([makeTimeslot('2026-12-08', '07:30', 'ts_early_1')]);
    const grid = await service.getStudentWeekGrid(
      { studentProfileId: 'stu_00000001', cycleOffset: 0, weekIndex: 1, anchorDate: '2026-12-07' },
      parentActor
    );

    expect(grid.minTimeSlot).toBe('06:00');
    expect(grid.maxTimeSlot).toBe('24:00');
    expect(grid.visibleTimeSlots).toHaveLength(36);
    // Morning gap before 07:30 (3 slots), merged trailing gap 08:00-24:00 (32 slots)
    expect(grid.foldedGaps).toEqual([
      { startAt: '06:00', endAt: '07:30', slotCount: 3 },
      { startAt: '08:00', endAt: '24:00', slotCount: 32 },
    ]);
  });

  it('expands a single evening class (19:00-19:30) to 12 slots clamped inside 06:00-24:00', async () => {
    const service = createService([makeTimeslot('2026-12-09', '19:00', 'ts_eve_1')]);
    const grid = await service.getStudentWeekGrid(
      { studentProfileId: 'stu_00000001', cycleOffset: 0, weekIndex: 1, anchorDate: '2026-12-07' },
      parentActor
    );

    expect(grid.minTimeSlot).toBe('06:00');
    expect(grid.maxTimeSlot).toBe('24:00');
    expect(grid.visibleTimeSlots).toHaveLength(36);
    // Window expands evening-first to [18:00, 24:00] (12 slots): morning gap 06:00-18:00, internal 19:30-24:00
    expect(grid.foldedGaps).toEqual([
      { startAt: '06:00', endAt: '18:00', slotCount: 24 },
      { startAt: '19:30', endAt: '24:00', slotCount: 9 },
    ]);
  });

  it('emits morning, midday (>=2h), and evening gaps for a wide week (07:00-21:00 with 11:00-15:00 empty)', async () => {
    const lessons = [
      makeTimeslot('2026-12-08', '07:00', 'ts_w1'),
      makeTimeslot('2026-12-08', '10:30', 'ts_w2'),
      makeTimeslot('2026-12-08', '15:00', 'ts_w3'),
      makeTimeslot('2026-12-08', '20:30', 'ts_w4'),
    ];
    const service = createService(lessons);
    const grid = await service.getStudentWeekGrid(
      { studentProfileId: 'stu_00000001', cycleOffset: 0, weekIndex: 1, anchorDate: '2026-12-07' },
      parentActor
    );

    expect(grid.minTimeSlot).toBe('06:00');
    expect(grid.maxTimeSlot).toBe('24:00');
    expect(grid.visibleTimeSlots).toHaveLength(36);
    expect(grid.foldedGaps).toEqual([
      { startAt: '06:00', endAt: '07:00', slotCount: 2 },
      { startAt: '07:30', endAt: '10:30', slotCount: 6 },
      { startAt: '11:00', endAt: '15:00', slotCount: 8 },
      { startAt: '15:30', endAt: '20:30', slotCount: 10 },
      { startAt: '21:00', endAt: '24:00', slotCount: 6 },
    ]);
  });

  it('enables full-day smart fold (06:00-24:00, 10:00-16:00 default) for non-parent teacher week grid', async () => {
    const service = createService([]);
    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_00000001', cycleOffset: 0, weekIndex: 1, anchorDate: '2026-12-07' },
      { accountId: 'acc_mon01', role: 'MONITOR', monitorProfileId: 'mon_00000001' }
    );

    expect(grid.minTimeSlot).toBe('06:00');
    expect(grid.maxTimeSlot).toBe('24:00');
    expect(grid.visibleTimeSlots).toHaveLength(36);
    expect(grid.foldedGaps).toEqual([
      { startAt: '06:00', endAt: '10:00', slotCount: 8 },
      { startAt: '16:00', endAt: '24:00', slotCount: 16 },
    ]);
  });
});
