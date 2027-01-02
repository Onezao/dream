/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { telemetryContext } from '@topeetop/telemetry-core';
import {
  AuthAccountPort,
  BindTeacherAccountInput,
  M4NotificationPort,
  MonitorHandoverWorkflow,
  MonitorService,
  PriceTierService,
  PriceTierUsageCheckPort,
  StaffLifecycleGuardPort,
  StaffRoleInvalidationPort,
  TeacherGalleryPhoto,
  TeacherService,
  UpdateTeacherProfileInput,
} from '@topeetop/dream-core';
import { getIdentityContextService, type AuthUser } from '../middlewares/auth.middleware.js';
import { AuthAccountAdapter } from '../adapters/authAccount.adapter.js';
import { getConfig } from '../config/env.config.js';

export interface StaffControllerDeps {
  priceTierService?: PriceTierService;
  teacherService?: TeacherService;
  monitorService?: MonitorService;
  monitorHandoverWorkflow?: MonitorHandoverWorkflow;
  priceTierUsageCheckPort?: PriceTierUsageCheckPort;
  staffLifecycleGuardPort?: StaffLifecycleGuardPort;
  staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  accountLookupPort?: AuthAccountPort;
  m4NotificationPort?: M4NotificationPort;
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
        m4NotificationPort: deps.m4NotificationPort,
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

  /**
   * Fail-closed permanent master admin check backed by a live DB read.
   * Ordinary admins (403) or any identity service error degrade to `false`.
   */
  private async resolveIncludePlaintextEmail(accountId: string): Promise<boolean> {
    try {
      await getIdentityContextService().verifyPermanentMasterAdminFromDb(accountId);
      return true;
    } catch {
      return false;
    }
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

  private assertMonitorNotFrozenFast(request: FastifyRequest): string {
    const monitorProfile = request.identity?.monitorProfile;
    if (!monitorProfile?.id) {
      throw new ApiError('Monitor profile is required', 403, 'FORBIDDEN');
    }
    if (monitorProfile.status === 'HANDOVER_FROZEN') {
      throw new ApiError(
        'Handover-frozen monitor cannot modify teachers',
        403,
        'MONITOR_HANDOVER_FROZEN'
      );
    }
    return monitorProfile.id;
  }

  private getTeacherProfileId(request: FastifyRequest): string {
    const teacherProfileId = request.identity?.teacherProfile?.id;
    if (!teacherProfileId) {
      throw new ApiError('Teacher profile is required', 403, 'FORBIDDEN');
    }
    return teacherProfileId;
  }

  private getPublicAssetDomain(): string {
    try {
      const raw = getConfig().S3_PUB_PUBLIC_DOMAIN;
      return typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
    } catch {
      return '';
    }
  }

  private resolvePublicMediaUrl(
    key: string | null | undefined,
    publicDomain: string
  ): string | null {
    if (!key || !key.trim()) {
      return null;
    }
    const trimmed = key.trim();
    if (/^(https?:\/\/|data:|\/)/i.test(trimmed)) {
      return trimmed;
    }
    if (!publicDomain) {
      return null;
    }
    return `${publicDomain}/${trimmed.replace(/^\/+/, '')}`;
  }

  private hydrateTeacherMediaUrls<
    T extends {
      photoKey?: string | null;
      videoKey?: string | null;
      galleryPhotos?: TeacherGalleryPhoto[];
    },
  >(teacher: T): T & { photoUrl: string | null; videoUrl: string | null } {
    const publicDomain = this.getPublicAssetDomain();
    const photoUrl = this.resolvePublicMediaUrl(teacher.photoKey, publicDomain);
    const videoUrl = this.resolvePublicMediaUrl(teacher.videoKey, publicDomain);

    if (!Array.isArray(teacher.galleryPhotos)) {
      return {
        ...teacher,
        photoUrl,
        videoUrl,
      };
    }

    const galleryPhotos = teacher.galleryPhotos.map((photo) => {
      const resolvedUrl = this.resolvePublicMediaUrl(photo.key, publicDomain);
      if (resolvedUrl) {
        return {
          ...photo,
          url: resolvedUrl,
        };
      }
      const { url: _ignoredUrl, ...rest } = photo;
      return rest;
    });

    return {
      ...teacher,
      photoUrl,
      videoUrl,
      galleryPhotos,
    };
  }

  // ==========================================
  // Public / Authenticated Teacher Directory
  // ==========================================

  getPublicTeachers = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const query = (request.query ?? {}) as { priceTierId?: string };
    const list = await this.teacherService.getPublicList({
      priceTierId: query.priceTierId,
    });
    const data = list.map((item) => this.hydrateTeacherMediaUrls(item));
    return reply.status(200).send({ data });
  };

