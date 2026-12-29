/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import {
  ClassMapper,
  ClassStudentMapper,
  CoursewareMapper,
  CoursewareLevelMapper,
  LearningProgressMapper,
  StudentProfileMapper,
} from '../../src/db/index.js';
import type {
  ClassStudentRow,
  CoursewareLevelRow,
  CoursewareRow,
  GroupClassRow,
  LearningProgressRow,
} from '../../src/types/classCourseware.types.js';

function createMockClient(): { client: PoolClient; queryMock: jest.Mock } {
  const queryMock = jest.fn();
  const client = {
    query: queryMock,
    release: jest.fn(),
  } as unknown as PoolClient;
  return { client, queryMock };
}

function buildGroupClassRow(overrides: Partial<GroupClassRow> = {}): GroupClassRow {
  return {
    id: 'cls000000001',
    name: 'Phonics Level 1 Group',
    short_name: 'PhonicsA',
    monitor_profile_id: 'mp0000000001',
    teacher_profile_id: null,
    max_students: 4,
    fee_points_per_lesson: 12,
    status: 'ACTIVE',
    has_ever_ordered: false,
    first_scheduled_at: null,
    auto_renewal_paused: false,
    dissolve_reason: null,
    dissolve_disposition: null,
    dissolve_remark: null,
    dissolved_at: null,
    archived_at: null,
    created_by: 'accMonitor01',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    deleted_at: null,
    ...overrides,
  };
}

function buildClassStudentRow(overrides: Partial<ClassStudentRow> = {}): ClassStudentRow {
  return {
    id: 'cst000000001',
    class_id: 'cls000000001',
    student_profile_id: 'stu000000001',
    status: 'ACTIVE',
    bound_by: 'accMonitor01',
    bound_at: '2026-12-01T01:00:00Z',
    unbound_by: null,
    unbound_at: null,
    created_at: '2026-12-01T01:00:00Z',
    updated_at: '2026-12-01T01:00:00Z',
    ...overrides,
  };
}

function buildCoursewareRow(overrides: Partial<CoursewareRow> = {}): CoursewareRow {
  return {
    id: 'cw0000000001',
    name_zh: 'Oxford Phonics',
    name_en: 'Oxford Phonics World',
    intro_zh: 'Foundational phonics courseware',
    intro_en: 'Foundational phonics courseware',
    cover_key: 'dream/courseware/covers/2026/12/01/cover.webp',
    status: 'DISABLED',
    created_by: 'accAdmin0001',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    deleted_at: null,
    ...overrides,
  };
}

function buildCoursewareLevelRow(
  overrides: Partial<CoursewareLevelRow> = {}
): CoursewareLevelRow {
  return {
    id: 'cwl000000001',
    courseware_id: 'cw0000000001',
    name_en: 'Level 1',
    sort_order: 1,
    sample_image_keys: ['dream/courseware/samples/2026/12/01/s1.webp'],
    status: 'ACTIVE',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    deleted_at: null,
    ...overrides,
  };
}

function buildLearningProgressRow(
  overrides: Partial<LearningProgressRow> = {}
): LearningProgressRow {
  return {
    id: 'lp0000000001',
    target_type: 'STUDENT',
    target_id: 'stu000000001',
    courseware_id: 'cw0000000001',
    current_level_id: 'cwl000000001',
    process_note: 'Completed Unit 1 blending exercises.',
    status: 'ACTIVE',
    sort_order: 0,
    version: 1,
    last_updated_by_account_id: 'accTeacher01',
    last_updated_by_role: 'teacher',
    last_updated_at: '2026-12-01T02:00:00Z',
    last_teacher_updated_at: '2026-12-01T02:00:00Z',
    primary_teacher_profile_id: 'tp0000000001',
    teacher_update_stats: { tp0000000001: { count: 1, lastAt: '2026-12-01T02:00:00Z' } },
    bound_at: '2026-12-01T00:00:00Z',
    removed_at: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T02:00:00Z',
    ...overrides,
  };
}

