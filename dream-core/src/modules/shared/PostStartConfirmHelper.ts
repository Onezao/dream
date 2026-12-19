/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type { TimeslotStatus } from '../orders/orders.types.js';

export interface PostStartTimeslotCandidate {
  id: string;
  status: TimeslotStatus | string;
  lessonStartAt?: Date | null;
}

export interface PostStartCheckResult {
  isPostStart: boolean;
  minutesSinceStart: number;
  timeslotIds: string[];
}

export interface PostStartAuditFields {
  postStart: true;
  minutesSinceStart: number;
}

/**
 * Closed/completed timeslot statuses are excluded from post-start confirmation.
 */
export function isTimeslotNotClosed(status: TimeslotStatus | string): boolean {
  return status !== 'COMPLETED' && status !== 'CANCELLED';
}

/**
 * Evaluates whether any candidate timeslot has already started while still not closed/completed.
 * Missing `lessonStartAt` (abnormal data) does not trigger post-start confirmation.
 */
export function evaluatePostStartTimeslots(
  timeslots: readonly PostStartTimeslotCandidate[],
  now: Date
): PostStartCheckResult {
  const nowMs = now.getTime();
  const postStartTimeslots: Array<{ id: string; minutesSinceStart: number }> = [];

  for (const ts of timeslots) {
    if (!isTimeslotNotClosed(ts.status)) {
      continue;
    }
    if (!ts.lessonStartAt) {
      continue;
    }
    const startMs = ts.lessonStartAt.getTime();
    if (nowMs >= startMs) {
      const minutesSinceStart = Math.max(0, Math.floor((nowMs - startMs) / 60_000));
      postStartTimeslots.push({ id: ts.id, minutesSinceStart });
    }
  }

  if (postStartTimeslots.length === 0) {
    return {
      isPostStart: false,
      minutesSinceStart: 0,
      timeslotIds: [],
    };
  }

  const minutesSinceStart = Math.max(...postStartTimeslots.map((item) => item.minutesSinceStart));
  return {
    isPostStart: true,
    minutesSinceStart,
    timeslotIds: postStartTimeslots.map((item) => item.id),
  };
}

/**
 * Asserts that `confirmPostStart` is explicitly true when any candidate timeslot has started.
 * Throws 409 POST_START_CONFIRM_REQUIRED otherwise.
 */
export function assertPostStartConfirmed(
  timeslots: readonly PostStartTimeslotCandidate[],
  confirmPostStart: boolean | undefined,
  now: Date
): PostStartCheckResult {
  const result = evaluatePostStartTimeslots(timeslots, now);
  if (result.isPostStart && !confirmPostStart) {
    throw new ApiError(
      'Lesson has already started; confirmation is required before proceeding',
      409,
      'POST_START_CONFIRM_REQUIRED',
      {
        minutesSinceStart: result.minutesSinceStart,
        timeslotIds: result.timeslotIds,
      }
    );
  }
  return result;
}

/**
 * Merges `{ postStart: true, minutesSinceStart }` into a `context_json` object when post-start is active.
 * Always preserves existing keys without overwriting them.
 */
export function mergePostStartContext(
  baseContext: Record<string, unknown>,
  postStartResult: PostStartCheckResult | null | undefined
): Record<string, unknown> {
  if (!postStartResult || !postStartResult.isPostStart) {
    return baseContext;
  }
  return {
    ...baseContext,
    postStart: true,
    minutesSinceStart: postStartResult.minutesSinceStart,
  };
}
