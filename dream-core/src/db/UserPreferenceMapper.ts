/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { generateShortUuid, DatabaseService } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';

export interface UserPreferenceRow extends QueryResultRow {
  id: string;
  account_id: string;
  locale: 'zh-CN' | 'en-US';
  timezone: string;
  parent_browse_unlocked_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface UserPreferenceRecord {
  id: string;
  accountId: string;
  locale: 'zh-CN' | 'en-US';
  timezone: string;
  parentBrowseUnlockedAt: Date | null;
}

export class UserPreferenceMapper extends BaseMapper<UserPreferenceRow> {
  protected readonly tableName = 'user_preferences';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Finds user locale, timezone, and persisted browse unlock preference by account ID.
   */
  async findByAccountId(
    accountId: string,
    client?: PoolClient
  ): Promise<UserPreferenceRecord | null> {
    const sql = `
      SELECT id, account_id, locale, timezone, parent_browse_unlocked_at, created_at, updated_at
      FROM ${this.fullTableName}
      WHERE account_id = $1
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<UserPreferenceRow>(sql, [accountId], client);
    if (!row) {
      return null;
    }

    return {
      id: row.id,
      accountId: row.account_id,
      locale: row.locale,
      timezone: row.timezone,
      parentBrowseUnlockedAt: row.parent_browse_unlocked_at ?? null,
    };
  }

  /**
   * Creates or updates user locale and timezone preferences without overwriting parent_browse_unlocked_at.
   */
  async upsertPreference(
    accountId: string,
    input: { locale?: 'zh-CN' | 'en-US'; timezone?: string },
    client?: PoolClient
  ): Promise<UserPreferenceRecord> {
    const id = generateShortUuid();
    const locale = input.locale ?? null;
    const timezone = input.timezone ?? null;

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        account_id,
        locale,
        timezone,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, COALESCE($3, 'zh-CN'), COALESCE($4, 'Asia/Shanghai'), NOW(), NOW()
      )
      ON CONFLICT (account_id) DO UPDATE SET
        locale = COALESCE($3, dream.user_preferences.locale),
        timezone = COALESCE($4, dream.user_preferences.timezone),
        updated_at = NOW()
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<UserPreferenceRow>(
      sql,
      [id, accountId, locale, timezone],
      client
    );
    if (!row) {
      throw new Error('Failed to upsert user preference record: no row returned');
    }

    return {
      id: row.id,
      accountId: row.account_id,
      locale: row.locale,
      timezone: row.timezone,
      parentBrowseUnlockedAt: row.parent_browse_unlocked_at ?? null,
    };
  }

  /**
   * Idempotently persists the irreversible parent browse unlock timestamp for an account.
   */
  async markParentBrowseUnlocked(
    accountId: string,
    defaultLocale: 'zh-CN' | 'en-US' = 'zh-CN',
    client?: PoolClient
  ): Promise<void> {
    const id = generateShortUuid();
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        account_id,
        locale,
        timezone,
        parent_browse_unlocked_at,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, 'Asia/Shanghai', NOW(), NOW(), NOW()
      )
      ON CONFLICT (account_id) DO UPDATE SET
        parent_browse_unlocked_at = COALESCE(dream.user_preferences.parent_browse_unlocked_at, NOW()),
        updated_at = NOW();
    `;

    await this.executeQuery(sql, [id, accountId, defaultLocale], client);
  }
}
