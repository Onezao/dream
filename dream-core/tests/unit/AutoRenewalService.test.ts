/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  AutoRenewalLesson,
  computeOverdueCancelAt,
  computeRenewalPricing,
  extractNextCycleSlots,
  getNextCycleStartDate,
  isWithinWeek4,
} from '../../src/modules/orders/index.js';

const CYCLE_START = '2026-01-05'; // Monday

function lesson(
  lessonDate: string,
  slotStartAt: string,
  overrides: Partial<AutoRenewalLesson> = {}
): AutoRenewalLesson {
  return {
    lessonDate,
    slotStartAt,
    scheduleKind: 'FIXED',
    slotKind: 'ONE_ON_ONE',
    status: 'SCHEDULED',
    originalTeacherId: 'teacher-1',
    currentTeacherId: 'teacher-1',
    ...overrides,
  };
}

function oneOnOne(
  dates: string[],
  slotStartAt = '09:00',
  overrides: Partial<AutoRenewalLesson> = {}
): AutoRenewalLesson[] {
  return dates.map((lessonDate) => lesson(lessonDate, slotStartAt, overrides));
}

function expectApiError(fn: () => unknown, errorCode: string): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).errorCode).toBe(errorCode);
    return;
  }
  throw new Error(`Expected ApiError ${errorCode}`);
}

