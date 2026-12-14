/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import {
  ClassLifecycleGuardPort,
  ClassMapper,
  ClassOrderLockAdapter,
  FailClosedClassLifecycleGuardStub,
  MonitorProfileMapper,
} from '../../src/index.js';
import type { GroupClassRecord } from '../../src/types/classCourseware.types.js';

function makeGroupClass(overrides: Partial<GroupClassRecord> = {}): GroupClassRecord {
  return {
    id: 'cls000000001',
    name: 'Phonics Group A',
    shortName: 'PhonicsA',
    monitorProfileId: 'mp0000000001',
    teacherProfileId: null,
    maxStudents: 3,
    feePointsPerLesson: 12,
    status: 'ACTIVE',
    hasEverOrdered: false,
    firstScheduledAt: null,
    autoRenewalPaused: false,
    dissolveReason: null,
    dissolveDisposition: null,
    dissolveRemark: null,
    dissolvedAt: null,
    archivedAt: null,
    createdBy: 'accMonitor01',
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

describe('ClassOrderLockAdapter', () => {
  const mockClient = { query: jest.fn() } as unknown as PoolClient;

  it('lockForOrder locks ACTIVE class and sets hasEverOrdered = true on first order', async () => {
    const cls = makeGroupClass({ hasEverOrdered: false, feePointsPerLesson: 15 });
    const classMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(cls),
      updateClass: jest.fn().mockResolvedValue({ ...cls, hasEverOrdered: true }),
    } as unknown as ClassMapper;
    const monitorProfileMapper = {
      findById: jest.fn().mockResolvedValue({ id: 'mp0000000001', accountId: 'accMonitor01' }),
    } as unknown as MonitorProfileMapper;

    const adapter = new ClassOrderLockAdapter({ classMapper, monitorProfileMapper });
    const res = await adapter.lockForOrder('cls000000001', mockClient);

    expect(res).toEqual({
      feePointsPerLesson: 15,
      monitorProfileId: 'mp0000000001',
      ownerMonitorAccountId: 'accMonitor01',
      teacherProfileId: null,
    });
    expect(classMapper.findByIdForUpdate).toHaveBeenCalledWith('cls000000001', mockClient);
    expect(monitorProfileMapper.findById).toHaveBeenCalledWith('mp0000000001', mockClient);
    expect(classMapper.updateClass).toHaveBeenCalledWith(
      'cls000000001',
      { hasEverOrdered: true },
      mockClient
    );
  });

  it('lockForOrder skips updateClass if hasEverOrdered is already true', async () => {
    const cls = makeGroupClass({ hasEverOrdered: true, feePointsPerLesson: 12 });
    const classMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(cls),
      updateClass: jest.fn(),
    } as unknown as ClassMapper;
    const monitorProfileMapper = {
      findById: jest.fn().mockResolvedValue({ id: 'mp0000000001', accountId: 'accMonitor01' }),
    } as unknown as MonitorProfileMapper;

    const adapter = new ClassOrderLockAdapter({ classMapper, monitorProfileMapper });
    const res = await adapter.lockForOrder('cls000000001', mockClient);

    expect(res).toEqual({
      feePointsPerLesson: 12,
      monitorProfileId: 'mp0000000001',
      ownerMonitorAccountId: 'accMonitor01',
      teacherProfileId: null,
    });
    expect(classMapper.updateClass).not.toHaveBeenCalled();
  });

  it('lockForOrder throws 404 MONITOR_NOT_FOUND when class monitor does not exist', async () => {
    const cls = makeGroupClass({ hasEverOrdered: false });
    const classMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(cls),
      updateClass: jest.fn(),
    } as unknown as ClassMapper;
    const monitorProfileMapper = {
      findById: jest.fn().mockResolvedValue(null),
    } as unknown as MonitorProfileMapper;

    const adapter = new ClassOrderLockAdapter({ classMapper, monitorProfileMapper });
    await expect(adapter.lockForOrder('cls000000001', mockClient)).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'MONITOR_NOT_FOUND',
    });
    expect(classMapper.updateClass).not.toHaveBeenCalled();
  });

  it('lockForOrder throws 404 CLASS_NOT_FOUND when class does not exist', async () => {
    const classMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(null),
    } as unknown as ClassMapper;

    const adapter = new ClassOrderLockAdapter({ classMapper });
    await expect(adapter.lockForOrder('clsMissing01', mockClient)).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'CLASS_NOT_FOUND',
    });
  });

  it('lockForOrder throws 409 CLASS_NOT_ORDERABLE when class is not ACTIVE', async () => {
    const cls = makeGroupClass({ status: 'DISSOLVED_EARLY' });
    const classMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(cls),
    } as unknown as ClassMapper;

    const adapter = new ClassOrderLockAdapter({ classMapper });
    await expect(adapter.lockForOrder('cls000000001', mockClient)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'CLASS_NOT_ORDERABLE',
    });
  });

  it('reconcilePhase1IfNoOrders fails closed with 503 when guard is not ready', async () => {
    const adapter = new ClassOrderLockAdapter({
      classLifecycleGuardPort: new FailClosedClassLifecycleGuardStub(),
    });

    await expect(adapter.reconcilePhase1IfNoOrders('cls000000001', mockClient)).rejects.toMatchObject({
      statusCode: 503,
      errorCode: 'GUARD_NOT_READY',
    });
  });

  it('reconcilePhase1IfNoOrders returns false when guard reports existing orders or timeslots', async () => {
    const cls = makeGroupClass({ hasEverOrdered: true, firstScheduledAt: null });
    const classMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(cls),
      updateClass: jest.fn(),
    } as unknown as ClassMapper;
    const guard: ClassLifecycleGuardPort = {
      isReady: () => true,
      assertCanArchive: jest.fn(),
      assertCanArchiveOrDissolve: jest.fn(),
      hasActiveScheduledLessons: jest.fn(),
      hasOrdersOrTimeslots: jest.fn().mockResolvedValue(true),
    };

    const adapter = new ClassOrderLockAdapter({ classMapper, classLifecycleGuardPort: guard });
    const reconciled = await adapter.reconcilePhase1IfNoOrders('cls000000001', mockClient);

    expect(reconciled).toBe(false);
    expect(classMapper.updateClass).not.toHaveBeenCalled();
  });

  it('reconcilePhase1IfNoOrders resets hasEverOrdered to false when guard confirms 0 orders and 0 timeslots', async () => {
    const cls = makeGroupClass({ hasEverOrdered: true, firstScheduledAt: null });
    const classMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(cls),
      updateClass: jest.fn().mockResolvedValue({ ...cls, hasEverOrdered: false }),
    } as unknown as ClassMapper;
    const guard: ClassLifecycleGuardPort = {
      isReady: () => true,
      assertCanArchive: jest.fn(),
      assertCanArchiveOrDissolve: jest.fn(),
      hasActiveScheduledLessons: jest.fn(),
      hasOrdersOrTimeslots: jest.fn().mockResolvedValue(false),
    };

    const adapter = new ClassOrderLockAdapter({ classMapper, classLifecycleGuardPort: guard });
    const reconciled = await adapter.reconcilePhase1IfNoOrders('cls000000001', mockClient);

    expect(reconciled).toBe(true);
    expect(classMapper.updateClass).toHaveBeenCalledWith(
      'cls000000001',
      { hasEverOrdered: false },
      mockClient
    );
  });

  it('reconcilePhase1IfNoOrders falls back to assertCanArchiveOrDissolve when hasOrdersOrTimeslots is absent', async () => {
    const cls = makeGroupClass({ hasEverOrdered: true, firstScheduledAt: null });
    const classMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(cls),
      updateClass: jest.fn(),
    } as unknown as ClassMapper;
    const guard: ClassLifecycleGuardPort = {
      isReady: () => true,
      assertCanArchive: jest.fn(),
      assertCanArchiveOrDissolve: jest
        .fn()
        .mockRejectedValue(new ApiError('Blocked', 409, 'CLASS_HAS_ORDERS')),
      hasActiveScheduledLessons: jest.fn(),
    };

    const adapter = new ClassOrderLockAdapter({ classMapper, classLifecycleGuardPort: guard });
    const reconciled = await adapter.reconcilePhase1IfNoOrders('cls000000001', mockClient);

    expect(reconciled).toBe(false);
    expect(classMapper.updateClass).not.toHaveBeenCalled();
  });
});
