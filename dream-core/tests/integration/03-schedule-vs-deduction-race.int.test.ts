/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { generateShortUuid } from '@topeetop/shared-core';
import {
  CourseOrderService,
  CreditDeductionService,
  SchedulingEngineService,
} from '../../src/index.js';
import { createEphemeralPgContext, type EphemeralPgContext } from './helpers/pgTestHarness.js';
import {
  createSeededTeacherSchedulePort,
  getFutureUtc8Date,
  seedBaseEntities,
  type SeededFixtures,
} from './helpers/seedFactory.js';

describe('T3: Concurrent Scheduling vs Credit Deduction Race (Real PostgreSQL)', () => {
  let pg: EphemeralPgContext;
  let fx: SeededFixtures;
  let orderService: CourseOrderService;
  let engine: SchedulingEngineService;
  let deductionService: CreditDeductionService;
  let studentNickname: string;

  beforeAll(async () => {
    pg = await createEphemeralPgContext('t3_race');
    fx = await seedBaseEntities(pg.db);
    orderService = new CourseOrderService({ db: pg.db });
    deductionService = new CreditDeductionService({ db: pg.db });

    const studentRow = await pg.db.getOne<{ nickname: string }>(
      `SELECT nickname FROM dream.student_profiles WHERE id = $1`,
      [fx.studentProfileId],
    );
    studentNickname = studentRow!.nickname;

    engine = new SchedulingEngineService({
      db: pg.db,
      teacherScheduleQueryPort: createSeededTeacherSchedulePort(fx),
    });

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
  });

  afterAll(async () => {
    if (pg) {
      pg.assertInvariantsClean();
      await pg.cleanup();
    }
  });

  it('serializes booking the last lesson against deducting the last lesson (1 wins, 1 fails)', async () => {
    const lessonDate = getFutureUtc8Date(2);

    const [bookRes, deductRes] = await Promise.allSettled([
      engine.submitBatch(
        {
          mode: 'TEMP_1V1',
          teacherId: fx.teacherProfileId,
          studentProfileId: fx.studentProfileId,
          slots: [{ lessonDate, slotStartAt: '14:00' }],
          idempotencyKey: `race_book_${generateShortUuid()}`,
        },
        { accountId: fx.monitorAccountId, role: 'MONITOR' },
      ),
      deductionService.createManualDeduction(
        { accountId: fx.monitorAccountId, role: 'MONITOR' },
        {
          studentProfileId: fx.studentProfileId,
          groups: [
            {
              priceTierPoints: fx.priceTierPoints,
              extraPrepFeePoints: 0,
              holderId: fx.monitorAccountId,
              lessonCount: 1,
            },
          ],
          financeRemark: '并发竞态退费',
          confirmNickname: studentNickname,
          confirmTotalLessons: 1,
        },
      ),
    ]);

    const fulfilled = [bookRes, deductRes].filter((r) => r.status === 'fulfilled');
    const rejected = [bookRes, deductRes].filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const rows = await pg.db.executeQuery<{ status: string }>(
      `SELECT status FROM dream.timeslots WHERE student_profile_id = $1`,
      [fx.studentProfileId],
    );
    expect(rows).toHaveLength(1);
    expect(['SCHEDULED', 'CANCELLED']).toContain(rows[0].status);
  });
});
