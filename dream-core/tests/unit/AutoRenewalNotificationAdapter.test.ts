/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  AutoRenewalNotificationAdapter,
  type AutoRenewalNotificationAdapterDeps,
  type AutoRenewalNotificationEvent,
  type NotificationDispatchItem,
} from '../../src/index.js';

interface AdapterHarness {
  adapter: AutoRenewalNotificationAdapter;
  client: PoolClient;
  db: { executeTx: jest.Mock };
  notificationCenterService: {
    isReady: jest.Mock;
    enqueueInTx: jest.Mock;
    flushPostCommit: jest.Mock;
  };
  courseOrderMapper: { findById: jest.Mock };
  studentProfileMapper: { findById: jest.Mock };
  classMapper: { findById: jest.Mock };
  monitorProfileMapper: { findById: jest.Mock };
  adminAccountMapper: { findPermanentPrimaryActive: jest.Mock };
  logger: { error: jest.Mock };
}

function buildAdapter(
  overrides: Partial<Record<string, unknown>> = {}
): AdapterHarness {
  const client = { query: jest.fn(), release: jest.fn() } as unknown as PoolClient;
  const db = {
    executeTx: jest.fn(async (cb: (c: PoolClient) => Promise<unknown>) => cb(client)),
  };
  const notificationCenterService = {
    isReady: jest.fn().mockReturnValue(true),
    enqueueInTx: jest.fn().mockResolvedValue({
      notificationIds: [],
      recipientAccountIds: [],
      emailPayloads: [],
      flushed: false,
    }),
    flushPostCommit: jest.fn().mockResolvedValue(undefined),
  };
  const courseOrderMapper = { findById: jest.fn() };
  const studentProfileMapper = { findById: jest.fn() };
  const classMapper = { findById: jest.fn() };
  const monitorProfileMapper = { findById: jest.fn() };
  const adminAccountMapper = { findPermanentPrimaryActive: jest.fn().mockResolvedValue(null) };
  const logger = { error: jest.fn() };

  const deps: AutoRenewalNotificationAdapterDeps = {
    db: db as never,
    notificationCenterService: notificationCenterService as never,
    courseOrderMapper: courseOrderMapper as never,
    studentProfileMapper: studentProfileMapper as never,
    classMapper: classMapper as never,
    monitorProfileMapper: monitorProfileMapper as never,
    adminAccountMapper: adminAccountMapper as never,
    logger: logger as never,
    ...(overrides as Partial<AutoRenewalNotificationAdapterDeps>),
  };

  const adapter = new AutoRenewalNotificationAdapter(deps);

  return {
    adapter,
    client,
    db,
    notificationCenterService,
    courseOrderMapper,
    studentProfileMapper,
    classMapper,
    monitorProfileMapper,
    adminAccountMapper,
    logger,
  };
}

function makeEvent(overrides: Partial<AutoRenewalNotificationEvent> = {}): AutoRenewalNotificationEvent {
  return {
    type: 'FIRST_BILL',
    orderId: 'ord1',
    targetKey: '1v1:stu000000001:tch000000001',
    kind: 'ONE_ON_ONE',
    holderAccountId: 'accHolder001',
    parentAccountId: 'accParent001',
    classId: null,
    ...overrides,
  };
}

function makeOrder(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'ord1',
    orderKind: 'ONE_ON_ONE',
    studentProfileId: 'stu000000001',
    parentAccountId: 'accParent001',
    classId: null,
    holderAccountId: 'accHolder001',
    renewalCycleStart: '2026-02-02',
    ...overrides,
  };
}

function enqueuedItems(h: AdapterHarness): NotificationDispatchItem[] {
  return h.notificationCenterService.enqueueInTx.mock.calls[0][1];
}

