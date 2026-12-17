/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import { ApiError } from '@topeetop/shared-core';
import type { PoolClient } from 'pg';
import {
  AnomalyRefundService,
  DailyCloseLessonService,
  EntityDisplayCacheService,
  TeacherSalaryService,
  TransferCollectionService,
  computeTrialTotalPoints,
  type SettlementActorContext,
  type TeacherSalaryReportRecord,
  type TransferOrderRecord,
} from '../../src/index.js';
import type { TimeslotRecord } from '../../src/modules/orders/orders.types.js';

function createMockDbWithTx() {
  const mockClient = { query: jest.fn().mockResolvedValue({ rows: [] }) } as unknown as PoolClient;
  const db = {
    executeTx: jest.fn(async (fn: (client: PoolClient) => Promise<unknown>) => fn(mockClient)),
    executeQuery: jest.fn().mockResolvedValue([]),
    getOne: jest.fn().mockResolvedValue(null),
  } as unknown as DatabaseService & { executeTx: jest.Mock };
  return { db, mockClient };
}

function makeTimeslot(overrides: Partial<TimeslotRecord> = {}): TimeslotRecord {
  const now = new Date('2026-11-28T02:00:00.000Z');
  return {
    id: 'ts_001',
    slotKind: 'ONE_ON_ONE',
    status: 'COMPLETED',
    orderId: 'ord_001',
    studentProfileId: 'stu_001',
    classId: null,
    holderAccountId: 'acc_mon1',
    priceTierPoints: 40,
    extraPrepFeePoints: 0,
    totalPoints: 40,
    scheduleKind: 'FIXED',
    cancelledReason: null,
    lessonDate: '2026-11-28',
    slotStartAt: '10:00',
    slotEndAt: '10:30',
    lessonStartAt: now,
    lessonEndAt: now,
    originalTeacherId: 'tch_001',
    currentTeacherId: 'tch_001',
    actualStudentProfileId: 'stu_001',
    leaveState: 'NONE',
    scheduleBatchId: null,
    completedAt: now,
    transferNote: null,
    handoverTransferOrderId: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const PERMANENT_ADMIN: SettlementActorContext = {
  accountId: 'acc_super',
  displayName: 'SuperAdmin',
  role: 'ADMIN',
  isPermanentSuperAdmin: true,
};

const REGULAR_ADMIN: SettlementActorContext = {
  accountId: 'acc_admin2',
  displayName: 'RegularAdmin',
  role: 'ADMIN',
  isPermanentSuperAdmin: false,
};

const MONITOR_ACTOR: SettlementActorContext = {
  accountId: 'acc_mon1',
  displayName: 'Monitor1',
  role: 'MONITOR',
  isPermanentSuperAdmin: false,
};

const TEACHER_ACTOR: SettlementActorContext = {
  accountId: 'acc_tch1',
  displayName: 'Teacher1',
  role: 'TEACHER',
  isPermanentSuperAdmin: false,
  teacherId: 'tch_001',
};

describe('M5 Settlement Services (DI Unit)', () => {
  describe('DailyCloseLessonService', () => {
    it('closes previous UTC+8 day scheduled lessons with leave_state = NONE', async () => {
      const { db } = createMockDbWithTx();
      const timeslotMapper = {
        closeCompletedLessonsForDate: jest.fn().mockResolvedValue(['ts_1', 'ts_2']),
        findTrialStudentProfileIdsByTimeslotIds: jest.fn().mockResolvedValue([]),
      } as any;

      const svc = new DailyCloseLessonService({ db, timeslotMapper });
      // 2026-12-01 02:00 UTC+8 = 2026-11-30 18:00 UTC -> previous UTC+8 day is 2026-11-30
      const res = await svc.closePreviousDayLessons(new Date('2026-11-30T18:00:00.000Z'));

      expect(res.targetDate).toBe('2026-11-30');
      expect(res.closedCount).toBe(2);
      expect(timeslotMapper.closeCompletedLessonsForDate).toHaveBeenCalledWith(
        '2026-11-30',
        expect.anything()
      );
    });

    it('fulfills ASSIGNED substitution tickets and writes entity logs in the close transaction', async () => {
      const { db } = createMockDbWithTx();
      const timeslotMapper = {
        closeCompletedLessonsForDate: jest.fn().mockResolvedValue(['ts_1', 'ts_2']),
        findTrialStudentProfileIdsByTimeslotIds: jest.fn().mockResolvedValue([]),
      } as any;
      const markFulfilledByTimeslotIds = jest.fn().mockResolvedValue([
        { id: 'sub_1', timeslotId: 'ts_1' },
        { id: 'sub_2', timeslotId: 'ts_2' },
      ]);
      const append = jest.fn().mockResolvedValue({});

      const svc = new DailyCloseLessonService({
        db,
        timeslotMapper,
        substitutionTicketMapper: { markFulfilledByTimeslotIds } as any,
        entityStateLogMapper: { append } as any,
      });

      await svc.closePreviousDayLessons(new Date('2026-11-30T18:00:00.000Z'));

      expect(markFulfilledByTimeslotIds).toHaveBeenCalledWith(['ts_1', 'ts_2'], expect.anything());
      expect(append).toHaveBeenCalledTimes(2);
      expect(append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'SUBSTITUTION_TICKET',
          entityId: 'sub_1',
          fromStatus: 'ASSIGNED',
          toStatus: 'FULFILLED',
          actorAccountId: null,
          reason: 'DAILY_CLOSE_FULFILLED',
          contextJson: { timeslotId: 'ts_1' },
        }),
        expect.anything()
      );
    });

    it('skips ticket fulfillment when no lessons are closed', async () => {
      const { db } = createMockDbWithTx();
      const timeslotMapper = {
        closeCompletedLessonsForDate: jest.fn().mockResolvedValue([]),
        findTrialStudentProfileIdsByTimeslotIds: jest.fn().mockResolvedValue([]),
      } as any;
      const markFulfilledByTimeslotIds = jest.fn();

      const svc = new DailyCloseLessonService({
        db,
        timeslotMapper,
        substitutionTicketMapper: { markFulfilledByTimeslotIds } as any,
      });

      const res = await svc.closePreviousDayLessons(new Date('2026-11-30T18:00:00.000Z'));
      expect(res.closedCount).toBe(0);
      expect(markFulfilledByTimeslotIds).not.toHaveBeenCalled();
    });

    it('stamps trial students last_trial_ts_settled_at inside the close transaction/client', async () => {
      const { db, mockClient } = createMockDbWithTx();
      const closedAt = new Date('2026-11-30T18:00:00.000Z');
      const timeslotMapper = {
        closeCompletedLessonsForDate: jest.fn().mockResolvedValue(['ts_1', 'ts_2']),
        findTrialStudentProfileIdsByTimeslotIds: jest
          .fn()
          .mockResolvedValue(['sp_trial_1', 'sp_trial_2']),
      } as any;
      const touchLastTrialTsSettledAt = jest.fn().mockResolvedValue(2);
      const markFulfilledByTimeslotIds = jest.fn().mockResolvedValue([]);

      const svc = new DailyCloseLessonService({
        db,
        timeslotMapper,
        studentProfileMapper: { touchLastTrialTsSettledAt } as any,
        substitutionTicketMapper: { markFulfilledByTimeslotIds } as any,
      });

      await svc.closePreviousDayLessons(closedAt);

      expect(timeslotMapper.findTrialStudentProfileIdsByTimeslotIds).toHaveBeenCalledWith(
        ['ts_1', 'ts_2'],
        mockClient
      );
      expect(touchLastTrialTsSettledAt).toHaveBeenCalledWith(
        ['sp_trial_1', 'sp_trial_2'],
        closedAt,
        mockClient
      );
      // The close and the trial marker must share the exact same transaction client.
      expect(timeslotMapper.closeCompletedLessonsForDate.mock.calls[0][1]).toBe(mockClient);
      expect(touchLastTrialTsSettledAt.mock.calls[0][2]).toBe(mockClient);
    });

    it('falls back to new Date() as settledAt when no batch time is provided', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-02T18:00:00.000Z'));
      try {
        const { db } = createMockDbWithTx();
        const timeslotMapper = {
          closeCompletedLessonsForDate: jest.fn().mockResolvedValue(['ts_1']),
          findTrialStudentProfileIdsByTimeslotIds: jest.fn().mockResolvedValue(['sp_trial_1']),
        } as any;
        const touchLastTrialTsSettledAt = jest.fn().mockResolvedValue(1);

        const svc = new DailyCloseLessonService({
          db,
          timeslotMapper,
          studentProfileMapper: { touchLastTrialTsSettledAt } as any,
        });

        await svc.closePreviousDayLessons();

        const settledAt = touchLastTrialTsSettledAt.mock.calls[0][1] as Date;
        expect(settledAt).toBeInstanceOf(Date);
        expect(settledAt.toISOString()).toBe('2026-12-02T18:00:00.000Z');
      } finally {
        jest.useRealTimers();
      }
    });

    it('does not touch trial timestamps when no trial students were closed', async () => {
      const { db } = createMockDbWithTx();
      const timeslotMapper = {
        closeCompletedLessonsForDate: jest.fn().mockResolvedValue(['ts_official_1']),
        findTrialStudentProfileIdsByTimeslotIds: jest.fn().mockResolvedValue([]),
      } as any;
      const touchLastTrialTsSettledAt = jest.fn();

      const svc = new DailyCloseLessonService({
        db,
        timeslotMapper,
        studentProfileMapper: { touchLastTrialTsSettledAt } as any,
      });

      await svc.closePreviousDayLessons(new Date('2026-11-30T18:00:00.000Z'));

      expect(touchLastTrialTsSettledAt).not.toHaveBeenCalled();
    });
  });

  describe('AnomalyRefundService', () => {
    it('blocks frozen COMPLETED_DEPOSITED / PENDING_CONFIRM / PAID reports in SettlementFreezeCheckPort', async () => {
      const { mockClient } = createMockDbWithTx();
      const timeslotMapper = {
        acquireSettlementTsAdvisoryLock: jest.fn().mockResolvedValue(undefined),
      } as any;

      const svcFrozenTransfer = new AnomalyRefundService({
        timeslotMapper,
        transferOrderItemMapper: {
          findActiveByTimeslotId: jest.fn().mockResolvedValue({
            item: { transferOrderId: 'tr_1' },
            orderStatus: 'COMPLETED_DEPOSITED',
          }),
        } as any,
        teacherSalaryItemMapper: { findByTimeslotId: jest.fn() } as any,
      });

      await expect(
        svcFrozenTransfer.checkAndLockUnfrozenForAnomalyRefund(mockClient, 'ts_001')
      ).rejects.toMatchObject({ errorCode: 'SETTLEMENT_ALREADY_FROZEN' });

      const svcPendingTransfer = new AnomalyRefundService({
        timeslotMapper,
        transferOrderItemMapper: {
          findActiveByTimeslotId: jest.fn().mockResolvedValue({
            item: { transferOrderId: 'tr_1' },
            orderStatus: 'PENDING_CONFIRM',
          }),
        } as any,
        teacherSalaryItemMapper: { findByTimeslotId: jest.fn() } as any,
      });

      await expect(
        svcPendingTransfer.checkAndLockUnfrozenForAnomalyRefund(mockClient, 'ts_001')
      ).rejects.toMatchObject({ errorCode: 'TRANSFER_ORDER_PENDING_CONFIRM_LOCKED' });

      const svcPaidSalary = new AnomalyRefundService({
        timeslotMapper,
        transferOrderItemMapper: {
          findActiveByTimeslotId: jest.fn().mockResolvedValue(null),
        } as any,
        teacherSalaryItemMapper: {
          findByTimeslotId: jest.fn().mockResolvedValue({
            item: { salaryReportId: 'sr_1' },
            reportStatus: 'PAID',
          }),
        } as any,
      });

      await expect(
        svcPaidSalary.checkAndLockUnfrozenForAnomalyRefund(mockClient, 'ts_001')
      ).rejects.toMatchObject({ errorCode: 'SETTLEMENT_ALREADY_FROZEN' });
    });

    it('rejects concurrent duplicate refund when status is not COMPLETED', async () => {
      const { db } = createMockDbWithTx();
      const svc = new AnomalyRefundService({
        db,
        timeslotMapper: {
          lockTimeslotForSettlement: jest
            .fn()
            .mockResolvedValue(makeTimeslot({ status: 'CANCELLED' })),
        } as any,
        teacherProfileMapper: { findById: jest.fn().mockResolvedValue(null) } as any,
      });

      await expect(
        svc.executeAnomalyRefund(
          { timeslotId: 'ts_001', responsibility: 'TEACHER', reason: 'No show' },
          PERMANENT_ADMIN
        )
      ).rejects.toMatchObject({ errorCode: 'TIMESLOT_ALREADY_REFUNDED_OR_NOT_COMPLETED' });
    });

    it('rejects PLATFORM fault from MONITOR with PLATFORM_FAULT_ADMIN_ONLY', async () => {
      const { db } = createMockDbWithTx();
      const svc = new AnomalyRefundService({ db });
      await expect(
        svc.executeAnomalyRefund(
          { timeslotId: 'ts_001', responsibility: 'PLATFORM', reason: 'Outage' },
          MONITOR_ACTOR
        )
      ).rejects.toMatchObject({ errorCode: 'PLATFORM_FAULT_ADMIN_ONLY' });
    });

    it('executes TEACHER refund: mints replacement, voids 0-item draft, recalcs salary, cancels FULFILLED ticket, logs anomaly', async () => {
      const { db } = createMockDbWithTx();
      const ts = makeTimeslot();
      const timeslotMapper = {
        lockTimeslotForSettlement: jest.fn().mockResolvedValue(ts),
        acquireSettlementTsAdvisoryLock: jest.fn().mockResolvedValue(undefined),
        markCancelledAnomalyRollback: jest
          .fn()
          .mockResolvedValue({ ...ts, status: 'CANCELLED', cancelledReason: 'ABNORMAL_ROLLBACK' }),
        bulkInsertUnscheduled: jest.fn().mockResolvedValue([]),
      } as any;
      const transferOrderMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'tr_1', status: 'DRAFT_PENDING_PAY' }),
        markVoided: jest.fn().mockResolvedValue({ id: 'tr_1', status: 'VOIDED' }),
      } as any;
      const transferOrderItemMapper = {
        findActiveByTimeslotId: jest.fn().mockResolvedValue({
          item: { transferOrderId: 'tr_1' },
          orderStatus: 'DRAFT_PENDING_PAY',
        }),
        softReleaseByTimeslotId: jest.fn().mockResolvedValue({}),
        listActiveByOrderId: jest.fn().mockResolvedValue([]),
      } as any;
      const teacherSalaryReportMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue({
          id: 'sr_1',
          status: 'DRAFT_REVIEW',
          manual1v1RatePoints: null,
          manualGroupRatePoints: null,
        }),
        updateCounts: jest.fn().mockResolvedValue({}),
      } as any;
      const teacherSalaryItemMapper = {
        findByTimeslotId: jest.fn().mockResolvedValue({
          item: { salaryReportId: 'sr_1' },
          reportStatus: 'DRAFT_REVIEW',
        }),
        deleteByTimeslotId: jest.fn().mockResolvedValue({}),
        listByReportId: jest.fn().mockResolvedValue([]),
      } as any;
      const salaryAdjustmentMapper = {
        sumByReportId: jest.fn().mockResolvedValue({ adj1v1: 0, adjGroup: 0, netCount: 0 }),
      } as any;
      const substitutionTicketMapper = {
        findLatestByTimeslotIdForUpdate: jest.fn().mockResolvedValue({
          id: 'sub_1',
          status: 'FULFILLED',
        }),
        markCancelled: jest.fn().mockResolvedValue({}),
      } as any;
      const attendanceAnomalyMapper = {
        create: jest.fn().mockResolvedValue({}),
      } as any;
      const operationRecordMapper = { append: jest.fn().mockResolvedValue({}) } as any;
      const entityStateLogMapper = { append: jest.fn().mockResolvedValue({}) } as any;
      const teacherProfileMapper = {
        findById: jest.fn().mockResolvedValue({ id: 'tch_001', monitorProfileId: null }),
      } as any;

      const svc = new AnomalyRefundService({
        db,
        timeslotMapper,
        transferOrderMapper,
        transferOrderItemMapper,
        teacherSalaryReportMapper,
        teacherSalaryItemMapper,
        salaryAdjustmentMapper,
        substitutionTicketMapper,
        attendanceAnomalyMapper,
        operationRecordMapper,
        entityStateLogMapper,
        teacherProfileMapper,
      });

      const res = await svc.executeAnomalyRefund(
        { timeslotId: 'ts_001', responsibility: 'TEACHER', reason: 'Teacher internet drop' },
        MONITOR_ACTOR
      );

      expect(res.cancelledTimeslotId).toBe('ts_001');
      expect(res.replacementTimeslotId).toBeTruthy();
      expect(res.draftTransferOrderVoided).toBe(true);
      expect(transferOrderMapper.markVoided).toHaveBeenCalledWith(
        'tr_1',
        'ALL_ITEMS_RELEASED_BY_ANOMALY_REFUND',
        expect.anything()
      );
      expect(teacherSalaryItemMapper.deleteByTimeslotId).toHaveBeenCalledWith(
        'ts_001',
        expect.anything()
      );
      expect(substitutionTicketMapper.markCancelled).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'sub_1', cancelCode: 'ANOMALY_REFUND' }),
        expect.anything()
      );
      expect(attendanceAnomalyMapper.create).toHaveBeenCalledWith(
        expect.objectContaining({
          anomalyType: 'ANOMALY_REFUND_TEACHER',
          isIrregularCounted: true,
        }),
        expect.anything()
      );
    });

    function buildSalaryRefundService(options: {
      salaryBinding: { item: { salaryReportId: string }; reportStatus: string } | null;
      report?: Record<string, unknown> | null;
      updateCountsResult?: Record<string, unknown> | null;
      remainingSalaryItems?: Record<string, unknown>[];
    }) {
      const { db } = createMockDbWithTx();
      const ts = makeTimeslot();
      const entityStateLogMapper = { append: jest.fn().mockResolvedValue({}) } as any;
      const teacherSalaryReportMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue(options.report ?? null),
        updateCounts: jest
          .fn()
          .mockResolvedValue(
            options.updateCountsResult === undefined ? {} : options.updateCountsResult
          ),
      } as any;
      const teacherSalaryItemMapper = {
        findByTimeslotId: jest.fn().mockResolvedValue(options.salaryBinding),
        deleteByTimeslotId: jest.fn().mockResolvedValue({}),
        listByReportId: jest.fn().mockResolvedValue(options.remainingSalaryItems ?? []),
      } as any;

      const svc = new AnomalyRefundService({
        db,
        timeslotMapper: {
          lockTimeslotForSettlement: jest.fn().mockResolvedValue(ts),
          acquireSettlementTsAdvisoryLock: jest.fn().mockResolvedValue(undefined),
          markCancelledAnomalyRollback: jest.fn().mockResolvedValue({ ...ts, status: 'CANCELLED' }),
          bulkInsertUnscheduled: jest.fn().mockResolvedValue([]),
        } as any,
        transferOrderItemMapper: {
          findActiveByTimeslotId: jest.fn().mockResolvedValue(null),
        } as any,
        teacherSalaryReportMapper,
        teacherSalaryItemMapper,
        salaryAdjustmentMapper: {
          sumByReportId: jest.fn().mockResolvedValue({ adj1v1: 0, adjGroup: 0, netCount: 0 }),
        } as any,
        substitutionTicketMapper: {
          findLatestByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        } as any,
        operationRecordMapper: { append: jest.fn().mockResolvedValue({}) } as any,
        entityStateLogMapper,
        teacherProfileMapper: { findById: jest.fn().mockResolvedValue(null) } as any,
      });

      const salaryLogs = () =>
        (entityStateLogMapper.append.mock.calls as any[])
          .map((call) => call[0])
          .filter((log) => log.entityType === 'TEACHER_SALARY_REPORT');

      return { svc, salaryLogs, teacherSalaryReportMapper };
    }

    it('recalculates a draft with the shared partial trial formula when only one rate is entered', async () => {
      const { svc, teacherSalaryReportMapper } = buildSalaryRefundService({
        salaryBinding: { item: { salaryReportId: 'sr_1' }, reportStatus: 'DRAFT_REVIEW' },
        report: {
          id: 'sr_1',
          status: 'DRAFT_REVIEW',
          manual1v1RatePoints: 20,
          manualGroupRatePoints: null,
        },
        remainingSalaryItems: [
          { hasExtraPrepFee: false, isSubstitute: false, slotKind: 'ONE_ON_ONE' },
          { hasExtraPrepFee: false, isSubstitute: false, slotKind: 'GROUP' },
        ],
      });

      await svc.executeAnomalyRefund(
        { timeslotId: 'ts_001', responsibility: 'PLATFORM', reason: 'Platform video outage' },
        REGULAR_ADMIN
      );

      expect(teacherSalaryReportMapper.updateCounts).toHaveBeenCalledWith(
        'sr_1',
        expect.objectContaining({
          oneOnOneRegularCount: 1,
          groupRegularCount: 1,
          // 1v1 is priced (20), group is not -> partial total 20, not null.
          trialTotalPoints: 20,
        }),
        expect.anything()
      );
    });

    it('appends a TEACHER_SALARY_REPORT trail after removing a lesson from an unpaid draft', async () => {
      const { svc, salaryLogs } = buildSalaryRefundService({
        salaryBinding: { item: { salaryReportId: 'sr_1' }, reportStatus: 'DRAFT_REVIEW' },
        report: { id: 'sr_1', status: 'DRAFT_REVIEW' },
      });

      await svc.executeAnomalyRefund(
        { timeslotId: 'ts_001', responsibility: 'PLATFORM', reason: 'Platform video outage' },
        REGULAR_ADMIN
      );

      const logs = salaryLogs();
      expect(logs).toHaveLength(1);
      expect(logs[0]).toEqual(
        expect.objectContaining({
          entityType: 'TEACHER_SALARY_REPORT',
          entityId: 'sr_1',
          fromStatus: 'DRAFT_REVIEW',
          toStatus: 'DRAFT_REVIEW',
          actorAccountId: 'acc_admin2',
          reason: 'ANOMALY_REFUND_LESSON_REMOVED',
          contextJson: {
            timeslotId: 'ts_001',
            remainingLessonCount: 0,
            actualAttendanceTotalCount: 0,
            payoutSettlementTotalCount: 0,
          },
        })
      );
    });

    it('writes no TEACHER_SALARY_REPORT trail when updateCounts does not succeed', async () => {
      const { svc, salaryLogs } = buildSalaryRefundService({
        salaryBinding: { item: { salaryReportId: 'sr_1' }, reportStatus: 'READY_TO_PAY' },
        report: { id: 'sr_1', status: 'READY_TO_PAY' },
        updateCountsResult: null,
      });

      await svc.executeAnomalyRefund(
        { timeslotId: 'ts_001', responsibility: 'PLATFORM', reason: 'Platform video outage' },
        REGULAR_ADMIN
      );

      expect(salaryLogs()).toHaveLength(0);
    });

    it('writes no TEACHER_SALARY_REPORT trail when the timeslot has no salary binding', async () => {
      const { svc, salaryLogs } = buildSalaryRefundService({ salaryBinding: null });

      await svc.executeAnomalyRefund(
        { timeslotId: 'ts_001', responsibility: 'PLATFORM', reason: 'Platform video outage' },
        REGULAR_ADMIN
      );

      expect(salaryLogs()).toHaveLength(0);
    });

    it('does not remove lessons or write a trail when the salary report is already paid', async () => {
      const { svc, salaryLogs } = buildSalaryRefundService({
        salaryBinding: { item: { salaryReportId: 'sr_1' }, reportStatus: 'PAID' },
        report: { id: 'sr_1', status: 'PAID' },
      });

      await expect(
        svc.executeAnomalyRefund(
          { timeslotId: 'ts_001', responsibility: 'PLATFORM', reason: 'Platform video outage' },
          REGULAR_ADMIN
        )
      ).rejects.toMatchObject({ errorCode: 'SETTLEMENT_ALREADY_FROZEN' });
      expect(salaryLogs()).toHaveLength(0);
    });

    it('executes PLATFORM refund without creating attendance anomaly', async () => {
      const { db } = createMockDbWithTx();
      const ts = makeTimeslot();
      const attendanceAnomalyMapper = { create: jest.fn() } as any;

      const svc = new AnomalyRefundService({
        db,
        timeslotMapper: {
          lockTimeslotForSettlement: jest.fn().mockResolvedValue(ts),
          acquireSettlementTsAdvisoryLock: jest.fn().mockResolvedValue(undefined),
          markCancelledAnomalyRollback: jest.fn().mockResolvedValue({ ...ts, status: 'CANCELLED' }),
          bulkInsertUnscheduled: jest.fn().mockResolvedValue([]),
        } as any,
        transferOrderItemMapper: {
          findActiveByTimeslotId: jest.fn().mockResolvedValue(null),
        } as any,
        teacherSalaryItemMapper: {
          findByTimeslotId: jest.fn().mockResolvedValue(null),
        } as any,
        substitutionTicketMapper: {
          findLatestByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        } as any,
        attendanceAnomalyMapper,
        operationRecordMapper: { append: jest.fn().mockResolvedValue({}) } as any,
        entityStateLogMapper: { append: jest.fn().mockResolvedValue({}) } as any,
        teacherProfileMapper: { findById: jest.fn().mockResolvedValue(null) } as any,
      });

      await svc.executeAnomalyRefund(
        { timeslotId: 'ts_001', responsibility: 'PLATFORM', reason: 'Platform video outage' },
        REGULAR_ADMIN
      );

      expect(attendanceAnomalyMapper.create).not.toHaveBeenCalled();
    });

    it('enqueues M2B_ANOMALY_REFUND_COLLAB with student/teacher names, schedule, mapped responsibility, and zero raw IDs', async () => {
      const { db } = createMockDbWithTx();
      const ts = makeTimeslot({
        id: 'ts_raw_001',
        studentProfileId: 'stu_001',
        currentTeacherId: 'tch_001',
        lessonDate: '2026-11-28',
        slotStartAt: '14:00',
        slotEndAt: '14:30',
      });
      const enqueueInTx = jest.fn().mockResolvedValue({ handle: 'h_anom' });
      const flushPostCommit = jest.fn().mockResolvedValue(undefined);
      const entityDisplayCacheService = {
        getStudentDisplayByIds: jest
          .fn()
          .mockResolvedValue(new Map([['stu_001', { id: 'stu_001', canonicalEnglishName: 'Alice', isTrial: false }]])),
        getTeacherDisplayByIds: jest
          .fn()
          .mockResolvedValue(new Map([['tch_001', { id: 'tch_001', displayName: 'Teacher Bob', accountId: 'acc_t1' }]])),
      };

      const svc = new AnomalyRefundService({
        db,
        timeslotMapper: {
          lockTimeslotForSettlement: jest.fn().mockResolvedValue(ts),
          acquireSettlementTsAdvisoryLock: jest.fn().mockResolvedValue(undefined),
          markCancelledAnomalyRollback: jest.fn().mockResolvedValue({ ...ts, status: 'CANCELLED' }),
          bulkInsertUnscheduled: jest.fn().mockResolvedValue([]),
        } as any,
        transferOrderItemMapper: {
          findActiveByTimeslotId: jest.fn().mockResolvedValue(null),
        } as any,
        teacherSalaryItemMapper: {
          findByTimeslotId: jest.fn().mockResolvedValue(null),
        } as any,
        substitutionTicketMapper: {
          findLatestByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        } as any,
        attendanceAnomalyMapper: { create: jest.fn().mockResolvedValue({}) } as any,
        operationRecordMapper: { append: jest.fn().mockResolvedValue({}) } as any,
        entityStateLogMapper: { append: jest.fn().mockResolvedValue({}) } as any,
        teacherProfileMapper: {
          findById: jest.fn().mockResolvedValue({ id: 'tch_001', monitorProfileId: 'mon_t1' }),
        } as any,
        monitorProfileMapper: {
          findById: jest.fn().mockResolvedValue({ id: 'mon_t1', accountId: 'acc_mon_t1' }),
        } as any,
        entityDisplayCacheService: entityDisplayCacheService as any,
        m4NotificationPort: {
          isReady: () => true,
          enqueueInTx,
          flushPostCommit,
        } as any,
      });

      const res = await svc.executeAnomalyRefund(
        { timeslotId: 'ts_raw_001', responsibility: 'TEACHER', reason: 'Teacher internet drop' },
        REGULAR_ADMIN
      );

      expect(enqueueInTx).toHaveBeenCalledTimes(1);
      const items = enqueueInTx.mock.calls[0][1] as Array<Record<string, any>>;
      expect(items).toHaveLength(1);
      expect(items[0].titleZh).not.toBe(items[0].titleEn);
      expect(items[0].bodyEn).toContain('Alice');
      expect(items[0].bodyEn).toContain('Teacher Bob');
      expect(items[0].bodyEn).toContain('2026-11-28');
      expect(items[0].bodyEn).toContain('14:00-14:30');
      expect(items[0].bodyEn).not.toContain('ts_raw_001');
      expect(items[0].bodyEn).not.toContain(res.replacementTimeslotId);
      expect(flushPostCommit).toHaveBeenCalledWith({ handle: 'h_anom' });
    });

    function buildRefundService(options: {
      remainingItems: { pointsSnapshot: number; poolSourceTag: string }[];
      markVoidedResult: { id: string; status: string } | null;
    }) {
      const { db } = createMockDbWithTx();
      const ts = makeTimeslot();
      const transferOrderMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'tr_1', status: 'DRAFT_PENDING_PAY' }),
        markVoided: jest.fn().mockResolvedValue(options.markVoidedResult),
        updateTotals: jest.fn().mockResolvedValue({}),
      } as any;
      const entityStateLogMapper = { append: jest.fn().mockResolvedValue({}) } as any;

      const svc = new AnomalyRefundService({
        db,
        timeslotMapper: {
          lockTimeslotForSettlement: jest.fn().mockResolvedValue(ts),
          acquireSettlementTsAdvisoryLock: jest.fn().mockResolvedValue(undefined),
          markCancelledAnomalyRollback: jest
            .fn()
            .mockResolvedValue({ ...ts, status: 'CANCELLED' }),
          bulkInsertUnscheduled: jest.fn().mockResolvedValue([]),
        } as any,
        transferOrderMapper,
        transferOrderItemMapper: {
          findActiveByTimeslotId: jest.fn().mockResolvedValue({
            item: { transferOrderId: 'tr_1' },
            orderStatus: 'DRAFT_PENDING_PAY',
          }),
          softReleaseByTimeslotId: jest.fn().mockResolvedValue({}),
          listActiveByOrderId: jest.fn().mockResolvedValue(options.remainingItems),
        } as any,
        teacherSalaryItemMapper: {
          findByTimeslotId: jest.fn().mockResolvedValue(null),
        } as any,
        substitutionTicketMapper: {
          findLatestByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        } as any,
        operationRecordMapper: { append: jest.fn().mockResolvedValue({}) } as any,
        entityStateLogMapper,
        teacherProfileMapper: { findById: jest.fn().mockResolvedValue(null) } as any,
      });

      const transferOrderLogs = () =>
        (entityStateLogMapper.append.mock.calls as any[])
          .map((call) => call[0])
          .filter((log) => log.entityType === 'TRANSFER_ORDER');

      return { svc, transferOrderMapper, transferOrderLogs };
    }

    it('appends exactly one TRANSFER_ORDER VOIDED log when anomaly refund auto-voids the draft', async () => {
      const { svc, transferOrderMapper, transferOrderLogs } = buildRefundService({
        remainingItems: [],
        markVoidedResult: { id: 'tr_1', status: 'VOIDED' },
      });

      const res = await svc.executeAnomalyRefund(
        { timeslotId: 'ts_001', responsibility: 'PLATFORM', reason: 'Platform video outage' },
        REGULAR_ADMIN
      );

      expect(res.draftTransferOrderVoided).toBe(true);
      expect(transferOrderMapper.markVoided).toHaveBeenCalledWith(
        'tr_1',
        'ALL_ITEMS_RELEASED_BY_ANOMALY_REFUND',
        expect.anything()
      );
      const logs = transferOrderLogs();
      expect(logs).toHaveLength(1);
      expect(logs[0]).toEqual(
        expect.objectContaining({
          entityType: 'TRANSFER_ORDER',
          entityId: 'tr_1',
          fromStatus: 'DRAFT_PENDING_PAY',
          toStatus: 'VOIDED',
          reason: 'ALL_ITEMS_RELEASED_BY_ANOMALY_REFUND',
          contextJson: {
            draftTransferOrderId: 'tr_1',
            timeslotId: 'ts_001',
            remainingItems: 0,
          },
        })
      );
    });

    it('keeps the draft active and writes no TRANSFER_ORDER log when remaining items exist', async () => {
      const { svc, transferOrderMapper, transferOrderLogs } = buildRefundService({
        remainingItems: [{ pointsSnapshot: 40, poolSourceTag: 'MONITOR_COLLECTED_DUE' }],
        markVoidedResult: { id: 'tr_1', status: 'VOIDED' },
      });

      const res = await svc.executeAnomalyRefund(
        { timeslotId: 'ts_001', responsibility: 'PLATFORM', reason: 'Platform video outage' },
        REGULAR_ADMIN
      );

      expect(res.draftTransferOrderVoided).toBe(false);
      expect(transferOrderMapper.markVoided).not.toHaveBeenCalled();
      expect(transferOrderMapper.updateTotals).toHaveBeenCalled();
      expect(transferOrderLogs()).toHaveLength(0);
    });

    it('does not mark voided or log when markVoided returns null for a concurrent state change', async () => {
      const { svc, transferOrderLogs } = buildRefundService({
        remainingItems: [],
        markVoidedResult: null,
      });

      const res = await svc.executeAnomalyRefund(
        { timeslotId: 'ts_001', responsibility: 'PLATFORM', reason: 'Platform video outage' },
        REGULAR_ADMIN
      );

      expect(res.draftTransferOrderVoided).toBe(false);
      expect(transferOrderLogs()).toHaveLength(0);
    });
  });

  describe('TransferCollectionService', () => {
    it('enforces PERMANENT_SUPER_ADMIN_ONLY on directReconcile, approve, and reject', async () => {
      const { db } = createMockDbWithTx();
      const svc = new TransferCollectionService({ db });

      await expect(svc.directReconcile('tr_1', REGULAR_ADMIN)).rejects.toMatchObject({
        errorCode: 'PERMANENT_SUPER_ADMIN_ONLY',
      });
      await expect(svc.approveTransferOrder('tr_1', REGULAR_ADMIN)).rejects.toMatchObject({
        errorCode: 'PERMANENT_SUPER_ADMIN_ONLY',
      });
      await expect(
        svc.rejectTransferOrder('tr_1', { reason: 'Blurry' }, REGULAR_ADMIN)
      ).rejects.toMatchObject({
        errorCode: 'PERMANENT_SUPER_ADMIN_ONLY',
      });
    });

    it('generates weekly drafts, tags PRE_POOLED_RECONCILE, and skips HANDOVER_FROZEN monitor', async () => {
      const { db } = createMockDbWithTx();
      const tsFrozen = makeTimeslot({ id: 'ts_f', holderAccountId: 'acc_frozen', totalPoints: 40 });
      const tsPooled = makeTimeslot({
        id: 'ts_p',
        holderAccountId: 'acc_super',
        handoverTransferOrderId: 'rh_prev',
        totalPoints: 50,
      });

      const transferOrderMapper = {
        findActiveResignationByHolder: jest.fn().mockResolvedValue({ id: 'rh_1' }),
        findActiveDraftByHolderAndWeek: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async (input) => ({
          ...input,
          status: 'DRAFT_PENDING_PAY',
          proofFileKeys: [],
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
      } as any;
      const transferOrderItemMapper = {
        findActiveByTimeslotId: jest.fn().mockResolvedValue(null),
        bulkInsert: jest.fn().mockResolvedValue([]),
      } as any;

      const svc = new TransferCollectionService({
        db,
        adminAccountMapper: {
          findPermanentPrimaryActive: jest.fn().mockResolvedValue({ accountId: 'acc_super' }),
        } as any,
        timeslotMapper: {
          findCompletedUnpackedForTransfer: jest.fn().mockResolvedValue([tsFrozen, tsPooled]),
          lockTimeslotForSettlement: jest
            .fn()
            .mockImplementation(async (id: string) => (id === 'ts_f' ? tsFrozen : tsPooled)),
        } as any,
        monitorProfileMapper: {
          findByAccountId: jest
            .fn()
            .mockImplementation(async (accId: string) =>
              accId === 'acc_frozen' ? { id: 'mp_f', status: 'HANDOVER_FROZEN' } : null
            ),
        } as any,
        transferOrderMapper,
        transferOrderItemMapper,
        entityStateLogMapper: { append: jest.fn().mockResolvedValue({}) } as any,
      });

      const res = await svc.generateWeeklyDrafts(new Date('2026-11-30T19:30:00.000Z')); // Mon Dec 1 03:30 UTC+8
      expect(res.skippedHolders).toContain('acc_frozen');
      expect(res.createdOrders).toHaveLength(1);
      expect(res.createdOrders[0].prePooledPoints).toBe(50);
      expect(res.createdOrders[0].cashDuePoints).toBe(0);
      expect(transferOrderItemMapper.bulkInsert).toHaveBeenCalledWith(
        [expect.objectContaining({ poolSourceTag: 'PRE_POOLED_RECONCILE', sourceRefNo: 'rh_prev' })],
        expect.anything()
      );
    });

    it('attributes weekly draft items to original funding students and resolves pre-pooled sourceRefNo', async () => {
      const { db } = createMockDbWithTx();
      const tsSwapped = makeTimeslot({
        id: 'ts_swapped',
        holderAccountId: 'acc_mon1',
        orderId: 'ord_swapped',
        studentProfileId: 'stu_original',
        actualStudentProfileId: 'stu_actual',
        totalPoints: 40,
      });
      const tsHandover = makeTimeslot({
        id: 'ts_handover',
        holderAccountId: 'acc_super',
        orderId: 'ord_handover',
        studentProfileId: 'stu_handover_original',
        actualStudentProfileId: 'stu_handover_actual',
        handoverTransferOrderId: 'rh_prev',
        totalPoints: 50,
      });
      const tsPermAdmin = makeTimeslot({
        id: 'ts_perm_admin',
        holderAccountId: 'acc_super',
        orderId: 'ord_admin',
        studentProfileId: 'stu_admin_original',
        actualStudentProfileId: 'stu_admin_actual',
        handoverTransferOrderId: null,
        totalPoints: 60,
      });
      const candidates = [tsSwapped, tsHandover, tsPermAdmin];
      const byId = new Map(candidates.map((slot) => [slot.id, slot]));
      const transferOrderItemMapper = {
        findActiveByTimeslotId: jest.fn().mockResolvedValue(null),
        bulkInsert: jest.fn().mockResolvedValue([]),
      } as any;

      const svc = new TransferCollectionService({
        db,
        adminAccountMapper: {
          findPermanentPrimaryActive: jest.fn().mockResolvedValue({ accountId: 'acc_super' }),
        } as any,
        timeslotMapper: {
          findCompletedUnpackedForTransfer: jest.fn().mockResolvedValue(candidates),
          lockTimeslotForSettlement: jest
            .fn()
            .mockImplementation(async (id: string) => byId.get(id)),
        } as any,
        monitorProfileMapper: { findByAccountId: jest.fn().mockResolvedValue(null) } as any,
        transferOrderMapper: {
          findActiveResignationByHolder: jest.fn().mockResolvedValue(null),
          findActiveDraftByHolderAndWeek: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockImplementation(async (input) => ({
            ...input,
            status: 'DRAFT_PENDING_PAY',
            proofFileKeys: [],
            createdAt: new Date(),
            updatedAt: new Date(),
          })),
        } as any,
        transferOrderItemMapper,
        entityStateLogMapper: { append: jest.fn().mockResolvedValue({}) } as any,
      });

      await svc.generateWeeklyDrafts(new Date('2026-11-30T19:30:00.000Z'));

      const insertedItems = (transferOrderItemMapper.bulkInsert.mock.calls as any[]).flatMap(
        (call) => call[0]
      );

      const swappedItem = insertedItems.find((item) => item.timeslotId === 'ts_swapped');
      expect(swappedItem.studentProfileId).toBe('stu_original');
      expect(swappedItem.studentProfileId).not.toBe('stu_actual');
      expect(swappedItem.poolSourceTag).toBe('MONITOR_COLLECTED_DUE');
      expect(swappedItem.sourceRefNo).toBeNull();

      const handoverItem = insertedItems.find((item) => item.timeslotId === 'ts_handover');
      expect(handoverItem.studentProfileId).toBe('stu_handover_original');
      expect(handoverItem.poolSourceTag).toBe('PRE_POOLED_RECONCILE');
      expect(handoverItem.sourceRefNo).toBe('rh_prev');

      const permAdminItem = insertedItems.find((item) => item.timeslotId === 'ts_perm_admin');
      expect(permAdminItem.studentProfileId).toBe('stu_admin_original');
      expect(permAdminItem.poolSourceTag).toBe('PRE_POOLED_RECONCILE');
      expect(permAdminItem.sourceRefNo).toBe('ORD-ord_admin');
    });

    it('attributes resignation handover items to original funding students', async () => {
      const { db } = createMockDbWithTx();
      const ts = makeTimeslot({
        id: 'ts_resign',
        holderAccountId: 'acc_mon1',
        studentProfileId: 'stu_original',
        actualStudentProfileId: 'stu_actual',
        totalPoints: 40,
      });
      const bulkInsert = jest.fn().mockResolvedValue([]);

      const svc = new TransferCollectionService({
        db,
        monitorProfileMapper: {
          findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'mp_1', accountId: 'acc_mon1' }),
        } as any,
        transferOrderMapper: {
          hasPendingConfirmByHolder: jest.fn().mockResolvedValue(false),
          listActiveDraftsByHolder: jest.fn().mockResolvedValue([]),
          create: jest.fn().mockImplementation(async (input) => ({
            ...input,
            status: 'DRAFT_PENDING_PAY',
            proofFileKeys: [],
            createdAt: new Date(),
            updatedAt: new Date(),
          })),
        } as any,
        timeslotMapper: {
          findResignationPackableByHolder: jest.fn().mockResolvedValue([ts]),
          lockTimeslotForSettlement: jest.fn().mockResolvedValue(ts),
        } as any,
        transferOrderItemMapper: { bulkInsert } as any,
        entityStateLogMapper: { append: jest.fn().mockResolvedValue({}) } as any,
      });

      await svc.createResignationHandover({ monitorId: 'mp_1' }, MONITOR_ACTOR);

      expect(bulkInsert).toHaveBeenCalledWith(
        [expect.objectContaining({ timeslotId: 'ts_resign', studentProfileId: 'stu_original' })],
        expect.anything()
      );
      const insertedItem = (bulkInsert.mock.calls[0] as any[])[0][0];
      expect(insertedItem.studentProfileId).not.toBe('stu_actual');
    });

    it('blocks resignation handover creation on pending course orders and active renewal holds', async () => {
      const { db } = createMockDbWithTx();
      const monitorProfileMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'mp_1', accountId: 'acc_mon1' }),
      } as any;
      const baseDeps = {
        db,
        monitorProfileMapper,
        transferOrderMapper: {
          hasPendingConfirmByHolder: jest.fn().mockResolvedValue(false),
        } as any,
      };

      const pendingCourseSvc = new TransferCollectionService({
        ...baseDeps,
        courseOrderMapper: { countPendingByHolder: jest.fn().mockResolvedValue(2) } as any,
      });
      await expect(
        pendingCourseSvc.createResignationHandover({ monitorId: 'mp_1' }, MONITOR_ACTOR)
      ).rejects.toMatchObject({ errorCode: 'RESIGNATION_PENDING_COURSE_ORDER' });

      const renewalHoldSvc = new TransferCollectionService({
        ...baseDeps,
        courseOrderMapper: { countPendingByHolder: jest.fn().mockResolvedValue(0) } as any,
        teacherSlotOccupancyMapper: {
          hasHoldsByHolderAccount: jest.fn().mockResolvedValue(true),
        } as any,
      });
      await expect(
        renewalHoldSvc.createResignationHandover({ monitorId: 'mp_1' }, MONITOR_ACTOR)
      ).rejects.toMatchObject({ errorCode: 'RESIGNATION_ACTIVE_RENEWAL_HOLD' });

      const pendingTransferSvc = new TransferCollectionService({
        db,
        monitorProfileMapper,
        transferOrderMapper: {
          hasPendingConfirmByHolder: jest.fn().mockResolvedValue(true),
        } as any,
      });
      await expect(
        pendingTransferSvc.createResignationHandover({ monitorId: 'mp_1' }, MONITOR_ACTOR)
      ).rejects.toMatchObject({ errorCode: 'RESIGNATION_PENDING_ORDER_EXISTS' });
    });

    it('aggregates resignation handover preview counts, points, and blockers for admins', async () => {
      const { db } = createMockDbWithTx();
      const monitorProfileMapper = {
        findByAccountId: jest.fn().mockResolvedValue({ id: 'mp_1', accountId: 'acc_mon1' }),
      } as any;
      const svc = new TransferCollectionService({
        db,
        monitorProfileMapper,
        timeslotMapper: {
          findResignationPackableByHolder: jest.fn().mockResolvedValue([
            makeTimeslot({ id: 'ts_u1', status: 'UNSCHEDULED', totalPoints: 20 }),
            makeTimeslot({ id: 'ts_u2', status: 'UNSCHEDULED', totalPoints: 30 }),
            makeTimeslot({ id: 'ts_s1', status: 'SCHEDULED', totalPoints: 40 }),
            makeTimeslot({ id: 'ts_c1', status: 'COMPLETED', totalPoints: 50 }),
          ]),
        } as any,
        transferOrderMapper: {
          countPendingConfirmByHolder: jest.fn().mockResolvedValue(1),
        } as any,
        courseOrderMapper: { countPendingByHolder: jest.fn().mockResolvedValue(2) } as any,
      });

      const preview = await svc.getResignationHandoverPreview('acc_mon1', PERMANENT_ADMIN);
      expect(preview).toEqual({
        unscheduledCount: 2,
        unscheduledPoints: 50,
        scheduledCount: 1,
        scheduledPoints: 40,
        completedUnpackedCount: 1,
        completedUnpackedPoints: 50,
        blockingPendingTransferCount: 1,
        blockingPendingOrderCount: 2,
      });
    });

    it('rejects non-admin preview with 403 and unknown monitors with 404', async () => {
      const { db } = createMockDbWithTx();
      const monitorProfileMapper = {
        findByAccountId: jest.fn().mockResolvedValue(null),
      } as any;
      const svc = new TransferCollectionService({ db, monitorProfileMapper });

      await expect(
        svc.getResignationHandoverPreview('acc_mon1', MONITOR_ACTOR)
      ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });

      await expect(
        svc.getResignationHandoverPreview('acc_missing', PERMANENT_ADMIN)
      ).rejects.toMatchObject({ statusCode: 404, errorCode: 'MONITOR_NOT_FOUND' });
    });

    it('approves RESIGNATION_HANDOVER and rebinds holder_account_id + handover_transfer_order_id', async () => {
      const { db } = createMockDbWithTx();
      const order: TransferOrderRecord = {
        id: 'rh_1',
        orderNo: 'RH-001',
        orderType: 'RESIGNATION_HANDOVER',
        holderAccountId: 'acc_mon1',
        weekStartDate: null,
        weekEndDate: null,
        status: 'PENDING_CONFIRM',
        totalPoints: 80,
        prePooledPoints: 0,
        cashDuePoints: 80,
        totalSlotCount: 2,
        proofFileKeys: ['s3/proof.png'],
        proxySubmittedBy: null,
        proxyNote: null,
        rejectReason: null,
        voidReason: null,
        approvedBy: null,
        approvedAt: null,
        dueAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const timeslotMapper = {
        findByIds: jest.fn().mockResolvedValue([
          makeTimeslot({ id: 'ts_1', status: 'UNSCHEDULED' }),
          makeTimeslot({ id: 'ts_2', status: 'SCHEDULED' }),
          makeTimeslot({ id: 'ts_3', status: 'COMPLETED' }),
        ]),
        rebindHolderAndHandoverOrder: jest.fn().mockResolvedValue(2),
      } as any;
      const transferOrderItemMapper = {
        listActiveByOrderId: jest
          .fn()
          .mockResolvedValue([{ timeslotId: 'ts_1' }, { timeslotId: 'ts_2' }, { timeslotId: 'ts_3' }]),
        softReleaseByOrderAndTimeslotIds: jest.fn().mockResolvedValue([]),
      } as any;

      const svc = new TransferCollectionService({
        db,
        transferOrderMapper: {
          findByIdForUpdate: jest.fn().mockResolvedValue(order),
          markCompletedDeposited: jest
            .fn()
            .mockResolvedValue({ ...order, status: 'COMPLETED_DEPOSITED' }),
        } as any,
        transferOrderItemMapper,
        adminAccountMapper: {
          findPermanentPrimaryActive: jest.fn().mockResolvedValue({ accountId: 'acc_super' }),
        } as any,
        timeslotMapper,
        entityStateLogMapper: { append: jest.fn().mockResolvedValue({}) } as any,
      });

      const approved = await svc.approveTransferOrder('rh_1', PERMANENT_ADMIN);
      expect(approved.status).toBe('COMPLETED_DEPOSITED');
      expect(timeslotMapper.rebindHolderAndHandoverOrder).toHaveBeenCalledWith(
        ['ts_1', 'ts_2'],
        'acc_super',
        'rh_1',
        expect.anything()
      );
      expect(transferOrderItemMapper.softReleaseByOrderAndTimeslotIds).toHaveBeenCalledWith(
        'rh_1',
        ['ts_1', 'ts_2'],
        'HANDOVER_REBOUND',
        expect.anything()
      );
    });

    it('uses includeInactive detail view for RESIGNATION_HANDOVER and VOIDED orders', async () => {
      const { db } = createMockDbWithTx();
      const handoverOrder = {
        id: 'rh_1',
        orderNo: 'RH-1',
        orderType: 'RESIGNATION_HANDOVER',
        holderAccountId: 'acc_mon1',
        status: 'COMPLETED_DEPOSITED',
        approvedBy: null,
      };
      const transferOrderItemMapper = {
        listDetailedByOrderId: jest.fn(async (_orderId: string, includeInactive: boolean) =>
          includeInactive
            ? [
                { timeslotId: 'ts_1', isActiveBinding: false, releasedReason: 'HANDOVER_REBOUND', parentAccountId: null },
                { timeslotId: 'ts_3', isActiveBinding: true, releasedReason: null, parentAccountId: null },
              ]
            : [{ timeslotId: 'ts_3', isActiveBinding: true, releasedReason: null, parentAccountId: null }]
        ),
      } as any;
      const systemConfigService = { getCorporateBankInfo: jest.fn().mockResolvedValue(null) } as any;
      const findById = jest.fn().mockResolvedValue(handoverOrder);

      const svc = new TransferCollectionService({
        db,
        transferOrderMapper: { findById } as any,
        transferOrderItemMapper,
        systemConfigService,
      });

      const detail = await svc.getTransferOrderDetail('rh_1', PERMANENT_ADMIN);
      expect(transferOrderItemMapper.listDetailedByOrderId).toHaveBeenCalledWith('rh_1', true);
      expect(detail.items).toHaveLength(2);
      expect(detail.corporateBankInfo).toBeNull();

      findById.mockResolvedValueOnce({
        ...handoverOrder,
        id: 'tr_void',
        orderType: 'WEEKLY',
        status: 'VOIDED',
      });
      await svc.getTransferOrderDetail('tr_void', PERMANENT_ADMIN);
      expect(transferOrderItemMapper.listDetailedByOrderId).toHaveBeenLastCalledWith('tr_void', true);
    });

    it('returns active-only detail items with parent, approver, and corporate bank enrichment', async () => {
      const { db } = createMockDbWithTx();
      const weeklyOrder = {
        id: 'tr_weekly',
        orderNo: 'TR-1',
        orderType: 'WEEKLY',
        holderAccountId: 'acc_mon1',
        status: 'COMPLETED_DEPOSITED',
        approvedBy: 'acc_admin2',
      };
      const transferOrderItemMapper = {
        listDetailedByOrderId: jest.fn().mockResolvedValue([
          {
            timeslotId: 'ts_1',
            isActiveBinding: true,
            releasedReason: null,
            parentAccountId: 'acc_parent1',
            studentCanonicalName: 'Alice',
            actualStudentCanonicalName: 'Bob',
            teacherPriceTierPoints: 40,
            isSubstitute: true,
            originalTeacherName: 'Teacher Orig',
            className: 'Group A',
            classDissolved: false,
          },
        ]),
      } as any;
      const systemConfigService = {
        getCorporateBankInfo: jest.fn().mockResolvedValue({
          accountName: 'Dream Education',
          bankName: 'Bank of China',
          accountNumber: '0000000000000000',
          remark: 'Dev seed',
        }),
      } as any;

      const svc = new TransferCollectionService({
        db,
        transferOrderMapper: { findById: jest.fn().mockResolvedValue(weeklyOrder) } as any,
        transferOrderItemMapper,
        adminAccountMapper: {
          findByAccountId: jest.fn().mockResolvedValue({ displayName: 'Admin Two' }),
        } as any,
        authAccountPort: {
          findByIds: jest.fn().mockResolvedValue(
            new Map([['acc_parent1', { id: 'acc_parent1', nickname: 'Parent Nick' }]])
          ),
        } as any,
        systemConfigService,
      });

      const detail = await svc.getTransferOrderDetail('tr_weekly', PERMANENT_ADMIN);
      expect(transferOrderItemMapper.listDetailedByOrderId).toHaveBeenCalledWith('tr_weekly', false);
      expect(detail.items[0].payingParentName).toBe('Parent Nick');
      expect(detail.items[0]).not.toHaveProperty('parentAccountId');
      expect(detail.items[0].studentCanonicalName).toBe('Alice');
      expect(detail.items[0].actualStudentCanonicalName).toBe('Bob');
      expect(detail.items[0].teacherPriceTierPoints).toBe(40);
      expect(detail.items[0].isSubstitute).toBe(true);
      expect(detail.items[0].originalTeacherName).toBe('Teacher Orig');
      expect(detail.items[0].className).toBe('Group A');
      expect(detail.items[0].classDissolved).toBe(false);
      expect(detail.approvedByName).toBe('Admin Two');
      expect(detail.corporateBankInfo).toEqual({
        accountName: 'Dream Education',
        bankName: 'Bank of China',
        accountNumber: '0000000000000000',
        remark: 'Dev seed',
      });
      expect(detail.order.status).toBe('COMPLETED_DEPOSITED');
    });

    it('batch-resolves studentCanonicalName, actualStudentCanonicalName, and originalTeacherName via EntityDisplayCacheService without petName', async () => {
      const { db } = createMockDbWithTx();
      const weeklyOrder = {
        id: 'tr_cache',
        orderNo: 'TR-CACHE',
        orderType: 'WEEKLY',
        holderAccountId: 'acc_mon1',
        status: 'PENDING_CONFIRM',
        approvedBy: null,
      };
      const transferOrderItemMapper = {
        listDetailedByOrderId: jest.fn().mockResolvedValue([
          {
            timeslotId: 'ts_1',
            isActiveBinding: true,
            releasedReason: null,
            studentProfileId: 'stu_1',
            parentAccountId: 'acc_parent1',
            originalStudentProfileId: 'stu_1',
            actualStudentProfileId: 'stu_2',
            originalTeacherId: 'tch_orig',
            studentCanonicalName: '',
            actualStudentCanonicalName: '',
            teacherPriceTierPoints: 40,
            isSubstitute: true,
            originalTeacherName: null,
            className: null,
            classDissolved: false,
          },
          {
            timeslotId: 'ts_2',
            isActiveBinding: true,
            releasedReason: null,
            studentProfileId: 'stu_1',
            parentAccountId: null,
            originalStudentProfileId: 'stu_1',
            actualStudentProfileId: 'stu_missing',
            originalTeacherId: null,
            studentCanonicalName: '',
            actualStudentCanonicalName: '',
            teacherPriceTierPoints: 40,
            isSubstitute: false,
            originalTeacherName: null,
            className: null,
            classDissolved: false,
          },
        ]),
      } as any;
      const getStudentDisplayByIds = jest.fn().mockResolvedValue(
        new Map([
          ['stu_1', { id: 'stu_1', canonicalEnglishName: 'Alice', isTrial: false }],
          ['stu_2', { id: 'stu_2', canonicalEnglishName: 'Bob', isTrial: false }],
        ])
      );
      const getStudentParentDisplayByIds = jest.fn();
      const getTeacherDisplayByIds = jest.fn().mockResolvedValue(
        new Map([
          [
            'tch_orig',
            {
              id: 'tch_orig',
              displayName: 'Teacher Orig',
              accountId: 'acc_tch_orig',
              monitorProfileId: 'mon_1',
            },
          ],
        ])
      );
      const entityDisplayCacheService = {
        getStudentDisplayByIds,
        getStudentParentDisplayByIds,
        getTeacherDisplayByIds,
      } as any;

      const svc = new TransferCollectionService({
        db,
        transferOrderMapper: { findById: jest.fn().mockResolvedValue(weeklyOrder) } as any,
        transferOrderItemMapper,
        entityDisplayCacheService,
        systemConfigService: { getCorporateBankInfo: jest.fn().mockResolvedValue(null) } as any,
      });

      const detail = await svc.getTransferOrderDetail('tr_cache', PERMANENT_ADMIN);
      expect(getStudentDisplayByIds).toHaveBeenCalledWith(['stu_1', 'stu_2', 'stu_missing']);
      expect(getStudentParentDisplayByIds).not.toHaveBeenCalled();
      expect(getTeacherDisplayByIds).toHaveBeenCalledWith(['tch_orig']);

      expect(detail.items[0].studentCanonicalName).toBe('Alice');
      expect(detail.items[0].actualStudentCanonicalName).toBe('Bob');
      expect(detail.items[0].originalTeacherName).toBe('Teacher Orig');
      expect(detail.items[0]).not.toHaveProperty('parentAccountId');
      expect(detail.items[0]).not.toHaveProperty('originalStudentProfileId');
      expect(detail.items[0]).not.toHaveProperty('actualStudentProfileId');
      expect(detail.items[0]).not.toHaveProperty('originalTeacherId');

      expect(detail.items[1].studentCanonicalName).toBe('Alice');
      expect(detail.items[1].actualStudentCanonicalName).toBe('Alice');
      expect(detail.items[1].originalTeacherName).toBeNull();
    });

    it('falls back cleanly to empty strings and null when EntityDisplayCacheService is omitted', async () => {
      const { db } = createMockDbWithTx();
      const weeklyOrder = {
        id: 'tr_nocache',
        orderNo: 'TR-NOCACHE',
        orderType: 'WEEKLY',
        holderAccountId: 'acc_mon1',
        status: 'DRAFT_WAIT_PROOF',
        approvedBy: null,
      };
      const transferOrderItemMapper = {
        listDetailedByOrderId: jest.fn().mockResolvedValue([
          {
            timeslotId: 'ts_1',
            isActiveBinding: true,
            releasedReason: null,
            studentProfileId: 'stu_1',
            parentAccountId: null,
            originalStudentProfileId: 'stu_1',
            actualStudentProfileId: 'stu_2',
            originalTeacherId: 'tch_orig',
            studentCanonicalName: '',
            actualStudentCanonicalName: '',
            teacherPriceTierPoints: 40,
            isSubstitute: false,
            originalTeacherName: null,
            className: null,
            classDissolved: false,
          },
        ]),
      } as any;

      const svc = new TransferCollectionService({
        db,
        transferOrderMapper: { findById: jest.fn().mockResolvedValue(weeklyOrder) } as any,
        transferOrderItemMapper,
        systemConfigService: { getCorporateBankInfo: jest.fn().mockResolvedValue(null) } as any,
      });

      const detail = await svc.getTransferOrderDetail('tr_nocache', PERMANENT_ADMIN);
      expect(detail.items[0].studentCanonicalName).toBe('');
      expect(detail.items[0].actualStudentCanonicalName).toBe('');
      expect(detail.items[0].originalTeacherName).toBeNull();
      expect(detail.items[0]).not.toHaveProperty('originalStudentProfileId');
      expect(detail.items[0]).not.toHaveProperty('actualStudentProfileId');
      expect(detail.items[0]).not.toHaveProperty('originalTeacherId');
    });

    it('rejects non-holder proxy submit on regular WEEKLY orders and requires proxyNote for RESIGNATION_HANDOVER', async () => {
      const { db } = createMockDbWithTx();
      const weeklyOrder = {
        id: 'tr_weekly',
        orderNo: 'TR-1',
        orderType: 'WEEKLY',
        holderAccountId: 'acc_mon1',
        status: 'DRAFT_PENDING_PAY',
        cashDuePoints: 50,
      };
      const handoverOrder = {
        ...weeklyOrder,
        id: 'rh_1',
        orderNo: 'RH-1',
        orderType: 'RESIGNATION_HANDOVER',
      };
      const findByIdForUpdate = jest.fn();
      const submitProof = jest.fn().mockResolvedValue({ ...handoverOrder, status: 'PENDING_CONFIRM' });

      const svc = new TransferCollectionService({
        db,
        transferOrderMapper: {
          findByIdForUpdate,
          submitProof,
        } as any,
        entityStateLogMapper: { append: jest.fn().mockResolvedValue({}) } as any,
      });

      findByIdForUpdate.mockResolvedValueOnce(weeklyOrder);
      await expect(
        svc.submitProof('tr_weekly', { proofFileKeys: ['k1'], proxyNote: 'Admin proxy' }, REGULAR_ADMIN)
      ).rejects.toMatchObject({ statusCode: 403, errorCode: 'PROXY_SUBMIT_ONLY_RESIGNATION' });

      findByIdForUpdate.mockResolvedValueOnce(handoverOrder);
      await expect(
        svc.submitProof('rh_1', { proofFileKeys: ['k1'], proxyNote: '   ' }, REGULAR_ADMIN)
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'PROXY_NOTE_REQUIRED' });

      findByIdForUpdate.mockResolvedValueOnce(handoverOrder);
      const res = await svc.submitProof(
        'rh_1',
        { proofFileKeys: ['k1'], proxyNote: 'Monitor resigned, admin proxy submit' },
        REGULAR_ADMIN
      );
      expect(res.status).toBe('PENDING_CONFIRM');
      expect(submitProof).toHaveBeenCalledTimes(1);
    });

    it('directReconcile succeeds for zero-cash draft and rejects non-zero cash or invalid state', async () => {
      const { db } = createMockDbWithTx();
      const findByIdForUpdate = jest.fn();
      const markCompletedDeposited = jest.fn().mockResolvedValue({
        id: 'tr_zero',
        status: 'COMPLETED_DEPOSITED',
      });
      const appendLog = jest.fn().mockResolvedValue({});

      const svc = new TransferCollectionService({
        db,
        transferOrderMapper: { findByIdForUpdate, markCompletedDeposited } as any,
        entityStateLogMapper: { append: appendLog } as any,
      });

      await expect(
        svc.directReconcile('tr_zero', REGULAR_ADMIN)
      ).rejects.toMatchObject({ statusCode: 403 });

      findByIdForUpdate.mockResolvedValueOnce(null);
      await expect(
        svc.directReconcile('tr_missing', PERMANENT_ADMIN)
      ).rejects.toMatchObject({ statusCode: 404, errorCode: 'TRANSFER_ORDER_NOT_FOUND' });

      findByIdForUpdate.mockResolvedValueOnce({
        id: 'tr_paid',
        status: 'COMPLETED_DEPOSITED',
        cashDuePoints: 0,
      });
      await expect(
        svc.directReconcile('tr_paid', PERMANENT_ADMIN)
      ).rejects.toMatchObject({ statusCode: 409, errorCode: 'INVALID_TRANSFER_ORDER_STATE' });

      findByIdForUpdate.mockResolvedValueOnce({
        id: 'tr_cash',
        status: 'DRAFT_PENDING_PAY',
        cashDuePoints: 30,
      });
      await expect(
        svc.directReconcile('tr_cash', PERMANENT_ADMIN)
      ).rejects.toMatchObject({ statusCode: 409, errorCode: 'TRANSFER_PROOF_REQUIRED' });

      findByIdForUpdate.mockResolvedValueOnce({
        id: 'tr_zero',
        status: 'DRAFT_PENDING_PAY',
        cashDuePoints: 0,
      });
      const res = await svc.directReconcile('tr_zero', PERMANENT_ADMIN, 'trc_1');
      expect(res.status).toBe('COMPLETED_DEPOSITED');
      expect(markCompletedDeposited).toHaveBeenCalledWith(
        'tr_zero',
        PERMANENT_ADMIN.accountId,
        ['DRAFT_PENDING_PAY'],
        expect.anything()
      );
      expect(appendLog).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'TRANSFER_ORDER',
          toStatus: 'COMPLETED_DEPOSITED',
          reason: 'DIRECT_RECONCILE_PRE_POOLED',
        }),
        expect.anything()
      );
    });

    it('rejectTransferOrder reverts PENDING_CONFIRM to DRAFT_PENDING_PAY and enqueues M4 notification', async () => {
      const { db } = createMockDbWithTx();
      const findByIdForUpdate = jest.fn();
      const rejectToDraft = jest.fn().mockResolvedValue({
        id: 'tr_pend',
        orderNo: 'TR-99',
        holderAccountId: 'acc_mon1',
        status: 'DRAFT_PENDING_PAY',
      });
      const appendLog = jest.fn().mockResolvedValue({});
      const enqueueInTx = jest.fn().mockResolvedValue({ handle: 'h_rej' });
      const flushPostCommit = jest.fn().mockResolvedValue(undefined);

      const svc = new TransferCollectionService({
        db,
        transferOrderMapper: { findByIdForUpdate, rejectToDraft } as any,
        entityStateLogMapper: { append: appendLog } as any,
        m4NotificationPort: {
          isReady: () => true,
          enqueueInTx,
          flushPostCommit,
        } as any,
      });

      findByIdForUpdate.mockResolvedValueOnce({
        id: 'tr_draft',
        status: 'DRAFT_PENDING_PAY',
      });
      await expect(
        svc.rejectTransferOrder('tr_draft', { reason: 'Wrong amount' }, PERMANENT_ADMIN)
      ).rejects.toMatchObject({ statusCode: 409, errorCode: 'INVALID_TRANSFER_ORDER_STATE' });

      findByIdForUpdate.mockResolvedValueOnce({
        id: 'tr_pend',
        orderNo: 'TR-99',
        holderAccountId: 'acc_mon1',
        weekStartDate: '2026-11-23',
        weekEndDate: '2026-11-29',
        totalPoints: 200,
        cashDuePoints: 150,
        status: 'PENDING_CONFIRM',
      });
      const updated = await svc.rejectTransferOrder(
        'tr_pend',
        { reason: 'Blurry receipt' },
        PERMANENT_ADMIN,
        'trc_rej'
      );
      expect(updated.status).toBe('DRAFT_PENDING_PAY');
      expect(rejectToDraft).toHaveBeenCalledWith('tr_pend', 'Blurry receipt', expect.anything());
      expect(enqueueInTx).toHaveBeenCalledTimes(1);
      const rejItems = enqueueInTx.mock.calls[0][1] as Array<Record<string, any>>;
      expect(rejItems[0].titleZh).not.toBe(rejItems[0].titleEn);
      expect(rejItems[0].bodyEn).toContain('TR-99');
      expect(rejItems[0].bodyEn).toContain('Blurry receipt');
      expect(rejItems[0].bodyEn).toContain('2026-W48');
      expect(flushPostCommit).toHaveBeenCalledWith({ handle: 'h_rej' });
    });

    it('voidDraft enforces holder/role ownership, releases active items, and rejects non-draft states', async () => {
      const { db } = createMockDbWithTx();
      const findByIdForUpdate = jest.fn();
      const markVoided = jest.fn().mockResolvedValue({
        id: 'tr_v1',
        status: 'VOIDED',
      });
      const softReleaseByOrderId = jest.fn().mockResolvedValue(2);
      const appendLog = jest.fn().mockResolvedValue({});

      const svc = new TransferCollectionService({
        db,
        transferOrderMapper: { findByIdForUpdate, markVoided } as any,
        transferOrderItemMapper: { softReleaseByOrderId } as any,
        entityStateLogMapper: { append: appendLog } as any,
      });

      await expect(
        svc.voidDraft('tr_v1', { reason: 'Duplicate' }, TEACHER_ACTOR)
      ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });

      findByIdForUpdate.mockResolvedValueOnce({
        id: 'tr_v1',
        holderAccountId: 'acc_other_mon',
        status: 'DRAFT_PENDING_PAY',
      });
      await expect(
        svc.voidDraft('tr_v1', { reason: 'Duplicate' }, {
          accountId: 'acc_mon1',
          role: 'MONITOR',
          isPermanentSuperAdmin: false,
        })
      ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });

      findByIdForUpdate.mockResolvedValueOnce({
        id: 'tr_v1',
        holderAccountId: 'acc_mon1',
        status: 'PENDING_CONFIRM',
      });
      await expect(
        svc.voidDraft('tr_v1', { reason: 'Duplicate' }, PERMANENT_ADMIN)
      ).rejects.toMatchObject({ statusCode: 409, errorCode: 'INVALID_TRANSFER_ORDER_STATE' });

      findByIdForUpdate.mockResolvedValueOnce({
        id: 'tr_v1',
        holderAccountId: 'acc_mon1',
        status: 'DRAFT_PENDING_PAY',
      });
      const res = await svc.voidDraft(
        'tr_v1',
        { reason: 'Manual rebuild' },
        { accountId: 'acc_mon1', role: 'MONITOR', isPermanentSuperAdmin: false }
      );
      expect(res.status).toBe('VOIDED');
      expect(softReleaseByOrderId).toHaveBeenCalledWith('tr_v1', 'DRAFT_VOIDED', expect.anything());
      expect(appendLog).toHaveBeenCalledWith(
        expect.objectContaining({
          toStatus: 'VOIDED',
          reason: 'Manual rebuild',
        }),
        expect.anything()
      );
    });
  });

  describe('TeacherSalaryService', () => {
    it('counts GROUP lessons accurately and creates 0-lesson fallback report for irregular anomalies', async () => {
      const { db } = createMockDbWithTx();
      const groupSlot = makeTimeslot({
        id: 'ts_grp1',
        slotKind: 'GROUP',
        classId: 'cls_1',
        originalTeacherId: 'tch_1',
        currentTeacherId: 'tch_1',
        extraPrepFeePoints: 10,
      });
      const subGroupSlot = makeTimeslot({
        id: 'ts_grp_sub',
        slotKind: 'GROUP',
        classId: 'cls_1',
        originalTeacherId: 'tch_2',
        currentTeacherId: 'tch_1',
      });

      const teacherSalaryReportMapper = {
        findByTeacherAndWeek: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async (input) => ({
          ...input,
          status: 'DRAFT_REVIEW',
          manual1v1RatePoints: null,
          manualGroupRatePoints: null,
          trialTotalPoints: null,
          proofFileKey: null,
          payoutNote: null,
          warningMessage: null,
          paidBy: null,
          paidAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
      } as any;

      const teacherSalaryItemMapper = {
        findByTimeslotId: jest.fn().mockResolvedValue(null),
        bulkInsert: jest.fn().mockResolvedValue([]),
      } as any;

      const svc = new TeacherSalaryService({
        db,
        timeslotMapper: {
          findCompletedForSalaryWeek: jest.fn().mockResolvedValue([groupSlot, subGroupSlot]),
          lockTimeslotForSettlement: jest
            .fn()
            .mockImplementation(async (id: string) => (id === 'ts_grp1' ? groupSlot : subGroupSlot)),
        } as any,
        teacherSalaryItemMapper,
        studentProfileMapper: {
          findNamesByIds: jest.fn().mockResolvedValue(new Map()),
        } as any,
        classMapper: {
          findByIds: jest.fn().mockResolvedValue(new Map([['cls_1', { id: 'cls_1', name: 'Phonics A' }]])),
        } as any,
        attendanceAnomalyMapper: {
          list: jest.fn().mockResolvedValue([
            {
              id: 'anom_1',
              teacherId: 'tch_zero',
              anomalyType: 'TEACHER_ABSENT',
              isIrregularCounted: true,
            },
          ]),
        } as any,
        teacherSalaryReportMapper,
        entityStateLogMapper: { append: jest.fn().mockResolvedValue({}) } as any,
      });

      const res = await svc.generateWeeklyReports(new Date('2026-11-30T19:00:00.000Z')); // Mon Dec 1 03:00 UTC+8
      expect(res.createdReports).toHaveLength(2);
      expect(teacherSalaryItemMapper.bulkInsert).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            timeslotId: 'ts_grp1',
            className: 'Phonics A',
            studentEnglishName: null,
          }),
        ]),
        expect.anything()
      );

      const tch1Report = res.createdReports.find((r) => r.teacherId === 'tch_1')!;
      expect(tch1Report.groupRegularCount).toBe(1);
      expect(tch1Report.subGroupCount).toBe(1);
      expect(tch1Report.subCoverCount).toBe(1);
      expect(tch1Report.extraPrepFeeCount).toBe(1);
      expect(tch1Report.actualAttendanceTotalCount).toBe(2);
      expect(tch1Report.reportNo).toBe('tch_1-2026-W48');

      const tchZeroReport = res.createdReports.find((r) => r.teacherId === 'tch_zero')!;
      expect(tchZeroReport.actualAttendanceTotalCount).toBe(0);
      expect(tchZeroReport.hasIrregularWarning).toBe(true);
      expect(tchZeroReport.reportNo).toBe('tch_zero-2026-W48');
    });

    function buildGenerationService(options: {
      slots: TimeslotRecord[];
      anomalies: Record<string, unknown>[];
      teacherAccounts: Record<string, string | null>;
      notificationReady?: boolean;
    }) {
      const { db } = createMockDbWithTx();
      const teacherSalaryReportMapper = {
        findByTeacherAndWeek: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async (input: Record<string, unknown>) => ({
          ...input,
          status: 'DRAFT_REVIEW',
          manual1v1RatePoints: null,
          manualGroupRatePoints: null,
          trialTotalPoints: null,
          proofFileKey: null,
          payoutNote: null,
          warningMessage: null,
          paidBy: null,
          paidAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
      } as any;
      const teacherSalaryItemMapper = {
        findByTimeslotId: jest.fn().mockResolvedValue(null),
        bulkInsert: jest.fn().mockResolvedValue([]),
      } as any;
      const enqueueInTx = jest.fn().mockResolvedValue({
        notificationIds: [],
        recipientAccountIds: [],
        emailPayloads: [],
        flushed: false,
      });
      const flushPostCommit = jest.fn().mockResolvedValue(undefined);
      const teacherProfileMapper = {
        findById: jest.fn().mockImplementation(async (teacherId: string) => {
          if (!(teacherId in options.teacherAccounts)) {
            return null;
          }
          return { id: teacherId, accountId: options.teacherAccounts[teacherId] };
        }),
      } as any;

      const svc = new TeacherSalaryService({
        db,
        timeslotMapper: {
          findCompletedForSalaryWeek: jest.fn().mockResolvedValue(options.slots),
          lockTimeslotForSettlement: jest
            .fn()
            .mockImplementation(
              async (id: string) => options.slots.find((slot) => slot.id === id) ?? null
            ),
        } as any,
        teacherSalaryItemMapper,
        studentProfileMapper: { findNamesByIds: jest.fn().mockResolvedValue(new Map()) } as any,
        classMapper: { findByIds: jest.fn().mockResolvedValue(new Map()) } as any,
        attendanceAnomalyMapper: { list: jest.fn().mockResolvedValue(options.anomalies) } as any,
        teacherSalaryReportMapper,
        entityStateLogMapper: { append: jest.fn().mockResolvedValue({}) } as any,
        teacherProfileMapper,
        m4NotificationPort: {
          isReady: () => options.notificationReady === true,
          enqueueInTx,
          flushPostCommit,
        } as any,
      });

      return { svc, enqueueInTx, flushPostCommit, teacherProfileMapper };
    }

    it('queues one neutral M4 draft reminder per generated report without points or rates', async () => {
      const normalSlot = makeTimeslot({
        id: 'ts_notify_1',
        currentTeacherId: 'tch_notify',
        originalTeacherId: 'tch_notify',
        lessonDate: '2026-11-28',
      });
      const { svc, enqueueInTx, flushPostCommit, teacherProfileMapper } = buildGenerationService({
        slots: [normalSlot],
        anomalies: [
          {
            id: 'anom_zero',
            teacherId: 'tch_zero',
            anomalyType: 'TEACHER_ABSENT',
            isIrregularCounted: true,
          },
          {
            id: 'anom_unbound',
            teacherId: 'tch_unbound',
            anomalyType: 'TEACHER_LEAVE',
            isIrregularCounted: true,
          },
        ],
        teacherAccounts: {
          tch_notify: 'acc_notify',
          tch_zero: 'acc_zero',
          tch_unbound: null,
        },
        notificationReady: true,
      });

      const res = await svc.generateWeeklyReports(new Date('2026-11-30T19:00:00.000Z'));
      expect(res.createdReports).toHaveLength(3);
      expect(teacherProfileMapper.findById).toHaveBeenCalledWith('tch_notify', expect.anything());
      expect(teacherProfileMapper.findById).toHaveBeenCalledWith('tch_zero', expect.anything());
      expect(enqueueInTx).toHaveBeenCalledTimes(1);

      const items = enqueueInTx.mock.calls[0][1] as Array<Record<string, any>>;
      expect(items).toHaveLength(2);
      expect(items.map((item) => item.recipientAccountId).sort()).toEqual([
        'acc_notify',
        'acc_zero',
      ]);

      for (const item of items) {
        expect(item).toEqual(
          expect.objectContaining({
            businessView: 'TEACHER',
            controlledTag: 'SALARY_RECONCILE',
            cardSurface: 'NEUTRAL',
            sendEmail: false,
            targetEntityType: 'TEACHER_SALARY_REPORT',
          })
        );
        expect(item.titleZh).not.toBe(item.titleEn);
        expect(item.actionTargetRoute).toBe(`/finance/salary-reports/${item.targetEntityId}`);
        expect(item.dedupKey).toBe(`SALARY_DRAFT_READY:${item.targetEntityId}:2026-W48`);
        const copy = `${item.titleEn} ${item.summaryEn} ${item.bodyEn}`;
        expect(copy).not.toMatch(/\u79ef\u5206|rate|Points/);
      }

      const normal = items.find((item) => item.recipientAccountId === 'acc_notify')!;
      const zero = items.find((item) => item.recipientAccountId === 'acc_zero')!;
      expect(normal.bodyEn).toContain('1 lessons');
      expect(normal.titleEn).toBe('Weekly Payout Draft Ready for Review');
      expect(zero.titleEn).toBe('Weekly Payout Draft Has 0 Settled Lessons (On Hold)');
      expect(zero.bodyEn).toContain('0 lessons');
      expect(flushPostCommit).toHaveBeenCalledTimes(1);
    });

    it('skips M4 draft reminders when the notification port is not ready', async () => {
      const normalSlot = makeTimeslot({
        id: 'ts_notify_2',
        currentTeacherId: 'tch_notify',
        originalTeacherId: 'tch_notify',
        lessonDate: '2026-11-28',
      });
      const { svc, enqueueInTx, flushPostCommit, teacherProfileMapper } = buildGenerationService({
        slots: [normalSlot],
        anomalies: [],
        teacherAccounts: { tch_notify: 'acc_notify' },
        notificationReady: false,
      });

      await svc.generateWeeklyReports(new Date('2026-11-30T19:00:00.000Z'));

      expect(teacherProfileMapper.findById).not.toHaveBeenCalled();
      expect(enqueueInTx).not.toHaveBeenCalled();
      expect(flushPostCommit).not.toHaveBeenCalled();
    });

    it('treats TEACHER_LATE and TEACHER_EARLY_LEAVE as irregular and creates 0-lesson fallbacks', async () => {
      const { svc } = buildGenerationService({
        slots: [],
        anomalies: [
          { id: 'anom_late', teacherId: 'tch_late', anomalyType: 'TEACHER_LATE', isIrregularCounted: true },
          {
            id: 'anom_early',
            teacherId: 'tch_early',
            anomalyType: 'TEACHER_EARLY_LEAVE',
            isIrregularCounted: true,
          },
        ],
        teacherAccounts: {},
      });

      const res = await svc.generateWeeklyReports(new Date('2026-11-30T19:00:00.000Z'));
      expect(res.createdReports).toHaveLength(2);
      expect(res.createdReports.map((report) => report.teacherId).sort()).toEqual([
        'tch_early',
        'tch_late',
      ]);
      for (const report of res.createdReports) {
        expect(report.actualAttendanceTotalCount).toBe(0);
        expect(report.hasIrregularWarning).toBe(true);
        expect(report.reportNo).toBe(`${report.teacherId}-2026-W48`);
      }
    });

    it('computes pure-integer trialTotalPoints and physically strips sensitive fields for regular admin & teacher', () => {
      const evalRes = computeTrialTotalPoints({
        oneOnOneRegularCount: 2,
        sub1v1Count: 1,
        groupRegularCount: 3,
        subGroupCount: 0,
        extraPrepFeeCount: 1,
        adj1v1: 1,
        adjGroup: -1,
        manual1v1RatePoints: 20,
        manualGroupRatePoints: 30,
      });
      // (2+1+1)*20 + 10*1 + (3+0-1)*30 = 80 + 10 + 60 = 150
      expect(evalRes).toEqual({ trialTotalPoints: 150, missingRateWarning: false });

      const svc = new TeacherSalaryService();
      const report: TeacherSalaryReportRecord = {
        id: 'sr_1',
        reportNo: 'SR-1',
        teacherId: 'tch_001',
        isoWeekCode: '2026-W48',
        weekStartDate: '2026-11-23',
        weekEndDate: '2026-11-29',
        status: 'READY_TO_PAY',
        oneOnOneRegularCount: 2,
        subCoverCount: 1,
        sub1v1Count: 1,
        subGroupCount: 0,
        groupRegularCount: 3,
        extraPrepFeeCount: 1,
        actualAttendanceTotalCount: 6,
        adjustmentNetCount: 0,
        payoutSettlementTotalCount: 6,
        hasIrregularWarning: true,
        manual1v1RatePoints: 20,
        manualGroupRatePoints: 30,
        trialTotalPoints: 150,
        proofFileKey: 'private/dream/salaries/proofs/2026/48/proof.webp',
        payoutNote: null,
        warningMessage: 'Internal late warning',
        paidBy: null,
        paidAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const superView = svc.toReportViewDto(report, PERMANENT_ADMIN, {
        oneOnOne: { rate: 20, isoWeekCode: '2026-W45', weekStartDate: '2026-11-09' },
        group: { rate: 30, isoWeekCode: '2026-W45', weekStartDate: '2026-11-09' },
      });
      expect(superView.manual1v1RatePoints).toBe(20);
      expect(superView.trialTotalPoints).toBe(150);
      expect(superView.lastRefRates).toBeDefined();
      expect(superView.warningMessage).toBe('Internal late warning');
      expect(superView.proofFileKey).toBe('private/dream/salaries/proofs/2026/48/proof.webp');

      const regularView = svc.toReportViewDto(report, REGULAR_ADMIN);
      expect('manual1v1RatePoints' in regularView).toBe(false);
      expect('manualGroupRatePoints' in regularView).toBe(false);
      expect('trialTotalPoints' in regularView).toBe(false);
      expect('lastRefRates' in regularView).toBe(false);
      expect('warningMessage' in regularView).toBe(false);
      expect(regularView.proofFileKey).toBeNull();

      const teacherView = svc.toReportViewDto(report, TEACHER_ACTOR);
      expect('manual1v1RatePoints' in teacherView).toBe(false);
      expect('trialTotalPoints' in teacherView).toBe(false);
      expect('warningMessage' in teacherView).toBe(false);
      expect(teacherView.proofFileKey).toBeNull();
    });

    it('autoReleaseTuesdayDrafts transitions DRAFT_REVIEW to READY_TO_PAY with null actorAccountId', async () => {
      const { db } = createMockDbWithTx();
      const batchReleaseDrafts = jest.fn().mockResolvedValue([
        { id: 'sr_auto_1', status: 'READY_TO_PAY' },
      ]);
      const appendLog = jest.fn().mockResolvedValue({});

      const svc = new TeacherSalaryService({
        db,
        teacherSalaryReportMapper: { batchReleaseDrafts } as any,
        entityStateLogMapper: { append: appendLog } as any,
      });

      const released = await svc.autoReleaseTuesdayDrafts('2026-12-07');
      expect(released).toHaveLength(1);
      expect(batchReleaseDrafts).toHaveBeenCalledWith(
        { weekStartDate: '2026-12-07' },
        expect.anything()
      );
      expect(appendLog).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'TEACHER_SALARY_REPORT',
          entityId: 'sr_auto_1',
          fromStatus: 'DRAFT_REVIEW',
          toStatus: 'READY_TO_PAY',
          actorAccountId: null,
          reason: 'TUESDAY_AUTO_RELEASE',
        }),
        expect.anything()
      );
    });

    it('updateRates & addAdjustment recompute trialTotalPoints and reject PAID reports', async () => {
      const { db } = createMockDbWithTx();
      const findByIdForUpdate = jest.fn();
      const sumByReportId = jest.fn().mockResolvedValue({ adj1v1: 1, adjGroup: 0, netCount: 1 });
      const updateManualRates = jest.fn().mockImplementation(async (_id, payload) => ({
        id: 'sr_edit',
        reportNo: 'SR-E1',
        teacherId: 'tch_001',
        isoWeekCode: '2026-W48',
        weekStartDate: '2026-11-23',
        weekEndDate: '2026-11-29',
        status: 'DRAFT_REVIEW',
        oneOnOneRegularCount: 2,
        subCoverCount: 0,
        sub1v1Count: 0,
        subGroupCount: 0,
        groupRegularCount: 1,
        extraPrepFeeCount: 0,
        actualAttendanceTotalCount: 3,
        adjustmentNetCount: 1,
        payoutSettlementTotalCount: 4,
        hasIrregularWarning: false,
        manual1v1RatePoints: payload.manual1v1RatePoints,
        manualGroupRatePoints: payload.manualGroupRatePoints,
        trialTotalPoints: payload.trialTotalPoints,
        proofFileKey: null,
        payoutNote: null,
        warningMessage: null,
        paidBy: null,
        paidAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      }));
      const createAdj = jest.fn().mockResolvedValue({ id: 'adj_1' });
      const updateCounts = jest.fn().mockImplementation(async (_id, payload) => ({
        id: 'sr_edit',
        reportNo: 'SR-E1',
        teacherId: 'tch_001',
        isoWeekCode: '2026-W48',
        weekStartDate: '2026-11-23',
        weekEndDate: '2026-11-29',
        status: 'DRAFT_REVIEW',
        ...payload,
        subCoverCount: 0,
        hasIrregularWarning: false,
        manual1v1RatePoints: 20,
        manualGroupRatePoints: 30,
        proofFileKey: null,
        payoutNote: null,
        warningMessage: null,
        paidBy: null,
        paidAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      }));

      const svc = new TeacherSalaryService({
        db,
        teacherSalaryReportMapper: {
          findByIdForUpdate,
          updateManualRates,
          updateCounts,
        } as any,
        salaryAdjustmentMapper: {
          sumByReportId,
          create: createAdj,
        } as any,
      });

      await expect(
        svc.updateRates('sr_edit', { manual1v1RatePoints: 20 }, REGULAR_ADMIN)
      ).rejects.toMatchObject({ statusCode: 403 });

      findByIdForUpdate.mockResolvedValueOnce({ id: 'sr_paid', status: 'PAID' });
      await expect(
        svc.updateRates('sr_paid', { manual1v1RatePoints: 20 }, PERMANENT_ADMIN)
      ).rejects.toMatchObject({ statusCode: 409, errorCode: 'SETTLEMENT_ALREADY_FROZEN' });

      findByIdForUpdate.mockResolvedValueOnce({
        id: 'sr_edit',
        status: 'DRAFT_REVIEW',
        oneOnOneRegularCount: 2,
        sub1v1Count: 0,
        groupRegularCount: 1,
        subGroupCount: 0,
        extraPrepFeeCount: 0,
        actualAttendanceTotalCount: 3,
        manual1v1RatePoints: null,
        manualGroupRatePoints: null,
      });
      const rateView = await svc.updateRates(
        'sr_edit',
        { manual1v1RatePoints: 20, manualGroupRatePoints: 30 },
        PERMANENT_ADMIN
      );
      // (2 + adj1v1=1) * 20 + 1 * 30 = 90
      expect(rateView.trialTotalPoints).toBe(90);

      findByIdForUpdate.mockResolvedValueOnce({
        id: 'sr_edit',
        status: 'DRAFT_REVIEW',
        oneOnOneRegularCount: 2,
        subCoverCount: 0,
        sub1v1Count: 0,
        subGroupCount: 0,
        groupRegularCount: 1,
        extraPrepFeeCount: 0,
        actualAttendanceTotalCount: 3,
        manual1v1RatePoints: 20,
        manualGroupRatePoints: 30,
      });
      const adjView = await svc.addAdjustment(
        'sr_edit',
        { adjustmentCategory: '1V1', deltaCount: 1, reason: 'Makeup bonus' },
        PERMANENT_ADMIN
      );
      expect(createAdj).toHaveBeenCalledTimes(1);
      expect(adjView.adjustmentNetCount).toBe(1);
      expect(adjView.payoutSettlementTotalCount).toBe(4);
      expect(adjView.trialTotalPoints).toBe(90);
    });

    it('batchRelease requires permanent super admin and transitions selected drafts', async () => {
      const { db } = createMockDbWithTx();
      const batchReleaseDrafts = jest.fn().mockResolvedValue([
        {
          id: 'sr_b1',
          reportNo: 'SR-B1',
          teacherId: 'tch_001',
          isoWeekCode: '2026-W48',
          weekStartDate: '2026-11-23',
          weekEndDate: '2026-11-29',
          status: 'READY_TO_PAY',
          oneOnOneRegularCount: 1,
          subCoverCount: 0,
          sub1v1Count: 0,
          subGroupCount: 0,
          groupRegularCount: 0,
          extraPrepFeeCount: 0,
          actualAttendanceTotalCount: 1,
          adjustmentNetCount: 0,
          payoutSettlementTotalCount: 1,
          hasIrregularWarning: false,
          manual1v1RatePoints: null,
          manualGroupRatePoints: null,
          trialTotalPoints: null,
          proofFileKey: null,
          payoutNote: null,
          warningMessage: null,
          paidBy: null,
          paidAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]);
      const appendLog = jest.fn().mockResolvedValue({});

      const svc = new TeacherSalaryService({
        db,
        teacherSalaryReportMapper: { batchReleaseDrafts } as any,
        entityStateLogMapper: { append: appendLog } as any,
      });

      await expect(
        svc.batchRelease({ reportIds: ['sr_b1'] }, REGULAR_ADMIN)
      ).rejects.toMatchObject({ statusCode: 403 });

      const released = await svc.batchRelease({ reportIds: ['sr_b1'] }, PERMANENT_ADMIN, 'trc_rel');
      expect(released).toHaveLength(1);
      expect(released[0].status).toBe('READY_TO_PAY');
      expect(appendLog).toHaveBeenCalledWith(
        expect.objectContaining({
          actorAccountId: PERMANENT_ADMIN.accountId,
          reason: 'MANUAL_BATCH_RELEASE',
        }),
        expect.anything()
      );
    });

    describe('computeTrialTotalPoints partial pricing', () => {
      it('prices one category independently and warns only for the unpriced category', () => {
        const partial = computeTrialTotalPoints({
          oneOnOneRegularCount: 2,
          sub1v1Count: 0,
          groupRegularCount: 3,
          subGroupCount: 0,
          extraPrepFeeCount: 1,
          adj1v1: 0,
          adjGroup: 0,
          manual1v1RatePoints: 20,
          manualGroupRatePoints: null,
        });
        // 2 * 20 + 10 * 1 = 50; group lessons have no rate -> warning.
        expect(partial).toEqual({ trialTotalPoints: 50, missingRateWarning: true });
      });

      it('subtracts negative adjustments and does not warn when a category net count is <= 0', () => {
        const negative = computeTrialTotalPoints({
          oneOnOneRegularCount: 3,
          sub1v1Count: 1,
          groupRegularCount: 0,
          subGroupCount: 0,
          extraPrepFeeCount: 0,
          adj1v1: -2,
          adjGroup: 0,
          manual1v1RatePoints: 20,
          manualGroupRatePoints: null,
        });
        // net1v1 = 3 + 1 - 2 = 2 -> 40; netGroup = 0 -> no missing-rate warning.
        expect(negative).toEqual({ trialTotalPoints: 40, missingRateWarning: false });
      });

      it('returns null only when neither category has a rate and no prep fee exists', () => {
        const noRatesNoPrep = computeTrialTotalPoints({
          oneOnOneRegularCount: 1,
          sub1v1Count: 0,
          groupRegularCount: 1,
          subGroupCount: 0,
          extraPrepFeeCount: 0,
          adj1v1: 0,
          adjGroup: 0,
          manual1v1RatePoints: null,
          manualGroupRatePoints: null,
        });
        expect(noRatesNoPrep).toEqual({ trialTotalPoints: null, missingRateWarning: true });

        const prepOnly = computeTrialTotalPoints({
          oneOnOneRegularCount: 1,
          sub1v1Count: 0,
          groupRegularCount: 1,
          subGroupCount: 0,
          extraPrepFeeCount: 2,
          adj1v1: 0,
          adjGroup: 0,
          manual1v1RatePoints: null,
          manualGroupRatePoints: null,
        });
        expect(prepOnly).toEqual({ trialTotalPoints: 20, missingRateWarning: true });

        const empty = computeTrialTotalPoints({
          oneOnOneRegularCount: 0,
          sub1v1Count: 0,
          groupRegularCount: 0,
          subGroupCount: 0,
          extraPrepFeeCount: 0,
          adj1v1: 0,
          adjGroup: 0,
          manual1v1RatePoints: null,
          manualGroupRatePoints: null,
        });
        expect(empty).toEqual({ trialTotalPoints: null, missingRateWarning: false });
      });
    });

    function makeSalaryReportRecord(
      overrides: Partial<TeacherSalaryReportRecord> = {}
    ): TeacherSalaryReportRecord {
      return {
        id: 'sr_1',
        reportNo: 'tch_001-2026-W48',
        teacherId: 'tch_001',
        isoWeekCode: '2026-W48',
        weekStartDate: '2026-11-23',
        weekEndDate: '2026-11-29',
        status: 'DRAFT_REVIEW',
        oneOnOneRegularCount: 1,
        subCoverCount: 0,
        sub1v1Count: 0,
        subGroupCount: 0,
        groupRegularCount: 0,
        extraPrepFeeCount: 0,
        actualAttendanceTotalCount: 1,
        adjustmentNetCount: 0,
        payoutSettlementTotalCount: 1,
        hasIrregularWarning: false,
        manual1v1RatePoints: null,
        manualGroupRatePoints: null,
        trialTotalPoints: null,
        proofFileKey: null,
        payoutNote: null,
        warningMessage: null,
        paidBy: null,
        paidAt: null,
        createdAt: new Date('2026-11-30T03:00:00.000Z'),
        updatedAt: new Date('2026-11-30T03:00:00.000Z'),
        ...overrides,
      };
    }

    it('listSalaryReports returns per-report lastRefRates only to the permanent super admin', async () => {
      const reports = [
        makeSalaryReportRecord({ id: 'sr_1', teacherId: 'tch_1', weekStartDate: '2026-11-23' }),
        makeSalaryReportRecord({ id: 'sr_2', teacherId: 'tch_2', weekStartDate: '2026-11-30' }),
      ];
      const lastRefMap = new Map([
        [
          'sr_1',
          {
            oneOnOne: { rate: 20, isoWeekCode: '2026-W44', weekStartDate: '2026-10-26' },
            group: { rate: 30, isoWeekCode: '2026-W42', weekStartDate: '2026-10-12' },
          },
        ],
      ]);
      const findLastNonNullRatesForReports = jest.fn().mockResolvedValue(lastRefMap);
      const svc = new TeacherSalaryService({
        teacherSalaryReportMapper: {
          list: jest.fn().mockResolvedValue(reports),
          findLastNonNullRatesForReports,
        } as any,
      });

      const views = await svc.listSalaryReports({}, PERMANENT_ADMIN);

      expect(findLastNonNullRatesForReports).toHaveBeenCalledWith([
        { key: 'sr_1', teacherId: 'tch_1', beforeWeekStartDate: '2026-11-23' },
        { key: 'sr_2', teacherId: 'tch_2', beforeWeekStartDate: '2026-11-30' },
      ]);
      expect(views[0].lastRefRates).toEqual({
        oneOnOne: { rate: 20, isoWeekCode: '2026-W44', weekStartDate: '2026-10-26' },
        group: { rate: 30, isoWeekCode: '2026-W42', weekStartDate: '2026-10-12' },
      });
      expect(views[1].lastRefRates).toEqual({ oneOnOne: null, group: null });

      const regularFind = jest.fn();
      const regularSvc = new TeacherSalaryService({
        teacherSalaryReportMapper: {
          list: jest.fn().mockResolvedValue(reports),
          findLastNonNullRatesForReports: regularFind,
        } as any,
      });
      const regularViews = await regularSvc.listSalaryReports({}, REGULAR_ADMIN);
      expect(regularFind).not.toHaveBeenCalled();
      expect('lastRefRates' in regularViews[0]).toBe(false);

      const teacherFind = jest.fn();
      const teacherSvc = new TeacherSalaryService({
        teacherSalaryReportMapper: {
          list: jest.fn().mockResolvedValue(reports),
          findLastNonNullRatesForReports: teacherFind,
        } as any,
      });
      const teacherViews = await teacherSvc.listSalaryReports({}, TEACHER_ACTOR);
      expect(teacherFind).not.toHaveBeenCalled();
      expect('lastRefRates' in teacherViews[0]).toBe(false);
    });

    it('getSalaryReportDetail returns substitute names to all roles and transfer ids to admins only', async () => {
      const report = makeSalaryReportRecord({ id: 'sr_1', teacherId: 'tch_001' });
      const salaryItems = [
        {
          id: 'tsi_1',
          salaryReportId: 'sr_1',
          timeslotId: 'ts_1',
          slotKind: 'ONE_ON_ONE',
          isSubstitute: true,
          originalTeacherId: 'tch_orig',
          hasExtraPrepFee: false,
          studentEnglishName: 'Alice',
          className: null,
          lessonDate: '2026-11-28',
          slotStartAt: '10:00',
          slotEndAt: '10:30',
          createdAt: new Date('2026-11-30T03:00:00.000Z'),
        },
        {
          id: 'tsi_2',
          salaryReportId: 'sr_1',
          timeslotId: 'ts_2',
          slotKind: 'ONE_ON_ONE',
          isSubstitute: false,
          originalTeacherId: 'tch_001',
          hasExtraPrepFee: false,
          studentEnglishName: 'Bob',
          className: null,
          lessonDate: '2026-11-28',
          slotStartAt: '11:00',
          slotEndAt: '11:30',
          createdAt: new Date('2026-11-30T03:00:00.000Z'),
        },
      ];
      const findDisplayNamesByIds = jest.fn().mockResolvedValue(
        new Map([['tch_orig', 'Teacher Original']])
      );
      const findActiveByTimeslotIds = jest.fn().mockResolvedValue(
        new Map([
          [
            'ts_1',
            {
              item: { transferOrderId: 'tr_1', pointsSnapshot: 40 },
              orderNo: 'TR-2026W48-001',
              orderType: 'WEEKLY',
              orderStatus: 'COMPLETED_DEPOSITED',
            },
          ],
        ])
      );
      const findLastNonNullRatesByTeacher = jest.fn().mockResolvedValue({
        oneOnOne: { rate: 20, isoWeekCode: '2026-W44', weekStartDate: '2026-10-26' },
        group: null,
      });
      const svc = new TeacherSalaryService({
        teacherSalaryReportMapper: {
          findById: jest.fn().mockResolvedValue(report),
          findLastNonNullRatesByTeacher,
        } as any,
        teacherSalaryItemMapper: {
          listByReportId: jest.fn().mockResolvedValue(salaryItems),
        } as any,
        salaryAdjustmentMapper: { listByReportId: jest.fn().mockResolvedValue([]) } as any,
        transferOrderItemMapper: { findActiveByTimeslotIds } as any,
        teacherProfileMapper: { findDisplayNamesByIds } as any,
      });

      const teacherDetail = await svc.getSalaryReportDetail('sr_1', TEACHER_ACTOR);
      expect(findDisplayNamesByIds).toHaveBeenCalledWith(['tch_orig']);
      expect(teacherDetail.items[0].originalTeacherName).toBe('Teacher Original');
      expect(teacherDetail.items[1].originalTeacherName).toBeNull();
      expect('transferOrderId' in teacherDetail.items[0]).toBe(false);
      expect('transferOrderNo' in teacherDetail.items[0]).toBe(false);
      expect('lastRefRates' in teacherDetail.report).toBe(false);
      expect(findActiveByTimeslotIds).not.toHaveBeenCalled();
      expect(findLastNonNullRatesByTeacher).not.toHaveBeenCalled();

      const adminDetail = await svc.getSalaryReportDetail('sr_1', PERMANENT_ADMIN);
      expect(adminDetail.items[0].originalTeacherName).toBe('Teacher Original');
      expect(adminDetail.items[0].transferOrderId).toBe('tr_1');
      expect(adminDetail.items[0].transferOrderNo).toBe('TR-2026W48-001');
      expect(adminDetail.items[0].transferPointsSnapshot).toBe(40);
      expect(findLastNonNullRatesByTeacher).toHaveBeenCalledWith('tch_001', '2026-11-23');
      expect(adminDetail.report.lastRefRates).toEqual({
        oneOnOne: { rate: 20, isoWeekCode: '2026-W44', weekStartDate: '2026-10-26' },
        group: null,
      });

      const regularDetail = await svc.getSalaryReportDetail('sr_1', REGULAR_ADMIN);
      expect('lastRefRates' in regularDetail.report).toBe(false);
      expect(regularDetail.items[0].transferOrderId).toBe('tr_1');
    });

    function buildMarkPaidService(options: {
      report: Partial<TeacherSalaryReportRecord>;
      adjustments?: Record<string, unknown>[];
      notificationReady?: boolean;
      accountId?: string | null;
    }) {
      const { db } = createMockDbWithTx();
      const report = makeSalaryReportRecord({
        status: 'READY_TO_PAY',
        ...options.report,
      });
      const enqueueInTx = jest.fn().mockResolvedValue({ id: 'handle_1' });
      const flushPostCommit = jest.fn().mockResolvedValue(undefined);
      const listByReportId = jest.fn().mockResolvedValue(options.adjustments ?? []);
      const append = jest.fn().mockResolvedValue({});
      const teacherProfileMapper = {
        findById: jest.fn().mockResolvedValue(
          options.accountId === null
            ? null
            : {
                id: report.teacherId,
                accountId: options.accountId ?? 'acc_teacher_real',
              }
        ),
      } as any;
      const markPaid = jest.fn().mockImplementation(
        async (
          _id: string,
          input: { payoutNote?: string | null; warningMessage?: string | null; paidBy: string }
        ) => ({
          ...report,
          status: 'PAID',
          payoutNote: input.payoutNote ?? null,
          warningMessage: input.warningMessage ?? null,
          paidBy: input.paidBy,
        })
      );

      const svc = new TeacherSalaryService({
        db,
        teacherSalaryReportMapper: {
          findByIdForUpdate: jest.fn().mockResolvedValue(report),
          markPaid,
        } as any,
        salaryAdjustmentMapper: { listByReportId } as any,
        teacherProfileMapper,
        entityStateLogMapper: { append } as any,
        m4NotificationPort: {
          isReady: () => options.notificationReady !== false,
          enqueueInTx,
          flushPostCommit,
        } as any,
      });

      return {
        svc,
        report,
        enqueueInTx,
        flushPostCommit,
        listByReportId,
        teacherProfileMapper,
        append,
        markPaid,
      };
    }

    it('markPaid sends notification to teacherProfile.accountId instead of report.teacherId', async () => {
      const { svc, enqueueInTx, flushPostCommit, teacherProfileMapper, append } =
        buildMarkPaidService({
          report: {
            id: 'sr_paid_1',
            reportNo: 'SR-2026W48-001',
            teacherId: 'tch_profile_1',
            actualAttendanceTotalCount: 1,
            adjustmentNetCount: 0,
            payoutSettlementTotalCount: 1,
          },
        });

      await svc.markPaid('sr_paid_1', { payoutNote: 'Paid' }, PERMANENT_ADMIN);

      expect(teacherProfileMapper.findById).toHaveBeenCalledWith('tch_profile_1', expect.anything());
      expect(append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'TEACHER_SALARY_REPORT',
          entityId: 'sr_paid_1',
          fromStatus: 'READY_TO_PAY',
          toStatus: 'PAID',
        }),
        expect.anything()
      );
      expect(enqueueInTx).toHaveBeenCalledTimes(1);
      const items = enqueueInTx.mock.calls[0][1] as Array<Record<string, any>>;
      expect(items).toHaveLength(1);
      expect(items[0]).toEqual(
        expect.objectContaining({
          recipientAccountId: 'acc_teacher_real',
          businessView: 'TEACHER',
          controlledTag: 'SALARY_RECONCILE',
          cardSurface: 'NEUTRAL',
          titleEn: 'Weekly Payout Confirmed',
          sendEmail: true,
          actionTargetRoute: '/finance/salary-reports/sr_paid_1',
          dedupKey: 'SALARY_PAID:sr_paid_1:2026-W48',
        })
      );
      expect(items[0].titleZh).not.toBe(items[0].titleEn);
      expect(items[0].bodyEn).toContain('1 lessons');
      expect(items[0].bodyEn).toContain('2026-W48');
      expect(items[0].bodyEn).toContain('Paid');
      expect(items[0].bodyEn).not.toMatch(/rate|points|trial|manual/i);
      expect(flushPostCommit).toHaveBeenCalledTimes(1);
    });

    it('markPaid uses a neutral non-email card when payoutSettlementTotalCount is 0', async () => {
      const { svc, enqueueInTx } = buildMarkPaidService({
        report: {
          id: 'sr_zero',
          actualAttendanceTotalCount: 0,
          adjustmentNetCount: 0,
          payoutSettlementTotalCount: 0,
        },
      });

      await svc.markPaid('sr_zero', {}, PERMANENT_ADMIN);

      const items = enqueueInTx.mock.calls[0][1] as Array<Record<string, any>>;
      expect(items).toHaveLength(1);
      expect(items[0]).toEqual(
        expect.objectContaining({
          cardSurface: 'NEUTRAL',
          sendEmail: false,
          dedupKey: 'SALARY_PAID:sr_zero:2026-W48',
        })
      );
      expect(items[0].emailSubjectEn).toBeUndefined();
      expect(items[0].bodyEn).toContain('0 lessons');
      expect(items[0].bodyEn).not.toContain('Adjustments');
    });

    it('markPaid splits attendance and adjustment counts with DB reasons and no rate figures', async () => {
      const { svc, enqueueInTx, listByReportId } = buildMarkPaidService({
        report: {
          id: 'sr_adjusted',
          actualAttendanceTotalCount: 5,
          adjustmentNetCount: 1,
          payoutSettlementTotalCount: 6,
          manual1v1RatePoints: 80,
          manualGroupRatePoints: 120,
          trialTotalPoints: 999,
        },
        adjustments: [
          { id: 'adj_1', reason: 'Extra lesson on Saturday', deltaCount: 2 },
          { id: 'adj_2', reason: 'Rain make-up', deltaCount: -1 },
        ],
      });

      await svc.markPaid('sr_adjusted', {}, PERMANENT_ADMIN);

      expect(listByReportId).toHaveBeenCalledWith('sr_adjusted', expect.anything());
      const items = enqueueInTx.mock.calls[0][1] as Array<Record<string, any>>;
      expect(items).toHaveLength(1);
      expect(items[0].sendEmail).toBe(true);
      expect(items[0].bodyEn).toContain('6 lessons');
      expect(items[0].bodyEn).toContain('+1 lessons (Extra lesson on Saturday; Rain make-up)');
      expect(items[0].bodyEn).not.toMatch(/rate|points|trial|manual/i);
      expect(items[0].bodyEn).not.toContain('80');
      expect(items[0].bodyEn).not.toContain('999');
    });

    it('markPaid enqueues one yellow warning card when requested with a non-empty message', async () => {
      const { svc, enqueueInTx, flushPostCommit } = buildMarkPaidService({
        report: { id: 'sr_warn', actualAttendanceTotalCount: 2, payoutSettlementTotalCount: 2 },
      });

      await svc.markPaid(
        'sr_warn',
        {
          sendWarningNotification: true,
          warningMessage: 'Please confirm the payout receipt at your earliest convenience.',
        },
        PERMANENT_ADMIN
      );

      expect(enqueueInTx).toHaveBeenCalledTimes(1);
      const items = enqueueInTx.mock.calls[0][1] as Array<Record<string, any>>;
      expect(items).toHaveLength(2);
      expect(items[0].cardSurface).toBe('NEUTRAL');
      expect(items[1]).toEqual(
        expect.objectContaining({
          recipientAccountId: 'acc_teacher_real',
          businessView: 'TEACHER',
          cardSurface: 'WARNING_YELLOW',
          titleEn: 'Weekly Payout Confirmed (With Review Note)',
          actionTargetRoute: '/finance/salary-reports/sr_warn',
          dedupKey: 'SALARY_WARNING:sr_warn:2026-W48',
          sendEmail: false,
        })
      );
      expect(items[1].titleZh).not.toBe(items[1].titleEn);
      expect(items[1].bodyEn).toContain(
        'Please confirm the payout receipt at your earliest convenience.'
      );
      expect(flushPostCommit).toHaveBeenCalledTimes(1);
    });

    it('markPaid skips the warning card when unchecked or the message is blank', async () => {
      const unchecked = buildMarkPaidService({ report: { id: 'sr_w1' } });
      await unchecked.svc.markPaid('sr_w1', { warningMessage: 'FYI' }, PERMANENT_ADMIN);
      expect(
        (unchecked.enqueueInTx.mock.calls[0][1] as Array<Record<string, any>>)
      ).toHaveLength(1);

      const blank = buildMarkPaidService({ report: { id: 'sr_w2' } });
      await blank.svc.markPaid(
        'sr_w2',
        { sendWarningNotification: true, warningMessage: '   ' },
        PERMANENT_ADMIN
      );
      expect((blank.enqueueInTx.mock.calls[0][1] as Array<Record<string, any>>)).toHaveLength(1);
    });

    it('markPaid skips notifications when the notification port is not ready', async () => {
      const { svc, enqueueInTx, flushPostCommit, listByReportId, markPaid } =
        buildMarkPaidService({
          report: { id: 'sr_quiet' },
          notificationReady: false,
        });

      const res = await svc.markPaid('sr_quiet', {}, PERMANENT_ADMIN);

      expect(res.status).toBe('PAID');
      expect(markPaid).toHaveBeenCalledTimes(1);
      expect(enqueueInTx).not.toHaveBeenCalled();
      expect(flushPostCommit).not.toHaveBeenCalled();
      expect(listByReportId).not.toHaveBeenCalled();
    });

    it('enforces PERMANENT_SUPER_ADMIN_ONLY on updateRates, addAdjustment, batchRelease, and markPaid', async () => {
      const { db } = createMockDbWithTx();
      const svc = new TeacherSalaryService({ db });

      await expect(
        svc.updateRates('sr_1', { manual1v1RatePoints: 20 }, REGULAR_ADMIN)
      ).rejects.toBeInstanceOf(ApiError);
      await expect(
        svc.addAdjustment('sr_1', { adjustmentCategory: '1V1', deltaCount: 1, reason: 'Adj' }, REGULAR_ADMIN)
      ).rejects.toMatchObject({ errorCode: 'PERMANENT_SUPER_ADMIN_ONLY' });
      await expect(
        svc.batchRelease({ reportIds: ['sr_1'] }, REGULAR_ADMIN)
      ).rejects.toMatchObject({ errorCode: 'PERMANENT_SUPER_ADMIN_ONLY' });
      await expect(
        svc.markPaid('sr_1', {}, REGULAR_ADMIN)
      ).rejects.toMatchObject({ errorCode: 'PERMANENT_SUPER_ADMIN_ONLY' });
    });

    it('uses EntityDisplayCacheService (zero petName) for generateWeeklyReports and getReportDetail when injected', async () => {
      const { db } = createMockDbWithTx();
      const oneOnOneSlot = makeTimeslot({
        id: 'ts_1v1_cache',
        slotKind: 'ONE_ON_ONE',
        originalTeacherId: 'tch_1',
        currentTeacherId: 'tch_1',
        studentProfileId: 'stu_1',
        classId: null,
        lessonDate: '2026-11-26',
      });
      const groupSlot = makeTimeslot({
        id: 'ts_grp_cache',
        slotKind: 'GROUP',
        originalTeacherId: 'tch_orig',
        currentTeacherId: 'tch_1',
        studentProfileId: null,
        classId: 'cls_1',
        lessonDate: '2026-11-27',
      });

      const cache = new EntityDisplayCacheService({
        studentProfileMapper: {
          findByIds: jest.fn().mockResolvedValue(
            new Map([
              [
                'stu_1',
                {
                  id: 'stu_1',
                  nickname: 'LeoCached',
                  realName: 'SecretPetName',
                  status: 'ACTIVE',
                },
              ],
            ])
          ) as never,
        },
        classMapper: {
          findByIds: jest.fn().mockResolvedValue(
            new Map([['cls_1', { id: 'cls_1', name: 'PhonicsCached' }]])
          ) as never,
        },
        teacherProfileMapper: {
          findByIds: jest.fn().mockResolvedValue(
            new Map([
              [
                'tch_orig',
                {
                  id: 'tch_orig',
                  displayName: 'OriginalTeacherCached',
                  accountId: 'acc_orig',
                  monitorProfileId: 'mon_1',
                },
              ],
            ])
          ) as never,
        },
      });

      const getStudentDisplaySpy = jest.spyOn(cache, 'getStudentDisplayByIds');
      const getStudentParentDisplaySpy = jest.spyOn(cache, 'getStudentParentDisplayByIds');
      const getClassDisplaySpy = jest.spyOn(cache, 'getClassDisplayByIds');
      const getTeacherDisplaySpy = jest.spyOn(cache, 'getTeacherDisplayByIds');

      const findStudentNamesByIds = jest.fn();
      const findClassByIds = jest.fn();
      const findTeacherDisplayNamesByIds = jest.fn();
      const bulkInsert = jest.fn().mockResolvedValue([]);

      const createdReport: TeacherSalaryReportRecord = makeSalaryReportRecord({
        id: 'sr_cache_1',
        reportNo: 'tch_1-2026-W48',
        teacherId: 'tch_1',
        isoWeekCode: '2026-W48',
        weekStartDate: '2026-11-23',
        weekEndDate: '2026-11-29',
        status: 'DRAFT_REVIEW',
        oneOnOneRegularCount: 1,
        sub1v1Count: 0,
        groupRegularCount: 0,
        subGroupCount: 1,
        subCoverCount: 1,
        extraPrepFeeCount: 0,
        actualAttendanceTotalCount: 2,
      });

      const svc = new TeacherSalaryService({
        db,
        timeslotMapper: {
          findCompletedForSalaryWeek: jest.fn().mockResolvedValue([oneOnOneSlot, groupSlot]),
          lockTimeslotForSettlement: jest
            .fn()
            .mockImplementation(async (id: string) =>
              id === 'ts_1v1_cache' ? oneOnOneSlot : groupSlot
            ),
        } as never,
        teacherSalaryReportMapper: {
          findByTeacherAndWeek: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue(createdReport),
          findById: jest.fn().mockResolvedValue(createdReport),
          findLastNonNullRatesByTeacher: jest.fn().mockResolvedValue(null),
        } as never,
        teacherSalaryItemMapper: {
          findByTimeslotId: jest.fn().mockResolvedValue(null),
          bulkInsert,
          listByReportId: jest.fn().mockResolvedValue([
            {
              id: 'sri_1',
              salaryReportId: 'sr_cache_1',
              timeslotId: 'ts_1v1_cache',
              slotKind: 'ONE_ON_ONE',
              isSubstitute: false,
              originalTeacherId: null,
              hasExtraPrepFee: false,
              studentEnglishName: 'LeoCached',
              className: null,
              lessonDate: '2026-11-26',
              slotStartAt: '09:00',
              slotEndAt: '09:30',
              createdAt: new Date('2026-11-30T00:00:00.000Z'),
            },
            {
              id: 'sri_2',
              salaryReportId: 'sr_cache_1',
              timeslotId: 'ts_grp_cache',
              slotKind: 'GROUP',
              isSubstitute: true,
              originalTeacherId: 'tch_orig',
              hasExtraPrepFee: false,
              studentEnglishName: null,
              className: 'PhonicsCached',
              lessonDate: '2026-11-27',
              slotStartAt: '10:00',
              slotEndAt: '11:00',
              createdAt: new Date('2026-11-30T00:00:00.000Z'),
            },
          ]),
        } as never,
        salaryAdjustmentMapper: {
          listByReportId: jest.fn().mockResolvedValue([]),
        } as never,
        transferOrderItemMapper: {
          findActiveByTimeslotIds: jest.fn().mockResolvedValue(new Map()),
        } as never,
        studentProfileMapper: {
          findNamesByIds: findStudentNamesByIds,
        } as never,
        classMapper: {
          findByIds: findClassByIds,
        } as never,
        teacherProfileMapper: {
          findDisplayNamesByIds: findTeacherDisplayNamesByIds,
        } as never,
        attendanceAnomalyMapper: {
          list: jest.fn().mockResolvedValue([]),
        } as never,
        entityStateLogMapper: { append: jest.fn().mockResolvedValue({}) } as never,
        entityDisplayCacheService: cache,
      });

      await svc.generateWeeklyReports(new Date('2026-11-30T19:00:00.000Z'));

      expect(getStudentDisplaySpy).toHaveBeenCalledWith(['stu_1']);
      expect(getStudentParentDisplaySpy).not.toHaveBeenCalled();
      expect(getClassDisplaySpy).toHaveBeenCalledWith(['cls_1']);
      expect(findStudentNamesByIds).not.toHaveBeenCalled();
      expect(findClassByIds).not.toHaveBeenCalled();
      expect(bulkInsert).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ timeslotId: 'ts_1v1_cache', studentEnglishName: 'LeoCached' }),
          expect.objectContaining({ timeslotId: 'ts_grp_cache', className: 'PhonicsCached' }),
        ]),
        expect.anything()
      );
      expect(JSON.stringify(bulkInsert.mock.calls)).not.toContain('SecretPetName');

      const detail = await svc.getSalaryReportDetail('sr_cache_1', PERMANENT_ADMIN);
      expect(getTeacherDisplaySpy).toHaveBeenCalledWith(['tch_orig']);
      expect(findTeacherDisplayNamesByIds).not.toHaveBeenCalled();
      const subItem = detail.items.find((i) => i.timeslotId === 'ts_grp_cache');
      expect(subItem?.originalTeacherName).toBe('OriginalTeacherCached');
    });
  });
});
