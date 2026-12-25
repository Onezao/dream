/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import i18n, { setLocale } from '../src/i18n';
import { usePageHeaderStore } from '../src/stores/pageHeader';
import * as authApi from '../src/api/auth';
import {
  getAvailabilityContexts,
  type AvailabilityContextClassDto,
  type AvailabilityContextStudentDto,
  type AvailabilityTeacherSummary,
} from '../src/api/scheduling';
import {
  BOARD_MAX_SHOWN,
  BOARD_PAGE_STEP,
  computeStudentLetters,
  computeVisibleCount,
  countTeacherOpenSlotsInPeriod,
  formatStudentTierSummary,
  getPeriodRowTimes,
  getUtc8TodayIso,
  getUtc8WeekRange,
  PERIOD_ORDER,
  PERIODS,
  pickDefaultPriceTierForStudent,
  shouldShowStudentLetterIndex,
  sortAndFilterTeachers,
} from '../src/utils/availabilityBoard';

jest.mock('../src/api/auth', () => {
  const actual = jest.requireActual('../src/api/auth');
  return {
    ...actual,
    request: jest.fn(),
  };
});

function makeTeacher(
  overrides: Partial<AvailabilityTeacherSummary> & { teacherId: string; displayName: string }
): AvailabilityTeacherSummary {
  return {
    priceTierPoints: 16,
    monitorProfileId: 'mon_1',
    resignationDate: null,
    openSlotCount: 4,
    weeklyBookedCount: 10,
    weeklyCapacity: 28,
    taughtBefore: false,
    matchScore: 80,
    availableByDate: {},
    ...overrides,
  };
}

function makeStudent(
  overrides: Partial<AvailabilityContextStudentDto> & { id: string; nickname: string }
): AvailabilityContextStudentDto {
  return {
    status: 'ACTIVE',
    tiersByPrice: { '16': 4 },
    totalUnscheduledCount: 4,
    preferredScheduleSlots: [],
    ...overrides,
  };
}

function makeClass(
  overrides: Partial<AvailabilityContextClassDto> & { id: string; name: string }
): AvailabilityContextClassDto {
  return {
    shortName: 'KET1',
    monitorProfileId: 'mon_1',
    teacherProfileId: null,
    teacherDisplayName: null,
    feePointsPerLesson: 16,
    unscheduledCount: 8,
    ...overrides,
  };
}

