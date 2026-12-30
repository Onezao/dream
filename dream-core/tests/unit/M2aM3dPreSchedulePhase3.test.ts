/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import type { CourseOrderRecord } from '../../src/modules/orders/orders.types.js';
import { AutoRenewalReleaseService } from '../../src/modules/orders/AutoRenewalReleaseService.js';
import { RenewalReminderService } from '../../src/modules/orders/RenewalReminderService.js';
import { AutoRenewalNotificationAdapter } from '../../src/modules/orders/AutoRenewalNotificationAdapter.js';
import { CourseOrderService } from '../../src/modules/orders/CourseOrderService.js';
import { SlotOverrideService } from '../../src/modules/scheduling/SlotOverrideService.js';
import { CalendarGridService } from '../../src/modules/scheduling/CalendarGridService.js';
import { buildFinanceFacts } from '../../src/modules/reports/ReportCalculators.js';
import { OpsTodoAggregateAdapter } from '../../src/modules/workflows/OpsTodoAggregateAdapter.js';
import { renderNotificationTemplate } from '../../src/modules/notification/templates/index.js';
import type { NotificationDispatchItem } from '../../src/modules/notification/notification.types.js';
import type { TeacherSlotOccupancyRecord } from '../../src/db/TeacherSlotOccupancyMapper.js';

const NOW = new Date('2026-12-28T04:00:00.000Z'); // 2026-12-28 12:00 UTC+8
const NOW_MS = NOW.getTime();
const HOUR = 3_600_000;

const mockClient = {} as PoolClient;
const makeMockDb = () =>
  ({
    executeTx: jest.fn(async <T>(fn: (client: PoolClient) => Promise<T>) => fn(mockClient)),
  }) as unknown as import('@topeetop/shared-core').DatabaseService;

function makePreOrder(overrides: Partial<CourseOrderRecord> = {}): CourseOrderRecord {
  return {
    id: 'ord_pre_100',
    orderKind: 'ONE_ON_ONE',
    source: 'PRE_SCHEDULED',
    status: 'PENDING_CONFIRM',
    studentProfileId: 'stu_100',
    parentAccountId: 'par_100',
    classId: null,
    holderAccountId: 'mon_acc_1',
    intendedTeacherProfileId: 'tch_100',
    hasExtraPrepFee: false,
    totalLessons: 4,
    expectedPoints: 80,
    receivedPoints: 80,
    forceSubmitReason: null,
    cancelReason: null,
    negotiationStatus: null,
    negotiationTags: null,
    negotiationNote: null,
    hasProof: false,
    renewalCycleStart: null,
    renewalTargetKey: null,
    overdueCancelAt: new Date(NOW_MS - 10 * 60_000),
    preScheduleKind: 'FIXED',
    idempotencyKey: 'idem_p3_100',
    holdSkipReason: null,
    holdSkippedWeeks: null,
    linkedDissolvedClassId: null,
    businessRemark: null,
    editVersion: 0,
    createdBy: 'mon_acc_1',
    createdAt: new Date(NOW_MS - 48 * HOUR),
    updatedAt: NOW,
    ...overrides,
  };
}

