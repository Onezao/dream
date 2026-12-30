/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  createJobRegistry,
  type JobExecutionContext,
} from '../src/scheduler.js';
import {
  createNotificationCleanupHandler,
  NOTIFICATION_CLEANUP_CRON,
  NOTIFICATION_CLEANUP_JOB_KEY,
  NOTIFICATION_CLEANUP_RETENTION_DAYS,
  type NotificationCleanupPort,
} from '../src/jobs/notificationCleanup.job.js';
import {
  createTrialExpiryHandler,
  TRIAL_EXPIRY_CRON,
  TRIAL_EXPIRY_JOB_KEY,
  TRIAL_EXPIRY_TIMEZONE,
  type TrialExpiryPort,
} from '../src/jobs/trialExpiry.job.js';
import {
  createStaffLifecycleHandler,
  STAFF_LIFECYCLE_CRON,
  STAFF_LIFECYCLE_JOB_KEY,
  STAFF_LIFECYCLE_TIMEZONE,
  type StaffLifecyclePort,
} from '../src/jobs/staffLifecycle.job.js';
import {
  createDailyMaintenanceCleanupHandler,
  DAILY_MAINTENANCE_CLEANUP_CRON,
  DAILY_MAINTENANCE_CLEANUP_JOB_KEY,
  DAILY_MAINTENANCE_CLEANUP_TIMEZONE,
  type DailyMaintenanceCleanupPort,
} from '../src/jobs/dailyMaintenanceCleanup.job.js';
import {
  REPORT_ROLLUP_CRON,
  REPORT_ROLLUP_JOB_KEY,
  REPORT_ROLLUP_TIMEZONE,
} from '../src/jobs/reportRollup.job.js';
import {
  getWorkerConfig,
  resetWorkerConfigCache,
  resolveInboundSecret,
} from '../src/config/env.config.js';

