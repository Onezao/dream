/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import {
  type AnomalyType,
  AttendanceAnomalyMapper,
} from '../../db/AttendanceAnomalyMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import { OperationRecordMapper } from '../../db/OperationRecordMapper.js';
import { SubstitutionTicketMapper } from '../../db/SubstitutionTicketMapper.js';
import { TeacherSlotOccupancyMapper } from '../../db/TeacherSlotOccupancyMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type { TimeslotRecord } from '../orders/orders.types.js';
import {
  FailClosedSettlementFreezeStub,
  type SettlementFreezeCheckPort,
} from './SettlementFreezeCheckPort.js';
import {
  type AttendanceActorContext,
  type ClassOwnershipQueryPort,
  computeHoursBeforeStart,
  CrossMonitorRescueGuard,
  deriveTimeWindowBucket,
  getNaturalMondayUtc8,
  type M4AttendanceNotificationPort,
  type MarkAttendanceExceptionInput,
  MarkAttendanceExceptionSchema,
  type RefundAnomalyUnattendedInput,
  RefundAnomalyUnattendedSchema,
  type TeacherOwnershipQueryPort,
} from './attendance.types.js';

export interface AttendanceServiceDeps {
  db?: DatabaseService;
  timeslotMapper?: TimeslotMapper;
  substitutionTicketMapper?: SubstitutionTicketMapper;
  attendanceAnomalyMapper?: AttendanceAnomalyMapper;
  operationRecordMapper?: OperationRecordMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  settlementFreezePort?: SettlementFreezeCheckPort;
  teacherOwnershipPort?: TeacherOwnershipQueryPort;
  classOwnershipPort?: ClassOwnershipQueryPort;
  notificationPort?: M4AttendanceNotificationPort;
  now?: () => Date;
}

/**
 * M3B service for attendance exception marking, substitute-state attribution,
 * and settlement-guarded restoration/anomaly refund.
 */
export class AttendanceService {
  private readonly db?: DatabaseService;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly substitutionTicketMapper: SubstitutionTicketMapper;
  private readonly attendanceAnomalyMapper: AttendanceAnomalyMapper;
  private readonly operationRecordMapper: OperationRecordMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly occupancyMapper: TeacherSlotOccupancyMapper;
  private readonly settlementFreezePort: SettlementFreezeCheckPort;
  private readonly teacherOwnershipPort?: TeacherOwnershipQueryPort;
  private readonly classOwnershipPort?: ClassOwnershipQueryPort;
  private readonly notificationPort?: M4AttendanceNotificationPort;
  private readonly now: () => Date;

