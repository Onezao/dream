/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type {
  CreditDeductionRecord,
  CreditDeductionRow,
  CreditDeductionSliceDetailRecord,
  DeductionDetailEntry,
  DeductionKind,
  DeductionSourceTag,
} from '../modules/orders/orders.types.js';

export interface CreateCreditDeductionDbInput {
  id?: string;
  deductionKind: DeductionKind;
  studentProfileId?: string | null;
  classId?: string | null;
  sourceTag?: DeductionSourceTag | null;
  totalLessons: number;
  totalPoints: number;
  financeRemark: string;
  detailJson: DeductionDetailEntry[];
  operatorAccountId: string;
  isAdminFallback?: boolean;
}

export interface SyncCreditDeductionsInput {
  cursorTs?: string;
  cursorId?: string;
  limitPlusOne: number;
  studentProfileId?: string;
  deductionKind?: DeductionKind;
  parentAccountId?: string;
  holderAccountId?: string;
  classMonitorProfileId?: string;
}

export interface ParentMovementKeysetItem {
  movementId: string;
  studentProfileId: string;
  studentNickname: string;
  deltaCount: number;
  reasonCode: string;
  orderId: string | null;
  tsId: string | null;
  totalPoints: number;
  financeRemark: string;
  createdAt: Date;
}

function parseDetailJson(val: DeductionDetailEntry[] | string): DeductionDetailEntry[] {
  if (Array.isArray(val)) {
    return val;
  }
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? (parsed as DeductionDetailEntry[]) : [];
  } catch {
    return [];
  }
}

export function mapRowToCreditDeductionRecord(row: CreditDeductionRow): CreditDeductionRecord {
  return {
    id: row.id,
    deductionKind: row.deduction_kind as DeductionKind,
    studentProfileId: row.student_profile_id ?? null,
    classId: row.class_id ?? null,
    sourceTag: (row.source_tag as DeductionSourceTag | null) ?? null,
    totalLessons: Number(row.total_lessons),
    totalPoints: Number(row.total_points),
    financeRemark: row.finance_remark,
    detailJson: parseDetailJson(row.detail_json),
    operatorAccountId: row.operator_account_id,
    isAdminFallback: Boolean(row.is_admin_fallback),
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
  };
}

/**
 * Single-table mapper for `dream.credit_deductions`.
 */
