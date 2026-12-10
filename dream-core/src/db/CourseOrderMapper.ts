/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type {
  CourseOrderRecord,
  CourseOrderRow,
  NegotiationStatus,
  OrderKind,
  OrderSource,
  OrderStatus,
} from '../modules/orders/orders.types.js';

export interface CreateCourseOrderDbInput {
  id?: string;
  orderKind: OrderKind;
  source?: OrderSource;
  status?: OrderStatus;
  studentProfileId?: string | null;
  parentAccountId?: string | null;
  classId?: string | null;
  holderAccountId: string;
  intendedTeacherProfileId?: string | null;
  hasExtraPrepFee?: boolean;
  totalLessons: number;
  expectedPoints?: number | null;
  receivedPoints: number;
  forceSubmitReason?: string | null;
  hasProof?: boolean;
  renewalCycleStart?: string | null;
  renewalTargetKey?: string | null;
  overdueCancelAt?: Date | string | null;
  holdSkipReason?: string | null;
  linkedDissolvedClassId?: string | null;
  businessRemark?: string | null;
  createdBy: string;
}

export interface CourseOrderListFilter {
  status?: OrderStatus;
  holderAccountId?: string;
  studentProfileId?: string;
  parentAccountId?: string;
  orderKind?: OrderKind;
  limit?: number;
  offset?: number;
}

export interface UpdateAutoRenewalOrderDbInput {
  totalLessons: number;
  expectedPoints: number | null;
  receivedPoints: number;
  intendedTeacherProfileId?: string | null;
  renewalTargetKey?: string | null;
  forceSubmitReason?: string | null;
}

export interface LatestPaidHolderRecord {
  orderId: string;
  holderAccountId: string;
}

interface LatestPaidHolderRow extends QueryResultRow {
  id: string;
  holder_account_id: string;
}

function toDate(val: Date | string): Date {
  return val instanceof Date ? val : new Date(val);
}

function toNullableDate(val: Date | string | null | undefined): Date | null {
  if (!val) {
    return null;
  }
  return toDate(val);
}

function toNullableDateStr(val: Date | string | null | undefined): string | null {
  if (!val) {
    return null;
  }
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  return String(val).slice(0, 10);
}

function parseJsonStringArray(val: string[] | string | null | undefined): string[] | null {
  if (val === null || val === undefined) {
    return null;
  }
  if (Array.isArray(val)) {
    return val;
  }
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed.map(String) : null;
  } catch {
    return null;
  }
}

export function mapRowToCourseOrderRecord(row: CourseOrderRow): CourseOrderRecord {
  return {
    id: row.id,
    orderKind: row.order_kind as OrderKind,
    source: row.source as OrderSource,
    status: row.status as OrderStatus,
    studentProfileId: row.student_profile_id ?? null,
    parentAccountId: row.parent_account_id ?? null,
    classId: row.class_id ?? null,
    holderAccountId: row.holder_account_id,
    intendedTeacherProfileId: row.intended_teacher_profile_id ?? null,
    hasExtraPrepFee: Boolean(row.has_extra_prep_fee),
    totalLessons: Number(row.total_lessons),
    expectedPoints: row.expected_points !== null ? Number(row.expected_points) : null,
    receivedPoints: Number(row.received_points),
    forceSubmitReason: row.force_submit_reason ?? null,
    cancelReason: row.cancel_reason ?? null,
    negotiationStatus: (row.negotiation_status as NegotiationStatus | null) ?? null,
    negotiationTags: parseJsonStringArray(row.negotiation_tags),
    negotiationNote: row.negotiation_note ?? null,
    hasProof: Boolean(row.has_proof),
    renewalCycleStart: toNullableDateStr(row.renewal_cycle_start),
    renewalTargetKey: row.renewal_target_key ?? null,
    overdueCancelAt: toNullableDate(row.overdue_cancel_at),
    holdSkipReason: row.hold_skip_reason ?? null,
    linkedDissolvedClassId: row.linked_dissolved_class_id ?? null,
    businessRemark: row.business_remark ?? null,
    editVersion: Number(row.edit_version),
    createdBy: row.created_by,
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
  };
}