  constructor(deps: AttendanceServiceDeps = {}) {
    this.db = deps.db;
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(this.db);
    this.substitutionTicketMapper =
      deps.substitutionTicketMapper ?? new SubstitutionTicketMapper(this.db);
    this.attendanceAnomalyMapper =
      deps.attendanceAnomalyMapper ?? new AttendanceAnomalyMapper(this.db);
    this.operationRecordMapper = deps.operationRecordMapper ?? new OperationRecordMapper(this.db);
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper(this.db);
    this.occupancyMapper = deps.occupancyMapper ?? new TeacherSlotOccupancyMapper(this.db);
    this.settlementFreezePort = deps.settlementFreezePort ?? new FailClosedSettlementFreezeStub();
    this.teacherOwnershipPort = deps.teacherOwnershipPort;
    this.classOwnershipPort = deps.classOwnershipPort;
    this.notificationPort = deps.notificationPort;
    this.now = deps.now ?? (() => new Date());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  private async resolveOwner(
    ts: TimeslotRecord,
    client: PoolClient
  ): Promise<{ monitorProfileId: string | null; monitorDisplayName: string | null }> {
    if (ts.slotKind === 'GROUP' && ts.classId && this.classOwnershipPort) {
      const cls = await this.classOwnershipPort.getClassOwnership(ts.classId, client);
      return {
        monitorProfileId: cls.monitorProfileId,
        monitorDisplayName: cls.monitorDisplayName ?? null,
      };
    }
    if (ts.originalTeacherId && this.teacherOwnershipPort) {
      const info = await this.teacherOwnershipPort.getTeacherOwnership(
        ts.originalTeacherId,
        client
      );
      return {
        monitorProfileId: info.monitorProfileId,
        monitorDisplayName: info.monitorDisplayName ?? null,
      };
    }
    return { monitorProfileId: null, monitorDisplayName: null };
  }

  /**
   * Marks an attendance exception or restores normal attendance after `lesson_start_at`.
   */
  async markException(
    rawInput: MarkAttendanceExceptionInput,
    actor: AttendanceActorContext
  ): Promise<{
    timeslotId: string;
    action: MarkAttendanceExceptionInput['action'];
    attributedTeacherId: string | null;
    anomalyId: string | null;
    operationRecordId: string;
  }> {
    const input = MarkAttendanceExceptionSchema.parse(rawInput);
    const now = this.now();

    if (actor.role === 'PARENT') {
      throw new ApiError('Parents cannot mark attendance exceptions', 403, 'FORBIDDEN');
    }

    if (actor.role === 'TEACHER' && input.action !== 'STUDENT_ABSENT') {
      throw new ApiError(
        'Teachers cannot mark teacher attendance anomalies or restore normal attendance',
        403,
        'TEACHER_SELF_ANOMALY_FORBIDDEN'
      );
    }

    const txResult = await this.runTx(async (client) => {
      const ts = await this.timeslotMapper.findByIdForUpdate(input.timeslotId, client);
      if (!ts) {
        throw new ApiError('Timeslot not found', 404, 'TIMESLOT_NOT_FOUND');
      }
      if (!ts.lessonStartAt || (ts.status !== 'SCHEDULED' && ts.status !== 'COMPLETED')) {
        throw new ApiError(
          'Timeslot must be scheduled or completed for attendance marking',
          409,
          'INVALID_TIMESLOT_STATE'
        );
      }

      if (input.action === 'TEACHER_ABSENT' && ts.status === 'COMPLETED') {
        throw new ApiError(
          'Teacher absence after lesson close must use anomaly refund',
          409,
          'INVALID_TIMESLOT_STATE'
        );
      }

      if (now.getTime() < ts.lessonStartAt.getTime()) {
        throw new ApiError(
          'Cannot mark attendance before lesson start time',
          400,
          'ATTENDANCE_BEFORE_LESSON_START'
        );
      }

      const owner = await this.resolveOwner(ts, client);
      const ownerMonitorId = owner.monitorProfileId;
      let isCrossGroupRescue = false;

      if (actor.role === 'TEACHER') {
        if (ts.currentTeacherId !== actor.teacherProfileId) {
          throw new ApiError(
            'Teachers can only mark attendance for their own current lessons',
            403,
            'FORBIDDEN'
          );
        }
      } else if (actor.role === 'MONITOR') {
        const guardAction =
          input.action === 'TEACHER_ABSENT'
            ? 'MARK_TEACHER_ABSENT'
            : input.action === 'RESTORE_NORMAL'
              ? 'RESTORE_NORMAL_ATTENDANCE'
              : 'MARK_TEACHER_LATE_EARLY';
        const guard = CrossMonitorRescueGuard.evaluate({
          actor,
          action: guardAction,
          ownerMonitorProfileId: ownerMonitorId,
          timeslots: [ts],
          now,
        });
        isCrossGroupRescue = guard.isCrossGroupRescue;
      }

      const reason = input.reason?.trim() || input.action;
      const hoursBefore = computeHoursBeforeStart(ts.lessonStartAt, now);
      const bucket = deriveTimeWindowBucket(hoursBefore);
      const weekStartDate = getNaturalMondayUtc8(ts.lessonStartAt);

      let anomalyId: string | null = null;
      let attributedTeacherId: string | null = null;
      let returnedToPool = false;

      if (input.action === 'RESTORE_NORMAL') {
        if (ts.status === 'COMPLETED') {
          if (!this.settlementFreezePort.isReady()) {
            throw new ApiError(
              'Settlement freeze guard is not ready',
              503,
              'SETTLEMENT_GUARD_NOT_READY'
            );
          }
          const freeze = await this.settlementFreezePort.checkAndLockUnfrozenForAnomalyRefund(
            client,
            ts.id
          );
          if (freeze.isFrozen) {
            throw new ApiError(
              'Timeslot is already frozen by settlement',
              409,
              'SETTLEMENT_ALREADY_FROZEN'
            );
          }
        }

        await this.attendanceAnomalyMapper.revokeActiveByTimeslot(ts.id, client);
        await this.entityStateLogMapper.append(
          {
            entityType: 'TIMESLOT',
            entityId: ts.id,
            fromStatus: ts.status,
            toStatus: ts.status,
            actorAccountId: actor.accountId,
            reason,
            contextJson: { action: 'RESTORE_NORMAL' },
          },
          client
        );
      } else if (input.action === 'STUDENT_ABSENT') {
        const studentId = ts.actualStudentProfileId ?? ts.studentProfileId;
        if (!studentId) {
          throw new ApiError(
            'Student profile is required to mark student absent',
            409,
            'INVALID_TIMESLOT_STATE'
          );
        }
        const anomaly = await this.attendanceAnomalyMapper.create(
          {
            recordDomain: 'STUDENT',
            studentProfileId: studentId,
            timeslotId: ts.id,
            slotKind: ts.slotKind,
            anomalyType: 'STUDENT_ABSENT',
            timeWindowBucket: bucket,
            hoursBeforeStart: hoursBefore,
            isIrregularCounted: false,
            weekStartDate,
            sourceRole: actor.role,
            operatorId: actor.accountId,
            reason,
            dispositionResult: 'STUDENT_ABSENT',
          },
          client
        );
        anomalyId = anomaly.id;
      } else {
        attributedTeacherId = ts.currentTeacherId ?? ts.originalTeacherId ?? null;
        if (!attributedTeacherId) {
          throw new ApiError(
            'Teacher profile is required for teacher attendance anomaly',
            409,
            'INVALID_TIMESLOT_STATE'
          );
        }

        const anomalyTypeMap: Record<
          'TEACHER_ABSENT' | 'TEACHER_LATE' | 'TEACHER_EARLY_LEAVE',
          AnomalyType
        > = {
          TEACHER_ABSENT: 'TEACHER_ABSENT',
          TEACHER_LATE: 'TEACHER_LATE',
          TEACHER_EARLY_LEAVE: 'TEACHER_EARLY_LEAVE',
        };

        const anomaly = await this.attendanceAnomalyMapper.create(
          {
            recordDomain: 'TEACHER',
            teacherId: attributedTeacherId,
            timeslotId: ts.id,
            slotKind: ts.slotKind,
            anomalyType: anomalyTypeMap[input.action],
            timeWindowBucket: bucket,
            hoursBeforeStart: hoursBefore,
            isIrregularCounted: true,
            weekStartDate,
            sourceRole: actor.role,
            operatorId: actor.accountId,
            reason,
          },
          client
        );
        anomalyId = anomaly.id;

        if (
          input.action === 'TEACHER_ABSENT' &&
          ts.currentTeacherId &&
          ts.originalTeacherId &&
          ts.currentTeacherId !== ts.originalTeacherId
        ) {
          const activeTicket = await this.substitutionTicketMapper.findActiveByTimeslotIdForUpdate(
            ts.id,
            client
          );
          if (activeTicket) {
            await this.substitutionTicketMapper.markCancelled(
              {
                id: activeTicket.id,
                cancelCode: 'SUBSTITUTE_ABSENT',
                cancelReason: reason,
                handledBy: actor.accountId,
                handledByName: actor.accountName ?? actor.accountId,
              },
              client
            );
            await this.entityStateLogMapper.append(
              {
                entityType: 'SUBSTITUTION_TICKET',
                entityId: activeTicket.id,
                fromStatus: activeTicket.status,
                toStatus: 'CANCELLED',
                actorAccountId: actor.accountId,
                reason: 'SUBSTITUTE_ABSENT',
              },
              client
            );
          }
        }

        if (input.action === 'TEACHER_ABSENT') {
          const previousCurrentTeacherId = ts.currentTeacherId ?? null;
          await this.occupancyMapper.deleteByTimeslotId(ts.id, client);
          const pooled = await this.timeslotMapper.unscheduleToPool(ts.id, client);
          if (!pooled) {
            throw new ApiError(
              'Timeslot could not be returned to unscheduled pool',
              409,
              'INVALID_TIMESLOT_STATE'
            );
          }
          await this.entityStateLogMapper.append(
            {
              entityType: 'TIMESLOT',
              entityId: ts.id,
              fromStatus: 'SCHEDULED',
              toStatus: 'UNSCHEDULED',
              actorAccountId: actor.accountId,
              reason: 'TEACHER_ABSENT',
              contextJson: {
                attributedTeacherId,
                slotKind: ts.slotKind,
                previousCurrentTeacherId,
              },
            },
            client
          );
          returnedToPool = true;
        }
      }

      const op = await this.operationRecordMapper.append(
        {
          operatorId: actor.accountId,
          operatorName: actor.accountName ?? actor.accountId,
          operatorRole: actor.role,
          actionType: input.action,
          targetSummary: `Timeslot ${ts.id}`,
          detailSummary: returnedToPool
            ? `Attendance action ${input.action}; returned to unscheduled pool`
            : `Attendance action ${input.action}`,
          responsibleTeacherId: attributedTeacherId,
          isUnder3h: hoursBefore < 3,
          isCrossGroupRescue,
          origOwnerName: isCrossGroupRescue ? owner.monitorDisplayName : null,
          reason,
          contextJson: {
            timeslotId: ts.id,
            anomalyId,
            lessonDate: ts.lessonDate,
            slotStartAt: ts.slotStartAt,
            slotEndAt: ts.slotEndAt,
            slotKind: ts.slotKind,
            teacherId: attributedTeacherId,
            studentProfileId: ts.actualStudentProfileId ?? ts.studentProfileId,
            classId: ts.classId,
            ...(returnedToPool ? { returnedToPool: true } : {}),
          },
        },
        client
      );

      return {
        timeslotId: ts.id,
        action: input.action,
        attributedTeacherId,
        anomalyId,
        operationRecordId: op.id,
        isCrossGroupRescue,
        ownerMonitorId,
      };
    });

    if (this.notificationPort) {
      await this.notificationPort.dispatchAfterCommit({
        eventType: 'ATTENDANCE_EXCEPTION',
        actorAccountId: actor.accountId,
        timeslotIds: [txResult.timeslotId],
        isCrossGroupRescue: txResult.isCrossGroupRescue,
        origOwnerMonitorId: txResult.ownerMonitorId,
        payload: { action: txResult.action, attributedTeacherId: txResult.attributedTeacherId },
      });
    }

    return {
      timeslotId: txResult.timeslotId,
      action: txResult.action,
      attributedTeacherId: txResult.attributedTeacherId,
      anomalyId: txResult.anomalyId,
      operationRecordId: txResult.operationRecordId,
    };
  }

  /**
   * M3B settlement-guarded helper for completed-but-unattended anomaly refund.
   * Strictly checks `SettlementFreezeCheckPort` (Fail-Closed 503 if not ready, 409 if frozen).
   */
  async refundAnomalyUnattended(
    rawInput: RefundAnomalyUnattendedInput,
    actor: AttendanceActorContext
  ): Promise<{
    timeslotId: string;
    cancelledTicketId: string | null;
    anomalyId: string | null;
    operationRecordId: string;
  }> {
    const input = RefundAnomalyUnattendedSchema.parse(rawInput);
    const now = this.now();

    if (!this.settlementFreezePort.isReady()) {
      throw new ApiError(
        'Settlement freeze guard is not ready',
        503,
        'SETTLEMENT_GUARD_NOT_READY'
      );
    }

    const txResult = await this.runTx(async (client) => {
      const freeze = await this.settlementFreezePort.checkAndLockUnfrozenForAnomalyRefund(
        client,
        input.timeslotId
      );
      if (freeze.isFrozen) {
        throw new ApiError(
          'Timeslot is already frozen by settlement',
          409,
          'SETTLEMENT_ALREADY_FROZEN'
        );
      }

      const ts = await this.timeslotMapper.findByIdForUpdate(input.timeslotId, client);
      if (!ts) {
        throw new ApiError('Timeslot not found', 404, 'TIMESLOT_NOT_FOUND');
      }
      if (ts.status !== 'COMPLETED' || !ts.lessonStartAt) {
        throw new ApiError(
          'Only completed timeslots can undergo anomaly unattended refund',
          409,
          'INVALID_TIMESLOT_STATE'
        );
      }

      const owner = await this.resolveOwner(ts, client);
      const ownerMonitorId = owner.monitorProfileId;
      CrossMonitorRescueGuard.evaluate({
        actor,
        action: 'ANOMALY_REFUND_UNATTENDED',
        ownerMonitorProfileId: ownerMonitorId,
        timeslots: [ts],
        now,
      });

      const latestTicket = await this.substitutionTicketMapper.findLatestByTimeslotIdForUpdate(
        ts.id,
        client
      );
      let cancelledTicketId: string | null = null;
      if (latestTicket && latestTicket.status === 'FULFILLED') {
        await this.substitutionTicketMapper.markCancelled(
          {
            id: latestTicket.id,
            cancelCode: 'ANOMALY_REFUND',
            cancelReason: input.reason,
            handledBy: actor.accountId,
            handledByName: actor.accountName ?? actor.accountId,
          },
          client
        );
        cancelledTicketId = latestTicket.id;
        await this.entityStateLogMapper.append(
          {
            entityType: 'SUBSTITUTION_TICKET',
            entityId: latestTicket.id,
            fromStatus: 'FULFILLED',
            toStatus: 'CANCELLED',
            actorAccountId: actor.accountId,
            reason: input.reason,
          },
          client
        );
      }

      let anomalyId: string | null = null;
      const attributedTeacherId = ts.currentTeacherId ?? ts.originalTeacherId;
      if (input.responsibility === 'TEACHER' && attributedTeacherId) {
        const hoursBefore = computeHoursBeforeStart(ts.lessonStartAt, now);
        const anomaly = await this.attendanceAnomalyMapper.create(
          {
            recordDomain: 'TEACHER',
            teacherId: attributedTeacherId,
            timeslotId: ts.id,
            slotKind: ts.slotKind,
            anomalyType: 'ANOMALY_REFUND_TEACHER',
            timeWindowBucket: deriveTimeWindowBucket(hoursBefore),
            hoursBeforeStart: hoursBefore,
            isIrregularCounted: true,
            weekStartDate: getNaturalMondayUtc8(ts.lessonStartAt),
            sourceRole: actor.role,
            operatorId: actor.accountId,
            reason: input.reason,
          },
          client
        );
        anomalyId = anomaly.id;
      }

      const op = await this.operationRecordMapper.append(
        {
          operatorId: actor.accountId,
          operatorName: actor.accountName ?? actor.accountId,
          operatorRole: actor.role,
          actionType: 'ANOMALY_REFUND_UNATTENDED',
          targetSummary: `Timeslot ${ts.id}`,
          detailSummary: `Anomaly unattended refund (${input.responsibility})`,
          responsibleTeacherId: input.responsibility === 'TEACHER' ? attributedTeacherId : null,
          reason: input.reason,
          contextJson: {
            timeslotId: ts.id,
            cancelledTicketId,
            anomalyId,
            lessonDate: ts.lessonDate,
            slotStartAt: ts.slotStartAt,
            slotEndAt: ts.slotEndAt,
            slotKind: ts.slotKind,
            teacherId: attributedTeacherId,
            studentProfileId: ts.actualStudentProfileId ?? ts.studentProfileId,
            classId: ts.classId,
            responsibility: input.responsibility,
          },
        },
        client
      );

      return {
        timeslotId: ts.id,
        cancelledTicketId,
        anomalyId,
        operationRecordId: op.id,
        ownerMonitorId,
      };
    });

    if (this.notificationPort) {
      await this.notificationPort.dispatchAfterCommit({
        eventType: 'ANOMALY_REFUND_UNATTENDED',
        actorAccountId: actor.accountId,
        timeslotIds: [txResult.timeslotId],
        origOwnerMonitorId: txResult.ownerMonitorId,
      });
    }

    return {
      timeslotId: txResult.timeslotId,
      cancelledTicketId: txResult.cancelledTicketId,
      anomalyId: txResult.anomalyId,
      operationRecordId: txResult.operationRecordId,
    };
  }
}
