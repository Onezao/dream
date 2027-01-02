/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  CourseOrderItemMapper,
  CourseOrderMapper,
  CourseOrderProofMapper,
  CourseOrderService,
  CreditDeductionOrderSliceMapper,
  CreditDeductionService,
  EntityStateLogMapper,
  IdentityContextService,
  MonitorProfileMapper,
  StudentProfileMapper,
  TeacherSlotOccupancyMapper,
  TimeslotMapper,
  type CourseOrderRecord,
  type CreditDeductionRecord,
  type RoleResolutionSnapshot,
  type TeacherSlotOccupancyRecord,
  type TimeslotRecord,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import {
  resetIdentityContextService,
  setActiveAccountLookup,
  resetActiveAccountLookup,
} from '../src/middlewares/auth.middleware.js';

function createSampleOrder(overrides: Partial<CourseOrderRecord> = {}): CourseOrderRecord {
  const now = new Date('2026-12-01T10:00:00.000Z');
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
    forceSubmitReason: 'Internal promo adjustment',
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
    ...overrides,
  };
}

function createSampleHold(
  overrides: Partial<TeacherSlotOccupancyRecord> = {}
): TeacherSlotOccupancyRecord {
  const start = new Date('2026-12-08T01:00:00.000Z');
  return {
    id: 'occ_00000001',
    teacherId: 'tch_00000001',
    lessonDate: '2026-12-08',
    slotStartAt: '09:30',
    slotEndAt: '10:00',
    lessonStartAt: start,
    lessonEndAt: new Date('2026-12-08T01:30:00.000Z'),
    occupancyKind: 'RENEWAL_HOLD',
    timeslotId: null,
    renewalOrderId: 'ord_00000001',
    holdStudentProfileId: 'stu_00000001',
    holdClassId: null,
    createdAt: start,
    updatedAt: start,
    ...overrides,
  };
}

