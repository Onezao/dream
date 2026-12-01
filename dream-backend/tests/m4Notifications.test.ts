/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  IdentityContextService,
  NotificationCenterService,
  type NotificationInboxItem,
  type NotificationInboxResult,
  type ResolveActionResult,
  type RoleResolutionSnapshot,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import { resetIdentityContextService } from '../src/middlewares/auth.middleware.js';

function createSampleInboxItem(overrides: Partial<NotificationInboxItem> = {}): NotificationInboxItem {
  const now = new Date('2026-12-01T10:00:00.000Z');
  return {
    id: 'notif0000001',
    recipientAccountId: 'acc_parent_1',
    businessView: 'PARENT',
    controlledTag: 'LESSON_CHANGE',
    cardSurface: 'URGENT_RED',
    readStatus: 'UNREAD',
    titleZh: '老师临时请假，已安排代课老师',
    titleEn: 'Substitute teacher assigned',
    summaryZh: '今晚 19:00 · AliceZ12 · Sarah 代课',
    summaryEn: 'Tonight 19:00 · AliceZ12 · Sarah',
    bodyZh: '今晚 19:00 的课次已安排 Sarah 老师代课。',
    bodyEn: 'Sarah has been assigned as substitute for tonight at 19:00.',
    actionLabelZh: '查看课表',
    actionLabelEn: 'View schedule',
    actionTargetRoute: '/calendar',
    targetEntityType: 'TIMESLOT',
    targetEntityId: 'ts0000000001',
    dedupKey: null,
    contentHash: 'a'.repeat(64),
    sendEmail: true,
    emailSubjectZh: null,
    emailSubjectEn: null,
    dispatchState: 'DISPATCHED',
    dispatchedAt: now,
    readStateUpdatedAt: null,
    createdAt: now,
    primaryLanguage: 'zh',
    orderedParagraphs: [
      '今晚 19:00 的课次已安排 Sarah 老师代课。',
      'Sarah has been assigned as substitute for tonight at 19:00.',
    ],
    ...overrides,
  };
}

