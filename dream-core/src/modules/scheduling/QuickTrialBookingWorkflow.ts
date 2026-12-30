/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
  generateShortUuid,
} from '@topeetop/shared-core';
import { z } from 'zod';
import { AdminAccountMapper } from '../../db/AdminAccountMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import {
  type QuickTrialBatchMeta,
  type ScheduleBatchSlotSnapshot,
  type ScheduleBatchTaskRecord,
  ScheduleBatchTaskMapper,
} from '../../db/ScheduleBatchTaskMapper.js';
import { SlotOverrideMapper } from '../../db/SlotOverrideMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import {
  type CreateTeacherSlotOccupancyDbInput,
  TeacherSlotOccupancyMapper,
} from '../../db/TeacherSlotOccupancyMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import {
  type AutoRenewalNotificationPort,
  type CourseOrderRecord,
  type OrderDeductionPort,
  ShortIdSchema,
} from '../orders/orders.types.js';
import type { ScheduleHoldPort } from '../orders/ScheduleHoldPort.js';
import type { SystemConfigService } from '../shared/SystemConfigService.js';
import type { TrialStudentService } from '../student/TrialStudentService.js';
import {
  type ExpandedSlot30m,
  IsoDateSchema,
  type SchedulingActorContext,
  type SchedulingNotificationPort,
  SlotTimeHmSchema,
  type TeacherScheduleContext,
  type TeacherScheduleQueryPort,
  TimeSlotClock,
} from './scheduling.types.js';
import { StudentScheduleConflictChecker } from './StudentScheduleConflictChecker.js';

const MS_PER_HOUR = 3_600_000;

export const QuickTrialProfileInputSchema = z.object({
  englishName: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{1,24}$/, 'English name must be 1-24 ASCII letters'),
  surnameInitial: z
    .string()
    .trim()
    .regex(/^[A-Za-z]$/, 'Surname initial must be 1 ASCII letter'),
  age: z.number().int().min(0).max(99).default(0),
  suffix: z
    .string()
    .trim()
    .regex(/^[a-z]{0,2}$/, 'Suffix must be 0-2 lowercase letters')
    .optional(),
  contactInfo: z.string().trim().min(3).max(64),
  trialOwnerMonitorId: ShortIdSchema.optional(),
});

export const QuickTrialBookSchema = z
  .object({
    entrySource: z.enum(['TEACHER_CALENDAR', 'STEP2_TEMP', 'TODAY_DISPATCH']),
    studentMode: z.enum(['EXISTING', 'NEW_TRIAL']),
    studentProfileId: ShortIdSchema.optional(),
    trialProfile: QuickTrialProfileInputSchema.optional(),
    teacherId: ShortIdSchema,
    lessonDate: IsoDateSchema,
    slotStartAt: SlotTimeHmSchema,
    count: z.number().int().min(1).max(4),
    paymentMode: z.enum(['PAID', 'HOLD']),
    paymentConfirmed: z.boolean().optional(),
    useExistingSameTierCredits: z.boolean().default(true),
    proofKeys: z.array(z.string().trim().min(1).max(512)).max(5).optional(),
    hasExtraPrepFee: z.boolean().optional(),
    receivedPoints: z.number().int().min(0).optional(),
    forceSubmit: z.boolean().optional(),
    forceReason: z.string().trim().max(255).optional(),
    confirmDuplicatePreSchedule: z.boolean().default(false),
    idempotencyKey: z.string().trim().min(6).max(64),
  })
  .superRefine((data, ctx) => {
    if (data.studentMode === 'EXISTING') {
      if (!data.studentProfileId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['studentProfileId'],
          message: 'studentProfileId is required when studentMode is EXISTING',
        });
      }
      if (data.trialProfile) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['trialProfile'],
          message: 'trialProfile must not be provided when studentMode is EXISTING',
        });
      }
    } else {
      if (!data.trialProfile) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['trialProfile'],
          message: 'trialProfile is required when studentMode is NEW_TRIAL',
        });
      }
      if (data.studentProfileId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['studentProfileId'],
          message: 'studentProfileId must not be provided when studentMode is NEW_TRIAL',
        });
      }
    }
  });

export type QuickTrialBookInput = z.infer<typeof QuickTrialBookSchema>;

