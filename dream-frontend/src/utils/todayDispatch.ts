/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  DispatchScope,
  TodayDispatchCellColor,
  TodayDispatchCellDto,
  TodayDispatchClassColumnDto,
  TodayDispatchDto,
  TodayDispatchStudentColumnDto,
  TodayDispatchTeacherColumnDto,
} from '../api/calendar';
import type { CandidateTeacherRankedItem } from '../api/substitution';
import { isExpiredNoLessonSlot } from './slotExpiry';

const UTC8_OFFSET_MS = 8 * 3600_000;
const MS_PER_DAY = 24 * 3600_000;

export interface ServerUtc8Clock {
  serverMs: number;
  receivedAtMs: number;
  nowMs: (clientNowMs?: number) => number;
  hm: (clientNowMs?: number) => string;
  minuteOfDay: (clientNowMs?: number) => number;
}

export interface DispatchCompareMeta {
  hasTaughtBefore: boolean;
  tierDelta: number | null;
  weeklyBookedCount: number;
  priceTierPoints: number | null;
  isCrossHighTier: boolean;
}

export interface DispatchCompareState {
  incidentTeacherId: string;
  startSlot: string;
  consecutiveSlots: string[];
  isGroup: boolean;
  candidates: CandidateTeacherRankedItem[];
  timeslotIds?: string[];
}

export interface DispatchColumnAnomalyRank {
  tier: 1 | 2 | 3 | 4;
  earliestSlot: string;
}

export interface DispatchGridColumn {
  kind: 'TEACHER' | 'STUDENT' | 'CLASS';
  key: string;
  teacherId?: string;
  studentProfileId?: string;
  classId?: string;
  isClass: boolean;
  isManagedByActor?: boolean;
  isIncidentColumn?: boolean;
  title: string;
  subtitle: string;
  lessonCount: number;
  abnormalCount: number;
  earliestAbnormalSlot: string | null;
  anomalyRank?: DispatchColumnAnomalyRank;
  cells: Record<string, TodayDispatchCellDto>;
  compareMeta?: DispatchCompareMeta | null;
}

export interface CompareSearchConflictHint {
  teacherName: string;
  slotTime: string;
  reasonKind: 'BOOKED' | 'CLOSED';
}

const BOOKED_CELL_COLORS = new Set<TodayDispatchCellColor>([
  'ORANGE_FIXED',
  'YELLOW_TEMP',
  'BLUE_SUBBED',
  'PURPLE_SUB_COVER',
  'RED_LEAVE_PENDING',
  'TEAL_GROUP',
  'RENEWAL_HOLD',
  'PRE_SCHEDULE_FIXED_HOLD',
  'PRE_SCHEDULE_TEMP_HOLD',
]);

/**
 * Convert `HH:mm` into minute-of-day (`0..1439`). Returns `0` for malformed input.
 */
