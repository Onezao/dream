/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyPluginAsync } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AttendanceAnomalyMapper,
  AttendanceService,
  ChangeStudentSchema,
  IsoDateSchema,
  LeaveAndRescheduleService,
  MarkAttendanceExceptionSchema,
  OneOnOneLeaveSchema,
  OperationRecordMapper,
  OperationRecordQueryService,
  SameTeacherMoveSchema,
  ShortIdSchema,
  TeacherHistoryRangeSchema,
  TeacherHistoryService,
  TeacherLeaveSchema,
  TeacherResumeSchema,
  TimeslotMapper,
  UpdateTeacherHistoryNotesSchema,
} from '@topeetop/dream-core';
import {
  authenticateAndResolveProfile,
  requireRole,
  verifyActiveAccount,
} from '../middlewares/auth.middleware.js';
import {
  AttendanceController,
  OPERATION_RECORD_CATEGORIES,
} from '../controllers/AttendanceController.js';

export interface AttendanceRouteOptions {
  leaveAndRescheduleService?: LeaveAndRescheduleService;
  attendanceService?: AttendanceService;
  teacherHistoryService?: TeacherHistoryService;
  operationRecordQueryService?: OperationRecordQueryService;
  operationRecordMapper?: OperationRecordMapper;
  attendanceAnomalyMapper?: AttendanceAnomalyMapper;
  timeslotMapper?: TimeslotMapper;
}

const OperationRecordsQuerySchema = z.object({
  from: IsoDateSchema.optional(),
  to: IsoDateSchema.optional(),
  category: z.enum(OPERATION_RECORD_CATEGORIES).optional(),
  sort: z.enum(['newest', 'oldest']).default('newest'),
  monitorId: ShortIdSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

const AnomaliesQuerySchema = z.object({
  teacherId: ShortIdSchema.optional(),
  domain: z.enum(['TEACHER', 'STUDENT']).optional(),
  weekStart: IsoDateSchema.optional(),
});

const TeacherHistoryHttpQuerySchema = z.object({
  range: TeacherHistoryRangeSchema.default('THIS_MONTH'),
  studentProfileId: ShortIdSchema.optional(),
  fulfillmentType: z.enum(['NORMAL', 'SUB_COVER', 'SUBBED', 'EXCEPTION']).optional(),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const TimeslotIdParamsSchema = z.object({
  timeslotId: ShortIdSchema,
});

const StudentProfileIdParamsSchema = z.object({
  studentProfileId: ShortIdSchema,
});

const TeacherLeaveHandoffContextQuerySchema = z.object({
  teacherId: ShortIdSchema,
  lessonDate: IsoDateSchema,
});

export const attendanceRoutes: FastifyPluginAsync<AttendanceRouteOptions> = async (
  fastify,
  options
): Promise<void> => {
  const controller = new AttendanceController({
    leaveAndRescheduleService: options?.leaveAndRescheduleService,
    attendanceService: options?.attendanceService,
    teacherHistoryService: options?.teacherHistoryService,
    operationRecordQueryService: options?.operationRecordQueryService,
    operationRecordMapper: options?.operationRecordMapper,
    attendanceAnomalyMapper: options?.attendanceAnomalyMapper,
    timeslotMapper: options?.timeslotMapper,
  });

  const server = fastify.withTypeProvider<ZodTypeProvider>();
  server.addHook('preHandler', authenticateAndResolveProfile);

  server.post(
    '/attendance/1v1-leave',
    {
      preHandler: [requireRole(['parent', 'monitor', 'admin']), verifyActiveAccount],
      schema: {
        body: OneOnOneLeaveSchema,
      },
    },
    controller.submitOneOnOneLeave
  );

  server.post(
    '/attendance/same-teacher-move',
    {
      preHandler: [requireRole(['parent', 'monitor', 'admin']), verifyActiveAccount],
      schema: {
        body: SameTeacherMoveSchema,
      },
    },
    controller.moveSameTeacher
  );

  server.post(
    '/attendance/change-student',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: {
        body: ChangeStudentSchema,
      },
    },
    controller.changeStudent
  );

  server.post(
    '/attendance/teacher-leave',
    {
      preHandler: [requireRole(['teacher', 'monitor', 'admin']), verifyActiveAccount],
      schema: {
        body: TeacherLeaveSchema,
      },
    },
    controller.submitTeacherLeave
  );

  server.get(
    '/attendance/teacher-leave/handoff-context',
    {
      preHandler: [requireRole(['teacher', 'monitor', 'admin'])],
      schema: {
        querystring: TeacherLeaveHandoffContextQuerySchema,
      },
    },
    controller.getTeacherLeaveHandoffContext
  );

  server.get(
    '/attendance/students/:studentProfileId/recent-change-stats',
    {
      preHandler: [requireRole(['monitor', 'admin'])],
      schema: {
        params: StudentProfileIdParamsSchema,
      },
    },
    controller.getStudentRecentChangeStats
  );

  server.post(
    '/attendance/teacher-leave/resume',
    {
      preHandler: [requireRole(['teacher', 'monitor', 'admin']), verifyActiveAccount],
      schema: {
        body: TeacherResumeSchema,
      },
    },
    controller.resumeTeacherLeave
  );

  server.post(
    '/attendance/mark-exception',
    {
      preHandler: [requireRole(['teacher', 'monitor', 'admin']), verifyActiveAccount],
      schema: {
        body: MarkAttendanceExceptionSchema,
      },
    },
    controller.markException
  );

  server.get(
    '/attendance/operation-records',
    {
      preHandler: [requireRole(['monitor', 'admin'])],
      schema: {
        querystring: OperationRecordsQuerySchema,
      },
    },
    controller.listOperationRecords
  );

  server.get(
    '/attendance/anomalies',
    {
      preHandler: [requireRole(['monitor', 'admin'])],
      schema: {
        querystring: AnomaliesQuerySchema,
      },
    },
    controller.listAnomalies
  );

  server.get(
    '/teacher/teaching-history',
    {
      preHandler: [requireRole(['teacher']), verifyActiveAccount],
      schema: {
        querystring: TeacherHistoryHttpQuerySchema,
      },
    },
    controller.listTeacherHistory
  );

  server.patch(
    '/teacher/teaching-history/:timeslotId/notes',
    {
      preHandler: [requireRole(['teacher']), verifyActiveAccount],
      schema: {
        params: TimeslotIdParamsSchema,
        body: UpdateTeacherHistoryNotesSchema,
      },
    },
    controller.updateTeacherHistoryNotes
  );
};
