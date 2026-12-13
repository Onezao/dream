/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../src/i18n';

const readSource = (relativePath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');

describe('M3A-3 & M3A-4 Group Class Grid, Multi-Teacher Load & Idle-Slot Booking UI', () => {
  it('ClassManagementView includes Weekly Schedule entry navigating to /calendar?classId=...', () => {
    const src = readSource('src/views/classes/ClassManagementView.vue');

    expect(src).toContain('openClassWeekCalendar(item)');
    expect(src).toContain("path: '/calendar'");
    expect(src).toContain('classId: item.id');
    expect(src).toContain('class-week-calendar-btn-');
    expect(src).toContain("$t('classes.weekCalendarBtn')");
  });

  it('GroupMakeupQuickSheet submits GROUP_MAKEUP batch and obeys Tailwind/DreamBottomSheet rules', () => {
    const src = readSource('src/components/calendar/GroupMakeupQuickSheet.vue');

    expect(src).toContain('Topee (https://topee.top)');
    expect(src).toContain('DreamBottomSheet');
    expect(src).toContain('submitSchedulingBatch');
    expect(src).toContain("mode: 'GROUP_MAKEUP'");
    expect(src).toContain('group-makeup-submit-btn');
    expect(src).not.toContain('<style');
    expect(src).not.toContain('fixed inset-0');
  });

  it('MonitorTeachersLoadSheet renders weekly load progress bars and obeys Tailwind/DreamBottomSheet rules', () => {
    const src = readSource('src/components/calendar/MonitorTeachersLoadSheet.vue');

    expect(src).toContain('Topee (https://topee.top)');
    expect(src).toContain('DreamBottomSheet');
    expect(src).toContain('weeklyBookedCount');
    expect(src).toContain('weeklyCapacity');
    expect(src).toContain("emit('select', teacherId)");
    expect(src).not.toContain('<style');
    expect(src).not.toContain('fixed inset-0');
  });

  it('QuickTrialStudentForm calls createMonitorTrialStudent/createAdminTrialStudent and obeys Tailwind rules', () => {
    const src = readSource('src/components/calendar/QuickTrialStudentForm.vue');

    expect(src).toContain('Topee (https://topee.top)');
    expect(src).toContain('createMonitorTrialStudent');
    expect(src).toContain('createAdminTrialStudent');
    expect(src).toContain("mode: 'quick'");
    expect(src).toContain('quick-trial-toggle-btn');
    expect(src).toContain('quick-trial-submit-btn');
    expect(src).not.toContain('<style');
    expect(src).not.toContain('fixed inset-0');
  });

  it('M3bActionDrawerContent hides 1v1 student-leave and change-student in GROUP mode', () => {
    const src = readSource('src/components/calendar/M3bActionDrawerContent.vue');

    expect(src).toContain("v-if=\"timeslotId && !isGroup && isScheduled && !started\"");
    expect(src).toContain("openPanel('LEAVE_1V1')");
    expect(src).toContain("v-if=\"timeslotId && !isGroup && !isCrossRescue && isScheduled && !started\"");
    expect(src).toContain("openPanel('CHANGE_STUDENT')");
  });

  it('CalendarView integrates M3A-3 group pending pool, archived banners, and in-place GREEN_OPEN makeup sheet', () => {
    const src = readSource('src/views/calendar/CalendarView.vue');

    expect(src).toContain('data-testid="group-unscheduled-summary"');
    expect(src).toContain('calendarStore.grid.groupMeta.unscheduledCount');
    expect(src).toContain('data-testid="group-schedule-makeup-btn"');
    expect(src).toContain('data-testid="group-archived-readonly-banner"');
    expect(src).toContain('data-testid="student-archived-readonly-banner"');
    expect(src).toContain('GroupMakeupQuickSheet');
    expect(src).toContain("cell.color === 'GREEN_OPEN'");
    expect(src).toContain('cell.spanRows === 2');
  });

  it('CalendarView integrates M3A-4 sticky teacher load card, MonitorTeachersLoadSheet, and enhanced quickBookMode', () => {
    const src = readSource('src/views/calendar/CalendarView.vue');

    expect(src).toContain('data-testid="sticky-teacher-load-card"');
    expect(src).toContain('MonitorTeachersLoadSheet');
    expect(src).toContain('getMonitorTeachersLoad');
    expect(src).toContain('QuickTrialStudentForm');
    expect(src).toContain('data-testid="quick-book-student-meta"');
    expect(src).toContain('data-testid="quick-book-cross-monitor-notice"');
    expect(src).toContain('data-testid="quick-book-consume-ts-notice"');
    expect(src).toContain('data-testid="quick-book-cross-tier-warning"');
    expect(src).toContain('data-testid="quick-book-payment-warning"');
    expect(src).toContain('bg-amber-50');
    expect(src).toContain('border-amber-200');
    expect(src).toContain('data-testid="quick-book-payment-confirm-checkbox"');
    expect(src).toContain('quickBookPaymentConfirmed = ref(false)');
    expect(src).toContain("mode: 'TEMP_1V1'");
    expect(src).toContain('quickBookAndOrder');
  });

  it('SchedulingStudentCandidateDto exposes tiersByPrice, contactPhoneLast4, and lastPaid1v1HolderMonitorName', () => {
    const src = readSource('src/api/scheduling.ts');

    expect(src).toContain('tiersByPrice: Array<{ priceTierPoints: number; unscheduledCount: number }>');
    expect(src).toContain('contactPhoneLast4: string | null');
    expect(src).toContain('lastPaid1v1HolderMonitorName: string | null');
    expect(src).toContain('isCrossMonitorLastHolder: boolean');
  });

  it('provides zh-CN and en-US i18n keys for M3A-3 and M3A-4 UI', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('classes.weekCalendarBtn')).toBe('周课表');
    expect(i18n.global.t('calendar.groupClass.scheduleOrMakeupBtn')).toBe('+ 小班排课/补排');
    expect(i18n.global.t('calendar.teachersLoad.drawerTitle')).toBe('本周老师负荷透视');
    expect(i18n.global.t('calendar.quickBook.newTrialBtn')).toBe('+ 快速建试课档');

    setLocale('en-US');
    expect(i18n.global.t('classes.weekCalendarBtn')).toBe('Weekly Schedule');
    expect(i18n.global.t('calendar.groupClass.scheduleOrMakeupBtn')).toBe('+ Schedule / Makeup');
    expect(i18n.global.t('calendar.teachersLoad.drawerTitle')).toBe('Weekly Teacher Load');
    expect(i18n.global.t('calendar.quickBook.newTrialBtn')).toBe('+ Quick Trial Profile');
    setLocale('zh-CN');
  });
});
