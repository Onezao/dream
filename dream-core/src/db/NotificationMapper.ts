/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type { ControlledNotificationTag } from '../modules/notification/ControlledTagRegistry.js';
import type {
  BusinessView,
  InsertNotificationDbInput,
  NotificationRecord,
  NotificationRow,
} from '../modules/notification/notification.types.js';

interface CountSummaryRow extends QueryResultRow {
  unread_count: number;
  urgent_red_unread_count: number;
  filtered_total?: number;
}

interface IdRow extends QueryResultRow {
  id: string;
}

interface ExistsRow extends QueryResultRow {
  exists: boolean;
}

function mapRowToNotificationRecord(row: NotificationRow): NotificationRecord {
  return {
    id: row.id,
    recipientAccountId: row.recipient_account_id,
    businessView: row.business_view,
    controlledTag: row.controlled_tag,
    cardSurface: row.card_surface,
    readStatus: row.read_status,
    titleZh: row.title_zh,
    titleEn: row.title_en,
    summaryZh: row.summary_zh,
    summaryEn: row.summary_en,
    bodyZh: row.body_zh,
    bodyEn: row.body_en,
    actionLabelZh: row.action_label_zh,
    actionLabelEn: row.action_label_en,
    actionTargetRoute: row.action_target_route,
    targetEntityType: row.target_entity_type,
    targetEntityId: row.target_entity_id,
    dedupKey: row.dedup_key,
    contentHash: row.content_hash,
    sendEmail: row.send_email,
    emailSubjectZh: row.email_subject_zh,
    emailSubjectEn: row.email_subject_en,
    dispatchState: row.dispatch_state,
    dispatchedAt: row.dispatched_at ? new Date(row.dispatched_at) : null,
    readStateUpdatedAt: row.read_state_updated_at ? new Date(row.read_state_updated_at) : null,
    createdAt: new Date(row.created_at),
  };
}

/**
 * Single-table mapper for `dream.notifications`.
 */
export class NotificationMapper extends BaseMapper<NotificationRow> {
  protected readonly tableName = 'notifications';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Checks whether an identical contentHash was recently inserted within the sliding window.
   */
  async hasRecentContentHash(
    params: {
      recipientAccountId: string;
      businessView: BusinessView;
      controlledTag: ControlledNotificationTag;
      contentHash: string;
      windowSeconds?: number;
    },
    client: PoolClient
  ): Promise<boolean> {
    const windowSeconds = params.windowSeconds ?? 60;
    const sql = `
      SELECT EXISTS (
        SELECT 1
        FROM ${this.fullTableName}
        WHERE recipient_account_id = $1
          AND business_view = $2
          AND controlled_tag = $3
          AND content_hash = $4
          AND created_at >= NOW() - ($5 * INTERVAL '1 second')
      ) AS exists;
    `;
    const row = await this.executeQuerySingle<ExistsRow>(
      sql,
      [
        params.recipientAccountId,
        params.businessView,
        params.controlledTag,
        params.contentHash,
        windowSeconds,
      ],
      client
    );
    return Boolean(row?.exists);
  }

