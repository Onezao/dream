/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  createDailyMaintenanceCleanupHandler,
  DAILY_MAINTENANCE_CLEANUP_CRON,
  DAILY_MAINTENANCE_CLEANUP_JOB_KEY,
} from '../src/jobs/dailyMaintenanceCleanup.job.js';
import {
  createPollLeaveAndHoldHandler,
  createRenewalReminderHandler,
  isMondaySweepWindowUtc8,
  POLL_LEAVE_AND_HOLD_CRON,
  POLL_LEAVE_AND_HOLD_JOB_KEY,
  RENEWAL_REMINDER_CRON,
  RENEWAL_REMINDER_JOB_KEY,
} from '../src/jobs/pollLeaveAndHold.job.js';
import {
  createWeeklyMondayPipelineHandler,
  WEEKLY_MONDAY_PIPELINE_CRON,
  WEEKLY_MONDAY_PIPELINE_JOB_KEY,
} from '../src/jobs/weeklyMondayPipeline.job.js';
import { createJobRegistry } from '../src/scheduler.js';

describe('M3A & M3D dream-worker jobs', () => {
  it('detects Monday 01:00 UTC+8 sweep window accurately', () => {
    // 2026-12-07 is Monday in UTC+8.
    const cases: Array<[string, boolean]> = [
      // Monday 01:00 UTC+8 == 2026-12-06T17:00:00Z
      ['2026-12-06T17:00:00.000Z', true],
      // Monday 01:50 UTC+8 == 2026-12-06T17:50:00Z
      ['2026-12-06T17:50:00.000Z', true],
      // Monday 01:10 UTC+8 == 2026-12-06T17:10:00Z
      ['2026-12-06T17:10:00.000Z', true],
      // Monday 00:50 UTC+8 (before 01:00)
      ['2026-12-06T16:50:00.000Z', false],
      // Monday 02:00 UTC+8 == 2026-12-06T18:00:00Z
      ['2026-12-06T18:00:00.000Z', false],
      // Monday 23:00 UTC+8 == 2026-12-07T15:00:00Z
      ['2026-12-07T15:00:00.000Z', false],
      // Sunday 23:00 UTC+8 == 2026-12-06T15:00:00Z
      ['2026-12-06T15:00:00.000Z', false],
    ];
    for (const [iso, expected] of cases) {
      expect(isMondaySweepWindowUtc8(new Date(iso))).toBe(expected);
    }
  });

  it('executes pollLeaveAndHold (*/10) and renewalReminder (*/30) jobs', async () => {
    const monday0110Utc8 = new Date('2026-12-06T17:10:00.000Z').getTime();
    const releaseOverdueHolds = jest.fn().mockResolvedValue({
      releasedCount: 3,
      exemptedProofPendingCount: 1,
    });
    const releaseExpiredPendingSubstitutions = jest.fn().mockResolvedValue({
      releasedTimeslotIds: ['ts_exp_0001', 'ts_exp_0002'],
    });
    const sendT24hRenewalReminders = jest.fn().mockResolvedValue({
      remindedCount: 5,
    });

    const pollHandler = createPollLeaveAndHoldHandler(
      { releaseOverdueHolds },
      { releaseExpiredPendingSubstitutions },
      () => monday0110Utc8
    );
    const pollRes = await pollHandler();
    expect(POLL_LEAVE_AND_HOLD_CRON).toBe('*/10 * * * *');
    expect(releaseOverdueHolds).toHaveBeenCalledWith({
      nowUtc8: new Date(monday0110Utc8),
      isMondaySweep: true,
      exemptProofPending: true,
    });
    expect(releaseExpiredPendingSubstitutions).toHaveBeenCalledWith(new Date(monday0110Utc8));
    expect(pollRes).toEqual({
      releasedCount: 3,
      exemptedProofPendingCount: 1,
      releasedPendingSubstitutionCount: 2,
      isMondaySweep: true,
      scannedAt: '2026-12-06T17:10:00.000Z',
    });

    const reminderHandler = createRenewalReminderHandler(
      { sendT24hRenewalReminders },
      () => monday0110Utc8
    );
    const reminderRes = await reminderHandler();
    expect(RENEWAL_REMINDER_CRON).toBe('*/30 * * * *');
    expect(reminderRes).toEqual({
      remindedCount: 5,
      scannedAt: '2026-12-06T17:10:00.000Z',
    });
  });

  it('executes weeklyMondayPipeline (30 8 * * 1) auto-renewal scan', async () => {
    const monday0830Utc8 = new Date('2026-12-07T00:30:00.000Z').getTime();
    const runMondayAutoRenewalScan = jest.fn().mockResolvedValue({
      generatedOrderCount: 12,
      reservedHoldCount: 44,
      skippedCount: 2,
    });

    const handler = createWeeklyMondayPipelineHandler(
      { runMondayAutoRenewalScan },
      () => monday0830Utc8
    );
    const res = await handler();
    expect(WEEKLY_MONDAY_PIPELINE_CRON).toBe('30 8 * * 1');
    expect(res).toEqual({
      generatedOrderCount: 12,
      reservedHoldCount: 44,
      skippedCount: 2,
      executedAt: '2026-12-07T00:30:00.000Z',
    });
  });

  it('executes dailyMaintenanceCleanup (45 3 * * *) with SlotOverrideService purgeExpiredOverrides', async () => {
    const purgeExpiredNotifications = jest.fn().mockResolvedValue({
      deletedReadCount: 10,
      deletedUnreadCount: 2,
    });
    const purgeExpiredOverrides = jest.fn().mockResolvedValue(7);

    const handler = createDailyMaintenanceCleanupHandler(
      { purgeExpiredNotifications },
      { purgeExpiredOverrides }
    );
    const res = await handler();
    expect(DAILY_MAINTENANCE_CLEANUP_CRON).toBe('45 3 * * *');
    expect(purgeExpiredNotifications).toHaveBeenCalledTimes(1);
    expect(purgeExpiredOverrides).toHaveBeenCalledTimes(1);
    expect(res).toEqual({
      notifications: { deletedReadCount: 10, deletedUnreadCount: 2 },
      purgedSlotOverrides: 7,
    });
  });

  it('registers all M3 jobs in JobRegistry', () => {
    const registry = createJobRegistry();
    expect(registry.getJob(POLL_LEAVE_AND_HOLD_JOB_KEY)?.expression).toBe('*/10 * * * *');
    expect(registry.getJob(RENEWAL_REMINDER_JOB_KEY)?.expression).toBe('*/30 * * * *');
    expect(registry.getJob(WEEKLY_MONDAY_PIPELINE_JOB_KEY)?.expression).toBe('30 8 * * 1');
    expect(registry.getJob(DAILY_MAINTENANCE_CLEANUP_JOB_KEY)?.expression).toBe('45 3 * * *');
  });
});
