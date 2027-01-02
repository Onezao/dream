/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyPluginAsync } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  BindClassStudentSchema,
  ClassDissolveWorkflow,
  ClassLifecycleGuardPort,
  ClassService,
  ClassStudentService,
  CoursewareService,
  CoursewareUsagePort,
  CreateCoursewareLevelSchema,
  CreateCoursewareSchema,
  CreateGroupClassSchema,
  DissolveGroupClassSchema,
  LearningProgressAuthPort,
  LearningProgressService,
  ParentBrowseGateService,
  ParentOpenClassService,
  SaveLearningProgressConfigSchema,
  SearchClassStudentCandidatesQuerySchema,
  SystemConfigService,
  ToggleCoursewareStatusSchema,
  UpdateCoursewareLevelSchema,
  UpdateCoursewareSchema,
  UpdateGroupClassSchema,
  UpdateLearningProgressNoteSchema,
} from '@topeetop/dream-core';
import {
  authenticateAndResolveProfile,
  createRequireParentBrowseUnlocked,
  requireRole,
  verifyActiveAccount,
} from '../middlewares/auth.middleware.js';
import { ClassCoursewareController } from '../controllers/ClassCoursewareController.js';

export interface ClassesCoursewareRouteOptions {
  classService?: ClassService;
  classStudentService?: ClassStudentService;
  coursewareService?: CoursewareService;
  learningProgressService?: LearningProgressService;
  classDissolveWorkflow?: ClassDissolveWorkflow;
  classLifecycleGuardPort?: ClassLifecycleGuardPort;
  coursewareUsagePort?: CoursewareUsagePort;
  learningProgressAuthPort?: LearningProgressAuthPort;
  systemConfigService?: SystemConfigService;
  parentOpenClassService?: ParentOpenClassService;
  parentBrowseGateService?: ParentBrowseGateService;
}

const IdParamsSchema = z.object({
  id: z.string().trim().min(1).max(32),
});

const ParentOpenClassIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(12),
});

const ClassStudentParamsSchema = z.object({
  id: z.string().trim().min(1).max(32),
  studentId: z.string().trim().min(1).max(32),
});

const CoursewareLevelParamsSchema = z.object({
  id: z.string().trim().min(1).max(32),
  levelId: z.string().trim().min(1).max(32),
});

const LearningProgressTargetParamsSchema = z.object({
  targetType: z.enum(['STUDENT', 'CLASS']),
  targetId: z.string().trim().min(1).max(32),
});

const ListClassesQuerySchema = z.object({
  status: z.enum(['ACTIVE', 'ARCHIVED', 'DISSOLVED_EARLY']).optional(),
  monitorProfileId: z.string().trim().min(1).max(12).optional(),
  teacherProfileId: z.string().trim().min(1).max(12).optional(),
  unassignedOnly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((val) => val === true || val === 'true')
    .optional(),
});

const ListClassStudentsQuerySchema = z.object({
  status: z.enum(['ACTIVE', 'REMOVED', 'CLASS_ARCHIVED_READONLY']).optional(),
});

const ListCoursewaresQuerySchema = z.object({
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
});

const ListCoursewareLevelsQuerySchema = z.object({
  activeOnly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((val) => val === true || val === 'true')
    .optional(),
});

