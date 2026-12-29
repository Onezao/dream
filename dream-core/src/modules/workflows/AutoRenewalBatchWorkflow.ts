/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService, executeTx as defaultExecuteTx } from '@topeetop/shared-core';
import { ClassMapper } from '../../db/ClassMapper.js';
import { CourseOrderItemMapper } from '../../db/CourseOrderItemMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { PriceTierMapper } from '../../db/PriceTierMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import {
  extractNextCycleSlots,
  computeOverdueCancelAt,
  computeRenewalPricing,
  type AutoRenewalLesson,
  type NextCyclePatternSlot,
} from '../orders/AutoRenewalService.js';
import { FailClosedScheduleHoldStub, type ScheduleHoldPort } from '../orders/ScheduleHoldPort.js';
import type {
  AutoRenewalNotificationEvent,
  AutoRenewalNotificationPort,
  HoldSkippedWeekInfo,
  TimeslotRecord,
} from '../orders/orders.types.js';
import { TimeSlotClock } from '../scheduling/scheduling.types.js';
import { CycleAnchorCalculator } from '../shared/CycleAnchorCalculator.js';
import { SystemConfigService } from '../shared/SystemConfigService.js';
import {
  ASYNC_TASK_KEYS,
  MAX_TASK_RELAY_DELAY_MS,
  bestEffortScheduleDelayedTask,
  buildRenewalExpireIdempotencyKey,
  buildRenewalT48hIdempotencyKey,
  type TaskDelaySchedulerPort,
} from '../shared/TaskDelaySchedulerPort.js';
import type { TeacherEffectivePricingPort } from '../teacher/teacher.types.js';

export interface MondayAutoRenewalScanResult {
  generatedOrderCount: number;
  reservedHoldCount: number;
  skippedCount: number;
  skippedReasons: Record<string, number>;
}

export interface AutoRenewalBatchWorkflowDeps {
  db?: DatabaseService;
  courseOrderMapper?: CourseOrderMapper;
  courseOrderItemMapper?: CourseOrderItemMapper;
  timeslotMapper?: TimeslotMapper;
  scheduleHoldPort?: ScheduleHoldPort;
  teacherPricingPort?: TeacherEffectivePricingPort;
  classMapper?: ClassMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  studentProfileMapper?: StudentProfileMapper;
  priceTierMapper?: PriceTierMapper;
  systemConfigService?: SystemConfigService;
  notificationPort?: AutoRenewalNotificationPort;
  entityStateLogMapper?: EntityStateLogMapper;
  taskDelaySchedulerPort?: TaskDelaySchedulerPort;
  now?: () => number;
}

interface OneOnOneCandidate {
  kind: 'ONE_ON_ONE';
  studentProfileId: string;
  teacherId: string;
  targetKey: string;
  lessons: AutoRenewalLesson[];
  timeslots: TimeslotRecord[];
}

interface GroupCandidate {
  kind: 'GROUP';
  classId: string;
  targetKey: string;
  lessons: AutoRenewalLesson[];
  timeslots: TimeslotRecord[];
}

type Candidate = OneOnOneCandidate | GroupCandidate;

const WEEKS_PER_CYCLE = 4;
const MS_PER_HOUR = 3_600_000;
const ONE_ON_ONE_REMIND_LEAD_HOURS = 24;
const GROUP_EARLIEST_START_OFFSET_HOURS = 24;

function toAutoRenewalLesson(timeslot: TimeslotRecord): AutoRenewalLesson {
  return {
    lessonDate: timeslot.lessonDate ?? '',
    slotStartAt: timeslot.slotStartAt ?? '',
    scheduleKind: timeslot.scheduleKind ?? null,
    slotKind: timeslot.slotKind,
    status: timeslot.status === 'COMPLETED' ? 'COMPLETED' : 'SCHEDULED',
    originalTeacherId: timeslot.originalTeacherId ?? null,
    currentTeacherId: timeslot.currentTeacherId ?? null,
  };
}

