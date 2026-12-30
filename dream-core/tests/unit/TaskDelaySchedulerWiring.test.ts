/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ASYNC_TASK_KEYS,
  AutoRenewalBatchWorkflow,
  AutoRenewalReleaseService,
  CourseOrderService,
  LeaveAndRescheduleService,
  MAX_TASK_RELAY_DELAY_MS,
  NoopTaskDelaySchedulerStub,
  RenewalReminderService,
  SubstitutionService,
  buildLeaveExpireIdempotencyKey,
  buildRenewalExpireIdempotencyKey,
  buildRenewalT48hIdempotencyKey,
  type CourseOrderRecord,
  type GroupClassRecord,
  type MonitorProfileRecord,
  type PriceTierRecord,
  type StudentProfileRecord,
  type TaskDelaySchedulerPort,
  type TeacherProfileRecord,
  type TimeslotRecord,
} from '../../src/index.js';

function createMockDb(): { client: PoolClient; db: { executeTx: jest.Mock } } {
  const client = { query: jest.fn(), release: jest.fn() } as unknown as PoolClient;
  const db = {
    executeTx: jest.fn(async (cb: (c: PoolClient) => Promise<unknown>) => cb(client)),
  };
  return { client, db };
}

function createSchedulerPort(): jest.Mocked<TaskDelaySchedulerPort> {
  return {
    isReady: jest.fn().mockReturnValue(true),
    scheduleDelayedTask: jest.fn().mockResolvedValue({ scheduled: true, taskId: 'tsk000000001' }),
    cancelDelayedTask: jest.fn().mockResolvedValue({ cancelled: true }),
  };
}

function makeOrder(overrides: Partial<CourseOrderRecord> = {}): CourseOrderRecord {
  return {
    id: 'ord000000001',
    orderKind: 'ONE_ON_ONE',
    source: 'AUTO_RENEWAL',
    status: 'PENDING_CONFIRM',
    studentProfileId: 'stu000000001',
    parentAccountId: 'accParent001',
    classId: null,
    holderAccountId: 'accHolder001',
    intendedTeacherProfileId: 'tch000000001',
    hasExtraPrepFee: false,
    totalLessons: 4,
    expectedPoints: 480,
    receivedPoints: 480,
    forceSubmitReason: null,
    cancelReason: null,
    negotiationStatus: null,
    negotiationTags: null,
    negotiationNote: null,
    hasProof: false,
    preScheduleKind: null,
    idempotencyKey: null,
    renewalCycleStart: '2026-02-02',
    renewalTargetKey: '1v1:stu000000001:tch000000001',
    holdSkippedWeeks: null,
    overdueCancelAt: new Date('2026-02-03T00:00:00Z'),
    holdSkipReason: null,
    linkedDissolvedClassId: null,
    businessRemark: null,
    editVersion: 0,
    createdBy: 'SYSTEM',
    createdAt: new Date('2026-01-30T00:00:00Z'),
    updatedAt: new Date('2026-01-30T00:00:00Z'),
    ...overrides,
  };
}

function makeTimeslot(overrides: Partial<TimeslotRecord> = {}): TimeslotRecord {
  return {
    id: 'ts0000000001',
    slotKind: 'ONE_ON_ONE',
    status: 'SCHEDULED',
    orderId: 'ord000000001',
    studentProfileId: 'stu000000001',
    classId: null,
    holderAccountId: 'accHolder001',
    priceTierPoints: 120,
    extraPrepFeePoints: 0,
    totalPoints: 120,
    scheduleKind: 'FIXED',
    cancelledReason: null,
    lessonDate: '2026-02-02',
    slotStartAt: '09:00',
    slotEndAt: '09:30',
    lessonStartAt: new Date('2026-02-02T01:00:00Z'),
    lessonEndAt: new Date('2026-02-02T01:30:00Z'),
    originalTeacherId: 'tch000000001',
    currentTeacherId: 'tch000000001',
    actualStudentProfileId: 'stu000000001',
    leaveState: 'NONE',
    scheduleBatchId: null,
    completedAt: null,
    transferNote: null,
    handoverTransferOrderId: null,
    createdAt: new Date('2026-01-05T00:00:00Z'),
    updatedAt: new Date('2026-01-05T00:00:00Z'),
    ...overrides,
  };
}