export const classesCoursewareRoutes: FastifyPluginAsync<ClassesCoursewareRouteOptions> = async (
  fastify,
  options
): Promise<void> => {
  const controller = new ClassCoursewareController({
    classService: options?.classService,
    classStudentService: options?.classStudentService,
    coursewareService: options?.coursewareService,
    learningProgressService: options?.learningProgressService,
    classDissolveWorkflow: options?.classDissolveWorkflow,
    classLifecycleGuardPort: options?.classLifecycleGuardPort,
    coursewareUsagePort: options?.coursewareUsagePort,
    learningProgressAuthPort: options?.learningProgressAuthPort,
    systemConfigService: options?.systemConfigService,
    parentOpenClassService: options?.parentOpenClassService,
  });

  const requireParentBrowseUnlocked = createRequireParentBrowseUnlocked(
    options?.parentBrowseGateService ?? new ParentBrowseGateService()
  );
  const server = fastify.withTypeProvider<ZodTypeProvider>();
  server.addHook('preHandler', authenticateAndResolveProfile);

  // ==========================================
  // Parent Open Group Classes (M1C)
  // ==========================================

  server.get(
    '/parent/open-classes',
    {
      preHandler: [requireParentBrowseUnlocked],
    },
    controller.listParentOpenClasses
  );

  server.get(
    '/parent/open-classes/:id/contact',
    {
      preHandler: [requireParentBrowseUnlocked],
      schema: { params: ParentOpenClassIdParamsSchema },
    },
    controller.getParentOpenClassContact
  );

  // ==========================================
  // Group Classes (M1C)
  // ==========================================

  server.get(
    '/classes',
    {
      preHandler: [requireRole(['monitor', 'admin'])],
      schema: { querystring: ListClassesQuerySchema },
    },
    controller.listClasses
  );

  server.get(
    '/classes/:id',
    {
      preHandler: [requireRole(['monitor', 'admin'])],
      schema: { params: IdParamsSchema },
    },
    controller.getClassById
  );

  server.post(
    '/classes',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: { body: CreateGroupClassSchema },
    },
    controller.createClass
  );

  server.patch(
    '/classes/:id',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: UpdateGroupClassSchema },
    },
    controller.updateClass
  );

  server.post(
    '/classes/:id/archive',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: { params: IdParamsSchema },
    },
    controller.archiveClass
  );

  server.post(
    '/classes/:id/dissolve',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: DissolveGroupClassSchema },
    },
    controller.dissolveClass
  );

  server.get(
    '/classes/student-candidates',
    {
      preHandler: [requireRole(['monitor', 'admin'])],
      schema: { querystring: SearchClassStudentCandidatesQuerySchema },
    },
    controller.searchClassStudentCandidates
  );

  server.get(
    '/classes/:id/students',
    {
      preHandler: [requireRole(['monitor', 'admin'])],
      schema: { params: IdParamsSchema, querystring: ListClassStudentsQuerySchema },
    },
    controller.listClassStudents
  );

  server.post(
    '/classes/:id/students',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: BindClassStudentSchema },
    },
    controller.bindClassStudent
  );

  server.delete(
    '/classes/:id/students/:studentId',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: { params: ClassStudentParamsSchema },
    },
    controller.removeClassStudent
  );

  // ==========================================
  // Coursewares & Levels (M1E)
  // ==========================================

  server.get(
    '/coursewares',
    {
      schema: { querystring: ListCoursewaresQuerySchema },
    },
    controller.listCoursewares
  );

  server.get(
    '/coursewares/:id',
    {
      preHandler: [requireRole('admin')],
      schema: { params: IdParamsSchema },
    },
    controller.getCoursewareById
  );

  server.post(
    '/coursewares',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { body: CreateCoursewareSchema },
    },
    controller.createCourseware
  );

  server.patch(
    '/coursewares/:id',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: UpdateCoursewareSchema },
    },
    controller.updateCourseware
  );

  server.patch(
    '/coursewares/:id/status',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: ToggleCoursewareStatusSchema },
    },
    controller.toggleCoursewareStatus
  );

  server.delete(
    '/coursewares/:id',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { params: IdParamsSchema },
    },
    controller.deleteCourseware
  );

  server.get(
    '/coursewares/:id/levels',
    {
      schema: { params: IdParamsSchema, querystring: ListCoursewareLevelsQuerySchema },
    },
    controller.listCoursewareLevels
  );

  server.post(
    '/coursewares/:id/levels',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: CreateCoursewareLevelSchema },
    },
    controller.createCoursewareLevel
  );

  server.patch(
    '/coursewares/:id/levels/:levelId',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { params: CoursewareLevelParamsSchema, body: UpdateCoursewareLevelSchema },
    },
    controller.updateCoursewareLevel
  );

  server.delete(
    '/coursewares/:id/levels/:levelId',
    {
      preHandler: [requireRole('admin'), verifyActiveAccount],
      schema: { params: CoursewareLevelParamsSchema },
    },
    controller.deleteCoursewareLevel
  );

  // ==========================================
  // Learning Progress & 3000-char Process Note
  // ==========================================

  server.get(
    '/learning-progress/:targetType/:targetId',
    {
      schema: { params: LearningProgressTargetParamsSchema },
    },
    controller.listLearningProgress
  );

  server.post(
    '/learning-progress/:targetType/:targetId/bind',
    {
      preHandler: [requireRole(['admin', 'monitor', 'teacher', 'parent']), verifyActiveAccount],
      schema: { params: LearningProgressTargetParamsSchema, body: SaveLearningProgressConfigSchema },
    },
    controller.bindLearningProgress
  );

  server.patch(
    '/learning-progress/:id',
    {
      preHandler: [requireRole(['admin', 'monitor', 'teacher', 'parent']), verifyActiveAccount],
      schema: { params: IdParamsSchema, body: UpdateLearningProgressNoteSchema },
    },
    controller.updateLearningProgress
  );

  server.delete(
    '/learning-progress/:id',
    {
      preHandler: [requireRole(['admin', 'monitor', 'teacher', 'parent']), verifyActiveAccount],
      schema: { params: IdParamsSchema },
    },
    controller.removeLearningProgress
  );
};
