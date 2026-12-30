/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import {
  QuickTrialBookingWorkflow,
  type QuickTrialTelemetryEvent,
  type SchedulingActorContext,
  type TeacherScheduleContext,
} from '../../src/modules/scheduling/index.js';
import type {
  CourseOrderRecord,
  OrderDeductionPort,
  TimeslotRecord,
} from '../../src/modules/orders/orders.types.js';
import type { ScheduleBatchTaskRecord } from '../../src/db/ScheduleBatchTaskMapper.js';
import type { StudentProfileRecord } from '../../src/types/studentProfile.types.js';

function createMockDb(onRollback?: () => void): DatabaseService {
  const client = { query: jest.fn() } as unknown as PoolClient;
  return {
    executeTx: jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => {
      try {
        return await fn(client);
      } catch (err) {
        onRollback?.();
        throw err;
      }
    }),
    query: jest.fn(),
  } as unknown as DatabaseService;
}

const FIXED_NOW_MS = new Date('2026-05-01T00:00:00.000Z').getTime(); // 2026-05-01 08:00 UTC+8
const LESSON_DATE = '2026-05-02';
const SLOT_START = '10:00';

const TEACHER_CTX: TeacherScheduleContext = {
  teacherId: 'tch_00000001',
  monitorProfileId: 'mon_owner001',
  status: 'ACTIVE',
  currentPriceTierId: 'tier_18',
  currentPricePoints: 18,
  pendingPriceSchedule: null,
  resignationDate: null,
  weeklyTemplate: { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] },
};

const MONITOR_ACTOR: SchedulingActorContext = {
  accountId: 'acc_mon00001',
  accountName: 'Monitor One',
  role: 'MONITOR',
  monitorProfileId: 'mon_owner001',
};

const CROSS_MONITOR_ACTOR: SchedulingActorContext = {
  accountId: 'acc_mon00002',
  accountName: 'Monitor Two',
  role: 'MONITOR',
  monitorProfileId: 'mon_other002',
};

const ADMIN_ACTOR: SchedulingActorContext = {
  accountId: 'acc_adm00001',
  accountName: 'Admin Root',
  role: 'ADMIN',
  isPermanentMasterAdmin: true,
};

function makeStudent(overrides: Partial<StudentProfileRecord> = {}): StudentProfileRecord {
  return {
    id: 'stu_00000001',
    accountId: 'acc_par00001',
    status: 'ACTIVE',
    realName: 'Mark',
    englishName: 'Mark',
    surnameInitial: 'L',
    nicknameSuffix: '',
    age: 8,
    nickname: 'MarkL8',
    gender: 'male',
    birthDate: null,
    avatarKey: null,
    preferredCourseTypeIds: [],
    preferredScheduleSlots: [],
    trialOwnerMonitorId: null,
    contactInfo: '13800138000',
    trialContact: '13800138000',
    classinQrKey: null,
    createdAt: new Date(FIXED_NOW_MS),
    updatedAt: new Date(FIXED_NOW_MS),
    archivedAt: null,
    ...overrides,
  } as StudentProfileRecord;
}

function makeCourseOrder(overrides: Partial<CourseOrderRecord> = {}): CourseOrderRecord {
  return {
    id: 'ord_hold0001',
    source: 'PRE_SCHEDULED',
    preScheduleKind: 'TEMP',
    orderKind: 'ONE_ON_ONE',
    status: 'PENDING_CONFIRM',
    studentProfileId: 'stu_trial001',
    parentAccountId: null,
    holderAccountId: 'acc_mon00001',
    classId: null,
    totalLessons: 1,
    expectedPoints: 18,
    receivedPoints: 18,
    hasProof: false,
    overdueCancelAt: new Date('2026-05-01T23:00:00.000Z'),
    createdAt: new Date(FIXED_NOW_MS),
    updatedAt: new Date(FIXED_NOW_MS),
    ...overrides,
  } as CourseOrderRecord;
}

function makeTimeslot(id: string): TimeslotRecord {
  return {
    id,
    orderId: 'ord_old00001',
    status: 'UNSCHEDULED',
    lessonDate: null,
    slotStartAt: null,
    slotEndAt: null,
    lessonStartAt: null,
    lessonEndAt: null,
    priceTierPoints: 18,
  } as unknown as TimeslotRecord;
}

