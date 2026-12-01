/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { defineStore } from 'pinia';
import { ref } from 'vue';
import {
  getGroupClassWeekGrid,
  getStudentWeekGrid,
  getTeacherWeekGrid,
  type CalendarWeekGridDto,
} from '../api/calendar';
import type { SchedulingBatchMode } from '../api/scheduling';

export type CalendarViewKind = 'TEACHER' | 'STUDENT' | 'GROUP_CLASS';
export type WeekDraftState = 'TEMPLATE' | 'FOLLOW_TEMPLATE' | 'ADJUSTED' | 'CONFLICT_PENDING';

export interface DraftSlotItem {
  lessonDate: string;
  slotStartAt: string;
}

export const useCalendarStore = defineStore('calendar', () => {
  const viewKind = ref<CalendarViewKind>('TEACHER');
  const targetId = ref('');
  const cycleOffset = ref(0);
  const weekIndex = ref(1);
  const grid = ref<CalendarWeekGridDto | null>(null);
  const loading = ref(false);
  const error = ref('');

  // Multi-week scheduling draft state (M3D)
  const draftMode = ref<SchedulingBatchMode | null>(null);
  const draftStudentId = ref('');
  const draftClassId = ref('');
  const draftPriceTier = ref<number | undefined>(undefined);
  const weekStates = ref<Record<number, WeekDraftState>>({
    1: 'TEMPLATE',
    2: 'FOLLOW_TEMPLATE',
    3: 'FOLLOW_TEMPLATE',
    4: 'FOLLOW_TEMPLATE',
  });
  const draftSlotsByWeek = ref<Record<number, DraftSlotItem[]>>({
    1: [],
    2: [],
    3: [],
    4: [],
  });
  const flashSlotKeys = ref<string[]>([]);

  async function fetchGrid(params?: {
    kind?: CalendarViewKind;
    id?: string;
    cycleOffset?: number;
    weekIndex?: number;
  }): Promise<void> {
    if (params?.kind) viewKind.value = params.kind;
    if (params?.id !== undefined) targetId.value = params.id;
    if (params?.cycleOffset !== undefined) cycleOffset.value = params.cycleOffset;
    if (params?.weekIndex !== undefined) weekIndex.value = params.weekIndex;

    if (!targetId.value) {
      grid.value = null;
      return;
    }

    loading.value = true;
    error.value = '';
    try {
      if (viewKind.value === 'TEACHER') {
        grid.value = await getTeacherWeekGrid({
          teacherId: targetId.value,
          cycleOffset: cycleOffset.value,
          weekIndex: weekIndex.value,
        });
      } else if (viewKind.value === 'STUDENT') {
        grid.value = await getStudentWeekGrid({
          studentProfileId: targetId.value,
          cycleOffset: cycleOffset.value,
          weekIndex: weekIndex.value,
        });
      } else {
        grid.value = await getGroupClassWeekGrid({
          classId: targetId.value,
          cycleOffset: cycleOffset.value,
          weekIndex: weekIndex.value,
        });
      }
    } catch (err: unknown) {
      error.value = err instanceof Error ? err.message : 'Failed to load calendar';
    } finally {
      loading.value = false;
    }
  }

  function startDraft(params: {
    mode: SchedulingBatchMode;
    studentProfileId?: string;
    classId?: string;
    priceTierPoints?: number;
  }): void {
    draftMode.value = params.mode;
    draftStudentId.value = params.studentProfileId ?? '';
    draftClassId.value = params.classId ?? '';
    draftPriceTier.value = params.priceTierPoints;
    weekStates.value = {
      1: 'TEMPLATE',
      2: 'FOLLOW_TEMPLATE',
      3: 'FOLLOW_TEMPLATE',
      4: 'FOLLOW_TEMPLATE',
    };
    draftSlotsByWeek.value = { 1: [], 2: [], 3: [], 4: [] };
  }

  function toggleDraftSlot(lessonDate: string, slotStartAt: string): void {
    const week = weekIndex.value;
    const current = draftSlotsByWeek.value[week] ?? [];
    const idx = current.findIndex(
      (s) => s.lessonDate === lessonDate && s.slotStartAt === slotStartAt
    );
    if (idx >= 0) {
      current.splice(idx, 1);
    } else {
      current.push({ lessonDate, slotStartAt });
    }
    draftSlotsByWeek.value[week] = [...current];
    if (week > 1) {
      weekStates.value[week] = 'ADJUSTED';
    }
  }

  function restoreWeekToTemplate(week: number): void {
    if (week <= 1) return;
    const templateSlots = draftSlotsByWeek.value[1] ?? [];
    const dayShift = (week - 1) * 7;
    draftSlotsByWeek.value[week] = templateSlots.map((slot) => {
      const [y, m, d] = slot.lessonDate.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d + dayShift));
      return {
        lessonDate: dt.toISOString().slice(0, 10),
        slotStartAt: slot.slotStartAt,
      };
    });
    weekStates.value[week] = 'FOLLOW_TEMPLATE';
  }

  function clearDraft(): void {
    draftMode.value = null;
    draftStudentId.value = '';
    draftClassId.value = '';
    draftPriceTier.value = undefined;
    draftSlotsByWeek.value = { 1: [], 2: [], 3: [], 4: [] };
  }

  function triggerFlashSlots(keys: string[]): void {
    flashSlotKeys.value = [...keys];
    setTimeout(() => {
      flashSlotKeys.value = [];
    }, 1000);
  }

  return {
    viewKind,
    targetId,
    cycleOffset,
    weekIndex,
    grid,
    loading,
    error,
    draftMode,
    draftStudentId,
    draftClassId,
    draftPriceTier,
    weekStates,
    draftSlotsByWeek,
    flashSlotKeys,
    fetchGrid,
    startDraft,
    toggleDraftSlot,
    restoreWeekToTemplate,
    clearDraft,
    triggerFlashSlots,
  };
});
