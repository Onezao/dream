/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';

export interface StudentClaimGuardRow extends QueryResultRow {
  account_id: string;
  fail_count: number;
  locked_until: Date | string | null;
  updated_at: Date | string;
}

export interface StudentClaimGuardRecord {
  accountId: string;
  failCount: number;
  lockedUntil: Date | null;
  updatedAt: Date;
}

function mapRowToClaimGuardRecord(row: StudentClaimGuardRow): StudentClaimGuardRecord {
  return {
    accountId: row.account_id,
    failCount: Number(row.fail_count),
    lockedUntil: row.locked_until
      ? row.locked_until instanceof Date
        ? row.locked_until
        : new Date(row.locked_until)
      : null,
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
  };
}

/**
 * Mapper for `dream.student_claim_guards` (anti-brute-force rate-limit & cooldown lock).
 */
export class StudentClaimGuardMapper extends BaseMapper<StudentClaimGuardRow> {
  protected readonly tableName = 'student_claim_guards';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Fetches the current claim guard state for a parent account.
   */
  async getByAccountId(
    accountId: string,
    client?: PoolClient
  ): Promise<StudentClaimGuardRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE account_id = $1
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<StudentClaimGuardRow>(sql, [accountId], client);
    return row ? mapRowToClaimGuardRecord(row) : null;
  }

  /**
   * Increments failure counter and locks the account for `lockMinutes` when `failCount >= maxFails`.
   * Expired locks automatically reset the counter to 1 on the next failure.
   */
  async recordFailure(
    accountId: string,
    maxFails: number = 5,
    lockMinutes: number = 30,
    client?: PoolClient
  ): Promise<StudentClaimGuardRecord> {
    const sql = `
      INSERT INTO ${this.fullTableName} (
        account_id,
        fail_count,
        locked_until,
        updated_at
      ) VALUES (
        $1,
        1,
        CASE WHEN 1 >= $2 THEN NOW() + ($3 * INTERVAL '1 minute') ELSE NULL END,
        NOW()
      )
      ON CONFLICT (account_id) DO UPDATE SET
        fail_count = CASE
          WHEN ${this.fullTableName}.locked_until IS NOT NULL AND ${this.fullTableName}.locked_until <= NOW()
          THEN 1
          ELSE ${this.fullTableName}.fail_count + 1
        END,
        locked_until = CASE
          WHEN (
            CASE
              WHEN ${this.fullTableName}.locked_until IS NOT NULL AND ${this.fullTableName}.locked_until <= NOW()
              THEN 1
              ELSE ${this.fullTableName}.fail_count + 1
            END
          ) >= $2
          THEN NOW() + ($3 * INTERVAL '1 minute')
          ELSE NULL
        END,
        updated_at = NOW()
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<StudentClaimGuardRow>(
      sql,
      [accountId, maxFails, lockMinutes],
      client
    );
    if (!row) {
      throw new Error('Failed to record student claim failure: no row returned');
    }

    return mapRowToClaimGuardRecord(row);
  }

  /**
   * Resets failure count and clears any cooldown lock after a successful claim.
   */
  async resetOnSuccess(accountId: string, client?: PoolClient): Promise<void> {
    const sql = `
      INSERT INTO ${this.fullTableName} (
        account_id,
        fail_count,
        locked_until,
        updated_at
      ) VALUES ($1, 0, NULL, NOW())
      ON CONFLICT (account_id) DO UPDATE SET
        fail_count = 0,
        locked_until = NULL,
        updated_at = NOW();
    `;

    await this.executeQuery(sql, [accountId], client);
  }
}
