/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import i18n, { setLocale } from '../src/i18n';
import { useCalendarStore } from '../src/stores/calendar';
import {
  hydrateCalendarWeekGrid,
  type CompactCalendarWeekGridPayload,
} from '../src/utils/calendarHydration';
import type { LatestUndoableFixedBatchDto } from '../src/api/calendar';

describe('m3d batch undo & fixed rollback UI', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('captures and restores full draft snapshot including week1Template and week 2-4 adjustedWeeks losslessly', () => {
    const store = useCalendarStore();
    store.startDraft({
      mode: 'FIXED_4W',
      studentProfileId: 'stu000000001',
      priceTierPoints: 18,
      fromAvailability: true,
    });
    store.cycleOffset = 1;
    store.weekIndex = 3;
    store.templateSlots = [
      { weekday: 1, slotStartAt: '18:00' },
      { weekday: 3, slotStartAt: '19:00' },
    ];
    store.weekAdjusted = { 2: true, 3: false, 4: true };
    store.weekManualSlots = {
      2: [{ lessonDate: '2026-12-14', slotStartAt: '20:00' }],
      3: [],
      4: [{ lessonDate: '2026-12-28', slotStartAt: '17:30' }],
    };

    const snapshot = store.captureDraftSnapshot();
    expect(snapshot).not.toBeNull();

    // Mutate & clear to verify deep cloning
    store.templateSlots[0].slotStartAt = '08:00';
    store.weekManualSlots[2][0].slotStartAt = '09:00';
    store.clearDraft();
    store.error = 'stale error';

    expect(store.draftMode).toBeNull();
    expect(store.templateSlots).toEqual([]);
    expect(store.weekAdjusted).toEqual({ 1: false, 2: false, 3: false, 4: false });

    store.restoreDraftSnapshot(snapshot!);

    expect(store.draftMode).toBe('FIXED_4W');
    expect(store.draftStudentId).toBe('stu000000001');
    expect(store.draftPriceTier).toBe(18);
    expect(store.draftFromAvailability).toBe(true);
    expect(store.cycleOffset).toBe(1);
    expect(store.weekIndex).toBe(3);
    expect(store.error).toBe('');
    expect(store.templateSlots).toEqual([
      { weekday: 1, slotStartAt: '18:00' },
      { weekday: 3, slotStartAt: '19:00' },
    ]);
    expect(store.weekAdjusted).toEqual({ 1: false, 2: true, 3: false, 4: true });
    expect(store.weekManualSlots).toEqual({
      1: [],
      2: [{ lessonDate: '2026-12-14', slotStartAt: '20:00' }],
      3: [],
      4: [{ lessonDate: '2026-12-28', slotStartAt: '17:30' }],
    });
  });

  it('captures and restores GROUP_MAKEUP selectedMakeupSlots losslessly', () => {
    const store = useCalendarStore();
    store.startDraft({
      mode: 'GROUP_MAKEUP',
      classId: 'cls000000001',
    });
    store.selectedMakeupSlots = [
      { lessonDate: '2026-12-20', slotStartAt: '16:00' },
    ];

    const snapshot = store.captureDraftSnapshot();
    expect(snapshot).not.toBeNull();
    store.selectedMakeupSlots[0].slotStartAt = '10:00';
    store.clearDraft();

    store.restoreDraftSnapshot(snapshot!);
    expect(store.draftMode).toBe('GROUP_MAKEUP');
    expect(store.draftClassId).toBe('cls000000001');
    expect(store.selectedMakeupSlots).toEqual([
      { lessonDate: '2026-12-20', slotStartAt: '16:00' },
    ]);
  });

  it('preserves latestUndoableFixedBatch during compact calendar hydration', () => {
    const batch: LatestUndoableFixedBatchDto = {
      batchId: 'bat000000001',
      teacherId: 'tch000000001',
      teacherDisplayName: 'Teacher Amy',
      studentProfileId: 'stu000000001',
      studentNickname: 'Leo',
      createdAt: '2026-12-24T10:00:00.000Z',
      expiresAt: '2026-12-25T10:00:00.000Z',
      originalScheduledCount: 4,
      undoableCount: 3,
      skippedCount: 1,
      hasUnder3h: true,
      replacedRenewalOrderId: 'ord000000001',
      undoableSlots: [
        {
          timeslotId: 'ts0000000001',
          lessonDate: '2026-12-28',
          slotStartAt: '18:00',
          slotEndAt: '18:30',
        },
      ],
    };

    const compact: CompactCalendarWeekGridPayload = {
      compactVersion: 1,
      weekStartDate: '2026-12-28',
      weekEndDate: '2027-01-03',
      cycleIndex: 1,
      weekInCycle: 1,
      minTimeSlot: '10:00',
      maxTimeSlot: '22:00',
      visibleTimeSlots: ['18:00'],
      foldedGaps: [],
      serverNowMs: Date.parse('2026-12-24T12:00:00.000Z'),
      latestUndoableFixedBatch: batch,
      days: [
        {
          lessonDate: '2026-12-28',
          weekday: 1,
          cells: {
            '18:00': {
              color: 'ORANGE_FIXED',
              timeslotId: 'ts0000000001',
            },
          },
        },
      ],
    };

    const hydrated = hydrateCalendarWeekGrid(compact);
    expect(hydrated.latestUndoableFixedBatch).toEqual(batch);
  });

  it('registers all 6 batch undo error codes in both zh-CN and en-US', () => {
    const codes = [
      'SCHEDULE_BATCH_NOT_FOUND',
      'BATCH_MODE_NOT_UNDOABLE',
      'BATCH_UNDO_WINDOW_EXPIRED',
      'BATCH_NO_UNDOABLE_SLOTS',
      'BATCH_UNDO_UNDER_3H_CONFIRM_REQUIRED',
      'BATCH_UNDO_HOLD_REPLACEMENT_CONFIRM_REQUIRED',
    ];

    setLocale('zh-CN');
    for (const code of codes) {
      expect(i18n.global.te(`errors.${code}`)).toBe(true);
      expect(i18n.global.t(`errors.${code}`)).not.toBe(`errors.${code}`);
    }

    setLocale('en-US');
    for (const code of codes) {
      expect(i18n.global.te(`errors.${code}`)).toBe(true);
      expect(i18n.global.t(`errors.${code}`)).not.toBe(`errors.${code}`);
    }

    setLocale('zh-CN');
  });

  it('enforces CalendarView.vue UI contracts for both undo entry points', () => {
    const viewPath = path.resolve(__dirname, '../src/views/calendar/CalendarView.vue');
    const source = fs.readFileSync(viewPath, 'utf8');

    expect(source).toContain('data-testid="batch-undo-toast-banner"');
    expect(source).toContain('data-testid="batch-undo-reschedule-btn"');
    expect(source).toContain('data-testid="fixed-undo-batch-banner"');
    expect(source).toContain('data-testid="fixed-undo-open-modal-btn"');
    expect(source).toContain('data-testid="fixed-undo-confirm-modal"');
    expect(source).toContain(':error-message="fixedUndoModalError"');
    expect(source).toContain('calendarNowMs.value >= expiresMs');
    expect(source).toContain('restoreDraftSnapshot');
    expect(source).toContain('captureDraftSnapshot');
    expect(source).toContain('border-orange-300');
    expect(source).toContain('bg-orange-50');
    expect(source).toContain('text-orange-900');
    expect(source).not.toContain('<style');
    expect(source).not.toContain('text-slate-400');
    expect(source).not.toContain('fixed inset-0');
  });
});
