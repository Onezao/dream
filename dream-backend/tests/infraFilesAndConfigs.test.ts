/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';
process.env.DB_URL = process.env.DB_URL || 'postgresql://localhost:5432/dream_test';

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  FileAccessGuardPort,
  FileStorageService,
  IdentityContextService,
  RoleResolutionSnapshot,
  SystemConfigService,
} from '@topeetop/dream-core';
import { authenticatedUserFileGuard, buildApp } from '../src/app.js';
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
