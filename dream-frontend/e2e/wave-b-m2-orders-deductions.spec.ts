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

interface MockOrder {
  id: string;
  orderKind: 'ONE_ON_ONE' | 'GROUP';
  source: 'MANUAL' | 'AUTO_RENEWAL' | 'QUICK_BOOKING';
  status: 'PENDING_CONFIRM' | 'PAID' | 'CANCELLED';
  studentProfileId: string | null;
  parentAccountId: string | null;
  classId: string | null;
  holderAccountId: string;
  intendedTeacherProfileId: string | null;
  hasExtraPrepFee: boolean;
  totalLessons: number;
  expectedPoints: number | null;
  receivedPoints: number;
  forceSubmitReason: string | null;
  cancelReason: string | null;
  negotiationStatus: null;
  negotiationTags: null;
  negotiationNote: null;
  hasProof: boolean;
  renewalCycleStart: null;
  renewalTargetKey: null;
  overdueCancelAt: null;
  holdSkipReason: null;
  linkedDissolvedClassId: null;
  businessRemark: string | null;
  editVersion: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

interface MockDeduction {
  id: string;
  deductionKind: 'ONE_ON_ONE_MANUAL' | 'GROUP_CLASS_DISSOLVE';
  studentProfileId: string | null;
  classId: string | null;
  sourceTag: string | null;
  totalLessons: number;
  totalPoints: number;
  financeRemark: string;
  operatorAccountId: string;
  isAdminFallback: boolean;
  createdAt: string;
  updatedAt: string;
}

const ADMIN_BADGES: MockBadgePayload = {
  notificationBell: { unreadTotal: 0 },
  homeNotices: {
    parentUrgentCard: null,
    teacherScheduleNotice: null,
  },
  opsBadges: {
    dailyDispatch: false,
    courseOrders: true,
    refundOrders: false,
    monitorTransferSubmit: false,
    adminTransferAudit: false,
    weeklySettlements: false,
    abnormalRollback: false,
  },
  serverTime: '2026-12-01T08:00:00.000Z',
};

const PARENT_BADGES: MockBadgePayload = {
  notificationBell: { unreadTotal: 0 },
  homeNotices: {
    parentUrgentCard: null,
    teacherScheduleNotice: null,
  },
  opsBadges: null,
  serverTime: '2026-12-01T08:00:00.000Z',
};

function makeOrder(overrides: Partial<MockOrder> = {}): MockOrder {
  const now = '2026-12-01T08:00:00.000Z';
  return {
    id: 'ord_00000001',
    orderKind: 'ONE_ON_ONE',
    source: 'MANUAL',
    status: 'PENDING_CONFIRM',
    studentProfileId: 'stu_00000001',
    parentAccountId: 'acc_parent01',
    classId: null,
    holderAccountId: 'acc_adm_pri1',
    intendedTeacherProfileId: 'tch_00000001',
    hasExtraPrepFee: false,
    totalLessons: 8,
    expectedPoints: 144,
    receivedPoints: 144,
    forceSubmitReason: null,
    cancelReason: null,
    negotiationStatus: null,
    negotiationTags: null,
    negotiationNote: null,
    hasProof: false,
    renewalCycleStart: null,
    renewalTargetKey: null,
    overdueCancelAt: null,
    holdSkipReason: null,
    linkedDissolvedClassId: null,
    businessRemark: null,
    editVersion: 1,
    createdBy: 'acc_adm_pri1',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

async function setupAdminOrdersAndDeductionsMocks(page: Page) {
  const ctx = buildContextForRole('permanentAdmin');
  await seedDreamSession(page, ctx);

  const orders: MockOrder[] = [
    makeOrder({
      id: 'ord_existing_1',
      status: 'PAID',
      totalLessons: 4,
      expectedPoints: 72,
      receivedPoints: 72,
    }),
  ];

  const deductions: MockDeduction[] = [];
  const createdOrderPayloads: Array<Record<string, unknown>> = [];
  const confirmedOrderIds: string[] = [];
  const previewPayloads: Array<{ studentProfileId: string }> = [];
  const createdDeductionPayloads: Array<Record<string, unknown>> = [];

  // Reference data mocks for Admin
  await page.route('**/api/dream/v1/admin/students**', (route) =>
    fulfillJson(route, 200, {
      success: true,
      data: [
        {
          id: 'stu_00000001',
          accountId: 'acc_parent01',
          status: 'ACTIVE',
          archiveReasonType: null,
          realName: '小艾',
          englishName: 'Alice',
          surnameInitial: 'L',
          nicknameSuffix: '',
          age: 8,
          nickname: 'AliceL8',
          gender: 'undisclosed',
          birthDate: null,
          avatarKey: null,
          preferredCourseTypeIds: [],
          preferredScheduleSlots: [],
          studentNote: '',
          noteVersion: 1,
          schedulePrefVersion: 1,
          claimedAt: null,
          archivedAt: null,
          reactivatedAt: null,
          reactivateCount: 0,
          createdAt: '2026-11-01T00:00:00.000Z',
          updatedAt: '2026-11-01T00:00:00.000Z',
        },
      ],
    })
  );

  await page.route('**/api/dream/v1/classes**', (route) =>
    fulfillJson(route, 200, { success: true, data: [] })
  );

  await page.route('**/api/dream/v1/teachers/public**', (route) =>
    fulfillJson(route, 200, {
      success: true,
      data: [{ id: 'tch_00000001', displayName: 'Teacher Emma' }],
    })
  );

  await page.route('**/api/dream/v1/admin/price-tiers**', (route) =>
    fulfillJson(route, 200, {
      success: true,
      data: [{ id: 'pt_tier_18', points: 18, status: 'ACTIVE' }],
    })
  );

  await page.route('**/api/dream/v1/admin/monitors**', (route) =>
    fulfillJson(route, 200, {
      success: true,
      data: [{ id: 'mon_00000001', accountId: 'acc_adm_pri1', displayName: 'Sarah', status: 'ACTIVE' }],
    })
  );

  // Orders & Deductions endpoints (src/api/orders.ts calls /api/dream/v1/orders...)
  await page.route('**/api/dream/v1/orders**', async (route) => {
    const req = route.request();
    if (req.resourceType() === 'document') {
      return route.fallback();
    }

    const url = new URL(req.url());
    const pathname = url.pathname;
    const method = req.method();

    if (pathname === '/api/dream/v1/orders' && method === 'GET') {
      return fulfillJson(route, 200, {
        success: true,
        data: { items: orders, limit: 100, offset: 0 },
      });
    }

    if (pathname === '/api/dream/v1/orders' && method === 'POST') {
      const payload = req.postDataJSON() as Record<string, unknown>;
      createdOrderPayloads.push(payload);
      const items = (payload.items as Array<{ priceTierId: string; lessonCount: number }>) ?? [];
      const totalLessons = items.reduce((sum, i) => sum + Number(i.lessonCount || 0), 0) || 8;
      const newOrder = makeOrder({
        id: 'ord_created_1v1',
        status: 'PENDING_CONFIRM',
        studentProfileId: String(payload.studentProfileId ?? 'stu_00000001'),
        totalLessons,
        expectedPoints: totalLessons * 18,
        receivedPoints: Number(payload.receivedPoints ?? 144),
      });
      orders.unshift(newOrder);
      return fulfillJson(route, 200, { success: true, data: newOrder });
    }

    if (pathname === '/api/dream/v1/orders/deductions/preview' && method === 'POST') {
      const payload = req.postDataJSON() as { studentProfileId: string };
      previewPayloads.push(payload);
      return fulfillJson(route, 200, {
        success: true,
        data: {
          studentProfileId: payload.studentProfileId,
          hasBlockingFutureSlots: false,
          groups: [
            {
              priceTierPoints: 18,
              extraPrepFeePoints: 0,
              holderAccountId: 'acc_adm_pri1',
              lessonCount: 4,
              totalPoints: 72,
            },
          ],
        },
      });
    }

    if (pathname === '/api/dream/v1/orders/deductions' && method === 'GET') {
      return fulfillJson(route, 200, {
        success: true,
        data: {
          items: deductions,
          nextCursor: null,
          hasMore: false,
          serverTime: '2026-12-01T08:05:00.000Z',
        },
      });
    }

    if (pathname === '/api/dream/v1/orders/deductions' && method === 'POST') {
      const payload = req.postDataJSON() as Record<string, unknown>;
      createdDeductionPayloads.push(payload);
      const created: MockDeduction = {
        id: 'ded_00000001',
        deductionKind: 'ONE_ON_ONE_MANUAL',
        studentProfileId: String(payload.studentProfileId ?? 'stu_00000001'),
        classId: null,
        sourceTag: null,
        totalLessons: Number(payload.confirmTotalLessons ?? 2),
        totalPoints: Number(payload.confirmTotalLessons ?? 2) * 18,
        financeRemark: String(payload.financeRemark ?? ''),
        operatorAccountId: 'acc_adm_pri1',
        isAdminFallback: false,
        createdAt: '2026-12-01T08:10:00.000Z',
        updatedAt: '2026-12-01T08:10:00.000Z',
      };
      deductions.unshift(created);
      return fulfillJson(route, 200, { success: true, data: created });
    }

    const confirmMatch = pathname.match(/^\/api\/dream\/v1\/orders\/([^/]+)\/confirm-payment$/);
    if (confirmMatch && method === 'POST') {
      const orderId = decodeURIComponent(confirmMatch[1]);
      confirmedOrderIds.push(orderId);
      const target = orders.find((o) => o.id === orderId);
      if (target) {
        target.status = 'PAID';
      }
      return fulfillJson(route, 200, {
        success: true,
        data: {
          order: target ?? makeOrder({ id: orderId, status: 'PAID' }),
          timeslots: [
            {
              id: 'ts_generated_1',
              slotKind: 'ONE_ON_ONE',
              status: 'UNSCHEDULED',
              orderId,
              studentProfileId: 'stu_00000001',
              classId: null,
              holderAccountId: 'acc_adm_pri1',
              priceTierPoints: 18,
              extraPrepFeePoints: 0,
              totalPoints: 18,
              scheduleKind: null,
              cancelledReason: null,
              createdAt: '2026-12-01T08:05:00.000Z',
              updatedAt: '2026-12-01T08:05:00.000Z',
            },
          ],
          idempotent: false,
        },
      });
    }

    const detailMatch = pathname.match(/^\/api\/dream\/v1\/orders\/([^/]+)$/);
    if (detailMatch && method === 'GET') {
      const orderId = decodeURIComponent(detailMatch[1]);
      const target = orders.find((o) => o.id === orderId) ?? makeOrder({ id: orderId });
      const timeslots =
        target.status === 'PAID'
          ? [
              {
                id: 'ts_generated_1',
                slotKind: 'ONE_ON_ONE',
                status: 'UNSCHEDULED',
                orderId,
                studentProfileId: target.studentProfileId,
                classId: null,
                holderAccountId: target.holderAccountId,
                priceTierPoints: 18,
                extraPrepFeePoints: 0,
                totalPoints: 18,
                scheduleKind: null,
                cancelledReason: null,
                createdAt: '2026-12-01T08:05:00.000Z',
                updatedAt: '2026-12-01T08:05:00.000Z',
              },
            ]
          : [];

      return fulfillJson(route, 200, {
        success: true,
        data: {
          order: target,
          items: [
            {
              id: 'oi_00000001',
              orderId,
              lineNo: 1,
              priceTierId: 'pt_tier_18',
              priceTierPoints: 18,
              lessonCount: target.totalLessons,
              allocatedPoints: target.receivedPoints,
              createdAt: target.createdAt,
            },
          ],
          proofs: [],
          timeslots,
          stateLogs: [
            {
              id: 'log_1',
              entityType: 'COURSE_ORDER',
              entityId: orderId,
              fromStatus: null,
              toStatus: target.status,
              actorAccountId: 'acc_adm_pri1',
              reason: null,
              createdAt: target.createdAt,
            },
          ],
          deductionSlices: [],
        },
      });
    }

    return route.fallback();
  });

  await setupWaveABaseRoutes(page, ctx, ADMIN_BADGES);

  return {
    createdOrderPayloads,
    confirmedOrderIds,
    previewPayloads,
    createdDeductionPayloads,
  };
}

test.describe('Wave B M2 Orders & Deductions E2E', () => {
  test('Admin creates 1v1 order, navigates to detail, and confirms payment', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const tracker = await setupAdminOrdersAndDeductionsMocks(page);
    await page.goto('/admin/orders');

    await expect(page.getByText('ord_existing_1')).toBeVisible();

    // Open Create Order BottomSheet
    await page.getByRole('button', { name: '新建购课单' }).click();
    await expect(page.getByText('购课类型')).toBeVisible();

    // Submit 1v1 order (student stu_00000001, tier pt_tier_18, 8 lessons, 144 points are pre-populated)
    const createOrderPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/dream/v1/orders' && res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: '提交购课单' }).click();
    const createRes = await createOrderPromise;
    expect(createRes.status()).toBe(200);
    expect(tracker.createdOrderPayloads).toHaveLength(1);
    expect(tracker.createdOrderPayloads[0]).toMatchObject({
      studentProfileId: 'stu_00000001',
      items: [{ priceTierId: 'pt_tier_18', lessonCount: 8 }],
      receivedPoints: 144,
    });

    // Click newly created order to navigate to /orders/:id
    const newOrderCard = page.getByRole('button', { name: /ord_created_1v1/ });
    await expect(newOrderCard).toBeVisible();
    await newOrderCard.click();

    await expect(page).toHaveURL(/\/orders\/ord_created_1v1/);
    await expect(page.getByText('待付款确认').first()).toBeVisible();

    // Confirm payment via modal
    await page.getByRole('button', { name: '确认收款' }).click();
    await expect(page.getByText('确认收款并生成课次')).toBeVisible();

    const confirmPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/dream/v1/orders/ord_created_1v1/confirm-payment' &&
        res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: '确认', exact: true }).click();
    const confirmRes = await confirmPromise;
    expect(confirmRes.status()).toBe(200);
    expect(tracker.confirmedOrderIds).toEqual(['ord_created_1v1']);

    await expect(page.getByText('已付款').first()).toBeVisible();
    await expect(page.getByText('#1', { exact: true })).toBeVisible();
    await expect(page.getByText('ts_generated_1')).not.toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('Admin previews unscheduled slots, fills blind confirmation, and submits deduction', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const tracker = await setupAdminOrdersAndDeductionsMocks(page);
    await page.goto('/admin/deductions');

    await expect(page.getByText('暂无退款核销记录')).toBeVisible();

    // Open Deduction BottomSheet (auto-triggers preview on default student)
    const previewPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/dream/v1/orders/deductions/preview' &&
        res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: '发起课次核销' }).click();
    await expect(page.getByText('发起 1v1 课次核销')).toBeVisible();
    const previewRes = await previewPromise;
    expect(previewRes.status()).toBe(200);
    expect(tracker.previewPayloads).toEqual([{ studentProfileId: 'stu_00000001' }]);

    await expect(page.getByText('待排课次分组')).toBeVisible();
    await expect(page.getByText(/4 节 · (本人|Sarah|班长)/)).toBeVisible();

    // Fill deduction count and financeRemark, then proceed to Step-2 blind confirmation modal
    await page.getByPlaceholder('本次核销节数').fill('2');
    await page.getByPlaceholder('请填写线下退款方式与核对说明').fill('家长申请退还 2 节未排课次');
    await page.getByRole('button', { name: '下一步：双要素确认' }).click();

    await expect(page.getByText('双要素盲输确认')).toBeVisible();

    const nicknameInput = page
      .locator('label', { hasText: '二次确认：请输入学员规范英文名' })
      .locator('..')
      .locator('input');
    await nicknameInput.fill('AliceL8');

    const totalLessonsInput = page
      .locator('label', { hasText: '二次确认：请输入核销总节数' })
      .locator('..')
      .locator('input');
    await totalLessonsInput.fill('2');

    const submitDeductionPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/dream/v1/orders/deductions' &&
        res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: '确认核销（不可撤销）' }).click();
    const deductionRes = await submitDeductionPromise;
    expect(deductionRes.status()).toBe(200);

