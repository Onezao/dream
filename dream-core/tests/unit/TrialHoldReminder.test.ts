/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import { AutoRenewalNotificationAdapter } from '../../src/modules/orders/AutoRenewalNotificationAdapter.js';
import { RenewalReminderService } from '../../src/modules/orders/RenewalReminderService.js';
import type {
  AutoRenewalNotificationEvent,
  CourseOrderRecord,
} from '../../src/modules/orders/orders.types.js';
import type { NotificationDispatchItem } from '../../src/modules/notification/notification.types.js';

function createMockDb(): DatabaseService {
  const client = { query: jest.fn() } as unknown as PoolClient;
  return {
    executeTx: jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client)),
    query: jest.fn(),
  } as unknown as DatabaseService;
}

function makeTrialHoldOrder(overrides: Partial<CourseOrderRecord> = {}): CourseOrderRecord {
  const classStart = new Date('2026-05-02T10:00:00.000Z');
  const overdueCancelAt = new Date(classStart.getTime() - 3 * 3_600_000); // T-3h
  return {
    id: 'ord_trial_01',
    source: 'PRE_SCHEDULED',
    preScheduleKind: 'TEMP',
    orderKind: 'ONE_ON_ONE',
    status: 'PENDING_CONFIRM',
    studentProfileId: 'stu_trial001',
    parentAccountId: null,
    holderAccountId: 'acc_mon00001',
    classId: null,
    intendedTeacherProfileId: 'tch_00000001',
    totalLessons: 1,
    expectedPoints: 18,
    receivedPoints: 18,
    hasProof: false,
    renewalTargetKey: '',
    overdueCancelAt,
    createdAt: new Date(classStart.getTime() - 5 * 3_600_000), // created 5h before class (>= 4h)
    updatedAt: new Date(classStart.getTime() - 5 * 3_600_000),
    ...overrides,
  } as CourseOrderRecord;
}

