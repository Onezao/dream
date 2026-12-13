/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { TransferOrderDto, TransferOrderStatus } from '../api/finance';

/** List ordering: 待确认 → 草稿 → 已完成 → 已作废. */
export const TRANSFER_STATUS_PRIORITY: Record<TransferOrderStatus, number> = {
  PENDING_CONFIRM: 0,
  DRAFT_PENDING_PAY: 1,
  COMPLETED_DEPOSITED: 2,
  VOIDED: 3,
};

export type TransferCardVariant = 'archived' | 'amber' | 'neutral';

const IMAGE_PROOF_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);

function createdAtMs(order: Pick<TransferOrderDto, 'createdAt'>): number {
  const ms = new Date(order.createdAt).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Sorts by status priority, then `createdAt` DESC, then `id` DESC for a deterministic order.
 * Returns a new array; the input is never mutated.
 */
export function sortTransferOrdersByPriority(orders: TransferOrderDto[]): TransferOrderDto[] {
  return [...orders].sort((a, b) => {
    const byStatus = TRANSFER_STATUS_PRIORITY[a.status] - TRANSFER_STATUS_PRIORITY[b.status];
    if (byStatus !== 0) return byStatus;
    const byCreated = createdAtMs(b) - createdAtMs(a);
    if (byCreated !== 0) return byCreated;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  });
}

/**
 * Matches a trimmed keyword against the order number or the resolved holder display name.
 * A blank keyword matches everything.
 */
export function matchesTransferOrderKeyword(
  order: Pick<TransferOrderDto, 'orderNo'>,
  holderName: string,
  keyword: string
): boolean {
  const needle = keyword.trim().toLowerCase();
  if (!needle) return true;
  const orderNo = (order.orderNo ?? '').toLowerCase();
  const holder = (holderName ?? '').toLowerCase();
  return orderNo.includes(needle) || holder.includes(needle);
}

/**
 * Card surface by status. Overdue/rejected state only affects badges, never the card variant.
 * DRAFT_PENDING_PAY is archived so the actionable queue is visually de-emphasised.
 */
export function resolveTransferCardVariant(
  order: Pick<TransferOrderDto, 'status'>
): TransferCardVariant {
  if (order.status === 'DRAFT_PENDING_PAY' || order.status === 'VOIDED') {
    return 'archived';
  }
  if (order.status === 'PENDING_CONFIRM') {
    return 'amber';
  }
  return 'neutral';
}

/** True for jpg/jpeg/png/webp proof object keys (case-insensitive, query string tolerated). */
export function isImageProofKey(key: string): boolean {
  const withoutQuery = (key ?? '').split('?')[0];
  const extension = withoutQuery.includes('.')
    ? withoutQuery.split('.').pop()?.toLowerCase() ?? ''
    : '';
  return IMAGE_PROOF_EXTENSIONS.has(extension);
}

/** Extracts the display file name from a proof object key without leaking the full key. */
export function proofFileName(key: string): string {
  const withoutQuery = (key ?? '').split('?')[0];
  const segments = withoutQuery.split('/').filter((segment) => segment.length > 0);
  return segments.length > 0 ? segments[segments.length - 1] : withoutQuery;
}
