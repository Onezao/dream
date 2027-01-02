/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type {
  CourseOrderRecord,
  CourseOrderRow,
  HoldSkippedWeekInfo,
  NegotiationStatus,
  OrderKind,
  OrderSource,
  OrderStatus,
  PreScheduleKind,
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
  preScheduleKind?: PreScheduleKind | null;
  idempotencyKey?: string | null;
  holdSkipReason?: string | null;
  holdSkippedWeeks?: HoldSkippedWeekInfo[] | null;
  linkedDissolvedClassId?: string | null;
  businessRemark?: string | null;
  createdBy: string;
}

export interface CourseOrderListFilter {
  status?: OrderStatus;
  source?: OrderSource;
  createdFrom?: Date;
  createdTo?: Date;
  keyword?: string;
  holderAccountId?: string;
  studentProfileId?: string;
  parentAccountId?: string;
  orderKind?: OrderKind;
  hasRefundableUnscheduled?: boolean;
  actorHolderAccountId?: string;
  limit?: number;
  offset?: number;
}

export interface CourseOrderPageResult {
  items: CourseOrderRecord[];
  total: number;
}

/**
 * Escapes LIKE/ILIKE wildcard characters so user keywords match literally.
 */
export function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
}

const ORDER_LIST_PRIORITY_ORDER_BY = `
  CASE o.status
    WHEN 'PENDING_CONFIRM' THEN 0
    WHEN 'PAID' THEN 1
    ELSE 2
  END ASC,
  CASE
    WHEN o.status = 'PENDING_CONFIRM' AND (
      (o.source = 'PRE_SCHEDULED' AND o.has_proof = TRUE AND o.overdue_cancel_at IS NOT NULL AND o.overdue_cancel_at <= NOW())
      OR (o.source <> 'PRE_SCHEDULED' AND (o.overdue_cancel_at IS NOT NULL OR o.hold_skip_reason IS NOT NULL OR o.negotiation_status = 'PENDING_MONITOR'))
    ) THEN 0
    ELSE 1
  END ASC,
  CASE
    WHEN o.status = 'PENDING_CONFIRM' AND o.source IN ('AUTO_RENEWAL', 'PRE_SCHEDULED') THEN 0
    ELSE 1
  END ASC,
  o.created_at DESC,
  o.id DESC`;

interface BuiltWhereClause {
  conditions: string[];
  params: unknown[];
  nextParamIndex: number;
  needsStudentJoin: boolean;
  needsClassJoin: boolean;
}

function appendCommonOrderConditions(
  filter: CourseOrderListFilter,
  conditions: string[],
  params: unknown[],
  startIndex: number
): { nextParamIndex: number; needsStudentJoin: boolean; needsClassJoin: boolean } {
  let paramIndex = startIndex;
  let needsStudentJoin = false;
  let needsClassJoin = false;

  if (filter.status !== undefined) {
    conditions.push(`o.status = $${paramIndex++}`);
    params.push(filter.status);
  }
  if (filter.source !== undefined) {
    conditions.push(`o.source = $${paramIndex++}`);
    params.push(filter.source);
  }
  if (filter.createdFrom !== undefined) {
    conditions.push(`o.created_at >= $${paramIndex++}`);
    params.push(filter.createdFrom);
  }
  if (filter.createdTo !== undefined) {
    conditions.push(`o.created_at < $${paramIndex++}`);
    params.push(filter.createdTo);
  }
  if (filter.orderKind !== undefined) {
    conditions.push(`o.order_kind = $${paramIndex++}`);
    params.push(filter.orderKind);
  }

  if (filter.hasRefundableUnscheduled === true) {
    needsStudentJoin = true;
    conditions.push(`o.order_kind = 'ONE_ON_ONE'`);
    conditions.push(`o.status = 'PAID'`);
    if (filter.studentProfileId !== undefined) {
      const studentParam = paramIndex++;
      params.push(filter.studentProfileId);
      conditions.push(
        `(o.student_profile_id = $${studentParam} OR (orig_sp.status = 'ARCHIVED' AND EXISTS (
          SELECT 1 FROM dream.timeslots ts2
          WHERE ts2.order_id = o.id
            AND ts2.status = 'UNSCHEDULED'
            AND ts2.slot_kind = 'ONE_ON_ONE'
            AND ts2.student_profile_id = $${studentParam}
        )))`
      );
    }
    conditions.push(`EXISTS (
      SELECT 1 FROM dream.timeslots ts
      WHERE ts.order_id = o.id
        AND ts.status = 'UNSCHEDULED'
        AND ts.slot_kind = 'ONE_ON_ONE'
        AND (ts.student_profile_id = o.student_profile_id OR orig_sp.status = 'ARCHIVED')
    )`);
  } else if (filter.studentProfileId !== undefined) {
    conditions.push(`o.student_profile_id = $${paramIndex++}`);
    params.push(filter.studentProfileId);
  }

  const trimmedKeyword = filter.keyword?.trim();
  if (trimmedKeyword) {
    needsStudentJoin = true;
    needsClassJoin = true;
    const kwParam = paramIndex++;
    params.push(`%${escapeLikePattern(trimmedKeyword)}%`);
    conditions.push(
      `(o.id ILIKE $${kwParam} ESCAPE '\\' OR orig_sp.nickname ILIKE $${kwParam} ESCAPE '\\' OR orig_sp.english_name ILIKE $${kwParam} ESCAPE '\\' OR grp_cls.name ILIKE $${kwParam} ESCAPE '\\' OR grp_cls.short_name ILIKE $${kwParam} ESCAPE '\\')`
    );
  }

  return { nextParamIndex: paramIndex, needsStudentJoin, needsClassJoin };
}

