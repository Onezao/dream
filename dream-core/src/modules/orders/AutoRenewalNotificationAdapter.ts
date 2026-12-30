/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService, executeTx as defaultExecuteTx } from '@topeetop/shared-core';
import { AdminAccountMapper } from '../../db/AdminAccountMapper.js';
import { ClassMapper } from '../../db/ClassMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { PriceTierMapper } from '../../db/PriceTierMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type {
  BusinessView,
  CardSurface,
  M4NotificationPort,
  NotificationDispatchItem,
} from '../notification/notification.types.js';
import {
  renderNotificationTemplate,
  type M2aRenewalPayload,
  type NotificationTemplateKey,
  type PriceDisplayInput,
  type ScheduleDisplayInput,
  type StudentDisplayInput,
} from '../notification/templates/index.js';
import { EntityDisplayCacheService } from '../shared/EntityDisplayCacheService.js';
import type {
  AutoRenewalNotificationEvent,
  AutoRenewalNotificationPort,
  CourseOrderRecord,
  TimeslotRecord,
} from './orders.types.js';

export interface TrialHolderReminderTelemetryEvent {
  event: 'pre_schedule_reminder.trial_holder_dispatched';
  orderId: string | null;
  holderAccountId: string | null;
  kind: 'ONE_ON_ONE' | 'GROUP';
  businessView: BusinessView;
}

export interface AutoRenewalNotificationAdapterDeps {
  db?: DatabaseService;
  notificationCenterService: M4NotificationPort;
  courseOrderMapper?: CourseOrderMapper;
  studentProfileMapper?: StudentProfileMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  classMapper?: ClassMapper;
  timeslotMapper?: TimeslotMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  adminAccountMapper?: AdminAccountMapper;
  priceTierMapper?: PriceTierMapper;
  entityDisplayCacheService?: EntityDisplayCacheService;
  onTelemetryEvent?: (event: TrialHolderReminderTelemetryEvent) => void;
  logger?: Pick<Console, 'error'>;
}

interface Recipient {
  accountId: string;
  businessView: BusinessView;
  sendEmail: boolean;
}

const UTC8_OFFSET_MS = 8 * 3_600_000;

function formatUtc8DateTime(date: Date | null | undefined): string | undefined {
  if (!date || Number.isNaN(date.getTime())) {
    return undefined;
  }
  return new Date(date.getTime() + UTC8_OFFSET_MS)
    .toISOString()
    .slice(0, 16)
    .replace('T', ' ');
}

function buildScheduleFromTimeslots(
  timeslots: TimeslotRecord[],
  orderTotalLessons?: number | null
): ScheduleDisplayInput | undefined {
  const dated = timeslots
    .filter((ts) => Boolean(ts.lessonDate && ts.slotStartAt))
    .sort((a, b) => {
      const dateCmp = (a.lessonDate ?? '').localeCompare(b.lessonDate ?? '');
      return dateCmp !== 0
        ? dateCmp
        : (a.slotStartAt ?? '').localeCompare(b.slotStartAt ?? '');
    });
  if (dated.length === 0) {
    return undefined;
  }
  const first = dated[0];
  const getWeekday = (isoDate: string): number | undefined => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
    if (!match) {
      return undefined;
    }
    return new Date(
      Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    ).getUTCDay();
  };
  const firstWeekday = first.lessonDate ? getWeekday(first.lessonDate) : undefined;
  const allSameSlot =
    dated.length >= 2 &&
    firstWeekday !== undefined &&
    dated.every(
      (ts) =>
        ts.slotStartAt === first.slotStartAt &&
        ts.slotEndAt === first.slotEndAt &&
        typeof ts.lessonDate === 'string' &&
        getWeekday(ts.lessonDate) === firstWeekday
    );
  if (allSameSlot) {
    return {
      mode: 'WEEKLY_RECURRING',
      weekday: firstWeekday,
      slotStartAt: first.slotStartAt ?? undefined,
      slotEndAt: first.slotEndAt ?? undefined,
      firstLessonDate: first.lessonDate ?? undefined,
      totalLessons: orderTotalLessons ?? dated.length,
    };
  }
  if (dated.length <= 3) {
    return {
      mode: 'SINGLE_OR_FEW',
      slots: dated.map((ts) => ({
        lessonDate: ts.lessonDate as string,
        startAt: ts.slotStartAt as string,
        endAt: ts.slotEndAt ?? undefined,
      })),
    };
  }
  return {
    mode: 'IRREGULAR_MULTI',
    slots: dated.map((ts) => ({
      lessonDate: ts.lessonDate as string,
      startAt: ts.slotStartAt as string,
      endAt: ts.slotEndAt ?? undefined,
    })),
    firstLessonDate: first.lessonDate ?? undefined,
    lastLessonDate: dated[dated.length - 1].lessonDate ?? undefined,
    totalLessons: orderTotalLessons ?? dated.length,
  };
}

