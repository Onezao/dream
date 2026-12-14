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

  it('Calendar cell DTO exposes multi-courseware fields with legacy fallback fields intact', () => {
    const apiSrc = readSource('src/api/calendar.ts');

    expect(apiSrc).toContain('export interface CalendarCellCoursewareDto');
    expect(apiSrc).toContain('coursewareId: string;');
    expect(apiSrc).toContain('title: string | null;');
    expect(apiSrc).toContain('coverKey: string | null;');
    expect(apiSrc).toContain('levelId: string | null;');
    expect(apiSrc).toContain('levelNameEn: string | null;');
    expect(apiSrc).toContain('sampleImageKeys: string[];');
    expect(apiSrc).toContain('processNote: string;');
    expect(apiSrc).toContain('coursewares?: CalendarCellCoursewareDto[];');
    expect(apiSrc).toContain('coursewareTitle?: string | null;');
    expect(apiSrc).toContain('coursewareUrl?: string | null;');
    expect(apiSrc).toContain('processNote?: string | null;');
  });

  it('CalendarView renders multi-courseware cards, collapsed notes, sample thumbnails and lightbox', () => {
    const src = readSource('src/views/calendar/CalendarView.vue');

    expect(src).toContain('DreamImagePreviewModal');
    expect(src).toContain('CalendarCellCoursewareDto');
    expect(src).toContain('selectedCell.coursewares?.length');
    expect(src).toContain('v-for="(cw, cwIdx) in selectedCell.coursewares"');
    expect(src).toContain('data-testid="calendar-cell-courseware-card"');
    expect(src).toContain('data-testid="calendar-courseware-sample-thumb"');
    expect(src).toContain('data-testid="calendar-courseware-view-samples"');
    expect(src).toContain('data-testid="calendar-courseware-note-toggle"');
    expect(src).toContain('coursewareDisplayTitle(cw)');
    expect(src).toContain('cw.levelNameEn');
    expect(src).toContain('calendar.coursewares.levelLabel');
    expect(src).toContain('calendar.coursewares.viewSamples');
    expect(src).toContain('calendar.coursewares.noSamples');
    expect(src).toContain('calendar.coursewares.expandNote');
    expect(src).toContain('calendar.coursewares.collapseNote');
    expect(src).toContain('calendar.coursewares.title');

    // Note collapse: 40 code-point preview / 2 lines with per-courseware toggle state
    expect(src).toContain('COURSEWARE_NOTE_PREVIEW_MAX_CHARS = 40');
    expect(src).toContain('Array.from(note).length > COURSEWARE_NOTE_PREVIEW_MAX_CHARS');
    expect(src).toContain("note.includes('\\n')");
    expect(src).toContain('Array.from(note)');
    expect(src).toContain(".slice(0, COURSEWARE_NOTE_PREVIEW_MAX_CHARS)");
    expect(src).toContain(".replace(/[\\r\\n]+/g, ' ')");
    expect(src).toContain('line-clamp-2');
    expect(src).toContain('coursewareNoteExpanded[cw.coursewareId]');
    expect(src).toContain('toggleCoursewareNote(cw.coursewareId)');
    expect(src).toContain('coursewareNoteExpanded.value = {};');

    // Image URL resolution matches CoursewareLibraryView + first 3 thumbnails
    expect(src).toContain('function resolveCoursewareImageUrl');
    expect(src).toContain("keyOrUrl.startsWith('http://')");
    expect(src).toContain("keyOrUrl.startsWith('https://')");
    expect(src).toContain("keyOrUrl.startsWith('data:')");
    expect(src).toContain("keyOrUrl.startsWith('/')");
    expect(src).toContain('resolveCoursewarePreviewImages(item).slice(0, 3)');
    expect(src).toContain('selectedCellCoursewareThumbnails');
    expect(src).toContain('v-for="(imgUrl, thumbIdx) in selectedCellCoursewareThumbnails[cw.coursewareId]"');
    expect(src).toContain(':aria-label="`${t(\'common.clickToZoom\')} ${coursewareDisplayTitle(cw)} #${thumbIdx + 1}`"');
    expect(src).toContain('openCoursewareSamplePreview(cw, thumbIdx)');
    expect(src).toContain('openCoursewareSamplePreview(cw, 0)');
    expect(src).toContain(':images="coursewareImagePreview.images"');
    expect(src).toContain(':initial-index="coursewareImagePreview.initialIndex"');
    expect(src).toContain('sampleImageKeys ?? []');
    expect(src).toContain('resolveCoursewareImageUrl(item.coverKey)');

    // No raw 12-char courseware id shown in template
    expect(src).not.toContain('{{ cw.coursewareId }}');
  });

  it('CalendarView keeps legacy teaching details and ClassIn QR when coursewares are absent', () => {
    const src = readSource('src/views/calendar/CalendarView.vue');
    const teachingStart = src.indexOf('data-testid="calendar-cell-teaching-details"');
    expect(teachingStart).toBeGreaterThan(-1);
    const sectionEnd = src.indexOf('<M3bActionDrawerContent', teachingStart);
    const section = src.slice(teachingStart - 300, sectionEnd);

    expect(section).toContain('<template v-if="selectedCell.coursewares?.length">');
    expect(section).toContain('<template v-else>');
    expect(section).toContain('selectedCell.coursewareTitle');
    expect(section).toContain('selectedCell.processNote');
    expect(section).toContain('selectedCell.studentNote');
    expect(section).toContain('selectedCell.teacherClassinQrKey');
    expect(section).toContain("t('calendar.coursewareLabel')");
    expect(section).toContain('openCellClassinQrModal(selectedCell)');
    expect(src).toContain('<DreamImagePreviewModal');
    expect(src).not.toContain('<style');
    expect(src).not.toContain('fixed inset-0');
    expect(src).not.toContain('text-slate-400');
  });

  it('provides zh-CN and en-US i18n keys for calendar multi-courseware card and sample preview', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('calendar.coursewares.title')).toBe('在学课件');
    expect(i18n.global.t('calendar.coursewares.levelLabel')).toBe('级别');
    expect(i18n.global.t('calendar.coursewares.unknownTitle')).toBe('未知课件');
    expect(i18n.global.t('calendar.coursewares.viewSamples')).toBe('查看样图');
    expect(i18n.global.t('calendar.coursewares.noSamples')).toBe('暂无样图');
    expect(i18n.global.t('calendar.coursewares.expandNote')).toBe('展开');
    expect(i18n.global.t('calendar.coursewares.collapseNote')).toBe('收起');

    setLocale('en-US');
    expect(i18n.global.t('calendar.coursewares.title')).toBe('Courseware');
    expect(i18n.global.t('calendar.coursewares.levelLabel')).toBe('Level');
    expect(i18n.global.t('calendar.coursewares.unknownTitle')).toBe('Unknown Courseware');
    expect(i18n.global.t('calendar.coursewares.viewSamples')).toBe('View Samples');
    expect(i18n.global.t('calendar.coursewares.noSamples')).toBe('No sample images');
    expect(i18n.global.t('calendar.coursewares.expandNote')).toBe('Expand');
    expect(i18n.global.t('calendar.coursewares.collapseNote')).toBe('Collapse');
    setLocale('zh-CN');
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
