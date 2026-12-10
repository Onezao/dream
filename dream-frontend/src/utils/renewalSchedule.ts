/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export interface RenewalHold {
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  weekIndex: number;
  weekday: number;
  startSlot: number;
  isGroupHold: boolean;
}

export interface RenewalSlotDraft {
  weekIndex: number;
  weekday: number;
  startSlot: number;
}

export type RenewalWeekIndex = 1 | 2 | 3 | 4;
export type RenewalHoldGroups = Record<RenewalWeekIndex, RenewalHold[]>;

const RENEWAL_WEEKS: RenewalWeekIndex[] = [1, 2, 3, 4];

function isRenewalWeekIndex(value: number): value is RenewalWeekIndex {
  return value === 1 || value === 2 || value === 3 || value === 4;
}

function slotKey(slot: RenewalSlotDraft): string {
  return `${slot.weekIndex}|${slot.weekday}|${slot.startSlot}`;
}

/**
 * Buckets HOLD rows into the four renewal weeks and keeps each week ordered by
 * weekday then start slot.
 *
 * Group classes occupy a 60-minute double slot, which the backend stores as two
 * adjacent 30-minute rows. Adjacent group rows with the same lesson date and
 * `startSlot + 1` collapse into the earlier row so the summary shows one row per
 * group session. 1v1 rows are never collapsed.
 */
export function groupRenewalHoldsByWeek(
  holds: readonly RenewalHold[]
): RenewalHoldGroups {
  const groups: RenewalHoldGroups = { 1: [], 2: [], 3: [], 4: [] };
  const groupSlotKeys = new Set<string>();

  const sorted = [...holds]
    .filter((hold) => isRenewalWeekIndex(hold.weekIndex))
    .sort(
      (a, b) =>
        a.weekIndex - b.weekIndex ||
        a.weekday - b.weekday ||
        a.startSlot - b.startSlot
    );

  for (const hold of sorted) {
    if (!isRenewalWeekIndex(hold.weekIndex)) continue;

    if (hold.isGroupHold) {
      const previousKey = `${hold.weekIndex}|${hold.lessonDate}|${hold.startSlot - 1}`;
      if (groupSlotKeys.has(previousKey)) {
        continue;
      }
    }

    groups[hold.weekIndex].push(hold);
    if (hold.isGroupHold) {
      groupSlotKeys.add(`${hold.weekIndex}|${hold.lessonDate}|${hold.startSlot}`);
    }
  }

  return groups;
}

/** Converts a reschedule draft into the PATCH payload order, sorted stably. */
export function draftSlotsToHoldSlots(draft: {
  slots: readonly RenewalSlotDraft[];
}): RenewalSlotDraft[] {
  return draft.slots
    .map((slot) => ({
      weekIndex: slot.weekIndex,
      weekday: slot.weekday,
      startSlot: slot.startSlot,
    }))
    .sort(
      (a, b) =>
        a.weekIndex - b.weekIndex ||
        a.weekday - b.weekday ||
        a.startSlot - b.startSlot
    );
}

/** Counts unique `(weekIndex, weekday, startSlot)` selections. */
export function countDraftSlots(slots: readonly RenewalSlotDraft[]): number {
  return new Set(slots.map(slotKey)).size;
}

/** Remaining lessons to schedule; never negative. */
export function formatRenewalRemaining(selected: number, total: number): number {
  const remaining = Number(total) - Number(selected);
  if (!Number.isFinite(remaining) || remaining <= 0) return 0;
  return Math.floor(remaining);
}

export { RENEWAL_WEEKS };