export interface QuickTrialBookResult {
  studentProfileId: string;
  studentNickname: string;
  createdTrialProfile: boolean;
  paymentMode: 'PAID' | 'HOLD';
  orderId: string | null;
  batchId: string;
  slotIds: string[];
  consumedExistingCount: number;
  newlyOrderedCount: number;
  priceTierPoints: number;
  crossGroup: boolean;
  idempotent: boolean;
}

export interface QuickTrialTelemetryEvent {
  event: 'quick_trial_book.submitted' | 'quick_trial_book.rolled_back';
  entrySource: string;
  studentMode: string;
  paymentMode: string;
  teacherId: string;
  actorAccountId: string;
  actorRole: string;
  crossGroup?: boolean;
  consumedExistingCount?: number;
  newlyOrderedCount?: number;
  createdTrialProfile?: boolean;
  idempotent?: boolean;
  errorCode?: string;
}

export interface QuickTrialBookingWorkflowDeps {
  db?: DatabaseService;
  trialStudentService: Pick<TrialStudentService, 'createTrialProfileWithClient'>;
  scheduleBatchTaskMapper?: ScheduleBatchTaskMapper;
  studentProfileMapper?: StudentProfileMapper;
  slotOverrideMapper?: SlotOverrideMapper;
  timeslotMapper?: TimeslotMapper;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  adminAccountMapper?: AdminAccountMapper;
  teacherScheduleQueryPort?: TeacherScheduleQueryPort;
  orderDeductionPort?: OrderDeductionPort;
  scheduleHoldPort?: ScheduleHoldPort;
  systemConfigService?: Pick<SystemConfigService, 'getTrialOrderMaxLessons'>;
  studentScheduleConflictChecker?: StudentScheduleConflictChecker;
  notificationPort?: SchedulingNotificationPort;
  autoRenewalNotificationPort?: AutoRenewalNotificationPort;
  onTelemetryEvent?: (event: QuickTrialTelemetryEvent) => void;
  now?: () => number;
}

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  return (err as { code?: unknown }).code === '23505';
}

function hasPriceOverrideFields(input: QuickTrialBookInput): boolean {
  return (
    input.hasExtraPrepFee === true ||
    input.receivedPoints !== undefined ||
    input.forceSubmit === true ||
    (input.forceReason !== undefined && input.forceReason.length > 0)
  );
}

/**
 * L5 Workflow for atomic 3-in-1 Quick Trial Booking:
 * (1) optional trial profile creation, (2) hybrid credit split / order creation (PAID or HOLD),
 * and (3) slot booking/hold with unified `schedule_batch_tasks` idempotency metadata.
 *
 * Strict lock order:
 * idempotency -> student -> slot overrides -> unscheduled TS (FIFO) -> conflict check / occupancies.
 */
export class QuickTrialBookingWorkflow {
  private readonly db?: DatabaseService;
  private readonly trialStudentService: Pick<TrialStudentService, 'createTrialProfileWithClient'>;
  private readonly scheduleBatchTaskMapper: ScheduleBatchTaskMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly slotOverrideMapper: SlotOverrideMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly occupancyMapper: TeacherSlotOccupancyMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly adminAccountMapper: AdminAccountMapper;
  private readonly teacherScheduleQueryPort?: TeacherScheduleQueryPort;
  private readonly orderDeductionPort?: OrderDeductionPort;
  private readonly scheduleHoldPort?: ScheduleHoldPort;
  private readonly systemConfigService?: Pick<SystemConfigService, 'getTrialOrderMaxLessons'>;
  private readonly conflictChecker: StudentScheduleConflictChecker;
  private readonly notificationPort?: SchedulingNotificationPort;
  private readonly autoRenewalNotificationPort?: AutoRenewalNotificationPort;
  private readonly onTelemetryEvent?: (event: QuickTrialTelemetryEvent) => void;
  private readonly now: () => number;

