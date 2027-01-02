/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  CourseOrderQueryService,
  ListOrdersQuerySchema,
  resolveUtc8MonthRange,
  type CourseOrderMapper,
  type CourseOrderRecord,
  type MonitorProfileMapper,
  type MonitorProfileRecord,
} from '../../src/index.js';

function makeOrderRecord(id: string): CourseOrderRecord {
  const now = new Date('2027-01-02T00:00:00Z');
  return {
    id,
    orderKind: 'ONE_ON_ONE',
    source: 'MANUAL',
    status: 'PAID',
    studentProfileId: 'stu000000001',
    parentAccountId: 'par000000001',
    classId: null,
    holderAccountId: 'mon000000001',
    intendedTeacherProfileId: 'tch000000001',
    hasExtraPrepFee: false,
    totalLessons: 4,
    expectedPoints: 400,
    receivedPoints: 400,
    forceSubmitReason: null,
    cancelReason: null,
    negotiationStatus: null,
    negotiationTags: null,
    negotiationNote: null,
    hasProof: false,
    hasDeduction: false,
    refundableUnscheduledCount: 4,
    renewalCycleStart: null,
    renewalTargetKey: null,
    overdueCancelAt: null,
    preScheduleKind: null,
    idempotencyKey: null,
    holdSkipReason: null,
    holdSkippedWeeks: null,
    linkedDissolvedClassId: null,
    businessRemark: null,
    editVersion: 0,
    createdBy: 'adm000000001',
    createdAt: now,
    updatedAt: now,
  };
}

function makeMocks() {
  const courseOrderMapper = {
    listPageByFilter: jest.fn(),
    listPageByHolderOrTeacherMonitor: jest.fn(),
    countPendingByFilter: jest.fn(),
    countPendingByHolderOrTeacherMonitor: jest.fn(),
  } as unknown as CourseOrderMapper & {
    listPageByFilter: jest.Mock;
    listPageByHolderOrTeacherMonitor: jest.Mock;
    countPendingByFilter: jest.Mock;
    countPendingByHolderOrTeacherMonitor: jest.Mock;
  };

  const monitorProfileMapper = {
    findByAccountId: jest.fn(),
  } as unknown as MonitorProfileMapper & {
    findByAccountId: jest.Mock;
  };

  return { courseOrderMapper, monitorProfileMapper };
}

describe('resolveUtc8MonthRange', () => {
  it('converts normal UTC+8 month to exact half-open UTC range', () => {
    const { createdFrom, createdTo } = resolveUtc8MonthRange('2027-01');
    expect(createdFrom.toISOString()).toBe('2026-12-31T16:00:00.000Z');
    expect(createdTo.toISOString()).toBe('2027-01-31T16:00:00.000Z');
  });

  it('handles December to January year rollover', () => {
    const { createdFrom, createdTo } = resolveUtc8MonthRange('2026-12');
    expect(createdFrom.toISOString()).toBe('2026-11-30T16:00:00.000Z');
    expect(createdTo.toISOString()).toBe('2026-12-31T16:00:00.000Z');
  });

  it('handles leap year February (2024-02)', () => {
    const { createdFrom, createdTo } = resolveUtc8MonthRange('2024-02');
    expect(createdFrom.toISOString()).toBe('2024-01-31T16:00:00.000Z');
    expect(createdTo.toISOString()).toBe('2024-02-29T16:00:00.000Z');
  });

  it('handles non-leap year February (2027-02)', () => {
    const { createdFrom, createdTo } = resolveUtc8MonthRange('2027-02');
    expect(createdFrom.toISOString()).toBe('2027-01-31T16:00:00.000Z');
    expect(createdTo.toISOString()).toBe('2027-02-28T16:00:00.000Z');
  });

  it('throws on invalid month format', () => {
    expect(() => resolveUtc8MonthRange('2027-13')).toThrow('Invalid month format');
    expect(() => resolveUtc8MonthRange('2027-00')).toThrow('Invalid month format');
    expect(() => resolveUtc8MonthRange('2027-1')).toThrow('Invalid month format');
  });
});