function earliestLesson(timeslots: TimeslotRecord[]): TimeslotRecord | null {
  if (timeslots.length === 0) {
    return null;
  }
  return [...timeslots].sort((left, right) => {
    const dateOrder = (left.lessonDate ?? '').localeCompare(right.lessonDate ?? '');
    if (dateOrder !== 0) {
      return dateOrder;
    }
    const startOrder = (left.slotStartAt ?? '').localeCompare(right.slotStartAt ?? '');
    if (startOrder !== 0) {
      return startOrder;
    }
    return left.id.localeCompare(right.id);
  })[0];
}

/**
 * Expands the weekly recurring pattern into the concrete UTC+8 reservation dates of the
 * next 4-week cycle (one date per (weekday, slot) per week index).
 */
function nextCycleReservationDates(
  slots: NextCyclePatternSlot[],
  nextCycleStartDate: string
): string[] {
  const dates: string[] = [];
  for (const slot of slots) {
    for (let weekIndex = 1; weekIndex <= WEEKS_PER_CYCLE; weekIndex += 1) {
      const dayOffset = (weekIndex - 1) * 7 + (slot.weekday - 1);
      dates.push(TimeSlotClock.addDaysIsoDate(nextCycleStartDate, dayOffset));
    }
  }
  return dates;
}

/**
 * Monday 08:30 auto-renewal batch workflow: scans the current 4-week cycle, derives the
 * next-cycle recurring pattern per (student, teacher) / (class), and idempotently creates
 * an order + line item + schedule holds + overdue boundary inside a single transaction.
 */
export class AutoRenewalBatchWorkflow {
  private readonly db?: DatabaseService;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly courseOrderItemMapper: CourseOrderItemMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly scheduleHoldPort: ScheduleHoldPort;
  private readonly teacherPricingPort: TeacherEffectivePricingPort;
  private readonly classMapper: ClassMapper;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly priceTierMapper: PriceTierMapper;
  private readonly systemConfigService: SystemConfigService;
  private readonly notificationPort?: AutoRenewalNotificationPort;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly taskDelaySchedulerPort?: TaskDelaySchedulerPort;
  private readonly now: () => number;

