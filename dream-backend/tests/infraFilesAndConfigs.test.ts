/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';
process.env.DB_URL = process.env.DB_URL || 'postgresql://localhost:5432/dream_test';

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  FileAccessGuardPort,
  FileStorageService,
  IdentityContextService,
  MonitorProfileMapper,
  RoleResolutionSnapshot,
  StudentProfileMapper,
  StudentProfileRecord,
  SystemConfigService,
} from '@topeetop/dream-core';
import {
  authenticatedUserFileGuard,
  buildApp,
  createDreamFileAccessGuard,
} from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import { resetIdentityContextService } from '../src/middlewares/auth.middleware.js';

describe('Infra Files & System Configs Routes Tests', () => {
  let app: FastifyInstance;
  let mockIdentityService: jest.Mocked<IdentityContextService>;
  let mockFileStorageService: jest.Mocked<FileStorageService>;
  let mockSystemConfigService: jest.Mocked<SystemConfigService>;

  const originalFetch = global.fetch;

  const masterSnapshot: RoleResolutionSnapshot = {
    accountId: 'accMaster001',
    primaryRole: 'admin',
    effectiveRoles: ['admin', 'parent'],
    adminAccount: { id: 'admMaster001', displayName: 'Master', isPermanentPrimary: true },
    monitorProfile: null,
    teacherProfile: null,
  };

  const ordinaryAdminSnapshot: RoleResolutionSnapshot = {
    accountId: 'accOrdinary1',
    primaryRole: 'admin',
    effectiveRoles: ['admin', 'parent'],
    adminAccount: { id: 'admOrdinary1', displayName: 'Ops', isPermanentPrimary: false },
    monitorProfile: null,
    teacherProfile: null,
  };

  const parentSnapshot: RoleResolutionSnapshot = {
    accountId: 'accParent001',
    primaryRole: 'parent',
    effectiveRoles: ['parent'],
    adminAccount: null,
    monitorProfile: null,
    teacherProfile: null,
  };

  beforeAll(async () => {
    resetConfigCache();
    resetIdentityContextService();

    mockIdentityService = {
      resolveRolesFromCache: jest.fn(),
      resolveContext: jest.fn(),
      updatePreferences: jest.fn(),
      invalidateRoleDirectoryCache: jest.fn(),
      verifyPermanentMasterAdminFromDb: jest.fn(),
    } as unknown as jest.Mocked<IdentityContextService>;

    mockFileStorageService = {
      createUploadUrl: jest.fn(),
      createPrivateReadUrl: jest.fn(),
    } as unknown as jest.Mocked<FileStorageService>;

    mockSystemConfigService = {
      listConfigs: jest.fn(),
      getConfigValue: jest.fn(),
      updateMutableConfig: jest.fn(),
      invalidateCache: jest.fn(),
    } as unknown as jest.Mocked<SystemConfigService>;

    app = await buildApp({
      skipDbInit: true,
      identityService: mockIdentityService,
      fileStorageService: mockFileStorageService,
      systemConfigService: mockSystemConfigService,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
    });
    await app.ready();
  });

  afterAll(async () => {
    global.fetch = originalFetch;
    await app.close();
    resetIdentityContextService();
    resetConfigCache();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = originalFetch;
  });

  describe('1. /api/dream/v1/files/upload-url', () => {
    it('rejects invalid body with 400 VALIDATION_ERROR', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/files/upload-url',
        headers: {
          authorization: 'Bearer mock-access-token',
          'x-account-id': 'accParent001',
        },
        payload: {
          bizType: 'invalid_biz_type',
          contentType: 'image/webp',
          fileSizeBytes: -10,
        },
      });

      expect(res.statusCode).toBe(400);
      const body = res.json();
      expect(body.code).toBe('VALIDATION_ERROR');
      expect(mockFileStorageService.createUploadUrl).not.toHaveBeenCalled();
    });

    it('returns presigned upload url for valid request', async () => {
      mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(parentSnapshot);
      mockFileStorageService.createUploadUrl.mockResolvedValueOnce({
        uploadUrl: 'https://s3.example.com/upload-put',
        key: 'dream/students/avatars/2026/12/01/abc123def456.webp',
        isPrivate: false,
        publicUrl: 'https://st.topee.top/dream/students/avatars/2026/12/01/abc123def456.webp',
        expiresInSeconds: 300,
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/files/upload-url',
        headers: {
          authorization: 'Bearer mock-access-token',
          'x-account-id': 'accParent001',
        },
        payload: {
          bizType: 'student_avatar',
          contentType: 'image/webp',
          fileSizeBytes: 102400,
        },
      });

      expect(res.statusCode).toBe(200);
      expect(mockFileStorageService.createUploadUrl).toHaveBeenCalledWith('accParent001', {
        bizType: 'student_avatar',
        contentType: 'image/webp',
        fileSizeBytes: 102400,
      });
      const body = res.json();
      expect(body.data.key).toBe('dream/students/avatars/2026/12/01/abc123def456.webp');
      expect(body.data.isPrivate).toBe(false);
    });

    it('accepts teacher_classin_qr with image/webp contentType', async () => {
      mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(ordinaryAdminSnapshot);
      mockFileStorageService.createUploadUrl.mockResolvedValueOnce({
        uploadUrl: 'https://s3.example.com/upload-qr',
        key: 'private/dream/teachers/qr/202612/06/qr1234567890.webp',
        isPrivate: true,
        publicUrl: null,
        expiresInSeconds: 300,
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/files/upload-url',
        headers: {
          authorization: 'Bearer mock-access-token',
          'x-account-id': 'accOrdinary1',
        },
        payload: {
          bizType: 'teacher_classin_qr',
          contentType: 'image/webp',
          fileSizeBytes: 51200,
        },
      });

      expect(res.statusCode).toBe(200);
      expect(mockFileStorageService.createUploadUrl).toHaveBeenCalledWith('accOrdinary1', {
        bizType: 'teacher_classin_qr',
        contentType: 'image/webp',
        fileSizeBytes: 51200,
      });
      const body = res.json();
      expect(body.data.isPrivate).toBe(true);
      expect(body.data.publicUrl).toBeNull();
    });
  });

  describe('2. /api/dream/v1/files/read-url', () => {
    it('fails closed with 403 FORBIDDEN when no module guard is registered', async () => {
      mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(parentSnapshot);

      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/files/read-url',
        headers: {
          authorization: 'Bearer mock-access-token',
          'x-account-id': 'accParent001',
        },
        payload: {
          key: 'private/dream/orders/proofs/2026/12/01/proof001.webp',
          resourceType: 'course_order',
          resourceId: 'ord123456789',
        },
      });

      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe('FORBIDDEN');
      expect(mockFileStorageService.createPrivateReadUrl).not.toHaveBeenCalled();
    });

    it('returns 200 with presigned readUrl when injected FileAccessGuardPort allows access', async () => {
      const allowGuard: FileAccessGuardPort = {
        assertCanRead: jest.fn().mockResolvedValue(undefined),
      };
      const guardedApp = await buildApp({
        skipDbInit: true,
        identityService: mockIdentityService,
        fileStorageService: mockFileStorageService,
        fileAccessGuard: allowGuard,
        mountAuthPlugin: false,
        mountNotificationPlugin: false,
      });
      await guardedApp.ready();

      try {
        mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(parentSnapshot);
        mockFileStorageService.createPrivateReadUrl.mockResolvedValueOnce({
          readUrl: 'https://s3-private.example.com/signed-get',
          key: 'private/dream/orders/proofs/2026/12/01/proof001.webp',
          expiresInSeconds: 180,
        });

        const res = await guardedApp.inject({
          method: 'POST',
          url: '/api/dream/v1/files/read-url',
          headers: {
            authorization: 'Bearer mock-access-token',
            'x-account-id': 'accParent001',
          },
          payload: {
            key: 'private/dream/orders/proofs/2026/12/01/proof001.webp',
            resourceType: 'course_order',
            resourceId: 'ord123456789',
          },
        });

        expect(res.statusCode).toBe(200);
        expect(allowGuard.assertCanRead).toHaveBeenCalledWith({
          actorAccountId: 'accParent001',
          resourceType: 'course_order',
          resourceId: 'ord123456789',
          key: 'private/dream/orders/proofs/2026/12/01/proof001.webp',
        });
        expect(mockFileStorageService.createPrivateReadUrl).toHaveBeenCalledWith(
          'private/dream/orders/proofs/2026/12/01/proof001.webp',
          {
            actorAccountId: 'accParent001',
            resourceType: 'course_order',
            resourceId: 'ord123456789',
          }
        );
        expect(res.json().data.readUrl).toBe('https://s3-private.example.com/signed-get');
      } finally {
        await guardedApp.close();
      }
    });

    it('allows authenticated accounts via temporary production guard', async () => {
      const productionLikeApp = await buildApp({
        skipDbInit: true,
        identityService: mockIdentityService,
        fileStorageService: mockFileStorageService,
        fileAccessGuard: authenticatedUserFileGuard,
        mountAuthPlugin: false,
        mountNotificationPlugin: false,
      });
      await productionLikeApp.ready();

      try {
        mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(parentSnapshot);
        mockFileStorageService.createPrivateReadUrl.mockResolvedValueOnce({
          readUrl: 'https://s3-private.example.com/signed-get',
          key: 'private/dream/orders/proofs/2026/12/01/proof001.webp',
          expiresInSeconds: 180,
        });

        const res = await productionLikeApp.inject({
          method: 'POST',
          url: '/api/dream/v1/files/read-url',
          headers: {
            authorization: 'Bearer mock-access-token',
            'x-account-id': 'accParent001',
          },
          payload: {
            key: 'private/dream/orders/proofs/2026/12/01/proof001.webp',
            resourceType: 'course_order',
            resourceId: 'ord123456789',
          },
        });

        expect(res.statusCode).toBe(200);
        expect(mockFileStorageService.createPrivateReadUrl).toHaveBeenCalledTimes(1);
      } finally {
        await productionLikeApp.close();
      }
    });

    it('enforces student_classin_qr ownership and role checks via createDreamFileAccessGuard', async () => {
      const mockStudentMapper = {
        findById: jest.fn(),
        hasMonitorDynamicAccess: jest.fn(),
      } as unknown as jest.Mocked<StudentProfileMapper>;
      const mockMonitorMapper = {
        findById: jest.fn(),
      } as unknown as jest.Mocked<MonitorProfileMapper>;

      const dreamGuard = createDreamFileAccessGuard({
        identityService: mockIdentityService,
        studentProfileMapper: mockStudentMapper,
        monitorProfileMapper: mockMonitorMapper,
      });

      const guardedApp = await buildApp({
        skipDbInit: true,
        identityService: mockIdentityService,
        fileStorageService: mockFileStorageService,
        fileAccessGuard: dreamGuard,
        mountAuthPlugin: false,
        mountNotificationPlugin: false,
      });
      await guardedApp.ready();

      const monitorSnapshot: RoleResolutionSnapshot = {
        accountId: 'accMonitor01',
        primaryRole: 'monitor',
        effectiveRoles: ['monitor', 'parent'],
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

      const qrKey = 'private/dream/students/qr/202612/06/qr001.webp';

      const activeStudent = {
        id: 'stuProf00001',
        accountId: 'accParent001',
        status: 'ACTIVE',
        trialOwnerMonitorId: null,
        classinQrKey: qrKey,
      } as unknown as StudentProfileRecord;

      const unboundTrialStudent = {
        id: 'stuTrial0001',
        accountId: null,
        status: 'UNBOUND',
        trialOwnerMonitorId: 'monProf00001',
        classinQrKey: qrKey,
      } as unknown as StudentProfileRecord;

      try {
        // 1. Owning parent allowed
        mockIdentityService.resolveRolesFromCache.mockResolvedValue(parentSnapshot);
        mockStudentMapper.findById.mockResolvedValueOnce(activeStudent);
        mockFileStorageService.createPrivateReadUrl.mockResolvedValueOnce({
          readUrl: 'https://s3-private.example.com/qr-parent',
          key: qrKey,
          expiresInSeconds: 180,
        });
        const parentRes = await guardedApp.inject({
          method: 'POST',
          url: '/api/dream/v1/files/read-url',
          headers: { authorization: 'Bearer mock-access-token', 'x-account-id': 'accParent001' },
          payload: { key: qrKey, resourceType: 'student_classin_qr', resourceId: 'stuProf00001' },
        });
        expect(parentRes.statusCode).toBe(200);

        // 2. Non-owning parent forbidden
        mockIdentityService.resolveRolesFromCache.mockResolvedValue({
          ...parentSnapshot,
          accountId: 'accOtherParent',
        });
        mockStudentMapper.findById.mockResolvedValueOnce(activeStudent);
        const otherParentRes = await guardedApp.inject({
          method: 'POST',
          url: '/api/dream/v1/files/read-url',
          headers: { authorization: 'Bearer mock-access-token', 'x-account-id': 'accOtherParent' },
          payload: { key: qrKey, resourceType: 'student_classin_qr', resourceId: 'stuProf00001' },
        });
        expect(otherParentRes.statusCode).toBe(403);
        expect(otherParentRes.json().code).toBe('FORBIDDEN');

        // 3. Associated monitor (UNBOUND trial owner) allowed
        mockIdentityService.resolveRolesFromCache.mockResolvedValue(monitorSnapshot);
        mockStudentMapper.findById.mockResolvedValueOnce(unboundTrialStudent);
        mockFileStorageService.createPrivateReadUrl.mockResolvedValueOnce({
          readUrl: 'https://s3-private.example.com/qr-trial-mon',
          key: qrKey,
          expiresInSeconds: 180,
        });
        const trialMonRes = await guardedApp.inject({
          method: 'POST',
          url: '/api/dream/v1/files/read-url',
          headers: { authorization: 'Bearer mock-access-token', 'x-account-id': 'accMonitor01' },
          payload: { key: qrKey, resourceType: 'student_classin_qr', resourceId: 'stuTrial0001' },
        });
        expect(trialMonRes.statusCode).toBe(200);

        // 4. Associated monitor (ACTIVE dynamic access) allowed
        mockStudentMapper.findById.mockResolvedValueOnce(activeStudent);
        mockMonitorMapper.findById.mockResolvedValueOnce({
          id: 'monProf00001',
          accountId: 'accMonitor01',
          status: 'ACTIVE',
          displayName: 'Monitor A',
        } as NonNullable<Awaited<ReturnType<MonitorProfileMapper['findById']>>>);
        mockStudentMapper.hasMonitorDynamicAccess.mockResolvedValueOnce(true);
        mockFileStorageService.createPrivateReadUrl.mockResolvedValueOnce({
          readUrl: 'https://s3-private.example.com/qr-active-mon',
          key: qrKey,
          expiresInSeconds: 180,
        });
        const activeMonRes = await guardedApp.inject({
          method: 'POST',
          url: '/api/dream/v1/files/read-url',
          headers: { authorization: 'Bearer mock-access-token', 'x-account-id': 'accMonitor01' },
          payload: { key: qrKey, resourceType: 'student_classin_qr', resourceId: 'stuProf00001' },
        });
        expect(activeMonRes.statusCode).toBe(200);
        expect(mockMonitorMapper.findById).toHaveBeenCalledWith('monProf00001');
        expect(mockStudentMapper.hasMonitorDynamicAccess).toHaveBeenCalledWith(
          'monProf00001',
          'accMonitor01',
          'stuProf00001'
        );

        // 5. Unassociated monitor forbidden (hasMonitorDynamicAccess -> false)
        mockStudentMapper.findById.mockResolvedValueOnce(activeStudent);
        mockMonitorMapper.findById.mockResolvedValueOnce({
          id: 'monProf00001',
          accountId: 'accMonitor01',
          status: 'ACTIVE',
          displayName: 'Monitor A',
        } as NonNullable<Awaited<ReturnType<MonitorProfileMapper['findById']>>>);
        mockStudentMapper.hasMonitorDynamicAccess.mockResolvedValueOnce(false);
        const unassocMonRes = await guardedApp.inject({
          method: 'POST',
          url: '/api/dream/v1/files/read-url',
          headers: { authorization: 'Bearer mock-access-token', 'x-account-id': 'accMonitor01' },
          payload: { key: qrKey, resourceType: 'student_classin_qr', resourceId: 'stuProf00001' },
        });
        expect(unassocMonRes.statusCode).toBe(403);
        expect(unassocMonRes.json().code).toBe('FORBIDDEN');

        // 5b. Missing monitor profile forbidden
        mockStudentMapper.hasMonitorDynamicAccess.mockClear();
        mockStudentMapper.findById.mockResolvedValueOnce(activeStudent);
        mockMonitorMapper.findById.mockResolvedValueOnce(null);
        const missingMonRes = await guardedApp.inject({
          method: 'POST',
          url: '/api/dream/v1/files/read-url',
          headers: { authorization: 'Bearer mock-access-token', 'x-account-id': 'accMonitor01' },
          payload: { key: qrKey, resourceType: 'student_classin_qr', resourceId: 'stuProf00001' },
        });
        expect(missingMonRes.statusCode).toBe(403);
        expect(missingMonRes.json().code).toBe('FORBIDDEN');
        expect(mockStudentMapper.hasMonitorDynamicAccess).not.toHaveBeenCalled();

        // 5c. RESIGNED monitor forbidden
        mockStudentMapper.findById.mockResolvedValueOnce(activeStudent);
        mockMonitorMapper.findById.mockResolvedValueOnce({
          id: 'monProf00001',
          accountId: 'accMonitor01',
          status: 'RESIGNED',
          displayName: 'Monitor A',
        } as NonNullable<Awaited<ReturnType<MonitorProfileMapper['findById']>>>);
        const resignedMonRes = await guardedApp.inject({
          method: 'POST',
          url: '/api/dream/v1/files/read-url',
          headers: { authorization: 'Bearer mock-access-token', 'x-account-id': 'accMonitor01' },
          payload: { key: qrKey, resourceType: 'student_classin_qr', resourceId: 'stuProf00001' },
        });
        expect(resignedMonRes.statusCode).toBe(403);
        expect(resignedMonRes.json().code).toBe('FORBIDDEN');
        expect(mockStudentMapper.hasMonitorDynamicAccess).not.toHaveBeenCalled();

        // 6. Teacher-only forbidden
        mockIdentityService.resolveRolesFromCache.mockResolvedValue(teacherSnapshot);
        mockStudentMapper.findById.mockResolvedValueOnce(activeStudent);
        const teacherRes = await guardedApp.inject({
          method: 'POST',
          url: '/api/dream/v1/files/read-url',
          headers: { authorization: 'Bearer mock-access-token', 'x-account-id': 'accTeacher01' },
          payload: { key: qrKey, resourceType: 'student_classin_qr', resourceId: 'stuProf00001' },
        });
        expect(teacherRes.statusCode).toBe(403);
        expect(teacherRes.json().code).toBe('FORBIDDEN');

        // 7. Admin allowed
        mockIdentityService.resolveRolesFromCache.mockResolvedValue(ordinaryAdminSnapshot);
        mockStudentMapper.findById.mockResolvedValueOnce(activeStudent);
        mockFileStorageService.createPrivateReadUrl.mockResolvedValueOnce({
          readUrl: 'https://s3-private.example.com/qr-admin',
          key: qrKey,
          expiresInSeconds: 180,
        });
        const adminRes = await guardedApp.inject({
          method: 'POST',
          url: '/api/dream/v1/files/read-url',
          headers: { authorization: 'Bearer mock-access-token', 'x-account-id': 'accOrdinary1' },
          payload: { key: qrKey, resourceType: 'student_classin_qr', resourceId: 'stuProf00001' },
        });
        expect(adminRes.statusCode).toBe(200);

        // 8. Owning parent forbidden when key does not match student's classinQrKey
        mockIdentityService.resolveRolesFromCache.mockResolvedValue(parentSnapshot);
        mockStudentMapper.findById.mockResolvedValueOnce(activeStudent);
        const mismatchedKeyRes = await guardedApp.inject({
          method: 'POST',
          url: '/api/dream/v1/files/read-url',
          headers: { authorization: 'Bearer mock-access-token', 'x-account-id': 'accParent001' },
          payload: {
            key: 'private/dream/students/qr/202612/06/other-qr.webp',
            resourceType: 'student_classin_qr',
            resourceId: 'stuProf00001',
          },
        });
        expect(mismatchedKeyRes.statusCode).toBe(403);
        expect(mismatchedKeyRes.json().code).toBe('FORBIDDEN');
      } finally {
        await guardedApp.close();
      }
    });
  });

  describe('3. /api/dream/v1/admin/configs', () => {
    it('GET /admin/configs rejects non-admin callers with 403 FORBIDDEN', async () => {
      mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(parentSnapshot);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/configs',
        headers: {
          authorization: 'Bearer mock-access-token',
          'x-account-id': 'accParent001',
        },
      });

      expect(res.statusCode).toBe(403);
      expect(mockSystemConfigService.listConfigs).not.toHaveBeenCalled();
    });

    it('GET /admin/configs returns config list for admin callers', async () => {
      mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(ordinaryAdminSnapshot);
      mockSystemConfigService.listConfigs.mockResolvedValueOnce([
        {
          id: 'cfg000000001',
          configKey: 'parent_leave_cutoff_hours',
          valueJson: 24,
          isEditable: true,
          isLockedImmutable: false,
          description: 'Leave cutoff hours',
          updatedByAccountId: 'accMaster001',
          updatedAt: new Date().toISOString(),
        } as any,
      ]);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/configs',
        headers: {
          authorization: 'Bearer mock-admin-token',
          'x-account-id': 'accOrdinary1',
        },
      });

      expect(res.statusCode).toBe(200);
      expect(mockSystemConfigService.listConfigs).toHaveBeenCalledTimes(1);
      expect(res.json().data).toHaveLength(1);
      expect(res.json().data[0].configKey).toBe('parent_leave_cutoff_hours');
    });

    it('PUT /admin/configs/:key rejects non-permanent-master admin with 403 FORBIDDEN', async () => {
      mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(ordinaryAdminSnapshot);
      mockIdentityService.verifyPermanentMasterAdminFromDb.mockRejectedValueOnce(
        new ApiError(
          'Forbidden: Permanent primary master admin required',
          403,
          'PERMANENT_MASTER_ADMIN_REQUIRED'
        )
      );

      const res = await app.inject({
        method: 'PUT',
        url: '/api/dream/v1/admin/configs/parent_leave_cutoff_hours',
        headers: {
          authorization: 'Bearer mock-admin-token',
          'x-account-id': 'accOrdinary1',
        },
        payload: {
          valueJson: 48,
          reason: 'Adjust cutoff',
        },
      });

      expect(res.statusCode).toBe(403);
      expect(mockSystemConfigService.updateMutableConfig).not.toHaveBeenCalled();
    });

    it('PUT /admin/configs/:key allows permanent master admin and rejects immutable configs', async () => {
      const masterAdminMinimal = {
        id: 'admMaster001',
        accountId: 'accMaster001',
        displayName: 'Master',
        status: 'ACTIVE' as const,
        isPermanentPrimary: true,
      };
      mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(masterSnapshot);
      mockIdentityService.verifyPermanentMasterAdminFromDb.mockResolvedValueOnce(masterAdminMinimal);
      global.fetch = jest.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ user: { id: 'accMaster001', banned_until: null } }),
      }) as unknown as typeof fetch;
      mockSystemConfigService.updateMutableConfig.mockRejectedValueOnce(
        new ApiError("System config 'leave_quota_ratio' is immutable", 403, 'CONFIG_IMMUTABLE')
      );

      const immutableRes = await app.inject({
        method: 'PUT',
        url: '/api/dream/v1/admin/configs/leave_quota_ratio',
        headers: {
          authorization: 'Bearer mock-admin-token',
          'x-account-id': 'accMaster001',
        },
        payload: {
          valueJson: 0.2,
        },
      });

      expect(immutableRes.statusCode).toBe(403);
      expect(immutableRes.json().code).toBe('CONFIG_IMMUTABLE');

      mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(masterSnapshot);
      mockIdentityService.verifyPermanentMasterAdminFromDb.mockResolvedValueOnce(masterAdminMinimal);
      global.fetch = jest.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ user: { id: 'accMaster001', banned_until: null } }),
      }) as unknown as typeof fetch;
      mockSystemConfigService.updateMutableConfig.mockResolvedValueOnce({
        id: 'cfg000000001',
        configKey: 'parent_leave_cutoff_hours',
        valueJson: 48,
        isEditable: true,
        isLockedImmutable: false,
        description: 'Leave cutoff hours',
        updatedByAccountId: 'accMaster001',
        updatedAt: new Date().toISOString(),
      } as any);

      const okRes = await app.inject({
        method: 'PUT',
        url: '/api/dream/v1/admin/configs/parent_leave_cutoff_hours',
        headers: {
          authorization: 'Bearer mock-admin-token',
          'x-account-id': 'accMaster001',
        },
        payload: {
          valueJson: 48,
          reason: 'Holiday adjustment',
        },
      });

      expect(okRes.statusCode).toBe(200);
      expect(mockSystemConfigService.updateMutableConfig).toHaveBeenCalledWith(
        'parent_leave_cutoff_hours',
        48,
        'Holiday adjustment',
        'accMaster001',
        expect.any(String)
      );
      expect(okRes.json().data.valueJson).toBe(48);
    });
  });
});