describe('M1C & M1E Single-Table Mappers (DI Unit Tests)', () => {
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

  // ===========================================================================
  // 1. ClassMapper (dream.classes)
  // ===========================================================================
  describe('ClassMapper', () => {
    let mapper: ClassMapper;

    beforeEach(() => {
      mapper = new ClassMapper(mockDb);
    });

    it('create should generate a 12-char ID and insert into dream.classes', async () => {
      const row = buildGroupClassRow();
      mockDb.getOne.mockResolvedValueOnce(row);

      const created = await mapper.create({
        name: 'Phonics Level 1 Group',
        shortName: 'PhonicsA',
        monitorProfileId: 'mp0000000001',
        maxStudents: 4,
        feePointsPerLesson: 12,
        createdBy: 'accMonitor01',
      });

      expect(created.id).toBe('cls000000001');
      expect(created.status).toBe('ACTIVE');
      expect(created.maxStudents).toBe(4);
      expect(created.feePointsPerLesson).toBe(12);

      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('INSERT INTO dream.classes');
      expect(typeof params?.[0]).toBe('string');
      expect((params?.[0] as string).length).toBe(12);
    });

    it('findById, findByIdForUpdate, and findByIdForShare should enforce dream.classes and lock clauses', async () => {
      const row = buildGroupClassRow();
      mockDb.getOne.mockResolvedValueOnce(row);
      const found = await mapper.findById('cls000000001');
      expect(found?.shortName).toBe('PhonicsA');
      expect(mockDb.getOne.mock.calls[0][0]).toContain('FROM dream.classes');
      expect(mockDb.getOne.mock.calls[0][0]).toContain('deleted_at IS NULL');

      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValueOnce({ rows: [row] });
      const lockedUpdate = await mapper.findByIdForUpdate('cls000000001', client);
      expect(lockedUpdate?.id).toBe('cls000000001');
      expect(queryMock.mock.calls[0][0]).toContain('FROM dream.classes');
      expect(queryMock.mock.calls[0][0]).toContain('FOR UPDATE');

      queryMock.mockResolvedValueOnce({ rows: [row] });
      const lockedShare = await mapper.findByIdForShare('cls000000001', client);
      expect(lockedShare?.id).toBe('cls000000001');
      expect(queryMock.mock.calls[1][0]).toContain('FOR SHARE');
    });

    it('existsShortNameCaseInsensitive should query LOWER(short_name) matching uq_classes_short_name_lower', async () => {
      mockDb.getOne.mockResolvedValueOnce({ '?column?': 1 });
      const taken = await mapper.existsShortNameCaseInsensitive('phonicsa');
      expect(taken).toBe(true);
      expect(mockDb.getOne.mock.calls[0][0]).toContain('FROM dream.classes');
      expect(mockDb.getOne.mock.calls[0][0]).toContain('LOWER(short_name) = LOWER($1)');
      expect(mockDb.getOne.mock.calls[0][0]).toContain('deleted_at IS NULL');

      mockDb.getOne.mockResolvedValueOnce(null);
      const freeWhenExcluded = await mapper.existsShortNameCaseInsensitive(
        'phonicsa',
        'cls000000001'
      );
      expect(freeWhenExcluded).toBe(false);
      expect(mockDb.getOne.mock.calls[1][0]).toContain('AND id <> $2');
      expect(mockDb.getOne.mock.calls[1][1]).toEqual(['phonicsa', 'cls000000001']);
    });

    it('listByFilter, updateClass, markArchived, and markDissolvedEarly should build expected SQL', async () => {
      const row = buildGroupClassRow();
      mockDb.executeQuery.mockResolvedValueOnce([row]);

      const listed = await mapper.listByFilter({
        monitorProfileId: 'mp0000000001',
        unassignedOnly: true,
        status: ['ACTIVE', 'ARCHIVED'],
      });
      expect(listed).toHaveLength(1);
      const [listSql, listParams] = mockDb.executeQuery.mock.calls[0];
      expect(listSql).toContain('FROM dream.classes');
      expect(listSql).toContain('monitor_profile_id = $1');
      expect(listSql).toContain('teacher_profile_id IS NULL');
      expect(listSql).toContain('status = ANY($2::text[])');
      expect(listParams).toEqual(['mp0000000001', ['ACTIVE', 'ARCHIVED']]);

      mockDb.getOne.mockResolvedValueOnce(buildGroupClassRow({ teacher_profile_id: 'tp0000000001' }));
      const updated = await mapper.updateClass('cls000000001', {
        teacherProfileId: 'tp0000000001',
        hasEverOrdered: true,
      });
      expect(updated?.teacherProfileId).toBe('tp0000000001');
      expect(mockDb.getOne.mock.calls[0][0]).toContain('UPDATE dream.classes');

      mockDb.getOne.mockResolvedValueOnce(
        buildGroupClassRow({
          status: 'ARCHIVED',
          archived_at: '2026-12-10T00:00:00Z',
          auto_renewal_paused: true,
        })
      );
      const archived = await mapper.markArchived('cls000000001');
      expect(archived?.status).toBe('ARCHIVED');
      expect(archived?.autoRenewalPaused).toBe(true);
      expect(mockDb.getOne.mock.calls[1][0]).toContain("SET status = 'ARCHIVED'");
      expect(mockDb.getOne.mock.calls[1][0]).toContain('auto_renewal_paused = TRUE');

      mockDb.getOne.mockResolvedValueOnce(
        buildGroupClassRow({
          status: 'DISSOLVED_EARLY',
          dissolve_reason: 'TEACHER_RESIGN_OR_ABSENT',
          dissolve_disposition: 'REFUND_CLOSE',
          dissolve_remark: 'Teacher unavailable',
          dissolved_at: '2026-12-11T00:00:00Z',
        })
      );
      const dissolved = await mapper.markDissolvedEarly('cls000000001', {
        dissolveReason: 'TEACHER_RESIGN_OR_ABSENT',
        dissolveDisposition: 'REFUND_CLOSE',
        dissolveRemark: 'Teacher unavailable',
      });
      expect(dissolved?.status).toBe('DISSOLVED_EARLY');
      expect(dissolved?.dissolveDisposition).toBe('REFUND_CLOSE');
      expect(mockDb.getOne.mock.calls[2][0]).toContain("SET status = 'DISSOLVED_EARLY'");
    });

    it('listActiveByMonitorForUpdate locks ACTIVE classes of the monitor inside the transaction', async () => {
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValueOnce({
        rows: [
          buildGroupClassRow({ id: 'cls000000001' }),
          buildGroupClassRow({ id: 'cls000000002' }),
        ],
      });

      const classes = await mapper.listActiveByMonitorForUpdate('mp0000000001', client);

      expect(classes).toHaveLength(2);
      const [sql, params] = queryMock.mock.calls[0];
      expect(sql).toContain('FROM dream.classes');
      expect(sql).toContain("status = 'ACTIVE'");
      expect(sql).toContain('deleted_at IS NULL');
      expect(sql).toContain('FOR UPDATE');
      expect(params).toEqual(['mp0000000001']);
    });

    it('reassignActiveClassesToMonitor bulk-updates only the locked class IDs and returns them sorted', async () => {
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValueOnce({
        rows: [
          buildGroupClassRow({ id: 'cls000000003', monitor_profile_id: 'mp0000000002' }),
          buildGroupClassRow({ id: 'cls000000001', monitor_profile_id: 'mp0000000002' }),
        ],
      });

      const classes = await mapper.reassignActiveClassesToMonitor(
        'mp0000000001',
        'mp0000000002',
        ['cls000000003', 'cls000000001'],
        client
      );

      expect(classes.map((groupClass) => groupClass.id)).toEqual([
        'cls000000001',
        'cls000000003',
      ]);
      expect(classes[0].monitorProfileId).toBe('mp0000000002');
      const [sql, params] = queryMock.mock.calls[0];
      expect(sql).toContain('UPDATE dream.classes');
      expect(sql).toContain('monitor_profile_id = $2');
      expect(sql).toContain('id = ANY($3::text[])');
      expect(sql).not.toContain('WHERE monitor_profile_id = $1');
      expect(sql).toContain("status = 'ACTIVE'");
      expect(sql).toContain('deleted_at IS NULL');
      expect(params).toEqual([
        'mp0000000001',
        'mp0000000002',
        ['cls000000003', 'cls000000001'],
      ]);
    });

    it('reassignActiveClassesToMonitor short-circuits an empty locked set without querying', async () => {
      const { client, queryMock } = createMockClient();

      const classes = await mapper.reassignActiveClassesToMonitor(
        'mp0000000001',
        'mp0000000002',
        [],
        client
      );

      expect(classes).toEqual([]);
      expect(queryMock).not.toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // 2. ClassStudentMapper (dream.class_students)
  // ===========================================================================
  describe('ClassStudentMapper', () => {
    let mapper: ClassStudentMapper;

    beforeEach(() => {
      mapper = new ClassStudentMapper(mockDb);
    });

    it('bindStudent, removeStudent, archiveActiveMembersByClass, and removeActiveMembershipsByStudent should use dream.class_students', async () => {
      const activeRow = buildClassStudentRow();
      mockDb.getOne.mockResolvedValueOnce(activeRow);

      const bound = await mapper.bindStudent({
        classId: 'cls000000001',
        studentProfileId: 'stu000000001',
        boundBy: 'accMonitor01',
      });
      expect(bound.status).toBe('ACTIVE');
      const [bindSql, bindParams] = mockDb.getOne.mock.calls[0];
      expect(bindSql).toContain('INSERT INTO dream.class_students');
      expect((bindParams?.[0] as string).length).toBe(12);

      mockDb.getOne.mockResolvedValueOnce(
        buildClassStudentRow({
          status: 'REMOVED',
          unbound_by: 'accMonitor01',
          unbound_at: '2026-12-02T00:00:00Z',
        })
      );
      const removed = await mapper.removeStudent('cls000000001', 'stu000000001', 'accMonitor01');
      expect(removed?.status).toBe('REMOVED');
      expect(mockDb.getOne.mock.calls[1][0]).toContain('UPDATE dream.class_students');
      expect(mockDb.getOne.mock.calls[1][0]).toContain("SET status = 'REMOVED'");

      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValueOnce({
        rows: [
          buildClassStudentRow({
            status: 'CLASS_ARCHIVED_READONLY',
            unbound_by: 'accMonitor01',
            unbound_at: '2026-12-03T00:00:00Z',
          }),
        ],
      });
      const archivedMembers = await mapper.archiveActiveMembersByClass(
        'cls000000001',
        'accMonitor01',
        client
      );
      expect(archivedMembers).toHaveLength(1);
      expect(archivedMembers[0].status).toBe('CLASS_ARCHIVED_READONLY');
      expect(queryMock.mock.calls[0][0]).toContain("SET status = 'CLASS_ARCHIVED_READONLY'");

      queryMock.mockResolvedValueOnce({
        rows: [
          buildClassStudentRow({
            status: 'REMOVED',
            unbound_by: 'accAdmin0001',
            unbound_at: '2026-12-04T00:00:00Z',
          }),
        ],
      });
      const removedByStudent = await mapper.removeActiveMembershipsByStudent(
        'stu000000001',
        'accAdmin0001',
        client
      );
      expect(removedByStudent).toHaveLength(1);
      expect(removedByStudent[0].status).toBe('REMOVED');
      expect(queryMock.mock.calls[1][0]).toContain('UPDATE dream.class_students');
      expect(queryMock.mock.calls[1][0]).toContain(
        "WHERE student_profile_id = $1\n        AND status = 'ACTIVE'"
      );
    });

    it('listByClassId and listActiveClassIdsByStudent should return mapped records and classIds', async () => {
      const row = buildClassStudentRow();
      mockDb.executeQuery.mockResolvedValueOnce([row]);
      const members = await mapper.listByClassId('cls000000001', ['ACTIVE']);
      expect(members).toHaveLength(1);
      expect(mockDb.executeQuery.mock.calls[0][0]).toContain('FROM dream.class_students');
      expect(mockDb.executeQuery.mock.calls[0][0]).toContain('status = ANY($2::text[])');

      mockDb.executeQuery.mockResolvedValueOnce([{ class_id: 'cls000000001' }]);
      const classIds = await mapper.listActiveClassIdsByStudent('stu000000001');
      expect(classIds).toEqual(['cls000000001']);
      expect(mockDb.executeQuery.mock.calls[1][0]).toContain("status = 'ACTIVE'");

      mockDb.getOne.mockResolvedValueOnce({ cnt: 2 });
      const activeCount = await mapper.countActiveByClassId('cls000000001');
      expect(activeCount).toBe(2);
    });

    it('countActiveByClassIds batch counts ACTIVE members and short-circuits empty input', async () => {
      mockDb.executeQuery.mockResolvedValueOnce([
        { class_id: 'cls000000001', cnt: 2 },
        { class_id: 'cls000000002', cnt: '1' },
      ]);
      const counts = await mapper.countActiveByClassIds([
        'cls000000001',
        'cls000000002',
      ]);
      expect(counts.get('cls000000001')).toBe(2);
      expect(counts.get('cls000000002')).toBe(1);

      const [sql, params] = mockDb.executeQuery.mock.calls[0];
      expect(sql).toContain('FROM dream.class_students');
      expect(sql).toContain('class_id = ANY($1::text[])');
      expect(sql).toContain("status = 'ACTIVE'");
      expect(sql).toContain('GROUP BY class_id');
      expect(params).toEqual([['cls000000001', 'cls000000002']]);

      mockDb.executeQuery.mockClear();
      const empty = await mapper.countActiveByClassIds([]);
      expect(empty.size).toBe(0);
      expect(mockDb.executeQuery).not.toHaveBeenCalled();
    });

    it('hasReadableMemberForParentAccount includes ACTIVE and CLASS_ARCHIVED_READONLY members', async () => {
      mockDb.getOne.mockResolvedValueOnce({ '?column?': 1 });

      const readable = await mapper.hasReadableMemberForParentAccount(
        'cls000000001',
        'accParent001'
      );

      expect(readable).toBe(true);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.class_students');
      expect(sql).toContain("cs.status IN ('ACTIVE', 'CLASS_ARCHIVED_READONLY')");
      expect(sql).toContain('sp.deleted_at IS NULL');
      expect(params).toEqual(['cls000000001', 'accParent001']);

      mockDb.getOne.mockResolvedValueOnce(null);
      await expect(
        mapper.hasReadableMemberForParentAccount('cls000000001', 'accOther001')
      ).resolves.toBe(false);
    });
  });

  // ===========================================================================
  // 3. CoursewareMapper (dream.coursewares)
  // ===========================================================================
  describe('CoursewareMapper', () => {
    let mapper: CoursewareMapper;

    beforeEach(() => {
      mapper = new CoursewareMapper(mockDb);
    });

    it('create, findById, existsNameCaseInsensitive, listAll, updateCourseware, and softDelete should work', async () => {
      const row = buildCoursewareRow();
      mockDb.getOne.mockResolvedValueOnce(row);

      const created = await mapper.create({
        nameZh: 'Oxford Phonics',
        nameEn: 'Oxford Phonics World',
        createdBy: 'accAdmin0001',
      });
      expect(created.status).toBe('DISABLED');
      const [createSql, createParams] = mockDb.getOne.mock.calls[0];
      expect(createSql).toContain('INSERT INTO dream.coursewares');
      expect((createParams?.[0] as string).length).toBe(12);

      mockDb.getOne.mockResolvedValueOnce(row);
      const found = await mapper.findById('cw0000000001');
      expect(found?.nameEn).toBe('Oxford Phonics World');
      expect(mockDb.getOne.mock.calls[1][0]).toContain('FROM dream.coursewares');

      mockDb.getOne.mockResolvedValueOnce({ '?column?': 1 });
      const dup = await mapper.existsNameCaseInsensitive(
        'oxford phonics',
        'oxford phonics world',
        'cw0000000002'
      );
      expect(dup).toBe(true);
      expect(mockDb.getOne.mock.calls[2][0]).toContain('LOWER(BTRIM(name_zh)) = LOWER(BTRIM($1))');
      expect(mockDb.getOne.mock.calls[2][0]).toContain('LOWER(BTRIM(name_en)) = LOWER(BTRIM($2))');
      expect(mockDb.getOne.mock.calls[2][0]).toContain('AND id <> $3');

      mockDb.executeQuery.mockResolvedValueOnce([buildCoursewareRow({ status: 'ACTIVE' })]);
      const activeList = await mapper.listAll('ACTIVE');
      expect(activeList).toHaveLength(1);
      expect(mockDb.executeQuery.mock.calls[0][0]).toContain('status = $1');

      mockDb.getOne.mockResolvedValueOnce(buildCoursewareRow({ status: 'ACTIVE' }));
      const updated = await mapper.updateCourseware('cw0000000001', { status: 'ACTIVE' });
      expect(updated?.status).toBe('ACTIVE');
      expect(mockDb.getOne.mock.calls[3][0]).toContain('UPDATE dream.coursewares');

      mockDb.executeQuery.mockResolvedValueOnce([{ id: 'cw0000000001' }]);
      const deleted = await mapper.softDelete('cw0000000001');
      expect(deleted).toBe(true);
      expect(mockDb.executeQuery.mock.calls[1][0]).toContain('UPDATE dream.coursewares');
      expect(mockDb.executeQuery.mock.calls[1][0]).toContain('SET deleted_at = NOW()');
    });

    it('findByIds batch loads non-deleted coursewares and short-circuits empty input', async () => {
      mockDb.executeQuery.mockResolvedValueOnce([
        buildCoursewareRow(),
        buildCoursewareRow({ id: 'cw0000000002', name_en: 'RAZ Level A', name_zh: 'RAZ A' }),
      ]);
      const coursewares = await mapper.findByIds(['cw0000000001', 'cw0000000002']);
      expect(coursewares.get('cw0000000001')?.nameEn).toBe('Oxford Phonics World');
      expect(coursewares.get('cw0000000002')?.nameZh).toBe('RAZ A');

      const [sql, params] = mockDb.executeQuery.mock.calls[0];
      expect(sql).toContain('FROM dream.coursewares');
      expect(sql).toContain('id = ANY($1::text[])');
      expect(sql).toContain('deleted_at IS NULL');
      expect(params).toEqual([['cw0000000001', 'cw0000000002']]);

      mockDb.executeQuery.mockClear();
      const empty = await mapper.findByIds([]);
      expect(empty.size).toBe(0);
      expect(mockDb.executeQuery).not.toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // 4. CoursewareLevelMapper (dream.courseware_levels)
  // ===========================================================================
  describe('CoursewareLevelMapper', () => {
    let mapper: CoursewareLevelMapper;

    beforeEach(() => {
      mapper = new CoursewareLevelMapper(mockDb);
    });

    it('create, findById, listByCoursewareId, updateLevel, and softDelete should use dream.courseware_levels', async () => {
      const row = buildCoursewareLevelRow();
      mockDb.getOne.mockResolvedValueOnce(row);

      const created = await mapper.create({
        coursewareId: 'cw0000000001',
        nameEn: 'Level 1',
        sortOrder: 1,
        sampleImageKeys: ['dream/courseware/samples/2026/12/01/s1.webp'],
      });
      expect(created.sampleImageKeys).toEqual(['dream/courseware/samples/2026/12/01/s1.webp']);
      const [createSql, createParams] = mockDb.getOne.mock.calls[0];
      expect(createSql).toContain('INSERT INTO dream.courseware_levels');
      expect((createParams?.[0] as string).length).toBe(12);

      mockDb.getOne.mockResolvedValueOnce(row);
      const found = await mapper.findById('cwl000000001');
      expect(found?.nameEn).toBe('Level 1');

      mockDb.executeQuery.mockResolvedValueOnce([row]);
      const levels = await mapper.listByCoursewareId('cw0000000001', true);
      expect(levels).toHaveLength(1);
      expect(mockDb.executeQuery.mock.calls[0][0]).toContain('FROM dream.courseware_levels');
      expect(mockDb.executeQuery.mock.calls[0][0]).toContain("status = 'ACTIVE'");
      expect(mockDb.executeQuery.mock.calls[0][0]).toContain('ORDER BY sort_order ASC, id ASC');

      mockDb.getOne.mockResolvedValueOnce(buildCoursewareLevelRow({ sort_order: 2, status: 'DISABLED' }));
      const updated = await mapper.updateLevel('cwl000000001', {
        sortOrder: 2,
        status: 'DISABLED',
      });
      expect(updated?.sortOrder).toBe(2);
      expect(updated?.status).toBe('DISABLED');
      expect(mockDb.getOne.mock.calls[2][0]).toContain('UPDATE dream.courseware_levels');

      mockDb.executeQuery.mockResolvedValueOnce([{ id: 'cwl000000001' }]);
      const deleted = await mapper.softDelete('cwl000000001');
      expect(deleted).toBe(true);
      expect(mockDb.executeQuery.mock.calls[1][0]).toContain('UPDATE dream.courseware_levels');
    });

    it('findByIds batch loads non-deleted levels and short-circuits empty input', async () => {
      mockDb.executeQuery.mockResolvedValueOnce([
        buildCoursewareLevelRow(),
        buildCoursewareLevelRow({ id: 'cwl000000002', name_en: 'Level 2', sort_order: 2 }),
      ]);
      const levels = await mapper.findByIds(['cwl000000001', 'cwl000000002']);
      expect(levels.get('cwl000000001')?.nameEn).toBe('Level 1');
      expect(levels.get('cwl000000002')?.sortOrder).toBe(2);

      const [sql, params] = mockDb.executeQuery.mock.calls[0];
      expect(sql).toContain('FROM dream.courseware_levels');
      expect(sql).toContain('id = ANY($1::text[])');
      expect(sql).toContain('deleted_at IS NULL');
      expect(params).toEqual([['cwl000000001', 'cwl000000002']]);

      mockDb.executeQuery.mockClear();
      const empty = await mapper.findByIds([]);
      expect(empty.size).toBe(0);
      expect(mockDb.executeQuery).not.toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // 5. LearningProgressMapper (dream.learning_progress)
  // ===========================================================================
  describe('LearningProgressMapper', () => {
    let mapper: LearningProgressMapper;

    beforeEach(() => {
      mapper = new LearningProgressMapper(mockDb);
    });

    it('bindCourseware, removeBinding, listActiveByTarget, and findByIdForUpdate should work', async () => {
      const row = buildLearningProgressRow();
      mockDb.getOne.mockResolvedValueOnce(row);

      const bound = await mapper.bindCourseware({
        targetType: 'STUDENT',
        targetId: 'stu000000001',
        coursewareId: 'cw0000000001',
        currentLevelId: 'cwl000000001',
      });
      expect(bound.targetType).toBe('STUDENT');
      expect(bound.version).toBe(1);
      const [bindSql, bindParams] = mockDb.getOne.mock.calls[0];
      expect(bindSql).toContain('INSERT INTO dream.learning_progress');
      expect((bindParams?.[0] as string).length).toBe(12);

      mockDb.executeQuery.mockResolvedValueOnce([row]);
      const activeList = await mapper.listActiveByTarget('STUDENT', 'stu000000001');
      expect(activeList).toHaveLength(1);
      expect(mockDb.executeQuery.mock.calls[0][0]).toContain('FROM dream.learning_progress');
      expect(mockDb.executeQuery.mock.calls[0][0]).toContain("status = 'ACTIVE'");

      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValueOnce({ rows: [row] });
      const locked = await mapper.findByIdForUpdate('lp0000000001', client);
      expect(locked?.id).toBe('lp0000000001');
      expect(queryMock.mock.calls[0][0]).toContain('FROM dream.learning_progress');
      expect(queryMock.mock.calls[0][0]).toContain('FOR UPDATE');

      mockDb.getOne.mockResolvedValueOnce(
        buildLearningProgressRow({ status: 'REMOVED', removed_at: '2026-12-05T00:00:00Z' })
      );
      const removed = await mapper.removeBinding('lp0000000001');
      expect(removed?.status).toBe('REMOVED');
      expect(mockDb.getOne.mock.calls[1][0]).toContain("SET status = 'REMOVED'");
    });

    it('listActiveByTargets filters multiple targets and short-circuits empty input', async () => {
      mockDb.executeQuery.mockResolvedValueOnce([
        buildLearningProgressRow({ target_type: 'CLASS', target_id: 'cls000000001' }),
        buildLearningProgressRow({
          id: 'lp0000000002',
          target_type: 'CLASS',
          target_id: 'cls000000002',
        }),
      ]);
      const progress = await mapper.listActiveByTargets('CLASS', [
        'cls000000001',
        'cls000000002',
      ]);
      expect(progress).toHaveLength(2);
      expect(progress[0].targetId).toBe('cls000000001');
      expect(progress[1].targetId).toBe('cls000000002');

      const [sql, params] = mockDb.executeQuery.mock.calls[0];
      expect(sql).toContain('FROM dream.learning_progress');
      expect(sql).toContain('target_type = $1');
      expect(sql).toContain('target_id = ANY($2::text[])');
      expect(sql).toContain("status = 'ACTIVE'");
      expect(sql).toContain('ORDER BY target_id ASC, sort_order ASC, bound_at ASC, id ASC');
      expect(params).toEqual(['CLASS', ['cls000000001', 'cls000000002']]);

      mockDb.executeQuery.mockClear();
      expect(await mapper.listActiveByTargets('CLASS', [])).toEqual([]);
      expect(mockDb.executeQuery).not.toHaveBeenCalled();
    });

    it('updateProgressOptimistic should increment version on match and return null on version conflict', async () => {
      const { client, queryMock } = createMockClient();
      const updatedRow = buildLearningProgressRow({
        current_level_id: 'cwl000000002',
        process_note: 'Moved to Unit 2.',
        version: 2,
        teacher_update_stats: {
          tp0000000001: { count: 2, lastAt: '2026-12-02T03:00:00Z' },
        },
      });
      queryMock.mockResolvedValueOnce({ rows: [updatedRow] });

      const updated = await mapper.updateProgressOptimistic(
        'lp0000000001',
        'cwl000000002',
        'Moved to Unit 2.',
        1,
        {
          lastUpdatedByAccountId: 'accTeacher01',
          lastUpdatedByRole: 'teacher',
          lastTeacherUpdatedAt: '2026-12-02T03:00:00Z',
          primaryTeacherProfileId: 'tp0000000001',
          teacherUpdateStats: {
            tp0000000001: { count: 2, lastAt: '2026-12-02T03:00:00Z' },
          },
        },
        client
      );

      expect(updated?.version).toBe(2);
      expect(updated?.currentLevelId).toBe('cwl000000002');
      const [sql, params] = queryMock.mock.calls[0];
      expect(sql).toContain('UPDATE dream.learning_progress');
      expect(sql).toContain('version = version + 1');
      expect(sql).toContain('AND version = $10');
      expect(sql).toContain("AND status = 'ACTIVE'");
      expect(params?.[9]).toBe(1);

      // Simulate optimistic lock conflict (0 rows returned)
      queryMock.mockResolvedValueOnce({ rows: [] });
      const conflicted = await mapper.updateProgressOptimistic(
        'lp0000000001',
        'cwl000000002',
        'Stale overwrite',
        1,
        {
          lastUpdatedByAccountId: 'accMonitor01',
          lastUpdatedByRole: 'monitor',
        },
        client
      );
      expect(conflicted).toBeNull();
      expect(queryMock.mock.calls[1][0]).toContain('AND version = $7');
      expect(queryMock.mock.calls[1][0]).not.toContain('last_teacher_updated_at');
    });
  });

  // ===========================================================================
  // 6. StudentProfileMapper — class binding candidate search
  // ===========================================================================
  describe('StudentProfileMapper', () => {
    let mapper: StudentProfileMapper;

    beforeEach(() => {
      mapper = new StudentProfileMapper(mockDb);
    });

    it('searchClassBindingCandidatesByNickname returns [] for short prefix without querying', async () => {
      const result = await mapper.searchClassBindingCandidatesByNickname('  ab  ');

      expect(result).toEqual([]);
      expect(mockDb.executeQuery).not.toHaveBeenCalled();
    });

    it('searchClassBindingCandidatesByNickname escapes wildcards, clamps limit, filters ACTIVE/UNBOUND, and returns minimum fields', async () => {
      mockDb.executeQuery.mockResolvedValueOnce([
        { id: 'stu000000001', nickname: 'AliceZ12', age: 9, status: 'ACTIVE' },
        { id: 'stu000000002', nickname: 'AliceT08', age: 8, status: 'UNBOUND' },
      ]);

      const result = await mapper.searchClassBindingCandidatesByNickname('A%_', 50);

      expect(result).toEqual([
        { id: 'stu000000001', nickname: 'AliceZ12', age: 9, status: 'ACTIVE' },
        { id: 'stu000000002', nickname: 'AliceT08', age: 8, status: 'UNBOUND' },
      ]);
      expect(Object.keys(result[0]).sort()).toEqual(['age', 'id', 'nickname', 'status']);
      const [sql, params] = mockDb.executeQuery.mock.calls[0];
      expect(sql).toContain('SELECT id, nickname, age, status');
      expect(sql).toContain('FROM dream.student_profiles');
      expect(sql).toContain('deleted_at IS NULL');
      expect(sql).toContain("status IN ('ACTIVE', 'UNBOUND')");
      expect(sql).toContain("LOWER(nickname) LIKE LOWER($1) || '%' ESCAPE '\\'");
      expect(sql).toContain('ORDER BY LOWER(nickname) ASC, id ASC');
      expect(sql).toContain('LIMIT $2');
      expect(params).toEqual(['A\\%\\_', 10]);
    });
  });

  describe('ClassStudentMapper trial parity helpers', () => {
    it('hasActiveGroupClassMembership checks ACTIVE membership in ACTIVE non-deleted class', async () => {
      const mapper = new ClassStudentMapper(mockDb);
      mockDb.getOne.mockResolvedValueOnce({ '?column?': 1 });

      const active = await mapper.hasActiveGroupClassMembership('stu000000001');
      expect(active).toBe(true);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.class_students cs');
      expect(sql).toContain('JOIN dream.classes c ON c.id = cs.class_id');
      expect(sql).toContain("cs.status = 'ACTIVE'");
      expect(sql).toContain("c.status = 'ACTIVE'");
      expect(sql).toContain('c.deleted_at IS NULL');
      expect(params).toEqual(['stu000000001']);

      mockDb.getOne.mockResolvedValueOnce(null);
      expect(await mapper.hasActiveGroupClassMembership('stu000000002')).toBe(false);
    });

    it('findLatestClassExitAtByStudentIds batches MAX(unbound_at) and returns empty map for []', async () => {
      const mapper = new ClassStudentMapper(mockDb);
      const empty = await mapper.findLatestClassExitAtByStudentIds([]);
      expect(empty.size).toBe(0);
      expect(mockDb.executeQuery).not.toHaveBeenCalled();

      const exitDate = new Date('2026-12-10T08:00:00.000Z');
      mockDb.executeQuery.mockResolvedValueOnce([
        { student_profile_id: 'stu000000001', latest_exit_at: exitDate.toISOString() },
      ]);

      const map = await mapper.findLatestClassExitAtByStudentIds([
        'stu000000001',
        'stu000000002',
      ]);
      expect(map.get('stu000000001')).toEqual(exitDate);
      expect(map.has('stu000000002')).toBe(false);
      const [sql, params] = mockDb.executeQuery.mock.calls[0];
      expect(sql).toContain('MAX(unbound_at) AS latest_exit_at');
      expect(sql).toContain("status IN ('REMOVED', 'CLASS_ARCHIVED_READONLY')");
      expect(sql).toContain('unbound_at IS NOT NULL');
      expect(sql).toContain('GROUP BY student_profile_id');
      expect(params).toEqual([['stu000000001', 'stu000000002']]);
    });
  });
});
