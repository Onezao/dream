/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type { TimeslotKind } from '../modules/orders/orders.types.js';

export type SubstitutionTicketStatus =
  | 'PENDING_ASSIGN'
  | 'ASSIGNED'
  | 'FULFILLED'
  | 'CANCELLED';

export type SubstitutionAttribution = 'TEACHER_REASON' | 'ADMIN_ADJUST';

export type SubstitutionCancelCode =
  | 'TEACHER_RESUMED'
  | 'ADMIN_ADJUST_REVOKE'
  | 'RETURNED_OR_MOVED'
  | 'SUBSTITUTE_ABSENT'
  | 'TIMEOUT_RELEASE'
  | 'CLASS_DISSOLVED'
  | 'ANOMALY_REFUND';

export interface SubstitutionTicketRow extends QueryResultRow {
  id: string;
  timeslot_id: string;
  leave_request_id: string | null;
  slot_kind: string;
  original_teacher_id: string;
  substitute_teacher_id: string | null;
  status: string;
  attribution: string | null;
  cancel_code: string | null;
  is_under_3h: boolean;
  is_cross_group_rescue: boolean;
  is_cross_high_tier: boolean;
  cancel_reason: string | null;
  handled_by: string | null;
  handled_by_name: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface SubstitutionTicketRecord {
  id: string;
  timeslotId: string;
  leaveRequestId: string | null;
  slotKind: TimeslotKind;
  originalTeacherId: string;
  substituteTeacherId: string | null;
  status: SubstitutionTicketStatus;
  attribution: SubstitutionAttribution | null;
  cancelCode: SubstitutionCancelCode | null;
  isUnder3h: boolean;
  isCrossGroupRescue: boolean;
  isCrossHighTier: boolean;
  cancelReason: string | null;
  handledBy: string | null;
  handledByName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateSubstitutionTicketDbInput {
  id?: string;
  timeslotId: string;
  leaveRequestId?: string | null;
  slotKind: TimeslotKind;
  originalTeacherId: string;
  substituteTeacherId?: string | null;
  status: SubstitutionTicketStatus;
  attribution?: SubstitutionAttribution | null;
  cancelCode?: SubstitutionCancelCode | null;
  isUnder3h?: boolean;
  isCrossGroupRescue?: boolean;
  isCrossHighTier?: boolean;
  handledBy?: string | null;
  handledByName?: string | null;
}

export function mapRowToSubstitutionTicketRecord(
  row: SubstitutionTicketRow
): SubstitutionTicketRecord {
  return {
    id: row.id,
    timeslotId: row.timeslot_id,
    leaveRequestId: row.leave_request_id ?? null,
    slotKind: row.slot_kind as TimeslotKind,
    originalTeacherId: row.original_teacher_id,
    substituteTeacherId: row.substitute_teacher_id ?? null,
    status: row.status as SubstitutionTicketStatus,
    attribution: (row.attribution as SubstitutionAttribution | null) ?? null,
    cancelCode: (row.cancel_code as SubstitutionCancelCode | null) ?? null,
    isUnder3h: Boolean(row.is_under_3h),
    isCrossGroupRescue: Boolean(row.is_cross_group_rescue),
    isCrossHighTier: Boolean(row.is_cross_high_tier),
    cancelReason: row.cancel_reason ?? null,
    handledBy: row.handled_by ?? null,
    handledByName: row.handled_by_name ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
  };
}

/**
 * Single-table mapper for `dream.substitution_tickets`.
 */
export class SubstitutionTicketMapper extends BaseMapper<SubstitutionTicketRow> {
  protected readonly tableName = 'substitution_tickets';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async create(
    input: CreateSubstitutionTicketDbInput,
    client: PoolClient
  ): Promise<SubstitutionTicketRecord> {
    const id = input.id || generateShortUuid();
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        timeslot_id,
        leave_request_id,
        slot_kind,
        original_teacher_id,
        substitute_teacher_id,
        status,
        attribution,
        cancel_code,
        is_under_3h,
        is_cross_group_rescue,
        is_cross_high_tier,
        handled_by,
        handled_by_name,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NOW(), NOW()
      )
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<SubstitutionTicketRow>(
      sql,
      [
        id,
        input.timeslotId,
        input.leaveRequestId ?? null,
        input.slotKind,
        input.originalTeacherId,
        input.substituteTeacherId ?? null,
        input.status,
        input.attribution ?? null,
        input.cancelCode ?? null,
        Boolean(input.isUnder3h),
        Boolean(input.isCrossGroupRescue),
        Boolean(input.isCrossHighTier),
        input.handledBy ?? null,
        input.handledByName ?? null,
      ],
      client
    );
    if (!row) {
      throw new Error('Failed to create substitution ticket: no row returned');
    }
    return mapRowToSubstitutionTicketRecord(row);
  }

  async findByIdForUpdate(
    id: string,
    client: PoolClient
  ): Promise<SubstitutionTicketRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1
      FOR UPDATE;
    `;
    const row = await this.executeQuerySingle<SubstitutionTicketRow>(sql, [id], client);
    return row ? mapRowToSubstitutionTicketRecord(row) : null;
  }

  async listActiveByClassForUpdate(
    classId: string,
    client: PoolClient
  ): Promise<SubstitutionTicketRecord[]> {
    const sql = `
      SELECT st.*
      FROM ${this.fullTableName} st
      JOIN dream.timeslots t ON t.id = st.timeslot_id
      WHERE t.class_id = $1
        AND st.status IN ('PENDING_ASSIGN', 'ASSIGNED')
      ORDER BY st.created_at ASC, st.id ASC
      FOR UPDATE OF st;
    `;
    const rows = await this.executeQuery<SubstitutionTicketRow>(sql, [classId], client);
    return rows.map(mapRowToSubstitutionTicketRecord);
  }

  async findActiveByTimeslotIdForUpdate(
    timeslotId: string,
    client: PoolClient
  ): Promise<SubstitutionTicketRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE timeslot_id = $1
        AND status IN ('PENDING_ASSIGN', 'ASSIGNED')
      FOR UPDATE;
    `;
    const row = await this.executeQuerySingle<SubstitutionTicketRow>(sql, [timeslotId], client);
    return row ? mapRowToSubstitutionTicketRecord(row) : null;
  }