function resolveTemplateKey(
  type: AutoRenewalNotificationEvent['type'],
  isTrialNoParentReminder = false
): NotificationTemplateKey {
  switch (type) {
    case 'FIRST_BILL':
      return 'M2A_RENEWAL_FIRST_BILL';
    case 'ZERO_FREE_WEEKS':
      return 'M2A_ZERO_FREE_WEEKS';
    case 'T24H_REMINDER':
      return 'M2A_T24H_REMINDER';
    case 'GROUP_T48H_REMINDER':
      return 'M2A_GROUP_T48H_REMINDER';
    case 'PROOF_PENDING_URGENT':
      return 'M2A_PROOF_PENDING_URGENT';
    case 'OVERDUE_RELEASED':
      return 'M2A_OVERDUE_RELEASED';
    case 'SKIPPED_RESIGNATION':
      return 'M2A_SKIPPED_RESIGNATION';
    case 'SKIPPED_HANDOVER_FROZEN':
      return 'M2A_SKIPPED_HANDOVER_FROZEN';
    case 'SKIPPED_NO_EFFECTIVE_TIER':
      return 'M2A_SKIPPED_NO_EFFECTIVE_TIER';
    case 'SKIPPED_TRIAL_LIMIT':
      return 'M2A_SKIPPED_TRIAL_LIMIT';
    case 'GROUP_RENEWAL_PAUSED':
      return 'M2A_GROUP_RENEWAL_PAUSED';
    case 'RENEWAL_UPDATED':
      return 'M2A_RENEWAL_UPDATED';
    case 'PARENT_REQUEST':
      return 'M2A_PARENT_REQUEST';
    case 'PARTIAL_WEEKS_SKIPPED':
      return 'M2A_PARTIAL_WEEKS_SKIPPED';
    case 'PARENT_PROOF_UPLOADED':
      return 'M2A_PARENT_PROOF_UPLOADED';
    case 'PARENT_DECLINED':
      return 'M2A_PARENT_DECLINED';
    case 'PROOF_REJECTED':
      return 'M2A_PROOF_REJECTED';
    case 'PRE_SCHEDULE_CREATED':
      return 'M4B_PRE_SCHEDULE_CREATED';
    case 'PRE_SCHEDULE_REMINDER':
      return isTrialNoParentReminder
        ? 'M4B_PRE_SCHEDULE_TRIAL_HOLDER_REMINDER'
        : 'M4B_PRE_SCHEDULE_REMINDER';
    case 'PRE_SCHEDULE_UPDATED':
      return 'M4B_PRE_SCHEDULE_UPDATED';
    case 'PRE_SCHEDULE_PARENT_CANCELLED':
      return 'M4B_PRE_SCHEDULE_PARENT_CANCELLED';
    case 'PRE_SCHEDULE_OVERDUE_RELEASED':
      return 'M4B_PRE_SCHEDULE_OVERDUE_RELEASED';
  }
}

