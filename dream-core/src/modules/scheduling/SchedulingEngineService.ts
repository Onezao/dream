/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
  generateShortUuid,
} from '@topeetop/shared-core';
import { ClassMapper } from '../../db/ClassMapper.js';
import { ClassStudentMapper } from '../../db/ClassStudentMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import { OperationRecordMapper } from '../../db/OperationRecordMapper.js';
import {
  ScheduleBatchTaskMapper,
  type ScheduleBatchSlotSnapshot,
} from '../../db/ScheduleBatchTaskMapper.js';
import { SlotOverrideMapper } from '../../db/SlotOverrideMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { SubstitutionTicketMapper } from '../../db/SubstitutionTicketMapper.js';
import {
  type CreateTeacherSlotOccupancyDbInput,
  TeacherSlotOccupancyMapper,
} from '../../db/TeacherSlotOccupancyMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type {
  AutoRenewalNotificationPort,
  CourseOrderRecord,
  OrderDeductionPort,
  PreScheduleKind,
  PreScheduledOrderSummaryDto,
  TimeslotRecord,
  TrialForceSubmitAuditPort,
} from '../orders/orders.types.js';
import type { ScheduleHoldPort } from '../orders/ScheduleHoldPort.js';
import type {
  ClassOwnershipQueryPort,
  TeacherOwnershipQueryPort,
} from '../attendance/attendance.types.js';
import {
  assertPostStartConfirmed,
  mergePostStartContext,
} from '../shared/PostStartConfirmHelper.js';
import { CycleAnchorCalculator } from '../shared/CycleAnchorCalculator.js';
import type { SystemConfigService } from '../shared/SystemConfigService.js';
import { z } from 'zod';
import {
  type ClassSchedulePort,
  type ExpandedSlot30m,
  type QuickBookAndOrderInput,
  QuickBookAndOrderSchema,
  type SchedulingActorContext,
  type SchedulingNotificationPort,
  type SchedulingStudentCandidateDto,
  SearchSchedulingStudentCandidatesQuerySchema,
  type SubmitSchedulingBatchInput,
  SubmitSchedulingBatchSchema,
  type TeacherScheduleContext,
  type TeacherScheduleQueryPort,
  TimeSlotClock,
  type UndoableBatchSlotDto,
  type UndoSchedulingBatchInput,
  type UndoSchedulingBatchResult,
  UndoSchedulingBatchSchema,
} from './scheduling.types.js';
import {
  BATCH_UNDO_CROSS_GROUP_WINDOW_MS,
  BATCH_UNDO_OWNER_WINDOW_MS,
  evaluateBatchUndoSlots,
  UNDOABLE_BATCH_MODES,
} from './batchUndoHelper.js';
import {
  type GroupConflictWarning,
  StudentScheduleConflictChecker,
} from './StudentScheduleConflictChecker.js';

export interface SchedulingEngineServiceDeps {
  db?: DatabaseService;
  timeslotMapper?: TimeslotMapper;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  slotOverrideMapper?: SlotOverrideMapper;
  scheduleBatchTaskMapper?: ScheduleBatchTaskMapper;
  studentProfileMapper?: StudentProfileMapper;
  classMapper?: ClassMapper;
  classStudentMapper?: ClassStudentMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  substitutionTicketMapper?: SubstitutionTicketMapper;
  operationRecordMapper?: OperationRecordMapper;
  teacherScheduleQueryPort?: TeacherScheduleQueryPort;
  classSchedulePort?: ClassSchedulePort;
  orderDeductionPort?: OrderDeductionPort;
  scheduleHoldPort?: ScheduleHoldPort;
  teacherOwnershipPort?: TeacherOwnershipQueryPort;
  classOwnershipPort?: ClassOwnershipQueryPort;
  notificationPort?: SchedulingNotificationPort;
  autoRenewalNotificationPort?: AutoRenewalNotificationPort;
  trialForceSubmitAuditPort?: TrialForceSubmitAuditPort;
  studentScheduleConflictChecker?: StudentScheduleConflictChecker;
  systemConfigService?: Pick<SystemConfigService, 'getGlobalCycleAnchorMonday'>;
  cycleAnchorDate?: string;
  now?: () => number;
}

export interface SubmitSchedulingBatchResult {
  batchId: string | null;
  scheduledCount: number;
  heldCount?: number;
  remainingUnscheduledCount: number;
  slotIds: string[];
  replacedRenewalOrderId: string | null;
  preScheduledOrder?: PreScheduledOrderSummaryDto | null;
  idempotent: boolean;
  conflictWarnings?: Array<{ studentProfileId: string; conflictType: '1V1' | 'HOLD' }>;
}

export interface QuickBookAndOrderResult {
  orderId: string;
  batchId: string;
  slotIds: string[];
  priceTierPoints: number;
  crossGroup: boolean;
  idempotent: boolean;
}

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const code = (err as { code?: unknown }).code;
  return code === '23505';
}

/**
 * Core M3D scheduling engine: TEMP_1V1, FIXED_4W, GROUP_4W, GROUP_MAKEUP,
 * 2-step-in-1 quick-book-and-order, and unschedule-to-pool.
 */
export class SchedulingEngineService {
  private readonly db?: DatabaseService;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly occupancyMapper: TeacherSlotOccupancyMapper;
  private readonly slotOverrideMapper: SlotOverrideMapper;
  private readonly scheduleBatchTaskMapper: ScheduleBatchTaskMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly classMapper: ClassMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly substitutionTicketMapper: SubstitutionTicketMapper;
  private readonly operationRecordMapper: OperationRecordMapper;
  private readonly teacherScheduleQueryPort?: TeacherScheduleQueryPort;
  private readonly classSchedulePort?: ClassSchedulePort;
  private readonly orderDeductionPort?: OrderDeductionPort;
  private readonly scheduleHoldPort?: ScheduleHoldPort;
  private readonly teacherOwnershipPort?: TeacherOwnershipQueryPort;
  private readonly classOwnershipPort?: ClassOwnershipQueryPort;
  private readonly notificationPort?: SchedulingNotificationPort;
  private readonly autoRenewalNotificationPort?: AutoRenewalNotificationPort;
  private readonly trialForceSubmitAuditPort?: TrialForceSubmitAuditPort;
  private readonly conflictChecker: StudentScheduleConflictChecker;
  private readonly systemConfigService?: Pick<SystemConfigService, 'getGlobalCycleAnchorMonday'>;
  private readonly defaultCycleAnchorDate: string;
  private readonly now: () => number;

