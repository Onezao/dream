/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import {
  AdminAccountMapper,
  AuditLogMapper,
  computeOrderLessonDistribution,
  CourseOrderMapper,
  CourseOrderReallocationLogMapper,
  CourseOrderRecord,
  CourseOrderService,
  CreditDeductionMapper,
  CreditDeductionOrderSliceMapper,
  CreditDeductionProofMapper,
  CreditDeductionRecord,
  CreditDeductionService,
  EntityStateLogMapper,
  MonitorProfileMapper,
  type M4NotificationPort,
  OrderActorContext,
  PriceTierMapper,
  resolveOrderReconciliationSummary,
  StudentProfileMapper,
  TimeslotMapper,
  TimeslotRecord,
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
    status: 'PAID',
    studentProfileId: 'stu000000001',
    parentAccountId: 'accParent001',
    classId: null,
    holderAccountId: 'accMonitor01',
    intendedTeacherProfileId: null,
    hasExtraPrepFee: false,
    totalLessons: 6,
    expectedPoints: 600,
    receivedPoints: 590,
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
    editVersion: 1,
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
    lessonDate: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  };
}

function makeDeduction(overrides: Partial<CreditDeductionRecord> = {}): CreditDeductionRecord {
  return {
    id: 'ded000000001',
    deductionKind: 'ONE_ON_ONE_MANUAL',
    studentProfileId: 'stu000000001',
    classId: null,
    sourceTag: null,
    totalLessons: 1,
    totalPoints: 100,
    financeRemark: 'Refund',
    detailJson: [],
    operatorAccountId: 'accMonitor01',
    isAdminFallback: false,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  };
}

const monitorActor: OrderActorContext = { accountId: 'accMonitor01', role: 'MONITOR' };
const otherMonitorActor: OrderActorContext = { accountId: 'accMonitor99', role: 'MONITOR' };
const adminActor: OrderActorContext = { accountId: 'accAdmin0001', role: 'ADMIN' };

describe('computeOrderLessonDistribution & resolveOrderReconciliationSummary', () => {
  it('satisfies 5-state conservation and excludes ABNORMAL_ROLLBACK', () => {
    const order = makeOrder({
      studentProfileId: 'stu000000001',
      totalLessons: 6,
      receivedPoints: 605,
    });
    const timeslots: TimeslotRecord[] = [
      makeTimeslot({ id: 't1', status: 'COMPLETED', studentProfileId: 'stu000000001', totalPoints: 100 }),
      makeTimeslot({ id: 't2', status: 'SCHEDULED', studentProfileId: 'stu000000001', totalPoints: 100 }),
      makeTimeslot({ id: 't3', status: 'UNSCHEDULED', studentProfileId: 'stu000000001', totalPoints: 100 }),
      makeTimeslot({ id: 't4', status: 'COMPLETED', studentProfileId: 'stu000000002', totalPoints: 100 }),
      makeTimeslot({ id: 't5', status: 'UNSCHEDULED', studentProfileId: 'stu000000002', totalPoints: 100 }),
      makeTimeslot({
        id: 't6',
        status: 'CANCELLED',
        cancelledReason: 'DEDUCTION',
        studentProfileId: 'stu000000001',
        totalPoints: 105,
      }),
      makeTimeslot({
        id: 't7',
        status: 'CANCELLED',
        cancelledReason: 'ABNORMAL_ROLLBACK',
        studentProfileId: 'stu000000001',
        totalPoints: 999,
      }),
    ];

    const dist = computeOrderLessonDistribution(order, timeslots);
    expect(dist).toEqual({
      completedCount: 1,
      scheduledCount: 1,
      unscheduledRefundableCount: 1,
      reallocatedCount: 2,
      reallocatedUnscheduledCount: 1,
      deductedCount: 1,
      deductedPoints: 105,
      remainingEffectivePoints: 500,
    });
    expect(
      dist.completedCount +
        dist.scheduledCount +
        dist.unscheduledRefundableCount +
        dist.reallocatedCount +
        dist.deductedCount
    ).toBe(order.totalLessons);

    const summary = resolveOrderReconciliationSummary(order, timeslots);
    expect(summary).toEqual({
      originalPoints: 605,
      deductedPoints: 105,
      deductedLessons: 1,
      remainingEffectivePoints: 500,
      remainingUnscheduledLessons: 1,
    });
  });
});

