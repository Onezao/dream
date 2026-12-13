/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { executeTx as defaultExecuteTx, type DatabaseService } from '@topeetop/shared-core';
import {
  ClassStudentMapper,
  CourseOrderMapper,
  MonitorProfileMapper,
  NotificationCenterService,
  StudentProfileMapper,
  TeacherProfileMapper,
  type BusinessView,
  type CardSurface,
  type NotificationDispatchItem,
  type PreparedDispatchHandle,
  type SchedulingNotificationPort,
} from '@topeetop/dream-core';

const THREE_HOURS_MS = 3 * 60 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export function resolveTimeWindowCardSurface(
  firstLessonStartAtMs?: number | null,
  nowMs = Date.now()
): CardSurface {
  if (firstLessonStartAtMs == null || !Number.isFinite(firstLessonStartAtMs)) {
    return 'NEUTRAL';
  }
  const diffMs = firstLessonStartAtMs - nowMs;
  if (diffMs < THREE_HOURS_MS) {
    return 'URGENT_RED';
  }
  if (diffMs < TWENTY_FOUR_HOURS_MS) {
    return 'WARNING_YELLOW';
  }
  return 'NEUTRAL';
}

export interface SchedulingNotificationAdapterDeps {
  notificationCenterService: NotificationCenterService;
  db?: DatabaseService;
  teacherProfileMapper?: TeacherProfileMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  studentProfileMapper?: StudentProfileMapper;
  classStudentMapper?: ClassStudentMapper;
  courseOrderMapper?: CourseOrderMapper;
  logger?: Pick<Console, 'error'>;
}

interface SchedulingRecipient {
  accountId: string;
  businessView: BusinessView;
}

/**
 * Infrastructure adapter emitting M3D batch-scheduling notifications through the
 * M4 notification center. Zero SQL.
 */
export class SchedulingNotificationAdapter implements SchedulingNotificationPort {
  private readonly notificationCenterService: NotificationCenterService;
  private readonly db?: DatabaseService;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly logger: Pick<Console, 'error'>;

