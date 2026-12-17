/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
  generateShortUuid,
} from '@topeetop/shared-core';
import { AdminAccountMapper } from '../../db/AdminAccountMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { TeacherSlotOccupancyMapper } from '../../db/TeacherSlotOccupancyMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import {
  type CreateTransferOrderItemDbInput,
  TransferOrderItemMapper,
} from '../../db/TransferOrderItemMapper.js';
import {
  type ListTransferOrdersFilter,
  TransferOrderMapper,
} from '../../db/TransferOrderMapper.js';
import type {
  M4NotificationPort,
  PreparedDispatchHandle,
} from '../notification/notification.types.js';
import { renderNotificationTemplate } from '../notification/templates/index.js';
import {
  EntityDisplayCacheService,
  type StudentDisplayProjection,
  type TeacherDisplayProjection,
} from '../shared/EntityDisplayCacheService.js';
import type { TimeslotRecord } from '../orders/orders.types.js';
import type { AuthAccountPort } from '../identity/identity.types.js';
import { SystemConfigService } from '../shared/SystemConfigService.js';
import {
  type CreateResignationHandoverInput,
  CreateResignationHandoverSchema,
  type PoolSourceTag,
  type RejectTransferOrderInput,
  RejectTransferOrderSchema,
  type ResignationHandoverPreviewDto,
  type SettlementActorContext,
  type SubmitTransferProofInput,
  SubmitTransferProofSchema,
  type TransferOrderDetailResult,
  type TransferOrderItemDetailRecord,
  type TransferOrderRecord,
  type VoidTransferOrderInput,
  VoidTransferOrderSchema,
} from './settlement.types.js';
import { getIsoWeekBoundsForDate, getPreviousIsoWeekBounds } from './settlement.utils.js';

export interface TransferCollectionServiceDeps {
  db?: DatabaseService;
  transferOrderMapper?: TransferOrderMapper;
  transferOrderItemMapper?: TransferOrderItemMapper;
  timeslotMapper?: TimeslotMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  adminAccountMapper?: AdminAccountMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  courseOrderMapper?: CourseOrderMapper;
  teacherSlotOccupancyMapper?: TeacherSlotOccupancyMapper;
  authAccountPort?: AuthAccountPort;
  systemConfigService?: SystemConfigService;
  entityDisplayCacheService?: EntityDisplayCacheService;
  m4NotificationPort?: M4NotificationPort;
}

export interface WeeklyTransferGenerationResult {
  weekStartDate: string;
  weekEndDate: string;
  createdOrders: TransferOrderRecord[];
  skippedHolders: string[];
}

/**
 * M5A Transfer Collection & Resignation Handover Service:
 * - Monday 03:30 weekly draft generation (`PRE_POOLED_RECONCILE` vs `MONITOR_COLLECTED_DUE`)
 * - Proof submission (`PENDING_CONFIRM`) & proxy submission for banned monitors
 * - Permanent primary super-admin exclusive `directReconcile`, `approve`, `reject`
 * - Draft voiding with soft-release (`is_active_binding = FALSE`)
 * - Resignation handover Maker-Checker & holder rebinding (`handover_transfer_order_id`)
 */
export class TransferCollectionService {
  private readonly db?: DatabaseService;
  private readonly transferOrderMapper: TransferOrderMapper;
  private readonly transferOrderItemMapper: TransferOrderItemMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly adminAccountMapper: AdminAccountMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly teacherSlotOccupancyMapper: TeacherSlotOccupancyMapper;
  private readonly authAccountPort?: AuthAccountPort;
  private readonly systemConfigService: SystemConfigService;
  private readonly entityDisplayCacheService?: EntityDisplayCacheService;
  private readonly m4NotificationPort?: M4NotificationPort;

