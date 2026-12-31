/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../src/i18n';

const readSource = (relativePath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');

describe('Scheduled Drawer UX contracts (AC-3A-40)', () => {
  it('gates outer overrideReason strictly on !selectedCell.timeslotId and fixes is-cross-group-rescue in CalendarView.vue', () => {
    const src = readSource('src/views/calendar/CalendarView.vue');

    // No ghost reason input on any scheduled/completed cell
    expect(src).toContain('v-if="!selectedCell.timeslotId"');
    expect(src).not.toContain('v-if="!isSelectedCellStaffPendingReassign"');

    // Fixed cross-group rescue prop (must exclude owning monitor & admin)
    expect(src).not.toContain(':is-cross-group-rescue="Boolean(selectedCell.isNearUnder3h)"');
    expect(src).toContain(
      'selectedCell.monitorProfileId ? selectedCell.monitorProfileId !== myMonitorProfileId'
    );
    expect(src).toContain(
      "calendarStore.viewKind === 'TEACHER' && calendarStore.grid?.teacherMeta?.monitorProfileId !== myMonitorProfileId"
    );

    // Passes student nickname for proxy leave button copy
    expect(src).toContain(
      ':student-nickname="selectedCell.studentNickname || selectedCell.studentEnglishName || null"'
    );
  });

  it('implements canNavigateStudentQuickLinks with proper read-access rules in CalendarView.vue', () => {
    const src = readSource('src/views/calendar/CalendarView.vue');

    expect(src).toContain('const canNavigateStudentQuickLinks = computed(');
    expect(src).toContain('data-testid="calendar-cell-view-profile-link"');
    expect(src).toContain('data-testid="calendar-cell-view-schedule-link"');
    expect(src).toContain("v-if=\"calendarStore.viewKind !== 'STUDENT'\"");

    // Extract computed block and assert no canManageSelectedTeacherSlot coupling
    const start = src.indexOf('const canNavigateStudentQuickLinks = computed(');
    const end = src.indexOf('function goToSelectedStudentProfile', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = src.slice(start, end);
    expect(block).not.toContain('canManageSelectedTeacherSlot');
    expect(block).toContain("calendarStore.viewKind === 'GROUP_CLASS'");
    expect(block).toContain("calendarStore.viewKind === 'STUDENT'");
    expect(block).toContain('!cell.isReadOnly');
    expect(block).toContain('cell.monitorProfileId === myMonitorProfileId.value');

    // Summary card does not render priceTierPoints
    const cardStart = src.indexOf('data-testid="calendar-cell-full-student-name"');
    const cardEnd = src.indexOf('data-testid="calendar-cell-teaching-details"', cardStart);
    expect(cardStart).toBeGreaterThan(-1);
    expect(cardEnd).toBeGreaterThan(cardStart);
    expect(src.slice(cardStart, cardEnd)).not.toContain('priceTierPoints');
  });

  it('implements ConsecutiveLessonsBar.vue with <=1 hidden, ===2 single-line pill, and >=3 checkboxes', () => {
    const src = readSource('src/components/calendar/ConsecutiveLessonsBar.vue');

    expect(src).not.toContain('<style');
    expect(src).not.toContain('fixed inset-0');
    expect(src).toContain('v-if="items.length === 2"');
    expect(src).toContain('data-testid="consecutive-pill-single"');
    expect(src).toContain('data-testid="consecutive-pill-both"');
    expect(src).toContain('v-else-if="items.length >= 3"');
    expect(src).toContain('type="checkbox"');
    expect(src).toContain('anchorId?: string');
    expect(src).toContain('compact?: boolean');
    expect(src).toContain('if (props.modelValue.length <= 1) return;');
  });

  it('refactors M3bActionDrawerContent.vue streamlined staff drawer with 3-tier layout, status gating, and focused sub-panel header', () => {
    const src = readSource('src/components/calendar/M3bActionDrawerContent.vue');

    expect(src).not.toContain('<style');
    expect(src).not.toContain('fixed inset-0');
    expect(src).toContain('import ConsecutiveLessonsBar');
    expect(src).toContain('const isStreamlinedStaffDrawer = computed(');
    expect(src).toContain('data-testid="m3b-streamlined-entry"');
    expect(src).toContain('data-testid="m3b-streamlined-primary"');
    expect(src).toContain('data-testid="m3b-streamlined-secondary"');
    expect(src).toContain('data-testid="m3b-btn-unschedule-oops"');
    expect(src).toContain('data-testid="m3b-subpanel-header"');
    expect(src).toContain('data-testid="m3b-subpanel-back-btn"');
    expect(src).toContain('activePanelSupportsMultiSlot');

    // Extract streamlined block to verify exact rules
    const start = src.indexOf('<template v-if="isStreamlinedStaffDrawer">');
    const end = src.indexOf('<div v-else class="grid grid-cols-2 gap-2">', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = src.slice(start, end);

    // No disabled attendance button in streamlined branch
    expect(block).not.toContain('btnAttendanceDisabled');
    expect(block).toContain('v-if="started && !isGroup"');
    expect(block).toContain('v-if="!isScheduled && started && canAnomalyRefund"');
    // Uncompleted actions gated on isScheduled, not !started
    expect(block).not.toContain('isScheduled && !started');
    // REVOKE_SUB replaces ONE_STEP_SUB when isSubbed && ticketId
    expect(block).toContain('v-if="isSubbed && ticketId"');
    // ConsecutiveLessonsBar shown in both entry and focused sub-panel
    expect(block.match(/<ConsecutiveLessonsBar/g)).toHaveLength(2);
    // Entry hidden when activePanel !== 'NONE'
    expect(block).toContain('v-if="activePanel === \'NONE\'"');
    // Preserves isStaffPendingReassign and ANOMALY_REFUND real i18n keys
    expect(src).toContain('data-testid="m3b-pending-reassign-panel"');
    expect(src).toContain('dispatch.sheet.anomalyRefundHint');
    expect(src).toContain('dispatch.sheet.respTeacher');
    expect(src).toContain('dispatch.sheet.respPlatform');
  });

  it('provides balanced zh-CN and en-US i18n keys for streamlined drawer & summary quick links', () => {
    const keys = [
      'm3b.drawer.sectionPrimary',
      'm3b.drawer.sectionSecondary',
      'm3b.drawer.backToActions',
      'm3b.drawer.unscheduleOops',
      'm3b.drawer.unscheduleOopsGroup',
      'm3b.drawer.consecutiveTwoLabel',
      'm3b.drawer.consecutiveOnlyCurrent',
      'm3b.drawer.consecutiveSelectTwo',
      'calendar.summaryViewProfile',
      'calendar.summaryViewSchedule',
    ];

    for (const loc of ['zh-CN', 'en-US'] as const) {
      setLocale(loc);
      for (const key of keys) {
        const val = i18n.global.t(key, { time: '09:00', range: '09:00–10:00' });
        expect(val).not.toBe(key);
        expect(val.length).toBeGreaterThan(0);
      }
    }
    setLocale('zh-CN');
  });

  it('aligns TodayDispatchCellSheet.vue with AC-3A-40 streamlined 3-tier drawer and MOVE sub-panel', () => {
    const src = readSource('src/components/calendar/TodayDispatchCellSheet.vue');

    expect(src).not.toContain('<style');
    expect(src).not.toContain('fixed inset-0');

    // Reuses ConsecutiveLessonsBar in both entry and focused sub-panel
    expect(src).toContain('import ConsecutiveLessonsBar');
    expect(src.match(/<ConsecutiveLessonsBar/g)).toHaveLength(2);
    expect(src).not.toContain('data-testid="sheet-consecutive-section"');

    // Summary card quick links without priceTierPoints
    expect(src).toContain('const canNavigateStudentQuickLinks = computed(');
    expect(src).toContain('data-testid="dispatch-cell-view-profile-link"');
    expect(src).toContain('data-testid="dispatch-cell-view-schedule-link"');
    const summaryStart = src.indexOf('<!-- Context Summary Card -->');
    const summaryEnd = src.indexOf('<!-- Same-Screen Compare Toggle', summaryStart);
    expect(summaryStart).toBeGreaterThan(-1);
    expect(summaryEnd).toBeGreaterThan(summaryStart);
    expect(src.slice(summaryStart, summaryEnd)).not.toContain('priceTierPoints');

    // Preserves isYesterday read-only review, cross-group readonly, and Compare Mode
    expect(src).toContain('data-testid="sheet-yesterday-banner"');
    expect(src).toContain('data-testid="sheet-cross-readonly-banner"');
    expect(src).toContain('data-testid="sheet-compare-toggle"');
    expect(src).toContain('dispatch.sheet.btnAttendanceCorrection');

    // Extract entry view block (activePanel === 'NONE')
    const entryStart = src.indexOf('data-testid="dispatch-streamlined-entry"');
    const subHeaderStart = src.indexOf('data-testid="dispatch-subpanel-header-wrap"', entryStart);
    expect(entryStart).toBeGreaterThan(-1);
    expect(subHeaderStart).toBeGreaterThan(entryStart);
    const entryBlock = src.slice(entryStart, subHeaderStart);

    // No top green sameDayFreeSlots card in entry view
    expect(entryBlock).not.toContain('sameDayFreeSlots');
    expect(entryBlock).not.toContain('bg-emerald-50/70');
    expect(entryBlock).not.toContain('handleQuickSameDayMove');

    // 3-tier structure and nav links live strictly inside entry view
    expect(entryBlock).toContain('data-testid="dispatch-streamlined-primary"');
    expect(entryBlock).toContain('data-testid="dispatch-streamlined-secondary"');
    expect(entryBlock).toContain('data-testid="dispatch-btn-unschedule-oops"');
    expect(entryBlock).toContain('data-testid="dispatch-entry-nav-links"');

    // Attendance gated strictly on started (no disabled attendance button)
    expect(src).not.toContain('btnAttendanceDisabled');
    expect(entryBlock).toContain('v-if="started"');
    expect(entryBlock).toContain('data-testid="dispatch-btn-attendance"');
    expect(entryBlock).toContain("v-if=\"started && cell.status !== 'SCHEDULED' && cell.canAnomalyRefund\"");

    // Uncompleted actions are NOT hidden by !started
    expect(entryBlock).not.toContain('!started');

    // Focused sub-panel header with back button hides entry buttons & bottom nav links
    expect(src).toContain('data-testid="dispatch-subpanel-header"');
    expect(src).toContain('data-testid="dispatch-subpanel-back-btn"');
    expect(src).toContain("@click=\"activePanel = 'NONE'\"");
    expect(src).toContain('activePanelSupportsMultiSlot');

    // MOVE button logic: TEACHER + free slots -> grid move; otherwise MOVE sub-panel
    expect(src).toContain('function handleMoveButtonClick(): void');
    expect(src).toContain(
      "if (props.viewMode === 'TEACHER' && props.sameDayFreeSlots.length > 0)"
    );
    expect(src).toContain("openPanel('MOVE')");

    // MOVE sub-panel shows free slot pills or noSameDayFree + cross-day link
    const moveStart = src.indexOf('data-testid="dispatch-move-subpanel"');
    const moveEnd = src.indexOf('<!-- One-Step Substitution / Group Pause Panel -->', moveStart);
    expect(moveStart).toBeGreaterThan(-1);
    expect(moveEnd).toBeGreaterThan(moveStart);
    const moveBlock = src.slice(moveStart, moveEnd);
    expect(moveBlock).toContain('v-if="sameDayFreeSlots.length > 0"');
    expect(moveBlock).toContain('data-testid="dispatch-move-no-free"');
    expect(moveBlock).toContain('data-testid="dispatch-move-crossday-link"');
    expect(moveBlock).toContain("dispatch.sheet.noSameDayFree");
    expect(moveBlock).toContain("goWeekCalendar(isGroup && !isCrossRescue ? 'GROUP' : 'TEACHER')");
  });
});
