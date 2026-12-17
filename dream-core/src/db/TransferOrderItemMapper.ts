/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type { TimeslotKind } from '../modules/orders/orders.types.js';
import type {
  PoolSourceTag,
  TransferOrderItemDetailRecord,
  TransferOrderItemRecord,
  TransferOrderItemRow,
  TransferOrderStatus,
  TransferOrderType,
  TransferReleaseReason,
} from '../modules/settlement/settlement.types.js';

export interface CreateTransferOrderItemDbInput {
  id?: string;
  transferOrderId: string;
  timeslotId: string;
  poolSourceTag: PoolSourceTag;
  sourceRefNo?: string | null;
  slotKind: TimeslotKind;
  studentProfileId?: string | null;
  classId?: string | null;
  teacherId?: string | null;
  lessonDate?: string | null;
  pointsSnapshot: number;
}

/**
 * Mapper-level detail record. `parentAccountId`, `originalStudentProfileId`,
 * `actualStudentProfileId`, and `originalTeacherId` are internal join fields consumed by the
 * service to resolve display names; they are stripped from the public detail DTO.
 */
export interface TransferOrderItemDetailJoinRecord extends TransferOrderItemDetailRecord {
  parentAccountId: string | null;
  originalStudentProfileId: string | null;
  actualStudentProfileId: string | null;
  originalTeacherId: string | null;
}

export interface TransferOrderItemDetailRow extends TransferOrderItemRow {
  parent_account_id: string | null;
  original_student_profile_id: string | null;
  actual_student_profile_id: string | null;
  original_teacher_id: string | null;
  teacher_price_tier_points: number | null;
  is_substitute: boolean;
  class_name: string | null;
  class_dissolved: boolean;
}

export interface ActiveTransferBindingLookup {
  item: TransferOrderItemRecord;
  orderNo: string;
  orderType: TransferOrderType;
  orderStatus: TransferOrderStatus;
}

function normalizeDateOnly(val: Date | string | null | undefined): string | null {
  if (!val) {
    return null;
  }
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  const trimmed = String(val).trim();
  return trimmed ? trimmed.slice(0, 10) : null;
}

function parseOptionalTimestamp(val: Date | string | null | undefined): Date | null {
  if (!val) {
    return null;
  }
  return val instanceof Date ? val : new Date(val);
}

