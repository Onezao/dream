/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { SseManager } from '@topeetop/sse-core';
import type { RoleInvalidationNotifier } from '@topeetop/dream-core';

/**
 * Publishes real-time `ROLE_CONTEXT_INVALIDATED` events through `@topeetop/sse-core` SSE queue.
 */
export class NotificationRoleInvalidationNotifier implements RoleInvalidationNotifier {
  private readonly getSseManager: () => SseManager | null;

  constructor(getSseManager: () => SseManager | null) {
    this.getSseManager = getSseManager;
  }

  async notifyRoleContextInvalidated(
    targetAccountId: string,
    payload: { reason: string; adminId: string }
  ): Promise<void> {
    const manager = this.getSseManager();
    if (!manager) {
      return;
    }

    await manager.createMessage({
      userId: targetAccountId,
      audience: 'user',
      eventType: 'ROLE_CONTEXT_INVALIDATED',
      entityId: payload.adminId,
      payload,
    });
  }
}
