/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type {
  LastRefRatesDto,
  TeacherSalaryReportRecord,
  TeacherSalaryReportRow,
  TeacherSalaryReportStatus,
} from '../modules/settlement/settlement.types.js';

export interface CreateTeacherSalaryReportDbInput {
  id?: string;
  reportNo: string;
  teacherId: string;
  isoWeekCode: string;
  weekStartDate: string;
  weekEndDate: string;
  oneOnOneRegularCount: number;
  subCoverCount: number;
  sub1v1Count: number;
  subGroupCount: number;
  groupRegularCount: number;
  extraPrepFeeCount: number;
  actualAttendanceTotalCount: number;
  adjustmentNetCount?: number;
  payoutSettlementTotalCount: number;
  hasIrregularWarning: boolean;
}

export interface ListTeacherSalaryReportsFilter {
  teacherId?: string;
  weekStartDate?: string;
  onlyIrregular?: boolean;
  status?: TeacherSalaryReportStatus;
}

function normalizeDateOnly(val: Date | string): string {
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  return String(val).trim().slice(0, 10);
}

function parseOptionalTimestamp(val: Date | string | null | undefined): Date | null {
  if (!val) {
    return null;
  }
  return val instanceof Date ? val : new Date(val);
}

export function mapRowToTeacherSalaryReportRecord(
  row: TeacherSalaryReportRow
): TeacherSalaryReportRecord {
  return {
    id: row.id,
    reportNo: row.report_no,
    teacherId: row.teacher_id,
    isoWeekCode: row.iso_week_code,
    weekStartDate: normalizeDateOnly(row.week_start_date),
    weekEndDate: normalizeDateOnly(row.week_end_date),
    status: row.status as TeacherSalaryReportStatus,
    oneOnOneRegularCount: Number(row.one_on_one_regular_count),
    subCoverCount: Number(row.sub_cover_count),
    sub1v1Count: Number(row.sub_1v1_count),
    subGroupCount: Number(row.sub_group_count),
    groupRegularCount: Number(row.group_regular_count),
    extraPrepFeeCount: Number(row.extra_prep_fee_count),
    actualAttendanceTotalCount: Number(row.actual_attendance_total_count),
    adjustmentNetCount: Number(row.adjustment_net_count),
    payoutSettlementTotalCount: Number(row.payout_settlement_total_count),
    hasIrregularWarning: Boolean(row.has_irregular_warning),
    manual1v1RatePoints:
      row.manual_1v1_rate_points !== null && row.manual_1v1_rate_points !== undefined
        ? Number(row.manual_1v1_rate_points)
        : null,
    manualGroupRatePoints:
      row.manual_group_rate_points !== null && row.manual_group_rate_points !== undefined
        ? Number(row.manual_group_rate_points)
        : null,
    trialTotalPoints:
      row.trial_total_points !== null && row.trial_total_points !== undefined
        ? Number(row.trial_total_points)
        : null,
    proofFileKey: row.proof_file_key ?? null,
    payoutNote: row.payout_note ?? null,
    warningMessage: row.warning_message ?? null,
    paidBy: row.paid_by ?? null,
    paidAt: parseOptionalTimestamp(row.paid_at),
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
  };
}

/**
 * Single-table mapper for `dream.teacher_salary_reports`.
 */
