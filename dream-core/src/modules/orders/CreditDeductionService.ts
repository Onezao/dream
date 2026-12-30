/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AdminAccountMapper } from '../../db/AdminAccountMapper.js';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { ClassMapper } from '../../db/ClassMapper.js';
import { CourseOrderItemMapper } from '../../db/CourseOrderItemMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { CreditDeductionMapper } from '../../db/CreditDeductionMapper.js';
import { CreditDeductionOrderSliceMapper } from '../../db/CreditDeductionOrderSliceMapper.js';
import { CreditDeductionProofMapper } from '../../db/CreditDeductionProofMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { PriceTierMapper } from '../../db/PriceTierMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import { TeacherSlotOccupancyMapper } from '../../db/TeacherSlotOccupancyMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type {
  M4NotificationPort,
  NotificationDispatchItem,
  PreparedDispatchHandle,
} from '../notification/notification.types.js';
import {
  renderNotificationTemplate,
  type PriceDisplayInput,
} from '../notification/templates/index.js';
import { EntityDisplayCacheService } from '../shared/EntityDisplayCacheService.js';
import { KeysetSyncHelper } from '../shared/KeysetSyncHelper.js';
import { KeysetSyncPage, KeysetSyncQuery, KeysetSyncQuerySchema } from '../shared/keyset.types.js';
import {
  type AdminAccountPort,
  ArchivedFallbackHolderDto,
  CreateCreditDeductionInput,
  CreateCreditDeductionSchema,
  CreditDeductionDetailResult,
  CreditDeductionRecord,
  CreditDeductionSliceDetailRecord,
  DeductionBlockReason,
  DeductionDetailEntry,
  DeductionSourceTag,
  OrderActorContext,
  OrderDeductionLineDto,
  OrderDeductionPreviewResult,
  OrderReallocatedHolderSummary,
  TimeslotRecord,
} from './orders.types.js';
import { computeOrderLessonDistribution } from './orderLessonDistribution.js';

export interface CreditDeductionServiceDeps {
  db?: DatabaseService;
  courseOrderMapper?: CourseOrderMapper;
  courseOrderItemMapper?: CourseOrderItemMapper;
  priceTierMapper?: PriceTierMapper;
  creditDeductionMapper?: CreditDeductionMapper;
  sliceMapper?: CreditDeductionOrderSliceMapper;
  proofMapper?: CreditDeductionProofMapper;
  timeslotMapper?: TimeslotMapper;
  studentProfileMapper?: StudentProfileMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  adminAccountMapper?: AdminAccountMapper;
  classMapper?: ClassMapper;
  teacherSlotOccupancyMapper?: TeacherSlotOccupancyMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  auditLogMapper?: AuditLogMapper;
  m4NotificationPort?: M4NotificationPort;
  adminAccountPort?: AdminAccountPort;
  now?: () => number;
  entityDisplayCacheService?: EntityDisplayCacheService;
}

/**
 * L3 domain service managing M2B manual 1v1 credit deductions (with blind two-factor check,
 * FIFO locking, and admin fallback proofs) and group-class dissolution refunds.
 */
export class CreditDeductionService {
  private readonly db?: DatabaseService;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly courseOrderItemMapper: CourseOrderItemMapper;
  private readonly priceTierMapper: PriceTierMapper;
  private readonly creditDeductionMapper: CreditDeductionMapper;
  private readonly sliceMapper: CreditDeductionOrderSliceMapper;
  private readonly proofMapper: CreditDeductionProofMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly adminAccountMapper: AdminAccountMapper;
  private readonly classMapper: ClassMapper;
  private readonly teacherSlotOccupancyMapper: TeacherSlotOccupancyMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly m4NotificationPort?: M4NotificationPort;
  private readonly adminAccountPort?: AdminAccountPort;
  private readonly now: () => number;
  private readonly entityDisplayCacheService?: EntityDisplayCacheService;

