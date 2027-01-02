/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ref } from 'vue';
import type { NavigationGuard } from 'vue-router';

let capturedLeaveGuard: NavigationGuard | null = null;

jest.mock('vue-router', () => ({
  onBeforeRouteLeave: (guard: NavigationGuard) => {
    capturedLeaveGuard = guard;
  },
}));

import { useUnsavedChangesGuard } from '../../src/composables/useUnsavedChangesGuard';

function invokeLeaveGuard(): ReturnType<NavigationGuard> {
  if (!capturedLeaveGuard) {
    throw new Error('onBeforeRouteLeave guard was not registered');
  }
  return capturedLeaveGuard(
    {} as never,
    {} as never,
    (() => undefined) as never
  );
}

describe('useUnsavedChangesGuard', () => {
  beforeEach(() => {
    capturedLeaveGuard = null;
  });

  it('does not block navigation when no changes have been made', () => {
    const form = ref({ name: 'Alice', note: '' });
    const guard = useUnsavedChangesGuard(() => JSON.stringify(form.value));

    expect(guard.isDirty.value).toBe(false);
    expect(invokeLeaveGuard()).toBe(true);
    expect(guard.showLeaveModal.value).toBe(false);
  });

  it('does not falsely trigger dirty after async hydration followed by resetBaseline()', () => {
    const form = ref({ name: '', note: '' });
    const guard = useUnsavedChangesGuard(() => JSON.stringify(form.value));

    // Simulate async detail load populating the form
    form.value = { name: 'Bob', note: 'loaded from server' };
    expect(guard.isDirty.value).toBe(true);

    // Call resetBaseline after hydration finishes
    guard.resetBaseline();
    expect(guard.isDirty.value).toBe(false);
    expect(invokeLeaveGuard()).toBe(true);
    expect(guard.showLeaveModal.value).toBe(false);
  });

  it('blocks navigation when dirty and keeps user on page on cancelLeave()', async () => {
    const form = ref({ name: 'Alice', note: '' });
    const guard = useUnsavedChangesGuard(() => JSON.stringify(form.value));

    form.value.name = 'Charlie';
    expect(guard.isDirty.value).toBe(true);

    const decisionPromise = invokeLeaveGuard() as Promise<boolean>;
    expect(guard.showLeaveModal.value).toBe(true);

    guard.cancelLeave();
    await expect(decisionPromise).resolves.toBe(false);
    expect(guard.showLeaveModal.value).toBe(false);
    expect(form.value.name).toBe('Charlie');
    expect(guard.isDirty.value).toBe(true);
  });

  it('does not block navigation when value is reverted to baseline', () => {
    const form = ref({ name: 'Alice', note: 'initial' });
    const guard = useUnsavedChangesGuard(() => JSON.stringify(form.value));

    form.value.note = 'changed';
    expect(guard.isDirty.value).toBe(true);

    form.value.note = 'initial';
    expect(guard.isDirty.value).toBe(false);
    expect(invokeLeaveGuard()).toBe(true);
    expect(guard.showLeaveModal.value).toBe(false);
  });

  it('allows navigation when user clicks confirmLeave()', async () => {
    const form = ref({ name: 'Alice', note: '' });
    const guard = useUnsavedChangesGuard(() => JSON.stringify(form.value));

    form.value.note = 'unsaved edit';
    const decisionPromise = invokeLeaveGuard() as Promise<boolean>;
    expect(guard.showLeaveModal.value).toBe(true);

    guard.confirmLeave();
    await expect(decisionPromise).resolves.toBe(true);
    expect(guard.showLeaveModal.value).toBe(false);
    expect(guard.isDirty.value).toBe(false);
  });

  it('allows immediate navigation after markClean() on successful submit', () => {
    const form = ref({ name: 'Alice', note: '' });
    const guard = useUnsavedChangesGuard(() => JSON.stringify(form.value));

    form.value.name = 'Submitted Name';
    expect(guard.isDirty.value).toBe(true);

    guard.markClean();
    expect(guard.isDirty.value).toBe(false);
    expect(invokeLeaveGuard()).toBe(true);
    expect(guard.showLeaveModal.value).toBe(false);
  });
});