/**
 * Single-table mapper for `dream.course_orders`.
 */
export class CourseOrderMapper extends BaseMapper<CourseOrderRow> {
  protected readonly tableName = 'course_orders';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async create(
    data: CreateCourseOrderDbInput,
    client?: PoolClient
  ): Promise<CourseOrderRecord> {
    const id = data.id || generateShortUuid();
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        order_kind,
        source,
        status,
        student_profile_id,
        parent_account_id,
        class_id,
        holder_account_id,
        intended_teacher_profile_id,
        has_extra_prep_fee,
        total_lessons,
        expected_points,
        received_points,
        force_submit_reason,
        has_proof,
        renewal_cycle_start,
        renewal_target_key,
        overdue_cancel_at,
        hold_skip_reason,
        linked_dissolved_class_id,
        business_remark,
        edit_version,
        created_by,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
        $16, $17, $18, $19, $20, $21, 0, $22, NOW(), NOW()
      )
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      data.orderKind,
      data.source ?? 'MANUAL',
      data.status ?? 'PENDING_CONFIRM',
      data.studentProfileId ?? null,
      data.parentAccountId ?? null,
      data.classId ?? null,
      data.holderAccountId,
      data.intendedTeacherProfileId ?? null,
      data.hasExtraPrepFee ?? false,
      data.totalLessons,
      data.expectedPoints ?? null,
      data.receivedPoints,
      data.forceSubmitReason ?? null,
      data.hasProof ?? false,
      data.renewalCycleStart ?? null,
      data.renewalTargetKey ?? null,
      data.overdueCancelAt ?? null,
      data.holdSkipReason ?? null,
      data.linkedDissolvedClassId ?? null,
      data.businessRemark ?? null,
      data.createdBy,
    ];

    const row = await this.executeQuerySingle<CourseOrderRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to create course order record: no row returned');
    }
    return mapRowToCourseOrderRecord(row);
  }

  async findById(id: string, client?: PoolClient): Promise<CourseOrderRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<CourseOrderRow>(sql, [id], client);
    return row ? mapRowToCourseOrderRecord(row) : null;
  }

  async findByIdForUpdate(id: string, client: PoolClient): Promise<CourseOrderRecord | null> {
    if (!client) {
      throw new Error('findByIdForUpdate requires an active transaction client');
    }
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1
      FOR UPDATE;
    `;
    const row = await this.executeQuerySingle<CourseOrderRow>(sql, [id], client);
    return row ? mapRowToCourseOrderRecord(row) : null;
  }

  async listByFilter(
    filter: CourseOrderListFilter = {},
    client?: PoolClient
  ): Promise<CourseOrderRecord[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    if (filter.status !== undefined) {
      conditions.push(`status = $${paramIndex++}`);
      params.push(filter.status);
    }
    if (filter.holderAccountId !== undefined) {
      conditions.push(`holder_account_id = $${paramIndex++}`);
      params.push(filter.holderAccountId);
    }
    if (filter.studentProfileId !== undefined) {
      conditions.push(`student_profile_id = $${paramIndex++}`);
      params.push(filter.studentProfileId);
    }
    if (filter.parentAccountId !== undefined) {
      conditions.push(`parent_account_id = $${paramIndex++}`);
      params.push(filter.parentAccountId);
    }
    if (filter.orderKind !== undefined) {
      conditions.push(`order_kind = $${paramIndex++}`);
      params.push(filter.orderKind);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(Math.max(1, filter.limit ?? 50), 200);
    const offset = Math.max(0, filter.offset ?? 0);

    params.push(limit, offset);

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      ${whereClause}
      ORDER BY created_at DESC, id DESC
      LIMIT $${paramIndex++} OFFSET $${paramIndex++};
    `;

    const rows = await this.executeQuery<CourseOrderRow>(sql, params, client);
    return rows.map(mapRowToCourseOrderRecord);
  }

  /**
   * Lists orders visible to a monitor acting either as the funds holder or as the current
   * monitor of a pending auto-renewal order's intended teacher. Collaborator visibility is
   * scoped to `AUTO_RENEWAL` + `PENDING_CONFIRM`; manual orders stay holder/admin-only.
   * `teacherMonitorProfileId = null` disables the collaborator branch.
   */
  async listByHolderOrTeacherMonitor(
    holderAccountId: string,
    teacherMonitorProfileId: string | null,
    filter: CourseOrderListFilter = {},
    client?: PoolClient
  ): Promise<CourseOrderRecord[]> {
    const conditions: string[] = [
      '(o.holder_account_id = $1 OR ($2::varchar IS NOT NULL AND t.monitor_profile_id = $2 AND o.source = \'AUTO_RENEWAL\' AND o.status = \'PENDING_CONFIRM\'))',
    ];
    const params: unknown[] = [holderAccountId, teacherMonitorProfileId];
    let paramIndex = 3;

    if (filter.status !== undefined) {
      conditions.push(`o.status = $${paramIndex++}`);
      params.push(filter.status);
    }
    if (filter.studentProfileId !== undefined) {
      conditions.push(`o.student_profile_id = $${paramIndex++}`);
      params.push(filter.studentProfileId);
    }
    if (filter.orderKind !== undefined) {
      conditions.push(`o.order_kind = $${paramIndex++}`);
      params.push(filter.orderKind);
    }

    const limit = Math.min(Math.max(1, filter.limit ?? 50), 200);
    const offset = Math.max(0, filter.offset ?? 0);
    params.push(limit, offset);

    const sql = `
      SELECT DISTINCT o.*
      FROM ${this.fullTableName} o
      LEFT JOIN dream.teacher_profiles t ON t.id = o.intended_teacher_profile_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY o.created_at DESC, o.id DESC
      LIMIT $${paramIndex++} OFFSET $${paramIndex++};
    `;

    const rows = await this.executeQuery<CourseOrderRow>(sql, params, client);
    return rows.map(mapRowToCourseOrderRecord);
  }

  async markPaid(
    id: string,
    expectedEditVersion: number,
    client: PoolClient
  ): Promise<CourseOrderRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'PAID',
          edit_version = edit_version + 1,
          updated_at = NOW()
      WHERE id = $1
        AND status = 'PENDING_CONFIRM'
        AND edit_version = $2
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<CourseOrderRow>(
      sql,
      [id, expectedEditVersion],
      client
    );
    return row ? mapRowToCourseOrderRecord(row) : null;
  }

  async markCancelled(
    id: string,
    expectedEditVersion: number,
    cancelReason: string,
    client: PoolClient
  ): Promise<CourseOrderRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'CANCELLED',
          cancel_reason = $3,
          edit_version = edit_version + 1,
          updated_at = NOW()
      WHERE id = $1
        AND status = 'PENDING_CONFIRM'
        AND edit_version = $2
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<CourseOrderRow>(
      sql,
      [id, expectedEditVersion, cancelReason],
      client
    );
    return row ? mapRowToCourseOrderRecord(row) : null;
  }

  async markHasProof(id: string, client: PoolClient): Promise<CourseOrderRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET has_proof = TRUE,
          updated_at = NOW()
      WHERE id = $1
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<CourseOrderRow>(sql, [id], client);
    return row ? mapRowToCourseOrderRecord(row) : null;
  }

  async updateAutoRenewalOrder(
    id: string,
    expectedEditVersion: number,
    data: UpdateAutoRenewalOrderDbInput,
    client: PoolClient
  ): Promise<CourseOrderRecord | null> {
    const setClauses: string[] = [
      'total_lessons = $3',
      'expected_points = $4',
      'received_points = $5',
      'force_submit_reason = $6',
      'edit_version = edit_version + 1',
      'updated_at = NOW()',
    ];
    const params: unknown[] = [
      id,
      expectedEditVersion,
      data.totalLessons,
      data.expectedPoints,
      data.receivedPoints,
      data.forceSubmitReason ?? null,
    ];
    let paramIndex = 7;

    if (data.intendedTeacherProfileId !== undefined) {
      setClauses.push(`intended_teacher_profile_id = $${paramIndex++}`);
      params.push(data.intendedTeacherProfileId);
    }
    if (data.renewalTargetKey !== undefined) {
      setClauses.push(`renewal_target_key = $${paramIndex++}`);
      params.push(data.renewalTargetKey);
    }

    const sql = `
      UPDATE ${this.fullTableName}
      SET ${setClauses.join(', ')}
      WHERE id = $1
        AND status = 'PENDING_CONFIRM'
        AND edit_version = $2
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<CourseOrderRow>(sql, params, client);
    return row ? mapRowToCourseOrderRecord(row) : null;
  }

  async updateNegotiation(
    id: string,
    negotiationStatus: NegotiationStatus,
    tags: string[],
    note: string,
    client: PoolClient
  ): Promise<CourseOrderRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET negotiation_status = $2,
          negotiation_tags = $3::jsonb,
          negotiation_note = $4,
          updated_at = NOW()
      WHERE id = $1
        AND status = 'PENDING_CONFIRM'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<CourseOrderRow>(
      sql,
      [id, negotiationStatus, JSON.stringify(tags), note],
      client
    );
    return row ? mapRowToCourseOrderRecord(row) : null;
  }

  /**
   * Marks a `PENDING_MONITOR` negotiation as `HANDLED` on a pending auto-renewal order.
   * Negotiation tags and note are intentionally left untouched.
   */
  async markNegotiationHandled(
    orderId: string,
    client: PoolClient
  ): Promise<CourseOrderRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET negotiation_status = 'HANDLED',
          updated_at = NOW()
      WHERE id = $1
        AND negotiation_status = 'PENDING_MONITOR'
        AND status = 'PENDING_CONFIRM'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<CourseOrderRow>(sql, [orderId], client);
    return row ? mapRowToCourseOrderRecord(row) : null;
  }

  async countEffectiveByClass(classId: string, client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE class_id = $1 AND status <> 'CANCELLED';
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [classId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Counts PENDING_CONFIRM course orders for a student (student asset guard: active orders).
   */
  async countPendingByStudent(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1
        AND status = 'PENDING_CONFIRM';
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [studentProfileId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Counts PENDING_CONFIRM course orders held by an account
   * (monitor resignation guard: financial settlement).
   */
  async countPendingByHolder(accountId: string, client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE holder_account_id = $1
        AND status = 'PENDING_CONFIRM';
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [accountId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Counts all historical course orders for a student regardless of status (including CANCELLED).
   */
  async countTotalByStudent(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [studentProfileId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  async listPendingAutoRenewalByStudent(
    studentProfileId: string,
    client: PoolClient
  ): Promise<CourseOrderRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1
        AND source = 'AUTO_RENEWAL'
        AND status = 'PENDING_CONFIRM'
      ORDER BY created_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<CourseOrderRow>(sql, [studentProfileId], client);
    return rows.map(mapRowToCourseOrderRecord);
  }

  async backfillParentByStudent(
    studentProfileId: string,
    parentAccountId: string,
    client: PoolClient
  ): Promise<number> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET parent_account_id = $2,
          updated_at = NOW()
      WHERE student_profile_id = $1
        AND parent_account_id IS NULL
      RETURNING id;
    `;
    const rows = await this.executeQuery<QueryResultRow>(
      sql,
      [studentProfileId, parentAccountId],
      client
    );
    return rows.length;
  }

  /**
   * Finds the latest PAID 1v1 order holder account for a student profile.
   */
  async findLatestPaidOneOnOneByStudent(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<LatestPaidHolderRecord | null> {
    const sql = `
      SELECT id, holder_account_id
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1
        AND order_kind = 'ONE_ON_ONE'
        AND status = 'PAID'
      ORDER BY updated_at DESC, id DESC
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<LatestPaidHolderRow>(sql, [studentProfileId], client);
    if (!row) {
      return null;
    }
    return {
      orderId: row.id,
      holderAccountId: row.holder_account_id,
    };
  }

  /**
   * Finds the latest non-cancelled auto-renewal order for a (target, cycleStart) pair.
   */
  async findAutoRenewalNonCancelled(
    renewalTargetKey: string,
    cycleStart: string,
    client?: PoolClient
  ): Promise<CourseOrderRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE source = 'AUTO_RENEWAL'
        AND renewal_target_key = $1
        AND renewal_cycle_start = $2::date
        AND status <> 'CANCELLED'
      ORDER BY created_at DESC
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<CourseOrderRow>(
      sql,
      [renewalTargetKey, cycleStart],
      client
    );
    return row ? mapRowToCourseOrderRecord(row) : null;
  }

  /**
   * Lists overdue PENDING_CONFIRM auto-renewal orders ordered by overdue_cancel_at ASC, id ASC.
   * Defaults to 200 rows, capped at 500. Supports offset paging so a caller can sweep through
   * the full overdue set without skipping proof-pending rows that stay PENDING_CONFIRM.
   */
  async listOverdueAutoRenewalPending(
    nowUtc8: Date,
    limit = 200,
    offset = 0,
    client?: PoolClient
  ): Promise<CourseOrderRecord[]> {
    const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 500);
    const safeOffset = Math.max(0, Math.floor(offset));
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE source = 'AUTO_RENEWAL'
        AND status = 'PENDING_CONFIRM'
        AND overdue_cancel_at <= $1
      ORDER BY overdue_cancel_at ASC, id ASC
      LIMIT $2 OFFSET $3;
    `;
    const rows = await this.executeQuery<CourseOrderRow>(
      sql,
      [nowUtc8, safeLimit, safeOffset],
      client
    );
    return rows.map(mapRowToCourseOrderRecord);
  }

  /**
   * Lists PENDING_CONFIRM auto-renewal orders whose overdue-cancel boundary falls strictly
   * after `nowUtc8` and on or before `untilUtc8`, ordered by overdue_cancel_at ASC, id ASC.
   * The open lower bound keeps past-due rows from starving the reminder scan. Defaults to
   * 200 rows, capped at 1000.
   */
  async listPendingAutoRenewalBetween(
    nowUtc8: Date,
    untilUtc8: Date,
    limit = 200,
    client?: PoolClient
  ): Promise<CourseOrderRecord[]> {
    const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 1000);
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE source = 'AUTO_RENEWAL'
        AND status = 'PENDING_CONFIRM'
        AND overdue_cancel_at > $1
        AND overdue_cancel_at <= $2
      ORDER BY overdue_cancel_at ASC, id ASC
      LIMIT $3;
    `;
    const rows = await this.executeQuery<CourseOrderRow>(
      sql,
      [nowUtc8, untilUtc8, safeLimit],
      client
    );
    return rows.map(mapRowToCourseOrderRecord);
  }

  /**
   * Lists auto-renewal orders for a renewal target key, newest cycle first, capped by limit.
   * Used by the overdue release sweep to detect two consecutive cancelled group cycles.
   */
  async listAutoRenewalByTarget(
    renewalTargetKey: string,
    limit: number,
    client?: PoolClient
  ): Promise<CourseOrderRecord[]> {
    const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 500);
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE source = 'AUTO_RENEWAL'
        AND renewal_target_key = $1
      ORDER BY renewal_cycle_start DESC, created_at DESC
      LIMIT $2;
    `;
    const rows = await this.executeQuery<CourseOrderRow>(
      sql,
      [renewalTargetKey, safeLimit],
      client
    );
    return rows.map(mapRowToCourseOrderRecord);
  }

  /**
   * Idempotently inserts an AUTO_RENEWAL order keyed by the partial unique index
   * `uq_course_orders_auto_renewal (renewal_target_key, renewal_cycle_start)`.
   * Returns null (no row) when a non-cancelled order for the same target+cycle already
   * exists, so callers must treat null as "skip, already created".
   */
  async createAutoRenewalOrderIdempotent(
    data: CreateCourseOrderDbInput,
    client: PoolClient
  ): Promise<CourseOrderRecord | null> {
    if (
      data.source !== 'AUTO_RENEWAL' ||
      !data.renewalTargetKey ||
      !data.renewalCycleStart ||
      !data.overdueCancelAt
    ) {
      throw new Error(
        'createAutoRenewalOrderIdempotent requires source=AUTO_RENEWAL, renewalTargetKey, renewalCycleStart and overdueCancelAt'
      );
    }

    const id = data.id || generateShortUuid();
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        order_kind,
        source,
        status,
        student_profile_id,
        parent_account_id,
        class_id,
        holder_account_id,
        intended_teacher_profile_id,
        has_extra_prep_fee,
        total_lessons,
        expected_points,
        received_points,
        force_submit_reason,
        has_proof,
        renewal_cycle_start,
        renewal_target_key,
        overdue_cancel_at,
        hold_skip_reason,
        linked_dissolved_class_id,
        business_remark,
        edit_version,
        created_by,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, 'AUTO_RENEWAL', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
        $15, $16, $17, $18, $19, $20, 0, $21, NOW(), NOW()
      )
      ON CONFLICT (renewal_target_key, renewal_cycle_start)
        WHERE source = 'AUTO_RENEWAL' AND status <> 'CANCELLED'
        DO NOTHING
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      data.orderKind,
      data.status ?? 'PENDING_CONFIRM',
      data.studentProfileId ?? null,
      data.parentAccountId ?? null,
      data.classId ?? null,
      data.holderAccountId,
      data.intendedTeacherProfileId ?? null,
      data.hasExtraPrepFee ?? false,
      data.totalLessons,
      data.expectedPoints ?? null,
      data.receivedPoints,
      data.forceSubmitReason ?? null,
      data.hasProof ?? false,
      data.renewalCycleStart ?? null,
      data.renewalTargetKey ?? null,
      data.overdueCancelAt ?? null,
      data.holdSkipReason ?? null,
      data.linkedDissolvedClassId ?? null,
      data.businessRemark ?? null,
      data.createdBy,
    ];

    const row = await this.executeQuerySingle<CourseOrderRow>(sql, params, client);
    return row ? mapRowToCourseOrderRecord(row) : null;
  }

  /**
   * Writes back the overdue-cancel boundary and hold-skip reason onto an AUTO_RENEWAL
   * PENDING_CONFIRM order (conditional update so concurrent release cannot clobber it).
   */
  async updateAutoRenewalBoundary(
    orderId: string,
    params: { overdueCancelAt: Date; holdSkipReason: string | null },
    client: PoolClient
  ): Promise<CourseOrderRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET overdue_cancel_at = $2,
          hold_skip_reason = $3,
          updated_at = NOW()
      WHERE id = $1
        AND source = 'AUTO_RENEWAL'
        AND status = 'PENDING_CONFIRM'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<CourseOrderRow>(
      sql,
      [orderId, params.overdueCancelAt, params.holdSkipReason],
      client
    );
    return row ? mapRowToCourseOrderRecord(row) : null;
  }
}
