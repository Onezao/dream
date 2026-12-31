/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  IdentityContextService,
  ParentBrowseGateService,
  ParentOpenClassService,
  type ParentOpenClassContactDto,
  type ParentOpenClassesResponseDto,
  type RoleResolutionSnapshot,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import {
  resetIdentityContextService,
  setActiveAccountLookup,
  resetActiveAccountLookup,
} from '../src/middlewares/auth.middleware.js';

const parentSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_par_0001',
  primaryRole: 'parent',
  effectiveRoles: ['parent'],
  adminAccount: null,
  monitorProfile: null,
  teacherProfile: null,
};

const monitorAndParentSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_mon_0001',
  primaryRole: 'monitor',
  effectiveRoles: ['monitor', 'parent'],
  adminAccount: null,
  monitorProfile: { id: 'mon_00000001', displayName: 'Monitor Alpha', status: 'ACTIVE' },
  teacherProfile: null,
};

const adminThreeInOneSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_adm_0001',
  primaryRole: 'admin',
  effectiveRoles: ['admin', 'monitor', 'parent'],
  adminAccount: { id: 'adm_00000001', displayName: 'Admin Root', isPermanentPrimary: true },
  monitorProfile: { id: 'mon_00000002', displayName: 'Admin Monitor', status: 'ACTIVE' },
  teacherProfile: null,
};

function createMockIdentityService(snapshot: RoleResolutionSnapshot): IdentityContextService {
  const service = new IdentityContextService();
  jest.spyOn(service, 'resolveRolesFromCache').mockResolvedValue(snapshot);
  return service;
}

function createAllowBrowseGateService(): ParentBrowseGateService {
  const service = new ParentBrowseGateService();
  jest.spyOn(service, 'assertCanBrowse').mockResolvedValue({
    canBrowse: true,
    unlockSource: 'PAID_ONE_ON_ONE_ORDER',
    monitorContact: null,
  });
  return service;
}

const sampleListResponse: ParentOpenClassesResponseDto = {
  children: [{ id: 'stu000000001', nickname: 'AliceZ12' }],
  items: [
    {
      id: 'cls000000001',
      name: 'KET Sprint Group A',
      shortName: 'KET-A',
      maxStudents: 4,
      remainingSeats: 2,
      teacherDisplayName: 'David Miller',
      scheduleSummaries: [{ weekday: 6, startTime: '10:00', endTime: '11:00' }],
      coursewares: [{ coursewareName: 'KET Sprint', levelName: 'Level B1' }],
      monitorDisplayName: 'Leo',
      hasMonitorWechatQr: true,
      enrolledChildIds: [],
    },
  ],
};

const sampleContactResponse: ParentOpenClassContactDto = {
  classId: 'cls000000001',
  className: 'KET Sprint Group A',
  shortName: 'KET-A',
  monitorProfileId: 'mon000000001',
  monitorDisplayName: 'Leo',
  hasMonitorWechatQr: true,
  monitorWechatQrKey: 'private/dream/monitors/qr/mon000000001.png',
};

