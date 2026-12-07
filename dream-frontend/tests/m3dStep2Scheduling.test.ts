/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import i18n, { setLocale } from '../src/i18n';
import * as calendarApi from '../src/api/calendar';
import type { CalendarGridCellDto, CalendarWeekGridDto } from '../src/api/calendar';
import type {
  AvailabilityContextClassDto,
  AvailabilityContextStudentDto,
} from '../src/api/scheduling';
import { useCalendarStore } from '../src/stores/calendar';
import {
  ALL_36_SLOTS,
  buildStep2ConfirmationSummary,
  checkCellBookable,
  computeFourWeekPlans,
  computeStep2VisibleRows,
  DEFAULT_CYCLE_ANCHOR,
  evaluateStep2BlockingReason,
  evaluateTempDurationOptions,
  isStudentPreferredSlot,
  isWithinTempWindowUtc8,
  locateCycleWeekByOffset,
  resolveBatchCycleOffsetFromGrid,
  resolveBatchEntryCycle,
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

function makeMockWeekGrid(params: {
  weekStartDate: string;
  weekInCycle?: number;
  cycleIndex?: number;
  openSlotsByWeekday?: Record<number, string[]>;
  holdSlotsByWeekday?: Record<number, Array<{ slot: string; isGroupHold?: boolean }>>;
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
    it('locates cycleOffset and weekIndex matching DEFAULT_CYCLE_ANCHOR 2026-01-05', () => {
      expect(DEFAULT_CYCLE_ANCHOR).toBe('2026-01-05');
      // 2026-12-07 is Monday (48 weeks after 2026-01-05 = cycle 12, week 1)
      const ms = Date.parse('2026-12-09T02:00:00Z'); // 2026-12-09 10:00 UTC+8
      const w0 = locateCycleWeekByOffset(0, ms);
      expect(w0).toEqual({
        cycleOffset: 0,
        weekIndex: 1,
        targetMonday: '2026-12-07',
      });

      const w1 = locateCycleWeekByOffset(1, ms);
      expect(w1).toEqual({
        cycleOffset: 0,
        weekIndex: 2,
        targetMonday: '2026-12-14',
      });

      // Crossing cycle boundary from week 4 (2026-12-28) -> next week (2027-01-04) increments cycleOffset
      const w4Ms = Date.parse('2026-12-30T02:00:00Z');
      expect(locateCycleWeekByOffset(0, w4Ms)).toEqual({
        cycleOffset: 0,
        weekIndex: 4,
        targetMonday: '2026-12-28',
      });
      expect(locateCycleWeekByOffset(1, w4Ms)).toEqual({
        cycleOffset: 1,
        weekIndex: 1,
        targetMonday: '2027-01-04',
      });
    });

    it('resolveBatchEntryCycle keeps current cycle when Week 1 still has future days, and jumps to next cycle when in Weeks 2-4', () => {
      // Week 1 Monday 2026-12-07 (Sunday 2026-12-13 > today 2026-12-07) => stays in cycleOffset 0, weekIndex 1
      const w1Ms = Date.parse('2026-12-07T02:00:00Z');
      expect(resolveBatchEntryCycle(0, w1Ms)).toEqual({ cycleOffset: 0, weekIndex: 1 });

      // Week 2 Tuesday 2026-12-15 (Week 1 Sunday 2026-12-13 <= today 2026-12-15) => jumps to cycleOffset 1, weekIndex 1
      const w2Ms = Date.parse('2026-12-15T02:00:00Z');
      expect(resolveBatchEntryCycle(0, w2Ms)).toEqual({ cycleOffset: 1, weekIndex: 1 });
      expect(resolveBatchEntryCycle(1, w2Ms)).toEqual({ cycleOffset: 1, weekIndex: 1 });

      // resolveBatchCycleOffsetFromGrid handles switching from TEMP_1V1 Week 2 (without Week 1 cached)
      expect(
        resolveBatchCycleOffsetFromGrid({ weekStartDate: '2026-12-14' }, 2, 0, w2Ms)
      ).toBe(1);
      // Keeps future cycleOffset=2 when Week 1 Sunday (2027-02-07) > today (2026-12-15)
      expect(
        resolveBatchCycleOffsetFromGrid({ weekStartDate: '2027-02-08' }, 2, 2, w2Ms)
      ).toBe(2);
      // Falls back safely when grid is null
      expect(resolveBatchCycleOffsetFromGrid(null, 1, 0, w2Ms)).toBe(1);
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

  describe('computeFourWeekPlans & calendarStore batch draft lifecycle', () => {
    it('cascades Week 1 template to Weeks 2-4, marks conflicts as CONFLICT_PENDING, and preserves ADJUSTED weeks', () => {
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
        weekAdjusted: { 2: true, 3: false, 4: false },
        weekManualSlots: {
          2: [{ lessonDate: '2026-12-17', slotStartAt: '20:00' }],
          3: [],
          4: [],
        },
        isClass: false,
        isBatchMode: true,
        todayUtc8: '2026-12-07',
      });

      expect(result.plansByWeek[1].status).toBe('TEMPLATE');
      expect(result.plansByWeek[1].slots).toEqual([{ lessonDate: '2026-12-08', slotStartAt: '19:00' }]);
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
      expect(result.plansByWeek[4].status).toBe('FOLLOW_TEMPLATE');
      expect(result.totalSelectedCount).toBe(3);
      expect(result.potentialCount).toBe(4);
      expect(result.remainingCount).toBe(1);
    });

    it('synchronizes store draftSlotsByWeek, preserves ADJUSTED week on template change, and restores via restoreWeekToTemplate', async () => {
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
      await store.fetchAllCycleWeeks('tch_001', 0);

      expect(getTeacherMock).toHaveBeenCalledTimes(4);
      expect(store.draftFromAvailability).toBe(true);

      // Select Tuesday 19:00 in Week 1 template -> Week 3 has conflict
      store.toggleTemplateSlot(2, '19:00');
      expect(store.weekStates[1]).toBe('TEMPLATE');
      expect(store.weekStates[2]).toBe('FOLLOW_TEMPLATE');
      expect(store.weekStates[3]).toBe('CONFLICT_PENDING');
      expect(store.weekStates[4]).toBe('FOLLOW_TEMPLATE');
      expect(store.draftSlotsByWeek[2]).toEqual([{ lessonDate: '2026-12-15', slotStartAt: '19:00' }]);

      // Manually adjust Week 2 to add Thursday 20:00
      store.toggleWeekManualSlot(2, '2026-12-17', 4, '20:00', store.draftSlotsByWeek[2]);
      expect(store.weekAdjusted[2]).toBe(true);
      expect(store.weekStates[2]).toBe('ADJUSTED');
      expect(store.draftSlotsByWeek[2]).toHaveLength(2);

      // Edit Week 1 template (add Thursday 19:00): Week 2 ADJUSTED must stay untouched!
      store.toggleTemplateSlot(4, '19:00');
      expect(store.draftSlotsByWeek[2]).toHaveLength(2);
      expect(store.draftSlotsByWeek[4]).toHaveLength(2);

      // Restore Week 2 to follow Week 1 template
      store.restoreWeekToTemplate(2);
      expect(store.weekAdjusted[2]).toBe(false);
      expect(store.weekStates[2]).toBe('FOLLOW_TEMPLATE');
      expect(store.draftSlotsByWeek[2]).toEqual([
        { lessonDate: '2026-12-15', slotStartAt: '19:00' },
        { lessonDate: '2026-12-17', slotStartAt: '19:00' },
      ]);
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
      expect(checkCellBookable(grid, '2026-12-14', '19:00', false, false, '2026-12-07').ok).toBe(true);
      // Group hold cannot be replaced by 1v1
      expect(checkCellBookable(grid, '2026-12-15', '19:00', false, false, '2026-12-07').ok).toBe(false);
      // Cross pendingPriceSchedule on 2026-12-16 blocked
      expect(checkCellBookable(grid, '2026-12-16', '10:00', false, false, '2026-12-07').ok).toBe(false);
      // Resignation date 2026-12-18 blocked
      expect(checkCellBookable(grid, '2026-12-18', '10:00', false, false, '2026-12-07').ok).toBe(false);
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
        todayUtc8: '2026-12-07',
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
        todayUtc8: '2026-12-07',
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
        todayUtc8: '2026-12-01',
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
        todayUtc8: '2026-12-01',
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
            minutes: 30,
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
      expect(tempSheetSource).toContain('showParentCrossTierBlocked');
    });
  });
});
