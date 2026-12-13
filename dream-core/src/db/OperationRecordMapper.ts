/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';

export interface OperationRecordRow extends QueryResultRow {
  id: string;
  operator_id: string;
  operator_name: string;
  operator_role: string;
  action_type: string;
  target_summary: string;
  detail_summary: string;
  responsible_teacher_id: string | null;
  is_under_3h: boolean;
  is_cross_group_rescue: boolean;
  orig_owner_name: string | null;
  reason: string | null;
  context_json: Record<string, unknown> | string | null;
  created_at: Date | string;
}

export interface OperationRecordEntity {
  id: string;
  operatorId: string;
  operatorName: string;
  operatorRole: string;
  actionType: string;
  targetSummary: string;
  detailSummary: string;
  responsibleTeacherId: string | null;
  isUnder3h: boolean;
  isCrossGroupRescue: boolean;
  origOwnerName: string | null;
  reason: string | null;
  contextJson: Record<string, unknown> | null;
  createdAt: Date;
}

export interface AppendOperationRecordDbInput {
  id?: string;
  operatorId: string;
  operatorName: string;
  operatorRole: string;
  actionType: string;
  targetSummary: string;
  detailSummary: string;
  responsibleTeacherId?: string | null;
  isUnder3h?: boolean;
  isCrossGroupRescue?: boolean;
  origOwnerName?: string | null;
  reason?: string | null;
  contextJson?: Record<string, unknown> | null;
}

export interface ListOperationRecordsFilter {
  operatorId?: string;
  actionTypes?: string[];
  /** @deprecated Normalized into `actionTypes` for single-value compatibility. */
  actionType?: string;
  from?: Date;
  to?: Date;
  sort?: 'newest' | 'oldest';
  limit: number;
  offset: number;
}

export interface OperationRecordFacetFilter {
  actionTypes?: string[];
  from?: Date;
  to?: Date;
}

