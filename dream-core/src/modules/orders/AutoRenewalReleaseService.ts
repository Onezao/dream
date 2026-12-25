/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService, executeTx as defaultExecuteTx } from '@topeetop/shared-core';
import { ClassMapper } from '../../db/ClassMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import { FailClosedScheduleHoldStub, type ScheduleHoldPort } from './ScheduleHoldPort.js';
import type {
  AutoRenewalNotificationEvent,
  AutoRenewalNotificationPort,
  CourseOrderRecord,
} from './orders.types.js';

const MS_PER_DAY = 86_400_000;
const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;
const CYCLE_LENGTH_DAYS = 28;
const PAGE_SIZE = 200;
const SAFETY_LIMIT = 5000;

const MONDAY_SWEEP_CANCEL_REASON = '新轮开启逾期未付自动作废';
const OVERDUE_CANCEL_REASON = '已逾期自动作废';
const PROOF_PENDING_URGENT_REASON = 'PROOF_PENDING_URGENT';

export interface ReleaseOverdueHoldsParams {
  nowUtc8: Date;
  isMondaySweep: boolean;
  /**
   * Feature flag reserved by the worker wiring (always passed as `true`). Proof-pending
   * orders are always exempt from cancellation and hold release regardless of this flag:
   * `has_proof=true` must never be cancelled or released.
   */
  exemptProofPending: boolean;
}

export interface ReleaseOverdueHoldsResult {
  releasedCount: number;
  exemptedProofPendingCount: number;
}

/**
 * Minimal delegate port for expiring PENDING_REASSIGN 1v1 substitutions (M3D).
 */
export interface ExpiredSubstitutionReleasePort {
  releaseExpiredPendingSubstitutions(referenceNow?: Date): Promise<{ releasedTimeslotIds: string[] }>;
}

export interface AutoRenewalReleaseServiceDeps {
  db?: DatabaseService;
  courseOrderMapper?: CourseOrderMapper;
  scheduleHoldPort?: ScheduleHoldPort;
  classMapper?: ClassMapper;
  timeslotMapper?: TimeslotMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  notificationPort?: AutoRenewalNotificationPort;
  substitutionService?: ExpiredSubstitutionReleasePort;
  now?: () => number;
}

type ProcessOutcome =
  | { action: 'skipped' }
  | { action: 'exempted'; order: CourseOrderRecord; notify: boolean }
  | { action: 'released'; order: CourseOrderRecord; reason: string; groupPaused: boolean };

/**
 * Converts a `YYYY-MM-DD` cycle start into a UTC day index, or null when unparseable.
 */
function cycleStartDayIndex(dateStr: string | null): number | null {
  if (!dateStr) {
    return null;
  }
  const ts = Date.parse(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(ts)) {
    return null;
  }
  return Math.floor(ts / MS_PER_DAY);
}

/**
 * Whether `earlier` and `later` cycle starts are exactly one 28-day cycle apart.
 */
function areConsecutiveCycles(earlier: string | null, later: string | null): boolean {
  const earlierIndex = cycleStartDayIndex(earlier);
  const laterIndex = cycleStartDayIndex(later);
  if (earlierIndex === null || laterIndex === null) {
    return false;
  }
  return laterIndex - earlierIndex === CYCLE_LENGTH_DAYS;
}

/**
 * Returns the UTC+8 calendar date (`YYYY-MM-DD`) of the given instant.
 */
