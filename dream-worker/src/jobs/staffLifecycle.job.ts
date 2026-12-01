/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { formatUtc8Date } from '@topeetop/dream-core';
import type { JobExecutionContext } from './types.js';

export interface StaffLifecyclePort {
  runDailyResignationAndPriceBatch(todayUtc8Date?: string): Promise<unknown>;
}

export const STAFF_LIFECYCLE_JOB_KEY = 'staff-resignation-and-price-batch';
export const STAFF_LIFECYCLE_CRON = '5 0 * * *';
export const STAFF_LIFECYCLE_TIMEZONE = 'Asia/Shanghai';

/**
 * Creates the daily 00:05 Asia/Shanghai teacher resignation and scheduled price batch handler.
 * Falls back to a safe no-op if TeacherService is not injected.
 */
export function createStaffLifecycleHandler(
  teacherService?: StaffLifecyclePort | null
): (ctx?: JobExecutionContext) => Promise<unknown> {
  return async (ctx?: JobExecutionContext) => {
    if (!teacherService) {
      console.warn(
        '[StaffLifecycle] teacherService is not initialized; skipping daily resignation and price batch.'
      );
      return undefined;
    }
    const targetUtc8Date = ctx ? formatUtc8Date(ctx.scheduledAt) : undefined;
    return teacherService.runDailyResignationAndPriceBatch(targetUtc8Date);
  };
}
