/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, DatabaseService } from '@topeetop/shared-core';
import { AuditLogMapper } from '../../src/db/AuditLogMapper.js';
import { MonitorProfileMapper } from '../../src/db/MonitorProfileMapper.js';
import {
  RegistrationInviteLinkMapper,
  RegistrationInviteLinkRecord,
} from '../../src/db/RegistrationInviteLinkMapper.js';
import { StaffStatusLogMapper } from '../../src/db/StaffStatusLogMapper.js';
import { TeacherProfileMapper } from '../../src/db/TeacherProfileMapper.js';
import type { AuthAccountPort, AuthAccountSummary } from '../../src/modules/identity/identity.types.js';
import type { AuthSignupPort } from '../../src/modules/identity/invite.types.js';
import {
  InviteRegistrationLogger,
  InviteRegistrationOrchestrator,
} from '../../src/modules/identity/InviteRegistrationOrchestrator.js';
import type { StaffRoleInvalidationPort } from '../../src/modules/teacher/teacher.types.js';
import type { MonitorProfileRecord, TeacherProfileRecord } from '../../src/types/teacherProfile.types.js';

function buildInvite(overrides: Partial<RegistrationInviteLinkRecord> = {}): RegistrationInviteLinkRecord {
  const now = new Date('2026-12-01T08:00:00Z');
  return {
    id: 'inv000000001',
    inviteToken: 'tok_valid_1234567890123456789012',
    targetRoleHint: 'teacher',
    internalNote: 'Teacher invite',
    createdByAccountId: 'accMon000001',
    createdByMonitorId: 'mp0000000001',
    status: 'UNUSED',
    claimingToken: 'claim_token_001',
    claimingExpiresAt: new Date(Date.now() + 30_000),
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

function buildMonitor(overrides: Partial<MonitorProfileRecord> = {}): MonitorProfileRecord {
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

function buildTeacher(overrides: Partial<TeacherProfileRecord> = {}): TeacherProfileRecord {
  const now = new Date('2026-12-01T08:05:00Z');
  return {
    id: 'tpNew0000001',
    accountId: 'accNew000001',
    status: 'INACTIVE',
    displayName: 'Alice Teacher',
    monitorProfileId: 'mp0000000001',
    nationalityTimezone: 'UTC',
    currentPriceTierId: null,
    introZh: '',
    introEn: '',
    photoKey: null,
    avatarCropKey: null,
    avatarCropSourceKey: null,
    galleryPhotos: [],
    videoKey: null,
    classinQrKey: null,
    resignationDate: null,
    resignationSetBy: null,
    resignationSetAt: null,
    resignedAt: null,
    reactivatedAt: null,
    reactivateCount: 0,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function buildAccount(overrides: Partial<AuthAccountSummary> = {}): AuthAccountSummary {
  return {
    id: 'accMon000001',
    email: 'mon@example.com',
    nickname: 'Monitor',
    emailConfirmedAt: new Date(),
    bannedUntil: null,
    lockedUntil: null,
    deletedAt: null,
    accountStatus: 'ACTIVE',
    ...overrides,
  };
}

const VALID_BODY = {
  nickname: 'Alice Teacher',
  email: 'Alice.Teacher@Example.com',
  password: 'Password123!',
  verificationCode: '123456',
  agreements: [
    { key: 'user_agreement' as const, version: 1 },
    { key: 'privacy_policy' as const, version: 1 },
  ],
};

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

describe('InviteRegistrationOrchestrator', () => {
  const mockClient = {} as PoolClient;
  let mockDb: jest.Mocked<DatabaseService>;
  let inviteLinkMapper: jest.Mocked<RegistrationInviteLinkMapper>;
  let monitorProfileMapper: jest.Mocked<MonitorProfileMapper>;
  let teacherProfileMapper: jest.Mocked<TeacherProfileMapper>;
  let staffStatusLogMapper: jest.Mocked<StaffStatusLogMapper>;
  let auditLogMapper: jest.Mocked<AuditLogMapper>;
  let authAccountPort: jest.Mocked<AuthAccountPort>;
  let authSignupPort: jest.Mocked<AuthSignupPort>;
  let staffRoleInvalidationPort: jest.Mocked<StaffRoleInvalidationPort>;
  let logger: jest.Mocked<InviteRegistrationLogger>;

  beforeEach(() => {
    mockDb = {
      executeTx: jest.fn(async <T>(fn: (client: PoolClient) => Promise<T>) => fn(mockClient)),
    } as unknown as jest.Mocked<DatabaseService>;

    inviteLinkMapper = {
      tryAcquireClaim: jest.fn(),
      findByToken: jest.fn(),
      findByIdForUpdate: jest.fn().mockResolvedValue(null),
      releaseClaim: jest.fn().mockResolvedValue(true),
      markUsed: jest.fn(),
    } as unknown as jest.Mocked<RegistrationInviteLinkMapper>;

    monitorProfileMapper = {
      findById: jest.fn(),
      findPlatformDirect: jest.fn(),
    } as unknown as jest.Mocked<MonitorProfileMapper>;

    teacherProfileMapper = {
      create: jest.fn(),
    } as unknown as jest.Mocked<TeacherProfileMapper>;

    staffStatusLogMapper = {
      append: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<StaffStatusLogMapper>;

    auditLogMapper = {
      append: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<AuditLogMapper>;

    authAccountPort = {
      findByEmail: jest.fn().mockResolvedValue(null),
      findByIds: jest.fn().mockResolvedValue(new Map([['accMon000001', buildAccount()]])),
      deactivateAccountAndRevokeSessions: jest.fn(),
    } as unknown as jest.Mocked<AuthAccountPort>;

    authSignupPort = {
      signup: jest.fn().mockResolvedValue({
        accountId: 'accNew000001',
        email: 'alice.teacher@example.com',
        nickname: 'Alice Teacher',
      }),
    };

    staffRoleInvalidationPort = {
      invalidateAccounts: jest.fn().mockResolvedValue(undefined),
    };

    logger = {
      error: jest.fn(),
      warn: jest.fn(),
    };
  });

  function buildOrchestrator(): InviteRegistrationOrchestrator {
    return new InviteRegistrationOrchestrator({
      db: mockDb,
      inviteLinkMapper,
      monitorProfileMapper,
      teacherProfileMapper,
      staffStatusLogMapper,
      auditLogMapper,
      authAccountPort,
      authSignupPort,
      staffRoleInvalidationPort,
      logger,
    });
  }

  it('completes 3-phase teacher invite registration and creates INACTIVE teacher profile', async () => {
    const claimed = buildInvite({ targetRoleHint: 'teacher' });
    inviteLinkMapper.tryAcquireClaim.mockResolvedValueOnce(claimed);
    monitorProfileMapper.findById.mockResolvedValueOnce(buildMonitor());
    teacherProfileMapper.create.mockResolvedValueOnce(buildTeacher());
    inviteLinkMapper.markUsed.mockResolvedValueOnce({ ...claimed, status: 'USED', teacherProfileId: 'tpNew0000001' });

    const res = await buildOrchestrator().registerWithInvite(
      claimed.inviteToken,
      VALID_BODY,
      'trace-reg-1'
    );

    expect(res).toEqual({
      accountId: 'accNew000001',
      email: 'alice.teacher@example.com',
      nickname: 'Alice Teacher',
      targetRoleHint: 'teacher',
      defaultLocale: 'en-US',
      teacherProfileId: 'tpNew0000001',
    });
    expect(teacherProfileMapper.create).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'accNew000001',
        status: 'INACTIVE',
        displayName: 'Alice Teacher',
        monitorProfileId: 'mp0000000001',
        currentPriceTierId: null,
        introZh: '',
        introEn: '',
      }),
      mockClient
    );
    expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'TEACHER',
        entityId: 'tpNew0000001',
        fromStatus: null,
        toStatus: 'INACTIVE',
        triggerSource: 'INVITE_TEACHER_SIGNUP',
      }),
      mockClient
    );
    expect(staffRoleInvalidationPort.invalidateAccounts).toHaveBeenCalledWith(['accNew000001']);
  });

  it('falls back to platform-direct monitor when creator monitor is frozen or inactive', async () => {
    const claimed = buildInvite({ targetRoleHint: 'teacher', createdByMonitorId: 'mpFrozen0001' });
    inviteLinkMapper.tryAcquireClaim.mockResolvedValueOnce(claimed);
    monitorProfileMapper.findById.mockResolvedValueOnce(
      buildMonitor({ id: 'mpFrozen0001', status: 'HANDOVER_FROZEN' })
    );
    monitorProfileMapper.findPlatformDirect.mockResolvedValueOnce(
      buildMonitor({ id: 'mpPlatform01', isPlatformDirect: true, status: 'ACTIVE' })
    );
    teacherProfileMapper.create.mockResolvedValueOnce(
      buildTeacher({ monitorProfileId: 'mpPlatform01' })
    );
    inviteLinkMapper.markUsed.mockResolvedValueOnce({
      ...claimed,
      status: 'USED',
      teacherProfileId: 'tpNew0000001',
    });

    await buildOrchestrator().registerWithInvite(claimed.inviteToken, VALID_BODY);

    expect(teacherProfileMapper.create).toHaveBeenCalledWith(
      expect.objectContaining({ monitorProfileId: 'mpPlatform01' }),
      mockClient
    );
    expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ fallbackToPlatformDirect: true }),
      }),
      mockClient
    );
  });

  it('maps claim lease miss accurately to 404/409 error codes', async () => {
    inviteLinkMapper.tryAcquireClaim.mockResolvedValue(null);

    inviteLinkMapper.findByToken.mockResolvedValueOnce(null);
    await expectApiError(
      buildOrchestrator().registerWithInvite('tok_missing', VALID_BODY),
      404,
      'INVITE_LINK_NOT_FOUND'
    );

    inviteLinkMapper.findByToken.mockResolvedValueOnce({ ...buildInvite(), status: 'USED' });
    await expectApiError(
      buildOrchestrator().registerWithInvite('tok_used', VALID_BODY),
      409,
      'INVITE_LINK_ALREADY_USED'
    );

    inviteLinkMapper.findByToken.mockResolvedValueOnce({ ...buildInvite(), status: 'REVOKED' });
    await expectApiError(
      buildOrchestrator().registerWithInvite('tok_revoked', VALID_BODY),
      409,
      'INVITE_LINK_REVOKED'
    );

    inviteLinkMapper.findByToken.mockResolvedValueOnce({ ...buildInvite(), status: 'UNUSED' });
    await expectApiError(
      buildOrchestrator().registerWithInvite('tok_busy', VALID_BODY),
      409,
      'INVITE_LINK_IN_PROGRESS'
    );
  });

  it('releases claim lease immediately when phase 2 signup fails', async () => {
    const claimed = buildInvite();
    inviteLinkMapper.tryAcquireClaim.mockResolvedValueOnce(claimed);
    authSignupPort.signup.mockRejectedValueOnce(
      new ApiError('Invalid verification code', 400, 'INVALID_VERIFICATION_CODE')
    );

    await expectApiError(
      buildOrchestrator().registerWithInvite(claimed.inviteToken, VALID_BODY),
      400,
      'INVALID_VERIFICATION_CODE'
    );

    expect(inviteLinkMapper.releaseClaim).toHaveBeenCalledWith(claimed.id, expect.any(String));
    expect(teacherProfileMapper.create).not.toHaveBeenCalled();
  });

  it('retries phase 3 once on transient failure, then logs sanitized error and throws 500', async () => {
    const claimed = buildInvite({ targetRoleHint: 'parent' });
    inviteLinkMapper.tryAcquireClaim.mockResolvedValueOnce(claimed);
    inviteLinkMapper.markUsed.mockRejectedValue(new Error('db deadlock'));

    await expectApiError(
      buildOrchestrator().registerWithInvite(claimed.inviteToken, VALID_BODY, 'trace-fail'),
      500,
      'INVITE_REGISTRATION_FINALIZE_FAILED'
    );

    expect(mockDb.executeTx).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledTimes(1);
    const logged = logger.error.mock.calls[0][0];
    expect(logged.event).toBe('INVITE_REGISTER_POST_SIGNUP_COMMIT_FAILED');
    const serialized = JSON.stringify(logged);
    expect(serialized).not.toContain(VALID_BODY.password);
    expect(serialized).not.toContain(VALID_BODY.verificationCode);
    expect(serialized).not.toContain(claimed.inviteToken);
  });
});
