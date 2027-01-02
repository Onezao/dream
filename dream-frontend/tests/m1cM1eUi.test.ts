/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { setActivePinia, createPinia } from 'pinia';
import type { NavigationGuardNext, RouteLocationNormalized } from 'vue-router';
import { authBeforeEach } from '../src/router/guard';
import { useAuthStore } from '../src/stores/auth';
import i18n, { setLocale } from '../src/i18n';
import { parseApiFormError } from '../src/utils/apiError';
import * as authApi from '../src/api/auth';
import * as fileApi from '../src/api/file';
import * as avatarCrop from '../src/utils/avatarCrop';
import * as classesCoursewareApi from '../src/api/classesCourseware';
import {
  buildTeacherFilterOptions,
  compareGroupClasses,
  formatClassCoursewareSummary,
  isTeacherInService,
  type ClassBoardSortable,
} from '../src/utils/classBoard';
import {
  buildLevelReorderPlan,
  buildProgressLevelOptions,
  moveItemByDirection,
  resolveLocalizedCoursewareName,
} from '../src/utils/coursewareUi';

jest.mock('../src/api/auth', () => {
  const actual = jest.requireActual('../src/api/auth');
  return {
    ...actual,
    request: jest.fn(),
    getMeContext: jest.fn(),
  };
});

jest.mock('../src/api/file', () => {
  const actual = jest.requireActual('../src/api/file');
  return {
    ...actual,
    getPresignedUploadUrl: jest.fn(),
    uploadFileToPresignedUrl: jest.fn(),
  };
});

