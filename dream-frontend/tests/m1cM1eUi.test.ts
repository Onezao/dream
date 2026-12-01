/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { setActivePinia, createPinia } from 'pinia';
import type { NavigationGuardNext, RouteLocationNormalized } from 'vue-router';
import { authBeforeEach } from '../src/router/guard';
import { useAuthStore } from '../src/stores/auth';
import * as authApi from '../src/api/auth';
import * as fileApi from '../src/api/file';
import * as avatarCrop from '../src/utils/avatarCrop';
import * as classesCoursewareApi from '../src/api/classesCourseware';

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
        expiresInSeconds: 300,
        maxSizeBytes: 1024 * 1024,
      });
      uploadMock.mockResolvedValue();

      const largeRawFile = new File([new Uint8Array(1024)], 'big-cover.png', {
        type: 'image/png',
      });

      const coverKey = await classesCoursewareApi.uploadCoursewareImageAsset(
        'courseware_cover',
        largeRawFile
      );
      expect(coverKey).toBe('courseware/cover/abc.webp');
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
        expiresInSeconds: 300,
        maxSizeBytes: 1024 * 1024,
      });
      const sampleKey = await classesCoursewareApi.uploadCoursewareImageAsset(
        'courseware_sample',
        largeRawFile
      );
      expect(sampleKey).toBe('courseware/sample/xyz.webp');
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
          lastActiveRole: 'teacher',
          lastActiveStudentProfileId: null,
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
});