describe('CreditDeductionService.previewOrderDeduction', () => {
  it('returns FIFO slotPointsFifo, non-blocking future counts, and holder metadata', async () => {
    const order = makeOrder({ holderAccountId: 'accMonitor01', totalLessons: 4, receivedPoints: 393 });
    const timeslots = [
      makeTimeslot({ id: 't1', status: 'UNSCHEDULED', priceTierPoints: 100, extraPrepFeePoints: 0, totalPoints: 98 }),
      makeTimeslot({ id: 't2', status: 'UNSCHEDULED', priceTierPoints: 100, extraPrepFeePoints: 0, totalPoints: 98 }),
      makeTimeslot({ id: 't3', status: 'UNSCHEDULED', priceTierPoints: 100, extraPrepFeePoints: 0, totalPoints: 99 }),
      makeTimeslot({
        id: 't4',
        status: 'SCHEDULED',
        lessonDate: '2026-12-30',
        priceTierPoints: 100,
        extraPrepFeePoints: 0,
        totalPoints: 98,
      }),
    ];

    const service = new CreditDeductionService({
      courseOrderMapper: { findById: jest.fn().mockResolvedValue(order) } as unknown as CourseOrderMapper,
      studentProfileMapper: { findById: jest.fn().mockResolvedValue(makeStudent()) } as unknown as StudentProfileMapper,
      timeslotMapper: {
        listByOrderId: jest.fn().mockResolvedValue(timeslots),
        countFutureScheduledOtherOrders: jest.fn().mockResolvedValue(2),
      } as unknown as TimeslotMapper,
      sliceMapper: { listByOrderId: jest.fn().mockResolvedValue([]) } as unknown as CreditDeductionOrderSliceMapper,
      monitorProfileMapper: {
        findByAccountId: jest.fn().mockResolvedValue({
          id: 'mp1',
          accountId: 'accMonitor01',
          displayName: 'Monitor One',
          status: 'ACTIVE',
        }),
      } as unknown as MonitorProfileMapper,
      now: () => new Date('2026-12-29T00:00:00Z').getTime(),
    });

    const preview = await service.previewOrderDeduction('ord000000001', monitorActor);
    expect(preview.canDeductNormal).toBe(true);
    expect(preview.blockReason).toBeNull();
    expect(preview.thisOrderFutureScheduledCount).toBe(1);
    expect(preview.otherOrdersFutureScheduledCount).toBe(2);
    expect(preview.normalLines).toEqual([
      {
        priceTierPoints: 100,
        extraPrepFeePoints: 0,
        refundableCount: 3,
        slotPointsFifo: [98, 98, 99],
      },
    ]);
    expect(preview.requiresAdminFallbackProof).toBe(false);
  });

  it('computes blockReason variants accurately', async () => {
    const buildService = (timeslots: TimeslotRecord[], studentOverrides: Partial<StudentProfileRecord> = {}) =>
      new CreditDeductionService({
        courseOrderMapper: {
          findById: jest.fn().mockResolvedValue(makeOrder({ holderAccountId: 'accMonitor01' })),
        } as unknown as CourseOrderMapper,
        studentProfileMapper: {
          findById: jest.fn().mockResolvedValue(makeStudent(studentOverrides)),
        } as unknown as StudentProfileMapper,
        timeslotMapper: {
          listByOrderId: jest.fn().mockResolvedValue(timeslots),
          countFutureScheduledOtherOrders: jest.fn().mockResolvedValue(0),
        } as unknown as TimeslotMapper,
        sliceMapper: { listByOrderId: jest.fn().mockResolvedValue([]) } as unknown as CreditDeductionOrderSliceMapper,
        monitorProfileMapper: {
          findByAccountId: jest.fn().mockResolvedValue({ displayName: 'Mon 1' }),
        } as unknown as MonitorProfileMapper,
        now: () => new Date('2026-12-29T00:00:00Z').getTime(),
      });

    const onlyReallocated = await buildService([
      makeTimeslot({ id: 't1', status: 'UNSCHEDULED', studentProfileId: 'stu000000002' }),
    ]).previewOrderDeduction('ord000000001', monitorActor);
    expect(onlyReallocated.blockReason).toBe('ONLY_REALLOCATED_REMAINING');

    const allScheduled = await buildService([
      makeTimeslot({ id: 't1', status: 'SCHEDULED', lessonDate: '2026-12-30' }),
    ]).previewOrderDeduction('ord000000001', monitorActor);
    expect(allScheduled.blockReason).toBe('ALL_LESSONS_SCHEDULED');

    const noneLeft = await buildService([
      makeTimeslot({ id: 't1', status: 'COMPLETED' }),
    ]).previewOrderDeduction('ord000000001', monitorActor);
    expect(noneLeft.blockReason).toBe('NO_REFUNDABLE_LESSONS');
  });

  it('populates archivedFallbackHolders when original student is ARCHIVED', async () => {
    const original = makeStudent({ id: 'stu000000001', status: 'ARCHIVED', nickname: 'AliceOld' });
    const sibling = makeStudent({
      id: 'stu000000002',
      accountId: 'accParent001',
      status: 'ACTIVE',
      nickname: 'BobZ',
    });

    const service = new CreditDeductionService({
      courseOrderMapper: {
        findById: jest.fn().mockResolvedValue(makeOrder({ holderAccountId: 'accMonitor01' })),
      } as unknown as CourseOrderMapper,
      studentProfileMapper: {
        findById: jest.fn().mockImplementation(async (id: string) =>
          id === 'stu000000001' ? original : sibling
        ),
      } as unknown as StudentProfileMapper,
      timeslotMapper: {
        listByOrderId: jest.fn().mockResolvedValue([
          makeTimeslot({
            id: 't1',
            status: 'UNSCHEDULED',
            studentProfileId: 'stu000000002',
            priceTierPoints: 100,
            totalPoints: 95,
          }),
          makeTimeslot({
            id: 't2',
            status: 'UNSCHEDULED',
            studentProfileId: 'stu000000002',
            priceTierPoints: 100,
            totalPoints: 97,
          }),
        ]),
        countFutureScheduledOtherOrders: jest.fn().mockResolvedValue(3),
      } as unknown as TimeslotMapper,
      sliceMapper: { listByOrderId: jest.fn().mockResolvedValue([]) } as unknown as CreditDeductionOrderSliceMapper,
      monitorProfileMapper: {
        findByAccountId: jest.fn().mockResolvedValue({ displayName: 'Mon 1' }),
      } as unknown as MonitorProfileMapper,
      now: () => new Date('2026-12-29T00:00:00Z').getTime(),
    });

    const preview = await service.previewOrderDeduction('ord000000001', monitorActor);
    expect(preview.canDeductNormal).toBe(false);
    expect(preview.archivedFallbackEligible).toBe(true);
    expect(preview.blockReason).toBeNull();
    expect(preview.archivedFallbackHolders).toEqual([
      {
        studentProfileId: 'stu000000002',
        studentCanonicalName: 'BobZ',
        otherOrdersFutureScheduledCount: 3,
        lines: [
          {
            priceTierPoints: 100,
            extraPrepFeePoints: 0,
            refundableCount: 2,
            slotPointsFifo: [95, 97],
          },
        ],
      },
    ]);
  });

  it('rejects non-holder monitor with 403 FORBIDDEN_NOT_HOLDER', async () => {
    const service = new CreditDeductionService({
      courseOrderMapper: {
        findById: jest.fn().mockResolvedValue(makeOrder({ holderAccountId: 'accMonitor01' })),
      } as unknown as CourseOrderMapper,
    });

    await expect(
      service.previewOrderDeduction('ord000000001', otherMonitorActor)
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_NOT_HOLDER' });
  });
});

describe('CreditDeductionService.createManualDeduction (order-scoped v2.1)', () => {
  it('supports force-price FIFO partial deduction, duplicate line rejection, and lock order', async () => {
    const lockEvents: string[] = [];
    const { db } = createMockDb();
    const order = makeOrder({ id: 'ord000000001', holderAccountId: 'accMonitor01' });
    const fifoSlots = [
      makeTimeslot({ id: 'ts1', totalPoints: 98 }),
      makeTimeslot({ id: 'ts2', totalPoints: 99 }),
    ];

    const studentProfileMapper = {
      findByIdForUpdate: jest.fn().mockImplementation(async (id: string) => {
        lockEvents.push(`student:${id}`);
        return makeStudent({ id, nickname: 'AliceZ' });
      }),
    } as unknown as StudentProfileMapper;
    const courseOrderMapper = {
      findById: jest.fn().mockResolvedValue(order),
      findByIdForUpdate: jest.fn().mockImplementation(async (id: string) => {
        lockEvents.push(`order:${id}`);
        return order;
      }),
    } as unknown as CourseOrderMapper;
    const timeslotMapper = {
      lockUnscheduledForOrderFifo: jest.fn().mockImplementation(async () => {
        lockEvents.push('timeslots:fifo');
        return fifoSlots;
      }),
      cancelByIds: jest.fn().mockResolvedValue(fifoSlots),
    } as unknown as TimeslotMapper;
    const creditDeductionMapper = {
      create: jest.fn().mockImplementation(async (data) =>
        makeDeduction({ totalLessons: data.totalLessons, totalPoints: data.totalPoints, detailJson: data.detailJson })
      ),
    } as unknown as CreditDeductionMapper;
    const sliceMapper = { bulkInsert: jest.fn().mockResolvedValue([]) } as unknown as CreditDeductionOrderSliceMapper;
    const entityStateLogMapper = { append: jest.fn().mockResolvedValue({}) } as unknown as EntityStateLogMapper;
    const auditLogMapper = { append: jest.fn().mockResolvedValue({}) } as unknown as AuditLogMapper;
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue({ displayName: 'Mon 1' }),
    } as unknown as MonitorProfileMapper;

    const service = new CreditDeductionService({
      db,
      studentProfileMapper,
      courseOrderMapper,
      timeslotMapper,
      creditDeductionMapper,
      sliceMapper,
      entityStateLogMapper,
      auditLogMapper,
      monitorProfileMapper,
    });

    await expect(
      service.createManualDeduction(monitorActor, {
        orderId: 'ord000000001',
        lines: [
          { priceTierPoints: 100, extraPrepFeePoints: 0, lessonCount: 1 },
          { priceTierPoints: 100, extraPrepFeePoints: 0, lessonCount: 1 },
        ],
        financeRemark: 'Duplicate',
        confirmValue: 'AliceZ',
        confirmTotalLessons: 2,
      })
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_FAILED' });

    const deduction = await service.createManualDeduction(monitorActor, {
      orderId: 'ord000000001',
      lines: [{ priceTierPoints: 100, extraPrepFeePoints: 0, lessonCount: 2 }],
      financeRemark: 'Partial FIFO deduction',
      confirmValue: 'AliceZ',
      confirmTotalLessons: 2,
    });

    expect(deduction.totalPoints).toBe(197);
    expect(lockEvents).toEqual(['student:stu000000001', 'order:ord000000001', 'timeslots:fifo']);
  });

  it('handles ARCHIVED_REALLOCATED blind order ID check, ASC student locks, sibling attribution, and M4 notice with orderId + priceTierIcon', async () => {
    const lockEvents: string[] = [];
    const { db } = createMockDb();
    const order = makeOrder({
      id: 'ord000000099',
      studentProfileId: 'stu000000002',
      holderAccountId: 'accMonitor02',
    });
    const archivedOriginal = makeStudent({
      id: 'stu000000002',
      accountId: 'accParent001',
      status: 'ARCHIVED',
      nickname: 'AliceArchived',
    });
    const activeSibling = makeStudent({
      id: 'stu000000001',
      accountId: 'accParent001',
      status: 'ACTIVE',
      nickname: 'BobSibling',
    });
    const lockedSlots = [
      makeTimeslot({
        id: 'tsArc1',
        orderId: 'ord000000099',
        studentProfileId: 'stu000000001',
        holderAccountId: 'accMonitor02',
        priceTierPoints: 100,
        totalPoints: 100,
      }),
    ];

    const studentProfileMapper = {
      findByIdForUpdate: jest.fn().mockImplementation(async (id: string) => {
        lockEvents.push(`student:${id}`);
        return id === 'stu000000002' ? archivedOriginal : activeSibling;
      }),
    } as unknown as StudentProfileMapper;
    const courseOrderMapper = {
      findById: jest.fn().mockResolvedValue(order),
      findByIdForUpdate: jest.fn().mockImplementation(async (id: string) => {
        lockEvents.push(`order:${id}`);
        return order;
      }),
    } as unknown as CourseOrderMapper;
    const timeslotMapper = {
      lockUnscheduledForOrderFifo: jest.fn().mockImplementation(async () => {
        lockEvents.push('timeslots:fifo');
        return lockedSlots;
      }),
      cancelByIds: jest.fn().mockResolvedValue(lockedSlots),
    } as unknown as TimeslotMapper;
    const priceTierMapper = {
      listAll: jest.fn().mockResolvedValue([{ id: 'pt1', points: 100, icon: '🔵', status: 'ACTIVE' }]),
    } as unknown as PriceTierMapper;
    const creditDeductionMapper = {
      create: jest.fn().mockImplementation(async (data) =>
        makeDeduction({
          id: 'dedArc000001',
          studentProfileId: data.studentProfileId,
          totalLessons: data.totalLessons,
          totalPoints: data.totalPoints,
          detailJson: data.detailJson,
          isAdminFallback: data.isAdminFallback,
        })
      ),
    } as unknown as CreditDeductionMapper;
    const sliceMapper = { bulkInsert: jest.fn().mockResolvedValue([]) } as unknown as CreditDeductionOrderSliceMapper;
    const proofMapper = { bulkInsert: jest.fn().mockResolvedValue([]) } as unknown as CreditDeductionProofMapper;
    const entityStateLogMapper = { append: jest.fn().mockResolvedValue({}) } as unknown as EntityStateLogMapper;
    const auditLogMapper = { append: jest.fn().mockResolvedValue({}) } as unknown as AuditLogMapper;
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue({ displayName: 'Holder Two' }),
    } as unknown as MonitorProfileMapper;
    const adminAccountMapper = {
      findByAccountId: jest.fn().mockResolvedValue({ displayName: 'Admin' }),
    } as unknown as AdminAccountMapper;
    const m4NotificationPort = {
      isReady: jest.fn().mockReturnValue(true),
      enqueueInTx: jest.fn().mockResolvedValue({
        notificationIds: ['n1'],
        recipientAccountIds: ['accMonitor02'],
        emailPayloads: [],
        flushed: false,
      }),
      flushPostCommit: jest.fn().mockResolvedValue(undefined),
    } as unknown as M4NotificationPort & { enqueueInTx: jest.Mock };

    const service = new CreditDeductionService({
      db,
      studentProfileMapper,
      courseOrderMapper,
      timeslotMapper,
      priceTierMapper,
      creditDeductionMapper,
      sliceMapper,
      proofMapper,
      entityStateLogMapper,
      auditLogMapper,
      monitorProfileMapper,
      adminAccountMapper,
      m4NotificationPort,
    });

    const deduction = await service.createManualDeduction(adminActor, {
      orderId: 'ord000000099',
      mode: 'ARCHIVED_REALLOCATED',
      targetStudentProfileId: 'stu000000001',
      lines: [{ priceTierPoints: 100, extraPrepFeePoints: 0, lessonCount: 1 }],
      financeRemark: 'Archived sibling fallback refund',
      confirmValue: 'ord000000099',
      confirmTotalLessons: 1,
      proofKeys: ['private/dream/refunds/proofs/arc.webp'],
    });

    expect(lockEvents).toEqual([
      'student:stu000000001',
      'student:stu000000002',
      'order:ord000000099',
      'timeslots:fifo',
    ]);
    expect(deduction.studentProfileId).toBe('stu000000001');
    expect(deduction.detailJson[0]).toMatchObject({
      actualStudentProfileId: 'stu000000001',
      originalStudentProfileId: 'stu000000002',
      originalStudentCanonicalName: 'AliceArchived',
      isArchivedFallback: true,
    });
    const [, items] = m4NotificationPort.enqueueInTx.mock.calls[0] as [
      PoolClient,
      Array<Record<string, unknown>>,
    ];
    expect(items[0].bodyEn).toContain('ord000000099');
    expect(items[0].bodyEn).toContain('🔵');
  });

  it('locks mixed-case student IDs in ASCII code-unit order (B123 before a123)', async () => {
    const lockEvents: string[] = [];
    const { db } = createMockDb();
    const order = makeOrder({
      id: 'ordMixedCase',
      studentProfileId: 'a123',
      holderAccountId: 'accMonitor01',
    });
    const archivedOriginal = makeStudent({
      id: 'a123',
      accountId: 'accParent001',
      status: 'ARCHIVED',
      nickname: 'AliceArchived',
    });
    const activeSibling = makeStudent({
      id: 'B123',
      accountId: 'accParent001',
      status: 'ACTIVE',
      nickname: 'BobSibling',
    });
    const lockedSlot = makeTimeslot({
      id: 'tsMix1',
      orderId: 'ordMixedCase',
      studentProfileId: 'B123',
      holderAccountId: 'accMonitor01',
      totalPoints: 100,
    });

    const service = new CreditDeductionService({
      db,
      studentProfileMapper: {
        findByIdForUpdate: jest.fn().mockImplementation(async (id: string) => {
          lockEvents.push(`student:${id}`);
          return id === 'a123' ? archivedOriginal : activeSibling;
        }),
      } as unknown as StudentProfileMapper,
      courseOrderMapper: {
        findById: jest.fn().mockResolvedValue(order),
        findByIdForUpdate: jest.fn().mockImplementation(async (id: string) => {
          lockEvents.push(`order:${id}`);
          return order;
        }),
      } as unknown as CourseOrderMapper,
      timeslotMapper: {
        lockUnscheduledForOrderFifo: jest.fn().mockImplementation(async () => {
          lockEvents.push('timeslots:fifo');
          return [lockedSlot];
        }),
        cancelByIds: jest.fn().mockResolvedValue([lockedSlot]),
      } as unknown as TimeslotMapper,
      creditDeductionMapper: {
        create: jest.fn().mockResolvedValue(makeDeduction({ studentProfileId: 'B123', totalLessons: 1, totalPoints: 100 })),
      } as unknown as CreditDeductionMapper,
      sliceMapper: { bulkInsert: jest.fn().mockResolvedValue([]) } as unknown as CreditDeductionOrderSliceMapper,
      entityStateLogMapper: { append: jest.fn().mockResolvedValue({}) } as unknown as EntityStateLogMapper,
      auditLogMapper: { append: jest.fn().mockResolvedValue({}) } as unknown as AuditLogMapper,
      monitorProfileMapper: {
        findByAccountId: jest.fn().mockResolvedValue({ displayName: 'Mon 1' }),
      } as unknown as MonitorProfileMapper,
    });

    await service.createManualDeduction(monitorActor, {
      orderId: 'ordMixedCase',
      mode: 'ARCHIVED_REALLOCATED',
      targetStudentProfileId: 'B123',
      lines: [{ priceTierPoints: 100, extraPrepFeePoints: 0, lessonCount: 1 }],
      financeRemark: 'ASCII lock order check',
      confirmValue: 'ordMixedCase',
      confirmTotalLessons: 1,
    });

    expect(lockEvents).toEqual([
      'student:B123',
      'student:a123',
      'order:ordMixedCase',
      'timeslots:fifo',
    ]);
  });

  it('throws 409 INSUFFICIENT_UNSCHEDULED_LESSONS on concurrency shortage', async () => {
    const { db } = createMockDb();
    const order = makeOrder({ holderAccountId: 'accMonitor01' });

    const service = new CreditDeductionService({
      db,
      studentProfileMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue(makeStudent({ nickname: 'AliceZ' })),
      } as unknown as StudentProfileMapper,
      courseOrderMapper: {
        findById: jest.fn().mockResolvedValue(order),
        findByIdForUpdate: jest.fn().mockResolvedValue(order),
      } as unknown as CourseOrderMapper,
      timeslotMapper: {
        lockUnscheduledForOrderFifo: jest.fn().mockResolvedValue([makeTimeslot()]),
      } as unknown as TimeslotMapper,
      monitorProfileMapper: {
        findByAccountId: jest.fn().mockResolvedValue({ displayName: 'Mon 1' }),
      } as unknown as MonitorProfileMapper,
    });

    await expect(
      service.createManualDeduction(monitorActor, {
        orderId: 'ord000000001',
        lines: [{ priceTierPoints: 100, extraPrepFeePoints: 0, lessonCount: 2 }],
        financeRemark: 'Race',
        confirmValue: 'AliceZ',
        confirmTotalLessons: 2,
      })
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'INSUFFICIENT_UNSCHEDULED_LESSONS' });
  });
});

