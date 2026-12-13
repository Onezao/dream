/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import { ApiError } from '@topeetop/shared-core';
import type { PoolClient } from 'pg';
import {
  AnomalyRefundService,
  DailyCloseLessonService,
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

    it('uses listAllByOrderId for RESIGNATION_HANDOVER and VOIDED detail views', async () => {
      const { db } = createMockDbWithTx();
      const handoverOrder = {
        id: 'rh_1',
        orderNo: 'RH-1',
        orderType: 'RESIGNATION_HANDOVER',
        holderAccountId: 'acc_mon1',
        status: 'COMPLETED_DEPOSITED',
      };
      const transferOrderItemMapper = {
        listAllByOrderId: jest.fn().mockResolvedValue([
          { timeslotId: 'ts_1', isActiveBinding: false, releasedReason: 'HANDOVER_REBOUND' },
          { timeslotId: 'ts_3', isActiveBinding: true, releasedReason: null },
        ]),
        listActiveByOrderId: jest.fn().mockResolvedValue([]),
      } as any;

      const svc = new TransferCollectionService({
        db,
        transferOrderMapper: {
          findById: jest.fn().mockResolvedValue(handoverOrder),
        } as any,
        transferOrderItemMapper,
      });

      const detail = await svc.getTransferOrderDetail('rh_1', PERMANENT_ADMIN);
      expect(transferOrderItemMapper.listAllByOrderId).toHaveBeenCalledWith('rh_1');
      expect(transferOrderItemMapper.listActiveByOrderId).not.toHaveBeenCalled();
      expect(detail.items).toHaveLength(2);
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

      const tchZeroReport = res.createdReports.find((r) => r.teacherId === 'tch_zero')!;
      expect(tchZeroReport.actualAttendanceTotalCount).toBe(0);
      expect(tchZeroReport.hasIrregularWarning).toBe(true);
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
        proofFileKey: null,
        payoutNote: null,
        warningMessage: 'Internal late warning',
        paidBy: null,
        paidAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const superView = svc.toReportViewDto(report, PERMANENT_ADMIN, {
        manual1v1RatePoints: 20,
        manualGroupRatePoints: 30,
        weekStartDate: '2026-11-16',
      });
      expect(superView.manual1v1RatePoints).toBe(20);
      expect(superView.trialTotalPoints).toBe(150);
      expect(superView.lastRefRates).toBeDefined();
      expect(superView.warningMessage).toBe('Internal late warning');

      const regularView = svc.toReportViewDto(report, REGULAR_ADMIN);
      expect('manual1v1RatePoints' in regularView).toBe(false);
      expect('manualGroupRatePoints' in regularView).toBe(false);
      expect('trialTotalPoints' in regularView).toBe(false);
      expect('lastRefRates' in regularView).toBe(false);
      expect(regularView.warningMessage).toBeNull();

      const teacherView = svc.toReportViewDto(report, TEACHER_ACTOR);
      expect('manual1v1RatePoints' in teacherView).toBe(false);
      expect('trialTotalPoints' in teacherView).toBe(false);
      expect(teacherView.warningMessage).toBeNull();
    });

    it('markPaid sends notification to teacherProfile.accountId instead of report.teacherId', async () => {
      const { db } = createMockDbWithTx();
      const report: TeacherSalaryReportRecord = {
        id: 'sr_paid_1',
        reportNo: 'SR-2026W48-001',
        teacherId: 'tch_profile_1',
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
        manual1v1RatePoints: 20,
        manualGroupRatePoints: null,
        trialTotalPoints: 20,
        proofFileKey: null,
        payoutNote: null,
        warningMessage: null,
        paidBy: null,
        paidAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const enqueueInTx = jest.fn().mockResolvedValue({ id: 'handle_1' });
      const flushPostCommit = jest.fn().mockResolvedValue(undefined);
      const teacherProfileMapper = {
        findById: jest.fn().mockResolvedValue({
          id: 'tch_profile_1',
          accountId: 'acc_teacher_real',
        }),
      } as any;

      const svc = new TeacherSalaryService({
        db,
        teacherSalaryReportMapper: {
          findByIdForUpdate: jest.fn().mockResolvedValue(report),
          markPaid: jest.fn().mockResolvedValue({ ...report, status: 'PAID', paidBy: 'acc_super' }),
        } as any,
        teacherProfileMapper,
        entityStateLogMapper: { append: jest.fn().mockResolvedValue({}) } as any,
        m4NotificationPort: {
          isReady: () => true,
          enqueueInTx,
          flushPostCommit,
        } as any,
      });

      await svc.markPaid('sr_paid_1', { payoutNote: 'Paid' }, PERMANENT_ADMIN);
      expect(teacherProfileMapper.findById).toHaveBeenCalledWith('tch_profile_1', expect.anything());
      expect(enqueueInTx).toHaveBeenCalledWith(
        expect.anything(),
        expect.arrayContaining([
          expect.objectContaining({
            recipientAccountId: 'acc_teacher_real',
          }),
        ])
      );
      expect(flushPostCommit).toHaveBeenCalledTimes(1);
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
  });
});