function createHarness(options: {
  trialOrderMaxLessons?: number;
  teacherCtx?: TeacherScheduleContext;
  existingBatch?: ScheduleBatchTaskRecord | null;
  existingHoldOrder?: CourseOrderRecord | null;
  student?: StudentProfileRecord | null;
  unscheduledCredits?: TimeslotRecord[];
  conflictError?: Error | null;
  primaryAdminAccountId?: string;
} = {}) {
  let rolledBack = false;
  const db = createMockDb(() => {
    rolledBack = true;
  });
  const telemetry: QuickTrialTelemetryEvent[] = [];
  const insertedBatches: Array<Record<string, unknown>> = [];
  let createdTrialCalls: Array<{ ownerMonitorProfileId: string; rawInput: unknown }> = [];

  const trialStudentService = {
    createTrialProfileWithClient: jest.fn(
      async (
        _client: PoolClient,
        ownerMonitorProfileId: string,
        _actorAccountId: string,
        rawInput: unknown
      ) => {
        createdTrialCalls.push({ ownerMonitorProfileId, rawInput });
        return makeStudent({
          id: 'stu_trial001',
          accountId: null,
          status: 'UNBOUND',
          nickname: 'MarkL0',
          age: 0,
          trialOwnerMonitorId: ownerMonitorProfileId,
        });
      }
    ),
  };

  const scheduleBatchTaskMapper = {
    findByIdempotencyKey: jest.fn(async () => options.existingBatch ?? null),
    insert: jest.fn(async (input: Record<string, unknown>) => {
      insertedBatches.push(input);
      return input;
    }),
  };

  const studentProfileMapper = {
    findByIdForUpdate: jest.fn(async () => options.student ?? null),
  };

  const slotOverrideMapper = {
    lockByTeacherSlots: jest.fn(async () => []),
  };

  const timeslotMapper = {
    lockUnscheduled1v1ForScheduling: jest.fn(
      async (_studentId: string, _tierPoints: number, limit: number) =>
        (options.unscheduledCredits ?? []).slice(0, limit)
    ),
    markScheduled: jest.fn(async () => undefined),
  };

  const occupancyMapper = {
    insertOccupanciesStrict: jest.fn(async () => undefined),
  };

  const entityStateLogMapper = {
    append: jest.fn(async () => undefined),
  };

  const adminAccountMapper = {
    findPermanentPrimaryActive: jest.fn(async () => ({
      accountId: options.primaryAdminAccountId ?? 'acc_adm00001',
    })),
  };

  const orderDeductionPort: Partial<OrderDeductionPort> = {
    findPreScheduledByIdempotencyKey: jest.fn(async () => options.existingHoldOrder ?? null),
    findActivePreScheduledByStudentTeacher: jest.fn(async () => []),
    createPaidTempOrderAndMintTimeslots: jest.fn(async (_client, req) => ({
      orderId: 'ord_paid0001',
      priceTierPoints: 18,
      timeslotIds: Array.from({ length: req.slotCount }, (_, i) => `ts_new00000${i + 1}`),
    })),
    createPreScheduledOrderWithClient: jest.fn(async (_client, req) =>
      makeCourseOrder({
        id: 'ord_hold0001',
        studentProfileId: req.studentProfileId,
        totalLessons: req.lessonCount,
      })
    ),
  };

  const scheduleHoldPort = {
    isReady: jest.fn(() => true),
    reserveExplicitHolds: jest.fn(async () => undefined),
    releaseHolds: jest.fn(async () => 0),
    releaseExpiredHolds: jest.fn(async () => 0),
  };

  const conflictChecker = {
    assertNoOverlap: jest.fn(async () => {
      if (options.conflictError) {
        throw options.conflictError;
      }
    }),
  };

  const notificationPort = {
    notifyBatchScheduled: jest.fn(async () => undefined),
  };

  const autoRenewalNotificationPort = {
    dispatchAfterCommit: jest.fn(async () => undefined),
  };

  const systemConfigService = {
    getTrialOrderMaxLessons: jest.fn(async () => options.trialOrderMaxLessons ?? 4),
  };

  const workflow = new QuickTrialBookingWorkflow({
    db,
    trialStudentService,
    scheduleBatchTaskMapper: scheduleBatchTaskMapper as never,
    studentProfileMapper: studentProfileMapper as never,
    slotOverrideMapper: slotOverrideMapper as never,
    timeslotMapper: timeslotMapper as never,
    occupancyMapper: occupancyMapper as never,
    entityStateLogMapper: entityStateLogMapper as never,
    adminAccountMapper: adminAccountMapper as never,
    teacherScheduleQueryPort: {
      getScheduleContext: jest.fn(async () => options.teacherCtx ?? TEACHER_CTX),
    },
    orderDeductionPort: orderDeductionPort as OrderDeductionPort,
    scheduleHoldPort: scheduleHoldPort as never,
    systemConfigService,
    studentScheduleConflictChecker: conflictChecker as never,
    notificationPort: notificationPort as never,
    autoRenewalNotificationPort,
    onTelemetryEvent: (e) => telemetry.push(e),
    now: () => FIXED_NOW_MS,
  });

  return {
    workflow,
    db,
    telemetry,
    insertedBatches,
    createdTrialCalls,
    trialStudentService,
    orderDeductionPort,
    scheduleHoldPort,
    notificationPort,
    autoRenewalNotificationPort,
    timeslotMapper,
    wasRolledBack: () => rolledBack,
  };
}

