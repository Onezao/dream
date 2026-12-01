/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';

export interface SystemConfigRow extends QueryResultRow {
  id: string;
  config_key: string;
  value_json: unknown;
  description: string;
  is_editable: boolean;
  is_locked_immutable: boolean;
  updated_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

export interface SystemConfigRecord {
  id: string;
  configKey: string;
  valueJson: unknown;
  description: string;
  isEditable: boolean;
  isLockedImmutable: boolean;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface UpsertSystemConfigInput {
  id?: string;
  configKey: string;
  valueJson: unknown;
  description?: string;
  isEditable?: boolean;
  isLockedImmutable?: boolean;
  updatedBy?: string | null;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function mapRowToSystemConfigRecord(row: SystemConfigRow): SystemConfigRecord {
  return {
    id: row.id,
    configKey: row.config_key,
    valueJson: row.value_json,
    description: row.description ?? '',
    isEditable: Boolean(row.is_editable),
    isLockedImmutable: Boolean(row.is_locked_immutable),
    updatedBy: row.updated_by ?? null,
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
    deletedAt: row.deleted_at ? toDate(row.deleted_at) : null,
  };
}

/**
 * Single-table mapper for dynamic operational configs and immutable cycle anchors (`dream.system_configs`).
 */
export class SystemConfigMapper extends BaseMapper<SystemConfigRow> {
  protected readonly tableName = 'system_configs';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Returns all active (non-deleted) system configuration records ordered by configKey.
   */
  async findAllActive(client?: PoolClient): Promise<SystemConfigRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE deleted_at IS NULL
      ORDER BY config_key ASC;
    `;

    const rows = await this.executeQuery<SystemConfigRow>(sql, [], client);
    return rows.map(mapRowToSystemConfigRecord);
  }

  /**
   * Finds a single active system configuration record by its configKey.
   */
  async findByKey(configKey: string, client?: PoolClient): Promise<SystemConfigRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE config_key = $1 AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<SystemConfigRow>(sql, [configKey], client);
    return row ? mapRowToSystemConfigRecord(row) : null;
  }

  /**
   * Inserts a new config key or updates an existing mutable row.
   * Never overwrites rows where `is_locked_immutable = TRUE`.
   */
  async upsertConfig(
    input: UpsertSystemConfigInput,
    client?: PoolClient
  ): Promise<SystemConfigRecord> {
    if (input.valueJson === undefined) {
      throw new Error('System config valueJson cannot be undefined');
    }

    const id = input.id || generateShortUuid();
    const valueJsonStr = JSON.stringify(input.valueJson);
    const description = input.description ?? null;
    const isEditable = input.isEditable ?? null;
    const isLockedImmutable = input.isLockedImmutable ?? null;
    const updatedBy = input.updatedBy ?? null;

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        config_key,
        value_json,
        description,
        is_editable,
        is_locked_immutable,
        updated_by,
        created_at,
        updated_at
      ) VALUES (
        $1,
        $2,
        $3::jsonb,
        COALESCE($4, ''),
        COALESCE($5, FALSE),
        COALESCE($6, FALSE),
        $7,
        NOW(),
        NOW()
      )
      ON CONFLICT (config_key) WHERE deleted_at IS NULL DO UPDATE SET
        value_json = EXCLUDED.value_json,
        description = COALESCE($4, dream.system_configs.description),
        is_editable = COALESCE($5, dream.system_configs.is_editable),
        is_locked_immutable = COALESCE($6, dream.system_configs.is_locked_immutable),
        updated_by = $7,
        updated_at = NOW()
      WHERE dream.system_configs.is_locked_immutable = FALSE
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      input.configKey,
      valueJsonStr,
      description,
      isEditable,
      isLockedImmutable,
      updatedBy,
    ];

    const row = await this.executeQuerySingle<SystemConfigRow>(sql, params, client);
    if (!row) {
      throw new Error(
        `Failed to upsert system config '${input.configKey}': target row is locked immutable or no row returned`
      );
    }

    return mapRowToSystemConfigRecord(row);
  }

  /**
   * Updates `value_json` and `updated_by` only if the config row is active, editable, and not locked immutable.
   */
  async updateMutableValue(
    configKey: string,
    valueJson: unknown,
    updatedBy: string,
    client?: PoolClient
  ): Promise<SystemConfigRecord | null> {
    if (valueJson === undefined) {
      throw new Error('System config valueJson cannot be undefined');
    }

    const valueJsonStr = JSON.stringify(valueJson);

    const sql = `
      UPDATE ${this.fullTableName}
      SET value_json = $2::jsonb,
          updated_by = $3,
          updated_at = NOW()
      WHERE config_key = $1
        AND deleted_at IS NULL
        AND is_editable = TRUE
        AND is_locked_immutable = FALSE
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<SystemConfigRow>(
      sql,
      [configKey, valueJsonStr, updatedBy],
      client
    );
    return row ? mapRowToSystemConfigRecord(row) : null;
  }
}
