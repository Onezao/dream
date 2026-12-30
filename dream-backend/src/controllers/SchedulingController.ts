/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { ApiError } from '@topeetop/shared-core';
import {
  AvailabilityBoardService,
  ClassMapper,
  QuickTrialBookingWorkflow,
  SchedulingEngineService,
  SearchSchedulingStudentCandidatesQuerySchema,
  SlotOverrideMapper,
  StudentProfileMapper,
  TeacherPriceScheduleMapper,
  TeacherProfileMapper,
  TeacherSlotOccupancyMapper,
  TeacherWeeklyTemplateMapper,
  TimeslotMapper,
  type AvailabilityBoardQuery,
  type AvailabilityTeacherSummary,
  type QuickBookAndOrderInput,
  type QuickTrialBookInput,
  type SchedulingActorContext,
  type SubmitSchedulingBatchInput,
} from '@topeetop/dream-core';
import type { AuthUser } from '../middlewares/auth.middleware.js';

export type { AvailabilityBoardQuery, AvailabilityTeacherSummary };

export interface SchedulingControllerDeps {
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
}

/**
 * HTTP controller for M3D availability board, contexts, batch scheduling, quick-book-and-order, and unschedule.
 */
export class SchedulingController {
  private readonly schedulingEngineService: SchedulingEngineService;
  private readonly quickTrialBookingWorkflow?: QuickTrialBookingWorkflow;
  private readonly availabilityBoardService: AvailabilityBoardService;

  constructor(deps: SchedulingControllerDeps = {}) {
    this.schedulingEngineService = deps.schedulingEngineService ?? new SchedulingEngineService();
    this.quickTrialBookingWorkflow = deps.quickTrialBookingWorkflow;
    this.availabilityBoardService =
      deps.availabilityBoardService ??
      new AvailabilityBoardService({
        teacherProfileMapper: deps.teacherProfileMapper,
        teacherPriceScheduleMapper: deps.teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper: deps.teacherWeeklyTemplateMapper,
        slotOverrideMapper: deps.slotOverrideMapper,
        occupancyMapper: deps.occupancyMapper,
        timeslotMapper: deps.timeslotMapper,
        studentProfileMapper: deps.studentProfileMapper,
        classMapper: deps.classMapper,
      });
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

  private buildActor(request: FastifyRequest): SchedulingActorContext {
    const accountId = this.getAuthenticatedAccountId(request);
    const roles = this.getEffectiveRoles(request);
    const monitorProfileId = request.identity?.monitorProfile?.id ?? null;
    const teacherProfileId = request.identity?.teacherProfile?.id ?? null;
    const accountName =
      request.identity?.adminAccount?.displayName ??
      request.identity?.monitorProfile?.displayName ??
      request.identity?.teacherProfile?.displayName ??
      accountId;

    if (roles.includes('admin')) {
      return {
        accountId,
        accountName,
        role: 'ADMIN',
        isPermanentMasterAdmin: Boolean(request.identity?.adminAccount?.isPermanentPrimary),
        monitorProfileId,
        teacherProfileId,
      };
    }
    if (roles.includes('monitor')) {
      return {
        accountId,
        accountName,
        role: 'MONITOR',
        isPermanentMasterAdmin: false,
        monitorProfileId,
        teacherProfileId,
      };
    }
    if (roles.includes('teacher')) {
      return {
        accountId,
        accountName,
        role: 'TEACHER',
        isPermanentMasterAdmin: false,
        monitorProfileId,
        teacherProfileId,
      };
    }
    return {
      accountId,
      accountName,
      role: 'PARENT',
      isPermanentMasterAdmin: false,
      monitorProfileId: null,
      teacherProfileId: null,
    };
  }

  getAvailabilityBoard = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const query = (request.query ?? {}) as AvailabilityBoardQuery;
    const result = await this.availabilityBoardService.getAvailabilityBoard(query, actor);
    return reply.status(200).send(result);
  };

  getAvailabilityContexts = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const query = (request.query ?? {}) as { q?: string };
    const result = await this.availabilityBoardService.getAvailabilityContexts(query, actor);
    return reply.status(200).send(result);
  };

  submitBatch = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = request.body as SubmitSchedulingBatchInput;
    const result = await this.schedulingEngineService.submitBatch(body, actor);
    return reply.status(201).send(result);
  };

  quickBookAndOrder = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = request.body as QuickBookAndOrderInput;
    const result = await this.schedulingEngineService.quickBookWithTempOrder(body, actor);
    return reply.status(201).send(result);
  };

  quickTrialBook = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!this.quickTrialBookingWorkflow) {
      throw new ApiError(
        'Quick trial booking workflow is not configured',
        503,
        'GUARD_NOT_READY'
      );
    }
    const actor = this.buildActor(request);
    const body = request.body as QuickTrialBookInput;
    const result = await this.quickTrialBookingWorkflow.execute(body, actor);
    return reply.status(201).send(result);
  };

  unscheduleTimeslot = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const params = request.params as { id: string };
    const body = (request.body ?? {}) as { confirmPostStart?: boolean };
    const timeslot = await this.schedulingEngineService.unscheduleTimeslot(params.id, actor, {
      confirmPostStart: body.confirmPostStart,
    });
    return reply.status(200).send({ timeslot });
  };

  undoBatch = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const params = request.params as { batchId: string };
    const body = (request.body ?? {}) as {
      confirmUnder3h?: boolean;
      confirmHoldNotRestored?: boolean;
    };
    const result = await this.schedulingEngineService.undoSchedulingBatch(
      params.batchId,
      {
        confirmUnder3h: body.confirmUnder3h,
        confirmHoldNotRestored: body.confirmHoldNotRestored,
      },
      actor
    );
    return reply.status(200).send(result);
  };

  searchStudentCandidates = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const query = request.query as z.input<typeof SearchSchedulingStudentCandidatesQuerySchema>;
    const data = await this.schedulingEngineService.searchStudentCandidates(query, actor);
    return reply.status(200).send({ data });
  };
}
