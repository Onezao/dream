/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyPluginAsync } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  CalendarGridService,
  IsoDateSchema,
  ParentBrowseGateService,
  ShortIdSchema,
  SlotOverrideService,
} from '@topeetop/dream-core';
import {
  authenticateAndResolveProfile,
  requireRole,
  verifyActiveAccount,
} from '../middlewares/auth.middleware.js';
import { CalendarController } from '../controllers/CalendarController.js';

export interface CalendarRouteOptions {
  calendarGridService?: CalendarGridService;
  slotOverrideService?: SlotOverrideService;
  parentBrowseGateService?: ParentBrowseGateService;
}

const CompactQueryParamSchema = z
  .union([z.boolean(), z.enum(['1', '0', 'true', 'false'])])
  .transform((val) => val === true || val === 'true' || val === '1')
  .optional();

const TeacherWeekQuerySchema = z.object({
  teacherId: ShortIdSchema,
  cycleOffset: z.coerce.number().int().min(-52).max(52).optional(),
  weekIndex: z.coerce.number().int().min(1).max(4).optional(),
  anchorDate: IsoDateSchema.optional(),
  studentProfileId: ShortIdSchema.optional(),
  bookingMode: z.enum(['PARENT_TEACHER_PICK']).optional(),
  compact: CompactQueryParamSchema,
});

const MonitorTeachersLoadQuerySchema = z.object({
  weekStart: IsoDateSchema.optional(),
});

const StudentWeekQuerySchema = z.object({
  studentProfileId: ShortIdSchema,
  cycleOffset: z.coerce.number().int().min(-52).max(52).optional(),
  weekIndex: z.coerce.number().int().min(1).max(4).optional(),
  anchorDate: IsoDateSchema.optional(),
  compact: CompactQueryParamSchema,
});

const GroupClassWeekQuerySchema = z.object({
  classId: ShortIdSchema,
  cycleOffset: z.coerce.number().int().min(-52).max(52).optional(),
  weekIndex: z.coerce.number().int().min(1).max(4).optional(),
  anchorDate: IsoDateSchema.optional(),
  compact: CompactQueryParamSchema,
});

const TodayDispatchQuerySchema = z.object({
  dayOffset: z.coerce.number().int().min(-1).max(3).optional(),
  viewMode: z.enum(['TEACHER', 'STUDENT_CLASS']).optional(),
  scope: z.enum(['MANAGED', 'ALL']).optional(),
  keyword: z.string().trim().max(80).optional(),
  onlyAnomaly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((val) => val === true || val === 'true')
    .optional(),
  compact: CompactQueryParamSchema,
});

const UpsertSlotOverrideBodySchema = z.object({
  teacherId: ShortIdSchema,
  lessonDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
  slotStartAt: z.string().trim().regex(/^([01]\d|2[0-3]):(00|30)$/),
  action: z.enum(['OPEN', 'RESTORE_OFF', 'LOCK', 'UNLOCK', 'LEAVE', 'CANCEL_LEAVE']),
  reason: z.string().trim().max(200).optional(),
});

export const calendarRoutes: FastifyPluginAsync<CalendarRouteOptions> = async (
  fastify,
  options
): Promise<void> => {
  const controller = new CalendarController({
    calendarGridService: options?.calendarGridService,
    slotOverrideService: options?.slotOverrideService,
    parentBrowseGateService: options?.parentBrowseGateService,
  });

  const server = fastify.withTypeProvider<ZodTypeProvider>();
  server.addHook('preHandler', authenticateAndResolveProfile);

  server.get(
    '/calendar/teacher-week',
    {
      preHandler: [requireRole(['parent', 'teacher', 'monitor', 'admin'])],
      schema: {
        querystring: TeacherWeekQuerySchema,
      },
    },
    controller.getTeacherWeek
  );

  server.get(
    '/calendar/student-week',
    {
      preHandler: [requireRole(['parent', 'monitor', 'admin'])],
      schema: {
        querystring: StudentWeekQuerySchema,
      },
    },
    controller.getStudentWeek
  );

  server.get(
    '/calendar/group-class-week',
    {
      preHandler: [requireRole(['teacher', 'monitor', 'admin'])],
      schema: {
        querystring: GroupClassWeekQuerySchema,
      },
    },
    controller.getGroupClassWeek
  );

  server.get(
    '/calendar/monitor-teachers-load',
    {
      preHandler: [requireRole(['monitor', 'admin'])],
      schema: {
        querystring: MonitorTeachersLoadQuerySchema,
      },
    },
    controller.getMonitorTeachersLoad
  );

  server.get(
    '/calendar/today-dispatch',
    {
      preHandler: [requireRole(['monitor', 'admin'])],
      schema: {
        querystring: TodayDispatchQuerySchema,
      },
    },
    controller.getTodayDispatch
  );

  server.put(
    '/calendar/overrides',
    {
      preHandler: [requireRole(['teacher', 'monitor', 'admin']), verifyActiveAccount],
      schema: {
        body: UpsertSlotOverrideBodySchema,
      },
    },
    controller.upsertOverride
  );
};
