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
import { CreditDeductionMapper } from '../../db/CreditDeductionMapper.js';
import { CreditDeductionOrderSliceMapper } from '../../db/CreditDeductionOrderSliceMapper.js';
import { CreditDeductionProofMapper } from '../../db/CreditDeductionProofMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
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
  BlockingFutureSlotDto,
  CreateCreditDeductionInput,
  CreateCreditDeductionSchema,
  CreditDeductionDetailResult,
  CreditDeductionRecord,
  CreditDeductionSliceDetailRecord,
  DeductionDetailEntry,
  DeductionPreviewResult,
  DeductionSourceTag,
  FutureScheduledLessonItem,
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

  /**
   * Returns unscheduled 1v1 credit summary grouped by `(priceTierPoints, extraPrepFeePoints, holderAccountId)`,
   * holder display names, admin-fallback flags, and the future scheduled lessons that block deduction.
   * Enforces monitor-student IDOR scoping (`AC-2B-05`).
   */
  async previewDeduction(
    studentProfileId: string,
    actor: OrderActorContext
  ): Promise<DeductionPreviewResult> {
    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError('Forbidden', 403, 'FORBIDDEN_STUDENT_ACCESS');
    }

    const student = await this.studentProfileMapper.findById(studentProfileId);
    if (!student) {
      throw new ApiError('Student profile not found', 404, 'STUDENT_NOT_FOUND');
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

    const fromDateUtc8 = this.resolveUtc8Date();
    const [rawBlockingFutureSlots, rawGroups] = await Promise.all([
      this.timeslotMapper.listFutureScheduledByStudent(student.id, fromDateUtc8),
      this.timeslotMapper.listUnscheduledSummaryByStudent(student.id),
    ]);
    const blockingFutureSlots = await this.resolveBlockingFutureSlots(rawBlockingFutureSlots);

    const holderInfo = new Map<string, { displayName: string; hasMonitorProfile: boolean }>();
    const distinctHolders = Array.from(new Set(rawGroups.map((g) => g.holderAccountId)));
    await Promise.all(
      distinctHolders.map(async (holderAccountId) => {
        const monitorProfile = await this.monitorProfileMapper.findByAccountId(holderAccountId);
        if (monitorProfile) {
          holderInfo.set(holderAccountId, {
            displayName: monitorProfile.displayName,
            hasMonitorProfile: true,
          });
          return;
        }
        const adminProfile = await this.adminAccountMapper.findByAccountId(holderAccountId);
        holderInfo.set(holderAccountId, {
          displayName: adminProfile?.displayName ?? holderAccountId,
          hasMonitorProfile: false,
        });
      })
    );

    const groups = rawGroups.map((group) => {
      const info = holderInfo.get(group.holderAccountId);
      return {
        ...group,
        holderDisplayName: info?.displayName ?? group.holderAccountId,
        isOwnedByActor: group.holderAccountId === actor.accountId,
        requiresAdminFallbackProof:
          actor.role === 'ADMIN' &&
          group.holderAccountId !== actor.accountId &&
          (info?.hasMonitorProfile ?? false),
      };
    });

    return {
      studentProfileId,
      studentCanonicalName: student.nickname,
      hasBlockingFutureSlots: blockingFutureSlots.length > 0,
      blockingFutureSlots,
      groups,
    };
  }

  private resolveUtc8Date(referenceMs?: number): string {
    const shifted = new Date((referenceMs ?? this.now()) + 8 * 60 * 60 * 1000);
    return shifted.toISOString().slice(0, 10);
  }

  private async resolveBlockingFutureSlots(
    rawSlots: FutureScheduledLessonItem[]
  ): Promise<BlockingFutureSlotDto[]> {
    if (rawSlots.length === 0) {
      return [];
    }

    const teacherIds = Array.from(
      new Set(rawSlots.map((slot) => slot.teacherId).filter((id): id is string => Boolean(id)))
    );

    const teacherMap = new Map<string, { displayName: string; monitorProfileId: string | null }>();
    if (teacherIds.length > 0) {
      if (this.entityDisplayCacheService) {
        const cachedTeachers =
          await this.entityDisplayCacheService.getTeacherDisplayByIds(teacherIds);
        for (const [id, teacher] of cachedTeachers.entries()) {
          teacherMap.set(id, {
            displayName: teacher.displayName,
            monitorProfileId: teacher.monitorProfileId ?? null,
          });
        }
      } else {
        const teachers = await this.teacherProfileMapper.findByIds(teacherIds);
        for (const [id, teacher] of teachers.entries()) {
          teacherMap.set(id, {
            displayName: teacher.displayName,
            monitorProfileId: teacher.monitorProfileId ?? null,
          });
        }
      }
    }

    const monitorIds = Array.from(
      new Set(
        Array.from(teacherMap.values())
          .map((teacher) => teacher.monitorProfileId)
          .filter((id): id is string => Boolean(id))
      )
    );

    const monitorMap = new Map<string, { displayName: string }>();
    if (monitorIds.length > 0) {
      if (this.entityDisplayCacheService) {
        const cachedMonitors =
          await this.entityDisplayCacheService.getMonitorDisplayByIds(monitorIds);
        for (const [id, monitor] of cachedMonitors.entries()) {
          monitorMap.set(id, { displayName: monitor.displayName });
        }
      } else {
        const monitors = await this.monitorProfileMapper.findByIds(monitorIds);
        for (const [id, monitor] of monitors.entries()) {
          monitorMap.set(id, { displayName: monitor.displayName });
        }
      }
    }

    return rawSlots.map((slot) => {
      const teacher = slot.teacherId ? teacherMap.get(slot.teacherId) : undefined;
      const monitor = teacher?.monitorProfileId
        ? monitorMap.get(teacher.monitorProfileId)
        : undefined;
      return {
        timeslotId: slot.timeslotId,
        lessonDate: slot.lessonDate,
        startTime: slot.startTime,
        endTime: slot.endTime,
        teacherName: teacher?.displayName ?? '',
        teacherMonitorName: monitor?.displayName ?? '',
      };
    });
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

    // An admin fallback only applies to holders bound to a monitor profile; platform-held
    // credits and the acting admin's own holdings do not require fallback proof.
    const fallbackHolders = new Map<string, string>();
    if (actor.role === 'ADMIN') {
      for (const group of activeGroups) {
        if (group.holderId === actor.accountId || fallbackHolders.has(group.holderId)) {
          continue;
        }
        const holderMonitor = await this.monitorProfileMapper.findByAccountId(group.holderId);
        if (holderMonitor) {
          fallbackHolders.set(group.holderId, holderMonitor.displayName);
        }
      }
    }
    const isAdminFallback = fallbackHolders.size > 0;
    if (isAdminFallback && data.proofKeys.length < 1) {
      throw new ApiError(
        'Admin fallback deduction requires at least one proof attachment',
        400,
        'DEDUCTION_PROOF_REQUIRED'
      );
    }

    let preparedNotification: PreparedDispatchHandle | null = null;

    const deduction = await this.runTx(async (client) => {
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

      const hasFuture = await this.timeslotMapper.hasFutureScheduledByStudent(
        student.id,
        this.resolveUtc8Date(),
        client
      );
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

      if (isAdminFallback && this.m4NotificationPort?.isReady()) {
        const notificationItems: NotificationDispatchItem[] = [];
        for (const [holderAccountId, holderDisplayName] of fallbackHolders) {
          notificationItems.push(
            this.buildAdminFallbackNotification({
              recipientAccountId: holderAccountId,
              businessView: 'MONITOR',
              holderDisplayName,
              studentNickname: student.nickname,
              deduction,
              financeRemark: data.financeRemark,
            })
          );
        }

        if (actor.isPermanentMasterAdmin !== true && this.adminAccountPort) {
          const masterAccountId =
            await this.adminAccountPort.getPermanentMasterAdminAccountId(client);
          if (masterAccountId && !fallbackHolders.has(masterAccountId)) {
            notificationItems.push(
              this.buildAdminFallbackNotification({
                recipientAccountId: masterAccountId,
                businessView: 'ADMIN',
                holderDisplayName: Array.from(fallbackHolders.values()).join(', '),
                studentNickname: student.nickname,
                deduction,
                financeRemark: data.financeRemark,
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
    deduction: CreditDeductionRecord;
    financeRemark: string;
  }): NotificationDispatchItem {
    const {
      recipientAccountId,
      businessView,
      holderDisplayName,
      studentNickname,
      deduction,
      financeRemark,
    } = params;
    const tierPoints =
      deduction.totalLessons > 0 && deduction.totalPoints % deduction.totalLessons === 0
        ? deduction.totalPoints / deduction.totalLessons
        : null;
    const price: PriceDisplayInput = {
      tierPoints,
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
        orderNo: deduction.id,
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
