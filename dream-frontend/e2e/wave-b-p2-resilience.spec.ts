/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test } from '@playwright/test';
import {
  buildContextForRole,
  fulfillJson,
  seedDreamSession,
  setupWaveABaseRoutes,
  type MockBadgePayload,
} from './helpers/waveAFixtures';

test.use({ viewport: { width: 390, height: 812 } });

const QUIET_BADGES: MockBadgePayload = {
  notificationBell: { unreadTotal: 0 },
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
  serverTime: '2026-12-01T01:00:00.000Z',
};

test.describe('Wave B P2 Resilience: 500 Degradation & Empty States', () => {
  test('Orders list /admin/orders renders empty state and survives 500 API failure without pageerror', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const ctx = buildContextForRole('permanentAdmin');
    await seedDreamSession(page, ctx);
    await setupWaveABaseRoutes(page, ctx, QUIET_BADGES);

    await page.route('**/api/dream/v1/admin/students**', (route) =>
      fulfillJson(route, 200, { success: true, data: [] })
    );
    await page.route('**/api/dream/v1/classes**', (route) =>
      fulfillJson(route, 200, { success: true, data: [] })
    );
    await page.route('**/api/dream/v1/teachers/public**', (route) =>
      fulfillJson(route, 200, { success: true, data: [] })
    );
    await page.route('**/api/dream/v1/admin/price-tiers**', (route) =>
      fulfillJson(route, 200, { success: true, data: [] })
    );
    await page.route('**/api/dream/v1/admin/monitors**', (route) =>
      fulfillJson(route, 200, { success: true, data: [] })
    );

    let mode: 'empty' | 'error' = 'empty';
    await page.route('**/api/dream/v1/orders**', (route) => {
      if (route.request().resourceType() === 'document') {
        return route.fallback();
      }
      if (mode === 'error') {
        return fulfillJson(route, 500, {
          success: false,
          error: { code: 'INTERNAL_ERROR', message: 'Orders service unavailable' },
        });
      }
      return fulfillJson(route, 200, {
        success: true,
        data: { items: [], limit: 100, offset: 0 },
      });
    });

    await page.goto('/admin/orders');
    await expect(page.getByRole('button', { name: '新建购课单' })).toBeVisible();
    await expect(page.getByText('加载中...')).toHaveCount(0);

    mode = 'error';
    await page.reload();
    await expect(page.getByRole('button', { name: '新建购课单' })).toBeVisible();
    await expect(page.getByText('加载中...')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('Calendar /calendar survives 500 error on teacher-week without uncaught pageerror', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const ctx = buildContextForRole('permanentAdmin');
    await seedDreamSession(page, ctx);
    await setupWaveABaseRoutes(page, ctx, QUIET_BADGES);

    await page.route('**/api/dream/v1/admin/teachers**', (route) =>
      fulfillJson(route, 200, {
        success: true,
        data: [{ id: 'tch_00000001', displayName: 'Teacher Emma', status: 'ACTIVE' }],
      })
    );
    await page.route('**/api/dream/v1/admin/students**', (route) =>
      fulfillJson(route, 200, { success: true, data: [] })
    );
    await page.route('**/api/dream/v1/classes**', (route) =>
      fulfillJson(route, 200, { success: true, data: [] })
    );
    await page.route('**/api/dream/v1/admin/monitors**', (route) =>
      fulfillJson(route, 200, { success: true, data: [] })
    );
    await page.route('**/api/dream/v1/calendar/teacher-week**', (route) =>
      fulfillJson(route, 500, {
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Calendar backend down' },
      })
    );

    await page.goto('/calendar');
    await expect(page.getByRole('heading', { name: /周度课表|Weekly Schedule/i })).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('Notifications /notifications renders empty state and survives 500 error cleanly', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const ctx = buildContextForRole('permanentAdmin');
    await seedDreamSession(page, ctx);
    await setupWaveABaseRoutes(page, ctx, QUIET_BADGES);

    let mode: 'empty' | 'error' = 'empty';
    await page.route('**/api/dream/v1/notifications**', (route) => {
      if (route.request().resourceType() === 'document') {
        return route.fallback();
      }
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/unread-count')) {
        return fulfillJson(route, 200, { unreadCount: 0, unreadTotal: 0 });
      }
      if (mode === 'error') {
        return fulfillJson(route, 500, {
          success: false,
          error: { code: 'INTERNAL_ERROR', message: 'Notification service error' },
        });
      }
      return fulfillJson(route, 200, {
        items: [],
        nextCursor: null,
        hasMore: false,
      });
    });

    await page.goto('/notifications');
    await expect(page.getByRole('heading', { name: /消息|通知|Notifications/i })).toBeVisible();

    mode = 'error';
    await page.reload();
    await expect(page.getByRole('heading', { name: /消息|通知|Notifications/i })).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('Salary reports /finance/salary-reports renders empty state and survives 500 error cleanly', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const ctx = buildContextForRole('permanentAdmin');
    await seedDreamSession(page, ctx);
    await setupWaveABaseRoutes(page, ctx, QUIET_BADGES);

    let mode: 'empty' | 'error' = 'empty';
    await page.route('**/api/dream/v1/finance/salary-reports**', (route) => {
      if (route.request().resourceType() === 'document') {
        return route.continue();
      }
      if (mode === 'error') {
        return fulfillJson(route, 500, {
          success: false,
          error: { code: 'INTERNAL_ERROR', message: 'Finance service down' },
        });
      }
      return fulfillJson(route, 200, {
        reports: [],
        total: 0,
      });
    });

    await page.goto('/finance/salary-reports');
    await expect(page.getByText('加载中...')).toHaveCount(0);

    mode = 'error';
    await page.reload();
    await expect(page.getByText('加载中...')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
});
