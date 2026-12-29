/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';

export type PriceTierStatus = 'ACTIVE' | 'DISABLED';

export interface PriceTierRow extends QueryResultRow {
  id: string;
  points: number;
  icon: string;
  label_zh: string;
  label_en: string;
  status: PriceTierStatus | string;
  created_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

export interface PriceTierRecord {
  id: string;
  points: number;
  icon: string;
  labelZh: string;
  labelEn: string;
  status: PriceTierStatus;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface CreatePriceTierDbInput {
  id?: string;
  points: number;
  icon: string;
  labelZh: string;
  labelEn: string;
  status?: PriceTierStatus;
  createdBy?: string | null;
}

function parsePriceTierStatus(val: unknown): PriceTierStatus {
  return val === 'DISABLED' ? 'DISABLED' : 'ACTIVE';
}

export function mapRowToPriceTierRecord(row: PriceTierRow): PriceTierRecord {
  return {
    id: row.id,
    points: Number(row.points),
    icon: row.icon ?? '',
    labelZh: row.label_zh,
    labelEn: row.label_en,
    status: parsePriceTierStatus(row.status),
    createdBy: row.created_by ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
    deletedAt: row.deleted_at
      ? row.deleted_at instanceof Date
        ? row.deleted_at
        : new Date(row.deleted_at)
      : null,
  };
}

/**
 * Single-table mapper for `dream.price_tiers`.
 */
export class PriceTierMapper extends BaseMapper<PriceTierRow> {
  protected readonly tableName = 'price_tiers';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Lists all non-deleted price tiers ordered by points ascending.
   */
  async listAll(client?: PoolClient): Promise<PriceTierRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE deleted_at IS NULL
      ORDER BY points ASC;
    `;

    const rows = await this.executeQuery<PriceTierRow>(sql, [], client);
    return rows.map(mapRowToPriceTierRecord);
  }

  /**
   * Lists all ACTIVE, non-deleted price tiers ordered by points ascending.
   */
  async listActive(client?: PoolClient): Promise<PriceTierRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE status = 'ACTIVE' AND deleted_at IS NULL
      ORDER BY points ASC;
    `;

    const rows = await this.executeQuery<PriceTierRow>(sql, [], client);
    return rows.map(mapRowToPriceTierRecord);
  }

  /**
   * Counts currently ACTIVE, non-deleted price tiers.
   */
  async countActive(client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE status = 'ACTIVE' AND deleted_at IS NULL;
    `;

    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Finds a non-deleted price tier by ID.
   */
  async findById(id: string, client?: PoolClient): Promise<PriceTierRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1 AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<PriceTierRow>(sql, [id], client);
    return row ? mapRowToPriceTierRecord(row) : null;
  }

  /**
   * Checks whether any non-deleted price tier uses the normalized icon
   * (stripping Unicode variation selector U+FE0F so variants collide properly).
   */
  async existsByIcon(normalizedIcon: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE deleted_at IS NULL
        AND replace(icon, chr(65039), '') = replace($1, chr(65039), '')
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<QueryResultRow>(sql, [normalizedIcon], client);
    return Boolean(row);
  }

  /**
   * Creates a new price tier record.
   */
  async create(data: CreatePriceTierDbInput, client?: PoolClient): Promise<PriceTierRecord> {
    const id = data.id || generateShortUuid();
    const status = data.status ?? 'ACTIVE';
    const createdBy = data.createdBy ?? null;

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        points,
        icon,
        label_zh,
        label_en,
        status,
        created_by,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, NOW(), NOW()
      )
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      data.points,
      data.icon,
      data.labelZh,
      data.labelEn,
      status,
      createdBy,
    ];

    const row = await this.executeQuerySingle<PriceTierRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to create price tier record: no row returned');
    }
    return mapRowToPriceTierRecord(row);
  }

  /**
   * Updates status (ACTIVE / DISABLED) of a non-deleted price tier.
   */
  async updateStatus(
    id: string,
    status: PriceTierStatus,
    client?: PoolClient
  ): Promise<PriceTierRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = $2, updated_at = NOW()
      WHERE id = $1 AND deleted_at IS NULL
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<PriceTierRow>(sql, [id, status], client);
    return row ? mapRowToPriceTierRecord(row) : null;
  }

  /**
   * Soft-deletes a price tier record.
   */
  async softDelete(id: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET deleted_at = NOW(), updated_at = NOW()
      WHERE id = $1 AND deleted_at IS NULL
      RETURNING id;
    `;

    const rows = await this.executeQuery(sql, [id], client);
    return rows.length > 0;
  }
}
