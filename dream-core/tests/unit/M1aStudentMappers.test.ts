/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import {
  StudentProfileMapper,
  StudentProfileStatusLogMapper,
  StudentClaimGuardMapper,
} from '../../src/db/index.js';
import type { StudentProfileRow } from '../../src/types/studentProfile.types.js';

function createMockClient(): { client: PoolClient; queryMock: jest.Mock } {
  const queryMock = jest.fn();
  const client = {
    query: queryMock,
    release: jest.fn(),
  } as unknown as PoolClient;
  return { client, queryMock };
}

function buildStudentRow(overrides: Partial<StudentProfileRow> = {}): StudentProfileRow {
  return {
    id: 'sp0000000001',
    account_id: 'acc000000001',
    status: 'ACTIVE',
    real_name: 'Alice Zhang',
    english_name: 'Alice',
    surname_initial: 'Z',
    age: 8,
    nickname: 'AliceZ08',
    nickname_suffix: '',
    gender: 'female',
    birth_date: '2018-05-01',
    avatar_key: null,
    preferred_course_type_ids: [],
    archive_reason_type: null,
    preferred_schedule_slots: [{ weekday: 6, startTime: '09:00', endTime: '10:00' }],
    student_note: 'Prefers phonics warm-up',
    note_version: 1,
    schedule_pref_version: 1,
    trial_owner_monitor_id: null,
    trial_contact: null,
    contact_info: '13800138000',
    classin_qr_key: null,
    claimed_at: null,
    archived_at: null,
    reactivated_at: null,
    reactivate_count: 0,
    last_trial_ts_settled_at: null,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    deleted_at: null,
    ...overrides,
  };
}

