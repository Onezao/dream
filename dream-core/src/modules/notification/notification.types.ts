/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { z } from 'zod';
import {
  CONTROLLED_NOTIFICATION_TAGS,
  type ControlledNotificationTag,
} from './ControlledTagRegistry.js';

export const BUSINESS_VIEWS = [
  'PARENT',
  'TEACHER',
  'MONITOR',
  'GROUP_MASTER',
  'ADMIN',
] as const;

export type BusinessView = (typeof BUSINESS_VIEWS)[number];

export const CARD_SURFACES = [
  'URGENT_RED',
  'WARNING_YELLOW',
  'NEUTRAL',
] as const;

export type CardSurface = (typeof CARD_SURFACES)[number];

export type NotificationReadStatus = 'UNREAD' | 'READ';
export type NotificationDispatchState = 'PENDING_DISPATCH' | 'DISPATCHED';

export interface NotificationRow extends QueryResultRow {
  id: string;
  recipient_account_id: string;
  business_view: BusinessView;
  controlled_tag: ControlledNotificationTag;
  card_surface: CardSurface;
  read_status: NotificationReadStatus;
  title_zh: string;
  title_en: string;
  summary_zh: string;
  summary_en: string;
  body_zh: string;
  body_en: string;
  action_label_zh: string | null;
  action_label_en: string | null;
  action_target_route: string | null;
  target_entity_type: string | null;
  target_entity_id: string | null;
  dedup_key: string | null;
  content_hash: string;
  send_email: boolean;
  email_subject_zh: string | null;
  email_subject_en: string | null;
  dispatch_state: NotificationDispatchState;
  dispatched_at: Date | string | null;
  read_state_updated_at: Date | string | null;
  created_at: Date | string;
}

export interface NotificationRecord {
  id: string;
  recipientAccountId: string;
  businessView: BusinessView;
  controlledTag: ControlledNotificationTag;
  cardSurface: CardSurface;
  readStatus: NotificationReadStatus;
  titleZh: string;
  titleEn: string;
  summaryZh: string;
  summaryEn: string;
  bodyZh: string;
  bodyEn: string;
  actionLabelZh: string | null;
  actionLabelEn: string | null;
  actionTargetRoute: string | null;
  targetEntityType: string | null;
  targetEntityId: string | null;
  dedupKey: string | null;
  contentHash: string;
  sendEmail: boolean;
  emailSubjectZh: string | null;
  emailSubjectEn: string | null;
  dispatchState: NotificationDispatchState;
  dispatchedAt: Date | null;
  readStateUpdatedAt: Date | null;
  createdAt: Date;
}

export interface NotificationInboxItem extends NotificationRecord {
  primaryLanguage: 'en' | 'zh';
  orderedParagraphs: [string, string];
}

export interface InsertNotificationDbInput {
  id?: string;
  recipientAccountId: string;
  businessView: BusinessView;
  controlledTag: ControlledNotificationTag;
  cardSurface: CardSurface;
  titleZh: string;
  titleEn: string;
  summaryZh: string;
  summaryEn: string;
  bodyZh: string;
  bodyEn: string;
  actionLabelZh?: string | null;
  actionLabelEn?: string | null;
  actionTargetRoute?: string | null;
  targetEntityType?: string | null;
  targetEntityId?: string | null;
  dedupKey?: string | null;
  contentHash: string;
  sendEmail: boolean;
  emailSubjectZh?: string | null;
  emailSubjectEn?: string | null;
}

/**
 * Short-lived post-commit dispatch handle.
 * Must only be passed to `flushPostCommit` within the same execution context after COMMIT.
 */
export interface PreparedDispatchHandle {
  readonly notificationIds: string[];
  readonly recipientAccountIds: string[];
  readonly emailPayloads: Array<{ notificationId: string; recipientAccountId: string }>;
  flushed: boolean;
}

