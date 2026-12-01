/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { setActivePinia, createPinia } from 'pinia';
import type { NavigationGuardNext, RouteLocationNormalized } from 'vue-router';
import { authBeforeEach } from '../src/router/guard';
import { useAuthStore } from '../src/stores/auth';
import * as authApi from '../src/api/auth';
import * as studentsApi from '../src/api/students';

jest.mock('../src/api/auth', () => {
  const actual = jest.requireActual('../src/api/auth');
  return {
    ...actual,
    request: jest.fn(),
    getMeContext: jest.fn(),
  };
});

function createMockRoute(
  overrides: Partial<RouteLocationNormalized> = {}
): RouteLocationNormalized {
  return {
    path: '/',
    name: 'home',
    fullPath: '/',
    params: {},
    query: {},
    hash: '',
    matched: [],
    meta: {},
    redirectedFrom: undefined,
    ...overrides,
  } as RouteLocationNormalized;
}

describe('Student Profile Frontend API, Route Guards & Visibility Rules', () => {
  let mockStorage: Record<string, string>;

  beforeEach(() => {
    setActivePinia(createPinia());
    jest.clearAllMocks();
    mockStorage = {};
    Object.defineProperty(global, 'localStorage', {
      value: {
        getItem: jest.fn((key: string) => mockStorage[key] || null),
        setItem: jest.fn((key: string, value: string) => {
          mockStorage[key] = value.toString();
        }),
        removeItem: jest.fn((key: string) => {
          delete mockStorage[key];
        }),
      },
      writable: true,
    });
  });

  describe('Role-Scoped Visibility Rules', () => {
    it('hides realName, trialContact, schedulePrefs, and logs for teacher', () => {
      const rules = studentsApi.getStudentRoleVisibility('teacher');
      expect(rules.canSeeRealName).toBe(false);
      expect(rules.canSeeTrialContact).toBe(false);
      expect(rules.canSeeSchedulePrefs).toBe(false);
      expect(rules.canSeeLogs).toBe(false);
      expect(rules.canClaimByEmail).toBe(false);
    });

    it('hides trialContact and logs for parent while allowing self-claim and official creation', () => {
      const rules = studentsApi.getStudentRoleVisibility('parent');
      expect(rules.canSeeRealName).toBe(true);
      expect(rules.canSeeTrialContact).toBe(false);
      expect(rules.canSeeLogs).toBe(false);
      expect(rules.canSelfClaim).toBe(true);
      expect(rules.canCreateOfficial).toBe(true);
    });

    it('allows logs, trialContact, and claimByEmail for monitor and admin', () => {
      for (const role of ['monitor', 'admin'] as const) {
        const rules = studentsApi.getStudentRoleVisibility(role);
        expect(rules.canSeeRealName).toBe(true);
        expect(rules.canSeeTrialContact).toBe(true);
        expect(rules.canSeeLogs).toBe(true);
        expect(rules.canClaimByEmail).toBe(true);
        expect(rules.canCreateTrial).toBe(true);
      }
    });
  });

  describe('API Client Helpers', () => {
    it('calls parent list, nickname availability, and self-claim endpoints', async () => {
      const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
      reqMock
        .mockResolvedValueOnce({ data: [] })
        .mockResolvedValueOnce({ data: { nickname: 'LucasZ8', available: true, suggestions: [] } })
        .mockResolvedValueOnce({ data: { profileId: 'stu1', nickname: 'LucasZ8', age: 8, gender: 'male' } })
        .mockResolvedValueOnce({ data: { id: 'stu1', status: 'ACTIVE' } });

      await studentsApi.listParentStudents(true);
      expect(reqMock).toHaveBeenNthCalledWith(
        1,
        '/api/dream/v1/parent/student-profiles?includeArchived=true'
      );

      await studentsApi.checkNicknameAvailability('LucasZ8');
      expect(reqMock).toHaveBeenNthCalledWith(
        2,
        '/api/dream/v1/parent/nicknames/availability?nickname=LucasZ8'
      );

      await studentsApi.previewSelfClaim('LucasZ8', '5678');
      expect(reqMock).toHaveBeenNthCalledWith(
        3,
        '/api/dream/v1/parent/student-profiles/claim/preview',
        expect.objectContaining({ method: 'POST' })
      );

      await studentsApi.confirmSelfClaim('LucasZ8', '5678');
      expect(reqMock).toHaveBeenNthCalledWith(
        4,
        '/api/dream/v1/parent/student-profiles/claim',
        expect.objectContaining({ method: 'POST' })
      );
    });

    it('calls admin trial segments, drawer, note update, and logs endpoints', async () => {
      const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
      reqMock
        .mockResolvedValueOnce({ data: { pendingClaim: [], inTrial: [], converted: [], archived: [] } })
        .mockResolvedValueOnce({ data: { profile: { id: 'stu1' }, statusLogs: [] } })
        .mockResolvedValueOnce({ data: { id: 'stu1', noteVersion: 2 } })
        .mockResolvedValueOnce({ data: [] });

      await studentsApi.listAdminTrialSegments();
      expect(reqMock).toHaveBeenNthCalledWith(1, '/api/dream/v1/admin/trial-students');

      await studentsApi.getStudentDrawer('teacher', 'stu1');
      expect(reqMock).toHaveBeenNthCalledWith(2, '/api/dream/v1/teacher/student-profiles/stu1/drawer');

      await studentsApi.updateStudentNote('parent', 'stu1', 'New note', 1);
      expect(reqMock).toHaveBeenNthCalledWith(
        3,
        '/api/dream/v1/parent/student-profiles/stu1/note',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ studentNote: 'New note', noteVersion: 1 }),
        })
      );

      await studentsApi.getStudentLogs('monitor', 'stu1');
      expect(reqMock).toHaveBeenNthCalledWith(4, '/api/dream/v1/monitor/student-profiles/stu1/logs');
    });
  });

  describe('Route Guards for Student Views', () => {
    it('allows each role into its own student route and blocks cross-role access', async () => {
      const store = useAuthStore();
      store.token = 'jwt-token';
      store.user = {
        id: 'accParent001',
        email: 'parent@topee.top',
        roles: ['parent'],
        effectiveRoles: ['parent'],
        activeWorkspace: 'parent',
      } as unknown as typeof store.user;

      const nextParent = jest.fn() as unknown as NavigationGuardNext;
      await authBeforeEach(
        createMockRoute({
          path: '/parent/students',
          name: 'parent-students',
          meta: { requiresAuth: true, allowedRoles: ['parent'] },
        }),
        createMockRoute(),
        nextParent
      );
      expect(nextParent).toHaveBeenCalledWith();

      const nextAdmin = jest.fn() as unknown as NavigationGuardNext;
      await authBeforeEach(
        createMockRoute({
          path: '/admin/students',
          name: 'admin-students',
          meta: { requiresAuth: true, allowedRoles: ['admin'] },
        }),
        createMockRoute(),
        nextAdmin
      );
      expect(nextAdmin).toHaveBeenCalledWith({ name: 'home' });

      const nextMonitor = jest.fn() as unknown as NavigationGuardNext;
      await authBeforeEach(
        createMockRoute({
          path: '/monitor/students',
          name: 'monitor-students',
          meta: { requiresAuth: true, allowedRoles: ['monitor'] },
        }),
        createMockRoute(),
        nextMonitor
      );
      expect(nextMonitor).toHaveBeenCalledWith({ name: 'home' });
    });
  });
});
