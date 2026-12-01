/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { GroupClassRecord } from '@topeetop/dream-core';
import type { JobExecutionContext } from './types.js';

export interface UnassignedClassRemindPort {
  findUnassignedClassesForRemind(now?: Date): Promise<GroupClassRecord[]>;
}

export type UnassignedClassRemindDispatcher = (
  classes: GroupClassRecord[]
) => Promise<void> | void;

export const UNASSIGNED_CLASS_REMIND_JOB_KEY = 'daily-unassigned-class-remind';
export const UNASSIGNED_CLASS_REMIND_CRON = '0 9 * * *';
export const UNASSIGNED_CLASS_REMIND_TIMEZONE = 'Asia/Shanghai';

/**
 * Creates the daily 09:00 Asia/Shanghai unassigned group class reminder handler (>= 14 days).
 * Falls back to a safe no-op if ClassService or M4 notification dispatcher is not initialized.
 */
export function createDailyUnassignedClassRemindHandler(
  classService?: UnassignedClassRemindPort | null,
  dispatcher?: UnassignedClassRemindDispatcher | null
): (ctx?: JobExecutionContext) => Promise<unknown> {
  return async (ctx?: JobExecutionContext) => {
    if (!classService) {
      console.warn(
        '[UnassignedClassRemind] classService is not initialized; skipping daily unassigned class reminder.'
      );
      return undefined;
    }

    const unassignedClasses = await classService.findUnassignedClassesForRemind(ctx?.scheduledAt);
    if (unassignedClasses.length === 0) {
      return { matchedCount: 0, dispatched: false };
    }

    if (!dispatcher) {
      console.info(
        `[UnassignedClassRemind] Found ${unassignedClasses.length} unassigned class(es) >= 14 days; M4 notification dispatcher not wired yet (no-op).`
      );
      return { matchedCount: unassignedClasses.length, dispatched: false };
    }

    await dispatcher(unassignedClasses);
    return { matchedCount: unassignedClasses.length, dispatched: true };
  };
}
