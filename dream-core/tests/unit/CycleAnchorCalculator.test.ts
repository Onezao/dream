/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { CycleAnchorCalculator } from '../../src/modules/shared/index.js';

describe('CycleAnchorCalculator (Unit Tests)', () => {
  const ANCHOR = '2026-01-05';

  it.each([
    {
      name: 'Vector 1: anchor day itself (2026-01-05 UTC+8)',
      target: '2026-01-05',
      expected: {
        anchorDate: ANCHOR,
        targetDate: '2026-01-05',
        cycleIndex: 0,
        weekInCycle: 1,
        cycleStartDate: '2026-01-05',
        cycleEndDate: '2026-02-01',
        nextCycleStartDate: '2026-02-02',
      },
    },
    {
      name: 'Vector 2: UTC boundary 15:59:59Z = 23:59:59 UTC+8 on 2026-01-04 (previous cycle week 4)',
      target: new Date('2026-01-04T15:59:59Z'),
      expected: {
        anchorDate: ANCHOR,
        targetDate: '2026-01-04',
        cycleIndex: -1,
        weekInCycle: 4,
        cycleStartDate: '2025-12-08',
        cycleEndDate: '2026-01-04',
        nextCycleStartDate: '2026-01-05',
      },
    },
    {
      name: 'Vector 3: UTC boundary 16:00:00Z = 00:00:00 UTC+8 on 2026-01-05 (cycle 0 week 1)',
      target: new Date('2026-01-04T16:00:00Z'),
      expected: {
        anchorDate: ANCHOR,
        targetDate: '2026-01-05',
        cycleIndex: 0,
        weekInCycle: 1,
        cycleStartDate: '2026-01-05',
        cycleEndDate: '2026-02-01',
        nextCycleStartDate: '2026-02-02',
      },
    },
    {
      name: 'Vector 4: mid-cycle week 2 start (2026-01-12)',
      target: '2026-01-12',
      expected: {
        anchorDate: ANCHOR,
        targetDate: '2026-01-12',
        cycleIndex: 0,
        weekInCycle: 2,
        cycleStartDate: '2026-01-05',
        cycleEndDate: '2026-02-01',
        nextCycleStartDate: '2026-02-02',
      },
    },
    {
      name: 'Vector 5: last day of cycle 0 (2026-02-01)',
      target: '2026-02-01',
      expected: {
        anchorDate: ANCHOR,
        targetDate: '2026-02-01',
        cycleIndex: 0,
        weekInCycle: 4,
        cycleStartDate: '2026-01-05',
        cycleEndDate: '2026-02-01',
        nextCycleStartDate: '2026-02-02',
      },
    },
    {
      name: 'Vector 6: future cycle 3 week 3 (2026-04-15)',
      target: '2026-04-15',
      expected: {
        anchorDate: ANCHOR,
        targetDate: '2026-04-15',
        cycleIndex: 3,
        weekInCycle: 3,
        cycleStartDate: '2026-03-30',
        cycleEndDate: '2026-04-26',
        nextCycleStartDate: '2026-04-27',
      },
    },
  ])('$name', ({ target, expected }) => {
    const calc = new CycleAnchorCalculator(ANCHOR);
    expect(calc.calculate(target)).toEqual(expected);
  });

  it('should reject invalid date formats, impossible calendar dates, and non-Monday anchors', () => {
    for (const invalidAnchor of ['2026/01/05', '2026-02-30', '2026-01-06', '2026-01-04', 'invalid']) {
      expect(() => CycleAnchorCalculator.validateAnchorDate(invalidAnchor)).toThrow();
      try {
        CycleAnchorCalculator.validateAnchorDate(invalidAnchor);
      } catch (err) {
        expect(err).toMatchObject({
          statusCode: 400,
          errorCode: 'INVALID_CYCLE_ANCHOR_DATE',
        });
      }
    }
  });

  describe('next-cycle price cutoff', () => {
    it('resolves the current cycle week-4 Monday 08:30 UTC+8 as 00:30Z', () => {
      const cutoff = CycleAnchorCalculator.getNextCyclePriceCutoff(ANCHOR, '2026-01-26');
      expect(cutoff).toEqual({
        cycleStartDate: '2026-01-05',
        cycleEndDate: '2026-02-01',
        nextCycleStartDate: '2026-02-02',
        cutoffAt: new Date('2026-01-26T00:30:00.000Z'),
      });
    });

    it('is open on week-1 Monday and week-4 Monday 08:29 UTC+8', () => {
      expect(
        CycleAnchorCalculator.isNextCyclePriceScheduleOpen(
          ANCHOR,
          Date.UTC(2026, 0, 5, 0, 0, 0)
        )
      ).toBe(true);

      expect(
        CycleAnchorCalculator.isNextCyclePriceScheduleOpen(
          ANCHOR,
          Date.UTC(2026, 0, 19, 0, 0, 0)
        )
      ).toBe(true);

      expect(
        CycleAnchorCalculator.isNextCyclePriceScheduleOpen(
          ANCHOR,
          Date.UTC(2026, 0, 26, 0, 29, 59)
        )
      ).toBe(true);
    });

    it('is closed at exactly week-4 Monday 08:30 UTC+8 and afterwards', () => {
      expect(
        CycleAnchorCalculator.isNextCyclePriceScheduleOpen(
          ANCHOR,
          Date.UTC(2026, 0, 26, 0, 30, 0)
        )
      ).toBe(false);

      expect(
        CycleAnchorCalculator.isNextCyclePriceScheduleOpen(
          ANCHOR,
          Date.UTC(2026, 0, 26, 0, 30, 1)
        )
      ).toBe(false);
    });
  });
});
