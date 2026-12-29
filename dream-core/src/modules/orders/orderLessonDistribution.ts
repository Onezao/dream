/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  CourseOrderRecord,
  CreditDeductionOrderSliceRecord,
  OrderLessonDistribution,
  OrderReconciliationSummary,
  TimeslotRecord,
} from './orders.types.js';

/**
 * Pure 5-state conservation computation for a 1v1 course order.
 *
 * First excludes `CANCELLED` timeslots with `cancelledReason === 'ABNORMAL_ROLLBACK'`.
 * Every remaining timeslot falls into exactly one mutually exclusive bucket:
 * - `N` (`deductedCount`): `status === 'CANCELLED'` (non-ABNORMAL_ROLLBACK)
 * - `M` (`reallocatedCount`): `status !== 'CANCELLED' && studentProfileId !== originalStudentProfileId`
 *   (with `m` / `reallocatedUnscheduledCount` counting the `UNSCHEDULED` subset)
 * - `X` (`completedCount`): `status === 'COMPLETED' && studentProfileId === originalStudentProfileId`
 * - `Y` (`scheduledCount`): `status === 'SCHEDULED' && studentProfileId === originalStudentProfileId`
 * - `Z` (`unscheduledRefundableCount`): `status === 'UNSCHEDULED' && studentProfileId === originalStudentProfileId`
 *
 * Guarantees `X + Y + Z + M + N === effectiveTimeslotCount` (equals `order.totalLessons` when all minted).
 */
export function computeOrderLessonDistribution(
  order: Pick<CourseOrderRecord, 'studentProfileId' | 'totalLessons' | 'receivedPoints'>,
  timeslots: ReadonlyArray<
    Pick<TimeslotRecord, 'status' | 'cancelledReason' | 'studentProfileId' | 'totalPoints'>
  >,
  _deductionSlices?: ReadonlyArray<Pick<CreditDeductionOrderSliceRecord, 'lessonCount' | 'points'>>
): OrderLessonDistribution {
  const originalStudentId = order.studentProfileId;

  let completedCount = 0;
  let scheduledCount = 0;
  let unscheduledRefundableCount = 0;
  let reallocatedCount = 0;
  let reallocatedUnscheduledCount = 0;
  let deductedCount = 0;
  let deductedPoints = 0;
  let remainingEffectivePoints = 0;

  for (const ts of timeslots) {
    if (ts.status === 'CANCELLED' && ts.cancelledReason === 'ABNORMAL_ROLLBACK') {
      continue;
    }

    if (ts.status === 'CANCELLED') {
      deductedCount += 1;
      deductedPoints += ts.totalPoints;
      continue;
    }

    remainingEffectivePoints += ts.totalPoints;

    if (originalStudentId !== null && ts.studentProfileId !== originalStudentId) {
      reallocatedCount += 1;
      if (ts.status === 'UNSCHEDULED') {
        reallocatedUnscheduledCount += 1;
      }
      continue;
    }

    if (ts.status === 'COMPLETED') {
      completedCount += 1;
    } else if (ts.status === 'SCHEDULED') {
      scheduledCount += 1;
    } else if (ts.status === 'UNSCHEDULED') {
      unscheduledRefundableCount += 1;
    }
  }

  return {
    completedCount,
    scheduledCount,
    unscheduledRefundableCount,
    reallocatedCount,
    reallocatedUnscheduledCount,
    deductedCount,
    deductedPoints,
    remainingEffectivePoints,
  };
}

/**
 * Single source of truth for order reconciliation summary aligned with `computeOrderLessonDistribution`.
 */
export function resolveOrderReconciliationSummary(
  order: Pick<CourseOrderRecord, 'studentProfileId' | 'totalLessons' | 'receivedPoints'>,
  timeslots: ReadonlyArray<
    Pick<TimeslotRecord, 'status' | 'cancelledReason' | 'studentProfileId' | 'totalPoints'>
  >,
  deductionSlices?: ReadonlyArray<Pick<CreditDeductionOrderSliceRecord, 'lessonCount' | 'points'>>
): OrderReconciliationSummary {
  const distribution = computeOrderLessonDistribution(order, timeslots, deductionSlices);
  return {
    originalPoints: order.receivedPoints,
    deductedPoints: distribution.deductedPoints,
    deductedLessons: distribution.deductedCount,
    remainingEffectivePoints: distribution.remainingEffectivePoints,
    remainingUnscheduledLessons: distribution.unscheduledRefundableCount,
  };
}
