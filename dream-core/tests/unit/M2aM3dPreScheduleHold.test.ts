/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import type {
  CourseOrderRecord,
  OrderActorContext,
  TimeslotRecord,
} from '../../src/modules/orders/orders.types.js';
import type {
  ScheduleBatchTaskRecord,
} from '../../src/db/ScheduleBatchTaskMapper.js';
import {
  ScheduleHoldService,
} from '../../src/modules/scheduling/ScheduleHoldService.js';
import {
  SchedulingEngineService,
} from '../../src/modules/scheduling/SchedulingEngineService.js';
import {
  CourseOrderService,
} from '../../src/modules/orders/CourseOrderService.js';
import {
  canInstantUndoBatch,
} from '../../src/modules/scheduling/batchUndoHelper.js';
import type {
  SchedulingActorContext,
  TeacherScheduleContext,
} from '../../src/modules/scheduling/scheduling.types.js';

const NOW_UTC = new Date('2026-12-25T04:00:00.000Z'); // 2026-12-25 12:00 UTC+8
const NOW_MS = NOW_UTC.getTime();

const mockClient = {} as PoolClient;
const mockDb = {
  executeTx: jest.fn(async <T>(fn: (client: PoolClient) => Promise<T>) => fn(mockClient)),
} as unknown as import('@topeetop/shared-core').DatabaseService;

function makeOrder(overrides: Partial<CourseOrderRecord> = {}): CourseOrderRecord {
  return {
    id: 'ord_pre_001',
    orderKind: 'ONE_ON_ONE',
    source: 'PRE_SCHEDULED',
    status: 'PENDING_CONFIRM',
    studentProfileId: 'stu_001',
    parentAccountId: 'par_001',
    classId: null,
    holderAccountId: 'mon_acc_01',
    intendedTeacherProfileId: 'tch_001',
    hasExtraPrepFee: false,
    totalLessons: 2,
    expectedPoints: 40,
    receivedPoints: 40,
    forceSubmitReason: null,
    cancelReason: null,
    negotiationStatus: null,
    negotiationTags: null,
    negotiationNote: null,
    hasProof: false,
    renewalCycleStart: null,
    renewalTargetKey: null,
    overdueCancelAt: new Date(NOW_MS + 48 * 3_600_000),
    preScheduleKind: 'FIXED',
    idempotencyKey: 'idem_001',
    holdSkipReason: null,
    holdSkippedWeeks: null,
    linkedDissolvedClassId: null,
    businessRemark: null,
    editVersion: 0,
    createdBy: 'mon_acc_01',
    createdAt: NOW_UTC,
    updatedAt: NOW_UTC,
    ...overrides,
  };
}

function makeTimeslot(overrides: Partial<TimeslotRecord> = {}): TimeslotRecord {
  return {
    id: 'ts_001',
    slotKind: 'ONE_ON_ONE',
    status: 'UNSCHEDULED',
    orderId: 'ord_old_001',
    studentProfileId: 'stu_001',
    classId: null,
    holderAccountId: 'other_mon_acc',
    priceTierPoints: 20,
    extraPrepFeePoints: 0,
    totalPoints: 20,
    scheduleKind: null,
    cancelledReason: null,
    createdAt: NOW_UTC,
    updatedAt: NOW_UTC,
    ...overrides,
  };
}

function makeTeacherCtx(overrides: Partial<TeacherScheduleContext> = {}): TeacherScheduleContext {
  return {
    teacherId: 'tch_001',
    displayName: 'Teacher A',
    monitorProfileId: 'mon_001',
    status: 'ACTIVE',
    resignationDate: null,
    currentPriceTierId: 'tier_20',
    currentPricePoints: 20,
    pendingPriceSchedule: null,
    weeklyTemplate: {
      '1': ['19:00', '19:30', '20:00'],
      '2': ['19:00', '19:30', '20:00'],
      '3': ['19:00', '19:30', '20:00'],
      '4': ['19:00', '19:30', '20:00'],
      '5': ['19:00', '19:30', '20:00'],
      '6': ['19:00', '19:30', '20:00'],
      '7': ['19:00', '19:30', '20:00'],
    },
    ...overrides,
  };
}

const monitorActor: SchedulingActorContext = {
  accountId: 'mon_acc_01',
  accountName: 'Monitor A',
  role: 'MONITOR',
  monitorProfileId: 'mon_001',
};

const adminActor: SchedulingActorContext = {
  accountId: 'adm_acc_01',
  accountName: 'Admin',
  role: 'ADMIN',
  isPermanentMasterAdmin: true,
};

