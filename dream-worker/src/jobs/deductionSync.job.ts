/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  CreditDeductionRecord,
  KeysetSyncPage,
  KeysetSyncQuery,
} from '@topeetop/dream-core';
import type { JobExecutionContext } from './types.js';

export interface DeductionSyncPort {
  syncDeductions(
    query: KeysetSyncQuery & { studentProfileId?: string }
  ): Promise<KeysetSyncPage<CreditDeductionRecord>>;
}

export interface DeductionSyncJobResult {
  scannedCount: number;
  pendingDisputeCount: number;
  expiredDisputeWindowCount: number;
  serverTime: string;
}

export const DEDUCTION_SYNC_JOB_KEY = 'm2b-deduction-sync';
export const DEDUCTION_SYNC_CRON = '*/10 * * * *';
export const DEDUCTION_SYNC_TIMEZONE = 'Asia/Shanghai';

/**
 * Creates the M2B deduction sync & 72h dispute window audit handler.
 * Read-only audit: counts pending master-review disputes and expired 72h dispute windows
 * without mutating immutable financial deduction records.
 */
export function createDeductionSyncHandler(
  creditDeductionService?: DeductionSyncPort | null,
  now: () => number = () => Date.now()
): (ctx?: JobExecutionContext) => Promise<DeductionSyncJobResult | undefined> {
  return async (_ctx?: JobExecutionContext) => {
    if (!creditDeductionService) {
      console.warn(
        '[DeductionSync] creditDeductionService is not initialized; skipping syncDeductions().'
      );
      return undefined;
    }

    let cursorTs: string | undefined;
    let cursorId: string | undefined;
    let hasMore = true;
    let scannedCount = 0;
    let pendingDisputeCount = 0;
    let expiredDisputeWindowCount = 0;
    let serverTime = new Date(now()).toISOString();
    const currentMs = now();

    while (hasMore) {
      const page = await creditDeductionService.syncDeductions({
        cursorTs,
        cursorId,
        limit: 200,
      });
      serverTime = page.serverTime;

      for (const item of page.items) {
        scannedCount += 1;
        if (item.disputeStatus === 'PENDING_MASTER_REVIEW') {
          pendingDisputeCount += 1;
        }
        if (
          item.isAdminFallback &&
          item.disputeStatus === 'NONE' &&
          item.disputeDeadlineAt &&
          item.disputeDeadlineAt.getTime() <= currentMs
        ) {
          expiredDisputeWindowCount += 1;
        }
      }

      hasMore = page.hasMore && page.nextCursor !== null;
      if (page.nextCursor) {
        cursorTs = page.nextCursor.ts;
        cursorId = page.nextCursor.id;
      }
    }

    return {
      scannedCount,
      pendingDisputeCount,
      expiredDisputeWindowCount,
      serverTime,
    };
  };
}
