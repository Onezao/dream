/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { CourseOrderItemMapper } from '../../db/CourseOrderItemMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { CourseOrderProofMapper } from '../../db/CourseOrderProofMapper.js';
import { CourseOrderReallocationLogMapper } from '../../db/CourseOrderReallocationLogMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import { PriceTierMapper } from '../../db/PriceTierMapper.js';
import { ClassMapper } from '../../db/ClassMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type { ClassOrderLockPort } from '../classes/classes.types.js';
import type { M4NotificationPort } from '../notification/notification.types.js';
import type { SchedulingNotificationPort } from '../scheduling/scheduling.types.js';
import { AuditHelper } from '../shared/AuditHelper.js';
import {
  SystemConfigService,
  TRIAL_ORDER_MAX_LESSONS_DEFAULT,
} from '../shared/SystemConfigService.js';
import {
  bestEffortCancelDelayedTask,
  buildRenewalExpireIdempotencyKey,
  buildRenewalT48hIdempotencyKey,
  type TaskDelaySchedulerPort,
} from '../shared/TaskDelaySchedulerPort.js';
import {
  AddOrderProofsSchema,
  AdminAccountPort,
  AutoRenewalNotificationPort,
  CancelOrderInput,
  CancelOrderSchema,
  ConfirmPaymentInput,
  ConfirmPaymentResult,
  CourseOrderProofRecord,
  CourseOrderReallocationLogRecord,
  CourseOrderRecord,
  CreateGroupOrderInput,
  CreateGroupOrderSchema,
  CreateOneOnOneOrderInput,
  CreateOneOnOneOrderSchema,
  CreatePaidTempOrderParams,
  CreatePaidTempOrderResult,
  CreatePreScheduledOrderParams,
  LastPaidHolderType,
  OrderActorContext,
  OrderDeductionPort,
  OrderEditPermissions,
  OrderSnapshotItem,
  OrderStudentCandidateDto,
  OrderViewAccess,
  ParentRenewalActionInput,
  ParentRenewalActionSchema,
  PreScheduleKind,
  PreScheduleSlotInput,
  ProofUploaderRole,
  ReallocateCreditsInput,
  ReallocateCreditsSchema,
  ReallocationSliceDetail,
  ReferenceLeaveQuotaResult,
  ReverseReallocationCandidateDto,
  SearchOrderStudentCandidatesQuerySchema,
  StudentOrderVerificationSummaryDto,
  StudentVerificationSummaryParamsSchema,
  TimeslotRecord,
  TrialForceSubmitAuditPayload,
  TrialForceSubmitAuditPort,
  UpdateAutoRenewalOrderInput,
  UpdateAutoRenewalOrderSchema,
} from './orders.types.js';
import { computeOverdueCancelAt } from './AutoRenewalService.js';
import { FailClosedScheduleHoldStub, ScheduleHoldPort } from './ScheduleHoldPort.js';

const EXTRA_PREP_FEE_POINTS = 10;
const MAX_ORDER_PROOFS = 5;
const LEAVE_QUOTA_RATIO = 0.125;
const MS_PER_DAY = 86_400_000;
const MS_PER_HOUR = 3_600_000;
const UTC8_OFFSET_HOURS = 8;
const RESIGNATION_WINDOW_DAYS = 27;

/**
 * Adds whole days to a `YYYY-MM-DD` date string using UTC arithmetic.
 */
function addDaysToIsoDate(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const ms = Date.UTC(year, month - 1, day) + days * MS_PER_DAY;
  return new Date(ms).toISOString().slice(0, 10);
}

export interface OrderTeacherPricingPort {
  getEffectiveTierOnDate(
    teacherId: string,
    targetDateUtc8: string,
    client?: PoolClient
  ): Promise<{ tierId: string; points: number } | null>;
}

export interface PricingTierLine {
  priceTierId: string;
  tierPoints: number;
  lessonCount: number;
}

/**
 * Pure integer computation of expected order points:
 * `sum(lessonCount_i * (tierPoints_i + (hasExtraPrepFee ? 10 : 0)))`.
 */
export function computeExpectedPoints(
  items: ReadonlyArray<{ tierPoints: number; lessonCount: number }>,
  hasExtraPrepFee: boolean
): number {
  const prep = hasExtraPrepFee ? EXTRA_PREP_FEE_POINTS : 0;
  let total = 0;
  for (const item of items) {
    total += item.lessonCount * (item.tierPoints + prep);
  }
  return total;
}

/**
 * Pure fission algorithm for 1v1 orders with remainder absorption into the last row/lesson.
 * Guarantees `sum(totalPoints) === receivedPoints` and every lesson `totalPoints >= 1`.
 */
export function fissionOneOnOneSnapshots(params: {
  items: ReadonlyArray<{ tierPoints: number; lessonCount: number }>;
  hasExtraPrepFee: boolean;
  receivedPoints: number;
}): { rowAllocations: number[]; snapshots: OrderSnapshotItem[] } {
  const { items, hasExtraPrepFee, receivedPoints } = params;
  const prep: 0 | 10 = hasExtraPrepFee ? 10 : 0;
  const totalExpected = computeExpectedPoints(items, hasExtraPrepFee);

  if (totalExpected <= 0 || items.length === 0) {
    throw new ApiError('Invalid order items for fission', 400, 'VALIDATION_FAILED');
  }

  const rowAllocations: number[] = [];
  if (receivedPoints === totalExpected) {
    for (const item of items) {
      rowAllocations.push(item.lessonCount * (item.tierPoints + prep));
    }
  } else if (items.length === 1) {
    rowAllocations.push(receivedPoints);
  } else {
    let allocatedSoFar = 0;
    for (let i = 0; i < items.length - 1; i += 1) {
      const rowExpected = items[i].lessonCount * (items[i].tierPoints + prep);
      const alloc = Math.floor((receivedPoints * rowExpected) / totalExpected);
      rowAllocations.push(alloc);
      allocatedSoFar += alloc;
    }
    rowAllocations.push(receivedPoints - allocatedSoFar);
  }

  const snapshots: OrderSnapshotItem[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const rowAlloc = rowAllocations[i];
    const base = Math.floor(rowAlloc / item.lessonCount);
    const rem = rowAlloc % item.lessonCount;

    if (base < 1) {
      throw new ApiError(
        'Order points are too low for the requested lesson count',
        400,
        'ORDER_POINTS_TOO_LOW_FOR_LESSONS'
      );
    }

    for (let j = 0; j < item.lessonCount; j += 1) {
      const totalPoints = j === item.lessonCount - 1 ? base + rem : base;
      if (totalPoints < 1) {
        throw new ApiError(
          'Order points are too low for the requested lesson count',
          400,
          'ORDER_POINTS_TOO_LOW_FOR_LESSONS'
        );
      }
      snapshots.push({
        priceTierPoints: item.tierPoints,
        extraPrepFeePoints: prep,
        totalPoints,
      });
    }
  }

  return { rowAllocations, snapshots };
}

/**
 * Pure fission algorithm for 1vN group orders with remainder absorption into the last lesson.
 */
export function fissionGroupSnapshots(params: {
  lessonCount: number;
  receivedPoints: number;
}): OrderSnapshotItem[] {
  const { lessonCount, receivedPoints } = params;
  if (lessonCount < 1) {
    throw new ApiError('Invalid lesson count for group order', 400, 'VALIDATION_FAILED');
  }

  const base = Math.floor(receivedPoints / lessonCount);
  const rem = receivedPoints % lessonCount;

  if (base < 1) {
    throw new ApiError(
      'Order points are too low for the requested lesson count',
      400,
      'ORDER_POINTS_TOO_LOW_FOR_LESSONS'
    );
  }

  const snapshots: OrderSnapshotItem[] = [];
  for (let i = 0; i < lessonCount; i += 1) {
    snapshots.push({
      priceTierPoints: null,
      extraPrepFeePoints: 0,
      totalPoints: i === lessonCount - 1 ? base + rem : base,
    });
  }
  return snapshots;
}

/**
 * Pure soft reference leave quota calculation (`floor(effectiveLessons * 0.125)`).
 */
export function computeReferenceLeaveQuota(effectiveLessonCount: number): number {
  if (effectiveLessonCount <= 0) {
    return 0;
  }
  return Math.floor(effectiveLessonCount * LEAVE_QUOTA_RATIO);
}

/**
 * Masks a student contact string to reveal only the last 4 characters when longer than 4 chars.
 */
export function maskContactLast4(contactInfo: string | null | undefined): string | null {
  const trimmed = (contactInfo ?? '').trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.length <= 4) {
    return trimmed;
  }
  return `****${trimmed.slice(-4)}`;
}

export interface CourseOrderServiceDeps {
  db?: DatabaseService;
  courseOrderMapper?: CourseOrderMapper;
  courseOrderItemMapper?: CourseOrderItemMapper;
  courseOrderProofMapper?: CourseOrderProofMapper;
  reallocationLogMapper?: CourseOrderReallocationLogMapper;
  timeslotMapper?: TimeslotMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  priceTierMapper?: PriceTierMapper;
  studentProfileMapper?: StudentProfileMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  auditLogMapper?: AuditLogMapper;
  classOrderLockPort?: ClassOrderLockPort;
  scheduleHoldPort?: ScheduleHoldPort;
  teacherPricingPort?: OrderTeacherPricingPort;
  adminAccountPort?: AdminAccountPort;
  m4NotificationPort?: M4NotificationPort;
  teacherProfileMapper?: TeacherProfileMapper;
  classMapper?: ClassMapper;
  autoRenewalNotificationPort?: AutoRenewalNotificationPort;
  trialForceSubmitAuditPort?: TrialForceSubmitAuditPort;
  schedulingNotificationPort?: SchedulingNotificationPort;
  taskDelaySchedulerPort?: TaskDelaySchedulerPort;
  systemConfigService?: Pick<SystemConfigService, 'getTrialOrderMaxLessons'>;
  now?: () => number;
}

/**
 * L3 domain service managing M2A course orders, atomic TS minting, proof uploads,
 * auto-renewal order edits, parent renewal actions, and same-family credit reallocations.
 */
export class CourseOrderService implements OrderDeductionPort {
  private readonly db?: DatabaseService;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly courseOrderItemMapper: CourseOrderItemMapper;
  private readonly courseOrderProofMapper: CourseOrderProofMapper;
  private readonly reallocationLogMapper: CourseOrderReallocationLogMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly priceTierMapper: PriceTierMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly classOrderLockPort?: ClassOrderLockPort;
  private readonly scheduleHoldPort: ScheduleHoldPort;
  private readonly teacherPricingPort?: OrderTeacherPricingPort;
  private readonly adminAccountPort?: AdminAccountPort;
  private readonly m4NotificationPort?: M4NotificationPort;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly classMapper: ClassMapper;
  private readonly autoRenewalNotificationPort?: AutoRenewalNotificationPort;
  private readonly trialForceSubmitAuditPort?: TrialForceSubmitAuditPort;
  private readonly schedulingNotificationPort?: SchedulingNotificationPort;
  private readonly taskDelaySchedulerPort?: TaskDelaySchedulerPort;
  private readonly systemConfigService?: Pick<SystemConfigService, 'getTrialOrderMaxLessons'>;
  private readonly now: () => number;

  constructor(deps: CourseOrderServiceDeps = {}) {
    this.db = deps.db;
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.courseOrderItemMapper = deps.courseOrderItemMapper ?? new CourseOrderItemMapper(deps.db);
    this.courseOrderProofMapper =
      deps.courseOrderProofMapper ?? new CourseOrderProofMapper(deps.db);
    this.reallocationLogMapper =
      deps.reallocationLogMapper ?? new CourseOrderReallocationLogMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper(deps.db);
    this.priceTierMapper = deps.priceTierMapper ?? new PriceTierMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.classOrderLockPort = deps.classOrderLockPort;
    this.scheduleHoldPort = deps.scheduleHoldPort ?? new FailClosedScheduleHoldStub();
    this.teacherPricingPort = deps.teacherPricingPort;
    this.adminAccountPort = deps.adminAccountPort;
    this.m4NotificationPort = deps.m4NotificationPort;
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.autoRenewalNotificationPort = deps.autoRenewalNotificationPort;
    this.trialForceSubmitAuditPort = deps.trialForceSubmitAuditPort;
    this.schedulingNotificationPort = deps.schedulingNotificationPort;
    this.taskDelaySchedulerPort = deps.taskDelaySchedulerPort;
    this.systemConfigService = deps.systemConfigService;
    this.now = deps.now ?? (() => Date.now());
  }

