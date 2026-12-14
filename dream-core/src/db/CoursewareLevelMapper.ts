/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import {
  CoursewareLevelRecord,
  CoursewareLevelRow,
  CreateCoursewareLevelDbInput,
  UpdateCoursewareLevelDbInput,
  mapRowToCoursewareLevelRecord,
} from '../types/classCourseware.types.js';

/**
 * Single-table mapper for `dream.courseware_levels`.
 */
export class CoursewareLevelMapper extends BaseMapper<CoursewareLevelRow> {
  protected readonly tableName = 'courseware_levels';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Creates a new courseware level record.
   */
  async create(
    data: CreateCoursewareLevelDbInput,
    client?: PoolClient
  ): Promise<CoursewareLevelRecord> {
    const id = data.id || generateShortUuid();
    const sortOrder = data.sortOrder ?? 0;
    const sampleImageKeysJson = JSON.stringify(data.sampleImageKeys ?? []);
    const status = data.status ?? 'ACTIVE';

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        courseware_id,
        name_en,
        sort_order,
        sample_image_keys,
        status,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5::jsonb, $6, NOW(), NOW()
      )
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      data.coursewareId,
      data.nameEn,
      sortOrder,
      sampleImageKeysJson,
      status,
    ];

    const row = await this.executeQuerySingle<CoursewareLevelRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to create courseware level record: no row returned');
    }
    return mapRowToCoursewareLevelRecord(row);
  }

  /**
   * Finds a non-deleted courseware level by ID.
   */
  async findById(id: string, client?: PoolClient): Promise<CoursewareLevelRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1 AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<CoursewareLevelRow>(sql, [id], client);
    return row ? mapRowToCoursewareLevelRecord(row) : null;
  }

  /**
   * Batch-loads non-deleted courseware levels by ID.
   */
  async findByIds(
    ids: string[],
    client?: PoolClient
  ): Promise<Map<string, CoursewareLevelRecord>> {
    const result = new Map<string, CoursewareLevelRecord>();
    if (ids.length === 0) {
      return result;
    }

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = ANY($1::text[])
        AND deleted_at IS NULL;
    `;

    const rows = await this.executeQuery<CoursewareLevelRow>(sql, [ids], client);
    for (const row of rows) {
      const record = mapRowToCoursewareLevelRecord(row);
      result.set(record.id, record);
    }
    return result;
  }

  /**
   * Lists non-deleted levels for a courseware ordered by sort_order ASC, id ASC.
   */
  async listByCoursewareId(
    coursewareId: string,
    activeOnly: boolean = false,
    client?: PoolClient
  ): Promise<CoursewareLevelRecord[]> {
    const sql = activeOnly
      ? `
        SELECT *
        FROM ${this.fullTableName}
        WHERE courseware_id = $1 AND status = 'ACTIVE' AND deleted_at IS NULL
        ORDER BY sort_order ASC, id ASC;
      `
      : `
        SELECT *
        FROM ${this.fullTableName}
        WHERE courseware_id = $1 AND deleted_at IS NULL
        ORDER BY sort_order ASC, id ASC;
      `;

    const rows = await this.executeQuery<CoursewareLevelRow>(sql, [coursewareId], client);
    return rows.map(mapRowToCoursewareLevelRecord);
  }

  /**
   * Counts non-deleted levels for a courseware.
   */
  async countByCoursewareId(coursewareId: string, client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE courseware_id = $1 AND deleted_at IS NULL;
    `;

    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [coursewareId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Updates mutable courseware level fields.
   */
  async updateLevel(
    id: string,
    data: UpdateCoursewareLevelDbInput,
    client?: PoolClient
  ): Promise<CoursewareLevelRecord | null> {
    const setClauses: string[] = [];
    const params: unknown[] = [id];
    let paramIndex = 2;

    if (data.nameEn !== undefined) {
      setClauses.push(`name_en = $${paramIndex++}`);
      params.push(data.nameEn);
    }
    if (data.sortOrder !== undefined) {
      setClauses.push(`sort_order = $${paramIndex++}`);
      params.push(data.sortOrder);
    }
    if (data.sampleImageKeys !== undefined) {
      setClauses.push(`sample_image_keys = $${paramIndex++}::jsonb`);
      params.push(JSON.stringify(data.sampleImageKeys));
    }
    if (data.status !== undefined) {
      setClauses.push(`status = $${paramIndex++}`);
      params.push(data.status);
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

    const row = await this.executeQuerySingle<CoursewareLevelRow>(sql, params, client);
    return row ? mapRowToCoursewareLevelRecord(row) : null;
  }

  /**
   * Soft-deletes a courseware level record.
   */
  async softDelete(id: string, client?: PoolClient): Promise<boolean> {
    return super.softDelete(id, client);
  }
}