describe('Parentless Trial HOLD T-4h Reminder', () => {
  it('triggers PRE_SCHEDULE_REMINDER with isTrialNoParent=true at T-4h when created >= 4h before class', async () => {
    const order = makeTrialHoldOrder();
    const dispatched: AutoRenewalNotificationEvent[] = [];
    const reminderService = new RenewalReminderService({
      courseOrderMapper: {
        findById: jest.fn(async () => order),
        listPendingHoldOrdersBetween: jest.fn(async () => [order]),
      } as never,
      systemConfigService: {
        getAutoRenewalUrgentRemindHours: jest.fn(async () => 48),
      } as never,
      notificationPort: {
        dispatchAfterCommit: jest.fn(async (event) => {
          dispatched.push(event);
        }),
      },
    });

    // At T-4h (1h before overdueCancelAt)
    const nowAtT4h = new Date(order.overdueCancelAt!.getTime() - 1 * 3_600_000);
    const result = await reminderService.sendT24hRenewalReminders(nowAtT4h);

    expect(result.remindedCount).toBe(1);
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0].type).toBe('PRE_SCHEDULE_REMINDER');
    expect(dispatched[0].isTrialNoParent).toBe(true);
    expect(dispatched[0].parentAccountId).toBeNull();
  });

  it('skips duplicate reminder when created < 4h before class', async () => {
    const classStart = new Date('2026-05-02T10:00:00.000Z');
    const overdueCancelAt = new Date(classStart.getTime() - 3 * 3_600_000);
    const order = makeTrialHoldOrder({
      createdAt: new Date(classStart.getTime() - 3.5 * 3_600_000), // 0.5h lead before overdueCancelAt (< 1h)
      overdueCancelAt,
    });
    const dispatched: AutoRenewalNotificationEvent[] = [];
    const reminderService = new RenewalReminderService({
      courseOrderMapper: {
        findById: jest.fn(async () => order),
        listPendingHoldOrdersBetween: jest.fn(async () => [order]),
      } as never,
      systemConfigService: {
        getAutoRenewalUrgentRemindHours: jest.fn(async () => 48),
      } as never,
      notificationPort: {
        dispatchAfterCommit: jest.fn(async (event) => {
          dispatched.push(event);
        }),
      },
    });

    const outcome = await reminderService.sendOrderRenewalReminderById(
      order.id,
      new Date(overdueCancelAt.getTime() - 15 * 60_000)
    );
    expect(outcome).toEqual({ reminded: false, skippedReason: 'SHORT_LEAD_TIME_SKIPPED' });
    expect(dispatched).toHaveLength(0);
  });

  it('routes to ADMIN when holder is primary active admin, else MONITOR, with WARNING_YELLOW and email=false', async () => {
    const runAdapterCase = async (holderAccountId: string, primaryAdminAccountId: string) => {
      const enqueued: NotificationDispatchItem[] = [];
      const telemetry: Array<Record<string, unknown>> = [];
      const order = makeTrialHoldOrder({ holderAccountId });
      const adapter = new AutoRenewalNotificationAdapter({
        db: createMockDb(),
        notificationCenterService: {
          isReady: () => true,
          enqueueInTx: jest.fn(async (_c, items: NotificationDispatchItem[]) => {
            enqueued.push(...items);
            return { eventIds: [] };
          }),
          flushPostCommit: jest.fn(async () => undefined),
        } as never,
        courseOrderMapper: {
          findById: jest.fn(async () => order),
        } as never,
        studentProfileMapper: {
          findById: jest.fn(async () => ({ id: 'stu_trial001', nickname: 'MarkL0', accountId: null })),
        } as never,
        teacherProfileMapper: {
          findById: jest.fn(async () => ({ id: 'tch_00000001', displayName: 'Teacher Alice' })),
        } as never,
        timeslotMapper: {
          listByOrderId: jest.fn(async () => []),
        } as never,
        adminAccountMapper: {
          findPermanentPrimaryActive: jest.fn(async () => ({ accountId: primaryAdminAccountId })),
        } as never,
        onTelemetryEvent: (e) => telemetry.push({ ...e }),
      });

      await adapter.dispatchAfterCommit({
        type: 'PRE_SCHEDULE_REMINDER',
        orderId: order.id,
        targetKey: `PRE_SCHED_REMIND:${order.id}`,
        kind: 'ONE_ON_ONE',
        holderAccountId,
        parentAccountId: null,
        overdueCancelAt: order.overdueCancelAt,
        isTrialNoParent: true,
      });
      return { enqueued, telemetry };
    };

    const monitorRes = await runAdapterCase('acc_mon00001', 'acc_adm00001');
    const monitorItems = monitorRes.enqueued;
    expect(monitorItems).toHaveLength(1);
    expect(monitorItems[0].businessView).toBe('MONITOR');
    expect(monitorItems[0].sendEmail).toBe(false);
    expect(monitorItems[0].cardSurface).toBe('WARNING_YELLOW');
    expect(monitorItems[0].dedupKey).toBe('PRE_SCHED_REMIND:ord_trial_01:HOLDER');
    expect(monitorItems[0].bodyZh).toContain('MarkL0');
    expect(monitorItems[0].bodyZh).toContain('请及时跟进收款并确认订单');
    expect(monitorItems[0].actionLabelZh).toBe('去跟进确认');
    expect(monitorRes.telemetry).toEqual([
      {
        event: 'pre_schedule_reminder.trial_holder_dispatched',
        orderId: 'ord_trial_01',
        holderAccountId: 'acc_mon00001',
        kind: 'ONE_ON_ONE',
        businessView: 'MONITOR',
      },
    ]);

    const adminRes = await runAdapterCase('acc_adm00001', 'acc_adm00001');
    const adminItems = adminRes.enqueued;
    expect(adminItems).toHaveLength(1);
    expect(adminItems[0].businessView).toBe('ADMIN');
    expect(adminItems[0].sendEmail).toBe(false);
    expect(adminItems[0].cardSurface).toBe('WARNING_YELLOW');
    expect(adminItems[0].dedupKey).toBe('PRE_SCHED_REMIND:ord_trial_01:HOLDER');
    expect(adminRes.telemetry).toEqual([
      {
        event: 'pre_schedule_reminder.trial_holder_dispatched',
        orderId: 'ord_trial_01',
        holderAccountId: 'acc_adm00001',
        kind: 'ONE_ON_ONE',
        businessView: 'ADMIN',
      },
    ]);
  });
});
