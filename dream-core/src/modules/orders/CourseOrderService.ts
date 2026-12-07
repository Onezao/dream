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
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type { ClassOrderLockPort } from '../classes/classes.types.js';
import type { M4NotificationPort } from '../notification/notification.types.js';
import { AuditHelper } from '../shared/AuditHelper.js';
import {
  AddOrderProofsSchema,
  AdminAccountPort,
  CancelOrderInput,
  CancelOrderSchema,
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
  LastPaidHolderType,
  OrderActorContext,
  OrderDeductionPort,
  OrderSnapshotItem,
  OrderStudentCandidateDto,
  ParentRenewalActionInput,
  ParentRenewalActionSchema,
  ProofUploaderRole,
  ReallocateCreditsInput,
  ReallocateCreditsSchema,
  ReallocationSliceDetail,
  ReferenceLeaveQuotaResult,
  SearchOrderStudentCandidatesQuerySchema,
  StudentOrderVerificationSummaryDto,
  StudentVerificationSummaryParamsSchema,
  TimeslotRecord,
  UpdateAutoRenewalOrderInput,
  UpdateAutoRenewalOrderSchema,
} from './orders.types.js';
import { FailClosedScheduleHoldStub, ScheduleHoldPort } from './ScheduleHoldPort.js';

const EXTRA_PREP_FEE_POINTS = 10;
const MAX_ORDER_PROOFS = 5;
const TRIAL_MAX_LESSONS = 20;
const LEAVE_QUOTA_RATIO = 0.125;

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
    this.now = deps.now ?? (() => Date.now());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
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

    return this.runTx(async (client) => {
      const student = await this.studentProfileMapper.findById(data.studentProfileId, client);
      if (!student || student.status === 'ARCHIVED') {
        throw new ApiError('Student profile not found or archived', 404, 'VALIDATION_FAILED');
      }

      const lines = await this.resolvePricingLines(data.items, client);
      const totalLessons = lines.reduce((sum, l) => sum + l.lessonCount, 0);
      const expectedPoints = computeExpectedPoints(lines, data.hasExtraPrepFee);

      if (student.status === 'UNBOUND') {
        if (totalLessons < 1 || totalLessons > TRIAL_MAX_LESSONS) {
          throw new ApiError(
            'Trial student orders must contain between 1 and 20 lessons',
            400,
            'TRIAL_ORDER_LESSON_LIMIT'
          );
        }
        if (data.forceSubmit) {
          throw new ApiError(
            'Force submit is not allowed for trial student orders',
            400,
            'TRIAL_ORDER_FORCE_SUBMIT_FORBIDDEN'
          );
        }
        if (data.receivedPoints !== expectedPoints) {
          throw new ApiError(
            'Received points must equal expected points',
            400,
            'PRICE_CALCULATION_MISMATCH'
          );
        }
      } else if (data.receivedPoints !== expectedPoints) {
        if (!data.forceSubmit) {
          throw new ApiError(
            'Received points do not match expected points',
            400,
            'PRICE_CALCULATION_MISMATCH'
          );
        }
        if (!data.forceReason) {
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
          forceSubmitReason: data.forceSubmit ? (data.forceReason ?? null) : null,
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

      return order;
    });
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
      await lockPort.lockForOrder(data.classId, client);

      const order = await this.courseOrderMapper.create(
        {
          orderKind: 'GROUP',
          source: 'MANUAL',
          status: 'PENDING_CONFIRM',
          classId: data.classId,
          holderAccountId: actor.accountId,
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

    return this.runTx(async (client) => {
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

      return inserted;
    });
  }

  /**
   * Confirms payment for a `PENDING_CONFIRM` order and atomically mints UNSCHEDULED timeslots.
   * Idempotent when the order is already `PAID`.
   */
  async confirmPayment(
    actor: OrderActorContext,
    orderId: string,
    traceId?: string
  ): Promise<ConfirmPaymentResult> {
    return this.runTx(async (client) => {
      const order = await this.courseOrderMapper.findByIdForUpdate(orderId, client);
      if (!order) {
        throw new ApiError('Order not found', 404, 'ORDER_NOT_FOUND');
      }

      if (order.status === 'PAID') {
        this.assertCanManageOrder(actor, order);
        const existingTimeslots = await this.timeslotMapper.listByOrderId(orderId, client);
        return { order, timeslots: existingTimeslots, idempotent: true };
      }

      if (order.status !== 'PENDING_CONFIRM') {
        throw new ApiError('Order state cannot be confirmed', 409, 'ORDER_STATE_CHANGED');
      }

      this.assertCanManageOrder(actor, order);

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

      if (order.source === 'AUTO_RENEWAL' && this.scheduleHoldPort.isReady()) {
        await this.scheduleHoldPort.convertHoldsToScheduled(client, {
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
          contextJson: { mintedTimeslotCount: timeslots.length },
          traceId: traceId ?? null,
        },
        client
      );

      return { order: updatedOrder, timeslots, idempotent: false };
    });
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

    return this.runTx(async (client) => {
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

      if (order.source === 'AUTO_RENEWAL' && this.scheduleHoldPort.isReady()) {
        await this.scheduleHoldPort.releaseHolds(client, order.id, data.reason);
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
  }

  /**
   * Updates an unconfirmed auto-renewal order, recalculating `renewal_target_key`
   * when the teacher changes and handling unique constraint collisions cleanly.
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

    return this.runTx(async (client) => {
      const existing = await this.courseOrderMapper.findByIdForUpdate(orderId, client);
      if (!existing) {
        throw new ApiError('Order not found', 404, 'ORDER_NOT_FOUND');
      }
      if (existing.status !== 'PENDING_CONFIRM') {
        throw new ApiError('Order is no longer pending confirmation', 409, 'ORDER_STATE_CHANGED');
      }
      if (existing.editVersion !== data.expectedEditVersion) {
        throw new ApiError('Order has been modified concurrently', 409, 'ORDER_STATE_CHANGED');
      }
      this.assertCanManageOrder(actor, existing);

      let nextTeacherId = existing.intendedTeacherProfileId;
      let nextRenewalTargetKey = existing.renewalTargetKey;
      let nextExpectedPoints = existing.expectedPoints;

      if (existing.orderKind === 'ONE_ON_ONE') {
        if (data.teacherProfileId && data.teacherProfileId !== existing.intendedTeacherProfileId) {
          nextTeacherId = data.teacherProfileId;
          nextRenewalTargetKey = `1v1:${existing.studentProfileId}:${data.teacherProfileId}`;
        }

        const existingItems = await this.courseOrderItemMapper.listByOrderId(orderId, client);
        let tierId = existingItems[0]?.priceTierId;
        let tierPoints = existingItems[0]?.priceTierPoints;

        if (nextTeacherId && this.teacherPricingPort && existing.renewalCycleStart) {
          const effectiveTier = await this.teacherPricingPort.getEffectiveTierOnDate(
            nextTeacherId,
            existing.renewalCycleStart,
            client
          );
          if (effectiveTier) {
            tierId = effectiveTier.tierId;
            tierPoints = effectiveTier.points;
          }
        }

        if (tierId && tierPoints) {
          nextExpectedPoints = computeExpectedPoints(
            [{ tierPoints, lessonCount: data.lessonCount }],
            existing.hasExtraPrepFee
          );

          if (data.receivedPoints !== nextExpectedPoints && !data.forceReason) {
            throw new ApiError('Force submit reason is required', 400, 'FORCE_REASON_REQUIRED');
          }

          const { rowAllocations } = fissionOneOnOneSnapshots({
            items: [{ tierPoints, lessonCount: data.lessonCount }],
            hasExtraPrepFee: existing.hasExtraPrepFee,
            receivedPoints: data.receivedPoints,
          });

          await this.courseOrderItemMapper.deleteByOrderId(orderId, client);
          await this.courseOrderItemMapper.bulkInsert(
            orderId,
            [
              {
                lineNo: 1,
                priceTierId: tierId,
                priceTierPoints: tierPoints,
                lessonCount: data.lessonCount,
                allocatedPoints: rowAllocations[0],
              },
            ],
            client
          );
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
            intendedTeacherProfileId: nextTeacherId,
            renewalTargetKey: nextRenewalTargetKey,
            forceSubmitReason: data.forceReason ?? null,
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

      const diff = AuditHelper.computeFieldDiff(
        existing as unknown as Record<string, unknown>,
        updated as unknown as Record<string, unknown>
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

      return updated;
    });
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

    return this.runTx(async (client) => {
      const order = await this.courseOrderMapper.findByIdForUpdate(orderId, client);
      if (!order || order.orderKind !== 'ONE_ON_ONE') {
        throw new ApiError('Order not found', 404, 'ORDER_NOT_FOUND');
      }
      if (order.parentAccountId !== actor.accountId) {
        throw new ApiError('Forbidden', 403, 'FORBIDDEN_NOT_HOLDER');
      }
      if (order.status !== 'PENDING_CONFIRM') {
        throw new ApiError('Order is no longer pending confirmation', 409, 'ORDER_STATE_CHANGED');
      }

      if (actionData.action === 'REQUEST_ADJUST') {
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
        return updated;
      }

      // DECLINE_RENEWAL
      const cancelled = await this.courseOrderMapper.markCancelled(
        orderId,
        order.editVersion,
        'PARENT_DECLINED_RENEWAL',
        client
      );
      if (!cancelled) {
        throw new ApiError('Order state changed', 409, 'ORDER_STATE_CHANGED');
      }

      if (order.source === 'AUTO_RENEWAL' && this.scheduleHoldPort.isReady()) {
        await this.scheduleHoldPort.releaseHolds(client, orderId, 'PARENT_DECLINED_RENEWAL');
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'COURSE_ORDER',
          entityId: orderId,
          fromStatus: 'PENDING_CONFIRM',
          toStatus: 'CANCELLED',
          actorAccountId: actor.accountId,
          reason: 'PARENT_DECLINED_RENEWAL',
          traceId: traceId ?? null,
        },
        client
      );

      return cancelled;
    });
  }

  /**
   * Reallocates UNSCHEDULED 1v1 credits between two ACTIVE sibling profiles in the same family
   * using FIFO order and ascending profile ID locking. Funds holder and original order_id stay unchanged.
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
      // Lock student profiles in ascending ID order to prevent deadlocks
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

      const sliceMap = new Map<string, ReallocationSliceDetail>();
      const holderSet = new Set<string>();

      for (const group of activeGroups) {
        const lockedSlots = await this.timeslotMapper.lockUnscheduledForReallocation(
          data.fromStudentProfileId,
          group.priceTierPoints,
          group.extraPrepFeePoints,
          group.lessonCount,
          client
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
