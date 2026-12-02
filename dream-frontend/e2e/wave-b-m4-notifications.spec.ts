/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test, type Page } from '@playwright/test';
import {
  buildContextForRole,
  fulfillJson,
  seedDreamSession,
  setupWaveABaseRoutes,
  type MockBadgePayload,
} from './helpers/waveAFixtures';

test.use({ viewport: { width: 390, height: 812 } });

interface MockNotificationItem {
  id: string;
  recipientAccountId: string;
  businessView: 'PARENT' | 'TEACHER' | 'MONITOR' | 'GROUP_MASTER' | 'ADMIN';
  controlledTag:
    | 'LESSON_CHANGE'
    | 'SCHEDULE_CONFLICT'
    | 'CLASS_REMINDER'
    | 'ATTENDANCE_ALERT'
    | 'RENEWAL_NOTICE'
    | 'REFUND_NOTICE'
    | 'TRANSFER_NOTICE'
    | 'PAYOUT_NOTICE'
    | 'LEARNING_SYNC'
    | 'ACCOUNT_SECURITY';
  cardSurface: 'URGENT_RED' | 'WARNING_YELLOW' | 'NEUTRAL';
  readStatus: 'UNREAD' | 'READ';
  titleZh: string;
  titleEn: string;
  summaryZh: string;
  summaryEn: string;
  bodyZh: string;
  bodyEn: string;
  actionLabelZh: string | null;
  actionLabelEn: string | null;
  actionTargetRoute: string | null;
  targetEntityType: string | null;
  targetEntityId: string | null;
  createdAt: string;
  readStateUpdatedAt: string | null;
  primaryLanguage: 'en' | 'zh';
  orderedParagraphs: [string, string];
}

function buildInitialNotifications(): MockNotificationItem[] {
  const now = new Date('2026-12-01T08:00:00.000Z').toISOString();
  return [
    {
      id: 'ntf_urgent_1',
      recipientAccountId: 'acc_adm_pri1',
      businessView: 'ADMIN',
      controlledTag: 'ATTENDANCE_ALERT',
      cardSurface: 'URGENT_RED',
      readStatus: 'UNREAD',
      titleZh: '紧急考勤异常待回退',
      titleEn: 'Urgent Attendance Anomaly',
      summaryZh: 'AliceL8 周二 18:00 课次触发异常待处理',
      summaryEn: 'AliceL8 Tue 18:00 lesson requires rollback review',
      bodyZh: 'AliceL8 周二 18:00 课次已被标记为考勤异常，请尽快核查并决定是否回退。',
      bodyEn: 'AliceL8 Tue 18:00 lesson was marked as attendance anomaly.',
      actionLabelZh: '前往处理',
      actionLabelEn: 'Resolve now',
      actionTargetRoute: '/admin/ops-todos',
      targetEntityType: 'TIMESLOT',
      targetEntityId: 'ts_00000001',
      createdAt: now,
      readStateUpdatedAt: null,
      primaryLanguage: 'zh',
      orderedParagraphs: [
        'AliceL8 周二 18:00 课次已被标记为考勤异常，请尽快核查并决定是否回退。',
        'AliceL8 Tue 18:00 lesson was marked as attendance anomaly.',
      ],
    },
    {
      id: 'ntf_warning_1',
      recipientAccountId: 'acc_adm_pri1',
      businessView: 'MONITOR',
      controlledTag: 'RENEWAL_NOTICE',
      cardSurface: 'WARNING_YELLOW',
      readStatus: 'UNREAD',
      titleZh: '固定位续费即将到期',
      titleEn: 'Fixed Slot Renewal Due',
      summaryZh: 'BobL6 固定位将于 7 天内到期，请确认续费单',
      summaryEn: 'BobL6 fixed slot expires in 7 days',
      bodyZh: 'BobL6 每周四 19:00 固定位即将进入下一教学周期，请提醒家长完成续费。',
      bodyEn: 'BobL6 Thu 19:00 fixed slot is entering the next cycle.',
      actionLabelZh: '查看购课单',
      actionLabelEn: 'View order',
      actionTargetRoute: '/admin/orders',
      targetEntityType: 'COURSE_ORDER',
      targetEntityId: 'ord_00000001',
      createdAt: now,
      readStateUpdatedAt: null,
      primaryLanguage: 'zh',
      orderedParagraphs: [
        'BobL6 每周四 19:00 固定位即将进入下一教学周期，请提醒家长完成续费。',
        'BobL6 Thu 19:00 fixed slot is entering the next cycle.',
      ],
    },
    {
      id: 'ntf_neutral_1',
      recipientAccountId: 'acc_adm_pri1',
      businessView: 'ADMIN',
      controlledTag: 'PAYOUT_NOTICE',
      cardSurface: 'NEUTRAL',
      readStatus: 'READ',
      titleZh: '周度课酬单已生成',
      titleEn: 'Weekly Salary Report Ready',
      summaryZh: '2026-11-23 至 2026-11-29 课酬单已归档',
      summaryEn: 'Salary report for 2026-11-23 to 2026-11-29 is ready',
      bodyZh: '本期周度教师课酬单已由系统自动生成，可在财务中心查看明细。',
      bodyEn: 'Weekly teacher salary report has been generated automatically.',
      actionLabelZh: null,
      actionLabelEn: null,
      actionTargetRoute: null,
      targetEntityType: null,
      targetEntityId: null,
      createdAt: now,
      readStateUpdatedAt: now,
      primaryLanguage: 'zh',
      orderedParagraphs: [
        '本期周度教师课酬单已由系统自动生成，可在财务中心查看明细。',
        'Weekly teacher salary report has been generated automatically.',
      ],
    },
  ];
}

