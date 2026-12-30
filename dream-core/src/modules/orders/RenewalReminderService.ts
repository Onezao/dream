/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { SystemConfigService } from '../shared/SystemConfigService.js';
import type {
  AutoRenewalNotificationEvent,
  AutoRenewalNotificationPort,
  CourseOrderRecord,
} from './orders.types.js';

const MS_PER_HOUR = 3_600_000;
const SCAN_WINDOW_HOURS = 72;
const ONE_ON_ONE_REMIND_LEAD_HOURS = 24;
const GROUP_EARLIEST_START_OFFSET_HOURS = 24;
const PRE_SCHEDULE_FIXED_REMIND_LEAD_HOURS = 12;
const PRE_SCHEDULE_FIXED_MIN_CREATE_LEAD_HOURS = 12;
const PRE_SCHEDULE_TEMP_REMIND_LEAD_HOURS = 1;
const PRE_SCHEDULE_TEMP_MIN_CREATE_LEAD_HOURS = 2;
const PRE_SCHEDULE_TRIAL_TEMP_MIN_CREATE_LEAD_HOURS = 1;

export interface RenewalReminderLogger {
  warn(message: string, meta?: Record<string, unknown>): void;
}

export interface RenewalReminderServiceDeps {
  db?: DatabaseService;
  courseOrderMapper?: CourseOrderMapper;
  systemConfigService?: SystemConfigService;
  notificationPort?: AutoRenewalNotificationPort;
  logger?: RenewalReminderLogger;
  now?: () => number;
}

export interface SendRenewalRemindersResult {
  remindedCount: number;
}

export interface SendOrderRenewalReminderResult {
  reminded: boolean;
  skippedReason?: string;
}

/**
 * Read-only renewal reminder scanner.
 *
 * - 1v1 orders remind the holder once the order enters the T-24h window before
 *   `overdue_cancel_at`.
 * - Group orders remind the primary monitor once `now` reaches
 *   `earliest reserved lesson start - auto_renewal_urgent_remind_hours`
 *   (default 48h), where `earliest reserved lesson start = overdue_cancel_at + 24h`.
 * - Proof-pending orders dispatch the urgent verification event instead once within the
 *   configured `auto_renewal_urgent_remind_hours` lead before `overdue_cancel_at`, and
 *   never count as a reminder.
 *
 * The service never mutates business data. Deduplication, Email routing and recipient
 * selection are owned by the notification adapter; dispatch failures are logged and
 * swallowed so a reminder failure cannot abort the scan.
 */
export class RenewalReminderService {
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly systemConfigService: SystemConfigService;
  private readonly notificationPort?: AutoRenewalNotificationPort;
  private readonly logger: RenewalReminderLogger;
  private readonly now: () => number;

  constructor(deps: RenewalReminderServiceDeps = {}) {
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.systemConfigService =
      deps.systemConfigService ?? new SystemConfigService({ db: deps.db });
    this.notificationPort = deps.notificationPort;
    this.logger = deps.logger ?? {
      warn: (message: string, meta?: Record<string, unknown>) => {
        console.warn(message, meta ?? '');
      },
    };
    this.now = deps.now ?? (() => Date.now());
  }

  /**
   * Scans orders approaching their overdue-cancel boundary and dispatches reminder events.
   * Returns the number of T-24h / group urgent-window reminders dispatched (proof-pending
   * urgent events are not counted).
   */
  async sendT24hRenewalReminders(
    nowUtc8: Date = new Date(this.now())
  ): Promise<SendRenewalRemindersResult> {
    const urgentRemindHours = await this.systemConfigService.getAutoRenewalUrgentRemindHours();
    const scanUntil = new Date(nowUtc8.getTime() + SCAN_WINDOW_HOURS * MS_PER_HOUR);

    const orders = await this.courseOrderMapper.listPendingHoldOrdersBetween(
      nowUtc8,
      scanUntil
    );

    let remindedCount = 0;
    for (const order of orders) {
      const outcome = await this.evaluateAndDispatchOrder(order, nowUtc8, urgentRemindHours);
      if (outcome.reminded) {
        remindedCount += 1;
      }
    }

    return { remindedCount };
  }

  /**
   * Idempotent single-order renewal reminder handler for delayed task callbacks (ASYNC-T1).
   */
  async sendOrderRenewalReminderById(
    orderId: string,
    nowUtc8: Date = new Date(this.now())
  ): Promise<SendOrderRenewalReminderResult> {
    const order = await this.courseOrderMapper.findById(orderId);
    if (!order) {
      return { reminded: false, skippedReason: 'ORDER_NOT_FOUND' };
    }
    if (order.status !== 'PENDING_CONFIRM') {
      return { reminded: false, skippedReason: 'ORDER_NOT_PENDING_CONFIRM' };
    }

    const urgentRemindHours = await this.systemConfigService.getAutoRenewalUrgentRemindHours();
    return this.evaluateAndDispatchOrder(order, nowUtc8, urgentRemindHours);
  }

