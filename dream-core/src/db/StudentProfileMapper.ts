/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { generateShortUuid, DatabaseService } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import {
  StudentProfileRow,
  StudentProfileRecord,
  StudentMonitorAssociationRecord,
  StudentArchiveReasonType,
  PreferredScheduleSlot,
  CreateStudentProfileDbInput,
  UpdateStudentProfileDbInput,
  formatBirthDate,
  mapRowToStudentProfileRecord,
  parsePreferredScheduleSlots,
} from '../types/studentProfile.types.js';

export interface StudentProfileMinimal {
  id: string;
  nickname: string;
  avatarKey: string | null;
}

export type AdminTrialSegment = 'inTrial' | 'pendingClaim' | 'converted' | 'archived';

export interface AdminTrialSegmentEntry {
  segment: AdminTrialSegment;
  record: StudentProfileRecord;
}

interface AdminTrialSegmentRow extends StudentProfileRow {
  segment: AdminTrialSegment;
}

interface StudentProfileMinimalRow extends QueryResultRow {
  id: string;
  nickname: string;
  avatar_key: string | null;
}

interface StudentMonitorAssociationRow extends QueryResultRow {
  student_profile_id: string;
  monitor_profile_id: string;
  display_name: string;
  relation: StudentMonitorAssociationRecord['relation'];
}

export interface OrderStudentCandidateRow extends QueryResultRow {
  id: string;
  nickname: string;
  status: 'ACTIVE' | 'UNBOUND';
  raw_contact?: string | null;
}

export interface OrderStudentCandidateRecord {
  id: string;
  nickname: string;
  status: 'ACTIVE' | 'UNBOUND';
  contactPhoneLast4?: string | null;
}

export interface AvailabilityStudentCandidateRow extends QueryResultRow {
  id: string;
  nickname: string;
  status: 'ACTIVE' | 'UNBOUND';
  trial_owner_monitor_id: string | null;
  preferred_schedule_slots: PreferredScheduleSlot[] | string;
}

export interface AvailabilityStudentCandidateRecord {
  id: string;
  nickname: string;
  status: 'ACTIVE' | 'UNBOUND';
  trialOwnerMonitorId: string | null;
  preferredScheduleSlots: PreferredScheduleSlot[];
}

function mapRowToAvailabilityCandidate(
  row: AvailabilityStudentCandidateRow
): AvailabilityStudentCandidateRecord {
  return {
    id: row.id,
    nickname: row.nickname,
    status: row.status === 'UNBOUND' ? 'UNBOUND' : 'ACTIVE',
    trialOwnerMonitorId: row.trial_owner_monitor_id ?? null,
    preferredScheduleSlots: parsePreferredScheduleSlots(row.preferred_schedule_slots),
  };
}