describe('Phase 3: AutoRenewalReleaseService (PRE_SCHEDULED)', () => {
  it('dispatches PRE_SCHEDULE_OVERDUE_RELEASED on overdue PRE_SCHEDULED release', async () => {
    const order = makePreOrder();
    const notify = jest.fn().mockResolvedValue(undefined);
    const releaseHolds = jest.fn().mockResolvedValue(2);
    const svc = new AutoRenewalReleaseService({
      db: makeMockDb(),
      courseOrderMapper: {
        listOverdueHoldOrdersPending: jest.fn().mockResolvedValue([order]),
        findByIdForUpdate: jest.fn().mockResolvedValue(order),
        markCancelled: jest.fn().mockResolvedValue(true),
      } as never,
      scheduleHoldPort: { isReady: () => true, releaseHolds } as never,
      entityStateLogMapper: {
        hasReason: jest.fn().mockResolvedValue(false),
        append: jest.fn().mockResolvedValue(undefined),
      } as never,
      notificationPort: { dispatchAfterCommit: notify },
      now: () => NOW_MS,
    });

    const result = await svc.releaseOverdueHolds({
      nowUtc8: NOW,
      isMondaySweep: false,
      exemptProofPending: true,
    });

    expect(result.releasedCount).toBe(1);
    expect(releaseHolds).toHaveBeenCalledWith(mockClient, order.id, expect.any(String));
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'PRE_SCHEDULE_OVERDUE_RELEASED',
        orderId: order.id,
        holderAccountId: 'mon_acc_1',
        parentAccountId: 'par_100',
      })
    );
  });

  it('exempts PRE_SCHEDULED order with hasProof=true and notifies PROOF_PENDING_URGENT once', async () => {
    const order = makePreOrder({ hasProof: true });
    const notify = jest.fn().mockResolvedValue(undefined);
    const markCancelled = jest.fn();
    const releaseHolds = jest.fn();
    const svc = new AutoRenewalReleaseService({
      db: makeMockDb(),
      courseOrderMapper: {
        listOverdueHoldOrdersPending: jest.fn().mockResolvedValue([order]),
        findByIdForUpdate: jest.fn().mockResolvedValue(order),
        markCancelled,
      } as never,
      scheduleHoldPort: { isReady: () => true, releaseHolds } as never,
      entityStateLogMapper: {
        hasReason: jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
        append: jest.fn().mockResolvedValue(undefined),
      } as never,
      notificationPort: { dispatchAfterCommit: notify },
      now: () => NOW_MS,
    });

    const first = await svc.releaseOverdueHolds({
      nowUtc8: NOW,
      isMondaySweep: false,
      exemptProofPending: true,
    });
    const second = await svc.releaseOverdueHolds({
      nowUtc8: NOW,
      isMondaySweep: false,
      exemptProofPending: true,
    });

    expect(first.exemptedProofPendingCount).toBe(1);
    expect(second.exemptedProofPendingCount).toBe(1);
    expect(markCancelled).not.toHaveBeenCalled();
    expect(releaseHolds).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'PROOF_PENDING_URGENT', orderId: order.id })
    );
  });
});

