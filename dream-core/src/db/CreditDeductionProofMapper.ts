/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import type {
  CreditDeductionProofRecord,
  CreditDeductionProofRow,
} from '../modules/orders/orders.types.js';

export function mapRowToDeductionProofRecord(
  row: CreditDeductionProofRow
): CreditDeductionProofRecord {
  return {
    id: row.id,
    deductionId: row.deduction_id,
    objectKey: row.object_key,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

/**
 * Single-table mapper for `dream.credit_deduction_proofs`.
 */
export class CreditDeductionProofMapper extends BaseMapper<CreditDeductionProofRow> {
  protected readonly tableName = 'credit_deduction_proofs';

  constructor(db?: DatabaseService) {
    super(db);
  }

  async bulkInsert(
    deductionId: string,
    objectKeys: string[],
    client: PoolClient
  ): Promise<CreditDeductionProofRecord[]> {
    if (objectKeys.length === 0) {
      return [];
    }

    const valuesClauses: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    for (const objectKey of objectKeys) {
      const id = generateShortUuid();
      valuesClauses.push(`($${paramIndex++}, $${paramIndex++}, $${paramIndex++}, NOW())`);
      params.push(id, deductionId, objectKey);
    }

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        deduction_id,
        object_key,
        created_at
      ) VALUES ${valuesClauses.join(', ')}
      RETURNING *;
    `;

    const rows = await this.executeQuery<CreditDeductionProofRow>(sql, params, client);
    return rows.map(mapRowToDeductionProofRecord);
  }

  async listByDeductionId(
    deductionId: string,
    client?: PoolClient
  ): Promise<CreditDeductionProofRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE deduction_id = $1
      ORDER BY created_at ASC, id ASC;
    `;
    const rows = await this.executeQuery<CreditDeductionProofRow>(sql, [deductionId], client);
    return rows.map(mapRowToDeductionProofRecord);
  }
}
