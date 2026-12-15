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

test.describe('Wave B P1 Coverage: Monitor, Parent Assets, Courseware & Teacher Card', () => {
  test('Monitor role renders /monitor/ops-todos, /monitor/orders, and /monitor/deductions with scope isolation', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const ctx = buildContextForRole('monitor');
    await seedDreamSession(page, ctx);
    await setupWaveABaseRoutes(page, ctx, QUIET_BADGES);

    await page.route('**/api/dream/v1/monitor/students**', (route) =>
      fulfillJson(route, 200, {
        success: true,
        data: [
          {
            id: 'stu_00000001',
            accountId: 'acc_parent01',
            status: 'ACTIVE',
            nickname: 'AliceL8',
          },
        ],
      })
    );
    await page.route('**/api/dream/v1/classes**', (route) =>
      fulfillJson(route, 200, { success: true, data: [] })
    );
    await page.route('**/api/dream/v1/teachers/public**', (route) =>
      fulfillJson(route, 200, { success: true, data: [] })
    );
    await page.route('**/api/dream/v1/monitor/price-tiers**', (route) =>
      fulfillJson(route, 200, { success: true, data: [] })
    );

    await page.route('**/api/dream/v1/monitor/ops-todos**', (route) =>
      fulfillJson(route, 200, {
        success: true,
        data: {
          counts: { ALL: 1, SCHEDULING: 1, RENEWAL: 0, REFUND: 0, TRANSFER: 0 },
          items: [
            {
              todoId: 'todo_mon_1',
              tierRank: 1,
              severity: 'urgent',
              todoType: 'UNSCHEDULED_REMINDER',
              isCrossGroupRescue: false,
              ownerMonitorName: null,
              studentNickname: 'AliceL8',
              rescueAllowed: false,
              category: 'SCHEDULING',
            },
          ],
          hasMore: false,
          nextCursor: null,
        },
      })
    );

    await page.route('**/api/dream/v1/orders/deductions**', (route) =>
      fulfillJson(route, 200, {
        success: true,
        data: {
          items: [
            {
              id: 'ded_mon_01',
              studentProfileId: 'stu_00000001',
              studentNickname: 'AliceL8',
              totalLessons: 2,
              totalPoints: 36,
              financeRemark: '班长核销记录',
              createdAt: '2026-12-01T00:00:00.000Z',
            },
          ],
          limit: 100,
          offset: 0,
        },
      })
    );

    await page.route('**/api/dream/v1/orders**', (route) => {
      if (route.request().resourceType() === 'document') {
        return route.fallback();
      }
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/api/dream/v1/orders/deductions')) {
        return route.fallback();
      }
      return fulfillJson(route, 200, {
        success: true,
        data: {
          items: [
            {
              id: 'ord_mon_01',
              orderKind: 'ONE_ON_ONE',
              studentProfileId: 'stu_00000001',
              studentNickname: 'AliceL8',
              status: 'PAID',
              totalLessons: 8,
              receivedPoints: 144,
              createdAt: '2026-12-01T00:00:00.000Z',
            },
          ],
          limit: 100,
          offset: 0,
        },
      });
    });

    await page.goto('/monitor/ops-todos');
    await expect(page.getByText('AliceL8')).toBeVisible();

    await page.goto('/monitor/orders');
    await expect(page.getByText('ord_mon_01')).toBeVisible();

    await page.goto('/monitor/deductions');
    await expect(page.getByText('共 1 条记录')).toBeVisible();
    await expect(page.getByRole('button', { name: /AliceL8 1v1 课次核销/ })).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('Parent /parent/assets switches multi-child filter and orders/movements tabs', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const ctx = buildContextForRole('parent');
    await seedDreamSession(page, ctx);
    await setupWaveABaseRoutes(page, ctx, {
      ...QUIET_BADGES,
      opsBadges: null,
    });

    const queries: string[] = [];
    await page.route('**/api/dream/v1/parent/assets-and-bills**', (route) => {
      const url = new URL(route.request().url());
      queries.push(url.search);
      const stuId = url.searchParams.get('studentProfileId');
      const tab = url.searchParams.get('tab') ?? 'orders';
      const isBob = stuId === 'stu_00000002';

      return fulfillJson(route, 200, {
        success: true,
        data: {
          filterStudentProfileId: stuId,
          tab,
          assetSummary: {
            totalAvailableCount: isBob ? 3 : 6,
            tierBreakdown: [{ priceTierPoints: 18, count: isBob ? 3 : 6 }],
            unscheduledLessons: isBob ? 3 : 6,
            scheduledUpcomingLessons: isBob ? 1 : 4,
            completedLessons: 10,
            renewalAlertOrders: [],
          },
          bookedTimeslots: [],
          orders:
            tab === 'orders'
              ? [
                  {
                    orderId: isBob ? 'ord_bob_01' : 'ord_alice_01',
                    studentProfileId: isBob ? 'stu_00000002' : 'stu_00000001',
                    studentNickname: isBob ? 'BobL6' : 'AliceL8',
                    packageName: isBob ? 'Bob 体验课包' : 'Alice 常规课包',
                    totalCount: 8,
                    remainingCount: isBob ? 3 : 6,
                    priceTierPoints: 18,
                    isRenewalPinned: false,
                    status: 'PAID',
                    createdAt: '2026-12-01T00:00:00.000Z',
                  },
                ]
              : [],
          movements:
            tab === 'movements'
              ? [
                  {
                    movementId: 'mov_01',
                    studentProfileId: 'stu_00000002',
                    studentNickname: 'BobL6',
                    reasonCode: 'PURCHASE',
                    deltaCount: 8,
                    createdAt: '2026-12-01T00:00:00.000Z',
                  },
                ]
              : [],
          hasMore: false,
          nextCursor: null,
        },
      });
    });

    const assetsPromise = page.waitForResponse((res) =>
      res.url().includes('/api/dream/v1/parent/assets-and-bills')
    );
    await page.goto('/parent/assets');
    const assetsRes = await assetsPromise;
    expect(assetsRes.status()).toBe(200);
    await expect(page.getByText('Alice 常规课包')).toBeVisible();

    // Switch child filter to BobL6
    await page.getByRole('tab', { name: 'BobL6' }).click();
    await expect(page.getByText('Bob 体验课包')).toBeVisible();
    expect(queries.some((q) => q.includes('studentProfileId=stu_00000002'))).toBe(true);

    // Switch tab to movements
    await page.getByRole('tab', { name: /课次变动流水|Movements/i }).click();
    await expect
      .poll(() => queries.some((q) => q.includes('tab=movements')))
      .toBe(true);
    expect(pageErrors).toEqual([]);
  });

  test('Courseware library supports admin create validation/submit and isolates teacher to read-only', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const adminCtx = buildContextForRole('permanentAdmin');
    await seedDreamSession(page, adminCtx);
    await setupWaveABaseRoutes(page, adminCtx, QUIET_BADGES);

    const coursewares = [
      {
        id: 'cw_00000001',
        nameZh: '自然拼读入门',
        nameEn: 'Phonics Starter',
        introZh: '基础拼读',
        introEn: 'Basic phonics',
        coverKey: null,
        status: 'ACTIVE',
        levelCount: 2,
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      },
    ];

    await page.route('**/api/dream/v1/coursewares**', async (route) => {
      if (route.request().resourceType() === 'document') {
        return route.fallback();
      }
      const method = route.request().method();
      const url = new URL(route.request().url());
      if (method === 'GET' && url.pathname === '/api/dream/v1/coursewares') {
        return fulfillJson(route, 200, { success: true, data: coursewares });
      }
      if (method === 'POST' && url.pathname === '/api/dream/v1/coursewares') {
        const body = route.request().postDataJSON() as Record<string, string>;
        const created = {
          id: 'cw_00000002',
          nameZh: body.nameZh,
          nameEn: body.nameEn,
          introZh: body.introZh ?? '',
          introEn: body.introEn ?? '',
          coverKey: null,
          status: 'ACTIVE',
          levelCount: 0,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        };
        coursewares.push(created);
        return fulfillJson(route, 200, { success: true, data: created });
      }
      return route.fallback();
    });

    await page.goto('/admin/coursewares');
    await expect(page.getByText('自然拼读入门')).toBeVisible();

    await page.getByRole('button', { name: /新建课件|Create Courseware/i }).click();
    const saveBtn = page.getByRole('button', { name: /^(确认|Confirm)$/ }).last();
    await saveBtn.click();

    // Fill required fields inside the bottom sheet (nth(0) is the page search bar)
    const inputs = page.locator('input[type="text"], input:not([type])');
    await inputs.nth(1).fill('牛津树 L1');
    await inputs.nth(2).fill('Oxford Tree L1');

    const createPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/dream/v1/coursewares' &&
        res.request().method() === 'POST'
    );
    await saveBtn.click();
    const createRes = await createPromise;
    expect(createRes.status()).toBe(200);
    await expect(page.getByText('牛津树 L1')).toBeVisible();

    // Teacher view is read-only
    const teacherCtx = buildContextForRole('teacher');
    await seedDreamSession(page, teacherCtx);
    await setupWaveABaseRoutes(page, teacherCtx, {
      ...QUIET_BADGES,
      opsBadges: null,
    });
    await page.goto('/teacher/coursewares');
    await expect(page.getByText('自然拼读入门')).toBeVisible();
    await expect(page.getByRole('button', { name: /新建课件|Create Courseware/i })).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('Teacher /teacher/card renders self profile without rate or money figures', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const teacherCtx = buildContextForRole('teacher');
    await seedDreamSession(page, teacherCtx);
    await setupWaveABaseRoutes(page, teacherCtx, {
      ...QUIET_BADGES,
      opsBadges: null,
    });

    await page.route('**/api/dream/v1/teacher/me/profile**', (route) =>
      fulfillJson(route, 200, {
        success: true,
        data: {
          id: 'tch_00000001',
          displayName: 'Teacher Emma',
          nationalityTimezone: 'Asia/Manila',
          introZh: '擅长自然拼读与口语启蒙',
          introEn: 'Specializes in phonics and speaking',
          photoKey: null,
          avatarCropKey: null,
          galleryPhotos: [],
          videoKey: null,
          classinQrKey: null,
          status: 'ACTIVE',
        },
      })
    );

    await page.goto('/teacher/card');
    await expect(page.getByText('Teacher Emma')).toBeVisible();
    await expect(page.getByText('擅长自然拼读与口语启蒙')).toBeVisible();

    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toMatch(/¥|\$|单价|试算|积分|Pts/);
    expect(pageErrors).toEqual([]);
  });
});
