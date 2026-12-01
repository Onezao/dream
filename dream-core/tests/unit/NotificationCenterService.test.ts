/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import {
  computeNotificationContentHash,
  NotificationCenterService,
  NotificationMapper,
  type EmailTaskDispatcherPort,
  type NotificationDispatchItem,
  type NotificationRecord,
  type SseSignalDispatcherPort,
  type TargetEntityResolutionPort,
} from '../../src/index.js';

function createMockClient(): PoolClient {
  return {
    query: jest.fn(),
    release: jest.fn(),
  } as unknown as PoolClient;
}

function buildRecord(overrides: Partial<NotificationRecord> = {}): NotificationRecord {
  return {
    id: 'ntc000000001',
    recipientAccountId: 'acc000000001',
    businessView: 'PARENT',
    controlledTag: 'LESSON_CHANGE',
    cardSurface: 'NEUTRAL',
    readStatus: 'UNREAD',
    titleZh: 'Course schedule updated',
    titleEn: 'Course schedule updated',
    summaryZh: 'Summary ZH',
    summaryEn: 'Summary EN',
    bodyZh: 'Chinese body paragraph',
    bodyEn: 'English body paragraph',
    actionLabelZh: 'View Schedule',
    actionLabelEn: 'View Schedule',
    actionTargetRoute: '/calendar',
    targetEntityType: 'TIMESLOT',
    targetEntityId: 'ts0000000001',
    dedupKey: null,
    contentHash: computeNotificationContentHash('Chinese body paragraph', 'English body paragraph'),
    sendEmail: false,
    emailSubjectZh: null,
    emailSubjectEn: null,
    dispatchState: 'PENDING_DISPATCH',
    dispatchedAt: null,
    readStateUpdatedAt: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

function buildDispatchItem(
  overrides: Partial<NotificationDispatchItem> = {}
): NotificationDispatchItem {
  return {
    recipientAccountId: 'acc000000001',
    businessView: 'PARENT',
    controlledTag: 'LESSON_CHANGE',
    cardSurface: 'NEUTRAL',
    titleZh: 'Course schedule updated',
    titleEn: 'Course schedule updated',
    summaryZh: 'Summary ZH',
    summaryEn: 'Summary EN',
    bodyZh: 'Chinese body paragraph',
    bodyEn: 'English body paragraph',
    sendEmail: false,
    ...overrides,
  };
}

function createServiceWithMocks(options?: {
  sseDispatcher?: SseSignalDispatcherPort;
  emailDispatcher?: EmailTaskDispatcherPort;
  targetResolver?: TargetEntityResolutionPort;
}) {
  const mapper = {
    hasRecentContentHash: jest.fn(async () => false),
    insertNotificationInTx: jest.fn(async () => buildRecord()),
    markDispatched: jest.fn(async (ids: string[]) => ids),
    listInbox: jest.fn(async () => ({
      items: [],
      total: 0,
      unreadCount: 0,
      urgentRedUnreadCount: 0,
    })),
    countUnreadSummary: jest.fn(async () => ({
      unreadCount: 0,
      urgentRedUnreadCount: 0,
    })),
    markAsRead: jest.fn(async () => null),
    markAsUnread: jest.fn(async () => null),
    markAllAsRead: jest.fn(async () => 0),
    findByIdForRecipient: jest.fn(async () => null),
    purgeExpiredRead: jest.fn(async () => 0),
    purgeExpiredAll: jest.fn(async () => 0),
  } as unknown as jest.Mocked<NotificationMapper>;

  const service = new NotificationCenterService({
    notificationMapper: mapper,
    sseDispatcher: options?.sseDispatcher,
    emailDispatcher: options?.emailDispatcher,
    targetResolver: options?.targetResolver,
  });

  return { service, mapper };
}

describe('NotificationCenterService', () => {
  it('reports isReady() === true', () => {
    const { service } = createServiceWithMocks();
    expect(service.isReady()).toBe(true);
  });

  it('rejects unregistered controlledTag with INVALID_CONTROLLED_TAG', async () => {
    const { service } = createServiceWithMocks();
    const client = createMockClient();

    await expect(
      service.enqueueInTx(client, [
        buildDispatchItem({
          controlledTag: 'FREEFORM_TAG' as NotificationDispatchItem['controlledTag'],
        }),
      ])
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'INVALID_CONTROLLED_TAG',
    });
  });

  it('rejects bare dedupKey without monotonic anchor segment', async () => {
    const { service } = createServiceWithMocks();
    const client = createMockClient();

    await expect(
      service.enqueueInTx(client, [
        buildDispatchItem({
          dedupKey: 'LESSON_CHANGE:cls000000001',
        }),
      ])
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'INVALID_DEDUP_KEY',
    });
  });

  it('allows distinct monotonic anchors and skips dedupKey conflicts', async () => {
    const { service, mapper } = createServiceWithMocks();
    const client = createMockClient();

    mapper.insertNotificationInTx
      .mockResolvedValueOnce(buildRecord({ id: 'ntc000000001' }))
      .mockResolvedValueOnce(buildRecord({ id: 'ntc000000002' }))
      .mockResolvedValueOnce(null);

    const handle = await service.enqueueInTx(client, [
      buildDispatchItem({ dedupKey: 'CLASS_LESSON_CHANGE:cls000000001:batch01', sendEmail: true }),
      buildDispatchItem({ dedupKey: 'CLASS_LESSON_CHANGE:cls000000001:batch02', sendEmail: false }),
      buildDispatchItem({ dedupKey: 'CLASS_LESSON_CHANGE:cls000000001:batch01', sendEmail: true }),
    ]);

    expect(handle.notificationIds).toEqual(['ntc000000001', 'ntc000000002']);
    expect(handle.emailPayloads).toEqual([
      { notificationId: 'ntc000000001', recipientAccountId: 'acc000000001' },
    ]);
    expect(mapper.hasRecentContentHash).not.toHaveBeenCalled();
  });

  it('suppresses duplicate content within 60s sliding window using lowercase 64-char sha256', async () => {
    const { service, mapper } = createServiceWithMocks();
    const client = createMockClient();

    mapper.hasRecentContentHash.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    mapper.insertNotificationInTx.mockResolvedValueOnce(buildRecord({ id: 'ntc000000001' }));

    const item = buildDispatchItem();
    const handle = await service.enqueueInTx(client, [item, item]);

    expect(handle.notificationIds).toEqual(['ntc000000001']);
    expect(mapper.insertNotificationInTx).toHaveBeenCalledTimes(1);

    const expectedHash = computeNotificationContentHash(item.bodyZh, item.bodyEn);
    expect(expectedHash).toMatch(/^[0-9a-f]{64}$/);
    expect(mapper.hasRecentContentHash).toHaveBeenCalledWith(
      {
        recipientAccountId: 'acc000000001',
        businessView: 'PARENT',
        controlledTag: 'LESSON_CHANGE',
        contentHash: expectedHash,
        windowSeconds: 60,
      },
      client
    );
  });

  it('executes flushPostCommit idempotently across repeated calls', async () => {
    const sseDispatcher: SseSignalDispatcherPort = {
      dispatchBadgeSync: jest.fn(async () => undefined),
    };
    const emailDispatcher: EmailTaskDispatcherPort = {
      dispatchNotificationEmail: jest.fn(async () => undefined),
    };
    const { service, mapper } = createServiceWithMocks({ sseDispatcher, emailDispatcher });
    const client = createMockClient();

    mapper.insertNotificationInTx.mockResolvedValueOnce(
      buildRecord({ id: 'ntcEmail0001', sendEmail: true })
    );

    const handle = await service.enqueueInTx(client, [
      buildDispatchItem({
        dedupKey: 'RENEWAL_T24H:ord000000001:2026-12-01',
        sendEmail: true,
      }),
    ]);

    await service.flushPostCommit(handle);
    await service.flushPostCommit(handle);

    expect(handle.flushed).toBe(true);
    expect(sseDispatcher.dispatchBadgeSync).toHaveBeenCalledTimes(1);
    expect(sseDispatcher.dispatchBadgeSync).toHaveBeenCalledWith(['acc000000001']);
    expect(emailDispatcher.dispatchNotificationEmail).toHaveBeenCalledTimes(1);
    expect(emailDispatcher.dispatchNotificationEmail).toHaveBeenCalledWith({
      notificationId: 'ntcEmail0001',
      recipientAccountId: 'acc000000001',
      idempotencyKey: 'notif-email-ntcEmail0001',
    });
    expect(mapper.markDispatched).toHaveBeenCalledTimes(1);
    expect(mapper.markDispatched).toHaveBeenCalledWith(['ntcEmail0001']);
  });

  it('orders bilingual paragraphs English-first for TEACHER and Chinese-first for PARENT/MONITOR', async () => {
    const { service, mapper } = createServiceWithMocks();
    mapper.listInbox.mockResolvedValueOnce({
      items: [
        buildRecord({
          id: 'ntcTeach0001',
          businessView: 'TEACHER',
          bodyZh: 'Teacher ZH',
          bodyEn: 'Teacher EN',
        }),
        buildRecord({
          id: 'ntcParent001',
          businessView: 'PARENT',
          bodyZh: 'Parent ZH',
          bodyEn: 'Parent EN',
        }),
      ],
      total: 2,
      unreadCount: 2,
      urgentRedUnreadCount: 0,
    });

    const inbox = await service.getInbox('acc000000001', { filter: 'ALL', page: 1, pageSize: 20 });
    expect(inbox.items[0].primaryLanguage).toBe('en');
    expect(inbox.items[0].orderedParagraphs).toEqual(['Teacher EN', 'Teacher ZH']);
    expect(inbox.items[1].primaryLanguage).toBe('zh');
    expect(inbox.items[1].orderedParagraphs).toEqual(['Parent ZH', 'Parent EN']);
  });

  it('throws NOTIFICATION_NOT_FOUND on cross-account markAsRead / markAsUnread (IDOR protection)', async () => {
    const { service, mapper } = createServiceWithMocks();
    mapper.markAsRead.mockResolvedValueOnce(null);
    mapper.markAsUnread.mockResolvedValueOnce(null);

    await expect(service.markAsRead('ntc000000001', 'accOther0001')).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'NOTIFICATION_NOT_FOUND',
    });

    await expect(service.markAsUnread('ntc000000001', 'accOther0001')).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'NOTIFICATION_NOT_FOUND',
    });
  });

  it('enforces URGENT_RED_CONFIRM_REQUIRED in markAllAsRead until confirmUrgentRed is true', async () => {
    const sseDispatcher: SseSignalDispatcherPort = {
      dispatchBadgeSync: jest.fn(async () => undefined),
    };
    const { service, mapper } = createServiceWithMocks({ sseDispatcher });

    mapper.countUnreadSummary.mockResolvedValue({
      unreadCount: 5,
      urgentRedUnreadCount: 2,
    });
    mapper.markAllAsRead.mockResolvedValueOnce(5);

    try {
      await service.markAllAsRead('acc000000001', {});
      throw new Error('Expected URGENT_RED_CONFIRM_REQUIRED');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).statusCode).toBe(409);
      expect((error as ApiError).errorCode).toBe('URGENT_RED_CONFIRM_REQUIRED');
      expect((error as ApiError).details).toEqual({ urgentRedCount: 2 });
    }
    expect(mapper.markAllAsRead).not.toHaveBeenCalled();

    const confirmed = await service.markAllAsRead('acc000000001', { confirmUrgentRed: true });
    expect(confirmed).toEqual({ updatedCount: 5 });
    expect(sseDispatcher.dispatchBadgeSync).toHaveBeenCalledWith(['acc000000001']);
  });

  it('handles resolveAction permission denial and missing-entity fallback', async () => {
    const targetResolver: jest.Mocked<TargetEntityResolutionPort> = {
      checkTargetAccess: jest.fn(),
    };
    const { service, mapper } = createServiceWithMocks({ targetResolver });

    mapper.findByIdForRecipient.mockResolvedValueOnce(
      buildRecord({ businessView: 'TEACHER', actionTargetRoute: '/teacher/schedule' })
    );
    const roleDenied = await service.resolveAction('ntc000000001', 'acc000000001', ['parent']);
    expect(roleDenied).toEqual({
      allowed: false,
      reasonCode: 'NO_PERMISSION',
      messageKey: 'notification.fallback.noPermission',
    });

    mapper.findByIdForRecipient.mockResolvedValueOnce(
      buildRecord({ businessView: 'TEACHER', actionTargetRoute: '/teacher/schedule' })
    );
    targetResolver.checkTargetAccess.mockResolvedValueOnce({
      hasResourcePermission: true,
      entityExists: false,
      fallbackRoute: '/calendar',
    });
    const fallback = await service.resolveAction('ntc000000001', 'acc000000001', ['teacher']);
    expect(fallback).toEqual({
      allowed: true,
      fallbackRoute: '/calendar',
      fallbackToastKey: 'notification.fallback.targetUpdated',
    });
  });

  it('drains purgeExpiredNotifications across multiple batches', async () => {
    const { service, mapper } = createServiceWithMocks();
    mapper.purgeExpiredRead.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
    mapper.purgeExpiredAll.mockResolvedValueOnce(2).mockResolvedValueOnce(0);

    const result = await service.purgeExpiredNotifications(2);
    expect(result).toEqual({
      purgedReadCount: 3,
      purgedExpiredCount: 2,
    });
  });
});
