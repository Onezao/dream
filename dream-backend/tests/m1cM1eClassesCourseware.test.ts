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
import type { GroupClassListItemRecord, GroupClassRecord } from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import {
  resetIdentityContextService,
  setActiveAccountLookup,
  resetActiveAccountLookup,
} from '../src/middlewares/auth.middleware.js';

function makeClassRecord(
  overrides: Partial<GroupClassRecord> = {}
): GroupClassRecord {
  return {
    id: 'cls000000001',
    name: 'Starter A',
    shortName: 'ST-A',
    monitorProfileId: 'monProf00001',
    teacherProfileId: null,
    maxStudents: 3,
    feePointsPerLesson: 50,
    status: 'ACTIVE',
    hasEverOrdered: false,
    firstScheduledAt: null,
    autoRenewalPaused: false,
    dissolveReason: null,
    dissolveDisposition: null,
    dissolveRemark: null,
    dissolvedAt: null,
    archivedAt: null,
    createdBy: 'accMonitor01',
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

function makeClassListItem(
  overrides: Partial<GroupClassListItemRecord> = {}
): GroupClassListItemRecord {
  return {
    ...makeClassRecord(),
    activeStudentCount: 0,
    unscheduledCount: 0,
    scheduledCount: 0,
    remainingLessonCount: 0,
    activeCoursewares: [],
    ...overrides,
  };
}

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

  const monitorBSnapshot: RoleResolutionSnapshot = {
    accountId: 'accMonitor02',
    primaryRole: 'monitor',
    effectiveRoles: ['monitor'],
    adminAccount: null,
    monitorProfile: { id: 'monProf00002', displayName: 'Monitor B', status: 'ACTIVE' },
    teacherProfile: null,
  };

  const monitorWithoutProfileSnapshot: RoleResolutionSnapshot = {
    accountId: 'accMonitor03',
    primaryRole: 'monitor',
    effectiveRoles: ['monitor'],
    adminAccount: null,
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
        if (accountId === 'accMonitor02') return monitorBSnapshot;
        if (accountId === 'accMonitor03') return monitorWithoutProfileSnapshot;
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
      getClassById: jest.fn(async (classId: string) => makeClassRecord({ id: classId })),
      getClassDetailById: jest.fn(async (classId: string) => makeClassListItem({ id: classId })),
      createClass: jest.fn(async () => makeClassRecord({ id: 'cls000000001' })),
      updateClass: jest.fn(async (_actor, classId) => makeClassRecord({ id: classId })),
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
      searchBindableStudents: jest.fn(async () => ({ items: [] })),
    } as unknown as jest.Mocked<ClassStudentService>;

    mockCoursewareService = {
      listCoursewares: jest.fn(async () => []),
      getCoursewareById: jest.fn(),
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
      removeProgress: jest.fn(),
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
    resetActiveAccountLookup();
    await app.close();
    resetIdentityContextService();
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

  it('returns 401 for learning-progress reads without authentication', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/learning-progress/STUDENT/stu000000001',
    });

    expect(res.statusCode).toBe(401);
    expect(mockLearningProgressService.listTargetProgress).not.toHaveBeenCalled();
  });

  it('passes the resolved actor to GET and allows the owning parent', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/learning-progress/STUDENT/stu000000001',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'accParent001',
        'x-roles': 'parent',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(mockLearningProgressService.listTargetProgress).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'accParent001', role: 'parent' }),
      'STUDENT',
      'stu000000001',
      expect.anything()
    );
  });

  it('returns 403 when the service rejects an unrelated parent', async () => {
    mockLearningProgressService.listTargetProgress.mockRejectedValueOnce(
      new ApiError('Forbidden to access learning progress', 403, 'FORBIDDEN')
    );

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/learning-progress/STUDENT/stu000000002',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'accParent001',
        'x-roles': 'parent',
      },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('allows a parent to DELETE a learning progress binding and returns REMOVED', async () => {
    mockLearningProgressService.removeProgress.mockResolvedValueOnce({
      id: 'lp0000000001',
      targetType: 'STUDENT',
      targetId: 'stu000000001',
      coursewareId: 'cw0000000001',
      currentLevelId: null,
      processNote: '',
      sortOrder: 0,
      status: 'REMOVED',
      version: 2,
      lastUpdatedByAccountId: 'accParent001',
      lastUpdatedByRole: 'parent',
      lastUpdatedAt: new Date('2026-12-14T00:00:00Z'),
      lastTeacherUpdatedAt: null,
      primaryTeacherProfileId: null,
      teacherUpdateStats: {},
      boundAt: new Date('2026-11-01T00:00:00Z'),
      removedAt: new Date('2026-12-14T00:00:00Z'),
      createdAt: new Date('2026-11-01T00:00:00Z'),
      updatedAt: new Date('2026-12-14T00:00:00Z'),
    });

    const res = await app.inject({
      method: 'DELETE',
      url: '/api/dream/v1/learning-progress/lp0000000001',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'accParent001',
        'x-roles': 'parent',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ id: 'lp0000000001', status: 'REMOVED' });
    expect(mockLearningProgressService.removeProgress).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'accParent001', role: 'parent' }),
      'lp0000000001',
      expect.anything()
    );
  });

  it('allows parents to bind/create progress through the route before the service gate', async () => {
    mockLearningProgressService.bindCourseware.mockResolvedValueOnce({
      id: 'lp0000000001',
      targetType: 'STUDENT',
      targetId: 'stu000000001',
      coursewareId: 'cw0000000001',
      currentLevelId: null,
      processNote: '',
      sortOrder: 0,
      status: 'ACTIVE',
      version: 1,
      lastUpdatedByAccountId: 'accParent001',
      lastUpdatedByRole: 'parent',
      lastUpdatedAt: new Date('2026-12-14T00:00:00Z'),
      lastTeacherUpdatedAt: null,
      primaryTeacherProfileId: null,
      teacherUpdateStats: {},
      boundAt: new Date('2026-12-14T00:00:00Z'),
      removedAt: null,
      createdAt: new Date('2026-12-14T00:00:00Z'),
      updatedAt: new Date('2026-12-14T00:00:00Z'),
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/learning-progress/STUDENT/stu000000001/bind',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'accParent001',
        'x-roles': 'parent',
      },
      payload: { coursewareId: 'cw0000000001' },
    });

    expect(res.statusCode).toBe(201);
    expect(mockLearningProgressService.bindCourseware).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'accParent001', role: 'parent' }),
      'STUDENT',
      'stu000000001',
      expect.objectContaining({ coursewareId: 'cw0000000001' }),
      expect.anything()
    );
  });

  describe('M1C class ownership (IDOR)', () => {
    const monitorAHeaders = {
      authorization: 'Bearer mock-monitor-token',
      'x-account-id': 'accMonitor01',
      'x-roles': 'monitor',
    };
    const adminHeaders = {
      authorization: 'Bearer mock-admin-token',
      'x-account-id': 'accAdmin0001',
      'x-roles': 'admin',
    };

    it('forces a monitor GET /classes filter to their own profile id', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/classes?monitorProfileId=monProf00002',
        headers: monitorAHeaders,
      });

      expect(res.statusCode).toBe(200);
      expect(mockClassService.listClasses).toHaveBeenCalledWith(
        expect.objectContaining({ monitorProfileId: 'monProf00001' })
      );
    });

    it('passes enriched class list fields through GET /classes', async () => {
      mockClassService.listClasses.mockResolvedValueOnce([
        makeClassListItem({
          activeStudentCount: 2,
          unscheduledCount: 3,
          scheduledCount: 1,
          remainingLessonCount: 4,
          activeCoursewares: [
            {
              coursewareId: 'cw0000000001',
              nameZh: 'Oxford Phonics',
              nameEn: 'Oxford Phonics World',
              currentLevelId: 'cwl000000001',
              levelNameEn: 'Level 1',
              processNoteExcerpt: 'Unit 1',
            },
          ],
        }),
      ]);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/classes',
        headers: monitorAHeaders,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data).toEqual([
        expect.objectContaining({
          id: 'cls000000001',
          activeStudentCount: 2,
          unscheduledCount: 3,
          scheduledCount: 1,
          remainingLessonCount: 4,
          activeCoursewares: [
            {
              coursewareId: 'cw0000000001',
              nameZh: 'Oxford Phonics',
              nameEn: 'Oxford Phonics World',
              currentLevelId: 'cwl000000001',
              levelNameEn: 'Level 1',
              processNoteExcerpt: 'Unit 1',
            },
          ],
        }),
      ]);
    });

    it('lets an admin GET /classes filter by an arbitrary monitor id', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/classes?monitorProfileId=monProf00002',
        headers: adminHeaders,
      });

      expect(res.statusCode).toBe(200);
      expect(mockClassService.listClasses).toHaveBeenCalledWith(
        expect.objectContaining({ monitorProfileId: 'monProf00002' })
      );
    });

    it('forces monitor create ownership and ignores a forged body monitorProfileId', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/classes',
        headers: monitorAHeaders,
        payload: {
          name: 'Forged Owner Class',
          shortName: 'ForgedA',
          monitorProfileId: 'monProf00002',
          feePointsPerLesson: 50,
        },
      });

      expect(res.statusCode).toBe(201);
      expect(mockClassService.createClass).toHaveBeenCalledWith(
        'accMonitor01',
        expect.objectContaining({ monitorProfileId: 'monProf00001' }),
        expect.anything()
      );
    });

    it('lets an admin create a class for an explicit monitor', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/classes',
        headers: adminHeaders,
        payload: {
          name: 'Admin Class',
          shortName: 'AdminA',
          monitorProfileId: 'monProf00002',
          feePointsPerLesson: 50,
        },
      });

      expect(res.statusCode).toBe(201);
      expect(mockClassService.createClass).toHaveBeenCalledWith(
        'accAdmin0001',
        expect.objectContaining({ monitorProfileId: 'monProf00002' }),
        expect.anything()
      );
    });

    it('blocks a monitor from updating another monitor class with 403 FORBIDDEN', async () => {
      mockClassService.getClassById.mockResolvedValueOnce(
        makeClassRecord({ monitorProfileId: 'monProf00002' })
      );

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/classes/cls000000002',
        headers: monitorAHeaders,
        payload: { name: 'Hijacked' },
      });

      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: 'FORBIDDEN' });
      expect(mockClassService.updateClass).not.toHaveBeenCalled();
    });

    it('allows a monitor to update their own class', async () => {
      mockClassService.getClassById.mockResolvedValueOnce(
        makeClassRecord({ monitorProfileId: 'monProf00001' })
      );

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/classes/cls000000001',
        headers: monitorAHeaders,
        payload: { name: 'Renamed' },
      });

      expect(res.statusCode).toBe(200);
      expect(mockClassService.updateClass).toHaveBeenCalledWith(
        'accMonitor01',
        'cls000000001',
        { name: 'Renamed' },
        expect.anything()
      );
    });

    it('blocks cross-monitor archive, dissolve, list, bind, and remove operations', async () => {
      const foreignClass = makeClassRecord({ monitorProfileId: 'monProf00002' });

      mockClassService.getClassById.mockResolvedValueOnce(foreignClass);
      const archiveRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/classes/cls000000002/archive',
        headers: monitorAHeaders,
      });

      mockClassService.getClassById.mockResolvedValueOnce(foreignClass);
      const dissolveRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/classes/cls000000002/dissolve',
        headers: monitorAHeaders,
        payload: {
          dissolveReason: 'SCHEDULE_CONFLICT',
          dissolveDisposition: 'TRANSFER_NEW_CLASS',
          dissolveRemark: 'Not mine',
        },
      });
      mockClassService.getClassById.mockResolvedValueOnce(foreignClass);

      const listRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/classes/cls000000002/students',
        headers: monitorAHeaders,
      });
      mockClassService.getClassById.mockResolvedValueOnce(foreignClass);

      const bindRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/classes/cls000000002/students',
        headers: monitorAHeaders,
        payload: { studentProfileId: 'stu000000001' },
      });
      mockClassService.getClassById.mockResolvedValueOnce(foreignClass);

      const removeRes = await app.inject({
        method: 'DELETE',
        url: '/api/dream/v1/classes/cls000000002/students/stu000000001',
        headers: monitorAHeaders,
      });

      for (const res of [archiveRes, dissolveRes, listRes, bindRes, removeRes]) {
        expect(res.statusCode).toBe(403);
        expect(res.json()).toMatchObject({ code: 'FORBIDDEN' });
      }
      expect(mockClassService.archiveClass).not.toHaveBeenCalled();
      expect(mockClassStudentService.listMembers).not.toHaveBeenCalled();
      expect(mockClassStudentService.bindStudent).not.toHaveBeenCalled();
      expect(mockClassStudentService.removeStudent).not.toHaveBeenCalled();
    });

    it('lets an admin operate on any class regardless of ownership', async () => {
      mockClassService.getClassById.mockResolvedValueOnce(
        makeClassRecord({ monitorProfileId: 'monProf00002' })
      );

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/classes/cls000000002',
        headers: adminHeaders,
        payload: { name: 'Admin Rename' },
      });

      expect(res.statusCode).toBe(200);
      expect(mockClassService.updateClass).toHaveBeenCalled();
    });

    it('returns 404 CLASS_NOT_FOUND before any ownership check for a missing class', async () => {
      mockClassService.getClassById.mockRejectedValueOnce(
        new ApiError('Class not found', 404, 'CLASS_NOT_FOUND')
      );

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/classes/clsDoesNot01',
        headers: monitorAHeaders,
        payload: { name: 'Renamed' },
      });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ code: 'CLASS_NOT_FOUND' });
      expect(mockClassService.updateClass).not.toHaveBeenCalled();
    });

    it('returns 403 FORBIDDEN when a monitor identity has no monitor profile', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/classes',
        headers: {
          authorization: 'Bearer mock-monitor-token',
          'x-account-id': 'accMonitor03',
          'x-roles': 'monitor',
        },
      });

      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: 'FORBIDDEN' });
      expect(mockClassService.listClasses).not.toHaveBeenCalled();
    });

    it('lets monitor and admin search class student candidates with 200 items', async () => {
      const items = [{ id: 'stu000000001', nickname: 'AliceZ12', age: 9, status: 'ACTIVE' as const }];
      mockClassStudentService.searchBindableStudents
        .mockResolvedValueOnce({ items })
        .mockResolvedValueOnce({ items });

      const monitorRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/classes/student-candidates?q=Ali',
        headers: monitorAHeaders,
      });
      expect(monitorRes.statusCode).toBe(200);
      expect(monitorRes.json()).toEqual({ data: { items } });

      const adminRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/classes/student-candidates?q=Ali',
        headers: adminHeaders,
      });
      expect(adminRes.statusCode).toBe(200);
      expect(adminRes.json()).toEqual({ data: { items } });
      expect(mockClassStudentService.searchBindableStudents).toHaveBeenCalledWith('Ali');
      expect(mockClassStudentService.searchBindableStudents).toHaveBeenCalledTimes(2);
    });

    it('rejects parent access with 403 and invalid candidate query with 400', async () => {
      const parentRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/classes/student-candidates?q=Ali',
        headers: {
          authorization: 'Bearer mock-parent-token',
          'x-account-id': 'accParent001',
          'x-roles': 'parent',
        },
      });
      expect(parentRes.statusCode).toBe(403);
      expect(parentRes.json()).toMatchObject({ code: 'FORBIDDEN' });
      expect(mockClassStudentService.searchBindableStudents).not.toHaveBeenCalled();

      const invalidRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/classes/student-candidates?q=ab',
        headers: monitorAHeaders,
      });
      expect(invalidRes.statusCode).toBe(400);
      expect(mockClassStudentService.searchBindableStudents).not.toHaveBeenCalled();
    });

    it('preserves status for UNBOUND candidates without PII and studentStatus in member lists', async () => {
      const candidateItems: Array<{
        id: string;
        nickname: string;
        age: number;
        status: 'ACTIVE' | 'UNBOUND';
      }> = [
        { id: 'stuTrial0001', nickname: 'LucasZ8', age: 8, status: 'UNBOUND' },
        { id: 'stuActv00001', nickname: 'AliceZ12', age: 9, status: 'ACTIVE' },
      ];
      mockClassStudentService.searchBindableStudents.mockResolvedValueOnce({
        items: candidateItems,
      });

      const candRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/classes/student-candidates?q=Luc',
        headers: monitorAHeaders,
      });
      expect(candRes.statusCode).toBe(200);
      expect(candRes.json()).toEqual({ data: { items: candidateItems } });
      expect(candRes.json().data.items[0]).not.toHaveProperty('realName');
      expect(candRes.json().data.items[0]).not.toHaveProperty('contactInfo');
      expect(candRes.json().data.items[0]).not.toHaveProperty('accountId');

      mockClassService.getClassById.mockResolvedValueOnce(
        makeClassRecord({ id: 'cls000000001', monitorProfileId: 'monProf00001' })
      );
      const memberItems = [
        {
          id: 'cs0000000001',
          classId: 'cls000000001',
          studentProfileId: 'stuTrial0001',
          studentStatus: 'UNBOUND',
          status: 'ACTIVE',
        },
      ];
      mockClassStudentService.listMembers.mockResolvedValueOnce(memberItems as never);

      const membersRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/classes/cls000000001/students',
        headers: monitorAHeaders,
      });
      expect(membersRes.statusCode).toBe(200);
      expect(membersRes.json().data[0]).toMatchObject({
        studentProfileId: 'stuTrial0001',
        studentStatus: 'UNBOUND',
      });
    });

    it('allows POST /classes/:id/students to bind UNBOUND and returns 400 STUDENT_NOT_ACTIVE_FOR_CLASS for ARCHIVED', async () => {
      mockClassService.getClassById
        .mockResolvedValueOnce(
          makeClassRecord({ id: 'cls000000001', monitorProfileId: 'monProf00001' })
        )
        .mockResolvedValueOnce(
          makeClassRecord({ id: 'cls000000001', monitorProfileId: 'monProf00001' })
        );
      mockClassStudentService.bindStudent
        .mockResolvedValueOnce({
          id: 'cs0000000002',
          classId: 'cls000000001',
          studentProfileId: 'stuTrial0001',
          status: 'ACTIVE',
        } as never)
        .mockRejectedValueOnce(
          new ApiError('Student is not active for class binding', 400, 'STUDENT_NOT_ACTIVE_FOR_CLASS')
        );

      const okRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/classes/cls000000001/students',
        headers: monitorAHeaders,
        payload: { studentProfileId: 'stuTrial0001' },
      });
      expect(okRes.statusCode).toBe(201);
      expect(okRes.json().data.studentProfileId).toBe('stuTrial0001');

      const badRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/classes/cls000000001/students',
        headers: monitorAHeaders,
        payload: { studentProfileId: 'stuArch00001' },
      });
      expect(badRes.statusCode).toBe(400);
      expect(badRes.json()).toMatchObject({ code: 'STUDENT_NOT_ACTIVE_FOR_CLASS' });
    });
  });

  describe('UI-T2 single-entity detail routes (GET /classes/:id & GET /coursewares/:id)', () => {
    const parentHeaders = {
      authorization: 'Bearer mock-parent-token',
      'x-account-id': 'accParent001',
      'x-roles': 'parent',
    };
    const teacherHeaders = {
      authorization: 'Bearer mock-access-token',
      'x-account-id': 'accTeacher01',
      'x-roles': 'teacher',
    };
    const monitorAHeaders = {
      authorization: 'Bearer mock-monitor-token',
      'x-account-id': 'accMonitor01',
      'x-roles': 'monitor',
    };
    const adminHeaders = {
      authorization: 'Bearer mock-admin-token',
      'x-account-id': 'accAdmin0001',
      'x-roles': 'admin',
    };

    it('GET /classes/:id enforces admin/monitor role, returns enriched detail, 404 when missing, and 403 for non-owner monitor', async () => {
      const parentRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/classes/cls000000001',
        headers: parentHeaders,
      });
      expect(parentRes.statusCode).toBe(403);

      const teacherRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/classes/cls000000001',
        headers: teacherHeaders,
      });
      expect(teacherRes.statusCode).toBe(403);

      const detail = makeClassListItem({
        id: 'cls000000001',
        monitorProfileId: 'monProf00001',
        activeStudentCount: 2,
        unscheduledCount: 1,
        scheduledCount: 3,
        remainingLessonCount: 4,
      });
      mockClassService.getClassById.mockResolvedValueOnce(
        makeClassRecord({ id: 'cls000000001', monitorProfileId: 'monProf00001' })
      );
      mockClassService.getClassDetailById.mockResolvedValueOnce(detail);

      const okRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/classes/cls000000001',
        headers: monitorAHeaders,
      });
      expect(okRes.statusCode).toBe(200);
      expect(okRes.json().data).toMatchObject({
        id: 'cls000000001',
        activeStudentCount: 2,
        remainingLessonCount: 4,
      });

      mockClassService.getClassById.mockResolvedValueOnce(
        makeClassRecord({ id: 'cls000000001', monitorProfileId: 'monProf00002' })
      );
      const crossMonitorRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/classes/cls000000001',
        headers: monitorAHeaders,
      });
      expect(crossMonitorRes.statusCode).toBe(403);
      expect(crossMonitorRes.json().code).toBe('FORBIDDEN');

      mockClassService.getClassById.mockRejectedValueOnce(
        new ApiError('Class not found', 404, 'CLASS_NOT_FOUND')
      );
      const notFoundRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/classes/clsMissing01',
        headers: adminHeaders,
      });
      expect(notFoundRes.statusCode).toBe(404);
      expect(notFoundRes.json().code).toBe('CLASS_NOT_FOUND');
    });

    it('GET /coursewares/:id requires admin role and returns 200 or 404 COURSEWARE_NOT_FOUND', async () => {
      const monitorRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/coursewares/cw0000000001',
        headers: monitorAHeaders,
      });
      expect(monitorRes.statusCode).toBe(403);

      const parentRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/coursewares/cw0000000001',
        headers: parentHeaders,
      });
      expect(parentRes.statusCode).toBe(403);

      mockCoursewareService.getCoursewareById.mockResolvedValueOnce({
        id: 'cw0000000001',
        nameZh: '牛津阅读',
        nameEn: 'Oxford Reading',
        introZh: '',
        introEn: '',
        coverKey: null,
        status: 'ACTIVE',
        createdBy: 'accAdmin0001',
        createdAt: new Date('2026-12-01T00:00:00Z'),
        updatedAt: new Date('2026-12-01T00:00:00Z'),
        deletedAt: null,
      } as never);

      const okRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/coursewares/cw0000000001',
        headers: adminHeaders,
      });
      expect(okRes.statusCode).toBe(200);
      expect(okRes.json().data).toMatchObject({
        id: 'cw0000000001',
        nameEn: 'Oxford Reading',
      });

      mockCoursewareService.getCoursewareById.mockRejectedValueOnce(
        new ApiError('Courseware not found', 404, 'COURSEWARE_NOT_FOUND')
      );
      const notFoundRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/coursewares/cwMissing001',
        headers: adminHeaders,
      });
      expect(notFoundRes.statusCode).toBe(404);
      expect(notFoundRes.json().code).toBe('COURSEWARE_NOT_FOUND');
    });
  });
});
