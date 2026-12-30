/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
  generateShortUuid,
} from '@topeetop/shared-core';
import { AttendanceAnomalyMapper } from '../../db/AttendanceAnomalyMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { OperationRecordMapper } from '../../db/OperationRecordMapper.js';
import { SalaryAdjustmentMapper } from '../../db/SalaryAdjustmentMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { SubstitutionTicketMapper } from '../../db/SubstitutionTicketMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import { TeacherSalaryItemMapper } from '../../db/TeacherSalaryItemMapper.js';
import { TeacherSalaryReportMapper } from '../../db/TeacherSalaryReportMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import { TransferOrderItemMapper } from '../../db/TransferOrderItemMapper.js';
import { TransferOrderMapper } from '../../db/TransferOrderMapper.js';
import type {
  SettlementFreezeCheckPort,
  SettlementFreezeCheckResult,
} from '../attendance/SettlementFreezeCheckPort.js';
import type {
  M4NotificationPort,
  PreparedDispatchHandle,
} from '../notification/notification.types.js';
import {
  renderNotificationTemplate,
  type ScheduleDisplayInput,
} from '../notification/templates/index.js';
import { EntityDisplayCacheService } from '../shared/EntityDisplayCacheService.js';
import {
  type AnomalyRefundInput,
  AnomalyRefundSchema,
  type AnomalyRefundResult,
  type SettlementActorContext,
} from './settlement.types.js';
import { computeTrialTotalPoints } from './TeacherSalaryService.js';
import { getIsoWeekBoundsForDate } from './settlement.utils.js';

export interface AnomalyRefundServiceDeps {
  db?: DatabaseService;
  timeslotMapper?: TimeslotMapper;
  transferOrderMapper?: TransferOrderMapper;
  transferOrderItemMapper?: TransferOrderItemMapper;
  teacherSalaryReportMapper?: TeacherSalaryReportMapper;
  teacherSalaryItemMapper?: TeacherSalaryItemMapper;
  salaryAdjustmentMapper?: SalaryAdjustmentMapper;
  substitutionTicketMapper?: SubstitutionTicketMapper;
  attendanceAnomalyMapper?: AttendanceAnomalyMapper;
  operationRecordMapper?: OperationRecordMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  studentProfileMapper?: StudentProfileMapper;
  entityDisplayCacheService?: EntityDisplayCacheService;
  m4NotificationPort?: M4NotificationPort;
}

/**
 * M5A Anomaly Refund Service:
 * - Implements `SettlementFreezeCheckPort` with shared advisory lock (`dream:settlement:ts:{id}`).
 * - Provides the single global write entrypoint for `COMPLETED -> CANCELLED` anomaly refund
 *   with replacement `UNSCHEDULED` timeslot minting and M5A/M5B draft recalculation.
 */
export class AnomalyRefundService implements SettlementFreezeCheckPort {
  private readonly db?: DatabaseService;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly transferOrderMapper: TransferOrderMapper;
  private readonly transferOrderItemMapper: TransferOrderItemMapper;
  private readonly teacherSalaryReportMapper: TeacherSalaryReportMapper;
  private readonly teacherSalaryItemMapper: TeacherSalaryItemMapper;
  private readonly salaryAdjustmentMapper: SalaryAdjustmentMapper;
  private readonly substitutionTicketMapper: SubstitutionTicketMapper;
  private readonly attendanceAnomalyMapper: AttendanceAnomalyMapper;
  private readonly operationRecordMapper: OperationRecordMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly entityDisplayCacheService?: EntityDisplayCacheService;
  private readonly m4NotificationPort?: M4NotificationPort;

