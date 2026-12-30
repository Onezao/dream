/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import {
  AdminAccountPort,
  AuditLogMapper,
  AutoRenewalNotificationPort,
  ClassMapper,
  ClassOrderLockPort,
  CourseOrderItemMapper,
  CourseOrderMapper,
  CourseOrderProofMapper,
  CourseOrderReallocationLogMapper,
  CourseOrderRecord,
  CourseOrderService,
  EntityStateLogMapper,
  MonitorProfileMapper,
  OrderActorContext,
  OrderTeacherPricingPort,
  PriceTierMapper,
  ScheduleHoldPort,
  TeacherProfileMapper,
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
  const client = { query: jest.fn().mockResolvedValue({ rows: [] }) } as unknown as PoolClient;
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
    preScheduleKind: null,
    idempotencyKey: null,
    holdSkipReason: null,
    holdSkippedWeeks: null,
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

function makeTeacher(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    id: 'tch000000001',
    accountId: 'accTeacher001',
    status: 'ACTIVE',
    displayName: 'Tina',
    monitorProfileId: 'monHolder01',
    resignationDate: null,
    ...overrides,
  };
}

function makeMonitor(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    id: 'monHolder01',
    accountId: 'accMonitor01',
    status: 'ACTIVE',
    displayName: 'Mona',
    ...overrides,
  };
}

function makeHoldPort(
  overrides: Partial<ScheduleHoldPort> = {}
): ScheduleHoldPort {
  return {
    isReady: () => true,
    hasActiveHolds: jest.fn().mockResolvedValue(true),
    reserveHolds: jest.fn(),
    swapHolds: jest.fn().mockResolvedValue({
      reservedSlots: [
        {
          weekIndex: 1,
          weekday: 2,
          startSlot: 4,
          lessonStartAtUtc8: new Date('2026-12-08T09:00:00Z'),
        },
      ],
      skippedWeeks: [],
    }),
    releaseHolds: jest.fn(),
    convertHoldsToScheduled: jest.fn(),
    ...overrides,
  } as ScheduleHoldPort;
}

function makeNotificationPort(): AutoRenewalNotificationPort {
  return { dispatchAfterCommit: jest.fn().mockResolvedValue(undefined) };
}

