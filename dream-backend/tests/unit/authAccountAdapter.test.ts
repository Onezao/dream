/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import { AuthAccountAdapter } from '../../src/adapters/authAccount.adapter.js';

describe('AuthAccountAdapter.findById', () => {
  const accountId = 'acc123456789';

  function createMockDb(executeQuery: jest.Mock): DatabaseService {
    return { executeQuery } as unknown as DatabaseService;
  }

  it('returns null without querying when accountId is empty', async () => {
    const executeQuery = jest.fn();
    const adapter = new AuthAccountAdapter(createMockDb(executeQuery));

    await expect(adapter.findById('')).resolves.toBeNull();
    expect(executeQuery).not.toHaveBeenCalled();
  });

  it('returns null when UserProvider.findUserById returns empty rows', async () => {
    const executeQuery = jest.fn().mockResolvedValueOnce([]);
    const adapter = new AuthAccountAdapter(createMockDb(executeQuery));

    await expect(adapter.findById(accountId)).resolves.toBeNull();
    expect(executeQuery).toHaveBeenCalledTimes(1);
    expect(executeQuery.mock.calls[0][1]).toEqual([accountId]);
  });

  it('maps an active confirmed user row to accountStatus ACTIVE', async () => {
    const confirmedAt = new Date('2026-01-01T00:00:00.000Z');
    const executeQuery = jest.fn().mockResolvedValueOnce([
      {
        id: accountId,
        email: 'alice@topee.top',
        email_confirmed_at: confirmedAt,
        banned_until: null,
        deleted_at: null,
        failed_login_attempts: 0,
        raw_user_meta_data: { nickname: 'Alice' },
      },
    ]);
    const adapter = new AuthAccountAdapter(createMockDb(executeQuery));

    const result = await adapter.findById(accountId);
    expect(result).toEqual({
      id: accountId,
      email: 'alice@topee.top',
      nickname: 'Alice',
      emailConfirmedAt: confirmedAt,
      bannedUntil: null,
      lockedUntil: null,
      deletedAt: null,
      accountStatus: 'ACTIVE',
    });
  });

  it('maps a banned user row (banned_until in future, failed_login_attempts < 5) to BANNED', async () => {
    const futureDate = new Date(Date.now() + 60 * 60 * 1000);
    const executeQuery = jest.fn().mockResolvedValueOnce([
      {
        id: accountId,
        email: 'alice@topee.top',
        email_confirmed_at: new Date('2026-01-01T00:00:00.000Z'),
        banned_until: futureDate,
        deleted_at: null,
        failed_login_attempts: 0,
      },
    ]);
    const adapter = new AuthAccountAdapter(createMockDb(executeQuery));

    const result = await adapter.findById(accountId);
    expect(result?.accountStatus).toBe('BANNED');
    expect(result?.bannedUntil).toEqual(futureDate);
    expect(result?.lockedUntil).toBeNull();
  });

  it('maps a locked user row (banned_until in future, failed_login_attempts >= 5) to LOCKED', async () => {
    const futureDate = new Date(Date.now() + 60 * 60 * 1000);
    const executeQuery = jest.fn().mockResolvedValueOnce([
      {
        id: accountId,
        email: 'alice@topee.top',
        email_confirmed_at: new Date('2026-01-01T00:00:00.000Z'),
        banned_until: futureDate,
        deleted_at: null,
        failed_login_attempts: 5,
      },
    ]);
    const adapter = new AuthAccountAdapter(createMockDb(executeQuery));

    const result = await adapter.findById(accountId);
    expect(result?.accountStatus).toBe('LOCKED');
    expect(result?.lockedUntil).toEqual(futureDate);
    expect(result?.bannedUntil).toBeNull();
  });

  it('maps a soft-deleted user row to DEACTIVATED', async () => {
    const deletedAt = new Date('2026-06-01T00:00:00.000Z');
    const executeQuery = jest.fn().mockResolvedValueOnce([
      {
        id: accountId,
        email: 'alice@topee.top',
        email_confirmed_at: new Date('2026-01-01T00:00:00.000Z'),
        banned_until: null,
        deleted_at: deletedAt,
        failed_login_attempts: 0,
      },
    ]);
    const adapter = new AuthAccountAdapter(createMockDb(executeQuery));

    const result = await adapter.findById(accountId);
    expect(result?.accountStatus).toBe('DEACTIVATED');
    expect(result?.deletedAt).toEqual(deletedAt);
  });

  it('propagates database errors instead of swallowing them', async () => {
    const dbError = Object.assign(new Error('DB connection refused'), { code: 'ECONNREFUSED' });
    const executeQuery = jest.fn().mockRejectedValueOnce(dbError);
    const adapter = new AuthAccountAdapter(createMockDb(executeQuery));

    await expect(adapter.findById(accountId)).rejects.toBe(dbError);
  });
});
