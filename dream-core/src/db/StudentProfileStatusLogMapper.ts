/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type { StudentArchiveReasonType, StudentProfileStatus } from '../types/studentProfile.types.js';

export type StudentStatusTriggerSource =
  | 'SELF_CREATE'
  | 'TRIAL_CREATE'
  | 'CLAIM_EMAIL'
  | 'CLAIM_SELF'
  | 'ARCHIVE_MANUAL'
  | 'ARCHIVE_30D_CRON'
  | 'REACTIVATE'
  | 'SOFT_DELETE'
  | 'MONITOR_HANDOVER_REBIND';

export interface StudentProfileStatusLogRow extends QueryResultRow {
  id: string;
  student_profile_id: string;
  from_status: StudentProfileStatus | null;
  to_status: StudentProfileStatus;
  archive_reason_type: StudentArchiveReasonType | null;
  trigger_source: StudentStatusTriggerSource | string;
  actor_account_id: string | null;
  reason: string | null;
  metadata: Record<string, unknown> | string;
  trace_id: string | null;
  created_at: Date | string;
}

export interface StudentProfileStatusLogRecord {
  id: string;
  studentProfileId: string;
  fromStatus: StudentProfileStatus | null;
  toStatus: StudentProfileStatus;
  archiveReasonType: StudentArchiveReasonType | null;
  triggerSource: string;
  actorAccountId: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  traceId: string | null;
  createdAt: Date;
}

export interface CreateStudentProfileStatusLogInput {
  id?: string;
  studentProfileId: string;
  fromStatus?: StudentProfileStatus | null;
  toStatus: StudentProfileStatus;
  archiveReasonType?: StudentArchiveReasonType | null;
  triggerSource: StudentStatusTriggerSource | string;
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

function mapRowToStatusLogRecord(
  row: StudentProfileStatusLogRow
): StudentProfileStatusLogRecord {
  return {
    id: row.id,
    studentProfileId: row.student_profile_id,
    fromStatus: row.from_status ?? null,
    toStatus: row.to_status,
    archiveReasonType: row.archive_reason_type ?? null,
    triggerSource: row.trigger_source,
    actorAccountId: row.actor_account_id ?? null,
    reason: row.reason ?? null,
    metadata: parseMetadata(row.metadata),
    traceId: row.trace_id ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

/**
 * Append-only lifecycle status log mapper for `dream.student_profile_status_logs`.
 */
export class StudentProfileStatusLogMapper extends BaseMapper<StudentProfileStatusLogRow> {
  protected readonly tableName = 'student_profile_status_logs';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Appends a single immutable status transition record.
   */
  async append(
    input: CreateStudentProfileStatusLogInput,
    client?: PoolClient
  ): Promise<StudentProfileStatusLogRecord> {
    const id = input.id || generateShortUuid();
    const metadataJson = JSON.stringify(input.metadata ?? {});

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        student_profile_id,
        from_status,
        to_status,
        archive_reason_type,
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
      input.studentProfileId,
      input.fromStatus ?? null,
      input.toStatus,
      input.archiveReasonType ?? null,
      input.triggerSource,
      input.actorAccountId ?? null,
      input.reason ?? null,
      metadataJson,
      input.traceId ?? null,
    ];

    const row = await this.executeQuerySingle<StudentProfileStatusLogRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to append student profile status log: no row returned');
    }

    return mapRowToStatusLogRecord(row);
  }

  /**
   * Lists status transition logs for a student profile in reverse chronological order.
   */
  async listByStudentProfileId(
    studentProfileId: string,
    limit: number = 20,
    client?: PoolClient
  ): Promise<StudentProfileStatusLogRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT $2;
    `;

    const rows = await this.executeQuery<StudentProfileStatusLogRow>(
      sql,
      [studentProfileId, safeLimit],
      client
    );
    return rows.map(mapRowToStatusLogRecord);
  }
}
