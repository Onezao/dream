/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { SseManager } from '@topeetop/sse-core';
import type { StaffRoleInvalidationPort } from '@topeetop/dream-core';

export type WorkerRoleInvalidationSink = Pick<SseManager, 'createMessage'>;

export interface WorkerStaffRoleInvalidationAdapterDeps {
  sink: WorkerRoleInvalidationSink;
  logger?: Pick<Console, 'warn'>;
}

/**
 * Worker-side `StaffRoleInvalidationPort`.
 *
 * `dream-worker` has no in-process SSE hub, but it does own an `SseManager` whose
 * `createMessage` writes a durable row into `notification.messages`. The backend
 * `DbPollerManager` polls that shared table and delivers `ROLE_CONTEXT_INVALIDATED` to any
 * connected session, so the worker gets a deterministic cross-process invalidation channel
 * without new DDL or a second transport.
 *
 * A failed insert is isolated per account: the remaining accounts are still enqueued and a
 * structured warning is logged.
 */
export class WorkerStaffRoleInvalidationAdapter implements StaffRoleInvalidationPort {
  private readonly sink: WorkerRoleInvalidationSink;
  private readonly logger: Pick<Console, 'warn'>;

  constructor(deps: WorkerStaffRoleInvalidationAdapterDeps) {
    this.sink = deps.sink;
    this.logger = deps.logger ?? console;
  }

  async invalidateAccounts(accountIds: string[]): Promise<void> {
    if (accountIds.length === 0) {
      return;
    }

    for (const accountId of accountIds) {
      try {
        await this.sink.createMessage({
          userId: accountId,
          audience: 'user',
          eventType: 'ROLE_CONTEXT_INVALIDATED',
          entityId: 'system',
          payload: {
            reason: 'STAFF_ROLE_CHANGED',
            adminId: 'system',
          },
        });
      } catch (err: unknown) {
        this.logger.warn({
          event: 'STAFF_ROLE_INVALIDATION_FAILED',
          source: 'dream-worker',
          accountId,
          reason: 'STAFF_ROLE_CHANGED',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }
}
