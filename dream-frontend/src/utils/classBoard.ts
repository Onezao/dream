/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { GroupClassDto } from '../api/classesCourseware';
import type { DreamFilterOption } from '../components/ui/uiTokens';

export type ClassBoardSortable = Pick<
  GroupClassDto,
  | 'id'
  | 'name'
  | 'status'
  | 'teacherProfileId'
  | 'createdAt'
  | 'unscheduledCount'
  | 'remainingLessonCount'
>;

export interface ClassBoardCoursewareSummaryLike {
  coursewareId: string;
  nameZh: string;
  nameEn: string;
  currentLevelId: string | null;
  levelNameEn: string | null;
  processNoteExcerpt: string;
}

export interface ClassBoardCoursewareSummarySource {
  activeCoursewares?: ClassBoardCoursewareSummaryLike[];
}

export interface TeacherFilterClassLike {
  monitorProfileId: string;
  teacherProfileId: string | null;
}

export interface TeacherFilterEligibilityLike {
  status: string;
  resignationDate?: string | null;
}

function formatUtc8DateOnly(now: Date): string {
  return new Date(now.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * Teacher filter pills are restricted to in-service teachers:
 * ACTIVE teachers and RESIGNING teachers whose resignation date has not yet been reached
 * (in UTC+8 calendar days). PENDING_BIND, ON_LEAVE, RESIGNED, and D-day/past RESIGNING
 * teachers are excluded from the pills.
 */
export function isTeacherInService(
  teacher: TeacherFilterEligibilityLike,
  now: Date = new Date()
): boolean {
  if (teacher.status === 'ACTIVE') return true;
  if (teacher.status !== 'RESIGNING') return false;
  if (!teacher.resignationDate) return true;
  const todayUtc8 = formatUtc8DateOnly(now);
  return teacher.resignationDate.slice(0, 10) > todayUtc8;
}

function classSortGroup(item: ClassBoardSortable): number {
  if (item.status === 'ACTIVE') {
    return item.teacherProfileId == null ? 0 : 1;
  }
  if (item.status === 'DISSOLVED_EARLY') return 2;
  if (item.status === 'ARCHIVED') return 3;
  return 4;
}

/**
 * Default class board ordering:
 * 1. ACTIVE unassigned (teacher missing) first;
 * 2. ACTIVE assigned: classes with unscheduled lessons first, then remaining lessons ascending;
 * 3. DISSOLVED_EARLY;
 * 4. ARCHIVED.
 * Ties: name A→Z, createdAt desc, id asc.
 */
export function compareGroupClasses(a: ClassBoardSortable, b: ClassBoardSortable): number {
  const groupDiff = classSortGroup(a) - classSortGroup(b);
  if (groupDiff !== 0) return groupDiff;

  if (classSortGroup(a) === 1) {
    const aUnscheduled = (a.unscheduledCount ?? 0) > 0 ? 0 : 1;
    const bUnscheduled = (b.unscheduledCount ?? 0) > 0 ? 0 : 1;
    if (aUnscheduled !== bUnscheduled) return aUnscheduled - bUnscheduled;

    const remainingDiff = (a.remainingLessonCount ?? 0) - (b.remainingLessonCount ?? 0);
    if (remainingDiff !== 0) return remainingDiff;
  }

  const nameDiff = a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  if (nameDiff !== 0) return nameDiff;

  const createdDiff = b.createdAt.localeCompare(a.createdAt);
  if (createdDiff !== 0) return createdDiff;

  return a.id.localeCompare(b.id);
}

export function sortGroupClasses<T extends ClassBoardSortable>(classes: readonly T[]): T[] {
  return classes.slice().sort(compareGroupClasses);
}

/**
 * Formats the one-line active courseware summary shown on class cards.
 */
export function formatClassCoursewareSummary(
  item: ClassBoardCoursewareSummarySource,
  locale: string
): string {
  const activeCoursewares = item.activeCoursewares ?? [];
  if (activeCoursewares.length === 0) return '';

  const first = activeCoursewares[0];
  const isZh = locale === 'zh-CN';
  const localizedName = isZh ? first.nameZh : first.nameEn;
  const fallbackName = isZh ? first.nameEn : first.nameZh;
  const name = (localizedName || fallbackName || '').trim();
  const parts: string[] = [];
  if (name) {
    parts.push(name);
  }
  if (first.levelNameEn) {
    parts.push(first.levelNameEn);
  }
  const excerpt = first.processNoteExcerpt?.trim();
  if (excerpt) {
    parts.push(excerpt);
  }
  let summary = parts.join(' · ');
  if (activeCoursewares.length > 1) {
    const extra = isZh
      ? `(+${activeCoursewares.length - 1}门)`
      : `(+${activeCoursewares.length - 1})`;
    summary = summary ? `${summary} ${extra}` : extra;
  }
  return summary;
}

/**
 * Builds teacher filter pill options derived from the scoped loaded classes.
 * Only teachers accepted by `isTeacherEligible` create pills; classes whose
 * teacher is missing or ineligible remain listable under the "all" pill only.
 */
export function buildTeacherFilterOptions(
  classes: readonly TeacherFilterClassLike[],
  monitorProfileIdFilter: string,
  resolveName: (teacherProfileId: string) => string,
  allLabel: string,
  isTeacherEligible: (teacherProfileId: string) => boolean
): DreamFilterOption[] {
  const scoped = monitorProfileIdFilter
    ? classes.filter((item) => item.monitorProfileId === monitorProfileIdFilter)
    : classes;

  const counts = new Map<string, number>();
  for (const item of scoped) {
    if (!item.teacherProfileId) continue;
    if (!isTeacherEligible(item.teacherProfileId)) continue;
    counts.set(item.teacherProfileId, (counts.get(item.teacherProfileId) ?? 0) + 1);
  }

  const teacherOptions = Array.from(counts.entries())
    .map(([teacherProfileId, count]) => {
      const name = resolveName(teacherProfileId);
      return { value: teacherProfileId, name, count };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
    .map<DreamFilterOption>((entry) => ({
      value: entry.value,
      label: `${entry.name} (${entry.count})`,
    }));

  return [{ value: '', label: allLabel }, ...teacherOptions];
}
