/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { SseManager } from '@topeetop/sse-core';
import type { SseSignalDispatcherPort } from '@topeetop/dream-core';

/**
 * Publishes lightweight `BADGE_SYNC` SSE signals via `@topeetop/sse-core`
 * after notification read-state transitions or post-commit flushes.
 */
export class NotificationSseAdapter implements SseSignalDispatcherPort {
  private readonly getSseManager: () => SseManager | null;

  constructor(getSseManager: () => SseManager | null) {
    this.getSseManager = getSseManager;
  }

  async dispatchBadgeSync(recipientAccountIds: string[]): Promise<void> {
    const manager = this.getSseManager();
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
