/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { CalendarGridCellDto } from '../src/api/calendar';
import {
  computeInlineMoveSlots,
  filterContiguousPendingCells,
  getIsoMonday,
  getWeekStartDatesCovering14Days,
} from '../src/utils/sameTeacherMoveSlots';

function makeCell(
  lessonDate: string,
  slotStartAt: string,
  slotEndAt: string,
  overrides: Partial<CalendarGridCellDto> = {}
): CalendarGridCellDto {
  return {
    lessonDate,
    slotStartAt,
    slotEndAt,
    color: 'GREEN_OPEN',
    spanRows: 1,
    ...overrides,
  };
}

describe('sameTeacherMoveSlots', () => {
  describe('getIsoMonday and getWeekStartDatesCovering14Days', () => {
    it('returns 2 Mondays when todayUtc8 is already a Monday', () => {
      // 2026-12-28 is Monday -> covers 2026-12-28..2027-01-10 (exact 2 weeks)
      expect(getIsoMonday('2026-12-28')).toBe('2026-12-28');
      expect(getWeekStartDatesCovering14Days('2026-12-28')).toEqual([
        '2026-12-28',
        '2027-01-04',
      ]);
    });

    it('returns 3 Mondays when todayUtc8 is mid-week or Sunday', () => {
      // 2026-12-30 is Wednesday -> covers 2026-12-30..2027-01-12 (spans 3 calendar weeks)
      expect(getIsoMonday('2026-12-30')).toBe('2026-12-28');
      expect(getWeekStartDatesCovering14Days('2026-12-30')).toEqual([
        '2026-12-28',
        '2027-01-04',
        '2027-01-11',
      ]);

      // 2027-01-03 is Sunday -> covers 2027-01-03..2027-01-16
      expect(getIsoMonday('2027-01-03')).toBe('2026-12-28');
      expect(getWeekStartDatesCovering14Days('2027-01-03')).toEqual([
        '2026-12-28',
        '2027-01-04',
        '2027-01-11',
      ]);
    });

    it('returns empty array for invalid date inputs', () => {
      expect(getIsoMonday('2026-02-31')).toBe('');
      expect(getWeekStartDatesCovering14Days('invalid')).toEqual([]);
      expect(getWeekStartDatesCovering14Days('2026-12-28', 0)).toEqual([]);
    });
  });

  describe('computeInlineMoveSlots', () => {
    // 2026-12-30 10:00 UTC+8 => 2026-12-30T02:00:00Z
    const nowMs = Date.parse('2026-12-30T02:00:00Z');
    const todayUtc8 = '2026-12-30';

    it('computes 1v1 single and double contiguous slots and excludes past/current slots', () => {
      const cells: CalendarGridCellDto[] = [
        makeCell('2026-12-30', '09:30', '10:00'),
        makeCell('2026-12-30', '10:00', '10:30'), // equal to nowMs -> excluded (must be strictly after)
        makeCell('2026-12-30', '10:30', '11:00'),
        makeCell('2026-12-30', '11:00', '11:30'),
        makeCell('2026-12-30', '11:30', '12:00', { color: 'ORANGE_FIXED', timeslotId: 'ts1' }),
        makeCell('2026-12-30', '12:00', '12:30'),
      ];

      expect(
        computeInlineMoveSlots({ cells, count: 1, isGroup: false, nowMs, todayUtc8 })
      ).toEqual([
        {
          lessonDate: '2026-12-30',
          slots: [
            { startTime: '10:30', endTime: '11:00' },
            { startTime: '11:00', endTime: '11:30' },
            { startTime: '12:00', endTime: '12:30' },
          ],
        },
      ]);

      expect(
        computeInlineMoveSlots({ cells, count: 2, isGroup: false, nowMs, todayUtc8 })
      ).toEqual([
        {
          lessonDate: '2026-12-30',
          slots: [{ startTime: '10:30', endTime: '11:30' }],
        },
      ]);
    });

    it('requires count * 2 contiguous 30-min cells for group lessons', () => {
      const cells: CalendarGridCellDto[] = [
        makeCell('2026-12-31', '14:00', '14:30'),
        makeCell('2026-12-31', '14:30', '15:00'),
        makeCell('2026-12-31', '15:00', '15:30'),
        makeCell('2026-12-31', '15:30', '16:00'),
        makeCell('2026-12-31', '16:00', '16:30', { color: 'GRAY_OFF' }),
        makeCell('2026-12-31', '16:30', '17:00'),
      ];

      expect(
        computeInlineMoveSlots({ cells, count: 1, isGroup: true, nowMs, todayUtc8 })
      ).toEqual([
        {
          lessonDate: '2026-12-31',
          slots: [
            { startTime: '14:00', endTime: '15:00' },
            { startTime: '14:30', endTime: '15:30' },
            { startTime: '15:00', endTime: '16:00' },
          ],
        },
      ]);

      expect(
        computeInlineMoveSlots({ cells, count: 2, isGroup: true, nowMs, todayUtc8 })
      ).toEqual([
        {
          lessonDate: '2026-12-31',
          slots: [{ startTime: '14:00', endTime: '16:00' }],
        },
      ]);
    });

    it('excludes non-green cells, student conflict cells, and enforces 14-day cap', () => {
      const cells: CalendarGridCellDto[] = [
        makeCell('2026-12-29', '18:00', '18:30'), // before today -> excluded
        makeCell('2027-01-01', '18:00', '18:30', { conflictReason: 'CHILD_CONFLICT' }), // conflict -> excluded
        makeCell('2027-01-01', '18:30', '19:00', { color: 'RED_LEAVE' }), // non-green -> excluded
        makeCell('2027-01-01', '19:00', '19:30', { color: 'GREEN_OPEN' }),
        makeCell('2027-01-12', '18:00', '18:30'), // day 14 (inclusive) -> included
        makeCell('2027-01-13', '18:00', '18:30'), // day 15 -> excluded
      ];

      expect(
        computeInlineMoveSlots({ cells, count: 1, isGroup: false, nowMs, todayUtc8 })
      ).toEqual([
        {
          lessonDate: '2027-01-01',
          slots: [{ startTime: '19:00', endTime: '19:30' }],
        },
        {
          lessonDate: '2027-01-12',
          slots: [{ startTime: '18:00', endTime: '18:30' }],
        },
      ]);
    });

    it('prefers blocked cell when duplicate entries exist for the same slot key', () => {
      const cells: CalendarGridCellDto[] = [
        makeCell('2027-01-02', '09:00', '09:30', { color: 'GREEN_OPEN' }),
        makeCell('2027-01-02', '09:00', '09:30', { color: 'GRAY_OFF' }),
      ];

      expect(
        computeInlineMoveSlots({ cells, count: 1, isGroup: false, nowMs, todayUtc8 })
      ).toEqual([]);
    });

    it('handles slots ending at 24:00 cleanly', () => {
      const cells: CalendarGridCellDto[] = [
        makeCell('2027-01-02', '23:30', '24:00', { color: 'GREEN_OPEN' }),
      ];
      expect(
        computeInlineMoveSlots({ cells, count: 1, isGroup: false, nowMs, todayUtc8 })
      ).toEqual([
        {
          lessonDate: '2027-01-02',
          slots: [{ startTime: '23:30', endTime: '24:00' }],
        },
      ]);
    });
  });

  describe('filterContiguousPendingCells', () => {
    it('keeps only the contiguous adjacent PENDING_REASSIGN run containing the anchor', () => {
      const cells: CalendarGridCellDto[] = [
        makeCell('2027-01-02', '08:00', '08:30', {
          color: 'ORANGE_FIXED',
          timeslotId: 'ts1',
          leaveState: 'NONE',
        }),
        makeCell('2027-01-02', '08:30', '09:00', {
          color: 'RED_LEAVE_PENDING',
          timeslotId: 'ts2',
          leaveState: 'PENDING_REASSIGN',
        }),
        makeCell('2027-01-02', '09:00', '09:30', {
          color: 'RED_LEAVE_PENDING',
          timeslotId: 'ts3',
          leaveState: 'PENDING_REASSIGN',
        }),
        makeCell('2027-01-02', '09:30', '10:00', {
          color: 'ORANGE_FIXED',
          timeslotId: 'ts4',
          leaveState: 'NONE',
        }),
        makeCell('2027-01-02', '10:00', '10:30', {
          color: 'RED_LEAVE_PENDING',
          timeslotId: 'ts5',
          leaveState: 'PENDING_REASSIGN',
        }),
      ];

      expect(filterContiguousPendingCells(cells, 'ts2').map((c) => c.timeslotId)).toEqual([
        'ts2',
        'ts3',
      ]);
      expect(filterContiguousPendingCells(cells, 'ts5').map((c) => c.timeslotId)).toEqual([
        'ts5',
      ]);
      expect(filterContiguousPendingCells(cells, 'ts1')).toEqual([]);
    });

    it('respects optional extra predicate for cross-group rescue boundaries', () => {
      const cells: CalendarGridCellDto[] = [
        makeCell('2027-01-02', '08:30', '09:00', {
          color: 'RED_LEAVE_PENDING',
          timeslotId: 'ts1',
          leaveState: 'PENDING_REASSIGN',
          isNearUnder3h: true,
        }),
        makeCell('2027-01-02', '09:00', '09:30', {
          color: 'RED_LEAVE_PENDING',
          timeslotId: 'ts2',
          leaveState: 'PENDING_REASSIGN',
          isNearUnder3h: false,
        }),
      ];

      expect(
        filterContiguousPendingCells(cells, 'ts1', (c) => Boolean(c.isNearUnder3h)).map(
          (c) => c.timeslotId
        )
      ).toEqual(['ts1']);
    });
  });
});
