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
   * Checks whether a student is an ACTIVE member of a non-deleted ACTIVE group class
   * whose primary teacher is the given teacher profile.
   */
  async hasActiveMembershipUnderTeacher(
    studentProfileId: string,
    teacherProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} cs
      JOIN dream.classes c ON c.id = cs.class_id
      WHERE cs.student_profile_id = $1
        AND cs.status = 'ACTIVE'
        AND c.teacher_profile_id = $2
        AND c.status = 'ACTIVE'
        AND c.deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [studentProfileId, teacherProfileId],
      client
    );
    return Boolean(row);
  }

  /**
   * Checks whether a class has at least one ACTIVE member whose parent account is the given account.
   */
  async hasActiveMemberForParentAccount(
    classId: string,
    parentAccountId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} cs
      JOIN dream.student_profiles sp ON sp.id = cs.student_profile_id
      WHERE cs.class_id = $1
        AND cs.status = 'ACTIVE'
        AND sp.account_id = $2
        AND sp.deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [classId, parentAccountId],
      client
    );
    return Boolean(row);
  }

  /**
   * Checks whether a class has a readable member (ACTIVE or archived read-only) whose parent
   * account is the given account. Archived members retain read-only history access.
   */
  async hasReadableMemberForParentAccount(
    classId: string,
    parentAccountId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} cs
      JOIN dream.student_profiles sp ON sp.id = cs.student_profile_id
      WHERE cs.class_id = $1
        AND cs.status IN ('ACTIVE', 'CLASS_ARCHIVED_READONLY')
        AND sp.account_id = $2
        AND sp.deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [classId, parentAccountId],
      client
    );
    return Boolean(row);
  }

  /**
   * Checks whether a student is an ACTIVE member of a non-deleted ACTIVE group class
   * whose owning monitor profile is the given monitor.
   */
  async hasActiveMembershipUnderMonitor(
    studentProfileId: string,
    monitorProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} cs
      JOIN dream.classes c ON c.id = cs.class_id
      WHERE cs.student_profile_id = $1
        AND cs.status = 'ACTIVE'
        AND c.monitor_profile_id = $2
        AND c.status = 'ACTIVE'
        AND c.deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [studentProfileId, monitorProfileId],
      client
    );
    return Boolean(row);
  }

  /**
   * Checks whether a student is an ACTIVE member of a non-deleted ACTIVE group class that
   * has an uncompleted SCHEDULED lesson held by the given teacher. `current_teacher_id`
   * is authoritative once a substitute takes over, falling back to the original teacher.
   */
  async hasActiveMembershipInScheduledClassForTeacher(
    studentProfileId: string,
    teacherProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} cs
      JOIN dream.classes c ON c.id = cs.class_id
      JOIN dream.timeslots ts ON ts.class_id = c.id
      WHERE cs.student_profile_id = $1
        AND cs.status = 'ACTIVE'
        AND c.status = 'ACTIVE'
        AND c.deleted_at IS NULL
        AND ts.slot_kind = 'GROUP'
        AND ts.status = 'SCHEDULED'
        AND COALESCE(ts.current_teacher_id, ts.original_teacher_id) = $2
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [studentProfileId, teacherProfileId],
      client
    );
    return Boolean(row);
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

  /**
   * Batch-counts ACTIVE student memberships for the given class IDs.
   */
  async countActiveByClassIds(
    classIds: string[],
    client?: PoolClient
  ): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (classIds.length === 0) {
      return counts;
    }

    const sql = `
      SELECT class_id, COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE class_id = ANY($1::text[]) AND status = 'ACTIVE'
      GROUP BY class_id;
    `;

    const rows = await this.executeQuery<
      QueryResultRow & { class_id: string; cnt: number | string }
    >(sql, [classIds], client);
    for (const row of rows) {
      counts.set(row.class_id, Number(row.cnt));
    }
    return counts;
  }

  /**
   * Batch-lists ACTIVE student memberships matching the given class IDs and student profile IDs.
   */
  async listActiveStudentIdsByClassesAndStudents(
    classIds: string[],
    studentProfileIds: string[],
    client?: PoolClient
  ): Promise<{ classId: string; studentProfileId: string }[]> {
    if (classIds.length === 0 || studentProfileIds.length === 0) {
      return [];
    }

    const sql = `
      SELECT class_id, student_profile_id
      FROM ${this.fullTableName}
      WHERE class_id = ANY($1::text[])
        AND student_profile_id = ANY($2::text[])
        AND status = 'ACTIVE'
      ORDER BY class_id ASC, student_profile_id ASC;
    `;

    const rows = await this.executeQuery<
      QueryResultRow & { class_id: string; student_profile_id: string }
    >(sql, [classIds, studentProfileIds], client);
    return rows.map((row) => ({
      classId: row.class_id,
      studentProfileId: row.student_profile_id,
    }));
  }

  /**
   * Checks whether any of the given students has ever been bound to a group class
   * regardless of membership status (ACTIVE, CLASS_ARCHIVED_READONLY, REMOVED).
   * Single-table probe used by ParentBrowseGateService.
   */
  async hasAnyBindingByStudentIds(
    studentProfileIds: string[],
    client?: PoolClient
  ): Promise<boolean> {
    if (studentProfileIds.length === 0) {
      return false;
    }
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE student_profile_id = ANY($1::varchar[])
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(sql, [studentProfileIds], client);
    return Boolean(row);
  }

  /**
   * Checks whether a student currently holds an ACTIVE membership in any
   * ACTIVE, non-deleted group class.
   */
  async hasActiveGroupClassMembership(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} cs
      JOIN dream.classes c ON c.id = cs.class_id
      WHERE cs.student_profile_id = $1
        AND cs.status = 'ACTIVE'
        AND c.status = 'ACTIVE'
        AND c.deleted_at IS NULL
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(sql, [studentProfileId], client);
    return Boolean(row);
  }

  /**
   * Batch-fetches the latest group-class exit timestamp (`unbound_at`) per student
   * across REMOVED and CLASS_ARCHIVED_READONLY memberships.
   */
  async findLatestClassExitAtByStudentIds(
    studentProfileIds: string[],
    client?: PoolClient
  ): Promise<Map<string, Date>> {
    const result = new Map<string, Date>();
    if (studentProfileIds.length === 0) {
      return result;
    }
    const sql = `
      SELECT student_profile_id, MAX(unbound_at) AS latest_exit_at
      FROM ${this.fullTableName}
      WHERE student_profile_id = ANY($1::varchar[])
        AND status IN ('REMOVED', 'CLASS_ARCHIVED_READONLY')
        AND unbound_at IS NOT NULL
      GROUP BY student_profile_id;
    `;
    const rows = await this.executeQuery<
      QueryResultRow & { student_profile_id: string; latest_exit_at: Date | string }
    >(sql, [studentProfileIds], client);
    for (const row of rows) {
      const date =
        row.latest_exit_at instanceof Date ? row.latest_exit_at : new Date(row.latest_exit_at);
      result.set(row.student_profile_id, date);
    }
    return result;
  }
}