function buildFilterWhereClause(filter: CourseOrderListFilter): BuiltWhereClause {
  const conditions: string[] = [];
  const params: unknown[] = [];
  let paramIndex = 1;

  if (filter.holderAccountId !== undefined) {
    conditions.push(`o.holder_account_id = $${paramIndex++}`);
    params.push(filter.holderAccountId);
  }
  if (filter.actorHolderAccountId !== undefined && filter.hasRefundableUnscheduled === true) {
    conditions.push(`o.holder_account_id = $${paramIndex++}`);
    params.push(filter.actorHolderAccountId);
  }
  if (filter.parentAccountId !== undefined) {
    conditions.push(`o.parent_account_id = $${paramIndex++}`);
    params.push(filter.parentAccountId);
  }

  const common = appendCommonOrderConditions(filter, conditions, params, paramIndex);
  return {
    conditions,
    params,
    nextParamIndex: common.nextParamIndex,
    needsStudentJoin: common.needsStudentJoin,
    needsClassJoin: common.needsClassJoin,
  };
}

function buildMonitorWhereClause(
  holderAccountId: string,
  teacherMonitorProfileId: string | null,
  filter: CourseOrderListFilter
): BuiltWhereClause {
  const params: unknown[] =
    filter.hasRefundableUnscheduled === true
      ? [holderAccountId]
      : [holderAccountId, teacherMonitorProfileId];
  const conditions: string[] =
    filter.hasRefundableUnscheduled === true
      ? [`o.holder_account_id = $1`]
      : [
          `(o.holder_account_id = $1
            OR ($2::varchar IS NOT NULL AND (
              (o.source IN ('AUTO_RENEWAL', 'PRE_SCHEDULED') AND o.status = 'PENDING_CONFIRM' AND EXISTS (
                SELECT 1 FROM dream.teacher_profiles t
                WHERE t.id = o.intended_teacher_profile_id
                  AND t.monitor_profile_id = $2
              ))
              OR (o.order_kind = 'ONE_ON_ONE' AND (
                EXISTS (
                  SELECT 1 FROM dream.teacher_profiles t
                  WHERE t.id = o.intended_teacher_profile_id
                    AND t.monitor_profile_id = $2
                )
                OR EXISTS (
                  SELECT 1
                  FROM dream.timeslots ts
                  JOIN dream.teacher_profiles tt
                    ON tt.id = COALESCE(ts.current_teacher_id, ts.original_teacher_id)
                  WHERE ts.student_profile_id = o.student_profile_id
                    AND ts.status IN ('UNSCHEDULED', 'SCHEDULED')
                    AND tt.monitor_profile_id = $2
                )
              ))
            )))`,
        ];

  const common = appendCommonOrderConditions(filter, conditions, params, params.length + 1);
  return {
    conditions,
    params,
    nextParamIndex: common.nextParamIndex,
    needsStudentJoin: common.needsStudentJoin,
    needsClassJoin: common.needsClassJoin,
  };
}

function buildJoinClause(needsStudentJoin: boolean, needsClassJoin: boolean): string {
  const joins: string[] = [];
  if (needsStudentJoin) {
    joins.push('LEFT JOIN dream.student_profiles orig_sp ON orig_sp.id = o.student_profile_id');
  }
  if (needsClassJoin) {
    joins.push('LEFT JOIN dream.classes grp_cls ON grp_cls.id = o.class_id');
  }
  return joins.join('\n      ');
}

export interface UpdateAutoRenewalOrderDbInput {
  totalLessons: number;
  expectedPoints: number | null;
  receivedPoints: number;
  intendedTeacherProfileId?: string | null;
  renewalTargetKey?: string | null;
  forceSubmitReason?: string | null;
  holdSkippedWeeks?: HoldSkippedWeekInfo[] | null;
}

export interface UpdatePreScheduledOrderDbInput {
  totalLessons: number;
  expectedPoints: number | null;
  receivedPoints: number;
  hasExtraPrepFee?: boolean;
  intendedTeacherProfileId?: string | null;
  overdueCancelAt?: Date | string | null;
  forceSubmitReason?: string | null;
}

export interface LatestPaidHolderRecord {
  orderId: string;
  holderAccountId: string;
}

export interface PendingRenewalOrderSummary {
  orderId: string;
  studentProfileId: string;
  studentNickname: string;
  packageName: string;
  totalLessons: number;
  priceTierPoints: number;
  overdueCancelAt: Date | null;
  monitorProfileId: string | null;
  monitorWechatQrKey: string | null;
}

export interface StudentHolderMonitorContact {
  studentProfileId: string;
  monitorProfileId: string;
  monitorWechatQrKey: string | null;
  monitorDisplayName: string | null;
}

