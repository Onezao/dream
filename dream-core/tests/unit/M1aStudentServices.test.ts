/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, DatabaseService } from '@topeetop/shared-core';
import {
  AuditLogMapper,
  FailClosedStudentAssetCheckStub,
  NoopStudentArchivePropagationStub,
  StaffAccountCheckPort,
  StudentArchivePropagationPort,
  StudentAssetCheckPort,
  StudentClaimGuardMapper,
  StudentLifecycleService,
  StudentProfileMapper,
  StudentProfileRecord,
  StudentProfileService,
  StudentProfileStatusLogMapper,
  SystemConfigService,
  TeacherStudentAccessPort,
  TrialStudentService,
  generateCanonicalNickname,
  parseCanonicalNickname,
} from '../../src/index.js';

function createMockClient(): PoolClient {
  return {
    query: jest.fn(),
    release: jest.fn(),
  } as unknown as PoolClient;
}

function createMockDb(client: PoolClient): jest.Mocked<DatabaseService> {
  return {
    executeQuery: jest.fn(),
    getOne: jest.fn(),
    executeTx: jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client)),
  } as unknown as jest.Mocked<DatabaseService>;
}

function buildProfileRecord(
  overrides: Partial<StudentProfileRecord> = {}
): StudentProfileRecord {
  return {
    id: 'sp0000000001',
    accountId: 'acc_parent_1',
    status: 'ACTIVE',
    realName: 'Alice Zhang',
    englishName: 'Alice',
    surnameInitial: 'Z',
    age: 8,
    nickname: 'AliceZ08',
    nicknameSuffix: '',
    gender: 'female',
    birthDate: '2018-05-01',
    avatarKey: null,
    preferredCourseTypeIds: ['ct_phonics'],
    archiveReasonType: null,
    preferredScheduleSlots: [{ weekday: 6, startTime: '06:00', endTime: '11:00' }],
    studentNote: 'Likes phonics games',
    noteVersion: 1,
    schedulePrefVersion: 1,
    trialOwnerMonitorId: null,
    trialContact: null,
    claimedAt: null,
    archivedAt: null,
    reactivatedAt: null,
    reactivateCount: 0,
    lastTrialTsSettledAt: null,
    createdAt: new Date('2026-10-01T00:00:00Z'),
    updatedAt: new Date('2026-10-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

async function expectApiError(
  promise: Promise<unknown>,
  expectedStatus: number,
  expectedErrorCode: string
): Promise<ApiError> {
  try {
    await promise;
    throw new Error(`Expected ApiError(${expectedStatus}, ${expectedErrorCode}), but resolved`);
  } catch (err) {
    expect(ApiError.isApiError(err)).toBe(true);
    const apiErr = err as ApiError;
    expect(apiErr.statusCode).toBe(expectedStatus);
    expect(apiErr.errorCode).toBe(expectedErrorCode);
    return apiErr;
  }
}

describe('M1A Student L2 Services (DI Unit Tests)', () => {
  let mockClient: PoolClient;
  let mockDb: jest.Mocked<DatabaseService>;
  let studentProfileMapper: jest.Mocked<StudentProfileMapper>;
  let statusLogMapper: jest.Mocked<StudentProfileStatusLogMapper>;
  let claimGuardMapper: jest.Mocked<StudentClaimGuardMapper>;
  let auditLogMapper: jest.Mocked<AuditLogMapper>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockClient = createMockClient();
    mockDb = createMockDb(mockClient);

    studentProfileMapper = {
      lockAccountScope: jest.fn().mockResolvedValue(undefined),
      countOfficialActiveByAccount: jest.fn().mockResolvedValue(0),
      existsByNicknameCaseInsensitive: jest.fn().mockResolvedValue(false),
      create: jest.fn(),
      findById: jest.fn(),
      findByIdForUpdate: jest.fn(),
      findByNickname: jest.fn(),
      listByParentAccount: jest.fn().mockResolvedValue([]),
      listTrialByMonitor: jest.fn().mockResolvedValue([]),
      listAllTrial: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
      updateNoteOptimistic: jest.fn(),
      updateSchedulePrefsOptimistic: jest.fn(),
      atomicClaimToParent: jest.fn(),
      archiveProfile: jest.fn(),
      reactivateProfile: jest.fn(),
      reassignTrialOwner: jest.fn().mockResolvedValue([]),
      findUnboundTrialCandidatesForExpiry: jest.fn().mockResolvedValue([]),
      softDelete: jest.fn().mockResolvedValue(true),
    } as unknown as jest.Mocked<StudentProfileMapper>;

    statusLogMapper = {
      append: jest.fn().mockResolvedValue({ id: 'slog_001' }),
      listByStudentProfileId: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<StudentProfileStatusLogMapper>;

    claimGuardMapper = {
      getByAccountId: jest.fn().mockResolvedValue(null),
      recordFailure: jest.fn(),
      resetOnSuccess: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<StudentClaimGuardMapper>;

    auditLogMapper = {
      append: jest.fn().mockResolvedValue({ id: 'alog_001' }),
    } as unknown as jest.Mocked<AuditLogMapper>;
  });

  // ===========================================================================
  // 1. Canonical Nickname Helper & StudentProfileService
  // ===========================================================================
  describe('StudentProfileService', () => {
    let teacherAccessPort: jest.Mocked<TeacherStudentAccessPort>;
    let service: StudentProfileService;

    beforeEach(() => {
      teacherAccessPort = {
        hasActiveStudentAccess: jest.fn().mockResolvedValue(true),
      };
      service = new StudentProfileService({
        db: mockDb,
        studentProfileMapper,
        studentProfileStatusLogMapper: statusLogMapper,
        auditLogMapper,
        teacherStudentAccessPort: teacherAccessPort,
      });
    });

    it('generates and parses canonical nicknames unambiguously', () => {
      const generated = generateCanonicalNickname('Alice', 'z', 'ab', 8);
      expect(generated).toBe('AliceZab8');
      expect(parseCanonicalNickname(generated)).toEqual({
        englishName: 'Alice',
        surnameInitial: 'Z',
        nicknameSuffix: 'ab',
        age: 8,
      });
    });

    it('creates an official profile and logs SELF_CREATE + audit', async () => {
      const created = buildProfileRecord({ id: 'sp_new_1', nickname: 'AliceZ8' });
      studentProfileMapper.create.mockResolvedValueOnce(created);

      const dto = await service.createOfficialProfile(
        'acc_parent_1',
        {
          realName: 'Alice Zhang',
          englishName: 'Alice',
          surnameInitial: 'z',
          age: 8,
          preferredScheduleSlots: [{ dayOfWeek: 6, period: 'MORNING_06_11' }],
        },
        'trace-01'
      );

      expect(dto.id).toBe('sp_new_1');
      expect(dto.nickname).toBe('AliceZ8');
      expect(studentProfileMapper.lockAccountScope).toHaveBeenCalledWith('acc_parent_1', mockClient);
      expect(statusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          studentProfileId: 'sp_new_1',
          toStatus: 'ACTIVE',
          triggerSource: 'SELF_CREATE',
        }),
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'STUDENT_PROFILE_CREATED',
          targetId: 'sp_new_1',
        }),
        mockClient
      );
    });

    it('rejects official profile creation when account reaches 10-profile limit', async () => {
      studentProfileMapper.countOfficialActiveByAccount.mockResolvedValueOnce(10);

      await expectApiError(
        service.createOfficialProfile('acc_parent_1', {
          englishName: 'Bob',
          surnameInitial: 'L',
          age: 9,
        }),
        409,
        'PROFILE_LIMIT_EXCEEDED'
      );
      expect(studentProfileMapper.create).not.toHaveBeenCalled();
    });

    it('rejects duplicate canonical nickname (case-insensitive) and provides suggestions', async () => {
      studentProfileMapper.existsByNicknameCaseInsensitive
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false);

      const availability = await service.checkNicknameAvailability('Alice', 'Z', 8);
      expect(availability.available).toBe(false);
      expect(availability.suggestions).toEqual(['AliceZa8', 'AliceZb8', 'AliceZc8']);

      studentProfileMapper.existsByNicknameCaseInsensitive.mockResolvedValueOnce(true);
      await expectApiError(
        service.createOfficialProfile('acc_parent_1', {
          englishName: 'Alice',
          surnameInitial: 'Z',
          age: 8,
        }),
        409,
        'NICKNAME_ALREADY_EXISTS'
      );
    });

    it('updates mutable fields without recomputing canonical nickname and enforces ownership', async () => {
      const existing = buildProfileRecord({ age: 8, nickname: 'AliceZ8' });
      const updated = buildProfileRecord({ age: 9, nickname: 'AliceZ8' });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existing);
      studentProfileMapper.update.mockResolvedValueOnce(updated);

      const dto = await service.updateOfficialProfile(
        'acc_parent_1',
        'sp0000000001',
        { age: 9 },
        'trace-02'
      );

      expect(dto.age).toBe(9);
      expect(dto.nickname).toBe('AliceZ8');
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'STUDENT_PROFILE_UPDATED',
          beforeState: { age: 8 },
          afterState: { age: 9 },
        }),
        mockClient
      );

      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({ accountId: 'acc_other_parent' })
      );
      await expectApiError(
        service.updateOfficialProfile('acc_parent_1', 'sp0000000001', { age: 10 }),
        403,
        'PROFILE_ACCESS_DENIED'
      );
    });

    it('enforces optimistic locking on note/schedule updates and teacher access guard', async () => {
      const existing = buildProfileRecord({ noteVersion: 2 });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existing);
      studentProfileMapper.updateNoteOptimistic.mockResolvedValueOnce(null);

      await expectApiError(
        service.updateStudentNote(
          { accountId: 'acc_parent_1', role: 'parent' },
          'sp0000000001',
          { studentNote: 'Updated note', noteVersion: 1 }
        ),
        409,
        'STALE_DATA_CONFLICT'
      );

      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existing);
      teacherAccessPort.hasActiveStudentAccess.mockResolvedValueOnce(false);
      await expectApiError(
        service.updateStudentNote(
          { accountId: 'acc_teacher_1', role: 'teacher' },
          'sp0000000001',
          { studentNote: 'Teacher note', noteVersion: 2 }
        ),
        403,
        'TEACHER_NOTE_ACCESS_REVOKED'
      );

      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existing);
      studentProfileMapper.updateSchedulePrefsOptimistic.mockResolvedValueOnce(null);
      await expectApiError(
        service.updateSchedulePrefs(
          { accountId: 'acc_parent_1', role: 'parent' },
          'sp0000000001',
          {
            preferredScheduleSlots: [{ dayOfWeek: 7, period: 'EVENING_18_24' }],
            schedulePrefVersion: 1,
          }
        ),
        409,
        'STALE_DATA_CONFLICT'
      );
    });

    it('sanitizes drawer DTOs by role (strips sensitive fields from teacher and parent)', async () => {
      const record = buildProfileRecord({
        realName: 'Secret Real Name',
        trialContact: '13800138000',
      });
      studentProfileMapper.findById.mockResolvedValue(record);
      statusLogMapper.listByStudentProfileId.mockResolvedValue([
        {
          id: 'slog_1',
          studentProfileId: record.id,
          fromStatus: null,
          toStatus: 'ACTIVE',
          archiveReasonType: null,
          triggerSource: 'SELF_CREATE',
          actorAccountId: 'acc_parent_1',
          reason: null,
          metadata: {},
          traceId: null,
          createdAt: new Date('2026-10-01T00:00:00Z'),
        },
      ]);

      const teacherDrawer = await service.getDrawerDto(
        { accountId: 'acc_teacher_1', role: 'teacher' },
        record.id
      );
      expect(teacherDrawer.statusLogs).toEqual([]);
      expect('realName' in teacherDrawer.profile).toBe(false);
      expect('preferredScheduleSlots' in teacherDrawer.profile).toBe(false);
      expect('trialContact' in teacherDrawer.profile).toBe(false);

      const parentDrawer = await service.getDrawerDto(
        { accountId: 'acc_parent_1', role: 'parent' },
        record.id
      );
      expect(parentDrawer.statusLogs).toEqual([]);
      expect('realName' in parentDrawer.profile).toBe(true);
      expect('trialContact' in parentDrawer.profile).toBe(false);

      const adminDrawer = await service.getDrawerDto(
        { accountId: 'acc_admin_1', role: 'admin' },
        record.id
      );
      expect(adminDrawer.statusLogs).toHaveLength(1);
      expect('trialContact' in adminDrawer.profile).toBe(true);
    });
  });

  // ===========================================================================
  // 2. TrialStudentService (Create, Channel A & B Claim, Handover, Admin Segments)
  // ===========================================================================
  describe('TrialStudentService', () => {
    let staffCheckPort: jest.Mocked<StaffAccountCheckPort>;
    let trialService: TrialStudentService;

    beforeEach(() => {
      staffCheckPort = {
        checkEmailForTrialClaim: jest.fn(),
      };
      trialService = new TrialStudentService({
        db: mockDb,
        studentProfileMapper,
        studentProfileStatusLogMapper: statusLogMapper,
        studentClaimGuardMapper: claimGuardMapper,
        auditLogMapper,
        staffAccountCheckPort: staffCheckPort,
      });
    });

    it('creates quick UNBOUND trial profile with TRIAL_CREATE log', async () => {
      const created = buildProfileRecord({
        id: 'sp_trial_1',
        accountId: null,
        status: 'UNBOUND',
        nickname: 'LeoW10',
        trialOwnerMonitorId: 'mon_1',
        trialContact: '13912345678',
      });
      studentProfileMapper.create.mockResolvedValueOnce(created);

      const dto = await trialService.createTrialProfile(
        'mon_1',
        'acc_mon_1',
        {
          mode: 'quick',
          canonicalNickname: 'LeoW10',
          trialContact: '13912345678',
        },
        'trace-t1'
      );

      expect(dto.status).toBe('UNBOUND');
      expect(dto.trialOwnerMonitorId).toBe('mon_1');
      expect(statusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          studentProfileId: 'sp_trial_1',
          toStatus: 'UNBOUND',
          triggerSource: 'TRIAL_CREATE',
        }),
        mockClient
      );
    });

    it('Channel A claimByEmail blocks staff/admin targets and claims valid parent targets', async () => {
      staffCheckPort.checkEmailForTrialClaim.mockResolvedValueOnce({
        accountId: 'acc_staff_1',
        isForbiddenStaff: true,
      });

      await expectApiError(
        trialService.claimByEmail(
          { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
          'sp_trial_1',
          'teacher@example.com'
        ),
        400,
        'CLAIM_TARGET_STAFF_FORBIDDEN'
      );

      staffCheckPort.checkEmailForTrialClaim.mockResolvedValueOnce({
        accountId: 'acc_parent_2',
        isForbiddenStaff: false,
      });
      const unbound = buildProfileRecord({
        id: 'sp_trial_1',
        accountId: null,
        status: 'UNBOUND',
        trialOwnerMonitorId: 'mon_1',
      });
      const claimed = buildProfileRecord({
        id: 'sp_trial_1',
        accountId: 'acc_parent_2',
        status: 'ACTIVE',
        trialOwnerMonitorId: 'mon_1',
      });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(unbound);
      studentProfileMapper.atomicClaimToParent.mockResolvedValueOnce(claimed);

      const result = await trialService.claimByEmail(
        { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
        'sp_trial_1',
        { email: 'Parent@Example.com' }
      );

      expect(result.status).toBe('ACTIVE');
      expect(result.accountId).toBe('acc_parent_2');
      expect(statusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          triggerSource: 'CLAIM_EMAIL',
          toStatus: 'ACTIVE',
        }),
        mockClient
      );
    });

    it('Channel B self-claim enforces 5-fail/30m lock and resets guard on successful claim', async () => {
      const unbound = buildProfileRecord({
        id: 'sp_trial_1',
        accountId: null,
        status: 'UNBOUND',
        nickname: 'LeoW10',
        trialContact: '13912345678',
      });
      studentProfileMapper.findByNickname.mockResolvedValueOnce(unbound);
      claimGuardMapper.recordFailure.mockResolvedValueOnce({
        accountId: 'acc_parent_1',
        failCount: 5,
        lockedUntil: new Date(Date.now() + 30 * 60_000),
        updatedAt: new Date(),
      });

      await expectApiError(
        trialService.previewSelfClaim('acc_parent_1', {
          nickname: 'LeoW10',
          contactLast4: '0000',
        }),
        404,
        'CLAIM_MATCH_NOT_FOUND'
      );
      expect(claimGuardMapper.recordFailure).toHaveBeenCalledWith('acc_parent_1', 5, 30);

      claimGuardMapper.getByAccountId.mockResolvedValueOnce({
        accountId: 'acc_parent_1',
        failCount: 5,
        lockedUntil: new Date(Date.now() + 20 * 60_000),
        updatedAt: new Date(),
      });
      await expectApiError(
        trialService.confirmSelfClaim('acc_parent_1', {
          nickname: 'LeoW10',
          contactLast4: '5678',
        }),
        429,
        'CLAIM_RATE_LIMITED'
      );

      claimGuardMapper.getByAccountId.mockResolvedValueOnce(null);
      studentProfileMapper.findByNickname.mockResolvedValueOnce(unbound);
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(unbound);
      studentProfileMapper.atomicClaimToParent.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_trial_1',
          accountId: 'acc_parent_1',
          status: 'ACTIVE',
          nickname: 'LeoW10',
        })
      );

      const claimed = await trialService.confirmSelfClaim('acc_parent_1', {
        nickname: 'LeoW10',
        contactLast4: '5678',
      });
      expect(claimed.status).toBe('ACTIVE');
      expect(claimGuardMapper.resetOnSuccess).toHaveBeenCalledWith('acc_parent_1', mockClient);
      expect(statusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          triggerSource: 'CLAIM_SELF',
          toStatus: 'ACTIVE',
        }),
        mockClient
      );
    });

    it('reassignTrialOwner logs MONITOR_HANDOVER_REBIND and partitions admin trial segments', async () => {
      const reassigned = [
        buildProfileRecord({
          id: 'sp_trial_1',
          accountId: null,
          status: 'UNBOUND',
          trialOwnerMonitorId: 'mon_2',
        }),
      ];
      studentProfileMapper.reassignTrialOwner.mockResolvedValueOnce(reassigned);

      const result = await trialService.reassignTrialOwner(
        'mon_1',
        'mon_2',
        'acc_admin_1',
        mockClient,
        'trace-handover'
      );
      expect(result).toHaveLength(1);
      expect(statusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          triggerSource: 'MONITOR_HANDOVER_REBIND',
          metadata: { fromMonitorId: 'mon_1', toMonitorId: 'mon_2' },
        }),
        mockClient
      );

      studentProfileMapper.listAllTrial.mockResolvedValueOnce([
        buildProfileRecord({ id: 's1', status: 'UNBOUND', lastTrialTsSettledAt: null }),
        buildProfileRecord({
          id: 's2',
          status: 'UNBOUND',
          lastTrialTsSettledAt: new Date('2026-11-01T00:00:00Z'),
        }),
        buildProfileRecord({ id: 's3', status: 'ACTIVE', trialOwnerMonitorId: 'mon_1' }),
        buildProfileRecord({ id: 's4', status: 'ARCHIVED', archiveReasonType: 'TRIAL_EXPIRED' }),
      ]);

      const segments = await trialService.listAdminTrialSegments();
      expect(segments.pendingClaim.map((s) => s.id)).toEqual(['s1']);
      expect(segments.inTrial.map((s) => s.id)).toEqual(['s2']);
      expect(segments.converted.map((s) => s.id)).toEqual(['s3']);
      expect(segments.archived.map((s) => s.id)).toEqual(['s4']);
    });
  });

  // ===========================================================================
  // 3. StudentLifecycleService (Fail-Closed Stub, Archive, Reactivate, Delete, Cron)
  // ===========================================================================
  describe('StudentLifecycleService', () => {
    let systemConfigService: jest.Mocked<SystemConfigService>;
    let assetCheckPort: jest.Mocked<StudentAssetCheckPort>;
    let propagationPort: jest.Mocked<StudentArchivePropagationPort>;
    let warnMock: jest.Mock;
    let lifecycleService: StudentLifecycleService;

    beforeEach(() => {
      systemConfigService = {
        getConfigValue: jest.fn().mockResolvedValue(30),
      } as unknown as jest.Mocked<SystemConfigService>;

      assetCheckPort = {
        isReady: jest.fn().mockReturnValue(true),
        getBlockingAssetCounts: jest.fn().mockResolvedValue({
          activeOrders: 0,
          scheduledLessons: 0,
          pendingRefunds: 0,
          activeGroupMemberships: 0,
          unsettledSettlements: 0,
        }),
        hasAnyHistory: jest.fn().mockResolvedValue(false),
      };

      propagationPort = {
        onStudentArchivedOrDeleted: jest.fn().mockResolvedValue(undefined),
      };

      warnMock = jest.fn();

      lifecycleService = new StudentLifecycleService({
        db: mockDb,
        studentProfileMapper,
        studentProfileStatusLogMapper: statusLogMapper,
        auditLogMapper,
        systemConfigService,
        studentAssetCheckPort: assetCheckPort,
        studentArchivePropagationPort: propagationPort,
        logger: { warn: warnMock },
      });
    });

    it('FailClosedStudentAssetCheckStub blocks archive, softDelete, and cron with 503 GUARD_NOT_READY', async () => {
      const stubService = new StudentLifecycleService({
        db: mockDb,
        studentProfileMapper,
        studentProfileStatusLogMapper: statusLogMapper,
        auditLogMapper,
        systemConfigService,
        studentAssetCheckPort: new FailClosedStudentAssetCheckStub(),
        studentArchivePropagationPort: new NoopStudentArchivePropagationStub(),
        logger: { warn: warnMock },
      });

      await expectApiError(
        stubService.archiveProfile({ accountId: 'acc_parent_1', role: 'parent' }, 'sp_1'),
        503,
        'GUARD_NOT_READY'
      );

      await expectApiError(
        stubService.softDeleteEmptyProfile('acc_parent_1', 'sp_1'),
        503,
        'GUARD_NOT_READY'
      );

      const batchResult = await stubService.runDailyTrialExpiryBatch();
      expect(batchResult).toEqual({
        skipped: true,
        reason: 'GUARD_NOT_READY',
        archivedCount: 0,
        skippedActiveAssetsCount: 0,
      });
      expect(warnMock).toHaveBeenCalledTimes(1);
    });

    it('blocks archiving when any of the 5 blocking asset counts > 0 and archives when all are 0', async () => {
      const activeProfile = buildProfileRecord({ id: 'sp_1', status: 'ACTIVE' });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(activeProfile);
      assetCheckPort.getBlockingAssetCounts.mockResolvedValueOnce({
        activeOrders: 1,
        scheduledLessons: 0,
        pendingRefunds: 0,
        activeGroupMemberships: 0,
        unsettledSettlements: 0,
      });

      const err = await expectApiError(
        lifecycleService.archiveProfile({ accountId: 'acc_parent_1', role: 'parent' }, 'sp_1'),
        409,
        'ARCHIVE_BLOCKED_ACTIVE_ASSETS'
      );
      expect(err.details).toEqual(expect.objectContaining({ activeOrders: 1 }));

      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(activeProfile);
      studentProfileMapper.archiveProfile.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_1',
          status: 'ARCHIVED',
          archiveReasonType: 'OFFICIAL_PAUSED',
        })
      );

      const archived = await lifecycleService.archiveProfile(
        { accountId: 'acc_parent_1', role: 'parent' },
        'sp_1'
      );
      expect(archived.status).toBe('ARCHIVED');
      expect(archived.archiveReasonType).toBe('OFFICIAL_PAUSED');
      expect(propagationPort.onStudentArchivedOrDeleted).toHaveBeenCalledWith(
        'sp_1',
        'acc_parent_1',
        mockClient
      );
    });

    it('validates archive type and 10-profile limit on reactivateProfile', async () => {
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_trial_arch',
          accountId: null,
          status: 'ARCHIVED',
          archiveReasonType: 'TRIAL_EXPIRED',
        })
      );

      await expectApiError(
        lifecycleService.reactivateProfile(
          { accountId: 'acc_parent_1', role: 'parent' },
          'sp_trial_arch'
        ),
        400,
        'ARCHIVE_TYPE_REACTIVATION_MISMATCH'
      );

      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_off_arch',
          accountId: 'acc_parent_1',
          status: 'ARCHIVED',
          archiveReasonType: 'OFFICIAL_PAUSED',
        })
      );
      studentProfileMapper.countOfficialActiveByAccount.mockResolvedValueOnce(10);

      await expectApiError(
        lifecycleService.reactivateProfile(
          { accountId: 'acc_parent_1', role: 'parent' },
          'sp_off_arch'
        ),
        409,
        'PROFILE_LIMIT_EXCEEDED'
      );

      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_off_arch',
          accountId: 'acc_parent_1',
          status: 'ARCHIVED',
          archiveReasonType: 'OFFICIAL_PAUSED',
        })
      );
      studentProfileMapper.countOfficialActiveByAccount.mockResolvedValueOnce(2);
      studentProfileMapper.reactivateProfile.mockResolvedValueOnce(
        buildProfileRecord({ id: 'sp_off_arch', status: 'ACTIVE', reactivateCount: 1 })
      );

      const reactivated = await lifecycleService.reactivateProfile(
        { accountId: 'acc_parent_1', role: 'parent' },
        'sp_off_arch'
      );
      expect(reactivated.status).toBe('ACTIVE');
      expect(statusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          triggerSource: 'REACTIVATE',
          fromStatus: 'ARCHIVED',
          toStatus: 'ACTIVE',
        }),
        mockClient
      );
    });

    it('blocks softDeleteEmptyProfile if hasAnyHistory is true and deletes when empty', async () => {
      const profile = buildProfileRecord({ id: 'sp_empty', accountId: 'acc_parent_1' });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(profile);
      assetCheckPort.hasAnyHistory.mockResolvedValueOnce(true);

      await expectApiError(
        lifecycleService.softDeleteEmptyProfile('acc_parent_1', 'sp_empty'),
        409,
        'DELETE_BLOCKED_HAS_HISTORY'
      );

      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(profile);
      assetCheckPort.hasAnyHistory.mockResolvedValueOnce(false);
      const res = await lifecycleService.softDeleteEmptyProfile('acc_parent_1', 'sp_empty');
      expect(res).toEqual({ deleted: true });
      expect(propagationPort.onStudentArchivedOrDeleted).toHaveBeenCalledWith(
        'sp_empty',
        'acc_parent_1',
        mockClient
      );
    });

    it('runs daily trial expiry batch using Asia/Shanghai day diff and trial_profile_archive_days', async () => {
      const expiredCandidate = buildProfileRecord({
        id: 'sp_exp_1',
        accountId: null,
        status: 'UNBOUND',
        createdAt: new Date('2026-10-01T15:00:00Z'),
      });
      const freshCandidate = buildProfileRecord({
        id: 'sp_fresh_1',
        accountId: null,
        status: 'UNBOUND',
        createdAt: new Date('2026-11-15T00:00:00Z'),
      });
      studentProfileMapper.findUnboundTrialCandidatesForExpiry.mockResolvedValueOnce([
        expiredCandidate,
        freshCandidate,
      ]);
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(expiredCandidate);
      studentProfileMapper.archiveProfile.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_exp_1',
          accountId: null,
          status: 'ARCHIVED',
          archiveReasonType: 'TRIAL_EXPIRED',
        })
      );

      const batchResult = await lifecycleService.runDailyTrialExpiryBatch(
        new Date('2026-11-20T02:30:00+08:00')
      );

      expect(batchResult).toEqual({
        skipped: false,
        archivedCount: 1,
        skippedActiveAssetsCount: 0,
      });
      expect(statusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          studentProfileId: 'sp_exp_1',
          triggerSource: 'ARCHIVE_30D_CRON',
          archiveReasonType: 'TRIAL_EXPIRED',
        }),
        mockClient
      );
    });
  });
});
