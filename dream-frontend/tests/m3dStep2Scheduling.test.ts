/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import i18n, { setLocale } from '../src/i18n';
import * as calendarApi from '../src/api/calendar';
import type { CalendarCellColor, CalendarGridCellDto, CalendarWeekGridDto } from '../src/api/calendar';
import type {
  AvailabilityContextClassDto,
  AvailabilityContextStudentDto,
} from '../src/api/scheduling';
import { useCalendarStore } from '../src/stores/calendar';
import { getUtc8TodayIso } from '../src/utils/availabilityBoard';
import {
  ALL_36_SLOTS,
  buildStep2ConfirmationSummary,
  canSelectAnotherBatchSlot,
  checkCellBookable,
  computeFourWeekPlans,
  computeStep2VisibleRows,
  DEFAULT_CYCLE_ANCHOR,
  evaluateStep2BlockingReason,
  evaluateTempDurationOptions,
  getWeekdayIso,
  isCycleBlockedForNewBatch,
  isStudentPreferredSlot,
  isWithinTempWindowUtc8,
  locateCycleWeekByOffset,
  resolveBatchCycleOffsetFromGrid,
  resolveBatchEntryCycle,
  resolveCycleOffsetForDate,
  resolveCycleWeekForDate,
  resolveTemplateWeekIndex,
  summarizeBatchConflictWarnings,
} from '../src/utils/schedulingStep2';

jest.mock('../src/api/calendar', () => {
  const actual = jest.requireActual('../src/api/calendar');
  return {
    ...actual,
    getTeacherWeekGrid: jest.fn(),
    getStudentWeekGrid: jest.fn(),
    getGroupClassWeekGrid: jest.fn(),
  };
});

function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function utc8MidnightMs(isoDate: string): number {
  return Date.parse(`${isoDate}T00:00:00+08:00`);
}

function makeMockWeekGrid(params: {
  weekStartDate: string;
  weekInCycle?: number;
  cycleIndex?: number;
  openSlotsByWeekday?: Record<number, string[]>;
  holdSlotsByWeekday?: Record<
    number,
    Array<{ slot: string; isGroupHold?: boolean; orderId?: string }>
  >;
  resignationDate?: string | null;
  pendingPriceSchedule?: CalendarWeekGridDto['pendingPriceSchedule'];
  teacherMeta?: CalendarWeekGridDto['teacherMeta'];
}): CalendarWeekGridDto {
  const openMap = params.openSlotsByWeekday ?? {};
  const holdMap = params.holdSlotsByWeekday ?? {};
  const days = Array.from({ length: 7 }, (_, idx) => {
    const weekday = idx + 1;
    const lessonDate = addDays(params.weekStartDate, idx);
    const openSet = new Set(openMap[weekday] ?? []);
    const holdList = holdMap[weekday] ?? [];
    const cells: Record<string, CalendarGridCellDto> = {};

    for (const hm of ALL_36_SLOTS) {
      const holdItem = holdList.find((h) => h.slot === hm);
      if (holdItem) {
        cells[hm] = {
          lessonDate,
          slotStartAt: hm,
          slotEndAt: hm,
          color: 'RENEWAL_HOLD',
          spanRows: 1,
          isGroupHold: Boolean(holdItem.isGroupHold),
          orderId: holdItem.orderId,
        };
      } else if (openSet.has(hm)) {
        cells[hm] = {
          lessonDate,
          slotStartAt: hm,
          slotEndAt: hm,
          color: 'GREEN_OPEN',
          spanRows: 1,
        };
      } else {
        cells[hm] = {
          lessonDate,
          slotStartAt: hm,
          slotEndAt: hm,
          color: 'GRAY_OFF',
          spanRows: 1,
        };
      }
    }

    return {
      lessonDate,
      weekday,
      cells,
    };
  });

  return {
    weekStartDate: params.weekStartDate,
    weekEndDate: addDays(params.weekStartDate, 6),
    cycleIndex: params.cycleIndex ?? 12,
    weekInCycle: params.weekInCycle ?? 1,
    minTimeSlot: '06:00',
    maxTimeSlot: '23:30',
    visibleTimeSlots: ALL_36_SLOTS,
    foldedGaps: [],
    days,
    resignationDate: params.resignationDate ?? null,
    pendingPriceSchedule: params.pendingPriceSchedule ?? null,
    teacherMeta:
      params.teacherMeta === undefined
        ? {
            teacherId: 'tch_001',
            displayName: 'TeacherAnna',
            priceTierPoints: 16,
            monitorProfileId: 'mon_001',
          }
        : params.teacherMeta,
  };
}

function makeMockStudentWeekGrid(params: {
  weekStartDate: string;
  colorSlotsByWeekday?: Record<number, Record<string, CalendarCellColor>>;
}): CalendarWeekGridDto {
  const days = Array.from({ length: 7 }, (_, idx) => {
    const weekday = idx + 1;
    const lessonDate = addDays(params.weekStartDate, idx);
    const overrides = params.colorSlotsByWeekday?.[weekday] ?? {};
    const cells: Record<string, CalendarGridCellDto> = {};

    for (const hm of ALL_36_SLOTS) {
      cells[hm] = {
        lessonDate,
        slotStartAt: hm,
        slotEndAt: hm,
        color: overrides[hm] ?? 'GRAY_OFF',
        spanRows: 1,
      };
    }

    return { lessonDate, weekday, cells };
  });

  return {
    weekStartDate: params.weekStartDate,
    weekEndDate: addDays(params.weekStartDate, 6),
    cycleIndex: 12,
    weekInCycle: 1,
    minTimeSlot: '06:00',
    maxTimeSlot: '23:30',
    visibleTimeSlots: ALL_36_SLOTS,
    foldedGaps: [],
    days,
    resignationDate: null,
    pendingPriceSchedule: null,
    teacherMeta: null,
  };
}

function makeStudent(
  overrides: Partial<AvailabilityContextStudentDto> = {}
): AvailabilityContextStudentDto {
  return {
    id: 'stu_001',
    nickname: 'AliceZ12',
    status: 'ACTIVE',
    tiersByPrice: { '16': 8 },
    totalUnscheduledCount: 8,
    preferredScheduleSlots: [],
    ...overrides,
  };
}

function makeClass(
  overrides: Partial<AvailabilityContextClassDto> = {}
): AvailabilityContextClassDto {
  return {
    id: 'cls_001',
    name: 'KET Morning A',
    shortName: 'KET1',
    monitorProfileId: 'mon_001',
    teacherProfileId: 'tch_001',
    teacherDisplayName: 'TeacherAnna',
    feePointsPerLesson: 16,
    unscheduledCount: 8,
    ...overrides,
  };
}

