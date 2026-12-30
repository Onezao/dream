/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { generateShortUuid, DatabaseService } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import {
  MonitorProfileRow,
  MonitorProfileRecord,
  CreateMonitorProfileDbInput,
  UpdateMonitorProfileDbInput,
  mapRowToMonitorProfileRecord,
} from '../types/teacherProfile.types.js';

export interface MonitorProfileMinimal {
  id: string;
  accountId: string;
  displayName: string;
  status: string;
  isPlatformDirect: boolean;
}

interface MonitorProfileMinimalRow extends QueryResultRow {
  id: string;
  account_id: string;
  display_name: string;
  status: string;
  is_platform_direct?: boolean;
}

export class MonitorProfileMapper extends BaseMapper<MonitorProfileRow> {
  protected readonly tableName = 'monitor_profiles';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Creates a monitor profile record.
   */
  async create(
    data: CreateMonitorProfileDbInput,
    client?: PoolClient
  ): Promise<MonitorProfileRecord> {
    const id = data.id || generateShortUuid();
    const status = data.status ?? 'ACTIVE';
    const phone = data.phone ?? null;
    const wechatQrKey = data.wechatQrKey ?? null;
    const appointedBy = data.appointedBy ?? null;
    const appointedAt = data.appointedAt ?? new Date();
    const isPlatformDirect = Boolean(data.isPlatformDirect);

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        account_id,
        status,
        display_name,
        phone,
        wechat_qr_key,
        appointed_by,
        appointed_at,
        is_platform_direct,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, NOW(), NOW()
      )
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      data.accountId,
      status,
      data.displayName,
      phone,
      wechatQrKey,
      appointedBy,
      appointedAt,
      isPlatformDirect,
    ];
    const row = await this.executeQuerySingle<MonitorProfileRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to create monitor profile record: no row returned');
    }

    return mapRowToMonitorProfileRecord(row);
  }

  /**
   * Finds an active (non-deleted) monitor profile by ID.
   */
  async findById(id: string, client?: PoolClient): Promise<MonitorProfileRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1 AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<MonitorProfileRow>(sql, [id], client);
    return row ? mapRowToMonitorProfileRecord(row) : null;
  }

  /**
   * Batch-loads non-deleted monitor profiles by IDs.
   */
  async findByIds(
    ids: string[],
    client?: PoolClient
  ): Promise<Map<string, MonitorProfileRecord>> {
    const result = new Map<string, MonitorProfileRecord>();
    if (ids.length === 0) {
      return result;
    }

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = ANY($1::text[]) AND deleted_at IS NULL;
    `;
    const rows = await this.executeQuery<MonitorProfileRow>(sql, [ids], client);
    for (const row of rows) {
      const record = mapRowToMonitorProfileRecord(row);
      result.set(record.id, record);
    }
    return result;
  }

  /**
   * Finds a non-deleted monitor profile by ID with row-level lock (FOR UPDATE).
   */
  async findByIdForUpdate(id: string, client: PoolClient): Promise<MonitorProfileRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1 AND deleted_at IS NULL
      FOR UPDATE;
    `;

    const row = await this.executeQuerySingle<MonitorProfileRow>(sql, [id], client);
    return row ? mapRowToMonitorProfileRecord(row) : null;
  }

  /**
   * Finds a non-deleted monitor profile by account ID.
   */
  async findByAccountId(accountId: string, client?: PoolClient): Promise<MonitorProfileRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE account_id = $1 AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<MonitorProfileRow>(sql, [accountId], client);
    return row ? mapRowToMonitorProfileRecord(row) : null;
  }

  /**
   * Finds an ACTIVE, non-deleted monitor profile by account ID.
   */
  async findActiveByAccountId(
    accountId: string,
    client?: PoolClient
  ): Promise<MonitorProfileRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE account_id = $1 AND status = 'ACTIVE' AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<MonitorProfileRow>(sql, [accountId], client);
    return row ? mapRowToMonitorProfileRecord(row) : null;
  }

  /**
   * Finds the ACTIVE, non-deleted protected platform direct monitor profile.
   */
  async findPlatformDirect(client?: PoolClient): Promise<MonitorProfileRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE is_platform_direct = TRUE AND status = 'ACTIVE' AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<MonitorProfileRow>(sql, [], client);
    return row ? mapRowToMonitorProfileRecord(row) : null;
  }

  /**
   * Lists minimal summaries for all ACTIVE or HANDOVER_FROZEN monitors.
   */
  async findAllActiveMinimal(client?: PoolClient): Promise<MonitorProfileMinimal[]> {
    const sql = `
      SELECT id, account_id, display_name, status, is_platform_direct
      FROM ${this.fullTableName}
      WHERE status IN ('ACTIVE', 'HANDOVER_FROZEN') AND deleted_at IS NULL
      ORDER BY created_at ASC;
    `;

    const rows = await this.executeQuery<MonitorProfileMinimalRow>(sql, [], client);
    return rows.map((row) => ({
      id: row.id,
      accountId: row.account_id,
      displayName: row.display_name,
      status: row.status,
      isPlatformDirect: Boolean(row.is_platform_direct),
    }));
  }

  /**
   * Checks whether an account has an ACTIVE or HANDOVER_FROZEN monitor profile blocking deactivation.
   */
  async hasBlockingByAccountId(accountId: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE account_id = $1
        AND status IN ('ACTIVE', 'HANDOVER_FROZEN')
        AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<QueryResultRow>(sql, [accountId], client);
    return Boolean(row);
  }

  /**
   * Lists all non-deleted monitor profiles.
   */
  async listAll(client?: PoolClient): Promise<MonitorProfileRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE deleted_at IS NULL
      ORDER BY is_platform_direct DESC, created_at ASC;
    `;

    const rows = await this.executeQuery<MonitorProfileRow>(sql, [], client);
    return rows.map(mapRowToMonitorProfileRecord);
  }

  /**
   * Updates monitor profile fields.
   */
  async update(
    id: string,
    data: UpdateMonitorProfileDbInput,
    client?: PoolClient
  ): Promise<MonitorProfileRecord | null> {
    const setClauses: string[] = [];
    const params: unknown[] = [id];
    let paramIndex = 2;

    if (data.status !== undefined) {
      setClauses.push(`status = $${paramIndex++}`);
      params.push(data.status);
    }
    if (data.displayName !== undefined) {
      setClauses.push(`display_name = $${paramIndex++}`);
      params.push(data.displayName);
    }
    if (data.phone !== undefined) {
      setClauses.push(`phone = $${paramIndex++}`);
      params.push(data.phone);
    }
    if (data.wechatQrKey !== undefined) {
      setClauses.push(`wechat_qr_key = $${paramIndex++}`);
      params.push(data.wechatQrKey);
    }
    if (data.appointedBy !== undefined) {
      setClauses.push(`appointed_by = $${paramIndex++}`);
      params.push(data.appointedBy);
    }
    if (data.appointedAt !== undefined) {
      setClauses.push(`appointed_at = $${paramIndex++}`);
      params.push(data.appointedAt);
    }
    if (data.handoverFrozenAt !== undefined) {
      setClauses.push(`handover_frozen_at = $${paramIndex++}`);
      params.push(data.handoverFrozenAt);
    }
    if (data.handoverExpiresAt !== undefined) {
      setClauses.push(`handover_expires_at = $${paramIndex++}`);
      params.push(data.handoverExpiresAt);
    }
    if (data.resignedAt !== undefined) {
      setClauses.push(`resigned_at = $${paramIndex++}`);
      params.push(data.resignedAt);
    }
    if (data.resignedBy !== undefined) {
      setClauses.push(`resigned_by = $${paramIndex++}`);
      params.push(data.resignedBy);
    }

    if (setClauses.length === 0) {
      return this.findById(id, client);
    }

    setClauses.push('updated_at = NOW()');

    const sql = `
      UPDATE ${this.fullTableName}
      SET ${setClauses.join(', ')}
      WHERE id = $1 AND deleted_at IS NULL
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<MonitorProfileRow>(sql, params, client);
    return row ? mapRowToMonitorProfileRecord(row) : null;
  }
}
