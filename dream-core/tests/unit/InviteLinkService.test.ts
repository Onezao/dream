/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, DatabaseService } from '@topeetop/shared-core';
import { AdminAccountMapper } from '../../src/db/AdminAccountMapper.js';
import { AuditLogMapper } from '../../src/db/AuditLogMapper.js';
import { MonitorProfileMapper } from '../../src/db/MonitorProfileMapper.js';
import {
  RegistrationInviteLinkMapper,
  RegistrationInviteLinkRecord,
} from '../../src/db/RegistrationInviteLinkMapper.js';
import type { AuthAccountPort, AuthAccountSummary } from '../../src/modules/identity/identity.types.js';
import { InviteLinkService } from '../../src/modules/identity/InviteLinkService.js';
import type { MonitorProfileRecord } from '../../src/types/teacherProfile.types.js';

function buildInviteRecord(
  overrides: Partial<RegistrationInviteLinkRecord> = {}
): RegistrationInviteLinkRecord {
  const now = new Date('2026-12-01T08:00:00Z');
  return {
    id: 'inv000000001',
    inviteToken: 'token_abcdefghijklmnopqrstuvwxyz123456',
    targetRoleHint: 'teacher',
    internalNote: 'Teacher candidate A',
    createdByAccountId: 'accMon000001',
    createdByMonitorId: 'mp0000000001',
    status: 'UNUSED',
    claimingToken: null,
    claimingExpiresAt: null,
    registeredAccountId: null,
    registeredEmail: null,
    registeredNickname: null,
    teacherProfileId: null,
    usedAt: null,
    revokedByAccountId: null,
    revokedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function buildMonitorRecord(overrides: Partial<MonitorProfileRecord> = {}): MonitorProfileRecord {
  const now = new Date('2026-12-01T00:00:00Z');
  return {
    id: 'mp0000000001',
    accountId: 'accMon000001',
    status: 'ACTIVE',
    displayName: 'Monitor Alice',
    phone: null,
    wechatQrKey: null,
    appointedBy: 'accAdm000001',
    appointedAt: now,
    handoverFrozenAt: null,
    handoverExpiresAt: null,
    resignedAt: null,
    resignedBy: null,
    isPlatformDirect: false,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function buildAccount(overrides: Partial<AuthAccountSummary> = {}): AuthAccountSummary {
  return {
    id: 'accReg000001',
    email: 'updated@example.com',
    nickname: 'New Teacher',
    emailConfirmedAt: new Date('2026-12-01T09:00:00Z'),
    bannedUntil: null,
    lockedUntil: null,
    deletedAt: null,
    accountStatus: 'ACTIVE',
    ...overrides,
  };
}

async function expectApiError(
  promise: Promise<unknown>,
  statusCode: number,
  errorCode: string
): Promise<void> {
  try {
    await promise;
  } catch (err: unknown) {
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).statusCode).toBe(statusCode);
    expect((err as ApiError).errorCode).toBe(errorCode);
    return;
  }
  throw new Error(`Expected ApiError(${statusCode}, ${errorCode}) but promise resolved`);
}

describe('InviteLinkService', () => {
  const mockClient = {} as PoolClient;
  let mockDb: jest.Mocked<DatabaseService>;
  let inviteLinkMapper: jest.Mocked<RegistrationInviteLinkMapper>;
  let monitorProfileMapper: jest.Mocked<MonitorProfileMapper>;
  let adminAccountMapper: jest.Mocked<AdminAccountMapper>;
  let auditLogMapper: jest.Mocked<AuditLogMapper>;
  let authAccountPort: jest.Mocked<AuthAccountPort>;
  const fixedNow = Date.UTC(2026, 11, 1, 10, 0, 0);

  beforeEach(() => {
    mockDb = {
      executeTx: jest.fn(async <T>(fn: (client: PoolClient) => Promise<T>) => fn(mockClient)),
    } as unknown as jest.Mocked<DatabaseService>;

    inviteLinkMapper = {
      create: jest.fn(),
      findById: jest.fn(),
      findByIdForUpdate: jest.fn(),
      findByToken: jest.fn(),
      findByTokenForPublic: jest.fn(),
      tryAcquireClaim: jest.fn(),
      releaseClaim: jest.fn(),
      markUsed: jest.fn(),
      updateNote: jest.fn(),
      revoke: jest.fn(),
      findPaged: jest.fn(),
    } as unknown as jest.Mocked<RegistrationInviteLinkMapper>;

    monitorProfileMapper = {
      findById: jest.fn(),
      findByAccountId: jest.fn(),
    } as unknown as jest.Mocked<MonitorProfileMapper>;

    adminAccountMapper = {
      findByAccountId: jest.fn(),
    } as unknown as jest.Mocked<AdminAccountMapper>;

    auditLogMapper = {
      append: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<AuditLogMapper>;

    authAccountPort = {
      findByEmail: jest.fn(),
      findByIds: jest.fn().mockResolvedValue(new Map()),
      deactivateAccountAndRevokeSessions: jest.fn(),
    } as unknown as jest.Mocked<AuthAccountPort>;
  });

  function buildService(): InviteLinkService {
    return new InviteLinkService({
      db: mockDb,
      inviteLinkMapper,
      monitorProfileMapper,
      adminAccountMapper,
      auditLogMapper,
      authAccountPort,
      now: () => fixedNow,
    });
  }

  describe('inspectInviteTokenPublic', () => {
    it('returns sanitized public payload without internal_note', async () => {
      inviteLinkMapper.findByTokenForPublic.mockResolvedValueOnce({
        id: 'inv000000001',
        status: 'UNUSED',
        targetRoleHint: 'teacher',
      });

      const result = await buildService().inspectInviteTokenPublic('tok123');
      expect(result).toEqual({
        valid: true,
        status: 'UNUSED',
        targetRoleHint: 'teacher',
        defaultLocale: 'en-US',
      });
      expect(Object.keys(result)).not.toContain('internalNote');
      expect(inviteLinkMapper.findByToken).not.toHaveBeenCalled();
    });

    it('throws 404 INVITE_LINK_NOT_FOUND when token does not exist', async () => {
      inviteLinkMapper.findByTokenForPublic.mockResolvedValueOnce(null);
      await expectApiError(
        buildService().inspectInviteTokenPublic('missing'),
        404,
        'INVITE_LINK_NOT_FOUND'
      );
    });
  });

  describe('createInviteLink', () => {
    it('generates a 32-char base64url token for active monitor and logs audit', async () => {
      monitorProfileMapper.findById.mockResolvedValueOnce(buildMonitorRecord());
      inviteLinkMapper.create.mockImplementationOnce(async (input) =>
        buildInviteRecord({
          inviteToken: input.inviteToken,
          targetRoleHint: input.targetRoleHint,
          internalNote: input.internalNote,
          createdByAccountId: input.createdByAccountId,
          createdByMonitorId: input.createdByMonitorId ?? null,
        })
      );

      const res = await buildService().createInviteLink(
        { accountId: 'accMon000001', role: 'monitor', monitorProfileId: 'mp0000000001' },
        { targetRoleHint: 'teacher', internalNote: 'Emma trial invite' },
        'trace-inv-1'
      );

      expect(res.inviteToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
      expect(res.inviteUrl).toBe(`/register?inv=${res.inviteToken}`);
      expect(res.status).toBe('UNUSED');
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'INVITE_LINK_CREATED',
          module: 'M0A',
          traceId: 'trace-inv-1',
        }),
        mockClient
      );
    });

    it('blocks HANDOVER_FROZEN monitor with 403 MONITOR_HANDOVER_FROZEN', async () => {
      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ status: 'HANDOVER_FROZEN' })
      );

      await expectApiError(
        buildService().createInviteLink(
          { accountId: 'accMon000001', role: 'monitor', monitorProfileId: 'mp0000000001' },
          { targetRoleHint: 'parent', internalNote: 'Parent invite' }
        ),
        403,
        'MONITOR_HANDOVER_FROZEN'
      );
      expect(inviteLinkMapper.create).not.toHaveBeenCalled();
    });
  });

  describe('listInviteLinks', () => {
    it('scopes monitor query to own createdByAccountId and prefers live email over snapshot', async () => {
      inviteLinkMapper.findPaged.mockResolvedValueOnce({
        items: [
          buildInviteRecord({
            id: 'invUsed00001',
            status: 'USED',
            registeredAccountId: 'accReg000001',
            registeredEmail: 'snapshot@example.com',
            registeredNickname: 'Teacher One',
          }),
        ],
        total: 1,
        page: 1,
        pageSize: 20,
      });
      monitorProfileMapper.findById.mockResolvedValueOnce(buildMonitorRecord());
      authAccountPort.findByIds.mockResolvedValueOnce(
        new Map([['accReg000001', buildAccount({ email: 'latest@example.com' })]])
      );

      const res = await buildService().listInviteLinks(
        { accountId: 'accMon000001', role: 'monitor', monitorProfileId: 'mp0000000001' },
        { page: 1, pageSize: 20 }
      );

      expect(inviteLinkMapper.findPaged).toHaveBeenCalledWith(
        expect.objectContaining({
          createdByAccountId: 'accMon000001',
          page: 1,
          pageSize: 20,
        })
      );
      expect(res.items[0].registeredEmail).toBe('latest@example.com');
      expect(res.items[0].createdByName).toBe('Monitor Alice');
    });

    it('allows admin to view all links and falls back to snapshot email if auth lookup fails', async () => {
      inviteLinkMapper.findPaged.mockResolvedValueOnce({
        items: [
          buildInviteRecord({
            id: 'invAdmin0001',
            createdByAccountId: 'accAdm000001',
            createdByMonitorId: null,
            status: 'USED',
            registeredAccountId: 'accReg000002',
            registeredEmail: 'fallback@example.com',
          }),
        ],
        total: 1,
        page: 1,
        pageSize: 20,
      });
      adminAccountMapper.findByAccountId.mockResolvedValueOnce({
        id: 'adm000000001',
        accountId: 'accAdm000001',
        displayName: 'Chief Admin',
        status: 'ACTIVE',
        isPermanentPrimary: true,
        grantedBy: null,
        grantedAt: new Date(),
        revokedBy: null,
        revokedAt: null,
        note: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      });
      authAccountPort.findByIds.mockRejectedValueOnce(new Error('auth timeout'));

      const res = await buildService().listInviteLinks(
        { accountId: 'accAdm000001', role: 'admin' },
        {}
      );

      expect(inviteLinkMapper.findPaged).toHaveBeenCalledWith(
        expect.not.objectContaining({ createdByAccountId: expect.anything() })
      );
      expect(res.items[0].registeredEmail).toBe('fallback@example.com');
      expect(res.items[0].createdByName).toBe('Chief Admin');
    });
  });

  describe('updateInternalNote', () => {
    it('rejects editing REVOKED invite link with 409 INVITE_LINK_REVOKED', async () => {
      inviteLinkMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildInviteRecord({ status: 'REVOKED' })
      );

      await expectApiError(
        buildService().updateInternalNote(
          { accountId: 'accAdm000001', role: 'admin' },
          'inv000000001',
          { internalNote: 'Updated note' }
        ),
        409,
        'INVITE_LINK_REVOKED'
      );
      expect(inviteLinkMapper.updateNote).not.toHaveBeenCalled();
    });
  });

  describe('revokeInviteLink', () => {
    it('rejects USED, REVOKED, and leased invite links with precise 409 error codes', async () => {
      inviteLinkMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildInviteRecord({ status: 'USED' })
      );
      await expectApiError(
        buildService().revokeInviteLink({ accountId: 'accAdm000001', role: 'admin' }, 'inv000000001'),
        409,
        'INVITE_LINK_ALREADY_USED'
      );

      inviteLinkMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildInviteRecord({ status: 'REVOKED' })
      );
      await expectApiError(
        buildService().revokeInviteLink({ accountId: 'accAdm000001', role: 'admin' }, 'inv000000001'),
        409,
        'INVITE_LINK_REVOKED'
      );

      inviteLinkMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildInviteRecord({
          status: 'UNUSED',
          claimingToken: 'claim123',
          claimingExpiresAt: new Date(fixedNow + 15_000),
        })
      );
      await expectApiError(
        buildService().revokeInviteLink({ accountId: 'accAdm000001', role: 'admin' }, 'inv000000001'),
        409,
        'INVITE_LINK_IN_PROGRESS'
      );
    });

    it('revokes an UNUSED non-leased invite link and writes audit log', async () => {
      const revoked = buildInviteRecord({
        status: 'REVOKED',
        revokedByAccountId: 'accAdm000001',
        revokedAt: new Date(fixedNow),
      });
      inviteLinkMapper.findByIdForUpdate.mockResolvedValueOnce(buildInviteRecord());
      inviteLinkMapper.revoke.mockResolvedValueOnce(revoked);

      const res = await buildService().revokeInviteLink(
        { accountId: 'accAdm000001', role: 'admin' },
        'inv000000001',
        'trace-rev'
      );

      expect(res.status).toBe('REVOKED');
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'INVITE_LINK_REVOKED',
          module: 'M0A',
          traceId: 'trace-rev',
        }),
        mockClient
      );
    });
  });
});
