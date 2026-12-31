/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';
process.env.DB_URL = process.env.DB_URL || 'postgresql://localhost:5432/dream_test';
process.env.SECRET_MASTER_KEY =
  process.env.SECRET_MASTER_KEY || 'unit-test-master-key-32-chars!!';

import {
  AdminAccountMapper,
  AuditLogMapper,
  ClassDissolveWorkflow,
  ClassLifecycleGuardPort,
  ClassMapper,
  ClassOrderLockAdapter,
  ClassStudentMapper,
  CourseOrderMapper,
  CourseOrderService,
  CreditDeductionService,
  EntityStateLogMapper,
  IdentityContextService,
  MonitorProfileMapper,
  NotificationCenterService,
  RoleResolutionSnapshot,
  SubstitutionTicketMapper,
  TeacherScheduleQueryPort,
  TimeslotMapper,
} from '@topeetop/dream-core';
import { buildApp } from '../../src/app.js';
import { AdminAccountPortAdapter } from '../../src/adapters/adminAccount.adapter.js';
import { OrderTeacherPricingAdapter } from '../../src/adapters/orderTeacherPricing.adapter.js';
import { resetConfigCache } from '../../src/config/env.config.js';
import {
  resetIdentityContextService,
  setActiveAccountLookup,
  resetActiveAccountLookup,
} from '../../src/middlewares/auth.middleware.js';