const ADMIN_BADGES: MockBadgePayload = {
  notificationBell: { unreadTotal: 2 },
  homeNotices: {
    parentUrgentCard: null,
    teacherScheduleNotice: null,
  },
  opsBadges: {
    dailyDispatch: false,
    courseOrders: false,
    refundOrders: false,
    monitorTransferSubmit: false,
    adminTransferAudit: false,
    weeklySettlements: false,
    abnormalRollback: false,
  },
  serverTime: '2026-12-01T08:00:00.000Z',
};

async function setupNotificationsMocks(page: Page) {
  const ctx = buildContextForRole('permanentAdmin');
  await seedDreamSession(page, ctx);

  let items = buildInitialNotifications();
  const readRequests: string[] = [];
  const unreadRequests: string[] = [];
  const readAllPayloads: Array<{ confirmUrgentRed?: boolean }> = [];

  await page.route('**/api/dream/v1/notifications**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname;
    const method = req.method();

    if (pathname === '/api/dream/v1/notifications' && method === 'GET') {
      const filter = url.searchParams.get('filter') ?? 'ALL';
      const unreadItems = items.filter((i) => i.readStatus === 'UNREAD');
      const urgentUnread = unreadItems.filter((i) => i.cardSurface === 'URGENT_RED');
      const filtered = filter === 'UNREAD' ? unreadItems : items;

      return fulfillJson(route, 200, {
        success: true,
        data: {
          items: filtered,
          total: filtered.length,
          page: 1,
          pageSize: 20,
          unreadCount: unreadItems.length,
          urgentRedUnreadCount: urgentUnread.length,
          hasUnreadUrgentRed: urgentUnread.length > 0,
        },
      });
    }

    if (pathname === '/api/dream/v1/notifications/read-all' && method === 'POST') {
      const body = req.postDataJSON() as { confirmUrgentRed?: boolean };
      readAllPayloads.push(body);
      const now = new Date().toISOString();
      let updatedCount = 0;
      items = items.map((item) => {
        if (item.readStatus === 'UNREAD') {
          updatedCount += 1;
          return { ...item, readStatus: 'READ', readStateUpdatedAt: now };
        }
        return item;
      });
      return fulfillJson(route, 200, {
        success: true,
        data: { updatedCount },
      });
    }

    const readMatch = pathname.match(/^\/api\/dream\/v1\/notifications\/([^/]+)\/read$/);
    if (readMatch && method === 'POST') {
      const id = decodeURIComponent(readMatch[1]);
      readRequests.push(id);
      const now = new Date().toISOString();
      items = items.map((item) =>
        item.id === id ? { ...item, readStatus: 'READ', readStateUpdatedAt: now } : item
      );
      const updated = items.find((i) => i.id === id);
      return fulfillJson(route, 200, { success: true, data: updated });
    }

    const unreadMatch = pathname.match(/^\/api\/dream\/v1\/notifications\/([^/]+)\/unread$/);
    if (unreadMatch && method === 'POST') {
      const id = decodeURIComponent(unreadMatch[1]);
      unreadRequests.push(id);
      items = items.map((item) =>
        item.id === id ? { ...item, readStatus: 'UNREAD', readStateUpdatedAt: null } : item
      );
      const updated = items.find((i) => i.id === id);
      return fulfillJson(route, 200, { success: true, data: updated });
    }

    return route.fallback();
  });

  await setupWaveABaseRoutes(page, ctx, ADMIN_BADGES);

  return { readRequests, unreadRequests, readAllPayloads };
}

