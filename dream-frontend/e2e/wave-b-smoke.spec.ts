/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test, type Page } from '@playwright/test';
import {
  buildContextForRole,
  seedDreamSession,
  setupWaveABaseRoutes,
  type MockBadgePayload,
} from './helpers/waveAFixtures';

test.use({ viewport: { width: 390, height: 812 } });

const ADMIN_BADGES: MockBadgePayload = {
  notificationBell: { unreadTotal: 2 },
  homeNotices: {
    parentUrgentCard: null,
    teacherScheduleNotice: null,
  },
  opsBadges: {
    dailyDispatch: true,
    courseOrders: true,
    refundOrders: false,
    monitorTransferSubmit: false,
    adminTransferAudit: true,
    weeklySettlements: true,
    abnormalRollback: false,
  },
  serverTime: '2026-12-01T01:00:00.000Z',
};

async function setupAdminMocks(page: Page): Promise<void> {
  const ctx = buildContextForRole('permanentAdmin');
  await seedDreamSession(page, ctx);

  await setupWaveABaseRoutes(page, ctx, ADMIN_BADGES);

  // Register Wave B mocks AFTER setupWaveABaseRoutes (Playwright evaluates routes in LIFO order)
  await page.route('**/api/dream/v1/orders**', (route) =>
    route.fulfill({ status: 200, json: { success: true, data: { items: [], total: 0 } } })
  );
  await page.route('**/api/dream/v1/calendar/**', (route) =>
    route.fulfill({
      status: 200,
      json: {
        success: true,
        data: {
          teacherId: 'tch_00000001',
          teacherName: 'David',
          weekStartDate: '2026-11-30',
          weekEndDate: '2026-12-06',
          timeSlots: ['08:00', '08:30', '09:00'],
          foldedGaps: [],
          days: [
            '2026-11-30',
            '2026-12-01',
            '2026-12-02',
            '2026-12-03',
            '2026-12-04',
            '2026-12-05',
            '2026-12-06',
          ].map((date) => ({ date, cells: {} })),
          bookedCount: 0,
          openCount: 3,
        },
      },
    })
  );
  await page.route('**/api/dream/v1/staff/teachers**', (route) =>
    route.fulfill({
      status: 200,
      json: {
        success: true,
        data: { items: [{ id: 'tch_00000001', displayName: 'David', status: 'ACTIVE' }] },
      },
    })
  );
  await page.route('**/api/dream/v1/notifications**', (route) =>
    route.fulfill({
      status: 200,
      json: {
        success: true,
        data: { items: [], total: 0, unreadCount: 0, hasUnreadUrgentRed: false },
      },
    })
  );
  await page.route('**/api/dream/v1/finance/**', (route) => {
    if (!['xhr', 'fetch'].includes(route.request().resourceType())) return route.continue();
    return route.fulfill({ status: 200, json: { success: true, orders: [], reports: [], data: { orders: [], reports: [] } } });
  });
  await page.route('**/api/dream/v1/workspace/admin/ops-todos**', (route) =>
    route.fulfill({
      status: 200,
      json: { success: true, data: { items: [], nextCursor: null, hasMore: false } },
    })
  );
}

test.describe('Wave B Navigation, Icons & Smoke E2E', () => {
  test('Admin Home renders all Diamond Grid icons with non-zero size', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await setupAdminMocks(page);
    await page.goto('/admin/home');

    const iconButtons = page.locator('section button');
    await expect(iconButtons.first()).toBeVisible();

    const svgs = page.locator('section button svg');
    const svgCount = await svgs.count();
    expect(svgCount).toBeGreaterThanOrEqual(8);

    for (let i = 0; i < svgCount; i += 1) {
      const box = await svgs.nth(i).boundingBox();
      expect(box, `SVG #${i} should have non-zero bounding box`).not.toBeNull();
      expect(box!.width).toBeGreaterThan(0);
      expect(box!.height).toBeGreaterThan(0);
    }

    expect(pageErrors).toEqual([]);
  });

  test('Tab 3 Ops Center displays 8 quick tiles and navigates to Orders create page', async ({ page }) => {
    await setupAdminMocks(page);
    await page.goto('/admin/ops-todos');

    const tileSvgs = page.locator('section button svg');
    await expect(tileSvgs).toHaveCount(8);
    for (let i = 0; i < 8; i += 1) {
      const box = await tileSvgs.nth(i).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThan(0);
      expect(box!.height).toBeGreaterThan(0);
    }

    await page.locator('section button').first().click();
    await expect(page).toHaveURL(/\/admin\/orders/);
  });

  test('Tab 2 Schedule renders CalendarView instead of comingSoon placeholder', async ({ page }) => {
    await setupAdminMocks(page);
    await page.goto('/admin/schedule');

    await expect(page.locator('#app')).toBeVisible();
    await expect(page.getByText(/coming soon|即将上线/i)).toHaveCount(0);
    await expect(page.getByText(/上一轮|Prev Cycle/i)).toBeVisible();
  });

  test('Notifications and Finance routes render without runtime errors', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await setupAdminMocks(page);
    for (const path of ['/notifications', '/finance/transfer-orders', '/finance/salary-reports']) {
      await page.goto(path);
      await expect(page.locator('#app')).toBeVisible();
      await expect(page).toHaveURL(new RegExp(path));
    }

    expect(pageErrors).toEqual([]);
  });
});
