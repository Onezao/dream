/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { SlotsByDayMap } from '../api/staff';

export const WEEKLY_DAYS: ReadonlyArray<keyof SlotsByDayMap> = [
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
];

export const WEEKLY_WORKDAYS: ReadonlyArray<keyof SlotsByDayMap> = ['1', '2', '3', '4', '5'];

export function createEmptySlotsByDay(): SlotsByDayMap {
  return { '1': [], '2': [], '3': [], '4': [], '5': [], '6': [], '7': [] };
}

export function cloneSlotsByDay(source?: Partial<SlotsByDayMap> | null): SlotsByDayMap {
  const result = createEmptySlotsByDay();
  if (!source) return result;
  for (const day of WEEKLY_DAYS) {
    const raw = source[day];
    result[day] = Array.isArray(raw) ? [...raw].sort() : [];
  }
  return result;
}

export function areSlotsByDayEqual(a: SlotsByDayMap, b: SlotsByDayMap): boolean {
  for (const day of WEEKLY_DAYS) {
    const listA = Array.isArray(a[day]) ? [...a[day]].sort() : [];
    const listB = Array.isArray(b[day]) ? [...b[day]].sort() : [];
    if (listA.length !== listB.length) return false;
    for (let i = 0; i < listA.length; i += 1) {
      if (listA[i] !== listB[i]) return false;
    }
  }
  return true;
}

export function toggleWeeklySlot(
  slots: SlotsByDayMap,
  day: keyof SlotsByDayMap,
  slot: string
): SlotsByDayMap {
  const current = slots[day] ?? [];
  const next = cloneSlotsByDay(slots);
  if (current.includes(slot)) {
    next[day] = current.filter((item) => item !== slot).sort();
  } else {
    next[day] = [...current, slot].sort();
  }
  return next;
}

export function copyDaySlotsToTargets(
  slots: SlotsByDayMap,
  sourceDay: keyof SlotsByDayMap,
  targetDays: ReadonlyArray<keyof SlotsByDayMap>
): SlotsByDayMap {
  const source = Array.isArray(slots[sourceDay]) ? [...slots[sourceDay]].sort() : [];
  const next = cloneSlotsByDay(slots);
  for (const day of targetDays) {
    next[day] = [...source];
  }
  return next;
}
