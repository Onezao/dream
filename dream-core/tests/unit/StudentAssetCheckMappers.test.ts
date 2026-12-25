/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import {
  AttendanceAnomalyMapper,
  CourseOrderMapper,
  TeacherSlotOccupancyMapper,
  TimeslotMapper,
} from '../../src/db/index.js';

function createMockClient(): { client: PoolClient; queryMock: jest.Mock } {
  const queryMock = jest.fn();
  const client = {
    query: queryMock,
    release: jest.fn(),
  } as unknown as PoolClient;
  return { client, queryMock };
}

describe('Student asset check mapper queries (DI Unit Tests)', () => {
  let mockDb: jest.Mocked<DatabaseService>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockDb = {
      executeQuery: jest.fn(),
      getOne: jest.fn(),
      executeTx: jest.fn(),
      healthCheck: jest.fn(),
      close: jest.fn(),
      getPool: jest.fn(),
    } as unknown as jest.Mocked<DatabaseService>;
  });

  describe('TimeslotMapper', () => {
    let mapper: TimeslotMapper;

    beforeEach(() => {
      mapper = new TimeslotMapper(mockDb);
    });

    it('countUnscheduledByStudent filters student_profile_id and UNSCHEDULED status', async () => {
      mockDb.getOne.mockResolvedValueOnce({ cnt: 4 });

      const count = await mapper.countUnscheduledByStudent('stu000000001');

      expect(count).toBe(4);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.timeslots');
      expect(sql).toContain('student_profile_id = $1');
      expect(sql).toContain("status = 'UNSCHEDULED'");
      expect(sql).toContain('COUNT(*)::int');
      expect(params).toEqual(['stu000000001']);
    });

    it('countScheduledFromDateByStudent filters SCHEDULED on or after the UTC+8 date', async () => {
      mockDb.getOne.mockResolvedValueOnce({ cnt: 3 });

      const count = await mapper.countScheduledFromDateByStudent('stu000000001', '2026-12-09');

      expect(count).toBe(3);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.timeslots');
      expect(sql).toContain('student_profile_id = $1');
      expect(sql).toContain("status = 'SCHEDULED'");
      expect(sql).toContain('lesson_date >= $2::date');
      expect(params).toEqual(['stu000000001', '2026-12-09']);
    });

    it('countTotalByStudent counts every status including CANCELLED', async () => {
      mockDb.getOne.mockResolvedValueOnce({ cnt: 12 });

      const count = await mapper.countTotalByStudent('stu000000001');

      expect(count).toBe(12);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.timeslots');
      expect(sql).toContain('student_profile_id = $1');
      expect(sql).not.toContain('status =');
      expect(params).toEqual(['stu000000001']);
    });

    it('returns 0 when no count row is returned', async () => {
      mockDb.getOne.mockResolvedValueOnce(null);

      await expect(mapper.countUnscheduledByStudent('stu000000001')).resolves.toBe(0);
    });

    it('passes the caller transaction client through', async () => {
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValueOnce({ rows: [{ cnt: '7' }] });

      const count = await mapper.countScheduledFromDateByStudent(
        'stu000000001',
        '2026-12-09',
        client
      );

      expect(count).toBe(7);
      expect(queryMock).toHaveBeenCalledTimes(1);
      expect(queryMock.mock.calls[0][1]).toEqual(['stu000000001', '2026-12-09']);
    });
  });

  describe('CourseOrderMapper', () => {
    let mapper: CourseOrderMapper;

    beforeEach(() => {
      mapper = new CourseOrderMapper(mockDb);
    });

    it('countPendingByStudent filters PENDING_CONFIRM status', async () => {
      mockDb.getOne.mockResolvedValueOnce({ cnt: 2 });

      const count = await mapper.countPendingByStudent('stu000000001');

      expect(count).toBe(2);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.course_orders');
      expect(sql).toContain('student_profile_id = $1');
      expect(sql).toContain("status = 'PENDING_CONFIRM'");
      expect(params).toEqual(['stu000000001']);
    });

    it('countTotalByStudent counts every status including CANCELLED', async () => {
      mockDb.getOne.mockResolvedValueOnce({ cnt: 9 });

      const count = await mapper.countTotalByStudent('stu000000001');

      expect(count).toBe(9);
      const [sql] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.course_orders');
      expect(sql).toContain('student_profile_id = $1');
      expect(sql).not.toContain('status =');
    });
  });

  describe('TeacherSlotOccupancyMapper', () => {
    let mapper: TeacherSlotOccupancyMapper;

    beforeEach(() => {
      mapper = new TeacherSlotOccupancyMapper(mockDb);
    });

    it('countActiveHoldsByStudent filters RENEWAL_HOLD on or after the UTC+8 date', async () => {
      mockDb.getOne.mockResolvedValueOnce({ cnt: 5 });

      const count = await mapper.countActiveHoldsByStudent('stu000000001', '2026-12-09');

      expect(count).toBe(5);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.teacher_slot_occupancies');
      expect(sql).toContain('hold_student_profile_id = $1');
      expect(sql).toContain("occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')");
      expect(sql).toContain('lesson_date >= $2::date');
      expect(params).toEqual(['stu000000001', '2026-12-09']);
    });
  });

  describe('AttendanceAnomalyMapper', () => {
    let mapper: AttendanceAnomalyMapper;

    beforeEach(() => {
      mapper = new AttendanceAnomalyMapper(mockDb);
    });

    it('countActiveByStudent filters student_profile_id and ACTIVE status', async () => {
      mockDb.getOne.mockResolvedValueOnce({ cnt: 1 });

      const count = await mapper.countActiveByStudent('stu000000001');

      expect(count).toBe(1);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.attendance_anomalies');
      expect(sql).toContain('student_profile_id = $1');
      expect(sql).toContain("status = 'ACTIVE'");
      expect(params).toEqual(['stu000000001']);
    });
  });
});
