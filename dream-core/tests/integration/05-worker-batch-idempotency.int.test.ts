/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { generateShortUuid } from '@topeetop/shared-core';
import {
  CourseOrderService,
  DailyCloseLessonService,
  TeacherSalaryService,
  TransferCollectionService,
} from '../../src/index.js';
import { createEphemeralPgContext, type EphemeralPgContext } from './helpers/pgTestHarness.js';
import { seedBaseEntities, type SeededFixtures } from './helpers/seedFactory.js';

describe('T5: Worker Batch Jobs Idempotency (Daily Close, Weekly Transfer, Weekly Salary)', () => {
  let pg: EphemeralPgContext;
  let fx: SeededFixtures;
  let orderService: CourseOrderService;
  let dailyCloseService: DailyCloseLessonService;
  let transferService: TransferCollectionService;
  let salaryService: TeacherSalaryService;
  let timeslotId: string;

  beforeAll(async () => {
    pg = await createEphemeralPgContext('t5_batch');
    fx = await seedBaseEntities(pg.db);
    orderService = new CourseOrderService({ db: pg.db });
    dailyCloseService = new DailyCloseLessonService({ db: pg.db });
    transferService = new TransferCollectionService({ db: pg.db });
    salaryService = new TeacherSalaryService({ db: pg.db });

    // Seed 1 paid order & schedule its timeslot on Wednesday 2026-12-09 (previous ISO week of 2026-12-14)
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
    timeslotId = ts!.id;

    await pg.db.executeTx(async (client) => {
      await client.query(
        `UPDATE dream.timeslots
         SET status = 'SCHEDULED',
             schedule_kind = 'TEMP',
             lesson_date = '2026-12-09'::date,
             slot_start_at = '09:00:00'::time,
             slot_end_at = '09:30:00'::time,
             lesson_start_at = '2026-12-09T09:00:00+08:00'::timestamptz,
             lesson_end_at = '2026-12-09T09:30:00+08:00'::timestamptz,
             original_teacher_id = $2,
             current_teacher_id = $2,
             actual_student_profile_id = $3
         WHERE id = $1`,
        [timeslotId, fx.teacherProfileId, fx.studentProfileId],
      );
      await client.query(
        `INSERT INTO dream.teacher_slot_occupancies (
           id, teacher_id, lesson_date, slot_start_at, slot_end_at,
           lesson_start_at, lesson_end_at, occupancy_kind, timeslot_id
         ) VALUES (
           $1, $2, '2026-12-09'::date, '09:00:00'::time, '09:30:00'::time,
           '2026-12-09T09:00:00+08:00'::timestamptz, '2026-12-09T09:30:00+08:00'::timestamptz,
           'LESSON_PRIMARY', $3
         )`,
        [generateShortUuid(), fx.teacherProfileId, timeslotId],
      );
    });
  });

  afterAll(async () => {
    if (pg) {
      pg.assertInvariantsClean();
      await pg.cleanup();
    }
  });

  it('closes lessons idempotently on repeated DailyCloseLessonService runs', async () => {
    const closeAt = new Date('2026-12-10T02:00:00+08:00');
    const first = await dailyCloseService.closePreviousDayLessons(closeAt);
    const second = await dailyCloseService.closePreviousDayLessons(closeAt);

    expect(first.closedCount).toBe(1);
    expect(first.closedTimeslotIds).toEqual([timeslotId]);
    expect(second.closedCount).toBe(0);
    expect(second.closedTimeslotIds).toEqual([]);
  });

  it('generates weekly transfer drafts idempotently without duplicating items', async () => {
    const mondayRef = new Date('2026-12-14T03:30:00+08:00');
    const first = await transferService.generateWeeklyDrafts(mondayRef);
    const second = await transferService.generateWeeklyDrafts(mondayRef);

    expect(first.createdOrders).toHaveLength(1);
    expect(first.createdOrders[0].totalPoints).toBe(20);
    expect(second.createdOrders).toHaveLength(0);

    const activeItems = await pg.db.executeQuery<{ id: string }>(
      `SELECT id FROM dream.transfer_order_items WHERE timeslot_id = $1 AND is_active_binding = TRUE`,
      [timeslotId],
    );
    expect(activeItems).toHaveLength(1);
  });

  it('generates weekly salary reports idempotently without duplicating reports or items', async () => {
    const mondayRef = new Date('2026-12-14T03:00:00+08:00');
    const first = await salaryService.generateWeeklyReports(mondayRef);
    const second = await salaryService.generateWeeklyReports(mondayRef);

    expect(first.createdReports).toHaveLength(1);
    expect(first.createdReports[0].actualAttendanceTotalCount).toBe(1);
    expect(second.createdReports).toHaveLength(0);

    const salaryItems = await pg.db.executeQuery<{ id: string }>(
      `SELECT id FROM dream.teacher_salary_items WHERE timeslot_id = $1`,
      [timeslotId],
    );
    expect(salaryItems).toHaveLength(1);

    const releasedFirst = await salaryService.autoReleaseTuesdayDrafts(first.weekStartDate);
    const releasedSecond = await salaryService.autoReleaseTuesdayDrafts(first.weekStartDate);
    expect(releasedFirst).toHaveLength(1);
    expect(releasedFirst[0].status).toBe('READY_TO_PAY');
    expect(releasedSecond).toHaveLength(0);
  });
});
