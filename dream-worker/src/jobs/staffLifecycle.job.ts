/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export interface StaffLifecyclePort {
  runDailyResignationAndPriceBatch(todayUtc8Date?: string): Promise<unknown>;
}

export const STAFF_LIFECYCLE_CRON = '0 5 0 * * *';
export const STAFF_LIFECYCLE_TIMEZONE = 'Asia/Shanghai';

/**
 * Creates the daily 00:05 Asia/Shanghai teacher resignation and scheduled price batch handler.
 * Falls back to a safe no-op if TeacherService is not injected.
 */
export function createStaffLifecycleHandler(
  teacherService?: StaffLifecyclePort | null
): () => Promise<void> {
  return async () => {
    if (!teacherService) {
      console.warn(
        '[StaffLifecycle] teacherService is not initialized; skipping daily resignation and price batch.'
      );
      return;
    }
    await teacherService.runDailyResignationAndPriceBatch();
  };
}
