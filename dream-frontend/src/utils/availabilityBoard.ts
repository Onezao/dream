/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  AvailabilityContextClassDto,
  AvailabilityContextStudentDto,
  AvailabilityTeacherSummary,
} from '../api/scheduling';

export type PeriodKey = 'early' | 'mid' | 'afternoon' | 'evening';

export interface PeriodDefinition {
  key: PeriodKey;
  startHour: number;
  endHour: number;
  rows: number;
  slots: string[];
}

export const BOARD_PAGE_STEP = 5;
export const BOARD_MAX_SHOWN = 20;

const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function buildHalfHourSlots(startHour: number, rows: number): string[] {
  const slots: string[] = [];
  for (let i = 0; i < rows; i += 1) {
    const totalMinutes = startHour * 60 + i * 30;
    slots.push(`${pad2(Math.floor(totalMinutes / 60))}:${pad2(totalMinutes % 60)}`);
  }
  return slots;
}

export const PERIODS: Record<PeriodKey, PeriodDefinition> = {
  early: {
    key: 'early',
    startHour: 6,
    endHour: 11,
    rows: 10,
    slots: buildHalfHourSlots(6, 10),
  },
  mid: {
    key: 'mid',
    startHour: 10,
    endHour: 15,
    rows: 10,
    slots: buildHalfHourSlots(10, 10),
  },
  afternoon: {
    key: 'afternoon',
    startHour: 14,
    endHour: 19,
    rows: 10,
    slots: buildHalfHourSlots(14, 10),
  },
  evening: {
    key: 'evening',
    startHour: 18,
    endHour: 24,
    rows: 12,
    slots: buildHalfHourSlots(18, 12),
  },
};

export const PERIOD_ORDER: PeriodKey[] = ['early', 'mid', 'afternoon', 'evening'];

export function getPeriodRowTimes(periodKey: PeriodKey): {
  slots: string[];
  hourLabels: string[];
  hours: number[];
} {
  const period = PERIODS[periodKey] ?? PERIODS.evening;
  const hourLabels: string[] = [];
  const hours: number[] = [];
  for (let row = 0; row < period.rows; row += 2) {
    const hour = period.startHour + row / 2;
    hours.push(hour);
    hourLabels.push(`${pad2(hour)}:00`);
  }
  return {
    slots: [...period.slots],
    hourLabels,
    hours,
  };
}

export function getUtc8TodayIso(nowMs?: number): string {
  const effectiveMs = (nowMs ?? Date.now()) + UTC8_OFFSET_MS;
  return new Date(effectiveMs).toISOString().slice(0, 10);
}

export function getUtc8WeekRange(
  weekOffset: 0 | 1,
  nowMs?: number
): { dateFrom: string; dateTo: string; shortRange: string; dates: string[] } {
  const effectiveMs = (nowMs ?? Date.now()) + UTC8_OFFSET_MS;
  const utc8Now = new Date(effectiveMs);
  const dayOfWeek = utc8Now.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = new Date(
    Date.UTC(
      utc8Now.getUTCFullYear(),
      utc8Now.getUTCMonth(),
      utc8Now.getUTCDate() + diffToMonday + weekOffset * 7
    )
  );

  const dates: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    const dt = new Date(
      Date.UTC(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate() + i)
    );
    dates.push(dt.toISOString().slice(0, 10));
  }

  const dateFrom = dates[0];
  const dateTo = dates[6];
  const shortRange = `${dateFrom.slice(5, 7)}.${dateFrom.slice(8, 10)} - ${dateTo.slice(5, 7)}.${dateTo.slice(8, 10)}`;

  return {
    dateFrom,
    dateTo,
    shortRange,
    dates,
  };
}

export type UiLocale = 'zh' | 'en';

export function resolveUiLocale(localeValue: string | undefined | null): UiLocale {
  return localeValue?.toLowerCase().startsWith('en') ? 'en' : 'zh';
}

export function formatStudentTierSummary(
  tiersByPrice: Record<string, number>,
  uiLocale: UiLocale = 'zh'
): string {
  const entries = Object.entries(tiersByPrice)
    .filter(([, count]) => typeof count === 'number' && count > 0)
    .sort((a, b) => Number(a[0]) - Number(b[0]));

  if (entries.length === 0) {
    return uiLocale === 'en' ? 'No pending lessons' : '暂无待排课次';
  }
  return entries
    .map(([price, count]) => (uiLocale === 'en' ? `${price} Pts×${count}` : `${price}积分×${count}`))
    .join(' · ');
}

export function getStudentPrimaryTierPoints(
  student: AvailabilityContextStudentDto | null
): number | null {
  if (!student) return null;
  const positiveEntries = Object.entries(student.tiersByPrice).filter(
    ([, count]) => typeof count === 'number' && count > 0
  );
  if (positiveEntries.length === 0) return null;
  const maxCount = Math.max(...positiveEntries.map(([, count]) => count));
  const best = positiveEntries
    .filter(([, count]) => count === maxCount)
    .map(([price]) => Number(price))
    .filter((points) => Number.isFinite(points))
    .sort((a, b) => a - b)[0];
  return best ?? null;
}

