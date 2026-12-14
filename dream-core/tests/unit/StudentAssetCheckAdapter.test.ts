/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  AttendanceAnomalyMapper,
  CourseOrderMapper,
  StudentAssetCheckAdapter,
  StudentProfileMapper,
  TeacherSlotOccupancyMapper,
  TimeSlotClock,
  TimeslotMapper,
} from '../../src/index.js';

interface AdapterMocks {
  studentProfileMapper: StudentProfileMapper;
  timeslotMapper: TimeslotMapper;
  occupancyMapper: TeacherSlotOccupancyMapper;
  courseOrderMapper: CourseOrderMapper;
  anomalyMapper: AttendanceAnomalyMapper;
}

function buildMocks(overrides: Partial<Record<keyof AdapterMocks, Record<string, unknown>>> = {}): AdapterMocks {
  return {
    studentProfileMapper: {} as unknown as StudentProfileMapper,
    timeslotMapper: {
      countScheduledFromDateByStudent: jest.fn().mockResolvedValue(0),
      countUnscheduledByStudent: jest.fn().mockResolvedValue(0),
      countTotalByStudent: jest.fn().mockResolvedValue(0),
      ...overrides.timeslotMapper,
    } as unknown as TimeslotMapper,
    occupancyMapper: {
      countActiveHoldsByStudent: jest.fn().mockResolvedValue(0),
      ...overrides.occupancyMapper,
    } as unknown as TeacherSlotOccupancyMapper,
    courseOrderMapper: {
      countPendingByStudent: jest.fn().mockResolvedValue(0),
      countTotalByStudent: jest.fn().mockResolvedValue(0),
      ...overrides.courseOrderMapper,
    } as unknown as CourseOrderMapper,
    anomalyMapper: {
      countActiveByStudent: jest.fn().mockResolvedValue(0),
      ...overrides.anomalyMapper,
    } as unknown as AttendanceAnomalyMapper,
  };
}

describe('StudentAssetCheckAdapter', () => {
  const mockClient = { query: jest.fn() } as unknown as PoolClient;

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('isReady returns true', () => {
    const adapter = new StudentAssetCheckAdapter(buildMocks());
    expect(adapter.isReady()).toBe(true);
  });

  it('maps the 5 blocking asset fields one-to-one', async () => {
    const todaySpy = jest
      .spyOn(TimeSlotClock, 'getTodayDateUtc8')
      .mockReturnValue('2026-12-09');

    const mocks = buildMocks({
      courseOrderMapper: { countPendingByStudent: jest.fn().mockResolvedValue(2) },
      timeslotMapper: {
        countScheduledFromDateByStudent: jest.fn().mockResolvedValue(3),
        countUnscheduledByStudent: jest.fn().mockResolvedValue(4),
      },
      occupancyMapper: { countActiveHoldsByStudent: jest.fn().mockResolvedValue(5) },
      anomalyMapper: { countActiveByStudent: jest.fn().mockResolvedValue(6) },
    });

    const adapter = new StudentAssetCheckAdapter(mocks);
    const counts = await adapter.getBlockingAssetCounts('stu000000001', mockClient);

    expect(counts).toEqual({
      unscheduledLessons: 4,
      scheduledLessons: 3,
      renewalHolds: 5,
      activeOrders: 2,
      unsettledSettlements: 6,
    });
    expect(todaySpy).toHaveBeenCalledTimes(1);

    const timeslotMapper = mocks.timeslotMapper as unknown as jest.Mocked<TimeslotMapper>;
    expect(timeslotMapper.countScheduledFromDateByStudent).toHaveBeenCalledWith(
      'stu000000001',
      '2026-12-09',
      mockClient
    );
    expect(timeslotMapper.countUnscheduledByStudent).toHaveBeenCalledWith(
      'stu000000001',
      mockClient
    );
    expect(timeslotMapper.countTotalByStudent).not.toHaveBeenCalled();
    expect(
      (mocks.occupancyMapper as unknown as jest.Mocked<TeacherSlotOccupancyMapper>)
        .countActiveHoldsByStudent
    ).toHaveBeenCalledWith('stu000000001', '2026-12-09', mockClient);
    expect(
      (mocks.courseOrderMapper as unknown as jest.Mocked<CourseOrderMapper>).countPendingByStudent
    ).toHaveBeenCalledWith('stu000000001', mockClient);
    expect(
      (mocks.anomalyMapper as unknown as jest.Mocked<AttendanceAnomalyMapper>).countActiveByStudent
    ).toHaveBeenCalledWith('stu000000001', mockClient);
  });

  it('keeps each counter in its own field without summing unscheduled lessons and renewal holds', async () => {
    const adapter = new StudentAssetCheckAdapter(
      buildMocks({
        courseOrderMapper: { countPendingByStudent: jest.fn().mockResolvedValue(1) },
        timeslotMapper: {
          countScheduledFromDateByStudent: jest.fn().mockResolvedValue(2),
          countUnscheduledByStudent: jest.fn().mockResolvedValue(3),
        },
        occupancyMapper: { countActiveHoldsByStudent: jest.fn().mockResolvedValue(4) },
        anomalyMapper: { countActiveByStudent: jest.fn().mockResolvedValue(5) },
      })
    );

    const counts = await adapter.getBlockingAssetCounts('stu000000001');

    expect(counts).toEqual({
      unscheduledLessons: 3,
      scheduledLessons: 2,
      renewalHolds: 4,
      activeOrders: 1,
      unsettledSettlements: 5,
    });
  });

  describe('hasAnyHistory', () => {
    it('returns true when any historical timeslot exists', async () => {
      const mocks = buildMocks({
        timeslotMapper: { countTotalByStudent: jest.fn().mockResolvedValue(1) },
      });
      const adapter = new StudentAssetCheckAdapter(mocks);

      await expect(adapter.hasAnyHistory('stu000000001', mockClient)).resolves.toBe(true);
      expect(
        (mocks.courseOrderMapper as unknown as jest.Mocked<CourseOrderMapper>).countTotalByStudent
      ).toHaveBeenCalledWith('stu000000001', mockClient);
    });

    it('returns true when any historical course order exists', async () => {
      const mocks = buildMocks({
        courseOrderMapper: { countTotalByStudent: jest.fn().mockResolvedValue(1) },
      });
      const adapter = new StudentAssetCheckAdapter(mocks);

      await expect(adapter.hasAnyHistory('stu000000001')).resolves.toBe(true);
    });

    it('returns false when both historical timeslot and course order counts are zero', async () => {
      const adapter = new StudentAssetCheckAdapter(buildMocks());

      await expect(adapter.hasAnyHistory('stu000000001')).resolves.toBe(false);
    });
  });
});
