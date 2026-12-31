/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { ApiError, DatabaseService } from '@topeetop/shared-core';
import {
  AuditLogMapper,
  IdentityContextService,
  SystemConfigMapper,
  SystemConfigService,
  TRIAL_ORDER_MAX_LESSONS_KEY,
  type RoleResolutionSnapshot,
  type SystemConfigRecord,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import {
  resetIdentityContextService,
  setActiveAccountLookup,
  resetActiveAccountLookup,
} from '../src/middlewares/auth.middleware.js';

const masterAdminSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_mst_0001',
  primaryRole: 'admin',
  effectiveRoles: ['admin'],
  adminAccount: {
    id: 'adm_mst_0001',
    displayName: 'Master Admin',
    isPermanentPrimary: true,
  },
  monitorProfile: null,
  teacherProfile: null,
};

const regularAdminSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_adm_0001',
  primaryRole: 'admin',
  effectiveRoles: ['admin'],
  adminAccount: {
    id: 'adm_reg_0001',
    displayName: 'Regular Admin',
    isPermanentPrimary: false,
  },
  monitorProfile: null,
  teacherProfile: null,
};

const monitorSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_mon_0001',
  primaryRole: 'monitor',
  effectiveRoles: ['monitor'],
  adminAccount: null,
  monitorProfile: {
    id: 'mon_00000001',
    displayName: 'Monitor Alpha',
    status: 'ACTIVE',
  },
  teacherProfile: null,
};

const parentSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_par_0001',
  primaryRole: 'parent',
  effectiveRoles: ['parent'],
  adminAccount: null,
  monitorProfile: null,
  teacherProfile: null,
};

const teacherSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_tch_0001',
  primaryRole: 'teacher',
  effectiveRoles: ['teacher'],
  adminAccount: null,
  monitorProfile: null,
  teacherProfile: {
    id: 'tch_00000001',
    displayName: 'Teacher Alice',
    status: 'ACTIVE',
  },
};

const allSnapshots: Record<string, RoleResolutionSnapshot> = {
  [masterAdminSnapshot.accountId]: masterAdminSnapshot,
  [regularAdminSnapshot.accountId]: regularAdminSnapshot,
  [monitorSnapshot.accountId]: monitorSnapshot,
  [parentSnapshot.accountId]: parentSnapshot,
  [teacherSnapshot.accountId]: teacherSnapshot,
};

function createMockIdentityService(): IdentityContextService {
  const service = new IdentityContextService();
  jest.spyOn(service, 'resolveRolesFromCache').mockImplementation(async (accountId) => {
    const found = allSnapshots[accountId];
    if (!found) {
      throw new Error(`Unexpected accountId: ${accountId}`);
    }
    return found;
  });
  jest.spyOn(service, 'verifyPermanentMasterAdminFromDb').mockImplementation(async (accountId) => {
    if (accountId === masterAdminSnapshot.accountId) {
      return {
        id: 'adm_mst_0001',
        accountId: masterAdminSnapshot.accountId,
        displayName: 'Master Admin',
        status: 'ACTIVE',
        isPermanentPrimary: true,
      };
    }
    throw new ApiError(
      'Forbidden: Permanent primary master admin required',
      403,
      'PERMANENT_MASTER_ADMIN_REQUIRED'
    );
  });
  return service;
}

function createInMemorySystemConfigService(initialValue: number): SystemConfigService {
  let storedRecord: SystemConfigRecord = {
    id: 'cfg_trial_01',
    configKey: TRIAL_ORDER_MAX_LESSONS_KEY,
    valueJson: initialValue,
    isEditable: true,
    isLockedImmutable: false,
    description: 'Trial student per-order max lessons',
    updatedBy: masterAdminSnapshot.accountId,
    createdAt: new Date('2026-12-29T00:00:00.000Z'),
    updatedAt: new Date('2026-12-29T00:00:00.000Z'),
    deletedAt: null,
  };

  const mockClient = {} as PoolClient;
  const mockDb = {
    executeTx: jest.fn(async <T>(fn: (client: PoolClient) => Promise<T>) => fn(mockClient)),
  } as unknown as DatabaseService;

  const systemConfigMapper = new SystemConfigMapper(mockDb);
  jest.spyOn(systemConfigMapper, 'findAllActive').mockImplementation(async () => [{ ...storedRecord }]);
  jest.spyOn(systemConfigMapper, 'findByKey').mockImplementation(async (key) =>
    key === TRIAL_ORDER_MAX_LESSONS_KEY ? { ...storedRecord } : null
  );
  jest
    .spyOn(systemConfigMapper, 'updateMutableValue')
    .mockImplementation(async (key, valueJson, actorAccountId) => {
      if (key !== TRIAL_ORDER_MAX_LESSONS_KEY) {
        return null;
      }
      storedRecord = {
        ...storedRecord,
        valueJson,
        updatedBy: actorAccountId,
        updatedAt: new Date('2026-12-29T01:00:00.000Z'),
      };
      return { ...storedRecord };
    });

  const auditLogMapper = new AuditLogMapper(mockDb);
  jest.spyOn(auditLogMapper, 'append').mockResolvedValue({} as never);

  return new SystemConfigService({
    db: mockDb,
    systemConfigMapper,
    auditLogMapper,
    // Fixed clock within the same minute bucket to prove cache invalidation on PUT
    now: () => Date.UTC(2026, 11, 29, 3, 15, 0),
  });
}

