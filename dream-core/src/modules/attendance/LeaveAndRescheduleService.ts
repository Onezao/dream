/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AttendanceAnomalyMapper } from '../../db/AttendanceAnomalyMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import { OperationRecordMapper } from '../../db/OperationRecordMapper.js';
import { SubstitutionTicketMapper } from '../../db/SubstitutionTicketMapper.js';
import { TeacherLeaveRequestMapper } from '../../db/TeacherLeaveRequestMapper.js';
import { TeacherLeaveSlotMapper } from '../../db/TeacherLeaveSlotMapper.js';
import { TeacherSlotOccupancyMapper } from '../../db/TeacherSlotOccupancyMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type { TimeslotRecord } from '../orders/orders.types.js';
import type { SlotOverridePort } from '../scheduling/scheduling.types.js';
import {
  type AttendanceActorContext,
  type ChangeStudentInput,
  ChangeStudentSchema,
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
  type TeacherLeaveInput,
  TeacherLeaveSchema,
  type TeacherOwnershipQueryPort,
  type TeacherResumeInput,
  TeacherResumeSchema,
} from './attendance.types.js';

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
  slotOverridePort?: SlotOverridePort;
  teacherOwnershipPort?: TeacherOwnershipQueryPort;
  studentOwnershipPort?: StudentOwnershipQueryPort;
  notificationPort?: M4AttendanceNotificationPort;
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
  private readonly slotOverridePort?: SlotOverridePort;
  private readonly teacherOwnershipPort?: TeacherOwnershipQueryPort;
  private readonly studentOwnershipPort?: StudentOwnershipQueryPort;
  private readonly notificationPort?: M4AttendanceNotificationPort;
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
    this.slotOverridePort = deps.slotOverridePort;
    this.teacherOwnershipPort = deps.teacherOwnershipPort;
    this.studentOwnershipPort = deps.studentOwnershipPort;
    this.notificationPort = deps.notificationPort;
    this.now = deps.now ?? (() => new Date());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  private async resolveTeacherOwnerMonitorId(
    teacherId: string | null,
    client: PoolClient
  ): Promise<string | null> {
    if (!teacherId || !this.teacherOwnershipPort) {
      return null;
    }
    const info = await this.teacherOwnershipPort.getTeacherOwnership(teacherId, client);
    return info.monitorProfileId;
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
      const ownerMonitorId = await this.resolveTeacherOwnerMonitorId(
        timeslots[0].originalTeacherId ?? null,
        client
      );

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
              contextJson: { disposition: 'STUDENT_ABSENT_DEDUCT' },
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
              contextJson: { disposition: 'LENIENT_RETURN' },
            },
            client
          );
        }
      }

      const op = await this.operationRecordMapper.append(
        {
          operatorId: actor.accountId,
          operatorName: actor.accountName ?? actor.accountId,
          operatorRole: actor.role,
          actionType: isStudentAbsentDeduct ? 'STUDENT_ABSENT_DEDUCT' : 'ONE_ON_ONE_LEAVE',
          targetSummary: `1v1 x${timeslots.length}`,
          detailSummary: `${isStudentAbsentDeduct ? 'Deducted' : 'Returned'} ${timeslots.length} slot(s)`,
          responsibleTeacherId: timeslots[0].originalTeacherId,
          isUnder3h: hasUnder3h,
          isCrossGroupRescue,
          reason,
          contextJson: { timeslotIds: uniqueIds },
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

  /**
   * Same-teacher reschedule for 1-4 consecutive 1v1 timeslots.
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

      for (const ts of timeslots) {
        if (
          ts.slotKind !== 'ONE_ON_ONE' ||
          ts.status !== 'SCHEDULED' ||
          !ts.lessonStartAt ||
          !ts.originalTeacherId
        ) {
          throw new ApiError(
            'Only scheduled 1v1 timeslots can be moved',
            409,
            'INVALID_TIMESLOT_STATE'
          );
        }
      }

      let isCrossGroupRescue = false;
      const ownerMonitorId = await this.resolveTeacherOwnerMonitorId(
        timeslots[0].originalTeacherId ?? null,
        client
      );

      if (actor.role === 'PARENT') {
        await this.assertParentOwnsTimeslots(timeslots, actor, client);
        for (const ts of timeslots) {
          const hoursBefore = computeHoursBeforeStart(ts.lessonStartAt!, now);
          if (hoursBefore < 3) {
            throw new ApiError(
              'Parents cannot move lessons less than 3 hours before start',
              403,
              'PARENT_MOVE_UNDER_3H'
            );
          }
        }
      } else if (actor.role === 'MONITOR') {
        const guard = CrossMonitorRescueGuard.evaluate({
          actor,
          action: 'SAME_TEACHER_MOVE',
          ownerMonitorProfileId: ownerMonitorId,
          timeslots,
          now,
        });
        isCrossGroupRescue = guard.isCrossGroupRescue;
      } else if (actor.role !== 'ADMIN') {
        throw new ApiError('Teachers cannot move student lessons', 403, 'FORBIDDEN');
      }

      const targetSlots: Array<ReturnType<typeof computeSlot30mRange>> = [];
      let currentStartHm = input.targetSlotStartAt;
      for (let i = 0; i < timeslots.length; i += 1) {
        const range = computeSlot30mRange(input.targetLessonDate, currentStartHm);
        targetSlots.push(range);
        currentStartHm = range.slotEndAt;
      }

      const studentId = timeslots[0].actualStudentProfileId ?? timeslots[0].studentProfileId;
      if (studentId) {
        const hasConflict = await this.timeslotMapper.hasStudent1v1Conflict(
          studentId,
          targetSlots.map((s) => ({ lessonDate: s.lessonDate, slotStartAt: s.slotStartAt })),
          client
        );
        if (hasConflict) {
          throw new ApiError(
            'Student already has a scheduled 1v1 lesson in target slot',
            409,
            'STUDENT_SLOT_CONFLICT'
          );
        }
      }

      const teacherId = timeslots[0].originalTeacherId!;
      const reason = input.reason?.trim() || 'Same-teacher reschedule';
      const weekStartDate = getNaturalMondayUtc8(now);
      let hasUnder3h = false;

      for (let i = 0; i < timeslots.length; i += 1) {
        const ts = timeslots[i];
        const target = targetSlots[i];
        const hoursBefore = computeHoursBeforeStart(ts.lessonStartAt!, now);
        if (hoursBefore < 3) {
          hasUnder3h = true;
        }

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

        await this.occupancyMapper.insertOccupanciesStrict(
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
            contextJson: {
              action: 'SAME_TEACHER_MOVE',
              targetLessonDate: target.lessonDate,
              targetSlotStartAt: target.slotStartAt,
            },
          },
          client
        );
      }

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
          reason,
          contextJson: { timeslotIds: uniqueIds },
        },
        client
      );

      return {
        movedTimeslotIds: uniqueIds,
        operationRecordId: op.id,
        isCrossGroupRescue,
        ownerMonitorId,
      };
    });

    if (this.notificationPort) {
      await this.notificationPort.dispatchAfterCommit({
        eventType: 'SAME_TEACHER_MOVE',
        actorAccountId: actor.accountId,
        timeslotIds: txResult.movedTimeslotIds,
        isCrossGroupRescue: txResult.isCrossGroupRescue,
        origOwnerMonitorId: txResult.ownerMonitorId,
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
          contextJson: {
            fromStudentProfileId: currentStudentId,
            toStudentProfileId: input.targetStudentProfileId,
            isCrossFamily,
          },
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
          contextJson: {
            timeslotId: ts.id,
            toStudentProfileId: input.targetStudentProfileId,
            isCrossFamily,
          },
        },
        client
      );

      return {
        timeslotId: ts.id,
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

      const ownerMonitorId = await this.resolveTeacherOwnerMonitorId(input.teacherId, client);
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
              contextJson: { timeslotId: ts.id, leaveRequestId: leaveRequest.id },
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
          reason: input.reason,
          contextJson: {
            leaveRequestId,
            affectedTimeslotIds,
            idleSlotStarts,
          },
        },
        client
      );

      return {
        leaveRequestId,
        affectedTimeslotIds,
        idleSlotStarts,
        ticketIds,
        isCrossGroupRescue,
        ownerMonitorId,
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

    return {
      leaveRequestId: txResult.leaveRequestId,
      affectedTimeslotIds: txResult.affectedTimeslotIds,
      idleSlotStarts: txResult.idleSlotStarts,
      ticketIds: txResult.ticketIds,
    };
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
