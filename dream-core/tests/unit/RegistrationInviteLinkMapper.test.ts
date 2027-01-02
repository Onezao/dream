/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import {
  RegistrationInviteLinkMapper,
  type RegistrationInviteLinkRow,
} from '../../src/db/RegistrationInviteLinkMapper.js';

function createMockClient(): { client: PoolClient; queryMock: jest.Mock } {
  const queryMock = jest.fn();
  const client = {
    query: queryMock,
    release: jest.fn(),
  } as unknown as PoolClient;
  return { client, queryMock };
}

function buildInviteRow(
  overrides: Partial<RegistrationInviteLinkRow> = {}
): RegistrationInviteLinkRow {
  return {
    id: 'inv000000001',
    invite_token: 'tok_0123456789abcdef0123456789ab',
    target_role_hint: 'teacher',
    internal_note: 'Alice referral note',
    created_by_account_id: 'accMon000001',
    created_by_monitor_id: 'mp0000000001',
    status: 'UNUSED',
    claiming_token: null,
    claiming_expires_at: null,
    registered_account_id: null,
    registered_email: null,
    registered_nickname: null,
    teacher_profile_id: null,
    used_at: null,
    revoked_by_account_id: null,
    revoked_at: null,
    created_at: '2027-01-02T00:00:00.000Z',
    updated_at: '2027-01-02T00:00:00.000Z',
    ...overrides,
  };
}