  constructor(deps: AutoRenewalBatchWorkflowDeps = {}) {
    this.db = deps.db;
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.courseOrderItemMapper = deps.courseOrderItemMapper ?? new CourseOrderItemMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.scheduleHoldPort = deps.scheduleHoldPort ?? new FailClosedScheduleHoldStub();
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.priceTierMapper = deps.priceTierMapper ?? new PriceTierMapper(deps.db);
    this.systemConfigService = deps.systemConfigService ?? new SystemConfigService({ db: deps.db });
    this.notificationPort = deps.notificationPort;
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper(deps.db);
    this.taskDelaySchedulerPort = deps.taskDelaySchedulerPort;
    this.now = deps.now ?? (() => Date.now());
    this.teacherPricingPort = deps.teacherPricingPort ?? new FailClosedTeacherPricingStub();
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

  private recordSkip(summary: MondayAutoRenewalScanResult, reason: string): void {
    summary.skippedCount += 1;
    summary.skippedReasons[reason] = (summary.skippedReasons[reason] ?? 0) + 1;
  }

  /**
   * Runs the Monday auto-renewal scan for the given UTC+8 instant. Returns all-zero when the
   * instant is not inside week 4 of the configured cycle (defensive; the cron also gates this).
   */
  async runMondayAutoRenewalScan(nowUtc8: Date): Promise<MondayAutoRenewalScanResult> {
    const zero: MondayAutoRenewalScanResult = {
      generatedOrderCount: 0,
      reservedHoldCount: 0,
      skippedCount: 0,
      skippedReasons: {},
    };

    const anchor = await this.systemConfigService.getGlobalCycleAnchorMonday();
    const cycle = CycleAnchorCalculator.calculateCycle(anchor, nowUtc8);

    if (cycle.weekInCycle !== 4) {
      return zero;
    }

    const cycleEndExclusive = TimeSlotClock.addDaysIsoDate(cycle.cycleEndDate, 1);
    const lessons = await this.timeslotMapper.listFixedCycleLessonsForRenewal(
      cycle.cycleStartDate,
      cycleEndExclusive
    );

    const oneOnOneCandidates = new Map<string, OneOnOneCandidate>();
    const groupCandidates = new Map<string, GroupCandidate>();

    for (const timeslot of lessons) {
      if (timeslot.slotKind === 'ONE_ON_ONE') {
        if (!timeslot.originalTeacherId || !timeslot.studentProfileId) {
          continue;
        }
        const key = `1v1:${timeslot.studentProfileId}:${timeslot.originalTeacherId}`;
        let candidate = oneOnOneCandidates.get(key);
        if (!candidate) {
          candidate = {
            kind: 'ONE_ON_ONE',
            studentProfileId: timeslot.studentProfileId,
            teacherId: timeslot.originalTeacherId,
            targetKey: key,
            lessons: [],
            timeslots: [],
          };
          oneOnOneCandidates.set(key, candidate);
        }
        candidate.timeslots.push(timeslot);
        candidate.lessons.push(toAutoRenewalLesson(timeslot));
      } else if (timeslot.slotKind === 'GROUP') {
        if (!timeslot.classId) {
          continue;
        }
        const key = `grp:${timeslot.classId}`;
        let candidate = groupCandidates.get(key);
        if (!candidate) {
          candidate = {
            kind: 'GROUP',
            classId: timeslot.classId,
            targetKey: key,
            lessons: [],
            timeslots: [],
          };
          groupCandidates.set(key, candidate);
        }
        candidate.timeslots.push(timeslot);
        candidate.lessons.push(toAutoRenewalLesson(timeslot));
      }
    }

    const summary: MondayAutoRenewalScanResult = {
      generatedOrderCount: 0,
      reservedHoldCount: 0,
      skippedCount: 0,
      skippedReasons: {},
    };

    const urgentRemindHours =
      typeof this.systemConfigService.getAutoRenewalUrgentRemindHours === 'function'
        ? await this.systemConfigService.getAutoRenewalUrgentRemindHours()
        : 48;
    const candidates: Candidate[] = [...oneOnOneCandidates.values(), ...groupCandidates.values()];
    for (const candidate of candidates) {
      try {
        await this.processCandidate(
          candidate,
          cycle.cycleStartDate,
          cycle.nextCycleStartDate,
          summary,
          nowUtc8.getTime(),
          urgentRemindHours
        );
      } catch {
        // Per-candidate isolation: one failing target must not abort the whole Monday scan.
        // Error logging is owned upstream; here we degrade to an ERROR skip and continue.
        this.recordSkip(summary, 'ERROR');
      }
    }

    return summary;
  }

  private async processCandidate(
    candidate: Candidate,
    cycleStartDate: string,
    nextCycleStartDate: string,
    summary: MondayAutoRenewalScanResult,
    scanNowMs: number,
    urgentRemindHours: number
  ): Promise<void> {
    const { kind, targetKey } = candidate;
    const nowMs = this.now();

    const pattern = extractNextCycleSlots({
      kind,
      cycleStartDate,
      targetTeacherId: kind === 'ONE_ON_ONE' ? candidate.teacherId : undefined,
      lessons: candidate.lessons,
    });
    if (pattern.stopped) {
      this.recordSkip(summary, 'NO_ACTIVE_PATTERN');
      return;
    }

    let holderAccountId: string | null = null;
    let parentAccountId: string | null = null;
    let studentProfileId: string | null = null;
    let teacherId: string | null = null;
    let classId: string | null = null;
    let monitorAccountId: string | null = null;
    let groupFeePointsPerLesson: number | null = null;

    if (kind === 'ONE_ON_ONE') {
      studentProfileId = candidate.studentProfileId;
      teacherId = candidate.teacherId;
      // Funds holder must come from the earliest FIXED lesson only: a TEMP lesson with a
      // different holder must never lock the renewal order's funds.
      const fixedTimeslots = candidate.timeslots.filter(
        (timeslot) => timeslot.scheduleKind === 'FIXED'
      );
      holderAccountId = earliestLesson(fixedTimeslots)?.holderAccountId ?? null;

      const teacher = await this.teacherProfileMapper.findById(teacherId);
      const monitor = teacher?.monitorProfileId
        ? await this.monitorProfileMapper.findById(teacher.monitorProfileId)
        : null;
      monitorAccountId = monitor?.accountId ?? null;

      // Student is needed for both the frozen check and the eventual order's parent pointer.
      const student = await this.studentProfileMapper.findById(studentProfileId);
      parentAccountId = student?.accountId ?? null;

      if (!student || (student.status !== 'ACTIVE' && student.status !== 'UNBOUND')) {
        this.recordSkip(summary, 'STUDENT_NOT_ACTIVE');
        return;
      }

      if (student.status === 'UNBOUND') {
        const maxLessons = await this.systemConfigService.getTrialOrderMaxLessons();
        if (pattern.lessonCount > maxLessons) {
          const weekdayLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
          const scheduleSummary = pattern.slots
            .map((slot) => `${weekdayLabels[slot.weekday - 1] ?? `D${slot.weekday}`} ${slot.slotStartAt}`)
            .join(', ');
          this.recordSkip(summary, 'TRIAL_ORDER_LESSON_LIMIT');
          await this.notifyAfterCommit({
            type: 'SKIPPED_TRIAL_LIMIT',
            targetKey,
            kind,
            holderAccountId,
            parentAccountId: null,
            classId: null,
            reason: scheduleSummary,
            lessonCount: pattern.lessonCount,
            maxLessons,
          });
          return;
        }
      }

      if (teacher?.resignationDate) {
        const dates = nextCycleReservationDates(pattern.slots, nextCycleStartDate);
        if (dates.some((date) => date >= teacher.resignationDate!)) {
          this.recordSkip(summary, 'TEACHER_RESIGNATION');
          await this.notifyAfterCommit({
            type: 'SKIPPED_RESIGNATION',
            targetKey,
            kind,
            holderAccountId: monitorAccountId,
            parentAccountId: null,
            classId: null,
          });
          return;
        }
      }

      // 1v1 handover freeze is evaluated against the funds holder, not the teacher's monitor.
      const holderMonitor = holderAccountId
        ? await this.monitorProfileMapper.findByAccountId(holderAccountId)
        : null;
      if (
        holderMonitor?.handoverFrozenAt &&
        (!holderMonitor.handoverExpiresAt || holderMonitor.handoverExpiresAt.getTime() > nowMs)
      ) {
        this.recordSkip(summary, 'HANDOVER_FROZEN');
        await this.notifyAfterCommit({
          type: 'SKIPPED_HANDOVER_FROZEN',
          targetKey,
          kind,
          holderAccountId,
          parentAccountId,
          classId: null,
        });
        return;
      }
    } else {
      classId = candidate.classId;
      const groupClass = await this.classMapper.findById(classId);
      if (!groupClass) {
        this.recordSkip(summary, 'CLASS_NOT_FOUND');
        return;
      }

      if (groupClass.status !== 'ACTIVE') {
        this.recordSkip(summary, 'GROUP_NOT_ACTIVE');
        return;
      }
      if (groupClass.autoRenewalPaused) {
        this.recordSkip(summary, 'GROUP_AUTO_RENEWAL_PAUSED');
        return;
      }

      const groupTeacherId = groupClass.teacherProfileId;
      if (!groupTeacherId) {
        this.recordSkip(summary, 'GROUP_TEACHER_UNASSIGNED');
        return;
      }
      const groupTeacher = await this.teacherProfileMapper.findById(groupTeacherId);
      if (!groupTeacher) {
        this.recordSkip(summary, 'GROUP_TEACHER_UNASSIGNED');
        return;
      }

      const monitor = await this.monitorProfileMapper.findById(groupClass.monitorProfileId);
      monitorAccountId = monitor?.accountId ?? null;
      holderAccountId = monitorAccountId;
      teacherId = groupTeacherId;
      groupFeePointsPerLesson = groupClass.feePointsPerLesson;

      if (groupTeacher.resignationDate) {
        const dates = nextCycleReservationDates(pattern.slots, nextCycleStartDate);
        if (dates.some((date) => date >= groupTeacher.resignationDate!)) {
          this.recordSkip(summary, 'TEACHER_RESIGNATION');
          await this.notifyAfterCommit({
            type: 'SKIPPED_RESIGNATION',
            targetKey,
            kind,
            holderAccountId: monitorAccountId,
            parentAccountId: null,
            classId,
          });
          return;
        }
      }

      if (
        monitor?.handoverFrozenAt &&
        (!monitor.handoverExpiresAt || monitor.handoverExpiresAt.getTime() > nowMs)
      ) {
        this.recordSkip(summary, 'HANDOVER_FROZEN');
        await this.notifyAfterCommit({
          type: 'SKIPPED_HANDOVER_FROZEN',
          targetKey,
          kind,
          holderAccountId: monitorAccountId,
          parentAccountId: null,
          classId,
        });
        return;
      }
    }

    if (!holderAccountId) {
      this.recordSkip(summary, 'HOLDER_NOT_FOUND');
      return;
    }

    const existing = await this.courseOrderMapper.findAutoRenewalNonCancelled(
      targetKey,
      nextCycleStartDate
    );
    if (existing) {
      this.recordSkip(summary, 'ALREADY_EXISTS');
      return;
    }

    // Resolve the effective unit price and line-item tier id.
    let priceTierId: string | null = null;
    let itemTierPoints: number | null = null;
    let itemTierIcon: string | null = null;
    let pricing: { expectedPoints: number } | { error: 'NO_EFFECTIVE_TIER' };

    if (kind === 'ONE_ON_ONE') {
      const tier = await this.teacherPricingPort.getEffectiveTierOnDate(
        teacherId!,
        nextCycleStartDate
      );
      priceTierId = tier.priceTierId;
      itemTierPoints = tier.pricePoints;
      if (priceTierId && typeof this.priceTierMapper.findById === 'function') {
        try {
          const tierRecord = await this.priceTierMapper.findById(priceTierId);
          itemTierIcon = tierRecord?.icon ?? null;
        } catch {
          itemTierIcon = null;
        }
      }
      pricing = computeRenewalPricing({
        kind,
        lessonCount: pattern.lessonCount,
        tierPoints: tier.pricePoints,
      });
    } else {
      // Group fee is class-locked and unbound from 1v1 price_tiers.
      pricing = computeRenewalPricing({
        kind,
        lessonCount: pattern.lessonCount,
        groupFeePointsPerLesson,
      });
    }

    if (
      'error' in pricing ||
      (kind === 'ONE_ON_ONE' && (!priceTierId || itemTierPoints === null || itemTierPoints <= 0))
    ) {
      this.recordSkip(summary, 'NO_EFFECTIVE_TIER');
      await this.notifyAfterCommit({
        type: 'SKIPPED_NO_EFFECTIVE_TIER',
        targetKey,
        kind,
        holderAccountId: monitorAccountId,
        parentAccountId,
        classId,
      });
      return;
    }

    const expectedPoints = pricing.expectedPoints;

    const transactionResult = await this.runTx(async (client) => {
      // Placeholder boundary: Sunday 00:00 UTC+8 before the next cycle Monday (0/4 style).
      const placeholderBoundary = computeOverdueCancelAt({
        kind,
        nextCycleStartDate,
        reservedSlots: [],
      });

      const order = await this.courseOrderMapper.createAutoRenewalOrderIdempotent(
        {
          orderKind: kind,
          source: 'AUTO_RENEWAL',
          status: 'PENDING_CONFIRM',
          studentProfileId: kind === 'ONE_ON_ONE' ? studentProfileId : null,
          parentAccountId: kind === 'ONE_ON_ONE' ? parentAccountId : null,
          classId: kind === 'GROUP' ? classId : null,
          holderAccountId,
          intendedTeacherProfileId: kind === 'ONE_ON_ONE' ? teacherId : null,
          hasExtraPrepFee: false,
          totalLessons: pattern.lessonCount,
          expectedPoints: kind === 'GROUP' ? null : expectedPoints,
          receivedPoints: expectedPoints,
          hasProof: false,
          renewalCycleStart: nextCycleStartDate,
          renewalTargetKey: targetKey,
          overdueCancelAt: placeholderBoundary,
          holdSkipReason: null,
          createdBy: 'SYSTEM',
        },
        client
      );

      if (!order) {
        return null;
      }

      if (kind === 'ONE_ON_ONE') {
        await this.courseOrderItemMapper.bulkInsert(
          order.id,
          [
            {
              lineNo: 1,
              priceTierId: priceTierId!,
              priceTierPoints: itemTierPoints!,
              lessonCount: pattern.lessonCount,
              allocatedPoints: expectedPoints,
            },
          ],
          client
        );
      }

      let overdueCancelAt = placeholderBoundary;
      let holdSkipReason: string | null = null;
      let holdSkippedWeeks: HoldSkippedWeekInfo[] | null = null;
      let reservedCount = 0;

      if (!this.scheduleHoldPort.isReady()) {
        holdSkipReason = 'HOLD_PORT_NOT_READY';
      } else {
        const reserveResult = await this.scheduleHoldPort.reserveHolds(client, {
          orderId: order.id,
          slotKind: kind,
          teacherId: teacherId ?? '',
          studentProfileId: kind === 'ONE_ON_ONE' ? studentProfileId : null,
          classId: kind === 'GROUP' ? classId : null,
          nextCycleStartUtc8: nextCycleStartDate,
          slots: pattern.slots.flatMap((slot) =>
            [1, 2, 3, 4].map((weekIndex) => ({
              weekday: slot.weekday,
              startSlot: TimeSlotClock.hmToSlotIndex(slot.slotStartAt),
              weekIndex,
            }))
          ),
        });

        reservedCount = reserveResult.reservedSlots.length;
        const skippedWeeks = reserveResult.skippedWeeks ?? [];
        if (reserveResult.reservedSlots.length === 0) {
          holdSkipReason = 'ZERO_FREE_WEEKS';
        } else {
          if (skippedWeeks.length > 0) {
            holdSkipReason = 'PARTIAL_CONFLICT_SKIPPED';
            const firstWeekday =
              pattern.slots.length > 0
                ? Math.min(...pattern.slots.map((slot) => slot.weekday))
                : 1;
            holdSkippedWeeks = skippedWeeks.map((weekIndex) => ({
              weekIndex,
              lessonDate: TimeSlotClock.addDaysIsoDate(
                nextCycleStartDate,
                (weekIndex - 1) * 7 + (firstWeekday - 1)
              ),
              reason: 'CONFLICT_OR_UNAVAILABLE',
            }));
          }
          overdueCancelAt = computeOverdueCancelAt({
            kind,
            nextCycleStartDate,
            reservedSlots: reserveResult.reservedSlots.map((slot) => ({
              lessonStartAt: slot.lessonStartAtUtc8,
            })),
          });
        }
      }

      await this.courseOrderMapper.updateAutoRenewalBoundary(
        order.id,
        { overdueCancelAt, holdSkipReason, holdSkippedWeeks },
        client
      );

      await this.entityStateLogMapper.append(
        {
          entityType: 'COURSE_ORDER',
          entityId: order.id,
          fromStatus: null,
          toStatus: 'PENDING_CONFIRM',
          actorAccountId: null,
          reason: 'AUTO_RENEWAL_CREATE',
          traceId: null,
        },
        client
      );

      return { orderId: order.id, reservedCount, holdSkipReason, holdSkippedWeeks, overdueCancelAt };
    });

    if (!transactionResult) {
      // Unique-index conflict (concurrent/retry): treat as already created.
      this.recordSkip(summary, 'ALREADY_EXISTS');
      return;
    }

    summary.generatedOrderCount += 1;
    summary.reservedHoldCount += transactionResult.reservedCount;

    const iconPatch = itemTierIcon ? { priceTierIcon: itemTierIcon } : {};

    await this.notifyAfterCommit({
      type: 'FIRST_BILL',
      orderId: transactionResult.orderId,
      targetKey,
      kind,
      holderAccountId,
      parentAccountId,
      classId,
      ...iconPatch,
    });

    if (transactionResult.holdSkipReason === 'ZERO_FREE_WEEKS') {
      await this.notifyAfterCommit({
        type: 'ZERO_FREE_WEEKS',
        orderId: transactionResult.orderId,
        targetKey,
        kind,
        holderAccountId,
        parentAccountId,
        classId,
        cycleStart: nextCycleStartDate,
        ...iconPatch,
      });
    } else if (
      transactionResult.holdSkipReason === 'PARTIAL_CONFLICT_SKIPPED' &&
      transactionResult.holdSkippedWeeks &&
      transactionResult.holdSkippedWeeks.length > 0
    ) {
      await this.notifyAfterCommit({
        type: 'PARTIAL_WEEKS_SKIPPED',
        orderId: transactionResult.orderId,
        targetKey,
        kind,
        holderAccountId,
        parentAccountId,
        classId,
        skippedWeeks: transactionResult.holdSkippedWeeks,
        teacherMonitorAccountId: monitorAccountId,
        ...iconPatch,
      });
    }

    if (transactionResult.overdueCancelAt) {
      const overdueCancelAtMs = transactionResult.overdueCancelAt.getTime();
      const remindAtMs =
        kind === 'GROUP'
          ? overdueCancelAtMs +
            GROUP_EARLIEST_START_OFFSET_HOURS * MS_PER_HOUR -
            urgentRemindHours * MS_PER_HOUR
          : overdueCancelAtMs - ONE_ON_ONE_REMIND_LEAD_HOURS * MS_PER_HOUR;

      if (remindAtMs > scanNowMs && remindAtMs - scanNowMs <= MAX_TASK_RELAY_DELAY_MS) {
        await bestEffortScheduleDelayedTask(this.taskDelaySchedulerPort, {
          taskKey: ASYNC_TASK_KEYS.RENEWAL_T48H_REMIND,
          idempotencyKey: buildRenewalT48hIdempotencyKey(transactionResult.orderId),
          scheduleAt: new Date(remindAtMs),
          payload: { orderId: transactionResult.orderId },
        });
      }

      if (
        overdueCancelAtMs > scanNowMs &&
        overdueCancelAtMs - scanNowMs <= MAX_TASK_RELAY_DELAY_MS
      ) {
        await bestEffortScheduleDelayedTask(this.taskDelaySchedulerPort, {
          taskKey: ASYNC_TASK_KEYS.RENEWAL_EXPIRE_VOID,
          idempotencyKey: buildRenewalExpireIdempotencyKey(transactionResult.orderId),
          scheduleAt: transactionResult.overdueCancelAt,
          payload: { orderId: transactionResult.orderId },
        });
      }
    }
  }
}

class FailClosedTeacherPricingStub implements TeacherEffectivePricingPort {
  async getEffectiveTierOnDate(): Promise<{ priceTierId: string | null; pricePoints: number | null }> {
    return { priceTierId: null, pricePoints: null };
  }
}
