/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { CreditDeductionMapper } from '../../db/CreditDeductionMapper.js';
import { CreditDeductionOrderSliceMapper } from '../../db/CreditDeductionOrderSliceMapper.js';
import { CreditDeductionProofMapper } from '../../db/CreditDeductionProofMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { TeacherSlotOccupancyMapper } from '../../db/TeacherSlotOccupancyMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type { M4NotificationPort } from '../notification/notification.types.js';
import { KeysetSyncHelper } from '../shared/KeysetSyncHelper.js';
import { KeysetSyncPage, KeysetSyncQuery, KeysetSyncQuerySchema } from '../shared/keyset.types.js';
import {
  CreateCreditDeductionInput,
  CreateCreditDeductionSchema,
  CreditDeductionRecord,
  DeductionDetailEntry,
  DeductionPreviewResult,
  DeductionSourceTag,
  OrderActorContext,
  TimeslotRecord,
} from './orders.types.js';

export interface CreditDeductionServiceDeps {
  db?: DatabaseService;
  creditDeductionMapper?: CreditDeductionMapper;
  sliceMapper?: CreditDeductionOrderSliceMapper;
  proofMapper?: CreditDeductionProofMapper;
  timeslotMapper?: TimeslotMapper;
  studentProfileMapper?: StudentProfileMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  teacherSlotOccupancyMapper?: TeacherSlotOccupancyMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  auditLogMapper?: AuditLogMapper;
  m4NotificationPort?: M4NotificationPort;
  now?: () => number;
}

/**
 * L3 domain service managing M2B manual 1v1 credit deductions (with blind two-factor check,
 * FIFO locking, and admin fallback proofs) and group-class dissolution refunds.
 */
export class CreditDeductionService {
  private readonly db?: DatabaseService;
  private readonly creditDeductionMapper: CreditDeductionMapper;
  private readonly sliceMapper: CreditDeductionOrderSliceMapper;
  private readonly proofMapper: CreditDeductionProofMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly teacherSlotOccupancyMapper: TeacherSlotOccupancyMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly m4NotificationPort?: M4NotificationPort;
  private readonly now: () => number;

  constructor(deps: CreditDeductionServiceDeps = {}) {
    this.db = deps.db;
    this.creditDeductionMapper =
      deps.creditDeductionMapper ?? new CreditDeductionMapper(deps.db);
    this.sliceMapper = deps.sliceMapper ?? new CreditDeductionOrderSliceMapper(deps.db);
    this.proofMapper = deps.proofMapper ?? new CreditDeductionProofMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.teacherSlotOccupancyMapper =
      deps.teacherSlotOccupancyMapper ?? new TeacherSlotOccupancyMapper(deps.db);
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.m4NotificationPort = deps.m4NotificationPort;
    this.now = deps.now ?? (() => Date.now());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Returns unscheduled 1v1 credit summary grouped by `(priceTierPoints, extraPrepFeePoints, holderAccountId)`
   * and whether future scheduled lessons block deduction.
   * Enforces monitor-student IDOR scoping (`AC-2B-05`).
   */
  async previewDeduction(
    studentProfileId: string,
    actor: OrderActorContext
  ): Promise<DeductionPreviewResult> {
    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError('Forbidden', 403, 'FORBIDDEN_STUDENT_ACCESS');
    }

    if (actor.role === 'MONITOR') {
      const holdsTimeslot = await this.timeslotMapper.hasHeldOneOnOneTimeslotForStudent(
        actor.accountId,
        studentProfileId
      );
      if (!holdsTimeslot) {
        const monitorProfile = await this.monitorProfileMapper.findByAccountId(actor.accountId);
        const hasDynamicAccess =
          monitorProfile && monitorProfile.status !== 'RESIGNED'
            ? await this.studentProfileMapper.hasMonitorDynamicAccess(
                monitorProfile.id,
                actor.accountId,
                studentProfileId
              )
            : false;
        if (!hasDynamicAccess) {
          throw new ApiError(
            'Monitor is not authorized to access this student profile',
            403,
            'FORBIDDEN_STUDENT_ACCESS'
          );
        }
      }
    }

    const [hasBlockingFutureSlots, groups] = await Promise.all([
      this.timeslotMapper.hasFutureScheduledByStudent(studentProfileId),
      this.timeslotMapper.listUnscheduledSummaryByStudent(studentProfileId),
    ]);

    return {
      studentProfileId,
      hasBlockingFutureSlots,
      groups,
    };
  }

