/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';

export type ScheduleBatchMode =
  | 'TEMP_1V1'
  | 'FIXED_4W'
  | 'GROUP_4W'
  | 'GROUP_MAKEUP'
  | 'QUICK_BOOK_ORDER';

export interface QuickTrialBatchMeta {
  createdTrialProfile: boolean;
  paymentMode: 'PAID' | 'HOLD';
  consumedExistingCount: number;
  newlyOrderedCount: number;
  crossGroup: boolean;
  studentNickname: string;
  orderId?: string | null;
  slotIds?: string[];
}

export interface ScheduleBatchSlotSnapshot {
  timeslotId: string;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  orderId?: string;
}

export interface ScheduleBatchTaskRow extends QueryResultRow {
  id: string;
  idempotency_key: string | null;
  batch_mode: string;
  operator_id: string;
  operator_role: string;
  teacher_id: string;
  student_profile_id: string | null;
  class_id: string | null;
  price_tier_points: number | null;
  scheduled_count: number;
  remaining_unscheduled_count: number;
  replaced_renewal_order_id: string | null;
  pre_scheduled_order_id: string | null;
  slot_snapshots_json:
    | ScheduleBatchSlotSnapshot[]
    | { slots?: ScheduleBatchSlotSnapshot[]; quickTrialMeta?: QuickTrialBatchMeta }
    | string;
  created_at: Date | string;
}

export interface ScheduleBatchTaskRecord {
  id: string;
  idempotencyKey: string | null;
  batchMode: ScheduleBatchMode;
  operatorId: string;
  operatorRole: string;
  teacherId: string;
  studentProfileId: string | null;
  classId: string | null;
  priceTierPoints: number | null;
  scheduledCount: number;
  remainingUnscheduledCount: number;
  replacedRenewalOrderId: string | null;
  preScheduledOrderId: string | null;
  slotSnapshotsJson: ScheduleBatchSlotSnapshot[];
  quickTrialMeta?: QuickTrialBatchMeta | null;
  createdAt: Date;
}

export interface CreateScheduleBatchTaskDbInput {
  id?: string;
  idempotencyKey?: string | null;
  batchMode: ScheduleBatchMode;
  operatorId: string;
  operatorRole: string;
  teacherId: string;
  studentProfileId?: string | null;
  classId?: string | null;
  priceTierPoints?: number | null;
  scheduledCount: number;
  remainingUnscheduledCount: number;
  replacedRenewalOrderId?: string | null;
  preScheduledOrderId?: string | null;
  slotSnapshotsJson: ScheduleBatchSlotSnapshot[];
  quickTrialMeta?: QuickTrialBatchMeta | null;
}

function parseSnapshotsEnvelope(raw: unknown): {
  slots: ScheduleBatchSlotSnapshot[];
  quickTrialMeta: QuickTrialBatchMeta | null;
} {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return { slots: [], quickTrialMeta: null };
    }
  }
  if (Array.isArray(value)) {
    return { slots: value as ScheduleBatchSlotSnapshot[], quickTrialMeta: null };
  }
  if (value && typeof value === 'object') {
    const obj = value as {
      slots?: unknown;
      quickTrialMeta?: QuickTrialBatchMeta | null;
    };
    return {
      slots: Array.isArray(obj.slots) ? (obj.slots as ScheduleBatchSlotSnapshot[]) : [],
      quickTrialMeta: obj.quickTrialMeta ?? null,
    };
  }
  return { slots: [], quickTrialMeta: null };
}

