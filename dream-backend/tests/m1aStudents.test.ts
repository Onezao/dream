/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';
process.env.DB_URL = process.env.DB_URL || 'postgresql://localhost:5432/dream_test';

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  FailClosedStudentAssetCheckStub,
  IdentityContextService,
  RoleResolutionSnapshot,
  StudentLifecycleService,
  StudentProfileService,
  TrialStudentService,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import { resetIdentityContextService } from '../src/middlewares/auth.middleware.js';

describe('M1A Student Profile Routes & Role Isolation', () => {
  let app: FastifyInstance;
  let mockIdentityService: jest.Mocked<IdentityContextService>;
  let mockProfileService: jest.Mocked<StudentProfileService>;
  let mockTrialService: jest.Mocked<TrialStudentService>;
  let lifecycleService: StudentLifecycleService;

  const originalFetch = global.fetch;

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
      createOfficialProfile: jest.fn(),
      updateOfficialProfile: jest.fn(),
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
    global.fetch = jest.fn(async () => {
      return new Response(
        JSON.stringify({ user: { id: 'active-user', banned_until: null, deleted_at: null } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;
  });

  afterAll(async () => {
    global.fetch = originalFetch;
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

    it('teacher drawer strips realName, trialContact, and statusLogs', async () => {
      mockProfileService.getDrawerDto.mockResolvedValueOnce({
        profile: sampleTeacherDto,
        statusLogs: [],
      });

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/teacher/student-profiles/stuProf00001/drawer',
        headers: authHeaders('accTeacher01'),
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.data.profile.nickname).toBe('LucasZ8');
      expect(body.data.profile.realName).toBeUndefined();
      expect(body.data.profile.trialContact).toBeUndefined();
      expect(body.data.statusLogs).toEqual([]);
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

    it('creates and updates an official parent student profile', async () => {
      mockProfileService.createOfficialProfile.mockResolvedValueOnce(sampleParentDto);
      mockProfileService.updateOfficialProfile.mockResolvedValueOnce({
        ...sampleParentDto,
        age: 9,
      });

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
        },
      });
      expect(createRes.statusCode).toBe(201);
      expect(createRes.json().data.nickname).toBe('LucasZ8');

      const updateRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/parent/student-profiles/stuProf00001',
        headers: authHeaders('accParent001'),
        payload: { age: 9 },
      });
      expect(updateRes.statusCode).toBe(200);
      expect(updateRes.json().data.age).toBe(9);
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
});
