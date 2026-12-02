/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import {
  NotificationMapper,
  type NotificationRow,
} from '../../src/index.js';

function createMockClient(): { client: PoolClient; queryMock: jest.Mock } {
  const queryMock = jest.fn();
  const client = {
    query: queryMock,
    release: jest.fn(),
  } as unknown as PoolClient;
  return { client, queryMock };
}

function buildNotificationRow(overrides: Partial<NotificationRow> = {}): NotificationRow {
  return {
    id: 'ntc000000001',
    recipient_account_id: 'acc000000001',
    business_view: 'PARENT',
    controlled_tag: 'LESSON_CHANGE',
    card_surface: 'NEUTRAL',
    read_status: 'UNREAD',
    title_zh: 'Course schedule updated',
    title_en: 'Course schedule updated',
    summary_zh: 'Summary ZH',
    summary_en: 'Summary EN',
    body_zh: 'Body ZH',
    body_en: 'Body EN',
    action_label_zh: 'View Schedule',
    action_label_en: 'View Schedule',
    action_target_route: '/calendar',
    target_entity_type: 'TIMESLOT',
    target_entity_id: 'ts0000000001',
    dedup_key: null,
    content_hash: 'a'.repeat(64),
    send_email: false,
    email_subject_zh: null,
    email_subject_en: null,
    dispatch_state: 'PENDING_DISPATCH',
    dispatched_at: null,
    read_state_updated_at: null,
    created_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('NotificationMapper (DI unit tests)', () => {
  it('inserts notification with 12-char short ID and dream.notifications prefix', async () => {
    const mapper = new NotificationMapper();
    const { client, queryMock } = createMockClient();
    const row = buildNotificationRow();
    queryMock.mockResolvedValueOnce({ rows: [row] });

    const inserted = await mapper.insertNotificationInTx(
      {
        recipientAccountId: 'acc000000001',
        businessView: 'PARENT',
        controlledTag: 'LESSON_CHANGE',
        cardSurface: 'NEUTRAL',
        titleZh: 'Course schedule updated',
        titleEn: 'Course schedule updated',
        summaryZh: 'Summary ZH',
        summaryEn: 'Summary EN',
        bodyZh: 'Body ZH',
        bodyEn: 'Body EN',
        contentHash: 'a'.repeat(64),
        sendEmail: false,
        dedupKey: 'LESSON_CHANGE:cls000000001:batch01',
      },
      client
    );

    expect(inserted).not.toBeNull();
    expect(inserted?.id).toBe('ntc000000001');
    const [sql, params] = queryMock.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('INSERT INTO dream.notifications');
    expect(sql).toContain('ON CONFLICT (recipient_account_id, dedup_key)');
    expect(sql).toContain('DO NOTHING');
    expect(typeof params[0]).toBe('string');
    expect((params[0] as string).length).toBe(12);
  });

  it('returns null when insertNotificationInTx hits dedup_key conflict', async () => {
    const mapper = new NotificationMapper();
    const { client, queryMock } = createMockClient();
    queryMock.mockResolvedValueOnce({ rows: [] });

    const inserted = await mapper.insertNotificationInTx(
      {
        recipientAccountId: 'acc000000001',
        businessView: 'PARENT',
        controlledTag: 'LESSON_CHANGE',
        cardSurface: 'NEUTRAL',
        titleZh: 'Title ZH',
        titleEn: 'Title EN',
        summaryZh: 'Summary ZH',
        summaryEn: 'Summary EN',
        bodyZh: 'Body ZH',
        bodyEn: 'Body EN',
        contentHash: 'b'.repeat(64),
        sendEmail: false,
        dedupKey: 'LESSON_CHANGE:cls000000001:batch01',
      },
      client
    );

    expect(inserted).toBeNull();
  });

  it('checks 60s content_hash sliding window via hasRecentContentHash', async () => {
    const mapper = new NotificationMapper();
    const { client, queryMock } = createMockClient();
    queryMock.mockResolvedValueOnce({ rows: [{ exists: true }] });

    const exists = await mapper.hasRecentContentHash(
      {
        recipientAccountId: 'acc000000001',
        businessView: 'TEACHER',
        controlledTag: 'CLASS_REMINDER',
        contentHash: 'c'.repeat(64),
      },
      client
    );

    expect(exists).toBe(true);
    const [sql, params] = queryMock.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('FROM dream.notifications');
    expect(sql).toContain('content_hash = $4');
    expect(params).toEqual(['acc000000001', 'TEACHER', 'CLASS_REMINDER', 'c'.repeat(64), 60]);
  });

  it('lists inbox with 90-day window and priority ordering using injected DatabaseService', async () => {
    const executeQuery = jest.fn().mockResolvedValueOnce([
      buildNotificationRow({ id: 'ntcUrgent001', card_surface: 'URGENT_RED' }),
    ]);
    const getOne = jest.fn().mockResolvedValueOnce({
      unread_count: 3,
      urgent_red_unread_count: 1,
      filtered_total: 10,
    });
    const mockDb = { executeQuery, getOne } as unknown as DatabaseService;
    const mapper = new NotificationMapper(mockDb);

    const result = await mapper.listInbox({
      recipientAccountId: 'acc000000001',
      filter: 'ALL',
      page: 1,
      pageSize: 20,
    });

    expect(result.items).toHaveLength(1);
    expect(result.total).toBe(10);
    expect(result.unreadCount).toBe(3);
    expect(result.urgentRedUnreadCount).toBe(1);

    const listSql = executeQuery.mock.calls[0][0] as string;
    expect(listSql).toContain("INTERVAL '90 days'");
    expect(listSql).toContain("WHEN read_status = 'UNREAD' THEN 0 ELSE 1");
    expect(listSql).toContain("WHEN read_status = 'UNREAD' AND card_surface = 'URGENT_RED' THEN 0");
    expect(listSql).toContain(
      "WHEN read_status = 'UNREAD' AND card_surface = 'WARNING_YELLOW' THEN 1"
    );
  });

  it('marks dispatches and purges expired rows in UTC+8 batches', async () => {
    const executeQuery = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'ntc000000001' }])
      .mockResolvedValueOnce([{ id: 'oldRead00001' }, { id: 'oldRead00002' }])
      .mockResolvedValueOnce([{ id: 'oldAll000001' }]);
    const mockDb = { executeQuery, getOne: jest.fn() } as unknown as DatabaseService;
    const mapper = new NotificationMapper(mockDb);

    const dispatchedIds = await mapper.markDispatched(['ntc000000001']);
    expect(dispatchedIds).toEqual(['ntc000000001']);
    expect(executeQuery.mock.calls[0][0]).toContain("dispatch_state = 'PENDING_DISPATCH'");

    const purgedRead = await mapper.purgeExpiredRead(500);
    expect(purgedRead).toBe(2);
    expect(executeQuery.mock.calls[1][0]).toContain("AT TIME ZONE 'Asia/Shanghai'");
    expect(executeQuery.mock.calls[1][0]).toContain("INTERVAL '90 days'");

    const purgedAll = await mapper.purgeExpiredAll(500);
    expect(purgedAll).toBe(1);
    expect(executeQuery.mock.calls[2][0]).toContain("INTERVAL '180 days'");
  });
});
