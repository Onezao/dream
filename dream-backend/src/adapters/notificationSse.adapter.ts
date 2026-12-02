/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { NotificationManager } from '@topeetop/notification-core';
import type { SseSignalDispatcherPort } from '@topeetop/dream-core';

/**
 * Publishes lightweight `BADGE_SYNC` SSE signals via `@topeetop/notification-core`
 * after notification read-state transitions or post-commit flushes.
 */
export class NotificationSseAdapter implements SseSignalDispatcherPort {
  private readonly getNotificationManager: () => NotificationManager | null;

  constructor(getNotificationManager: () => NotificationManager | null) {
    this.getNotificationManager = getNotificationManager;
  }

  async dispatchBadgeSync(recipientAccountIds: string[]): Promise<void> {
    const manager = this.getNotificationManager();
    if (!manager || recipientAccountIds.length === 0) {
      return;
    }

    const uniqueIds = Array.from(new Set(recipientAccountIds));
    await Promise.all(
      uniqueIds.map((userId) =>
        manager.createMessage({
          userId,
          audience: 'user',
          eventType: 'BADGE_SYNC',
          payload: { domains: ['notifications'] },
        })
      )
    );
  }
}
