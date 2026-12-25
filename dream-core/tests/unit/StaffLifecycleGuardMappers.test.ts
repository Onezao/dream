/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import {
  ClassMapper,
  CourseOrderMapper,
  SubstitutionTicketMapper,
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

describe('Staff lifecycle guard mapper queries (DI Unit Tests)', () => {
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

    it('hasScheduledTeacherLessonFromDate filters 1v1 SCHEDULED lessons by schedule kind, date, and either teacher', async () => {
      mockDb.getOne.mockResolvedValueOnce({ '?column?': 1 });

      const result = await mapper.hasScheduledTeacherLessonFromDate(
        'tchProf00001',
        'TEMP',
        '2026-12-31'
      );

      expect(result).toBe(true);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.timeslots');
      expect(sql).toContain("slot_kind = 'ONE_ON_ONE'");
      expect(sql).toContain('schedule_kind = $2');
      expect(sql).toContain("status = 'SCHEDULED'");
      expect(sql).toContain('lesson_date >= $3::date');
      expect(sql).toContain('original_teacher_id = $1 OR current_teacher_id = $1');
      expect(params).toEqual(['tchProf00001', 'TEMP', '2026-12-31']);
    });

    it('hasScheduledTeacherLessonFromDate accepts FIXED and returns false when no row exists', async () => {
      mockDb.getOne.mockResolvedValueOnce(null);

      const result = await mapper.hasScheduledTeacherLessonFromDate(
        'tchProf00001',
        'FIXED',
        '2026-12-31'
      );

      expect(result).toBe(false);
      expect(mockDb.getOne.mock.calls[0][1]).toEqual(['tchProf00001', 'FIXED', '2026-12-31']);
    });

    it('hasBlockingGroupTsByClass filters GROUP status and treats UNSCHEDULED as blocking regardless of date', async () => {
      mockDb.getOne.mockResolvedValueOnce({ '?column?': 1 });

      const result = await mapper.hasBlockingGroupTsByClass('cls000000001', '2026-12-31');

      expect(result).toBe(true);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.timeslots');
      expect(sql).toContain('class_id = $1');
      expect(sql).toContain("slot_kind = 'GROUP'");
      expect(sql).toContain("status IN ('UNSCHEDULED', 'SCHEDULED')");
      expect(sql).toContain("status = 'UNSCHEDULED' OR lesson_date >= $2::date");
      expect(params).toEqual(['cls000000001', '2026-12-31']);
    });

    it('hasBlockingGroupTsByClass returns false when no row exists', async () => {
      mockDb.getOne.mockResolvedValueOnce(null);

      await expect(
        mapper.hasBlockingGroupTsByClass('cls000000001', '2026-12-31')
      ).resolves.toBe(false);
    });

    it('passes the caller transaction client through for both new methods', async () => {
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValue({ rows: [] });

      await mapper.hasScheduledTeacherLessonFromDate(
        'tchProf00001',
        'TEMP',
        '2026-12-31',
        client
      );
      await mapper.hasBlockingGroupTsByClass('cls000000001', '2026-12-31', client);

      expect(queryMock).toHaveBeenCalledTimes(2);
      expect(queryMock.mock.calls[0][1]).toEqual(['tchProf00001', 'TEMP', '2026-12-31']);
      expect(queryMock.mock.calls[1][1]).toEqual(['cls000000001', '2026-12-31']);
    });
  });

  describe('TeacherSlotOccupancyMapper', () => {
    let mapper: TeacherSlotOccupancyMapper;

    beforeEach(() => {
      mapper = new TeacherSlotOccupancyMapper(mockDb);
    });

    it('countHoldsByTeacher filters teacher_id, RENEWAL_HOLD, and the UTC+8 date', async () => {
      mockDb.getOne.mockResolvedValueOnce({ cnt: 3 });

      const count = await mapper.countHoldsByTeacher('tchProf00001', '2026-12-31');

      expect(count).toBe(3);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.teacher_slot_occupancies');
      expect(sql).toContain('teacher_id = $1');
      expect(sql).toContain("occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')");
      expect(sql).toContain('lesson_date >= $2::date');
      expect(sql).toContain('COUNT(*)::int');
      expect(params).toEqual(['tchProf00001', '2026-12-31']);
    });

    it('countHoldsByTeacher returns 0 when no count row is returned', async () => {
      mockDb.getOne.mockResolvedValueOnce(null);

      await expect(mapper.countHoldsByTeacher('tchProf00001', '2026-12-31')).resolves.toBe(0);
    });

    it('hasHoldsByHolderAccount joins course_orders on renewal_order_id', async () => {
      mockDb.getOne.mockResolvedValueOnce({ '?column?': 1 });

      const result = await mapper.hasHoldsByHolderAccount('accMonitor01');

      expect(result).toBe(true);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.teacher_slot_occupancies o');
      expect(sql).toContain('JOIN dream.course_orders co ON co.id = o.renewal_order_id');
      expect(sql).toContain('co.holder_account_id = $1');
      expect(sql).toContain("o.occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')");
      expect(params).toEqual(['accMonitor01']);
    });

    it('hasHoldsByHolderAccount returns false when no row exists', async () => {
      mockDb.getOne.mockResolvedValueOnce(null);

      await expect(mapper.hasHoldsByHolderAccount('accMonitor01')).resolves.toBe(false);
    });

    it('passes the caller transaction client through', async () => {
      const { client, queryMock } = createMockClient();
      queryMock
        .mockResolvedValueOnce({ rows: [{ cnt: '4' }] })
        .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });

      await expect(
        mapper.countHoldsByTeacher('tchProf00001', '2026-12-31', client)
      ).resolves.toBe(4);
      await expect(mapper.hasHoldsByHolderAccount('accMonitor01', client)).resolves.toBe(true);

      expect(queryMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('CourseOrderMapper', () => {
    let mapper: CourseOrderMapper;

    beforeEach(() => {
      mapper = new CourseOrderMapper(mockDb);
    });

    it('countPendingByHolder filters holder_account_id and PENDING_CONFIRM', async () => {
      mockDb.getOne.mockResolvedValueOnce({ cnt: 2 });

      const count = await mapper.countPendingByHolder('accMonitor01');

      expect(count).toBe(2);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.course_orders');
      expect(sql).toContain('holder_account_id = $1');
      expect(sql).toContain("status = 'PENDING_CONFIRM'");
      expect(sql).toContain('COUNT(*)::int');
      expect(params).toEqual(['accMonitor01']);
    });

    it('countPendingByHolder returns 0 when no count row is returned', async () => {
      mockDb.getOne.mockResolvedValueOnce(null);

      await expect(mapper.countPendingByHolder('accMonitor01')).resolves.toBe(0);
    });

    it('passes the caller transaction client through', async () => {
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValueOnce({ rows: [{ cnt: '1' }] });

      await expect(mapper.countPendingByHolder('accMonitor01', client)).resolves.toBe(1);
      expect(queryMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('ClassMapper', () => {
    let mapper: ClassMapper;

    beforeEach(() => {
      mapper = new ClassMapper(mockDb);
    });

    it('countActiveByTeacher filters teacher_profile_id, ACTIVE, and non-deleted rows', async () => {
      mockDb.getOne.mockResolvedValueOnce({ cnt: 2 });

      const count = await mapper.countActiveByTeacher('tchProf00001');

      expect(count).toBe(2);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.classes');
      expect(sql).toContain('teacher_profile_id = $1');
      expect(sql).toContain("status = 'ACTIVE'");
      expect(sql).toContain('deleted_at IS NULL');
      expect(sql).toContain('COUNT(*)::int');
      expect(params).toEqual(['tchProf00001']);
    });

    it('countActiveByMonitor filters monitor_profile_id, ACTIVE, and non-deleted rows', async () => {
      mockDb.getOne.mockResolvedValueOnce({ cnt: 1 });

      const count = await mapper.countActiveByMonitor('monProf00001');

      expect(count).toBe(1);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.classes');
      expect(sql).toContain('monitor_profile_id = $1');
      expect(sql).toContain("status = 'ACTIVE'");
      expect(sql).toContain('deleted_at IS NULL');
      expect(params).toEqual(['monProf00001']);
    });

    it('returns 0 when no count row is returned', async () => {
      mockDb.getOne.mockResolvedValue(null);

      await expect(mapper.countActiveByTeacher('tchProf00001')).resolves.toBe(0);
      await expect(mapper.countActiveByMonitor('monProf00001')).resolves.toBe(0);
    });

    it('passes the caller transaction client through', async () => {
      const { client, queryMock } = createMockClient();
      queryMock
        .mockResolvedValueOnce({ rows: [{ cnt: '3' }] })
        .mockResolvedValueOnce({ rows: [{ cnt: '5' }] });

      await expect(mapper.countActiveByTeacher('tchProf00001', client)).resolves.toBe(3);
      await expect(mapper.countActiveByMonitor('monProf00001', client)).resolves.toBe(5);
      expect(queryMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('SubstitutionTicketMapper', () => {
    let mapper: SubstitutionTicketMapper;

    beforeEach(() => {
      mapper = new SubstitutionTicketMapper(mockDb);
    });

    it('countAssignedByTeacher filters ASSIGNED status, substitute_teacher_id, and lesson date', async () => {
      mockDb.getOne.mockResolvedValueOnce({ cnt: 2 });

      const count = await mapper.countAssignedByTeacher('tchProf00001', '2026-12-31');

      expect(count).toBe(2);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.substitution_tickets st');
      expect(sql).toContain('JOIN dream.timeslots t ON t.id = st.timeslot_id');
      expect(sql).toContain("st.status = 'ASSIGNED'");
      expect(sql).toContain('st.substitute_teacher_id = $1');
      expect(sql).toContain('t.lesson_date >= $2::date');
      expect(sql).toContain('COUNT(*)::int');
      expect(params).toEqual(['tchProf00001', '2026-12-31']);
    });

    it('countAssignedByTeacher returns 0 when no count row is returned', async () => {
      mockDb.getOne.mockResolvedValueOnce(null);

      await expect(mapper.countAssignedByTeacher('tchProf00001', '2026-12-31')).resolves.toBe(0);
    });

    it('passes the caller transaction client through', async () => {
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValueOnce({ rows: [{ cnt: '1' }] });

      await expect(
        mapper.countAssignedByTeacher('tchProf00001', '2026-12-31', client)
      ).resolves.toBe(1);
      expect(queryMock).toHaveBeenCalledTimes(1);
      expect(queryMock.mock.calls[0][1]).toEqual(['tchProf00001', '2026-12-31']);
    });
  });
});
