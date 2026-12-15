/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test } from '../fixtures/roles';
import { createRunContext } from '../fixtures/dataFactory';

function unwrap<T>(payload: unknown): T {
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

function getMondayOfIsoDate(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  const day = date.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  date.setUTCDate(date.getUTCDate() + diff);
  return date.toISOString().slice(0, 10);
}

test.describe('@journey @group J4: Group class lifecycle (create -> bind -> order -> schedule -> pause -> dissolve)', () => {
  test('completes full group class lifecycle and automatic dissolve refund cleanup', async ({
    adminApi,
    monitorApi,
    parentApi,
    adminPage,
    monitorPage,
    teacherPage,
    parentPage,
  }) => {
    const ctx = createRunContext({ adminApi, monitorApi, parentApi });

    try {
      const monitorCtxRes = await monitorApi.get('/api/dream/v1/me/context');
      expect(monitorCtxRes.status()).toBe(200);
      const monitorCtx = unwrap<{
        accountId: string;
        monitorProfile: { id: string } | null;
      }>(await monitorCtxRes.json());
      expect(monitorCtx.monitorProfile?.id).toBeTruthy();

      // 1. Create 2 test students and find an open GROUP slot for Domer
      const studentA = await ctx.createTestStudent();
      const studentB = await ctx.createTestStudent();

      const preSlot = await ctx.findAvailableSlot({
        mode: 'GROUP',
        teacherDisplayName: 'Domer',
        minDaysAhead: 2,
      });

      // 2. Monitor creates a group class & binds both students
      const shortName = `G${ctx.runId.slice(-6)}`;
      const className = `E2E Group ${ctx.runId}`;
      const createClassRes = await monitorApi.post('/api/dream/v1/classes', {
        data: {
          name: className,
          shortName,
          monitorProfileId: monitorCtx.monitorProfile!.id,
          teacherProfileId: preSlot.teacherId,
          maxStudents: 4,
          feePointsPerLesson: 30,
        },
      });
      expect(
        createClassRes.status(),
        `Create group class failed: ${await createClassRes.text().catch(() => '')}`
      ).toBe(201);

      const createdClass = unwrap<{ id: string; name: string; status: string }>(
        await createClassRes.json()
      );
      ctx.trackGroupClass(createdClass.id);
      expect(createdClass.status).toBe('ACTIVE');

      for (const student of [studentA, studentB]) {
        const bindRes = await monitorApi.post(
          `/api/dream/v1/classes/${createdClass.id}/students`,
          {
            data: { studentProfileId: student.id },
          }
        );
        expect(
          bindRes.status(),
          `Bind student ${student.id} failed: ${await bindRes.text().catch(() => '')}`
        ).toBe(201);
      }

      await monitorPage.goto('/monitor/classes', { waitUntil: 'domcontentloaded' });
      await expect(monitorPage.getByText(className).first()).toBeVisible({ timeout: 15_000 });

      await teacherPage.goto('/teacher/classes', { waitUntil: 'domcontentloaded' });
      await expect(teacherPage.locator('#app')).toBeVisible();

      // 3. Upload 1KB proof, create GROUP order (2 lessons = 60 pts) & confirm payment
      const proofKey = await ctx.uploadOrderProof(monitorApi);
      const createOrderRes = await monitorApi.post('/api/dream/v1/orders', {
        data: {
          classId: createdClass.id,
          lessonCount: 2,
          receivedPoints: 60,
          businessRemark: `${ctx.runId} group order`,
          proofKeys: [proofKey],
        },
      });
      expect(
        createOrderRes.status(),
        `Create GROUP order failed: ${await createOrderRes.text().catch(() => '')}`
      ).toBe(201);

      const createdOrder = unwrap<{
        id: string;
        orderKind: string;
        holderAccountId: string;
        editVersion: number;
      }>(await createOrderRes.json());
      ctx.trackOrder(createdOrder.id);
      expect(createdOrder.orderKind).toBe('GROUP');
      expect(createdOrder.holderAccountId).toBe(monitorCtx.accountId);

      const confirmRes = await monitorApi.post(
        `/api/dream/v1/orders/${createdOrder.id}/confirm-payment`,
        { data: { expectedEditVersion: createdOrder.editVersion } }
      );
      expect(confirmRes.status()).toBe(200);

      // 4. Schedule 1 group lesson (GROUP_MAKEUP) on Domer's available slot
      const groupSlot = await ctx.findAvailableSlot({
        mode: 'GROUP',
        teacherDisplayName: 'Domer',
        classId: createdClass.id,
        minDaysAhead: 2,
      });

      const batchRes = await monitorApi.post('/api/dream/v1/scheduling/batches', {
        data: {
          mode: 'GROUP_MAKEUP',
          teacherId: groupSlot.teacherId,
          classId: createdClass.id,
          slots: [
            {
              lessonDate: groupSlot.lessonDate,
              slotStartAt: groupSlot.slotStartAt,
            },
          ],
          idempotencyKey: `${ctx.runId}_grp1`,
        },
      });
      expect(
        batchRes.status(),
        `Schedule GROUP_MAKEUP failed: ${await batchRes.text().catch(() => '')}`
      ).toBe(201);

      const batchBody = unwrap<{ slotIds?: string[] }>(await batchRes.json());
      const timeslotId = batchBody.slotIds?.[0];
      expect(timeslotId).toBeTruthy();
      ctx.trackTimeslot(timeslotId!);

      // Verify group class calendar week contains the scheduled slot
      const groupWeekRes = await monitorApi.get(
        `/api/dream/v1/calendar/group-class-week?classId=${createdClass.id}&anchorDate=${getMondayOfIsoDate(groupSlot.lessonDate)}`
      );
      expect(groupWeekRes.status()).toBe(200);
      expect(JSON.stringify(await groupWeekRes.json())).toContain(timeslotId!);

      await monitorPage.goto('/monitor/schedule', { waitUntil: 'domcontentloaded' });
      await expect(monitorPage.locator('#app')).toBeVisible();

      await teacherPage.goto('/teacher/schedule', { waitUntil: 'domcontentloaded' });
      await expect(teacherPage.locator('#app')).toBeVisible();

      await parentPage.goto('/parent/schedule', { waitUntil: 'domcontentloaded' });
      await expect(parentPage.locator('#app')).toBeVisible();

      // 5. Group pause releases the scheduled lesson back to unscheduled credits
      const pauseRes = await monitorApi.post('/api/dream/v1/substitution/group-pause', {
        data: {
          timeslotIds: [timeslotId],
          reason: `${ctx.runId} group pause`,
        },
      });
      expect(
        pauseRes.status(),
        `Group pause failed: ${await pauseRes.text().catch(() => '')}`
      ).toBe(200);

      // 6. Dissolve group class early (REFUND_CLOSE) -> triggers automatic GROUP_CLASS_DISSOLVE deduction
      const dissolveRes = await monitorApi.post(
        `/api/dream/v1/classes/${createdClass.id}/dissolve`,
        {
          data: {
            dissolveReason: 'OTHER_OBJECTIVE_REASON',
            dissolveDisposition: 'REFUND_CLOSE',
            dissolveRemark: `${ctx.runId} dissolve refund`,
          },
        }
      );
      expect(
        dissolveRes.status(),
        `Dissolve group class failed: ${await dissolveRes.text().catch(() => '')}`
      ).toBe(200);

      const dissolveBody = unwrap<{
        groupClass?: { status: string };
        deductionId?: string | null;
        status?: string;
      }>(await dissolveRes.json());
      const dissolvedStatus = dissolveBody.groupClass?.status ?? dissolveBody.status;
      expect(dissolvedStatus).toBe('DISSOLVED_EARLY');
      expect(dissolveBody.deductionId).toBeTruthy();

      const dedDetailRes = await monitorApi.get(
        `/api/dream/v1/orders/deductions/${dissolveBody.deductionId}`
      );
      expect(dedDetailRes.status()).toBe(200);
      expect(JSON.stringify(await dedDetailRes.json())).toContain('GROUP_CLASS_DISSOLVE');

      // Original group order holderAccountId remains locked to original monitor
      const orderDetailRes = await monitorApi.get(`/api/dream/v1/orders/${createdOrder.id}`);
      expect(orderDetailRes.status()).toBe(200);
      const orderDetailBody = unwrap<{
        order?: { holderAccountId: string };
        holderAccountId?: string;
      }>(await orderDetailRes.json());
      const orderDetail = orderDetailBody.order ?? orderDetailBody;
      expect(orderDetail.holderAccountId).toBe(monitorCtx.accountId);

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
