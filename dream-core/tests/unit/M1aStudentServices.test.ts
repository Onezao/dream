/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, DatabaseService } from '@topeetop/shared-core';
import {
  AdminStudentDto,
  AuditLogMapper,
  ClassStudentMapper,
  CourseOrderMapper,
  EntityDisplayCacheService,
  FailClosedStudentAssetCheckStub,
  MonitorProfileMapper,
  MonitorProfileRecord,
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
  TimeslotMapper,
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
    contactInfo: '13800138000',
    classinQrKey: null,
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

function buildMonitorRecord(
  overrides: Partial<MonitorProfileRecord> = {}
): MonitorProfileRecord {
  return {
    id: 'mon_1',
    accountId: 'acc_mon_1',
    status: 'ACTIVE',
    displayName: 'Monitor One',
    phone: null,
    wechatQrKey: null,
    appointedBy: null,
    appointedAt: new Date('2026-10-01T00:00:00Z'),
    handoverFrozenAt: null,
    handoverExpiresAt: null,
    resignedAt: null,
    resignedBy: null,
    isPlatformDirect: false,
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
  let monitorProfileMapper: jest.Mocked<MonitorProfileMapper>;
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
      listDynamicForMonitor: jest.fn().mockResolvedValue([]),
      listAllTrial: jest.fn().mockResolvedValue([]),
      listAllNonDeleted: jest.fn().mockResolvedValue([]),
      listMonitorAssociationsByStudentIds: jest.fn().mockResolvedValue([]),
      listByTeacher: jest.fn().mockResolvedValue([]),
      listAdminTrialSegments: jest.fn().mockResolvedValue([]),
      touchLastTrialTsSettledAt: jest.fn().mockResolvedValue(0),
      update: jest.fn(),
      updateById: jest.fn(),
      updateCanonicalNicknameById: jest.fn(),
      updateNoteOptimistic: jest.fn(),
      updateSchedulePrefsOptimistic: jest.fn(),
      atomicClaimToParent: jest.fn(),
      archiveProfile: jest.fn(),
      reactivateProfile: jest.fn(),
      reassignTrialOwner: jest.fn().mockResolvedValue([]),
      findUnboundTrialCandidatesForExpiry: jest.fn().mockResolvedValue([]),
      hasMonitorDynamicAccess: jest.fn().mockResolvedValue(true),
      softDelete: jest.fn().mockResolvedValue(true),
    } as unknown as jest.Mocked<StudentProfileMapper>;

    monitorProfileMapper = {
      findById: jest.fn().mockResolvedValue(buildMonitorRecord()),
    } as unknown as jest.Mocked<MonitorProfileMapper>;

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
    let systemConfigService: jest.Mocked<SystemConfigService>;
    let timeslotMapper: jest.Mocked<TimeslotMapper>;
    let entityDisplayCacheService: jest.Mocked<EntityDisplayCacheService>;
    let nowMs: number;
    let now: () => number;
    let service: StudentProfileService;

    beforeEach(() => {
      teacherAccessPort = {
        hasActiveStudentAccess: jest.fn().mockResolvedValue(true),
      };
      systemConfigService = {
        getConfigValue: jest.fn().mockResolvedValue('2026-11-02'),
      } as unknown as jest.Mocked<SystemConfigService>;
      timeslotMapper = {
        countTeacherStudentCycleLessons: jest.fn().mockResolvedValue(new Map()),
      } as unknown as jest.Mocked<TimeslotMapper>;
      entityDisplayCacheService = {
        invalidate: jest.fn(),
      } as unknown as jest.Mocked<EntityDisplayCacheService>;
      nowMs = Date.parse('2026-11-20T00:00:00.000Z');
      now = () => nowMs;
      service = new StudentProfileService({
        db: mockDb,
        studentProfileMapper,
        studentProfileStatusLogMapper: statusLogMapper,
        auditLogMapper,
        monitorProfileMapper,
        timeslotMapper,
        systemConfigService,
        teacherStudentAccessPort: teacherAccessPort,
        entityDisplayCacheService,
        now,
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
      const created = buildProfileRecord({
        id: 'sp_new_1',
        nickname: 'AliceZ8',
        contactInfo: '13800138000',
        classinQrKey: 'private/dream/students/qr/202612/06/qr1.webp',
      });
      studentProfileMapper.create.mockResolvedValueOnce(created);

      const dto = await service.createOfficialProfile(
        'acc_parent_1',
        {
          realName: 'Alice Zhang',
          englishName: 'Alice',
          surnameInitial: 'z',
          age: 8,
          contactInfo: '13800138000',
          classinQrKey: 'private/dream/students/qr/202612/06/qr1.webp',
          preferredScheduleSlots: [{ dayOfWeek: 6, period: 'MORNING_06_11' }],
        },
        'trace-01'
      );

      expect(dto.id).toBe('sp_new_1');
      expect(dto.nickname).toBe('AliceZ8');
      expect(dto.contactInfo).toBe('13800138000');
      expect(dto.classinQrKey).toBe('private/dream/students/qr/202612/06/qr1.webp');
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
          contactInfo: '13800138000',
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
          contactInfo: '13800138000',
        }),
        409,
        'NICKNAME_ALREADY_EXISTS'
      );
    });

    it('validates contactInfo (3-64 chars), allows duplicate contactInfo across siblings, and allows optional/nullable classinQrKey', async () => {
      await expectApiError(
        service.createOfficialProfile('acc_parent_1', {
          englishName: 'Bob',
          surnameInitial: 'Z',
          age: 6,
          contactInfo: 'ab',
        }),
        400,
        'VALIDATION_FAILED'
      );

      await expectApiError(
        service.createOfficialProfile('acc_parent_1', {
          englishName: 'Bob',
          surnameInitial: 'Z',
          age: 6,
          contactInfo: 'x'.repeat(65),
        }),
        400,
        'VALIDATION_FAILED'
      );

      await expectApiError(
        service.createOfficialProfile('acc_parent_1', {
          englishName: 'Bob',
          surnameInitial: 'Z',
          age: 6,
        }),
        400,
        'VALIDATION_FAILED'
      );

      const sibling1 = buildProfileRecord({
        id: 'sp_sib_1',
        nickname: 'AliceZ8',
        contactInfo: 'wx_shared_family',
        classinQrKey: null,
      });
      const sibling2 = buildProfileRecord({
        id: 'sp_sib_2',
        nickname: 'BobZ6',
        contactInfo: 'wx_shared_family',
        classinQrKey: 'private/dream/students/qr/202612/06/bob.webp',
      });
      studentProfileMapper.create
        .mockResolvedValueOnce(sibling1)
        .mockResolvedValueOnce(sibling2);

      const dto1 = await service.createOfficialProfile('acc_parent_1', {
        englishName: 'Alice',
        surnameInitial: 'Z',
        age: 8,
        contactInfo: '  wx_shared_family  ',
      });
      const dto2 = await service.createOfficialProfile('acc_parent_1', {
        englishName: 'Bob',
        surnameInitial: 'Z',
        age: 6,
        contactInfo: 'wx_shared_family',
        classinQrKey: 'private/dream/students/qr/202612/06/bob.webp',
      });

      expect(dto1.contactInfo).toBe('wx_shared_family');
      expect(dto1.classinQrKey).toBeNull();
      expect(dto2.contactInfo).toBe('wx_shared_family');
      expect(dto2.classinQrKey).toBe('private/dream/students/qr/202612/06/bob.webp');

      // Parent can update contactInfo and clear classinQrKey to null
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(sibling2);
      studentProfileMapper.update.mockResolvedValueOnce(
        buildProfileRecord({
          ...sibling2,
          contactInfo: '13811112222',
          classinQrKey: null,
        })
      );
      const updatedDto2 = await service.updateOfficialProfile('acc_parent_1', 'sp_sib_2', {
        contactInfo: '13811112222',
        classinQrKey: null,
      });
      expect(updatedDto2.contactInfo).toBe('13811112222');
      expect(updatedDto2.classinQrKey).toBeNull();
      expect(auditLogMapper.append).toHaveBeenLastCalledWith(
        expect.objectContaining({
          action: 'STUDENT_PROFILE_UPDATED',
          beforeState: {
            contactInfo: 'wx_shared_family',
            classinQrKey: 'private/dream/students/qr/202612/06/bob.webp',
          },
          afterState: {
            contactInfo: '13811112222',
            classinQrKey: null,
          },
        }),
        mockClient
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

    it('updates schedule preferences with optimistic locking and maps period slots to DB ranges', async () => {
      const existing = buildProfileRecord({ schedulePrefVersion: 1 });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existing);
      studentProfileMapper.updateSchedulePrefsOptimistic.mockResolvedValueOnce(
        buildProfileRecord({
          schedulePrefVersion: 2,
          preferredScheduleSlots: [
            { weekday: 7, startTime: '18:00', endTime: '24:00' },
          ],
        })
      );

      const dto = await service.updateSchedulePrefs(
        { accountId: 'acc_parent_1', role: 'parent' },
        'sp0000000001',
        {
          preferredScheduleSlots: [{ dayOfWeek: 7, period: 'EVENING_18_24' }],
          schedulePrefVersion: 1,
        },
        'trace-sched-1'
      );

      expect(dto).toMatchObject({
        schedulePrefVersion: 2,
        preferredScheduleSlots: [{ weekday: 7, startTime: '18:00', endTime: '24:00' }],
      });
      expect(studentProfileMapper.updateSchedulePrefsOptimistic).toHaveBeenCalledWith(
        'sp0000000001',
        [{ weekday: 7, startTime: '18:00', endTime: '24:00' }],
        1,
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'STUDENT_SCHEDULE_PREFS_UPDATED',
          targetId: 'sp0000000001',
        }),
        mockClient
      );

      // Teachers are rejected before any DB lookup.
      studentProfileMapper.findByIdForUpdate.mockClear();
      await expectApiError(
        service.updateSchedulePrefs(
          { accountId: 'acc_teacher_1', role: 'teacher' },
          'sp0000000001',
          {
            preferredScheduleSlots: [{ dayOfWeek: 7, period: 'EVENING_18_24' }],
            schedulePrefVersion: 1,
          }
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );
      expect(studentProfileMapper.findByIdForUpdate).not.toHaveBeenCalled();
    });

    it('sanitizes drawer DTOs by role (strips sensitive fields from teacher and enforces monitor access guard)', async () => {
      const record = buildProfileRecord({
        realName: 'Secret Real Name',
        trialContact: '13800138000',
        contactInfo: '13800138000',
        classinQrKey: 'private/dream/students/qr/202612/06/qr.webp',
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
      expect('contactInfo' in teacherDrawer.profile).toBe(false);
      expect('classinQrKey' in teacherDrawer.profile).toBe(false);

      const parentDrawer = await service.getDrawerDto(
        { accountId: 'acc_parent_1', role: 'parent' },
        record.id
      );
      expect(parentDrawer.statusLogs).toEqual([]);
      expect('realName' in parentDrawer.profile).toBe(true);
      expect('trialContact' in parentDrawer.profile).toBe(false);
      expect('contactInfo' in parentDrawer.profile).toBe(true);
      expect('classinQrKey' in parentDrawer.profile).toBe(true);

      const adminDrawer = await service.getDrawerDto(
        { accountId: 'acc_admin_1', role: 'admin' },
        record.id
      );
      expect(adminDrawer.statusLogs).toHaveLength(1);
      expect('trialContact' in adminDrawer.profile).toBe(true);
      expect('contactInfo' in adminDrawer.profile).toBe(true);
      expect('classinQrKey' in adminDrawer.profile).toBe(true);

      const monitorDrawer = await service.getDrawerDto(
        { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
        record.id
      );
      expect('contactInfo' in monitorDrawer.profile).toBe(true);
      expect('classinQrKey' in monitorDrawer.profile).toBe(true);

      studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValueOnce(false);
      await expectApiError(
        service.getDrawerDto(
          { accountId: 'acc_mon_other', role: 'monitor', monitorProfileId: 'mon_other' },
          record.id
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );

      // Missing monitorProfileId on actor rejects without DB lookups
      studentProfileMapper.hasMonitorDynamicAccess.mockClear();
      monitorProfileMapper.findById.mockClear();
      await expectApiError(
        service.getDrawerDto({ accountId: 'acc_mon_missing_id', role: 'monitor' }, record.id),
        403,
        'PROFILE_ACCESS_DENIED'
      );
      expect(monitorProfileMapper.findById).not.toHaveBeenCalled();
      expect(studentProfileMapper.hasMonitorDynamicAccess).not.toHaveBeenCalled();

      // Missing monitor profile (findById -> null) rejects without calling hasMonitorDynamicAccess
      monitorProfileMapper.findById.mockResolvedValueOnce(null);
      await expectApiError(
        service.getDrawerDto(
          { accountId: 'acc_mon_missing', role: 'monitor', monitorProfileId: 'mon_missing' },
          record.id
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );
      expect(studentProfileMapper.hasMonitorDynamicAccess).not.toHaveBeenCalled();

      // RESIGNED monitor rejects without calling hasMonitorDynamicAccess
      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'mon_resigned', status: 'RESIGNED' })
      );
      await expectApiError(
        service.getDrawerDto(
          { accountId: 'acc_mon_resigned', role: 'monitor', monitorProfileId: 'mon_resigned' },
          record.id
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );
      expect(studentProfileMapper.hasMonitorDynamicAccess).not.toHaveBeenCalled();

      // Owning monitor can read ARCHIVED (TRIAL_EXPIRED) trial profile
      const archivedTrial = buildProfileRecord({
        id: 'sp_trial_arch_1',
        accountId: null,
        status: 'ARCHIVED',
        archiveReasonType: 'TRIAL_EXPIRED',
        trialOwnerMonitorId: 'mon_1',
        trialContact: 'wx_trial_expired',
      });
      studentProfileMapper.findById.mockResolvedValueOnce(archivedTrial);
      studentProfileMapper.hasMonitorDynamicAccess.mockClear();
      const archivedTrialDrawer = await service.getDrawerDto(
        { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
        archivedTrial.id
      );
      expect(archivedTrialDrawer.profile.id).toBe(archivedTrial.id);
      expect(archivedTrialDrawer.statusLogs).toHaveLength(1);
      expect(studentProfileMapper.hasMonitorDynamicAccess).not.toHaveBeenCalled();

      // Other monitor cannot read another monitor's ARCHIVED (TRIAL_EXPIRED) trial profile
      studentProfileMapper.findById.mockResolvedValueOnce(archivedTrial);
      await expectApiError(
        service.getDrawerDto(
          { accountId: 'acc_mon_other', role: 'monitor', monitorProfileId: 'mon_other' },
          archivedTrial.id
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );
      expect(studentProfileMapper.hasMonitorDynamicAccess).not.toHaveBeenCalled();

      // Dynamic-association non-owner monitor CAN read UNBOUND trial profile detail
      const unboundTrial = buildProfileRecord({
        id: 'sp_trial_dyn_read',
        accountId: null,
        status: 'UNBOUND',
        trialOwnerMonitorId: 'mon_owner',
      });
      studentProfileMapper.findById.mockResolvedValueOnce(unboundTrial);
      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'mon_dyn', accountId: 'acc_mon_dyn', status: 'ACTIVE' })
      );
      studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValueOnce(true);
      const dynTrialDrawer = await service.getDrawerDto(
        { accountId: 'acc_mon_dyn', role: 'monitor', monitorProfileId: 'mon_dyn' },
        unboundTrial.id
      );
      expect(dynTrialDrawer.profile.id).toBe(unboundTrial.id);
      expect(studentProfileMapper.hasMonitorDynamicAccess).toHaveBeenCalledWith(
        'mon_dyn',
        'acc_mon_dyn',
        unboundTrial.id,
        undefined
      );

      // Unrelated non-owner monitor still gets 403 PROFILE_ACCESS_DENIED on UNBOUND trial profile
      studentProfileMapper.findById.mockResolvedValueOnce(unboundTrial);
      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'mon_unrelated', accountId: 'acc_mon_unrelated', status: 'ACTIVE' })
      );
      studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValueOnce(false);
      await expectApiError(
        service.getDrawerDto(
          { accountId: 'acc_mon_unrelated', role: 'monitor', monitorProfileId: 'mon_unrelated' },
          unboundTrial.id
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );
    });

    it('fails closed with 403 FORBIDDEN when a teacher actor reads a profile without the access port', async () => {
      const serviceWithoutPort = new StudentProfileService({
        db: mockDb,
        studentProfileMapper,
        studentProfileStatusLogMapper: statusLogMapper,
        auditLogMapper,
        monitorProfileMapper,
        timeslotMapper,
        systemConfigService,
        now,
      });
      const record = buildProfileRecord();
      studentProfileMapper.findById.mockResolvedValueOnce(record);

      const apiError = await expectApiError(
        serviceWithoutPort.getDrawerDto(
          { accountId: 'acc_teacher_1', role: 'teacher' },
          record.id
        ),
        403,
        'FORBIDDEN'
      );
      expect(apiError.message).toBe('Teacher student access guard is not configured');
      expect(teacherAccessPort.hasActiveStudentAccess).not.toHaveBeenCalled();
      expect(statusLogMapper.listByStudentProfileId).not.toHaveBeenCalled();
    });

    it('updateProfileByStaff enforces role, ARCHIVED rejection, monitor vs admin field/IDOR permissions, and audit diffs', async () => {
      await expectApiError(
        service.updateProfileByStaff(
          { accountId: 'acc_parent_1', role: 'parent' },
          'sp0000000001',
          { contactInfo: '13800138999' }
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );

      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({ status: 'ARCHIVED', archiveReasonType: 'OFFICIAL_PAUSED' })
      );
      await expectApiError(
        service.updateProfileByStaff(
          { accountId: 'acc_admin_1', role: 'admin' },
          'sp0000000001',
          { contactInfo: '13800138999' }
        ),
        409,
        'PROFILE_ARCHIVED'
      );

      // Unassociated monitor on ACTIVE profile is rejected with 403
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({ status: 'ACTIVE' })
      );
      studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValueOnce(false);
      await expectApiError(
        service.updateProfileByStaff(
          { accountId: 'acc_mon_other', role: 'monitor', monitorProfileId: 'mon_other' },
          'sp0000000001',
          { contactInfo: '13800138999' }
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );

      // Non-owner monitor with dynamic access CAN edit an UNBOUND trial profile
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_unbound_dyn',
          status: 'UNBOUND',
          accountId: null,
          trialOwnerMonitorId: 'mon_owner',
        })
      );
      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'mon_dyn', accountId: 'acc_mon_dyn', status: 'ACTIVE' })
      );
      studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValueOnce(true);
      studentProfileMapper.updateById.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_unbound_dyn',
          status: 'UNBOUND',
          accountId: null,
          trialOwnerMonitorId: 'mon_owner',
          contactInfo: '13900139000',
        })
      );
      const dynUpdated = await service.updateProfileByStaff(
        { accountId: 'acc_mon_dyn', role: 'monitor', monitorProfileId: 'mon_dyn' },
        'sp_unbound_dyn',
        { contactInfo: '13900139000' }
      );
      expect(dynUpdated.contactInfo).toBe('13900139000');
      expect(studentProfileMapper.hasMonitorDynamicAccess).toHaveBeenCalledWith(
        'mon_dyn',
        'acc_mon_dyn',
        'sp_unbound_dyn',
        mockClient
      );

      // Non-owner monitor WITHOUT dynamic access gets 403 on UNBOUND trial profile
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_unbound_denied',
          status: 'UNBOUND',
          accountId: null,
          trialOwnerMonitorId: 'mon_owner',
        })
      );
      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'mon_other', accountId: 'acc_mon_other', status: 'ACTIVE' })
      );
      studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValueOnce(false);
      await expectApiError(
        service.updateProfileByStaff(
          { accountId: 'acc_mon_other', role: 'monitor', monitorProfileId: 'mon_other' },
          'sp_unbound_denied',
          { contactInfo: '13900139001' }
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );

      // Missing monitor profile or RESIGNED monitor is rejected with 403 without calling hasMonitorDynamicAccess
      studentProfileMapper.hasMonitorDynamicAccess.mockClear();
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({ status: 'ACTIVE' })
      );
      monitorProfileMapper.findById.mockResolvedValueOnce(null);
      await expectApiError(
        service.updateProfileByStaff(
          { accountId: 'acc_mon_missing', role: 'monitor', monitorProfileId: 'mon_missing' },
          'sp0000000001',
          { contactInfo: '13800138999' }
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );
      expect(studentProfileMapper.hasMonitorDynamicAccess).not.toHaveBeenCalled();

      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({ status: 'ACTIVE' })
      );
      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'mon_resigned', status: 'RESIGNED' })
      );
      await expectApiError(
        service.updateProfileByStaff(
          { accountId: 'acc_mon_resigned', role: 'monitor', monitorProfileId: 'mon_resigned' },
          'sp0000000001',
          { contactInfo: '13800138999' }
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );
      expect(studentProfileMapper.hasMonitorDynamicAccess).not.toHaveBeenCalled();

      // Associated monitor on ACTIVE profile cannot edit realName/age/gender
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({ status: 'ACTIVE' })
      );
      await expectApiError(
        service.updateProfileByStaff(
          { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
          'sp0000000001',
          { realName: 'Changed Name' }
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );

      // Associated monitor on ACTIVE profile can edit contactInfo, classinQrKey, preferredScheduleSlots
      const activeBefore = buildProfileRecord({
        status: 'ACTIVE',
        contactInfo: '13800138000',
        classinQrKey: null,
      });
      const activeAfter = buildProfileRecord({
        status: 'ACTIVE',
        contactInfo: 'wx_new_contact',
        classinQrKey: 'private/dream/students/qr/202612/06/qr_mon.webp',
      });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(activeBefore);
      studentProfileMapper.updateById.mockResolvedValueOnce(activeAfter);

      const monitorUpdated = await service.updateProfileByStaff(
        { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
        'sp0000000001',
        {
          contactInfo: 'wx_new_contact',
          classinQrKey: 'private/dream/students/qr/202612/06/qr_mon.webp',
        },
        'trace-staff-1'
      );
      expect(monitorUpdated.contactInfo).toBe('wx_new_contact');
      expect(monitorUpdated.classinQrKey).toBe('private/dream/students/qr/202612/06/qr_mon.webp');
      expect(auditLogMapper.append).toHaveBeenLastCalledWith(
        expect.objectContaining({
          action: 'STUDENT_PROFILE_UPDATED',
          beforeState: { contactInfo: '13800138000', classinQrKey: null },
          afterState: {
            contactInfo: 'wx_new_contact',
            classinQrKey: 'private/dream/students/qr/202612/06/qr_mon.webp',
          },
        }),
        mockClient
      );

      // Admin can edit all mutable fields including realName/age/gender on ACTIVE profile
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(activeBefore);
      studentProfileMapper.updateById.mockResolvedValueOnce(
        buildProfileRecord({
          ...activeBefore,
          realName: 'Alice New',
          age: 9,
          gender: 'undisclosed',
          contactInfo: '13900001111',
        })
      );
      const adminUpdated = await service.updateProfileByStaff(
        { accountId: 'acc_admin_1', role: 'admin' },
        'sp0000000001',
        {
          realName: 'Alice New',
          age: 9,
          gender: 'undisclosed',
          contactInfo: '13900001111',
        }
      );
      expect(adminUpdated.realName).toBe('Alice New');
      expect(adminUpdated.age).toBe(9);
      expect(adminUpdated.contactInfo).toBe('13900001111');

      // Monitor cannot edit avatarKey on ACTIVE profile
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(activeBefore);
      await expectApiError(
        service.updateProfileByStaff(
          { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
          'sp0000000001',
          { avatarKey: 'dream/students/avatars/new.webp' }
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );

      // Owning monitor can edit avatarKey on own UNBOUND trial profile
      const unboundBefore = buildProfileRecord({
        id: 'sp_trial_avatar',
        accountId: null,
        status: 'UNBOUND',
        trialOwnerMonitorId: 'mon_1',
        avatarKey: null,
      });
      const unboundAfter = buildProfileRecord({
        ...unboundBefore,
        avatarKey: 'dream/students/avatars/trial.webp',
      });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(unboundBefore);
      studentProfileMapper.updateById.mockResolvedValueOnce(unboundAfter);
      const monitorTrialUpdated = await service.updateProfileByStaff(
        { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
        unboundBefore.id,
        { avatarKey: 'dream/students/avatars/trial.webp' },
        'trace-trial-avatar'
      );
      expect(monitorTrialUpdated.avatarKey).toBe('dream/students/avatars/trial.webp');
      expect(studentProfileMapper.updateById).toHaveBeenLastCalledWith(
        unboundBefore.id,
        expect.objectContaining({ avatarKey: 'dream/students/avatars/trial.webp' }),
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenLastCalledWith(
        expect.objectContaining({
          action: 'STUDENT_PROFILE_UPDATED',
          beforeState: { avatarKey: null },
          afterState: { avatarKey: 'dream/students/avatars/trial.webp' },
        }),
        mockClient
      );

      // Admin can edit avatarKey on ACTIVE profile and audit diff is recorded
      const activeAvatarAfter = buildProfileRecord({
        ...activeBefore,
        avatarKey: 'dream/students/avatars/admin.webp',
      });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(activeBefore);
      studentProfileMapper.updateById.mockResolvedValueOnce(activeAvatarAfter);
      const adminAvatarUpdated = await service.updateProfileByStaff(
        { accountId: 'acc_admin_1', role: 'admin' },
        activeBefore.id,
        { avatarKey: 'dream/students/avatars/admin.webp' },
        'trace-admin-avatar'
      );
      expect(adminAvatarUpdated.avatarKey).toBe('dream/students/avatars/admin.webp');
      expect(auditLogMapper.append).toHaveBeenLastCalledWith(
        expect.objectContaining({
          action: 'STUDENT_PROFILE_UPDATED',
          beforeState: { avatarKey: null },
          afterState: { avatarKey: 'dream/students/avatars/admin.webp' },
        }),
        mockClient
      );
    });

    it('listByRole routes monitor (dynamic vs trialOnly, resigned guard) and admin (all non-deleted vs trialOnly)', async () => {
      const dynamicRecord = buildProfileRecord({ id: 'sp_dyn_1', status: 'ACTIVE' });
      const trialRecord = buildProfileRecord({
        id: 'sp_trial_1',
        accountId: null,
        status: 'UNBOUND',
        trialOwnerMonitorId: 'mon_1',
        trialContact: 'wx_trial',
      });
      const allRecord = buildProfileRecord({ id: 'sp_all_1', status: 'ARCHIVED' });

      // Monitor without monitorProfileId returns []
      const noMonitorId = await service.listByRole({ accountId: 'acc_mon_1', role: 'monitor' });
      expect(noMonitorId).toEqual([]);
      expect(studentProfileMapper.listDynamicForMonitor).not.toHaveBeenCalled();

      // Resigned monitor returns []
      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'mon_resigned', status: 'RESIGNED' })
      );
      const resignedRes = await service.listByRole({
        accountId: 'acc_mon_resigned',
        role: 'monitor',
        monitorProfileId: 'mon_resigned',
      });
      expect(resignedRes).toEqual([]);
      expect(studentProfileMapper.listDynamicForMonitor).not.toHaveBeenCalled();

      // Active monitor default -> listDynamicForMonitor
      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'mon_1', accountId: 'acc_mon_profile', status: 'ACTIVE' })
      );
      studentProfileMapper.listDynamicForMonitor.mockResolvedValueOnce([dynamicRecord]);
      const monitorDynamicRes = await service.listByRole({
        accountId: 'acc_mon_1',
        role: 'monitor',
        monitorProfileId: 'mon_1',
      });
      expect(studentProfileMapper.listDynamicForMonitor).toHaveBeenCalledWith(
        'mon_1',
        'acc_mon_profile'
      );
      expect(monitorDynamicRes).toHaveLength(1);
      expect(monitorDynamicRes[0].id).toBe('sp_dyn_1');

      // Monitor with null monitorProfile falls back to actor.accountId
      monitorProfileMapper.findById.mockResolvedValueOnce(null);
      studentProfileMapper.listDynamicForMonitor.mockResolvedValueOnce([dynamicRecord]);
      await service.listByRole({
        accountId: 'acc_mon_fallback',
        role: 'monitor',
        monitorProfileId: 'mon_1',
      });
      expect(studentProfileMapper.listDynamicForMonitor).toHaveBeenLastCalledWith(
        'mon_1',
        'acc_mon_fallback'
      );

      // Monitor with trialOnly: true -> listTrialByMonitor
      studentProfileMapper.listTrialByMonitor.mockResolvedValueOnce([trialRecord]);
      const monitorTrialRes = await service.listByRole(
        { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
        { trialOnly: true }
      );
      expect(studentProfileMapper.listTrialByMonitor).toHaveBeenCalledWith('mon_1');
      expect(monitorTrialRes).toHaveLength(1);
      expect(monitorTrialRes[0].id).toBe('sp_trial_1');

      // Admin default -> listAllNonDeleted
      studentProfileMapper.listAllNonDeleted.mockResolvedValueOnce([allRecord]);
      const adminAllRes = await service.listByRole({ accountId: 'acc_admin_1', role: 'admin' });
      expect(studentProfileMapper.listAllNonDeleted).toHaveBeenCalledTimes(1);
      expect(adminAllRes).toHaveLength(1);
      expect(adminAllRes[0].id).toBe('sp_all_1');

      // Admin with trialOnly: true -> listAllTrial
      studentProfileMapper.listAllTrial.mockResolvedValueOnce([trialRecord]);
      const adminTrialRes = await service.listByRole(
        { accountId: 'acc_admin_1', role: 'admin' },
        { trialOnly: true }
      );
      expect(studentProfileMapper.listAllTrial).toHaveBeenCalledTimes(1);
      expect(adminTrialRes).toHaveLength(1);
      expect(adminTrialRes[0].id).toBe('sp_trial_1');
    });

    it('listByRole admin batches monitor associations per student in one query (no N+1)', async () => {
      const alice = buildProfileRecord({ id: 'sp_alice_1', status: 'ACTIVE' });
      const trial = buildProfileRecord({
        id: 'sp_trial_1',
        accountId: null,
        status: 'UNBOUND',
        trialOwnerMonitorId: 'mon_1',
      });
      studentProfileMapper.listAllNonDeleted.mockResolvedValueOnce([alice, trial]);
      studentProfileMapper.listMonitorAssociationsByStudentIds.mockResolvedValueOnce([
        {
          studentProfileId: 'sp_alice_1',
          monitorProfileId: 'mon_1',
          displayName: 'Monitor One',
          relation: 'TEACHER',
        },
        {
          studentProfileId: 'sp_alice_1',
          monitorProfileId: 'mon_2',
          displayName: 'Monitor Two',
          relation: 'HOLDER',
        },
        {
          studentProfileId: 'sp_trial_1',
          monitorProfileId: 'mon_3',
          displayName: 'Monitor Three',
          relation: 'TRIAL_OWNER',
        },
      ]);

      const result = (await service.listByRole({
        accountId: 'acc_admin_1',
        role: 'admin',
      })) as AdminStudentDto[];

      expect(studentProfileMapper.listMonitorAssociationsByStudentIds).toHaveBeenCalledTimes(1);
      expect(studentProfileMapper.listMonitorAssociationsByStudentIds).toHaveBeenCalledWith([
        'sp_alice_1',
        'sp_trial_1',
      ]);
      expect(result[0].monitorAssociations).toEqual([
        { monitorProfileId: 'mon_1', displayName: 'Monitor One', relation: 'TEACHER' },
        { monitorProfileId: 'mon_2', displayName: 'Monitor Two', relation: 'HOLDER' },
      ]);
      expect(result[1].monitorAssociations).toEqual([
        { monitorProfileId: 'mon_3', displayName: 'Monitor Three', relation: 'TRIAL_OWNER' },
      ]);
    });

    it('listByRole admin (trialOnly) batches associations and defaults to [] when none exist', async () => {
      const trial = buildProfileRecord({
        id: 'sp_trial_1',
        accountId: null,
        status: 'UNBOUND',
        trialOwnerMonitorId: 'mon_1',
      });
      studentProfileMapper.listAllTrial.mockResolvedValueOnce([trial]);
      studentProfileMapper.listMonitorAssociationsByStudentIds.mockResolvedValueOnce([]);

      const result = (await service.listByRole(
        { accountId: 'acc_admin_1', role: 'admin' },
        { trialOnly: true }
      )) as AdminStudentDto[];

      expect(studentProfileMapper.listAllTrial).toHaveBeenCalledTimes(1);
      expect(studentProfileMapper.listMonitorAssociationsByStudentIds).toHaveBeenCalledTimes(1);
      expect(studentProfileMapper.listMonitorAssociationsByStudentIds).toHaveBeenCalledWith([
        'sp_trial_1',
      ]);
      expect(result[0].monitorAssociations).toEqual([]);
    });

    it('listByRole admin skips the association query for an empty student list', async () => {
      studentProfileMapper.listAllNonDeleted.mockResolvedValueOnce([]);

      const result = await service.listByRole({ accountId: 'acc_admin_1', role: 'admin' });

      expect(result).toEqual([]);
      expect(studentProfileMapper.listMonitorAssociationsByStudentIds).not.toHaveBeenCalled();
    });

    it('listByRole non-admin roles never query monitor associations', async () => {
      studentProfileMapper.listByParentAccount.mockResolvedValueOnce([buildProfileRecord()]);
      await service.listByRole({ accountId: 'acc_parent_1', role: 'parent' });

      studentProfileMapper.listTrialByMonitor.mockResolvedValueOnce([
        buildProfileRecord({ id: 'sp_trial_1', accountId: null, status: 'UNBOUND' }),
      ]);
      await service.listByRole(
        { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
        { trialOnly: true }
      );

      expect(studentProfileMapper.listMonitorAssociationsByStudentIds).not.toHaveBeenCalled();
    });

    it('listByRole teacher returns [] without touching mappers when teacherProfileId is missing', async () => {
      const result = await service.listByRole({ accountId: 'acc_teacher_1', role: 'teacher' });

      expect(result).toEqual([]);
      expect(systemConfigService.getConfigValue).not.toHaveBeenCalled();
      expect(studentProfileMapper.listByTeacher).not.toHaveBeenCalled();
      expect(timeslotMapper.countTeacherStudentCycleLessons).not.toHaveBeenCalled();
    });

    it('listByRole teacher merges current-cycle stats per student and keeps the DTO PII-stripped', async () => {
      nowMs = Date.parse('2026-11-20T00:00:00.000Z');
      const alice = buildProfileRecord({ id: 'sp_alice_1' });
      const bob = buildProfileRecord({ id: 'sp_bob_1' });
      studentProfileMapper.listByTeacher.mockResolvedValueOnce([alice, bob]);
      timeslotMapper.countTeacherStudentCycleLessons.mockResolvedValueOnce(
        new Map([
          ['sp_alice_1', { completedCount: 2, totalCount: 3 }],
          ['sp_bob_1', { completedCount: 0, totalCount: 4 }],
        ])
      );

      const result = await service.listByRole({
        accountId: 'acc_teacher_1',
        role: 'teacher',
        teacherProfileId: 'tch_1',
      });

      expect(studentProfileMapper.listByTeacher).toHaveBeenCalledWith('tch_1');
      // Anchor 2026-11-02 (Monday) + 28-day cycle = [2026-11-02, 2026-11-30).
      expect(timeslotMapper.countTeacherStudentCycleLessons).toHaveBeenCalledWith(
        'tch_1',
        '2026-11-02',
        '2026-11-30'
      );
      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({
        id: 'sp_alice_1',
        completedCount: 2,
        totalCount: 3,
      });
      expect(result[1]).toMatchObject({
        id: 'sp_bob_1',
        completedCount: 0,
        totalCount: 4,
      });
      // Teacher DTO must never expose PII fields.
      expect(result[0]).not.toHaveProperty('realName');
      expect(result[0]).not.toHaveProperty('contactInfo');
      expect(result[0]).not.toHaveProperty('classinQrKey');
    });

    it('listByRole teacher defaults to 0/0 when a linked student has no lessons in the cycle', async () => {
      studentProfileMapper.listByTeacher.mockResolvedValueOnce([
        buildProfileRecord({ id: 'sp_no_lessons' }),
      ]);
      timeslotMapper.countTeacherStudentCycleLessons.mockResolvedValueOnce(new Map());

      const result = await service.listByRole({
        accountId: 'acc_teacher_1',
        role: 'teacher',
        teacherProfileId: 'tch_1',
      });

      expect(result[0]).toMatchObject({ completedCount: 0, totalCount: 0 });
    });

    it('listByRole teacher computes cycle boundaries (first and last day) from the anchor', async () => {
      studentProfileMapper.listByTeacher.mockResolvedValue([
        buildProfileRecord({ id: 'sp_1' }),
      ]);
      timeslotMapper.countTeacherStudentCycleLessons.mockResolvedValue(new Map());

      nowMs = Date.parse('2026-11-02T00:00:00.000Z'); // cycle first day
      await service.listByRole({
        accountId: 'acc_teacher_1',
        role: 'teacher',
        teacherProfileId: 'tch_1',
      });
      expect(timeslotMapper.countTeacherStudentCycleLessons).toHaveBeenLastCalledWith(
        'tch_1',
        '2026-11-02',
        '2026-11-30'
      );

      nowMs = Date.parse('2026-11-29T00:00:00.000Z'); // cycle last day
      await service.listByRole({
        accountId: 'acc_teacher_1',
        role: 'teacher',
        teacherProfileId: 'tch_1',
      });
      expect(timeslotMapper.countTeacherStudentCycleLessons).toHaveBeenLastCalledWith(
        'tch_1',
        '2026-11-02',
        '2026-11-30'
      );

      nowMs = Date.parse('2026-11-30T00:00:00.000Z'); // next cycle first day
      await service.listByRole({
        accountId: 'acc_teacher_1',
        role: 'teacher',
        teacherProfileId: 'tch_1',
      });
      expect(timeslotMapper.countTeacherStudentCycleLessons).toHaveBeenLastCalledWith(
        'tch_1',
        '2026-11-30',
        '2026-12-28'
      );
    });

    it('listByRole teacher fails closed with 500 INVALID_SYSTEM_CONFIG when the anchor is missing', async () => {
      systemConfigService.getConfigValue.mockRejectedValueOnce(
        new ApiError('System config not found', 404, 'CONFIG_NOT_FOUND')
      );

      await expectApiError(
        service.listByRole({
          accountId: 'acc_teacher_1',
          role: 'teacher',
          teacherProfileId: 'tch_1',
        }),
        500,
        'INVALID_SYSTEM_CONFIG'
      );
      expect(studentProfileMapper.listByTeacher).not.toHaveBeenCalled();
      expect(timeslotMapper.countTeacherStudentCycleLessons).not.toHaveBeenCalled();
    });

    it('listByRole teacher fails closed with 500 INVALID_SYSTEM_CONFIG when the anchor is not a Monday', async () => {
      systemConfigService.getConfigValue.mockResolvedValueOnce('2026-11-03');

      await expectApiError(
        service.listByRole({
          accountId: 'acc_teacher_1',
          role: 'teacher',
          teacherProfileId: 'tch_1',
        }),
        500,
        'INVALID_SYSTEM_CONFIG'
      );
      expect(studentProfileMapper.listByTeacher).not.toHaveBeenCalled();
    });

    it('checkNicknameAvailability passes excludeProfileId through and returns available for own name', async () => {
      studentProfileMapper.existsByNicknameCaseInsensitive.mockResolvedValueOnce(false);

      const res = await service.checkNicknameAvailability('Alice', 'Z', 8, '', 'sp_own_1');

      expect(res).toEqual({ nickname: 'AliceZ8', available: true, suggestions: [] });
      expect(studentProfileMapper.existsByNicknameCaseInsensitive).toHaveBeenCalledWith(
        'AliceZ8',
        'sp_own_1'
      );
    });

    it('checkNicknameAvailability passes excludeProfileId when checking suggestions', async () => {
      studentProfileMapper.existsByNicknameCaseInsensitive
        .mockResolvedValueOnce(true)
        .mockResolvedValue(false);

      const res = await service.checkNicknameAvailability('Alice', 'Z', 8, '', 'sp_own_1');

      expect(res.available).toBe(false);
      expect(res.suggestions).toHaveLength(3);
      expect(studentProfileMapper.existsByNicknameCaseInsensitive).toHaveBeenCalledWith(
        'AliceZ8',
        'sp_own_1'
      );
      expect(studentProfileMapper.existsByNicknameCaseInsensitive).toHaveBeenCalledWith(
        'AliceZa8',
        'sp_own_1'
      );
    });

    it('updateCanonicalNicknameByStaff allows admin across ACTIVE, UNBOUND, and ARCHIVED statuses without changing age', async () => {
      const adminActor = { accountId: 'acc_admin_1', role: 'admin' as const };
      const cases: Array<Partial<StudentProfileRecord>> = [
        { id: 'sp_act', status: 'ACTIVE', archiveReasonType: null },
        { id: 'sp_unb', status: 'UNBOUND', accountId: null, archiveReasonType: null },
        {
          id: 'sp_arch_trial',
          status: 'ARCHIVED',
          accountId: null,
          archiveReasonType: 'TRIAL_EXPIRED',
        },
        {
          id: 'sp_arch_off',
          status: 'ARCHIVED',
          archiveReasonType: 'OFFICIAL_PAUSED',
        },
      ];

      for (const overrides of cases) {
        const existing = buildProfileRecord({
          englishName: 'Alice',
          surnameInitial: 'Z',
          nicknameSuffix: '',
          nickname: 'AliceZ8',
          age: 8,
          ...overrides,
        });
        const updated = buildProfileRecord({
          ...existing,
          englishName: 'Alicia',
          surnameInitial: 'W',
          nicknameSuffix: 'a',
          nickname: 'AliciaWa12',
          age: 8,
        });

        studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existing);
        studentProfileMapper.existsByNicknameCaseInsensitive.mockResolvedValueOnce(false);
        studentProfileMapper.updateCanonicalNicknameById.mockResolvedValueOnce(updated);

        const dto = await service.updateCanonicalNicknameByStaff(
          adminActor,
          existing.id,
          { nickname: 'AliciaWa12' },
          'trace-nick-admin'
        );

        expect(dto.nickname).toBe('AliciaWa12');
        expect(dto.englishName).toBe('Alicia');
        expect(dto.surnameInitial).toBe('W');
        expect(dto.nicknameSuffix).toBe('a');
        expect(dto.age).toBe(8);
        expect(studentProfileMapper.updateCanonicalNicknameById).toHaveBeenCalledWith(
          existing.id,
          {
            englishName: 'Alicia',
            surnameInitial: 'W',
            nicknameSuffix: 'a',
            nickname: 'AliciaWa12',
          },
          mockClient
        );
        expect(auditLogMapper.append).toHaveBeenCalledWith(
          expect.objectContaining({
            actorAccountId: 'acc_admin_1',
            module: 'M1A',
            action: 'STUDENT_PROFILE_UPDATED',
            targetType: 'student_profile',
            targetId: existing.id,
            beforeState: {
              nickname: 'AliceZ8',
              englishName: 'Alice',
              surnameInitial: 'Z',
              nicknameSuffix: '',
            },
            afterState: {
              nickname: 'AliciaWa12',
              englishName: 'Alicia',
              surnameInitial: 'W',
              nicknameSuffix: 'a',
            },
            traceId: 'trace-nick-admin',
          }),
          mockClient
        );
        expect(entityDisplayCacheService.invalidate).toHaveBeenCalledWith('student', [existing.id]);
      }
    });

    it('updateCanonicalNicknameByStaff treats exact same string as no-op', async () => {
      const existing = buildProfileRecord({
        id: 'sp_noop',
        englishName: 'Alice',
        surnameInitial: 'Z',
        nicknameSuffix: '',
        nickname: 'AliceZ12',
        age: 8,
      });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existing);

      const dto = await service.updateCanonicalNicknameByStaff(
        { accountId: 'acc_admin_1', role: 'admin' },
        'sp_noop',
        { nickname: 'AliceZ12' }
      );

      expect(dto.nickname).toBe('AliceZ12');
      expect(studentProfileMapper.existsByNicknameCaseInsensitive).not.toHaveBeenCalled();
      expect(studentProfileMapper.updateCanonicalNicknameById).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
      expect(entityDisplayCacheService.invalidate).not.toHaveBeenCalled();
    });

    it('updateCanonicalNicknameByStaff allows case-only change using excludeId and invalidates cache', async () => {
      const existing = buildProfileRecord({
        id: 'sp_case',
        englishName: 'alice',
        surnameInitial: 'Z',
        nicknameSuffix: '',
        nickname: 'aliceZ12',
        age: 12,
      });
      const updated = buildProfileRecord({
        ...existing,
        englishName: 'Alice',
        nickname: 'AliceZ12',
      });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existing);
      studentProfileMapper.existsByNicknameCaseInsensitive.mockResolvedValueOnce(false);
      studentProfileMapper.updateCanonicalNicknameById.mockResolvedValueOnce(updated);

      const dto = await service.updateCanonicalNicknameByStaff(
        { accountId: 'acc_admin_1', role: 'admin' },
        'sp_case',
        { nickname: 'AliceZ12' },
        'trace-case'
      );

      expect(dto.nickname).toBe('AliceZ12');
      expect(studentProfileMapper.existsByNicknameCaseInsensitive).toHaveBeenCalledWith(
        'AliceZ12',
        'sp_case',
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          beforeState: { nickname: 'aliceZ12', englishName: 'alice' },
          afterState: { nickname: 'AliceZ12', englishName: 'Alice' },
        }),
        mockClient
      );
      expect(entityDisplayCacheService.invalidate).toHaveBeenCalledWith('student', ['sp_case']);
    });

    it('updateCanonicalNicknameByStaff throws 409 NICKNAME_ALREADY_EXISTS on pre-check conflict and PG 23505', async () => {
      const existing = buildProfileRecord({ id: 'sp_dup', nickname: 'AliceZ8' });

      // Pre-check conflict
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existing);
      studentProfileMapper.existsByNicknameCaseInsensitive.mockResolvedValueOnce(true);
      await expectApiError(
        service.updateCanonicalNicknameByStaff(
          { accountId: 'acc_admin_1', role: 'admin' },
          'sp_dup',
          { nickname: 'BobZ8' }
        ),
        409,
        'NICKNAME_ALREADY_EXISTS'
      );
      expect(studentProfileMapper.updateCanonicalNicknameById).not.toHaveBeenCalled();
      expect(entityDisplayCacheService.invalidate).not.toHaveBeenCalled();

      // PG 23505 unique violation
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existing);
      studentProfileMapper.existsByNicknameCaseInsensitive.mockResolvedValueOnce(false);
      studentProfileMapper.updateCanonicalNicknameById.mockRejectedValueOnce(
        Object.assign(new Error('duplicate key value violates unique constraint'), {
          code: '23505',
        })
      );
      await expectApiError(
        service.updateCanonicalNicknameByStaff(
          { accountId: 'acc_admin_1', role: 'admin' },
          'sp_dup',
          { nickname: 'BobZ8' }
        ),
        409,
        'NICKNAME_ALREADY_EXISTS'
      );
      expect(entityDisplayCacheService.invalidate).not.toHaveBeenCalled();
    });

    it('updateCanonicalNicknameByStaff throws 404 PROFILE_NOT_FOUND for missing or soft-deleted profile', async () => {
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(null);

      await expectApiError(
        service.updateCanonicalNicknameByStaff(
          { accountId: 'acc_admin_1', role: 'admin' },
          'sp_deleted',
          { nickname: 'AliceZ8' }
        ),
        404,
        'PROFILE_NOT_FOUND'
      );
    });

    it('updateCanonicalNicknameByStaff rejects parent and teacher roles with 403 PROFILE_ACCESS_DENIED', async () => {
      await expectApiError(
        service.updateCanonicalNicknameByStaff(
          { accountId: 'acc_parent_1', role: 'parent' },
          'sp_1',
          { nickname: 'AliceZ8' }
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );
      await expectApiError(
        service.updateCanonicalNicknameByStaff(
          { accountId: 'acc_teacher_1', role: 'teacher', teacherProfileId: 'tch_1' },
          'sp_1',
          { nickname: 'AliceZ8' }
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );
    });

    it('updateCanonicalNicknameByStaff validates monitor status (HANDOVER_FREEZE / RESIGNED) and access matrix', async () => {
      const monitorActor = {
        accountId: 'acc_mon_1',
        role: 'monitor' as const,
        monitorProfileId: 'mon_1',
      };
      const existingActive = buildProfileRecord({ id: 'sp_m_act', status: 'ACTIVE', nickname: 'AliceZ8' });
      const existingUnbound = buildProfileRecord({
        id: 'sp_m_unb',
        status: 'UNBOUND',
        accountId: null,
        trialOwnerMonitorId: 'mon_1',
        nickname: 'AliceZ8',
      });
      const existingTrialExpired = buildProfileRecord({
        id: 'sp_m_exp',
        status: 'ARCHIVED',
        accountId: null,
        archiveReasonType: 'TRIAL_EXPIRED',
        trialOwnerMonitorId: 'mon_1',
        nickname: 'AliceZ8',
      });

      // HANDOVER_FROZEN -> 403 MONITOR_HANDOVER_FROZEN
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existingActive);
      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'mon_1', status: 'HANDOVER_FROZEN' })
      );
      await expectApiError(
        service.updateCanonicalNicknameByStaff(monitorActor, 'sp_m_act', { nickname: 'BobZ8' }),
        403,
        'MONITOR_HANDOVER_FROZEN'
      );

      // RESIGNED -> 403 PROFILE_ACCESS_DENIED
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existingActive);
      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'mon_1', status: 'RESIGNED' })
      );
      await expectApiError(
        service.updateCanonicalNicknameByStaff(monitorActor, 'sp_m_act', { nickname: 'BobZ8' }),
        403,
        'PROFILE_ACCESS_DENIED'
      );

      // ACTIVE without dynamic access -> 403 PROFILE_ACCESS_DENIED
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existingActive);
      monitorProfileMapper.findById.mockResolvedValueOnce(buildMonitorRecord({ id: 'mon_1', status: 'ACTIVE' }));
      studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValueOnce(false);
      await expectApiError(
        service.updateCanonicalNicknameByStaff(monitorActor, 'sp_m_act', { nickname: 'BobZ8' }),
        403,
        'PROFILE_ACCESS_DENIED'
      );

      // ACTIVE with dynamic access -> succeeds
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existingActive);
      monitorProfileMapper.findById.mockResolvedValueOnce(buildMonitorRecord({ id: 'mon_1', status: 'ACTIVE' }));
      studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValueOnce(true);
      studentProfileMapper.existsByNicknameCaseInsensitive.mockResolvedValueOnce(false);
      studentProfileMapper.updateCanonicalNicknameById.mockResolvedValueOnce(
        buildProfileRecord({ ...existingActive, englishName: 'Bob', nickname: 'BobZ8' })
      );
      const activeDto = await service.updateCanonicalNicknameByStaff(monitorActor, 'sp_m_act', {
        nickname: 'BobZ8',
      });
      expect(activeDto.nickname).toBe('BobZ8');

      // UNBOUND owned by monitor -> succeeds
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existingUnbound);
      monitorProfileMapper.findById.mockResolvedValueOnce(buildMonitorRecord({ id: 'mon_1', status: 'ACTIVE' }));
      studentProfileMapper.existsByNicknameCaseInsensitive.mockResolvedValueOnce(false);
      studentProfileMapper.updateCanonicalNicknameById.mockResolvedValueOnce(
        buildProfileRecord({ ...existingUnbound, englishName: 'Carol', nickname: 'CarolZ8' })
      );
      const unboundDto = await service.updateCanonicalNicknameByStaff(monitorActor, 'sp_m_unb', {
        nickname: 'CarolZ8',
      });
      expect(unboundDto.nickname).toBe('CarolZ8');

      // TRIAL_EXPIRED owned by monitor -> succeeds
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existingTrialExpired);
      monitorProfileMapper.findById.mockResolvedValueOnce(buildMonitorRecord({ id: 'mon_1', status: 'ACTIVE' }));
      studentProfileMapper.existsByNicknameCaseInsensitive.mockResolvedValueOnce(false);
      studentProfileMapper.updateCanonicalNicknameById.mockResolvedValueOnce(
        buildProfileRecord({ ...existingTrialExpired, englishName: 'Dan', nickname: 'DanZ8' })
      );
      const expiredDto = await service.updateCanonicalNicknameByStaff(monitorActor, 'sp_m_exp', {
        nickname: 'DanZ8',
      });
      expect(expiredDto.nickname).toBe('DanZ8');
    });

    it('updateCanonicalNicknameByStaff invalidates student display cache only after transaction commits', async () => {
      const order: string[] = [];
      mockDb.executeTx.mockImplementationOnce(async (fn) => {
        order.push('tx:start');
        const result = await fn(mockClient);
        order.push('tx:commit');
        return result;
      });
      entityDisplayCacheService.invalidate.mockImplementationOnce(() => {
        order.push('cache:invalidate');
      });

      const existing = buildProfileRecord({ id: 'sp_order', nickname: 'AliceZ8' });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(existing);
      studentProfileMapper.existsByNicknameCaseInsensitive.mockResolvedValueOnce(false);
      studentProfileMapper.updateCanonicalNicknameById.mockResolvedValueOnce(
        buildProfileRecord({ ...existing, englishName: 'Eva', nickname: 'EvaZ8' })
      );

      await service.updateCanonicalNicknameByStaff(
        { accountId: 'acc_admin_1', role: 'admin' },
        'sp_order',
        { nickname: 'EvaZ8' }
      );

      expect(order).toEqual(['tx:start', 'tx:commit', 'cache:invalidate']);
    });
  });

  // ===========================================================================
  // 2. TrialStudentService (Create, Channel A & B Claim, Handover, Admin Segments)
  // ===========================================================================
  describe('TrialStudentService', () => {
    let staffCheckPort: jest.Mocked<StaffAccountCheckPort>;
    let courseOrderMapper: jest.Mocked<CourseOrderMapper>;
    let trialService: TrialStudentService;

    beforeEach(() => {
      staffCheckPort = {
        checkEmailForTrialClaim: jest.fn(),
      };
      courseOrderMapper = {
        backfillParentByStudent: jest.fn().mockResolvedValue(0),
      } as unknown as jest.Mocked<CourseOrderMapper>;
      trialService = new TrialStudentService({
        db: mockDb,
        studentProfileMapper,
        studentProfileStatusLogMapper: statusLogMapper,
        studentClaimGuardMapper: claimGuardMapper,
        auditLogMapper,
        courseOrderMapper,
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
        contactInfo: '13912345678',
        classinQrKey: 'private/dream/students/qr/202612/06/trial_qr.webp',
      });
      studentProfileMapper.create.mockResolvedValueOnce(created);

      const dto = await trialService.createTrialProfile(
        'mon_1',
        'acc_mon_1',
        {
          mode: 'quick',
          canonicalNickname: 'LeoW10',
          contactInfo: '13912345678',
          classinQrKey: 'private/dream/students/qr/202612/06/trial_qr.webp',
        },
        'trace-t1'
      );

      expect(dto.status).toBe('UNBOUND');
      expect(dto.trialOwnerMonitorId).toBe('mon_1');
      expect(dto.contactInfo).toBe('13912345678');
      expect(dto.classinQrKey).toBe('private/dream/students/qr/202612/06/trial_qr.webp');
      expect(studentProfileMapper.create).toHaveBeenCalledWith(
        expect.objectContaining({
          contactInfo: '13912345678',
          trialContact: '13912345678',
          classinQrKey: 'private/dream/students/qr/202612/06/trial_qr.webp',
        }),
        mockClient
      );
      expect(statusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          studentProfileId: 'sp_trial_1',
          toStatus: 'UNBOUND',
          triggerSource: 'TRIAL_CREATE',
        }),
        mockClient
      );

      // Legacy trialContact alias still accepted; missing both contactInfo & trialContact rejected
      studentProfileMapper.create.mockResolvedValueOnce(created);
      await trialService.createTrialProfile('mon_1', 'acc_mon_1', {
        mode: 'quick',
        canonicalNickname: 'LeoW10',
        trialContact: '13912345678',
      });
      await expectApiError(
        trialService.createTrialProfile('mon_1', 'acc_mon_1', {
          mode: 'quick',
          canonicalNickname: 'LeoW10',
        }),
        400,
        'VALIDATION_FAILED'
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
        accountStatus: 'ACTIVE',
      });
      const unbound = buildProfileRecord({
        id: 'sp_trial_1',
        accountId: null,
        status: 'UNBOUND',
        trialOwnerMonitorId: 'mon_1',
        contactInfo: 'wx_trial_8899',
        trialContact: 'wx_trial_8899',
        classinQrKey: 'private/dream/students/qr/202612/06/qr_trial.webp',
      });
      const claimed = buildProfileRecord({
        id: 'sp_trial_1',
        accountId: 'acc_parent_2',
        status: 'ACTIVE',
        trialOwnerMonitorId: 'mon_1',
        contactInfo: 'wx_trial_8899',
        trialContact: 'wx_trial_8899',
        classinQrKey: 'private/dream/students/qr/202612/06/qr_trial.webp',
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
      expect(result.contactInfo).toBe('wx_trial_8899');
      expect(result.classinQrKey).toBe('private/dream/students/qr/202612/06/qr_trial.webp');
      expect(courseOrderMapper.backfillParentByStudent).toHaveBeenCalledWith(
        'sp_trial_1',
        'acc_parent_2',
        mockClient
      );
      expect(statusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          triggerSource: 'CLAIM_EMAIL',
          toStatus: 'ACTIVE',
        }),
        mockClient
      );
    });

    it('Channel A claimByEmail blocks UNVERIFIED, LOCKED, and BANNED target accounts with 400', async () => {
      for (const accountStatus of ['UNVERIFIED', 'LOCKED', 'BANNED'] as const) {
        staffCheckPort.checkEmailForTrialClaim.mockResolvedValueOnce({
          accountId: 'acc_inactive_1',
          isForbiddenStaff: false,
          accountStatus,
        });

        const apiError = await expectApiError(
          trialService.claimByEmail(
            { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
            'sp_trial_1',
            'inactive@example.com'
          ),
          400,
          'CLAIM_TARGET_ACCOUNT_INACTIVE'
        );
        expect(apiError.message).toBe('Target account is not active');
      }

      expect(studentProfileMapper.findByIdForUpdate).not.toHaveBeenCalled();
      expect(studentProfileMapper.atomicClaimToParent).not.toHaveBeenCalled();
    });

    it('Channel A claimByEmail keeps 404 ACCOUNT_NOT_FOUND for missing and DEACTIVATED target accounts', async () => {
      staffCheckPort.checkEmailForTrialClaim.mockResolvedValueOnce({
        accountId: null,
        isForbiddenStaff: false,
        accountStatus: 'DEACTIVATED',
      });

      await expectApiError(
        trialService.claimByEmail(
          { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
          'sp_trial_1',
          'deactivated@example.com'
        ),
        404,
        'ACCOUNT_NOT_FOUND'
      );

      // Legacy adapters without accountStatus still resolve a null account to 404.
      staffCheckPort.checkEmailForTrialClaim.mockResolvedValueOnce({
        accountId: null,
        isForbiddenStaff: false,
      });
      await expectApiError(
        trialService.claimByEmail(
          { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
          'sp_trial_1',
          'missing@example.com'
        ),
        404,
        'ACCOUNT_NOT_FOUND'
      );
      expect(studentProfileMapper.findByIdForUpdate).not.toHaveBeenCalled();
    });

    it('Channel A claimByEmail fails closed with 403 when a monitor lacks monitorProfileId or does not own the trial profile', async () => {
      const unbound = buildProfileRecord({
        id: 'sp_trial_1',
        accountId: null,
        status: 'UNBOUND',
        trialOwnerMonitorId: 'mon_1',
      });

      staffCheckPort.checkEmailForTrialClaim.mockResolvedValueOnce({
        accountId: 'acc_parent_2',
        isForbiddenStaff: false,
        accountStatus: 'ACTIVE',
      });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(unbound);

      await expectApiError(
        trialService.claimByEmail(
          { accountId: 'acc_mon_missing', role: 'monitor' },
          'sp_trial_1',
          'parent@example.com'
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );

      staffCheckPort.checkEmailForTrialClaim.mockResolvedValueOnce({
        accountId: 'acc_parent_2',
        isForbiddenStaff: false,
        accountStatus: 'ACTIVE',
      });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(unbound);

      await expectApiError(
        trialService.claimByEmail(
          { accountId: 'acc_mon_other', role: 'monitor', monitorProfileId: 'mon_other' },
          'sp_trial_1',
          'parent@example.com'
        ),
        403,
        'PROFILE_ACCESS_DENIED'
      );

      expect(studentProfileMapper.atomicClaimToParent).not.toHaveBeenCalled();
      expect(courseOrderMapper.backfillParentByStudent).not.toHaveBeenCalled();
    });

    it('Channel A claimByEmail lets an admin claim a trial profile owned by another monitor', async () => {
      staffCheckPort.checkEmailForTrialClaim.mockResolvedValueOnce({
        accountId: 'acc_parent_2',
        isForbiddenStaff: false,
        accountStatus: 'ACTIVE',
      });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_trial_1',
          accountId: null,
          status: 'UNBOUND',
          trialOwnerMonitorId: 'mon_1',
        })
      );
      studentProfileMapper.atomicClaimToParent.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_trial_1',
          accountId: 'acc_parent_2',
          status: 'ACTIVE',
          trialOwnerMonitorId: 'mon_1',
        })
      );

      const result = await trialService.claimByEmail(
        { accountId: 'acc_admin_1', role: 'admin' },
        'sp_trial_1',
        'parent@example.com'
      );

      expect(result.status).toBe('ACTIVE');
      expect(result.accountId).toBe('acc_parent_2');
    });

    it('Channel A claimByEmail allows a RESIGNED monitor account to be claimed as a parent target', async () => {
      // Adapter output for a monitor profile with RESIGNED status: eligible as a parent account.
      staffCheckPort.checkEmailForTrialClaim.mockResolvedValueOnce({
        accountId: 'acc_resigned_mon',
        isForbiddenStaff: false,
        accountStatus: 'ACTIVE',
      });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_trial_1',
          accountId: null,
          status: 'UNBOUND',
          trialOwnerMonitorId: 'mon_1',
        })
      );
      studentProfileMapper.atomicClaimToParent.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_trial_1',
          accountId: 'acc_resigned_mon',
          status: 'ACTIVE',
          trialOwnerMonitorId: 'mon_1',
        })
      );

      const result = await trialService.claimByEmail(
        { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
        'sp_trial_1',
        'resigned-monitor@example.com'
      );

      expect(result.status).toBe('ACTIVE');
      expect(result.accountId).toBe('acc_resigned_mon');
      expect(courseOrderMapper.backfillParentByStudent).toHaveBeenCalledWith(
        'sp_trial_1',
        'acc_resigned_mon',
        mockClient
      );
    });

    it('Channel B self-claim enforces 5-fail/30m lock and resets guard on successful claim', async () => {
      const unbound = buildProfileRecord({
        id: 'sp_trial_1',
        accountId: null,
        status: 'UNBOUND',
        nickname: 'LeoW10',
        trialContact: null,
        contactInfo: '13912345678',
        classinQrKey: 'private/dream/students/qr/202612/06/self_qr.webp',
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
          contactInfo: '13912345678',
          classinQrKey: 'private/dream/students/qr/202612/06/self_qr.webp',
        })
      );

      const claimed = await trialService.confirmSelfClaim('acc_parent_1', {
        nickname: 'LeoW10',
        contactLast4: '5678',
      });
      expect(claimed.status).toBe('ACTIVE');
      expect(claimed.contactInfo).toBe('13912345678');
      expect(claimed.classinQrKey).toBe('private/dream/students/qr/202612/06/self_qr.webp');
      expect(courseOrderMapper.backfillParentByStudent).toHaveBeenCalledWith(
        'sp_trial_1',
        'acc_parent_1',
        mockClient
      );
      expect(claimGuardMapper.resetOnSuccess).toHaveBeenCalledWith('acc_parent_1', mockClient);
      expect(statusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          triggerSource: 'CLAIM_SELF',
          toStatus: 'ACTIVE',
        }),
        mockClient
      );
    });

    it('listAdminTrialSegments enriches every segment DTO with one batched association query', async () => {
      studentProfileMapper.listAdminTrialSegments.mockResolvedValueOnce([
        {
          segment: 'inTrial',
          record: buildProfileRecord({
            id: 'sp_in_1',
            accountId: null,
            status: 'UNBOUND',
            trialOwnerMonitorId: 'mon_1',
          }),
        },
        {
          segment: 'pendingClaim',
          record: buildProfileRecord({ id: 'sp_pending_1', accountId: null, status: 'UNBOUND' }),
        },
      ]);
      studentProfileMapper.listMonitorAssociationsByStudentIds.mockResolvedValueOnce([
        {
          studentProfileId: 'sp_in_1',
          monitorProfileId: 'mon_1',
          displayName: 'Monitor One',
          relation: 'TRIAL_OWNER',
        },
      ]);

      const segments = await trialService.listAdminTrialSegments();

      expect(studentProfileMapper.listMonitorAssociationsByStudentIds).toHaveBeenCalledTimes(1);
      expect(studentProfileMapper.listMonitorAssociationsByStudentIds).toHaveBeenCalledWith([
        'sp_in_1',
        'sp_pending_1',
      ]);
      expect(segments.inTrial[0].monitorAssociations).toEqual([
        {
          monitorProfileId: 'mon_1',
          displayName: 'Monitor One',
          relation: 'TRIAL_OWNER',
        },
      ]);
      expect(segments.pendingClaim[0].monitorAssociations).toEqual([]);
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

      // One UNION ALL statement resolves all four segments from a single snapshot; the service
      // only groups the rows by the SQL `segment` discriminator.
      studentProfileMapper.listAdminTrialSegments.mockResolvedValueOnce([
        {
          segment: 'pendingClaim',
          record: buildProfileRecord({ id: 's1', status: 'UNBOUND', lastTrialTsSettledAt: null }),
        },
        {
          segment: 'inTrial',
          record: buildProfileRecord({ id: 's2', status: 'UNBOUND', lastTrialTsSettledAt: null }),
        },
        {
          segment: 'converted',
          record: buildProfileRecord({ id: 's3', status: 'ACTIVE', trialOwnerMonitorId: 'mon_1' }),
        },
        {
          segment: 'archived',
          record: buildProfileRecord({
            id: 's4',
            status: 'ARCHIVED',
            archiveReasonType: 'TRIAL_EXPIRED',
          }),
        },
      ]);

      const segments = await trialService.listAdminTrialSegments();
      expect(studentProfileMapper.listAdminTrialSegments).toHaveBeenCalledTimes(1);
      expect(studentProfileMapper.listAllTrial).not.toHaveBeenCalled();
      expect(segments.pendingClaim.map((s) => s.id)).toEqual(['s1']);
      expect(segments.inTrial.map((s) => s.id)).toEqual(['s2']);
      expect(segments.converted.map((s) => s.id)).toEqual(['s3']);
      expect(segments.archived.map((s) => s.id)).toEqual(['s4']);

      // Mutual exclusivity / non-duplicated union across the four segments.
      const allSegmentIds = [
        ...segments.pendingClaim,
        ...segments.inTrial,
        ...segments.converted,
        ...segments.archived,
      ].map((s) => s.id);
      expect(new Set(allSegmentIds).size).toBe(allSegmentIds.length);
    });
  });

  // ===========================================================================
  // 3. StudentLifecycleService (Fail-Closed Stub, Archive, Reactivate, Delete, Cron)
  // ===========================================================================
  describe('StudentLifecycleService', () => {
    let systemConfigService: jest.Mocked<SystemConfigService>;
    let assetCheckPort: jest.Mocked<StudentAssetCheckPort>;
    let propagationPort: jest.Mocked<StudentArchivePropagationPort>;
    let classStudentMapper: jest.Mocked<ClassStudentMapper>;
    let warnMock: jest.Mock;
    let lifecycleService: StudentLifecycleService;

    beforeEach(() => {
      systemConfigService = {
        getConfigValue: jest.fn().mockResolvedValue(30),
      } as unknown as jest.Mocked<SystemConfigService>;

      classStudentMapper = {
        hasActiveGroupClassMembership: jest.fn().mockResolvedValue(false),
        findLatestClassExitAtByStudentIds: jest.fn().mockResolvedValue(new Map<string, Date>()),
      } as unknown as jest.Mocked<ClassStudentMapper>;

      assetCheckPort = {
        isReady: jest.fn().mockReturnValue(true),
        getBlockingAssetCounts: jest.fn().mockResolvedValue({
          unscheduledLessons: 0,
          scheduledLessons: 0,
          renewalHolds: 0,
          activeOrders: 0,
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
        classStudentMapper,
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

    it.each([
      'unscheduledLessons',
      'scheduledLessons',
      'renewalHolds',
      'activeOrders',
      'unsettledSettlements',
    ] as const)(
      'blocks archiving when %s > 0 and exposes the exact field in details',
      async (field) => {
        const activeProfile = buildProfileRecord({ id: 'sp_1', status: 'ACTIVE' });
        studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(activeProfile);
        const counts = {
          unscheduledLessons: 0,
          scheduledLessons: 0,
          renewalHolds: 0,
          activeOrders: 0,
          unsettledSettlements: 0,
        };
        counts[field] = 1;
        assetCheckPort.getBlockingAssetCounts.mockResolvedValueOnce(counts);

        const err = await expectApiError(
          lifecycleService.archiveProfile({ accountId: 'acc_parent_1', role: 'parent' }, 'sp_1'),
          409,
          'ARCHIVE_BLOCKED_ACTIVE_ASSETS'
        );
        expect(err.details).toEqual(expect.objectContaining({ [field]: 1 }));
        expect(studentProfileMapper.archiveProfile).not.toHaveBeenCalled();
      }
    );

    it('archives an official profile when all five blocking asset counts are zero', async () => {
      const activeProfile = buildProfileRecord({ id: 'sp_1', status: 'ACTIVE' });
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

    describe('monitor trial-profile ownership guard', () => {
      it('archiveProfile rejects a monitor without monitorProfileId with 403', async () => {
        studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
          buildProfileRecord({
            id: 'sp_trial',
            accountId: null,
            status: 'UNBOUND',
            trialOwnerMonitorId: 'mon_1',
          })
        );

        await expectApiError(
          lifecycleService.archiveProfile(
            { accountId: 'acc_mon_1', role: 'monitor' },
            'sp_trial'
          ),
          403,
          'PROFILE_ACCESS_DENIED'
        );
        expect(assetCheckPort.getBlockingAssetCounts).not.toHaveBeenCalled();
      });

      it('archiveProfile rejects a monitor that does not own the trial profile with 403', async () => {
        studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
          buildProfileRecord({
            id: 'sp_trial',
            accountId: null,
            status: 'UNBOUND',
            trialOwnerMonitorId: 'mon_1',
          })
        );

        await expectApiError(
          lifecycleService.archiveProfile(
            { accountId: 'acc_mon_other', role: 'monitor', monitorProfileId: 'mon_other' },
            'sp_trial'
          ),
          403,
          'PROFILE_ACCESS_DENIED'
        );
        expect(assetCheckPort.getBlockingAssetCounts).not.toHaveBeenCalled();
      });

      it('archiveProfile allows the owning monitor to archive the trial profile', async () => {
        studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
          buildProfileRecord({
            id: 'sp_trial',
            accountId: null,
            status: 'UNBOUND',
            trialOwnerMonitorId: 'mon_1',
          })
        );
        studentProfileMapper.archiveProfile.mockResolvedValueOnce(
          buildProfileRecord({
            id: 'sp_trial',
            accountId: null,
            status: 'ARCHIVED',
            archiveReasonType: 'TRIAL_EXPIRED',
          })
        );

        const archived = await lifecycleService.archiveProfile(
          { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
          'sp_trial'
        );
        expect(archived.status).toBe('ARCHIVED');
      });

      it('reactivateProfile rejects a monitor without monitorProfileId with 403', async () => {
        studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
          buildProfileRecord({
            id: 'sp_trial_arch',
            accountId: null,
            status: 'ARCHIVED',
            archiveReasonType: 'TRIAL_EXPIRED',
            trialOwnerMonitorId: 'mon_1',
          })
        );

        await expectApiError(
          lifecycleService.reactivateProfile(
            { accountId: 'acc_mon_1', role: 'monitor' },
            'sp_trial_arch'
          ),
          403,
          'PROFILE_ACCESS_DENIED'
        );
        expect(studentProfileMapper.reactivateProfile).not.toHaveBeenCalled();
      });

      it('reactivateProfile rejects a monitor that does not own the trial profile with 403', async () => {
        studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
          buildProfileRecord({
            id: 'sp_trial_arch',
            accountId: null,
            status: 'ARCHIVED',
            archiveReasonType: 'TRIAL_EXPIRED',
            trialOwnerMonitorId: 'mon_1',
          })
        );

        await expectApiError(
          lifecycleService.reactivateProfile(
            { accountId: 'acc_mon_other', role: 'monitor', monitorProfileId: 'mon_other' },
            'sp_trial_arch'
          ),
          403,
          'PROFILE_ACCESS_DENIED'
        );
        expect(studentProfileMapper.reactivateProfile).not.toHaveBeenCalled();
      });

      it('reactivateProfile allows the owning monitor to reactivate the trial profile', async () => {
        studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
          buildProfileRecord({
            id: 'sp_trial_arch',
            accountId: null,
            status: 'ARCHIVED',
            archiveReasonType: 'TRIAL_EXPIRED',
            trialOwnerMonitorId: 'mon_1',
          })
        );
        studentProfileMapper.reactivateProfile.mockResolvedValueOnce(
          buildProfileRecord({
            id: 'sp_trial_arch',
            accountId: null,
            status: 'UNBOUND',
            reactivateCount: 1,
          })
        );

        const reactivated = await lifecycleService.reactivateProfile(
          { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
          'sp_trial_arch'
        );
        expect(reactivated.status).toBe('UNBOUND');
      });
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

    it('rejects an ARCHIVED profile on the legacy parent delete path with 409 DELETE_BLOCKED_ARCHIVED', async () => {
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_arch_legacy',
          accountId: 'acc_parent_1',
          status: 'ARCHIVED',
          archiveReasonType: 'OFFICIAL_PAUSED',
        })
      );

      await expectApiError(
        lifecycleService.softDeleteEmptyProfile('acc_parent_1', 'sp_arch_legacy'),
        409,
        'DELETE_BLOCKED_ARCHIVED'
      );

      // The archived guard runs before the history check and any delete side effects.
      expect(assetCheckPort.hasAnyHistory).not.toHaveBeenCalled();
      expect(studentProfileMapper.softDelete).not.toHaveBeenCalled();
      expect(propagationPort.onStudentArchivedOrDeleted).not.toHaveBeenCalled();
    });

    describe('softDeleteEmptyProfileForActor authorization matrix', () => {
      const ownOfficial = () =>
        buildProfileRecord({ id: 'sp_del_1', accountId: 'acc_parent_1', status: 'ACTIVE' });
      const ownTrial = () =>
        buildProfileRecord({
          id: 'sp_del_trial',
          accountId: null,
          status: 'UNBOUND',
          trialOwnerMonitorId: 'mon_1',
        });

      it('allows a parent to delete their own empty profile with unscoped soft delete + audit trail', async () => {
        studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(ownOfficial());

        const result = await lifecycleService.softDeleteEmptyProfileForActor(
          { accountId: 'acc_parent_1', role: 'parent' },
          'sp_del_1',
          'trace-del-parent'
        );

        expect(result).toEqual({ deleted: true });
        // Actor-aware path is authorized explicitly, so the delete is not account-scoped.
        expect(studentProfileMapper.softDelete).toHaveBeenCalledWith('sp_del_1', mockClient);
        expect(propagationPort.onStudentArchivedOrDeleted).toHaveBeenCalledWith(
          'sp_del_1',
          'acc_parent_1',
          mockClient
        );
        expect(statusLogMapper.append).toHaveBeenCalledWith(
          expect.objectContaining({
            studentProfileId: 'sp_del_1',
            triggerSource: 'SOFT_DELETE',
            actorAccountId: 'acc_parent_1',
          }),
          mockClient
        );
        expect(auditLogMapper.append).toHaveBeenCalledWith(
          expect.objectContaining({
            action: 'STUDENT_PROFILE_SOFT_DELETED',
            targetId: 'sp_del_1',
            actorAccountId: 'acc_parent_1',
          }),
          mockClient
        );
      });

      it('denies a parent deleting a foreign profile without side effects', async () => {
        studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
          buildProfileRecord({ id: 'sp_foreign', accountId: 'acc_other_parent' })
        );

        await expectApiError(
          lifecycleService.softDeleteEmptyProfileForActor(
            { accountId: 'acc_parent_1', role: 'parent' },
            'sp_foreign'
          ),
          403,
          'PROFILE_ACCESS_DENIED'
        );

        expect(studentProfileMapper.softDelete).not.toHaveBeenCalled();
        expect(statusLogMapper.append).not.toHaveBeenCalled();
        expect(auditLogMapper.append).not.toHaveBeenCalled();
        expect(propagationPort.onStudentArchivedOrDeleted).not.toHaveBeenCalled();
      });

      it('allows the owning monitor to delete their own UNBOUND trial profile', async () => {
        studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(ownTrial());

        const result = await lifecycleService.softDeleteEmptyProfileForActor(
          { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
          'sp_del_trial'
        );

        expect(result).toEqual({ deleted: true });
        expect(studentProfileMapper.softDelete).toHaveBeenCalledWith('sp_del_trial', mockClient);
        expect(auditLogMapper.append).toHaveBeenCalledWith(
          expect.objectContaining({ action: 'STUDENT_PROFILE_SOFT_DELETED' }),
          mockClient
        );
      });

      it('denies a monitor on a foreign trial, without monitorProfileId, or on an official profile', async () => {
        studentProfileMapper.findByIdForUpdate
          .mockResolvedValueOnce(
            buildProfileRecord({
              id: 'sp_trial_foreign',
              accountId: null,
              status: 'UNBOUND',
              trialOwnerMonitorId: 'mon_2',
            })
          )
          .mockResolvedValueOnce(ownTrial())
          .mockResolvedValueOnce(
            buildProfileRecord({
              id: 'sp_official',
              accountId: 'acc_parent_1',
              status: 'ACTIVE',
              trialOwnerMonitorId: 'mon_1',
            })
          );

        await expectApiError(
          lifecycleService.softDeleteEmptyProfileForActor(
            { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
            'sp_trial_foreign'
          ),
          403,
          'PROFILE_ACCESS_DENIED'
        );

        await expectApiError(
          lifecycleService.softDeleteEmptyProfileForActor(
            { accountId: 'acc_mon_1', role: 'monitor' },
            'sp_del_trial'
          ),
          403,
          'PROFILE_ACCESS_DENIED'
        );

        await expectApiError(
          lifecycleService.softDeleteEmptyProfileForActor(
            { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
            'sp_official'
          ),
          403,
          'PROFILE_ACCESS_DENIED'
        );

        expect(studentProfileMapper.softDelete).not.toHaveBeenCalled();
        expect(statusLogMapper.append).not.toHaveBeenCalled();
        expect(auditLogMapper.append).not.toHaveBeenCalled();
        expect(propagationPort.onStudentArchivedOrDeleted).not.toHaveBeenCalled();
      });

      it('allows an admin to delete any non-archived profile but rejects archived profiles with 409', async () => {
        studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
          buildProfileRecord({ id: 'sp_admin_del', accountId: 'acc_parent_1', status: 'ACTIVE' })
        );
        const result = await lifecycleService.softDeleteEmptyProfileForActor(
          { accountId: 'acc_admin_1', role: 'admin' },
          'sp_admin_del'
        );
        expect(result).toEqual({ deleted: true });
        expect(studentProfileMapper.softDelete).toHaveBeenCalledWith('sp_admin_del', mockClient);

        studentProfileMapper.softDelete.mockClear();
        statusLogMapper.append.mockClear();
        auditLogMapper.append.mockClear();
        propagationPort.onStudentArchivedOrDeleted.mockClear();

        studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
          buildProfileRecord({
            id: 'sp_archived',
            accountId: 'acc_parent_1',
            status: 'ARCHIVED',
            archiveReasonType: 'OFFICIAL_PAUSED',
          })
        );
        await expectApiError(
          lifecycleService.softDeleteEmptyProfileForActor(
            { accountId: 'acc_admin_1', role: 'admin' },
            'sp_archived'
          ),
          409,
          'DELETE_BLOCKED_ARCHIVED'
        );
        expect(studentProfileMapper.softDelete).not.toHaveBeenCalled();
        expect(statusLogMapper.append).not.toHaveBeenCalled();
        expect(auditLogMapper.append).not.toHaveBeenCalled();
        expect(propagationPort.onStudentArchivedOrDeleted).not.toHaveBeenCalled();
      });

      it('denies teachers before touching the DB', async () => {
        await expectApiError(
          lifecycleService.softDeleteEmptyProfileForActor(
            { accountId: 'acc_teacher_1', role: 'teacher' },
            'sp_del_1'
          ),
          403,
          'PROFILE_ACCESS_DENIED'
        );
        expect(studentProfileMapper.findByIdForUpdate).not.toHaveBeenCalled();
        expect(studentProfileMapper.softDelete).not.toHaveBeenCalled();
      });

      it('denies teachers with 403 before the fail-closed guard check', async () => {
        const failClosedService = new StudentLifecycleService({
          db: mockDb,
          studentProfileMapper,
          studentProfileStatusLogMapper: statusLogMapper,
          auditLogMapper,
          systemConfigService,
          studentAssetCheckPort: new FailClosedStudentAssetCheckStub(),
          studentArchivePropagationPort: propagationPort,
          logger: { warn: warnMock },
        });

        await expectApiError(
          failClosedService.softDeleteEmptyProfileForActor(
            { accountId: 'acc_teacher_1', role: 'teacher' },
            'sp_del_1'
          ),
          403,
          'PROFILE_ACCESS_DENIED'
        );
        expect(studentProfileMapper.findByIdForUpdate).not.toHaveBeenCalled();
        expect(studentProfileMapper.softDelete).not.toHaveBeenCalled();
      });

      it('rejects a parent-owned ARCHIVED profile with 409 DELETE_BLOCKED_ARCHIVED', async () => {
        studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
          buildProfileRecord({
            id: 'sp_parent_archived',
            accountId: 'acc_parent_1',
            status: 'ARCHIVED',
            archiveReasonType: 'OFFICIAL_PAUSED',
          })
        );

        await expectApiError(
          lifecycleService.softDeleteEmptyProfileForActor(
            { accountId: 'acc_parent_1', role: 'parent' },
            'sp_parent_archived'
          ),
          409,
          'DELETE_BLOCKED_ARCHIVED'
        );

        expect(studentProfileMapper.softDelete).not.toHaveBeenCalled();
        expect(statusLogMapper.append).not.toHaveBeenCalled();
        expect(auditLogMapper.append).not.toHaveBeenCalled();
        expect(propagationPort.onStudentArchivedOrDeleted).not.toHaveBeenCalled();
      });

      it('rejects an ARCHIVED trial profile for its monitor with 403 (UNBOUND ownership precedes archived check)', async () => {
        studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
          buildProfileRecord({
            id: 'sp_mon_archived',
            accountId: null,
            status: 'ARCHIVED',
            archiveReasonType: 'TRIAL_EXPIRED',
            trialOwnerMonitorId: 'mon_1',
          })
        );

        await expectApiError(
          lifecycleService.softDeleteEmptyProfileForActor(
            { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
            'sp_mon_archived'
          ),
          403,
          'PROFILE_ACCESS_DENIED'
        );

        expect(studentProfileMapper.softDelete).not.toHaveBeenCalled();
        expect(statusLogMapper.append).not.toHaveBeenCalled();
        expect(auditLogMapper.append).not.toHaveBeenCalled();
        expect(propagationPort.onStudentArchivedOrDeleted).not.toHaveBeenCalled();
      });

      it('blocks deletion with 409 DELETE_BLOCKED_HAS_HISTORY without side effects', async () => {
        studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(ownTrial());
        assetCheckPort.hasAnyHistory.mockResolvedValueOnce(true);

        await expectApiError(
          lifecycleService.softDeleteEmptyProfileForActor(
            { accountId: 'acc_mon_1', role: 'monitor', monitorProfileId: 'mon_1' },
            'sp_del_trial'
          ),
          409,
          'DELETE_BLOCKED_HAS_HISTORY'
        );

        expect(studentProfileMapper.softDelete).not.toHaveBeenCalled();
        expect(statusLogMapper.append).not.toHaveBeenCalled();
        expect(auditLogMapper.append).not.toHaveBeenCalled();
        expect(propagationPort.onStudentArchivedOrDeleted).not.toHaveBeenCalled();
      });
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
      expect(classStudentMapper.findLatestClassExitAtByStudentIds).toHaveBeenCalledWith([
        'sp_exp_1',
        'sp_fresh_1',
      ]);
      expect(classStudentMapper.hasActiveGroupClassMembership).toHaveBeenCalledWith(
        'sp_exp_1',
        mockClient
      );
    });

    it('pauses daily trial expiry when student has an active group class membership inside locked tx', async () => {
      const candidate = buildProfileRecord({
        id: 'sp_in_class',
        accountId: null,
        status: 'UNBOUND',
        createdAt: new Date('2026-10-01T00:00:00Z'),
      });
      studentProfileMapper.findUnboundTrialCandidatesForExpiry.mockResolvedValueOnce([candidate]);
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(candidate);
      classStudentMapper.hasActiveGroupClassMembership.mockResolvedValueOnce(true);

      const batchResult = await lifecycleService.runDailyTrialExpiryBatch(
        new Date('2026-11-20T02:30:00+08:00')
      );

      expect(batchResult).toEqual({
        skipped: false,
        archivedCount: 0,
        skippedActiveAssetsCount: 1,
      });
      expect(studentProfileMapper.archiveProfile).not.toHaveBeenCalled();
    });

    it('uses latestClassExitAt from batched query in 30-day expiry baseline calculation', async () => {
      const candidate = buildProfileRecord({
        id: 'sp_exited_recent',
        accountId: null,
        status: 'UNBOUND',
        createdAt: new Date('2026-09-01T00:00:00Z'),
      });
      studentProfileMapper.findUnboundTrialCandidatesForExpiry.mockResolvedValueOnce([candidate]);
      classStudentMapper.findLatestClassExitAtByStudentIds.mockResolvedValueOnce(
        new Map([['sp_exited_recent', new Date('2026-11-01T00:00:00Z')]])
      );

      // 2026-11-20 minus 2026-11-01 = 19 days <= 30 days -> NOT archived
      const batchResult = await lifecycleService.runDailyTrialExpiryBatch(
        new Date('2026-11-20T02:30:00+08:00')
      );

      expect(batchResult).toEqual({
        skipped: false,
        archivedCount: 0,
        skippedActiveAssetsCount: 0,
      });
      expect(studentProfileMapper.findByIdForUpdate).not.toHaveBeenCalled();
      expect(studentProfileMapper.archiveProfile).not.toHaveBeenCalled();
    });

    it('denies dynamic-association non-owner monitor (403) on archive, reactivate, soft-delete, and claimByEmail', async () => {
      // Dynamic-access monitor is NOT trialOwnerMonitorId
      studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValue(true);
      const nonOwnerMonitor = {
        accountId: 'acc_mon_dyn',
        role: 'monitor' as const,
        monitorProfileId: 'mon_dyn',
      };

      // 1. archiveProfile -> 403
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_trial_own',
          accountId: null,
          status: 'UNBOUND',
          trialOwnerMonitorId: 'mon_owner',
        })
      );
      await expectApiError(
        lifecycleService.archiveProfile(nonOwnerMonitor, 'sp_trial_own'),
        403,
        'PROFILE_ACCESS_DENIED'
      );

      // 2. reactivateProfile -> 403
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_trial_arch',
          accountId: null,
          status: 'ARCHIVED',
          archiveReasonType: 'TRIAL_EXPIRED',
          trialOwnerMonitorId: 'mon_owner',
        })
      );
      await expectApiError(
        lifecycleService.reactivateProfile(nonOwnerMonitor, 'sp_trial_arch'),
        403,
        'PROFILE_ACCESS_DENIED'
      );

      // 3. softDeleteEmptyProfileForActor -> 403
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_trial_own',
          accountId: null,
          status: 'UNBOUND',
          trialOwnerMonitorId: 'mon_owner',
        })
      );
      await expectApiError(
        lifecycleService.softDeleteEmptyProfileForActor(nonOwnerMonitor, 'sp_trial_own'),
        403,
        'PROFILE_ACCESS_DENIED'
      );

      // 4. TrialStudentService.claimByEmail -> 403
      const localTrialService = new TrialStudentService({
        db: mockDb,
        studentProfileMapper,
        studentProfileStatusLogMapper: statusLogMapper,
        auditLogMapper,
        studentClaimGuardMapper: {} as unknown as StudentClaimGuardMapper,
        staffAccountCheckPort: {
          checkEmailForTrialClaim: jest.fn().mockResolvedValue({
            exists: true,
            isForbiddenStaff: false,
            accountId: 'acc_parent_target',
            accountStatus: 'ACTIVE',
          }),
        } as unknown as StaffAccountCheckPort,
      });
      studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'sp_trial_own',
          accountId: null,
          status: 'UNBOUND',
          trialOwnerMonitorId: 'mon_owner',
        })
      );
      await expectApiError(
        localTrialService.claimByEmail(nonOwnerMonitor, 'sp_trial_own', 'parent@example.com'),
        403,
        'PROFILE_ACCESS_DENIED'
      );
    });
  });
});
