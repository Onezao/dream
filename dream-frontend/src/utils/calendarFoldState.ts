/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export interface FoldGapRange {
  startAt: string;
  endAt: string;
}

export interface CalendarFoldState {
  isFullDayExpanded: boolean;
  expandedGaps: Record<string, boolean>;
  expandedGapRanges: FoldGapRange[];
}

export function createFoldState(): CalendarFoldState {
  return {
    isFullDayExpanded: false,
    expandedGaps: {},
    expandedGapRanges: [],
  };
}

export function isGapExpanded(state: CalendarFoldState, gap: FoldGapRange): boolean {
  if (state.isFullDayExpanded) return true;
  if (state.expandedGaps[gap.startAt]) return true;
  return state.expandedGapRanges.some(
    (range) => gap.startAt >= range.startAt && gap.endAt <= range.endAt
  );
}

export function areAllGapsExpanded(
  state: CalendarFoldState,
  gaps: Iterable<FoldGapRange>
): boolean {
  let hasAny = false;
  for (const gap of gaps) {
    hasAny = true;
    if (!isGapExpanded(state, gap)) return false;
  }
  return hasAny;
}

export function isSlotHiddenByFoldGaps(
  state: CalendarFoldState,
  gaps: Iterable<FoldGapRange>,
  slotTime: string
): boolean {
  for (const gap of gaps) {
    if (isGapExpanded(state, gap)) continue;
    if (slotTime > gap.startAt && slotTime < gap.endAt) {
      return true;
    }
  }
  return false;
}

function splitOrRemoveRange(
  ranges: FoldGapRange[],
  target: FoldGapRange
): FoldGapRange[] {
  const next: FoldGapRange[] = [];
  for (const range of ranges) {
    const overlaps = range.startAt < target.endAt && range.endAt > target.startAt;
    if (!overlaps) {
      next.push(range);
      continue;
    }
    if (range.startAt < target.startAt) {
      next.push({ startAt: range.startAt, endAt: target.startAt });
    }
    if (range.endAt > target.endAt) {
      next.push({ startAt: target.endAt, endAt: range.endAt });
    }
  }
  return next;
}

function mergeRanges(ranges: FoldGapRange[]): FoldGapRange[] {
  if (ranges.length <= 1) return ranges;
  const sorted = ranges
    .slice()
    .sort((a, b) => a.startAt.localeCompare(b.startAt) || a.endAt.localeCompare(b.endAt));
  const merged: FoldGapRange[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i += 1) {
    const current = sorted[i];
    const last = merged[merged.length - 1];
    if (current.startAt <= last.endAt) {
      if (current.endAt > last.endAt) {
        last.endAt = current.endAt;
      }
    } else {
      merged.push({ ...current });
    }
  }
  return merged;
}

export function toggleFoldGapState(
  state: CalendarFoldState,
  target: FoldGapRange,
  allGaps: Iterable<FoldGapRange>
): CalendarFoldState {
  if (!isGapExpanded(state, target)) {
    const nextExpandedGaps: Record<string, boolean> = {
      ...state.expandedGaps,
      [target.startAt]: true,
    };
    const nextRanges = mergeRanges([
      ...state.expandedGapRanges,
      { startAt: target.startAt, endAt: target.endAt },
    ]);
    return {
      isFullDayExpanded: state.isFullDayExpanded,
      expandedGaps: nextExpandedGaps,
      expandedGapRanges: nextRanges,
    };
  }

  const nextExpandedGaps: Record<string, boolean> = { ...state.expandedGaps };
  let nextRanges: FoldGapRange[] = state.expandedGapRanges.map((r) => ({ ...r }));

  if (state.isFullDayExpanded) {
    for (const gap of allGaps) {
      if (gap.startAt === target.startAt && gap.endAt === target.endAt) continue;
      nextExpandedGaps[gap.startAt] = true;
      nextRanges.push({ startAt: gap.startAt, endAt: gap.endAt });
    }
  }

  delete nextExpandedGaps[target.startAt];
  for (const key of Object.keys(nextExpandedGaps)) {
    if (key >= target.startAt && key < target.endAt) {
      delete nextExpandedGaps[key];
    }
  }
  nextRanges = splitOrRemoveRange(nextRanges, target);

  return {
    isFullDayExpanded: false,
    expandedGaps: nextExpandedGaps,
    expandedGapRanges: nextRanges,
  };
}

export function toggleAllFoldGapsState(
  state: CalendarFoldState,
  allGaps: Iterable<FoldGapRange>
): CalendarFoldState {
  if (areAllGapsExpanded(state, allGaps)) {
    return createFoldState();
  }
  const nextExpandedGaps: Record<string, boolean> = { ...state.expandedGaps };
  const nextRanges: FoldGapRange[] = state.expandedGapRanges.map((r) => ({ ...r }));
  for (const gap of allGaps) {
    nextExpandedGaps[gap.startAt] = true;
    nextRanges.push({ startAt: gap.startAt, endAt: gap.endAt });
  }
  return {
    isFullDayExpanded: true,
    expandedGaps: nextExpandedGaps,
    expandedGapRanges: mergeRanges(nextRanges),
  };
}