describe('Phase 3: RenewalReminderService (PRE_SCHEDULED)', () => {
  it('reminds FIXED PRE_SCHEDULED order with NULL renewalTargetKey at T-12h', async () => {
    const order = makePreOrder({
      preScheduleKind: 'FIXED',
      renewalTargetKey: null,
      renewalCycleStart: null,
      createdAt: new Date(NOW_MS - 37 * HOUR),
      overdueCancelAt: new Date(NOW_MS + 11 * HOUR),
    });
    const notify = jest.fn().mockResolvedValue(undefined);
    const svc = new RenewalReminderService({
      courseOrderMapper: {
        listPendingHoldOrdersBetween: jest.fn().mockResolvedValue([order]),
      } as never,
      systemConfigService: {
        getAutoRenewalUrgentRemindHours: jest.fn().mockResolvedValue(48),
      } as never,
      notificationPort: { dispatchAfterCommit: notify },
      now: () => NOW_MS,
    });

    const res = await svc.sendT24hRenewalReminders(NOW);
    expect(res.remindedCount).toBe(1);
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'PRE_SCHEDULE_REMINDER', orderId: order.id })
    );
  });

  it('skips FIXED order with < 12h total lead time and TEMP order with < 2h total lead time', async () => {
    const fixedShort = makePreOrder({
      id: 'ord_fix_short',
      preScheduleKind: 'FIXED',
      createdAt: new Date(NOW_MS - 2 * HOUR),
      overdueCancelAt: new Date(NOW_MS + 8 * HOUR), // total 10h < 12h
    });
    const tempShort = makePreOrder({
      id: 'ord_tmp_short',
      preScheduleKind: 'TEMP',
      createdAt: new Date(NOW_MS - 0.5 * HOUR),
      overdueCancelAt: new Date(NOW_MS + 1 * HOUR), // total 1.5h < 2h
    });
    const notify = jest.fn().mockResolvedValue(undefined);
    const svc = new RenewalReminderService({
      courseOrderMapper: {
        listPendingHoldOrdersBetween: jest.fn().mockResolvedValue([fixedShort, tempShort]),
      } as never,
      systemConfigService: {
        getAutoRenewalUrgentRemindHours: jest.fn().mockResolvedValue(48),
      } as never,
      notificationPort: { dispatchAfterCommit: notify },
      now: () => NOW_MS,
    });

    const res = await svc.sendT24hRenewalReminders(NOW);
    expect(res.remindedCount).toBe(0);
    expect(notify).not.toHaveBeenCalled();
  });

  it('reminds TEMP order at overdueCancelAt - 1h when total lead time >= 2h', async () => {
    const order = makePreOrder({
      id: 'ord_tmp_ok',
      preScheduleKind: 'TEMP',
      createdAt: new Date(NOW_MS - 3 * HOUR),
      overdueCancelAt: new Date(NOW_MS + 0.5 * HOUR), // total 3.5h >= 2h, within 1h window
    });
    const notify = jest.fn().mockResolvedValue(undefined);
    const svc = new RenewalReminderService({
      courseOrderMapper: {
        listPendingHoldOrdersBetween: jest.fn().mockResolvedValue([order]),
      } as never,
      systemConfigService: {
        getAutoRenewalUrgentRemindHours: jest.fn().mockResolvedValue(48),
      } as never,
      notificationPort: { dispatchAfterCommit: notify },
      now: () => NOW_MS,
    });

    const res = await svc.sendT24hRenewalReminders(NOW);
    expect(res.remindedCount).toBe(1);
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'PRE_SCHEDULE_REMINDER', orderId: 'ord_tmp_ok' })
    );
  });

  it('reminds holder for parentless trial student (parentAccountId=null) with isTrialNoParent=true and still sends PROOF_PENDING_URGENT', async () => {
    const trialNoProof = makePreOrder({
      id: 'ord_trial_1',
      parentAccountId: null,
      hasProof: false,
      createdAt: new Date(NOW_MS - 37 * HOUR),
      overdueCancelAt: new Date(NOW_MS + 11 * HOUR),
    });
    const trialWithProof = makePreOrder({
      id: 'ord_trial_2',
      parentAccountId: null,
      hasProof: true,
      createdAt: new Date(NOW_MS - 37 * HOUR),
      overdueCancelAt: new Date(NOW_MS + 11 * HOUR),
    });
    const notify = jest.fn().mockResolvedValue(undefined);
    const svc = new RenewalReminderService({
      courseOrderMapper: {
        listPendingHoldOrdersBetween: jest.fn().mockResolvedValue([trialNoProof, trialWithProof]),
      } as never,
      systemConfigService: {
        getAutoRenewalUrgentRemindHours: jest.fn().mockResolvedValue(48),
      } as never,
      notificationPort: { dispatchAfterCommit: notify },
      now: () => NOW_MS,
    });

    const res = await svc.sendT24hRenewalReminders(NOW);
    expect(res.remindedCount).toBe(1);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'PRE_SCHEDULE_REMINDER',
        orderId: 'ord_trial_1',
        parentAccountId: null,
        isTrialNoParent: true,
      })
    );
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'PROOF_PENDING_URGENT', orderId: 'ord_trial_2' })
    );
  });
});

