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
    expect(calendarViewSource).toContain('v-if="(isFamilyTabMode || isParentOnly) && familyChildren.length > 1"');
    expect(calendarViewSource).toContain('v-if="isFamilyEmpty"');
    expect(calendarViewSource).toContain("t('calendar.familyNoChildrenTitle')");
    expect(calendarViewSource).toContain("t('calendar.goManageChildren')");
    expect(calendarViewSource).toContain("router.push('/profile')");

    setLocale('zh-CN');
    expect(i18n.global.t('calendar.familyNoChildrenTitle')).toBe('暂无自家孩子档案');
    expect(i18n.global.t('calendar.goManageChildren')).toBe('前往管理多孩档案');

    setLocale('en-US');
    expect(i18n.global.t('calendar.familyNoChildrenTitle')).toBe('No Child Profiles Yet');
    expect(i18n.global.t('calendar.goManageChildren')).toBe('Manage Child Profiles');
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
});
