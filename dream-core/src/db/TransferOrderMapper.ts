/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type {
  TransferOrderRecord,
  TransferOrderRow,
  TransferOrderStatus,
  TransferOrderType,
} from '../modules/settlement/settlement.types.js';

export interface CreateTransferOrderDbInput {
  id?: string;
  orderNo: string;
  orderType: TransferOrderType;
  holderAccountId: string;
  weekStartDate?: string | null;
  weekEndDate?: string | null;
  status?: TransferOrderStatus;
  totalPoints: number;
  prePooledPoints: number;
  cashDuePoints: number;
  totalSlotCount: number;
  dueAt?: Date | null;
}

export interface ListTransferOrdersFilter {
  holderAccountId?: string;
  orderType?: TransferOrderType;
  status?: TransferOrderStatus;
  overdueOnly?: boolean;
  now?: Date;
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

function parseProofKeys(val: string[] | string | null | undefined): string[] {
  if (!val) {
    return [];
  }
  if (Array.isArray(val)) {
    return val.map((v) => String(v));
  }
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed.map((v) => String(v)) : [];
  } catch {
    return [];
  }
}

export function mapRowToTransferOrderRecord(row: TransferOrderRow): TransferOrderRecord {
  return {
    id: row.id,
    orderNo: row.order_no,
    orderType: row.order_type as TransferOrderType,
    holderAccountId: row.holder_account_id,
    weekStartDate: normalizeDateOnly(row.week_start_date),
    weekEndDate: normalizeDateOnly(row.week_end_date),
    status: row.status as TransferOrderStatus,
    totalPoints: Number(row.total_points),
    prePooledPoints: Number(row.pre_pooled_points),
    cashDuePoints: Number(row.cash_due_points),
    totalSlotCount: Number(row.total_slot_count),
    proofFileKeys: parseProofKeys(row.proof_file_keys_json),
    proxySubmittedBy: row.proxy_submitted_by ?? null,
    proxyNote: row.proxy_note ?? null,
    rejectReason: row.reject_reason ?? null,
    voidReason: row.void_reason ?? null,
    approvedBy: row.approved_by ?? null,
    approvedAt: parseOptionalTimestamp(row.approved_at),
    dueAt: parseOptionalTimestamp(row.due_at),
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
  };
}

/**
 * Single-table mapper for `dream.transfer_orders`.
 */
