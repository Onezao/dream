/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  AuthAccountPort,
  AuthSignupPort,
  IdentityContextService,
  InviteLinkService,
  InviteRegistrationOrchestrator,
  RoleResolutionSnapshot,
  TeacherService,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import {
  resetActiveAccountLookup,
  resetIdentityContextService,
  setActiveAccountLookup,
} from '../src/middlewares/auth.middleware.js';
import { createAuthBodyPolicyHook } from '../src/plugins/authBodyPolicy.js';
import type { InviteRateLimitCache } from '../src/controllers/invite.controller.js';

jest.mock('@topeetop/shared-core', () => {
  const actual = jest.requireActual('@topeetop/shared-core');
  return {
    ...actual,
    JwtAuthHook: async (request: { headers: Record<string, string | undefined>; user?: unknown }) => {
      const auth = request.headers.authorization;
      if (!auth || !auth.startsWith('Bearer ')) {
        throw new actual.ApiError('Missing auth header', 401, 'UNAUTHORIZED');
      }
      const id = auth.slice(7).trim();
      request.user = { id, email: `${id}@dream.test` };
    },
    initializeDatabase: jest.fn(),
    closePool: jest.fn(),
  };
});

function buildIdentity(
  accountId: string,
  roles: Array<'admin' | 'monitor' | 'teacher' | 'parent'>,
  monitorStatus: 'ACTIVE' | 'HANDOVER_FROZEN' = 'ACTIVE'
): RoleResolutionSnapshot {
  const isAdmin = roles.includes('admin');
  const isMonitor = roles.includes('monitor');
  const isTeacher = roles.includes('teacher');
  return {
    accountId,
    effectiveRoles: roles,
    primaryRole: roles[0],
    adminAccount: isAdmin
      ? {
          id: 'adm000000001',
          displayName: 'Platform Admin',
          isPermanentPrimary: true,
        }
      : null,
    monitorProfile: isMonitor
      ? {
          id: accountId === 'accFrozenMon' ? 'monFrozen001' : 'monProf00001',
          displayName: 'Monitor One',
          status: monitorStatus,
        }
      : null,
    teacherProfile: isTeacher
      ? {
          id: 'tchProf00001',
          displayName: 'Teacher One',
          status: 'ACTIVE',
        }
      : null,
  };
}

function authHeaders(accountId: string) {
  return { authorization: `Bearer ${accountId}` };
}

function createMemoryRateLimitCache(): InviteRateLimitCache {
  const counts = new Map<string, number>();
  return {
    async incr(key: string): Promise<number> {
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return next;
    },
  };
}

