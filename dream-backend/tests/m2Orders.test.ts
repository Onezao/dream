/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { FastifyInstance } from 'fastify';
import {
  CourseOrderItemMapper,
  CourseOrderMapper,
  CourseOrderProofMapper,
  CourseOrderService,
  CreditDeductionOrderSliceMapper,
  CreditDeductionService,
  EntityStateLogMapper,
  IdentityContextService,
  TimeslotMapper,
  type CourseOrderRecord,
  type CreditDeductionRecord,
  type RoleResolutionSnapshot,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import { resetIdentityContextService } from '../src/middlewares/auth.middleware.js';

function createSampleOrder(overrides: Partial<CourseOrderRecord> = {}): CourseOrderRecord {
  const now = new Date('2026-12-01T10:00:00.000Z');
  return {
    id: 'ord_00000001',
    orderKind: 'ONE_ON_ONE',
    source: 'MANUAL',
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
    linkedDissolvedClassId: null,
    businessRemark: null,
    editVersion: 0,
    createdBy: 'acc_mon_1',
    createdAt: now,
    updatedAt: now,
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
    disputeStatus: 'NONE',
    disputeNote: null,
    disputeRaisedAt: null,
    disputeResolvedBy: null,
    disputeResolvedAt: null,
    disputeDeadlineAt: new Date(now.getTime() + 72 * 3600_000),
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('M2 Orders & Deductions HTTP API (dream-backend)', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;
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
    >
  >;
  let mockCreditDeductionService: jest.Mocked<
    Pick<
      CreditDeductionService,
      | 'previewDeduction'
      | 'createManualDeduction'
      | 'syncDeductions'
      | 'raiseDispute'
      | 'resolveDispute'
    >
  >;
  let mockCourseOrderMapper: jest.Mocked<Pick<CourseOrderMapper, 'listByFilter' | 'findById'>>;
  let mockCourseOrderItemMapper: jest.Mocked<Pick<CourseOrderItemMapper, 'listByOrderId'>>;
  let mockCourseOrderProofMapper: jest.Mocked<Pick<CourseOrderProofMapper, 'listByOrderId'>>;
  let mockTimeslotMapper: jest.Mocked<Pick<TimeslotMapper, 'listByOrderId'>>;
  let mockEntityStateLogMapper: jest.Mocked<Pick<EntityStateLogMapper, 'listByEntity'>>;
  let mockDeductionSliceMapper: jest.Mocked<
    Pick<CreditDeductionOrderSliceMapper, 'listByOrderId'>
  >;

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
    };

    mockCreditDeductionService = {
      previewDeduction: jest.fn(),
      createManualDeduction: jest.fn(),
      syncDeductions: jest.fn(),
      raiseDispute: jest.fn(),
      resolveDispute: jest.fn(),
    };

    mockCourseOrderMapper = {
      listByFilter: jest.fn(),
      findById: jest.fn(),
    };
    mockCourseOrderItemMapper = { listByOrderId: jest.fn().mockResolvedValue([]) };
    mockCourseOrderProofMapper = { listByOrderId: jest.fn().mockResolvedValue([]) };
    mockTimeslotMapper = { listByOrderId: jest.fn().mockResolvedValue([]) };
    mockEntityStateLogMapper = { listByEntity: jest.fn().mockResolvedValue([]) };
    mockDeductionSliceMapper = { listByOrderId: jest.fn().mockResolvedValue([]) };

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
    });
    await app.ready();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ user: { id: 'acc_active', banned_until: null, deleted_at: null } }),
    })) as unknown as typeof fetch;
    mockCourseOrderItemMapper.listByOrderId.mockResolvedValue([]);
    mockCourseOrderProofMapper.listByOrderId.mockResolvedValue([]);
    mockTimeslotMapper.listByOrderId.mockResolvedValue([]);
    mockEntityStateLogMapper.listByEntity.mockResolvedValue([]);
    mockDeductionSliceMapper.listByOrderId.mockResolvedValue([]);
  });

  afterAll(async () => {
    global.fetch = originalFetch;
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
    mockCourseOrderMapper.listByFilter.mockResolvedValue([order]);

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
    expect(mockCourseOrderMapper.listByFilter).toHaveBeenCalledWith(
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

  it('handles M2B deduction preview, create, sync, dispute, and master-admin resolve', async () => {
    mockCreditDeductionService.previewDeduction.mockResolvedValue({
      studentProfileId: 'stu_00000001',
      hasBlockingFutureSlots: false,
      groups: [
        {
          priceTierPoints: 18,
          extraPrepFeePoints: 0,
          holderAccountId: 'acc_mon_1',
          lessonCount: 4,
          totalPoints: 72,
        },
      ],
    });

    const resPreview = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders/deductions/preview',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: { studentProfileId: 'stu_00000001' },
    });
    expect(resPreview.statusCode).toBe(200);
    expect(resPreview.json().data.groups).toHaveLength(1);

    const sampleDed = createSampleDeduction();
    mockCreditDeductionService.createManualDeduction.mockResolvedValue(sampleDed);
    const resCreateDed = await app.inject({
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
    expect(resCreateDed.statusCode).toBe(201);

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

    mockCreditDeductionService.raiseDispute.mockResolvedValue(
      createSampleDeduction({ disputeStatus: 'PENDING_MASTER_REVIEW' })
    );
    const resDispute = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders/deductions/ded_00000001/dispute',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: { note: 'Amount mismatch' },
    });
    expect(resDispute.statusCode).toBe(200);

    // Monitor cannot resolve dispute
    const resResolveMon = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders/deductions/ded_00000001/resolve-dispute',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(resResolveMon.statusCode).toBe(403);

    // Master admin resolves dispute
    mockCreditDeductionService.resolveDispute.mockResolvedValue(
      createSampleDeduction({ disputeStatus: 'RESOLVED' })
    );
    const resResolveAdmin = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/orders/deductions/ded_00000001/resolve-dispute',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_admin_master',
        'x-roles': 'admin',
      },
    });
    expect(resResolveAdmin.statusCode).toBe(200);
    expect(resResolveAdmin.json().data.disputeStatus).toBe('RESOLVED');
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
});
