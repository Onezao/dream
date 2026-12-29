/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type {
  EntityStateLogRecord,
  EntityStateLogRow,
} from '../modules/orders/orders.types.js';

export interface AppendEntityStateLogDbInput {
  id?: string;
  entityType: string;
  entityId: string;
  fromStatus: string | null;
  toStatus: string;
  actorAccountId: string | null;
  reason?: string | null;
  contextJson?: Record<string, unknown> | null;
  traceId?: string | null;
}

function parseContextJson(
  val: Record<string, unknown> | string | null | undefined
): Record<string, unknown> | null {
  if (val === null || val === undefined) {
    return null;
  }
  if (typeof val === 'object') {
    return val;
  }
  try {
    const parsed = JSON.parse(val);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function mapRowToEntityStateLogRecord(row: EntityStateLogRow): EntityStateLogRecord {
  return {
    id: row.id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    fromStatus: row.from_status ?? null,
    toStatus: row.to_status,
    actorAccountId: row.actor_account_id ?? null,
    reason: row.reason ?? null,
    contextJson: parseContextJson(row.context_json),
    traceId: row.trace_id ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

/**
 * Single-table mapper for `dream.entity_state_logs`.
 */
export class EntityStateLogMapper extends BaseMapper<EntityStateLogRow> {
  protected readonly tableName = 'entity_state_logs';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async append(
    data: AppendEntityStateLogDbInput,
    client: PoolClient
  ): Promise<EntityStateLogRecord> {
    const id = data.id || generateShortUuid();
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        entity_type,
        entity_id,
        from_status,
        to_status,
        actor_account_id,
        reason,
        context_json,
        trace_id,
        created_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, NOW()
      )
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      data.entityType,
      data.entityId,
      data.fromStatus,
      data.toStatus,
      data.actorAccountId,
      data.reason ?? null,
      data.contextJson ? JSON.stringify(data.contextJson) : null,
      data.traceId ?? null,
    ];

    const row = await this.executeQuerySingle<EntityStateLogRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to append entity state log: no row returned');
    }
    return mapRowToEntityStateLogRecord(row);
  }

  async listByEntity(
    entityType: string,
    entityId: string,
    client?: PoolClient
  ): Promise<EntityStateLogRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE entity_type = $1 AND entity_id = $2
      ORDER BY created_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<EntityStateLogRow>(sql, [entityType, entityId], client);
    return rows.map(mapRowToEntityStateLogRecord);
  }

  /**
   * Returns whether at least one state log exists for the entity with the given reason.
   */
  async hasReason(
    entityType: string,
    entityId: string,
    reason: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE entity_type = $1 AND entity_id = $2 AND reason = $3
      LIMIT 1;
    `;
    const rows = await this.executeQuery<EntityStateLogRow>(
      sql,
      [entityType, entityId, reason],
      client
    );
    return rows.length > 0;
  }

  /**
   * Checks whether any of the given entities has ever transitioned to the specified status.
   * Single-table probe used by ParentBrowseGateService for historical schedule log fallback.
   */
  async hasAnyTransitionToStatus(
    entityType: string,
    entityIds: string[],
    toStatus: string,
    client?: PoolClient
  ): Promise<boolean> {
    if (entityIds.length === 0) {
      return false;
    }
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE entity_type = $1
        AND entity_id = ANY($2::varchar[])
        AND to_status = $3
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle(sql, [entityType, entityIds, toStatus], client);
    return Boolean(row);
  }
}