describe('M3D Step 2 Teacher Calendar Scheduling Draft Mode', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    jest.clearAllMocks();
  });

  describe('locateCycleWeekByOffset & isWithinTempWindowUtc8', () => {
    it('locates cycleOffset and weekIndex matching DEFAULT_CYCLE_ANCHOR 2026-12-28', () => {
      expect(DEFAULT_CYCLE_ANCHOR).toBe('2026-12-28');
      // 2026-12-28 is Monday (cycle 0, week 1)
      const ms = Date.parse('2026-12-30T02:00:00Z'); // 2026-12-30 10:00 UTC+8
      const w0 = locateCycleWeekByOffset(0, ms);
      expect(w0).toEqual({
        cycleOffset: 0,
        weekIndex: 1,
        targetMonday: '2026-12-28',
      });

      const w1 = locateCycleWeekByOffset(1, ms);
      expect(w1).toEqual({
        cycleOffset: 0,
        weekIndex: 2,
        targetMonday: '2027-01-04',
      });

      // Crossing cycle boundary from week 4 (2027-01-18) -> next week (2027-01-25) increments cycleOffset
      const w4Ms = Date.parse('2027-01-20T02:00:00Z');
      expect(locateCycleWeekByOffset(0, w4Ms)).toEqual({
        cycleOffset: 0,
        weekIndex: 4,
        targetMonday: '2027-01-18',
      });
      expect(locateCycleWeekByOffset(1, w4Ms)).toEqual({
        cycleOffset: 1,
        weekIndex: 1,
        targetMonday: '2027-01-25',
      });
    });

    it('resolveBatchEntryCycle keeps Weeks 1-3 in current cycle, crosses on Week 3 Next Week, and jumps on Week 4', () => {
      // Week 1 Monday 2026-12-28 => stays in cycleOffset 0, weekIndex 4
      const w1Ms = Date.parse('2026-12-28T02:00:00Z');
      expect(resolveBatchEntryCycle(0, w1Ms)).toEqual({ cycleOffset: 0, weekIndex: 4 });
      expect(resolveBatchEntryCycle(1, w1Ms)).toEqual({ cycleOffset: 0, weekIndex: 4 });

      // Week 2 Tuesday 2027-01-05 => stays in cycleOffset 0, weekIndex 4
      const w2Ms = Date.parse('2027-01-05T02:00:00Z');
      expect(resolveBatchEntryCycle(0, w2Ms)).toEqual({ cycleOffset: 0, weekIndex: 4 });
      expect(resolveBatchEntryCycle(1, w2Ms)).toEqual({ cycleOffset: 0, weekIndex: 4 });

      // Week 3 Tuesday 2027-01-12 => stays in cycleOffset 0, weekIndex 4
      const w3Ms = Date.parse('2027-01-12T02:00:00Z');
      expect(resolveBatchEntryCycle(0, w3Ms)).toEqual({ cycleOffset: 0, weekIndex: 4 });
      expect(resolveBatchEntryCycle(1, w3Ms)).toEqual({ cycleOffset: 0, weekIndex: 4 });

      // Week 4 Tuesday 2027-01-19 => jumps to next cycle (cycleOffset 1, weekIndex 4)
      const w4Ms = Date.parse('2027-01-19T02:00:00Z');
      expect(resolveBatchEntryCycle(0, w4Ms)).toEqual({ cycleOffset: 1, weekIndex: 4 });
      expect(resolveBatchEntryCycle(1, w4Ms)).toEqual({ cycleOffset: 1, weekIndex: 4 });

      // resolveBatchCycleOffsetFromGrid stays in 0 during Week 2, jumps to 1 during Week 4, clamps < 0
      expect(
        resolveBatchCycleOffsetFromGrid({ weekStartDate: '2027-01-04' }, 2, 0, w2Ms)
      ).toBe(0);
      expect(
        resolveBatchCycleOffsetFromGrid({ weekStartDate: '2027-01-18' }, 4, 0, w4Ms)
      ).toBe(1);
      expect(
        resolveBatchCycleOffsetFromGrid({ weekStartDate: '2026-12-07' }, 1, -1, w2Ms)
      ).toBe(0);
      expect(
        resolveBatchCycleOffsetFromGrid({ weekStartDate: '2027-03-01' }, 2, 2, w2Ms)
      ).toBe(2);
      // Falls back safely when grid is null
      expect(resolveBatchCycleOffsetFromGrid(null, 1, 0, w2Ms)).toBe(0);
      expect(resolveBatchCycleOffsetFromGrid(null, 1, 0, w4Ms)).toBe(1);
    });

    it('isCycleBlockedForNewBatch blocks past cycles and Week 4 current cycle unless in renewal mode', () => {
      const w2Ms = Date.parse('2027-01-05T02:00:00Z');
      const w4Ms = Date.parse('2027-01-19T02:00:00Z');

      expect(isCycleBlockedForNewBatch(-1, false, w2Ms)).toBe(true);
      expect(isCycleBlockedForNewBatch(0, false, w2Ms)).toBe(false);
      expect(isCycleBlockedForNewBatch(0, false, w4Ms)).toBe(true);
      expect(isCycleBlockedForNewBatch(1, false, w4Ms)).toBe(false);
      // Renewal mode exempts current-cycle Week 4 block
      expect(isCycleBlockedForNewBatch(0, true, w4Ms)).toBe(false);
      expect(isCycleBlockedForNewBatch(-1, true, w4Ms)).toBe(false);
    });

    it('resolveTemplateWeekIndex falls back 4 -> 3 -> 2 -> 1 on resignation / mid-cycle price change, and keeps 4 when full next cycle is >= effectiveDate', () => {
      const nowMs = utc8MidnightMs('2026-12-07');
      const baseGrids = {
        1: makeMockWeekGrid({ weekStartDate: '2026-12-07', weekInCycle: 1 }),
        2: makeMockWeekGrid({ weekStartDate: '2026-12-14', weekInCycle: 2 }),
        3: makeMockWeekGrid({ weekStartDate: '2026-12-21', weekInCycle: 3 }),
        4: makeMockWeekGrid({ weekStartDate: '2026-12-28', weekInCycle: 4 }),
      };

      expect(resolveTemplateWeekIndex({ cycleGridsByWeek: baseGrids, serverNowMs: nowMs })).toBe(4);

      // Resignation hits Week 4 entirely => falls back to Week 3
      const resignW4 = {
        1: makeMockWeekGrid({ weekStartDate: '2026-12-07', resignationDate: '2026-12-28' }),
        2: makeMockWeekGrid({ weekStartDate: '2026-12-14', resignationDate: '2026-12-28' }),
        3: makeMockWeekGrid({ weekStartDate: '2026-12-21', resignationDate: '2026-12-28' }),
        4: makeMockWeekGrid({ weekStartDate: '2026-12-28', resignationDate: '2026-12-28' }),
      };
      expect(resolveTemplateWeekIndex({ cycleGridsByWeek: resignW4, serverNowMs: nowMs })).toBe(3);

      // Mid-cycle pendingPriceSchedule splitting Weeks 1-2 (< 12-21) and Weeks 3-4 (>= 12-21) => falls back to Week 2
      const midPriceSplit = {
        1: makeMockWeekGrid({
          weekStartDate: '2026-12-07',
          pendingPriceSchedule: { effectiveDate: '2026-12-21', toPriceTierId: 't18', toPricePoints: 18 },
        }),
        2: makeMockWeekGrid({
          weekStartDate: '2026-12-14',
          pendingPriceSchedule: { effectiveDate: '2026-12-21', toPriceTierId: 't18', toPricePoints: 18 },
        }),
        3: makeMockWeekGrid({
          weekStartDate: '2026-12-21',
          pendingPriceSchedule: { effectiveDate: '2026-12-21', toPriceTierId: 't18', toPricePoints: 18 },
        }),
        4: makeMockWeekGrid({
          weekStartDate: '2026-12-28',
          pendingPriceSchedule: { effectiveDate: '2026-12-21', toPriceTierId: 't18', toPricePoints: 18 },
        }),
      };
      expect(resolveTemplateWeekIndex({ cycleGridsByWeek: midPriceSplit, serverNowMs: nowMs })).toBe(2);

      // Full next cycle where ALL 4 weeks are >= pendingPriceSchedule.effectiveDate => MUST return 4 (NOT null!)
      const nextCycleAfterPrice = {
        1: makeMockWeekGrid({
          weekStartDate: '2027-01-25',
          pendingPriceSchedule: { effectiveDate: '2027-01-25', toPriceTierId: 't18', toPricePoints: 18 },
        }),
        2: makeMockWeekGrid({
          weekStartDate: '2027-02-01',
          pendingPriceSchedule: { effectiveDate: '2027-01-25', toPriceTierId: 't18', toPricePoints: 18 },
        }),
        3: makeMockWeekGrid({
          weekStartDate: '2027-02-08',
          pendingPriceSchedule: { effectiveDate: '2027-01-25', toPriceTierId: 't18', toPricePoints: 18 },
        }),
        4: makeMockWeekGrid({
          weekStartDate: '2027-02-15',
          pendingPriceSchedule: { effectiveDate: '2027-01-25', toPriceTierId: 't18', toPricePoints: 18 },
        }),
      };
      expect(
        resolveTemplateWeekIndex({ cycleGridsByWeek: nextCycleAfterPrice, serverNowMs: nowMs })
      ).toBe(4);

      // Mid-week effectiveDate inside Week 3 (Wed 2026-12-23) with Weeks 1-2 < effDate:
      // Mon/Tue of Week 3 are still eligible (< effDate), so Week 3 is returned (not skipped)
      const midWeekPriceSplit = {
        1: makeMockWeekGrid({
          weekStartDate: '2026-12-07',
          pendingPriceSchedule: { effectiveDate: '2026-12-23', toPriceTierId: 't18', toPricePoints: 18 },
        }),
        2: makeMockWeekGrid({
          weekStartDate: '2026-12-14',
          pendingPriceSchedule: { effectiveDate: '2026-12-23', toPriceTierId: 't18', toPricePoints: 18 },
        }),
        3: makeMockWeekGrid({
          weekStartDate: '2026-12-21',
          pendingPriceSchedule: { effectiveDate: '2026-12-23', toPriceTierId: 't18', toPricePoints: 18 },
        }),
        4: makeMockWeekGrid({
          weekStartDate: '2026-12-28',
          pendingPriceSchedule: { effectiveDate: '2026-12-23', toPriceTierId: 't18', toPricePoints: 18 },
        }),
      };
      expect(
        resolveTemplateWeekIndex({ cycleGridsByWeek: midWeekPriceSplit, serverNowMs: nowMs })
      ).toBe(3);

      // Finding #1: uniform post-price-change cycle allows booking inside computeFourWeekPlans
      const postPriceCycle = {
        1: makeMockWeekGrid({
          weekStartDate: '2027-01-25',
          openSlotsByWeekday: { 2: ['19:00'] },
          pendingPriceSchedule: { effectiveDate: '2027-01-25', toPriceTierId: 't18', toPricePoints: 18 },
        }),
        2: makeMockWeekGrid({
          weekStartDate: '2027-02-01',
          openSlotsByWeekday: { 2: ['19:00'] },
          pendingPriceSchedule: { effectiveDate: '2027-01-25', toPriceTierId: 't18', toPricePoints: 18 },
        }),
        3: makeMockWeekGrid({
          weekStartDate: '2027-02-08',
          openSlotsByWeekday: { 2: ['19:00'] },
          pendingPriceSchedule: { effectiveDate: '2027-01-25', toPriceTierId: 't18', toPricePoints: 18 },
        }),
        4: makeMockWeekGrid({
          weekStartDate: '2027-02-15',
          openSlotsByWeekday: { 2: ['19:00'] },
          pendingPriceSchedule: { effectiveDate: '2027-01-25', toPriceTierId: 't18', toPricePoints: 18 },
        }),
      };
      const postPricePlan = computeFourWeekPlans({
        templateSlots: [{ weekday: 2, slotStartAt: '19:00' }],
        cycleGridsByWeek: postPriceCycle,
        weekAdjusted: { 1: false, 2: false, 3: false, 4: false },
        weekManualSlots: { 1: [], 2: [], 3: [], 4: [] },
        isClass: false,
        isBatchMode: true,
        serverNowMs: utc8MidnightMs('2027-01-19'),
        preScheduleContext: {
          enabled: true,
          availableSameTierCredits: 0,
          useExistingCreditsFirst: true,
        },
      });
      expect(postPricePlan.templateWeekIndex).toBe(4);
      expect(postPricePlan.totalSelectedCount).toBe(4);
      expect(postPricePlan.plansByWeek[4].conflicts).toEqual([]);
      expect(postPricePlan.plansByWeek[1].conflicts).toEqual([]);

      // Mid-cycle split MUST remain blocked on dates >= effectiveDate
      const midPriceCycle = {
        1: makeMockWeekGrid({
          weekStartDate: '2026-12-07',
          openSlotsByWeekday: { 2: ['19:00'] },
          pendingPriceSchedule: { effectiveDate: '2026-12-15', toPriceTierId: 't18', toPricePoints: 18 },
        }),
        2: makeMockWeekGrid({
          weekStartDate: '2026-12-14',
          openSlotsByWeekday: { 2: ['19:00'] },
          pendingPriceSchedule: { effectiveDate: '2026-12-15', toPriceTierId: 't18', toPricePoints: 18 },
        }),
      };
      const midPricePlan = computeFourWeekPlans({
        templateSlots: [{ weekday: 2, slotStartAt: '19:00' }],
        cycleGridsByWeek: midPriceCycle,
        weekAdjusted: { 1: false, 2: false, 3: false, 4: false },
        weekManualSlots: { 1: [], 2: [], 3: [], 4: [] },
        isClass: false,
        isBatchMode: true,
        serverNowMs: utc8MidnightMs('2026-12-07'),
        preScheduleContext: {
          enabled: true,
          availableSameTierCredits: 0,
          useExistingCreditsFirst: true,
        },
      });
      expect(midPricePlan.plansByWeek[1].slots).toEqual([{ lessonDate: '2026-12-08', slotStartAt: '19:00' }]);
      expect(midPricePlan.plansByWeek[2].conflicts).toHaveLength(1);
    });

    it('resolveCycleOffsetForDate maps a renewal cycle start to the relative 28-day cycle', () => {
      // Today 2026-12-30 (cycle 0): same-cycle Mondays stay in offset 0.
      const nowMs = Date.parse('2026-12-30T02:00:00Z');
      expect(resolveCycleOffsetForDate('2026-12-28', nowMs)).toBe(0);
      expect(resolveCycleOffsetForDate('2027-01-18', nowMs)).toBe(0);
      // Crossing the cycle boundary into 2027-01-25 is offset 1.
      expect(resolveCycleOffsetForDate('2027-01-25', nowMs)).toBe(1);
      expect(resolveCycleOffsetForDate('2027-02-22', nowMs)).toBe(2);
      // From late in week 4, the boundary math still lands on offset 1.
      expect(
        resolveCycleOffsetForDate('2027-01-25', Date.parse('2027-01-20T02:00:00Z'))
      ).toBe(1);
    });

    it('resolveCycleWeekForDate resolves cycleOffset and weekIndex 1..4 with safe fallback', () => {
      // Today = 2027-01-11 (UTC+8), which is cycle 0, week 3 (cycle 0: 2026-12-28 ~ 2027-01-24)
      const nowMs = Date.parse('2027-01-11T02:00:00Z');
      expect(resolveCycleWeekForDate('2026-12-28', nowMs)).toEqual({ cycleOffset: 0, weekIndex: 1 });
      expect(resolveCycleWeekForDate('2027-01-04', nowMs)).toEqual({ cycleOffset: 0, weekIndex: 2 });
      expect(resolveCycleWeekForDate('2027-01-11', nowMs)).toEqual({ cycleOffset: 0, weekIndex: 3 });
      expect(resolveCycleWeekForDate('2027-01-24', nowMs)).toEqual({ cycleOffset: 0, weekIndex: 4 });

      // Cross-cycle past and future dates
      expect(resolveCycleWeekForDate('2026-12-27', nowMs)).toEqual({ cycleOffset: -1, weekIndex: 4 });
      expect(resolveCycleWeekForDate('2027-01-25', nowMs)).toEqual({ cycleOffset: 1, weekIndex: 1 });
      expect(resolveCycleWeekForDate('2027-02-22', nowMs)).toEqual({ cycleOffset: 2, weekIndex: 1 });

      // Invalid / empty / out-of-range dates fall back to today (UTC+8)
      const todayExpected = { cycleOffset: 0, weekIndex: 3 };
      expect(resolveCycleWeekForDate(undefined, nowMs)).toEqual(todayExpected);
      expect(resolveCycleWeekForDate('', nowMs)).toEqual(todayExpected);
      expect(resolveCycleWeekForDate('not-a-date', nowMs)).toEqual(todayExpected);
      expect(resolveCycleWeekForDate('2026-02-31', nowMs)).toEqual(todayExpected);
      expect(resolveCycleWeekForDate('2026-13-01', nowMs)).toEqual(todayExpected);
    });

    it('CalendarView wires initCalendarView and route watcher to resolveCycleWeekForDate and route.query.week', () => {
      const calendarViewSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/calendar/CalendarView.vue'),
        'utf-8'
      );
      expect(calendarViewSource).toContain('resolveCycleWeekForDate');
      expect(calendarViewSource).toContain(
        "const qWeek = typeof route.query.week === 'string' ? route.query.week : '';"
      );
      expect(calendarViewSource).toContain(
        "const qLessonDate = typeof route.query.lessonDate === 'string' ? route.query.lessonDate : '';"
      );
      expect(calendarViewSource).toContain(
        'const targetCycleWeek = resolveCycleWeekForDate(resolvedWeekAnchor || undefined);'
      );
      expect(calendarViewSource).toContain('route.query.week,');
      expect(calendarViewSource).toContain('cycleOffset: targetCycleWeek.cycleOffset,');
      expect(calendarViewSource).toContain('weekIndex: targetCycleWeek.weekIndex,');
      expect(calendarViewSource).toContain('applyRouteGridMoveQuery();');
    });

    it('strictly enforces tomorrow..+7d UTC+8 window for temp bookings', () => {
      // 2026-12-06T16:30:00Z => 2026-12-07 00:30 UTC+8 (today = 2026-12-07)
      const ms = Date.parse('2026-12-06T16:30:00Z');
      expect(isWithinTempWindowUtc8('2026-12-06', ms)).toBe(false);
      expect(isWithinTempWindowUtc8('2026-12-07', ms)).toBe(false);
      expect(isWithinTempWindowUtc8('2026-12-08', ms)).toBe(true);
      expect(isWithinTempWindowUtc8('2026-12-14', ms)).toBe(true);
      expect(isWithinTempWindowUtc8('2026-12-15', ms)).toBe(false);
    });

    it('allows 0..+14d UTC+8 window for staff temp bookings while blocking past and +15d', () => {
      // 2026-12-06T16:30:00Z => 2026-12-07 00:30 UTC+8 (today = 2026-12-07)
      const ms = Date.parse('2026-12-06T16:30:00Z');
      expect(isWithinTempWindowUtc8('2026-12-06', ms, true)).toBe(false);
      expect(isWithinTempWindowUtc8('2026-12-07', ms, true)).toBe(true);
      expect(isWithinTempWindowUtc8('2026-12-21', ms, true)).toBe(true);
      expect(isWithinTempWindowUtc8('2026-12-22', ms, true)).toBe(false);

      const grid = makeMockWeekGrid({
        weekStartDate: '2026-12-07',
        openSlotsByWeekday: { 1: ['10:00'] },
      });
      expect(checkCellBookable(grid, '2026-12-07', '10:00', false, true, utc8MidnightMs('2026-12-07'), 'zh', undefined, false).ok).toBe(false);
      expect(checkCellBookable(grid, '2026-12-07', '10:00', false, true, utc8MidnightMs('2026-12-07'), 'zh', undefined, true).ok).toBe(true);

      const expiredGrid = makeMockWeekGrid({
        weekStartDate: '2026-12-07',
        openSlotsByWeekday: { 1: ['10:00'] },
      });
      expiredGrid.days[0].cells['10:00'].color = 'GRAY_EXPIRED';
      expect(checkCellBookable(expiredGrid, '2026-12-07', '10:00', false, true, utc8MidnightMs('2026-12-07'), 'zh', undefined, true).ok).toBe(false);

      const farGrid = makeMockWeekGrid({
        weekStartDate: '2026-12-21',
        openSlotsByWeekday: { 1: ['10:00'], 2: ['10:00'] },
      });
      expect(checkCellBookable(farGrid, '2026-12-21', '10:00', false, true, utc8MidnightMs('2026-12-07'), 'zh', undefined, true).ok).toBe(true);
      expect(checkCellBookable(farGrid, '2026-12-22', '10:00', false, true, utc8MidnightMs('2026-12-07'), 'zh', undefined, true).ok).toBe(false);

      const mixedGrid = makeMockWeekGrid({
        weekStartDate: '2026-12-07',
        openSlotsByWeekday: { 1: ['10:00'], 2: ['18:00'] },
      });
      const hiddenForParent = computeStep2VisibleRows({
        grid: mixedGrid,
        isBatchMode: false,
        onlyAvailable: true,
        isClass: false,
        isTempMode: true,
        serverNowMs: utc8MidnightMs('2026-12-07'),
        allowStaffTempWindow: false,
      });
      expect(hiddenForParent.visibleSlots.includes('10:00')).toBe(false);
      expect(hiddenForParent.visibleSlots.includes('18:00')).toBe(true);

      const visibleForStaff = computeStep2VisibleRows({
        grid: mixedGrid,
        isBatchMode: false,
        onlyAvailable: true,
        isClass: false,
        isTempMode: true,
        serverNowMs: utc8MidnightMs('2026-12-07'),
        allowStaffTempWindow: true,
      });
      expect(visibleForStaff.visibleSlots.includes('10:00')).toBe(true);
      expect(visibleForStaff.visibleSlots.includes('18:00')).toBe(true);
    });
  });

  describe('evaluateTempDurationOptions', () => {
    it('evaluates 1~4 consecutive slots, truncating on busy cells, credit limit, and 23:30 end', () => {
      const grid = makeMockWeekGrid({
        weekStartDate: '2026-12-07',
        openSlotsByWeekday: {
          2: ['18:00', '18:30', '19:00', '23:00', '23:30'],
        },
      });

      // 18:00 has 3 consecutive green slots (18:00, 18:30, 19:00) and 2 credits
      const optsLimitedByCredits = evaluateTempDurationOptions({
        grid,
        lessonDate: '2026-12-08',
        slotStartAt: '18:00',
        availableCredits: 2,
        studentPreferredSlots: [{ weekday: 2, startTime: '18:00', endTime: '19:00' }],
      });

      expect(optsLimitedByCredits[0]).toMatchObject({
        count: 1,
        slotRangeText: '18:00~18:30',
        available: true,
        hitsPreference: true,
      });
      expect(optsLimitedByCredits[1]).toMatchObject({
        count: 2,
        slotRangeText: '18:00~19:00',
        available: true,
      });
      expect(optsLimitedByCredits[2]).toMatchObject({
        count: 3,
        slotRangeText: '18:00~19:30',
        available: false,
        disabledReason: '待排课次不足',
      });
      expect(optsLimitedByCredits[3]).toMatchObject({
        count: 4,
        slotRangeText: '18:00~20:00',
        available: false,
        disabledReason: '后续时段已被占用',
      });

      // 23:00 allows up to 2 lessons (23:00~24:00), 3 & 4 exceed 23:30
      const optsLate = evaluateTempDurationOptions({
        grid,
        lessonDate: '2026-12-08',
        slotStartAt: '23:00',
        availableCredits: 5,
      });
      expect(optsLate[0].available).toBe(true);
      expect(optsLate[1]).toMatchObject({ available: true, slotRangeText: '23:00~24:00' });
      expect(optsLate[2].available).toBe(false);
    });
  });

  describe('server-clock bookability for same-day unexpired slots', () => {
    it('allows today unexpired GREEN_OPEN for fixed 1v1 and rejects once started or on past dates', () => {
      const grid = makeMockWeekGrid({
        weekStartDate: '2026-12-07',
        openSlotsByWeekday: { 1: ['10:00'] },
      });
      const startMs = Date.parse('2026-12-07T10:00:00+08:00');

      // Today, 1ms before slot start: bookable.
      expect(
        checkCellBookable(grid, '2026-12-07', '10:00', false, false, startMs - 1)
      ).toEqual({ ok: true });
      // Boundary and after: expired even though the DTO still reports GREEN_OPEN.
      expect(
        checkCellBookable(grid, '2026-12-07', '10:00', false, false, startMs)
      ).toEqual({ ok: false, reason: '已过期时段' });
      expect(
        checkCellBookable(grid, '2026-12-07', '10:00', false, false, startMs + 60_000)
      ).toEqual({ ok: false, reason: '已过期时段' });
      expect(
        checkCellBookable(grid, '2026-12-07', '10:00', false, false, startMs, 'en')
      ).toEqual({ ok: false, reason: 'This slot has passed' });

      // Past date is rejected by the date window before slot checks.
      expect(
        checkCellBookable(grid, '2026-12-07', '10:00', false, false, utc8MidnightMs('2026-12-08'))
      ).toEqual({ ok: false, reason: '过去日期不可排课' });
      expect(
        checkCellBookable(
          grid,
          '2026-12-07',
          '10:00',
          false,
          false,
          utc8MidnightMs('2026-12-08'),
          'en'
        )
      ).toEqual({ ok: false, reason: 'Past dates cannot be scheduled' });
    });

    it('requires both class double slots to be unstarted at the exact start boundary', () => {
      const grid = makeMockWeekGrid({
        weekStartDate: '2026-12-07',
        openSlotsByWeekday: { 1: ['10:00', '10:30'] },
      });
      const startMs = Date.parse('2026-12-07T10:00:00+08:00');
      const nextStartMs = Date.parse('2026-12-07T10:30:00+08:00');

      expect(
        checkCellBookable(grid, '2026-12-07', '10:00', true, false, startMs - 1)
      ).toEqual({ ok: true });
      expect(
        checkCellBookable(grid, '2026-12-07', '10:00', true, false, startMs)
      ).toEqual({ ok: false, reason: '已过期时段' });
      expect(
        checkCellBookable(grid, '2026-12-07', '10:00', true, false, startMs + 1)
      ).toEqual({ ok: false, reason: '已过期时段' });
      expect(
        checkCellBookable(grid, '2026-12-07', '10:00', true, false, nextStartMs)
      ).toEqual({ ok: false, reason: '已过期时段' });
    });

    it('requires both own group renewal HOLD cells to be unstarted for class reschedules', () => {
      const grid = makeMockWeekGrid({
        weekStartDate: '2026-12-07',
        holdSlotsByWeekday: {
          1: [
            { slot: '19:00', isGroupHold: true, orderId: 'ord_own' },
            { slot: '19:30', isGroupHold: true, orderId: 'ord_own' },
          ],
        },
      });
      const startMs = Date.parse('2026-12-07T19:00:00+08:00');
      const nextStartMs = Date.parse('2026-12-07T19:30:00+08:00');

      expect(
        checkCellBookable(grid, '2026-12-07', '19:00', true, false, startMs - 1, 'zh', 'ord_own')
      ).toEqual({ ok: true });
      expect(
        checkCellBookable(grid, '2026-12-07', '19:00', true, false, startMs, 'zh', 'ord_own')
      ).toEqual({ ok: false, reason: '已过期时段' });
      expect(
        checkCellBookable(grid, '2026-12-07', '19:00', true, false, nextStartMs, 'zh', 'ord_own')
      ).toEqual({ ok: false, reason: '已过期时段' });
    });

    it('rejects an expired RENEWAL_HOLD slot on the same day', () => {
      const grid = makeMockWeekGrid({
        weekStartDate: '2026-12-07',
        holdSlotsByWeekday: {
          1: [{ slot: '19:00', isGroupHold: false, orderId: 'ord_own' }],
        },
      });
      const startMs = Date.parse('2026-12-07T19:00:00+08:00');

      expect(
        checkCellBookable(grid, '2026-12-07', '19:00', false, false, startMs - 1, 'zh', 'ord_own')
      ).toEqual({ ok: true });
      expect(
        checkCellBookable(grid, '2026-12-07', '19:00', false, false, startMs, 'zh', 'ord_own')
      ).toEqual({ ok: false, reason: '已过期时段' });
      // Expired holds are never replaceable, even without a renewal order id.
      expect(
        checkCellBookable(grid, '2026-12-07', '19:00', false, false, startMs)
      ).toEqual({ ok: false, reason: '已过期时段' });
    });

    it('enforces the per-slot expiry gate for staff temp today while parent temp today stays blocked', () => {
      const grid = makeMockWeekGrid({
        weekStartDate: '2026-12-07',
        openSlotsByWeekday: { 1: ['10:00'] },
      });
      const startMs = Date.parse('2026-12-07T10:00:00+08:00');

      expect(
        checkCellBookable(
          grid,
          '2026-12-07',
          '10:00',
          false,
          true,
          startMs - 1,
          'zh',
          undefined,
          true
        )
      ).toEqual({ ok: true });
      expect(
        checkCellBookable(
          grid,
          '2026-12-07',
          '10:00',
          false,
          true,
          startMs,
          'zh',
          undefined,
          true
        )
      ).toEqual({ ok: false, reason: '已过期时段' });
      expect(
        checkCellBookable(
          grid,
          '2026-12-07',
          '10:00',
          false,
          true,
          startMs - 1,
          'zh',
          undefined,
          false
        ).ok
      ).toBe(false);
    });
  });

  describe('computeFourWeekPlans & calendarStore batch draft lifecycle', () => {
    it('propagates Week 4 template backward to Weeks 3-1, marks conflicts as CONFLICT_PENDING, skips expired silently as EXPIRED, and preserves ADJUSTED weeks', () => {
      const g1 = makeMockWeekGrid({
        weekStartDate: '2026-12-07',
        weekInCycle: 1,
        openSlotsByWeekday: { 2: ['19:00'], 4: ['19:00', '20:00'] },
      });
      const g2 = makeMockWeekGrid({
        weekStartDate: '2026-12-14',
        weekInCycle: 2,
        openSlotsByWeekday: { 2: ['19:00'], 4: ['19:00', '20:00'] },
      });
      const g3 = makeMockWeekGrid({
        weekStartDate: '2026-12-21',
        weekInCycle: 3,
        // Tuesday 19:00 is GRAY_OFF (conflict!), Thursday 19:00 is GREEN_OPEN
        openSlotsByWeekday: { 4: ['19:00', '20:00'] },
      });
      const g4 = makeMockWeekGrid({
        weekStartDate: '2026-12-28',
        weekInCycle: 4,
        openSlotsByWeekday: { 2: ['19:00'], 4: ['19:00', '20:00'] },
      });

      const result = computeFourWeekPlans({
        templateSlots: [{ weekday: 2, slotStartAt: '19:00' }],
        cycleGridsByWeek: { 1: g1, 2: g2, 3: g3, 4: g4 },
        weekAdjusted: { 1: false, 2: true, 3: false, 4: false },
        weekManualSlots: {
          1: [],
          2: [{ lessonDate: '2026-12-17', slotStartAt: '20:00' }],
          3: [],
          4: [],
        },
        isClass: false,
        isBatchMode: true,
        serverNowMs: utc8MidnightMs('2026-12-14'),
      });

      // Week 1 is completely past => silently skipped as EXPIRED (no conflicts!)
      expect(result.templateWeekIndex).toBe(4);
      expect(result.plansByWeek[1].status).toBe('EXPIRED');
      expect(result.plansByWeek[1].slots).toEqual([]);
      expect(result.plansByWeek[1].conflicts).toEqual([]);
      expect(result.plansByWeek[1].expiredSkippedCount).toBe(1);
      expect(result.plansByWeek[2].status).toBe('ADJUSTED');
      expect(result.plansByWeek[2].slots).toEqual([{ lessonDate: '2026-12-17', slotStartAt: '20:00' }]);
      expect(result.plansByWeek[3].status).toBe('CONFLICT_PENDING');
      expect(result.plansByWeek[3].slots).toEqual([]);
      expect(result.plansByWeek[3].conflicts).toHaveLength(1);
      expect(result.plansByWeek[3].conflicts[0]).toMatchObject({
        lessonDate: '2026-12-22',
        weekday: 2,
        slotStartAt: '19:00',
      });
      expect(result.plansByWeek[4].status).toBe('TEMPLATE');
      expect(result.plansByWeek[4].slots).toEqual([{ lessonDate: '2026-12-29', slotStartAt: '19:00' }]);
      expect(result.totalSelectedCount).toBe(2);
      expect(result.potentialCount).toBe(4);
      expect(result.remainingCount).toBe(2);
      expect(result.totalExpiredSkippedCount).toBe(1);
    });

    it('auto-skips <24h earlier-week slots during 1v1 pre-schedule backward propagation based on K and reuse toggle', () => {
      const g1 = makeMockWeekGrid({
        weekStartDate: '2026-12-07',
        weekInCycle: 1,
        openSlotsByWeekday: { 2: ['19:00'] },
      });
      const g2 = makeMockWeekGrid({
        weekStartDate: '2026-12-14',
        weekInCycle: 2,
        openSlotsByWeekday: { 2: ['19:00'] },
      });
      const g3 = makeMockWeekGrid({
        weekStartDate: '2026-12-21',
        weekInCycle: 3,
        openSlotsByWeekday: { 2: ['19:00'] },
      });
      const g4 = makeMockWeekGrid({
        weekStartDate: '2026-12-28',
        weekInCycle: 4,
        openSlotsByWeekday: { 2: ['19:00'] },
      });

      // Now is 2026-12-08 01:00 UTC+8 => Week 1 Tuesday 19:00 is 18h ahead (<24h!)
      const nowMs = Date.parse('2026-12-08T01:00:00+08:00');

      const k0 = computeFourWeekPlans({
        templateSlots: [{ weekday: 2, slotStartAt: '19:00' }],
        cycleGridsByWeek: { 1: g1, 2: g2, 3: g3, 4: g4 },
        weekAdjusted: { 1: false, 2: false, 3: false, 4: false },
        weekManualSlots: { 1: [], 2: [], 3: [], 4: [] },
        isClass: false,
        isBatchMode: true,
        serverNowMs: nowMs,
        preScheduleContext: {
          enabled: true,
          availableSameTierCredits: 0,
          useExistingCreditsFirst: true,
        },
      });
      expect(k0.plansByWeek[1].slots).toEqual([]);
      expect(k0.plansByWeek[1].preScheduleTooCloseSkippedCount).toBe(1);
      expect(k0.totalPreScheduleTooCloseSkippedCount).toBe(1);
      expect(k0.totalSelectedCount).toBe(3);

      // K=1 with reuse ON covers the earliest slot (Week 1 Tuesday 19:00) so it is kept
      const k1Reuse = computeFourWeekPlans({
        templateSlots: [{ weekday: 2, slotStartAt: '19:00' }],
        cycleGridsByWeek: { 1: g1, 2: g2, 3: g3, 4: g4 },
        weekAdjusted: { 1: false, 2: false, 3: false, 4: false },
        weekManualSlots: { 1: [], 2: [], 3: [], 4: [] },
        isClass: false,
        isBatchMode: true,
        serverNowMs: nowMs,
        preScheduleContext: {
          enabled: true,
          availableSameTierCredits: 1,
          useExistingCreditsFirst: true,
        },
      });
      expect(k1Reuse.plansByWeek[1].slots).toEqual([{ lessonDate: '2026-12-08', slotStartAt: '19:00' }]);
      expect(k1Reuse.totalPreScheduleTooCloseSkippedCount).toBe(0);

      // K=1 with reuse OFF skips the <24h slot
      const k1NoReuse = computeFourWeekPlans({
        templateSlots: [{ weekday: 2, slotStartAt: '19:00' }],
        cycleGridsByWeek: { 1: g1, 2: g2, 3: g3, 4: g4 },
        weekAdjusted: { 1: false, 2: false, 3: false, 4: false },
        weekManualSlots: { 1: [], 2: [], 3: [], 4: [] },
        isClass: false,
        isBatchMode: true,
        serverNowMs: nowMs,
        preScheduleContext: {
          enabled: true,
          availableSameTierCredits: 1,
          useExistingCreditsFirst: false,
        },
      });
      expect(k1NoReuse.plansByWeek[1].slots).toEqual([]);
      expect(k1NoReuse.totalPreScheduleTooCloseSkippedCount).toBe(1);

      // Finding #2: adjusted earlier-week slot consumes chronological share of K=1
      // without being auto-skipped, so the auto-propagated Week 1 Tuesday 19:00 (<24h)
      // is NOT covered by K=1 and gets auto-skipped.
      const k1WithEarlierAdjusted = computeFourWeekPlans({
        templateSlots: [{ weekday: 2, slotStartAt: '19:00' }],
        cycleGridsByWeek: { 1: g1, 2: g2, 3: g3, 4: g4 },
        weekAdjusted: { 1: true, 2: false, 3: false, 4: false },
        weekManualSlots: {
          1: [{ lessonDate: '2026-12-08', slotStartAt: '18:00' }],
          2: [],
          3: [],
          4: [],
        },
        isClass: false,
        isBatchMode: true,
        serverNowMs: nowMs,
        preScheduleContext: {
          enabled: true,
          availableSameTierCredits: 1,
          useExistingCreditsFirst: true,
        },
      });
      expect(k1WithEarlierAdjusted.plansByWeek[1].slots).toEqual([
        { lessonDate: '2026-12-08', slotStartAt: '18:00' },
      ]);
      // Test with Week 1 adjusted earlier (2026-12-08 18:00) and Week 2 auto-propagated (<24h relative to custom nowMs)
      const nowBeforeW2Ms = Date.parse('2026-12-15T01:00:00+08:00');
      const g2Near = makeMockWeekGrid({
        weekStartDate: '2026-12-14',
        weekInCycle: 2,
        openSlotsByWeekday: { 2: ['19:00'] },
      });
      const k1ConsumedByAdjusted = computeFourWeekPlans({
        templateSlots: [{ weekday: 2, slotStartAt: '19:00' }],
        cycleGridsByWeek: { 1: g1, 2: g2Near, 3: g3, 4: g4 },
        weekAdjusted: { 1: true, 2: false, 3: false, 4: false },
        weekManualSlots: {
          1: [{ lessonDate: '2026-12-15', slotStartAt: '18:00' }],
          2: [],
          3: [],
          4: [],
        },
        isClass: false,
        isBatchMode: true,
        serverNowMs: nowBeforeW2Ms,
        preScheduleContext: {
          enabled: true,
          availableSameTierCredits: 1,
          useExistingCreditsFirst: true,
        },
      });
      // Manual 12-15 18:00 consumes K=1 and is preserved; auto-propagated 12-15 19:00 is <24h and skipped
      expect(k1ConsumedByAdjusted.plansByWeek[1].slots).toEqual([
        { lessonDate: '2026-12-15', slotStartAt: '18:00' },
      ]);
      expect(k1ConsumedByAdjusted.plansByWeek[2].slots).toEqual([]);
      expect(k1ConsumedByAdjusted.plansByWeek[2].preScheduleTooCloseSkippedCount).toBe(1);
      expect(k1ConsumedByAdjusted.totalPreScheduleTooCloseSkippedCount).toBe(1);
    });

    it('synchronizes store draftSlotsByWeek from Week 4 template, preserves ADJUSTED week on template change, and restores via restoreWeekToTemplate', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-12-07T01:00:00Z'));
      try {
      const g1 = makeMockWeekGrid({
        weekStartDate: '2026-12-07',
        weekInCycle: 1,
        openSlotsByWeekday: { 2: ['19:00'], 4: ['19:00', '20:00'] },
      });
      const g2 = makeMockWeekGrid({
        weekStartDate: '2026-12-14',
        weekInCycle: 2,
        openSlotsByWeekday: { 2: ['19:00'], 4: ['19:00', '20:00'] },
      });
      const g3 = makeMockWeekGrid({
        weekStartDate: '2026-12-21',
        weekInCycle: 3,
        openSlotsByWeekday: { 4: ['19:00', '20:00'] },
      });
      const g4 = makeMockWeekGrid({
        weekStartDate: '2026-12-28',
        weekInCycle: 4,
        openSlotsByWeekday: { 2: ['19:00'], 4: ['19:00', '20:00'] },
      });

      const getTeacherMock = calendarApi.getTeacherWeekGrid as jest.MockedFunction<
        typeof calendarApi.getTeacherWeekGrid
      >;
      getTeacherMock
        .mockResolvedValueOnce(g1)
        .mockResolvedValueOnce(g2)
        .mockResolvedValueOnce(g3)
        .mockResolvedValueOnce(g4);

      const store = useCalendarStore();
      store.startDraft({ mode: 'FIXED_4W', studentProfileId: 'stu_001', fromAvailability: true });
      store.weekIndex = 2;
      await store.fetchAllCycleWeeks('tch_001', 0);

      expect(getTeacherMock).toHaveBeenCalledTimes(4);
      expect(store.draftFromAvailability).toBe(true);
      expect(store.templateWeekIndex).toBe(4);
      // snapToTemplateWeek defaults to false so user weekIndex is preserved
      expect(store.weekIndex).toBe(2);

      // Select Tuesday 19:00 in Week 4 template -> Week 3 has conflict
      store.toggleTemplateSlot(2, '19:00');
      expect(store.weekStates[4]).toBe('TEMPLATE');
      expect(store.weekStates[2]).toBe('FOLLOW_TEMPLATE');
      expect(store.weekStates[3]).toBe('CONFLICT_PENDING');
      expect(store.weekStates[1]).toBe('FOLLOW_TEMPLATE');
      expect(store.draftSlotsByWeek[2]).toEqual([{ lessonDate: '2026-12-15', slotStartAt: '19:00' }]);

      // Manually adjust Week 2 to add Thursday 20:00
      store.toggleWeekManualSlot(2, '2026-12-17', 4, '20:00', store.draftSlotsByWeek[2]);
      expect(store.weekAdjusted[2]).toBe(true);
      expect(store.weekStates[2]).toBe('ADJUSTED');
      expect(store.draftSlotsByWeek[2]).toHaveLength(2);

      // Edit Week 4 template (add Thursday 19:00): Week 2 ADJUSTED must stay untouched!
      store.toggleTemplateSlot(4, '19:00');
      expect(store.draftSlotsByWeek[2]).toHaveLength(2);
      expect(store.draftSlotsByWeek[4]).toHaveLength(2);

      // Restore Week 2 to follow Week 4 template
      store.restoreWeekToTemplate(2);
      expect(store.weekAdjusted[2]).toBe(false);
      expect(store.weekStates[2]).toBe('FOLLOW_TEMPLATE');
      expect(store.draftSlotsByWeek[2]).toEqual([
        { lessonDate: '2026-12-15', slotStartAt: '19:00' },
        { lessonDate: '2026-12-17', slotStartAt: '19:00' },
      ]);

      // resetBatchDraft clears previous cycle manual slots & snapToTemplateWeek moves to Week 4
      getTeacherMock
        .mockResolvedValueOnce(g1)
        .mockResolvedValueOnce(g2)
        .mockResolvedValueOnce(g3)
        .mockResolvedValueOnce(g4);
      store.toggleWeekManualSlot(1, '2026-12-08', 2, '19:00', []);
      expect(store.weekAdjusted[1]).toBe(true);
      await store.fetchAllCycleWeeks('tch_001', 1, {
        resetBatchDraft: true,
        snapToTemplateWeek: true,
      });
      expect(store.templateSlots).toEqual([]);
      expect(store.weekAdjusted).toEqual({ 1: false, 2: false, 3: false, 4: false });
      expect(store.weekIndex).toBe(4);
      } finally {
        jest.useRealTimers();
      }
    });

    it('allows replaceable non-group RENEWAL_HOLD in FIXED_4W and blocks pending price / resignation', () => {
      const grid = makeMockWeekGrid({
        weekStartDate: '2026-12-14',
        openSlotsByWeekday: { 1: ['10:00'] },
        holdSlotsByWeekday: {
          1: [{ slot: '19:00', isGroupHold: false }],
          2: [{ slot: '19:00', isGroupHold: true }],
        },
        resignationDate: '2026-12-18',
        pendingPriceSchedule: {
          effectiveDate: '2026-12-16',
          toPriceTierId: 'tier_18',
          toPricePoints: 18,
        },
      });

      // Replaceable 1v1 hold on 2026-12-14 (before pendingPriceSchedule 12-16)
      expect(checkCellBookable(grid, '2026-12-14', '19:00', false, false, utc8MidnightMs('2026-12-07')).ok).toBe(true);
      // Group hold cannot be replaced by 1v1
      expect(checkCellBookable(grid, '2026-12-15', '19:00', false, false, utc8MidnightMs('2026-12-07')).ok).toBe(false);
      // Cross pendingPriceSchedule on 2026-12-16 blocked
      expect(checkCellBookable(grid, '2026-12-16', '10:00', false, false, utc8MidnightMs('2026-12-07')).ok).toBe(false);
      // Resignation date 2026-12-18 blocked
      expect(checkCellBookable(grid, '2026-12-18', '10:00', false, false, utc8MidnightMs('2026-12-07')).ok).toBe(false);
    });

    it('permits only the renewal order own HOLDs and blocks other orders HOLDs', () => {
      const grid = makeMockWeekGrid({
        weekStartDate: '2026-12-07',
        holdSlotsByWeekday: {
          1: [{ slot: '19:00', isGroupHold: false, orderId: 'ord_own' }],
          2: [{ slot: '19:00', isGroupHold: false, orderId: 'ord_other' }],
          3: [
            { slot: '19:00', isGroupHold: true, orderId: 'ord_own' },
            { slot: '19:30', isGroupHold: true, orderId: 'ord_own' },
          ],
          4: [
            { slot: '19:00', isGroupHold: true, orderId: 'ord_other' },
            { slot: '19:30', isGroupHold: true, orderId: 'ord_other' },
          ],
        },
      });

      // Own 1v1 HOLD is editable.
      expect(
        checkCellBookable(grid, '2026-12-07', '19:00', false, false, utc8MidnightMs('2026-12-01'), 'zh', 'ord_own')
      ).toEqual({ ok: true });
      // Another order's 1v1 HOLD is blocked in renewal mode.
      expect(
        checkCellBookable(grid, '2026-12-08', '19:00', false, false, utc8MidnightMs('2026-12-01'), 'zh', 'ord_own')
      ).toEqual({ ok: false, reason: '该时段已被其他续费单预占' });
      // Own group double HOLD is editable, the other order's is not.
      expect(
        checkCellBookable(grid, '2026-12-09', '19:00', true, false, utc8MidnightMs('2026-12-01'), 'zh', 'ord_own')
      ).toEqual({ ok: true });
      expect(
        checkCellBookable(grid, '2026-12-10', '19:00', true, false, utc8MidnightMs('2026-12-01'), 'zh', 'ord_own')
      ).toEqual({ ok: false, reason: '该时段已被其他续费单预占' });

      // Without a renewal order id, legacy behavior still accepts 1v1 HOLDs.
      expect(
        checkCellBookable(grid, '2026-12-07', '19:00', false, false, utc8MidnightMs('2026-12-01')).ok
      ).toBe(true);
    });

    it('marks an adjusted-week manual slot as conflict when it becomes another order HOLD', () => {
      const g2 = makeMockWeekGrid({
        weekStartDate: '2026-12-14',
        holdSlotsByWeekday: {
          2: [{ slot: '19:00', orderId: 'ord_other' }],
        },
      });

      const result = computeFourWeekPlans({
        templateSlots: [],
        templateWeekIndex: 4,
        cycleGridsByWeek: { 2: g2 },
        weekAdjusted: { 1: false, 2: true, 3: false, 4: false },
        weekManualSlots: {
          1: [],
          2: [{ lessonDate: '2026-12-15', slotStartAt: '19:00' }],
          3: [],
          4: [],
        },
        isClass: false,
        isBatchMode: true,
        serverNowMs: utc8MidnightMs('2026-12-01'),
        renewalOrderId: 'ord_own',
      });

      expect(result.plansByWeek[2].status).toBe('CONFLICT_PENDING');
      expect(result.plansByWeek[2].slots).toEqual([]);
      expect(result.plansByWeek[2].conflicts).toEqual([
        {
          lessonDate: '2026-12-15',
          weekday: 2,
          slotStartAt: '19:00',
          reason: '该时段已被其他续费单预占',
        },
      ]);
    });

    it('preloads renewal HOLDs when Week 4 is empty by preserving Weeks 1-3 as ADJUSTED', () => {
      const today = getUtc8TodayIso();
      const w1Mon = addDays(today, 8 - getWeekdayIso(today));
      const w2Mon = addDays(w1Mon, 7);
      const w3Mon = addDays(w1Mon, 14);
      const w4Mon = addDays(w1Mon, 21);

      const g1 = makeMockWeekGrid({
        weekStartDate: w1Mon,
        holdSlotsByWeekday: {
          1: [{ slot: '18:00', orderId: 'ord_own' }],
        },
      });
      const g2 = makeMockWeekGrid({
        weekStartDate: w2Mon,
        holdSlotsByWeekday: {
          1: [{ slot: '18:00', orderId: 'ord_own' }],
          2: [{ slot: '19:00', orderId: 'ord_own' }],
        },
      });
      const g3 = makeMockWeekGrid({
        weekStartDate: w3Mon,
        holdSlotsByWeekday: {
          1: [{ slot: '18:00', orderId: 'ord_own' }],
        },
      });
      const g4 = makeMockWeekGrid({ weekStartDate: w4Mon });

      const store = useCalendarStore();
      store.startRenewalDraft({
        orderId: 'ord_own',
        orderKind: 'ONE_ON_ONE',
        lessonCount: 8,
        expectedEditVersion: 1,
        teacherProfileId: 'tch_001',
        studentProfileId: 'stu_001',
        classId: null,
        cycleStart: w1Mon,
        permissions: {
          canEditBilling: true,
          canEditSchedule: true,
          canChangeTeacher: true,
        },
      });
      store.cycleGridsByWeek = { 1: g1, 2: g2, 3: g3, 4: g4 };

      store.preloadRenewalHolds([
        {
          lessonDate: w1Mon,
          slotStartAt: '18:00',
          slotEndAt: '18:30',
          weekIndex: 1,
          weekday: 1,
          startSlot: 36,
          isGroupHold: false,
        },
        {
          lessonDate: w2Mon,
          slotStartAt: '18:00',
          slotEndAt: '18:30',
          weekIndex: 2,
          weekday: 1,
          startSlot: 36,
          isGroupHold: false,
        },
        {
          lessonDate: addDays(w2Mon, 1),
          slotStartAt: '19:00',
          slotEndAt: '19:30',
          weekIndex: 2,
          weekday: 2,
          startSlot: 38,
          isGroupHold: false,
        },
        {
          lessonDate: w3Mon,
          slotStartAt: '18:00',
          slotEndAt: '18:30',
          weekIndex: 3,
          weekday: 1,
          startSlot: 36,
          isGroupHold: false,
        },
      ]);

      // Week 4 is empty (skip-gap), so templateSlots is empty and Weeks 1-3 are ALL preserved as ADJUSTED
      expect(store.templateWeekIndex).toBe(4);
      expect(store.templateSlots).toEqual([]);
      expect(store.weekAdjusted).toEqual({ 1: true, 2: true, 3: true, 4: false });
      expect(store.weekManualSlots[1]).toEqual([{ lessonDate: w1Mon, slotStartAt: '18:00' }]);
      expect(store.weekManualSlots[2]).toEqual([
        { lessonDate: w2Mon, slotStartAt: '18:00' },
        { lessonDate: addDays(w2Mon, 1), slotStartAt: '19:00' },
      ]);
      expect(store.weekManualSlots[3]).toEqual([{ lessonDate: w3Mon, slotStartAt: '18:00' }]);
      expect(store.weekManualSlots[4]).toEqual([]);
      expect(store.draftSlotsByWeek[1]).toEqual([{ lessonDate: w1Mon, slotStartAt: '18:00' }]);
      expect(store.draftSlotsByWeek[2]).toEqual([
        { lessonDate: w2Mon, slotStartAt: '18:00' },
        { lessonDate: addDays(w2Mon, 1), slotStartAt: '19:00' },
      ]);
      expect(store.draftSlotsByWeek[3]).toEqual([{ lessonDate: w3Mon, slotStartAt: '18:00' }]);
      expect(store.draftSlotsByWeek[4]).toEqual([]);

      // Starting any normal draft clears a stale renewal context.
      store.startDraft({ mode: 'TEMP_1V1' });
      expect(store.renewalContext).toBeNull();

      store.startRenewalDraft({
        orderId: 'ord_own',
        orderKind: 'ONE_ON_ONE',
        lessonCount: 8,
        expectedEditVersion: 1,
        teacherProfileId: 'tch_001',
        studentProfileId: 'stu_001',
        classId: null,
        cycleStart: w1Mon,
        permissions: {
          canEditBilling: true,
          canEditSchedule: true,
          canChangeTeacher: true,
        },
      });
      // clearDraft removes the renewal context as well.
      store.clearDraft();
      expect(store.renewalContext).toBeNull();
    });

    it('projects student-occupied cells as conflicts in template, follow, and manual weeks', () => {
      const g1 = makeMockWeekGrid({
        weekStartDate: '2026-12-07',
        openSlotsByWeekday: { 2: ['19:00'] },
      });
      const g2 = makeMockWeekGrid({
        weekStartDate: '2026-12-14',
        openSlotsByWeekday: { 2: ['19:00'], 4: ['20:00'] },
      });
      const g3 = makeMockWeekGrid({
        weekStartDate: '2026-12-21',
        openSlotsByWeekday: { 2: ['19:00'] },
      });
      const g4 = makeMockWeekGrid({
        weekStartDate: '2026-12-28',
        openSlotsByWeekday: { 2: ['19:00'] },
      });

      const studentOccupiedKeys = new Set([
        '2026-12-08|19:00', // Week 1 template Tuesday
        '2026-12-17|20:00', // Week 2 manual Thursday
        '2026-12-22|19:00', // Week 3 follow-template Tuesday
      ]);

      const result = computeFourWeekPlans({
        templateSlots: [{ weekday: 2, slotStartAt: '19:00' }],
        cycleGridsByWeek: { 1: g1, 2: g2, 3: g3, 4: g4 },
        weekAdjusted: { 2: true, 3: false, 4: false },
        weekManualSlots: {
          2: [{ lessonDate: '2026-12-17', slotStartAt: '20:00' }],
          3: [],
          4: [],
        },
        isClass: false,
        isBatchMode: true,
        serverNowMs: utc8MidnightMs('2026-12-07'),
        studentOccupiedKeys,
      });

      // Week 1 template: occupied cell excluded and reported as conflict
      expect(result.plansByWeek[1].status).toBe('CONFLICT_PENDING');
      expect(result.plansByWeek[1].slots).toEqual([]);
      expect(result.plansByWeek[1].conflicts).toEqual([
        {
          lessonDate: '2026-12-08',
          weekday: 2,
          slotStartAt: '19:00',
          reason: '学员该时段已有其他课程',
        },
      ]);

      // Week 2 manual: occupied manual slot becomes CONFLICT_PENDING
      expect(result.plansByWeek[2].status).toBe('CONFLICT_PENDING');
      expect(result.plansByWeek[2].slots).toEqual([]);
      expect(result.plansByWeek[2].conflicts[0]).toMatchObject({
        lessonDate: '2026-12-17',
        weekday: 4,
        slotStartAt: '20:00',
        reason: '学员该时段已有其他课程',
      });

      // Week 3 follow template: occupied cell becomes CONFLICT_PENDING
      expect(result.plansByWeek[3].status).toBe('CONFLICT_PENDING');
      expect(result.plansByWeek[3].slots).toEqual([]);
      expect(result.plansByWeek[3].conflicts[0]).toMatchObject({
        lessonDate: '2026-12-22',
        weekday: 2,
        slotStartAt: '19:00',
        reason: '学员该时段已有其他课程',
      });

      // Week 4 template unaffected
      expect(result.plansByWeek[4].status).toBe('TEMPLATE');
      expect(result.plansByWeek[4].slots).toEqual([
        { lessonDate: '2026-12-29', slotStartAt: '19:00' },
      ]);
      expect(result.totalSelectedCount).toBe(1);

      // English reason
      const enResult = computeFourWeekPlans({
        templateSlots: [{ weekday: 2, slotStartAt: '19:00' }],
        cycleGridsByWeek: { 1: g1 },
        weekAdjusted: { 2: false, 3: false, 4: false },
        weekManualSlots: { 2: [], 3: [], 4: [] },
        isClass: false,
        isBatchMode: true,
        serverNowMs: utc8MidnightMs('2026-12-07'),
        locale: 'en',
        studentOccupiedKeys,
      });
      expect(enResult.plansByWeek[1].conflicts[0].reason).toBe(
        'Student already has a lesson at this time'
      );
    });

    it('loadStudentConflicts aggregates only explicitly occupied student-week colors across four weeks', async () => {
      const getStudentMock = calendarApi.getStudentWeekGrid as jest.MockedFunction<
        typeof calendarApi.getStudentWeekGrid
      >;
      getStudentMock.mockReset();
      getStudentMock.mockImplementation(async ({ weekIndex }) =>
        makeMockStudentWeekGrid({
          weekStartDate: addDays('2026-12-07', ((weekIndex ?? 1) - 1) * 7),
          colorSlotsByWeekday: {
            2: {
              '18:00': 'ORANGE_FIXED',
              '18:30': 'YELLOW_TEMP',
              '19:00': 'GRAY_OFF',
            },
            3: { '18:00': 'TEAL_GROUP' },
            4: { '18:00': 'RENEWAL_HOLD' },
            5: { '18:00': 'BLUE_SUBBED' },
            6: { '18:00': 'GRAY_GROUP_OCCUPIED' },
            7: { '18:00': 'RED_LEAVE_PENDING' },
          },
        })
      );

      const store = useCalendarStore();
      store.startDraft({ mode: 'FIXED_4W', studentProfileId: 'stu_001', fromAvailability: true });
      await store.loadStudentConflicts({ studentProfileId: 'stu_001', cycleOffset: 0 });

      expect(getStudentMock).toHaveBeenCalledTimes(4);
      [1, 2, 3, 4].forEach((weekIndex) => {
        expect(getStudentMock).toHaveBeenNthCalledWith(weekIndex, {
          studentProfileId: 'stu_001',
          cycleOffset: 0,
          weekIndex,
        });
      });

      // GRAY_OFF (free fallback) and GREEN_OPEN are not occupations
      expect(store.studentOccupiedKeys.has('2026-12-08|19:00')).toBe(false);
      expect(store.studentOccupiedKeys.has('2026-12-08|20:00')).toBe(false);
      // Explicit occupied colors are occupations
      expect(store.studentOccupiedKeys.has('2026-12-08|18:00')).toBe(true);
      expect(store.studentOccupiedKeys.has('2026-12-08|18:30')).toBe(true);
      expect(store.studentOccupiedKeys.has('2026-12-09|18:00')).toBe(true);
      expect(store.studentOccupiedKeys.has('2026-12-10|18:00')).toBe(true);
      expect(store.studentOccupiedKeys.has('2026-12-11|18:00')).toBe(true);
      expect(store.studentOccupiedKeys.has('2026-12-12|18:00')).toBe(true);
      expect(store.studentOccupiedKeys.has('2026-12-13|18:00')).toBe(true);
    });

    it('keeps GRAY_OFF student-week slots selectable and projects occupied colors as conflicts', async () => {
      const getTeacherMock = calendarApi.getTeacherWeekGrid as jest.MockedFunction<
        typeof calendarApi.getTeacherWeekGrid
      >;
      const getStudentMock = calendarApi.getStudentWeekGrid as jest.MockedFunction<
        typeof calendarApi.getStudentWeekGrid
      >;
      getTeacherMock.mockReset();
      getStudentMock.mockReset();
      const today = getUtc8TodayIso();
      const nextMonday = addDays(today, 8 - getWeekdayIso(today));
      const tuesdayLessonDate = addDays(nextMonday, 1);
      getTeacherMock.mockImplementation(async ({ weekIndex }) =>
        makeMockWeekGrid({
          weekStartDate: addDays(nextMonday, ((weekIndex ?? 1) - 1) * 7),
          openSlotsByWeekday: { 2: ['19:00'] },
        })
      );

      const store = useCalendarStore();
      store.startDraft({ mode: 'FIXED_4W', studentProfileId: 'stu_001', fromAvailability: true });
      await store.fetchAllCycleWeeks('tch_001', 0);
      store.toggleTemplateSlot(2, '19:00');

      // Free student-week cells are emitted as GRAY_OFF: no conflict, slot stays selected
      getStudentMock.mockImplementation(async ({ weekIndex }) =>
        makeMockStudentWeekGrid({
          weekStartDate: addDays(nextMonday, ((weekIndex ?? 1) - 1) * 7),
        })
      );
      await store.loadStudentConflicts({ studentProfileId: 'stu_001', cycleOffset: 0 });

      expect(store.weekStates[1]).toBe('FOLLOW_TEMPLATE');
      expect(store.draftSlotsByWeek[1]).toEqual([
        { lessonDate: tuesdayLessonDate, slotStartAt: '19:00' },
      ]);
      expect(store.weekStates[2]).toBe('FOLLOW_TEMPLATE');
      expect(store.weekStates[4]).toBe('TEMPLATE');

      // An explicitly occupied cell turns the slot into a conflict
      getStudentMock.mockImplementation(async ({ weekIndex }) =>
        makeMockStudentWeekGrid({
          weekStartDate: addDays(nextMonday, ((weekIndex ?? 1) - 1) * 7),
          colorSlotsByWeekday: { 2: { '19:00': 'ORANGE_FIXED' } },
        })
      );
      await store.loadStudentConflicts({ studentProfileId: 'stu_001', cycleOffset: 0 });

      expect(store.draftSlotsByWeek[1]).toEqual([]);
      expect(store.weekStates[2]).toBe('CONFLICT_PENDING');
      expect(store.draftSlotsByWeek[2]).toEqual([]);
    });

    it('clears student occupied keys and records error when student-week load fails', async () => {
      const getStudentMock = calendarApi.getStudentWeekGrid as jest.MockedFunction<
        typeof calendarApi.getStudentWeekGrid
      >;
      getStudentMock.mockReset();
      getStudentMock.mockRejectedValue(new Error('student-week failed'));

      const store = useCalendarStore();
      store.studentOccupiedKeys = new Set(['2026-12-08|19:00']);
      await store.loadStudentConflicts({ studentProfileId: 'stu_001', cycleOffset: 0 });

      expect(store.studentOccupiedKeys.size).toBe(0);
      expect(store.error).toBe('student-week failed');
    });
  });

  describe('canSelectAnotherBatchSlot', () => {
    it('allows selection below the limit and blocks when the next slot exceeds assets', () => {
      // FIXED_4W: below limit
      expect(
        canSelectAnotherBatchSlot({
          mode: 'FIXED_4W',
          totalSelectedCount: 2,
          teacherTierCredits: 3,
          groupUnscheduledCount: null,
        })
      ).toEqual({ ok: true });

      // FIXED_4W: next slot exceeds the tier credits
      expect(
        canSelectAnotherBatchSlot({
          mode: 'FIXED_4W',
          totalSelectedCount: 3,
          teacherTierCredits: 3,
          groupUnscheduledCount: null,
        })
      ).toEqual({
        ok: false,
        reasonKey: 'calendar.step2.assetLimitError',
        reasonParams: { need: 4, left: 3 },
      });

      // FIXED_4W: unknown credits do not block
      expect(
        canSelectAnotherBatchSlot({
          mode: 'FIXED_4W',
          totalSelectedCount: 99,
          teacherTierCredits: null,
          groupUnscheduledCount: null,
        })
      ).toEqual({ ok: true });

      // GROUP_4W: below limit
      expect(
        canSelectAnotherBatchSlot({
          mode: 'GROUP_4W',
          totalSelectedCount: 3,
          teacherTierCredits: null,
          groupUnscheduledCount: 4,
        })
      ).toEqual({ ok: true });

      // GROUP_4W: next slot exceeds unscheduled count
      expect(
        canSelectAnotherBatchSlot({
          mode: 'GROUP_4W',
          totalSelectedCount: 4,
          teacherTierCredits: null,
          groupUnscheduledCount: 4,
        })
      ).toEqual({
        ok: false,
        reasonKey: 'calendar.step2.assetLimitError',
        reasonParams: { need: 5, left: 4 },
      });

      // GROUP_4W: unknown count does not block
      expect(
        canSelectAnotherBatchSlot({
          mode: 'GROUP_4W',
          totalSelectedCount: 99,
          teacherTierCredits: null,
          groupUnscheduledCount: null,
        })
      ).toEqual({ ok: true });
    });

    it('caps renewal selections at the order lesson count and bypasses credit limits', () => {
      // X=N is allowed.
      expect(
        canSelectAnotherBatchSlot({
          mode: 'FIXED_4W',
          totalSelectedCount: 3,
          teacherTierCredits: 0,
          groupUnscheduledCount: null,
          renewalLessonCount: 4,
        })
      ).toEqual({ ok: true });

      // X=N+1 is blocked by the renewal limit, not by credits.
      expect(
        canSelectAnotherBatchSlot({
          mode: 'FIXED_4W',
          totalSelectedCount: 4,
          teacherTierCredits: 8,
          groupUnscheduledCount: null,
          renewalLessonCount: 4,
        })
      ).toEqual({
        ok: false,
        reasonKey: 'calendar.step2.renewalLimitError',
        reasonParams: { need: 5, left: 4 },
      });

      // Credits are ignored once a renewal count exists.
      expect(
        canSelectAnotherBatchSlot({
          mode: 'GROUP_4W',
          totalSelectedCount: 2,
          teacherTierCredits: null,
          groupUnscheduledCount: 1,
          renewalLessonCount: 4,
        })
      ).toEqual({ ok: true });
    });

    it('accounts for a template click expanding to multiple weeks via slotsToAdd', () => {
      expect(
        canSelectAnotherBatchSlot({
          mode: 'FIXED_4W',
          totalSelectedCount: 0,
          teacherTierCredits: 1,
          groupUnscheduledCount: null,
          slotsToAdd: 4,
        })
      ).toEqual({
        ok: false,
        reasonKey: 'calendar.step2.assetLimitError',
        reasonParams: { need: 4, left: 1 },
      });

      expect(
        canSelectAnotherBatchSlot({
          mode: 'FIXED_4W',
          totalSelectedCount: 0,
          teacherTierCredits: 4,
          groupUnscheduledCount: null,
          slotsToAdd: 4,
        })
      ).toEqual({ ok: true });

      // GROUP_4W honours the projected delta too
      expect(
        canSelectAnotherBatchSlot({
          mode: 'GROUP_4W',
          totalSelectedCount: 1,
          teacherTierCredits: null,
          groupUnscheduledCount: 3,
          slotsToAdd: 4,
        })
      ).toEqual({
        ok: false,
        reasonKey: 'calendar.step2.assetLimitError',
        reasonParams: { need: 5, left: 3 },
      });
    });
  });

  describe('computeStep2VisibleRows & isStudentPreferredSlot', () => {
    it('preserves 06:00 and 23:30 when open, folds middle gaps >= 4 slots, and shows all 36 slots when onlyAvailable=false', () => {
      const grid = makeMockWeekGrid({
        weekStartDate: '2026-12-14',
        openSlotsByWeekday: {
          1: ['06:00', '23:30'],
        },
      });

      const filtered = computeStep2VisibleRows({
        grid,
        isBatchMode: false,
        onlyAvailable: true,
        isClass: false,
        isTempMode: false,
        serverNowMs: utc8MidnightMs('2026-12-07'),
        expandedGaps: {},
      });

      expect(filtered.visibleSlots[0]).toBe('06:00');
      expect(filtered.visibleSlots[filtered.visibleSlots.length - 1]).toBe('23:30');
      expect(filtered.foldedGaps).toHaveLength(1);
      expect(filtered.foldedGaps[0]).toEqual({
        startAt: '06:30',
        endAt: '23:30',
        slotCount: 34,
      });
      expect(filtered.hiddenSlots.has('12:00')).toBe(true);

      const full = computeStep2VisibleRows({
        grid,
        isBatchMode: false,
        onlyAvailable: false,
        isClass: false,
        isTempMode: false,
        serverNowMs: utc8MidnightMs('2026-12-07'),
      });
      expect(full.visibleSlots).toEqual(ALL_36_SLOTS);
      expect(full.visibleSlots).toHaveLength(36);
      expect(full.foldedGaps).toEqual([]);
      expect(full.hiddenSlots.size).toBe(0);
    });

    it('matches student preferred schedule slots for ★约 badge', () => {
      const prefs = [{ weekday: 2, startTime: '19:00', endTime: '20:00' }];
      expect(isStudentPreferredSlot(prefs, 2, '19:00')).toBe(true);
      expect(isStudentPreferredSlot(prefs, 2, '19:30')).toBe(true);
      expect(isStudentPreferredSlot(prefs, 2, '20:00')).toBe(false);
      expect(isStudentPreferredSlot(prefs, 3, '19:00')).toBe(false);
    });
  });

  describe('evaluateStep2BlockingReason & buildStep2ConfirmationSummary', () => {
    it('enforces priority blocking rules (no object, unassigned class, cross-monitor 1v1 fixed, price mismatch, balance)', () => {
      // 1. No target
      expect(
        evaluateStep2BlockingReason({
          mode: 'FIXED_4W',
          role: 'admin',
          teacherPriceTier: 16,
          selectedStudent: null,
          selectedClass: null,
          templateSlotsCount: 1,
          totalSelectedCount: 4,
        })
      ).toMatchObject({ canSubmit: false, reason: '请先选择学员或小班' });

      // 2. Unassigned class
      expect(
        evaluateStep2BlockingReason({
          mode: 'GROUP_4W',
          role: 'admin',
          teacherPriceTier: 16,
          selectedStudent: null,
          selectedClass: makeClass({ teacherProfileId: null }),
          templateSlotsCount: 1,
          totalSelectedCount: 4,
        })
      ).toMatchObject({
        canSubmit: false,
        isWarning: true,
        reason: '请先在小班管理中委任授课老师后再排课',
      });

      // 3. Cross-monitor 1v1 fixed forbidden
      expect(
        evaluateStep2BlockingReason({
          mode: 'FIXED_4W',
          role: 'monitor',
          myMonitorId: 'mon_002',
          teacherMonitorId: 'mon_001',
          teacherPriceTier: 16,
          selectedStudent: makeStudent(),
          selectedClass: null,
          templateSlotsCount: 1,
          totalSelectedCount: 4,
        })
      ).toMatchObject({
        canSubmit: false,
        isWarning: true,
        reason: '仅该老师所属负责班长或平台管理员可排 1v1 固定位',
      });

      // 4a. Strict price mismatch
      expect(
        evaluateStep2BlockingReason({
          mode: 'FIXED_4W',
          role: 'admin',
          teacherPriceTier: 16,
          selectedStudent: makeStudent({ tiersByPrice: { '18': 4 }, totalUnscheduledCount: 4 }),
          selectedClass: null,
          templateSlotsCount: 1,
          totalSelectedCount: 4,
        })
      ).toMatchObject({
        canSubmit: false,
        isWarning: true,
        reason: '原价位档位与老师生效价位不一致，禁止跨价位混扣',
      });

      // 4b. Insufficient tier balance
      expect(
        evaluateStep2BlockingReason({
          mode: 'FIXED_4W',
          role: 'admin',
          teacherPriceTier: 16,
          selectedStudent: makeStudent({ tiersByPrice: { '16': 2 }, totalUnscheduledCount: 2 }),
          selectedClass: null,
          templateSlotsCount: 1,
          totalSelectedCount: 4,
        })
      ).toMatchObject({
        canSubmit: false,
        isWarning: true,
        reason: '该价位待排课次不足（需 4 节，仅剩 2 节）',
      });

      // 5. Valid submission
      expect(
        evaluateStep2BlockingReason({
          mode: 'FIXED_4W',
          role: 'admin',
          teacherPriceTier: 16,
          selectedStudent: makeStudent({ tiersByPrice: { '16': 8 }, totalUnscheduledCount: 8 }),
          selectedClass: null,
          templateSlotsCount: 1,
          totalSelectedCount: 4,
        })
      ).toMatchObject({ canSubmit: true, reason: '' });
    });

    it('renewal mode bypasses credits, blocks X>N, and keeps ownership/proof/template guards', () => {
      const base = {
        mode: 'FIXED_4W' as const,
        role: 'admin' as const,
        teacherPriceTier: 16,
        selectedStudent: makeStudent({ tiersByPrice: { '16': 0 }, totalUnscheduledCount: 0 }),
        selectedClass: null,
        templateSlotsCount: 1,
        renewalLessonCount: 4,
        renewalOrderId: 'ord_own',
      };

      // Credit balance is ignored in renewal mode.
      expect(
        evaluateStep2BlockingReason({ ...base, totalSelectedCount: 4 })
      ).toMatchObject({ canSubmit: true, reason: '' });

      // Selecting more than the order lesson count is blocked.
      expect(
        evaluateStep2BlockingReason({ ...base, totalSelectedCount: 5 })
      ).toMatchObject({
        canSubmit: false,
        isWarning: true,
        reason: '已选 5 节，超过订单购买节数 4 节',
      });

      // Teacher ownership still applies to a cross-monitor 1v1 fixed grid.
      expect(
        evaluateStep2BlockingReason({
          ...base,
          role: 'monitor',
          myMonitorId: 'mon_002',
          teacherMonitorId: 'mon_001',
          totalSelectedCount: 4,
        })
      ).toMatchObject({ canSubmit: false, isWarning: true });

      // Pending renewal proof still blocks.
      expect(
        evaluateStep2BlockingReason({
          ...base,
          totalSelectedCount: 4,
          hasRenewalProofPending: true,
        })
      ).toMatchObject({ canSubmit: false, isWarning: true });

      // Empty template week allows independent manual selection on earlier weeks.
      expect(
        evaluateStep2BlockingReason({
          ...base,
          totalSelectedCount: 4,
          templateSlotsCount: 0,
        })
      ).toMatchObject({ canSubmit: true });

      // Submitting zero total slots is still blocked.
      expect(
        evaluateStep2BlockingReason({
          ...base,
          totalSelectedCount: 0,
          templateSlotsCount: 0,
        })
      ).toMatchObject({ canSubmit: false });

      // Current-cycle Week 4 block stops non-renewal batch scheduling.
      expect(
        evaluateStep2BlockingReason({
          ...base,
          totalSelectedCount: 4,
          isCurrentCycleWeek4Blocked: true,
        })
      ).toMatchObject({ canSubmit: false, isWarning: true });

      // A renewal order id lifts the "select a student/class" precondition,
      // because the order itself carries the target.
      expect(
        evaluateStep2BlockingReason({
          ...base,
          selectedStudent: null,
          totalSelectedCount: 4,
        })
      ).toMatchObject({ canSubmit: true });

      // English copy.
      expect(
        evaluateStep2BlockingReason({
          ...base,
          totalSelectedCount: 5,
          locale: 'en',
        }).reason
      ).toBe('Selected 5 lesson(s), exceeding the order lesson count 4');
    });

    it('builds structured confirmation summary for batch and makeup modes', () => {
      const g1 = makeMockWeekGrid({
        weekStartDate: '2026-12-07',
        openSlotsByWeekday: { 2: ['19:00'] },
      });
      const planResult = computeFourWeekPlans({
        templateSlots: [{ weekday: 2, slotStartAt: '19:00' }],
        cycleGridsByWeek: { 1: g1 },
        weekAdjusted: { 2: false, 3: false, 4: false },
        weekManualSlots: { 2: [], 3: [], 4: [] },
        isClass: false,
        isBatchMode: true,
        serverNowMs: utc8MidnightMs('2026-12-01'),
      });

      const summary = buildStep2ConfirmationSummary({
        mode: 'FIXED_4W',
        teacherName: 'TeacherAnna',
        selectedStudent: makeStudent(),
        selectedClass: null,
        planResult,
      });

      expect(summary.teacherName).toBe('TeacherAnna');
      expect(summary.typeLabel).toBe('1v1 固定位');
      expect(summary.objectLabel).toBe('AliceZ12');
      expect(summary.weekSummaries[0]).toContain('第1周 周二 19:00');
    });

    it('returns English localized strings for evaluateTempDurationOptions, evaluateStep2BlockingReason, and buildStep2ConfirmationSummary when locale=en', () => {
      const grid = makeMockWeekGrid({
        weekStartDate: '2026-12-07',
        openSlotsByWeekday: { 2: ['18:00'] },
      });

      const optsEn = evaluateTempDurationOptions({
        grid,
        lessonDate: '2026-12-08',
        slotStartAt: '18:00',
        availableCredits: 0,
        locale: 'en',
      });
      expect(optsEn[0].disabledReason).toBe('Insufficient credits');
      expect(optsEn[1].disabledReason).toBe('Unavailable later slots');

      const blockEn = evaluateStep2BlockingReason({
        mode: 'FIXED_4W',
        role: 'monitor',
        myMonitorId: 'mon_2',
        teacherMonitorId: 'mon_1',
        teacherPriceTier: 16,
        selectedStudent: makeStudent(),
        selectedClass: null,
        templateSlotsCount: 1,
        totalSelectedCount: 4,
        locale: 'en',
      });
      expect(blockEn).toEqual({
        canSubmit: false,
        isWarning: true,
        reason: 'Only the assigned monitor or admin can schedule 1v1 fixed slots',
      });

      const planResult = computeFourWeekPlans({
        templateSlots: [{ weekday: 2, slotStartAt: '18:00' }],
        cycleGridsByWeek: { 1: grid },
        weekAdjusted: { 2: false, 3: false, 4: false },
        weekManualSlots: { 2: [], 3: [], 4: [] },
        isClass: false,
        isBatchMode: true,
        serverNowMs: utc8MidnightMs('2026-12-01'),
        locale: 'en',
      });
      const summaryEn = buildStep2ConfirmationSummary({
        mode: 'FIXED_4W',
        teacherName: 'TeacherAnna',
        selectedStudent: makeStudent(),
        selectedClass: null,
        planResult,
        locale: 'en',
      });
      expect(summaryEn.typeLabel).toBe('1v1 Fixed');
      expect(summaryEn.weekSummaries[0]).toContain('Week 1 Tue 18:00');
    });
  });

  describe('summarizeBatchConflictWarnings & hold replacement prompt', () => {
    it('counts 1V1 and HOLD warnings and ignores unknown conflict types', () => {
      expect(
        summarizeBatchConflictWarnings([
          { conflictType: '1V1' },
          { conflictType: '1V1' },
          { conflictType: 'HOLD' },
        ])
      ).toEqual({ oneOnOne: 2, hold: 1, total: 3 });
      expect(
        summarizeBatchConflictWarnings([
          { conflictType: '1V1' },
          { conflictType: 'UNKNOWN' as '1V1' },
        ])
      ).toEqual({ oneOnOne: 1, hold: 0, total: 1 });
    });

    it('returns zeros for undefined or empty warnings', () => {
      expect(summarizeBatchConflictWarnings(undefined)).toEqual({
        oneOnOne: 0,
        hold: 0,
        total: 0,
      });
      expect(summarizeBatchConflictWarnings([])).toEqual({ oneOnOne: 0, hold: 0, total: 0 });
    });

    it('surfaces conflictWarnings through the API type and the CalendarView batch submit', () => {
      const apiSource = fs.readFileSync(
        path.resolve(__dirname, '../src/api/scheduling.ts'),
        'utf8'
      );
      expect(apiSource).toContain('conflictWarnings');

      const calendarViewSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/calendar/CalendarView.vue'),
        'utf8'
      );
      expect(calendarViewSource).toContain('summarizeBatchConflictWarnings');
      expect(calendarViewSource).toContain('batchConflictSummary');
      expect(calendarViewSource).toContain('DreamModal');

      const batchStart = calendarViewSource.indexOf('async function handleSubmitDraftBatch');
      const batchEnd = calendarViewSource.indexOf('function handleStep2Back', batchStart);
      expect(batchStart).toBeGreaterThan(-1);
      expect(batchEnd).toBeGreaterThan(batchStart);
      const batchBody = calendarViewSource.slice(batchStart, batchEnd);
      expect(batchBody).toContain('result.conflictWarnings');
      expect(batchBody).toContain('summarizeBatchConflictWarnings');
    });

    it('provides bilingual batch conflict copy and the proof-pending HOLD notice', () => {
      setLocale('zh-CN');
      expect(i18n.global.t('calendar.step2.batchConflictTitle')).toBe(
        '排课已保存，但存在学员冲突'
      );
      expect(
        i18n.global.t('calendar.step2.batchConflictBody', { oneOnOne: 2, hold: 1 })
      ).toContain('1v1 冲突 2 人 / 续费预占冲突 1 人');
      expect(i18n.global.t('calendar.step2.batchConflictConfirm')).toBe('知道了');
      expect(i18n.global.t('calendar.step2.holdReplacementNotice')).toContain('已传凭证待核');

      setLocale('en-US');
      expect(i18n.global.t('calendar.step2.batchConflictTitle')).toBe(
        'Schedule saved with student conflicts'
      );
      expect(
        i18n.global.t('calendar.step2.batchConflictBody', { oneOnOne: 2, hold: 1 })
      ).toContain('1v1 conflicts: 2');
      expect(i18n.global.t('calendar.step2.batchConflictConfirm')).toBe('Got it');
      expect(i18n.global.t('calendar.step2.holdReplacementNotice')).toContain(
        'proof pending review'
      );
    });
  });

  describe('i18n & zero-regression source invariants', () => {
    it('provides complete zh-CN & en-US calendar.step2.* keys without banned glossary terms or module codes', () => {
      const bannedTerms = ['学生', '点数', '退费单', '课节', '课时'];
      const keys = [
        'calendar.step2.headerTitle',
        'calendar.step2.backToBoard',
        'calendar.step2.draftActiveBadge',
        'calendar.step2.onlyAvailableToggle',
        'calendar.step2.modeBatch4W',
        'calendar.step2.modeBatchMonitorLocked',
        'calendar.step2.restoreWeekBtn',
        'calendar.step2.submitBatchBtn',
        'calendar.step2.submitMakeupBtn',
        'calendar.step2.tempSheetTitle',
        'calendar.step2.tempParentCrossTierBlocked',
      ];

      for (const loc of ['zh-CN', 'en-US'] as const) {
        setLocale(loc);
        for (const k of keys) {
          const val = i18n.global.t(k, {
            name: 'Anna',
            points: 16,
            count: 4,
            range: '19:00~19:30',
            minutes: 25,
            teacherTier: 16,
            studentTiers: '18 Pts×4',
          });
          expect(val).toBeTruthy();
          expect(val).not.toBe(k);
          expect(val).not.toMatch(/\bM[0-5][A-E]?\b/);
          for (const banned of bannedTerms) {
            expect(val).not.toContain(banned);
          }
        }
      }
    });

    it('preserves all m3aCalendarUi.test.ts and UI audit invariants in CalendarView and Step 2 components', () => {
      const calendarViewSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/calendar/CalendarView.vue'),
        'utf8'
      );
      const tempSheetSource = fs.readFileSync(
        path.resolve(__dirname, '../src/components/scheduling/Step2TempDurationSheet.vue'),
        'utf8'
      );
      const footerSource = fs.readFileSync(
        path.resolve(__dirname, '../src/components/scheduling/Step2DraftFooter.vue'),
        'utf8'
      );

      expect(calendarViewSource).toContain(
        "new Set(['/parent/schedule', '/monitor/schedule', '/admin/schedule'])"
      );
      expect(calendarViewSource).toContain(
        '!isFamilyTabMode.value && !isTeacherScheduleMode.value && isStaff.value'
      );
      expect(calendarViewSource).toContain('v-if="showStaffControls"');
      expect(calendarViewSource).toContain('v-if="!isFamilyTabMode && calendarStore.draftMode"');
      expect(calendarViewSource).toContain(':is-parent-only="isParentOnly || isFamilyTabMode"');
      expect(calendarViewSource).toContain(':is-staff="isStaff && !isFamilyTabMode"');
      expect(calendarViewSource).toContain('foldedGapAtSlot');
      expect(calendarViewSource).toContain('expandedGaps');
      expect(calendarViewSource).toContain('toggleFoldGap');
      // The student-conflict pill must stay a clickable control wired to handleCellClick
      // so a stale raw template/manual selection can be removed.
      expect(calendarViewSource).toMatch(
        /<button[\s\S]{0,400}?isStudentOccupiedCell\(day\.lessonDate, slotTime\)[\s\S]{0,400}?@click="handleCellClick\(day\.cells\[slotTime\], day\.weekday\)"/
      );

      for (const src of [calendarViewSource, tempSheetSource, footerSource]) {
        expect(src.split('\n')[0]).toContain(
          '(c) 2024-2026 Topee (https://topee.top). All rights reserved.'
        );
        expect(src).not.toMatch(/<style[\s>]/i);
        expect(src).not.toMatch(/<select(?=[\s>])/i);
        expect(src).not.toContain('text-slate-400');
        expect(src).not.toContain('v-html');
      }
      expect(calendarViewSource).not.toContain('fixed inset-0');
      expect(calendarViewSource).toContain('resolveBatchEntryCycle');
      expect(calendarViewSource).toContain('resolveStep2BatchCycleOffset');
      expect(calendarViewSource).toContain("uiLocale.value === 'en' ? ', ' : '、'");
      expect(calendarViewSource).toContain('await nextTick()');
      expect(calendarViewSource).toContain('calendarStore.clearDraft()');
      expect(calendarViewSource).toContain(':is-parent-role="step2Role === \'parent\'"');
      expect(calendarViewSource).toContain("v-if=\"step2Role !== 'parent'\"");
      expect(calendarViewSource).toContain('hasRenewalProofPending: step2HasRenewalProofPending.value');
      expect(calendarViewSource).toContain('hasUnpaid1v1AutoRenewal');
      expect(tempSheetSource).toContain('showParentCrossTierBlocked');
      expect(tempSheetSource).toContain('minutes: opt.count * 25');
      expect(tempSheetSource).not.toContain('minutes: opt.count * 30');
    });

    it('formats 25/50/75/100 min temp duration labels for counts 1..4 in zh-CN and en-US', () => {
      for (const loc of ['zh-CN', 'en-US'] as const) {
        setLocale(loc);
        for (const count of [1, 2, 3, 4] as const) {
          const text = i18n.global.t('calendar.step2.tempOptionCost', {
            minutes: count * 25,
            count,
          });
          expect(text).toContain(String(count * 25));
        }
      }
    });

    it('prevents infinite back-navigation ping-pong loop between Step 1 and Step 2', () => {
      const calendarViewSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/calendar/CalendarView.vue'),
        'utf8'
      );
      const availabilityBoardSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/scheduling/AvailabilityBoardView.vue'),
        'utf8'
      );

      const handleStep2BackMatch = calendarViewSource.match(
        /function handleStep2Back\(\): void \{[\s\S]*?\n\}/
      );
      expect(handleStep2BackMatch).not.toBeNull();
      const handleStep2BackBody = handleStep2BackMatch![0];
      expect(handleStep2BackBody).toContain("backPath.startsWith('/scheduling/availability')");
      expect(handleStep2BackBody).toContain('router.back()');
      expect(handleStep2BackBody).toContain('router.replace({');
      expect(handleStep2BackBody).not.toContain('router.push(');

      const onBackMatch = availabilityBoardSource.match(/onBack: \(\) => \{[\s\S]*?\n    \},/);
      expect(onBackMatch).not.toBeNull();
      const onBackBody = onBackMatch![0];
      expect(onBackBody).toContain("!backPath.includes('from=availability')");
      expect(onBackBody).toContain('router.back()');
      expect(onBackBody).toContain("router.replace('/')");
      expect(onBackBody).not.toContain('router.push(');
    });

    it('uses compact cellStudentConflict label, wires pre-submit confirmation modal, and handles availability-calendar return/weekOffset', () => {
      const calendarViewSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/calendar/CalendarView.vue'),
        'utf8'
      );

      setLocale('zh-CN');
      expect(i18n.global.t('calendar.step2.cellStudentConflict')).toBe('有课');
      expect(i18n.global.t('calendar.parentBooking.childConflictCell')).toBe('有课');
      expect(i18n.global.t('calendar.step2.studentConflict')).toBe('学员该时段已有其他课程');
      expect(i18n.global.t('calendar.step2.modeTempSingle')).toBe('临时课');
      expect(i18n.global.t('calendar.step2.modeBatch4W')).toBe('固定位 (4周)');

      setLocale('en-US');
      expect(i18n.global.t('calendar.step2.cellStudentConflict')).toBe('Busy');
      expect(i18n.global.t('calendar.parentBooking.childConflictCell')).toBe('Busy');
      expect(i18n.global.t('calendar.step2.studentConflict')).toBe(
        'Student already has a lesson at this time'
      );
      expect(i18n.global.t('calendar.step2.modeTempSingle')).toBe('Temporary');
      expect(i18n.global.t('calendar.step2.modeBatch4W')).toBe('Fixed (4w)');

      expect(calendarViewSource).toContain("{{ t('calendar.step2.cellStudentConflict') }}");
      expect(calendarViewSource).toContain("return { ok: false, reason: t('calendar.step2.studentConflict') };");

      const footerSubmitMatch = calendarViewSource.match(
        /function handleFooterSubmit\(\): void \{[\s\S]*?\n\}/
      );
      expect(footerSubmitMatch).not.toBeNull();
      const footerSubmitBody = footerSubmitMatch![0];
      expect(footerSubmitBody).toContain('batchConfirmVisible.value = true;');
      expect(footerSubmitBody).not.toContain('handleSubmitDraftBatch()');

      expect(calendarViewSource).toContain('v-model:visible="batchConfirmVisible"');
      expect(calendarViewSource).toContain('data-testid="batch-confirm-slots-list"');
      expect(calendarViewSource).toContain('data-testid="batch-confirm-hold-warning"');
      expect(calendarViewSource).toContain('data-testid="temp-week-out-of-window-banner"');
      expect(calendarViewSource).toContain(
        "if (qFrom === 'availability-calendar' && authStore.hasAnyRole(['admin', 'monitor']))"
      );
      expect(calendarViewSource).toContain(
        "qWeekOffset === '0' || qWeekOffset === '1'"
      );
    });

    it('adds back-to-this-week button on regular and Step 2 cycle navs with 4-column week grid', () => {
      const calendarViewSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/calendar/CalendarView.vue'),
        'utf8'
      );

      setLocale('zh-CN');
      expect(i18n.global.t('calendar.backToThisWeek')).toBe('回本周');
      setLocale('en-US');
      expect(i18n.global.t('calendar.backToThisWeek')).toBe('This Week');

      const isAtCurrentWeekMatch = calendarViewSource.match(
        /const isAtCurrentWeek = computed\(\(\) => \{[\s\S]*?\n\}\);/
      );
      expect(isAtCurrentWeekMatch).not.toBeNull();
      expect(isAtCurrentWeekMatch![0]).toContain('locateCycleWeekByOffset(0)');

      const handleBackMatch = calendarViewSource.match(
        /function handleBackToCurrentWeek\(\): void \{[\s\S]*?\n\}/
      );
      expect(handleBackMatch).not.toBeNull();
      const handleBackBody = handleBackMatch![0];
      expect(handleBackBody).toContain('if (isRenewalMode.value) return;');
      expect(handleBackBody).toContain(
        'if (isBatchDraftMode.value && step2TotalSelectedCount.value > 0) return;'
      );
      expect(handleBackBody).toContain('locateCycleWeekByOffset(0)');

      expect(calendarViewSource).toContain('data-testid="calendar-cycle-nav"');
      expect(calendarViewSource).toContain('data-testid="calendar-back-this-week-btn"');
      expect(calendarViewSource).toContain('data-testid="step2-back-this-week-btn"');
      expect(calendarViewSource).toContain('calendar-week-capsule-${opt.value}');

      const regularNavMatch = calendarViewSource.match(
        /data-testid="calendar-cycle-nav"[\s\S]*?<!-- Alerts: Resignation or Pending Price Change -->/
      );
      expect(regularNavMatch).not.toBeNull();
      expect(regularNavMatch![0]).toContain('grid grid-cols-4 gap-1');
      expect(regularNavMatch![0]).not.toContain('<DreamFilterPills');
    });
  });
});