export class TeacherSalaryReportMapper extends BaseMapper<TeacherSalaryReportRow> {
  protected readonly tableName = 'teacher_salary_reports';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async create(
    input: CreateTeacherSalaryReportDbInput,
    client: PoolClient
  ): Promise<TeacherSalaryReportRecord> {
    const id = input.id || generateShortUuid();
    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        report_no,
        teacher_id,
        iso_week_code,
        week_start_date,
        week_end_date,
        status,
        one_on_one_regular_count,
        sub_cover_count,
        sub_1v1_count,
        sub_group_count,
        group_regular_count,
        extra_prep_fee_count,
        actual_attendance_total_count,
        adjustment_net_count,
        payout_settlement_total_count,
        has_irregular_warning,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5::date, $6::date, 'DRAFT_REVIEW',
        $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, NOW(), NOW()
      )
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TeacherSalaryReportRow>(
      sql,
      [
        id,
        input.reportNo,
        input.teacherId,
        input.isoWeekCode,
        input.weekStartDate,
        input.weekEndDate,
        input.oneOnOneRegularCount,
        input.subCoverCount,
        input.sub1v1Count,
        input.subGroupCount,
        input.groupRegularCount,
        input.extraPrepFeeCount,
        input.actualAttendanceTotalCount,
        input.adjustmentNetCount ?? 0,
        input.payoutSettlementTotalCount,
        Boolean(input.hasIrregularWarning),
      ],
      client
    );
    if (!row) {
      throw new Error('Failed to create teacher salary report: no row returned');
    }
    return mapRowToTeacherSalaryReportRecord(row);
  }

  async findById(id: string, client?: PoolClient): Promise<TeacherSalaryReportRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<TeacherSalaryReportRow>(sql, [id], client);
    return row ? mapRowToTeacherSalaryReportRecord(row) : null;
  }

  async findByIds(
    ids: string[],
    client?: PoolClient
  ): Promise<TeacherSalaryReportRecord[]> {
    if (ids.length === 0) {
      return [];
    }
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = ANY($1::text[]);
    `;
    const rows = await this.executeQuery<TeacherSalaryReportRow>(sql, [ids], client);
    return rows.map(mapRowToTeacherSalaryReportRecord);
  }

  async findByIdForUpdate(
    id: string,
    client: PoolClient
  ): Promise<TeacherSalaryReportRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1
      FOR UPDATE;
    `;
    const row = await this.executeQuerySingle<TeacherSalaryReportRow>(sql, [id], client);
    return row ? mapRowToTeacherSalaryReportRecord(row) : null;
  }

  async findByTeacherAndWeek(
    teacherId: string,
    weekStartDate: string,
    client?: PoolClient
  ): Promise<TeacherSalaryReportRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE teacher_id = $1
        AND week_start_date = $2::date
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<TeacherSalaryReportRow>(
      sql,
      [teacherId, weekStartDate],
      client
    );
    return row ? mapRowToTeacherSalaryReportRecord(row) : null;
  }

  async list(
    filter: ListTeacherSalaryReportsFilter,
    client?: PoolClient
  ): Promise<TeacherSalaryReportRecord[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filter.teacherId) {
      params.push(filter.teacherId);
      conditions.push(`teacher_id = $${params.length}`);
    }
    if (filter.weekStartDate) {
      params.push(filter.weekStartDate);
      conditions.push(`week_start_date = $${params.length}::date`);
    }
    if (filter.onlyIrregular) {
      conditions.push(`has_irregular_warning = TRUE`);
    }
    if (filter.status) {
      params.push(filter.status);
      conditions.push(`status = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      ${whereClause}
      ORDER BY week_start_date DESC, created_at DESC, id DESC;
    `;
    const rows = await this.executeQuery<TeacherSalaryReportRow>(sql, params, client);
    return rows.map(mapRowToTeacherSalaryReportRecord);
  }

  async updateCounts(
    id: string,
    counts: {
      oneOnOneRegularCount: number;
      subCoverCount: number;
      sub1v1Count: number;
      subGroupCount: number;
      groupRegularCount: number;
      extraPrepFeeCount: number;
      actualAttendanceTotalCount: number;
      adjustmentNetCount: number;
      payoutSettlementTotalCount: number;
      trialTotalPoints: number | null;
    },
    client: PoolClient
  ): Promise<TeacherSalaryReportRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET one_on_one_regular_count = $2,
          sub_cover_count = $3,
          sub_1v1_count = $4,
          sub_group_count = $5,
          group_regular_count = $6,
          extra_prep_fee_count = $7,
          actual_attendance_total_count = $8,
          adjustment_net_count = $9,
          payout_settlement_total_count = $10,
          trial_total_points = $11,
          updated_at = NOW()
      WHERE id = $1
        AND status <> 'PAID'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TeacherSalaryReportRow>(
      sql,
      [
        id,
        counts.oneOnOneRegularCount,
        counts.subCoverCount,
        counts.sub1v1Count,
        counts.subGroupCount,
        counts.groupRegularCount,
        counts.extraPrepFeeCount,
        counts.actualAttendanceTotalCount,
        counts.adjustmentNetCount,
        counts.payoutSettlementTotalCount,
        counts.trialTotalPoints,
      ],
      client
    );
    return row ? mapRowToTeacherSalaryReportRecord(row) : null;
  }

  async updateManualRates(
    id: string,
    input: {
      manual1v1RatePoints: number | null;
      manualGroupRatePoints: number | null;
      trialTotalPoints: number | null;
    },
    client: PoolClient
  ): Promise<TeacherSalaryReportRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET manual_1v1_rate_points = $2,
          manual_group_rate_points = $3,
          trial_total_points = $4,
          updated_at = NOW()
      WHERE id = $1
        AND status <> 'PAID'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TeacherSalaryReportRow>(
      sql,
      [id, input.manual1v1RatePoints, input.manualGroupRatePoints, input.trialTotalPoints],
      client
    );
    return row ? mapRowToTeacherSalaryReportRecord(row) : null;
  }

  async findLastNonNullRatesByTeacher(
    teacherId: string,
    excludeReportId?: string,
    client?: PoolClient
  ): Promise<LastRefRatesDto | null> {
    const params: unknown[] = [teacherId];
    let excludeClause = '';
    if (excludeReportId) {
      params.push(excludeReportId);
      excludeClause = `AND id <> $2`;
    }
    const sql = `
      SELECT manual_1v1_rate_points, manual_group_rate_points, week_start_date
      FROM ${this.fullTableName}
      WHERE teacher_id = $1
        ${excludeClause}
        AND (manual_1v1_rate_points IS NOT NULL OR manual_group_rate_points IS NOT NULL)
      ORDER BY week_start_date DESC
      LIMIT 1;
    `;
    const row = await this.executeQuerySingle<TeacherSalaryReportRow>(sql, params, client);
    if (!row) {
      return null;
    }
    return {
      manual1v1RatePoints:
        row.manual_1v1_rate_points !== null ? Number(row.manual_1v1_rate_points) : null,
      manualGroupRatePoints:
        row.manual_group_rate_points !== null ? Number(row.manual_group_rate_points) : null,
      weekStartDate: normalizeDateOnly(row.week_start_date),
    };
  }

  async batchReleaseDrafts(
    filter: { reportIds?: string[]; weekStartDate?: string },
    client: PoolClient
  ): Promise<TeacherSalaryReportRecord[]> {
    const conditions: string[] = [`status = 'DRAFT_REVIEW'`];
    const params: unknown[] = [];

    if (filter.reportIds && filter.reportIds.length > 0) {
      params.push(filter.reportIds);
      conditions.push(`id = ANY($${params.length}::text[])`);
    }
    if (filter.weekStartDate) {
      params.push(filter.weekStartDate);
      conditions.push(`week_start_date = $${params.length}::date`);
    }

    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'READY_TO_PAY',
          updated_at = NOW()
      WHERE ${conditions.join(' AND ')}
      RETURNING *;
    `;
    const rows = await this.executeQuery<TeacherSalaryReportRow>(sql, params, client);
    return rows.map(mapRowToTeacherSalaryReportRecord);
  }

  async markPaid(
    id: string,
    input: {
      proofFileKey?: string | null;
      payoutNote?: string | null;
      warningMessage?: string | null;
      paidBy: string;
    },
    client: PoolClient
  ): Promise<TeacherSalaryReportRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'PAID',
          proof_file_key = $2,
          payout_note = $3,
          warning_message = $4,
          paid_by = $5,
          paid_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
        AND status = 'READY_TO_PAY'
      RETURNING *;
    `;
    const row = await this.executeQuerySingle<TeacherSalaryReportRow>(
      sql,
      [
        id,
        input.proofFileKey ?? null,
        input.payoutNote ?? null,
        input.warningMessage ?? null,
        input.paidBy,
      ],
      client
    );
    return row ? mapRowToTeacherSalaryReportRecord(row) : null;
  }
}
