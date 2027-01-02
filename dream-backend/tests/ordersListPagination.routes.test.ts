/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { FastifyInstance } from 'fastify';
import {
  CourseOrderQueryService,
  IdentityContextService,
  type CourseOrderRecord,
  type RoleResolutionSnapshot,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import {
  resetActiveAccountLookup,
  resetIdentityContextService,
  setActiveAccountLookup,
} from '../src/middlewares/auth.middleware.js';

function createSampleOrder(overrides: Partial<CourseOrderRecord> = {}): CourseOrderRecord {
  const now = new Date('2027-01-10T02:00:00.000Z');
  return {
    id: 'ord_00000001',
    orderKind: 'ONE_ON_ONE',
    source: 'MANUAL',
    preScheduleKind: null,
    status: 'PENDING_CONFIRM',
    studentProfileId: 'stu_00000001',
    parentAccountId: 'acc_parent_1',
    classId: null,
    holderAccountId: 'acc_mon_1',
    intendedTeacherProfileId: 'tch_00000001',
    hasExtraPrepFee: false,
    totalLessons: 8,
    expectedPoints: 144,
    receivedPoints: 144,
    forceSubmitReason: 'Internal promo note',
    cancelReason: null,
    negotiationStatus: null,
    negotiationTags: null,
    negotiationNote: null,
    hasProof: false,
    renewalCycleStart: null,
    renewalTargetKey: null,
    overdueCancelAt: null,
    holdSkipReason: null,
    holdSkippedWeeks: null,
    linkedDissolvedClassId: null,
    businessRemark: null,
    idempotencyKey: null,
    editVersion: 0,
    createdBy: 'acc_mon_1',
    createdAt: now,
    updatedAt: now,
    hasDeduction: false,
    refundableUnscheduledCount: 2,
    ...overrides,
  };
}

function createIdentityService(): IdentityContextService {
  const service = new IdentityContextService();
  jest
    .spyOn(service, 'resolveRolesFromCache')
    .mockImplementation(async (accountId: string): Promise<RoleResolutionSnapshot> => {
      if (accountId === 'acc_admin_1') {
        return {
          accountId,
          primaryRole: 'admin',
          effectiveRoles: ['admin'],
          adminAccount: { id: 'adm_00000001', displayName: 'Admin', isPermanentPrimary: true },
          monitorProfile: null,
          teacherProfile: null,
        };
      }
      if (accountId === 'acc_mon_1') {
        return {
          accountId,
          primaryRole: 'monitor',
          effectiveRoles: ['monitor'],
          adminAccount: null,
          monitorProfile: { id: 'mon_00000001', displayName: 'Monitor', status: 'ACTIVE' },
          teacherProfile: null,
        };
      }
      return {
        accountId,
        primaryRole: 'parent',
        effectiveRoles: ['parent'],
        adminAccount: null,
        monitorProfile: null,
        teacherProfile: null,
      };
    });
  return service;
}

describe('GET /api/dream/v1/orders month filter & pagination routes (M2A-T2)', () => {
  let app: FastifyInstance | null = null;
  let queryService: CourseOrderQueryService;

  beforeEach(async () => {
    process.env.CONFIG_PATH = '/dev/null';
    process.env.DB_URL = 'postgresql://user:pass@localhost:5432/dream_test';
    process.env.SECRET_MASTER_KEY = 'unit-test-master-key-32-chars!!';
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

    queryService = new CourseOrderQueryService();
    app = await buildApp({
      skipDbInit: true,
      enableCompression: false,
      identityService: createIdentityService(),
      courseOrderQueryService: queryService,
    });
  });

  afterEach(async () => {
    resetActiveAccountLookup();
    if (app) {
      await app.close();
      app = null;
    }
    jest.restoreAllMocks();
  });

  it('forwards month, source, keyword, includePendingCount, limit, offset and returns pagination metadata', async () => {
    const order = createSampleOrder({
      id: 'ord_page_001',
      hasDeduction: true,
      refundableUnscheduledCount: 4,
    });
    const listSpy = jest.spyOn(queryService, 'listOrders').mockResolvedValue({
      items: [order],
      limit: 20,
      offset: 0,
      total: 48,
      hasMore: true,
      pendingCount: 5,
    });

    const response = await app!.inject({
      method: 'GET',
      url: '/api/dream/v1/orders?month=2027-01&source=PRE_SCHEDULED&keyword=Alice&includePendingCount=true&limit=20&offset=0',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_admin_1',
        'x-roles': 'admin',
      },
    });

    expect(response.statusCode).toBe(200);
    expect(listSpy).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'acc_admin_1', role: 'ADMIN' }),
      {
        month: '2027-01',
        source: 'PRE_SCHEDULED',
        keyword: 'Alice',
        includePendingCount: true,
        limit: 20,
        offset: 0,
      }
    );

    const body = response.json();
    expect(body.data).toMatchObject({
      limit: 20,
      offset: 0,
      total: 48,
      hasMore: true,
      pendingCount: 5,
    });
    expect(body.data.items).toHaveLength(1);
    expect(body.data.items[0]).toMatchObject({
      id: 'ord_page_001',
      hasDeduction: true,
      refundableUnscheduledCount: 4,
    });
  });

  it('rejects invalid month format with 400', async () => {
    const listSpy = jest.spyOn(queryService, 'listOrders');

    const badMonthRes = await app!.inject({
      method: 'GET',
      url: '/api/dream/v1/orders?month=2027-13',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_admin_1',
        'x-roles': 'admin',
      },
    });
    expect(badMonthRes.statusCode).toBe(400);

    const singleDigitMonthRes = await app!.inject({
      method: 'GET',
      url: '/api/dream/v1/orders?month=2027-1',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_admin_1',
        'x-roles': 'admin',
      },
    });
    expect(singleDigitMonthRes.statusCode).toBe(400);
    expect(listSpy).not.toHaveBeenCalled();
  });

  it('sanitizes orders for PARENT and omits pendingCount', async () => {
    jest.spyOn(queryService, 'listOrders').mockResolvedValue({
      items: [createSampleOrder({ forceSubmitReason: 'Hidden internal note' })],
      limit: 20,
      offset: 0,
      total: 1,
      hasMore: false,
      pendingCount: 99,
    });

    const response = await app!.inject({
      method: 'GET',
      url: '/api/dream/v1/orders?limit=20&offset=0&includePendingCount=true',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
        'x-roles': 'parent',
      },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.data.items[0].forceSubmitReason).toBeNull();
    expect(body.data.limit).toBe(20);
    expect(body.data.offset).toBe(0);
    expect(body.data.total).toBe(1);
    expect(body.data.hasMore).toBe(false);
    expect(body.data.pendingCount).toBeUndefined();
    expect('pendingCount' in body.data).toBe(false);
  });

  it('remains backward compatible for legacy queries without new filter params', async () => {
    const listSpy = jest.spyOn(queryService, 'listOrders').mockResolvedValue({
      items: [createSampleOrder({ id: 'ord_legacy_01' })],
      limit: 50,
      offset: 0,
      total: 1,
      hasMore: false,
    });

    const response = await app!.inject({
      method: 'GET',
      url: '/api/dream/v1/orders',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });

    expect(response.statusCode).toBe(200);
    expect(listSpy).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'acc_mon_1', role: 'MONITOR' }),
      {}
    );
    const body = response.json();
    expect(body.data).toMatchObject({
      limit: 50,
      offset: 0,
      total: 1,
      hasMore: false,
    });
    expect(body.data.items[0].id).toBe('ord_legacy_01');
    expect('pendingCount' in body.data).toBe(false);
  });
});