export interface ParentOrderKeysetItem {
  orderId: string;
  studentProfileId: string;
  studentNickname: string;
  classId?: string | null;
  orderKind?: 'ONE_ON_ONE' | 'GROUP';
  packageName: string;
  totalCount: number;
  remainingCount: number;
  priceTierPoints: number;
  isRenewalPinned: boolean;
  status: string;
  createdAt: Date;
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

function parseHoldSkippedWeeks(
  val: HoldSkippedWeekInfo[] | string | null | undefined
): HoldSkippedWeekInfo[] | null {
  if (val === null || val === undefined) {
    return null;
  }
  if (Array.isArray(val)) {
    return val;
  }
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? (parsed as HoldSkippedWeekInfo[]) : null;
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
    hasDeduction: Boolean(row.has_deduction),
    refundableUnscheduledCount:
      row.refundable_unscheduled_count !== undefined &&
      row.refundable_unscheduled_count !== null
        ? Number(row.refundable_unscheduled_count)
        : undefined,
    renewalCycleStart: toNullableDateStr(row.renewal_cycle_start),
    renewalTargetKey: row.renewal_target_key ?? null,
    overdueCancelAt: toNullableDate(row.overdue_cancel_at),
    preScheduleKind: (row.pre_schedule_kind as PreScheduleKind | null) ?? null,
    idempotencyKey: row.idempotency_key ?? null,
    holdSkipReason: row.hold_skip_reason ?? null,
    holdSkippedWeeks: parseHoldSkippedWeeks(row.hold_skipped_weeks),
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
        pre_schedule_kind,
        idempotency_key,
        hold_skip_reason,
        hold_skipped_weeks,
        linked_dissolved_class_id,
        business_remark,
        edit_version,
        created_by,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
        $16, $17, $18, $19, $20, $21, $22, $23, $24, 0, $25, NOW(), NOW()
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
      data.preScheduleKind ?? null,
      data.idempotencyKey ?? null,
      data.holdSkipReason ?? null,
      data.holdSkippedWeeks ? JSON.stringify(data.holdSkippedWeeks) : null,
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

  async findByIdempotencyKey(
    idempotencyKey: string,
    client?: PoolClient
  ): Promise<CourseOrderRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE idempotency_key = $1
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<CourseOrderRow>(sql, [idempotencyKey], client);
    return row ? mapRowToCourseOrderRecord(row) : null;
  }

