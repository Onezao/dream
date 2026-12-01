/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';

export interface SettlementFreezeCheckResult {
  isFrozen: boolean;
  draftTransferOrderId?: string;
  draftSalaryReportId?: string;
}

/**
 * Port for checking and locking M5 settlement freeze status on a timeslot.
 * Must share `pg_advisory_xact_lock(hashtext('dream:settlement:ts:' || timeslotId))`
 * and `SELECT ... FROM dream.timeslots WHERE id = $1 FOR UPDATE` with M5 jobs.
 */
export interface SettlementFreezeCheckPort {
  isReady(): boolean;
  checkAndLockUnfrozenForAnomalyRefund(
    client: PoolClient,
    timeslotId: string
  ): Promise<SettlementFreezeCheckResult>;
}

/**
 * Fail-closed stub injected until M5 settlement tables and guard adapter are wired.
 */
export class FailClosedSettlementFreezeStub implements SettlementFreezeCheckPort {
  isReady(): boolean {
    return false;
  }

  async checkAndLockUnfrozenForAnomalyRefund(): Promise<SettlementFreezeCheckResult> {
    throw new ApiError(
      'Settlement freeze guard is not ready',
      503,
      'SETTLEMENT_GUARD_NOT_READY'
    );
  }
}
