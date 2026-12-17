/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { ClassMapper } from '../../db/ClassMapper.js';
import { ClassStudentMapper } from '../../db/ClassStudentMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { SubstitutionTicketMapper } from '../../db/SubstitutionTicketMapper.js';
import type { SubstitutionTicketRecord } from '../../db/SubstitutionTicketMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type {
  ClassStudentRecord,
  GroupClassRecord,
} from '../../types/classCourseware.types.js';
import {
  ClassDissolveResult,
  ClassLifecycleGuardPort,
  DissolveGroupClassInput,
  DissolveGroupClassSchema,
  FailClosedClassLifecycleGuardStub,
} from '../classes/classes.types.js';
import type {
  CardSurface,
  M4NotificationPort,
  NotificationDispatchItem,
  PreparedDispatchHandle,
} from '../notification/notification.types.js';
import { CreditDeductionService } from '../orders/CreditDeductionService.js';
import type {
  AdminAccountPort,
  CreditDeductionRecord,
  TimeslotRecord,
} from '../orders/orders.types.js';
import type { ScheduleHoldPort } from '../orders/ScheduleHoldPort.js';
import { ScheduleHoldService } from '../scheduling/ScheduleHoldService.js';
import { EntityDisplayCacheService } from '../shared/EntityDisplayCacheService.js';
import {
  renderNotificationTemplate,
  type ScheduleDisplayInput,
} from '../notification/templates/index.js';

export interface ClassDissolveWorkflowDeps {
  db?: DatabaseService;
  classMapper?: ClassMapper;
  classStudentMapper?: ClassStudentMapper;
  courseOrderMapper?: CourseOrderMapper;
  timeslotMapper?: TimeslotMapper;
  substitutionTicketMapper?: SubstitutionTicketMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  studentProfileMapper?: StudentProfileMapper;
  auditLogMapper?: AuditLogMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  classLifecycleGuardPort?: ClassLifecycleGuardPort;
  scheduleHoldPort?: ScheduleHoldPort;
  creditDeductionService?: CreditDeductionService;
  adminAccountPort?: AdminAccountPort;
  m4NotificationPort?: M4NotificationPort;
  entityDisplayCacheService?: EntityDisplayCacheService;
  now?: () => number;
}

/** Maximum started-lesson IDs embedded in the dissolve guard error details. */
const STARTED_LESSON_ID_LIMIT = 20;
const URGENT_DISSOLVE_WINDOW_MS = 3 * 60 * 60 * 1000;
const WARNING_DISSOLVE_WINDOW_MS = 24 * 60 * 60 * 1000;

function resolveDissolveCardSurface(
  scheduledBefore: TimeslotRecord[],
  nowMs: number
): CardSurface {
  let earliestStartMs: number | null = null;
  for (const timeslot of scheduledBefore) {
    const startMs = timeslot.lessonStartAt?.getTime();
    if (typeof startMs !== 'number' || Number.isNaN(startMs)) {
      continue;
    }
    if (earliestStartMs === null || startMs < earliestStartMs) {
      earliestStartMs = startMs;
    }
  }
  if (earliestStartMs === null) {
    return 'NEUTRAL';
  }
  const diffMs = earliestStartMs - nowMs;
  if (diffMs < URGENT_DISSOLVE_WINDOW_MS) {
    return 'URGENT_RED';
  }
  if (diffMs < WARNING_DISSOLVE_WINDOW_MS) {
    return 'WARNING_YELLOW';
  }
  return 'NEUTRAL';
}

/**
 * L5 Workflow orchestrating atomic early dissolution of an M1C group class:
 * checks fail-closed lifecycle guard, locks class, transitions `ACTIVE -> DISSOLVED_EARLY`,
 * archives active student memberships (`CLASS_ARCHIVED_READONLY`), cancels `PENDING_CONFIRM`
 * group orders and releases their `G-HOLD` occupancies, voids uncompleted group timeslots via
 * `CreditDeductionService.deductForGroupDissolve` (preserving `PAID` order status), cancels
 * active substitution tickets, enqueues post-commit M4 notifications, and appends audit logs.
 */
export class ClassDissolveWorkflow {
  private readonly db?: DatabaseService;
  private readonly classMapper: ClassMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly substitutionTicketMapper: SubstitutionTicketMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly classLifecycleGuardPort: ClassLifecycleGuardPort;
  private readonly scheduleHoldPort: ScheduleHoldPort;
  private readonly creditDeductionService: CreditDeductionService;
  private readonly adminAccountPort?: AdminAccountPort;
  private readonly m4NotificationPort?: M4NotificationPort;
  private readonly entityDisplayCacheService?: EntityDisplayCacheService;
  private readonly now: () => number;