  /**
   * Executes an irreversible manual 1v1 credit deduction with blind two-factor verification.
   */
  async createManualDeduction(
    actor: OrderActorContext,
    input: CreateCreditDeductionInput,
    traceId?: string
  ): Promise<CreditDeductionRecord> {
    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError('Forbidden', 403, 'DEDUCTION_HOLDER_FORBIDDEN');
    }

    const parsed = CreateCreditDeductionSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const data = parsed.data;

    const activeGroups = data.groups.filter((g) => g.lessonCount > 0);
    const totalLessons = activeGroups.reduce((sum, g) => sum + g.lessonCount, 0);
    if (totalLessons < 1) {
      throw new ApiError('At least one lesson must be deducted', 400, 'VALIDATION_FAILED');
    }

    const hasOtherHolder = activeGroups.some((g) => g.holderId !== actor.accountId);
    if (hasOtherHolder && actor.role !== 'ADMIN') {
      throw new ApiError(
        'Monitors can only deduct lessons for which they are the funds holder',
        403,
        'DEDUCTION_HOLDER_FORBIDDEN'
      );
    }

    const isAdminFallback = actor.role === 'ADMIN' && hasOtherHolder;
    if (isAdminFallback && data.proofKeys.length < 1) {
      throw new ApiError(
        'Admin fallback deduction requires at least one proof attachment',
        400,
        'DEDUCTION_PROOF_REQUIRED'
      );
    }

    return this.runTx(async (client) => {
      const student = await this.studentProfileMapper.findByIdForUpdate(
        data.studentProfileId,
        client
      );
      if (!student) {
        throw new ApiError('Student profile not found', 404, 'VALIDATION_FAILED');
      }

      if (
        data.confirmNickname !== student.nickname ||
        data.confirmTotalLessons !== totalLessons
      ) {
        throw new ApiError(
          'Two-factor confirmation nickname or total lesson count mismatch',
          400,
          'DEDUCTION_CONFIRM_MISMATCH'
        );
      }

      const hasFuture = await this.timeslotMapper.hasFutureScheduledByStudent(student.id, client);
      if (hasFuture) {
        throw new ApiError(
          'Cannot deduct credits while future scheduled lessons exist',
          409,
          'DEDUCTION_FUTURE_SLOTS_BLOCKING'
        );
      }

      const cancelledSlots: TimeslotRecord[] = [];
      for (const group of activeGroups) {
        const locked = await this.timeslotMapper.lockUnscheduledForFifo(
          student.id,
          group.priceTierPoints,
          group.extraPrepFeePoints,
          group.holderId,
          group.lessonCount,
          client
        );

        if (locked.length < group.lessonCount) {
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
      }));

      const sliceMap = new Map<
        string,
        { orderId: string; holderAccountId: string; lessonCount: number; points: number }
      >();
      for (const slot of cancelledSlots) {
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
          deductionKind: 'ONE_ON_ONE_MANUAL',
          studentProfileId: student.id,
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
        Array.from(sliceMap.values()),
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
          contextJson: { totalLessons: deduction.totalLessons, totalPoints, isAdminFallback },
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
            studentProfileId: student.id,
            totalLessons: deduction.totalLessons,
            totalPoints,
            isAdminFallback,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return deduction;
    });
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
    } = {};

    if (actor.role === 'PARENT') {
      scopedFilter.deductionKind = 'ONE_ON_ONE_MANUAL';
      scopedFilter.parentAccountId = actor.accountId;
    } else if (actor.role === 'MONITOR') {
      scopedFilter.holderAccountId = actor.accountId;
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
