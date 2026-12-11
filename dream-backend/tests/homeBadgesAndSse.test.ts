/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import { generateKeyPairSync } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  HomeBadgeService,
  IdentityContextService,
  type NotificationBadgePort,
  type NotificationBadgeSummary,
  type OpsBadgeProbePorts,
  type RoleResolutionSnapshot,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { loadConfig, resetConfigCache } from '../src/config/env.config.js';
import { resetIdentityContextService } from '../src/middlewares/auth.middleware.js';

describe('Home Badges & SSE Signaling (M0/M4)', () => {
  const originalEnv = { ...process.env };
  let app: FastifyInstance;
  let mockIdentityService: jest.Mocked<IdentityContextService>;
  let mockNotificationPort: jest.Mocked<NotificationBadgePort>;
  let mockProbes: {
    dispatch: { hasPendingDispatchBadge: jest.Mock<Promise<boolean>, [string?]> };
    courseOrders: { hasPendingBadge: jest.Mock<Promise<boolean>, [string?]> };
    refundOrders: { hasPendingBadge: jest.Mock<Promise<boolean>, [string?]> };
    transfers: {
      hasPendingMonitorBadge: jest.Mock<Promise<boolean>, [string]>;
      hasPendingAdminAuditBadge: jest.Mock<Promise<boolean>, []>;
      hasAbnormalRollbackBadge: jest.Mock<Promise<boolean>, []>;
    };
    weeklySettlements: { hasPendingPayoutBadge: jest.Mock<Promise<boolean>, []> };
  };

  const snapshotsByAccount = new Map<string, RoleResolutionSnapshot>([
    [
      'acc_parent_1',
      {
        accountId: 'acc_parent_1',
        primaryRole: 'parent',
        effectiveRoles: ['parent'],
        adminAccount: null,
        monitorProfile: null,
        teacherProfile: null,
      },
    ],
    [
      'acc_ord_adm1',
      {
        accountId: 'acc_ord_adm1',
        primaryRole: 'admin',
        effectiveRoles: ['admin', 'monitor', 'teacher', 'parent'],
        adminAccount: { id: 'adm_ord_1', displayName: 'Ordinary Admin', isPermanentPrimary: false },
        monitorProfile: { id: 'mon_ord_1', displayName: 'Co-Monitor', status: 'ACTIVE' },
        teacherProfile: { id: 'tch_ord_1', displayName: 'Co-Teacher', status: 'ACTIVE' },
      },
    ],
    [
      'acc_master_1',
      {
        accountId: 'acc_master_1',
        primaryRole: 'admin',
        effectiveRoles: ['admin', 'monitor'],
        adminAccount: { id: 'adm_mst_1', displayName: 'Primary Admin', isPermanentPrimary: true },
        monitorProfile: { id: 'mon_mst_1', displayName: 'Master Mon', status: 'ACTIVE' },
        teacherProfile: null,
      },
    ],
  ]);

  beforeAll(async () => {
    process.env.CONFIG_PATH = '/dev/null';
    process.env.DB_URL = 'postgresql://user:pass@localhost:5432/dream_test';
    process.env.SECRET_MASTER_KEY = 'unit-test-master-key-32-chars!!';
    resetConfigCache();

    mockIdentityService = {
      resolveRolesFromCache: jest.fn(async (accountId: string) => {
        return (
          snapshotsByAccount.get(accountId) ?? {
            accountId,
            primaryRole: 'parent',
            effectiveRoles: ['parent'],
            adminAccount: null,
            monitorProfile: null,
            teacherProfile: null,
          }
        );
      }),
      resolveContext: jest.fn(),
    } as unknown as jest.Mocked<IdentityContextService>;

    mockNotificationPort = {
      getUnreadBadgeSummary: jest.fn<Promise<NotificationBadgeSummary>, [string, string[]]>(
        async () => ({
          unreadCount: 3,
          parentUrgentCard: null,
          teacherRecentCard: null,
        })
      ),
    };

    mockProbes = {
      dispatch: { hasPendingDispatchBadge: jest.fn(async () => true) },
      courseOrders: { hasPendingBadge: jest.fn(async () => true) },
      refundOrders: { hasPendingBadge: jest.fn(async () => false) },
      transfers: {
        hasPendingMonitorBadge: jest.fn<Promise<boolean>, [string]>(async () => true),
        hasPendingAdminAuditBadge: jest.fn<Promise<boolean>, []>(async () => true),
        hasAbnormalRollbackBadge: jest.fn<Promise<boolean>, []>(async () => true),
      },
      weeklySettlements: { hasPendingPayoutBadge: jest.fn<Promise<boolean>, []>(async () => true) },
    };

    const homeBadgeService = new HomeBadgeService({
      notificationBadgePort: mockNotificationPort,
      opsBadgeProbes: mockProbes as OpsBadgeProbePorts,
    });

    app = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      identityService: mockIdentityService,
      homeBadgeService,
    });
    await app.ready();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
    resetIdentityContextService();
    process.env = originalEnv;
    resetConfigCache();
  });

  it('rejects unauthenticated GET /api/dream/v1/me/home-badges with 401', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/me/home-badges',
    });
    expect(res.statusCode).toBe(401);
  });

  it('rejects invalid scope query parameter with 400', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/me/home-badges?scope=unknown',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it('returns opsBadges=null and skips ops probes for pure parent', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/me/home-badges?scope=all',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json().data;
    expect(body.notificationBell).toEqual({ unreadTotal: 3 });
    expect(body.opsBadges).toBeNull();
    expect(typeof body.serverTime).toBe('string');
    expect(mockProbes.dispatch.hasPendingDispatchBadge).not.toHaveBeenCalled();
  });

  it('returns opsBadges=null when scope=notifications even for permanent primary admin', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/me/home-badges?scope=notifications',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_master_1',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.opsBadges).toBeNull();
    expect(mockProbes.dispatch.hasPendingDispatchBadge).not.toHaveBeenCalled();
    expect(mockProbes.transfers.hasPendingAdminAuditBadge).not.toHaveBeenCalled();
  });

  it('short-circuits monitorTransferSubmit and primary-admin-only badges for 3-in-1 ordinary admin', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/me/home-badges?scope=all',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_ord_adm1',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.opsBadges).toEqual({
      dailyDispatch: true,
      courseOrders: true,
      refundOrders: false,
      monitorTransferSubmit: false,
      adminTransferAudit: false,
      weeklySettlements: false,
      abnormalRollback: true,
    });
    expect(mockProbes.transfers.hasPendingMonitorBadge).not.toHaveBeenCalled();
    expect(mockProbes.transfers.hasPendingAdminAuditBadge).not.toHaveBeenCalled();
    expect(mockProbes.weeklySettlements.hasPendingPayoutBadge).not.toHaveBeenCalled();
  });

  it('lights up adminTransferAudit and weeklySettlements for permanent primary admin', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/me/home-badges?scope=all',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_master_1',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.opsBadges).toEqual({
      dailyDispatch: true,
      courseOrders: true,
      refundOrders: false,
      monitorTransferSubmit: false,
      adminTransferAudit: true,
      weeklySettlements: true,
      abnormalRollback: true,
    });
  });

  it('normalizes POST /api/notification/v1/ticket user to audience=user and serves GET /events without Bearer header', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const savedEnv = { ...process.env };
    process.env.JWT_CURRENT_PUBLIC_KEY = publicKey;
    process.env.JWT_CURRENT_PRIVATE_KEY_CIPHER = privateKey;
    process.env.JWT_CURRENT_VERSION = 'v1';
    process.env.SECRET_MASTER_KEY = 'unit-test-master-key-32-chars!!';
    resetConfigCache();

    const { JwtTokenProvider } = await import('@topeetop/security-core');
    const jwtProvider = new JwtTokenProvider({
      mode: 'two-slot',
      current: { version: 'v1', publicKey, privateKey },
    });

    const sseApp = await buildApp({
      skipDbInit: true,
      identityService: mockIdentityService,
      mountAuthPlugin: false,
      mountNotificationPlugin: true,
    });
    await sseApp.ready();

    // 1. POST /ticket without auth -> 401
    const unauthTicketRes = await sseApp.inject({
      method: 'POST',
      url: '/api/notification/v1/ticket',
      payload: {},
    });
    expect(unauthTicketRes.statusCode).toBe(401);

    // 2. POST /ticket with multi-role account -> ticket has audience: 'user'
    const { accessToken } = jwtProvider.signTokens({
      userId: 'acc_ord_adm1',
      email: 'ord@topee.top',
      sessionId: 'sess_sse_1',
    });

    const ticketRes = await sseApp.inject({
      method: 'POST',
      url: '/api/notification/v1/ticket',
      headers: {
        authorization: `Bearer ${accessToken}`,
      },
      payload: {},
    });
    expect(ticketRes.statusCode).toBe(200);
    const ticket = ticketRes.json().data.ticket as string;
    const verified = jwtProvider.verifySseTicket(ticket);
    expect(verified.userId).toBe('acc_ord_adm1');
    expect(verified.audience).toBe('user');

    // 3. GET /events without ticket -> 401 from SseHub (NOT Bearer middleware)
    const missingTicketRes = await sseApp.inject({
      method: 'GET',
      url: '/api/notification/v1/events',
    });
    expect(missingTicketRes.statusCode).toBe(401);

    // 4. GET /events with ?ticket= (no Bearer header) -> passes ticket auth, sets anti-buffering headers, and schedules 50-60s soft-close timer
    const setTimeoutSpy = jest.spyOn(global, 'setTimeout');
    const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
    try {
      const eventsRes = await sseApp.inject({
        method: 'GET',
        url: `/api/notification/v1/events?ticket=${encodeURIComponent(ticket)}`,
      });
      // light-my-request uses mock IncomingMessage/ServerResponse rejected by better-sse,
      // but preHandler + SseHub ticket verification succeed (not 401) and headers/timer are applied.
      expect(eventsRes.statusCode).not.toBe(401);
      expect(eventsRes.headers['x-accel-buffering']).toBe('no');
      expect(eventsRes.headers['cache-control']).toBe('no-cache, no-transform');
      const softCloseCall = setTimeoutSpy.mock.calls.find(
        ([, delay]) => typeof delay === 'number' && delay >= 50_000 && delay < 60_000
      );
      expect(softCloseCall).toBeDefined();
      expect(clearTimeoutSpy).toHaveBeenCalled();
    } finally {
      setTimeoutSpy.mockRestore();
      clearTimeoutSpy.mockRestore();
    }

    await sseApp.close();
    process.env = savedEnv;
    resetConfigCache();
  });

  it('fails fast when SECRET_MASTER_KEY is missing in non-test env with notification plugin enabled', () => {
    const savedEnv = { ...process.env };
    process.env.NODE_ENV = 'development';
    process.env.CONFIG_PATH = '/dev/null';
    process.env.DB_URL = 'postgresql://u:p@localhost:5432/dream_dev';
    process.env.MOUNT_NOTIFICATION_PLUGIN = 'true';
    delete process.env.SECRET_MASTER_KEY;
    resetConfigCache();

    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const exitSpy = jest
      .spyOn(process, 'exit')
      .mockImplementation((() => {
        throw new Error('PROCESS_EXIT_1');
      }) as never);

    expect(() => loadConfig()).toThrow('PROCESS_EXIT_1');
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('SECRET_MASTER_KEY is required')
    );

    exitSpy.mockRestore();
    errorSpy.mockRestore();
    process.env = savedEnv;
    resetConfigCache();
  });

  it('forwards notificationBadgePort through buildApp -> meRoutes -> MeController -> HomeBadgeService', async () => {
    const forwardedPort: NotificationBadgePort = {
      getUnreadBadgeSummary: jest.fn<Promise<NotificationBadgeSummary>, [string, string[]]>(
        async () => ({
          unreadCount: 7,
          parentUrgentCard: {
            id: 'not_00000001',
            studentProfileId: 'stu_00000001',
            tagCode: 'LOW_BALANCE',
            titleZh: '课时不足提醒',
            titleEn: 'Low Balance',
            summaryZh: '剩余 1 课时',
            summaryEn: '1 lesson left',
            severity: 'urgent',
            urgentCount: 2,
            createdAt: '2026-01-14T10:00:00.000Z',
          },
          teacherRecentCard: null,
        })
      ),
    };

    const wiredApp = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      identityService: mockIdentityService,
      notificationBadgePort: forwardedPort,
      opsBadgeProbes: mockProbes as OpsBadgeProbePorts,
    });
    await wiredApp.ready();

    try {
      const res = await wiredApp.inject({
        method: 'GET',
        url: '/api/dream/v1/me/home-badges?scope=notifications',
        headers: {
          authorization: 'Bearer mock-parent-token',
          'x-account-id': 'acc_parent_1',
        },
      });
      expect(res.statusCode).toBe(200);
      expect(forwardedPort.getUnreadBadgeSummary).toHaveBeenCalledWith('acc_parent_1', ['parent']);
      const data = res.json().data;
      expect(data.notificationBell).toEqual({ unreadTotal: 7 });
      expect(data.homeNotices?.parentUrgentCard?.id).toBe('not_00000001');
      expect(data.opsBadges).toBeNull();
    } finally {
      await wiredApp.close();
    }
  });
});