export function mapRowToTransferOrderItemRecord(
  row: TransferOrderItemRow
): TransferOrderItemRecord {
  return {
    id: row.id,
    transferOrderId: row.transfer_order_id,
    timeslotId: row.timeslot_id,
    isActiveBinding: Boolean(row.is_active_binding),
    releasedReason: (row.released_reason as TransferReleaseReason | null) ?? null,
    releasedAt: parseOptionalTimestamp(row.released_at),
    poolSourceTag: row.pool_source_tag as PoolSourceTag,
    sourceRefNo: row.source_ref_no ?? null,
    slotKind: row.slot_kind as TimeslotKind,
    studentProfileId: row.student_profile_id ?? null,
    classId: row.class_id ?? null,
    teacherId: row.teacher_id ?? null,
    lessonDate: normalizeDateOnly(row.lesson_date),
    pointsSnapshot: Number(row.points_snapshot),
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

export function mapRowToTransferOrderItemDetailRecord(
  row: TransferOrderItemDetailRow
): TransferOrderItemDetailJoinRecord {
  return {
    ...mapRowToTransferOrderItemRecord(row),
    studentCanonicalName: '',
    actualStudentCanonicalName: '',
    payingParentName: '',
    teacherPriceTierPoints:
      row.teacher_price_tier_points === null || row.teacher_price_tier_points === undefined
        ? null
        : Number(row.teacher_price_tier_points),
    isSubstitute: Boolean(row.is_substitute),
    originalTeacherName: null,
    className: row.class_name ?? null,
    classDissolved: Boolean(row.class_dissolved),
    parentAccountId: row.parent_account_id ?? null,
    originalStudentProfileId: row.original_student_profile_id ?? row.student_profile_id ?? null,
    actualStudentProfileId:
      row.actual_student_profile_id ??
      row.original_student_profile_id ??
      row.student_profile_id ??
      null,
    originalTeacherId: row.original_teacher_id ?? null,
  };
}

/**
 * Single-table mapper for `dream.transfer_order_items` (append + soft-release only, never physical DELETE).
 */
export class TransferOrderItemMapper extends BaseMapper<TransferOrderItemRow> {
  protected readonly tableName = 'transfer_order_items';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async bulkInsert(
    items: CreateTransferOrderItemDbInput[],
    client: PoolClient
  ): Promise<TransferOrderItemRecord[]> {
    if (items.length === 0) {
      return [];
    }

    const valuesClauses: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    for (const item of items) {
      const id = item.id || generateShortUuid();
      valuesClauses.push(
        `($${paramIndex++}, $${paramIndex++}, $${paramIndex++}, TRUE, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}::date, $${paramIndex++}, NOW())`
      );
      params.push(
        id,
        item.transferOrderId,
        item.timeslotId,
        item.poolSourceTag,
        item.sourceRefNo ?? null,
        item.slotKind,
        item.studentProfileId ?? null,
        item.classId ?? null,
        item.teacherId ?? null,
        item.lessonDate ?? null,
        item.pointsSnapshot
      );
    }

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        transfer_order_id,
        timeslot_id,
        is_active_binding,
        pool_source_tag,
        source_ref_no,
        slot_kind,
        student_profile_id,
        class_id,
        teacher_id,
        lesson_date,
        points_snapshot,
        created_at
      ) VALUES ${valuesClauses.join(', ')}
      RETURNING *;
    `;
    const rows = await this.executeQuery<TransferOrderItemRow>(sql, params, client);
    return rows.map(mapRowToTransferOrderItemRecord);
  }

  async listActiveByOrderId(
    transferOrderId: string,
    client?: PoolClient
  ): Promise<TransferOrderItemRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE transfer_order_id = $1
        AND is_active_binding = TRUE
      ORDER BY lesson_date ASC NULLS LAST, id ASC;
    `;
    const rows = await this.executeQuery<TransferOrderItemRow>(sql, [transferOrderId], client);
    return rows.map(mapRowToTransferOrderItemRecord);
  }

  async listAllByOrderId(
    transferOrderId: string,
    client?: PoolClient
  ): Promise<TransferOrderItemRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE transfer_order_id = $1
      ORDER BY created_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<TransferOrderItemRow>(sql, [transferOrderId], client);
    return rows.map(mapRowToTransferOrderItemRecord);
  }

  /**
   * Lists order items enriched with live lesson asset metadata for the detail view.
   * Points and binding remain the transfer-order-item snapshot; only live asset references
   * and class metadata follow `dream.timeslots` / `dream.classes` / `dream.course_orders`.
   * Student and teacher display names are resolved in the service via EntityDisplayCacheService.
   */
  async listDetailedByOrderId(
    transferOrderId: string,
    includeInactive: boolean,
    client?: PoolClient
  ): Promise<TransferOrderItemDetailJoinRecord[]> {
    const activeFilter = includeInactive ? '' : 'AND toi.is_active_binding = TRUE';
    const sql = `
      SELECT
        toi.*,
        co.parent_account_id AS parent_account_id,
        COALESCE(ts.student_profile_id, toi.student_profile_id) AS original_student_profile_id,
        COALESCE(ts.actual_student_profile_id, ts.student_profile_id, toi.student_profile_id) AS actual_student_profile_id,
        ts.original_teacher_id AS original_teacher_id,
        ts.price_tier_points AS teacher_price_tier_points,
        (
          ts.original_teacher_id IS NOT NULL
          AND ts.current_teacher_id IS NOT NULL
          AND ts.original_teacher_id <> ts.current_teacher_id
        ) AS is_substitute,
        c.name AS class_name,
        COALESCE(c.status = 'DISSOLVED_EARLY', FALSE) AS class_dissolved
      FROM ${this.fullTableName} toi
      LEFT JOIN dream.timeslots ts ON ts.id = toi.timeslot_id
      LEFT JOIN dream.classes c ON c.id = COALESCE(ts.class_id, toi.class_id)
      LEFT JOIN dream.course_orders co ON co.id = ts.order_id
      WHERE toi.transfer_order_id = $1
        ${activeFilter}
      ORDER BY toi.lesson_date ASC NULLS LAST, toi.id ASC;
    `;
    const rows = await this.executeQuery<TransferOrderItemDetailRow>(sql, [transferOrderId], client);
    return rows.map(mapRowToTransferOrderItemDetailRecord);
  }

  async findActiveByTimeslotId(
    timeslotId: string,
    client?: PoolClient
  ): Promise<ActiveTransferBindingLookup | null> {
    const sql = `
      SELECT
        toi.*,
        t.order_no AS _order_no,
        t.order_type AS _order_type,
        t.status AS _order_status
      FROM ${this.fullTableName} toi
      JOIN dream.transfer_orders t ON t.id = toi.transfer_order_id
      WHERE toi.timeslot_id = $1
        AND toi.is_active_binding = TRUE
        AND t.status <> 'VOIDED'
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<
      TransferOrderItemRow & {
        _order_no: string;
        _order_type: string;
        _order_status: string;
      }
    >(sql, [timeslotId], client);

    if (!row) {
      return null;
    }

    return {
      item: mapRowToTransferOrderItemRecord(row),
      orderNo: row._order_no,
      orderType: row._order_type as TransferOrderType,
      orderStatus: row._order_status as TransferOrderStatus,
    };
  }

  async findActiveByTimeslotIds(
    timeslotIds: string[],
    client?: PoolClient
  ): Promise<Map<string, ActiveTransferBindingLookup>> {
    const map = new Map<string, ActiveTransferBindingLookup>();
    if (timeslotIds.length === 0) {
      return map;
    }
    const sql = `
      SELECT
        toi.*,
        t.order_no AS _order_no,
        t.order_type AS _order_type,
        t.status AS _order_status
      FROM ${this.fullTableName} toi
      JOIN dream.transfer_orders t ON t.id = toi.transfer_order_id
      WHERE toi.timeslot_id = ANY($1::text[])
        AND toi.is_active_binding = TRUE
        AND t.status <> 'VOIDED';
    `;
    const rows = await this.executeQuery<
      TransferOrderItemRow & {
        _order_no: string;
        _order_type: string;
        _order_status: string;
      }
    >(sql, [timeslotIds], client);

    for (const row of rows) {
      const item = mapRowToTransferOrderItemRecord(row);
      map.set(item.timeslotId, {
        item,
        orderNo: row._order_no,
        orderType: row._order_type as TransferOrderType,
        orderStatus: row._order_status as TransferOrderStatus,
      });
    }
    return map;
  }

  async softReleaseByTimeslotId(
    timeslotId: string,
    releasedReason: TransferReleaseReason,
    client: PoolClient
  ): Promise<TransferOrderItemRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET is_active_binding = FALSE,
          released_reason = $2,
          released_at = NOW()
      WHERE timeslot_id = $1
        AND is_active_binding = TRUE
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TransferOrderItemRow>(
      sql,
      [timeslotId, releasedReason],
      client
    );
    return row ? mapRowToTransferOrderItemRecord(row) : null;
  }

  async softReleaseByOrderId(
    transferOrderId: string,
    releasedReason: TransferReleaseReason,
    client: PoolClient
  ): Promise<TransferOrderItemRecord[]> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET is_active_binding = FALSE,
          released_reason = $2,
          released_at = NOW()
      WHERE transfer_order_id = $1
        AND is_active_binding = TRUE
      RETURNING *;
    `;
    const rows = await this.executeQuery<TransferOrderItemRow>(
      sql,
      [transferOrderId, releasedReason],
      client
    );
    return rows.map(mapRowToTransferOrderItemRecord);
  }

  async softReleaseByOrderAndTimeslotIds(
    transferOrderId: string,
    timeslotIds: string[],
    releasedReason: TransferReleaseReason,
    client: PoolClient
  ): Promise<TransferOrderItemRecord[]> {
    if (timeslotIds.length === 0) {
      return [];
    }
    const sql = `
      UPDATE ${this.fullTableName} toi
      SET is_active_binding = FALSE,
          released_reason = $3,
          released_at = NOW()
      FROM dream.timeslots ts
      WHERE toi.transfer_order_id = $1
        AND toi.timeslot_id = ANY($2::text[])
        AND toi.is_active_binding = TRUE
        AND ts.id = toi.timeslot_id
        AND ts.status IN ('UNSCHEDULED', 'SCHEDULED')
      RETURNING toi.*;
    `;
    const rows = await this.executeQuery<TransferOrderItemRow>(
      sql,
      [transferOrderId, timeslotIds, releasedReason],
      client
    );
    return rows.map(mapRowToTransferOrderItemRecord);
  }

  async hasPendingOrCompletedByTimeslotId(
    timeslotId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName} toi
      JOIN dream.transfer_orders t ON t.id = toi.transfer_order_id
      WHERE toi.timeslot_id = $1
        AND toi.is_active_binding = TRUE
        AND t.status IN ('COMPLETED_DEPOSITED', 'PENDING_CONFIRM')
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<QueryResultRow>(sql, [timeslotId], client);
    return Boolean(row);
  }
}
