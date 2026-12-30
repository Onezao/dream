/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../src/i18n';
import { isWithinTempWindowUtc8 } from '../src/utils/schedulingStep2';

const readSource = (relativePath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');

describe('M3A-2 Parent 06:00-24:00 Temp Booking & M1B Single-Teacher Penetration', () => {
  it('ParentTempBookingSheet supports price tier, 1..4 consecutive slots, taught-before teacher filter, TEMP_1V1 submit, and MonitorContactSheet fallback', () => {
    const src = readSource('src/components/calendar/ParentTempBookingSheet.vue');

    expect(src).toContain('Topee (https://topee.top)');
    expect(src).toContain('DreamBottomSheet');
    expect(src).toContain('MonitorContactSheet');
    expect(src).toContain('getAvailabilityContexts');
    expect(src).toContain('getAvailabilityBoard');
    expect(src).toContain('submitSchedulingBatch');
    expect(src).toContain("mode: 'TEMP_1V1'");
    expect(src).toContain('([1, 2, 3, 4] as const)');
    expect(src).toContain('Number(b.taughtBefore) - Number(a.taughtBefore)');
    expect(src).toContain(':disabled="!canSubmit || submitting"');
    expect(src).toContain('parent-booking-no-credits');
    expect(src).toContain('parent-booking-contact-monitor-btn');
    expect(src).not.toContain('<style');
    expect(src).not.toContain('fixed inset-0');
  });

  it('TeacherDirectoryView parent card includes booking penetration action to /calendar', () => {
    const src = readSource('src/views/staff/TeacherDirectoryView.vue');

    expect(src).toContain('openParentTeacherSchedule(teacher.id)');
    expect(src).toContain("t('staff.bookTeacherSchedule')");
    expect(src).toContain("path: '/calendar'");
    expect(src).toContain("mode: 'parent-teacher-book'");
    expect(src).toContain('studentProfileId: activeChildId');
  });

  it('CalendarView integrates Student Week Grid 1..7d temp booking and M1B parent-teacher-book penetration', () => {
    const src = readSource('src/views/calendar/CalendarView.vue');

    expect(src).toContain('ParentTempBookingSheet');
    expect(src).toContain('isParentStudentTempBookable');
    expect(src).toContain('isWithinTempWindowUtc8(cell.lessonDate, calendarStore.serverNowTickMs)');
    expect(src).toContain("route.query.mode === 'parent-teacher-book'");
    expect(src).toContain("bookingMode: 'PARENT_TEACHER_PICK'");
    expect(src).toContain('parent-teacher-pick-back');
    expect(src).toContain("gateStore.requestBrowseNavigation(router, '/parent/teachers')");
    expect(src).toContain("cell.conflictReason === 'CHILD_CONFLICT'");
    expect(src).toContain("t('calendar.parentBooking.childConflictCell')");
    expect(src).toContain("t('calendar.parentBooking.unavailableCell')");
    expect(src).toContain('calendarStore.grid?.dateEffectivePriceMap?.[parentTempTarget.value.lessonDate]');
  });

  it('CalendarStore passes studentProfileId and bookingMode to getTeacherWeekGrid', () => {
    const src = readSource('src/stores/calendar.ts');

    expect(src).toContain("bookingMode?: 'PARENT_TEACHER_PICK'");
    expect(src).toContain('studentProfileId: bookingMode.value === \'PARENT_TEACHER_PICK\' ? pickStudentProfileId.value : undefined');
    expect(src).toContain('bookingMode: bookingMode.value');
  });

  it('validates 1..7 day window excludes today and >7 days', () => {
    const nowMs = Date.UTC(2026, 11, 13, 4, 0, 0); // 2026-12-13 12:00 UTC+8
    expect(isWithinTempWindowUtc8('2026-12-13', nowMs)).toBe(false);
    expect(isWithinTempWindowUtc8('2026-12-14', nowMs)).toBe(true);
    expect(isWithinTempWindowUtc8('2026-12-20', nowMs)).toBe(true);
    expect(isWithinTempWindowUtc8('2026-12-21', nowMs)).toBe(false);
  });

  it('provides zh-CN and en-US i18n keys for parentBooking and teacher directory action', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('staff.bookTeacherSchedule')).toBe('预约 / 查看可约课表');
    expect(i18n.global.t('calendar.parentBooking.childConflictCell')).toBe('有课');
    expect(i18n.global.t('calendar.parentBooking.unavailableCell')).toBe('不可约');
    expect(i18n.global.t('calendar.parentBooking.backToTeachers')).toBe('返回选老师');

    setLocale('en-US');
    expect(i18n.global.t('staff.bookTeacherSchedule')).toBe('Book / View Schedule');
    expect(i18n.global.t('calendar.parentBooking.childConflictCell')).toBe('Busy');
    expect(i18n.global.t('calendar.parentBooking.unavailableCell')).toBe('Unavailable');
    expect(i18n.global.t('calendar.parentBooking.backToTeachers')).toBe('Back to Teachers');
    setLocale('zh-CN');
  });
});
