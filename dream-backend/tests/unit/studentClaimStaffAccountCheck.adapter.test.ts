/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import { AuthStaffAccountCheckAdapter } from '../../src/adapters/authAccount.adapter.js';

const STAFF_FORBIDDEN_REASON =
  'Cannot claim trial profile to an active or frozen staff/admin account';

interface MockDbOptions {
  users: Record<string, unknown>[];
  adminRow?: Record<string, unknown> | null;
  monitorRow?: Record<string, unknown> | null;
  teacherRow?: Record<string, unknown> | null;
}

function buildMockDb(options: MockDbOptions) {
  const executeQuery = jest.fn().mockResolvedValue(options.users);
  const getOne = jest.fn(async (sql: string) => {
    if (sql.includes('dream.admin_accounts')) {
      return options.adminRow ?? null;
    }
    if (sql.includes('dream.monitor_profiles')) {
      return options.monitorRow ?? null;
    }
    if (sql.includes('dream.teacher_profiles')) {
      return options.teacherRow ?? null;
    }
    return null;
  });
  return {
    db: { executeQuery, getOne } as unknown as DatabaseService,
    executeQuery,
    getOne,
  };
}

function buildUserRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'acc000000001',
    email: 'target@example.com',
    email_confirmed_at: new Date('2026-01-01T00:00:00Z'),
    banned_until: null,
    deleted_at: null,
    failed_login_attempts: 0,
    created_at: new Date('2026-01-01T00:00:00Z'),
    raw_user_meta_data: null,
    ...overrides,
  };
}

function buildAdminRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'adm000000001',
    account_id: 'acc000000001',
    display_name: 'Admin One',
    status: 'ACTIVE',
    is_permanent_primary: false,
    granted_at: new Date('2026-01-01T00:00:00Z'),
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    deleted_at: null,
    ...overrides,
  };
}

function buildMonitorRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'mon000000001',
    account_id: 'acc000000001',
    status: 'ACTIVE',
    display_name: 'Monitor One',
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    deleted_at: null,
    ...overrides,
  };
}

function buildTeacherRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tch000000001',
    account_id: 'acc000000001',
    status: 'ACTIVE',
    display_name: 'Teacher One',
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    deleted_at: null,
    resigned_at: null,
    ...overrides,
  };
}

