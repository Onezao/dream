/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  hydrateCalendarWeekGrid,
  hydrateTodayDispatch,
  type CompactCalendarWeekGridPayload,
  type CompactTodayDispatchPayload,
} from '../src/utils/calendarHydration';
import type { CalendarWeekGridDto, TodayDispatchDto } from '../src/api/calendar';

describe('calendarHydration', () => {
  it('hydrates compact week grid with defaultEmptyCellReadOnly, spanRows=2, 23:30, and lesson defaults', () => {
    const compact: CompactCalendarWeekGridPayload = {
      compactVersion: 1,
      defaultEmptyCellReadOnly: true,
      weekStartDate: '2026-12-07',
      weekEndDate: '2026-12-13',
      cycleIndex: 12,
      weekInCycle: 1,
      minTimeSlot: '10:00',
      maxTimeSlot: '24:00',
      visibleTimeSlots: ['10:00', '18:00', '23:30'],
      foldedGaps: [],
      days: [
        {
          lessonDate: '2026-12-09',
          weekday: 3,
          cells: {
            '10:00': {
              color: 'GREEN_OPEN',
              isReadOnly: false,
            },
            '10:30': {
              color: 'GRAY_OFF',
              conflictReason: 'CHILD_CONFLICT',
              isReadOnly: true,
            },
            '18:00': {
              color: 'TEAL_GROUP',
              spanRows: 2,
              timeslotId: 'ts0000000001',
            },
            '23:30': {
              color: 'ORANGE_FIXED',
              timeslotId: 'ts0000000002',
            },
          },
        },
      ],
    };

    const hydrated = hydrateCalendarWeekGrid(compact);
    expect('compactVersion' in hydrated).toBe(false);
    expect('defaultEmptyCellReadOnly' in hydrated).toBe(false);
    const cells = hydrated.days[0].cells;
    expect(Object.keys(cells)).toHaveLength(36);
    expect(cells['06:00']).toEqual({
      lessonDate: '2026-12-09',
      slotStartAt: '06:00',
      slotEndAt: '06:30',
      color: 'GRAY_OFF',
      spanRows: 1,
      isReadOnly: true,
    });
    expect(cells['10:00']?.isReadOnly).toBe(false);
    expect(cells['10:30']?.conflictReason).toBe('CHILD_CONFLICT');
    expect(cells['18:00']).toMatchObject({
      lessonDate: '2026-12-09',
      slotStartAt: '18:00',
      slotEndAt: '19:00',
      spanRows: 2,
      leaveState: 'NONE',
      coursewares: [],
    });
    expect(cells['23:30']?.slotEndAt).toBe('24:00');
  });

  it('hydrates compact today-dispatch and sets items=[] per Option B', () => {
    const compact: CompactTodayDispatchPayload = {
      compactVersion: 1,
      lessonDate: '2026-12-17',
      dayOffset: 0,
      isReadOnlyHistory: false,
      viewMode: 'TEACHER',
      serverNowUtc8: '2026-12-17T23:30:00+08:00',
      serverNowHm: '23:30',
      scope: 'MANAGED',
      visibleTimeSlots: ['10:00', '10:30'],
      teachers: [
        {
          teacherId: 't1',
          displayName: 'Alice',
          shortName: 'Al',
          monitorProfileId: 'm1',
          monitorDisplayName: 'Mon',
          priceTierPoints: 18,
          weeklyBookedCount: 1,
          isManagedByActor: true,
          abnormalCount: 0,
          earliestAbnormalSlot: null,
          cells: {
            '10:00': {
              color: 'ORANGE_FIXED',
              timeslotId: 'ts1',
            },
          },
        },
      ],
      students: [],
      groupClasses: [],
      anomalies: [],
    };

    const hydrated = hydrateTodayDispatch(compact);
    expect('compactVersion' in hydrated).toBe(false);
    expect(hydrated.items).toEqual([]);
    expect(hydrated.teachers[0].cells['06:00']).toEqual({
      lessonDate: '2026-12-17',
      slotStartAt: '06:00',
      slotEndAt: '06:30',
      color: 'GRAY_OFF',
      spanRows: 1,
    });
    expect(hydrated.teachers[0].cells['10:00']).toMatchObject({
      lessonDate: '2026-12-17',
      slotStartAt: '10:00',
      slotEndAt: '10:30',
      color: 'ORANGE_FIXED',
      spanRows: 1,
      leaveState: 'NONE',
    });
  });

  it('passes through non-compact payloads unchanged', () => {
    const plainWeek: CalendarWeekGridDto = {
      weekStartDate: '2026-12-07',
      weekEndDate: '2026-12-13',
      cycleIndex: 1,
      weekInCycle: 1,
      minTimeSlot: '10:00',
      maxTimeSlot: '16:00',
      visibleTimeSlots: [],
      foldedGaps: [],
      days: [],
    };
    const plainDispatch: TodayDispatchDto = {
      lessonDate: '2026-12-17',
      dayOffset: 0,
      isReadOnlyHistory: false,
      viewMode: 'TEACHER',
      serverNowUtc8: '2026-12-17T23:30:00+08:00',
      serverNowHm: '23:30',
      scope: 'MANAGED',
      visibleTimeSlots: [],
      teachers: [],
      students: [],
      groupClasses: [],
      anomalies: [],
      items: [],
    };
    expect(hydrateCalendarWeekGrid(plainWeek)).toBe(plainWeek);
    expect(hydrateTodayDispatch(plainDispatch)).toBe(plainDispatch);
  });

  it('hydrates studentNickname and className and stays backward compatible when omitted', () => {
    const compact: CompactCalendarWeekGridPayload = {
      compactVersion: 1,
      weekStartDate: '2026-12-28',
      weekEndDate: '2027-01-03',
      cycleIndex: 0,
      weekInCycle: 1,
      minTimeSlot: '10:00',
      maxTimeSlot: '12:00',
      visibleTimeSlots: ['10:00', '10:30', '11:00'],
      foldedGaps: [],
      serverNowMs: 1798243200000,
      days: [
        {
          lessonDate: '2026-12-28',
          weekday: 1,
          cells: {
            '10:00': {
              color: 'ORANGE_FIXED',
              timeslotId: 'ts0000000001',
              studentNickname: 'BobL8',
            },
            '10:30': {
              color: 'ORANGE_FIXED',
              timeslotId: 'ts0000000002',
            },
            '11:00': {
              color: 'TEAL_GROUP',
              spanRows: 2,
              timeslotId: 'ts0000000003',
              className: 'Super Reading Club',
            },
          },
        },
      ],
    };

    const hydrated = hydrateCalendarWeekGrid(compact);
    const cells = hydrated.days[0].cells;
    expect(cells['10:00'].studentNickname).toBe('BobL8');
    expect(cells['10:30'].studentNickname).toBeUndefined();
    expect(cells['11:00'].className).toBe('Super Reading Club');
  });
});
