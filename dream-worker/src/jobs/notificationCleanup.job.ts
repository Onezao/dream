/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { JobExecutionContext } from './types.js';

export interface NotificationCleanupPort {
  cleanup(days?: number): Promise<unknown>;
}

export const NOTIFICATION_CLEANUP_JOB_KEY = 'notification-signal-cleanup';
export const NOTIFICATION_CLEANUP_CRON = '0 3 * * *';
export const NOTIFICATION_CLEANUP_TIMEZONE = 'Asia/Shanghai';
export const NOTIFICATION_CLEANUP_RETENTION_DAYS = 7;

/**
 * Creates a daily cleanup job handler that purges expired notification.messages
 * rows older than 7 days via NotificationManager.cleanup(7).
 */
export function createNotificationCleanupHandler(
  notificationManager?: NotificationCleanupPort | null
): (ctx?: JobExecutionContext) => Promise<unknown> {
  return async (_ctx?: JobExecutionContext) => {
    if (!notificationManager) {
      console.warn(
        '[NotificationCleanup] notificationManager is not initialized; skipping cleanup(7).'
      );
      return undefined;
    }
    return notificationManager.cleanup(NOTIFICATION_CLEANUP_RETENTION_DAYS);
  };
}