  constructor(deps: TransferCollectionServiceDeps = {}) {
    this.db = deps.db;
    this.transferOrderMapper = deps.transferOrderMapper ?? new TransferOrderMapper(deps.db);
    this.transferOrderItemMapper =
      deps.transferOrderItemMapper ?? new TransferOrderItemMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.adminAccountMapper = deps.adminAccountMapper ?? new AdminAccountMapper(deps.db);
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper(deps.db);
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.teacherSlotOccupancyMapper =
      deps.teacherSlotOccupancyMapper ?? new TeacherSlotOccupancyMapper(deps.db);
    this.authAccountPort = deps.authAccountPort;
    this.systemConfigService =
      deps.systemConfigService ?? new SystemConfigService(deps.db ? { db: deps.db } : {});
    this.entityDisplayCacheService = deps.entityDisplayCacheService;
    this.m4NotificationPort = deps.m4NotificationPort;
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  private assertPermanentSuperAdmin(actor: SettlementActorContext): void {
    if (actor.role !== 'ADMIN' || !actor.isPermanentSuperAdmin) {
      throw new ApiError(
        'Only the permanent primary super administrator can perform this action',
        403,
        'PERMANENT_SUPER_ADMIN_ONLY'
      );
    }
  }

  async generateWeeklyDrafts(referenceDate?: Date): Promise<WeeklyTransferGenerationResult> {
    const { weekStartDate, weekEndDate } = getPreviousIsoWeekBounds(referenceDate);
    const createdOrders: TransferOrderRecord[] = [];
    const skippedHolders: string[] = [];

    await this.runTx(async (client) => {
      const permanentAdmin = await this.adminAccountMapper.findPermanentPrimaryActive(client);
      const permanentAdminAccountId = permanentAdmin?.accountId ?? null;

      const candidates = await this.timeslotMapper.findCompletedUnpackedForTransfer(
        weekStartDate,
        weekEndDate,
        client
      );
      if (candidates.length === 0) {
        return;
      }

      const lockedByHolder = new Map<string, TimeslotRecord[]>();
      for (const candidate of candidates) {
        const locked = await this.timeslotMapper.lockTimeslotForSettlement(candidate.id, client);
        if (!locked || locked.status !== 'COMPLETED') {
          continue;
        }
        const existingBinding = await this.transferOrderItemMapper.findActiveByTimeslotId(
          locked.id,
          client
        );
        if (existingBinding) {
          continue;
        }
        const list = lockedByHolder.get(locked.holderAccountId) ?? [];
        list.push(locked);
        lockedByHolder.set(locked.holderAccountId, list);
      }

      const dueAt = new Date((referenceDate ?? new Date()).getTime() + 48 * 60 * 60 * 1000);

      for (const [holderAccountId, slots] of lockedByHolder.entries()) {
        const monitor = await this.monitorProfileMapper.findByAccountId(holderAccountId, client);
        if (monitor && monitor.status === 'HANDOVER_FROZEN') {
          const activeResignOrder = await this.transferOrderMapper.findActiveResignationByHolder(
            holderAccountId,
            client
          );
          if (activeResignOrder) {
            skippedHolders.push(holderAccountId);
            continue;
          }
        }

        const existingWeekly = await this.transferOrderMapper.findActiveDraftByHolderAndWeek(
          holderAccountId,
          weekStartDate,
          'WEEKLY',
          client
        );
        if (existingWeekly) {
          skippedHolders.push(holderAccountId);
          continue;
        }

        let totalPoints = 0;
        let prePooledPoints = 0;
        let cashDuePoints = 0;
        const itemInputs: Omit<CreateTransferOrderItemDbInput, 'transferOrderId'>[] = [];

        for (const ts of slots) {
          if (ts.totalPoints <= 0) {
            continue;
          }
          const isPrePooled =
            Boolean(ts.handoverTransferOrderId) ||
            (permanentAdminAccountId !== null && ts.holderAccountId === permanentAdminAccountId);
          const poolSourceTag: PoolSourceTag = isPrePooled
            ? 'PRE_POOLED_RECONCILE'
            : 'MONITOR_COLLECTED_DUE';

          totalPoints += ts.totalPoints;
          if (isPrePooled) {
            prePooledPoints += ts.totalPoints;
          } else {
            cashDuePoints += ts.totalPoints;
          }

          itemInputs.push({
            timeslotId: ts.id,
            poolSourceTag,
            sourceRefNo:
              ts.handoverTransferOrderId ?? (isPrePooled ? `ORD-${ts.orderId}` : null),
            slotKind: ts.slotKind,
            studentProfileId: ts.studentProfileId ?? null,
            classId: ts.classId ?? null,
            teacherId: ts.currentTeacherId ?? null,
            lessonDate: ts.lessonDate ?? null,
            pointsSnapshot: ts.totalPoints,
          });
        }

        if (totalPoints <= 0 || itemInputs.length === 0) {
          skippedHolders.push(holderAccountId);
          continue;
        }

        const orderId = generateShortUuid();
        const orderNo = `TR-${weekStartDate.replace(/-/g, '')}-${orderId.slice(0, 6).toUpperCase()}`;
        const order = await this.transferOrderMapper.create(
          {
            id: orderId,
            orderNo,
            orderType: 'WEEKLY',
            holderAccountId,
            weekStartDate,
            weekEndDate,
            status: 'DRAFT_PENDING_PAY',
            totalPoints,
            prePooledPoints,
            cashDuePoints,
            totalSlotCount: itemInputs.length,
            dueAt,
          },
          client
        );

        await this.transferOrderItemMapper.bulkInsert(
          itemInputs.map((item) => ({
            ...item,
            transferOrderId: order.id,
          })),
          client
        );

        await this.entityStateLogMapper.append(
          {
            entityType: 'TRANSFER_ORDER',
            entityId: order.id,
            fromStatus: null,
            toStatus: 'DRAFT_PENDING_PAY',
            actorAccountId: null,
            reason: 'WEEKLY_TRANSFER_DRAFT_GENERATED',
            contextJson: {
              weekStartDate,
              weekEndDate,
              totalPoints,
              prePooledPoints,
              cashDuePoints,
            },
          },
          client
        );

        createdOrders.push(order);
      }
    });

    return {
      weekStartDate,
      weekEndDate,
      createdOrders,
      skippedHolders,
    };
  }

  async listTransferOrders(
    filter: ListTransferOrdersFilter,
    actor: SettlementActorContext
  ): Promise<TransferOrderRecord[]> {
    if (actor.role === 'TEACHER') {
      throw new ApiError('Teachers cannot access transfer orders', 403, 'FORBIDDEN');
    }
    const effectiveFilter: ListTransferOrdersFilter =
      actor.role === 'MONITOR'
        ? { ...filter, holderAccountId: actor.accountId }
        : filter;
    return this.transferOrderMapper.list(effectiveFilter);
  }

  async getTransferOrderDetail(
    transferOrderId: string,
    actor: SettlementActorContext
  ): Promise<TransferOrderDetailResult> {
    if (actor.role === 'TEACHER') {
      throw new ApiError('Teachers cannot access transfer orders', 403, 'FORBIDDEN');
    }
    const order = await this.transferOrderMapper.findById(transferOrderId);
    if (!order) {
      throw new ApiError('Transfer order not found', 404, 'TRANSFER_ORDER_NOT_FOUND');
    }
    if (actor.role === 'MONITOR' && order.holderAccountId !== actor.accountId) {
      throw new ApiError('Forbidden', 403, 'FORBIDDEN');
    }
    const includeInactive =
      order.orderType === 'RESIGNATION_HANDOVER' || order.status === 'VOIDED';
    const items = await this.transferOrderItemMapper.listDetailedByOrderId(
      order.id,
      includeInactive
    );

    const parentAccountIds = Array.from(
      new Set(
        items
          .map((item) => item.parentAccountId)
          .filter((value): value is string => Boolean(value))
      )
    );
    const studentIds = Array.from(
      new Set(
        items
          .flatMap((item) => [
            item.originalStudentProfileId ?? item.studentProfileId,
            item.actualStudentProfileId ?? item.originalStudentProfileId ?? item.studentProfileId,
          ])
          .filter((value): value is string => Boolean(value))
      )
    );
    const teacherIds = Array.from(
      new Set(
        items
          .map((item) => item.originalTeacherId)
          .filter((value): value is string => Boolean(value))
      )
    );

    const [parentNames, studentDisplayMap, teacherDisplayMap] = await Promise.all([
      (async () => {
        if (!this.authAccountPort || parentAccountIds.length === 0) {
          return new Map<string, string>();
        }
        const accounts = await this.authAccountPort.findByIds(parentAccountIds);
        return new Map(
          Array.from(accounts.entries()).map(([accountId, account]) => [
            accountId,
            account.nickname ?? accountId,
          ])
        );
      })(),
      this.entityDisplayCacheService && studentIds.length > 0
        ? this.entityDisplayCacheService.getStudentDisplayByIds(studentIds)
        : Promise.resolve(new Map<string, StudentDisplayProjection>()),
      this.entityDisplayCacheService && teacherIds.length > 0
        ? this.entityDisplayCacheService.getTeacherDisplayByIds(teacherIds)
        : Promise.resolve(new Map<string, TeacherDisplayProjection>()),
    ]);

    const detailedItems: TransferOrderItemDetailRecord[] = items.map(
      ({
        parentAccountId,
        originalStudentProfileId,
        actualStudentProfileId,
        originalTeacherId,
        ...item
      }) => {
        const effectiveOrigStudentId = originalStudentProfileId ?? item.studentProfileId ?? null;
        const effectiveActStudentId = actualStudentProfileId ?? effectiveOrigStudentId;
        const studentCanonicalName =
          (effectiveOrigStudentId
            ? studentDisplayMap.get(effectiveOrigStudentId)?.canonicalEnglishName
            : undefined) ??
          item.studentCanonicalName ??
          '';
        const actualStudentCanonicalName =
          (effectiveActStudentId
            ? studentDisplayMap.get(effectiveActStudentId)?.canonicalEnglishName
            : undefined) ??
          (item.actualStudentCanonicalName || studentCanonicalName);
        const originalTeacherName =
          (originalTeacherId
            ? teacherDisplayMap.get(originalTeacherId)?.displayName
            : undefined) ??
          item.originalTeacherName ??
          null;

        return {
          ...item,
          studentCanonicalName,
          actualStudentCanonicalName,
          originalTeacherName,
          payingParentName:
            (parentAccountId ? parentNames.get(parentAccountId) : undefined) ??
            parentAccountId ??
            '',
        };
      }
    );

    let approvedByName: string | null = null;
    if (order.approvedBy) {
      const admin = await this.adminAccountMapper.findByAccountId(order.approvedBy);
      approvedByName = admin?.displayName ?? order.approvedBy;
    }

    const corporateBankInfo = await this.systemConfigService.getCorporateBankInfo();

    return {
      order,
      items: detailedItems,
      approvedByName,
      corporateBankInfo,
    };
  }

  /**
   * Aggregates the forthcoming resignation handover pack for admin review before creation.
   */
  async getResignationHandoverPreview(
    monitorAccountId: string,
    actor: SettlementActorContext
  ): Promise<ResignationHandoverPreviewDto> {
    if (actor.role !== 'ADMIN') {
      throw new ApiError('Forbidden', 403, 'FORBIDDEN');
    }
    return this.runTx(async (client) => {
      const monitor = await this.monitorProfileMapper.findByAccountId(monitorAccountId, client);
      if (!monitor) {
        throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
      }

      const packableSlots = await this.timeslotMapper.findResignationPackableByHolder(
        monitor.accountId,
        client
      );

      let unscheduledCount = 0;
      let unscheduledPoints = 0;
      let scheduledCount = 0;
      let scheduledPoints = 0;
      let completedUnpackedCount = 0;
      let completedUnpackedPoints = 0;
      for (const slot of packableSlots) {
        if (slot.status === 'UNSCHEDULED') {
          unscheduledCount += 1;
          unscheduledPoints += slot.totalPoints;
        } else if (slot.status === 'SCHEDULED') {
          scheduledCount += 1;
          scheduledPoints += slot.totalPoints;
        } else if (slot.status === 'COMPLETED') {
          completedUnpackedCount += 1;
          completedUnpackedPoints += slot.totalPoints;
        }
      }

      const [blockingPendingTransferCount, blockingPendingOrderCount] = await Promise.all([
        this.transferOrderMapper.countPendingConfirmByHolder(monitor.accountId, client),
        this.courseOrderMapper.countPendingByHolder(monitor.accountId, client),
      ]);

      return {
        unscheduledCount,
        unscheduledPoints,
        scheduledCount,
        scheduledPoints,
        completedUnpackedCount,
        completedUnpackedPoints,
        blockingPendingTransferCount,
        blockingPendingOrderCount,
      };
    });
  }

  async submitProof(
    transferOrderId: string,
    input: SubmitTransferProofInput,
    actor: SettlementActorContext,
    traceId?: string
  ): Promise<TransferOrderRecord> {
    const parsed = SubmitTransferProofSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const data = parsed.data;

    if (actor.role === 'TEACHER') {
      throw new ApiError('Forbidden', 403, 'FORBIDDEN');
    }

    let preparedNotification: PreparedDispatchHandle | null = null;

    const updated = await this.runTx(async (client) => {
      const order = await this.transferOrderMapper.findByIdForUpdate(transferOrderId, client);
      if (!order) {
        throw new ApiError('Transfer order not found', 404, 'TRANSFER_ORDER_NOT_FOUND');
      }
      if (order.status !== 'DRAFT_PENDING_PAY') {
        throw new ApiError(
          'Only DRAFT_PENDING_PAY transfer orders can submit proof',
          409,
          'INVALID_TRANSFER_ORDER_STATE'
        );
      }

      const isHolder = actor.accountId === order.holderAccountId;
      let isProxyAdmin = false;
      if (!isHolder) {
        if (actor.role !== 'ADMIN') {
          throw new ApiError('Forbidden', 403, 'FORBIDDEN');
        }
        if (order.orderType !== 'RESIGNATION_HANDOVER') {
          throw new ApiError(
            'Proxy proof submission is only allowed for resignation handover orders',
            403,
            'PROXY_SUBMIT_ONLY_RESIGNATION'
          );
        }
        const trimmedNote = data.proxyNote?.trim() ?? '';
        if (trimmedNote.length === 0 || trimmedNote.length > 200) {
          throw new ApiError(
            'Proxy submission requires a non-empty proxyNote (1-200 characters)',
            400,
            'PROXY_NOTE_REQUIRED'
          );
        }
        isProxyAdmin = true;
      }

      const proofKeys = data.proofFileKeys ?? [];
      if (order.cashDuePoints > 0 && proofKeys.length === 0) {
        throw new ApiError(
          'Transfer proof is required when cash due points > 0',
          400,
          'TRANSFER_PROOF_REQUIRED'
        );
      }

      const next = await this.transferOrderMapper.submitProof(
        order.id,
        {
          proofFileKeys: proofKeys,
          proxySubmittedBy: isProxyAdmin ? actor.accountId : null,
          proxyNote: data.proxyNote ?? null,
        },
        client
      );
      if (!next) {
        throw new ApiError(
          'Transfer order state changed concurrently',
          409,
          'INVALID_TRANSFER_ORDER_STATE'
        );
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'TRANSFER_ORDER',
          entityId: order.id,
          fromStatus: 'DRAFT_PENDING_PAY',
          toStatus: 'PENDING_CONFIRM',
          actorAccountId: actor.accountId,
          reason: data.proxyNote ?? 'PROOF_SUBMITTED',
          traceId: traceId ?? null,
        },
        client
      );

      if (isProxyAdmin && this.m4NotificationPort?.isReady()) {
        const permanentAdmin = await this.adminAccountMapper.findPermanentPrimaryActive(client);
        if (permanentAdmin) {
          let holderDisplayName: string | undefined;
          try {
            const holderMonitor = await this.monitorProfileMapper.findByAccountId(
              order.holderAccountId,
              client
            );
            if (holderMonitor?.id && this.entityDisplayCacheService) {
              const cached = (
                await this.entityDisplayCacheService.getMonitorDisplayByIds([holderMonitor.id])
              ).get(holderMonitor.id);
              holderDisplayName = cached?.displayName;
            }
            if (!holderDisplayName) {
              holderDisplayName = holderMonitor?.displayName;
            }
          } catch {
            holderDisplayName = undefined;
          }
          const isoWeekCode = order.weekStartDate
            ? getIsoWeekBoundsForDate(order.weekStartDate).isoWeekCode
            : '';
          const rendered = renderNotificationTemplate({
            templateKey: 'M5A_TRANSFER_PROXY_SUBMITTED',
            businessView: 'ADMIN',
            isGroupClass: false,
            payload: {
              orderNo: order.orderNo,
              isoWeekCode,
              holderDisplayName,
              proxyAdminName: actor.displayName ?? actor.accountId,
              price:
                typeof order.totalPoints === 'number' || typeof order.cashDuePoints === 'number'
                  ? {
                      totalPoints: order.totalPoints,
                      cashDuePoints: order.cashDuePoints,
                      isFullyPrePooled: order.cashDuePoints === 0,
                    }
                  : undefined,
            },
          });
          preparedNotification = await this.m4NotificationPort.enqueueInTx(client, [
            {
              recipientAccountId: permanentAdmin.accountId,
              businessView: 'ADMIN',
              controlledTag: 'TRANSFER_URGENT',
              cardSurface: 'WARNING_YELLOW',
              titleZh: rendered.titleZh,
              titleEn: rendered.titleEn,
              summaryZh: rendered.summaryZh,
              summaryEn: rendered.summaryEn,
              bodyZh: rendered.bodyZh,
              bodyEn: rendered.bodyEn,
              actionLabelZh: rendered.actionLabelZh,
              actionLabelEn: rendered.actionLabelEn,
              targetEntityType: 'TRANSFER_ORDER',
              targetEntityId: order.id,
              dedupKey: `TRANSFER_PROXY:${order.id}:${Date.now()}`,
              sendEmail: false,
            },
          ]);
        }
      }

      return next;
    });

    if (preparedNotification && this.m4NotificationPort) {
      await this.m4NotificationPort.flushPostCommit(preparedNotification);
    }

    return updated;
  }

