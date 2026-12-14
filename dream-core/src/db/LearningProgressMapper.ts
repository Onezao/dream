/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import {
  BindLearningProgressDbInput,
  LearningProgressRecord,
  LearningProgressRow,
  LearningProgressTargetType,
  LearningProgressUpdateAuditMeta,
  mapRowToLearningProgressRecord,
} from '../types/classCourseware.types.js';

/**
 * Single-table mapper for `dream.learning_progress`.
 */
export class LearningProgressMapper extends BaseMapper<LearningProgressRow> {
  protected readonly tableName = 'learning_progress';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Binds a courseware to a STUDENT or CLASS target as a new ACTIVE learning progress record.
   */
  async bindCourseware(
    data: BindLearningProgressDbInput,
    client?: PoolClient
  ): Promise<LearningProgressRecord> {
    const id = data.id || generateShortUuid();
    const currentLevelId = data.currentLevelId ?? null;
    const processNote = data.processNote ?? '';
    const sortOrder = data.sortOrder ?? 0;
    const lastUpdatedByAccountId = data.lastUpdatedByAccountId ?? null;
    const lastUpdatedByRole = data.lastUpdatedByRole ?? null;
    const lastUpdatedAt = data.lastUpdatedAt ?? null;
    const lastTeacherUpdatedAt = data.lastTeacherUpdatedAt ?? null;
    const primaryTeacherProfileId = data.primaryTeacherProfileId ?? null;
    const teacherUpdateStatsJson = JSON.stringify(data.teacherUpdateStats ?? {});
    const boundAt = data.boundAt ?? new Date();

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        target_type,
        target_id,
        courseware_id,
        current_level_id,
        process_note,
        status,
        sort_order,
        version,
        last_updated_by_account_id,
        last_updated_by_role,
        last_updated_at,
        last_teacher_updated_at,
        primary_teacher_profile_id,
        teacher_update_stats,
        bound_at,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, 'ACTIVE', $7, 1,
        $8, $9, $10, $11, $12, $13::jsonb, $14, NOW(), NOW()
      )
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      data.targetType,
      data.targetId,
      data.coursewareId,
      currentLevelId,
      processNote,
      sortOrder,
      lastUpdatedByAccountId,
      lastUpdatedByRole,
      lastUpdatedAt,
      lastTeacherUpdatedAt,
      primaryTeacherProfileId,
      teacherUpdateStatsJson,
      boundAt,
    ];

    const row = await this.executeQuerySingle<LearningProgressRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to bind courseware learning progress: no row returned');
    }
    return mapRowToLearningProgressRecord(row);
  }

  /**
   * Transitions an ACTIVE learning progress binding to REMOVED.
   */
  async removeBinding(id: string, client?: PoolClient): Promise<LearningProgressRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'REMOVED',
          removed_at = NOW(),
          updated_at = NOW()
      WHERE id = $1 AND status = 'ACTIVE'
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<LearningProgressRow>(sql, [id], client);
    return row ? mapRowToLearningProgressRecord(row) : null;
  }

  /**
   * Lists all ACTIVE learning progress bindings for a target ordered by sort_order ASC, bound_at ASC, id ASC.
   */
  async listActiveByTarget(
    targetType: LearningProgressTargetType,
    targetId: string,
    client?: PoolClient
  ): Promise<LearningProgressRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE target_type = $1
        AND target_id = $2
        AND status = 'ACTIVE'
      ORDER BY sort_order ASC, bound_at ASC, id ASC;
    `;

    const rows = await this.executeQuery<LearningProgressRow>(sql, [targetType, targetId], client);
    return rows.map(mapRowToLearningProgressRecord);
  }

  /**
   * Batch-lists ACTIVE learning progress bindings for multiple targets of the same type,
   * ordered by target_id ASC, sort_order ASC, bound_at ASC, id ASC.
   */
  async listActiveByTargets(
    targetType: LearningProgressTargetType,
    targetIds: string[],
    client?: PoolClient
  ): Promise<LearningProgressRecord[]> {
    if (targetIds.length === 0) {
      return [];
    }

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE target_type = $1
        AND target_id = ANY($2::text[])
        AND status = 'ACTIVE'
      ORDER BY target_id ASC, sort_order ASC, bound_at ASC, id ASC;
    `;

    const rows = await this.executeQuery<LearningProgressRow>(
      sql,
      [targetType, targetIds],
      client
    );
    return rows.map(mapRowToLearningProgressRecord);
  }

  /**
   * Finds a learning progress record by ID.
   */
  async findById(id: string, client?: PoolClient): Promise<LearningProgressRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<LearningProgressRow>(sql, [id], client);
    return row ? mapRowToLearningProgressRecord(row) : null;
  }

  /**
   * Acquires a row-level FOR UPDATE lock on a learning progress record inside a transaction.
   */
  async findByIdForUpdate(id: string, client: PoolClient): Promise<LearningProgressRecord | null> {
    if (!client) {
      throw new Error('findByIdForUpdate requires an active transaction client');
    }

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1
      FOR UPDATE;
    `;

    const row = await this.executeQuerySingle<LearningProgressRow>(sql, [id], client);
    return row ? mapRowToLearningProgressRecord(row) : null;
  }

  /**
   * Atomically updates current_level_id, process_note, and audit metadata with optimistic version locking.
   * Returns null if version does not match or binding is no longer ACTIVE.
   */
  async updateProgressOptimistic(
    id: string,
    currentLevelId: string | null,
    processNote: string,
    expectedVersion: number,
    auditMeta: LearningProgressUpdateAuditMeta,
    client?: PoolClient
  ): Promise<LearningProgressRecord | null> {
    const lastUpdatedAt = auditMeta.lastUpdatedAt ?? new Date();
    const setClauses: string[] = [
      'current_level_id = $2',
      'process_note = $3',
      'version = version + 1',
      'last_updated_by_account_id = $4',
      'last_updated_by_role = $5',
      'last_updated_at = $6',
      'updated_at = NOW()',
    ];

    const params: unknown[] = [
      id,
      currentLevelId,
      processNote,
      auditMeta.lastUpdatedByAccountId,
      auditMeta.lastUpdatedByRole,
      lastUpdatedAt,
    ];
    let paramIndex = 7;

    if (auditMeta.lastTeacherUpdatedAt !== undefined) {
      setClauses.push(`last_teacher_updated_at = $${paramIndex++}`);
      params.push(auditMeta.lastTeacherUpdatedAt);
    }

    if (auditMeta.primaryTeacherProfileId !== undefined) {
      setClauses.push(`primary_teacher_profile_id = $${paramIndex++}`);
      params.push(auditMeta.primaryTeacherProfileId);
    }

    if (auditMeta.teacherUpdateStats !== undefined) {
      setClauses.push(`teacher_update_stats = $${paramIndex++}::jsonb`);
      params.push(JSON.stringify(auditMeta.teacherUpdateStats));
    }

    const expectedVersionParam = `$${paramIndex++}`;
    params.push(expectedVersion);

    const sql = `
      UPDATE ${this.fullTableName}
      SET ${setClauses.join(', ')}
      WHERE id = $1
        AND version = ${expectedVersionParam}
        AND status = 'ACTIVE'
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<LearningProgressRow>(sql, params, client);
    return row ? mapRowToLearningProgressRecord(row) : null;
  }

  /**
   * Updates sort_order for an ACTIVE learning progress binding.
   */
  async updateSortOrder(
    id: string,
    sortOrder: number,
    client?: PoolClient
  ): Promise<LearningProgressRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET sort_order = $2,
          updated_at = NOW()
      WHERE id = $1 AND status = 'ACTIVE'
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<LearningProgressRow>(sql, [id, sortOrder], client);
    return row ? mapRowToLearningProgressRecord(row) : null;
  }

  /**
   * Checks whether any learning progress row (ACTIVE or REMOVED) references a courseware ID.
   */
  async existsAnyByCoursewareId(coursewareId: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE courseware_id = $1
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<QueryResultRow>(sql, [coursewareId], client);
    return Boolean(row);
  }

  /**
   * Checks whether any learning progress row references a courseware level ID.
   */
  async existsAnyByLevelId(levelId: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE current_level_id = $1
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<QueryResultRow>(sql, [levelId], client);
    return Boolean(row);
  }
}