export function hmToMinutes(hm: string): number {
  const parts = hm.split(':');
  if (parts.length !== 2) return 0;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

/**
 * Format minute-of-day (`0..1439`) back to `HH:mm`.
 */
export function minutesToHm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.floor(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Add `deltaMinutes` to an `HH:mm` string, returning `HH:mm` (or `null` if out of `00:00..24:00`).
 */
export function addMinutesToHm(hm: string, deltaMinutes: number): string | null {
  const next = hmToMinutes(hm) + deltaMinutes;
  if (next < 0 || next >= 24 * 60) return null;
  return minutesToHm(next);
}

/**
 * Parse a `YYYY-MM-DD` date string and add `deltaDays` in UTC calendar math.
 */
export function addDaysIso(isoDate: string, deltaDays: number): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return isoDate;
  }
  const [y, m, d] = parts;
  const ms = Date.UTC(y, m - 1, d) + deltaDays * MS_PER_DAY;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Create a timezone-independent UTC+8 clock anchored on the server's `serverNowUtc8` snapshot
 * plus client elapsed monotonic delta since receipt.
 */
export function parseServerNowUtc8(
  serverNowUtc8: string,
  receivedAtMs = Date.now()
): ServerUtc8Clock {
  const parsed = Date.parse(serverNowUtc8);
  const serverMs = Number.isFinite(parsed) ? parsed : receivedAtMs;

  const nowMs = (clientNowMs = Date.now()): number =>
    serverMs + Math.max(0, clientNowMs - receivedAtMs);

  const toUtc8Date = (clientNowMs?: number): Date => new Date(nowMs(clientNowMs) + UTC8_OFFSET_MS);

  const hm = (clientNowMs?: number): string => {
    const dt = toUtc8Date(clientNowMs);
    return `${String(dt.getUTCHours()).padStart(2, '0')}:${String(dt.getUTCMinutes()).padStart(2, '0')}`;
  };

  const minuteOfDay = (clientNowMs?: number): number => {
    const dt = toUtc8Date(clientNowMs);
    return dt.getUTCHours() * 60 + dt.getUTCMinutes();
  };

  return {
    serverMs,
    receivedAtMs,
    nowMs,
    hm,
    minuteOfDay,
  };
}

/**
 * Determine whether a lesson at (`lessonDate`, `slotStartAt` in UTC+8) has started at `nowMs`.
 */
export function hasLessonStarted(lessonDate: string, slotStartAt: string, nowMs: number): boolean {
  const dateParts = lessonDate.split('-').map(Number);
  const timeParts = slotStartAt.split(':').map(Number);
  if (
    dateParts.length !== 3 ||
    timeParts.length !== 2 ||
    dateParts.some((n) => !Number.isFinite(n)) ||
    timeParts.some((n) => !Number.isFinite(n))
  ) {
    return false;
  }
  const [y, m, d] = dateParts;
  const [hh, mm] = timeParts;
  const lessonStartMs = Date.UTC(y, m - 1, d, hh, mm, 0, 0) - UTC8_OFFSET_MS;
  return nowMs >= lessonStartMs;
}

/**
 * Format 5-day tab slash date (e.g. `11/14` or `1/05`) from the loaded `lessonDate` and `dayOffset`.
 */
export function formatTabSlashDate(
  lessonDate: string,
  dayOffset: number,
  targetOffset: number
): string {
  const targetIso = addDaysIso(lessonDate, targetOffset - dayOffset);
  const parts = targetIso.split('-');
  if (parts.length !== 3) return targetIso;
  return `${Number(parts[1])}/${parts[2]}`;
}

/**
 * Get localized short weekday label (`周六` / `Sat`) for a `YYYY-MM-DD` date.
 */
export function getWeekdayLabel(isoDate: string, locale: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return '';
  const [y, m, d] = parts;
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const zh = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const en = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return locale.startsWith('zh') ? zh[dow] : en[dow];
}

function countColumnLessons(cells: Record<string, TodayDispatchCellDto>): number {
  let count = 0;
  for (const cell of Object.values(cells)) {
    if (!cell.coveredByPrevSlot && cell.timeslotId) {
      count += 1;
    }
  }
  return count;
}

const HOLD_CELL_COLORS = new Set<TodayDispatchCellColor>([
  'RENEWAL_HOLD',
  'PRE_SCHEDULE_FIXED_HOLD',
  'PRE_SCHEDULE_TEMP_HOLD',
]);

/**
 * Compute column anomaly priority tier (1 = pending reassign, 2 = emergency rescue / <3h,
 * 3 = attendance anomaly, 4 = normal) and the earliest slot within that highest tier.
 */
export function computeColumnAnomalyRank(col: {
  cells: Record<string, TodayDispatchCellDto>;
  abnormalCount: number;
  earliestAbnormalSlot: string | null;
}): DispatchColumnAnomalyRank {
  let bestTier: 1 | 2 | 3 | 4 = 4;
  let earliestSlot = '99:99';

  for (const cell of Object.values(col.cells)) {
    if (cell.coveredByPrevSlot) continue;

    let cellTier: 1 | 2 | 3 | null = null;
    if (
      cell.leaveState === 'PENDING_REASSIGN' ||
      cell.color === 'RED_LEAVE_PENDING' ||
      cell.anomalyType === 'PENDING_REASSIGN'
    ) {
      cellTier = 1;
    } else if (
      cell.anomalyType === 'EMERGENCY_RESCUE' ||
      Boolean(cell.isNearUnder3h)
    ) {
      cellTier = 2;
    } else if (
      cell.anomalyType === 'ATTENDANCE_ANOMALY' ||
      Boolean(cell.attendanceMark)
    ) {
      cellTier = 3;
    }

    if (cellTier === null) continue;

    if (cellTier < bestTier) {
      bestTier = cellTier;
      earliestSlot = cell.slotStartAt;
    } else if (cellTier === bestTier && cell.slotStartAt < earliestSlot) {
      earliestSlot = cell.slotStartAt;
    }
  }

  if (bestTier === 4 && col.abnormalCount > 0) {
    return {
      tier: 3,
      earliestSlot: col.earliestAbnormalSlot ?? '99:99',
    };
  }

  return {
    tier: bestTier,
    earliestSlot,
  };
}

/**
 * Determine whether a teacher column should be shown during normal browse (no search keyword
 * and not filtered to anomalies only).
 */
export function shouldDisplayTeacherInNormalBrowse(
  t: TodayDispatchTeacherColumnDto,
  dayOffset: number,
  serverNowMs: number
): boolean {
  if (t.abnormalCount > 0) return true;
  if (countColumnLessons(t.cells) > 0) return true;

  for (const cell of Object.values(t.cells)) {
    if (HOLD_CELL_COLORS.has(cell.color)) {
      return true;
    }
    if (
      dayOffset >= 0 &&
      cell.color === 'GREEN_OPEN' &&
      !isExpiredNoLessonSlot(cell, serverNowMs)
    ) {
      return true;
    }
    if (cell.color === 'RED_LEAVE') {
      return true;
    }
  }

  return false;
}

function mapTeacherColumn(
  t: TodayDispatchTeacherColumnDto,
  locale: string,
  options?: {
    isIncidentColumn?: boolean;
    compareMeta?: DispatchCompareMeta | null;
  }
): DispatchGridColumn {
  const lessonCount = countColumnLessons(t.cells);
  const unitLabel = locale.startsWith('zh') ? `${lessonCount} 节` : `${lessonCount} ls`;
  return {
    kind: 'TEACHER',
    key: t.teacherId,
    teacherId: t.teacherId,
    isClass: false,
    isManagedByActor: t.isManagedByActor,
    isIncidentColumn: options?.isIncidentColumn ?? false,
    title: t.shortName || t.displayName,
    subtitle: unitLabel,
    lessonCount,
    abnormalCount: t.abnormalCount,
    earliestAbnormalSlot: t.earliestAbnormalSlot,
    anomalyRank: computeColumnAnomalyRank(t),
    cells: t.cells,
    compareMeta: options?.compareMeta ?? null,
  };
}

function mapStudentColumn(
  s: TodayDispatchStudentColumnDto,
  locale: string,
  isManagedByActor = false
): DispatchGridColumn {
  const lessonCount = countColumnLessons(s.cells);
  const unitLabel = locale.startsWith('zh') ? `${lessonCount} 节` : `${lessonCount} ls`;
  const kindLabel = locale.startsWith('zh') ? '1v1 学员' : '1v1';
  return {
    kind: 'STUDENT',
    key: s.studentProfileId,
    studentProfileId: s.studentProfileId,
    isClass: false,
    isManagedByActor,
    title: s.nickname,
    subtitle: `${kindLabel} · ${unitLabel}`,
    lessonCount,
    abnormalCount: s.abnormalCount,
    earliestAbnormalSlot: s.earliestAbnormalSlot,
    anomalyRank: computeColumnAnomalyRank(s),
    cells: s.cells,
  };
}

function mapClassColumn(
  c: TodayDispatchClassColumnDto,
  locale: string
): DispatchGridColumn {
  const lessonCount = countColumnLessons(c.cells);
  const unitLabel = locale.startsWith('zh') ? `${lessonCount} 节` : `${lessonCount} ls`;
  const ownerLabel = locale.startsWith('zh') ? '本人主理' : 'Managed';
  return {
    kind: 'CLASS',
    key: c.classId,
    classId: c.classId,
    isClass: true,
    isManagedByActor: c.isOwnClass,
    title: c.shortName || c.name,
    subtitle: `${ownerLabel} · ${unitLabel}`,
    lessonCount,
    abnormalCount: c.abnormalCount,
    earliestAbnormalSlot: c.earliestAbnormalSlot,
    anomalyRank: computeColumnAnomalyRank(c),
    cells: c.cells,
  };
}

function matchesKeyword(col: DispatchGridColumn, dispatch: TodayDispatchDto, query: string): boolean {
  if (!query) return true;
  if (col.kind === 'TEACHER') {
    const t = dispatch.teachers.find((item) => item.teacherId === col.key);
    const haystack = `${t?.displayName ?? ''} ${t?.shortName ?? ''} ${col.title}`.toLowerCase();
    return haystack.includes(query);
  }
  if (col.kind === 'STUDENT') {
    const s = dispatch.students.find((item) => item.studentProfileId === col.key);
    const haystack = `${s?.nickname ?? ''} ${col.title}`.toLowerCase();
    return haystack.includes(query);
  }
  const c = dispatch.groupClasses.find((item) => item.classId === col.key);
  const haystack = `${c?.shortName ?? ''} ${c?.name ?? ''} ${col.title}`.toLowerCase();
  return haystack.includes(query);
}

/**
 * Build, filter, and sort grid columns for Today Dispatch (`TEACHER` / `STUDENT_CLASS` / Compare Mode).
 */
export function buildDispatchColumns(params: {
  dispatch: TodayDispatchDto;
  viewMode: 'TEACHER' | 'STUDENT_CLASS';
  scope: DispatchScope;
  onlyAnomaly: boolean;
  keyword: string;
  compareState?: DispatchCompareState | null;
  locale?: string;
  isAdmin?: boolean;
  myMonitorProfileId?: string | null;
  serverNowMs?: number;
}): DispatchGridColumn[] {
  const { dispatch, viewMode, scope, onlyAnomaly, keyword, compareState } = params;
  const locale = params.locale ?? 'zh-CN';
  const isAdmin = params.isAdmin ?? false;
  const myMonitorProfileId = params.myMonitorProfileId ?? null;
  const fallbackServerNowMs = Number.isFinite(dispatch.serverNowMs)
    ? dispatch.serverNowMs
    : Date.parse(dispatch.serverNowUtc8);
  const effectiveServerNowMs =
    params.serverNowMs ??
    (Number.isFinite(fallbackServerNowMs) ? fallbackServerNowMs : Date.now());
  const query = keyword.trim().toLowerCase();

  if (compareState && viewMode === 'TEACHER') {
    const incidentTeacher = dispatch.teachers.find(
      (t) => t.teacherId === compareState.incidentTeacherId
    );
    const rankMap = new Map<string, { item: CandidateTeacherRankedItem; index: number }>();
    compareState.candidates.forEach((cand, index) => {
      rankMap.set(cand.teacherId, { item: cand, index });
    });

    const freeCandidates = dispatch.teachers
      .filter((t) => {
        if (t.teacherId === compareState.incidentTeacherId) return false;
        if (scope === 'MANAGED' && !t.isManagedByActor) return false;
        return compareState.consecutiveSlots.every(
          (slot) => t.cells[slot]?.color === 'GREEN_OPEN'
        );
      })
      .sort((a, b) => {
        const ra = rankMap.get(a.teacherId);
        const rb = rankMap.get(b.teacherId);
        if (ra && rb) return ra.index - rb.index;
        if (ra) return -1;
        if (rb) return 1;
        return (
          a.weeklyBookedCount - b.weeklyBookedCount ||
          a.displayName.localeCompare(b.displayName)
        );
      });

    let candidateCols = freeCandidates.map((t) => {
      const ranked = rankMap.get(t.teacherId)?.item;
      const tierDelta =
        ranked !== undefined
          ? ranked.tierDelta
          : incidentTeacher?.priceTierPoints != null && t.priceTierPoints != null
            ? t.priceTierPoints - incidentTeacher.priceTierPoints
            : null;
      return mapTeacherColumn(t, locale, {
        compareMeta: {
          hasTaughtBefore: ranked?.hasTaughtBefore ?? false,
          tierDelta,
          weeklyBookedCount: ranked?.weeklyBookedCount ?? t.weeklyBookedCount,
          priceTierPoints: ranked?.priceTierPoints ?? t.priceTierPoints,
          isCrossHighTier: ranked?.isCrossHighTier ?? (tierDelta !== null && tierDelta >= 2),
        },
      });
    });

    if (query) {
      candidateCols = candidateCols.filter((col) => matchesKeyword(col, dispatch, query));
    }

    const result: DispatchGridColumn[] = [];
    if (incidentTeacher) {
      result.push(mapTeacherColumn(incidentTeacher, locale, { isIncidentColumn: true }));
    }
    result.push(...candidateCols);
    return result;
  }

  const managedTeacherIdSet = new Set(
    dispatch.teachers.filter((t) => t.isManagedByActor).map((t) => t.teacherId)
  );

  let cols: DispatchGridColumn[];
  if (viewMode === 'TEACHER') {
    cols = dispatch.teachers
      .filter((t) => (scope === 'MANAGED' ? t.isManagedByActor : true))
      .filter((t) =>
        !query && !onlyAnomaly
          ? shouldDisplayTeacherInNormalBrowse(t, dispatch.dayOffset, effectiveServerNowMs)
          : true
      )
      .map((t) => mapTeacherColumn(t, locale));
  } else {
    const studentCols = dispatch.students.map((s) => {
      const isManaged =
        (Boolean(myMonitorProfileId) && s.monitorProfileId === myMonitorProfileId) ||
        Object.values(s.cells).some(
          (cell) =>
            Boolean(cell.originalTeacherId && managedTeacherIdSet.has(cell.originalTeacherId)) ||
            Boolean(cell.currentTeacherId && managedTeacherIdSet.has(cell.currentTeacherId))
        );
      return mapStudentColumn(s, locale, isManaged);
    });
    const classCols = dispatch.groupClasses.map((c) => mapClassColumn(c, locale));
    cols = [...studentCols, ...classCols];
  }

  if (query) {
    cols = cols.filter((col) => matchesKeyword(col, dispatch, query));
  }

  if (onlyAnomaly) {
    cols = cols.filter((col) => col.abnormalCount > 0);
  }

  cols.sort((a, b) => {
    const aRank = a.anomalyRank ?? computeColumnAnomalyRank(a);
    const bRank = b.anomalyRank ?? computeColumnAnomalyRank(b);
    if (aRank.tier !== bRank.tier) {
      return aRank.tier - bRank.tier;
    }
    if (aRank.tier < 4) {
      const slotCmp = aRank.earliestSlot.localeCompare(bRank.earliestSlot);
      if (slotCmp !== 0) return slotCmp;
    }
    if (!isAdmin) {
      const ownerDiff = (b.isManagedByActor ? 1 : 0) - (a.isManagedByActor ? 1 : 0);
      if (ownerDiff !== 0) return ownerDiff;
    }
    const hasLessonDiff = (b.lessonCount > 0 ? 1 : 0) - (a.lessonCount > 0 ? 1 : 0);
    if (hasLessonDiff !== 0) return hasLessonDiff;
    if (b.lessonCount !== a.lessonCount) {
      return b.lessonCount - a.lessonCount;
    }
    return (
      a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) ||
      a.key.localeCompare(b.key)
    );
  });

  return cols;
}

