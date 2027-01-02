/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { computed, ref, type ComputedRef, type Ref } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';

export interface UnsavedChangesGuard {
  isDirty: ComputedRef<boolean>;
  showLeaveModal: Ref<boolean>;
  resetBaseline: () => void;
  markClean: () => void;
  confirmLeave: () => void;
  cancelLeave: () => void;
}

/**
 * Composable for guarding forms against accidental navigation with unsaved changes.
 * Uses serialized baseline snapshot comparison (zero localStorage / IndexedDB persistence).
 */
export function useUnsavedChangesGuard(serialize: () => string): UnsavedChangesGuard {
  const baseline = ref<string>(serialize());
  const bypassed = ref(false);
  const showLeaveModal = ref(false);
  let pendingResolve: ((allow: boolean) => void) | null = null;

  const isDirty = computed<boolean>(() => !bypassed.value && serialize() !== baseline.value);

  function resolvePending(allow: boolean): void {
    if (pendingResolve) {
      const resolve = pendingResolve;
      pendingResolve = null;
      resolve(allow);
    }
  }

  function resetBaseline(): void {
    baseline.value = serialize();
    bypassed.value = false;
  }

  function markClean(): void {
    bypassed.value = true;
    showLeaveModal.value = false;
    resolvePending(true);
  }

  function confirmLeave(): void {
    bypassed.value = true;
    showLeaveModal.value = false;
    resolvePending(true);
  }

  function cancelLeave(): void {
    showLeaveModal.value = false;
    resolvePending(false);
  }

  onBeforeRouteLeave(() => {
    if (!isDirty.value) {
      return true;
    }
    resolvePending(false);
    showLeaveModal.value = true;
    return new Promise<boolean>((resolve) => {
      pendingResolve = resolve;
    });
  });

  return {
    isDirty,
    showLeaveModal,
    resetBaseline,
    markClean,
    confirmLeave,
    cancelLeave,
  };
}