  constructor(deps: SchedulingEngineServiceDeps = {}) {
    this.db = deps.db;
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(this.db);
    this.occupancyMapper = deps.occupancyMapper ?? new TeacherSlotOccupancyMapper(this.db);
    this.slotOverrideMapper = deps.slotOverrideMapper ?? new SlotOverrideMapper(this.db);
    this.scheduleBatchTaskMapper =
      deps.scheduleBatchTaskMapper ?? new ScheduleBatchTaskMapper(this.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(this.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(this.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(this.db);
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper(this.db);
    this.substitutionTicketMapper =
      deps.substitutionTicketMapper ?? new SubstitutionTicketMapper(this.db);
    this.operationRecordMapper = deps.operationRecordMapper ?? new OperationRecordMapper(this.db);
    this.teacherScheduleQueryPort = deps.teacherScheduleQueryPort;
    this.classSchedulePort = deps.classSchedulePort;
    this.orderDeductionPort = deps.orderDeductionPort;
    this.scheduleHoldPort = deps.scheduleHoldPort;
    this.teacherOwnershipPort = deps.teacherOwnershipPort;
    this.classOwnershipPort = deps.classOwnershipPort;
    this.notificationPort = deps.notificationPort;
    this.autoRenewalNotificationPort = deps.autoRenewalNotificationPort;
    this.trialForceSubmitAuditPort = deps.trialForceSubmitAuditPort;
    this.conflictChecker =
      deps.studentScheduleConflictChecker ??
      new StudentScheduleConflictChecker({
        timeslotMapper: this.timeslotMapper,
        occupancyMapper: this.occupancyMapper,
        classStudentMapper: this.classStudentMapper,
      });
    this.systemConfigService = deps.systemConfigService;
    this.defaultCycleAnchorDate = deps.cycleAnchorDate ?? '2026-12-28';
    this.now = deps.now ?? (() => Date.now());
  }

  private async assertNotCurrentCycleWeek4ForNewBatch(
    mode: string,
    slots: Array<{ lessonDate: string }>,
    nowMs: number
  ): Promise<void> {
    if (mode !== 'FIXED_4W' && mode !== 'GROUP_4W') {
      return;
    }
    const todayUtc8 = TimeSlotClock.getTodayDateUtc8(new Date(nowMs));
    const anchor = this.systemConfigService
      ? await this.systemConfigService.getGlobalCycleAnchorMonday()
      : this.defaultCycleAnchorDate;
    const todayCycle = CycleAnchorCalculator.calculateCycle(anchor, todayUtc8);
    if (todayCycle.weekInCycle !== 4) {
      return;
    }
    for (const slot of slots) {
      const slotCycle = CycleAnchorCalculator.calculateCycle(anchor, slot.lessonDate);
      if (slotCycle.cycleIndex === todayCycle.cycleIndex) {
        throw new ApiError(
          'Current cycle is in its final week; new 4-week batch scheduling is not allowed for the current cycle',
          400,
          'CURRENT_CYCLE_WEEK4_FIXED_BLOCKED'
        );
      }
    }
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  private resolveEffectivePriceTier(
    teacherCtx: TeacherScheduleContext | null | undefined,
    lessonDate: string
  ): number | null {
    if (!teacherCtx) {
      return null;
    }
    if (
      teacherCtx.pendingPriceSchedule &&
      lessonDate >= teacherCtx.pendingPriceSchedule.effectiveDate
    ) {
      return teacherCtx.pendingPriceSchedule.toPricePoints;
    }
    return teacherCtx.currentPricePoints ?? null;
  }

  private assertTeacherAvailableForSlots(
    expandedSlots: ExpandedSlot30m[],
    overrides: Array<{ lessonDate: string; slotStartAt: string; overrideType: string }>,
    teacherCtx?: TeacherScheduleContext | null,
    options?: { allowCrossPriceChange?: boolean }
  ): void {
    const overrideMap = new Map(
      overrides.map((o) => [`${o.lessonDate}|${o.slotStartAt}`, o.overrideType])
    );

    for (const slot of expandedSlots) {
      if (teacherCtx?.resignationDate && slot.lessonDate >= teacherCtx.resignationDate) {
        throw new ApiError(
          'Cannot schedule on or after teacher resignation date',
          409,
          'TEACHER_RESIGNATION_BLOCKED'
        );
      }
      if (
        !options?.allowCrossPriceChange &&
        teacherCtx?.pendingPriceSchedule &&
        slot.lessonDate >= teacherCtx.pendingPriceSchedule.effectiveDate
      ) {
        throw new ApiError(
          'Cannot schedule across pending teacher price schedule effective date',
          409,
          'CROSS_PRICE_CYCLE_FORBIDDEN'
        );
      }

      const ovType = overrideMap.get(`${slot.lessonDate}|${slot.slotStartAt}`);
      if (ovType === 'LOCKED_UNAVAILABLE' || ovType === 'LEAVE_UNAVAILABLE') {
        throw new ApiError(
          `Teacher slot ${slot.lessonDate} ${slot.slotStartAt} is unavailable (${ovType})`,
          409,
          'SLOT_CONFLICT_DETECTED'
        );
      }

      if (ovType !== 'TEMP_OPEN' && teacherCtx) {
        const weekday = TimeSlotClock.getWeekdayIso(slot.lessonDate);
        const daySlots =
          teacherCtx.weeklyTemplate[String(weekday) as keyof typeof teacherCtx.weeklyTemplate] ?? [];
        if (!daySlots.includes(slot.slotStartAt)) {
          throw new ApiError(
            `Teacher slot ${slot.lessonDate} ${slot.slotStartAt} is not open in weekly template`,
            409,
            'SLOT_CONFLICT_DETECTED'
          );
        }
      }
    }
  }

  private async resolveConflictMonitorIds(
    classMonitorProfileId: string | null,
    warnings: GroupConflictWarning[]
  ): Promise<string[]> {
    const monitorIds = new Set<string>();
    if (classMonitorProfileId) {
      monitorIds.add(classMonitorProfileId);
    }
    if (this.teacherOwnershipPort) {
      for (const warning of warnings) {
        if (!warning.teacherId) {
          continue;
        }
        try {
          const ownership = await this.teacherOwnershipPort.getTeacherOwnership(
            warning.teacherId
          );
          if (ownership.monitorProfileId) {
            monitorIds.add(ownership.monitorProfileId);
          }
        } catch {
          // Ownership resolution must never fail the committed scheduling transaction.
        }
      }
    }
    return Array.from(monitorIds);
  }

  async submitBatch(
    rawInput: SubmitSchedulingBatchInput,
    actor: SchedulingActorContext
  ): Promise<SubmitSchedulingBatchResult> {
    const input = SubmitSchedulingBatchSchema.parse(rawInput);

    if (actor.role === 'TEACHER') {
      throw new ApiError('Teachers cannot submit scheduling batches', 403, 'FORBIDDEN');
    }

    if (input.preSchedule?.enabled) {
      return this.submitPreScheduleBatch(input, actor);
    }

    if (input.idempotencyKey) {
      const existing = await this.scheduleBatchTaskMapper.findByIdempotencyKey(
        input.idempotencyKey
      );
      if (existing) {
        return {
          batchId: existing.id,
          scheduledCount: existing.scheduledCount,
          remainingUnscheduledCount: existing.remainingUnscheduledCount,
          slotIds: existing.slotSnapshotsJson.map((s) => s.timeslotId),
          replacedRenewalOrderId: existing.replacedRenewalOrderId,
          idempotent: true,
        };
      }
    }

    const nowMs = this.now();
    const todayUtc8 = TimeSlotClock.getTodayDateUtc8(new Date(nowMs));
    const isGroup = input.mode === 'GROUP_4W' || input.mode === 'GROUP_MAKEUP';

    if (!isGroup && !input.studentProfileId) {
      throw new ApiError(
        'studentProfileId is required for 1v1 scheduling',
        400,
        'VALIDATION_ERROR'
      );
    }
    if (isGroup && !input.classId) {
      throw new ApiError('classId is required for group scheduling', 400, 'VALIDATION_ERROR');
    }

    if (input.mode === 'TEMP_1V1') {
      if (input.slots.length < 1 || input.slots.length > 4) {
        throw new ApiError(
          'Temporary 1v1 booking requires 1 to 4 consecutive slots',
          400,
          'OUTSIDE_BOOKING_WINDOW'
        );
      }
      const baseDate = input.slots[0].lessonDate;
      const diff = TimeSlotClock.diffDaysIsoDate(todayUtc8, baseDate);
      if (actor.role === 'PARENT') {
        if (diff < 1 || diff > 7) {
          throw new ApiError(
            'Temporary 1v1 booking must be within 1 to 7 days from today',
            400,
            'OUTSIDE_BOOKING_WINDOW'
          );
        }
      } else if (diff < 0 || diff > 14) {
        throw new ApiError(
          'Temporary 1v1 booking must be within 0 to 14 days from today',
          400,
          'OUTSIDE_BOOKING_WINDOW'
        );
      }
      const sortedIndices = input.slots
        .map((s) => {
          if (s.lessonDate !== baseDate) {
            throw new ApiError(
              'Temporary 1v1 consecutive slots must be on the same date',
              400,
              'OUTSIDE_BOOKING_WINDOW'
            );
          }
          return TimeSlotClock.hmToSlotIndex(s.slotStartAt);
        })
        .sort((a, b) => a - b);
      for (let i = 1; i < sortedIndices.length; i += 1) {
        if (sortedIndices[i] !== sortedIndices[i - 1] + 1) {
          throw new ApiError(
            'Temporary 1v1 booking slots must be consecutive',
            400,
            'OUTSIDE_BOOKING_WINDOW'
          );
        }
      }
      if (diff === 0) {
        const sortedFirstSlotStartAt = TimeSlotClock.slotIndexToHm(sortedIndices[0]);
        if (TimeSlotClock.isSlotExpired(baseDate, sortedFirstSlotStartAt, nowMs)) {
          throw new ApiError(
            'Slot has already started or passed and cannot be booked',
            400,
            'SLOT_EXPIRED',
            { lessonDate: baseDate, slotStartAt: sortedFirstSlotStartAt }
          );
        }
      }
      if (actor.role === 'PARENT') {
        const owned = await this.studentProfileMapper.isOwnedByAccount(
          input.studentProfileId!,
          actor.accountId
        );
        if (!owned) {
          throw new ApiError('Student profile does not belong to current parent', 403, 'FORBIDDEN');
        }
      }
    } else if (input.mode === 'FIXED_4W') {
      if (actor.role === 'PARENT') {
        throw new ApiError('Parents cannot submit 4-week fixed batches', 403, 'FORBIDDEN');
      }
      for (const s of input.slots) {
        if (s.lessonDate < todayUtc8) {
          throw new ApiError(
            'Fixed 4-week scheduling cannot select past dates',
            400,
            'OUTSIDE_BOOKING_WINDOW'
          );
        }
        if (TimeSlotClock.isSlotExpired(s.lessonDate, s.slotStartAt, nowMs)) {
          throw new ApiError(
            'Slot has already started or passed and cannot be booked',
            400,
            'SLOT_EXPIRED',
            { lessonDate: s.lessonDate, slotStartAt: s.slotStartAt }
          );
        }
      }
    } else {
      if (actor.role === 'PARENT') {
        throw new ApiError('Parents cannot submit group class batches', 403, 'FORBIDDEN');
      }
      for (const s of input.slots) {
        if (s.lessonDate < todayUtc8) {
          throw new ApiError(
            'Group scheduling cannot select past dates',
            400,
            'OUTSIDE_BOOKING_WINDOW'
          );
        }
        if (TimeSlotClock.isSlotExpired(s.lessonDate, s.slotStartAt, nowMs)) {
          throw new ApiError(
            'Slot has already started or passed and cannot be booked',
            400,
            'SLOT_EXPIRED',
            { lessonDate: s.lessonDate, slotStartAt: s.slotStartAt }
          );
        }
      }
    }

    await this.assertNotCurrentCycleWeek4ForNewBatch(input.mode, input.slots, nowMs);

    const teacherCtx = this.teacherScheduleQueryPort
      ? await this.teacherScheduleQueryPort.getScheduleContext(input.teacherId)
      : null;

    if (
      input.mode === 'FIXED_4W' &&
      actor.role === 'MONITOR' &&
      !actor.isPermanentMasterAdmin &&
      teacherCtx &&
      teacherCtx.monitorProfileId !== actor.monitorProfileId
    ) {
      throw new ApiError(
        'Monitor cannot schedule 1v1 fixed lessons for a teacher outside their group',
        403,
        'FORBIDDEN_CROSS_MONITOR_FIXED'
      );
    }

    if (input.mode === 'FIXED_4W' && input.priceTierPoints !== undefined) {
      if (
        teacherCtx?.currentPricePoints !== null &&
        teacherCtx?.currentPricePoints !== undefined &&
        input.priceTierPoints !== teacherCtx.currentPricePoints
      ) {
        throw new ApiError(
          'Selected price tier does not match teacher current price tier',
          409,
          'PRICE_TIER_MISMATCH'
        );
      }
    } else if (
      input.mode === 'TEMP_1V1' &&
      actor.role === 'PARENT' &&
      input.priceTierPoints !== undefined
    ) {
      for (const s of input.slots) {
        const effectivePrice = this.resolveEffectivePriceTier(teacherCtx, s.lessonDate);
        if (effectivePrice !== null && input.priceTierPoints !== effectivePrice) {
          throw new ApiError(
            'Selected price tier does not match teacher effective price tier for the lesson date',
            409,
            'PRICE_TIER_MISMATCH'
          );
        }
      }
    }

    // Build expanded 30m slots and lesson units
    const lessonUnits: Array<{
      lessonDate: string;
      slotStartAt: string;
      slotEndAt: string;
      lessonStartAt: Date;
      lessonEndAt: Date;
      slots30m: ExpandedSlot30m[];
    }> = [];
    const allExpanded30m: ExpandedSlot30m[] = [];

    for (const s of input.slots) {
      if (isGroup) {
        const slot60 = TimeSlotClock.computeSlot60m(s.lessonDate, s.slotStartAt);
        lessonUnits.push({
          lessonDate: s.lessonDate,
          slotStartAt: slot60.first.slotStartAt,
          slotEndAt: slot60.slotEndAt,
          lessonStartAt: slot60.lessonStartAt,
          lessonEndAt: slot60.lessonEndAt,
          slots30m: [slot60.first, slot60.second],
        });
        allExpanded30m.push(slot60.first, slot60.second);
      } else {
        const slot30 = TimeSlotClock.computeSlot30m(s.lessonDate, s.slotStartAt);
        lessonUnits.push({
          lessonDate: slot30.lessonDate,
          slotStartAt: slot30.slotStartAt,
          slotEndAt: slot30.slotEndAt,
          lessonStartAt: slot30.lessonStartAt,
          lessonEndAt: slot30.lessonEndAt,
          slots30m: [slot30],
        });
        allExpanded30m.push(slot30);
      }
    }

    allExpanded30m.sort((a, b) =>
      `${a.lessonDate}|${a.slotStartAt}`.localeCompare(`${b.lessonDate}|${b.slotStartAt}`)
    );

    let conflictWarnings: GroupConflictWarning[] = [];
    let classMonitorProfileId: string | null = null;

    const txResult = await this.runTx(async (client) => {
      if (input.idempotencyKey) {
        const existingInTx = await this.scheduleBatchTaskMapper.findByIdempotencyKey(
          input.idempotencyKey,
          client
        );
        if (existingInTx) {
          return {
            batchId: existingInTx.id,
            scheduledCount: existingInTx.scheduledCount,
            remainingUnscheduledCount: existingInTx.remainingUnscheduledCount,
            slotIds: existingInTx.slotSnapshotsJson.map((s) => s.timeslotId),
            replacedRenewalOrderId: existingInTx.replacedRenewalOrderId,
            idempotent: true,
          };
        }
      }

      let replacedRenewalOrderId: string | null = null;
      if (input.mode === 'FIXED_4W' && this.orderDeductionPort && input.studentProfileId) {
        const renewalCheck = await this.orderDeductionPort.checkActiveAutoRenewalOrders(
          client,
          input.studentProfileId
        );
        if (renewalCheck.hasProofPendingOrder) {
          throw new ApiError(
            'Active auto-renewal order has uploaded proof pending review',
            409,
            'RENEWAL_PROOF_PENDING_REVIEW'
          );
        }
        for (const renewalOrderId of renewalCheck.pendingOrderIds) {
          if (this.scheduleHoldPort && this.scheduleHoldPort.isReady()) {
            await this.scheduleHoldPort.releaseHolds(
              client,
              renewalOrderId,
              'REPLACED_BY_FIXED_BATCH'
            );
          }
          await this.orderDeductionPort.cancelOrderWithClient(
            client,
            renewalOrderId,
            actor.accountId,
            'REPLACED_BY_FIXED_BATCH'
          );
          replacedRenewalOrderId = renewalOrderId;
        }
      }

      // Lock order: 1. classes FOR SHARE -> 2. student_profiles FOR UPDATE (sorted ASC)
      const studentIdsToLock: string[] = [];
      if (isGroup && input.classId) {
        const cls = await this.classMapper.findByIdForShare(input.classId, client);
        if (!cls) {
          throw new ApiError('Group class not found', 404, 'CLASS_NOT_FOUND');
        }
        if (cls.teacherProfileId !== input.teacherId) {
          throw new ApiError(
            'Group class teacher does not match the assigned teacher',
            409,
            'INVALID_TIMESLOT_STATE'
          );
        }
        if (actor.role === 'MONITOR' && cls.monitorProfileId !== actor.monitorProfileId) {
          throw new ApiError(
            'Monitor cannot schedule group classes outside their own class',
            403,
            'FORBIDDEN_CROSS_MONITOR_ACTION'
          );
        }
        classMonitorProfileId = cls.monitorProfileId;
        const members = await this.classStudentMapper.listByClassId(
          input.classId,
          ['ACTIVE'],
          client
        );
        for (const m of members) {
          studentIdsToLock.push(m.studentProfileId);
        }
      } else if (input.studentProfileId) {
        studentIdsToLock.push(input.studentProfileId);
      }

      const sortedStudentIds = [...new Set(studentIdsToLock)].sort((a, b) => a.localeCompare(b));
      for (const sid of sortedStudentIds) {
        const st = await this.studentProfileMapper.findByIdForUpdate(sid, client);
        if (!st) {
          throw new ApiError(`Student profile '${sid}' not found`, 404, 'STUDENT_NOT_FOUND');
        }
      }

      // 3. Lock overrides & validate teacher availability + resignation + cross-price
      const overrides = await this.slotOverrideMapper.lockByTeacherSlots(
        input.teacherId,
        allExpanded30m.map((s) => ({ lessonDate: s.lessonDate, slotStartAt: s.slotStartAt })),
        client
      );
      this.assertTeacherAvailableForSlots(allExpanded30m, overrides, teacherCtx, {
        allowCrossPriceChange: input.mode === 'TEMP_1V1',
      });

      // 4. Student overlap checks (under student_profiles FOR UPDATE)
      if (isGroup) {
        conflictWarnings = await this.conflictChecker.collectGroupWarnings(
          sortedStudentIds,
          allExpanded30m,
          client
        );
      } else {
        await this.conflictChecker.assertNoOverlap(sortedStudentIds, allExpanded30m, client);
      }

      // 5. FIFO lock UNSCHEDULED timeslots
      let lockedTimeslots: TimeslotRecord[];
      if (isGroup) {
        lockedTimeslots = await this.timeslotMapper.lockUnscheduledGroupByClassLimit(
          input.classId!,
          lessonUnits.length,
          client
        );
      } else if (input.mode === 'TEMP_1V1' && (actor.role === 'MONITOR' || actor.role === 'ADMIN')) {
        const preferredTier =
          input.priceTierPoints ??
          this.resolveEffectivePriceTier(teacherCtx, lessonUnits[0].lessonDate) ??
          null;
        lockedTimeslots = await this.timeslotMapper.lockUnscheduled1v1ForTempCrossTier(
          input.studentProfileId!,
          preferredTier,
          lessonUnits.length,
          client
        );
      } else if (input.mode === 'TEMP_1V1' && actor.role === 'PARENT') {
        const tierGroups = new Map<string, { tier: number | null; indices: number[] }>();
        for (let i = 0; i < lessonUnits.length; i += 1) {
          const tier =
            this.resolveEffectivePriceTier(teacherCtx, lessonUnits[i].lessonDate) ??
            input.priceTierPoints ??
            null;
          const key = tier === null ? 'NULL' : String(tier);
          const group = tierGroups.get(key);
          if (group) {
            group.indices.push(i);
          } else {
            tierGroups.set(key, { tier, indices: [i] });
          }
        }
        lockedTimeslots = new Array<TimeslotRecord>(lessonUnits.length);
        let lockedTotal = 0;
        for (const group of tierGroups.values()) {
          const groupLocked = await this.timeslotMapper.lockUnscheduled1v1ForScheduling(
            input.studentProfileId!,
            group.tier,
            group.indices.length,
            client
          );
          if (groupLocked.length < group.indices.length) {
            throw new ApiError(
              'Insufficient unscheduled timeslots in pool',
              409,
              'INSUFFICIENT_UNSCHEDULED_TS'
            );
          }
          for (let j = 0; j < group.indices.length; j += 1) {
            lockedTimeslots[group.indices[j]] = groupLocked[j];
            lockedTotal += 1;
          }
        }
        if (lockedTotal < lessonUnits.length) {
          throw new ApiError(
            'Insufficient unscheduled timeslots in pool',
            409,
            'INSUFFICIENT_UNSCHEDULED_TS'
          );
        }
      } else {
        lockedTimeslots = await this.timeslotMapper.lockUnscheduled1v1ForScheduling(
          input.studentProfileId!,
          input.priceTierPoints ?? teacherCtx?.currentPricePoints ?? null,
          lessonUnits.length,
          client
        );
      }

      if (lockedTimeslots.length < lessonUnits.length) {
        throw new ApiError(
          'Insufficient unscheduled timeslots in pool',
          409,
          'INSUFFICIENT_UNSCHEDULED_TS'
        );
      }

      const batchId = generateShortUuid();
      const occupancyInputs: CreateTeacherSlotOccupancyDbInput[] = [];
      const snapshots: ScheduleBatchSlotSnapshot[] = [];
      const scheduleKind = input.mode === 'TEMP_1V1' ? 'TEMP' : 'FIXED';

      for (let i = 0; i < lessonUnits.length; i += 1) {
        const unit = lessonUnits[i];
        const ts = lockedTimeslots[i];

        await this.timeslotMapper.markScheduled(
          {
            id: ts.id,
            scheduleKind,
            lessonDate: unit.lessonDate,
            slotStartAt: unit.slotStartAt,
            slotEndAt: unit.slotEndAt,
            lessonStartAt: unit.lessonStartAt,
            lessonEndAt: unit.lessonEndAt,
            originalTeacherId: input.teacherId,
            currentTeacherId: input.teacherId,
            actualStudentProfileId: isGroup ? null : input.studentProfileId!,
            scheduleBatchId: batchId,
          },
          client
        );

        for (const half of unit.slots30m) {
          occupancyInputs.push({
            teacherId: input.teacherId,
            lessonDate: half.lessonDate,
            slotStartAt: half.slotStartAt,
            slotEndAt: half.slotEndAt,
            lessonStartAt: half.lessonStartAt,
            lessonEndAt: half.lessonEndAt,
            occupancyKind: 'LESSON_PRIMARY',
            timeslotId: ts.id,
          });
        }

        snapshots.push({
          timeslotId: ts.id,
          lessonDate: unit.lessonDate,
          slotStartAt: unit.slotStartAt,
          slotEndAt: unit.slotEndAt,
          orderId: ts.orderId,
        });
      }

      occupancyInputs.sort((a, b) =>
        `${a.lessonDate}|${a.slotStartAt}`.localeCompare(`${b.lessonDate}|${b.slotStartAt}`)
      );

      try {
        await this.occupancyMapper.insertOccupanciesStrict(occupancyInputs, client);
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw new ApiError(
            'Requested slot conflicts with an existing occupancy',
            409,
            'SLOT_CONFLICT_DETECTED'
          );
        }
        throw err;
      }

      if (isGroup && input.classId && this.classSchedulePort) {
        await this.classSchedulePort.syncFirstScheduledAt(client, input.classId);
      }

      const remainingUnscheduledCount = !isGroup && input.studentProfileId
        ? Math.max(
            0,
            (await this.timeslotMapper.countEffectiveByStudent(input.studentProfileId, client)) -
              lessonUnits.length
          )
        : 0;

      await this.scheduleBatchTaskMapper.insert(
        {
          id: batchId,
          idempotencyKey: input.idempotencyKey ?? null,
          batchMode: input.mode,
          operatorId: actor.accountId,
          operatorRole: actor.role,
          teacherId: input.teacherId,
          studentProfileId: input.studentProfileId ?? null,
          classId: input.classId ?? null,
          priceTierPoints: input.priceTierPoints ?? teacherCtx?.currentPricePoints ?? null,
          scheduledCount: lessonUnits.length,
          remainingUnscheduledCount,
          replacedRenewalOrderId,
          slotSnapshotsJson: snapshots,
        },
        client
      );

      await this.entityStateLogMapper.append(
        {
          entityType: 'SCHEDULE_BATCH',
          entityId: batchId,
          fromStatus: 'UNSCHEDULED',
          toStatus: 'SCHEDULED',
          actorAccountId: actor.accountId,
          reason: input.mode,
          contextJson: {
            teacherId: input.teacherId,
            scheduledCount: lessonUnits.length,
            replacedRenewalOrderId,
          },
        },
        client
      );

      if (input.mode === 'GROUP_MAKEUP' && input.classId) {
        await this.entityStateLogMapper.append(
          {
            entityType: 'CLASS',
            entityId: input.classId,
            fromStatus: null,
            toStatus: 'GROUP_MAKEUP_SCHEDULED',
            actorAccountId: actor.accountId,
            reason: 'GROUP_MAKEUP_SCHEDULED',
            contextJson: {
              action: 'GROUP_MAKEUP_SCHEDULED',
              batchId,
              timeslotIds: snapshots.map((s) => s.timeslotId),
              scheduledCount: lessonUnits.length,
              remainingUnscheduledCount,
            },
          },
          client
        );
      }

      return {
        batchId,
        scheduledCount: lessonUnits.length,
        remainingUnscheduledCount,
        slotIds: snapshots.map((s) => s.timeslotId),
        replacedRenewalOrderId,
        idempotent: false,
        conflictWarnings: conflictWarnings.map((w) => ({
          studentProfileId: w.studentProfileId,
          conflictType: w.type,
        })),
      };
    });

    const targetMonitorProfileId = teacherCtx?.monitorProfileId ?? null;
    const crossGroup =
      (actor.role === 'MONITOR' &&
        targetMonitorProfileId !== null &&
        targetMonitorProfileId !== actor.monitorProfileId) ||
      (actor.role === 'ADMIN' && targetMonitorProfileId !== null);
    const firstLessonStartAtMs =
      allExpanded30m.length > 0 ? allExpanded30m[0].lessonStartAt.getTime() : null;
    const slotSummary =
      allExpanded30m.length > 0
        ? allExpanded30m
            .slice(0, 3)
            .map((s) => `${s.lessonDate} ${s.slotStartAt}-${s.slotEndAt}`)
            .join('; ') + (allExpanded30m.length > 3 ? ` (+${allExpanded30m.length - 3})` : '')
        : null;

    if (!txResult.idempotent && this.notificationPort) {
      try {
        await this.notificationPort.notifyBatchScheduled({
          teacherId: input.teacherId,
          batchId: txResult.batchId,
          mode: input.mode,
          scheduledCount: txResult.scheduledCount,
          crossGroup,
          targetMonitorProfileId,
          actorAccountId: actor.accountId,
          actorName: actor.accountName ?? actor.accountId,
          studentProfileId: input.studentProfileId ?? null,
          slotSummary,
          classId: input.classId ?? null,
          replacedRenewalOrderId: txResult.replacedRenewalOrderId,
          firstLessonStartAtMs,
        });
      } catch {
        // Post-commit notification must not fail committed scheduling transaction
      }
    }

    if (!txResult.idempotent && conflictWarnings.length > 0 && this.notificationPort) {
      try {
        const notifyMonitorProfileIds = await this.resolveConflictMonitorIds(
          classMonitorProfileId,
          conflictWarnings
        );
        await this.notificationPort.notifyScheduleConflicts({
          classId: input.classId!,
          batchId: txResult.batchId,
          actorAccountId: actor.accountId,
          conflicts: conflictWarnings.map((w) => ({
            studentProfileId: w.studentProfileId,
            conflictType: w.type,
            lessonDate: w.lessonDate,
            slotStartAt: w.slotStartAt,
          })),
          notifyMonitorProfileIds,
          firstLessonStartAtMs,
        });
      } catch {
        // Post-commit conflict notification must not fail committed scheduling transaction
      }
    }

    return txResult;
  }

  private resolveEffectivePriceTierInfo(
    teacherCtx: TeacherScheduleContext | null | undefined,
    lessonDate: string
  ): { tierId: string; points: number } | null {
    if (!teacherCtx) {
      return null;
    }
    if (
      teacherCtx.pendingPriceSchedule &&
      lessonDate >= teacherCtx.pendingPriceSchedule.effectiveDate
    ) {
      return {
        tierId: teacherCtx.pendingPriceSchedule.toPriceTierId,
        points: teacherCtx.pendingPriceSchedule.toPricePoints,
      };
    }
    if (teacherCtx.currentPriceTierId && teacherCtx.currentPricePoints !== null) {
      return {
        tierId: teacherCtx.currentPriceTierId,
        points: teacherCtx.currentPricePoints,
      };
    }
    return null;
  }

  private toPreScheduledOrderSummary(order: CourseOrderRecord): PreScheduledOrderSummaryDto {
    return {
      id: order.id,
      source: order.source,
      preScheduleKind: order.preScheduleKind ?? 'FIXED',
      status: order.status,
      totalLessons: order.totalLessons,
      expectedPoints: order.expectedPoints,
      receivedPoints: order.receivedPoints,
      overdueCancelAt: order.overdueCancelAt ? order.overdueCancelAt.toISOString() : null,
    };
  }

  private async submitPreScheduleBatch(
    input: ReturnType<typeof SubmitSchedulingBatchSchema.parse>,
    actor: SchedulingActorContext
  ): Promise<SubmitSchedulingBatchResult> {
    const preConfig = input.preSchedule!;
    if (input.mode !== 'FIXED_4W' && input.mode !== 'TEMP_1V1') {
      throw new ApiError(
        'Pre-schedule hold is only supported for 1v1 scheduling modes',
        400,
        'PRE_SCHEDULE_MODE_UNSUPPORTED'
      );
    }
    if (!input.studentProfileId) {
      throw new ApiError(
        'studentProfileId is required for 1v1 pre-schedule hold',
        400,
        'VALIDATION_ERROR'
      );
    }
    if (!this.orderDeductionPort?.createPreScheduledOrderWithClient) {
      throw new ApiError('Order deduction port is not configured', 503, 'GUARD_NOT_READY');
    }
    if (!this.scheduleHoldPort || !this.scheduleHoldPort.isReady()) {
      throw new ApiError('Schedule hold port is not ready', 503, 'GUARD_NOT_READY');
    }

    const teacherCtx = this.teacherScheduleQueryPort
      ? await this.teacherScheduleQueryPort.getScheduleContext(input.teacherId)
      : null;

    const isAdminActor = actor.role === 'ADMIN' || actor.isPermanentMasterAdmin === true;
    const isResponsibleMonitor =
      actor.role === 'MONITOR' &&
      teacherCtx !== null &&
      actor.monitorProfileId != null &&
      teacherCtx.monitorProfileId === actor.monitorProfileId;
    if (!isAdminActor && !isResponsibleMonitor) {
      throw new ApiError(
        'Only an administrator or the teacher responsible monitor can create pre-schedule holds',
        403,
        'FORBIDDEN_PRE_SCHEDULE_TEACHER'
      );
    }

    const preScheduleKind: PreScheduleKind = input.mode === 'FIXED_4W' ? 'FIXED' : 'TEMP';
    const nowMs = this.now();
    await this.assertNotCurrentCycleWeek4ForNewBatch(input.mode, input.slots, nowMs);
    const minLeadMs = preScheduleKind === 'FIXED' ? 24 * 3_600_000 : 3 * 3_600_000;

    // Build & sort requested 30m slots chronologically (lessonStartAt ASC)
    const lessonUnits = input.slots
      .map((s) => TimeSlotClock.computeSlot30m(s.lessonDate, s.slotStartAt))
      .sort((a, b) => a.lessonStartAt.getTime() - b.lessonStartAt.getTime());

    // Validate uniform effective price tier across all requested slots (no crossing pending price change)
    let effectiveTier: { tierId: string; points: number } | null = null;
    for (const unit of lessonUnits) {
      const tier = this.resolveEffectivePriceTierInfo(teacherCtx, unit.lessonDate);
      if (!tier) {
        throw new ApiError(
          'Teacher has no effective price tier for the selected date',
          409,
          'NO_EFFECTIVE_TIER'
        );
      }
      if (effectiveTier === null) {
        effectiveTier = tier;
      } else if (effectiveTier.points !== tier.points) {
        throw new ApiError(
          'Pre-schedule slots cannot cross a pending teacher price change date',
          400,
          'PRE_SCHEDULE_CROSS_PRICE_CHANGE'
        );
      }
    }
    const resolvedTier = effectiveTier!;

    const txResult = await this.runTx((client) =>
      this.submitPreScheduleBatchWithClient(client, {
        input,
        actor,
        teacherCtx,
        isAdminActor,
        preScheduleKind,
        lessonUnits,
        resolvedTier,
        minLeadMs,
        nowMs,
      })
    );

    // 9. Post-commit notifications
    // Only formally scheduled K slots notify the teacher. Held gap slots NEVER notify teacher.
    if (
      !txResult.result.idempotent &&
      txResult.result.scheduledCount > 0 &&
      txResult.result.batchId &&
      this.notificationPort
    ) {
      const slotSummary =
        txResult.scheduledUnits
          .slice(0, 3)
          .map((s) => `${s.lessonDate} ${s.slotStartAt}-${s.slotEndAt}`)
          .join('; ') +
        (txResult.scheduledUnits.length > 3 ? ` (+${txResult.scheduledUnits.length - 3})` : '');
      try {
        await this.notificationPort.notifyBatchScheduled({
          teacherId: input.teacherId,
          batchId: txResult.result.batchId,
          mode: input.mode,
          scheduledCount: txResult.result.scheduledCount,
          crossGroup: false,
          targetMonitorProfileId: teacherCtx?.monitorProfileId ?? null,
          actorAccountId: actor.accountId,
          actorName: actor.accountName ?? actor.accountId,
          studentProfileId: input.studentProfileId ?? null,
          slotSummary,
          classId: null,
          replacedRenewalOrderId: txResult.result.replacedRenewalOrderId,
          firstLessonStartAtMs: txResult.scheduledUnits[0]?.lessonStartAt.getTime() ?? null,
        });
      } catch {
        // Post-commit notification must not fail committed scheduling transaction
      }
    }

    // Dispatch PRE_SCHEDULE_CREATED to formal student's parent (trial student skips parent notification)
    if (
      !txResult.result.idempotent &&
      txResult.createdOrder &&
      txResult.createdOrder.parentAccountId &&
      this.autoRenewalNotificationPort
    ) {
      try {
        await this.autoRenewalNotificationPort.dispatchAfterCommit({
          type: 'PRE_SCHEDULE_CREATED',
          orderId: txResult.createdOrder.id,
          targetKey: `PRE_SCHED_CREATED:${txResult.createdOrder.id}`,
          kind: 'ONE_ON_ONE',
          holderAccountId: txResult.createdOrder.holderAccountId,
          parentAccountId: txResult.createdOrder.parentAccountId,
          classId: null,
          overdueCancelAt: txResult.createdOrder.overdueCancelAt,
        });
      } catch {
        // Post-commit parent notification must not fail committed transaction
      }
    }

    // Dispatch R3A trial force-submit audit notification to active admins (post-commit only)
    if (
      !txResult.result.idempotent &&
      txResult.createdOrder &&
      txResult.createdOrder.forceSubmitReason &&
      txResult.createdOrder.expectedPoints !== null &&
      txResult.createdOrder.receivedPoints !== txResult.createdOrder.expectedPoints &&
      actor.role === 'MONITOR' &&
      txResult.studentStatus === 'UNBOUND' &&
      this.trialForceSubmitAuditPort
    ) {
      try {
        await this.trialForceSubmitAuditPort.notifyAfterCommit({
          orderId: txResult.createdOrder.id,
          studentProfileId: txResult.createdOrder.studentProfileId ?? input.studentProfileId!,
          studentCanonicalName: txResult.studentCanonicalName ?? input.studentProfileId!,
          actorAccountId: actor.accountId,
          actorRole: 'MONITOR',
          monitorName: actor.accountName ?? actor.accountId,
          totalLessons: txResult.createdOrder.totalLessons,
          expectedPoints: txResult.createdOrder.expectedPoints,
          receivedPoints: txResult.createdOrder.receivedPoints,
          pointsDelta:
            txResult.createdOrder.receivedPoints - txResult.createdOrder.expectedPoints,
          forceReason: txResult.createdOrder.forceSubmitReason,
        });
      } catch {
        // Post-commit audit notification must not fail committed scheduling transaction
      }
    }

    return txResult.result;
  }

  /**
   * Executes a pre-schedule batch (pure HOLD or hybrid K>0) inside an existing DB transaction client.
   * Reused by {@link submitPreScheduleBatch} and atomic cross-module workflows.
   */
  async submitPreScheduleBatchWithClient(
    client: PoolClient,
    params: {
      input: ReturnType<typeof SubmitSchedulingBatchSchema.parse>;
      actor: SchedulingActorContext;
      teacherCtx: TeacherScheduleContext | null;
      isAdminActor: boolean;
      preScheduleKind: PreScheduleKind;
      lessonUnits: ExpandedSlot30m[];
      resolvedTier: { tierId: string; points: number };
      minLeadMs: number;
      nowMs: number;
    }
  ): Promise<{
    result: SubmitSchedulingBatchResult;
    createdOrder: CourseOrderRecord | null;
    scheduledUnits: ExpandedSlot30m[];
    studentStatus: string | null;
    studentCanonicalName: string | null;
  }> {
    const {
      input,
      actor,
      teacherCtx,
      isAdminActor,
      preScheduleKind,
      lessonUnits,
      resolvedTier,
      minLeadMs,
      nowMs,
    } = params;
    const preConfig = input.preSchedule!;
      // 1. Idempotency check FIRST (handles both pure pre-schedule K=0 and hybrid K>0)
      if (input.idempotencyKey) {
        const existingOrder = this.orderDeductionPort!.findPreScheduledByIdempotencyKey
          ? await this.orderDeductionPort!.findPreScheduledByIdempotencyKey(
              client,
              input.idempotencyKey
            )
          : null;
        const existingBatch = await this.scheduleBatchTaskMapper.findByIdempotencyKey(
          input.idempotencyKey,
          client
        );
        if (existingOrder || existingBatch) {
          return {
            result: {
              batchId: existingBatch?.id ?? null,
              scheduledCount: existingBatch?.scheduledCount ?? 0,
              heldCount: existingOrder?.totalLessons ?? 0,
              remainingUnscheduledCount: existingBatch?.remainingUnscheduledCount ?? 0,
              slotIds: existingBatch?.slotSnapshotsJson.map((s) => s.timeslotId) ?? [],
              replacedRenewalOrderId: existingBatch?.replacedRenewalOrderId ?? null,
              preScheduledOrder: existingOrder
                ? this.toPreScheduledOrderSummary(existingOrder)
                : null,
              idempotent: true,
            } satisfies SubmitSchedulingBatchResult,
            createdOrder: null as CourseOrderRecord | null,
            scheduledUnits: [] as ExpandedSlot30m[],
            studentStatus: null as string | null,
            studentCanonicalName: null as string | null,
          };
        }
      }

      // 2. Duplicate pre-schedule check (non-blocking confirmation gate)
      if (
        !preConfig.confirmDuplicatePreSchedule &&
        this.orderDeductionPort!.findActivePreScheduledByStudentTeacher
      ) {
        const duplicates = await this.orderDeductionPort!.findActivePreScheduledByStudentTeacher(
          client,
          input.studentProfileId!,
          input.teacherId,
          preScheduleKind
        );
        if (duplicates.length > 0) {
          throw new ApiError(
            'An active pre-schedule order already exists for this student, teacher, and kind',
            409,
            'DUPLICATE_PRE_SCHEDULE_CONFIRM_REQUIRED',
            {
              existingOrders: duplicates.map((o) => ({
                id: o.id,
                totalLessons: o.totalLessons,
                overdueCancelAt: o.overdueCancelAt ? o.overdueCancelAt.toISOString() : null,
              })),
            }
          );
        }
      }

      // 3. Strict lock order: student -> overrides -> unscheduled TS (FIFO) -> occupancies
      const student = await this.studentProfileMapper.findByIdForUpdate(
        input.studentProfileId!,
        client
      );
      if (!student) {
        throw new ApiError(
          `Student profile '${input.studentProfileId}' not found`,
          404,
          'STUDENT_NOT_FOUND'
        );
      }

      const overrides = await this.slotOverrideMapper.lockByTeacherSlots(
        input.teacherId,
        lessonUnits.map((s) => ({ lessonDate: s.lessonDate, slotStartAt: s.slotStartAt })),
        client
      );
      this.assertTeacherAvailableForSlots(lessonUnits, overrides, teacherCtx, {
        allowCrossPriceChange: true,
      });

      // 4. Mode-1 hybrid split: allocate earliest K slots to existing same-tier unscheduled TS
      //    (strictly BEFORE locking occupancies via conflictChecker to prevent deadlocks)
      const useCredits = preConfig.useExistingSameTierCredits !== false;
      const lockedTimeslots = useCredits
        ? await this.timeslotMapper.lockUnscheduled1v1ForScheduling(
            input.studentProfileId!,
            resolvedTier.points,
            lessonUnits.length,
            client
          )
        : [];
      const formalCount = lockedTimeslots.length;
      const formalUnits = lessonUnits.slice(0, formalCount);
      const heldUnits = lessonUnits.slice(formalCount);

      await this.conflictChecker.assertNoOverlap([input.studentProfileId!], lessonUnits, client);

      // 5. Validate lead times for gap hold slots
      for (const unit of heldUnits) {
        if (unit.lessonStartAt.getTime() - nowMs < minLeadMs) {
          throw new ApiError(
            preScheduleKind === 'FIXED'
              ? 'Fixed pre-schedule hold requires at least 24 hours lead time'
              : 'Temporary pre-schedule hold requires at least 3 hours lead time',
            400,
            preScheduleKind === 'FIXED'
              ? 'PRE_SCHEDULE_TOO_CLOSE_FIXED'
              : 'PRE_SCHEDULE_TOO_CLOSE_TEMP'
          );
        }
      }

      // 6. Auto-renewal conflict handling (FIXED_4W with gap holds)
      let replacedRenewalOrderId: string | null = null;
      if (input.mode === 'FIXED_4W' && this.orderDeductionPort && input.studentProfileId) {
        const renewalCheck = await this.orderDeductionPort.checkActiveAutoRenewalOrders(
          client,
          input.studentProfileId
        );
        if (renewalCheck.hasProofPendingOrder) {
          throw new ApiError(
            'Active auto-renewal order has uploaded proof pending review',
            409,
            'AUTO_RENEWAL_PROOF_PENDING'
          );
        }
        for (const renewalOrderId of renewalCheck.pendingOrderIds) {
          if (this.scheduleHoldPort && this.scheduleHoldPort.isReady()) {
            await this.scheduleHoldPort.releaseHolds(
              client,
              renewalOrderId,
              'REPLACED_BY_FIXED_BATCH'
            );
          }
          await this.orderDeductionPort.cancelOrderWithClient(
            client,
            renewalOrderId,
            actor.accountId,
            'REPLACED_BY_FIXED_BATCH'
          );
          replacedRenewalOrderId = renewalOrderId;
        }
      }

      // 7. Create PRE_SCHEDULED order and reserve PRE_SCHEDULE_HOLD occupancies for gap slots
      let createdOrder: CourseOrderRecord | null = null;
      if (heldUnits.length > 0) {
        const earliestHoldStartMs = heldUnits[0].lessonStartAt.getTime();
        const overdueCancelAt =
          preScheduleKind === 'FIXED'
            ? new Date(
                Math.min(nowMs + 48 * 3_600_000, earliestHoldStartMs - 24 * 3_600_000)
              )
            : new Date(earliestHoldStartMs - 3 * 3_600_000);

        createdOrder = await this.orderDeductionPort!.createPreScheduledOrderWithClient!(client, {
          studentProfileId: input.studentProfileId!,
          teacherProfileId: input.teacherId,
          preScheduleKind,
          priceTierId: resolvedTier.tierId,
          priceTierPoints: resolvedTier.points,
          lessonCount: heldUnits.length,
          hasExtraPrepFee: Boolean(preConfig.hasExtraPrepFee),
          receivedPoints: preConfig.receivedPoints,
          forceSubmit: Boolean(preConfig.forceSubmit),
          forceReason: preConfig.forceReason,
          overdueCancelAt,
          idempotencyKey: input.idempotencyKey ?? null,
          actorAccountId: actor.accountId,
          actorRole: isAdminActor ? 'ADMIN' : 'MONITOR',
        });

        await this.scheduleHoldPort!.reserveExplicitHolds(client, {
          orderId: createdOrder.id,
          occupancyKind: 'PRE_SCHEDULE_HOLD',
          teacherId: input.teacherId,
          studentProfileId: input.studentProfileId!,
          slots: heldUnits.map((u) => ({
            lessonDate: u.lessonDate,
            slotStartAt: u.slotStartAt,
          })),
        });
      }

      // 8. Schedule formal K slots (if K > 0) & record batch linked to preScheduledOrderId
      let batchId: string | null = null;
      const snapshots: ScheduleBatchSlotSnapshot[] = [];
      let remainingUnscheduledCount = 0;

      if (formalCount > 0) {
        batchId = generateShortUuid();
        const occupancyInputs: CreateTeacherSlotOccupancyDbInput[] = [];
        const scheduleKind = input.mode === 'TEMP_1V1' ? 'TEMP' : 'FIXED';

        for (let i = 0; i < formalCount; i += 1) {
          const unit = formalUnits[i];
          const ts = lockedTimeslots[i];

          await this.timeslotMapper.markScheduled(
            {
              id: ts.id,
              scheduleKind,
              lessonDate: unit.lessonDate,
              slotStartAt: unit.slotStartAt,
              slotEndAt: unit.slotEndAt,
              lessonStartAt: unit.lessonStartAt,
              lessonEndAt: unit.lessonEndAt,
              originalTeacherId: input.teacherId,
              currentTeacherId: input.teacherId,
              actualStudentProfileId: input.studentProfileId!,
              scheduleBatchId: batchId,
            },
            client
          );

          occupancyInputs.push({
            teacherId: input.teacherId,
            lessonDate: unit.lessonDate,
            slotStartAt: unit.slotStartAt,
            slotEndAt: unit.slotEndAt,
            lessonStartAt: unit.lessonStartAt,
            lessonEndAt: unit.lessonEndAt,
            occupancyKind: 'LESSON_PRIMARY',
            timeslotId: ts.id,
          });

          snapshots.push({
            timeslotId: ts.id,
            lessonDate: unit.lessonDate,
            slotStartAt: unit.slotStartAt,
            slotEndAt: unit.slotEndAt,
            orderId: ts.orderId,
          });
        }

        occupancyInputs.sort((a, b) =>
          `${a.lessonDate}|${a.slotStartAt}`.localeCompare(`${b.lessonDate}|${b.slotStartAt}`)
        );

        try {
          await this.occupancyMapper.insertOccupanciesStrict(occupancyInputs, client);
        } catch (err) {
          if (isPgUniqueViolation(err)) {
            throw new ApiError(
              'Requested slot conflicts with an existing occupancy',
              409,
              'SLOT_CONFLICT_DETECTED'
            );
          }
          throw err;
        }

        remainingUnscheduledCount = Math.max(
          0,
          (await this.timeslotMapper.countEffectiveByStudent(input.studentProfileId!, client)) -
            formalCount
        );

        await this.scheduleBatchTaskMapper.insert(
          {
            id: batchId,
            idempotencyKey: input.idempotencyKey ?? null,
            batchMode: input.mode,
            operatorId: actor.accountId,
            operatorRole: actor.role,
            teacherId: input.teacherId,
            studentProfileId: input.studentProfileId!,
            classId: null,
            priceTierPoints: resolvedTier.points,
            scheduledCount: formalCount,
            remainingUnscheduledCount,
            replacedRenewalOrderId,
            preScheduledOrderId: createdOrder?.id ?? null,
            slotSnapshotsJson: snapshots,
          },
          client
        );

        await this.entityStateLogMapper.append(
          {
            entityType: 'SCHEDULE_BATCH',
            entityId: batchId,
            fromStatus: 'UNSCHEDULED',
            toStatus: 'SCHEDULED',
            actorAccountId: actor.accountId,
            reason: input.mode,
            contextJson: {
              teacherId: input.teacherId,
              scheduledCount: formalCount,
              heldCount: heldUnits.length,
              preScheduledOrderId: createdOrder?.id ?? null,
              replacedRenewalOrderId,
            },
          },
          client
        );
      }

      return {
        result: {
          batchId,
          scheduledCount: formalCount,
          heldCount: heldUnits.length,
          remainingUnscheduledCount,
          slotIds: snapshots.map((s) => s.timeslotId),
          replacedRenewalOrderId,
          preScheduledOrder: createdOrder ? this.toPreScheduledOrderSummary(createdOrder) : null,
          idempotent: false,
        } satisfies SubmitSchedulingBatchResult,
        createdOrder,
        scheduledUnits: formalUnits,
        studentStatus: student.status,
        studentCanonicalName: student.nickname,
      };
    }

  async quickBookWithTempOrder(
    rawInput: QuickBookAndOrderInput,
    actor: SchedulingActorContext
  ): Promise<QuickBookAndOrderResult> {
    const input = QuickBookAndOrderSchema.parse(rawInput);

    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError(
        'Only monitors or administrators can perform quick booking with order creation',
        403,
        'FORBIDDEN'
      );
    }

    if (!this.orderDeductionPort) {
      throw new ApiError('Order deduction port is not configured', 503, 'GUARD_NOT_READY');
    }

    const existing = await this.scheduleBatchTaskMapper.findByIdempotencyKey(input.idempotencyKey);
    if (existing) {
      return {
        orderId: existing.slotSnapshotsJson[0]?.orderId ?? '',
        batchId: existing.id,
        slotIds: existing.slotSnapshotsJson.map((s) => s.timeslotId),
        priceTierPoints: existing.priceTierPoints ?? 0,
        crossGroup: false,
        idempotent: true,
      };
    }

    const nowMs = this.now();
    const todayUtc8 = TimeSlotClock.getTodayDateUtc8(new Date(nowMs));
    const diff = TimeSlotClock.diffDaysIsoDate(todayUtc8, input.lessonDate);
    if (diff < 0 || diff > 14) {
      throw new ApiError(
        'Quick booking must be within 0 to 14 days from today',
        400,
        'OUTSIDE_BOOKING_WINDOW'
      );
    }

    const startIdx = TimeSlotClock.hmToSlotIndex(input.slotStartAt);
    const expandedSlots: ExpandedSlot30m[] = [];
    for (let i = 0; i < input.count; i += 1) {
      const idx = startIdx + i;
      if (idx > 47) {
        throw new ApiError('Quick booking slots cannot cross midnight', 400, 'INVALID_SLOT_TIME');
      }
      expandedSlots.push(
        TimeSlotClock.computeSlot30m(input.lessonDate, TimeSlotClock.slotIndexToHm(idx))
      );
    }

    if (diff === 0 && TimeSlotClock.isSlotExpired(input.lessonDate, expandedSlots[0].slotStartAt, nowMs)) {
      throw new ApiError(
        'Slot has already started or passed and cannot be booked',
        400,
        'SLOT_EXPIRED',
        { lessonDate: input.lessonDate, slotStartAt: expandedSlots[0].slotStartAt }
      );
    }

    const teacherCtx = this.teacherScheduleQueryPort
      ? await this.teacherScheduleQueryPort.getScheduleContext(input.teacherId)
      : null;

    const targetMonitorProfileId = teacherCtx?.monitorProfileId ?? null;
    const crossGroup =
      (actor.role === 'MONITOR' &&
        targetMonitorProfileId !== null &&
        targetMonitorProfileId !== actor.monitorProfileId) ||
      (actor.role === 'ADMIN' && targetMonitorProfileId !== null);

    const txResult = await this.runTx((client) =>
      this.quickBookWithTempOrderWithClient(client, {
        input,
        actor,
        expandedSlots,
        teacherCtx,
        crossGroup,
      })
    );

    if (!txResult.idempotent && this.notificationPort) {
      const quickBookSlotSummary =
        expandedSlots.length > 0
          ? expandedSlots
              .slice(0, 3)
              .map((s) => `${s.lessonDate} ${s.slotStartAt}-${s.slotEndAt}`)
              .join('; ') + (expandedSlots.length > 3 ? ` (+${expandedSlots.length - 3})` : '')
          : null;
      try {
        await this.notificationPort.notifyBatchScheduled({
          teacherId: input.teacherId,
          batchId: txResult.batchId,
          mode: 'QUICK_BOOK_ORDER',
          scheduledCount: txResult.slotIds.length,
          crossGroup: txResult.crossGroup,
          targetMonitorProfileId,
          actorAccountId: actor.accountId,
          actorName: actor.accountName ?? actor.accountId,
          studentProfileId: input.studentProfileId,
          slotSummary: quickBookSlotSummary,
          classId: null,
          replacedRenewalOrderId: null,
          firstLessonStartAtMs: expandedSlots[0]?.lessonStartAt.getTime() ?? null,
        });
      } catch {
        // Post-commit notification must not fail committed scheduling transaction
      }
    }

    return txResult;
  }

  /**
   * Executes quick-book-and-order inside an existing DB transaction client.
   * Reused by {@link quickBookWithTempOrder} and atomic cross-module workflows.
   */
  async quickBookWithTempOrderWithClient(
    client: PoolClient,
    params: {
      input: QuickBookAndOrderInput;
      actor: SchedulingActorContext;
      expandedSlots: ExpandedSlot30m[];
      teacherCtx: TeacherScheduleContext | null;
      crossGroup: boolean;
    }
  ): Promise<QuickBookAndOrderResult> {
    const { input, actor, expandedSlots, teacherCtx, crossGroup } = params;
      const existingInTx = await this.scheduleBatchTaskMapper.findByIdempotencyKey(
        input.idempotencyKey,
        client
      );
      if (existingInTx) {
        return {
          orderId: existingInTx.slotSnapshotsJson[0]?.orderId ?? '',
          batchId: existingInTx.id,
          slotIds: existingInTx.slotSnapshotsJson.map((s) => s.timeslotId),
          priceTierPoints: existingInTx.priceTierPoints ?? 0,
          crossGroup,
          idempotent: true,
        };
      }

      const student = await this.studentProfileMapper.findByIdForUpdate(
        input.studentProfileId,
        client
      );
      if (!student) {
        throw new ApiError('Student profile not found', 404, 'STUDENT_NOT_FOUND');
      }

      const overrides = await this.slotOverrideMapper.lockByTeacherSlots(
        input.teacherId,
        expandedSlots.map((s) => ({ lessonDate: s.lessonDate, slotStartAt: s.slotStartAt })),
        client
      );
      this.assertTeacherAvailableForSlots(expandedSlots, overrides, teacherCtx);
      await this.conflictChecker.assertNoOverlap([input.studentProfileId], expandedSlots, client);

      const orderResult = await this.orderDeductionPort!.createPaidTempOrderAndMintTimeslots(
        client,
        {
          studentProfileId: input.studentProfileId,
          teacherProfileId: input.teacherId,
          slotCount: input.count,
          lessonDateUtc8: input.lessonDate,
          actorAccountId: actor.accountId,
          actorRole: actor.role === 'ADMIN' ? 'ADMIN' : 'MONITOR',
          proofKeys: input.proofKeys,
        }
      );

      if (orderResult.timeslotIds.length < expandedSlots.length) {
        throw new ApiError(
          'Minted timeslot count does not match requested slot count',
          500,
          'INTERNAL_SERVER_ERROR'
        );
      }

      const batchId = generateShortUuid();
      const occupancyInputs: CreateTeacherSlotOccupancyDbInput[] = [];
      const snapshots: ScheduleBatchSlotSnapshot[] = [];

      for (let i = 0; i < expandedSlots.length; i += 1) {
        const slot = expandedSlots[i];
        const tsId = orderResult.timeslotIds[i];

        await this.timeslotMapper.markScheduled(
          {
            id: tsId,
            scheduleKind: 'TEMP',
            lessonDate: slot.lessonDate,
            slotStartAt: slot.slotStartAt,
            slotEndAt: slot.slotEndAt,
            lessonStartAt: slot.lessonStartAt,
            lessonEndAt: slot.lessonEndAt,
            originalTeacherId: input.teacherId,
            currentTeacherId: input.teacherId,
            actualStudentProfileId: input.studentProfileId,
            scheduleBatchId: batchId,
          },
          client
        );

        occupancyInputs.push({
          teacherId: input.teacherId,
          lessonDate: slot.lessonDate,
          slotStartAt: slot.slotStartAt,
          slotEndAt: slot.slotEndAt,
          lessonStartAt: slot.lessonStartAt,
          lessonEndAt: slot.lessonEndAt,
          occupancyKind: 'LESSON_PRIMARY',
          timeslotId: tsId,
        });

        snapshots.push({
          timeslotId: tsId,
          lessonDate: slot.lessonDate,
          slotStartAt: slot.slotStartAt,
          slotEndAt: slot.slotEndAt,
          orderId: orderResult.orderId,
        });
      }

      try {
        await this.occupancyMapper.insertOccupanciesStrict(occupancyInputs, client);
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw new ApiError(
            'Requested slot conflicts with an existing occupancy',
            409,
            'SLOT_CONFLICT_DETECTED'
          );
        }
        throw err;
      }

      await this.scheduleBatchTaskMapper.insert(
        {
          id: batchId,
          idempotencyKey: input.idempotencyKey,
          batchMode: 'QUICK_BOOK_ORDER',
          operatorId: actor.accountId,
          operatorRole: actor.role,
          teacherId: input.teacherId,
          studentProfileId: input.studentProfileId,
          classId: null,
          priceTierPoints: orderResult.priceTierPoints,
          scheduledCount: expandedSlots.length,
          remainingUnscheduledCount: 0,
          replacedRenewalOrderId: null,
          slotSnapshotsJson: snapshots,
        },
        client
      );

      await this.entityStateLogMapper.append(
        {
          entityType: 'SCHEDULE_BATCH',
          entityId: batchId,
          fromStatus: 'UNSCHEDULED',
          toStatus: 'SCHEDULED',
          actorAccountId: actor.accountId,
          reason: 'QUICK_BOOK_ORDER',
          contextJson: {
            orderId: orderResult.orderId,
            teacherId: input.teacherId,
            crossGroup,
          },
        },
        client
      );

      return {
        orderId: orderResult.orderId,
        batchId,
        slotIds: snapshots.map((s) => s.timeslotId),
        priceTierPoints: orderResult.priceTierPoints,
        crossGroup,
        idempotent: false,
      };
    }

  async unscheduleTimeslot(
    timeslotId: string,
    actor: SchedulingActorContext,
    options?: { confirmPostStart?: boolean }
  ): Promise<TimeslotRecord> {
    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError('Only monitors or administrators can unschedule timeslots', 403, 'FORBIDDEN');
    }

    const txResult = await this.runTx(async (client) => {
      const ts = await this.timeslotMapper.findByIdForUpdate(timeslotId, client);
      if (!ts) {
        throw new ApiError('Timeslot not found', 404, 'TIMESLOT_NOT_FOUND');
      }
      if (ts.status !== 'SCHEDULED') {
        throw new ApiError(
          'Only SCHEDULED timeslots can be unscheduled back to pool',
          409,
          'INVALID_TIMESLOT_STATUS'
        );
      }

      if (ts.slotKind === 'GROUP' && ts.classId) {
        const cls = await this.classMapper.findByIdForShare(ts.classId, client);
        if (actor.role === 'MONITOR' && (!cls || cls.monitorProfileId !== actor.monitorProfileId)) {
          throw new ApiError(
            'Monitor cannot unschedule another monitor group class timeslot',
            403,
            'FORBIDDEN_CROSS_MONITOR_ACTION'
          );
        }
      } else if (ts.slotKind === 'ONE_ON_ONE' && actor.role === 'MONITOR') {
        let teacherMonitorProfileId: string | null = null;
        if (this.teacherOwnershipPort && ts.originalTeacherId) {
          const ownership = await this.teacherOwnershipPort.getTeacherOwnership(
            ts.originalTeacherId,
            client
          );
          teacherMonitorProfileId = ownership.monitorProfileId;
        } else if (this.teacherScheduleQueryPort && ts.originalTeacherId) {
          const ctx = await this.teacherScheduleQueryPort.getScheduleContext(
            ts.originalTeacherId,
            client
          );
          teacherMonitorProfileId = ctx.monitorProfileId;
        } else {
          throw new ApiError('Teacher ownership port is not configured', 503, 'GUARD_NOT_READY');
        }

        if (teacherMonitorProfileId !== actor.monitorProfileId) {
          throw new ApiError(
            'Monitor cannot unschedule another monitor teacher timeslot',
            403,
            'FORBIDDEN_CROSS_MONITOR_ACTION'
          );
        }
      }

      const postStartResult = assertPostStartConfirmed(
        [ts],
        options?.confirmPostStart,
        new Date(this.now())
      );

      const activeTicket = await this.substitutionTicketMapper.findActiveByTimeslotIdForUpdate(
        ts.id,
        client
      );
      if (activeTicket) {
        await this.substitutionTicketMapper.markCancelled(
          {
            id: activeTicket.id,
            cancelCode: 'RETURNED_OR_MOVED',
            cancelReason: 'UNSCHEDULE_TO_POOL',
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
            reason: 'UNSCHEDULE_TO_POOL',
            contextJson: postStartResult.isPostStart
              ? mergePostStartContext({}, postStartResult)
              : undefined,
          },
          client
        );
      }

      await this.occupancyMapper.deleteByTimeslotId(timeslotId, client);
      const updated = await this.timeslotMapper.unscheduleToPool(timeslotId, client);
      if (!updated) {
        throw new ApiError('Failed to unschedule timeslot', 409, 'INVALID_TIMESLOT_STATUS');
      }

      if (ts.slotKind === 'GROUP' && ts.classId && this.classSchedulePort) {
        await this.classSchedulePort.syncFirstScheduledAt(client, ts.classId);
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'TIMESLOT',
          entityId: timeslotId,
          fromStatus: 'SCHEDULED',
          toStatus: 'UNSCHEDULED',
          actorAccountId: actor.accountId,
          reason: 'UNSCHEDULE_TO_POOL',
          contextJson: postStartResult.isPostStart
            ? mergePostStartContext({}, postStartResult)
            : undefined,
        },
        client
      );

      await this.operationRecordMapper.append(
        {
          operatorId: actor.accountId,
          operatorName: actor.accountName ?? actor.accountId,
          operatorRole: actor.role,
          actionType: 'UNSCHEDULE_TO_POOL',
          targetSummary: `Timeslot ${ts.id}`,
          detailSummary: `Unscheduled ${ts.slotKind} timeslot ${ts.lessonDate ?? ''} ${ts.slotStartAt ?? ''}`.trim(),
          responsibleTeacherId: ts.originalTeacherId ?? null,
          isUnder3h: ts.lessonStartAt
            ? ts.lessonStartAt.getTime() - this.now() < 3 * 3_600_000
            : false,
          isCrossGroupRescue: false,
          reason: 'UNSCHEDULE_TO_POOL',
          contextJson: mergePostStartContext(
            {
              timeslotId: ts.id,
              lessonDate: ts.lessonDate,
              slotStartAt: ts.slotStartAt,
              slotEndAt: ts.slotEndAt,
              slotCount: 1,
              slotKind: ts.slotKind,
              studentProfileId: ts.actualStudentProfileId ?? ts.studentProfileId,
              classId: ts.classId,
              teacherId: ts.originalTeacherId ?? null,
              hadActiveSubstitution: Boolean(activeTicket),
              cancelledTicketId: activeTicket?.id ?? null,
            },
            postStartResult
          ),
        },
        client
      );

      return {
        updated,
        ts,
        cancelledTicketId: activeTicket?.id ?? null,
      };
    });