function cardSurfaceFor(type: AutoRenewalNotificationEvent['type']): CardSurface {
  switch (type) {
    case 'PROOF_PENDING_URGENT':
    case 'PARTIAL_WEEKS_SKIPPED':
      return 'URGENT_RED';
    case 'SKIPPED_RESIGNATION':
    case 'SKIPPED_HANDOVER_FROZEN':
    case 'SKIPPED_NO_EFFECTIVE_TIER':
    case 'PRE_SCHEDULE_PARENT_CANCELLED':
      return 'NEUTRAL';
    case 'SKIPPED_TRIAL_LIMIT':
      return 'WARNING_YELLOW';
    case 'PARENT_PROOF_UPLOADED':
    case 'PARENT_DECLINED':
    case 'PROOF_REJECTED':
      return 'WARNING_YELLOW';
    default:
      return 'WARNING_YELLOW';
  }
}

/**
 * M4 notification adapter for the auto-renewal chain. Zero SQL of its own: it only reads
 * through mappers and enqueues through {@link NotificationCenterService}.
 *
 * Hard recipient rules:
 * - GROUP events never resolve or send to parents; group email is only enabled for the
 *   ZERO_FREE_WEEKS monitor alert.
 * - Email is enabled for the 1v1 first-bill parent, the 1v1 T-24h parent, the proof-pending
 *   urgent holder + permanent master admin, and the ZERO_FREE_WEEKS holder (1v1 and group).
 * - Notification failures are logged and swallowed; they never roll back business state.
 */
export class AutoRenewalNotificationAdapter implements AutoRenewalNotificationPort {
  private readonly db?: DatabaseService;
  private readonly notificationCenterService: M4NotificationPort;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly classMapper: ClassMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly adminAccountMapper: AdminAccountMapper;
  private readonly priceTierMapper: PriceTierMapper;
  private readonly entityDisplayCacheService?: EntityDisplayCacheService;
  private readonly onTelemetryEvent?: (event: TrialHolderReminderTelemetryEvent) => void;
  private readonly logger: Pick<Console, 'error'>;

