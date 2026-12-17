/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  NotificationDispatchItem,
  PreparedDispatchHandle,
  TransferOrderRecord,
} from '@topeetop/dream-core';
import type { PoolClient } from 'pg';
import type { WeeklyTransferRemindDeps } from '../src/jobs/weeklyTransferRemind.js';
import { remindPendingWeeklyDrafts } from '../src/jobs/weeklyTransferRemind.js';

const EMPTY_HANDLE: PreparedDispatchHandle = {
  notificationIds: [],
  recipientAccountIds: [],
  emailPayloads: [],
  flushed: false,
};

function makeDraft(overrides: Partial<TransferOrderRecord> = {}): TransferOrderRecord {
  return {
    id: 'tr_000000001',
    orderNo: 'TO20260406001',
    orderType: 'WEEKLY',
    holderAccountId: 'acc_monitor_1',
    weekStartDate: '2026-03-30',
    weekEndDate: '2026-04-05',
    status: 'DRAFT_PENDING_PAY',
    totalPoints: 120,
    prePooledPoints: 0,
    cashDuePoints: 120,
    totalSlotCount: 4,
    proofFileKeys: [],
    proxySubmittedBy: null,
    proxyNote: null,
    rejectReason: null,
    voidReason: null,
    approvedBy: null,
    approvedAt: null,
    dueAt: null,
    createdAt: new Date('2026-04-06T00:00:00.000Z'),
    updatedAt: new Date('2026-04-06T00:00:00.000Z'),
    ...overrides,
  };
}

interface Harness {
  deps: WeeklyTransferRemindDeps;
  listWeeklyDrafts: jest.Mock<Promise<TransferOrderRecord[]>, []>;
  getPermanentMasterAccountId: jest.Mock<Promise<string | null>, []>;
  isNotificationReady: jest.Mock<boolean, []>;
  enqueueInTx: jest.Mock<Promise<PreparedDispatchHandle>, [PoolClient, NotificationDispatchItem[]]>;
  flushPostCommit: jest.Mock<Promise<void>, [PreparedDispatchHandle]>;
  runTx: <T>(run: (client: PoolClient) => Promise<T>) => Promise<T>;
}

function createHarness(drafts: TransferOrderRecord[]): Harness {
  const enqueueInTx = jest.fn(
    async (
      _client: PoolClient,
      items: NotificationDispatchItem[]
    ): Promise<PreparedDispatchHandle> => ({
      ...EMPTY_HANDLE,
      notificationIds: items.map((_item, index) => `ntf_${index}`),
      recipientAccountIds: items.map((item) => item.recipientAccountId),
    })
  );
  const listWeeklyDrafts = jest.fn(async () => drafts);
  const getPermanentMasterAccountId = jest.fn(async () => 'acc_master');
  const isNotificationReady = jest.fn(() => true);
  const flushPostCommit = jest.fn(async (_handle: PreparedDispatchHandle) => undefined);
  const runTx = <T>(run: (client: PoolClient) => Promise<T>): Promise<T> =>
    run({} as PoolClient);

  return {
    listWeeklyDrafts,
    getPermanentMasterAccountId,
    isNotificationReady,
    enqueueInTx,
    flushPostCommit,
    runTx,
    deps: {
      listWeeklyDrafts,
      getPermanentMasterAccountId,
      isNotificationReady,
      enqueueInTx,
      flushPostCommit,
      runTx,
    },
  };
}

function sentItems(harness: Harness): NotificationDispatchItem[] {
  expect(harness.enqueueInTx).toHaveBeenCalledTimes(1);
  return harness.enqueueInTx.mock.calls[0][1];
}

describe('M5A weekly transfer remind job', () => {
  const scheduledAt = new Date('2026-04-06T00:00:00.000Z');

  it('reminds fully pre-pooled drafts (cashDuePoints === 0) as well as cash-due drafts', async () => {
    const harness = createHarness([
      makeDraft({
        id: 'tr_zero_cash',
        orderNo: 'TO-ZERO',
        prePooledPoints: 120,
        cashDuePoints: 0,
      }),
      makeDraft({ id: 'tr_cash_due', orderNo: 'TO-CASH', cashDuePoints: 120 }),
    ]);

    const result = await remindPendingWeeklyDrafts(harness.deps, scheduledAt);

    expect(result.remindedCount).toBe(2);
    expect(result.orderIds).toEqual(['tr_zero_cash', 'tr_cash_due']);

    const items = sentItems(harness);
    expect(items).toHaveLength(2);
    const zeroCash = items.find((item) => item.targetEntityId === 'tr_zero_cash');
    expect(zeroCash).toBeDefined();
    expect(zeroCash?.titleZh).toContain('全额预入池');
    expect(zeroCash?.summaryZh).toContain('TO-ZERO');
    expect(zeroCash?.summaryZh).toContain('2026年第14周');
    expect(zeroCash?.bodyEn).toContain('fully pre-pooled');
    expect(zeroCash?.bodyZh).toContain('全额预入池');
    const cashDue = items.find((item) => item.targetEntityId === 'tr_cash_due');
    expect(cashDue?.titleZh).toContain('打款凭证');
    expect(cashDue?.summaryZh).toContain('TO-CASH');
    expect(cashDue?.summaryZh).toContain('120');
    expect(cashDue?.bodyEn).toContain('upload your payment proof');
  });

  it('routes the permanent master admin holder to ADMIN and everyone else to MONITOR', async () => {
    const harness = createHarness([
      makeDraft({ id: 'tr_admin', holderAccountId: 'acc_master' }),
      makeDraft({ id: 'tr_monitor', holderAccountId: 'acc_monitor_1' }),
    ]);

    await remindPendingWeeklyDrafts(harness.deps, scheduledAt);

    const items = sentItems(harness);
    expect(items.find((item) => item.targetEntityId === 'tr_admin')?.businessView).toBe('ADMIN');
    expect(items.find((item) => item.targetEntityId === 'tr_monitor')?.businessView).toBe(
      'MONITOR'
    );
  });

  it('builds the dedupKey from the order id and the scheduled anchor date', async () => {
    const harness = createHarness([makeDraft({ id: 'tr_anchor' })]);

    await remindPendingWeeklyDrafts(harness.deps, scheduledAt);

    const [item] = sentItems(harness);
    expect(item.dedupKey).toBe('M5A_WEEKLY_REMIND:tr_anchor:2026-04-06');
    expect(item.controlledTag).toBe('TRANSFER_URGENT');
    expect(item.cardSurface).toBe('WARNING_YELLOW');
    expect(item.actionTargetRoute).toBe('/finance/transfer-orders/tr_anchor');
    expect(item.targetEntityType).toBe('TRANSFER_ORDER');
    expect(item.sendEmail).toBe(true);
  });

  it('sends nothing when the notification center is not ready', async () => {
    const harness = createHarness([makeDraft()]);
    harness.isNotificationReady.mockReturnValue(false);

    const result = await remindPendingWeeklyDrafts(harness.deps, scheduledAt);

    expect(result).toEqual({ remindedCount: 0, orderIds: [] });
    expect(harness.enqueueInTx).not.toHaveBeenCalled();
    expect(harness.flushPostCommit).not.toHaveBeenCalled();
  });

  it('returns zero for an empty draft list', async () => {
    const harness = createHarness([]);

    const result = await remindPendingWeeklyDrafts(harness.deps, scheduledAt);

    expect(result).toEqual({ remindedCount: 0, orderIds: [] });
    expect(harness.enqueueInTx).not.toHaveBeenCalled();
    expect(harness.getPermanentMasterAccountId).not.toHaveBeenCalled();
  });
});
