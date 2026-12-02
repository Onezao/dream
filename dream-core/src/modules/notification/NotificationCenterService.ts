/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import { NotificationMapper } from '../../db/NotificationMapper.js';
import { assertControlledTag } from './ControlledTagRegistry.js';
import {
  type BusinessView,
  type EmailTaskDispatcherPort,
  type M4NotificationPort,
  type MarkAllReadInput,
  type MarkAllReadResult,
  MarkAllReadSchema,
  type NotificationDispatchItem,
  type NotificationInboxItem,
  type NotificationInboxQueryInput,
  NotificationInboxQuerySchema,
  type NotificationInboxResult,
  type NotificationRecord,
  type PreparedDispatchHandle,
  type PurgeExpiredResult,
  type ResolveActionResult,
  type SseSignalDispatcherPort,
  type TargetEntityResolutionPort,
} from './notification.types.js';

export interface NotificationCenterServiceDeps {
  notificationMapper?: NotificationMapper;
  sseDispatcher?: SseSignalDispatcherPort;
  emailDispatcher?: EmailTaskDispatcherPort;
  targetResolver?: TargetEntityResolutionPort;
}

const BUSINESS_VIEW_REQUIRED_ROLE: Record<BusinessView, string> = {
  PARENT: 'parent',
  TEACHER: 'teacher',
  MONITOR: 'monitor',
  GROUP_MASTER: 'monitor',
  ADMIN: 'admin',
};

const HTML_TABLE_REGEX = /<\s*table\b/i;

/**
 * Computes lowercase 64-char SHA-256 hex digest for 60s content deduplication.
 */
export function computeNotificationContentHash(bodyZh: string, bodyEn: string): string {
  return crypto.createHash('sha256').update(`${bodyZh}|${bodyEn}`, 'utf8').digest('hex');
}

/**
 * Validates that an explicit `dedupKey` contains `{EVENT_TYPE}:{ENTITY_ID}:{MONOTONIC_ANCHOR}`
 * (at least 3 non-empty colon-separated segments).
 */
export function assertValidDedupKey(dedupKey: string): void {
  const segments = dedupKey.split(':');
  if (segments.length < 3 || segments.some((segment) => segment.trim().length === 0)) {
    throw new ApiError(
      'dedupKey must follow {EVENT_TYPE}:{ENTITY_ID}:{MONOTONIC_ANCHOR} format',
      400,
      'INVALID_DEDUP_KEY'
    );
  }
}

/**
 * Orders bilingual paragraphs by `businessView`:
 * `TEACHER` places English first (`[bodyEn, bodyZh]`); all other views place Chinese first (`[bodyZh, bodyEn]`).
 */
export function orderBilingualParagraphs(
  businessView: BusinessView,
  bodyZh: string,
  bodyEn: string
): { primaryLanguage: 'en' | 'zh'; orderedParagraphs: [string, string] } {
  if (businessView === 'TEACHER') {
    return {
      primaryLanguage: 'en',
      orderedParagraphs: [bodyEn, bodyZh],
    };
  }
  return {
    primaryLanguage: 'zh',
    orderedParagraphs: [bodyZh, bodyEn],
  };
}

function toInboxItem(record: NotificationRecord): NotificationInboxItem {
  const { primaryLanguage, orderedParagraphs } = orderBilingualParagraphs(
    record.businessView,
    record.bodyZh,
    record.bodyEn
  );
  return {
    ...record,
    primaryLanguage,
    orderedParagraphs,
  };
}

/**
 * M4 Notification Center domain service implementing `M4NotificationPort`
 * along with inbox query, read-state transitions, action resolution, and retention cleanup.
 */
export class NotificationCenterService implements M4NotificationPort {
  private readonly notificationMapper: NotificationMapper;
  private readonly sseDispatcher?: SseSignalDispatcherPort;
  private readonly emailDispatcher?: EmailTaskDispatcherPort;
  private readonly targetResolver?: TargetEntityResolutionPort;

  constructor(deps: NotificationCenterServiceDeps = {}) {
    this.notificationMapper = deps.notificationMapper ?? new NotificationMapper();
    this.sseDispatcher = deps.sseDispatcher;
    this.emailDispatcher = deps.emailDispatcher;
    this.targetResolver = deps.targetResolver;
  }

  isReady(): boolean {
    return true;
  }

