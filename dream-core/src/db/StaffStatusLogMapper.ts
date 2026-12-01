/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';

export type StaffEntityType = 'TEACHER' | 'MONITOR';

export interface StaffStatusLogRow extends QueryResultRow {
  id: string;
  entity_type: StaffEntityType | string;
  entity_id: string;
  from_status: string | null;
  to_status: string;
  trigger_source: string;
  actor_account_id: string | null;
  reason: string | null;
  metadata: Record<string, unknown> | string;
  trace_id: string | null;
  created_at: Date | string;
}

export interface StaffStatusLogRecord {
  id: string;
  entityType: StaffEntityType;
  entityId: string;
  fromStatus: string | null;
  toStatus: string;
  triggerSource: string;
  actorAccountId: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  traceId: string | null;
  createdAt: Date;
}

export interface CreateStaffStatusLogInput {
  id?: string;
  entityType: StaffEntityType;
  entityId: string;
  fromStatus?: string | null;
  toStatus: string;
  triggerSource: string;
  actorAccountId?: string | null;
  reason?: string | null;
  metadata?: Record<string, unknown>;
  traceId?: string | null;
}

function parseMetadata(val: unknown): Record<string, unknown> {
  if (!val) {
    return {};
  }
  if (typeof val === 'object' && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  if (typeof val === 'string') {
    try {
      const parsed: unknown = JSON.parse(val);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function parseEntityType(val: unknown): StaffEntityType {
  return val === 'MONITOR' ? 'MONITOR' : 'TEACHER';
}

export function mapRowToStaffStatusLogRecord(row: StaffStatusLogRow): StaffStatusLogRecord {
  return {
    id: row.id,
    entityType: parseEntityType(row.entity_type),
    entityId: row.entity_id,
    fromStatus: row.from_status ?? null,
    toStatus: row.to_status,
    triggerSource: row.trigger_source,
    actorAccountId: row.actor_account_id ?? null,
    reason: row.reason ?? null,
    metadata: parseMetadata(row.metadata),
    traceId: row.trace_id ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

/**
 * Append-only status transition log mapper for `dream.staff_status_logs`.
 */
export class StaffStatusLogMapper extends BaseMapper<StaffStatusLogRow> {
  protected readonly tableName = 'staff_status_logs';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Appends a single immutable status transition log entry.
   */
  async append(
    input: CreateStaffStatusLogInput,
    client?: PoolClient
  ): Promise<StaffStatusLogRecord> {
    const id = input.id || generateShortUuid();
    const metadataJson = JSON.stringify(input.metadata ?? {});

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        entity_type,
        entity_id,
        from_status,
        to_status,
        trigger_source,
        actor_account_id,
        reason,
        metadata,
        trace_id,
        created_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, NOW()
      )
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      input.entityType,
      input.entityId,
      input.fromStatus ?? null,
      input.toStatus,
      input.triggerSource,
      input.actorAccountId ?? null,
      input.reason ?? null,
      metadataJson,
      input.traceId ?? null,
    ];

    const row = await this.executeQuerySingle<StaffStatusLogRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to append staff status log: no row returned');
    }

    return mapRowToStaffStatusLogRecord(row);
  }

  /**
   * Lists recent status transition logs for a teacher or monitor entity.
   */
  async listByEntity(
    entityType: StaffEntityType,
    entityId: string,
    limit: number = 20,
    client?: PoolClient
  ): Promise<StaffStatusLogRecord[]> {
    const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 100);
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE entity_type = $1 AND entity_id = $2
      ORDER BY created_at DESC, id DESC
      LIMIT $3;
    `;

    const rows = await this.executeQuery<StaffStatusLogRow>(
      sql,
      [entityType, entityId, safeLimit],
      client
    );
    return rows.map(mapRowToStaffStatusLogRecord);
  }
}