describe('Trial order max lessons operational config routes', () => {
  let app: FastifyInstance | null = null;

  beforeEach(() => {
    resetConfigCache();
    resetIdentityContextService();
    setActiveAccountLookup(async (id) => ({
      id,
      email: `${id}@topee.top`,
      nickname: null,
      emailConfirmedAt: new Date('2026-01-01T00:00:00.000Z'),
      bannedUntil: null,
      lockedUntil: null,
      deletedAt: null,
      accountStatus: 'ACTIVE',
    }));
  });

  afterEach(async () => {
    resetActiveAccountLookup();
    if (app) {
      await app.close();
      app = null;
    }
    jest.restoreAllMocks();
  });

  describe('GET /api/dream/v1/orders/operational-limits', () => {
    it('allows admin and monitor to read configured trialOrderMaxLessons', async () => {
      const systemConfigService = createInMemorySystemConfigService(35);
      app = await buildApp({
        skipDbInit: true,
        enableCompression: false,
        identityService: createMockIdentityService(),
        systemConfigService,
      });

      const adminRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/orders/operational-limits',
        headers: {
          authorization: 'Bearer mock-admin-token',
          'x-account-id': regularAdminSnapshot.accountId,
        },
      });
      expect(adminRes.statusCode).toBe(200);
      expect(adminRes.json()).toEqual({
        data: { trialOrderMaxLessons: 35 },
      });

      const monitorRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/orders/operational-limits',
        headers: {
          authorization: 'Bearer mock-monitor-token',
          'x-account-id': monitorSnapshot.accountId,
        },
      });
      expect(monitorRes.statusCode).toBe(200);
      expect(monitorRes.json()).toEqual({
        data: { trialOrderMaxLessons: 35 },
      });
    });

    it('rejects parent and teacher with 403 FORBIDDEN', async () => {
      const systemConfigService = createInMemorySystemConfigService(50);
      app = await buildApp({
        skipDbInit: true,
        enableCompression: false,
        identityService: createMockIdentityService(),
        systemConfigService,
      });

      const parentRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/orders/operational-limits',
        headers: {
          authorization: 'Bearer mock-parent-token',
          'x-account-id': parentSnapshot.accountId,
        },
      });
      expect(parentRes.statusCode).toBe(403);

      const teacherRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/orders/operational-limits',
        headers: {
          authorization: 'Bearer mock-access-token',
          'x-account-id': teacherSnapshot.accountId,
        },
      });
      expect(teacherRes.statusCode).toBe(403);
    });
  });

  describe('PUT /api/dream/v1/admin/configs/trial_order_max_lessons', () => {
    it('allows permanent master admin to update and immediately refreshes GET /orders/operational-limits', async () => {
      const systemConfigService = createInMemorySystemConfigService(50);
      app = await buildApp({
        skipDbInit: true,
        enableCompression: false,
        identityService: createMockIdentityService(),
        systemConfigService,
      });

      // Warm cache first in the same minute bucket
      const beforeRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/orders/operational-limits',
        headers: {
          authorization: 'Bearer mock-monitor-token',
          'x-account-id': monitorSnapshot.accountId,
        },
      });
      expect(beforeRes.statusCode).toBe(200);
      expect(beforeRes.json()).toEqual({ data: { trialOrderMaxLessons: 50 } });

      const putRes = await app.inject({
        method: 'PUT',
        url: '/api/dream/v1/admin/configs/trial_order_max_lessons',
        headers: {
          authorization: 'Bearer mock-admin-token',
          'x-account-id': masterAdminSnapshot.accountId,
        },
        payload: {
          valueJson: 20,
          reason: 'Campaign ended',
        },
      });
      expect(putRes.statusCode).toBe(200);
      expect(putRes.json().data.valueJson).toBe(20);

      // Immediately visible on same app instance without waiting for minute boundary
      const afterRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/orders/operational-limits',
        headers: {
          authorization: 'Bearer mock-monitor-token',
          'x-account-id': monitorSnapshot.accountId,
        },
      });
      expect(afterRes.statusCode).toBe(200);
      expect(afterRes.json()).toEqual({ data: { trialOrderMaxLessons: 20 } });
    });

    it('rejects regular admin with 403', async () => {
      const systemConfigService = createInMemorySystemConfigService(50);
      app = await buildApp({
        skipDbInit: true,
        enableCompression: false,
        identityService: createMockIdentityService(),
        systemConfigService,
      });

      const res = await app.inject({
        method: 'PUT',
        url: '/api/dream/v1/admin/configs/trial_order_max_lessons',
        headers: {
          authorization: 'Bearer mock-admin-token',
          'x-account-id': regularAdminSnapshot.accountId,
        },
        payload: {
          valueJson: 20,
          reason: 'Unauthorized change',
        },
      });

      expect(res.statusCode).toBe(403);
    });

    it.each([0, 101])('rejects out-of-range value %i with 400', async (invalidValue) => {
      const systemConfigService = createInMemorySystemConfigService(50);
      app = await buildApp({
        skipDbInit: true,
        enableCompression: false,
        identityService: createMockIdentityService(),
        systemConfigService,
      });

      const res = await app.inject({
        method: 'PUT',
        url: '/api/dream/v1/admin/configs/trial_order_max_lessons',
        headers: {
          authorization: 'Bearer mock-admin-token',
          'x-account-id': masterAdminSnapshot.accountId,
        },
        payload: {
          valueJson: invalidValue,
          reason: 'Invalid range test',
        },
      });

      expect(res.statusCode).toBe(400);
    });
  });
});