  /**
   * Enqueues notification records inside an active business transaction (`dispatch_state = 'PENDING_DISPATCH'`).
   * Enforces controlled tag validation, monotonic `dedupKey` format, and 60s content-hash deduplication.
   */
  async enqueueInTx(
    client: PoolClient,
    items: NotificationDispatchItem[]
  ): Promise<PreparedDispatchHandle> {
    if (items.length === 0) {
      return {
        notificationIds: [],
        recipientAccountIds: [],
        emailPayloads: [],
        flushed: false,
      };
    }

    const notificationIds: string[] = [];
    const recipientAccountIdSet = new Set<string>();
    const emailPayloads: Array<{ notificationId: string; recipientAccountId: string }> = [];

    for (const item of items) {
      const controlledTag = assertControlledTag(item.controlledTag);

      if (HTML_TABLE_REGEX.test(item.bodyZh) || HTML_TABLE_REGEX.test(item.bodyEn)) {
        throw new ApiError(
          'Notification body must not contain HTML table elements',
          400,
          'INVALID_NOTIFICATION_BODY'
        );
      }

      if (item.dedupKey !== undefined) {
        assertValidDedupKey(item.dedupKey);
      }

      const contentHash = computeNotificationContentHash(item.bodyZh, item.bodyEn);

      if (!item.dedupKey) {
        const isDuplicate = await this.notificationMapper.hasRecentContentHash(
          {
            recipientAccountId: item.recipientAccountId,
            businessView: item.businessView,
            controlledTag,
            contentHash,
            windowSeconds: 60,
          },
          client
        );
        if (isDuplicate) {
          continue;
        }
      }

      const inserted = await this.notificationMapper.insertNotificationInTx(
        {
          recipientAccountId: item.recipientAccountId,
          businessView: item.businessView,
          controlledTag,
          cardSurface: item.cardSurface,
          titleZh: item.titleZh,
          titleEn: item.titleEn,
          summaryZh: item.summaryZh,
          summaryEn: item.summaryEn,
          bodyZh: item.bodyZh,
          bodyEn: item.bodyEn,
          actionLabelZh: item.actionLabelZh ?? null,
          actionLabelEn: item.actionLabelEn ?? null,
          actionTargetRoute: item.actionTargetRoute ?? null,
          targetEntityType: item.targetEntityType ?? null,
          targetEntityId: item.targetEntityId ?? null,
          dedupKey: item.dedupKey ?? null,
          contentHash,
          sendEmail: item.sendEmail,
          emailSubjectZh: item.emailSubjectZh ?? null,
          emailSubjectEn: item.emailSubjectEn ?? null,
        },
        client
      );

      if (!inserted) {
        continue;
      }

      notificationIds.push(inserted.id);
      recipientAccountIdSet.add(inserted.recipientAccountId);
      if (item.sendEmail) {
        emailPayloads.push({
          notificationId: inserted.id,
          recipientAccountId: inserted.recipientAccountId,
        });
      }
    }

    return {
      notificationIds,
      recipientAccountIds: Array.from(recipientAccountIdSet),
      emailPayloads,
      flushed: false,
    };
  }

  /**
   * Idempotently dispatches post-commit SSE badge-sync signals and TaskRelay email tasks,
   * then transitions `dispatch_state` to `'DISPATCHED'`.
   */
  async flushPostCommit(handle: PreparedDispatchHandle): Promise<void> {
    if (handle.flushed || handle.notificationIds.length === 0) {
      return;
    }

    const tasks: Promise<void>[] = [];

    if (this.sseDispatcher && handle.recipientAccountIds.length > 0) {
      tasks.push(this.sseDispatcher.dispatchBadgeSync(handle.recipientAccountIds));
    }

    if (this.emailDispatcher && handle.emailPayloads.length > 0) {
      for (const payload of handle.emailPayloads) {
        tasks.push(
          this.emailDispatcher.dispatchNotificationEmail({
            notificationId: payload.notificationId,
            recipientAccountId: payload.recipientAccountId,
            idempotencyKey: `notif-email-${payload.notificationId}`,
          })
        );
      }
    }

    await Promise.all(tasks);
    await this.notificationMapper.markDispatched(handle.notificationIds);
    handle.flushed = true;
  }

  /**
   * Queries the 90-day inbox for `recipientAccountId` with priority ordering
   * (`UNREAD` -> `URGENT_RED` -> `WARNING_YELLOW` -> `NEUTRAL` -> `createdAt DESC`).
   */
  async getInbox(
    recipientAccountId: string,
    rawQuery: Partial<NotificationInboxQueryInput> = {}
  ): Promise<NotificationInboxResult> {
    const parsed = NotificationInboxQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const { filter, page, pageSize } = parsed.data;
    const result = await this.notificationMapper.listInbox({
      recipientAccountId,
      filter,
      page,
      pageSize,
    });

    return {
      items: result.items.map(toInboxItem),
      total: result.total,
      page,
      pageSize,
      unreadCount: result.unreadCount,
      urgentRedUnreadCount: result.urgentRedUnreadCount,
      hasUnreadUrgentRed: result.urgentRedUnreadCount > 0,
    };
  }

