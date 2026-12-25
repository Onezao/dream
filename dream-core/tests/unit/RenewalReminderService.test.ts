/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  RenewalReminderService,
  type AutoRenewalNotificationEvent,
  type CourseOrderRecord,
  type RenewalReminderServiceDeps,
} from '../../src/index.js';

const NOW_UTC8 = new Date('2026-02-03T01:30:00Z');
const MS_PER_HOUR = 3_600_000;

function hoursAfterNow(hours: number): Date {
  return new Date(NOW_UTC8.getTime() + hours * MS_PER_HOUR);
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
    renewalCycleStart: '2026-02-02',
    renewalTargetKey: '1v1:stu000000001:tch000000001',
    holdSkippedWeeks: null,
    overdueCancelAt: hoursAfterNow(23),
    preScheduleKind: null,
    idempotencyKey: null,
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

function makeGroupOrder(overrides: Partial<CourseOrderRecord> = {}): CourseOrderRecord {
  return makeOrder({
    orderKind: 'GROUP',
    studentProfileId: null,
    parentAccountId: null,
    intendedTeacherProfileId: null,
    classId: 'cls000000001',
    holderAccountId: 'accMon00001',
    renewalTargetKey: 'grp:cls000000001',
    ...overrides,
  });
}

interface ReminderHarness {
  service: RenewalReminderService;
  courseOrderMapper: { listPendingHoldOrdersBetween: jest.Mock };
  systemConfigService: { getAutoRenewalUrgentRemindHours: jest.Mock };
  notificationPort: { dispatchAfterCommit: jest.Mock };
  logger: { warn: jest.Mock };
}

function buildService(
  overrides: Partial<RenewalReminderServiceDeps> = {},
  hours = 48
): ReminderHarness {
  const courseOrderMapper = {
    listPendingHoldOrdersBetween: jest.fn().mockResolvedValue([]),
  };
  const systemConfigService = {
    getAutoRenewalUrgentRemindHours: jest.fn().mockResolvedValue(hours),
  };
  const notificationPort = {
    dispatchAfterCommit: jest.fn().mockResolvedValue(undefined),
  };
  const logger = { warn: jest.fn() };

  const service = new RenewalReminderService({
    courseOrderMapper: courseOrderMapper as never,
    systemConfigService: systemConfigService as never,
    notificationPort: notificationPort as never,
    logger,
    now: () => NOW_UTC8.getTime(),
    ...overrides,
  });

  return { service, courseOrderMapper, systemConfigService, notificationPort, logger };
}

function dispatchedTypes(notificationPort: { dispatchAfterCommit: jest.Mock }): string[] {
  return notificationPort.dispatchAfterCommit.mock.calls.map(
    ([event]: [AutoRenewalNotificationEvent]) => event.type
  );
}

describe('RenewalReminderService.sendT24hRenewalReminders', () => {
  it('dispatches a T-24h reminder for a 1v1 order inside the 24h window', async () => {
    const h = buildService();
    const order = makeOrder({ overdueCancelAt: hoursAfterNow(23) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 1 });
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith({
      type: 'T24H_REMINDER',
      orderId: order.id,
      targetKey: order.renewalTargetKey,
      kind: 'ONE_ON_ONE',
      holderAccountId: order.holderAccountId,
      parentAccountId: order.parentAccountId,
      classId: null,
      overdueCancelAt: order.overdueCancelAt,
      cycleStart: order.renewalCycleStart,
    });
  });

  it('fires a 1v1 reminder on the exact T-24h boundary', async () => {
    const h = buildService();
    const order = makeOrder({ overdueCancelAt: hoursAfterNow(24) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 1 });
    expect(dispatchedTypes(h.notificationPort)).toEqual(['T24H_REMINDER']);
  });

  it('does not fire a 1v1 reminder before the T-24h window opens', async () => {
    const h = buildService();
    const order = makeOrder({ overdueCancelAt: hoursAfterNow(25) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 0 });
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('skips orders already past overdue_cancel_at (release service owns them)', async () => {
    const h = buildService();
    const order = makeOrder({ overdueCancelAt: hoursAfterNow(-1) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 0 });
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('skips an order whose overdue_cancel_at equals now', async () => {
    const h = buildService();
    const order = makeOrder({ overdueCancelAt: new Date(NOW_UTC8) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 0 });
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('skips an order without overdue_cancel_at', async () => {
    const h = buildService();
    const order = makeOrder({ overdueCancelAt: null });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 0 });
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('skips an order without a renewal target key', async () => {
    const h = buildService();
    const order = makeOrder({ renewalTargetKey: null, overdueCancelAt: hoursAfterNow(23) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 0 });
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('fires a group reminder inside the default 48h window', async () => {
    const h = buildService(undefined, 48);
    // earliest start = overdue + 24h; remindAt = overdue - 24h.
    const order = makeGroupOrder({ overdueCancelAt: hoursAfterNow(23) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 1 });
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith({
      type: 'GROUP_T48H_REMINDER',
      orderId: order.id,
      targetKey: order.renewalTargetKey,
      kind: 'GROUP',
      holderAccountId: order.holderAccountId,
      parentAccountId: null,
      classId: order.classId,
      overdueCancelAt: order.overdueCancelAt,
      cycleStart: order.renewalCycleStart,
    });
  });

  it('does not fire a group reminder outside the default 48h window', async () => {
    const h = buildService(undefined, 48);
    const order = makeGroupOrder({ overdueCancelAt: hoursAfterNow(25) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 0 });
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('fires a group reminder earlier when configured to 72h', async () => {
    const h = buildService(undefined, 72);
    // remindAt = overdue + 24h - 72h = overdue - 48h.
    const order = makeGroupOrder({ overdueCancelAt: hoursAfterNow(25) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 1 });
    expect(dispatchedTypes(h.notificationPort)).toEqual(['GROUP_T48H_REMINDER']);
  });

  it('does not fire a group reminder when configured to 24h (window starts at the deadline)', async () => {
    const h = buildService(undefined, 24);
    const order = makeGroupOrder({ overdueCancelAt: hoursAfterNow(1) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 0 });
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('fires a group reminder exactly at the configured remindAt boundary', async () => {
    const h = buildService(undefined, 48);
    // remindAt = overdue + 24h - 48h = overdue - 24h, so overdue 24h away lands on remindAt.
    const order = makeGroupOrder({ overdueCancelAt: hoursAfterNow(24) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 1 });
    expect(dispatchedTypes(h.notificationPort)).toEqual(['GROUP_T48H_REMINDER']);
  });

  it('dispatches PROOF_PENDING_URGENT instead of a reminder for proof-pending orders', async () => {
    const h = buildService();
    const order = makeOrder({ hasProof: true, overdueCancelAt: hoursAfterNow(23) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 0 });
    expect(dispatchedTypes(h.notificationPort)).toEqual(['PROOF_PENDING_URGENT']);
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'PROOF_PENDING_URGENT',
        orderId: order.id,
        overdueCancelAt: order.overdueCancelAt,
      })
    );
  });

  it('does not dispatch a proof-pending urgent event before the configured lead', async () => {
    const h = buildService(undefined, 48);
    // Lead = overdue - 48h; overdue 49h away leaves 1h until the lead opens.
    const order = makeOrder({ hasProof: true, overdueCancelAt: hoursAfterNow(49) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 0 });
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('dispatches a proof-pending urgent event exactly at the configured lead', async () => {
    const h = buildService(undefined, 48);
    const order = makeOrder({ hasProof: true, overdueCancelAt: hoursAfterNow(48) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 0 });
    expect(dispatchedTypes(h.notificationPort)).toEqual(['PROOF_PENDING_URGENT']);
  });

  it('does not dispatch a proof-pending urgent event for past-due orders', async () => {
    const h = buildService(undefined, 48);
    const order = makeOrder({ hasProof: true, overdueCancelAt: hoursAfterNow(-1) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 0 });
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('swallows notification failures, logs them and keeps the reminder count', async () => {
    const h = buildService();
    const order = makeOrder({ overdueCancelAt: hoursAfterNow(23) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);
    h.notificationPort.dispatchAfterCommit.mockRejectedValue(new Error('smtp down'));

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 1 });
    expect(h.logger.warn).toHaveBeenCalledWith(
      '[RenewalReminder] notification dispatch failed',
      expect.objectContaining({ orderId: order.id, type: 'T24H_REMINDER', error: 'smtp down' })
    );
  });

  it('keeps scanning later eligible orders after one dispatch throws', async () => {
    const h = buildService();
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([
      makeOrder({ id: 'ord000000001', overdueCancelAt: hoursAfterNow(20) }),
      makeOrder({ id: 'ord000000002', overdueCancelAt: hoursAfterNow(21) }),
    ]);
    h.notificationPort.dispatchAfterCommit
      .mockRejectedValueOnce(new Error('first failed'))
      .mockResolvedValueOnce(undefined);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 2 });
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledTimes(2);
    expect(h.logger.warn).toHaveBeenCalledTimes(1);
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ orderId: 'ord000000002', type: 'T24H_REMINDER' })
    );
  });

  it('still counts reminders when no notification port is wired', async () => {
    const h = buildService({ notificationPort: undefined });
    const order = makeOrder({ overdueCancelAt: hoursAfterNow(23) });
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([order]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 1 });
  });

  it('scans a 72h horizon and counts only orders inside their windows', async () => {
    const h = buildService();
    h.courseOrderMapper.listPendingHoldOrdersBetween.mockResolvedValue([
      makeOrder({ id: 'ord000000001', overdueCancelAt: hoursAfterNow(20) }),
      makeOrder({ id: 'ord000000002', overdueCancelAt: hoursAfterNow(60) }),
      makeGroupOrder({ id: 'ord000000003', overdueCancelAt: hoursAfterNow(30) }),
      makeOrder({ id: 'ord000000004', overdueCancelAt: hoursAfterNow(-5) }),
    ]);

    const result = await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(result).toEqual({ remindedCount: 1 });
    expect(h.courseOrderMapper.listPendingHoldOrdersBetween).toHaveBeenCalledWith(
      NOW_UTC8,
      new Date(NOW_UTC8.getTime() + 72 * MS_PER_HOUR)
    );
    expect(dispatchedTypes(h.notificationPort)).toEqual(['T24H_REMINDER']);
  });

  it('reads the urgent reminder hours from the system config service', async () => {
    const h = buildService(undefined, 72);

    await h.service.sendT24hRenewalReminders(NOW_UTC8);

    expect(h.systemConfigService.getAutoRenewalUrgentRemindHours).toHaveBeenCalledTimes(1);
  });
});
