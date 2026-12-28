/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  CALENDAR_STANDARD_GRID_SLOTS,
  compactCalendarWeekGrid,
  compactTodayDispatch,
  hydrateCalendarWeekGrid,
  hydrateTodayDispatch,
  TimeSlotClock,
  type CalendarGridCellDto,
  type CalendarWeekGridDto,
  type TodayDispatchCellDto,
  type TodayDispatchDto,
} from '../../src/index.js';

function buildEmptyWeekDays(
  dates: string[],
  overrides: Record<string, Record<string, Partial<CalendarGridCellDto>>> = {},
  defaultReadOnly?: boolean
): CalendarWeekGridDto['days'] {
  return dates.map((lessonDate, idx) => {
    const cells: Record<string, CalendarGridCellDto> = {};
    for (const slotStartAt of CALENDAR_STANDARD_GRID_SLOTS) {
      const slotIdx = TimeSlotClock.hmToSlotIndex(slotStartAt);
      const patch = overrides[lessonDate]?.[slotStartAt];
      const spanRows: 1 | 2 = patch?.spanRows === 2 ? 2 : 1;
      cells[slotStartAt] = {
        lessonDate,
        slotStartAt,
        slotEndAt: TimeSlotClock.slotIndexToHm(slotIdx + spanRows),
        color: 'GRAY_OFF',
        spanRows,
        ...(defaultReadOnly !== undefined ? { isReadOnly: defaultReadOnly } : {}),
        ...patch,
      };
    }
    return {
      lessonDate,
      weekday: idx + 1,
      cells,
    };
  });
}

function buildEmptyDispatchCells(
  lessonDate: string,
  overrides: Record<string, Partial<TodayDispatchCellDto>> = {}
): Record<string, TodayDispatchCellDto> {
  const cells: Record<string, TodayDispatchCellDto> = {};
  for (const slotStartAt of CALENDAR_STANDARD_GRID_SLOTS) {
    const slotIdx = TimeSlotClock.hmToSlotIndex(slotStartAt);
    const patch = overrides[slotStartAt];
    const spanRows: 1 | 2 = patch?.spanRows === 2 ? 2 : 1;
    cells[slotStartAt] = {
      lessonDate,
      slotStartAt,
      slotEndAt: TimeSlotClock.slotIndexToHm(slotIdx + spanRows),
      color: 'GRAY_OFF',
      spanRows,
      ...patch,
    };
  }
  return cells;
}

function normalizeNullablesForComparison<T>(obj: T): T {
  return JSON.parse(
    JSON.stringify(obj, (_key, value) => (value === null ? undefined : value))
  ) as T;
}

