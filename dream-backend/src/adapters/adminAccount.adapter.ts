/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import { AdminAccountMapper, type AdminAccountPort } from '@topeetop/dream-core';

export interface AdminAccountPortAdapterDeps {
  adminAccountMapper?: AdminAccountMapper;
}

/**
 * Adapter implementing `AdminAccountPort` via `AdminAccountMapper.findPermanentPrimaryActive`.
 */
export class AdminAccountPortAdapter implements AdminAccountPort {
  private readonly adminAccountMapper: AdminAccountMapper;

  constructor(deps: AdminAccountPortAdapterDeps = {}) {
    this.adminAccountMapper = deps.adminAccountMapper ?? new AdminAccountMapper();
  }

  async getPermanentMasterAdminAccountId(client?: PoolClient): Promise<string> {
    const master = await this.adminAccountMapper.findPermanentPrimaryActive(client);
    if (!master) {
      throw new ApiError(
        'Permanent master admin account not found',
        500,
        'INTERNAL_ERROR'
      );
    }
    return master.accountId;
  }
}
