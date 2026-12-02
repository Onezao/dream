/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { TeacherSalaryReportRecord } from '@topeetop/dream-core';
import type { JobExecutionContext } from './types.js';

export interface WeeklyTuesdayReleasePort {
  autoReleaseTuesdayDrafts(weekStartDate?: string): Promise<TeacherSalaryReportRecord[]>;
}

export interface WeeklyTuesdayReleaseResult {
  releasedCount: number;
  releasedReportIds: string[];
  executedAt: string;
}

export const WEEKLY_TUESDAY_RELEASE_JOB_KEY = 'weekly-tuesday-release';
export const WEEKLY_TUESDAY_RELEASE_CRON = '0 20 * * 2';
export const WEEKLY_TUESDAY_RELEASE_TIMEZONE = 'Asia/Shanghai';

/**
 * Creates the Tuesday 20:00 Asia/Shanghai salary report auto-release handler (`DRAFT_REVIEW -> READY_TO_PAY`).
 */
export function createWeeklyTuesdayReleaseHandler(
  port?: WeeklyTuesdayReleasePort | null,
  now: () => number = () => Date.now()
): (ctx?: JobExecutionContext) => Promise<WeeklyTuesdayReleaseResult | undefined> {
  return async (ctx?: JobExecutionContext) => {
    if (!port) {
      console.warn(
        '[WeeklyTuesdayRelease] teacherSalaryService is not initialized; skipping Tuesday 20:00 auto-release.'
      );
      return undefined;
    }

    const released = await port.autoReleaseTuesdayDrafts();
    return {
      releasedCount: released.length,
      releasedReportIds: released.map((r) => r.id),
      executedAt: (ctx?.scheduledAt ?? new Date(now())).toISOString(),
    };
  };
}
