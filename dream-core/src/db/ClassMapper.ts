/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import {
  CreateGroupClassDbInput,
  DissolveGroupClassDbInput,
  GroupClassListFilter,
  GroupClassRecord,
  GroupClassRow,
  UpdateGroupClassDbInput,
  mapRowToGroupClassRecord,
} from '../types/classCourseware.types.js';

/**
 * Single-table mapper for `dream.classes`.
 */
export class ClassMapper extends BaseMapper<GroupClassRow> {
  protected readonly tableName = 'classes';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Creates a new 1vN group class record.
   */
  async create(data: CreateGroupClassDbInput, client?: PoolClient): Promise<GroupClassRecord> {
    const id = data.id || generateShortUuid();
    const teacherProfileId = data.teacherProfileId ?? null;
    const maxStudents = data.maxStudents ?? 3;
    const status = data.status ?? 'ACTIVE';
    const hasEverOrdered = data.hasEverOrdered ?? false;
    const firstScheduledAt = data.firstScheduledAt ?? null;
    const autoRenewalPaused = data.autoRenewalPaused ?? false;

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        name,
        short_name,
        monitor_profile_id,
        teacher_profile_id,
        max_students,
        fee_points_per_lesson,
        status,
        has_ever_ordered,
        first_scheduled_at,
        auto_renewal_paused,
        created_by,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW(), NOW()
      )
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      data.name,
      data.shortName,
      data.monitorProfileId,
      teacherProfileId,
      maxStudents,
      data.feePointsPerLesson,
      status,
      hasEverOrdered,
      firstScheduledAt,
      autoRenewalPaused,
      data.createdBy,
    ];

    const row = await this.executeQuerySingle<GroupClassRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to create group class record: no row returned');
    }
    return mapRowToGroupClassRecord(row);
  }

  /**
   * Finds a non-deleted group class by ID.
   */
  async findById(id: string, client?: PoolClient): Promise<GroupClassRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1 AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<GroupClassRow>(sql, [id], client);
    return row ? mapRowToGroupClassRecord(row) : null;
  }

  /**
   * Batch-loads non-deleted group classes by IDs.
   */
  async findByIds(ids: string[], client?: PoolClient): Promise<Map<string, GroupClassRecord>> {
    const result = new Map<string, GroupClassRecord>();
    if (ids.length === 0) {
      return result;
    }

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = ANY($1::text[]) AND deleted_at IS NULL;
    `;
    const rows = await this.executeQuery<GroupClassRow>(sql, [ids], client);
    for (const row of rows) {
      const record = mapRowToGroupClassRecord(row);
      result.set(record.id, record);
    }
    return result;
  }

  /**
   * Acquires a row-level FOR UPDATE lock on a non-deleted group class inside a transaction.
   */
  async findByIdForUpdate(id: string, client: PoolClient): Promise<GroupClassRecord | null> {
    if (!client) {
      throw new Error('findByIdForUpdate requires an active transaction client');
    }

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1 AND deleted_at IS NULL
      FOR UPDATE;
    `;

    const row = await this.executeQuerySingle<GroupClassRow>(sql, [id], client);
    return row ? mapRowToGroupClassRecord(row) : null;
  }

  /**
   * Acquires a row-level FOR SHARE lock on a non-deleted group class inside a transaction.
   */
  async findByIdForShare(id: string, client: PoolClient): Promise<GroupClassRecord | null> {
    if (!client) {
      throw new Error('findByIdForShare requires an active transaction client');
    }

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1 AND deleted_at IS NULL
      FOR SHARE;
    `;

    const row = await this.executeQuerySingle<GroupClassRow>(sql, [id], client);
    return row ? mapRowToGroupClassRecord(row) : null;
  }

  /**
   * Checks whether a short_name already exists (case-insensitive) among non-deleted classes.
   */
  async existsShortNameCaseInsensitive(
    shortName: string,
    excludeClassId?: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = excludeClassId
      ? `
        SELECT 1
        FROM ${this.fullTableName}
        WHERE LOWER(short_name) = LOWER($1)
          AND deleted_at IS NULL
          AND id <> $2
        LIMIT 1;
      `
      : `
        SELECT 1
        FROM ${this.fullTableName}
        WHERE LOWER(short_name) = LOWER($1)
          AND deleted_at IS NULL
        LIMIT 1;
      `;

    const params: unknown[] = excludeClassId ? [shortName, excludeClassId] : [shortName];
    const row = await this.executeQuerySingle<QueryResultRow>(sql, params, client);
    return Boolean(row);
  }

  /**
   * Lists non-deleted group classes matching optional filter criteria.
   */
  async listByFilter(
    filter: GroupClassListFilter = {},
    client?: PoolClient
  ): Promise<GroupClassRecord[]> {
    const conditions: string[] = ['deleted_at IS NULL'];
    const params: unknown[] = [];
    let paramIndex = 1;

    if (filter.monitorProfileId !== undefined) {
      conditions.push(`monitor_profile_id = $${paramIndex++}`);
      params.push(filter.monitorProfileId);
    }

    if (filter.teacherProfileId !== undefined) {
      conditions.push(`teacher_profile_id = $${paramIndex++}`);
      params.push(filter.teacherProfileId);
    }

    if (filter.unassignedOnly) {
      conditions.push('teacher_profile_id IS NULL');
    }

    if (filter.status !== undefined) {
      if (Array.isArray(filter.status)) {
        if (filter.status.length === 0) {
          return [];
        }
        conditions.push(`status = ANY($${paramIndex++}::text[])`);
        params.push(filter.status);
      } else {
        conditions.push(`status = $${paramIndex++}`);
        params.push(filter.status);
      }
    }

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE ${conditions.join(' AND ')}
      ORDER BY created_at DESC, id DESC;
    `;

    const rows = await this.executeQuery<GroupClassRow>(sql, params, client);
    return rows.map(mapRowToGroupClassRecord);
  }

  /**
   * Updates mutable group class attributes.
   */
  async updateClass(
    id: string,
    data: UpdateGroupClassDbInput,
    client?: PoolClient
  ): Promise<GroupClassRecord | null> {
    const setClauses: string[] = [];
    const params: unknown[] = [id];
    let paramIndex = 2;

    if (data.name !== undefined) {
      setClauses.push(`name = $${paramIndex++}`);
      params.push(data.name);
    }
    if (data.shortName !== undefined) {
      setClauses.push(`short_name = $${paramIndex++}`);
      params.push(data.shortName);
    }
    if (data.teacherProfileId !== undefined) {
      setClauses.push(`teacher_profile_id = $${paramIndex++}`);
      params.push(data.teacherProfileId);
    }
    if (data.maxStudents !== undefined) {
      setClauses.push(`max_students = $${paramIndex++}`);
      params.push(data.maxStudents);
    }
    if (data.feePointsPerLesson !== undefined) {
      setClauses.push(`fee_points_per_lesson = $${paramIndex++}`);
      params.push(data.feePointsPerLesson);
    }
    if (data.hasEverOrdered !== undefined) {
      setClauses.push(`has_ever_ordered = $${paramIndex++}`);
      params.push(data.hasEverOrdered);
    }
    if (data.firstScheduledAt !== undefined) {
      setClauses.push(`first_scheduled_at = $${paramIndex++}`);
      params.push(data.firstScheduledAt);
    }
    if (data.autoRenewalPaused !== undefined) {
      setClauses.push(`auto_renewal_paused = $${paramIndex++}`);
      params.push(data.autoRenewalPaused);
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

    const row = await this.executeQuerySingle<GroupClassRow>(sql, params, client);
    return row ? mapRowToGroupClassRecord(row) : null;
  }

  /**
   * Counts ACTIVE, non-deleted group classes taught by a teacher
   * (teacher resignation guard: academic handover).
   */
  async countActiveByTeacher(teacherId: string, client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE teacher_profile_id = $1
        AND status = 'ACTIVE'
        AND deleted_at IS NULL;
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [teacherId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Counts ACTIVE, non-deleted group classes owned by a monitor
   * (monitor resignation guard: academic handover).
   */
  async countActiveByMonitor(monitorId: string, client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE monitor_profile_id = $1
        AND status = 'ACTIVE'
        AND deleted_at IS NULL;
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [monitorId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Lists ACTIVE, non-deleted group classes owned by a monitor with row-level FOR UPDATE locks.
   * Used by the monitor handover workflow to freeze class ownership before reassignment.
   */
  async listActiveByMonitorForUpdate(
    monitorId: string,
    client: PoolClient
  ): Promise<GroupClassRecord[]> {
    if (!client) {
      throw new Error('listActiveByMonitorForUpdate requires an active transaction client');
    }

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE monitor_profile_id = $1
        AND status = 'ACTIVE'
        AND deleted_at IS NULL
      ORDER BY id ASC
      FOR UPDATE;
    `;

    const rows = await this.executeQuery<GroupClassRow>(sql, [monitorId], client);
    return rows.map(mapRowToGroupClassRecord);
  }

  /**
   * Reassigns the specified ACTIVE, non-deleted group classes from one monitor to another.
   * Callers must pass the IDs already locked by `listActiveByMonitorForUpdate` so a class
   * committed after that lock is not migrated without its pending-order pre-check.
   * Returned records are sorted deterministically by class ID.
   */
  async reassignActiveClassesToMonitor(
    fromMonitorId: string,
    toMonitorId: string,
    classIds: string[],
    client: PoolClient
  ): Promise<GroupClassRecord[]> {
    if (!client) {
      throw new Error('reassignActiveClassesToMonitor requires an active transaction client');
    }
    if (classIds.length === 0) {
      return [];
    }

    const sql = `
      UPDATE ${this.fullTableName}
      SET monitor_profile_id = $2,
          updated_at = NOW()
      WHERE id = ANY($3::text[])
        AND monitor_profile_id = $1
        AND status = 'ACTIVE'
        AND deleted_at IS NULL
      RETURNING *;
    `;

    const rows = await this.executeQuery<GroupClassRow>(
      sql,
      [fromMonitorId, toMonitorId, classIds],
      client
    );
    return rows
      .map(mapRowToGroupClassRecord)
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  }

  /**
   * Transitions an ACTIVE group class to ARCHIVED terminal state.
   */
  async markArchived(id: string, client?: PoolClient): Promise<GroupClassRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'ARCHIVED',
          archived_at = NOW(),
          auto_renewal_paused = TRUE,
          updated_at = NOW()
      WHERE id = $1 AND status = 'ACTIVE' AND deleted_at IS NULL
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<GroupClassRow>(sql, [id], client);
    return row ? mapRowToGroupClassRecord(row) : null;
  }

  /**
   * Transitions an ACTIVE group class to DISSOLVED_EARLY terminal state with settlement metadata.
   */
  async markDissolvedEarly(
    id: string,
    data: DissolveGroupClassDbInput,
    client?: PoolClient
  ): Promise<GroupClassRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'DISSOLVED_EARLY',
          dissolve_reason = $2,
          dissolve_disposition = $3,
          dissolve_remark = $4,
          dissolved_at = NOW(),
          updated_at = NOW()
      WHERE id = $1 AND status = 'ACTIVE' AND deleted_at IS NULL
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      data.dissolveReason,
      data.dissolveDisposition,
      data.dissolveRemark,
    ];

    const row = await this.executeQuerySingle<GroupClassRow>(sql, params, client);
    return row ? mapRowToGroupClassRecord(row) : null;
  }

  /**
   * Checks whether any group class references the teacher (all-time, including soft-deleted).
   * Used by inactive teacher deletion guard.
   */
  async existsAnyByTeacherId(teacherId: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE teacher_profile_id = $1
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(sql, [teacherId], client);
    return Boolean(row);
  }
}
