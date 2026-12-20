/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  ParentOpenClassChildDto,
  ParentOpenClassCoursewareSummary,
  ParentOpenClassItemDto,
  ParentOpenClassScheduleSummary,
} from '../api/parentOpenClasses';

export interface ContextStudentProfileLike {
  id: string;
  nickname: string;
  avatarKey?: string | null;
  status?: string;
}

export interface ClassEnrollmentSummary {
  enrolledNames: string[];
  unenrolledChildren: ParentOpenClassChildDto[];
  isAllEnrolled: boolean;
  isPartialEnrolled: boolean;
}

/**
 * Returns active formal children from authStore.dreamContext.studentProfiles.
 * The real /me/context endpoint already filters status='ACTIVE' (omitting status in payload);
 * if an explicit status field is present (e.g. in fixtures), only 'ACTIVE' is kept.
 */
export function getActiveFormalChildrenFromContext(
  profiles: ReadonlyArray<ContextStudentProfileLike> | null | undefined
): ContextStudentProfileLike[] {
  return (profiles ?? []).filter(
    (profile) => profile.status === undefined || profile.status === 'ACTIVE'
  );
}

export function formatOpenClassScheduleLine(
  slot: ParentOpenClassScheduleSummary,
  weekdayLabel: string
): string {
  const timeRange = `${slot.startTime}-${slot.endTime}`;
  return weekdayLabel ? `${weekdayLabel} ${timeRange}` : timeRange;
}

export function formatOpenClassCoursewareLine(
  courseware: ParentOpenClassCoursewareSummary
): string {
  const name = courseware.coursewareName.trim();
  const level = courseware.levelName?.trim();
  if (!name) return level ?? '';
  return level ? `${name} (${level})` : name;
}

export function getClassEnrollmentSummary(
  item: Pick<ParentOpenClassItemDto, 'enrolledChildIds'>,
  allChildren: ReadonlyArray<ParentOpenClassChildDto>
): ClassEnrollmentSummary {
  const enrolledSet = new Set(item.enrolledChildIds ?? []);
  const enrolledNames: string[] = [];
  const unenrolledChildren: ParentOpenClassChildDto[] = [];

  for (const child of allChildren) {
    if (enrolledSet.has(child.id)) {
      enrolledNames.push(child.nickname);
    } else {
      unenrolledChildren.push(child);
    }
  }

  const isAllEnrolled = allChildren.length > 0 && unenrolledChildren.length === 0;
  const isPartialEnrolled = enrolledNames.length > 0 && !isAllEnrolled;

  return {
    enrolledNames,
    unenrolledChildren,
    isAllEnrolled,
    isPartialEnrolled,
  };
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  if (typeof document === 'undefined') {
    return false;
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.className = 'sr-only';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
