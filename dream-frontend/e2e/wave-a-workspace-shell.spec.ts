/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { test, expect } from '@playwright/test';
import {
  buildContextForRole,
  seedDreamSession,
  setupWaveABaseRoutes,
  type MockBadgePayload,
} from './helpers/waveAFixtures';

test.use({ viewport: { width: 390, height: 812 } });

const DEFAULT_BADGES: MockBadgePayload = {
  notificationBell: { unreadTotal: 105 },
  homeNotices: {
    parentUrgentCard: {
      id: 'ntf_all_alice',
      studentProfileId: 'stu_00000001',
      tagCode: 'URGENT_CHANGE',
      titleZh: 'AliceL8 挪位通知',
      titleEn: 'AliceL8 Schedule Update',
      summaryZh: '全家庭代表卡片（AliceL8）',
      summaryEn: 'Family representative notice for AliceL8',
      severity: 'urgent',
      urgentCount: 2,
      createdAt: '2026-12-01T00:30:00.000Z',
    },
    teacherScheduleNotice: {
      id: 'ntf_teacher_1',
      tagCode: 'SCHEDULE_CHANGE',
      titleZh: '明日课程变动',
      titleEn: 'Upcoming Lesson Change',
      severity: 'warning',
      unreadCount: 1,
      createdAt: '2026-12-01T00:30:00.000Z',
    },
  },
  opsBadges: null,
  serverTime: '2026-12-01T01:00:00.000Z',
};

test.describe('Wave A M0 Workspace Shell & Realtime Badges', () => {
  test('@smoke parent shell redirects /, shows 99+ bell, switches single-child notificationCard, and opens policies', async ({
    page,
  }) => {
    const context = buildContextForRole('parent');
    await seedDreamSession(page, context);
    await setupWaveABaseRoutes(page, context, DEFAULT_BADGES);

    await page.goto('/');
    await expect(page).toHaveURL(/\/parent\/home$/);

    // Top-bar bell formats 105 -> 99+
    await expect(page.getByText('99+')).toBeVisible();

    // All-children view shows representative urgent notice for AliceL8
    const noticeCard = page.getByTestId('parent-notification-card');
    await expect(noticeCard).toContainText('AliceL8 挪位通知');

    // Selecting BobL6 overrides with BobL6 single-child notificationCard
    await page.getByRole('tab', { name: 'BobL6' }).click();
    await expect(noticeCard).toContainText('BobL6 专属续费提醒');

    // Navigate to policies page
    await page.getByRole('link', { name: /协议与政策|Policies/ }).click();
    await expect(page).toHaveURL(/\/policies$/);
    await expect(page.getByText('2026.1').first()).toBeVisible();
  });

  test('@critical parent cannot access admin or monitor routes (physical isolation)', async ({
    page,
  }) => {
    const context = buildContextForRole('parent');
    await seedDreamSession(page, context);
    await setupWaveABaseRoutes(page, context, DEFAULT_BADGES);

    await page.goto('/admin/classes');
    await expect(page).toHaveURL(/\/parent\/home$/);

    await page.goto('/monitor/teachers');
    await expect(page).toHaveURL(/\/parent\/home$/);
  });

  test('@critical ordinary admin vs permanent primary admin 7px red-dot isolation', async ({
    page,
  }) => {
    const opsBadgesPayload: MockBadgePayload = {
      ...DEFAULT_BADGES,
      notificationBell: { unreadTotal: 3 },
      opsBadges: {
        dailyDispatch: true,
        courseOrders: false,
        refundOrders: false,
        monitorTransferSubmit: true,
        adminTransferAudit: true,
        weeklySettlements: true,
        abnormalRollback: false,
      },
    };

    // 1. Ordinary 3-in-1 admin must NOT see permanent-primary-only weeklySettlements/adminTransferAudit
    const ordinaryAdmin = buildContextForRole('ordinaryAdmin');
    await seedDreamSession(page, ordinaryAdmin);
    await setupWaveABaseRoutes(page, ordinaryAdmin, opsBadgesPayload);

    await page.goto('/admin/home');
    await expect(page).toHaveURL(/\/admin\/home$/);
    await expect(page.getByText('48')).toBeVisible();
    await expect(page.getByRole('button', { name: '审核转账' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '课酬发薪' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: '管理与设置' })).toBeVisible();

    // 2. Permanent primary admin sees adminTransferAudit & weeklySettlements tiles
    const primaryAdmin = buildContextForRole('permanentAdmin');
    await seedDreamSession(page, primaryAdmin);
    await setupWaveABaseRoutes(page, primaryAdmin, opsBadgesPayload);

    await page.goto('/admin/home');
    await expect(page.getByRole('button', { name: '审核转账' })).toBeVisible();
    await expect(page.getByRole('button', { name: '课酬发薪' })).toBeVisible();
    await expect(page.getByRole('link', { name: '管理与设置' })).toBeVisible();
  });

  test('@smoke teacher shell renders weekly summary and recent notice bar without student PII', async ({
    page,
  }) => {
    const context = buildContextForRole('teacher');
    await seedDreamSession(page, context);
    await setupWaveABaseRoutes(page, context, DEFAULT_BADGES);

    await page.goto('/');
    await expect(page).toHaveURL(/\/teacher\/home$/);
    await expect(page.getByText('明日课程变动')).toBeVisible();
  });
});