jest.mock('../src/utils/avatarCrop', () => {
  const actual = jest.requireActual('../src/utils/avatarCrop');
  return {
    ...actual,
    compressImageToWebpMaxWidth: jest.fn(),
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

describe('M1C/M1E Classes, Courseware & Learning Progress Frontend UI', () => {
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

  describe('API Client Helpers', () => {
    it('calls classes, members, coursewares, levels, and learning-progress endpoints', async () => {
      const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
      reqMock.mockResolvedValue({ data: [] });

      await classesCoursewareApi.listClasses({ status: 'ACTIVE', unassignedOnly: true });
      expect(reqMock).toHaveBeenCalledWith(
        '/api/dream/v1/classes?status=ACTIVE&unassignedOnly=true'
      );

      await classesCoursewareApi.createClass({
        name: 'Starter A',
        shortName: 'ST-A',
        monitorProfileId: 'monProf00001',
        feePointsPerLesson: 50,
      });
      expect(reqMock).toHaveBeenCalledWith(
        '/api/dream/v1/classes',
        expect.objectContaining({ method: 'POST' })
      );

      await classesCoursewareApi.bindClassStudent('cls000000001', 'stuProf00001');
      expect(reqMock).toHaveBeenCalledWith(
        '/api/dream/v1/classes/cls000000001/students',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ studentProfileId: 'stuProf00001' }),
        })
      );

      await classesCoursewareApi.listCoursewares('ACTIVE');
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/coursewares?status=ACTIVE');

      await classesCoursewareApi.createCoursewareLevel('cw0000000001', {
        nameEn: 'Level 1',
        sortOrder: 1,
        sampleImageKeys: ['sample/1.webp'],
      });
      expect(reqMock).toHaveBeenCalledWith(
        '/api/dream/v1/coursewares/cw0000000001/levels',
        expect.objectContaining({ method: 'POST' })
      );

      await classesCoursewareApi.updateLearningProgress('lp0000000001', {
        processNote: 'Leo practiced Unit 2',
        version: 1,
        confirmMatchedWords: ['Leo'],
      });
      expect(reqMock).toHaveBeenCalledWith(
        '/api/dream/v1/learning-progress/lp0000000001',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({
            processNote: 'Leo practiced Unit 2',
            version: 1,
            confirmMatchedWords: ['Leo'],
          }),
        })
      );
    });

    it('calls DELETE learning-progress endpoint from removeLearningProgress', async () => {
      const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
      reqMock.mockResolvedValueOnce({
        data: { id: 'lp0000000001', status: 'REMOVED' },
      });

      const removed = await classesCoursewareApi.removeLearningProgress('lp0000000001');
      expect(reqMock).toHaveBeenCalledWith(
        '/api/dream/v1/learning-progress/lp0000000001',
        expect.objectContaining({ method: 'DELETE' })
      );
      expect(removed).toEqual({ id: 'lp0000000001', status: 'REMOVED' });
    });

    it('extracts matchedWords from PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED errors', () => {
      const words = classesCoursewareApi.extractPrivacyConfirmWords({
        response: {
          status: 409,
          data: {
            code: 'PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED',
            details: { matchedWords: ['Leo', '小明'] },
          },
        },
      });
      expect(words).toEqual(['Leo', '小明']);

      const nonPrivacy = classesCoursewareApi.extractPrivacyConfirmWords({
        response: {
          status: 400,
          data: { code: 'PROCESS_NOTE_CONTACT_BLOCKED' },
        },
      });
      expect(nonPrivacy).toBeNull();
    });
  });

  describe('768px WebP Upload Wiring for courseware_cover & courseware_sample', () => {
    it('compresses cover and sample images via compressImageToWebpMaxWidth(file, 768, 1MB)', async () => {
      const compressMock = avatarCrop.compressImageToWebpMaxWidth as jest.MockedFunction<
        typeof avatarCrop.compressImageToWebpMaxWidth
      >;
      const presignMock = fileApi.getPresignedUploadUrl as jest.MockedFunction<
        typeof fileApi.getPresignedUploadUrl
      >;
      const uploadMock = fileApi.uploadFileToPresignedUrl as jest.MockedFunction<
        typeof fileApi.uploadFileToPresignedUrl
      >;

      const webpBlob = new Blob(['webp-bytes'], { type: 'image/webp' });
      compressMock.mockResolvedValue(webpBlob);
      presignMock.mockResolvedValue({
        uploadUrl: 'https://s3.example.com/upload',
        key: 'courseware/cover/abc.webp',
        publicUrl: 'https://st.engtop.top/courseware/cover/abc.webp',
        expiresInSeconds: 300,
      });
      uploadMock.mockResolvedValue();

      const largeRawFile = new File([new Uint8Array(1024)], 'big-cover.png', {
        type: 'image/png',
      });

      const coverKey = await classesCoursewareApi.uploadCoursewareImageAsset(
        'courseware_cover',
        largeRawFile
      );
      expect(coverKey).toBe('https://st.engtop.top/courseware/cover/abc.webp');
      expect(compressMock).toHaveBeenCalledWith(largeRawFile, 768, 1024 * 1024);
      expect(presignMock).toHaveBeenCalledWith({
        bizType: 'courseware_cover',
        contentType: 'image/webp',
        fileSizeBytes: webpBlob.size,
        fileName: 'big-cover.webp',
      });

      presignMock.mockResolvedValueOnce({
        uploadUrl: 'https://s3.example.com/sample',
        key: 'courseware/sample/xyz.webp',
        publicUrl: 'https://st.engtop.top/courseware/sample/xyz.webp',
        expiresInSeconds: 300,
      });
      const sampleKey = await classesCoursewareApi.uploadCoursewareImageAsset(
        'courseware_sample',
        largeRawFile
      );
      expect(sampleKey).toBe('https://st.engtop.top/courseware/sample/xyz.webp');
      expect(presignMock).toHaveBeenCalledWith({
        bizType: 'courseware_sample',
        contentType: 'image/webp',
        fileSizeBytes: webpBlob.size,
        fileName: 'big-cover.webp',
      });
    });
  });

  describe('Router Role Guards', () => {
    it('enforces allowedRoles on /admin/classes, /monitor/classes, /admin/coursewares, /teacher/coursewares', async () => {
      mockStorage.access_token = 'valid-token';
      const store = useAuthStore();
      store.token = 'valid-token';
      store.dreamContext = {
        accountId: 'accTeacher01',
        primaryRole: 'teacher',
        effectiveRoles: ['teacher'],
        adminAccount: null,
        monitorProfile: null,
        teacherProfile: { id: 'tchProf00001', displayName: 'Teacher A', status: 'ACTIVE' },
        preferences: {
          locale: 'zh-CN',
          timezone: 'Asia/Shanghai',
        },
        studentProfiles: [],
      };

      const next = jest.fn() as unknown as NavigationGuardNext;

      await authBeforeEach(
        createMockRoute({
          path: '/admin/classes',
          meta: { requiresAuth: true, allowedRoles: ['admin'] },
        }),
        createMockRoute(),
        next
      );
      expect(next).toHaveBeenCalledWith({ name: 'home' });

      (next as unknown as jest.Mock).mockClear();
      await authBeforeEach(
        createMockRoute({
          path: '/monitor/classes',
          meta: { requiresAuth: true, allowedRoles: ['monitor'] },
        }),
        createMockRoute(),
        next
      );
      expect(next).toHaveBeenCalledWith({ name: 'home' });

      (next as unknown as jest.Mock).mockClear();
      await authBeforeEach(
        createMockRoute({
          path: '/admin/coursewares',
          meta: { requiresAuth: true, allowedRoles: ['admin'] },
        }),
        createMockRoute(),
        next
      );
      expect(next).toHaveBeenCalledWith({ name: 'home' });

      (next as unknown as jest.Mock).mockClear();
      await authBeforeEach(
        createMockRoute({
          path: '/teacher/coursewares',
          name: 'teacher-coursewares',
          meta: { requiresAuth: true, allowedRoles: ['teacher'] },
        }),
        createMockRoute(),
        next
      );
      expect(next).toHaveBeenCalledWith();
    });
  });

  describe('ClassManagementView / ClassDetailView / ClassFormView UI & Error Isolation Contracts', () => {
    const viewPath = path.resolve(__dirname, '../src/views/classes/ClassManagementView.vue');
    const detailPath = path.resolve(__dirname, '../src/views/classes/ClassDetailView.vue');
    const formPath = path.resolve(__dirname, '../src/views/classes/ClassFormView.vue');
    const viewSrc = fs.readFileSync(viewPath, 'utf8');
    const detailSrc = fs.readFileSync(detailPath, 'utf8');
    const formSrc = fs.readFileSync(formPath, 'utf8');

    it('eliminates all raw fixed inset-0 overlays and adheres to UI hygiene', () => {
      for (const src of [viewSrc, detailSrc, formSrc]) {
        expect(src).not.toContain('fixed inset-0');
        expect(src).not.toMatch(/<style[\s>]/i);
        expect(src).not.toContain('text-slate-400');
        expect(src).not.toMatch(/:\s*any\b|\bas\s+any\b|<any>/);
      }
    });

    it('uses DreamModal, DreamDrawerSelect, DreamFormInput, and DreamButton without heavy drawers', () => {
      expect(viewSrc).not.toContain('DreamBottomSheet');
      expect(detailSrc).not.toContain('DreamBottomSheet');
      expect(detailSrc).toContain('DreamModal');
      expect(detailSrc).toContain('DreamDrawerSelect');
      expect(detailSrc).toContain('DreamButton');
      expect(formSrc).toContain('DreamDrawerSelect');
      expect(formSrc).toContain('DreamFormInput');
      expect(formSrc).toContain('DreamButton');
      expect(formSrc).toContain('DreamModal');
    });

    it('uses DreamDrawerSelect for teacherProfileId and monitorProfileId with locked fallback for monitor role', () => {
      expect(formSrc).toContain('v-model="classForm.teacherProfileId"');
      expect(formSrc).toContain('v-model="classForm.monitorProfileId"');
      expect(formSrc).toContain('teacherSelectOptions');
      expect(formSrc).toContain('monitorSelectOptions');
      expect(formSrc).toContain('listAdminTeachers');
      expect(formSrc).toContain('getPublicTeachers');
      expect(formSrc).toContain('listAdminMonitors');
      expect(formSrc).toContain('lockedMonitorDisplayName');
      expect(formSrc).toContain('name="lock-on"');
      expect(formSrc).toContain('teacher.resignationDate');
    });

    it('renders 3-section create/edit form and isolates modal errors from page-level errorMessage', () => {
      expect(formSrc).toContain("classes.sectionBasicInfo");
      expect(formSrc).toContain("classes.sectionCapacity");
      expect(formSrc).toContain("classes.sectionFinance");
      expect(formSrc).toContain('formError');
      expect(detailSrc).toContain('membersError');
      expect(detailSrc).toContain(':error-message="archiveModalError"');
      expect(detailSrc).toContain(':error-message="dissolveModalError"');
      expect(detailSrc).toContain('progressError');
      expect(detailSrc).toContain(':error-message="sensitiveModalError"');
      expect(detailSrc).toContain('parseApiFormError');
      expect(formSrc).toContain('parseApiFormError');

      // Only loadClasses (page-level action) may set errorMessage.value
      const errorMessageAssignments = viewSrc.match(/errorMessage\.value\s*=/g) ?? [];
      expect(errorMessageAssignments.length).toBeLessThanOrEqual(2);
    });

    it('uses DreamModal confirmation before archiving a group class and isolates archive errors inside modal', () => {
      expect(detailSrc).toContain('openArchiveConfirm');
      expect(detailSrc).not.toContain('@click="handleArchive(item)"');
      expect(detailSrc).toContain('showArchiveConfirmModal');
      expect(detailSrc).toContain('archiveModalError');
      expect(detailSrc).toContain("classes.confirmArchiveTitle");
      expect(detailSrc).toContain("classes.confirmArchiveDesc");
      expect(detailSrc).toContain('confirmArchive');
      expect(detailSrc).toContain('variant="danger"');
    });

    it('defines required classes.* i18n keys in both locales using 积分 / Pts', () => {
      setLocale('zh-CN');
      expect(i18n.global.t('classes.pointsUnit')).toBe('积分');
      expect(i18n.global.t('classes.unassignedTeacherOption')).toBe('暂不委任老师（待委任）');
      expect(i18n.global.t('classes.sectionBasicInfo')).toBe('基本信息');
      expect(i18n.global.t('classes.sectionCapacity')).toBe('小班规模');
      expect(i18n.global.t('classes.sectionFinance')).toBe('财务参数');
      expect(i18n.global.t('classes.confirmArchiveTitle')).toBe('确认归档小班');
      expect(i18n.global.t('classes.confirmArchiveDesc', { name: 'KET-A' })).toContain('KET-A');

      setLocale('en-US');
      expect(i18n.global.t('classes.pointsUnit')).toBe('Pts');
      expect(i18n.global.t('classes.unassignedTeacherOption')).toBe('Unassigned (Assign later)');
      expect(i18n.global.t('classes.sectionBasicInfo')).toBe('Basic Info');
      expect(i18n.global.t('classes.sectionCapacity')).toBe('Class Capacity');
      expect(i18n.global.t('classes.sectionFinance')).toBe('Finance');
      expect(i18n.global.t('classes.confirmArchiveTitle')).toBe('Confirm Archive Class');
      expect(i18n.global.t('classes.confirmArchiveDesc', { name: 'KET-A' })).toContain('KET-A');
    });

    it('maps backend class validation errors to classFieldErrors via parseApiFormError', () => {
      setLocale('zh-CN');
      const parsed = parseApiFormError(
        {
          response: {
            status: 400,
            data: {
              code: 'VALIDATION_ERROR',
              fieldErrors: [
                { path: ['maxStudents'], code: 'too_big', message: 'Too big' },
                { path: ['feePointsPerLesson'], code: 'too_small', message: 'Too small' },
              ],
            },
          },
        },
        {
          maxStudents: '最大容纳人数',
          feePointsPerLesson: '单节积分',
        }
      );
      expect(parsed.fieldErrors.maxStudents).toBeTruthy();
      expect(parsed.fieldErrors.feePointsPerLesson).toBeTruthy();
      expect(parsed.summary).toContain('最大容纳人数');
    });
  });

  describe('M1C Class Board helpers, teacher pills, card info & schedule/purchase actions', () => {
    const baseSortable: ClassBoardSortable = {
      id: 'cls000000001',
      name: 'Class',
      status: 'ACTIVE',
      teacherProfileId: 'tch000000001',
      createdAt: '2026-01-01T00:00:00.000Z',
      unscheduledCount: 0,
      remainingLessonCount: 0,
    };
    const mk = (overrides: Partial<ClassBoardSortable>): ClassBoardSortable => ({
      ...baseSortable,
      ...overrides,
    });

    it('sorts unassigned active first, then active assigned by unscheduled flag and remaining lessons, then dissolved/archived, without mutating input', () => {
      const items: ClassBoardSortable[] = [
        mk({ id: 'arch', name: 'A-archived', status: 'ARCHIVED' }),
        mk({ id: 'assigned-b', name: 'Beta', unscheduledCount: 0, remainingLessonCount: 2 }),
        mk({ id: 'dissolved', name: 'A-dissolved', status: 'DISSOLVED_EARLY' }),
        mk({ id: 'assigned-c', name: 'Alpha', unscheduledCount: 1, remainingLessonCount: 5 }),
        mk({ id: 'assigned-d', name: 'Gamma', unscheduledCount: 0, remainingLessonCount: 1 }),
        mk({ id: 'unassigned', name: 'Zeta', teacherProfileId: null }),
      ];
      const originalIds = items.map((item) => item.id);

      const sorted = items.slice().sort(compareGroupClasses);
      expect(sorted.map((item) => item.id)).toEqual([
        'unassigned',
        'assigned-c',
        'assigned-d',
        'assigned-b',
        'dissolved',
        'arch',
      ]);
      expect(items.map((item) => item.id)).toEqual(originalIds);
    });

    it('orders active assigned classes by unscheduled>0 first then remaining lessons ascending', () => {
      const items: ClassBoardSortable[] = [
        mk({ id: 'sched-rem1', name: 'B', unscheduledCount: 0, remainingLessonCount: 1 }),
        mk({ id: 'unsched-rem5', name: 'C', unscheduledCount: 2, remainingLessonCount: 5 }),
        mk({ id: 'sched-rem3', name: 'D', unscheduledCount: 0, remainingLessonCount: 3 }),
        mk({ id: 'unsched-rem2', name: 'A', unscheduledCount: 1, remainingLessonCount: 2 }),
      ];
      const sorted = items.slice().sort(compareGroupClasses);
      expect(sorted.map((item) => item.id)).toEqual([
        'unsched-rem2',
        'unsched-rem5',
        'sched-rem1',
        'sched-rem3',
      ]);
    });

    it('breaks ties by name A→Z case-insensitively, then createdAt desc, then id asc', () => {
      const byName = [
        mk({ id: 'b', name: 'banana' }),
        mk({ id: 'a', name: 'Apple' }),
      ].sort(compareGroupClasses);
      expect(byName.map((item) => item.id)).toEqual(['a', 'b']);

      const byCreated = [
        mk({ id: 'old', name: 'Same', createdAt: '2026-01-01T00:00:00.000Z' }),
        mk({ id: 'new', name: 'Same', createdAt: '2026-02-01T00:00:00.000Z' }),
      ].sort(compareGroupClasses);
      expect(byCreated.map((item) => item.id)).toEqual(['new', 'old']);

      const byId = [
        mk({ id: 'cls000000002', name: 'Same', createdAt: '2026-01-01T00:00:00.000Z' }),
        mk({ id: 'cls000000001', name: 'Same', createdAt: '2026-01-01T00:00:00.000Z' }),
      ].sort(compareGroupClasses);
      expect(byId.map((item) => item.id)).toEqual(['cls000000001', 'cls000000002']);
    });

    it('formats localized one-line courseware summaries with level, excerpt, +N and empty fallback', () => {
      const cw = {
        coursewareId: 'cw0000000001',
        nameZh: '自然拼读',
        nameEn: 'Phonics',
        currentLevelId: 'lvl000000001',
        levelNameEn: 'L1',
        processNoteExcerpt: 'Unit 3',
      };
      expect(formatClassCoursewareSummary({}, 'zh-CN')).toBe('');
      expect(formatClassCoursewareSummary({ activeCoursewares: [] }, 'en-US')).toBe('');
      expect(formatClassCoursewareSummary({ activeCoursewares: [cw] }, 'zh-CN')).toBe(
        '自然拼读 · L1 · Unit 3'
      );
      expect(formatClassCoursewareSummary({ activeCoursewares: [cw] }, 'en-US')).toBe(
        'Phonics · L1 · Unit 3'
      );

      const multi = [cw, { ...cw, coursewareId: 'cw0000000002', nameZh: '阅读', nameEn: 'Reading' }];
      expect(formatClassCoursewareSummary({ activeCoursewares: multi }, 'zh-CN')).toBe(
        '自然拼读 · L1 · Unit 3 (+1门)'
      );
      expect(formatClassCoursewareSummary({ activeCoursewares: multi }, 'en-US')).toBe(
        'Phonics · L1 · Unit 3 (+1)'
      );

      const minimal = {
        ...cw,
        levelNameEn: null,
        processNoteExcerpt: '   ',
      };
      expect(formatClassCoursewareSummary({ activeCoursewares: [minimal] }, 'en-US')).toBe('Phonics');

      const missingEnName = { ...cw, nameEn: '', levelNameEn: null, processNoteExcerpt: '' };
      expect(formatClassCoursewareSummary({ activeCoursewares: [missingEnName] }, 'en-US')).toBe(
        '自然拼读'
      );
      const bothNamesEmpty = { ...cw, nameZh: '', nameEn: '', processNoteExcerpt: '' };
      expect(formatClassCoursewareSummary({ activeCoursewares: [bothNamesEmpty] }, 'en-US')).toBe(
        'L1'
      );
      expect(formatClassCoursewareSummary({ activeCoursewares: [bothNamesEmpty] }, 'zh-CN')).toBe(
        'L1'
      );
      const bothNamesEmptyNoExtras = {
        ...cw,
        nameZh: '',
        nameEn: '',
        levelNameEn: null,
        processNoteExcerpt: '',
      };
      expect(
        formatClassCoursewareSummary({ activeCoursewares: [bothNamesEmptyNoExtras] }, 'en-US')
      ).toBe('');
    });

    it('restricts teacher filter options to eligible in-service teachers', () => {
      const classes = [
        { monitorProfileId: 'mon1', teacherProfileId: 'tch1' },
        { monitorProfileId: 'mon1', teacherProfileId: 'tch1' },
        { monitorProfileId: 'mon1', teacherProfileId: 'tch2' },
        { monitorProfileId: 'mon2', teacherProfileId: 'tch2' },
        { monitorProfileId: 'mon2', teacherProfileId: 'tchFormer' },
        { monitorProfileId: 'mon2', teacherProfileId: null },
        { monitorProfileId: 'mon1', teacherProfileId: null },
      ];
      const names: Record<string, string> = { tch1: 'Zoe', tch2: 'Amy', tchFormer: 'Former' };
      const resolveName = (id: string): string => names[id] ?? id;
      const eligible = new Set(['tch1', 'tch2']);
      const isEligible = (id: string): boolean => eligible.has(id);

      expect(buildTeacherFilterOptions(classes, '', resolveName, 'All Teachers', isEligible)).toEqual([
        { value: '', label: 'All Teachers' },
        { value: 'tch2', label: 'Amy (2)' },
        { value: 'tch1', label: 'Zoe (2)' },
      ]);
      expect(buildTeacherFilterOptions(classes, 'mon1', resolveName, '全部老师', isEligible)).toEqual([
        { value: '', label: '全部老师' },
        { value: 'tch2', label: 'Amy (1)' },
        { value: 'tch1', label: 'Zoe (2)' },
      ]);
      expect(
        buildTeacherFilterOptions(classes, 'mon2', resolveName, 'All Teachers', isEligible)
      ).toEqual([
        { value: '', label: 'All Teachers' },
        { value: 'tch2', label: 'Amy (1)' },
      ]);
    });

    it('treats only ACTIVE and future RESIGNING teachers as in service (UTC+8 calendar day)', () => {
      const nowUtc8Midnight = new Date('2026-06-15T16:30:00Z'); // 2026-06-16 in UTC+8
      expect(isTeacherInService({ status: 'ACTIVE' }, nowUtc8Midnight)).toBe(true);
      expect(isTeacherInService({ status: 'PENDING_BIND' }, nowUtc8Midnight)).toBe(false);
      expect(isTeacherInService({ status: 'ON_LEAVE' }, nowUtc8Midnight)).toBe(false);
      expect(isTeacherInService({ status: 'RESIGNED' }, nowUtc8Midnight)).toBe(false);
      expect(
        isTeacherInService(
          { status: 'RESIGNING', resignationDate: '2026-06-17' },
          nowUtc8Midnight
        )
      ).toBe(true);
      expect(
        isTeacherInService(
          { status: 'RESIGNING', resignationDate: '2026-06-16' },
          nowUtc8Midnight
        )
      ).toBe(false);
      expect(
        isTeacherInService(
          { status: 'RESIGNING', resignationDate: '2026-06-15' },
          nowUtc8Midnight
        )
      ).toBe(false);
    });

    it('builds teacher filter options from scoped classes with counts and A→Z sorted names', () => {
      const classes = [
        { monitorProfileId: 'mon1', teacherProfileId: 'tch1' },
        { monitorProfileId: 'mon1', teacherProfileId: 'tch1' },
        { monitorProfileId: 'mon1', teacherProfileId: 'tch2' },
        { monitorProfileId: 'mon2', teacherProfileId: 'tch2' },
        { monitorProfileId: 'mon2', teacherProfileId: null },
        { monitorProfileId: 'mon1', teacherProfileId: null },
      ];
      const names: Record<string, string> = { tch1: 'Zoe', tch2: 'Amy' };
      const resolveName = (id: string): string => names[id] ?? id;
      const allEligible = (): boolean => true;

      expect(buildTeacherFilterOptions(classes, '', resolveName, 'All Teachers', allEligible)).toEqual([
        { value: '', label: 'All Teachers' },
        { value: 'tch2', label: 'Amy (2)' },
        { value: 'tch1', label: 'Zoe (2)' },
      ]);
      expect(buildTeacherFilterOptions(classes, 'mon1', resolveName, '全部老师', allEligible)).toEqual([
        { value: '', label: '全部老师' },
        { value: 'tch2', label: 'Amy (1)' },
        { value: 'tch1', label: 'Zoe (2)' },
      ]);
    });

    it('ClassManagementView renders teacher pills for monitor and admin, removes teacher drawer select, and resets stale selection', () => {
      const viewSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/views/classes/ClassManagementView.vue'),
        'utf8'
      );
      expect(viewSrc).toContain('buildTeacherFilterOptions');
      expect(viewSrc).toContain('isTeacherInService');
      expect(viewSrc).toContain('isTeacherEligibleForFilter');
      expect(viewSrc).toContain(
        '<DreamFilterPills v-model="teacherFilter" :options="teacherFilterOptions" />'
      );
      expect(viewSrc).toContain("isAdmin.value ? monitorFilter.value : ''");
      expect(viewSrc).toContain('watch([monitorFilter, teacherFilterOptions]');
      expect(viewSrc).toContain("teacherFilter.value = ''");
      expect(viewSrc).not.toMatch(/<DreamDrawerSelect[^>]*v-model="teacherFilter"/);
      expect(viewSrc).toContain('v-model="monitorFilter"');
      expect(viewSrc).toContain('.sort(compareGroupClasses)');
    });

    it('ClassManagementView card shows enrolled count and courseware summary, and schedule/purchase actions follow contract', () => {
      const viewSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/views/classes/ClassManagementView.vue'),
        'utf8'
      );
      expect(viewSrc).toContain('item.activeStudentCount ?? 0');
      expect(viewSrc).toContain('classes.enrolledCountLabel');
      expect(viewSrc).toContain('formatClassCoursewareSummary(item, locale.value)');
      expect(viewSrc).toContain('classes.coursewareSummaryEmpty');
      expect(viewSrc).toContain('class-courseware-summary-');
      expect(viewSrc).toContain('truncate');

      expect(viewSrc).toContain('classes.scheduleBtn');
      expect(viewSrc).toContain(':disabled="!item.teacherProfileId"');
      expect(viewSrc).toContain('if (!item.teacherProfileId) return;');
      expect(viewSrc).toContain('focusTeacherId: item.teacherProfileId');
      expect(viewSrc).toContain('classes.unassignedScheduleHint');
      expect(viewSrc).toContain('class-availability-btn-');

      expect(viewSrc).toContain('classes.purchaseBtn');
      expect(viewSrc).toContain('class-purchase-btn-');
      expect(viewSrc).toContain('@click="openClassPurchase(item)"');
      expect(viewSrc).toContain("path: isAdmin.value ? '/admin/orders/new' : '/monitor/orders/new'");
      expect(viewSrc).toContain("kind: 'GROUP'");
      expect(viewSrc).toContain('classId: item.id');
    });

    it('ClassDetailView refreshes class detail after roster and progress mutations', () => {
      const detailSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/views/classes/ClassDetailView.vue'),
        'utf8'
      );
      const fnBody = (name: string): string => {
        const start = detailSrc.indexOf(`async function ${name}`);
        expect(start).toBeGreaterThan(-1);
        const next = detailSrc.indexOf('\nasync function ', start + 1);
        return detailSrc.slice(start, next === -1 ? undefined : next);
      };

      const refreshBody = fnBody('refreshDetailInPlace');
      expect(refreshBody).toContain('await getClassById(id)');

      for (const mutation of [
        'submitBindStudent',
        'confirmRemoveStudent',
        'submitBindProgress',
        'submitUpdateProgress',
      ]) {
        expect(fnBody(mutation)).toContain('refreshDetailInPlace()');
      }
      expect((detailSrc.match(/refreshDetailInPlace\(\)/g) ?? []).length).toBeGreaterThanOrEqual(4);
    });

    it('OrderCreateView accepts deep-link kind/classId query and OrdersView keeps legacy create redirect', () => {
      const ordersViewSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/views/orders/OrdersView.vue'),
        'utf8'
      );
      const orderCreateSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/views/orders/OrderCreateView.vue'),
        'utf8'
      );
      expect(ordersViewSrc).toContain("route.query.create === '1'");
      expect(ordersViewSrc).toContain('router.replace({ path: `/${rolePrefix.value}/orders/new`, query: nextQuery })');
      expect(orderCreateSrc).toContain("route.query.kind === 'GROUP' ? 'GROUP' : 'ONE_ON_ONE'");
      expect(orderCreateSrc).toContain("typeof route.query.classId === 'string'");
      expect(orderCreateSrc).toContain('createKind.value = queryKind');
      expect(orderCreateSrc).toContain('classId: initialClassId');
      expect(orderCreateSrc).not.toContain('fixed inset-0');
      expect(orderCreateSrc).not.toMatch(/<style[\s>]/i);
      expect(orderCreateSrc).not.toMatch(/:\s*any\b|\bas\s+any\b|<any>/);
    });

    it('classBoard helper has copyright header, no raw any, and new i18n keys exist in both locales', () => {
      const helperSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/utils/classBoard.ts'),
        'utf8'
      );
      expect(helperSrc.startsWith('/** (c) 2024-2026 Topee')).toBe(true);
      expect(helperSrc).not.toMatch(/:\s*any\b|\bas\s+any\b|<any>/);

      setLocale('zh-CN');
      expect(i18n.global.t('classes.scheduleBtn')).toBe('小班排课');
      expect(i18n.global.t('classes.purchaseBtn')).toBe('为本班购课');
      expect(i18n.global.t('classes.unassignedScheduleHint')).toBe(
        '该小班尚未委任授课老师，请先点击【委任老师】选定主讲老师后再排课'
      );
      expect(
        i18n.global.t('classes.enrolledCountLabel', { current: 2, max: 3 })
      ).toBe('已绑定在读学员: 2/3 人');
      expect(i18n.global.t('classes.coursewareSummaryEmpty')).toBeTruthy();
      expect(i18n.global.t('classes.weekCalendarBtn')).toBe('周课表');

      setLocale('en-US');
      expect(i18n.global.t('classes.scheduleBtn')).toBe('Class Scheduling');
      expect(i18n.global.t('classes.purchaseBtn')).toBe('Buy Lessons');
      expect(i18n.global.t('classes.unassignedScheduleHint')).toBeTruthy();
      expect(
        i18n.global.t('classes.enrolledCountLabel', { current: 2, max: 3 })
      ).toBe('Enrolled Students: 2/3');
      expect(i18n.global.t('classes.coursewareSummaryEmpty')).toBeTruthy();
      expect(i18n.global.t('classes.weekCalendarBtn')).toBe('Weekly Schedule');
      setLocale('zh-CN');
    });
  });

  describe('CoursewareLibraryView, CoursewareFormView & CoursewareLevelsView Lightbox Contracts', () => {
    const cwPath = path.resolve(__dirname, '../src/views/courseware/CoursewareLibraryView.vue');
    const cwFormPath = path.resolve(__dirname, '../src/views/courseware/CoursewareFormView.vue');
    const cwLevelsPath = path.resolve(__dirname, '../src/views/courseware/CoursewareLevelsView.vue');
    const cwSrc = fs.readFileSync(cwPath, 'utf8');
    const cwFormSrc = fs.readFileSync(cwFormPath, 'utf8');
    const cwLevelsSrc = fs.readFileSync(cwLevelsPath, 'utf8');

    it('adheres to UI hygiene and integrates DreamImagePreviewModal', () => {
      for (const src of [cwSrc, cwFormSrc, cwLevelsSrc]) {
        expect(src).not.toContain('fixed inset-0');
        expect(src).not.toMatch(/<style[\s>]/i);
        expect(src).not.toContain('text-slate-400');
        expect(src).not.toMatch(/:\s*any\b|\bas\s+any\b|<any>/);
        expect(src).toContain('DreamImagePreviewModal');
        expect(src).toContain(':images="imagePreview.images"');
        expect(src).toContain(':initial-index="imagePreview.initialIndex"');
      }
    });

    it('supports clicking courseware card cover, editor cover, and level sample thumbnails with remove button', () => {
      expect(cwSrc).toContain('openImagePreview([resolveImageUrl(item.coverKey)!]');
      expect(cwFormSrc).toContain('openImagePreview([editorCoverPreviewUrl]');
      expect(cwLevelsSrc).toContain('levelForm.sampleImageKeys');
      expect(cwLevelsSrc).toContain('removeLevelSampleKey');
      expect(cwLevelsSrc).toContain('openLevelSamplePreview(levelForm.sampleImageKeys, idx');
      expect(cwLevelsSrc).toContain('openLevelSamplePreview(lvl.sampleImageKeys, sIdx');
      expect(cwLevelsSrc).toContain('h-10 w-10');
      expect(cwLevelsSrc).toContain('courseware.removeSampleBtn');

      setLocale('zh-CN');
      expect(i18n.global.t('courseware.removeSampleBtn')).toBe('移除');
      setLocale('en-US');
      expect(i18n.global.t('courseware.removeSampleBtn')).toBe('Remove');
    });

    it('keeps the courseware page and card grid within narrow viewport width', () => {
      expect(cwSrc).toContain('mx-auto w-full min-w-0 max-w-4xl space-y-4 px-4 py-4');
      expect(cwSrc).toContain('grid w-full min-w-0 grid-cols-1 gap-3 md:grid-cols-2');
      expect(cwSrc).not.toContain('class="grid gap-3 md:grid-cols-2"');
      expect(cwSrc).toContain('class="flex min-w-0 flex-col justify-between"');
      expect(cwSrc).toContain('<h2 class="truncate text-[16px] font-bold text-slate-900">');
      expect(cwSrc).toContain('<p class="truncate text-[12px] font-medium text-slate-600">');
    });
  });

  describe('M1E Courseware ordering + TeacherNoteEditorSheet upgrade', () => {
    const cwLevelsSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/views/courseware/CoursewareLevelsView.vue'),
      'utf8'
    );
    const noteSheetSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/components/workspace/TeacherNoteEditorSheet.vue'),
      'utf8'
    );

    it('swaps arrays immutably and returns an unchanged copy for out-of-range moves', () => {
      const source = ['a', 'b', 'c'];
      expect(moveItemByDirection(source, 1, 'up')).toEqual(['b', 'a', 'c']);
      expect(moveItemByDirection(source, 1, 'down')).toEqual(['a', 'c', 'b']);
      expect(source).toEqual(['a', 'b', 'c']);
      const edgeUp = moveItemByDirection(source, 0, 'up');
      expect(edgeUp).toEqual(['a', 'b', 'c']);
      expect(edgeUp).not.toBe(source);
      expect(moveItemByDirection(source, 2, 'down')).toEqual(['a', 'b', 'c']);
      expect(moveItemByDirection(source, 9, 'up')).toEqual(['a', 'b', 'c']);
    });

    it('builds explicit sequential sortOrder updates for moved levels and ignores end moves', () => {
      const levels = [
        { id: 'lvl1', sortOrder: 0 },
        { id: 'lvl2', sortOrder: 1 },
        { id: 'lvl3', sortOrder: 2 },
      ];

      const downPlan = buildLevelReorderPlan(levels, 0, 'down');
      expect(downPlan.reordered.map((l) => l.id)).toEqual(['lvl2', 'lvl1', 'lvl3']);
      expect(downPlan.updates).toEqual([
        { levelId: 'lvl2', sortOrder: 0 },
        { levelId: 'lvl1', sortOrder: 1 },
      ]);
      const persisted = new Map(levels.map((l) => [l.id, l.sortOrder]));
      for (const update of downPlan.updates) {
        persisted.set(update.levelId, update.sortOrder);
      }
      expect(
        levels
          .slice()
          .sort((a, b) => (persisted.get(a.id) ?? 0) - (persisted.get(b.id) ?? 0))
          .map((l) => l.id)
      ).toEqual(['lvl2', 'lvl1', 'lvl3']);

      expect(buildLevelReorderPlan(levels, 0, 'up').updates).toEqual([]);
      expect(buildLevelReorderPlan(levels, levels.length - 1, 'down').updates).toEqual([]);

      const sparse = [
        { id: 'a', sortOrder: 0 },
        { id: 'b', sortOrder: 5 },
        { id: 'c', sortOrder: 10 },
      ];
      const sparsePlan = buildLevelReorderPlan(sparse, 2, 'up');
      expect(sparsePlan.reordered.map((l) => l.id)).toEqual(['a', 'c', 'b']);
      expect(sparsePlan.updates).toEqual([
        { levelId: 'c', sortOrder: 1 },
        { levelId: 'b', sortOrder: 2 },
      ]);
    });

    it('resolves localized courseware names with cross-locale and unknown fallback', () => {
      expect(
        resolveLocalizedCoursewareName(
          { coursewareNameZh: '自然拼读', coursewareNameEn: 'Phonics' },
          'zh-CN',
          '未知课件'
        )
      ).toBe('自然拼读');
      expect(
        resolveLocalizedCoursewareName(
          { coursewareNameZh: '自然拼读', coursewareNameEn: 'Phonics' },
          'en-US',
          'Unknown Courseware'
        )
      ).toBe('Phonics');
      expect(
        resolveLocalizedCoursewareName(
          { coursewareNameZh: null, coursewareNameEn: 'Phonics' },
          'zh-CN',
          '未知课件'
        )
      ).toBe('Phonics');
      expect(
        resolveLocalizedCoursewareName(
          { coursewareNameZh: '自然拼读', coursewareNameEn: '  ' },
          'en-US',
          'Unknown Courseware'
        )
      ).toBe('自然拼读');
      expect(
        resolveLocalizedCoursewareName(
          { coursewareNameZh: null, coursewareNameEn: null },
          'zh-CN',
          '未知课件'
        )
      ).toBe('未知课件');
    });

    it('builds level options from active levels with disabled current-level fallback', () => {
      const active = [
        { id: 'lvl1', nameEn: 'Stage 1' },
        { id: 'lvl2', nameEn: 'Stage 2' },
      ];
      expect(
        buildProgressLevelOptions(
          active,
          { currentLevelId: 'lvl1', currentLevelNameEn: 'Stage 1', currentLevelStatus: 'ACTIVE' },
          '[已停用]'
        )
      ).toEqual([
        { value: 'lvl1', label: 'Stage 1' },
        { value: 'lvl2', label: 'Stage 2' },
      ]);

      const withDisabledCurrent = buildProgressLevelOptions(
        active,
        { currentLevelId: 'lvl3', currentLevelNameEn: 'Stage 3', currentLevelStatus: 'DISABLED' },
        '[已停用]'
      );
      expect(withDisabledCurrent).toEqual([
        { value: 'lvl1', label: 'Stage 1' },
        { value: 'lvl2', label: 'Stage 2' },
        { value: 'lvl3', label: 'Stage 3 [已停用]' },
      ]);

      expect(
        buildProgressLevelOptions(
          [],
          { currentLevelId: 'lvl3', currentLevelNameEn: 'Stage 3', currentLevelStatus: 'DISABLED' },
          '[已停用]'
        )
      ).toEqual([{ value: 'lvl3', label: 'Stage 3 [已停用]' }]);

      expect(
        buildProgressLevelOptions(
          active,
          { currentLevelId: 'lvl3', currentLevelNameEn: null, currentLevelStatus: 'DISABLED' },
          '[已停用]'
        ).at(-1)
      ).toEqual({ value: 'lvl3', label: '[已停用]' });

      expect(
        buildProgressLevelOptions(
          active,
          { currentLevelId: null, currentLevelNameEn: null, currentLevelStatus: null },
          '[已停用]'
        )
      ).toHaveLength(2);
    });

    it('CoursewareLevelsView wires level up/down persistence and sample reorder controls', () => {
      expect(cwLevelsSrc).toContain('buildLevelReorderPlan');
      expect(cwLevelsSrc).toContain('async function moveLevel');
      expect(cwLevelsSrc).toContain("moveLevel(lvl, 'up')");
      expect(cwLevelsSrc).toContain("moveLevel(lvl, 'down')");
      expect(cwLevelsSrc).toContain('updateCoursewareLevel(courseware.value.id, update.levelId');
      expect(cwLevelsSrc).toContain('sortOrder: update.sortOrder');
      expect(cwLevelsSrc).toContain('listCoursewareLevels(coursewareId.value, false)');
      expect(cwLevelsSrc).toContain('reorderingLevels');
      expect(cwLevelsSrc).toContain('actionError.value =');
      expect(cwLevelsSrc).toContain(':data-testid="`level-move-up-${lvl.id}`"');
      expect(cwLevelsSrc).toContain(':data-testid="`level-move-down-${lvl.id}`"');
      expect(cwLevelsSrc).toContain('idx === 0');
      expect(cwLevelsSrc).toContain('idx === sortedLevels.length - 1');

      expect(cwLevelsSrc).toContain('function moveSampleKey');
      expect(cwLevelsSrc).toContain('moveItemByDirection');
      expect(cwLevelsSrc).toContain(':data-testid="`sample-move-up-${idx}`"');
      expect(cwLevelsSrc).toContain(':data-testid="`sample-move-down-${idx}`"');
      expect(cwLevelsSrc).toContain('idx === levelForm.sampleImageKeys.length - 1');
      expect(cwLevelsSrc).toContain('sampleImageKeys: levelForm.value.sampleImageKeys');

      setLocale('zh-CN');
      expect(i18n.global.t('courseware.moveUp')).toBe('上移');
      expect(i18n.global.t('courseware.moveDown')).toBe('下移');
      setLocale('en-US');
      expect(i18n.global.t('courseware.moveUp')).toBe('Move Up');
      expect(i18n.global.t('courseware.moveDown')).toBe('Move Down');
      setLocale('zh-CN');
    });

    it('TeacherNoteEditorSheet enforces 3000 limit, enriched courseware names, level selector, and privacy gate', () => {
      expect(noteSheetSrc).toContain(':maxlength="3000"');
      expect(noteSheetSrc).toContain('draft.value.length > 3000');
      expect(noteSheetSrc).toContain('noteMaxLengthError');
      expect(noteSheetSrc).not.toContain(':maxlength="2000"');

      expect(noteSheetSrc).toContain('resolveLocalizedCoursewareName');
      expect(noteSheetSrc).toContain('coursewareNameZh');
      expect(noteSheetSrc).toContain('coursewareNameEn');
      expect(noteSheetSrc).toContain("coursewareStatus === 'DISABLED'");
      expect(noteSheetSrc).not.toContain('{{ item.coursewareId }}');

      expect(noteSheetSrc).toContain('listCoursewareLevels(item.coursewareId, true)');
      expect(noteSheetSrc).toContain('buildProgressLevelOptions');
      expect(noteSheetSrc).toContain('currentLevelNameEn');
      expect(noteSheetSrc).toContain('currentLevelStatus');
      expect(noteSheetSrc).toContain('DreamDrawerSelect');
      expect(noteSheetSrc).toContain('selectedLevelId.value');
      expect(noteSheetSrc).toContain('currentLevelId: selectedLevelId.value');
      expect(noteSheetSrc).toContain('processNote: draft.value');
      expect(noteSheetSrc).toContain('version: selectedProgressVersion.value');
      expect(noteSheetSrc).toContain('noActiveLevelHint');
      expect(noteSheetSrc).toContain('levelLoadSeq');

      expect(noteSheetSrc).toContain("props.kind === 'group_class'");
      expect(noteSheetSrc).toContain('draft.value.trim().length > 0');
      expect(noteSheetSrc).toContain('privacyConfirmLabel');
      expect(noteSheetSrc).toContain('v-model="privacyConfirmed"');
      expect(noteSheetSrc).toContain('requiresPrivacyConfirm.value && !privacyConfirmed.value');
      expect(noteSheetSrc).toContain('extractPrivacyConfirmWords');
      expect(noteSheetSrc).toContain('confirmMatchedWords');
      expect(noteSheetSrc).toContain('privacyConfirmVisible');
      expect(noteSheetSrc).toContain('privacyConfirmTitle');
      expect(noteSheetSrc).toContain('privacyConfirmDesc');
      expect(noteSheetSrc).toContain('privacyConfirmBtn');
      expect(noteSheetSrc).toContain("props.mode === 'progress'");
    });

    it('TeacherNoteEditorSheet supports 1v1 in-place courseware binding (0-item & 1-5 items), hides for group_class and at 6 items, emits saved without closing, and has no remove action', () => {
      expect(noteSheetSrc).toContain('const canAddCourseware = computed(');
      expect(noteSheetSrc).toContain("props.mode === 'progress'");
      expect(noteSheetSrc).toContain("props.kind === '1v1'");
      expect(noteSheetSrc).toContain('Boolean(props.studentProfileId)');
      expect(noteSheetSrc).toContain('progressItems.value.length < 6');

      const addBtnMatches = noteSheetSrc.match(/data-testid="teacher-progress-add-courseware-btn"/g) ?? [];
      expect(addBtnMatches.length).toBe(2);
      expect(noteSheetSrc).toContain('data-testid="teacher-progress-add-courseware-form"');
      expect(noteSheetSrc).toContain('data-testid="teacher-progress-add-cancel-btn"');
      expect(noteSheetSrc).toContain('data-testid="teacher-progress-add-confirm-btn"');
      expect(noteSheetSrc).toContain("listCoursewares('ACTIVE')");
      expect(noteSheetSrc).toContain('boundCoursewareIdSet');
      expect(noteSheetSrc).toContain('!boundCoursewareIdSet.value.has(courseware.id)');
      expect(noteSheetSrc).toContain('listCoursewareLevels(coursewareId, true)');
      expect(noteSheetSrc).toContain("bindLearningProgress('STUDENT', targetStudentId");
      expect(noteSheetSrc).toContain('currentLevelId: addLevelId.value || null');
      expect(noteSheetSrc).toContain('sortOrder: progressItems.value.length');

      const confirmFnStart = noteSheetSrc.indexOf('async function handleConfirmAddCourseware()');
      const confirmFnEnd = noteSheetSrc.indexOf('async function loadActiveLevelsFor(');
      expect(confirmFnStart).toBeGreaterThan(-1);
      expect(confirmFnEnd).toBeGreaterThan(confirmFnStart);
      const confirmFnSrc = noteSheetSrc.slice(confirmFnStart, confirmFnEnd);
      expect(confirmFnSrc).toContain("emit('saved')");
      expect(confirmFnSrc).not.toContain("emit('update:visible', false)");
      expect(confirmFnSrc).toContain('closeAddCoursewareForm()');
      expect(confirmFnSrc).toContain('await selectProgressItem(newlySelected)');

      // Strictly no remove/delete courseware capability in TeacherNoteEditorSheet
      expect(noteSheetSrc).not.toContain('removeLearningProgress');
      expect(noteSheetSrc).not.toContain('drawer-courseware-remove-btn');

      // i18n keys in zh-CN and en-US
      setLocale('zh-CN');
      expect(i18n.global.t('workspaceShell.teacher.addCoursewareBtn')).toBe('+ 添加课件');
      expect(i18n.global.t('workspaceShell.teacher.confirmAddCoursewareBtn')).toBe('确认添加');
      expect(i18n.global.t('workspaceShell.teacher.noAvailableCourseware')).toBeTruthy();
      setLocale('en-US');
      expect(i18n.global.t('workspaceShell.teacher.addCoursewareBtn')).toBe('+ Add Courseware');
      expect(i18n.global.t('workspaceShell.teacher.confirmAddCoursewareBtn')).toBe('Confirm Add');
      expect(i18n.global.t('workspaceShell.teacher.noAvailableCourseware')).toBeTruthy();
      setLocale('zh-CN');
    });

    it('defines M1E note, privacy, disabled-tag & error-code i18n keys in both locales', () => {
      setLocale('zh-CN');
      expect(i18n.global.t('workspaceShell.teacher.noteMaxLengthError')).toContain('3000');
      expect(i18n.global.t('workspaceShell.teacher.studentNotePlaceholder')).toContain('3000');
      expect(i18n.global.t('workspaceShell.teacher.progressNotePlaceholder')).toContain('3000');
      expect(i18n.global.t('workspaceShell.teacher.noActiveLevelHint')).toBe('暂无可用新级别可切');
      expect(i18n.global.t('workspaceShell.teacher.coursewareDisabledTag')).toBe('[已停用]');
      expect(i18n.global.t('workspaceShell.teacher.privacyConfirmLabel')).toBe(
        '我已确认：本进度备注对已绑定学员家长只读可见，未填写任何其他学员个人姓名、联系方式或隐私信息'
      );
      expect(i18n.global.t('workspaceShell.teacher.privacyConfirmHint')).toBeTruthy();
      expect(i18n.global.t('workspaceShell.teacher.privacyConfirmTitle')).toBeTruthy();
      expect(
        i18n.global.t('workspaceShell.teacher.privacyConfirmDesc', { words: 'Leo' })
      ).toContain('Leo');
      expect(i18n.global.t('workspaceShell.teacher.privacyConfirmBtn')).toBeTruthy();

      for (const code of [
        'COURSEWARE_DISABLED',
        'COURSEWARE_LEVEL_DISABLED',
        'COURSEWARE_ALREADY_BOUND',
        'COURSEWARE_LIMIT_EXCEEDED',
        'COURSEWARE_LEVEL_LIMIT_EXCEEDED',
        'LEARNING_PROGRESS_READ_ONLY',
        'LEARNING_PROGRESS_NOT_FOUND',
        'STALE_DATA_CONFLICT',
      ]) {
        expect(i18n.global.t(`errors.${code}`)).toBeTruthy();
      }

      setLocale('en-US');
      expect(i18n.global.t('workspaceShell.teacher.noteMaxLengthError')).toContain('3000');
      expect(i18n.global.t('workspaceShell.teacher.studentNotePlaceholder')).toContain('3000');
      expect(i18n.global.t('workspaceShell.teacher.progressNotePlaceholder')).toContain('3000');
      expect(i18n.global.t('workspaceShell.teacher.noActiveLevelHint')).toBeTruthy();
      expect(i18n.global.t('workspaceShell.teacher.coursewareDisabledTag')).toBe('[Disabled]');
      expect(i18n.global.t('workspaceShell.teacher.privacyConfirmLabel')).toContain('I confirm');
      expect(i18n.global.t('workspaceShell.teacher.privacyConfirmHint')).toBeTruthy();
      expect(i18n.global.t('workspaceShell.teacher.privacyConfirmTitle')).toBeTruthy();
      expect(
        i18n.global.t('workspaceShell.teacher.privacyConfirmDesc', { words: 'Leo' })
      ).toContain('Leo');
      expect(i18n.global.t('workspaceShell.teacher.privacyConfirmBtn')).toBeTruthy();

      for (const code of [
        'COURSEWARE_DISABLED',
        'COURSEWARE_LEVEL_DISABLED',
        'COURSEWARE_ALREADY_BOUND',
        'COURSEWARE_LIMIT_EXCEEDED',
        'COURSEWARE_LEVEL_LIMIT_EXCEEDED',
        'LEARNING_PROGRESS_READ_ONLY',
        'LEARNING_PROGRESS_NOT_FOUND',
        'STALE_DATA_CONFLICT',
      ]) {
        expect(i18n.global.t(`errors.${code}`)).toBeTruthy();
      }
      setLocale('zh-CN');
    });

    it('lists active levels only and patches level sortOrder through the API client', async () => {
      const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
      reqMock.mockResolvedValue({ data: [] });

      await classesCoursewareApi.listCoursewareLevels('cw0000000001', true);
      expect(reqMock).toHaveBeenCalledWith(
        '/api/dream/v1/coursewares/cw0000000001/levels?activeOnly=true'
      );

      await classesCoursewareApi.updateCoursewareLevel('cw0000000001', 'lvl000000001', {
        sortOrder: 2,
      });
      expect(reqMock).toHaveBeenCalledWith(
        '/api/dream/v1/coursewares/cw0000000001/levels/lvl000000001',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ sortOrder: 2 }),
        })
      );
    });
  });

  describe('M1C roster search, view schedule & carry-over create UI contracts', () => {
    const viewPath = path.resolve(__dirname, '../src/views/classes/ClassDetailView.vue');
    const formPath = path.resolve(__dirname, '../src/views/classes/ClassFormView.vue');
    const viewSrc = fs.readFileSync(viewPath, 'utf8');
    const formSrc = fs.readFileSync(formPath, 'utf8');
    const apiSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/api/classesCourseware.ts'),
      'utf8'
    );

    it('searchClassStudentCandidates calls the student-candidates endpoint and returns items', async () => {
      const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
      const items = [
        { id: 'stuProf00001', nickname: 'Leo Chen', age: 8 },
        { id: 'stuProf00002', nickname: 'Leo Wang', age: 7 },
      ];
      reqMock.mockResolvedValue({ data: { items } });

      const result = await classesCoursewareApi.searchClassStudentCandidates('Leo Chen');
      expect(reqMock).toHaveBeenCalledWith(
        '/api/dream/v1/classes/student-candidates?q=Leo%20Chen'
      );
      expect(result).toEqual({ items });

      await classesCoursewareApi.searchClassStudentCandidates('Le&o');
      expect(reqMock).toHaveBeenLastCalledWith(
        '/api/dream/v1/classes/student-candidates?q=Le%26o'
      );
      expect(apiSrc).toContain('searchClassStudentCandidates');
      expect(apiSrc).toContain('studentNickname?: string | null');
      expect(apiSrc).toContain('studentAge?: number | null');
      expect(apiSrc).toContain('age: number');
    });

    it('uses platform-wide remote roster search with 300ms debounce, min-length hint and stale-response guard', () => {
      expect(viewSrc).not.toContain('listAdminStudents');
      expect(viewSrc).not.toContain('listMonitorStudents');
      expect(viewSrc).not.toContain('studentOptionsSource');
      expect(viewSrc).not.toContain('loadStudentOptions');
      expect(viewSrc).not.toContain('resolveStudentNickname');
      expect(viewSrc).toContain('searchClassStudentCandidates');
      expect(viewSrc).toContain('remote-search');
      expect(viewSrc).toContain(':search-loading="studentSearchLoading"');
      expect(viewSrc).toContain(':search-hint="studentSearchHint"');
      expect(viewSrc).toContain(':options="studentSelectOptions"');
      expect(viewSrc).toContain('@search="handleStudentSearch"');
      expect(viewSrc).toContain('trimmed.length < 3');
      expect(viewSrc).toContain("t('classes.studentSearchMinLength')");
      expect(viewSrc).toContain('}, 300);');
      expect(viewSrc).toContain('seq !== studentSearchSeq');
      expect(viewSrc).toContain('value: item.id');
      expect(viewSrc).toContain('label: item.nickname');
      expect(viewSrc).toContain("formatStudentAge(item.age, t, 'classes.studentAgeLabel')");
      expect(viewSrc).toContain('resetStudentSearch()');
    });

    it('preserves selected candidate label via selected-label-fallback and resets roster state on close/unmount', () => {
      expect(viewSrc).toContain(':selected-label-fallback="selectedStudentLabel"');
      expect(viewSrc).toContain('@change="handleStudentSelectionChange"');
      expect(viewSrc).toContain('function handleStudentSelectionChange(studentId: string): void');
      expect(viewSrc).toContain('selectedStudentLabel.value = found.label');
      expect(viewSrc).toContain(':empty-text="$t(\'classes.noAvailableStudents\')"');
      expect(viewSrc).not.toContain(':empty-label=');
      expect(viewSrc).toContain('onBeforeUnmount(() => {');
      expect(viewSrc).toContain('clearStudentSearchTimer();');

      const resetMatch = viewSrc.match(
        /function resetStudentSearch\(\): void \{[\s\S]*?\n\}/
      );
      expect(resetMatch?.[0]).toContain('studentCandidateOptions.value = []');
      expect(resetMatch?.[0]).toContain("selectedStudentLabel.value = ''");
      expect(resetMatch?.[0]).toContain("studentSearchHint.value = ''");
    });

    it('renders member canonical nickname/age and a view-schedule action to /calendar', () => {
      expect(viewSrc).toContain('m.studentNickname');
      expect(viewSrc).toContain("$t('classes.unknownStudent')");
      expect(viewSrc).toContain('m.studentAge');
      expect(viewSrc).toContain("classes.viewScheduleBtn");
      expect(viewSrc).toContain('selectedStudentLabel');
      expect(viewSrc).toContain('openStudentSchedule(m)');
      expect(viewSrc).toContain("path: '/calendar'");
      expect(viewSrc).toContain('studentProfileId: member.studentProfileId');
      expect(viewSrc).toContain("from: 'students'");
    });

    it('provides create-only carry-over source select filtered by dissolved status and monitor, with preview and payload', () => {
      expect(formSrc).toContain('carryOverSourceClassId');
      expect(formSrc).toContain('v-if="!isEditMode"');
      expect(formSrc).toContain("classes.carryOverSourceLabel");
      expect(formSrc).toContain('classes.carryOverSourcePlaceholder');
      expect(formSrc).toContain("c.status === 'DISSOLVED_EARLY'");
      expect(formSrc).toContain('c.monitorProfileId === monitorId');
      expect(formSrc).toContain('label: `${c.name} (${c.shortName})`');
      expect(formSrc).toContain("listLearningProgress('CLASS', sourceClassId)");
      expect(formSrc).toContain("t('classes.carryOverHint')");
      expect(formSrc).toContain("t('classes.carryOverCount', { count: carryOverCount.value })");
      expect(formSrc).toContain('selected.monitorProfileId !== monitorId');
      expect(formSrc).toContain("classForm.value.carryOverSourceClassId = ''");
      expect(formSrc).toContain('fieldErrors.carryOverLearningProgress');
      expect(formSrc).toContain("fieldErrors['carryOverLearningProgress.sourceClassId']");

      const updateBlock = formSrc.match(/await updateClass\(editingClassId\.value, \{[\s\S]*?\}\);/);
      const createBlock = formSrc.match(/await createClass\(\{[\s\S]*?\}\);/);
      expect(updateBlock?.[0]).toBeTruthy();
      expect(updateBlock?.[0]).not.toContain('carryOverLearningProgress');
      expect(createBlock?.[0]).toBeTruthy();
      expect(createBlock?.[0]).toContain('carryOverLearningProgress');
      expect(createBlock?.[0]).toContain('sourceClassId: classForm.value.carryOverSourceClassId');
    });

    it('defines roster search and carry-over i18n keys and error codes in both locales', () => {
      setLocale('zh-CN');
      expect(i18n.global.t('classes.studentSearchMinLength')).toBe(
        '输入至少 3 个字符的规范英文名搜索'
      );
      expect(i18n.global.t('classes.studentAgeLabel', { age: 5 })).toBe('5 岁');
      expect(i18n.global.t('classes.unknownStudent')).toBe('未知学员');
      expect(i18n.global.t('classes.viewScheduleBtn')).toBe('📅 看课表');
      expect(i18n.global.t('classes.carryOverSourceLabel')).toBe('关联结转原小班（选填）');
      expect(i18n.global.t('classes.carryOverSourcePlaceholder')).toBe('不结转');
      expect(i18n.global.t('classes.carryOverHint')).toContain('进度备注');
      expect(i18n.global.t('classes.carryOverHint')).toContain('清空');
      expect(i18n.global.t('classes.carryOverCount', { count: 2 })).toBe(
        '将结转 2 门课件及当前级别'
      );
      expect(i18n.global.t('errors.CLASS_CARRYOVER_SOURCE_INVALID')).toBeTruthy();
      expect(i18n.global.t('errors.CLASS_BIND_UNBOUND_STUDENT_FORBIDDEN')).toBeTruthy();

      setLocale('en-US');
      expect(i18n.global.t('classes.studentSearchMinLength')).toContain('3');
      expect(i18n.global.t('classes.studentAgeLabel', { age: 5 })).toContain('5');
      expect(i18n.global.t('classes.unknownStudent')).toBeTruthy();
      expect(i18n.global.t('classes.viewScheduleBtn')).toContain('Schedule');
      expect(i18n.global.t('classes.carryOverSourceLabel')).toBe(
        'Carry over from dissolved class (optional)'
      );
      expect(i18n.global.t('classes.carryOverSourcePlaceholder')).toBe('None');
      expect(i18n.global.t('classes.carryOverHint').toLowerCase()).toContain('process notes');
      expect(i18n.global.t('classes.carryOverHint').toLowerCase()).toContain('cleared');
      expect(i18n.global.t('classes.carryOverCount', { count: 2 })).toContain('2');
      expect(i18n.global.t('errors.CLASS_CARRYOVER_SOURCE_INVALID')).toBeTruthy();
      expect(i18n.global.t('errors.CLASS_BIND_UNBOUND_STUDENT_FORBIDDEN')).toBeTruthy();
      setLocale('zh-CN');
    });
  });
});
