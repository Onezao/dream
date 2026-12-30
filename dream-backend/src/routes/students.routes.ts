/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyPluginAsync } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  ClaimByEmailSchema,
  CreateOfficialStudentSchema,
  CreateTrialStudentSchema,
  EntityDisplayCacheService,
  SelfClaimSchema,
  StaffAccountCheckPort,
  StudentArchivePropagationPort,
  StudentAssetCheckPort,
  StudentLifecycleService,
  StudentProfileService,
  SystemConfigService,
  TeacherStudentAccessPort,
  TrialStudentService,
  UpdateOfficialStudentSchema,
  UpdateSchedulePrefsSchema,
  UpdateStaffStudentProfileSchema,
  UpdateStudentNicknameSchema,
  UpdateStudentNoteSchema,
} from '@topeetop/dream-core';
import {
  authenticateAndResolveProfile,
  requireRole,
  verifyActiveAccount,
} from '../middlewares/auth.middleware.js';
import { StudentController } from '../controllers/StudentController.js';

export interface StudentRouteOptions {
  studentProfileService?: StudentProfileService;
  trialStudentService?: TrialStudentService;
  studentLifecycleService?: StudentLifecycleService;
  staffAccountCheckPort?: StaffAccountCheckPort;
  teacherStudentAccessPort?: TeacherStudentAccessPort;
  systemConfigService?: SystemConfigService;
  studentAssetCheckPort?: StudentAssetCheckPort;
  studentArchivePropagationPort?: StudentArchivePropagationPort;
  entityDisplayCacheService?: EntityDisplayCacheService;
}

const StudentIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(32),
});

const ParentListQuerySchema = z.object({
  includeArchived: z.enum(['true', 'false']).optional(),
});

const NicknameAvailabilityQuerySchema = z.object({
  nickname: z.string().trim().min(1).max(64),
  excludeProfileId: z.string().trim().min(1).max(32).optional(),
});

