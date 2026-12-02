/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import { WorkerAuthAccountAdapter } from '../src/adapters/authAccount.adapter.js';

describe('WorkerAuthAccountAdapter', () => {
  it('maps active, unverified, and deactivated auth-core users via injected DatabaseService', async () => {
    const executeQuery = jest.fn(async (_sql: string, params: unknown[]) => {
      const id = params[0] as string;
      if (id === 'acc_active01') {
        return [
          {
            id: 'acc_active01',
            email: 'active@topee.top',
            email_confirmed_at: '2026-01-01T00:00:00Z',
            banned_until: null,
            deleted_at: null,
            failed_login_attempts: 0,
          },
        ];
      }
      if (id === 'acc_unverif1') {
        return [
          {
            id: 'acc_unverif1',
            email: 'unverified@topee.top',
            email_confirmed_at: null,
            banned_until: null,
            deleted_at: null,
            failed_login_attempts: 0,
          },
        ];
      }
      if (id === 'acc_deact001') {
        return [
          {
            id: 'acc_deact001',
            email: 'deleted@topee.top',
            email_confirmed_at: '2026-01-01T00:00:00Z',
            banned_until: null,
            deleted_at: '2026-02-01T00:00:00Z',
            failed_login_attempts: 0,
          },
        ];
      }
      return [];
    });

    const mockDb = { executeQuery } as unknown as DatabaseService;
    const adapter = new WorkerAuthAccountAdapter(mockDb);

    const result = await adapter.findByIds([
      'acc_active01',
      'acc_active01',
      'acc_unverif1',
      'acc_deact001',
      'acc_missing1',
    ]);

    expect(executeQuery).toHaveBeenCalledTimes(4);
    expect(result.size).toBe(3);

    expect(result.get('acc_active01')).toMatchObject({
      id: 'acc_active01',
      email: 'active@topee.top',
      accountStatus: 'ACTIVE',
    });
    expect(result.get('acc_active01')?.emailConfirmedAt).toBeInstanceOf(Date);

    expect(result.get('acc_unverif1')).toMatchObject({
      id: 'acc_unverif1',
      email: 'unverified@topee.top',
      emailConfirmedAt: null,
      accountStatus: 'UNVERIFIED',
    });

    expect(result.get('acc_deact001')).toMatchObject({
      id: 'acc_deact001',
      email: 'deleted@topee.top',
      accountStatus: 'DEACTIVATED',
    });
  });

  it('returns an empty map without querying when accountIds is empty', async () => {
    const executeQuery = jest.fn();
    const mockDb = { executeQuery } as unknown as DatabaseService;
    const adapter = new WorkerAuthAccountAdapter(mockDb);

    const result = await adapter.findByIds([]);
    expect(result.size).toBe(0);
    expect(executeQuery).not.toHaveBeenCalled();
  });
});
