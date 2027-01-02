/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { FastifyInstance } from 'fastify';
import type { SseManager } from '@topeetop/sse-core';
import {
  HomeBadgeService,
  IdentityContextService,
  type NotificationBadgePort,
  type NotificationBadgeSummary,
  type OpsBadgeProbePorts,
  type RoleResolutionSnapshot,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { MeController } from '../src/controllers/MeController.js';
import { NotificationSseAdapter } from '../src/adapters/notificationSse.adapter.js';
import { NotificationRoleInvalidationNotifier } from '../src/adapters/roleInvalidation.notifier.js';
import { resetConfigCache } from '../src/config/env.config.js';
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

  it('does not mount legacy /api/notification/v1/* or /api/sse/v1/* SSE gateway routes on dream-backend', async () => {
    const [legacyTicketRes, legacyEventsRes, sseTicketRes] = await Promise.all([
      app.inject({ method: 'POST', url: '/api/notification/v1/ticket', payload: {} }),
      app.inject({ method: 'GET', url: '/api/notification/v1/events' }),
      app.inject({ method: 'POST', url: '/api/sse/v1/ticket', payload: {} }),
    ]);

    expect(legacyTicketRes.statusCode).toBe(404);
    expect(legacyEventsRes.statusCode).toBe(404);
    expect(sseTicketRes.statusCode).toBe(404);
  });

  it('publishes BADGE_SYNC and ROLE_CONTEXT_INVALIDATED via sse-core createMessage without audience', async () => {
    const createMessage = jest.fn().mockResolvedValue({ id: 1 });
    const mockSseManager = { createMessage } as unknown as SseManager;

    const sseAdapter = new NotificationSseAdapter(() => mockSseManager);
    await sseAdapter.dispatchBadgeSync(['acc_parent_1', 'acc_parent_1', 'acc_master_1']);

    expect(createMessage).toHaveBeenCalledTimes(2);
    expect(createMessage).toHaveBeenNthCalledWith(1, {
      userId: 'acc_parent_1',
      eventType: 'BADGE_SYNC',
      payload: { domains: ['notifications'] },
    });
    expect(createMessage).toHaveBeenNthCalledWith(2, {
      userId: 'acc_master_1',
      eventType: 'BADGE_SYNC',
      payload: { domains: ['notifications'] },
    });

    const roleNotifier = new NotificationRoleInvalidationNotifier(() => mockSseManager);
    await roleNotifier.notifyRoleContextInvalidated('acc_ord_adm1', {
      reason: 'ADMIN_REVOKED',
      adminId: 'adm_ord_1',
    });

    expect(createMessage).toHaveBeenNthCalledWith(3, {
      userId: 'acc_ord_adm1',
      eventType: 'ROLE_CONTEXT_INVALIDATED',
      entityId: 'adm_ord_1',
      payload: { reason: 'ADMIN_REVOKED', adminId: 'adm_ord_1' },
    });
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

  it('logs structured zero-PII home_badges_fetched timing metrics via MeController', async () => {
    const logInfo = jest.fn();
    const status = jest.fn().mockReturnThis();
    const send = jest.fn();
    const homeBadgeService = new HomeBadgeService({
      notificationBadgePort: mockNotificationPort,
      opsBadgeProbes: {
        resolveOpsBadges: jest.fn(async () => ({
          dailyDispatch: true,
          courseOrders: false,
          refundOrders: false,
          monitorTransferSubmit: false,
          adminTransferAudit: false,
          weeklySettlements: false,
          abnormalRollback: false,
        })),
      },
    });
    const controller = new MeController({
      identityService: mockIdentityService,
      homeBadgeService,
    });

    const masterIdentity = snapshotsByAccount.get('acc_master_1')!;
    await controller.getHomeBadges(
      {
        id: 'req_test_1',
        headers: { 'x-trace-id': 'trace_badge_001' },
        user: { id: 'acc_master_1', email: 'master@example.com' },
        identity: masterIdentity,
        query: { scope: 'all' },
        log: { info: logInfo },
      } as never,
      { status, send } as never
    );

    expect(status).toHaveBeenCalledWith(200);
    expect(logInfo).toHaveBeenCalledTimes(1);
    const [payload, message] = logInfo.mock.calls[0] as [Record<string, unknown>, string];
    expect(message).toBe('home_badges_fetched');
    expect(Object.keys(payload).sort()).toEqual([
      'event',
      'notificationsMs',
      'opsBadgesMs',
      'roleTier',
      'scope',
      'totalMs',
      'trace_id',
    ]);
    expect(payload).toMatchObject({
      event: 'home_badges_fetched',
      trace_id: 'trace_badge_001',
      scope: 'all',
      roleTier: 'admin:master',
    });
    expect(typeof payload.notificationsMs).toBe('number');
    expect(typeof payload.opsBadgesMs).toBe('number');
    expect(typeof payload.totalMs).toBe('number');
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('acc_master_1');
    expect(serialized).not.toContain('master@example.com');
    expect(serialized).not.toContain('Primary Admin');

    logInfo.mockClear();
    await controller.getHomeBadges(
      {
        id: 'req_test_2',
        headers: { 'x-trace-id': 'trace_badge_002' },
        user: { id: 'acc_master_1', email: 'master@example.com' },
        identity: masterIdentity,
        query: { scope: 'notifications' },
        log: { info: logInfo },
      } as never,
      { status, send } as never
    );

    const [notifPayload] = logInfo.mock.calls[0] as [Record<string, unknown>];
    expect(notifPayload).toMatchObject({
      event: 'home_badges_fetched',
      trace_id: 'trace_badge_002',
      scope: 'notifications',
      roleTier: 'admin:master',
      opsBadgesMs: null,
    });
  });
});