  /**
   * Finds PENDING_CONFIRM PRE_SCHEDULED orders for the same (student, teacher, kind) tuple.
   * Used for non-blocking duplicate confirmation reminders before creating a new hold order.
   */
  async findActivePreScheduledByStudentTeacher(
    studentProfileId: string,
    teacherProfileId: string,
    preScheduleKind: PreScheduleKind,
    client?: PoolClient
  ): Promise<CourseOrderRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE student_profile_id = $1
        AND intended_teacher_profile_id = $2
        AND source = 'PRE_SCHEDULED'
        AND pre_schedule_kind = $3
        AND status = 'PENDING_CONFIRM'
      ORDER BY created_at DESC, id DESC;
    `;
    const rows = await this.executeQuery<CourseOrderRow>(
      sql,
      [studentProfileId, teacherProfileId, preScheduleKind],
      client
    );
    return rows.map(mapRowToCourseOrderRecord);
  }

  async listByFilter(
    filter: CourseOrderListFilter = {},
    client?: PoolClient
  ): Promise<CourseOrderRecord[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    if (filter.status !== undefined) {
      conditions.push(`o.status = $${paramIndex++}`);
      params.push(filter.status);
    }
    if (filter.holderAccountId !== undefined) {
      conditions.push(`o.holder_account_id = $${paramIndex++}`);
      params.push(filter.holderAccountId);
    }
    if (filter.actorHolderAccountId !== undefined && filter.hasRefundableUnscheduled === true) {
      conditions.push(`o.holder_account_id = $${paramIndex++}`);
      params.push(filter.actorHolderAccountId);
    }
    if (filter.parentAccountId !== undefined) {
      conditions.push(`o.parent_account_id = $${paramIndex++}`);
      params.push(filter.parentAccountId);
    }
    if (filter.orderKind !== undefined) {
      conditions.push(`o.order_kind = $${paramIndex++}`);
      params.push(filter.orderKind);
    }

    if (filter.hasRefundableUnscheduled === true) {
      conditions.push(`o.order_kind = 'ONE_ON_ONE'`);
      conditions.push(`o.status = 'PAID'`);
      if (filter.studentProfileId !== undefined) {
        const studentParam = paramIndex++;
        params.push(filter.studentProfileId);
        conditions.push(
          `(o.student_profile_id = $${studentParam} OR (orig_sp.status = 'ARCHIVED' AND EXISTS (
            SELECT 1 FROM dream.timeslots ts2
            WHERE ts2.order_id = o.id
              AND ts2.status = 'UNSCHEDULED'
              AND ts2.slot_kind = 'ONE_ON_ONE'
              AND ts2.student_profile_id = $${studentParam}
          )))`
        );
      }
      conditions.push(`EXISTS (
        SELECT 1 FROM dream.timeslots ts
        WHERE ts.order_id = o.id
          AND ts.status = 'UNSCHEDULED'
          AND ts.slot_kind = 'ONE_ON_ONE'
          AND (ts.student_profile_id = o.student_profile_id OR orig_sp.status = 'ARCHIVED')
      )`);
    } else if (filter.studentProfileId !== undefined) {
      conditions.push(`o.student_profile_id = $${paramIndex++}`);
      params.push(filter.studentProfileId);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(Math.max(1, filter.limit ?? 50), 200);
    const offset = Math.max(0, filter.offset ?? 0);

    params.push(limit, offset);

    const sql = `
      SELECT o.*,
        EXISTS (
          SELECT 1 FROM dream.credit_deduction_order_slices cdo WHERE cdo.order_id = o.id
        ) AS has_deduction,
        CASE
          WHEN o.order_kind = 'ONE_ON_ONE' AND o.status = 'PAID' THEN (
            SELECT COUNT(*)::int
            FROM dream.timeslots ts
            WHERE ts.order_id = o.id
              AND ts.status = 'UNSCHEDULED'
              AND ts.slot_kind = 'ONE_ON_ONE'
              AND (ts.student_profile_id = o.student_profile_id OR orig_sp.status = 'ARCHIVED')
          )
          ELSE 0
        END AS refundable_unscheduled_count
      FROM ${this.fullTableName} o
      LEFT JOIN dream.student_profiles orig_sp ON orig_sp.id = o.student_profile_id
      ${whereClause}
      ORDER BY o.created_at DESC, o.id DESC
      LIMIT $${paramIndex++} OFFSET $${paramIndex++};
    `;

    const rows = await this.executeQuery<CourseOrderRow>(sql, params, client);
    return rows.map(mapRowToCourseOrderRecord);
  }

  /**
   * Lists orders visible to a monitor acting either as the funds holder or as a read-only
   * collaborator:
   * - `AUTO_RENEWAL` + `PENDING_CONFIRM` whose intended teacher belongs to the monitor, or
   * - `ONE_ON_ONE` whose intended teacher or any active timeslot teacher belongs to the monitor.
   * When `filter.hasRefundableUnscheduled === true`, visibility narrows strictly to holder orders.
   * Collaborator visibility uses `EXISTS` semi-joins so the holder query never fans out rows.
   * `teacherMonitorProfileId = null` disables every collaborator branch.
   */
  async listByHolderOrTeacherMonitor(
    holderAccountId: string,
    teacherMonitorProfileId: string | null,
    filter: CourseOrderListFilter = {},
    client?: PoolClient
  ): Promise<CourseOrderRecord[]> {
    const params: unknown[] =
      filter.hasRefundableUnscheduled === true
        ? [holderAccountId]
        : [holderAccountId, teacherMonitorProfileId];
    let paramIndex = params.length + 1;

    const conditions: string[] =
      filter.hasRefundableUnscheduled === true
        ? [`o.holder_account_id = $1`]
        : [
            `(o.holder_account_id = $1
              OR ($2::varchar IS NOT NULL AND (
                (o.source IN ('AUTO_RENEWAL', 'PRE_SCHEDULED') AND o.status = 'PENDING_CONFIRM' AND EXISTS (
                  SELECT 1 FROM dream.teacher_profiles t
                  WHERE t.id = o.intended_teacher_profile_id
                    AND t.monitor_profile_id = $2
                ))
                OR (o.order_kind = 'ONE_ON_ONE' AND (
                  EXISTS (
                    SELECT 1 FROM dream.teacher_profiles t
                    WHERE t.id = o.intended_teacher_profile_id
                      AND t.monitor_profile_id = $2
                  )
                  OR EXISTS (
                    SELECT 1
                    FROM dream.timeslots ts
                    JOIN dream.teacher_profiles tt
                      ON tt.id = COALESCE(ts.current_teacher_id, ts.original_teacher_id)
                    WHERE ts.student_profile_id = o.student_profile_id
                      AND ts.status IN ('UNSCHEDULED', 'SCHEDULED')
                      AND tt.monitor_profile_id = $2
                  )
                ))
              )))`,
          ];

    if (filter.status !== undefined) {
      conditions.push(`o.status = $${paramIndex++}`);
      params.push(filter.status);
    }
    if (filter.orderKind !== undefined) {
      conditions.push(`o.order_kind = $${paramIndex++}`);
      params.push(filter.orderKind);
    }

    if (filter.hasRefundableUnscheduled === true) {
      conditions.push(`o.order_kind = 'ONE_ON_ONE'`);
      conditions.push(`o.status = 'PAID'`);
      if (filter.studentProfileId !== undefined) {
        const studentParam = paramIndex++;
        params.push(filter.studentProfileId);
        conditions.push(
          `(o.student_profile_id = $${studentParam} OR (orig_sp.status = 'ARCHIVED' AND EXISTS (
            SELECT 1 FROM dream.timeslots ts2
            WHERE ts2.order_id = o.id
              AND ts2.status = 'UNSCHEDULED'
              AND ts2.slot_kind = 'ONE_ON_ONE'
              AND ts2.student_profile_id = $${studentParam}
          )))`
        );
      }
      conditions.push(`EXISTS (
        SELECT 1 FROM dream.timeslots ts
        WHERE ts.order_id = o.id
          AND ts.status = 'UNSCHEDULED'
          AND ts.slot_kind = 'ONE_ON_ONE'
          AND (ts.student_profile_id = o.student_profile_id OR orig_sp.status = 'ARCHIVED')
      )`);
    } else if (filter.studentProfileId !== undefined) {
      conditions.push(`o.student_profile_id = $${paramIndex++}`);
      params.push(filter.studentProfileId);
    }

    const limit = Math.min(Math.max(1, filter.limit ?? 50), 200);
    const offset = Math.max(0, filter.offset ?? 0);
    params.push(limit, offset);

    const sql = `
      SELECT o.*,
        EXISTS (
          SELECT 1 FROM dream.credit_deduction_order_slices cdo WHERE cdo.order_id = o.id
        ) AS has_deduction,
        CASE
          WHEN o.order_kind = 'ONE_ON_ONE' AND o.status = 'PAID' THEN (
            SELECT COUNT(*)::int
            FROM dream.timeslots ts
            WHERE ts.order_id = o.id
              AND ts.status = 'UNSCHEDULED'
              AND ts.slot_kind = 'ONE_ON_ONE'
              AND (ts.student_profile_id = o.student_profile_id OR orig_sp.status = 'ARCHIVED')
          )
          ELSE 0
        END AS refundable_unscheduled_count
      FROM ${this.fullTableName} o
      LEFT JOIN dream.student_profiles orig_sp ON orig_sp.id = o.student_profile_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY o.created_at DESC, o.id DESC
      LIMIT $${paramIndex++} OFFSET $${paramIndex++};
    `;

    const rows = await this.executeQuery<CourseOrderRow>(sql, params, client);
    return rows.map(mapRowToCourseOrderRecord);
  }

  /**
   * Paginated list query with 4-level priority ordering and exact total count.
   * Locks page rows in a CTE first so correlated subqueries only evaluate for <= limit rows.
   */
  async listPageByFilter(
    filter: CourseOrderListFilter = {},
    client?: PoolClient
  ): Promise<CourseOrderPageResult> {
    const built = buildFilterWhereClause(filter);
    return this.executePagedOrderQuery(built, filter, client);
  }

  /**
   * Paginated monitor query (funds holder + read-only collaborator) with 4-level priority
   * ordering and exact total count. Locks page rows in a CTE first.
   */
  async listPageByHolderOrTeacherMonitor(
    holderAccountId: string,
    teacherMonitorProfileId: string | null,
    filter: CourseOrderListFilter = {},
    client?: PoolClient
  ): Promise<CourseOrderPageResult> {
    const built = buildMonitorWhereClause(holderAccountId, teacherMonitorProfileId, filter);
    return this.executePagedOrderQuery(built, filter, client);
  }

  /**
   * Counts all-time PENDING_CONFIRM orders matching optional scope filters.
   */
  async countPendingByFilter(
    filter: Pick<CourseOrderListFilter, 'orderKind' | 'parentAccountId' | 'holderAccountId'> = {},
    client?: PoolClient
  ): Promise<number> {
    const built = buildFilterWhereClause({
      ...filter,
      status: 'PENDING_CONFIRM',
    });
    const whereClause = built.conditions.length > 0 ? `WHERE ${built.conditions.join(' AND ')}` : '';
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName} o
      ${whereClause};
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      built.params,
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  /**
   * Counts all-time PENDING_CONFIRM orders visible to a monitor (holder or collaborator).
   */
  async countPendingByHolderOrTeacherMonitor(
    holderAccountId: string,
    teacherMonitorProfileId: string | null,
    client?: PoolClient
  ): Promise<number> {
    const built = buildMonitorWhereClause(holderAccountId, teacherMonitorProfileId, {
      status: 'PENDING_CONFIRM',
    });
    const whereClause = built.conditions.length > 0 ? `WHERE ${built.conditions.join(' AND ')}` : '';
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName} o
      ${whereClause};
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      built.params,
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  private async executePagedOrderQuery(
    built: BuiltWhereClause,
    filter: CourseOrderListFilter,
    client?: PoolClient
  ): Promise<CourseOrderPageResult> {
    const whereClause = built.conditions.length > 0 ? `WHERE ${built.conditions.join(' AND ')}` : '';
    const joinClause = buildJoinClause(built.needsStudentJoin, built.needsClassJoin);
    const limit = Math.min(Math.max(1, filter.limit ?? 50), 200);
    const offset = Math.max(0, filter.offset ?? 0);

    const limitParam = built.nextParamIndex;
    const offsetParam = built.nextParamIndex + 1;
    const pageParams = [...built.params, limit, offset];

    const pageSql = `
      WITH paged AS (
        SELECT o.*
        FROM ${this.fullTableName} o
        ${joinClause}
        ${whereClause}
        ORDER BY ${ORDER_LIST_PRIORITY_ORDER_BY}
        LIMIT $${limitParam} OFFSET $${offsetParam}
      )
      SELECT o.*,
        EXISTS (
          SELECT 1 FROM dream.credit_deduction_order_slices cdo WHERE cdo.order_id = o.id
        ) AS has_deduction,
        CASE
          WHEN o.order_kind = 'ONE_ON_ONE' AND o.status = 'PAID' THEN (
            SELECT COUNT(*)::int
            FROM dream.timeslots ts
            WHERE ts.order_id = o.id
              AND ts.status = 'UNSCHEDULED'
              AND ts.slot_kind = 'ONE_ON_ONE'
              AND (ts.student_profile_id = o.student_profile_id OR orig_sp.status = 'ARCHIVED')
          )
          ELSE 0
        END AS refundable_unscheduled_count
      FROM paged o
      LEFT JOIN dream.student_profiles orig_sp ON orig_sp.id = o.student_profile_id
      ORDER BY ${ORDER_LIST_PRIORITY_ORDER_BY};
    `;

    const countSql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName} o
      ${joinClause}
      ${whereClause};
    `;