export class TransferOrderMapper extends BaseMapper<TransferOrderRow> {
  protected readonly tableName = 'transfer_orders';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async create(
    input: CreateTransferOrderDbInput,
    client: PoolClient
  ): Promise<TransferOrderRecord> {
    const id = input.id || generateShortUuid();
    const status = input.status ?? 'DRAFT_PENDING_PAY';
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        order_no,
        order_type,
        holder_account_id,
        week_start_date,
        week_end_date,
        status,
        total_points,
        pre_pooled_points,
        cash_due_points,
        total_slot_count,
        due_at,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5::date, $6::date, $7, $8, $9, $10, $11, $12, NOW(), NOW()
      )
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TransferOrderRow>(
      sql,
      [
        id,
        input.orderNo,
        input.orderType,
        input.holderAccountId,
        input.weekStartDate ?? null,
        input.weekEndDate ?? null,
        status,
        input.totalPoints,
        input.prePooledPoints,
        input.cashDuePoints,
        input.totalSlotCount,
        input.dueAt ?? null,
      ],
      client
    );
    if (!row) {
      throw new Error('Failed to create transfer order: no row returned');
    }
    return mapRowToTransferOrderRecord(row);
  }

  async findById(id: string, client?: PoolClient): Promise<TransferOrderRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<TransferOrderRow>(sql, [id], client);
    return row ? mapRowToTransferOrderRecord(row) : null;
  }

  async findByIdForUpdate(id: string, client: PoolClient): Promise<TransferOrderRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1
      FOR UPDATE;
    `;
    const row = await this.executeQuerySingle<TransferOrderRow>(sql, [id], client);
    return row ? mapRowToTransferOrderRecord(row) : null;
  }

  async findActiveDraftByHolderAndWeek(
    holderAccountId: string,
    weekStartDate: string,
    orderType: TransferOrderType,
    client: PoolClient
  ): Promise<TransferOrderRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE holder_account_id = $1
        AND week_start_date = $2::date
        AND order_type = $3
        AND status <> 'VOIDED'
      ORDER BY created_at DESC
      LIMIT 1
      FOR UPDATE;
    `;
    const row = await this.executeQuerySingle<TransferOrderRow>(
      sql,
      [holderAccountId, weekStartDate, orderType],
      client
    );
    return row ? mapRowToTransferOrderRecord(row) : null;
  }

  async findActiveResignationByHolder(
    holderAccountId: string,
    client?: PoolClient
  ): Promise<TransferOrderRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE holder_account_id = $1
        AND order_type = 'RESIGNATION_HANDOVER'
        AND status IN ('DRAFT_PENDING_PAY', 'PENDING_CONFIRM')
      ORDER BY created_at DESC
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<TransferOrderRow>(sql, [holderAccountId], client);
    return row ? mapRowToTransferOrderRecord(row) : null;
  }

  async hasPendingConfirmByHolder(holderAccountId: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE holder_account_id = $1
        AND status = 'PENDING_CONFIRM'
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<TransferOrderRow>(sql, [holderAccountId], client);
    return Boolean(row);
  }

  /**
   * Counts PENDING_CONFIRM transfer orders held by an account (resignation preview blocker).
   */
  async countPendingConfirmByHolder(
    holderAccountId: string,
    client?: PoolClient
  ): Promise<number> {
    const sql = `
      SELECT COUNT(*)::int AS cnt
      FROM ${this.fullTableName}
      WHERE holder_account_id = $1
        AND status = 'PENDING_CONFIRM';
    `;
    const row = await this.executeQuerySingle<QueryResultRow & { cnt: number | string }>(
      sql,
      [holderAccountId],
      client
    );
    return row ? Number(row.cnt) : 0;
  }

  async listActiveDraftsByHolder(
    holderAccountId: string,
    client: PoolClient
  ): Promise<TransferOrderRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE holder_account_id = $1
        AND status = 'DRAFT_PENDING_PAY'
      ORDER BY created_at ASC, id ASC
      FOR UPDATE;
    `;
    const rows = await this.executeQuery<TransferOrderRow>(sql, [holderAccountId], client);
    return rows.map(mapRowToTransferOrderRecord);
  }

  async list(
    filter: ListTransferOrdersFilter,
    client?: PoolClient
  ): Promise<TransferOrderRecord[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filter.holderAccountId) {
      params.push(filter.holderAccountId);
      conditions.push(`holder_account_id = $${params.length}`);
    }
    if (filter.orderType) {
      params.push(filter.orderType);
      conditions.push(`order_type = $${params.length}`);
    }
    if (filter.status) {
      params.push(filter.status);
      conditions.push(`status = $${params.length}`);
    }
    if (filter.overdueOnly) {
      const refNow = filter.now ?? new Date();
      params.push(refNow);
      conditions.push(
        `status IN ('DRAFT_PENDING_PAY', 'PENDING_CONFIRM') AND due_at IS NOT NULL AND due_at < $${params.length}`
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      ${whereClause}
      ORDER BY created_at DESC, id DESC;
    `;
    const rows = await this.executeQuery<TransferOrderRow>(sql, params, client);
    return rows.map(mapRowToTransferOrderRecord);
  }

  async updateTotals(
    id: string,
    totals: {
      totalPoints: number;
      prePooledPoints: number;
      cashDuePoints: number;
      totalSlotCount: number;
    },
    client: PoolClient
  ): Promise<TransferOrderRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET total_points = $2,
          pre_pooled_points = $3,
          cash_due_points = $4,
          total_slot_count = $5,
          updated_at = NOW()
      WHERE id = $1
        AND status = 'DRAFT_PENDING_PAY'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TransferOrderRow>(
      sql,
      [
        id,
        totals.totalPoints,
        totals.prePooledPoints,
        totals.cashDuePoints,
        totals.totalSlotCount,
      ],
      client
    );
    return row ? mapRowToTransferOrderRecord(row) : null;
  }

  async submitProof(
    id: string,
    input: {
      proofFileKeys: string[];
      proxySubmittedBy?: string | null;
      proxyNote?: string | null;
    },
    client: PoolClient
  ): Promise<TransferOrderRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'PENDING_CONFIRM',
          proof_file_keys_json = $2::jsonb,
          proxy_submitted_by = $3,
          proxy_note = $4,
          reject_reason = NULL,
          updated_at = NOW()
      WHERE id = $1
        AND status = 'DRAFT_PENDING_PAY'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TransferOrderRow>(
      sql,
      [
        id,
        JSON.stringify(input.proofFileKeys),
        input.proxySubmittedBy ?? null,
        input.proxyNote ?? null,
      ],
      client
    );
    return row ? mapRowToTransferOrderRecord(row) : null;
  }

  async markCompletedDeposited(
    id: string,
    approvedBy: string,
    allowedFromStatuses: ('DRAFT_PENDING_PAY' | 'PENDING_CONFIRM')[],
    client: PoolClient
  ): Promise<TransferOrderRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'COMPLETED_DEPOSITED',
          approved_by = $2,
          approved_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
        AND status = ANY($3::text[])
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TransferOrderRow>(
      sql,
      [id, approvedBy, allowedFromStatuses],
      client
    );
    return row ? mapRowToTransferOrderRecord(row) : null;
  }

  async rejectToDraft(
    id: string,
    rejectReason: string,
    client: PoolClient
  ): Promise<TransferOrderRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'DRAFT_PENDING_PAY',
          reject_reason = $2,
          updated_at = NOW()
      WHERE id = $1
        AND status = 'PENDING_CONFIRM'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TransferOrderRow>(sql, [id, rejectReason], client);
    return row ? mapRowToTransferOrderRecord(row) : null;
  }

  async markVoided(
    id: string,
    voidReason: string,
    client: PoolClient
  ): Promise<TransferOrderRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'VOIDED',
          void_reason = $2,
          updated_at = NOW()
      WHERE id = $1
        AND status = 'DRAFT_PENDING_PAY'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TransferOrderRow>(sql, [id, voidReason], client);
    return row ? mapRowToTransferOrderRecord(row) : null;
  }

  async listWeeklyDraftsForMondayReminder(
    weekStartDate?: string,
    client?: PoolClient
  ): Promise<TransferOrderRecord[]> {
    const params: unknown[] = [];
    let weekClause = '';
    if (weekStartDate) {
      params.push(weekStartDate);
      weekClause = `AND week_start_date = $1::date`;
    }
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE order_type = 'WEEKLY'
        AND status = 'DRAFT_PENDING_PAY'
        ${weekClause}
      ORDER BY created_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<TransferOrderRow>(sql, params, client);
    return rows.map(mapRowToTransferOrderRecord);
  }
}
