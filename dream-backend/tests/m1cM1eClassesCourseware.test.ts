/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';
process.env.DB_URL = process.env.DB_URL || 'postgresql://localhost:5432/dream_test';

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  ClassDissolveWorkflow,
  ClassService,
  ClassStudentService,
  CoursewareService,
  FailClosedClassLifecycleGuardStub,
  FailClosedCoursewareUsageStub,
  IdentityContextService,
  LearningProgressService,
  RoleResolutionSnapshot,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import { resetIdentityContextService } from '../src/middlewares/auth.middleware.js';

describe('M1C/M1E Group Classes, Courseware & Learning Progress Routes', () => {
  let app: FastifyInstance;
  let mockIdentityService: jest.Mocked<IdentityContextService>;
  let mockClassService: jest.Mocked<ClassService>;
  let mockClassStudentService: jest.Mocked<ClassStudentService>;
  let mockCoursewareService: jest.Mocked<CoursewareService>;
  let mockLearningProgressService: jest.Mocked<LearningProgressService>;
  let realFailClosedClassService: ClassService;
  let realFailClosedDissolveWorkflow: ClassDissolveWorkflow;
  let realFailClosedCoursewareService: CoursewareService;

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
    } as unknown as jest.Mocked<IdentityContextService>;

    realFailClosedClassService = new ClassService({
      classLifecycleGuardPort: new FailClosedClassLifecycleGuardStub(),
    });
    realFailClosedDissolveWorkflow = new ClassDissolveWorkflow({
      classLifecycleGuardPort: new FailClosedClassLifecycleGuardStub(),
    });
    realFailClosedCoursewareService = new CoursewareService({
      coursewareUsagePort: new FailClosedCoursewareUsageStub(),
    });

    mockClassService = {
      listClasses: jest.fn(async () => []),
      createClass: jest.fn(),
      updateClass: jest.fn(),
      archiveClass: jest.fn((actorAccountId, classId, traceId) =>
        realFailClosedClassService.archiveClass(actorAccountId, classId, traceId)
      ),
    } as unknown as jest.Mocked<ClassService>;

    const mockDissolveWorkflow = {
      dissolveEarly: jest.fn((actorAccountId, classId, input, traceId) =>
        realFailClosedDissolveWorkflow.dissolveEarly(actorAccountId, classId, input, traceId)
      ),
    } as unknown as jest.Mocked<ClassDissolveWorkflow>;

    mockClassStudentService = {
      listMembers: jest.fn(async () => []),
      bindStudent: jest.fn(),
      removeStudent: jest.fn(),
    } as unknown as jest.Mocked<ClassStudentService>;

    mockCoursewareService = {
      listCoursewares: jest.fn(async () => []),
      createCourseware: jest.fn(),
      updateCourseware: jest.fn(),
      toggleStatus: jest.fn(),
      deleteCourseware: jest.fn((actorAccountId, coursewareId, traceId) =>
        realFailClosedCoursewareService.deleteCourseware(actorAccountId, coursewareId, traceId)
      ),
      listLevels: jest.fn(async () => []),
      createLevel: jest.fn(),
      updateLevel: jest.fn(),
      deleteLevel: jest.fn((actorAccountId, levelId, traceId) =>
        realFailClosedCoursewareService.deleteLevel(actorAccountId, levelId, traceId)
      ),
    } as unknown as jest.Mocked<CoursewareService>;

    mockLearningProgressService = {
      listTargetProgress: jest.fn(async () => []),
      bindCourseware: jest.fn(),
      updateProgress: jest.fn(),
    } as unknown as jest.Mocked<LearningProgressService>;

    app = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      identityService: mockIdentityService,
      classService: mockClassService,
      classStudentService: mockClassStudentService,
      coursewareService: mockCoursewareService,
      learningProgressService: mockLearningProgressService,
      classDissolveWorkflow: mockDissolveWorkflow,
    });
  });

  afterAll(async () => {
    global.fetch = originalFetch;
    await app.close();
    resetIdentityContextService();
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

  it('returns 409 CLASS_SHORT_NAME_TAKEN on duplicate shortName and 403 for non-monitor/admin', async () => {
    const forbiddenRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/classes',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'accParent001',
        'x-roles': 'parent',
      },
      payload: {
        name: 'Starter A',
        shortName: 'ST-A',
        monitorProfileId: 'monProf00001',
        feePointsPerLesson: 50,
      },
    });
    expect(forbiddenRes.statusCode).toBe(403);

    mockClassService.createClass.mockRejectedValueOnce(
      new ApiError('Class short name is already taken', 409, 'CLASS_SHORT_NAME_TAKEN')
    );

    const conflictRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/classes',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'accMonitor01',
        'x-roles': 'monitor',
      },
      payload: {
        name: 'Starter A',
        shortName: 'ST-A',
        monitorProfileId: 'monProf00001',
        feePointsPerLesson: 50,
      },
    });

    expect(conflictRes.statusCode).toBe(409);
    expect(conflictRes.json()).toMatchObject({
      code: 'CLASS_SHORT_NAME_TAKEN',
    });
  });

  it('returns 400 INVALID_COURSEWARE_LEVEL_MISMATCH when binding mismatched level', async () => {
    mockLearningProgressService.bindCourseware.mockRejectedValueOnce(
      new ApiError(
        'Courseware level does not match courseware',
        400,
        'INVALID_COURSEWARE_LEVEL_MISMATCH'
      )
    );

    const res = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/learning-progress/CLASS/cls000000001/bind',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'accMonitor01',
        'x-roles': 'monitor',
      },
      payload: {
        coursewareId: 'cw0000000001',
        currentLevelId: 'lvlOther0001',
        processNote: 'Unit 1',
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      code: 'INVALID_COURSEWARE_LEVEL_MISMATCH',
    });
  });

  it('returns 400 PROCESS_NOTE_CONTACT_BLOCKED when processNote contains contact info', async () => {
    mockLearningProgressService.updateProgress.mockRejectedValueOnce(
      new ApiError(
        'Process note must not contain phone numbers, emails, WeChat IDs, or long numeric identifiers',
        400,
        'PROCESS_NOTE_CONTACT_BLOCKED'
      )
    );

    const res = await app.inject({
      method: 'PATCH',
      url: '/api/dream/v1/learning-progress/lp0000000001',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'accTeacher01',
        'x-roles': 'teacher',
      },
      payload: {
        processNote: 'Call me at 13800138000',
        version: 1,
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      code: 'PROCESS_NOTE_CONTACT_BLOCKED',
    });
  });

  it('returns 409 PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED with matchedWords and passes when confirmed', async () => {
    mockLearningProgressService.updateProgress
      .mockRejectedValueOnce(
        new ApiError(
          'Process note mentions student name/nickname and requires confirmation',
          409,
          'PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED',
          { matchedWords: ['Leo'] }
        )
      )
      .mockResolvedValueOnce({
        id: 'lp0000000001',
        targetType: 'CLASS',
        targetId: 'cls000000001',
        coursewareId: 'cw0000000001',
        currentLevelId: 'lvl000000001',
        processNote: 'Leo did well in Unit 3',
        sortOrder: 0,
        status: 'ACTIVE',
        version: 2,
        lastUpdatedByAccountId: 'accTeacher01',
        lastUpdatedByRole: 'teacher',
        lastUpdatedAt: new Date('2026-12-01T00:00:00Z'),
        lastTeacherUpdatedAt: new Date('2026-12-01T00:00:00Z'),
        primaryTeacherProfileId: 'tchProf00001',
        teacherUpdateStats: {},
        boundAt: new Date('2026-11-01T00:00:00Z'),
        removedAt: null,
        createdAt: new Date('2026-11-01T00:00:00Z'),
        updatedAt: new Date('2026-12-01T00:00:00Z'),
      });

    const firstRes = await app.inject({
      method: 'PATCH',
      url: '/api/dream/v1/learning-progress/lp0000000001',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'accTeacher01',
        'x-roles': 'teacher',
      },
      payload: {
        processNote: 'Leo did well in Unit 3',
        version: 1,
      },
    });

    expect(firstRes.statusCode).toBe(409);
    expect(firstRes.json()).toMatchObject({
      code: 'PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED',
      matchedWords: ['Leo'],
      details: { matchedWords: ['Leo'] },
    });

    const secondRes = await app.inject({
      method: 'PATCH',
      url: '/api/dream/v1/learning-progress/lp0000000001',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'accTeacher01',
        'x-roles': 'teacher',
      },
      payload: {
        processNote: 'Leo did well in Unit 3',
        version: 1,
        confirmMatchedWords: ['Leo'],
      },
    });

    expect(secondRes.statusCode).toBe(200);
    expect(secondRes.json().data).toMatchObject({
      id: 'lp0000000001',
      version: 2,
    });
  });

  it('returns 503 GUARD_NOT_READY on stubbed archive, dissolve, deleteCourseware, and deleteLevel', async () => {
    const archiveRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/classes/cls000000001/archive',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'accMonitor01',
        'x-roles': 'monitor',
      },
    });
    expect(archiveRes.statusCode).toBe(503);
    expect(archiveRes.json()).toMatchObject({ code: 'GUARD_NOT_READY' });

    const dissolveRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/classes/cls000000001/dissolve',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'accAdmin0001',
        'x-roles': 'admin',
      },
      payload: {
        dissolveReason: 'SCHEDULE_CONFLICT',
        dissolveDisposition: 'TRANSFER_NEW_CLASS',
        dissolveRemark: 'Parents agreed to switch',
      },
    });
    expect(dissolveRes.statusCode).toBe(503);
    expect(dissolveRes.json()).toMatchObject({ code: 'GUARD_NOT_READY' });

    const deleteCoursewareRes = await app.inject({
      method: 'DELETE',
      url: '/api/dream/v1/coursewares/cw0000000001',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'accAdmin0001',
        'x-roles': 'admin',
      },
    });
    expect(deleteCoursewareRes.statusCode).toBe(503);
    expect(deleteCoursewareRes.json()).toMatchObject({ code: 'GUARD_NOT_READY' });

    const deleteLevelRes = await app.inject({
      method: 'DELETE',
      url: '/api/dream/v1/coursewares/cw0000000001/levels/lvl000000001',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'accAdmin0001',
        'x-roles': 'admin',
      },
    });
    expect(deleteLevelRes.statusCode).toBe(503);
    expect(deleteLevelRes.json()).toMatchObject({ code: 'GUARD_NOT_READY' });
  });

  it('forces ACTIVE catalog filter for non-admin GET /coursewares and blocks non-admin writes', async () => {
    const teacherRead = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/coursewares?status=DISABLED',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'accTeacher01',
        'x-roles': 'teacher',
      },
    });
    expect(teacherRead.statusCode).toBe(200);
    expect(mockCoursewareService.listCoursewares).toHaveBeenCalledWith('ACTIVE');

    const monitorWrite = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/coursewares',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'accMonitor01',
        'x-roles': 'monitor',
      },
      payload: {
        nameZh: 'Test CW',
        nameEn: 'Test CW',
      },
    });
    expect(monitorWrite.statusCode).toBe(403);
  });
});
