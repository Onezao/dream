/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { OpsTodoItemDto } from '../api/workspace';

export type OpsTodoTargetInput = Pick<
  OpsTodoItemDto,
  | 'todoType'
  | 'category'
  | 'teacherId'
  | 'studentProfileId'
  | 'classId'
  | 'orderId'
  | 'transferOrderId'
  | 'salaryReportId'
>;

/**
 * Resolve the in-app destination for an ops todo item.
 *
 * Returns `null` when the item has no navigable detail target, in which case
 * the todo card stays non-interactive.
 */
export function resolveOpsTodoTarget(
  item: OpsTodoTargetInput,
  role: 'monitor' | 'admin'
): string | null {
  // Route-level guards already enforce role access, so both roles share targets.
  void role;

  switch (item.todoType) {
    case 'SUB_REQUIRED':
      return item.teacherId
        ? `/calendar?teacherId=${encodeURIComponent(item.teacherId)}&from=ops`
        : '/dispatch/today?onlyAnomaly=true';
    case 'DAILY_DISPATCH':
      return '/dispatch/today?onlyAnomaly=true';
    case 'COURSE_ORDER':
    case 'RENEWAL':
      return item.orderId ? `/orders/${encodeURIComponent(item.orderId)}` : null;
    case 'TRANSFER_SUBMIT':
    case 'TRANSFER_AUDIT':
      return item.transferOrderId
        ? `/finance/transfer-orders/${encodeURIComponent(item.transferOrderId)}`
        : null;
    case 'WEEKLY_SETTLEMENT':
      return item.salaryReportId
        ? `/finance/salary-reports/${encodeURIComponent(item.salaryReportId)}`
        : null;
    case 'GROUP_MAKEUP':
      return item.classId
        ? `/scheduling/availability?classId=${encodeURIComponent(item.classId)}&mode=GROUP_MAKEUP${
            item.teacherId ? `&focusTeacherId=${encodeURIComponent(item.teacherId)}` : ''
          }`
        : null;
    default:
      return null;
  }
}
