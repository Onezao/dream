/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AttendanceAnomalyMapper } from '../../db/AttendanceAnomalyMapper.js';
import { ClassMapper } from '../../db/ClassMapper.js';
import { ClassStudentMapper } from '../../db/ClassStudentMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import { OperationRecordMapper } from '../../db/OperationRecordMapper.js';
import { SlotOverrideMapper } from '../../db/SlotOverrideMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { SubstitutionTicketMapper } from '../../db/SubstitutionTicketMapper.js';
import { TeacherLeaveRequestMapper } from '../../db/TeacherLeaveRequestMapper.js';
import { TeacherLeaveSlotMapper } from '../../db/TeacherLeaveSlotMapper.js';
import {
  type CreateTeacherSlotOccupancyDbInput,
  TeacherSlotOccupancyMapper,
} from '../../db/TeacherSlotOccupancyMapper.js';
import {
  TeacherWeeklyTemplateMapper,
  type WeeklyDayKey,
} from '../../db/TeacherWeeklyTemplateMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type { TimeslotRecord } from '../orders/orders.types.js';
import {
  type ClassSchedulePort,
  type SlotOverridePort,
  TimeSlotClock,
} from '../scheduling/scheduling.types.js';
import {
  assertPostStartConfirmed,
  mergePostStartContext,
} from '../shared/PostStartConfirmHelper.js';
import {
  ASYNC_TASK_KEYS,
  MAX_TASK_RELAY_DELAY_MS,
  bestEffortScheduleDelayedTask,
  buildLeaveExpireIdempotencyKey,
  type TaskDelaySchedulerPort,
} from '../shared/TaskDelaySchedulerPort.js';
import {
  type AttendanceActorContext,
  type ChangeStudentInput,
  ChangeStudentSchema,
  type ClassOwnershipQueryPort,
  computeHoursBeforeStart,
  computeSlot30mRange,
  CrossMonitorRescueGuard,
  deriveTimeWindowBucket,
  getNaturalMondayUtc8,
  type M4AttendanceNotificationPort,
  type OneOnOneLeaveInput,
  OneOnOneLeaveSchema,
  type SameTeacherMoveInput,
  SameTeacherMoveSchema,
  type StudentOwnershipQueryPort,
  type StudentRecentChangeStats,
  type TeacherLeaveDaySlotItem,
  type TeacherLeaveDaySlotStatus,
  type TeacherLeaveInput,
  TeacherLeaveSchema,
  type TeacherNotesPort,
  type TeacherOwnershipQueryPort,
  type TeacherResumeInput,
  TeacherResumeSchema,
} from './attendance.types.js';

function isPgUniqueViolation(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { code?: unknown }).code === '23505');
}

export interface LeaveAndRescheduleServiceDeps {
  db?: DatabaseService;
  timeslotMapper?: TimeslotMapper;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  teacherLeaveRequestMapper?: TeacherLeaveRequestMapper;
  teacherLeaveSlotMapper?: TeacherLeaveSlotMapper;
  substitutionTicketMapper?: SubstitutionTicketMapper;
  attendanceAnomalyMapper?: AttendanceAnomalyMapper;
  operationRecordMapper?: OperationRecordMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  classMapper?: ClassMapper;
  classStudentMapper?: ClassStudentMapper;
  studentProfileMapper?: StudentProfileMapper;
  slotOverrideMapper?: SlotOverrideMapper;
  teacherWeeklyTemplateMapper?: TeacherWeeklyTemplateMapper;
  slotOverridePort?: SlotOverridePort;
  teacherOwnershipPort?: TeacherOwnershipQueryPort;
  classOwnershipPort?: ClassOwnershipQueryPort;
  classSchedulePort?: ClassSchedulePort;
  studentOwnershipPort?: StudentOwnershipQueryPort;
  notificationPort?: M4AttendanceNotificationPort;
  teacherNotesPort?: TeacherNotesPort;
  taskDelaySchedulerPort?: TaskDelaySchedulerPort;
  now?: () => Date;
}

/**
 * M3B core service for 1v1 leave, same-teacher move, student change, and teacher 1-12 slot leave/resume.
 */
export class LeaveAndRescheduleService {
  private readonly db?: DatabaseService;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly occupancyMapper: TeacherSlotOccupancyMapper;
  private readonly teacherLeaveRequestMapper: TeacherLeaveRequestMapper;
  private readonly teacherLeaveSlotMapper: TeacherLeaveSlotMapper;
  private readonly substitutionTicketMapper: SubstitutionTicketMapper;
  private readonly attendanceAnomalyMapper: AttendanceAnomalyMapper;
  private readonly operationRecordMapper: OperationRecordMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly classMapper: ClassMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly slotOverrideMapper: SlotOverrideMapper;
  private readonly teacherWeeklyTemplateMapper: TeacherWeeklyTemplateMapper;
  private readonly slotOverridePort?: SlotOverridePort;
  private readonly teacherOwnershipPort?: TeacherOwnershipQueryPort;
  private readonly classOwnershipPort?: ClassOwnershipQueryPort;
  private readonly classSchedulePort?: ClassSchedulePort;
  private readonly studentOwnershipPort?: StudentOwnershipQueryPort;
  private readonly notificationPort?: M4AttendanceNotificationPort;
  private readonly teacherNotesPort?: TeacherNotesPort;
  private readonly taskDelaySchedulerPort?: TaskDelaySchedulerPort;
  private readonly now: () => Date;