  constructor(deps: ClassDissolveWorkflowDeps = {}) {
    this.db = deps.db;
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(deps.db);
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.substitutionTicketMapper =
      deps.substitutionTicketMapper ?? new SubstitutionTicketMapper(deps.db);
    this.monitorProfileMapper =
      deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.teacherProfileMapper =
      deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.studentProfileMapper =
      deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.entityStateLogMapper =
      deps.entityStateLogMapper ?? new EntityStateLogMapper(deps.db);
    this.classLifecycleGuardPort =
      deps.classLifecycleGuardPort ?? new FailClosedClassLifecycleGuardStub();
    this.scheduleHoldPort = deps.scheduleHoldPort ?? new ScheduleHoldService({ db: deps.db });
    this.creditDeductionService =
      deps.creditDeductionService ?? new CreditDeductionService({ db: deps.db });
    this.adminAccountPort = deps.adminAccountPort;
    this.m4NotificationPort = deps.m4NotificationPort;
    this.entityDisplayCacheService = deps.entityDisplayCacheService;
    this.now = deps.now ?? Date.now;
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Executes atomic early dissolution of an ACTIVE group class.
   */
  async dissolveEarly(
    actorAccountId: string,
    classId: string,
    input: DissolveGroupClassInput,
    traceId?: string
  ): Promise<ClassDissolveResult> {
    const parsed = DissolveGroupClassSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    if (!this.classLifecycleGuardPort.isReady()) {
      throw new ApiError('Class lifecycle guard is not ready', 503, 'GUARD_NOT_READY');
    }

    const data = parsed.data;

    const txResult = await this.runTx(async (client) => {
      const existing = await this.classMapper.findByIdForUpdate(classId, client);
      if (!existing) {
        throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
      }

      if (existing.status !== 'ACTIVE') {
        throw new ApiError(
          'Only ACTIVE classes can be dissolved early',
          409,
          'CLASS_NOT_ACTIVE'
        );
      }

      // Fail-closed guard: early dissolution must never wipe lessons that already started
      // but have not settled. Checked after the row lock and before any write.
      const startedLessonCount = await this.timeslotMapper.countStartedUnsettledByClass(
        classId,
        client
      );
      if (startedLessonCount > 0) {
        const timeslotIds = await this.timeslotMapper.listStartedScheduledIdsByClass(
          classId,
          STARTED_LESSON_ID_LIMIT,
          client
        );
        throw new ApiError(
          'Cannot dissolve class early while started lessons remain unsettled',
          409,
          'CLASS_DISSOLVE_HAS_STARTED_LESSONS',
          { startedLessonCount, timeslotIds }
        );
      }

      // Snapshot remaining scheduled lessons before deduction cancels them; the class row
      // FOR UPDATE lock above serializes concurrent scheduling.
      const scheduledBefore = await this.timeslotMapper.listScheduledByClass(classId, client);

      const dissolved = await this.classMapper.markDissolvedEarly(classId, data, client);
      if (!dissolved) {
        throw new ApiError('Failed to dissolve class early', 409, 'CLASS_NOT_ACTIVE');
      }

      const archivedMembers = await this.classStudentMapper.archiveActiveMembersByClass(
        classId,
        actorAccountId,
        client
      );

      const cancelledPendingOrders = await this.courseOrderMapper.cancelPendingGroupByClass(
        classId,
        'CLASS_DISSOLVE',
        client
      );
      let releasedHoldCount = 0;
      for (const order of cancelledPendingOrders) {
        releasedHoldCount += await this.scheduleHoldPort.releaseHolds(
          client,
          order.id,
          'CLASS_DISSOLVE'
        );
      }

      const deduction = await this.creditDeductionService.deductForGroupDissolve(client, {
        classId,
        sourceTag:
          data.dissolveDisposition === 'TRANSFER_NEW_CLASS'
            ? 'DISSOLVE_CARRYOVER'
            : 'DISSOLVE_REFUND',
        financeRemark: data.dissolveRemark,
        operatorAccountId: actorAccountId,
        traceId,
      });

      await this.classLifecycleGuardPort.assertCanArchiveOrDissolve(classId, client);

      const activeTickets =
        await this.substitutionTicketMapper.listActiveByClassForUpdate(classId, client);
      const cancelledTickets: SubstitutionTicketRecord[] = [];
      const cancelledSubstitutionTicketIds: string[] = [];
      for (const ticket of activeTickets) {
        await this.substitutionTicketMapper.markCancelled(
          {
            id: ticket.id,
            cancelCode: 'CLASS_DISSOLVED',
            cancelReason: 'Class dissolved early',
            handledBy: actorAccountId,
          },
          client
        );
        cancelledTickets.push(ticket);
        cancelledSubstitutionTicketIds.push(ticket.id);
      }

      let dispatchHandle: PreparedDispatchHandle | null = null;
      if (this.m4NotificationPort?.isReady()) {
        const nowMs = this.now();
        const anchorMs = dissolved.dissolvedAt?.getTime() ?? nowMs;
        const items = await this.buildDissolveNotificationItems({
          actorAccountId,
          classId,
          existing,
          dissolved,
          archivedMembers,
          cancelledTickets,
          scheduledBefore,
          deduction,
          nowMs,
          anchorMs,
          client,
        });
        if (items.length > 0) {
          dispatchHandle = await this.m4NotificationPort.enqueueInTx(client, items);
        }
      }

      const cancelledPendingOrderIds = cancelledPendingOrders.map((o) => o.id);

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1C_CLASS',
          action: 'DISSOLVE_CLASS_EARLY',
          targetType: 'CLASS',
          targetId: classId,
          beforeState: { status: existing.status },
          afterState: {
            status: dissolved.status,
            dissolveReason: dissolved.dissolveReason,
            dissolveDisposition: dissolved.dissolveDisposition,
            dissolveRemark: dissolved.dissolveRemark,
            archivedMemberCount: archivedMembers.length,
            cancelledPendingOrderIds,
            cancelledSubstitutionTicketIds,
            cancelledSubstitutionTicketCount: cancelledSubstitutionTicketIds.length,
            releasedHoldCount,
            deductionId: deduction?.id ?? null,
            futureScheduledCount: deduction?.futureScheduledCount ?? 0,
            unscheduledCount: deduction?.unscheduledCount ?? 0,
          },
          traceId: traceId ?? null,
        },
        client
      );

      await this.entityStateLogMapper.append(
        {
          entityType: 'CLASS',
          entityId: classId,
          fromStatus: existing.status,
          toStatus: dissolved.status,
          actorAccountId,
          reason: 'CLASS_DISSOLVE_EARLY',
          contextJson: { triggerSource: 'CLASS_DISSOLVE_EARLY' },
          traceId: traceId ?? null,
        },
        client
      );

      return {
        result: {
          groupClass: dissolved,
          archivedMembers,
          cancelledPendingOrderIds,
          cancelledSubstitutionTicketIds,
          releasedHoldCount,
          deductionId: deduction?.id ?? null,
          futureScheduledCount: deduction?.futureScheduledCount ?? 0,
          unscheduledCount: deduction?.unscheduledCount ?? 0,
        } satisfies ClassDissolveResult,
        dispatchHandle,
      };
    });