export function mapRowToScheduleBatchTaskRecord(
  row: ScheduleBatchTaskRow
): ScheduleBatchTaskRecord {
  const envelope = parseSnapshotsEnvelope(row.slot_snapshots_json);
  return {
    id: row.id,
    idempotencyKey: row.idempotency_key ?? null,
    batchMode: row.batch_mode as ScheduleBatchMode,
    operatorId: row.operator_id,
    operatorRole: row.operator_role,
    teacherId: row.teacher_id,
    studentProfileId: row.student_profile_id ?? null,
    classId: row.class_id ?? null,
    priceTierPoints: row.price_tier_points !== null ? Number(row.price_tier_points) : null,
    scheduledCount: Number(row.scheduled_count),
    remainingUnscheduledCount: Number(row.remaining_unscheduled_count),
    replacedRenewalOrderId: row.replaced_renewal_order_id ?? null,
    preScheduledOrderId: row.pre_scheduled_order_id ?? null,
    slotSnapshotsJson: envelope.slots,
    quickTrialMeta: envelope.quickTrialMeta,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

/**
 * Single-table mapper for `dream.schedule_batch_tasks`.
 */
export class ScheduleBatchTaskMapper extends BaseMapper<ScheduleBatchTaskRow> {
  protected readonly tableName = 'schedule_batch_tasks';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async findById(id: string, client?: PoolClient): Promise<ScheduleBatchTaskRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<ScheduleBatchTaskRow>(sql, [id], client);
    return row ? mapRowToScheduleBatchTaskRecord(row) : null;
  }

  async findByIdempotencyKey(
    idempotencyKey: string,
    client?: PoolClient
  ): Promise<ScheduleBatchTaskRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE idempotency_key = $1
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<ScheduleBatchTaskRow>(sql, [idempotencyKey], client);
    return row ? mapRowToScheduleBatchTaskRecord(row) : null;
  }

  async listRecentFixedByTeacherIdSince(
    teacherId: string,
    since: Date,
    limit = 10,
    client?: PoolClient
  ): Promise<ScheduleBatchTaskRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE batch_mode = 'FIXED_4W'
        AND teacher_id = $1
        AND created_at >= $2
      ORDER BY created_at DESC
      LIMIT $3;
    `;
    const rows = await this.executeQuery<ScheduleBatchTaskRow>(sql, [teacherId, since, limit], client);
    return rows.map(mapRowToScheduleBatchTaskRecord);
  }

  async listRecentFixedByStudentProfileIdSince(
    studentProfileId: string,
    since: Date,
    limit = 10,
    client?: PoolClient
  ): Promise<ScheduleBatchTaskRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE batch_mode = 'FIXED_4W'
        AND student_profile_id = $1
        AND created_at >= $2
      ORDER BY created_at DESC
      LIMIT $3;
    `;
    const rows = await this.executeQuery<ScheduleBatchTaskRow>(
      sql,
      [studentProfileId, since, limit],
      client
    );
    return rows.map(mapRowToScheduleBatchTaskRecord);
  }

  async findByPreScheduledOrderId(
    preScheduledOrderId: string,
    client?: PoolClient
  ): Promise<ScheduleBatchTaskRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE pre_scheduled_order_id = $1
      ORDER BY created_at DESC
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<ScheduleBatchTaskRow>(
      sql,
      [preScheduledOrderId],
      client
    );
    return row ? mapRowToScheduleBatchTaskRecord(row) : null;
  }

  async insert(
    input: CreateScheduleBatchTaskDbInput,
    client: PoolClient
  ): Promise<ScheduleBatchTaskRecord> {
    const id = input.id || generateShortUuid();
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        idempotency_key,
        batch_mode,
        operator_id,
        operator_role,
        teacher_id,
        student_profile_id,
        class_id,
        price_tier_points,
        scheduled_count,
        remaining_unscheduled_count,
        replaced_renewal_order_id,
        pre_scheduled_order_id,
        slot_snapshots_json,
        created_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, NOW()
      )
      RETURNING *;
    `;
    const rows = await this.executeQuery<ScheduleBatchTaskRow>(
      sql,
      [
        id,
        input.idempotencyKey ?? null,
        input.batchMode,
        input.operatorId,
        input.operatorRole,
        input.teacherId,
        input.studentProfileId ?? null,
        input.classId ?? null,
        input.priceTierPoints ?? null,
        input.scheduledCount,
        input.remainingUnscheduledCount,
        input.replacedRenewalOrderId ?? null,
        input.preScheduledOrderId ?? null,
        JSON.stringify(
          input.quickTrialMeta
            ? { slots: input.slotSnapshotsJson, quickTrialMeta: input.quickTrialMeta }
            : input.slotSnapshotsJson
        ),
      ],
      client
    );
    return mapRowToScheduleBatchTaskRecord(rows[0]);
  }
}
