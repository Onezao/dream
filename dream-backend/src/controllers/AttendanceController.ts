/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  AttendanceAnomalyMapper,
  AttendanceService,
  LeaveAndRescheduleService,
  OperationRecordMapper,
  OperationRecordQueryService,
  TeacherHistoryService,
  TimeslotMapper,
  type AnomalyDomain,
  type AttendanceActorContext,
  type ChangeStudentInput,
  type MarkAttendanceExceptionInput,
  type OneOnOneLeaveInput,
  type OperationRecordsQuery,
  type SameTeacherMoveInput,
  type TeacherHistoryQueryInput,
  type TeacherLeaveInput,
  type TeacherResumeInput,
  type UpdateTeacherHistoryNotesInput,
} from '@topeetop/dream-core';
export {
  OPERATION_RECORD_CATEGORIES,
  OPERATION_RECORD_CATEGORY_ACTION_TYPES,
  type OperationRecordCategory,
  type OperationRecordsQuery,
} from '@topeetop/dream-core';
import type { AuthUser } from '../middlewares/auth.middleware.js';

export interface AttendanceControllerDeps {
  leaveAndRescheduleService?: LeaveAndRescheduleService;
  attendanceService?: AttendanceService;
  teacherHistoryService?: TeacherHistoryService;
  operationRecordQueryService?: OperationRecordQueryService;
  operationRecordMapper?: OperationRecordMapper;
  attendanceAnomalyMapper?: AttendanceAnomalyMapper;
  timeslotMapper?: TimeslotMapper;
}

export interface AnomaliesQuery {
  teacherId?: string;
  domain?: AnomalyDomain;
  weekStart?: string;
}

export interface TeacherLeaveHandoffContextQuery {
  teacherId: string;
  lessonDate: string;
}

/**
 * HTTP controller for M3B attendance, leave/reschedule, operation records, anomalies, and teacher history.
 */
export class AttendanceController {
  private readonly leaveAndRescheduleService: LeaveAndRescheduleService;
  private readonly attendanceService: AttendanceService;
  private readonly teacherHistoryService: TeacherHistoryService;
  private readonly operationRecordQueryService: OperationRecordQueryService;
  private readonly attendanceAnomalyMapper: AttendanceAnomalyMapper;

  constructor(deps: AttendanceControllerDeps = {}) {
    this.leaveAndRescheduleService =
      deps.leaveAndRescheduleService ?? new LeaveAndRescheduleService();
    this.attendanceService = deps.attendanceService ?? new AttendanceService();
    this.teacherHistoryService = deps.teacherHistoryService ?? new TeacherHistoryService();
    this.operationRecordQueryService =
      deps.operationRecordQueryService ??
      new OperationRecordQueryService({
        operationRecordMapper: deps.operationRecordMapper,
        timeslotMapper: deps.timeslotMapper,
      });
    this.attendanceAnomalyMapper =
      deps.attendanceAnomalyMapper ?? new AttendanceAnomalyMapper();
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

  private buildActor(request: FastifyRequest): AttendanceActorContext {
    const accountId = this.getAuthenticatedAccountId(request);
    const roles = this.getEffectiveRoles(request);
    const user = request.user as AuthUser | undefined;
    const monitorProfileId = request.identity?.monitorProfile?.id ?? null;
    const teacherProfileId = request.identity?.teacherProfile?.id ?? null;
    const accountName =
      request.identity?.adminAccount?.displayName ??
      request.identity?.monitorProfile?.displayName ??
      request.identity?.teacherProfile?.displayName ??
      user?.email ??
      accountId;

    if (roles.includes('admin')) {
      return {
        accountId,
        accountName,
        role: 'ADMIN',
        monitorProfileId,
        teacherProfileId,
      };
    }
    if (roles.includes('monitor')) {
      return {
        accountId,
        accountName,
        role: 'MONITOR',
        monitorProfileId,
        teacherProfileId,
      };
    }
    if (roles.includes('teacher')) {
      return {
        accountId,
        accountName,
        role: 'TEACHER',
        monitorProfileId,
        teacherProfileId,
      };
    }
    return {
      accountId,
      accountName,
      role: 'PARENT',
      monitorProfileId: null,
      teacherProfileId: null,
      studentProfileIds: request.currentProfileId ? [request.currentProfileId] : undefined,
    };
  }

  submitOneOnOneLeave = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = request.body as OneOnOneLeaveInput;
    const result = await this.leaveAndRescheduleService.submitOneOnOneLeave(body, actor);
    reply.status(200).send(result);
  };

  moveSameTeacher = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = request.body as SameTeacherMoveInput;
    const result = await this.leaveAndRescheduleService.moveSameTeacher(body, actor);
    reply.status(200).send(result);
  };

  changeStudent = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = request.body as ChangeStudentInput;
    const result = await this.leaveAndRescheduleService.changeStudent(body, actor);
    reply.status(200).send(result);
  };

  submitTeacherLeave = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = request.body as TeacherLeaveInput;
    const result = await this.leaveAndRescheduleService.submitTeacherLeave(body, actor);
    reply.status(200).send(result);
  };

  resumeTeacherLeave = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = request.body as TeacherResumeInput;
    const result = await this.leaveAndRescheduleService.resumeTeacherLeave(body, actor);
    reply.status(200).send(result);
  };

  getTeacherLeaveHandoffContext = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const actor = this.buildActor(request);
    const query = (request.query ?? {}) as TeacherLeaveHandoffContextQuery;
    const result = await this.leaveAndRescheduleService.getTeacherLeaveHandoffContext(
      { teacherId: query.teacherId, lessonDate: query.lessonDate },
      actor
    );
    reply.status(200).send(result);
  };

  getStudentRecentChangeStats = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const actor = this.buildActor(request);
    const params = request.params as { studentProfileId: string };
    const result = await this.leaveAndRescheduleService.getStudentRecentChangeStats(
      params.studentProfileId,
      actor
    );
    reply.status(200).send(result);
  };

  markException = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = request.body as MarkAttendanceExceptionInput;
    const result = await this.attendanceService.markException(body, actor);
    reply.status(200).send(result);
  };

  listOperationRecords = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const query = (request.query ?? {}) as OperationRecordsQuery;
    const result = await this.operationRecordQueryService.listOperationRecords(actor, query);
    reply.status(200).send(result);
  };

  listAnomalies = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    if (actor.role !== 'ADMIN' && actor.role !== 'MONITOR') {
      throw new ApiError('Only monitors and admins can view attendance anomalies', 403, 'FORBIDDEN');
    }
    const query = (request.query ?? {}) as AnomaliesQuery;
    const items = await this.attendanceAnomalyMapper.list({
      teacherId: query.teacherId,
      recordDomain: query.domain,
      weekStartDate: query.weekStart,
    });
    reply.status(200).send({ items });
  };

  listTeacherHistory = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const query = (request.query ?? {}) as TeacherHistoryQueryInput;
    const result = await this.teacherHistoryService.listTeachingHistory(query, actor);
    reply.status(200).send(result);
  };

  updateTeacherHistoryNotes = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const actor = this.buildActor(request);
    const params = request.params as { timeslotId: string };
    const body = request.body as UpdateTeacherHistoryNotesInput;
    const result = await this.teacherHistoryService.updatePostLessonNotes(
      params.timeslotId,
      body,
      actor
    );
    reply.status(200).send(result);
  };
}