describe('QuickTrialBookingWorkflow', () => {
  it('commits NEW_TRIAL + PAID atomically and notifies teacher', async () => {
    const h = createHarness();
    const res = await h.workflow.execute(
      {
        entrySource: 'TEACHER_CALENDAR',
        studentMode: 'NEW_TRIAL',
        trialProfile: {
          englishName: 'Mark',
          surnameInitial: 'L',
          age: 0,
          contactInfo: '13800138000',
        },
        teacherId: 'tch_00000001',
        lessonDate: LESSON_DATE,
        slotStartAt: SLOT_START,
        count: 1,
        paymentMode: 'PAID',
        paymentConfirmed: true,
        useExistingSameTierCredits: true,
        confirmDuplicatePreSchedule: false,
        idempotencyKey: 'idem_qt_0001',
      },
      MONITOR_ACTOR
    );

    expect(res.createdTrialProfile).toBe(true);
    expect(res.paymentMode).toBe('PAID');
    expect(res.orderId).toBe('ord_paid0001');
    expect(res.slotIds).toEqual(['ts_new000001']);
    expect(res.batchId).toHaveLength(12);
    expect(res.consumedExistingCount).toBe(0);
    expect(res.newlyOrderedCount).toBe(1);
    expect(res.idempotent).toBe(false);
    expect(h.trialStudentService.createTrialProfileWithClient).toHaveBeenCalledTimes(1);
    expect(h.notificationPort.notifyBatchScheduled).toHaveBeenCalledTimes(1);
    expect(h.insertedBatches).toHaveLength(1);
    expect(h.telemetry.some((e) => e.event === 'quick_trial_book.submitted')).toBe(true);
  });

  it('commits NEW_TRIAL + HOLD with scheduledCount=0 and replays idempotently without duplicate profile error', async () => {
    const h1 = createHarness();
    const first = await h1.workflow.execute(
      {
        entrySource: 'STEP2_TEMP',
        studentMode: 'NEW_TRIAL',
        trialProfile: {
          englishName: 'Mark',
          surnameInitial: 'L',
          age: 0,
          contactInfo: '13800138000',
        },
        teacherId: 'tch_00000001',
        lessonDate: LESSON_DATE,
        slotStartAt: SLOT_START,
        count: 1,
        paymentMode: 'HOLD',
        useExistingSameTierCredits: true,
        confirmDuplicatePreSchedule: false,
        idempotencyKey: 'idem_qt_hold_01',
      },
      MONITOR_ACTOR
    );

    expect(first.createdTrialProfile).toBe(true);
    expect(first.orderId).toBe('ord_hold0001');
    expect(h1.notificationPort.notifyBatchScheduled).not.toHaveBeenCalled();
    expect(h1.insertedBatches).toHaveLength(1);
    expect(h1.insertedBatches[0].scheduledCount).toBe(0);
    expect(h1.insertedBatches[0].preScheduledOrderId).toBe('ord_hold0001');

    // Replay with the persisted batch record + quickTrialMeta
    const existingBatch: ScheduleBatchTaskRecord = {
      id: first.batchId,
      idempotencyKey: 'idem_qt_hold_01',
      batchMode: 'TEMP_1V1',
      operatorId: MONITOR_ACTOR.accountId,
      operatorRole: 'MONITOR',
      teacherId: 'tch_00000001',
      studentProfileId: first.studentProfileId,
      classId: null,
      priceTierPoints: 18,
      scheduledCount: 0,
      remainingUnscheduledCount: 0,
      replacedRenewalOrderId: null,
      preScheduledOrderId: 'ord_hold0001',
      slotSnapshotsJson: [],
      quickTrialMeta: h1.insertedBatches[0].quickTrialMeta as ScheduleBatchTaskRecord['quickTrialMeta'],
      createdAt: new Date(FIXED_NOW_MS),
    };

    const h2 = createHarness({ existingBatch, existingHoldOrder: makeCourseOrder() });
    const replay = await h2.workflow.execute(
      {
        entrySource: 'STEP2_TEMP',
        studentMode: 'NEW_TRIAL',
        trialProfile: {
          englishName: 'Mark',
          surnameInitial: 'L',
          age: 0,
          contactInfo: '13800138000',
        },
        teacherId: 'tch_00000001',
        lessonDate: LESSON_DATE,
        slotStartAt: SLOT_START,
        count: 1,
        paymentMode: 'HOLD',
        useExistingSameTierCredits: true,
        confirmDuplicatePreSchedule: false,
        idempotencyKey: 'idem_qt_hold_01',
      },
      MONITOR_ACTOR
    );

    expect(replay.idempotent).toBe(true);
    expect(replay.createdTrialProfile).toBe(true);
    expect(replay.studentNickname).toBe('MarkL0');
    expect(replay.orderId).toBe('ord_hold0001');
    expect(h2.trialStudentService.createTrialProfileWithClient).not.toHaveBeenCalled();
  });

  it('rolls back entire transaction when slot conflict occurs', async () => {
    const h = createHarness({
      conflictError: new Error('SLOT_CONFLICT_DETECTED'),
    });

    await expect(
      h.workflow.execute(
        {
          entrySource: 'TEACHER_CALENDAR',
          studentMode: 'NEW_TRIAL',
          trialProfile: {
            englishName: 'Mark',
            surnameInitial: 'L',
            age: 0,
            contactInfo: '13800138000',
          },
          teacherId: 'tch_00000001',
          lessonDate: LESSON_DATE,
          slotStartAt: SLOT_START,
          count: 1,
          paymentMode: 'PAID',
          paymentConfirmed: true,
          useExistingSameTierCredits: true,
          confirmDuplicatePreSchedule: false,
          idempotencyKey: 'idem_qt_conflict',
        },
        MONITOR_ACTOR
      )
    ).rejects.toThrow('SLOT_CONFLICT_DETECTED');

    expect(h.wasRolledBack()).toBe(true);
    expect(h.insertedBatches).toHaveLength(0);
    expect(h.notificationPort.notifyBatchScheduled).not.toHaveBeenCalled();
    expect(h.telemetry.some((e) => e.event === 'quick_trial_book.rolled_back')).toBe(true);
  });

  it('rejects cross-group TODAY_DISPATCH with 403 FORBIDDEN_CROSS_GROUP_DISPATCH', async () => {
    const h = createHarness();
    await expect(
      h.workflow.execute(
        {
          entrySource: 'TODAY_DISPATCH',
          studentMode: 'EXISTING',
          studentProfileId: 'stu_00000001',
          teacherId: 'tch_00000001',
          lessonDate: LESSON_DATE,
          slotStartAt: SLOT_START,
          count: 1,
          paymentMode: 'PAID',
          paymentConfirmed: true,
          useExistingSameTierCredits: true,
          confirmDuplicatePreSchedule: false,
          idempotencyKey: 'idem_qt_xgrp',
        },
        CROSS_MONITOR_ACTOR
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_CROSS_GROUP_DISPATCH' });
  });

  it('rejects PAID without paymentConfirmed when new order is required', async () => {
    const h = createHarness({ student: makeStudent() });
    await expect(
      h.workflow.execute(
        {
          entrySource: 'TEACHER_CALENDAR',
          studentMode: 'EXISTING',
          studentProfileId: 'stu_00000001',
          teacherId: 'tch_00000001',
          lessonDate: LESSON_DATE,
          slotStartAt: SLOT_START,
          count: 1,
          paymentMode: 'PAID',
          paymentConfirmed: false,
          useExistingSameTierCredits: true,
          confirmDuplicatePreSchedule: false,
          idempotencyKey: 'idem_qt_noconfirm',
        },
        MONITOR_ACTOR
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'PAYMENT_CONFIRMATION_REQUIRED' });
  });

  it('rejects price override / extra prep fee for NEW_TRIAL or PAID', async () => {
    const h = createHarness();
    await expect(
      h.workflow.execute(
        {
          entrySource: 'TEACHER_CALENDAR',
          studentMode: 'NEW_TRIAL',
          trialProfile: {
            englishName: 'Mark',
            surnameInitial: 'L',
            age: 0,
            contactInfo: '13800138000',
          },
          teacherId: 'tch_00000001',
          lessonDate: LESSON_DATE,
          slotStartAt: SLOT_START,
          count: 1,
          paymentMode: 'HOLD',
          hasExtraPrepFee: true,
          useExistingSameTierCredits: true,
          confirmDuplicatePreSchedule: false,
          idempotencyKey: 'idem_qt_override1',
        },
        MONITOR_ACTOR
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'QUICK_TRIAL_PRICE_OVERRIDE_FORBIDDEN' });

    await expect(
      h.workflow.execute(
        {
          entrySource: 'TEACHER_CALENDAR',
          studentMode: 'EXISTING',
          studentProfileId: 'stu_00000001',
          teacherId: 'tch_00000001',
          lessonDate: LESSON_DATE,
          slotStartAt: SLOT_START,
          count: 1,
          paymentMode: 'PAID',
          paymentConfirmed: true,
          receivedPoints: 10,
          useExistingSameTierCredits: true,
          confirmDuplicatePreSchedule: false,
          idempotencyKey: 'idem_qt_override2',
        },
        MONITOR_ACTOR
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'QUICK_TRIAL_PRICE_OVERRIDE_FORBIDDEN' });
  });

  it('dynamically enforces m0b trialOrderMaxLessons cap', async () => {
    const h = createHarness({ trialOrderMaxLessons: 2 });
    await expect(
      h.workflow.execute(
        {
          entrySource: 'TEACHER_CALENDAR',
          studentMode: 'NEW_TRIAL',
          trialProfile: {
            englishName: 'Mark',
            surnameInitial: 'L',
            age: 0,
            contactInfo: '13800138000',
          },
          teacherId: 'tch_00000001',
          lessonDate: LESSON_DATE,
          slotStartAt: SLOT_START,
          count: 3,
          paymentMode: 'PAID',
          paymentConfirmed: true,
          useExistingSameTierCredits: true,
          confirmDuplicatePreSchedule: false,
          idempotencyKey: 'idem_qt_cap',
        },
        MONITOR_ACTOR
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'TRIAL_LESSON_LIMIT_EXCEEDED' });
  });

  it('fails closed with 503 GUARD_NOT_READY when systemConfigService is missing for UNBOUND trial order', async () => {
    const workflow = new QuickTrialBookingWorkflow({
      db: createMockDb(),
      trialStudentService: {
        createTrialProfileWithClient: jest.fn(async () =>
          makeStudent({
            id: 'stu_trial001',
            accountId: null,
            status: 'UNBOUND',
            nickname: 'MarkL0',
            age: 0,
            trialOwnerMonitorId: 'mon_owner001',
          })
        ),
      },
      scheduleBatchTaskMapper: {
        findByIdempotencyKey: jest.fn(async () => null),
        insert: jest.fn(),
      } as never,
      slotOverrideMapper: {
        lockByTeacherSlots: jest.fn(async () => []),
      } as never,
      adminAccountMapper: {
        findPermanentPrimaryActive: jest.fn(async () => ({ accountId: 'acc_adm00001' })),
      } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn(async () => TEACHER_CTX),
      },
      orderDeductionPort: {
        findPreScheduledByIdempotencyKey: jest.fn(async () => null),
      } as unknown as OrderDeductionPort,
      now: () => FIXED_NOW_MS,
    });

    await expect(
      workflow.execute(
        {
          entrySource: 'TEACHER_CALENDAR',
          studentMode: 'NEW_TRIAL',
          trialProfile: {
            englishName: 'Mark',
            surnameInitial: 'L',
            age: 0,
            contactInfo: '13800138000',
          },
          teacherId: 'tch_00000001',
          lessonDate: LESSON_DATE,
          slotStartAt: SLOT_START,
          count: 1,
          paymentMode: 'PAID',
          paymentConfirmed: true,
          useExistingSameTierCredits: true,
          confirmDuplicatePreSchedule: false,
          idempotencyKey: 'idem_qt_noconfig',
        },
        MONITOR_ACTOR
      )
    ).rejects.toMatchObject({ statusCode: 503, errorCode: 'GUARD_NOT_READY' });
  });

  it('hybrid-splits EXISTING + PAID when 0 < K < count', async () => {
    const h = createHarness({
      student: makeStudent(),
      unscheduledCredits: [makeTimeslot('ts_old00001')],
    });
    const res = await h.workflow.execute(
      {
        entrySource: 'TEACHER_CALENDAR',
        studentMode: 'EXISTING',
        studentProfileId: 'stu_00000001',
        teacherId: 'tch_00000001',
        lessonDate: LESSON_DATE,
        slotStartAt: SLOT_START,
        count: 3,
        paymentMode: 'PAID',
        paymentConfirmed: true,
        useExistingSameTierCredits: true,
        confirmDuplicatePreSchedule: false,
        idempotencyKey: 'idem_qt_hybrid',
      },
      MONITOR_ACTOR
    );

    expect(res.consumedExistingCount).toBe(1);
    expect(res.newlyOrderedCount).toBe(2);
    expect(res.slotIds).toEqual(['ts_old00001', 'ts_new000001', 'ts_new000002']);
    expect(h.orderDeductionPort.createPaidTempOrderAndMintTimeslots).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ slotCount: 2 })
    );
  });

  it('resolves ADMIN NEW_TRIAL owner monitor in order: explicit -> teacher monitor -> primary admin', async () => {
    const h1 = createHarness();
    await h1.workflow.execute(
      {
        entrySource: 'TEACHER_CALENDAR',
        studentMode: 'NEW_TRIAL',
        trialProfile: {
          englishName: 'Mark',
          surnameInitial: 'L',
          age: 0,
          contactInfo: '13800138000',
          trialOwnerMonitorId: 'mon_explicit',
        },
        teacherId: 'tch_00000001',
        lessonDate: LESSON_DATE,
        slotStartAt: SLOT_START,
        count: 1,
        paymentMode: 'PAID',
        paymentConfirmed: true,
        useExistingSameTierCredits: true,
        confirmDuplicatePreSchedule: false,
        idempotencyKey: 'idem_qt_adm_1',
      },
      ADMIN_ACTOR
    );
    expect(h1.createdTrialCalls[0].ownerMonitorProfileId).toBe('mon_explicit');

    const h2 = createHarness();
    await h2.workflow.execute(
      {
        entrySource: 'TEACHER_CALENDAR',
        studentMode: 'NEW_TRIAL',
        trialProfile: {
          englishName: 'Mark',
          surnameInitial: 'L',
          age: 0,
          contactInfo: '13800138000',
        },
        teacherId: 'tch_00000001',
        lessonDate: LESSON_DATE,
        slotStartAt: SLOT_START,
        count: 1,
        paymentMode: 'PAID',
        paymentConfirmed: true,
        useExistingSameTierCredits: true,
        confirmDuplicatePreSchedule: false,
        idempotencyKey: 'idem_qt_adm_2',
      },
      ADMIN_ACTOR
    );
    expect(h2.createdTrialCalls[0].ownerMonitorProfileId).toBe('mon_owner001');

    const h3 = createHarness({
      teacherCtx: { ...TEACHER_CTX, monitorProfileId: null },
      primaryAdminAccountId: 'acc_adm_prim',
    });
    await h3.workflow.execute(
      {
        entrySource: 'TEACHER_CALENDAR',
        studentMode: 'NEW_TRIAL',
        trialProfile: {
          englishName: 'Mark',
          surnameInitial: 'L',
          age: 0,
          contactInfo: '13800138000',
        },
        teacherId: 'tch_00000001',
        lessonDate: LESSON_DATE,
        slotStartAt: SLOT_START,
        count: 1,
        paymentMode: 'PAID',
        paymentConfirmed: true,
        useExistingSameTierCredits: true,
        confirmDuplicatePreSchedule: false,
        idempotencyKey: 'idem_qt_adm_3',
      },
      ADMIN_ACTOR
    );
    expect(h3.createdTrialCalls[0].ownerMonitorProfileId).toBe('acc_adm_prim');
  });
});