describe('Phase 2: 1v1 Manual Pre-Schedule Hold', () => {
  describe('batchUndoHelper.canInstantUndoBatch', () => {
    it('suppresses 30s instant undo when preScheduledOrderId is linked', () => {
      const hybridBatch: ScheduleBatchTaskRecord = {
        id: 'sbt_001',
        idempotencyKey: null,
        batchMode: 'FIXED_4W',
        operatorId: 'mon_acc_01',
        operatorRole: 'MONITOR',
        teacherId: 'tch_001',
        studentProfileId: 'stu_001',
        classId: null,
        priceTierPoints: 20,
        scheduledCount: 1,
        remainingUnscheduledCount: 0,
        replacedRenewalOrderId: null,
        preScheduledOrderId: 'ord_pre_001',
        slotSnapshotsJson: [],
        createdAt: NOW_UTC,
      };
      expect(canInstantUndoBatch(hybridBatch)).toBe(false);

      const normalBatch: ScheduleBatchTaskRecord = {
        ...hybridBatch,
        preScheduledOrderId: null,
      };
      expect(canInstantUndoBatch(normalBatch)).toBe(true);
    });
  });

  describe('SchedulingEngineService.submitBatch (preSchedule)', () => {
    function buildEngine(overrides: Record<string, unknown> = {}) {
      const timeslotMapper = {
        lockUnscheduled1v1ForScheduling: jest.fn().mockResolvedValue([]),
        markScheduled: jest.fn().mockResolvedValue(null),
        countEffectiveByStudent: jest.fn().mockResolvedValue(0),
      };
      const occupancyMapper = {
        insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
      };
      const slotOverrideMapper = {
        lockByTeacherSlots: jest.fn().mockResolvedValue([]),
      };
      const scheduleBatchTaskMapper = {
        findByIdempotencyKey: jest.fn().mockResolvedValue(null),
        insert: jest.fn().mockResolvedValue(null),
      };
      const studentProfileMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'stu_001', status: 'ACTIVE' }),
      };
      const entityStateLogMapper = {
        append: jest.fn().mockResolvedValue(null),
      };
      const conflictChecker = {
        assertNoOverlap: jest.fn().mockResolvedValue(undefined),
      };
      const orderDeductionPort = {
        checkActiveAutoRenewalOrders: jest
          .fn()
          .mockResolvedValue({ pendingOrderIds: [], hasProofPendingOrder: false }),
        cancelOrderWithClient: jest.fn().mockResolvedValue(makeOrder({ status: 'CANCELLED' })),
        createPaidTempOrderAndMintTimeslots: jest.fn(),
        findPreScheduledByIdempotencyKey: jest.fn().mockResolvedValue(null),
        findActivePreScheduledByStudentTeacher: jest.fn().mockResolvedValue([]),
        createPreScheduledOrderWithClient: jest
          .fn()
          .mockImplementation(async (_c, params) =>
            makeOrder({
              id: 'ord_new_01',
              preScheduleKind: params.preScheduleKind,
              totalLessons: params.lessonCount,
              expectedPoints: params.lessonCount * (params.priceTierPoints + (params.hasExtraPrepFee ? 10 : 0)),
              receivedPoints: params.receivedPoints ?? params.lessonCount * (params.priceTierPoints + (params.hasExtraPrepFee ? 10 : 0)),
              overdueCancelAt: params.overdueCancelAt,
              idempotencyKey: params.idempotencyKey ?? null,
            })
          ),
      };
      const scheduleHoldPort = {
        isReady: () => true,
        hasActiveHolds: jest.fn().mockResolvedValue(false),
        reserveHolds: jest.fn(),
        swapHolds: jest.fn(),
        releaseHolds: jest.fn().mockResolvedValue(1),
        convertHoldsToScheduled: jest.fn().mockResolvedValue(0),
        reserveExplicitHolds: jest.fn().mockResolvedValue({ reservedSlots: [] }),
        swapExplicitHolds: jest.fn().mockResolvedValue({ reservedSlots: [] }),
        convertHoldsToScheduledDetailed: jest.fn().mockResolvedValue({
          convertedCount: 0,
          convertedSlots: [],
          expiredFallbackCount: 0,
          under3hFallbackCount: 0,
        }),
      };
      const notificationPort = {
        notifyBatchScheduled: jest.fn().mockResolvedValue(undefined),
        notifyScheduleConflicts: jest.fn().mockResolvedValue(undefined),
      };
      const autoRenewalNotificationPort = {
        dispatchAfterCommit: jest.fn().mockResolvedValue(undefined),
      };
      const teacherScheduleQueryPort = {
        getScheduleContext: jest.fn().mockResolvedValue(makeTeacherCtx()),
      };

      const engine = new SchedulingEngineService({
        db: mockDb,
        timeslotMapper: timeslotMapper as never,
        occupancyMapper: occupancyMapper as never,
        slotOverrideMapper: slotOverrideMapper as never,
        scheduleBatchTaskMapper: scheduleBatchTaskMapper as never,
        studentProfileMapper: studentProfileMapper as never,
        entityStateLogMapper: entityStateLogMapper as never,
        teacherScheduleQueryPort: teacherScheduleQueryPort as never,
        orderDeductionPort: orderDeductionPort as never,
        scheduleHoldPort: scheduleHoldPort as never,
        notificationPort: notificationPort as never,
        autoRenewalNotificationPort: autoRenewalNotificationPort as never,
        studentScheduleConflictChecker: conflictChecker as never,
        now: () => NOW_MS,
        ...overrides,
      });

      return {
        engine,
        timeslotMapper,
        occupancyMapper,
        scheduleBatchTaskMapper,
        orderDeductionPort,
        scheduleHoldPort,
        notificationPort,
        autoRenewalNotificationPort,
        teacherScheduleQueryPort,
      };
    }

    it('rejects group modes with 400 PRE_SCHEDULE_MODE_UNSUPPORTED', async () => {
      const { engine } = buildEngine();
      await expect(
        engine.submitBatch(
          {
            mode: 'GROUP_4W',
            teacherId: 'tch_001',
            classId: 'cls_001',
            slots: [{ lessonDate: '2026-12-28', slotStartAt: '19:00' }],
            preSchedule: { enabled: true },
          },
          adminActor
        )
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'PRE_SCHEDULE_MODE_UNSUPPORTED' });
    });

    it('rejects cross-monitor actor with 403 FORBIDDEN_PRE_SCHEDULE_TEACHER', async () => {
      const { engine } = buildEngine();
      await expect(
        engine.submitBatch(
          {
            mode: 'FIXED_4W',
            teacherId: 'tch_001',
            studentProfileId: 'stu_001',
            slots: [{ lessonDate: '2026-12-28', slotStartAt: '19:00' }],
            preSchedule: { enabled: true },
          },
          { ...monitorActor, monitorProfileId: 'mon_other' }
        )
      ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_PRE_SCHEDULE_TEACHER' });
    });

    it('rejects slots crossing pending price change date with 400 PRE_SCHEDULE_CROSS_PRICE_CHANGE', async () => {
      const { engine } = buildEngine({
        teacherScheduleQueryPort: {
          getScheduleContext: jest.fn().mockResolvedValue(
            makeTeacherCtx({
              currentPricePoints: 20,
              pendingPriceSchedule: {
                effectiveDate: '2026-12-29',
                toPriceTierId: 'tier_25',
                toPricePoints: 25,
              },
            })
          ),
        },
      });
      await expect(
        engine.submitBatch(
          {
            mode: 'FIXED_4W',
            teacherId: 'tch_001',
            studentProfileId: 'stu_001',
            slots: [
              { lessonDate: '2026-12-28', slotStartAt: '19:00' },
              { lessonDate: '2026-12-29', slotStartAt: '19:00' },
            ],
            preSchedule: { enabled: true },
          },
          monitorActor
        )
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'PRE_SCHEDULE_CROSS_PRICE_CHANGE' });
    });

    it('pure pre-schedule (K=0) FIXED creates order + holds, skips teacher notification, sends parent PRE_SCHEDULE_CREATED', async () => {
      const {
        engine,
        orderDeductionPort,
        scheduleHoldPort,
        notificationPort,
        autoRenewalNotificationPort,
      } = buildEngine();

      const res = await engine.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_001',
          studentProfileId: 'stu_001',
          idempotencyKey: 'idem_fixed_01',
          slots: [
            { lessonDate: '2026-12-28', slotStartAt: '19:00' },
            { lessonDate: '2026-12-29', slotStartAt: '19:00' },
          ],
          preSchedule: { enabled: true },
        },
        monitorActor
      );

      expect(res.batchId).toBeNull();
      expect(res.scheduledCount).toBe(0);
      expect(res.heldCount).toBe(2);
      expect(res.idempotent).toBe(false);
      expect(orderDeductionPort.createPreScheduledOrderWithClient).toHaveBeenCalledTimes(1);
      expect(scheduleHoldPort.reserveExplicitHolds).toHaveBeenCalledWith(
        mockClient,
        expect.objectContaining({
          occupancyKind: 'PRE_SCHEDULE_HOLD',
          teacherId: 'tch_001',
          studentProfileId: 'stu_001',
          slots: [
            { lessonDate: '2026-12-28', slotStartAt: '19:00' },
            { lessonDate: '2026-12-29', slotStartAt: '19:00' },
          ],
        })
      );
      expect(notificationPort.notifyBatchScheduled).not.toHaveBeenCalled();
      expect(autoRenewalNotificationPort.dispatchAfterCommit).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'PRE_SCHEDULE_CREATED',
          parentAccountId: 'par_001',
        })
      );
    });

    it('idempotency retry on pure pre-schedule (K=0) returns existing order without creating duplicate', async () => {
      const existingOrder = makeOrder({ id: 'ord_existing_01', totalLessons: 2 });
      const { engine, orderDeductionPort } = buildEngine();
      orderDeductionPort.findPreScheduledByIdempotencyKey.mockResolvedValue(existingOrder);

      const res = await engine.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_001',
          studentProfileId: 'stu_001',
          idempotencyKey: 'idem_retry_01',
          slots: [{ lessonDate: '2026-12-28', slotStartAt: '19:00' }],
          preSchedule: { enabled: true },
        },
        monitorActor
      );

      expect(res.idempotent).toBe(true);
      expect(res.batchId).toBeNull();
      expect(res.preScheduledOrder?.id).toBe('ord_existing_01');
      expect(orderDeductionPort.createPreScheduledOrderWithClient).not.toHaveBeenCalled();
    });

    it('Mode-1 hybrid split schedules earliest K cross-holder credits and holds remaining M-K slots, notifying teacher ONLY for K', async () => {
      const {
        engine,
        timeslotMapper,
        scheduleBatchTaskMapper,
        orderDeductionPort,
        scheduleHoldPort,
        notificationPort,
      } = buildEngine();

      timeslotMapper.lockUnscheduled1v1ForScheduling.mockResolvedValue([
        makeTimeslot({ id: 'ts_cross_holder', holderAccountId: 'other_mon_acc' }),
      ]);
      timeslotMapper.countEffectiveByStudent.mockResolvedValue(1);

      const res = await engine.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_001',
          studentProfileId: 'stu_001',
          slots: [
            { lessonDate: '2026-12-28', slotStartAt: '19:00' },
            { lessonDate: '2026-12-29', slotStartAt: '19:00' },
            { lessonDate: '2026-12-30', slotStartAt: '19:00' },
          ],
          preSchedule: { enabled: true }, // useExistingSameTierCredits defaults to true
        },
        monitorActor
      );

      expect(res.batchId).toBeTruthy();
      expect(res.scheduledCount).toBe(1);
      expect(res.heldCount).toBe(2);
      expect(scheduleBatchTaskMapper.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          preScheduledOrderId: 'ord_new_01',
          scheduledCount: 1,
        }),
        mockClient
      );
      expect(orderDeductionPort.createPreScheduledOrderWithClient).toHaveBeenCalledWith(
        mockClient,
        expect.objectContaining({ lessonCount: 2 })
      );
      expect(scheduleHoldPort.reserveExplicitHolds).toHaveBeenCalledWith(
        mockClient,
        expect.objectContaining({
          slots: [
            { lessonDate: '2026-12-29', slotStartAt: '19:00' },
            { lessonDate: '2026-12-30', slotStartAt: '19:00' },
          ],
        })
      );
      expect(notificationPort.notifyBatchScheduled).toHaveBeenCalledTimes(1);
      expect(notificationPort.notifyBatchScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ scheduledCount: 1 })
      );
    });

    it('when useExistingSameTierCredits is false, K=0 and all slots are held', async () => {
      const { engine, timeslotMapper, orderDeductionPort } = buildEngine();
      timeslotMapper.lockUnscheduled1v1ForScheduling.mockResolvedValue([makeTimeslot()]);

      const res = await engine.submitBatch(
        {
          mode: 'TEMP_1V1',
          teacherId: 'tch_001',
          studentProfileId: 'stu_001',
          slots: [
            { lessonDate: '2026-12-26', slotStartAt: '19:00' },
            { lessonDate: '2026-12-26', slotStartAt: '19:30' },
          ],
          preSchedule: { enabled: true, useExistingSameTierCredits: false },
        },
        monitorActor
      );

      expect(res.scheduledCount).toBe(0);
      expect(res.heldCount).toBe(2);
      expect(timeslotMapper.lockUnscheduled1v1ForScheduling).not.toHaveBeenCalled();
      expect(orderDeductionPort.createPreScheduledOrderWithClient).toHaveBeenCalledWith(
        mockClient,
        expect.objectContaining({ preScheduleKind: 'TEMP', lessonCount: 2 })
      );
    });

    it('enforces lead times: FIXED < 24h and TEMP < 3h rejected', async () => {
      const { engine } = buildEngine({
        // Anchor so NOW (2026-12-25) is in Week 1 rather than Week 4, isolating the 24h lead-time guard.
        cycleAnchorDate: '2026-12-21',
        teacherScheduleQueryPort: {
          getScheduleContext: jest.fn().mockResolvedValue(
            makeTeacherCtx({
              weeklyTemplate: {
                '1': ['11:00', '14:30', '19:00'],
                '2': ['11:00', '14:30', '19:00'],
                '3': ['11:00', '14:30', '19:00'],
                '4': ['11:00', '14:30', '19:00'],
                '5': ['11:00', '14:30', '19:00'],
                '6': ['11:00', '14:30', '19:00'],
                '7': ['11:00', '14:30', '19:00'],
              },
            })
          ),
        },
      });

      // NOW is 2026-12-25 12:00 UTC+8; 2026-12-26 11:00 UTC+8 is 23h away
      await expect(
        engine.submitBatch(
          {
            mode: 'FIXED_4W',
            teacherId: 'tch_001',
            studentProfileId: 'stu_001',
            slots: [{ lessonDate: '2026-12-26', slotStartAt: '11:00' }],
            preSchedule: { enabled: true },
          },
          monitorActor
        )
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'PRE_SCHEDULE_TOO_CLOSE_FIXED' });

      // 2026-12-25 14:30 UTC+8 is 2.5h away
      await expect(
        engine.submitBatch(
          {
            mode: 'TEMP_1V1',
            teacherId: 'tch_001',
            studentProfileId: 'stu_001',
            slots: [{ lessonDate: '2026-12-25', slotStartAt: '14:30' }],
            preSchedule: { enabled: true },
          },
          monitorActor
        )
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'PRE_SCHEDULE_TOO_CLOSE_TEMP' });
    });

    it('duplicate pre-schedule throws 409 unless confirmDuplicatePreSchedule is true', async () => {
      const { engine, orderDeductionPort } = buildEngine();
      orderDeductionPort.findActivePreScheduledByStudentTeacher.mockResolvedValue([
        makeOrder({ id: 'ord_dup_1' }),
      ]);

      await expect(
        engine.submitBatch(
          {
            mode: 'FIXED_4W',
            teacherId: 'tch_001',
            studentProfileId: 'stu_001',
            slots: [{ lessonDate: '2026-12-28', slotStartAt: '19:00' }],
            preSchedule: { enabled: true },
          },
          monitorActor
        )
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'DUPLICATE_PRE_SCHEDULE_CONFIRM_REQUIRED',
      });

      const bypassed = await engine.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_001',
          studentProfileId: 'stu_001',
          slots: [{ lessonDate: '2026-12-28', slotStartAt: '19:00' }],
          preSchedule: { enabled: true, confirmDuplicatePreSchedule: true },
        },
        monitorActor
      );
      expect(bypassed.heldCount).toBe(1);
    });

    it('handles auto-renewal conflict: proof pending throws 409, non-proof cancels atomically', async () => {
      const { engine, orderDeductionPort, scheduleHoldPort } = buildEngine();
      orderDeductionPort.checkActiveAutoRenewalOrders.mockResolvedValue({
        pendingOrderIds: ['ord_ar_1'],
        hasProofPendingOrder: true,
      });

      await expect(
        engine.submitBatch(
          {
            mode: 'FIXED_4W',
            teacherId: 'tch_001',
            studentProfileId: 'stu_001',
            slots: [{ lessonDate: '2026-12-28', slotStartAt: '19:00' }],
            preSchedule: { enabled: true },
          },
          monitorActor
        )
      ).rejects.toMatchObject({ statusCode: 409, errorCode: 'AUTO_RENEWAL_PROOF_PENDING' });

      orderDeductionPort.checkActiveAutoRenewalOrders.mockResolvedValue({
        pendingOrderIds: ['ord_ar_2'],
        hasProofPendingOrder: false,
      });
      const res = await engine.submitBatch(
        {
          mode: 'FIXED_4W',
          teacherId: 'tch_001',
          studentProfileId: 'stu_001',
          slots: [{ lessonDate: '2026-12-28', slotStartAt: '19:00' }],
          preSchedule: { enabled: true },
        },
        monitorActor
      );
      expect(res.replacedRenewalOrderId).toBe('ord_ar_2');
      expect(scheduleHoldPort.releaseHolds).toHaveBeenCalledWith(
        mockClient,
        'ord_ar_2',
        'REPLACED_BY_FIXED_BATCH'
      );
      expect(orderDeductionPort.cancelOrderWithClient).toHaveBeenCalledWith(
        mockClient,
        'ord_ar_2',
        'mon_acc_01',
        'REPLACED_BY_FIXED_BATCH'
      );
    });

    it('trial student (parentAccountId null) skips parent notification', async () => {
      const { engine, orderDeductionPort, autoRenewalNotificationPort } = buildEngine();
      orderDeductionPort.createPreScheduledOrderWithClient.mockResolvedValue(
        makeOrder({ id: 'ord_trial_1', parentAccountId: null })
      );

      await engine.submitBatch(
        {
          mode: 'TEMP_1V1',
          teacherId: 'tch_001',
          studentProfileId: 'stu_trial',
          slots: [{ lessonDate: '2026-12-26', slotStartAt: '19:00' }],
          preSchedule: { enabled: true },
        },
        monitorActor
      );

      expect(autoRenewalNotificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
    });
  });

  describe('ScheduleHoldService.convertHoldsToScheduledDetailed', () => {
    it('handles expired, <3h fallback, and allowUnder3h conversion with scheduleKind', async () => {
      const nowUtc8 = new Date('2026-12-25T04:00:00.000Z'); // 12:00 UTC+8
      const holds = [
        {
          id: 'occ_past',
          teacherId: 'tch_001',
          lessonDate: '2026-12-25',
          slotStartAt: '11:00',
          slotEndAt: '11:30',
          lessonStartAt: new Date(nowUtc8.getTime() - 3_600_000),
          lessonEndAt: new Date(nowUtc8.getTime() - 1_800_000),
          occupancyKind: 'PRE_SCHEDULE_HOLD',
          timeslotId: null,
          renewalOrderId: 'ord_pre_001',
          holdStudentProfileId: 'stu_001',
          holdClassId: null,
        },
        {
          id: 'occ_under3h',
          teacherId: 'tch_001',
          lessonDate: '2026-12-25',
          slotStartAt: '14:00',
          slotEndAt: '14:30',
          lessonStartAt: new Date(nowUtc8.getTime() + 2 * 3_600_000),
          lessonEndAt: new Date(nowUtc8.getTime() + 2.5 * 3_600_000),
          occupancyKind: 'PRE_SCHEDULE_HOLD',
          timeslotId: null,
          renewalOrderId: 'ord_pre_001',
          holdStudentProfileId: 'stu_001',
          holdClassId: null,
        },
        {
          id: 'occ_ok',
          teacherId: 'tch_001',
          lessonDate: '2026-12-26',
          slotStartAt: '19:00',
          slotEndAt: '19:30',
          lessonStartAt: new Date(nowUtc8.getTime() + 31 * 3_600_000),
          lessonEndAt: new Date(nowUtc8.getTime() + 31.5 * 3_600_000),
          occupancyKind: 'PRE_SCHEDULE_HOLD',
          timeslotId: null,
          renewalOrderId: 'ord_pre_001',
          holdStudentProfileId: 'stu_001',
          holdClassId: null,
        },
      ];

      const occupancyMapper = {
        lockHoldsByOrderId: jest.fn().mockResolvedValue(holds),
        upgradeHoldIdsToLessonPrimary: jest.fn().mockResolvedValue([]),
        deleteByIds: jest.fn().mockResolvedValue(2),
      };
      const timeslotMapper = {
        lockUnscheduledByOrderId: jest.fn().mockResolvedValue([
          makeTimeslot({ id: 'ts_1' }),
          makeTimeslot({ id: 'ts_2' }),
          makeTimeslot({ id: 'ts_3' }),
        ]),
        markScheduled: jest.fn().mockResolvedValue(null),
      };

      const service = new ScheduleHoldService({
        occupancyMapper: occupancyMapper as never,
        timeslotMapper: timeslotMapper as never,
      });

      const resDefault = await service.convertHoldsToScheduledDetailed(mockClient, {
        orderId: 'ord_pre_001',
        scheduleKind: 'TEMP',
        nowUtc8,
        allowUnder3h: false,
      });
      expect(resDefault.convertedCount).toBe(1);
      expect(resDefault.expiredFallbackCount).toBe(1);
      expect(resDefault.under3hFallbackCount).toBe(1);
      expect(timeslotMapper.markScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'ts_1', scheduleKind: 'TEMP' }),
        mockClient
      );
      expect(occupancyMapper.deleteByIds).toHaveBeenCalledWith(
        ['occ_past', 'occ_under3h'],
        mockClient
      );

      timeslotMapper.markScheduled.mockClear();
      occupancyMapper.deleteByIds.mockClear();

      const resAllow = await service.convertHoldsToScheduledDetailed(mockClient, {
        orderId: 'ord_pre_001',
        scheduleKind: 'FIXED',
        nowUtc8,
        allowUnder3h: true,
      });
      expect(resAllow.convertedCount).toBe(2);
      expect(resAllow.expiredFallbackCount).toBe(1);
      expect(resAllow.under3hFallbackCount).toBe(0);
    });
  });

  describe('CourseOrderService PRE_SCHEDULED lifecycle', () => {
    function buildOrderService(overrides: Record<string, unknown> = {}) {
      const courseOrderMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue(makeOrder()),
        findById: jest.fn().mockResolvedValue(makeOrder()),
        create: jest.fn().mockImplementation(async (data) => makeOrder({ ...data, id: 'ord_created_01' })),
        markPaid: jest.fn().mockImplementation(async (id) => makeOrder({ id, status: 'PAID' })),
        markCancelled: jest
          .fn()
          .mockImplementation(async (id, _v, reason) =>
            makeOrder({ id, status: 'CANCELLED', cancelReason: reason })
          ),
        updatePreScheduledOrder: jest
          .fn()
          .mockImplementation(async (id, _v, data) =>
            makeOrder({
              id,
              totalLessons: data.totalLessons,
              expectedPoints: data.expectedPoints,
              receivedPoints: data.receivedPoints,
              hasExtraPrepFee: data.hasExtraPrepFee ?? false,
              overdueCancelAt: data.overdueCancelAt ?? null,
              editVersion: 1,
            })
          ),
        markHasProof: jest.fn().mockResolvedValue(null),
      };
      const courseOrderItemMapper = {
        listByOrderId: jest.fn().mockResolvedValue([
          {
            id: 'item_1',
            orderId: 'ord_pre_001',
            lineNo: 1,
            priceTierId: 'tier_20',
            priceTierPoints: 20,
            lessonCount: 2,
            allocatedPoints: 40,
            createdAt: NOW_UTC,
          },
        ]),
        bulkInsert: jest.fn().mockResolvedValue([]),
        deleteByOrderId: jest.fn().mockResolvedValue(1),
      };
      const courseOrderProofMapper = {
        listByOrderId: jest.fn().mockResolvedValue([]),
        bulkInsert: jest.fn().mockResolvedValue([{ id: 'prf_1', objectKey: 'k1' }]),
      };
      const timeslotMapper = {
        bulkInsertUnscheduled: jest.fn().mockResolvedValue([makeTimeslot({ id: 'ts_m1' }), makeTimeslot({ id: 'ts_m2' })]),
        listByOrderId: jest.fn().mockResolvedValue([]),
      };
      const studentProfileMapper = {
        findById: jest.fn().mockResolvedValue({ id: 'stu_001', status: 'ACTIVE', accountId: 'par_001' }),
      };
      const teacherProfileMapper = {
        findById: jest.fn().mockResolvedValue({ id: 'tch_001', status: 'ACTIVE', monitorProfileId: 'mon_001', resignationDate: null }),
      };
      const monitorProfileMapper = {
        findByAccountId: jest.fn().mockResolvedValue({ id: 'mon_001', accountId: 'mon_acc_01' }),
      };
      const entityStateLogMapper = {
        append: jest.fn().mockResolvedValue(null),
      };
      const auditLogMapper = {
        append: jest.fn().mockResolvedValue(null),
      };
      const scheduleHoldPort = {
        isReady: () => true,
        hasActiveHolds: jest.fn().mockResolvedValue(true),
        reserveHolds: jest.fn(),
        swapHolds: jest.fn(),
        releaseHolds: jest.fn().mockResolvedValue(2),
        convertHoldsToScheduled: jest.fn().mockResolvedValue(0),
        reserveExplicitHolds: jest.fn().mockResolvedValue({ reservedSlots: [] }),
        swapExplicitHolds: jest.fn().mockResolvedValue({ reservedSlots: [] }),
        convertHoldsToScheduledDetailed: jest.fn().mockResolvedValue({
          convertedCount: 1,
          convertedSlots: [
            {
              timeslotId: 'ts_m1',
              lessonDate: '2026-12-28',
              slotStartAt: '19:00',
              slotEndAt: '19:30',
              lessonStartAt: new Date(NOW_MS + 79 * 3_600_000),
            },
          ],
          expiredFallbackCount: 0,
          under3hFallbackCount: 1,
        }),
      };
      const teacherPricingPort = {
        getEffectiveTierOnDate: jest.fn().mockResolvedValue({ tierId: 'tier_20', points: 20 }),
      };
      const autoRenewalNotificationPort = {
        dispatchAfterCommit: jest.fn().mockResolvedValue(undefined),
      };
      const schedulingNotificationPort = {
        notifyBatchScheduled: jest.fn().mockResolvedValue(undefined),
        notifyScheduleConflicts: jest.fn().mockResolvedValue(undefined),
      };

      const service = new CourseOrderService({
        db: mockDb,
        courseOrderMapper: courseOrderMapper as never,
        courseOrderItemMapper: courseOrderItemMapper as never,
        courseOrderProofMapper: courseOrderProofMapper as never,
        timeslotMapper: timeslotMapper as never,
        studentProfileMapper: studentProfileMapper as never,
        teacherProfileMapper: teacherProfileMapper as never,
        monitorProfileMapper: monitorProfileMapper as never,
        entityStateLogMapper: entityStateLogMapper as never,
        auditLogMapper: auditLogMapper as never,
        scheduleHoldPort: scheduleHoldPort as never,
        teacherPricingPort: teacherPricingPort as never,
        autoRenewalNotificationPort: autoRenewalNotificationPort as never,
        schedulingNotificationPort: schedulingNotificationPort as never,
        now: () => NOW_MS,
        ...overrides,
      });

      return {
        service,
        courseOrderMapper,
        studentProfileMapper,
        scheduleHoldPort,
        autoRenewalNotificationPort,
        schedulingNotificationPort,
      };
    }

    it('createPreScheduledOrderWithClient enforces trial 1..50 cap and forbids price override', async () => {
      const { service, studentProfileMapper } = buildOrderService();
      studentProfileMapper.findById.mockResolvedValue({
        id: 'stu_trial',
        status: 'UNBOUND',
        accountId: null,
      });

      await expect(
        service.createPreScheduledOrderWithClient(mockClient, {
          studentProfileId: 'stu_trial',
          teacherProfileId: 'tch_001',
          preScheduleKind: 'TEMP',
          priceTierId: 'tier_20',
          priceTierPoints: 20,
          lessonCount: 51,
          hasExtraPrepFee: false,
          overdueCancelAt: new Date(NOW_MS + 3_600_000),
          actorAccountId: 'mon_acc_01',
          actorRole: 'MONITOR',
        })
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'TRIAL_ORDER_LESSON_LIMIT' });

      await expect(
        service.createPreScheduledOrderWithClient(mockClient, {
          studentProfileId: 'stu_trial',
          teacherProfileId: 'tch_001',
          preScheduleKind: 'TEMP',
          priceTierId: 'tier_20',
          priceTierPoints: 20,
          lessonCount: 2,
          hasExtraPrepFee: false,
          receivedPoints: 35,
          overdueCancelAt: new Date(NOW_MS + 3_600_000),
          actorAccountId: 'mon_acc_01',
          actorRole: 'MONITOR',
        })
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'PRICE_CALCULATION_MISMATCH' });
    });

    it('uses injected systemConfigService.getTrialOrderMaxLessons dynamically and does not block confirmPayment on existing pending trial orders', async () => {
      const getTrialOrderMaxLessons = jest.fn().mockResolvedValue(20);
      const { service, courseOrderMapper, studentProfileMapper } = buildOrderService({
        systemConfigService: { getTrialOrderMaxLessons },
      });
      studentProfileMapper.findById.mockResolvedValue({
        id: 'stu_trial',
        status: 'UNBOUND',
        accountId: null,
      });

      // 21 lessons rejected with dynamic details.maxLessons = 20
      await expect(
        service.createPreScheduledOrderWithClient(mockClient, {
          studentProfileId: 'stu_trial',
          teacherProfileId: 'tch_001',
          preScheduleKind: 'TEMP',
          priceTierId: 'tier_20',
          priceTierPoints: 20,
          lessonCount: 21,
          hasExtraPrepFee: false,
          overdueCancelAt: new Date(NOW_MS + 3_600_000),
          actorAccountId: 'mon_acc_01',
          actorRole: 'MONITOR',
        })
      ).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'TRIAL_ORDER_LESSON_LIMIT',
        details: { maxLessons: 20 },
      });

      // 20 lessons allowed
      const created = await service.createPreScheduledOrderWithClient(mockClient, {
        studentProfileId: 'stu_trial',
        teacherProfileId: 'tch_001',
        preScheduleKind: 'TEMP',
        priceTierId: 'tier_20',
        priceTierPoints: 20,
        lessonCount: 20,
        hasExtraPrepFee: false,
        overdueCancelAt: new Date(NOW_MS + 3_600_000),
        actorAccountId: 'mon_acc_01',
        actorRole: 'MONITOR',
      });
      expect(created.totalLessons).toBe(20);

      // Update pre-scheduled trial order also respects dynamic limit (21 rejected with details.maxLessons = 20)
      const actor: OrderActorContext = { accountId: 'mon_acc_01', role: 'MONITOR' };
      courseOrderMapper.findByIdForUpdate.mockResolvedValueOnce(
        makeOrder({
          id: 'ord_trial_pre',
          studentProfileId: 'stu_trial',
          parentAccountId: null,
          totalLessons: 10,
          expectedPoints: 200,
          receivedPoints: 200,
        })
      );
      await expect(
        service.updateAutoRenewalOrder(actor, 'ord_trial_pre', {
          expectedEditVersion: 0,
          lessonCount: 21,
          receivedPoints: 420,
        })
      ).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'TRIAL_ORDER_LESSON_LIMIT',
        details: { maxLessons: 20 },
      });

      // Existing 30-lesson PENDING_CONFIRM trial order MUST still confirmPayment even after limit is lowered to 20
      getTrialOrderMaxLessons.mockClear();
      courseOrderMapper.findByIdForUpdate.mockResolvedValueOnce(
        makeOrder({
          id: 'ord_trial_30',
          studentProfileId: 'stu_trial',
          parentAccountId: null,
          totalLessons: 30,
          expectedPoints: 600,
          receivedPoints: 600,
        })
      );
      const confirmed = await service.confirmPayment(actor, 'ord_trial_30', {
        confirmUnder3hSlots: false,
      });
      expect(confirmed.order.status).toBe('PAID');
      expect(getTrialOrderMaxLessons).not.toHaveBeenCalled();
    });

    it('enforces dynamic trial_order_max_lessons in createOneOnOneOrder and createPaidTempOrderAndMintTimeslots and skips lookup for ACTIVE students', async () => {
      const getTrialOrderMaxLessons = jest.fn().mockResolvedValue(20);
      const priceTierMapper = {
        findById: jest.fn().mockResolvedValue({ id: 'tier_20', points: 20, status: 'ACTIVE' }),
      };
      const { service, studentProfileMapper } = buildOrderService({
        systemConfigService: { getTrialOrderMaxLessons },
        priceTierMapper,
      });
      const actor: OrderActorContext = { accountId: 'mon_acc_01', role: 'MONITOR' };

      studentProfileMapper.findById.mockResolvedValue({
        id: 'stu_trial',
        status: 'UNBOUND',
        accountId: null,
      });

      await expect(
        service.createOneOnOneOrder(actor, {
          studentProfileId: 'stu_trial',
          items: [{ priceTierId: 'tier_20', lessonCount: 21 }],
          receivedPoints: 420,
        })
      ).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'TRIAL_ORDER_LESSON_LIMIT',
        details: { maxLessons: 20 },
      });

      await expect(
        service.createPaidTempOrderAndMintTimeslots(mockClient, {
          studentProfileId: 'stu_trial',
          teacherProfileId: 'tch_001',
          slotCount: 21,
          lessonDateUtc8: '2026-12-28',
          actorAccountId: 'mon_acc_01',
          actorRole: 'MONITOR',
        })
      ).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'TRIAL_LESSON_LIMIT_EXCEEDED',
        details: { maxLessons: 20 },
      });

      // ACTIVE student must not invoke getTrialOrderMaxLessons
      getTrialOrderMaxLessons.mockClear();
      studentProfileMapper.findById.mockResolvedValue({
        id: 'stu_active',
        status: 'ACTIVE',
        accountId: 'par_001',
      });
      await service.createOneOnOneOrder(actor, {
        studentProfileId: 'stu_active',
        items: [{ priceTierId: 'tier_20', lessonCount: 60 }],
        receivedPoints: 1200,
      });
      expect(getTrialOrderMaxLessons).not.toHaveBeenCalled();
    });

    it('confirmPayment on PRE_SCHEDULED notifies teacher once with converted slots and returns fallback counts', async () => {
      const { service, scheduleHoldPort, schedulingNotificationPort } = buildOrderService();
      const actor: OrderActorContext = { accountId: 'mon_acc_01', role: 'MONITOR' };

      const res = await service.confirmPayment(actor, 'ord_pre_001', {
        confirmUnder3hSlots: false,
      });

      expect(res.convertedCount).toBe(1);
      expect(res.under3hFallbackCount).toBe(1);
      expect(res.unscheduledFallbackCount).toBe(1);
      expect(scheduleHoldPort.convertHoldsToScheduledDetailed).toHaveBeenCalledWith(
        mockClient,
        expect.objectContaining({
          orderId: 'ord_pre_001',
          scheduleKind: 'FIXED',
          allowUnder3h: false,
        })
      );
      expect(schedulingNotificationPort.notifyBatchScheduled).toHaveBeenCalledTimes(1);
    });

    it('updateAutoRenewalOrder enforces 48h anti-extension rule and PRE_SCHEDULE_DEADLINE_EXPIRED', async () => {
      const { service, courseOrderMapper, scheduleHoldPort, schedulingNotificationPort } =
        buildOrderService();
      const actor: OrderActorContext = { accountId: 'mon_acc_01', role: 'MONITOR' };

      // Created at NOW_MS, so max deadline is NOW_MS + 48h even if new slot is 10 days away
      const updated = await service.updateAutoRenewalOrder(actor, 'ord_pre_001', {
        expectedEditVersion: 0,
        lessonCount: 3, // non-multiple of 4 allowed for PRE_SCHEDULED
        receivedPoints: 60,
        preScheduleSlots: [{ lessonDate: '2027-01-05', slotStartAt: '19:00' }],
      });

      expect(updated.overdueCancelAt?.getTime()).toBe(NOW_MS + 48 * 3_600_000);
      expect(scheduleHoldPort.swapExplicitHolds).toHaveBeenCalledTimes(1);
      expect(schedulingNotificationPort.notifyBatchScheduled).not.toHaveBeenCalled();

      // Expired createdAt + 48h
      courseOrderMapper.findByIdForUpdate.mockResolvedValue(
        makeOrder({ createdAt: new Date(NOW_MS - 49 * 3_600_000) })
      );
      await expect(
        service.updateAutoRenewalOrder(actor, 'ord_pre_001', {
          expectedEditVersion: 0,
          lessonCount: 2,
          receivedPoints: 40,
        })
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'PRE_SCHEDULE_DEADLINE_EXPIRED' });
    });

    it('handleParentRenewalAction on PRE_SCHEDULED allows ATTACH_PROOF & DECLINE_RENEWAL, rejects REQUEST_ADJUST', async () => {
      const { service, scheduleHoldPort, autoRenewalNotificationPort } = buildOrderService();
      const parentActor: OrderActorContext = { accountId: 'par_001', role: 'PARENT' };

      await expect(
        service.handleParentRenewalAction(parentActor, 'ord_pre_001', {
          action: 'REQUEST_ADJUST',
          tags: ['CHANGE_TIME'],
          note: 'please move',
        })
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'ACTION_NOT_ALLOWED_FOR_ORDER_SOURCE' });

      const attached = await service.handleParentRenewalAction(parentActor, 'ord_pre_001', {
        action: 'ATTACH_PROOF',
        proofKeys: ['private/dream/orders/proofs/p1.png'],
      });
      expect(attached.id).toBe('ord_pre_001');

      const declined = await service.handleParentRenewalAction(parentActor, 'ord_pre_001', {
        action: 'DECLINE_RENEWAL',
      });
      expect(declined.status).toBe('CANCELLED');
      expect(declined.cancelReason).toBe('PARENT_CANCELLED_PRE_SCHEDULE');
      expect(scheduleHoldPort.releaseHolds).toHaveBeenCalledWith(
        mockClient,
        'ord_pre_001',
        'PARENT_CANCELLED_PRE_SCHEDULE'
      );
      expect(autoRenewalNotificationPort.dispatchAfterCommit).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'PRE_SCHEDULE_PARENT_CANCELLED' })
      );
    });
  });
});
