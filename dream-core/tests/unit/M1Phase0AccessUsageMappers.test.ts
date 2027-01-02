/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import {
  ClassStudentMapper,
  CourseOrderItemMapper,
  LearningProgressMapper,
  TeacherPriceScheduleMapper,
  TeacherProfileMapper,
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

describe('M1 Phase 0 access and usage mapper queries (DI Unit Tests)', () => {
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

  describe('TimeslotMapper.hasActiveStudentAccessForTeacher', () => {
    it('matches non-CANCELLED 1v1 lessons on assigned or actual student and original or current teacher', async () => {
      const mapper = new TimeslotMapper(mockDb);
      mockDb.getOne.mockResolvedValueOnce({ '?column?': 1 });

      await expect(
        mapper.hasActiveStudentAccessForTeacher('tchProf00001', 'stuProf00001')
      ).resolves.toBe(true);

      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.timeslots');
      expect(sql).toContain("slot_kind = 'ONE_ON_ONE'");
      expect(sql).toContain("status <> 'CANCELLED'");
      expect(sql).toContain('student_profile_id = $2 OR actual_student_profile_id = $2');
      expect(sql).toContain('original_teacher_id = $1 OR current_teacher_id = $1');
      expect(params).toEqual(['tchProf00001', 'stuProf00001']);
    });

    it('returns false when no matching lesson exists', async () => {
      const mapper = new TimeslotMapper(mockDb);
      mockDb.getOne.mockResolvedValueOnce(null);

      await expect(
        mapper.hasActiveStudentAccessForTeacher('tchProf00001', 'stuProf00001')
      ).resolves.toBe(false);
    });

    it('passes the caller transaction client through', async () => {
      const mapper = new TimeslotMapper(mockDb);
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValue({ rows: [] });

      await mapper.hasActiveStudentAccessForTeacher('tchProf00001', 'stuProf00001', client);

      expect(queryMock).toHaveBeenCalledWith(expect.stringContaining('FROM dream.timeslots'), [
        'tchProf00001',
        'stuProf00001',
      ]);
    });
  });

  describe('TimeslotMapper.hasRecentCompletedOneOnOneForTeacher', () => {
    it('matches COMPLETED 1v1 lessons within the default 7-day window for the current holder', async () => {
      const mapper = new TimeslotMapper(mockDb);
      mockDb.getOne.mockResolvedValueOnce({ '?column?': 1 });

      await expect(
        mapper.hasRecentCompletedOneOnOneForTeacher('stuProf00001', 'tchProf00001')
      ).resolves.toBe(true);

      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.timeslots');
      expect(sql).toContain("slot_kind = 'ONE_ON_ONE'");
      expect(sql).toContain("status = 'COMPLETED'");
      expect(sql).toContain('student_profile_id = $1 OR actual_student_profile_id = $1');
      expect(sql).toContain('COALESCE(current_teacher_id, original_teacher_id) = $2');
      expect(sql).toContain("lesson_date >= CURRENT_DATE - ($3 * INTERVAL '1 day')");
      expect(params).toEqual(['stuProf00001', 'tchProf00001', 7]);
    });

    it('passes a custom days window and returns false when no lesson matches', async () => {
      const mapper = new TimeslotMapper(mockDb);
      mockDb.getOne.mockResolvedValueOnce(null);

      await expect(
        mapper.hasRecentCompletedOneOnOneForTeacher('stuProf00001', 'tchProf00001', 14)
      ).resolves.toBe(false);

      const [, params] = mockDb.getOne.mock.calls[0];
      expect(params).toEqual(['stuProf00001', 'tchProf00001', 14]);
    });

    it('passes the caller transaction client through', async () => {
      const mapper = new TimeslotMapper(mockDb);
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValue({ rows: [] });

      await mapper.hasRecentCompletedOneOnOneForTeacher('stuProf00001', 'tchProf00001', 7, client);

      expect(queryMock).toHaveBeenCalledWith(expect.stringContaining('FROM dream.timeslots'), [
        'stuProf00001',
        'tchProf00001',
        7,
      ]);
    });
  });

  describe('ClassStudentMapper.hasActiveMembershipUnderTeacher', () => {
    it('joins active group classes and restricts to ACTIVE non-deleted classes', async () => {
      const mapper = new ClassStudentMapper(mockDb);
      mockDb.getOne.mockResolvedValueOnce({ '?column?': 1 });

      await expect(
        mapper.hasActiveMembershipUnderTeacher('stuProf00001', 'tchProf00001')
      ).resolves.toBe(true);

      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.class_students cs');
      expect(sql).toContain('JOIN dream.classes c ON c.id = cs.class_id');
      expect(sql).toContain('cs.student_profile_id = $1');
      expect(sql).toContain("cs.status = 'ACTIVE'");
      expect(sql).toContain('c.teacher_profile_id = $2');
      expect(sql).toContain("c.status = 'ACTIVE'");
      expect(sql).toContain('c.deleted_at IS NULL');
      expect(params).toEqual(['stuProf00001', 'tchProf00001']);
    });

    it('returns false when the student has no active membership in the teacher class', async () => {
      const mapper = new ClassStudentMapper(mockDb);
      mockDb.getOne.mockResolvedValueOnce(null);

      await expect(
        mapper.hasActiveMembershipUnderTeacher('stuProf00001', 'tchProf00001')
      ).resolves.toBe(false);
    });

    it('passes the caller transaction client through', async () => {
      const mapper = new ClassStudentMapper(mockDb);
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValue({ rows: [] });

      await mapper.hasActiveMembershipUnderTeacher('stuProf00001', 'tchProf00001', client);

      expect(queryMock).toHaveBeenCalledWith(
        expect.stringContaining('FROM dream.class_students cs'),
        ['stuProf00001', 'tchProf00001']
      );
    });
  });

  describe('TeacherProfileMapper.existsByCurrentPriceTier', () => {
    it('counts active staff teachers and ignores RESIGNED or deleted rows', async () => {
      const mapper = new TeacherProfileMapper(mockDb);
      mockDb.getOne.mockResolvedValueOnce({ '?column?': 1 });

      await expect(mapper.existsByCurrentPriceTier('tier00000001')).resolves.toBe(true);

      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.teacher_profiles');
      expect(sql).toContain('current_price_tier_id = $1');
      expect(sql).toContain("status IN ('INACTIVE', 'ACTIVE', 'ON_LEAVE', 'RESIGNING')");
      expect(sql).toContain('deleted_at IS NULL');
      expect(params).toEqual(['tier00000001']);
    });

    it('returns false when no teacher uses the tier', async () => {
      const mapper = new TeacherProfileMapper(mockDb);
      mockDb.getOne.mockResolvedValueOnce(null);

      await expect(mapper.existsByCurrentPriceTier('tier00000001')).resolves.toBe(false);
    });

    it('passes the caller transaction client through', async () => {
      const mapper = new TeacherProfileMapper(mockDb);
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValue({ rows: [] });

      await mapper.existsByCurrentPriceTier('tier00000001', client);

      expect(queryMock).toHaveBeenCalledWith(
        expect.stringContaining('FROM dream.teacher_profiles'),
        ['tier00000001']
      );
    });
  });

  describe('TeacherPriceScheduleMapper.existsPendingByPriceTier', () => {
    it('matches PENDING schedules as source or target tier', async () => {
      const mapper = new TeacherPriceScheduleMapper(mockDb);
      mockDb.getOne.mockResolvedValueOnce({ '?column?': 1 });

      await expect(mapper.existsPendingByPriceTier('tier00000001')).resolves.toBe(true);

      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.teacher_price_schedules');
      expect(sql).toContain("status = 'PENDING'");
      expect(sql).toContain('from_price_tier_id = $1 OR to_price_tier_id = $1');
      expect(sql).toContain('deleted_at IS NULL');
      expect(params).toEqual(['tier00000001']);
    });

    it('returns false when no pending schedule references the tier', async () => {
      const mapper = new TeacherPriceScheduleMapper(mockDb);
      mockDb.getOne.mockResolvedValueOnce(null);

      await expect(mapper.existsPendingByPriceTier('tier00000001')).resolves.toBe(false);
    });

    it('passes the caller transaction client through', async () => {
      const mapper = new TeacherPriceScheduleMapper(mockDb);
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValue({ rows: [] });

      await mapper.existsPendingByPriceTier('tier00000001', client);

      expect(queryMock).toHaveBeenCalledWith(
        expect.stringContaining('FROM dream.teacher_price_schedules'),
        ['tier00000001']
      );
    });
  });

  describe('CourseOrderItemMapper.existsByPriceTierInNonCancelledOrder', () => {
    it('joins orders and treats only CANCELLED orders as non-usage', async () => {
      const mapper = new CourseOrderItemMapper(mockDb);
      mockDb.getOne.mockResolvedValueOnce({ '?column?': 1 });

      await expect(
        mapper.existsByPriceTierInNonCancelledOrder('tier00000001')
      ).resolves.toBe(true);

      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.course_order_items coi');
      expect(sql).toContain('JOIN dream.course_orders co ON co.id = coi.order_id');
      expect(sql).toContain('coi.price_tier_id = $1');
      expect(sql).toContain("co.status <> 'CANCELLED'");
      expect(params).toEqual(['tier00000001']);
    });

    it('returns false when only cancelled orders reference the tier', async () => {
      const mapper = new CourseOrderItemMapper(mockDb);
      mockDb.getOne.mockResolvedValueOnce(null);

      await expect(
        mapper.existsByPriceTierInNonCancelledOrder('tier00000001')
      ).resolves.toBe(false);
    });

    it('passes the caller transaction client through', async () => {
      const mapper = new CourseOrderItemMapper(mockDb);
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValue({ rows: [] });

      await mapper.existsByPriceTierInNonCancelledOrder('tier00000001', client);

      expect(queryMock).toHaveBeenCalledWith(
        expect.stringContaining('FROM dream.course_order_items coi'),
        ['tier00000001']
      );
    });
  });

  describe('LearningProgressMapper usage queries', () => {
    it('checks courseware references across ACTIVE and REMOVED bindings', async () => {
      const mapper = new LearningProgressMapper(mockDb);
      mockDb.getOne.mockResolvedValueOnce({ '?column?': 1 });

      await expect(mapper.existsAnyByCoursewareId('cw0000000001')).resolves.toBe(true);

      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.learning_progress');
      expect(sql).toContain('courseware_id = $1');
      expect(sql).not.toContain('status =');
      expect(params).toEqual(['cw0000000001']);
    });

    it('checks level references across ACTIVE and REMOVED bindings', async () => {
      const mapper = new LearningProgressMapper(mockDb);
      mockDb.getOne.mockResolvedValueOnce(null);

      await expect(mapper.existsAnyByLevelId('lvl0000000001')).resolves.toBe(false);

      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.learning_progress');
      expect(sql).toContain('current_level_id = $1');
      expect(sql).not.toContain('status =');
      expect(params).toEqual(['lvl0000000001']);
    });
  });

  describe('TimeslotMapper teacher cycle stats and trial close helpers', () => {
    it('counts per-student cycle lessons in one grouped query across 1v1 and GROUP paths', async () => {
      const mapper = new TimeslotMapper(mockDb);
      mockDb.executeQuery.mockResolvedValueOnce([
        { student_profile_id: 'stu_1', completed_count: 2, total_count: 3 },
        { student_profile_id: 'stu_2', completed_count: 0, total_count: 1 },
      ]);

      const counts = await mapper.countTeacherStudentCycleLessons(
        'tchProf00001',
        '2026-11-02',
        '2026-11-30'
      );

      expect(counts.get('stu_1')).toEqual({ completedCount: 2, totalCount: 3 });
      expect(counts.get('stu_2')).toEqual({ completedCount: 0, totalCount: 1 });

      const [sql, params] = mockDb.executeQuery.mock.calls[0];
      expect(sql).toContain('WITH teacher_cycle_lessons AS');
      expect(sql).toContain("ts.status IN ('SCHEDULED', 'COMPLETED')");
      expect(sql).toContain('ts.lesson_date >= $2::date');
      expect(sql).toContain('ts.lesson_date < $3::date');
      expect(sql).toContain("ts.slot_kind = 'ONE_ON_ONE'");
      expect(sql).toContain('ts.original_teacher_id = $1 OR ts.current_teacher_id = $1');
      expect(sql).toContain("ts.slot_kind = 'GROUP'");
      expect(sql).toContain('JOIN dream.class_students cs');
      expect(sql).toContain("COUNT(*) FILTER (WHERE status = 'COMPLETED')");
      expect(sql).toContain('GROUP BY student_profile_id');
      expect(sql).toContain('DISTINCT timeslot_id, student_profile_id, status');
      expect(params).toEqual(['tchProf00001', '2026-11-02', '2026-11-30']);
    });

    it('findTrialStudentProfileIdsByTimeslotIds stamps only the actual attendee on transferred lessons', async () => {
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValueOnce({
        rows: [{ student_profile_id: 'sp_trial_1' }, { student_profile_id: 'sp_trial_2' }],
      });
      const mapper = new TimeslotMapper(mockDb);

      const ids = await mapper.findTrialStudentProfileIdsByTimeslotIds(
        ['ts_1', 'ts_2'],
        client
      );

      expect(ids).toEqual(['sp_trial_1', 'sp_trial_2']);
      const [sql, params] = queryMock.mock.calls[0];
      expect(sql).toContain('JOIN dream.student_profiles sp');
      // Actual attendee wins on a reassigned 1v1 lesson; the original student is not stamped.
      expect(sql).toContain(
        'sp.id = COALESCE(ts.actual_student_profile_id, ts.student_profile_id)'
      );
      expect(sql).not.toContain(
        '(sp.id = ts.student_profile_id OR sp.id = ts.actual_student_profile_id)'
      );
      expect(sql).toContain("sp.status = 'UNBOUND'");
      expect(sql).toContain('sp.deleted_at IS NULL');
      expect(sql).toContain('ts.id = ANY($1::text[])');
      expect(params).toEqual([['ts_1', 'ts_2']]);
    });

    it('findTrialStudentProfileIdsByTimeslotIds short-circuits on an empty list', async () => {
      const { client, queryMock } = createMockClient();
      const mapper = new TimeslotMapper(mockDb);

      await expect(mapper.findTrialStudentProfileIdsByTimeslotIds([], client)).resolves.toEqual([]);
      expect(queryMock).not.toHaveBeenCalled();
    });
  });
});
