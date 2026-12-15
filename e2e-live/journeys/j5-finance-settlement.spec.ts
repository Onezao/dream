/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import type { APIRequestContext } from '@playwright/test';
import { expect, test } from '../fixtures/roles';
import type { E2ERole } from '../helpers/env';

function unwrap<T>(payload: unknown): T {
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

test.describe('@journey @finance J5: M5 transfer collection & weekly salary settlement (baseline)', () => {
  test('enforces M5 RBAC boundaries, fund handover preview, proof uploads, and UI route isolation', async ({
    adminApi,
    monitorApi,
    teacherApi,
    parentApi,
    adminPage,
    monitorPage,
    teacherPage,
    parentPage,
  }) => {
    const apis: Record<E2ERole, APIRequestContext> = {
      admin: adminApi,
      monitor: monitorApi,
      teacher: teacherApi,
      parent: parentApi,
    };

    // 1. M5 Read RBAC Matrix
    // GET /finance/transfer-orders: admin & monitor -> 200; teacher & parent -> 403
    for (const role of ['admin', 'monitor'] as const) {
      const res = await apis[role].get('/api/dream/v1/finance/transfer-orders?limit=10');
      expect(res.status(), `${role} GET /finance/transfer-orders`).toBe(200);
    }
    for (const role of ['teacher', 'parent'] as const) {
      const res = await apis[role].get('/api/dream/v1/finance/transfer-orders?limit=10');
      expect(res.status(), `${role} GET /finance/transfer-orders`).toBe(403);
    }

    // GET /finance/salary-reports: admin & teacher -> 200; monitor & parent -> 403
    for (const role of ['admin', 'teacher'] as const) {
      const res = await apis[role].get('/api/dream/v1/finance/salary-reports');
      expect(res.status(), `${role} GET /finance/salary-reports`).toBe(200);
    }
    for (const role of ['monitor', 'parent'] as const) {
      const res = await apis[role].get('/api/dream/v1/finance/salary-reports');
      expect(res.status(), `${role} GET /finance/salary-reports`).toBe(403);
    }

    // 2. Read-only fund handover preview for monitor (admin only -> 200; others -> 403)
    const monitorCtxRes = await monitorApi.get('/api/dream/v1/me/context');
    expect(monitorCtxRes.status()).toBe(200);
    const monitorCtx = unwrap<{ accountId: string }>(await monitorCtxRes.json());
    expect(monitorCtx.accountId).toBeTruthy();

    const previewPath = `/api/dream/v1/finance/resignation-handover/preview?monitorAccountId=${monitorCtx.accountId}`;
    const adminPreviewRes = await adminApi.get(previewPath);
    expect(adminPreviewRes.status()).toBe(200);

    for (const role of ['monitor', 'teacher', 'parent'] as const) {
      const res = await apis[role].get(previewPath);
      expect(res.status(), `${role} GET handover preview`).toBe(403);
    }

    // 3. Admin-only finance write endpoints must reject monitor/teacher/parent with 403
    const nonAdminRoles: E2ERole[] = ['monitor', 'teacher', 'parent'];
    const adminOnlyMutations: Array<{ path: string; data: Record<string, unknown> }> = [
      { path: '/api/dream/v1/finance/transfer-orders/000000000000/approve', data: {} },
      {
        path: '/api/dream/v1/finance/transfer-orders/000000000000/reject',
        data: { reason: 'E2E RBAC probe' },
      },
      { path: '/api/dream/v1/finance/transfer-orders/000000000000/direct-reconcile', data: {} },
      {
        path: '/api/dream/v1/finance/salary-reports/000000000000/mark-paid',
        data: { proofFileKey: 'private/dream/salaries/proofs/e2e.png' },
      },
      {
        path: '/api/dream/v1/finance/salary-reports/000000000000/adjustments',
        data: { adjustmentCategory: '1V1', deltaCount: 1, reason: 'E2E RBAC probe' },
      },
    ];

    for (const mutation of adminOnlyMutations) {
      for (const role of nonAdminRoles) {
        const res = await apis[role].post(mutation.path, { data: mutation.data });
        expect(res.status(), `${role} POST ${mutation.path}`).toBe(403);
      }
    }

    // 4. Private financial proof upload pipeline (transfer_proof & salary_payout_proof)
    const proofBuffer = fs.readFileSync(
      path.resolve(process.cwd(), 'e2e-live/assets/test-proof.png')
    );

    const uploadChecks: Array<{
      roleApi: APIRequestContext;
      bizType: 'transfer_proof' | 'salary_payout_proof';
      expectedPrefix: string;
    }> = [
      {
        roleApi: monitorApi,
        bizType: 'transfer_proof',
        expectedPrefix: 'private/dream/transfers/proofs/',
      },
      {
        roleApi: adminApi,
        bizType: 'salary_payout_proof',
        expectedPrefix: 'private/dream/salaries/proofs/',
      },
    ];

    for (const check of uploadChecks) {
      const urlRes = await check.roleApi.post('/api/dream/v1/files/upload-url', {
        data: {
          bizType: check.bizType,
          contentType: 'image/png',
          fileSizeBytes: proofBuffer.byteLength,
          fileName: `e2e-${check.bizType}.png`,
        },
      });
      expect(urlRes.status(), `upload-url for ${check.bizType}`).toBe(200);
      const { uploadUrl, key } = unwrap<{ uploadUrl: string; key: string }>(await urlRes.json());
      expect(key.startsWith(check.expectedPrefix)).toBe(true);

      const putRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body: proofBuffer,
      });
      expect(putRes.ok, `PUT ${check.bizType} failed (${putRes.status})`).toBe(true);
    }

    // 5. UI rendering & workspace route isolation for M5 pages
    await adminPage.goto('/finance/transfer-orders', { waitUntil: 'domcontentloaded' });
    await expect(adminPage.locator('#app')).toBeVisible();

    await monitorPage.goto('/finance/transfer-orders', { waitUntil: 'domcontentloaded' });
    await expect(monitorPage.locator('#app')).toBeVisible();

    await teacherPage.goto('/finance/transfer-orders', { waitUntil: 'domcontentloaded' });
    await teacherPage.waitForURL((url) => url.pathname.startsWith('/teacher/home'), {
      timeout: 15_000,
      waitUntil: 'domcontentloaded',
    });

    await parentPage.goto('/finance/transfer-orders', { waitUntil: 'domcontentloaded' });
    await parentPage.waitForURL((url) => url.pathname.startsWith('/parent/home'), {
      timeout: 15_000,
      waitUntil: 'domcontentloaded',
    });

    await adminPage.goto('/finance/salary-reports', { waitUntil: 'domcontentloaded' });
    await expect(adminPage.locator('#app')).toBeVisible();

    await teacherPage.goto('/finance/salary-reports', { waitUntil: 'domcontentloaded' });
    await expect(teacherPage.locator('#app')).toBeVisible();

    await monitorPage.goto('/finance/salary-reports', { waitUntil: 'domcontentloaded' });
    await monitorPage.waitForURL((url) => url.pathname.startsWith('/monitor/home'), {
      timeout: 15_000,
      waitUntil: 'domcontentloaded',
    });

    await parentPage.goto('/finance/salary-reports', { waitUntil: 'domcontentloaded' });
    await parentPage.waitForURL((url) => url.pathname.startsWith('/parent/home'), {
      timeout: 15_000,
      waitUntil: 'domcontentloaded',
    });

    // 6. Adaptive detail probe if any transfer order or salary report exists in environment
    const transferListBody = (await (
      await adminApi.get('/api/dream/v1/finance/transfer-orders?limit=1')
    ).json()) as { orders?: Array<{ id: string }>; data?: { orders?: Array<{ id: string }> } };
    const firstTransferId =
      transferListBody.orders?.[0]?.id ?? transferListBody.data?.orders?.[0]?.id;
    if (firstTransferId) {
      await adminPage.goto(`/finance/transfer-orders/${firstTransferId}`, {
        waitUntil: 'domcontentloaded',
      });
      await expect(adminPage.locator('#app')).toBeVisible();
    }

    const salaryListBody = (await (
      await adminApi.get('/api/dream/v1/finance/salary-reports')
    ).json()) as { reports?: Array<{ id: string }>; data?: { reports?: Array<{ id: string }> } };
    const firstSalaryId =
      salaryListBody.reports?.[0]?.id ?? salaryListBody.data?.reports?.[0]?.id;
    if (firstSalaryId) {
      await adminPage.goto(`/finance/salary-reports/${firstSalaryId}`, {
        waitUntil: 'domcontentloaded',
      });
      await expect(adminPage.locator('#app')).toBeVisible();
    }
  });
});
