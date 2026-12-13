/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  NotificationDispatchItem,
  PreparedDispatchHandle,
  TransferOrderRecord,
} from '@topeetop/dream-core';
import type { PoolClient } from 'pg';

export interface WeeklyTransferRemindDeps {
  /** Regular WEEKLY + DRAFT_PENDING_PAY drafts (resignation handover is excluded by the mapper). */
  listWeeklyDrafts: () => Promise<TransferOrderRecord[]>;
  /** Account id of the unique ACTIVE permanent primary admin, or null when unavailable. */
  getPermanentMasterAccountId: () => Promise<string | null>;
  isNotificationReady: () => boolean;
  enqueueInTx: (
    client: PoolClient,
    items: NotificationDispatchItem[]
  ) => Promise<PreparedDispatchHandle>;
  flushPostCommit: (handle: PreparedDispatchHandle) => Promise<void>;
  runTx: <T>(run: (client: PoolClient) => Promise<T>) => Promise<T>;
}

export interface WeeklyTransferRemindResult {
  remindedCount: number;
  orderIds: string[];
}

function anchorDate(scheduledAt: Date): string {
  return scheduledAt.toISOString().slice(0, 10);
}

function buildRemindItem(
  order: TransferOrderRecord,
  businessView: 'ADMIN' | 'MONITOR',
  anchor: string
): NotificationDispatchItem {
  const isFullyPrePooled = order.cashDuePoints === 0;

  return {
    recipientAccountId: order.holderAccountId,
    businessView,
    controlledTag: 'TRANSFER_URGENT',
    cardSurface: 'WARNING_YELLOW',
    titleZh: isFullyPrePooled ? '本周周转账单预入池核销提醒' : '本周待上交周转账单提醒',
    titleEn: isFullyPrePooled
      ? 'Weekly Transfer Order Reconcile Reminder'
      : 'Weekly Transfer Order Reminder',
    summaryZh: isFullyPrePooled
      ? `周转账单 ${order.orderNo} 本周已全额预入池，请核对并确认核销入账`
      : `周转账单 ${order.orderNo} 尚有 ${order.cashDuePoints} 积分待上交`,
    summaryEn: isFullyPrePooled
      ? `Transfer order ${order.orderNo} is fully pre-pooled this week; reconcile and confirm.`
      : `Transfer order ${order.orderNo} has ${order.cashDuePoints} pts pending.`,
    bodyZh: isFullyPrePooled
      ? `周转账单 ${order.orderNo}（共 ${order.totalPoints} 积分）本周已全额预入池，无需转账打款，请核对明细并确认核销入账。`
      : `周转账单 ${order.orderNo} 尚有 ${order.cashDuePoints} 积分待上交，请及时上传转账凭证。`,
    bodyEn: isFullyPrePooled
      ? `Transfer order ${order.orderNo} (${order.totalPoints} pts) is fully pre-pooled this week; no cash transfer is needed. Please reconcile the details and confirm the write-off.`
      : `Please upload transfer proof for ${order.orderNo} (${order.cashDuePoints} pts).`,
    actionLabelZh: '查看转账单',
    actionLabelEn: 'View Transfer Order',
    actionTargetRoute: `/finance/transfer-orders/${order.id}`,
    targetEntityType: 'TRANSFER_ORDER',
    targetEntityId: order.id,
    dedupKey: `M5A_WEEKLY_REMIND:${order.id}:${anchor}`,
    sendEmail: true,
  };
}

/**
 * Monday 08:00 Asia/Shanghai reminder scan.
 *
 * Reminds every regular WEEKLY + DRAFT_PENDING_PAY draft, including fully pre-pooled
 * orders (`cashDuePoints === 0`) that only need reconcile/confirmation. Resignation
 * handover orders never reach this function because the mapper excludes them.
 */
export async function remindPendingWeeklyDrafts(
  deps: WeeklyTransferRemindDeps,
  scheduledAt: Date
): Promise<WeeklyTransferRemindResult> {
  if (!deps.isNotificationReady()) {
    return { remindedCount: 0, orderIds: [] };
  }

  const drafts = await deps.listWeeklyDrafts();
  if (drafts.length === 0) {
    return { remindedCount: 0, orderIds: [] };
  }

  const permanentMasterAccountId = await deps.getPermanentMasterAccountId();
  const anchor = anchorDate(scheduledAt);
  const items = drafts.map((order) =>
    buildRemindItem(
      order,
      order.holderAccountId === permanentMasterAccountId ? 'ADMIN' : 'MONITOR',
      anchor
    )
  );

  const handle = await deps.runTx((client) => deps.enqueueInTx(client, items));
  await deps.flushPostCommit(handle);

  return {
    remindedCount: drafts.length,
    orderIds: drafts.map((order) => order.id),
  };
}
