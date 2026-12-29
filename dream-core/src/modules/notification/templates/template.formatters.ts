/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import enCatalog from './locales/en-US.json';
import zhCatalog from './locales/zh-CN.json';
import type {
  PriceDisplayInput,
  ScheduleDisplayInput,
  StudentDisplayInput,
  TemplateLocale,
} from './template.types.js';

export type LocaleCatalog = typeof zhCatalog;

export function getLocaleCatalog(locale: TemplateLocale): LocaleCatalog {
  return locale === 'en' ? enCatalog : zhCatalog;
}

function interpolateSimple(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_match, key: string) => vars[key] ?? '');
}

function formatMonthDay(isoDate: string | undefined): string {
  if (!isoDate) {
    return '';
  }
  const trimmed = isoDate.trim();
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(trimmed);
  if (match) {
    return `${match[1]}/${match[2]}`;
  }
  return trimmed;
}

function getWeekdayIndex(isoDate: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month, day));
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.getUTCDay();
}

function formatTimeRange(startAt?: string, endAt?: string): string {
  const start = startAt?.trim() ?? '';
  const end = endAt?.trim() ?? '';
  if (start && end) {
    return `${start}-${end}`;
  }
  return start || end;
}

/**
 * Formats a lesson schedule input into localized human-readable copy.
 * Returns empty string if input is missing or lacks minimal time information.
 */
export function formatLessonSchedule(
  input: ScheduleDisplayInput | undefined | null,
  locale: TemplateLocale
): string {
  if (!input) {
    return '';
  }
  const catalog = getLocaleCatalog(locale);
  const formats = catalog.scheduleFormats;
  const weekdays = catalog.weekdays;

  if (input.mode === 'WEEKLY_RECURRING') {
    const weekdayIdx = input.weekday;
    const weekdayLabel =
      weekdayIdx !== undefined && weekdayIdx >= 0 && weekdayIdx <= 6
        ? weekdays[weekdayIdx]
        : '';
    const timeRange = formatTimeRange(input.slotStartAt, input.slotEndAt);
    if (!weekdayLabel && !timeRange) {
      return '';
    }
    const firstDate = formatMonthDay(input.firstLessonDate);
    const totalLessons =
      input.totalLessons !== undefined && input.totalLessons !== null
        ? String(input.totalLessons)
        : '';

    if (firstDate && totalLessons) {
      return interpolateSimple(formats.weeklyRecurring, {
        weekday: weekdayLabel,
        timeRange,
        firstDate,
        totalLessons,
      }).trim();
    }
    if (totalLessons) {
      return interpolateSimple(formats.weeklyRecurringNoFirst, {
        weekday: weekdayLabel,
        timeRange,
        totalLessons,
      }).trim();
    }
    if (firstDate) {
      return interpolateSimple(formats.weeklyRecurringNoCount, {
        weekday: weekdayLabel,
        timeRange,
        firstDate,
      }).trim();
    }
    return interpolateSimple(formats.weeklyRecurringTimeOnly, {
      weekday: weekdayLabel,
      timeRange,
    }).trim();
  }

  if (input.mode === 'SINGLE_OR_FEW') {
    const slots = input.slots ?? [];
    if (slots.length === 0) {
      return '';
    }
    const formatted = slots
      .slice(0, 3)
      .map((slot) => {
        const idx = getWeekdayIndex(slot.lessonDate);
        const weekdayLabel = idx !== null ? weekdays[idx] : '';
        const timeRange = formatTimeRange(slot.startAt, slot.endAt);
        return interpolateSimple(formats.singleSlot, {
          lessonDate: slot.lessonDate.trim(),
          weekday: weekdayLabel,
          timeRange,
        })
          .replace(/\s+/g, ' ')
          .trim();
      })
      .filter(Boolean);
    return formatted.join(formats.singleSlotJoiner);
  }

  // IRREGULAR_MULTI
  const firstSlot = input.slots?.[0];
  const firstDate = firstSlot?.lessonDate?.trim() || input.firstLessonDate?.trim() || '';
  const timeRange = formatTimeRange(
    firstSlot?.startAt ?? input.slotStartAt,
    firstSlot?.endAt ?? input.slotEndAt
  );
  const lastDate = formatMonthDay(
    input.lastLessonDate ?? input.slots?.[input.slots.length - 1]?.lessonDate
  );
  const totalLessons =
    input.totalLessons !== undefined && input.totalLessons !== null
      ? String(input.totalLessons)
      : input.slots?.length
        ? String(input.slots.length)
        : '';

  if (!firstDate && !timeRange) {
    return '';
  }
  if (lastDate && totalLessons) {
    return interpolateSimple(formats.irregularMulti, {
      firstDate,
      timeRange,
      lastDate,
      totalLessons,
    })
      .replace(/\s+/g, ' ')
      .trim();
  }
  if (totalLessons) {
    return interpolateSimple(formats.irregularMultiNoLast, {
      firstDate,
      timeRange,
      totalLessons,
    })
      .replace(/\s+/g, ' ')
      .trim();
  }
  return `${firstDate} ${timeRange}`.trim();
}