describe('Phase 3: AutoRenewalNotificationAdapter & M4B Templates', () => {
  it('renders all 5 M4B bilingual templates cleanly', () => {
    const keys = [
      'M4B_PRE_SCHEDULE_CREATED',
      'M4B_PRE_SCHEDULE_REMINDER',
      'M4B_PRE_SCHEDULE_UPDATED',
      'M4B_PRE_SCHEDULE_PARENT_CANCELLED',
      'M4B_PRE_SCHEDULE_OVERDUE_RELEASED',
    ] as const;

    for (const templateKey of keys) {
      const rendered = renderNotificationTemplate({
        templateKey,
        businessView: 'PARENT',
        isGroupClass: false,
        payload: {
          orderNo: 'ord_pre_100',
          student: { canonicalEnglishName: 'Leo', petName: 'XiaoBao' },
          teacherName: 'Teacher Anna',
          deadlineAt: '2026-12-30 12:00',
          price: { tierPoints: 20, totalLessons: 4, totalPoints: 80 },
        },
      });
      expect(rendered.titleZh.length).toBeGreaterThan(0);
      expect(rendered.titleEn.length).toBeGreaterThan(0);
      expect(rendered.emailSubjectZh.length).toBeGreaterThan(0);
      expect(rendered.emailSubjectEn.length).toBeGreaterThan(0);
    }
  });

  it('uses orderId-anchored dedup keys, email rules, and zero teacher notifications', async () => {
    const order = makePreOrder();
    const enqueued: NotificationDispatchItem[][] = [];
    const adapter = new AutoRenewalNotificationAdapter({
      db: makeMockDb(),
      notificationCenterService: {
        isReady: () => true,
        enqueueInTx: jest.fn(async (_c, items: NotificationDispatchItem[]) => {
          enqueued.push(items);
          return { insertedIds: [] };
        }),
        flushPostCommit: jest.fn().mockResolvedValue(undefined),
      } as never,
      courseOrderMapper: { findById: jest.fn().mockResolvedValue(order) } as never,
      studentProfileMapper: {
        findById: jest.fn().mockResolvedValue({
          id: 'stu_100',
          accountId: 'par_100',
          nickname: 'Leo',
          realName: null,
        }),
      } as never,
      teacherProfileMapper: {
        findById: jest.fn().mockResolvedValue({ id: 'tch_100', displayName: 'Anna' }),
      } as never,
      timeslotMapper: { listByOrderId: jest.fn().mockResolvedValue([]) } as never,
      adminAccountMapper: { findPermanentPrimaryActive: jest.fn().mockResolvedValue(null) } as never,
    });

    await adapter.dispatchAfterCommit({
      type: 'PRE_SCHEDULE_CREATED',
      orderId: order.id,
      targetKey: '',
      kind: 'ONE_ON_ONE',
      holderAccountId: 'mon_acc_1',
      parentAccountId: 'par_100',
    });
    await adapter.dispatchAfterCommit({
      type: 'PRE_SCHEDULE_UPDATED',
      orderId: order.id,
      targetKey: '',
      kind: 'ONE_ON_ONE',
      holderAccountId: 'mon_acc_1',
      parentAccountId: 'par_100',
      editVersion: 2,
    });
    await adapter.dispatchAfterCommit({
      type: 'PRE_SCHEDULE_PARENT_CANCELLED',
      orderId: order.id,
      targetKey: '',
      kind: 'ONE_ON_ONE',
      holderAccountId: 'mon_acc_1',
      parentAccountId: 'par_100',
    });
    await adapter.dispatchAfterCommit({
      type: 'PRE_SCHEDULE_OVERDUE_RELEASED',
      orderId: order.id,
      targetKey: '',
      kind: 'ONE_ON_ONE',
      holderAccountId: 'mon_acc_1',
      parentAccountId: 'par_100',
    });

    expect(enqueued[0]).toHaveLength(1);
    expect(enqueued[0][0]).toMatchObject({
      recipientAccountId: 'par_100',
      businessView: 'PARENT',
      controlledTag: 'RENEWAL_REMINDER',
      sendEmail: true,
      dedupKey: `PRE_SCHED_CREATED:${order.id}`,
    });

    expect(enqueued[1][0]).toMatchObject({
      recipientAccountId: 'par_100',
      sendEmail: true,
      dedupKey: `PRE_SCHED_UPDATED:${order.id}:2`,
    });

    expect(enqueued[2]).toHaveLength(1);
    expect(enqueued[2][0]).toMatchObject({
      recipientAccountId: 'mon_acc_1',
      businessView: 'MONITOR',
      cardSurface: 'NEUTRAL',
      sendEmail: false,
      dedupKey: `PRE_SCHED_PARENT_CANCEL:${order.id}`,
    });

    expect(enqueued[3]).toHaveLength(2);
    expect(enqueued[3].every((i) => i.sendEmail === false)).toBe(true);
    expect(enqueued[3].every((i) => i.businessView !== 'TEACHER')).toBe(true);
    expect(enqueued[3][0].dedupKey).toBe(`PRE_SCHED_OVERDUE:${order.id}`);
  });
});

