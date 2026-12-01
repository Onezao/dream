/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export interface TrialExpiryPort {
  runDailyTrialExpiryBatch(now?: Date): Promise<unknown>;
}

export const TRIAL_EXPIRY_CRON = '0 30 2 * * *';
export const TRIAL_EXPIRY_TIMEZONE = 'Asia/Shanghai';

/**
 * Creates the daily 02:30 Asia/Shanghai trial student expiry batch handler.
 * Falls back to a safe no-op if StudentLifecycleService is not injected.
 */
export function createTrialExpiryHandler(
  studentLifecycleService?: TrialExpiryPort | null
): () => Promise<void> {
  return async () => {
    if (!studentLifecycleService) {
      console.warn(
        '[TrialExpiry] studentLifecycleService is not initialized; skipping daily trial expiry batch.'
      );
      return;
    }
    await studentLifecycleService.runDailyTrialExpiryBatch(new Date());
  };
}
