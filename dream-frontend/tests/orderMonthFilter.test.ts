/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { CourseOrderDto } from '../src/api/orders';
import {
  getCurrentUtc8Month,
  getOffsetUtc8Month,
  getRecentUtc8Months,
  isOrderMonthFilterBypassed,
  mergeUniqueOrdersById,
} from '../src/utils/orderMonthFilter';

function makeOrder(id: string): CourseOrderDto {
  return {
    id,
    orderKind: 'ONE_ON_ONE',
    source: 'MANUAL',
    status: 'PAID',
    studentProfileId: 'stu000000001',
    parentAccountId: 'par000000001',
    classId: null,
    holderAccountId: 'mon000000001',
    intendedTeacherProfileId: null,
    hasExtraPrepFee: false,
    totalLessons: 4,
    expectedPoints: 400,
    receivedPoints: 400,
    forceSubmitReason: null,
    cancelReason: null,
    negotiationStatus: null,
    negotiationTags: null,
    negotiationNote: null,
    hasProof: true,
    renewalCycleStart: null,
    renewalTargetKey: null,
    overdueCancelAt: null,
    holdSkipReason: null,
    linkedDissolvedClassId: null,
    businessRemark: null,
    editVersion: 1,
    createdBy: 'mon000000001',
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
  };
}

describe('orderMonthFilter helpers', () => {
  it('computes current month in UTC+8 across UTC month boundary', () => {
    // 2026-12-31T16:00:00Z is 2027-01-01T00:00:00+08:00
    expect(getCurrentUtc8Month(Date.parse('2026-12-31T16:00:00.000Z'))).toBe('2027-01');
    // 2026-12-31T15:59:59Z is 2026-12-31T23:59:59+08:00
    expect(getCurrentUtc8Month(Date.parse('2026-12-31T15:59:59.000Z'))).toBe('2026-12');
  });

  it('offsets months correctly across year boundaries', () => {
    expect(getOffsetUtc8Month('2027-01', -1)).toBe('2026-12');
    expect(getOffsetUtc8Month('2027-01', -12)).toBe('2026-01');
    expect(getOffsetUtc8Month('2026-12', 1)).toBe('2027-01');
    expect(getOffsetUtc8Month('invalid', -1)).toBe('invalid');
  });

  it('generates recent UTC+8 months descending (default 12)', () => {
    const months = getRecentUtc8Months(12, Date.parse('2027-01-15T00:00:00.000Z'));
    expect(months).toHaveLength(12);
    expect(months[0]).toBe('2027-01');
    expect(months[1]).toBe('2026-12');
    expect(months[11]).toBe('2026-02');
    expect(getRecentUtc8Months(0, Date.parse('2027-01-15T00:00:00.000Z'))).toEqual([]);
  });

  it('merges incoming orders uniquely by id while preserving order', () => {
    const existing = [makeOrder('ord_a'), makeOrder('ord_b')];
    const incoming = [makeOrder('ord_b'), makeOrder('ord_c'), makeOrder('ord_a'), makeOrder('ord_d')];
    const merged = mergeUniqueOrdersById(existing, incoming);
    expect(merged.map((o) => o.id)).toEqual(['ord_a', 'ord_b', 'ord_c', 'ord_d']);
    // Does not mutate existing array
    expect(existing.map((o) => o.id)).toEqual(['ord_a', 'ord_b']);
  });

  it('bypasses month filter for PENDING_CONFIRM, refundableOnly, or student filter', () => {
    expect(
      isOrderMonthFilterBypassed({
        statusFilter: 'ALL',
        hasRefundableUnscheduled: false,
        studentProfileIdFilter: '',
      })
    ).toBe(false);

    expect(
      isOrderMonthFilterBypassed({
        statusFilter: 'PENDING_CONFIRM',
        hasRefundableUnscheduled: false,
        studentProfileIdFilter: '',
      })
    ).toBe(true);

    expect(
      isOrderMonthFilterBypassed({
        statusFilter: 'PAID',
        hasRefundableUnscheduled: true,
        studentProfileIdFilter: '',
      })
    ).toBe(true);

    expect(
      isOrderMonthFilterBypassed({
        statusFilter: 'ALL',
        hasRefundableUnscheduled: false,
        studentProfileIdFilter: '  stu000000001  ',
      })
    ).toBe(true);
  });
});