describe('AutoRenewalNotificationAdapter', () => {
  it('dispatches a 1v1 FIRST_BILL to parent + holder with parent email, tag, card, dedup and route', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(makeOrder());

    await h.adapter.dispatchAfterCommit(makeEvent());

    expect(h.notificationCenterService.enqueueInTx).toHaveBeenCalledTimes(1);
    expect(h.notificationCenterService.enqueueInTx).toHaveBeenCalledWith(
      h.client,
      expect.any(Array)
    );
    expect(h.db.executeTx).toHaveBeenCalledWith(expect.any(Function));

    const items = enqueuedItems(h);
    expect(items).toHaveLength(2);

    expect(items[0]).toMatchObject({
      recipientAccountId: 'accParent001',
      businessView: 'PARENT',
      controlledTag: 'RENEWAL_REMINDER',
      cardSurface: 'WARNING_YELLOW',
      sendEmail: true,
      dedupKey: 'RENEWAL_BILL:ord1:2026-02-02',
      actionTargetRoute: '/orders/ord1',
      targetEntityType: 'COURSE_ORDER',
      targetEntityId: 'ord1',
    });
    expect(items[1]).toMatchObject({
      recipientAccountId: 'accHolder001',
      businessView: 'MONITOR',
      controlledTag: 'RENEWAL_REMINDER',
      cardSurface: 'WARNING_YELLOW',
      sendEmail: false,
      dedupKey: 'RENEWAL_BILL:ord1:2026-02-02',
    });

    expect(h.notificationCenterService.flushPostCommit).toHaveBeenCalledTimes(1);
  });

  it('dispatches a GROUP FIRST_BILL only to the monitor with sendEmail false and no parent', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(
      makeOrder({ orderKind: 'GROUP', studentProfileId: null, parentAccountId: null, classId: 'cls000000001' })
    );
    h.classMapper.findById.mockResolvedValue({ id: 'cls000000001', name: 'Group A', monitorProfileId: null });

    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'FIRST_BILL',
        orderId: 'ordGrp',
        targetKey: 'grp:cls000000001',
        kind: 'GROUP',
        holderAccountId: 'accMon00001',
        parentAccountId: null,
        classId: 'cls000000001',
      })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accMon00001',
      businessView: 'MONITOR',
      sendEmail: false,
      cardSurface: 'WARNING_YELLOW',
    });
    expect(items.some((item) => item.businessView === 'PARENT')).toBe(false);
    expect(h.studentProfileMapper.findById).not.toHaveBeenCalled();
  });

  it('dispatches a 1v1 ZERO_FREE_WEEKS to holder (email) + parent (no email) with dedicated dedup', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(makeOrder());

    await h.adapter.dispatchAfterCommit(
      makeEvent({ type: 'ZERO_FREE_WEEKS', cycleStart: '2026-02-02' })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accHolder001',
      businessView: 'MONITOR',
      cardSurface: 'WARNING_YELLOW',
      sendEmail: true,
      dedupKey: 'RENEWAL_ZERO_FREE:ord1:2026-02-02',
      actionTargetRoute: '/orders/ord1',
    });
    expect(items[1]).toMatchObject({
      recipientAccountId: 'accParent001',
      businessView: 'PARENT',
      cardSurface: 'WARNING_YELLOW',
      sendEmail: false,
      dedupKey: 'RENEWAL_ZERO_FREE:ord1:2026-02-02',
    });
  });

  it('dispatches a GROUP ZERO_FREE_WEEKS only to the monitor with email and no parent', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(
      makeOrder({
        orderKind: 'GROUP',
        studentProfileId: null,
        parentAccountId: null,
        classId: 'cls000000001',
      })
    );
    h.classMapper.findById.mockResolvedValue({
      id: 'cls000000001',
      name: 'Group A',
      monitorProfileId: null,
    });

    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'ZERO_FREE_WEEKS',
        orderId: 'ordGrp',
        targetKey: 'grp:cls000000001',
        kind: 'GROUP',
        holderAccountId: 'accMon00001',
        parentAccountId: null,
        classId: 'cls000000001',
        cycleStart: '2026-02-02',
      })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accMon00001',
      businessView: 'MONITOR',
      sendEmail: true,
      cardSurface: 'WARNING_YELLOW',
      dedupKey: 'RENEWAL_ZERO_FREE:ordGrp:2026-02-02',
      actionTargetRoute: '/orders/ordGrp',
    });
    expect(items.some((item) => item.businessView === 'PARENT')).toBe(false);
    expect(h.studentProfileMapper.findById).not.toHaveBeenCalled();
  });

  it('dispatches a GROUP_T48H_REMINDER only to the monitor with sendEmail false', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(
      makeOrder({ orderKind: 'GROUP', classId: 'cls000000001' })
    );

    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'GROUP_T48H_REMINDER',
        orderId: 'ordGrp',
        targetKey: 'grp:cls000000001',
        kind: 'GROUP',
        holderAccountId: 'accMon00001',
        parentAccountId: null,
        classId: 'cls000000001',
      })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accMon00001',
      businessView: 'MONITOR',
      sendEmail: false,
      dedupKey: 'RENEWAL_T48H:ordGrp:2026-02-02',
      cardSurface: 'WARNING_YELLOW',
    });
  });

  it('dispatches a GROUP OVERDUE_RELEASED only to the monitor with sendEmail false', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(
      makeOrder({ orderKind: 'GROUP', classId: 'cls000000001' })
    );

    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'OVERDUE_RELEASED',
        orderId: 'ordGrp',
        targetKey: 'grp:cls000000001',
        kind: 'GROUP',
        holderAccountId: 'accMon00001',
        parentAccountId: null,
        classId: 'cls000000001',
        reason: '已逾期自动作废',
      })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accMon00001',
      businessView: 'MONITOR',
      sendEmail: false,
      dedupKey: 'RENEWAL_OVERDUE:ordGrp:2026-02-02',
      cardSurface: 'WARNING_YELLOW',
    });
    expect(items.some((item) => item.businessView === 'PARENT')).toBe(false);
  });

  it('dispatches a 1v1 T24H_REMINDER to the parent with sendEmail true', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(makeOrder());

    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'T24H_REMINDER',
      })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accParent001',
      businessView: 'PARENT',
      sendEmail: true,
      dedupKey: 'RENEWAL_T24H:ord1:2026-02-02',
      cardSurface: 'WARNING_YELLOW',
    });
  });

  it('dispatches PROOF_PENDING_URGENT to holder + permanent admin with URGENT_RED and email', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(makeOrder());
    h.adminAccountMapper.findPermanentPrimaryActive.mockResolvedValue({
      id: 'adm000000001',
      accountId: 'accAdmin001',
      displayName: 'Admin',
      status: 'ACTIVE',
      isPermanentPrimary: true,
    });

    await h.adapter.dispatchAfterCommit(
      makeEvent({ type: 'PROOF_PENDING_URGENT', parentAccountId: null })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accHolder001',
      businessView: 'MONITOR',
      sendEmail: true,
      cardSurface: 'URGENT_RED',
      dedupKey: 'RENEWAL_PROOF:ord1:2026-02-02',
    });
    expect(items[1]).toMatchObject({
      recipientAccountId: 'accAdmin001',
      businessView: 'ADMIN',
      sendEmail: true,
      cardSurface: 'URGENT_RED',
      dedupKey: 'RENEWAL_PROOF:ord1:2026-02-02',
    });
  });

  it('dedupes the permanent admin when it equals the holder for PROOF_PENDING_URGENT', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(makeOrder());
    h.adminAccountMapper.findPermanentPrimaryActive.mockResolvedValue({
      id: 'adm000000001',
      accountId: 'accHolder001',
      displayName: 'Admin',
      status: 'ACTIVE',
      isPermanentPrimary: true,
    });

    await h.adapter.dispatchAfterCommit(
      makeEvent({ type: 'PROOF_PENDING_URGENT', parentAccountId: null })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(1);
    expect(items[0].recipientAccountId).toBe('accHolder001');
  });

  it('dispatches PROOF_PENDING_URGENT only to the holder when no permanent admin exists', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(makeOrder());
    h.adminAccountMapper.findPermanentPrimaryActive.mockResolvedValue(null);

    await h.adapter.dispatchAfterCommit(
      makeEvent({ type: 'PROOF_PENDING_URGENT', parentAccountId: null })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ recipientAccountId: 'accHolder001', businessView: 'MONITOR' });
  });

  it('skips enqueue when the notification center is not ready', async () => {
    const h = buildAdapter();
    h.notificationCenterService.isReady.mockReturnValue(false);

    await h.adapter.dispatchAfterCommit(makeEvent());

    expect(h.notificationCenterService.enqueueInTx).not.toHaveBeenCalled();
    expect(h.notificationCenterService.flushPostCommit).not.toHaveBeenCalled();
    expect(h.logger.error).toHaveBeenCalledWith(
      '[AutoRenewalNotification] notification center not ready; skipped',
      expect.objectContaining({ type: 'FIRST_BILL' })
    );
  });

  it('swallows an enqueue failure without bubbling', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(makeOrder());
    h.notificationCenterService.enqueueInTx.mockRejectedValue(new Error('queue down'));

    await expect(h.adapter.dispatchAfterCommit(makeEvent())).resolves.toBeUndefined();
    expect(h.logger.error).toHaveBeenCalledWith(
      '[AutoRenewalNotification] dispatch failed',
      expect.objectContaining({ type: 'FIRST_BILL', error: 'queue down' })
    );
    expect(h.notificationCenterService.flushPostCommit).not.toHaveBeenCalled();
  });

  it('swallows a flush failure without bubbling', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(makeOrder());
    h.notificationCenterService.flushPostCommit.mockRejectedValue(new Error('smtp down'));

    await expect(h.adapter.dispatchAfterCommit(makeEvent())).resolves.toBeUndefined();
    expect(h.logger.error).toHaveBeenCalledWith(
      '[AutoRenewalNotification] dispatch failed',
      expect.objectContaining({ type: 'FIRST_BILL', error: 'smtp down' })
    );
  });

  it('resolves the parent account from the student profile when absent on the event', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(
      makeOrder({ parentAccountId: null })
    );
    h.studentProfileMapper.findById.mockResolvedValue({ accountId: 'accResolvedParent' });

    await h.adapter.dispatchAfterCommit(
      makeEvent({ type: 'OVERDUE_RELEASED', parentAccountId: null })
    );

    const items = enqueuedItems(h);
    expect(h.studentProfileMapper.findById).toHaveBeenCalledWith('stu000000001');
    expect(items[0]).toMatchObject({ recipientAccountId: 'accResolvedParent', businessView: 'PARENT' });
  });

  it('uses RENEWAL_SKIP dedup with the target key for order-less skip events', async () => {
    const h = buildAdapter();

    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'SKIPPED_RESIGNATION',
        orderId: undefined,
        holderAccountId: 'accMon00001',
        parentAccountId: null,
      })
    );

    expect(h.courseOrderMapper.findById).not.toHaveBeenCalled();
    const items = enqueuedItems(h);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accMon00001',
      businessView: 'MONITOR',
      sendEmail: false,
      cardSurface: 'NEUTRAL',
      dedupKey: 'RENEWAL_SKIP:1v1:stu000000001:tch000000001:1v1:stu000000001:tch000000001',
      actionTargetRoute: '/workspace/ops-todos',
    });
  });

  it('scopes GROUP_RENEWAL_PAUSED dedup to the renewal cycle so later cycles are not deduped', async () => {
    const h = buildAdapter();

    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'GROUP_RENEWAL_PAUSED',
        orderId: undefined,
        targetKey: 'grp:cls000000001',
        kind: 'GROUP',
        holderAccountId: 'accMon00001',
        parentAccountId: null,
        classId: 'cls000000001',
        cycleStart: '2026-02-02',
      })
    );
    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'GROUP_RENEWAL_PAUSED',
        orderId: undefined,
        targetKey: 'grp:cls000000001',
        kind: 'GROUP',
        holderAccountId: 'accMon00001',
        parentAccountId: null,
        classId: 'cls000000001',
        cycleStart: '2026-03-02',
      })
    );

    const firstItems = h.notificationCenterService.enqueueInTx.mock.calls[0][1] as NotificationDispatchItem[];
    const secondItems = h.notificationCenterService.enqueueInTx.mock.calls[1][1] as NotificationDispatchItem[];

    expect(firstItems).toHaveLength(1);
    expect(secondItems).toHaveLength(1);
    expect(firstItems[0].dedupKey).toBe('RENEWAL_SKIP:grp:cls000000001:2026-02-02');
    expect(secondItems[0].dedupKey).toBe('RENEWAL_SKIP:grp:cls000000001:2026-03-02');
    expect(firstItems[0].dedupKey).not.toBe(secondItems[0].dedupKey);
  });

  it('dispatches a 1v1 RENEWAL_UPDATED to parent (email) + holder with editVersion dedup', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(makeOrder());

    await h.adapter.dispatchAfterCommit(
      makeEvent({ type: 'RENEWAL_UPDATED', editVersion: 3 })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accParent001',
      businessView: 'PARENT',
      cardSurface: 'WARNING_YELLOW',
      sendEmail: true,
      dedupKey: 'RENEWAL_UPDATED:ord1:2026-02-02:3',
    });
    expect(items[1]).toMatchObject({
      recipientAccountId: 'accHolder001',
      businessView: 'MONITOR',
      cardSurface: 'WARNING_YELLOW',
      sendEmail: false,
      dedupKey: 'RENEWAL_UPDATED:ord1:2026-02-02:3',
    });
  });

  it('dispatches a group RENEWAL_UPDATED only to the holder and never resolves parents', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(
      makeOrder({
        orderKind: 'GROUP',
        studentProfileId: null,
        parentAccountId: 'accParent001',
        classId: 'cls000000001',
      })
    );
    h.classMapper.findById.mockResolvedValue({
      id: 'cls000000001',
      name: 'Group A',
      monitorProfileId: null,
    });

    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'RENEWAL_UPDATED',
        orderId: 'ordGrp',
        targetKey: 'grp:cls000000001',
        kind: 'GROUP',
        holderAccountId: 'accMon00001',
        parentAccountId: 'accParent001',
        classId: 'cls000000001',
        editVersion: 1,
      })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accMon00001',
      businessView: 'MONITOR',
      sendEmail: false,
      dedupKey: 'RENEWAL_UPDATED:ordGrp:2026-02-02:1',
    });
    expect(items.some((item) => item.businessView === 'PARENT')).toBe(false);
    expect(h.studentProfileMapper.findById).not.toHaveBeenCalled();
  });

  it('dispatches PARENT_REQUEST to holder + teacher monitor without email and eventVersion dedup', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(makeOrder());

    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'PARENT_REQUEST',
        holderAccountId: 'accHolder001',
        parentAccountId: null,
        teacherMonitorAccountId: 'accTeacherMon',
        eventVersion: 1700000000000,
      })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accHolder001',
      businessView: 'MONITOR',
      cardSurface: 'WARNING_YELLOW',
      sendEmail: false,
      dedupKey: 'RENEWAL_REQUEST:ord1:2026-02-02:1700000000000',
    });
    expect(items[1]).toMatchObject({
      recipientAccountId: 'accTeacherMon',
      businessView: 'MONITOR',
      cardSurface: 'WARNING_YELLOW',
      sendEmail: false,
      dedupKey: 'RENEWAL_REQUEST:ord1:2026-02-02:1700000000000',
    });
  });

  it('dedupes the teacher monitor when it equals the holder for PARENT_REQUEST', async () => {
    const h = buildAdapter();

    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'PARENT_REQUEST',
        holderAccountId: 'accHolder001',
        teacherMonitorAccountId: 'accHolder001',
        eventVersion: 1,
      })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(1);
    expect(items[0].recipientAccountId).toBe('accHolder001');
  });

  it('never emails a non-1v1 T24H_REMINDER (group invariant enforced in the adapter)', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(
      makeOrder({ orderKind: 'GROUP', classId: 'cls000000001' })
    );

    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'T24H_REMINDER',
        orderId: 'ordGrp',
        targetKey: 'grp:cls000000001',
        kind: 'GROUP',
        holderAccountId: 'accMon00001',
        parentAccountId: null,
        classId: 'cls000000001',
      })
    );

    expect(h.notificationCenterService.enqueueInTx).not.toHaveBeenCalled();
    expect(h.notificationCenterService.flushPostCommit).not.toHaveBeenCalled();
  });

  it('dispatches PARTIAL_WEEKS_SKIPPED as URGENT_RED with sendEmail true to responsible monitors and includes skipped weeks in English', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(makeOrder());

    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'PARTIAL_WEEKS_SKIPPED',
        orderId: 'ordPartial1',
        holderAccountId: 'accHolder001',
        teacherMonitorAccountId: 'accTeacherMon1',
        skippedWeeks: [
          { weekIndex: 2, lessonDate: '2026-03-09', reason: 'TEACHER_BUSY' },
          { weekIndex: 4, lessonDate: '2026-03-23', reason: 'STUDENT_CONFLICT' },
        ],
      })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.recipientAccountId)).toEqual([
      'accTeacherMon1',
      'accHolder001',
    ]);
    for (const item of items) {
      expect(item.businessView).toBe('MONITOR');
      expect(item.cardSurface).toBe('URGENT_RED');
      expect(item.sendEmail).toBe(true);
      expect(item.controlledTag).toBe('RENEWAL_REMINDER');
      expect(item.summaryEn).toContain('Conflicting Weeks Automatically Skipped in Renewal');
      expect(item.bodyEn).toContain('W2(2026-03-09), W4(2026-03-23)');
      expect(item.bodyZh).toContain('W2(2026-03-09), W4(2026-03-23)');
      expect(item.titleZh).not.toBe(item.titleEn);
      expect(item.dedupKey).toBe('RENEWAL_PARTIAL_SKIP:ordPartial1:2026-02-02');
    }
    expect(h.notificationCenterService.flushPostCommit).toHaveBeenCalledTimes(1);
  });

  it('dedupes PARTIAL_WEEKS_SKIPPED when teacherMonitorAccountId equals holderAccountId', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(makeOrder());

    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'PARTIAL_WEEKS_SKIPPED',
        orderId: 'ordPartial2',
        holderAccountId: 'accHolder001',
        teacherMonitorAccountId: 'accHolder001',
        skippedWeeks: [{ weekIndex: 1, lessonDate: '2026-03-02', reason: 'CONFLICT' }],
      })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(1);
    expect(items[0].recipientAccountId).toBe('accHolder001');
    expect(items[0].sendEmail).toBe(true);
    expect(items[0].cardSurface).toBe('URGENT_RED');
  });

  it('dispatches PARENT_PROOF_UPLOADED to the funds holder monitor without email', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(makeOrder());

    await h.adapter.dispatchAfterCommit(makeEvent({ type: 'PARENT_PROOF_UPLOADED' }));

    const items = enqueuedItems(h);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accHolder001',
      businessView: 'MONITOR',
      cardSurface: 'WARNING_YELLOW',
      sendEmail: false,
      dedupKey: 'RENEWAL_PARENT_PROOF:ord1:2026-02-02',
    });
    expect(items[0].titleZh).toBe('家长已上传续费打款凭证');
    expect(items[0].titleEn).toBe('Parent Uploaded Renewal Payment Proof');
  });

  it('dispatches PARENT_DECLINED only to the funds holder monitor without email', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(makeOrder());

    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'PARENT_DECLINED',
        teacherMonitorAccountId: 'accTeacherMon',
      })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accHolder001',
      businessView: 'MONITOR',
      cardSurface: 'WARNING_YELLOW',
      sendEmail: false,
      dedupKey: 'RENEWAL_PARENT_DECLINED:ord1:2026-02-02',
    });
    expect(items[0].titleZh).toBe('家长已放弃本周期续费');
    expect(items[0].titleEn).toBe('Parent Declined This Renewal Cycle');
    expect(items.some((item) => item.recipientAccountId === 'accTeacherMon')).toBe(false);
  });

  it('dispatches PROOF_REJECTED to the parent without email', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(makeOrder());

    await h.adapter.dispatchAfterCommit(makeEvent({ type: 'PROOF_REJECTED' }));

    const items = enqueuedItems(h);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accParent001',
      businessView: 'PARENT',
      cardSurface: 'WARNING_YELLOW',
      sendEmail: false,
      dedupKey: 'RENEWAL_PROOF_REJECTED:ord1:2026-02-02',
    });
    expect(items[0].titleZh).toBe('续费打款凭证未通过核实');
    expect(items[0].titleEn).toBe('Renewal Payment Proof Rejected');
  });

  it('enriches 1v1 FIRST_BILL via EntityDisplayCacheService and timeslotMapper while stripping petName for MONITOR', async () => {
    const entityDisplayCacheService = {
      getStudentParentDisplayByIds: jest.fn().mockResolvedValue(
        new Map([
          [
            'stu000000001',
            { id: 'stu000000001', canonicalEnglishName: 'Leo', petName: 'XiaoBao', isTrial: false },
          ],
        ])
      ),
      getTeacherDisplayByIds: jest
        .fn()
        .mockResolvedValue(new Map([['tch000000001', { id: 'tch000000001', displayName: 'Teacher Emma', accountId: 'accT1' }]])),
      getClassDisplayByIds: jest.fn().mockResolvedValue(new Map()),
    };
    const timeslotMapper = {
      listByOrderId: jest.fn().mockResolvedValue([
        { lessonDate: '2026-02-02', slotStartAt: '19:00', slotEndAt: '19:30' },
        { lessonDate: '2026-02-09', slotStartAt: '19:00', slotEndAt: '19:30' },
      ]),
    };

    const h = buildAdapter({
      entityDisplayCacheService,
      timeslotMapper,
    });
    h.courseOrderMapper.findById.mockResolvedValue(
      makeOrder({
        intendedTeacherProfileId: 'tch000000001',
        totalLessons: 4,
        expectedPoints: 72,
        overdueCancelAt: new Date('2026-02-01T12:00:00Z'),
      })
    );

    await h.adapter.dispatchAfterCommit(makeEvent({ type: 'FIRST_BILL' }));

    const items = enqueuedItems(h);
    expect(items).toHaveLength(2);
    const parentItem = items.find((i) => i.businessView === 'PARENT')!;
    const monitorItem = items.find((i) => i.businessView === 'MONITOR')!;

    expect(parentItem.bodyEn).toContain('Leo (XiaoBao)');
    expect(parentItem.bodyEn).toContain('Teacher Emma');
    expect(parentItem.bodyEn).toContain('19:00-19:30');
    expect(parentItem.bodyEn).toContain('72 pts');
    expect(parentItem.bodyEn).toContain('18 pts/lesson');
    expect(parentItem.bodyEn).toContain('2026-02-01 20:00');

    expect(monitorItem.bodyEn).toContain('Leo');
    expect(monitorItem.bodyEn).not.toContain('XiaoBao');
    expect(monitorItem.bodyZh).not.toContain('XiaoBao');
  });

  it('routes 1v1 T24H_REMINDER to holder monitor (no email) when parentAccountId is null (UNBOUND trial)', async () => {
    const h = buildAdapter();
    h.courseOrderMapper.findById.mockResolvedValue(
      makeOrder({ parentAccountId: null, holderAccountId: 'accHolder001' })
    );
    h.studentProfileMapper.findById.mockResolvedValue({
      id: 'stu000000001',
      nickname: 'Leo',
      realName: null,
      accountId: null,
      status: 'UNBOUND',
    });

    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'T24H_REMINDER',
        kind: 'ONE_ON_ONE',
        parentAccountId: null,
        holderAccountId: 'accHolder001',
      })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accHolder001',
      businessView: 'MONITOR',
      controlledTag: 'RENEWAL_REMINDER',
      sendEmail: false,
    });
  });

  it('routes SKIPPED_TRIAL_LIMIT to holder monitor (no email) with M2A_SKIPPED_TRIAL_LIMIT template', async () => {
    const h = buildAdapter();
    h.studentProfileMapper.findById.mockResolvedValue({
      id: 'stu000000001',
      nickname: 'Leo',
      realName: 'XiaoBao',
      accountId: null,
      status: 'UNBOUND',
    });

    await h.adapter.dispatchAfterCommit(
      makeEvent({
        type: 'SKIPPED_TRIAL_LIMIT',
        orderId: undefined,
        kind: 'ONE_ON_ONE',
        targetKey: '1v1:stu000000001:tch000000001',
        holderAccountId: 'accHolder001',
        parentAccountId: null,
        lessonCount: 6,
        maxLessons: 4,
      })
    );

    const items = enqueuedItems(h);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accHolder001',
      businessView: 'MONITOR',
      controlledTag: 'RENEWAL_REMINDER',
      cardSurface: 'WARNING_YELLOW',
      sendEmail: false,
    });
    expect(items[0].bodyZh).toContain('6');
    expect(items[0].bodyZh).toContain('4');
    expect(items[0].bodyEn).toContain('6');
    expect(items[0].bodyEn).toContain('4');
    expect(items[0].bodyZh).not.toContain('XiaoBao');
  });

  it('skips parent and notifies holder for FIRST_BILL, OVERDUE_RELEASED, and RENEWAL_UPDATED when parentAccountId is null', async () => {
    for (const type of ['FIRST_BILL', 'OVERDUE_RELEASED', 'RENEWAL_UPDATED'] as const) {
      const h = buildAdapter();
      h.courseOrderMapper.findById.mockResolvedValue(
        makeOrder({ parentAccountId: null, holderAccountId: 'accHolder001' })
      );
      h.studentProfileMapper.findById.mockResolvedValue({
        id: 'stu000000001',
        nickname: 'Leo',
        realName: null,
        accountId: null,
        status: 'UNBOUND',
      });

      await h.adapter.dispatchAfterCommit(
        makeEvent({
          type,
          kind: 'ONE_ON_ONE',
          parentAccountId: null,
          holderAccountId: 'accHolder001',
        })
      );

      const items = enqueuedItems(h);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        recipientAccountId: 'accHolder001',
        businessView: 'MONITOR',
        sendEmail: false,
      });
    }
  });
});