describe('M4 Notification Center HTTP API (dream-backend)', () => {
  const originalEnv = { ...process.env };
  let app: FastifyInstance;
  let mockIdentityService: jest.Mocked<IdentityContextService>;
  let mockNotificationCenterService: jest.Mocked<
    Pick<
      NotificationCenterService,
      'getInbox' | 'markAsRead' | 'markAsUnread' | 'markAllAsRead' | 'resolveAction'
    >
  >;

  beforeAll(async () => {
    process.env.CONFIG_PATH = '/dev/null';
    process.env.DB_URL = 'postgresql://user:pass@localhost:5432/dream_test';
    process.env.SECRET_MASTER_KEY = 'unit-test-master-key-32-chars!!';
    resetConfigCache();

    mockIdentityService = {
      resolveRolesFromCache: jest.fn(async (accountId: string): Promise<RoleResolutionSnapshot> => ({
        accountId,
        primaryRole: 'teacher',
        effectiveRoles: ['teacher', 'parent'],
        adminAccount: null,
        monitorProfile: null,
        teacherProfile: { id: 'tch_1', displayName: 'David', status: 'ACTIVE' },
      })),
      resolveContext: jest.fn(),
    } as unknown as jest.Mocked<IdentityContextService>;

    mockNotificationCenterService = {
      getInbox: jest.fn(),
      markAsRead: jest.fn(),
      markAsUnread: jest.fn(),
      markAllAsRead: jest.fn(),
      resolveAction: jest.fn(),
    };

    app = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      identityService: mockIdentityService,
      notificationCenterService:
        mockNotificationCenterService as unknown as NotificationCenterService,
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

  it('rejects unauthenticated requests with 401', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/notifications',
    });
    expect(res.statusCode).toBe(401);
  });

  it('GET /api/dream/v1/notifications validates query and returns inbox result', async () => {
    const sample = createSampleInboxItem();
    const inboxResult: NotificationInboxResult = {
      items: [sample],
      total: 1,
      page: 1,
      pageSize: 20,
      unreadCount: 1,
      urgentRedUnreadCount: 1,
      hasUnreadUrgentRed: true,
    };
    mockNotificationCenterService.getInbox.mockResolvedValue(inboxResult);

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/notifications?filter=UNREAD&page=1&pageSize=20',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(mockNotificationCenterService.getInbox).toHaveBeenCalledWith('acc_parent_1', {
      filter: 'UNREAD',
      page: 1,
      pageSize: 20,
    });
    expect(res.json().data.unreadCount).toBe(1);
    expect(res.json().data.hasUnreadUrgentRed).toBe(true);
    expect(res.json().data.items).toHaveLength(1);
  });

  it('GET /api/dream/v1/notifications rejects invalid filter or pageSize with 400', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/notifications?filter=INVALID&pageSize=50',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_ERROR');
  });

  it('POST /api/dream/v1/notifications/:id/read marks single notification as read', async () => {
    const updated = createSampleInboxItem({ readStatus: 'READ' });
    mockNotificationCenterService.markAsRead.mockResolvedValue(updated);

    const res = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/notifications/notif0000001/read',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(mockNotificationCenterService.markAsRead).toHaveBeenCalledWith(
      'notif0000001',
      'acc_parent_1'
    );
    expect(res.json().data.readStatus).toBe('READ');
  });

  it('POST /api/dream/v1/notifications/:id/unread reverts read notification to unread', async () => {
    const updated = createSampleInboxItem({ readStatus: 'UNREAD' });
    mockNotificationCenterService.markAsUnread.mockResolvedValue(updated);

    const res = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/notifications/notif0000001/unread',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(mockNotificationCenterService.markAsUnread).toHaveBeenCalledWith(
      'notif0000001',
      'acc_parent_1'
    );
    expect(res.json().data.readStatus).toBe('UNREAD');
  });

  it('POST /api/dream/v1/notifications/:id/read propagates 404 NOTIFICATION_NOT_FOUND', async () => {
    mockNotificationCenterService.markAsRead.mockRejectedValue(
      new ApiError('Notification not found', 404, 'NOTIFICATION_NOT_FOUND')
    );

    const res = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/notifications/missing00001/read',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
      },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('NOTIFICATION_NOT_FOUND');
  });

  it('POST /api/dream/v1/notifications/read-all returns 409 URGENT_RED_CONFIRM_REQUIRED then 200 on confirm', async () => {
    mockNotificationCenterService.markAllAsRead.mockRejectedValueOnce(
      new ApiError(
        'Confirmation required to mark unread urgent notifications as read',
        409,
        'URGENT_RED_CONFIRM_REQUIRED',
        { urgentRedCount: 2 }
      )
    );

    const firstRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/notifications/read-all',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
        'content-type': 'application/json',
      },
      payload: JSON.stringify({}),
    });

    expect(firstRes.statusCode).toBe(409);
    expect(firstRes.json().code).toBe('URGENT_RED_CONFIRM_REQUIRED');
    expect(firstRes.json().details).toEqual({ urgentRedCount: 2 });

    mockNotificationCenterService.markAllAsRead.mockResolvedValueOnce({ updatedCount: 5 });

    const confirmRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/notifications/read-all',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ confirmUrgentRed: true }),
    });

    expect(confirmRes.statusCode).toBe(200);
    expect(mockNotificationCenterService.markAllAsRead).toHaveBeenLastCalledWith('acc_parent_1', {
      confirmUrgentRed: true,
    });
    expect(confirmRes.json().data).toEqual({ updatedCount: 5 });
  });

  it('GET /api/dream/v1/notifications/:id/resolve-action passes effectiveRoles and returns resolution', async () => {
    const resolution: ResolveActionResult = {
      allowed: true,
      fallbackRoute: '/calendar',
      fallbackToastKey: 'notification.fallback.targetUpdated',
    };
    mockNotificationCenterService.resolveAction.mockResolvedValue(resolution);

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/notifications/notif0000001/resolve-action',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(mockNotificationCenterService.resolveAction).toHaveBeenCalledWith(
      'notif0000001',
      'acc_parent_1',
      ['teacher', 'parent']
    );
    expect(res.json().data).toEqual(resolution);
  });
});
