/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  AutoRenewalReleaseService,
  type AutoRenewalReleaseServiceDeps,
  type CourseOrderRecord,
} from '../../src/index.js';

const NOW_UTC8 = new Date('2026-02-03T01:30:00Z');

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
    overdueCancelAt: new Date('2026-02-03T00:00:00Z'),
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

interface ReleaseHarness {
  service: AutoRenewalReleaseService;
  client: PoolClient;
  db: { executeTx: jest.Mock };
  courseOrderMapper: {
    listOverdueHoldOrdersPending: jest.Mock;
    findByIdForUpdate: jest.Mock;
    markCancelled: jest.Mock;
    listAutoRenewalByTarget: jest.Mock;
  };
  scheduleHoldPort: { isReady: jest.Mock; releaseHolds: jest.Mock };
  classMapper: { updateClass: jest.Mock };
  timeslotMapper: { hasFutureScheduledByClass: jest.Mock };
  entityStateLogMapper: { append: jest.Mock; hasReason: jest.Mock };
  notificationPort: { dispatchAfterCommit: jest.Mock };
  substitutionService: { releaseExpiredPendingSubstitutions: jest.Mock };
}

function buildService(
  overrides: Partial<Record<string, unknown>> = {}
): ReleaseHarness {
  const client = { query: jest.fn(), release: jest.fn() } as unknown as PoolClient;
  const db = {
    executeTx: jest.fn(async (cb: (c: PoolClient) => Promise<unknown>) => cb(client)),
  };
  const courseOrderMapper = {
    listOverdueHoldOrdersPending: jest.fn().mockResolvedValue([]),
    findByIdForUpdate: jest.fn(),
    markCancelled: jest.fn(),
    listAutoRenewalByTarget: jest.fn(),
  };
  const scheduleHoldPort = { isReady: jest.fn().mockReturnValue(false), releaseHolds: jest.fn() };
  const classMapper = { updateClass: jest.fn() };
  const timeslotMapper = { hasFutureScheduledByClass: jest.fn() };
  const entityStateLogMapper = {
    append: jest.fn().mockResolvedValue({ id: 'log1' }),
    hasReason: jest.fn().mockResolvedValue(false),
  };
  const notificationPort = { dispatchAfterCommit: jest.fn().mockResolvedValue(undefined) };
  const substitutionService = { releaseExpiredPendingSubstitutions: jest.fn() };

  const deps: AutoRenewalReleaseServiceDeps = {
    db: db as never,
    courseOrderMapper: courseOrderMapper as never,
    scheduleHoldPort: scheduleHoldPort as never,
    classMapper: classMapper as never,
    timeslotMapper: timeslotMapper as never,
    entityStateLogMapper: entityStateLogMapper as never,
    notificationPort: notificationPort as never,
    substitutionService: substitutionService as never,
    now: () => NOW_UTC8.getTime(),
    ...(overrides as Partial<AutoRenewalReleaseServiceDeps>),
  };

  const service = new AutoRenewalReleaseService(deps);

  return {
    service,
    client,
    db,
    courseOrderMapper,
    scheduleHoldPort,
    classMapper,
    timeslotMapper,
    entityStateLogMapper,
    notificationPort,
    substitutionService,
  };
}

function runParams(overrides: Partial<{ isMondaySweep: boolean; exemptProofPending: boolean }> = {}) {
  return {
    nowUtc8: NOW_UTC8,
    isMondaySweep: overrides.isMondaySweep ?? false,
    exemptProofPending: overrides.exemptProofPending ?? true,
  };
}

function setupSingleOverdue(h: ReleaseHarness, order: CourseOrderRecord): void {
  h.courseOrderMapper.listOverdueHoldOrdersPending.mockResolvedValue([order]);
  h.courseOrderMapper.findByIdForUpdate.mockResolvedValue(order);
}