  constructor(deps: AnomalyRefundServiceDeps = {}) {
    this.db = deps.db;
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.transferOrderMapper = deps.transferOrderMapper ?? new TransferOrderMapper(deps.db);
    this.transferOrderItemMapper =
      deps.transferOrderItemMapper ?? new TransferOrderItemMapper(deps.db);
    this.teacherSalaryReportMapper =
      deps.teacherSalaryReportMapper ?? new TeacherSalaryReportMapper(deps.db);
    this.teacherSalaryItemMapper =
      deps.teacherSalaryItemMapper ?? new TeacherSalaryItemMapper(deps.db);
    this.salaryAdjustmentMapper =
      deps.salaryAdjustmentMapper ?? new SalaryAdjustmentMapper(deps.db);
    this.substitutionTicketMapper =
      deps.substitutionTicketMapper ?? new SubstitutionTicketMapper(deps.db);
    this.attendanceAnomalyMapper =
      deps.attendanceAnomalyMapper ?? new AttendanceAnomalyMapper(deps.db);
    this.operationRecordMapper =
      deps.operationRecordMapper ?? new OperationRecordMapper(deps.db);
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper(deps.db);
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.entityDisplayCacheService = deps.entityDisplayCacheService;
    this.m4NotificationPort = deps.m4NotificationPort;
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  isReady(): boolean {
    return true;
  }

  async checkAndLockUnfrozenForAnomalyRefund(
    client: PoolClient,
    timeslotId: string
  ): Promise<SettlementFreezeCheckResult> {
    await this.timeslotMapper.acquireSettlementTsAdvisoryLock(timeslotId, client);

    const transferBinding = await this.transferOrderItemMapper.findActiveByTimeslotId(
      timeslotId,
      client
    );
    if (transferBinding) {
      if (transferBinding.orderStatus === 'COMPLETED_DEPOSITED') {
        throw new ApiError(
          'Timeslot is frozen in a completed transfer order',
          409,
          'SETTLEMENT_ALREADY_FROZEN'
        );
      }
      if (transferBinding.orderStatus === 'PENDING_CONFIRM') {
        throw new ApiError(
          'Timeslot is locked in a pending confirmation transfer order',
          409,
          'TRANSFER_ORDER_PENDING_CONFIRM_LOCKED'
        );
      }
    }

    const salaryBinding = await this.teacherSalaryItemMapper.findByTimeslotId(timeslotId, client);
    if (salaryBinding) {
      if (salaryBinding.reportStatus === 'PAID') {
        throw new ApiError(
          'Timeslot is frozen in a paid salary report',
          409,
          'SETTLEMENT_ALREADY_FROZEN'
        );
      }
    }

    return {
      isFrozen: false,
      draftTransferOrderId:
        transferBinding?.orderStatus === 'DRAFT_PENDING_PAY'
          ? transferBinding.item.transferOrderId
          : undefined,
      draftSalaryReportId:
        salaryBinding && salaryBinding.reportStatus !== 'PAID'
          ? salaryBinding.item.salaryReportId
          : undefined,
    };
  }

  async executeAnomalyRefund(
    input: AnomalyRefundInput,
    actor: SettlementActorContext,
    traceId?: string
  ): Promise<AnomalyRefundResult> {
    const parsed = AnomalyRefundSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const data = parsed.data;

    if (actor.role === 'TEACHER') {
      throw new ApiError('Teachers cannot execute anomaly refunds', 403, 'FORBIDDEN');
    }
    if (data.responsibility === 'PLATFORM' && actor.role !== 'ADMIN') {
      throw new ApiError(
        'Platform fault refund is restricted to administrators',
        403,
        'PLATFORM_FAULT_ADMIN_ONLY'
      );
    }

    let preparedNotification: PreparedDispatchHandle | null = null;

    const result = await this.runTx(async (client) => {
      const ts = await this.timeslotMapper.lockTimeslotForSettlement(data.timeslotId, client);
      if (!ts) {
        throw new ApiError('Timeslot not found', 404, 'TIMESLOT_NOT_FOUND');
      }

      let responsibleMonitorAccountId: string | null = null;
      if (ts.currentTeacherId) {
        const teacher = await this.teacherProfileMapper.findById(ts.currentTeacherId, client);
        if (teacher?.monitorProfileId) {
          const monitor = await this.monitorProfileMapper.findById(
            teacher.monitorProfileId,
            client
          );
          responsibleMonitorAccountId = monitor?.accountId ?? null;
        }
      }

      if (actor.role === 'MONITOR') {
        const isHolder = actor.accountId === ts.holderAccountId;
        const isTeacherMonitor =
          responsibleMonitorAccountId !== null && actor.accountId === responsibleMonitorAccountId;
        if (!isHolder && !isTeacherMonitor) {
          throw new ApiError(
            'Monitor can only refund timeslots owned by self or assigned teacher',
            403,
            'FORBIDDEN'
          );
        }
      }

      if (ts.status !== 'COMPLETED') {
        throw new ApiError(
          'Timeslot is already refunded or not completed',
          409,
          'TIMESLOT_ALREADY_REFUNDED_OR_NOT_COMPLETED'
        );
      }

      const freezeCheck = await this.checkAndLockUnfrozenForAnomalyRefund(client, ts.id);

      const cancelled = await this.timeslotMapper.markCancelledAnomalyRollback(ts.id, client);
      if (!cancelled) {
        throw new ApiError(
          'Timeslot is already refunded or not completed',
          409,
          'TIMESLOT_ALREADY_REFUNDED_OR_NOT_COMPLETED'
        );
      }

      const replacementId = generateShortUuid();
      await this.timeslotMapper.bulkInsertUnscheduled(
        [
          {
            id: replacementId,
            slotKind: ts.slotKind,
            orderId: ts.orderId,
            studentProfileId: ts.studentProfileId,
            classId: ts.classId,
            holderAccountId: ts.holderAccountId,
            priceTierPoints: ts.priceTierPoints,
            extraPrepFeePoints: ts.extraPrepFeePoints,
            totalPoints: ts.totalPoints,
          },
        ],
        client
      );

      let draftTransferOrderVoided = false;
      const draftTransferOrderId = freezeCheck.draftTransferOrderId ?? null;
      if (draftTransferOrderId) {
        await this.transferOrderMapper.findByIdForUpdate(draftTransferOrderId, client);
        await this.transferOrderItemMapper.softReleaseByTimeslotId(
          ts.id,
          'ANOMALY_REFUND',
          client
        );
        const remainingItems = await this.transferOrderItemMapper.listActiveByOrderId(
          draftTransferOrderId,
          client
        );
        if (remainingItems.length === 0) {
          const voided = await this.transferOrderMapper.markVoided(
            draftTransferOrderId,
            'ALL_ITEMS_RELEASED_BY_ANOMALY_REFUND',
            client
          );
          if (voided) {
            draftTransferOrderVoided = true;
            await this.entityStateLogMapper.append(
              {
                entityType: 'TRANSFER_ORDER',
                entityId: draftTransferOrderId,
                fromStatus: 'DRAFT_PENDING_PAY',
                toStatus: 'VOIDED',
                actorAccountId: actor.accountId,
                reason: 'ALL_ITEMS_RELEASED_BY_ANOMALY_REFUND',
                contextJson: {
                  draftTransferOrderId,
                  timeslotId: ts.id,
                  remainingItems: 0,
                },
                traceId: traceId ?? null,
              },
              client
            );
          }
        } else {
          let totalPoints = 0;
          let prePooledPoints = 0;
          let cashDuePoints = 0;
          for (const item of remainingItems) {
            totalPoints += item.pointsSnapshot;
            if (item.poolSourceTag === 'PRE_POOLED_RECONCILE') {
              prePooledPoints += item.pointsSnapshot;
            } else {
              cashDuePoints += item.pointsSnapshot;
            }
          }
          await this.transferOrderMapper.updateTotals(
            draftTransferOrderId,
            {
              totalPoints,
              prePooledPoints,
              cashDuePoints,
              totalSlotCount: remainingItems.length,
            },
            client
          );
        }
      }

      const draftSalaryReportId = freezeCheck.draftSalaryReportId ?? null;
      if (draftSalaryReportId) {
        const report = await this.teacherSalaryReportMapper.findByIdForUpdate(
          draftSalaryReportId,
          client
        );
        await this.teacherSalaryItemMapper.deleteByTimeslotId(ts.id, client);
        if (report) {
          const remainingSalaryItems = await this.teacherSalaryItemMapper.listByReportId(
            draftSalaryReportId,
            client
          );
          const adjSummary = await this.salaryAdjustmentMapper.sumByReportId(
            draftSalaryReportId,
            client
          );

          let oneOnOneRegularCount = 0;
          let sub1v1Count = 0;
          let subGroupCount = 0;
          let groupRegularCount = 0;
          let extraPrepFeeCount = 0;

          for (const item of remainingSalaryItems) {
            if (item.hasExtraPrepFee) {
              extraPrepFeeCount += 1;
            }
            if (item.isSubstitute) {
              if (item.slotKind === 'ONE_ON_ONE') {
                sub1v1Count += 1;
              } else {
                subGroupCount += 1;
              }
            } else if (item.slotKind === 'ONE_ON_ONE') {
              oneOnOneRegularCount += 1;
            } else {
              groupRegularCount += 1;
            }
          }

          const subCoverCount = sub1v1Count + subGroupCount;
          const actualAttendanceTotalCount =
            oneOnOneRegularCount + subCoverCount + groupRegularCount;
          const payoutSettlementTotalCount = actualAttendanceTotalCount + adjSummary.netCount;

          const trialEval = computeTrialTotalPoints({
            oneOnOneRegularCount,
            sub1v1Count,
            groupRegularCount,
            subGroupCount,
            extraPrepFeeCount,
            adj1v1: adjSummary.adj1v1,
            adjGroup: adjSummary.adjGroup,
            manual1v1RatePoints: report.manual1v1RatePoints,
            manualGroupRatePoints: report.manualGroupRatePoints,
          });
          const trialTotalPoints = trialEval.trialTotalPoints;

          const updatedReport = await this.teacherSalaryReportMapper.updateCounts(
            draftSalaryReportId,
            {
              oneOnOneRegularCount,
              subCoverCount,
              sub1v1Count,
              subGroupCount,
              groupRegularCount,
              extraPrepFeeCount,
              actualAttendanceTotalCount,
              adjustmentNetCount: adjSummary.netCount,
              payoutSettlementTotalCount,
              trialTotalPoints,
            },
            client
          );

          if (updatedReport) {
            await this.entityStateLogMapper.append(
              {
                entityType: 'TEACHER_SALARY_REPORT',
                entityId: draftSalaryReportId,
                fromStatus: report.status,
                toStatus: report.status,
                actorAccountId: actor.accountId,
                reason: 'ANOMALY_REFUND_LESSON_REMOVED',
                contextJson: {
                  timeslotId: ts.id,
                  remainingLessonCount: remainingSalaryItems.length,
                  actualAttendanceTotalCount,
                  payoutSettlementTotalCount,
                },
                traceId: traceId ?? null,
              },
              client
            );
          }
        }
      }

      const subTicket = await this.substitutionTicketMapper.findLatestByTimeslotIdForUpdate(
        ts.id,
        client
      );
      if (subTicket && subTicket.status === 'FULFILLED') {
        await this.substitutionTicketMapper.markCancelled(
          {
            id: subTicket.id,
            cancelCode: 'ANOMALY_REFUND',
            cancelReason: data.reason,
            handledBy: actor.accountId,
            handledByName: actor.displayName ?? actor.accountId,
          },
          client
        );
      }

      if (data.responsibility === 'TEACHER' && ts.currentTeacherId) {
        const lessonDate = ts.lessonDate ?? new Date().toISOString().slice(0, 10);
        const weekBounds = getIsoWeekBoundsForDate(lessonDate);
        await this.attendanceAnomalyMapper.create(
          {
            recordDomain: 'TEACHER',
            teacherId: ts.currentTeacherId,
            timeslotId: ts.id,
            slotKind: ts.slotKind,
            anomalyType: 'ANOMALY_REFUND_TEACHER',
            timeWindowBucket: 'OVER_24H',
            hoursBeforeStart: 0,
            isIrregularCounted: true,
            weekStartDate: weekBounds.weekStartDate,
            sourceRole: actor.role,
            operatorId: actor.accountId,
            reason: data.reason,
            dispositionResult: 'ANOMALY_REFUND',
          },
          client
        );
      }

      await this.operationRecordMapper.append(
        {
          operatorId: actor.accountId,
          operatorName: actor.displayName ?? actor.accountId,
          operatorRole: actor.role,
          actionType: 'ANOMALY_REFUND',
          targetSummary: `TS:${ts.id}`,
          detailSummary: `Refunded ${ts.id} -> ${replacementId} (${data.responsibility})`,
          responsibleTeacherId:
            data.responsibility === 'TEACHER' ? (ts.currentTeacherId ?? null) : null,
          reason: data.reason,
          contextJson: {
            timeslotId: ts.id,
            cancelledTimeslotId: ts.id,
            replacementTimeslotId: replacementId,
            responsibility: data.responsibility,
            lessonDate: ts.lessonDate,
            slotStartAt: ts.slotStartAt,
            slotEndAt: ts.slotEndAt,
            slotKind: ts.slotKind,
            teacherId: ts.currentTeacherId ?? null,
            studentProfileId: ts.actualStudentProfileId ?? ts.studentProfileId,
            classId: ts.classId,
            draftTransferOrderId,
            draftTransferOrderVoided,
            draftSalaryReportId,
          },
        },
        client
      );

      await this.entityStateLogMapper.append(
        {
          entityType: 'TIMESLOT',
          entityId: ts.id,
          fromStatus: 'COMPLETED',
          toStatus: 'CANCELLED',
          actorAccountId: actor.accountId,
          reason: data.reason,
          contextJson: {
            cancelledReason: 'ABNORMAL_ROLLBACK',
            responsibility: data.responsibility,
            replacementTimeslotId: replacementId,
          },
          traceId: traceId ?? null,
        },
        client
      );

      if (
        this.m4NotificationPort?.isReady() &&
        responsibleMonitorAccountId &&
        responsibleMonitorAccountId !== ts.holderAccountId
      ) {
        const notifyTargetAccountId =
          actor.accountId === ts.holderAccountId
            ? responsibleMonitorAccountId
            : ts.holderAccountId;

        const studentId = ts.actualStudentProfileId ?? ts.studentProfileId ?? null;
        let studentCanonicalName = 'Student';
        if (studentId) {
          try {
            if (this.entityDisplayCacheService) {
              const cached = (
                await this.entityDisplayCacheService.getStudentDisplayByIds([studentId])
              ).get(studentId);
              if (cached?.canonicalEnglishName) {
                studentCanonicalName = cached.canonicalEnglishName;
              }
            }
            if (studentCanonicalName === 'Student') {
              const student = await this.studentProfileMapper.findById(studentId, client);
              if (student?.nickname) {
                studentCanonicalName = student.nickname;
              }
            }
          } catch {
            studentCanonicalName = 'Student';
          }
        }

        const teacherId = ts.currentTeacherId ?? ts.originalTeacherId ?? null;
        let teacherName = 'Teacher';
        if (teacherId) {
          try {
            if (this.entityDisplayCacheService) {
              const cached = (
                await this.entityDisplayCacheService.getTeacherDisplayByIds([teacherId])
              ).get(teacherId);
              if (cached?.displayName) {
                teacherName = cached.displayName;
              }
            }
            if (teacherName === 'Teacher') {
              const teacher = await this.teacherProfileMapper.findById(teacherId, client);
              if (teacher?.displayName) {
                teacherName = teacher.displayName;
              }
            }
          } catch {
            teacherName = 'Teacher';
          }
        }

        const schedule: ScheduleDisplayInput | undefined =
          ts.lessonDate && ts.slotStartAt
            ? {
                mode: 'SINGLE_OR_FEW',
                slots: [
                  {
                    lessonDate: ts.lessonDate,
                    startAt: ts.slotStartAt,
                    endAt: ts.slotEndAt ?? undefined,
                  },
                ],
              }
            : undefined;

        const rendered = renderNotificationTemplate({
          templateKey: 'M2B_ANOMALY_REFUND_COLLAB',
          businessView: 'MONITOR',
          isGroupClass: Boolean(ts.classId),
          payload: {
            student: { canonicalEnglishName: studentCanonicalName },
            teacherName,
            schedule,
            operatorName: actor.displayName ?? undefined,
            responsibility: data.responsibility,
            returnedLessonCount: 1,
          },
        });

        preparedNotification = await this.m4NotificationPort.enqueueInTx(client, [
          {
            recipientAccountId: notifyTargetAccountId,
            businessView: 'MONITOR',
            controlledTag: 'REFUND_NOTICE',
            cardSurface: 'NEUTRAL',
            titleZh: rendered.titleZh,
            titleEn: rendered.titleEn,
            summaryZh: rendered.summaryZh,
            summaryEn: rendered.summaryEn,
            bodyZh: rendered.bodyZh,
            bodyEn: rendered.bodyEn,
            actionLabelZh: rendered.actionLabelZh,
            actionLabelEn: rendered.actionLabelEn,
            targetEntityType: 'TIMESLOT',
            targetEntityId: replacementId,
            dedupKey: `ANOMALY_REFUND_NOTICE:${ts.id}:${replacementId}`,
            sendEmail: false,
          },
        ]);
      }

      return {
        cancelledTimeslotId: ts.id,
        replacementTimeslotId: replacementId,
        draftTransferOrderId,
        draftTransferOrderVoided,
        salaryReportId: draftSalaryReportId,
      };
    });

    if (preparedNotification && this.m4NotificationPort) {
      await this.m4NotificationPort.flushPostCommit(preparedNotification);
    }

    return result;
  }
}