  async directReconcile(
    transferOrderId: string,
    actor: SettlementActorContext,
    traceId?: string
  ): Promise<TransferOrderRecord> {
    this.assertPermanentSuperAdmin(actor);

    return this.runTx(async (client) => {
      const order = await this.transferOrderMapper.findByIdForUpdate(transferOrderId, client);
      if (!order) {
        throw new ApiError('Transfer order not found', 404, 'TRANSFER_ORDER_NOT_FOUND');
      }
      if (order.status !== 'DRAFT_PENDING_PAY') {
        throw new ApiError(
          'Only DRAFT_PENDING_PAY transfer orders can be direct-reconciled',
          409,
          'INVALID_TRANSFER_ORDER_STATE'
        );
      }
      if (order.cashDuePoints > 0) {
        throw new ApiError(
          'Direct reconcile is only allowed when cash due points is zero',
          409,
          'TRANSFER_PROOF_REQUIRED'
        );
      }

      const updated = await this.transferOrderMapper.markCompletedDeposited(
        order.id,
        actor.accountId,
        ['DRAFT_PENDING_PAY'],
        client
      );
      if (!updated) {
        throw new ApiError(
          'Transfer order state changed concurrently',
          409,
          'INVALID_TRANSFER_ORDER_STATE'
        );
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'TRANSFER_ORDER',
          entityId: order.id,
          fromStatus: 'DRAFT_PENDING_PAY',
          toStatus: 'COMPLETED_DEPOSITED',
          actorAccountId: actor.accountId,
          reason: 'DIRECT_RECONCILE_PRE_POOLED',
          traceId: traceId ?? null,
        },
        client
      );

      return updated;
    });
  }

  async approveTransferOrder(
    transferOrderId: string,
    actor: SettlementActorContext,
    traceId?: string
  ): Promise<TransferOrderRecord> {
    this.assertPermanentSuperAdmin(actor);

    return this.runTx(async (client) => {
      const order = await this.transferOrderMapper.findByIdForUpdate(transferOrderId, client);
      if (!order) {
        throw new ApiError('Transfer order not found', 404, 'TRANSFER_ORDER_NOT_FOUND');
      }
      if (order.status !== 'PENDING_CONFIRM') {
        throw new ApiError(
          'Only PENDING_CONFIRM transfer orders can be approved',
          409,
          'INVALID_TRANSFER_ORDER_STATE'
        );
      }

      const updated = await this.transferOrderMapper.markCompletedDeposited(
        order.id,
        actor.accountId,
        ['PENDING_CONFIRM'],
        client
      );
      if (!updated) {
        throw new ApiError(
          'Transfer order state changed concurrently',
          409,
          'INVALID_TRANSFER_ORDER_STATE'
        );
      }

      if (order.orderType === 'RESIGNATION_HANDOVER') {
        const permanentAdmin = await this.adminAccountMapper.findPermanentPrimaryActive(client);
        const targetHolderAccountId = permanentAdmin?.accountId ?? actor.accountId;
        const activeItems = await this.transferOrderItemMapper.listActiveByOrderId(
          order.id,
          client
        );
        const timeslotIds = activeItems.map((item) => item.timeslotId);
        let nonCompletedTsIds = timeslotIds;
        if (timeslotIds.length > 0 && typeof this.timeslotMapper.findByIds === 'function') {
          const slots = await this.timeslotMapper.findByIds(timeslotIds, client);
          nonCompletedTsIds = slots
            .filter((slot) => slot.status === 'UNSCHEDULED' || slot.status === 'SCHEDULED')
            .map((slot) => slot.id);
        }
        if (nonCompletedTsIds.length > 0) {
          await this.timeslotMapper.rebindHolderAndHandoverOrder(
            nonCompletedTsIds,
            targetHolderAccountId,
            order.id,
            client
          );
          if (typeof this.transferOrderItemMapper.softReleaseByOrderAndTimeslotIds === 'function') {
            await this.transferOrderItemMapper.softReleaseByOrderAndTimeslotIds(
              order.id,
              nonCompletedTsIds,
              'HANDOVER_REBOUND',
              client
            );
          }
        }
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'TRANSFER_ORDER',
          entityId: order.id,
          fromStatus: 'PENDING_CONFIRM',
          toStatus: 'COMPLETED_DEPOSITED',
          actorAccountId: actor.accountId,
          reason: 'APPROVED_DEPOSITED',
          traceId: traceId ?? null,
        },
        client
      );

      return updated;
    });
  }

  async rejectTransferOrder(
    transferOrderId: string,
    input: RejectTransferOrderInput,
    actor: SettlementActorContext,
    traceId?: string
  ): Promise<TransferOrderRecord> {
    this.assertPermanentSuperAdmin(actor);

    const parsed = RejectTransferOrderSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const data = parsed.data;

    let preparedNotification: PreparedDispatchHandle | null = null;

    const updated = await this.runTx(async (client) => {
      const order = await this.transferOrderMapper.findByIdForUpdate(transferOrderId, client);
      if (!order) {
        throw new ApiError('Transfer order not found', 404, 'TRANSFER_ORDER_NOT_FOUND');
      }
      if (order.status !== 'PENDING_CONFIRM') {
        throw new ApiError(
          'Only PENDING_CONFIRM transfer orders can be rejected',
          409,
          'INVALID_TRANSFER_ORDER_STATE'
        );
      }

      const next = await this.transferOrderMapper.rejectToDraft(order.id, data.reason, client);
      if (!next) {
        throw new ApiError(
          'Transfer order state changed concurrently',
          409,
          'INVALID_TRANSFER_ORDER_STATE'
        );
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'TRANSFER_ORDER',
          entityId: order.id,
          fromStatus: 'PENDING_CONFIRM',
          toStatus: 'DRAFT_PENDING_PAY',
          actorAccountId: actor.accountId,
          reason: data.reason,
          traceId: traceId ?? null,
        },
        client
      );

      if (this.m4NotificationPort?.isReady()) {
        const isoWeekCode = order.weekStartDate
          ? getIsoWeekBoundsForDate(order.weekStartDate).isoWeekCode
          : '';
        const rendered = renderNotificationTemplate({
          templateKey: 'M5A_TRANSFER_REJECTED',
          businessView: 'MONITOR',
          isGroupClass: false,
          payload: {
            orderNo: order.orderNo,
            isoWeekCode,
            price:
              typeof order.totalPoints === 'number' || typeof order.cashDuePoints === 'number'
                ? {
                    totalPoints: order.totalPoints,
                    cashDuePoints: order.cashDuePoints,
                    isFullyPrePooled: order.cashDuePoints === 0,
                  }
                : undefined,
            rejectReason: data.reason,
          },
        });
        preparedNotification = await this.m4NotificationPort.enqueueInTx(client, [
          {
            recipientAccountId: order.holderAccountId,
            businessView: 'MONITOR',
            controlledTag: 'TRANSFER_URGENT',
            cardSurface: 'WARNING_YELLOW',
            titleZh: rendered.titleZh,
            titleEn: rendered.titleEn,
            summaryZh: rendered.summaryZh,
            summaryEn: rendered.summaryEn,
            bodyZh: rendered.bodyZh,
            bodyEn: rendered.bodyEn,
            actionLabelZh: rendered.actionLabelZh,
            actionLabelEn: rendered.actionLabelEn,
            targetEntityType: 'TRANSFER_ORDER',
            targetEntityId: order.id,
            dedupKey: `TRANSFER_REJECT:${order.id}:${Date.now()}`,
            sendEmail: false,
          },
        ]);
      }

      return next;
    });

    if (preparedNotification && this.m4NotificationPort) {
      await this.m4NotificationPort.flushPostCommit(preparedNotification);
    }

    return updated;
  }

  async voidDraft(
    transferOrderId: string,
    input: VoidTransferOrderInput,
    actor: SettlementActorContext,
    traceId?: string
  ): Promise<TransferOrderRecord> {
    if (actor.role === 'TEACHER') {
      throw new ApiError('Forbidden', 403, 'FORBIDDEN');
    }
    const parsed = VoidTransferOrderSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const data = parsed.data;

    return this.runTx(async (client) => {
      const order = await this.transferOrderMapper.findByIdForUpdate(transferOrderId, client);
      if (!order) {
        throw new ApiError('Transfer order not found', 404, 'TRANSFER_ORDER_NOT_FOUND');
      }
      if (actor.role === 'MONITOR' && order.holderAccountId !== actor.accountId) {
        throw new ApiError('Forbidden', 403, 'FORBIDDEN');
      }
      if (order.status !== 'DRAFT_PENDING_PAY') {
        throw new ApiError(
          'Only DRAFT_PENDING_PAY transfer orders can be voided',
          409,
          'INVALID_TRANSFER_ORDER_STATE'
        );
      }

      const voided = await this.transferOrderMapper.markVoided(order.id, data.reason, client);
      if (!voided) {
        throw new ApiError(
          'Transfer order state changed concurrently',
          409,
          'INVALID_TRANSFER_ORDER_STATE'
        );
      }

      await this.transferOrderItemMapper.softReleaseByOrderId(order.id, 'DRAFT_VOIDED', client);

      await this.entityStateLogMapper.append(
        {
          entityType: 'TRANSFER_ORDER',
          entityId: order.id,
          fromStatus: 'DRAFT_PENDING_PAY',
          toStatus: 'VOIDED',
          actorAccountId: actor.accountId,
          reason: data.reason,
          traceId: traceId ?? null,
        },
        client
      );

      return voided;
    });
  }

  async createResignationHandover(
    input: CreateResignationHandoverInput,
    actor: SettlementActorContext,
    traceId?: string
  ): Promise<TransferOrderRecord> {
    if (actor.role === 'TEACHER') {
      throw new ApiError('Forbidden', 403, 'FORBIDDEN');
    }
    const parsed = CreateResignationHandoverSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const data = parsed.data;

    return this.runTx(async (client) => {
      const monitor = await this.monitorProfileMapper.findByIdForUpdate(data.monitorId, client);
      if (!monitor) {
        throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
      }
      if (actor.role === 'MONITOR' && actor.accountId !== monitor.accountId) {
        throw new ApiError('Forbidden', 403, 'FORBIDDEN');
      }

      const hasPending = await this.transferOrderMapper.hasPendingConfirmByHolder(
        monitor.accountId,
        client
      );
      if (hasPending) {
        throw new ApiError(
          'Cannot create resignation handover while a transfer order is pending confirmation',
          409,
          'RESIGNATION_PENDING_ORDER_EXISTS'
        );
      }

      const pendingCourseOrders = await this.courseOrderMapper.countPendingByHolder(
        monitor.accountId,
        client
      );
      if (pendingCourseOrders > 0) {
        throw new ApiError(
          'Cannot create resignation handover while a course order is pending confirmation',
          409,
          'RESIGNATION_PENDING_COURSE_ORDER'
        );
      }

      const hasActiveRenewalHold = await this.teacherSlotOccupancyMapper.hasHoldsByHolderAccount(
        monitor.accountId,
        client
      );
      if (hasActiveRenewalHold) {
        throw new ApiError(
          'Cannot create resignation handover while an active renewal hold exists',
          409,
          'RESIGNATION_ACTIVE_RENEWAL_HOLD'
        );
      }

      const existingDrafts = await this.transferOrderMapper.listActiveDraftsByHolder(
        monitor.accountId,
        client
      );
      for (const draft of existingDrafts) {
        await this.transferOrderMapper.markVoided(draft.id, 'RESIGNATION_REPACK', client);
        await this.transferOrderItemMapper.softReleaseByOrderId(
          draft.id,
          'RESIGNATION_REPACK',
          client
        );
      }

      const packableSlots = await this.timeslotMapper.findResignationPackableByHolder(
        monitor.accountId,
        client
      );

      const lockedSlots: TimeslotRecord[] = [];
      for (const slot of packableSlots) {
        const locked = await this.timeslotMapper.lockTimeslotForSettlement(slot.id, client);
        if (locked && locked.holderAccountId === monitor.accountId) {
          lockedSlots.push(locked);
        }
      }

      let totalPoints = 0;
      const itemInputs: Omit<CreateTransferOrderItemDbInput, 'transferOrderId'>[] = [];
      for (const ts of lockedSlots) {
        if (ts.totalPoints <= 0) {
          continue;
        }
        totalPoints += ts.totalPoints;
        itemInputs.push({
          timeslotId: ts.id,
          poolSourceTag: 'MONITOR_COLLECTED_DUE',
          sourceRefNo: null,
          slotKind: ts.slotKind,
          studentProfileId: ts.studentProfileId ?? null,
          classId: ts.classId ?? null,
          teacherId: ts.currentTeacherId ?? null,
          lessonDate: ts.lessonDate ?? null,
          pointsSnapshot: ts.totalPoints,
        });
      }

      const orderId = generateShortUuid();
      const orderNo = `RH-${orderId.slice(0, 8).toUpperCase()}`;
      const order = await this.transferOrderMapper.create(
        {
          id: orderId,
          orderNo,
          orderType: 'RESIGNATION_HANDOVER',
          holderAccountId: monitor.accountId,
          weekStartDate: null,
          weekEndDate: null,
          status: 'DRAFT_PENDING_PAY',
          totalPoints,
          prePooledPoints: 0,
          cashDuePoints: totalPoints,
          totalSlotCount: itemInputs.length,
          dueAt: null,
        },
        client
      );

      if (itemInputs.length > 0) {
        await this.transferOrderItemMapper.bulkInsert(
          itemInputs.map((item) => ({
            ...item,
            transferOrderId: order.id,
          })),
          client
        );
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'TRANSFER_ORDER',
          entityId: order.id,
          fromStatus: null,
          toStatus: 'DRAFT_PENDING_PAY',
          actorAccountId: actor.accountId,
          reason: 'RESIGNATION_HANDOVER_CREATED',
          contextJson: {
            monitorId: monitor.id,
            totalPoints,
            totalSlotCount: itemInputs.length,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return order;
    });
  }
}