  constructor(deps: CreditDeductionServiceDeps = {}) {
    this.db = deps.db;
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.courseOrderItemMapper = deps.courseOrderItemMapper ?? new CourseOrderItemMapper(deps.db);
    this.priceTierMapper = deps.priceTierMapper ?? new PriceTierMapper(deps.db);
    this.creditDeductionMapper =
      deps.creditDeductionMapper ?? new CreditDeductionMapper(deps.db);
    this.sliceMapper = deps.sliceMapper ?? new CreditDeductionOrderSliceMapper(deps.db);
    this.proofMapper = deps.proofMapper ?? new CreditDeductionProofMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.adminAccountMapper = deps.adminAccountMapper ?? new AdminAccountMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.teacherSlotOccupancyMapper =
      deps.teacherSlotOccupancyMapper ?? new TeacherSlotOccupancyMapper(deps.db);
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.m4NotificationPort = deps.m4NotificationPort;
    this.adminAccountPort = deps.adminAccountPort;
    this.now = deps.now ?? (() => Date.now());
    this.entityDisplayCacheService = deps.entityDisplayCacheService;
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  private resolveUtc8Date(referenceMs?: number): string {
    const shifted = new Date((referenceMs ?? this.now()) + 8 * 60 * 60 * 1000);
    return shifted.toISOString().slice(0, 10);
  }

  /**
   * Builds FIFO-ordered deduction line previews grouped by `(priceTierPoints, extraPrepFeePoints)`.
   */
  private buildOrderDeductionLines(slots: ReadonlyArray<TimeslotRecord>): OrderDeductionLineDto[] {
    const grouped = new Map<string, OrderDeductionLineDto>();
    for (const slot of slots) {
      if (slot.priceTierPoints === null) {
        continue;
      }
      const key = `${slot.priceTierPoints}:${slot.extraPrepFeePoints}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.refundableCount += 1;
        existing.slotPointsFifo.push(slot.totalPoints);
      } else {
        grouped.set(key, {
          priceTierPoints: slot.priceTierPoints,
          extraPrepFeePoints: slot.extraPrepFeePoints,
          refundableCount: 1,
          slotPointsFifo: [slot.totalPoints],
        });
      }
    }
    return Array.from(grouped.values()).sort(
      (a, b) =>
        a.priceTierPoints - b.priceTierPoints ||
        a.extraPrepFeePoints - b.extraPrepFeePoints
    );
  }

  private async resolveHolderInfo(
    holderAccountId: string,
    client?: PoolClient
  ): Promise<{ displayName: string; hasMonitorProfile: boolean }> {
    const monitorProfile = await this.monitorProfileMapper.findByAccountId(holderAccountId, client);
    if (monitorProfile && !monitorProfile.isPlatformDirect) {
      return { displayName: monitorProfile.displayName, hasMonitorProfile: true };
    }
    const adminProfile = await this.adminAccountMapper.findByAccountId(holderAccountId, client);
    return {
      displayName: adminProfile?.displayName ?? monitorProfile?.displayName ?? holderAccountId,
      hasMonitorProfile: false,
    };
  }

  /**
   * Order-scoped deduction preview returning the 5-state conservation distribution,
   * FIFO per-slot point sequences, non-blocking future scheduled counts, block reason,
   * and archived fallback holder candidates when applicable.
   */
  async previewOrderDeduction(
    orderId: string,
    actor: OrderActorContext
  ): Promise<OrderDeductionPreviewResult> {
    if (actor.role !== 'ADMIN' && actor.role !== 'MONITOR') {
      throw new ApiError('Forbidden', 403, 'FORBIDDEN_NOT_HOLDER');
    }

    const order = await this.courseOrderMapper.findById(orderId);
    if (!order) {
      throw new ApiError('Course order not found', 404, 'ORDER_NOT_FOUND');
    }

    if (order.orderKind !== 'ONE_ON_ONE' || order.status !== 'PAID' || !order.studentProfileId) {
      throw new ApiError(
        'Only paid 1v1 course orders support manual credit deduction',
        409,
        'ORDER_NOT_REFUNDABLE'
      );
    }

    if (actor.role === 'MONITOR' && order.holderAccountId !== actor.accountId) {
      throw new ApiError(
        'Only the funds holder or an administrator can deduct from this order',
        403,
        'FORBIDDEN_NOT_HOLDER'
      );
    }

    const fromDateUtc8 = this.resolveUtc8Date();
    const [originalStudent, timeslots, slices, holderInfo, otherOrdersFutureScheduledCount] =
      await Promise.all([
        this.studentProfileMapper.findById(order.studentProfileId),
        this.timeslotMapper.listByOrderId(order.id),
        this.sliceMapper.listByOrderId(order.id),
        this.resolveHolderInfo(order.holderAccountId),
        this.timeslotMapper.countFutureScheduledOtherOrders(
          order.studentProfileId,
          order.id,
          fromDateUtc8
        ),
      ]);

    if (!originalStudent) {
      throw new ApiError('Student profile not found', 404, 'STUDENT_NOT_FOUND');
    }

    const distribution = computeOrderLessonDistribution(order, timeslots, slices);

    const thisOrderFutureScheduledCount = timeslots.filter(
      (ts) =>
        ts.status === 'SCHEDULED' &&
        ts.slotKind === 'ONE_ON_ONE' &&
        ts.studentProfileId === originalStudent.id &&
        Boolean(ts.lessonDate && ts.lessonDate >= fromDateUtc8)
    ).length;

    const normalUnscheduledSlots = timeslots.filter(
      (ts) =>
        ts.status === 'UNSCHEDULED' &&
        ts.slotKind === 'ONE_ON_ONE' &&
        ts.studentProfileId === originalStudent.id
    );
    const normalLines = this.buildOrderDeductionLines(normalUnscheduledSlots);

    // Collect reallocated holders (all non-CANCELLED slots owned by someone other than original student)
    const reallocatedByStudent = new Map<string, { totalCount: number; unscheduledCount: number }>();
    const archivedUnscheduledByStudent = new Map<string, TimeslotRecord[]>();
    for (const ts of timeslots) {
      if (ts.status === 'CANCELLED') {
        continue;
      }
      if (!ts.studentProfileId || ts.studentProfileId === originalStudent.id) {
        continue;
      }
      const entry = reallocatedByStudent.get(ts.studentProfileId) ?? {
        totalCount: 0,
        unscheduledCount: 0,
      };
      entry.totalCount += 1;
      if (ts.status === 'UNSCHEDULED' && ts.slotKind === 'ONE_ON_ONE') {
        entry.unscheduledCount += 1;
        const list = archivedUnscheduledByStudent.get(ts.studentProfileId) ?? [];
        list.push(ts);
        archivedUnscheduledByStudent.set(ts.studentProfileId, list);
      }
      reallocatedByStudent.set(ts.studentProfileId, entry);
    }

    const otherStudentIds = Array.from(reallocatedByStudent.keys());
    const otherStudentMap = new Map<string, { nickname: string; status: string; accountId: string | null }>();
    await Promise.all(
      otherStudentIds.map(async (sid) => {
        const s = await this.studentProfileMapper.findById(sid);
        if (s) {
          otherStudentMap.set(sid, {
            nickname: s.nickname,
            status: s.status,
            accountId: s.accountId ?? null,
          });
        }
      })
    );

    const reallocatedHolders: OrderReallocatedHolderSummary[] = otherStudentIds.map((sid) => {
      const counts = reallocatedByStudent.get(sid)!;
      return {
        studentProfileId: sid,
        studentCanonicalName: otherStudentMap.get(sid)?.nickname ?? sid,
        totalCount: counts.totalCount,
        unscheduledCount: counts.unscheduledCount,
      };
    });

    const archivedFallbackHolders: ArchivedFallbackHolderDto[] = [];
    if (originalStudent.status === 'ARCHIVED') {
      const fallbackEntries = await Promise.all(
        Array.from(archivedUnscheduledByStudent.entries()).map(async ([sid, slots]) => {
          const sibling = otherStudentMap.get(sid);
          if (
            !sibling ||
            sibling.status !== 'ACTIVE' ||
            !originalStudent.accountId ||
            sibling.accountId !== originalStudent.accountId
          ) {
            return null;
          }
          const siblingOtherFuture = await this.timeslotMapper.countFutureScheduledOtherOrders(
            sid,
            order.id,
            fromDateUtc8
          );
          return {
            studentProfileId: sid,
            studentCanonicalName: sibling.nickname,
            otherOrdersFutureScheduledCount: siblingOtherFuture,
            lines: this.buildOrderDeductionLines(slots),
          };
        })
      );
      for (const entry of fallbackEntries) {
        if (entry && entry.lines.length > 0) {
          archivedFallbackHolders.push(entry);
        }
      }
    }

    const canDeductNormal = originalStudent.status !== 'ARCHIVED' && normalLines.length > 0;
    const archivedFallbackEligible =
      originalStudent.status === 'ARCHIVED' && archivedFallbackHolders.length > 0;

    let blockReason: DeductionBlockReason | null = null;
    if (!canDeductNormal && !archivedFallbackEligible) {
      if (originalStudent.status !== 'ARCHIVED' && distribution.reallocatedUnscheduledCount > 0) {
        blockReason = 'ONLY_REALLOCATED_REMAINING';
      } else if (thisOrderFutureScheduledCount > 0) {
        blockReason = 'ALL_LESSONS_SCHEDULED';
      } else {
        blockReason = 'NO_REFUNDABLE_LESSONS';
      }
    }

    const requiresAdminFallbackProof =
      actor.role === 'ADMIN' &&
      order.holderAccountId !== actor.accountId &&
      holderInfo.hasMonitorProfile;

    return {
      orderId: order.id,
      orderStatus: order.status,
      orderKind: order.orderKind,
      originalStudentProfileId: originalStudent.id,
      originalStudentCanonicalName: originalStudent.nickname,
      originalStudentStatus: originalStudent.status,
      holderAccountId: order.holderAccountId,
      holderDisplayName: holderInfo.displayName,
      requiresAdminFallbackProof,
      distribution,
      thisOrderFutureScheduledCount,
      otherOrdersFutureScheduledCount,
      canDeductNormal,
      archivedFallbackEligible,
      blockReason,
      normalLines,
      reallocatedHolders,
      archivedFallbackHolders,
    };
  }

  /**
   * Executes an irreversible order-scoped manual 1v1 credit deduction with blind two-factor verification
   * and strict deadlock-free locking order (`student_profiles` ASC -> `course_orders` -> `timeslots`).
   */
  async createManualDeduction(
    actor: OrderActorContext,
    input: CreateCreditDeductionInput,
    traceId?: string
  ): Promise<CreditDeductionRecord> {
    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError('Forbidden', 403, 'FORBIDDEN_NOT_HOLDER');
    }

    const parsed = CreateCreditDeductionSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const data = parsed.data;

    const activeLines = data.lines.filter((line) => line.lessonCount > 0);
    const totalLessons = activeLines.reduce((sum, line) => sum + line.lessonCount, 0);
    if (totalLessons < 1) {
      throw new ApiError('At least one lesson must be deducted', 400, 'VALIDATION_FAILED');
    }

    if (data.confirmTotalLessons !== totalLessons) {
      throw new ApiError(
        'Two-factor confirmation total lesson count mismatch',
        400,
        'DEDUCTION_CONFIRM_MISMATCH'
      );
    }

    if (data.mode === 'ARCHIVED_REALLOCATED' && !data.targetStudentProfileId) {
      throw new ApiError(
        'Target student profile ID is required for archived fallback deduction',
        400,
        'REALLOCATION_TARGET_INVALID'
      );
    }

    // Pre-read order without lock to determine student profile IDs for strict ASC locking
    const preReadOrder = await this.courseOrderMapper.findById(data.orderId);
    if (!preReadOrder) {
      throw new ApiError('Course order not found', 404, 'ORDER_NOT_FOUND');
    }
    if (
      preReadOrder.orderKind !== 'ONE_ON_ONE' ||
      preReadOrder.status !== 'PAID' ||
      !preReadOrder.studentProfileId
    ) {
      throw new ApiError(
        'Only paid 1v1 course orders support manual credit deduction',
        409,
        'ORDER_NOT_REFUNDABLE'
      );
    }

    const originalStudentId = preReadOrder.studentProfileId;
    const studentIdsToLock =
      data.mode === 'ARCHIVED_REALLOCATED' &&
      data.targetStudentProfileId &&
      data.targetStudentProfileId !== originalStudentId
        ? [originalStudentId, data.targetStudentProfileId].sort((a, b) =>
            a < b ? -1 : a > b ? 1 : 0
          )
        : [originalStudentId];

    let preparedNotification: PreparedDispatchHandle | null = null;

    const deduction = await this.runTx(async (client) => {
      // 1. Lock student_profiles in ascending ID order
      const lockedStudents = new Map<string, Awaited<ReturnType<StudentProfileMapper['findByIdForUpdate']>>>();
      for (const sid of studentIdsToLock) {
        const stu = await this.studentProfileMapper.findByIdForUpdate(sid, client);
        lockedStudents.set(sid, stu);
      }

      // 2. Lock course_order
      const order = await this.courseOrderMapper.findByIdForUpdate(data.orderId, client);
      if (!order) {
        throw new ApiError('Course order not found', 404, 'ORDER_NOT_FOUND');
      }
      if (order.orderKind !== 'ONE_ON_ONE' || order.status !== 'PAID' || !order.studentProfileId) {
        throw new ApiError(
          'Only paid 1v1 course orders support manual credit deduction',
          409,
          'ORDER_NOT_REFUNDABLE'
        );
      }

      // 3. Validate holder permission
      if (actor.role === 'MONITOR' && order.holderAccountId !== actor.accountId) {
        throw new ApiError(
          'Only the funds holder or an administrator can deduct from this order',
          403,
          'FORBIDDEN_NOT_HOLDER'
        );
      }

      // 4. Determine admin fallback proof requirement
      const holderInfo = await this.resolveHolderInfo(order.holderAccountId, client);
      const isAdminFallback =
        actor.role === 'ADMIN' &&
        order.holderAccountId !== actor.accountId &&
        holderInfo.hasMonitorProfile;
      if (isAdminFallback && data.proofKeys.length < 1) {
        throw new ApiError(
          'Admin fallback deduction requires at least one proof attachment',
          400,
          'DEDUCTION_PROOF_REQUIRED'
        );
      }

      // 5. Validate mode & blind confirmation
      const originalStudent = lockedStudents.get(order.studentProfileId) ?? null;
      if (!originalStudent) {
        throw new ApiError('Student profile not found', 404, 'STUDENT_NOT_FOUND');
      }

      let actualStudent = originalStudent;
      const isArchivedFallback = data.mode === 'ARCHIVED_REALLOCATED';

      if (isArchivedFallback) {
        if (originalStudent.status !== 'ARCHIVED') {
          throw new ApiError(
            'Archived fallback deduction is only allowed when the original student is archived',
            409,
            'ARCHIVED_FALLBACK_NOT_ALLOWED'
          );
        }
        const targetId = data.targetStudentProfileId!;
        const targetStudent = lockedStudents.get(targetId) ?? null;
        if (
          !targetStudent ||
          targetStudent.status !== 'ACTIVE' ||
          !originalStudent.accountId ||
          targetStudent.accountId !== originalStudent.accountId ||
          targetStudent.id === originalStudent.id
        ) {
          throw new ApiError(
            'Target student must be an active sibling in the same family',
            400,
            'REALLOCATION_TARGET_INVALID'
          );
        }
        if (data.confirmValue !== order.id) {
          throw new ApiError(
            'Two-factor confirmation order ID mismatch',
            400,
            'DEDUCTION_CONFIRM_MISMATCH'
          );
        }
        actualStudent = targetStudent;
      } else {
        if (data.confirmValue !== originalStudent.nickname) {
          throw new ApiError(
            'Two-factor confirmation nickname mismatch',
            400,
            'DEDUCTION_CONFIRM_MISMATCH'
          );
        }
      }

      // 6. Lock & cancel UNSCHEDULED timeslots strictly scoped to this order in FIFO order.
      // Future scheduled lessons intentionally do NOT block order-scoped deduction.
      const cancelledSlots: TimeslotRecord[] = [];
      for (const line of activeLines) {
        const locked = await this.timeslotMapper.lockUnscheduledForOrderFifo(
          order.id,
          actualStudent.id,
          line.priceTierPoints,
          line.extraPrepFeePoints,
          line.lessonCount,
          client
        );

        if (locked.length < line.lessonCount) {
          throw new ApiError(
            'Insufficient unscheduled lessons for deduction',
            409,
            'INSUFFICIENT_UNSCHEDULED_LESSONS'
          );
        }

        const cancelled = await this.timeslotMapper.cancelByIds(
          locked.map((s) => s.id),
          'DEDUCTION',
          client
        );
        cancelledSlots.push(...cancelled);
      }

      const totalPoints = cancelledSlots.reduce((sum, s) => sum + s.totalPoints, 0);
      const detailJson: DeductionDetailEntry[] = cancelledSlots.map((s) => ({
        timeslotId: s.id,
        orderId: s.orderId,
        holderAccountId: s.holderAccountId,
        priceTierPoints: s.priceTierPoints,
        extraPrepFeePoints: s.extraPrepFeePoints,
        totalPoints: s.totalPoints,
        actualStudentProfileId: actualStudent.id,
        originalStudentProfileId: originalStudent.id,
        originalStudentCanonicalName: originalStudent.nickname,
        isArchivedFallback,
      }));

      const deduction = await this.creditDeductionMapper.create(
        {
          deductionKind: 'ONE_ON_ONE_MANUAL',
          studentProfileId: actualStudent.id,
          totalLessons: cancelledSlots.length,
          totalPoints,
          financeRemark: data.financeRemark,
          detailJson,
          operatorAccountId: actor.accountId,
          isAdminFallback,
        },
        client
      );

      await this.sliceMapper.bulkInsert(
        deduction.id,
        [
          {
            orderId: order.id,
            holderAccountId: order.holderAccountId,
            lessonCount: cancelledSlots.length,
            points: totalPoints,
          },
        ],
        client
      );

      if (data.proofKeys.length > 0) {
        await this.proofMapper.bulkInsert(deduction.id, data.proofKeys, client);
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'CREDIT_DEDUCTION',
          entityId: deduction.id,
          fromStatus: null,
          toStatus: 'EFFECTIVE',
          actorAccountId: actor.accountId,
          reason: 'ONE_ON_ONE_MANUAL_DEDUCTION',
          contextJson: {
            orderId: order.id,
            deductionMode: data.mode,
            originalStudentProfileId: originalStudent.id,
            actualStudentProfileId: actualStudent.id,
            totalLessons: deduction.totalLessons,
            totalPoints,
            isAdminFallback,
          },
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId: actor.accountId,
          module: 'M2B',
          action: 'CREATE_CREDIT_DEDUCTION',
          targetType: 'CREDIT_DEDUCTION',
          targetId: deduction.id,
          afterState: {
            orderId: order.id,
            deductionMode: data.mode,
            originalStudentProfileId: originalStudent.id,
            studentProfileId: actualStudent.id,
            totalLessons: deduction.totalLessons,
            totalPoints,
            isAdminFallback,
          },
          traceId: traceId ?? null,
        },
        client
      );

      if (isAdminFallback && this.m4NotificationPort?.isReady()) {
        const distinctTierPoints = Array.from(
          new Set(
            cancelledSlots
              .map((s) => s.priceTierPoints)
              .filter((p): p is number => p !== null)
          )
        );
        let priceTierIcon: string | null = null;
        if (distinctTierPoints.length === 1) {
          try {
            const tiers = await this.priceTierMapper.listAll(client);
            const matched = tiers.find((t) => t.points === distinctTierPoints[0]);
            priceTierIcon = matched?.icon ?? null;
          } catch {
            priceTierIcon = null;
          }
        }

        const studentDisplay = isArchivedFallback
          ? `${actualStudent.nickname} (order student: ${originalStudent.nickname})`
          : actualStudent.nickname;
        const notificationItems: NotificationDispatchItem[] = [
          this.buildAdminFallbackNotification({
            recipientAccountId: order.holderAccountId,
            businessView: 'MONITOR',
            holderDisplayName: holderInfo.displayName,
            studentNickname: studentDisplay,
            orderId: order.id,
            deduction,
            financeRemark: data.financeRemark,
            priceTierIcon,
          }),
        ];

        if (actor.isPermanentMasterAdmin !== true && this.adminAccountPort) {
          const masterAccountId =
            await this.adminAccountPort.getPermanentMasterAdminAccountId(client);
          if (masterAccountId && masterAccountId !== order.holderAccountId) {
            notificationItems.push(
              this.buildAdminFallbackNotification({
                recipientAccountId: masterAccountId,
                businessView: 'ADMIN',
                holderDisplayName: holderInfo.displayName,
                studentNickname: studentDisplay,
                orderId: order.id,
                deduction,
                financeRemark: data.financeRemark,
                priceTierIcon,
              })
            );
          }
        }

        if (notificationItems.length > 0) {
          preparedNotification = await this.m4NotificationPort.enqueueInTx(
            client,
            notificationItems
          );
        }
      }

      return deduction;
    });

    if (preparedNotification && this.m4NotificationPort) {
      await this.m4NotificationPort.flushPostCommit(preparedNotification);
    }

    return deduction;
  }

  private buildAdminFallbackNotification(params: {
    recipientAccountId: string;
    businessView: 'MONITOR' | 'ADMIN';
    holderDisplayName: string;
    studentNickname: string;
    orderId: string;
    deduction: CreditDeductionRecord;
    financeRemark: string;
    priceTierIcon?: string | null;
  }): NotificationDispatchItem {
    const {
      recipientAccountId,
      businessView,
      holderDisplayName,
      studentNickname,
      orderId,
      deduction,
      financeRemark,
      priceTierIcon,
    } = params;
    const tierPoints =
      deduction.totalLessons > 0 && deduction.totalPoints % deduction.totalLessons === 0
        ? deduction.totalPoints / deduction.totalLessons
        : null;
    const price: PriceDisplayInput = {
      tierPoints,
      priceTierIcon: priceTierIcon ?? null,
      totalLessons: deduction.totalLessons,
      totalPoints: deduction.totalPoints,
    };
    const rendered = renderNotificationTemplate({
      templateKey:
        businessView === 'ADMIN'
          ? 'M2A_ADMIN_FALLBACK_DEDUCTION_ADMIN'
          : 'M2A_ADMIN_FALLBACK_DEDUCTION_MONITOR',
      businessView,
      isGroupClass: false,
      payload: {
        orderNo: orderId,
        student: { canonicalEnglishName: studentNickname },
        holderDisplayName,
        deductedLessonCount: deduction.totalLessons,
        price,
        financeRemark,
      },
    });
    return {
      recipientAccountId,
      businessView,
      controlledTag: 'REFUND_NOTICE',
      cardSurface: 'WARNING_YELLOW',
      titleZh: rendered.titleZh,
      titleEn: rendered.titleEn,
      summaryZh: rendered.summaryZh,
      summaryEn: rendered.summaryEn,
      bodyZh: rendered.bodyZh,
      bodyEn: rendered.bodyEn,
      actionLabelZh: rendered.actionLabelZh,
      actionLabelEn: rendered.actionLabelEn,
      targetEntityType: 'CREDIT_DEDUCTION',
      targetEntityId: deduction.id,
      dedupKey: `DEDUCTION_ADMIN_FALLBACK:${deduction.id}:${recipientAccountId}`,
      sendEmail: true,
    };
  }

  /**
   * Cancels all remaining uncompleted (UNSCHEDULED and SCHEDULED) group timeslots,
   * releases teacher slot occupancies for scheduled slots, and records a `GROUP_CLASS_DISSOLVE`
   * deduction ledger entry inside the caller's `ClassDissolveWorkflow` transaction.
   * Original PAID group course orders retain status `PAID`.
   */
  async deductForGroupDissolve(
    client: PoolClient,
    params: {
      classId: string;
      sourceTag: DeductionSourceTag;
      financeRemark: string;
      operatorAccountId: string;
      traceId?: string;
    }
  ): Promise<CreditDeductionRecord | null> {
    const locked = await this.timeslotMapper.lockUncompletedGroupByClass(params.classId, client);
    if (locked.length === 0) {
      return null;
    }

    const unscheduledIds = locked.filter((s) => s.status === 'UNSCHEDULED').map((s) => s.id);
    const scheduledIds = locked.filter((s) => s.status === 'SCHEDULED').map((s) => s.id);

    const cancelledUnscheduled =
      unscheduledIds.length > 0
        ? await this.timeslotMapper.cancelByIds(unscheduledIds, 'CLASS_DISSOLVE', client)
        : [];

    let cancelledScheduled: TimeslotRecord[] = [];
    if (scheduledIds.length > 0) {
      await this.teacherSlotOccupancyMapper.deleteByTimeslotIds(scheduledIds, client);
      cancelledScheduled = await this.timeslotMapper.cancelScheduledByIds(
        scheduledIds,
        'CLASS_DISSOLVE',
        client
      );
    }

    const cancelled = [...cancelledUnscheduled, ...cancelledScheduled].sort((a, b) =>
      a.holderAccountId.localeCompare(b.holderAccountId)
    );
    if (cancelled.length === 0) {
      return null;
    }

    const futureScheduledCount = cancelledScheduled.length;
    const unscheduledCount = cancelledUnscheduled.length;

    const totalPoints = cancelled.reduce((sum, s) => sum + s.totalPoints, 0);
    const detailJson: DeductionDetailEntry[] = cancelled.map((s) => ({
      timeslotId: s.id,
      orderId: s.orderId,
      holderAccountId: s.holderAccountId,
      priceTierPoints: s.priceTierPoints,
      extraPrepFeePoints: s.extraPrepFeePoints,
      totalPoints: s.totalPoints,
    }));

    const sliceMap = new Map<
      string,
      { orderId: string; holderAccountId: string; lessonCount: number; points: number }
    >();
    for (const slot of cancelled) {
      const key = `${slot.orderId}:${slot.holderAccountId}`;
      const existing = sliceMap.get(key);
      if (existing) {
        existing.lessonCount += 1;
        existing.points += slot.totalPoints;
      } else {
        sliceMap.set(key, {
          orderId: slot.orderId,
          holderAccountId: slot.holderAccountId,
          lessonCount: 1,
          points: slot.totalPoints,
        });
      }
    }

    const deduction = await this.creditDeductionMapper.create(
      {
        deductionKind: 'GROUP_CLASS_DISSOLVE',
        classId: params.classId,
        sourceTag: params.sourceTag,
        totalLessons: cancelled.length,
        totalPoints,
        financeRemark: params.financeRemark,
        detailJson,
        operatorAccountId: params.operatorAccountId,
        isAdminFallback: false,
      },
      client
    );

    await this.sliceMapper.bulkInsert(deduction.id, Array.from(sliceMap.values()), client);

    await this.entityStateLogMapper.append(
      {
        entityType: 'CREDIT_DEDUCTION',
        entityId: deduction.id,
        fromStatus: null,
        toStatus: 'EFFECTIVE',
        actorAccountId: params.operatorAccountId,
        reason: 'GROUP_CLASS_DISSOLVE',
        contextJson: {
          classId: params.classId,
          sourceTag: params.sourceTag,
          totalPoints,
          futureScheduledCount,
          unscheduledCount,
        },
        traceId: params.traceId ?? null,
      },
      client
    );

    return {
      ...deduction,
      futureScheduledCount,
      unscheduledCount,
    };
  }

  /**
   * Returns the full detail of a credit deduction (parent record, slices with holder names,
   * proofs, student/class names) with existence-masking authorization.
   * Denied access and missing records both return 404 `CREDIT_DEDUCTION_NOT_FOUND`.
   */
  async getDeductionDetail(
    actor: OrderActorContext,
    deductionId: string
  ): Promise<CreditDeductionDetailResult> {
    const detail = await this.creditDeductionMapper.findDetailById(deductionId);
    if (!detail) {
      throw new ApiError('Credit deduction not found', 404, 'CREDIT_DEDUCTION_NOT_FOUND');
    }
    const { deduction, operatorName } = detail;

    const [slices, proofs] = await Promise.all([
      this.creditDeductionMapper.listByDeductionIdDetailed(deductionId),
      this.proofMapper.listByDeductionId(deductionId),
    ]);

    const authorized = await this.canViewDeduction(actor, deduction, slices);
    if (!authorized) {
      throw new ApiError('Credit deduction not found', 404, 'CREDIT_DEDUCTION_NOT_FOUND');
    }

    const [student, groupClass] = await Promise.all([
      deduction.studentProfileId
        ? this.studentProfileMapper.findById(deduction.studentProfileId)
        : Promise.resolve(null),
      deduction.classId ? this.classMapper.findById(deduction.classId) : Promise.resolve(null),
    ]);

    return {
      deduction,
      operatorName,
      studentNickname: student?.nickname ?? '',
      className: groupClass?.name ?? '',
      slices,
      proofs,
    };
  }

  private async canViewDeduction(
    actor: OrderActorContext,
    deduction: CreditDeductionRecord,
    slices: CreditDeductionSliceDetailRecord[]
  ): Promise<boolean> {
    if (actor.role === 'ADMIN') {
      return true;
    }

    if (actor.role === 'MONITOR') {
      if (
        deduction.operatorAccountId === actor.accountId ||
        slices.some((slice) => slice.holderAccountId === actor.accountId)
      ) {
        return true;
      }
      if (deduction.classId) {
        const [monitorProfile, groupClass] = await Promise.all([
          this.monitorProfileMapper.findByAccountId(actor.accountId),
          this.classMapper.findById(deduction.classId),
        ]);
        if (monitorProfile && groupClass?.monitorProfileId === monitorProfile.id) {
          return true;
        }
      }
      return false;
    }

    if (actor.role === 'PARENT') {
      if (deduction.deductionKind !== 'ONE_ON_ONE_MANUAL' || !deduction.studentProfileId) {
        return false;
      }
      const student = await this.studentProfileMapper.findById(deduction.studentProfileId);
      return student?.accountId === actor.accountId;
    }

    return false;
  }

  /**
   * Pattern D1 incremental keyset sync for credit deductions with role-based IDOR scoping.
   */
  async syncDeductions(
    query: KeysetSyncQuery & { studentProfileId?: string },
    actor: OrderActorContext
  ): Promise<KeysetSyncPage<CreditDeductionRecord>> {
    const parsed = KeysetSyncQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const { cursorTs, cursorId, limit } = parsed.data;

    const scopedFilter: {
      deductionKind?: 'ONE_ON_ONE_MANUAL';
      parentAccountId?: string;
      holderAccountId?: string;
      classMonitorProfileId?: string;
    } = {};

    if (actor.role === 'PARENT') {
      scopedFilter.deductionKind = 'ONE_ON_ONE_MANUAL';
      scopedFilter.parentAccountId = actor.accountId;
    } else if (actor.role === 'MONITOR') {
      scopedFilter.holderAccountId = actor.accountId;
      const monitorProfile = await this.monitorProfileMapper.findByAccountId(actor.accountId);
      if (monitorProfile) {
        scopedFilter.classMonitorProfileId = monitorProfile.id;
      }
    }

    const rowsPlusOne = await this.creditDeductionMapper.syncKeyset({
      cursorTs,
      cursorId,
      limitPlusOne: limit + 1,
      studentProfileId: query.studentProfileId,
      ...scopedFilter,
    });

    return KeysetSyncHelper.sliceKeysetPage(
      rowsPlusOne,
      limit,
      (item) => ({
        ts: item.createdAt.toISOString(),
        id: item.id,
      }),
      () => new Date(this.now())
    );
  }
}
