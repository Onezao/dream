/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { executeTx as defaultExecuteTx, type DatabaseService } from '@topeetop/shared-core';
import {
  ClassMapper,
  ClassStudentMapper,
  CourseOrderMapper,
  EntityDisplayCacheService,
  MonitorProfileMapper,
  NotificationCenterService,
  renderNotificationTemplate,
  StudentProfileMapper,
  TeacherProfileMapper,
  type BusinessView,
  type CardSurface,
  type NotificationDispatchItem,
  type PreparedDispatchHandle,
  type ScheduleDisplayInput,
  type SchedulingNotificationPort,
  type StudentDisplayInput,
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
  classMapper?: ClassMapper;
  classStudentMapper?: ClassStudentMapper;
  courseOrderMapper?: CourseOrderMapper;
  entityDisplayCacheService?: EntityDisplayCacheService;
  logger?: Pick<Console, 'error'>;
}

interface SchedulingRecipient {
  accountId: string;
  businessView: BusinessView;
}

function mapScheduleMode(rawMode: string): 'FIXED' | 'TEMP' | 'TRIAL' | 'MAKEUP' {
  switch (rawMode) {
    case 'GROUP_MAKEUP':
      return 'MAKEUP';
    case 'FIXED_4W':
    case 'GROUP_4W':
    case 'FIXED':
      return 'FIXED';
    case 'TRIAL':
      return 'TRIAL';
    case 'TEMP_1V1':
    case 'QUICK_BOOK_ORDER':
    case 'TEMP':
    default:
      return 'TEMP';
  }
}

function mapConflictType(rawType: '1V1' | 'HOLD'): 'EXISTING_1V1' | 'RENEWAL_HOLD' {
  return rawType === 'HOLD' ? 'RENEWAL_HOLD' : 'EXISTING_1V1';
}

