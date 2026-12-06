/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import {
  AdminAccountPort,
  AuditLogMapper,
  ClassOrderLockPort,
  CourseOrderItemMapper,
  CourseOrderMapper,
  CourseOrderProofMapper,
  CourseOrderReallocationLogMapper,
  CourseOrderRecord,
  CourseOrderService,
  EntityStateLogMapper,
  OrderActorContext,
  OrderTeacherPricingPort,
  PriceTierMapper,
  ScheduleHoldPort,
  StudentProfileMapper,
  TimeslotMapper,
  TimeslotRecord,
  computeExpectedPoints,
  computeReferenceLeaveQuota,
  fissionGroupSnapshots,
  fissionOneOnOneSnapshots,
} from '../../src/index.js';
import type { StudentProfileRecord } from '../../src/types/studentProfile.types.js';

function createMockDb(): { db: DatabaseService; client: PoolClient } {
  const client = { query: jest.fn() } as unknown as PoolClient;
  const db = {
    executeTx: jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client)),
  } as unknown as DatabaseService;
  return { db, client };
}

function makeStudent(overrides: Partial<StudentProfileRecord> = {}): StudentProfileRecord {
  return {
    id: 'stu000000001',
    accountId: 'accParent001',
    status: 'ACTIVE',
    realName: 'Alice Zhang',
    englishName: 'Alice',
    surnameInitial: 'Z',
    age: 8,
    nickname: 'AliceZ',
    nicknameSuffix: '',
    gender: 'female',
    birthDate: '2018-01-01',
    avatarKey: null,
    preferredCourseTypeIds: [],
    archiveReasonType: null,
    preferredScheduleSlots: [],
    studentNote: '',
    noteVersion: 0,
    schedulePrefVersion: 0,
    trialOwnerMonitorId: null,
    trialContact: null,
    contactInfo: '13800138000',
    classinQrKey: null,
    claimedAt: null,
    archivedAt: null,
    reactivatedAt: null,
    reactivateCount: 0,
    lastTrialTsSettledAt: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

function makeOrder(overrides: Partial<CourseOrderRecord> = {}): CourseOrderRecord {
  return {
    id: 'ord000000001',
    orderKind: 'ONE_ON_ONE',
    source: 'MANUAL',
    status: 'PENDING_CONFIRM',
    studentProfileId: 'stu000000001',
    parentAccountId: 'accParent001',
    classId: null,
    holderAccountId: 'accMonitor01',
    intendedTeacherProfileId: 'tch000000001',
    hasExtraPrepFee: false,
    totalLessons: 4,
    expectedPoints: 400,
    receivedPoints: 400,
    forceSubmitReason: null,
    cancelReason: null,
    negotiationStatus: null,
    negotiationTags: null,
    negotiationNote: null,
    hasProof: false,
    renewalCycleStart: null,
    renewalTargetKey: null,
    overdueCancelAt: null,
    holdSkipReason: null,
    linkedDissolvedClassId: null,
    businessRemark: null,
    editVersion: 0,
    createdBy: 'accMonitor01',
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  };
}

function makeTimeslot(overrides: Partial<TimeslotRecord> = {}): TimeslotRecord {
  return {
    id: 'ts0000000001',
    slotKind: 'ONE_ON_ONE',
    status: 'UNSCHEDULED',
    orderId: 'ord000000001',
    studentProfileId: 'stu000000001',
    classId: null,
    holderAccountId: 'accMonitor01',
    priceTierPoints: 100,
    extraPrepFeePoints: 0,
    totalPoints: 100,
    scheduleKind: null,
    cancelledReason: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  };
}

const monitorActor: OrderActorContext = { accountId: 'accMonitor01', role: 'MONITOR' };
const adminActor: OrderActorContext = { accountId: 'accAdmin0001', role: 'ADMIN' };
const parentActor: OrderActorContext = { accountId: 'accParent001', role: 'PARENT' };

describe('M2A Pure Pricing & Fission Functions', () => {
  it('computes expected points with and without extra prep fee', () => {
    expect(
      computeExpectedPoints(
        [
          { tierPoints: 100, lessonCount: 4 },
          { tierPoints: 120, lessonCount: 2 },
        ],
        false
      )
    ).toBe(640);

    expect(
      computeExpectedPoints(
        [
          { tierPoints: 100, lessonCount: 4 },
          { tierPoints: 120, lessonCount: 2 },
        ],
        true
      )
    ).toBe(700);
  });

  it('fissionOneOnOneSnapshots absorbs remainder into last row and last lesson while preserving total', () => {
    const { rowAllocations, snapshots } = fissionOneOnOneSnapshots({
      items: [
        { tierPoints: 100, lessonCount: 3 },
        { tierPoints: 150, lessonCount: 2 },
      ],
      hasExtraPrepFee: false,
      receivedPoints: 503,
    });

    // Expected: 300 + 300 = 600. Row 0 gets floor(503*300/600)=251, Row 1 gets 503-251=252
    expect(rowAllocations).toEqual([251, 252]);
    expect(snapshots).toHaveLength(5);
    expect(snapshots.map((s) => s.totalPoints)).toEqual([83, 83, 85, 126, 126]);
    expect(snapshots.reduce((acc, s) => acc + s.totalPoints, 0)).toBe(503);
    expect(snapshots.every((s) => s.totalPoints >= 1)).toBe(true);
  });

  it('fissionOneOnOneSnapshots rejects when points per lesson would be 0', () => {
    expect(() =>
      fissionOneOnOneSnapshots({
        items: [{ tierPoints: 100, lessonCount: 5 }],
        hasExtraPrepFee: false,
        receivedPoints: 4,
      })
    ).toThrow(expect.objectContaining({ errorCode: 'ORDER_POINTS_TOO_LOW_FOR_LESSONS' }));
  });

  it('fissionGroupSnapshots distributes remainder to last lesson', () => {
    const snaps = fissionGroupSnapshots({ lessonCount: 4, receivedPoints: 103 });
    expect(snaps.map((s) => s.totalPoints)).toEqual([25, 25, 25, 28]);
    expect(snaps.every((s) => s.priceTierPoints === null && s.extraPrepFeePoints === 0)).toBe(true);
  });

  it('computeReferenceLeaveQuota calculates floor(effectiveLessons * 0.125)', () => {
    expect(computeReferenceLeaveQuota(0)).toBe(0);
    expect(computeReferenceLeaveQuota(7)).toBe(0);
    expect(computeReferenceLeaveQuota(8)).toBe(1);
    expect(computeReferenceLeaveQuota(16)).toBe(2);
    expect(computeReferenceLeaveQuota(23)).toBe(2);
  });
});

describe('CourseOrderService', () => {
  it('creates a 1v1 order with server-derived tier points and state log', async () => {
    const { db, client } = createMockDb();
    const studentProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeStudent()),
    } as unknown as StudentProfileMapper;
    const priceTierMapper = {
      findById: jest.fn().mockResolvedValue({ id: 'pt1000000001', points: 100, status: 'ACTIVE' }),
    } as unknown as PriceTierMapper;
    const createdOrder = makeOrder({ totalLessons: 4, expectedPoints: 400, receivedPoints: 400 });
    const courseOrderMapper = {
      create: jest.fn().mockResolvedValue(createdOrder),
    } as unknown as CourseOrderMapper;
    const courseOrderItemMapper = {
      bulkInsert: jest.fn().mockResolvedValue([]),
    } as unknown as CourseOrderItemMapper;
    const courseOrderProofMapper = {
      bulkInsert: jest.fn().mockResolvedValue([]),
    } as unknown as CourseOrderProofMapper;
    const entityStateLogMapper = {
      append: jest.fn().mockResolvedValue({}),
    } as unknown as EntityStateLogMapper;

    const service = new CourseOrderService({
      db,
      studentProfileMapper,
      priceTierMapper,
      courseOrderMapper,
      courseOrderItemMapper,
      courseOrderProofMapper,
      entityStateLogMapper,
    });

    const res = await service.createOneOnOneOrder(monitorActor, {
      studentProfileId: 'stu000000001',
      intendedTeacherProfileId: 'tch000000001',
      hasExtraPrepFee: false,
      items: [{ priceTierId: 'pt1000000001', lessonCount: 4 }],
      receivedPoints: 400,
    });

    expect(res.id).toBe('ord000000001');
    expect(courseOrderMapper.create).toHaveBeenCalledWith(
      expect.objectContaining({
        orderKind: 'ONE_ON_ONE',
        holderAccountId: 'accMonitor01',
        expectedPoints: 400,
        receivedPoints: 400,
      }),
      client
    );
    expect(entityStateLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'COURSE_ORDER',
        entityId: 'ord000000001',
        toStatus: 'PENDING_CONFIRM',
      }),
      client
    );
  });

  it('rejects trial student orders exceeding 20 lessons or using forceSubmit', async () => {
    const { db } = createMockDb();
    const studentProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeStudent({ status: 'UNBOUND', accountId: null })),
    } as unknown as StudentProfileMapper;
    const priceTierMapper = {
      findById: jest.fn().mockResolvedValue({ id: 'pt1000000001', points: 100, status: 'ACTIVE' }),
    } as unknown as PriceTierMapper;

    const service = new CourseOrderService({ db, studentProfileMapper, priceTierMapper });

    await expect(
      service.createOneOnOneOrder(monitorActor, {
        studentProfileId: 'stu000000001',
        items: [{ priceTierId: 'pt1000000001', lessonCount: 21 }],
        receivedPoints: 2100,
      })
    ).rejects.toMatchObject({ errorCode: 'TRIAL_ORDER_LESSON_LIMIT' });

    await expect(
      service.createOneOnOneOrder(monitorActor, {
        studentProfileId: 'stu000000001',
        items: [{ priceTierId: 'pt1000000001', lessonCount: 2 }],
        receivedPoints: 180,
        forceSubmit: true,
        forceReason: 'Discount',
      })
    ).rejects.toMatchObject({ errorCode: 'TRIAL_ORDER_FORCE_SUBMIT_FORBIDDEN' });
  });

  it('createGroupOrder acquires ClassOrderLockPort lock and creates GROUP order', async () => {
    const { db, client } = createMockDb();
    const classOrderLockPort: ClassOrderLockPort = {
      lockForOrder: jest.fn().mockResolvedValue({ feePointsPerLesson: 20 }),
      reconcilePhase1IfNoOrders: jest.fn(),
    };
    const created = makeOrder({
      orderKind: 'GROUP',
      studentProfileId: null,
      classId: 'cls000000001',
      expectedPoints: null,
      receivedPoints: 200,
      totalLessons: 8,
    });
    const courseOrderMapper = {
      create: jest.fn().mockResolvedValue(created),
    } as unknown as CourseOrderMapper;
    const entityStateLogMapper = {
      append: jest.fn().mockResolvedValue({}),
    } as unknown as EntityStateLogMapper;

    const service = new CourseOrderService({
      db,
      classOrderLockPort,
      courseOrderMapper,
      entityStateLogMapper,
    });

    const res = await service.createGroupOrder(monitorActor, {
      classId: 'cls000000001',
      lessonCount: 8,
      receivedPoints: 200,
    });

    expect(res.orderKind).toBe('GROUP');
    expect(classOrderLockPort.lockForOrder).toHaveBeenCalledWith('cls000000001', client);
  });

  it('confirmPayment mints timeslots atomically and is idempotent when already PAID', async () => {
    const { db, client } = createMockDb();
    const pendingOrder = makeOrder({ status: 'PENDING_CONFIRM', receivedPoints: 205, totalLessons: 2 });
    const paidOrder = makeOrder({ status: 'PAID', editVersion: 1, receivedPoints: 205, totalLessons: 2 });
    const mintedSlots = [
      makeTimeslot({ id: 'ts1', totalPoints: 102 }),
      makeTimeslot({ id: 'ts2', totalPoints: 103 }),
    ];

    const courseOrderMapper = {
      findByIdForUpdate: jest
        .fn()
        .mockResolvedValueOnce(pendingOrder)
        .mockResolvedValueOnce(paidOrder),
      markPaid: jest.fn().mockResolvedValue(paidOrder),
    } as unknown as CourseOrderMapper;
    const courseOrderItemMapper = {
      listByOrderId: jest.fn().mockResolvedValue([
        {
          id: 'item1',
          orderId: 'ord000000001',
          lineNo: 1,
          priceTierId: 'pt1',
          priceTierPoints: 100,
          lessonCount: 2,
          allocatedPoints: 205,
          createdAt: new Date(),
        },
      ]),
    } as unknown as CourseOrderItemMapper;
    const timeslotMapper = {
      bulkInsertUnscheduled: jest.fn().mockResolvedValue(mintedSlots),
      listByOrderId: jest.fn().mockResolvedValue(mintedSlots),
    } as unknown as TimeslotMapper;
    const entityStateLogMapper = {
      append: jest.fn().mockResolvedValue({}),
    } as unknown as EntityStateLogMapper;

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      courseOrderItemMapper,
      timeslotMapper,
      entityStateLogMapper,
    });

    const first = await service.confirmPayment(monitorActor, 'ord000000001');
    expect(first.idempotent).toBe(false);
    expect(first.timeslots).toHaveLength(2);
    expect(timeslotMapper.bulkInsertUnscheduled).toHaveBeenCalledTimes(1);
    expect(courseOrderMapper.markPaid).toHaveBeenCalledWith('ord000000001', 0, client);

    const second = await service.confirmPayment(monitorActor, 'ord000000001');
    expect(second.idempotent).toBe(true);
    expect(second.timeslots).toHaveLength(2);
    expect(timeslotMapper.bulkInsertUnscheduled).toHaveBeenCalledTimes(1);
  });

  it('cancelOrder releases holds for AUTO_RENEWAL and reconciles Phase 1 for GROUP orders', async () => {
    const { db, client } = createMockDb();
    const groupAutoOrder = makeOrder({
      orderKind: 'GROUP',
      source: 'AUTO_RENEWAL',
      studentProfileId: null,
      classId: 'cls000000001',
    });
    const cancelledOrder = { ...groupAutoOrder, status: 'CANCELLED' as const, editVersion: 1 };

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(groupAutoOrder),
      markCancelled: jest.fn().mockResolvedValue(cancelledOrder),
    } as unknown as CourseOrderMapper;
    const scheduleHoldPort: ScheduleHoldPort = {
      isReady: () => true,
      hasActiveHolds: jest.fn(),
      reserveHolds: jest.fn(),
      releaseHolds: jest.fn().mockResolvedValue(4),
      convertHoldsToScheduled: jest.fn(),
    };
    const classOrderLockPort: ClassOrderLockPort = {
      lockForOrder: jest.fn(),
      reconcilePhase1IfNoOrders: jest.fn().mockResolvedValue(true),
    };
    const entityStateLogMapper = {
      append: jest.fn().mockResolvedValue({}),
    } as unknown as EntityStateLogMapper;

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      scheduleHoldPort,
      classOrderLockPort,
      entityStateLogMapper,
    });

    const res = await service.cancelOrder(monitorActor, 'ord000000001', {
      reason: 'Parent requested cancel',
      expectedEditVersion: 0,
    });

    expect(res.status).toBe('CANCELLED');
    expect(scheduleHoldPort.releaseHolds).toHaveBeenCalledWith(
      client,
      'ord000000001',
      'Parent requested cancel'
    );
    expect(classOrderLockPort.reconcilePhase1IfNoOrders).toHaveBeenCalledWith(
      'cls000000001',
      client
    );
  });

  it('updateAutoRenewalOrder recalculates renewal_target_key and maps 23505 to 409 RENEWAL_TARGET_CONFLICT', async () => {
    const { db } = createMockDb();
    const renewalOrder = makeOrder({
      source: 'AUTO_RENEWAL',
      renewalCycleStart: '2026-12-07',
      renewalTargetKey: '1v1:stu000000001:tch000000001',
      intendedTeacherProfileId: 'tch000000001',
      totalLessons: 4,
      expectedPoints: 400,
      receivedPoints: 400,
    });

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(renewalOrder),
      updateAutoRenewalOrder: jest
        .fn()
        .mockRejectedValue({ code: '23505', constraint: 'uq_course_orders_auto_renewal' }),
    } as unknown as CourseOrderMapper;
    const courseOrderItemMapper = {
      listByOrderId: jest.fn().mockResolvedValue([
        {
          id: 'item1',
          orderId: 'ord000000001',
          lineNo: 1,
          priceTierId: 'pt1',
          priceTierPoints: 100,
          lessonCount: 4,
          allocatedPoints: 400,
          createdAt: new Date(),
        },
      ]),
      deleteByOrderId: jest.fn().mockResolvedValue(undefined),
      bulkInsert: jest.fn().mockResolvedValue([]),
    } as unknown as CourseOrderItemMapper;
    const teacherPricingPort: OrderTeacherPricingPort = {
      getEffectiveTierOnDate: jest.fn().mockResolvedValue({ tierId: 'pt2', points: 120 }),
    };

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      courseOrderItemMapper,
      teacherPricingPort,
    });

    await expect(
      service.updateAutoRenewalOrder(monitorActor, 'ord000000001', {
        expectedEditVersion: 0,
        lessonCount: 4,
        receivedPoints: 480,
        teacherProfileId: 'tch000000002',
        holdSlots: [],
      })
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'RENEWAL_TARGET_CONFLICT' });

    expect(courseOrderMapper.updateAutoRenewalOrder).toHaveBeenCalledWith(
      'ord000000001',
      0,
      expect.objectContaining({
        intendedTeacherProfileId: 'tch000000002',
        renewalTargetKey: '1v1:stu000000001:tch000000002',
        expectedPoints: 480,
      }),
      expect.anything()
    );
  });

  it('handleParentRenewalAction supports REQUEST_ADJUST and DECLINE_RENEWAL', async () => {
    const { db } = createMockDb();
    const order = makeOrder({ source: 'AUTO_RENEWAL', parentAccountId: 'accParent001' });

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(order),
      updateNegotiation: jest
        .fn()
        .mockResolvedValue({ ...order, negotiationStatus: 'PENDING_MONITOR' }),
      markCancelled: jest.fn().mockResolvedValue({ ...order, status: 'CANCELLED' }),
    } as unknown as CourseOrderMapper;
    const entityStateLogMapper = {
      append: jest.fn().mockResolvedValue({}),
    } as unknown as EntityStateLogMapper;

    const service = new CourseOrderService({ db, courseOrderMapper, entityStateLogMapper });

    const adjusted = await service.handleParentRenewalAction(parentActor, 'ord000000001', {
      action: 'REQUEST_ADJUST',
      tags: ['CHANGE_TIME'],
      note: 'Prefer Saturday morning',
    });
    expect(adjusted.negotiationStatus).toBe('PENDING_MONITOR');

    const declined = await service.handleParentRenewalAction(parentActor, 'ord000000001', {
      action: 'DECLINE_RENEWAL',
    });
    expect(declined.status).toBe('CANCELLED');
  });

  it('reallocateCredits locks profiles in ascending order, transfers TS, and sets primaryHolderAccountId=null for multi-holder', async () => {
    const { db, client } = createMockDb();
    const stuA = makeStudent({ id: 'stu000000002', accountId: 'accParent001' });
    const stuB = makeStudent({ id: 'stu000000001', accountId: 'accParent001' });

    const lockCalls: string[] = [];
    const studentProfileMapper = {
      findByIdForUpdate: jest.fn(async (id: string) => {
        lockCalls.push(id);
        return id === stuA.id ? stuA : stuB;
      }),
    } as unknown as StudentProfileMapper;

    const ts1 = makeTimeslot({ id: 'ts1', orderId: 'ord1', holderAccountId: 'accMonitor01' });
    const ts2 = makeTimeslot({ id: 'ts2', orderId: 'ord2', holderAccountId: 'accMonitor02' });
    const timeslotMapper = {
      lockUnscheduledForReallocation: jest.fn().mockResolvedValue([ts1, ts2]),
      transferStudentByIds: jest.fn().mockResolvedValue([ts1, ts2]),
    } as unknown as TimeslotMapper;

    const reallocationLogMapper = {
      create: jest.fn(async (input) => ({
        id: 'real00000001',
        ...input,
        createdAt: new Date(),
      })),
    } as unknown as CourseOrderReallocationLogMapper;
    const auditLogMapper = {
      append: jest.fn().mockResolvedValue({}),
    } as unknown as AuditLogMapper;

    const service = new CourseOrderService({
      db,
      studentProfileMapper,
      timeslotMapper,
      reallocationLogMapper,
      auditLogMapper,
    });

    const log = await service.reallocateCredits(monitorActor, {
      fromStudentProfileId: 'stu000000002',
      toStudentProfileId: 'stu000000001',
      groups: [{ priceTierPoints: 100, extraPrepFeePoints: 0, lessonCount: 2 }],
      remark: 'Sibling transfer',
    });

    expect(lockCalls).toEqual(['stu000000001', 'stu000000002']);
    expect(timeslotMapper.transferStudentByIds).toHaveBeenCalledWith(
      ['ts1', 'ts2'],
      'stu000000001',
      client
    );
    expect(log.primaryHolderAccountId).toBeNull();
    expect(log.detailJson).toHaveLength(2);
  });

  it('OrderDeductionPort.createPaidTempOrderAndMintTimeslots derives server pricing and master admin holder', async () => {
    const { db, client } = createMockDb();
    const studentProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeStudent()),
    } as unknown as StudentProfileMapper;
    const teacherPricingPort: OrderTeacherPricingPort = {
      getEffectiveTierOnDate: jest.fn().mockResolvedValue({ tierId: 'pt150', points: 150 }),
    };
    const adminAccountPort: AdminAccountPort = {
      getPermanentMasterAdminAccountId: jest.fn().mockResolvedValue('accMasterAdm'),
    };
    const courseOrderMapper = {
      create: jest.fn().mockResolvedValue(makeOrder({ id: 'ordQuick0001', status: 'PAID' })),
    } as unknown as CourseOrderMapper;
    const courseOrderItemMapper = {
      bulkInsert: jest.fn().mockResolvedValue([]),
    } as unknown as CourseOrderItemMapper;
    const timeslotMapper = {
      bulkInsertUnscheduled: jest.fn().mockResolvedValue([
        makeTimeslot({ id: 'tsQ1', totalPoints: 150 }),
        makeTimeslot({ id: 'tsQ2', totalPoints: 150 }),
      ]),
    } as unknown as TimeslotMapper;
    const entityStateLogMapper = {
      append: jest.fn().mockResolvedValue({}),
    } as unknown as EntityStateLogMapper;

    const service = new CourseOrderService({
      db,
      studentProfileMapper,
      teacherPricingPort,
      adminAccountPort,
      courseOrderMapper,
      courseOrderItemMapper,
      timeslotMapper,
      entityStateLogMapper,
    });

    const result = await service.createPaidTempOrderAndMintTimeslots(client, {
      studentProfileId: 'stu000000001',
      teacherProfileId: 'tch000000001',
      slotCount: 2,
      lessonDateUtc8: '2026-12-05',
      actorAccountId: adminActor.accountId,
      actorRole: 'ADMIN',
    });

    expect(result).toEqual({
      orderId: 'ordQuick0001',
      timeslotIds: ['tsQ1', 'tsQ2'],
      priceTierPoints: 150,
    });
    expect(courseOrderMapper.create).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'QUICK_BOOKING',
        status: 'PAID',
        holderAccountId: 'accMasterAdm',
        receivedPoints: 300,
      }),
      client
    );
  });

  it('getOrderReferenceLeaveQuota uses dual-filter countEffectiveByOrder(orderId, studentProfileId)', async () => {
    const timeslotMapper = {
      countEffectiveByOrder: jest.fn().mockResolvedValue(16),
    } as unknown as TimeslotMapper;

    const service = new CourseOrderService({ timeslotMapper });
    const res = await service.getOrderReferenceLeaveQuota('ord000000001', 'stu000000001');

    expect(timeslotMapper.countEffectiveByOrder).toHaveBeenCalledWith(
      'ord000000001',
      'stu000000001'
    );
    expect(res).toEqual({ effectiveLessonCount: 16, referenceLeaveQuota: 2 });
  });
});