/**
 * When in Compare Mode and the user types a teacher search query, find if a matching teacher
 * is NOT free across all `consecutiveSlots` and explain the conflict (`BOOKED` vs `CLOSED`).
 */
export function findCompareSearchConflictHint(params: {
  teachers: TodayDispatchTeacherColumnDto[];
  compareState: DispatchCompareState | null;
  keyword: string;
}): CompareSearchConflictHint | null {
  const { teachers, compareState, keyword } = params;
  if (!compareState) return null;
  const query = keyword.trim().toLowerCase();
  if (!query) return null;

  for (const t of teachers) {
    if (t.teacherId === compareState.incidentTeacherId) continue;
    const matched =
      t.displayName.toLowerCase().includes(query) ||
      t.shortName.toLowerCase().includes(query);
    if (!matched) continue;

    const conflictSlot = compareState.consecutiveSlots.find(
      (slot) => t.cells[slot]?.color !== 'GREEN_OPEN'
    );
    if (!conflictSlot) continue;

    const cell = t.cells[conflictSlot];
    const isBooked = Boolean(
      cell &&
        (cell.timeslotId ||
          cell.coveredByPrevSlot ||
          BOOKED_CELL_COLORS.has(cell.color))
    );
    return {
      teacherName: t.shortName || t.displayName,
      slotTime: conflictSlot,
      reasonKind: isBooked ? 'BOOKED' : 'CLOSED',
    };
  }

  return null;
}

