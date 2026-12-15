/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test } from '../fixtures/roles';
import { createRunContext } from '../fixtures/dataFactory';

function unwrap<T>(payload: unknown): T {
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

function sumAvailableLessons(payload: unknown): number {
  const data = unwrap<{
    groups?: Array<{ lessonCount: number }>;
  }>(payload);
  return (data.groups ?? []).reduce((sum, group) => sum + (group.lessonCount ?? 0), 0);
}

function getMondayOfIsoDate(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  const day = date.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  date.setUTCDate(date.getUTCDate() + diff);
  return date.toISOString().slice(0, 10);
}

test.describe('@journey @scheduling J6: FIXED_4W scheduling, quick-book & renewal action guards', () => {
  test('validates FIXED_4W 4-week booking, permission/window guards, quick-book, and renewal guards', async ({
    adminApi,
    monitorApi,
    teacherApi,
    parentApi,
    monitorPage,
    teacherPage,
    parentPage,
  }) => {
    const ctx = createRunContext({ adminApi, monitorApi, parentApi });

    try {
      const student = await ctx.createTestStudent();
      const fixedPlan = await ctx.findFourWeekFixedSlots({
        teacherDisplayName: 'Domer',
        studentProfileId: student.id,
      });

      const order = await ctx.createPaidOneOnOneOrder({
        studentProfileId: student.id,
        teacherId: fixedPlan.teacherId,
        priceTierPoints: fixedPlan.priceTierPoints,
        lessonCount: 4,
      });

      // 1. FIXED_4W guards: Parent -> 403; Monitor selecting today -> 400
      const parentFixedRes = await parentApi.post('/api/dream/v1/scheduling/batches', {
        data: {
          mode: 'FIXED_4W',
          teacherId: fixedPlan.teacherId,
          studentProfileId: student.id,
          priceTierPoints: fixedPlan.priceTierPoints,
          slots: fixedPlan.slots,
          idempotencyKey: `${ctx.runId}_pfix`,
        },
      });
      expect(parentFixedRes.status()).toBe(403);

      const todayUtc8 = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
      const todayFixedRes = await monitorApi.post('/api/dream/v1/scheduling/batches', {
        data: {
          mode: 'FIXED_4W',
          teacherId: fixedPlan.teacherId,
          studentProfileId: student.id,
          priceTierPoints: fixedPlan.priceTierPoints,
          slots: [{ lessonDate: todayUtc8, slotStartAt: fixedPlan.slots[0].slotStartAt }],
          idempotencyKey: `${ctx.runId}_tfix`,
        },
      });
      expect(todayFixedRes.status()).toBe(400);

      // 2. Monitor submits FIXED_4W for 4 consecutive weeks -> 201 (scheduledCount=4, remaining=0)
      const fixedRes = await monitorApi.post('/api/dream/v1/scheduling/batches', {
        data: {
          mode: 'FIXED_4W',
          teacherId: fixedPlan.teacherId,
          studentProfileId: student.id,
          priceTierPoints: fixedPlan.priceTierPoints,
          slots: fixedPlan.slots,
          idempotencyKey: `${ctx.runId}_fix4w`,
        },
      });
      expect(
        fixedRes.status(),
        `FIXED_4W batch failed: ${await fixedRes.text().catch(() => '')}`
      ).toBe(201);

      const fixedBody = unwrap<{
        slotIds?: string[];
        scheduledCount?: number;
        remainingUnscheduledCount?: number;
      }>(await fixedRes.json());
      const slotIds = fixedBody.slotIds ?? [];
      expect(slotIds.length).toBe(4);
      expect(fixedBody.scheduledCount).toBe(4);
      expect(fixedBody.remainingUnscheduledCount).toBe(0);

      for (const id of slotIds) {
        ctx.trackTimeslot(id);
      }

      // Verify first week slot appears in teacher-week & student-week + UI loads cleanly
      const weekMonday = getMondayOfIsoDate(fixedPlan.slots[0].lessonDate);
      const teacherWeekRes = await teacherApi.get(
        `/api/dream/v1/calendar/teacher-week?teacherId=${fixedPlan.teacherId}&anchorDate=${weekMonday}`
      );
      expect(teacherWeekRes.status()).toBe(200);
      expect(JSON.stringify(await teacherWeekRes.json())).toContain(slotIds[0]);

      const parentWeekRes = await parentApi.get(
        `/api/dream/v1/calendar/student-week?studentProfileId=${student.id}&anchorDate=${weekMonday}`
      );
      expect(parentWeekRes.status()).toBe(200);
      expect(JSON.stringify(await parentWeekRes.json())).toContain(slotIds[0]);

      await monitorPage.goto('/monitor/schedule', { waitUntil: 'domcontentloaded' });
      await expect(monitorPage.locator('#app')).toBeVisible();

      await teacherPage.goto('/teacher/schedule', { waitUntil: 'domcontentloaded' });
      await expect(teacherPage.locator('#app')).toBeVisible();

      await parentPage.goto('/parent/schedule', { waitUntil: 'domcontentloaded' });
      await expect(parentPage.locator('#app')).toBeVisible();

      // 3. Auto-renewal negotiation & update endpoint guards
      for (const roleApi of [monitorApi, teacherApi]) {
        const res = await roleApi.post(`/api/dream/v1/orders/${order.orderId}/renewal-action`, {
          data: { action: 'DECLINE_RENEWAL' },
        });
        expect(res.status()).toBe(403);
      }

      const nonRenewalActionRes = await parentApi.post(
        `/api/dream/v1/orders/${order.orderId}/renewal-action`,
        {
          data: { action: 'DECLINE_RENEWAL' },
        }
      );
      expect([400, 403, 409]).toContain(nonRenewalActionRes.status());

      const parentPatchOrderRes = await parentApi.patch(`/api/dream/v1/orders/${order.orderId}`, {
        data: {
          expectedEditVersion: 1,
          lessonCount: 4,
          receivedPoints: 84,
          holdSlots: [],
        },
      });
      expect(parentPatchOrderRes.status()).toBe(403);

      // 4. Quick-book-and-order -> creates PENDING_CONFIRM order + 1 scheduled slot, then cancel
      const quickRes = await monitorApi.post('/api/dream/v1/scheduling/quick-book-and-order', {
        data: {
          studentProfileId: student.id,
          teacherId: fixedPlan.extraTempSlot.teacherId,
          lessonDate: fixedPlan.extraTempSlot.lessonDate,
          slotStartAt: fixedPlan.extraTempSlot.slotStartAt,
          count: 1,
          idempotencyKey: `${ctx.runId}_quick`,
        },
      });
      expect(
        quickRes.status(),
        `quick-book-and-order failed: ${await quickRes.text().catch(() => '')}`
      ).toBe(201);

      const quickBody = unwrap<{ orderId: string; slotIds: string[] }>(await quickRes.json());
      expect(quickBody.orderId).toBeTruthy();
      expect(quickBody.slotIds.length).toBe(1);
      ctx.trackOrder(quickBody.orderId);
      ctx.trackTimeslot(quickBody.slotIds[0]);

      const quickOrderRes = await monitorApi.get(`/api/dream/v1/orders/${quickBody.orderId}`);
      expect(quickOrderRes.status()).toBe(200);
      const quickOrderBody = unwrap<{
        order?: { status: string; editVersion: number; source: string };
        status?: string;
        editVersion?: number;
        source?: string;
      }>(await quickOrderRes.json());
      const quickOrder = quickOrderBody.order ?? quickOrderBody;
      expect(quickOrder.status).toBe('PAID');
      expect(quickOrder.source).toBe('QUICK_BOOKING');

      // 5. Unschedule all 4 fixed slots + 1 quick-book slot -> verify 5 credits restored
      for (const id of [...slotIds, quickBody.slotIds[0]]) {
        const unschedRes = await monitorApi.post(
          `/api/dream/v1/scheduling/timeslots/${id}/unschedule`
        );
        expect(unschedRes.status()).toBe(200);
      }

      const afterUnschedPreview = await monitorApi.post(
        '/api/dream/v1/orders/deductions/preview',
        { data: { studentProfileId: student.id } }
      );
      expect(afterUnschedPreview.status()).toBe(200);
      expect(sumAvailableLessons(await afterUnschedPreview.json())).toBe(5);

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
