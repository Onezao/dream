/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PreScheduleHoldDto, PreScheduleKind } from '../api/orders';
import { parseSlotStartMsUtc8 } from './slotExpiry';

const MS_PER_HOUR = 3_600_000;
export const PRE_SCHEDULE_FIXED_MIN_LEAD_HOURS = 24;
export const PRE_SCHEDULE_TEMP_MIN_LEAD_HOURS = 3;
export const PRE_SCHEDULE_FIXED_CAP_HOURS = 48;
export const PRE_SCHEDULE_EXTRA_PREP_FEE_PER_LESSON = 10;

export function computePreScheduleExpectedPoints(
  unitPoints: number,
  heldCount: number,
  hasExtraPrepFee: boolean
): number {
  if (heldCount <= 0 || unitPoints <= 0) return 0;
  return heldCount * (unitPoints + (hasExtraPrepFee ? PRE_SCHEDULE_EXTRA_PREP_FEE_PER_LESSON : 0));
}

export interface PreScheduleSlotRef {
  lessonDate: string;
  slotStartAt: string;
}

export function isPreScheduleHoldColor(color?: string | null): boolean {
  return color === 'PRE_SCHEDULE_FIXED_HOLD' || color === 'PRE_SCHEDULE_TEMP_HOLD';
}

export function isAnyHoldColor(color?: string | null): boolean {
  return color === 'RENEWAL_HOLD' || isPreScheduleHoldColor(color);
}

export function sortSlotsChronologically<T extends PreScheduleSlotRef>(slots: readonly T[]): T[] {
  return [...slots].sort((a, b) => {
    const dateCmp = a.lessonDate.localeCompare(b.lessonDate);
    if (dateCmp !== 0) return dateCmp;
    return a.slotStartAt.localeCompare(b.slotStartAt);
  });
}

export interface HybridSplitResult<T extends PreScheduleSlotRef> {
  scheduledSlots: T[];
  heldSlots: T[];
  scheduledCount: number;
  heldCount: number;
  reusedSameTierCredits: number;
}

/**
 * Splits chronologically sorted 1v1 slots into:
 * - earliest K formally scheduled slots (when `useExistingSameTierCredits` is true)
 * - remaining M - K gap slots to hold under a PRE_SCHEDULED order
 */
export function computeHybridSplit<T extends PreScheduleSlotRef>(params: {
  slots: readonly T[];
  availableSameTierCredits: number;
  useExistingSameTierCredits: boolean;
}): HybridSplitResult<T> {
  const sorted = sortSlotsChronologically(params.slots);
  const safeCredits = Math.max(0, Math.floor(params.availableSameTierCredits));
  const reuseCount = params.useExistingSameTierCredits
    ? Math.min(safeCredits, sorted.length)
    : 0;
  const scheduledSlots = sorted.slice(0, reuseCount);
  const heldSlots = sorted.slice(reuseCount);
  return {
    scheduledSlots,
    heldSlots,
    scheduledCount: scheduledSlots.length,
    heldCount: heldSlots.length,
    reusedSameTierCredits: reuseCount,
  };
}

/**
 * Returns true when any held slot is strictly between (0, 3h) away from `serverNowMs`.
 */
export function hasUnder3hHeldSlot(
  holds: readonly Pick<PreScheduleHoldDto, 'lessonDate' | 'slotStartAt' | 'lessonStartAt'>[] | undefined,
  serverNowMs: number
): boolean {
  if (!holds || holds.length === 0 || !Number.isFinite(serverNowMs)) return false;
  for (const hold of holds) {
    const parsedFromIso = hold.lessonStartAt ? Date.parse(hold.lessonStartAt) : NaN;
    const startMs = Number.isFinite(parsedFromIso)
      ? parsedFromIso
      : parseSlotStartMsUtc8(hold.lessonDate, hold.slotStartAt);
    if (startMs === null || !Number.isFinite(startMs)) continue;
    const delta = startMs - serverNowMs;
    if (delta > 0 && delta < PRE_SCHEDULE_TEMP_MIN_LEAD_HOURS * MS_PER_HOUR) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true when a slot falls inside the minimum lead-time window for a manual pre-schedule hold.
 * - FIXED: must be >= 24h ahead
 * - TEMP: must be >= 3h ahead
 */
export function isSlotTooCloseForPreSchedule(params: {
  lessonDate: string;
  slotStartAt: string;
  kind: PreScheduleKind;
  serverNowMs: number;
}): boolean {
  const startMs = parseSlotStartMsUtc8(params.lessonDate, params.slotStartAt);
  if (startMs === null || !Number.isFinite(params.serverNowMs)) return false;
  const minHours =
    params.kind === 'FIXED'
      ? PRE_SCHEDULE_FIXED_MIN_LEAD_HOURS
      : PRE_SCHEDULE_TEMP_MIN_LEAD_HOURS;
  return startMs - params.serverNowMs < minHours * MS_PER_HOUR;
}

/**
 * Returns true when the given slots straddle a pending price change effectiveDate.
 */
export function hasCrossPriceChangeDate(
  slots: readonly PreScheduleSlotRef[],
  effectiveDate: string | null | undefined
): boolean {
  if (!effectiveDate || slots.length <= 1) return false;
  let hasBefore = false;
  let hasOnOrAfter = false;
  for (const slot of slots) {
    if (slot.lessonDate < effectiveDate) {
      hasBefore = true;
    } else {
      hasOnOrAfter = true;
    }
    if (hasBefore && hasOnOrAfter) return true;
  }
  return false;
}

/**
 * Computes the client-side preview deadline ISO string matching backend formula:
 * - FIXED: min(createdAt + 48h, earliestHoldStart - 24h)
 * - TEMP: earliestHoldStart - 3h
 */
export function computePreScheduleDeadlineIso(params: {
  kind: PreScheduleKind;
  heldSlots: readonly PreScheduleSlotRef[];
  baseCreatedAtMs: number;
}): string | null {
  const sorted = sortSlotsChronologically(params.heldSlots);
  const earliest = sorted[0];
  if (!earliest) return null;
  const earliestMs = parseSlotStartMsUtc8(earliest.lessonDate, earliest.slotStartAt);
  if (earliestMs === null) return null;

  if (params.kind === 'FIXED') {
    const capMs = params.baseCreatedAtMs + PRE_SCHEDULE_FIXED_CAP_HOURS * MS_PER_HOUR;
    const leadMs = earliestMs - PRE_SCHEDULE_FIXED_MIN_LEAD_HOURS * MS_PER_HOUR;
    return new Date(Math.min(capMs, leadMs)).toISOString();
  }
  return new Date(earliestMs - PRE_SCHEDULE_TEMP_MIN_LEAD_HOURS * MS_PER_HOUR).toISOString();
}

/**
 * Extracts other price tiers (different from teacherTierPoints) for read-only reference display.
 */
export function formatOtherPriceTiersReference(
  tiersByPrice: Record<string, number> | undefined | null,
  teacherTierPoints: number | null
): Array<{ priceTierPoints: number; count: number }> {
  if (!tiersByPrice) return [];
  const items: Array<{ priceTierPoints: number; count: number }> = [];
  for (const [tierKey, count] of Object.entries(tiersByPrice)) {
    const points = Number(tierKey);
    if (!Number.isFinite(points) || points <= 0 || !Number.isFinite(count) || count <= 0) {
      continue;
    }
    if (teacherTierPoints !== null && points === teacherTierPoints) continue;
    items.push({ priceTierPoints: points, count: Math.floor(count) });
  }
  return items.sort((a, b) => a.priceTierPoints - b.priceTierPoints);
}
