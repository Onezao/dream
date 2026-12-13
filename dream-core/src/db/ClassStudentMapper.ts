/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import {
  BindClassStudentDbInput,
  ClassStudentRecord,
  ClassStudentRow,
  ClassStudentStatus,
  mapRowToClassStudentRecord,
} from '../types/classCourseware.types.js';

interface ClassIdRow extends QueryResultRow {
  class_id: string;
}

interface StudentGroupMembershipRow extends QueryResultRow {
  class_id: string;
  status: string;
  bound_at: Date | string | null;
  unbound_at: Date | string | null;
}

export interface StudentGroupMembershipSummary {
  classId: string;
  status: string;
  boundAt: Date | null;
  unboundAt: Date | null;
}

/**
 * Single-table mapper for `dream.class_students`.
 */
export class ClassStudentMapper extends BaseMapper<ClassStudentRow> {
  protected readonly tableName = 'class_students';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Creates a new ACTIVE student membership binding inside a group class.
   */
  async bindStudent(
    data: BindClassStudentDbInput,
    client?: PoolClient
  ): Promise<ClassStudentRecord> {
    const id = data.id || generateShortUuid();
    const boundAt = data.boundAt ?? new Date();

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        class_id,
        student_profile_id,
        status,
        bound_by,
        bound_at,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, 'ACTIVE', $4, $5, NOW(), NOW()
      )
      RETURNING *;
    `;

    const params: unknown[] = [id, data.classId, data.studentProfileId, data.boundBy, boundAt];
    const row = await this.executeQuerySingle<ClassStudentRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to bind student to class: no row returned');
    }
    return mapRowToClassStudentRecord(row);
  }

  /**
   * Marks an ACTIVE student membership in a class as REMOVED.
   */
  async removeStudent(
    classId: string,
    studentProfileId: string,
    unboundBy: string | null,
    client?: PoolClient
  ): Promise<ClassStudentRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'REMOVED',
          unbound_by = $3,
          unbound_at = NOW(),
          updated_at = NOW()
      WHERE class_id = $1
        AND student_profile_id = $2
        AND status = 'ACTIVE'
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<ClassStudentRow>(
      sql,
      [classId, studentProfileId, unboundBy],
      client
    );
    return row ? mapRowToClassStudentRecord(row) : null;
  }

  /**
   * Transitions all ACTIVE memberships of a class to CLASS_ARCHIVED_READONLY.
   */
  async archiveActiveMembersByClass(
    classId: string,
    unboundBy: string | null,
    client?: PoolClient
  ): Promise<ClassStudentRecord[]> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'CLASS_ARCHIVED_READONLY',
          unbound_by = $2,
          unbound_at = NOW(),
          updated_at = NOW()
      WHERE class_id = $1
        AND status = 'ACTIVE'
      RETURNING *;
    `;

    const rows = await this.executeQuery<ClassStudentRow>(sql, [classId, unboundBy], client);
    return rows.map(mapRowToClassStudentRecord);
  }

  /**
   * Marks all ACTIVE class memberships of a student as REMOVED (e.g., on student archive/deletion).
   */
  async removeActiveMembershipsByStudent(
    studentProfileId: string,
    unboundBy: string | null,
    client?: PoolClient
  ): Promise<ClassStudentRecord[]> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'REMOVED',
          unbound_by = $2,
          unbound_at = NOW(),
          updated_at = NOW()
      WHERE student_profile_id = $1
        AND status = 'ACTIVE'
      RETURNING *;
    `;

    const rows = await this.executeQuery<ClassStudentRow>(
      sql,
      [studentProfileId, unboundBy],
      client
    );
    return rows.map(mapRowToClassStudentRecord);
  }

  /**
   * Lists class student memberships by class ID, optionally filtered by statuses.
   */
  async listByClassId(
    classId: string,
    statuses?: ClassStudentStatus[],
    client?: PoolClient
  ): Promise<ClassStudentRecord[]> {
    if (statuses && statuses.length === 0) {
      return [];
    }

    const sql = statuses
      ? `
        SELECT *
        FROM ${this.fullTableName}
        WHERE class_id = $1 AND status = ANY($2::text[])
        ORDER BY bound_at ASC, id ASC;
      `
      : `
        SELECT *
        FROM ${this.fullTableName}
        WHERE class_id = $1
        ORDER BY bound_at ASC, id ASC;
      `;

    const params: unknown[] = statuses ? [classId, statuses] : [classId];
    const rows = await this.executeQuery<ClassStudentRow>(sql, params, client);
    return rows.map(mapRowToClassStudentRecord);
  }

  /**
   * Lists distinct class IDs where the student currently holds an ACTIVE membership.
   */
  async listActiveClassIdsByStudent(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<string[]> {
    const sql = `
      SELECT class_id
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1 AND status = 'ACTIVE'
      ORDER BY bound_at ASC, id ASC;
    `;

    const rows = await this.executeQuery<ClassIdRow>(sql, [studentProfileId], client);
    return rows.map((row) => row.class_id);
  }

  /**
   * Lists ACTIVE and CLASS_ARCHIVED_READONLY group memberships for a student with bound/unbound timestamps.
   */
  async listStudentGroupMemberships(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<StudentGroupMembershipSummary[]> {
    const sql = `
      SELECT class_id, status, bound_at, unbound_at
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1
        AND status IN ('ACTIVE', 'CLASS_ARCHIVED_READONLY')
      ORDER BY bound_at ASC, id ASC;
    `;

    const rows = await this.executeQuery<StudentGroupMembershipRow>(
      sql,
      [studentProfileId],
      client
    );
    return rows.map((row) => ({
      classId: row.class_id,
      status: row.status,
      boundAt: row.bound_at ? (row.bound_at instanceof Date ? row.bound_at : new Date(row.bound_at)) : null,
      unboundAt: row.unbound_at
        ? row.unbound_at instanceof Date
          ? row.unbound_at
          : new Date(row.unbound_at)
        : null,
    }));
  }

  /**
   * Counts currently ACTIVE student memberships in a class.
   */
  async countActiveByClassId(classId: string, client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE class_id = $1 AND status = 'ACTIVE';
    `;

    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [classId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }
}
