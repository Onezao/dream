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

test.describe('@journey @critical J1: 1v1 student -> order -> proof -> schedule -> multi-role sync', () => {
  test('completes full 1v1 lifecycle across parent, monitor, and teacher without leaking test data', async ({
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
      // 1. Resolve monitor accountId & target priceTierId dynamically
      const monitorCtxRes = await monitorApi.get('/api/dream/v1/me/context');
      expect(monitorCtxRes.status()).toBe(200);
      const monitorCtx = unwrap<{ accountId: string }>(await monitorCtxRes.json());
      expect(monitorCtx.accountId).toBeTruthy();

      const priceTiersRes = await adminApi.get('/api/dream/v1/admin/price-tiers');
      expect(priceTiersRes.status()).toBe(200);
      const priceTiers = unwrap<Array<{ id: string; points: number; status: string }>>(
        await priceTiersRes.json()
      );

      // 2. Parent creates an isolated test student and verifies visibility on /parent/students
      const student = await ctx.createTestStudent();
      await parentPage.goto('/parent/students', { waitUntil: 'domcontentloaded' });
      await expect(parentPage.getByText(student.nickname).first()).toBeVisible({ timeout: 15_000 });

      // 3. Find a real open slot for Domer >= 2 days ahead
      const slot = await ctx.findAvailableSlot({
        teacherDisplayName: 'Domer',
        studentProfileId: student.id,
        minDaysAhead: 2,
      });

      const matchedTier = priceTiers.find(
        (t) => t.points === slot.priceTierPoints && t.status === 'ACTIVE'
      );
      expect(matchedTier, `Missing active price tier for ${slot.priceTierPoints} points`).toBeTruthy();

      // 4. Upload 1KB private payment proof PNG and verify signed read URL works
      const proofKey = await ctx.uploadOrderProof(monitorApi);
      expect(proofKey.startsWith('private/dream/orders/proofs/')).toBe(true);

      const lessonCount = 2;
      const receivedPoints = slot.priceTierPoints * lessonCount;

      const createOrderRes = await monitorApi.post('/api/dream/v1/orders', {
        data: {
          studentProfileId: student.id,
          intendedTeacherProfileId: slot.teacherId,
          hasExtraPrepFee: false,
          items: [
            {
              priceTierId: matchedTier!.id,
              lessonCount,
            },
          ],
          receivedPoints,
          forceSubmit: false,
          proofKeys: [proofKey],
        },
      });
      expect(
        createOrderRes.status(),
        `Create 1v1 order failed: ${await createOrderRes.text().catch(() => '')}`
      ).toBe(201);

      const createdOrder = unwrap<{
        id: string;
        status: string;
        holderAccountId: string;
        editVersion: number;
      }>(await createOrderRes.json());
      ctx.trackOrder(createdOrder.id);

      expect(createdOrder.status).toBe('PENDING_CONFIRM');
      expect(createdOrder.holderAccountId).toBe(monitorCtx.accountId);

      // Verify authorized private read-url resolves to a valid image
      const readUrlRes = await monitorApi.post('/api/dream/v1/files/read-url', {
        data: {
          key: proofKey,
          resourceType: 'course_order',
          resourceId: createdOrder.id,
        },
      });
      expect(readUrlRes.status()).toBe(200);
      const { readUrl } = unwrap<{ readUrl: string }>(await readUrlRes.json());
      const imgFetch = await fetch(readUrl);
      expect(imgFetch.status).toBe(200);

      // 5. Monitor confirms payment -> PAID & holder remains monitor
      const confirmRes = await monitorApi.post(
        `/api/dream/v1/orders/${createdOrder.id}/confirm-payment`,
        {
          data: { expectedEditVersion: createdOrder.editVersion },
        }
      );
      expect(confirmRes.status()).toBe(200);
      const confirmBody = unwrap<{
        order?: { status: string; holderAccountId: string };
        status?: string;
        holderAccountId?: string;
      }>(await confirmRes.json());
      const paidOrder = confirmBody.order ?? confirmBody;
      expect(paidOrder.status).toBe('PAID');
      expect(paidOrder.holderAccountId).toBe(monitorCtx.accountId);

      // UI verification on both monitor and parent order lists
      await monitorPage.goto('/monitor/orders', { waitUntil: 'domcontentloaded' });
      await expect(monitorPage.getByText(student.nickname).first()).toBeVisible({ timeout: 15_000 });

      await parentPage.goto('/parent/orders', { waitUntil: 'domcontentloaded' });
      await expect(parentPage.getByText(createdOrder.id).first()).toBeVisible({ timeout: 15_000 });

      // 6. Monitor schedules a TEMP_1V1 lesson on the discovered open slot
      const batchRes = await monitorApi.post('/api/dream/v1/scheduling/batches', {
        data: {
          mode: 'TEMP_1V1',
          teacherId: slot.teacherId,
          studentProfileId: student.id,
          priceTierPoints: slot.priceTierPoints,
          slots: [
            {
              lessonDate: slot.lessonDate,
              slotStartAt: slot.slotStartAt,
            },
          ],
          idempotencyKey: `${ctx.runId}_batch1`,
        },
      });
      expect(
        batchRes.status(),
        `Schedule TEMP_1V1 failed: ${await batchRes.text().catch(() => '')}`
      ).toBe(201);

      const batchBody = unwrap<{
        slotIds?: string[];
        scheduledCount?: number;
        remainingUnscheduledCount?: number;
      }>(await batchRes.json());
      const slotIds = batchBody.slotIds ?? [];
      expect(slotIds.length).toBe(1);
      expect(batchBody.scheduledCount).toBe(1);
      expect(batchBody.remainingUnscheduledCount).toBe(1);
      const timeslotId = slotIds[0];
      ctx.trackTimeslot(timeslotId);

      // Verify remaining available lessons decreased from 2 -> 1
      const previewAfterSchedRes = await monitorApi.post('/api/dream/v1/orders/deductions/preview', {
        data: { studentProfileId: student.id },
      });
      expect(previewAfterSchedRes.status()).toBe(200);
      expect(sumAvailableLessons(await previewAfterSchedRes.json())).toBe(1);

      // 7. Cross-role schedule visibility (API + UI smoke across Monitor, Teacher, Parent)
      const weekMonday = getMondayOfIsoDate(slot.lessonDate);
      const teacherWeekRes = await teacherApi.get(
        `/api/dream/v1/calendar/teacher-week?teacherId=${slot.teacherId}&anchorDate=${weekMonday}`
      );
      expect(teacherWeekRes.status()).toBe(200);
      expect(JSON.stringify(await teacherWeekRes.json())).toContain(timeslotId);

      const parentWeekRes = await parentApi.get(
        `/api/dream/v1/calendar/student-week?studentProfileId=${student.id}&anchorDate=${weekMonday}`
      );
      expect(parentWeekRes.status()).toBe(200);
      expect(JSON.stringify(await parentWeekRes.json())).toContain(timeslotId);

      await monitorPage.goto('/monitor/schedule', { waitUntil: 'domcontentloaded' });
      await expect(monitorPage.locator('#app')).toBeVisible();

      await teacherPage.goto('/teacher/schedule', { waitUntil: 'domcontentloaded' });
      await expect(teacherPage.locator('#app')).toBeVisible();

      await parentPage.goto('/parent/schedule', { waitUntil: 'domcontentloaded' });
      await expect(parentPage.locator('#app')).toBeVisible();

      // 8. Monitor unschedules the lesson and verifies credit is restored (1 -> 2)
      const unscheduleRes = await monitorApi.post(
        `/api/dream/v1/scheduling/timeslots/${timeslotId}/unschedule`
      );
      expect(unscheduleRes.status()).toBe(200);

      const previewAfterUnschedRes = await monitorApi.post(
        '/api/dream/v1/orders/deductions/preview',
        {
          data: { studentProfileId: student.id },
        }
      );
      expect(previewAfterUnschedRes.status()).toBe(200);
      expect(sumAvailableLessons(await previewAfterUnschedRes.json())).toBe(2);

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