  constructor(deps: QuickTrialBookingWorkflowDeps) {
    this.db = deps.db;
    this.trialStudentService = deps.trialStudentService;
    this.scheduleBatchTaskMapper =
      deps.scheduleBatchTaskMapper ?? new ScheduleBatchTaskMapper(this.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(this.db);
    this.slotOverrideMapper = deps.slotOverrideMapper ?? new SlotOverrideMapper(this.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(this.db);
    this.occupancyMapper = deps.occupancyMapper ?? new TeacherSlotOccupancyMapper(this.db);
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper(this.db);
    this.adminAccountMapper = deps.adminAccountMapper ?? new AdminAccountMapper(this.db);
    this.teacherScheduleQueryPort = deps.teacherScheduleQueryPort;
    this.orderDeductionPort = deps.orderDeductionPort;
    this.scheduleHoldPort = deps.scheduleHoldPort;
    this.systemConfigService = deps.systemConfigService;
    this.conflictChecker =
      deps.studentScheduleConflictChecker ??
      new StudentScheduleConflictChecker({
        timeslotMapper: this.timeslotMapper,
        occupancyMapper: this.occupancyMapper,
      });
    this.notificationPort = deps.notificationPort;
    this.autoRenewalNotificationPort = deps.autoRenewalNotificationPort;
    this.onTelemetryEvent = deps.onTelemetryEvent;
    this.now = deps.now ?? (() => Date.now());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  private emitTelemetry(event: QuickTrialTelemetryEvent): void {
    if (!this.onTelemetryEvent) {
      return;
    }
    try {
      this.onTelemetryEvent(event);
    } catch {
      // Telemetry must never break booking flow
    }
  }

  private resolveEffectivePriceTierInfo(
    teacherCtx: TeacherScheduleContext | null,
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

  private assertTeacherAvailableForSlots(
    expandedSlots: ExpandedSlot30m[],
    overrides: Array<{ lessonDate: string; slotStartAt: string; overrideType: string }>,
    teacherCtx: TeacherScheduleContext | null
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
      const ovType = overrideMap.get(`${slot.lessonDate}|${slot.slotStartAt}`);
      if (ovType === 'LOCKED_UNAVAILABLE' || ovType === 'LEAVE_UNAVAILABLE') {
        throw new ApiError(
          `Teacher slot ${slot.lessonDate} ${slot.slotStartAt} is unavailable (${ovType})`,
          409,
          'SLOT_CONFLICT_DETECTED'
        );
      }
    }
  }

  private rebuildIdempotentResult(
    existingBatch: ScheduleBatchTaskRecord | null,
    existingOrder: CourseOrderRecord | null,
    fallbackPaymentMode: 'PAID' | 'HOLD',
    fallbackCrossGroup: boolean
  ): QuickTrialBookResult {
    const meta: QuickTrialBatchMeta | null = existingBatch?.quickTrialMeta ?? null;
    const slotIds =
      meta?.slotIds ??
      existingBatch?.slotSnapshotsJson.map((s) => s.timeslotId) ??
      [];
    return {
      studentProfileId:
        existingBatch?.studentProfileId ?? existingOrder?.studentProfileId ?? '',
      studentNickname: meta?.studentNickname ?? '',
      createdTrialProfile: meta?.createdTrialProfile ?? false,
      paymentMode: meta?.paymentMode ?? fallbackPaymentMode,
      orderId:
        meta?.orderId ??
        existingOrder?.id ??
        existingBatch?.preScheduledOrderId ??
        existingBatch?.slotSnapshotsJson.find((s) => s.orderId)?.orderId ??
        null,
      batchId: existingBatch?.id ?? '',
      slotIds,
      consumedExistingCount: meta?.consumedExistingCount ?? existingBatch?.scheduledCount ?? 0,
      newlyOrderedCount: meta?.newlyOrderedCount ?? existingOrder?.totalLessons ?? 0,
      priceTierPoints: existingBatch?.priceTierPoints ?? 0,
      crossGroup: meta?.crossGroup ?? fallbackCrossGroup,
      idempotent: true,
    };
  }

  async execute(
    rawInput: QuickTrialBookInput,
    actor: SchedulingActorContext
  ): Promise<QuickTrialBookResult> {
    const input = QuickTrialBookSchema.parse(rawInput);

    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError(
        'Only monitors or administrators can perform quick trial booking',
        403,
        'FORBIDDEN'
      );
    }

    if (!this.orderDeductionPort) {
      throw new ApiError('Order deduction port is not configured', 503, 'GUARD_NOT_READY');
    }

    const nowMs = this.now();
    const todayUtc8 = TimeSlotClock.getTodayDateUtc8(new Date(nowMs));
    const diff = TimeSlotClock.diffDaysIsoDate(todayUtc8, input.lessonDate);
    if (diff < 0 || diff > 14) {
      throw new ApiError(
        'Quick trial booking must be within 0 to 14 days from today',
        400,
        'OUTSIDE_BOOKING_WINDOW'
      );
    }

    const startIdx = TimeSlotClock.hmToSlotIndex(input.slotStartAt);
    const expandedSlots: ExpandedSlot30m[] = [];
    for (let i = 0; i < input.count; i += 1) {
      const idx = startIdx + i;
      if (idx > 47) {
        throw new ApiError(
          'Quick trial booking slots cannot cross midnight',
          400,
          'INVALID_SLOT_TIME'
        );
      }
      expandedSlots.push(
        TimeSlotClock.computeSlot30m(input.lessonDate, TimeSlotClock.slotIndexToHm(idx))
      );
    }

    if (
      diff === 0 &&
      TimeSlotClock.isSlotExpired(input.lessonDate, expandedSlots[0].slotStartAt, nowMs)
    ) {
      throw new ApiError(
        'Slot has already started or passed and cannot be booked',
        400,
        'SLOT_EXPIRED',
        { lessonDate: input.lessonDate, slotStartAt: expandedSlots[0].slotStartAt }
      );
    }

    // Strict pricing guard: NEW_TRIAL or PAID can never override price / add extra prep fee
    if (
      (input.studentMode === 'NEW_TRIAL' || input.paymentMode === 'PAID') &&
      hasPriceOverrideFields(input)
    ) {
      throw new ApiError(
        'Price overrides and extra prep fee are forbidden for new trial or PAID quick booking',
        400,
        'QUICK_TRIAL_PRICE_OVERRIDE_FORBIDDEN'
      );
    }

    const teacherCtx = this.teacherScheduleQueryPort
      ? await this.teacherScheduleQueryPort.getScheduleContext(input.teacherId)
      : null;

    const isAdminActor = actor.role === 'ADMIN' || actor.isPermanentMasterAdmin === true;
    const isTeacherResponsibleMonitor =
      actor.role === 'MONITOR' &&
      teacherCtx !== null &&
      actor.monitorProfileId != null &&
      teacherCtx.monitorProfileId === actor.monitorProfileId;
    const targetMonitorProfileId = teacherCtx?.monitorProfileId ?? null;
    const crossGroup = !isAdminActor && !isTeacherResponsibleMonitor;

    // Entry-source cross-group guard
    if (input.entrySource === 'TODAY_DISPATCH' && !isAdminActor && !isTeacherResponsibleMonitor) {
      throw new ApiError(
        'Cross-group monitors cannot quick-book from today dispatch',
        403,
        'FORBIDDEN_CROSS_GROUP_DISPATCH'
      );
    }

    // HOLD role guard
    if (input.paymentMode === 'HOLD' && !isAdminActor && !isTeacherResponsibleMonitor) {
      throw new ApiError(
        'Only an administrator or the teacher responsible monitor can create pre-schedule holds',
        403,
        'FORBIDDEN_PRE_SCHEDULE_TEACHER'
      );
    }

    // Resolve uniform effective price tier across requested slots
    let resolvedTier: { tierId: string; points: number } | null = null;
    for (const slot of expandedSlots) {
      const tier = this.resolveEffectivePriceTierInfo(teacherCtx, slot.lessonDate);
      if (tier) {
        if (resolvedTier === null) {
          resolvedTier = tier;
        } else if (resolvedTier.points !== tier.points) {
          throw new ApiError(
            'Quick trial booking slots cannot cross a pending teacher price change date',
            400,
            'PRE_SCHEDULE_CROSS_PRICE_CHANGE'
          );
        }
      }
    }
    if (!resolvedTier) {
      throw new ApiError(
        'Teacher has no effective price tier for the selected date',
        409,
        'NO_EFFECTIVE_TIER'
      );
    }

    let txOutcome: {
      result: QuickTrialBookResult;
      createdHoldOrder: CourseOrderRecord | null;
      formalUnits: ExpandedSlot30m[];
    };

    try {
      txOutcome = await this.runTx(async (client) => {
        // 1. Dual idempotency lookup FIRST (prevents duplicate trial profiles or 409 on replay)
        const existingBatch = await this.scheduleBatchTaskMapper.findByIdempotencyKey(
          input.idempotencyKey,
          client
        );
        const existingOrder = this.orderDeductionPort!.findPreScheduledByIdempotencyKey
          ? await this.orderDeductionPort!.findPreScheduledByIdempotencyKey(
              client,
              input.idempotencyKey
            )
          : null;
        if (existingBatch || existingOrder) {
          return {
            result: this.rebuildIdempotentResult(
              existingBatch,
              existingOrder,
              input.paymentMode,
              crossGroup
            ),
            createdHoldOrder: null,
            formalUnits: [],
          };
        }

        // 2. Student resolution (NEW_TRIAL creation or EXISTING lock)
        let studentProfileId: string;
        let studentNickname: string;
        let studentStatus: string;
        let createdTrialProfile = false;

        if (input.studentMode === 'NEW_TRIAL') {
          let ownerMonitorProfileId: string;
          if (isAdminActor) {
            if (input.trialProfile!.trialOwnerMonitorId) {
              ownerMonitorProfileId = input.trialProfile!.trialOwnerMonitorId;
            } else if (targetMonitorProfileId) {
              ownerMonitorProfileId = targetMonitorProfileId;
            } else {
              const primaryAdmin = await this.adminAccountMapper.findPermanentPrimaryActive(client);
              ownerMonitorProfileId = primaryAdmin?.accountId ?? actor.accountId;
            }
          } else {
            if (!actor.monitorProfileId) {
              throw new ApiError(
                'Monitor profile ID is required to create a trial student',
                403,
                'FORBIDDEN'
              );
            }
            ownerMonitorProfileId = actor.monitorProfileId;
          }

          const createdProfile = await this.trialStudentService.createTrialProfileWithClient(
            client,
            ownerMonitorProfileId,
            actor.accountId,
            {
              englishName: input.trialProfile!.englishName,
              surnameInitial: input.trialProfile!.surnameInitial,
              nicknameSuffix: input.trialProfile!.suffix ?? '',
              age: input.trialProfile!.age ?? 0,
              realName: '',
              gender: 'undisclosed',
              contactInfo: input.trialProfile!.contactInfo,
              preferredCourseTypeIds: [],
              preferredScheduleSlots: [],
            }
          );
          studentProfileId = createdProfile.id;
          studentNickname = createdProfile.nickname;
          studentStatus = createdProfile.status;
          createdTrialProfile = true;
        } else {
          const student = await this.studentProfileMapper.findByIdForUpdate(
            input.studentProfileId!,
            client
          );
          if (!student) {
            throw new ApiError('Student profile not found', 404, 'STUDENT_NOT_FOUND');
          }
          if (student.status !== 'ACTIVE' && student.status !== 'UNBOUND') {
            throw new ApiError(
              'Student profile is not active or unbound',
              409,
              'STUDENT_PROFILE_INVALID_STATUS'
            );
          }
          if (student.status === 'UNBOUND' && hasPriceOverrideFields(input)) {
            throw new ApiError(
              'Price overrides and extra prep fee are forbidden for trial students',
              400,
              'QUICK_TRIAL_PRICE_OVERRIDE_FORBIDDEN'
            );
          }
          studentProfileId = student.id;
          studentNickname = student.nickname;
          studentStatus = student.status;
        }

        // 3. Lock teacher slot overrides
        const overrides = await this.slotOverrideMapper.lockByTeacherSlots(
          input.teacherId,
          expandedSlots.map((s) => ({ lessonDate: s.lessonDate, slotStartAt: s.slotStartAt })),
          client
        );
        this.assertTeacherAvailableForSlots(expandedSlots, overrides, teacherCtx);

        // 4. Hybrid credit split: lock existing unscheduled same-tier TS if EXISTING & enabled
        const shouldUseCredits =
          input.studentMode === 'EXISTING' && input.useExistingSameTierCredits !== false;
        const lockedTimeslots = shouldUseCredits
          ? await this.timeslotMapper.lockUnscheduled1v1ForScheduling(
              studentProfileId,
              resolvedTier!.points,
              expandedSlots.length,
              client
            )
          : [];
        const consumedExistingCount = Math.min(lockedTimeslots.length, expandedSlots.length);
        const newlyOrderedCount = expandedSlots.length - consumedExistingCount;
        const formalUnits = expandedSlots.slice(0, consumedExistingCount);
        const gapUnits = expandedSlots.slice(consumedExistingCount);

        // 5. Business guards on newly ordered gap slots
        if (studentStatus === 'UNBOUND' && newlyOrderedCount > 0) {
          if (!this.systemConfigService) {
            throw new ApiError(
              'SystemConfigService is required for trial lesson limit check',
              503,
              'GUARD_NOT_READY'
            );
          }
          const maxLessons = await this.systemConfigService.getTrialOrderMaxLessons();
          const effectiveCap = Math.min(4, maxLessons);
          if (newlyOrderedCount > effectiveCap) {
            throw new ApiError(
              `Trial student order cannot exceed ${effectiveCap} lessons`,
              400,
              'TRIAL_LESSON_LIMIT_EXCEEDED',
              { requested: newlyOrderedCount, maxAllowed: effectiveCap }
            );
          }
        }

        if (
          input.paymentMode === 'PAID' &&
          newlyOrderedCount > 0 &&
          input.paymentConfirmed !== true
        ) {
          throw new ApiError(
            'Payment confirmation is required when creating a PAID order',
            400,
            'PAYMENT_CONFIRMATION_REQUIRED'
          );
        }

        if (input.paymentMode === 'HOLD' && newlyOrderedCount > 0) {
          if (!this.orderDeductionPort!.createPreScheduledOrderWithClient) {
            throw new ApiError('Order deduction port is not configured', 503, 'GUARD_NOT_READY');
          }
          if (!this.scheduleHoldPort || !this.scheduleHoldPort.isReady()) {
            throw new ApiError('Schedule hold port is not ready', 503, 'GUARD_NOT_READY');
          }
          if (gapUnits[0].lessonStartAt.getTime() - nowMs < 3 * MS_PER_HOUR) {
            throw new ApiError(
              'Temporary pre-schedule hold requires at least 3 hours lead time',
              400,
              'PRE_SCHEDULE_LEAD_TIME_TOO_SHORT'
            );
          }
          if (
            !input.confirmDuplicatePreSchedule &&
            this.orderDeductionPort!.findActivePreScheduledByStudentTeacher
          ) {
            const duplicates = await this.orderDeductionPort!.findActivePreScheduledByStudentTeacher(
              client,
              studentProfileId,
              input.teacherId,
              'TEMP'
            );
            if (duplicates.length > 0) {
              throw new ApiError(
                'An active pre-schedule order already exists for this student and teacher',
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
        }

        // 6. Conflict check across all requested slots
        await this.conflictChecker.assertNoOverlap([studentProfileId], expandedSlots, client);

        const batchId = generateShortUuid();
        const snapshots: ScheduleBatchSlotSnapshot[] = [];
        const occupancyInputs: CreateTeacherSlotOccupancyDbInput[] = [];
        const slotIds: string[] = [];
        let orderId: string | null = null;
        let createdHoldOrder: CourseOrderRecord | null = null;
        let scheduledCount = 0;

        // 7a. Consume existing K same-tier timeslots on earliest slots
        for (let i = 0; i < consumedExistingCount; i += 1) {
          const slot = formalUnits[i];
          const ts = lockedTimeslots[i];

          await this.timeslotMapper.markScheduled(
            {
              id: ts.id,
              scheduleKind: 'TEMP',
              lessonDate: slot.lessonDate,
              slotStartAt: slot.slotStartAt,
              slotEndAt: slot.slotEndAt,
              lessonStartAt: slot.lessonStartAt,
              lessonEndAt: slot.lessonEndAt,
              originalTeacherId: input.teacherId,
              currentTeacherId: input.teacherId,
              actualStudentProfileId: studentProfileId,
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
            timeslotId: ts.id,
          });

          snapshots.push({
            timeslotId: ts.id,
            lessonDate: slot.lessonDate,
            slotStartAt: slot.slotStartAt,
            slotEndAt: slot.slotEndAt,
            orderId: ts.orderId,
          });
          slotIds.push(ts.id);
          scheduledCount += 1;
        }

        // 7b. Handle gap slots (count - K)
        if (newlyOrderedCount > 0) {
          if (input.paymentMode === 'PAID') {
            const orderResult = await this.orderDeductionPort!.createPaidTempOrderAndMintTimeslots(
              client,
              {
                studentProfileId,
                teacherProfileId: input.teacherId,
                slotCount: newlyOrderedCount,
                lessonDateUtc8: input.lessonDate,
                actorAccountId: actor.accountId,
                actorRole: isAdminActor ? 'ADMIN' : 'MONITOR',
                proofKeys: input.proofKeys,
              }
            );
            if (orderResult.timeslotIds.length < newlyOrderedCount) {
              throw new ApiError(
                'Minted timeslot count does not match requested gap slot count',
                500,
                'INTERNAL_SERVER_ERROR'
              );
            }
            orderId = orderResult.orderId;

            for (let i = 0; i < newlyOrderedCount; i += 1) {
              const slot = gapUnits[i];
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
                  actualStudentProfileId: studentProfileId,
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
              slotIds.push(tsId);
              scheduledCount += 1;
            }
          } else {
            // HOLD mode: create PRE_SCHEDULED order + PRE_SCHEDULE_HOLD occupancies
            const earliestHoldStartMs = gapUnits[0].lessonStartAt.getTime();
            const overdueCancelAt = new Date(earliestHoldStartMs - 3 * MS_PER_HOUR);

            createdHoldOrder = await this.orderDeductionPort!.createPreScheduledOrderWithClient!(
              client,
              {
                studentProfileId,
                teacherProfileId: input.teacherId,
                preScheduleKind: 'TEMP',
                priceTierId: resolvedTier!.tierId,
                priceTierPoints: resolvedTier!.points,
                lessonCount: newlyOrderedCount,
                hasExtraPrepFee: Boolean(input.hasExtraPrepFee),
                receivedPoints: input.receivedPoints,
                forceSubmit: Boolean(input.forceSubmit),
                forceReason: input.forceReason,
                overdueCancelAt,
                idempotencyKey: input.idempotencyKey,
                actorAccountId: actor.accountId,
                actorRole: isAdminActor ? 'ADMIN' : 'MONITOR',
              }
            );
            orderId = createdHoldOrder.id;

            await this.scheduleHoldPort!.reserveExplicitHolds(client, {
              orderId: createdHoldOrder.id,
              occupancyKind: 'PRE_SCHEDULE_HOLD',
              teacherId: input.teacherId,
              studentProfileId,
              slots: gapUnits.map((u) => ({
                lessonDate: u.lessonDate,
                slotStartAt: u.slotStartAt,
              })),
            });
          }
        }

        // Insert formal occupancies strictly sorted
        if (occupancyInputs.length > 0) {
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
        }

        // 8. Always insert unified schedule_batch_tasks row (including pure HOLD scheduledCount = 0)
        const quickTrialMeta: QuickTrialBatchMeta = {
          createdTrialProfile,
          paymentMode: input.paymentMode,
          consumedExistingCount,
          newlyOrderedCount,
          crossGroup,
          studentNickname,
          orderId,
          slotIds,
        };

        await this.scheduleBatchTaskMapper.insert(
          {
            id: batchId,
            idempotencyKey: input.idempotencyKey,
            batchMode:
              input.paymentMode === 'PAID' && newlyOrderedCount > 0
                ? 'QUICK_BOOK_ORDER'
                : 'TEMP_1V1',
            operatorId: actor.accountId,
            operatorRole: actor.role,
            teacherId: input.teacherId,
            studentProfileId,
            classId: null,
            priceTierPoints: resolvedTier!.points,
            scheduledCount,
            remainingUnscheduledCount: 0,
            replacedRenewalOrderId: null,
            preScheduledOrderId: createdHoldOrder?.id ?? null,
            slotSnapshotsJson: snapshots,
            quickTrialMeta,
          },
          client
        );

        await this.entityStateLogMapper.append(
          {
            entityType: 'SCHEDULE_BATCH',
            entityId: batchId,
            fromStatus: 'UNSCHEDULED',
            toStatus: scheduledCount > 0 ? 'SCHEDULED' : 'PENDING_HOLD',
            actorAccountId: actor.accountId,
            reason: 'QUICK_TRIAL_BOOK',
            contextJson: {
              orderId,
              teacherId: input.teacherId,
              paymentMode: input.paymentMode,
              createdTrialProfile,
              consumedExistingCount,
              newlyOrderedCount,
              crossGroup,
            },
          },
          client
        );

        return {
          result: {
            studentProfileId,
            studentNickname,
            createdTrialProfile,
            paymentMode: input.paymentMode,
            orderId,
            batchId,
            slotIds,
            consumedExistingCount,
            newlyOrderedCount,
            priceTierPoints: resolvedTier!.points,
            crossGroup,
            idempotent: false,
          },
          createdHoldOrder,
          formalUnits:
            input.paymentMode === 'PAID'
              ? expandedSlots
              : formalUnits,
        };
      });
    } catch (err) {
      this.emitTelemetry({
        event: 'quick_trial_book.rolled_back',
        entrySource: input.entrySource,
        studentMode: input.studentMode,
        paymentMode: input.paymentMode,
        teacherId: input.teacherId,
        actorAccountId: actor.accountId,
        actorRole: actor.role,
        errorCode: ApiError.isApiError(err) ? err.errorCode : 'INTERNAL_SERVER_ERROR',
      });
      throw err;
    }

    const { result, createdHoldOrder, formalUnits } = txOutcome;

    this.emitTelemetry({
      event: 'quick_trial_book.submitted',
      entrySource: input.entrySource,
      studentMode: input.studentMode,
      paymentMode: input.paymentMode,
      teacherId: input.teacherId,
      actorAccountId: actor.accountId,
      actorRole: actor.role,
      crossGroup: result.crossGroup,
      consumedExistingCount: result.consumedExistingCount,
      newlyOrderedCount: result.newlyOrderedCount,
      createdTrialProfile: result.createdTrialProfile,
      idempotent: result.idempotent,
    });

    // 9. Post-commit notifications
    if (!result.idempotent) {
      if (result.paymentMode === 'PAID' && this.notificationPort && formalUnits.length > 0) {
        const slotSummary =
          formalUnits
            .slice(0, 3)
            .map((s) => `${s.lessonDate} ${s.slotStartAt}-${s.slotEndAt}`)
            .join('; ') + (formalUnits.length > 3 ? ` (+${formalUnits.length - 3})` : '');
        try {
          await this.notificationPort.notifyBatchScheduled({
            teacherId: input.teacherId,
            batchId: result.batchId,
            mode: result.newlyOrderedCount > 0 ? 'QUICK_BOOK_ORDER' : 'TEMP_1V1',
            scheduledCount: formalUnits.length,
            crossGroup: result.crossGroup,
            targetMonitorProfileId,
            actorAccountId: actor.accountId,
            actorName: actor.accountName ?? actor.accountId,
            studentProfileId: result.studentProfileId,
            slotSummary,
            classId: null,
            replacedRenewalOrderId: null,
            firstLessonStartAtMs: formalUnits[0]?.lessonStartAt.getTime() ?? null,
          });
        } catch {
          // Post-commit notification must not fail committed transaction
        }
      }

      // HOLD sends zero teacher notification; official students notify parent of bill
      if (
        result.paymentMode === 'HOLD' &&
        createdHoldOrder &&
        createdHoldOrder.parentAccountId &&
        this.autoRenewalNotificationPort
      ) {
        try {
          await this.autoRenewalNotificationPort.dispatchAfterCommit({
            type: 'PRE_SCHEDULE_CREATED',
            orderId: createdHoldOrder.id,
            targetKey: `PRE_SCHED_CREATED:${createdHoldOrder.id}`,
            kind: 'ONE_ON_ONE',
            holderAccountId: createdHoldOrder.holderAccountId,
            parentAccountId: createdHoldOrder.parentAccountId,
            classId: null,
            overdueCancelAt: createdHoldOrder.overdueCancelAt,
          });
        } catch {
          // Post-commit notification must not fail committed transaction
        }
      }
    }

    return result;
  }
}
