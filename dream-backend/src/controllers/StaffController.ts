/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { telemetryContext } from '@topeetop/telemetry-core';
import {
  AuthAccountPort,
  MonitorHandoverWorkflow,
  MonitorService,
  PriceTierService,
  PriceTierUsageCheckPort,
  StaffLifecycleGuardPort,
  StaffRoleInvalidationPort,
  TeacherService,
  UpdateTeacherProfileInput,
} from '@topeetop/dream-core';
import type { AuthUser } from '../middlewares/auth.middleware.js';
import { AuthAccountAdapter } from '../adapters/authAccount.adapter.js';

export interface StaffControllerDeps {
  priceTierService?: PriceTierService;
  teacherService?: TeacherService;
  monitorService?: MonitorService;
  monitorHandoverWorkflow?: MonitorHandoverWorkflow;
  priceTierUsageCheckPort?: PriceTierUsageCheckPort;
  staffLifecycleGuardPort?: StaffLifecycleGuardPort;
  staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  accountLookupPort?: AuthAccountPort;
}

export class StaffController {
  private readonly priceTierService: PriceTierService;
  private readonly teacherService: TeacherService;
  private readonly monitorService: MonitorService;
  private readonly monitorHandoverWorkflow: MonitorHandoverWorkflow;

  constructor(deps: StaffControllerDeps = {}) {
    const accountLookupPort = deps.accountLookupPort ?? new AuthAccountAdapter();

    this.priceTierService =
      deps.priceTierService ??
      new PriceTierService({
        priceTierUsageCheckPort: deps.priceTierUsageCheckPort,
      });

    this.teacherService =
      deps.teacherService ??
      new TeacherService({
        staffLifecycleGuardPort: deps.staffLifecycleGuardPort,
        staffRoleInvalidationPort: deps.staffRoleInvalidationPort,
        accountLookupPort,
      });

    this.monitorService =
      deps.monitorService ??
      new MonitorService({
        staffLifecycleGuardPort: deps.staffLifecycleGuardPort,
        staffRoleInvalidationPort: deps.staffRoleInvalidationPort,
        accountLookupPort,
      });

    this.monitorHandoverWorkflow =
      deps.monitorHandoverWorkflow ??
      new MonitorHandoverWorkflow({
        staffRoleInvalidationPort: deps.staffRoleInvalidationPort,
      });
  }

  private getAuthenticatedUser(request: FastifyRequest): AuthUser {
    const user = request.user as AuthUser | undefined;
    if (!user?.id) {
      throw new ApiError('Authentication token is required', 401, 'UNAUTHORIZED');
    }
    return user;
  }

  private resolveTraceId(request: FastifyRequest): string | undefined {
    const fromContext = telemetryContext.getTraceId();
    if (fromContext) {
      return fromContext;
    }
    const header = request.headers['x-trace-id'];
    return typeof header === 'string' && header ? header : request.id;
  }

  private getMonitorProfileId(request: FastifyRequest): string {
    const monitorProfileId = request.identity?.monitorProfile?.id;
    if (!monitorProfileId) {
      throw new ApiError('Monitor profile is required', 403, 'FORBIDDEN');
    }
    return monitorProfileId;
  }

  private getTeacherProfileId(request: FastifyRequest): string {
    const teacherProfileId = request.identity?.teacherProfile?.id;
    if (!teacherProfileId) {
      throw new ApiError('Teacher profile is required', 403, 'FORBIDDEN');
    }
    return teacherProfileId;
  }

  // ==========================================
  // Public / Authenticated Teacher Directory
  // ==========================================

