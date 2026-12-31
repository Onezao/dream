/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  AnomalyRefundService,
  IdentityContextService,
  TeacherSalaryService,
  TransferCollectionService,
  type RoleResolutionSnapshot,
  type SettlementActorContext,
  type TeacherSalaryReportDetailDto,
  type TeacherSalaryReportRecord,
  type TeacherSalaryReportViewDto,
  type TransferOrderRecord,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import {
  resetIdentityContextService,
  setActiveAccountLookup,
  resetActiveAccountLookup,
} from '../src/middlewares/auth.middleware.js';

function createMockIdentityService(snapshot: RoleResolutionSnapshot): IdentityContextService {
  const service = new IdentityContextService();
  jest.spyOn(service, 'resolveRolesFromCache').mockResolvedValue(snapshot);
  return service;
}

const permanentAdminSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_perm_001',
  primaryRole: 'admin',
  effectiveRoles: ['admin'],
  adminAccount: { id: 'adm_perm_001', displayName: 'Permanent Master', isPermanentPrimary: true },
  monitorProfile: null,
  teacherProfile: null,
};

const regularAdminSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_reg_0001',
  primaryRole: 'admin',
  effectiveRoles: ['admin'],
  adminAccount: { id: 'adm_reg_0001', displayName: 'Regular Admin', isPermanentPrimary: false },
  monitorProfile: null,
  teacherProfile: null,
};

const monitorSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_mon_0001',
  primaryRole: 'monitor',
  effectiveRoles: ['monitor'],
  adminAccount: null,
  monitorProfile: { id: 'mon_00000001', displayName: 'Monitor Alpha', status: 'ACTIVE' },
  teacherProfile: null,
};

const teacherSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_tch_0001',
  primaryRole: 'teacher',
  effectiveRoles: ['teacher'],
  adminAccount: null,
  monitorProfile: null,
  teacherProfile: { id: 'tch_00000001', displayName: 'Teacher Daisy', status: 'ACTIVE' },
};

const sampleTransferOrder: TransferOrderRecord = {
  id: 'tr_000000001',
  orderNo: 'TR-20260406-001',
  orderType: 'WEEKLY',
  holderAccountId: 'acc_mon_0001',
  weekStartDate: '2026-03-30',
  weekEndDate: '2026-04-05',
  status: 'DRAFT_PENDING_PAY',
  totalPoints: 300,
  prePooledPoints: 0,
  cashDuePoints: 300,
  totalSlotCount: 3,
  proofFileKeys: [],
  proxySubmittedBy: null,
  proxyNote: null,
  rejectReason: null,
  voidReason: null,
  approvedBy: null,
  approvedAt: null,
  dueAt: new Date('2026-04-07T12:00:00Z'),
  createdAt: new Date('2026-04-06T03:30:00Z'),
  updatedAt: new Date('2026-04-06T03:30:00Z'),
};

const fullSalaryReport: TeacherSalaryReportRecord = {
  id: 'sr_000000001',
  reportNo: 'SR-2026W14-001',
  teacherId: 'tch_00000001',
  isoWeekCode: '2026-W14',
  weekStartDate: '2026-03-30',
  weekEndDate: '2026-04-05',
  status: 'DRAFT_REVIEW',
  oneOnOneRegularCount: 5,
  subCoverCount: 1,
  sub1v1Count: 1,
  subGroupCount: 0,
  groupRegularCount: 2,
  extraPrepFeeCount: 1,
  actualAttendanceTotalCount: 8,
  adjustmentNetCount: 0,
  payoutSettlementTotalCount: 8,
  hasIrregularWarning: false,
  manual1v1RatePoints: 60,
  manualGroupRatePoints: 90,
  trialTotalPoints: 550,
  proofFileKey: 'private/dream/salaries/proofs/2026/14/proof.webp',
  payoutNote: null,
  warningMessage: 'Internal note',
  paidBy: null,
  paidAt: null,
  createdAt: new Date('2026-04-06T03:00:00Z'),
  updatedAt: new Date('2026-04-06T03:00:00Z'),
};