  getTeacherClassinQrKey = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const data = await this.teacherService.getClassinQrKeyForParent(user.id, id);
    return reply.status(200).send({ data });
  };

  // ==========================================
  // Shared Price Tier Catalog (Non-Teacher Roles)
  // ==========================================

  listPriceTierCatalog = async (
    _request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const data = await this.priceTierService.listCatalog();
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

  listAdminTeachers = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const includePlaintextEmail = await this.resolveIncludePlaintextEmail(user.id);
    const list = await this.teacherService.listAdminTeachers({ includePlaintextEmail });
    const projected = includePlaintextEmail
      ? list
      : list.map((item) => ({ ...item, emailPlaintext: null }));
    const data = projected.map((item) => this.hydrateTeacherMediaUrls(item));
    return reply.status(200).send({ data });
  };

  getAdminTeacherById = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const includePlaintextEmail = await this.resolveIncludePlaintextEmail(user.id);
    const item = await this.teacherService.getAdminTeacherById(id, { includePlaintextEmail });
    const projected = includePlaintextEmail ? item : { ...item, emailPlaintext: null };
    const data = this.hydrateTeacherMediaUrls(projected);
    return reply.status(200).send({ data });
  };

  lookupTeacherAccount = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    this.getAuthenticatedUser(request);
    const data = await this.teacherService.lookupAccountByEmail(request.body);
    return reply.status(200).send({ data });
  };

  createTeacher = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const created = await this.teacherService.createTeacher(
      user.id,
      request.body,
      this.resolveTraceId(request)
    );
    const data = this.hydrateTeacherMediaUrls(created);
    return reply.status(201).send({ data });
  };

  bindTeacherAccount = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const body = request.body as BindTeacherAccountInput;
    const updated = await this.teacherService.bindAccount(
      user.id,
      id,
      body,
      this.resolveTraceId(request)
    );
    const data = this.hydrateTeacherMediaUrls(updated);
    return reply.status(200).send({ data });
  };

  updateAdminTeacher = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const updated = await this.teacherService.updateProfile(
      user.id,
      id,
      request.body,
      this.resolveTraceId(request)
    );
    const data = this.hydrateTeacherMediaUrls(updated);
    return reply.status(200).send({ data });
  };

  updateTeacherImmediatePrice = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const body = request.body as { priceTierId: string; reason?: string };
    const updated = await this.teacherService.updateImmediatePrice(
      user.id,
      id,
      body.priceTierId,
      body.reason,
      this.resolveTraceId(request)
    );
    const data = this.hydrateTeacherMediaUrls(updated);
    return reply.status(200).send({ data });
  };

  scheduleTeacherPrice = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const body = request.body as {
      priceTierId: string;
      reason?: string;
      confirmOverwrite?: boolean;
    };
    const traceId = this.resolveTraceId(request);
    const data =
      body.confirmOverwrite !== undefined
        ? await this.teacherService.scheduleNextCyclePrice(
            user.id,
            id,
            body.priceTierId,
            body.reason,
            traceId,
            body.confirmOverwrite
          )
        : await this.teacherService.scheduleNextCyclePrice(
            user.id,
            id,
            body.priceTierId,
            body.reason,
            traceId
          );
    return reply.status(201).send({ data });
  };

  cancelScheduledTeacherPrice = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { reason?: string };
    await this.teacherService.cancelScheduledPrice(
      user.id,
      id,
      body.reason,
      this.resolveTraceId(request)
    );
    return reply.status(204).send();
  };

  resignTeacher = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const updated = await this.teacherService.scheduleResignation(
      user.id,
      id,
      request.body,
      this.resolveTraceId(request)
    );
    const data = this.hydrateTeacherMediaUrls(updated);
    return reply.status(200).send({ data });
  };

  rescheduleTeacherResignation = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const updated = await this.teacherService.rescheduleResignation(
      user.id,
      id,
      request.body,
      this.resolveTraceId(request)
    );
    const data = this.hydrateTeacherMediaUrls(updated);
    return reply.status(200).send({ data });
  };

  cancelTeacherResignation = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { reason?: string };
    const updated = await this.teacherService.cancelResignation(
      user.id,
      id,
      body.reason,
      this.resolveTraceId(request)
    );
    const data = this.hydrateTeacherMediaUrls(updated);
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
      confirmConflicts?: boolean;
    };
    const data = await this.teacherService.updateWeeklyTemplate(
      user.id,
      id,
      body.slotsByDay,
      body.expectedVersion,
      this.resolveTraceId(request),
      { confirmConflicts: body.confirmConflicts }
    );
    return reply.status(200).send({ data });
  };

  // ==========================================
  // Monitor Teacher Management & Self QR
  // ==========================================

  listMonitorActivePriceTiers = async (
    _request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const data = await this.priceTierService.listActive();
    return reply.status(200).send({ data });
  };

  listMonitorTeachers = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const monitorProfileId = this.getMonitorProfileId(request);
    const list = await this.teacherService.listMonitorTeachers(monitorProfileId);
    const stripped = list.map((item) => {
      const { emailPlaintext: _ignoredPlaintext, ...rest } = item as typeof item & {
        emailPlaintext?: unknown;
      };
      return rest;
    });
    const data = stripped.map((item) => this.hydrateTeacherMediaUrls(item));
    return reply.status(200).send({ data });
  };

  getMonitorTeacherById = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const monitorProfileId = this.getMonitorProfileId(request);
    const { id } = request.params as { id: string };
    const item = await this.teacherService.getMonitorTeacherById(monitorProfileId, id);
    const { emailPlaintext: _ignoredPlaintext, ...rest } = item as typeof item & {
      emailPlaintext?: unknown;
    };
    const data = this.hydrateTeacherMediaUrls(rest);
    return reply.status(200).send({ data });
  };

  private resolveStaffActor(request: FastifyRequest): {
    accountId: string;
    role: 'admin' | 'monitor';
    monitorProfileId?: string | null;
  } {
    const user = this.getAuthenticatedUser(request);
    const effectiveRoles = request.identity?.effectiveRoles ?? [];
    if (effectiveRoles.includes('admin')) {
      return {
        accountId: user.id,
        role: 'admin',
        monitorProfileId: request.identity?.monitorProfile?.id ?? null,
      };
    }
    if (effectiveRoles.includes('monitor')) {
      const monitorProfileId = this.assertMonitorNotFrozenFast(request);
      return {
        accountId: user.id,
        role: 'monitor',
        monitorProfileId,
      };
    }
    throw new ApiError('Insufficient permissions', 403, 'FORBIDDEN');
  }

  activateInactiveTeacher = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const actor = this.resolveStaffActor(request);
    const { id } = request.params as { id: string };
    const updated = await this.teacherService.activateInactiveTeacher(
      actor,
      id,
      this.resolveTraceId(request)
    );
    const data = this.hydrateTeacherMediaUrls(updated);
    return reply.status(200).send({ data });
  };

  deleteInactiveTeacher = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const actor = this.resolveStaffActor(request);
    const { id } = request.params as { id: string };
    await this.teacherService.deleteInactiveTeacher(
      actor,
      id,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data: { deleted: true } });
  };

  updateMonitorTeacher = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const monitorProfileId = this.assertMonitorNotFrozenFast(request);
    const { id } = request.params as { id: string };

    await this.teacherService.assertMonitorActiveForWrite(monitorProfileId);
    await this.teacherService.assertMonitorOwnsTeacher(monitorProfileId, id);

    // Monitor cannot reassign monitorProfileId
    const sanitizedBody = { ...(request.body as UpdateTeacherProfileInput) };
    delete sanitizedBody.monitorProfileId;

    const updated = await this.teacherService.updateProfile(
      user.id,
      id,
      sanitizedBody,
      this.resolveTraceId(request)
    );
    const data = this.hydrateTeacherMediaUrls(updated);
    return reply.status(200).send({ data });
  };

  getMonitorTeacherWeeklyTemplate = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const monitorProfileId = this.getMonitorProfileId(request);
    const { id } = request.params as { id: string };
    await this.teacherService.assertMonitorOwnsTeacher(monitorProfileId, id);
    const data = await this.teacherService.getWeeklyTemplateRecord(id);
    return reply.status(200).send({ data });
  };

  updateMonitorTeacherWeeklyTemplate = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const monitorProfileId = this.assertMonitorNotFrozenFast(request);
    const { id } = request.params as { id: string };

    await this.teacherService.assertMonitorActiveForWrite(monitorProfileId);
    await this.teacherService.assertMonitorOwnsTeacher(monitorProfileId, id);

    const body = request.body as {
      slotsByDay: Parameters<TeacherService['updateWeeklyTemplate']>[2];
      expectedVersion: number;
      confirmConflicts?: boolean;
    };
    const data = await this.teacherService.updateWeeklyTemplate(
      user.id,
      id,
      body.slotsByDay,
      body.expectedVersion,
      this.resolveTraceId(request),
      { confirmConflicts: body.confirmConflicts }
    );
    return reply.status(200).send({ data });
  };

  updateMyMonitorQr = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const monitorProfileId = request.identity?.monitorProfile?.id;
    const body = request.body as { wechatQrKey: string | null };
    const traceId = this.resolveTraceId(request);

    if (monitorProfileId) {
      const data = await this.monitorService.updateMonitorQr(
        user.id,
        monitorProfileId,
        body.wechatQrKey,
        traceId
      );
      return reply.status(200).send({ data });
    }

    if (request.identity?.effectiveRoles?.includes('admin')) {
      const displayName = (
        request.identity?.adminAccount?.displayName?.trim() ||
        user.email ||
        'Admin'
      ).slice(0, 64);
      const data = await this.monitorService.updateOwnQr(
        user.id,
        body.wechatQrKey,
        displayName,
        traceId
      );
      return reply.status(200).send({ data });
    }

    throw new ApiError('Monitor profile is required', 403, 'FORBIDDEN');
  };

  // ==========================================
  // Teacher Self Profile & Weekly Availability
  // ==========================================

  getMyProfile = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const teacherProfileId = this.getTeacherProfileId(request);
    const profile = await this.teacherService.getSelfProfile(teacherProfileId);
    const data = this.hydrateTeacherMediaUrls(profile);
    return reply.status(200).send({ data });
  };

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
      confirmConflicts?: boolean;
    };
    const data = await this.teacherService.updateWeeklyTemplate(
      user.id,
      teacherProfileId,
      body.slotsByDay,
      body.expectedVersion,
      this.resolveTraceId(request),
      { confirmConflicts: body.confirmConflicts }
    );
    return reply.status(200).send({ data });
  };

  // ==========================================
  // Admin Monitor Governance
  // ==========================================

  listMonitors = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const includePlaintextEmail = await this.resolveIncludePlaintextEmail(user.id);
    const list = await this.monitorService.listMonitors({ includePlaintextEmail });
    const data = includePlaintextEmail
      ? list
      : list.map((item) => ({ ...item, emailPlaintext: null }));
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

  cancelMonitorHandover = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { reason?: string };
    const data = await this.monitorHandoverWorkflow.cancelHandover(
      user.id,
      id,
      body.reason,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  resignMonitor = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { reason?: string };
    const data = await this.monitorService.startOrCompleteResignation(
      user.id,
      id,
      body.reason,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };
}