describe('Composition Root Wiring & Order/Workflow Adapters', () => {
  afterEach(() => {
    resetActiveAccountLookup();
    jest.restoreAllMocks();
    resetIdentityContextService();
    resetConfigCache();
  });

  it('OrderTeacherPricingAdapter maps AttendanceTeacherPricingAdapter output to OrderTeacherPricingPort', async () => {
    const mockScheduleQueryPort: jest.Mocked<TeacherScheduleQueryPort> = {
      getScheduleContext: jest.fn(),
    };

    mockScheduleQueryPort.getScheduleContext.mockResolvedValueOnce({
      teacherId: 'tch_1',
      monitorProfileId: 'mon_1',
      status: 'ACTIVE',
      resignationDate: null,
      currentPriceTierId: 'tier_1',
      currentPricePoints: 24,
      pendingPriceSchedule: {
        toPriceTierId: 'tier_2',
        toPricePoints: 30,
        effectiveDate: '2026-12-15',
      },
      weeklyTemplate: { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] },
    });

    const adapter = new OrderTeacherPricingAdapter({
      teacherScheduleQueryPort: mockScheduleQueryPort,
    });

    const beforeEffective = await adapter.getEffectiveTierOnDate('tch_1', '2026-12-10');
    expect(beforeEffective).toEqual({ tierId: 'tier_1', points: 24 });

    mockScheduleQueryPort.getScheduleContext.mockResolvedValueOnce({
      teacherId: 'tch_1',
      monitorProfileId: 'mon_1',
      status: 'ACTIVE',
      resignationDate: null,
      currentPriceTierId: null,
      currentPricePoints: null,
      pendingPriceSchedule: null,
      weeklyTemplate: { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] },
    });

    const missingTier = await adapter.getEffectiveTierOnDate('tch_1', '2026-12-10');
    expect(missingTier).toBeNull();
  });

  it('AdminAccountPortAdapter resolves permanent master admin accountId', async () => {
    const mockAdminMapper = {
      findPermanentPrimaryActive: jest.fn(),
    } as unknown as jest.Mocked<AdminAccountMapper>;

    mockAdminMapper.findPermanentPrimaryActive.mockResolvedValueOnce({
      id: 'adm_master',
      accountId: 'acc_master_1',
      displayName: 'Master Admin',
      status: 'ACTIVE',
      isPermanentPrimary: true,
    });

    const adapter = new AdminAccountPortAdapter({ adminAccountMapper: mockAdminMapper });
    await expect(adapter.getPermanentMasterAdminAccountId()).resolves.toBe('acc_master_1');

    mockAdminMapper.findPermanentPrimaryActive.mockResolvedValueOnce(null);
    await expect(adapter.getPermanentMasterAdminAccountId()).rejects.toMatchObject({
      statusCode: 500,
      errorCode: 'INTERNAL_ERROR',
    });
  });

  it('buildApp wires ClassOrderLockAdapter into CourseOrderService and cross-entity deps into ClassDissolveWorkflow', async () => {
    setActiveAccountLookup(async (id) => ({
      id,
      email: 'admin@topee.top',
      nickname: null,
      emailConfirmedAt: new Date('2026-01-01T00:00:00.000Z'),
      bannedUntil: null,
      lockedUntil: null,
      deletedAt: null,
      accountStatus: 'ACTIVE',
    }));

    const lockForOrderSpy = jest.spyOn(ClassOrderLockAdapter.prototype, 'lockForOrder');
    jest
      .spyOn(CourseOrderService.prototype as unknown as { runTx: (fn: unknown) => Promise<unknown> }, 'runTx')
      .mockImplementation(async (fn: unknown) => (fn as (c: unknown) => Promise<unknown>)({}));
    jest
      .spyOn(ClassDissolveWorkflow.prototype as unknown as { runTx: (fn: unknown) => Promise<unknown> }, 'runTx')
      .mockImplementation(async (fn: unknown) => (fn as (c: unknown) => Promise<unknown>)({}));
    const deductForGroupDissolveSpy = jest
      .spyOn(CreditDeductionService.prototype, 'deductForGroupDissolve')
      .mockResolvedValueOnce(null);

    const mockIdentityService = {
      resolveRolesFromCache: jest.fn(),
    } as unknown as jest.Mocked<IdentityContextService>;
    const adminSnapshot: RoleResolutionSnapshot = {
      accountId: 'acc_admin_1',
      primaryRole: 'admin',
      effectiveRoles: ['admin'],
      adminAccount: { id: 'adm_1', displayName: 'Admin', isPermanentPrimary: true },
      monitorProfile: null,
      teacherProfile: null,
    };
    mockIdentityService.resolveRolesFromCache.mockResolvedValue(adminSnapshot);

    const mockClassMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'cls_00000001',
        monitorProfileId: 'mon_00000001',
        status: 'ACTIVE',
      }),
      findByIdForUpdate: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'cls_00000001',
          className: 'Class A',
          monitorProfileId: 'mon_00000001',
          status: 'ACTIVE',
          hasEverOrdered: true,
        }),
      markDissolvedEarly: jest.fn().mockResolvedValueOnce({
        id: 'cls_00000001',
        status: 'DISSOLVED_EARLY',
        dissolveReason: 'OTHER_OBJECTIVE_REASON',
        dissolveDisposition: 'REFUND_CLOSE',
        dissolveRemark: 'Low enrollment',
      }),
    } as unknown as ClassMapper;
    const mockCourseOrderMapper = {
      cancelPendingGroupByClass: jest.fn().mockResolvedValueOnce([]),
    } as unknown as CourseOrderMapper;
    const mockMonitorMapper = {} as unknown as MonitorProfileMapper;
    const mockClassLifecycleGuardPort: ClassLifecycleGuardPort = {
      isReady: () => true,
      assertCanArchive: jest.fn().mockResolvedValue(undefined),
      assertCanArchiveOrDissolve: jest.fn().mockResolvedValue(undefined),
      hasActiveScheduledLessons: jest.fn().mockResolvedValue(false),
    };

    jest
      .spyOn(ClassStudentMapper.prototype, 'archiveActiveMembersByClass')
      .mockResolvedValueOnce([]);
    jest.spyOn(AuditLogMapper.prototype, 'append').mockResolvedValueOnce({} as never);
    jest
      .spyOn(TimeslotMapper.prototype, 'countStartedUnsettledByClass')
      .mockResolvedValueOnce(0);
    jest.spyOn(TimeslotMapper.prototype, 'listScheduledByClass').mockResolvedValueOnce([]);
    jest
      .spyOn(SubstitutionTicketMapper.prototype, 'listActiveByClassForUpdate')
      .mockResolvedValueOnce([]);
    jest.spyOn(NotificationCenterService.prototype, 'isReady').mockReturnValue(false);
    jest.spyOn(EntityStateLogMapper.prototype, 'append').mockResolvedValueOnce({} as never);

    const app = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      enableCompression: false,
      identityService: mockIdentityService,
      classMapper: mockClassMapper,
      courseOrderMapper: mockCourseOrderMapper,
      monitorProfileMapper: mockMonitorMapper,
      classLifecycleGuardPort: mockClassLifecycleGuardPort,
    });

    try {
      await app.ready();

      // 1. Group order route reaches wired ClassOrderLockAdapter (404 CLASS_NOT_FOUND, NOT 503 GUARD_NOT_READY)
      const groupRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/orders',
        headers: {
          authorization: 'Bearer mock-admin-token',
          'x-account-id': 'acc_admin_1',
          'x-roles': 'admin',
        },
        payload: {
          classId: 'cls_missing1',
          lessonCount: 8,
          receivedPoints: 160,
          proofKeys: [],
        },
      });
      expect(groupRes.statusCode).toBe(404);
      expect(groupRes.json().code).toBe('CLASS_NOT_FOUND');
      expect(lockForOrderSpy).toHaveBeenCalledTimes(1);

      // 2. Class dissolve route invokes ClassDissolveWorkflow wired with courseOrderMapper & creditDeductionService
      const dissolveRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/classes/cls_00000001/dissolve',
        headers: {
          authorization: 'Bearer mock-admin-token',
          'x-account-id': 'acc_admin_1',
          'x-roles': 'admin',
        },
        payload: {
          dissolveReason: 'OTHER_OBJECTIVE_REASON',
          dissolveDisposition: 'REFUND_CLOSE',
          dissolveRemark: 'Low enrollment',
        },
      });
      expect(dissolveRes.statusCode).toBe(200);
      expect(mockCourseOrderMapper.cancelPendingGroupByClass).toHaveBeenCalledWith(
        'cls_00000001',
        'CLASS_DISSOLVE',
        expect.anything()
      );
      expect(deductForGroupDissolveSpy).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          classId: 'cls_00000001',
          sourceTag: 'DISSOLVE_REFUND',
        })
      );
    } finally {
      await app.close();
    }
  });
});
