/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyPluginAsync } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AppointMonitorSchema,
  AuthAccountPort,
  BindTeacherAccountSchema,
  CreatePriceTierSchema,
  CreateTeacherSchema,
  LookupStaffAccountByEmailSchema,
  M4NotificationPort,
  MonitorHandoverCancelSchema,
  MonitorHandoverWorkflow,
  MonitorResignBodySchema,
  MonitorService,
  ParentBrowseGateService,
  PriceTierService,
  PriceTierUsageCheckPort,
  StaffLifecycleGuardPort,
  StaffRoleInvalidationPort,
  TeacherResignationSchema,
  TeacherService,
  UpdateMonitorProfileSchema,
  UpdatePriceTierStatusSchema,
  UpdateTeacherProfileSchema,
  UpdateTeacherWeeklyTemplateSchema,
} from '@topeetop/dream-core';
import {
  authenticateAndResolveProfile,
  createRequireParentBrowseUnlocked,
  requirePermanentMasterAdmin,
  requireRole,
  verifyActiveAccount,
} from '../middlewares/auth.middleware.js';
import { StaffController } from '../controllers/StaffController.js';

export interface StaffRouteOptions {
  priceTierService?: PriceTierService;
  teacherService?: TeacherService;
  monitorService?: MonitorService;
  monitorHandoverWorkflow?: MonitorHandoverWorkflow;
  priceTierUsageCheckPort?: PriceTierUsageCheckPort;
  staffLifecycleGuardPort?: StaffLifecycleGuardPort;
  staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  accountLookupPort?: AuthAccountPort;
  m4NotificationPort?: M4NotificationPort;
  parentBrowseGateService?: ParentBrowseGateService;
}

const IdParamsSchema = z.object({
  id: z.string().trim().min(1).max(32),
});

const PublicTeacherQuerySchema = z.object({
  priceTierId: z.string().trim().min(1).max(12).optional(),
});

const TeacherPriceChangeBodySchema = z.object({
  priceTierId: z.string().trim().min(1).max(12),
  reason: z.string().trim().max(500).optional(),
  confirmOverwrite: z.boolean().optional(),
});

const MonitorHandoverBodySchema = z.object({
  toMonitorId: z.string().trim().min(1).max(12),
  reason: z.string().trim().min(1).max(500),
});

const UpdateMonitorQrBodySchema = z.object({
  wechatQrKey: z.string().trim().max(255).nullable(),
});

const CancelTeacherResignationBodySchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

const CancelPriceScheduleBodySchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