export class CreditDeductionMapper extends BaseMapper<CreditDeductionRow> {
  protected readonly tableName = 'credit_deductions';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async create(
    data: CreateCreditDeductionDbInput,
    client: PoolClient
  ): Promise<CreditDeductionRecord> {
    const id = data.id || generateShortUuid();
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        deduction_kind,
        student_profile_id,
        class_id,
        source_tag,
        total_lessons,
        total_points,
        finance_remark,
        detail_json,
        operator_account_id,
        is_admin_fallback,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, NOW(), NOW()
      )
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      data.deductionKind,
      data.studentProfileId ?? null,
      data.classId ?? null,
      data.sourceTag ?? null,
      data.totalLessons,
      data.totalPoints,
      data.financeRemark,
      JSON.stringify(data.detailJson),
      data.operatorAccountId,
      data.isAdminFallback ?? false,
    ];

    const row = await this.executeQuerySingle<CreditDeductionRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to create credit deduction record: no row returned');
    }
    return mapRowToCreditDeductionRecord(row);
  }

  async findById(id: string, client?: PoolClient): Promise<CreditDeductionRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<CreditDeductionRow>(sql, [id], client);
    return row ? mapRowToCreditDeductionRecord(row) : null;
  }

  /**
   * Finds a deduction with its operator display name resolved from monitor/admin profiles,
   * falling back to the operator account ID.
   */
  async findDetailById(
    id: string,
    client?: PoolClient
  ): Promise<{ deduction: CreditDeductionRecord; operatorName: string } | null> {
    const sql = `
      SELECT
        cd.*,
        COALESCE(mp.display_name, aa.display_name, cd.operator_account_id) AS operator_name
      FROM ${this.fullTableName} cd
      LEFT JOIN dream.monitor_profiles mp
        ON mp.account_id = cd.operator_account_id
       AND mp.deleted_at IS NULL
      LEFT JOIN dream.admin_accounts aa
        ON aa.account_id = cd.operator_account_id
       AND aa.deleted_at IS NULL
      WHERE cd.id = $1
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<CreditDeductionRow & { operator_name: string }>(
      sql,
      [id],
      client
    );
    if (!row) {
      return null;
    }
    return {
      deduction: mapRowToCreditDeductionRecord(row),
      operatorName: row.operator_name,
    };
  }

  /**
   * Lists deduction slices enriched with each holder's display name.
   */
  async listByDeductionIdDetailed(
    deductionId: string,
    client?: PoolClient
  ): Promise<CreditDeductionSliceDetailRecord[]> {
    const sql = `
      SELECT
        cdo.id,
        cdo.deduction_id,
        cdo.order_id,
        cdo.holder_account_id,
        cdo.lesson_count,
        cdo.points,
        COALESCE(mp.display_name, aa.display_name, cdo.holder_account_id) AS holder_display_name
      FROM dream.credit_deduction_order_slices cdo
      LEFT JOIN dream.monitor_profiles mp
        ON mp.account_id = cdo.holder_account_id
       AND mp.deleted_at IS NULL
      LEFT JOIN dream.admin_accounts aa
        ON aa.account_id = cdo.holder_account_id
       AND aa.deleted_at IS NULL
      WHERE cdo.deduction_id = $1
      ORDER BY cdo.id ASC;
    `;
    const rows = await this.executeQuery<
      QueryResultRow & {
        id: string;
        deduction_id: string;
        order_id: string;
        holder_account_id: string;
        lesson_count: number | string;
        points: number | string;
        holder_display_name: string;
      }
    >(sql, [deductionId], client);
    return rows.map((row) => ({
      id: row.id,
      deductionId: row.deduction_id,
      orderId: row.order_id,
      holderAccountId: row.holder_account_id,
      lessonCount: Number(row.lesson_count),
      points: Number(row.points),
      holderDisplayName: row.holder_display_name,
    }));
  }

  async syncKeyset(
    input: SyncCreditDeductionsInput,
    client?: PoolClient
  ): Promise<CreditDeductionRecord[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    if (input.studentProfileId !== undefined) {
      conditions.push(`cd.student_profile_id = $${paramIndex++}`);
      params.push(input.studentProfileId);
    }

    if (input.deductionKind !== undefined) {
      conditions.push(`cd.deduction_kind = $${paramIndex++}`);
      params.push(input.deductionKind);
    }

    if (input.parentAccountId !== undefined) {
      conditions.push(
        `EXISTS (SELECT 1 FROM dream.student_profiles sp WHERE sp.id = cd.student_profile_id AND sp.account_id = $${paramIndex++})`
      );
      params.push(input.parentAccountId);
    }

    if (input.holderAccountId !== undefined || input.classMonitorProfileId !== undefined) {
      const viewFragments: string[] = [];
      if (input.holderAccountId !== undefined) {
        const holderParam = paramIndex++;
        params.push(input.holderAccountId);
        viewFragments.push(
          `(cd.operator_account_id = $${holderParam} OR EXISTS (SELECT 1 FROM dream.credit_deduction_order_slices cdo WHERE cdo.deduction_id = cd.id AND cdo.holder_account_id = $${holderParam}))`
        );
      }
      if (input.classMonitorProfileId !== undefined) {
        const monitorParam = paramIndex++;
        params.push(input.classMonitorProfileId);
        viewFragments.push(
          `(cd.deduction_kind = 'GROUP_CLASS_DISSOLVE' AND cd.class_id IS NOT NULL AND EXISTS (SELECT 1 FROM dream.classes c WHERE c.id = cd.class_id AND c.monitor_profile_id = $${monitorParam}))`
        );
      }
      conditions.push(`(${viewFragments.join(' OR ')})`);
    }

    if (input.cursorTs !== undefined && input.cursorId !== undefined) {
      conditions.push(`(cd.created_at, cd.id) > ($${paramIndex++}::timestamptz, $${paramIndex++})`);
      params.push(input.cursorTs, input.cursorId);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(input.limitPlusOne);

    const sql = `
      SELECT cd.*
      FROM ${this.fullTableName} cd
      ${whereClause}
      ORDER BY cd.created_at ASC, cd.id ASC
      LIMIT $${paramIndex++};
    `;

    const rows = await this.executeQuery<CreditDeductionRow>(sql, params, client);
    return rows.map(mapRowToCreditDeductionRecord);
  }

  /**
   * Lists credit deduction movements for the given students using keyset pagination (created_at DESC, id DESC).
   */
  async listParentMovementsKeyset(
    params: {
      studentProfileIds: string[];
      cursorTs?: string;
      cursorId?: string;
      limit: number;
    },
    client?: PoolClient
  ): Promise<{ items: ParentMovementKeysetItem[]; hasMore: boolean }> {
    if (params.studentProfileIds.length === 0) {
      return { items: [], hasMore: false };
    }

    const safeLimit = Math.min(Math.max(1, Math.floor(params.limit)), 100);
    const limitPlusOne = safeLimit + 1;
    const conditions: string[] = [`cd.student_profile_id = ANY($1::varchar[])`];
    const queryParams: unknown[] = [params.studentProfileIds];
    let paramIndex = 2;

    if (params.cursorTs && params.cursorId) {
      conditions.push(
        `(cd.created_at, cd.id) < ($${paramIndex++}::timestamptz, $${paramIndex++})`
      );
      queryParams.push(params.cursorTs, params.cursorId);
    }

    queryParams.push(limitPlusOne);

    const sql = `
      SELECT
        cd.id AS movement_id,
        cd.student_profile_id,
        COALESCE(sp.nickname, '') AS student_nickname,
        cd.total_lessons,
        cd.total_points,
        cd.finance_remark,
        COALESCE(cd.source_tag, cd.deduction_kind) AS reason_code,
        (
          SELECT cdo.order_id
          FROM dream.credit_deduction_order_slices cdo
          WHERE cdo.deduction_id = cd.id
          LIMIT 1
        ) AS order_id,
        cd.created_at
      FROM ${this.fullTableName} cd
      LEFT JOIN dream.student_profiles sp
        ON sp.id = cd.student_profile_id
       AND sp.deleted_at IS NULL
      WHERE ${conditions.join(' AND ')}
      ORDER BY cd.created_at DESC, cd.id DESC
      LIMIT $${paramIndex++};
    `;

    const rows = await this.executeQuery<
      QueryResultRow & {
        movement_id: string;
        student_profile_id: string;
        student_nickname: string;
        total_lessons: number | string;
        total_points: number | string;
        finance_remark: string;
        reason_code: string;
        order_id: string | null;
        created_at: Date | string;
      }
    >(sql, queryParams, client);

    const hasMore = rows.length > safeLimit;
    const sliced = hasMore ? rows.slice(0, safeLimit) : rows;

    return {
      hasMore,
      items: sliced.map((row) => ({
        movementId: row.movement_id,
        studentProfileId: row.student_profile_id,
        studentNickname: row.student_nickname,
        deltaCount: -Number(row.total_lessons),
        reasonCode: row.reason_code,
        orderId: row.order_id ?? null,
        tsId: null,
        totalPoints: Number(row.total_points),
        financeRemark: row.finance_remark ?? '',
        createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
      })),
    };
  }
}