describe('M3D Step 1 Availability Board Pure Logic & UI Contracts', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    jest.clearAllMocks();
  });

  describe('UTC+8 date & week helpers', () => {
    it('resolves UTC+8 today across UTC midnight boundary', () => {
      // 2026-12-06T16:30:00Z === 2026-12-07T00:30:00+08:00 (Monday)
      const ms = Date.parse('2026-12-06T16:30:00Z');
      expect(getUtc8TodayIso(ms)).toBe('2026-12-07');
    });

    it('computes Mon-Sun week ranges for weekOffset 0 and 1 in UTC+8', () => {
      // Wednesday 2026-12-09T10:00:00+08:00 === 2026-12-09T02:00:00Z
      const ms = Date.parse('2026-12-09T02:00:00Z');
      const w0 = getUtc8WeekRange(0, ms);
      expect(w0.dateFrom).toBe('2026-12-07');
      expect(w0.dateTo).toBe('2026-12-13');
      expect(w0.shortRange).toBe('12.07 - 12.13');
      expect(w0.dates).toHaveLength(7);
      expect(w0.dates[0]).toBe('2026-12-07');
      expect(w0.dates[6]).toBe('2026-12-13');

      const w1 = getUtc8WeekRange(1, ms);
      expect(w1.dateFrom).toBe('2026-12-14');
      expect(w1.dateTo).toBe('2026-12-20');
      expect(w1.shortRange).toBe('12.14 - 12.20');
      expect(w1.dates).toHaveLength(7);
    });
  });

  describe('4 fixed period windows', () => {
    it('defines exactly 4 periods (early/mid/afternoon/evening) with no ALL period', () => {
      expect(PERIOD_ORDER).toEqual(['early', 'mid', 'afternoon', 'evening']);
      expect(PERIODS.early.rows).toBe(10);
      expect(PERIODS.mid.rows).toBe(10);
      expect(PERIODS.afternoon.rows).toBe(10);
      expect(PERIODS.evening.rows).toBe(12);

      const midMeta = getPeriodRowTimes('mid');
      expect(midMeta.slots).toEqual([
        '10:00',
        '10:30',
        '11:00',
        '11:30',
        '12:00',
        '12:30',
        '13:00',
        '13:30',
        '14:00',
        '14:30',
      ]);
      expect(midMeta.hourLabels).toEqual(['10:00', '11:00', '12:00', '13:00', '14:00']);
      expect(midMeta.hours).toEqual([10, 11, 12, 13, 14]);

      const eveMeta = getPeriodRowTimes('evening');
      expect(eveMeta.slots[0]).toBe('18:00');
      expect(eveMeta.slots[eveMeta.slots.length - 1]).toBe('23:30');
      expect(eveMeta.hourLabels).toEqual(['18:00', '19:00', '20:00', '21:00', '22:00', '23:00']);
    });
  });

  describe('Tier summary & default price tier selection', () => {
    it('formats positive tiers sorted ascending and returns empty copy when none', () => {
      expect(formatStudentTierSummary({ '21': 4, '16': 8, '18': 0 })).toBe('16积分×8 · 21积分×4');
      expect(formatStudentTierSummary({})).toBe('暂无待排课次');
      expect(formatStudentTierSummary({ '16': 0 })).toBe('暂无待排课次');
    });

    it('picks max-count tier, tie-breaks ascending, and falls back to all', () => {
      expect(pickDefaultPriceTierForStudent(null)).toBe('all');
      expect(pickDefaultPriceTierForStudent(null, [18, 21])).toBe('all');
      expect(pickDefaultPriceTierForStudent(null, [16, 18, 21])).toBe('all');

      const tom = makeStudent({
        id: 'stu_tom',
        nickname: 'TomZ01',
        tiersByPrice: { '21': 10, '18': 4 },
        totalUnscheduledCount: 14,
      });
      expect(pickDefaultPriceTierForStudent(tom, [16, 18, 21])).toBe('21');

      const tieStudent = makeStudent({
        id: 'stu_tie',
        nickname: 'TieZ01',
        tiersByPrice: { '21': 4, '18': 4 },
        totalUnscheduledCount: 8,
      });
      expect(pickDefaultPriceTierForStudent(tieStudent, [16, 18, 21])).toBe('18');

      const emptyStudent = makeStudent({
        id: 'stu_zero',
        nickname: 'ZeroZ01',
        tiersByPrice: {},
        totalUnscheduledCount: 0,
      });
      expect(pickDefaultPriceTierForStudent(emptyStudent, [16, 18])).toBe('all');
      expect(pickDefaultPriceTierForStudent(emptyStudent, [18, 21])).toBe('all');
    });
  });

  describe('Zero-free filtering & 3-case PRD sorting', () => {
    const dates = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];

    it('excludes teachers with 0 open slots in selected period and tracks hiddenCount', () => {
      const tOpenMid = makeTeacher({
        teacherId: 't1',
        displayName: 'Alpha',
        availableByDate: { '2026-12-08': ['10:00', '10:30'] },
      });
      const tOnlyEvening = makeTeacher({
        teacherId: 't2',
        displayName: 'Beta',
        availableByDate: { '2026-12-08': ['19:00', '19:30'] },
      });

      expect(countTeacherOpenSlotsInPeriod(tOpenMid, dates, 'mid')).toBe(2);
      expect(countTeacherOpenSlotsInPeriod(tOnlyEvening, dates, 'mid')).toBe(0);

      const res = sortAndFilterTeachers({
        teachers: [tOpenMid, tOnlyEvening],
        dates,
        periodKey: 'mid',
        priceFilter: '16',
      });
      expect(res.visible).toHaveLength(1);
      expect(res.visible[0].teacher.teacherId).toBe('t1');
      expect(res.hiddenCount).toBe(1);
    });

    it('sorts Case 1 (selectedStudent): taughtBefore -> price distance -> weeklyBookedCount -> openInPeriod -> name', () => {
      const student = makeStudent({
        id: 'stu_1',
        nickname: 'AliceZ12',
        tiersByPrice: { '16': 8 },
      });
      const tTaughtHigherTier = makeTeacher({
        teacherId: 't1',
        displayName: 'Zed',
        priceTierPoints: 18,
        taughtBefore: true,
        weeklyBookedCount: 20,
        availableByDate: { '2026-12-08': ['10:00'] },
      });
      const tNotTaughtSamePriceLowLoad = makeTeacher({
        teacherId: 't2',
        displayName: 'Amy',
        priceTierPoints: 16,
        taughtBefore: false,
        weeklyBookedCount: 5,
        availableByDate: { '2026-12-08': ['10:00', '10:30', '11:00'] },
      });
      const tNotTaughtSamePriceHighLoad = makeTeacher({
        teacherId: 't3',
        displayName: 'Ben',
        priceTierPoints: 16,
        taughtBefore: false,
        weeklyBookedCount: 12,
        availableByDate: { '2026-12-08': ['10:00', '10:30', '11:00', '11:30'] },
      });
      const tNotTaughtFarPrice = makeTeacher({
        teacherId: 't4',
        displayName: 'Cal',
        priceTierPoints: 21,
        taughtBefore: false,
        weeklyBookedCount: 2,
        availableByDate: { '2026-12-08': ['10:00'] },
      });

      const res = sortAndFilterTeachers({
        teachers: [tNotTaughtFarPrice, tNotTaughtSamePriceHighLoad, tNotTaughtSamePriceLowLoad, tTaughtHigherTier],
        dates,
        periodKey: 'mid',
        priceFilter: 'all',
        selectedStudent: student,
      });

      expect(res.visible.map((v) => v.teacher.teacherId)).toEqual(['t1', 't2', 't3', 't4']);
    });

    it('sorts Case 2 (selectedClass): assigned teacher -> price distance -> weeklyBookedCount -> openInPeriod', () => {
      const cls = makeClass({
        id: 'cls_1',
        name: 'KET Sprint',
        teacherProfileId: 't_assigned',
        teacherDisplayName: 'David',
        feePointsPerLesson: 16,
      });
      const tAssigned = makeTeacher({
        teacherId: 't_assigned',
        displayName: 'David',
        priceTierPoints: 16,
        weeklyBookedCount: 20,
        availableByDate: { '2026-12-08': ['10:00'] },
      });
      const tOtherLowLoad = makeTeacher({
        teacherId: 't_other',
        displayName: 'Aaron',
        priceTierPoints: 16,
        weeklyBookedCount: 4,
        availableByDate: { '2026-12-08': ['10:00', '10:30', '11:00'] },
      });

      const res = sortAndFilterTeachers({
        teachers: [tOtherLowLoad, tAssigned],
        dates,
        periodKey: 'mid',
        priceFilter: 'all',
        selectedClass: cls,
      });
      expect(res.visible.map((v) => v.teacher.teacherId)).toEqual(['t_assigned', 't_other']);
    });

    it('sorts Case 3 (no target): openInPeriod desc -> weeklyBookedCount asc -> displayName asc', () => {
      const tMoreOpen = makeTeacher({
        teacherId: 't1',
        displayName: 'Zara',
        weeklyBookedCount: 18,
        availableByDate: { '2026-12-08': ['10:00', '10:30', '11:00'] },
      });
      const tLessOpenLowLoad = makeTeacher({
        teacherId: 't2',
        displayName: 'Adam',
        weeklyBookedCount: 4,
        availableByDate: { '2026-12-08': ['10:00', '10:30'] },
      });
      const tLessOpenHighLoad = makeTeacher({
        teacherId: 't3',
        displayName: 'Beth',
        weeklyBookedCount: 10,
        availableByDate: { '2026-12-08': ['10:00', '10:30'] },
      });

      const res = sortAndFilterTeachers({
        teachers: [tLessOpenHighLoad, tLessOpenLowLoad, tMoreOpen],
        dates,
        periodKey: 'mid',
        priceFilter: 'all',
      });
      expect(res.visible.map((v) => v.teacher.teacherId)).toEqual(['t1', 't2', 't3']);
    });
  });

  describe('A-Z index & 5/20 pagination cap', () => {
    it('shows letter index only when searchedStudents.length > 10 and extracts sorted A-Z initials', () => {
      const tenStudents = Array.from({ length: 10 }, (_, idx) => ({
        nickname: `${String.fromCharCode(65 + idx)}Student`,
      }));
      const elevenStudents = [...tenStudents, { nickname: 'zStudent' }, { nickname: 'AAnother' }];

      expect(shouldShowStudentLetterIndex(tenStudents)).toBe(false);
      expect(shouldShowStudentLetterIndex(elevenStudents)).toBe(true);
      expect(computeStudentLetters(elevenStudents)).toEqual([
        'A',
        'B',
        'C',
        'D',
        'E',
        'F',
        'G',
        'H',
        'I',
        'J',
        'Z',
      ]);
    });

    it('caps visibleCount at min(shown, total, 20) with step 5', () => {
      expect(BOARD_PAGE_STEP).toBe(5);
      expect(BOARD_MAX_SHOWN).toBe(20);
      expect(computeVisibleCount(5, 3)).toBe(3);
      expect(computeVisibleCount(5, 12)).toBe(5);
      expect(computeVisibleCount(10, 12)).toBe(10);
      expect(computeVisibleCount(25, 29)).toBe(20);
    });
  });

  describe('PageHeader store & API client', () => {
    it('sets and resets pageHeader override cleanly', () => {
      const store = usePageHeaderStore();
      expect(store.override).toBeNull();
      store.setOverride({
        title: '老师空闲大盘',
        subtitle: '本周 12.07 - 12.13 · 第 1 步 挑老师',
        showBack: true,
        hideBottomTabs: true,
      });
      expect(store.override?.title).toBe('老师空闲大盘');
      expect(store.override?.hideBottomTabs).toBe(true);
      store.reset();
      expect(store.override).toBeNull();
    });

    it('calls /api/dream/v1/scheduling/availability-contexts with optional encoded q', async () => {
      const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
      reqMock.mockResolvedValue({ students: [], classes: [] });

      await getAvailabilityContexts();
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/scheduling/availability-contexts');

      await getAvailabilityContexts('Ali ce');
      expect(reqMock).toHaveBeenCalledWith(
        '/api/dream/v1/scheduling/availability-contexts?q=Ali%20ce'
      );
    });
  });

  describe('Static & i18n UI audit guarantees', () => {
    const boardViewSource = fs.readFileSync(
      path.resolve(__dirname, '../src/views/scheduling/AvailabilityBoardView.vue'),
      'utf8'
    );
    const contextSheetSource = fs.readFileSync(
      path.resolve(__dirname, '../src/components/scheduling/AvailabilityContextSheet.vue'),
      'utf8'
    );
    const rulesSheetSource = fs.readFileSync(
      path.resolve(__dirname, '../src/components/scheduling/AvailabilityRulesSheet.vue'),
      'utf8'
    );
    const teacherCardSource = fs.readFileSync(
      path.resolve(__dirname, '../src/components/scheduling/AvailabilityTeacherCard.vue'),
      'utf8'
    );
    const routerSource = fs.readFileSync(
      path.resolve(__dirname, '../src/router/index.ts'),
      'utf8'
    );
    const appSource = fs.readFileSync(path.resolve(__dirname, '../src/App.vue'), 'utf8');
    const bottomTabBarSource = fs.readFileSync(
      path.resolve(__dirname, '../src/components/BottomTabBar.vue'),
      'utf8'
    );

    it('enforces zero <style>, zero text-slate-400, zero fixed inset-0, zero <select>, and zero module codes', () => {
      for (const src of [boardViewSource, contextSheetSource, rulesSheetSource, teacherCardSource]) {
        expect(src).toContain('Topee (https://topee.top)');
        expect(src).not.toContain('<style');
        expect(src).not.toContain('<select');
        expect(src).not.toMatch(/\btext-slate-400\b/);
        expect(src).not.toMatch(/\bM[0-5][A-E]?\b/);
      }
      expect(boardViewSource).not.toMatch(/\bfixed\s+inset-0\b/);
    });

    it('configures /scheduling/availability backTo: / and hideBottomTabs override', () => {
      expect(routerSource).toMatch(
        /path:\s*'\/scheduling\/availability'[\s\S]*?titleKey:\s*'scheduling\.boardTitle'[\s\S]*?backTo:\s*'\/'/
      );
      expect(appSource).toContain('pageHeaderStore.override?.hideBottomTabs');
      expect(bottomTabBarSource).toContain('pageHeaderStore.override?.hideBottomTabs');
    });

    it('gates ownership badge strictly to monitor role and routes Step 1 -> /calendar with mode & from=availability', () => {
      expect(teacherCardSource).toContain('v-if="role === \'monitor\'"');
      expect(boardViewSource).toContain("from: 'availability'");
      expect(boardViewSource).toContain("'GROUP_MAKEUP'");
      expect(boardViewSource).toContain("'GROUP'");
      expect(boardViewSource).toContain("'TEMP'");
    });

    it('clears pending debounce and resets remote search query whenever monitor search drops below 3 chars', () => {
      expect(contextSheetSource).toMatch(
        /watch\(searchQuery[\s\S]*?clearDebounce\(\);[\s\S]*?trimmed\.length >= 3[\s\S]*?else\s*\{\s*emit\('search-query',\s*''\);\s*\}/
      );
      expect(contextSheetSource).not.toContain('else if (trimmed.length === 0)');
      expect(boardViewSource).toContain('let contextSearchSeq = 0;');
      expect(boardViewSource).toContain('remoteStudents.value = null;');
    });

    it('uses GLOSSARY term 老师 (never 教师), pageTitle 老师空闲大盘, and zero module codes in scheduling i18n', () => {
      setLocale('zh-CN');
      expect(i18n.global.t('scheduling.boardTitle')).toBe('老师空闲大盘');
      expect(i18n.global.t('scheduling.rulesCards.r1Body')).not.toMatch(/\bM[0-5][A-E]?\b/);
      expect(i18n.global.t('scheduling.rulesCards.r5Body')).not.toMatch(/\bM[0-5][A-E]?\b/);
      expect(i18n.global.t('scheduling.rulesCards.r6Body')).not.toMatch(/\bM[0-5][A-E]?\b/);
      expect(i18n.global.t('scheduling.rulesCards.r7Body')).not.toMatch(/\bM[0-5][A-E]?\b/);
      expect(i18n.global.t('scheduling.capReachedHint')).not.toContain('教师');
      expect(i18n.global.t('scheduling.boardTitle')).not.toContain('教师');

      setLocale('en-US');
      expect(i18n.global.t('scheduling.boardTitle')).toBe('Teacher Availability');
      expect(i18n.global.t('scheduling.rulesGotIt')).toBe('Got It');
    });

    it('uses activePriceTiers from availability-contexts and never calls listAdminPriceTiers for monitor role', () => {
      expect(boardViewSource).toContain('contexts.activePriceTiers');
      expect(boardViewSource).toContain("activePoints.length === 0 && boardRole.value === 'admin'");
      expect(boardViewSource).not.toContain("boardRole.value === 'monitor'");
    });

    it('supports English formatting in formatStudentTierSummary', () => {
      expect(formatStudentTierSummary({ '16': 4, '21': 2 }, 'en')).toBe('16 Pts×4 · 21 Pts×2');
      expect(formatStudentTierSummary({}, 'en')).toBe('No pending lessons');
    });

    it('defaults priceFilter to all, wraps price tier pills with flex-wrap, and uses concise priceTierFilterLabel', () => {
      expect(boardViewSource).toContain("const priceFilter = ref<string>('all');");
      const priceTierSectionMatch = boardViewSource.match(
        /<!-- 4\. Original Price Tier Pills -->[\s\S]*?<!-- 5\. Period Window Pills/
      );
      expect(priceTierSectionMatch).not.toBeNull();
      const priceTierSection = priceTierSectionMatch![0];
      expect(priceTierSection).toContain('flex min-w-0 flex-1 flex-wrap items-center gap-1');
      expect(priceTierSection).not.toContain('overflow-x-auto');

      setLocale('zh-CN');
      expect(i18n.global.t('scheduling.priceTierFilterLabel')).toBe('价位');
      setLocale('en-US');
      expect(i18n.global.t('scheduling.priceTierFilterLabel')).toBe('Price Tier');
    });

    it('defaults periodKey to evening and wires dual 去排课 / 去课表 buttons with proper gating', () => {
      expect(boardViewSource).toContain("const periodKey = ref<PeriodKey>('evening');");
      expect(boardViewSource).toContain(
        ":show-calendar-action=\"boardRole !== 'parent' && !renewalModeActive\""
      );
      expect(boardViewSource).toContain('@open-calendar="openTeacherSchedule"');

      const openScheduleMatch = boardViewSource.match(
        /function openTeacherSchedule\(teacher: AvailabilityTeacherSummary\): void \{[\s\S]*?\n\}/
      );
      expect(openScheduleMatch).not.toBeNull();
      const openScheduleBody = openScheduleMatch![0];
      expect(openScheduleBody).toContain("from: 'availability-calendar'");
      expect(openScheduleBody).toContain('weekOffset: String(weekOffset.value)');
      expect(openScheduleBody).not.toContain('mode:');

      expect(teacherCardSource).toContain('showCalendarAction?: boolean;');
      expect(teacherCardSource).toContain("'open-calendar': [teacher: AvailabilityTeacherSummary];");
      expect(teacherCardSource).toContain('v-if="showCalendarAction"');
      expect(teacherCardSource).toContain("emit('open-calendar', teacher)");

      setLocale('zh-CN');
      expect(i18n.global.t('scheduling.pickTeacherBtn')).toBe('去排课');
      expect(i18n.global.t('scheduling.viewCalendarBtn')).toBe('去课表');

      setLocale('en-US');
      expect(i18n.global.t('scheduling.pickTeacherBtn')).toBe('Book');
      expect(i18n.global.t('scheduling.viewCalendarBtn')).toBe('Calendar');
    });
  });
});
