/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { CalendarGridCellDto, CalendarWeekGridDto } from '../api/calendar';
import { formatGridShortName } from './scheduleNameDisplay';
import { addMinutesToHm, hasLessonStarted, hmToMinutes } from './todayDispatch';

function isSameConsecutiveWeekCell(
  anchor: CalendarGridCellDto,
  candidate: CalendarGridCellDto | undefined
): candidate is CalendarGridCellDto {
  if (!candidate || !candidate.timeslotId || candidate.coveredByPrevSlot) return false;
  if (candidate.status && candidate.status !== 'SCHEDULED') return false;
  if (Boolean(anchor.classId) !== Boolean(candidate.classId)) return false;
  if (anchor.classId) {
    if (anchor.classId !== candidate.classId) return false;
  } else {
    if (!anchor.studentProfileId || anchor.studentProfileId !== candidate.studentProfileId) {
      return false;
    }
  }
  if (anchor.originalTeacherId && candidate.originalTeacherId) {
    if (anchor.originalTeacherId !== candidate.originalTeacherId) return false;
  }
  return true;
}

/**
 * Find up to 4 consecutive same-day same-target scheduled cells in a week grid day column.
 */
export function findConsecutiveWeekGridCells(
  dayCells: Record<string, CalendarGridCellDto> | undefined,
  anchor: CalendarGridCellDto | null
): CalendarGridCellDto[] {
  if (!dayCells || !anchor || !anchor.timeslotId) return [];
  if (anchor.status && anchor.status !== 'SCHEDULED') {
    return [anchor];
  }

  const isGroup = Boolean(anchor.classId || anchor.spanRows === 2);
  const stepMinutes = isGroup ? 60 : 30;
  const run: CalendarGridCellDto[] = [anchor];

  let prevHm = addMinutesToHm(anchor.slotStartAt, -stepMinutes);
  while (prevHm) {
    const prevCell = dayCells[prevHm];
    if (!isSameConsecutiveWeekCell(anchor, prevCell)) break;
    run.unshift(prevCell);
    prevHm = addMinutesToHm(prevHm, -stepMinutes);
  }

  let nextHm = addMinutesToHm(anchor.slotStartAt, stepMinutes);
  while (nextHm) {
    const nextCell = dayCells[nextHm];
    if (!isSameConsecutiveWeekCell(anchor, nextCell)) break;
    run.push(nextCell);
    nextHm = addMinutesToHm(nextHm, stepMinutes);
  }

  const anchorIndex = run.findIndex((c) => c.slotStartAt === anchor.slotStartAt);
  if (anchorIndex === -1) return [anchor];
  const chunkIndex = Math.floor(anchorIndex / 4);
  return run.slice(chunkIndex * 4, chunkIndex * 4 + 4);
}

/**
 * Find all valid target start keys (`YYYY-MM-DD|HH:mm`) in the week grid for same-teacher move.
 */
export function findWeekGridMoveTargets(params: {
  grid: CalendarWeekGridDto;
  isGroup: boolean;
  count: number;
  serverNowMs: number;
}): Set<string> {
  const { grid, isGroup, count, serverNowMs } = params;
  const targets = new Set<string>();
  const requiredHalfHours = Math.max(1, count) * (isGroup ? 2 : 1);
  const resignationDate = grid.resignationDate ?? null;

  for (const day of grid.days) {
    if (resignationDate && day.lessonDate >= resignationDate) {
      continue;
    }
    const slotKeys = Object.keys(day.cells).sort((a, b) => hmToMinutes(a) - hmToMinutes(b));
    for (const startHm of slotKeys) {
      if (hasLessonStarted(day.lessonDate, startHm, serverNowMs)) {
        continue;
      }

      let ok = true;
      for (let step = 0; step < requiredHalfHours; step += 1) {
        const checkHm = addMinutesToHm(startHm, step * 30);
        if (!checkHm) {
          ok = false;
          break;
        }
        const cell = day.cells[checkHm];
        if (cell?.color === 'GREEN_OPEN') {
          continue;
        }
        // In GROUP_CLASS week grid, GREEN_OPEN double-slots have spanRows: 2 on the first half-hour
        // and coveredByPrevSlot: true on the second half-hour.
        if (isGroup && step % 2 === 1 && cell?.coveredByPrevSlot) {
          const prevHm = addMinutesToHm(checkHm, -30);
          const prevCell = prevHm ? day.cells[prevHm] : undefined;
          if (prevCell?.color === 'GREEN_OPEN' && prevCell.spanRows === 2) {
            continue;
          }
        }
        ok = false;
        break;
      }

      if (ok) {
        targets.add(`${day.lessonDate}|${startHm}`);
      }
    }
  }

  return targets;
}

/**
 * Resolve display label for a week grid cell prioritizing backend-provided names.
 */
export function resolveWeekCellLabel(params: {
  cell: CalendarGridCellDto;
  viewKind: 'TEACHER' | 'STUDENT' | 'GROUP_CLASS';
  studentNameMap: Map<string, string>;
  colorLabel: string;
}): string {
  const { cell, viewKind, studentNameMap, colorLabel } = params;
  if (cell.classId || cell.spanRows === 2) {
    if (cell.className) return cell.className;
    if (cell.classShortName) return cell.classShortName;
  }
  if (cell.classShortName) return cell.classShortName;
  if (viewKind === 'STUDENT') {
    const teacherName =
      cell.currentTeacherName || cell.originalTeacherName || cell.teacherShortName;
    if (teacherName) return formatGridShortName(teacherName, 5);
  } else {
    const studentName = cell.studentNickname || cell.studentEnglishName;
    if (studentName) return formatGridShortName(studentName, 5);
  }
  if (cell.studentProfileId && studentNameMap.has(cell.studentProfileId)) {
    return formatGridShortName(studentNameMap.get(cell.studentProfileId)!, 5);
  }
  return colorLabel;
}
