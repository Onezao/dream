/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  AttendanceAnomalyMapper,
  AttendanceService,
  LeaveAndRescheduleService,
  OperationRecordMapper,
  TeacherHistoryService,
  TimeSlotClock,
  TimeslotMapper,
  type AnomalyDomain,
  type AttendanceActorContext,
  type ChangeStudentInput,
  type ListOperationRecordsFilter,
  type MarkAttendanceExceptionInput,
  type OneOnOneLeaveInput,
  type OperationRecordEntity,
  type OperationRecordMonitorFacet,
  type SameTeacherMoveInput,
  type TeacherHistoryQueryInput,
  type TeacherLeaveInput,
  type TeacherResumeInput,
  type TimeslotRecord,
  type UpdateTeacherHistoryNotesInput,
} from '@topeetop/dream-core';
import type { AuthUser } from '../middlewares/auth.middleware.js';

export interface AttendanceControllerDeps {
  leaveAndRescheduleService?: LeaveAndRescheduleService;
  attendanceService?: AttendanceService;
  teacherHistoryService?: TeacherHistoryService;
  operationRecordMapper?: OperationRecordMapper;
  attendanceAnomalyMapper?: AttendanceAnomalyMapper;
  timeslotMapper?: TimeslotMapper;
}

export const OPERATION_RECORD_CATEGORIES = [
  'SUBSTITUTION',
  'LEAVE_RESCHEDULE',
  'ANOMALY',
  'SCHEDULING',
] as const;

export type OperationRecordCategory = (typeof OPERATION_RECORD_CATEGORIES)[number];

export const OPERATION_RECORD_CATEGORY_ACTION_TYPES: Record<OperationRecordCategory, string[]> = {
  SUBSTITUTION: ['ASSIGN_SUB', 'ONE_STEP_SUB_ASSIGN', 'REVOKE_SUB', 'GROUP_PAUSE'],
  LEAVE_RESCHEDULE: [
    'ONE_ON_ONE_LEAVE',
    'STUDENT_ABSENT_DEDUCT',
    'SAME_TEACHER_MOVE',
    'CHANGE_STUDENT',
    'TEACHER_LEAVE',
    'TEACHER_LEAVE_RESUME',
    'ONE_STEP_LEAVE_ONLY',
    'PARENT_PENDING_RELEASE',
  ],
  ANOMALY: [
    'STUDENT_ABSENT',
    'TEACHER_ABSENT',
    'TEACHER_LATE',
    'TEACHER_EARLY_LEAVE',
    'RESTORE_NORMAL',
    'ANOMALY_REFUND',
    'ANOMALY_REFUND_UNATTENDED',
  ],
  SCHEDULING: ['SCHEDULE_BATCH', 'UNSCHEDULE_TO_POOL'],
};

export interface OperationRecordsQuery {
  from?: string;
  to?: string;
  category?: OperationRecordCategory;
  sort?: 'newest' | 'oldest';
  monitorId?: string;
  page?: number;
  pageSize?: number;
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

interface OperationRecordNavigation {
  studentProfileId?: string;
  classId?: string;
  timeslotId?: string;
  lessonDate?: string;
}

/** UTC+8 natural-day start (00:00 +08:00) as a UTC instant. */
function utc8DayStart(dateStr: string): Date {
  const { year, month, day } = TimeSlotClock.parseIsoDate(dateStr);
  return new Date(Date.UTC(year, month - 1, day, -8, 0, 0, 0));
}

/** UTC+8 natural-day end (23:59:59.999 +08:00, inclusive) as a UTC instant. */
function utc8DayEnd(dateStr: string): Date {
  const { year, month, day } = TimeSlotClock.parseIsoDate(dateStr);
  return new Date(Date.UTC(year, month - 1, day, 16, 0, 0, 0) - 1);
}

/** Extracts a timeslot pointer from `contextJson` without leaking other fields. */
function extractTimeslotIdFromContext(
  contextJson: Record<string, unknown> | null
): string | null {
  if (!contextJson) {
    return null;
  }
  const single = contextJson.timeslotId;
  if (typeof single === 'string' && single.trim()) {
    return single.trim();
  }
  const ids = contextJson.timeslotIds;
  if (Array.isArray(ids)) {
    const first = ids[0];
    if (typeof first === 'string' && first.trim()) {
      return first.trim();
    }
  }
  const target = contextJson.targetTimeslotId;
  if (typeof target === 'string' && target.trim()) {
    return target.trim();
  }
  // Anomaly refunds persist the affected slot as `cancelledTimeslotId`.
  const cancelled = contextJson.cancelledTimeslotId;
  if (typeof cancelled === 'string' && cancelled.trim()) {
    return cancelled.trim();
  }
  return null;
}

/**
 * HTTP controller for M3B attendance, leave/reschedule, operation records, anomalies, and teacher history.
 */
export class AttendanceController {
  private readonly leaveAndRescheduleService: LeaveAndRescheduleService;
  private readonly attendanceService: AttendanceService;
  private readonly teacherHistoryService: TeacherHistoryService;
  private readonly operationRecordMapper: OperationRecordMapper;
  private readonly attendanceAnomalyMapper: AttendanceAnomalyMapper;
  private readonly timeslotMapper: TimeslotMapper;

