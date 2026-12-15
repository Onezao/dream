/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { generateShortUuid } from '@topeetop/shared-core';
import { CourseOrderService } from '../../src/index.js';
import { createEphemeralPgContext, type EphemeralPgContext } from './helpers/pgTestHarness.js';
import { seedBaseEntities, type SeededFixtures } from './helpers/seedFactory.js';

describe('T4: PostgreSQL Triggers & Transaction Atomicity Rollback (Real PostgreSQL)', () => {
  let pg: EphemeralPgContext;
  let fx: SeededFixtures;
  let orderService: CourseOrderService;

  beforeAll(async () => {
    pg = await createEphemeralPgContext('t4_trig');
    fx = await seedBaseEntities(pg.db);
    orderService = new CourseOrderService({ db: pg.db });
  });

  afterAll(async () => {
    if (pg) {
      pg.assertInvariantsClean();
      await pg.cleanup();
    }
  });

  it('enforces trg_timeslots_utc8_consistency on mismatched UTC+8 columns (ERRCODE 23514)', async () => {
    const order = await orderService.createOneOnOneOrder(
      { accountId: fx.monitorAccountId, role: 'MONITOR' },
      {
        studentProfileId: fx.studentProfileId,
        intendedTeacherProfileId: fx.teacherProfileId,
        hasExtraPrepFee: false,
        items: [{ priceTierId: fx.priceTierId, lessonCount: 1 }],
        receivedPoints: 20,
      },
    );
    await orderService.confirmPayment({ accountId: fx.adminAccountId, role: 'ADMIN' }, order.id);

    const ts = await pg.db.getOne<{ id: string }>(
      `SELECT id FROM dream.timeslots WHERE order_id = $1`,
      [order.id],
    );

    await expect(
      pg.db.executeQuery(
        `UPDATE dream.timeslots
         SET status = 'SCHEDULED',
             lesson_date = '2026-12-20'::date,
             slot_start_at = '09:00:00'::time,
             slot_end_at = '09:30:00'::time,
             lesson_start_at = '2026-12-20T09:00:00Z'::timestamptz,
             lesson_end_at = '2026-12-20T09:30:00Z'::timestamptz,
             original_teacher_id = $2,
             current_teacher_id = $2,
             actual_student_profile_id = $3
         WHERE id = $1`,
        [ts!.id, fx.teacherProfileId, fx.studentProfileId],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('enforces deferred constraint trigger trg_ts_sub_cover_consistency (migration_v015)', async () => {
    const order = await orderService.createOneOnOneOrder(
      { accountId: fx.monitorAccountId, role: 'MONITOR' },
      {
        studentProfileId: fx.studentProfileId,
        intendedTeacherProfileId: fx.teacherProfileId,
        hasExtraPrepFee: false,
        items: [{ priceTierId: fx.priceTierId, lessonCount: 1 }],
        receivedPoints: 20,
      },
    );
    await orderService.confirmPayment({ accountId: fx.adminAccountId, role: 'ADMIN' }, order.id);

    const ts = await pg.db.getOne<{ id: string }>(
      `SELECT id FROM dream.timeslots WHERE order_id = $1`,
      [order.id],
    );

    // Attempt to set current_teacher_id !== original_teacher_id WITHOUT LESSON_SUB_COVER occupancy
    await expect(
      pg.db.executeTx(async (client) => {
        await client.query(
          `UPDATE dream.timeslots
           SET status = 'SCHEDULED',
               lesson_date = '2026-12-21'::date,
               slot_start_at = '10:00:00'::time,
               slot_end_at = '10:30:00'::time,
               lesson_start_at = '2026-12-21T10:00:00+08:00'::timestamptz,
               lesson_end_at = '2026-12-21T10:30:00+08:00'::timestamptz,
               original_teacher_id = $2,
               current_teacher_id = $3,
               actual_student_profile_id = $4
           WHERE id = $1`,
          [ts!.id, fx.teacherProfileId, fx.subTeacherProfileId, fx.studentProfileId],
        );
        await client.query(
          `INSERT INTO dream.teacher_slot_occupancies (
             id, teacher_id, lesson_date, slot_start_at, slot_end_at,
             lesson_start_at, lesson_end_at, occupancy_kind, timeslot_id
           ) VALUES (
             $1, $2, '2026-12-21'::date, '10:00:00'::time, '10:30:00'::time,
             '2026-12-21T10:00:00+08:00'::timestamptz, '2026-12-21T10:30:00+08:00'::timestamptz,
             'LESSON_PRIMARY', $3
           )`,
          [generateShortUuid(), fx.teacherProfileId, ts!.id],
        );
      }),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('rolls back all prior writes atomically when an exception occurs mid-transaction', async () => {
    const phantomOrderId = generateShortUuid();

    await expect(
      pg.db.executeTx(async (client) => {
        await client.query(
          `INSERT INTO dream.course_orders (
             id, order_kind, source, status, student_profile_id, parent_account_id,
             holder_account_id, intended_teacher_profile_id, has_extra_prep_fee,
             total_lessons, expected_points, received_points, created_by
           ) VALUES (
             $1, 'ONE_ON_ONE', 'MANUAL', 'PENDING_CONFIRM', $2, $3,
             $4, $5, FALSE,
             1, 20, 20, $4
           )`,
          [phantomOrderId, fx.studentProfileId, fx.parentAccountId, fx.monitorAccountId, fx.teacherProfileId],
        );
        await client.query(
          `INSERT INTO dream.entity_state_logs (
             id, entity_type, entity_id, from_status, to_status, actor_account_id
           ) VALUES ($1, 'COURSE_ORDER', $2, NULL, 'PENDING_CONFIRM', $3)`,
          [generateShortUuid(), phantomOrderId, fx.monitorAccountId],
        );
        throw new Error('INJECTED_MID_TX_FAILURE');
      }),
    ).rejects.toThrow('INJECTED_MID_TX_FAILURE');

    const orderRows = await pg.db.executeQuery<{ id: string }>(
      `SELECT id FROM dream.course_orders WHERE id = $1`,
      [phantomOrderId],
    );
    const logRows = await pg.db.executeQuery<{ id: string }>(
      `SELECT id FROM dream.entity_state_logs WHERE entity_id = $1`,
      [phantomOrderId],
    );
    expect(orderRows).toHaveLength(0);
    expect(logRows).toHaveLength(0);
  });
});
