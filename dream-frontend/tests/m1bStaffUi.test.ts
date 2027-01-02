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

    it('renders DreamRevealableEmail on the admin staff teacher card but never email fields or the component on the public parent card', () => {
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

      expect(publicCard).not.toContain('emailMasked');
      expect(publicCard).not.toContain('emailPlaintext');
      expect(publicCard).not.toContain('DreamRevealableEmail');

      expect(staffCard).toContain('<DreamRevealableEmail');
      expect(staffCard).toContain(':masked="teacher.emailMasked"');
      expect(staffCard).toContain(
        ":plaintext=\"viewMode === 'admin' && authStore.isPermanentPrimary ? teacher.emailPlaintext : null\""
      );
      expect(staffCard).not.toContain('{{ teacher.emailMasked }}');
      expect(staffCard).not.toContain('{{ teacher.emailPlaintext }}');
      expect(staffCard).not.toContain('v-if="teacher.emailMasked"');
    });

    it('declares emailMasked and emailPlaintext on the staff teacher and monitor DTOs but not the public teacher DTO', () => {
      const staffApiSource = fs.readFileSync(
        path.resolve(__dirname, '../src/api/staff.ts'),
        'utf8'
      );
      const publicStart = staffApiSource.indexOf('export interface PublicTeacherCardDto');
      const teacherStart = staffApiSource.indexOf('export interface TeacherProfileDto');
      const teacherEnd = staffApiSource.indexOf('export interface TeacherSelfMonitorInfo');
      const monitorStart = staffApiSource.indexOf('export interface MonitorProfileDto');
      const monitorEnd = staffApiSource.indexOf('export interface MonitorHandoverResultDto');
      expect(publicStart).toBeGreaterThan(-1);
      expect(teacherStart).toBeGreaterThan(publicStart);
      expect(teacherEnd).toBeGreaterThan(teacherStart);
      expect(monitorStart).toBeGreaterThan(teacherEnd);
      expect(monitorEnd).toBeGreaterThan(monitorStart);

      const publicDto = staffApiSource.slice(publicStart, teacherStart);
      const teacherDto = staffApiSource.slice(teacherStart, teacherEnd);
      const monitorDto = staffApiSource.slice(monitorStart, monitorEnd);
      expect(publicDto).not.toContain('emailPlaintext');
      expect(teacherDto).toMatch(/emailMasked\?: string \| null;/);
      expect(teacherDto).toMatch(/emailPlaintext\?: string \| null;/);
      expect(monitorDto).toMatch(/emailMasked\?: string \| null;/);
      expect(monitorDto).toMatch(/emailPlaintext\?: string \| null;/);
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
      expect(teacherSource).not.toMatch(/v-model[^"\n]*accountId/);
      expect(teacherSource).not.toMatch(/accountId\s*:/);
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
      expect(monitorSource).toContain("uploadOriginalImageAsset(file, 'monitor_wechat_qr'");
      expect(monitorSource).not.toContain("uploadProportionalWebpAsset(file, 'monitor_wechat_qr'");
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

  describe('Lossless Original QR Upload & Gated Parent ClassIn QR', () => {
    it('public teacher card type exposes hasClassinQr and never classinQrKey', () => {
      const staffApiSource = fs.readFileSync(
        path.resolve(__dirname, '../src/api/staff.ts'),
        'utf8'
      );
      const dtoStart = staffApiSource.indexOf('export interface PublicTeacherCardDto');
      const dtoEnd = staffApiSource.indexOf('export interface TeacherProfileDto');
      expect(dtoStart).toBeGreaterThan(-1);
      expect(dtoEnd).toBeGreaterThan(dtoStart);
      const publicDto = staffApiSource.slice(dtoStart, dtoEnd);
      expect(publicDto).toContain('hasClassinQr: boolean;');
      expect(publicDto).not.toContain('classinQrKey');

      const teacherSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/staff/TeacherDirectoryView.vue'),
        'utf8'
      );
      const publicStart = teacherSource.indexOf('v-for="teacher in publicTeachers"');
      const staffStart = teacherSource.indexOf('v-for="teacher in filteredStaffTeachers"');
      const publicCard = teacherSource.slice(publicStart, staffStart);
      expect(publicCard).toContain('teacher.hasClassinQr');
      expect(publicCard).not.toContain('classinQrKey');
      expect(teacherSource).toContain('getTeacherClassinQrKey(');
      expect(teacherSource).toContain("resourceType: 'teacher_classin_qr'");
      expect(teacherSource).toContain('CLASSIN_QR_REQUIRES_PURCHASE');
      expect(teacherSource).toContain("t('staff.classinQrRequiresPurchase')");
    });

    it('declares ClassIn purchase-gate and QR validation copy in both locales', () => {
      const i18nSource = fs.readFileSync(
        path.resolve(__dirname, '../src/i18n/index.ts'),
        'utf8'
      );
      const [zhPart, enPart] = i18nSource.split("  'en-US': {");
      const zhStaff = zhPart.slice(
        zhPart.indexOf('    staff: {'),
        zhPart.indexOf('\n    courseware: {')
      );
      const enStaff = enPart.slice(
        enPart.indexOf('    staff: {'),
        enPart.indexOf('\n    courseware: {')
      );
      for (const key of ['classinQrButton', 'classinQrRequiresPurchase', 'qrUploadInvalid', 'qrUploadTooLarge']) {
        expect(zhStaff).toContain(`${key}:`);
        expect(enStaff).toContain(`${key}:`);
      }
      expect(zhStaff).toContain("classinQrRequiresPurchase: '购课后即可查看老师 ClassIn 联系方式'");
      expect(enStaff).toContain("classinQrRequiresPurchase: 'ClassIn contact unlocks after purchase'");
    });

    it('rejects non-image and >1MB files before presign without invocation', async () => {
      const presignMock = fileApi.getPresignedUploadUrl as jest.MockedFunction<
        typeof fileApi.getPresignedUploadUrl
      >;
      const compressMock = avatarCrop.compressImageToWebpMaxWidth as jest.MockedFunction<
        typeof avatarCrop.compressImageToWebpMaxWidth
      >;

      const gifBlob = new Blob([new Uint8Array(100)], { type: 'image/gif' });
      await expect(
        staffApi.uploadOriginalImageAsset(gifBlob, 'teacher_classin_qr', 'qr.gif')
      ).rejects.toMatchObject({ code: 'INVALID_IMAGE_TYPE' });

      const oversized = new Blob([new Uint8Array(1024 * 1024 + 1)], { type: 'image/png' });
      await expect(
        staffApi.uploadOriginalImageAsset(oversized, 'teacher_classin_qr', 'qr.png')
      ).rejects.toMatchObject({ code: 'IMAGE_TOO_LARGE' });

      expect(presignMock).not.toHaveBeenCalled();
      expect(compressMock).not.toHaveBeenCalled();
    });

    it('uploads the original blob with its real content type and size without compression', async () => {
      const presignMock = fileApi.getPresignedUploadUrl as jest.MockedFunction<
        typeof fileApi.getPresignedUploadUrl
      >;
      presignMock.mockResolvedValueOnce({
        key: 'private/dream/teachers/qr/original.png',
        uploadUrl: 'https://s3.example.com/upload-qr',
        method: 'PUT',
        expiresInSeconds: 300,
      });
      const uploadMock = fileApi.uploadFileToPresignedUrl as jest.MockedFunction<
        typeof fileApi.uploadFileToPresignedUrl
      >;
      uploadMock.mockResolvedValueOnce(undefined);
      const compressMock = avatarCrop.compressImageToWebpMaxWidth as jest.MockedFunction<
        typeof avatarCrop.compressImageToWebpMaxWidth
      >;

      const original = new File([new Uint8Array(2048)], 'classin.png', { type: 'image/png' });
      const key = await staffApi.uploadOriginalImageAsset(
        original,
        'teacher_classin_qr',
        'classin.png'
      );

      expect(presignMock).toHaveBeenCalledWith({
        bizType: 'teacher_classin_qr',
        contentType: 'image/png',
        fileSizeBytes: original.size,
        fileName: 'classin.png',
      });
      expect(uploadMock).toHaveBeenCalledWith(
        'https://s3.example.com/upload-qr',
        original,
        'image/png'
      );
      expect(compressMock).not.toHaveBeenCalled();
      expect(key).toBe('private/dream/teachers/qr/original.png');
    });

    it('uses the lossless helper for teacher ClassIn QR while photos stay on the 768px WebP path', () => {
      const teacherSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/staff/TeacherFormView.vue'),
        'utf8'
      );
      expect(teacherSource).toContain("uploadOriginalImageAsset(file, 'teacher_classin_qr', file.name)");
      expect(teacherSource).toContain("uploadProportionalWebpAsset(file, 'teacher_photo'");
      expect(teacherSource).not.toContain("uploadProportionalWebpAsset(\n      file,\n      'teacher_classin_qr'");
      expect(teacherSource).toContain('accept="image/jpeg,image/png,image/webp"');
    });

    it('uses the lossless helper and maps validation errors at the ProfileView monitor QR site', () => {
      const profileSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/ProfileView.vue'),
        'utf8'
      );
      expect(profileSource).toContain("uploadOriginalImageAsset(file, 'monitor_wechat_qr', file.name)");
      expect(profileSource).not.toContain("uploadProportionalWebpAsset(file, 'monitor_wechat_qr'");
      expect(profileSource).toContain('ImageUploadValidationError');
      expect(profileSource).toContain("t('staff.qrUploadInvalid')");
      expect(profileSource).toContain("t('staff.qrUploadTooLarge')");
      expect(profileSource).not.toContain('accept="image/*"');

      const monitorSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/staff/MonitorManagementView.vue'),
        'utf8'
      );
      expect(monitorSource).not.toContain('accept="image/jpeg,image/png,image/webp,image/*"');
      expect(monitorSource.match(/accept="image\/jpeg,image\/png,image\/webp"/g) ?? []).toHaveLength(3);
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
    const teacherFormSource = fs.readFileSync(
      path.resolve(__dirname, '../src/views/staff/TeacherFormView.vue'),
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
      expect(teacherFormSource).toContain('<DreamImagePreviewModal');
      expect(teacherFormSource).toContain('galleryPhotosDraft');
      expect(teacherFormSource).toContain('galleryPhotos: galleryPhotosPayload');
      expect(teacherFormSource).toContain('galleryPhotosDraft.length >= 6');
      expect(teacherFormSource).toContain('removeGalleryPhoto(');
      expect(teacherViewSource).toContain('resolveTeacherGalleryItems(');
      expect(teacherFormSource).toContain('resolveTeacherGalleryItems(');
      expect(teacherViewSource).toContain('resolveTeacherPrimaryPhotoUrl(');
      expect(teacherViewSource).toContain('openTeacherGalleryPreview(');
      expect(teacherFormSource).toContain('openEditGalleryPreview(');
      expect(teacherViewSource).toContain("resourceType: 'teacher_classin_qr'");
      expect(teacherFormSource).toContain("resourceType: 'teacher_classin_qr'");
      expect(teacherFormSource).toContain('qrRestoreToken');
      expect(teacherViewSource).toContain("t('staff.viewClassinQr')");
    });

    it('distinguishes card weekly template button copy from editor heading copy in both locales', () => {
      const availabilityViewSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/staff/TeacherWeeklyAvailabilityView.vue'),
        'utf-8'
      );
      expect(availabilityViewSource).toContain("t('staff.weeklyTemplateTitle')");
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
      const availabilityViewSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/staff/TeacherWeeklyAvailabilityView.vue'),
        'utf-8'
      );
      expect(ALL_36_SLOTS).toHaveLength(36);
      expect(ALL_36_SLOTS[0]).toBe('06:00');
      expect(ALL_36_SLOTS[ALL_36_SLOTS.length - 1]).toBe('23:30');
      expect(availabilityViewSource).toContain('ALL_36_SLOTS');
      expect(availabilityViewSource).toContain('const TIME_SLOTS = ALL_36_SLOTS;');
    });

    it('wires monitor teacher draft creation, weekly template collaboration, freeze readonly, and conflict/stale handling', () => {
      const availabilityViewSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/staff/TeacherWeeklyAvailabilityView.vue'),
        'utf-8'
      );
      expect(staffApiSource).toContain('export interface CreateMonitorTeacherPayload');
      expect(staffApiSource).toContain('export async function listMonitorPriceTiers');
      expect(staffApiSource).toContain('export async function createMonitorTeacher');
      expect(staffApiSource).toContain('export async function getMonitorTeacherWeeklyTemplate');
      expect(staffApiSource).toContain('export async function updateMonitorTeacherWeeklyTemplate');

      expect(teacherViewSource).toContain('isMonitorFrozen');
      expect(teacherViewSource).toContain("status === 'HANDOVER_FROZEN'");
      expect(teacherViewSource).toContain("t('staff.handoverFrozenBanner')");
      expect(teacherViewSource).toContain("viewMode === 'admin' || viewMode === 'monitor'");
      expect(teacherFormSource).toContain('createMonitorTeacher(');
      expect(teacherFormSource).toContain("t('staff.monitorCreateNoAccountHint')");
      expect(teacherViewSource).toContain("teacher.status !== 'RESIGNED'");
      expect(teacherViewSource).toContain(':disabled="isMonitorFrozen"');
      expect(availabilityViewSource).toContain('getMonitorTeacherWeeklyTemplate(');
      expect(availabilityViewSource).toContain('updateMonitorTeacherWeeklyTemplate(');
      expect(availabilityViewSource).toContain('WEEKLY_TEMPLATE_CONFLICTS');
      expect(availabilityViewSource).toContain('v-model:visible="showTemplateConflictConfirm"');
      expect(availabilityViewSource).toContain('saveTemplate(true)');
      expect(availabilityViewSource).toContain('STALE_DATA_CONFLICT');
      expect(availabilityViewSource).toContain('refreshTemplate');
      expect(availabilityViewSource).toContain("t('staff.refreshTemplateBtn')");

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

  describe('M1B Admin Plaintext Email Reveal', () => {
    const revealablePath = path.resolve(
      __dirname,
      '../src/components/ui/DreamRevealableEmail.vue'
    );
    const teacherViewPath = path.resolve(
      __dirname,
      '../src/views/staff/TeacherDirectoryView.vue'
    );
    const monitorViewPath = path.resolve(
      __dirname,
      '../src/views/staff/MonitorManagementView.vue'
    );

    it('implements DreamRevealableEmail with masked default, reveal/hide, copy, dash fallback and no auto-hide timer', () => {
      expect(fs.existsSync(revealablePath)).toBe(true);
      const source = fs.readFileSync(revealablePath, 'utf8');

      expect(source).toContain(
        '(c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.'
      );
      expect(source).not.toContain('<style');
      expect(source).not.toContain('fixed inset-0');
      expect(source).not.toContain('setTimeout');
      expect(source).not.toContain('setInterval');
      expect(source).not.toContain('DreamModal');
      expect(source).not.toContain('accountId');
      expect(source).not.toMatch(/from '\.\.\/\.\.\/api\//);

      expect(source).toContain("from '../../utils/studentContact'");
      expect(source).toContain('copyTextToClipboard');
      expect(source).toContain('useI18n');
      expect(source).toContain('Icon as TIcon');
      expect(source).toContain('Toast');

      expect(source).toContain("t('staff.revealEmail')");
      expect(source).toContain("t('staff.hideEmail')");
      expect(source).toContain("t('staff.copyEmail')");
      expect(source).toContain("t('staff.emailCopied')");
      expect(source).toContain("t('staff.emailCopyFailed')");

      expect(source).toContain('<t-icon name="browse" size="14px" />');
      expect(source).toContain('<t-icon name="browse-off" size="14px" />');
      expect(source).toContain('<t-icon name="copy" size="14px" />');
      expect(source).toContain('—');
      expect(source).toContain('aria-label');
      expect(source).toContain(':title');

      expect(source).toContain('const revealed = ref(false);');
      expect(source).toMatch(/watch\(\s*\(\) => \[props\.plaintext, props\.masked\]/);
      expect(source).toContain('revealed.value = false;');
      expect(source).toContain("Toast({ message: t('staff.emailCopied'), theme: 'success' })");
      expect(source).toContain("Toast({ message: t('staff.emailCopyFailed'), theme: 'error' })");
      expect(source).toMatch(/await copyTextToClipboard\(props\.plaintext\)/);
    });

    it('wires DreamRevealableEmail and permanent-admin gated plaintext search in MonitorManagementView', () => {
      const source = fs.readFileSync(monitorViewPath, 'utf8');
      expect(source).not.toMatch(/accountId/);
      expect(source).toContain(
        "import DreamRevealableEmail from '../../components/ui/DreamRevealableEmail.vue';"
      );
      expect(source).toContain('<DreamRevealableEmail');
      expect(source).toContain(':masked="monitor.emailMasked"');
      expect(source).toContain(
        ':plaintext="authStore.isPermanentPrimary && !isMonitorSelf ? monitor.emailPlaintext : null"'
      );
      expect(source).not.toContain('{{ monitor.emailMasked }}');
      expect(source).not.toContain('v-if="monitor.emailMasked"');

      const searchSection = source.slice(
        source.indexOf('const filteredMonitors'),
        source.indexOf('// Appoint modal')
      );
      expect(searchSection).toContain('authStore.isPermanentPrimary && !isMonitorSelf.value');
      expect(searchSection).toContain("? monitor.emailPlaintext || monitor.emailMasked || ''");
      expect(searchSection).toContain(": monitor.emailMasked || ''");
    });

    it('wires DreamRevealableEmail and permanent-admin gated plaintext search in TeacherDirectoryView', () => {
      const source = fs.readFileSync(teacherViewPath, 'utf8');
      expect(source).toContain(
        "import DreamRevealableEmail from '../../components/ui/DreamRevealableEmail.vue';"
      );

      const filteredSection = source.slice(
        source.indexOf('const filteredStaffTeachers'),
        source.indexOf('// Teacher form modal')
      );
      expect(filteredSection).toContain(
        "viewMode.value === 'admin' && authStore.isPermanentPrimary"
      );
      expect(filteredSection).toContain("? teacher.emailPlaintext || teacher.emailMasked || ''");
      expect(filteredSection).toContain(": teacher.emailMasked || ''");
      expect(filteredSection).not.toContain('accountEmail');
      expect(filteredSection).not.toContain('extra.');
    });

    it('declares the five reveal/copy email i18n keys with matching copy in zh-CN and en-US', () => {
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
      const expected: Array<[string, string, string]> = [
        ['revealEmail', '显示完整邮箱', 'Show full email'],
        ['hideEmail', '隐藏完整邮箱', 'Hide full email'],
        ['copyEmail', '复制邮箱', 'Copy email'],
        ['emailCopied', '已复制', 'Copied'],
        ['emailCopyFailed', '复制失败，请手动复制', 'Copy failed, please copy manually'],
      ];
      for (const [key, zh, en] of expected) {
        expect(zhStaff).toContain(`${key}: '${zh}'`);
        expect(enStaff).toContain(`${key}: '${en}'`);
        expect(zhStaff.split(`${key}:`).length - 1).toBe(1);
        expect(enStaff.split(`${key}:`).length - 1).toBe(1);
      }
    });
  });

  describe('Parent Media Parity — Teacher Video Upload, Playback & Bilingual Intro', () => {
    const teacherViewSource = fs.readFileSync(
      path.resolve(__dirname, '../src/views/staff/TeacherDirectoryView.vue'),
      'utf8'
    );
    const teacherFormSource = fs.readFileSync(
      path.resolve(__dirname, '../src/views/staff/TeacherFormView.vue'),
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

    it('declares videoUrl on both public and staff teacher DTOs', () => {
      const publicStart = staffApiSource.indexOf('export interface PublicTeacherCardDto');
      const teacherStart = staffApiSource.indexOf('export interface TeacherProfileDto');
      const selfStart = staffApiSource.indexOf('export interface TeacherSelfMonitorInfo');
      expect(publicStart).toBeGreaterThan(-1);
      expect(teacherStart).toBeGreaterThan(publicStart);
      expect(selfStart).toBeGreaterThan(teacherStart);

      const publicDto = staffApiSource.slice(publicStart, teacherStart);
      const teacherDto = staffApiSource.slice(teacherStart, selfStart);
      expect(publicDto).toContain('videoUrl?: string | null;');
      expect(teacherDto).toContain('videoUrl?: string | null;');
    });

    it('rejects WebM and non-MP4 files and >50MB files before presign', async () => {
      const presignMock = fileApi.getPresignedUploadUrl as jest.MockedFunction<
        typeof fileApi.getPresignedUploadUrl
      >;
      const uploadMock = fileApi.uploadFileToPresignedUrl as jest.MockedFunction<
        typeof fileApi.uploadFileToPresignedUrl
      >;

      const webm = new File([new Uint8Array(64)], 'intro.webm', { type: 'video/webm' });
      await expect(staffApi.uploadTeacherVideoAsset(webm, 'intro.webm')).rejects.toMatchObject({
        code: 'INVALID_VIDEO_TYPE',
      });

      const emptyMimeWebm = new File([new Uint8Array(64)], 'intro.webm', { type: '' });
      await expect(
        staffApi.uploadTeacherVideoAsset(emptyMimeWebm, 'intro.webm')
      ).rejects.toMatchObject({ code: 'INVALID_VIDEO_TYPE' });

      const mp4MimeWebmName = new File([new Uint8Array(64)], 'disguised.webm', {
        type: 'video/mp4',
      });
      await expect(
        staffApi.uploadTeacherVideoAsset(mp4MimeWebmName, 'disguised.webm')
      ).rejects.toMatchObject({ code: 'INVALID_VIDEO_TYPE' });

      const mov = new File([new Uint8Array(64)], 'intro.mov', { type: 'video/quicktime' });
      await expect(staffApi.uploadTeacherVideoAsset(mov, 'intro.mov')).rejects.toMatchObject({
        code: 'INVALID_VIDEO_TYPE',
      });

      const oversized = {
        type: 'video/mp4',
        size: staffApi.TEACHER_VIDEO_MAX_BYTES + 1,
      } as Blob;
      await expect(
        staffApi.uploadTeacherVideoAsset(oversized, 'huge.mp4')
      ).rejects.toMatchObject({ code: 'VIDEO_TOO_LARGE' });

      expect(presignMock).not.toHaveBeenCalled();
      expect(uploadMock).not.toHaveBeenCalled();
    });

    it('presigns teacher_video as video/mp4 with real size and uploads the original file', async () => {
      const presignMock = fileApi.getPresignedUploadUrl as jest.MockedFunction<
        typeof fileApi.getPresignedUploadUrl
      >;
      presignMock.mockResolvedValueOnce({
        key: 'private/dream/teachers/video/intro.mp4',
        uploadUrl: 'https://s3.example.com/upload-video',
        method: 'PUT',
        expiresInSeconds: 300,
      });
      const uploadMock = fileApi.uploadFileToPresignedUrl as jest.MockedFunction<
        typeof fileApi.uploadFileToPresignedUrl
      >;
      uploadMock.mockResolvedValueOnce(undefined);

      const mp4 = new File([new Uint8Array(4096)], 'intro.mp4', { type: 'video/mp4' });
      const key = await staffApi.uploadTeacherVideoAsset(mp4, 'intro.mp4');

      expect(presignMock).toHaveBeenCalledWith({
        bizType: 'teacher_video',
        contentType: 'video/mp4',
        fileSizeBytes: mp4.size,
        fileName: 'intro.mp4',
      });
      expect(uploadMock).toHaveBeenCalledWith(
        'https://s3.example.com/upload-video',
        mp4,
        'video/mp4'
      );
      expect(key).toBe('private/dream/teachers/video/intro.mp4');

      presignMock.mockResolvedValueOnce({
        key: 'private/dream/teachers/video/no-mime.mp4',
        uploadUrl: 'https://s3.example.com/upload-video-2',
        method: 'PUT',
        expiresInSeconds: 300,
      });
      uploadMock.mockResolvedValueOnce(undefined);
      const noMimeMp4 = new File([new Uint8Array(1024)], 'no-mime.mp4', { type: '' });
      await expect(staffApi.uploadTeacherVideoAsset(noMimeMp4, 'no-mime.mp4')).resolves.toBe(
        'private/dream/teachers/video/no-mime.mp4'
      );
    });

    it('wires the edit form video upload control, 50MB/WebM validation, hint and payload persistence', () => {
      const teacherFormSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/staff/TeacherFormView.vue'),
        'utf8'
      );
      expect(teacherFormSource).toContain('videoKey: null as string | null');
      expect(teacherFormSource).toContain('accept="video/mp4"');
      expect(teacherFormSource).toContain('@change="handleVideoSelected"');
      expect(teacherFormSource).toContain('uploadTeacherVideoAsset(');
      expect(teacherFormSource).toContain('VideoUploadValidationError');
      expect(teacherFormSource).toContain("t('staff.videoUploadInvalid')");
      expect(teacherFormSource).toContain("t('staff.videoUploadTooLarge')");
      expect(teacherFormSource).toContain("t('staff.videoIphoneHint')");
      expect(teacherFormSource).toContain('function removeVideo');
      expect(teacherFormSource).toContain('removeVideo');
      expect(teacherFormSource).toContain('videoPreviewUrl');
      expect(teacherFormSource).toContain('videoKey: teacher.videoKey ?? null');
      expect(teacherViewSource).toContain('function openEditTeacher');

      const saveStart = teacherFormSource.indexOf('async function saveTeacher');
      const saveEnd = teacherFormSource.indexOf('watch(');
      const saveSection = teacherFormSource.slice(saveStart, saveEnd);
      expect(saveSection).toContain('updateMonitorTeacher(');
      expect(saveSection).toContain('updateAdminTeacher(');
      expect(saveSection).toContain('createMonitorTeacher(');
      expect(saveSection).toContain('createAdminTeacher(');
      expect(saveSection.match(/videoKey: teacherForm\.value\.videoKey/g) ?? []).toHaveLength(3);
    });

    it('declares MP4 validation, iPhone compatibility hint and parent fallback copy in both locales', () => {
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
      for (const key of [
        'videoLabel',
        'clickToUploadVideo',
        'videoUploaded',
        'videoUploadInvalid',
        'videoUploadTooLarge',
        'videoIphoneHint',
        'parentVideoPlay',
        'parentVideoFallback',
        'parentIntroZhTab',
        'parentIntroEnTab',
      ]) {
        expect(zhStaff).toContain(`${key}:`);
        expect(enStaff).toContain(`${key}:`);
      }
      expect(zhStaff).toContain(
        "videoIphoneHint: '为避免部分安卓设备黑屏，iPhone 录制/导出视频请选择‘兼容性最佳’格式（勿使用默认 HEVC 高效率编码）'"
      );
      expect(enStaff).toContain('Most Compatible');
      expect(enStaff).toContain('HEVC');
      expect(zhStaff).toContain(
        "parentVideoFallback: '当前设备暂无法播放该视频格式，请联系负责班长重新上传兼容版视频'"
      );
      expect(enStaff).toContain(
        "parentVideoFallback: 'This device cannot play this video format; please ask the responsible monitor to upload a compatible version'"
      );
    });

    it('renders the parent card play affordance, inline video element and error fallback', () => {
      const publicStart = teacherViewSource.indexOf('v-for="teacher in publicTeachers"');
      const staffStart = teacherViewSource.indexOf('v-for="teacher in filteredStaffTeachers"');
      expect(publicStart).toBeGreaterThan(-1);
      expect(staffStart).toBeGreaterThan(publicStart);
      const publicCard = teacherViewSource.slice(publicStart, staffStart);

      const introSwitchIdx = publicCard.indexOf('resolveParentIntroLang(teacher)');
      const introTextIdx = publicCard.indexOf('resolveParentIntroText(teacher)');
      const videoIdx = publicCard.indexOf('resolveTeacherVideoUrl(teacher)');
      expect(introSwitchIdx).toBeGreaterThan(-1);
      expect(introTextIdx).toBeGreaterThan(introSwitchIdx);
      expect(videoIdx).toBeGreaterThan(introTextIdx);

      expect(publicCard).toContain('resolveTeacherVideoUrl(teacher)');
      expect(publicCard).toContain('parentVideoPlaying[teacher.id]');
      expect(publicCard).toContain('@click="startParentVideo(teacher)"');
      expect(publicCard).toContain('@error="handleParentVideoError(teacher.id)"');
      expect(publicCard).toContain("<video");
      expect(publicCard).toContain('controls');
      expect(publicCard).toContain('playsinline');
      expect(publicCard).toContain('autoplay');
      expect(publicCard).toContain('class="aspect-video w-full"');
      expect(publicCard).toContain("t('staff.parentVideoFallback')");
      expect(publicCard).toContain("t('staff.parentVideoPlay')");
      expect(publicCard).toContain("t('staff.introVideoTitle')");

      expect(teacherViewSource).toContain('function resolveTeacherVideoUrl');
      expect(teacherViewSource).toContain('videoUrl');
      expect(teacherViewSource).toContain('videoKey');
      expect(teacherViewSource).toContain('function startParentVideo');
      expect(teacherViewSource).toContain('function handleParentVideoError');
      expect(teacherViewSource).toContain('parentVideoPlaying.value = { [teacher.id]: true }');
      expect(teacherViewSource).toContain('parentVideoPlaying.value = { ...parentVideoPlaying.value, [teacherId]: false }');
      expect(teacherViewSource).toContain('parentVideoError.value = { ...parentVideoError.value, [teacherId]: true }');
    });

    it('renders a per-card bilingual intro switch defaulting to locale and disabling empty languages', () => {
      const publicStart = teacherViewSource.indexOf('v-for="teacher in publicTeachers"');
      const staffStart = teacherViewSource.indexOf('v-for="teacher in filteredStaffTeachers"');
      const publicCard = teacherViewSource.slice(publicStart, staffStart);

      expect(publicCard).toContain('<DreamFilterPills');
      expect(publicCard).toContain(':model-value="resolveParentIntroLang(teacher)"');
      expect(publicCard).toContain(':options="resolveParentIntroOptions(teacher)"');
      expect(publicCard).toContain('@update:model-value="(value: string) => setParentIntroLang(teacher, value)"');
      expect(publicCard).toContain('{{ resolveParentIntroText(teacher) }}');

      expect(teacherViewSource).toContain('function defaultParentIntroLang');
      expect(teacherViewSource).toContain("const preferred: ParentIntroLang = locale.value === 'en-US' ? 'en' : 'zh';");
      expect(teacherViewSource).toContain('disabled: !hasTeacherIntroZh(teacher)');
      expect(teacherViewSource).toContain('disabled: !hasTeacherIntroEn(teacher)');
      expect(teacherViewSource).toContain("if (lang === 'zh' && !hasTeacherIntroZh(teacher)) return;");
      expect(teacherViewSource).toContain("if (lang === 'en' && !hasTeacherIntroEn(teacher)) return;");
      expect(teacherViewSource).toContain('parentIntroLangByTeacher.value = {');
      expect(teacherViewSource).toContain("if (lang === 'en') return (teacher.introEn || teacher.introZh || '').trim();");
      expect(teacherViewSource).toContain("return (teacher.introZh || teacher.introEn || '').trim();");

      const setterStart = teacherViewSource.indexOf('function setParentIntroLang');
      const setterEnd = teacherViewSource.indexOf('function resolveParentIntroText');
      const setterSection = teacherViewSource.slice(setterStart, setterEnd);
      expect(setterSection).not.toContain('loadData');
      expect(setterSection).not.toContain('router.push');

      const pillsSource = fs.readFileSync(
        path.resolve(__dirname, '../src/components/ui/DreamFilterPills.vue'),
        'utf8'
      );
      expect(pillsSource).toContain(':disabled="option.disabled"');
      expect(pillsSource).toContain('getFilterPillClasses(modelValue === option.value, size, option.disabled)');
    });

    it('serializes parent video playback, resets state on reload, and guards stale video uploads', () => {
      const startSection = teacherViewSource.slice(
        teacherViewSource.indexOf('function startParentVideo'),
        teacherViewSource.indexOf('function handleParentVideoError')
      );
      expect(startSection).toContain('parentVideoPlaying.value = { [teacher.id]: true }');
      expect(startSection).not.toContain('...parentVideoPlaying.value');

      const loadSection = teacherViewSource.slice(
        teacherViewSource.indexOf('async function loadData'),
        teacherViewSource.indexOf('function openCreateTeacher')
      );
      const resetPlayingIdx = loadSection.indexOf('parentVideoPlaying.value = {};');
      const resetErrorIdx = loadSection.indexOf('parentVideoError.value = {};');
      const assignIdx = loadSection.indexOf('publicTeachers.value = await getPublicTeachers');
      expect(resetPlayingIdx).toBeGreaterThan(-1);
      expect(resetErrorIdx).toBeGreaterThan(-1);
      expect(assignIdx).toBeGreaterThan(resetPlayingIdx);
      expect(assignIdx).toBeGreaterThan(resetErrorIdx);

      const teacherFormSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/staff/TeacherFormView.vue'),
        'utf8'
      );
      const videoHandler = teacherFormSource.slice(
        teacherFormSource.indexOf('async function handleVideoSelected'),
        teacherFormSource.indexOf('function removeVideo')
      );
      expect(videoHandler).toContain('videoUploadToken += 1');
      expect(videoHandler).toContain('const currentToken = videoUploadToken');
      expect(videoHandler).toContain('const expectedTeacherId = editingTeacherId.value');
      expect(videoHandler).toContain('currentToken !== videoUploadToken');
      expect(videoHandler).toContain('!isAlive');
      expect(videoHandler).toContain('editingTeacherId.value !== expectedTeacherId');
      expect(videoHandler).toContain('revokeIfBlobUrl(previewUrl)');

      const unmountHook = teacherFormSource.slice(
        teacherFormSource.indexOf('onUnmounted('),
        teacherFormSource.indexOf('</script>')
      );
      expect(unmountHook).toContain('videoUploadToken += 1');
      expect(unmountHook).toContain('isAlive = false');
    });
  });

  describe('Album Controls, Weekly Template Copy, Default Sorting & MINE Filter', () => {
    const teacherViewSource = fs.readFileSync(
      path.resolve(__dirname, '../src/views/staff/TeacherDirectoryView.vue'),
      'utf8'
    );
    const teacherFormSource = fs.readFileSync(
      path.resolve(__dirname, '../src/views/staff/TeacherFormView.vue'),
      'utf8'
    );
    const i18nSource = fs.readFileSync(
      path.resolve(__dirname, '../src/i18n/index.ts'),
      'utf8'
    );
    const [zhPart, enPart] = i18nSource.split("  'en-US': {");
    const zhStaff = zhPart.slice(
      zhPart.indexOf('    staff: {'),
      zhPart.indexOf('\n    courseware: {')
    );
    const enStaff = enPart.slice(
      enPart.indexOf('    staff: {'),
      enPart.indexOf('\n    courseware: {')
    );

    it('sets a primary avatar from thumbnail or set-primary control and shows the primary badge', () => {
      const setterSection = teacherFormSource.slice(
        teacherFormSource.indexOf('function setPrimaryGalleryPhoto'),
        teacherFormSource.indexOf('function moveGalleryPhoto')
      );
      expect(setterSection).toContain('galleryPhotosDraft.value.some((item) => item.key === key)');
      expect(setterSection).toContain('teacherForm.value.photoKey = key;');

      expect(teacherFormSource).toContain('function isPrimaryGalleryPhoto');
      expect(teacherFormSource).toContain('isPrimaryGalleryPhoto(photo.key)');
      expect(teacherFormSource).toContain("t('staff.primaryPhotoBadge')");
      expect(teacherFormSource).toContain("t('staff.setPrimaryPhoto')");
      expect(teacherFormSource.match(/setPrimaryGalleryPhoto\(photo\.key\)/g)?.length ?? 0).toBeGreaterThanOrEqual(2);

      const initSection = teacherFormSource.slice(
        teacherFormSource.indexOf('async function initForm'),
        teacherFormSource.indexOf('async function handleLookupTeacherEmail')
      );
      expect(initSection).toContain('teacher.photoKey &&');
      expect(initSection).toContain('galleryPhotosDraft.value.some((item) => item.key === teacher.photoKey)');
      expect(initSection).toContain('photoKey: initialPrimaryPhotoKey');

      for (const key of ['primaryPhotoBadge', 'setPrimaryPhoto', 'previewPhoto']) {
        expect(zhStaff).toContain(`${key}:`);
        expect(enStaff).toContain(`${key}:`);
      }
      expect(zhStaff).toContain("primaryPhotoBadge: '主头像'");
      expect(enStaff).toContain("primaryPhotoBadge: 'Avatar'");
      expect(zhStaff).toContain("setPrimaryPhoto: '设为主头像'");
    });

    it('reorders gallery photos with end-disabled move controls and persists sortOrder', () => {
      const moveSection = teacherFormSource.slice(
        teacherFormSource.indexOf('function moveGalleryPhoto'),
        teacherFormSource.indexOf('function removeGalleryPhoto')
      );
      expect(moveSection).toContain('const next = [...galleryPhotosDraft.value];');
      expect(moveSection).toContain('const [moved] = next.splice(index, 1);');
      expect(moveSection).toContain('next.splice(targetIndex, 0, moved);');
      expect(moveSection).toContain('galleryPhotosDraft.value = next;');
      expect(moveSection).not.toContain('teacherForm.value.photoKey');

      expect(teacherFormSource).toContain('@click="moveGalleryPhoto(idx, -1)"');
      expect(teacherFormSource).toContain('@click="moveGalleryPhoto(idx, 1)"');
      expect(teacherFormSource).toContain(':disabled="idx === 0"');
      expect(teacherFormSource).toContain(':disabled="idx === galleryPhotosDraft.length - 1"');

      const saveSection = teacherFormSource.slice(
        teacherFormSource.indexOf('async function saveTeacher'),
        teacherFormSource.indexOf('watch(')
      );
      expect(saveSection).toContain('teacherForm.value.photoKey &&');
      expect(saveSection).toContain(
        'galleryPhotosDraft.value.some((item) => item.key === teacherForm.value.photoKey)'
      );
      expect(saveSection).toContain('sortOrder: idx');
      expect(saveSection).toContain('galleryPhotos: galleryPhotosPayload');
      expect(saveSection).toContain('photoKey: primaryPhotoKey');

      expect(zhStaff).toContain("movePhotoLeft: '左移'");
      expect(zhStaff).toContain("movePhotoRight: '右移'");
      expect(enStaff).toContain('movePhotoLeft:');
      expect(enStaff).toContain('movePhotoRight:');
    });

    it('promotes the first remaining photo only when deleting the current primary', () => {
      const removeSection = teacherFormSource.slice(
        teacherFormSource.indexOf('function removeGalleryPhoto'),
        teacherFormSource.indexOf('async function handlePhotoSelected')
      );
      expect(removeSection).toContain(
        'const wasPrimary = teacherForm.value.photoKey === target.key;'
      );
      expect(removeSection.match(/teacherForm\.value\.photoKey = [^=]/g) ?? []).toHaveLength(1);
      expect(removeSection).toMatch(
        /if \(wasPrimary\) \{\s*teacherForm\.value\.photoKey = galleryPhotosDraft\.value\[0\]\?\.key \?\? null;\s*\}/
      );
    });

    it('retains an explicitly chosen primary when adding photos and defaults only when missing', () => {
      const addSection = teacherFormSource.slice(
        teacherFormSource.indexOf('async function handlePhotoSelected'),
        teacherFormSource.indexOf('async function handleClassinQrSelected')
      );
      expect(addSection).toContain(
        'galleryPhotosDraft.value = [...galleryPhotosDraft.value, { key, previewUrl }];'
      );
      expect(addSection).toContain('const currentPrimary = teacherForm.value.photoKey;');
      expect(addSection).toContain('const primaryStillPresent = Boolean(');
      expect(addSection).toContain(
        'galleryPhotosDraft.value.some((item) => item.key === currentPrimary)'
      );
      expect(addSection.match(/teacherForm\.value\.photoKey = [^=]/g) ?? []).toHaveLength(1);
      expect(addSection).toMatch(
        /if \(!primaryStillPresent\) \{\s*teacherForm\.value\.photoKey = galleryPhotosDraft\.value\[0\]\?\.key \?\? null;\s*\}/
      );
      expect(addSection).toContain('Math.max(0, 6 - galleryPhotosDraft.value.length)');
      expect(addSection).toContain("uploadProportionalWebpAsset(file, 'teacher_photo'");
    });

    it('copies one day slots to weekdays or full week locally with cloned arrays', () => {
      const weeklyUtilSource = fs.readFileSync(
        path.resolve(__dirname, '../src/utils/weeklyAvailability.ts'),
        'utf-8'
      );
      const availabilityViewSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/staff/TeacherWeeklyAvailabilityView.vue'),
        'utf-8'
      );
      expect(weeklyUtilSource).toContain(
        "export const WEEKLY_WORKDAYS: ReadonlyArray<keyof SlotsByDayMap> = ['1', '2', '3', '4', '5'];"
      );
      expect(weeklyUtilSource).toContain('export function copyDaySlotsToTargets(');
      expect(weeklyUtilSource).toContain('next[day] = [...source];');
      expect(weeklyUtilSource).not.toContain('await');
      expect(availabilityViewSource).toContain('copyDaySlotsToTargets(slotsByDay.value, day, WEEKLY_WORKDAYS)');
      expect(availabilityViewSource).toContain('copyDaySlotsToTargets(slotsByDay.value, day, WEEKLY_DAYS)');
      expect(availabilityViewSource).toContain('@click="copyDayToWeekdays(copySourceDay)"');
      expect(availabilityViewSource).toContain('@click="copyDayToFullWeek(copySourceDay)"');
      expect(availabilityViewSource).toContain("t('staff.copyToWeekdaysShort')");
      expect(availabilityViewSource).toContain("t('staff.copyToFullWeekShort')");
      expect(zhStaff).toContain("copyToWeekdays: '复制到工作日'");
      expect(zhStaff).toContain("copyToFullWeek: '复制到全周'");
      expect(enStaff).toContain('copyToWeekdays:');
      expect(enStaff).toContain('copyToFullWeek:');
    });

    it('sorts the filtered list active-first, own/direct-first, then displayName A-Z without mutating source', () => {
      const comparatorSection = teacherViewSource.slice(
        teacherViewSource.indexOf('function compareStaffTeachers'),
        teacherViewSource.indexOf('const monitorFilterOptions')
      );
      expect(comparatorSection).toContain("const aResigned = a.status === 'RESIGNED' ? 1 : 0;");
      expect(comparatorSection).toContain("const bResigned = b.status === 'RESIGNED' ? 1 : 0;");
      expect(comparatorSection).toContain('if (aResigned !== bResigned) return aResigned - bResigned;');
      expect(comparatorSection).toContain('const aOwn = isOwnMonitorTeacher(a) ? 0 : 1;');
      expect(comparatorSection).toContain('const bOwn = isOwnMonitorTeacher(b) ? 0 : 1;');
      expect(comparatorSection).toContain('if (aOwn !== bOwn) return aOwn - bOwn;');
      expect(comparatorSection).toContain(
        "(a.displayName || '').localeCompare(b.displayName || '', 'en', {"
      );
      expect(comparatorSection).toContain("sensitivity: 'base',");
      expect(comparatorSection).toContain('return a.id.localeCompare(b.id);');

      const filteredSection = teacherViewSource.slice(
        teacherViewSource.indexOf('const filteredStaffTeachers'),
        teacherViewSource.indexOf('const parentVideoPlaying')
      );
      expect(filteredSection).toContain('return filtered.slice().sort(compareStaffTeachers);');
      expect(filteredSection).not.toContain('staffTeachers.value.sort(');
    });

    it('adds the admin-only MINE filter before ALL and matches own or platform-direct monitors strictly by ID', () => {
      const ownSection = teacherViewSource.slice(
        teacherViewSource.indexOf('const ownMonitorProfileId'),
        teacherViewSource.indexOf('const monitorFilterOptions')
      );
      expect(ownSection).toContain('authStore.dreamContext?.monitorProfile?.id ?? null');
      expect(ownSection).toContain(
        'Boolean(ownMonitorProfileId.value) &&'
      );
      expect(ownSection).toContain('teacher.monitorProfileId === ownMonitorProfileId.value');
      expect(ownSection).not.toContain('teacher.monitorProfileId === null');

      const platformIdSection = teacherViewSource.slice(
        teacherViewSource.indexOf('const platformDirectMonitorId'),
        teacherViewSource.indexOf('function resolveTeacherMonitorName')
      );
      expect(platformIdSection).toContain('monitors.value.find((m) => m.isPlatformDirect)?.id ?? null');

      const optionsSection = teacherViewSource.slice(
        teacherViewSource.indexOf('const monitorFilterOptions'),
        teacherViewSource.indexOf('const statusFilterOptions')
      );
      expect(optionsSection).toContain("if (viewMode.value === 'admin' && ownMonitorProfileId.value) {");
      expect(optionsSection).toContain("{ value: 'MINE', label: t('staff.mineManagedTeachers') }");
      const mineIdx = optionsSection.indexOf("value: 'MINE'");
      const allIdx = optionsSection.indexOf("value: 'ALL'");
      expect(mineIdx).toBeGreaterThan(-1);
      expect(allIdx).toBeGreaterThan(mineIdx);
      expect(optionsSection).toContain("{ value: 'PLATFORM', label: t('staff.platformDirect') }");
      expect(optionsSection).toContain('.filter((monitor) => !monitor.isPlatformDirect)');

      const selectOptionsSection = teacherFormSource.slice(
        teacherFormSource.indexOf('const monitorSelectOptions'),
        teacherFormSource.indexOf('const priceTierSelectOptions')
      );
      expect(selectOptionsSection).not.toContain("value: ''");
      expect(selectOptionsSection).toContain('.sort((a, b) => (a.isPlatformDirect ? 0 : 1) - (b.isPlatformDirect ? 0 : 1))');
      expect(selectOptionsSection).toContain(
        "monitor.isPlatformDirect ? t('staff.platformDirect') : monitor.displayName"
      );

      const filteredSection = teacherViewSource.slice(
        teacherViewSource.indexOf('const filteredStaffTeachers'),
        teacherViewSource.indexOf('const parentVideoPlaying')
      );
      expect(filteredSection).toContain(
        "selectedMonitorFilter.value === 'MINE' && !isOwnMonitorTeacher(teacher)"
      );
      expect(filteredSection).toContain(
        'Boolean(platformDirectMonitorId.value) &&'
      );
      expect(filteredSection).toContain(
        'teacher.monitorProfileId === platformDirectMonitorId.value'
      );
      expect(filteredSection).toContain('teacher.monitorProfileId !== selectedMonitorFilter.value');

      const saveSection = teacherFormSource.slice(
        teacherFormSource.indexOf('async function saveTeacher'),
        teacherFormSource.indexOf('watch(')
      );
      expect(saveSection).not.toContain('monitorProfileId: teacherForm.value.monitorProfileId || null');

      const staffApiSource = fs.readFileSync(
        path.resolve(__dirname, '../src/api/staff.ts'),
        'utf8'
      );
      expect(staffApiSource).toContain('isPlatformDirect?: boolean;');

      const monitorViewSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/staff/MonitorManagementView.vue'),
        'utf8'
      );
      expect(monitorViewSource).toContain(
        '.sort((a, b) => (a.isPlatformDirect === true ? 0 : 1) - (b.isPlatformDirect === true ? 0 : 1))'
      );
      expect(monitorViewSource).toContain('v-if="monitor.isPlatformDirect === true"');
      expect(monitorViewSource).toContain("t('staff.platformDirectProtected')");
      expect(monitorViewSource).toContain(
        "v-if=\"monitor.status === 'ACTIVE' && monitor.isPlatformDirect !== true\""
      );
      expect(monitorViewSource).toContain(
        "v-if=\"monitor.status !== 'RESIGNED' && monitor.isPlatformDirect !== true\""
      );

      expect(zhStaff).toContain("mineManagedTeachers: '⭐ 我亲自管的'");
      expect(enStaff).toContain('mineManagedTeachers:');
      expect(zhStaff).toContain("platformDirectProtected: '受保护'");
      expect(enStaff).toContain("platformDirectProtected: 'Protected'");
    });
  });

  describe('M1B-T4/T5 Monitor Filter Drawer & Email Lookup State', () => {
    const teacherViewSource = fs.readFileSync(
      path.resolve(__dirname, '../src/views/staff/TeacherDirectoryView.vue'),
      'utf8'
    );
    const teacherFormSource = fs.readFileSync(
      path.resolve(__dirname, '../src/views/staff/TeacherFormView.vue'),
      'utf8'
    );
    const i18nSource = fs.readFileSync(
      path.resolve(__dirname, '../src/i18n/index.ts'),
      'utf8'
    );
    const [zhPart, enPart] = i18nSource.split("  'en-US': {");
    const zhStaff = zhPart.slice(
      zhPart.indexOf('    staff: {'),
      zhPart.indexOf('\n    courseware: {')
    );
    const enStaff = enPart.slice(
      enPart.indexOf('    staff: {'),
      enPart.indexOf('\n    courseware: {')
    );

    it('keeps only base monitor filter pills and moves per-monitor selection into a searchable drawer pill in a wrapping row', () => {
      const baseSection = teacherViewSource.slice(
        teacherViewSource.indexOf('const monitorFilterOptions'),
        teacherViewSource.indexOf('const monitorFilterSelectOptions')
      );
      expect(baseSection).toContain("if (viewMode.value === 'admin' && ownMonitorProfileId.value) {");
      expect(baseSection).toContain("{ value: 'MINE', label: t('staff.mineManagedTeachers') }");
      expect(baseSection).toContain("{ value: 'ALL', label: t('staff.allTeachers') }");
      expect(baseSection).toContain("{ value: 'PLATFORM', label: t('staff.platformDirect') }");
      expect(baseSection).not.toContain('monitor.id');
      expect(baseSection).not.toContain('monitor.displayName');

      const pickerSection = teacherViewSource.slice(
        teacherViewSource.indexOf('const monitorFilterSelectOptions'),
        teacherViewSource.indexOf('const statusFilterOptions')
      );
      expect(pickerSection).toContain('.filter((monitor) => !monitor.isPlatformDirect)');
      expect(pickerSection).toContain('value: monitor.id');
      expect(pickerSection).toContain('label: monitor.displayName');
      expect(pickerSection).toContain(
        'monitorFilterSelectOptions.value.some((option) => option.value === current)'
      );
      expect(teacherViewSource).toContain('function handleMonitorFilterPick');
      expect(teacherViewSource).toContain("selectedMonitorFilter.value = value || 'ALL';");
      expect(teacherViewSource).toContain('const selectedMonitorPickerId');

      const staleMonitorWatch = teacherViewSource.slice(
        teacherViewSource.indexOf('watch(monitorFilterSelectOptions'),
        teacherViewSource.indexOf('() => [route.query.tab')
      );
      expect(staleMonitorWatch).toContain("selectedMonitorFilter.value = 'ALL';");

      const templateStart = teacherViewSource.indexOf('v-model="selectedMonitorFilter"');
      const filterBlock = teacherViewSource.slice(templateStart - 250, templateStart + 700);
      expect(filterBlock).toContain('flex flex-wrap items-center gap-1.5');
      expect(filterBlock).toContain('<DreamFilterPills');
      expect(filterBlock).toMatch(
        /<DreamFilterPills[\s\S]*?v-model="selectedMonitorFilter"[\s\S]*?wrap[\s\S]*?\/>/
      );
      expect(filterBlock).toContain('<DreamDrawerSelect');
      expect(filterBlock).toContain('variant="pill"');
      expect(filterBlock).toContain('searchable');
      expect(filterBlock).toContain('allow-reset');
      expect(filterBlock).toContain(':model-value="selectedMonitorPickerId"');
      expect(filterBlock).toContain(':options="monitorFilterSelectOptions"');
      expect(filterBlock).toContain(":placeholder=\"t('staff.monitorFilterPlaceholder')\"");

      const drawerSelectSource = fs.readFileSync(
        path.resolve(__dirname, '../src/components/ui/DreamDrawerSelect.vue'),
        'utf8'
      );
      expect(drawerSelectSource).toContain("'inline-block min-w-0 max-w-full'");
      expect(drawerSelectSource).toContain('min-w-0 max-w-full shrink-0');
      expect(drawerSelectSource).toContain('class="min-w-0 truncate"');

      expect(zhStaff).toContain("monitorFilterPlaceholder: '选择班长'");
      expect(enStaff).toContain("monitorFilterPlaceholder: 'Select monitor'");
    });

    it('clears stale lookup results before each request and surfaces lookup errors under the email input', () => {
      const teacherFormSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/staff/TeacherFormView.vue'),
        'utf8'
      );
      const lookupSection = teacherFormSource.slice(
        teacherFormSource.indexOf('async function handleLookupTeacherEmail'),
        teacherFormSource.indexOf('function isPrimaryGalleryPhoto')
      );
      const requestIdx = lookupSection.indexOf('await lookupTeacherAccountByEmail(email)');
      const clearResultIdx = lookupSection.indexOf('teacherLookupResult.value = null;');
      const clearVerifiedIdx = lookupSection.indexOf("teacherVerifiedEmail.value = '';");
      expect(requestIdx).toBeGreaterThan(-1);
      expect(clearResultIdx).toBeGreaterThan(-1);
      expect(clearVerifiedIdx).toBeGreaterThan(clearResultIdx);
      expect(clearVerifiedIdx).toBeLessThan(requestIdx);
      expect(lookupSection).toContain("teacherLookupError.value = '';");
      expect(lookupSection).toContain('teacherLookupError.value = message;');
      expect(lookupSection).toContain("rawSummary === 'Request failed'");
      expect(lookupSection).toContain("rawSummary.startsWith('Request failed with ')");
      expect(lookupSection).toContain("rawSummary === 'Failed to fetch'");
      expect(lookupSection).toContain("rawSummary === 'Load failed'");
      expect(lookupSection).toContain('isGenericSummary ? t(\'staff.lookupFailed\') : rawSummary');
      expect(lookupSection).not.toContain('formError.value = message');

      const initSection = teacherFormSource.slice(
        teacherFormSource.indexOf('async function initForm'),
        teacherFormSource.indexOf('async function handleLookupTeacherEmail')
      );
      expect(initSection).toContain("teacherLookupError.value = '';");

      const emailWatch = teacherFormSource.slice(
        teacherFormSource.indexOf('() => teacherForm.value.accountEmail'),
        teacherFormSource.indexOf('watch([editingTeacherId, viewMode]')
      );
      expect(emailWatch).toContain("teacherLookupError.value = '';");
      expect(emailWatch).toContain("formError.value = '';");
      expect(emailWatch).toContain('fieldErrors.value.accountEmail');
      expect(emailWatch).toContain('fieldErrors.value = rest;');

      const emailBlockStart = teacherFormSource.indexOf("t('staff.registeredEmailPlaceholder')");
      const emailBlock = teacherFormSource.slice(emailBlockStart, emailBlockStart + 2600);
      expect(emailBlock).toContain('v-if="teacherLookupError"');
      expect(emailBlock).toContain('text-rose-600');
      expect(emailBlock).toContain('{{ teacherLookupError }}');
      expect(emailBlock).toContain('isTeacherEmailStale');

      expect(zhStaff).toContain("lookupFailed: '查验失败，请稍后重试'");
      expect(enStaff).toContain("lookupFailed: 'Verification failed. Please try again.'");
    });
  });
});
