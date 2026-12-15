/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { generateShortUuid } from '@topeetop/shared-core';
import {
  AttendanceAnomalyMapper,
  CourseOrderMapper,
  CourseOrderService,
  SchedulingEngineService,
  TeacherSlotOccupancyMapper,
  TimeslotMapper,
  TransferOrderMapper,
} from '../../src/index.js';
import { createEphemeralPgContext, type EphemeralPgContext } from './helpers/pgTestHarness.js';
import {
  createSeededTeacherSchedulePort,
  getFutureUtc8Date,
  seedBaseEntities,
  type SeededFixtures,
} from './helpers/seedFactory.js';

describe('T6: Core Mappers Complex SQL & Row Mapping (Real PostgreSQL)', () => {
  let pg: EphemeralPgContext;
  let fx: SeededFixtures;
  let orderService: CourseOrderService;
  let engine: SchedulingEngineService;

  let timeslotMapper: TimeslotMapper;
  let courseOrderMapper: CourseOrderMapper;
  let occupancyMapper: TeacherSlotOccupancyMapper;
  let transferOrderMapper: TransferOrderMapper;
  let anomalyMapper: AttendanceAnomalyMapper;

  let paidOrderId1: string;
  let paidOrderId2: string;
  let scheduledTsId: string;
  let scheduledDate: string;

  beforeAll(async () => {
    pg = await createEphemeralPgContext('t6_mappers');
    fx = await seedBaseEntities(pg.db);

    timeslotMapper = new TimeslotMapper(pg.db);
    courseOrderMapper = new CourseOrderMapper(pg.db);
    occupancyMapper = new TeacherSlotOccupancyMapper(pg.db);
    transferOrderMapper = new TransferOrderMapper(pg.db);
    anomalyMapper = new AttendanceAnomalyMapper(pg.db);

    orderService = new CourseOrderService({ db: pg.db });
    engine = new SchedulingEngineService({
      db: pg.db,
      teacherScheduleQueryPort: createSeededTeacherSchedulePort(fx),
    });

    const ord1 = await orderService.createOneOnOneOrder(
      { accountId: fx.monitorAccountId, role: 'MONITOR' },
      {
        studentProfileId: fx.studentProfileId,
        intendedTeacherProfileId: fx.teacherProfileId,
        hasExtraPrepFee: false,
        items: [{ priceTierId: fx.priceTierId, lessonCount: 2 }],
        receivedPoints: 40,
      },
    );
    await orderService.confirmPayment({ accountId: fx.adminAccountId, role: 'ADMIN' }, ord1.id);
    paidOrderId1 = ord1.id;

    const ord2 = await orderService.createOneOnOneOrder(
      { accountId: fx.monitorAccountId, role: 'MONITOR' },
      {
        studentProfileId: fx.studentProfileId,
        intendedTeacherProfileId: fx.teacherProfileId,
        hasExtraPrepFee: true,
        items: [{ priceTierId: fx.priceTierId, lessonCount: 1 }],
        receivedPoints: 30,
      },
    );
    await orderService.confirmPayment({ accountId: fx.adminAccountId, role: 'ADMIN' }, ord2.id);
    paidOrderId2 = ord2.id;

    scheduledDate = getFutureUtc8Date(2);
    const batch = await engine.submitBatch(
      {
        mode: 'TEMP_1V1',
        teacherId: fx.teacherProfileId,
        studentProfileId: fx.studentProfileId,
        slots: [{ lessonDate: scheduledDate, slotStartAt: '09:00' }],
        idempotencyKey: `t6_sched_${generateShortUuid()}`,
      },
      { accountId: fx.monitorAccountId, role: 'MONITOR' },
    );
    scheduledTsId = batch.slotIds[0];
  });

  afterAll(async () => {
    if (pg) {
      pg.assertInvariantsClean();
      await pg.cleanup();
    }
  });

  it('TimeslotMapper executes summary, range queries, UNNEST conflicts, and weekly booking counts', async () => {
    const summary = await timeslotMapper.listUnscheduledSummaryByStudent(fx.studentProfileId);
    expect(summary).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ priceTierPoints: 20, extraPrepFeePoints: 0, lessonCount: 1 }),
        expect.objectContaining({ priceTierPoints: 20, extraPrepFeePoints: 10, lessonCount: 1 }),
      ]),
    );

    const teacherLessons = await timeslotMapper.findTeacherLessonsInRange(
      fx.teacherProfileId,
      scheduledDate,
      scheduledDate,
    );
    expect(teacherLessons.map((t) => t.id)).toContain(scheduledTsId);

    const studentLessons = await timeslotMapper.findStudent1v1LessonsInRange(
      fx.studentProfileId,
      scheduledDate,
      scheduledDate,
    );
    expect(studentLessons.map((t) => t.id)).toContain(scheduledTsId);

    const hasConflict = await timeslotMapper.hasStudent1v1Conflict(fx.studentProfileId, [
      { lessonDate: scheduledDate, slotStartAt: '09:00' },
    ]);
    expect(hasConflict).toBe(true);

    const conflicts = await timeslotMapper.findStudent1v1Conflicts(fx.studentProfileId, [
      { lessonDate: scheduledDate, slotStartAt: '09:00' },
      { lessonDate: scheduledDate, slotStartAt: '10:30' },
    ]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].slotStartAt).toBe('09:00');

    const weeklyBooked = await timeslotMapper.countWeeklyBookedByTeachers(
      [fx.teacherProfileId, fx.subTeacherProfileId],
      scheduledDate,
      scheduledDate,
    );
    expect(weeklyBooked.get(fx.teacherProfileId)).toBe(1);
    expect(weeklyBooked.get(fx.subTeacherProfileId) ?? 0).toBe(0);
  });

  it('CourseOrderMapper executes keyset pagination, multi-student queries, and idempotent auto-renewal insert', async () => {
    const page1 = await courseOrderMapper.listParentOrdersKeyset({
      parentAccountId: fx.parentAccountId,
      studentProfileId: fx.studentProfileId,
      limit: 1,
    });
    expect(page1.items).toHaveLength(1);
    expect(page1.hasMore).toBe(true);

    const cursor = page1.items[0];
    const page2 = await courseOrderMapper.listParentOrdersKeyset({
      parentAccountId: fx.parentAccountId,
      studentProfileId: fx.studentProfileId,
      cursorTs: cursor.createdAt.toISOString(),
      cursorId: cursor.orderId,
      limit: 5,
    });
    expect(page2.items.map((i) => i.orderId)).toContain(
      cursor.orderId === paidOrderId2 ? paidOrderId1 : paidOrderId2,
    );

    const holders = await courseOrderMapper.findLatestHolderMonitorByStudents([
      fx.studentProfileId,
      fx.secondStudentProfileId,
    ]);
    expect(
      holders.find((h) => h.studentProfileId === fx.studentProfileId)?.monitorProfileId,
    ).toBe(fx.monitorProfileId);

    const renewalKey = `1v1:${fx.studentProfileId}:${fx.teacherProfileId}`;
    const cycleStart = getFutureUtc8Date(14);
    const createdAuto = await pg.db.executeTx(async (client) => {
      const first = await courseOrderMapper.createAutoRenewalOrderIdempotent(
        {
          orderKind: 'ONE_ON_ONE',
          source: 'AUTO_RENEWAL',
          status: 'PENDING_CONFIRM',
          studentProfileId: fx.studentProfileId,
          parentAccountId: fx.parentAccountId,
          holderAccountId: fx.monitorAccountId,
          intendedTeacherProfileId: fx.teacherProfileId,
          hasExtraPrepFee: false,
          totalLessons: 4,
          expectedPoints: 80,
          receivedPoints: 80,
          renewalCycleStart: cycleStart,
          renewalTargetKey: renewalKey,
          overdueCancelAt: new Date(Date.now() + 3 * 86_400_000),
          createdBy: fx.monitorAccountId,
        },
        client,
      );
      const duplicate = await courseOrderMapper.createAutoRenewalOrderIdempotent(
        {
          orderKind: 'ONE_ON_ONE',
          source: 'AUTO_RENEWAL',
          status: 'PENDING_CONFIRM',
          studentProfileId: fx.studentProfileId,
          parentAccountId: fx.parentAccountId,
          holderAccountId: fx.monitorAccountId,
          intendedTeacherProfileId: fx.teacherProfileId,
          hasExtraPrepFee: false,
          totalLessons: 4,
          expectedPoints: 80,
          receivedPoints: 80,
          renewalCycleStart: cycleStart,
          renewalTargetKey: renewalKey,
          overdueCancelAt: new Date(Date.now() + 3 * 86_400_000),
          createdBy: fx.monitorAccountId,
        },
        client,
      );
      expect(duplicate).toBeNull();
      return first;
    });
    expect(createdAuto).not.toBeNull();

    const pendingRenewals = await courseOrderMapper.findPendingRenewalByStudents([
      fx.studentProfileId,
    ]);
    expect(pendingRenewals.some((r) => r.orderId === createdAuto!.id)).toBe(true);
  });

  it('TeacherSlotOccupancyMapper executes partial ON CONFLICT hold insert, busy lookup, and cleanup', async () => {
    const holdOrderId = generateShortUuid();
    await pg.db.executeQuery(
      `INSERT INTO dream.course_orders (
         id, order_kind, source, status, student_profile_id, parent_account_id,
         holder_account_id, intended_teacher_profile_id, has_extra_prep_fee,
         total_lessons, expected_points, received_points, created_by
       ) VALUES (
         $1, 'ONE_ON_ONE', 'MANUAL', 'PENDING_CONFIRM', $2, $3,
         $4, $5, FALSE, 4, 80, 80, $4
       )`,
      [holdOrderId, fx.studentProfileId, fx.parentAccountId, fx.monitorAccountId, fx.teacherProfileId],
    );

    const inserted = await pg.db.executeTx((client) =>
      occupancyMapper.tryInsertHoldOccupancies(
        [
          {
            // Conflicts with scheduledTsId at 09:00 -> skipped by ON CONFLICT
            teacherId: fx.teacherProfileId,
            lessonDate: scheduledDate,
            slotStartAt: '09:00',
            slotEndAt: '09:30',
            lessonStartAt: new Date(`${scheduledDate}T09:00:00+08:00`),
            lessonEndAt: new Date(`${scheduledDate}T09:30:00+08:00`),
            occupancyKind: 'RENEWAL_HOLD',
            renewalOrderId: holdOrderId,
            holdStudentProfileId: fx.studentProfileId,
          },
          {
            // Free slot at 10:30 -> inserted
            teacherId: fx.teacherProfileId,
            lessonDate: scheduledDate,
            slotStartAt: '10:30',
            slotEndAt: '11:00',
            lessonStartAt: new Date(`${scheduledDate}T10:30:00+08:00`),
            lessonEndAt: new Date(`${scheduledDate}T11:00:00+08:00`),
            occupancyKind: 'RENEWAL_HOLD',
            renewalOrderId: holdOrderId,
            holdStudentProfileId: fx.studentProfileId,
          },
        ],
        client,
      ),
    );
    expect(inserted).toHaveLength(1);
    expect(inserted[0].slotStartAt).toBe('10:30');

    const busyTeachers = await occupancyMapper.findBusyTeacherIdsInSlots(
      [fx.teacherProfileId, fx.subTeacherProfileId],
      [{ lessonDate: scheduledDate, slotStartAt: '10:30' }],
    );
    expect(busyTeachers.has(fx.teacherProfileId)).toBe(true);
    expect(busyTeachers.has(fx.subTeacherProfileId)).toBe(false);

    const busySlots = await occupancyMapper.findBusySlotsByTeacherIds(
      [fx.teacherProfileId],
      [{ lessonDate: scheduledDate, slotStartAt: '10:30' }],
    );
    expect(busySlots.get(fx.teacherProfileId)).toContain('10:30');

    const deletedCount = await pg.db.executeTx((client) =>
      occupancyMapper.deleteByOrderId(holdOrderId, client),
    );
    expect(deletedCount).toBe(1);
  });

  it('TransferOrderMapper & AttendanceAnomalyMapper execute dynamic filters and lifecycle updates', async () => {
    const tr = await pg.db.executeTx((client) =>
      transferOrderMapper.create(
        {
          orderNo: `TR-${generateShortUuid().slice(0, 6)}`,
          orderType: 'WEEKLY',
          holderAccountId: fx.monitorAccountId,
          weekStartDate: '2026-12-07',
          weekEndDate: '2026-12-13',
          status: 'DRAFT_PENDING_PAY',
          totalPoints: 0,
          prePooledPoints: 0,
          cashDuePoints: 0,
          totalSlotCount: 0,
        },
        client,
      ),
    );

    const filteredDrafts = await transferOrderMapper.list({
      holderAccountId: fx.monitorAccountId,
      orderType: 'WEEKLY',
      status: 'DRAFT_PENDING_PAY',
    });
    expect(filteredDrafts.map((o) => o.id)).toContain(tr.id);

    const submitted = await pg.db.executeTx((client) =>
      transferOrderMapper.submitProof(tr.id, { proofFileKeys: ['k1.png'] }, client),
    );
    expect(submitted?.status).toBe('PENDING_CONFIRM');

    const rejected = await pg.db.executeTx((client) =>
      transferOrderMapper.rejectToDraft(tr.id, 'Need clearer image', client),
    );
    expect(rejected?.status).toBe('DRAFT_PENDING_PAY');

    const voided = await pg.db.executeTx((client) =>
      transferOrderMapper.markVoided(tr.id, 'Test cleanup', client),
    );
    expect(voided?.status).toBe('VOIDED');

    const anomaly = await pg.db.executeTx((client) =>
      anomalyMapper.create(
        {
          recordDomain: 'STUDENT',
          studentProfileId: fx.studentProfileId,
          timeslotId: scheduledTsId,
          slotKind: 'ONE_ON_ONE',
          anomalyType: 'STUDENT_SAME_DAY_LEAVE',
          timeWindowBucket: 'H3_TO_24H',
          hoursBeforeStart: 10,
          isIrregularCounted: false,
          weekStartDate: '2026-12-07',
          sourceRole: 'MONITOR',
          operatorId: fx.monitorAccountId,
          reason: 'Mapper test',
        },
        client,
      ),
    );

    const activeByTs = await anomalyMapper.findActiveByTimeslotIds([scheduledTsId]);
    expect(activeByTs.map((a) => a.id)).toContain(anomaly.id);

    const listed = await anomalyMapper.list({
      recordDomain: 'STUDENT',
      studentProfileId: fx.studentProfileId,
      weekStartDate: '2026-12-07',
      status: 'ACTIVE',
    });
    expect(listed.map((a) => a.id)).toContain(anomaly.id);
    expect(await anomalyMapper.countActiveByStudent(fx.studentProfileId)).toBe(1);

    await pg.db.executeTx((client) =>
      anomalyMapper.revokeActiveByTimeslot(scheduledTsId, client),
    );
    expect(await anomalyMapper.countActiveByStudent(fx.studentProfileId)).toBe(0);
  });
});