describe('AutoRenewalReleaseService', () => {
  it('cancels a proof-less overdue order, releases holds and logs without an OVERDUE_RELEASED dispatch', async () => {
    const h = buildService();
    const order = makeOrder();
    setupSingleOverdue(h, order);
    h.courseOrderMapper.markCancelled.mockResolvedValue({ ...order, status: 'CANCELLED' });
    h.scheduleHoldPort.isReady.mockReturnValue(true);
    h.scheduleHoldPort.releaseHolds.mockResolvedValue(1);

    const result = await h.service.releaseOverdueHolds(runParams());

    expect(result).toEqual({ releasedCount: 1, exemptedProofPendingCount: 0 });
    expect(h.courseOrderMapper.markCancelled).toHaveBeenCalledWith(
      order.id,
      order.editVersion,
      '已逾期自动作废',
      h.client
    );
    expect(h.scheduleHoldPort.releaseHolds).toHaveBeenCalledWith(
      h.client,
      order.id,
      '已逾期自动作废'
    );
    expect(h.entityStateLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'COURSE_ORDER',
        entityId: order.id,
        fromStatus: 'PENDING_CONFIRM',
        toStatus: 'CANCELLED',
        reason: '已逾期自动作废',
      }),
      h.client
    );
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('uses the Monday-sweep cancel reason when isMondaySweep is true', async () => {
    const h = buildService();
    const order = makeOrder();
    setupSingleOverdue(h, order);
    h.courseOrderMapper.markCancelled.mockResolvedValue({ ...order, status: 'CANCELLED' });
    h.scheduleHoldPort.isReady.mockReturnValue(true);

    await h.service.releaseOverdueHolds(runParams({ isMondaySweep: true }));

    expect(h.courseOrderMapper.markCancelled).toHaveBeenCalledWith(
      order.id,
      order.editVersion,
      '新轮开启逾期未付自动作废',
      h.client
    );
    expect(h.entityStateLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({ reason: '新轮开启逾期未付自动作废' }),
      h.client
    );
  });

  it('exempts proof-pending orders without cancelling or releasing holds', async () => {
    const h = buildService();
    const order = makeOrder({ hasProof: true });
    setupSingleOverdue(h, order);

    const result = await h.service.releaseOverdueHolds(runParams());

    expect(result).toEqual({ releasedCount: 0, exemptedProofPendingCount: 1 });
    expect(h.courseOrderMapper.markCancelled).not.toHaveBeenCalled();
    expect(h.scheduleHoldPort.releaseHolds).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith({
      type: 'PROOF_PENDING_URGENT',
      orderId: order.id,
      targetKey: order.renewalTargetKey,
      kind: 'ONE_ON_ONE',
      holderAccountId: order.holderAccountId,
      parentAccountId: order.parentAccountId,
      classId: null,
      cycleStart: order.renewalCycleStart,
    });
    expect(h.entityStateLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        fromStatus: 'PENDING_CONFIRM',
        toStatus: 'PENDING_CONFIRM',
        reason: 'PROOF_PENDING_URGENT',
      }),
      h.client
    );
  });

  it('writes the PROOF_PENDING_URGENT log and dispatches only once across repeated scans', async () => {
    const h = buildService();
    const order = makeOrder({ hasProof: true });
    setupSingleOverdue(h, order);
    h.entityStateLogMapper.hasReason
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    const first = await h.service.releaseOverdueHolds(runParams());
    const second = await h.service.releaseOverdueHolds(runParams());

    expect(first).toEqual({ releasedCount: 0, exemptedProofPendingCount: 1 });
    expect(second).toEqual({ releasedCount: 0, exemptedProofPendingCount: 1 });
    expect(h.entityStateLogMapper.hasReason).toHaveBeenCalledWith(
      'COURSE_ORDER',
      order.id,
      'PROOF_PENDING_URGENT',
      h.client
    );
    expect(h.entityStateLogMapper.append).toHaveBeenCalledTimes(1);
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledTimes(1);
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'PROOF_PENDING_URGENT', orderId: order.id })
    );
  });

  it('still exempts proof-pending orders when exemptProofPending is false', async () => {
    const h = buildService();
    const order = makeOrder({ hasProof: true });
    setupSingleOverdue(h, order);

    const result = await h.service.releaseOverdueHolds(runParams({ exemptProofPending: false }));

    expect(result.exemptedProofPendingCount).toBe(1);
    expect(h.courseOrderMapper.markCancelled).not.toHaveBeenCalled();
    expect(h.scheduleHoldPort.releaseHolds).not.toHaveBeenCalled();
  });

  it('silently skips an order that is no longer PENDING_CONFIRM (already paid)', async () => {
    const h = buildService();
    const order = makeOrder({ status: 'PAID' });
    setupSingleOverdue(h, order);

    const result = await h.service.releaseOverdueHolds(runParams());

    expect(result).toEqual({ releasedCount: 0, exemptedProofPendingCount: 0 });
    expect(h.courseOrderMapper.markCancelled).not.toHaveBeenCalled();
    expect(h.scheduleHoldPort.releaseHolds).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('silently skips when markCancelled loses the race (returns null)', async () => {
    const h = buildService();
    const order = makeOrder();
    setupSingleOverdue(h, order);
    h.courseOrderMapper.markCancelled.mockResolvedValue(null);
    h.scheduleHoldPort.isReady.mockReturnValue(true);

    const result = await h.service.releaseOverdueHolds(runParams());

    expect(result).toEqual({ releasedCount: 0, exemptedProofPendingCount: 0 });
    expect(h.scheduleHoldPort.releaseHolds).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('still cancels without releasing holds when the hold port is not ready', async () => {
    const h = buildService();
    const order = makeOrder();
    setupSingleOverdue(h, order);
    h.courseOrderMapper.markCancelled.mockResolvedValue({ ...order, status: 'CANCELLED' });
    h.scheduleHoldPort.isReady.mockReturnValue(false);

    const result = await h.service.releaseOverdueHolds(runParams());

    expect(result.releasedCount).toBe(1);
    expect(h.courseOrderMapper.markCancelled).toHaveBeenCalled();
    expect(h.scheduleHoldPort.releaseHolds).not.toHaveBeenCalled();
    expect(h.entityStateLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({ toStatus: 'CANCELLED' }),
      h.client
    );
  });

  it('pages through more than 200 overdue orders with offset', async () => {
    const h = buildService();
    const firstBatch = Array.from({ length: 200 }, (_, index) =>
      makeOrder({ id: `ord${String(index).padStart(9, '0')}` })
    );
    const secondBatch = [makeOrder({ id: 'ord000000201' })];
    h.courseOrderMapper.listOverdueHoldOrdersPending
      .mockResolvedValueOnce(firstBatch)
      .mockResolvedValueOnce(secondBatch)
      .mockResolvedValue([]);
    h.courseOrderMapper.findByIdForUpdate.mockImplementation((id: string) =>
      Promise.resolve(makeOrder({ id }))
    );
    h.courseOrderMapper.markCancelled.mockImplementation((id: string) =>
      Promise.resolve(makeOrder({ id, status: 'CANCELLED' }))
    );

    const result = await h.service.releaseOverdueHolds(runParams());

    expect(result.releasedCount).toBe(201);
    expect(h.courseOrderMapper.listOverdueHoldOrdersPending).toHaveBeenCalledTimes(2);
    expect(h.courseOrderMapper.listOverdueHoldOrdersPending).toHaveBeenNthCalledWith(
      1,
      NOW_UTC8,
      200,
      0
    );
    expect(h.courseOrderMapper.listOverdueHoldOrdersPending).toHaveBeenNthCalledWith(
      2,
      NOW_UTC8,
      200,
      200
    );
  });

  it('pauses a group class and notifies after two consecutive cancelled cycles', async () => {
    const h = buildService();
    const order = makeOrder({
      orderKind: 'GROUP',
      classId: 'cls000000001',
      studentProfileId: null,
      parentAccountId: null,
      holderAccountId: 'accMon00001',
      intendedTeacherProfileId: null,
      renewalTargetKey: 'grp:cls000000001',
      renewalCycleStart: '2026-02-02',
    });
    setupSingleOverdue(h, order);
    h.courseOrderMapper.markCancelled.mockResolvedValue({ ...order, status: 'CANCELLED' });
    h.courseOrderMapper.listAutoRenewalByTarget.mockResolvedValue([
      makeOrder({ id: 'ordNew', orderKind: 'GROUP', classId: 'cls000000001', status: 'CANCELLED', renewalTargetKey: 'grp:cls000000001', renewalCycleStart: '2026-02-02' }),
      makeOrder({ id: 'ordPrev', orderKind: 'GROUP', classId: 'cls000000001', status: 'CANCELLED', renewalTargetKey: 'grp:cls000000001', renewalCycleStart: '2026-01-05' }),
    ]);
    h.timeslotMapper.hasFutureScheduledByClass.mockResolvedValue(false);
    h.classMapper.updateClass.mockResolvedValue({ id: 'cls000000001' });

    const result = await h.service.releaseOverdueHolds(runParams());

    expect(result.releasedCount).toBe(1);
    expect(h.courseOrderMapper.listAutoRenewalByTarget).toHaveBeenCalledWith(
      'grp:cls000000001',
      2,
      h.client
    );
    expect(h.timeslotMapper.hasFutureScheduledByClass).toHaveBeenCalledWith(
      'cls000000001',
      '2026-02-03',
      h.client
    );
    expect(h.classMapper.updateClass).toHaveBeenCalledWith(
      'cls000000001',
      { autoRenewalPaused: true },
      h.client
    );
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'GROUP_RENEWAL_PAUSED',
        classId: 'cls000000001',
        cycleStart: '2026-02-02',
      })
    );
  });

  it('does not pause a group class when a future scheduled lesson exists', async () => {
    const h = buildService();
    const order = makeOrder({
      orderKind: 'GROUP',
      classId: 'cls000000001',
      studentProfileId: null,
      parentAccountId: null,
      holderAccountId: 'accMon00001',
      intendedTeacherProfileId: null,
      renewalTargetKey: 'grp:cls000000001',
      renewalCycleStart: '2026-02-02',
    });
    setupSingleOverdue(h, order);
    h.courseOrderMapper.markCancelled.mockResolvedValue({ ...order, status: 'CANCELLED' });
    h.courseOrderMapper.listAutoRenewalByTarget.mockResolvedValue([
      makeOrder({ id: 'ordNew', orderKind: 'GROUP', classId: 'cls000000001', status: 'CANCELLED', renewalTargetKey: 'grp:cls000000001', renewalCycleStart: '2026-02-02' }),
      makeOrder({ id: 'ordPrev', orderKind: 'GROUP', classId: 'cls000000001', status: 'CANCELLED', renewalTargetKey: 'grp:cls000000001', renewalCycleStart: '2026-01-05' }),
    ]);
    h.timeslotMapper.hasFutureScheduledByClass.mockResolvedValue(true);

    const result = await h.service.releaseOverdueHolds(runParams());

    expect(result.releasedCount).toBe(1);
    expect(h.classMapper.updateClass).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'GROUP_RENEWAL_PAUSED' })
    );
  });

  it('does not pause when classMapper.updateClass returns null (soft-deleted class)', async () => {
    const h = buildService();
    const order = makeOrder({
      orderKind: 'GROUP',
      classId: 'cls000000001',
      studentProfileId: null,
      parentAccountId: null,
      holderAccountId: 'accMon00001',
      intendedTeacherProfileId: null,
      renewalTargetKey: 'grp:cls000000001',
      renewalCycleStart: '2026-02-02',
    });
    setupSingleOverdue(h, order);
    h.courseOrderMapper.markCancelled.mockResolvedValue({ ...order, status: 'CANCELLED' });
    h.courseOrderMapper.listAutoRenewalByTarget.mockResolvedValue([
      makeOrder({ id: 'ordNew', orderKind: 'GROUP', classId: 'cls000000001', status: 'CANCELLED', renewalTargetKey: 'grp:cls000000001', renewalCycleStart: '2026-02-02' }),
      makeOrder({ id: 'ordPrev', orderKind: 'GROUP', classId: 'cls000000001', status: 'CANCELLED', renewalTargetKey: 'grp:cls000000001', renewalCycleStart: '2026-01-05' }),
    ]);
    h.timeslotMapper.hasFutureScheduledByClass.mockResolvedValue(false);
    h.classMapper.updateClass.mockResolvedValue(null);

    const result = await h.service.releaseOverdueHolds(runParams());

    expect(result.releasedCount).toBe(1);
    expect(h.classMapper.updateClass).toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'GROUP_RENEWAL_PAUSED' })
    );
  });

  it('does not pause a group class when the two latest cycles are not consecutive', async () => {
    const h = buildService();
    const order = makeOrder({
      orderKind: 'GROUP',
      classId: 'cls000000001',
      studentProfileId: null,
      parentAccountId: null,
      holderAccountId: 'accMon00001',
      intendedTeacherProfileId: null,
      renewalTargetKey: 'grp:cls000000001',
      renewalCycleStart: '2026-03-02',
    });
    setupSingleOverdue(h, order);
    h.courseOrderMapper.markCancelled.mockResolvedValue({ ...order, status: 'CANCELLED' });
    h.courseOrderMapper.listAutoRenewalByTarget.mockResolvedValue([
      makeOrder({ id: 'ordNew', orderKind: 'GROUP', classId: 'cls000000001', status: 'CANCELLED', renewalTargetKey: 'grp:cls000000001', renewalCycleStart: '2026-03-02' }),
      makeOrder({ id: 'ordPrev', orderKind: 'GROUP', classId: 'cls000000001', status: 'CANCELLED', renewalTargetKey: 'grp:cls000000001', renewalCycleStart: '2026-01-05' }),
    ]);

    const result = await h.service.releaseOverdueHolds(runParams());

    expect(result.releasedCount).toBe(1);
    expect(h.classMapper.updateClass).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'GROUP_RENEWAL_PAUSED' })
    );
  });

  it('delegates expired substitution release when a substitution service is injected', async () => {
    const h = buildService();
    h.substitutionService.releaseExpiredPendingSubstitutions.mockResolvedValue({
      releasedTimeslotIds: ['ts0000000001'],
    });

    const result = await h.service.releaseExpiredPendingSubstitutions(new Date('2026-02-03T01:30:00Z'));

    expect(result).toEqual({ releasedTimeslotIds: ['ts0000000001'] });
    expect(h.substitutionService.releaseExpiredPendingSubstitutions).toHaveBeenCalledWith(
      new Date('2026-02-03T01:30:00Z')
    );
  });

  it('returns an empty substitution release result without a substitution service', async () => {
    const h = buildService({ substitutionService: undefined });

    const result = await h.service.releaseExpiredPendingSubstitutions();

    expect(result).toEqual({ releasedTimeslotIds: [] });
  });
});