describe('AuthStaffAccountCheckAdapter.checkEmailForTrialClaim', () => {
  it('returns DEACTIVATED with a null account for a missing auth account', async () => {
    const { db, getOne } = buildMockDb({ users: [] });
    const adapter = new AuthStaffAccountCheckAdapter(db);

    await expect(adapter.checkEmailForTrialClaim('missing@example.com')).resolves.toEqual({
      accountId: null,
      isForbiddenStaff: false,
      accountStatus: 'DEACTIVATED',
    });
    expect(getOne).not.toHaveBeenCalled();
  });

  it('returns DEACTIVATED with a null account for a soft-deleted auth account', async () => {
    const { db, getOne } = buildMockDb({
      users: [buildUserRow({ deleted_at: new Date('2026-02-01T00:00:00Z') })],
    });
    const adapter = new AuthStaffAccountCheckAdapter(db);

    await expect(adapter.checkEmailForTrialClaim('target@example.com')).resolves.toEqual({
      accountId: null,
      isForbiddenStaff: false,
      accountStatus: 'DEACTIVATED',
    });
    expect(getOne).not.toHaveBeenCalled();
  });

  it.each([
    ['UNVERIFIED', { email_confirmed_at: null }],
    ['LOCKED', { banned_until: new Date(Date.now() + 60 * 60_000), failed_login_attempts: 5 }],
    ['BANNED', { banned_until: new Date(Date.now() + 60 * 60_000), failed_login_attempts: 1 }],
  ])('returns accountStatus %s without staff lookups', async (expectedStatus, overrides) => {
    const { db, getOne } = buildMockDb({ users: [buildUserRow(overrides)] });
    const adapter = new AuthStaffAccountCheckAdapter(db);

    await expect(adapter.checkEmailForTrialClaim('target@example.com')).resolves.toEqual({
      accountId: 'acc000000001',
      isForbiddenStaff: false,
      accountStatus: expectedStatus,
    });
    expect(getOne).not.toHaveBeenCalled();
  });

  it('forbids an ACTIVE admin account with the existing English reason', async () => {
    const { db } = buildMockDb({
      users: [buildUserRow()],
      adminRow: buildAdminRow({ status: 'ACTIVE' }),
    });
    const adapter = new AuthStaffAccountCheckAdapter(db);

    await expect(adapter.checkEmailForTrialClaim('target@example.com')).resolves.toEqual({
      accountId: 'acc000000001',
      isForbiddenStaff: true,
      reason: STAFF_FORBIDDEN_REASON,
      accountStatus: 'ACTIVE',
    });
  });

  it('does not forbid a REVOKED admin, RESIGNED monitor, or resigned teacher as staff', async () => {
    const { db } = buildMockDb({
      users: [buildUserRow()],
      adminRow: buildAdminRow({ status: 'REVOKED' }),
      monitorRow: buildMonitorRow({ status: 'RESIGNED' }),
      teacherRow: buildTeacherRow({ resigned_at: new Date('2026-03-01T00:00:00Z') }),
    });
    const adapter = new AuthStaffAccountCheckAdapter(db);

    await expect(adapter.checkEmailForTrialClaim('target@example.com')).resolves.toEqual({
      accountId: 'acc000000001',
      isForbiddenStaff: false,
      accountStatus: 'ACTIVE',
    });
  });

  it('forbids an ACTIVE monitor account', async () => {
    const { db } = buildMockDb({
      users: [buildUserRow()],
      monitorRow: buildMonitorRow({ status: 'ACTIVE', deleted_at: null }),
    });
    const adapter = new AuthStaffAccountCheckAdapter(db);

    await expect(adapter.checkEmailForTrialClaim('target@example.com')).resolves.toEqual({
      accountId: 'acc000000001',
      isForbiddenStaff: true,
      reason: STAFF_FORBIDDEN_REASON,
      accountStatus: 'ACTIVE',
    });
  });

  it('forbids a HANDOVER_FROZEN monitor account', async () => {
    const { db } = buildMockDb({
      users: [buildUserRow()],
      monitorRow: buildMonitorRow({ status: 'HANDOVER_FROZEN', deleted_at: null }),
    });
    const adapter = new AuthStaffAccountCheckAdapter(db);

    await expect(adapter.checkEmailForTrialClaim('target@example.com')).resolves.toEqual({
      accountId: 'acc000000001',
      isForbiddenStaff: true,
      reason: STAFF_FORBIDDEN_REASON,
      accountStatus: 'ACTIVE',
    });
  });

  it('forbids a teacher profile that is not deleted and not resigned', async () => {
    const { db } = buildMockDb({
      users: [buildUserRow()],
      teacherRow: buildTeacherRow({ deleted_at: null, resigned_at: null }),
    });
    const adapter = new AuthStaffAccountCheckAdapter(db);

    await expect(adapter.checkEmailForTrialClaim('target@example.com')).resolves.toEqual({
      accountId: 'acc000000001',
      isForbiddenStaff: true,
      reason: STAFF_FORBIDDEN_REASON,
      accountStatus: 'ACTIVE',
    });
  });

  it('allows a plain ACTIVE parent account (no admin/monitor/teacher profile)', async () => {
    const { db, getOne } = buildMockDb({ users: [buildUserRow()] });
    const adapter = new AuthStaffAccountCheckAdapter(db);

    await expect(adapter.checkEmailForTrialClaim('target@example.com')).resolves.toEqual({
      accountId: 'acc000000001',
      isForbiddenStaff: false,
      accountStatus: 'ACTIVE',
    });
    expect(getOne).toHaveBeenCalledTimes(3);
  });
});
