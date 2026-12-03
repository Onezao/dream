/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { setActivePinia, createPinia } from 'pinia';
import type { NavigationGuardNext, RouteLocationNormalized } from 'vue-router';
import { authBeforeEach } from '../src/router/guard';
import { useAuthStore } from '../src/stores/auth';
import * as authApi from '../src/api/auth';
import * as fileApi from '../src/api/file';
import * as avatarCrop from '../src/utils/avatarCrop';
import * as staffApi from '../src/api/staff';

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

describe('M1B Staff Frontend API, Route Guards & 768px WebP Upload', () => {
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
    it('calls public teachers, price tiers, scheduled pricing, and monitor handover endpoints', async () => {
      const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
      reqMock.mockResolvedValue({ data: [] });

      await staffApi.getPublicTeachers('tier00000001');
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/teachers/public?priceTierId=tier00000001');

      await staffApi.listAdminPriceTiers();
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/admin/price-tiers');

      await staffApi.scheduleTeacherPrice('tch001', 'tier002', 'Annual');
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/admin/teachers/tch001/price/schedule', {
        method: 'POST',
        body: JSON.stringify({ priceTierId: 'tier002', reason: 'Annual' }),
      });

      await staffApi.handoverMonitor('mon001', 'mon002', 'Leave');
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/admin/monitors/mon001/handover', {
        method: 'POST',
        body: JSON.stringify({ toMonitorId: 'mon002', reason: 'Leave' }),
      });

      await staffApi.updateMyWeeklyTemplate(
        { '1': ['09:00'], '2': [], '3': [], '4': [], '5': [], '6': [], '7': [] },
        2
      );
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/teacher/me/weekly-template', {
        method: 'PUT',
        body: JSON.stringify({
          slotsByDay: { '1': ['09:00'], '2': [], '3': [], '4': [], '5': [], '6': [], '7': [] },
          expectedVersion: 2,
        }),
      });
    });

    it('calls admin-only email lookup endpoints for monitors and teachers and submits accountEmail', async () => {
      const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
      reqMock.mockResolvedValue({
        data: {
          found: true,
          eligibility: 'ELIGIBLE',
          accountId: 'acc000000001',
          emailMasked: 'a***@topee.top',
          displayName: 'Alice Monitor',
        },
      });

      await staffApi.lookupMonitorAccountByEmail('alice@topee.top');
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/admin/monitors/lookup', {
        method: 'POST',
        body: JSON.stringify({ email: 'alice@topee.top' }),
      });

      await staffApi.lookupTeacherAccountByEmail('teacher@topee.top');
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/admin/teachers/lookup', {
        method: 'POST',
        body: JSON.stringify({ email: 'teacher@topee.top' }),
      });

      await staffApi.appointMonitor({
        accountEmail: 'alice@topee.top',
        displayName: 'Alice Monitor',
        phone: null,
      });
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/admin/monitors/appoint', {
        method: 'POST',
        body: JSON.stringify({
          accountEmail: 'alice@topee.top',
          displayName: 'Alice Monitor',
          phone: null,
        }),
      });

      await staffApi.createAdminTeacher({
        accountEmail: 'teacher@topee.top',
        displayName: 'Teacher Alice',
      });
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/admin/teachers', {
        method: 'POST',
        body: JSON.stringify({
          accountEmail: 'teacher@topee.top',
          displayName: 'Teacher Alice',
        }),
      });
    });

    it('calls PATCH /admin/monitors/:id with the editable monitor profile fields', async () => {
      const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
      reqMock.mockResolvedValue({ data: {} });

      await staffApi.updateMonitorProfile('mon000000001', {
        displayName: 'Alice Monitor',
        phone: null,
        wechatQrKey: 'private/dream/monitors/qr/monQrKey01.webp',
      });
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/admin/monitors/mon000000001', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: 'Alice Monitor',
          phone: null,
          wechatQrKey: 'private/dream/monitors/qr/monQrKey01.webp',
        }),
      });

      const staffApiSource = fs.readFileSync(
        path.resolve(__dirname, '../src/api/staff.ts'),
        'utf8'
      );
      expect(staffApiSource).toContain('export interface UpdateMonitorProfilePayload');
    });

    it('renders emailMasked on the staff/admin teacher card but never on the public parent card', () => {
      const teacherViewPath = path.resolve(
        __dirname,
        '../src/views/staff/TeacherDirectoryView.vue'
      );
      const teacherSource = fs.readFileSync(teacherViewPath, 'utf8');

      const publicStart = teacherSource.indexOf('v-for="teacher in publicTeachers"');
      const staffStart = teacherSource.indexOf('v-for="teacher in filteredStaffTeachers"');
      expect(publicStart).toBeGreaterThan(-1);
      expect(staffStart).toBeGreaterThan(publicStart);

      const publicCard = teacherSource.slice(publicStart, staffStart);
      const staffCard = teacherSource.slice(staffStart);

      expect(staffCard).toContain('v-if="teacher.emailMasked"');
      expect(staffCard).toContain('{{ teacher.emailMasked }}');
      expect(publicCard).not.toContain('emailMasked');
    });

    it('declares emailMasked on the staff TeacherProfileDto list contract', () => {
      const staffApiSource = fs.readFileSync(
        path.resolve(__dirname, '../src/api/staff.ts'),
        'utf8'
      );
      expect(staffApiSource).toMatch(/emailMasked\?: string \| null;/);
    });

    it('ensures MonitorManagementView and TeacherDirectoryView contain no manual accountId input', () => {
      const monitorViewPath = path.resolve(
        __dirname,
        '../src/views/staff/MonitorManagementView.vue'
      );
      const teacherViewPath = path.resolve(
        __dirname,
        '../src/views/staff/TeacherDirectoryView.vue'
      );
      const monitorSource = fs.readFileSync(monitorViewPath, 'utf8');
      const teacherSource = fs.readFileSync(teacherViewPath, 'utf8');

      expect(monitorSource).not.toMatch(/accountId/);
      expect(teacherSource).not.toMatch(/accountId/);
    });
  });

  describe('Monitor Profile Edit UI Contract', () => {
    it('wires the admin edit bottom sheet with isolated errors and no internal ID input', () => {
      const monitorSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/staff/MonitorManagementView.vue'),
        'utf8'
      );
      expect(monitorSource).toContain("t('staff.editMonitor')");
      expect(monitorSource).toContain("monitor.status !== 'RESIGNED'");
      expect(monitorSource).toContain('function openEditModal');
      expect(monitorSource).toContain('updateMonitorProfile(');
      expect(monitorSource).toContain('function submitEdit');
      expect(monitorSource).toContain(':error-message="editModalError"');
      expect(monitorSource).toContain(':error="editFieldErrors.displayName"');
      expect(monitorSource).toContain("parseApiFormError(err, {");
      expect(monitorSource).toContain("uploadProportionalWebpAsset(file, 'monitor_wechat_qr'");
      expect(monitorSource).not.toMatch(/accountId/);
    });

    it('uses the private monitor_wechat_qr resource type for every monitor QR preview', () => {
      const monitorSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/staff/MonitorManagementView.vue'),
        'utf8'
      );
      const profileSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/ProfileView.vue'),
        'utf8'
      );
      for (const source of [monitorSource, profileSource]) {
        expect(source).not.toContain("resourceType: 'monitor_profile'");
        expect(source).toContain("resourceType: 'monitor_wechat_qr'");
      }
    });

    it('declares the edit action and save-success copy in both staff locale blocks', () => {
      const i18nSource = fs.readFileSync(
        path.resolve(__dirname, '../src/i18n/index.ts'),
        'utf8'
      );
      const localeParts = i18nSource.split("  'en-US': {");
      expect(localeParts).toHaveLength(2);
      const [zhPart, enPart] = localeParts;
      const zhStaff = zhPart.slice(
        zhPart.indexOf('    staff: {'),
        zhPart.indexOf('\n    courseware: {')
      );
      const enStaff = enPart.slice(
        enPart.indexOf('    staff: {'),
        enPart.indexOf('\n    courseware: {')
      );
      for (const key of ['editMonitor', 'editMonitorTitle', 'editMonitorSubtitle', 'monitorSaved']) {
        expect(zhStaff).toContain(`${key}:`);
        expect(enStaff).toContain(`${key}:`);
      }
      expect(zhStaff).toContain("editMonitor: '编辑'");
      expect(enStaff).toContain("editMonitor: 'Edit'");
      expect(zhStaff).toContain("monitorSaved: '班长档案已保存'");
      expect(enStaff).toContain("monitorSaved: 'Monitor profile saved'");
    });
  });

  describe('768px Proportional WebP Upload Wiring', () => {
    it('compresses large image via compressImageToWebpMaxWidth(file, 768, 1024*1024) without upfront rejection and uploads to presigned URL', async () => {
      const compressedBlob = new Blob(['webp-bytes'], { type: 'image/webp' });
      const compressMock = avatarCrop.compressImageToWebpMaxWidth as jest.MockedFunction<
        typeof avatarCrop.compressImageToWebpMaxWidth
      >;
      compressMock.mockResolvedValueOnce(compressedBlob);

      const presignMock = fileApi.getPresignedUploadUrl as jest.MockedFunction<
        typeof fileApi.getPresignedUploadUrl
      >;
      presignMock.mockResolvedValueOnce({
        key: 'teachers/tch001/photo.webp',
        uploadUrl: 'https://s3.example.com/upload',
        method: 'PUT',
        expiresInSeconds: 300,
      });

      const uploadMock = fileApi.uploadFileToPresignedUrl as jest.MockedFunction<
        typeof fileApi.uploadFileToPresignedUrl
      >;
      uploadMock.mockResolvedValueOnce(undefined);

      const largeRawFile = new Blob([new Uint8Array(6 * 1024 * 1024)], { type: 'image/jpeg' });
      const resultKey = await staffApi.uploadProportionalWebpAsset(
        largeRawFile,
        'teacher_photo',
        'portrait.webp'
      );

      expect(compressMock).toHaveBeenCalledWith(largeRawFile, 768, 1024 * 1024);
      expect(presignMock).toHaveBeenCalledWith({
        bizType: 'teacher_photo',
        contentType: 'image/webp',
        fileSizeBytes: compressedBlob.size,
        fileName: 'portrait.webp',
      });
      expect(uploadMock).toHaveBeenCalledWith(
        'https://s3.example.com/upload',
        compressedBlob,
        'image/webp'
      );
      expect(resultKey).toBe('teachers/tch001/photo.webp');
    });
  });

  describe('Route Role Guards', () => {
    it('redirects parent away from /admin/teachers, /admin/monitors, /admin/price-tiers, /monitor/teachers, /teacher/availability', async () => {
      mockStorage.access_token = 'tok-parent';
      const store = useAuthStore();
      store.token = 'tok-parent';
      store.dreamContext = {
        accountId: 'accParent001',
        primaryRole: 'parent',
        effectiveRoles: ['parent'],
        adminAccount: null,
        monitorProfile: null,
        teacherProfile: null,
        preferences: {
          locale: 'zh-CN',
          lastActiveRole: 'parent',
          lastActiveStudentProfileId: null,
        },
        studentProfiles: [],
      };

      const restrictedPaths = [
        { path: '/admin/teachers', allowedRoles: ['admin'] },
        { path: '/admin/monitors', allowedRoles: ['admin'] },
        { path: '/admin/price-tiers', allowedRoles: ['admin'] },
        { path: '/monitor/teachers', allowedRoles: ['monitor'] },
        { path: '/teacher/availability', allowedRoles: ['teacher'] },
      ];

      for (const item of restrictedPaths) {
        const next = jest.fn() as unknown as NavigationGuardNext;
        await authBeforeEach(
          createMockRoute({
            path: item.path,
            meta: { requiresAuth: true, allowedRoles: item.allowedRoles },
          }),
          createMockRoute(),
          next
        );
        expect(next).toHaveBeenCalledWith({ name: 'home' });
      }
    });

    it('allows parent to access /parent/teachers and admin to access /admin/monitors', async () => {
      mockStorage.access_token = 'tok-parent';
      const store = useAuthStore();
      store.token = 'tok-parent';
      store.dreamContext = {
        accountId: 'accParent001',
        primaryRole: 'parent',
        effectiveRoles: ['parent'],
        adminAccount: null,
        monitorProfile: null,
        teacherProfile: null,
        preferences: {
          locale: 'zh-CN',
          lastActiveRole: 'parent',
          lastActiveStudentProfileId: null,
        },
        studentProfiles: [],
      };

      const parentNext = jest.fn() as unknown as NavigationGuardNext;
      await authBeforeEach(
        createMockRoute({
          path: '/parent/teachers',
          name: 'parent-teachers',
          meta: { requiresAuth: true, allowedRoles: ['parent'] },
        }),
        createMockRoute(),
        parentNext
      );
      expect(parentNext).toHaveBeenCalledWith();

      store.dreamContext = {
        accountId: 'accAdmin0001',
        primaryRole: 'admin',
        effectiveRoles: ['admin'],
        adminAccount: { id: 'adm001', displayName: 'Admin', isPermanentPrimary: true },
        monitorProfile: null,
        teacherProfile: null,
        preferences: {
          locale: 'zh-CN',
          lastActiveRole: 'admin',
          lastActiveStudentProfileId: null,
        },
        studentProfiles: [],
      };

      const adminNext = jest.fn() as unknown as NavigationGuardNext;
      await authBeforeEach(
        createMockRoute({
          path: '/admin/monitors',
          name: 'admin-monitors',
          meta: { requiresAuth: true, allowedRoles: ['admin'] },
        }),
        createMockRoute(),
        adminNext
      );
      expect(adminNext).toHaveBeenCalledWith();
    });
  });
});