describe('ListOrdersQuerySchema', () => {
  it('accepts empty query for backward compatibility', () => {
    const parsed = ListOrdersQuerySchema.parse({});
    expect(parsed.month).toBeUndefined();
    expect(parsed.source).toBeUndefined();
    expect(parsed.keyword).toBeUndefined();
    expect(parsed.includePendingCount).toBeUndefined();
  });

  it('parses new optional filter parameters and coerces includePendingCount', () => {
    const parsed = ListOrdersQuerySchema.parse({
      source: 'PRE_SCHEDULED',
      month: '2027-01',
      keyword: '  Alice  ',
      includePendingCount: 'true',
      limit: '20',
      offset: '40',
    });
    expect(parsed).toEqual({
      source: 'PRE_SCHEDULED',
      month: '2027-01',
      keyword: 'Alice',
      includePendingCount: true,
      limit: 20,
      offset: 40,
    });
  });

  it('rejects invalid month strings and overlong keywords', () => {
    expect(ListOrdersQuerySchema.safeParse({ month: '2027-13' }).success).toBe(false);
    expect(ListOrdersQuerySchema.safeParse({ month: '27-01' }).success).toBe(false);
    expect(ListOrdersQuerySchema.safeParse({ keyword: 'a'.repeat(65) }).success).toBe(false);
  });
});

