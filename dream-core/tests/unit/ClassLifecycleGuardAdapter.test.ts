/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  AttendanceAnomalyMapper,
  ClassLifecycleGuardAdapter,
  CourseOrderMapper,
  TeacherSlotOccupancyMapper,
  TimeslotMapper,
} from '../../src/index.js';

interface GuardMocks {
  courseOrderMapper: CourseOrderMapper;
  timeslotMapper: TimeslotMapper;
  teacherSlotOccupancyMapper: TeacherSlotOccupancyMapper;
  attendanceAnomalyMapper: AttendanceAnomalyMapper;
}

function makeGuard(overrides: Partial<Record<keyof GuardMocks, unknown>> = {}) {
  const courseOrderMapper = {
    countEffectiveByClass: jest.fn().mockResolvedValue(0),
    countPendingGroupByClass: jest.fn().mockResolvedValue(0),
    ...(overrides.courseOrderMapper as object | undefined),
  } as unknown as CourseOrderMapper;
  const timeslotMapper = {
    countScheduledByClass: jest.fn().mockResolvedValue(0),
    countTotalByClass: jest.fn().mockResolvedValue(0),
    countFutureScheduledByClass: jest.fn().mockResolvedValue(0),
    countScheduledWithNullStartByClass: jest.fn().mockResolvedValue(0),
    countUnscheduledByClass: jest.fn().mockResolvedValue(0),
    countStartedUnsettledByClass: jest.fn().mockResolvedValue(0),
    listFutureScheduledIdsByClass: jest.fn().mockResolvedValue([]),
    listScheduledWithNullStartIdsByClass: jest.fn().mockResolvedValue([]),
    listUnscheduledIdsByClass: jest.fn().mockResolvedValue([]),
    listStartedScheduledIdsByClass: jest.fn().mockResolvedValue([]),
    ...(overrides.timeslotMapper as object | undefined),
  } as unknown as TimeslotMapper;
  const teacherSlotOccupancyMapper = {
    countActiveRenewalHoldsByClass: jest.fn().mockResolvedValue(0),
    ...(overrides.teacherSlotOccupancyMapper as object | undefined),
  } as unknown as TeacherSlotOccupancyMapper;
  const attendanceAnomalyMapper = {
    countActiveRefundAnomaliesByClass: jest.fn().mockResolvedValue(0),
    listActiveRefundTimeslotIdsByClass: jest.fn().mockResolvedValue([]),
    ...(overrides.attendanceAnomalyMapper as object | undefined),
  } as unknown as AttendanceAnomalyMapper;

  const adapter = new ClassLifecycleGuardAdapter({
    courseOrderMapper,
    timeslotMapper,
    teacherSlotOccupancyMapper,
    attendanceAnomalyMapper,
  });

  return {
    adapter,
    courseOrderMapper,
    timeslotMapper,
    teacherSlotOccupancyMapper,
    attendanceAnomalyMapper,
  };
}