    if (txResult.dispatchHandle && this.m4NotificationPort) {
      await this.m4NotificationPort.flushPostCommit(txResult.dispatchHandle);
    }

    return txResult.result;
  }

  private async buildDissolveNotificationItems(params: {
    actorAccountId: string;
    classId: string;
    existing: GroupClassRecord;
    dissolved: GroupClassRecord;
    archivedMembers: ClassStudentRecord[];
    cancelledTickets: SubstitutionTicketRecord[];
    scheduledBefore: TimeslotRecord[];
    deduction: CreditDeductionRecord | null;
    nowMs: number;
    anchorMs: number;
    client: PoolClient;
  }): Promise<NotificationDispatchItem[]> {
    const {
      actorAccountId,
      classId,
      existing,
      dissolved,
      archivedMembers,
      cancelledTickets,
      scheduledBefore,
      deduction,
      nowMs,
      anchorMs,
      client,
    } = params;

    const className = dissolved.name || existing.name || classId;
    const disposition = dissolved.dissolveDisposition ?? '';
    const totalLessons = deduction?.totalLessons ?? 0;
    const totalPoints = deduction?.totalPoints ?? 0;
    const futureScheduledCount = deduction?.futureScheduledCount ?? 0;
    const unscheduledCount = deduction?.unscheduledCount ?? 0;
    const cardSurface = resolveDissolveCardSurface(scheduledBefore, nowMs);

    const sortedScheduled = [...scheduledBefore].sort((a, b) => {
      const dateCmp = (a.lessonDate ?? '').localeCompare(b.lessonDate ?? '');
      return dateCmp !== 0
        ? dateCmp
        : (a.slotStartAt ?? '').localeCompare(b.slotStartAt ?? '');
    });
    const firstScheduled = sortedScheduled[0];
    const firstLessonDate = firstScheduled?.lessonDate ?? undefined;
    let originalSchedule: ScheduleDisplayInput | undefined;
    if (firstScheduled && firstLessonDate) {
      const dateParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(firstLessonDate.trim());
      const weekday = dateParts
        ? new Date(
            Date.UTC(Number(dateParts[1]), Number(dateParts[2]) - 1, Number(dateParts[3]))
          ).getUTCDay()
        : undefined;
      originalSchedule = {
        mode: 'WEEKLY_RECURRING',
        weekday,
        slotStartAt: firstScheduled.slotStartAt ?? undefined,
        slotEndAt: firstScheduled.slotEndAt ?? undefined,
        firstLessonDate,
        totalLessons: scheduledBefore.length,
      };
    }

    const items: NotificationDispatchItem[] = [];

    // Admin neutral card.
    if (this.adminAccountPort) {
      let adminAccountId: string | null = null;
      try {
        adminAccountId =
          await this.adminAccountPort.getPermanentMasterAdminAccountId(client);
      } catch {
        adminAccountId = null;
      }
      if (adminAccountId) {
        let monitorDisplayName = existing.monitorProfileId || classId;
        if (existing.monitorProfileId) {
          const cachedMonitor = this.entityDisplayCacheService
            ? (await this.entityDisplayCacheService.getMonitorDisplayByIds([
                existing.monitorProfileId,
              ])).get(existing.monitorProfileId)
            : undefined;
          if (cachedMonitor?.displayName?.trim()) {
            monitorDisplayName = cachedMonitor.displayName.trim();
          } else {
            const monitor = await this.monitorProfileMapper.findById(existing.monitorProfileId);
            if (monitor?.displayName?.trim()) {
              monitorDisplayName = monitor.displayName.trim();
            }
          }
        }
        const rendered = renderNotificationTemplate({
          templateKey: 'M1C_CLASS_DISSOLVED_ADMIN',
          businessView: 'ADMIN',
          isGroupClass: true,
          payload: {
            className,
            groupMasterName: monitorDisplayName,
            dissolveReason: disposition,
            voidedLessonCount: totalLessons,
            scheduledVoidedCount: futureScheduledCount,
            pendingVoidedCount: unscheduledCount,
            price: { totalPoints },
          },
        });
        items.push({
          recipientAccountId: adminAccountId,
          businessView: 'ADMIN',
          controlledTag: 'LESSON_CHANGE',
          cardSurface: 'NEUTRAL',
          titleZh: rendered.titleZh,
          titleEn: rendered.titleEn,
          summaryZh: rendered.summaryZh,
          summaryEn: rendered.summaryEn,
          bodyZh: rendered.bodyZh,
          bodyEn: rendered.bodyEn,
          actionLabelZh: rendered.actionLabelZh,
          actionLabelEn: rendered.actionLabelEn,
          actionTargetRoute: '/admin/classes',
          targetEntityType: 'CLASS',
          targetEntityId: classId,
          dedupKey: `CLASS_DISSOLVE_ADMIN:${classId}:${anchorMs}`,
          sendEmail: false,
        });
      }
    }

    // Assigned lead teacher.
    if (existing.teacherProfileId) {
      const leadTeacher = await this.teacherProfileMapper.findById(
        existing.teacherProfileId,
        client
      );
      const leadAccountId = leadTeacher?.accountId ?? null;
      if (leadAccountId && leadAccountId !== actorAccountId) {
        const rendered = renderNotificationTemplate({
          templateKey: 'M1C_CLASS_DISSOLVED_TEACHER',
          businessView: 'TEACHER',
          isGroupClass: true,
          payload: {
            className,
            schedule: originalSchedule,
            releasedLessonCount: scheduledBefore.length || futureScheduledCount,
            firstLessonDate,
          },
        });
        items.push({
          recipientAccountId: leadAccountId,
          businessView: 'TEACHER',
          controlledTag: 'LESSON_CHANGE',
          cardSurface,
          titleZh: rendered.titleZh,
          titleEn: rendered.titleEn,
          summaryZh: rendered.summaryZh,
          summaryEn: rendered.summaryEn,
          bodyZh: rendered.bodyZh,
          bodyEn: rendered.bodyEn,
          actionLabelZh: rendered.actionLabelZh,
          actionLabelEn: rendered.actionLabelEn,
          actionTargetRoute: '/teacher/classes',
          targetEntityType: 'CLASS',
          targetEntityId: classId,
          dedupKey: `CLASS_DISSOLVE_TEACHER:${classId}:${anchorMs}`,
          sendEmail: true,
        });
      }
    }

    // Assigned substitute teachers from cancelled ASSIGNED tickets (deduped per account).
    const substituteAccountCache = new Map<string, string | null>();
    const notifiedSubstituteAccounts = new Set<string>();
    for (const ticket of cancelledTickets) {
      if (ticket.status !== 'ASSIGNED' || !ticket.substituteTeacherId) {
        continue;
      }
      let substituteAccountId: string | null;
      if (substituteAccountCache.has(ticket.substituteTeacherId)) {
        substituteAccountId = substituteAccountCache.get(ticket.substituteTeacherId) ?? null;
      } else {
        const substitute = await this.teacherProfileMapper.findById(
          ticket.substituteTeacherId,
          client
        );
        substituteAccountId = substitute?.accountId ?? null;
        substituteAccountCache.set(ticket.substituteTeacherId, substituteAccountId);
      }
      if (
        !substituteAccountId ||
        substituteAccountId === actorAccountId ||
        notifiedSubstituteAccounts.has(substituteAccountId)
      ) {
        continue;
      }
      notifiedSubstituteAccounts.add(substituteAccountId);
      const rendered = renderNotificationTemplate({
        templateKey: 'M1C_CLASS_DISSOLVED_SUB',
        businessView: 'TEACHER',
        isGroupClass: true,
        payload: {
          className,
          schedule: originalSchedule,
          releasedLessonCount: scheduledBefore.length || futureScheduledCount,
          firstLessonDate,
        },
      });
      items.push({
        recipientAccountId: substituteAccountId,
        businessView: 'TEACHER',
        controlledTag: 'LESSON_CHANGE',
        cardSurface,
        titleZh: rendered.titleZh,
        titleEn: rendered.titleEn,
        summaryZh: rendered.summaryZh,
        summaryEn: rendered.summaryEn,
        bodyZh: rendered.bodyZh,
        bodyEn: rendered.bodyEn,
        actionLabelZh: rendered.actionLabelZh,
        actionLabelEn: rendered.actionLabelEn,
        actionTargetRoute: '/teacher/classes',
        targetEntityType: 'CLASS',
        targetEntityId: classId,
        dedupKey: `CLASS_DISSOLVE_SUB:${classId}:${anchorMs}`,
        sendEmail: true,
      });
    }

    // Bound-student parents only when the class had scheduled lessons and archived members.
    if (scheduledBefore.length > 0 && archivedMembers.length > 0) {
      const studentIds = Array.from(
        new Set(
          archivedMembers
            .map((member) => member.studentProfileId)
            .filter((id): id is string => Boolean(id))
        )
      );
      const profiles =
        studentIds.length > 0
          ? await this.studentProfileMapper.findByIds(studentIds, client)
          : new Map();
      const parentAccountIds = new Set<string>();
      for (const studentId of studentIds) {
        const accountId = profiles.get(studentId)?.accountId ?? null;
        if (accountId) {
          parentAccountIds.add(accountId);
        }
      }
      for (const parentAccountId of parentAccountIds) {
        const rendered = renderNotificationTemplate({
          templateKey: 'M1C_CLASS_DISSOLVED_PARENT',
          businessView: 'PARENT',
          isGroupClass: true,
          payload: {
            className,
            schedule: originalSchedule,
            cancelledLessonCount: scheduledBefore.length || futureScheduledCount,
          },
        });
        items.push({
          recipientAccountId: parentAccountId,
          businessView: 'PARENT',
          controlledTag: 'LESSON_CHANGE',
          cardSurface,
          titleZh: rendered.titleZh,
          titleEn: rendered.titleEn,
          summaryZh: rendered.summaryZh,
          summaryEn: rendered.summaryEn,
          bodyZh: rendered.bodyZh,
          bodyEn: rendered.bodyEn,
          actionLabelZh: rendered.actionLabelZh,
          actionLabelEn: rendered.actionLabelEn,
          actionTargetRoute: '/parent/schedule',
          targetEntityType: 'CLASS',
          targetEntityId: classId,
          dedupKey: `CLASS_DISSOLVE_PARENT:${classId}:${anchorMs}`,
          sendEmail: true,
        });
      }
    }

    return items;
  }
}