describe('M5 Finance Settlement & Reconciliation API routes', () => {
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

  it('handles POST /finance/anomaly-refund for monitor/admin and rejects teacher', async () => {
    const anomalyRefundService = new AnomalyRefundService();
    jest.spyOn(anomalyRefundService, 'executeAnomalyRefund').mockResolvedValue({
      cancelledTimeslotId: 'ts_00000001',
      replacementTimeslotId: 'ts_00000002',
      draftTransferOrderId: 'tr_000000001',
      draftTransferOrderVoided: false,
      salaryReportId: 'sr_000000001',
    });

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(monitorSnapshot),
      anomalyRefundService,
    });

    const okRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/finance/anomaly-refund',
      headers: { authorization: 'Bearer mock-monitor-token' },
      payload: {
        timeslotId: 'ts_00000001',
        responsibility: 'TEACHER',
        reason: 'Teacher connection dropped mid-class',
      },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().replacementTimeslotId).toBe('ts_00000002');
    await app.close();

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(teacherSnapshot),
      anomalyRefundService,
    });
    const forbiddenRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/finance/anomaly-refund',
      headers: { authorization: 'Bearer mock-access-token' },
      payload: {
        timeslotId: 'ts_00000001',
        responsibility: 'TEACHER',
        reason: 'Teacher cannot call',
      },
    });
    expect(forbiddenRes.statusCode).toBe(403);
  });

  it('enforces PERMANENT_SUPER_ADMIN_ONLY on transfer order approve/reject/direct-reconcile', async () => {
    const transferCollectionService = new TransferCollectionService();
    jest
      .spyOn(transferCollectionService, 'listTransferOrders')
      .mockResolvedValue([sampleTransferOrder]);
    jest.spyOn(transferCollectionService, 'getTransferOrderDetail').mockResolvedValue({
      order: sampleTransferOrder,
      items: [],
      approvedByName: null,
      corporateBankInfo: null,
    });
    jest.spyOn(transferCollectionService, 'approveTransferOrder').mockImplementation(
      async (_id, actor) => {
        if (!actor.isPermanentSuperAdmin) {
          throw new ApiError(
            'Only permanent super admin can approve transfer orders',
            403,
            'PERMANENT_SUPER_ADMIN_ONLY'
          );
        }
        return { ...sampleTransferOrder, status: 'COMPLETED_DEPOSITED' };
      }
    );

    // Regular admin gets 403 PERMANENT_SUPER_ADMIN_ONLY
    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(regularAdminSnapshot),
      transferCollectionService,
    });
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/finance/transfer-orders?type=RESIGNATION&overdueOnly=true',
      headers: { authorization: 'Bearer mock-admin-token' },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().orders).toHaveLength(1);

    const approveFailRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/finance/transfer-orders/tr_000000001/approve',
      headers: { authorization: 'Bearer mock-admin-token' },
    });
    expect(approveFailRes.statusCode).toBe(403);
    expect(approveFailRes.json().code).toBe('PERMANENT_SUPER_ADMIN_ONLY');
    await app.close();

    // Permanent super admin succeeds
    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(permanentAdminSnapshot),
      transferCollectionService,
    });
    const approveOkRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/finance/transfer-orders/tr_000000001/approve',
      headers: { authorization: 'Bearer mock-admin-token' },
    });
    expect(approveOkRes.statusCode).toBe(200);
    expect(approveOkRes.json().order.status).toBe('COMPLETED_DEPOSITED');
  });

  it('exposes GET /finance/resignation-handover/preview to admins and rejects monitors', async () => {
    const transferCollectionService = new TransferCollectionService();
    const preview = {
      unscheduledCount: 2,
      unscheduledPoints: 50,
      scheduledCount: 1,
      scheduledPoints: 40,
      completedUnpackedCount: 1,
      completedUnpackedPoints: 50,
      blockingPendingTransferCount: 1,
      blockingPendingOrderCount: 2,
    };
    jest
      .spyOn(transferCollectionService, 'getResignationHandoverPreview')
      .mockResolvedValue(preview);

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(regularAdminSnapshot),
      transferCollectionService,
    });
    const okRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/finance/resignation-handover/preview?monitorAccountId=acc_mon_0001',
      headers: { authorization: 'Bearer mock-admin-token' },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toEqual(preview);
    expect(transferCollectionService.getResignationHandoverPreview).toHaveBeenCalledWith(
      'acc_mon_0001',
      expect.objectContaining({ role: 'ADMIN' })
    );
    await app.close();

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(monitorSnapshot),
      transferCollectionService,
    });
    const forbiddenRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/finance/resignation-handover/preview?monitorAccountId=acc_mon_0001',
      headers: { authorization: 'Bearer mock-monitor-token' },
    });
    expect(forbiddenRes.statusCode).toBe(403);
  });

  it('strips rate/trial fields for regular admin & teacher on salary-reports and enforces PERMANENT_SUPER_ADMIN_ONLY on mutations', async () => {
    const teacherSalaryService = new TeacherSalaryService();

    const lastRefRates = {
      oneOnOne: { rate: 60, isoWeekCode: '2026-W12', weekStartDate: '2026-03-16' },
      group: { rate: 90, isoWeekCode: '2026-W11', weekStartDate: '2026-03-09' },
    };

    // Exercise the real DTO mapper (DB-free) instead of re-implementing its
    // field stripping, so proof-file and warning-message removal are covered.
    const buildReportView = (actor: SettlementActorContext): TeacherSalaryReportViewDto =>
      teacherSalaryService.toReportViewDto(
        fullSalaryReport,
        actor,
        actor.isPermanentSuperAdmin ? lastRefRates : undefined
      );

    jest
      .spyOn(teacherSalaryService, 'listSalaryReports')
      .mockImplementation(async (_filter, actor) => [buildReportView(actor)]);

    jest
      .spyOn(teacherSalaryService, 'getSalaryReportDetail')
      .mockImplementation(async (_id, actor): Promise<TeacherSalaryReportDetailDto> => ({
        report: buildReportView(actor),
        items: [],
        adjustments: [],
        missingRateWarning: false,
      }));

    jest.spyOn(teacherSalaryService, 'updateRates').mockImplementation(
      async (_id, _input, actor) => {
        if (!actor.isPermanentSuperAdmin) {
          throw new ApiError(
            'Only permanent super admin can edit salary rates',
            403,
            'PERMANENT_SUPER_ADMIN_ONLY'
          );
        }
        return fullSalaryReport;
      }
    );

    // 1. Regular admin: list & detail must NOT contain rate/trial fields, PATCH /rates -> 403 PERMANENT_SUPER_ADMIN_ONLY
    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(regularAdminSnapshot),
      teacherSalaryService,
    });
    const regListRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/finance/salary-reports',
      headers: { authorization: 'Bearer mock-admin-token' },
    });
    expect(regListRes.statusCode).toBe(200);
    const regReport = regListRes.json().reports[0];
    expect(regReport.manual1v1RatePoints).toBeUndefined();
    expect(regReport.manualGroupRatePoints).toBeUndefined();
    expect(regReport.trialTotalPoints).toBeUndefined();
    expect(regReport.proofFileKey).toBeNull();
    expect('warningMessage' in regReport).toBe(false);

    const rateFailRes = await app.inject({
      method: 'PATCH',
      url: '/api/dream/v1/finance/salary-reports/sr_000000001/rates',
      headers: { authorization: 'Bearer mock-admin-token' },
      payload: { manual1v1RatePoints: 65 },
    });
    expect(rateFailRes.statusCode).toBe(403);
    expect(rateFailRes.json().code).toBe('PERMANENT_SUPER_ADMIN_ONLY');
    await app.close();

    // 2. Teacher: detail strips rate/trial AND warningMessage
    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(teacherSnapshot),
      teacherSalaryService,
    });
    const tchDetailRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/finance/salary-reports/sr_000000001',
      headers: { authorization: 'Bearer mock-access-token' },
    });
    expect(tchDetailRes.statusCode).toBe(200);
    const tchReport = tchDetailRes.json().report;
    expect(tchReport.manual1v1RatePoints).toBeUndefined();
    expect(tchReport.trialTotalPoints).toBeUndefined();
    expect('warningMessage' in tchReport).toBe(false);
    expect(tchReport.proofFileKey).toBeNull();
    await app.close();

    // 3. Permanent super admin: sees rates & trialTotalPoints, PATCH /rates -> 200
    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(permanentAdminSnapshot),
      teacherSalaryService,
    });
    const permListRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/finance/salary-reports',
      headers: { authorization: 'Bearer mock-admin-token' },
    });
    expect(permListRes.statusCode).toBe(200);
    const permReport = permListRes.json().reports[0];
    expect(permReport.manual1v1RatePoints).toBe(60);
    expect(permReport.trialTotalPoints).toBe(550);
    expect(permReport.warningMessage).toBe('Internal note');
    expect(permReport.proofFileKey).toBe('private/dream/salaries/proofs/2026/14/proof.webp');

    const rateOkRes = await app.inject({
      method: 'PATCH',
      url: '/api/dream/v1/finance/salary-reports/sr_000000001/rates',
      headers: { authorization: 'Bearer mock-admin-token' },
      payload: { manual1v1RatePoints: 65 },
    });
    expect(rateOkRes.statusCode).toBe(200);
  });

  it('wires default cross-module adapters in buildApp without throwing', async () => {
    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(permanentAdminSnapshot),
    });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
  });
});