function toUtc8DateString(nowUtc8: Date): string {
  return new Date(nowUtc8.getTime() + UTC8_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Every-10-minutes overdue release service. Scans overdue PENDING_CONFIRM auto-renewal orders,
 * cancels those without proof and releases their future holds inside a per-order transaction,
 * while exempting `has_proof=true` orders (never cancel, never release) and dispatching the
 * urgent-verification notification.
 */
export class AutoRenewalReleaseService {
  private readonly db?: DatabaseService;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly scheduleHoldPort: ScheduleHoldPort;
  private readonly classMapper: ClassMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly notificationPort?: AutoRenewalNotificationPort;
  private readonly substitutionService?: ExpiredSubstitutionReleasePort;
  private readonly now: () => number;

  constructor(deps: AutoRenewalReleaseServiceDeps = {}) {
    this.db = deps.db;
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.scheduleHoldPort = deps.scheduleHoldPort ?? new FailClosedScheduleHoldStub();
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper(deps.db);
    this.notificationPort = deps.notificationPort;
    this.substitutionService = deps.substitutionService;
    this.now = deps.now ?? (() => Date.now());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  private async notifyAfterCommit(event: AutoRenewalNotificationEvent): Promise<void> {
    if (!this.notificationPort) {
      return;
    }
    try {
      await this.notificationPort.dispatchAfterCommit(event);
    } catch {
      // Notification failures are logged upstream and never roll back committed business data.
    }
  }

  /**
   * Releases overdue holds for PENDING_CONFIRM auto-renewal orders whose `overdue_cancel_at`
   * has passed. Proof-pending orders are exempted (never cancelled, never released). Paged in
   * 200-row batches with a 5000-row safety cap.
   */
  async releaseOverdueHolds(
    params: ReleaseOverdueHoldsParams
  ): Promise<ReleaseOverdueHoldsResult> {
    const result: ReleaseOverdueHoldsResult = {
      releasedCount: 0,
      exemptedProofPendingCount: 0,
    };

    // Phase 1: collect overdue order ids without mutation so offset paging stays stable,
    // even when proof-pending orders remain PENDING_CONFIRM and keep shadowing later rows.
    const orderIds: string[] = [];
    let offset = 0;
    while (orderIds.length < SAFETY_LIMIT) {
      const batch = await this.courseOrderMapper.listOverdueHoldOrdersPending(
        params.nowUtc8,
        PAGE_SIZE,
        offset
      );
      for (const order of batch) {
        if (orderIds.length >= SAFETY_LIMIT) {
          break;
        }
        orderIds.push(order.id);
      }
      if (batch.length < PAGE_SIZE) {
        break;
      }
      offset += PAGE_SIZE;
    }

    // Phase 2: process each collected order in its own transaction.
    for (const orderId of orderIds) {
      let outcome: ProcessOutcome;
      try {
        outcome = await this.processOverdueOrder(orderId, params);
      } catch {
        // Per-order isolation: one failing order must not abort the whole sweep.
        outcome = { action: 'skipped' };
      }

      if (outcome.action === 'skipped') {
        continue;
      }

      const action = await this.handleOutcomeNotifications(outcome);
      if (action === 'exempted') {
        result.exemptedProofPendingCount += 1;
      } else if (action === 'released') {
        result.releasedCount += 1;
      }
    }

    return result;
  }

  /**
   * Idempotent single-order overdue release handler for delayed task callbacks (ASYNC-T2).
   */
  async releaseOverdueOrderById(
    orderId: string,
    nowUtc8: Date = new Date(this.now())
  ): Promise<{ action: 'skipped' | 'exempted' | 'released' }> {
    const order = await this.courseOrderMapper.findById(orderId);
    if (
      !order ||
      order.status !== 'PENDING_CONFIRM' ||
      !order.overdueCancelAt ||
      nowUtc8.getTime() < order.overdueCancelAt.getTime()
    ) {
      return { action: 'skipped' };
    }

    const outcome = await this.processOverdueOrder(orderId, {
      nowUtc8,
      isMondaySweep: false,
      exemptProofPending: true,
    });
    const action = await this.handleOutcomeNotifications(outcome);
    return { action };
  }

  private async handleOutcomeNotifications(
    outcome: ProcessOutcome
  ): Promise<'skipped' | 'exempted' | 'released'> {
    if (outcome.action === 'skipped') {
      return 'skipped';
    }

    const order = outcome.order;
    if (outcome.action === 'exempted') {
      // The urgent log + notification are written once per order; later sweep iterations
      // only keep the exemption without re-dispatching.
      if (outcome.notify) {
        await this.notifyAfterCommit({
          type: 'PROOF_PENDING_URGENT',
          orderId: order.id,
          targetKey: order.renewalTargetKey ?? '',
          kind: order.orderKind,
          holderAccountId: order.holderAccountId,
          parentAccountId: order.parentAccountId,
          classId: order.classId,
          cycleStart: order.renewalCycleStart,
        });
      }
      return 'exempted';
    }

    // AUTO_RENEWAL overdue release is a silent boundary: cancellation is logged in entity
    // state logs and no M4 notification is dispatched. Group pause still notifies.
    // PRE_SCHEDULED overdue release dispatches PRE_SCHEDULE_OVERDUE_RELEASED (in-app only,
    // no email, no teacher notification) to formal parent and holder monitor.
    if (order.source === 'PRE_SCHEDULED') {
      await this.notifyAfterCommit({
        type: 'PRE_SCHEDULE_OVERDUE_RELEASED',
        orderId: order.id,
        targetKey: order.renewalTargetKey ?? '',
        kind: order.orderKind,
        holderAccountId: order.holderAccountId,
        parentAccountId: order.parentAccountId,
        classId: order.classId,
        overdueCancelAt: order.overdueCancelAt,
        cycleStart: order.renewalCycleStart,
      });
    } else if (outcome.groupPaused) {
      await this.notifyAfterCommit({
        type: 'GROUP_RENEWAL_PAUSED',
        targetKey: order.renewalTargetKey ?? '',
        kind: order.orderKind,
        holderAccountId: order.holderAccountId,
        parentAccountId: order.parentAccountId,
        classId: order.classId,
        cycleStart: order.renewalCycleStart,
      });
    }
    return 'released';
  }

  private async processOverdueOrder(
    orderId: string,
    params: ReleaseOverdueHoldsParams
  ): Promise<ProcessOutcome> {
    return this.runTx(async (client) => {
      const order = await this.courseOrderMapper.findByIdForUpdate(orderId, client);
      if (!order || order.status !== 'PENDING_CONFIRM') {
        // Concurrent payment/cancellation won the row: silently skip.
        return { action: 'skipped' as const };
      }

      if (order.hasProof === true) {
        // Proof-pending exemption: never cancel, never release future holds. Log and notify
        // only on the first sweep; repeated scans must stay idempotent.
        const alreadyUrgent = await this.entityStateLogMapper.hasReason(
          'COURSE_ORDER',
          order.id,
          PROOF_PENDING_URGENT_REASON,
          client
        );
        if (!alreadyUrgent) {
          await this.entityStateLogMapper.append(
            {
              entityType: 'COURSE_ORDER',
              entityId: order.id,
              fromStatus: 'PENDING_CONFIRM',
              toStatus: 'PENDING_CONFIRM',
              actorAccountId: null,
              reason: PROOF_PENDING_URGENT_REASON,
              traceId: null,
            },
            client
          );
        }
        return { action: 'exempted' as const, order, notify: !alreadyUrgent };
      }

      const reason = params.isMondaySweep
        ? MONDAY_SWEEP_CANCEL_REASON
        : OVERDUE_CANCEL_REASON;

      const cancelled = await this.courseOrderMapper.markCancelled(
        order.id,
        order.editVersion,
        reason,
        client
      );
      if (!cancelled) {
        // Conditional update lost the race (already paid/cancelled): silently skip.
        return { action: 'skipped' as const };
      }

      if (this.scheduleHoldPort.isReady()) {
        await this.scheduleHoldPort.releaseHolds(client, order.id, reason);
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'COURSE_ORDER',
          entityId: order.id,
          fromStatus: 'PENDING_CONFIRM',
          toStatus: 'CANCELLED',
          actorAccountId: null,
          reason,
          traceId: null,
        },
        client
      );

      let groupPaused = false;
      if (order.orderKind === 'GROUP' && order.classId && order.renewalTargetKey) {
        const recent = await this.courseOrderMapper.listAutoRenewalByTarget(
          order.renewalTargetKey,
          2,
          client
        );
        const consecutiveCancelled =
          recent.length === 2 &&
          recent[0].status === 'CANCELLED' &&
          recent[1].status === 'CANCELLED' &&
          areConsecutiveCycles(recent[1].renewalCycleStart, recent[0].renewalCycleStart);

        if (consecutiveCancelled) {
          const hasFutureSchedule = await this.timeslotMapper.hasFutureScheduledByClass(
            order.classId,
            toUtc8DateString(params.nowUtc8),
            client
          );
          if (!hasFutureSchedule) {
            const updated = await this.classMapper.updateClass(
              order.classId,
              { autoRenewalPaused: true },
              client
            );
            if (updated) {
              groupPaused = true;
            }
          }
        }
      }

      return { action: 'released' as const, order, reason, groupPaused };
    });
  }

  /**
   * Delegates expired PENDING_REASSIGN substitution release to the injected M3D service.
   * Returns an empty result when no delegate is wired.
   */
  async releaseExpiredPendingSubstitutions(
    referenceNow?: Date
  ): Promise<{ releasedTimeslotIds: string[] }> {
    if (!this.substitutionService) {
      return { releasedTimeslotIds: [] };
    }
    return this.substitutionService.releaseExpiredPendingSubstitutions(
      referenceNow ?? new Date(this.now())
    );
  }
}