    expect(tracker.createdDeductionPayloads).toHaveLength(1);
    expect(tracker.createdDeductionPayloads[0]).toMatchObject({
      studentProfileId: 'stu_00000001',
      groups: [
        {
          priceTierPoints: 18,
          extraPrepFeePoints: 0,
          holderId: 'acc_adm_pri1',
          lessonCount: 2,
        },
      ],
      financeRemark: '家长申请退还 2 节未排课次',
      confirmNickname: 'AliceL8',
      confirmTotalLessons: 2,
    });

    await expect(page.getByText('ded_00000001')).toBeVisible();
    await expect(page.getByText('家长申请退还 2 节未排课次')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('Parent orders view isolates ONE_ON_ONE orders and hides staff actions', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const ctx = buildContextForRole('parent');
    await seedDreamSession(page, ctx);

    await page.route('**/api/dream/v1/orders**', async (route) => {
      const req = route.request();
      if (req.resourceType() === 'document') {
        return route.fallback();
      }
      const url = new URL(req.url());
      if (url.pathname === '/api/dream/v1/orders' && req.method() === 'GET') {
        return fulfillJson(route, 200, {
          success: true,
          data: {
            items: [
              makeOrder({
                id: 'ord_parent_1v1',
                orderKind: 'ONE_ON_ONE',
                status: 'PAID',
                totalLessons: 6,
                receivedPoints: 108,
              }),
            ],
            limit: 100,
            offset: 0,
          },
        });
      }
      return route.fallback();
    });

    await setupWaveABaseRoutes(page, ctx, PARENT_BADGES);
    await page.goto('/parent/orders');

    const parentOrderCard = page.getByRole('button', { name: /ord_parent_1v1/ });
    await expect(parentOrderCard).toBeVisible();
    await expect(parentOrderCard).toContainText('1v1 购课单');
    await expect(parentOrderCard).not.toContainText('小班购课单');

    // Staff-only action buttons must not be visible for parent role
    await expect(page.getByRole('button', { name: '新建购课单' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '课次划转' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '退款与核销明细' })).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('P0: Create order handles 400 validation error and network abort, resets loading, and succeeds on retry', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const tracker = await setupAdminOrdersAndDeductionsMocks(page);

    let postAttempts = 0;
    await page.route('**/api/dream/v1/orders', async (route) => {
      if (route.request().method() !== 'POST') {
        return route.fallback();
      }
      postAttempts += 1;
      if (postAttempts === 1) {
        return fulfillJson(route, 400, {
          success: false,
          error: {
            code: 'INVALID_RECEIVED_POINTS',
            message: 'Received points mismatch expected total',
          },
        });
      }
      if (postAttempts === 2) {
        return route.abort('failed');
      }
      return route.fallback();
    });

    await page.goto('/admin/orders');
    await page.getByRole('button', { name: '新建购课单' }).click();
    await expect(page.getByText('购课类型')).toBeVisible();

    const submitBtn = page.getByRole('button', { name: '提交购课单' });

    // Attempt 1: 400 error
    await submitBtn.click();
    await expect(page.getByText('Received points mismatch expected total')).toBeVisible();
    await expect(submitBtn).toBeEnabled();
    expect(tracker.createdOrderPayloads).toHaveLength(0);

    // Attempt 2: network abort
    await submitBtn.click();
    await expect(submitBtn).toBeEnabled();
    expect(tracker.createdOrderPayloads).toHaveLength(0);

    // Attempt 3: fallback to mock 200 success
    const okPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/dream/v1/orders' && res.request().method() === 'POST'
    );
    await submitBtn.click();
    const okRes = await okPromise;
    expect(okRes.status()).toBe(200);
    expect(tracker.createdOrderPayloads).toHaveLength(1);
    await expect(page.getByRole('button', { name: /ord_created_1v1/ })).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('P0: Deduction blind confirmation handles 400 error UI, keeps modal open, and succeeds on retry', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const tracker = await setupAdminOrdersAndDeductionsMocks(page);

    let deductionAttempts = 0;
    await page.route('**/api/dream/v1/orders/deductions', async (route) => {
      if (route.request().method() !== 'POST') {
        return route.fallback();
      }
      deductionAttempts += 1;
      if (deductionAttempts === 1) {
        return fulfillJson(route, 400, {
          success: false,
          error: {
            code: 'BLIND_CONFIRM_MISMATCH',
            message: 'Blind confirmation mismatch or insufficient unscheduled slots',
          },
        });
      }
      return route.fallback();
    });

    await page.goto('/admin/deductions');
    await page.getByRole('button', { name: '发起课次核销' }).click();
    await expect(page.getByText('发起 1v1 课次核销')).toBeVisible();

    await page.getByPlaceholder('本次核销节数').fill('2');
    await page.getByPlaceholder('请填写线下退款方式与核对说明').fill('测试核销异常恢复');
    await page.getByRole('button', { name: '下一步：双要素确认' }).click();
    await expect(page.getByText('双要素盲输确认')).toBeVisible();

    await page
      .locator('label', { hasText: '二次确认：请输入学员规范英文名' })
      .locator('..')
      .locator('input')
      .fill('AliceL8');
    await page
      .locator('label', { hasText: '二次确认：请输入核销总节数' })
      .locator('..')
      .locator('input')
      .fill('2');

    const confirmBtn = page.getByRole('button', { name: '确认核销（不可撤销）' });

    // Attempt 1: 400 error
    await confirmBtn.click();
    await expect(
      page.getByText('Blind confirmation mismatch or insufficient unscheduled slots')
    ).toBeVisible();
    await expect(confirmBtn).toBeEnabled();
    expect(tracker.createdDeductionPayloads).toHaveLength(0);

    // Attempt 2: retry -> 200 success
    const okPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/dream/v1/orders/deductions' &&
        res.request().method() === 'POST'
    );
    await confirmBtn.click();
    const okRes = await okPromise;
    expect(okRes.status()).toBe(200);
    expect(tracker.createdDeductionPayloads).toHaveLength(1);
    await expect(page.getByText('ded_00000001')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});