function isSameConsecutiveSeries(
  anchor: TodayDispatchCellDto,
  candidate: TodayDispatchCellDto | undefined
): boolean {
  if (!candidate || candidate.coveredByPrevSlot || !candidate.timeslotId) return false;
  if (candidate.isCrossGroupMasked) return false;
  if (candidate.status && candidate.status !== 'SCHEDULED') return false;
  if (candidate.lessonDate !== anchor.lessonDate) return false;
  if (candidate.slotKind !== anchor.slotKind) return false;
  if (candidate.originalTeacherId !== anchor.originalTeacherId) return false;
  if (anchor.slotKind === 'GROUP') {
    return Boolean(anchor.classId && candidate.classId === anchor.classId);
  }
  return Boolean(
    anchor.studentProfileId && candidate.studentProfileId === anchor.studentProfileId
  );
}

/**
 * Scan contiguous scheduled lessons on the same day with matching `originalTeacherId`,
 * `slotKind`, and `studentProfileId` (1v1) / `classId` (GROUP), partitioned into chunks of up to 4.
 */
export function findConsecutiveLessons(
  column: Pick<DispatchGridColumn, 'cells'>,
  slotStartAt: string
): TodayDispatchCellDto[] {
  const anchor = column.cells[slotStartAt];
  if (!anchor || !anchor.timeslotId) return [];
  if (anchor.status && anchor.status !== 'SCHEDULED') {
    return [anchor];
  }
  if (anchor.isCrossGroupMasked) {
    return [anchor];
  }

  const stepMinutes = anchor.slotKind === 'GROUP' ? 60 : 30;
  const run: TodayDispatchCellDto[] = [anchor];

  let prevHm = addMinutesToHm(slotStartAt, -stepMinutes);
  while (prevHm) {
    const prevCell = column.cells[prevHm];
    if (!isSameConsecutiveSeries(anchor, prevCell)) break;
    run.unshift(prevCell);
    prevHm = addMinutesToHm(prevHm, -stepMinutes);
  }

  let nextHm = addMinutesToHm(slotStartAt, stepMinutes);
  while (nextHm) {
    const nextCell = column.cells[nextHm];
    if (!isSameConsecutiveSeries(anchor, nextCell)) break;
    run.push(nextCell);
    nextHm = addMinutesToHm(nextHm, stepMinutes);
  }

  const anchorIndex = run.findIndex((c) => c.slotStartAt === slotStartAt);
  if (anchorIndex === -1) return [anchor];
  const chunkIndex = Math.floor(anchorIndex / 4);
  return run.slice(chunkIndex * 4, chunkIndex * 4 + 4);
}