describe('M1A Student Mappers (DI Unit Tests)', () => {
  let mockDb: jest.Mocked<DatabaseService>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockDb = {
      executeQuery: jest.fn(),
      getOne: jest.fn(),
    } as unknown as jest.Mocked<DatabaseService>;
  });

  // ===========================================================================
  // 1. StudentProfileMapper (M1A extensions)
  // ===========================================================================
  describe('StudentProfileMapper M1A methods', () => {
    let mapper: StudentProfileMapper;

    beforeEach(() => {
      mapper = new StudentProfileMapper(mockDb);
    });

    it('create should persist trial UNBOUND profile with M1A fields and map record', async () => {
      mockDb.getOne.mockResolvedValueOnce(
        buildStudentRow({
          id: 'sp_trial_001',
          account_id: null,
          status: 'UNBOUND',
          nickname: 'LeoW07A',
          nickname_suffix: 'A',
          trial_owner_monitor_id: 'mon000000001',
          trial_contact: 'wechat_leo_mom',
          preferred_schedule_slots: [{ weekday: 7, startTime: '14:00', endTime: '15:00' }],
          student_note: 'Trial student note',
        })
      );

      const record = await mapper.create({
        id: 'sp_trial_001',
        accountId: null,
        status: 'UNBOUND',
        realName: 'Leo Wang',
        englishName: 'Leo',
        surnameInitial: 'W',
        age: 7,
        nickname: 'LeoW07A',
        nicknameSuffix: 'A',
        trialOwnerMonitorId: 'mon000000001',
        trialContact: 'wechat_leo_mom',
        preferredScheduleSlots: [{ weekday: 7, startTime: '14:00', endTime: '15:00' }],
        studentNote: 'Trial student note',
      });

      expect(record.id).toBe('sp_trial_001');
      expect(record.accountId).toBeNull();
      expect(record.status).toBe('UNBOUND');
      expect(record.nicknameSuffix).toBe('A');
      expect(record.trialOwnerMonitorId).toBe('mon000000001');
      expect(record.trialContact).toBe('wechat_leo_mom');
      expect(record.preferredScheduleSlots).toEqual([
        { weekday: 7, startTime: '14:00', endTime: '15:00' },
      ]);
      expect(record.studentNote).toBe('Trial student note');

      const [sql, params = []] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('INSERT INTO dream.student_profiles');
      expect(params[0]).toBe('sp_trial_001');
      expect(params[1]).toBeNull();
      expect(params[11]).toBe('UNBOUND');
      expect(params[12]).toBe('A');
    });

    it('findByIdForUpdate should execute SELECT ... FOR UPDATE on transaction client', async () => {
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValueOnce({ rows: [buildStudentRow()] });

      const record = await mapper.findByIdForUpdate('sp0000000001', client);
      expect(record?.id).toBe('sp0000000001');
      expect(queryMock).toHaveBeenCalledTimes(1);
      const [sql, params] = queryMock.mock.calls[0];
      expect(sql).toContain('FROM dream.student_profiles');
      expect(sql).toContain('WHERE id = $1 AND deleted_at IS NULL');
      expect(sql).toContain('FOR UPDATE');
      expect(params).toEqual(['sp0000000001']);

      await expect(
        mapper.findByIdForUpdate('sp0000000001', undefined as unknown as PoolClient)
      ).rejects.toThrow('findByIdForUpdate requires an active transaction client');
    });

    it('countOfficialActiveByAccount should count ACTIVE non-deleted profiles', async () => {
      mockDb.getOne.mockResolvedValueOnce({ total: 3 });

      const count = await mapper.countOfficialActiveByAccount('acc000000001');
      expect(count).toBe(3);

      const [sql, params = []] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain("account_id = $1 AND status = 'ACTIVE' AND deleted_at IS NULL");
      expect(params).toEqual(['acc000000001']);
    });

    it('existsByNicknameCaseInsensitive should check LOWER(nickname) with optional excludeId', async () => {
      mockDb.getOne.mockResolvedValueOnce({ '?column?': 1 });
      const exists1 = await mapper.existsByNicknameCaseInsensitive('alicez08');
      expect(exists1).toBe(true);
      expect(mockDb.getOne.mock.calls[0][0]).toContain('WHERE LOWER(nickname) = LOWER($1)');
      expect(mockDb.getOne.mock.calls[0][1]).toEqual(['alicez08']);

      mockDb.getOne.mockResolvedValueOnce(null);
      const exists2 = await mapper.existsByNicknameCaseInsensitive('alicez08', 'sp0000000001');
      expect(exists2).toBe(false);
      expect(mockDb.getOne.mock.calls[1][0]).toContain('AND id <> $2');
      expect(mockDb.getOne.mock.calls[1][1]).toEqual(['alicez08', 'sp0000000001']);
    });

    it('listByParentAccount should filter ACTIVE only or include OFFICIAL_PAUSED', async () => {
      mockDb.executeQuery.mockResolvedValueOnce([buildStudentRow()]);
      const activeOnly = await mapper.listByParentAccount('acc000000001', false);
      expect(activeOnly).toHaveLength(1);
      expect(mockDb.executeQuery.mock.calls[0][0]).toContain("status = 'ACTIVE'");
      expect(mockDb.executeQuery.mock.calls[0][0]).not.toContain('OFFICIAL_PAUSED');

      mockDb.executeQuery.mockResolvedValueOnce([
        buildStudentRow(),
        buildStudentRow({
          id: 'sp0000000002',
          status: 'ARCHIVED',
          archive_reason_type: 'OFFICIAL_PAUSED',
        }),
      ]);
      const withPaused = await mapper.listByParentAccount('acc000000001', true);
      expect(withPaused).toHaveLength(2);
      expect(withPaused[1].archiveReasonType).toBe('OFFICIAL_PAUSED');
      expect(mockDb.executeQuery.mock.calls[1][0]).toContain(
        "(status = 'ACTIVE' OR (status = 'ARCHIVED' AND archive_reason_type = 'OFFICIAL_PAUSED'))"
      );
    });

    it('listTrialByMonitor, listAllTrial, and listAllNonDeleted should query expected scopes', async () => {
      mockDb.executeQuery.mockResolvedValueOnce([
        buildStudentRow({ status: 'UNBOUND', account_id: null, trial_owner_monitor_id: 'mon1' }),
      ]);
      const byMonitor = await mapper.listTrialByMonitor('mon1');
      expect(byMonitor).toHaveLength(1);
      expect(mockDb.executeQuery.mock.calls[0][0]).toContain('WHERE trial_owner_monitor_id = $1');
      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual(['mon1']);

      mockDb.executeQuery.mockResolvedValueOnce([
        buildStudentRow({ status: 'UNBOUND', account_id: null }),
      ]);
      const allTrial = await mapper.listAllTrial();
      expect(allTrial).toHaveLength(1);
      expect(mockDb.executeQuery.mock.calls[1][0]).toContain(
        "WHERE (status = 'UNBOUND' OR trial_owner_monitor_id IS NOT NULL)"
      );

      mockDb.executeQuery.mockResolvedValueOnce([
        buildStudentRow({ id: 'sp_active_1', status: 'ACTIVE' }),
        buildStudentRow({ id: 'sp_arch_1', status: 'ARCHIVED', archive_reason_type: 'OFFICIAL_PAUSED' }),
      ]);
      const allNonDeleted = await mapper.listAllNonDeleted();
      expect(allNonDeleted).toHaveLength(2);
      expect(allNonDeleted[0].id).toBe('sp_active_1');
      expect(allNonDeleted[1].archiveReasonType).toBe('OFFICIAL_PAUSED');
      const [allSql, allParams] = mockDb.executeQuery.mock.calls[2];
      expect(allSql).toContain('FROM dream.student_profiles');
      expect(allSql).toContain('WHERE deleted_at IS NULL');
      expect(allSql).toContain('ORDER BY created_at DESC');
      expect(allParams).toEqual([]);
    });

    it('listMonitorAssociationsByStudentIds issues one UNION ALL query across four relations', async () => {
      mockDb.executeQuery.mockResolvedValueOnce([
        {
          student_profile_id: 'sp_alice_1',
          monitor_profile_id: 'mon_1',
          display_name: 'Monitor One',
          relation: 'TRIAL_OWNER',
        },
        {
          student_profile_id: 'sp_alice_1',
          monitor_profile_id: 'mon_2',
          display_name: 'Monitor Two',
          relation: 'TEACHER',
        },
        {
          student_profile_id: 'sp_bob_1',
          monitor_profile_id: 'mon_3',
          display_name: 'Monitor Three',
          relation: 'HOLDER',
        },
        {
          student_profile_id: 'sp_bob_1',
          monitor_profile_id: 'mon_4',
          display_name: 'Monitor Four',
          relation: 'OWN_CHILD',
        },
      ]);

      const records = await mapper.listMonitorAssociationsByStudentIds([
        'sp_alice_1',
        'sp_bob_1',
      ]);

      expect(records).toEqual([
        {
          studentProfileId: 'sp_alice_1',
          monitorProfileId: 'mon_1',
          displayName: 'Monitor One',
          relation: 'TRIAL_OWNER',
        },
        {
          studentProfileId: 'sp_alice_1',
          monitorProfileId: 'mon_2',
          displayName: 'Monitor Two',
          relation: 'TEACHER',
        },
        {
          studentProfileId: 'sp_bob_1',
          monitorProfileId: 'mon_3',
          displayName: 'Monitor Three',
          relation: 'HOLDER',
        },
        {
          studentProfileId: 'sp_bob_1',
          monitorProfileId: 'mon_4',
          displayName: 'Monitor Four',
          relation: 'OWN_CHILD',
        },
      ]);

      expect(mockDb.executeQuery).toHaveBeenCalledTimes(1);
      const [sql, params] = mockDb.executeQuery.mock.calls[0];

      // One UNION ALL snapshot over four relation sources, de-duplicated.
      expect(sql).toContain('SELECT DISTINCT');
      expect((String(sql).match(/UNION ALL/g) ?? []).length).toBe(3);
      expect(sql).toContain("'TRIAL_OWNER'::text");
      expect(sql).toContain("'TEACHER'::text");
      expect(sql).toContain("'HOLDER'::text");
      expect(sql).toContain("'OWN_CHILD'::text");
      expect(sql).toContain('ANY($1::text[])');
      expect(sql).toContain('FROM dream.student_profiles sp');
      expect(sql).toContain('JOIN dream.timeslots ts');
      expect(sql).toContain('JOIN dream.teacher_profiles tp');
      expect(sql).toContain('JOIN dream.monitor_profiles mp');

      // Relation predicates.
      expect(sql).toContain("sp.status = 'UNBOUND'");
      expect(sql).toContain('mp.id = sp.trial_owner_monitor_id');
      expect(sql).toContain("ts.slot_kind = 'ONE_ON_ONE'");
      expect(sql).toContain("ts.status <> 'CANCELLED'");
      expect(sql).toContain('tp.id = ts.current_teacher_id');
      expect(sql).toContain('tp.id = ts.original_teacher_id');
      expect(sql).toContain('mp.id = tp.monitor_profile_id');
      // TEACHER branch mirrors the dynamic-access recency window (future/held or last 90 days).
      expect(sql).toContain(
        "ts.lesson_date >= CURRENT_DATE - INTERVAL '90 days'\n            OR ts.status IN ('SCHEDULED', 'UNSCHEDULED')"
      );
      expect(sql).toContain("ts.status IN ('UNSCHEDULED', 'SCHEDULED')");
      expect(sql).toContain('mp.account_id = ts.holder_account_id');
      expect(sql).toContain("sp.status = 'ACTIVE'");
      expect(sql).toContain('mp.account_id = sp.account_id');

      // Dynamic-access relations (TEACHER/HOLDER) cover both ACTIVE and UNBOUND students,
      // matching buildMonitorDynamicAccessPredicate.
      const teacherBranch = String(sql).slice(
        String(sql).indexOf("'TEACHER'::text"),
        String(sql).indexOf("'HOLDER'::text")
      );
      const holderBranch = String(sql).slice(
        String(sql).indexOf("'HOLDER'::text"),
        String(sql).indexOf("'OWN_CHILD'::text")
      );
      expect(teacherBranch).toContain("sp.status IN ('ACTIVE', 'UNBOUND')");
      expect(holderBranch).toContain("sp.status IN ('ACTIVE', 'UNBOUND')");

      // Student and monitor lifecycle filters must be pushed into all four branches.
      expect((String(sql).match(/sp\.deleted_at IS NULL/g) ?? []).length).toBe(4);
      expect((String(sql).match(/mp\.deleted_at IS NULL/g) ?? []).length).toBe(4);
      expect((String(sql).match(/mp\.status <> 'RESIGNED'/g) ?? []).length).toBe(4);
      expect(sql).toContain('tp.deleted_at IS NULL');

      expect(params).toEqual([['sp_alice_1', 'sp_bob_1']]);
    });

    it('listMonitorAssociationsByStudentIds returns [] without querying for an empty id list', async () => {
      const records = await mapper.listMonitorAssociationsByStudentIds([]);

      expect(records).toEqual([]);
      expect(mockDb.executeQuery).not.toHaveBeenCalled();
    });

    it('listByTeacher links non-cancelled 1v1 lessons and ACTIVE class memberships with DISTINCT', async () => {
      mockDb.executeQuery.mockResolvedValueOnce([
        buildStudentRow({ id: 'sp_teacher_1' }),
      ]);

      const records = await mapper.listByTeacher('tchProf00001');

      expect(records).toHaveLength(1);
      const [sql, params] = mockDb.executeQuery.mock.calls[0];
      expect(sql).toContain('SELECT DISTINCT sp.*');
      expect(sql).toContain('FROM dream.student_profiles sp');
      expect(sql).toContain("ts.slot_kind = 'ONE_ON_ONE'");
      expect(sql).toContain("ts.status <> 'CANCELLED'");
      expect(sql).toContain('ts.original_teacher_id = $1 OR ts.current_teacher_id = $1');
      expect(sql).toContain('ts.student_profile_id = sp.id OR ts.actual_student_profile_id = sp.id');
      expect(sql).toContain('FROM dream.class_students cs');
      expect(sql).toContain('JOIN dream.classes c ON c.id = cs.class_id');
      expect(sql).toContain("cs.status = 'ACTIVE'");
      expect(sql).toContain("c.status = 'ACTIVE'");
      expect(sql).toContain('c.teacher_profile_id = $1');
      expect(sql).toContain('ORDER BY sp.updated_at DESC, sp.id ASC');
      expect(params).toEqual(['tchProf00001']);
    });

    it('resolves all four trial segments in one UNION ALL snapshot with pushed-down filters', async () => {
      mockDb.executeQuery.mockResolvedValueOnce([
        { ...buildStudentRow({ id: 'sp_in_1', status: 'UNBOUND' }), segment: 'inTrial' },
        {
          ...buildStudentRow({ id: 'sp_pending_1', status: 'UNBOUND' }),
          segment: 'pendingClaim',
        },
        { ...buildStudentRow({ id: 'sp_conv_1', status: 'ACTIVE' }), segment: 'converted' },
        {
          ...buildStudentRow({ id: 'sp_arch_1', status: 'ARCHIVED' }),
          segment: 'archived',
        },
      ]);

      const entries = await mapper.listAdminTrialSegments();

      expect(entries.map((entry) => [entry.segment, entry.record.id])).toEqual([
        ['inTrial', 'sp_in_1'],
        ['pendingClaim', 'sp_pending_1'],
        ['converted', 'sp_conv_1'],
        ['archived', 'sp_arch_1'],
      ]);
      expect(mockDb.executeQuery).toHaveBeenCalledTimes(1);

      const [sql, params] = mockDb.executeQuery.mock.calls[0];
      expect(sql).toContain("'inTrial'::text AS segment");
      expect(sql).toContain("'pendingClaim'::text AS segment");
      expect(sql).toContain("'converted'::text AS segment");
      expect(sql).toContain("'archived'::text AS segment");
      expect((String(sql).match(/UNION ALL/g) ?? []).length).toBe(3);

      expect(sql).toContain("sp.status = 'UNBOUND'");
      expect(sql).toContain('EXISTS (');
      expect(sql).toContain('NOT EXISTS (');
      expect(sql).toContain("ts.status IN ('UNSCHEDULED', 'SCHEDULED')");
      expect(sql).toContain('FROM dream.class_students cs');
      expect(sql).toContain("cs.status = 'ACTIVE'");
      expect(sql).toContain("c.status = 'ACTIVE'");
      expect(sql).toContain('c.deleted_at IS NULL');
      expect(sql).toContain("sp.status = 'ACTIVE'");
      expect(sql).toContain('sp.claimed_at IS NOT NULL');
      expect(sql).toContain("sp.claimed_at >= NOW() - INTERVAL '30 days'");
      expect(sql).toContain("sp.status = 'ARCHIVED'");
      expect(sql).toContain("sp.archive_reason_type = 'TRIAL_EXPIRED'");
      // OFFICIAL_PAUSED and every other archive reason must never enter the trial pool.
      expect(sql).not.toContain('OFFICIAL_PAUSED');
      expect(params).toEqual([]);
    });

    it('touchLastTrialTsSettledAt uses GREATEST and only updates UNBOUND profiles on the same client', async () => {
      const { client, queryMock } = createMockClient();
      const settledAt = new Date('2026-12-01T18:00:00.000Z');
      queryMock.mockResolvedValueOnce({ rows: [{ id: 'sp_trial_1' }] });

      const updated = await mapper.touchLastTrialTsSettledAt(
        ['sp_trial_1', 'sp_trial_2'],
        settledAt,
        client
      );

      expect(updated).toBe(1);
      expect(queryMock).toHaveBeenCalledWith(
        expect.stringContaining(
          'last_trial_ts_settled_at = GREATEST(COALESCE(last_trial_ts_settled_at, $2), $2)'
        ),
        [['sp_trial_1', 'sp_trial_2'], settledAt]
      );
      const [sql] = queryMock.mock.calls[0];
      expect(sql).toContain("status = 'UNBOUND'");
      expect(sql).toContain('deleted_at IS NULL');
    });

    it('touchLastTrialTsSettledAt skips the query for an empty student list', async () => {
      const { client, queryMock } = createMockClient();

      const updated = await mapper.touchLastTrialTsSettledAt([], new Date(), client);

      expect(updated).toBe(0);
      expect(queryMock).not.toHaveBeenCalled();
    });

    it('atomicClaimToParent should atomically update UNBOUND profile to ACTIVE and return null if raced', async () => {
      const { client, queryMock } = createMockClient();
      const claimedAt = new Date('2026-11-10T10:00:00Z');
      queryMock.mockResolvedValueOnce({
        rows: [
          buildStudentRow({
            id: 'sp_trial_001',
            account_id: 'acc_parent_1',
            status: 'ACTIVE',
            claimed_at: claimedAt,
          }),
        ],
      });

      const claimed = await mapper.atomicClaimToParent('sp_trial_001', 'acc_parent_1', client);
      expect(claimed?.accountId).toBe('acc_parent_1');
      expect(claimed?.status).toBe('ACTIVE');
      expect(claimed?.claimedAt).toEqual(claimedAt);

      const [sql, params] = queryMock.mock.calls[0];
      expect(sql).toContain("status = 'ACTIVE'");
      expect(sql).toContain("WHERE id = $1 AND status = 'UNBOUND' AND deleted_at IS NULL");
      expect(params).toEqual(['sp_trial_001', 'acc_parent_1']);

      queryMock.mockResolvedValueOnce({ rows: [] });
      const raced = await mapper.atomicClaimToParent('sp_trial_001', 'acc_parent_2', client);
      expect(raced).toBeNull();
    });

    it('updateNoteOptimistic and updateSchedulePrefsOptimistic should enforce version check', async () => {
      mockDb.getOne.mockResolvedValueOnce(
        buildStudentRow({ student_note: 'Updated note', note_version: 2 })
      );
      const updatedNote = await mapper.updateNoteOptimistic('sp0000000001', 'Updated note', 1);
      expect(updatedNote?.noteVersion).toBe(2);
      expect(mockDb.getOne.mock.calls[0][0]).toContain('note_version = note_version + 1');
      expect(mockDb.getOne.mock.calls[0][0]).toContain('WHERE id = $1 AND note_version = $3');

      mockDb.getOne.mockResolvedValueOnce(null);
      const staleNote = await mapper.updateNoteOptimistic('sp0000000001', 'Stale', 1);
      expect(staleNote).toBeNull();

      mockDb.getOne.mockResolvedValueOnce(
        buildStudentRow({
          preferred_schedule_slots: [{ weekday: 1, startTime: '18:00', endTime: '19:00' }],
          schedule_pref_version: 2,
        })
      );
      const updatedSlots = await mapper.updateSchedulePrefsOptimistic(
        'sp0000000001',
        [{ weekday: 1, startTime: '18:00', endTime: '19:00' }],
        1
      );
      expect(updatedSlots?.schedulePrefVersion).toBe(2);
      expect(mockDb.getOne.mock.calls[2][0]).toContain(
        'schedule_pref_version = schedule_pref_version + 1'
      );
    });

    it('archiveProfile and reactivateProfile should transition status and track timestamps/counts', async () => {
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValueOnce({
        rows: [
          buildStudentRow({
            status: 'ARCHIVED',
            archive_reason_type: 'OFFICIAL_PAUSED',
            archived_at: '2026-11-15T00:00:00Z',
          }),
        ],
      });

      const archived = await mapper.archiveProfile('sp0000000001', 'OFFICIAL_PAUSED', client);
      expect(archived?.status).toBe('ARCHIVED');
      expect(archived?.archiveReasonType).toBe('OFFICIAL_PAUSED');
      expect(queryMock.mock.calls[0][0]).toContain(
        "WHERE id = $1 AND status IN ('ACTIVE', 'UNBOUND') AND deleted_at IS NULL"
      );

      queryMock.mockResolvedValueOnce({
        rows: [
          buildStudentRow({
            status: 'ACTIVE',
            archive_reason_type: null,
            reactivated_at: '2026-11-20T00:00:00Z',
            reactivate_count: 1,
          }),
        ],
      });
      const reactivated = await mapper.reactivateProfile('sp0000000001', client);
      expect(reactivated?.status).toBe('ACTIVE');
      expect(reactivated?.reactivateCount).toBe(1);
      expect(queryMock.mock.calls[1][0]).toContain(
        "CASE WHEN account_id IS NOT NULL THEN 'ACTIVE' ELSE 'UNBOUND' END"
      );
    });

    it('reassignTrialOwner and findUnboundTrialCandidatesForExpiry should work for handover & cron', async () => {
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValueOnce({
        rows: [
          buildStudentRow({
            id: 'sp_trial_001',
            account_id: null,
            status: 'UNBOUND',
            trial_owner_monitor_id: 'mon_new',
          }),
        ],
      });

      const reassigned = await mapper.reassignTrialOwner('mon_old', 'mon_new', client);
      expect(reassigned).toHaveLength(1);
      expect(reassigned[0].trialOwnerMonitorId).toBe('mon_new');
      expect(queryMock.mock.calls[0][0]).toContain(
        "WHERE trial_owner_monitor_id = $1 AND status = 'UNBOUND' AND deleted_at IS NULL"
      );

      mockDb.executeQuery.mockResolvedValueOnce([
        buildStudentRow({ id: 'sp_trial_002', account_id: null, status: 'UNBOUND' }),
      ]);
      const candidates = await mapper.findUnboundTrialCandidatesForExpiry();
      expect(candidates).toHaveLength(1);
      expect(mockDb.executeQuery.mock.calls[0][0]).toContain(
        "WHERE status = 'UNBOUND' AND deleted_at IS NULL"
      );
    });

    it('create, update, updateById and row mapping should persist contact_info and classin_qr_key with fallback', async () => {
      mockDb.getOne.mockResolvedValueOnce(
        buildStudentRow({
          id: 'sp_qr_001',
          contact_info: 'wx_parent_01',
          classin_qr_key: 'private/dream/students/qr/202612/06/qr001.webp',
        })
      );

      const created = await mapper.create({
        id: 'sp_qr_001',
        accountId: 'acc000000001',
        realName: 'Alice Zhang',
        englishName: 'Alice',
        surnameInitial: 'Z',
        age: 8,
        nickname: 'AliceZ08',
        contactInfo: 'wx_parent_01',
        classinQrKey: 'private/dream/students/qr/202612/06/qr001.webp',
      });

      expect(created.contactInfo).toBe('wx_parent_01');
      expect(created.classinQrKey).toBe('private/dream/students/qr/202612/06/qr001.webp');
      const [insertSql, insertParams = []] = mockDb.getOne.mock.calls[0];
      expect(insertSql).toContain('contact_info');
      expect(insertSql).toContain('classin_qr_key');
      expect(insertParams[17]).toBe('wx_parent_01');
      expect(insertParams[18]).toBe('private/dream/students/qr/202612/06/qr001.webp');

      // Fallback when contact_info is empty string and trial_contact is populated
      mockDb.getOne.mockResolvedValueOnce(
        buildStudentRow({
          contact_info: '',
          trial_contact: 'legacy_trial_9999',
          classin_qr_key: null,
        })
      );
      const fallbackRecord = await mapper.findById('sp0000000001');
      expect(fallbackRecord?.contactInfo).toBe('legacy_trial_9999');
      expect(fallbackRecord?.classinQrKey).toBeNull();

      // Parent-scoped update supports clearing classinQrKey to null
      mockDb.getOne.mockResolvedValueOnce(
        buildStudentRow({
          contact_info: '13999998888',
          classin_qr_key: null,
        })
      );
      const updatedParent = await mapper.update('sp0000000001', 'acc000000001', {
        contactInfo: '13999998888',
        classinQrKey: null,
      });
      expect(updatedParent?.contactInfo).toBe('13999998888');
      expect(updatedParent?.classinQrKey).toBeNull();
      const [updateSql, updateParams = []] = mockDb.getOne.mock.calls[2];
      expect(updateSql).toContain('contact_info = $3');
      expect(updateSql).toContain('classin_qr_key = $4');
      expect(updateSql).toContain('WHERE id = $1 AND account_id = $2 AND deleted_at IS NULL');
      expect(updateSql).not.toContain('english_name');
      expect(updateSql).not.toContain('surname_initial');
      expect(updateSql).not.toContain('nickname =');
      expect(updateParams).toEqual(['sp0000000001', 'acc000000001', '13999998888', null]);

      // Staff updateById updates mutable fields & increments schedule_pref_version when slots change
      mockDb.getOne.mockResolvedValueOnce(
        buildStudentRow({
          contact_info: 'wx_staff_edit',
          classin_qr_key: 'private/dream/students/qr/202612/06/newqr.webp',
          schedule_pref_version: 2,
        })
      );
      const updatedStaff = await mapper.updateById('sp0000000001', {
        contactInfo: 'wx_staff_edit',
        classinQrKey: 'private/dream/students/qr/202612/06/newqr.webp',
        preferredScheduleSlots: [{ weekday: 1, startTime: '18:00', endTime: '24:00' }],
      });
      expect(updatedStaff?.contactInfo).toBe('wx_staff_edit');
      expect(updatedStaff?.classinQrKey).toBe('private/dream/students/qr/202612/06/newqr.webp');
      const [staffSql] = mockDb.getOne.mock.calls[3];
      expect(staffSql).toContain('preferred_schedule_slots =');
      expect(staffSql).toContain('schedule_pref_version = schedule_pref_version + 1');
      expect(staffSql).toContain('contact_info =');
      expect(staffSql).toContain('classin_qr_key =');
      expect(staffSql).toContain('WHERE id = $1 AND deleted_at IS NULL');
      expect(staffSql).not.toContain('account_id = $2');
    });

    it('hasMonitorDynamicAccess, listDynamicForMonitor, and listDynamicForMonitorAvailability support 4 dynamic conditions (including own ACTIVE children) while excluding PENDING_CONFIRM', async () => {
      mockDb.getOne.mockResolvedValueOnce({ '?column?': 1 });

      const allowed = await mapper.hasMonitorDynamicAccess(
        'mon_00000001',
        'acc_mon_0001',
        'sp0000000001'
      );
      expect(allowed).toBe(true);
      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('FROM dream.student_profiles sp');
      expect(sql).toContain('FROM dream.timeslots ts');
      expect(sql).toContain('JOIN dream.teacher_profiles tp');
      expect(sql).toContain("sp.status = 'UNBOUND' AND sp.trial_owner_monitor_id = $1");
      expect(sql).toContain("sp.status IN ('ACTIVE', 'UNBOUND')");
      expect(sql).toContain("ts.slot_kind = 'ONE_ON_ONE'");
      expect(sql).toContain("INTERVAL '90 days'");
      expect(sql).toContain(
        "(sp.status = 'ACTIVE' AND $2::varchar IS NOT NULL AND sp.account_id = $2)"
      );
      expect(sql).not.toContain('PENDING_CONFIRM');
      expect(sql).not.toContain('dream.course_orders');
      expect(sql).not.toContain('ts.deleted_at');
      expect(params).toEqual(['mon_00000001', 'acc_mon_0001', 'sp0000000001']);

      mockDb.getOne.mockResolvedValueOnce(null);
      const denied = await mapper.hasMonitorDynamicAccess('mon_00000001', null, 'sp0000000002');
      expect(denied).toBe(false);

      mockDb.executeQuery.mockResolvedValueOnce([
        buildStudentRow({
          id: 'sp_own_child',
          account_id: 'acc_mon_0001',
          status: 'ACTIVE',
          nickname: 'ChildZ08',
        }),
        buildStudentRow({
          id: 'sp_trial_own',
          account_id: null,
          status: 'UNBOUND',
          trial_owner_monitor_id: 'mon_00000001',
          nickname: 'TrialZ07',
        }),
      ]);
      const dynamicList = await mapper.listDynamicForMonitor('mon_00000001', 'acc_mon_0001');
      expect(dynamicList).toHaveLength(2);
      expect(dynamicList[0].id).toBe('sp_own_child');
      expect(dynamicList[0].accountId).toBe('acc_mon_0001');
      expect(dynamicList[1].trialOwnerMonitorId).toBe('mon_00000001');
      const [dynSql, dynParams] = mockDb.executeQuery.mock.calls[0];
      expect(dynSql).toContain('SELECT sp.*');
      expect(dynSql).toContain('FROM dream.student_profiles sp');
      expect(dynSql).toContain(
        "(sp.status = 'ACTIVE' AND $2::varchar IS NOT NULL AND sp.account_id = $2)"
      );
      expect(dynSql).toContain('ORDER BY sp.created_at DESC');
      expect(dynSql).not.toContain('PENDING_CONFIRM');
      expect(dynSql).not.toContain('dream.course_orders');
      expect(dynParams).toEqual(['mon_00000001', 'acc_mon_0001']);

      mockDb.executeQuery.mockResolvedValueOnce([
        {
          id: 'sp_own_child',
          nickname: 'ChildZ08',
          status: 'ACTIVE',
          trial_owner_monitor_id: null,
          preferred_schedule_slots: [{ weekday: 6, startTime: '09:00', endTime: '10:00' }],
        },
      ]);
      const availList = await mapper.listDynamicForMonitorAvailability(
        'mon_00000001',
        'acc_mon_0001'
      );
      expect(availList).toHaveLength(1);
      expect(availList[0].id).toBe('sp_own_child');
      const [availSql, availParams] = mockDb.executeQuery.mock.calls[1];
      expect(availSql).toContain(
        "(sp.status = 'ACTIVE' AND $2::varchar IS NOT NULL AND sp.account_id = $2)"
      );
      expect(availSql).not.toContain('PENDING_CONFIRM');
      expect(availSql).not.toContain('dream.course_orders');
      expect(availParams).toEqual(['mon_00000001', 'acc_mon_0001']);
    });

    it('searchOrderCandidatesByNickname enforces >=3 chars, escapes LIKE wildcards, limits to 10, and projects zero PII', async () => {
      const tooShort = await mapper.searchOrderCandidatesByNickname('  ab  ');
      expect(tooShort).toEqual([]);
      expect(mockDb.executeQuery).not.toHaveBeenCalled();

      mockDb.executeQuery.mockResolvedValueOnce([
        { id: 'stu000000001', nickname: 'Ali%ce_1\\', status: 'ACTIVE', raw_contact: '13800138000' },
        { id: 'stu000000002', nickname: 'AliTrial', status: 'UNBOUND', raw_contact: null },
      ]);

      const rows = await mapper.searchOrderCandidatesByNickname(' Ali%_\\ ', 99);
      expect(rows).toEqual([
        { id: 'stu000000001', nickname: 'Ali%ce_1\\', status: 'ACTIVE', contactPhoneLast4: '8000' },
        { id: 'stu000000002', nickname: 'AliTrial', status: 'UNBOUND', contactPhoneLast4: null },
      ]);

      const [sql, params] = mockDb.executeQuery.mock.calls[0];
      expect(sql).toContain('id,');
      expect(sql).toContain('nickname,');
      expect(sql).toContain('status,');
      expect(sql).toContain('FROM dream.student_profiles');
      expect(sql).toContain('deleted_at IS NULL');
      expect(sql).toContain("status IN ('ACTIVE', 'UNBOUND')");
      expect(sql).toContain("LIKE LOWER($1) || '%' ESCAPE '\\'");
      expect(sql).toContain('LIMIT $2');
      expect(sql).not.toContain('real_name');
      expect(params).toEqual(['Ali\\%\\_\\\\', 10]);
    });

    it('updateCanonicalNicknameById should update only canonical identity columns without touching age', async () => {
      mockDb.getOne.mockResolvedValueOnce(
        buildStudentRow({
          id: 'sp0000000001',
          english_name: 'Bob',
          surname_initial: 'L',
          nickname_suffix: 'a',
          nickname: 'BobLa10',
          age: 8,
        })
      );

      const updated = await mapper.updateCanonicalNicknameById('sp0000000001', {
        englishName: 'Bob',
        surnameInitial: 'L',
        nicknameSuffix: 'a',
        nickname: 'BobLa10',
      });

      expect(updated?.nickname).toBe('BobLa10');
      expect(updated?.englishName).toBe('Bob');
      expect(updated?.surnameInitial).toBe('L');
      expect(updated?.nicknameSuffix).toBe('a');
      expect(updated?.age).toBe(8);

      const [sql, params] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('UPDATE dream.student_profiles');
      expect(sql).toContain('english_name = $1');
      expect(sql).toContain('surname_initial = $2');
      expect(sql).toContain('nickname_suffix = $3');
      expect(sql).toContain('nickname = $4');
      expect(sql).toContain('updated_at = NOW()');
      expect(sql).toContain('WHERE id = $5 AND deleted_at IS NULL');
      expect(sql).toContain('RETURNING *;');
      expect(sql).not.toContain('age =');
      expect(params).toEqual(['Bob', 'L', 'a', 'BobLa10', 'sp0000000001']);
    });
  });

  // ===========================================================================
  // 2. StudentProfileStatusLogMapper
  // ===========================================================================
  describe('StudentProfileStatusLogMapper', () => {
    let logMapper: StudentProfileStatusLogMapper;

    beforeEach(() => {
      logMapper = new StudentProfileStatusLogMapper(mockDb);
    });

    it('append should insert immutable status transition log with 12-char id', async () => {
      mockDb.getOne.mockResolvedValueOnce({
        id: 'log123456789',
        student_profile_id: 'sp0000000001',
        from_status: 'UNBOUND',
        to_status: 'ACTIVE',
        archive_reason_type: null,
        trigger_source: 'CLAIM_SELF',
        actor_account_id: 'acc000000001',
        reason: null,
        metadata: { channel: 'SELF_CLAIM' },
        trace_id: 'trace-abc',
        created_at: '2026-11-20T00:00:00Z',
      });

      const log = await logMapper.append({
        studentProfileId: 'sp0000000001',
        fromStatus: 'UNBOUND',
        toStatus: 'ACTIVE',
        triggerSource: 'CLAIM_SELF',
        actorAccountId: 'acc000000001',
        metadata: { channel: 'SELF_CLAIM' },
        traceId: 'trace-abc',
      });

      expect(log.id).toBe('log123456789');
      expect(log.fromStatus).toBe('UNBOUND');
      expect(log.toStatus).toBe('ACTIVE');
      expect(log.triggerSource).toBe('CLAIM_SELF');
      expect(log.metadata).toEqual({ channel: 'SELF_CLAIM' });

      const [sql, params = []] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('INSERT INTO dream.student_profile_status_logs');
      expect(String(params[0])).toHaveLength(12);
    });

    it('listByStudentProfileId should default limit to 20 and order DESC', async () => {
      mockDb.executeQuery.mockResolvedValueOnce([]);

      await logMapper.listByStudentProfileId('sp0000000001');
      const [sql, params] = mockDb.executeQuery.mock.calls[0];
      expect(sql).toContain('FROM dream.student_profile_status_logs');
      expect(sql).toContain('ORDER BY created_at DESC, id DESC');
      expect(sql).toContain('LIMIT $2');
      expect(params).toEqual(['sp0000000001', 20]);
    });
  });

  // ===========================================================================
  // 3. StudentClaimGuardMapper
  // ===========================================================================
  describe('StudentClaimGuardMapper', () => {
    let guardMapper: StudentClaimGuardMapper;

    beforeEach(() => {
      guardMapper = new StudentClaimGuardMapper(mockDb);
    });

    it('getByAccountId should return null when absent and mapped record when present', async () => {
      mockDb.getOne.mockResolvedValueOnce(null);
      expect(await guardMapper.getByAccountId('acc000000001')).toBeNull();

      mockDb.getOne.mockResolvedValueOnce({
        account_id: 'acc000000001',
        fail_count: 3,
        locked_until: null,
        updated_at: '2026-11-20T00:00:00Z',
      });
      const record = await guardMapper.getByAccountId('acc000000001');
      expect(record?.failCount).toBe(3);
      expect(record?.lockedUntil).toBeNull();
    });

    it('recordFailure should increment counter and lock for 30 minutes at 5 failures', async () => {
      const lockTime = new Date('2026-11-20T00:30:00Z');
      mockDb.getOne.mockResolvedValueOnce({
        account_id: 'acc000000001',
        fail_count: 5,
        locked_until: lockTime,
        updated_at: '2026-11-20T00:00:00Z',
      });

      const result = await guardMapper.recordFailure('acc000000001', 5, 30);
      expect(result.failCount).toBe(5);
      expect(result.lockedUntil).toEqual(lockTime);

      const [sql, params = []] = mockDb.getOne.mock.calls[0];
      expect(sql).toContain('INSERT INTO dream.student_claim_guards');
      expect(sql).toContain('ON CONFLICT (account_id) DO UPDATE');
      expect(sql).toContain("INTERVAL '1 minute'");
      expect(params).toEqual(['acc000000001', 5, 30]);
    });

    it('resetOnSuccess should reset fail_count to 0 and clear locked_until', async () => {
      mockDb.executeQuery.mockResolvedValueOnce([]);

      await guardMapper.resetOnSuccess('acc000000001');
      const [sql, params] = mockDb.executeQuery.mock.calls[0];
      expect(sql).toContain('INSERT INTO dream.student_claim_guards');
      expect(sql).toContain('fail_count = 0');
      expect(sql).toContain('locked_until = NULL');
      expect(params).toEqual(['acc000000001']);
    });
  });
});
