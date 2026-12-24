/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { useUnder3hConfirm } from '../src/composables/useUnder3hConfirm';
import i18n, { setLocale } from '../src/i18n';

const NOW_MS = Date.parse('2026-12-24T01:30:00Z'); // 2026-12-24 09:30 UTC+8
const HIT_SLOT = { lessonDate: '2026-12-24', slotStartAt: '10:00', slotEndAt: '10:30' }; // 30 min out
const FAR_SLOT = { lessonDate: '2026-12-24', slotStartAt: '12:30', slotEndAt: '13:00' }; // 3h out
const LATER_SLOT = { lessonDate: '2026-12-24', slotStartAt: '15:00', slotEndAt: '15:30' };

describe('useUnder3hConfirm', () => {
  it('executes action directly when no slot starts within 3 hours', () => {
    const action = jest.fn();
    const confirm = useUnder3hConfirm(() => NOW_MS);

    const intercepted = confirm.requestUnder3hConfirm([FAR_SLOT, LATER_SLOT], action);

    expect(intercepted).toBe(false);
    expect(action).toHaveBeenCalledTimes(1);
    expect(confirm.visible.value).toBe(false);
    expect(confirm.slots.value).toEqual([]);
  });

  it('opens the modal with only near-start slots and defers action when any slot matches', () => {
    const action = jest.fn();
    const confirm = useUnder3hConfirm(() => NOW_MS);

    const intercepted = confirm.requestUnder3hConfirm(
      [FAR_SLOT, HIT_SLOT, { lessonDate: '2026-12-24', slotStartAt: '10:30' }],
      action
    );

    expect(intercepted).toBe(true);
    expect(action).not.toHaveBeenCalled();
    expect(confirm.visible.value).toBe(true);
    expect(confirm.slots.value).toEqual([
      HIT_SLOT,
      { lessonDate: '2026-12-24', slotStartAt: '10:30' },
    ]);
  });

  it('executes the cached action once after confirmUnder3h and closes the modal', () => {
    const action = jest.fn();
    const confirm = useUnder3hConfirm(() => NOW_MS);
    confirm.requestUnder3hConfirm([HIT_SLOT], action);

    confirm.confirmUnder3h();

    expect(action).toHaveBeenCalledTimes(1);
    expect(confirm.visible.value).toBe(false);
    expect(confirm.slots.value).toEqual([]);

    confirm.confirmUnder3h();
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('discards the cached action on cancelUnder3h without executing it', () => {
    const action = jest.fn();
    const confirm = useUnder3hConfirm(() => NOW_MS);
    confirm.requestUnder3hConfirm([HIT_SLOT], action);

    confirm.cancelUnder3h();

    expect(action).not.toHaveBeenCalled();
    expect(confirm.visible.value).toBe(false);
    expect(confirm.slots.value).toEqual([]);

    confirm.confirmUnder3h();
    expect(action).not.toHaveBeenCalled();
  });
});

describe('under-3h near-start confirm i18n keys', () => {
  const keys = [
    'calendar.nearStartConfirm.title',
    'calendar.nearStartConfirm.body',
    'calendar.nearStartConfirm.slotsLabel',
    'calendar.nearStartConfirm.cancel',
    'calendar.nearStartConfirm.confirm',
    'calendar.step2.batchConfirmNearStartWarning',
  ];

  afterAll(() => {
    setLocale('zh-CN');
  });

  it('defines all keys in both zh-CN and en-US with matching placeholders', () => {
    const values: Record<string, Record<string, string>> = {};
    for (const loc of ['zh-CN', 'en-US'] as const) {
      setLocale(loc);
      values[loc] = {};
      for (const key of keys) {
        expect(i18n.global.te(key)).toBe(true);
        const value = i18n.global.t(key, { count: 3 });
        expect(value).not.toBe(key);
        expect(value.length).toBeGreaterThan(0);
        expect(value).not.toMatch(/\bM[0-5][A-E]?\b/);
        values[loc][key] = value;
      }
    }
    expect(values['zh-CN']['calendar.nearStartConfirm.slotsLabel']).toContain('3');
    expect(values['en-US']['calendar.nearStartConfirm.slotsLabel']).toContain('3');
    expect(values['zh-CN']['calendar.step2.batchConfirmNearStartWarning']).toContain('3');
    expect(values['en-US']['calendar.step2.batchConfirmNearStartWarning']).toContain('3');
    for (const key of keys) {
      expect(values['zh-CN'][key]).not.toBe(values['en-US'][key]);
    }
  });
});