  async findActiveByTimeslotId(
    timeslotId: string,
    client?: PoolClient
  ): Promise<SubstitutionTicketRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE timeslot_id = $1
        AND status IN ('PENDING_ASSIGN', 'ASSIGNED')
      ORDER BY created_at DESC, id DESC
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<SubstitutionTicketRow>(sql, [timeslotId], client);
    return row ? mapRowToSubstitutionTicketRecord(row) : null;
  }

  async findLatestByTimeslotIdForUpdate(
    timeslotId: string,
    client: PoolClient
  ): Promise<SubstitutionTicketRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE timeslot_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT 1
      FOR UPDATE;
    `;
    const row = await this.executeQuerySingle<SubstitutionTicketRow>(sql, [timeslotId], client);
    return row ? mapRowToSubstitutionTicketRecord(row) : null;
  }

  async markAssigned(
    params: {
      id: string;
      substituteTeacherId: string;
      attribution: SubstitutionAttribution;
      isUnder3h: boolean;
      isCrossGroupRescue: boolean;
      isCrossHighTier: boolean;
      handledBy: string;
      handledByName: string;
    },
    client: PoolClient
  ): Promise<SubstitutionTicketRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'ASSIGNED',
          substitute_teacher_id = $2,
          attribution = $3,
          is_under_3h = $4,
          is_cross_group_rescue = $5,
          is_cross_high_tier = $6,
          handled_by = $7,
          handled_by_name = $8,
          updated_at = NOW()
      WHERE id = $1
        AND status IN ('PENDING_ASSIGN', 'ASSIGNED')
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<SubstitutionTicketRow>(
      sql,
      [
        params.id,
        params.substituteTeacherId,
        params.attribution,
        params.isUnder3h,
        params.isCrossGroupRescue,
        params.isCrossHighTier,
        params.handledBy,
        params.handledByName,
      ],
      client
    );
    return row ? mapRowToSubstitutionTicketRecord(row) : null;
  }

  async revertToPendingAssign(
    params: {
      id: string;
      handledBy: string;
      handledByName: string;
    },
    client: PoolClient
  ): Promise<SubstitutionTicketRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'PENDING_ASSIGN',
          substitute_teacher_id = NULL,
          attribution = NULL,
          is_cross_high_tier = FALSE,
          handled_by = $2,
          handled_by_name = $3,
          updated_at = NOW()
      WHERE id = $1
        AND status = 'ASSIGNED'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<SubstitutionTicketRow>(
      sql,
      [params.id, params.handledBy, params.handledByName],
      client
    );
    return row ? mapRowToSubstitutionTicketRecord(row) : null;
  }

  async markCancelled(
    params: {
      id: string;
      cancelCode: SubstitutionCancelCode;
      cancelReason?: string | null;
      handledBy?: string | null;
      handledByName?: string | null;
    },
    client: PoolClient
  ): Promise<SubstitutionTicketRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'CANCELLED',
          cancel_code = $2,
          cancel_reason = $3,
          handled_by = COALESCE($4, handled_by),
          handled_by_name = COALESCE($5, handled_by_name),
          updated_at = NOW()
      WHERE id = $1
        AND status IN ('PENDING_ASSIGN', 'ASSIGNED', 'FULFILLED')
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<SubstitutionTicketRow>(
      sql,
      [
        params.id,
        params.cancelCode,
        params.cancelReason ?? null,
        params.handledBy ?? null,
        params.handledByName ?? null,
      ],
      client
    );
    return row ? mapRowToSubstitutionTicketRecord(row) : null;
  }

  /**
   * Conditionally transitions ASSIGNED substitution tickets for the given timeslots to
   * FULFILLED (daily 02:00 close linkage). Returns the fulfilled ticket id -> timeslot id
   * refs; repeated calls are idempotent because only ASSIGNED rows are updated.
   */
  async markFulfilledByTimeslotIds(
    timeslotIds: string[],
    client: PoolClient
  ): Promise<Array<{ id: string; timeslotId: string }>> {
    if (timeslotIds.length === 0) {
      return [];
    }
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'FULFILLED',
          updated_at = NOW()
      WHERE timeslot_id = ANY($1::text[])
        AND status = 'ASSIGNED'
      RETURNING id, timeslot_id;
    `;
    const rows = await this.executeQuery<QueryResultRow & { id: string; timeslot_id: string }>(
      sql,
      [timeslotIds],
      client
    );
    return rows.map((row) => ({ id: row.id, timeslotId: row.timeslot_id }));
  }

  /**
   * Counts ASSIGNED substitution tickets where the teacher is the substitute and the
   * underlying lesson is scheduled on or after the given UTC+8 date
   * (teacher resignation guard: unexecuted substitution).
   */
  async countAssignedByTeacher(
    teacherId: string,
    fromDate: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName} st
      JOIN dream.timeslots t ON t.id = st.timeslot_id
      WHERE st.status = 'ASSIGNED'
        AND st.substitute_teacher_id = $1
        AND t.lesson_date >= $2::date;
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [teacherId, fromDate],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  async findActivePendingTicketsForTab3(
    client?: PoolClient
  ): Promise<SubstitutionTicketRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE status = 'PENDING_ASSIGN'
      ORDER BY created_at DESC, id DESC;
    `;
    const rows = await this.executeQuery<SubstitutionTicketRow>(sql, [], client);
    return rows.map(mapRowToSubstitutionTicketRecord);
  }

  async findLatestByTimeslotIds(
    timeslotIds: string[],
    client?: PoolClient
  ): Promise<Map<string, SubstitutionTicketRecord>> {
    const result = new Map<string, SubstitutionTicketRecord>();
    if (timeslotIds.length === 0) {
      return result;
    }
    const sql = `
      SELECT DISTINCT ON (timeslot_id) *
      FROM ${this.fullTableName}
      WHERE timeslot_id = ANY($1::text[])
      ORDER BY timeslot_id, created_at DESC, id DESC;
    `;
    const rows = await this.executeQuery<SubstitutionTicketRow>(sql, [timeslotIds], client);
    for (const row of rows) {
      const record = mapRowToSubstitutionTicketRecord(row);
      result.set(record.timeslotId, record);
    }
    return result;
  }

  /**
   * Checks whether any substitution ticket references the teacher (all-time, any status)
   * as either original or substitute teacher. Used by inactive teacher deletion guard.
   */
  async existsAnyByTeacherId(teacherId: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE original_teacher_id = $1
         OR substitute_teacher_id = $1
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(sql, [teacherId], client);
    return Boolean(row);
  }
}