describe('Phase 3: SlotOverrideService protection', () => {
  it.each(['OPEN', 'LEAVE'] as const)(
    'blocks %s on an active PRE_SCHEDULE_HOLD slot with 409 SLOT_CONFLICT_DETECTED',
    async (action) => {
      const occupancy: TeacherSlotOccupancyRecord = {
        id: 'occ_1',
        teacherId: 'tch_100',
        lessonDate: '2026-12-30',
        slotStartAt: '19:00',
        slotEndAt: '19:30',
        lessonStartAt: new Date('2026-12-30T11:00:00.000Z'),
        lessonEndAt: new Date('2026-12-30T11:30:00.000Z'),
        occupancyKind: 'PRE_SCHEDULE_HOLD',
        timeslotId: null,
        renewalOrderId: 'ord_pre_100',
        holdStudentProfileId: 'stu_100',
        holdClassId: null,
        createdAt: NOW,
        updatedAt: NOW,
      };
      const svc = new SlotOverrideService({
        db: makeMockDb(),
        slotOverrideMapper: {
          findOneForUpdate: jest.fn().mockResolvedValue(null),
          upsertOverride: jest.fn(),
        } as never,
        occupancyMapper: {
          findByTeacherInRange: jest.fn().mockResolvedValue([occupancy]),
        } as never,
        now: () => NOW_MS,
      });

      await expect(
        svc.applyAction(
          { teacherId: 'tch_100', lessonDate: '2026-12-30', slotStartAt: '19:00', action },
          { accountId: 'tch_acc_1', role: 'TEACHER', teacherProfileId: 'tch_100' }
        )
      ).rejects.toMatchObject({ statusCode: 409, errorCode: 'SLOT_CONFLICT_DETECTED' });
    }
  );
});

describe('Phase 3: CalendarGridService PRE_SCHEDULE_HOLD projection', () => {
  const holdOccupancy: TeacherSlotOccupancyRecord = {
    id: 'occ_pre_1',
    teacherId: 'tch_100',
    lessonDate: '2026-12-28',
    slotStartAt: '19:00',
    slotEndAt: '19:30',
    lessonStartAt: new Date('2026-12-28T11:00:00.000Z'),
    lessonEndAt: new Date('2026-12-28T11:30:00.000Z'),
    occupancyKind: 'PRE_SCHEDULE_HOLD',
    timeslotId: null,
    renewalOrderId: 'ord_pre_100',
    holdStudentProfileId: 'stu_100',
    holdClassId: null,
    createdAt: NOW,
    updatedAt: NOW,
  };

  function makeGridService(order: CourseOrderRecord) {
    return new CalendarGridService({
      timeslotMapper: {
        findTeacherLessonsInRange: jest.fn().mockResolvedValue([]),
      } as never,
      occupancyMapper: {
        findByTeacherInRange: jest.fn().mockResolvedValue([holdOccupancy]),
      } as never,
      slotOverrideMapper: {
        findByTeacherInRange: jest.fn().mockResolvedValue([]),
      } as never,
      studentProfileMapper: {
        findByIds: jest
          .fn()
          .mockResolvedValue(new Map([['stu_100', { englishName: 'Leo', studentNote: null }]])),
      } as never,
      courseOrderMapper: {
        findById: jest.fn().mockResolvedValue(order),
      } as never,
      teacherProfileMapper: {
        findById: jest.fn().mockResolvedValue({
          id: 'tch_100',
          displayName: 'Anna',
          monitorProfileId: 'mon_1',
          classinQrKey: null,
        }),
      } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue({
          teacherId: 'tch_100',
          displayName: 'Anna',
          monitorProfileId: 'mon_1',
          status: 'ACTIVE',
          resignationDate: null,
          currentPriceTierId: 'tier_20',
          currentPricePoints: 20,
          pendingPriceSchedule: null,
          weeklyTemplate: {},
        }),
      } as never,
      cycleAnchorDate: '2026-12-28',
      now: () => NOW_MS,
    });
  }

  it('strips orderId/hasProof/overdueCancelAt in teacher view while preserving canonical English name', async () => {
    const order = makePreOrder({ preScheduleKind: 'TEMP', hasProof: true });
    const svc = makeGridService(order);

    const grid = await svc.getTeacherWeekGrid(
      { teacherId: 'tch_100', weekIndex: 1 },
      { accountId: 'tch_acc_1', role: 'TEACHER', teacherProfileId: 'tch_100' }
    );
    const day = grid.days.find((d) => d.lessonDate === '2026-12-28')!;
    const cell = day.cells['19:00'];

    expect(cell.color).toBe('PRE_SCHEDULE_TEMP_HOLD');
    expect(cell.studentEnglishName).toBe('Leo');
    expect(cell.isReadOnly).toBe(true);
    expect(cell.orderId).toBeUndefined();
    expect(cell.hasProof).toBeUndefined();
    expect(cell.overdueCancelAt).toBeUndefined();
    expect(cell.preScheduleKind).toBeUndefined();
    expect(cell.studentProfileId).toBeUndefined();
  });

  it('returns drawer metadata for responsible monitor and masks cross-monitor', async () => {
    const order = makePreOrder({ preScheduleKind: 'FIXED', hasProof: true });
    const svc = makeGridService(order);

    const ownGrid = await svc.getTeacherWeekGrid(
      { teacherId: 'tch_100', weekIndex: 1 },
      { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_1' }
    );
    const ownCell = ownGrid.days.find((d) => d.lessonDate === '2026-12-28')!.cells['19:00'];
    expect(ownCell.color).toBe('PRE_SCHEDULE_FIXED_HOLD');
    expect(ownCell.orderId).toBe('ord_pre_100');
    expect(ownCell.hasProof).toBe(true);
    expect(ownCell.preScheduleKind).toBe('FIXED');

    const crossGrid = await svc.getTeacherWeekGrid(
      { teacherId: 'tch_100', weekIndex: 1 },
      { accountId: 'mon_acc_other', role: 'MONITOR', monitorProfileId: 'mon_other' }
    );
    const crossCell = crossGrid.days.find((d) => d.lessonDate === '2026-12-28')!.cells['19:00'];
    expect(crossCell.color).toBe('PRE_SCHEDULE_FIXED_HOLD');
    expect(crossCell.isReadOnly).toBe(true);
    expect(crossCell.orderId).toBeUndefined();
    expect(crossCell.studentEnglishName).toBeUndefined();
    expect(crossCell.hasProof).toBeUndefined();
  });
});