  constructor(deps: LeaveAndRescheduleServiceDeps = {}) {
    this.db = deps.db;
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(this.db);
    this.occupancyMapper = deps.occupancyMapper ?? new TeacherSlotOccupancyMapper(this.db);
    this.teacherLeaveRequestMapper =
      deps.teacherLeaveRequestMapper ?? new TeacherLeaveRequestMapper(this.db);
    this.teacherLeaveSlotMapper =
      deps.teacherLeaveSlotMapper ?? new TeacherLeaveSlotMapper(this.db);
    this.substitutionTicketMapper =
      deps.substitutionTicketMapper ?? new SubstitutionTicketMapper(this.db);
    this.attendanceAnomalyMapper =
      deps.attendanceAnomalyMapper ?? new AttendanceAnomalyMapper(this.db);
    this.operationRecordMapper = deps.operationRecordMapper ?? new OperationRecordMapper(this.db);
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper(this.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(this.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(this.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(this.db);
    this.slotOverrideMapper = deps.slotOverrideMapper ?? new SlotOverrideMapper(this.db);
    this.teacherWeeklyTemplateMapper =
      deps.teacherWeeklyTemplateMapper ?? new TeacherWeeklyTemplateMapper(this.db);
    this.slotOverridePort = deps.slotOverridePort;
    this.teacherOwnershipPort = deps.teacherOwnershipPort;
    this.classOwnershipPort = deps.classOwnershipPort;
    this.classSchedulePort = deps.classSchedulePort;
    this.studentOwnershipPort = deps.studentOwnershipPort;
    this.notificationPort = deps.notificationPort;
    this.teacherNotesPort = deps.teacherNotesPort;
    this.taskDelaySchedulerPort = deps.taskDelaySchedulerPort;
    this.now = deps.now ?? (() => new Date());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  private async resolveTeacherOwner(
    teacherId: string | null,
    client: PoolClient
  ): Promise<{ monitorProfileId: string | null; monitorDisplayName: string | null }> {
    if (!teacherId || !this.teacherOwnershipPort) {
      return { monitorProfileId: null, monitorDisplayName: null };
    }
    const info = await this.teacherOwnershipPort.getTeacherOwnership(teacherId, client);
    return {
      monitorProfileId: info.monitorProfileId,
      monitorDisplayName: info.monitorDisplayName ?? null,
    };
  }

  private async resolveTeacherOwnerMonitorId(
    teacherId: string | null,
    client: PoolClient
  ): Promise<string | null> {
    const owner = await this.resolveTeacherOwner(teacherId, client);
    return owner.monitorProfileId;
  }

  private async assertParentOwnsTimeslots(
    timeslots: TimeslotRecord[],
    actor: AttendanceActorContext,
    client: PoolClient
  ): Promise<void> {
    for (const ts of timeslots) {
      const studentId = ts.actualStudentProfileId ?? ts.studentProfileId;
      if (!studentId) {
        throw new ApiError('Parent does not own this timeslot', 403, 'FORBIDDEN');
      }
      if (this.studentOwnershipPort) {
        const ownership = await this.studentOwnershipPort.getStudentOwnership(studentId, client);
        if (ownership.accountId !== actor.accountId) {
          throw new ApiError('Parent does not own this student profile', 403, 'FORBIDDEN');
        }
      } else if (actor.studentProfileIds && !actor.studentProfileIds.includes(studentId)) {
        throw new ApiError('Parent does not own this student profile', 403, 'FORBIDDEN');
      }
    }
  }

  /**
   * 1v1 leave / return-to-pool (or <3h student absent deduction for monitors/admins).
   */
  async submitOneOnOneLeave(
    rawInput: OneOnOneLeaveInput,
    actor: AttendanceActorContext
  ): Promise<{
    processedTimeslotIds: string[];
    disposition: 'UNSCHEDULED' | 'STUDENT_ABSENT_DEDUCT';
    operationRecordId: string;
    isCrossGroupRescue: boolean;
  }> {
    const input = OneOnOneLeaveSchema.parse(rawInput);
    const uniqueIds = Array.from(new Set(input.timeslotIds)).sort();
    const now = this.now();

    const txResult = await this.runTx(async (client) => {
      const timeslots = await this.timeslotMapper.findByIdsForUpdate(uniqueIds, client);
      if (timeslots.length !== uniqueIds.length) {
        throw new ApiError('One or more timeslots were not found', 404, 'TIMESLOT_NOT_FOUND');
      }

      for (const ts of timeslots) {
        if (ts.slotKind !== 'ONE_ON_ONE' || ts.status !== 'SCHEDULED' || !ts.lessonStartAt) {
          throw new ApiError(
            'Only scheduled 1v1 timeslots can be cancelled for leave',
            409,
            'INVALID_TIMESLOT_STATE'
          );
        }
      }

      let isCrossGroupRescue = false;
      const teacherOwner = await this.resolveTeacherOwner(
        timeslots[0].originalTeacherId ?? null,
        client
      );
      const ownerMonitorId = teacherOwner.monitorProfileId;

      if (actor.role === 'PARENT') {
        await this.assertParentOwnsTimeslots(timeslots, actor, client);
        for (const ts of timeslots) {
          const hoursBefore = computeHoursBeforeStart(ts.lessonStartAt!, now);
          if (hoursBefore < 24) {
            throw new ApiError(
              'Parents cannot cancel 1v1 lessons less than 24 hours before start',
              403,
              'PARENT_LEAVE_UNDER_24H'
            );
          }
        }
      } else if (actor.role === 'MONITOR') {
        const guard = CrossMonitorRescueGuard.evaluate({
          actor,
          action: 'RETURN_UNSCHEDULED_UNDER_3H',
          ownerMonitorProfileId: ownerMonitorId,
          timeslots,
          now,
        });
        isCrossGroupRescue = guard.isCrossGroupRescue;
      } else if (actor.role !== 'ADMIN') {
        throw new ApiError('Teachers cannot submit student 1v1 leave', 403, 'FORBIDDEN');
      }

      const postStartResult =
        actor.role === 'MONITOR' || actor.role === 'ADMIN'
          ? assertPostStartConfirmed(timeslots, input.confirmPostStart, now)
          : null;

      const hasUnder3h = timeslots.some(
        (ts) => computeHoursBeforeStart(ts.lessonStartAt!, now) < 3
      );
      const isStudentAbsentDeduct =
        actor.role !== 'PARENT' &&
        hasUnder3h &&
        input.under3hDisposition === 'STUDENT_ABSENT_DEDUCT';

      const reason = input.reason?.trim() || '1v1 student leave';
      const weekStartDate = getNaturalMondayUtc8(now);

      for (const ts of timeslots) {
        const hoursBefore = computeHoursBeforeStart(ts.lessonStartAt!, now);
        const bucket = deriveTimeWindowBucket(hoursBefore);
        const studentId = ts.actualStudentProfileId ?? ts.studentProfileId;

        await this.occupancyMapper.deleteByTimeslotId(ts.id, client);

        const activeTicket = await this.substitutionTicketMapper.findActiveByTimeslotIdForUpdate(
          ts.id,
          client
        );
        if (activeTicket) {
          await this.substitutionTicketMapper.markCancelled(
            {
              id: activeTicket.id,
              cancelCode: 'RETURNED_OR_MOVED',
              cancelReason: reason,
              handledBy: actor.accountId,
              handledByName: actor.accountName ?? actor.accountId,
            },
            client
          );
        }

        if (isStudentAbsentDeduct) {
          await this.timeslotMapper.cancelScheduledByIds([ts.id], 'DEDUCTION', client);
          if (studentId) {
            await this.attendanceAnomalyMapper.create(
              {
                recordDomain: 'STUDENT',
                studentProfileId: studentId,
                timeslotId: ts.id,
                slotKind: 'ONE_ON_ONE',
                anomalyType: 'STUDENT_ABSENT',
                timeWindowBucket: bucket,
                hoursBeforeStart: hoursBefore,
                isIrregularCounted: false,
                weekStartDate,
                sourceRole: actor.role,
                operatorId: actor.accountId,
                reason,
                dispositionResult: 'STUDENT_ABSENT_DEDUCT',
              },
              client
            );
          }
          await this.entityStateLogMapper.append(
            {
              entityType: 'TIMESLOT',
              entityId: ts.id,
              fromStatus: 'SCHEDULED',
              toStatus: 'CANCELLED',
              actorAccountId: actor.accountId,
              reason,
              contextJson: mergePostStartContext(
                { disposition: 'STUDENT_ABSENT_DEDUCT' },
                postStartResult
              ),
            },
            client
          );
        } else {
          await this.timeslotMapper.unscheduleToPool(ts.id, client);
          if (studentId && hoursBefore < 24) {
            await this.attendanceAnomalyMapper.create(
              {
                recordDomain: 'STUDENT',
                studentProfileId: studentId,
                timeslotId: ts.id,
                slotKind: 'ONE_ON_ONE',
                anomalyType:
                  hoursBefore < 3 ? 'STUDENT_UNDER_3H_CHANGE' : 'STUDENT_SAME_DAY_LEAVE',
                timeWindowBucket: bucket,
                hoursBeforeStart: hoursBefore,
                isIrregularCounted: false,
                weekStartDate,
                sourceRole: actor.role,
                operatorId: actor.accountId,
                reason,
                dispositionResult: 'LENIENT_RETURN',
              },
              client
            );
          }
          await this.entityStateLogMapper.append(
            {
              entityType: 'TIMESLOT',
              entityId: ts.id,
              fromStatus: 'SCHEDULED',
              toStatus: 'UNSCHEDULED',
              actorAccountId: actor.accountId,
              reason,
              contextJson: mergePostStartContext(
                { disposition: 'LENIENT_RETURN' },
                postStartResult
              ),
            },
            client
          );
        }
      }

      const firstLeaveTs = timeslots[0];
      const lastLeaveTs = timeslots[timeslots.length - 1];
      const op = await this.operationRecordMapper.append(
        {
          operatorId: actor.accountId,
          operatorName: actor.accountName ?? actor.accountId,
          operatorRole: actor.role,
          actionType: isStudentAbsentDeduct ? 'STUDENT_ABSENT_DEDUCT' : 'ONE_ON_ONE_LEAVE',
          targetSummary: `1v1 x${timeslots.length}`,
          detailSummary: `${isStudentAbsentDeduct ? 'Deducted' : 'Returned'} ${timeslots.length} slot(s)`,
          responsibleTeacherId: firstLeaveTs.originalTeacherId,
          isUnder3h: hasUnder3h,
          isCrossGroupRescue,
          origOwnerName: isCrossGroupRescue ? teacherOwner.monitorDisplayName : null,
          reason,
          contextJson: mergePostStartContext(
            {
              timeslotIds: uniqueIds,
              lessonDate: firstLeaveTs.lessonDate,
              slotStartAt: firstLeaveTs.slotStartAt,
              slotEndAt: lastLeaveTs.slotEndAt,
              slotCount: timeslots.length,
              slotKind: firstLeaveTs.slotKind,
              studentProfileId:
                firstLeaveTs.actualStudentProfileId ?? firstLeaveTs.studentProfileId,
              classId: firstLeaveTs.classId,
              teacherId: firstLeaveTs.originalTeacherId,
            },
            postStartResult
          ),
        },
        client
      );

      return {
        processedTimeslotIds: uniqueIds,
        disposition: isStudentAbsentDeduct
          ? ('STUDENT_ABSENT_DEDUCT' as const)
          : ('UNSCHEDULED' as const),
        operationRecordId: op.id,
        isCrossGroupRescue,
        ownerMonitorId,
      };
    });

    if (this.notificationPort) {
      await this.notificationPort.dispatchAfterCommit({
        eventType: 'ONE_ON_ONE_LEAVE',
        actorAccountId: actor.accountId,
        timeslotIds: txResult.processedTimeslotIds,
        isCrossGroupRescue: txResult.isCrossGroupRescue,
        origOwnerMonitorId: txResult.ownerMonitorId,
        payload: { disposition: txResult.disposition },
      });
    }

    return {
      processedTimeslotIds: txResult.processedTimeslotIds,
      disposition: txResult.disposition,
      operationRecordId: txResult.operationRecordId,
      isCrossGroupRescue: txResult.isCrossGroupRescue,
    };
  }

  private async assertTeacherTargetSlotsAvailable(
    teacherId: string,
    targetSlotRefs: Array<{ lessonDate: string; slotStartAt: string }>,
    timeslotIdsToRelease: string[],
    client: PoolClient
  ): Promise<void> {
    if (typeof this.slotOverrideMapper.lockByTeacherSlots === 'function') {
      const overrides = await this.slotOverrideMapper.lockByTeacherSlots(
        teacherId,
        targetSlotRefs,
        client
      );
      for (const ov of overrides) {
        if (
          ov.overrideType === 'LEAVE_UNAVAILABLE' ||
          ov.overrideType === 'LOCKED_UNAVAILABLE'
        ) {
          throw new ApiError(
            `Teacher slot ${ov.lessonDate} ${ov.slotStartAt} is unavailable (${ov.overrideType})`,
            409,
            'SLOT_CONFLICT_DETECTED'
          );
        }
      }
    }

    for (const id of timeslotIdsToRelease) {
      await this.occupancyMapper.deleteByTimeslotId(id, client);
    }

    if (typeof this.occupancyMapper.findBusyTeacherIdsInSlots === 'function') {
      const busyIds = await this.occupancyMapper.findBusyTeacherIdsInSlots(
        [teacherId],
        targetSlotRefs,
        client
      );
      if (busyIds.has(teacherId)) {
        throw new ApiError(
          'Teacher already has a scheduled lesson or hold in target slot',
          409,
          'SLOT_CONFLICT_DETECTED'
        );
      }
    }
  }

  private async cancelActiveTicketOnMove(
    timeslotId: string,
    reason: string,
    actor: AttendanceActorContext,
    client: PoolClient
  ): Promise<string | null> {
    const activeTicket = await this.substitutionTicketMapper.findActiveByTimeslotIdForUpdate(
      timeslotId,
      client
    );
    if (!activeTicket) {
      return null;
    }
    const revokedSubTeacherId =
      activeTicket.status === 'ASSIGNED' ? (activeTicket.substituteTeacherId ?? null) : null;
    await this.substitutionTicketMapper.markCancelled(
      {
        id: activeTicket.id,
        cancelCode: 'RETURNED_OR_MOVED',
        cancelReason: reason,
        handledBy: actor.accountId,
        handledByName: actor.accountName ?? actor.accountId,
      },
      client
    );
    return revokedSubTeacherId;
  }

  private async insertPrimaryOccupanciesOrThrow(
    inputs: CreateTeacherSlotOccupancyDbInput[],
    client: PoolClient
  ): Promise<void> {
    try {
      await this.occupancyMapper.insertOccupanciesStrict(inputs, client);
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw new ApiError(
          'Target slot conflicts with an existing teacher occupancy',
          409,
          'SLOT_CONFLICT_DETECTED'
        );
      }
      throw err;
    }
  }

  private async resolveGroupClassOwnerMonitorId(
    classId: string,
    client: PoolClient
  ): Promise<string | null> {
    if (typeof this.classMapper.findByIdForShare === 'function') {
      const cls = await this.classMapper.findByIdForShare(classId, client);
      if (!cls) {
        throw new ApiError('Group class not found', 404, 'CLASS_NOT_FOUND');
      }
      return cls.monitorProfileId;
    }
    if (typeof this.classMapper.findById === 'function') {
      const cls = await this.classMapper.findById(classId, client);
      if (!cls) {
        throw new ApiError('Group class not found', 404, 'CLASS_NOT_FOUND');
      }
      return cls.monitorProfileId;
    }
    if (this.classOwnershipPort) {
      const cls = await this.classOwnershipPort.getClassOwnership(classId, client);
      return cls.monitorProfileId;
    }
    return null;
  }

  private async assertClassStudentsNoTargetConflict(
    ts: TimeslotRecord,
    targetLessonDate: string,
    targetSlotRefs: Array<{ lessonDate: string; slotStartAt: string }>,
    client: PoolClient
  ): Promise<void> {
    const members =
      typeof this.classStudentMapper.listByClassId === 'function'
        ? await this.classStudentMapper.listByClassId(ts.classId!, ['ACTIVE'], client)
        : [];
    const sortedStudentIds = [...new Set(members.map((m) => m.studentProfileId))].sort((a, b) =>
      a.localeCompare(b)
    );

    for (const sid of sortedStudentIds) {
      if (typeof this.studentProfileMapper.findByIdForUpdate === 'function') {
        await this.studentProfileMapper.findByIdForUpdate(sid, client);
      }
    }

    const targetKeySet = new Set(targetSlotRefs.map((r) => `${r.lessonDate}|${r.slotStartAt}`));
    for (const sid of sortedStudentIds) {
      const has1v1 = await this.timeslotMapper.hasStudent1v1Conflict(sid, targetSlotRefs, client);
      if (has1v1) {
        throw new ApiError(
          'An active class student already has a scheduled 1v1 lesson in target slot',
          409,
          'STUDENT_SLOT_CONFLICT'
        );
      }

      if (typeof this.occupancyMapper.hasStudent1v1HoldConflict === 'function') {
        const hasHold = await this.occupancyMapper.hasStudent1v1HoldConflict(
          sid,
          targetSlotRefs,
          client
        );
        if (hasHold) {
          throw new ApiError(
            'An active class student has an active renewal hold in target slot',
            409,
            'STUDENT_SLOT_CONFLICT'
          );
        }
      }

      if (
        typeof this.classStudentMapper.listActiveClassIdsByStudent !== 'function' ||
        typeof this.timeslotMapper.findGroupLessonsByClassIdsInRange !== 'function'
      ) {
        continue;
      }

      const activeClassIds = await this.classStudentMapper.listActiveClassIdsByStudent(sid, client);
      if (activeClassIds.length === 0) {
        continue;
      }
      const groupLessons = await this.timeslotMapper.findGroupLessonsByClassIdsInRange(
        activeClassIds,
        targetLessonDate,
        targetLessonDate,
        client
      );
      for (const g of groupLessons) {
        if (g.id === ts.id || !g.lessonDate || !g.slotStartAt) {
          continue;
        }
        const gFirstKey = `${g.lessonDate}|${g.slotStartAt}`;
        const gSecondHm = TimeSlotClock.slotIndexToHm(TimeSlotClock.hmToSlotIndex(g.slotStartAt) + 1);
        const gSecondKey = `${g.lessonDate}|${gSecondHm}`;
        if (targetKeySet.has(gFirstKey) || targetKeySet.has(gSecondKey)) {
          throw new ApiError(
            'An active class student has an overlapping group lesson in target slot',
            409,
            'STUDENT_SLOT_CONFLICT'
          );
        }
      }
    }
  }

  private async moveGroupSameTeacher(
    ts: TimeslotRecord,
    input: SameTeacherMoveInput,
    actor: AttendanceActorContext,
    now: Date,
    client: PoolClient
  ): Promise<{
    movedTimeslotIds: string[];
    operationRecordId: string;
    isCrossGroupRescue: boolean;
    ownerMonitorId: string | null;
    revokedSubTeacherIds: string[];
  }> {
    if (ts.status !== 'SCHEDULED' || !ts.lessonStartAt || !ts.originalTeacherId || !ts.classId) {
      throw new ApiError('Only scheduled group timeslots can be moved', 409, 'INVALID_TIMESLOT_STATE');
    }
    if (actor.role !== 'ADMIN' && actor.role !== 'MONITOR') {
      throw new ApiError(
        'Only monitors or administrators can move group class lessons',
        403,
        'FORBIDDEN'
      );
    }

    const ownerMonitorId = await this.resolveGroupClassOwnerMonitorId(ts.classId, client);
    const isCrossGroupRescue =
      actor.role === 'MONITOR'
        ? CrossMonitorRescueGuard.evaluate({
            actor,
            action: 'SAME_TEACHER_MOVE',
            ownerMonitorProfileId: ownerMonitorId,
            timeslots: [ts],
            now,
          }).isCrossGroupRescue
        : false;

    const targetStartIndex = TimeSlotClock.hmToSlotIndex(input.targetSlotStartAt);
    if (targetStartIndex + 1 > 47) {
      throw new ApiError(
        'Group lesson cannot start at 23:30 across midnight',
        400,
        'INVALID_SLOT_TIME'
      );
    }
    const slot60 = TimeSlotClock.computeSlot60m(input.targetLessonDate, input.targetSlotStartAt);
    const targetSlotRefs = [
      { lessonDate: slot60.first.lessonDate, slotStartAt: slot60.first.slotStartAt },
      { lessonDate: slot60.second.lessonDate, slotStartAt: slot60.second.slotStartAt },
    ];

    await this.assertClassStudentsNoTargetConflict(
      ts,
      input.targetLessonDate,
      targetSlotRefs,
      client
    );

    const teacherId = ts.originalTeacherId;
    await this.assertTeacherTargetSlotsAvailable(teacherId, targetSlotRefs, [ts.id], client);

    const postStartResult = assertPostStartConfirmed([ts], input.confirmPostStart, now);

    const reason = input.reason?.trim() || 'Same-teacher group reschedule';
    const revokedSubTeacherId = await this.cancelActiveTicketOnMove(ts.id, reason, actor, client);

    await this.insertPrimaryOccupanciesOrThrow(
      [
        {
          teacherId,
          lessonDate: slot60.first.lessonDate,
          slotStartAt: slot60.first.slotStartAt,
          slotEndAt: slot60.first.slotEndAt,
          lessonStartAt: slot60.first.lessonStartAt,
          lessonEndAt: slot60.first.lessonEndAt,
          occupancyKind: 'LESSON_PRIMARY',
          timeslotId: ts.id,
        },
        {
          teacherId,
          lessonDate: slot60.second.lessonDate,
          slotStartAt: slot60.second.slotStartAt,
          slotEndAt: slot60.second.slotEndAt,
          lessonStartAt: slot60.second.lessonStartAt,
          lessonEndAt: slot60.second.lessonEndAt,
          occupancyKind: 'LESSON_PRIMARY',
          timeslotId: ts.id,
        },
      ],
      client
    );

    await this.timeslotMapper.rescheduleSameTeacher(
      {
        id: ts.id,
        lessonDate: slot60.first.lessonDate,
        slotStartAt: slot60.first.slotStartAt,
        slotEndAt: slot60.slotEndAt,
        lessonStartAt: slot60.lessonStartAt,
        lessonEndAt: slot60.lessonEndAt,
      },
      client
    );

    if (this.classSchedulePort) {
      await this.classSchedulePort.syncFirstScheduledAt(client, ts.classId);
    }

    await this.entityStateLogMapper.append(
      {
        entityType: 'TIMESLOT',
        entityId: ts.id,
        fromStatus: 'SCHEDULED',
        toStatus: 'SCHEDULED',
        actorAccountId: actor.accountId,
        reason,
        contextJson: mergePostStartContext(
          {
            action: 'SAME_TEACHER_MOVE_GROUP',
            targetLessonDate: slot60.first.lessonDate,
            targetSlotStartAt: slot60.first.slotStartAt,
            targetSlotEndAt: slot60.slotEndAt,
          },
          postStartResult
        ),
      },
      client
    );

    const hoursBefore = computeHoursBeforeStart(ts.lessonStartAt, now);
    const groupOrigOwnerName =
      isCrossGroupRescue && this.classOwnershipPort
        ? ((await this.classOwnershipPort.getClassOwnership(ts.classId, client))
            .monitorDisplayName ?? null)
        : null;
    const op = await this.operationRecordMapper.append(
      {
        operatorId: actor.accountId,
        operatorName: actor.accountName ?? actor.accountId,
        operatorRole: actor.role,
        actionType: 'SAME_TEACHER_MOVE',
        targetSummary: `Group move -> ${slot60.first.lessonDate} ${slot60.first.slotStartAt}-${slot60.slotEndAt}`,
        detailSummary: `Moved group timeslot ${ts.id} for teacher ${teacherId}`,
        responsibleTeacherId: teacherId,
        isUnder3h: hoursBefore < 3,
        isCrossGroupRescue,
        origOwnerName: groupOrigOwnerName,
        reason,
        contextJson: mergePostStartContext(
          {
            timeslotIds: [ts.id],
            origLessonDate: ts.lessonDate,
            origSlotStartAt: ts.slotStartAt,
            targetLessonDate: slot60.first.lessonDate,
            targetSlotStartAt: slot60.first.slotStartAt,
            slotCount: 1,
            classId: ts.classId,
            teacherId,
          },
          postStartResult
        ),
      },
      client
    );

    return {
      movedTimeslotIds: [ts.id],
      operationRecordId: op.id,
      isCrossGroupRescue,
      ownerMonitorId,
      revokedSubTeacherIds: revokedSubTeacherId ? [revokedSubTeacherId] : [],
    };
  }

  /**
   * Same-teacher reschedule for 1-4 consecutive 1v1 timeslots or a single GROUP timeslot.
   */
  async moveSameTeacher(
    rawInput: SameTeacherMoveInput,
    actor: AttendanceActorContext
  ): Promise<{
    movedTimeslotIds: string[];
    operationRecordId: string;
    isCrossGroupRescue: boolean;
  }> {
    const input = SameTeacherMoveSchema.parse(rawInput);
    const uniqueIds = Array.from(new Set(input.timeslotIds)).sort();
    const now = this.now();

    const txResult = await this.runTx(async (client) => {
      const timeslots = await this.timeslotMapper.findByIdsForUpdate(uniqueIds, client);
      if (timeslots.length !== uniqueIds.length) {
        throw new ApiError('One or more timeslots were not found', 404, 'TIMESLOT_NOT_FOUND');
      }

      timeslots.sort((a, b) => (a.slotStartAt ?? '').localeCompare(b.slotStartAt ?? ''));
      if (timeslots.length === 1 && timeslots[0].slotKind === 'GROUP') {
        return this.moveGroupSameTeacher(timeslots[0], input, actor, now, client);
      }

      for (const ts of timeslots) {
        if (
          ts.slotKind !== 'ONE_ON_ONE' ||
          ts.status !== 'SCHEDULED' ||
          !ts.lessonStartAt ||
          !ts.originalTeacherId
        ) {
          throw new ApiError(
            'Only scheduled 1v1 timeslots or a single scheduled group timeslot can be moved',
            409,
            'INVALID_TIMESLOT_STATE'
          );
        }
      }

      let isCrossGroupRescue = false;
      const teacherOwner = await this.resolveTeacherOwner(
        timeslots[0].originalTeacherId ?? null,
        client
      );
      const ownerMonitorId = teacherOwner.monitorProfileId;

      if (actor.role === 'PARENT') {
        if (timeslots.length > 1) {
          throw new ApiError(
            'Parents can only reschedule one lesson at a time',
            403,
            'PARENT_BATCH_MOVE_FORBIDDEN'
          );
        }
        await this.assertParentOwnsTimeslots(timeslots, actor, client);
        for (const ts of timeslots) {
          if (computeHoursBeforeStart(ts.lessonStartAt!, now) < 3) {
            throw new ApiError(
              'Parents cannot move lessons less than 3 hours before start',
              403,
              'PARENT_MOVE_UNDER_3H'
            );
          }
        }
      } else if (actor.role === 'MONITOR') {
        isCrossGroupRescue = CrossMonitorRescueGuard.evaluate({
          actor,
          action: 'SAME_TEACHER_MOVE',
          ownerMonitorProfileId: ownerMonitorId,
          timeslots,
          now,
        }).isCrossGroupRescue;
      } else if (actor.role !== 'ADMIN') {
        throw new ApiError('Teachers cannot move student lessons', 403, 'FORBIDDEN');
      }

      if (timeslots.length > 1) {
        const firstDate = timeslots[0].lessonDate;
        const firstTeacherId = timeslots[0].originalTeacherId;
        const firstStudentId =
          timeslots[0].actualStudentProfileId ?? timeslots[0].studentProfileId;
        for (let i = 1; i < timeslots.length; i += 1) {
          const prev = timeslots[i - 1];
          const curr = timeslots[i];
          const currStudentId = curr.actualStudentProfileId ?? curr.studentProfileId;
          if (
            curr.lessonDate !== firstDate ||
            curr.originalTeacherId !== firstTeacherId ||
            currStudentId !== firstStudentId ||
            !prev.slotStartAt ||
            !curr.slotStartAt ||
            TimeSlotClock.hmToSlotIndex(curr.slotStartAt) !==
              TimeSlotClock.hmToSlotIndex(prev.slotStartAt) + 1
          ) {
            throw new ApiError(
              'Batch reschedule requires 1 to 4 consecutive timeslots on the same day with the same student and teacher',
              400,
              'INVALID_BATCH_MOVE_SELECTION'
            );
          }
        }
      }

      const targetSlots: Array<ReturnType<typeof computeSlot30mRange>> = [];
      let currentStartHm = input.targetSlotStartAt;
      for (let i = 0; i < timeslots.length; i += 1) {
        const range = computeSlot30mRange(input.targetLessonDate, currentStartHm);
        targetSlots.push(range);
        currentStartHm = range.slotEndAt;
      }

      const targetSlotRefs = targetSlots.map((s) => ({
        lessonDate: s.lessonDate,
        slotStartAt: s.slotStartAt,
      }));
      const studentId = timeslots[0].actualStudentProfileId ?? timeslots[0].studentProfileId;
      if (studentId) {
        const hasConflict = await this.timeslotMapper.hasStudent1v1Conflict(
          studentId,
          targetSlotRefs,
          client
        );
        if (hasConflict) {
          throw new ApiError(
            'Student already has a scheduled 1v1 lesson in target slot',
            409,
            'STUDENT_SLOT_CONFLICT'
          );
        }
        if (
          typeof this.classStudentMapper.listActiveClassIdsByStudent === 'function' &&
          typeof this.timeslotMapper.findGroupLessonsByClassIdsInRange === 'function'
        ) {
          const activeClassIds = await this.classStudentMapper.listActiveClassIdsByStudent(
            studentId,
            client
          );
          if (activeClassIds.length > 0) {
            const groupLessons = await this.timeslotMapper.findGroupLessonsByClassIdsInRange(
              activeClassIds,
              input.targetLessonDate,
              input.targetLessonDate,
              client
            );
            const targetKeySet = new Set(
              targetSlotRefs.map((r) => `${r.lessonDate}|${r.slotStartAt}`)
            );
            for (const g of groupLessons) {
              if (!g.lessonDate || !g.slotStartAt) continue;
              const gFirstKey = `${g.lessonDate}|${g.slotStartAt}`;
              const gSecondHm = TimeSlotClock.slotIndexToHm(
                TimeSlotClock.hmToSlotIndex(g.slotStartAt) + 1
              );
              const gSecondKey = `${g.lessonDate}|${gSecondHm}`;
              if (targetKeySet.has(gFirstKey) || targetKeySet.has(gSecondKey)) {
                throw new ApiError(
                  'Student already has an overlapping group lesson in target slot',
                  409,
                  'STUDENT_SLOT_CONFLICT'
                );
              }
            }
          }
        }
      }

      const teacherId = timeslots[0].originalTeacherId!;
      await this.assertTeacherTargetSlotsAvailable(teacherId, targetSlotRefs, uniqueIds, client);

      const postStartResult =
        actor.role === 'MONITOR' || actor.role === 'ADMIN'
          ? assertPostStartConfirmed(timeslots, input.confirmPostStart, now)
          : null;

      const reason = input.reason?.trim() || 'Same-teacher reschedule';
      const weekStartDate = getNaturalMondayUtc8(now);
      let hasUnder3h = false;
      const revokedSubTeacherIdSet = new Set<string>();

      for (let i = 0; i < timeslots.length; i += 1) {
        const ts = timeslots[i];
        const target = targetSlots[i];
        const hoursBefore = computeHoursBeforeStart(ts.lessonStartAt!, now);
        if (hoursBefore < 3) {
          hasUnder3h = true;
        }

        const revokedSubTeacherId = await this.cancelActiveTicketOnMove(ts.id, reason, actor, client);
        if (revokedSubTeacherId) {
          revokedSubTeacherIdSet.add(revokedSubTeacherId);
        }
        await this.insertPrimaryOccupanciesOrThrow(
          [
            {
              teacherId,
              lessonDate: target.lessonDate,
              slotStartAt: target.slotStartAt,
              slotEndAt: target.slotEndAt,
              lessonStartAt: target.lessonStartAt,
              lessonEndAt: target.lessonEndAt,
              occupancyKind: 'LESSON_PRIMARY',
              timeslotId: ts.id,
            },
          ],
          client
        );

        await this.timeslotMapper.rescheduleSameTeacher(
          {
            id: ts.id,
            lessonDate: target.lessonDate,
            slotStartAt: target.slotStartAt,
            slotEndAt: target.slotEndAt,
            lessonStartAt: target.lessonStartAt,
            lessonEndAt: target.lessonEndAt,
          },
          client
        );

        if (studentId && hoursBefore < 3) {
          await this.attendanceAnomalyMapper.create(
            {
              recordDomain: 'STUDENT',
              studentProfileId: studentId,
              timeslotId: ts.id,
              slotKind: 'ONE_ON_ONE',
              anomalyType: 'STUDENT_UNDER_3H_CHANGE',
              timeWindowBucket: 'UNDER_3H',
              hoursBeforeStart: hoursBefore,
              isIrregularCounted: false,
              weekStartDate,
              sourceRole: actor.role,
              operatorId: actor.accountId,
              reason,
              dispositionResult: 'SAME_TEACHER_MOVE',
            },
            client
          );
        }

        await this.entityStateLogMapper.append(
          {
            entityType: 'TIMESLOT',
            entityId: ts.id,
            fromStatus: 'SCHEDULED',
            toStatus: 'SCHEDULED',
            actorAccountId: actor.accountId,
            reason,
            contextJson: mergePostStartContext(
              {
                action: 'SAME_TEACHER_MOVE',
                targetLessonDate: target.lessonDate,
                targetSlotStartAt: target.slotStartAt,
              },
              postStartResult
            ),
          },
          client
        );
      }

      const firstMoveTs = timeslots[0];
      const op = await this.operationRecordMapper.append(
        {
          operatorId: actor.accountId,
          operatorName: actor.accountName ?? actor.accountId,
          operatorRole: actor.role,
          actionType: 'SAME_TEACHER_MOVE',
          targetSummary: `Move x${timeslots.length} -> ${input.targetLessonDate} ${input.targetSlotStartAt}`,
          detailSummary: `Moved ${timeslots.length} slot(s) for teacher ${teacherId}`,
          responsibleTeacherId: teacherId,
          isUnder3h: hasUnder3h,
          isCrossGroupRescue,
          origOwnerName: isCrossGroupRescue ? teacherOwner.monitorDisplayName : null,
          reason,
          contextJson: mergePostStartContext(
            {
              timeslotIds: uniqueIds,
              origLessonDate: firstMoveTs.lessonDate,
              origSlotStartAt: firstMoveTs.slotStartAt,
              targetLessonDate: input.targetLessonDate,
              targetSlotStartAt: input.targetSlotStartAt,
              slotCount: timeslots.length,
              studentProfileId:
                firstMoveTs.actualStudentProfileId ?? firstMoveTs.studentProfileId,
              teacherId,
            },
            postStartResult
          ),
        },
        client
      );

      return {
        movedTimeslotIds: uniqueIds,
        operationRecordId: op.id,
        isCrossGroupRescue,
        ownerMonitorId,
        revokedSubTeacherIds: Array.from(revokedSubTeacherIdSet),
      };
    });

    if (this.notificationPort) {
      await this.notificationPort.dispatchAfterCommit({
        eventType: 'SAME_TEACHER_MOVE',
        actorAccountId: actor.accountId,
        timeslotIds: txResult.movedTimeslotIds,
        isCrossGroupRescue: txResult.isCrossGroupRescue,
        origOwnerMonitorId: txResult.ownerMonitorId,
        payload:
          txResult.revokedSubTeacherIds.length > 0
            ? { revokedSubTeacherIds: txResult.revokedSubTeacherIds }
            : undefined,
      });
    }

    return {
      movedTimeslotIds: txResult.movedTimeslotIds,
      operationRecordId: txResult.operationRecordId,
      isCrossGroupRescue: txResult.isCrossGroupRescue,
    };
  }

  /**
   * Changes the actual attending student on a scheduled 1v1 timeslot without altering order/holder.
   * Cross-monitor action is strictly forbidden at all times.
   */
  async changeStudent(
    rawInput: ChangeStudentInput,
    actor: AttendanceActorContext
  ): Promise<{
    timeslotId: string;
    actualStudentProfileId: string;
    isCrossFamily: boolean;
    operationRecordId: string;
  }> {
    const input = ChangeStudentSchema.parse(rawInput);
    const now = this.now();

    const txResult = await this.runTx(async (client) => {
      const ts = await this.timeslotMapper.findByIdForUpdate(input.timeslotId, client);
      if (!ts) {
        throw new ApiError('Timeslot not found', 404, 'TIMESLOT_NOT_FOUND');
      }
      if (
        ts.slotKind !== 'ONE_ON_ONE' ||
        ts.status !== 'SCHEDULED' ||
        !ts.lessonDate ||
        !ts.slotStartAt
      ) {
        throw new ApiError(
          'Only scheduled 1v1 timeslots support student replacement',
          409,
          'INVALID_TIMESLOT_STATE'
        );
      }

      const ownerMonitorId = await this.resolveTeacherOwnerMonitorId(
        ts.originalTeacherId ?? null,
        client
      );
      CrossMonitorRescueGuard.evaluate({
        actor,
        action: 'CHANGE_STUDENT',
        ownerMonitorProfileId: ownerMonitorId,
        timeslots: [ts],
        now,
      });

      const currentStudentId = ts.actualStudentProfileId ?? ts.studentProfileId;
      let isCrossFamily = false;
      if (this.studentOwnershipPort && currentStudentId) {
        const [currentOwner, targetOwner] = await Promise.all([
          this.studentOwnershipPort.getStudentOwnership(currentStudentId, client),
          this.studentOwnershipPort.getStudentOwnership(input.targetStudentProfileId, client),
        ]);
        isCrossFamily = currentOwner.accountId !== targetOwner.accountId;
      }

      const note = input.crossFamilyNote?.trim() ?? '';
      if (isCrossFamily && (note.length < 1 || note.length > 200)) {
        throw new ApiError(
          'Cross-family student change requires a 1-200 character note',
          400,
          'CROSS_FAMILY_NOTE_REQUIRED'
        );
      }

      const hasConflict = await this.timeslotMapper.hasStudent1v1Conflict(
        input.targetStudentProfileId,
        [{ lessonDate: ts.lessonDate, slotStartAt: ts.slotStartAt }],
        client
      );
      if (hasConflict) {
        throw new ApiError(
          'Target student already has a scheduled 1v1 lesson in this slot',
          409,
          'STUDENT_SLOT_CONFLICT'
        );
      }

      const postStartResult = assertPostStartConfirmed([ts], input.confirmPostStart, now);

      await this.timeslotMapper.changeActualStudent(
        ts.id,
        input.targetStudentProfileId,
        note || null,
        client
      );

      await this.entityStateLogMapper.append(
        {
          entityType: 'TIMESLOT',
          entityId: ts.id,
          fromStatus: 'SCHEDULED',
          toStatus: 'SCHEDULED',
          actorAccountId: actor.accountId,
          reason: note || 'Change actual student',
          contextJson: mergePostStartContext(
            {
              fromStudentProfileId: currentStudentId,
              toStudentProfileId: input.targetStudentProfileId,
              isCrossFamily,
            },
            postStartResult
          ),
        },
        client
      );

      const op = await this.operationRecordMapper.append(
        {
          operatorId: actor.accountId,
          operatorName: actor.accountName ?? actor.accountId,
          operatorRole: actor.role,
          actionType: 'CHANGE_STUDENT',
          targetSummary: `Timeslot ${ts.id}`,
          detailSummary: `Changed student to ${input.targetStudentProfileId}`,
          responsibleTeacherId: ts.originalTeacherId,
          reason: note || null,
          contextJson: mergePostStartContext(
            {
              timeslotId: ts.id,
              fromStudentProfileId: currentStudentId,
              toStudentProfileId: input.targetStudentProfileId,
              lessonDate: ts.lessonDate,
              slotStartAt: ts.slotStartAt,
              teacherId: ts.originalTeacherId,
              isCrossFamily,
            },
            postStartResult
          ),
        },
        client
      );

      return {
        timeslotId: ts.id,
        previousStudentProfileId: currentStudentId ?? null,
        actualStudentProfileId: input.targetStudentProfileId,
        isCrossFamily,
        operationRecordId: op.id,
        ownerMonitorId,
      };
    });

    if (this.notificationPort) {
      await this.notificationPort.dispatchAfterCommit({
        eventType: 'CHANGE_STUDENT',
        actorAccountId: actor.accountId,
        timeslotIds: [txResult.timeslotId],
        origOwnerMonitorId: txResult.ownerMonitorId,
        payload: {
          previousStudentProfileId: txResult.previousStudentProfileId,
          actualStudentProfileId: txResult.actualStudentProfileId,
          isCrossFamily: txResult.isCrossFamily,
        },
      });
    }

    return {
      timeslotId: txResult.timeslotId,
      actualStudentProfileId: txResult.actualStudentProfileId,
      isCrossFamily: txResult.isCrossFamily,
      operationRecordId: txResult.operationRecordId,
    };
  }

  /**
   * Teacher 1-12 slot batch leave (idle slots -> SlotOverridePort; scheduled slots -> Ticket + Anomaly).
   */
  async submitTeacherLeave(
    rawInput: TeacherLeaveInput,
    actor: AttendanceActorContext
  ): Promise<{
    leaveRequestId: string | null;
    affectedTimeslotIds: string[];
    idleSlotStarts: string[];
    ticketIds: string[];
  }> {
    const input = TeacherLeaveSchema.parse(rawInput);
    const uniqueSlotStarts = Array.from(new Set(input.slotStartAts)).sort();
    const now = this.now();

    if (actor.role === 'TEACHER') {
      if (actor.teacherProfileId !== input.teacherId) {
        throw new ApiError('Teachers can only submit leave for themselves', 403, 'FORBIDDEN');
      }
    } else if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError('Parents cannot submit teacher leave', 403, 'FORBIDDEN');
    }

    const txResult = await this.runTx(async (client) => {
      const scheduledOnDate = await this.timeslotMapper.findTeacherScheduledOnDateForUpdate(
        input.teacherId,
        input.lessonDate,
        client
      );
      const slotSet = new Set(uniqueSlotStarts);
      const matchedTimeslots = scheduledOnDate.filter(
        (ts) => ts.slotStartAt && slotSet.has(ts.slotStartAt)
      );
      const matchedStartSet = new Set(
        matchedTimeslots.map((ts) => ts.slotStartAt).filter((s): s is string => Boolean(s))
      );
      const idleSlotStarts = uniqueSlotStarts.filter((s) => !matchedStartSet.has(s));

      const studentIds = new Set<string>();
      const classIds = new Set<string>();
      for (const ts of matchedTimeslots) {
        if (ts.slotKind === 'GROUP') {
          if (ts.classId) classIds.add(ts.classId);
        } else {
          const studentId = ts.actualStudentProfileId ?? ts.studentProfileId;
          if (studentId) studentIds.add(studentId);
        }
      }

      const handoffItems = input.handoffNotes ?? [];
      for (const item of handoffItems) {
        const isAffected =
          item.targetType === 'CLASS' ? classIds.has(item.targetKey) : studentIds.has(item.targetKey);
        if (!isAffected) {
          throw new ApiError(
            'Handoff note target is not affected by this leave',
            400,
            'INVALID_HANDOFF_TARGET'
          );
        }
      }

      const teacherOwner = await this.resolveTeacherOwner(input.teacherId, client);
      const ownerMonitorId = teacherOwner.monitorProfileId;
      let isCrossGroupRescue = false;

      if (actor.role === 'MONITOR') {
        const guard = CrossMonitorRescueGuard.evaluate({
          actor,
          action: 'TEACHER_LEAVE_PROXY',
          ownerMonitorProfileId: ownerMonitorId,
          timeslots: matchedTimeslots,
          now,
        });
        isCrossGroupRescue = guard.isCrossGroupRescue;
      }

      const postStartResult =
        actor.role === 'MONITOR' || actor.role === 'ADMIN'
          ? assertPostStartConfirmed(matchedTimeslots, input.confirmPostStart, now)
          : null;

      if (idleSlotStarts.length > 0 && this.slotOverridePort) {
        await this.slotOverridePort.applyTeacherLeaveOverrides(client, {
          teacherId: input.teacherId,
          slots: idleSlotStarts.map((slotStartAt) => ({
            lessonDate: input.lessonDate,
            slotStartAt,
          })),
          reason: input.reason,
          actorAccountId: actor.accountId,
        });
      }

      let leaveRequestId: string | null = null;
      const ticketIds: string[] = [];
      const affectedTimeslotIds = matchedTimeslots.map((ts) => ts.id);

      if (matchedTimeslots.length > 0) {
        for (const ts of matchedTimeslots) {
          const existingLeaveSlot =
            await this.teacherLeaveSlotMapper.findActiveByTimeslotIdForUpdate(ts.id, client);
          if (existingLeaveSlot) {
            throw new ApiError(
              'Teacher leave is already active for one or more selected timeslots',
              409,
              'TEACHER_LEAVE_CONFLICT'
            );
          }
        }

        const leaveRequest = await this.teacherLeaveRequestMapper.create(
          {
            teacherId: input.teacherId,
            lessonDate: input.lessonDate,
            sourceType: actor.role === 'TEACHER' ? 'TEACHER_SELF' : 'MONITOR_PROXY',
            status: 'ACTIVE',
            reason: input.reason,
            slotStarts: uniqueSlotStarts,
            affectedTimeslotIds,
            handoffSnapshot: input.handoffNotes ? { items: input.handoffNotes } : null,
            createdBy: actor.accountId,
            createdRole: actor.role,
          },
          client
        );
        leaveRequestId = leaveRequest.id;

        await this.teacherLeaveSlotMapper.bulkInsertActive(
          leaveRequest.id,
          affectedTimeslotIds,
          client
        );

        if (handoffItems.length > 0 && this.teacherNotesPort) {
          await this.teacherNotesPort.applyHandoffNotes({ items: handoffItems, actor }, client);
        }

        const weekStartDate = getNaturalMondayUtc8(now);
        for (const ts of matchedTimeslots) {
          const hoursBefore = ts.lessonStartAt ? computeHoursBeforeStart(ts.lessonStartAt, now) : 0;
          const bucket = deriveTimeWindowBucket(hoursBefore);

          await this.timeslotMapper.updateLeaveState(ts.id, 'PENDING_REASSIGN', client);

          const ticket = await this.substitutionTicketMapper.create(
            {
              timeslotId: ts.id,
              leaveRequestId: leaveRequest.id,
              slotKind: ts.slotKind,
              originalTeacherId: ts.originalTeacherId ?? input.teacherId,
              status: 'PENDING_ASSIGN',
              attribution: null,
              isUnder3h: hoursBefore < 3,
              isCrossGroupRescue,
              handledBy: actor.accountId,
              handledByName: actor.accountName ?? actor.accountId,
            },
            client
          );
          ticketIds.push(ticket.id);

          await this.attendanceAnomalyMapper.create(
            {
              recordDomain: 'TEACHER',
              teacherId: input.teacherId,
              timeslotId: ts.id,
              slotKind: ts.slotKind,
              anomalyType: 'TEACHER_LEAVE',
              timeWindowBucket: bucket,
              hoursBeforeStart: hoursBefore,
              isIrregularCounted: hoursBefore < 24,
              weekStartDate,
              sourceRole: actor.role,
              operatorId: actor.accountId,
              reason: input.reason,
            },
            client
          );

          await this.entityStateLogMapper.append(
            {
              entityType: 'SUBSTITUTION_TICKET',
              entityId: ticket.id,
              fromStatus: null,
              toStatus: 'PENDING_ASSIGN',
              actorAccountId: actor.accountId,
              reason: input.reason,
              contextJson: mergePostStartContext(
                { timeslotId: ts.id, leaveRequestId: leaveRequest.id },
                postStartResult
              ),
            },
            client
          );
        }
      }

      await this.operationRecordMapper.append(
        {
          operatorId: actor.accountId,
          operatorName: actor.accountName ?? actor.accountId,
          operatorRole: actor.role,
          actionType: 'TEACHER_LEAVE',
          targetSummary: `Teacher ${input.teacherId} (${input.lessonDate})`,
          detailSummary: `Leave for ${uniqueSlotStarts.length} slot(s), ${affectedTimeslotIds.length} scheduled`,
          responsibleTeacherId: input.teacherId,
          isUnder3h: matchedTimeslots.some(
            (ts) => ts.lessonStartAt && computeHoursBeforeStart(ts.lessonStartAt, now) < 3
          ),
          isCrossGroupRescue,
          origOwnerName: isCrossGroupRescue ? teacherOwner.monitorDisplayName : null,
          reason: input.reason,
          contextJson: mergePostStartContext(
            {
              teacherId: input.teacherId,
              lessonDate: input.lessonDate,
              slotCount: uniqueSlotStarts.length,
              leaveRequestId,
              affectedTimeslotIds,
              idleSlotStarts,
            },
            postStartResult
          ),
        },
        client
      );

      const oneOnOneExpireTargets: Array<{ timeslotId: string; lessonEndAt: Date }> = [];
      for (const ts of matchedTimeslots) {
        if (ts.slotKind === 'ONE_ON_ONE') {
          const lessonEndAt =
            ts.lessonEndAt ??
            (ts.lessonDate && ts.slotStartAt
              ? TimeSlotClock.computeSlot30m(ts.lessonDate, ts.slotStartAt).lessonEndAt
              : null);
          if (lessonEndAt) {
            oneOnOneExpireTargets.push({ timeslotId: ts.id, lessonEndAt });
          }
        }
      }

      return {
        leaveRequestId,
        affectedTimeslotIds,
        idleSlotStarts,
        ticketIds,
        isCrossGroupRescue,
        ownerMonitorId,
        oneOnOneExpireTargets,
      };
    });

    if (this.notificationPort && txResult.affectedTimeslotIds.length > 0) {
      await this.notificationPort.dispatchAfterCommit({
        eventType: 'TEACHER_LEAVE',
        actorAccountId: actor.accountId,
        timeslotIds: txResult.affectedTimeslotIds,
        isCrossGroupRescue: txResult.isCrossGroupRescue,
        origOwnerMonitorId: txResult.ownerMonitorId,
      });
    }

    const nowMs = now.getTime();
    for (const target of txResult.oneOnOneExpireTargets) {
      const endMs = target.lessonEndAt.getTime();
      if (endMs > nowMs && endMs - nowMs <= MAX_TASK_RELAY_DELAY_MS) {
        await bestEffortScheduleDelayedTask(this.taskDelaySchedulerPort, {
          taskKey: ASYNC_TASK_KEYS.LEAVE_EXPIRE_RELEASE,
          idempotencyKey: buildLeaveExpireIdempotencyKey(target.timeslotId),
          scheduleAt: target.lessonEndAt,
          payload: { timeslotId: target.timeslotId },
        });
      }
    }

    return {
      leaveRequestId: txResult.leaveRequestId,
      affectedTimeslotIds: txResult.affectedTimeslotIds,
      idleSlotStarts: txResult.idleSlotStarts,
      ticketIds: txResult.ticketIds,
    };
  }

  /**
   * Returns the deduplicated affected students/classes for a teacher's scheduled lessons on a date,
   * grouped by target with ascending slot starts, along with the full teaching day slot grid.
   */
  async getTeacherLeaveHandoffContext(
    params: { teacherId: string; lessonDate: string },
    actor: AttendanceActorContext
  ): Promise<{
    targets: Array<{
      targetType: 'STUDENT' | 'CLASS';
      targetId: string;
      displayName: string;
      slotStarts: string[];
    }>;
    daySlots: TeacherLeaveDaySlotItem[];
  }> {
    if (actor.role === 'TEACHER') {
      if (actor.teacherProfileId !== params.teacherId) {
        throw new ApiError(
          'Teachers can only view their own handoff context',
          403,
          'FORBIDDEN'
        );
      }
    } else if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError(
        'Only teachers, monitors, and admins can view handoff context',
        403,
        'FORBIDDEN'
      );
    }

    const [lessons, weeklyTemplate, overrides] = await Promise.all([
      this.timeslotMapper.findTeacherLessonsInRange(
        params.teacherId,
        params.lessonDate,
        params.lessonDate
      ),
      this.teacherWeeklyTemplateMapper.findByTeacherId(params.teacherId),
      this.slotOverrideMapper.findByTeacherInRange(
        params.teacherId,
        params.lessonDate,
        params.lessonDate
      ),
    ]);
    const matched = lessons.filter(
      (ts) => ts.status === 'SCHEDULED' && ts.currentTeacherId === params.teacherId
    );

    const grouped = new Map<
      string,
      { targetType: 'STUDENT' | 'CLASS'; targetId: string; slotStarts: Set<string> }
    >();

    for (const ts of matched) {
      if (ts.slotKind === 'GROUP') {
        if (!ts.classId) {
          continue;
        }
        const key = `CLASS:${ts.classId}`;
        let entry = grouped.get(key);
        if (!entry) {
          entry = { targetType: 'CLASS', targetId: ts.classId, slotStarts: new Set() };
          grouped.set(key, entry);
        }
        if (ts.slotStartAt) {
          entry.slotStarts.add(ts.slotStartAt);
        }
      } else {
        const studentId = ts.actualStudentProfileId ?? ts.studentProfileId;
        if (!studentId) {
          continue;
        }
        const key = `STUDENT:${studentId}`;
        let entry = grouped.get(key);
        if (!entry) {
          entry = { targetType: 'STUDENT', targetId: studentId, slotStarts: new Set() };
          grouped.set(key, entry);
        }
        if (ts.slotStartAt) {
          entry.slotStarts.add(ts.slotStartAt);
        }
      }
    }

    const targets: Array<{
      targetType: 'STUDENT' | 'CLASS';
      targetId: string;
      displayName: string;
      slotStarts: string[];
    }> = [];
    const targetNameByKey = new Map<string, string>();

    for (const [key, entry] of grouped.entries()) {
      let displayName: string;
      if (entry.targetType === 'STUDENT') {
        const student = await this.studentProfileMapper.findById(entry.targetId);
        if (!student) {
          continue;
        }
        displayName = student.englishName;
      } else {
        const cls = await this.classMapper.findById(entry.targetId);
        if (!cls) {
          continue;
        }
        displayName = cls.shortName;
      }

      targetNameByKey.set(key, displayName);
      targets.push({
        targetType: entry.targetType,
        targetId: entry.targetId,
        displayName,
        slotStarts: Array.from(entry.slotStarts).sort(),
      });
    }

    const bookedBySlot = new Map<string, TimeslotRecord>();
    for (const ts of matched) {
      if (ts.slotStartAt) {
        bookedBySlot.set(ts.slotStartAt, ts);
        if (ts.slotKind === 'GROUP') {
          const secondSlotIndex = TimeSlotClock.hmToSlotIndex(ts.slotStartAt) + 1;
          if (secondSlotIndex < 48) {
            bookedBySlot.set(TimeSlotClock.slotIndexToHm(secondSlotIndex), ts);
          }
        }
      }
    }

    const overrideBySlot = new Map(overrides.map((ov) => [ov.slotStartAt, ov]));
    const weekdayKey = String(TimeSlotClock.getWeekdayIso(params.lessonDate)) as WeeklyDayKey;
    const templateSlots = new Set<string>(weeklyTemplate?.slotsByDay[weekdayKey] ?? []);

    const daySlots: TeacherLeaveDaySlotItem[] = [];
    // Standard teaching day grid: 06:00 (slot 12) .. 23:30 (slot 47)
    for (let idx = 12; idx <= 47; idx += 1) {
      const slotStartAt = TimeSlotClock.slotIndexToHm(idx);
      const slotEndAt = TimeSlotClock.slotIndexToHm(idx + 1);
      const override = overrideBySlot.get(slotStartAt);
      const bookedTs = bookedBySlot.get(slotStartAt);

      let targetSummary: string | undefined;
      if (bookedTs) {
        if (bookedTs.slotKind === 'GROUP' && bookedTs.classId) {
          targetSummary = targetNameByKey.get(`CLASS:${bookedTs.classId}`);
        } else {
          const sid = bookedTs.actualStudentProfileId ?? bookedTs.studentProfileId;
          if (sid) {
            targetSummary = targetNameByKey.get(`STUDENT:${sid}`);
          }
        }
      }

      let status: TeacherLeaveDaySlotStatus;
      if (override?.overrideType === 'LEAVE_UNAVAILABLE') {
        status = 'LEAVE';
      } else if (override?.overrideType === 'LOCKED_UNAVAILABLE') {
        status = 'LOCKED';
      } else if (bookedTs) {
        status =
          bookedTs.leaveState && bookedTs.leaveState !== 'NONE' ? 'LEAVE' : 'BOOKED';
      } else if (override?.overrideType === 'TEMP_OPEN' || templateSlots.has(slotStartAt)) {
        status = 'AVAILABLE';
      } else {
        status = 'REST';
      }

      daySlots.push(
        targetSummary !== undefined
          ? { slotStartAt, slotEndAt, status, targetSummary }
          : { slotStartAt, slotEndAt, status }
      );
    }

    return { targets, daySlots };
  }

  /**
   * Returns 30-day student-side leave and <3h reschedule/change counts for monitor/admin decision support.
   */
  async getStudentRecentChangeStats(
    studentProfileId: string,
    actor: AttendanceActorContext
  ): Promise<StudentRecentChangeStats> {
    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError(
        'Only monitors and admins can view student recent change stats',
        403,
        'FORBIDDEN'
      );
    }

    if (actor.role === 'MONITOR') {
      if (!actor.monitorProfileId) {
        throw new ApiError('Monitor profile is required', 403, 'FORBIDDEN');
      }
      if (this.studentOwnershipPort) {
        const ownership = await this.studentOwnershipPort.getStudentOwnership(studentProfileId);
        if (ownership.monitorProfileId !== actor.monitorProfileId) {
          throw new ApiError(
            'Monitors can only view stats for their own students',
            403,
            'FORBIDDEN'
          );
        }
      }
    }

    const sinceDate = new Date(this.now().getTime() - 30 * 86_400_000);
    return this.operationRecordMapper.countStudentRecentLeaveAndUnder3hChanges(
      studentProfileId,
      sinceDate
    );
  }