describe('AutoRenewalService (Unit Tests)', () => {
  describe('extractNextCycleSlots', () => {
    it('keeps a slot covering all 4 weeks as a regular slot', () => {
      const result = extractNextCycleSlots({
        kind: 'ONE_ON_ONE',
        cycleStartDate: CYCLE_START,
        lessons: oneOnOne(['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26']),
      });

      expect(result).toEqual({
        stopped: false,
        basisWeek: null,
        slots: [{ weekday: 1, slotStartAt: '09:00', weekIndexes: [1, 2, 3, 4] }],
        weeklySlotCount: 1,
        lessonCount: 4,
      });
    });

    it('keeps a slot covering 3 weeks even when another slot is a one-week flake', () => {
      const result = extractNextCycleSlots({
        kind: 'ONE_ON_ONE',
        cycleStartDate: CYCLE_START,
        lessons: [
          ...oneOnOne(['2026-01-05', '2026-01-12', '2026-01-19']),
          lesson('2026-01-30', '15:00'),
        ],
      });

      expect(result.stopped).toBe(false);
      expect(result.basisWeek).toBeNull();
      expect(result.slots).toEqual([
        { weekday: 1, slotStartAt: '09:00', weekIndexes: [1, 2, 3] },
      ]);
      expect(result.lessonCount).toBe(4);
    });

    it('breaks a 2v2 tie toward the group covering the later weeks', () => {
      const result = extractNextCycleSlots({
        kind: 'ONE_ON_ONE',
        cycleStartDate: CYCLE_START,
        lessons: [
          ...oneOnOne(['2026-01-05', '2026-01-12'], '09:00'),
          ...oneOnOne(['2026-01-21', '2026-01-28'], '15:00'),
        ],
      });

      expect(result.slots).toEqual([
        { weekday: 3, slotStartAt: '15:00', weekIndexes: [3, 4] },
      ]);
      expect(result.weeklySlotCount).toBe(1);
    });

    it('breaks a 2v2 tie with identical weeks by earlier slotStartAt', () => {
      const result = extractNextCycleSlots({
        kind: 'ONE_ON_ONE',
        cycleStartDate: CYCLE_START,
        lessons: [
          ...oneOnOne(['2026-01-05', '2026-01-26'], '10:00'),
          ...oneOnOne(['2026-01-05', '2026-01-26'], '09:00'),
        ],
      });

      expect(result.slots).toEqual([
        { weekday: 1, slotStartAt: '09:00', weekIndexes: [1, 4] },
      ]);
    });

    it('ranks interleaved 2-week sets by their maximum week, not their minimum', () => {
      const result = extractNextCycleSlots({
        kind: 'ONE_ON_ONE',
        cycleStartDate: CYCLE_START,
        lessons: [
          ...oneOnOne(['2026-01-05', '2026-01-26'], '09:00'), // weeks [1,4], max 4
          ...oneOnOne(['2026-01-12', '2026-01-19'], '10:00'), // weeks [2,3], max 3
        ],
      });

      expect(result.slots).toEqual([
        { weekday: 1, slotStartAt: '09:00', weekIndexes: [1, 4] },
      ]);
    });

    it('uses slotStartAt after a 2v2 maximum-week tie', () => {
      const result = extractNextCycleSlots({
        kind: 'ONE_ON_ONE',
        cycleStartDate: CYCLE_START,
        lessons: [
          ...oneOnOne(['2026-01-05', '2026-01-26'], '09:00'), // weeks [1,4], max 4
          ...oneOnOne(['2026-01-12', '2026-01-26'], '10:00'), // weeks [2,4], max 4
        ],
      });

      expect(result.slots).toEqual([
        { weekday: 1, slotStartAt: '09:00', weekIndexes: [1, 4] },
      ]);
    });

    it('retains every 3-week slot even when their week sets differ', () => {
      const result = extractNextCycleSlots({
        kind: 'ONE_ON_ONE',
        cycleStartDate: CYCLE_START,
        lessons: [
          ...oneOnOne(['2026-01-05', '2026-01-12', '2026-01-19'], '15:00'), // [1,2,3]
          ...oneOnOne(['2026-01-12', '2026-01-19', '2026-01-26'], '09:00'), // [2,3,4]
        ],
      });

      expect(result.stopped).toBe(false);
      expect(result.slots).toEqual([
        { weekday: 1, slotStartAt: '09:00', weekIndexes: [2, 3, 4] },
        { weekday: 1, slotStartAt: '15:00', weekIndexes: [1, 2, 3] },
      ]);
      expect(result.weeklySlotCount).toBe(2);
      expect(result.lessonCount).toBe(8);
    });

    it('keeps every slot with the same best coverage and prices all of them', () => {
      const result = extractNextCycleSlots({
        kind: 'ONE_ON_ONE',
        cycleStartDate: CYCLE_START,
        lessons: [
          ...oneOnOne(['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26'], '15:00'),
          ...oneOnOne(['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26'], '09:00'),
        ],
      });

      expect(result.stopped).toBe(false);
      expect(result.slots).toEqual([
        { weekday: 1, slotStartAt: '09:00', weekIndexes: [1, 2, 3, 4] },
        { weekday: 1, slotStartAt: '15:00', weekIndexes: [1, 2, 3, 4] },
      ]);
      expect(result.weeklySlotCount).toBe(2);
      expect(result.lessonCount).toBe(8);
    });

    it.each([
      {
        name: 'keeps a 4/4 and a 3/4 slot together',
        kind: 'ONE_ON_ONE' as const,
        lessons: [
          ...oneOnOne(['2026-01-06', '2026-01-13', '2026-01-20', '2026-01-27'], '09:00'),
          ...oneOnOne(['2026-01-08', '2026-01-15', '2026-01-22'], '15:00'),
        ],
        expectedSlots: [
          { weekday: 2, slotStartAt: '09:00', weekIndexes: [1, 2, 3, 4] },
          { weekday: 4, slotStartAt: '15:00', weekIndexes: [1, 2, 3] },
        ],
        weeklySlotCount: 2,
        lessonCount: 8,
      },
      {
        name: 'keeps 4/4, 3/4 and 2/4 slots together',
        kind: 'ONE_ON_ONE' as const,
        lessons: [
          ...oneOnOne(['2026-01-06', '2026-01-13', '2026-01-20', '2026-01-27'], '09:00'),
          ...oneOnOne(['2026-01-08', '2026-01-15', '2026-01-22'], '15:00'),
          ...oneOnOne(['2026-01-24', '2026-01-31'], '11:00'),
        ],
        expectedSlots: [
          { weekday: 2, slotStartAt: '09:00', weekIndexes: [1, 2, 3, 4] },
          { weekday: 4, slotStartAt: '15:00', weekIndexes: [1, 2, 3] },
          { weekday: 6, slotStartAt: '11:00', weekIndexes: [3, 4] },
        ],
        weeklySlotCount: 3,
        lessonCount: 12,
      },
      {
        name: 'drops a one-week flake next to a 4/4 slot',
        kind: 'ONE_ON_ONE' as const,
        lessons: [
          ...oneOnOne(['2026-01-06', '2026-01-13', '2026-01-20', '2026-01-27'], '09:00'),
          lesson('2026-01-15', '15:00'),
        ],
        expectedSlots: [
          { weekday: 2, slotStartAt: '09:00', weekIndexes: [1, 2, 3, 4] },
        ],
        weeklySlotCount: 1,
        lessonCount: 4,
      },
      {
        name: 'keeps a 4/4 and a 3/4 group slot together',
        kind: 'GROUP' as const,
        lessons: [
          ...oneOnOne(
            ['2026-01-06', '2026-01-13', '2026-01-20', '2026-01-27'],
            '09:00',
            { slotKind: 'GROUP' }
          ),
          ...oneOnOne(['2026-01-08', '2026-01-15', '2026-01-22'], '15:00', {
            slotKind: 'GROUP',
          }),
        ],
        expectedSlots: [
          { weekday: 2, slotStartAt: '09:00', weekIndexes: [1, 2, 3, 4] },
          { weekday: 4, slotStartAt: '15:00', weekIndexes: [1, 2, 3] },
        ],
        weeklySlotCount: 2,
        lessonCount: 8,
      },
    ])('$name', ({ kind, lessons, expectedSlots, weeklySlotCount, lessonCount }) => {
      const result = extractNextCycleSlots({
        kind,
        cycleStartDate: CYCLE_START,
        lessons,
      });

      expect(result.stopped).toBe(false);
      expect(result.basisWeek).toBeNull();
      expect(result.slots).toEqual(expectedSlots);
      expect(result.weeklySlotCount).toBe(weeklySlotCount);
      expect(result.lessonCount).toBe(lessonCount);
    });

    it('falls back to week 4 when no slot repeats, keeping distinct slots of that week', () => {
      const result = extractNextCycleSlots({
        kind: 'ONE_ON_ONE',
        cycleStartDate: CYCLE_START,
        lessons: [
          lesson('2026-01-26', '09:00'),
          lesson('2026-01-28', '15:00'),
          lesson('2026-01-05', '11:00'),
        ],
      });

      expect(result).toEqual({
        stopped: false,
        basisWeek: 4,
        slots: [
          { weekday: 1, slotStartAt: '09:00', weekIndexes: [4] },
          { weekday: 3, slotStartAt: '15:00', weekIndexes: [4] },
        ],
        weeklySlotCount: 2,
        lessonCount: 8,
      });
    });

    it('falls back to week 3 when week 4 has no lesson', () => {
      const result = extractNextCycleSlots({
        kind: 'ONE_ON_ONE',
        cycleStartDate: CYCLE_START,
        lessons: [lesson('2026-01-19', '09:00'), lesson('2026-01-05', '15:00')],
      });

      expect(result.basisWeek).toBe(3);
      expect(result.slots).toEqual([
        { weekday: 1, slotStartAt: '09:00', weekIndexes: [3] },
      ]);
    });

    it.each([
      { week: 2, lessonDate: '2026-01-12' },
      { week: 1, lessonDate: '2026-01-05' },
    ])('falls back to week $week when later weeks have no lesson', ({ week, lessonDate }) => {
      const result = extractNextCycleSlots({
        kind: 'ONE_ON_ONE',
        cycleStartDate: CYCLE_START,
        lessons: [lesson(lessonDate, '09:00')],
      });

      expect(result.basisWeek).toBe(week);
      expect(result.slots).toEqual([
        {
          weekday: 1,
          slotStartAt: '09:00',
          weekIndexes: [week],
        },
      ]);
    });

    it('reports stopped when there is no eligible lesson', () => {
      const result = extractNextCycleSlots({
        kind: 'ONE_ON_ONE',
        cycleStartDate: CYCLE_START,
        lessons: [],
      });

      expect(result).toEqual({
        stopped: true,
        basisWeek: null,
        slots: [],
        weeklySlotCount: 0,
        lessonCount: 0,
      });
    });

    it('excludes TEMP lessons for one-on-one slots', () => {
      const tempLessons = ['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26'].map(
        (lessonDate) => lesson(lessonDate, '09:00', { scheduleKind: 'TEMP' })
      );

      const result = extractNextCycleSlots({
        kind: 'ONE_ON_ONE',
        cycleStartDate: CYCLE_START,
        lessons: tempLessons,
      });

      expect(result.stopped).toBe(true);
      expect(result.slots).toEqual([]);
    });

    it('excludes null scheduleKind for one-on-one slots', () => {
      const nullKindLessons = ['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26'].map(
        (lessonDate) => lesson(lessonDate, '09:00', { scheduleKind: null })
      );

      const result = extractNextCycleSlots({
        kind: 'ONE_ON_ONE',
        cycleStartDate: CYCLE_START,
        lessons: nullKindLessons,
      });

      expect(result.stopped).toBe(true);
      expect(result.slots).toEqual([]);
    });

    it('excludes TEMP lessons for group slots as well', () => {
      const tempLessons = ['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26'].map(
        (lessonDate) =>
          lesson(lessonDate, '09:00', { slotKind: 'GROUP', scheduleKind: 'TEMP' })
      );

      const result = extractNextCycleSlots({
        kind: 'GROUP',
        cycleStartDate: CYCLE_START,
        lessons: tempLessons,
      });

      expect(result.stopped).toBe(true);
      expect(result.slots).toEqual([]);
    });

    it('restores substituted lessons to the original teacher', () => {
      const result = extractNextCycleSlots({
        kind: 'ONE_ON_ONE',
        cycleStartDate: CYCLE_START,
        targetTeacherId: 'teacher-1',
        lessons: [
          ...oneOnOne(['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26'], '09:00', {
            currentTeacherId: 'teacher-2',
          }),
          ...oneOnOne(['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26'], '15:00', {
            originalTeacherId: 'teacher-2',
          }),
        ],
      });

      expect(result.slots).toEqual([
        { weekday: 1, slotStartAt: '09:00', weekIndexes: [1, 2, 3, 4] },
      ]);
    });

    it('dedupes group double slots that share the same start time', () => {
      const doubleSlotDate = '2026-01-05';
      const result = extractNextCycleSlots({
        kind: 'GROUP',
        cycleStartDate: CYCLE_START,
        lessons: [
          lesson(doubleSlotDate, '09:00', { slotKind: 'GROUP' }),
          lesson(doubleSlotDate, '09:00', { slotKind: 'GROUP' }),
          lesson('2026-01-12', '09:00', { slotKind: 'GROUP' }),
        ],
      });

      expect(result.slots).toEqual([
        { weekday: 1, slotStartAt: '09:00', weekIndexes: [1, 2] },
      ]);
      expect(result.weeklySlotCount).toBe(1);
    });

    it('ignores lessons outside the current 28-day cycle and other slot kinds', () => {
      const result = extractNextCycleSlots({
        kind: 'GROUP',
        cycleStartDate: CYCLE_START,
        lessons: [
          lesson('2026-01-05', '09:00', { slotKind: 'GROUP' }),
          lesson('2026-01-12', '09:00', { slotKind: 'GROUP' }),
          lesson('2026-02-02', '09:00', { slotKind: 'GROUP' }),
          lesson('2026-01-19', '09:00', { slotKind: 'ONE_ON_ONE' }),
        ],
      });

      expect(result.slots).toEqual([
        { weekday: 1, slotStartAt: '09:00', weekIndexes: [1, 2] },
      ]);
    });

    it('ignores non-scheduled lesson statuses', () => {
      const cancelled = {
        ...lesson('2026-01-19', '09:00', { slotKind: 'GROUP' }),
        status: 'CANCELLED',
      } as unknown as AutoRenewalLesson;

      const result = extractNextCycleSlots({
        kind: 'GROUP',
        cycleStartDate: CYCLE_START,
        lessons: [
          lesson('2026-01-05', '09:00', { slotKind: 'GROUP' }),
          lesson('2026-01-12', '09:00', { slotKind: 'GROUP' }),
          cancelled,
        ],
      });

      expect(result.slots).toEqual([
        { weekday: 1, slotStartAt: '09:00', weekIndexes: [1, 2] },
      ]);
    });
  });

  describe('computeOverdueCancelAt', () => {
    const NEXT_CYCLE_START = '2026-02-02'; // Monday
    const MONDAY_01_UTC8 = new Date('2026-02-01T17:00:00.000Z');

    it('uses Sunday 00:00 UTC+8 when there are no reserved slots', () => {
      const result = computeOverdueCancelAt({
        kind: 'ONE_ON_ONE',
        nextCycleStartDate: NEXT_CYCLE_START,
        reservedSlots: [],
      });

      expect(result.toISOString()).toBe('2026-01-31T16:00:00.000Z');
    });

    it('uses 24h before the earliest one-on-one lesson when that is earlier', () => {
      const result = computeOverdueCancelAt({
        kind: 'ONE_ON_ONE',
        nextCycleStartDate: NEXT_CYCLE_START,
        reservedSlots: [
          { lessonStartAt: new Date('2026-02-03T02:00:00.000Z') },
          { lessonStartAt: new Date('2026-02-02T01:00:00.000Z') },
        ],
      });

      expect(result.toISOString()).toBe('2026-02-01T01:00:00.000Z');
    });

    it('caps one-on-one at Monday 01:00 UTC+8', () => {
      const result = computeOverdueCancelAt({
        kind: 'ONE_ON_ONE',
        nextCycleStartDate: NEXT_CYCLE_START,
        reservedSlots: [{ lessonStartAt: new Date('2026-02-03T02:00:00.000Z') }],
      });

      expect(result.getTime()).toBe(MONDAY_01_UTC8.getTime());
    });

    it('uses 24h before the earliest group lesson without the Monday cap', () => {
      const result = computeOverdueCancelAt({
        kind: 'GROUP',
        nextCycleStartDate: NEXT_CYCLE_START,
        reservedSlots: [{ lessonStartAt: new Date('2026-02-03T02:00:00.000Z') }],
      });

      expect(result.toISOString()).toBe('2026-02-02T02:00:00.000Z');
    });

    it('is independent of the host timezone', () => {
      const originalTz = process.env.TZ;
      try {
        process.env.TZ = 'America/New_York';
        const result = computeOverdueCancelAt({
          kind: 'GROUP',
          nextCycleStartDate: NEXT_CYCLE_START,
          reservedSlots: [{ lessonStartAt: new Date('2026-02-03T02:00:00.000Z') }],
        });
        expect(result.toISOString()).toBe('2026-02-02T02:00:00.000Z');

        const empty = computeOverdueCancelAt({
          kind: 'ONE_ON_ONE',
          nextCycleStartDate: NEXT_CYCLE_START,
          reservedSlots: [],
        });
        expect(empty.toISOString()).toBe('2026-01-31T16:00:00.000Z');
      } finally {
        if (originalTz === undefined) {
          delete process.env.TZ;
        } else {
          process.env.TZ = originalTz;
        }
      }
    });
  });

  describe('computeRenewalPricing', () => {
    it('prices one-on-one lessons from the tier points', () => {
      expect(
        computeRenewalPricing({
          kind: 'ONE_ON_ONE',
          lessonCount: 4,
          tierPoints: 120,
        })
      ).toEqual({ expectedPoints: 480 });
    });

    it('prices group lessons from the per-lesson class fee', () => {
      expect(
        computeRenewalPricing({
          kind: 'GROUP',
          lessonCount: 8,
          groupFeePointsPerLesson: 75,
        })
      ).toEqual({ expectedPoints: 600 });
    });

    it.each([
      { name: 'missing tier', kind: 'ONE_ON_ONE' as const, tierPoints: null },
      { name: 'zero tier', kind: 'ONE_ON_ONE' as const, tierPoints: 0 },
      { name: 'negative tier', kind: 'ONE_ON_ONE' as const, tierPoints: -10 },
      { name: 'fractional tier', kind: 'ONE_ON_ONE' as const, tierPoints: 10.5 },
      { name: 'missing group fee', kind: 'GROUP' as const, groupFeePointsPerLesson: null },
      { name: 'zero group fee', kind: 'GROUP' as const, groupFeePointsPerLesson: 0 },
      { name: 'fractional group fee', kind: 'GROUP' as const, groupFeePointsPerLesson: 12.5 },
    ])('returns NO_EFFECTIVE_TIER for $name', ({ kind, tierPoints, groupFeePointsPerLesson }) => {
      expect(
        computeRenewalPricing({
          kind,
          lessonCount: 4,
          tierPoints,
          groupFeePointsPerLesson,
        })
      ).toEqual({ error: 'NO_EFFECTIVE_TIER' });
    });

    it('returns NO_EFFECTIVE_TIER for a non-positive lesson count', () => {
      expect(
        computeRenewalPricing({ kind: 'ONE_ON_ONE', lessonCount: 0, tierPoints: 100 })
      ).toEqual({ error: 'NO_EFFECTIVE_TIER' });
    });
  });

  describe('input validation', () => {
    it('rejects an invalid cycle start date', () => {
      expectApiError(
        () =>
          extractNextCycleSlots({
            kind: 'ONE_ON_ONE',
            cycleStartDate: '2026-02-30',
            lessons: [],
          }),
        'INVALID_CYCLE_START_DATE'
      );
      expectApiError(() => getNextCycleStartDate('not-a-date'), 'INVALID_CYCLE_START_DATE');
    });

    it('rejects an invalid next cycle start date', () => {
      expectApiError(
        () =>
          computeOverdueCancelAt({
            kind: 'ONE_ON_ONE',
            nextCycleStartDate: '2026-13-01',
            reservedSlots: [],
          }),
        'INVALID_NEXT_CYCLE_START_DATE'
      );
    });

    it('rejects an invalid reserved slot Date', () => {
      expectApiError(
        () =>
          computeOverdueCancelAt({
            kind: 'GROUP',
            nextCycleStartDate: '2026-02-02',
            reservedSlots: [{ lessonStartAt: new Date(Number.NaN) }],
          }),
        'INVALID_RESERVED_SLOT'
      );
    });

    it('rejects an invalid now for the week 4 check', () => {
      expectApiError(
        () => isWithinWeek4(CYCLE_START, new Date(Number.NaN)),
        'INVALID_NOW'
      );
    });
  });

  describe('cycle utilities', () => {
    it('adds 28 days across a month boundary', () => {
      expect(getNextCycleStartDate('2026-01-19')).toBe('2026-02-16');
    });

    it('adds 28 days across a year boundary', () => {
      expect(getNextCycleStartDate('2025-12-15')).toBe('2026-01-12');
    });

    it('detects the inclusive start and end of week 4 in UTC+8', () => {
      expect(isWithinWeek4(CYCLE_START, new Date('2026-01-25T16:00:00.000Z'))).toBe(true);
      expect(isWithinWeek4(CYCLE_START, new Date('2026-02-01T15:59:59.000Z'))).toBe(true);
    });

    it('rejects instants outside week 4 in UTC+8', () => {
      expect(isWithinWeek4(CYCLE_START, new Date('2026-01-25T15:59:59.999Z'))).toBe(false);
      expect(isWithinWeek4(CYCLE_START, new Date('2026-02-01T16:00:00.000Z'))).toBe(false);
    });
  });
});