describe('TaskDelaySchedulerPort & Phase 3A Wiring', () => {
  it('NoopTaskDelaySchedulerStub reports not ready and returns safe defaults', async () => {
    const stub = new NoopTaskDelaySchedulerStub();
    expect(stub.isReady()).toBe(false);
    await expect(stub.scheduleDelayedTask()).resolves.toEqual({
      scheduled: false,
      taskId: null,
      skippedReason: 'SCHEDULER_NOT_READY',
    });
    await expect(stub.cancelDelayedTask()).resolves.toEqual({ cancelled: false });
  });

  describe('AutoRenewalBatchWorkflow ASYNC-T1 & ASYNC-T2 scheduling', () => {
    const ANCHOR = '2026-01-05';
    const WEEK4_NOW = new Date('2026-01-30T00:30:00Z');
    const CYCLE_WEEKS = ['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26'];

    function buildWorkflow(
      schedulerPort: TaskDelaySchedulerPort,
      reservedLessonStartUtc8: Date,
      kind: 'ONE_ON_ONE' | 'GROUP' = 'ONE_ON_ONE'
    ): AutoRenewalBatchWorkflow {
      const { db } = createMockDb();
      const lessons = CYCLE_WEEKS.map((date, idx) =>
        makeTimeslot({
          id: `ts${idx}`,
          slotKind: kind,
          scheduleKind: kind === 'ONE_ON_ONE' ? 'FIXED' : null,
          studentProfileId: kind === 'ONE_ON_ONE' ? 'stu000000001' : null,
          classId: kind === 'GROUP' ? 'cls000000001' : null,
          originalTeacherId: kind === 'ONE_ON_ONE' ? 'tch000000001' : null,
          currentTeacherId: kind === 'ONE_ON_ONE' ? 'tch000000001' : null,
          lessonDate: date,
          slotStartAt: '09:00',
        })
      );

      const teacher: TeacherProfileRecord = {
        id: 'tch000000001',
        accountId: 'accTeacher01',
        status: 'ACTIVE',
        displayName: 'Teacher A',
        monitorProfileId: 'mon000000001',
        nationalityTimezone: 'Asia/Shanghai',
        currentPriceTierId: 'prt000000001',
        introZh: '',
        introEn: '',
        photoKey: null,
        avatarCropKey: null,
        avatarCropSourceKey: null,
        galleryPhotos: [],
        videoKey: null,
        classinQrKey: null,
        resignationDate: null,
        resignationSetBy: null,
        resignationSetAt: null,
        resignedAt: null,
        reactivatedAt: null,
        reactivateCount: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      };
      const monitor: MonitorProfileRecord = {
        id: 'mon000000001',
        accountId: 'accMon00001',
        status: 'ACTIVE',
        displayName: 'Monitor A',
        phone: null,
        wechatQrKey: null,
        appointedBy: null,
        appointedAt: new Date(),
        handoverFrozenAt: null,
        handoverExpiresAt: null,
        resignedAt: null,
        resignedBy: null,
        isPlatformDirect: false,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      };
      const student: StudentProfileRecord = {
        id: 'stu000000001',
        accountId: 'accParent001',
        status: 'ACTIVE',
        realName: 'Alice',
        englishName: 'Alice',
        surnameInitial: 'Z',
        age: 12,
        nickname: 'AliceZ12',
        nicknameSuffix: '12',
        gender: 'female',
        birthDate: null,
        avatarKey: null,
        preferredCourseTypeIds: [],
        archiveReasonType: null,
        preferredScheduleSlots: [],
        studentNote: '',
        noteVersion: 0,
        schedulePrefVersion: 0,
        trialOwnerMonitorId: null,
        trialContact: null,
        contactInfo: '',
        classinQrKey: null,
        claimedAt: null,
        archivedAt: null,
        reactivatedAt: null,
        reactivateCount: 0,
        lastTrialTsSettledAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      };
      const cls: GroupClassRecord = {
        id: 'cls000000001',
        name: 'Class A',
        shortName: 'ClsA',
        monitorProfileId: 'mon000000001',
        teacherProfileId: 'tch000000001',
        maxStudents: 4,
        feePointsPerLesson: 80,
        status: 'ACTIVE',
        hasEverOrdered: true,
        firstScheduledAt: null,
        autoRenewalPaused: false,
        dissolveReason: null,
        dissolveDisposition: null,
        dissolveRemark: null,
        dissolvedAt: null,
        archivedAt: null,
        createdBy: 'accMon00001',
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      };
      const tier: PriceTierRecord = {
        id: 'prt000000001',
        points: 120,
        icon: '🍭',
        labelZh: '120',
        labelEn: '120',
        status: 'ACTIVE',
        createdBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      };

      const createdOrder = makeOrder({
        id: 'ordAuto00001',
        orderKind: kind,
        overdueCancelAt: reservedLessonStartUtc8,
      });

      return new AutoRenewalBatchWorkflow({
        db: db as unknown as never,
        systemConfigService: {
          getGlobalCycleAnchorMonday: jest.fn().mockResolvedValue(ANCHOR),
          getAutoRenewalUrgentRemindHours: jest.fn().mockResolvedValue(48),
        } as unknown as never,
        timeslotMapper: {
          listFixedCycleLessonsForRenewal: jest.fn().mockResolvedValue(lessons),
        } as unknown as never,
        teacherProfileMapper: { findById: jest.fn().mockResolvedValue(teacher) } as unknown as never,
        monitorProfileMapper: {
          findById: jest.fn().mockResolvedValue(monitor),
          findByAccountId: jest.fn().mockResolvedValue(monitor),
        } as unknown as never,
        studentProfileMapper: { findById: jest.fn().mockResolvedValue(student) } as unknown as never,
        classMapper: { findById: jest.fn().mockResolvedValue(cls) } as unknown as never,
        priceTierMapper: { listAll: jest.fn().mockResolvedValue([tier]) } as unknown as never,
        courseOrderMapper: {
          findAutoRenewalNonCancelled: jest.fn().mockResolvedValue(null),
          createAutoRenewalOrderIdempotent: jest.fn().mockResolvedValue(createdOrder),
          updateAutoRenewalBoundary: jest.fn().mockResolvedValue(createdOrder),
        } as unknown as never,
        courseOrderItemMapper: { bulkInsert: jest.fn().mockResolvedValue([]) } as unknown as never,
        scheduleHoldPort: {
          isReady: jest.fn().mockReturnValue(true),
          reserveHolds: jest.fn().mockResolvedValue({
            reservedSlots: [{ lessonStartAtUtc8: reservedLessonStartUtc8 }],
          }),
        } as unknown as never,
        teacherPricingPort: {
          getEffectiveTierOnDate: jest
            .fn()
            .mockResolvedValue({ priceTierId: 'prt000000001', pricePoints: 120 }),
        },
        entityStateLogMapper: { append: jest.fn().mockResolvedValue(undefined) } as unknown as never,
        notificationPort: {
          dispatchAfterCommit: jest.fn().mockResolvedValue(undefined),
        },
        taskDelaySchedulerPort: schedulerPort,
      });
    }

    it('schedules ASYNC-T1 and ASYNC-T2 for 1v1 order within 7 days', async () => {
      const scheduler = createSchedulerPort();
      // 3 days after WEEK4_NOW -> overdueCancelAt = lessonStart - 24h = 2 days after WEEK4_NOW
      const reservedLessonStart = new Date(WEEK4_NOW.getTime() + 3 * 24 * 60 * 60 * 1000);
      const workflow = buildWorkflow(scheduler, reservedLessonStart, 'ONE_ON_ONE');

      const result = await workflow.runMondayAutoRenewalScan(WEEK4_NOW);

      expect(result.generatedOrderCount).toBe(1);
      expect(scheduler.scheduleDelayedTask).toHaveBeenCalledTimes(2);
      expect(scheduler.scheduleDelayedTask).toHaveBeenNthCalledWith(1, {
        taskKey: ASYNC_TASK_KEYS.RENEWAL_T48H_REMIND,
        idempotencyKey: buildRenewalT48hIdempotencyKey('ordAuto00001'),
        scheduleAt: new Date(reservedLessonStart.getTime() - 48 * 60 * 60 * 1000),
        payload: { orderId: 'ordAuto00001' },
      });
      expect(scheduler.scheduleDelayedTask).toHaveBeenNthCalledWith(2, {
        taskKey: ASYNC_TASK_KEYS.RENEWAL_EXPIRE_VOID,
        idempotencyKey: buildRenewalExpireIdempotencyKey('ordAuto00001'),
        scheduleAt: new Date(reservedLessonStart.getTime() - 24 * 60 * 60 * 1000),
        payload: { orderId: 'ordAuto00001' },
      });
    });

    it('skips scheduling tasks when remindAt is in the past (already inside remind window)', async () => {
      const scheduler = createSchedulerPort();
      // 1 day after WEEK4_NOW -> overdueCancelAt = WEEK4_NOW (in the past / at boundary)
      // remindAt = overdueCancelAt - 24h (in the past)
      const reservedLessonStart = new Date(WEEK4_NOW.getTime() + 24 * 60 * 60 * 1000);
      const workflow = buildWorkflow(scheduler, reservedLessonStart, 'ONE_ON_ONE');

      const result = await workflow.runMondayAutoRenewalScan(WEEK4_NOW);

      expect(result.generatedOrderCount).toBe(1);
      expect(scheduler.scheduleDelayedTask).not.toHaveBeenCalled();
    });

    it('does not fail workflow when scheduler throws', async () => {
      const scheduler = createSchedulerPort();
      scheduler.scheduleDelayedTask.mockRejectedValue(new Error('network down'));
      const reservedLessonStart = new Date(WEEK4_NOW.getTime() + 3 * 24 * 60 * 60 * 1000);
      const workflow = buildWorkflow(scheduler, reservedLessonStart, 'ONE_ON_ONE');

      const result = await workflow.runMondayAutoRenewalScan(WEEK4_NOW);
      expect(result.generatedOrderCount).toBe(1);
    });
  });

  describe('CourseOrderService delayed task cancellations', () => {
    it('cancels T1 and T2 on confirmPayment for non-idempotent AUTO_RENEWAL order', async () => {
      const scheduler = createSchedulerPort();
      const { db } = createMockDb();
      const order = makeOrder({ id: 'ordConfirm01', status: 'PENDING_CONFIRM', source: 'AUTO_RENEWAL' });
      const paidOrder = makeOrder({ id: 'ordConfirm01', status: 'PAID', source: 'AUTO_RENEWAL' });

      const service = new CourseOrderService({
        db: db as unknown as never,
        courseOrderMapper: {
          findByIdForUpdate: jest.fn().mockResolvedValue(order),
          markPaid: jest.fn().mockResolvedValue(paidOrder),
        } as unknown as never,
        courseOrderItemMapper: {
          listByOrderId: jest.fn().mockResolvedValue([
            { id: 'itm1', orderId: order.id, lineNo: 1, priceTierId: 'prt1', priceTierPoints: 120, lessonCount: 4, allocatedPoints: 480 },
          ]),
        } as unknown as never,
        timeslotMapper: {
          bulkInsertUnscheduled: jest.fn().mockResolvedValue([]),
        } as unknown as never,
        entityStateLogMapper: { append: jest.fn().mockResolvedValue(undefined) } as unknown as never,
        taskDelaySchedulerPort: scheduler,
      });

      const res = await service.confirmPayment(
        { accountId: 'accHolder001', role: 'MONITOR' },
        'ordConfirm01'
      );

      expect(res.idempotent).toBe(false);
      expect(scheduler.cancelDelayedTask).toHaveBeenCalledTimes(2);
      expect(scheduler.cancelDelayedTask).toHaveBeenCalledWith(
        buildRenewalT48hIdempotencyKey('ordConfirm01')
      );
      expect(scheduler.cancelDelayedTask).toHaveBeenCalledWith(
        buildRenewalExpireIdempotencyKey('ordConfirm01')
      );
    });

    it('cancels T1 and T2 on cancelOrder for AUTO_RENEWAL order', async () => {
      const scheduler = createSchedulerPort();
      const { db } = createMockDb();
      const order = makeOrder({ id: 'ordCancel001', status: 'PENDING_CONFIRM', source: 'AUTO_RENEWAL' });
      const cancelledOrder = makeOrder({ id: 'ordCancel001', status: 'CANCELLED', source: 'AUTO_RENEWAL' });

      const service = new CourseOrderService({
        db: db as unknown as never,
        courseOrderMapper: {
          findByIdForUpdate: jest.fn().mockResolvedValue(order),
          markCancelled: jest.fn().mockResolvedValue(cancelledOrder),
        } as unknown as never,
        entityStateLogMapper: { append: jest.fn().mockResolvedValue(undefined) } as unknown as never,
        taskDelaySchedulerPort: scheduler,
      });

      await service.cancelOrder(
        { accountId: 'accHolder001', role: 'MONITOR' },
        'ordCancel001',
        { expectedEditVersion: 0, reason: 'No longer needed' }
      );

      expect(scheduler.cancelDelayedTask).toHaveBeenCalledTimes(2);
      expect(scheduler.cancelDelayedTask).toHaveBeenCalledWith(
        buildRenewalT48hIdempotencyKey('ordCancel001')
      );
      expect(scheduler.cancelDelayedTask).toHaveBeenCalledWith(
        buildRenewalExpireIdempotencyKey('ordCancel001')
      );
    });

    it('cancels only T2 on addOrderProofs for AUTO_RENEWAL order', async () => {
      const scheduler = createSchedulerPort();
      const { db } = createMockDb();
      const order = makeOrder({ id: 'ordProof0001', status: 'PENDING_CONFIRM', source: 'AUTO_RENEWAL' });

      const service = new CourseOrderService({
        db: db as unknown as never,
        courseOrderMapper: {
          findByIdForUpdate: jest.fn().mockResolvedValue(order),
          markHasProof: jest.fn().mockResolvedValue(undefined),
        } as unknown as never,
        courseOrderProofMapper: {
          listByOrderId: jest.fn().mockResolvedValue([]),
          bulkInsert: jest.fn().mockResolvedValue([
            { id: 'prf1', orderId: order.id, objectKey: 'proof/1.png', uploadedBy: 'accParent001', uploaderRole: 'PARENT', createdAt: new Date() },
          ]),
        } as unknown as never,
        taskDelaySchedulerPort: scheduler,
      });

      await service.addOrderProofs(
        { accountId: 'accParent001', role: 'PARENT' },
        'ordProof0001',
        ['proof/1.png']
      );

      expect(scheduler.cancelDelayedTask).toHaveBeenCalledTimes(1);
      expect(scheduler.cancelDelayedTask).toHaveBeenCalledWith(
        buildRenewalExpireIdempotencyKey('ordProof0001')
      );
    });
  });

  describe('LeaveAndRescheduleService & SubstitutionService ASYNC-T3 wiring', () => {
    it('schedules ASYNC-T3 on submitTeacherLeave for 1v1 slots within 7 days', async () => {
      const scheduler = createSchedulerPort();
      const { db } = createMockDb();
      const now = new Date('2026-02-01T00:00:00Z');
      const within7dEnd = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
      const beyond7dEnd = new Date(now.getTime() + MAX_TASK_RELAY_DELAY_MS + 60_000);

      const tsWithin = makeTimeslot({
        id: 'tsLeave00001',
        slotKind: 'ONE_ON_ONE',
        slotStartAt: '09:00',
        lessonStartAt: new Date(within7dEnd.getTime() - 30 * 60_000),
        lessonEndAt: within7dEnd,
      });
      const tsBeyond = makeTimeslot({
        id: 'tsLeave00002',
        slotKind: 'ONE_ON_ONE',
        slotStartAt: '09:30',
        lessonStartAt: new Date(beyond7dEnd.getTime() - 30 * 60_000),
        lessonEndAt: beyond7dEnd,
      });
      const tsGroup = makeTimeslot({
        id: 'tsLeave00003',
        slotKind: 'GROUP',
        classId: 'cls1',
        slotStartAt: '10:00',
        lessonStartAt: new Date(within7dEnd.getTime() - 30 * 60_000),
        lessonEndAt: within7dEnd,
      });

      const service = new LeaveAndRescheduleService({
        db: db as unknown as never,
        now: () => now,
        timeslotMapper: {
          findTeacherScheduledOnDateForUpdate: jest
            .fn()
            .mockResolvedValue([tsWithin, tsBeyond, tsGroup]),
          updateLeaveState: jest.fn().mockResolvedValue(undefined),
        } as unknown as never,
        teacherOwnershipPort: {
          getTeacherOwnership: jest.fn().mockResolvedValue({ monitorProfileId: 'mon1' }),
        },
        teacherLeaveSlotMapper: {
          findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
          bulkInsertActive: jest.fn().mockResolvedValue([]),
        } as unknown as never,
        teacherLeaveRequestMapper: {
          create: jest.fn().mockResolvedValue({ id: 'tlr1' }),
        } as unknown as never,
        substitutionTicketMapper: {
          create: jest.fn().mockResolvedValue({ id: 'tik1' }),
        } as unknown as never,
        attendanceAnomalyMapper: { create: jest.fn().mockResolvedValue({}) } as unknown as never,
        entityStateLogMapper: { append: jest.fn().mockResolvedValue(undefined) } as unknown as never,
        operationRecordMapper: { append: jest.fn().mockResolvedValue({ id: 'op1' }) } as unknown as never,
        taskDelaySchedulerPort: scheduler,
      });

      await service.submitTeacherLeave(
        {
          teacherId: 'tch000000001',
          lessonDate: '2026-02-02',
          slotStartAts: ['09:00', '09:30', '10:00'],
          reason: 'Sick leave',
        },
        { accountId: 'accTch1', role: 'TEACHER', teacherProfileId: 'tch000000001' }
      );

      expect(scheduler.scheduleDelayedTask).toHaveBeenCalledTimes(1);
      expect(scheduler.scheduleDelayedTask).toHaveBeenCalledWith({
        taskKey: ASYNC_TASK_KEYS.LEAVE_EXPIRE_RELEASE,
        idempotencyKey: buildLeaveExpireIdempotencyKey('tsLeave00001'),
        scheduleAt: within7dEnd,
        payload: { timeslotId: 'tsLeave00001' },
      });
    });

    it('cancels ASYNC-T3 on assignTicket', async () => {
      const scheduler = createSchedulerPort();
      const { db } = createMockDb();
      const now = new Date('2026-02-01T00:00:00Z');
      const ts = makeTimeslot({
        id: 'tsAssign0001',
        leaveState: 'PENDING_REASSIGN',
        lessonStartAt: new Date('2026-02-02T01:00:00Z'),
      });

      const service = new SubstitutionService({
        db: db as unknown as never,
        now: () => now,
        substitutionTicketMapper: {
          findByIdForUpdate: jest.fn().mockResolvedValue({
            id: 'tik000000001',
            timeslotId: ts.id,
            status: 'PENDING_ASSIGN',
            originalTeacherId: 'tch000000001',
          }),
          markAssigned: jest.fn().mockResolvedValue({ id: 'tik000000001', status: 'ASSIGNED' }),
        } as unknown as never,
        timeslotMapper: {
          findByIdForUpdate: jest.fn().mockResolvedValue(ts),
          assignSubstituteTeacher: jest.fn().mockResolvedValue(undefined),
        } as unknown as never,
        teacherOwnershipPort: {
          getTeacherOwnership: jest.fn().mockResolvedValue({ monitorProfileId: 'mon1' }),
        },
        occupancyMapper: {
          findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set()),
          insertOccupanciesStrict: jest.fn().mockResolvedValue(undefined),
        } as unknown as never,
        teacherLeaveSlotMapper: {
          findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        } as unknown as never,
        entityStateLogMapper: { append: jest.fn().mockResolvedValue(undefined) } as unknown as never,
        operationRecordMapper: { append: jest.fn().mockResolvedValue({ id: 'op1' }) } as unknown as never,
        taskDelaySchedulerPort: scheduler,
      });

      await service.assignTicket(
        {
          ticketId: 'tik000000001',
          subTeacherId: 'tchSub000001',
          attribution: 'TEACHER_REASON',
        },
        { accountId: 'accAdmin001', role: 'ADMIN' }
      );

      expect(scheduler.cancelDelayedTask).toHaveBeenCalledTimes(1);
      expect(scheduler.cancelDelayedTask).toHaveBeenCalledWith(
        buildLeaveExpireIdempotencyKey('tsAssign0001')
      );
    });
  });

  describe('Single-entity idempotent handlers', () => {
    it('RenewalReminderService.sendOrderRenewalReminderById dispatches reminder or skips idempotently', async () => {
      const dispatchAfterCommit = jest.fn().mockResolvedValue(undefined);
      const findById = jest.fn();
      const service = new RenewalReminderService({
        courseOrderMapper: { findById } as unknown as never,
        systemConfigService: {
          getAutoRenewalUrgentRemindHours: jest.fn().mockResolvedValue(48),
        } as unknown as never,
        notificationPort: { dispatchAfterCommit },
      });

      const overdueCancelAt = new Date('2026-02-03T00:00:00Z');
      const nowInWindow = new Date('2026-02-02T12:00:00Z');

      findById.mockResolvedValueOnce(makeOrder({ id: 'ord1', status: 'PENDING_CONFIRM', overdueCancelAt }));
      await expect(service.sendOrderRenewalReminderById('ord1', nowInWindow)).resolves.toEqual({
        reminded: true,
      });
      expect(dispatchAfterCommit).toHaveBeenCalledTimes(1);

      findById.mockResolvedValueOnce(makeOrder({ id: 'ord1', status: 'PAID', overdueCancelAt }));
      await expect(service.sendOrderRenewalReminderById('ord1', nowInWindow)).resolves.toEqual({
        reminded: false,
        skippedReason: 'ORDER_NOT_PENDING_CONFIRM',
      });
      expect(dispatchAfterCommit).toHaveBeenCalledTimes(1);
    });

    it('AutoRenewalReleaseService.releaseOverdueOrderById releases overdue order silently and skips PAID', async () => {
      const { db } = createMockDb();
      const findById = jest.fn();
      const findByIdForUpdate = jest.fn();
      const markCancelled = jest.fn();
      const dispatchAfterCommit = jest.fn().mockResolvedValue(undefined);

      const service = new AutoRenewalReleaseService({
        db: db as unknown as never,
        courseOrderMapper: {
          findById,
          findByIdForUpdate,
          markCancelled,
          listAutoRenewalByTarget: jest.fn().mockResolvedValue([]),
        } as unknown as never,
        entityStateLogMapper: {
          append: jest.fn().mockResolvedValue(undefined),
          hasReason: jest.fn().mockResolvedValue(false),
        } as unknown as never,
        notificationPort: { dispatchAfterCommit },
      });

      const now = new Date('2026-02-03T01:00:00Z');
      const pendingOrder = makeOrder({ id: 'ordRel1', status: 'PENDING_CONFIRM' });
      const cancelledOrder = makeOrder({ id: 'ordRel1', status: 'CANCELLED' });

      findById.mockResolvedValueOnce(pendingOrder);
      findByIdForUpdate.mockResolvedValueOnce(pendingOrder);
      markCancelled.mockResolvedValueOnce(cancelledOrder);

      await expect(service.releaseOverdueOrderById('ordRel1', now)).resolves.toEqual({
        action: 'released',
      });
      // OVERDUE_RELEASED is a silent boundary: cancellation never dispatches M4.
      expect(dispatchAfterCommit).not.toHaveBeenCalled();

      findById.mockResolvedValueOnce(makeOrder({ id: 'ordRel1', status: 'PAID' }));
      await expect(service.releaseOverdueOrderById('ordRel1', now)).resolves.toEqual({
        action: 'skipped',
      });
      expect(dispatchAfterCommit).not.toHaveBeenCalled();
    });

    it('SubstitutionService.releasePendingSubstitutionByTimeslotId releases expired slot and skips COMPLETED', async () => {
      const { db } = createMockDb();
      const findByIdForUpdate = jest.fn();
      const dispatchAfterCommit = jest.fn().mockResolvedValue(undefined);

      const service = new SubstitutionService({
        db: db as unknown as never,
        timeslotMapper: {
          findByIdForUpdate,
          unscheduleToPool: jest.fn().mockResolvedValue(undefined),
        } as unknown as never,
        occupancyMapper: {
          deleteByTimeslotIdAndKind: jest.fn().mockResolvedValue(undefined),
        } as unknown as never,
        substitutionTicketMapper: {
          findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        } as unknown as never,
        teacherLeaveSlotMapper: {
          deactivateByTimeslotIds: jest.fn().mockResolvedValue([]),
        } as unknown as never,
        entityStateLogMapper: { append: jest.fn().mockResolvedValue(undefined) } as unknown as never,
        notificationPort: { dispatchAfterCommit },
      });

      const now = new Date('2026-02-02T02:00:00Z');
      findByIdForUpdate.mockResolvedValueOnce(
        makeTimeslot({
          id: 'tsSubRel1',
          status: 'SCHEDULED',
          leaveState: 'PENDING_REASSIGN',
          lessonEndAt: new Date('2026-02-02T01:30:00Z'),
        })
      );

      await expect(service.releasePendingSubstitutionByTimeslotId('tsSubRel1', now)).resolves.toEqual({
        released: true,
      });
      expect(dispatchAfterCommit).toHaveBeenCalledTimes(1);

      findByIdForUpdate.mockResolvedValueOnce(
        makeTimeslot({
          id: 'tsSubRel1',
          status: 'COMPLETED',
          leaveState: 'PENDING_REASSIGN',
        })
      );
      await expect(service.releasePendingSubstitutionByTimeslotId('tsSubRel1', now)).resolves.toEqual({
        released: false,
        skippedReason: 'NOT_SCHEDULED',
      });
      expect(dispatchAfterCommit).toHaveBeenCalledTimes(1);
    });
  });
});