  /**
   * Resumes teacher leave on idle or unassigned scheduled slots.
   * NEVER auto-cancels already assigned substitution tickets.
   */
  async resumeTeacherLeave(
    rawInput: TeacherResumeInput,
    actor: AttendanceActorContext
  ): Promise<{
    resumedTimeslotIds: string[];
    skippedAssignedTimeslotIds: string[];
    restoredIdleSlots: string[];
  }> {
    const input = TeacherResumeSchema.parse(rawInput);
    const uniqueSlotStarts = Array.from(new Set(input.slotStartAts)).sort();

    if (actor.role === 'TEACHER') {
      if (actor.teacherProfileId !== input.teacherId) {
        throw new ApiError('Teachers can only resume their own leave', 403, 'FORBIDDEN');
      }
    } else if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError('Parents cannot resume teacher leave', 403, 'FORBIDDEN');
    }

    const txResult = await this.runTx(async (client) => {
      if (actor.role === 'MONITOR') {
        const ownerMonitorId = await this.resolveTeacherOwnerMonitorId(input.teacherId, client);
        if (actor.monitorProfileId !== ownerMonitorId) {
          throw new ApiError(
            'Only owning monitor or admin can resume teacher leave',
            403,
            'FORBIDDEN_CROSS_MONITOR_ACTION'
          );
        }
      }

      const lessonsOnDate = await this.timeslotMapper.findTeacherLessonsInRange(
        input.teacherId,
        input.lessonDate,
        input.lessonDate,
        client
      );
      const slotSet = new Set(uniqueSlotStarts);
      const candidateIds = lessonsOnDate
        .filter(
          (ts) =>
            ts.status === 'SCHEDULED' &&
            ts.originalTeacherId === input.teacherId &&
            ts.slotStartAt &&
            slotSet.has(ts.slotStartAt)
        )
        .map((ts) => ts.id)
        .sort();

      const lockedTimeslots =
        candidateIds.length > 0
          ? await this.timeslotMapper.findByIdsForUpdate(candidateIds, client)
          : [];

      const matchedStartSet = new Set(
        lockedTimeslots.map((ts) => ts.slotStartAt).filter((s): s is string => Boolean(s))
      );
      const restoredIdleSlots = uniqueSlotStarts.filter((s) => !matchedStartSet.has(s));

      if (restoredIdleSlots.length > 0 && this.slotOverridePort) {
        await this.slotOverridePort.restoreTeacherLeaveOverrides(client, {
          teacherId: input.teacherId,
          slots: restoredIdleSlots.map((slotStartAt) => ({
            lessonDate: input.lessonDate,
            slotStartAt,
          })),
        });
      }

      const resumedTimeslotIds: string[] = [];
      const skippedAssignedTimeslotIds: string[] = [];

      for (const ts of lockedTimeslots) {
        const ticket = await this.substitutionTicketMapper.findActiveByTimeslotIdForUpdate(
          ts.id,
          client
        );
        if (ticket?.status === 'ASSIGNED') {
          skippedAssignedTimeslotIds.push(ts.id);
          continue;
        }

        if (ticket && ticket.status === 'PENDING_ASSIGN') {
          await this.substitutionTicketMapper.markCancelled(
            {
              id: ticket.id,
              cancelCode: 'TEACHER_RESUMED',
              cancelReason: 'Teacher resumed availability',
              handledBy: actor.accountId,
              handledByName: actor.accountName ?? actor.accountId,
            },
            client
          );
          await this.entityStateLogMapper.append(
            {
              entityType: 'SUBSTITUTION_TICKET',
              entityId: ticket.id,
              fromStatus: 'PENDING_ASSIGN',
              toStatus: 'CANCELLED',
              actorAccountId: actor.accountId,
              reason: 'Teacher resumed availability',
            },
            client
          );
        }

        if (ts.leaveState === 'PENDING_REASSIGN') {
          await this.timeslotMapper.updateLeaveState(ts.id, 'NONE', client);
        }

        await this.teacherLeaveSlotMapper.deactivateByTimeslotIds([ts.id], client);
        await this.attendanceAnomalyMapper.revokeActiveByTimeslot(ts.id, client, ['TEACHER_LEAVE']);
        resumedTimeslotIds.push(ts.id);
      }

      const activeRequests =
        await this.teacherLeaveRequestMapper.findActiveByTeacherAndDateForUpdate(
          input.teacherId,
          input.lessonDate,
          client
        );
      for (const req of activeRequests) {
        const remaining = await this.teacherLeaveSlotMapper.countActiveByLeaveRequestId(
          req.id,
          client
        );
        if (remaining === 0) {
          const nextStatus =
            skippedAssignedTimeslotIds.length > 0 ? 'CLOSED' : 'REVOKED_BY_RESUME';
          await this.teacherLeaveRequestMapper.updateStatus(req.id, nextStatus, client);
        }
      }

      await this.operationRecordMapper.append(
        {
          operatorId: actor.accountId,
          operatorName: actor.accountName ?? actor.accountId,
          operatorRole: actor.role,
          actionType: 'TEACHER_LEAVE_RESUME',
          targetSummary: `Teacher ${input.teacherId} (${input.lessonDate})`,
          detailSummary: `Resumed ${resumedTimeslotIds.length} scheduled, ${restoredIdleSlots.length} idle; kept ${skippedAssignedTimeslotIds.length} assigned`,
          responsibleTeacherId: input.teacherId,
          contextJson: {
            teacherId: input.teacherId,
            lessonDate: input.lessonDate,
            resumedTimeslotIds,
            skippedAssignedTimeslotIds,
            restoredIdleSlots,
          },
        },
        client
      );

      return {
        resumedTimeslotIds,
        skippedAssignedTimeslotIds,
        restoredIdleSlots,
      };
    });

    if (this.notificationPort && txResult.resumedTimeslotIds.length > 0) {
      await this.notificationPort.dispatchAfterCommit({
        eventType: 'TEACHER_LEAVE_RESUME',
        actorAccountId: actor.accountId,
        timeslotIds: txResult.resumedTimeslotIds,
      });
    }

    return txResult;
  }
}
