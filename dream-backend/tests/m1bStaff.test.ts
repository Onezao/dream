/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';
process.env.DB_URL = process.env.DB_URL || 'postgresql://localhost:5432/dream_test';

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  FailClosedPriceTierUsageCheckStub,
  FailClosedStaffLifecycleGuardStub,
  IdentityContextService,
  MonitorHandoverWorkflow,
  MonitorService,
  ParentBrowseGateService,
  PriceTierService,
  RoleResolutionSnapshot,
  TeacherService,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import {
  resetIdentityContextService,
  setActiveAccountLookup,
  resetActiveAccountLookup,
} from '../src/middlewares/auth.middleware.js';

describe('M1B Teacher & Monitor Routes & Role Guards', () => {
  let app: FastifyInstance;
  let mockIdentityService: jest.Mocked<IdentityContextService>;
  let mockPriceTierService: jest.Mocked<PriceTierService>;
  let mockTeacherService: jest.Mocked<TeacherService>;
  let mockMonitorService: jest.Mocked<MonitorService>;
  let mockHandoverWorkflow: jest.Mocked<MonitorHandoverWorkflow>;

  const parentSnapshot: RoleResolutionSnapshot = {
    accountId: 'accParent001',
    primaryRole: 'parent',
    effectiveRoles: ['parent'],
    adminAccount: null,
    monitorProfile: null,
    teacherProfile: null,
  };

  const monitorSnapshot: RoleResolutionSnapshot = {
    accountId: 'accMonitor01',
    primaryRole: 'monitor',
    effectiveRoles: ['monitor'],
    adminAccount: null,
    monitorProfile: { id: 'monProf00001', displayName: 'Monitor A', status: 'ACTIVE' },
    teacherProfile: null,
  };

  const frozenMonitorSnapshot: RoleResolutionSnapshot = {
    accountId: 'accFrozenMon',
    primaryRole: 'monitor',
    effectiveRoles: ['monitor'],
    adminAccount: null,
    monitorProfile: { id: 'monFrozen001', displayName: 'Frozen Monitor', status: 'HANDOVER_FROZEN' },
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

  const adminSnapshot: RoleResolutionSnapshot = {
    accountId: 'accAdmin0001',
    primaryRole: 'admin',
    effectiveRoles: ['admin'],
    adminAccount: { id: 'admAcc000001', displayName: 'Admin A', isPermanentPrimary: true },
    monitorProfile: null,
    teacherProfile: null,
  };

  const normalAdminSnapshot: RoleResolutionSnapshot = {
    accountId: 'accNormalAdm',
    primaryRole: 'admin',
    effectiveRoles: ['admin'],
    adminAccount: { id: 'admAcc000002', displayName: 'Normal Admin', isPermanentPrimary: false },
    monitorProfile: null,
    teacherProfile: null,
  };

  beforeAll(async () => {
    resetConfigCache();
    resetIdentityContextService();

    mockIdentityService = {
      resolveRolesFromCache: jest.fn(async (accountId: string) => {
        if (accountId === 'accParent001') return parentSnapshot;
        if (accountId === 'accMonitor01') return monitorSnapshot;
        if (accountId === 'accFrozenMon') return frozenMonitorSnapshot;
        if (accountId === 'accTeacher01') return teacherSnapshot;
        if (accountId === 'accAdmin0001') return adminSnapshot;
        if (accountId === 'accNormalAdm') return normalAdminSnapshot;
        return parentSnapshot;
      }),
      resolveContext: jest.fn(),
      updatePreferences: jest.fn(),
      invalidateRoleDirectoryCache: jest.fn(),
      verifyPermanentMasterAdminFromDb: jest.fn(async (accountId: string) => {
        if (accountId === 'accAdmin0001') {
          return {
            id: 'admAcc000001',
            accountId: 'accAdmin0001',
            displayName: 'Admin A',
            isPermanentPrimary: true,
            status: 'ACTIVE',
          };
        }
        throw new ApiError(
          'Permanent master admin privilege required',
          403,
          'PERMANENT_MASTER_ADMIN_REQUIRED'
        );
      }),
    } as unknown as jest.Mocked<IdentityContextService>;

    const failClosedTierUsage = new FailClosedPriceTierUsageCheckStub();
    const failClosedLifecycle = new FailClosedStaffLifecycleGuardStub();

    mockPriceTierService = {
      listAll: jest.fn(),
      listCatalog: jest.fn(),
      listActive: jest.fn(),
      createTier: jest.fn(),
      toggleStatus: jest.fn(),
      softDeleteUnusedTier: jest.fn(async () => {
        await failClosedTierUsage.isPriceTierUsed('tier00000001');
      }),
    } as unknown as jest.Mocked<PriceTierService>;

    mockTeacherService = {
      getPublicList: jest.fn(),
      getClassinQrKeyForParent: jest.fn(),
      getSelfProfile: jest.fn(),
      listAdminTeachers: jest.fn(),
      getAdminTeacherById: jest.fn(),
      listMonitorTeachers: jest.fn(),
      getMonitorTeacherById: jest.fn(),
      lookupAccountByEmail: jest.fn(),
      assertMonitorActiveForWrite: jest.fn(),
      assertMonitorOwnsTeacher: jest.fn(),
      getWeeklyTemplateRecord: jest.fn(),
      createTeacher: jest.fn(),
      bindAccount: jest.fn(),
      activateInactiveTeacher: jest.fn(),
      deleteInactiveTeacher: jest.fn(),
      updateProfile: jest.fn(),
      updateImmediatePrice: jest.fn(),
      scheduleNextCyclePrice: jest.fn(),
      cancelScheduledPrice: jest.fn(),
      scheduleResignation: jest.fn(async () => {
        await failClosedLifecycle.hasBlockingAssetsForTeacherResign('tchProf00001');
        return {} as never;
      }),
      rescheduleResignation: jest.fn(),
      cancelResignation: jest.fn(),
      updateWeeklyTemplate: jest.fn(),
    } as unknown as jest.Mocked<TeacherService>;

    mockMonitorService = {
      listMonitors: jest.fn(),
      lookupAccountByEmail: jest.fn(),
      appointMonitor: jest.fn(),
      updateMonitorQr: jest.fn(),
      updateOwnQr: jest.fn(),
      updateProfile: jest.fn(),
      startOrCompleteResignation: jest.fn(async () => {
        await failClosedLifecycle.hasBlockingAssetsForMonitorResign('monProf00001');
        return {} as never;
      }),
    } as unknown as jest.Mocked<MonitorService>;

    mockHandoverWorkflow = {
      executeHandover: jest.fn(),
      cancelHandover: jest.fn(),
    } as unknown as jest.Mocked<MonitorHandoverWorkflow>;

    const mockParentBrowseGateService = new ParentBrowseGateService();
    jest.spyOn(mockParentBrowseGateService, 'assertCanBrowse').mockResolvedValue({
      canBrowse: true,
      unlockSource: 'PAID_ONE_ON_ONE_ORDER',
      monitorContact: null,
    });

    app = await buildApp({
      identityService: mockIdentityService,
      parentBrowseGateService: mockParentBrowseGateService,
      priceTierService: mockPriceTierService,
      teacherService: mockTeacherService,
      monitorService: mockMonitorService,
      monitorHandoverWorkflow: mockHandoverWorkflow,
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
    });
  });

  beforeEach(() => {
    jest.clearAllMocks();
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

  afterAll(async () => {
    resetActiveAccountLookup();
    await app.close();
  });

  function authHeaders(accountId: string) {
    return {
      authorization: 'Bearer mock-access-token',
      'x-account-id': accountId,
    };
  }

  describe('Public Teacher Directory Sanitization', () => {
    it('returns sanitized public teacher cards without RESIGNED or PII for authenticated parent', async () => {
      mockTeacherService.getPublicList.mockResolvedValueOnce([
        {
          id: 'tchProf00001',
          status: 'ACTIVE',
          displayName: 'Teacher Alice',
          nationalityTimezone: 'Asia/Manila',
          currentPriceTierId: 'tier00000001',
          priceTierPoints: 10,
          priceTierIcon: '🍬',
          priceTierLabelZh: '10点/节',
          priceTierLabelEn: '10 pts/class',
          introZh: '擅长自然拼读',
          introEn: 'Phonics specialist',
          photoKey: 'teachers/alice/photo.webp',
          avatarCropKey: 'teachers/alice/avatar.webp',
          galleryPhotos: [{ key: 'teachers/alice/g1.webp', sortOrder: 0 }],
          videoKey: null,
          hasClassinQr: true,
          monitorDisplayName: 'Monitor A',
          resignationDate: null,
        },
      ]);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/teachers/public?priceTierId=tier00000001',
        headers: authHeaders('accParent001'),
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.data).toHaveLength(1);
      expect(body.data[0].id).toBe('tchProf00001');
      expect(body.data[0].status).not.toBe('RESIGNED');
      expect(body.data[0].accountId).toBeUndefined();
      expect(body.data[0].classinQrKey).toBeUndefined();
      expect(body.data[0].hasClassinQr).toBe(true);
      expect(mockTeacherService.getPublicList).toHaveBeenCalledWith({
        priceTierId: 'tier00000001',
      });
    });

    it('rejects unauthenticated access to /teachers/public with 401', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/teachers/public',
      });
      expect(res.statusCode).toBe(401);
    });

    it('GET /teachers/:id/classin-qr-key returns 200 with key for a paid parent', async () => {
      mockTeacherService.getClassinQrKeyForParent.mockResolvedValueOnce({
        key: 'private/dream/teachers/qr/alice.webp',
      });

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/teachers/tchProf00001/classin-qr-key',
        headers: authHeaders('accParent001'),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data).toEqual({ key: 'private/dream/teachers/qr/alice.webp' });
      expect(mockTeacherService.getClassinQrKeyForParent).toHaveBeenCalledWith(
        'accParent001',
        'tchProf00001'
      );
    });

    it('GET /teachers/:id/classin-qr-key returns 403 when parent has no paid 1v1 order', async () => {
      mockTeacherService.getClassinQrKeyForParent.mockRejectedValueOnce(
        new ApiError(
          'ClassIn contact unlocks after purchase',
          403,
          'CLASSIN_QR_REQUIRES_PURCHASE'
        )
      );

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/teachers/tchProf00001/classin-qr-key',
        headers: authHeaders('accParent001'),
      });

      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe('CLASSIN_QR_REQUIRES_PURCHASE');
    });

    it('GET /teachers/:id/classin-qr-key returns 404 when QR is missing or teacher is resigned', async () => {
      mockTeacherService.getClassinQrKeyForParent.mockRejectedValueOnce(
        new ApiError('ClassIn QR code is not set', 404, 'CLASSIN_QR_NOT_SET')
      );
      const missingQrRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/teachers/tchProf00001/classin-qr-key',
        headers: authHeaders('accParent001'),
      });
      expect(missingQrRes.statusCode).toBe(404);
      expect(missingQrRes.json().code).toBe('CLASSIN_QR_NOT_SET');

      mockTeacherService.getClassinQrKeyForParent.mockRejectedValueOnce(
        new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND')
      );
      const resignedRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/teachers/tchResigned/classin-qr-key',
        headers: authHeaders('accParent001'),
      });
      expect(resignedRes.statusCode).toBe(404);
      expect(resignedRes.json().code).toBe('TEACHER_NOT_FOUND');
    });

    it('GET /teachers/:id/classin-qr-key rejects unauthenticated access with 401', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/teachers/tchProf00001/classin-qr-key',
      });
      expect(res.statusCode).toBe(401);
      expect(mockTeacherService.getClassinQrKeyForParent).not.toHaveBeenCalled();
    });
  });

  describe('Price Tier Governance & Fail-Closed Delete', () => {
    it('propagates 409 LAST_ACTIVE_TIER_PROTECTED when disabling last active tier', async () => {
      mockPriceTierService.toggleStatus.mockRejectedValueOnce(
        new ApiError('Cannot disable the last active price tier', 409, 'LAST_ACTIVE_TIER_PROTECTED')
      );

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/admin/price-tiers/tier00000001/status',
        headers: authHeaders('accAdmin0001'),
        payload: { status: 'DISABLED' },
      });

      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe('LAST_ACTIVE_TIER_PROTECTED');
    });

    it('returns 503 GUARD_NOT_READY on DELETE /admin/price-tiers/:id while stubbed', async () => {
      const res = await app.inject({
        method: 'DELETE',
        url: '/api/dream/v1/admin/price-tiers/tier00000001',
        headers: authHeaders('accAdmin0001'),
      });

      expect(res.statusCode).toBe(503);
      expect(res.json().code).toBe('GUARD_NOT_READY');
    });
  });

  describe('Admin Teacher Account Binding', () => {
    it('rejects a non-admin caller with 403', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/teachers/tchProf00001/bind-account',
        headers: authHeaders('accParent001'),
        payload: { accountId: 'accTeacher02' },
      });

      expect(res.statusCode).toBe(403);
      expect(mockTeacherService.bindAccount).not.toHaveBeenCalled();
    });

    it('binds an account and returns the updated teacher for admins', async () => {
      mockTeacherService.bindAccount.mockResolvedValueOnce({
        id: 'tchProf00001',
        accountId: 'accTeacher02',
        status: 'ACTIVE',
      } as never);

      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/teachers/tchProf00001/bind-account',
        headers: authHeaders('accAdmin0001'),
        payload: { accountId: 'accTeacher02' },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data).toMatchObject({
        id: 'tchProf00001',
        accountId: 'accTeacher02',
        status: 'ACTIVE',
      });
      expect(mockTeacherService.bindAccount).toHaveBeenCalledWith(
        'accAdmin0001',
        'tchProf00001',
        { accountId: 'accTeacher02' },
        expect.anything()
      );
    });

    it('propagates 404 ACCOUNT_NOT_FOUND', async () => {
      mockTeacherService.bindAccount.mockRejectedValueOnce(
        new ApiError('Account not found for the specified account', 404, 'ACCOUNT_NOT_FOUND')
      );

      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/teachers/tchProf00001/bind-account',
        headers: authHeaders('accAdmin0001'),
        payload: { email: 'ghost@example.com' },
      });

      expect(res.statusCode).toBe(404);
      expect(res.json().code).toBe('ACCOUNT_NOT_FOUND');
    });

    it('propagates 409 ACCOUNT_NOT_ACTIVE and TEACHER_NOT_BINDABLE', async () => {
      mockTeacherService.bindAccount.mockRejectedValueOnce(
        new ApiError('Target account is not active', 409, 'ACCOUNT_NOT_ACTIVE')
      );

      const inactive = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/teachers/tchProf00001/bind-account',
        headers: authHeaders('accAdmin0001'),
        payload: { accountId: 'accTeacher02' },
      });
      expect(inactive.statusCode).toBe(409);
      expect(inactive.json().code).toBe('ACCOUNT_NOT_ACTIVE');

      mockTeacherService.bindAccount.mockRejectedValueOnce(
        new ApiError('Resigned teacher profile cannot be bound', 409, 'TEACHER_NOT_BINDABLE')
      );

      const resigned = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/teachers/tchProf00001/bind-account',
        headers: authHeaders('accAdmin0001'),
        payload: { accountId: 'accTeacher02' },
      });
      expect(resigned.statusCode).toBe(409);
      expect(resigned.json().code).toBe('TEACHER_NOT_BINDABLE');
    });

    it('rejects payloads supplying both accountId and email with 400', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/teachers/tchProf00001/bind-account',
        headers: authHeaders('accAdmin0001'),
        payload: { accountId: 'accTeacher02', email: 'teacher@example.com' },
      });

      expect(res.statusCode).toBe(400);
      expect(mockTeacherService.bindAccount).not.toHaveBeenCalled();
    });
  });

  describe('Teacher Scheduled Pricing & Resignation', () => {
    it('schedules next-cycle pricing via POST /admin/teachers/:id/price/schedule', async () => {
      mockTeacherService.scheduleNextCyclePrice.mockResolvedValueOnce({
        id: 'sch000000001',
        teacherProfileId: 'tchProf00001',
        fromPriceTierId: 'tier00000001',
        toPriceTierId: 'tier00000002',
        effectiveDate: '2026-12-28',
        status: 'PENDING',
        createdBy: 'accAdmin0001',
        cancelledBy: null,
        cancelledAt: null,
        appliedAt: null,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        deletedAt: null,
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/teachers/tchProf00001/price/schedule',
        headers: authHeaders('accAdmin0001'),
        payload: { priceTierId: 'tier00000002', reason: 'Annual review' },
      });

      expect(res.statusCode).toBe(201);
      expect(res.json().data.effectiveDate).toBe('2026-12-28');
      expect(mockTeacherService.scheduleNextCyclePrice).toHaveBeenCalledWith(
        'accAdmin0001',
        'tchProf00001',
        'tier00000002',
        'Annual review',
        expect.any(String)
      );
    });

    it('forwards confirmOverwrite=true as 6th arg on POST /admin/teachers/:id/price/schedule', async () => {
      mockTeacherService.scheduleNextCyclePrice.mockResolvedValueOnce({
        id: 'sch000000002',
        teacherProfileId: 'tchProf00001',
        fromPriceTierId: 'tier00000001',
        toPriceTierId: 'tier00000003',
        effectiveDate: '2026-12-28',
        status: 'PENDING',
        createdBy: 'accAdmin0001',
        cancelledBy: null,
        cancelledAt: null,
        appliedAt: null,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        deletedAt: null,
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/teachers/tchProf00001/price/schedule',
        headers: authHeaders('accAdmin0001'),
        payload: { priceTierId: 'tier00000003', reason: 'Confirmed override', confirmOverwrite: true },
      });

      expect(res.statusCode).toBe(201);
      expect(res.json().data.toPriceTierId).toBe('tier00000003');
      expect(mockTeacherService.scheduleNextCyclePrice).toHaveBeenCalledWith(
        'accAdmin0001',
        'tchProf00001',
        'tier00000003',
        'Confirmed override',
        expect.any(String),
        true
      );
    });

    it('cancels a scheduled price change via DELETE /admin/teachers/:id/price/schedule (204)', async () => {
      mockTeacherService.cancelScheduledPrice.mockResolvedValueOnce({
        id: 'sch000000003',
        teacherProfileId: 'tchProf00001',
        fromPriceTierId: 'tier00000001',
        toPriceTierId: 'tier00000002',
        effectiveDate: '2026-12-28',
        status: 'CANCELLED_MANUAL',
        createdBy: 'accAdmin0001',
        cancelledBy: 'accAdmin0001',
        cancelledAt: new Date('2026-12-14T00:00:00.000Z'),
        appliedAt: null,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-14T00:00:00.000Z'),
        deletedAt: null,
      });

      const res = await app.inject({
        method: 'DELETE',
        url: '/api/dream/v1/admin/teachers/tchProf00001/price/schedule',
        headers: authHeaders('accAdmin0001'),
        payload: { reason: 'Price review withdrawn' },
      });

      expect(res.statusCode).toBe(204);
      expect(res.body).toBe('');
      expect(mockTeacherService.cancelScheduledPrice).toHaveBeenCalledWith(
        'accAdmin0001',
        'tchProf00001',
        'Price review withdrawn',
        expect.any(String)
      );
    });

    it('rejects scheduled price cancellation for non-admin roles with 403', async () => {
      const res = await app.inject({
        method: 'DELETE',
        url: '/api/dream/v1/admin/teachers/tchProf00001/price/schedule',
        headers: authHeaders('accTeacher01'),
      });

      expect(res.statusCode).toBe(403);
      expect(mockTeacherService.cancelScheduledPrice).not.toHaveBeenCalled();
    });

    it('returns 503 GUARD_NOT_READY on POST /admin/teachers/:id/resign while stubbed', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/teachers/tchProf00001/resign',
        headers: authHeaders('accAdmin0001'),
        payload: { resignationDate: '2026-12-31', reason: 'Personal' },
      });

      expect(res.statusCode).toBe(503);
      expect(res.json().code).toBe('GUARD_NOT_READY');
    });

    it('wires PATCH /admin/teachers/:id/resign to rescheduleResignation', async () => {
      mockTeacherService.rescheduleResignation.mockResolvedValueOnce({} as never);

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/admin/teachers/tchProf00001/resign',
        headers: authHeaders('accAdmin0001'),
        payload: { resignationDate: '2026-12-20', reason: 'Postponed' },
      });

      expect(res.statusCode).toBe(200);
      expect(mockTeacherService.rescheduleResignation).toHaveBeenCalledWith(
        'accAdmin0001',
        'tchProf00001',
        { resignationDate: '2026-12-20', reason: 'Postponed' },
        expect.any(String)
      );
    });

    it('rejects a PATCH resignation date in the wrong format with 400 before the service', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/admin/teachers/tchProf00001/resign',
        headers: authHeaders('accAdmin0001'),
        payload: { resignationDate: '20-12-2026' },
      });

      expect(res.statusCode).toBe(400);
      expect(mockTeacherService.rescheduleResignation).not.toHaveBeenCalled();
    });

    it('enforces admin role on PATCH /admin/teachers/:id/resign', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/admin/teachers/tchProf00001/resign',
        headers: authHeaders('accParent001'),
        payload: { resignationDate: '2026-12-20' },
      });

      expect(res.statusCode).toBe(403);
      expect(mockTeacherService.rescheduleResignation).not.toHaveBeenCalled();
    });

    it('enforces admin role on DELETE /admin/teachers/:id/resign', async () => {
      const res = await app.inject({
        method: 'DELETE',
        url: '/api/dream/v1/admin/teachers/tchProf00001/resign',
        headers: authHeaders('accParent001'),
      });

      expect(res.statusCode).toBe(403);
      expect(mockTeacherService.cancelResignation).not.toHaveBeenCalled();
    });

    it('wires DELETE /admin/teachers/:id/resign to cancelResignation with a trimmed reason', async () => {
      mockTeacherService.cancelResignation.mockResolvedValueOnce({} as never);

      const res = await app.inject({
        method: 'DELETE',
        url: '/api/dream/v1/admin/teachers/tchProf00001/resign',
        headers: authHeaders('accAdmin0001'),
        payload: { reason: '  Plans changed  ' },
      });

      expect(res.statusCode).toBe(200);
      expect(mockTeacherService.cancelResignation).toHaveBeenCalledWith(
        'accAdmin0001',
        'tchProf00001',
        'Plans changed',
        expect.any(String)
      );
    });

    it('accepts DELETE /admin/teachers/:id/resign without a body and passes an undefined reason', async () => {
      mockTeacherService.cancelResignation.mockResolvedValueOnce({} as never);

      const res = await app.inject({
        method: 'DELETE',
        url: '/api/dream/v1/admin/teachers/tchProf00001/resign',
        headers: authHeaders('accAdmin0001'),
      });

      expect(res.statusCode).toBe(200);
      expect(mockTeacherService.cancelResignation).toHaveBeenCalledWith(
        'accAdmin0001',
        'tchProf00001',
        undefined,
        expect.any(String)
      );
    });
  });

  describe('Monitor Handover Workflow & Resignation', () => {
    it('wires POST /admin/monitors/:id/handover to MonitorHandoverWorkflow.executeHandover', async () => {
      mockHandoverWorkflow.executeHandover.mockResolvedValueOnce({
        fromMonitor: {
          id: 'monProf00001',
          accountId: 'accMonitor01',
          status: 'HANDOVER_FROZEN',
          isPlatformDirect: false,
          displayName: 'Monitor A',
          phone: null,
          wechatQrKey: null,
          handoverFrozenAt: new Date('2026-12-08T00:00:00.000Z'),
          handoverExpiresAt: new Date('2026-12-15T00:00:00.000Z'),
          appointedBy: 'accAdmin0001',
          appointedAt: new Date('2026-11-01T00:00:00.000Z'),
          resignedAt: null,
          resignedBy: null,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
          deletedAt: null,
        },
        toMonitor: {
          id: 'monProf00002',
          accountId: 'accMonitor02',
          status: 'ACTIVE',
          isPlatformDirect: false,
          displayName: 'Monitor B',
          phone: null,
          wechatQrKey: null,
          handoverFrozenAt: null,
          handoverExpiresAt: null,
          appointedBy: 'accAdmin0001',
          appointedAt: new Date('2026-11-01T00:00:00.000Z'),
          resignedAt: null,
          resignedBy: null,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
          deletedAt: null,
        },
        reassignedTeacherCount: 3,
        reassignedTrialStudentCount: 5,
        reassignedClassCount: 2,
        reassignedTeachers: [],
        reassignedTrialStudents: [],
        reassignedClasses: [],
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/monitors/monProf00001/handover',
        headers: authHeaders('accAdmin0001'),
        payload: { toMonitorId: 'monProf00002', reason: 'Transition' },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data.reassignedTeacherCount).toBe(3);
      expect(mockHandoverWorkflow.executeHandover).toHaveBeenCalledWith(
        'accAdmin0001',
        'monProf00001',
        'monProf00002',
        'Transition',
        expect.any(String)
      );
    });

    it('wires POST /admin/monitors/:id/handover/cancel to cancelHandover for admins', async () => {
      mockHandoverWorkflow.cancelHandover.mockResolvedValueOnce({
        id: 'monProf00001',
        accountId: 'accMonitor01',
        status: 'ACTIVE',
        isPlatformDirect: false,
        displayName: 'Monitor A',
        phone: null,
        wechatQrKey: null,
        handoverFrozenAt: null,
        handoverExpiresAt: null,
        appointedBy: 'accAdmin0001',
        appointedAt: new Date('2026-11-01T00:00:00.000Z'),
        resignedAt: null,
        resignedBy: null,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-14T00:00:00.000Z'),
        deletedAt: null,
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/monitors/monProf00001/handover/cancel',
        headers: authHeaders('accAdmin0001'),
        payload: { reason: '  Situation resolved  ' },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data.status).toBe('ACTIVE');
      expect(mockHandoverWorkflow.cancelHandover).toHaveBeenCalledWith(
        'accAdmin0001',
        'monProf00001',
        'Situation resolved',
        expect.any(String)
      );
    });

    it('accepts a bodyless cancel request and rejects non-admin callers with 403', async () => {
      mockHandoverWorkflow.cancelHandover.mockResolvedValueOnce({
        id: 'monProf00001',
        status: 'ACTIVE',
      } as never);

      const okRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/monitors/monProf00001/handover/cancel',
        headers: authHeaders('accAdmin0001'),
      });
      expect(okRes.statusCode).toBe(200);
      expect(mockHandoverWorkflow.cancelHandover).toHaveBeenCalledWith(
        'accAdmin0001',
        'monProf00001',
        undefined,
        expect.any(String)
      );

      const forbiddenRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/monitors/monProf00001/handover/cancel',
        headers: authHeaders('accMonitor01'),
        payload: { reason: 'Nope' },
      });
      expect(forbiddenRes.statusCode).toBe(403);
    });

    it('propagates 409 MONITOR_NOT_FROZEN from the cancel workflow', async () => {
      mockHandoverWorkflow.cancelHandover.mockRejectedValueOnce(
        new ApiError('Monitor is not in a frozen handover state', 409, 'MONITOR_NOT_FROZEN')
      );

      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/monitors/monProf00001/handover/cancel',
        headers: authHeaders('accAdmin0001'),
        payload: {},
      });

      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe('MONITOR_NOT_FROZEN');
    });

    it('rejects a cancel reason longer than 500 characters with 400 before the workflow', async () => {
      const tooLong = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/monitors/monProf00001/handover/cancel',
        headers: authHeaders('accAdmin0001'),
        payload: { reason: 'x'.repeat(501) },
      });

      expect(tooLong.statusCode).toBe(400);
      expect(tooLong.json().code).toBe('VALIDATION_ERROR');
      expect(mockHandoverWorkflow.cancelHandover).not.toHaveBeenCalled();

      mockHandoverWorkflow.cancelHandover.mockResolvedValueOnce({
        id: 'monProf00001',
        status: 'ACTIVE',
      } as never);
      const emptyObject = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/monitors/monProf00001/handover/cancel',
        headers: authHeaders('accAdmin0001'),
        payload: {},
      });
      expect(emptyObject.statusCode).toBe(200);
    });

    it('returns 503 GUARD_NOT_READY on POST /admin/monitors/:id/resign while stubbed', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/monitors/monProf00001/resign',
        headers: authHeaders('accAdmin0001'),
      });

      expect(res.statusCode).toBe(503);
      expect(res.json().code).toBe('GUARD_NOT_READY');
    });

    it('forwards a trimmed resign reason to the service', async () => {
      mockMonitorService.startOrCompleteResignation.mockResolvedValueOnce({
        id: 'monProf00001',
        accountId: 'accMonitor01',
        status: 'RESIGNED',
        displayName: 'Monitor A',
        phone: null,
        wechatQrKey: null,
        handoverFrozenAt: null,
        handoverExpiresAt: null,
        appointedBy: 'accAdmin0001',
        appointedAt: new Date('2026-11-01T00:00:00.000Z'),
        resignedAt: new Date('2026-12-14T00:00:00.000Z'),
        resignedBy: 'accAdmin0001',
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-14T00:00:00.000Z'),
        deletedAt: null,
      } as never);

      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/monitors/monProf00001/resign',
        headers: authHeaders('accAdmin0001'),
        payload: { reason: '  Relocating abroad  ' },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data.status).toBe('RESIGNED');
      expect(mockMonitorService.startOrCompleteResignation).toHaveBeenCalledWith(
        'accAdmin0001',
        'monProf00001',
        'Relocating abroad',
        expect.any(String)
      );
    });

    it('accepts a resign request with no body and passes an undefined reason', async () => {
      mockMonitorService.startOrCompleteResignation.mockResolvedValueOnce({
        id: 'monProf00001',
        accountId: 'accMonitor01',
        status: 'RESIGNED',
        displayName: 'Monitor A',
      } as never);

      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/monitors/monProf00001/resign',
        headers: authHeaders('accAdmin0001'),
      });

      expect(res.statusCode).toBe(200);
      expect(mockMonitorService.startOrCompleteResignation).toHaveBeenCalledWith(
        'accAdmin0001',
        'monProf00001',
        undefined,
        expect.any(String)
      );
    });

    it('rejects a resign reason longer than 500 characters with 400 before the service', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/monitors/monProf00001/resign',
        headers: authHeaders('accAdmin0001'),
        payload: { reason: 'x'.repeat(501) },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('VALIDATION_ERROR');
      expect(mockMonitorService.startOrCompleteResignation).not.toHaveBeenCalled();
    });
  });

  describe('Admin Monitor Profile Edit (V1.3)', () => {
    const monitorId = 'monProf00001';
    const editUrl = `/api/dream/v1/admin/monitors/${monitorId}`;
    const editPayload = {
      displayName: 'Monitor A Updated',
      phone: '13800000000',
      wechatQrKey: 'monitors/monProf00001/qr.webp',
    };
    const updatedMonitor = {
      id: monitorId,
      accountId: 'accMonitor01',
      status: 'ACTIVE',
      ...editPayload,
      handoverFrozenAt: null,
      handoverExpiresAt: null,
      appointedBy: 'accAdmin0001',
      appointedAt: new Date('2026-11-01T00:00:00.000Z'),
      resignedAt: null,
      resignedBy: null,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      updatedAt: new Date('2026-12-03T00:00:00.000Z'),
      deletedAt: null,
    };

    it('allows admin to update an editable monitor profile and returns the updated DTO', async () => {
      mockMonitorService.updateProfile.mockResolvedValueOnce(updatedMonitor as never);

      const res = await app.inject({
        method: 'PATCH',
        url: editUrl,
        headers: authHeaders('accAdmin0001'),
        payload: { ...editPayload, accountId: 'accHacked001', status: 'RESIGNED' },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data).toMatchObject({
        id: monitorId,
        displayName: 'Monitor A Updated',
        phone: '13800000000',
        wechatQrKey: 'monitors/monProf00001/qr.webp',
      });
      expect(mockMonitorService.updateProfile).toHaveBeenCalledWith(
        'accAdmin0001',
        monitorId,
        editPayload,
        expect.any(String)
      );
    });

    it('forbids non-admin callers from editing a monitor profile', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: editUrl,
        headers: authHeaders('accMonitor01'),
        payload: editPayload,
      });

      expect(res.statusCode).toBe(403);
      expect(mockMonitorService.updateProfile).not.toHaveBeenCalled();
    });

    it('rejects an invalid profile payload with 400 before reaching the service', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: editUrl,
        headers: authHeaders('accAdmin0001'),
        payload: { ...editPayload, displayName: '' },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('VALIDATION_ERROR');
      expect(mockMonitorService.updateProfile).not.toHaveBeenCalled();
    });

    it('returns 404 MONITOR_NOT_FOUND when the target profile does not exist', async () => {
      mockMonitorService.updateProfile.mockRejectedValueOnce(
        new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND')
      );

      const res = await app.inject({
        method: 'PATCH',
        url: editUrl,
        headers: authHeaders('accAdmin0001'),
        payload: editPayload,
      });

      expect(res.statusCode).toBe(404);
      expect(res.json().code).toBe('MONITOR_NOT_FOUND');
    });

    it('returns 409 MONITOR_EDIT_FORBIDDEN for a RESIGNED monitor', async () => {
      mockMonitorService.updateProfile.mockRejectedValueOnce(
        new ApiError('Resigned monitor profile is not editable', 409, 'MONITOR_EDIT_FORBIDDEN')
      );

      const res = await app.inject({
        method: 'PATCH',
        url: editUrl,
        headers: authHeaders('accAdmin0001'),
        payload: editPayload,
      });

      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe('MONITOR_EDIT_FORBIDDEN');
    });
  });

  describe('Role Guards & Isolation', () => {
    it('blocks parent from admin/monitor/teacher endpoints with 403', async () => {
      const adminRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/price-tiers',
        headers: authHeaders('accParent001'),
      });
      expect(adminRes.statusCode).toBe(403);

      const monitorRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/monitor/teachers',
        headers: authHeaders('accParent001'),
      });
      expect(monitorRes.statusCode).toBe(403);

      const teacherRes = await app.inject({
        method: 'PUT',
        url: '/api/dream/v1/teacher/me/weekly-template',
        headers: authHeaders('accParent001'),
        payload: {
          slotsByDay: { '1': [], '2': [], '3': [], '4': [], '5': [], '6': [], '7': [] },
          expectedVersion: 0,
        },
      });
      expect(teacherRes.statusCode).toBe(403);
    });

    it('forbids monitor from patching a teacher belonging to another monitor', async () => {
      mockTeacherService.assertMonitorOwnsTeacher.mockRejectedValueOnce(
        new ApiError(
          'Cannot modify a teacher not assigned to your monitor profile',
          403,
          'FORBIDDEN'
        )
      );

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/monitor/teachers/tchProf00099',
        headers: authHeaders('accMonitor01'),
        payload: { displayName: 'Hijacked' },
      });

      expect(res.statusCode).toBe(403);
      expect(mockTeacherService.updateProfile).not.toHaveBeenCalled();
    });

    it('allows teacher to update own weekly template and monitor to update own QR', async () => {
      const slotsByDay = {
        '1': ['09:00', '09:30'],
        '2': [],
        '3': [],
        '4': [],
        '5': [],
        '6': [],
        '7': [],
      };
      mockTeacherService.updateWeeklyTemplate.mockResolvedValueOnce({
        id: 'tpl000000001',
        teacherProfileId: 'tchProf00001',
        slotsByDay,
        version: 1,
        updatedBy: 'accTeacher01',
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      });

      const tplRes = await app.inject({
        method: 'PUT',
        url: '/api/dream/v1/teacher/me/weekly-template',
        headers: authHeaders('accTeacher01'),
        payload: { slotsByDay, expectedVersion: 0 },
      });

      expect(tplRes.statusCode).toBe(200);
      expect(tplRes.json().data.version).toBe(1);

      mockMonitorService.updateMonitorQr.mockResolvedValueOnce({
        id: 'monProf00001',
        accountId: 'accMonitor01',
        status: 'ACTIVE',
        isPlatformDirect: false,
        displayName: 'Monitor A',
        phone: null,
        wechatQrKey: 'monitors/monProf00001/qr.webp',
        handoverFrozenAt: null,
        handoverExpiresAt: null,
        appointedBy: 'accAdmin0001',
        appointedAt: new Date('2026-11-01T00:00:00.000Z'),
        resignedAt: null,
        resignedBy: null,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        deletedAt: null,
      });

      const qrRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/monitor/me/qr',
        headers: authHeaders('accMonitor01'),
        payload: { wechatQrKey: 'monitors/monProf00001/qr.webp' },
      });

      expect(qrRes.statusCode).toBe(200);
      expect(qrRes.json().data.wechatQrKey).toBe('monitors/monProf00001/qr.webp');
    });

    it('allows an admin without a monitor profile to upload their own QR via updateOwnQr', async () => {
      mockMonitorService.updateOwnQr.mockResolvedValueOnce({
        id: 'monAdmin0001',
        accountId: 'accAdmin0001',
        status: 'ACTIVE',
        isPlatformDirect: true,
        displayName: 'Admin A',
        phone: null,
        wechatQrKey: 'monitors/accAdmin0001/qr.webp',
        handoverFrozenAt: null,
        handoverExpiresAt: null,
        appointedBy: 'accAdmin0001',
        appointedAt: new Date('2026-12-01T00:00:00.000Z'),
        resignedAt: null,
        resignedBy: null,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        deletedAt: null,
      });

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/monitor/me/qr',
        headers: authHeaders('accAdmin0001'),
        payload: { wechatQrKey: 'monitors/accAdmin0001/qr.webp' },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data.wechatQrKey).toBe('monitors/accAdmin0001/qr.webp');
      expect(mockMonitorService.updateOwnQr).toHaveBeenCalledWith(
        'accAdmin0001',
        'monitors/accAdmin0001/qr.webp',
        'Admin A',
        expect.anything()
      );
      expect(mockMonitorService.updateMonitorQr).not.toHaveBeenCalled();
    });

    it('rejects a parent uploading a monitor QR with 403 and calls no service method', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/monitor/me/qr',
        headers: authHeaders('accParent001'),
        payload: { wechatQrKey: 'monitors/parent/qr.webp' },
      });

      expect(res.statusCode).toBe(403);
      expect(mockMonitorService.updateOwnQr).not.toHaveBeenCalled();
      expect(mockMonitorService.updateMonitorQr).not.toHaveBeenCalled();
    });
  });

  describe('Staff Email Lookup Endpoints', () => {
    it('POST /admin/monitors/lookup enforces admin role and returns ELIGIBLE / NOT_FOUND', async () => {
      const forbiddenRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/monitors/lookup',
        headers: authHeaders('accMonitor01'),
        payload: { email: 'candidate@example.com' },
      });
      expect(forbiddenRes.statusCode).toBe(403);

      mockMonitorService.lookupAccountByEmail.mockResolvedValueOnce({
        found: true,
        eligibility: 'ELIGIBLE',
        accountId: 'accCand00001',
        emailMasked: 'ca***@example.com',
      });
      const eligibleRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/monitors/lookup',
        headers: authHeaders('accAdmin0001'),
        payload: { email: 'Candidate@Example.com' },
      });
      expect(eligibleRes.statusCode).toBe(200);
      expect(eligibleRes.json().data).toEqual({
        found: true,
        eligibility: 'ELIGIBLE',
        accountId: 'accCand00001',
        emailMasked: 'ca***@example.com',
      });

      mockMonitorService.lookupAccountByEmail.mockResolvedValueOnce({
        found: false,
        eligibility: 'NOT_FOUND',
      });
      const notFoundRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/monitors/lookup',
        headers: authHeaders('accAdmin0001'),
        payload: { email: 'missing@example.com' },
      });
      expect(notFoundRes.statusCode).toBe(200);
      expect(notFoundRes.json().data).toEqual({
        found: false,
        eligibility: 'NOT_FOUND',
      });
    });

    it('POST /admin/teachers/lookup enforces admin role and returns ELIGIBLE / NOT_FOUND', async () => {
      const forbiddenRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/teachers/lookup',
        headers: authHeaders('accParent001'),
        payload: { email: 'teacher@example.com' },
      });
      expect(forbiddenRes.statusCode).toBe(403);

      mockTeacherService.lookupAccountByEmail.mockResolvedValueOnce({
        found: true,
        eligibility: 'ELIGIBLE',
        accountId: 'accTch000001',
        emailMasked: 'te***@example.com',
      });
      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/teachers/lookup',
        headers: authHeaders('accAdmin0001'),
        payload: { email: 'teacher@example.com' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.eligibility).toBe('ELIGIBLE');
    });

    it('blocks monitor/non-admin callers from account email lookup endpoints', async () => {
      const monitorLookupRouteRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/monitor/teachers/lookup',
        headers: authHeaders('accMonitor01'),
        payload: { email: 'teacher@example.com' },
      });
      expect(monitorLookupRouteRes.statusCode).toBe(404);

      const monitorOnAdminTeachersLookup = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/teachers/lookup',
        headers: authHeaders('accMonitor01'),
        payload: { email: 'teacher@example.com' },
      });
      expect(monitorOnAdminTeachersLookup.statusCode).toBe(403);

      const monitorOnAdminMonitorsLookup = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/monitors/lookup',
        headers: authHeaders('accMonitor01'),
        payload: { email: 'monitor@example.com' },
      });
      expect(monitorOnAdminMonitorsLookup.statusCode).toBe(403);
    });
  });

  describe('Staff Lists emailMasked Projection (V1.2)', () => {
    it('GET /admin/teachers passes through masked emails without plaintext email', async () => {
      mockTeacherService.listAdminTeachers.mockResolvedValueOnce([
        {
          id: 'tchProf00001',
          displayName: 'Teacher Alice',
          accountId: 'accTeacher01',
          emailMasked: 'te***@example.com',
        },
      ] as never);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/teachers',
        headers: authHeaders('accAdmin0001'),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data[0].emailMasked).toBe('te***@example.com');
      expect(res.json().data[0].email).toBeUndefined();
    });

    it('GET /monitor/teachers passes through masked emails for the caller monitor', async () => {
      mockTeacherService.listMonitorTeachers.mockResolvedValueOnce([
        {
          id: 'tchProf00001',
          displayName: 'Teacher Alice',
          accountId: 'accTeacher01',
          monitorProfileId: 'monProf00001',
          emailMasked: 'te***@example.com',
        },
      ] as never);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/monitor/teachers',
        headers: authHeaders('accMonitor01'),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data[0].emailMasked).toBe('te***@example.com');
      expect(mockTeacherService.listMonitorTeachers).toHaveBeenCalledWith('monProf00001');
    });

    it('GET /admin/monitors passes through masked emails', async () => {
      mockMonitorService.listMonitors.mockResolvedValueOnce([
        {
          id: 'monProf00001',
          displayName: 'Monitor A',
          accountId: 'accMonitor01',
          emailMasked: 'mo***@example.com',
        },
      ] as never);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/monitors',
        headers: authHeaders('accAdmin0001'),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data[0].emailMasked).toBe('mo***@example.com');
      expect(res.json().data[0].email).toBeUndefined();
    });
  });

  describe('Admin Plaintext Email Reveal (V1.3)', () => {
    it('GET /admin/teachers returns emailPlaintext for the permanent master admin', async () => {
      mockTeacherService.listAdminTeachers.mockResolvedValueOnce([
        {
          id: 'tchProf00001',
          displayName: 'Teacher Alice',
          accountId: 'accTeacher01',
          emailMasked: 'Te***@example.com',
          emailPlaintext: 'Teacher@Example.com',
        },
      ] as never);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/teachers',
        headers: authHeaders('accAdmin0001'),
      });

      expect(res.statusCode).toBe(200);
      expect(mockTeacherService.listAdminTeachers).toHaveBeenCalledWith({
        includePlaintextEmail: true,
      });
      const item = res.json().data[0];
      expect(item.emailPlaintext).toBe('Teacher@Example.com');
      expect(item.emailMasked).toBe('Te***@example.com');
      expect(item.email).toBeUndefined();
    });

    it('GET /admin/teachers strips emailPlaintext for ordinary admins even if the service leaks it', async () => {
      mockTeacherService.listAdminTeachers.mockResolvedValueOnce([
        {
          id: 'tchProf00001',
          displayName: 'Teacher Alice',
          accountId: 'accTeacher01',
          emailMasked: 'te***@example.com',
          emailPlaintext: 'leak@example.com',
        },
      ] as never);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/teachers',
        headers: authHeaders('accNormalAdm'),
      });

      expect(res.statusCode).toBe(200);
      expect(mockTeacherService.listAdminTeachers).toHaveBeenCalledWith({
        includePlaintextEmail: false,
      });
      const item = res.json().data[0];
      expect(item.emailPlaintext).toBeNull();
      expect(item.emailMasked).toBe('te***@example.com');
      expect(item.email).toBeUndefined();
    });

    it('GET /admin/teachers fails closed when the permanent admin check throws unexpectedly', async () => {
      mockIdentityService.verifyPermanentMasterAdminFromDb.mockRejectedValueOnce(
        new Error('identity store unavailable')
      );
      mockTeacherService.listAdminTeachers.mockResolvedValueOnce([
        {
          id: 'tchProf00001',
          displayName: 'Teacher Alice',
          accountId: 'accTeacher01',
          emailMasked: 'te***@example.com',
          emailPlaintext: 'leak@example.com',
        },
      ] as never);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/teachers',
        headers: authHeaders('accAdmin0001'),
      });

      expect(res.statusCode).toBe(200);
      expect(mockTeacherService.listAdminTeachers).toHaveBeenCalledWith({
        includePlaintextEmail: false,
      });
      expect(res.json().data[0].emailPlaintext).toBeNull();
      expect(res.json().data[0].emailMasked).toBe('te***@example.com');
    });

    it('GET /admin/monitors returns emailPlaintext for the permanent master admin', async () => {
      mockMonitorService.listMonitors.mockResolvedValueOnce([
        {
          id: 'monProf00001',
          displayName: 'Monitor A',
          accountId: 'accMonitor01',
          emailMasked: 'Mo***@example.com',
          emailPlaintext: 'Monitor@Example.com',
        },
      ] as never);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/monitors',
        headers: authHeaders('accAdmin0001'),
      });

      expect(res.statusCode).toBe(200);
      expect(mockMonitorService.listMonitors).toHaveBeenCalledWith({
        includePlaintextEmail: true,
      });
      const item = res.json().data[0];
      expect(item.emailPlaintext).toBe('Monitor@Example.com');
      expect(item.emailMasked).toBe('Mo***@example.com');
      expect(item.email).toBeUndefined();
    });

    it('GET /admin/monitors strips emailPlaintext for ordinary admins even if the service leaks it', async () => {
      mockMonitorService.listMonitors.mockResolvedValueOnce([
        {
          id: 'monProf00001',
          displayName: 'Monitor A',
          accountId: 'accMonitor01',
          emailMasked: 'mo***@example.com',
          emailPlaintext: 'leak@example.com',
        },
      ] as never);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/monitors',
        headers: authHeaders('accNormalAdm'),
      });

      expect(res.statusCode).toBe(200);
      expect(mockMonitorService.listMonitors).toHaveBeenCalledWith({
        includePlaintextEmail: false,
      });
      const item = res.json().data[0];
      expect(item.emailPlaintext).toBeNull();
      expect(item.emailMasked).toBe('mo***@example.com');
      expect(item.email).toBeUndefined();
    });

    it('GET /admin/monitors fails closed when the permanent admin check throws unexpectedly', async () => {
      mockIdentityService.verifyPermanentMasterAdminFromDb.mockRejectedValueOnce(
        new Error('identity store unavailable')
      );
      mockMonitorService.listMonitors.mockResolvedValueOnce([
        {
          id: 'monProf00001',
          displayName: 'Monitor A',
          accountId: 'accMonitor01',
          emailMasked: 'mo***@example.com',
          emailPlaintext: 'leak@example.com',
        },
      ] as never);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/monitors',
        headers: authHeaders('accAdmin0001'),
      });

      expect(res.statusCode).toBe(200);
      expect(mockMonitorService.listMonitors).toHaveBeenCalledWith({
        includePlaintextEmail: false,
      });
      expect(res.json().data[0].emailPlaintext).toBeNull();
    });

    it('GET /monitor/teachers strips emailPlaintext even when the service returns it', async () => {
      mockTeacherService.listMonitorTeachers.mockResolvedValueOnce([
        {
          id: 'tchProf00001',
          displayName: 'Teacher Alice',
          accountId: 'accTeacher01',
          monitorProfileId: 'monProf00001',
          emailMasked: 'te***@example.com',
          emailPlaintext: 'leak@example.com',
        },
      ] as never);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/monitor/teachers',
        headers: authHeaders('accMonitor01'),
      });

      expect(res.statusCode).toBe(200);
      const item = res.json().data[0];
      expect(item.emailMasked).toBe('te***@example.com');
      expect('emailPlaintext' in item).toBe(false);
      expect(item).not.toHaveProperty('emailPlaintext');
    });
  });

  describe('Teacher Media URL Hydration (Bug 3b)', () => {
    it('hydrates photoUrl and galleryPhotos[].url from S3_PUB_PUBLIC_DOMAIN while keeping photoKey untouched', async () => {
      const originalDomain = process.env.S3_PUB_PUBLIC_DOMAIN;
      process.env.S3_PUB_PUBLIC_DOMAIN = 'https://st.engtop.top/';
      resetConfigCache();

      try {
        mockTeacherService.listAdminTeachers.mockResolvedValueOnce([
          {
            id: 'tchProf00001',
            displayName: 'Teacher Alice',
            accountId: 'accTeacher01',
            emailMasked: 'te***@example.com',
            photoKey: 'dream/teachers/photos/alice.webp',
            galleryPhotos: [
              { key: 'dream/teachers/photos/g1.webp', sortOrder: 0 },
              { key: 'https://cdn.example.com/abs.webp', sortOrder: 1 },
            ],
          },
          {
            id: 'tchProf00002',
            displayName: 'Teacher Bob',
            accountId: null,
            emailMasked: null,
            photoKey: null,
            galleryPhotos: [],
          },
        ] as never);

        const adminRes = await app.inject({
          method: 'GET',
          url: '/api/dream/v1/admin/teachers',
          headers: authHeaders('accAdmin0001'),
        });

        expect(adminRes.statusCode).toBe(200);
        const adminData = adminRes.json().data;
        expect(adminData[0].photoKey).toBe('dream/teachers/photos/alice.webp');
        expect(adminData[0].photoUrl).toBe('https://st.engtop.top/dream/teachers/photos/alice.webp');
        expect(adminData[0].galleryPhotos).toEqual([
          {
            key: 'dream/teachers/photos/g1.webp',
            sortOrder: 0,
            url: 'https://st.engtop.top/dream/teachers/photos/g1.webp',
          },
          {
            key: 'https://cdn.example.com/abs.webp',
            sortOrder: 1,
            url: 'https://cdn.example.com/abs.webp',
          },
        ]);
        expect(adminData[1].photoKey).toBeNull();
        expect(adminData[1].photoUrl).toBeNull();

        mockTeacherService.getPublicList.mockResolvedValueOnce([
          {
            id: 'tchProf00001',
            status: 'ACTIVE',
            displayName: 'Teacher Alice',
            nationalityTimezone: 'Asia/Manila',
            currentPriceTierId: 'tier00000001',
            priceTierPoints: 10,
            priceTierIcon: '🍬',
            priceTierLabelZh: '10点/节',
            priceTierLabelEn: '10 pts/class',
            introZh: 'Phonics',
            introEn: 'Phonics',
            photoKey: 'dream/teachers/photos/alice.webp',
            avatarCropKey: null,
            galleryPhotos: [{ key: 'dream/teachers/photos/g1.webp', sortOrder: 0 }],
            videoKey: null,
            hasClassinQr: false,
            monitorDisplayName: 'Monitor A',
            resignationDate: null,
          },
        ]);

        const publicRes = await app.inject({
          method: 'GET',
          url: '/api/dream/v1/teachers/public',
          headers: authHeaders('accParent001'),
        });

        expect(publicRes.statusCode).toBe(200);
        const publicData = publicRes.json().data;
        expect(publicData[0].classinQrKey).toBeUndefined();
        expect(publicData[0].hasClassinQr).toBe(false);
        expect(publicData[0].photoKey).toBe('dream/teachers/photos/alice.webp');
        expect(publicData[0].photoUrl).toBe('https://st.engtop.top/dream/teachers/photos/alice.webp');
        expect(publicData[0].galleryPhotos[0].url).toBe(
          'https://st.engtop.top/dream/teachers/photos/g1.webp'
        );

        mockTeacherService.getSelfProfile.mockResolvedValueOnce({
          id: 'tchProf00001',
          accountId: 'accTeacher01',
          status: 'ACTIVE',
          displayName: 'Teacher Alice',
          monitorProfileId: 'monProf00001',
          nationalityTimezone: 'Asia/Manila',
          currentPriceTierId: 'tier00000001',
          introZh: 'Phonics',
          introEn: 'Phonics',
          photoKey: 'dream/teachers/photos/alice.webp',
          avatarCropKey: null,
          avatarCropSourceKey: null,
          galleryPhotos: [{ key: 'dream/teachers/photos/g1.webp', sortOrder: 0 }],
          videoKey: 'dream/teachers/videos/alice.mp4',
          classinQrKey: 'private/dream/teachers/qr/alice.webp',
          resignationDate: null,
          resignationSetBy: null,
          resignationSetAt: null,
          resignedAt: null,
          reactivatedAt: null,
          reactivateCount: 0,
          createdAt: new Date('2026-12-01T00:00:00Z'),
          updatedAt: new Date('2026-12-01T00:00:00Z'),
          deletedAt: null,
          monitorDisplayName: 'Monitor A',
          priceTierPoints: 10,
          priceTierIcon: null,
          priceTierLabelZh: '10 pts',
          priceTierLabelEn: '10 pts',
          pendingPriceSchedule: null,
          monitor: {
            id: 'monProf00001',
            displayName: 'Monitor A',
            wechatQrKey: 'private/dream/monitors/qr/monA.webp',
          },
        });

        const forbiddenSelfRes = await app.inject({
          method: 'GET',
          url: '/api/dream/v1/teacher/me/profile',
          headers: authHeaders('accParent001'),
        });
        expect(forbiddenSelfRes.statusCode).toBe(403);

        const selfRes = await app.inject({
          method: 'GET',
          url: '/api/dream/v1/teacher/me/profile',
          headers: authHeaders('accTeacher01'),
        });
        expect(selfRes.statusCode).toBe(200);
        expect(mockTeacherService.getSelfProfile).toHaveBeenCalledWith('tchProf00001');
        const selfData = selfRes.json().data;
        expect(selfData.photoUrl).toBe('https://st.engtop.top/dream/teachers/photos/alice.webp');
        expect(selfData.videoUrl).toBe('https://st.engtop.top/dream/teachers/videos/alice.mp4');
        expect(selfData.galleryPhotos[0].url).toBe(
          'https://st.engtop.top/dream/teachers/photos/g1.webp'
        );
        expect(selfData.monitor).toEqual({
          id: 'monProf00001',
          displayName: 'Monitor A',
          wechatQrKey: 'private/dream/monitors/qr/monA.webp',
        });
      } finally {
        if (originalDomain === undefined) {
          delete process.env.S3_PUB_PUBLIC_DOMAIN;
        } else {
          process.env.S3_PUB_PUBLIC_DOMAIN = originalDomain;
        }
        resetConfigCache();
      }
    });
  });

  describe('V1.5 Monitor Teacher Creation, Frozen Guard & Weekly Template Sync', () => {
    it('GET /monitor/price-tiers returns active tiers for monitor and blocks parent (403)', async () => {
      const forbiddenRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/monitor/price-tiers',
        headers: authHeaders('accParent001'),
      });
      expect(forbiddenRes.statusCode).toBe(403);

      mockPriceTierService.listActive.mockResolvedValueOnce([
        {
          id: 'prt000000001',
          points: 18,
          icon: '🍭',
          labelZh: '18 pts',
          labelEn: '18 pts',
          status: 'ACTIVE',
          createdBy: 'accAdmin0001',
          createdAt: new Date('2026-12-01T00:00:00Z'),
          updatedAt: new Date('2026-12-01T00:00:00Z'),
          deletedAt: null,
        },
      ]);

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/monitor/price-tiers',
        headers: authHeaders('accMonitor01'),
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data).toHaveLength(1);
      expect(res.json().data[0].id).toBe('prt000000001');
      expect(res.json().data[0].icon).toBe('🍭');
      expect(mockPriceTierService.listActive).toHaveBeenCalledTimes(1);
    });

    it('POST /monitor/teachers is removed (404) and replaced by invite flow', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/monitor/teachers',
        headers: authHeaders('accMonitor01'),
        payload: { displayName: 'New Teacher', currentPriceTierId: 'prt000000001' },
      });
      expect(res.statusCode).toBe(404);
    });

    it('POST /staff/teachers/:id/activate and DELETE /staff/teachers/:id/inactive enforce RBAC and delegate to TeacherService', async () => {
      const parentActivate = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/staff/teachers/tchInactive1/activate',
        headers: authHeaders('accParent001'),
      });
      expect(parentActivate.statusCode).toBe(403);

      const frozenActivate = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/staff/teachers/tchInactive1/activate',
        headers: authHeaders('accFrozenMon'),
      });
      expect(frozenActivate.statusCode).toBe(403);
      expect(frozenActivate.json().code).toBe('MONITOR_HANDOVER_FROZEN');

      mockTeacherService.activateInactiveTeacher.mockResolvedValueOnce({
        id: 'tchInactive1',
        accountId: 'accTeacher99',
        status: 'ACTIVE',
        displayName: 'Activated Teacher',
        monitorProfileId: 'monProf00001',
        nationalityTimezone: 'UTC+8',
        currentPriceTierId: 'prt000000001',
        introZh: '你好',
        introEn: 'Hello',
        photoKey: 'avatars/t.jpg',
        avatarCropKey: null,
        avatarCropSourceKey: null,
        galleryPhotos: [{ key: 'avatars/t.jpg', isPrimary: true }],
        videoKey: null,
        classinQrKey: null,
        resignationDate: null,
        resignationSetBy: null,
        resignationSetAt: null,
        resignedAt: null,
        reactivatedAt: null,
        reactivateCount: 0,
        createdAt: new Date('2026-12-07T00:00:00Z'),
        updatedAt: new Date('2026-12-07T00:00:00Z'),
        deletedAt: null,
      } as never);

      const okActivate = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/staff/teachers/tchInactive1/activate',
        headers: authHeaders('accMonitor01'),
      });
      expect(okActivate.statusCode).toBe(200);
      expect(okActivate.json().data.status).toBe('ACTIVE');
      expect(mockTeacherService.activateInactiveTeacher).toHaveBeenCalledWith(
        { accountId: 'accMonitor01', role: 'monitor', monitorProfileId: 'monProf00001' },
        'tchInactive1',
        expect.any(String)
      );

      mockTeacherService.deleteInactiveTeacher.mockResolvedValueOnce(undefined);
      const okDelete = await app.inject({
        method: 'DELETE',
        url: '/api/dream/v1/staff/teachers/tchInactive1/inactive',
        headers: authHeaders('accAdmin0001'),
      });
      expect(okDelete.statusCode).toBe(200);
      expect(okDelete.json().data).toEqual({ deleted: true });
      expect(mockTeacherService.deleteInactiveTeacher).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: 'accAdmin0001', role: 'admin' }),
        'tchInactive1',
        expect.any(String)
      );
    });

    it('PATCH /monitor/teachers/:id blocks HANDOVER_FROZEN monitor with 403 MONITOR_HANDOVER_FROZEN', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/monitor/teachers/tchProf00001',
        headers: authHeaders('accFrozenMon'),
        payload: { displayName: 'Blocked Update' },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe('MONITOR_HANDOVER_FROZEN');
      expect(mockTeacherService.updateProfile).not.toHaveBeenCalled();
    });

    it('GET/PUT /monitor/teachers/:id/weekly-template handles ownership, frozen monitor, and confirmConflicts forwarding across roles', async () => {
      const slotsByDay = {
        '1': ['09:00', '09:30'],
        '2': [],
        '3': [],
        '4': [],
        '5': [],
        '6': [],
        '7': [],
      };

      // 1. GET works for owning monitor
      mockTeacherService.getWeeklyTemplateRecord.mockResolvedValueOnce({
        id: 'tpl000000001',
        teacherProfileId: 'tchProf00001',
        slotsByDay,
        version: 1,
        updatedBy: 'accMonitor01',
        createdAt: new Date('2026-12-01T00:00:00Z'),
        updatedAt: new Date('2026-12-01T00:00:00Z'),
      });
      const getOk = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/monitor/teachers/tchProf00001/weekly-template',
        headers: authHeaders('accMonitor01'),
      });
      expect(getOk.statusCode).toBe(200);
      expect(mockTeacherService.assertMonitorOwnsTeacher).toHaveBeenCalledWith(
        'monProf00001',
        'tchProf00001'
      );

      // 2. GET blocks cross-monitor
      mockTeacherService.assertMonitorOwnsTeacher.mockRejectedValueOnce(
        new ApiError('Cannot modify a teacher not assigned to your monitor profile', 403, 'FORBIDDEN')
      );
      const getCross = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/monitor/teachers/tchProf00099/weekly-template',
        headers: authHeaders('accMonitor01'),
      });
      expect(getCross.statusCode).toBe(403);

      // 3. PUT blocks frozen monitor
      const putFrozen = await app.inject({
        method: 'PUT',
        url: '/api/dream/v1/monitor/teachers/tchProf00001/weekly-template',
        headers: authHeaders('accFrozenMon'),
        payload: { slotsByDay, expectedVersion: 1 },
      });
      expect(putFrozen.statusCode).toBe(403);
      expect(putFrozen.json().code).toBe('MONITOR_HANDOVER_FROZEN');

      // 4. PUT blocks cross-monitor
      mockTeacherService.assertMonitorOwnsTeacher.mockRejectedValueOnce(
        new ApiError('Cannot modify a teacher not assigned to your monitor profile', 403, 'FORBIDDEN')
      );
      const putCross = await app.inject({
        method: 'PUT',
        url: '/api/dream/v1/monitor/teachers/tchProf00099/weekly-template',
        headers: authHeaders('accMonitor01'),
        payload: { slotsByDay, expectedVersion: 1 },
      });
      expect(putCross.statusCode).toBe(403);

      // 5. PUT forwards confirmConflicts on monitor, admin, and teacher routes
      const savedTpl = {
        id: 'tpl000000001',
        teacherProfileId: 'tchProf00001',
        slotsByDay,
        version: 2,
        updatedBy: 'accMonitor01',
        createdAt: new Date('2026-12-01T00:00:00Z'),
        updatedAt: new Date('2026-12-07T00:00:00Z'),
      };
      mockTeacherService.updateWeeklyTemplate.mockResolvedValue(savedTpl);

      const monitorPut = await app.inject({
        method: 'PUT',
        url: '/api/dream/v1/monitor/teachers/tchProf00001/weekly-template',
        headers: authHeaders('accMonitor01'),
        payload: { slotsByDay, expectedVersion: 1, confirmConflicts: true },
      });
      expect(monitorPut.statusCode).toBe(200);
      expect(mockTeacherService.updateWeeklyTemplate).toHaveBeenLastCalledWith(
        'accMonitor01',
        'tchProf00001',
        slotsByDay,
        1,
        expect.any(String),
        { confirmConflicts: true }
      );

      const adminPut = await app.inject({
        method: 'PUT',
        url: '/api/dream/v1/admin/teachers/tchProf00001/weekly-template',
        headers: authHeaders('accAdmin0001'),
        payload: { slotsByDay, expectedVersion: 1, confirmConflicts: true },
      });
      expect(adminPut.statusCode).toBe(200);
      expect(mockTeacherService.updateWeeklyTemplate).toHaveBeenLastCalledWith(
        'accAdmin0001',
        'tchProf00001',
        slotsByDay,
        1,
        expect.any(String),
        { confirmConflicts: true }
      );

      const teacherPut = await app.inject({
        method: 'PUT',
        url: '/api/dream/v1/teacher/me/weekly-template',
        headers: authHeaders('accTeacher01'),
        payload: { slotsByDay, expectedVersion: 1, confirmConflicts: true },
      });
      expect(teacherPut.statusCode).toBe(200);
      expect(mockTeacherService.updateWeeklyTemplate).toHaveBeenLastCalledWith(
        'accTeacher01',
        'tchProf00001',
        slotsByDay,
        1,
        expect.any(String),
        { confirmConflicts: true }
      );
    });
  });

  describe('M1B-Icons Price Tier Catalog & Permanent Master Admin Governance Matrix', () => {
    const catalogRows = [
      {
        id: 'prtDev000016',
        points: 16,
        icon: '🍬',
        labelZh: '16积分',
        labelEn: '16 Pts',
        status: 'ACTIVE' as const,
        createdBy: null,
        createdAt: new Date('2026-12-29T00:00:00.000Z'),
        updatedAt: new Date('2026-12-29T00:00:00.000Z'),
        deletedAt: null,
      },
      {
        id: 'prtDev000018',
        points: 18,
        icon: '🍭',
        labelZh: '18积分',
        labelEn: '18 Pts',
        status: 'ACTIVE' as const,
        createdBy: null,
        createdAt: new Date('2026-12-29T00:00:00.000Z'),
        updatedAt: new Date('2026-12-29T00:00:00.000Z'),
        deletedAt: null,
      },
    ];

    it('GET /price-tiers/catalog returns 200 with icon for admin, normal admin, monitor, and parent, and 403 for pure teacher', async () => {
      for (const accountId of ['accAdmin0001', 'accNormalAdm', 'accMonitor01', 'accParent001']) {
        mockPriceTierService.listCatalog.mockResolvedValueOnce(catalogRows);
        const res = await app.inject({
          method: 'GET',
          url: '/api/dream/v1/price-tiers/catalog',
          headers: authHeaders(accountId),
        });
        expect(res.statusCode).toBe(200);
        const data = res.json().data;
        expect(data).toHaveLength(2);
        expect(data.map((row: { points: number }) => row.points)).toEqual([16, 18]);
        expect(data.map((row: { icon: string }) => row.icon)).toEqual(['🍬', '🍭']);
      }

      const teacherRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/price-tiers/catalog',
        headers: authHeaders('accTeacher01'),
      });
      expect(teacherRes.statusCode).toBe(403);
      expect(teacherRes.json().code).toBe('FORBIDDEN');
    });

    it('blocks normal admin with 403 PERMANENT_MASTER_ADMIN_REQUIRED on all /admin/price-tiers* and /admin/teachers/:id/price/* routes', async () => {
      const checks = [
        { method: 'GET' as const, url: '/api/dream/v1/admin/price-tiers' },
        {
          method: 'POST' as const,
          url: '/api/dream/v1/admin/price-tiers',
          payload: { points: 30, icon: '🍮', labelZh: '30积分', labelEn: '30 Pts' },
        },
        {
          method: 'PATCH' as const,
          url: '/api/dream/v1/admin/price-tiers/prtDev000016/status',
          payload: { status: 'DISABLED' },
        },
        { method: 'DELETE' as const, url: '/api/dream/v1/admin/price-tiers/prtDev000016' },
        {
          method: 'PUT' as const,
          url: '/api/dream/v1/admin/teachers/tchProf00001/price/immediate',
          payload: { priceTierId: 'prtDev000018', reason: 'Try override' },
        },
        {
          method: 'POST' as const,
          url: '/api/dream/v1/admin/teachers/tchProf00001/price/schedule',
          payload: { priceTierId: 'prtDev000018', reason: 'Try schedule' },
        },
        {
          method: 'DELETE' as const,
          url: '/api/dream/v1/admin/teachers/tchProf00001/price/schedule',
        },
      ];

      for (const req of checks) {
        const res = await app.inject({
          method: req.method,
          url: req.url,
          headers: authHeaders('accNormalAdm'),
          ...(req.payload !== undefined ? { payload: req.payload } : {}),
        });
        expect(res.statusCode).toBe(403);
        expect(res.json().code).toBe('PERMANENT_MASTER_ADMIN_REQUIRED');
      }

      expect(mockPriceTierService.listAll).not.toHaveBeenCalled();
      expect(mockPriceTierService.createTier).not.toHaveBeenCalled();
      expect(mockPriceTierService.toggleStatus).not.toHaveBeenCalled();
      expect(mockPriceTierService.softDeleteUnusedTier).not.toHaveBeenCalled();
      expect(mockTeacherService.updateImmediatePrice).not.toHaveBeenCalled();
      expect(mockTeacherService.scheduleNextCyclePrice).not.toHaveBeenCalled();
      expect(mockTeacherService.cancelScheduledPrice).not.toHaveBeenCalled();
    });

    it('allows permanent master admin on GET/POST /admin/price-tiers (with icon) and PUT /admin/teachers/:id/price/immediate', async () => {
      mockPriceTierService.listAll.mockResolvedValueOnce(catalogRows);
      const listRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/price-tiers',
        headers: authHeaders('accAdmin0001'),
      });
      expect(listRes.statusCode).toBe(200);
      expect(listRes.json().data[0].icon).toBe('🍬');

      mockPriceTierService.createTier.mockResolvedValueOnce({
        id: 'prtDev000030',
        points: 30,
        icon: '🍮',
        labelZh: '30积分',
        labelEn: '30 Pts',
        status: 'ACTIVE',
        createdBy: 'accAdmin0001',
        createdAt: new Date('2026-12-29T00:00:00.000Z'),
        updatedAt: new Date('2026-12-29T00:00:00.000Z'),
        deletedAt: null,
      });
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/admin/price-tiers',
        headers: authHeaders('accAdmin0001'),
        payload: { points: 30, icon: '🍮', labelZh: '30积分', labelEn: '30 Pts' },
      });
      expect(createRes.statusCode).toBe(201);
      expect(createRes.json().data.icon).toBe('🍮');

      mockTeacherService.updateImmediatePrice.mockResolvedValueOnce({
        id: 'tchProf00001',
        currentPriceTierId: 'prtDev000018',
      } as never);
      const immediateRes = await app.inject({
        method: 'PUT',
        url: '/api/dream/v1/admin/teachers/tchProf00001/price/immediate',
        headers: authHeaders('accAdmin0001'),
        payload: { priceTierId: 'prtDev000018', reason: 'Tier adjustment' },
      });
      expect(immediateRes.statusCode).toBe(200);
      expect(mockTeacherService.updateImmediatePrice).toHaveBeenCalledWith(
        'accAdmin0001',
        'tchProf00001',
        'prtDev000018',
        'Tier adjustment',
        expect.any(String)
      );
    });

    it('forwards currentPriceTierId on INACTIVE teacher edit and propagates 403 TEACHER_PRICE_CHANGE_REQUIRES_PERMANENT_ADMIN for active teachers', async () => {
      mockTeacherService.updateProfile.mockResolvedValueOnce({
        id: 'tchInactive1',
        status: 'INACTIVE',
        accountId: 'accTeacher99',
        currentPriceTierId: 'prtDev000018',
      } as never);
      const monitorDraftRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/monitor/teachers/tchInactive1',
        headers: authHeaders('accMonitor01'),
        payload: { currentPriceTierId: 'prtDev000018' },
      });
      expect(monitorDraftRes.statusCode).toBe(200);
      expect(mockTeacherService.updateProfile).toHaveBeenCalledWith(
        'accMonitor01',
        'tchInactive1',
        { currentPriceTierId: 'prtDev000018' },
        expect.any(String)
      );

      mockTeacherService.updateProfile.mockRejectedValueOnce(
        new ApiError(
          'Changing price tier of a bound teacher requires permanent master admin',
          403,
          'TEACHER_PRICE_CHANGE_REQUIRES_PERMANENT_ADMIN'
        )
      );
      const monitorBoundRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/monitor/teachers/tchProf00001',
        headers: authHeaders('accMonitor01'),
        payload: { currentPriceTierId: 'prtDev000018' },
      });
      expect(monitorBoundRes.statusCode).toBe(403);
      expect(monitorBoundRes.json().code).toBe('TEACHER_PRICE_CHANGE_REQUIRES_PERMANENT_ADMIN');

      mockTeacherService.updateProfile.mockRejectedValueOnce(
        new ApiError(
          'Changing price tier of a bound teacher requires permanent master admin',
          403,
          'TEACHER_PRICE_CHANGE_REQUIRES_PERMANENT_ADMIN'
        )
      );
      const normalAdminBoundRes = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/admin/teachers/tchProf00001',
        headers: authHeaders('accNormalAdm'),
        payload: { currentPriceTierId: 'prtDev000018' },
      });
      expect(normalAdminBoundRes.statusCode).toBe(403);
      expect(normalAdminBoundRes.json().code).toBe('TEACHER_PRICE_CHANGE_REQUIRES_PERMANENT_ADMIN');
    });
  });

  describe('UI-T2 single-entity teacher detail routes', () => {
    it('GET /admin/teachers/:id requires admin role, masks email for normal admin, and returns 404 when missing', async () => {
      const monitorRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/teachers/tchProf00001',
        headers: authHeaders('accMonitor01'),
      });
      expect(monitorRes.statusCode).toBe(403);

      const parentRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/teachers/tchProf00001',
        headers: authHeaders('accParent001'),
      });
      expect(parentRes.statusCode).toBe(403);

      mockTeacherService.getAdminTeacherById.mockResolvedValueOnce({
        id: 'tchProf00001',
        displayName: 'Teacher A',
        emailMasked: 'te***@example.com',
        emailPlaintext: 'teacher@example.com',
        photoKey: null,
        videoKey: null,
        galleryPhotos: [],
        pendingPriceSchedule: null,
      } as never);

      const normalAdminRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/teachers/tchProf00001',
        headers: authHeaders('accNormalAdm'),
      });
      expect(normalAdminRes.statusCode).toBe(200);
      expect(normalAdminRes.json().data.emailPlaintext).toBeNull();
      expect(normalAdminRes.json().data.emailMasked).toBe('te***@example.com');

      mockTeacherService.getAdminTeacherById.mockResolvedValueOnce({
        id: 'tchProf00001',
        displayName: 'Teacher A',
        emailMasked: 'te***@example.com',
        emailPlaintext: 'teacher@example.com',
        photoKey: null,
        videoKey: null,
        galleryPhotos: [],
        pendingPriceSchedule: null,
      } as never);

      const masterAdminRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/teachers/tchProf00001',
        headers: authHeaders('accAdmin0001'),
      });
      expect(masterAdminRes.statusCode).toBe(200);
      expect(masterAdminRes.json().data.emailPlaintext).toBe('teacher@example.com');

      mockTeacherService.getAdminTeacherById.mockRejectedValueOnce(
        new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND')
      );
      const notFoundRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/admin/teachers/tchMissing01',
        headers: authHeaders('accAdmin0001'),
      });
      expect(notFoundRes.statusCode).toBe(404);
      expect(notFoundRes.json().code).toBe('TEACHER_NOT_FOUND');
    });

    it('GET /monitor/teachers/:id requires monitor role, returns owned teacher, 403 for non-owner, and 404 when missing', async () => {
      const parentRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/monitor/teachers/tchProf00001',
        headers: authHeaders('accParent001'),
      });
      expect(parentRes.statusCode).toBe(403);

      const teacherRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/monitor/teachers/tchProf00001',
        headers: authHeaders('accTeacher01'),
      });
      expect(teacherRes.statusCode).toBe(403);

      mockTeacherService.getMonitorTeacherById.mockResolvedValueOnce({
        id: 'tchProf00001',
        displayName: 'Teacher A',
        emailMasked: 'te***@example.com',
        photoKey: null,
        videoKey: null,
        galleryPhotos: [],
      } as never);

      const okRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/monitor/teachers/tchProf00001',
        headers: authHeaders('accMonitor01'),
      });
      expect(okRes.statusCode).toBe(200);
      expect(okRes.json().data.id).toBe('tchProf00001');
      expect(okRes.json().data.emailPlaintext).toBeUndefined();

      mockTeacherService.getMonitorTeacherById.mockRejectedValueOnce(
        new ApiError('Cannot access a teacher not assigned to your monitor profile', 403, 'FORBIDDEN')
      );
      const forbiddenRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/monitor/teachers/tchOther0001',
        headers: authHeaders('accMonitor01'),
      });
      expect(forbiddenRes.statusCode).toBe(403);
      expect(forbiddenRes.json().code).toBe('FORBIDDEN');

      mockTeacherService.getMonitorTeacherById.mockRejectedValueOnce(
        new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND')
      );
      const notFoundRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/monitor/teachers/tchMissing01',
        headers: authHeaders('accMonitor01'),
      });
      expect(notFoundRes.statusCode).toBe(404);
      expect(notFoundRes.json().code).toBe('TEACHER_NOT_FOUND');
    });
  });
});