  private async resolveTrialMaxLessons(): Promise<number> {
    if (this.systemConfigService) {
      return this.systemConfigService.getTrialOrderMaxLessons();
    }
    return TRIAL_ORDER_MAX_LESSONS_DEFAULT;
  }

  private async dispatchTrialForceSubmitAudit(
    payload: TrialForceSubmitAuditPayload | null
  ): Promise<void> {
    if (!payload || payload.actorRole !== 'MONITOR' || !this.trialForceSubmitAuditPort) {
      return;
    }
    try {
      await this.trialForceSubmitAuditPort.notifyAfterCommit(payload);
    } catch {
      // Audit notification failures are logged upstream and never roll back committed orders.
    }
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  private async cancelAutoRenewalDelayedTasks(
    orderId: string,
    includeReminder: boolean
  ): Promise<void> {
    if (includeReminder) {
      await bestEffortCancelDelayedTask(
        this.taskDelaySchedulerPort,
        buildRenewalT48hIdempotencyKey(orderId)
      );
    }
    await bestEffortCancelDelayedTask(
      this.taskDelaySchedulerPort,
      buildRenewalExpireIdempotencyKey(orderId)
    );
  }

  private assertUniqueProofKeys(proofKeys: string[]): void {
    const seen = new Set<string>();
    for (const key of proofKeys) {
      if (seen.has(key)) {
        throw new ApiError('Duplicate proof key in request', 409, 'PROOF_DUPLICATE_KEY');
      }
      seen.add(key);
    }
  }

  private assertCanManageOrder(actor: OrderActorContext, order: CourseOrderRecord): void {
    if (actor.role === 'ADMIN') {
      return;
    }
    if (actor.role === 'MONITOR' && actor.accountId === order.holderAccountId) {
      return;
    }
    throw new ApiError(
      'Only the funds holder or an administrator can manage this order',
      403,
      'FORBIDDEN_NOT_HOLDER'
    );
  }

  /**
   * Resolves field-level edit permissions for an order from the actor's role and profile links.
   * Shared by the public controller-facing helper and the edit transaction so the matrix has a
   * single implementation.
   */
  private async resolveOrderEditPermissions(
    actor: OrderActorContext,
    order: CourseOrderRecord,
    client?: PoolClient
  ): Promise<OrderEditPermissions> {
    const isAdmin = actor.role === 'ADMIN';
    const isHolder = actor.role === 'MONITOR' && actor.accountId === order.holderAccountId;

    if (order.orderKind === 'GROUP') {
      return {
        canEditBilling: isHolder || isAdmin,
        canEditSchedule: isHolder || isAdmin,
        canChangeTeacher: false,
      };
    }

    const actorMonitor =
      actor.role === 'MONITOR'
        ? await this.monitorProfileMapper.findByAccountId(actor.accountId, client)
        : null;
    const teacher = order.intendedTeacherProfileId
      ? await this.teacherProfileMapper.findById(order.intendedTeacherProfileId, client)
      : null;
    const isTeacherMonitor =
      actorMonitor !== null &&
      teacher !== null &&
      actorMonitor.id === teacher.monitorProfileId;
    const isPendingHoldOrder =
      (order.source === 'AUTO_RENEWAL' || order.source === 'PRE_SCHEDULED') &&
      order.status === 'PENDING_CONFIRM';

    return {
      canEditBilling: isHolder || isAdmin,
      canEditSchedule: (isTeacherMonitor && isPendingHoldOrder) || isAdmin,
      canChangeTeacher: isAdmin || isHolder,
    };
  }

  /**
   * Public field-level permission snapshot for the orders controller (supports IDOR-safe UI).
   */
  async getOrderEditPermissions(
    actor: OrderActorContext,
    order: CourseOrderRecord,
    client?: PoolClient
  ): Promise<OrderEditPermissions> {
    return this.resolveOrderEditPermissions(actor, order, client);
  }

  /**
   * Returns the current UTC+8 calendar date as a `YYYY-MM-DD` string, independent of host TZ.
   */
  private todayUtc8Date(): string {
    return new Date(this.now() + UTC8_OFFSET_HOURS * MS_PER_HOUR).toISOString().slice(0, 10);
  }

  /**
   * AC-2A-22: single read-visibility rule for order detail.
   * - ADMIN: always readable.
   * - PARENT: only own 1v1 orders (the controller still applies its 404 masking).
   * - MONITOR holder: readable, not a collaborator.
   * - MONITOR collaborator: `AUTO_RENEWAL` + `PENDING_CONFIRM` intended teacher monitor, or a
   *   `ONE_ON_ONE` order whose intended teacher / active timeslot teacher belongs to the monitor.
   */
  async canViewOrder(
    actor: OrderActorContext,
    order: CourseOrderRecord,
    client?: PoolClient
  ): Promise<OrderViewAccess> {
    if (actor.role === 'ADMIN') {
      return { canView: true, isReadOnlyCollaborator: false };
    }

    if (actor.role === 'PARENT') {
      const canView =
        order.orderKind === 'ONE_ON_ONE' && order.parentAccountId === actor.accountId;
      return { canView, isReadOnlyCollaborator: false };
    }

    if (actor.accountId === order.holderAccountId) {
      return { canView: true, isReadOnlyCollaborator: false };
    }

    const actorMonitor = await this.monitorProfileMapper.findByAccountId(actor.accountId, client);
    if (!actorMonitor) {
      return { canView: false, isReadOnlyCollaborator: false };
    }

    const teacher = order.intendedTeacherProfileId
      ? await this.teacherProfileMapper.findById(order.intendedTeacherProfileId, client)
      : null;
    const isIntendedTeacherMonitor =
      teacher !== null && teacher.monitorProfileId === actorMonitor.id;

    if (
      (order.source === 'AUTO_RENEWAL' || order.source === 'PRE_SCHEDULED') &&
      order.status === 'PENDING_CONFIRM' &&
      isIntendedTeacherMonitor
    ) {
      const permissions = await this.resolveOrderEditPermissions(actor, order, client);
      return {
        canView: true,
        isReadOnlyCollaborator:
          !permissions.canEditBilling &&
          !permissions.canEditSchedule &&
          !permissions.canChangeTeacher,
      };
    }

    if (order.orderKind === 'ONE_ON_ONE') {
      const hasActiveTimeslotTeacher =
        order.studentProfileId !== null
          ? await this.timeslotMapper.hasActiveTeacherUnderMonitor(
              order.studentProfileId,
              actorMonitor.id,
              client
            )
          : false;
      if (isIntendedTeacherMonitor || hasActiveTimeslotTeacher) {
        const permissions = await this.resolveOrderEditPermissions(actor, order, client);
        return {
          canView: true,
          isReadOnlyCollaborator:
            !permissions.canEditBilling &&
            !permissions.canEditSchedule &&
            !permissions.canChangeTeacher,
        };
      }
    }

    return { canView: false, isReadOnlyCollaborator: false };
  }

  /**
   * Resolves the account id of the monitor responsible for a teacher, if one exists.
   */
  private async resolveTeacherMonitorAccountId(
    teacherProfileId: string | null,
    client?: PoolClient
  ): Promise<string | null> {
    if (!teacherProfileId) {
      return null;
    }
    try {
      const teacher = await this.teacherProfileMapper.findById(teacherProfileId, client);
      if (!teacher?.monitorProfileId) {
        return null;
      }
      const monitor = await this.monitorProfileMapper.findById(
        teacher.monitorProfileId,
        client
      );
      return monitor?.accountId ?? null;
    } catch {
      return null;
    }
  }

  private async resolvePricingLines(
    items: ReadonlyArray<{ priceTierId: string; lessonCount: number }>,
    client: PoolClient
  ): Promise<PricingTierLine[]> {
    const lines: PricingTierLine[] = [];
    for (const item of items) {
      const tier = await this.priceTierMapper.findById(item.priceTierId, client);
      if (!tier || tier.status !== 'ACTIVE') {
        throw new ApiError('Price tier not found or inactive', 400, 'VALIDATION_FAILED');
      }
      lines.push({
        priceTierId: tier.id,
        tierPoints: tier.points,
        lessonCount: item.lessonCount,
      });
    }
    return lines;
  }

  /**
   * Creates a manual 1v1 course order in `PENDING_CONFIRM` status.
   */
  async createOneOnOneOrder(
    actor: OrderActorContext,
    input: CreateOneOnOneOrderInput,
    traceId?: string
  ): Promise<CourseOrderRecord> {
    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError('Forbidden', 403, 'FORBIDDEN_NOT_HOLDER');
    }

    const parsed = CreateOneOnOneOrderSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const data = parsed.data;
    this.assertUniqueProofKeys(data.proofKeys);

    const txResult = await this.runTx(async (client) => {
      const student = await this.studentProfileMapper.findById(data.studentProfileId, client);
      if (!student || student.status === 'ARCHIVED') {
        throw new ApiError('Student profile not found or archived', 404, 'VALIDATION_FAILED');
      }

      const lines = await this.resolvePricingLines(data.items, client);
      const totalLessons = lines.reduce((sum, l) => sum + l.lessonCount, 0);
      const expectedPoints = computeExpectedPoints(lines, data.hasExtraPrepFee);

      if (student.status === 'UNBOUND') {
        const trialMaxLessons = await this.resolveTrialMaxLessons();
        if (totalLessons < 1 || totalLessons > trialMaxLessons) {
          throw new ApiError(
            `Trial student orders must contain between 1 and ${trialMaxLessons} lessons`,
            400,
            'TRIAL_ORDER_LESSON_LIMIT',
            { maxLessons: trialMaxLessons }
          );
        }
      }

      const trimmedForceReason = data.forceReason?.trim() ?? '';
      const isPriceOverridden = data.receivedPoints !== expectedPoints;
      if (isPriceOverridden) {
        if (!data.forceSubmit) {
          throw new ApiError(
            'Received points do not match expected points',
            400,
            'PRICE_CALCULATION_MISMATCH'
          );
        }
        if (trimmedForceReason.length < 1 || trimmedForceReason.length > 200) {
          throw new ApiError('Force submit reason is required', 400, 'FORCE_REASON_REQUIRED');
        }
      }

      const { rowAllocations } = fissionOneOnOneSnapshots({
        items: lines,
        hasExtraPrepFee: data.hasExtraPrepFee,
        receivedPoints: data.receivedPoints,
      });

      const order = await this.courseOrderMapper.create(
        {
          orderKind: 'ONE_ON_ONE',
          source: 'MANUAL',
          status: 'PENDING_CONFIRM',
          studentProfileId: student.id,
          parentAccountId: student.accountId ?? null,
          holderAccountId: actor.accountId,
          intendedTeacherProfileId: data.intendedTeacherProfileId ?? null,
          hasExtraPrepFee: data.hasExtraPrepFee,
          totalLessons,
          expectedPoints,
          receivedPoints: data.receivedPoints,
          forceSubmitReason: data.forceSubmit ? (trimmedForceReason || null) : null,
          hasProof: data.proofKeys.length > 0,
          createdBy: actor.accountId,
        },
        client
      );

      await this.courseOrderItemMapper.bulkInsert(
        order.id,
        lines.map((line, index) => ({
          lineNo: index + 1,
          priceTierId: line.priceTierId,
          priceTierPoints: line.tierPoints,
          lessonCount: line.lessonCount,
          allocatedPoints: rowAllocations[index],
        })),
        client
      );

      if (data.proofKeys.length > 0) {
        const uploaderRole: ProofUploaderRole = actor.role === 'ADMIN' ? 'ADMIN' : 'MONITOR';
        await this.courseOrderProofMapper.bulkInsert(
          order.id,
          data.proofKeys.map((objectKey) => ({
            objectKey,
            uploadedBy: actor.accountId,
            uploaderRole,
          })),
          client
        );
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'COURSE_ORDER',
          entityId: order.id,
          fromStatus: null,
          toStatus: 'PENDING_CONFIRM',
          actorAccountId: actor.accountId,
          reason: 'CREATE_ONE_ON_ONE_ORDER',
          traceId: traceId ?? null,
        },
        client
      );

      let auditPayload: TrialForceSubmitAuditPayload | null = null;
      if (
        actor.role === 'MONITOR' &&
        student.status === 'UNBOUND' &&
        isPriceOverridden &&
        data.forceSubmit === true
      ) {
        const monitor = await this.monitorProfileMapper.findByAccountId(actor.accountId, client);
        auditPayload = {
          orderId: order.id,
          studentProfileId: student.id,
          studentCanonicalName: student.nickname,
          actorAccountId: actor.accountId,
          actorRole: 'MONITOR',
          monitorName: monitor?.displayName ?? actor.accountId,
          totalLessons,
          expectedPoints,
          receivedPoints: data.receivedPoints,
          pointsDelta: data.receivedPoints - expectedPoints,
          forceReason: trimmedForceReason,
          traceId: traceId ?? null,
        };
      }

      return { order, auditPayload };
    });