  /**
   * Marks a single notification as READ if owned by `recipientAccountId`.
   */
  async markAsRead(id: string, recipientAccountId: string): Promise<NotificationInboxItem> {
    const result = await this.notificationMapper.markAsRead(id, recipientAccountId);
    if (!result) {
      throw new ApiError('Notification not found', 404, 'NOTIFICATION_NOT_FOUND');
    }

    if (result.transitioned && this.sseDispatcher) {
      await this.sseDispatcher.dispatchBadgeSync([recipientAccountId]).catch(() => undefined);
    }

    return toInboxItem(result.record);
  }

  /**
   * Marks a single READ notification back to UNREAD if owned by `recipientAccountId`.
   */
  async markAsUnread(id: string, recipientAccountId: string): Promise<NotificationInboxItem> {
    const result = await this.notificationMapper.markAsUnread(id, recipientAccountId);
    if (!result) {
      throw new ApiError('Notification not found', 404, 'NOTIFICATION_NOT_FOUND');
    }

    if (result.transitioned && this.sseDispatcher) {
      await this.sseDispatcher.dispatchBadgeSync([recipientAccountId]).catch(() => undefined);
    }

    return toInboxItem(result.record);
  }

  /**
   * Marks all UNREAD notifications as READ.
   * Requires `confirmUrgentRed: true` when unread `URGENT_RED` cards exist.
   */
  async markAllAsRead(
    recipientAccountId: string,
    rawInput: MarkAllReadInput = {}
  ): Promise<MarkAllReadResult> {
    const parsed = MarkAllReadSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const summary = await this.notificationMapper.countUnreadSummary(recipientAccountId);
    if (summary.urgentRedUnreadCount > 0 && parsed.data.confirmUrgentRed !== true) {
      throw new ApiError(
        'Confirmation required to mark unread urgent notifications as read',
        409,
        'URGENT_RED_CONFIRM_REQUIRED',
        { urgentRedCount: summary.urgentRedUnreadCount }
      );
    }

    const updatedCount = await this.notificationMapper.markAllAsRead(recipientAccountId);
    if (updatedCount > 0 && this.sseDispatcher) {
      await this.sseDispatcher.dispatchBadgeSync([recipientAccountId]).catch(() => undefined);
    }

    return { updatedCount };
  }

  /**
   * Pre-checks role permission and target entity survival for graceful action-link navigation.
   */
  async resolveAction(
    id: string,
    recipientAccountId: string,
    effectiveRoles: string[]
  ): Promise<ResolveActionResult> {
    const record = await this.notificationMapper.findByIdForRecipient(id, recipientAccountId);
    if (!record) {
      throw new ApiError('Notification not found', 404, 'NOTIFICATION_NOT_FOUND');
    }

    const requiredRole = BUSINESS_VIEW_REQUIRED_ROLE[record.businessView];
    if (!effectiveRoles.includes(requiredRole)) {
      return {
        allowed: false,
        reasonCode: 'NO_PERMISSION',
        messageKey: 'notification.fallback.noPermission',
      };
    }

    if (this.targetResolver) {
      const check = await this.targetResolver.checkTargetAccess({
        notification: record,
        recipientAccountId,
        effectiveRoles,
      });

      if (!check.hasResourcePermission) {
        return {
          allowed: false,
          reasonCode: 'NO_PERMISSION',
          messageKey: 'notification.fallback.noPermission',
        };
      }

      if (!check.entityExists) {
        return {
          allowed: true,
          fallbackRoute: check.fallbackRoute ?? '/calendar',
          fallbackToastKey: 'notification.fallback.targetUpdated',
        };
      }
    }

    return {
      allowed: true,
      route: record.actionTargetRoute ?? '/notifications',
    };
  }

  /**
   * Purges expired notifications in batches:
   * - READ notifications older than 90 days (Asia/Shanghai midnight cutoff)
   * - All notifications older than 180 days (Asia/Shanghai midnight cutoff)
   */
  async purgeExpiredNotifications(batchSize = 2000): Promise<PurgeExpiredResult> {
    let purgedReadCount = 0;
    let purgedExpiredCount = 0;

    while (true) {
      const deleted = await this.notificationMapper.purgeExpiredRead(batchSize);
      purgedReadCount += deleted;
      if (deleted < batchSize) {
        break;
      }
    }

    while (true) {
      const deleted = await this.notificationMapper.purgeExpiredAll(batchSize);
      purgedExpiredCount += deleted;
      if (deleted < batchSize) {
        break;
      }
    }

    return { purgedReadCount, purgedExpiredCount };
  }
}