function createSampleDeduction(
  overrides: Partial<CreditDeductionRecord> = {}
): CreditDeductionRecord {
  const now = new Date('2026-12-01T10:00:00.000Z');
  return {
    id: 'ded_00000001',
    deductionKind: 'ONE_ON_ONE_MANUAL',
    studentProfileId: 'stu_00000001',
    classId: null,
    sourceTag: null,
    totalLessons: 2,
    totalPoints: 36,
    financeRemark: 'Offline WeChat refund',
    detailJson: [],
    operatorAccountId: 'acc_admin_1',
    isAdminFallback: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('M2 Orders & Deductions HTTP API (dream-backend)', () => {
  const originalEnv = { ...process.env };
  let app: FastifyInstance;
  let mockIdentityService: jest.Mocked<IdentityContextService>;
  let mockCourseOrderService: jest.Mocked<
    Pick<
      CourseOrderService,
      | 'createOneOnOneOrder'
      | 'createGroupOrder'
      | 'addOrderProofs'
      | 'confirmPayment'
      | 'updateAutoRenewalOrder'
      | 'cancelOrder'
      | 'handleParentRenewalAction'
      | 'reallocateCredits'
      | 'searchStudentCandidates'
      | 'getStudentOrderVerificationSummary'
      | 'getOrderEditPermissions'
      | 'canViewOrder'
      | 'deleteOrderProof'
      | 'listReverseReallocationCandidates'
    >
  >;
  let mockCreditDeductionService: jest.Mocked<
    Pick<
      CreditDeductionService,
      | 'previewOrderDeduction'
      | 'createManualDeduction'
      | 'syncDeductions'
      | 'getDeductionDetail'
    >
  >;
  let mockCourseOrderMapper: jest.Mocked<
    Pick<
      CourseOrderMapper,
      | 'listByFilter'
      | 'listPageByFilter'
      | 'findById'
      | 'listByHolderOrTeacherMonitor'
      | 'listPageByHolderOrTeacherMonitor'
      | 'countPendingByFilter'
      | 'countPendingByHolderOrTeacherMonitor'
    >
  >;
  let mockCourseOrderItemMapper: jest.Mocked<Pick<CourseOrderItemMapper, 'listByOrderId'>>;
  let mockCourseOrderProofMapper: jest.Mocked<Pick<CourseOrderProofMapper, 'listByOrderId'>>;
  let mockTimeslotMapper: jest.Mocked<Pick<TimeslotMapper, 'listByOrderId'>>;
  let mockEntityStateLogMapper: jest.Mocked<Pick<EntityStateLogMapper, 'listByEntity'>>;
  let mockDeductionSliceMapper: jest.Mocked<
    Pick<CreditDeductionOrderSliceMapper, 'listDetailedByOrderId'>
  >;
  let mockTeacherSlotOccupancyMapper: jest.Mocked<
    Pick<TeacherSlotOccupancyMapper, 'listActiveHoldsByOrderId'>
  >;
  let mockMonitorProfileMapper: jest.Mocked<Pick<MonitorProfileMapper, 'findByAccountId'>>;
  let mockStudentProfileMapper: jest.Mocked<Pick<StudentProfileMapper, 'findById' | 'findByIds'>>;

  beforeAll(async () => {
    process.env.CONFIG_PATH = '/dev/null';
    process.env.DB_URL = 'postgresql://user:pass@localhost:5432/dream_test';
    process.env.SECRET_MASTER_KEY = 'unit-test-master-key-32-chars!!';
    resetConfigCache();

    mockIdentityService = {
      resolveRolesFromCache: jest.fn(async (accountId: string): Promise<RoleResolutionSnapshot> => {
        if (accountId === 'acc_admin_master') {
          return {
            accountId,
            primaryRole: 'admin',
            effectiveRoles: ['admin'],
            adminAccount: { id: 'adm_1', displayName: 'Master', isPermanentPrimary: true },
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
            monitorProfile: { id: 'mon_1', displayName: 'Leo', status: 'ACTIVE' },
            teacherProfile: null,
          };
        }
        if (accountId === 'acc_tch_1') {
          return {
            accountId,
            primaryRole: 'teacher',
            effectiveRoles: ['teacher'],
            adminAccount: null,
            monitorProfile: null,
            teacherProfile: { id: 'tch_1', displayName: 'Teacher A', status: 'ACTIVE' },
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
      }),
      resolveContext: jest.fn(),
    } as unknown as jest.Mocked<IdentityContextService>;

    mockCourseOrderService = {
      createOneOnOneOrder: jest.fn(),
      createGroupOrder: jest.fn(),
      addOrderProofs: jest.fn(),
      confirmPayment: jest.fn(),
      updateAutoRenewalOrder: jest.fn(),
      cancelOrder: jest.fn(),
      handleParentRenewalAction: jest.fn(),
      reallocateCredits: jest.fn(),
      searchStudentCandidates: jest.fn(),
      getStudentOrderVerificationSummary: jest.fn(),
      getOrderEditPermissions: jest.fn(),
      canViewOrder: jest.fn(),
      deleteOrderProof: jest.fn(),
      listReverseReallocationCandidates: jest.fn(),
    };

    mockCreditDeductionService = {
      previewOrderDeduction: jest.fn(),
      createManualDeduction: jest.fn(),
      syncDeductions: jest.fn(),
      getDeductionDetail: jest.fn(),
    };

    mockCourseOrderMapper = {
      listByFilter: jest.fn(),
      listPageByFilter: jest.fn(),
      findById: jest.fn(),
      listByHolderOrTeacherMonitor: jest.fn(),
      listPageByHolderOrTeacherMonitor: jest.fn(),
      countPendingByFilter: jest.fn(),
      countPendingByHolderOrTeacherMonitor: jest.fn(),
    };
    mockCourseOrderItemMapper = { listByOrderId: jest.fn().mockResolvedValue([]) };
    mockCourseOrderProofMapper = { listByOrderId: jest.fn().mockResolvedValue([]) };
    mockTimeslotMapper = { listByOrderId: jest.fn().mockResolvedValue([]) };
    mockEntityStateLogMapper = { listByEntity: jest.fn().mockResolvedValue([]) };
    mockDeductionSliceMapper = { listDetailedByOrderId: jest.fn().mockResolvedValue([]) };
    mockTeacherSlotOccupancyMapper = {
      listActiveHoldsByOrderId: jest.fn().mockResolvedValue([]),
    };
    mockMonitorProfileMapper = { findByAccountId: jest.fn().mockResolvedValue(null) };
    mockStudentProfileMapper = {
      findById: jest.fn().mockResolvedValue(null),
      findByIds: jest.fn().mockResolvedValue(new Map()),
    };

    app = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      identityService: mockIdentityService,
      courseOrderService: mockCourseOrderService as unknown as CourseOrderService,
      creditDeductionService: mockCreditDeductionService as unknown as CreditDeductionService,
      courseOrderMapper: mockCourseOrderMapper as unknown as CourseOrderMapper,
      courseOrderItemMapper: mockCourseOrderItemMapper as unknown as CourseOrderItemMapper,
      courseOrderProofMapper: mockCourseOrderProofMapper as unknown as CourseOrderProofMapper,
      timeslotMapper: mockTimeslotMapper as unknown as TimeslotMapper,
      entityStateLogMapper: mockEntityStateLogMapper as unknown as EntityStateLogMapper,
      deductionSliceMapper:
        mockDeductionSliceMapper as unknown as CreditDeductionOrderSliceMapper,
      teacherSlotOccupancyMapper:
        mockTeacherSlotOccupancyMapper as unknown as TeacherSlotOccupancyMapper,
      monitorProfileMapper: mockMonitorProfileMapper as unknown as MonitorProfileMapper,
      studentProfileMapper: mockStudentProfileMapper as unknown as StudentProfileMapper,
    });
    await app.ready();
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
    mockCourseOrderItemMapper.listByOrderId.mockResolvedValue([]);
    mockCourseOrderProofMapper.listByOrderId.mockResolvedValue([]);
    mockTimeslotMapper.listByOrderId.mockResolvedValue([]);
    mockEntityStateLogMapper.listByEntity.mockResolvedValue([]);
    mockDeductionSliceMapper.listDetailedByOrderId.mockResolvedValue([]);
    mockTeacherSlotOccupancyMapper.listActiveHoldsByOrderId.mockResolvedValue([]);
    mockMonitorProfileMapper.findByAccountId.mockResolvedValue(null);
    mockStudentProfileMapper.findById.mockResolvedValue(null);
    mockStudentProfileMapper.findByIds.mockResolvedValue(new Map());
    mockCourseOrderService.canViewOrder.mockResolvedValue({
      canView: true,
      isReadOnlyCollaborator: false,
    });
    mockCourseOrderService.deleteOrderProof.mockResolvedValue(undefined);
    mockCourseOrderService.getOrderEditPermissions.mockResolvedValue({
      canEditBilling: false,
      canEditSchedule: false,
      canChangeTeacher: false,
    });
  });

  afterAll(async () => {
    resetActiveAccountLookup();
    await app.close();
    resetIdentityContextService();
    process.env = originalEnv;
    resetConfigCache();
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders',
    });
    expect(res.statusCode).toBe(401);
  });

  it('creates 1v1 and group orders for monitor/admin and blocks parent', async () => {
    const sample = createSampleOrder();
    mockCourseOrderService.createOneOnOneOrder.mockResolvedValue(sample);

    const res1v1 = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: {
        studentProfileId: 'stu_00000001',
        items: [{ priceTierId: 'tier_18', lessonCount: 8 }],
        receivedPoints: 144,
      },
    });
    expect(res1v1.statusCode).toBe(201);
    expect(mockCourseOrderService.createOneOnOneOrder).toHaveBeenCalledTimes(1);

    const groupSample = createSampleOrder({
      id: 'ord_grp_0001',
      orderKind: 'GROUP',
      studentProfileId: null,
      classId: 'cls_00000001',
    });
    mockCourseOrderService.createGroupOrder.mockResolvedValue(groupSample);

    const resGroup = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: {
        classId: 'cls_00000001',
        lessonCount: 8,
        receivedPoints: 240,
      },
    });
    expect(resGroup.statusCode).toBe(201);
    expect(mockCourseOrderService.createGroupOrder).toHaveBeenCalledTimes(1);

    const resParent = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
        'x-roles': 'parent',
      },
      payload: {
        studentProfileId: 'stu_00000001',
        items: [{ priceTierId: 'tier_18', lessonCount: 8 }],
        receivedPoints: 144,
      },
    });
    expect(resParent.statusCode).toBe(403);
  });

  it('enforces parent IDOR & strips forceSubmitReason on GET /orders and GET /orders/:id', async () => {
    const order = createSampleOrder({ forceSubmitReason: 'Secret reason' });
    mockCourseOrderMapper.listPageByFilter.mockResolvedValue({ items: [order], total: 1 });

    const resList = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders?orderKind=GROUP',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
        'x-roles': 'parent',
      },
    });
    expect(resList.statusCode).toBe(200);
    expect(mockCourseOrderMapper.listPageByFilter).toHaveBeenCalledWith(
      expect.objectContaining({
        orderKind: 'ONE_ON_ONE',
        parentAccountId: 'acc_parent_1',
      })
    );
    const bodyList = resList.json();
    expect(bodyList.data.items[0].forceSubmitReason).toBeNull();

    // Group order returns 404 for parent
    mockCourseOrderMapper.findById.mockResolvedValueOnce(
      createSampleOrder({ orderKind: 'GROUP', studentProfileId: null, classId: 'cls_1' })
    );
    const resGroupDetail = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/ord_grp_0001',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
        'x-roles': 'parent',
      },
    });
    expect(resGroupDetail.statusCode).toBe(404);

    // Other monitor gets 403
    mockCourseOrderMapper.findById.mockResolvedValueOnce(
      createSampleOrder({ holderAccountId: 'acc_mon_other' })
    );
    mockCourseOrderService.canViewOrder.mockResolvedValueOnce({
      canView: false,
      isReadOnlyCollaborator: false,
    });
    const resOtherMonitor = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/ord_00000001',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(resOtherMonitor.statusCode).toBe(403);
  });

  it('handles proof upload, confirm-payment, PATCH auto-renewal, cancel, and transfer', async () => {
    mockCourseOrderService.addOrderProofs.mockResolvedValue([
      {
        id: 'prf_1',
        orderId: 'ord_00000001',
        objectKey: 'private/dream/orders/proofs/a.webp',
        uploadedBy: 'acc_parent_1',
        uploaderRole: 'PARENT',
        createdAt: new Date(),
      },
    ]);
    const resProof = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders/ord_00000001/proof',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
        'x-roles': 'parent',
      },
      payload: { proofKeys: ['private/dream/orders/proofs/a.webp'] },
    });
    expect(resProof.statusCode).toBe(200);

    mockCourseOrderService.confirmPayment.mockResolvedValue({
      order: createSampleOrder({ status: 'PAID' }),
      timeslots: [],
      idempotent: false,
    });
    const resConfirm = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders/ord_00000001/confirm-payment',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(resConfirm.statusCode).toBe(200);
    expect(resConfirm.json().data.order.status).toBe('PAID');

    mockCourseOrderService.updateAutoRenewalOrder.mockResolvedValue(
      createSampleOrder({ editVersion: 1 })
    );
    const resPatch = await app.inject({
      method: 'PATCH',
      url: '/api/dream/v1/orders/ord_00000001',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: {
        expectedEditVersion: 0,
        lessonCount: 8,
        receivedPoints: 144,
        holdSlots: [{ weekday: 2, startSlot: 38 }],
      },
    });
    expect(resPatch.statusCode).toBe(200);

    mockCourseOrderService.cancelOrder.mockResolvedValue(
      createSampleOrder({ status: 'CANCELLED' })
    );
    const resCancel = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders/ord_00000001/cancel',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: { reason: 'Parent requested void', expectedEditVersion: 0 },
    });
    expect(resCancel.statusCode).toBe(200);

    mockCourseOrderService.reallocateCredits.mockResolvedValue({
      id: 'ral_00000001',
      fromStudentProfileId: 'stu_1',
      toStudentProfileId: 'stu_2',
      primaryHolderAccountId: 'acc_mon_1',
      totalLessons: 2,
      detailJson: [],
      remark: 'Sibling transfer',
      createdBy: 'acc_mon_1',
      createdAt: new Date(),
    });
    const resTransfer = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders/transfer',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: {
        fromStudentProfileId: 'stu_1',
        toStudentProfileId: 'stu_2',
        groups: [{ priceTierPoints: 18, extraPrepFeePoints: 0, lessonCount: 2 }],
        remark: 'Sibling transfer',
      },
    });
    expect(resTransfer.statusCode).toBe(201);
  });

  it('returns 410 CLIENT_UPGRADE_REQUIRED for legacy POST /orders/deductions/preview even with old payload', async () => {
    const resLegacy = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders/deductions/preview',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: { studentProfileId: 'stu_00000001' },
    });
    expect(resLegacy.statusCode).toBe(410);
    expect(resLegacy.json()).toEqual({
      error: {
        code: 'CLIENT_UPGRADE_REQUIRED',
        message: 'Please refresh the app to use order-scoped credit deduction preview',
      },
    });
    expect(mockCreditDeductionService.previewOrderDeduction).not.toHaveBeenCalled();
  });

  it('handles M2B order-scoped deduction preview, create, and sync', async () => {
    const previewPayload = {
      orderId: 'ord_00000001',
      holderAccountId: 'acc_mon_1',
      holderDisplayName: 'Leo',
      isOwnedByActor: true,
      requiresAdminFallbackProof: false,
      originalStudentProfileId: 'stu_00000001',
      originalStudentCanonicalName: 'AliceZ12',
      originalStudentStatus: 'ACTIVE',
      hasEverReallocated: false,
      availableModes: ['ORIGINAL_STUDENT'],
      distribution: {
        completedCount: 1,
        scheduledCount: 1,
        unscheduledRefundableCount: 4,
        reallocatedCount: 0,
        reallocatedUnscheduledCount: 0,
        deductedCount: 0,
        deductedPoints: 0,
        remainingEffectivePoints: 108,
      },
      otherOrdersFutureScheduledCount: 0,
      reallocatedHolders: [],
      lines: [
        {
          priceTierPoints: 18,
          extraPrepFeePoints: 0,
          refundableCount: 4,
          unitPoints: 18,
        },
      ],
      archivedReallocatedTargets: [],
      blockedReason: null,
    };
    mockCreditDeductionService.previewOrderDeduction.mockResolvedValue(previewPayload as never);

    const resPreview = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders/ord_00000001/deductions/preview',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(resPreview.statusCode).toBe(200);
    expect(resPreview.json().data.orderId).toBe('ord_00000001');
    expect(mockCreditDeductionService.previewOrderDeduction).toHaveBeenCalledWith(
      'ord_00000001',
      expect.objectContaining({
        accountId: 'acc_mon_1',
        role: 'MONITOR',
      })
    );

    mockCreditDeductionService.previewOrderDeduction.mockRejectedValueOnce(
      new ApiError('Not authorized to preview deduction for this order', 403, 'FORBIDDEN_NOT_HOLDER')
    );
    const resPreviewForbidden = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders/ord_00000001/deductions/preview',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(resPreviewForbidden.statusCode).toBe(403);

    const resOldCreate = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders/deductions',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_admin_master',
        'x-roles': 'admin',
      },
      payload: {
        studentProfileId: 'stu_00000001',
        groups: [
          { priceTierPoints: 18, extraPrepFeePoints: 0, holderId: 'acc_mon_1', lessonCount: 2 },
        ],
        financeRemark: 'Offline WeChat refund',
        confirmNickname: 'AliceZ12',
        confirmTotalLessons: 2,
        proofKeys: ['private/dream/refunds/proofs/p1.webp'],
      },
    });
    expect(resOldCreate.statusCode).toBe(400);
    expect(mockCreditDeductionService.createManualDeduction).not.toHaveBeenCalled();

    const sampleDed = createSampleDeduction();
    mockCreditDeductionService.createManualDeduction.mockResolvedValue(sampleDed);
    const newDeductionPayload = {
      orderId: 'ord_00000001',
      mode: 'ORIGINAL_STUDENT',
      lines: [{ priceTierPoints: 18, extraPrepFeePoints: 0, lessonCount: 2 }],
      financeRemark: 'Offline WeChat refund',
      confirmValue: 'AliceZ12',
      confirmTotalLessons: 2,
      proofKeys: ['private/dream/refunds/proofs/p1.webp'],
    };
    const resCreateDed = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders/deductions',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_admin_master',
        'x-roles': 'admin',
      },
      payload: newDeductionPayload,
    });
    expect(resCreateDed.statusCode).toBe(201);
    expect(mockCreditDeductionService.createManualDeduction).toHaveBeenCalledWith(
      { accountId: 'acc_admin_master', role: 'ADMIN', isPermanentMasterAdmin: true },
      newDeductionPayload,
      expect.anything()
    );

    mockCreditDeductionService.syncDeductions.mockResolvedValue({
      items: [sampleDed],
      nextCursor: null,
      hasMore: false,
      serverTime: new Date().toISOString(),
    });
    const resSync = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/deductions?limit=50',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(resSync.statusCode).toBe(200);
    expect(resSync.json().data.items).toHaveLength(1);
    expect(mockCreditDeductionService.syncDeductions).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 50 }),
      { accountId: 'acc_mon_1', role: 'MONITOR' }
    );

    const resSyncParent = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/deductions?limit=25&studentProfileId=stu_00000001',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
        'x-roles': 'parent',
      },
    });
    expect(resSyncParent.statusCode).toBe(200);
    expect(mockCreditDeductionService.syncDeductions).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 25, studentProfileId: 'stu_00000001' }),
      { accountId: 'acc_parent_1', role: 'PARENT' }
    );

    const resSyncAdmin = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/deductions?limit=10',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_admin_master',
        'x-roles': 'admin',
      },
    });
    expect(resSyncAdmin.statusCode).toBe(200);
    expect(mockCreditDeductionService.syncDeductions).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 10 }),
      { accountId: 'acc_admin_master', role: 'ADMIN', isPermanentMasterAdmin: true }
    );
  });

  it('emits a boolean hasDeduction on every order list item', async () => {
    mockCourseOrderMapper.listPageByFilter.mockResolvedValue({
      items: [
        createSampleOrder({ id: 'ord_has_ded', hasDeduction: true }),
        createSampleOrder({ id: 'ord_no_ded', hasDeduction: false }),
        createSampleOrder({ id: 'ord_undefined_ded' }),
      ],
      total: 3,
    });

    const adminRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders?limit=10',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_admin_master',
        'x-roles': 'admin',
      },
    });
    expect(adminRes.statusCode).toBe(200);
    expect(
      adminRes.json().data.items.map((item: { hasDeduction: unknown }) => item.hasDeduction)
    ).toEqual([true, false, false]);

    mockCourseOrderMapper.listPageByHolderOrTeacherMonitor.mockResolvedValue({
      items: [
        createSampleOrder({ id: 'ord_mon_has_ded', hasDeduction: true }),
        createSampleOrder({ id: 'ord_mon_no_ded', hasDeduction: false }),
      ],
      total: 2,
    });
    mockMonitorProfileMapper.findByAccountId.mockResolvedValue({ id: 'mon_1' } as never);

    const monitorRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders?limit=10',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(monitorRes.statusCode).toBe(200);
    expect(
      monitorRes.json().data.items.map((item: { hasDeduction: unknown }) => item.hasDeduction)
    ).toEqual([true, false]);
  });

  it('serves GET /orders/deductions/:id for admin, monitor, and parent while masking 404s', async () => {
    const detail = {
      deduction: createSampleDeduction(),
      operatorName: 'Master',
      studentNickname: 'Alice',
      className: '',
      slices: [
        {
          id: 'ds_1',
          deductionId: 'ded_00000001',
          orderId: 'ord_00000001',
          holderAccountId: 'acc_mon_1',
          lessonCount: 2,
          points: 36,
          holderDisplayName: 'Leo',
        },
      ],
      proofs: [
        {
          id: 'pf_1',
          deductionId: 'ded_00000001',
          objectKey: 'private/dream/refunds/proofs/p1.webp',
          createdAt: new Date('2026-12-01T10:00:00.000Z'),
        },
      ],
    };
    mockCreditDeductionService.getDeductionDetail.mockResolvedValue(detail);

    for (const [accountId, role] of [
      ['acc_admin_master', 'admin'],
      ['acc_mon_1', 'monitor'],
      ['acc_parent_1', 'parent'],
    ] as const) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/orders/deductions/ded_00000001',
        headers: {
          authorization: 'Bearer mock-access-token',
          'x-account-id': accountId,
          'x-roles': role,
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.slices[0].holderDisplayName).toBe('Leo');
      expect(res.json().data.proofs[0].objectKey).toBe('private/dream/refunds/proofs/p1.webp');
    }
    expect(mockCreditDeductionService.getDeductionDetail).toHaveBeenCalledWith(
      { accountId: 'acc_mon_1', role: 'MONITOR' },
      'ded_00000001'
    );
    expect(mockCourseOrderMapper.findById).not.toHaveBeenCalled();

    const teacherRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/deductions/ded_00000001',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'acc_tch_1',
        'x-roles': 'teacher',
      },
    });
    expect(teacherRes.statusCode).toBe(403);

    mockCreditDeductionService.getDeductionDetail.mockRejectedValueOnce(
      new ApiError('Credit deduction not found', 404, 'CREDIT_DEDUCTION_NOT_FOUND')
    );
    const missingRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/deductions/ded_00000404',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'acc_parent_1',
        'x-roles': 'parent',
      },
    });
    expect(missingRes.statusCode).toBe(404);
    expect(missingRes.json().code).toBe('CREDIT_DEDUCTION_NOT_FOUND');
  });

  it('serves controlled order student candidate search and verification summary without colliding with /orders/:id', async () => {
    const resShortQuery = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/student-candidates?q=ab',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(resShortQuery.statusCode).toBe(400);

    for (const [accountId, role] of [
      ['acc_parent_1', 'parent'],
      ['acc_tch_1', 'teacher'],
    ] as const) {
      const resCandidatesForbidden = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/orders/student-candidates?q=Ali',
        headers: {
          authorization: 'Bearer mock-access-token',
          'x-account-id': accountId,
          'x-roles': role,
        },
      });
      expect(resCandidatesForbidden.statusCode).toBe(403);

      const resSummaryForbidden = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/orders/students/stu_00000001/verification-summary',
        headers: {
          authorization: 'Bearer mock-access-token',
          'x-account-id': accountId,
          'x-roles': role,
        },
      });
      expect(resSummaryForbidden.statusCode).toBe(403);
    }

    mockCourseOrderService.searchStudentCandidates.mockResolvedValue({
      items: [{ id: 'stu_00000001', nickname: 'AliceZ12', status: 'ACTIVE' }],
    });

    const resCandidates = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/student-candidates?q=Ali',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(resCandidates.statusCode).toBe(200);
    expect(resCandidates.json().data).toEqual({
      items: [{ id: 'stu_00000001', nickname: 'AliceZ12', status: 'ACTIVE' }],
    });
    expect(mockCourseOrderService.searchStudentCandidates).toHaveBeenCalledWith('Ali', {
      accountId: 'acc_mon_1',
      role: 'MONITOR',
    });
    expect(mockCourseOrderMapper.findById).not.toHaveBeenCalled();

    mockCourseOrderService.getStudentOrderVerificationSummary.mockResolvedValue({
      studentProfileId: 'stu_00000001',
      nickname: 'AliceZ12',
      status: 'ACTIVE',
      contactMask: '****5678',
      lastPaidHolderType: 'MONITOR',
      lastPaidHolderName: 'Leo',
      isCrossMonitor: false,
    });

    const resSummary = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/students/stu_00000001/verification-summary',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(resSummary.statusCode).toBe(200);
    expect(resSummary.json().data).toEqual({
      studentProfileId: 'stu_00000001',
      nickname: 'AliceZ12',
      status: 'ACTIVE',
      contactMask: '****5678',
      lastPaidHolderType: 'MONITOR',
      lastPaidHolderName: 'Leo',
      isCrossMonitor: false,
    });
    expect(mockCourseOrderService.getStudentOrderVerificationSummary).toHaveBeenCalledWith(
      'stu_00000001',
      {
        accountId: 'acc_mon_1',
        role: 'MONITOR',
      }
    );
  });

  it('returns renewal HOLDs and entitlements on holder order detail', async () => {
    mockCourseOrderMapper.findById.mockResolvedValue(
      createSampleOrder({ renewalCycleStart: '2026-12-01' })
    );
    mockCourseOrderService.getOrderEditPermissions.mockResolvedValue({
      canEditBilling: true,
      canEditSchedule: true,
      canChangeTeacher: true,
    });
    mockTeacherSlotOccupancyMapper.listActiveHoldsByOrderId.mockResolvedValue([
      createSampleHold(),
      createSampleHold({
        id: 'occ_00000002',
        lessonDate: '2026-12-15',
        slotStartAt: '10:00',
        slotEndAt: '10:30',
        holdClassId: 'cls_00000001',
      }),
    ]);

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/ord_00000001',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.permissions).toEqual({
      canEditBilling: true,
      canEditSchedule: true,
      canChangeTeacher: true,
    });
    expect(body.data.renewalHolds).toHaveLength(2);
    expect(body.data.renewalHolds[0]).toEqual({
      lessonDate: '2026-12-08',
      slotStartAt: '09:30',
      slotEndAt: '10:00',
      weekIndex: 2,
      weekday: 2,
      startSlot: 19,
      isGroupHold: false,
    });
    expect(body.data.renewalHolds[1]).toEqual({
      lessonDate: '2026-12-15',
      slotStartAt: '10:00',
      slotEndAt: '10:30',
      weekIndex: 3,
      weekday: 2,
      startSlot: 20,
      isGroupHold: true,
    });
    expect(mockTeacherSlotOccupancyMapper.listActiveHoldsByOrderId).toHaveBeenCalledWith(
      'ord_00000001'
    );
  });

  it('returns quotas, reconciliation, price-diff and holder monitor on order detail', async () => {
    mockCourseOrderMapper.findById.mockResolvedValue(
      createSampleOrder({ expectedPoints: 200, receivedPoints: 144 })
    );
    mockCourseOrderService.getOrderEditPermissions.mockResolvedValue({
      canEditBilling: true,
      canEditSchedule: true,
      canChangeTeacher: true,
    });
    const baseSlot = {
      id: 'ts_1',
      slotKind: 'ONE_ON_ONE' as const,
      status: 'UNSCHEDULED' as const,
      orderId: 'ord_00000001',
      studentProfileId: 'stu_00000001',
      classId: null,
      holderAccountId: 'acc_mon_1',
      priceTierPoints: 36,
      extraPrepFeePoints: 0 as const,
      totalPoints: 36,
      scheduleKind: null,
      cancelledReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    mockTimeslotMapper.listByOrderId.mockResolvedValue([
      ...Array.from({ length: 7 }, (_, index) => ({ ...baseSlot, id: `ts_${index}` })),
      { ...baseSlot, id: 'ts_sched', status: 'SCHEDULED' as const },
      { ...baseSlot, id: 'ts_cancelled', status: 'CANCELLED' as const },
    ]);
    mockDeductionSliceMapper.listDetailedByOrderId.mockResolvedValue([
      {
        id: 'ds_1',
        deductionId: 'ded_1',
        orderId: 'ord_00000001',
        holderAccountId: 'acc_mon_1',
        lessonCount: 1,
        points: 36,
        createdAt: new Date('2026-12-01T10:00:00.000Z'),
        operatorName: 'Master',
        financeRemark: 'Offline WeChat refund',
      },
      {
        id: 'ds_2',
        deductionId: 'ded_1',
        orderId: 'ord_00000001',
        holderAccountId: 'acc_mon_1',
        lessonCount: 1,
        points: 18,
        createdAt: new Date('2026-12-01T10:00:00.000Z'),
        operatorName: 'Master',
        financeRemark: 'Offline WeChat refund',
      },
    ]);
    mockMonitorProfileMapper.findByAccountId.mockResolvedValue({
      id: 'mon_1',
      displayName: 'Leo',
      wechatQrKey: 'private/dream/monitors/qr.webp',
      phone: '13800000000',
    } as never);

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/ord_00000001',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });

    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.referenceLeaveQuota).toBe(1);
    expect(data.reconciliationSummary).toEqual({
      originalPoints: 144,
      deductedPoints: 36,
      deductedLessons: 1,
      remainingEffectivePoints: 288,
      remainingUnscheduledLessons: 7,
    });
    expect(data.deductionSlices[0]).toMatchObject({
      deductionId: 'ded_1',
      operatorName: 'Master',
      financeRemark: 'Offline WeChat refund',
    });
    expect(typeof data.deductionSlices[0].createdAt).toBe('string');
    expect(mockDeductionSliceMapper.listDetailedByOrderId).toHaveBeenCalledWith('ord_00000001');
    expect(data.hasForcePriceDiff).toBe(true);
    expect(data.isReadOnlyCollaborator).toBe(false);
    expect(data.holderMonitor).toEqual({
      id: 'mon_1',
      displayName: 'Leo',
      wechatQrKey: 'private/dream/monitors/qr.webp',
    });
    expect(data.holderMonitor.phone).toBeUndefined();
  });

  it('lets the intended teacher current monitor view a pending auto-renewal detail with schedule-only rights', async () => {
    mockCourseOrderMapper.findById.mockResolvedValue(
      createSampleOrder({
        holderAccountId: 'acc_mon_other',
        source: 'AUTO_RENEWAL',
        status: 'PENDING_CONFIRM',
        intendedTeacherProfileId: 'tch_00000001',
        renewalCycleStart: '2026-12-01',
      })
    );
    mockCourseOrderService.getOrderEditPermissions.mockResolvedValue({
      canEditBilling: false,
      canEditSchedule: true,
      canChangeTeacher: true,
    });
    mockCourseOrderService.canViewOrder.mockResolvedValue({
      canView: true,
      isReadOnlyCollaborator: false,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/ord_00000001',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.permissions).toEqual({
      canEditBilling: false,
      canEditSchedule: true,
      canChangeTeacher: true,
    });
    expect(res.json().data.isReadOnlyCollaborator).toBe(false);
  });

  it('lets the intended teacher current monitor read a manual 1v1 detail as a read-only collaborator', async () => {
    mockCourseOrderMapper.findById.mockResolvedValue(
      createSampleOrder({
        holderAccountId: 'acc_mon_other',
        source: 'MANUAL',
        status: 'PENDING_CONFIRM',
        intendedTeacherProfileId: 'tch_00000001',
      })
    );
    mockCourseOrderService.canViewOrder.mockResolvedValue({
      canView: true,
      isReadOnlyCollaborator: true,
    });
    mockCourseOrderService.getOrderEditPermissions.mockResolvedValue({
      canEditBilling: false,
      canEditSchedule: true,
      canChangeTeacher: true,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/ord_00000001',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.isReadOnlyCollaborator).toBe(true);
  });

  it('rejects an unrelated monitor even when they may change the teacher', async () => {
    mockCourseOrderMapper.findById.mockResolvedValue(
      createSampleOrder({
        holderAccountId: 'acc_mon_other',
        source: 'AUTO_RENEWAL',
        status: 'PENDING_CONFIRM',
      })
    );
    mockCourseOrderService.canViewOrder.mockResolvedValue({
      canView: false,
      isReadOnlyCollaborator: false,
    });
    mockCourseOrderService.getOrderEditPermissions.mockResolvedValue({
      canEditBilling: false,
      canEditSchedule: false,
      canChangeTeacher: true,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/ord_00000001',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('FORBIDDEN_NOT_HOLDER');
  });

  it('lists holder and collaborator orders for a monitor without duplicates', async () => {
    mockMonitorProfileMapper.findByAccountId.mockResolvedValue({ id: 'mon_1' } as never);
    mockCourseOrderMapper.listPageByHolderOrTeacherMonitor.mockResolvedValue({
      items: [
        createSampleOrder({
          id: 'ord_holder_manual',
          source: 'MANUAL',
          status: 'PENDING_CONFIRM',
          holderAccountId: 'acc_mon_1',
        }),
        createSampleOrder({
          id: 'ord_collab_renewal',
          source: 'AUTO_RENEWAL',
          status: 'PENDING_CONFIRM',
          holderAccountId: 'acc_mon_other',
        }),
      ],
      total: 2,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders?status=PENDING_CONFIRM&limit=10&offset=0',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(mockMonitorProfileMapper.findByAccountId).toHaveBeenCalledWith('acc_mon_1');
    expect(mockCourseOrderMapper.listPageByHolderOrTeacherMonitor).toHaveBeenCalledWith(
      'acc_mon_1',
      'mon_1',
      expect.objectContaining({
        status: 'PENDING_CONFIRM',
        limit: 10,
        offset: 0,
      })
    );
    const ids = res.json().data.items.map((item: { id: string }) => item.id);
    expect(ids).toEqual(['ord_holder_manual', 'ord_collab_renewal']);
    expect(new Set(ids).size).toBe(ids.length);
    expect(mockCourseOrderMapper.listPageByFilter).not.toHaveBeenCalled();
  });

  it('keeps parent order detail restricted and sanitized', async () => {
    mockCourseOrderMapper.findById.mockResolvedValue(
      createSampleOrder({ forceSubmitReason: 'Secret reason' })
    );

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/ord_00000001',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
        'x-roles': 'parent',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.order.forceSubmitReason).toBeNull();
    expect(body.data.permissions).toEqual({
      canEditBilling: false,
      canEditSchedule: false,
      canChangeTeacher: false,
    });
    expect(mockCourseOrderMapper.listByHolderOrTeacherMonitor).not.toHaveBeenCalled();
  });

  it('deletes an order proof for holders/admins and surfaces state conflicts', async () => {
    const resOk = await app.inject({
      method: 'DELETE',
      url: '/api/dream/v1/orders/ord_00000001/proofs',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: { proofKey: 'private/dream/orders/proofs/a.webp' },
    });
    expect(resOk.statusCode).toBe(200);
    expect(mockCourseOrderService.deleteOrderProof).toHaveBeenCalledWith(
      { accountId: 'acc_mon_1', role: 'MONITOR' },
      'ord_00000001',
      'private/dream/orders/proofs/a.webp'
    );

    const resParent = await app.inject({
      method: 'DELETE',
      url: '/api/dream/v1/orders/ord_00000001/proofs',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
        'x-roles': 'parent',
      },
      payload: { proofKey: 'private/dream/orders/proofs/a.webp' },
    });
    expect(resParent.statusCode).toBe(403);

    mockCourseOrderService.deleteOrderProof.mockRejectedValueOnce(
      new ApiError('Order state cannot change', 409, 'ORDER_STATE_CHANGED')
    );
    const resConflict = await app.inject({
      method: 'DELETE',
      url: '/api/dream/v1/orders/ord_00000001/proofs',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: { proofKey: 'private/dream/orders/proofs/a.webp' },
    });
    expect(resConflict.statusCode).toBe(409);
    expect(resConflict.json().code).toBe('ORDER_STATE_CHANGED');
  });

  it('forwards expectedEditVersion on confirm-payment and maps version conflicts to 409', async () => {
    mockCourseOrderService.confirmPayment.mockRejectedValueOnce(
      new ApiError('Order edit version conflict', 409, 'ORDER_EDIT_VERSION_CONFLICT')
    );

    const res = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders/ord_00000001/confirm-payment',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: { expectedEditVersion: 2 },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('ORDER_EDIT_VERSION_CONFLICT');
    expect(mockCourseOrderService.confirmPayment).toHaveBeenCalledWith(
      { accountId: 'acc_mon_1', role: 'MONITOR' },
      'ord_00000001',
      { expectedEditVersion: 2 },
      expect.anything()
    );
  });

  it('grants admin order detail all permissions', async () => {
    mockCourseOrderMapper.findById.mockResolvedValue(createSampleOrder());
    mockCourseOrderService.getOrderEditPermissions.mockResolvedValue({
      canEditBilling: true,
      canEditSchedule: true,
      canChangeTeacher: true,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/ord_00000001',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_admin_master',
        'x-roles': 'admin',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.permissions).toEqual({
      canEditBilling: true,
      canEditSchedule: true,
      canChangeTeacher: true,
    });
  });

  it('passes hasRefundableUnscheduled filter on GET /orders and returns refundableUnscheduledCount', async () => {
    mockCourseOrderMapper.listPageByFilter.mockResolvedValue({
      items: [createSampleOrder({ id: 'ord_ref_1', refundableUnscheduledCount: 3 })],
      total: 1,
    });

    const adminRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders?hasRefundableUnscheduled=true&limit=10',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_admin_master',
        'x-roles': 'admin',
      },
    });
    expect(adminRes.statusCode).toBe(200);
    expect(mockCourseOrderMapper.listPageByFilter).toHaveBeenCalledWith(
      expect.objectContaining({
        hasRefundableUnscheduled: true,
        limit: 10,
      })
    );
    expect(adminRes.json().data.items[0].refundableUnscheduledCount).toBe(3);

    mockMonitorProfileMapper.findByAccountId.mockResolvedValue({ id: 'mon_1' } as never);
    mockCourseOrderMapper.listPageByHolderOrTeacherMonitor.mockResolvedValue({
      items: [createSampleOrder({ id: 'ord_ref_2', refundableUnscheduledCount: 2 })],
      total: 1,
    });
    const monitorRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders?hasRefundableUnscheduled=true',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(monitorRes.statusCode).toBe(200);
    expect(mockCourseOrderMapper.listPageByHolderOrTeacherMonitor).toHaveBeenCalledWith(
      'acc_mon_1',
      'mon_1',
      expect.objectContaining({ hasRefundableUnscheduled: true })
    );
    expect(monitorRes.json().data.items[0].refundableUnscheduledCount).toBe(2);
  });

  it('returns lessonDistribution, originalStudentStatus, reallocatedSummary, and aligned reconciliationSummary on GET /orders/:id', async () => {
    const order = createSampleOrder({
      id: 'ord_dist_1',
      orderKind: 'ONE_ON_ONE',
      studentProfileId: 'stu_orig',
      totalLessons: 5,
      receivedPoints: 90,
    });
    mockCourseOrderMapper.findById.mockResolvedValue(order);
    mockStudentProfileMapper.findById.mockResolvedValue({
      id: 'stu_orig',
      nickname: 'Alice',
      status: 'ARCHIVED',
    } as never);
    mockStudentProfileMapper.findByIds.mockResolvedValue(
      new Map([['stu_sib', { id: 'stu_sib', nickname: 'Bob', status: 'ACTIVE' }]]) as never
    );
    const makeSlot = (
      id: string,
      status: TimeslotRecord['status'],
      studentProfileId: string,
      cancelledReason: string | null = null
    ) =>
      ({
        id,
        status,
        studentProfileId,
        cancelledReason,
        totalPoints: 18,
      }) as unknown as TimeslotRecord;

    mockTimeslotMapper.listByOrderId.mockResolvedValue([
      makeSlot('ts_1', 'COMPLETED', 'stu_orig'),
      makeSlot('ts_2', 'SCHEDULED', 'stu_orig'),
      makeSlot('ts_3', 'UNSCHEDULED', 'stu_orig'),
      makeSlot('ts_4', 'UNSCHEDULED', 'stu_sib'),
      makeSlot('ts_5', 'CANCELLED', 'stu_orig', 'MANUAL_DEDUCTION'),
      makeSlot('ts_6', 'CANCELLED', 'stu_orig', 'ABNORMAL_ROLLBACK'),
    ]);

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/ord_dist_1',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_admin_master',
        'x-roles': 'admin',
      },
    });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.originalStudentStatus).toBe('ARCHIVED');
    expect(data.lessonDistribution).toEqual({
      completedCount: 1,
      scheduledCount: 1,
      unscheduledRefundableCount: 1,
      reallocatedCount: 1,
      reallocatedUnscheduledCount: 1,
      deductedCount: 1,
      deductedPoints: 18,
      remainingEffectivePoints: 72,
    });
    expect(data.reconciliationSummary).toEqual({
      originalPoints: 90,
      deductedPoints: 18,
      deductedLessons: 1,
      remainingEffectivePoints: 72,
      remainingUnscheduledLessons: 1,
    });
    expect(data.reallocatedSummary).toEqual({
      totalCount: 1,
      unscheduledCount: 1,
      holders: [
        {
          studentProfileId: 'stu_sib',
          studentCanonicalName: 'Bob',
          totalCount: 1,
          unscheduledCount: 1,
        },
      ],
    });
  });

  it('serves GET /orders/transfer/reverse-candidates and forwards sourceOrderId on POST /orders/transfer', async () => {
    const candidates = [
      {
        orderId: 'ord_src_1',
        priceTierPoints: 18,
        extraPrepFeePoints: 0,
        refundableCount: 2,
      },
    ];
    mockCourseOrderService.listReverseReallocationCandidates.mockResolvedValue(candidates as never);

    const resCandidates = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/orders/transfer/reverse-candidates?fromStudentProfileId=stu_sib&toStudentProfileId=stu_orig',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(resCandidates.statusCode).toBe(200);
    expect(resCandidates.json().data).toEqual(candidates);
    expect(mockCourseOrderService.listReverseReallocationCandidates).toHaveBeenCalledWith(
      'stu_sib',
      'stu_orig',
      { accountId: 'acc_mon_1', role: 'MONITOR' }
    );

    mockCourseOrderService.reallocateCredits.mockResolvedValue({
      id: 'ral_00000002',
      fromStudentProfileId: 'stu_sib',
      toStudentProfileId: 'stu_orig',
      primaryHolderAccountId: 'acc_mon_1',
      totalLessons: 1,
      detailJson: [],
      remark: 'Return to original order',
      createdBy: 'acc_mon_1',
      createdAt: new Date(),
    });
    const resTransfer = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders/transfer',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: {
        fromStudentProfileId: 'stu_sib',
        toStudentProfileId: 'stu_orig',
        sourceOrderId: 'ord_src_1',
        groups: [{ priceTierPoints: 18, extraPrepFeePoints: 0, lessonCount: 1 }],
        remark: 'Return to original order',
      },
    });
    expect(resTransfer.statusCode).toBe(201);
    expect(mockCourseOrderService.reallocateCredits).toHaveBeenCalledWith(
      { accountId: 'acc_mon_1', role: 'MONITOR' },
      expect.objectContaining({ sourceOrderId: 'ord_src_1' }),
      expect.anything()
    );
  });

  it('allows monitor trial force-submit POST /orders (201) and accepts trialForceSubmitAuditPort wiring', async () => {
    const mockAuditPort = { notifyAfterCommit: jest.fn().mockResolvedValue(undefined) };
    const wiredApp = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      enableCompression: false,
      identityService: mockIdentityService,
      courseOrderService: mockCourseOrderService as unknown as CourseOrderService,
      trialForceSubmitAuditPort: mockAuditPort,
    });
    mockCourseOrderService.createOneOnOneOrder.mockResolvedValueOnce({
      id: 'ord_trial_01',
      status: 'PENDING_PAYMENT',
      forceSubmitReason: 'Approved intro promo',
      expectedPoints: 36,
      receivedPoints: 30,
    } as never);

    try {
      const res = await wiredApp.inject({
        method: 'POST',
        url: '/api/dream/v1/orders',
        headers: {
          authorization: 'Bearer mock-monitor-token',
          'x-account-id': 'acc_mon_1',
          'x-roles': 'monitor',
        },
        payload: {
          studentProfileId: 'stu_trial_01',
          items: [{ priceTierId: 'tier_18', lessonCount: 2 }],
          receivedPoints: 30,
          forceSubmit: true,
          forceReason: 'Approved intro promo',
        },
      });
      expect(res.statusCode).toBe(201);
      expect(res.json().data).toMatchObject({
        id: 'ord_trial_01',
        receivedPoints: 30,
        forceSubmitReason: 'Approved intro promo',
      });
    } finally {
      await wiredApp.close();
    }
  });
});