export const studentsRoutes: FastifyPluginAsync<StudentRouteOptions> = async (
  fastify,
  options
): Promise<void> => {
  const controller = new StudentController({
    studentProfileService: options?.studentProfileService,
    trialStudentService: options?.trialStudentService,
    studentLifecycleService: options?.studentLifecycleService,
    staffAccountCheckPort: options?.staffAccountCheckPort,
    teacherStudentAccessPort: options?.teacherStudentAccessPort,
    systemConfigService: options?.systemConfigService,
    studentAssetCheckPort: options?.studentAssetCheckPort,
    studentArchivePropagationPort: options?.studentArchivePropagationPort,
    entityDisplayCacheService: options?.entityDisplayCacheService,
  });

  const server = fastify.withTypeProvider<ZodTypeProvider>();
  server.addHook('preHandler', authenticateAndResolveProfile);

  // ==========================================
  // Parent Routes
  // ==========================================

  server.get(
    '/parent/student-profiles',
    {
      preHandler: [requireRole('parent')],
      schema: { querystring: ParentListQuerySchema },
    },
    controller.listParentStudents
  );

  server.post(
    '/parent/student-profiles',
    {
      preHandler: [requireRole('parent'), verifyActiveAccount],
      schema: { body: CreateOfficialStudentSchema },
    },
    controller.createParentStudent
  );

  server.get(
    '/parent/nicknames/availability',
    {
      schema: { querystring: NicknameAvailabilityQuerySchema },
    },
    controller.checkNicknameAvailability
  );

  server.post(
    '/parent/student-profiles/claim/preview',
    {
      preHandler: [requireRole('parent'), verifyActiveAccount],
      schema: { body: SelfClaimSchema },
    },
    controller.previewSelfClaim
  );

  server.post(
    '/parent/student-profiles/claim',
    {
      preHandler: [requireRole('parent'), verifyActiveAccount],
      schema: { body: SelfClaimSchema },
    },
    controller.confirmSelfClaim
  );

  server.patch(
    '/parent/student-profiles/:id',
    {
      preHandler: [requireRole('parent'), verifyActiveAccount],
      schema: {
        params: StudentIdParamsSchema,
        body: UpdateOfficialStudentSchema,
      },
    },
    controller.updateParentStudent
  );

  server.post(
    '/parent/student-profiles/:id/archive',
    {
      preHandler: [requireRole('parent'), verifyActiveAccount],
      schema: { params: StudentIdParamsSchema },
    },
    controller.archiveForRole('parent')
  );

  server.post(
    '/parent/student-profiles/:id/reactivate',
    {
      preHandler: [requireRole('parent'), verifyActiveAccount],
      schema: { params: StudentIdParamsSchema },
    },
    controller.reactivateForRole('parent')
  );

  server.delete(
    '/parent/student-profiles/:id',
    {
      preHandler: [requireRole('parent'), verifyActiveAccount],
      schema: { params: StudentIdParamsSchema },
    },
    controller.deleteParentStudent
  );

  // ==========================================
  // Monitor / Admin / Teacher List & Trial Routes
  // ==========================================

  server.get(
    '/monitor/students',
    { preHandler: [requireRole('monitor')] },
    controller.listStudentsForRole('monitor')
  );

  server.get(
    '/monitor/trial-students',
    { preHandler: [requireRole('monitor')] },
    controller.listStudentsForRole('monitor', { trialOnly: true })
  );

  server.post(
    '/monitor/trial-students',
    {
      preHandler: [requireRole('monitor'), verifyActiveAccount],
      schema: { body: CreateTrialStudentSchema },
    },
    controller.createMonitorTrialStudent
  );

  server.get(
    '/admin/students',
    { preHandler: [requireRole('admin')] },
    controller.listStudentsForRole('admin')
  );

  server.get(
    '/admin/trial-students',
    { preHandler: [requireRole('admin')] },
    controller.listAdminTrialSegments
  );

  server.post(
    '/admin/trial-students',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { body: CreateTrialStudentSchema },
    },
    controller.createAdminTrialStudent
  );

  server.get(
    '/teacher/students',
    { preHandler: [requireRole('teacher')] },
    controller.listStudentsForRole('teacher')
  );

  // ==========================================
  // Monitor / Admin Claim-by-Email, Archive, Reactivate & Logs
  // ==========================================

  for (const role of ['monitor', 'admin'] as const) {
    server.post(
      `/${role}/student-profiles/:id/claim-by-email`,
      {
        preHandler: [requireRole(role), verifyActiveAccount],
        schema: {
          params: StudentIdParamsSchema,
          body: ClaimByEmailSchema,
        },
      },
      controller.claimByEmailForRole(role)
    );

    server.post(
      `/${role}/student-profiles/:id/archive`,
      {
        preHandler: [requireRole(role), verifyActiveAccount],
        schema: { params: StudentIdParamsSchema },
      },
      controller.archiveForRole(role)
    );

    server.post(
      `/${role}/student-profiles/:id/reactivate`,
      {
        preHandler: [requireRole(role), verifyActiveAccount],
        schema: { params: StudentIdParamsSchema },
      },
      controller.reactivateForRole(role)
    );

    server.get(
      `/${role}/student-profiles/:id/logs`,
      {
        preHandler: [requireRole(role)],
        schema: { params: StudentIdParamsSchema },
      },
      controller.getLogsForRole(role)
    );

    server.patch(
      `/${role}/student-profiles/:id`,
      {
        preHandler: [requireRole(role), verifyActiveAccount],
        schema: {
          params: StudentIdParamsSchema,
          body: UpdateStaffStudentProfileSchema,
        },
      },
      controller.updateStaffStudent(role)
    );

    server.patch(
      `/${role}/student-profiles/:id/nickname`,
      {
        preHandler: [requireRole(role), verifyActiveAccount],
        schema: {
          params: StudentIdParamsSchema,
          body: UpdateStudentNicknameSchema,
        },
      },
      controller.updateStaffStudentNickname(role)
    );

    server.delete(
      `/${role}/student-profiles/:id`,
      {
        preHandler: [requireRole(role), verifyActiveAccount],
        schema: { params: StudentIdParamsSchema },
      },
      controller.deleteStudentForRole(role)
    );
  }

  // ==========================================
  // Parent / Monitor / Admin Schedule Preferences
  // ==========================================

  for (const role of ['parent', 'monitor', 'admin'] as const) {
    server.patch(
      `/${role}/student-profiles/:id/schedule-preferences`,
      {
        preHandler: [requireRole(role), verifyActiveAccount],
        schema: {
          params: StudentIdParamsSchema,
          body: UpdateSchedulePrefsSchema,
        },
      },
      controller.updateSchedulePrefsForRole(role)
    );
  }

  // ==========================================
  // Shared Role-Scoped Drawer & Student Note Routes
  // ==========================================

  for (const role of ['parent', 'monitor', 'teacher', 'admin'] as const) {
    server.get(
      `/${role}/student-profiles/:id/drawer`,
      {
        preHandler: [requireRole(role)],
        schema: { params: StudentIdParamsSchema },
      },
      controller.getDrawerForRole(role)
    );

    server.patch(
      `/${role}/student-profiles/:id/note`,
      {
        preHandler: [requireRole(role), verifyActiveAccount],
        schema: {
          params: StudentIdParamsSchema,
          body: UpdateStudentNoteSchema,
        },
      },
      controller.updateNoteForRole(role)
    );
  }
};