export const staffRoutes: FastifyPluginAsync<StaffRouteOptions> = async (
  fastify,
  options
): Promise<void> => {
  const controller = new StaffController({
    priceTierService: options?.priceTierService,
    teacherService: options?.teacherService,
    monitorService: options?.monitorService,
    monitorHandoverWorkflow: options?.monitorHandoverWorkflow,
    priceTierUsageCheckPort: options?.priceTierUsageCheckPort,
    staffLifecycleGuardPort: options?.staffLifecycleGuardPort,
    staffRoleInvalidationPort: options?.staffRoleInvalidationPort,
    accountLookupPort: options?.accountLookupPort,
    m4NotificationPort: options?.m4NotificationPort,
  });

  const requireParentBrowseUnlocked = createRequireParentBrowseUnlocked(
    options?.parentBrowseGateService ?? new ParentBrowseGateService()
  );
  const server = fastify.withTypeProvider<ZodTypeProvider>();
  server.addHook('preHandler', authenticateAndResolveProfile);

  // ==========================================
  // Public / Authenticated Teacher Directory
  // ==========================================

  server.get(
    '/teachers/public',
    {
      preHandler: [requireParentBrowseUnlocked],
      schema: { querystring: PublicTeacherQuerySchema },
    },
    controller.getPublicTeachers
  );

  server.get(
    '/teachers/:id/classin-qr-key',
    {
      preHandler: [requireParentBrowseUnlocked],
      schema: { params: IdParamsSchema },
    },
    controller.getTeacherClassinQrKey
  );

  // ==========================================
  // Shared Price Tier Catalog (Non-Teacher Roles)
  // ==========================================

  // Intentionally NOT gated by requireParentBrowseUnlocked: unpurchased parents
  // need generic tier icons for orders and assets.
  server.get(
    '/price-tiers/catalog',
    {
      preHandler: [requireRole(['admin', 'monitor', 'parent'])],
    },
    controller.listPriceTierCatalog
  );

  // ==========================================
  // Admin Price Tiers (Permanent Master Admin Only)
  // ==========================================

  server.get(
    '/admin/price-tiers',
    {
      preHandler: [requirePermanentMasterAdmin],
    },
    controller.listPriceTiers
  );

  server.post(
    '/admin/price-tiers',
    {
      preHandler: [requirePermanentMasterAdmin, verifyActiveAccount],
      schema: { body: CreatePriceTierSchema },
    },
    controller.createPriceTier
  );

  server.patch(
    '/admin/price-tiers/:id/status',
    {
      preHandler: [requirePermanentMasterAdmin, verifyActiveAccount],
      schema: { params: IdParamsSchema, body: UpdatePriceTierStatusSchema },
    },
    controller.togglePriceTierStatus
  );

  server.delete(
    '/admin/price-tiers/:id',
    {
      preHandler: [requirePermanentMasterAdmin, verifyActiveAccount],
      schema: { params: IdParamsSchema },
    },
    controller.deletePriceTier
  );

  // ==========================================
  // Admin Teacher Management
  // ==========================================

  server.get(
    '/admin/teachers',
    {
      preHandler: [requireRole('admin')],
    },
    controller.listAdminTeachers
  );

  server.get(
    '/admin/teachers/:id',
    {
      preHandler: [requireRole('admin')],
      schema: { params: IdParamsSchema },
    },
    controller.getAdminTeacherById
  );

  server.post(
    '/admin/teachers/lookup',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { body: LookupStaffAccountByEmailSchema },
    },
    controller.lookupTeacherAccount
  );

  server.post(
    '/admin/teachers',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { body: CreateTeacherSchema },
    },
    controller.createTeacher
  );

  server.patch(
    '/admin/teachers/:id',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: UpdateTeacherProfileSchema },
    },
    controller.updateAdminTeacher
  );

  server.post(
    '/admin/teachers/:id/bind-account',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: BindTeacherAccountSchema },
    },
    controller.bindTeacherAccount
  );

  server.put(
    '/admin/teachers/:id/price/immediate',
    {
      preHandler: [requirePermanentMasterAdmin, verifyActiveAccount],
      schema: { params: IdParamsSchema, body: TeacherPriceChangeBodySchema },
    },
    controller.updateTeacherImmediatePrice
  );

  server.post(
    '/admin/teachers/:id/price/schedule',
    {
      preHandler: [requirePermanentMasterAdmin, verifyActiveAccount],
      schema: { params: IdParamsSchema, body: TeacherPriceChangeBodySchema },
    },
    controller.scheduleTeacherPrice
  );

  server.delete(
    '/admin/teachers/:id/price/schedule',
    {
      preHandler: [requirePermanentMasterAdmin, verifyActiveAccount],
      schema: { params: IdParamsSchema, body: CancelPriceScheduleBodySchema.nullish() },
    },
    controller.cancelScheduledTeacherPrice
  );

  server.post(
    '/admin/teachers/:id/resign',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: TeacherResignationSchema },
    },
    controller.resignTeacher
  );

  server.patch(
    '/admin/teachers/:id/resign',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: TeacherResignationSchema },
    },
    controller.rescheduleTeacherResignation
  );

  server.delete(
    '/admin/teachers/:id/resign',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: CancelTeacherResignationBodySchema.nullish() },
    },
    controller.cancelTeacherResignation
  );

  server.get(
    '/admin/teachers/:id/weekly-template',
    {
      preHandler: [requireRole('admin')],
      schema: { params: IdParamsSchema },
    },
    controller.getAdminTeacherWeeklyTemplate
  );

  server.put(
    '/admin/teachers/:id/weekly-template',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: UpdateTeacherWeeklyTemplateSchema },
    },
    controller.updateAdminTeacherWeeklyTemplate
  );

  // ==========================================
  // Monitor Teacher Management & Self QR
  // ==========================================

  server.get(
    '/monitor/price-tiers',
    {
      preHandler: [requireRole('monitor')],
    },
    controller.listMonitorActivePriceTiers
  );

  server.get(
    '/monitor/teachers',
    {
      preHandler: [requireRole('monitor')],
    },
    controller.listMonitorTeachers
  );

  server.get(
    '/monitor/teachers/:id',
    {
      preHandler: [requireRole('monitor')],
      schema: { params: IdParamsSchema },
    },
    controller.getMonitorTeacherById
  );

  server.post(
    '/staff/teachers/:id/activate',
    {
      preHandler: [requireRole(['admin', 'monitor']), verifyActiveAccount],
      schema: { params: IdParamsSchema },
    },
    controller.activateInactiveTeacher
  );

  server.delete(
    '/staff/teachers/:id/inactive',
    {
      preHandler: [requireRole(['admin', 'monitor']), verifyActiveAccount],
      schema: { params: IdParamsSchema },
    },
    controller.deleteInactiveTeacher
  );

  server.patch(
    '/monitor/teachers/:id',
    {
      preHandler: [requireRole('monitor'), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: UpdateTeacherProfileSchema },
    },
    controller.updateMonitorTeacher
  );

  server.get(
    '/monitor/teachers/:id/weekly-template',
    {
      preHandler: [requireRole('monitor')],
      schema: { params: IdParamsSchema },
    },
    controller.getMonitorTeacherWeeklyTemplate
  );

  server.put(
    '/monitor/teachers/:id/weekly-template',
    {
      preHandler: [requireRole('monitor'), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: UpdateTeacherWeeklyTemplateSchema },
    },
    controller.updateMonitorTeacherWeeklyTemplate
  );

  server.patch(
    '/monitor/me/qr',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: { body: UpdateMonitorQrBodySchema },
    },
    controller.updateMyMonitorQr
  );

  // ==========================================
  // Teacher Self Profile & Weekly Availability
  // ==========================================

  server.get(
    '/teacher/me/profile',
    {
      preHandler: [requireRole('teacher')],
    },
    controller.getMyProfile
  );

  server.get(
    '/teacher/me/weekly-template',
    {
      preHandler: [requireRole('teacher')],
    },
    controller.getMyWeeklyTemplate
  );

  server.put(
    '/teacher/me/weekly-template',
    {
      preHandler: [requireRole('teacher'), verifyActiveAccount],
      schema: { body: UpdateTeacherWeeklyTemplateSchema },
    },
    controller.updateMyWeeklyTemplate
  );

  // ==========================================
  // Admin Monitor Governance
  // ==========================================

  server.get(
    '/admin/monitors',
    {
      preHandler: [requireRole('admin')],
    },
    controller.listMonitors
  );

  server.post(
    '/admin/monitors/lookup',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { body: LookupStaffAccountByEmailSchema },
    },
    controller.lookupMonitorAccount
  );

  server.post(
    '/admin/monitors/appoint',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { body: AppointMonitorSchema },
    },
    controller.appointMonitor
  );

  server.patch(
    '/admin/monitors/:id',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: UpdateMonitorProfileSchema },
    },
    controller.updateMonitorProfile
  );

  server.post(
    '/admin/monitors/:id/handover',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: MonitorHandoverBodySchema },
    },
    controller.handoverMonitor
  );

  server.post(
    '/admin/monitors/:id/handover/cancel',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: MonitorHandoverCancelSchema.nullish() },
    },
    controller.cancelMonitorHandover
  );

  server.post(
    '/admin/monitors/:id/resign',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: MonitorResignBodySchema.nullish() },
    },
    controller.resignMonitor
  );
};