export interface NotificationDispatchItem {
  recipientAccountId: string;
  businessView: BusinessView;
  controlledTag: ControlledNotificationTag;
  cardSurface: CardSurface;
  titleZh: string;
  titleEn: string;
  summaryZh: string;
  summaryEn: string;
  bodyZh: string;
  bodyEn: string;
  actionLabelZh?: string;
  actionLabelEn?: string;
  actionTargetRoute?: string;
  targetEntityType?: string;
  targetEntityId?: string;
  /** Must follow `{EVENT_TYPE}:{ENTITY_ID}:{MONOTONIC_ANCHOR}` with at least 3 segments */
  dedupKey?: string;
  sendEmail: boolean;
  emailSubjectEn?: string;
  emailSubjectZh?: string;
}

export interface M4NotificationPort {
  isReady(): boolean;
  enqueueInTx(client: PoolClient, items: NotificationDispatchItem[]): Promise<PreparedDispatchHandle>;
  flushPostCommit(handle: PreparedDispatchHandle): Promise<void>;
}

export interface SseSignalDispatcherPort {
  dispatchBadgeSync(recipientAccountIds: string[]): Promise<void>;
}

export interface EmailTaskDispatcherPort {
  dispatchNotificationEmail(payload: {
    notificationId: string;
    recipientAccountId: string;
    idempotencyKey: string;
  }): Promise<void>;
}

export interface TargetEntityResolutionInput {
  notification: NotificationRecord;
  recipientAccountId: string;
  effectiveRoles: string[];
}

export interface TargetEntityResolutionOutput {
  hasResourcePermission: boolean;
  entityExists: boolean;
  fallbackRoute?: string;
}

export interface TargetEntityResolutionPort {
  checkTargetAccess(input: TargetEntityResolutionInput): Promise<TargetEntityResolutionOutput>;
}

export const NotificationInboxQuerySchema = z.object({
  filter: z.enum(['ALL', 'UNREAD']).default('ALL'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(20).default(20),
});
export type NotificationInboxQueryInput = z.infer<typeof NotificationInboxQuerySchema>;

export const MarkAllReadSchema = z.object({
  confirmUrgentRed: z.boolean().optional(),
});
export type MarkAllReadInput = z.infer<typeof MarkAllReadSchema>;

export const NotificationIdParamSchema = z.object({
  id: z.string().trim().min(1).max(12),
});
export type NotificationIdParamInput = z.infer<typeof NotificationIdParamSchema>;

export const NotificationDispatchItemSchema = z.object({
  recipientAccountId: z.string().trim().min(1).max(12),
  businessView: z.enum(BUSINESS_VIEWS),
  controlledTag: z.enum(CONTROLLED_NOTIFICATION_TAGS),
  cardSurface: z.enum(CARD_SURFACES),
  titleZh: z.string().trim().min(1).max(120),
  titleEn: z.string().trim().min(1).max(120),
  summaryZh: z.string().trim().min(1).max(200),
  summaryEn: z.string().trim().min(1).max(200),
  bodyZh: z.string().trim().min(1),
  bodyEn: z.string().trim().min(1),
  actionLabelZh: z.string().trim().max(40).optional(),
  actionLabelEn: z.string().trim().max(40).optional(),
  actionTargetRoute: z.string().trim().max(200).optional(),
  targetEntityType: z.string().trim().max(32).optional(),
  targetEntityId: z.string().trim().max(12).optional(),
  dedupKey: z.string().trim().max(96).optional(),
  sendEmail: z.boolean(),
  emailSubjectEn: z.string().trim().max(160).optional(),
  emailSubjectZh: z.string().trim().max(160).optional(),
});

export interface NotificationInboxResult {
  items: NotificationInboxItem[];
  total: number;
  page: number;
  pageSize: number;
  unreadCount: number;
  urgentRedUnreadCount: number;
  hasUnreadUrgentRed: boolean;
}

export interface MarkAllReadResult {
  updatedCount: number;
}

export type ResolveActionResult =
  | {
      allowed: false;
      reasonCode: 'NO_PERMISSION';
      messageKey: 'notification.fallback.noPermission';
    }
  | {
      allowed: true;
      route: string;
    }
  | {
      allowed: true;
      fallbackRoute: string;
      fallbackToastKey: 'notification.fallback.targetUpdated';
    };

export interface PurgeExpiredResult {
  purgedReadCount: number;
  purgedExpiredCount: number;
}
