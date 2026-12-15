/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test } from '../fixtures/roles';
import { createRunContext } from '../fixtures/dataFactory';

function unwrap<T>(payload: unknown): T {
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

interface PreviewPayload {
  studentCanonicalName?: string;
  groups?: Array<{
    priceTierPoints: number;
    extraPrepFeePoints: 0 | 10;
    holderAccountId: string;
    lessonCount: number;
  }>;
}

function sumLessons(preview: PreviewPayload): number {
  return (preview.groups ?? []).reduce((sum, g) => sum + (g.lessonCount ?? 0), 0);
}

test.describe('@journey @finance J3: 1v1 credit transfer (finance/course separation) & deduction', () => {
  test('transfers credits without mutating original order holder/amount and completes manual deductions', async ({
    adminApi,
    monitorApi,
    parentApi,
    adminPage,
    monitorPage,
  }) => {
    const ctx = createRunContext({ adminApi, monitorApi, parentApi });

    try {
      const studentA = await ctx.createTestStudent();
      const studentB = await ctx.createTestStudent();

      const slot = await ctx.findAvailableSlot({
        teacherDisplayName: 'Domer',
        studentProfileId: studentA.id,
        minDaysAhead: 2,
      });

      const order = await ctx.createPaidOneOnOneOrder({
        studentProfileId: studentA.id,
        teacherId: slot.teacherId,
        priceTierPoints: slot.priceTierPoints,
        lessonCount: 2,
      });

      // 1. Transfer 1 lesson from Student A -> Student B
      const transferRes = await monitorApi.post('/api/dream/v1/orders/transfer', {
        data: {
          fromStudentProfileId: studentA.id,
          toStudentProfileId: studentB.id,
          groups: [
            {
              priceTierPoints: slot.priceTierPoints,
              extraPrepFeePoints: 0,
              lessonCount: 1,
            },
          ],
          remark: `${ctx.runId} credit transfer`,
        },
      });
      expect(
        transferRes.status(),
        `Transfer credits failed: ${await transferRes.text().catch(() => '')}`
      ).toBe(201);

      // 2. Finance-course separation red line: original order keeps studentA, receivedPoints, holderAccountId
      const orderDetailRes = await monitorApi.get(`/api/dream/v1/orders/${order.orderId}`);
      expect(orderDetailRes.status()).toBe(200);
      const orderDetailBody = unwrap<{
        order?: {
          studentProfileId: string;
          holderAccountId: string;
          receivedPoints: number;
          totalLessons: number;
        };
        studentProfileId?: string;
        holderAccountId?: string;
        receivedPoints?: number;
        totalLessons?: number;
      }>(await orderDetailRes.json());
      const orderDetail = orderDetailBody.order ?? orderDetailBody;
      expect(orderDetail.studentProfileId).toBe(studentA.id);
      expect(orderDetail.holderAccountId).toBe(order.holderAccountId);
      expect(orderDetail.receivedPoints).toBe(order.receivedPoints);
      expect(orderDetail.totalLessons).toBe(2);

      // 3. Preview deductions for both Student A (1 lesson) and Student B (1 lesson)
      const prevARes = await monitorApi.post('/api/dream/v1/orders/deductions/preview', {
        data: { studentProfileId: studentA.id },
      });
      expect(prevARes.status()).toBe(200);
      const prevA = unwrap<PreviewPayload>(await prevARes.json());
      expect(sumLessons(prevA)).toBe(1);

      const prevBRes = await monitorApi.post('/api/dream/v1/orders/deductions/preview', {
        data: { studentProfileId: studentB.id },
      });
      expect(prevBRes.status()).toBe(200);
      const prevB = unwrap<PreviewPayload>(await prevBRes.json());
      expect(sumLessons(prevB)).toBe(1);
      expect(prevB.groups?.[0]?.holderAccountId).toBe(order.holderAccountId);

      // 4. Execute manual deductions for both students
      const dedARes = await monitorApi.post('/api/dream/v1/orders/deductions', {
        data: {
          studentProfileId: studentA.id,
          groups: (prevA.groups ?? []).map((g) => ({
            priceTierPoints: g.priceTierPoints,
            extraPrepFeePoints: g.extraPrepFeePoints,
            holderId: g.holderAccountId,
            lessonCount: g.lessonCount,
          })),
          financeRemark: `${ctx.runId} deduct A`,
          confirmNickname: prevA.studentCanonicalName || studentA.nickname,
          confirmTotalLessons: 1,
          proofKeys: [],
        },
      });
      expect(
        dedARes.status(),
        `Deduct A failed: ${await dedARes.text().catch(() => '')}`
      ).toBe(201);
      const dedA = unwrap<{ id: string }>(await dedARes.json());

      const dedBRes = await monitorApi.post('/api/dream/v1/orders/deductions', {
        data: {
          studentProfileId: studentB.id,
          groups: (prevB.groups ?? []).map((g) => ({
            priceTierPoints: g.priceTierPoints,
            extraPrepFeePoints: g.extraPrepFeePoints,
            holderId: g.holderAccountId,
            lessonCount: g.lessonCount,
          })),
          financeRemark: `${ctx.runId} deduct B`,
          confirmNickname: prevB.studentCanonicalName || studentB.nickname,
          confirmTotalLessons: 1,
          proofKeys: [],
        },
      });
      expect(
        dedBRes.status(),
        `Deduct B failed: ${await dedBRes.text().catch(() => '')}`
      ).toBe(201);
      const dedB = unwrap<{ id: string }>(await dedBRes.json());

      // 5. Verify both students now have 0 available lessons & deductions appear in API + UI
      const afterARes = await monitorApi.post('/api/dream/v1/orders/deductions/preview', {
        data: { studentProfileId: studentA.id },
      });
      expect(sumLessons(unwrap<PreviewPayload>(await afterARes.json()))).toBe(0);

      const afterBRes = await monitorApi.post('/api/dream/v1/orders/deductions/preview', {
        data: { studentProfileId: studentB.id },
      });
      expect(sumLessons(unwrap<PreviewPayload>(await afterBRes.json()))).toBe(0);

      const listDedARes = await monitorApi.get(
        `/api/dream/v1/orders/deductions?studentProfileId=${studentA.id}&limit=10`
      );
      expect(listDedARes.status()).toBe(200);
      expect(JSON.stringify(await listDedARes.json())).toContain(dedA.id);

      const listDedBRes = await monitorApi.get(
        `/api/dream/v1/orders/deductions?studentProfileId=${studentB.id}&limit=10`
      );
      expect(listDedBRes.status()).toBe(200);
      expect(JSON.stringify(await listDedBRes.json())).toContain(dedB.id);

      await monitorPage.goto('/monitor/deductions', { waitUntil: 'domcontentloaded' });
      await expect(monitorPage.locator('#app')).toBeVisible();

      await adminPage.goto('/admin/deductions', { waitUntil: 'domcontentloaded' });
      await expect(adminPage.locator('#app')).toBeVisible();

      const cleanupWarnings = await ctx.cleanup();
      expect(
        cleanupWarnings,
        `Teardown encountered warnings:\n${cleanupWarnings.join('\n')}`
      ).toEqual([]);
    } finally {
      await ctx.cleanup();
    }
  });
});
