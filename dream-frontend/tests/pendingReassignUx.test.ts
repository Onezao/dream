/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../src/i18n';

const readSource = (relativePath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');

describe('Pending-Reassignment UX contracts', () => {
  it('exposes merged todo metadata fields and batch releasePendingTimeslots API', () => {
    const workspaceApi = readSource('src/api/workspace.ts');
    expect(workspaceApi).toContain('export interface OpsTodoSlotItemDto');
    expect(workspaceApi).toContain('timeslotIds?: string[]');
    expect(workspaceApi).toContain('ticketIds?: string[]');
    expect(workspaceApi).toContain('lessonCount?: number');
    expect(workspaceApi).toContain('slots?: OpsTodoSlotItemDto[]');
    expect(workspaceApi).toContain('isGroup?: boolean');
    expect(workspaceApi).toContain('className?: string');

    const attendanceApi = readSource('src/api/attendance.ts');
    expect(attendanceApi).toContain('export async function releasePendingTimeslots');
    expect(attendanceApi).toContain("'/api/dream/v1/attendance/pending-release'");
    expect(attendanceApi).toContain('export async function releasePendingTimeslot');
  });

  it('implements focused 3-tab workflow with collapsed unavailable list, inline 14-day move, and single reason input in M3bActionDrawerContent.vue', () => {
    const src = readSource('src/components/calendar/M3bActionDrawerContent.vue');

    expect(src).toContain('isStaffPendingReassign');
    expect(src).toContain('filterContiguousPendingCells');
    expect(src).toContain('computeInlineMoveSlots');
    expect(src).toContain('getWeekStartDatesCovering14Days');
    expect(src).toContain('getTeacherWeekGrid');
    expect(src).toContain('releasePendingTimeslots');
    expect(src).toContain('data-testid="m3b-pending-reassign-panel"');
    expect(src).toContain('data-testid="m3b-pending-tabs"');
    expect(src).toContain('data-testid="m3b-pending-unavailable-toggle"');
    expect(src).toContain('showUnavailableCandidates = ref(false)');
    expect(src).toContain('data-testid="m3b-pending-reason-input"');
    expect(src).toContain('showViewCalendarLink');
    expect(src).toContain("emit('viewCalendar'");
    expect(src).toContain("emit('openCalendarWeek'");
    expect(src).toContain('moveGridCache');
    expect(src).toContain('m3b-pending-empty-candidates');
    expect(src).toContain('m3b-pending-manual-move-toggle');
    expect(src).toContain('m3b-pending-pick-calendar-link');

    // Verify 100% Tailwind & no hand-rolled overlay
    expect(src).not.toContain('<style');
    expect(src).not.toContain('fixed inset-0');

    // Verify single reason input inside pending panel
    const panelStart = src.indexOf('data-testid="m3b-pending-reassign-panel"');
    const panelEnd = src.indexOf('<template v-else>', panelStart);
    expect(panelStart).toBeGreaterThan(-1);
    expect(panelEnd).toBeGreaterThan(panelStart);
    const panelBlock = src.slice(panelStart, panelEnd);
    expect(panelBlock.match(/v-model="reasonDraft"/g)).toHaveLength(1);
    expect(panelBlock).not.toContain('subModeLeaveOnly');
    expect(panelBlock).not.toContain('attributionTeacher');
    expect(panelBlock).not.toContain('attributionAdmin');
  });

  it('opens SUB_REQUIRED todos in-place with DreamBottomSheet and displays merged lesson count pill + className in OpsTodosView.vue', () => {
    const src = readSource('src/views/workspace/OpsTodosView.vue');

    expect(src).toContain('<DreamBottomSheet');
    expect(src).toContain('<M3bActionDrawerContent');
    expect(src).toContain('isInPlaceSubTodo');
    expect(src).toContain('activeSubConsecutiveCells');
    expect(src).toContain('ops-todo-lesson-count-pill');
    expect(src).toContain('item.lessonCount && item.lessonCount > 1');
    expect(src).toContain('item.isGroup');
    expect(src).toContain('item.className');
    expect(src).toContain(':show-view-calendar-link="true"');
    expect(src).toContain('@done="handleSubTodoDone"');
    expect(src).toContain('@view-calendar="handleViewSubCalendar"');
    expect(src).toContain('lessonDate: payload.lessonDate');
    expect(src).toContain('fetchTodos(false)');
    expect(src).not.toContain('<style');
    expect(src).not.toContain('fixed inset-0');
  });

  it('hides duplicate outer overrideReason input for staff PENDING_REASSIGN cells and honors route.query.lessonDate in CalendarView.vue', () => {
    const src = readSource('src/views/calendar/CalendarView.vue');

    expect(src).toContain('isSelectedCellStaffPendingReassign');
    expect(src).toContain('v-if="!selectedCell.timeslotId"');
    expect(src).toContain(':original-teacher-id="selectedCell.originalTeacherId ?? null"');
    expect(src).toContain("const qLessonDate = typeof route.query.lessonDate === 'string' ? route.query.lessonDate : '';");
    expect(src).toContain('getIsoMonday(qLessonDate)');
    expect(src).toContain('route.query.lessonDate,');
  });

  it('provides balanced zh-CN and en-US i18n keys for all pending reassignment UX labels', () => {
    const keys = [
      'workspaceShell.ops.lessonCountPill',
      'm3b.drawer.pendingTabAssign',
      'm3b.drawer.pendingTabMove',
      'm3b.drawer.pendingViewCalendar',
      'm3b.drawer.pendingPickOnCalendar',
      'm3b.drawer.pendingManualTimeToggle',
      'm3b.drawer.pendingManualTimeHide',
      'm3b.drawer.pendingReasonOptionalLabel',
      'm3b.drawer.pendingReasonRequiredLabel',
      'm3b.drawer.pendingEmptyCandidatesHint',
      'm3b.drawer.pendingLoadCandidatesError',
      'm3b.drawer.pendingUnavailableToggle',
      'm3b.drawer.pendingMoveLoading',
      'm3b.drawer.pendingMoveError',
      'm3b.drawer.pendingMoveEmpty',
      'm3b.drawer.pendingMoveMissingTeacher',
      'm3b.drawer.pendingMoveSelectedSummary',
      'm3b.drawer.pendingMoveConfirmBtn',
      'm3b.drawer.pendingAssignConfirmBtn',
      'm3b.drawer.pendingReturnStaffHint',
      'm3b.drawer.pendingReturnConfirmBtn',
      'm3b.drawer.pendingGroupPauseConfirmBtn',
      'm3b.drawer.pendingSlotStatusTag',
    ];

    for (const loc of ['zh-CN', 'en-US'] as const) {
      setLocale(loc);
      for (const key of keys) {
        const val = i18n.global.t(key, { n: 2, date: '2027-01-01', start: '09:00', end: '09:30' });
        expect(val).not.toBe(key);
        expect(val.length).toBeGreaterThan(0);
      }
    }
    setLocale('zh-CN');
  });

  it('uses valid zh-CN and en-US i18n keys in the Anomaly Refund panel of M3bActionDrawerContent.vue', () => {
    const src = readSource('src/components/calendar/M3bActionDrawerContent.vue');

    expect(src).not.toContain('dispatch.sheet.anomalyHint');
    expect(src).not.toContain('dispatch.sheet.anomalyRespTeacher');
    expect(src).not.toContain('dispatch.sheet.anomalyRespPlatform');

    const keys = [
      'dispatch.sheet.anomalyRefundHint',
      'dispatch.sheet.respTeacher',
      'dispatch.sheet.respPlatform',
    ];

    for (const key of keys) {
      expect(src).toContain(key);
    }

    for (const loc of ['zh-CN', 'en-US'] as const) {
      setLocale(loc);
      for (const key of keys) {
        const val = i18n.global.t(key);
        expect(val).not.toBe(key);
        expect(val.length).toBeGreaterThan(0);
      }
    }
    setLocale('zh-CN');
  });
});
