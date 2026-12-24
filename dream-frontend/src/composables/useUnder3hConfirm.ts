/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ref } from 'vue';
import { isSlotNearStartUtc8 } from '../utils/slotExpiry';

export interface Under3hSlot {
  lessonDate: string;
  slotStartAt: string;
  slotEndAt?: string;
}

export type Under3hAction = () => void | Promise<void>;

export function useUnder3hConfirm(getNowMs: () => number) {
  const visible = ref(false);
  const slots = ref<Under3hSlot[]>([]);
  let pendingAction: Under3hAction | null = null;

  function clearPending(): void {
    pendingAction = null;
    visible.value = false;
    slots.value = [];
  }

  function requestUnder3hConfirm(rawSlots: Under3hSlot[], action: Under3hAction): boolean {
    const nowMs = getNowMs();
    const nearSlots = rawSlots
      .filter((slot) => isSlotNearStartUtc8(slot.lessonDate, slot.slotStartAt, nowMs))
      .map((slot) => ({ ...slot }));
    if (nearSlots.length === 0) {
      void action();
      return false;
    }
    pendingAction = action;
    slots.value = nearSlots;
    visible.value = true;
    return true;
  }

  function confirmUnder3h(): void {
    const action = pendingAction;
    clearPending();
    if (action) {
      void action();
    }
  }

  function cancelUnder3h(): void {
    clearPending();
  }

  return {
    visible,
    slots,
    requestUnder3hConfirm,
    confirmUnder3h,
    cancelUnder3h,
  };
}
