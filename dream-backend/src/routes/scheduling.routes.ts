/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyPluginAsync } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AvailabilityBoardService,
  ClassMapper,
  IsoDateSchema,
  ParentBrowseGateService,
  PreScheduleSubmitConfigSchema,
  QuickTrialBookingWorkflow,
  QuickTrialBookSchema,
  SchedulingEngineService,
  SearchSchedulingStudentCandidatesQuerySchema,
  ShortIdSchema,
  SlotOverrideMapper,
  StudentProfileMapper,
  TeacherPriceScheduleMapper,
  TeacherProfileMapper,
  TeacherSlotOccupancyMapper,
  TeacherWeeklyTemplateMapper,
  TimeslotMapper,
} from '@topeetop/dream-core';
import {
  authenticateAndResolveProfile,
  createRequireParentBrowseUnlocked,
  requireRole,
  verifyActiveAccount,
} from '../middlewares/auth.middleware.js';
import { SchedulingController } from '../controllers/SchedulingController.js';

export interface SchedulingRouteOptions {
  schedulingEngineService?: SchedulingEngineService;
  quickTrialBookingWorkflow?: QuickTrialBookingWorkflow;
  availabilityBoardService?: AvailabilityBoardService;
  teacherProfileMapper?: TeacherProfileMapper;
  teacherPriceScheduleMapper?: TeacherPriceScheduleMapper;
  teacherWeeklyTemplateMapper?: TeacherWeeklyTemplateMapper;
  slotOverrideMapper?: SlotOverrideMapper;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  timeslotMapper?: TimeslotMapper;
  studentProfileMapper?: StudentProfileMapper;
  classMapper?: ClassMapper;
  parentBrowseGateService?: ParentBrowseGateService;
}

const AvailabilityBoardQuerySchema = z.object({
  studentProfileId: ShortIdSchema.optional(),
  classId: ShortIdSchema.optional(),
  mode: z.enum(['TEMP', 'FIXED', 'GROUP']).optional(),
  dateFrom: IsoDateSchema.optional(),
  dateTo: IsoDateSchema.optional(),
  priceTier: z.coerce.number().int().positive().optional(),
});

const AvailabilityContextsQuerySchema = z.object({
  q: z.string().trim().min(3).max(30).optional(),
});

const TimeslotIdParamsSchema = z.object({
  id: ShortIdSchema,
});

const UnscheduleTimeslotBodySchema = z
  .object({
    confirmPostStart: z.boolean().optional(),
  })
  .nullish();

const BatchIdParamsSchema = z.object({
  batchId: z.string().trim().min(1).max(12),
});

const UndoSchedulingBatchBodySchema = z
  .object({
    confirmUnder3h: z.boolean().optional(),
    confirmHoldNotRestored: z.boolean().optional(),
  })
  .nullish();

const SlotDateSchema = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/);
const SlotHmSchema = z.string().trim().regex(/^([01]\d|2[0-3]):(00|30)$/);

const SubmitSchedulingBatchBodySchema = z.object({
  mode: z.enum(['TEMP_1V1', 'FIXED_4W', 'GROUP_4W', 'GROUP_MAKEUP']),
  teacherId: ShortIdSchema,
  studentProfileId: ShortIdSchema.optional(),
  classId: ShortIdSchema.optional(),
  priceTierPoints: z.number().int().positive().optional(),
  slots: z
    .array(
      z.object({
        lessonDate: SlotDateSchema,
        slotStartAt: SlotHmSchema,
      })
    )
    .min(1)
    .max(40),
  idempotencyKey: z.string().trim().min(6).max(64).optional(),
  preSchedule: PreScheduleSubmitConfigSchema.optional(),
});

const QuickBookAndOrderBodySchema = z.object({
  studentProfileId: ShortIdSchema,
  teacherId: ShortIdSchema,
  lessonDate: SlotDateSchema,
  slotStartAt: SlotHmSchema,
  count: z.number().int().min(1).max(4),
  idempotencyKey: z.string().trim().min(6).max(64),
  proofKeys: z.array(z.string().trim().min(1).max(512)).max(5).optional(),
});

export const schedulingRoutes: FastifyPluginAsync<SchedulingRouteOptions> = async (
  fastify,
  options
): Promise<void> => {
  const controller = new SchedulingController({
    schedulingEngineService: options?.schedulingEngineService,
    quickTrialBookingWorkflow: options?.quickTrialBookingWorkflow,
    availabilityBoardService: options?.availabilityBoardService,
    teacherProfileMapper: options?.teacherProfileMapper,
    teacherPriceScheduleMapper: options?.teacherPriceScheduleMapper,
    teacherWeeklyTemplateMapper: options?.teacherWeeklyTemplateMapper,
    slotOverrideMapper: options?.slotOverrideMapper,
    occupancyMapper: options?.occupancyMapper,
    timeslotMapper: options?.timeslotMapper,
    studentProfileMapper: options?.studentProfileMapper,
    classMapper: options?.classMapper,
  });

  const requireParentBrowseUnlocked = createRequireParentBrowseUnlocked(
    options?.parentBrowseGateService ?? new ParentBrowseGateService()
  );
  const server = fastify.withTypeProvider<ZodTypeProvider>();
  server.addHook('preHandler', authenticateAndResolveProfile);

  server.get(
    '/scheduling/availability-board',
    {
      preHandler: [requireRole(['parent', 'monitor', 'admin']), requireParentBrowseUnlocked],
      schema: {
        querystring: AvailabilityBoardQuerySchema,
      },
    },
    controller.getAvailabilityBoard
  );

  server.get(
    '/scheduling/availability-contexts',
    {
      preHandler: [requireRole(['parent', 'monitor', 'admin']), requireParentBrowseUnlocked],
      schema: {
        querystring: AvailabilityContextsQuerySchema,
      },
    },
    controller.getAvailabilityContexts
  );

  server.post(
    '/scheduling/batches',
    {
      preHandler: [requireRole(['parent', 'monitor', 'admin']), verifyActiveAccount],
      schema: {
        body: SubmitSchedulingBatchBodySchema,
      },
    },
    controller.submitBatch
  );

  server.post(
    '/scheduling/quick-book-and-order',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: {
        body: QuickBookAndOrderBodySchema,
      },
    },
    controller.quickBookAndOrder
  );

  server.post(
    '/scheduling/quick-trial-book',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: {
        body: QuickTrialBookSchema,
      },
    },
    controller.quickTrialBook
  );

  server.post(
    '/scheduling/timeslots/:id/unschedule',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: {
        params: TimeslotIdParamsSchema,
        body: UnscheduleTimeslotBodySchema,
      },
    },
    controller.unscheduleTimeslot
  );

  server.post(
    '/scheduling/batches/:batchId/undo',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: {
        params: BatchIdParamsSchema,
        body: UndoSchedulingBatchBodySchema,
      },
    },
    controller.undoBatch
  );

  server.get(
    '/scheduling/student-candidates',
    {
      preHandler: [requireRole(['admin', 'monitor'])],
      schema: {
        querystring: SearchSchedulingStudentCandidatesQuerySchema,
      },
    },
    controller.searchStudentCandidates
  );
};
