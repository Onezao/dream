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
  TimeslotMapper,
  type AddOrderProofsInput,
  type CancelOrderInput,
  type CourseOrderRecord,
  type CreateCreditDeductionInput,
  type CreateGroupOrderInput,
  type CreateOneOnOneOrderInput,
  type OrderActorContext,
  type OrderKind,
  type OrderStatus,
  type ParentRenewalActionInput,
  type RaiseDeductionDisputeInput,
  type ReallocateCreditsInput,
  type UpdateAutoRenewalOrderInput,
} from '@topeetop/dream-core';
import type { AuthUser } from '../middlewares/auth.middleware.js';

export interface OrdersControllerDeps {
  courseOrderService?: CourseOrderService;
  creditDeductionService?: CreditDeductionService;
  courseOrderMapper?: CourseOrderMapper;
  courseOrderItemMapper?: CourseOrderItemMapper;
  courseOrderProofMapper?: CourseOrderProofMapper;
  timeslotMapper?: TimeslotMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  deductionSliceMapper?: CreditDeductionOrderSliceMapper;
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

function sanitizeOrderForParent(order: CourseOrderRecord): CourseOrderRecord {
  return {
    ...order,
    forceSubmitReason: null,
  };
}

/**
 * HTTP controller for M2A Course Orders, Reallocations, and M2B Credit Deductions (`/api/dream/v1/orders/*`).
 */
export class OrdersController {
  private readonly courseOrderService: CourseOrderService;
  private readonly creditDeductionService: CreditDeductionService;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly courseOrderItemMapper: CourseOrderItemMapper;
  private readonly courseOrderProofMapper: CourseOrderProofMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly deductionSliceMapper: CreditDeductionOrderSliceMapper;

  constructor(deps: OrdersControllerDeps = {}) {
    this.courseOrderService = deps.courseOrderService ?? new CourseOrderService();
    this.creditDeductionService = deps.creditDeductionService ?? new CreditDeductionService();
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper();
    this.courseOrderItemMapper = deps.courseOrderItemMapper ?? new CourseOrderItemMapper();
    this.courseOrderProofMapper = deps.courseOrderProofMapper ?? new CourseOrderProofMapper();
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper();
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper();
    this.deductionSliceMapper =
      deps.deductionSliceMapper ?? new CreditDeductionOrderSliceMapper();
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
          items: items.map(sanitizeOrderForParent),
          limit,
          offset,
        },
      });
    }

    const holderFilter =
      actor.role === 'MONITOR' ? actor.accountId : query.holderAccountId;

    const items = await this.courseOrderMapper.listByFilter({
      status: query.status,
      orderKind: query.orderKind,
      studentProfileId: query.studentProfileId,
      holderAccountId: holderFilter,
      limit,
      offset,
    });

    return reply.status(200).send({
      data: {
        items,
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

    if (actor.role === 'PARENT') {
      if (order.orderKind !== 'ONE_ON_ONE' || order.parentAccountId !== actor.accountId) {
        throw new ApiError('Order not found', 404, 'ORDER_NOT_FOUND');
      }
    } else if (actor.role === 'MONITOR' && order.holderAccountId !== actor.accountId) {
      throw new ApiError('Not authorized to view this order', 403, 'FORBIDDEN_NOT_HOLDER');
    }

    const [items, proofs, timeslots, stateLogs, deductionSlices] = await Promise.all([
      this.courseOrderItemMapper.listByOrderId(id),
      this.courseOrderProofMapper.listByOrderId(id),
      this.timeslotMapper.listByOrderId(id),
      this.entityStateLogMapper.listByEntity('COURSE_ORDER', id),
      this.deductionSliceMapper.listByOrderId(id),
    ]);

    return reply.status(200).send({
      data: {
        order: actor.role === 'PARENT' ? sanitizeOrderForParent(order) : order,
        items,
        proofs,
        timeslots,
        stateLogs,
        deductionSlices,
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
    const data = await this.courseOrderService.confirmPayment(
      actor,
      id,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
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
    const body = request.body as { studentProfileId: string };
    const data = await this.creditDeductionService.previewDeduction(body.studentProfileId);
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

  raiseDispute = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const { id } = request.params as { id: string };
    const body = request.body as RaiseDeductionDisputeInput;
    const data = await this.creditDeductionService.raiseDispute(
      actor,
      id,
      body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  resolveDispute = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const { id } = request.params as { id: string };
    const data = await this.creditDeductionService.resolveDispute(
      actor,
      id,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };
}
