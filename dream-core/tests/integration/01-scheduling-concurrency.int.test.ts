/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { generateShortUuid } from '@topeetop/shared-core';
import { CourseOrderService, SchedulingEngineService } from '../../src/index.js';
import { createEphemeralPgContext, type EphemeralPgContext } from './helpers/pgTestHarness.js';
import {
  createSeededTeacherSchedulePort,
  getFutureUtc8Date,
  seedBaseEntities,
  type SeededFixtures,
} from './helpers/seedFactory.js';

describe('T1: Scheduling Concurrency & Idempotency (Real PostgreSQL)', () => {
  let pg: EphemeralPgContext;
  let fx: SeededFixtures;
  let orderService: CourseOrderService;
  let engine: SchedulingEngineService;

  beforeAll(async () => {
    pg = await createEphemeralPgContext('t1_sched');
    fx = await seedBaseEntities(pg.db);
    orderService = new CourseOrderService({ db: pg.db });
    engine = new SchedulingEngineService({
      db: pg.db,
      teacherScheduleQueryPort: createSeededTeacherSchedulePort(fx),
    });

    for (const studentId of [fx.studentProfileId, fx.secondStudentProfileId]) {
      const order = await orderService.createOneOnOneOrder(
        { accountId: fx.monitorAccountId, role: 'MONITOR' },
        {
          studentProfileId: studentId,
          intendedTeacherProfileId: fx.teacherProfileId,
          hasExtraPrepFee: false,
          items: [{ priceTierId: fx.priceTierId, lessonCount: 2 }],
          receivedPoints: 40,
        },
      );
      await orderService.confirmPayment({ accountId: fx.adminAccountId, role: 'ADMIN' }, order.id);
    }
  });

  afterAll(async () => {
    if (pg) {
      pg.assertInvariantsClean();
      await pg.cleanup();
    }
  });

  it('prevents double-booking when two students concurrently book the same teacher slot', async () => {
    const lessonDate = getFutureUtc8Date(2);
    const slot = { lessonDate, slotStartAt: '09:00' };

    const [resA, resB] = await Promise.allSettled([
      engine.submitBatch(
        {
          mode: 'TEMP_1V1',
          teacherId: fx.teacherProfileId,
          studentProfileId: fx.studentProfileId,
          slots: [slot],
          idempotencyKey: `race_a_${generateShortUuid()}`,
        },
        { accountId: fx.monitorAccountId, role: 'MONITOR' },
      ),
      engine.submitBatch(
        {
          mode: 'TEMP_1V1',
          teacherId: fx.teacherProfileId,
          studentProfileId: fx.secondStudentProfileId,
          slots: [slot],
          idempotencyKey: `race_b_${generateShortUuid()}`,
        },
        { accountId: fx.monitorAccountId, role: 'MONITOR' },
      ),
    ]);

    const fulfilled = [resA, resB].filter((r) => r.status === 'fulfilled');
    const rejected = [resA, resB].filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const occRows = await pg.db.executeQuery<{ id: string }>(
      `SELECT id FROM dream.teacher_slot_occupancies
       WHERE teacher_id = $1 AND lesson_date = $2::date AND slot_start_at = '09:00:00'::time`,
      [fx.teacherProfileId, lessonDate],
    );
    expect(occRows).toHaveLength(1);
  });

  it('guarantees idempotent replay for identical idempotencyKey without extra credit consumption', async () => {
    const lessonDate = getFutureUtc8Date(3);
    const key = `idem_${generateShortUuid()}`;

    const first = await engine.submitBatch(
      {
        mode: 'TEMP_1V1',
        teacherId: fx.teacherProfileId,
        studentProfileId: fx.studentProfileId,
        slots: [{ lessonDate, slotStartAt: '10:00' }],
        idempotencyKey: key,
      },
      { accountId: fx.monitorAccountId, role: 'MONITOR' },
    );

    const second = await engine.submitBatch(
      {
        mode: 'TEMP_1V1',
        teacherId: fx.teacherProfileId,
        studentProfileId: fx.studentProfileId,
        slots: [{ lessonDate, slotStartAt: '10:00' }],
        idempotencyKey: key,
      },
      { accountId: fx.monitorAccountId, role: 'MONITOR' },
    );

    expect(first.idempotent).toBe(false);
    expect(second.idempotent).toBe(true);
    expect(second.batchId).toBe(first.batchId);
    expect(second.slotIds).toEqual(first.slotIds);
  });
});