describe('CourseOrderService reverse reallocation & sourceOrderId', () => {
  it('lists reverse reallocation candidates scoped by holder for monitor', async () => {
    const timeslotMapper = {
      listReverseReallocationCandidates: jest.fn().mockResolvedValue([
        { orderId: 'ord000000001', priceTierPoints: 100, extraPrepFeePoints: 0, refundableCount: 2 },
      ]),
    } as unknown as TimeslotMapper;

    const service = new CourseOrderService({ timeslotMapper });
    const resMonitor = await service.listReverseReallocationCandidates(
      'stu000000002',
      'stu000000001',
      monitorActor
    );
    expect(resMonitor).toHaveLength(1);
    expect(timeslotMapper.listReverseReallocationCandidates).toHaveBeenCalledWith(
      'stu000000002',
      'stu000000001',
      'accMonitor01'
    );

    await service.listReverseReallocationCandidates('stu000000002', 'stu000000001', adminActor);
    expect(timeslotMapper.listReverseReallocationCandidates).toHaveBeenCalledWith(
      'stu000000002',
      'stu000000001',
      undefined
    );
  });

  it('locks sourceOrderId after student profiles ASC and rejects mismatch', async () => {
    const lockEvents: string[] = [];
    const { db, client } = createMockDb();
    const stu1 = makeStudent({ id: 'stu000000001', nickname: 'Alice' });
    const stu2 = makeStudent({ id: 'stu000000002', nickname: 'Bob' });
    const validOrder = makeOrder({ id: 'ordTarget001', studentProfileId: 'stu000000001' });

    const studentProfileMapper = {
      findByIdForUpdate: jest.fn().mockImplementation(async (id: string) => {
        lockEvents.push(`student:${id}`);
        return id === 'stu000000001' ? stu1 : stu2;
      }),
    } as unknown as StudentProfileMapper;
    const courseOrderMapper = {
      findByIdForUpdate: jest.fn().mockImplementation(async (id: string) => {
        lockEvents.push(`order:${id}`);
        return id === 'ordTarget001'
          ? validOrder
          : makeOrder({ id, studentProfileId: 'stu000000999' });
      }),
    } as unknown as CourseOrderMapper;
    const timeslotMapper = {
      lockUnscheduledForReallocation: jest.fn().mockResolvedValue([
        makeTimeslot({ id: 't1', orderId: 'ordTarget001', studentProfileId: 'stu000000002' }),
      ]),
      transferStudentByIds: jest.fn().mockResolvedValue([]),
    } as unknown as TimeslotMapper;
    const reallocationLogMapper = {
      create: jest.fn().mockResolvedValue({ id: 'ral000000001' }),
    } as unknown as CourseOrderReallocationLogMapper;
    const auditLogMapper = { append: jest.fn().mockResolvedValue({}) } as unknown as AuditLogMapper;

    const service = new CourseOrderService({
      db,
      studentProfileMapper,
      courseOrderMapper,
      timeslotMapper,
      reallocationLogMapper,
      auditLogMapper,
    });

    await expect(
      service.reallocateCredits(monitorActor, {
        fromStudentProfileId: 'stu000000002',
        toStudentProfileId: 'stu000000001',
        sourceOrderId: 'ordWrong0001',
        groups: [{ priceTierPoints: 100, extraPrepFeePoints: 0, lessonCount: 1 }],
        remark: 'Bad reverse',
      })
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'REALLOCATION_SOURCE_ORDER_MISMATCH' });

    lockEvents.length = 0;
    await service.reallocateCredits(monitorActor, {
      fromStudentProfileId: 'stu000000002',
      toStudentProfileId: 'stu000000001',
      sourceOrderId: 'ordTarget001',
      groups: [{ priceTierPoints: 100, extraPrepFeePoints: 0, lessonCount: 1 }],
      remark: 'Valid reverse',
    });

    expect(lockEvents).toEqual([
      'student:stu000000001',
      'student:stu000000002',
      'order:ordTarget001',
    ]);
    expect(timeslotMapper.lockUnscheduledForReallocation).toHaveBeenCalledWith(
      'stu000000002',
      100,
      0,
      1,
      client,
      'accMonitor01',
      'ordTarget001'
    );
    expect(auditLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        afterState: expect.objectContaining({ sourceOrderId: 'ordTarget001' }),
      }),
      client
    );
  });
});

