/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  RoleInvalidationNotifier,
  StaffRoleInvalidationPort,
} from '@topeetop/dream-core';

export interface StaffRoleInvalidationAdapterDeps {
  roleInvalidationNotifier: RoleInvalidationNotifier;
  logger?: Pick<Console, 'warn'>;
}

/**
 * Real `StaffRoleInvalidationPort` pushing `ROLE_CONTEXT_INVALIDATED` for every staff account
 * whose business role changed. Backend-only: the notifier fans events out through the shared
 * SSE manager.
 *
 * Push failures are isolated per account: the remaining accounts are still invalidated and a
 * structured warning is logged so a single dead SSE connection cannot mask the rest.
 */
export class StaffRoleInvalidationAdapter implements StaffRoleInvalidationPort {
  private readonly roleInvalidationNotifier: RoleInvalidationNotifier;
  private readonly logger: Pick<Console, 'warn'>;

  constructor(deps: StaffRoleInvalidationAdapterDeps) {
    this.roleInvalidationNotifier = deps.roleInvalidationNotifier;
    this.logger = deps.logger ?? console;
  }

  async invalidateAccounts(accountIds: string[]): Promise<void> {
    if (accountIds.length === 0) {
      return;
    }

    for (const accountId of accountIds) {
      try {
        await this.roleInvalidationNotifier.notifyRoleContextInvalidated(accountId, {
          reason: 'STAFF_ROLE_CHANGED',
          adminId: 'system',
        });
      } catch (err: unknown) {
        this.logger.warn({
          event: 'STAFF_ROLE_INVALIDATION_FAILED',
          accountId,
          reason: 'STAFF_ROLE_CHANGED',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }
}