export function pickDefaultPriceTierForStudent(
  student: AvailabilityContextStudentDto | null,
  availableTierPoints?: number[]
): string {
  const fallbackDefault =
    availableTierPoints === undefined || availableTierPoints.includes(16) ? '16' : 'all';

  if (!student) {
    return fallbackDefault;
  }

  const positiveEntries = Object.entries(student.tiersByPrice).filter(
    ([, count]) => typeof count === 'number' && count > 0
  );
  if (positiveEntries.length === 0) {
    return fallbackDefault;
  }

  const maxCount = Math.max(...positiveEntries.map(([, count]) => count));
  const bestTier = positiveEntries
    .filter(([, count]) => count === maxCount)
    .map(([price]) => price)
    .sort((a, b) => Number(a) - Number(b))[0];

  return bestTier ?? fallbackDefault;
}

export function countTeacherOpenSlotsInPeriod(
  teacher: AvailabilityTeacherSummary,
  dates: string[],
  periodKey: PeriodKey
): number {
  const slotSet = new Set(PERIODS[periodKey].slots);
  let count = 0;
  for (const dateStr of dates) {
    const daySlots = teacher.availableByDate[dateStr];
    if (!daySlots) continue;
    for (const slot of daySlots) {
      if (slotSet.has(slot)) {
        count += 1;
      }
    }
  }
  return count;
}

export interface SortAndFilterTeachersParams {
  teachers: AvailabilityTeacherSummary[];
  dates: string[];
  periodKey: PeriodKey;
  priceFilter: string;
  selectedStudent?: AvailabilityContextStudentDto | null;
  selectedClass?: AvailabilityContextClassDto | null;
}

export interface VisibleTeacherEntry {
  teacher: AvailabilityTeacherSummary;
  openInPeriod: number;
}

export function sortAndFilterTeachers(params: SortAndFilterTeachersParams): {
  visible: VisibleTeacherEntry[];
  hiddenCount: number;
} {
  const { teachers, dates, periodKey, priceFilter, selectedStudent, selectedClass } = params;

  const priceFiltered = teachers.filter(
    (teacher) =>
      priceFilter === 'all' ||
      (teacher.priceTierPoints !== null && String(teacher.priceTierPoints) === priceFilter)
  );

  let hiddenCount = 0;
  const visible: VisibleTeacherEntry[] = [];

  for (const teacher of priceFiltered) {
    const openInPeriod = countTeacherOpenSlotsInPeriod(teacher, dates, periodKey);
    if (openInPeriod === 0) {
      hiddenCount += 1;
    } else {
      visible.push({ teacher, openInPeriod });
    }
  }

  if (selectedStudent) {
    const targetTier = getStudentPrimaryTierPoints(selectedStudent);
    visible.sort((a, b) => {
      const taughtA = a.teacher.taughtBefore ? 1 : 0;
      const taughtB = b.teacher.taughtBefore ? 1 : 0;
      if (taughtA !== taughtB) return taughtB - taughtA;

      if (targetTier !== null) {
        const distA = Math.abs((a.teacher.priceTierPoints ?? 0) - targetTier);
        const distB = Math.abs((b.teacher.priceTierPoints ?? 0) - targetTier);
        if (distA !== distB) return distA - distB;
      }

      if (a.teacher.weeklyBookedCount !== b.teacher.weeklyBookedCount) {
        return a.teacher.weeklyBookedCount - b.teacher.weeklyBookedCount;
      }
      if (a.openInPeriod !== b.openInPeriod) {
        return b.openInPeriod - a.openInPeriod;
      }
      return a.teacher.displayName.localeCompare(b.teacher.displayName);
    });
  } else if (selectedClass) {
    const targetTier = selectedClass.feePointsPerLesson;
    visible.sort((a, b) => {
      const assignedA = selectedClass.teacherProfileId === a.teacher.teacherId ? 1 : 0;
      const assignedB = selectedClass.teacherProfileId === b.teacher.teacherId ? 1 : 0;
      if (assignedA !== assignedB) return assignedB - assignedA;

      const distA = Math.abs((a.teacher.priceTierPoints ?? 0) - targetTier);
      const distB = Math.abs((b.teacher.priceTierPoints ?? 0) - targetTier);
      if (distA !== distB) return distA - distB;

      if (a.teacher.weeklyBookedCount !== b.teacher.weeklyBookedCount) {
        return a.teacher.weeklyBookedCount - b.teacher.weeklyBookedCount;
      }
      if (a.openInPeriod !== b.openInPeriod) {
        return b.openInPeriod - a.openInPeriod;
      }
      return a.teacher.displayName.localeCompare(b.teacher.displayName);
    });
  } else {
    visible.sort((a, b) => {
      if (a.openInPeriod !== b.openInPeriod) {
        return b.openInPeriod - a.openInPeriod;
      }
      if (a.teacher.weeklyBookedCount !== b.teacher.weeklyBookedCount) {
        return a.teacher.weeklyBookedCount - b.teacher.weeklyBookedCount;
      }
      return a.teacher.displayName.localeCompare(b.teacher.displayName);
    });
  }

  return { visible, hiddenCount };
}

export function computeStudentLetters(students: Array<{ nickname: string }>): string[] {
  const set = new Set<string>();
  for (const student of students) {
    const ch = student.nickname.trim().charAt(0).toUpperCase();
    if (/^[A-Z]$/.test(ch)) {
      set.add(ch);
    }
  }
  return [...set].sort();
}

export function shouldShowStudentLetterIndex(searchedStudents: unknown[]): boolean {
  return searchedStudents.length > 10;
}

export function computeVisibleCount(shown: number, total: number): number {
  return Math.max(0, Math.min(shown, total, BOARD_MAX_SHOWN));
}
