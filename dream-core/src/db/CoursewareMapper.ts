/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import {
  CoursewareRecord,
  CoursewareRow,
  CoursewareStatus,
  CreateCoursewareDbInput,
  UpdateCoursewareDbInput,
  mapRowToCoursewareRecord,
} from '../types/classCourseware.types.js';

/**
 * Single-table mapper for `dream.coursewares`.
 */
export class CoursewareMapper extends BaseMapper<CoursewareRow> {
  protected readonly tableName = 'coursewares';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Creates a new courseware catalog entry (defaults to DISABLED status).
   */
  async create(data: CreateCoursewareDbInput, client?: PoolClient): Promise<CoursewareRecord> {
    const id = data.id || generateShortUuid();
    const introZh = data.introZh ?? '';
    const introEn = data.introEn ?? '';
    const coverKey = data.coverKey ?? null;
    const status = data.status ?? 'DISABLED';

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        name_zh,
        name_en,
        intro_zh,
        intro_en,
        cover_key,
        status,
        created_by,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW()
      )
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      data.nameZh,
      data.nameEn,
      introZh,
      introEn,
      coverKey,
      status,
      data.createdBy,
    ];

    const row = await this.executeQuerySingle<CoursewareRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to create courseware record: no row returned');
    }
    return mapRowToCoursewareRecord(row);
  }

  /**
   * Finds a non-deleted courseware by ID.
   */
  async findById(id: string, client?: PoolClient): Promise<CoursewareRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1 AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<CoursewareRow>(sql, [id], client);
    return row ? mapRowToCoursewareRecord(row) : null;
  }

  /**
   * Batch-loads non-deleted coursewares by ID.
   */
  async findByIds(ids: string[], client?: PoolClient): Promise<Map<string, CoursewareRecord>> {
    const result = new Map<string, CoursewareRecord>();
    if (ids.length === 0) {
      return result;
    }

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = ANY($1::text[])
        AND deleted_at IS NULL;
    `;

    const rows = await this.executeQuery<CoursewareRow>(sql, [ids], client);
    for (const row of rows) {
      const record = mapRowToCoursewareRecord(row);
      result.set(record.id, record);
    }
    return result;
  }

  /**
   * Checks whether name_zh or name_en already exists (trimmed, case-insensitive) among non-deleted coursewares.
   */
  async existsNameCaseInsensitive(
    nameZh?: string | null,
    nameEn?: string | null,
    excludeCoursewareId?: string,
    client?: PoolClient
  ): Promise<boolean> {
    const namePredicates: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    if (nameZh !== undefined && nameZh !== null) {
      namePredicates.push(`LOWER(BTRIM(name_zh)) = LOWER(BTRIM($${paramIndex++}))`);
      params.push(nameZh);
    }

    if (nameEn !== undefined && nameEn !== null) {
      namePredicates.push(`LOWER(BTRIM(name_en)) = LOWER(BTRIM($${paramIndex++}))`);
      params.push(nameEn);
    }

    if (namePredicates.length === 0) {
      return false;
    }

    const excludeClause = excludeCoursewareId ? `AND id <> $${paramIndex++}` : '';
    if (excludeCoursewareId) {
      params.push(excludeCoursewareId);
    }

    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE deleted_at IS NULL
        AND (${namePredicates.join(' OR ')})
        ${excludeClause}
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<QueryResultRow>(sql, params, client);
    return Boolean(row);
  }

  /**
   * Lists non-deleted coursewares, optionally filtered by status.
   */
  async listAll(
    statusFilter?: CoursewareStatus | null,
    client?: PoolClient
  ): Promise<CoursewareRecord[]> {
    const sql = statusFilter
      ? `
        SELECT *
        FROM ${this.fullTableName}
        WHERE deleted_at IS NULL AND status = $1
        ORDER BY created_at DESC, id DESC;
      `
      : `
        SELECT *
        FROM ${this.fullTableName}
        WHERE deleted_at IS NULL
        ORDER BY created_at DESC, id DESC;
      `;

    const params: unknown[] = statusFilter ? [statusFilter] : [];
    const rows = await this.executeQuery<CoursewareRow>(sql, params, client);
    return rows.map(mapRowToCoursewareRecord);
  }

  /**
   * Updates mutable courseware fields.
   */
  async updateCourseware(
    id: string,
    data: UpdateCoursewareDbInput,
    client?: PoolClient
  ): Promise<CoursewareRecord | null> {
    const setClauses: string[] = [];
    const params: unknown[] = [id];
    let paramIndex = 2;

    if (data.nameZh !== undefined) {
      setClauses.push(`name_zh = $${paramIndex++}`);
      params.push(data.nameZh);
    }
    if (data.nameEn !== undefined) {
      setClauses.push(`name_en = $${paramIndex++}`);
      params.push(data.nameEn);
    }
    if (data.introZh !== undefined) {
      setClauses.push(`intro_zh = $${paramIndex++}`);
      params.push(data.introZh);
    }
    if (data.introEn !== undefined) {
      setClauses.push(`intro_en = $${paramIndex++}`);
      params.push(data.introEn);
    }
    if (data.coverKey !== undefined) {
      setClauses.push(`cover_key = $${paramIndex++}`);
      params.push(data.coverKey);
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

    const row = await this.executeQuerySingle<CoursewareRow>(sql, params, client);
    return row ? mapRowToCoursewareRecord(row) : null;
  }

  /**
   * Soft-deletes a courseware record.
   */
  async softDelete(id: string, client?: PoolClient): Promise<boolean> {
    return super.softDelete(id, client);
  }
}