function makeRenewalOrder(overrides: Partial<CourseOrderRecord> = {}): CourseOrderRecord {
  return makeOrder({
    source: 'AUTO_RENEWAL',
    renewalCycleStart: '2026-12-07',
    renewalTargetKey: '1v1:stu000000001:tch000000001',
    intendedTeacherProfileId: 'tch000000001',
    ...overrides,
  });
}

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

  it('rejects trial student orders exceeding dynamic limit (default 50) or using forceSubmit', async () => {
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
        items: [{ priceTierId: 'pt1000000001', lessonCount: 51 }],
        receivedPoints: 5100,
      })
    ).rejects.toMatchObject({
      errorCode: 'TRIAL_ORDER_LESSON_LIMIT',
      details: { maxLessons: 50 },
    });

    const dynamicService = new CourseOrderService({
      db,
      studentProfileMapper,
      priceTierMapper,
      systemConfigService: {
        getTrialOrderMaxLessons: jest.fn().mockResolvedValue(20),
      },
    });

    await expect(
      dynamicService.createOneOnOneOrder(monitorActor, {
        studentProfileId: 'stu000000001',
        items: [{ priceTierId: 'pt1000000001', lessonCount: 21 }],
        receivedPoints: 2100,
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'TRIAL_ORDER_LESSON_LIMIT',
      details: { maxLessons: 20 },
    });

    const trialForceSubmitAuditPort = {
      notifyAfterCommit: jest.fn().mockResolvedValue(undefined),
    };
    const courseOrderMapper = {
      create: jest.fn().mockImplementation(async (input) =>
        makeOrder({
          id: 'ord_trial_fs',
          parentAccountId: null,
          totalLessons: input.totalLessons,
          expectedPoints: input.expectedPoints,
          receivedPoints: input.receivedPoints,
          forceSubmitReason: input.forceSubmitReason,
        })
      ),
    } as unknown as CourseOrderMapper;
    const courseOrderItemMapper = {
      bulkInsert: jest.fn().mockResolvedValue(undefined),
    } as unknown as CourseOrderItemMapper;
    const entityStateLogMapper = {
      append: jest.fn().mockResolvedValue({}),
    } as unknown as EntityStateLogMapper;
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue({ id: 'mon000000001', displayName: 'Monitor Lin' }),
    } as unknown as MonitorProfileMapper;

    const auditService = new CourseOrderService({
      db,
      studentProfileMapper,
      priceTierMapper,
      courseOrderMapper,
      courseOrderItemMapper,
      entityStateLogMapper,
      monitorProfileMapper,
      trialForceSubmitAuditPort,
    });

    // Price override without forceSubmit is rejected
    await expect(
      auditService.createOneOnOneOrder(monitorActor, {
        studentProfileId: 'stu000000001',
        items: [{ priceTierId: 'pt1000000001', lessonCount: 2 }],
        receivedPoints: 180,
      })
    ).rejects.toMatchObject({ errorCode: 'PRICE_CALCULATION_MISMATCH' });

    // Price override with forceSubmit=true and missing forceReason is rejected
    await expect(
      auditService.createOneOnOneOrder(monitorActor, {
        studentProfileId: 'stu000000001',
        items: [{ priceTierId: 'pt1000000001', lessonCount: 2 }],
        receivedPoints: 180,
        forceSubmit: true,
        forceReason: '   ',
      })
    ).rejects.toMatchObject({ errorCode: 'VALIDATION_FAILED' });

    // MONITOR force submit on UNBOUND succeeds and dispatches R3A audit post-commit
    const monitorOrder = await auditService.createOneOnOneOrder(monitorActor, {
      studentProfileId: 'stu000000001',
      items: [{ priceTierId: 'pt1000000001', lessonCount: 2 }],
      receivedPoints: 180,
      forceSubmit: true,
      forceReason: 'Trial discount',
    });
    expect(monitorOrder.receivedPoints).toBe(180);
    expect(monitorOrder.forceSubmitReason).toBe('Trial discount');
    expect(trialForceSubmitAuditPort.notifyAfterCommit).toHaveBeenCalledTimes(1);
    expect(trialForceSubmitAuditPort.notifyAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: 'ord_trial_fs',
        studentProfileId: 'stu000000001',
        actorRole: 'MONITOR',
        monitorName: 'Monitor Lin',
        totalLessons: 2,
        expectedPoints: 200,
        receivedPoints: 180,
        pointsDelta: -20,
        forceReason: 'Trial discount',
      })
    );

    // ADMIN force submit on UNBOUND succeeds and does NOT dispatch R3A audit
    trialForceSubmitAuditPort.notifyAfterCommit.mockClear();
    const adminActor: OrderActorContext = { accountId: 'accAdmin0001', role: 'ADMIN' };
    await auditService.createOneOnOneOrder(adminActor, {
      studentProfileId: 'stu000000001',
      items: [{ priceTierId: 'pt1000000001', lessonCount: 2 }],
      receivedPoints: 180,
      forceSubmit: true,
      forceReason: 'Admin override',
    });
    expect(trialForceSubmitAuditPort.notifyAfterCommit).not.toHaveBeenCalled();
  });

  it('createGroupOrder acquires ClassOrderLockPort lock and creates GROUP order with owner holder', async () => {
    const { db, client } = createMockDb();
    const classOrderLockPort: ClassOrderLockPort = {
      lockForOrder: jest.fn().mockResolvedValue({
        feePointsPerLesson: 20,
        monitorProfileId: 'mon000000001',
        ownerMonitorAccountId: 'accMonitor01',
      }),
      reconcilePhase1IfNoOrders: jest.fn(),
    };
    const created = makeOrder({
      orderKind: 'GROUP',
      studentProfileId: null,
      classId: 'cls000000001',
      holderAccountId: 'accMonitor01',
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
    expect(courseOrderMapper.create).toHaveBeenCalledWith(
      expect.objectContaining({ holderAccountId: 'accMonitor01' }),
      client
    );
  });

  it('createGroupOrder rejects non-owner monitor with 403 FORBIDDEN_NOT_HOLDER and locks admin order to class owner', async () => {
    const { db, client } = createMockDb();
    const classOrderLockPort: ClassOrderLockPort = {
      lockForOrder: jest.fn().mockResolvedValue({
        feePointsPerLesson: 20,
        monitorProfileId: 'monOwner0001',
        ownerMonitorAccountId: 'accOwnerMon1',
      }),
      reconcilePhase1IfNoOrders: jest.fn(),
    };
    const courseOrderMapper = {
      create: jest.fn().mockResolvedValue(makeOrder({ orderKind: 'GROUP', holderAccountId: 'accOwnerMon1' })),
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

    await expect(
      service.createGroupOrder(monitorActor, {
        classId: 'cls000000001',
        lessonCount: 8,
        receivedPoints: 200,
      })
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_NOT_HOLDER' });
    expect(courseOrderMapper.create).not.toHaveBeenCalled();

    await service.createGroupOrder(adminActor, {
      classId: 'cls000000001',
      lessonCount: 8,
      receivedPoints: 200,
    });
    expect(courseOrderMapper.create).toHaveBeenCalledWith(
      expect.objectContaining({ holderAccountId: 'accOwnerMon1' }),
      client
    );
  });

  it('createGroupOrder accepts non-multiple lesson counts and no assigned teacher', async () => {
    const { db, client } = createMockDb();
    const classOrderLockPort: ClassOrderLockPort = {
      lockForOrder: jest.fn().mockResolvedValue({
        feePointsPerLesson: 20,
        monitorProfileId: 'mon000000001',
        ownerMonitorAccountId: 'accMonitor01',
        teacherProfileId: null,
      }),
      reconcilePhase1IfNoOrders: jest.fn(),
    };
    const courseOrderMapper = {
      create: jest.fn().mockResolvedValue(makeOrder({ orderKind: 'GROUP', totalLessons: 5 })),
    } as unknown as CourseOrderMapper;

    const service = new CourseOrderService({
      db,
      classOrderLockPort,
      courseOrderMapper,
      entityStateLogMapper: { append: jest.fn().mockResolvedValue({}) } as unknown as EntityStateLogMapper,
    });

    await service.createGroupOrder(monitorActor, {
      classId: 'cls000000001',
      lessonCount: 5,
      receivedPoints: 200,
    });

    expect(courseOrderMapper.create).toHaveBeenCalledWith(
      expect.objectContaining({ totalLessons: 5 }),
      client
    );
  });

  it('createGroupOrder rejects an inactive or resigned teacher inside the 4-week window', async () => {
    const { db } = createMockDb();
    const classOrderLockPort: ClassOrderLockPort = {
      lockForOrder: jest.fn().mockResolvedValue({
        feePointsPerLesson: 20,
        monitorProfileId: 'mon000000001',
        ownerMonitorAccountId: 'accMonitor01',
        teacherProfileId: 'tch000000001',
      }),
      reconcilePhase1IfNoOrders: jest.fn(),
    };
    const courseOrderMapper = {
      create: jest.fn().mockResolvedValue(makeOrder({ orderKind: 'GROUP' })),
    } as unknown as CourseOrderMapper;

    const makeService = (teacher: Record<string, unknown> | null) =>
      new CourseOrderService({
        db,
        classOrderLockPort,
        courseOrderMapper,
        teacherProfileMapper: {
          findById: jest.fn().mockResolvedValue(teacher),
        } as unknown as TeacherProfileMapper,
        entityStateLogMapper: {
          append: jest.fn().mockResolvedValue({}),
        } as unknown as EntityStateLogMapper,
        now: () => Date.UTC(2026, 11, 13, 0, 0, 0),
      });

    await expect(
      makeService(makeTeacher({ status: 'RESIGNING' })).createGroupOrder(monitorActor, {
        classId: 'cls000000001',
        lessonCount: 8,
        receivedPoints: 200,
      })
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'TEACHER_NOT_ACTIVE' });

    await expect(
      makeService(makeTeacher({ resignationDate: '2026-12-20' })).createGroupOrder(monitorActor, {
        classId: 'cls000000001',
        lessonCount: 8,
        receivedPoints: 200,
      })
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'TEACHER_RESIGNATION_WINDOW' });

    await makeService(makeTeacher({ resignationDate: '2027-02-01' })).createGroupOrder(
      monitorActor,
      { classId: 'cls000000001', lessonCount: 8, receivedPoints: 200 }
    );
    expect(courseOrderMapper.create).toHaveBeenCalledTimes(1);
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

  it('confirmPayment enforces expectedEditVersion only on the PENDING_CONFIRM path', async () => {
    const { db } = createMockDb();
    const pendingOrder = makeOrder({ status: 'PENDING_CONFIRM', editVersion: 3, totalLessons: 2 });
    const paidOrder = makeOrder({ status: 'PAID', editVersion: 4, totalLessons: 2 });
    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(pendingOrder),
      markPaid: jest.fn().mockResolvedValue(paidOrder),
    } as unknown as CourseOrderMapper;
    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      courseOrderItemMapper: {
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
      } as unknown as CourseOrderItemMapper,
      timeslotMapper: {
        bulkInsertUnscheduled: jest.fn().mockResolvedValue([]),
      } as unknown as TimeslotMapper,
      entityStateLogMapper: {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as EntityStateLogMapper,
    });

    await expect(
      service.confirmPayment(monitorActor, 'ord000000001', { expectedEditVersion: 2 })
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'ORDER_EDIT_VERSION_CONFLICT' });
    expect(courseOrderMapper.markPaid).not.toHaveBeenCalled();

    const result = await service.confirmPayment(monitorActor, 'ord000000001', {
      expectedEditVersion: 3,
    });
    expect(result.idempotent).toBe(false);
    expect(courseOrderMapper.markPaid).toHaveBeenCalledWith('ord000000001', 3, expect.anything());

    const paidService = new CourseOrderService({
      db,
      courseOrderMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue(paidOrder),
      } as unknown as CourseOrderMapper,
      timeslotMapper: {
        listByOrderId: jest.fn().mockResolvedValue([]),
      } as unknown as TimeslotMapper,
    });
    const idempotent = await paidService.confirmPayment(monitorActor, 'ord000000001', {
      expectedEditVersion: 999,
    });
    expect(idempotent.idempotent).toBe(true);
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
      swapHolds: jest.fn(),
      releaseHolds: jest.fn().mockResolvedValue(4),
      convertHoldsToScheduled: jest.fn(),
      reserveExplicitHolds: jest.fn(),
      swapExplicitHolds: jest.fn(),
      convertHoldsToScheduledDetailed: jest.fn(),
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

  it('pauses class auto-renewal in-transaction and never notifies for a GROUP cancel with cancelFixedRenewal', async () => {
    const { db, client } = createMockDb();
    const groupAutoOrder = makeOrder({
      orderKind: 'GROUP',
      source: 'AUTO_RENEWAL',
      studentProfileId: null,
      parentAccountId: null,
      classId: 'cls000000001',
      holderAccountId: 'accMonitor01',
      hasProof: true,
    });
    const cancelledOrder = { ...groupAutoOrder, status: 'CANCELLED' as const };

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(groupAutoOrder),
      markCancelled: jest.fn().mockResolvedValue(cancelledOrder),
    } as unknown as CourseOrderMapper;
    const classMapper = {
      updateClass: jest.fn().mockResolvedValue({ id: 'cls000000001' }),
    } as unknown as ClassMapper;
    const entityStateLogMapper = {
      append: jest.fn().mockResolvedValue({}),
    } as unknown as EntityStateLogMapper;
    const notificationPort = makeNotificationPort();

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      classMapper,
      entityStateLogMapper,
      autoRenewalNotificationPort: notificationPort,
    });

    await service.cancelOrder(monitorActor, 'ord000000001', {
      reason: 'Pause fixed renewal',
      expectedEditVersion: 0,
      cancelFixedRenewal: true,
    });

    expect(classMapper.updateClass).toHaveBeenCalledWith(
      'cls000000001',
      { autoRenewalPaused: true },
      client
    );
    expect(notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('does not pause the class when cancelFixedRenewal is absent', async () => {
    const { db } = createMockDb();
    const groupAutoOrder = makeOrder({
      orderKind: 'GROUP',
      source: 'AUTO_RENEWAL',
      studentProfileId: null,
      parentAccountId: null,
      classId: 'cls000000001',
      holderAccountId: 'accMonitor01',
    });

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(groupAutoOrder),
      markCancelled: jest
        .fn()
        .mockResolvedValue({ ...groupAutoOrder, status: 'CANCELLED' }),
    } as unknown as CourseOrderMapper;
    const classMapper = { updateClass: jest.fn() } as unknown as ClassMapper;
    const entityStateLogMapper = {
      append: jest.fn().mockResolvedValue({}),
    } as unknown as EntityStateLogMapper;

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      classMapper,
      entityStateLogMapper,
    });

    await service.cancelOrder(monitorActor, 'ord000000001', {
      reason: 'Cancel only',
      expectedEditVersion: 0,
    });

    expect(classMapper.updateClass).not.toHaveBeenCalled();
  });

  it('dispatches PROOF_REJECTED after cancelling a 1v1 order that holds proof', async () => {
    const { db } = createMockDb();
    const order = makeRenewalOrder({
      hasProof: true,
      parentAccountId: 'accParent001',
      holderAccountId: 'accMonitor01',
    });
    const cancelledOrder = { ...order, status: 'CANCELLED' as const };

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(order),
      markCancelled: jest.fn().mockResolvedValue(cancelledOrder),
    } as unknown as CourseOrderMapper;
    const entityStateLogMapper = {
      append: jest.fn().mockResolvedValue({}),
    } as unknown as EntityStateLogMapper;
    const notificationPort = makeNotificationPort();

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      entityStateLogMapper,
      autoRenewalNotificationPort: notificationPort,
    });

    await service.cancelOrder(monitorActor, 'ord000000001', {
      reason: 'Reject proof',
      expectedEditVersion: 0,
    });

    expect(notificationPort.dispatchAfterCommit).toHaveBeenCalledWith({
      type: 'PROOF_REJECTED',
      orderId: 'ord000000001',
      targetKey: '1v1:stu000000001:tch000000001',
      kind: 'ONE_ON_ONE',
      holderAccountId: 'accMonitor01',
      parentAccountId: 'accParent001',
      classId: null,
      cycleStart: '2026-12-07',
    });
  });

  it('dispatches PARENT_PROOF_UPLOADED after a parent uploads proof on a 1v1 auto-renewal order', async () => {
    const { db } = createMockDb();
    const order = makeRenewalOrder({
      parentAccountId: 'accParent001',
      holderAccountId: 'accMonitor01',
    });

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(order),
      markHasProof: jest.fn().mockResolvedValue(undefined),
    } as unknown as CourseOrderMapper;
    const courseOrderProofMapper = {
      listByOrderId: jest.fn().mockResolvedValue([]),
      bulkInsert: jest.fn().mockResolvedValue([{ id: 'proof1' }]),
    } as unknown as CourseOrderProofMapper;
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeTeacher({ monitorProfileId: 'monHolder01' })),
    } as unknown as TeacherProfileMapper;
    const monitorProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeMonitor({ accountId: 'accMonitor01' })),
    } as unknown as MonitorProfileMapper;
    const notificationPort = makeNotificationPort();

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      courseOrderProofMapper,
      teacherProfileMapper,
      monitorProfileMapper,
      autoRenewalNotificationPort: notificationPort,
    });

    await service.addOrderProofs(parentActor, 'ord000000001', [
      'private/dream/orders/proofs/p1.webp',
    ]);

    expect(notificationPort.dispatchAfterCommit).toHaveBeenCalledWith({
      type: 'PARENT_PROOF_UPLOADED',
      orderId: 'ord000000001',
      targetKey: '1v1:stu000000001:tch000000001',
      kind: 'ONE_ON_ONE',
      holderAccountId: 'accMonitor01',
      parentAccountId: 'accParent001',
      classId: null,
      cycleStart: '2026-12-07',
      teacherMonitorAccountId: 'accMonitor01',
    });
  });

  it('dispatches PARENT_DECLINED after a parent declines a 1v1 auto-renewal order', async () => {
    const { db } = createMockDb();
    const order = makeRenewalOrder({
      parentAccountId: 'accParent001',
      holderAccountId: 'accMonitor01',
    });
    const cancelledOrder = { ...order, status: 'CANCELLED' as const };

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(order),
      markCancelled: jest.fn().mockResolvedValue(cancelledOrder),
    } as unknown as CourseOrderMapper;
    const entityStateLogMapper = {
      append: jest.fn().mockResolvedValue({}),
    } as unknown as EntityStateLogMapper;
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeTeacher({ monitorProfileId: 'monHolder01' })),
    } as unknown as TeacherProfileMapper;
    const monitorProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeMonitor({ accountId: 'accMonitor01' })),
    } as unknown as MonitorProfileMapper;
    const notificationPort = makeNotificationPort();

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      entityStateLogMapper,
      teacherProfileMapper,
      monitorProfileMapper,
      autoRenewalNotificationPort: notificationPort,
    });

    const declined = await service.handleParentRenewalAction(parentActor, 'ord000000001', {
      action: 'DECLINE_RENEWAL',
    });

    expect(declined.status).toBe('CANCELLED');
    expect(notificationPort.dispatchAfterCommit).toHaveBeenCalledWith({
      type: 'PARENT_DECLINED',
      orderId: 'ord000000001',
      targetKey: '1v1:stu000000001:tch000000001',
      kind: 'ONE_ON_ONE',
      holderAccountId: 'accMonitor01',
      parentAccountId: 'accParent001',
      classId: null,
      cycleStart: '2026-12-07',
    });
  });

  it('updateAutoRenewalOrder recalculates renewal_target_key and maps 23505 to 409 RENEWAL_TARGET_CONFLICT', async () => {
    const { db, client } = createMockDb();
    const renewalOrder = makeRenewalOrder({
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
      deleteByOrderId: jest.fn().mockResolvedValue(undefined),
      bulkInsert: jest.fn().mockResolvedValue([]),
    } as unknown as CourseOrderItemMapper;
    const teacherPricingPort: OrderTeacherPricingPort = {
      getEffectiveTierOnDate: jest.fn().mockResolvedValue({ tierId: 'pt2', points: 120 }),
    };
    const teacherProfileMapper = {
      findById: jest.fn(async (id: string) =>
        id === 'tch000000001'
          ? makeTeacher({ id: 'tch000000001', monitorProfileId: 'monHolder01' })
          : makeTeacher({ id: 'tch000000002', monitorProfileId: 'monHolder01' })
      ),
    } as unknown as TeacherProfileMapper;
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue(makeMonitor()),
    } as unknown as MonitorProfileMapper;
    const scheduleHoldPort = makeHoldPort();
    const notificationPort = makeNotificationPort();

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      courseOrderItemMapper,
      teacherPricingPort,
      teacherProfileMapper,
      monitorProfileMapper,
      scheduleHoldPort,
      autoRenewalNotificationPort: notificationPort,
    });

    await expect(
      service.updateAutoRenewalOrder(monitorActor, 'ord000000001', {
        expectedEditVersion: 0,
        lessonCount: 4,
        receivedPoints: 480,
        teacherProfileId: 'tch000000002',
        holdSlots: [{ weekday: 2, startSlot: 4 }],
      })
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'RENEWAL_TARGET_CONFLICT' });

    expect(scheduleHoldPort.swapHolds).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        orderId: 'ord000000001',
        teacherId: 'tch000000002',
        slots: [{ weekday: 2, startSlot: 4 }],
        reason: 'RENEWAL_RESCHEDULE',
      })
    );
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
    expect(notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('lets the holder edit billing only (no schedule) and closes negotiation without swapping holds', async () => {
    const { db, client } = createMockDb();
    const renewalOrder = makeRenewalOrder({
      negotiationStatus: 'PENDING_MONITOR',
      negotiationTags: ['CHANGE_TIME'],
      negotiationNote: 'Later please',
    });
    const updatedOrder = {
      ...renewalOrder,
      totalLessons: 8,
      expectedPoints: 800,
      receivedPoints: 800,
      editVersion: 1,
    };

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(renewalOrder),
      updateAutoRenewalOrder: jest.fn().mockResolvedValue(updatedOrder),
      updateAutoRenewalBoundary: jest.fn(),
      markNegotiationHandled: jest
        .fn()
        .mockResolvedValue({ ...updatedOrder, negotiationStatus: 'HANDLED' }),
    } as unknown as CourseOrderMapper;
    const courseOrderItemMapper = {
      deleteByOrderId: jest.fn().mockResolvedValue(undefined),
      bulkInsert: jest.fn().mockResolvedValue([]),
    } as unknown as CourseOrderItemMapper;
    const teacherPricingPort: OrderTeacherPricingPort = {
      getEffectiveTierOnDate: jest.fn().mockResolvedValue({ tierId: 'pt100', points: 100 }),
    };
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeTeacher()),
    } as unknown as TeacherProfileMapper;
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue(makeMonitor()),
    } as unknown as MonitorProfileMapper;
    const scheduleHoldPort = makeHoldPort();
    const notificationPort = makeNotificationPort();
    const auditLogMapper = { append: jest.fn().mockResolvedValue({}) } as unknown as AuditLogMapper;

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      courseOrderItemMapper,
      teacherPricingPort,
      teacherProfileMapper,
      monitorProfileMapper,
      scheduleHoldPort,
      auditLogMapper,
      autoRenewalNotificationPort: notificationPort,
    });

    const result = await service.updateAutoRenewalOrder(monitorActor, 'ord000000001', {
      expectedEditVersion: 0,
      lessonCount: 8,
      receivedPoints: 800,
      holdSlots: [],
    });

    expect(result.totalLessons).toBe(8);
    expect(result.negotiationStatus).toBe('HANDLED');
    expect(scheduleHoldPort.swapHolds).not.toHaveBeenCalled();
    expect(scheduleHoldPort.hasActiveHolds).not.toHaveBeenCalled();
    expect(courseOrderMapper.updateAutoRenewalBoundary).not.toHaveBeenCalled();
    expect(courseOrderMapper.markNegotiationHandled).toHaveBeenCalledWith(
      'ord000000001',
      client
    );
    expect(notificationPort.dispatchAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'RENEWAL_UPDATED',
        orderId: 'ord000000001',
        kind: 'ONE_ON_ONE',
        editVersion: 1,
      })
    );
  });

  it('lets the original teacher monitor edit schedule only without repricing', async () => {
    const { db } = createMockDb();
    const renewalOrder = makeRenewalOrder({
      holderAccountId: 'accOtherHolder',
      totalLessons: 4,
      expectedPoints: 400,
      receivedPoints: 400,
    });
    const updatedOrder = { ...renewalOrder, editVersion: 1 };
    const boundaryAt = new Date('2026-12-07T09:00:00Z');

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(renewalOrder),
      updateAutoRenewalOrder: jest.fn().mockResolvedValue(updatedOrder),
      updateAutoRenewalBoundary: jest
        .fn()
        .mockResolvedValue({ ...updatedOrder, overdueCancelAt: boundaryAt, holdSkipReason: null }),
      markNegotiationHandled: jest.fn(),
    } as unknown as CourseOrderMapper;
    const courseOrderItemMapper = {
      deleteByOrderId: jest.fn(),
      bulkInsert: jest.fn(),
    } as unknown as CourseOrderItemMapper;
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue(
        makeTeacher({ monitorProfileId: 'monTeacher01' })
      ),
    } as unknown as TeacherProfileMapper;
    const monitorProfileMapper = {
      findByAccountId: jest
        .fn()
        .mockResolvedValue(makeMonitor({ id: 'monTeacher01', accountId: 'accTeacherMon' })),
    } as unknown as MonitorProfileMapper;
    const scheduleHoldPort = makeHoldPort();
    const notificationPort = makeNotificationPort();
    const auditLogMapper = { append: jest.fn().mockResolvedValue({}) } as unknown as AuditLogMapper;

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      courseOrderItemMapper,
      teacherProfileMapper,
      monitorProfileMapper,
      scheduleHoldPort,
      auditLogMapper,
      autoRenewalNotificationPort: notificationPort,
    });

    const teacherMonitorActor: OrderActorContext = {
      accountId: 'accTeacherMon',
      role: 'MONITOR',
    };
    const result = await service.updateAutoRenewalOrder(
      teacherMonitorActor,
      'ord000000001',
      {
        expectedEditVersion: 0,
        lessonCount: 4,
        receivedPoints: 400,
        holdSlots: [{ weekday: 2, startSlot: 4 }],
      }
    );

    expect(result.editVersion).toBe(1);
    expect(result.overdueCancelAt).toEqual(boundaryAt);
    expect(scheduleHoldPort.swapHolds).toHaveBeenCalledTimes(1);
    expect(courseOrderMapper.updateAutoRenewalBoundary).toHaveBeenCalledWith(
      'ord000000001',
      expect.objectContaining({ holdSkipReason: null }),
      expect.anything()
    );
    expect(courseOrderItemMapper.deleteByOrderId).not.toHaveBeenCalled();
    expect(courseOrderItemMapper.bulkInsert).not.toHaveBeenCalled();
    expect(courseOrderMapper.updateAutoRenewalOrder).toHaveBeenCalledWith(
      'ord000000001',
      0,
      expect.objectContaining({ expectedPoints: 400, receivedPoints: 400 }),
      expect.anything()
    );
    expect(notificationPort.dispatchAfterCommit).toHaveBeenCalledTimes(1);
  });

  it('rejects schedule-only edits from a holder who is not the teacher monitor', async () => {
    const { db } = createMockDb();
    const renewalOrder = makeRenewalOrder();

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(renewalOrder),
    } as unknown as CourseOrderMapper;
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue(
        makeTeacher({ monitorProfileId: 'monOther01' })
      ),
    } as unknown as TeacherProfileMapper;
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue(makeMonitor()),
    } as unknown as MonitorProfileMapper;
    const scheduleHoldPort = makeHoldPort();

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      teacherProfileMapper,
      monitorProfileMapper,
      scheduleHoldPort,
    });

    await expect(
      service.updateAutoRenewalOrder(monitorActor, 'ord000000001', {
        expectedEditVersion: 0,
        lessonCount: 4,
        receivedPoints: 400,
        holdSlots: [{ weekday: 2, startSlot: 4 }],
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'FORBIDDEN_NOT_HOLDER',
      message: 'Only the teacher monitor or an administrator can edit the schedule',
    });
    expect(scheduleHoldPort.swapHolds).not.toHaveBeenCalled();
  });

  it('rejects billing edits from a teacher monitor who is not the holder', async () => {
    const { db } = createMockDb();
    const renewalOrder = makeRenewalOrder({ holderAccountId: 'accOtherHolder' });

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(renewalOrder),
    } as unknown as CourseOrderMapper;
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue(
        makeTeacher({ monitorProfileId: 'monTeacher01' })
      ),
    } as unknown as TeacherProfileMapper;
    const monitorProfileMapper = {
      findByAccountId: jest
        .fn()
        .mockResolvedValue(makeMonitor({ id: 'monTeacher01', accountId: 'accTeacherMon' })),
    } as unknown as MonitorProfileMapper;

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      teacherProfileMapper,
      monitorProfileMapper,
    });

    const teacherMonitorActor: OrderActorContext = {
      accountId: 'accTeacherMon',
      role: 'MONITOR',
    };
    await expect(
      service.updateAutoRenewalOrder(teacherMonitorActor, 'ord000000001', {
        expectedEditVersion: 0,
        lessonCount: 8,
        receivedPoints: 800,
        holdSlots: [],
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'FORBIDDEN_NOT_HOLDER',
      message: 'Only the funds holder or an administrator can edit billing fields',
    });
  });

  it('rejects a teacher change to a teacher the actor monitor does not manage', async () => {
    const { db } = createMockDb();
    const renewalOrder = makeRenewalOrder();

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(renewalOrder),
    } as unknown as CourseOrderMapper;
    const teacherProfileMapper = {
      findById: jest.fn(async (id: string) =>
        id === 'tch000000001'
          ? makeTeacher({ id: 'tch000000001', monitorProfileId: 'monHolder01' })
          : makeTeacher({ id: 'tch000000009', monitorProfileId: 'monOther01' })
      ),
    } as unknown as TeacherProfileMapper;
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue(makeMonitor()),
    } as unknown as MonitorProfileMapper;
    const scheduleHoldPort = makeHoldPort();

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      teacherProfileMapper,
      monitorProfileMapper,
      scheduleHoldPort,
    });

    await expect(
      service.updateAutoRenewalOrder(monitorActor, 'ord000000001', {
        expectedEditVersion: 0,
        lessonCount: 4,
        receivedPoints: 400,
        teacherProfileId: 'tch000000009',
        holdSlots: [{ weekday: 2, startSlot: 4 }],
      })
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'TEACHER_NOT_MANAGED' });
    expect(scheduleHoldPort.swapHolds).not.toHaveBeenCalled();
  });

  it('rejects slots exceeding the lesson count with LESSON_COUNT_TOO_LOW', async () => {
    const { db } = createMockDb();
    const renewalOrder = makeRenewalOrder();

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(renewalOrder),
    } as unknown as CourseOrderMapper;
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeTeacher()),
    } as unknown as TeacherProfileMapper;
    const scheduleHoldPort = makeHoldPort();

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      teacherProfileMapper,
      scheduleHoldPort,
    });

    await expect(
      service.updateAutoRenewalOrder(adminActor, 'ord000000001', {
        expectedEditVersion: 0,
        lessonCount: 4,
        receivedPoints: 400,
        holdSlots: [
          { weekday: 1, startSlot: 0 },
          { weekday: 2, startSlot: 0 },
          { weekday: 3, startSlot: 0 },
          { weekday: 4, startSlot: 0 },
          { weekday: 5, startSlot: 0 },
        ],
      })
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'LESSON_COUNT_TOO_LOW' });
  });

  it('rejects a schedule change when expected holds were already released', async () => {
    const { db } = createMockDb();
    const renewalOrder = makeRenewalOrder({ holdSkipReason: null });

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(renewalOrder),
    } as unknown as CourseOrderMapper;
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeTeacher()),
    } as unknown as TeacherProfileMapper;
    const scheduleHoldPort = makeHoldPort({
      hasActiveHolds: jest.fn().mockResolvedValue(false),
    });

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      teacherProfileMapper,
      scheduleHoldPort,
    });

    await expect(
      service.updateAutoRenewalOrder(adminActor, 'ord000000001', {
        expectedEditVersion: 0,
        lessonCount: 4,
        receivedPoints: 400,
        holdSlots: [{ weekday: 2, startSlot: 4 }],
      })
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'ORDER_STATE_CHANGED' });
    expect(scheduleHoldPort.swapHolds).not.toHaveBeenCalled();
  });

  it('rolls back without updating the order when swapHolds throws', async () => {
    const { db } = createMockDb();
    const renewalOrder = makeRenewalOrder();

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(renewalOrder),
      updateAutoRenewalOrder: jest.fn(),
      updateAutoRenewalBoundary: jest.fn(),
    } as unknown as CourseOrderMapper;
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeTeacher()),
    } as unknown as TeacherProfileMapper;
    const scheduleHoldPort = makeHoldPort({
      swapHolds: jest.fn().mockRejectedValue(new Error('slot taken')),
    });
    const auditLogMapper = { append: jest.fn() } as unknown as AuditLogMapper;
    const notificationPort = makeNotificationPort();

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      teacherProfileMapper,
      scheduleHoldPort,
      auditLogMapper,
      autoRenewalNotificationPort: notificationPort,
    });

    await expect(
      service.updateAutoRenewalOrder(adminActor, 'ord000000001', {
        expectedEditVersion: 0,
        lessonCount: 4,
        receivedPoints: 400,
        holdSlots: [{ weekday: 2, startSlot: 4 }],
      })
    ).rejects.toThrow('slot taken');

    expect(courseOrderMapper.updateAutoRenewalOrder).not.toHaveBeenCalled();
    expect(courseOrderMapper.updateAutoRenewalBoundary).not.toHaveBeenCalled();
    expect(auditLogMapper.append).not.toHaveBeenCalled();
    expect(notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('rebuilds group items from the class fee tier with expectedPoints null and no parent event', async () => {
    const { db } = createMockDb();
    const renewalOrder = makeRenewalOrder({
      orderKind: 'GROUP',
      studentProfileId: null,
      parentAccountId: null,
      classId: 'cls000000001',
      intendedTeacherProfileId: null,
      totalLessons: 4,
      expectedPoints: null,
      receivedPoints: 200,
      renewalTargetKey: 'grp:cls000000001',
    });
    const updatedOrder = {
      ...renewalOrder,
      totalLessons: 8,
      receivedPoints: 300,
      expectedPoints: null,
      editVersion: 1,
    };

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(renewalOrder),
      updateAutoRenewalOrder: jest.fn().mockResolvedValue(updatedOrder),
      updateAutoRenewalBoundary: jest.fn(),
      markNegotiationHandled: jest.fn(),
    } as unknown as CourseOrderMapper;
    const courseOrderItemMapper = {
      deleteByOrderId: jest.fn().mockResolvedValue(undefined),
      bulkInsert: jest.fn().mockResolvedValue([]),
    } as unknown as CourseOrderItemMapper;
    const classMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'cls000000001',
        name: 'Group A',
        status: 'ACTIVE',
        feePointsPerLesson: 30,
        monitorProfileId: 'monHolder01',
        teacherProfileId: 'tch000000001',
      }),
    } as unknown as ClassMapper;
    const priceTierMapper = {
      listAll: jest.fn().mockResolvedValue([
        { id: 'pt30', points: 30, status: 'ACTIVE', deletedAt: null },
      ]),
    } as unknown as PriceTierMapper;
    const scheduleHoldPort = makeHoldPort();
    const notificationPort = makeNotificationPort();
    const auditLogMapper = { append: jest.fn().mockResolvedValue({}) } as unknown as AuditLogMapper;

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      courseOrderItemMapper,
      classMapper,
      priceTierMapper,
      scheduleHoldPort,
      auditLogMapper,
      autoRenewalNotificationPort: notificationPort,
    });

    const result = await service.updateAutoRenewalOrder(monitorActor, 'ord000000001', {
      expectedEditVersion: 0,
      lessonCount: 8,
      receivedPoints: 300,
      holdSlots: [],
    });

    expect(result.expectedPoints).toBeNull();
    expect(priceTierMapper.listAll).not.toHaveBeenCalled();
    expect(courseOrderItemMapper.deleteByOrderId).not.toHaveBeenCalled();
    expect(courseOrderItemMapper.bulkInsert).not.toHaveBeenCalled();
    expect(notificationPort.dispatchAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'RENEWAL_UPDATED',
        kind: 'GROUP',
        classId: 'cls000000001',
        parentAccountId: null,
      })
    );
  });

  it('swaps group holds with the class teacher but keeps intendedTeacherProfileId null', async () => {
    const { db, client } = createMockDb();
    const renewalOrder = makeRenewalOrder({
      orderKind: 'GROUP',
      studentProfileId: null,
      parentAccountId: null,
      classId: 'cls000000001',
      intendedTeacherProfileId: null,
      totalLessons: 4,
      expectedPoints: null,
      receivedPoints: 200,
      renewalTargetKey: 'grp:cls000000001',
    });
    const updatedOrder = { ...renewalOrder, editVersion: 1 };
    const boundaryAt = new Date('2026-12-07T09:00:00Z');

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(renewalOrder),
      updateAutoRenewalOrder: jest.fn().mockResolvedValue(updatedOrder),
      updateAutoRenewalBoundary: jest
        .fn()
        .mockResolvedValue({ ...updatedOrder, overdueCancelAt: boundaryAt, holdSkipReason: null }),
      markNegotiationHandled: jest.fn(),
    } as unknown as CourseOrderMapper;
    const courseOrderItemMapper = {
      deleteByOrderId: jest.fn(),
      bulkInsert: jest.fn(),
    } as unknown as CourseOrderItemMapper;
    const classMapper = {
      findByIdForShare: jest.fn().mockResolvedValue({
        id: 'cls000000001',
        name: 'Group A',
        status: 'ACTIVE',
        feePointsPerLesson: 30,
        monitorProfileId: 'monHolder01',
        teacherProfileId: 'tchGroup0001',
      }),
    } as unknown as ClassMapper;
    const scheduleHoldPort = makeHoldPort();
    const auditLogMapper = { append: jest.fn().mockResolvedValue({}) } as unknown as AuditLogMapper;
    const notificationPort = makeNotificationPort();

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      courseOrderItemMapper,
      classMapper,
      scheduleHoldPort,
      auditLogMapper,
      autoRenewalNotificationPort: notificationPort,
    });

    const result = await service.updateAutoRenewalOrder(monitorActor, 'ord000000001', {
      expectedEditVersion: 0,
      lessonCount: 4,
      receivedPoints: 200,
      holdSlots: [{ weekday: 2, startSlot: 4 }],
    });

    expect(classMapper.findByIdForShare).toHaveBeenCalledWith('cls000000001', client);
    expect(scheduleHoldPort.swapHolds).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ teacherId: 'tchGroup0001', slotKind: 'GROUP' })
    );
    expect(courseOrderMapper.updateAutoRenewalOrder).toHaveBeenCalledWith(
      'ord000000001',
      0,
      expect.objectContaining({
        intendedTeacherProfileId: null,
        expectedPoints: null,
      }),
      expect.anything()
    );
    expect(courseOrderItemMapper.deleteByOrderId).not.toHaveBeenCalled();
    expect(courseOrderItemMapper.bulkInsert).not.toHaveBeenCalled();
    expect(result.overdueCancelAt).toEqual(boundaryAt);
    expect(result.intendedTeacherProfileId).toBeNull();
    expect(notificationPort.dispatchAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'RENEWAL_UPDATED', kind: 'GROUP' })
    );
  });

  it('dispatches PARENT_REQUEST with the teacher monitor after a parent adjust request', async () => {
    const { db } = createMockDb();
    const order = makeRenewalOrder({
      holderAccountId: 'accHolder001',
      parentAccountId: 'accParent001',
      intendedTeacherProfileId: 'tch000000001',
    });
    const adjustedAt = new Date('2026-12-10T01:00:00Z');

    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(order),
      updateNegotiation: jest.fn().mockResolvedValue({
        ...order,
        negotiationStatus: 'PENDING_MONITOR',
        updatedAt: adjustedAt,
      }),
    } as unknown as CourseOrderMapper;
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue(
        makeTeacher({ id: 'tch000000001', monitorProfileId: 'monTeacher01' })
      ),
    } as unknown as TeacherProfileMapper;
    const monitorProfileMapper = {
      findById: jest.fn().mockResolvedValue(
        makeMonitor({ id: 'monTeacher01', accountId: 'accTeacherMon' })
      ),
    } as unknown as MonitorProfileMapper;
    const notificationPort = makeNotificationPort();

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      teacherProfileMapper,
      monitorProfileMapper,
      autoRenewalNotificationPort: notificationPort,
    });

    await service.handleParentRenewalAction(parentActor, 'ord000000001', {
      action: 'REQUEST_ADJUST',
      tags: ['CHANGE_TIME'],
      note: 'Prefer Saturday morning',
    });

    expect(notificationPort.dispatchAfterCommit).toHaveBeenCalledWith({
      type: 'PARENT_REQUEST',
      orderId: 'ord000000001',
      targetKey: '1v1:stu000000001:tch000000001',
      kind: 'ONE_ON_ONE',
      holderAccountId: 'accHolder001',
      parentAccountId: 'accParent001',
      classId: null,
      cycleStart: '2026-12-07',
      eventVersion: adjustedAt.getTime(),
      teacherMonitorAccountId: 'accTeacherMon',
    });
  });

  it('exposes the field-level permission matrix for 1v1 and group orders', async () => {
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue(
        makeTeacher({ monitorProfileId: 'monTeacher01' })
      ),
    } as unknown as TeacherProfileMapper;
    const monitorProfileMapper = {
      findByAccountId: jest.fn(async (accountId: string) =>
        accountId === 'accTeacherMon'
          ? makeMonitor({ id: 'monTeacher01', accountId })
          : makeMonitor({ id: 'monHolder01', accountId })
      ),
    } as unknown as MonitorProfileMapper;
    const service = new CourseOrderService({
      teacherProfileMapper,
      monitorProfileMapper,
    });

    const oneOnOne = makeRenewalOrder({ holderAccountId: 'accOtherHolder' });
    const teacherMonitorActor: OrderActorContext = {
      accountId: 'accTeacherMon',
      role: 'MONITOR',
    };
    await expect(
      service.getOrderEditPermissions(teacherMonitorActor, oneOnOne)
    ).resolves.toEqual({
      canEditBilling: false,
      canEditSchedule: true,
      canChangeTeacher: false,
    });
    await expect(
      service.getOrderEditPermissions(
        teacherMonitorActor,
        makeOrder({ holderAccountId: 'accOtherHolder', source: 'MANUAL' })
      )
    ).resolves.toEqual({
      canEditBilling: false,
      canEditSchedule: false,
      canChangeTeacher: false,
    });
    await expect(service.getOrderEditPermissions(adminActor, oneOnOne)).resolves.toEqual({
      canEditBilling: true,
      canEditSchedule: true,
      canChangeTeacher: true,
    });
    await expect(
      service.getOrderEditPermissions(monitorActor, oneOnOne)
    ).resolves.toEqual({
      canEditBilling: false,
      canEditSchedule: false,
      canChangeTeacher: false,
    });
    await expect(
      service.getOrderEditPermissions(
        { accountId: 'accOtherHolder', role: 'MONITOR' },
        oneOnOne
      )
    ).resolves.toEqual({
      canEditBilling: true,
      canEditSchedule: false,
      canChangeTeacher: true,
    });

    const groupOrder = makeRenewalOrder({
      orderKind: 'GROUP',
      classId: 'cls000000001',
      studentProfileId: null,
      intendedTeacherProfileId: null,
    });
    await expect(
      service.getOrderEditPermissions(monitorActor, groupOrder)
    ).resolves.toEqual({
      canEditBilling: true,
      canEditSchedule: true,
      canChangeTeacher: false,
    });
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

  it('handleParentRenewalAction and addOrderProofs reject MANUAL or non-PENDING_CONFIRM orders for PARENT with 403 FORBIDDEN_ORDER_MUTATION', async () => {
    const { db } = createMockDb();
    const manualOrder = makeOrder({
      source: 'MANUAL',
      status: 'PENDING_CONFIRM',
      parentAccountId: 'accParent001',
    });
    const paidRenewalOrder = makeOrder({
      source: 'AUTO_RENEWAL',
      status: 'PAID',
      parentAccountId: 'accParent001',
    });

    const courseOrderMapper = {
      findByIdForUpdate: jest
        .fn()
        .mockResolvedValueOnce(manualOrder)
        .mockResolvedValueOnce(paidRenewalOrder)
        .mockResolvedValueOnce(manualOrder)
        .mockResolvedValueOnce(paidRenewalOrder),
    } as unknown as CourseOrderMapper;

    const service = new CourseOrderService({ db, courseOrderMapper });

    await expect(
      service.addOrderProofs(parentActor, 'ord000000001', ['private/dream/orders/proofs/p1.webp'])
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_ORDER_MUTATION' });

    await expect(
      service.addOrderProofs(parentActor, 'ord000000001', ['private/dream/orders/proofs/p1.webp'])
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_ORDER_MUTATION' });

    await expect(
      service.handleParentRenewalAction(parentActor, 'ord000000001', {
        action: 'REQUEST_ADJUST',
        tags: ['CHANGE_TIME'],
        note: 'Adjust please',
      })
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_ORDER_MUTATION' });

    await expect(
      service.handleParentRenewalAction(parentActor, 'ord000000001', {
        action: 'DECLINE_RENEWAL',
      })
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_ORDER_MUTATION' });
  });

  it('updateAutoRenewalOrder rejects teacher change by non-holder monitor with 403 TEACHER_NOT_MANAGED', async () => {
    const { db } = createMockDb();
    const renewalOrder = makeRenewalOrder({ holderAccountId: 'accOtherHolder' });
    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(renewalOrder),
    } as unknown as CourseOrderMapper;
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeTeacher({ monitorProfileId: 'mon000000001' })),
    } as unknown as TeacherProfileMapper;
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue(makeMonitor({ id: 'mon000000001' })),
    } as unknown as MonitorProfileMapper;
    const scheduleHoldPort = makeHoldPort();

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      teacherProfileMapper,
      monitorProfileMapper,
      scheduleHoldPort,
    });

    await expect(
      service.updateAutoRenewalOrder(monitorActor, 'ord000000001', {
        expectedEditVersion: 0,
        teacherProfileId: 'tch000000002',
        lessonCount: 4,
        receivedPoints: 400,
        holdSlots: [{ weekday: 2, startSlot: 4 }],
      })
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'TEACHER_NOT_MANAGED' });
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
    expect(timeslotMapper.lockUnscheduledForReallocation).toHaveBeenCalledWith(
      'stu000000002',
      100,
      0,
      2,
      client,
      'accMonitor01',
      undefined
    );
    expect(timeslotMapper.transferStudentByIds).toHaveBeenCalledWith(
      ['ts1', 'ts2'],
      'stu000000001',
      client
    );
    expect(log.primaryHolderAccountId).toBeNull();
    expect(log.detailJson).toHaveLength(2);

    await service.reallocateCredits(adminActor, {
      fromStudentProfileId: 'stu000000002',
      toStudentProfileId: 'stu000000001',
      groups: [{ priceTierPoints: 100, extraPrepFeePoints: 0, lessonCount: 2 }],
      remark: 'Admin transfer',
    });
    expect(timeslotMapper.lockUnscheduledForReallocation).toHaveBeenLastCalledWith(
      'stu000000002',
      100,
      0,
      2,
      client,
      undefined,
      undefined
    );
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

  it('createPaidTempOrderAndMintTimeslots enforces the 20-lesson trial cap for UNBOUND students', async () => {
    const { db, client } = createMockDb();
    const studentProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeStudent({ status: 'UNBOUND', accountId: null })),
    } as unknown as StudentProfileMapper;
    const teacherPricingPort: OrderTeacherPricingPort = {
      getEffectiveTierOnDate: jest.fn().mockResolvedValue({ tierId: 'pt150', points: 150 }),
    };
    const courseOrderMapper = {
      create: jest.fn().mockResolvedValue(makeOrder({ id: 'ordTrial0001', status: 'PAID' })),
    } as unknown as CourseOrderMapper;
    const timeslotMapper = {
      bulkInsertUnscheduled: jest
        .fn()
        .mockImplementation(async (rows: unknown[]) =>
          (rows as Array<Record<string, unknown>>).map((_, index) => makeTimeslot({ id: `tsT${index}` }))
        ),
    } as unknown as TimeslotMapper;
    const service = new CourseOrderService({
      db,
      studentProfileMapper,
      teacherPricingPort,
      courseOrderMapper,
      courseOrderItemMapper: {
        bulkInsert: jest.fn().mockResolvedValue([]),
      } as unknown as CourseOrderItemMapper,
      courseOrderProofMapper: {
        bulkInsert: jest.fn().mockResolvedValue([]),
      } as unknown as CourseOrderProofMapper,
      timeslotMapper,
      entityStateLogMapper: {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as EntityStateLogMapper,
    });

    await expect(
      service.createPaidTempOrderAndMintTimeslots(client, {
        studentProfileId: 'stu000000001',
        teacherProfileId: 'tch000000001',
        slotCount: 51,
        lessonDateUtc8: '2026-12-05',
        actorAccountId: monitorActor.accountId,
        actorRole: 'MONITOR',
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'TRIAL_LESSON_LIMIT_EXCEEDED',
      details: { maxLessons: 50 },
    });
    expect(courseOrderMapper.create).not.toHaveBeenCalled();

    const dynamicService = new CourseOrderService({
      db,
      studentProfileMapper,
      teacherPricingPort,
      courseOrderMapper,
      courseOrderItemMapper: {
        bulkInsert: jest.fn().mockResolvedValue([]),
      } as unknown as CourseOrderItemMapper,
      courseOrderProofMapper: {
        bulkInsert: jest.fn().mockResolvedValue([]),
      } as unknown as CourseOrderProofMapper,
      timeslotMapper,
      entityStateLogMapper: {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as EntityStateLogMapper,
      systemConfigService: {
        getTrialOrderMaxLessons: jest.fn().mockResolvedValue(20),
      },
    });
    await expect(
      dynamicService.createPaidTempOrderAndMintTimeslots(client, {
        studentProfileId: 'stu000000001',
        teacherProfileId: 'tch000000001',
        slotCount: 21,
        lessonDateUtc8: '2026-12-05',
        actorAccountId: monitorActor.accountId,
        actorRole: 'MONITOR',
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'TRIAL_LESSON_LIMIT_EXCEEDED',
      details: { maxLessons: 20 },
    });
    expect(courseOrderMapper.create).not.toHaveBeenCalled();

    const result = await service.createPaidTempOrderAndMintTimeslots(client, {
      studentProfileId: 'stu000000001',
      teacherProfileId: 'tch000000001',
      slotCount: 50,
      lessonDateUtc8: '2026-12-05',
      actorAccountId: monitorActor.accountId,
      actorRole: 'MONITOR',
    });
    expect(result.timeslotIds).toHaveLength(50);
  });

  it('deleteOrderProof enforces state/source, 404 for missing key, and resets has_proof on empty', async () => {
    const { db, client } = createMockDb();
    const manualPending = makeOrder({ status: 'PENDING_CONFIRM', source: 'MANUAL' });
    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(manualPending),
      setHasProof: jest.fn().mockResolvedValue({ ...manualPending, hasProof: false }),
    } as unknown as CourseOrderMapper;
    const courseOrderProofMapper = {
      deleteByOrderIdAndKey: jest.fn().mockResolvedValue(true),
      countByOrderId: jest.fn().mockResolvedValue(0),
    } as unknown as CourseOrderProofMapper;
    const service = new CourseOrderService({ db, courseOrderMapper, courseOrderProofMapper });

    await service.deleteOrderProof(monitorActor, 'ord000000001', 'private/a.webp');
    expect(courseOrderProofMapper.deleteByOrderIdAndKey).toHaveBeenCalledWith(
      'ord000000001',
      'private/a.webp',
      client
    );
    expect(courseOrderMapper.setHasProof).toHaveBeenCalledWith(
      'ord000000001',
      false,
      client
    );

    (courseOrderProofMapper.deleteByOrderIdAndKey as jest.Mock).mockResolvedValueOnce(false);
    await expect(
      service.deleteOrderProof(monitorActor, 'ord000000001', 'private/missing.webp')
    ).rejects.toMatchObject({ statusCode: 404, errorCode: 'PROOF_NOT_FOUND' });

    (courseOrderMapper.findByIdForUpdate as jest.Mock).mockResolvedValueOnce(
      makeOrder({ status: 'PAID', source: 'MANUAL' })
    );
    await expect(
      service.deleteOrderProof(monitorActor, 'ord000000001', 'private/a.webp')
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'ORDER_STATE_CHANGED' });

    (courseOrderMapper.findByIdForUpdate as jest.Mock).mockResolvedValueOnce(
      makeOrder({ status: 'PENDING_CONFIRM', source: 'AUTO_RENEWAL' })
    );
    await expect(
      service.deleteOrderProof(monitorActor, 'ord000000001', 'private/a.webp')
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'ORDER_STATE_CHANGED' });
  });

  it('canViewOrder returns read-only collaborator access for 1v1 intended/active timeslot teachers', async () => {
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue(makeMonitor({ id: 'monCollab01' })),
    } as unknown as MonitorProfileMapper;
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeTeacher({ monitorProfileId: 'monCollab01' })),
    } as unknown as TeacherProfileMapper;
    const timeslotMapper = {
      hasActiveTeacherUnderMonitor: jest.fn().mockResolvedValue(false),
    } as unknown as TimeslotMapper;
    const service = new CourseOrderService({
      monitorProfileMapper,
      teacherProfileMapper,
      timeslotMapper,
    });
    const collaboratorActor: OrderActorContext = {
      accountId: 'accCollab01',
      role: 'MONITOR',
    };

    expect(await service.canViewOrder(adminActor, makeOrder())).toEqual({
      canView: true,
      isReadOnlyCollaborator: false,
    });
    expect(await service.canViewOrder(monitorActor, makeOrder())).toEqual({
      canView: true,
      isReadOnlyCollaborator: false,
    });
    expect(
      await service.canViewOrder(collaboratorActor, makeOrder({ source: 'MANUAL' }))
    ).toEqual({ canView: true, isReadOnlyCollaborator: true });

    (teacherProfileMapper.findById as jest.Mock).mockResolvedValueOnce(
      makeTeacher({ monitorProfileId: 'monOther0001' })
    );
    (timeslotMapper.hasActiveTeacherUnderMonitor as jest.Mock).mockResolvedValueOnce(true);
    expect(await service.canViewOrder(collaboratorActor, makeOrder())).toEqual({
      canView: true,
      isReadOnlyCollaborator: true,
    });
    expect(timeslotMapper.hasActiveTeacherUnderMonitor).toHaveBeenCalledWith(
      'stu000000001',
      'monCollab01',
      undefined
    );

    (teacherProfileMapper.findById as jest.Mock).mockResolvedValueOnce(
      makeTeacher({ monitorProfileId: 'monOther0001' })
    );
    expect(await service.canViewOrder(collaboratorActor, makeOrder())).toEqual({
      canView: false,
      isReadOnlyCollaborator: false,
    });

    (teacherProfileMapper.findById as jest.Mock).mockResolvedValueOnce(
      makeTeacher({ monitorProfileId: 'monCollab01' })
    );
    expect(
      await service.canViewOrder(
        collaboratorActor,
        makeOrder({ source: 'AUTO_RENEWAL', status: 'PENDING_CONFIRM' })
      )
    ).toEqual({ canView: true, isReadOnlyCollaborator: false });

    expect(
      await service.canViewOrder(
        parentActor,
        makeOrder({ parentAccountId: 'accParent001' })
      )
    ).toEqual({ canView: true, isReadOnlyCollaborator: false });
    expect(
      await service.canViewOrder(parentActor, makeOrder({ parentAccountId: 'accOtherParent' }))
    ).toEqual({ canView: false, isReadOnlyCollaborator: false });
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

  it('CourseOrderMapper.findLatestPaidOneOnOneByStudent queries PAID 1v1 order ordered by updated_at DESC, id DESC', async () => {
    const getOne = jest.fn().mockResolvedValueOnce({
      id: 'ordPaid00001',
      holder_account_id: 'accMon000002',
    });
    const db = { getOne } as unknown as DatabaseService;
    const mapper = new CourseOrderMapper(db);

    const latest = await mapper.findLatestPaidOneOnOneByStudent('stu000000001');
    expect(latest).toEqual({
      orderId: 'ordPaid00001',
      holderAccountId: 'accMon000002',
    });
    const [sql, params] = getOne.mock.calls[0];
    expect(sql).toContain('FROM dream.course_orders');
    expect(sql).toContain("order_kind = 'ONE_ON_ONE'");
    expect(sql).toContain("status = 'PAID'");
    expect(sql).toContain('ORDER BY updated_at DESC, id DESC');
    expect(sql).toContain('LIMIT 1');
    expect(params).toEqual(['stu000000001']);
  });

  it('CourseOrderMapper.hasPaidOneOnOneOrderByParentAccount filters PAID ONE_ON_ONE while hasPaidOrderByParentAccount keeps any-PAID semantics', async () => {
    const getOne = jest
      .fn()
      .mockResolvedValueOnce({ exists: 1 })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ exists: 1 });
    const db = { getOne } as unknown as DatabaseService;
    const mapper = new CourseOrderMapper(db);

    await expect(mapper.hasPaidOneOnOneOrderByParentAccount('accParent001')).resolves.toBe(true);
    const [sql1, params1] = getOne.mock.calls[0] as [string, unknown[]];
    expect(sql1).toContain('FROM dream.course_orders co');
    expect(sql1).toContain("co.status = 'PAID'");
    expect(sql1).toContain('co.order_kind = $2');
    expect(sql1).toContain('FROM dream.student_profiles sp');
    expect(params1).toEqual(['accParent001', 'ONE_ON_ONE']);

    await expect(mapper.hasPaidOrderByParentAccount('accParent002')).resolves.toBe(false);
    const [sql2, params2] = getOne.mock.calls[1] as [string, unknown[]];
    expect(sql2).not.toContain('co.order_kind =');
    expect(params2).toEqual(['accParent002']);

    await expect(mapper.hasPaidOrderByParentAccount('accParent003')).resolves.toBe(true);
    const [sql3, params3] = getOne.mock.calls[2] as [string, unknown[]];
    expect(sql3).toContain("co.status = 'PAID'");
    expect(sql3).not.toContain('co.order_kind =');
    expect(params3).toEqual(['accParent003']);
  });

  it('searchStudentCandidates validates >=3 chars, forbids non-monitor/admin, and returns up to 10 candidates without PII', async () => {
    const studentProfileMapper = {
      searchOrderCandidatesByNickname: jest.fn().mockResolvedValue([
        { id: 'stu000000001', nickname: 'AliceZ', status: 'ACTIVE' },
        { id: 'stu000000002', nickname: 'AliceTrial', status: 'UNBOUND' },
      ]),
    } as unknown as StudentProfileMapper;
    const service = new CourseOrderService({ studentProfileMapper });

    const parentActor: OrderActorContext = { accountId: 'accParent001', role: 'PARENT' };
    await expect(service.searchStudentCandidates('Ali', parentActor)).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'FORBIDDEN',
    });

    const monitorActor: OrderActorContext = { accountId: 'accMonitor01', role: 'MONITOR' };
    await expect(service.searchStudentCandidates('Al', monitorActor)).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'VALIDATION_FAILED',
    });

    const res = await service.searchStudentCandidates('  Ali ', monitorActor);
    expect(studentProfileMapper.searchOrderCandidatesByNickname).toHaveBeenCalledWith('Ali', 10);
    expect(res.items).toHaveLength(2);
    expect(res.items[0]).toEqual({ id: 'stu000000001', nickname: 'AliceZ', status: 'ACTIVE' });
    expect((res.items[0] as unknown as Record<string, unknown>).contactInfo).toBeUndefined();
    expect((res.items[0] as unknown as Record<string, unknown>).contactMask).toBeUndefined();
  });

  it('getStudentOrderVerificationSummary masks contactInfo (including <=4 chars), rejects ARCHIVED/deleted, and classifies latest PAID holder', async () => {
    const monitorActor: OrderActorContext = { accountId: 'accMonSelf01', role: 'MONITOR' };
    const adminActorLocal: OrderActorContext = { accountId: 'accAdm000001', role: 'ADMIN' };
    const adminAccountPort: AdminAccountPort = {
      getPermanentMasterAdminAccountId: jest.fn().mockResolvedValue('accMasterAdm'),
    };

    // 1) >4 chars contact + other monitor holder => isCrossMonitor = true
    const studentMapper1 = {
      findById: jest.fn().mockResolvedValue(
        makeStudent({ id: 'stu000000001', nickname: 'AliceZ', status: 'ACTIVE', contactInfo: '13800138000' })
      ),
    } as unknown as StudentProfileMapper;
    const orderMapper1 = {
      findLatestPaidOneOnOneByStudent: jest.fn().mockResolvedValue({
        orderId: 'ordPaidOther',
        holderAccountId: 'accMonOther1',
      }),
    } as unknown as CourseOrderMapper;
    const monitorMapper1 = {
      findByAccountId: jest.fn().mockResolvedValue({
        id: 'monOther0001',
        accountId: 'accMonOther1',
        displayName: 'Mia',
      }),
    } as unknown as MonitorProfileMapper;

    const svc1 = new CourseOrderService({
      studentProfileMapper: studentMapper1,
      courseOrderMapper: orderMapper1,
      monitorProfileMapper: monitorMapper1,
      adminAccountPort,
    });
    const res1 = await svc1.getStudentOrderVerificationSummary('stu000000001', monitorActor);
    expect(res1).toEqual({
      studentProfileId: 'stu000000001',
      nickname: 'AliceZ',
      status: 'ACTIVE',
      contactMask: '****8000',
      lastPaidHolderType: 'MONITOR',
      lastPaidHolderName: 'Mia',
      isCrossMonitor: true,
    });

    // 2) <=4 chars contact ('wx9' and 'ab12') + self monitor holder => isCrossMonitor = false
    const studentMapper2 = {
      findById: jest
        .fn()
        .mockResolvedValueOnce(
          makeStudent({ id: 'stu000000002', status: 'UNBOUND', contactInfo: 'wx9' })
        )
        .mockResolvedValueOnce(
          makeStudent({ id: 'stu000000003', status: 'ACTIVE', contactInfo: 'ab12' })
        ),
    } as unknown as StudentProfileMapper;
    const orderMapper2 = {
      findLatestPaidOneOnOneByStudent: jest.fn().mockResolvedValue({
        orderId: 'ordPaidSelf',
        holderAccountId: 'accMonSelf01',
      }),
    } as unknown as CourseOrderMapper;
    const monitorMapper2 = {
      findByAccountId: jest.fn().mockResolvedValue({
        id: 'monSelf00001',
        accountId: 'accMonSelf01',
        displayName: 'Leo',
      }),
    } as unknown as MonitorProfileMapper;

    const svc2 = new CourseOrderService({
      studentProfileMapper: studentMapper2,
      courseOrderMapper: orderMapper2,
      monitorProfileMapper: monitorMapper2,
      adminAccountPort,
    });
    const resShort3 = await svc2.getStudentOrderVerificationSummary('stu000000002', monitorActor);
    expect(resShort3.contactMask).toBe('wx9');
    expect(resShort3.lastPaidHolderType).toBe('MONITOR');
    expect(resShort3.lastPaidHolderName).toBe('Leo');
    expect(resShort3.isCrossMonitor).toBe(false);

    const resShort4 = await svc2.getStudentOrderVerificationSummary('stu000000003', monitorActor);
    expect(resShort4.contactMask).toBe('ab12');

    // 3) Platform direct holder (permanent master admin OR missing monitor profile)
    const orderMapperPlatform = {
      findLatestPaidOneOnOneByStudent: jest
        .fn()
        .mockResolvedValueOnce({ orderId: 'ordPlat1', holderAccountId: 'accMasterAdm' })
        .mockResolvedValueOnce({ orderId: 'ordPlat2', holderAccountId: 'accOrphanMon' }),
    } as unknown as CourseOrderMapper;
    const monitorMapperMissing = {
      findByAccountId: jest.fn().mockResolvedValue(null),
    } as unknown as MonitorProfileMapper;
    const svcPlatform = new CourseOrderService({
      studentProfileMapper: studentMapper1,
      courseOrderMapper: orderMapperPlatform,
      monitorProfileMapper: monitorMapperMissing,
      adminAccountPort,
    });

    const resPlatMaster = await svcPlatform.getStudentOrderVerificationSummary(
      'stu000000001',
      monitorActor
    );
    expect(resPlatMaster.lastPaidHolderType).toBe('PLATFORM');
    expect(resPlatMaster.lastPaidHolderName).toBeNull();
    expect(resPlatMaster.isCrossMonitor).toBe(true);

    const resPlatFallback = await svcPlatform.getStudentOrderVerificationSummary(
      'stu000000001',
      adminActorLocal
    );
    expect(resPlatFallback.lastPaidHolderType).toBe('PLATFORM');
    expect(resPlatFallback.lastPaidHolderName).toBeNull();
    expect(resPlatFallback.isCrossMonitor).toBe(false);

    // 4) No PAID history (e.g. only PENDING_CONFIRM / CANCELLED ignored) => NONE, isCrossMonitor = false
    const orderMapperNone = {
      findLatestPaidOneOnOneByStudent: jest.fn().mockResolvedValue(null),
    } as unknown as CourseOrderMapper;
    const svcNone = new CourseOrderService({
      studentProfileMapper: studentMapper1,
      courseOrderMapper: orderMapperNone,
      monitorProfileMapper: monitorMapperMissing,
    });
    const resNone = await svcNone.getStudentOrderVerificationSummary('stu000000001', monitorActor);
    expect(resNone.lastPaidHolderType).toBe('NONE');
    expect(resNone.lastPaidHolderName).toBeNull();
    expect(resNone.isCrossMonitor).toBe(false);

    // 5) ARCHIVED / deleted / missing student => 404 STUDENT_NOT_FOUND
    const studentMapperMissing = {
      findById: jest
        .fn()
        .mockResolvedValueOnce(makeStudent({ status: 'ARCHIVED' }))
        .mockResolvedValueOnce(makeStudent({ deletedAt: new Date() }))
        .mockResolvedValueOnce(null),
    } as unknown as StudentProfileMapper;
    const svcMissing = new CourseOrderService({
      studentProfileMapper: studentMapperMissing,
    });
    await expect(
      svcMissing.getStudentOrderVerificationSummary('stu000000001', monitorActor)
    ).rejects.toMatchObject({ statusCode: 404, errorCode: 'STUDENT_NOT_FOUND' });
    await expect(
      svcMissing.getStudentOrderVerificationSummary('stu000000001', monitorActor)
    ).rejects.toMatchObject({ statusCode: 404, errorCode: 'STUDENT_NOT_FOUND' });
    await expect(
      svcMissing.getStudentOrderVerificationSummary('stu000000001', monitorActor)
    ).rejects.toMatchObject({ statusCode: 404, errorCode: 'STUDENT_NOT_FOUND' });
  });

  it('computes 12.5% reference leave quota via getStudentReferenceLeaveQuota', async () => {
    const timeslotMapper = {
      countEffectiveByStudent: jest.fn().mockResolvedValue(16),
    } as unknown as TimeslotMapper;
    const svc = new CourseOrderService({ timeslotMapper });

    const res = await svc.getStudentReferenceLeaveQuota('stu000000001');
    expect(res).toEqual({
      effectiveLessonCount: 16,
      referenceLeaveQuota: 2,
    });
  });

  it('checks active auto-renewal orders and cancels unproofed order in caller tx', async () => {
    const client = { query: jest.fn() } as unknown as PoolClient;
    const listPendingAutoRenewalByStudent = jest.fn().mockResolvedValue([
      { id: 'ord_ar_1', hasProof: false },
      { id: 'ord_ar_2', hasProof: true },
    ]);
    const findByIdForUpdate = jest.fn();
    const markCancelled = jest.fn();
    const appendLog = jest.fn().mockResolvedValue({});

    const svc = new CourseOrderService({
      courseOrderMapper: {
        listPendingAutoRenewalByStudent,
        findByIdForUpdate,
        markCancelled,
      } as unknown as CourseOrderMapper,
      entityStateLogMapper: { append: appendLog } as unknown as EntityStateLogMapper,
    });

    const checkRes = await svc.checkActiveAutoRenewalOrders(client, 'stu000000001');
    expect(checkRes).toEqual({
      pendingOrderIds: ['ord_ar_1', 'ord_ar_2'],
      hasProofPendingOrder: true,
    });

    findByIdForUpdate.mockResolvedValueOnce(null);
    await expect(
      svc.cancelOrderWithClient(client, 'ord_missing', 'acc_mon1', 'Replaced')
    ).rejects.toMatchObject({ statusCode: 404, errorCode: 'ORDER_NOT_FOUND' });

    findByIdForUpdate.mockResolvedValueOnce({
      id: 'ord_proof',
      status: 'PENDING_CONFIRM',
      hasProof: true,
      editVersion: 0,
    });
    await expect(
      svc.cancelOrderWithClient(client, 'ord_proof', 'acc_mon1', 'Replaced')
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'ORDER_STATE_CHANGED' });

    findByIdForUpdate.mockResolvedValueOnce({
      id: 'ord_ok',
      status: 'PENDING_CONFIRM',
      hasProof: false,
      editVersion: 2,
    });
    markCancelled.mockResolvedValueOnce(null);
    await expect(
      svc.cancelOrderWithClient(client, 'ord_ok', 'acc_mon1', 'Replaced')
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'ORDER_STATE_CHANGED' });

    findByIdForUpdate.mockResolvedValueOnce({
      id: 'ord_ok',
      status: 'PENDING_CONFIRM',
      hasProof: false,
      editVersion: 2,
    });
    markCancelled.mockResolvedValueOnce({ id: 'ord_ok', status: 'CANCELLED' });
    const cancelled = await svc.cancelOrderWithClient(
      client,
      'ord_ok',
      'acc_mon1',
      'Replaced by FIXED_4W',
      'trc_cancel'
    );
    expect(cancelled.status).toBe('CANCELLED');
    expect(appendLog).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'COURSE_ORDER',
        entityId: 'ord_ok',
        fromStatus: 'PENDING_CONFIRM',
        toStatus: 'CANCELLED',
        reason: 'Replaced by FIXED_4W',
      }),
      client
    );
  });

  it('CourseOrderMapper.listParentOrdersKeyset omits student_profiles/classes JOINs and returns classId', async () => {
    const executeQuery = jest.fn().mockResolvedValue([
      {
        order_id: 'ord_001',
        student_profile_id: 'stu_001',
        class_id: 'cls_001',
        order_kind: 'GROUP',
        total_lessons: 10,
        remaining_count: 6,
        price_tier_points: 120,
        is_renewal_pinned: false,
        status: 'PAID',
        created_at: '2026-04-01T00:00:00.000Z',
      },
    ]);
    const db = { executeQuery } as unknown as DatabaseService;
    const mapper = new CourseOrderMapper(db);

    const page = await mapper.listParentOrdersKeyset({
      parentAccountId: 'acc_parent_01',
      limit: 10,
    });
    const [sql] = executeQuery.mock.calls[0] as [string, unknown[]];

    expect(sql).not.toContain('LEFT JOIN dream.student_profiles');
    expect(sql).not.toContain('LEFT JOIN dream.classes');
    expect(sql).not.toContain('student_nickname');
    expect(sql).not.toContain('package_name');
    expect(sql).toContain('EXISTS (SELECT 1 FROM dream.student_profiles sp');
    expect(sql).toContain('co.class_id');
    expect(page.items[0]).toMatchObject({
      orderId: 'ord_001',
      studentProfileId: 'stu_001',
      studentNickname: '',
      classId: 'cls_001',
      orderKind: 'GROUP',
      packageName: 'Group Package',
    });
  });

  it('CourseOrderMapper.findPendingRenewalByStudents omits student_profiles JOIN while keeping c/mp/mp_class', async () => {
    const executeQuery = jest.fn().mockResolvedValue([
      {
        order_id: 'ord_ren_01',
        student_profile_id: 'stu_001',
        package_name: '1v1 Renewal',
        total_lessons: 8,
        price_tier_points: 100,
        overdue_cancel_at: '2026-04-10T00:00:00.000Z',
        monitor_profile_id: 'mon_001',
        monitor_wechat_qr_key: 'qr_mon',
      },
    ]);
    const db = { executeQuery } as unknown as DatabaseService;
    const mapper = new CourseOrderMapper(db);

    const rows = await mapper.findPendingRenewalByStudents(['stu_001']);
    const [sql] = executeQuery.mock.calls[0] as [string, unknown[]];

    expect(sql).not.toContain('LEFT JOIN dream.student_profiles');
    expect(sql).not.toContain('student_nickname');
    expect(sql).toContain('LEFT JOIN dream.classes c');
    expect(sql).toContain('LEFT JOIN dream.monitor_profiles mp');
    expect(sql).toContain('LEFT JOIN dream.monitor_profiles mp_class');
    expect(rows[0].studentNickname).toBe('');
    expect(rows[0].monitorProfileId).toBe('mon_001');
    expect(rows[0].monitorWechatQrKey).toBe('qr_mon');
  });

  it('updateAutoRenewalOrder triggers R3A audit with editVersion and trimmed forceReason when only teacherProfileId changes to a different tier for UNBOUND student', async () => {
    const { db } = createMockDb();
    const existing = makeOrder({
      id: 'ord_ren_tch_01',
      source: 'AUTO_RENEWAL',
      status: 'PENDING_CONFIRM',
      orderKind: 'ONE_ON_ONE',
      studentProfileId: 'stu000000001',
      parentAccountId: null,
      holderAccountId: 'accMonitor01',
      intendedTeacherProfileId: 'tch000000001',
      totalLessons: 4,
      expectedPoints: 400,
      receivedPoints: 400,
      renewalCycleStart: '2026-02-02',
      renewalTargetKey: '1v1:stu000000001:tch000000001',
      editVersion: 0,
    });
    const updated = {
      ...existing,
      intendedTeacherProfileId: 'tch000000002',
      expectedPoints: 480,
      receivedPoints: 400,
      forceSubmitReason: 'Keep quoted price',
      editVersion: 1,
    };
    const trialForceSubmitAuditPort = {
      notifyAfterCommit: jest.fn().mockResolvedValue(undefined),
    };
    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(existing),
      updateAutoRenewalOrder: jest.fn().mockResolvedValue(updated),
      updateAutoRenewalBoundary: jest.fn().mockResolvedValue(updated),
      markNegotiationHandled: jest.fn().mockResolvedValue(updated),
    } as unknown as CourseOrderMapper;
    const scheduleHoldPort: ScheduleHoldPort = {
      isReady: () => true,
      hasActiveHolds: jest.fn().mockResolvedValue(true),
      reserveHolds: jest.fn(),
      swapHolds: jest.fn().mockResolvedValue({
        reservedSlots: [{ lessonStartAtUtc8: new Date('2026-02-02T01:00:00Z') }],
      }),
      releaseHolds: jest.fn(),
      convertHoldsToScheduled: jest.fn(),
      reserveExplicitHolds: jest.fn(),
      swapExplicitHolds: jest.fn(),
      convertHoldsToScheduledDetailed: jest.fn(),
    };
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'tch000000002',
        status: 'ACTIVE',
        monitorProfileId: 'mon000000001',
        resignationDate: null,
      }),
    } as unknown as TeacherProfileMapper;
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue({
        id: 'mon000000001',
        displayName: 'Monitor Lin',
      }),
    } as unknown as MonitorProfileMapper;
    const studentProfileMapper = {
      findById: jest.fn().mockResolvedValue(
        makeStudent({ id: 'stu000000001', nickname: 'LeoZ12', status: 'UNBOUND', accountId: null })
      ),
    } as unknown as StudentProfileMapper;
    const teacherPricingPort: OrderTeacherPricingPort = {
      getEffectiveTierOnDate: jest.fn().mockResolvedValue({ tierId: 'pt2000000001', points: 120 }),
    };

    const service = new CourseOrderService({
      db,
      courseOrderMapper,
      courseOrderItemMapper: {
        deleteByOrderId: jest.fn().mockResolvedValue(undefined),
        bulkInsert: jest.fn().mockResolvedValue(undefined),
      } as unknown as CourseOrderItemMapper,
      auditLogMapper: { append: jest.fn().mockResolvedValue({}) } as unknown as AuditLogMapper,
      scheduleHoldPort,
      teacherProfileMapper,
      monitorProfileMapper,
      studentProfileMapper,
      teacherPricingPort,
      trialForceSubmitAuditPort,
      systemConfigService: {
        getTrialOrderMaxLessons: jest.fn().mockResolvedValue(10),
      },
    });

    const result = await service.updateAutoRenewalOrder(
      { accountId: 'accMonitor01', role: 'MONITOR' },
      'ord_ren_tch_01',
      {
        expectedEditVersion: 0,
        lessonCount: 4,
        receivedPoints: 400,
        teacherProfileId: 'tch000000002',
        holdSlots: [{ weekday: 2, startSlot: 4 }],
        forceReason: '  Keep quoted price  ',
      }
    );

    expect(result.editVersion).toBe(1);
    expect(courseOrderMapper.updateAutoRenewalOrder).toHaveBeenCalledWith(
      'ord_ren_tch_01',
      0,
      expect.objectContaining({ forceSubmitReason: 'Keep quoted price' }),
      expect.anything()
    );
    expect(trialForceSubmitAuditPort.notifyAfterCommit).toHaveBeenCalledTimes(1);
    expect(trialForceSubmitAuditPort.notifyAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: 'ord_ren_tch_01',
        studentProfileId: 'stu000000001',
        studentCanonicalName: 'LeoZ12',
        actorRole: 'MONITOR',
        expectedPoints: 480,
        receivedPoints: 400,
        pointsDelta: -80,
        forceReason: 'Keep quoted price',
        editVersion: 1,
      })
    );
  });
});
