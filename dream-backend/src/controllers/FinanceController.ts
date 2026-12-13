/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { telemetryContext } from '@topeetop/telemetry-core';
import {
  AnomalyRefundService,
  TeacherSalaryService,
  TransferCollectionService,
  type AddSalaryAdjustmentInput,
  type AnomalyRefundInput,
  type BatchReleaseSalaryInput,
  type CreateResignationHandoverInput,
  type MarkSalaryPaidInput,
  type RejectTransferOrderInput,
  type SettlementActorContext,
  type SettlementActorRole,
  type SubmitTransferProofInput,
  type TeacherSalaryReportStatus,
  type TransferOrderStatus,
  type TransferOrderType,
  type UpdateSalaryRatesInput,
  type VoidTransferOrderInput,
} from '@topeetop/dream-core';
import type { AuthUser } from '../middlewares/auth.middleware.js';

export interface FinanceControllerDeps {
  anomalyRefundService?: AnomalyRefundService;
  transferCollectionService?: TransferCollectionService;
  teacherSalaryService?: TeacherSalaryService;
}

export interface ListTransferOrdersQuery {
  type?: 'WEEKLY' | 'RESIGNATION' | 'RESIGNATION_HANDOVER';
  status?: TransferOrderStatus;
  overdueOnly?: boolean;
}

export interface ListSalaryReportsQuery {
  weekStart?: string;
  onlyIrregular?: boolean;
  status?: TeacherSalaryReportStatus;
}

/**
 * HTTP controller for M5 Settlement & Reconciliation (`/api/dream/v1/finance/*`).
 */
export class FinanceController {
  private readonly anomalyRefundService: AnomalyRefundService;
  private readonly transferCollectionService: TransferCollectionService;
  private readonly teacherSalaryService: TeacherSalaryService;

  constructor(deps: FinanceControllerDeps = {}) {
    this.anomalyRefundService = deps.anomalyRefundService ?? new AnomalyRefundService();
    this.transferCollectionService =
      deps.transferCollectionService ?? new TransferCollectionService();
    this.teacherSalaryService = deps.teacherSalaryService ?? new TeacherSalaryService();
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

  private buildActor(
    request: FastifyRequest,
    preferredOrder: SettlementActorRole[] = ['ADMIN', 'MONITOR', 'TEACHER']
  ): SettlementActorContext {
    const accountId = this.getAuthenticatedAccountId(request);
    const roles = this.getEffectiveRoles(request);
    const isPermanentSuperAdmin = Boolean(request.identity?.adminAccount?.isPermanentPrimary);
    const teacherId = request.identity?.teacherProfile?.id;

    let resolvedRole: SettlementActorRole = 'MONITOR';
    for (const candidate of preferredOrder) {
      if (candidate === 'ADMIN' && roles.includes('admin')) {
        resolvedRole = 'ADMIN';
        break;
      }
      if (candidate === 'MONITOR' && roles.includes('monitor')) {
        resolvedRole = 'MONITOR';
        break;
      }
      if (candidate === 'TEACHER' && roles.includes('teacher')) {
        resolvedRole = 'TEACHER';
        break;
      }
    }

    const displayName =
      resolvedRole === 'ADMIN'
        ? request.identity?.adminAccount?.displayName
        : resolvedRole === 'MONITOR'
          ? request.identity?.monitorProfile?.displayName
          : request.identity?.teacherProfile?.displayName;

    return {
      accountId,
      displayName,
      role: resolvedRole,
      isPermanentSuperAdmin: resolvedRole === 'ADMIN' ? isPermanentSuperAdmin : false,
      teacherId,
    };
  }

  private getTraceId(request: FastifyRequest): string | undefined {
    const ctxTrace = telemetryContext.getTraceId();
    if (ctxTrace) {
      return ctxTrace;
    }
    const header = request.headers['x-trace-id'];
    return typeof header === 'string' && header.trim() ? header.trim() : undefined;
  }

  getResignationHandoverPreview = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const actor = this.buildActor(request, ['ADMIN']);
    const query = request.query as { monitorAccountId: string };
    const preview = await this.transferCollectionService.getResignationHandoverPreview(
      query.monitorAccountId,
      actor
    );
    reply.status(200).send(preview);
  };

