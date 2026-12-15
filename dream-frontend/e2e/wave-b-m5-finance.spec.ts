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

const ADMIN_BADGES: MockBadgePayload = {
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
    adminTransferAudit: true,
    weeklySettlements: true,
    abnormalRollback: false,
  },
  serverTime: '2026-12-01T01:00:00.000Z',
};

const TEACHER_BADGES: MockBadgePayload = {
  notificationBell: { unreadTotal: 0 },
  homeNotices: {
    parentUrgentCard: null,
    teacherScheduleNotice: null,
  },
  opsBadges: null,
  serverTime: '2026-12-01T01:00:00.000Z',
};

const TRANSFER_ORDER_PENDING = {
  id: 'to_pending_01',
  orderNo: 'TO-2026W49-001',
  orderType: 'WEEKLY',
  holderAccountId: 'acc_mon00001',
  weekStartDate: '2026-11-30',
  weekEndDate: '2026-12-06',
  status: 'PENDING_CONFIRM',
  totalPoints: 1600,
  prePooledPoints: 400,
  cashDuePoints: 1200,
  totalSlotCount: 10,
  proofFileKeys: ['private/dream/transfers/proofs/2026w49-01.jpg'],
  proxySubmittedBy: null,
  proxyNote: null,
  rejectReason: null,
  voidReason: null,
  approvedBy: null,
  approvedAt: null,
  dueAt: '2026-12-07T12:00:00.000Z',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const TRANSFER_ORDER_ZERO_CASH = {
  ...TRANSFER_ORDER_PENDING,
  id: 'to_zero_01',
  orderNo: 'TO-2026W49-002',
  status: 'DRAFT_PENDING_PAY',
  totalPoints: 400,
  prePooledPoints: 400,
  cashDuePoints: 0,
  totalSlotCount: 4,
  proofFileKeys: [],
};

const SALARY_REPORT_DRAFT = {
  id: 'sr_draft_01',
  reportNo: 'tch_00000001-2026-W49',
  teacherId: 'tch_00000001',
  isoWeekCode: '2026-W49',
  weekStartDate: '2026-11-30',
  weekEndDate: '2026-12-06',
  status: 'DRAFT_REVIEW',
  oneOnOneRegularCount: 8,
  subCoverCount: 2,
  sub1v1Count: 2,
  subGroupCount: 0,
  groupRegularCount: 1,
  extraPrepFeeCount: 1,
  actualAttendanceTotalCount: 11,
  adjustmentNetCount: 0,
  payoutSettlementTotalCount: 12,
  hasIrregularWarning: false,
  proofFileKey: null,
  payoutNote: null,
  paidBy: null,
  paidAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const SALARY_REPORT_READY = {
  ...SALARY_REPORT_DRAFT,
  id: 'sr_ready_01',
  reportNo: 'tch_00000002-2026-W49',
  teacherId: 'tch_00000002',
  status: 'READY_TO_PAY',
};

async function setupFinanceMocks(
  page: Page,
  role: 'permanentAdmin' | 'ordinaryAdmin' | 'teacher'
): Promise<void> {
  const ctx = buildContextForRole(role);
  await seedDreamSession(page, ctx);

  await page.route('**/api/dream/v1/finance/transfer-orders**', (route) => {
    if (route.request().resourceType() === 'document') {
      return route.continue();
    }
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith('/to_pending_01')) {
      return fulfillJson(route, 200, {
        order: TRANSFER_ORDER_PENDING,
        items: [
          {
            id: 'toi_1',
            transferOrderId: 'to_pending_01',
            timeslotId: 'ts_1',
            isActiveBinding: true,
            releasedReason: null,
            releasedAt: null,
            poolSourceTag: 'MONITOR_COLLECTED_DUE',
            sourceRefNo: null,
            slotKind: 'ONE_ON_ONE',
            studentProfileId: 'stu_00000001',
            classId: null,
            teacherId: 'tch_00000001',
            lessonDate: '2026-12-01',
            pointsSnapshot: 160,
            createdAt: '2026-12-01T00:00:00.000Z',
            studentCanonicalName: 'Alice Chen',
            actualStudentCanonicalName: 'Alice Chen',
            payingParentName: 'Parent Chen',
            teacherPriceTierPoints: 160,
            isSubstitute: false,
            originalTeacherName: null,
            className: null,
            classDissolved: false,
          },
        ],
        approvedByName: null,
        corporateBankInfo: null,
      });
    }
    if (path.endsWith('/to_zero_01')) {
      return fulfillJson(route, 200, {
        order: TRANSFER_ORDER_ZERO_CASH,
        items: [],
        approvedByName: null,
        corporateBankInfo: null,
      });
    }
    return fulfillJson(route, 200, {
      orders: [TRANSFER_ORDER_PENDING, TRANSFER_ORDER_ZERO_CASH],
    });
  });

  await page.route('**/api/dream/v1/finance/salary-reports**', (route) => {
    if (route.request().resourceType() === 'document') {
      return route.continue();
    }
    const url = new URL(route.request().url());
    const path = url.pathname;
    const isPermanent = role === 'permanentAdmin';
    const isAdmin = role === 'permanentAdmin' || role === 'ordinaryAdmin';

    const decorateReport = (base: typeof SALARY_REPORT_DRAFT) => ({
      ...base,
      ...(isPermanent
        ? {
            manual1v1RatePoints: 100,
            manualGroupRatePoints: 150,
            trialTotalPoints: 1200,
            lastRefRates: {
              oneOnOne: {
                rate: 100,
                isoWeekCode: '2026-W48',
                weekStartDate: '2026-11-23',
              },
              group: {
                rate: 150,
                isoWeekCode: '2026-W48',
                weekStartDate: '2026-11-23',
              },
            },
          }
        : {}),
      ...(isAdmin ? { warningMessage: null } : {}),
    });

    if (path.endsWith('/sr_ready_01')) {
      return fulfillJson(route, 200, {
        report: decorateReport(SALARY_REPORT_READY),
        items: [
          {
            id: 'sri_1',
            salaryReportId: 'sr_ready_01',
            timeslotId: 'ts_1',
            slotKind: 'ONE_ON_ONE',
            isSubstitute: false,
            originalTeacherId: null,
            hasExtraPrepFee: false,
            studentEnglishName: 'Alice',
            className: null,
            lessonDate: '2026-12-01',
            slotStartAt: '09:00',
            slotEndAt: '09:30',
            createdAt: '2026-12-01T00:00:00.000Z',
            ...(isAdmin
              ? {
                  transferOrderNo: 'TO-2026W49-001',
                  transferOrderId: 'to_pending_01',
                  transferPointsSnapshot: 160,
                }
              : {}),
          },
        ],
        adjustments: [],
        missingRateWarning: false,
      });
    }

    return fulfillJson(route, 200, {
      reports: [decorateReport(SALARY_REPORT_DRAFT), decorateReport(SALARY_REPORT_READY)],
    });
  });

  await page.route('**/api/dream/v1/admin/monitors**', (route) =>
    fulfillJson(route, 200, { data: [] })
  );
  await page.route('**/api/dream/v1/teachers**', (route) =>
    fulfillJson(route, 200, { data: [] })
  );
  await page.route('**/api/dream/v1/admin/students**', (route) =>
    fulfillJson(route, 200, { data: [] })
  );
  await page.route('**/api/dream/v1/monitor/students**', (route) =>
    fulfillJson(route, 200, { data: [] })
  );
  await page.route('**/api/dream/v1/classes**', (route) =>
    fulfillJson(route, 200, { data: [] })
  );

  await setupWaveABaseRoutes(
    page,
    ctx,
    role === 'teacher' ? TEACHER_BADGES : ADMIN_BADGES
  );
}

test.describe('Wave B M5 Finance & Settlement E2E', () => {
  test('Permanent primary admin sees approve, reject, and direct-reconcile controls on transfer orders', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await setupFinanceMocks(page, 'permanentAdmin');

    await page.goto('/finance/transfer-orders');
    await expect(page.getByText('TO-2026W49-001')).toBeVisible();
    await expect(page.getByText('TO-2026W49-002')).toBeVisible();

    await page.goto('/finance/transfer-orders/to_pending_01');
    await expect(page.getByRole('button', { name: /确认收款入账|Confirm Deposit/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /驳回退回草稿|Reject to Draft/i })).toBeVisible();

    await page.goto('/finance/transfer-orders/to_zero_01');
    await expect(page.getByRole('button', { name: /核对并确认核销入账|Verify & Confirm Write-off/i })).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('Ordinary admin is read-only on transfer order details without approve, reject, or direct-reconcile', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await setupFinanceMocks(page, 'ordinaryAdmin');

    await page.goto('/finance/transfer-orders/to_pending_01');
    await expect(page.getByText('TO-2026W49-001', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /确认收款入账|Confirm Deposit/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /驳回退回草稿|Reject to Draft/i })).toHaveCount(0);

    await page.goto('/finance/transfer-orders/to_zero_01');
    await expect(page.getByText('TO-2026W49-002', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /核对并确认核销入账|Verify & Confirm Write-off/i })).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test('Permanent primary admin sees rate inputs, trial total, adjustment, and mark-paid controls on salary reports', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await setupFinanceMocks(page, 'permanentAdmin');

    await page.goto('/finance/salary-reports');
    await expect(page.getByText(/tch_00000001-2026-W49/)).toBeVisible();
    await expect(page.getByText(/试算参考总积分|Trial Reference Total/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /批量|Batch/i })).toBeVisible();

    await page.goto('/finance/salary-reports/sr_ready_01');
    await expect(page.getByText(/当期 1v1 内部课酬单价|1v1 Internal Unit Price/i)).toBeVisible();
    await expect(page.getByText(/1200/)).toBeVisible();
    await expect(page.getByRole('button', { name: /新增差额调整|Add Adjustment/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /标记为已打款发薪|Mark as Paid/i })).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('Ordinary admin hides rate inputs, trial total, and payout action buttons on salary reports', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await setupFinanceMocks(page, 'ordinaryAdmin');

    await page.goto('/finance/salary-reports');
    await expect(page.getByText(/tch_00000002-2026-W49/)).toBeVisible();
    await expect(page.getByText(/试算参考总积分|Trial Reference Total/i)).toHaveCount(0);

    await page.goto('/finance/salary-reports/sr_ready_01');
    await expect(page.getByText('tch_00000002-2026-W49')).toBeVisible();
    await expect(page.getByText(/当期 1v1 内部课酬单价|1v1 Internal Unit Price/i)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /新增差额调整|Add Adjustment/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /标记为已打款发薪|Mark as Paid/i })).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test('Teacher sees pure lesson counts only with zero rate or money figures on salary reports', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await setupFinanceMocks(page, 'teacher');

    await page.goto('/finance/salary-reports');
    await expect(page.getByText(/tch_00000002-2026-W49/)).toBeVisible();
    const listText = await page.locator('body').innerText();
    expect(listText).not.toMatch(/¥|\$|单价|试算|积分|Pts/);

    await page.goto('/finance/salary-reports/sr_ready_01');
    await expect(page.getByText('tch_00000002-2026-W49')).toBeVisible();
    await expect(page.getByText(/11\s*(节|lessons)/i)).toBeVisible();
    await expect(page.getByText(/12\s*(节|lessons)/i)).toBeVisible();

    const detailText = await page.locator('body').innerText();
    expect(detailText).not.toMatch(/¥|\$|单价|试算|积分|Pts/);
    expect(pageErrors).toEqual([]);
  });

  test('P0: Transfer order reject modal handles 409 conflict UI, resets loading, and succeeds on retry', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await setupFinanceMocks(page, 'permanentAdmin');

    let rejectAttempts = 0;
    const rejectPayloads: Array<Record<string, unknown>> = [];
    await page.route('**/api/dream/v1/finance/transfer-orders/to_pending_01/reject', async (route) => {
      rejectAttempts += 1;
      rejectPayloads.push(route.request().postDataJSON() as Record<string, unknown>);
      if (rejectAttempts === 1) {
        return fulfillJson(route, 409, {
          success: false,
          error: {
            code: 'VERSION_CONFLICT',
            message: 'Transfer order status changed concurrently',
          },
        });
      }
      return fulfillJson(route, 200, {
        success: true,
        data: {
          order: {
            ...TRANSFER_ORDER_PENDING,
            status: 'DRAFT',
            rejectReason: '凭证金额模糊',
          },
        },
      });
    });

    await page.goto('/finance/transfer-orders/to_pending_01');
    await page.getByRole('button', { name: /驳回退回草稿|Reject to Draft/i }).click();

    await page.locator('#rejectReasonTextarea').fill('凭证金额模糊');
    const confirmBtn = page.getByRole('button', { name: /^(确认|Confirm)$/ });

    // Attempt 1 -> 409
    const firstRejectPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/dream/v1/finance/transfer-orders/to_pending_01/reject' &&
        res.request().method() === 'POST'
    );
    await confirmBtn.click();
    const firstRes = await firstRejectPromise;
    expect(firstRes.status()).toBe(409);

    await expect(page.getByText('Transfer order status changed concurrently')).toBeVisible();
    await expect(confirmBtn).toBeEnabled();

    // Attempt 2 -> 200
    const retryPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/dream/v1/finance/transfer-orders/to_pending_01/reject' &&
        res.request().method() === 'POST'
    );
    await confirmBtn.click();
    const retryRes = await retryPromise;
    expect(retryRes.status()).toBe(200);
    expect(rejectPayloads).toHaveLength(2);
    expect(rejectPayloads[1]).toEqual({ reason: '凭证金额模糊' });

    await expect(page.getByText('Transfer order status changed concurrently')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('P0: Salary report adjustment and mark-paid handle 400 error UI and submit successfully', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await setupFinanceMocks(page, 'permanentAdmin');

    let adjustAttempts = 0;
    const adjustPayloads: Array<Record<string, unknown>> = [];
    await page.route('**/api/dream/v1/finance/salary-reports/sr_ready_01/adjustments', async (route) => {
      adjustAttempts += 1;
      adjustPayloads.push(route.request().postDataJSON() as Record<string, unknown>);
      if (adjustAttempts === 1) {
        return fulfillJson(route, 400, {
          success: false,
          error: {
            code: 'INVALID_ADJUSTMENT',
            message: 'Adjustment exceeds allowed cap',
          },
        });
      }
      return fulfillJson(route, 200, {
        success: true,
        data: { report: SALARY_REPORT_READY },
      });
    });

    const markPaidPayloads: Array<Record<string, unknown>> = [];
    await page.route('**/api/dream/v1/finance/salary-reports/sr_ready_01/mark-paid', async (route) => {
      markPaidPayloads.push(route.request().postDataJSON() as Record<string, unknown>);
      return fulfillJson(route, 200, {
        success: true,
        data: {
          report: {
            ...SALARY_REPORT_READY,
            status: 'PAID',
          },
        },
      });
    });

    await page.goto('/finance/salary-reports/sr_ready_01');

    // Adjustment form: 400 error -> retry 200
    await page.getByRole('button', { name: /新增差额调整|Add Adjustment/i }).click();
    await page.locator('#adjustReasonTextarea').fill('补录试听课差额');
    const confirmAdjustBtn = page.getByRole('button', { name: /^(确认|Confirm)$/ });

    await confirmAdjustBtn.click();
    await expect(page.getByText('Adjustment exceeds allowed cap')).toBeVisible();
    await expect(confirmAdjustBtn).toBeEnabled();

    const adjustOkPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/dream/v1/finance/salary-reports/sr_ready_01/adjustments' &&
        res.request().method() === 'POST'
    );
    await confirmAdjustBtn.click();
    const adjustOkRes = await adjustOkPromise;
    expect(adjustOkRes.status()).toBe(200);
    expect(adjustPayloads).toHaveLength(2);
    expect(adjustPayloads[1]).toMatchObject({
      adjustmentCategory: '1V1',
      deltaCount: 1,
      reason: '补录试听课差额',
    });
    await expect(page.getByText('Adjustment exceeds allowed cap')).toHaveCount(0);

    // Mark paid form submission
    await page.getByRole('button', { name: /标记为已打款发薪|Mark as Paid/i }).click();
    const markPaidPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/dream/v1/finance/salary-reports/sr_ready_01/mark-paid' &&
        res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: /^(确认|Confirm)$/ }).last().click();
    const markPaidRes = await markPaidPromise;
    expect(markPaidRes.status()).toBe(200);
    expect(markPaidPayloads).toHaveLength(1);
    expect(pageErrors).toEqual([]);
  });
});
