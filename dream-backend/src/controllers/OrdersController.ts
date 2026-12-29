/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { telemetryContext } from '@topeetop/telemetry-core';
import {
  CourseOrderItemMapper,
  CourseOrderMapper,
  CourseOrderProofMapper,
  CourseOrderService,
  CreditDeductionOrderSliceMapper,
  CreditDeductionService,
  EntityStateLogMapper,
  MonitorProfileMapper,
  ScheduleBatchTaskMapper,
  SystemConfigService,
  TeacherSlotOccupancyMapper,
  TimeslotMapper,
  TimeSlotClock,
  computeReferenceLeaveQuota,
  type AddOrderProofsInput,
  type CancelOrderInput,
  type ConfirmPaymentInput,
  type CreditDeductionOrderSliceRecord,
  type CourseOrderRecord,
  type CreateCreditDeductionInput,
  type CreateGroupOrderInput,
  type CreateOneOnOneOrderInput,
  type OrderActorContext,
  type OrderEditPermissions,
  type OrderKind,
  type OrderReconciliationSummary,
  type OrderStatus,
  type ParentRenewalActionInput,
  type ReallocateCreditsInput,
  type TeacherSlotOccupancyRecord,
  type TimeslotRecord,
  type UpdateAutoRenewalOrderInput,
} from '@topeetop/dream-core';
import type { AuthUser } from '../middlewares/auth.middleware.js';

export interface OrdersControllerDeps {
  courseOrderService?: CourseOrderService;
  creditDeductionService?: CreditDeductionService;
  systemConfigService?: Pick<SystemConfigService, 'getTrialOrderMaxLessons'>;
  courseOrderMapper?: CourseOrderMapper;
  courseOrderItemMapper?: CourseOrderItemMapper;
  courseOrderProofMapper?: CourseOrderProofMapper;
  timeslotMapper?: TimeslotMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  deductionSliceMapper?: CreditDeductionOrderSliceMapper;
  teacherSlotOccupancyMapper?: TeacherSlotOccupancyMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  scheduleBatchTaskMapper?: ScheduleBatchTaskMapper;
}

export interface ListOrdersQuery {
  status?: OrderStatus;
  orderKind?: OrderKind;
  studentProfileId?: string;
  holderAccountId?: string;
  limit?: number;
  offset?: number;
}

export interface SyncDeductionsQuery {
  cursorTs?: string;
  cursorId?: string;
  limit?: number;
  studentProfileId?: string;
}

export interface RenewalHoldDto {
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  weekIndex: number;
  weekday: number;
  startSlot: number;
  isGroupHold: boolean;
}

export interface PreScheduleHoldDto {
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAt: Date;
}

const MS_PER_DAY = 86_400_000;

