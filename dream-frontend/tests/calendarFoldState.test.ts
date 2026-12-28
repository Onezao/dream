/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../src/i18n';
import {
  areAllGapsExpanded,
  createFoldState,
  isGapExpanded,
  isSlotHiddenByFoldGaps,
  toggleAllFoldGapsState,
  toggleFoldGapState,
  type FoldGapRange,
} from '../src/utils/calendarFoldState';

describe('calendarFoldState (D1-A split-resistant fold state)', () => {
  const initialGaps: FoldGapRange[] = [
    { startAt: '06:00', endAt: '12:00' },
    { startAt: '18:00', endAt: '24:00' },
  ];

  it('keeps full-day expanded when a folded gap splits after opening a middle slot', () => {
    let state = createFoldState();
    expect(areAllGapsExpanded(state, initialGaps)).toBe(false);

    state = toggleAllFoldGapsState(state, initialGaps);
    expect(state.isFullDayExpanded).toBe(true);
    expect(areAllGapsExpanded(state, initialGaps)).toBe(true);

    // Simulate opening 08:00-08:30, splitting 06:00-12:00 into two new gaps
    const splitGaps: FoldGapRange[] = [
      { startAt: '06:00', endAt: '08:00' },
      { startAt: '08:30', endAt: '12:00' },
      { startAt: '18:00', endAt: '24:00' },
    ];
    for (const gap of splitGaps) {
      expect(isGapExpanded(state, gap)).toBe(true);
    }
    expect(isSlotHiddenByFoldGaps(state, splitGaps, '07:00')).toBe(false);
    expect(isSlotHiddenByFoldGaps(state, splitGaps, '10:00')).toBe(false);
    expect(isSlotHiddenByFoldGaps(state, splitGaps, '20:00')).toBe(false);
  });

  it('keeps both sub-gaps expanded when a single expanded gap splits in the middle', () => {
    let state = createFoldState();
    state = toggleFoldGapState(state, initialGaps[0], initialGaps);
    expect(state.isFullDayExpanded).toBe(false);
    expect(isGapExpanded(state, initialGaps[0])).toBe(true);
    expect(isGapExpanded(state, initialGaps[1])).toBe(false);

    // Simulate opening 08:00-08:30 inside 06:00-12:00
    const splitGaps: FoldGapRange[] = [
      { startAt: '06:00', endAt: '08:00' },
      { startAt: '08:30', endAt: '12:00' },
      { startAt: '18:00', endAt: '24:00' },
    ];
    expect(isGapExpanded(state, splitGaps[0])).toBe(true);
    expect(isGapExpanded(state, splitGaps[1])).toBe(true);
    expect(isGapExpanded(state, splitGaps[2])).toBe(false);
    expect(isSlotHiddenByFoldGaps(state, splitGaps, '09:30')).toBe(false);
    expect(isSlotHiddenByFoldGaps(state, splitGaps, '20:00')).toBe(true);
  });

  it('collapses only the targeted sub-gap without collapsing sibling or other gaps', () => {
    let state = createFoldState();
    state = toggleFoldGapState(state, initialGaps[0], initialGaps);

    const splitGaps: FoldGapRange[] = [
      { startAt: '06:00', endAt: '08:00' },
      { startAt: '08:30', endAt: '12:00' },
      { startAt: '18:00', endAt: '24:00' },
    ];

    // Collapse 06:00-08:00 only
    state = toggleFoldGapState(state, splitGaps[0], splitGaps);
    expect(isGapExpanded(state, splitGaps[0])).toBe(false);
    expect(isGapExpanded(state, splitGaps[1])).toBe(true);
    expect(isGapExpanded(state, splitGaps[2])).toBe(false);
    expect(isSlotHiddenByFoldGaps(state, splitGaps, '07:00')).toBe(true);
    expect(isSlotHiddenByFoldGaps(state, splitGaps, '10:00')).toBe(false);
  });

  it('materializes sibling gaps when collapsing one gap from full-day expanded state', () => {
    let state = createFoldState();
    state = toggleAllFoldGapsState(state, initialGaps);
    expect(state.isFullDayExpanded).toBe(true);

    // Collapse morning gap only; evening gap should remain expanded
    state = toggleFoldGapState(state, initialGaps[0], initialGaps);
    expect(state.isFullDayExpanded).toBe(false);
    expect(isGapExpanded(state, initialGaps[0])).toBe(false);
    expect(isGapExpanded(state, initialGaps[1])).toBe(true);
    expect(isSlotHiddenByFoldGaps(state, initialGaps, '08:00')).toBe(true);
    expect(isSlotHiddenByFoldGaps(state, initialGaps, '20:00')).toBe(false);
  });

  it('resets everything via toggleAllFoldGapsState when all gaps are expanded or createFoldState', () => {
    let state = createFoldState();
    state = toggleAllFoldGapsState(state, initialGaps);
    state = toggleAllFoldGapsState(state, initialGaps);
    expect(state).toEqual(createFoldState());
  });
});

describe('Teacher full-day fold wiring & i18n contract', () => {
  const calendarViewSource = fs.readFileSync(
    path.resolve(__dirname, '../src/views/calendar/CalendarView.vue'),
    'utf8'
  );
  const calendarApiSource = fs.readFileSync(
    path.resolve(__dirname, '../src/api/calendar.ts'),
    'utf8'
  );

  it('adds TEACHER_PENDING_BIND_READONLY error messages in both zh-CN and en-US', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('errors.TEACHER_PENDING_BIND_READONLY')).toBe(
      '待绑定账号老师暂不可调整时段'
    );
    setLocale('en-US');
    expect(i18n.global.t('errors.TEACHER_PENDING_BIND_READONLY')).toBe(
      'Teacher account is pending bind and slots are read-only'
    );
  });

  it('includes optional status field on teacherMeta in calendar API types', () => {
    expect(calendarApiSource).toMatch(/teacherMeta\?:\s*\{[\s\S]*?status\?:\s*string;[\s\S]*?\}/);
  });

  it('wires full-day toggle for teacher week view (excluding Step 2 & parent pick) and guards override buttons', () => {
    expect(calendarViewSource).toContain(
      "calendarStore.viewKind === 'TEACHER' && !isParentTeacherPickMode.value"
    );
    expect(calendarViewSource).toContain('!isStep2Draft.value');
    expect(calendarViewSource).toContain('activeFoldedGapAtSlot.value.size > 0');
    expect(calendarViewSource).toContain('resetFoldState()');
    expect(calendarViewSource).toContain('calendarStore.targetId');
    expect(calendarViewSource).toContain('calendarStore.viewKind');
    expect(calendarViewSource).toContain('const canManageSelectedTeacherSlot = computed(');
    expect(calendarViewSource).toContain("teacherStatus === 'PENDING_BIND' || teacherStatus === 'RESIGNED'");
    expect(calendarViewSource).toContain(
      "v-if=\"canManageSelectedTeacherSlot && selectedCell.color === 'GRAY_OFF' && !selectedCell.isLocked\""
    );
    expect(calendarViewSource).toContain(
      "v-if=\"canManageSelectedTeacherSlot && selectedCell.color === 'GREEN_OPEN' && selectedCell.isTempOpen === true\""
    );
    expect(calendarViewSource).toContain(
      "v-if=\"canManageSelectedTeacherSlot && isStaff && !isFamilyTabMode && selectedCell.color === 'GREEN_OPEN'\""
    );
    expect(calendarViewSource).toContain(
      "v-if=\"canManageSelectedTeacherSlot && isStaff && !isFamilyTabMode && selectedCell.color === 'GRAY_OFF' && selectedCell.isLocked\""
    );
  });
});
