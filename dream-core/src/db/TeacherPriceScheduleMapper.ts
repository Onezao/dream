/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import { formatDateOnly } from '../types/teacherProfile.types.js';

export type PriceScheduleStatus =
  | 'PENDING'
  | 'APPLIED'
  | 'CANCELLED_MANUAL'
  | 'CANCELLED_BY_IMMEDIATE'
  | 'CANCELLED_BY_RESIGN';

export type PriceScheduleCancelStatus =
  | 'CANCELLED_MANUAL'
  | 'CANCELLED_BY_IMMEDIATE'
  | 'CANCELLED_BY_RESIGN';

export interface TeacherPriceScheduleRow extends QueryResultRow {
  id: string;
  teacher_profile_id: string;
  from_price_tier_id: string;
  to_price_tier_id: string;
  effective_date: Date | string;
  status: PriceScheduleStatus | string;
  created_by: string;
  applied_at: Date | string | null;
  cancelled_at: Date | string | null;
  cancelled_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

export interface TeacherPriceScheduleRecord {
  id: string;
  teacherProfileId: string;
  fromPriceTierId: string;
  toPriceTierId: string;
  effectiveDate: string;
  status: PriceScheduleStatus;
  createdBy: string;
  appliedAt: Date | null;
  cancelledAt: Date | null;
  cancelledBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface CreatePendingPriceScheduleInput {
  id?: string;
  teacherProfileId: string;
  fromPriceTierId: string;
  toPriceTierId: string;
  effectiveDate: string;
  createdBy: string;
}

function parseOptionalDate(val: Date | string | null | undefined): Date | null {
  if (!val) {
    return null;
  }
  return val instanceof Date ? val : new Date(val);
}

function parseScheduleStatus(val: unknown): PriceScheduleStatus {
  if (
    val === 'PENDING' ||
    val === 'APPLIED' ||
    val === 'CANCELLED_MANUAL' ||
    val === 'CANCELLED_BY_IMMEDIATE' ||
    val === 'CANCELLED_BY_RESIGN'
  ) {
    return val;
  }
  return 'PENDING';
}

export function mapRowToTeacherPriceScheduleRecord(
  row: TeacherPriceScheduleRow
): TeacherPriceScheduleRecord {
  return {
    id: row.id,
    teacherProfileId: row.teacher_profile_id,
    fromPriceTierId: row.from_price_tier_id,
    toPriceTierId: row.to_price_tier_id,
    effectiveDate: formatDateOnly(row.effective_date) ?? '',
    status: parseScheduleStatus(row.status),
    createdBy: row.created_by,
    appliedAt: parseOptionalDate(row.applied_at),
    cancelledAt: parseOptionalDate(row.cancelled_at),
    cancelledBy: row.cancelled_by ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
    deletedAt: parseOptionalDate(row.deleted_at),
  };
}

/**
 * Single-table mapper for `dream.teacher_price_schedules`.
 */
export class TeacherPriceScheduleMapper extends BaseMapper<TeacherPriceScheduleRow> {
  protected readonly tableName = 'teacher_price_schedules';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Finds the active PENDING price schedule for a teacher, if any.
   */
  async findPendingByTeacherId(
    teacherProfileId: string,
    client?: PoolClient
  ): Promise<TeacherPriceScheduleRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE teacher_profile_id = $1
        AND status = 'PENDING'
        AND deleted_at IS NULL
      ORDER BY effective_date ASC, created_at ASC
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<TeacherPriceScheduleRow>(
      sql,
      [teacherProfileId],
      client
    );
    return row ? mapRowToTeacherPriceScheduleRecord(row) : null;
  }

  /**
   * Checks whether a PENDING (not cancelled, not applied) price schedule references the tier
   * as either its source or target tier.
   */
  async existsPendingByPriceTier(tierId: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE status = 'PENDING'
        AND (from_price_tier_id = $1 OR to_price_tier_id = $1)
        AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<QueryResultRow>(sql, [tierId], client);
    return Boolean(row);
  }

  /**
   * Lists all active PENDING price schedules across all teachers.
   */
  async findAllPending(client?: PoolClient): Promise<TeacherPriceScheduleRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE status = 'PENDING'
        AND deleted_at IS NULL
      ORDER BY created_at DESC;
    `;

    const rows = await this.executeQuery<TeacherPriceScheduleRow>(sql, [], client);
    return (rows ?? []).map(mapRowToTeacherPriceScheduleRecord);
  }

  /**
   * Creates a new PENDING scheduled price change.
   */
  async createPending(
    data: CreatePendingPriceScheduleInput,
    client?: PoolClient
  ): Promise<TeacherPriceScheduleRecord> {
    const id = data.id || generateShortUuid();

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        teacher_profile_id,
        from_price_tier_id,
        to_price_tier_id,
        effective_date,
        status,
        created_by,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5::date, 'PENDING', $6, NOW(), NOW()
      )
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      data.teacherProfileId,
      data.fromPriceTierId,
      data.toPriceTierId,
      data.effectiveDate,
      data.createdBy,
    ];

    const row = await this.executeQuerySingle<TeacherPriceScheduleRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to create pending price schedule: no row returned');
    }
    return mapRowToTeacherPriceScheduleRecord(row);
  }

  /**
   * Cancels the active PENDING price schedule for a teacher.
   */
  async cancelPending(
    teacherProfileId: string,
    cancelStatus: PriceScheduleCancelStatus,
    cancelledBy: string | null,
    client?: PoolClient
  ): Promise<TeacherPriceScheduleRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = $2,
          cancelled_at = NOW(),
          cancelled_by = $3,
          updated_at = NOW()
      WHERE teacher_profile_id = $1
        AND status = 'PENDING'
        AND deleted_at IS NULL
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<TeacherPriceScheduleRow>(
      sql,
      [teacherProfileId, cancelStatus, cancelledBy],
      client
    );
    return row ? mapRowToTeacherPriceScheduleRecord(row) : null;
  }

  /**
   * Lists all PENDING price schedules whose effective_date <= todayUtc8Date (YYYY-MM-DD).
   */
  async findDuePendingSchedules(
    todayUtc8Date: string,
    client?: PoolClient
  ): Promise<TeacherPriceScheduleRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE status = 'PENDING'
        AND effective_date <= $1::date
        AND deleted_at IS NULL
      ORDER BY effective_date ASC, created_at ASC;
    `;

    const rows = await this.executeQuery<TeacherPriceScheduleRow>(sql, [todayUtc8Date], client);
    return rows.map(mapRowToTeacherPriceScheduleRecord);
  }

  /**
   * Marks a PENDING price schedule as APPLIED.
   */
  async markApplied(
    id: string,
    client?: PoolClient
  ): Promise<TeacherPriceScheduleRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'APPLIED',
          applied_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
        AND status = 'PENDING'
        AND deleted_at IS NULL
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<TeacherPriceScheduleRow>(sql, [id], client);
    return row ? mapRowToTeacherPriceScheduleRecord(row) : null;
  }
}
