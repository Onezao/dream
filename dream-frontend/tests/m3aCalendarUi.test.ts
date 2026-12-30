/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import { useCalendarStore } from '../src/stores/calendar';
import * as calendarApi from '../src/api/calendar';
import i18n, { setLocale } from '../src/i18n';

jest.mock('../src/api/calendar', () => {
  const actual = jest.requireActual('../src/api/calendar');
  return {
    ...actual,
    getStudentWeekGrid: jest.fn(),
    getTeacherWeekGrid: jest.fn(),
    getGroupClassWeekGrid: jest.fn(),
  };
});

describe('M3A Calendar Tab 2 Isolation, Multi-Child Switcher & 10:00-16:00 Grid', () => {
  const calendarViewSource = fs.readFileSync(
    path.resolve(__dirname, '../src/views/calendar/CalendarView.vue'),
    'utf8'
  );
  const routerSource = fs.readFileSync(
    path.resolve(__dirname, '../src/router/index.ts'),
    'utf8'
  );

  beforeEach(() => {
    setActivePinia(createPinia());
    jest.clearAllMocks();
  });

  it('isolates /parent/schedule, /monitor/schedule, and /admin/schedule as family Tab 2 mode without empty staff cards', () => {
    expect(calendarViewSource).toContain(
      "new Set(['/parent/schedule', '/monitor/schedule', '/admin/schedule'])"
    );
    expect(calendarViewSource).toContain('const isFamilyTabMode = computed');
    expect(calendarViewSource).toContain('const showStaffControls = computed');
    expect(calendarViewSource).toContain('!isFamilyTabMode.value && !isTeacherScheduleMode.value && isStaff.value');
    expect(calendarViewSource).toContain('v-if="showStaffControls"');
    expect(calendarViewSource).toContain('v-if="!isFamilyTabMode && calendarStore.draftMode"');
    expect(calendarViewSource).toContain(':is-parent-only="isParentOnly || isFamilyTabMode"');
    expect(calendarViewSource).toContain(':is-staff="isStaff && !isFamilyTabMode"');
    expect(calendarViewSource).not.toContain('<style');
    expect(calendarViewSource).not.toContain('fixed inset-0');
    expect(calendarViewSource).not.toContain('<select');
  });

  it('hides child switcher for 0 or 1 child, renders empty guidance for 0 children, and shows pills only for >1 children', () => {
    expect(calendarViewSource).toContain('v-if="(isFamilyTabMode || isParentOnly) && !isParentTeacherPickMode && familyChildren.length > 1"');
    expect(calendarViewSource).toContain('v-if="isFamilyEmpty"');
    expect(calendarViewSource).toContain("t('calendar.familyNoChildrenTitle')");
    expect(calendarViewSource).toContain("t('calendar.goManageChildren')");
    expect(calendarViewSource).toContain("router.push('/profile')");

    setLocale('zh-CN');
    expect(i18n.global.t('calendar.familyNoChildrenTitle')).toBe('暂无自家学员档案');
    expect(i18n.global.t('calendar.goManageChildren')).toBe('前往管理多学员档案');

    setLocale('en-US');
    expect(i18n.global.t('calendar.familyNoChildrenTitle')).toBe('No Student Profiles Yet');
    expect(i18n.global.t('calendar.goManageChildren')).toBe('Manage Student Profiles');
  });

  it('preserves /scheduling/availability and /calendar management routes in router/index.ts', () => {
    expect(routerSource).toMatch(/path:\s*'\/parent\/schedule'[\s\S]*?component:\s*CalendarView/);
    expect(routerSource).toMatch(/path:\s*'\/monitor\/schedule'[\s\S]*?component:\s*CalendarView/);
    expect(routerSource).toMatch(/path:\s*'\/admin\/schedule'[\s\S]*?component:\s*CalendarView/);
    expect(routerSource).toMatch(/path:\s*'\/teacher\/schedule'[\s\S]*?component:\s*CalendarView/);
    expect(routerSource).toMatch(/path:\s*'\/calendar'[\s\S]*?component:\s*CalendarView/);
    expect(routerSource).toMatch(
      /path:\s*'\/scheduling\/availability'[\s\S]*?component:\s*AvailabilityBoardView/
    );
  });

  it('renders 12 visibleTimeSlots (10:00-15:30 for 10:00-16:00 empty week) and supports foldedGapAtSlot toggling', async () => {
    const emptySlots = [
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
      '15:00',
      '15:30',
    ];
    const mockGrid: calendarApi.CalendarWeekGridDto = {
      weekStartDate: '2026-12-07',
      weekEndDate: '2026-12-13',
      cycleIndex: 0,
      weekInCycle: 1,
      minTimeSlot: '10:00',
      maxTimeSlot: '15:30',
      visibleTimeSlots: emptySlots,
      foldedGaps: [],
      days: [],
    };
    const getStudentMock = calendarApi.getStudentWeekGrid as jest.MockedFunction<
      typeof calendarApi.getStudentWeekGrid
    >;
    getStudentMock.mockResolvedValue(mockGrid);

    const store = useCalendarStore();
    await store.fetchGrid({ kind: 'STUDENT', id: 'stu_00000001' });

    expect(getStudentMock).toHaveBeenCalledWith({
      studentProfileId: 'stu_00000001',
      cycleOffset: 0,
      weekIndex: 1,
    });
    expect(store.grid?.visibleTimeSlots).toHaveLength(12);
    expect(store.grid?.visibleTimeSlots[0]).toBe('10:00');
    expect(store.grid?.visibleTimeSlots[11]).toBe('15:30');
    expect(calendarViewSource).toContain('foldedGapAtSlot');
    expect(calendarViewSource).toContain('expandedGaps');
    expect(calendarViewSource).toContain('toggleFoldGap');
  });

  it('renders read-only student-unscheduled-summary below 7-Color Legend only in STUDENT non-draft view', () => {
    const legendIdx = calendarViewSource.indexOf("t('calendar.legendTitle')");
    const summaryIdx = calendarViewSource.indexOf('data-testid="student-unscheduled-summary"');
    expect(legendIdx).toBeGreaterThan(-1);
    expect(summaryIdx).toBeGreaterThan(legendIdx);

    const summaryBlockEnd = calendarViewSource.indexOf('<!-- Step 2 Draft Footer -->', summaryIdx);
    expect(summaryBlockEnd).toBeGreaterThan(summaryIdx);
    const summaryBlock = calendarViewSource.slice(summaryIdx - 120, summaryBlockEnd);

    expect(summaryBlock).toContain("v-if=\"calendarStore.viewKind === 'STUDENT' && !isStep2Draft\"");
    expect(summaryBlock).toContain("t('calendar.unscheduledSummaryLabel')");
    expect(summaryBlock).toContain("t('calendar.unscheduledSummaryZero')");
    expect(summaryBlock).toContain('formatUnscheduledSummaryItem(item)');
    expect(summaryBlock).not.toContain('@click');
    expect(summaryBlock).not.toContain('<button');
    expect(summaryBlock).not.toContain('<router-link');
    expect(summaryBlock).not.toMatch(/<a[\s>]/);
  });

  it('defines zh-CN and en-US unscheduled summary i18n keys without banned terms', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('calendar.unscheduledSummaryLabel')).toBe('待排课次：');
    expect(i18n.global.t('calendar.unscheduledSummaryZero')).toBe('0 节');
    expect(i18n.global.t('calendar.unscheduledSummarySeparator')).toBe('；');
    expect(i18n.global.t('calendar.unscheduledSummaryItem', { points: 180, count: 2 })).toBe(
      '180积分 × 2节'
    );
    expect(
      i18n.global.t('calendar.unscheduledSummaryItemWithPrep', { points: 200, count: 1 })
    ).toBe('200积分(含备课费) × 1节');
    expect(i18n.global.t('calendar.unscheduledSummaryLabel')).not.toContain('未排课次');
    expect(i18n.global.t('calendar.unscheduledSummaryLabel')).not.toContain('未排');

    setLocale('en-US');
    expect(i18n.global.t('calendar.unscheduledSummaryLabel')).toBe('Unscheduled:');
    expect(i18n.global.t('calendar.unscheduledSummaryZero')).toBe('0');
    expect(i18n.global.t('calendar.unscheduledSummarySeparator')).toBe('; ');
    expect(i18n.global.t('calendar.unscheduledSummaryItem', { points: 180, count: 2 })).toBe(
      '180 Pts × 2'
    );
    expect(
      i18n.global.t('calendar.unscheduledSummaryItemWithPrep', { points: 200, count: 1 })
    ).toBe('200 Pts (Prep) × 1');
  });

  it('stores and refreshes unscheduledSummary across child switches in useCalendarStore', async () => {
    const baseGrid: Omit<calendarApi.CalendarWeekGridDto, 'unscheduledSummary'> = {
      weekStartDate: '2026-12-07',
      weekEndDate: '2026-12-13',
      cycleIndex: 0,
      weekInCycle: 1,
      minTimeSlot: '10:00',
      maxTimeSlot: '15:30',
      visibleTimeSlots: ['10:00'],
      foldedGaps: [],
      days: [],
    };
    const getStudentMock = calendarApi.getStudentWeekGrid as jest.MockedFunction<
      typeof calendarApi.getStudentWeekGrid
    >;
    getStudentMock
      .mockResolvedValueOnce({
        ...baseGrid,
        unscheduledSummary: [
          { priceTierPoints: 180, extraPrepFeePoints: 0, count: 2 },
          { priceTierPoints: 200, extraPrepFeePoints: 10, count: 1 },
        ],
      })
      .mockResolvedValueOnce({
        ...baseGrid,
        unscheduledSummary: [],
      });

    const store = useCalendarStore();
    await store.fetchGrid({ kind: 'STUDENT', id: 'stu_00000001' });
    expect(store.grid?.unscheduledSummary).toEqual([
      { priceTierPoints: 180, extraPrepFeePoints: 0, count: 2 },
      { priceTierPoints: 200, extraPrepFeePoints: 10, count: 1 },
    ]);

    await store.fetchGrid({ kind: 'STUDENT', id: 'stu_00000002' });
    expect(store.targetId).toBe('stu_00000002');
    expect(store.grid?.unscheduledSummary).toEqual([]);
  });

  it('supports teacher schedule entry from /monitor/teachers and /admin/teachers with < Back and locked workbench tab', () => {
    const bottomNavSource = fs.readFileSync(
      path.resolve(__dirname, '../src/components/workspace/WorkspaceBottomNav.vue'),
      'utf8'
    );
    const pageHeaderSource = fs.readFileSync(
      path.resolve(__dirname, '../src/stores/pageHeader.ts'),
      'utf8'
    );

    expect(calendarViewSource).toContain('teacherOriginReturnPath');
    expect(calendarViewSource).toContain("qFrom === 'monitor-teachers'");
    expect(calendarViewSource).toContain("qFrom === 'admin-teachers'");
    expect(calendarViewSource).toContain("activeTab: 'workbench'");
    expect(calendarViewSource).toContain("t('calendar.teacherScheduleHeaderTitle'");
    expect(pageHeaderSource).toContain('activeTab?: WorkspaceTabKey;');
    expect(bottomNavSource).toContain('pageHeaderStore.override?.activeTab');

    setLocale('zh-CN');
    expect(i18n.global.t('calendar.teacherScheduleHeaderTitle', { name: 'David' })).toBe(
      'David 的课表'
    );
    setLocale('en-US');
    expect(i18n.global.t('calendar.teacherScheduleHeaderTitle', { name: 'David' })).toBe(
      "David's Schedule"
    );
  });

  it('supports student schedule entry from /calendar?from=students with < Back, locked workbench tab, and same-page reload', () => {
    expect(calendarViewSource).toContain('studentOriginReturnPath');
    expect(calendarViewSource).toContain("qFrom !== 'students'");
    expect(calendarViewSource).toContain("return '/admin/students';");
    expect(calendarViewSource).toContain("return '/monitor/students';");
    expect(calendarViewSource).toContain('studentOriginReturnPath.value,');
    expect(calendarViewSource).toContain("activeTab: 'workbench'");
    expect(calendarViewSource).toContain("t('calendar.studentScheduleHeaderTitle'");
    expect(calendarViewSource).toMatch(
      /route\.query\.teacherId,\s*route\.query\.studentProfileId,/
    );
    expect(calendarViewSource).not.toContain('<style');
    expect(calendarViewSource).not.toContain('fixed inset-0');
    expect(calendarViewSource).not.toContain('<select');

    setLocale('zh-CN');
    expect(i18n.global.t('calendar.studentScheduleHeaderTitle', { name: 'David' })).toBe(
      'David 的课表'
    );
    setLocale('en-US');
    expect(i18n.global.t('calendar.studentScheduleHeaderTitle', { name: 'David' })).toBe(
      "David's Schedule"
    );
  });

  it('supports student-only full-day expand/collapse toggle (06:00-24:00) with morning/evening smart fold gaps and i18n keys', async () => {
    expect(calendarViewSource).toContain('data-testid="calendar-expand-full-day-btn"');
    expect(calendarViewSource).toContain('v-if="canToggleFullDay"');
    expect(calendarViewSource).toContain("calendarStore.viewKind === 'STUDENT'");
    expect(calendarViewSource).toContain('!isStep2Draft.value');
    expect(calendarViewSource).toContain('activeFoldedGapAtSlot.value.size > 0');
    expect(calendarViewSource).toContain('const isAllGapsExpanded = computed(');
    expect(calendarViewSource).toContain('function toggleAllFoldGaps()');
    expect(calendarViewSource).toContain("t('calendar.collapseIdleSlots')");
    expect(calendarViewSource).toContain("t('calendar.expandFullDay')");

    setLocale('zh-CN');
    expect(i18n.global.t('calendar.expandFullDay')).toBe('展开全天 06-24');
    expect(i18n.global.t('calendar.collapseIdleSlots')).toBe('收起空闲时段');

    setLocale('en-US');
    expect(i18n.global.t('calendar.expandFullDay')).toBe('Expand 06:00–24:00');
    expect(i18n.global.t('calendar.collapseIdleSlots')).toBe('Collapse Idle');

    const slots: string[] = [];
    for (let i = 12; i <= 47; i += 1) {
      const h = String(Math.floor(i / 2)).padStart(2, '0');
      const m = i % 2 === 0 ? '00' : '30';
      slots.push(`${h}:${m}`);
    }
    const gaps = [
      { startAt: '06:00', endAt: '16:00', slotCount: 20 },
      { startAt: '22:00', endAt: '24:00', slotCount: 4 },
    ];
    const gapMap = new Map(gaps.map((g) => [g.startAt, g]));

    let expandedGaps: Record<string, boolean> = {};
    const isSlotHiddenByFold = (slotTime: string): boolean => {
      for (const gap of gapMap.values()) {
        if (expandedGaps[gap.startAt]) continue;
        if (slotTime > gap.startAt && slotTime < gap.endAt) {
          return true;
        }
      }
      return false;
    };
    const isAllGapsExpanded = (): boolean => {
      for (const key of gapMap.keys()) {
        if (!expandedGaps[key]) return false;
      }
      return true;
    };
    const toggleAllFoldGaps = (): void => {
      if (isAllGapsExpanded()) {
        expandedGaps = {};
        return;
      }
      const next: Record<string, boolean> = { ...expandedGaps };
      for (const key of gapMap.keys()) {
        next[key] = true;
      }
      expandedGaps = next;
    };

    // Default smart fold: morning (06:30-15:30) and evening (22:30-23:30) hidden
    expect(isAllGapsExpanded()).toBe(false);
    expect(isSlotHiddenByFold('06:00')).toBe(false); // bar slot
    expect(isSlotHiddenByFold('06:30')).toBe(true);
    expect(isSlotHiddenByFold('15:30')).toBe(true);
    expect(isSlotHiddenByFold('16:00')).toBe(false);
    expect(isSlotHiddenByFold('22:00')).toBe(false); // bar slot
    expect(isSlotHiddenByFold('22:30')).toBe(true);
    expect(isSlotHiddenByFold('23:30')).toBe(true);

    // Individual gap expand still keeps isAllGapsExpanded false until all expanded
    expandedGaps['06:00'] = true;
    expect(isAllGapsExpanded()).toBe(false);
    expect(isSlotHiddenByFold('06:30')).toBe(false);
    expect(isSlotHiddenByFold('22:30')).toBe(true);

    // Expand all reveals every slot from 06:00 to 23:30
    toggleAllFoldGaps();
    expect(isAllGapsExpanded()).toBe(true);
    expect(slots.filter((s) => isSlotHiddenByFold(s))).toEqual([]);

    // Collapse all resets to default smart fold
    toggleAllFoldGaps();
    expect(isAllGapsExpanded()).toBe(false);
    expect(isSlotHiddenByFold('06:30')).toBe(true);
    expect(isSlotHiddenByFold('23:30')).toBe(true);
  });
});
