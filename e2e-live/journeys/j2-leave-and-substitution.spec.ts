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

test.describe('@journey @critical J2: Parent move/leave & teacher leave -> substitution', () => {
  test('validates same-teacher move, parent 1v1 leave, teacher leave, cross-tier sub guard, and fund holder lock', async ({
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
      const [slotA, slotB] = await ctx.findTwoSlotsForTeacher({
        teacherDisplayName: 'Domer',
        studentProfileId: student.id,
        minDaysAhead: 2,
      });
      const overlap = await ctx.findOverlappingSlot({
        primaryTeacherName: 'Domer',
        substituteTeacherName: 'Dtwe',
        studentProfileId: student.id,
        minDaysAhead: 2,
      });

      const order = await ctx.createPaidOneOnOneOrder({
        studentProfileId: student.id,
        teacherId: slotA.teacherId,
        priceTierPoints: slotA.priceTierPoints,
        lessonCount: 2,
      });

      // 1. Schedule Slot A -> available lessons 2 -> 1
      const slotAId = await ctx.scheduleOneOnOneSlot({
        studentProfileId: student.id,
        slot: slotA,
        tag: 'j2a',
      });

      // 2. Parent same-teacher move: Slot A -> Slot B
      const moveRes = await parentApi.post('/api/dream/v1/attendance/same-teacher-move', {
        data: {
          timeslotIds: [slotAId],
          targetLessonDate: slotB.lessonDate,
          targetSlotStartAt: slotB.slotStartAt,
          reason: `${ctx.runId} parent move`,
        },
      });
      expect(
        moveRes.status(),
        `Parent same-teacher-move failed: ${await moveRes.text().catch(() => '')}`
      ).toBe(200);

      // Verify student week calendar now reflects Slot B date
      const afterMoveWeekRes = await parentApi.get(
        `/api/dream/v1/calendar/student-week?studentProfileId=${student.id}&anchorDate=${getMondayOfIsoDate(slotB.lessonDate)}`
      );
      expect(afterMoveWeekRes.status()).toBe(200);
      expect(JSON.stringify(await afterMoveWeekRes.json())).toContain(slotB.slotStartAt);

      // 3. Parent 1v1 leave (>3h window) -> credit restored 1 -> 2
      const leaveRes = await parentApi.post('/api/dream/v1/attendance/1v1-leave', {
        data: {
          timeslotIds: [slotAId],
          reason: `${ctx.runId} parent leave`,
        },
      });
      expect(
        leaveRes.status(),
        `Parent 1v1-leave failed: ${await leaveRes.text().catch(() => '')}`
      ).toBe(200);

      const previewAfterLeave = await monitorApi.post('/api/dream/v1/orders/deductions/preview', {
        data: { studentProfileId: student.id },
      });
      expect(previewAfterLeave.status()).toBe(200);
      expect(sumAvailableLessons(await previewAfterLeave.json())).toBe(2);

      // 4. Schedule overlapping slot (Domer & Dtwe both open) and trigger teacher leave
      const overlapSlotId = await ctx.scheduleOneOnOneSlot({
        studentProfileId: student.id,
        slot: overlap.primary,
        tag: 'j2sub',
      });

      const teacherLeaveRes = await teacherApi.post('/api/dream/v1/attendance/teacher-leave', {
        data: {
          teacherId: overlap.primary.teacherId,
          lessonDate: overlap.primary.lessonDate,
          slotStartAts: [overlap.primary.slotStartAt],
          reason: `${ctx.runId} teacher leave`,
        },
      });
      expect(
        teacherLeaveRes.status(),
        `Teacher leave failed: ${await teacherLeaveRes.text().catch(() => '')}`
      ).toBe(200);

      ctx.trackTeacherLeave({
        teacherId: overlap.primary.teacherId,
        lessonDate: overlap.primary.lessonDate,
        slotStartAt: overlap.primary.slotStartAt,
      });

      const teacherLeaveBody = unwrap<{ ticketIds?: string[] }>(await teacherLeaveRes.json());
      const ticketId = teacherLeaveBody.ticketIds?.[0];
      expect(ticketId, 'Teacher leave should generate substitution ticketId').toBeTruthy();
      ctx.trackSubstitutionTicket(ticketId!);

      // 5. Monitor finds substitute candidates (should contain Dtwe)
      const candidatesRes = await monitorApi.get(
        `/api/dream/v1/substitution/candidates?timeslotIds=${overlapSlotId}`
      );
      expect(candidatesRes.status()).toBe(200);
      expect(JSON.stringify(await candidatesRes.json())).toContain(overlap.substituteTeacherId);

      // 6. Parent cross-tier substitution MUST be blocked (403 SAME_TIER_REQUIRED_FOR_PARENT)
      const parentCrossTierRes = await parentApi.post(
        `/api/dream/v1/substitution/tickets/${ticketId}/assign`,
        {
          data: {
            subTeacherId: overlap.substituteTeacherId,
            reason: `${ctx.runId} parent cross-tier attempt`,
          },
        }
      );
      expect(parentCrossTierRes.status()).toBe(403);
      const errBody = (await parentCrossTierRes.json()) as { code?: string };
      expect(errBody.code).toBe('SAME_TIER_REQUIRED_FOR_PARENT');

      // 7. Monitor assigns Dtwe as substitute -> 200 & fund holder remains original monitor
      const assignRes = await monitorApi.post(
        `/api/dream/v1/substitution/tickets/${ticketId}/assign`,
        {
          data: {
            subTeacherId: overlap.substituteTeacherId,
            attribution: 'TEACHER_REASON',
            reason: `${ctx.runId} monitor assign sub`,
          },
        }
      );
      expect(
        assignRes.status(),
        `Monitor assign substitute failed: ${await assignRes.text().catch(() => '')}`
      ).toBe(200);

      // Verify original order holderAccountId is unchanged (fund holder lock)
      const orderDetailRes = await monitorApi.get(`/api/dream/v1/orders/${order.orderId}`);
      expect(orderDetailRes.status()).toBe(200);
      const orderDetailBody = unwrap<{
        order?: { holderAccountId: string };
        holderAccountId?: string;
      }>(await orderDetailRes.json());
      const orderDetail = orderDetailBody.order ?? orderDetailBody;
      expect(orderDetail.holderAccountId).toBe(order.holderAccountId);

      // UI verification across monitor schedule, operation records, teacher & parent schedule
      await monitorPage.goto('/monitor/schedule', { waitUntil: 'domcontentloaded' });
      await expect(monitorPage.locator('#app')).toBeVisible();

      await monitorPage.goto('/monitor/operation-records', { waitUntil: 'domcontentloaded' });
      await expect(monitorPage.locator('#app')).toBeVisible();

      await teacherPage.goto('/teacher/schedule', { waitUntil: 'domcontentloaded' });
      await expect(teacherPage.locator('#app')).toBeVisible();

      await parentPage.goto('/parent/schedule', { waitUntil: 'domcontentloaded' });
      await expect(parentPage.locator('#app')).toBeVisible();

      // 8. Revoke substitution -> release/unschedule -> resume teacher leave -> cleanup
      const revokeRes = await monitorApi.post(
        `/api/dream/v1/substitution/tickets/${ticketId}/revoke`,
        {
          data: { reason: `${ctx.runId} revoke sub` },
        }
      );
      expect(revokeRes.status()).toBe(200);

      const releaseRes = await monitorApi.post('/api/dream/v1/attendance/pending-release', {
        data: { timeslotId: overlapSlotId, reason: `${ctx.runId} release` },
      });
      if (releaseRes.status() === 409) {
        const unschedRes = await monitorApi.post(
          `/api/dream/v1/scheduling/timeslots/${overlapSlotId}/unschedule`
        );
        expect(unschedRes.status()).toBe(200);
      } else {
        expect(releaseRes.status()).toBe(200);
      }

      const resumeRes = await teacherApi.post('/api/dream/v1/attendance/teacher-leave/resume', {
        data: {
          teacherId: overlap.primary.teacherId,
          lessonDate: overlap.primary.lessonDate,
          slotStartAts: [overlap.primary.slotStartAt],
        },
      });
      expect([200, 404, 409]).toContain(resumeRes.status());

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
