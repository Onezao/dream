/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

const UTC8_OFFSET_MS = 8 * 3600_000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^(\d{2}):(\d{2})$/;

const EXPIRABLE_EMPTY_COLORS = new Set<string>(['GREEN_OPEN']);

export function computeServerOffsetMs(serverNowMs: number, deviceNowMs = Date.now()): number {
  if (!Number.isFinite(serverNowMs)) return 0;
  return serverNowMs - deviceNowMs;
}

export function getEstimatedServerNowMs(offsetMs: number, deviceNowMs = Date.now()): number {
  return deviceNowMs + (Number.isFinite(offsetMs) ? offsetMs : 0);
}

export function parseSlotStartMsUtc8(lessonDate: string, slotStartAt: string): number | null {
  const dateMatch = DATE_PATTERN.exec(lessonDate.trim());
  const timeMatch = TIME_PATTERN.exec(slotStartAt.trim());
  if (!dateMatch || !timeMatch) return null;
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  return Date.UTC(year, month - 1, day, hour, minute, 0, 0) - UTC8_OFFSET_MS;
}

/**
 * Exact UTC+8 slot-expiry predicate matching backend: `serverNowMs >= slotStartMs`.
 */
export function isSlotExpiredUtc8(
  lessonDate: string,
  slotStartAt: string,
  serverNowMs: number
): boolean {
  const slotStartMs = parseSlotStartMsUtc8(lessonDate, slotStartAt);
  if (slotStartMs === null || !Number.isFinite(serverNowMs)) return false;
  return serverNowMs >= slotStartMs;
}

const NEAR_START_WINDOW_MS = 3 * 3600_000;

/**
 * Gentle near-start predicate: `0 < slotStartMs - serverNowMs < 3 hours`.
 * Exactly 3 hours ahead, already-started, and unparseable/non-finite inputs return false.
 */
export function isSlotNearStartUtc8(
  lessonDate: string,
  slotStartAt: string,
  serverNowMs: number
): boolean {
  const slotStartMs = parseSlotStartMsUtc8(lessonDate, slotStartAt);
  if (slotStartMs === null || !Number.isFinite(serverNowMs)) return false;
  const deltaMs = slotStartMs - serverNowMs;
  return deltaMs > 0 && deltaMs < NEAR_START_WINDOW_MS;
}

const NON_EXPIRING_EMPTY_COLORS = new Set<string>([
  'RENEWAL_HOLD',
  'PRE_SCHEDULE_FIXED_HOLD',
  'PRE_SCHEDULE_TEMP_HOLD',
  'GRAY_GROUP_OCCUPIED',
]);

/**
 * Display-only client recompute: flips ONLY expired no-lesson `GREEN_OPEN`
 * cells to `GRAY_EXPIRED`. `GRAY_OFF`, `RED_LEAVE`, `GRAY_LOCKED`,
 * `RENEWAL_HOLD`, `PRE_SCHEDULE_FIXED_HOLD`, `PRE_SCHEDULE_TEMP_HOLD`,
 * `GRAY_GROUP_OCCUPIED`, and lesson cells keep their original color.
 */
export function resolveEffectiveEmptyColor<T extends string>(
  color: T,
  lessonDate: string,
  slotStartAt: string,
  serverNowMs: number,
  hasLesson: boolean
): T | 'GRAY_EXPIRED' {
  if (hasLesson) return color;
  if (NON_EXPIRING_EMPTY_COLORS.has(color)) return color;
  if (!EXPIRABLE_EMPTY_COLORS.has(color)) return color;
  if (isSlotExpiredUtc8(lessonDate, slotStartAt, serverNowMs)) {
    return 'GRAY_EXPIRED';
  }
  return color;
}

/**
 * Unified interaction/expiry predicate for no-lesson cells regardless of visual color.
 * Returns `false` for lessons (`timeslotId` present), `RENEWAL_HOLD`,
 * `PRE_SCHEDULE_FIXED_HOLD`, `PRE_SCHEDULE_TEMP_HOLD`, and `GRAY_GROUP_OCCUPIED`.
 */
export function isExpiredNoLessonSlot(
  cell: {
    lessonDate: string;
    slotStartAt: string;
    color?: string;
    timeslotId?: string | null;
  },
  serverNowMs: number
): boolean {
  if (Boolean(cell.timeslotId)) return false;
  if (cell.color && NON_EXPIRING_EMPTY_COLORS.has(cell.color)) return false;
  return isSlotExpiredUtc8(cell.lessonDate, cell.slotStartAt, serverNowMs);
}

export interface PostStartConfirmDetails {
  minutesSinceStart: number;
  timeslotIds: string[];
}

export function extractPostStartConfirmDetails(error: unknown): PostStartConfirmDetails | null {
  if (!error || typeof error !== 'object') return null;
  const errObj = error as {
    response?: {
      status?: number;
      data?: {
        code?: string;
        errorCode?: string;
        details?: { minutesSinceStart?: unknown; timeslotIds?: unknown };
      };
    };
    code?: string;
    details?: { minutesSinceStart?: unknown; timeslotIds?: unknown };
  };
  const data = errObj.response?.data;
  const code = data?.code ?? data?.errorCode ?? errObj.code;
  if (code !== 'POST_START_CONFIRM_REQUIRED') return null;
  const details = data?.details ?? errObj.details;
  const minutesRaw = details?.minutesSinceStart;
  const minutesSinceStart =
    typeof minutesRaw === 'number' && Number.isFinite(minutesRaw)
      ? Math.max(0, Math.floor(minutesRaw))
      : 0;
  const rawIds = details?.timeslotIds;
  const timeslotIds = Array.isArray(rawIds)
    ? rawIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : [];
  return { minutesSinceStart, timeslotIds };
}

export function isPostStartOperationRecord(record: {
  contextJson?: Record<string, unknown> | null;
  context_json?: Record<string, unknown> | null;
}): boolean {
  const ctx = record.contextJson ?? record.context_json;
  return Boolean(ctx && ctx.postStart === true);
}