export interface OperationRecordMonitorFacet {
  operatorId: string;
  operatorName: string;
  count: number;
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

export function mapRowToOperationRecordEntity(row: OperationRecordRow): OperationRecordEntity {
  return {
    id: row.id,
    operatorId: row.operator_id,
    operatorName: row.operator_name,
    operatorRole: row.operator_role,
    actionType: row.action_type,
    targetSummary: row.target_summary,
    detailSummary: row.detail_summary,
    responsibleTeacherId: row.responsible_teacher_id ?? null,
    isUnder3h: Boolean(row.is_under_3h),
    isCrossGroupRescue: Boolean(row.is_cross_group_rescue),
    origOwnerName: row.orig_owner_name ?? null,
    reason: row.reason ?? null,
    contextJson: parseContextJson(row.context_json),
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

/**
 * Single-table append-only mapper for `dream.operation_records`.
 */
export class OperationRecordMapper extends BaseMapper<OperationRecordRow> {
  protected readonly tableName = 'operation_records';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async append(
    input: AppendOperationRecordDbInput,
    client: PoolClient
  ): Promise<OperationRecordEntity> {
    const id = input.id || generateShortUuid();
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        operator_id,
        operator_name,
        operator_role,
        action_type,
        target_summary,
        detail_summary,
        responsible_teacher_id,
        is_under_3h,
        is_cross_group_rescue,
        orig_owner_name,
        reason,
        context_json,
        created_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, NOW()
      )
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<OperationRecordRow>(
      sql,
      [
        id,
        input.operatorId,
        input.operatorName,
        input.operatorRole,
        input.actionType,
        input.targetSummary,
        input.detailSummary,
        input.responsibleTeacherId ?? null,
        Boolean(input.isUnder3h),
        Boolean(input.isCrossGroupRescue),
        input.origOwnerName ?? null,
        input.reason ?? null,
        input.contextJson ? JSON.stringify(input.contextJson) : null,
      ],
      client
    );
    if (!row) {
      throw new Error('Failed to append operation record: no row returned');
    }
    return mapRowToOperationRecordEntity(row);
  }

  private buildConditions(filter: {
    operatorId?: string;
    actionTypes?: string[];
    actionType?: string;
    from?: Date;
    to?: Date;
  }): {
    conditions: string[];
    params: unknown[];
  } {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filter.operatorId) {
      params.push(filter.operatorId);
      conditions.push(`operator_id = $${params.length}`);
    }

    const actionTypes =
      filter.actionTypes && filter.actionTypes.length > 0
        ? filter.actionTypes
        : filter.actionType
          ? [filter.actionType]
          : undefined;
    if (actionTypes && actionTypes.length > 0) {
      params.push(actionTypes);
      conditions.push(`action_type = ANY($${params.length}::text[])`);
    }

    if (filter.from) {
      params.push(filter.from);
      conditions.push(`created_at >= $${params.length}`);
    }
    if (filter.to) {
      params.push(filter.to);
      conditions.push(`created_at <= $${params.length}`);
    }

    return { conditions, params };
  }

  async list(
    filter: ListOperationRecordsFilter,
    client?: PoolClient
  ): Promise<OperationRecordEntity[]> {
    const { conditions, params } = this.buildConditions(filter);

    params.push(filter.limit);
    const limitParam = `$${params.length}`;
    params.push(filter.offset);
    const offsetParam = `$${params.length}`;

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const direction = filter.sort === 'oldest' ? 'ASC' : 'DESC';
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      ${whereClause}
      ORDER BY created_at ${direction}, id ${direction}
      LIMIT ${limitParam}
      OFFSET ${offsetParam};
    `;
    const rows = await this.executeQuery<OperationRecordRow>(sql, params, client);
    return rows.map(mapRowToOperationRecordEntity);
  }

  async count(filter: ListOperationRecordsFilter, client?: PoolClient): Promise<number> {
    const { conditions, params } = this.buildConditions(filter);
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      ${whereClause};
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      params,
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Aggregates monitors that produced records in the given window.
   * Deliberately ignores any operator filter so the admin filter menu always
   * shows the full candidate set for the current time/category window.
   */
  async listMonitorFacets(
    filter: OperationRecordFacetFilter,
    limit = 50,
    client?: PoolClient
  ): Promise<OperationRecordMonitorFacet[]> {
    const { conditions, params } = this.buildConditions(filter);
    conditions.unshift(`operator_role = 'MONITOR'`);

    const safeLimit = Number.isFinite(limit) ? Math.min(Math.max(Math.trunc(limit), 1), 50) : 50;
    params.push(safeLimit);
    const limitParam = `$${params.length}`;

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const sql = `
      SELECT operator_id, operator_name, COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      ${whereClause}
      GROUP BY operator_id, operator_name
      ORDER BY cnt DESC, operator_name ASC
      LIMIT ${limitParam};
    `;
    const rows = await this.executeQuery<
      QueryResultRow & { operator_id: string; operator_name: string; cnt: number | string }
    >(sql, params, client);
    return rows.map((row) => ({
      operatorId: row.operator_id,
      operatorName: row.operator_name,
      count: Number(row.cnt),
    }));
  }

  /**
   * Counts student-side leave and <3h reschedule/change operations since `sinceDate`,
   * strictly excluding teacher-side actions and platform anomalies.
   */
  async countStudentRecentLeaveAndUnder3hChanges(
    studentProfileId: string,
    sinceDate: Date,
    client?: PoolClient
  ): Promise<{ leaveCount30d: number; under3hCount30d: number }> {
    const leaveActionTypes = ['ONE_ON_ONE_LEAVE', 'STUDENT_ABSENT_DEDUCT'];
    const studentChangeActionTypes = [
      'ONE_ON_ONE_LEAVE',
      'STUDENT_ABSENT_DEDUCT',
      'SAME_TEACHER_MOVE',
      'CHANGE_STUDENT',
      'PARENT_PENDING_RELEASE',
    ];

    const sql = `
      SELECT
        COUNT(*) FILTER (WHERE action_type = ANY($3::text[]))::int AS leave_count,
        COUNT(*) FILTER (WHERE is_under_3h = true)::int AS under_3h_count
      FROM ${this.fullTableName}
      WHERE created_at >= $2
        AND action_type = ANY($4::text[])
        AND (
          context_json->>'studentProfileId' = $1
          OR context_json->>'toStudentProfileId' = $1
          OR context_json->>'fromStudentProfileId' = $1
          OR EXISTS (
            SELECT 1
            FROM dream.timeslots ts
            WHERE COALESCE(ts.actual_student_profile_id, ts.student_profile_id) = $1
              AND (
                ts.id = context_json->>'timeslotId'
                OR (
                  jsonb_typeof(context_json->'timeslotIds') = 'array'
                  AND context_json->'timeslotIds' @> to_jsonb(ts.id::text)
                )
              )
          )
        );
    `;

    const row = await this.executeQuerySingle<
      QueryResultRow & { leave_count: number | string; under_3h_count: number | string }
    >(sql, [studentProfileId, sinceDate, leaveActionTypes, studentChangeActionTypes], client);

    return {
      leaveCount30d: row ? Number(row.leave_count) : 0,
      under3hCount30d: row ? Number(row.under_3h_count) : 0,
    };
  }
}
