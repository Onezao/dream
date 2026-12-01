/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export interface NotificationCleanupPort {
  cleanup(days?: number): Promise<unknown>;
}

export const NOTIFICATION_CLEANUP_CRON = '0 3 * * *';
export const NOTIFICATION_CLEANUP_RETENTION_DAYS = 7;

/**
 * Creates a daily cleanup job handler that purges expired notification.messages
 * rows older than 7 days via NotificationManager.cleanup(7).
 */
export function createNotificationCleanupHandler(
  notificationManager?: NotificationCleanupPort | null
): () => Promise<void> {
  return async () => {
    if (!notificationManager) {
      console.warn(
        '[NotificationCleanup] notificationManager is not initialized; skipping cleanup(7).'
      );
      return;
    }
    await notificationManager.cleanup(NOTIFICATION_CLEANUP_RETENTION_DAYS);
  };
}
