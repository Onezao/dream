/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { CalendarGridCellDto } from '../api/calendar';
import { addDaysIso, getWeekdayIso } from './schedulingStep2';
import { parseSlotStartMsUtc8 } from './slotExpiry';
import { hmToMinutes, minutesToHm } from './todayDispatch';

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface InlineMoveSlotsInput {
  cells: CalendarGridCellDto[];
  count: number;
  isGroup: boolean;
  nowMs: number;
  todayUtc8: string;
  maxDays?: number;
}

export interface InlineMoveSlotItem {
  startTime: string;
  endTime: string;
}

export interface InlineMoveDateGroup {
  lessonDate: string;
  slots: InlineMoveSlotItem[];
}

function isValidIsoDateString(dateStr: string): boolean {
  const match = ISO_DATE_PATTERN.exec(dateStr.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Resolve the ISO Monday (`YYYY-MM-DD`) of a given date. Returns `''` for invalid dates.
 */
export function getIsoMonday(dateIso: string): string {
  const trimmed = dateIso.trim();
  if (!isValidIsoDateString(trimmed)) return '';
  const weekday = getWeekdayIso(trimmed);
  return addDaysIso(trimmed, -(weekday - 1));
}

/**
 * Return the 2–3 ISO Monday dates (`YYYY-MM-DD`) covering `[todayUtc8, todayUtc8 + maxDays - 1]`.
 */
export function getWeekStartDatesCovering14Days(
  todayUtc8: string,
  maxDays = 14
): string[] {
  const trimmed = todayUtc8.trim();
  if (!isValidIsoDateString(trimmed) || maxDays <= 0) return [];

  const firstMonday = getIsoMonday(trimmed);
  if (!firstMonday) return [];

  const lastDate = addDaysIso(trimmed, Math.floor(maxDays) - 1);
  const mondays: string[] = [];
  let cursor = firstMonday;
  while (cursor <= lastDate) {
    mondays.push(cursor);
    cursor = addDaysIso(cursor, 7);
  }
  return mondays;
}

/**
 * Compute available contiguous `GREEN_OPEN` start slots across fetched week grids
 * within `[todayUtc8, todayUtc8 + (maxDays - 1)d]`, starting strictly after `nowMs` (UTC+8).
 */
export function computeInlineMoveSlots(
  input: InlineMoveSlotsInput
): InlineMoveDateGroup[] {
  const { cells, count, isGroup, nowMs, todayUtc8, maxDays = 14 } = input;
  const trimmedToday = todayUtc8.trim();
  if (!isValidIsoDateString(trimmedToday) || maxDays <= 0 || !Number.isFinite(nowMs)) {
    return [];
  }

  const endDate = addDaysIso(trimmedToday, Math.floor(maxDays) - 1);
  const safeCount = Math.max(1, Math.floor(count));
  const requiredHalfHours = isGroup ? safeCount * 2 : safeCount;

  // Index cells by date and HH:mm start; if duplicates appear, keep the non-open one so blocks win.
  const byDate = new Map<string, Map<string, CalendarGridCellDto>>();
  for (const cell of cells) {
    if (!cell.lessonDate || !cell.slotStartAt) continue;
    if (cell.lessonDate < trimmedToday || cell.lessonDate > endDate) continue;
    let dayMap = byDate.get(cell.lessonDate);
    if (!dayMap) {
      dayMap = new Map<string, CalendarGridCellDto>();
      byDate.set(cell.lessonDate, dayMap);
    }
    const existing = dayMap.get(cell.slotStartAt);
    if (!existing) {
      dayMap.set(cell.slotStartAt, cell);
    } else if (existing.color === 'GREEN_OPEN' && !existing.conflictReason) {
      if (cell.color !== 'GREEN_OPEN' || Boolean(cell.conflictReason)) {
        dayMap.set(cell.slotStartAt, cell);
      }
    }
  }

  const dates = Array.from(byDate.keys()).sort();
  const groups: InlineMoveDateGroup[] = [];

  for (const lessonDate of dates) {
    const dayMap = byDate.get(lessonDate);
    if (!dayMap) continue;
    const sortedStarts = Array.from(dayMap.keys()).sort(
      (a, b) => hmToMinutes(a) - hmToMinutes(b)
    );
    const slots: InlineMoveSlotItem[] = [];

    for (const startHm of sortedStarts) {
      const startMs = parseSlotStartMsUtc8(lessonDate, startHm);
      if (startMs === null || startMs <= nowMs) continue;

      const startMinutes = hmToMinutes(startHm);
      let ok = true;
      for (let step = 0; step < requiredHalfHours; step += 1) {
        const checkMinutes = startMinutes + step * 30;
        if (checkMinutes >= 24 * 60) {
          ok = false;
          break;
        }
        const checkHm = minutesToHm(checkMinutes);
        const cell = dayMap.get(checkHm);
        if (!cell || cell.color !== 'GREEN_OPEN' || Boolean(cell.conflictReason)) {
          ok = false;
          break;
        }
      }

      if (!ok) continue;

      const endMinutes = startMinutes + requiredHalfHours * 30;
      if (endMinutes > 24 * 60) continue;
      slots.push({
        startTime: startHm,
        endTime: minutesToHm(endMinutes),
      });
    }

    if (slots.length > 0) {
      groups.push({ lessonDate, slots });
    }
  }

  return groups;
}

/**
 * Strictly extract the contiguous adjacent `PENDING_REASSIGN` run containing the anchor cell.
 * Normal `NONE` slots act as hard boundaries and are never mixed in.
 */
export function filterContiguousPendingCells(
  cells: CalendarGridCellDto[],
  anchorTimeslotId?: string | null,
  extraPredicate?: (cell: CalendarGridCellDto) => boolean
): CalendarGridCellDto[] {
  if (cells.length === 0) return [];

  const isEligible = (cell: CalendarGridCellDto | undefined): boolean =>
    Boolean(
      cell &&
        cell.timeslotId &&
        cell.leaveState === 'PENDING_REASSIGN' &&
        (!extraPredicate || extraPredicate(cell))
    );

  let anchorIndex = anchorTimeslotId
    ? cells.findIndex((cell) => cell.timeslotId === anchorTimeslotId)
    : -1;
  if (anchorIndex === -1) {
    anchorIndex = cells.findIndex((cell) => isEligible(cell));
  }
  if (anchorIndex === -1 || !isEligible(cells[anchorIndex])) {
    return [];
  }

  let left = anchorIndex;
  while (left > 0 && isEligible(cells[left - 1])) {
    left -= 1;
  }

  let right = anchorIndex;
  while (right < cells.length - 1 && isEligible(cells[right + 1])) {
    right += 1;
  }

  return cells.slice(left, right + 1);
}