test.describe('Wave B M4 Notifications Center E2E', () => {
  test('renders 3 semantic surfaces, handles read/unread toggles, and confirms mark-all-read with urgent red modal', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const tracker = await setupNotificationsMocks(page);
    await page.goto('/notifications');

    // 1. Verify all 3 semantic surfaces render
    const urgentCard = page.getByTestId('notification-card-ntf_urgent_1');
    const warningCard = page.getByTestId('notification-card-ntf_warning_1');
    const neutralCard = page.getByTestId('notification-card-ntf_neutral_1');

    await expect(urgentCard).toBeVisible();
    await expect(warningCard).toBeVisible();
    await expect(neutralCard).toBeVisible();

    await expect(urgentCard).toHaveClass(/border-l-rose-600/);
    await expect(urgentCard.getByRole('img', { name: '紧急提醒' })).toBeVisible();

    await expect(warningCard).toHaveClass(/border-amber-300/);
    await expect(warningCard.getByRole('img', { name: '重要提醒' })).toBeVisible();
    await expect(warningCard.getByText('待处理')).toBeVisible();

    await expect(neutralCard).toHaveClass(/border-slate-300/);
    await expect(neutralCard.getByRole('img', { name: '常规消息' })).toBeVisible();

    // 2. Click unread WARNING_YELLOW card -> expands body & triggers POST .../read
    const readResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/dream/v1/notifications/ntf_warning_1/read') &&
        res.request().method() === 'POST'
    );
    await warningCard.click();
    await expect(warningCard).toHaveAttribute('aria-expanded', 'true');
    await expect(
      warningCard.getByText('BobL6 每周四 19:00 固定位即将进入下一教学周期，请提醒家长完成续费。')
    ).toBeVisible();

    const readRes = await readResponsePromise;
    expect(readRes.status()).toBe(200);
    expect(tracker.readRequests).toContain('ntf_warning_1');

    // 3. Expand READ card (NEUTRAL) and click [ 标为未读 ] -> triggers POST .../unread
    await neutralCard.click();
    await expect(neutralCard).toHaveAttribute('aria-expanded', 'true');

    const unreadBtn = neutralCard.getByTestId('mark-unread-btn');
    await expect(unreadBtn).toBeVisible();

    const unreadResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/dream/v1/notifications/ntf_neutral_1/unread') &&
        res.request().method() === 'POST'
    );
    await unreadBtn.click();
    const unreadRes = await unreadResponsePromise;
    expect(unreadRes.status()).toBe(200);
    expect(tracker.unreadRequests).toContain('ntf_neutral_1');
    await expect(neutralCard).toHaveAttribute('aria-expanded', 'false');

    // 4. Click [ 全部标为已读 ] when unread URGENT_RED exists -> opens DreamModal & confirms with confirmUrgentRed: true
    await page.getByTestId('mark-all-read-btn').click();

    await expect(page.getByText('全部标为已读？')).toBeVisible();
    await expect(page.getByText(/当前尚有 1 条浅红紧急提醒尚未展开查看/)).toBeVisible();

    const readAllResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/dream/v1/notifications/read-all') &&
        res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: '确认全部已读' }).click();
    const readAllRes = await readAllResponsePromise;
    expect(readAllRes.status()).toBe(200);
    expect(tracker.readAllPayloads).toEqual([{ confirmUrgentRed: true }]);

    await expect(page.getByTestId('mark-all-read-btn')).toBeDisabled();
    expect(pageErrors).toEqual([]);
  });
});