  private async evaluateAndDispatchOrder(
    order: CourseOrderRecord,
    nowUtc8: Date,
    urgentRemindHours: number
  ): Promise<SendOrderRenewalReminderResult> {
    const overdueCancelAt = order.overdueCancelAt;
    if (!overdueCancelAt) {
      return { reminded: false, skippedReason: 'MISSING_OVERDUE_CANCEL_AT' };
    }

    if (order.source === 'PRE_SCHEDULED') {
      return this.evaluateAndDispatchPreScheduledOrder(order, nowUtc8, urgentRemindHours);
    }

    if (!order.renewalTargetKey) {
      return { reminded: false, skippedReason: 'MISSING_RENEWAL_TARGET_KEY' };
    }

    // Past the cancellation boundary the release service owns the order.
    if (nowUtc8.getTime() >= overdueCancelAt.getTime()) {
      return { reminded: false, skippedReason: 'PAST_OVERDUE_CANCEL_AT' };
    }

    if (order.hasProof) {
      const urgentRemindAtMs =
        overdueCancelAt.getTime() - urgentRemindHours * MS_PER_HOUR;
      if (nowUtc8.getTime() >= urgentRemindAtMs) {
        await this.dispatch(this.buildEvent(order, 'PROOF_PENDING_URGENT'));
      }
      return { reminded: false, skippedReason: 'PROOF_PENDING' };
    }

    if (order.orderKind === 'GROUP') {
      const earliestStartMs =
        overdueCancelAt.getTime() + GROUP_EARLIEST_START_OFFSET_HOURS * MS_PER_HOUR;
      const remindAtMs = earliestStartMs - urgentRemindHours * MS_PER_HOUR;
      if (nowUtc8.getTime() >= remindAtMs) {
        await this.dispatch(this.buildEvent(order, 'GROUP_T48H_REMINDER'));
        return { reminded: true };
      }
      return { reminded: false, skippedReason: 'BEFORE_REMIND_WINDOW' };
    }

    const remindAtMs = overdueCancelAt.getTime() - ONE_ON_ONE_REMIND_LEAD_HOURS * MS_PER_HOUR;
    if (nowUtc8.getTime() >= remindAtMs) {
      await this.dispatch(this.buildEvent(order, 'T24H_REMINDER'));
      return { reminded: true };
    }

    return { reminded: false, skippedReason: 'BEFORE_REMIND_WINDOW' };
  }

  private async evaluateAndDispatchPreScheduledOrder(
    order: CourseOrderRecord,
    nowUtc8: Date,
    urgentRemindHours: number
  ): Promise<SendOrderRenewalReminderResult> {
    const overdueCancelAt = order.overdueCancelAt!;
    if (nowUtc8.getTime() >= overdueCancelAt.getTime()) {
      return { reminded: false, skippedReason: 'PAST_OVERDUE_CANCEL_AT' };
    }

    // Proof-pending urgent check applies even for trial students (parentAccountId === null).
    if (order.hasProof) {
      const urgentRemindAtMs =
        overdueCancelAt.getTime() - urgentRemindHours * MS_PER_HOUR;
      if (nowUtc8.getTime() >= urgentRemindAtMs) {
        await this.dispatch(this.buildEvent(order, 'PROOF_PENDING_URGENT'));
      }
      return { reminded: false, skippedReason: 'PROOF_PENDING' };
    }

    const isTrialNoParent = !order.parentAccountId;
    const totalLeadMs = overdueCancelAt.getTime() - order.createdAt.getTime();
    const isTemp = order.preScheduleKind === 'TEMP';
    const minCreateLeadHours = isTemp
      ? isTrialNoParent
        ? PRE_SCHEDULE_TRIAL_TEMP_MIN_CREATE_LEAD_HOURS
        : PRE_SCHEDULE_TEMP_MIN_CREATE_LEAD_HOURS
      : PRE_SCHEDULE_FIXED_MIN_CREATE_LEAD_HOURS;
    if (totalLeadMs < minCreateLeadHours * MS_PER_HOUR) {
      return { reminded: false, skippedReason: 'SHORT_LEAD_TIME_SKIPPED' };
    }

    const remindLeadHours = isTemp
      ? PRE_SCHEDULE_TEMP_REMIND_LEAD_HOURS
      : PRE_SCHEDULE_FIXED_REMIND_LEAD_HOURS;
    const remindAtMs = overdueCancelAt.getTime() - remindLeadHours * MS_PER_HOUR;
    if (nowUtc8.getTime() >= remindAtMs) {
      const event = this.buildEvent(order, 'PRE_SCHEDULE_REMINDER');
      if (isTrialNoParent) {
        event.isTrialNoParent = true;
      }
      await this.dispatch(event);
      return { reminded: true };
    }

    return { reminded: false, skippedReason: 'BEFORE_REMIND_WINDOW' };
  }

  private buildEvent(
    order: CourseOrderRecord,
    type:
      | 'PROOF_PENDING_URGENT'
      | 'T24H_REMINDER'
      | 'GROUP_T48H_REMINDER'
      | 'PRE_SCHEDULE_REMINDER'
  ): AutoRenewalNotificationEvent {
    return {
      type,
      orderId: order.id,
      targetKey: order.renewalTargetKey ?? '',
      kind: order.orderKind,
      holderAccountId: order.holderAccountId,
      parentAccountId: order.parentAccountId,
      classId: order.classId,
      overdueCancelAt: order.overdueCancelAt,
      cycleStart: order.renewalCycleStart,
    };
  }

  private async dispatch(event: AutoRenewalNotificationEvent): Promise<void> {
    if (!this.notificationPort) {
      return;
    }
    try {
      await this.notificationPort.dispatchAfterCommit(event);
    } catch (error) {
      this.logger.warn('[RenewalReminder] notification dispatch failed', {
        orderId: event.orderId,
        type: event.type,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
