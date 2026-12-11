/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PurgeExpiredResult } from '@topeetop/dream-core';
import type { JobExecutionContext } from './types.js';

export interface DailyMaintenanceCleanupPort {
  purgeExpiredNotifications(batchSize?: number): Promise<PurgeExpiredResult>;
}

export interface SlotOverrideCleanupPort {
  purgeExpiredOverrides?(now?: Date): Promise<number>;
  cleanupExpiredOverrides?(now?: Date): Promise<number>;
}

export interface DailyMaintenanceCleanupResult {
  notifications?: PurgeExpiredResult;
  purgedSlotOverrides: number;
}

export const DAILY_MAINTENANCE_CLEANUP_JOB_KEY = 'daily-maintenance-cleanup';
export const DAILY_MAINTENANCE_CLEANUP_CRON = '45 3 * * *';
export const DAILY_MAINTENANCE_CLEANUP_TIMEZONE = 'Asia/Shanghai';

/**
 * Creates the daily 03:45 Asia/Shanghai maintenance cleanup handler that purges
 * expired notifications (90d/180d) and expired slot_overrides (>90d UTC+8).
 */
export function createDailyMaintenanceCleanupHandler(
  notificationCenterService?: DailyMaintenanceCleanupPort | null,
  slotOverrideService?: SlotOverrideCleanupPort | null,
  now: () => number = () => Date.now()
): (ctx?: JobExecutionContext) => Promise<DailyMaintenanceCleanupResult | PurgeExpiredResult | undefined> {
  return async (ctx?: JobExecutionContext) => {
    const referenceNow = ctx?.scheduledAt ?? new Date(now());

    let notificationResult: PurgeExpiredResult | undefined;
    if (notificationCenterService) {
      notificationResult = await notificationCenterService.purgeExpiredNotifications();
    } else {
      console.warn(
        '[DailyMaintenanceCleanup] notificationCenterService is not initialized; skipping purgeExpiredNotifications().'
      );
    }

    let purgedSlotOverrides = 0;
    if (slotOverrideService) {
      if (typeof slotOverrideService.purgeExpiredOverrides === 'function') {
        purgedSlotOverrides = await slotOverrideService.purgeExpiredOverrides(referenceNow);
      } else if (typeof slotOverrideService.cleanupExpiredOverrides === 'function') {
        purgedSlotOverrides = await slotOverrideService.cleanupExpiredOverrides(referenceNow);
      }
    }

    if (!notificationCenterService && !slotOverrideService) {
      return undefined;
    }

    if (notificationResult && !slotOverrideService) {
      return notificationResult;
    }

    return {
      notifications: notificationResult,
      purgedSlotOverrides,
    };
  };
}
