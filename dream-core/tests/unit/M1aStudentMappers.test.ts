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

    it('listTrialByMonitor and listAllTrial should query trial profiles', async () => {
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