describe('Invite Links Routes & send-code Hardening', () => {
  const originalEnv = { ...process.env };
  let app: FastifyInstance;
  let mockInviteLinkService: jest.Mocked<InviteLinkService>;
  let mockOrchestrator: jest.Mocked<InviteRegistrationOrchestrator>;
  let mockTeacherService: jest.Mocked<TeacherService>;
  let mockAuthAccountPort: jest.Mocked<AuthAccountPort>;
  let mockAuthSignupPort: jest.Mocked<AuthSignupPort>;
  let rateLimitCache: InviteRateLimitCache;

  const identities: Record<string, RoleResolutionSnapshot> = {
    accAdmin0001: buildIdentity('accAdmin0001', ['admin']),
    accMonitor01: buildIdentity('accMonitor01', ['monitor'], 'ACTIVE'),
    accFrozenMon: buildIdentity('accFrozenMon', ['monitor'], 'HANDOVER_FROZEN'),
    accTeacher01: buildIdentity('accTeacher01', ['teacher']),
    accParent001: buildIdentity('accParent001', ['parent']),
  };

  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    process.env.DB_URL = 'postgres://user:pass@localhost:5432/dream_test';
    process.env.MOUNT_AUTH_PLUGIN = 'false';
    resetConfigCache();

    resetIdentityContextService();
    resetActiveAccountLookup();
    setActiveAccountLookup(async (accountId: string) => ({
      id: accountId,
      email: `${accountId}@dream.test`,
      nickname: accountId,
      emailConfirmedAt: new Date(),
      bannedUntil: null,
      lockedUntil: null,
      deletedAt: null,
      accountStatus: 'ACTIVE',
    }));

    rateLimitCache = createMemoryRateLimitCache();

    mockAuthAccountPort = {
      findByEmail: jest.fn().mockResolvedValue(null),
      findById: jest.fn().mockImplementation(async (id: string) => ({
        id,
        email: `${id}@dream.test`,
        nickname: id,
        emailConfirmedAt: new Date(),
        bannedUntil: null,
        lockedUntil: null,
        deletedAt: null,
        accountStatus: 'ACTIVE',
      })),
      findByIds: jest.fn().mockResolvedValue(new Map()),
      deactivateAccountAndRevokeSessions: jest.fn(),
    } as unknown as jest.Mocked<AuthAccountPort>;

    mockAuthSignupPort = {
      signup: jest.fn(),
    };

    mockInviteLinkService = {
      inspectInviteTokenPublic: jest.fn(),
      createInviteLink: jest.fn(),
      listInviteLinks: jest.fn(),
      updateInternalNote: jest.fn(),
      revokeInviteLink: jest.fn(),
    } as unknown as jest.Mocked<InviteLinkService>;

    mockOrchestrator = {
      registerWithInvite: jest.fn(),
    } as unknown as jest.Mocked<InviteRegistrationOrchestrator>;

    mockTeacherService = {
      activateInactiveTeacher: jest.fn(),
      deleteInactiveTeacher: jest.fn(),
    } as unknown as jest.Mocked<TeacherService>;

    const mockIdentityService = {
      resolveRolesFromCache: jest.fn(async (accountId: string) => identities[accountId] ?? buildIdentity(accountId, ['parent'])),
      resolveContext: jest.fn(),
      updatePreferences: jest.fn(),
      invalidateRoleDirectoryCache: jest.fn(),
      verifyPermanentMasterAdminFromDb: jest.fn(),
    } as unknown as IdentityContextService;

    app = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      identityService: mockIdentityService,
      accountLookupPort: mockAuthAccountPort,
      inviteLinkService: mockInviteLinkService,
      inviteRegistrationOrchestrator: mockOrchestrator,
      authSignupPort: mockAuthSignupPort,
      inviteRateLimitCache: rateLimitCache,
      teacherService: mockTeacherService,
    });
  });

  afterEach(async () => {
    resetActiveAccountLookup();
    resetIdentityContextService();
    if (app) {
      await app.close();
    }
    process.env = { ...originalEnv };
    resetConfigCache();
  });

  describe('GET /api/dream/v1/public/invites/:token', () => {
    it('returns sanitized public invite status and NEVER exposes internalNote', async () => {
      mockInviteLinkService.inspectInviteTokenPublic.mockResolvedValueOnce({
        valid: true,
        status: 'UNUSED',
        targetRoleHint: 'teacher',
        defaultLocale: 'en-US',
        // Simulate accidental extra property on service return
        internalNote: 'SECRET_NOTE_DO_NOT_LEAK',
      } as never);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/public/invites/tok_abc123',
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body).toEqual({
        valid: true,
        status: 'UNUSED',
        targetRoleHint: 'teacher',
        defaultLocale: 'en-US',
      });
      expect(body.internalNote).toBeUndefined();
      expect(body.internal_note).toBeUndefined();
    });

    it('enforces 60 req/min/IP rate limit', async () => {
      mockInviteLinkService.inspectInviteTokenPublic.mockResolvedValue({
        valid: true,
        status: 'UNUSED',
        targetRoleHint: 'parent',
        defaultLocale: 'zh-CN',
      });

      for (let i = 0; i < 60; i++) {
        const res = await app.inject({
          method: 'GET',
          url: '/api/dream/v1/public/invites/tok_rl',
        });
        expect(res.statusCode).toBe(200);
      }

      const blocked = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/public/invites/tok_rl',
      });
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json().code).toBe('RATE_LIMIT_EXCEEDED');
    });
  });

  describe('POST /api/dream/v1/public/invites/:token/register', () => {
    it('allows exactly 1 success and rejects the concurrent 2nd request with 409', async () => {
      let claimed = false;
      mockOrchestrator.registerWithInvite.mockImplementation(async () => {
        if (claimed) {
          throw new ApiError('Invite link already used', 409, 'INVITE_LINK_ALREADY_USED');
        }
        claimed = true;
        return {
          accountId: 'accNew000001',
          email: 'new.teacher@example.com',
          nickname: 'NewTeacher',
          targetRoleHint: 'teacher',
          defaultLocale: 'en-US',
          teacherProfileId: 'tchNew000001',
        };
      });

      const payload = {
        nickname: 'NewTeacher',
        email: 'New.Teacher@Example.com',
        password: 'Password123',
        verificationCode: '123456',
        agreements: [
          { key: 'user_agreement', version: 1 },
          { key: 'privacy_policy', version: 1 },
        ],
      };

      const [res1, res2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/dream/v1/public/invites/tok_race/register',
          payload,
        }),
        app.inject({
          method: 'POST',
          url: '/api/dream/v1/public/invites/tok_race/register',
          payload,
        }),
      ]);

      const statuses = [res1.statusCode, res2.statusCode].sort();
      expect(statuses).toEqual([201, 409]);
      const failed = res1.statusCode === 409 ? res1 : res2;
      expect(failed.json().code).toBe('INVITE_LINK_ALREADY_USED');
    });
  });

  describe('Staff Invite Management RBAC & Monitor Isolation', () => {
    it('rejects parent and teacher from GET/POST /staff/invites with 403', async () => {
      const parentList = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/staff/invites',
        headers: authHeaders('accParent001'),
      });
      expect(parentList.statusCode).toBe(403);

      const teacherCreate = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/staff/invites',
        headers: authHeaders('accTeacher01'),
        payload: { targetRoleHint: 'parent', internalNote: 'Blocked' },
      });
      expect(teacherCreate.statusCode).toBe(403);
    });

    it('passes correct monitor/admin actor to InviteLinkService and propagates frozen monitor 403', async () => {
      mockInviteLinkService.createInviteLink.mockResolvedValueOnce({
        id: 'inv000000001',
        inviteToken: 'tok_created_1',
        inviteUrl: '/register?inv=tok_created_1',
        targetRoleHint: 'teacher',
        internalNote: 'Teacher Lisa',
        status: 'UNUSED',
        createdAt: new Date('2027-01-02T00:00:00Z'),
      });

      const okRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/staff/invites',
        headers: authHeaders('accMonitor01'),
        payload: { targetRoleHint: 'teacher', internalNote: 'Teacher Lisa' },
      });
      expect(okRes.statusCode).toBe(201);
      expect(mockInviteLinkService.createInviteLink).toHaveBeenCalledWith(
        { accountId: 'accMonitor01', role: 'monitor', monitorProfileId: 'monProf00001' },
        { targetRoleHint: 'teacher', internalNote: 'Teacher Lisa' },
        expect.any(String)
      );

      mockInviteLinkService.createInviteLink.mockRejectedValueOnce(
        new ApiError('Handover-frozen monitor cannot manage invite links', 403, 'MONITOR_HANDOVER_FROZEN')
      );
      const frozenRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/staff/invites',
        headers: authHeaders('accFrozenMon'),
        payload: { targetRoleHint: 'parent', internalNote: 'Frozen' },
      });
      expect(frozenRes.statusCode).toBe(403);
      expect(frozenRes.json().code).toBe('MONITOR_HANDOVER_FROZEN');
    });

    it('handles PATCH /staff/invites/:id/note and POST /staff/invites/:id/revoke', async () => {
      mockInviteLinkService.updateInternalNote.mockResolvedValueOnce({
        id: 'inv000000001',
        internalNote: 'Updated Note',
      } as never);
      const patchRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/staff/invites/inv000000001/note',
        headers: authHeaders('accAdmin0001'),
        payload: { internalNote: 'Updated Note' },
      });
      expect(patchRes.statusCode).toBe(200);

      mockInviteLinkService.revokeInviteLink.mockResolvedValueOnce({
        id: 'inv000000001',
        status: 'REVOKED',
      } as never);
      const revokeRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/staff/invites/inv000000001/revoke',
        headers: authHeaders('accAdmin0001'),
      });
      expect(revokeRes.statusCode).toBe(200);
      expect(revokeRes.json().data.status).toBe('REVOKED');
    });
  });

  describe('authBodyPolicyHook /send-code signup hardening', () => {
    function buildCache() {
      const store = new Map<string, string>();
      return {
        store,
        get: jest.fn(async (key: string) => store.get(key) ?? null),
        set: jest.fn(async (key: string, value: string, _ttl?: number) => {
          store.set(key, value);
        }),
      };
    }

    function makeReq(body: Record<string, unknown>): FastifyRequest {
      return {
        method: 'POST',
        url: '/api/auth/v1/send-code',
        body,
      } as unknown as FastifyRequest;
    }

    const dummyReply = {} as FastifyReply;

    it('blocks missing captcha (400 CAPTCHA_REQUIRED)', async () => {
      const hook = createAuthBodyPolicyHook({
        captchaProvider: { verify: jest.fn().mockReturnValue(true) },
        cache: buildCache(),
        systemConfigService: { getConfigs: jest.fn().mockResolvedValue({ 'global.allow_register': 'true' }) },
        authAccountPort: { findByEmail: jest.fn().mockResolvedValue(null) },
      });

      await expect(
        hook(makeReq({ scenario: 'signup', receiver: 'fresh@example.com' }), dummyReply)
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'CAPTCHA_REQUIRED' });
    });

    it('blocks invalid captcha (400 INVALID_CAPTCHA) and replayed captchaId within 65s', async () => {
      const cache = buildCache();
      const verify = jest.fn().mockReturnValue(false);
      const hook = createAuthBodyPolicyHook({
        captchaProvider: { verify },
        cache,
        systemConfigService: { getConfigs: jest.fn().mockResolvedValue({ 'global.allow_register': 'true' }) },
        authAccountPort: { findByEmail: jest.fn().mockResolvedValue(null) },
      });

      await expect(
        hook(
          makeReq({
            scenario: 'signup',
            receiver: 'fresh@example.com',
            captchaId: 'cap-1',
            captchaText: 'BAD',
          }),
          dummyReply
        )
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'INVALID_CAPTCHA' });

      verify.mockReturnValue(true);
      const firstBody: Record<string, unknown> = {
        scenario: 'signup',
        receiver: 'fresh@example.com',
        captchaId: 'cap-2',
        captchaText: 'GOOD',
      };
      await hook(makeReq(firstBody), dummyReply);

      // Captcha fields stripped from request.body before VerificationCodeController
      expect(firstBody.captchaId).toBeUndefined();
      expect(firstBody.captchaText).toBeUndefined();

      const expectedKey = `captcha_used:${crypto.createHash('sha256').update('cap-2').digest('hex')}`;
      expect(cache.set).toHaveBeenCalledWith(expectedKey, '1', 65);

      // Replay rejected even though captchaProvider.verify returns true
      await expect(
        hook(
          makeReq({
            scenario: 'signup',
            receiver: 'fresh@example.com',
            captchaId: 'cap-2',
            captchaText: 'GOOD',
          }),
          dummyReply
        )
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'INVALID_CAPTCHA' });
    });

    it('blocks occupied email (409 EMAIL_ALREADY_EXISTS) before sending code', async () => {
      const hook = createAuthBodyPolicyHook({
        captchaProvider: { verify: jest.fn().mockReturnValue(true) },
        cache: buildCache(),
        systemConfigService: { getConfigs: jest.fn().mockResolvedValue({ 'global.allow_register': 'true' }) },
        authAccountPort: { findByEmail: jest.fn().mockResolvedValue({ id: 'accExisting1' }) },
      });

      await expect(
        hook(
          makeReq({
            scenario: 'signup',
            receiver: '  Used@Example.com ',
            captchaId: 'cap-3',
            captchaText: 'OK',
          }),
          dummyReply
        )
      ).rejects.toMatchObject({ statusCode: 409, errorCode: 'EMAIL_ALREADY_EXISTS' });
    });

    it('blocks send-code when allow_register=false unless valid UNUSED inviteToken is provided', async () => {
      const findByToken = jest.fn().mockResolvedValue(null);
      const hook = createAuthBodyPolicyHook({
        captchaProvider: { verify: jest.fn().mockReturnValue(true) },
        cache: buildCache(),
        systemConfigService: { getConfigs: jest.fn().mockResolvedValue({ 'global.allow_register': 'false' }) },
        authAccountPort: { findByEmail: jest.fn().mockResolvedValue(null) },
        inviteLinkMapper: { findByToken },
      });

      await expect(
        hook(
          makeReq({
            scenario: 'signup',
            receiver: 'fresh@example.com',
            captchaId: 'cap-4',
            captchaText: 'OK',
          }),
          dummyReply
        )
      ).rejects.toMatchObject({ statusCode: 403, errorCode: 'REGISTRATION_DISABLED' });

      findByToken.mockResolvedValueOnce({ status: 'USED' });
      await expect(
        hook(
          makeReq({
            scenario: 'signup',
            receiver: 'fresh@example.com',
            inviteToken: 'tok_used',
            captchaId: 'cap-5',
            captchaText: 'OK',
          }),
          dummyReply
        )
      ).rejects.toMatchObject({ statusCode: 403, errorCode: 'REGISTRATION_DISABLED' });

      findByToken.mockResolvedValueOnce({ status: 'UNUSED' });
      await expect(
        hook(
          makeReq({
            scenario: 'signup',
            receiver: 'fresh@example.com',
            inviteToken: 'tok_unused',
            captchaId: 'cap-6',
            captchaText: 'OK',
          }),
          dummyReply
        )
      ).resolves.toBeUndefined();
    });
  });

  describe('Inactive Teacher activate / delete RBAC matrix', () => {
    it('blocks teacher and parent, propagates cross-group monitor 403', async () => {
      const teacherDel = await app.inject({
        method: 'DELETE',
        url: '/api/dream/v1/staff/teachers/tchInactive1/inactive',
        headers: authHeaders('accTeacher01'),
      });
      expect(teacherDel.statusCode).toBe(403);

      mockTeacherService.activateInactiveTeacher.mockRejectedValueOnce(
        new ApiError('Monitors can only activate teachers assigned to them', 403, 'FORBIDDEN')
      );
      const crossGroupActivate = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/staff/teachers/tchOtherMon1/activate',
        headers: authHeaders('accMonitor01'),
      });
      expect(crossGroupActivate.statusCode).toBe(403);
    });
  });
});