function parseSlotSummaryToSchedule(
  slotSummary?: string | null,
  firstLessonStartAtMs?: number | null,
  totalLessons?: number
): ScheduleDisplayInput | undefined {
  const slots: Array<{ lessonDate: string; startAt: string; endAt?: string }> = [];
  if (slotSummary) {
    const regex = /(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?:-(\d{2}:\d{2}))?/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(slotSummary)) !== null) {
      slots.push({
        lessonDate: match[1],
        startAt: match[2],
        endAt: match[3],
      });
    }
  }
  if (slots.length > 0) {
    return { mode: 'SINGLE_OR_FEW', slots, totalLessons };
  }
  if (firstLessonStartAtMs != null && Number.isFinite(firstLessonStartAtMs)) {
    const utc8 = new Date(firstLessonStartAtMs + 8 * 60 * 60 * 1000).toISOString();
    return {
      mode: 'SINGLE_OR_FEW',
      slots: [{ lessonDate: utc8.slice(0, 10), startAt: utc8.slice(11, 16) }],
      totalLessons,
    };
  }
  return undefined;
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
  private readonly classMapper: ClassMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly entityDisplayCacheService?: EntityDisplayCacheService;
  private readonly logger: Pick<Console, 'error'>;

  constructor(deps: SchedulingNotificationAdapterDeps) {
    this.notificationCenterService = deps.notificationCenterService;
    this.db = deps.db;
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(deps.db);
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.entityDisplayCacheService = deps.entityDisplayCacheService;
    this.logger = deps.logger ?? console;
  }

  private async resolveTeacherDisplayName(teacherId?: string | null): Promise<string | undefined> {
    if (!teacherId) {
      return undefined;
    }
    try {
      if (this.entityDisplayCacheService) {
        const map = await this.entityDisplayCacheService.getTeacherDisplayByIds([teacherId]);
        return map.get(teacherId)?.displayName;
      }
      const teacher = await this.teacherProfileMapper.findById(teacherId);
      return teacher?.displayName;
    } catch {
      return undefined;
    }
  }

  private async resolveClassDisplayName(classId?: string | null): Promise<string | undefined> {
    if (!classId) {
      return undefined;
    }
    try {
      if (this.entityDisplayCacheService) {
        const map = await this.entityDisplayCacheService.getClassDisplayByIds([classId]);
        return map.get(classId)?.className;
      }
      const groupClass = await this.classMapper.findById(classId);
      return groupClass?.name;
    } catch {
      return undefined;
    }
  }

  private async resolveStudentDisplay(
    studentProfileId?: string | null
  ): Promise<StudentDisplayInput | undefined> {
    if (!studentProfileId) {
      return undefined;
    }
    try {
      if (this.entityDisplayCacheService) {
        const map = await this.entityDisplayCacheService.getStudentDisplayByIds([studentProfileId]);
        const entry = map.get(studentProfileId);
        return entry ? { canonicalEnglishName: entry.canonicalEnglishName } : undefined;
      }
      const student = await this.studentProfileMapper.findById(studentProfileId);
      const name = student?.englishName || student?.nickname;
      return name ? { canonicalEnglishName: name } : undefined;
    } catch {
      return undefined;
    }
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

      const isGroupClass =
        Boolean(params.classId) ||
        params.mode === 'GROUP_4W' ||
        params.mode === 'GROUP_MAKEUP';
      const scheduleMode = mapScheduleMode(params.mode);
      const schedule = parseSlotSummaryToSchedule(
        params.slotSummary,
        params.firstLessonStartAtMs,
        params.scheduledCount
      );

      const teacher = await this.teacherProfileMapper.findById(params.teacherId);
      const [teacherName, className, student] = await Promise.all([
        teacher?.displayName
          ? Promise.resolve(teacher.displayName)
          : this.resolveTeacherDisplayName(params.teacherId),
        this.resolveClassDisplayName(params.classId),
        this.resolveStudentDisplay(params.studentProfileId),
      ]);

      if (teacher?.accountId) {
        primaryRecipients.add(teacher.accountId);
        const rendered = renderNotificationTemplate({
          templateKey: 'M3D_SCHEDULE_COMPLETED',
          businessView: 'TEACHER',
          isGroupClass,
          payload: {
            scheduleMode,
            student,
            className,
            teacherName,
            schedule,
            lessonCount: params.scheduledCount,
          },
        });
        items.push({
          recipientAccountId: teacher.accountId,
          businessView: 'TEACHER',
          controlledTag,
          cardSurface: surface,
          titleZh: rendered.titleZh,
          titleEn: rendered.titleEn,
          summaryZh: rendered.summaryZh,
          summaryEn: rendered.summaryEn,
          bodyZh: rendered.bodyZh,
          bodyEn: rendered.bodyEn,
          actionLabelZh: rendered.actionLabelZh,
          actionLabelEn: rendered.actionLabelEn,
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
            const rendered = renderNotificationTemplate({
              templateKey: 'M3D_CROSS_GROUP_NOTICE',
              businessView: 'MONITOR',
              isGroupClass,
              payload: {
                scheduleMode,
                student,
                className,
                teacherName,
                requesterMonitorName: params.actorName || undefined,
                schedule,
                lessonCount: params.scheduledCount,
              },
            });
            items.push({
              recipientAccountId: monitor.accountId,
              businessView: 'MONITOR',
              controlledTag: 'SCHEDULE_CONFLICT',
              cardSurface: 'NEUTRAL',
              titleZh: rendered.titleZh,
              titleEn: rendered.titleEn,
              summaryZh: rendered.summaryZh,
              summaryEn: rendered.summaryEn,
              bodyZh: rendered.bodyZh,
              bodyEn: rendered.bodyEn,
              actionLabelZh: rendered.actionLabelZh,
              actionLabelEn: rendered.actionLabelEn,
              targetEntityType: 'SCHEDULE_BATCH',
              targetEntityId: params.batchId,
              dedupKey: `${batchDedupKey}:CROSS_GROUP_NOTICE`,
              sendEmail: false,
            });
          } else {
            const rendered = renderNotificationTemplate({
              templateKey: 'M3D_SCHEDULE_COMPLETED',
              businessView: 'MONITOR',
              isGroupClass,
              payload: {
                scheduleMode,
                student,
                className,
                teacherName,
                schedule,
                lessonCount: params.scheduledCount,
              },
            });
            items.push({
              recipientAccountId: monitor.accountId,
              businessView: 'MONITOR',
              controlledTag,
              cardSurface: surface,
              titleZh: rendered.titleZh,
              titleEn: rendered.titleEn,
              summaryZh: rendered.summaryZh,
              summaryEn: rendered.summaryEn,
              bodyZh: rendered.bodyZh,
              bodyEn: rendered.bodyEn,
              actionLabelZh: rendered.actionLabelZh,
              actionLabelEn: rendered.actionLabelEn,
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
          for (const memberStudent of studentsById.values()) {
            if (memberStudent.accountId) {
              parentAccountIds.add(memberStudent.accountId);
            }
          }
          const renderedMakeup = renderNotificationTemplate({
            templateKey: 'M3D_GROUP_MAKEUP_PARENT',
            businessView: 'PARENT',
            isGroupClass: true,
            payload: {
              className,
              teacherName,
              schedule,
              lessonCount: params.scheduledCount,
            },
          });
          for (const parentAccountId of parentAccountIds) {
            items.push({
              recipientAccountId: parentAccountId,
              businessView: 'PARENT',
              controlledTag: 'LESSON_CHANGE',
              cardSurface: 'NEUTRAL',
              titleZh: renderedMakeup.titleZh,
              titleEn: renderedMakeup.titleEn,
              summaryZh: renderedMakeup.summaryZh,
              summaryEn: renderedMakeup.summaryEn,
              bodyZh: renderedMakeup.bodyZh,
              bodyEn: renderedMakeup.bodyEn,
              actionLabelZh: renderedMakeup.actionLabelZh,
              actionLabelEn: renderedMakeup.actionLabelEn,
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
          const orderIsGroup = Boolean(replacedOrder.classId) || isGroupClass;
          const orderClassName =
            replacedOrder.classId && replacedOrder.classId !== params.classId
              ? await this.resolveClassDisplayName(replacedOrder.classId)
              : className;
          const orderStudent =
            replacedOrder.studentProfileId &&
            replacedOrder.studentProfileId !== params.studentProfileId
              ? await this.resolveStudentDisplay(replacedOrder.studentProfileId)
              : student;

          if (replacedOrder.parentAccountId) {
            const rendered = renderNotificationTemplate({
              templateKey: 'M3D_RENEWAL_REPLACED',
              businessView: 'PARENT',
              isGroupClass: orderIsGroup,
              payload: {
                orderNo: replacedOrder.id,
                student: orderStudent,
                className: orderClassName,
                teacherName,
                newSchedule: schedule,
                lessonCount: params.scheduledCount,
              },
            });
            items.push({
              recipientAccountId: replacedOrder.parentAccountId,
              businessView: 'PARENT',
              controlledTag: 'RENEWAL_REMINDER',
              cardSurface: 'WARNING_YELLOW',
              titleZh: rendered.titleZh,
              titleEn: rendered.titleEn,
              summaryZh: rendered.summaryZh,
              summaryEn: rendered.summaryEn,
              bodyZh: rendered.bodyZh,
              bodyEn: rendered.bodyEn,
              actionLabelZh: rendered.actionLabelZh,
              actionLabelEn: rendered.actionLabelEn,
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
            const rendered = renderNotificationTemplate({
              templateKey: 'M3D_RENEWAL_REPLACED',
              businessView: 'MONITOR',
              isGroupClass: orderIsGroup,
              payload: {
                orderNo: replacedOrder.id,
                student: orderStudent,
                className: orderClassName,
                teacherName,
                newSchedule: schedule,
                lessonCount: params.scheduledCount,
              },
            });
            items.push({
              recipientAccountId: replacedOrder.holderAccountId,
              businessView: 'MONITOR',
              controlledTag: 'RENEWAL_REMINDER',
              cardSurface: 'WARNING_YELLOW',
              titleZh: rendered.titleZh,
              titleEn: rendered.titleEn,
              summaryZh: rendered.summaryZh,
              summaryEn: rendered.summaryEn,
              bodyZh: rendered.bodyZh,
              bodyEn: rendered.bodyEn,
              actionLabelZh: rendered.actionLabelZh,
              actionLabelEn: rendered.actionLabelEn,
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
      const [studentsById, cachedStudents, className] = await Promise.all([
        uniqueStudentIds.length > 0
          ? this.studentProfileMapper.findByIds(uniqueStudentIds)
          : Promise.resolve(new Map()),
        uniqueStudentIds.length > 0 && this.entityDisplayCacheService
          ? this.entityDisplayCacheService.getStudentDisplayByIds(uniqueStudentIds)
          : Promise.resolve(new Map()),
        this.resolveClassDisplayName(params.classId),
      ]);

      const monitorStudentNames: string[] = [];
      const monitorSlots: Array<{ lessonDate: string; startAt: string }> = [];
      const parentConflictsMap = new Map<
        string,
        Array<{
          studentName: string;
          conflictType: '1V1' | 'HOLD';
          lessonDate?: string;
          slotStartAt?: string;
        }>
      >();

      for (const conflict of params.conflicts) {
        const student = studentsById.get(conflict.studentProfileId);
        const cachedStudent = cachedStudents.get(conflict.studentProfileId);
        const studentName =
          cachedStudent?.canonicalEnglishName ||
          student?.englishName ||
          student?.nickname ||
          '';
        if (studentName && !monitorStudentNames.includes(studentName)) {
          monitorStudentNames.push(studentName);
        }
        if (conflict.lessonDate && conflict.slotStartAt) {
          monitorSlots.push({
            lessonDate: conflict.lessonDate,
            startAt: conflict.slotStartAt,
          });
        }

        if (student?.accountId) {
          const existing = parentConflictsMap.get(student.accountId) ?? [];
          existing.push({
            studentName,
            conflictType: conflict.conflictType,
            lessonDate: conflict.lessonDate,
            slotStartAt: conflict.slotStartAt,
          });
          parentConflictsMap.set(student.accountId, existing);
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
      const monitorDedupKey = `SCHEDULE_CONFLICT:${params.classId}:${params.batchId}`;

      if (monitorRecipients.size > 0) {
        const monitorRendered = renderNotificationTemplate({
          templateKey: 'M3D_SCHEDULE_CONFLICT_MONITOR',
          businessView: 'MONITOR',
          isGroupClass: true,
          payload: {
            className,
            student:
              monitorStudentNames.length > 0
                ? { canonicalEnglishName: monitorStudentNames.join(', ') }
                : undefined,
            schedule:
              monitorSlots.length > 0
                ? { mode: 'SINGLE_OR_FEW', slots: monitorSlots }
                : undefined,
            conflictType: mapConflictType(params.conflicts[0]?.conflictType ?? '1V1'),
          },
        });

        for (const recipient of monitorRecipients.values()) {
          items.push({
            recipientAccountId: recipient.accountId,
            businessView: recipient.businessView,
            controlledTag: 'SCHEDULE_CONFLICT',
            cardSurface: monitorSurface,
            titleZh: monitorRendered.titleZh,
            titleEn: monitorRendered.titleEn,
            summaryZh: monitorRendered.summaryZh,
            summaryEn: monitorRendered.summaryEn,
            bodyZh: monitorRendered.bodyZh,
            bodyEn: monitorRendered.bodyEn,
            actionLabelZh: monitorRendered.actionLabelZh,
            actionLabelEn: monitorRendered.actionLabelEn,
            targetEntityType: 'SCHEDULE_BATCH',
            targetEntityId: params.batchId,
            dedupKey: monitorDedupKey,
            sendEmail: false,
          });
        }
      }

      const parentDedupKey = `SCHEDULE_CONFLICT_PARENT:${params.classId}:${params.batchId}`;
      for (const [parentAccountId, parentConflicts] of parentConflictsMap.entries()) {
        const ownStudentNames = Array.from(
          new Set(parentConflicts.map((c) => c.studentName).filter(Boolean))
        );
        const ownSlots = parentConflicts
          .filter((c): c is { studentName: string; conflictType: '1V1' | 'HOLD'; lessonDate: string; slotStartAt: string } =>
            Boolean(c.lessonDate && c.slotStartAt)
          )
          .map((c) => ({ lessonDate: c.lessonDate, startAt: c.slotStartAt }));
        const parentRendered = renderNotificationTemplate({
          templateKey: 'M3D_SCHEDULE_CONFLICT_PARENT',
          businessView: 'PARENT',
          isGroupClass: true,
          payload: {
            className,
            student:
              ownStudentNames.length > 0
                ? { canonicalEnglishName: ownStudentNames.join(', ') }
                : undefined,
            schedule:
              ownSlots.length > 0 ? { mode: 'SINGLE_OR_FEW', slots: ownSlots } : undefined,
            conflictType: mapConflictType(parentConflicts[0]?.conflictType ?? '1V1'),
          },
        });
        items.push({
          recipientAccountId: parentAccountId,
          businessView: 'PARENT',
          controlledTag: 'SCHEDULE_CONFLICT',
          cardSurface: 'NEUTRAL',
          titleZh: parentRendered.titleZh,
          titleEn: parentRendered.titleEn,
          summaryZh: parentRendered.summaryZh,
          summaryEn: parentRendered.summaryEn,
          bodyZh: parentRendered.bodyZh,
          bodyEn: parentRendered.bodyEn,
          actionLabelZh: parentRendered.actionLabelZh,
          actionLabelEn: parentRendered.actionLabelEn,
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
      const dedupKey = `TIMESLOT_UNSCHEDULED:${params.timeslotId}:${params.lessonDate ?? 'NONE'}:${params.slotStartAt ?? 'NONE'}`;
      const isGroupClass = params.slotKind === 'GROUP' || Boolean(params.classId);
      const [className, student] = await Promise.all([
        this.resolveClassDisplayName(params.classId),
        this.resolveStudentDisplay(params.studentProfileId),
      ]);
      const schedule: ScheduleDisplayInput | undefined =
        params.lessonDate && params.slotStartAt
          ? {
              mode: 'SINGLE_OR_FEW',
              slots: [{ lessonDate: params.lessonDate, startAt: params.slotStartAt }],
            }
          : undefined;

      const items: NotificationDispatchItem[] = Array.from(recipients.values()).map(
        (recipient) => {
          const rendered = renderNotificationTemplate({
            templateKey: 'M3D_TIMESLOT_UNSCHEDULED',
            businessView: recipient.businessView,
            isGroupClass,
            payload: {
              student,
              className,
              schedule,
              subCancelled: Boolean(params.cancelledTicketId),
            },
          });
          return {
            recipientAccountId: recipient.accountId,
            businessView: recipient.businessView,
            controlledTag,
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
            targetEntityId: params.timeslotId,
            dedupKey,
            sendEmail: false,
          };
        }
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

  async notifyBatchUnscheduled(params: {
    batchId: string;
    batchMode: string;
    teacherId: string;
    studentProfileId: string | null;
    classId: string | null;
    actorAccountId: string;
    actorName: string | null;
    crossGroup: boolean;
    targetMonitorProfileId: string | null;
    undoneCount: number;
    skippedCount: number;
    undoneSlots: Array<{ lessonDate: string; slotStartAt: string; slotEndAt: string }>;
    hadUnder3h: boolean;
    firstLessonStartAtMs: number | null;
  }): Promise<void> {
    try {
      if (!this.notificationCenterService.isReady()) {
        this.logger.error(
          '[scheduling-notification] notification center is not ready; skipping batch undo dispatch',
          params.batchId
        );
        return;
      }

      if (params.undoneCount <= 0) {
        return;
      }

      const items: NotificationDispatchItem[] = [];
      const primaryRecipients = new Set<string>();
      const batchDedupKey = `SCHEDULING_BATCH_UNDO:${params.batchId}`;
      const isGroupClass =
        Boolean(params.classId) ||
        params.batchMode === 'GROUP_4W' ||
        params.batchMode === 'GROUP_MAKEUP';
      const scheduleMode = mapScheduleMode(params.batchMode);
      const schedule: ScheduleDisplayInput | undefined =
        params.undoneSlots.length > 0
          ? {
              mode: 'SINGLE_OR_FEW',
              slots: params.undoneSlots.map((slot) => ({
                lessonDate: slot.lessonDate,
                startAt: slot.slotStartAt,
                endAt: slot.slotEndAt,
              })),
              totalLessons: params.undoneCount,
            }
          : parseSlotSummaryToSchedule(null, params.firstLessonStartAtMs, params.undoneCount);

      const teacherSurface: CardSurface = params.hadUnder3h
        ? 'URGENT_RED'
        : resolveTimeWindowCardSurface(params.firstLessonStartAtMs);

      const [teacher, className, studentDisplay, studentProfile] = await Promise.all([
        this.teacherProfileMapper.findById(params.teacherId),
        this.resolveClassDisplayName(params.classId),
        this.resolveStudentDisplay(params.studentProfileId),
        !isGroupClass && params.studentProfileId
          ? this.studentProfileMapper.findById(params.studentProfileId)
          : Promise.resolve(null),
      ]);
      const teacherName =
        teacher?.displayName ?? (await this.resolveTeacherDisplayName(params.teacherId));

      if (teacher?.accountId && teacher.accountId !== params.actorAccountId) {
        primaryRecipients.add(teacher.accountId);
        const rendered = renderNotificationTemplate({
          templateKey: 'M3D_BATCH_UNSCHEDULED',
          businessView: 'TEACHER',
          isGroupClass,
          payload: {
            scheduleMode,
            student: studentDisplay,
            className,
            teacherName,
            schedule,
            lessonCount: params.undoneCount,
          },
        });
        items.push({
          recipientAccountId: teacher.accountId,
          businessView: 'TEACHER',
          controlledTag: 'LESSON_CHANGE',
          cardSurface: teacherSurface,
          titleZh: rendered.titleZh,
          titleEn: rendered.titleEn,
          summaryZh: rendered.summaryZh,
          summaryEn: rendered.summaryEn,
          bodyZh: rendered.bodyZh,
          bodyEn: rendered.bodyEn,
          actionLabelZh: rendered.actionLabelZh,
          actionLabelEn: rendered.actionLabelEn,
          targetEntityType: 'SCHEDULE_BATCH',
          targetEntityId: params.batchId,
          dedupKey: batchDedupKey,
          sendEmail: true,
        });
      }

      if (isGroupClass && params.classId) {
        const activeMembers = await this.classStudentMapper.listByClassId(params.classId, [
          'ACTIVE',
        ]);
        const studentIds = activeMembers.map((member) => member.studentProfileId);
        if (studentIds.length > 0) {
          const studentsById = await this.studentProfileMapper.findByIds(studentIds);
          const parentAccountIds = new Set<string>();
          for (const memberStudent of studentsById.values()) {
            if (
              memberStudent.accountId &&
              memberStudent.accountId !== params.actorAccountId &&
              !primaryRecipients.has(memberStudent.accountId)
            ) {
              parentAccountIds.add(memberStudent.accountId);
            }
          }
          const renderedParent = renderNotificationTemplate({
            templateKey: 'M3D_BATCH_UNSCHEDULED',
            businessView: 'PARENT',
            isGroupClass: true,
            payload: {
              scheduleMode,
              className,
              teacherName,
              schedule,
              lessonCount: params.undoneCount,
            },
          });
          for (const parentAccountId of parentAccountIds) {
            primaryRecipients.add(parentAccountId);
            items.push({
              recipientAccountId: parentAccountId,
              businessView: 'PARENT',
              controlledTag: 'LESSON_CHANGE',
              cardSurface: 'NEUTRAL',
              titleZh: renderedParent.titleZh,
              titleEn: renderedParent.titleEn,
              summaryZh: renderedParent.summaryZh,
              summaryEn: renderedParent.summaryEn,
              bodyZh: renderedParent.bodyZh,
              bodyEn: renderedParent.bodyEn,
              actionLabelZh: renderedParent.actionLabelZh,
              actionLabelEn: renderedParent.actionLabelEn,
              targetEntityType: 'SCHEDULE_BATCH',
              targetEntityId: params.batchId,
              dedupKey: `${batchDedupKey}:PARENT`,
              sendEmail: false,
            });
          }
        }
      } else if (
        studentProfile?.accountId &&
        studentProfile.accountId !== params.actorAccountId &&
        !primaryRecipients.has(studentProfile.accountId)
      ) {
        primaryRecipients.add(studentProfile.accountId);
        const renderedParent = renderNotificationTemplate({
          templateKey: 'M3D_BATCH_UNSCHEDULED',
          businessView: 'PARENT',
          isGroupClass: false,
          payload: {
            scheduleMode,
            student: studentDisplay,
            teacherName,
            schedule,
            lessonCount: params.undoneCount,
          },
        });
        items.push({
          recipientAccountId: studentProfile.accountId,
          businessView: 'PARENT',
          controlledTag: 'LESSON_CHANGE',
          cardSurface: 'NEUTRAL',
          titleZh: renderedParent.titleZh,
          titleEn: renderedParent.titleEn,
          summaryZh: renderedParent.summaryZh,
          summaryEn: renderedParent.summaryEn,
          bodyZh: renderedParent.bodyZh,
          bodyEn: renderedParent.bodyEn,
          actionLabelZh: renderedParent.actionLabelZh,
          actionLabelEn: renderedParent.actionLabelEn,
          targetEntityType: 'SCHEDULE_BATCH',
          targetEntityId: params.batchId,
          dedupKey: `${batchDedupKey}:PARENT`,
          sendEmail: false,
        });
      }

      if (params.crossGroup && params.targetMonitorProfileId) {
        const monitor = await this.monitorProfileMapper.findById(params.targetMonitorProfileId);
        if (
          monitor?.accountId &&
          monitor.accountId !== params.actorAccountId &&
          !primaryRecipients.has(monitor.accountId)
        ) {
          primaryRecipients.add(monitor.accountId);
          const renderedMonitor = renderNotificationTemplate({
            templateKey: 'M3D_BATCH_UNSCHEDULED',
            businessView: 'MONITOR',
            isGroupClass,
            payload: {
              scheduleMode,
              student: studentDisplay,
              className,
              teacherName,
              requesterMonitorName: params.actorName || undefined,
              schedule,
              lessonCount: params.undoneCount,
            },
          });
          items.push({
            recipientAccountId: monitor.accountId,
            businessView: 'MONITOR',
            controlledTag: 'LESSON_CHANGE',
            cardSurface: 'NEUTRAL',
            titleZh: renderedMonitor.titleZh,
            titleEn: renderedMonitor.titleEn,
            summaryZh: renderedMonitor.summaryZh,
            summaryEn: renderedMonitor.summaryEn,
            bodyZh: renderedMonitor.bodyZh,
            bodyEn: renderedMonitor.bodyEn,
            actionLabelZh: renderedMonitor.actionLabelZh,
            actionLabelEn: renderedMonitor.actionLabelEn,
            targetEntityType: 'SCHEDULE_BATCH',
            targetEntityId: params.batchId,
            dedupKey: `${batchDedupKey}:CROSS_GROUP_NOTICE`,
            sendEmail: false,
          });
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
        '[scheduling-notification] failed to dispatch batch undo notification',
        error
      );
    }
  }
}
