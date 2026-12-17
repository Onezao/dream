/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  getIsoWeekBoundsForDate,
  renderNotificationTemplate,
  type NotificationDispatchItem,
  type PreparedDispatchHandle,
  type TransferOrderRecord,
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
  const isoWeekCode = order.weekStartDate
    ? getIsoWeekBoundsForDate(order.weekStartDate).isoWeekCode
    : '';
  const rendered = renderNotificationTemplate({
    templateKey: isFullyPrePooled ? 'M5A_WEEKLY_TRANSFER_PREPOOLED' : 'M5A_WEEKLY_TRANSFER_REMIND',
    businessView,
    isGroupClass: false,
    payload: {
      orderNo: order.orderNo,
      isoWeekCode,
      price: {
        totalPoints: order.totalPoints,
        cashDuePoints: order.cashDuePoints,
        isFullyPrePooled,
      },
    },
  });

  return {
    recipientAccountId: order.holderAccountId,
    businessView,
    controlledTag: 'TRANSFER_URGENT',
    cardSurface: 'WARNING_YELLOW',
    titleZh: rendered.titleZh,
    titleEn: rendered.titleEn,
    summaryZh: rendered.summaryZh,
    summaryEn: rendered.summaryEn,
    bodyZh: rendered.bodyZh,
    bodyEn: rendered.bodyEn,
    actionLabelZh: rendered.actionLabelZh,
    actionLabelEn: rendered.actionLabelEn,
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