    if (this.notificationPort?.notifyTimeslotUnscheduled) {
      try {
        await this.notificationPort.notifyTimeslotUnscheduled({
          timeslotId: txResult.ts.id,
          slotKind: txResult.ts.slotKind,
          lessonDate: txResult.ts.lessonDate ?? null,
          slotStartAt: txResult.ts.slotStartAt ?? null,
          originalTeacherId: txResult.ts.originalTeacherId ?? null,
          currentTeacherId: txResult.ts.currentTeacherId ?? null,
          studentProfileId: txResult.ts.studentProfileId ?? null,
          classId: txResult.ts.classId ?? null,
          actorAccountId: actor.accountId,
          cancelledTicketId: txResult.cancelledTicketId,
        });
      } catch {
        // Post-commit notification must not fail committed scheduling transaction
      }
    }

    return txResult.updated;
  }

  async undoSchedulingBatch(
    batchId: string,
    rawInput: UndoSchedulingBatchInput,
    actor: SchedulingActorContext
  ): Promise<UndoSchedulingBatchResult> {
    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError(
        'Only monitors or administrators can undo scheduling batches',
        403,
        'FORBIDDEN'
      );
    }

    const input = UndoSchedulingBatchSchema.parse(rawInput ?? {});
    const nowMs = this.now();

    const txResult = await this.runTx(async (client) => {
      const batch = await this.scheduleBatchTaskMapper.findById(batchId, client);
      if (!batch) {
        throw new ApiError('Scheduling batch not found', 404, 'SCHEDULE_BATCH_NOT_FOUND');
      }

      if (!UNDOABLE_BATCH_MODES.has(batch.batchMode)) {
        throw new ApiError(
          `Batch mode '${batch.batchMode}' cannot be undone in bulk`,
          409,
          'BATCH_MODE_NOT_UNDOABLE'
        );
      }

      const isGroupBatch =
        batch.batchMode === 'GROUP_4W' || batch.batchMode === 'GROUP_MAKEUP';

      let targetMonitorProfileId: string | null = null;
      let targetMonitorDisplayName: string | null = null;
      if (isGroupBatch && batch.classId) {
        if (this.classOwnershipPort) {
          const ownership = await this.classOwnershipPort.getClassOwnership(batch.classId, client);
          targetMonitorProfileId = ownership.monitorProfileId;
          targetMonitorDisplayName = ownership.monitorDisplayName ?? null;
        } else {
          const cls = await this.classMapper.findByIdForShare(batch.classId, client);
          targetMonitorProfileId = cls?.monitorProfileId ?? null;
        }
      } else if (batch.teacherId) {
        if (this.teacherOwnershipPort) {
          const ownership = await this.teacherOwnershipPort.getTeacherOwnership(
            batch.teacherId,
            client
          );
          targetMonitorProfileId = ownership.monitorProfileId;
          targetMonitorDisplayName = ownership.monitorDisplayName ?? null;
        } else if (this.teacherScheduleQueryPort) {
          const ctx = await this.teacherScheduleQueryPort.getScheduleContext(
            batch.teacherId,
            client
          );
          targetMonitorProfileId = ctx.monitorProfileId;
        } else if (actor.role === 'MONITOR') {
          throw new ApiError('Teacher ownership port is not configured', 503, 'GUARD_NOT_READY');
        }
      }

      const isAdminOrOwnerMonitor =
        actor.role === 'ADMIN' ||
        (actor.role === 'MONITOR' &&
          targetMonitorProfileId !== null &&
          targetMonitorProfileId === actor.monitorProfileId);

      const isCrossGroupOriginalOperator =
        !isAdminOrOwnerMonitor &&
        actor.role === 'MONITOR' &&
        batch.operatorId === actor.accountId &&
        batch.batchMode === 'TEMP_1V1';

      if (!isAdminOrOwnerMonitor && !isCrossGroupOriginalOperator) {
        throw new ApiError(
          'Monitor cannot undo another monitor scheduling batch',
          403,
          'FORBIDDEN_CROSS_MONITOR_ACTION'
        );
      }

      const ageMs = nowMs - batch.createdAt.getTime();
      const maxWindowMs = isAdminOrOwnerMonitor
        ? BATCH_UNDO_OWNER_WINDOW_MS
        : BATCH_UNDO_CROSS_GROUP_WINDOW_MS;
      if (ageMs > maxWindowMs) {
        throw new ApiError(
          'Batch undo window has expired',
          409,
          'BATCH_UNDO_WINDOW_EXPIRED'
        );
      }

      const timeslots = await this.timeslotMapper.findByScheduleBatchIdForUpdate(batchId, client);
      const activeSubTimeslotIds = new Set<string>();
      for (const ts of timeslots) {
        if (ts.status !== 'SCHEDULED') {
          continue;
        }
        const activeTicket = await this.substitutionTicketMapper.findActiveByTimeslotIdForUpdate(
          ts.id,
          client
        );
        if (activeTicket) {
          activeSubTimeslotIds.add(ts.id);
        }
      }

      const evaluated = evaluateBatchUndoSlots({
        batch,
        timeslots,
        activeSubTimeslotIds,
        nowMs,
      });

      if (evaluated.undoable.length === 0) {
        throw new ApiError(
          'No undoable timeslots remain in this batch',
          409,
          'BATCH_NO_UNDOABLE_SLOTS'
        );
      }

      if (evaluated.hasUnder3h && input.confirmUnder3h !== true) {
        throw new ApiError(
          'Explicit confirmation is required to undo lessons starting within 3 hours',
          409,
          'BATCH_UNDO_UNDER_3H_CONFIRM_REQUIRED'
        );
      }

      if (batch.replacedRenewalOrderId && input.confirmHoldNotRestored !== true) {
        throw new ApiError(
          'Explicit confirmation is required because the replaced renewal order will not be restored',
          409,
          'BATCH_UNDO_HOLD_REPLACEMENT_CONFIRM_REQUIRED'
        );
      }

      const undoneSlotIds = evaluated.undoable.map((ts) => ts.id);
      await this.occupancyMapper.deleteByTimeslotIds(undoneSlotIds, client);

      const undoneSlots: UndoableBatchSlotDto[] = [];
      let firstLessonStartAtMs: number | null = null;
      for (const ts of evaluated.undoable) {
        const updated = await this.timeslotMapper.unscheduleToPool(ts.id, client);
        if (!updated) {
          throw new ApiError('Failed to unschedule timeslot', 409, 'INVALID_TIMESLOT_STATUS');
        }
        const startMs = ts.lessonStartAt ? ts.lessonStartAt.getTime() : null;
        if (startMs !== null && (firstLessonStartAtMs === null || startMs < firstLessonStartAtMs)) {
          firstLessonStartAtMs = startMs;
        }
        undoneSlots.push({
          timeslotId: ts.id,
          lessonDate: ts.lessonDate ?? '',
          slotStartAt: ts.slotStartAt ?? '',
          slotEndAt: ts.slotEndAt ?? '',
        });
        await this.entityStateLogMapper.append(
          {
            entityType: 'TIMESLOT',
            entityId: ts.id,
            fromStatus: 'SCHEDULED',
            toStatus: 'UNSCHEDULED',
            actorAccountId: actor.accountId,
            reason: 'BATCH_UNDO',
            contextJson: { batchId: batch.id, batchMode: batch.batchMode },
          },
          client
        );
      }

      if (isGroupBatch && batch.classId && this.classSchedulePort) {
        await this.classSchedulePort.syncFirstScheduledAt(client, batch.classId);
      }

      const firstUndoTs = evaluated.undoable[0];
      const lastUndoTs = evaluated.undoable[evaluated.undoable.length - 1];
      await this.operationRecordMapper.append(
        {
          operatorId: actor.accountId,
          operatorName: actor.accountName ?? actor.accountId,
          operatorRole: actor.role,
          actionType: 'UNSCHEDULE_BATCH',
          targetSummary: `Batch ${batch.id}`,
          detailSummary: `Undid ${undoneSlots.length} ${batch.batchMode} timeslots (skipped ${evaluated.skippedReasons.length})`,
          responsibleTeacherId: batch.teacherId,
          isUnder3h: evaluated.hasUnder3h,
          isCrossGroupRescue: isCrossGroupOriginalOperator,
          origOwnerName: isCrossGroupOriginalOperator ? targetMonitorDisplayName : null,
          reason: 'BATCH_UNDO',
          contextJson: {
            batchId: batch.id,
            batchMode: batch.batchMode,
            lessonDate: firstUndoTs?.lessonDate ?? null,
            slotStartAt: firstUndoTs?.slotStartAt ?? null,
            slotEndAt: lastUndoTs?.slotEndAt ?? null,
            slotCount: undoneSlots.length,
            slotKind: firstUndoTs?.slotKind ?? batch.batchMode,
            studentProfileId:
              batch.studentProfileId ??
              firstUndoTs?.actualStudentProfileId ??
              firstUndoTs?.studentProfileId ??
              null,
            classId: batch.classId ?? firstUndoTs?.classId ?? null,
            teacherId: batch.teacherId ?? firstUndoTs?.originalTeacherId ?? null,
            undoneCount: undoneSlots.length,
            skippedCount: evaluated.skippedReasons.length,
            undoneSlotIds,
          },
        },
        client
      );

      return {
        result: {
          batchId: batch.id,
          batchMode: batch.batchMode,
          undoneCount: undoneSlots.length,
          skippedCount: evaluated.skippedReasons.length,
          undoneSlotIds,
          undoneSlots,
          skippedReasons: evaluated.skippedReasons,
          hadUnder3h: evaluated.hasUnder3h,
        } satisfies UndoSchedulingBatchResult,
        notifyParams: {
          batchId: batch.id,
          batchMode: batch.batchMode,
          teacherId: batch.teacherId,
          studentProfileId: batch.studentProfileId,
          classId: batch.classId,
          actorAccountId: actor.accountId,
          actorName: actor.accountName ?? null,
          crossGroup: isCrossGroupOriginalOperator,
          targetMonitorProfileId,
          undoneCount: undoneSlots.length,
          skippedCount: evaluated.skippedReasons.length,
          undoneSlots: undoneSlots.map((slot) => ({
            lessonDate: slot.lessonDate,
            slotStartAt: slot.slotStartAt,
            slotEndAt: slot.slotEndAt,
          })),
          hadUnder3h: evaluated.hasUnder3h,
          firstLessonStartAtMs,
        },
      };
    });

    if (this.notificationPort?.notifyBatchUnscheduled) {
      try {
        await this.notificationPort.notifyBatchUnscheduled(txResult.notifyParams);
      } catch {
        // Post-commit notification must not fail committed scheduling transaction
      }
    }

    return txResult.result;
  }

  /**
   * Controlled student candidate search for 1v1 scheduling & quick-booking drawers.
   * Returns up to 10 candidates with unscheduled lesson balance and slot conflict flag (zero PII).
   */
  async searchStudentCandidates(
    input: z.input<typeof SearchSchedulingStudentCandidatesQuerySchema>,
    actor: SchedulingActorContext
  ): Promise<{ items: SchedulingStudentCandidateDto[] }> {
    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError(
        'Only monitors or administrators can search student candidates',
        403,
        'FORBIDDEN'
      );
    }

    const parsed = SearchSchedulingStudentCandidatesQuerySchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError(
        parsed.error.issues[0]?.message || 'Validation failed',
        400,
        'VALIDATION_FAILED'
      );
    }

    TimeSlotClock.parseIsoDate(parsed.data.lessonDate);
    const startIdx = TimeSlotClock.hmToSlotIndex(parsed.data.slotStartAt);
    if (startIdx + parsed.data.count - 1 > 47) {
      throw new ApiError('Requested slots cannot exceed 24:00', 400, 'VALIDATION_FAILED');
    }

    const checkKeys: Array<{ lessonDate: string; slotStartAt: string }> = [];
    for (let i = 0; i < parsed.data.count; i += 1) {
      checkKeys.push({
        lessonDate: parsed.data.lessonDate,
        slotStartAt: TimeSlotClock.slotIndexToHm(startIdx + i),
      });
    }

    const candidates = await this.studentProfileMapper.searchOrderCandidatesByNickname(
      parsed.data.q,
      10
    );
    const candidateIds = candidates.map((candidate) => candidate.id);
    const holdersMap =
      candidateIds.length > 0 &&
      typeof this.timeslotMapper.findLastPaid1v1HoldersByStudents === 'function'
        ? await this.timeslotMapper.findLastPaid1v1HoldersByStudents(candidateIds)
        : new Map<
            string,
            {
              holderAccountId: string;
              holderMonitorProfileId: string | null;
              holderMonitorName: string | null;
            }
          >();

    const items: SchedulingStudentCandidateDto[] = await Promise.all(
      candidates.map(async (candidate) => {
        const [summaryGroups, conflict] = await Promise.all([
          this.timeslotMapper.listUnscheduledSummaryByStudent(candidate.id),
          this.conflictChecker.findOverlap(
            candidate.id,
            checkKeys,
            parsed.data.lessonDate,
            parsed.data.lessonDate
          ),
        ]);
        const tierCountMap = new Map<number, number>();
        let availableLessonCount = 0;
        for (const group of summaryGroups) {
          availableLessonCount += group.lessonCount;
          if (
            group.priceTierPoints !== null &&
            Number.isFinite(group.priceTierPoints) &&
            group.lessonCount > 0
          ) {
            tierCountMap.set(
              group.priceTierPoints,
              (tierCountMap.get(group.priceTierPoints) ?? 0) + group.lessonCount
            );
          }
        }
        const tiersByPrice = [...tierCountMap.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([priceTierPoints, unscheduledCount]) => ({
            priceTierPoints,
            unscheduledCount,
          }));
        const holderInfo = holdersMap.get(candidate.id) ?? null;
        const isCrossMonitorLastHolder = Boolean(
          actor.role === 'MONITOR' &&
            !actor.isPermanentMasterAdmin &&
            holderInfo &&
            ((holderInfo.holderMonitorProfileId &&
              actor.monitorProfileId &&
              holderInfo.holderMonitorProfileId !== actor.monitorProfileId) ||
              (!holderInfo.holderMonitorProfileId &&
                holderInfo.holderAccountId !== actor.accountId))
        );
        return {
          id: candidate.id,
          nickname: candidate.nickname,
          status: candidate.status,
          availableLessonCount,
          hasSlotConflict: Boolean(conflict),
          tiersByPrice,
          contactPhoneLast4: candidate.contactPhoneLast4 ?? null,
          lastPaid1v1HolderMonitorName: holderInfo?.holderMonitorName ?? null,
          isCrossMonitorLastHolder,
        };
      })
    );

    return { items };
  }
}