    await this.dispatchTrialForceSubmitAudit(txResult.auditPayload);
    return txResult.order;
  }

  /**
   * Creates a manual 1vN group class course order, acquiring `ClassOrderLockPort` lock.
   */
  async createGroupOrder(
    actor: OrderActorContext,
    input: CreateGroupOrderInput,
    traceId?: string
  ): Promise<CourseOrderRecord> {
    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError('Forbidden', 403, 'FORBIDDEN_NOT_HOLDER');
    }

    const parsed = CreateGroupOrderSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const data = parsed.data;
    this.assertUniqueProofKeys(data.proofKeys);

    if (!this.classOrderLockPort) {
      throw new ApiError('Class order lock port is not ready', 503, 'GUARD_NOT_READY');
    }

    fissionGroupSnapshots({
      lessonCount: data.lessonCount,
      receivedPoints: data.receivedPoints,
    });

    const lockPort = this.classOrderLockPort;

    return this.runTx(async (client) => {
      const lockedClass = await lockPort.lockForOrder(data.classId, client);
      if (actor.role === 'MONITOR' && lockedClass.ownerMonitorAccountId !== actor.accountId) {
        throw new ApiError('Forbidden', 403, 'FORBIDDEN_NOT_HOLDER');
      }

      if (lockedClass.teacherProfileId) {
        const teacher = await this.teacherProfileMapper.findById(
          lockedClass.teacherProfileId,
          client
        );
        if (!teacher || teacher.status !== 'ACTIVE') {
          throw new ApiError('Teacher is not active for group ordering', 409, 'TEACHER_NOT_ACTIVE');
        }
        const windowEnd = addDaysToIsoDate(this.todayUtc8Date(), RESIGNATION_WINDOW_DAYS);
        if (teacher.resignationDate && teacher.resignationDate <= windowEnd) {
          throw new ApiError(
            'Teacher resignation falls within the group order window',
            409,
            'TEACHER_RESIGNATION_WINDOW'
          );
        }
      }

      const order = await this.courseOrderMapper.create(
        {
          orderKind: 'GROUP',
          source: 'MANUAL',
          status: 'PENDING_CONFIRM',
          classId: data.classId,
          holderAccountId: lockedClass.ownerMonitorAccountId,
          hasExtraPrepFee: false,
          totalLessons: data.lessonCount,
          expectedPoints: null,
          receivedPoints: data.receivedPoints,
          hasProof: data.proofKeys.length > 0,
          linkedDissolvedClassId: data.linkedDissolvedClassId ?? null,
          businessRemark: data.businessRemark ?? null,
          createdBy: actor.accountId,
        },
        client
      );

      if (data.proofKeys.length > 0) {
        const uploaderRole: ProofUploaderRole = actor.role === 'ADMIN' ? 'ADMIN' : 'MONITOR';
        await this.courseOrderProofMapper.bulkInsert(
          order.id,
          data.proofKeys.map((objectKey) => ({
            objectKey,
            uploadedBy: actor.accountId,
            uploaderRole,
          })),
          client
        );
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'COURSE_ORDER',
          entityId: order.id,
          fromStatus: null,
          toStatus: 'PENDING_CONFIRM',
          actorAccountId: actor.accountId,
          reason: 'CREATE_GROUP_ORDER',
          traceId: traceId ?? null,
        },
        client
      );

      return order;
    });
  }

  /**
   * Attaches payment proof object keys to an order (max 5 total, no duplicate keys).
   */
  async addOrderProofs(
    actor: OrderActorContext,
    orderId: string,
    proofKeys: string[]
  ): Promise<CourseOrderProofRecord[]> {
    const parsed = AddOrderProofsSchema.safeParse({ proofKeys });
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    this.assertUniqueProofKeys(parsed.data.proofKeys);

    const txResult = await this.runTx(async (client) => {
      const order = await this.courseOrderMapper.findByIdForUpdate(orderId, client);
      if (!order) {
        throw new ApiError('Order not found', 404, 'ORDER_NOT_FOUND');
      }
      if (order.status === 'CANCELLED') {
        throw new ApiError('Cannot upload proofs for cancelled order', 409, 'ORDER_STATE_CHANGED');
      }

      if (actor.role === 'PARENT') {
        if (order.orderKind !== 'ONE_ON_ONE' || order.parentAccountId !== actor.accountId) {
          throw new ApiError('Forbidden', 403, 'FORBIDDEN_NOT_HOLDER');
        }
        if (
          (order.source !== 'AUTO_RENEWAL' && order.source !== 'PRE_SCHEDULED') ||
          order.status !== 'PENDING_CONFIRM'
        ) {
          throw new ApiError(
            'Parent can only mutate pending hold orders',
            403,
            'FORBIDDEN_ORDER_MUTATION'
          );
        }
      } else {
        this.assertCanManageOrder(actor, order);
      }

      const existing = await this.courseOrderProofMapper.listByOrderId(orderId, client);
      if (existing.length + parsed.data.proofKeys.length > MAX_ORDER_PROOFS) {
        throw new ApiError('Proof limit exceeded', 400, 'PROOF_LIMIT_EXCEEDED');
      }
      const existingKeys = new Set(existing.map((p) => p.objectKey));
      for (const key of parsed.data.proofKeys) {
        if (existingKeys.has(key)) {
          throw new ApiError('Duplicate proof key', 409, 'PROOF_DUPLICATE_KEY');
        }
      }

      const uploaderRole: ProofUploaderRole = actor.role;
      const inserted = await this.courseOrderProofMapper.bulkInsert(
        orderId,
        parsed.data.proofKeys.map((objectKey) => ({
          objectKey,
          uploadedBy: actor.accountId,
          uploaderRole,
        })),
        client
      );

      if (!order.hasProof) {
        await this.courseOrderMapper.markHasProof(orderId, client);
      }

      const teacherMonitorAccountId = await this.resolveTeacherMonitorAccountId(
        order.intendedTeacherProfileId,
        client
      );

      return {
        inserted,
        isHoldOrder: order.source === 'AUTO_RENEWAL' || order.source === 'PRE_SCHEDULED',
        isPreScheduled: order.source === 'PRE_SCHEDULED',
        order,
        teacherMonitorAccountId,
      };
    });

    if (txResult.isHoldOrder) {
      await this.cancelAutoRenewalDelayedTasks(orderId, false);
    }

    if (actor.role === 'PARENT' && txResult.isHoldOrder) {
      try {
        await this.autoRenewalNotificationPort?.dispatchAfterCommit({
          type: 'PARENT_PROOF_UPLOADED',
          orderId,
          targetKey: txResult.order.renewalTargetKey ?? `PRE_SCHED:${orderId}`,
          kind: 'ONE_ON_ONE',
          holderAccountId: txResult.order.holderAccountId,
          parentAccountId: txResult.order.parentAccountId,
          classId: null,
          cycleStart: txResult.order.renewalCycleStart,
          teacherMonitorAccountId: txResult.teacherMonitorAccountId,
        });
      } catch {
        // Notification failures never roll back the committed proof upload.
      }
    }

    return txResult.inserted;
  }

  /**
   * AC-2A-20: deletes a single payment proof from a manual pending order.
   * Only the funds holder or an administrator may delete; clearing the last proof resets
   * `has_proof = false`.
   */
  async deleteOrderProof(
    actor: OrderActorContext,
    orderId: string,
    proofKey: string
  ): Promise<void> {
    await this.runTx(async (client) => {
      const order = await this.courseOrderMapper.findByIdForUpdate(orderId, client);
      if (!order) {
        throw new ApiError('Order not found', 404, 'ORDER_NOT_FOUND');
      }

      this.assertCanManageOrder(actor, order);

      if (order.status !== 'PENDING_CONFIRM' || order.source !== 'MANUAL') {
        throw new ApiError(
          'Proofs can only be deleted from a pending manual order',
          409,
          'ORDER_STATE_CHANGED'
        );
      }

      const deleted = await this.courseOrderProofMapper.deleteByOrderIdAndKey(
        orderId,
        proofKey,
        client
      );
      if (!deleted) {
        throw new ApiError('Proof not found', 404, 'PROOF_NOT_FOUND');
      }

      const remaining = await this.courseOrderProofMapper.countByOrderId(orderId, client);
      if (remaining === 0) {
        await this.courseOrderMapper.setHasProof(orderId, false, client);
      }
    });
  }

  /**
   * Confirms payment for a `PENDING_CONFIRM` order and atomically mints UNSCHEDULED timeslots.
   * When `expectedEditVersion` is supplied it must match the pending order version.
   * Idempotent when the order is already `PAID` (version is intentionally not checked).
   */
  async confirmPayment(
    actor: OrderActorContext,
    orderId: string,
    input: ConfirmPaymentInput = {},
    traceId?: string
  ): Promise<ConfirmPaymentResult> {
    const result = await this.runTx(async (client) => {
      const order = await this.courseOrderMapper.findByIdForUpdate(orderId, client);
      if (!order) {
        throw new ApiError('Order not found', 404, 'ORDER_NOT_FOUND');
      }

      if (order.status === 'PAID') {
        this.assertCanManageOrder(actor, order);
        const existingTimeslots = await this.timeslotMapper.listByOrderId(orderId, client);
        return {
          order,
          timeslots: existingTimeslots,
          idempotent: true,
          convertedCount: 0,
          under3hFallbackCount: 0,
          unscheduledFallbackCount: 0,
          convertedSlots: [],
        };
      }

      if (order.status !== 'PENDING_CONFIRM') {
        throw new ApiError('Order state cannot be confirmed', 409, 'ORDER_STATE_CHANGED');
      }

      this.assertCanManageOrder(actor, order);

      if (
        input.expectedEditVersion !== undefined &&
        input.expectedEditVersion !== order.editVersion
      ) {
        throw new ApiError(
          'Order edit version conflict',
          409,
          'ORDER_EDIT_VERSION_CONFLICT'
        );
      }

      let snapshots: OrderSnapshotItem[];
      if (order.orderKind === 'ONE_ON_ONE') {
        const items = await this.courseOrderItemMapper.listByOrderId(orderId, client);
        if (items.length === 0) {
          throw new ApiError('Order items missing for 1v1 order', 409, 'ORDER_STATE_CHANGED');
        }
        snapshots = fissionOneOnOneSnapshots({
          items: items.map((item) => ({
            tierPoints: item.priceTierPoints,
            lessonCount: item.lessonCount,
          })),
          hasExtraPrepFee: order.hasExtraPrepFee,
          receivedPoints: order.receivedPoints,
        }).snapshots;
      } else {
        snapshots = fissionGroupSnapshots({
          lessonCount: order.totalLessons,
          receivedPoints: order.receivedPoints,
        });
      }

      const timeslots = await this.timeslotMapper.bulkInsertUnscheduled(
        snapshots.map((snap) => ({
          slotKind: order.orderKind,
          orderId: order.id,
          studentProfileId: order.orderKind === 'ONE_ON_ONE' ? order.studentProfileId : null,
          classId: order.orderKind === 'GROUP' ? order.classId : null,
          holderAccountId: order.holderAccountId,
          priceTierPoints: snap.priceTierPoints,
          extraPrepFeePoints: snap.extraPrepFeePoints,
          totalPoints: snap.totalPoints,
        })),
        client
      );

      const updatedOrder = await this.courseOrderMapper.markPaid(
        order.id,
        order.editVersion,
        client
      );
      if (!updatedOrder) {
        throw new ApiError('Order state changed concurrently', 409, 'ORDER_STATE_CHANGED');
      }

      let convertedCount = 0;
      let under3hFallbackCount = 0;
      let unscheduledFallbackCount = 0;
      let convertedSlots: Array<{
        timeslotId: string;
        lessonDate: string;
        slotStartAt: string;
        slotEndAt: string;
        lessonStartAt: Date;
      }> = [];

      if (order.source === 'PRE_SCHEDULED' && this.scheduleHoldPort.isReady()) {
        const detailed = await this.scheduleHoldPort.convertHoldsToScheduledDetailed(client, {
          orderId: order.id,
          scheduleKind: order.preScheduleKind ?? 'FIXED',
          nowUtc8: new Date(this.now()),
          allowUnder3h: Boolean(input.confirmUnder3hSlots),
        });
        convertedCount = detailed.convertedCount;
        under3hFallbackCount = detailed.under3hFallbackCount;
        unscheduledFallbackCount = detailed.expiredFallbackCount + detailed.under3hFallbackCount;
        convertedSlots = detailed.convertedSlots;
      } else if (order.source === 'AUTO_RENEWAL' && this.scheduleHoldPort.isReady()) {
        convertedCount = await this.scheduleHoldPort.convertHoldsToScheduled(client, {
          orderId: order.id,
          nowUtc8: new Date(this.now()),
        });
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'COURSE_ORDER',
          entityId: order.id,
          fromStatus: 'PENDING_CONFIRM',
          toStatus: 'PAID',
          actorAccountId: actor.accountId,
          reason: 'CONFIRM_PAYMENT',
          contextJson: {
            mintedTimeslotCount: timeslots.length,
            ...(order.source === 'PRE_SCHEDULED'
              ? { convertedCount, under3hFallbackCount, unscheduledFallbackCount }
              : {}),
          },
          traceId: traceId ?? null,
        },
        client
      );

      return {
        order: updatedOrder,
        timeslots,
        idempotent: false,
        convertedCount,
        under3hFallbackCount,
        unscheduledFallbackCount,
        convertedSlots,
      };
    });

    if (
      !result.idempotent &&
      (result.order.source === 'AUTO_RENEWAL' || result.order.source === 'PRE_SCHEDULED')
    ) {
      await this.cancelAutoRenewalDelayedTasks(result.order.id, true);
    }

    if (
      !result.idempotent &&
      result.order.source === 'PRE_SCHEDULED' &&
      result.convertedSlots.length > 0 &&
      result.order.intendedTeacherProfileId &&
      this.schedulingNotificationPort
    ) {
      const slotSummary =
        result.convertedSlots
          .slice(0, 3)
          .map((s) => `${s.lessonDate} ${s.slotStartAt}-${s.slotEndAt}`)
          .join('; ') +
        (result.convertedSlots.length > 3 ? ` (+${result.convertedSlots.length - 3})` : '');
      try {
        await this.schedulingNotificationPort.notifyBatchScheduled({
          teacherId: result.order.intendedTeacherProfileId,
          batchId: result.order.id,
          mode: result.order.preScheduleKind === 'TEMP' ? 'TEMP_1V1' : 'FIXED_4W',
          scheduledCount: result.convertedSlots.length,
          studentProfileId: result.order.studentProfileId,
          slotSummary,
          actorAccountId: actor.accountId,
          firstLessonStartAtMs: result.convertedSlots[0]?.lessonStartAt.getTime() ?? null,
        });
      } catch {
        // Post-commit teacher notification must not fail committed payment confirmation.
      }
    }

    const { convertedSlots: _convertedSlots, ...publicResult } = result;
    return publicResult;
  }

  /**
   * Cancels a `PENDING_CONFIRM` order, releasing any renewal holds and reconciling group class Phase 1.
   */
  async cancelOrder(
    actor: OrderActorContext,
    orderId: string,
    input: CancelOrderInput,
    traceId?: string
  ): Promise<CourseOrderRecord> {
    const parsed = CancelOrderSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const data = parsed.data;

    const cancelled = await this.runTx(async (client) => {
      const order = await this.courseOrderMapper.findByIdForUpdate(orderId, client);
      if (!order) {
        throw new ApiError('Order not found', 404, 'ORDER_NOT_FOUND');
      }
      if (order.status !== 'PENDING_CONFIRM') {
        throw new ApiError('Only PENDING_CONFIRM orders can be cancelled', 409, 'ORDER_STATE_CHANGED');
      }
      this.assertCanManageOrder(actor, order);

      const cancelled = await this.courseOrderMapper.markCancelled(
        order.id,
        data.expectedEditVersion,
        data.reason,
        client
      );
      if (!cancelled) {
        throw new ApiError('Order version or state changed', 409, 'ORDER_STATE_CHANGED');
      }

      if (
        (order.source === 'AUTO_RENEWAL' || order.source === 'PRE_SCHEDULED') &&
        this.scheduleHoldPort.isReady()
      ) {
        await this.scheduleHoldPort.releaseHolds(client, order.id, data.reason);
      }

      // Cancelling a group auto-renewal order may also pause the class's fixed renewal.
      if (
        data.cancelFixedRenewal === true &&
        order.orderKind === 'GROUP' &&
        order.source === 'AUTO_RENEWAL' &&
        order.classId
      ) {
        await this.classMapper.updateClass(order.classId, { autoRenewalPaused: true }, client);
      }

      if (order.orderKind === 'GROUP' && order.classId && this.classOrderLockPort) {
        await this.classOrderLockPort.reconcilePhase1IfNoOrders(order.classId, client);
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'COURSE_ORDER',
          entityId: order.id,
          fromStatus: 'PENDING_CONFIRM',
          toStatus: 'CANCELLED',
          actorAccountId: actor.accountId,
          reason: data.reason,
          traceId: traceId ?? null,
        },
        client
      );

      return cancelled;
    });

    if (cancelled.source === 'AUTO_RENEWAL' || cancelled.source === 'PRE_SCHEDULED') {
      await this.cancelAutoRenewalDelayedTasks(cancelled.id, true);
    }

    // A cancelled 1v1 order holding payment proof rejects that proof for the parent.
    if (cancelled.hasProof && cancelled.orderKind === 'ONE_ON_ONE' && cancelled.parentAccountId) {
      try {
        await this.autoRenewalNotificationPort?.dispatchAfterCommit({
          type: 'PROOF_REJECTED',
          orderId: cancelled.id,
          targetKey:
            cancelled.source === 'PRE_SCHEDULED'
              ? `PRE_SCHED_PROOF_REJECTED:${cancelled.id}`
              : (cancelled.renewalTargetKey ?? ''),
          kind: 'ONE_ON_ONE',
          holderAccountId: cancelled.holderAccountId,
          parentAccountId: cancelled.parentAccountId,
          classId: null,
          cycleStart: cancelled.renewalCycleStart,
        });
      } catch {
        // Notification failures never roll back the committed cancellation.
      }
    }

    return cancelled;
  }

  /**
   * Atomically edits a pending auto-renewal order with field-level permissions:
   * billing (holder/admin), schedule (original teacher monitor/admin), and 1v1 teacher change
   * (new teacher's monitor/admin). A schedule change releases the old HOLDs and locks the new
   * slots through `ScheduleHoldPort.swapHolds` inside the same transaction. Negotiation is
   * closed, and a `RENEWAL_UPDATED` notification is dispatched only after commit.
   */
  async updateAutoRenewalOrder(
    actor: OrderActorContext,
    orderId: string,
    input: UpdateAutoRenewalOrderInput,
    traceId?: string
  ): Promise<CourseOrderRecord> {
    const parsed = UpdateAutoRenewalOrderSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const data = parsed.data;

    if (data.holdSlots.length > 0 && !this.scheduleHoldPort.isReady()) {
      throw new ApiError('Schedule hold port is not ready', 503, 'GUARD_NOT_READY');
    }

    const txResult = await this.runTx(async (client) => {
      const existing = await this.courseOrderMapper.findByIdForUpdate(orderId, client);
      if (!existing) {
        throw new ApiError('Order not found', 404, 'ORDER_NOT_FOUND');
      }
      if (existing.source !== 'AUTO_RENEWAL' && existing.source !== 'PRE_SCHEDULED') {
        throw new ApiError('Order is not an auto-renewal order', 409, 'ORDER_STATE_CHANGED');
      }
      if (existing.status !== 'PENDING_CONFIRM') {
        throw new ApiError('Order is no longer pending confirmation', 409, 'ORDER_STATE_CHANGED');
      }
      if (existing.editVersion !== data.expectedEditVersion) {
        throw new ApiError('Order has been modified concurrently', 409, 'ORDER_STATE_CHANGED');
      }

      if (existing.source === 'PRE_SCHEDULED') {
        const { updated, trialForceSubmitAuditPayload } = await this.updatePreScheduledOrderTx(
          client,
          actor,
          existing,
          data,
          traceId
        );
        return {
          updated,
          existingTargetKey: existing.renewalTargetKey,
          isPreScheduled: true,
          trialForceSubmitAuditPayload,
        };
      }

      if (data.lessonCount < 4 || data.lessonCount % 4 !== 0) {
        throw new ApiError(
          'Lesson count must be a multiple of 4',
          400,
          'VALIDATION_FAILED'
        );
      }

      const permissions = await this.resolveOrderEditPermissions(actor, existing, client);

      const billingChanged =
        data.lessonCount !== existing.totalLessons ||
        data.receivedPoints !== existing.receivedPoints;
      const teacherChanged =
        data.teacherProfileId != null &&
        data.teacherProfileId !== existing.intendedTeacherProfileId;
      const scheduleChanged = data.holdSlots.length > 0 || teacherChanged;
      const forceReasonChanged =
        data.forceReason !== undefined && data.forceReason !== existing.forceSubmitReason;

      // A no-op edit is still an authenticated write: only parties with an edit relationship.
      if (!billingChanged && !scheduleChanged && !forceReasonChanged) {
        if (!permissions.canEditBilling && !permissions.canEditSchedule) {
          throw new ApiError(
            'Only the funds holder or an administrator can manage this order',
            403,
            'FORBIDDEN_NOT_HOLDER'
          );
        }
      }

      if (!existing.renewalCycleStart) {
        throw new ApiError('Order state changed', 409, 'ORDER_STATE_CHANGED');
      }

      let nextTeacherId = existing.intendedTeacherProfileId;
      // Groups keep intended_teacher_profile_id NULL; the class teacher is only used to
      // write RENEWAL_HOLD occupancies for the group schedule swap.
      let holdTeacherId = nextTeacherId;
      let nextRenewalTargetKey = existing.renewalTargetKey;
      let nextExpectedPoints = existing.expectedPoints;
      let overdueCancelAt: Date | null = null;

      // --- Permission enforcement (field-level) ---
      if (teacherChanged) {
        if (!permissions.canChangeTeacher) {
          throw new ApiError(
            'Monitor can only select their own teacher',
            403,
            'TEACHER_NOT_MANAGED'
          );
        }
      } else if (scheduleChanged) {
        if (!permissions.canEditSchedule) {
          throw new ApiError(
            'Only the teacher monitor or an administrator can edit the schedule',
            403,
            'FORBIDDEN_NOT_HOLDER'
          );
        }
      }
      if (billingChanged || forceReasonChanged) {
        if (!permissions.canEditBilling) {
          throw new ApiError(
            'Only the funds holder or an administrator can edit billing fields',
            403,
            'FORBIDDEN_NOT_HOLDER'
          );
        }
      }

      let autoRenewalStudent: { id: string; nickname: string; status: string } | null = null;
      if (
        (billingChanged || teacherChanged || forceReasonChanged) &&
        existing.orderKind === 'ONE_ON_ONE' &&
        existing.studentProfileId
      ) {
        autoRenewalStudent = await this.studentProfileMapper.findById(
          existing.studentProfileId,
          client
        );
        if (autoRenewalStudent && autoRenewalStudent.status === 'UNBOUND') {
          const trialMaxLessons = await this.resolveTrialMaxLessons();
          if (data.lessonCount < 1 || data.lessonCount > trialMaxLessons) {
            throw new ApiError(
              `Trial student orders must contain between 1 and ${trialMaxLessons} lessons`,
              400,
              'TRIAL_ORDER_LESSON_LIMIT',
              { maxLessons: trialMaxLessons }
            );
          }
        }
      }

      // --- Schedule change: validate, re-check holds, swap HOLDs ---
      if (scheduleChanged) {
        if (data.holdSlots.length === 0) {
          throw new ApiError(
            'At least one schedule slot is required',
            400,
            'SCHEDULE_SLOTS_REQUIRED'
          );
        }
        if (data.holdSlots.length > data.lessonCount) {
          throw new ApiError(
            'Lesson count cannot be lower than selected slots',
            409,
            'LESSON_COUNT_TOO_LOW'
          );
        }

        // Original HOLD baseline: if holds were expected but are gone, the order moved on.
        if (
          existing.holdSkipReason === null &&
          !(await this.scheduleHoldPort.hasActiveHolds(client, orderId))
        ) {
          throw new ApiError(
            'Order holds changed concurrently',
            409,
            'ORDER_STATE_CHANGED'
          );
        }

        if (teacherChanged) {
          const newTeacherId = data.teacherProfileId as string;
          const newTeacher = await this.teacherProfileMapper.findById(newTeacherId, client);
          if (!newTeacher || newTeacher.status !== 'ACTIVE') {
            throw new ApiError('Teacher is not available', 409, 'TEACHER_UNAVAILABLE');
          }
          if (newTeacher.resignationDate) {
            const requestedDates = data.holdSlots.map((slot) =>
              addDaysToIsoDate(
                existing.renewalCycleStart as string,
                ((slot.weekIndex ?? 1) - 1) * 7 + (slot.weekday - 1)
              )
            );
            if (requestedDates.some((date) => date >= newTeacher.resignationDate!)) {
              throw new ApiError('Teacher is not available', 409, 'TEACHER_UNAVAILABLE');
            }
          }
          if (
            actor.role === 'MONITOR' &&
            newTeacher.monitorProfileId !==
              (await this.monitorProfileMapper.findByAccountId(actor.accountId, client))?.id
          ) {
            throw new ApiError(
              'Monitor can only select their own teacher',
              403,
              'TEACHER_NOT_MANAGED'
            );
          }
          nextTeacherId = newTeacherId;
          holdTeacherId = newTeacherId;
          nextRenewalTargetKey = `1v1:${existing.studentProfileId}:${newTeacherId}`;
        }

        // Group schedule changes must hold the class row FOR SHARE so a concurrent
        // membership change cannot bypass the student conflict snapshot. The order-row
        // lock always comes first (scheduling cancels renewals before locking the class).
        if (existing.orderKind === 'GROUP') {
          if (!existing.classId) {
            throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
          }
          const groupClass = await this.classMapper.findByIdForShare(existing.classId, client);
          if (!groupClass) {
            throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
          }
          if (groupClass.status !== 'ACTIVE') {
            throw new ApiError('Class is not active', 409, 'CLASS_NOT_ACTIVE');
          }
          if (!groupClass.teacherProfileId) {
            throw new ApiError(
              'Group class has no assigned teacher',
              409,
              'GROUP_TEACHER_UNASSIGNED'
            );
          }
          holdTeacherId = groupClass.teacherProfileId;
        }

        const reserved = await this.scheduleHoldPort.swapHolds(client, {
          orderId,
          slotKind: existing.orderKind,
          teacherId: holdTeacherId ?? '',
          studentProfileId: existing.studentProfileId,
          classId: existing.classId,
          nextCycleStartUtc8: existing.renewalCycleStart,
          slots: data.holdSlots,
          reason: 'RENEWAL_RESCHEDULE',
        });

        overdueCancelAt = computeOverdueCancelAt({
          kind: existing.orderKind,
          nextCycleStartDate: existing.renewalCycleStart,
          reservedSlots: reserved.reservedSlots.map((slot) => ({
            lessonStartAt: slot.lessonStartAtUtc8,
          })),
        });
      }

      // --- Pricing: only billing or teacher changes rebuild items ---
      if (billingChanged || teacherChanged) {
        if (existing.orderKind === 'ONE_ON_ONE') {
          if (!this.teacherPricingPort) {
            throw new ApiError('Teacher pricing port is not ready', 503, 'GUARD_NOT_READY');
          }
          if (!nextTeacherId) {
            throw new ApiError('Teacher pricing tier not found', 409, 'NO_EFFECTIVE_TIER');
          }
          const tier = await this.teacherPricingPort.getEffectiveTierOnDate(
            nextTeacherId,
            existing.renewalCycleStart,
            client
          );
          if (!tier) {
            throw new ApiError('Teacher pricing tier not found', 409, 'NO_EFFECTIVE_TIER');
          }

          nextExpectedPoints = computeExpectedPoints(
            [{ tierPoints: tier.points, lessonCount: data.lessonCount }],
            existing.hasExtraPrepFee
          );

          const trimmedForceReason = data.forceReason?.trim() ?? '';
          if (
            data.receivedPoints !== nextExpectedPoints &&
            (trimmedForceReason.length < 1 || trimmedForceReason.length > 200)
          ) {
            throw new ApiError('Force submit reason is required', 400, 'FORCE_REASON_REQUIRED');
          }

          const { rowAllocations } = fissionOneOnOneSnapshots({
            items: [{ tierPoints: tier.points, lessonCount: data.lessonCount }],
            hasExtraPrepFee: existing.hasExtraPrepFee,
            receivedPoints: data.receivedPoints,
          });

          await this.courseOrderItemMapper.deleteByOrderId(orderId, client);
          await this.courseOrderItemMapper.bulkInsert(
            orderId,
            [
              {
                lineNo: 1,
                priceTierId: tier.tierId,
                priceTierPoints: tier.points,
                lessonCount: data.lessonCount,
                allocatedPoints: rowAllocations[0],
              },
            ],
            client
          );
        } else {
          // Group: expected points stay NULL; pricing is derived from class fee without price_tiers or order items.
          nextExpectedPoints = null;
          if (!existing.classId) {
            throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
          }
          const groupClass = await this.classMapper.findById(existing.classId, client);
          if (!groupClass) {
            throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
          }
          const feePoints = groupClass.feePointsPerLesson;
          if (!feePoints || feePoints <= 0) {
            throw new ApiError(
              'Group class has no price tier',
              409,
              'NO_PRICE_TIER_FOR_GROUP'
            );
          }

          // Validates lesson count and points distribution.
          fissionGroupSnapshots({
            lessonCount: data.lessonCount,
            receivedPoints: data.receivedPoints,
          });
        }
      }

      let updated: CourseOrderRecord | null = null;
      try {
        updated = await this.courseOrderMapper.updateAutoRenewalOrder(
          orderId,
          data.expectedEditVersion,
          {
            totalLessons: data.lessonCount,
            expectedPoints: nextExpectedPoints,
            receivedPoints: data.receivedPoints,
            intendedTeacherProfileId:
              existing.orderKind === 'ONE_ON_ONE' ? nextTeacherId : null,
            renewalTargetKey: nextRenewalTargetKey,
            forceSubmitReason:
              data.forceReason !== undefined
                ? (data.forceReason.trim() || null)
                : existing.forceSubmitReason,
          },
          client
        );
      } catch (err: unknown) {
        const pgErr = err as { code?: string; constraint?: string };
        if (pgErr?.code === '23505') {
          throw new ApiError(
            'An active auto-renewal order already exists for this target teacher and cycle',
            409,
            'RENEWAL_TARGET_CONFLICT'
          );
        }
        throw err;
      }

      if (!updated) {
        throw new ApiError('Order version or state changed', 409, 'ORDER_STATE_CHANGED');
      }

      let latest = updated;

      if (scheduleChanged && overdueCancelAt) {
        const boundaryUpdated = await this.courseOrderMapper.updateAutoRenewalBoundary(
          orderId,
          { overdueCancelAt, holdSkipReason: null },
          client
        );
        if (boundaryUpdated) {
          latest = boundaryUpdated;
        }
      }

      if (existing.negotiationStatus === 'PENDING_MONITOR') {
        const negotiationUpdated = await this.courseOrderMapper.markNegotiationHandled(
          orderId,
          client
        );
        if (negotiationUpdated) {
          latest = negotiationUpdated;
        }
      }

      const diff = AuditHelper.computeFieldDiff(
        existing as unknown as Record<string, unknown>,
        latest as unknown as Record<string, unknown>
      );

      await this.auditLogMapper.append(
        {
          actorAccountId: actor.accountId,
          module: 'M2A',
          action: 'UPDATE_AUTO_RENEWAL_ORDER',
          targetType: 'COURSE_ORDER',
          targetId: orderId,
          beforeState: diff.beforeState,
          afterState: diff.afterState,
          traceId: traceId ?? null,
        },
        client
      );

      let trialForceSubmitAuditPayload: TrialForceSubmitAuditPayload | null = null;
      if (
        actor.role === 'MONITOR' &&
        autoRenewalStudent?.status === 'UNBOUND' &&
        nextExpectedPoints !== null &&
        data.receivedPoints !== nextExpectedPoints &&
        (data.forceReason?.trim() ?? '').length > 0
      ) {
        const monitor = await this.monitorProfileMapper.findByAccountId(actor.accountId, client);
        trialForceSubmitAuditPayload = {
          orderId,
          studentProfileId: autoRenewalStudent.id,
          studentCanonicalName: autoRenewalStudent.nickname,
          actorAccountId: actor.accountId,
          actorRole: 'MONITOR',
          monitorName: monitor?.displayName ?? actor.accountId,
          totalLessons: data.lessonCount,
          expectedPoints: nextExpectedPoints,
          receivedPoints: data.receivedPoints,
          pointsDelta: data.receivedPoints - nextExpectedPoints,
          forceReason: data.forceReason!.trim(),
          editVersion: latest.editVersion,
          traceId: traceId ?? null,
        };
      }

      return {
        updated: latest,
        existingTargetKey: existing.renewalTargetKey,
        isPreScheduled: false,
        trialForceSubmitAuditPayload,
      };
    });

    const { updated, existingTargetKey, isPreScheduled, trialForceSubmitAuditPayload } = txResult;
    await this.dispatchTrialForceSubmitAudit(trialForceSubmitAuditPayload);
    if (isPreScheduled) {
      await this.cancelAutoRenewalDelayedTasks(orderId, true);
      if (updated.parentAccountId) {
        try {
          await this.autoRenewalNotificationPort?.dispatchAfterCommit({
            type: 'PRE_SCHEDULE_UPDATED',
            orderId,
            targetKey: `PRE_SCHED_UPDATED:${orderId}:${updated.editVersion}`,
            kind: 'ONE_ON_ONE',
            holderAccountId: updated.holderAccountId,
            parentAccountId: updated.parentAccountId,
            classId: null,
            overdueCancelAt: updated.overdueCancelAt,
            editVersion: updated.editVersion,
          });
        } catch {
          // Notification failures never roll back the committed order update.
        }
      }
      return updated;
    }

    await this.autoRenewalNotificationPort?.dispatchAfterCommit({
      type: 'RENEWAL_UPDATED',
      orderId,
      targetKey: updated.renewalTargetKey ?? existingTargetKey ?? '',
      kind: updated.orderKind,
      holderAccountId: updated.holderAccountId,
      parentAccountId: updated.parentAccountId,
      classId: updated.classId,
      cycleStart: updated.renewalCycleStart,
      editVersion: updated.editVersion,
    });

    return updated;
  }

  private async updatePreScheduledOrderTx(
    client: PoolClient,
    actor: OrderActorContext,
    existing: CourseOrderRecord,
    data: {
      expectedEditVersion: number;
      lessonCount: number;
      receivedPoints: number;
      teacherProfileId?: string;
      preScheduleSlots?: PreScheduleSlotInput[];
      hasExtraPrepFee?: boolean;
      forceReason?: string;
    },
    traceId?: string
  ): Promise<{
    updated: CourseOrderRecord;
    trialForceSubmitAuditPayload: TrialForceSubmitAuditPayload | null;
  }> {
    const permissions = await this.resolveOrderEditPermissions(actor, existing, client);
    const nextHasExtraPrepFee = data.hasExtraPrepFee ?? existing.hasExtraPrepFee;
    const billingChanged =
      data.lessonCount !== existing.totalLessons ||
      data.receivedPoints !== existing.receivedPoints ||
      nextHasExtraPrepFee !== existing.hasExtraPrepFee;
    const teacherChanged =
      data.teacherProfileId != null &&
      data.teacherProfileId !== existing.intendedTeacherProfileId;
    const scheduleChanged = data.preScheduleSlots !== undefined || teacherChanged;
    const forceReasonChanged =
      data.forceReason !== undefined && data.forceReason !== existing.forceSubmitReason;

    if (!billingChanged && !scheduleChanged && !forceReasonChanged) {
      if (!permissions.canEditBilling && !permissions.canEditSchedule) {
        throw new ApiError(
          'Only the funds holder or an administrator can manage this order',
          403,
          'FORBIDDEN_NOT_HOLDER'
        );
      }
    }
    if (teacherChanged && !permissions.canChangeTeacher) {
      throw new ApiError(
        'Monitor can only select their own teacher',
        403,
        'TEACHER_NOT_MANAGED'
      );
    } else if (scheduleChanged && !teacherChanged && !permissions.canEditSchedule) {
      throw new ApiError(
        'Only the teacher monitor or an administrator can edit the schedule',
        403,
        'FORBIDDEN_NOT_HOLDER'
      );
    }
    if ((billingChanged || forceReasonChanged) && !permissions.canEditBilling) {
      throw new ApiError(
        'Only the funds holder or an administrator can edit billing fields',
        403,
        'FORBIDDEN_NOT_HOLDER'
      );
    }

    const kind: PreScheduleKind = existing.preScheduleKind ?? 'FIXED';
    const nowMs = this.now();
    const minLeadMs = kind === 'FIXED' ? 24 * MS_PER_HOUR : 3 * MS_PER_HOUR;

    const student = existing.studentProfileId
      ? await this.studentProfileMapper.findById(existing.studentProfileId, client)
      : null;
    if (!student || student.status === 'ARCHIVED') {
      throw new ApiError('Student profile not found or archived', 404, 'STUDENT_NOT_FOUND');
    }
    if (student.status === 'UNBOUND') {
      const trialMaxLessons = await this.resolveTrialMaxLessons();
      if (data.lessonCount < 1 || data.lessonCount > trialMaxLessons) {
        throw new ApiError(
          `Trial student orders must contain between 1 and ${trialMaxLessons} lessons`,
          400,
          'TRIAL_ORDER_LESSON_LIMIT',
          { maxLessons: trialMaxLessons }
        );
      }
    }

    let nextTeacherId = existing.intendedTeacherProfileId;
    if (teacherChanged) {
      const newTeacherId = data.teacherProfileId as string;
      const newTeacher = await this.teacherProfileMapper.findById(newTeacherId, client);
      if (!newTeacher || newTeacher.status !== 'ACTIVE') {
        throw new ApiError('Teacher is not available', 409, 'TEACHER_UNAVAILABLE');
      }
      if (actor.role === 'MONITOR') {
        const actorMonitor = await this.monitorProfileMapper.findByAccountId(
          actor.accountId,
          client
        );
        if (!actorMonitor || newTeacher.monitorProfileId !== actorMonitor.id) {
          throw new ApiError(
            'Monitor can only select their own teacher',
            403,
            'TEACHER_NOT_MANAGED'
          );
        }
      }
      nextTeacherId = newTeacherId;
    }

    const slotsToApply = data.preScheduleSlots;
    let earliestHoldStartMs: number | null = null;
    let resolvedSlotTier: { tierId: string; points: number } | null = null;

    if (slotsToApply !== undefined) {
      if (slotsToApply.length > data.lessonCount) {
        throw new ApiError(
          'Lesson count cannot be lower than selected slots',
          409,
          'LESSON_COUNT_TOO_LOW'
        );
      }

      if (slotsToApply.length > 0 && !this.scheduleHoldPort.isReady()) {
        throw new ApiError('Schedule hold port is not ready', 503, 'GUARD_NOT_READY');
      }

      if (slotsToApply.length > 0 && nextTeacherId) {
        const targetTeacher = await this.teacherProfileMapper.findById(nextTeacherId, client);
        for (const s of slotsToApply) {
          const [y, m, d] = s.lessonDate.split('-').map(Number);
          const [hh, mm] = s.slotStartAt.split(':').map(Number);
          const startMs = Date.UTC(y, m - 1, d, hh - UTC8_OFFSET_HOURS, mm, 0, 0);
          if (startMs - nowMs < minLeadMs) {
            throw new ApiError(
              kind === 'FIXED'
                ? 'Fixed pre-schedule hold requires at least 24 hours lead time'
                : 'Temporary pre-schedule hold requires at least 3 hours lead time',
              400,
              kind === 'FIXED' ? 'PRE_SCHEDULE_TOO_CLOSE_FIXED' : 'PRE_SCHEDULE_TOO_CLOSE_TEMP'
            );
          }
          if (targetTeacher?.resignationDate && s.lessonDate >= targetTeacher.resignationDate) {
            throw new ApiError('Teacher is not available', 409, 'TEACHER_UNAVAILABLE');
          }
          if (earliestHoldStartMs === null || startMs < earliestHoldStartMs) {
            earliestHoldStartMs = startMs;
          }

          if (this.teacherPricingPort) {
            const tier = await this.teacherPricingPort.getEffectiveTierOnDate(
              nextTeacherId,
              s.lessonDate,
              client
            );
            if (!tier) {
              throw new ApiError('Teacher pricing tier not found', 409, 'NO_EFFECTIVE_TIER');
            }
            if (resolvedSlotTier === null) {
              resolvedSlotTier = tier;
            } else if (resolvedSlotTier.points !== tier.points) {
              throw new ApiError(
                'Pre-schedule slots cannot cross a pending price change date',
                400,
                'PRE_SCHEDULE_CROSS_PRICE_CHANGE'
              );
            }
          }
        }
      }
    }

    // 48h Anti-Extension Rule for PRE_SCHEDULED + FIXED
    let nextOverdueCancelAt: Date | null = existing.overdueCancelAt;
    if (kind === 'FIXED') {
      const createdDeadlineMs = existing.createdAt.getTime() + 48 * MS_PER_HOUR;
      if (createdDeadlineMs <= nowMs) {
        throw new ApiError(
          'Pre-schedule 48-hour modification deadline has expired',
          400,
          'PRE_SCHEDULE_DEADLINE_EXPIRED'
        );
      }
      const nextDeadlineMs =
        earliestHoldStartMs !== null
          ? Math.min(createdDeadlineMs, earliestHoldStartMs - 24 * MS_PER_HOUR)
          : slotsToApply !== undefined
            ? createdDeadlineMs
            : (existing.overdueCancelAt?.getTime() ?? createdDeadlineMs);
      if (nextDeadlineMs <= nowMs) {
        throw new ApiError(
          'Pre-schedule payment deadline has expired',
          400,
          'PRE_SCHEDULE_DEADLINE_EXPIRED'
        );
      }
      nextOverdueCancelAt = new Date(Math.min(createdDeadlineMs, nextDeadlineMs));
    } else if (earliestHoldStartMs !== null) {
      nextOverdueCancelAt = new Date(earliestHoldStartMs - 3 * MS_PER_HOUR);
    }

    if (slotsToApply !== undefined) {
      if (!nextTeacherId || !existing.studentProfileId) {
        throw new ApiError('Missing teacher or student for hold swap', 400, 'VALIDATION_FAILED');
      }
      await this.scheduleHoldPort.swapExplicitHolds(client, {
        orderId: existing.id,
        occupancyKind: 'PRE_SCHEDULE_HOLD',
        teacherId: nextTeacherId,
        studentProfileId: existing.studentProfileId,
        slots: slotsToApply,
        reason: 'PRE_SCHEDULE_RESCHEDULE',
      });
    } else if (teacherChanged) {
      throw new ApiError(
        'preScheduleSlots is required when changing teacher on a pre-scheduled order',
        400,
        'SCHEDULE_SLOTS_REQUIRED'
      );
    }

    // Recompute pricing & order items when billing, teacher, or slot tier changes
    let nextExpectedPoints = existing.expectedPoints;
    if (billingChanged || teacherChanged || resolvedSlotTier !== null) {
      if (!this.teacherPricingPort) {
        throw new ApiError('Teacher pricing port is not ready', 503, 'GUARD_NOT_READY');
      }
      let tier = resolvedSlotTier;
      if (!tier) {
        const refDate =
          slotsToApply && slotsToApply.length > 0
            ? [...slotsToApply].sort((a, b) =>
                `${a.lessonDate}|${a.slotStartAt}`.localeCompare(
                  `${b.lessonDate}|${b.slotStartAt}`
                )
              )[0].lessonDate
            : this.todayUtc8Date();
        if (!nextTeacherId) {
          throw new ApiError('Teacher pricing tier not found', 409, 'NO_EFFECTIVE_TIER');
        }
        tier = await this.teacherPricingPort.getEffectiveTierOnDate(
          nextTeacherId,
          refDate,
          client
        );
      }
      if (!tier) {
        throw new ApiError('Teacher pricing tier not found', 409, 'NO_EFFECTIVE_TIER');
      }

      if (!permissions.canEditBilling) {
        const currentItems = await this.courseOrderItemMapper.listByOrderId(existing.id, client);
        const currentTierPoints =
          currentItems.length > 0 ? currentItems[0].priceTierPoints : null;
        if (currentTierPoints !== null && tier.points !== currentTierPoints) {
          throw new ApiError(
            'Only the funds holder or an administrator can change the billing price tier',
            403,
            'FORBIDDEN_NOT_HOLDER'
          );
        }
      }

      nextExpectedPoints = computeExpectedPoints(
        [{ tierPoints: tier.points, lessonCount: data.lessonCount }],
        nextHasExtraPrepFee
      );

      const trimmedForceReason = data.forceReason?.trim() ?? '';
      if (
        data.receivedPoints !== nextExpectedPoints &&
        (trimmedForceReason.length < 1 || trimmedForceReason.length > 200)
      ) {
        throw new ApiError('Force submit reason is required', 400, 'FORCE_REASON_REQUIRED');
      }

      const { rowAllocations } = fissionOneOnOneSnapshots({
        items: [{ tierPoints: tier.points, lessonCount: data.lessonCount }],
        hasExtraPrepFee: nextHasExtraPrepFee,
        receivedPoints: data.receivedPoints,
      });

      await this.courseOrderItemMapper.deleteByOrderId(existing.id, client);
      await this.courseOrderItemMapper.bulkInsert(
        existing.id,
        [
          {
            lineNo: 1,
            priceTierId: tier.tierId,
            priceTierPoints: tier.points,
            lessonCount: data.lessonCount,
            allocatedPoints: rowAllocations[0],
          },
        ],
        client
      );
    }

    const updated = await this.courseOrderMapper.updatePreScheduledOrder(
      existing.id,
      data.expectedEditVersion,
      {
        totalLessons: data.lessonCount,
        expectedPoints: nextExpectedPoints,
        receivedPoints: data.receivedPoints,
        hasExtraPrepFee: nextHasExtraPrepFee,
        intendedTeacherProfileId: nextTeacherId,
        overdueCancelAt: nextOverdueCancelAt,
        forceSubmitReason:
          data.forceReason !== undefined
            ? (data.forceReason.trim() || null)
            : existing.forceSubmitReason,
      },
      client
    );
    if (!updated) {
      throw new ApiError('Order version or state changed', 409, 'ORDER_STATE_CHANGED');
    }

    const diff = AuditHelper.computeFieldDiff(
      existing as unknown as Record<string, unknown>,
      updated as unknown as Record<string, unknown>
    );
    await this.auditLogMapper.append(
      {
        actorAccountId: actor.accountId,
        module: 'M2A',
        action: 'UPDATE_PRE_SCHEDULED_ORDER',
        targetType: 'COURSE_ORDER',
        targetId: existing.id,
        beforeState: diff.beforeState,
        afterState: diff.afterState,
        traceId: traceId ?? null,
      },
      client
    );

    let trialForceSubmitAuditPayload: TrialForceSubmitAuditPayload | null = null;
    const trimmedForceReason = data.forceReason?.trim() ?? '';
    if (
      actor.role === 'MONITOR' &&
      student.status === 'UNBOUND' &&
      nextExpectedPoints !== null &&
      data.receivedPoints !== nextExpectedPoints &&
      trimmedForceReason.length > 0
    ) {
      const monitor = await this.monitorProfileMapper.findByAccountId(actor.accountId, client);
      trialForceSubmitAuditPayload = {
        orderId: existing.id,
        studentProfileId: student.id,
        studentCanonicalName: student.nickname,
        actorAccountId: actor.accountId,
        actorRole: 'MONITOR',
        monitorName: monitor?.displayName ?? actor.accountId,
        totalLessons: data.lessonCount,
        expectedPoints: nextExpectedPoints,
        receivedPoints: data.receivedPoints,
        pointsDelta: data.receivedPoints - nextExpectedPoints,
        forceReason: trimmedForceReason,
        editVersion: updated.editVersion,
        traceId: traceId ?? null,
      };
    }

    return { updated, trialForceSubmitAuditPayload };
  }

  /**
   * Handles parent actions on their own 1v1 auto-renewal order.
   */
  async handleParentRenewalAction(
    actor: OrderActorContext,
    orderId: string,
    input: ParentRenewalActionInput,
    traceId?: string
  ): Promise<CourseOrderRecord> {
    if (actor.role !== 'PARENT') {
      throw new ApiError('Only parents can perform this action', 403, 'FORBIDDEN_NOT_HOLDER');
    }

    const parsed = ParentRenewalActionSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const actionData = parsed.data;

    if (actionData.action === 'ATTACH_PROOF') {
      await this.addOrderProofs(actor, orderId, actionData.proofKeys);
      const refreshed = await this.courseOrderMapper.findById(orderId);
      if (!refreshed) {
        throw new ApiError('Order not found', 404, 'ORDER_NOT_FOUND');
      }
      return refreshed;
    }

    if (actionData.action === 'REQUEST_ADJUST') {
      const adjusted = await this.runTx(async (client) => {
        const order = await this.courseOrderMapper.findByIdForUpdate(orderId, client);
        if (!order || order.orderKind !== 'ONE_ON_ONE') {
          throw new ApiError('Order not found', 404, 'ORDER_NOT_FOUND');
        }
        if (order.parentAccountId !== actor.accountId) {
          throw new ApiError('Forbidden', 403, 'FORBIDDEN_NOT_HOLDER');
        }
        if (order.source === 'PRE_SCHEDULED') {
          throw new ApiError(
            'Adjustment request is not allowed for pre-scheduled orders',
            400,
            'ACTION_NOT_ALLOWED_FOR_ORDER_SOURCE'
          );
        }
        if (order.source !== 'AUTO_RENEWAL' || order.status !== 'PENDING_CONFIRM') {
          throw new ApiError(
            'Parent can only mutate pending auto-renewal orders',
            403,
            'FORBIDDEN_ORDER_MUTATION'
          );
        }

        const updated = await this.courseOrderMapper.updateNegotiation(
          orderId,
          'PENDING_MONITOR',
          actionData.tags,
          actionData.note,
          client
        );
        if (!updated) {
          throw new ApiError('Order state changed', 409, 'ORDER_STATE_CHANGED');
        }
        const teacherMonitorAccountId = await this.resolveTeacherMonitorAccountId(
          updated.intendedTeacherProfileId,
          client
        );
        return { updated, teacherMonitorAccountId };
      });

      await this.autoRenewalNotificationPort?.dispatchAfterCommit({
        type: 'PARENT_REQUEST',
        orderId,
        targetKey: adjusted.updated.renewalTargetKey ?? '',
        kind: 'ONE_ON_ONE',
        holderAccountId: adjusted.updated.holderAccountId,
        parentAccountId: adjusted.updated.parentAccountId,
        classId: null,
        cycleStart: adjusted.updated.renewalCycleStart,
        eventVersion: adjusted.updated.updatedAt.getTime(),
        teacherMonitorAccountId: adjusted.teacherMonitorAccountId,
      });

      return adjusted.updated;
    }

    const txResult = await this.runTx(async (client) => {
      const order = await this.courseOrderMapper.findByIdForUpdate(orderId, client);
      if (!order || order.orderKind !== 'ONE_ON_ONE') {
        throw new ApiError('Order not found', 404, 'ORDER_NOT_FOUND');
      }
      if (order.parentAccountId !== actor.accountId) {
        throw new ApiError('Forbidden', 403, 'FORBIDDEN_NOT_HOLDER');
      }
      if (
        (order.source !== 'AUTO_RENEWAL' && order.source !== 'PRE_SCHEDULED') ||
        order.status !== 'PENDING_CONFIRM'
      ) {
        throw new ApiError(
          'Parent can only mutate pending hold orders',
          403,
          'FORBIDDEN_ORDER_MUTATION'
        );
      }

      const cancelReason =
        order.source === 'PRE_SCHEDULED'
          ? 'PARENT_CANCELLED_PRE_SCHEDULE'
          : 'PARENT_DECLINED_RENEWAL';

      // DECLINE_RENEWAL
      const cancelledOrder = await this.courseOrderMapper.markCancelled(
        orderId,
        order.editVersion,
        cancelReason,
        client
      );
      if (!cancelledOrder) {
        throw new ApiError('Order state changed', 409, 'ORDER_STATE_CHANGED');
      }

      if (
        (order.source === 'AUTO_RENEWAL' || order.source === 'PRE_SCHEDULED') &&
        this.scheduleHoldPort.isReady()
      ) {
        await this.scheduleHoldPort.releaseHolds(client, orderId, cancelReason);
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'COURSE_ORDER',
          entityId: orderId,
          fromStatus: 'PENDING_CONFIRM',
          toStatus: 'CANCELLED',
          actorAccountId: actor.accountId,
          reason: cancelReason,
          traceId: traceId ?? null,
        },
        client
      );

      return cancelledOrder;
    });

    const cancelledOrder = txResult;

    if (
      cancelledOrder.source === 'AUTO_RENEWAL' ||
      cancelledOrder.source === 'PRE_SCHEDULED'
    ) {
      await this.cancelAutoRenewalDelayedTasks(cancelledOrder.id, true);
    }

    try {
      await this.autoRenewalNotificationPort?.dispatchAfterCommit({
        type:
          cancelledOrder.source === 'PRE_SCHEDULED'
            ? 'PRE_SCHEDULE_PARENT_CANCELLED'
            : 'PARENT_DECLINED',
        orderId,
        targetKey:
          cancelledOrder.source === 'PRE_SCHEDULED'
            ? `PRE_SCHED_PARENT_CANCEL:${orderId}`
            : (cancelledOrder.renewalTargetKey ?? ''),
        kind: 'ONE_ON_ONE',
        holderAccountId: cancelledOrder.holderAccountId,
        parentAccountId: cancelledOrder.parentAccountId,
        classId: null,
        cycleStart: cancelledOrder.renewalCycleStart,
      });
    } catch {
      // Notification failures never roll back the committed cancellation.
    }

    return cancelledOrder;
  }

  /**
   * Lists candidate reverse-reallocation buckets where unscheduled 1v1 timeslots currently
   * assigned to `fromStudentProfileId` originally belong to a PAID 1v1 order owned by
   * `toStudentProfileId`.
   */
  async listReverseReallocationCandidates(
    fromStudentProfileId: string,
    toStudentProfileId: string,
    actor: OrderActorContext
  ): Promise<ReverseReallocationCandidateDto[]> {
    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError('Forbidden', 403, 'FORBIDDEN_NOT_HOLDER');
    }
    const holderAccountId = actor.role === 'MONITOR' ? actor.accountId : undefined;
    return this.timeslotMapper.listReverseReallocationCandidates(
      fromStudentProfileId,
      toStudentProfileId,
      holderAccountId
    );
  }

  /**
   * Reallocates UNSCHEDULED 1v1 credits between two ACTIVE sibling profiles in the same family
   * using FIFO order and ascending profile ID locking (optionally scoped to a `sourceOrderId`).
   * Funds holder and original order_id stay unchanged.
   */
  async reallocateCredits(
    actor: OrderActorContext,
    input: ReallocateCreditsInput,
    traceId?: string
  ): Promise<CourseOrderReallocationLogRecord> {
    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError('Forbidden', 403, 'FORBIDDEN_NOT_HOLDER');
    }

    const parsed = ReallocateCreditsSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const data = parsed.data;

    if (data.fromStudentProfileId === data.toStudentProfileId) {
      throw new ApiError(
        'Source and target student profiles must be different',
        400,
        'REALLOCATION_TARGET_INVALID'
      );
    }

    const activeGroups = data.groups.filter((g) => g.lessonCount > 0);
    const totalLessons = activeGroups.reduce((sum, g) => sum + g.lessonCount, 0);
    if (totalLessons < 1) {
      throw new ApiError('At least one lesson must be reallocated', 400, 'VALIDATION_FAILED');
    }

    return this.runTx(async (client) => {
      // 1. Lock student profiles in ascending ID order to prevent deadlocks
      const [firstId, secondId] =
        data.fromStudentProfileId < data.toStudentProfileId
          ? [data.fromStudentProfileId, data.toStudentProfileId]
          : [data.toStudentProfileId, data.fromStudentProfileId];

      const firstStudent = await this.studentProfileMapper.findByIdForUpdate(firstId, client);
      const secondStudent = await this.studentProfileMapper.findByIdForUpdate(secondId, client);

      const fromStudent =
        data.fromStudentProfileId === firstId ? firstStudent : secondStudent;
      const toStudent = data.toStudentProfileId === firstId ? firstStudent : secondStudent;

      if (
        !fromStudent ||
        !toStudent ||
        fromStudent.status !== 'ACTIVE' ||
        toStudent.status !== 'ACTIVE' ||
        !fromStudent.accountId ||
        fromStudent.accountId !== toStudent.accountId
      ) {
        throw new ApiError(
          'Reallocation requires two ACTIVE student profiles in the same family',
          400,
          'REALLOCATION_TARGET_INVALID'
        );
      }

      // 2. When sourceOrderId is specified, lock and validate the order before locking timeslots
      if (data.sourceOrderId) {
        const sourceOrder = await this.courseOrderMapper.findByIdForUpdate(
          data.sourceOrderId,
          client
        );
        if (
          !sourceOrder ||
          sourceOrder.orderKind !== 'ONE_ON_ONE' ||
          sourceOrder.status !== 'PAID' ||
          sourceOrder.studentProfileId !== data.toStudentProfileId
        ) {
          throw new ApiError(
            'Source order does not match the target student or is not a paid 1v1 order',
            400,
            'REALLOCATION_SOURCE_ORDER_MISMATCH'
          );
        }
      }

      const sliceMap = new Map<string, ReallocationSliceDetail>();
      const holderSet = new Set<string>();

      for (const group of activeGroups) {
        const lockedSlots = await this.timeslotMapper.lockUnscheduledForReallocation(
          data.fromStudentProfileId,
          group.priceTierPoints,
          group.extraPrepFeePoints,
          group.lessonCount,
          client,
          actor.role === 'MONITOR' ? actor.accountId : undefined,
          data.sourceOrderId
        );

        if (lockedSlots.length < group.lessonCount) {
          throw new ApiError(
            'Insufficient unscheduled lessons for reallocation',
            409,
            'INSUFFICIENT_UNSCHEDULED_LESSONS'
          );
        }

        const slotIds = lockedSlots.map((s) => s.id);
        await this.timeslotMapper.transferStudentByIds(
          slotIds,
          data.toStudentProfileId,
          client
        );

        for (const slot of lockedSlots) {
          holderSet.add(slot.holderAccountId);
          const key = `${slot.orderId}:${slot.holderAccountId}:${group.priceTierPoints}:${group.extraPrepFeePoints}`;
          const existingSlice = sliceMap.get(key);
          if (existingSlice) {
            existingSlice.count += 1;
          } else {
            sliceMap.set(key, {
              orderId: slot.orderId,
              holderAccountId: slot.holderAccountId,
              priceTierPoints: group.priceTierPoints,
              extraPrepFeePoints: group.extraPrepFeePoints,
              count: 1,
            });
          }
        }
      }

      const detailJson = Array.from(sliceMap.values());
      const primaryHolderAccountId =
        holderSet.size === 1 ? Array.from(holderSet)[0] : null;

      const log = await this.reallocationLogMapper.create(
        {
          fromStudentProfileId: data.fromStudentProfileId,
          toStudentProfileId: data.toStudentProfileId,
          primaryHolderAccountId,
          totalLessons,
          detailJson,
          remark: data.remark,
          createdBy: actor.accountId,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId: actor.accountId,
          module: 'M2A',
          action: 'REALLOCATE_CREDITS',
          targetType: 'STUDENT_PROFILE',
          targetId: data.fromStudentProfileId,
          afterState: {
            reallocationLogId: log.id,
            toStudentProfileId: data.toStudentProfileId,
            sourceOrderId: data.sourceOrderId ?? null,
            totalLessons,
            primaryHolderAccountId,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return log;
    });
  }

  /**
   * Computes non-blocking 12.5% soft reference leave quota scoped to `(orderId, studentProfileId)`.
   */
  async getOrderReferenceLeaveQuota(
    orderId: string,
    studentProfileId: string
  ): Promise<ReferenceLeaveQuotaResult> {
    const effectiveLessonCount = await this.timeslotMapper.countEffectiveByOrder(
      orderId,
      studentProfileId
    );
    return {
      effectiveLessonCount,
      referenceLeaveQuota: computeReferenceLeaveQuota(effectiveLessonCount),
    };
  }

  /**
   * Computes non-blocking 12.5% soft reference leave quota across all effective timeslots of a student.
   */
  async getStudentReferenceLeaveQuota(
    studentProfileId: string
  ): Promise<ReferenceLeaveQuotaResult> {
    const effectiveLessonCount = await this.timeslotMapper.countEffectiveByStudent(
      studentProfileId
    );
    return {
      effectiveLessonCount,
      referenceLeaveQuota: computeReferenceLeaveQuota(effectiveLessonCount),
    };
  }

  // --- OrderDeductionPort (for M3 scheduling) ---

  async findPreScheduledByIdempotencyKey(
    client: PoolClient,
    idempotencyKey: string
  ): Promise<CourseOrderRecord | null> {
    return this.courseOrderMapper.findByIdempotencyKey(idempotencyKey, client);
  }

  async findActivePreScheduledByStudentTeacher(
    client: PoolClient,
    studentProfileId: string,
    teacherProfileId: string,
    preScheduleKind: PreScheduleKind
  ): Promise<CourseOrderRecord[]> {
    return this.courseOrderMapper.findActivePreScheduledByStudentTeacher(
      studentProfileId,
      teacherProfileId,
      preScheduleKind,
      client
    );
  }

  async createPreScheduledOrderWithClient(
    client: PoolClient,
    params: CreatePreScheduledOrderParams
  ): Promise<CourseOrderRecord> {
    const student = await this.studentProfileMapper.findById(params.studentProfileId, client);
    if (!student || student.status === 'ARCHIVED') {
      throw new ApiError('Student profile not found or archived', 404, 'VALIDATION_FAILED');
    }

    const expectedPoints = computeExpectedPoints(
      [{ tierPoints: params.priceTierPoints, lessonCount: params.lessonCount }],
      params.hasExtraPrepFee
    );
    const receivedPoints = params.receivedPoints ?? expectedPoints;
    const forceSubmit = Boolean(params.forceSubmit);
    const trimmedForceReason = params.forceReason?.trim() ?? '';

    if (student.status === 'UNBOUND') {
      const trialMaxLessons = await this.resolveTrialMaxLessons();
      if (params.lessonCount < 1 || params.lessonCount > trialMaxLessons) {
        throw new ApiError(
          `Trial student orders must contain between 1 and ${trialMaxLessons} lessons`,
          400,
          'TRIAL_ORDER_LESSON_LIMIT',
          { maxLessons: trialMaxLessons }
        );
      }
    }

    if (receivedPoints !== expectedPoints) {
      if (!forceSubmit) {
        throw new ApiError(
          'Received points do not match expected points',
          400,
          'PRICE_CALCULATION_MISMATCH'
        );
      }
      if (trimmedForceReason.length < 1 || trimmedForceReason.length > 200) {
        throw new ApiError('Force submit reason is required', 400, 'FORCE_REASON_REQUIRED');
      }
    }

    const { rowAllocations } = fissionOneOnOneSnapshots({
      items: [{ tierPoints: params.priceTierPoints, lessonCount: params.lessonCount }],
      hasExtraPrepFee: params.hasExtraPrepFee,
      receivedPoints,
    });

    let holderAccountId = params.actorAccountId;
    if (params.actorRole === 'ADMIN' && this.adminAccountPort) {
      holderAccountId = await this.adminAccountPort.getPermanentMasterAdminAccountId(client);
    }

    const order = await this.courseOrderMapper.create(
      {
        orderKind: 'ONE_ON_ONE',
        source: 'PRE_SCHEDULED',
        status: 'PENDING_CONFIRM',
        studentProfileId: student.id,
        parentAccountId: student.accountId ?? null,
        holderAccountId,
        intendedTeacherProfileId: params.teacherProfileId,
        hasExtraPrepFee: params.hasExtraPrepFee,
        totalLessons: params.lessonCount,
        expectedPoints,
        receivedPoints,
        forceSubmitReason: forceSubmit ? (trimmedForceReason || null) : null,
        hasProof: false,
        overdueCancelAt: params.overdueCancelAt,
        preScheduleKind: params.preScheduleKind,
        idempotencyKey: params.idempotencyKey ?? null,
        createdBy: params.actorAccountId,
      },
      client
    );

    await this.courseOrderItemMapper.bulkInsert(
      order.id,
      [
        {
          lineNo: 1,
          priceTierId: params.priceTierId,
          priceTierPoints: params.priceTierPoints,
          lessonCount: params.lessonCount,
          allocatedPoints: rowAllocations[0],
        },
      ],
      client
    );

    await this.entityStateLogMapper.append(
      {
        entityType: 'COURSE_ORDER',
        entityId: order.id,
        fromStatus: null,
        toStatus: 'PENDING_CONFIRM',
        actorAccountId: params.actorAccountId,
        reason: 'CREATE_PRE_SCHEDULED_ORDER',
        contextJson: {
          preScheduleKind: params.preScheduleKind,
          lessonCount: params.lessonCount,
        },
        traceId: params.traceId ?? null,
      },
      client
    );

    return order;
  }

  async checkActiveAutoRenewalOrders(
    client: PoolClient,
    studentProfileId: string
  ): Promise<{ pendingOrderIds: string[]; hasProofPendingOrder: boolean }> {
    const orders = await this.courseOrderMapper.listPendingAutoRenewalByStudent(
      studentProfileId,
      client
    );
    return {
      pendingOrderIds: orders.map((o) => o.id),
      hasProofPendingOrder: orders.some((o) => o.hasProof),
    };
  }

  async cancelOrderWithClient(
    client: PoolClient,
    orderId: string,
    actorAccountId: string,
    reason: string,
    traceId?: string
  ): Promise<CourseOrderRecord> {
    const order = await this.courseOrderMapper.findByIdForUpdate(orderId, client);
    if (!order) {
      throw new ApiError('Order not found', 404, 'ORDER_NOT_FOUND');
    }
    if (order.status !== 'PENDING_CONFIRM' || order.hasProof) {
      throw new ApiError(
        'Order cannot be cancelled in its current state',
        409,
        'ORDER_STATE_CHANGED'
      );
    }

    const cancelled = await this.courseOrderMapper.markCancelled(
      orderId,
      order.editVersion,
      reason,
      client
    );
    if (!cancelled) {
      throw new ApiError('Order state changed concurrently', 409, 'ORDER_STATE_CHANGED');
    }

    await this.entityStateLogMapper.append(
      {
        entityType: 'COURSE_ORDER',
        entityId: orderId,
        fromStatus: 'PENDING_CONFIRM',
        toStatus: 'CANCELLED',
        actorAccountId,
        reason,
        traceId: traceId ?? null,
      },
      client
    );

    return cancelled;
  }

  async createPaidTempOrderAndMintTimeslots(
    client: PoolClient,
    params: CreatePaidTempOrderParams
  ): Promise<CreatePaidTempOrderResult> {
    if (!this.teacherPricingPort) {
      throw new ApiError('Teacher pricing port is not ready', 503, 'GUARD_NOT_READY');
    }

    const student = await this.studentProfileMapper.findById(params.studentProfileId, client);
    if (!student || student.status === 'ARCHIVED') {
      throw new ApiError('Student profile not found or archived', 404, 'VALIDATION_FAILED');
    }

    if (student.status === 'UNBOUND') {
      const trialMaxLessons = await this.resolveTrialMaxLessons();
      if (params.slotCount < 1 || params.slotCount > trialMaxLessons) {
        throw new ApiError(
          `Trial lessons must be between 1 and ${trialMaxLessons}`,
          400,
          'TRIAL_LESSON_LIMIT_EXCEEDED',
          { maxLessons: trialMaxLessons }
        );
      }
    }

    const effectiveTier = await this.teacherPricingPort.getEffectiveTierOnDate(
      params.teacherProfileId,
      params.lessonDateUtc8,
      client
    );
    if (!effectiveTier) {
      throw new ApiError('Teacher pricing tier not found', 400, 'PRICE_CALCULATION_MISMATCH');
    }

    let holderAccountId = params.actorAccountId;
    if (params.actorRole === 'ADMIN') {
      if (!this.adminAccountPort) {
        throw new ApiError('Admin account port is not ready', 503, 'GUARD_NOT_READY');
      }
      holderAccountId = await this.adminAccountPort.getPermanentMasterAdminAccountId(client);
    }

    const expectedPoints = params.slotCount * effectiveTier.points;
    const proofKeys = params.proofKeys ?? [];

    const order = await this.courseOrderMapper.create(
      {
        orderKind: 'ONE_ON_ONE',
        source: 'QUICK_BOOKING',
        status: 'PAID',
        studentProfileId: student.id,
        parentAccountId: student.accountId ?? null,
        holderAccountId,
        intendedTeacherProfileId: params.teacherProfileId,
        hasExtraPrepFee: false,
        totalLessons: params.slotCount,
        expectedPoints,
        receivedPoints: expectedPoints,
        hasProof: proofKeys.length > 0,
        createdBy: params.actorAccountId,
      },
      client
    );

    await this.courseOrderItemMapper.bulkInsert(
      order.id,
      [
        {
          lineNo: 1,
          priceTierId: effectiveTier.tierId,
          priceTierPoints: effectiveTier.points,
          lessonCount: params.slotCount,
          allocatedPoints: expectedPoints,
        },
      ],
      client
    );

    if (proofKeys.length > 0) {
      await this.courseOrderProofMapper.bulkInsert(
        order.id,
        proofKeys.map((objectKey) => ({
          objectKey,
          uploadedBy: params.actorAccountId,
          uploaderRole: params.actorRole,
        })),
        client
      );
    }

    const timeslots: TimeslotRecord[] = await this.timeslotMapper.bulkInsertUnscheduled(
      Array.from({ length: params.slotCount }, () => ({
        slotKind: 'ONE_ON_ONE' as const,
        orderId: order.id,
        studentProfileId: student.id,
        classId: null,
        holderAccountId,
        priceTierPoints: effectiveTier.points,
        extraPrepFeePoints: 0 as const,
        totalPoints: effectiveTier.points,
      })),
      client
    );

    await this.entityStateLogMapper.append(
      {
        entityType: 'COURSE_ORDER',
        entityId: order.id,
        fromStatus: null,
        toStatus: 'PAID',
        actorAccountId: params.actorAccountId,
        reason: 'QUICK_BOOKING_PAID',
        contextJson: { mintedTimeslotCount: timeslots.length },
        traceId: params.traceId ?? null,
      },
      client
    );

    return {
      orderId: order.id,
      timeslotIds: timeslots.map((t) => t.id),
      priceTierPoints: effectiveTier.points,
    };
  }

  /**
   * Controlled 1v1 order student candidate prefix search (>= 3 chars, max 10, zero contact PII).
   */
  async searchStudentCandidates(
    rawQuery: string,
    actor: OrderActorContext
  ): Promise<{ items: OrderStudentCandidateDto[] }> {
    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError(
        'Only monitors or administrators can search student candidates',
        403,
        'FORBIDDEN'
      );
    }

    const parsed = SearchOrderStudentCandidatesQuerySchema.safeParse({ q: rawQuery });
    if (!parsed.success) {
      throw new ApiError(
        parsed.error.issues[0]?.message || 'Validation failed',
        400,
        'VALIDATION_FAILED'
      );
    }

    const items = await this.studentProfileMapper.searchOrderCandidatesByNickname(
      parsed.data.q,
      10
    );
    return { items };
  }

  /**
   * Post-selection masked contact and latest PAID 1v1 holder verification summary.
   */
  async getStudentOrderVerificationSummary(
    studentProfileId: string,
    actor: OrderActorContext
  ): Promise<StudentOrderVerificationSummaryDto> {
    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError(
        'Only monitors or administrators can view student verification summary',
        403,
        'FORBIDDEN'
      );
    }

    const parsed = StudentVerificationSummaryParamsSchema.safeParse({
      studentId: studentProfileId,
    });
    if (!parsed.success) {
      throw new ApiError(
        parsed.error.issues[0]?.message || 'Validation failed',
        400,
        'VALIDATION_FAILED'
      );
    }

    const student = await this.studentProfileMapper.findById(parsed.data.studentId);
    if (
      !student ||
      student.deletedAt !== null ||
      (student.status !== 'ACTIVE' && student.status !== 'UNBOUND')
    ) {
      throw new ApiError('Student profile not found', 404, 'STUDENT_NOT_FOUND');
    }

    const rawContact = student.contactInfo?.trim() ? student.contactInfo : student.trialContact;
    const contactMask = maskContactLast4(rawContact);

    const latestPaid = await this.courseOrderMapper.findLatestPaidOneOnOneByStudent(student.id);
    if (!latestPaid) {
      return {
        studentProfileId: student.id,
        nickname: student.nickname,
        status: student.status,
        contactMask,
        lastPaidHolderType: 'NONE',
        lastPaidHolderName: null,
        isCrossMonitor: false,
      };
    }

    const masterAdminAccountId = this.adminAccountPort
      ? await this.adminAccountPort.getPermanentMasterAdminAccountId()
      : null;

    let lastPaidHolderType: LastPaidHolderType;
    let lastPaidHolderName: string | null = null;
    let isCrossMonitor: boolean;

    if (masterAdminAccountId !== null && latestPaid.holderAccountId === masterAdminAccountId) {
      lastPaidHolderType = 'PLATFORM';
      isCrossMonitor = actor.role === 'MONITOR';
    } else {
      const monitor = await this.monitorProfileMapper.findByAccountId(latestPaid.holderAccountId);
      if (monitor) {
        lastPaidHolderType = 'MONITOR';
        lastPaidHolderName = monitor.displayName;
        isCrossMonitor =
          actor.role === 'MONITOR' && latestPaid.holderAccountId !== actor.accountId;
      } else {
        lastPaidHolderType = 'PLATFORM';
        isCrossMonitor = actor.role === 'MONITOR';
      }
    }

    return {
      studentProfileId: student.id,
      nickname: student.nickname,
      status: student.status,
      contactMask,
      lastPaidHolderType,
      lastPaidHolderName,
      isCrossMonitor,
    };
  }
}
