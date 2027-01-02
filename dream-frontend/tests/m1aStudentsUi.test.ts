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
      const createSrc = readView('students/StudentCreateView.vue');
      expect(src).toContain('data-testid="card-qr-lightbox-img"');
      expect(src).toContain('DreamImagePreviewModal');
      expect(src).toContain('openAvatarPreview(avatarUrlMap[student.id], student.nickname)');
      expect(src).not.toContain('fixed inset-0');
      expect(src).not.toContain('text-slate-400');

      expect(createSrc).toContain('DreamImagePreviewModal');
      expect(createSrc).toContain('openAvatarPreview(');
      expect(createSrc).toContain('officialAvatarPreviewUrl');
      expect(createSrc).not.toContain('fixed inset-0');
      expect(createSrc).not.toContain('text-slate-400');
    });

    it('StudentDetailView triggers openQrLightbox on QR thumbnail click and StudentClassinQrField opens DreamImagePreviewModal', () => {
      const detailSrc = readView('students/StudentDetailView.vue');
      expect(detailSrc).toContain('data-testid="drawer-qr-thumbnail-btn"');
      expect(detailSrc).toContain('@click="openQrLightbox"');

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

  describe('StudentDetailView M1A Note Folding & M1E Courseware Read-only Entry', () => {
    const drawerSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/views/students/StudentDetailView.vue'),
      'utf8'
    );

    it('enforces the 3000-character note limit with the shared textarea primitive', () => {
      expect(drawerSrc).toContain('DreamFormTextarea');
      expect(drawerSrc).toContain(':maxlength="3000"');
      expect(drawerSrc).not.toContain('<textarea');
      expect(drawerSrc).toContain(':show-count="false"');
      expect(drawerSrc).toContain('noteDraft.value.length > 3000');
      expect(drawerSrc).toContain("t('students.validation.noteMaxLength')");
      expect(drawerSrc).toContain('data-testid="drawer-edit-note-btn"');
      expect(drawerSrc).toContain('data-testid="drawer-note-counter"');
      expect(drawerSrc).toContain("t('students.noteCount'");
      expect(drawerSrc).toContain('function startNoteEdit');
      expect(drawerSrc).toContain('function cancelNoteEdit');
      expect(drawerSrc).toContain('editingNote');
    });

    it('renders a 64-character flattened preview with line-clamp-2 and expand/collapse', () => {
      expect(drawerSrc).toContain('line-clamp-2');
      expect(drawerSrc).toContain('function buildNotePreview');
      expect(drawerSrc).toContain('max = 64');
      expect(drawerSrc).toContain('slice(0, max)');
      expect(drawerSrc).toContain("replace(/\\r?\\n/g, ' ')");
      expect(drawerSrc).toContain('whitespace-pre-line');
      expect(drawerSrc).toContain('noteExpandable');
      expect(drawerSrc).toContain("t('students.expandNote')");
      expect(drawerSrc).toContain("t('students.collapseNote')");
    });

    it('loads active progress, active coursewares and bound levels for the read-only section', () => {
      expect(drawerSrc).toContain("listLearningProgress('STUDENT', studentId)");
      expect(drawerSrc).toContain("listCoursewares('ACTIVE')");
      expect(drawerSrc).toContain('listCoursewareLevels(coursewareId, false)');
      expect(drawerSrc).toContain('Promise.all');
      expect(drawerSrc).toContain('data-testid="drawer-courseware-section"');
      expect(drawerSrc).toContain("t('students.courseware.title')");
      expect(drawerSrc).toContain("t('students.courseware.empty')");
      expect(drawerSrc).toContain("t('students.courseware.readOnlyHint')");
      expect(drawerSrc).toContain("t('students.courseware.count'");
      expect(drawerSrc).toContain('v-if="!coursewareLoadFailed"');
      expect(drawerSrc).toContain('coursewareName(item.coursewareId)');
      expect(drawerSrc).toContain('coursewareLevelName(item.currentLevelId)');
    });

    it('guards drawer and courseware loads with a generation token', () => {
      expect(drawerSrc).toContain('loadGeneration');
      expect(drawerSrc).toContain('++loadGeneration');
      expect(drawerSrc).toContain('isCurrentLoad(generation, requestedStudentId)');
      expect(drawerSrc).toContain('void loadCoursewareSection(requestedStudentId, generation)');
      expect(drawerSrc).toContain(
        'await Promise.all([refreshAvatarPreview(generation), refreshQrPreview(generation)])'
      );
      expect(drawerSrc).toContain('isCurrentLoad(generation, studentId)');
    });

    it('guards the note save path against stale responses from a previous student', () => {
      const start = drawerSrc.indexOf('async function handleSaveNote');
      const end = drawerSrc.indexOf('\n// Lifecycle actions', start);
      const saveSrc = drawerSrc.slice(start, end);
      expect(start).toBeGreaterThan(-1);
      expect(saveSrc).toContain('const requestedStudentId = props.studentId');
      expect(saveSrc).toContain('const generation = loadGeneration');
      // Success, error, and savingNote reset assignments are all generation-guarded.
      expect(
        (saveSrc.match(/isCurrentLoad\(generation, requestedStudentId\)/g) ?? []).length
      ).toBeGreaterThanOrEqual(3);
    });

    it('wires inline basic info, contact, QR, and lifecycle actions in StudentDetailView with no preferredScheduleSlots UI', () => {
      expect(drawerSrc).toContain('data-testid="detail-edit-basic-btn"');
      expect(drawerSrc).toContain('data-testid="detail-save-basic-btn"');
      expect(drawerSrc).toContain('data-testid="drawer-edit-contact-btn"');
      expect(drawerSrc).toContain('data-testid="drawer-save-contact-btn"');
      expect(drawerSrc).toContain('data-testid="detail-claim-email-btn"');
      expect(drawerSrc).toContain('data-testid="detail-archive-btn"');
      expect(drawerSrc).toContain('data-testid="detail-reactivate-btn"');
      expect(drawerSrc).toContain('data-testid="detail-delete-btn"');
      expect(drawerSrc).not.toContain('preferredScheduleSlots');
    });

    it('expands courseware process notes earlier than the 64-char student-note preview', () => {
      expect(drawerSrc).toContain('function isProcessNoteExpandable');
      expect(drawerSrc).toContain('raw.length > 32');
      expect(drawerSrc).toContain('v-if="isProcessNoteExpandable(item.processNote)"');
      // The folded student-note preview keeps its own 64-character rule.
      expect(drawerSrc).toContain('const noteExpandable = computed(() => isTextExpandable(savedNote.value))');
      expect(drawerSrc).toContain('v-if="noteExpandable"');
    });

    it('wires editable courseware controls gated by canEditCourseware for admin/monitor/parent on ACTIVE students', () => {
      const sectionStart = drawerSrc.indexOf('drawer-courseware-section');
      const sectionEnd = drawerSrc.indexOf('<!-- 5. Student Note Card');
      expect(sectionStart).toBeGreaterThan(-1);
      expect(sectionEnd).toBeGreaterThan(sectionStart);
      const sectionSrc = drawerSrc.slice(sectionStart, sectionEnd);

      expect(drawerSrc).toContain('const canEditCourseware = computed(');
      expect(drawerSrc).toContain('isActive.value');
      expect(drawerSrc).toContain(
        "props.role === 'admin' || props.role === 'monitor' || props.role === 'parent'"
      );
      expect(drawerSrc).toContain('!isArchived.value &&');
      expect(sectionSrc).toContain('v-if="canEditCourseware"');
      expect(sectionSrc).toContain('data-testid="drawer-courseware-config-btn"');
      expect(sectionSrc).toContain(':data-testid="`drawer-courseware-progress-btn-${item.id}`"');
      expect(sectionSrc).toContain('openProgressSheet(item)');
      expect(sectionSrc).toContain("t('students.courseware.readOnly')");
      expect(drawerSrc).toContain('v-if="!canEditCourseware"');
      expect(drawerSrc).toContain("t('students.courseware.readOnlyHint')");
      expect(sectionSrc).toContain('isCoursewareDisabled(item)');
      expect(sectionSrc).toContain('isLevelDisabled(item)');
      expect(sectionSrc).toContain("t('students.courseware.disabledTag')");
      expect(sectionSrc).toContain("t('students.courseware.configBtn')");
      expect(sectionSrc).toContain("t('students.courseware.progressBtn')");
      expect(drawerSrc).not.toContain('createLearningProgress');
      expect(drawerSrc).toContain('bindLearningProgress');
      expect(drawerSrc).toContain('updateLearningProgress');
      expect(drawerSrc).toContain('removeLearningProgress');
    });

    it('wires the courseware config sheet with active bindings, 6-limit, optional initial level, refresh and parent remove confirmation', () => {
      expect(drawerSrc).toContain('configSheetVisible');
      expect(drawerSrc).toContain("bindLearningProgress('STUDENT', requestedStudentId");
      expect(drawerSrc).toContain('coursewareId: configCoursewareId.value');
      expect(drawerSrc).toContain('currentLevelId: configLevelId.value || null');
      expect(drawerSrc).toContain("processNote: ''");
      expect(drawerSrc).toContain('sortOrder: activeLearningProgress.value.length');
      expect(drawerSrc).toContain('boundCoursewareIdSet');
      expect(drawerSrc).toContain('!boundCoursewareIdSet.value.has(courseware.id)');
      expect(drawerSrc).toContain('canAddCourseware');
      expect(drawerSrc).toContain('activeLearningProgress.value.length < 6');
      expect(drawerSrc).toContain("t('students.courseware.limitHint')");
      expect(drawerSrc).toContain('listCoursewareLevels(coursewareId, true)');
      expect(drawerSrc).toContain('configCoursewareSelectOptions');
      expect(drawerSrc).toContain('configLevelSelectOptions');
      expect(drawerSrc).toContain('DreamDrawerSelect');
      expect(drawerSrc).toContain("props.role === 'parent'");
      expect(drawerSrc).toContain('removeConfirmVisible');
      expect(drawerSrc).toContain("t('students.courseware.removeConfirmDesc')");
      expect(drawerSrc).toContain('removeLearningProgress(item.id)');
      const removeBtnStart = drawerSrc.indexOf('drawer-courseware-remove-btn-${item.id}');
      expect(removeBtnStart).toBeGreaterThan(-1);
      const removeBtnBlock = drawerSrc.slice(Math.max(0, removeBtnStart - 220), removeBtnStart + 60);
      expect(removeBtnBlock).toContain('v-if="props.role !== \'teacher\'"');
      expect(drawerSrc).toContain('configError');
      expect(drawerSrc).toContain('await loadCoursewareSection(requestedStudentId, generation)');
    });

    it('wires the progress sheet with 3000-char note, disabled-level fallback, parent level confirmation and stale conflict handling', () => {
      expect(drawerSrc).toContain('progressSheetVisible');
      expect(drawerSrc).toContain('updateLearningProgress(item.id');
      expect(drawerSrc).toContain('currentLevelId: progressLevelId.value || null');
      expect(drawerSrc).toContain('processNote: progressNoteDraft.value');
      expect(drawerSrc).toContain('version: item.version');
      expect(drawerSrc).toContain('buildProgressLevelOptions');
      expect(drawerSrc).toContain('progressLevelOptions');
      expect(drawerSrc).toContain("t('students.courseware.noActiveLevelHint')");
      expect(drawerSrc).toContain('listCoursewareLevels(item.coursewareId, true)');
      expect(drawerSrc).toContain(':maxlength="3000"');
      expect(drawerSrc).toContain('show-count');
      expect(drawerSrc).toContain('progressNoteDraft.value.length > 3000');
      expect(drawerSrc).toContain('progressNoteEnglishHint');
      expect(drawerSrc).toContain('levelConfirmVisible');
      expect(drawerSrc).toContain('const levelChanged = nextLevelId !== (item.currentLevelId ?? null)');
      expect(drawerSrc).toContain("props.role === 'parent' && levelChanged");
      expect(drawerSrc).toContain('levelChangeConfirmDesc');
      expect(drawerSrc).toContain("extractApiErrorCode(err) === 'STALE_DATA_CONFLICT'");
      expect(drawerSrc).toContain("t('errors.STALE_DATA_CONFLICT')");
      expect(drawerSrc).toContain('formatRelativeTime');
      expect(drawerSrc).toContain('progressLastUpdatedText');
      expect(drawerSrc).toContain('primaryTeacherProfileId');
      expect(drawerSrc).toContain('isStale180d');
      expect(drawerSrc).toContain('loadCoursewareSection(requestedStudentId, generation)');
      expect(drawerSrc).toContain('role.trim().toLowerCase()');
    });

    it('defines Phase 4 courseware edit, confirmation, disabled-tag and progress-hint labels in both locales', () => {
      setLocale('zh-CN');
      expect(i18n.global.t('students.courseware.configBtn')).toBe('配置课件');
      expect(i18n.global.t('students.courseware.progressBtn')).toBe('更新进度');
      expect(i18n.global.t('students.courseware.addBtn')).toBe('+ 添加在学课件');
      expect(i18n.global.t('students.courseware.limitHint')).toContain('6');
      expect(i18n.global.t('students.courseware.disabledTag')).toBe('[已停用]');
      expect(i18n.global.t('students.courseware.removeConfirmDesc')).toBe(
        '移除后将同步通知负责授课的老师与班长，确认移除吗？'
      );
      expect(
        i18n.global.t('students.courseware.levelChangeConfirmDesc', {
          courseware: '自然拼读',
          newLevel: 'Stage 2',
        })
      ).toBe('修改级别将同步通知授课老师按新级别备课，确认将《自然拼读》调整为《Stage 2》吗？');
      expect(i18n.global.t('students.courseware.noActiveLevelHint')).toBe('暂无可用新级别可切');
      expect(i18n.global.t('students.courseware.progressNoteEnglishHint')).toBe(
        '请尽量填写英文，便于老师看懂'
      );
      expect(i18n.global.t('students.courseware.progressNoteFieldLabel')).toContain('3000');
      expect(i18n.global.t('students.courseware.staleWarning')).toContain('180');
      expect(i18n.global.t('students.courseware.roleLabels.parent')).toBe('家长');
      expect(
        i18n.global.t('students.courseware.primaryTeacherUpdatedAt', { time: '5 分钟前' })
      ).toBe('最近老师更新：5 分钟前');
      expect(i18n.global.t('students.courseware.primaryTeacherRecorded')).toBe(
        '已有授课老师更新记录'
      );

      setLocale('en-US');
      expect(i18n.global.t('students.courseware.configBtn')).toBe('Configure Courseware');
      expect(i18n.global.t('students.courseware.progressBtn')).toBe('Update Progress');
      expect(i18n.global.t('students.courseware.addBtn')).toBe('+ Add Courseware');
      expect(i18n.global.t('students.courseware.limitHint')).toContain('6');
      expect(i18n.global.t('students.courseware.disabledTag')).toBe('[Disabled]');
      expect(i18n.global.t('students.courseware.removeConfirmDesc')).toBeTruthy();
      const enLevelChangeDesc = i18n.global.t('students.courseware.levelChangeConfirmDesc', {
        courseware: 'Phonics',
        newLevel: 'Stage 2',
      });
      expect(enLevelChangeDesc).toContain('Phonics');
      expect(enLevelChangeDesc).toContain('Stage 2');
      expect(enLevelChangeDesc).not.toContain('《');
      expect(i18n.global.t('students.courseware.noActiveLevelHint')).toBeTruthy();
      expect(i18n.global.t('students.courseware.progressNoteEnglishHint')).toBeTruthy();
      expect(i18n.global.t('students.courseware.progressNoteFieldLabel')).toContain('3000');
      expect(i18n.global.t('students.courseware.staleWarning')).toContain('180');
      expect(i18n.global.t('students.courseware.roleLabels.parent')).toBe('Parent');
      expect(
        i18n.global.t('students.courseware.primaryTeacherUpdatedAt', { time: '5m ago' })
      ).toBe('Last teacher update: 5m ago');
      expect(i18n.global.t('students.courseware.primaryTeacherRecorded')).toBe(
        'Teacher update recorded'
      );
      setLocale('zh-CN');
    });

    it('defines zh-CN and en-US note and courseware labels', () => {
      setLocale('zh-CN');
      expect(i18n.global.t('students.editNote')).toBe('编辑备注');
      expect(i18n.global.t('students.cancelEditNote')).toBe('取消编辑');
      expect(i18n.global.t('students.expandNote')).toBe('展开全文');
      expect(i18n.global.t('students.collapseNote')).toBe('收起');
      expect(i18n.global.t('students.validation.noteMaxLength')).toContain('3000');
      expect(i18n.global.t('students.courseware.title')).toBe('在学课件');
      expect(i18n.global.t('students.courseware.empty')).toBe('尚未配置在学课件');
      expect(i18n.global.t('students.courseware.readOnlyHint')).toContain('仅供查看');
      expect(i18n.global.t('students.courseware.count', { count: 2 })).toBe('2 / 6');
      expect(i18n.global.t('students.courseware.unknownCourseware')).toBe('未知课件');
      expect(i18n.global.t('students.courseware.loadFailed')).toContain('加载失败');
      expect(i18n.global.t('students.courseware.readOnly')).toBe('只读');
      expect(i18n.global.t('students.courseware.noProcessNote')).toBe('暂未记录进度备注');
      expect(i18n.global.t('students.noteEmpty')).toBe('暂无学生备注');
      expect(i18n.global.t('students.archivedReadonlyHint')).toContain('只读');
      expect(i18n.global.t('students.readOnly')).toBe('只读');

      setLocale('en-US');
      expect(i18n.global.t('students.editNote')).toBe('Edit Note');
      expect(i18n.global.t('students.cancelEditNote')).toBe('Cancel Edit');
      expect(i18n.global.t('students.expandNote')).toBe('Expand');
      expect(i18n.global.t('students.collapseNote')).toBe('Collapse');
      expect(i18n.global.t('students.validation.noteMaxLength')).toContain('3000');
      expect(i18n.global.t('students.courseware.title')).toBe('Courseware');
      expect(i18n.global.t('students.courseware.empty')).toBe('No courseware configured');
      expect(i18n.global.t('students.courseware.readOnlyHint')).toContain('view-only');
      expect(i18n.global.t('students.courseware.count', { count: 2 })).toBe('2 / 6');
      expect(i18n.global.t('students.courseware.unknownCourseware')).toBe(
        'Unknown Courseware'
      );
      expect(i18n.global.t('students.courseware.loadFailed')).toContain(
        'Failed to load courseware'
      );
      expect(i18n.global.t('students.courseware.readOnly')).toBe('Read-only');
      expect(i18n.global.t('students.courseware.noProcessNote')).toBe('No process note yet');
      expect(i18n.global.t('students.noteEmpty')).toBe('No student note');
      expect(i18n.global.t('students.archivedReadonlyHint')).toContain('read-only');
      expect(i18n.global.t('students.readOnly')).toBe('Read-only');
    });

    it('keeps the copyright header, no <style> block, and no raw overlay', () => {
      expect(drawerSrc.split('\n')[0]).toContain('(c) 2024-2026 Topee');
      expect(drawerSrc).not.toContain('<style');
      expect(drawerSrc).not.toContain('fixed inset-0');
    });
  });

  describe('M1A Student List Closure Contracts', () => {
    const viewSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/views/students/StudentListView.vue'),
      'utf8'
    );
    const createSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/views/students/StudentCreateView.vue'),
      'utf8'
    );
    const detailSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/views/students/StudentDetailView.vue'),
      'utf8'
    );
    const routerSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/router/index.ts'),
      'utf8'
    );
    const apiSrc = fs.readFileSync(path.resolve(__dirname, '../src/api/students.ts'), 'utf8');

    it('keeps realName optional on the official create form while retaining the 32-character cap', () => {
      expect(createSrc).toContain(':maxlength="32"');
      expect(createSrc).toContain('v-model="officialForm.realName"');
      expect(createSrc).not.toContain('errors.realName =');
      expect(viewSrc).not.toContain('openEditOfficialModal');
      expect(viewSrc).not.toContain('card-staff-edit-btn');
      expect(viewSrc).not.toContain('preferredScheduleSlots');
    });

    it('syncs list filters to URL query and defines /teacher/students/:id on workbench tab', () => {
      expect(viewSrc).toContain('syncFiltersFromQuery');
      expect(viewSrc).toContain('buildFilterQuery');
      expect(viewSrc).toContain('router.replace({ query: next })');
      expect(viewSrc).not.toContain('data-testid="card-archive-btn"');
      expect(routerSrc).toContain("path: '/teacher/students/:id'");
      const teacherDetailBlockStart = routerSrc.indexOf("path: '/teacher/students/:id'");
      const teacherDetailBlock = routerSrc.slice(teacherDetailBlockStart, teacherDetailBlockStart + 320);
      expect(teacherDetailBlock).toContain("activeTab: 'workbench'");
    });

    it('exposes staff delete, admin monitor associations, and teacher cycle count API types', () => {
      expect(apiSrc).toContain('deleteStaffStudent');
      expect(apiSrc).toContain('StudentMonitorAssociationDto');
      expect(apiSrc).toContain('monitorAssociations: StudentMonitorAssociationDto[]');
      expect(apiSrc).toContain('completedCount: number;');
      expect(apiSrc).toContain('totalCount: number;');
      expect(apiSrc).toContain(
        "`/api/dream/v1/${role}/student-profiles/${encodeURIComponent(id)}`"
      );
    });

    it('loads admin monitors and filters admin cards by monitor association while delegating delete to StudentDetailView', () => {
      expect(viewSrc).toContain('listAdminMonitors');
      expect(viewSrc).toContain('selectedMonitorFilter');
      expect(viewSrc).toContain('monitorFilterOptions');
      expect(viewSrc).toContain("t('students.monitorFilterAll')");
      expect(viewSrc).toContain('DreamDrawerSelect');
      expect(viewSrc).toContain('monitorAssociations');
      expect(viewSrc).toContain('data-testid="card-monitor-tag"');
      expect(viewSrc).not.toContain('data-testid="card-staff-delete-btn"');
      expect(detailSrc).toContain('deleteStaffStudent');
      expect(detailSrc).toContain('data-testid="detail-delete-btn"');
      expect(detailSrc).toContain('const canDelete = computed(');
    });

    it('skips blank monitor display names so no empty tag chip renders', () => {
      const start = viewSrc.indexOf('function getMonitorTagView');
      const end = viewSrc.indexOf('\nfunction compareStudentEnglishName', start);
      const tagSrc = viewSrc.slice(start, end);
      expect(start).toBeGreaterThan(-1);
      expect(tagSrc).toContain('const displayName = association.displayName.trim()');
      expect(tagSrc).toContain('if (!displayName) continue;');
      expect(tagSrc).toContain('names.push(displayName)');
    });

    it('renders the five archive-blocked asset details in the required order in StudentDetailView', () => {
      expect(detailSrc).toContain('ARCHIVE_BLOCKED_ACTIVE_ASSETS');
      expect(detailSrc).toContain('archiveBlockedDetails');
      expect(detailSrc).toContain('data-testid="archive-blocked-details"');

      const orderedKeys = [
        'unscheduledLessons',
        'scheduledLessons',
        'renewalHolds',
        'activeOrders',
        'unsettledSettlements',
      ];
      const start = detailSrc.indexOf('const ARCHIVE_BLOCKED_ITEM_KEYS');
      const block = detailSrc.slice(start, detailSrc.indexOf('] as const', start));
      let previousIndex = -1;
      for (const key of orderedKeys) {
        const keyIndex = block.indexOf(`'${key}'`);
        expect(keyIndex).toBeGreaterThan(previousIndex);
        previousIndex = keyIndex;
      }
      expect(detailSrc).toContain('t(`students.archiveBlocked.items.${itemKey}`)');
      expect(detailSrc).toContain("t('students.archiveBlocked.hint')");
    });

    it('shows teacher cycle progress with a completed/total type guard', () => {
      expect(viewSrc).toContain('isTeacherCycleStudent');
      expect(viewSrc).toContain('teacherCycleText');
      expect(viewSrc).toContain("t('students.teacherCycleProgress'");
      expect(viewSrc).toContain("t('students.teacherCycleEmpty')");
      expect(viewSrc).toContain('data-testid="card-teacher-cycle"');
    });

    it('matches englishName in search and sorts non-parent lists A-Z with localeCompare', () => {
      expect(viewSrc).toContain('student.englishName.toLowerCase().includes(q)');
      expect(viewSrc).toContain('compareStudentEnglishName');
      expect(viewSrc).toContain('.sort(compareStudentEnglishName)');
      expect(viewSrc).toContain("sensitivity: 'base'");
      expect(viewSrc).toContain('a.id.localeCompare(b.id)');
    });

    it('preserves the students-origin schedule entry and never hand-writes styles', () => {
      expect(viewSrc).toContain("query: { studentProfileId: student.id, from: 'students' }");
      expect(viewSrc.split('\n')[0]).toContain('(c) 2024-2026 Topee');
      expect(viewSrc).not.toContain('<style');
      expect(viewSrc).not.toContain('fixed inset-0');
    });

    it('defines zh-CN and en-US labels for archive details, teacher cycle, monitor filter, and staff delete', () => {
      setLocale('zh-CN');
      expect(i18n.global.t('students.teacherCycleProgress', { completed: 3, total: 5 })).toBe(
        '本轮 已上3次/共5次'
      );
      expect(i18n.global.t('students.teacherCycleEmpty')).toBe('暂无本轮排课');
      expect(i18n.global.t('students.archiveBlocked.title')).toContain('未清零');
      expect(i18n.global.t('students.archiveBlocked.items.unscheduledLessons')).toContain('未排期');
      expect(i18n.global.t('students.archiveBlocked.items.scheduledLessons')).toContain('未结课');
      expect(i18n.global.t('students.archiveBlocked.items.renewalHolds')).toContain('续费');
      expect(i18n.global.t('students.archiveBlocked.items.activeOrders')).toContain('购课单');
      expect(i18n.global.t('students.archiveBlocked.items.unsettledSettlements')).toContain('异常');
      expect(i18n.global.t('students.archiveBlocked.hint')).toContain('清空');
      expect(i18n.global.t('students.monitorFilterAll')).toBe('全部班长');
      expect(i18n.global.t('students.monitorFilterLabel')).toBe('按班长筛选');
      expect(i18n.global.t('students.staffDeleteConfirmDesc', { name: 'AliceZ8' })).toContain(
        'AliceZ8'
      );

      setLocale('en-US');
      expect(i18n.global.t('students.teacherCycleProgress', { completed: 3, total: 5 })).toBe(
        'This cycle: 3/5 lessons completed'
      );
      expect(i18n.global.t('students.teacherCycleEmpty')).toBe(
        'No lessons scheduled this cycle'
      );
      expect(i18n.global.t('students.archiveBlocked.title')).toContain('active assets remain');
      expect(i18n.global.t('students.archiveBlocked.items.unscheduledLessons')).toContain(
        'Unscheduled'
      );
      expect(i18n.global.t('students.archiveBlocked.items.scheduledLessons')).toContain(
        'not yet completed'
      );
      expect(i18n.global.t('students.archiveBlocked.items.renewalHolds')).toContain('Renewal');
      expect(i18n.global.t('students.archiveBlocked.items.activeOrders')).toContain('Orders');
      expect(i18n.global.t('students.archiveBlocked.items.unsettledSettlements')).toContain(
        'Unsettled'
      );
      expect(i18n.global.t('students.archiveBlocked.hint')).toContain('Clear the above');
      expect(i18n.global.t('students.monitorFilterAll')).toBe('All Monitors');
      expect(i18n.global.t('students.monitorFilterLabel')).toBe('Filter by Monitor');
      expect(i18n.global.t('students.staffDeleteConfirmDesc', { name: 'AliceZ8' })).toContain(
        'AliceZ8'
      );
      setLocale('zh-CN');
    });

    it('routes admin and monitor to /calendar with from=students in StudentDetailView.goToSchedule', () => {
      const start = detailSrc.indexOf('function goToSchedule(): void {');
      const end = detailSrc.indexOf('function goToAvailabilityBoard(): void {');
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);

      const fnSource = detailSrc
        .slice(start, end)
        .replace('function goToSchedule(): void', 'function goToSchedule()');

      const runGoToSchedule = (role: string, studentId: string, profileId?: string) => {
        const push = jest.fn();
        const runner = new Function(
          'props',
          'drawer',
          'router',
          `${fnSource}; goToSchedule();`
        );
        runner(
          { role, studentId },
          { value: profileId ? { profile: { id: profileId } } : null },
          { push }
        );
        return push;
      };

      for (const staffRole of ['admin', 'monitor'] as const) {
        const push = runGoToSchedule(staffRole, 'stu-fallback', 'stu-profile-1');
        expect(push).toHaveBeenCalledTimes(1);
        expect(push).toHaveBeenCalledWith({
          path: '/calendar',
          query: { studentProfileId: 'stu-profile-1', from: 'students' },
        });
      }

      for (const familyOrTeacherRole of ['parent', 'teacher'] as const) {
        const push = runGoToSchedule(familyOrTeacherRole, 'stu-fallback', 'stu-profile-2');
        expect(push).toHaveBeenCalledTimes(1);
        expect(push).toHaveBeenCalledWith({
          path: `/${familyOrTeacherRole}/schedule`,
          query: { studentProfileId: 'stu-profile-2' },
        });
      }
    });
  });
});