export class StudentProfileMapper extends BaseMapper<StudentProfileRow> {
  protected readonly tableName = 'student_profiles';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Creates a student profile record.
   * Positional parameters $1..$11 are preserved for backward compatibility.
   */
  async create(
    data: CreateStudentProfileDbInput,
    client?: PoolClient
  ): Promise<StudentProfileRecord> {
    const id = data.id || generateShortUuid();
    const gender = data.gender || 'undisclosed';
    const birthDate = formatBirthDate(data.birthDate);
    const avatarKey = data.avatarKey ?? null;
    const preferredCourseTypeIdsJson = JSON.stringify(data.preferredCourseTypeIds ?? []);
    const status = data.status ?? (data.accountId ? 'ACTIVE' : 'UNBOUND');
    const nicknameSuffix = data.nicknameSuffix ?? '';
    const preferredScheduleSlotsJson = JSON.stringify(data.preferredScheduleSlots ?? []);
    const studentNote = data.studentNote ?? '';
    const trialOwnerMonitorId = data.trialOwnerMonitorId ?? null;
    const trialContact = data.trialContact ?? null;
    const contactInfo = data.contactInfo ?? data.trialContact ?? '';
    const classinQrKey = data.classinQrKey ?? null;

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        account_id,
        real_name,
        english_name,
        surname_initial,
        age,
        nickname,
        gender,
        birth_date,
        avatar_key,
        preferred_course_type_ids,
        status,
        nickname_suffix,
        preferred_schedule_slots,
        student_note,
        trial_owner_monitor_id,
        trial_contact,
        contact_info,
        classin_qr_key,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb,
        $12, $13, $14::jsonb, $15, $16, $17, $18, $19, NOW(), NOW()
      )
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      data.accountId,
      data.realName,
      data.englishName,
      data.surnameInitial,
      data.age,
      data.nickname,
      gender,
      birthDate,
      avatarKey,
      preferredCourseTypeIdsJson,
      status,
      nicknameSuffix,
      preferredScheduleSlotsJson,
      studentNote,
      trialOwnerMonitorId,
      trialContact,
      contactInfo,
      classinQrKey,
    ];

    const row = await this.executeQuerySingle<StudentProfileRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to create student profile record: no row returned');
    }

    return mapRowToStudentProfileRecord(row);
  }

  /**
   * Finds an active (non-deleted) student profile by ID.
   */
  async findById(id: string, client?: PoolClient): Promise<StudentProfileRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1 AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<StudentProfileRow>(sql, [id], client);
    return row ? mapRowToStudentProfileRecord(row) : null;
  }

  /**
   * Batch-loads active (non-deleted) student profiles by IDs.
   */
  async findByIds(
    ids: string[],
    client?: PoolClient
  ): Promise<Map<string, StudentProfileRecord>> {
    const result = new Map<string, StudentProfileRecord>();
    if (ids.length === 0) {
      return result;
    }

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = ANY($1::text[])
        AND deleted_at IS NULL;
    `;
    const rows = await this.executeQuery<StudentProfileRow>(sql, [ids], client);
    for (const row of rows) {
      const record = mapRowToStudentProfileRecord(row);
      result.set(record.id, record);
    }
    return result;
  }

  /**
   * Batch-loads minimal student profile summaries (id and nickname ONLY, never real_name).
   */
  async findMinimalByIds(
    ids: string[],
    client?: PoolClient
  ): Promise<Map<string, { id: string; nickname: string }>> {
    const result = new Map<string, { id: string; nickname: string }>();
    if (ids.length === 0) {
      return result;
    }

    const sql = `
      SELECT id, nickname
      FROM ${this.fullTableName}
      WHERE id = ANY($1::text[])
        AND deleted_at IS NULL;
    `;
    const rows = await this.executeQuery<QueryResultRow & { id: string; nickname: string }>(
      sql,
      [ids],
      client
    );
    for (const row of rows) {
      result.set(row.id, { id: row.id, nickname: row.nickname });
    }
    return result;
  }

  /**
   * Batch-loads keyword-searchable student names (english_name + nickname ONLY, never real_name).
   */
  async findNamesByIds(
    ids: string[],
    client?: PoolClient
  ): Promise<Map<string, { englishName: string; nickname: string }>> {
    const result = new Map<string, { englishName: string; nickname: string }>();
    if (ids.length === 0) {
      return result;
    }

    const sql = `
      SELECT id, english_name, nickname
      FROM ${this.fullTableName}
      WHERE id = ANY($1::text[])
        AND deleted_at IS NULL;
    `;
    const rows = await this.executeQuery<
      QueryResultRow & { id: string; english_name: string; nickname: string }
    >(sql, [ids], client);
    for (const row of rows) {
      result.set(row.id, { englishName: row.english_name, nickname: row.nickname });
    }
    return result;
  }

  /**
   * Acquires a row-level FOR UPDATE lock on a non-deleted student profile inside a transaction.
   */
  async findByIdForUpdate(id: string, client: PoolClient): Promise<StudentProfileRecord | null> {
    if (!client) {
      throw new Error('findByIdForUpdate requires an active transaction client');
    }

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1 AND deleted_at IS NULL
      LIMIT 1
      FOR UPDATE;
    `;

    const row = await this.executeQuerySingle<StudentProfileRow>(sql, [id], client);
    return row ? mapRowToStudentProfileRecord(row) : null;
  }

  /**
   * Lists all non-deleted student profiles belonging to a parent account.
   */
  async findByAccountId(accountId: string, client?: PoolClient): Promise<StudentProfileRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE account_id = $1 AND deleted_at IS NULL
      ORDER BY created_at ASC;
    `;

    const rows = await this.executeQuery<StudentProfileRow>(sql, [accountId], client);
    return rows.map(mapRowToStudentProfileRecord);
  }

  /**
   * Lists student profiles for a parent account, optionally including OFFICIAL_PAUSED archived profiles.
   */
  async listByParentAccount(
    accountId: string,
    includeArchivedPaused: boolean,
    client?: PoolClient
  ): Promise<StudentProfileRecord[]> {
    const statusFilter = includeArchivedPaused
      ? `(status = 'ACTIVE' OR (status = 'ARCHIVED' AND archive_reason_type = 'OFFICIAL_PAUSED'))`
      : `status = 'ACTIVE'`;

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE account_id = $1 AND deleted_at IS NULL AND ${statusFilter}
      ORDER BY created_at ASC;
    `;

    const rows = await this.executeQuery<StudentProfileRow>(sql, [accountId], client);
    return rows.map(mapRowToStudentProfileRecord);
  }

  /**
   * Lists minimal ACTIVE student summaries for a parent account (used in auth context switcher).
   */
  async findActiveByAccountId(
    accountId: string,
    client?: PoolClient
  ): Promise<StudentProfileMinimal[]> {
    const sql = `
      SELECT id, nickname, avatar_key
      FROM ${this.fullTableName}
      WHERE account_id = $1 AND status = 'ACTIVE' AND deleted_at IS NULL
      ORDER BY created_at ASC;
    `;

    const rows = await this.executeQuery<StudentProfileMinimalRow>(sql, [accountId], client);
    return rows.map((row) => ({
      id: row.id,
      nickname: row.nickname,
      avatarKey: row.avatar_key ?? null,
    }));
  }

  /**
   * Checks whether a student profile is owned by the given parent account and ACTIVE.
   */
  async isOwnedByAccount(
    profileId: string,
    accountId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE id = $1 AND account_id = $2 AND status = 'ACTIVE' AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<QueryResultRow>(sql, [profileId, accountId], client);
    return Boolean(row);
  }

  /**
   * Finds a student profile by canonical nickname (case-insensitive).
   */
  async findByNickname(
    nickname: string,
    client?: PoolClient,
    includeDeleted: boolean = false
  ): Promise<StudentProfileRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE LOWER(nickname) = LOWER($1) ${includeDeleted ? '' : 'AND deleted_at IS NULL'}
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<StudentProfileRow>(sql, [nickname], client);
    return row ? mapRowToStudentProfileRecord(row) : null;
  }

  /**
   * Checks whether a canonical nickname already exists (case-insensitive, across all rows matching uq_student_profiles_nickname_lower).
   */
  async existsByNicknameCaseInsensitive(
    nickname: string,
    excludeId?: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = excludeId
      ? `
        SELECT 1
        FROM ${this.fullTableName}
        WHERE LOWER(nickname) = LOWER($1) AND id <> $2
        LIMIT 1;
      `
      : `
        SELECT 1
        FROM ${this.fullTableName}
        WHERE LOWER(nickname) = LOWER($1)
        LIMIT 1;
      `;

    const params = excludeId ? [nickname, excludeId] : [nickname];
    const row = await this.executeQuerySingle<QueryResultRow>(sql, params, client);
    return Boolean(row);
  }

  /**
   * Counts non-deleted profiles under an account.
   */
  async countActiveByAccountId(accountId: string, client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS total
      FROM ${this.fullTableName}
      WHERE account_id = $1 AND deleted_at IS NULL;
    `;

    const row = await this.executeQuerySingle<{ total: number }>(sql, [accountId], client);
    return row?.total ? Number(row.total) : 0;
  }

  /**
   * Counts official ACTIVE (non-deleted) student profiles under an account.
   */
  async countOfficialActiveByAccount(accountId: string, client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS total
      FROM ${this.fullTableName}
      WHERE account_id = $1 AND status = 'ACTIVE' AND deleted_at IS NULL;
    `;

    const row = await this.executeQuerySingle<{ total: number }>(sql, [accountId], client);
    return row?.total ? Number(row.total) : 0;
  }

  /**
   * Alias preserved for existing identity module callers.
   */
  async countOfficialActiveByAccountId(accountId: string, client?: PoolClient): Promise<number> {
    return this.countOfficialActiveByAccount(accountId, client);
  }

  /**
   * Counts all non-deleted active or unbound student profiles for monitor/admin ops capsules.
   */
  async countActiveProfiles(client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS total
      FROM ${this.fullTableName}
      WHERE status IN ('ACTIVE', 'UNBOUND') AND deleted_at IS NULL;
    `;

    const row = await this.executeQuerySingle<{ total: number }>(sql, [], client);
    return row?.total ? Number(row.total) : 0;
  }

  /**
   * Lists trial-origin student profiles owned by a specific monitor.
   */
  async listTrialByMonitor(
    monitorProfileId: string,
    client?: PoolClient
  ): Promise<StudentProfileRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE trial_owner_monitor_id = $1 AND deleted_at IS NULL
      ORDER BY created_at DESC;
    `;

    const rows = await this.executeQuery<StudentProfileRow>(sql, [monitorProfileId], client);
    return rows.map(mapRowToStudentProfileRecord);
  }

  /**
   * Lists all trial-origin or UNBOUND student profiles for admin governance views.
   */
  async listAllTrial(client?: PoolClient): Promise<StudentProfileRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE (status = 'UNBOUND' OR trial_owner_monitor_id IS NOT NULL) AND deleted_at IS NULL
      ORDER BY created_at DESC;
    `;

    const rows = await this.executeQuery<StudentProfileRow>(sql, [], client);
    return rows.map(mapRowToStudentProfileRecord);
  }

  /**
   * Batch-loads the monitor associations for a set of non-deleted student profiles in a
   * single UNION ALL snapshot. Relation sources (one row per monitor/student/relation):
   * - TRIAL_OWNER: UNBOUND profile's trial_owner_monitor_id.
   * - TEACHER: ACTIVE profile's non-CANCELLED 1v1 timeslot whose current/original teacher belongs
   *   to the monitor, within the dynamic-access recency window (lesson within the last 90 days OR
   *   still SCHEDULED/UNSCHEDULED); mirrors buildMonitorDynamicAccessPredicate().
   * - HOLDER: ACTIVE profile's UNSCHEDULED/SCHEDULED 1v1 timeslot held by the monitor's account.
   * - OWN_CHILD: ACTIVE profile whose parent account is the monitor's account.
   * Deleted/resigned monitor profiles are excluded. Returns [] for an empty id list
   * without issuing a query.
   */
  async listMonitorAssociationsByStudentIds(
    studentIds: string[],
    client?: PoolClient
  ): Promise<StudentMonitorAssociationRecord[]> {
    if (studentIds.length === 0) {
      return [];
    }

    const sql = `
      SELECT DISTINCT
        assoc.student_profile_id,
        assoc.monitor_profile_id,
        assoc.display_name,
        assoc.relation
      FROM (
        SELECT
          sp.id AS student_profile_id,
          mp.id AS monitor_profile_id,
          mp.display_name AS display_name,
          'TRIAL_OWNER'::text AS relation
        FROM ${this.fullTableName} sp
        JOIN dream.monitor_profiles mp ON mp.id = sp.trial_owner_monitor_id
        WHERE sp.id = ANY($1::text[])
          AND sp.deleted_at IS NULL
          AND sp.status = 'UNBOUND'
          AND mp.deleted_at IS NULL
          AND mp.status <> 'RESIGNED'

        UNION ALL

        SELECT
          sp.id,
          mp.id,
          mp.display_name,
          'TEACHER'::text
        FROM ${this.fullTableName} sp
        JOIN dream.timeslots ts
          ON (ts.student_profile_id = sp.id OR ts.actual_student_profile_id = sp.id)
        JOIN dream.teacher_profiles tp
          ON (tp.id = ts.current_teacher_id OR tp.id = ts.original_teacher_id)
        JOIN dream.monitor_profiles mp ON mp.id = tp.monitor_profile_id
        WHERE sp.id = ANY($1::text[])
          AND sp.deleted_at IS NULL
          AND sp.status IN ('ACTIVE', 'UNBOUND')
          AND ts.slot_kind = 'ONE_ON_ONE'
          AND ts.status <> 'CANCELLED'
          AND tp.deleted_at IS NULL
          AND (
            ts.lesson_date >= CURRENT_DATE - INTERVAL '90 days'
            OR ts.status IN ('SCHEDULED', 'UNSCHEDULED')
          )
          AND mp.deleted_at IS NULL
          AND mp.status <> 'RESIGNED'

        UNION ALL

        SELECT
          sp.id,
          mp.id,
          mp.display_name,
          'HOLDER'::text
        FROM ${this.fullTableName} sp
        JOIN dream.timeslots ts
          ON (ts.student_profile_id = sp.id OR ts.actual_student_profile_id = sp.id)
        JOIN dream.monitor_profiles mp ON mp.account_id = ts.holder_account_id
        WHERE sp.id = ANY($1::text[])
          AND sp.deleted_at IS NULL
          AND sp.status IN ('ACTIVE', 'UNBOUND')
          AND ts.slot_kind = 'ONE_ON_ONE'
          AND ts.status IN ('UNSCHEDULED', 'SCHEDULED')
          AND mp.deleted_at IS NULL
          AND mp.status <> 'RESIGNED'

        UNION ALL

        SELECT
          sp.id,
          mp.id,
          mp.display_name,
          'OWN_CHILD'::text
        FROM ${this.fullTableName} sp
        JOIN dream.monitor_profiles mp ON mp.account_id = sp.account_id
        WHERE sp.id = ANY($1::text[])
          AND sp.deleted_at IS NULL
          AND sp.status = 'ACTIVE'
          AND mp.deleted_at IS NULL
          AND mp.status <> 'RESIGNED'
      ) assoc
      ORDER BY assoc.student_profile_id, assoc.relation, assoc.monitor_profile_id;
    `;

    const rows = await this.executeQuery<StudentMonitorAssociationRow>(
      sql,
      [studentIds],
      client
    );
    return rows.map((row) => ({
      studentProfileId: row.student_profile_id,
      monitorProfileId: row.monitor_profile_id,
      displayName: row.display_name,
      relation: row.relation,
    }));
  }

  /**
   * Lists non-deleted students linked to a teacher, de-duplicated across both link paths:
   * 1) any non-CANCELLED 1v1 lesson where the teacher is the original or current teacher;
   * 2) ACTIVE membership in an ACTIVE, non-deleted group class taught by the teacher.
   * Ordered by most recently updated profile.
   */
  async listByTeacher(
    teacherProfileId: string,
    client?: PoolClient
  ): Promise<StudentProfileRecord[]> {
    const sql = `
      SELECT DISTINCT sp.*
      FROM ${this.fullTableName} sp
      WHERE sp.deleted_at IS NULL
        AND (
          EXISTS (
            SELECT 1
            FROM dream.timeslots ts
            WHERE ts.slot_kind = 'ONE_ON_ONE'
              AND ts.status <> 'CANCELLED'
              AND (ts.original_teacher_id = $1 OR ts.current_teacher_id = $1)
              AND (ts.student_profile_id = sp.id OR ts.actual_student_profile_id = sp.id)
          )
          OR EXISTS (
            SELECT 1
            FROM dream.class_students cs
            JOIN dream.classes c ON c.id = cs.class_id
            WHERE cs.student_profile_id = sp.id
              AND cs.status = 'ACTIVE'
              AND c.status = 'ACTIVE'
              AND c.deleted_at IS NULL
              AND c.teacher_profile_id = $1
          )
        )
      ORDER BY sp.updated_at DESC, sp.id ASC;
    `;

    const rows = await this.executeQuery<StudentProfileRow>(sql, [teacherProfileId], client);
    return rows.map(mapRowToStudentProfileRecord);
  }

  /**
   * Resolves all four admin trial segments in a single statement/snapshot with a `segment`
   * discriminator. The segment predicates are pairwise disjoint by status:
   * - UNBOUND is split into EXISTS / NOT EXISTS uncompleted timeslots (inTrial / pendingClaim);
   * - ACTIVE (claimed in the last 30 days) and ARCHIVED (TRIAL_EXPIRED only) are distinct statuses.
   * Therefore no student can be returned in two segments, even if another transaction claims a
   * profile or mutates a timeslot mid-request.
   */
  async listAdminTrialSegments(
    client?: PoolClient
  ): Promise<AdminTrialSegmentEntry[]> {
    const sql = `
      SELECT sp.*, 'inTrial'::text AS segment
      FROM ${this.fullTableName} sp
      WHERE sp.status = 'UNBOUND'
        AND sp.deleted_at IS NULL
        AND (
          EXISTS (
            SELECT 1
            FROM dream.timeslots ts
            WHERE (ts.student_profile_id = sp.id OR ts.actual_student_profile_id = sp.id)
              AND ts.status IN ('UNSCHEDULED', 'SCHEDULED')
          )
          OR EXISTS (
            SELECT 1
            FROM dream.class_students cs
            JOIN dream.classes c ON c.id = cs.class_id
            WHERE cs.student_profile_id = sp.id
              AND cs.status = 'ACTIVE'
              AND c.status = 'ACTIVE'
              AND c.deleted_at IS NULL
          )
        )

      UNION ALL

      SELECT sp.*, 'pendingClaim'::text AS segment
      FROM ${this.fullTableName} sp
      WHERE sp.status = 'UNBOUND'
        AND sp.deleted_at IS NULL
        AND NOT EXISTS (
          SELECT 1
          FROM dream.timeslots ts
          WHERE (ts.student_profile_id = sp.id OR ts.actual_student_profile_id = sp.id)
            AND ts.status IN ('UNSCHEDULED', 'SCHEDULED')
        )
        AND NOT EXISTS (
          SELECT 1
          FROM dream.class_students cs
          JOIN dream.classes c ON c.id = cs.class_id
          WHERE cs.student_profile_id = sp.id
            AND cs.status = 'ACTIVE'
            AND c.status = 'ACTIVE'
            AND c.deleted_at IS NULL
        )

      UNION ALL

      SELECT sp.*, 'converted'::text AS segment
      FROM ${this.fullTableName} sp
      WHERE sp.status = 'ACTIVE'
        AND sp.claimed_at IS NOT NULL
        AND sp.claimed_at >= NOW() - INTERVAL '30 days'
        AND sp.deleted_at IS NULL

      UNION ALL

      SELECT sp.*, 'archived'::text AS segment
      FROM ${this.fullTableName} sp
      WHERE sp.status = 'ARCHIVED'
        AND sp.archive_reason_type = 'TRIAL_EXPIRED'
        AND sp.deleted_at IS NULL

      ORDER BY created_at DESC, id DESC;
    `;

    const rows = await this.executeQuery<AdminTrialSegmentRow>(sql, [], client);
    return rows.map((row) => ({
      segment: row.segment,
      record: mapRowToStudentProfileRecord(row),
    }));
  }

  /**
   * Stamps the trial settlement timestamp for the given UNBOUND trial students.
   * Uses GREATEST so the marker is monotonic and never moves backwards.
   * Official (ACTIVE) and archived profiles are never touched.
   */
  async touchLastTrialTsSettledAt(
    studentProfileIds: string[],
    settledAt: Date,
    client?: PoolClient
  ): Promise<number> {
    if (studentProfileIds.length === 0) {
      return 0;
    }

    const sql = `
      UPDATE ${this.fullTableName}
      SET last_trial_ts_settled_at = GREATEST(COALESCE(last_trial_ts_settled_at, $2), $2)
      WHERE id = ANY($1::text[])
        AND status = 'UNBOUND'
        AND deleted_at IS NULL
      RETURNING id;
    `;

    const rows = await this.executeQuery<QueryResultRow>(sql, [studentProfileIds, settledAt], client);
    return rows.length;
  }

  /**
   * Lists all non-deleted student profiles ordered by creation timestamp descending.
   */
  async listAllNonDeleted(client?: PoolClient): Promise<StudentProfileRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE deleted_at IS NULL
      ORDER BY created_at DESC;
    `;

    const rows = await this.executeQuery<StudentProfileRow>(sql, [], client);
    return rows.map(mapRowToStudentProfileRecord);
  }

  /**
   * Atomically claims an UNBOUND trial student profile to a parent account.
   * Returns null if already claimed, archived, or deleted.
   */
  async atomicClaimToParent(
    id: string,
    parentAccountId: string,
    client: PoolClient
  ): Promise<StudentProfileRecord | null> {
    if (!client) {
      throw new Error('atomicClaimToParent requires an active transaction client');
    }

    const sql = `
      UPDATE ${this.fullTableName}
      SET
        account_id = $2,
        status = 'ACTIVE',
        archive_reason_type = NULL,
        claimed_at = NOW(),
        updated_at = NOW()
      WHERE id = $1 AND status = 'UNBOUND' AND deleted_at IS NULL
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<StudentProfileRow>(
      sql,
      [id, parentAccountId],
      client
    );
    return row ? mapRowToStudentProfileRecord(row) : null;
  }

  /**
   * Updates student_note using optimistic concurrency control on note_version.
   * Returns null when version mismatches or record is missing/deleted.
   */
  async updateNoteOptimistic(
    id: string,
    studentNote: string,
    expectedVersion: number,
    client?: PoolClient
  ): Promise<StudentProfileRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET
        student_note = $2,
        note_version = note_version + 1,
        updated_at = NOW()
      WHERE id = $1 AND note_version = $3 AND deleted_at IS NULL
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<StudentProfileRow>(
      sql,
      [id, studentNote, expectedVersion],
      client
    );
    return row ? mapRowToStudentProfileRecord(row) : null;
  }

  /**
   * Updates preferred_schedule_slots using optimistic concurrency control on schedule_pref_version.
   * Returns null when version mismatches or record is missing/deleted.
   */
  async updateSchedulePrefsOptimistic(
    id: string,
    slots: PreferredScheduleSlot[],
    expectedVersion: number,
    client?: PoolClient
  ): Promise<StudentProfileRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET
        preferred_schedule_slots = $2::jsonb,
        schedule_pref_version = schedule_pref_version + 1,
        updated_at = NOW()
      WHERE id = $1 AND schedule_pref_version = $3 AND deleted_at IS NULL
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<StudentProfileRow>(
      sql,
      [id, JSON.stringify(slots), expectedVersion],
      client
    );
    return row ? mapRowToStudentProfileRecord(row) : null;
  }

  /**
   * Archives an ACTIVE or UNBOUND student profile with a concrete archive_reason_type.
   */
  async archiveProfile(
    id: string,
    archiveReasonType: StudentArchiveReasonType,
    client: PoolClient
  ): Promise<StudentProfileRecord | null> {
    if (!client) {
      throw new Error('archiveProfile requires an active transaction client');
    }

    const sql = `
      UPDATE ${this.fullTableName}
      SET
        status = 'ARCHIVED',
        archive_reason_type = $2,
        archived_at = NOW(),
        updated_at = NOW()
      WHERE id = $1 AND status IN ('ACTIVE', 'UNBOUND') AND deleted_at IS NULL
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<StudentProfileRow>(
      sql,
      [id, archiveReasonType],
      client
    );
    return row ? mapRowToStudentProfileRecord(row) : null;
  }

  /**
   * Reactivates an ARCHIVED student profile back to ACTIVE (if bound) or UNBOUND (if unbound).
   */
  async reactivateProfile(id: string, client: PoolClient): Promise<StudentProfileRecord | null> {
    if (!client) {
      throw new Error('reactivateProfile requires an active transaction client');
    }

    const sql = `
      UPDATE ${this.fullTableName}
      SET
        status = CASE WHEN account_id IS NOT NULL THEN 'ACTIVE' ELSE 'UNBOUND' END,
        archive_reason_type = NULL,
        reactivated_at = NOW(),
        reactivate_count = reactivate_count + 1,
        updated_at = NOW()
      WHERE id = $1 AND status = 'ARCHIVED' AND deleted_at IS NULL
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<StudentProfileRow>(sql, [id], client);
    return row ? mapRowToStudentProfileRecord(row) : null;
  }

  /**
   * Reassigns all UNBOUND trial profiles from a departing monitor to a successor monitor.
   */
  async reassignTrialOwner(
    fromMonitorId: string,
    toMonitorId: string,
    client: PoolClient
  ): Promise<StudentProfileRecord[]> {
    if (!client) {
      throw new Error('reassignTrialOwner requires an active transaction client');
    }

    const sql = `
      UPDATE ${this.fullTableName}
      SET
        trial_owner_monitor_id = $2,
        updated_at = NOW()
      WHERE trial_owner_monitor_id = $1 AND status = 'UNBOUND' AND deleted_at IS NULL
      RETURNING *;
    `;

    const rows = await this.executeQuery<StudentProfileRow>(
      sql,
      [fromMonitorId, toMonitorId],
      client
    );
    return rows.map(mapRowToStudentProfileRecord);
  }

  /**
   * Finds all UNBOUND non-deleted trial student profiles as candidates for 30-day expiry archiving.
   */
  async findUnboundTrialCandidatesForExpiry(
    client?: PoolClient
  ): Promise<StudentProfileRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE status = 'UNBOUND' AND deleted_at IS NULL
      ORDER BY created_at ASC;
    `;

    const rows = await this.executeQuery<StudentProfileRow>(sql, [], client);
    return rows.map(mapRowToStudentProfileRecord);
  }

  /**
   * Builds parameterized SET clauses for mutable student profile fields.
   * Immutable identity fields (englishName, surnameInitial, nickname) are intentionally excluded.
   */
  private buildMutableUpdateClauses(
    data: UpdateStudentProfileDbInput,
    startParamIndex: number
  ): { setClauses: string[]; params: unknown[] } {
    const setClauses: string[] = [];
    const params: unknown[] = [];
    let paramIndex = startParamIndex;

    if (data.realName !== undefined) {
      setClauses.push(`real_name = $${paramIndex++}`);
      params.push(data.realName);
    }
    if (data.age !== undefined) {
      setClauses.push(`age = $${paramIndex++}`);
      params.push(data.age);
    }
    if (data.gender !== undefined) {
      setClauses.push(`gender = $${paramIndex++}`);
      params.push(data.gender);
    }
    if (data.birthDate !== undefined) {
      setClauses.push(`birth_date = $${paramIndex++}`);
      params.push(formatBirthDate(data.birthDate));
    }
    if (data.avatarKey !== undefined) {
      setClauses.push(`avatar_key = $${paramIndex++}`);
      params.push(data.avatarKey);
    }
    if (data.preferredCourseTypeIds !== undefined) {
      setClauses.push(`preferred_course_type_ids = $${paramIndex++}::jsonb`);
      params.push(JSON.stringify(data.preferredCourseTypeIds));
    }
    if (data.preferredScheduleSlots !== undefined) {
      setClauses.push(`preferred_schedule_slots = $${paramIndex++}::jsonb`);
      params.push(JSON.stringify(data.preferredScheduleSlots));
      setClauses.push('schedule_pref_version = schedule_pref_version + 1');
    }
    if (data.trialContact !== undefined) {
      setClauses.push(`trial_contact = $${paramIndex++}`);
      params.push(data.trialContact);
    }
    if (data.contactInfo !== undefined) {
      setClauses.push(`contact_info = $${paramIndex++}`);
      params.push(data.contactInfo);
    }
    if (data.classinQrKey !== undefined) {
      setClauses.push(`classin_qr_key = $${paramIndex++}`);
      params.push(data.classinQrKey);
    }

    return { setClauses, params };
  }

  /**
   * Updates mutable student profile fields with parent account IDOR isolation.
   * Immutable identity fields (englishName, surnameInitial, nickname) are intentionally excluded.
   */
  async update(
    id: string,
    accountId: string,
    data: UpdateStudentProfileDbInput,
    client?: PoolClient
  ): Promise<StudentProfileRecord | null> {
    const { setClauses, params: fieldParams } = this.buildMutableUpdateClauses(data, 3);
    const params: unknown[] = [id, accountId, ...fieldParams];

    if (setClauses.length === 0) {
      const sqlNoop = `
        SELECT *
        FROM ${this.fullTableName}
        WHERE id = $1 AND account_id = $2 AND deleted_at IS NULL
        LIMIT 1;
      `;
      const row = await this.executeQuerySingle<StudentProfileRow>(sqlNoop, [id, accountId], client);
      return row ? mapRowToStudentProfileRecord(row) : null;
    }

    setClauses.push('updated_at = NOW()');

    const sql = `
      UPDATE ${this.fullTableName}
      SET ${setClauses.join(', ')}
      WHERE id = $1 AND account_id = $2 AND deleted_at IS NULL
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<StudentProfileRow>(sql, params, client);
    return row ? mapRowToStudentProfileRecord(row) : null;
  }

  /**
   * Updates mutable student profile fields by ID for role-verified staff (monitor/admin).
   * Immutable identity fields (englishName, surnameInitial, nickname) are intentionally excluded.
   */
  async updateById(
    id: string,
    data: UpdateStudentProfileDbInput & { preferredScheduleSlots?: PreferredScheduleSlot[] },
    client?: PoolClient
  ): Promise<StudentProfileRecord | null> {
    const { setClauses, params: fieldParams } = this.buildMutableUpdateClauses(data, 2);
    const params: unknown[] = [id, ...fieldParams];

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

    const row = await this.executeQuerySingle<StudentProfileRow>(sql, params, client);
    return row ? mapRowToStudentProfileRecord(row) : null;
  }

  /**
   * Controlled narrow update for canonical English name identity fields only.
   * Deliberately does not touch age or any other profile field.
   */
  async updateCanonicalNicknameById(
    id: string,
    identity: {
      englishName: string;
      surnameInitial: string;
      nicknameSuffix: string;
      nickname: string;
    },
    client?: PoolClient
  ): Promise<StudentProfileRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET
        english_name = $1,
        surname_initial = $2,
        nickname_suffix = $3,
        nickname = $4,
        updated_at = NOW()
      WHERE id = $5 AND deleted_at IS NULL
      RETURNING *;
    `;

    const params: unknown[] = [
      identity.englishName,
      identity.surnameInitial,
      identity.nicknameSuffix,
      identity.nickname,
      id,
    ];

    const row = await this.executeQuerySingle<StudentProfileRow>(sql, params, client);
    return row ? mapRowToStudentProfileRecord(row) : null;
  }

  /**
   * Searches active or unbound student profiles by canonical nickname prefix (>= 3 chars, max 10).
   * Projects only id, nickname, and status (never contact PII or real_name).
   */
  async searchOrderCandidatesByNickname(
    prefix: string,
    limit: number = 10,
    client?: PoolClient
  ): Promise<OrderStudentCandidateRecord[]> {
    const trimmed = prefix.trim();
    if (trimmed.length < 3) {
      return [];
    }

    const escaped = trimmed.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
    const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 10);

    const sql = `
      SELECT
        id,
        nickname,
        status,
        NULLIF(TRIM(COALESCE(NULLIF(TRIM(contact_info), ''), NULLIF(TRIM(trial_contact), ''))), '') AS raw_contact
      FROM ${this.fullTableName}
      WHERE deleted_at IS NULL
        AND status IN ('ACTIVE', 'UNBOUND')
        AND LOWER(nickname) LIKE LOWER($1) || '%' ESCAPE '\\'
      ORDER BY LOWER(nickname) ASC, id ASC
      LIMIT $2;
    `;

    const rows = await this.executeQuery<OrderStudentCandidateRow>(
      sql,
      [escaped, safeLimit],
      client
    );
    return rows.map((row) => {
      const digits = (row.raw_contact ?? '').replace(/\D/g, '');
      const contactPhoneLast4 = digits.length >= 4 ? digits.slice(-4) : null;
      return {
        id: row.id,
        nickname: row.nickname,
        status: row.status === 'UNBOUND' ? 'UNBOUND' : 'ACTIVE',
        contactPhoneLast4,
      };
    });
  }

  /**
   * Searches ACTIVE or UNBOUND, non-deleted student profiles by canonical nickname prefix
   * (>= 3 chars, limit clamped to 1..10). Projects only id, nickname, age, and status (zero PII).
   */
  async searchClassBindingCandidatesByNickname(
    prefix: string,
    limit: number = 10,
    client?: PoolClient
  ): Promise<Array<{ id: string; nickname: string; age: number; status: 'ACTIVE' | 'UNBOUND' }>> {
    const trimmed = prefix.trim();
    if (trimmed.length < 3) {
      return [];
    }

    const escaped = trimmed.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
    const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 10);

    const sql = `
      SELECT id, nickname, age, status
      FROM ${this.fullTableName}
      WHERE deleted_at IS NULL
        AND status IN ('ACTIVE', 'UNBOUND')
        AND LOWER(nickname) LIKE LOWER($1) || '%' ESCAPE '\\'
      ORDER BY LOWER(nickname) ASC, id ASC
      LIMIT $2;
    `;

    const rows = await this.executeQuery<
      QueryResultRow & { id: string; nickname: string; age: number; status: 'ACTIVE' | 'UNBOUND' }
    >(sql, [escaped, safeLimit], client);
    return rows.map((row) => ({
      id: row.id,
      nickname: row.nickname,
      age: Number(row.age),
      status: row.status,
    }));
  }

  /**
   * Builds the shared SQL predicate (referencing table alias `sp`, $1 = monitorProfileId,
   * $2 = monitorAccountId) for dynamic monitor student access across 4 conditions:
   * 1) UNBOUND trial student owned by monitorProfileId (sp.trial_owner_monitor_id = $1), OR
   * 2) ACTIVE or UNBOUND student with a non-cancelled 1v1 timeslot whose original/current teacher belongs
   *    to monitorProfileId (lesson_date >= CURRENT_DATE - INTERVAL '90 days' OR status IN ('SCHEDULED', 'UNSCHEDULED')), OR
   * 3) ACTIVE or UNBOUND student with an uncompleted 1v1 timeslot held by monitorAccountId
   *    (holder_account_id = $2 AND status IN ('UNSCHEDULED', 'SCHEDULED')), OR
   * 4) ACTIVE student whose parent account is monitorAccountId (sp.account_id = $2).
   * Pending-payment course orders (PENDING_CONFIRM) do NOT grant access until confirmed and minted.
   */
  private buildMonitorDynamicAccessPredicate(): string {
    return `
      sp.deleted_at IS NULL
      AND (
        (sp.status = 'UNBOUND' AND sp.trial_owner_monitor_id = $1)
        OR (
          sp.status IN ('ACTIVE', 'UNBOUND')
          AND (
            EXISTS (
              SELECT 1
              FROM dream.timeslots ts
              JOIN dream.teacher_profiles tp
                ON (tp.id = ts.current_teacher_id OR tp.id = ts.original_teacher_id)
              WHERE (ts.student_profile_id = sp.id OR ts.actual_student_profile_id = sp.id)
                AND ts.slot_kind = 'ONE_ON_ONE'
                AND ts.status <> 'CANCELLED'
                AND tp.monitor_profile_id = $1
                AND tp.deleted_at IS NULL
                AND (
                  ts.lesson_date >= CURRENT_DATE - INTERVAL '90 days'
                  OR ts.status IN ('SCHEDULED', 'UNSCHEDULED')
                )
            )
            OR (
              $2::varchar IS NOT NULL
              AND EXISTS (
                SELECT 1
                FROM dream.timeslots ts
                WHERE (ts.student_profile_id = sp.id OR ts.actual_student_profile_id = sp.id)
                  AND ts.slot_kind = 'ONE_ON_ONE'
                  AND ts.holder_account_id = $2
                  AND ts.status IN ('UNSCHEDULED', 'SCHEDULED')
              )
            )
          )
        )
        OR (sp.status = 'ACTIVE' AND $2::varchar IS NOT NULL AND sp.account_id = $2)
      )
    `.trim();
  }

  /**
   * Checks whether a monitor has dynamic access to a non-deleted student profile across
   * the 4 dynamic association conditions (trial owner, managed teacher 1v1 timeslots,
   * held uncompleted 1v1 timeslots, or monitor's own ACTIVE children).
   * Pending-payment course orders do NOT grant access until confirmed and minted into 1v1 timeslots.
   */
  async hasMonitorDynamicAccess(
    monitorProfileId: string,
    monitorAccountId: string | null,
    studentProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} sp
      WHERE sp.id = $3
        AND ${this.buildMonitorDynamicAccessPredicate()}
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<QueryResultRow>(
      sql,
      [monitorProfileId, monitorAccountId, studentProfileId],
      client
    );
    return Boolean(row);
  }

  /**
   * Lists all non-deleted student profiles dynamically accessible to a monitor
   * (trial owner, managed teacher 1v1 timeslots, held 1v1 timeslots, or monitor's own ACTIVE children).
   */
  async listDynamicForMonitor(
    monitorProfileId: string,
    monitorAccountId: string | null,
    client?: PoolClient
  ): Promise<StudentProfileRecord[]> {
    const sql = `
      SELECT sp.*
      FROM ${this.fullTableName} sp
      WHERE ${this.buildMonitorDynamicAccessPredicate()}
      ORDER BY sp.created_at DESC;
    `;

    const rows = await this.executeQuery<StudentProfileRow>(
      sql,
      [monitorProfileId, monitorAccountId],
      client
    );
    return rows.map(mapRowToStudentProfileRecord);
  }

  /**
   * Lists all ACTIVE or UNBOUND non-deleted student profiles for Admin M3D availability context (zero PII).
   */
  async listAllActiveOrUnboundForAvailability(
    client?: PoolClient
  ): Promise<AvailabilityStudentCandidateRecord[]> {
    const sql = `
      SELECT id, nickname, status, trial_owner_monitor_id, preferred_schedule_slots
      FROM ${this.fullTableName}
      WHERE status IN ('ACTIVE', 'UNBOUND')
        AND deleted_at IS NULL
      ORDER BY LOWER(nickname) ASC, id ASC;
    `;
    const rows = await this.executeQuery<AvailabilityStudentCandidateRow>(sql, [], client);
    return rows.map(mapRowToAvailabilityCandidate);
  }

  /**
   * Lists dynamically accessible student profiles for Monitor M3D availability context (zero PII).
   */
  async listDynamicForMonitorAvailability(
    monitorProfileId: string,
    monitorAccountId: string | null,
    client?: PoolClient
  ): Promise<AvailabilityStudentCandidateRecord[]> {
    const sql = `
      SELECT sp.id, sp.nickname, sp.status, sp.trial_owner_monitor_id, sp.preferred_schedule_slots
      FROM ${this.fullTableName} sp
      WHERE ${this.buildMonitorDynamicAccessPredicate()}
      ORDER BY LOWER(sp.nickname) ASC, sp.id ASC;
    `;
    const rows = await this.executeQuery<AvailabilityStudentCandidateRow>(
      sql,
      [monitorProfileId, monitorAccountId],
      client
    );
    return rows.map(mapRowToAvailabilityCandidate);
  }

  /**
   * Searches availability student candidates by canonical nickname prefix (>= 3 chars, max 10, zero PII).
   */
  async searchAvailabilityCandidatesByNickname(
    prefix: string,
    monitorProfileId: string | null,
    limit: number = 10,
    client?: PoolClient
  ): Promise<AvailabilityStudentCandidateRecord[]> {
    const trimmed = prefix.trim();
    if (trimmed.length < 3) {
      return [];
    }

    const escaped = trimmed.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
    const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 10);

    const sql =
      monitorProfileId !== null
        ? `
          SELECT id, nickname, status, trial_owner_monitor_id, preferred_schedule_slots
          FROM ${this.fullTableName}
          WHERE deleted_at IS NULL
            AND (status = 'ACTIVE' OR (status = 'UNBOUND' AND trial_owner_monitor_id = $3))
            AND LOWER(nickname) LIKE LOWER($1) || '%' ESCAPE '\\'
          ORDER BY LOWER(nickname) ASC, id ASC
          LIMIT $2;
        `
        : `
          SELECT id, nickname, status, trial_owner_monitor_id, preferred_schedule_slots
          FROM ${this.fullTableName}
          WHERE deleted_at IS NULL
            AND status IN ('ACTIVE', 'UNBOUND')
            AND LOWER(nickname) LIKE LOWER($1) || '%' ESCAPE '\\'
          ORDER BY LOWER(nickname) ASC, id ASC
          LIMIT $2;
        `;

    const params: unknown[] =
      monitorProfileId !== null ? [escaped, safeLimit, monitorProfileId] : [escaped, safeLimit];

    const rows = await this.executeQuery<AvailabilityStudentCandidateRow>(sql, params, client);
    return rows.map(mapRowToAvailabilityCandidate);
  }

  /**
   * Soft deletes a student profile (supports IDOR accountId scoping).
   */
  override async softDelete(id: string, client?: PoolClient): Promise<boolean>;
  override async softDelete(id: string, accountId: string, client?: PoolClient): Promise<boolean>;
  override async softDelete(
    id: string,
    accountIdOrClient?: string | PoolClient,
    maybeClient?: PoolClient
  ): Promise<boolean> {
    let accountId: string | undefined;
    let client: PoolClient | undefined;

    if (typeof accountIdOrClient === 'string') {
      accountId = accountIdOrClient;
      client = maybeClient;
    } else {
      client = accountIdOrClient;
    }

    if (accountId) {
      const sql = `
        UPDATE ${this.fullTableName}
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND account_id = $2 AND deleted_at IS NULL
        RETURNING id;
      `;
      const rows = await this.executeQuery(sql, [id, accountId], client);
      return rows.length > 0;
    }

    return super.softDelete(id, client);
  }

  /**
   * Lists IDs of all non-deleted student profiles owned by the given account (includes ACTIVE and ARCHIVED).
   * Single-table probe used by ParentBrowseGateService.
   */
  async findAllNonDeletedIdsByAccountId(
    accountId: string,
    client?: PoolClient
  ): Promise<string[]> {
    const sql = `
      SELECT id
      FROM ${this.fullTableName}
      WHERE account_id = $1 AND deleted_at IS NULL;
    `;
    const rows = await this.executeQuery<QueryResultRow & { id: string }>(sql, [accountId], client);
    return rows.map((row) => row.id);
  }

  /**
   * Finds the trial owner monitor profile ID from the most recently updated non-deleted profile of the account.
   * Single-table probe used by ParentBrowseGateService.
   */
  async findLatestTrialOwnerMonitorIdByAccountId(
    accountId: string,
    client?: PoolClient
  ): Promise<string | null> {
    const sql = `
      SELECT trial_owner_monitor_id
      FROM ${this.fullTableName}
      WHERE account_id = $1
        AND deleted_at IS NULL
        AND trial_owner_monitor_id IS NOT NULL
      ORDER BY updated_at DESC, id DESC
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { trial_owner_monitor_id: string }>(
      sql,
      [accountId],
      client
    );
    return row ? row.trial_owner_monitor_id : null;
  }
}