function toUtcDayMs(dateStr: string): number {
  const [year, month, day] = dateStr.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

function resolveRenewalWeekIndex(
  lessonDate: string,
  renewalCycleStart: string | null
): number {
  if (!renewalCycleStart) {
    return 0;
  }
  const days = Math.round((toUtcDayMs(lessonDate) - toUtcDayMs(renewalCycleStart)) / MS_PER_DAY);
  return Math.floor(days / 7) + 1;
}

function resolveIsoWeekday(lessonDate: string): number {
  const weekday = new Date(toUtcDayMs(lessonDate)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

export function mapRenewalHoldToDto(
  hold: TeacherSlotOccupancyRecord,
  renewalCycleStart: string | null
): RenewalHoldDto {
  return {
    lessonDate: hold.lessonDate,
    slotStartAt: hold.slotStartAt,
    slotEndAt: hold.slotEndAt,
    weekIndex: resolveRenewalWeekIndex(hold.lessonDate, renewalCycleStart),
    weekday: resolveIsoWeekday(hold.lessonDate),
    startSlot: TimeSlotClock.hmToSlotIndex(hold.slotStartAt),
    isGroupHold: hold.holdClassId !== null,
  };
}

function sanitizeOrderForParent(order: CourseOrderRecord): CourseOrderRecord {
  return {
    ...order,
    forceSubmitReason: null,
  };
}

/**
 * AC-2A-26: reconciles purchased points against deduction slices and remaining timeslots.
 */
function buildReconciliationSummary(
  order: CourseOrderRecord,
  timeslots: TimeslotRecord[],
  deductionSlices: CreditDeductionOrderSliceRecord[]
): OrderReconciliationSummary {
  let deductedPoints = 0;
  let deductedLessons = 0;
  for (const slice of deductionSlices) {
    deductedPoints += slice.points;
    deductedLessons += slice.lessonCount;
  }

  let remainingEffectivePoints = 0;
  let remainingUnscheduledLessons = 0;
  for (const slot of timeslots) {
    if (slot.status === 'CANCELLED') {
      continue;
    }
    remainingEffectivePoints += slot.totalPoints;
    if (slot.status === 'UNSCHEDULED') {
      remainingUnscheduledLessons += 1;
    }
  }

  return {
    originalPoints: order.receivedPoints,
    deductedPoints,
    deductedLessons,
    remainingEffectivePoints,
    remainingUnscheduledLessons,
  };
}

/**
 * AC-2A-09: 1v1 soft reference leave quota over the order's effective slots for the original
 * student. Group orders always return 0.
 */
function resolveReferenceLeaveQuota(
  order: CourseOrderRecord,
  timeslots: TimeslotRecord[]
): number {
  if (order.orderKind !== 'ONE_ON_ONE' || order.studentProfileId === null) {
    return 0;
  }
  const effectiveLessonCount = timeslots.filter(
    (slot) => slot.status !== 'CANCELLED' && slot.studentProfileId === order.studentProfileId
  ).length;
  return computeReferenceLeaveQuota(effectiveLessonCount);
}

/**
 * HTTP controller for M2A Course Orders, Reallocations, and M2B Credit Deductions (`/api/dream/v1/orders/*`).
 */
export class OrdersController {
  private readonly courseOrderService: CourseOrderService;
  private readonly creditDeductionService: CreditDeductionService;
  private readonly systemConfigService: Pick<SystemConfigService, 'getTrialOrderMaxLessons'>;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly courseOrderItemMapper: CourseOrderItemMapper;
  private readonly courseOrderProofMapper: CourseOrderProofMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly deductionSliceMapper: CreditDeductionOrderSliceMapper;
  private readonly teacherSlotOccupancyMapper: TeacherSlotOccupancyMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly scheduleBatchTaskMapper: ScheduleBatchTaskMapper;

  constructor(deps: OrdersControllerDeps = {}) {
    this.systemConfigService = deps.systemConfigService ?? new SystemConfigService();
    this.courseOrderService =
      deps.courseOrderService ??
      new CourseOrderService({ systemConfigService: this.systemConfigService });
    this.creditDeductionService = deps.creditDeductionService ?? new CreditDeductionService();
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper();
    this.courseOrderItemMapper = deps.courseOrderItemMapper ?? new CourseOrderItemMapper();
    this.courseOrderProofMapper = deps.courseOrderProofMapper ?? new CourseOrderProofMapper();
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper();
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper();
    this.deductionSliceMapper =
      deps.deductionSliceMapper ?? new CreditDeductionOrderSliceMapper();
    this.teacherSlotOccupancyMapper =
      deps.teacherSlotOccupancyMapper ?? new TeacherSlotOccupancyMapper();
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper();
    this.scheduleBatchTaskMapper = deps.scheduleBatchTaskMapper ?? new ScheduleBatchTaskMapper();
  }

  private getAuthenticatedAccountId(request: FastifyRequest): string {
    const user = request.user as AuthUser | undefined;
    const accountId = request.identity?.accountId ?? user?.id;
    if (!accountId) {
      throw new ApiError('Authentication token is required', 401, 'UNAUTHORIZED');
    }
    return accountId;
  }

  private getEffectiveRoles(request: FastifyRequest): string[] {
    if (request.identity?.effectiveRoles) {
      return request.identity.effectiveRoles;
    }
    const user = request.user as AuthUser | undefined;
    return Array.isArray(user?.roles) ? user.roles : [];
  }

  private buildActor(request: FastifyRequest): OrderActorContext {
    const accountId = this.getAuthenticatedAccountId(request);
    const roles = this.getEffectiveRoles(request);
    if (roles.includes('admin')) {
      return {
        accountId,
        role: 'ADMIN',
        isPermanentMasterAdmin: Boolean(request.identity?.adminAccount?.isPermanentPrimary),
      };
    }
    if (roles.includes('monitor')) {
      return {
        accountId,
        role: 'MONITOR',
      };
    }
    return {
      accountId,
      role: 'PARENT',
    };
  }

  private resolveTraceId(request: FastifyRequest): string | undefined {
    const fromContext = telemetryContext.getTraceId();
    if (fromContext) {
      return fromContext;
    }
    const header = request.headers['x-trace-id'];
    return typeof header === 'string' && header ? header : request.id;
  }

  getOperationalLimits = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    this.buildActor(request);
    const trialOrderMaxLessons = await this.systemConfigService.getTrialOrderMaxLessons();
    return reply.status(200).send({
      data: { trialOrderMaxLessons },
    });
  };

  createOrder = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const traceId = this.resolveTraceId(request);
    const body = request.body as CreateOneOnOneOrderInput | CreateGroupOrderInput;

    if ('classId' in body && body.classId) {
      const data = await this.courseOrderService.createGroupOrder(actor, body, traceId);
      return reply.status(201).send({ data });
    }

    const data = await this.courseOrderService.createOneOnOneOrder(
      actor,
      body as CreateOneOnOneOrderInput,
      traceId
    );
    return reply.status(201).send({ data });
  };

  listOrders = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const query = (request.query ?? {}) as ListOrdersQuery;
    const limit = Math.min(Math.max(1, Number(query.limit ?? 50)), 200);
    const offset = Math.max(0, Number(query.offset ?? 0));

    if (actor.role === 'PARENT') {
      const items = await this.courseOrderMapper.listByFilter({
        status: query.status,
        orderKind: 'ONE_ON_ONE',
        studentProfileId: query.studentProfileId,
        parentAccountId: actor.accountId,
        limit,
        offset,
      });
      return reply.status(200).send({
        data: {
          items: items.map((item) => ({
            ...sanitizeOrderForParent(item),
            hasDeduction: Boolean(item.hasDeduction),
          })),
          limit,
          offset,
        },
      });
    }

    if (actor.role === 'MONITOR') {
      const monitorProfile = await this.monitorProfileMapper.findByAccountId(actor.accountId);
      const items = await this.courseOrderMapper.listByHolderOrTeacherMonitor(
        actor.accountId,
        monitorProfile?.id ?? null,
        {
          status: query.status,
          orderKind: query.orderKind,
          studentProfileId: query.studentProfileId,
          limit,
          offset,
        }
      );
      return reply.status(200).send({
        data: {
          items: items.map((item) => ({
            ...item,
            hasDeduction: Boolean(item.hasDeduction),
          })),
          limit,
          offset,
        },
      });
    }

    const items = await this.courseOrderMapper.listByFilter({
      status: query.status,
      orderKind: query.orderKind,
      studentProfileId: query.studentProfileId,
      holderAccountId: query.holderAccountId,
      limit,
      offset,
    });

    return reply.status(200).send({
      data: {
        items: items.map((item) => ({
          ...item,
          hasDeduction: Boolean(item.hasDeduction),
        })),
        limit,
        offset,
      },
    });
  };

  getOrderDetail = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const { id } = request.params as { id: string };

    const order = await this.courseOrderMapper.findById(id);
    if (!order) {
      throw new ApiError('Order not found', 404, 'ORDER_NOT_FOUND');
    }

    let isReadOnlyCollaborator = false;
    if (actor.role === 'PARENT') {
      if (order.orderKind !== 'ONE_ON_ONE' || order.parentAccountId !== actor.accountId) {
        throw new ApiError('Order not found', 404, 'ORDER_NOT_FOUND');
      }
    } else {
      const access = await this.courseOrderService.canViewOrder(actor, order);
      if (!access.canView) {
        throw new ApiError('Not authorized to view this order', 403, 'FORBIDDEN_NOT_HOLDER');
      }
      isReadOnlyCollaborator = access.isReadOnlyCollaborator;
    }

    const permissions = await this.courseOrderService.getOrderEditPermissions(actor, order);

    const isPreScheduled = order.source === 'PRE_SCHEDULED';
    const [
      items,
      proofs,
      timeslots,
      stateLogs,
      deductionSlices,
      renewalHoldRecords,
      holderMonitor,
      linkedHybridBatch,
    ] = await Promise.all([
      this.courseOrderItemMapper.listByOrderId(id),
      this.courseOrderProofMapper.listByOrderId(id),
      this.timeslotMapper.listByOrderId(id),
      this.entityStateLogMapper.listByEntity('COURSE_ORDER', id),
      this.deductionSliceMapper.listDetailedByOrderId(id),
      this.teacherSlotOccupancyMapper.listActiveHoldsByOrderId(id),
      this.monitorProfileMapper.findByAccountId(order.holderAccountId),
      isPreScheduled
        ? this.scheduleBatchTaskMapper.findByPreScheduledOrderId(id)
        : Promise.resolve(null),
    ]);

    const preScheduleHolds: PreScheduleHoldDto[] = isPreScheduled
      ? renewalHoldRecords.map((hold) => ({
          lessonDate: hold.lessonDate,
          slotStartAt: hold.slotStartAt,
          slotEndAt: hold.slotEndAt,
          lessonStartAt: hold.lessonStartAt,
        }))
      : [];

    return reply.status(200).send({
      data: {
        order: actor.role === 'PARENT' ? sanitizeOrderForParent(order) : order,
        items,
        proofs,
        timeslots,
        stateLogs,
        deductionSlices,
        renewalHolds: renewalHoldRecords.map((hold) =>
          mapRenewalHoldToDto(hold, order.renewalCycleStart)
        ),
        preScheduleKind: order.preScheduleKind ?? null,
        preScheduleHolds,
        linkedHybridScheduledCount: linkedHybridBatch?.scheduledCount ?? 0,
        permissions,
        referenceLeaveQuota: resolveReferenceLeaveQuota(order, timeslots),
        reconciliationSummary: buildReconciliationSummary(order, timeslots, deductionSlices),
        hasForcePriceDiff:
          order.expectedPoints !== null && order.receivedPoints !== order.expectedPoints,
        isReadOnlyCollaborator,
        holderMonitor: holderMonitor
          ? {
              id: holderMonitor.id,
              displayName: holderMonitor.displayName,
              wechatQrKey: holderMonitor.wechatQrKey,
            }
          : null,
      },
    });
  };

  addProof = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const { id } = request.params as { id: string };
    const body = request.body as AddOrderProofsInput;
    const data = await this.courseOrderService.addOrderProofs(actor, id, body.proofKeys);
    return reply.status(200).send({ data });
  };

  confirmPayment = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const { id } = request.params as { id: string };
    const body = (request.body as ConfirmPaymentInput | undefined) ?? {};
    const data = await this.courseOrderService.confirmPayment(
      actor,
      id,
      body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  deleteProof = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const { id } = request.params as { id: string };
    const { proofKey } = request.body as { proofKey: string };
    await this.courseOrderService.deleteOrderProof(actor, id, proofKey);
    return reply.status(200).send({ data: { deleted: true } });
  };

  updateAutoRenewalOrder = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const actor = this.buildActor(request);
    const { id } = request.params as { id: string };
    const body = request.body as UpdateAutoRenewalOrderInput;
    const data = await this.courseOrderService.updateAutoRenewalOrder(
      actor,
      id,
      body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  cancelOrder = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const { id } = request.params as { id: string };
    const body = request.body as CancelOrderInput;
    const data = await this.courseOrderService.cancelOrder(
      actor,
      id,
      body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  handleParentRenewalAction = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const actor = this.buildActor(request);
    const { id } = request.params as { id: string };
    const body = request.body as ParentRenewalActionInput;
    const data = await this.courseOrderService.handleParentRenewalAction(
      actor,
      id,
      body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  transferCredits = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = request.body as ReallocateCreditsInput;
    const data = await this.courseOrderService.reallocateCredits(
      actor,
      body,
      this.resolveTraceId(request)
    );
    return reply.status(201).send({ data });
  };

  searchStudentCandidates = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const query = request.query as { q: string };
    const data = await this.courseOrderService.searchStudentCandidates(query.q, actor);
    return reply.status(200).send({ data });
  };

  getStudentVerificationSummary = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const actor = this.buildActor(request);
    const { studentId } = request.params as { studentId: string };
    const data = await this.courseOrderService.getStudentOrderVerificationSummary(studentId, actor);
    return reply.status(200).send({ data });
  };

  previewDeduction = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = request.body as { studentProfileId: string };
    const data = await this.creditDeductionService.previewDeduction(body.studentProfileId, actor);
    return reply.status(200).send({ data });
  };

  createDeduction = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = request.body as CreateCreditDeductionInput;
    const data = await this.creditDeductionService.createManualDeduction(
      actor,
      body,
      this.resolveTraceId(request)
    );
    return reply.status(201).send({ data });
  };

  listDeductions = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const query = (request.query ?? {}) as SyncDeductionsQuery;
    const data = await this.creditDeductionService.syncDeductions(
      {
        cursorTs: query.cursorTs,
        cursorId: query.cursorId,
        limit: query.limit !== undefined ? Number(query.limit) : 100,
        studentProfileId: query.studentProfileId,
      },
      actor
    );
    return reply.status(200).send({ data });
  };

  getDeductionDetail = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const { id } = request.params as { id: string };
    const data = await this.creditDeductionService.getDeductionDetail(actor, id);
    return reply.status(200).send({ data });
  };
}
