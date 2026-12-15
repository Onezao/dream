/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { generateShortUuid } from '@topeetop/shared-core';
import { CourseOrderService } from '../../src/index.js';
import { createEphemeralPgContext, type EphemeralPgContext } from './helpers/pgTestHarness.js';
import { seedBaseEntities, type SeededFixtures } from './helpers/seedFactory.js';

describe('T2: Order Confirm Payment Idempotency & Optimistic Lock (Real PostgreSQL)', () => {
  let pg: EphemeralPgContext;
  let fx: SeededFixtures;
  let orderService: CourseOrderService;

  beforeAll(async () => {
    pg = await createEphemeralPgContext('t2_order');
    fx = await seedBaseEntities(pg.db);
    orderService = new CourseOrderService({
      db: pg.db,
      teacherPricingPort: {
        async getEffectiveTierOnDate() {
          return { tierId: fx.priceTierId, points: fx.priceTierPoints };
        },
      },
    });
  });

  afterAll(async () => {
    if (pg) {
      pg.assertInvariantsClean();
      await pg.cleanup();
    }
  });

  it('creates exact timeslots once when confirmPayment is called concurrently twice', async () => {
    const order = await orderService.createOneOnOneOrder(
      { accountId: fx.monitorAccountId, role: 'MONITOR' },
      {
        studentProfileId: fx.studentProfileId,
        intendedTeacherProfileId: fx.teacherProfileId,
        hasExtraPrepFee: false,
        items: [{ priceTierId: fx.priceTierId, lessonCount: 4 }],
        receivedPoints: 80,
      },
    );

    const [res1, res2] = await Promise.all([
      orderService.confirmPayment({ accountId: fx.adminAccountId, role: 'ADMIN' }, order.id),
      orderService.confirmPayment({ accountId: fx.adminAccountId, role: 'ADMIN' }, order.id),
    ]);

    expect(res1.order.status).toBe('PAID');
    expect(res2.order.status).toBe('PAID');
    expect([res1.idempotent, res2.idempotent].sort()).toEqual([false, true]);

    const timeslots = await pg.db.executeQuery<{ id: string }>(
      `SELECT id FROM dream.timeslots WHERE order_id = $1`,
      [order.id],
    );
    expect(timeslots).toHaveLength(4);
  });

  it('rejects concurrent updateAutoRenewalOrder with stale expectedEditVersion (409)', async () => {
    const orderId = generateShortUuid();
    await pg.db.executeQuery(
      `INSERT INTO dream.course_orders (
         id, order_kind, source, status, student_profile_id, parent_account_id,
         holder_account_id, intended_teacher_profile_id, has_extra_prep_fee,
         total_lessons, expected_points, received_points, renewal_cycle_start, renewal_target_key,
         overdue_cancel_at, edit_version, created_by
       ) VALUES (
         $1, 'ONE_ON_ONE', 'AUTO_RENEWAL', 'PENDING_CONFIRM', $2, $3,
         $4, $5, FALSE,
         4, 80, 80, '2026-12-21'::date, $6,
         NOW() + INTERVAL '3 days', 0, $4
       )`,
      [
        orderId,
        fx.studentProfileId,
        fx.parentAccountId,
        fx.monitorAccountId,
        fx.teacherProfileId,
        `1v1:${fx.studentProfileId}:${fx.teacherProfileId}`,
      ],
    );

    const [u1, u2] = await Promise.allSettled([
      orderService.updateAutoRenewalOrder(
        { accountId: fx.monitorAccountId, role: 'MONITOR' },
        orderId,
        {
          expectedEditVersion: 0,
          lessonCount: 8,
          receivedPoints: 160,
          holdSlots: [],
        },
      ),
      orderService.updateAutoRenewalOrder(
        { accountId: fx.monitorAccountId, role: 'MONITOR' },
        orderId,
        {
          expectedEditVersion: 0,
          lessonCount: 12,
          receivedPoints: 240,
          holdSlots: [],
        },
      ),
    ]);

    const fulfilled = [u1, u2].filter((r) => r.status === 'fulfilled');
    const rejected = [u1, u2].filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    if (rejected[0].status === 'rejected') {
      expect((rejected[0].reason as { statusCode?: number }).statusCode).toBe(409);
    }
  });
});
