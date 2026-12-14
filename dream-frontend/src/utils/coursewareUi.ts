/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DreamSelectOption } from '../components/ui/uiTokens';

export type CoursewareMoveDirection = 'up' | 'down';

/**
 * Returns a new array with `index` swapped one position toward `direction`.
 * Out-of-range moves return an unchanged copy so callers never mutate state.
 */
export function moveItemByDirection<T>(
  items: readonly T[],
  index: number,
  direction: CoursewareMoveDirection
): T[] {
  const next = items.slice();
  const targetIndex = direction === 'up' ? index - 1 : index + 1;
  if (index < 0 || index >= next.length || targetIndex < 0 || targetIndex >= next.length) {
    return next;
  }
  const current = next[index];
  next[index] = next[targetIndex];
  next[targetIndex] = current;
  return next;
}

export interface LevelSortUpdate {
  levelId: string;
  sortOrder: number;
}

export interface LevelReorderPlan<T extends { id: string; sortOrder: number }> {
  reordered: T[];
  updates: LevelSortUpdate[];
}

/**
 * Reorders levels by one step and produces explicit sequential `sortOrder`
 * updates (0..n-1) for every level whose stored order actually changes.
 */
export function buildLevelReorderPlan<T extends { id: string; sortOrder: number }>(
  sortedLevels: readonly T[],
  index: number,
  direction: CoursewareMoveDirection
): LevelReorderPlan<T> {
  const reordered = moveItemByDirection(sortedLevels, index, direction);
  const changed = reordered.some((level, nextIndex) => level !== sortedLevels[nextIndex]);
  if (!changed) {
    return { reordered: sortedLevels.slice(), updates: [] };
  }
  const updates: LevelSortUpdate[] = [];
  reordered.forEach((level, nextOrder) => {
    if (level.sortOrder !== nextOrder) {
      updates.push({ levelId: level.id, sortOrder: nextOrder });
    }
  });
  return { reordered, updates };
}

export interface CoursewareNameLike {
  coursewareNameZh?: string | null;
  coursewareNameEn?: string | null;
}

/**
 * Resolves the localized courseware display name with cross-locale fallback,
 * then the caller-provided unknown label. Never returns a raw courseware id.
 */
export function resolveLocalizedCoursewareName(
  item: CoursewareNameLike,
  locale: string,
  unknownLabel: string
): string {
  const isZh = locale === 'zh-CN';
  const preferred = isZh ? item.coursewareNameZh : item.coursewareNameEn;
  const fallback = isZh ? item.coursewareNameEn : item.coursewareNameZh;
  return preferred?.trim() || fallback?.trim() || unknownLabel;
}

export interface ProgressLevelOptionSource {
  id: string;
  nameEn: string;
}

export interface ProgressLevelFallbackSource {
  currentLevelId: string | null;
  currentLevelNameEn?: string | null;
  currentLevelStatus?: 'ACTIVE' | 'DISABLED' | null;
}

/**
 * Builds level selector options from active levels, preserving an existing
 * bound level that is no longer active (e.g. disabled) as a tagged fallback option.
 */
export function buildProgressLevelOptions(
  activeLevels: readonly ProgressLevelOptionSource[],
  progress: ProgressLevelFallbackSource,
  disabledTag: string
): DreamSelectOption[] {
  const options: DreamSelectOption[] = activeLevels.map((level) => ({
    value: level.id,
    label: level.nameEn,
  }));
  if (!progress.currentLevelId) return options;
  if (options.some((option) => option.value === progress.currentLevelId)) {
    return options;
  }
  const levelName = (progress.currentLevelNameEn ?? '').trim();
  const isDisabled = progress.currentLevelStatus !== 'ACTIVE';
  const label = isDisabled
    ? levelName
      ? `${levelName} ${disabledTag}`
      : disabledTag
    : levelName || disabledTag;
  return [...options, { value: progress.currentLevelId, label }];
}