describe('CalendarPayloadCompactor', () => {
  const weekDates = [
    '2026-12-07',
    '2026-12-08',
    '2026-12-09',
    '2026-12-10',
    '2026-12-11',
    '2026-12-12',
    '2026-12-13',
  ];

  it('reduces 5-lesson student-week payload by >= 85% and hydrates losslessly', () => {
    const lessonCellBase = {
      orderId: 'wyjyv4cs8wbf',
      leaveState: 'NONE' as const,
      studentProfileId: 'fwux4o00sfmm',
      studentEnglishName: 'Mia',
      teacherShortName: 'Dtwe',
      originalTeacherId: 'e6id3dgarnpl',
      currentTeacherId: 'e6id3dgarnpl',
      originalTeacherName: 'Dtwe',
      currentTeacherName: 'Dtwe',
      status: 'SCHEDULED',
      canAnomalyRefund: false,
      attendanceMark: null,
      isNearUnder3h: false,
      coursewareTitle: null,
      coursewareUrl: null,
      processNote: null,
      coursewares: [],
      studentNote: 'note st',
      teacherClassinQrKey: null,
    };

    const original: CalendarWeekGridDto = {
      weekStartDate: '2026-12-07',
      weekEndDate: '2026-12-13',
      cycleIndex: 12,
      weekInCycle: 1,
      minTimeSlot: '10:00',
      maxTimeSlot: '15:00',
      visibleTimeSlots: ['10:00', '10:30', '11:00', '14:30'],
      foldedGaps: [{ startAt: '11:00', endAt: '14:30', slotCount: 7 }],
      days: buildEmptyWeekDays(weekDates, {
        '2026-12-09': {
          '10:00': {
            ...lessonCellBase,
            color: 'YELLOW_TEMP',
            timeslotId: '2y53rzkrx7d8',
            scheduleKind: 'TEMP',
            lessonStartAt: '2026-12-09T02:00:00.000Z',
          },
          '10:30': {
            ...lessonCellBase,
            color: 'YELLOW_TEMP',
            timeslotId: '7z58st1gpr0n',
            scheduleKind: 'TEMP',
            lessonStartAt: '2026-12-09T02:30:00.000Z',
          },
        },
        '2026-12-11': {
          '10:00': {
            ...lessonCellBase,
            color: 'ORANGE_FIXED',
            timeslotId: 'bjlb4ipj0mx4',
            scheduleKind: 'FIXED',
            lessonStartAt: '2026-12-11T02:00:00.000Z',
          },
          '10:30': {
            ...lessonCellBase,
            color: 'ORANGE_FIXED',
            timeslotId: 'at7eo90e9kdy',
            scheduleKind: 'FIXED',
            lessonStartAt: '2026-12-11T02:30:00.000Z',
          },
          '14:30': {
            ...lessonCellBase,
            color: 'ORANGE_FIXED',
            timeslotId: 'ifqevd6w4pmg',
            scheduleKind: 'FIXED',
            lessonStartAt: '2026-12-11T06:30:00.000Z',
          },
        },
      }),
      unscheduledSummary: [{ priceTierPoints: 18, extraPrepFeePoints: 0, count: 1 }],
      serverNowMs: 1797521077041,
      isArchivedReadOnly: false,
    };

    const originalBytes = Buffer.byteLength(JSON.stringify(original), 'utf8');
    const compacted = compactCalendarWeekGrid(original);
    const compactedBytes = Buffer.byteLength(JSON.stringify(compacted), 'utf8');

    expect(compacted.compactVersion).toBe(1);
    expect(compacted.defaultEmptyCellReadOnly).toBeUndefined();
    expect(Object.keys(compacted.days[0].cells)).toHaveLength(0);
    expect(Object.keys(compacted.days[2].cells)).toEqual(['10:00', '10:30']);
    expect(compactedBytes).toBeLessThanOrEqual(originalBytes * 0.15);

    const hydrated = hydrateCalendarWeekGrid(compacted);
    expect(hydrated).toEqual(
      normalizeNullablesForComparison({
        ...original,
        days: original.days.map((d) => ({
          ...d,
          cells: Object.fromEntries(
            Object.entries(d.cells).map(([hm, c]) => {
              const cleaned = { ...c };
              if (!cleaned.canAnomalyRefund) delete cleaned.canAnomalyRefund;
              if (!cleaned.isNearUnder3h) delete cleaned.isNearUnder3h;
              return [hm, cleaned];
            })
          ),
        })),
      })
    );
  });

  it('preserves parent read-only defaults, isReadOnly=false, conflictReason, spanRows=2, and 23:30 boundary', () => {
    const original: CalendarWeekGridDto = {
      weekStartDate: '2026-12-07',
      weekEndDate: '2026-12-13',
      cycleIndex: 12,
      weekInCycle: 1,
      minTimeSlot: '10:00',
      maxTimeSlot: '24:00',
      visibleTimeSlots: ['10:00', '10:30', '18:00', '18:30', '23:30'],
      foldedGaps: [],
      days: buildEmptyWeekDays(
        weekDates,
        {
          '2026-12-08': {
            '10:00': {
              color: 'GREEN_OPEN',
              isTempOpen: true,
              isReadOnly: false,
            },
            '10:30': {
              color: 'GRAY_OFF',
              conflictReason: 'CHILD_CONFLICT',
              isReadOnly: true,
            },
            '11:00': {
              color: 'GRAY_OFF',
              isLocked: true,
              isReadOnly: true,
            },
            '11:30': {
              color: 'GRAY_OFF',
              isLocked: false,
              isReadOnly: true,
            },
            '18:00': {
              color: 'TEAL_GROUP',
              spanRows: 2,
              timeslotId: 'grp111111111',
              classId: 'cls111111111',
              classShortName: 'G1',
              leaveState: 'NONE',
              coursewares: [
                {
                  coursewareId: 'cw1111111111',
                  title: 'Phonics L1',
                  coverKey: null,
                  levelId: 'lvl111111111',
                  levelNameEn: 'L1',
                  sampleImageKeys: ['img/1.webp'],
                  processNote: 'Unit 1',
                },
              ],
            },
            '18:30': {
              color: 'TEAL_GROUP',
              spanRows: 1,
              coveredByPrevSlot: true,
            },
            '23:30': {
              color: 'RED_LEAVE',
              isReadOnly: true,
            },
          },
        },
        true
      ),
      serverNowMs: 1796688000000,
      isArchivedReadOnly: false,
    };

    const compacted = compactCalendarWeekGrid(original);
    expect(compacted.defaultEmptyCellReadOnly).toBe(true);
    expect(Object.keys(compacted.days[0].cells)).toHaveLength(0);
    expect(Object.keys(compacted.days[1].cells)).toEqual([
      '10:00',
      '10:30',
      '11:00',
      '18:00',
      '18:30',
      '23:30',
    ]);
    expect(compacted.days[1].cells['10:00']?.isReadOnly).toBe(false);
    expect(compacted.days[1].cells['10:30']?.conflictReason).toBe('CHILD_CONFLICT');
    expect(compacted.days[1].cells['11:00']?.isLocked).toBe(true);
    expect(compacted.days[1].cells['11:30']).toBeUndefined();
    expect(compacted.days[1].cells['18:00']?.spanRows).toBe(2);

    const hydrated = hydrateCalendarWeekGrid(compacted);
    expect(hydrated.days[1].cells['10:00']?.isReadOnly).toBe(false);
    expect(hydrated.days[1].cells['10:30']?.conflictReason).toBe('CHILD_CONFLICT');
    expect(hydrated.days[1].cells['10:30']?.isReadOnly).toBe(true);
    expect(hydrated.days[1].cells['11:00']?.isLocked).toBe(true);
    expect(hydrated.days[1].cells['11:30']?.isLocked).toBeUndefined();
    expect(hydrated.days[1].cells['18:00']?.slotEndAt).toBe('19:00');
    expect(hydrated.days[1].cells['18:00']?.spanRows).toBe(2);
    expect(hydrated.days[1].cells['18:30']?.coveredByPrevSlot).toBe(true);
    expect(hydrated.days[1].cells['23:30']?.slotEndAt).toBe('24:00');
    expect(hydrated.days[0].cells['06:00']?.isReadOnly).toBe(true);
  });

  it('compacts today-dispatch omitting items per Option B and hydrates columns & anomalies losslessly', () => {
    const lessonDate = '2026-12-17';
    const original: TodayDispatchDto = {
      lessonDate,
      dayOffset: 0,
      isReadOnlyHistory: false,
      viewMode: 'TEACHER',
      serverNowUtc8: '2026-12-17T23:30:00+08:00',
      serverNowHm: '23:30',
      serverNowMs: 1797521400000,
      scope: 'ALL',
      visibleTimeSlots: ['10:00', '10:30', '18:00', '18:30'],
      teachers: [
        {
          teacherId: 't11111111111',
          displayName: 'Alice',
          shortName: 'Al',
          monitorProfileId: 'm11111111111',
          monitorDisplayName: 'MonA',
          priceTierPoints: 18,
          weeklyBookedCount: 3,
          isManagedByActor: true,
          abnormalCount: 1,
          earliestAbnormalSlot: '10:00',
          cells: buildEmptyDispatchCells(lessonDate, {
            '10:00': {
              color: 'RED_LEAVE_PENDING',
              timeslotId: 'ts1111111111',
              slotKind: 'ONE_ON_ONE',
              scheduleKind: 'FIXED',
              status: 'SCHEDULED',
              leaveState: 'PENDING_REASSIGN',
              originalTeacherId: 't11111111111',
              currentTeacherId: 't11111111111',
              studentProfileId: 's11111111111',
              studentNickname: 'Mia',
              isNearUnder3h: true,
              anomalyType: 'PENDING_REASSIGN',
              ticketId: 'tk1111111111',
            },
            '18:00': {
              color: 'TEAL_GROUP',
              spanRows: 2,
              timeslotId: 'ts2222222222',
              slotKind: 'GROUP',
              classId: 'c11111111111',
              classShortName: 'G1',
              isCrossGroupMasked: true,
            },
            '18:30': {
              color: 'TEAL_GROUP',
              coveredByPrevSlot: true,
            },
          }),
        },
      ],
      students: [],
      groupClasses: [],
      anomalies: [
        {
          timeslotId: 'ts1111111111',
          lessonDate,
          slotStartAt: '10:00',
          slotEndAt: '10:30',
          lessonStartAt: null,
          lessonEndAt: null,
          slotKind: 'ONE_ON_ONE',
          status: 'SCHEDULED',
          leaveState: 'PENDING_REASSIGN',
          originalTeacherId: 't11111111111',
          currentTeacherId: 't11111111111',
          studentProfileId: 's11111111111',
          classId: null,
          monitorProfileId: 'm11111111111',
          monitorDisplayName: 'MonA',
          anomalyType: 'PENDING_REASSIGN',
          isNearUnder3h: true,
          isCrossGroupMasked: false,
          ticketId: 'tk1111111111',
        },
      ],
      items: [
        {
          timeslotId: 'ts1111111111',
          lessonDate,
          slotStartAt: '10:00',
          slotEndAt: '10:30',
          lessonStartAt: null,
          lessonEndAt: null,
          slotKind: 'ONE_ON_ONE',
          status: 'SCHEDULED',
          leaveState: 'PENDING_REASSIGN',
          originalTeacherId: 't11111111111',
          currentTeacherId: 't11111111111',
          studentProfileId: 's11111111111',
          classId: null,
          monitorProfileId: 'm11111111111',
          monitorDisplayName: 'MonA',
          anomalyType: 'PENDING_REASSIGN',
        },
      ],
    };

    const compacted = compactTodayDispatch(original);
    expect(compacted.compactVersion).toBe(1);
    expect('items' in compacted).toBe(false);
    expect(Object.keys(compacted.teachers[0].cells)).toEqual(['10:00', '18:00', '18:30']);

    const hydrated = hydrateTodayDispatch(compacted);
    expect(hydrated.items).toEqual([]);
    expect(hydrated.teachers[0].cells['10:00']).toMatchObject({
      lessonDate,
      slotStartAt: '10:00',
      slotEndAt: '10:30',
      color: 'RED_LEAVE_PENDING',
      leaveState: 'PENDING_REASSIGN',
      isNearUnder3h: true,
      ticketId: 'tk1111111111',
    });
    expect(hydrated.teachers[0].cells['18:00']).toMatchObject({
      slotEndAt: '19:00',
      spanRows: 2,
      isCrossGroupMasked: true,
    });
    expect(hydrated.teachers[0].cells['18:30']?.coveredByPrevSlot).toBe(true);
    expect(hydrated.teachers[0].cells['06:00']).toEqual({
      lessonDate,
      slotStartAt: '06:00',
      slotEndAt: '06:30',
      color: 'GRAY_OFF',
      spanRows: 1,
    });
  });

  it('passes through GRAY_EXPIRED and mandatory serverNowMs on week grid and today dispatch', () => {
    const serverNowMs = 1796803200000;
    const weekOriginal: CalendarWeekGridDto = {
      weekStartDate: '2026-12-07',
      weekEndDate: '2026-12-13',
      cycleIndex: 12,
      weekInCycle: 1,
      minTimeSlot: '10:00',
      maxTimeSlot: '11:00',
      visibleTimeSlots: ['10:00', '10:30'],
      foldedGaps: [],
      days: buildEmptyWeekDays(weekDates, {
        '2026-12-07': {
          '09:00': { color: 'GRAY_EXPIRED' },
          '10:00': { color: 'GREEN_OPEN' },
        },
      }),
      serverNowMs,
    };

    const weekCompacted = compactCalendarWeekGrid(weekOriginal);
    expect(weekCompacted.serverNowMs).toBe(serverNowMs);
    expect(weekCompacted.days[0].cells['09:00']?.color).toBe('GRAY_EXPIRED');
    const weekHydrated = hydrateCalendarWeekGrid(weekCompacted);
    expect(weekHydrated.serverNowMs).toBe(serverNowMs);
    expect(weekHydrated.days[0].cells['09:00']?.color).toBe('GRAY_EXPIRED');
    expect(weekHydrated.days[0].cells['10:00']?.color).toBe('GREEN_OPEN');

    const lessonDate = '2026-12-07';
    const dispatchOriginal: TodayDispatchDto = {
      lessonDate,
      dayOffset: 0,
      isReadOnlyHistory: false,
      viewMode: 'TEACHER',
      serverNowUtc8: '2026-12-07T16:00:00+08:00',
      serverNowHm: '16:00',
      serverNowMs,
      scope: 'ALL',
      visibleTimeSlots: ['09:00', '16:30'],
      teachers: [
        {
          teacherId: 't11111111111',
          displayName: 'Alice',
          shortName: 'Al',
          monitorProfileId: 'm11111111111',
          monitorDisplayName: 'MonA',
          priceTierPoints: 18,
          weeklyBookedCount: 0,
          isManagedByActor: true,
          abnormalCount: 0,
          earliestAbnormalSlot: null,
          cells: buildEmptyDispatchCells(lessonDate, {
            '09:00': { color: 'GRAY_EXPIRED' },
            '16:30': { color: 'GREEN_OPEN' },
          }),
        },
      ],
      students: [],
      groupClasses: [],
      anomalies: [],
      items: [],
    };

    const dispatchCompacted = compactTodayDispatch(dispatchOriginal);
    expect(dispatchCompacted.serverNowMs).toBe(serverNowMs);
    expect(dispatchCompacted.teachers[0].cells['09:00']?.color).toBe('GRAY_EXPIRED');
    const dispatchHydrated = hydrateTodayDispatch(dispatchCompacted);
    expect(dispatchHydrated.serverNowMs).toBe(serverNowMs);
    expect(dispatchHydrated.teachers[0].cells['09:00']?.color).toBe('GRAY_EXPIRED');
    expect(dispatchHydrated.teachers[0].cells['16:30']?.color).toBe('GREEN_OPEN');
  });

  it('passes through non-compact payloads unchanged', () => {
    const plainWeek = {
      weekStartDate: '2026-12-07',
      weekEndDate: '2026-12-13',
      cycleIndex: 1,
      weekInCycle: 1,
      minTimeSlot: '10:00',
      maxTimeSlot: '16:00',
      visibleTimeSlots: [],
      foldedGaps: [],
      days: [],
      serverNowMs: 1796688000000,
    } satisfies CalendarWeekGridDto;

    expect(hydrateCalendarWeekGrid(plainWeek)).toBe(plainWeek);
  });
});