  constructor(deps: AttendanceControllerDeps = {}) {
    this.leaveAndRescheduleService =
      deps.leaveAndRescheduleService ?? new LeaveAndRescheduleService();
    this.attendanceService = deps.attendanceService ?? new AttendanceService();
    this.teacherHistoryService = deps.teacherHistoryService ?? new TeacherHistoryService();
    this.operationRecordMapper = deps.operationRecordMapper ?? new OperationRecordMapper();
    this.attendanceAnomalyMapper =
      deps.attendanceAnomalyMapper ?? new AttendanceAnomalyMapper();
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper();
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
    if (actor.role !== 'ADMIN' && actor.role !== 'MONITOR') {
      throw new ApiError('Only monitors and admins can view operation records', 403, 'FORBIDDEN');
    }
    const query = (request.query ?? {}) as OperationRecordsQuery;
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const offset = (page - 1) * pageSize;
    // Monitor is always scoped to self; admin may optionally filter by a monitor.
    const operatorId = actor.role === 'ADMIN' ? query.monitorId : actor.accountId;

    const now = new Date();
    const from = query.from ? utc8DayStart(query.from) : utc8DayStart(
      TimeSlotClock.addDaysIsoDate(TimeSlotClock.getTodayDateUtc8(now), -7)
    );
    const to = query.to ? utc8DayEnd(query.to) : now;
    const actionTypes = query.category
      ? OPERATION_RECORD_CATEGORY_ACTION_TYPES[query.category]
      : undefined;

    const filter: ListOperationRecordsFilter = {
      operatorId,
      actionTypes,
      from,
      to,
      sort: query.sort ?? 'newest',
      limit: pageSize,
      offset,
    };

    // Facets are admin-only and intentionally ignore `monitorId`, so selecting a
    // monitor never shrinks the set of selectable monitors. A facet failure must
    // not block the list, so it degrades to an empty array.
    const monitorFacetsPromise: Promise<OperationRecordMonitorFacet[]> =
      actor.role === 'ADMIN'
        ? this.operationRecordMapper
            .listMonitorFacets({ actionTypes, from, to })
            .catch(() => [] as OperationRecordMonitorFacet[])
        : Promise.resolve([]);

    const [items, total, monitorFacets] = await Promise.all([
      this.operationRecordMapper.list(filter),
      this.operationRecordMapper.count(filter),
      monitorFacetsPromise,
    ]);

    const itemsWithNavigation = await this.attachNavigation(items);
    reply.status(200).send({
      items: itemsWithNavigation,
      total,
      page,
      pageSize,
      monitorFacets,
    });
  };

  private async attachNavigation(
    items: OperationRecordEntity[]
  ): Promise<
    Array<
      Omit<OperationRecordEntity, 'contextJson'> & {
        isCrossHighTier: boolean;
        navigation: OperationRecordNavigation;
      }
    >
  > {
    const timeslotIds = new Set<string>();
    for (const item of items) {
      const timeslotId = extractTimeslotIdFromContext(item.contextJson);
      if (timeslotId) {
        timeslotIds.add(timeslotId);
      }
    }

    const recordsById = new Map<string, TimeslotRecord>();
    if (timeslotIds.size > 0) {
      const records = await this.timeslotMapper.findByIds([...timeslotIds]);
      for (const record of records) {
        recordsById.set(record.id, record);
      }
    }

    return items.map((item) => {
      const timeslotId = extractTimeslotIdFromContext(item.contextJson);
      const timeslot = timeslotId ? recordsById.get(timeslotId) : undefined;
      const navigation: OperationRecordNavigation = {};
      if (timeslot) {
        navigation.timeslotId = timeslot.id;
        const studentProfileId = timeslot.actualStudentProfileId ?? timeslot.studentProfileId;
        if (studentProfileId) {
          navigation.studentProfileId = studentProfileId;
        }
        if (timeslot.classId) {
          navigation.classId = timeslot.classId;
        }
        if (timeslot.lessonDate) {
          navigation.lessonDate = timeslot.lessonDate;
        }
      }
      // Strip raw contextJson so sensitive context fields never reach the client.
      // Surface only the cross-high-tier flag as a first-class field.
      const { contextJson, ...rest } = item;
      return {
        ...rest,
        isCrossHighTier: contextJson?.isCrossHighTier === true,
        navigation,
      };
    });
  }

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