describe('dream-worker TaskRelay JobRegistry & env config', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    resetWorkerConfigCache();
    jest.restoreAllMocks();
  });

  it('registers all 13 default jobs with 5-field minute expressions in Asia/Shanghai and RUN_ONCE policy', () => {
    const registry = createJobRegistry();
    const jobs = registry.listJobs();

    expect(jobs).toHaveLength(13);
    expect(
      jobs.map((job) => ({
        jobKey: job.jobKey,
        cronName: job.cronName,
        expression: job.expression,
        timezone: job.timezone,
        misfirePolicy: job.misfirePolicy,
        executionMode: job.executionMode,
      }))
    ).toEqual([
      {
        jobKey: NOTIFICATION_CLEANUP_JOB_KEY,
        cronName: `dream:${NOTIFICATION_CLEANUP_JOB_KEY}`,
        expression: '0 3 * * *',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'async_callback',
      },
      {
        jobKey: TRIAL_EXPIRY_JOB_KEY,
        cronName: `dream:${TRIAL_EXPIRY_JOB_KEY}`,
        expression: '30 2 * * *',
        timezone: TRIAL_EXPIRY_TIMEZONE,
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'async_callback',
      },
      {
        jobKey: STAFF_LIFECYCLE_JOB_KEY,
        cronName: `dream:${STAFF_LIFECYCLE_JOB_KEY}`,
        expression: '5 0 * * *',
        timezone: STAFF_LIFECYCLE_TIMEZONE,
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'async_callback',
      },
      {
        jobKey: DAILY_MAINTENANCE_CLEANUP_JOB_KEY,
        cronName: `dream:${DAILY_MAINTENANCE_CLEANUP_JOB_KEY}`,
        expression: '45 3 * * *',
        timezone: DAILY_MAINTENANCE_CLEANUP_TIMEZONE,
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'async_callback',
      },
      {
        jobKey: 'poll-leave-and-hold',
        cronName: 'dream:poll-leave-and-hold',
        expression: '*/10 * * * *',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'async_callback',
      },
      {
        jobKey: 'renewal-t24h-reminder',
        cronName: 'dream:renewal-t24h-reminder',
        expression: '*/30 * * * *',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'async_callback',
      },
      {
        jobKey: 'daily-close-lessons',
        cronName: 'dream:daily-close-lessons',
        expression: '0 2 * * *',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'async_callback',
      },
      {
        jobKey: 'weekly-monday-salary-generation',
        cronName: 'dream:weekly-monday-salary-generation',
        expression: '0 3 * * 1',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'async_callback',
      },
      {
        jobKey: 'weekly-monday-transfer-generation',
        cronName: 'dream:weekly-monday-transfer-generation',
        expression: '30 3 * * 1',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'async_callback',
      },
      {
        jobKey: 'weekly-monday-transfer-remind',
        cronName: 'dream:weekly-monday-transfer-remind',
        expression: '0 8 * * 1',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'async_callback',
      },
      {
        jobKey: 'weekly-monday-pipeline',
        cronName: 'dream:weekly-monday-pipeline',
        expression: '30 8 * * 1',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'async_callback',
      },
      {
        jobKey: 'weekly-tuesday-release',
        cronName: 'dream:weekly-tuesday-release',
        expression: '0 20 * * 2',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'async_callback',
      },
      {
        jobKey: REPORT_ROLLUP_JOB_KEY,
        cronName: `dream:${REPORT_ROLLUP_JOB_KEY}`,
        expression: REPORT_ROLLUP_CRON,
        timezone: REPORT_ROLLUP_TIMEZONE,
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'async_callback',
      },
    ]);

    expect(NOTIFICATION_CLEANUP_CRON).toBe('0 3 * * *');
    expect(TRIAL_EXPIRY_CRON).toBe('30 2 * * *');
    expect(STAFF_LIFECYCLE_CRON).toBe('5 0 * * *');
    expect(DAILY_MAINTENANCE_CLEANUP_CRON).toBe('45 3 * * *');
  });

  it('executes dailyMaintenanceCleanup handler calling purgeExpiredNotifications()', async () => {
    const mockCenter: DailyMaintenanceCleanupPort = {
      purgeExpiredNotifications: jest.fn(async () => ({
        purgedReadCount: 15,
        purgedExpiredCount: 3,
      })),
    };
    const handler = createDailyMaintenanceCleanupHandler(mockCenter);
    const result = await handler();
    expect(mockCenter.purgeExpiredNotifications).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ purgedReadCount: 15, purgedExpiredCount: 3 });
  });

  it('forwards scheduledAt context across all 3 default jobs including UTC+8 date boundary conversion', async () => {
    const mockSseManager: NotificationCleanupPort = {
      cleanup: jest.fn(async () => 12),
    };
    const mockLifecycleService: TrialExpiryPort = {
      runDailyTrialExpiryBatch: jest.fn(async () => ({ archivedCount: 2 })),
    };
    const mockTeacherService: StaffLifecyclePort = {
      runDailyResignationAndPriceBatch: jest.fn(async () => ({
        appliedSchedulesCount: 1,
        resignedTeachersCount: 0,
      })),
    };

    const registry = createJobRegistry({
      sseManager: mockSseManager,
      studentLifecycleService: mockLifecycleService,
      teacherService: mockTeacherService,
    });

    const trialScheduledAt = new Date('2026-11-30T18:30:00.000Z');
    const ctxTrial: JobExecutionContext = {
      scheduledAt: trialScheduledAt,
      taskId: 'tsk_trial_1',
      cronName: `dream:${TRIAL_EXPIRY_JOB_KEY}`,
      traceId: 'trace-1',
      idempotencyKey: 'cron:trial:1',
    };
    await registry.executeJob(TRIAL_EXPIRY_JOB_KEY, ctxTrial);
    expect(mockLifecycleService.runDailyTrialExpiryBatch).toHaveBeenCalledWith(trialScheduledAt);

    // 2026-11-30T16:05:00Z is 2026-12-01 00:05:00 in Asia/Shanghai (UTC+8)
    const staffScheduledAt = new Date('2026-11-30T16:05:00.000Z');
    const ctxStaff: JobExecutionContext = {
      scheduledAt: staffScheduledAt,
      taskId: 'tsk_staff_1',
      cronName: `dream:${STAFF_LIFECYCLE_JOB_KEY}`,
      traceId: 'trace-2',
      idempotencyKey: 'cron:staff:1',
    };
    await registry.executeJob(STAFF_LIFECYCLE_JOB_KEY, ctxStaff);
    expect(mockTeacherService.runDailyResignationAndPriceBatch).toHaveBeenCalledWith('2026-12-01');

    const cleanupRes = await registry.executeJob(NOTIFICATION_CLEANUP_JOB_KEY, ctxTrial);
    expect(cleanupRes).toBe(12);
    expect(mockSseManager.cleanup).toHaveBeenCalledWith(
      NOTIFICATION_CLEANUP_RETENTION_DAYS
    );
  });

  it('rejects invalid 5-field cron expressions with INVALID_CRON_EXPRESSION and unknown job keys with 404', async () => {
    const registry = createJobRegistry();

    try {
      registry.register({
        jobKey: 'bad-cron-shape',
        expression: '0 0 4 * * *',
        handler: async () => {},
      });
      throw new Error('Expected register to throw');
    } catch (err) {
      expect(err).toMatchObject({
        statusCode: 400,
        errorCode: 'INVALID_CRON_EXPRESSION',
      });
    }

    await expect(registry.executeJob('non-existent-job')).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'UNKNOWN_CRON_JOB',
    });
  });

  it('rejects duplicate jobKey on register', () => {
    const registry = createJobRegistry();

    expect(() =>
      registry.register({
        jobKey: NOTIFICATION_CLEANUP_JOB_KEY,
        expression: '0 4 * * *',
        handler: async () => {},
      })
    ).toThrow('Duplicate cron job key');
  });

  it('safely no-ops when optional job dependencies are null', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(createNotificationCleanupHandler(null)()).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('skipping cleanup(7)'));

    await expect(createTrialExpiryHandler(null)()).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('skipping daily trial expiry batch')
    );

    await expect(createStaffLifecycleHandler(null)()).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('skipping daily resignation and price batch')
    );
  });

  it('validates TaskRelay env vars strictly in production and resolves inbound secret fallback', () => {
    process.env.NODE_ENV = 'test';
    process.env.DB_URL = 'postgresql://u:p@localhost:5432/dream_test';
    process.env.TASK_RELAY_TOKEN = 'fallback-relay-token';
    delete process.env.TASK_RELAY_ENDPOINT;
    delete process.env.TASK_RELAY_INBOUND_SECRET;
    delete process.env.WORKER_PUBLIC_BASE_URL;
    resetWorkerConfigCache();

    const testCfg = getWorkerConfig();
    expect(resolveInboundSecret(testCfg)).toBe('fallback-relay-token');

    process.env.TASK_RELAY_INBOUND_SECRET = 'dedicated-inbound-secret';
    resetWorkerConfigCache();
    expect(resolveInboundSecret(getWorkerConfig())).toBe('dedicated-inbound-secret');

    process.env.NODE_ENV = 'production';
    delete process.env.TASK_RELAY_ENDPOINT;
    delete process.env.WORKER_PUBLIC_BASE_URL;
    resetWorkerConfigCache();

    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const exitSpy = jest
      .spyOn(process, 'exit')
      .mockImplementation((() => {
        throw new Error('PROCESS_EXIT_1');
      }) as never);

    expect(() => getWorkerConfig()).toThrow('PROCESS_EXIT_1');
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('TASK_RELAY_ENDPOINT is required in production')
    );
  });
});
