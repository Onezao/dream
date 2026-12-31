/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';
process.env.DB_URL = process.env.DB_URL || 'postgresql://localhost:5432/dream_test';

import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import type { DatabaseService } from '@topeetop/shared-core';
import {
  AuditLogMapper,
  FailClosedStudentAssetCheckStub,
  IdentityContextService,
  RoleResolutionSnapshot,
  StudentAssetCheckPort,
  StudentArchivePropagationPort,
  StudentLifecycleService,
  StudentProfileMapper,
  StudentProfileRecord,
  StudentProfileService,
  StudentProfileStatusLogMapper,
  TrialStudentService,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { StudentController } from '../src/controllers/StudentController.js';
import { resetConfigCache } from '../src/config/env.config.js';
import {
  resetIdentityContextService,
  setActiveAccountLookup,
  resetActiveAccountLookup,
} from '../src/middlewares/auth.middleware.js';

describe('M1A Student Profile Routes & Role Isolation', () => {
  let app: FastifyInstance;
  let mockIdentityService: jest.Mocked<IdentityContextService>;
  let mockProfileService: jest.Mocked<StudentProfileService>;
  let mockTrialService: jest.Mocked<TrialStudentService>;
  let lifecycleService: StudentLifecycleService;

  const parentSnapshot: RoleResolutionSnapshot = {
    accountId: 'accParent001',
    primaryRole: 'parent',
    effectiveRoles: ['parent'],
    adminAccount: null,
    monitorProfile: null,
    teacherProfile: null,
  };

  const monitorSnapshot: RoleResolutionSnapshot = {
    accountId: 'accMonitor01',
    primaryRole: 'monitor',
    effectiveRoles: ['monitor'],
    adminAccount: null,
    monitorProfile: { id: 'monProf00001', displayName: 'Monitor A', status: 'ACTIVE' },
    teacherProfile: null,
  };

  const teacherSnapshot: RoleResolutionSnapshot = {
    accountId: 'accTeacher01',
    primaryRole: 'teacher',
    effectiveRoles: ['teacher'],
    adminAccount: null,
    monitorProfile: null,
    teacherProfile: { id: 'tchProf00001', displayName: 'Teacher A', status: 'ACTIVE' },
  };

  const adminSnapshot: RoleResolutionSnapshot = {
    accountId: 'accAdmin0001',
    primaryRole: 'admin',
    effectiveRoles: ['admin'],
    adminAccount: { id: 'admAcc000001', displayName: 'Admin A', isPermanentPrimary: true },
    monitorProfile: null,
    teacherProfile: null,
  };

  const sampleParentDto = {
    id: 'stuProf00001',
    accountId: 'accParent001',
    status: 'ACTIVE' as const,
    archiveReasonType: null,
    realName: 'Zhang Xiaoming',
    englishName: 'Lucas',
    surnameInitial: 'Z',
    nicknameSuffix: '',
    age: 8,
    nickname: 'LucasZ8',
    gender: 'male' as const,
    birthDate: '2018-05-01',
    avatarKey: null,
    contactInfo: '13800138000',
    classinQrKey: 'private/dream/students/qr/202612/06/qr001.webp',
    preferredCourseTypeIds: ['ct001'],
    preferredScheduleSlots: [{ weekday: 6, startTime: '10:00', endTime: '15:00' }],
    studentNote: 'Prefers phonics games',
    noteVersion: 1,
    schedulePrefVersion: 1,
    claimedAt: null,
    archivedAt: null,
    reactivatedAt: null,
    reactivateCount: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };

  const sampleMonitorDto = {
    ...sampleParentDto,
    id: 'stuTrial0001',
    accountId: null,
    status: 'UNBOUND' as const,
    trialOwnerMonitorId: 'monProf00001',
    trialContact: 'wxid_12345678',
    lastTrialTsSettledAt: null,
    monitorAssociations: [],
  };

  const sampleTeacherDto = {
    id: 'stuProf00001',
    status: 'ACTIVE' as const,
    englishName: 'Lucas',
    surnameInitial: 'Z',
    age: 8,
    nickname: 'LucasZ8',
    gender: 'male' as const,
    avatarKey: null,
    preferredCourseTypeIds: ['ct001'],
    studentNote: 'Prefers phonics games',
    noteVersion: 1,
    completedCount: 2,
    totalCount: 4,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };

  const sampleLogDto = {
    id: 'log000000001',
    studentProfileId: 'stuTrial0001',
    fromStatus: null,
    toStatus: 'UNBOUND' as const,
    archiveReasonType: null,
    triggerSource: 'TRIAL_CREATE',
    actorAccountId: 'accMonitor01',
    reason: null,
    metadata: {},
    traceId: 'trace-1',
    createdAt: '2026-12-01T00:00:00.000Z',
  };

  beforeAll(async () => {
    resetConfigCache();
    resetIdentityContextService();

    mockIdentityService = {
      resolveRolesFromCache: jest.fn(async (accountId: string) => {
        if (accountId === 'accParent001') return parentSnapshot;
        if (accountId === 'accMonitor01') return monitorSnapshot;
        if (accountId === 'accTeacher01') return teacherSnapshot;
        if (accountId === 'accAdmin0001') return adminSnapshot;
        return parentSnapshot;
      }),
      resolveContext: jest.fn(),
      updatePreferences: jest.fn(),
      invalidateRoleDirectoryCache: jest.fn(),
      verifyPermanentMasterAdminFromDb: jest.fn(),
    } as unknown as jest.Mocked<IdentityContextService>;

    mockProfileService = {
      listByRole: jest.fn(),
      checkNicknameAvailability: jest.fn(),
      assertCanAccessProfile: jest.fn(),
      createOfficialProfile: jest.fn(),
      updateOfficialProfile: jest.fn(),
      updateProfileByStaff: jest.fn(),
      updateCanonicalNicknameByStaff: jest.fn(),
      updateStudentNote: jest.fn(),
      updateSchedulePrefs: jest.fn(),
      getDrawerDto: jest.fn(),
    } as unknown as jest.Mocked<StudentProfileService>;

    mockTrialService = {
      createTrialProfile: jest.fn(),
      claimByEmail: jest.fn(),
      previewSelfClaim: jest.fn(),
      confirmSelfClaim: jest.fn(),
      reassignTrialOwner: jest.fn(),
      listAdminTrialSegments: jest.fn(),
    } as unknown as jest.Mocked<TrialStudentService>;

    lifecycleService = new StudentLifecycleService({
      studentAssetCheckPort: new FailClosedStudentAssetCheckStub(),
    });

    app = await buildApp({
      identityService: mockIdentityService,
      studentProfileService: mockProfileService,
      trialStudentService: mockTrialService,
      studentLifecycleService: lifecycleService,
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
    });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    setActiveAccountLookup(async (id) => ({
      id,
      email: `${id}@topee.top`,
      nickname: null,
      emailConfirmedAt: new Date('2026-01-01T00:00:00.000Z'),
      bannedUntil: null,
      lockedUntil: null,
      deletedAt: null,
      accountStatus: 'ACTIVE',
    }));
  });

  afterAll(async () => {
    resetActiveAccountLookup();
    await app.close();
  });

  function authHeaders(accountId: string) {
    return {
      authorization: 'Bearer mock-access-token',
      'x-account-id': accountId,
    };
  }

  describe('Role Isolation & Projection', () => {
    it('denies parent and teacher access to /logs endpoints (404 no route exposed)', async () => {
      const parentRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/parent/student-profiles/stuProf00001/logs',
        headers: authHeaders('accParent001'),
      });
      expect(parentRes.statusCode).toBe(404);

      const teacherRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/teacher/student-profiles/stuProf00001/logs',
        headers: authHeaders('accTeacher01'),
      });
      expect(teacherRes.statusCode).toBe(404);
    });

    it('denies parent access to monitor and admin trial endpoints with 403 FORBIDDEN', async () => {
      const resMonitor = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/monitor/trial-students',
        headers: authHeaders('accParent001'),
      });
      expect(resMonitor.statusCode).toBe(403);
      expect(resMonitor.json().code).toBe('FORBIDDEN');

      const resAdmin = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/trial-students',
        headers: authHeaders('accParent001'),
      });
      expect(resAdmin.statusCode).toBe(403);
      expect(resAdmin.json().code).toBe('FORBIDDEN');
    });

    it('teacher drawer and list strip realName, contactInfo, classinQrKey, trialContact, and statusLogs', async () => {
      mockProfileService.getDrawerDto.mockResolvedValueOnce({
        profile: sampleTeacherDto,
        statusLogs: [],
      });
      mockProfileService.listByRole.mockResolvedValueOnce([sampleTeacherDto]);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/teacher/student-profiles/stuProf00001/drawer',
        headers: authHeaders('accTeacher01'),
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.data.profile.nickname).toBe('LucasZ8');
      expect(body.data.profile.realName).toBeUndefined();
      expect(body.data.profile.contactInfo).toBeUndefined();
      expect(body.data.profile.classinQrKey).toBeUndefined();
      expect(body.data.profile.trialContact).toBeUndefined();
      expect(body.data.statusLogs).toEqual([]);

      const listRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/teacher/students',
        headers: authHeaders('accTeacher01'),
      });
      expect(listRes.statusCode).toBe(200);
      const listItem = listRes.json().data[0];
      expect(listItem.nickname).toBe('LucasZ8');
      expect(listItem.contactInfo).toBeUndefined();
      expect(listItem.classinQrKey).toBeUndefined();
      expect(listItem.realName).toBeUndefined();
    });

    it('monitor can access student logs', async () => {
      mockProfileService.getDrawerDto.mockResolvedValueOnce({
        profile: sampleMonitorDto,
        statusLogs: [sampleLogDto],
      });

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/monitor/student-profiles/stuTrial0001/logs',
        headers: authHeaders('accMonitor01'),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data).toHaveLength(1);
      expect(res.json().data[0].triggerSource).toBe('TRIAL_CREATE');
    });
  });

  describe('Fail-Closed Asset Guard & Rate Limiting', () => {
    it('returns 503 GUARD_NOT_READY on archive and delete while asset guard is stubbed', async () => {
      const archiveRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/parent/student-profiles/stuProf00001/archive',
        headers: authHeaders('accParent001'),
      });
      expect(archiveRes.statusCode).toBe(503);
      expect(archiveRes.json().code).toBe('GUARD_NOT_READY');

      const deleteRes = await app.inject({
        method: 'DELETE',
        url: '/api/dream/v1/parent/student-profiles/stuProf00001',
        headers: authHeaders('accParent001'),
      });
      expect(deleteRes.statusCode).toBe(503);
      expect(deleteRes.json().code).toBe('GUARD_NOT_READY');
    });

    it('returns 429 CLAIM_RATE_LIMITED when self-claim exceeds rate limit', async () => {
      mockTrialService.previewSelfClaim.mockRejectedValueOnce(
        new ApiError('Too many failed claim attempts', 429, 'CLAIM_RATE_LIMITED')
      );

      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/parent/student-profiles/claim/preview',
        headers: authHeaders('accParent001'),
        payload: {
          nickname: 'LucasZ8',
          contactLast4: '5678',
        },
      });

      expect(res.statusCode).toBe(429);
      expect(res.json().code).toBe('CLAIM_RATE_LIMITED');
    });
  });

  describe('Valid CRUD & Claim Flows', () => {
    it('lists parent students with includeArchived query', async () => {
      mockProfileService.listByRole.mockResolvedValueOnce([sampleParentDto]);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/parent/student-profiles?includeArchived=true',
        headers: authHeaders('accParent001'),
      });

      expect(res.statusCode).toBe(200);
      expect(mockProfileService.listByRole).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: 'accParent001', role: 'parent' }),
        { includeArchivedPaused: true }
      );
      expect(res.json().data).toHaveLength(1);
    });

    it('separates /monitor/students (dynamic list) from /monitor/trial-students (trialOnly: true) and routes /admin/students', async () => {
      mockProfileService.listByRole
        .mockResolvedValueOnce([sampleParentDto])
        .mockResolvedValueOnce([sampleMonitorDto])
        .mockResolvedValueOnce([sampleParentDto]);

      const monitorStudentsRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/monitor/students',
        headers: authHeaders('accMonitor01'),
      });
      expect(monitorStudentsRes.statusCode).toBe(200);
      expect(mockProfileService.listByRole).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          accountId: 'accMonitor01',
          role: 'monitor',
          monitorProfileId: 'monProf00001',
        })
      );

      const monitorTrialRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/monitor/trial-students',
        headers: authHeaders('accMonitor01'),
      });
      expect(monitorTrialRes.statusCode).toBe(200);
      expect(mockProfileService.listByRole).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          accountId: 'accMonitor01',
          role: 'monitor',
          monitorProfileId: 'monProf00001',
        }),
        { trialOnly: true }
      );

      const adminStudentsRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/students',
        headers: authHeaders('accAdmin0001'),
      });
      expect(adminStudentsRes.statusCode).toBe(200);
      expect(mockProfileService.listByRole).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({
          accountId: 'accAdmin0001',
          role: 'admin',
        })
      );
    });

    it('creates and updates an official parent student profile with required contactInfo and optional classinQrKey', async () => {
      mockProfileService.createOfficialProfile.mockResolvedValueOnce(sampleParentDto);
      mockProfileService.updateOfficialProfile.mockResolvedValueOnce({
        ...sampleParentDto,
        age: 9,
      });

      const invalidCreateRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/parent/student-profiles',
        headers: authHeaders('accParent001'),
        payload: {
          realName: 'Zhang Xiaoming',
          englishName: 'Lucas',
          surnameInitial: 'Z',
          age: 8,
          gender: 'male',
        },
      });
      expect(invalidCreateRes.statusCode).toBe(400);
      expect(invalidCreateRes.json().code).toBe('VALIDATION_ERROR');
      expect(mockProfileService.createOfficialProfile).not.toHaveBeenCalled();

      const createRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/parent/student-profiles',
        headers: authHeaders('accParent001'),
        payload: {
          realName: 'Zhang Xiaoming',
          englishName: 'Lucas',
          surnameInitial: 'Z',
          age: 8,
          gender: 'male',
          contactInfo: '13800138000',
          classinQrKey: 'private/dream/students/qr/202612/06/qr001.webp',
        },
      });
      expect(createRes.statusCode).toBe(201);
      expect(createRes.json().data.nickname).toBe('LucasZ8');
      expect(createRes.json().data.contactInfo).toBe('13800138000');
      expect(createRes.json().data.classinQrKey).toBe(
        'private/dream/students/qr/202612/06/qr001.webp'
      );

      const updateRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/parent/student-profiles/stuProf00001',
        headers: authHeaders('accParent001'),
        payload: { age: 9 },
      });
      expect(updateRes.statusCode).toBe(200);
      expect(updateRes.json().data.age).toBe(9);
    });

    it('supports PATCH /monitor/student-profiles/:id and PATCH /admin/student-profiles/:id', async () => {
      mockProfileService.updateProfileByStaff.mockResolvedValueOnce({
        ...sampleMonitorDto,
        contactInfo: 'wx_monitor_updated',
        classinQrKey: 'private/dream/students/qr/202612/06/qr_mon.webp',
      });
      mockProfileService.updateProfileByStaff.mockResolvedValueOnce({
        ...sampleMonitorDto,
        id: 'stuProf00001',
        status: 'ACTIVE',
        realName: 'Admin Updated',
        contactInfo: '13900001111',
      });

      const forbiddenParentRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/monitor/student-profiles/stuTrial0001',
        headers: authHeaders('accParent001'),
        payload: { contactInfo: '13900001111' },
      });
      expect(forbiddenParentRes.statusCode).toBe(403);
      expect(forbiddenParentRes.json().code).toBe('FORBIDDEN');

      const monitorRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/monitor/student-profiles/stuTrial0001',
        headers: authHeaders('accMonitor01'),
        payload: {
          contactInfo: 'wx_monitor_updated',
          classinQrKey: 'private/dream/students/qr/202612/06/qr_mon.webp',
        },
      });
      expect(monitorRes.statusCode).toBe(200);
      expect(monitorRes.json().data.contactInfo).toBe('wx_monitor_updated');
      expect(mockProfileService.updateProfileByStaff).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: 'accMonitor01',
          role: 'monitor',
          monitorProfileId: 'monProf00001',
        }),
        'stuTrial0001',
        {
          contactInfo: 'wx_monitor_updated',
          classinQrKey: 'private/dream/students/qr/202612/06/qr_mon.webp',
        },
        expect.any(String)
      );

      const adminRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/admin/student-profiles/stuProf00001',
        headers: authHeaders('accAdmin0001'),
        payload: {
          realName: 'Admin Updated',
          contactInfo: '13900001111',
        },
      });
      expect(adminRes.statusCode).toBe(200);
      expect(adminRes.json().data.realName).toBe('Admin Updated');
      expect(adminRes.json().data.contactInfo).toBe('13900001111');
    });

    it('checks canonical nickname availability', async () => {
      mockProfileService.checkNicknameAvailability.mockResolvedValueOnce({
        nickname: 'LucasZ8',
        available: false,
        suggestions: ['LucasZa8', 'LucasZb8', 'LucasZc8'],
      });

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/parent/nicknames/availability?nickname=LucasZ8',
        headers: authHeaders('accParent001'),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data.available).toBe(false);
      expect(res.json().data.suggestions).toEqual(['LucasZa8', 'LucasZb8', 'LucasZc8']);
    });

    it('previews and confirms parent self-claim', async () => {
      mockTrialService.previewSelfClaim.mockResolvedValueOnce({
        profileId: 'stuTrial0001',
        nickname: 'LucasZ8',
        age: 8,
        gender: 'male',
      });
      mockTrialService.confirmSelfClaim.mockResolvedValueOnce({
        ...sampleParentDto,
        status: 'ACTIVE',
      });

      const previewRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/parent/student-profiles/claim/preview',
        headers: authHeaders('accParent001'),
        payload: { nickname: 'LucasZ8', contactLast4: '5678' },
      });
      expect(previewRes.statusCode).toBe(200);
      expect(previewRes.json().data.profileId).toBe('stuTrial0001');

      const confirmRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/parent/student-profiles/claim',
        headers: authHeaders('accParent001'),
        payload: { nickname: 'LucasZ8', contactLast4: '5678' },
      });
      expect(confirmRes.statusCode).toBe(200);
      expect(confirmRes.json().data.status).toBe('ACTIVE');
    });

    it('creates trial student and claims by email for monitor and lists 4-segment tabs for admin', async () => {
      mockTrialService.createTrialProfile.mockResolvedValueOnce(sampleMonitorDto);
      mockTrialService.claimByEmail.mockResolvedValueOnce({
        ...sampleMonitorDto,
        accountId: 'accParent001',
        status: 'ACTIVE',
      });
      mockTrialService.listAdminTrialSegments.mockResolvedValueOnce({
        pendingClaim: [sampleMonitorDto],
        inTrial: [],
        converted: [],
        archived: [],
      });

      const createTrialRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/monitor/trial-students',
        headers: authHeaders('accMonitor01'),
        payload: {
          mode: 'quick',
          canonicalNickname: 'LucasZ8',
          trialContact: 'wxid_12345678',
        },
      });
      expect(createTrialRes.statusCode).toBe(201);

      const claimRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/monitor/student-profiles/stuTrial0001/claim-by-email',
        headers: authHeaders('accMonitor01'),
        payload: { email: 'parent@example.com' },
      });
      expect(claimRes.statusCode).toBe(200);
      expect(claimRes.json().data.accountId).toBe('accParent001');

      const adminSegmentsRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/trial-students',
        headers: authHeaders('accAdmin0001'),
      });
      expect(adminSegmentsRes.statusCode).toBe(200);
      expect(adminSegmentsRes.json().data.pendingClaim).toHaveLength(1);
    });

    it('updates student note with optimistic lock', async () => {
      mockProfileService.updateStudentNote.mockResolvedValueOnce({
        ...sampleParentDto,
        studentNote: 'Updated note',
        noteVersion: 2,
      });

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/parent/student-profiles/stuProf00001/note',
        headers: authHeaders('accParent001'),
        payload: {
          studentNote: 'Updated note',
          noteVersion: 1,
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.noteVersion).toBe(2);
    });
  });

  describe('StudentController & Teacher Projection Wiring', () => {
    it('constructs StudentController with default deps and strips contactInfo and classinQrKey from teacher drawer response', async () => {
      const mockStudentMapper = {
        findById: jest.fn().mockResolvedValueOnce({
          id: 'stuProf00001',
          accountId: 'accParent001',
          status: 'ACTIVE',
          archiveReasonType: null,
          realName: 'Zhang Xiaoming',
          englishName: 'Lucas',
          surnameInitial: 'Z',
          nicknameSuffix: '',
          age: 8,
          nickname: 'LucasZ8',
          gender: 'male',
          birthDate: '2018-05-01',
          avatarKey: null,
          contactInfo: '13800138000',
          classinQrKey: 'private/dream/students/qr/202612/06/qr001.webp',
          preferredCourseTypeIds: ['ct001'],
          preferredScheduleSlots: [{ weekday: 6, startTime: '10:00', endTime: '15:00' }],
          studentNote: 'Prefers phonics games',
          noteVersion: 1,
          schedulePrefVersion: 1,
          trialOwnerMonitorId: null,
          trialContact: null,
          lastTrialTsSettledAt: null,
          claimedAt: null,
          archivedAt: null,
          reactivatedAt: null,
          reactivateCount: 0,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
          deletedAt: null,
        } as unknown as StudentProfileRecord),
      } as unknown as jest.Mocked<StudentProfileMapper>;

      const realProfileService = new StudentProfileService({
        studentProfileMapper: mockStudentMapper,
        teacherStudentAccessPort: {
          hasActiveStudentAccess: jest.fn().mockResolvedValueOnce(true),
        },
      });

      const controller = new StudentController({
        studentProfileService: realProfileService,
      });
      expect(controller).toBeInstanceOf(StudentController);

      const defaultController = new StudentController();
      expect(defaultController).toBeInstanceOf(StudentController);

      const wiredApp = await buildApp({
        identityService: mockIdentityService,
        studentProfileService: realProfileService,
        trialStudentService: mockTrialService,
        studentLifecycleService: lifecycleService,
        skipDbInit: true,
        mountAuthPlugin: false,
        mountNotificationPlugin: false,
      });

      try {
        const res = await wiredApp.inject({
          method: 'GET',
          url: '/api/dream/v1/teacher/student-profiles/stuProf00001/drawer',
          headers: authHeaders('accTeacher01'),
        });

        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(body.data.profile.nickname).toBe('LucasZ8');
        expect(body.data.profile.contactInfo).toBeUndefined();
        expect(body.data.profile.classinQrKey).toBeUndefined();
        expect(body.data.profile.realName).toBeUndefined();
        expect(body.data.statusLogs).toEqual([]);
      } finally {
        await wiredApp.close();
      }
    });
  });

  describe('Schedule Preferences & Actor-Aware Soft Delete', () => {
    function buildProfileRecord(
      overrides: Partial<StudentProfileRecord> = {}
    ): StudentProfileRecord {
      return {
        id: 'stuProf00001',
        accountId: 'accParent001',
        status: 'ACTIVE',
        realName: 'Zhang Xiaoming',
        englishName: 'Lucas',
        surnameInitial: 'Z',
        nicknameSuffix: '',
        age: 8,
        nickname: 'LucasZ8',
        gender: 'male',
        birthDate: '2018-05-01',
        avatarKey: null,
        preferredCourseTypeIds: ['ct001'],
        archiveReasonType: null,
        preferredScheduleSlots: [{ weekday: 6, startTime: '10:00', endTime: '15:00' }],
        studentNote: 'Prefers phonics games',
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
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        deletedAt: null,
        ...overrides,
      };
    }

    function createWiredLifecycleHarness() {
      const mockClient = {
        query: jest.fn(),
        release: jest.fn(),
      } as unknown as PoolClient;
      const mockDb = {
        executeTx: jest.fn(async (fn: (client: PoolClient) => Promise<unknown>) =>
          fn(mockClient)
        ),
      } as unknown as jest.Mocked<DatabaseService>;
      const studentProfileMapper = {
        findByIdForUpdate: jest.fn(),
        softDelete: jest.fn().mockResolvedValue(true),
      } as unknown as jest.Mocked<StudentProfileMapper>;
      const statusLogMapper = {
        append: jest.fn().mockResolvedValue({ id: 'slog_001' }),
      } as unknown as jest.Mocked<StudentProfileStatusLogMapper>;
      const auditLogMapper = {
        append: jest.fn().mockResolvedValue({ id: 'alog_001' }),
      } as unknown as jest.Mocked<AuditLogMapper>;
      const assetCheckPort = {
        isReady: jest.fn().mockReturnValue(true),
        getBlockingAssetCounts: jest.fn(),
        hasAnyHistory: jest.fn().mockResolvedValue(false),
      } as unknown as jest.Mocked<StudentAssetCheckPort>;
      const propagationPort: jest.Mocked<StudentArchivePropagationPort> = {
        onStudentArchivedOrDeleted: jest.fn().mockResolvedValue(undefined),
      };

      const lifecycle = new StudentLifecycleService({
        db: mockDb,
        studentProfileMapper,
        studentProfileStatusLogMapper: statusLogMapper,
        auditLogMapper,
        studentAssetCheckPort: assetCheckPort,
        studentArchivePropagationPort: propagationPort,
        logger: { warn: jest.fn() },
      });

      return {
        lifecycle,
        mockClient,
        studentProfileMapper,
        statusLogMapper,
        auditLogMapper,
        assetCheckPort,
        propagationPort,
      };
    }

    async function buildLifecycleApp(lifecycle: StudentLifecycleService) {
      return buildApp({
        identityService: mockIdentityService,
        studentProfileService: mockProfileService,
        trialStudentService: mockTrialService,
        studentLifecycleService: lifecycle,
        skipDbInit: true,
        mountAuthPlugin: false,
        mountNotificationPlugin: false,
      });
    }

    it('PATCH /parent/student-profiles/:id/schedule-preferences returns 200 { data } and forwards actor/body', async () => {
      mockProfileService.updateSchedulePrefs.mockResolvedValueOnce({
        ...sampleParentDto,
        schedulePrefVersion: 2,
        preferredScheduleSlots: [{ weekday: 7, startTime: '18:00', endTime: '24:00' }],
      });

      const payload = {
        preferredScheduleSlots: [{ dayOfWeek: 7, period: 'EVENING_18_24' }],
        schedulePrefVersion: 1,
      };
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/parent/student-profiles/stuProf00001/schedule-preferences',
        headers: authHeaders('accParent001'),
        payload,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data.schedulePrefVersion).toBe(2);
      expect(res.json().data.preferredScheduleSlots).toEqual([
        { weekday: 7, startTime: '18:00', endTime: '24:00' },
      ]);
      expect(mockProfileService.updateSchedulePrefs).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: 'accParent001', role: 'parent' }),
        'stuProf00001',
        payload,
        expect.any(String)
      );
    });

    it('mounts PATCH schedule-preferences for monitor and admin but not teacher', async () => {
      mockProfileService.updateSchedulePrefs.mockResolvedValue({
        ...sampleMonitorDto,
        schedulePrefVersion: 2,
      });

      const payload = {
        preferredScheduleSlots: [{ dayOfWeek: 6, period: 'MORNING_06_11' }],
        schedulePrefVersion: 1,
      };

      const monitorRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/monitor/student-profiles/stuTrial0001/schedule-preferences',
        headers: authHeaders('accMonitor01'),
        payload,
      });
      expect(monitorRes.statusCode).toBe(200);
      expect(mockProfileService.updateSchedulePrefs).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: 'accMonitor01',
          role: 'monitor',
          monitorProfileId: 'monProf00001',
        }),
        'stuTrial0001',
        payload,
        expect.any(String)
      );

      const adminRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/admin/student-profiles/stuProf00001/schedule-preferences',
        headers: authHeaders('accAdmin0001'),
        payload,
      });
      expect(adminRes.statusCode).toBe(200);

      const teacherRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/teacher/student-profiles/stuProf00001/schedule-preferences',
        headers: authHeaders('accTeacher01'),
        payload,
      });
      expect(teacherRes.statusCode).toBe(404);
    });

    it('rejects a parent from monitor/admin schedule-preferences paths with 403 FORBIDDEN', async () => {
      mockProfileService.updateSchedulePrefs.mockClear();

      const payload = {
        preferredScheduleSlots: [{ dayOfWeek: 6, period: 'MORNING_06_11' }],
        schedulePrefVersion: 1,
      };

      const monitorRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/monitor/student-profiles/stuTrial0001/schedule-preferences',
        headers: authHeaders('accParent001'),
        payload,
      });
      expect(monitorRes.statusCode).toBe(403);
      expect(monitorRes.json().code).toBe('FORBIDDEN');

      const adminRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/admin/student-profiles/stuProf00001/schedule-preferences',
        headers: authHeaders('accParent001'),
        payload,
      });
      expect(adminRes.statusCode).toBe(403);
      expect(adminRes.json().code).toBe('FORBIDDEN');
      expect(mockProfileService.updateSchedulePrefs).not.toHaveBeenCalled();
    });

    it('returns 400 VALIDATION_ERROR for malformed schedule preferences and does not call the service', async () => {
      mockProfileService.updateSchedulePrefs.mockClear();

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/parent/student-profiles/stuProf00001/schedule-preferences',
        headers: authHeaders('accParent001'),
        payload: { preferredScheduleSlots: [] },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('VALIDATION_ERROR');
      expect(mockProfileService.updateSchedulePrefs).not.toHaveBeenCalled();
    });

    it('surfaces 409 STALE_DATA_CONFLICT from the schedule preferences service', async () => {
      mockProfileService.updateSchedulePrefs.mockRejectedValueOnce(
        new ApiError('Stale schedule preferences', 409, 'STALE_DATA_CONFLICT')
      );

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/parent/student-profiles/stuProf00001/schedule-preferences',
        headers: authHeaders('accParent001'),
        payload: {
          preferredScheduleSlots: [{ dayOfWeek: 7, period: 'EVENING_18_24' }],
          schedulePrefVersion: 3,
        },
      });

      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe('STALE_DATA_CONFLICT');
    });

    it('DELETE /monitor/student-profiles/:id returns 204 for the owning monitor and writes the audit trail', async () => {
      const harness = createWiredLifecycleHarness();
      harness.studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'stuTrial0001',
          accountId: null,
          status: 'UNBOUND',
          trialOwnerMonitorId: 'monProf00001',
        })
      );
      const wiredApp = await buildLifecycleApp(harness.lifecycle);

      try {
        const res = await wiredApp.inject({
          method: 'DELETE',
          url: '/api/dream/v1/monitor/student-profiles/stuTrial0001',
          headers: authHeaders('accMonitor01'),
        });

        expect(res.statusCode).toBe(204);
        expect(harness.studentProfileMapper.softDelete).toHaveBeenCalledWith(
          'stuTrial0001',
          harness.mockClient
        );
        expect(harness.statusLogMapper.append).toHaveBeenCalledWith(
          expect.objectContaining({ triggerSource: 'SOFT_DELETE' }),
          harness.mockClient
        );
        expect(harness.auditLogMapper.append).toHaveBeenCalledWith(
          expect.objectContaining({ action: 'STUDENT_PROFILE_SOFT_DELETED' }),
          harness.mockClient
        );
      } finally {
        await wiredApp.close();
      }
    });

    it('DELETE /monitor/student-profiles/:id returns 403 for a foreign trial profile with no side effects', async () => {
      const harness = createWiredLifecycleHarness();
      harness.studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'stuTrialForeign',
          accountId: null,
          status: 'UNBOUND',
          trialOwnerMonitorId: 'monProfOther',
        })
      );
      const wiredApp = await buildLifecycleApp(harness.lifecycle);

      try {
        const res = await wiredApp.inject({
          method: 'DELETE',
          url: '/api/dream/v1/monitor/student-profiles/stuTrialForeign',
          headers: authHeaders('accMonitor01'),
        });

        expect(res.statusCode).toBe(403);
        expect(res.json().code).toBe('PROFILE_ACCESS_DENIED');
        expect(harness.studentProfileMapper.softDelete).not.toHaveBeenCalled();
        expect(harness.statusLogMapper.append).not.toHaveBeenCalled();
        expect(harness.auditLogMapper.append).not.toHaveBeenCalled();
        expect(harness.propagationPort.onStudentArchivedOrDeleted).not.toHaveBeenCalled();
      } finally {
        await wiredApp.close();
      }
    });

    it('DELETE /admin/student-profiles/:id returns 204 for a non-archived profile and 409 for archived', async () => {
      const harness = createWiredLifecycleHarness();
      harness.studentProfileMapper.findByIdForUpdate
        .mockResolvedValueOnce(
          buildProfileRecord({ id: 'stuAdminDel', status: 'ACTIVE', accountId: 'accParent001' })
        )
        .mockResolvedValueOnce(
          buildProfileRecord({
            id: 'stuArchived',
            status: 'ARCHIVED',
            accountId: 'accParent001',
            archiveReasonType: 'OFFICIAL_PAUSED',
          })
        );
      const wiredApp = await buildLifecycleApp(harness.lifecycle);

      try {
        const okRes = await wiredApp.inject({
          method: 'DELETE',
          url: '/api/dream/v1/admin/student-profiles/stuAdminDel',
          headers: authHeaders('accAdmin0001'),
        });
        expect(okRes.statusCode).toBe(204);
        expect(harness.studentProfileMapper.softDelete).toHaveBeenCalledWith(
          'stuAdminDel',
          harness.mockClient
        );

        const archivedRes = await wiredApp.inject({
          method: 'DELETE',
          url: '/api/dream/v1/admin/student-profiles/stuArchived',
          headers: authHeaders('accAdmin0001'),
        });
        expect(archivedRes.statusCode).toBe(409);
        expect(archivedRes.json().code).toBe('DELETE_BLOCKED_ARCHIVED');
      } finally {
        await wiredApp.close();
      }
    });

    it('DELETE /monitor/student-profiles/:id returns 409 DELETE_BLOCKED_HAS_HISTORY without side effects', async () => {
      const harness = createWiredLifecycleHarness();
      harness.studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
        buildProfileRecord({
          id: 'stuTrialHistory',
          accountId: null,
          status: 'UNBOUND',
          trialOwnerMonitorId: 'monProf00001',
        })
      );
      harness.assetCheckPort.hasAnyHistory.mockResolvedValueOnce(true);
      const wiredApp = await buildLifecycleApp(harness.lifecycle);

      try {
        const res = await wiredApp.inject({
          method: 'DELETE',
          url: '/api/dream/v1/monitor/student-profiles/stuTrialHistory',
          headers: authHeaders('accMonitor01'),
        });

        expect(res.statusCode).toBe(409);
        expect(res.json().code).toBe('DELETE_BLOCKED_HAS_HISTORY');
        expect(harness.studentProfileMapper.softDelete).not.toHaveBeenCalled();
        expect(harness.statusLogMapper.append).not.toHaveBeenCalled();
        expect(harness.auditLogMapper.append).not.toHaveBeenCalled();
      } finally {
        await wiredApp.close();
      }
    });

    it('does not mount DELETE for teacher and returns 503 GUARD_NOT_READY when the asset guard is fail-closed', async () => {
      const teacherRes = await app.inject({
        method: 'DELETE',
        url: '/api/dream/v1/teacher/student-profiles/stuProf00001',
        headers: authHeaders('accTeacher01'),
      });
      expect(teacherRes.statusCode).toBe(404);

      const monitorRes = await app.inject({
        method: 'DELETE',
        url: '/api/dream/v1/monitor/student-profiles/stuTrial0001',
        headers: authHeaders('accMonitor01'),
      });
      expect(monitorRes.statusCode).toBe(503);
      expect(monitorRes.json().code).toBe('GUARD_NOT_READY');
    });

    it('denies non-owner monitor high-risk actions (claim-by-email, archive, reactivate, delete) on UNBOUND student with 403', async () => {
      const harness = createWiredLifecycleHarness();
      harness.studentProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildProfileRecord({
          id: 'stuTrialOther',
          accountId: null,
          status: 'UNBOUND',
          trialOwnerMonitorId: 'monOwner0009',
        })
      );
      mockTrialService.claimByEmail.mockRejectedValueOnce(
        new ApiError('Only owning monitor or admin can claim trial student', 403, 'PROFILE_ACCESS_DENIED')
      );
      const wiredApp = await buildLifecycleApp(harness.lifecycle);

      try {
        const claimRes = await app.inject({
          method: 'POST',
          url: '/api/dream/v1/monitor/student-profiles/stuTrialOther/claim-by-email',
          headers: authHeaders('accMonitor01'),
          payload: { email: 'parent@example.com' },
        });
        expect(claimRes.statusCode).toBe(403);

        const archiveRes = await wiredApp.inject({
          method: 'POST',
          url: '/api/dream/v1/monitor/student-profiles/stuTrialOther/archive',
          headers: authHeaders('accMonitor01'),
        });
        expect(archiveRes.statusCode).toBe(403);

        const deleteRes = await wiredApp.inject({
          method: 'DELETE',
          url: '/api/dream/v1/monitor/student-profiles/stuTrialOther',
          headers: authHeaders('accMonitor01'),
        });
        expect(deleteRes.statusCode).toBe(403);

        harness.studentProfileMapper.findByIdForUpdate.mockResolvedValueOnce(
          buildProfileRecord({
            id: 'stuTrialOther',
            accountId: null,
            status: 'ARCHIVED',
            archiveReasonType: 'TRIAL_EXPIRED',
            trialOwnerMonitorId: 'monOwner0009',
          })
        );
        const reactivateRes = await wiredApp.inject({
          method: 'POST',
          url: '/api/dream/v1/monitor/student-profiles/stuTrialOther/reactivate',
          headers: authHeaders('accMonitor01'),
        });
        expect(reactivateRes.statusCode).toBe(403);
      } finally {
        await wiredApp.close();
      }
    });
  });

  describe('Controlled Canonical Nickname Editing & Availability excludeProfileId', () => {
    it('PATCH /admin/student-profiles/:id/nickname returns 200 and forwards to service', async () => {
      mockProfileService.updateCanonicalNicknameByStaff.mockResolvedValueOnce({
        ...sampleMonitorDto,
        id: 'stuProf00001',
        accountId: 'accParent001',
        status: 'ACTIVE',
        nickname: 'LeoW9',
        englishName: 'Leo',
        surnameInitial: 'W',
        age: 9,
      });

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/admin/student-profiles/stuProf00001/nickname',
        headers: authHeaders('accAdmin0001'),
        payload: { nickname: 'LeoW9' },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data.nickname).toBe('LeoW9');
      expect(mockProfileService.updateCanonicalNicknameByStaff).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: 'accAdmin0001',
          role: 'admin',
        }),
        'stuProf00001',
        { nickname: 'LeoW9' },
        expect.any(String)
      );
    });

    it('PATCH /monitor/student-profiles/:id/nickname returns 200 and surfaces 403/409 errors', async () => {
      mockProfileService.updateCanonicalNicknameByStaff
        .mockResolvedValueOnce({
          ...sampleMonitorDto,
          nickname: 'MiaL7',
        })
        .mockRejectedValueOnce(
          new ApiError('Monitor is frozen during handover', 403, 'MONITOR_HANDOVER_FROZEN')
        )
        .mockRejectedValueOnce(
          new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED')
        )
        .mockRejectedValueOnce(
          new ApiError('Canonical nickname already exists', 409, 'NICKNAME_ALREADY_EXISTS')
        );

      const okRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/monitor/student-profiles/stuTrial0001/nickname',
        headers: authHeaders('accMonitor01'),
        payload: { nickname: 'MiaL7' },
      });
      expect(okRes.statusCode).toBe(200);
      expect(okRes.json().data.nickname).toBe('MiaL7');
      expect(mockProfileService.updateCanonicalNicknameByStaff).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: 'accMonitor01',
          role: 'monitor',
          monitorProfileId: 'monProf00001',
        }),
        'stuTrial0001',
        { nickname: 'MiaL7' },
        expect.any(String)
      );

      const frozenRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/monitor/student-profiles/stuTrial0001/nickname',
        headers: authHeaders('accMonitor01'),
        payload: { nickname: 'MiaL7' },
      });
      expect(frozenRes.statusCode).toBe(403);
      expect(frozenRes.json().code).toBe('MONITOR_HANDOVER_FROZEN');

      const deniedRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/monitor/student-profiles/stuTrial0001/nickname',
        headers: authHeaders('accMonitor01'),
        payload: { nickname: 'MiaL7' },
      });
      expect(deniedRes.statusCode).toBe(403);
      expect(deniedRes.json().code).toBe('PROFILE_ACCESS_DENIED');

      const conflictRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/monitor/student-profiles/stuTrial0001/nickname',
        headers: authHeaders('accMonitor01'),
        payload: { nickname: 'MiaL7' },
      });
      expect(conflictRes.statusCode).toBe(409);
      expect(conflictRes.json().code).toBe('NICKNAME_ALREADY_EXISTS');
    });

    it('returns 400 VALIDATION_ERROR for invalid nickname body format', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/admin/student-profiles/stuProf00001/nickname',
        headers: authHeaders('accAdmin0001'),
        payload: { nickname: 'not valid!' },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('VALIDATION_ERROR');
      expect(mockProfileService.updateCanonicalNicknameByStaff).not.toHaveBeenCalled();
    });

    it('does not mount PATCH nickname route for parent or teacher (404)', async () => {
      const parentRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/parent/student-profiles/stuProf00001/nickname',
        headers: authHeaders('accParent001'),
        payload: { nickname: 'LeoW9' },
      });
      expect(parentRes.statusCode).toBe(404);

      const teacherRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/teacher/student-profiles/stuProf00001/nickname',
        headers: authHeaders('accTeacher01'),
        payload: { nickname: 'LeoW9' },
      });
      expect(teacherRes.statusCode).toBe(404);
    });

    it('guards excludeProfileId in GET /parent/nicknames/availability against parent-only and unauthorized monitor callers', async () => {
      // Parent-only caller with excludeProfileId -> 403 PROFILE_ACCESS_DENIED
      const parentDeniedRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/parent/nicknames/availability?nickname=LucasZ8&excludeProfileId=stuProf00001',
        headers: authHeaders('accParent001'),
      });
      expect(parentDeniedRes.statusCode).toBe(403);
      expect(parentDeniedRes.json().code).toBe('PROFILE_ACCESS_DENIED');
      expect(mockProfileService.assertCanAccessProfile).not.toHaveBeenCalled();
      expect(mockProfileService.checkNicknameAvailability).not.toHaveBeenCalled();

      // Authorized monitor -> calls assertCanAccessProfile & passes excludeProfileId as 5th arg
      mockProfileService.assertCanAccessProfile.mockResolvedValueOnce(
        {} as unknown as StudentProfileRecord
      );
      mockProfileService.checkNicknameAvailability.mockResolvedValueOnce({
        nickname: 'LucasZ8',
        available: true,
        suggestions: [],
      });
      const monitorOkRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/parent/nicknames/availability?nickname=LucasZ8&excludeProfileId=stuTrial0001',
        headers: authHeaders('accMonitor01'),
      });
      expect(monitorOkRes.statusCode).toBe(200);
      expect(monitorOkRes.json().data.available).toBe(true);
      expect(mockProfileService.assertCanAccessProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: 'accMonitor01',
          role: 'monitor',
          monitorProfileId: 'monProf00001',
        }),
        'stuTrial0001'
      );
      expect(mockProfileService.checkNicknameAvailability).toHaveBeenCalledWith(
        'Lucas',
        'Z',
        8,
        '',
        'stuTrial0001'
      );

      // Authorized admin -> calls assertCanAccessProfile with role admin & passes excludeProfileId
      mockProfileService.assertCanAccessProfile.mockResolvedValueOnce(
        {} as unknown as StudentProfileRecord
      );
      mockProfileService.checkNicknameAvailability.mockResolvedValueOnce({
        nickname: 'LucasZ8',
        available: true,
        suggestions: [],
      });
      const adminOkRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/parent/nicknames/availability?nickname=LucasZ8&excludeProfileId=stuProf00001',
        headers: authHeaders('accAdmin0001'),
      });
      expect(adminOkRes.statusCode).toBe(200);
      expect(mockProfileService.assertCanAccessProfile).toHaveBeenLastCalledWith(
        expect.objectContaining({
          accountId: 'accAdmin0001',
          role: 'admin',
        }),
        'stuProf00001'
      );
      expect(mockProfileService.checkNicknameAvailability).toHaveBeenLastCalledWith(
        'Lucas',
        'Z',
        8,
        '',
        'stuProf00001'
      );

      // Unauthorized monitor -> 403 PROFILE_ACCESS_DENIED, does not call checkNicknameAvailability
      mockProfileService.assertCanAccessProfile.mockRejectedValueOnce(
        new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED')
      );
      const monitorDeniedRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/parent/nicknames/availability?nickname=LucasZ8&excludeProfileId=stuTrialOther',
        headers: authHeaders('accMonitor01'),
      });
      expect(monitorDeniedRes.statusCode).toBe(403);
      expect(monitorDeniedRes.json().code).toBe('PROFILE_ACCESS_DENIED');
      expect(mockProfileService.checkNicknameAvailability).toHaveBeenCalledTimes(2);

      // Without excludeProfileId continues to work for parent
      mockProfileService.checkNicknameAvailability.mockResolvedValueOnce({
        nickname: 'LucasZ8',
        available: false,
        suggestions: ['LucasZa8'],
      });
      const parentNoExcludeRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/parent/nicknames/availability?nickname=LucasZ8',
        headers: authHeaders('accParent001'),
      });
      expect(parentNoExcludeRes.statusCode).toBe(200);
      expect(parentNoExcludeRes.json().data.available).toBe(false);
      expect(mockProfileService.checkNicknameAvailability).toHaveBeenLastCalledWith(
        'Lucas',
        'Z',
        8,
        ''
      );
    });
  });
});