describe('Parent Open Group Classes Routes (M1C)', () => {
  let app: FastifyInstance | null = null;

  beforeEach(() => {
    resetConfigCache();
    resetIdentityContextService();
  });

  afterEach(async () => {
    resetActiveAccountLookup();
    if (app) {
      await app.close();
      app = null;
    }
    jest.restoreAllMocks();
  });

  function mockAuthFetch(accountId: string): void {
    setActiveAccountLookup(async (id) => ({
      id: id || accountId,
      email: `${accountId}@topee.top`,
      nickname: null,
      emailConfirmedAt: new Date('2026-01-01T00:00:00.000Z'),
      bannedUntil: null,
      lockedUntil: null,
      deletedAt: null,
      accountStatus: 'ACTIVE',
    }));
  }

  it('rejects unauthenticated requests with 401', async () => {
    const parentOpenClassService = new ParentOpenClassService();
    const listSpy = jest
      .spyOn(parentOpenClassService, 'listOpenClassesForParent')
      .mockResolvedValue(sampleListResponse);
    const contactSpy = jest
      .spyOn(parentOpenClassService, 'getOpenClassContactForParent')
      .mockResolvedValue(sampleContactResponse);

    app = await buildApp({
      skipDbInit: true,
      enableCompression: false,
      identityService: createMockIdentityService(parentSnapshot),
      parentBrowseGateService: createAllowBrowseGateService(),
      parentOpenClassService,
    });

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/parent/open-classes',
    });
    expect(listRes.statusCode).toBe(401);

    const contactRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/parent/open-classes/cls000000001/contact',
    });
    expect(contactRes.statusCode).toBe(401);

    expect(listSpy).not.toHaveBeenCalled();
    expect(contactSpy).not.toHaveBeenCalled();
  });

  it('returns 200 { data } for pure parent and ignores forged query accountId', async () => {
    mockAuthFetch(parentSnapshot.accountId);
    const parentOpenClassService = new ParentOpenClassService();
    const listSpy = jest
      .spyOn(parentOpenClassService, 'listOpenClassesForParent')
      .mockResolvedValue(sampleListResponse);

    app = await buildApp({
      skipDbInit: true,
      enableCompression: false,
      identityService: createMockIdentityService(parentSnapshot),
      parentBrowseGateService: createAllowBrowseGateService(),
      parentOpenClassService,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/parent/open-classes?accountId=acc_forged_999',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': parentSnapshot.accountId,
        'x-roles': 'parent',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: sampleListResponse });
    expect(listSpy).toHaveBeenCalledTimes(1);
    expect(listSpy).toHaveBeenCalledWith(parentSnapshot.accountId);
  });

  it('allows dual-role monitor+parent and admin 3-in-1 callers', async () => {
    const parentOpenClassService = new ParentOpenClassService();
    const listSpy = jest
      .spyOn(parentOpenClassService, 'listOpenClassesForParent')
      .mockResolvedValue(sampleListResponse);

    // monitor + parent
    mockAuthFetch(monitorAndParentSnapshot.accountId);
    app = await buildApp({
      skipDbInit: true,
      enableCompression: false,
      identityService: createMockIdentityService(monitorAndParentSnapshot),
      parentOpenClassService,
    });

    const monRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/parent/open-classes',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': monitorAndParentSnapshot.accountId,
        'x-roles': 'monitor,parent',
      },
    });
    expect(monRes.statusCode).toBe(200);
    expect(listSpy).toHaveBeenCalledWith(monitorAndParentSnapshot.accountId);

    await app.close();
    app = null;
    resetConfigCache();
    resetIdentityContextService();

    // admin 3-in-1
    mockAuthFetch(adminThreeInOneSnapshot.accountId);
    app = await buildApp({
      skipDbInit: true,
      enableCompression: false,
      identityService: createMockIdentityService(adminThreeInOneSnapshot),
      parentOpenClassService,
    });

    const admRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/parent/open-classes',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': adminThreeInOneSnapshot.accountId,
        'x-roles': 'admin,monitor,parent',
      },
    });
    expect(admRes.statusCode).toBe(200);
    expect(listSpy).toHaveBeenCalledWith(adminThreeInOneSnapshot.accountId);
  });

  it('propagates 403 FORMAL_STUDENT_REQUIRED when service rejects list request', async () => {
    mockAuthFetch(parentSnapshot.accountId);
    const parentOpenClassService = new ParentOpenClassService();
    jest
      .spyOn(parentOpenClassService, 'listOpenClassesForParent')
      .mockRejectedValue(
        new ApiError(
          'At least one active formal student profile is required',
          403,
          'FORMAL_STUDENT_REQUIRED'
        )
      );

    app = await buildApp({
      skipDbInit: true,
      enableCompression: false,
      identityService: createMockIdentityService(parentSnapshot),
      parentBrowseGateService: createAllowBrowseGateService(),
      parentOpenClassService,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/parent/open-classes',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': parentSnapshot.accountId,
        'x-roles': 'parent',
      },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'FORMAL_STUDENT_REQUIRED' });
  });

  it('returns 200 { data } for contact endpoint with valid 12-char class id', async () => {
    mockAuthFetch(parentSnapshot.accountId);
    const parentOpenClassService = new ParentOpenClassService();
    const contactSpy = jest
      .spyOn(parentOpenClassService, 'getOpenClassContactForParent')
      .mockResolvedValue(sampleContactResponse);

    app = await buildApp({
      skipDbInit: true,
      enableCompression: false,
      identityService: createMockIdentityService(parentSnapshot),
      parentBrowseGateService: createAllowBrowseGateService(),
      parentOpenClassService,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/parent/open-classes/cls000000001/contact',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': parentSnapshot.accountId,
        'x-roles': 'parent',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: sampleContactResponse });
    expect(contactSpy).toHaveBeenCalledTimes(1);
    expect(contactSpy).toHaveBeenCalledWith(parentSnapshot.accountId, 'cls000000001');
  });

  it('rejects overlong class id (>12 chars) with 400 Zod validation error', async () => {
    mockAuthFetch(parentSnapshot.accountId);
    const parentOpenClassService = new ParentOpenClassService();
    const contactSpy = jest
      .spyOn(parentOpenClassService, 'getOpenClassContactForParent')
      .mockResolvedValue(sampleContactResponse);

    app = await buildApp({
      skipDbInit: true,
      enableCompression: false,
      identityService: createMockIdentityService(parentSnapshot),
      parentBrowseGateService: createAllowBrowseGateService(),
      parentOpenClassService,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/parent/open-classes/cls000000001X/contact',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': parentSnapshot.accountId,
        'x-roles': 'parent',
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(contactSpy).not.toHaveBeenCalled();
  });

  it('propagates 409 CLASS_NO_LONGER_OPEN when class is full or inactive', async () => {
    mockAuthFetch(parentSnapshot.accountId);
    const parentOpenClassService = new ParentOpenClassService();
    jest
      .spyOn(parentOpenClassService, 'getOpenClassContactForParent')
      .mockRejectedValue(
        new ApiError(
          'This group class is no longer open for enrollment',
          409,
          'CLASS_NO_LONGER_OPEN'
        )
      );

    app = await buildApp({
      skipDbInit: true,
      enableCompression: false,
      identityService: createMockIdentityService(parentSnapshot),
      parentBrowseGateService: createAllowBrowseGateService(),
      parentOpenClassService,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/parent/open-classes/cls000000001/contact',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': parentSnapshot.accountId,
        'x-roles': 'parent',
      },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'CLASS_NO_LONGER_OPEN' });
  });
});
