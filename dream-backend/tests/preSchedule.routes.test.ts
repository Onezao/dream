/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import {
  AnomalyRefundService,
  CalendarGridService,
  CourseOrderItemMapper,
  CourseOrderMapper,
  CourseOrderProofMapper,
  CourseOrderService,
  CreditDeductionOrderSliceMapper,
  EntityStateLogMapper,
  IdentityContextService,
  MonitorProfileMapper,
  NotificationCenterService,
  ScheduleBatchTaskMapper,
  ScheduleHoldService,
  SchedulingEngineService,
  SlotOverrideService,
  TeacherSlotOccupancyMapper,
  TimeslotMapper,
  type AutoRenewalNotificationPort,
  type CourseOrderRecord,
  type RoleResolutionSnapshot,
  type SchedulingNotificationPort,
  type TeacherScheduleQueryPort,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { OrderDeductionAdapter } from '../src/adapters/orderDeduction.adapter.js';
import { createM3Services } from '../src/composition/schedulingAttendance.composition.js';
import { resetConfigCache } from '../src/config/env.config.js';
import {
  resetIdentityContextService,
  setActiveAccountLookup,
  resetActiveAccountLookup,
} from '../src/middlewares/auth.middleware.js';

const monitorSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_mon_0001',
  primaryRole: 'monitor',
  effectiveRoles: ['monitor'],
  adminAccount: null,
  monitorProfile: { id: 'mon_00000001', displayName: 'Monitor Alpha', status: 'ACTIVE' },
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
  teacherProfile: { id: 'tch_00000001', displayName: 'Teacher Alice', status: 'ACTIVE' },
};

function createMockIdentityService(
  snapshots: Record<string, RoleResolutionSnapshot>
): IdentityContextService {
  const service = new IdentityContextService();
  jest.spyOn(service, 'resolveRolesFromCache').mockImplementation(async (accountId) => {
    const found = snapshots[accountId];
    if (!found) {
      throw new Error(`Unexpected accountId: ${accountId}`);
    }
    return found;
  });
  return service;
}

