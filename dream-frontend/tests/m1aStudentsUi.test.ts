/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { setActivePinia, createPinia } from 'pinia';
import type { NavigationGuardNext, RouteLocationNormalized } from 'vue-router';
import { authBeforeEach } from '../src/router/guard';
import { useAuthStore } from '../src/stores/auth';
import * as authApi from '../src/api/auth';
import * as fileApi from '../src/api/file';
import * as studentsApi from '../src/api/students';
import {
  fetchStudentClassinQrReadUrl,
  resolveStudentContact,
  validateContactInfo,
} from '../src/utils/studentContact';
import i18n, { setLocale } from '../src/i18n';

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
    it('hides realName, contactInfo, trialContact, schedulePrefs, and logs for teacher', () => {
      const rules = studentsApi.getStudentRoleVisibility('teacher');
      expect(rules.canSeeRealName).toBe(false);
      expect(rules.canSeeContactInfo).toBe(false);
      expect(rules.canEditContactInfo).toBe(false);
      expect(rules.canSeeTrialContact).toBe(false);
      expect(rules.canSeeSchedulePrefs).toBe(false);
      expect(rules.canSeeLogs).toBe(false);
      expect(rules.canClaimByEmail).toBe(false);
    });

    it('hides trialContact and logs for parent while allowing contactInfo, self-claim and official creation', () => {
      const rules = studentsApi.getStudentRoleVisibility('parent');
      expect(rules.canSeeRealName).toBe(true);
      expect(rules.canSeeContactInfo).toBe(true);
      expect(rules.canEditContactInfo).toBe(true);
      expect(rules.canSeeTrialContact).toBe(false);
      expect(rules.canSeeLogs).toBe(false);
      expect(rules.canSelfClaim).toBe(true);
      expect(rules.canCreateOfficial).toBe(true);
    });

    it('allows logs, contactInfo, trialContact, and claimByEmail for monitor and admin', () => {
      for (const role of ['monitor', 'admin'] as const) {
        const rules = studentsApi.getStudentRoleVisibility(role);
        expect(rules.canSeeRealName).toBe(true);
        expect(rules.canSeeContactInfo).toBe(true);
        expect(rules.canEditContactInfo).toBe(true);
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

    it('calls monitor and admin student profile PATCH endpoints for contact & ClassIn QR updates', async () => {
      const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
      reqMock
        .mockResolvedValueOnce({ data: { id: 'stu1', contactInfo: 'wx_mon_001', classinQrKey: 'qr1.webp' } })
        .mockResolvedValueOnce({ data: { id: 'stu2', contactInfo: '13900001111', classinQrKey: null } });

      await studentsApi.updateMonitorStudent('stu1', {
        contactInfo: 'wx_mon_001',
        classinQrKey: 'qr1.webp',
      });
      expect(reqMock).toHaveBeenNthCalledWith(
        1,
        '/api/dream/v1/monitor/student-profiles/stu1',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ contactInfo: 'wx_mon_001', classinQrKey: 'qr1.webp' }),
        })
      );

      await studentsApi.updateAdminStudent('stu2', {
        contactInfo: '13900001111',
        classinQrKey: null,
        realName: '小二',
        age: 9,
      });
      expect(reqMock).toHaveBeenNthCalledWith(
        2,
        '/api/dream/v1/admin/student-profiles/stu2',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({
            contactInfo: '13900001111',
            classinQrKey: null,
            realName: '小二',
            age: 9,
          }),
        })
      );
    });
  });

  describe('Contact Info Validation, Resolution & ClassIn QR Private Read Helper', () => {
    it('validates 3-64 character trimmed contact info', () => {
      expect(validateContactInfo('')).toBe('required');
      expect(validateContactInfo('   ')).toBe('required');
      expect(validateContactInfo('ab')).toBe('length');
      expect(validateContactInfo('  ab  ')).toBe('length');
      expect(validateContactInfo('a'.repeat(65))).toBe('length');
      expect(validateContactInfo('138')).toBeNull();
      expect(validateContactInfo('  wx_family_001  ')).toBeNull();
      expect(validateContactInfo('a'.repeat(64))).toBeNull();
    });

    it('resolves contactInfo with fallback to trialContact and strips absent fields on TeacherStudentDto', () => {
      expect(
        resolveStudentContact({
          id: 'stu1',
          contactInfo: '13800001111',
          trialContact: 'old_contact',
        } as studentsApi.MonitorStudentDto)
      ).toBe('13800001111');
      expect(
        resolveStudentContact({
          id: 'stu2',
          contactInfo: '',
          trialContact: 'wx_trial',
        } as studentsApi.MonitorStudentDto)
      ).toBe('wx_trial');
      expect(
        resolveStudentContact({
          id: 'stu3',
          status: 'ACTIVE',
          englishName: 'Alice',
          surnameInitial: 'L',
          age: 8,
          nickname: 'AliceL8',
          gender: 'female',
          avatarKey: null,
          preferredCourseTypeIds: [],
          studentNote: '',
          noteVersion: 1,
          createdAt: '',
          updatedAt: '',
        })
      ).toBe('');
    });

    it('requests signed readUrl with student_classin_qr resourceType', async () => {
      const spy = jest.spyOn(fileApi, 'getPrivateReadUrl').mockResolvedValueOnce({
        readUrl: 'https://s3.example.com/signed-qr',
        key: 'private/dream/students/classin-qr/stu1.webp',
        expiresInSeconds: 180,
      });

      const url = await fetchStudentClassinQrReadUrl(
        'private/dream/students/classin-qr/stu1.webp',
        'stu1'
      );
      expect(spy).toHaveBeenCalledWith({
        key: 'private/dream/students/classin-qr/stu1.webp',
        resourceType: 'student_classin_qr',
        resourceId: 'stu1',
      });
      expect(url).toBe('https://s3.example.com/signed-qr');
      spy.mockRestore();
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

  describe('Avatar & QR Lightbox Contracts across Student, Profile, Home & Monitor Views', () => {
    const readView = (rel: string) => fs.readFileSync(path.resolve(__dirname, '../src/views', rel), 'utf8');

    it('StudentListView preserves card-qr-lightbox-img and opens DreamImagePreviewModal for student avatars', () => {
      const src = readView('students/StudentListView.vue');
      expect(src).toContain('data-testid="card-qr-lightbox-img"');
      expect(src).toContain('DreamImagePreviewModal');
      expect(src).toContain('openAvatarPreview(avatarUrlMap[student.id], student.nickname)');
      expect(src).toContain('openAvatarPreview(officialAvatarPreviewUrl');
      expect(src).not.toContain('fixed inset-0');
      expect(src).not.toContain('text-slate-400');
    });

    it('StudentDrawer triggers openQrLightbox on QR thumbnail click and StudentClassinQrField opens DreamImagePreviewModal', () => {
      const drawerSrc = readView('students/StudentDrawer.vue');
      expect(drawerSrc).toContain('data-testid="drawer-qr-thumbnail-btn"');
      expect(drawerSrc).toContain('@click="openQrLightbox"');

      const qrFieldSrc = readView('students/StudentClassinQrField.vue');
      expect(qrFieldSrc).toContain('DreamImagePreviewModal');
      expect(qrFieldSrc).toContain('previewModalVisible = true');
    });

    it('ProfileView, HomeView, and MonitorManagementView wire avatar and WeChat QR zoom to DreamImagePreviewModal', () => {
      const profileSrc = readView('ProfileView.vue');
      expect(profileSrc).toContain('DreamImagePreviewModal');
      expect(profileSrc).toContain('openImagePreview(profileAvatarUrl');
      expect(profileSrc).toContain('openImagePreview(editAvatarPreviewUrl');
      expect(profileSrc).toContain('openImagePreview(wechatQrPreviewUrl');

      const homeSrc = readView('HomeView.vue');
      expect(homeSrc).toContain('DreamImagePreviewModal');
      expect(homeSrc).toContain('avatarPreviewVisible = true');

      const monitorSrc = readView('staff/MonitorManagementView.vue');
      expect(monitorSrc).toContain('DreamImagePreviewModal');
      expect(monitorSrc).toContain('openLocalQrPreview(selfQrPreviewUrl');
      expect(monitorSrc).toContain('openLocalQrPreview(appointQrPreviewUrl');
      expect(monitorSrc).toContain('openLocalQrPreview(editQrPreviewUrl');
    });
  });

  describe('Student Card "View Schedule" Entry', () => {
    const studentListSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/views/students/StudentListView.vue'),
      'utf8'
    );

    it('renders the schedule entry only for parent ACTIVE and monitor/admin non-ARCHIVED cards', () => {
      expect(studentListSrc).toContain('useRouter');
      expect(studentListSrc).toContain('data-testid="card-view-schedule-btn"');
      expect(studentListSrc).toContain("t('students.viewSchedule')");
      expect(studentListSrc).toContain('canViewSchedule(student)');

      expect(studentListSrc).toContain("if (role.value === 'parent') return student.status === 'ACTIVE';");
      expect(studentListSrc).toContain("if (role.value === 'monitor' || role.value === 'admin') {");
      expect(studentListSrc).toContain("return student.status !== 'ARCHIVED';");

      const gateSrc = studentListSrc.slice(
        studentListSrc.indexOf('function canViewSchedule'),
        studentListSrc.indexOf('function openStudentSchedule')
      );
      expect(gateSrc).toContain('return false;');
      expect(gateSrc).not.toContain("'teacher'");
    });

    it('navigates parent cards to the family schedule and staff cards to the management calendar', () => {
      expect(studentListSrc).toContain("path: '/parent/schedule'");
      expect(studentListSrc).toContain('query: { studentProfileId: student.id }');
      expect(studentListSrc).toContain("path: '/calendar'");
      expect(studentListSrc).toContain("query: { studentProfileId: student.id, from: 'students' }");
    });

    it('keeps the copyright header and forbidden style patterns out of StudentListView', () => {
      expect(studentListSrc.split('\n')[0]).toContain('(c) 2024-2026 Topee');
      expect(studentListSrc).not.toContain('<style');
      expect(studentListSrc).not.toContain('<select');
      expect(studentListSrc).not.toContain('fixed inset-0');
    });

    it('defines zh-CN and en-US schedule entry and access-denied labels', () => {
      setLocale('zh-CN');
      expect(i18n.global.t('students.viewSchedule')).toBe('查看课表');
      expect(i18n.global.t('errors.PROFILE_ACCESS_DENIED')).toBe('无权访问该学员档案');

      setLocale('en-US');
      expect(i18n.global.t('students.viewSchedule')).toBe('View Schedule');
      expect(i18n.global.t('errors.PROFILE_ACCESS_DENIED')).toBe(
        'You do not have access to this student profile'
      );
    });
  });
});