describe('RegistrationInviteLinkMapper (DI Unit Tests)', () => {
  let mockDb: jest.Mocked<DatabaseService>;
  let mapper: RegistrationInviteLinkMapper;

  beforeEach(() => {
    jest.clearAllMocks();
    mockDb = {
      executeQuery: jest.fn(),
      getOne: jest.fn(),
      executeTx: jest.fn(),
      healthCheck: jest.fn(),
      close: jest.fn(),
      getPool: jest.fn(),
    } as unknown as jest.Mocked<DatabaseService>;
    mapper = new RegistrationInviteLinkMapper(mockDb);
  });

  it('create inserts into dream.registration_invite_links with UNUSED status and short id', async () => {
    mockDb.getOne.mockResolvedValueOnce(buildInviteRow());

    const created = await mapper.create({
      id: 'inv000000001',
      inviteToken: 'tok_0123456789abcdef0123456789ab',
      targetRoleHint: 'teacher',
      internalNote: 'Alice referral note',
      createdByAccountId: 'accMon000001',
      createdByMonitorId: 'mp0000000001',
    });

    expect(created.id).toBe('inv000000001');
    expect(created.status).toBe('UNUSED');
    expect(created.internalNote).toBe('Alice referral note');
    const [sql, params] = mockDb.getOne.mock.calls[0];
    expect(sql).toContain('INSERT INTO dream.registration_invite_links');
    expect(sql).toContain("'UNUSED'");
    expect(params).toEqual([
      'inv000000001',
      'tok_0123456789abcdef0123456789ab',
      'teacher',
      'Alice referral note',
      'accMon000001',
      'mp0000000001',
    ]);
  });

  it('findById and findByIdForUpdate query dream.registration_invite_links with optional FOR UPDATE', async () => {
    mockDb.getOne.mockResolvedValueOnce(buildInviteRow());
    const found = await mapper.findById('inv000000001');
    expect(found?.id).toBe('inv000000001');
    expect(mockDb.getOne.mock.calls[0][0]).toContain('FROM dream.registration_invite_links');
    expect(mockDb.getOne.mock.calls[0][0]).toContain('WHERE id = $1');

    const { client, queryMock } = createMockClient();
    queryMock.mockResolvedValueOnce({ rows: [buildInviteRow()] });
    const locked = await mapper.findByIdForUpdate('inv000000001', client);
    expect(locked?.id).toBe('inv000000001');
    expect(queryMock.mock.calls[0][0]).toContain('FOR UPDATE');
  });

  it('findByToken never selects internal_note', async () => {
    const row = buildInviteRow();
    mockDb.getOne.mockResolvedValueOnce(row);

    const result = await mapper.findByToken('tok_0123456789abcdef0123456789ab');
    expect(result?.id).toBe('inv000000001');
    expect(result?.targetRoleHint).toBe('teacher');
    expect('internalNote' in (result ?? {})).toBe(false);

    const [sql, params] = mockDb.getOne.mock.calls[0];
    expect(sql).toContain('FROM dream.registration_invite_links');
    expect(sql).not.toContain('internal_note');
    expect(sql).not.toContain('SELECT *');
    expect(params).toEqual(['tok_0123456789abcdef0123456789ab']);
  });

  it('findByTokenForPublic only selects id, status, and target_role_hint', async () => {
    mockDb.getOne.mockResolvedValueOnce({
      id: 'inv000000001',
      status: 'UNUSED',
      target_role_hint: 'parent',
    });

    const pub = await mapper.findByTokenForPublic('tok_parent');
    expect(pub).toEqual({
      id: 'inv000000001',
      status: 'UNUSED',
      targetRoleHint: 'parent',
    });

    const [sql, params] = mockDb.getOne.mock.calls[0];
    expect(sql).toContain('SELECT id, status, target_role_hint');
    expect(sql).toContain('FROM dream.registration_invite_links');
    expect(sql).not.toContain('internal_note');
    expect(sql).not.toContain('registered_email');
    expect(params).toEqual(['tok_parent']);
  });

  it('tryAcquireClaim acquires a 30s atomic lease on UNUSED unlocked links', async () => {
    mockDb.getOne.mockResolvedValueOnce(
      buildInviteRow({
        claiming_token: 'claim0000001',
        claiming_expires_at: '2027-01-02T00:00:30.000Z',
      })
    );

    const claimed = await mapper.tryAcquireClaim(
      'tok_0123456789abcdef0123456789ab',
      'claim0000001'
    );
    expect(claimed?.claimingToken).toBe('claim0000001');
    expect(claimed?.claimingExpiresAt).toBeInstanceOf(Date);

    const [sql, params] = mockDb.getOne.mock.calls[0];
    expect(sql).toContain('UPDATE dream.registration_invite_links');
    expect(sql).toContain("INTERVAL '30 seconds'");
    expect(sql).toContain("status = 'UNUSED'");
    expect(sql).toContain('(claiming_expires_at IS NULL OR claiming_expires_at < NOW())');
    expect(sql).toContain('RETURNING *');
    expect(params).toEqual(['claim0000001', 'tok_0123456789abcdef0123456789ab']);
  });

  it('releaseClaim clears lease matching id and claimingToken while UNUSED', async () => {
    mockDb.executeQuery.mockResolvedValueOnce([{ id: 'inv000000001' }]);

    const released = await mapper.releaseClaim('inv000000001', 'claim0000001');
    expect(released).toBe(true);

    const [sql, params] = mockDb.executeQuery.mock.calls[0];
    expect(sql).toContain('claiming_token = NULL');
    expect(sql).toContain('claiming_expires_at = NULL');
    expect(sql).toContain('WHERE id = $1');
    expect(sql).toContain('AND claiming_token = $2');
    expect(sql).toContain("AND status = 'UNUSED'");
    expect(params).toEqual(['inv000000001', 'claim0000001']);
  });

  it('markUsed sets USED status, clears lease, and writes registered metadata', async () => {
    const { client, queryMock } = createMockClient();
    queryMock.mockResolvedValueOnce({
      rows: [
        buildInviteRow({
          status: 'USED',
          registered_account_id: 'accTeacher99',
          registered_email: 'teacher@example.com',
          registered_nickname: 'Teacher Mia',
          teacher_profile_id: 'tp0000000099',
          used_at: '2027-01-02T00:05:00.000Z',
        }),
      ],
    });

    const used = await mapper.markUsed(
      'inv000000001',
      {
        claimingToken: 'claim0000001',
        registeredAccountId: 'accTeacher99',
        registeredEmail: 'teacher@example.com',
        registeredNickname: 'Teacher Mia',
        teacherProfileId: 'tp0000000099',
      },
      client
    );

    expect(used?.status).toBe('USED');
    expect(used?.teacherProfileId).toBe('tp0000000099');
    expect(used?.usedAt).toBeInstanceOf(Date);
    const [sql, params] = queryMock.mock.calls[0];
    expect(sql).toContain("status = 'USED'");
    expect(sql).toContain('claiming_token = NULL');
    expect(sql).toContain('claiming_expires_at = NULL');
    expect(sql).toContain('AND claiming_token = $6');
    expect(params).toEqual([
      'inv000000001',
      'accTeacher99',
      'teacher@example.com',
      'Teacher Mia',
      'tp0000000099',
      'claim0000001',
    ]);
  });

  it('updateNote only allows updating UNUSED or USED links', async () => {
    mockDb.getOne.mockResolvedValueOnce(buildInviteRow({ internal_note: 'Updated note' }));

    const updated = await mapper.updateNote('inv000000001', 'Updated note');
    expect(updated?.internalNote).toBe('Updated note');
    const [sql, params] = mockDb.getOne.mock.calls[0];
    expect(sql).toContain("AND status IN ('UNUSED', 'USED')");
    expect(params).toEqual(['inv000000001', 'Updated note']);
  });

  it('revoke guards against active claim leases and only revokes UNUSED links', async () => {
    mockDb.getOne.mockResolvedValueOnce(
      buildInviteRow({
        status: 'REVOKED',
        revoked_by_account_id: 'accAdmin0001',
        revoked_at: '2027-01-02T01:00:00.000Z',
      })
    );

    const revoked = await mapper.revoke('inv000000001', 'accAdmin0001');
    expect(revoked?.status).toBe('REVOKED');
    expect(revoked?.revokedByAccountId).toBe('accAdmin0001');

    const [sql, params] = mockDb.getOne.mock.calls[0];
    expect(sql).toContain("status = 'REVOKED'");
    expect(sql).toContain("AND status = 'UNUSED'");
    expect(sql).toContain('(claiming_expires_at IS NULL OR claiming_expires_at < NOW())');
    expect(params).toEqual(['inv000000001', 'accAdmin0001']);
  });

  it('findPaged applies monitor isolation, status, role, keyword search, and clamps pageSize to 50', async () => {
    mockDb.getOne.mockResolvedValueOnce({ total: 1 });
    mockDb.executeQuery.mockResolvedValueOnce([buildInviteRow()]);

    const result = await mapper.findPaged({
      createdByAccountId: 'accMon000001',
      status: 'UNUSED',
      targetRoleHint: 'teacher',
      q: 'alice',
      page: 2,
      pageSize: 100,
    });

    expect(result.total).toBe(1);
    expect(result.page).toBe(2);
    expect(result.pageSize).toBe(50);
    expect(result.items).toHaveLength(1);

    const [countSql, countParams] = mockDb.getOne.mock.calls[0];
    expect(countSql).toContain('SELECT COUNT(*)::int AS total');
    expect(countSql).toContain('created_by_account_id = $1');
    expect(countSql).toContain('status = $2');
    expect(countSql).toContain('target_role_hint = $3');
    expect(countSql).toContain('(internal_note ILIKE $4 OR registered_email ILIKE $4)');
    expect(countParams).toEqual(['accMon000001', 'UNUSED', 'teacher', '%alice%']);

    const [listSql, listParams] = mockDb.executeQuery.mock.calls[0];
    expect(listSql).toContain('ORDER BY created_at DESC, id DESC');
    expect(listSql).toContain('LIMIT $5 OFFSET $6');
    expect(listParams).toEqual(['accMon000001', 'UNUSED', 'teacher', '%alice%', 50, 50]);
  });

  it('findPaged omits WHERE clause when status is ALL and no other filters are provided', async () => {
    mockDb.getOne.mockResolvedValueOnce({ total: 0 });
    mockDb.executeQuery.mockResolvedValueOnce([]);

    const result = await mapper.findPaged({
      status: 'ALL',
      page: 1,
      pageSize: 20,
    });

    expect(result).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
    const [countSql, countParams] = mockDb.getOne.mock.calls[0];
    expect(countSql).not.toContain('WHERE');
    expect(countParams).toEqual([]);
  });
});