  getPublicTeachers = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const query = (request.query ?? {}) as { priceTierId?: string };
    const data = await this.teacherService.getPublicList({
      priceTierId: query.priceTierId,
    });
    return reply.status(200).send({ data });
  };

  // ==========================================
  // Admin Price Tiers
  // ==========================================

  listPriceTiers = async (_request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const data = await this.priceTierService.listAll();
    return reply.status(200).send({ data });
  };

  createPriceTier = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const data = await this.priceTierService.createTier(
      user.id,
      request.body,
      this.resolveTraceId(request)
    );
    return reply.status(201).send({ data });
  };

  togglePriceTierStatus = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const data = await this.priceTierService.toggleStatus(
      user.id,
      id,
      request.body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  deletePriceTier = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    await this.priceTierService.softDeleteUnusedTier(
      user.id,
      id,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data: { deleted: true } });
  };

  // ==========================================
  // Admin Teacher Management
  // ==========================================

  listAdminTeachers = async (_request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const data = await this.teacherService.listAdminTeachers();
    return reply.status(200).send({ data });
  };

  lookupTeacherAccount = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    this.getAuthenticatedUser(request);
    const data = await this.teacherService.lookupAccountByEmail(request.body);
    return reply.status(200).send({ data });
  };

  createTeacher = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const data = await this.teacherService.createTeacher(
      user.id,
      request.body,
      this.resolveTraceId(request)
    );
    return reply.status(201).send({ data });
  };

  updateAdminTeacher = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const data = await this.teacherService.updateProfile(
      user.id,
      id,
      request.body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  updateTeacherImmediatePrice = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const body = request.body as { priceTierId: string; reason?: string };
    const data = await this.teacherService.updateImmediatePrice(
      user.id,
      id,
      body.priceTierId,
      body.reason,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  scheduleTeacherPrice = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const body = request.body as { priceTierId: string; reason?: string };
    const data = await this.teacherService.scheduleNextCyclePrice(
      user.id,
      id,
      body.priceTierId,
      body.reason,
      this.resolveTraceId(request)
    );
    return reply.status(201).send({ data });
  };

  resignTeacher = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const data = await this.teacherService.scheduleResignation(
      user.id,
      id,
      request.body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  getAdminTeacherWeeklyTemplate = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const { id } = request.params as { id: string };
    const data = await this.teacherService.getWeeklyTemplateRecord(id);
    return reply.status(200).send({ data });
  };

  updateAdminTeacherWeeklyTemplate = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const body = request.body as {
      slotsByDay: Parameters<TeacherService['updateWeeklyTemplate']>[2];
      expectedVersion: number;
    };
    const data = await this.teacherService.updateWeeklyTemplate(
      user.id,
      id,
      body.slotsByDay,
      body.expectedVersion,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  // ==========================================
  // Monitor Teacher Management & Self QR
  // ==========================================

  listMonitorTeachers = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const monitorProfileId = this.getMonitorProfileId(request);
    const data = await this.teacherService.listMonitorTeachers(monitorProfileId);
    return reply.status(200).send({ data });
  };

  updateMonitorTeacher = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const monitorProfileId = this.getMonitorProfileId(request);
    const { id } = request.params as { id: string };

    await this.teacherService.assertMonitorOwnsTeacher(monitorProfileId, id);

    // Monitor cannot reassign monitorProfileId
    const sanitizedBody = { ...(request.body as UpdateTeacherProfileInput) };
    delete sanitizedBody.monitorProfileId;

    const data = await this.teacherService.updateProfile(
      user.id,
      id,
      sanitizedBody,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  updateMyMonitorQr = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const monitorProfileId = this.getMonitorProfileId(request);
    const body = request.body as { wechatQrKey: string | null };
    const data = await this.monitorService.updateMonitorQr(
      user.id,
      monitorProfileId,
      body.wechatQrKey,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  // ==========================================
  // Teacher Self Weekly Availability
  // ==========================================

  getMyWeeklyTemplate = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const teacherProfileId = this.getTeacherProfileId(request);
    const data = await this.teacherService.getWeeklyTemplateRecord(teacherProfileId);
    return reply.status(200).send({ data });
  };

  updateMyWeeklyTemplate = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const teacherProfileId = this.getTeacherProfileId(request);
    const body = request.body as {
      slotsByDay: Parameters<TeacherService['updateWeeklyTemplate']>[2];
      expectedVersion: number;
    };
    const data = await this.teacherService.updateWeeklyTemplate(
      user.id,
      teacherProfileId,
      body.slotsByDay,
      body.expectedVersion,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  // ==========================================
  // Admin Monitor Governance
  // ==========================================

  listMonitors = async (_request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const data = await this.monitorService.listMonitors();
    return reply.status(200).send({ data });
  };

  lookupMonitorAccount = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    this.getAuthenticatedUser(request);
    const data = await this.monitorService.lookupAccountByEmail(request.body);
    return reply.status(200).send({ data });
  };

  appointMonitor = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const data = await this.monitorService.appointMonitor(
      user.id,
      request.body,
      this.resolveTraceId(request)
    );
    return reply.status(201).send({ data });
  };

  updateMonitorProfile = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const data = await this.monitorService.updateProfile(
      user.id,
      id,
      request.body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  handoverMonitor = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const body = request.body as { toMonitorId: string; reason: string };
    const data = await this.monitorHandoverWorkflow.executeHandover(
      user.id,
      id,
      body.toMonitorId,
      body.reason,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  resignMonitor = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const data = await this.monitorService.startOrCompleteResignation(
      user.id,
      id,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };
}