describe('Phase 3: ReportCalculators & OpsTodoAggregateAdapter', () => {
  it('routes paid PRE_SCHEDULED into purchase_points_manual or purchase_points_trial', () => {
    const facts = buildFinanceFacts(
      {
        purchases: [
          {
            holder_account_id: 'mon_acc_1',
            order_kind: 'ONE_ON_ONE',
            source: 'PRE_SCHEDULED',
            is_trial_at_paid: false,
            received_points_sum: '80',
          },
          {
            holder_account_id: 'mon_acc_1',
            order_kind: 'ONE_ON_ONE',
            source: 'PRE_SCHEDULED',
            is_trial_at_paid: true,
            received_points_sum: '20',
          },
        ],
        deductions: [],
        transfers: [],
        salaries: [],
      },
      NOW
    );

    const manual = facts.find(
      (f) => f.scopeType === 'PLATFORM' && f.metricKey === 'purchase_points_manual'
    );
    const trial = facts.find(
      (f) => f.scopeType === 'PLATFORM' && f.metricKey === 'purchase_points_trial'
    );
    expect(manual?.valueNum).toBe(80);
    expect(trial?.valueNum).toBe(20);
  });

  it('surfaces overdue proof-pending PRE_SCHEDULED orders as urgent RENEWAL todos in Tab 3', async () => {
    const urgentOrder = makePreOrder({
      hasProof: true,
      overdueCancelAt: new Date(NOW_MS - 60_000),
    });
    const adapter = new OpsTodoAggregateAdapter({
      substitutionTicketMapper: {
        findActivePendingTicketsForTab3: jest.fn().mockResolvedValue([]),
      } as never,
      attendanceAnomalyMapper: { list: jest.fn().mockResolvedValue([]) } as never,
      courseOrderMapper: { listByFilter: jest.fn().mockResolvedValue([urgentOrder]) } as never,
      transferOrderMapper: { list: jest.fn().mockResolvedValue([]) } as never,
      teacherSalaryReportMapper: { list: jest.fn().mockResolvedValue([]) } as never,
      teacherProfileMapper: {
        findAllWithDetails: jest.fn().mockResolvedValue([
          { id: 'tch_100', displayName: 'Anna', monitorProfileId: 'mon_1' },
        ]),
      } as never,
      monitorProfileMapper: {
        findById: jest.fn().mockResolvedValue({ id: 'mon_1', accountId: 'mon_acc_1', displayName: 'Mon 1' }),
        findAllActiveMinimal: jest.fn().mockResolvedValue([
          { id: 'mon_1', accountId: 'mon_acc_1', displayName: 'Mon 1' },
        ]),
      } as never,
      timeslotMapper: { findByIds: jest.fn().mockResolvedValue([]) } as never,
      classMapper: { findByIds: jest.fn().mockResolvedValue(new Map()) } as never,
      studentProfileMapper: {
        findNamesByIds: jest
          .fn()
          .mockResolvedValue(new Map([['stu_100', { englishName: 'Leo', nickname: 'Leo' }]])),
      } as never,
      now: () => NOW_MS,
    });

    const todos = await adapter.getOpsTodos({
      role: 'monitor',
      accountId: 'mon_acc_1',
      monitorProfileId: 'mon_1',
      nowMs: NOW_MS,
      query: { ownership: 'MINE', category: 'RENEWAL', limit: 20 } as never,
    });

    expect(todos.counts.RENEWAL).toBe(1);
    expect(todos.items[0]).toMatchObject({
      todoType: 'RENEWAL',
      severity: 'urgent',
      tierRank: 1,
      orderId: urgentOrder.id,
      badgeCode: 'RENEWAL_PROOF_PENDING_REVIEW',
    });
  });
});