  /**
   * Inserts a notification in transaction with `ON CONFLICT (recipient_account_id, dedup_key) DO NOTHING`.
   * Returns `null` when skipped due to `dedup_key` conflict.
   */
  async insertNotificationInTx(
    input: InsertNotificationDbInput,
    client: PoolClient
  ): Promise<NotificationRecord | null> {
    const id = input.id || generateShortUuid();
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        recipient_account_id,
        business_view,
        controlled_tag,
        card_surface,
        read_status,
        title_zh,
        title_en,
        summary_zh,
        summary_en,
        body_zh,
        body_en,
        action_label_zh,
        action_label_en,
        action_target_route,
        target_entity_type,
        target_entity_id,
        dedup_key,
        content_hash,
        send_email,
        email_subject_zh,
        email_subject_en,
        dispatch_state,
        created_at
      ) VALUES (
        $1, $2, $3, $4, $5, 'UNREAD',
        $6, $7, $8, $9, $10, $11,
        $12, $13, $14, $15, $16, $17, $18,
        $19, $20, $21, 'PENDING_DISPATCH', NOW()
      )
      ON CONFLICT (recipient_account_id, dedup_key)
      WHERE dedup_key IS NOT NULL
      DO NOTHING
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      input.recipientAccountId,
      input.businessView,
      input.controlledTag,
      input.cardSurface,
      input.titleZh,
      input.titleEn,
      input.summaryZh,
      input.summaryEn,
      input.bodyZh,
      input.bodyEn,
      input.actionLabelZh ?? null,
      input.actionLabelEn ?? null,
      input.actionTargetRoute ?? null,
      input.targetEntityType ?? null,
      input.targetEntityId ?? null,
      input.dedupKey ?? null,
      input.contentHash,
      input.sendEmail,
      input.emailSubjectZh ?? null,
      input.emailSubjectEn ?? null,
    ];

    const row = await this.executeQuerySingle<NotificationRow>(sql, params, client);
    return row ? mapRowToNotificationRecord(row) : null;
  }

  /**
   * Transitions `PENDING_DISPATCH` rows to `DISPATCHED` idempotently.
   */
  async markDispatched(ids: string[], client?: PoolClient): Promise<string[]> {
    if (ids.length === 0) {
      return [];
    }
    const sql = `
      UPDATE ${this.fullTableName}
      SET dispatch_state = 'DISPATCHED',
          dispatched_at = NOW()
      WHERE id = ANY($1::varchar[])
        AND dispatch_state = 'PENDING_DISPATCH'
      RETURNING id;
    `;
    const rows = await this.executeQuery<IdRow>(sql, [ids], client);
    return rows.map((row) => row.id);
  }

  /**
   * Claims stale `PENDING_DISPATCH` notifications older than `minAgeSeconds` for worker reconciliation.
   */
  async claimPendingDispatches(
    minAgeSeconds = 120,
    limit = 100,
    client?: PoolClient
  ): Promise<NotificationRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE dispatch_state = 'PENDING_DISPATCH'
        AND created_at <= NOW() - ($1 * INTERVAL '1 second')
      ORDER BY created_at ASC
      LIMIT $2;
    `;
    const rows = await this.executeQuery<NotificationRow>(sql, [minAgeSeconds, limit], client);
    return rows.map(mapRowToNotificationRecord);
  }

  /**
   * Finds a notification by ID scoped strictly to `recipient_account_id` (IDOR protection).
   */
  async findByIdForRecipient(
    id: string,
    recipientAccountId: string,
    client?: PoolClient
  ): Promise<NotificationRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1
        AND recipient_account_id = $2;
    `;
    const row = await this.executeQuerySingle<NotificationRow>(sql, [id, recipientAccountId], client);
    return row ? mapRowToNotificationRecord(row) : null;
  }

  /**
   * Finds a notification by ID for internal worker dispatch.
   */
  async findById(id: string, client?: PoolClient): Promise<NotificationRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1;
    `;
    const row = await this.executeQuerySingle<NotificationRow>(sql, [id], client);
    return row ? mapRowToNotificationRecord(row) : null;
  }

  /**
   * Lists 90-day inbox notifications ordered by:
   * UNREAD first -> URGENT_RED -> WARNING_YELLOW -> NEUTRAL -> created_at DESC.
   */
  async listInbox(
    params: {
      recipientAccountId: string;
      filter: 'ALL' | 'UNREAD';
      page: number;
      pageSize: number;
    },
    client?: PoolClient
  ): Promise<{
    items: NotificationRecord[];
    total: number;
    unreadCount: number;
    urgentRedUnreadCount: number;
  }> {
    const offset = (params.page - 1) * params.pageSize;
    const filterClause = params.filter === 'UNREAD' ? "AND read_status = 'UNREAD'" : '';

    const listSql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE recipient_account_id = $1
        AND created_at >= NOW() - INTERVAL '90 days'
        ${filterClause}
      ORDER BY
        (CASE WHEN read_status = 'UNREAD' THEN 0 ELSE 1 END) ASC,
        (CASE
          WHEN read_status = 'UNREAD' AND card_surface = 'URGENT_RED' THEN 0
          WHEN read_status = 'UNREAD' AND card_surface = 'WARNING_YELLOW' THEN 1
          ELSE 2
        END) ASC,
        created_at DESC
      LIMIT $2 OFFSET $3;
    `;

    const summarySql = `
      SELECT
        COUNT(*) FILTER (WHERE read_status = 'UNREAD')::int AS unread_count,
        COUNT(*) FILTER (WHERE read_status = 'UNREAD' AND card_surface = 'URGENT_RED')::int AS urgent_red_unread_count,
        ${
          params.filter === 'UNREAD'
            ? "COUNT(*) FILTER (WHERE read_status = 'UNREAD')::int"
            : 'COUNT(*)::int'
        } AS filtered_total
      FROM ${this.fullTableName}
      WHERE recipient_account_id = $1
        AND created_at >= NOW() - INTERVAL '90 days';
    `;

    const [rows, summaryRow] = await Promise.all([
      this.executeQuery<NotificationRow>(
        listSql,
        [params.recipientAccountId, params.pageSize, offset],
        client
      ),
      this.executeQuerySingle<CountSummaryRow>(summarySql, [params.recipientAccountId], client),
    ]);

    return {
      items: rows.map(mapRowToNotificationRecord),
      total: summaryRow?.filtered_total ?? 0,
      unreadCount: summaryRow?.unread_count ?? 0,
      urgentRedUnreadCount: summaryRow?.urgent_red_unread_count ?? 0,
    };
  }

  /**
   * Counts unread total and unread urgent-red total within the 90-day window.
   */
  async countUnreadSummary(
    recipientAccountId: string,
    client?: PoolClient
  ): Promise<{ unreadCount: number; urgentRedUnreadCount: number }> {
    const sql = `
      SELECT
        COUNT(*) FILTER (WHERE read_status = 'UNREAD')::int AS unread_count,
        COUNT(*) FILTER (WHERE read_status = 'UNREAD' AND card_surface = 'URGENT_RED')::int AS urgent_red_unread_count
      FROM ${this.fullTableName}
      WHERE recipient_account_id = $1
        AND created_at >= NOW() - INTERVAL '90 days';
    `;
    const row = await this.executeQuerySingle<CountSummaryRow>(sql, [recipientAccountId], client);
    return {
      unreadCount: row?.unread_count ?? 0,
      urgentRedUnreadCount: row?.urgent_red_unread_count ?? 0,
    };
  }

  /**
   * Marks a single notification as READ if owned by `recipientAccountId`.
   */
  async markAsRead(
    id: string,
    recipientAccountId: string,
    client?: PoolClient
  ): Promise<{ record: NotificationRecord; transitioned: boolean } | null> {
    const existing = await this.findByIdForRecipient(id, recipientAccountId, client);
    if (!existing) {
      return null;
    }
    if (existing.readStatus === 'READ') {
      return { record: existing, transitioned: false };
    }

    const sql = `
      UPDATE ${this.fullTableName}
      SET read_status = 'READ',
          read_state_updated_at = NOW()
      WHERE id = $1
        AND recipient_account_id = $2
        AND read_status = 'UNREAD'
      RETURNING *;
    `;
    const updated = await this.executeQuerySingle<NotificationRow>(
      sql,
      [id, recipientAccountId],
      client
    );
    if (!updated) {
      const refetched = await this.findByIdForRecipient(id, recipientAccountId, client);
      return refetched ? { record: refetched, transitioned: false } : null;
    }
    return { record: mapRowToNotificationRecord(updated), transitioned: true };
  }

  /**
   * Marks a single READ notification back to UNREAD if owned by `recipientAccountId`.
   */
  async markAsUnread(
    id: string,
    recipientAccountId: string,
    client?: PoolClient
  ): Promise<{ record: NotificationRecord; transitioned: boolean } | null> {
    const existing = await this.findByIdForRecipient(id, recipientAccountId, client);
    if (!existing) {
      return null;
    }
    if (existing.readStatus === 'UNREAD') {
      return { record: existing, transitioned: false };
    }

    const sql = `
      UPDATE ${this.fullTableName}
      SET read_status = 'UNREAD',
          read_state_updated_at = NOW()
      WHERE id = $1
        AND recipient_account_id = $2
        AND read_status = 'READ'
      RETURNING *;
    `;
    const updated = await this.executeQuerySingle<NotificationRow>(
      sql,
      [id, recipientAccountId],
      client
    );
    if (!updated) {
      const refetched = await this.findByIdForRecipient(id, recipientAccountId, client);
      return refetched ? { record: refetched, transitioned: false } : null;
    }
    return { record: mapRowToNotificationRecord(updated), transitioned: true };
  }

  /**
   * Marks all UNREAD notifications for a recipient as READ.
   */
  async markAllAsRead(recipientAccountId: string, client?: PoolClient): Promise<number> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET read_status = 'READ',
          read_state_updated_at = NOW()
      WHERE recipient_account_id = $1
        AND read_status = 'UNREAD'
      RETURNING id;
    `;
    const rows = await this.executeQuery<IdRow>(sql, [recipientAccountId], client);
    return rows.length;
  }

  /**
   * Purges READ notifications older than 90 days (Asia/Shanghai UTC+8 midnight cutoff) in batches.
   */
  async purgeExpiredRead(batchSize = 2000, client?: PoolClient): Promise<number> {
    const sql = `
      WITH target AS (
        SELECT id
        FROM ${this.fullTableName}
        WHERE read_status = 'READ'
          AND COALESCE(read_state_updated_at, created_at) < (
            ((NOW() AT TIME ZONE 'Asia/Shanghai')::date - INTERVAL '90 days') AT TIME ZONE 'Asia/Shanghai'
          )
        LIMIT $1
      )
      DELETE FROM ${this.fullTableName} n
      USING target t
      WHERE n.id = t.id
      RETURNING n.id;
    `;
    const rows = await this.executeQuery<IdRow>(sql, [batchSize], client);
    return rows.length;
  }

  /**
   * Purges all notifications older than 180 days (Asia/Shanghai UTC+8 midnight cutoff) in batches.
   */
  async purgeExpiredAll(batchSize = 2000, client?: PoolClient): Promise<number> {
    const sql = `
      WITH target AS (
        SELECT id
        FROM ${this.fullTableName}
        WHERE created_at < (
          ((NOW() AT TIME ZONE 'Asia/Shanghai')::date - INTERVAL '180 days') AT TIME ZONE 'Asia/Shanghai'
        )
        LIMIT $1
      )
      DELETE FROM ${this.fullTableName} n
      USING target t
      WHERE n.id = t.id
      RETURNING n.id;
    `;
    const rows = await this.executeQuery<IdRow>(sql, [batchSize], client);
    return rows.length;
  }

  /**
   * Lists unread notifications for M0 home badges across the given business views,
   * ordered by card_surface urgency (URGENT_RED -> WARNING_YELLOW -> NEUTRAL) then created_at DESC.
   */
  async listUnreadForHomeBadges(
    recipientAccountId: string,
    businessViews: BusinessView[],
    limit = 50,
    client?: PoolClient
  ): Promise<NotificationRecord[]> {
    if (businessViews.length === 0) {
      return [];
    }
    const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 200);
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE recipient_account_id = $1
        AND business_view = ANY($2::varchar[])
        AND read_status = 'UNREAD'
      ORDER BY
        CASE card_surface
          WHEN 'URGENT_RED' THEN 0
          WHEN 'WARNING_YELLOW' THEN 1
          ELSE 2
        END ASC,
        created_at DESC
      LIMIT $3;
    `;
    const rows = await this.executeQuery<NotificationRow>(
      sql,
      [recipientAccountId, businessViews, safeLimit],
      client
    );
    return rows.map(mapRowToNotificationRecord);
  }
}