/**
 * Find available same-day free start slots for `teacherId` supporting `1..4` consecutive 1v1
 * or GROUP (1-hour double-slot) sessions.
 */
export function findSameDayFreeSlots(params: {
  teachers: TodayDispatchTeacherColumnDto[];
  teacherId: string;
  dayOffset: number;
  currentUtc8Hm: string;
  isGroup?: boolean;
  count?: number;
  blockedSlots?: Set<string>;
  limit?: number;
}): string[] {
  const {
    teachers,
    teacherId,
    dayOffset,
    currentUtc8Hm,
    isGroup = false,
    count = 1,
    blockedSlots,
    limit = 8,
  } = params;

  if (dayOffset < 0) return [];
  const teacher = teachers.find((t) => t.teacherId === teacherId);
  if (!teacher) return [];

  const requiredHalfHours = Math.max(1, count) * (isGroup ? 2 : 1);
  const slotKeys = Object.keys(teacher.cells).sort((a, b) => hmToMinutes(a) - hmToMinutes(b));
  const results: string[] = [];

  for (const startHm of slotKeys) {
    if (dayOffset === 0 && hmToMinutes(startHm) <= hmToMinutes(currentUtc8Hm)) {
      continue;
    }

    let ok = true;
    for (let step = 0; step < requiredHalfHours; step += 1) {
      const checkHm = addMinutesToHm(startHm, step * 30);
      if (!checkHm) {
        ok = false;
        break;
      }
      if (blockedSlots?.has(checkHm)) {
        ok = false;
        break;
      }
      if (teacher.cells[checkHm]?.color !== 'GREEN_OPEN') {
        ok = false;
        break;
      }
    }

    if (ok) {
      results.push(startHm);
      if (results.length >= limit) break;
    }
  }

  return results;
}
