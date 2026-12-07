/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import { ALL_36_SLOTS } from '../src/utils/schedulingStep2';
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

      await staffApi.scheduleTeacherPrice('tch001', 'tier003', 'Overwrite', true);
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/admin/teachers/tch001/price/schedule', {
        method: 'POST',
        body: JSON.stringify({
          priceTierId: 'tier003',
          reason: 'Overwrite',
          confirmOverwrite: true,
        }),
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

      await staffApi.updateMyWeeklyTemplate(
        { '1': [], '2': [], '3': [], '4': [], '5': [], '6': [], '7': [] },
        3,
        true
      );
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/teacher/me/weekly-template', {
        method: 'PUT',
        body: JSON.stringify({
          slotsByDay: { '1': [], '2': [], '3': [], '4': [], '5': [], '6': [], '7': [] },
          expectedVersion: 3,
          confirmConflicts: true,
        }),
      });

      await staffApi.listMonitorPriceTiers();
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/monitor/price-tiers');

      await staffApi.createMonitorTeacher({
        displayName: 'Monitor Draft Teacher',
        nationalityTimezone: 'UTC+8',
        currentPriceTierId: 'tier00000001',
        introZh: '中文',
        introEn: 'English',
      });
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/monitor/teachers', {
        method: 'POST',
        body: JSON.stringify({
          displayName: 'Monitor Draft Teacher',
          nationalityTimezone: 'UTC+8',
          currentPriceTierId: 'tier00000001',
          introZh: '中文',
          introEn: 'English',
        }),
      });

      await staffApi.getMonitorTeacherWeeklyTemplate('tch001');
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/monitor/teachers/tch001/weekly-template');

      await staffApi.updateMonitorTeacherWeeklyTemplate(
        'tch001',
        { '1': ['10:00'], '2': [], '3': [], '4': [], '5': [], '6': [], '7': [] },
        4
      );
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/monitor/teachers/tch001/weekly-template', {
        method: 'PUT',
        body: JSON.stringify({
          slotsByDay: { '1': ['10:00'], '2': [], '3': [], '4': [], '5': [], '6': [], '7': [] },
          expectedVersion: 4,
        }),
      });

      await staffApi.updateMonitorTeacherWeeklyTemplate(
        'tch001',
        { '1': [], '2': [], '3': [], '4': [], '5': [], '6': [], '7': [] },
        5,
        true
      );
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/monitor/teachers/tch001/weekly-template', {
        method: 'PUT',
        body: JSON.stringify({
          slotsByDay: { '1': [], '2': [], '3': [], '4': [], '5': [], '6': [], '7': [] },
          expectedVersion: 5,
          confirmConflicts: true,
        }),
      });

      await staffApi.updateAdminTeacherWeeklyTemplate(
        'tch001',
        { '1': [], '2': [], '3': [], '4': [], '5': [], '6': [], '7': [] },
        6,
        true
      );
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/admin/teachers/tch001/weekly-template', {
        method: 'PUT',
        body: JSON.stringify({
          slotsByDay: { '1': [], '2': [], '3': [], '4': [], '5': [], '6': [], '7': [] },
          expectedVersion: 6,
          confirmConflicts: true,
        }),
      });

      await staffApi.getMyTeacherProfile();
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/teacher/me/profile');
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

  describe('Teacher Directory Redesign Contracts (Resign Sheet, 0-6 Gallery, Template Copy, Pricing Overwrite)', () => {
    const teacherViewSource = fs.readFileSync(
      path.resolve(__dirname, '../src/views/staff/TeacherDirectoryView.vue'),
      'utf8'
    );
    const staffApiSource = fs.readFileSync(
      path.resolve(__dirname, '../src/api/staff.ts'),
      'utf8'
    );
    const i18nSource = fs.readFileSync(
      path.resolve(__dirname, '../src/i18n/index.ts'),
      'utf8'
    );

    it('uses DreamBottomSheet with UTC+8 60-day compact date grid and zero <input type="date">', () => {
      expect(teacherViewSource).not.toContain('type="date"');
      expect(teacherViewSource).toContain('v-model:visible="showResignModal"');
      expect(teacherViewSource).toContain('<DreamBottomSheet');
      expect(teacherViewSource).toContain(':subtitle="resignTeacherName"');
      expect(teacherViewSource).toContain(':error-message="resignModalError"');
      expect(teacherViewSource).toContain('Date.now() + 8 * 3_600_000');
      expect(teacherViewSource).toContain('offset <= 60');
      expect(teacherViewSource).toContain('grid-cols-4');
      expect(teacherViewSource).toContain('sm:grid-cols-5');
      expect(teacherViewSource).toContain('max-h-60');
    });

    it('supports 0-6 gallery photos upload/restore/delete, ClassIn QR restore, and DreamImagePreviewModal', () => {
      expect(staffApiSource).toContain('url?: string;');
      expect(staffApiSource).toContain('photoUrl?: string | null;');
      expect(teacherViewSource).toContain("from '../../components/ui'");
      expect(teacherViewSource).toContain('<DreamImagePreviewModal');
      expect(teacherViewSource).toContain('galleryPhotosDraft');
      expect(teacherViewSource).toContain('galleryPhotos: galleryPhotosPayload');
      expect(teacherViewSource).toContain('galleryPhotosDraft.length >= 6');
      expect(teacherViewSource).toContain('removeGalleryPhoto(');
      expect(teacherViewSource).toContain('resolveTeacherGalleryItems(');
      expect(teacherViewSource).toContain('resolveTeacherPrimaryPhotoUrl(');
      expect(teacherViewSource).toContain('openTeacherGalleryPreview(');
      expect(teacherViewSource).toContain('openEditGalleryPreview(');
      expect(teacherViewSource).toContain("resourceType: 'teacher_classin_qr'");
      expect(teacherViewSource).toContain('qrRestoreToken');
      expect(teacherViewSource).toContain("t('staff.viewClassinQr')");
    });

    it('distinguishes card weekly template button copy from editor heading copy in both locales', () => {
      expect(teacherViewSource).toContain("t('staff.weeklyTemplateTitle')");
      expect(teacherViewSource).toContain("t('staff.weeklyTemplateBtn')");

      const [zhPart, enPart] = i18nSource.split("  'en-US': {");
      const zhStaff = zhPart.slice(
        zhPart.indexOf('    staff: {'),
        zhPart.indexOf('\n    courseware: {')
      );
      const enStaff = enPart.slice(
        enPart.indexOf('    staff: {'),
        enPart.indexOf('\n    courseware: {')
      );

      expect(zhStaff).toContain("weeklyTemplateBtn: '每周可约模板'");
      expect(enStaff).toContain("weeklyTemplateBtn: 'Weekly Template'");
      expect(zhStaff).toContain("weeklyTemplateTitle: '每周常规可约模板'");
      expect(enStaff).toContain("weeklyTemplateTitle: 'Weekly Availability Template'");
      expect(zhStaff).toContain("scheduleNextCycle: '下轮生效调价'");
      expect(enStaff).toContain("scheduleNextCycle: 'Next Round Effective'");

      const requiredKeys = [
        'resignDateWindowHint',
        'todayBadge',
        'galleryPhotosLabel',
        'galleryLimitHint',
        'viewClassinQr',
        'currentPriceLabel',
        'pendingPriceLabel',
        'noPendingPrice',
        'effectiveDateSuffix',
        'targetPriceTier',
        'overwritePriceTitle',
        'overwritePriceDesc',
        'confirmOverwriteBtn',
      ];
      for (const key of requiredKeys) {
        expect(zhStaff).toContain(`${key}:`);
        expect(enStaff).toContain(`${key}:`);
      }
    });

    it('renders current/pending pricing summary, primary next-round button, and overwrite confirmation modal', () => {
      expect(staffApiSource).toContain('export interface PendingTeacherPriceScheduleSummary');
      expect(staffApiSource).toContain('pendingPriceSchedule?: PendingTeacherPriceScheduleSummary | null;');
      expect(teacherViewSource).toContain("t('staff.currentPriceLabel')");
      expect(teacherViewSource).toContain("t('staff.pendingPriceLabel')");
      expect(teacherViewSource).toContain("t('staff.noPendingPrice')");
      expect(teacherViewSource).toContain("t('staff.targetPriceTier')");
      expect(teacherViewSource).toContain('v-model:visible="showOverwritePriceConfirm"');
      expect(teacherViewSource).toContain(':title="t(\'staff.overwritePriceTitle\')"');
      expect(teacherViewSource).toContain(':error-message="overwritePriceError"');
      expect(teacherViewSource).toContain('confirmOverwriteScheduledPrice');
      expect(teacherViewSource).toContain('true\n    );');

      const pricingStart = teacherViewSource.indexOf('<!-- Pricing Modal -->');
      const pricingEnd = teacherViewSource.indexOf('<!-- Overwrite Pending Scheduled Price Confirmation Modal -->');
      const pricingSection = teacherViewSource.slice(pricingStart, pricingEnd);
      expect(pricingSection).toContain("t('staff.scheduleNextCycle')");
      expect(pricingSection).toMatch(
        /variant="primary"[\s\S]*@click="submitPricing\('schedule'\)"[\s\S]*t\('staff\.scheduleNextCycle'\)/
      );
      expect(pricingSection).toMatch(
        /variant="secondary"[\s\S]*@click="submitPricing\('immediate'\)"[\s\S]*t\('staff\.immediatePrice'\)/
      );
    });

    it('wires /teacher/card route meta and TeacherCardView read-only preview contract', () => {
      const routerSource = fs.readFileSync(
        path.resolve(__dirname, '../src/router/index.ts'),
        'utf8'
      );
      const teacherCardSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/staff/TeacherCardView.vue'),
        'utf8'
      );

      expect(routerSource).toMatch(
        /path:\s*'\/teacher\/card'[\s\S]*?name:\s*'teacher-card'[\s\S]*?component:\s*TeacherCardView[\s\S]*?allowedRoles:\s*\['teacher'\][\s\S]*?titleKey:\s*'staff\.teacherCardTitle'[\s\S]*?backTo:\s*'\/teacher\/home'/
      );
      expect(teacherCardSource).toContain('getMyTeacherProfile');
      expect(teacherCardSource).toContain('<DreamImagePreviewModal');
      expect(teacherCardSource).toContain("resourceType: 'teacher_classin_qr'");
      expect(teacherCardSource).toContain('<video');
      expect(teacherCardSource).toContain("t('staff.readonlyCardNotice')");
      expect(teacherCardSource).not.toContain('fixed inset-0');
      expect(teacherCardSource).not.toContain('<style');
    });

    it('renders full 06:00-24:00 (36 half-hour slots) in weekly availability template grid', () => {
      expect(ALL_36_SLOTS).toHaveLength(36);
      expect(ALL_36_SLOTS[0]).toBe('06:00');
      expect(ALL_36_SLOTS[ALL_36_SLOTS.length - 1]).toBe('23:30');
      expect(teacherViewSource).toContain('ALL_36_SLOTS');
      expect(teacherViewSource).toContain('const TIME_SLOTS = ALL_36_SLOTS;');
    });

    it('wires monitor teacher draft creation, weekly template collaboration, freeze readonly, and conflict/stale handling', () => {
      expect(staffApiSource).toContain('export interface CreateMonitorTeacherPayload');
      expect(staffApiSource).toContain('export async function listMonitorPriceTiers');
      expect(staffApiSource).toContain('export async function createMonitorTeacher');
      expect(staffApiSource).toContain('export async function getMonitorTeacherWeeklyTemplate');
      expect(staffApiSource).toContain('export async function updateMonitorTeacherWeeklyTemplate');

      expect(teacherViewSource).toContain('isMonitorFrozen');
      expect(teacherViewSource).toContain("status === 'HANDOVER_FROZEN'");
      expect(teacherViewSource).toContain("t('staff.handoverFrozenBanner')");
      expect(teacherViewSource).toContain("viewMode === 'admin' || viewMode === 'monitor'");
      expect(teacherViewSource).toContain('listMonitorPriceTiers()');
      expect(teacherViewSource).toContain('createMonitorTeacher(');
      expect(teacherViewSource).toContain("t('staff.monitorCreateNoAccountHint')");
      expect(teacherViewSource).toContain('getMonitorTeacherWeeklyTemplate(');
      expect(teacherViewSource).toContain('updateMonitorTeacherWeeklyTemplate(');
      expect(teacherViewSource).toContain("teacher.status !== 'RESIGNED'");
      expect(teacherViewSource).toContain(':disabled="isMonitorFrozen"');
      expect(teacherViewSource).toContain('WEEKLY_TEMPLATE_CONFLICTS');
      expect(teacherViewSource).toContain('v-model:visible="showTemplateConflictConfirm"');
      expect(teacherViewSource).toContain('saveWeeklyTemplate(true)');
      expect(teacherViewSource).toContain('STALE_DATA_CONFLICT');
      expect(teacherViewSource).toContain('refreshWeeklyTemplate');
      expect(teacherViewSource).toContain("t('staff.refreshTemplateBtn')");

      const [zhPart, enPart] = i18nSource.split("  'en-US': {");
      const zhErrors = zhPart.slice(
        zhPart.indexOf('    errors: {'),
        zhPart.indexOf('\n    orders: {')
      );
      const enErrors = enPart.slice(
        enPart.indexOf('    errors: {'),
        enPart.indexOf('\n    orders: {')
      );
      for (const code of [
        'MONITOR_HANDOVER_FROZEN',
        'TEACHER_RESIGNED_READONLY',
        'WEEKLY_TEMPLATE_CONFLICTS',
        'PRICE_TIER_DISABLED',
      ]) {
        expect(zhErrors).toContain(`${code}:`);
        expect(enErrors).toContain(`${code}:`);
      }

      const zhStaff = zhPart.slice(
        zhPart.indexOf('    staff: {'),
        zhPart.indexOf('\n    courseware: {')
      );
      const enStaff = enPart.slice(
        enPart.indexOf('    staff: {'),
        enPart.indexOf('\n    courseware: {')
      );
      for (const key of [
        'handoverFrozenBanner',
        'monitorCreateNoAccountHint',
        'weeklyTemplateCloseConfirmTitle',
        'weeklyTemplateCloseConfirmDesc',
        'confirmSaveTemplateBtn',
        'staleTemplateConflictHint',
        'refreshTemplateBtn',
        'weekScheduleBtn',
      ]) {
        expect(zhStaff).toContain(`${key}:`);
        expect(enStaff).toContain(`${key}:`);
      }
      expect(zhStaff).toContain("weekScheduleBtn: '周排期'");
      expect(enStaff).toContain("weekScheduleBtn: 'Weekly Schedule'");
    });

    it('renders teacher card week-schedule entry routing to /calendar with teacherId & origin from for monitor/admin', () => {
      expect(teacherViewSource).toContain("t('staff.weekScheduleBtn')");
      expect(teacherViewSource).toContain('openTeacherWeekSchedule(teacher, $event)');
      expect(teacherViewSource).toContain('`teacher-week-schedule-${teacher.id}`');
      expect(teacherViewSource).toContain("path: '/calendar'");
      expect(teacherViewSource).toContain("viewMode.value === 'admin' ? 'admin-teachers' : 'monitor-teachers'");
      expect(teacherViewSource).toContain('event?.stopPropagation()');
    });
  });
});