    const [rows, countRow] = await Promise.all([
      this.executeQuery<CourseOrderRow>(pageSql, pageParams, client),
      this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
        countSql,
        built.params,
        client
      ),
    ]);

    return {
      items: rows.map(mapRowToCourseOrderRecord),
      total: countRow ? Number(countRow.cnt) : 0,
    };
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

  /**
   * Cancels all PENDING_CONFIRM GROUP course orders for a class during early dissolution.
   */
  async cancelPendingGroupByClass(
    classId: string,
    cancelReason: string,
    client: PoolClient
  ): Promise<CourseOrderRecord[]> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'CANCELLED',
          cancel_reason = $2,
          edit_version = edit_version + 1,
          updated_at = NOW()
      WHERE class_id = $1
        AND order_kind = 'GROUP'
        AND status = 'PENDING_CONFIRM'
      RETURNING *;
    `;
    const rows = await this.executeQuery<CourseOrderRow>(sql, [classId, cancelReason], client);
    return rows.map(mapRowToCourseOrderRecord);
  }

  async markHasProof(id: string, client: PoolClient): Promise<CourseOrderRecord | null> {
    return this.setHasProof(id, true, client);
  }

  async setHasProof(
    id: string,
    hasProof: boolean,
    client: PoolClient
  ): Promise<CourseOrderRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET has_proof = $2,
          updated_at = NOW()
      WHERE id = $1
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<CourseOrderRow>(sql, [id, hasProof], client);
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
    if (data.holdSkippedWeeks !== undefined) {
      setClauses.push(`hold_skipped_weeks = $${paramIndex++}`);
      params.push(data.holdSkippedWeeks ? JSON.stringify(data.holdSkippedWeeks) : null);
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

  /**
   * Optimistically updates a PENDING_CONFIRM PRE_SCHEDULED order.
   */
  async updatePreScheduledOrder(
    id: string,
    expectedEditVersion: number,
    data: UpdatePreScheduledOrderDbInput,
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

    if (data.hasExtraPrepFee !== undefined) {
      setClauses.push(`has_extra_prep_fee = $${paramIndex++}`);
      params.push(data.hasExtraPrepFee);
    }
    if (data.intendedTeacherProfileId !== undefined) {
      setClauses.push(`intended_teacher_profile_id = $${paramIndex++}`);
      params.push(data.intendedTeacherProfileId);
    }
    if (data.overdueCancelAt !== undefined) {
      setClauses.push(`overdue_cancel_at = $${paramIndex++}`);
      params.push(data.overdueCancelAt);
    }

    const sql = `
      UPDATE ${this.fullTableName}
      SET ${setClauses.join(', ')}
      WHERE id = $1
        AND source = 'PRE_SCHEDULED'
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
   * Counts `PENDING_CONFIRM` GROUP course orders for a class.
   * Archive guard: pending orders must be confirmed or cancelled first.
   */
  async countPendingGroupByClass(classId: string, client?: PoolClient): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE class_id = $1
        AND order_kind = 'GROUP'
        AND status = 'PENDING_CONFIRM';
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
   * Lists overdue PENDING_CONFIRM hold orders (AUTO_RENEWAL and PRE_SCHEDULED) ordered by
   * overdue_cancel_at ASC, id ASC. Defaults to 200 rows, capped at 500.
   */
  async listOverdueHoldOrdersPending(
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
      WHERE source IN ('AUTO_RENEWAL', 'PRE_SCHEDULED')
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
   * Lists PENDING_CONFIRM hold orders (AUTO_RENEWAL and PRE_SCHEDULED) whose overdue-cancel
   * boundary falls strictly after `nowUtc8` and on or before `untilUtc8`.
   */
  async listPendingHoldOrdersBetween(
    nowUtc8: Date,
    untilUtc8: Date,
    limit = 200,
    client?: PoolClient
  ): Promise<CourseOrderRecord[]> {
    const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 1000);
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE source IN ('AUTO_RENEWAL', 'PRE_SCHEDULED')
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
        hold_skipped_weeks,
        linked_dissolved_class_id,
        business_remark,
        edit_version,
        created_by,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, 'AUTO_RENEWAL', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
        $15, $16, $17, $18, $19, $20, $21, 0, $22, NOW(), NOW()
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
      data.holdSkippedWeeks ? JSON.stringify(data.holdSkippedWeeks) : null,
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
    params: {
      overdueCancelAt: Date;
      holdSkipReason: string | null;
      holdSkippedWeeks?: HoldSkippedWeekInfo[] | null;
    },
    client: PoolClient
  ): Promise<CourseOrderRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET overdue_cancel_at = $2,
          hold_skip_reason = $3,
          hold_skipped_weeks = $4,
          updated_at = NOW()
      WHERE id = $1
        AND source = 'AUTO_RENEWAL'
        AND status = 'PENDING_CONFIRM'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<CourseOrderRow>(
      sql,
      [
        orderId,
        params.overdueCancelAt,
        params.holdSkipReason,
        params.holdSkippedWeeks ? JSON.stringify(params.holdSkippedWeeks) : null,
      ],
      client
    );
    return row ? mapRowToCourseOrderRecord(row) : null;
  }

  /**
   * Checks whether the parent account has at least one PAID course order.
   */
  async hasPaidOrderByParentAccount(
    parentAccountId: string,
    client?: PoolClient
  ): Promise<boolean> {
    return this.hasPaidOrderByParentAccountWithKind(parentAccountId, null, client);
  }

  /**
   * Checks whether the parent account has at least one PAID ONE_ON_ONE course order.
   * Shared predicate for parent-facing ClassIn QR exposure.
   */
  async hasPaidOneOnOneOrderByParentAccount(
    parentAccountId: string,
    client?: PoolClient
  ): Promise<boolean> {
    return this.hasPaidOrderByParentAccountWithKind(parentAccountId, 'ONE_ON_ONE', client);
  }

  /**
   * Finds the holder account ID from the latest PENDING_CONFIRM order belonging to the given students.
   * Single-table probe used for parent browse gate monitor contact resolution.
   */
  async findLatestPendingHolderAccountIdByStudentIds(
    studentProfileIds: string[],
    client?: PoolClient
  ): Promise<string | null> {
    if (studentProfileIds.length === 0) {
      return null;
    }
    const sql = `
      SELECT holder_account_id
      FROM ${this.fullTableName}
      WHERE status = 'PENDING_CONFIRM'
        AND student_profile_id = ANY($1::varchar[])
      ORDER BY created_at DESC, id DESC
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { holder_account_id: string }>(
      sql,
      [studentProfileIds],
      client
    );
    return row ? row.holder_account_id : null;
  }

  private async hasPaidOrderByParentAccountWithKind(
    parentAccountId: string,
    orderKind: OrderKind | null,
    client?: PoolClient
  ): Promise<boolean> {
    const params: unknown[] = [parentAccountId];
    let orderKindFilter = '';
    if (orderKind) {
      params.push(orderKind);
      orderKindFilter = `
        AND co.order_kind = $2`;
    }
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} co
      WHERE co.status = 'PAID'${orderKindFilter}
        AND (
          co.parent_account_id = $1
          OR EXISTS (
            SELECT 1
            FROM dream.student_profiles sp
            WHERE sp.id = co.student_profile_id
              AND sp.account_id = $1
              AND sp.deleted_at IS NULL
          )
        )
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(sql, params, client);
    return Boolean(row);
  }

  /**
   * Batch finds pending AUTO_RENEWAL orders for the given students with monitor contact info.
   */
  async findPendingRenewalByStudents(
    studentProfileIds: string[],
    client?: PoolClient
  ): Promise<PendingRenewalOrderSummary[]> {
    if (studentProfileIds.length === 0) {
      return [];
    }

    const sql = `
      SELECT
        co.id AS order_id,
        co.student_profile_id,
        COALESCE(c.name, CASE WHEN co.order_kind = 'GROUP' THEN 'Group Renewal' ELSE '1v1 Renewal' END) AS package_name,
        co.total_lessons,
        COALESCE(
          (
            SELECT coi.price_tier_points
            FROM dream.course_order_items coi
            WHERE coi.order_id = co.id
            ORDER BY coi.line_no ASC
            LIMIT 1
          ),
          0
        )::int AS price_tier_points,
        co.overdue_cancel_at,
        COALESCE(c.monitor_profile_id, mp.id) AS monitor_profile_id,
        COALESCE(mp_class.wechat_qr_key, mp.wechat_qr_key) AS monitor_wechat_qr_key
      FROM ${this.fullTableName} co
      LEFT JOIN dream.classes c
        ON c.id = co.class_id
       AND c.deleted_at IS NULL
      LEFT JOIN dream.monitor_profiles mp
        ON mp.account_id = co.holder_account_id
       AND mp.deleted_at IS NULL
      LEFT JOIN dream.monitor_profiles mp_class
        ON mp_class.id = c.monitor_profile_id
       AND mp_class.deleted_at IS NULL
      WHERE co.student_profile_id = ANY($1::varchar[])
        AND co.source = 'AUTO_RENEWAL'
        AND co.status = 'PENDING_CONFIRM'
      ORDER BY co.overdue_cancel_at ASC NULLS LAST, co.created_at DESC;
    `;

    const rows = await this.executeQuery<
      QueryResultRow & {
        order_id: string;
        student_profile_id: string;
        package_name: string;
        total_lessons: number | string;
        price_tier_points: number | string;
        overdue_cancel_at: Date | string | null;
        monitor_profile_id: string | null;
        monitor_wechat_qr_key: string | null;
      }
    >(sql, [studentProfileIds], client);

    return rows.map((row) => ({
      orderId: row.order_id,
      studentProfileId: row.student_profile_id,
      studentNickname: '',
      packageName: row.package_name,
      totalLessons: Number(row.total_lessons),
      priceTierPoints: Number(row.price_tier_points),
      overdueCancelAt: toNullableDate(row.overdue_cancel_at),
      monitorProfileId: row.monitor_profile_id ?? null,
      monitorWechatQrKey: row.monitor_wechat_qr_key ?? null,
    }));
  }

  /**
   * Batch finds the latest holder monitor contact per student from PAID or PENDING_CONFIRM orders.
   */
  async findLatestHolderMonitorByStudents(
    studentProfileIds: string[],
    client?: PoolClient
  ): Promise<StudentHolderMonitorContact[]> {
    if (studentProfileIds.length === 0) {
      return [];
    }

    const sql = `
      SELECT DISTINCT ON (co.student_profile_id)
        co.student_profile_id,
        mp.id AS monitor_profile_id,
        mp.wechat_qr_key AS monitor_wechat_qr_key,
        mp.display_name AS monitor_display_name
      FROM ${this.fullTableName} co
      JOIN dream.monitor_profiles mp
        ON mp.account_id = co.holder_account_id
       AND mp.deleted_at IS NULL
      WHERE co.student_profile_id = ANY($1::varchar[])
        AND co.status IN ('PAID', 'PENDING_CONFIRM')
      ORDER BY co.student_profile_id, co.created_at DESC, co.id DESC;
    `;

    const rows = await this.executeQuery<
      QueryResultRow & {
        student_profile_id: string;
        monitor_profile_id: string;
        monitor_wechat_qr_key: string | null;
        monitor_display_name: string | null;
      }
    >(sql, [studentProfileIds], client);

    return rows.map((row) => ({
      studentProfileId: row.student_profile_id,
      monitorProfileId: row.monitor_profile_id,
      monitorWechatQrKey: row.monitor_wechat_qr_key ?? null,
      monitorDisplayName: row.monitor_display_name ?? null,
    }));
  }

  /**
   * Lists parent course orders using keyset pagination (created_at DESC, id DESC).
   */
  async listParentOrdersKeyset(
    params: {
      parentAccountId: string;
      studentProfileId?: string;
      cursorTs?: string;
      cursorId?: string;
      limit: number;
    },
    client?: PoolClient
  ): Promise<{ items: ParentOrderKeysetItem[]; hasMore: boolean }> {
    const safeLimit = Math.min(Math.max(1, Math.floor(params.limit)), 100);
    const limitPlusOne = safeLimit + 1;
    const conditions: string[] = [
      `(co.parent_account_id = $1 OR EXISTS (SELECT 1 FROM dream.student_profiles sp WHERE sp.id = co.student_profile_id AND sp.account_id = $1 AND sp.deleted_at IS NULL))`,
      `co.student_profile_id IS NOT NULL`,
    ];
    const queryParams: unknown[] = [params.parentAccountId];
    let paramIndex = 2;

    if (params.studentProfileId) {
      conditions.push(`co.student_profile_id = $${paramIndex++}`);
      queryParams.push(params.studentProfileId);
    }

    if (params.cursorTs && params.cursorId) {
      conditions.push(
        `(co.created_at, co.id) < ($${paramIndex++}::timestamptz, $${paramIndex++})`
      );
      queryParams.push(params.cursorTs, params.cursorId);
    }

    queryParams.push(limitPlusOne);

    const sql = `
      SELECT
        co.id AS order_id,
        co.student_profile_id,
        co.class_id,
        co.order_kind,
        co.total_lessons,
        COALESCE(
          (
            SELECT COUNT(*)::int
            FROM dream.timeslots ts
            WHERE ts.order_id = co.id
              AND ts.status IN ('UNSCHEDULED', 'SCHEDULED')
          ),
          0
        ) AS remaining_count,
        COALESCE(
          (
            SELECT coi.price_tier_points
            FROM dream.course_order_items coi
            WHERE coi.order_id = co.id
            ORDER BY coi.line_no ASC
            LIMIT 1
          ),
          0
        )::int AS price_tier_points,
        (co.source = 'AUTO_RENEWAL' AND co.status = 'PENDING_CONFIRM') AS is_renewal_pinned,
        co.status,
        co.created_at
      FROM ${this.fullTableName} co
      WHERE ${conditions.join(' AND ')}
      ORDER BY (co.source = 'AUTO_RENEWAL' AND co.status = 'PENDING_CONFIRM') DESC, co.created_at DESC, co.id DESC
      LIMIT $${paramIndex++};
    `;

    const rows = await this.executeQuery<
      QueryResultRow & {
        order_id: string;
        student_profile_id: string;
        class_id: string | null;
        order_kind: 'ONE_ON_ONE' | 'GROUP';
        total_lessons: number | string;
        remaining_count: number | string;
        price_tier_points: number | string;
        is_renewal_pinned: boolean;
        status: string;
        created_at: Date | string;
      }
    >(sql, queryParams, client);

    const hasMore = rows.length > safeLimit;
    const sliced = hasMore ? rows.slice(0, safeLimit) : rows;

    return {
      hasMore,
      items: sliced.map((row) => ({
        orderId: row.order_id,
        studentProfileId: row.student_profile_id,
        studentNickname: '',
        classId: row.class_id ?? null,
        orderKind: row.order_kind,
        packageName: row.order_kind === 'GROUP' ? 'Group Package' : '1v1 Package',
        totalCount: Number(row.total_lessons),
        remainingCount: Number(row.remaining_count),
        priceTierPoints: Number(row.price_tier_points),
        isRenewalPinned: Boolean(row.is_renewal_pinned),
        status: row.status,
        createdAt: toDate(row.created_at),
      })),
    };
  }
}
