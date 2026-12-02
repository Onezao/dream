/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DailyCloseLessonResult } from '@topeetop/dream-core';
import type { JobExecutionContext } from './types.js';

export interface DailyCloseLessonPort {
  closePreviousDayLessons(scheduledTimeUtc8?: Date): Promise<DailyCloseLessonResult>;
}

export const DAILY_CLOSE_LESSONS_JOB_KEY = 'daily-close-lessons';
export const DAILY_CLOSE_LESSONS_CRON = '0 2 * * *';
export const DAILY_CLOSE_LESSONS_TIMEZONE = 'Asia/Shanghai';

/**
 * Creates the daily 02:00 Asia/Shanghai lesson auto-close handler.
 */
export function createDailyCloseLessonsHandler(
  port?: DailyCloseLessonPort | null,
  now: () => number = () => Date.now()
): (ctx?: JobExecutionContext) => Promise<DailyCloseLessonResult | undefined> {
  return async (ctx?: JobExecutionContext) => {
    if (!port) {
      console.warn(
        '[DailyCloseLessons] dailyCloseLessonService is not initialized; skipping 02:00 auto-close.'
      );
      return undefined;
    }

    const scheduledAt = ctx?.scheduledAt ?? new Date(now());
    return port.closePreviousDayLessons(scheduledAt);
  };
}