function makePreScheduledOrder(overrides: Partial<CourseOrderRecord> = {}): CourseOrderRecord {
  const now = new Date('2026-12-25T00:00:00.000Z');
  return {
    id: 'ord_pre_0001',
    orderNo: 'ORD-PRE-0001',
    orderKind: 'ONE_ON_ONE',
    source: 'PRE_SCHEDULED',
    preScheduleKind: 'FIXED',
    status: 'PENDING_CONFIRM',
    studentProfileId: 'stu_00000001',
    parentAccountId: 'acc_par_0001',
    classId: null,
    teacherProfileId: 'tch_00000001',
    holderAccountId: 'acc_mon_0001',
    holderRole: 'MONITOR',
    expectedPoints: 400,
    receivedPoints: 400,
    hasExtraPrepFee: false,
    forceSubmitReason: null,
    businessRemark: null,
    cancelReason: null,
    cancelledByAccountId: null,
    cancelledAt: null,
    confirmedByAccountId: null,
    confirmedAt: null,
    renewalCycleStart: null,
    renewalCycleEnd: null,
    overdueCancelAt: new Date('2026-12-27T00:00:00.000Z'),
    proofReminderSentAt: null,
    idempotencyKey: 'idem-pre-0001',
    linkedDissolvedClassId: null,
    editVersion: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as CourseOrderRecord;
}

describe('Phase 4: Pre-schedule backend API contracts & adapter wiring', () => {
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

  describe('OrderDeductionAdapter pre-schedule delegation', () => {
    it('delegates findPreScheduledByIdempotencyKey, findActivePreScheduledByStudentTeacher, and createPreScheduledOrderWithClient', async () => {
      const courseOrderService = new CourseOrderService();
      const mockClient = {} as PoolClient;
      const sampleOrder = makePreScheduledOrder();

      const findByIdemSpy = jest
        .spyOn(courseOrderService, 'findPreScheduledByIdempotencyKey')
        .mockResolvedValue(sampleOrder);
      const findActiveSpy = jest
        .spyOn(courseOrderService, 'findActivePreScheduledByStudentTeacher')
        .mockResolvedValue([sampleOrder]);
      const createSpy = jest
        .spyOn(courseOrderService, 'createPreScheduledOrderWithClient')
        .mockResolvedValue(sampleOrder);

      const adapter = new OrderDeductionAdapter({ courseOrderService });

      const byIdem = await adapter.findPreScheduledByIdempotencyKey(mockClient, 'idem-pre-0001');
      expect(byIdem).toBe(sampleOrder);
      expect(findByIdemSpy).toHaveBeenCalledWith(mockClient, 'idem-pre-0001');

      const active = await adapter.findActivePreScheduledByStudentTeacher(
        mockClient,
        'stu_00000001',
        'tch_00000001',
        'FIXED'
      );
      expect(active).toEqual([sampleOrder]);
      expect(findActiveSpy).toHaveBeenCalledWith(mockClient, 'stu_00000001', 'tch_00000001', 'FIXED');

      const createParams = {
        studentProfileId: 'stu_00000001',
        teacherProfileId: 'tch_00000001',
        preScheduleKind: 'FIXED' as const,
        priceTierId: 'tier_0000001',
        priceTierPoints: 100,
        lessonCount: 4,
        hasExtraPrepFee: false,
        overdueCancelAt: new Date('2026-12-27T00:00:00.000Z'),
        idempotencyKey: 'idem-pre-0001',
        actorAccountId: 'acc_mon_0001',
        actorRole: 'MONITOR' as const,
      };
      const created = await adapter.createPreScheduledOrderWithClient(mockClient, createParams);
      expect(created).toBe(sampleOrder);
      expect(createSpy).toHaveBeenCalledWith(mockClient, createParams);
    });
  });

  describe('createM3Services notification port wiring', () => {
    it('accepts autoRenewalNotificationPort and custom schedulingNotificationPort override', () => {
      const autoRenewalNotificationPort: AutoRenewalNotificationPort = {
        dispatchAfterCommit: jest.fn().mockResolvedValue(undefined),
      };
      const schedulingNotificationPort: SchedulingNotificationPort = {
        notifyBatchScheduled: jest.fn().mockResolvedValue(undefined),
      } as unknown as SchedulingNotificationPort;

      const result = createM3Services({
        notificationCenterService: new NotificationCenterService(),
        courseOrderService: new CourseOrderService(),
        scheduleHoldService: new ScheduleHoldService(),
        anomalyRefundService: new AnomalyRefundService(),
        slotOverrideService: new SlotOverrideService(),
        teacherScheduleQueryPort: {} as TeacherScheduleQueryPort,
        autoRenewalNotificationPort,
        schedulingNotificationPort,
      });

      expect(result.ports.schedulingNotificationPort).toBe(schedulingNotificationPort);
      expect(result.services.schedulingEngineService).toBeInstanceOf(SchedulingEngineService);
    });
  });

  describe('POST /api/dream/v1/scheduling/batches with preSchedule', () => {
    const monitorHeaders = {
      authorization: 'Bearer mock-monitor-token',
      'x-account-id': monitorSnapshot.accountId,
      'x-roles': 'monitor',
    };

    it('forwards preSchedule config and returns batchId (null for K=0), scheduledCount, heldCount, preScheduledOrder', async () => {
      const schedService = new SchedulingEngineService();
      const submitSpy = jest.spyOn(schedService, 'submitBatch').mockResolvedValue({
        batchId: null,
        scheduledCount: 0,
        heldCount: 4,
        preScheduledOrder: {
          id: 'ord_pre_0001',
          orderNo: 'ORD-PRE-0001',
          preScheduleKind: 'FIXED',
          lessonCount: 4,
          receivedPoints: 400,
          expectedPoints: 400,
          overdueCancelAt: '2026-12-27T00:00:00.000Z',
        },
        timeslots: [],
      } as never);

      app = await buildApp({
        skipDbInit: true,
        enableCompression: false,
        identityService: createMockIdentityService({ [monitorSnapshot.accountId]: monitorSnapshot }),
        schedulingEngineService: schedService,
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/scheduling/batches',
        headers: monitorHeaders,
        payload: {
          mode: 'FIXED_4W',
          teacherId: 'tch_00000001',
          studentProfileId: 'stu_00000001',
          slots: [
            { lessonDate: '2026-12-29', slotStartAt: '10:00' },
            { lessonDate: '2027-01-05', slotStartAt: '10:00' },
            { lessonDate: '2027-01-12', slotStartAt: '10:00' },
            { lessonDate: '2027-01-19', slotStartAt: '10:00' },
          ],
          idempotencyKey: 'idem-pre-0001',
          preSchedule: {
            enabled: true,
            useExistingSameTierCredits: false,
            confirmDuplicatePreSchedule: false,
            hasExtraPrepFee: false,
          },
        },
      });

      expect(res.statusCode).toBe(201);
      expect(submitSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'FIXED_4W',
          preSchedule: {
            enabled: true,
            useExistingSameTierCredits: false,
            confirmDuplicatePreSchedule: false,
            hasExtraPrepFee: false,
            forceSubmit: false,
          },
        }),
        expect.objectContaining({ accountId: monitorSnapshot.accountId, role: 'MONITOR' })
      );
      expect(res.json()).toMatchObject({
        batchId: null,
        scheduledCount: 0,
        heldCount: 4,
        preScheduledOrder: {
          id: 'ord_pre_0001',
          preScheduleKind: 'FIXED',
          lessonCount: 4,
        },
      });
    });

    it('supports Mode-1 hybrid response with non-null batchId and scheduledCount > 0', async () => {
      const schedService = new SchedulingEngineService();
      jest.spyOn(schedService, 'submitBatch').mockResolvedValue({
        batchId: 'bat_hyb_0001',
        scheduledCount: 2,
        heldCount: 2,
        preScheduledOrder: {
          id: 'ord_pre_0002',
          orderNo: 'ORD-PRE-0002',
          preScheduleKind: 'TEMP',
          lessonCount: 2,
          receivedPoints: 200,
          expectedPoints: 200,
          overdueCancelAt: '2026-12-26T00:00:00.000Z',
        },
        timeslots: [],
      } as never);

      app = await buildApp({
        skipDbInit: true,
        enableCompression: false,
        identityService: createMockIdentityService({ [monitorSnapshot.accountId]: monitorSnapshot }),
        schedulingEngineService: schedService,
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/scheduling/batches',
        headers: monitorHeaders,
        payload: {
          mode: 'TEMP_1V1',
          teacherId: 'tch_00000001',
          studentProfileId: 'stu_00000001',
          slots: [
            { lessonDate: '2026-12-29', slotStartAt: '10:00' },
            { lessonDate: '2026-12-30', slotStartAt: '10:00' },
            { lessonDate: '2026-12-31', slotStartAt: '10:00' },
            { lessonDate: '2027-01-01', slotStartAt: '10:00' },
          ],
          idempotencyKey: 'idem-hyb-0001',
          preSchedule: {
            enabled: true,
            useExistingSameTierCredits: true,
          },
        },
      });

      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({
        batchId: 'bat_hyb_0001',
        scheduledCount: 2,
        heldCount: 2,
      });
    });

    it.each([
      [403, 'FORBIDDEN_PRE_SCHEDULE_TEACHER'],
      [400, 'PRE_SCHEDULE_MODE_UNSUPPORTED'],
      [400, 'PRE_SCHEDULE_TOO_CLOSE_FIXED'],
      [400, 'PRE_SCHEDULE_TOO_CLOSE_TEMP'],
      [400, 'PRE_SCHEDULE_CROSS_PRICE_CHANGE'],
      [409, 'DUPLICATE_PRE_SCHEDULE_CONFIRM_REQUIRED'],
      [409, 'AUTO_RENEWAL_PROOF_PENDING'],
    ])('passes through %i %s cleanly', async (statusCode, code) => {
      const schedService = new SchedulingEngineService();
      jest
        .spyOn(schedService, 'submitBatch')
        .mockRejectedValue(new ApiError(`Error ${code}`, statusCode, code));

      app = await buildApp({
        skipDbInit: true,
        enableCompression: false,
        identityService: createMockIdentityService({ [monitorSnapshot.accountId]: monitorSnapshot }),
        schedulingEngineService: schedService,
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/scheduling/batches',
        headers: monitorHeaders,
        payload: {
          mode: 'FIXED_4W',
          teacherId: 'tch_00000001',
          studentProfileId: 'stu_00000001',
          slots: [{ lessonDate: '2026-12-29', slotStartAt: '10:00' }],
          preSchedule: { enabled: true },
        },
      });

      expect(res.statusCode).toBe(statusCode);
      expect(res.json()).toMatchObject({ code });
    });
  });

  describe('Orders routes for PRE_SCHEDULED orders', () => {
    const monitorHeaders = {
      authorization: 'Bearer mock-monitor-token',
      'x-account-id': monitorSnapshot.accountId,
      'x-roles': 'monitor',
    };

    const parentHeaders = {
      authorization: 'Bearer mock-parent-token',
      'x-account-id': parentSnapshot.accountId,
      'x-roles': 'parent',
    };

    it('GET /api/dream/v1/orders/:id returns preScheduleKind, preScheduleHolds, linkedHybridScheduledCount, and permissions', async () => {
      const order = makePreScheduledOrder();
      const orderMapper = new CourseOrderMapper();
      jest.spyOn(orderMapper, 'findById').mockResolvedValue(order);

      const orderService = new CourseOrderService();
      jest.spyOn(orderService, 'canViewOrder').mockResolvedValue({
        canView: true,
        isReadOnlyCollaborator: false,
      });
      const mockPermissions = {
        canEditLessonCount: true,
        canEditReceivedPoints: true,
        canEditExtraPrepFee: true,
        canEditSlots: true,
        canCancel: true,
        canConfirmPayment: true,
        canDeleteProof: true,
      };
      jest.spyOn(orderService, 'getOrderEditPermissions').mockResolvedValue(mockPermissions as never);

      const itemMapper = new CourseOrderItemMapper();
      jest.spyOn(itemMapper, 'listByOrderId').mockResolvedValue([]);
      const proofMapper = new CourseOrderProofMapper();
      jest.spyOn(proofMapper, 'listByOrderId').mockResolvedValue([]);
      const timeslotMapper = new TimeslotMapper();
      jest.spyOn(timeslotMapper, 'listByOrderId').mockResolvedValue([]);
      const stateLogMapper = new EntityStateLogMapper();
      jest.spyOn(stateLogMapper, 'listByEntity').mockResolvedValue([]);
      const sliceMapper = new CreditDeductionOrderSliceMapper();
      jest.spyOn(sliceMapper, 'listDetailedByOrderId').mockResolvedValue([]);
      const monitorMapper = new MonitorProfileMapper();
      jest.spyOn(monitorMapper, 'findByAccountId').mockResolvedValue({
        id: 'mon_00000001',
        displayName: 'Monitor Alpha',
        wechatQrKey: null,
      } as never);

      const holdStart = new Date('2026-12-29T02:00:00.000Z');
      const occMapper = new TeacherSlotOccupancyMapper();
      jest.spyOn(occMapper, 'listActiveHoldsByOrderId').mockResolvedValue([
        {
          id: 'occ_00000001',
          teacherId: 'tch_00000001',
          lessonDate: '2026-12-29',
          slotStartAt: '10:00',
          slotEndAt: '10:30',
          lessonStartAt: holdStart,
          lessonEndAt: new Date('2026-12-29T02:30:00.000Z'),
          occupancyKind: 'PRE_SCHEDULE_HOLD',
          timeslotId: null,
          renewalOrderId: order.id,
          holdStudentProfileId: 'stu_00000001',
          holdClassId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]);

      const batchMapper = new ScheduleBatchTaskMapper();
      jest.spyOn(batchMapper, 'findByPreScheduledOrderId').mockResolvedValue({
        id: 'bat_hyb_0001',
        scheduledCount: 3,
      } as never);

      const mockStudentProfileMapper = {
        findById: jest.fn().mockResolvedValue(null),
        findByIds: jest.fn().mockResolvedValue(new Map()),
      };

      app = await buildApp({
        skipDbInit: true,
        enableCompression: false,
        identityService: createMockIdentityService({ [monitorSnapshot.accountId]: monitorSnapshot }),
        courseOrderService: orderService,
        courseOrderMapper: orderMapper,
        courseOrderItemMapper: itemMapper,
        courseOrderProofMapper: proofMapper,
        timeslotMapper,
        entityStateLogMapper: stateLogMapper,
        deductionSliceMapper: sliceMapper,
        teacherSlotOccupancyMapper: occMapper,
        monitorProfileMapper: monitorMapper,
        scheduleBatchTaskMapper: batchMapper,
        studentProfileMapper: mockStudentProfileMapper as never,
      });

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/orders/ord_pre_0001',
        headers: monitorHeaders,
      });

      expect(res.statusCode).toBe(200);
      const data = res.json().data;
      expect(data.preScheduleKind).toBe('FIXED');
      expect(data.linkedHybridScheduledCount).toBe(3);
      expect(data.permissions).toEqual(mockPermissions);
      expect(data.preScheduleHolds).toEqual([
        {
          lessonDate: '2026-12-29',
          slotStartAt: '10:00',
          slotEndAt: '10:30',
          lessonStartAt: holdStart.toISOString(),
        },
      ]);
    });

    it('PATCH /api/dream/v1/orders/:id accepts preScheduleSlots, hasExtraPrepFee, and positive integer lessonCount', async () => {
      const orderService = new CourseOrderService();
      const updateSpy = jest
        .spyOn(orderService, 'updateAutoRenewalOrder')
        .mockResolvedValue(makePreScheduledOrder({ lessonCount: 3, hasExtraPrepFee: true } as never));

      app = await buildApp({
        skipDbInit: true,
        enableCompression: false,
        identityService: createMockIdentityService({ [monitorSnapshot.accountId]: monitorSnapshot }),
        courseOrderService: orderService,
      });

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/dream/v1/orders/ord_pre_0001',
        headers: monitorHeaders,
        payload: {
          expectedEditVersion: 0,
          lessonCount: 3,
          receivedPoints: 330,
          hasExtraPrepFee: true,
          preScheduleSlots: [
            { lessonDate: '2026-12-29', slotStartAt: '10:00' },
            { lessonDate: '2027-01-05', slotStartAt: '10:00' },
            { lessonDate: '2027-01-12', slotStartAt: '10:00' },
          ],
        },
      });

      expect(res.statusCode).toBe(200);
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: monitorSnapshot.accountId, role: 'MONITOR' }),
        'ord_pre_0001',
        expect.objectContaining({
          expectedEditVersion: 0,
          lessonCount: 3,
          hasExtraPrepFee: true,
          preScheduleSlots: [
            { lessonDate: '2026-12-29', slotStartAt: '10:00' },
            { lessonDate: '2027-01-05', slotStartAt: '10:00' },
            { lessonDate: '2027-01-12', slotStartAt: '10:00' },
          ],
        }),
        expect.any(String)
      );
    });

    it('POST /api/dream/v1/orders/:id/confirm-payment forwards confirmUnder3hSlots and returns fallback counts', async () => {
      const orderService = new CourseOrderService();
      const confirmSpy = jest.spyOn(orderService, 'confirmPayment').mockResolvedValue({
        order: makePreScheduledOrder({ status: 'PAID' }),
        timeslots: [],
        convertedCount: 3,
        under3hFallbackCount: 1,
        unscheduledFallbackCount: 0,
      } as never);

      app = await buildApp({
        skipDbInit: true,
        enableCompression: false,
        identityService: createMockIdentityService({ [monitorSnapshot.accountId]: monitorSnapshot }),
        courseOrderService: orderService,
      });

      const withConfirm = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/orders/ord_pre_0001/confirm-payment',
        headers: monitorHeaders,
        payload: { expectedEditVersion: 0, confirmUnder3hSlots: true },
      });
      expect(withConfirm.statusCode).toBe(200);
      expect(confirmSpy).toHaveBeenCalledWith(
        expect.objectContaining({ role: 'MONITOR' }),
        'ord_pre_0001',
        { expectedEditVersion: 0, confirmUnder3hSlots: true },
        expect.any(String)
      );
      expect(withConfirm.json().data).toMatchObject({
        convertedCount: 3,
        under3hFallbackCount: 1,
        unscheduledFallbackCount: 0,
      });

      const withoutConfirm = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/orders/ord_pre_0001/confirm-payment',
        headers: monitorHeaders,
        payload: { expectedEditVersion: 0 },
      });
      expect(withoutConfirm.statusCode).toBe(200);
      expect(confirmSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ role: 'MONITOR' }),
        'ord_pre_0001',
        { expectedEditVersion: 0 },
        expect.any(String)
      );
    });

    it('POST /api/dream/v1/orders/:id/renewal-action supports ATTACH_PROOF, DECLINE_RENEWAL, and rejects REQUEST_ADJUST with 400', async () => {
      const orderService = new CourseOrderService();
      const actionSpy = jest
        .spyOn(orderService, 'handleParentRenewalAction')
        .mockImplementation(async (_actor, _id, input) => {
          if (input.action === 'REQUEST_ADJUST') {
            throw new ApiError('REQUEST_ADJUST is not supported for PRE_SCHEDULED orders', 400, 'VALIDATION_FAILED');
          }
          return makePreScheduledOrder({
            status: input.action === 'DECLINE_RENEWAL' ? 'CANCELLED' : 'PENDING_CONFIRM',
          });
        });

      app = await buildApp({
        skipDbInit: true,
        enableCompression: false,
        identityService: createMockIdentityService({ [parentSnapshot.accountId]: parentSnapshot }),
        courseOrderService: orderService,
      });

      const attachRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/orders/ord_pre_0001/renewal-action',
        headers: parentHeaders,
        payload: { action: 'ATTACH_PROOF', proofKeys: ['proofs/p1.png'] },
      });
      expect(attachRes.statusCode).toBe(200);

      const declineRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/orders/ord_pre_0001/renewal-action',
        headers: parentHeaders,
        payload: { action: 'DECLINE_RENEWAL' },
      });
      expect(declineRes.statusCode).toBe(200);

      const adjustRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/orders/ord_pre_0001/renewal-action',
        headers: parentHeaders,
        payload: { action: 'REQUEST_ADJUST', tags: ['CHANGE_TIME'], note: 'Move to Friday' },
      });
      expect(adjustRes.statusCode).toBe(400);
      expect(actionSpy).toHaveBeenCalledTimes(3);
    });
  });

  describe('Teacher calendar redaction for PRE_SCHEDULE_*_HOLD', () => {
    it('returns PRE_SCHEDULE_*_HOLD with canonical studentNickname and zero sensitive order fields', async () => {
      const calendarGridService = new CalendarGridService();
      jest.spyOn(calendarGridService, 'getTeacherWeekGrid').mockResolvedValue({
        teacherId: 'tch_00000001',
        weekStart: '2026-12-28',
        slots: [
          {
            slotKey: '2026-12-29_10:00',
            lessonDate: '2026-12-29',
            slotStartAt: '10:00',
            slotEndAt: '10:30',
            kind: 'PRE_SCHEDULE_FIXED_HOLD',
            preScheduleKind: 'FIXED',
            studentNickname: 'Leo',
          },
          {
            slotKey: '2026-12-30_14:00',
            lessonDate: '2026-12-30',
            slotStartAt: '14:00',
            slotEndAt: '14:30',
            kind: 'PRE_SCHEDULE_TEMP_HOLD',
            preScheduleKind: 'TEMP',
            studentNickname: 'Mia',
          },
        ],
      } as never);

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

      app = await buildApp({
        skipDbInit: true,
        enableCompression: false,
        identityService: createMockIdentityService({ [teacherSnapshot.accountId]: teacherSnapshot }),
        calendarGridService,
      });

      const res = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/calendar/teacher-week?teacherId=tch_00000001',
        headers: {
          authorization: 'Bearer mock-access-token',
          'x-account-id': teacherSnapshot.accountId,
          'x-roles': 'teacher',
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.slots).toHaveLength(2);
      for (const slot of body.slots) {
        expect(slot.kind).toMatch(/^PRE_SCHEDULE_(FIXED|TEMP)_HOLD$/);
        expect(typeof slot.studentNickname).toBe('string');
        expect(slot).not.toHaveProperty('orderId');
        expect(slot).not.toHaveProperty('receivedPoints');
        expect(slot).not.toHaveProperty('hasProof');
        expect(slot).not.toHaveProperty('parentAccountId');
      }
    });
  });
});