/**
 * Formats price/points display for 1v1 orders or weekly transfer bills.
 * Returns empty string if all numeric fields are missing/null.
 */
export function formatPricePoints(
  input: PriceDisplayInput | undefined | null,
  locale: TemplateLocale
): string {
  if (!input) {
    return '';
  }
  const formats = getLocaleCatalog(locale).priceFormats;

  if (input.cashDuePoints !== undefined && input.cashDuePoints !== null) {
    const totalPoints = String(input.totalPoints ?? 0);
    if (input.isFullyPrePooled || input.cashDuePoints === 0) {
      return interpolateSimple(formats.transferPrePooled, { totalPoints });
    }
    return interpolateSimple(formats.transferDue, {
      totalPoints,
      cashDuePoints: String(input.cashDuePoints),
    });
  }

  const iconPrefix = input.priceTierIcon?.trim() ? `${input.priceTierIcon.trim()} ` : '';

  if (
    input.tierPoints !== undefined &&
    input.tierPoints !== null &&
    input.totalLessons !== undefined &&
    input.totalLessons !== null &&
    input.totalPoints !== undefined &&
    input.totalPoints !== null
  ) {
    return `${iconPrefix}${interpolateSimple(formats.perLessonAndTotal, {
      tierPoints: String(input.tierPoints),
      totalLessons: String(input.totalLessons),
      totalPoints: String(input.totalPoints),
    })}`;
  }

  if (input.totalPoints !== undefined && input.totalPoints !== null) {
    return interpolateSimple(formats.totalOnly, {
      totalPoints: String(input.totalPoints),
    });
  }

  if (input.tierPoints !== undefined && input.tierPoints !== null) {
    return `${iconPrefix}${interpolateSimple(formats.perLessonOnly, {
      tierPoints: String(input.tierPoints),
    })}`;
  }

  return '';
}

/**
 * Formats a student display name with optional pet name (for 1v1 PARENT view only).
 */
export function formatStudentName(
  input: StudentDisplayInput | string | undefined | null,
  locale: TemplateLocale
): string {
  if (!input) {
    return '';
  }
  if (typeof input === 'string') {
    return input.trim();
  }
  const name = input.canonicalEnglishName?.trim() ?? '';
  if (!name) {
    return '';
  }
  const petName = input.petName?.trim() ?? '';
  if (!petName) {
    return name;
  }
  return interpolateSimple(getLocaleCatalog(locale).studentNameWithPetFormat, {
    name,
    petName,
  });
}

/**
 * Formats an ISO week code (e.g. `2026-W50`) into a localized date range string.
 */
export function formatIsoWeekRange(
  isoWeekCode: string | undefined | null,
  locale: TemplateLocale
): string {
  if (!isoWeekCode) {
    return '';
  }
  const trimmed = isoWeekCode.trim();
  const match = /^(\d{4})-W(\d{2})$/.exec(trimmed);
  if (!match) {
    return trimmed;
  }
  const year = Number(match[1]);
  const week = Number(match[2]);
  if (week < 1 || week > 53) {
    return trimmed;
  }

  // ISO 8601 week 1 contains Jan 4
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7; // 1 (Mon) .. 7 (Sun)
  const week1Monday = new Date(jan4);
  week1Monday.setUTCDate(jan4.getUTCDate() - (jan4Day - 1));

  const targetMonday = new Date(week1Monday);
  targetMonday.setUTCDate(week1Monday.getUTCDate() + (week - 1) * 7);

  const targetSunday = new Date(targetMonday);
  targetSunday.setUTCDate(targetMonday.getUTCDate() + 6);

  const pad2 = (n: number) => String(n).padStart(2, '0');
  const start = `${pad2(targetMonday.getUTCMonth() + 1)}/${pad2(targetMonday.getUTCDate())}`;
  const end = `${pad2(targetSunday.getUTCMonth() + 1)}/${pad2(targetSunday.getUTCDate())}`;

  return interpolateSimple(getLocaleCatalog(locale).weekRangeFormat, {
    year: String(year),
    week: String(week),
    start,
    end,
  });
}
