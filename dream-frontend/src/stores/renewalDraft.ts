/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { defineStore } from 'pinia';
import { ref } from 'vue';

export interface RenewalDraftSlot {
  weekIndex: number;
  weekday: number;
  startSlot: number;
}

export interface RenewalDraft {
  orderId: string;
  teacherProfileId: string | null;
  slots: RenewalDraftSlot[];
  preScheduleSlots?: Array<{ lessonDate: string; slotStartAt: string }>;
  source?: 'AUTO_RENEWAL' | 'PRE_SCHEDULED';
  preScheduleKind?: 'FIXED' | 'TEMP';
  selectedCount: number;
  updatedAt: number;
}

/**
 * In-memory hand-off for the "renewal reschedule" calendar mode.
 * The calendar writes a draft; the M2A edit sheet reads it once the user returns.
 * Never persisted: closing or refreshing the app discards the draft and leaves
 * the original HOLD untouched.
 */
export const useRenewalDraftStore = defineStore('renewalDraft', () => {
  const draft = ref<RenewalDraft | null>(null);

  function setDraft(next: RenewalDraft): void {
    draft.value = {
      ...next,
      slots: next.slots.map((slot) => ({ ...slot })),
      ...(next.preScheduleSlots
        ? { preScheduleSlots: next.preScheduleSlots.map((slot) => ({ ...slot })) }
        : {}),
      updatedAt: next.updatedAt || Date.now(),
    };
  }

  /**
   * Clears unconditionally when called without an id; otherwise only clears the
   * draft that belongs to the supplied order.
   */
  function clearDraft(orderId?: string): void {
    if (!orderId || draft.value?.orderId === orderId) {
      draft.value = null;
    }
  }

  return { draft, setDraft, clearDraft };
});