describe('ClassLifecycleGuardAdapter', () => {
  const mockClient = { query: jest.fn() } as unknown as PoolClient;

  it('isReady returns true and checks active scheduled lessons / orders or timeslots', async () => {
    const { adapter, timeslotMapper } = makeGuard();

    expect(adapter.isReady()).toBe(true);
    await expect(adapter.hasActiveScheduledLessons('cls_1', mockClient)).resolves.toBe(false);
    await expect(adapter.hasOrdersOrTimeslots('cls_1', mockClient)).resolves.toBe(false);
    await expect(adapter.assertCanArchiveOrDissolve('cls_1', mockClient)).resolves.toBeUndefined();

    expect(timeslotMapper.countScheduledByClass).toHaveBeenCalledWith('cls_1', mockClient);
  });

  it('blocks archive/dissolve when scheduled lessons exist', async () => {
    const { adapter } = makeGuard({
      courseOrderMapper: { countEffectiveByClass: jest.fn().mockResolvedValue(2) },
      timeslotMapper: {
        countScheduledByClass: jest.fn().mockResolvedValue(3),
        countTotalByClass: jest.fn().mockResolvedValue(10),
      },
    });

    await expect(adapter.hasActiveScheduledLessons('cls_1', mockClient)).resolves.toBe(true);
    await expect(adapter.hasOrdersOrTimeslots('cls_1', mockClient)).resolves.toBe(true);
    await expect(adapter.assertCanArchiveOrDissolve('cls_1', mockClient)).rejects.toMatchObject({
      errorCode: 'CLASS_HAS_ACTIVE_LESSONS',
    });
  });

  it('allows archiving when all five asset classes are clear', async () => {
    const { adapter } = makeGuard();

    await expect(adapter.assertCanArchive('cls_1', mockClient)).resolves.toBeUndefined();
  });

  it('blocks archiving on future scheduled lessons with CLASS_ARCHIVE_HAS_SCHEDULED_LESSONS', async () => {
    const { adapter } = makeGuard({
      timeslotMapper: {
        countFutureScheduledByClass: jest.fn().mockResolvedValue(4),
        listFutureScheduledIdsByClass: jest.fn().mockResolvedValue(['ts1', 'ts2']),
      },
    });

    await expect(adapter.assertCanArchive('cls_1', mockClient)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'CLASS_ARCHIVE_HAS_SCHEDULED_LESSONS',
      details: { scheduledLessonCount: 4, timeslotIds: ['ts1', 'ts2'] },
    });
  });

  it('blocks archiving on SCHEDULED lessons with NULL start time with CLASS_ARCHIVE_HAS_SCHEDULED_LESSONS', async () => {
    const { adapter } = makeGuard({
      timeslotMapper: {
        countScheduledWithNullStartByClass: jest.fn().mockResolvedValue(1),
        listScheduledWithNullStartIdsByClass: jest.fn().mockResolvedValue(['ts_null']),
      },
    });

    await expect(adapter.assertCanArchive('cls_1', mockClient)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'CLASS_ARCHIVE_HAS_SCHEDULED_LESSONS',
      details: { scheduledLessonCount: 1, timeslotIds: ['ts_null'] },
    });
  });

  it('blocks archiving on unscheduled pool lessons with CLASS_ARCHIVE_HAS_UNSCHEDULED_LESSONS', async () => {    const { adapter } = makeGuard({
      timeslotMapper: {
        countUnscheduledByClass: jest.fn().mockResolvedValue(2),
        listUnscheduledIdsByClass: jest.fn().mockResolvedValue(['ts3']),
      },
    });

    await expect(adapter.assertCanArchive('cls_1', mockClient)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'CLASS_ARCHIVE_HAS_UNSCHEDULED_LESSONS',
      details: { unscheduledLessonCount: 2, timeslotIds: ['ts3'] },
    });
  });

  it('blocks archiving on pending orders or active G-HOLDs with CLASS_ARCHIVE_HAS_PENDING_ORDERS', async () => {
    const { adapter } = makeGuard({
      courseOrderMapper: { countPendingGroupByClass: jest.fn().mockResolvedValue(1) },
      teacherSlotOccupancyMapper: {
        countActiveRenewalHoldsByClass: jest.fn().mockResolvedValue(3),
      },
    });

    await expect(adapter.assertCanArchive('cls_1', mockClient)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'CLASS_ARCHIVE_HAS_PENDING_ORDERS',
      details: { pendingOrderCount: 1, activeHoldCount: 3 },
    });
  });

  it('blocks archiving on started unsettled lessons with CLASS_ARCHIVE_HAS_UNSETTLED_LESSONS', async () => {
    const { adapter } = makeGuard({
      timeslotMapper: {
        countStartedUnsettledByClass: jest.fn().mockResolvedValue(1),
        listStartedScheduledIdsByClass: jest.fn().mockResolvedValue(['ts9']),
      },
    });

    await expect(adapter.assertCanArchive('cls_1', mockClient)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'CLASS_ARCHIVE_HAS_UNSETTLED_LESSONS',
      details: { unsettledLessonCount: 1, timeslotIds: ['ts9'] },
    });
  });

  it('blocks archiving on in-flight anomaly refunds with CLASS_ARCHIVE_HAS_INFLIGHT_REFUNDS', async () => {
    const { adapter } = makeGuard({
      attendanceAnomalyMapper: {
        countActiveRefundAnomaliesByClass: jest.fn().mockResolvedValue(2),
        listActiveRefundTimeslotIdsByClass: jest.fn().mockResolvedValue(['ts5']),
      },
    });

    await expect(adapter.assertCanArchive('cls_1', mockClient)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'CLASS_ARCHIVE_HAS_INFLIGHT_REFUNDS',
      details: { inflightRefundCount: 2, timeslotIds: ['ts5'] },
    });
  });

  it('fails closed when a guard mapper errors instead of allowing archive', async () => {
    const { adapter } = makeGuard({
      timeslotMapper: {
        countFutureScheduledByClass: jest.fn().mockRejectedValue(new Error('db down')),
      },
    });

    await expect(adapter.assertCanArchive('cls_1', mockClient)).rejects.toThrow('db down');
  });
});