describe('Phase 2 Follow-up: CourseOrderService tier-change guard', () => {
  it('throws 403 FORBIDDEN_NOT_HOLDER when non-holder edits slots onto a different price tier', async () => {
    const existing = makePreOrder({
      holderAccountId: 'other_holder_acc',
      totalLessons: 1,
      expectedPoints: 20,
      receivedPoints: 20,
      overdueCancelAt: new Date(NOW_MS + 48 * HOUR),
      createdAt: NOW,
    });
    const svc = new CourseOrderService({
      db: makeMockDb(),
      courseOrderMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue(existing),
      } as never,
      courseOrderItemMapper: {
        listByOrderId: jest.fn().mockResolvedValue([
          { lineNo: 1, priceTierId: 'tier_20', priceTierPoints: 20, lessonCount: 1, allocatedPoints: 20 },
        ]),
        deleteByOrderId: jest.fn(),
        bulkInsert: jest.fn(),
      } as never,
      studentProfileMapper: {
        findById: jest.fn().mockResolvedValue({ id: 'stu_100', status: 'ACTIVE', accountId: 'par_100' }),
      } as never,
      teacherProfileMapper: {
        findById: jest.fn().mockResolvedValue({
          id: 'tch_100',
          status: 'ACTIVE',
          monitorProfileId: 'mon_1',
          resignationDate: null,
        }),
      } as never,
      monitorProfileMapper: {
        findByAccountId: jest.fn().mockResolvedValue({ id: 'mon_1', accountId: 'mon_acc_1' }),
      } as never,
      scheduleHoldPort: {
        isReady: () => true,
        swapExplicitHolds: jest.fn().mockResolvedValue(undefined),
      } as never,
      teacherPricingPort: {
        getEffectiveTierOnDate: jest.fn().mockResolvedValue({ tierId: 'tier_30', points: 30 }),
      } as never,
      now: () => NOW_MS,
    });

    await expect(
      svc.updateAutoRenewalOrder(
        { accountId: 'mon_acc_1', role: 'MONITOR', monitorProfileId: 'mon_1' } as never,
        existing.id,
        {
          expectedEditVersion: 0,
          lessonCount: 1,
          receivedPoints: 20,
          preScheduleSlots: [{ lessonDate: '2026-12-30', slotStartAt: '19:00' }],
        }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_NOT_HOLDER' });
  });
});