describe('CreditDeductionService platform direct holder', () => {
  it('sets requiresAdminFallbackProof to false and falls back to admin displayName when holder monitor is platform direct', async () => {
    const order = makeOrder({ holderAccountId: 'accAdminPlat', totalLessons: 1, receivedPoints: 100 });
    const service = new CreditDeductionService({
      courseOrderMapper: { findById: jest.fn().mockResolvedValue(order) } as unknown as CourseOrderMapper,
      studentProfileMapper: { findById: jest.fn().mockResolvedValue(makeStudent()) } as unknown as StudentProfileMapper,
      timeslotMapper: {
        listByOrderId: jest.fn().mockResolvedValue([makeTimeslot({ id: 't1', status: 'UNSCHEDULED' })]),
        countFutureScheduledOtherOrders: jest.fn().mockResolvedValue(0),
      } as unknown as TimeslotMapper,
      sliceMapper: { listByOrderId: jest.fn().mockResolvedValue([]) } as unknown as CreditDeductionOrderSliceMapper,
      monitorProfileMapper: {
        findByAccountId: jest.fn().mockResolvedValue({
          id: 'monPlat00001',
          accountId: 'accAdminPlat',
          displayName: 'Platform Direct',
          status: 'ACTIVE',
          isPlatformDirect: true,
        }),
      } as unknown as MonitorProfileMapper,
      adminAccountMapper: {
        findByAccountId: jest.fn().mockResolvedValue({
          id: 'admPlat00001',
          accountId: 'accAdminPlat',
          displayName: 'Platform Owner',
          status: 'ACTIVE',
          isPermanentPrimary: true,
        }),
      } as unknown as AdminAccountMapper,
      now: () => new Date('2026-12-29T00:00:00Z').getTime(),
    });

    const preview = await service.previewOrderDeduction('ord000000001', adminActor);
    expect(preview.requiresAdminFallbackProof).toBe(false);
    expect(preview.holderDisplayName).toBe('Platform Owner');
  });
});