  constructor(deps: SchedulingNotificationAdapterDeps) {
    this.notificationCenterService = deps.notificationCenterService;
    this.db = deps.db;
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(deps.db);
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.logger = deps.logger ?? console;
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  async notifyBatchScheduled(params: {
    teacherId: string;
    batchId: string;
    mode: string;
    scheduledCount: number;
    crossGroup?: boolean;
    targetMonitorProfileId?: string | null;
    actorAccountId?: string;
    actorName?: string | null;
    studentProfileId?: string | null;
    slotSummary?: string | null;
    classId?: string | null;
    replacedRenewalOrderId?: string | null;
    firstLessonStartAtMs?: number | null;
  }): Promise<void> {
    try {
      if (!this.notificationCenterService.isReady()) {
        this.logger.error(
          '[scheduling-notification] notification center is not ready; skipping dispatch',
          params.batchId
        );
        return;
      }

      const items: NotificationDispatchItem[] = [];
      const surface = resolveTimeWindowCardSurface(params.firstLessonStartAtMs);
      const controlledTag = params.crossGroup ? 'SCHEDULE_CONFLICT' : 'LESSON_CHANGE';
      const batchDedupKey = `SCHEDULING_BATCH:${params.batchId}:${params.mode}`;
      const primaryRecipients = new Set<string>();

      const teacher = await this.teacherProfileMapper.findById(params.teacherId);
      if (teacher?.accountId) {
        primaryRecipients.add(teacher.accountId);
        items.push({
          recipientAccountId: teacher.accountId,
          businessView: 'TEACHER',
          controlledTag,
          cardSurface: surface,
          titleZh: '排课通知',
          titleEn: 'Scheduling Notification',
          summaryZh: `批次 ${params.batchId} · ${params.mode} · ${params.scheduledCount} 节`,
          summaryEn: `Batch ${params.batchId} · ${params.mode} · ${params.scheduledCount} slots`,
          bodyZh: `批次 ${params.batchId} 已按 ${params.mode} 完成排课，共 ${params.scheduledCount} 节。`,
          bodyEn: `Batch ${params.batchId} was scheduled in ${params.mode} mode with ${params.scheduledCount} slots.`,
          targetEntityType: 'SCHEDULE_BATCH',
          targetEntityId: params.batchId,
          dedupKey: batchDedupKey,
          sendEmail: true,
        });
      }

      if (params.targetMonitorProfileId) {
        const monitor = await this.monitorProfileMapper.findById(params.targetMonitorProfileId);
        if (
          monitor?.accountId &&
          monitor.accountId !== params.actorAccountId &&
          !primaryRecipients.has(monitor.accountId)
        ) {
          primaryRecipients.add(monitor.accountId);
          if (params.crossGroup) {
            let studentName = params.classId ? `Class ${params.classId}` : '-';
            if (params.studentProfileId) {
              const student = await this.studentProfileMapper.findById(params.studentProfileId);
              studentName =
                student?.englishName || student?.nickname || params.studentProfileId;
            }
            const actorDisplay = params.actorName || params.actorAccountId || 'Monitor';
            const slotSummaryDisplay =
              params.slotSummary ||
              (params.firstLessonStartAtMs != null && Number.isFinite(params.firstLessonStartAtMs)
                ? new Date(params.firstLessonStartAtMs).toISOString().slice(0, 16).replace('T', ' ')
                : `${params.scheduledCount} slots`);
            items.push({
              recipientAccountId: monitor.accountId,
              businessView: 'MONITOR',
              controlledTag: 'SCHEDULE_CONFLICT',
              cardSurface: 'NEUTRAL',
              titleZh: '[跨组临时代约知会]',
              titleEn: '[Cross-Group Temporary Booking Notice]',
              summaryZh: `${actorDisplay} 跨组代约 · ${studentName} · ${slotSummaryDisplay}`,
              summaryEn: `${actorDisplay} cross-group booking · ${studentName} · ${slotSummaryDisplay}`,
              bodyZh: `班长 ${actorDisplay} 已为您组老师跨组临时代约学员 ${studentName} 的课程（${slotSummaryDisplay}，共 ${params.scheduledCount} 节，批次 ${params.batchId}）。`,
              bodyEn: `Monitor ${actorDisplay} completed a cross-group temporary booking for student ${studentName} (${slotSummaryDisplay}, ${params.scheduledCount} slot(s), batch ${params.batchId}).`,
              targetEntityType: 'SCHEDULE_BATCH',
              targetEntityId: params.batchId,
              dedupKey: `${batchDedupKey}:CROSS_GROUP_NOTICE`,
              sendEmail: false,
            });
          } else {
            items.push({
              recipientAccountId: monitor.accountId,
              businessView: 'MONITOR',
              controlledTag,
              cardSurface: surface,
              titleZh: '排课通知',
              titleEn: 'Scheduling Notification',
              summaryZh: `批次 ${params.batchId} · ${params.mode} · ${params.scheduledCount} 节`,
              summaryEn: `Batch ${params.batchId} · ${params.mode} · ${params.scheduledCount} slots`,
              bodyZh: `批次 ${params.batchId} 已按 ${params.mode} 完成排课，共 ${params.scheduledCount} 节。`,
              bodyEn: `Batch ${params.batchId} was scheduled in ${params.mode} mode with ${params.scheduledCount} slots.`,
              targetEntityType: 'SCHEDULE_BATCH',
              targetEntityId: params.batchId,
              dedupKey: batchDedupKey,
              sendEmail: false,
            });
          }
        }
      }

      if (params.mode === 'GROUP_MAKEUP' && params.classId) {
        const activeMembers = await this.classStudentMapper.listByClassId(params.classId, [
          'ACTIVE',
        ]);
        const studentIds = activeMembers.map((member) => member.studentProfileId);
        if (studentIds.length > 0) {
          const studentsById = await this.studentProfileMapper.findByIds(studentIds);
          const parentAccountIds = new Set<string>();
          for (const student of studentsById.values()) {
            if (student.accountId) {
              parentAccountIds.add(student.accountId);
            }
          }
          for (const parentAccountId of parentAccountIds) {
            items.push({
              recipientAccountId: parentAccountId,
              businessView: 'PARENT',
              controlledTag: 'LESSON_CHANGE',
              cardSurface: 'NEUTRAL',
              titleZh: '小班补课排课提醒',
              titleEn: 'Group Make-up Lesson Scheduled',
              summaryZh: `小班 ${params.classId} 已安排补课，共 ${params.scheduledCount} 节`,
              summaryEn: `Group class ${params.classId} scheduled ${params.scheduledCount} make-up lesson(s)`,
              bodyZh: `您孩子所在的小班 ${params.classId} 已完成补课排课（批次 ${params.batchId}），共 ${params.scheduledCount} 节，请留意上课时间。`,
              bodyEn: `Make-up lessons (${params.scheduledCount} slot(s), batch ${params.batchId}) have been scheduled for group class ${params.classId}. Please check the schedule.`,
              targetEntityType: 'SCHEDULE_BATCH',
              targetEntityId: params.batchId,
              dedupKey: `SCHEDULING_BATCH_MAKEUP:${params.batchId}:${params.classId}`,
              sendEmail: false,
            });
          }
        }
      }

      if (params.replacedRenewalOrderId) {
        const replacedOrder = await this.courseOrderMapper.findById(
          params.replacedRenewalOrderId
        );
        if (replacedOrder) {
          const replacementDedupKey = `SCHEDULING_REPLACED_RENEWAL:${params.batchId}:${replacedOrder.id}`;
          if (replacedOrder.parentAccountId) {
            items.push({
              recipientAccountId: replacedOrder.parentAccountId,
              businessView: 'PARENT',
              controlledTag: 'RENEWAL_REMINDER',
              cardSurface: 'WARNING_YELLOW',
              titleZh: '续费单已被新排课替代',
              titleEn: 'Renewal Order Replaced by New Schedule',
              summaryZh: `续费单 ${replacedOrder.id} 已被新排课批次 ${params.batchId} 替代`,
              summaryEn: `Renewal order ${replacedOrder.id} was replaced by schedule batch ${params.batchId}`,
              bodyZh: `原续费单 ${replacedOrder.id} 已被新排课批次 ${params.batchId} 替代，请留意课表与订单变更。`,
              bodyEn: `Your renewal order ${replacedOrder.id} has been replaced by new schedule batch ${params.batchId}. Please check your schedule and order details.`,
              targetEntityType: 'COURSE_ORDER',
              targetEntityId: replacedOrder.id,
              dedupKey: replacementDedupKey,
              sendEmail: false,
            });
          }
          if (
            replacedOrder.holderAccountId &&
            replacedOrder.holderAccountId !== params.actorAccountId
          ) {
            items.push({
              recipientAccountId: replacedOrder.holderAccountId,
              businessView: 'MONITOR',
              controlledTag: 'RENEWAL_REMINDER',
              cardSurface: 'WARNING_YELLOW',
              titleZh: '续费单已被新排课替代',
              titleEn: 'Renewal Order Replaced by New Schedule',
              summaryZh: `续费单 ${replacedOrder.id} 已被新排课批次 ${params.batchId} 替代`,
              summaryEn: `Renewal order ${replacedOrder.id} was replaced by schedule batch ${params.batchId}`,
              bodyZh: `您持有的原续费单 ${replacedOrder.id} 已被新排课批次 ${params.batchId} 替代，请及时核对。`,
              bodyEn: `Renewal order ${replacedOrder.id} held by you was replaced by new schedule batch ${params.batchId}. Please review.`,
              targetEntityType: 'COURSE_ORDER',
              targetEntityId: replacedOrder.id,
              dedupKey: replacementDedupKey,
              sendEmail: false,
            });
          }
        }
      }

      if (items.length === 0) {
        return;
      }

      const handle: PreparedDispatchHandle = await this.runTx((client) =>
        this.notificationCenterService.enqueueInTx(client, items)
      );
      await this.notificationCenterService.flushPostCommit(handle);
    } catch (error) {
      // Post-commit notification must never fail or roll back the committed scheduling transaction.
      this.logger.error(
        '[scheduling-notification] failed to dispatch scheduling notification',
        error
      );
    }
  }

  async notifyScheduleConflicts(params: {
    classId: string;
    batchId: string;
    actorAccountId: string;
    conflicts: Array<{
      studentProfileId: string;
      conflictType: '1V1' | 'HOLD';
      lessonDate?: string;
      slotStartAt?: string;
    }>;
    notifyMonitorProfileIds: string[];
    firstLessonStartAtMs?: number | null;
  }): Promise<void> {
    try {
      if (!this.notificationCenterService.isReady()) {
        this.logger.error(
          '[scheduling-notification] notification center is not ready; skipping conflict dispatch',
          params.batchId
        );
        return;
      }

      const uniqueStudentIds = Array.from(
        new Set(params.conflicts.map((conflict) => conflict.studentProfileId))
      );
      const studentsById =
        uniqueStudentIds.length > 0
          ? await this.studentProfileMapper.findByIds(uniqueStudentIds)
          : new Map();

      const detailLabels: string[] = [];
      const parentDetailsMap = new Map<string, string[]>();

      for (const conflict of params.conflicts) {
        const student = studentsById.get(conflict.studentProfileId);
        const studentName =
          student?.englishName || student?.nickname || conflict.studentProfileId;
        const slotInfo = [conflict.lessonDate, conflict.slotStartAt].filter(Boolean).join(' ');
        const detailLabel = slotInfo
          ? `${studentName} (${slotInfo}, ${conflict.conflictType})`
          : `${studentName} (${conflict.conflictType})`;
        detailLabels.push(detailLabel);

        if (student?.accountId) {
          const existing = parentDetailsMap.get(student.accountId) ?? [];
          existing.push(detailLabel);
          parentDetailsMap.set(student.accountId, existing);
        }
      }

      const monitorRecipients = new Map<string, SchedulingRecipient>();
      for (const monitorProfileId of params.notifyMonitorProfileIds) {
        const monitor = await this.monitorProfileMapper.findById(monitorProfileId);
        if (!monitor?.accountId) {
          continue;
        }
        if (monitor.accountId === params.actorAccountId) {
          continue;
        }
        if (monitorRecipients.has(monitor.accountId)) {
          continue;
        }
        monitorRecipients.set(monitor.accountId, {
          accountId: monitor.accountId,
          businessView: 'MONITOR',
        });
      }

      const items: NotificationDispatchItem[] = [];
      const monitorSurface = resolveTimeWindowCardSurface(params.firstLessonStartAtMs);
      const detailSummary = detailLabels.join(', ');
      const monitorDedupKey = `SCHEDULE_CONFLICT:${params.classId}:${params.batchId}`;

      for (const recipient of monitorRecipients.values()) {
        items.push({
          recipientAccountId: recipient.accountId,
          businessView: recipient.businessView,
          controlledTag: 'SCHEDULE_CONFLICT',
          cardSurface: monitorSurface,
          titleZh: '排课冲突提醒',
          titleEn: 'Scheduling Conflict',
          summaryZh: `小班 ${params.classId} 批次 ${params.batchId} 与 ${params.conflicts.length} 名学员的 1v1/续费预占重叠`,
          summaryEn: `Group class ${params.classId} batch ${params.batchId} overlaps ${params.conflicts.length} student(s)`,
          bodyZh: `小班 ${params.classId} 的批次 ${params.batchId} 已完成排课，但与以下学员的 1v1 课次或续费预占重叠：${detailSummary || '无明细'}。`,
          bodyEn: `Batch ${params.batchId} of group class ${params.classId} was scheduled with 1v1/renewal-hold overlaps: ${detailSummary || 'none'}.`,
          targetEntityType: 'SCHEDULE_BATCH',
          targetEntityId: params.batchId,
          dedupKey: monitorDedupKey,
          sendEmail: false,
        });
      }

      const parentDedupKey = `SCHEDULE_CONFLICT_PARENT:${params.classId}:${params.batchId}`;
      for (const [parentAccountId, details] of parentDetailsMap.entries()) {
        const parentDetailText = details.join(', ');
        items.push({
          recipientAccountId: parentAccountId,
          businessView: 'PARENT',
          controlledTag: 'SCHEDULE_CONFLICT',
          cardSurface: 'NEUTRAL',
          titleZh: '排课时间冲突提醒',
          titleEn: 'Schedule Conflict Notice',
          summaryZh: `小班 ${params.classId} 排课与您孩子的 1v1/续费预占存在时间重叠`,
          summaryEn: `Group class ${params.classId} schedule overlaps with existing 1v1/hold slots`,
          bodyZh: `小班 ${params.classId} 批次 ${params.batchId} 的排课与以下课次存在时间重叠：${parentDetailText}，请联系班长协调处理。`,
          bodyEn: `Schedule batch ${params.batchId} for group class ${params.classId} overlaps with: ${parentDetailText}. Please contact your monitor to coordinate.`,
          targetEntityType: 'SCHEDULE_BATCH',
          targetEntityId: params.batchId,
          dedupKey: parentDedupKey,
          sendEmail: false,
        });
      }

      if (items.length === 0) {
        return;
      }

      const handle: PreparedDispatchHandle = await this.runTx((client) =>
        this.notificationCenterService.enqueueInTx(client, items)
      );
      await this.notificationCenterService.flushPostCommit(handle);
    } catch (error) {
      // Post-commit notification must never fail or roll back the committed scheduling transaction.
      this.logger.error(
        '[scheduling-notification] failed to dispatch scheduling conflict notification',
        error
      );
    }
  }

  async notifyTimeslotUnscheduled(params: {
    timeslotId: string;
    slotKind: string;
    lessonDate: string | null;
    slotStartAt: string | null;
    originalTeacherId: string | null;
    currentTeacherId: string | null;
    studentProfileId: string | null;
    classId: string | null;
    actorAccountId: string;
    cancelledTicketId: string | null;
  }): Promise<void> {
    try {
      if (!this.notificationCenterService.isReady()) {
        this.logger.error(
          '[scheduling-notification] notification center is not ready; skipping unschedule dispatch',
          params.timeslotId
        );
        return;
      }

      const recipients = new Map<string, SchedulingRecipient>();
      if (params.originalTeacherId) {
        const originalTeacher = await this.teacherProfileMapper.findById(params.originalTeacherId);
        if (originalTeacher?.accountId && originalTeacher.accountId !== params.actorAccountId) {
          recipients.set(originalTeacher.accountId, {
            accountId: originalTeacher.accountId,
            businessView: 'TEACHER',
          });
        }
      }

      if (params.currentTeacherId && params.currentTeacherId !== params.originalTeacherId) {
        const coverTeacher = await this.teacherProfileMapper.findById(params.currentTeacherId);
        if (
          coverTeacher?.accountId &&
          coverTeacher.accountId !== params.actorAccountId &&
          !recipients.has(coverTeacher.accountId)
        ) {
          recipients.set(coverTeacher.accountId, {
            accountId: coverTeacher.accountId,
            businessView: 'TEACHER',
          });
        }
      }

      if (recipients.size === 0) {
        return;
      }

      const controlledTag = params.cancelledTicketId ? 'ATTENDANCE_ALERT' : 'LESSON_CHANGE';
      const slotLabel = `${params.lessonDate ?? ''} ${params.slotStartAt ?? ''}`.trim() || params.timeslotId;
      const dedupKey = `TIMESLOT_UNSCHEDULED:${params.timeslotId}:${params.lessonDate ?? 'NONE'}:${params.slotStartAt ?? 'NONE'}`;
      const items: NotificationDispatchItem[] = Array.from(recipients.values()).map(
        (recipient) => ({
          recipientAccountId: recipient.accountId,
          businessView: recipient.businessView,
          controlledTag,
          cardSurface: 'NEUTRAL',
          titleZh: '撤排退回通知',
          titleEn: 'Lesson Unscheduled',
          summaryZh: `课次 ${slotLabel} 已撤回未排池${params.cancelledTicketId ? '（关联代课工单已取消）' : ''}`,
          summaryEn: `Timeslot ${slotLabel} was unscheduled back to pool${params.cancelledTicketId ? ' (substitution ticket cancelled)' : ''}`,
          bodyZh: `课次 ${params.timeslotId}（${slotLabel}）已被撤回未排池${params.cancelledTicketId ? `，关联代课工单 ${params.cancelledTicketId} 已同步取消` : ''}。`,
          bodyEn: `Timeslot ${params.timeslotId} (${slotLabel}) was unscheduled back to pool${params.cancelledTicketId ? ` and substitution ticket ${params.cancelledTicketId} was cancelled` : ''}.`,
          targetEntityType: 'TIMESLOT',
          targetEntityId: params.timeslotId,
          dedupKey,
          sendEmail: false,
        })
      );

      const handle: PreparedDispatchHandle = await this.runTx((client) =>
        this.notificationCenterService.enqueueInTx(client, items)
      );
      await this.notificationCenterService.flushPostCommit(handle);
    } catch (error) {
      // Post-commit notification must never fail or roll back the committed scheduling transaction.
      this.logger.error(
        '[scheduling-notification] failed to dispatch unschedule notification',
        error
      );
    }
  }
}