  constructor(deps: AutoRenewalNotificationAdapterDeps) {
    this.db = deps.db;
    this.notificationCenterService = deps.notificationCenterService;
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.adminAccountMapper = deps.adminAccountMapper ?? new AdminAccountMapper(deps.db);
    this.priceTierMapper = deps.priceTierMapper ?? new PriceTierMapper(deps.db);
    this.entityDisplayCacheService = deps.entityDisplayCacheService;
    this.onTelemetryEvent = deps.onTelemetryEvent;
    this.logger = deps.logger ?? console;
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Dispatches a renewal event to M4 after the owning business transaction has committed.
   * All failures are logged and swallowed.
   */
  async dispatchAfterCommit(event: AutoRenewalNotificationEvent): Promise<void> {
    try {
      if (!this.notificationCenterService.isReady()) {
        this.logger.error('[AutoRenewalNotification] notification center not ready; skipped', {
          type: event.type,
          targetKey: event.targetKey,
        });
        return;
      }

      const items = await this.buildDispatchItems(event);
      if (items.length === 0) {
        return;
      }

      const handle = await this.runTx((client) =>
        this.notificationCenterService.enqueueInTx(client, items)
      );
      await this.notificationCenterService.flushPostCommit(handle);

      if (
        this.onTelemetryEvent &&
        event.type === 'PRE_SCHEDULE_REMINDER' &&
        (!event.parentAccountId || event.isTrialNoParent === true)
      ) {
        for (const item of items) {
          try {
            this.onTelemetryEvent({
              event: 'pre_schedule_reminder.trial_holder_dispatched',
              orderId: event.orderId ?? null,
              holderAccountId: item.recipientAccountId ?? null,
              kind: event.kind,
              businessView: item.businessView,
            });
          } catch {
            // Telemetry must never break notification dispatch
          }
        }
      }
    } catch (error) {
      this.logger.error('[AutoRenewalNotification] dispatch failed', {
        type: event.type,
        targetKey: event.targetKey,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async buildDispatchItems(
    event: AutoRenewalNotificationEvent
  ): Promise<NotificationDispatchItem[]> {
    const order: CourseOrderRecord | null = event.orderId
      ? await this.courseOrderMapper.findById(event.orderId)
      : null;

    const classId = event.classId ?? order?.classId ?? null;
    let className: string | null = null;
    let groupMonitorAccountId: string | null = null;
    let classTeacherProfileId: string | null = null;
    if (event.kind === 'GROUP' && classId) {
      const groupClass = await this.classMapper.findById(classId);
      className = groupClass?.name ?? null;
      classTeacherProfileId = groupClass?.teacherProfileId ?? null;
      if (!className && this.entityDisplayCacheService) {
        const cached = (await this.entityDisplayCacheService.getClassDisplayByIds([classId])).get(
          classId
        );
        className = cached?.className ?? null;
      }
      if (groupClass?.monitorProfileId) {
        const monitor = await this.monitorProfileMapper.findById(groupClass.monitorProfileId);
        groupMonitorAccountId = monitor?.accountId ?? null;
      }
    }

    const holderAccountId =
      event.holderAccountId ?? order?.holderAccountId ?? groupMonitorAccountId ?? null;

    let parentAccountId = event.parentAccountId ?? order?.parentAccountId ?? null;
    let studentDisplay: StudentDisplayInput | undefined;
    const parsedTargetParts =
      event.kind === 'ONE_ON_ONE' && event.targetKey.startsWith('1v1:')
        ? event.targetKey.split(':')
        : [];
    const studentId =
      event.kind === 'ONE_ON_ONE'
        ? (order?.studentProfileId ?? parsedTargetParts[1] ?? null)
        : null;
    if (event.kind === 'ONE_ON_ONE' && studentId) {
      if (this.entityDisplayCacheService && parentAccountId) {
        const cached = (
          await this.entityDisplayCacheService.getStudentParentDisplayByIds([studentId])
        ).get(studentId);
        if (cached) {
          studentDisplay = {
            canonicalEnglishName: cached.canonicalEnglishName,
            petName: cached.petName,
          };
        }
      }
      if (!parentAccountId || !studentDisplay) {
        const student = await this.studentProfileMapper.findById(studentId);
        if (student) {
          parentAccountId = parentAccountId ?? student.accountId ?? null;
          if (!studentDisplay && student.nickname) {
            studentDisplay = {
              canonicalEnglishName: student.nickname,
              petName: student.realName ?? null,
            };
          }
        }
      }
    }

    let adminAccountId: string | null = null;
    const isTrialNoParentPreScheduleReminder =
      event.type === 'PRE_SCHEDULE_REMINDER' && (!parentAccountId || event.isTrialNoParent === true);
    if (event.type === 'PROOF_PENDING_URGENT' || isTrialNoParentPreScheduleReminder) {
      const admin = await this.adminAccountMapper.findPermanentPrimaryActive();
      adminAccountId = admin?.accountId ?? null;
    }

    let orderTimeslots: TimeslotRecord[] = [];
    if (event.orderId) {
      try {
        orderTimeslots = (await this.timeslotMapper.listByOrderId(event.orderId)) ?? [];
      } catch {
        orderTimeslots = [];
      }
    }

    const teacherProfileId =
      order?.intendedTeacherProfileId ??
      classTeacherProfileId ??
      orderTimeslots[0]?.originalTeacherId ??
      orderTimeslots[0]?.currentTeacherId ??
      (parsedTargetParts[2] || null);
    let teacherName: string | undefined;
    if (teacherProfileId) {
      try {
        if (this.entityDisplayCacheService) {
          const cached = (
            await this.entityDisplayCacheService.getTeacherDisplayByIds([teacherProfileId])
          ).get(teacherProfileId);
          teacherName = cached?.displayName;
        }
        if (!teacherName) {
          const teacher = await this.teacherProfileMapper.findById(teacherProfileId);
          teacherName = teacher?.displayName;
        }
      } catch {
        teacherName = undefined;
      }
    }

    const schedule = buildScheduleFromTimeslots(orderTimeslots, order?.totalLessons ?? null);
    let price: PriceDisplayInput | undefined;
    if (order) {
      const totalLessons = order.totalLessons;
      const totalPoints = order.expectedPoints;
      const tierPoints =
        totalPoints !== null && totalLessons > 0 && totalPoints % totalLessons === 0
          ? totalPoints / totalLessons
          : null;
      let priceTierIcon: string | null = event.priceTierIcon ?? null;
      if (
        !priceTierIcon &&
        event.kind === 'ONE_ON_ONE' &&
        tierPoints !== null &&
        typeof this.priceTierMapper.listAll === 'function'
      ) {
        try {
          const tiers = await this.priceTierMapper.listAll();
          const matchedTier = tiers.find((tier) => tier.points === tierPoints);
          priceTierIcon = matchedTier?.icon ?? null;
        } catch {
          priceTierIcon = null;
        }
      }
      price = {
        tierPoints,
        priceTierIcon,
        totalLessons,
        totalPoints,
      };
    }

    const skippedWeeks = event.skippedWeeks ?? order?.holdSkippedWeeks ?? [];
    const skippedWeeksText =
      skippedWeeks.length > 0
        ? skippedWeeks.map((w) => `W${w.weekIndex}(${w.lessonDate})`).join(', ')
        : undefined;

    const payload: M2aRenewalPayload = {
      orderNo: event.orderId,
      student: studentDisplay,
      className: className ?? undefined,
      teacherName,
      schedule,
      price,
      deadlineAt: formatUtc8DateTime(event.overdueCancelAt ?? order?.overdueCancelAt),
      conflictCount:
        event.type === 'ZERO_FREE_WEEKS'
          ? (skippedWeeks.length > 0 ? skippedWeeks.length : 4)
          : undefined,
      rejectReason: event.reason ?? order?.cancelReason ?? undefined,
      skippedWeeksText,
      lessonCount: event.lessonCount,
      maxLessons: event.maxLessons,
      scheduleSummary: event.reason,
    };

    const templateKey = resolveTemplateKey(event.type, isTrialNoParentPreScheduleReminder);
    const cycleStart = order?.renewalCycleStart ?? event.cycleStart ?? null;
    const isPreScheduled =
      order?.source === 'PRE_SCHEDULED' || event.type.startsWith('PRE_SCHEDULE_');
    const dedupKey = this.buildDedupKey(
      event,
      cycleStart,
      isPreScheduled,
      isTrialNoParentPreScheduleReminder
    );
    const cardSurface = cardSurfaceFor(event.type);
    const route = event.orderId ? `/orders/${event.orderId}` : '/workspace/ops-todos';

    const recipients = this.buildRecipients(
      event,
      holderAccountId,
      parentAccountId,
      adminAccountId
    );

    return recipients.map((recipient) => {
      const rendered = renderNotificationTemplate({
        templateKey,
        businessView: recipient.businessView,
        isGroupClass: event.kind === 'GROUP',
        payload,
      });
      return {
        recipientAccountId: recipient.accountId,
        businessView: recipient.businessView,
        controlledTag: 'RENEWAL_REMINDER' as const,
        cardSurface,
        titleZh: rendered.titleZh,
        titleEn: rendered.titleEn,
        summaryZh: rendered.summaryZh,
        summaryEn: rendered.summaryEn,
        bodyZh: rendered.bodyZh,
        bodyEn: rendered.bodyEn,
        actionLabelZh: rendered.actionLabelZh,
        actionLabelEn: rendered.actionLabelEn,
        actionTargetRoute: route,
        targetEntityType: event.orderId ? 'COURSE_ORDER' : undefined,
        targetEntityId: event.orderId,
        dedupKey,
        sendEmail: recipient.sendEmail,
      };
    });
  }

  private buildRecipients(
    event: AutoRenewalNotificationEvent,
    holderAccountId: string | null,
    parentAccountId: string | null,
    adminAccountId: string | null
  ): Recipient[] {
    const recipients: Recipient[] = [];
    const add = (accountId: string | null, businessView: BusinessView, sendEmail: boolean): void => {
      if (!accountId) {
        return;
      }
      if (recipients.some((recipient) => recipient.accountId === accountId)) {
        return;
      }
      recipients.push({ accountId, businessView, sendEmail });
    };

    switch (event.type) {
      case 'FIRST_BILL':
        if (event.kind === 'ONE_ON_ONE') {
          add(parentAccountId, 'PARENT', true);
          add(holderAccountId, 'MONITOR', false);
        } else {
          add(holderAccountId, 'MONITOR', false);
        }
        break;
      case 'ZERO_FREE_WEEKS':
        add(holderAccountId, 'MONITOR', true);
        if (event.kind === 'ONE_ON_ONE') {
          add(parentAccountId, 'PARENT', false);
        }
        break;
      case 'T24H_REMINDER':
        // T-24h is 1v1-only: formal students notify parent (with email); UNBOUND trial students
        // (parentAccountId === null) notify the funds holder monitor in-app without email.
        if (event.kind === 'ONE_ON_ONE') {
          if (parentAccountId) {
            add(parentAccountId, 'PARENT', true);
          } else {
            add(holderAccountId, 'MONITOR', false);
          }
        }
        break;
      case 'GROUP_T48H_REMINDER':
        add(holderAccountId, 'MONITOR', false);
        break;
      case 'PROOF_PENDING_URGENT':
        add(holderAccountId, 'MONITOR', true);
        add(adminAccountId, 'ADMIN', true);
        break;
      case 'OVERDUE_RELEASED':
        if (event.kind === 'ONE_ON_ONE') {
          add(parentAccountId, 'PARENT', false);
          add(holderAccountId, 'MONITOR', false);
        } else {
          add(holderAccountId, 'MONITOR', false);
        }
        break;
      case 'SKIPPED_RESIGNATION':
      case 'SKIPPED_HANDOVER_FROZEN':
      case 'SKIPPED_NO_EFFECTIVE_TIER':
      case 'SKIPPED_TRIAL_LIMIT':
      case 'GROUP_RENEWAL_PAUSED':
        add(holderAccountId, 'MONITOR', false);
        break;
      case 'RENEWAL_UPDATED':
        if (event.kind === 'ONE_ON_ONE') {
          add(parentAccountId, 'PARENT', true);
          add(holderAccountId, 'MONITOR', false);
        } else {
          add(holderAccountId, 'MONITOR', false);
        }
        break;
      case 'PARENT_REQUEST':
        add(holderAccountId, 'MONITOR', false);
        add(event.teacherMonitorAccountId ?? null, 'MONITOR', false);
        break;
      case 'PARENT_PROOF_UPLOADED':
        add(holderAccountId, 'MONITOR', false);
        break;
      case 'PARENT_DECLINED':
        add(holderAccountId, 'MONITOR', false);
        break;
      case 'PROOF_REJECTED':
        add(parentAccountId, 'PARENT', false);
        break;
      case 'PARTIAL_WEEKS_SKIPPED':
        add(event.teacherMonitorAccountId ?? null, 'MONITOR', true);
        add(holderAccountId, 'MONITOR', true);
        break;
      case 'PRE_SCHEDULE_REMINDER':
        if (!parentAccountId || event.isTrialNoParent === true) {
          // Parentless trial HOLD: remind the holder in-app (WARNING_YELLOW, email: false)
          // routed dynamically to ADMIN when holder is the permanent primary active admin.
          const holderView: BusinessView =
            holderAccountId && adminAccountId && holderAccountId === adminAccountId
              ? 'ADMIN'
              : 'MONITOR';
          add(holderAccountId, holderView, false);
        } else if (event.kind === 'ONE_ON_ONE') {
          // Formal parent only (Email + in-app light yellow card); zero teacher notification.
          add(parentAccountId, 'PARENT', true);
        }
        break;
      case 'PRE_SCHEDULE_CREATED':
      case 'PRE_SCHEDULE_UPDATED':
        // Formal parent only (Email + in-app light yellow card); zero teacher notification.
        if (event.kind === 'ONE_ON_ONE') {
          add(parentAccountId, 'PARENT', true);
        }
        break;
      case 'PRE_SCHEDULE_PARENT_CANCELLED':
        // Holder monitor only (in-app neutral card, no email); zero teacher notification.
        add(holderAccountId, 'MONITOR', false);
        break;
      case 'PRE_SCHEDULE_OVERDUE_RELEASED':
        // Formal parent + holder monitor (in-app light yellow card, NO email); zero teacher notification.
        if (event.kind === 'ONE_ON_ONE') {
          add(parentAccountId, 'PARENT', false);
        }
        add(holderAccountId, 'MONITOR', false);
        break;
      default:
        break;
    }

    return recipients;
  }

  private buildDedupKey(
    event: AutoRenewalNotificationEvent,
    cycleStart: string | null,
    isPreScheduled = false,
    isTrialNoParentPreScheduleReminder = false
  ): string {
    if (isPreScheduled) {
      const orderAnchor = event.orderId ?? event.targetKey;
      switch (event.type) {
        case 'PRE_SCHEDULE_CREATED':
          return `PRE_SCHED_CREATED:${orderAnchor}`;
        case 'PRE_SCHEDULE_REMINDER':
          return isTrialNoParentPreScheduleReminder
            ? `PRE_SCHED_REMIND:${orderAnchor}:HOLDER`
            : `PRE_SCHED_REMIND:${orderAnchor}`;
        case 'PRE_SCHEDULE_UPDATED':
          return `PRE_SCHED_UPDATED:${orderAnchor}:${event.editVersion ?? 0}`;
        case 'PRE_SCHEDULE_PARENT_CANCELLED':
          return `PRE_SCHED_PARENT_CANCEL:${orderAnchor}`;
        case 'PRE_SCHEDULE_OVERDUE_RELEASED':
          return `PRE_SCHED_OVERDUE:${orderAnchor}`;
        case 'PROOF_PENDING_URGENT':
          return `PRE_SCHED_PROOF_URGENT:${orderAnchor}`;
        case 'PARENT_PROOF_UPLOADED':
          return `PRE_SCHED_PARENT_PROOF:${orderAnchor}`;
        case 'PROOF_REJECTED':
          return `PRE_SCHED_PROOF_REJECTED:${orderAnchor}`;
        default:
          return `PRE_SCHED:${event.type}:${orderAnchor}`;
      }
    }
    const cycleAnchor = cycleStart ?? event.cycleStart ?? event.orderId ?? event.targetKey;
    switch (event.type) {
      case 'FIRST_BILL':
        return `RENEWAL_BILL:${event.orderId}:${cycleAnchor}`;
      case 'ZERO_FREE_WEEKS':
        return `RENEWAL_ZERO_FREE:${event.orderId}:${cycleAnchor}`;
      case 'T24H_REMINDER':
        return `RENEWAL_T24H:${event.orderId}:${cycleAnchor}`;
      case 'GROUP_T48H_REMINDER':
        return `RENEWAL_T48H:${event.orderId}:${cycleAnchor}`;
      case 'PROOF_PENDING_URGENT':
        return `RENEWAL_PROOF:${event.orderId}:${cycleAnchor}`;
      case 'OVERDUE_RELEASED':
        return `RENEWAL_OVERDUE:${event.orderId}:${cycleAnchor}`;
      case 'RENEWAL_UPDATED':
        return `RENEWAL_UPDATED:${event.orderId}:${cycleAnchor}:${event.editVersion ?? 0}`;
      case 'PARENT_REQUEST':
        return `RENEWAL_REQUEST:${event.orderId}:${cycleAnchor}:${event.eventVersion ?? 0}`;
      case 'PARTIAL_WEEKS_SKIPPED':
        return `RENEWAL_PARTIAL_SKIP:${event.orderId ?? event.targetKey}:${cycleAnchor}`;
      case 'PARENT_PROOF_UPLOADED':
        return `RENEWAL_PARENT_PROOF:${event.orderId}:${cycleAnchor}`;
      case 'PARENT_DECLINED':
        return `RENEWAL_PARENT_DECLINED:${event.orderId}:${cycleAnchor}`;
      case 'PROOF_REJECTED':
        return `RENEWAL_PROOF_REJECTED:${event.orderId}:${cycleAnchor}`;
      default:
        return `RENEWAL_SKIP:${event.targetKey}:${cycleAnchor}`;
    }
  }
}