  executeAnomalyRefund = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request, ['ADMIN', 'MONITOR']);
    const body = request.body as AnomalyRefundInput;
    const result = await this.anomalyRefundService.executeAnomalyRefund(
      body,
      actor,
      this.getTraceId(request)
    );
    reply.status(200).send(result);
  };

  listTransferOrders = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request, ['ADMIN', 'MONITOR']);
    const q = request.query as ListTransferOrdersQuery;
    const orderType: TransferOrderType | undefined =
      q.type === 'RESIGNATION'
        ? 'RESIGNATION_HANDOVER'
        : (q.type as TransferOrderType | undefined);

    const orders = await this.transferCollectionService.listTransferOrders(
      {
        orderType,
        status: q.status,
        overdueOnly: q.overdueOnly,
      },
      actor
    );
    reply.status(200).send({ orders });
  };

  getTransferOrderDetail = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request, ['ADMIN', 'MONITOR']);
    const params = request.params as { id: string };
    const detail = await this.transferCollectionService.getTransferOrderDetail(params.id, actor);
    reply.status(200).send(detail);
  };

  submitTransferProof = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request, ['ADMIN', 'MONITOR']);
    const params = request.params as { id: string };
    const body = request.body as SubmitTransferProofInput;
    const order = await this.transferCollectionService.submitProof(
      params.id,
      body,
      actor,
      this.getTraceId(request)
    );
    reply.status(200).send({ order });
  };

  directReconcile = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request, ['ADMIN']);
    const params = request.params as { id: string };
    const order = await this.transferCollectionService.directReconcile(
      params.id,
      actor,
      this.getTraceId(request)
    );
    reply.status(200).send({ order });
  };

  approveTransferOrder = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request, ['ADMIN']);
    const params = request.params as { id: string };
    const order = await this.transferCollectionService.approveTransferOrder(
      params.id,
      actor,
      this.getTraceId(request)
    );
    reply.status(200).send({ order });
  };

  rejectTransferOrder = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request, ['ADMIN']);
    const params = request.params as { id: string };
    const body = request.body as RejectTransferOrderInput;
    const order = await this.transferCollectionService.rejectTransferOrder(
      params.id,
      body,
      actor,
      this.getTraceId(request)
    );
    reply.status(200).send({ order });
  };

  voidTransferOrder = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request, ['ADMIN', 'MONITOR']);
    const params = request.params as { id: string };
    const body = request.body as VoidTransferOrderInput;
    const order = await this.transferCollectionService.voidDraft(
      params.id,
      body,
      actor,
      this.getTraceId(request)
    );
    reply.status(200).send({ order });
  };

  createResignationHandover = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const actor = this.buildActor(request, ['ADMIN', 'MONITOR']);
    const body = request.body as CreateResignationHandoverInput;
    const order = await this.transferCollectionService.createResignationHandover(
      body,
      actor,
      this.getTraceId(request)
    );
    reply.status(201).send({ order });
  };

  listSalaryReports = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request, ['ADMIN', 'TEACHER']);
    const q = request.query as ListSalaryReportsQuery;
    const reports = await this.teacherSalaryService.listSalaryReports(
      {
        weekStartDate: q.weekStart,
        onlyIrregular: q.onlyIrregular,
        status: q.status,
      },
      actor
    );
    reply.status(200).send({ reports });
  };

  getSalaryReportDetail = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request, ['ADMIN', 'TEACHER']);
    const params = request.params as { id: string };
    const detail = await this.teacherSalaryService.getSalaryReportDetail(params.id, actor);
    reply.status(200).send(detail);
  };

  updateSalaryRates = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request, ['ADMIN']);
    const params = request.params as { id: string };
    const body = request.body as UpdateSalaryRatesInput;
    const report = await this.teacherSalaryService.updateRates(params.id, body, actor);
    reply.status(200).send({ report });
  };

  addSalaryAdjustment = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request, ['ADMIN']);
    const params = request.params as { id: string };
    const body = request.body as AddSalaryAdjustmentInput;
    const report = await this.teacherSalaryService.addAdjustment(params.id, body, actor);
    reply.status(201).send({ report });
  };

  batchReleaseSalaryReports = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const actor = this.buildActor(request, ['ADMIN']);
    const body = request.body as BatchReleaseSalaryInput;
    const reports = await this.teacherSalaryService.batchRelease(body, actor);
    reply.status(200).send({ reports });
  };

  markSalaryPaid = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request, ['ADMIN']);
    const params = request.params as { id: string };
    const body = request.body as MarkSalaryPaidInput;
    const report = await this.teacherSalaryService.markPaid(
      params.id,
      body,
      actor,
      this.getTraceId(request)
    );
    reply.status(200).send({ report });
  };
}