describe('CourseOrderQueryService', () => {
  it('isolates PARENT queries to ONE_ON_ONE + parentAccountId and never computes pendingCount', async () => {
    const { courseOrderMapper, monitorProfileMapper } = makeMocks();
    courseOrderMapper.listPageByFilter.mockResolvedValue({
      items: [makeOrderRecord('ord000000001')],
      total: 3,
    });

    const service = new CourseOrderQueryService({ courseOrderMapper, monitorProfileMapper });
    const result = await service.listOrders(
      { role: 'PARENT', accountId: 'par000000001' },
      {
        orderKind: 'GROUP',
        holderAccountId: 'otherHolder1',
        includePendingCount: true,
        limit: 20,
        offset: 0,
      }
    );

    expect(monitorProfileMapper.findByAccountId).not.toHaveBeenCalled();
    expect(courseOrderMapper.countPendingByFilter).not.toHaveBeenCalled();
    expect(courseOrderMapper.listPageByFilter).toHaveBeenCalledWith({
      status: undefined,
      source: undefined,
      createdFrom: undefined,
      createdTo: undefined,
      keyword: undefined,
      studentProfileId: undefined,
      orderKind: 'ONE_ON_ONE',
      parentAccountId: 'par000000001',
      hasRefundableUnscheduled: undefined,
      limit: 20,
      offset: 0,
    });
    expect(result.total).toBe(3);
    expect(result.hasMore).toBe(true);
    expect('pendingCount' in result).toBe(false);
  });

  it('queries MONITOR orders with teacherMonitorProfileId and optional pendingCount', async () => {
    const { courseOrderMapper, monitorProfileMapper } = makeMocks();
    monitorProfileMapper.findByAccountId.mockResolvedValue({
      id: 'mprof0000001',
    } as MonitorProfileRecord);
    courseOrderMapper.listPageByHolderOrTeacherMonitor.mockResolvedValue({
      items: [makeOrderRecord('ord000000001')],
      total: 1,
    });
    courseOrderMapper.countPendingByHolderOrTeacherMonitor.mockResolvedValue(4);

    const service = new CourseOrderQueryService({ courseOrderMapper, monitorProfileMapper });
    const result = await service.listOrders(
      { role: 'MONITOR', accountId: 'mon000000001' },
      {
        month: '2027-01',
        source: 'AUTO_RENEWAL',
        keyword: '   ',
        includePendingCount: true,
        limit: 20,
        offset: 0,
      }
    );

    expect(monitorProfileMapper.findByAccountId).toHaveBeenCalledWith('mon000000001');
    expect(courseOrderMapper.listPageByHolderOrTeacherMonitor).toHaveBeenCalledWith(
      'mon000000001',
      'mprof0000001',
      {
        status: undefined,
        source: 'AUTO_RENEWAL',
        createdFrom: new Date('2026-12-31T16:00:00.000Z'),
        createdTo: new Date('2027-01-31T16:00:00.000Z'),
        keyword: undefined,
        studentProfileId: undefined,
        orderKind: undefined,
        hasRefundableUnscheduled: undefined,
        actorHolderAccountId: undefined,
        limit: 20,
        offset: 0,
      }
    );
    expect(courseOrderMapper.countPendingByHolderOrTeacherMonitor).toHaveBeenCalledWith(
      'mon000000001',
      'mprof0000001'
    );
    expect(result).toEqual({
      items: [expect.objectContaining({ id: 'ord000000001' })],
      limit: 20,
      offset: 0,
      total: 1,
      hasMore: false,
      pendingCount: 4,
    });
  });

  it('passes null teacherMonitorProfileId and omits pendingCount when includePendingCount is false', async () => {
    const { courseOrderMapper, monitorProfileMapper } = makeMocks();
    monitorProfileMapper.findByAccountId.mockResolvedValue(null);
    courseOrderMapper.listPageByHolderOrTeacherMonitor.mockResolvedValue({
      items: [],
      total: 0,
    });

    const service = new CourseOrderQueryService({ courseOrderMapper, monitorProfileMapper });
    const result = await service.listOrders(
      { role: 'MONITOR', accountId: 'mon000000002' },
      { hasRefundableUnscheduled: true, includePendingCount: false }
    );

    expect(courseOrderMapper.listPageByHolderOrTeacherMonitor).toHaveBeenCalledWith(
      'mon000000002',
      null,
      expect.objectContaining({
        hasRefundableUnscheduled: true,
        actorHolderAccountId: 'mon000000002',
        limit: 50,
        offset: 0,
      })
    );
    expect(courseOrderMapper.countPendingByHolderOrTeacherMonitor).not.toHaveBeenCalled();
    expect(result.hasMore).toBe(false);
    expect('pendingCount' in result).toBe(false);
  });

  it('queries ADMIN orders with holderAccountId and computes pendingCount when requested', async () => {
    const { courseOrderMapper, monitorProfileMapper } = makeMocks();
    courseOrderMapper.listPageByFilter.mockResolvedValue({
      items: [makeOrderRecord('ord000000001'), makeOrderRecord('ord000000002')],
      total: 25,
    });
    courseOrderMapper.countPendingByFilter.mockResolvedValue(7);

    const service = new CourseOrderQueryService({ courseOrderMapper, monitorProfileMapper });
    const result = await service.listOrders(
      { role: 'ADMIN', accountId: 'adm000000001' },
      {
        holderAccountId: 'mon000000001',
        keyword: '  Bob  ',
        includePendingCount: true,
        limit: 2,
        offset: 20,
      }
    );

    expect(monitorProfileMapper.findByAccountId).not.toHaveBeenCalled();
    expect(courseOrderMapper.listPageByFilter).toHaveBeenCalledWith(
      expect.objectContaining({
        holderAccountId: 'mon000000001',
        keyword: 'Bob',
        limit: 2,
        offset: 20,
      })
    );
    expect(courseOrderMapper.countPendingByFilter).toHaveBeenCalledWith({
      holderAccountId: 'mon000000001',
    });
    expect(result.total).toBe(25);
    expect(result.hasMore).toBe(true);
    expect(result.pendingCount).toBe(7);
  });

  it('clamps limit to 1..200 and offset to >= 0', async () => {
    const { courseOrderMapper, monitorProfileMapper } = makeMocks();
    courseOrderMapper.listPageByFilter.mockResolvedValue({ items: [], total: 0 });

    const service = new CourseOrderQueryService({ courseOrderMapper, monitorProfileMapper });
    const result = await service.listOrders(
      { role: 'ADMIN', accountId: 'adm000000001' },
      { limit: 999, offset: -10 }
    );

    expect(result.limit).toBe(200);
    expect(result.offset).toBe(0);
    expect(courseOrderMapper.listPageByFilter).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 200, offset: 0 })
    );
  });
});
