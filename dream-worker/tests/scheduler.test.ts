/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { GroupClassRecord } from '@topeetop/dream-core';
import type { CronScheduleData, GenericResponse, QueueData } from '@topeetop/task-relay-client';
import {
  createJobRegistry,
  type JobExecutionContext,
  type TaskRelaySyncPort,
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
  createDailyUnassignedClassRemindHandler,
  UNASSIGNED_CLASS_REMIND_CRON,
  UNASSIGNED_CLASS_REMIND_JOB_KEY,
  UNASSIGNED_CLASS_REMIND_TIMEZONE,
  type UnassignedClassRemindPort,
} from '../src/jobs/dailyUnassignedClassRemind.job.js';
import {
  createDailyMaintenanceCleanupHandler,
  DAILY_MAINTENANCE_CLEANUP_CRON,
  DAILY_MAINTENANCE_CLEANUP_JOB_KEY,
  DAILY_MAINTENANCE_CLEANUP_TIMEZONE,
  type DailyMaintenanceCleanupPort,
} from '../src/jobs/dailyMaintenanceCleanup.job.js';
import {
  getWorkerConfig,
  resetWorkerConfigCache,
  resolveInboundSecret,
} from '../src/config/env.config.js';

function createMockUnassignedClass(): GroupClassRecord {
  return {
    id: 'cls000000001',
    name: 'Unassigned Class A',
    shortName: 'UCA',
    monitorProfileId: 'monProf00001',
    teacherProfileId: null,
    maxStudents: 3,
    feePointsPerLesson: 50,
    hasEverOrdered: false,
    firstScheduledAt: null,
    autoRenewalPaused: false,
    status: 'ACTIVE',
    dissolveReason: null,
    dissolveDisposition: null,
    dissolveRemark: null,
    dissolvedAt: null,
    archivedAt: null,
    createdBy: 'accMonitor01',
    deletedAt: null,
    createdAt: new Date('2026-11-01T00:00:00Z'),
    updatedAt: new Date('2026-11-01T00:00:00Z'),
  };
}

describe('dream-worker TaskRelay JobRegistry & env config', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    resetWorkerConfigCache();
    jest.restoreAllMocks();
  });

  it('registers all 8 default jobs with 5-field minute expressions in Asia/Shanghai and RUN_ONCE policy', () => {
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
        executionMode: 'sync',
      },
      {
        jobKey: TRIAL_EXPIRY_JOB_KEY,
        cronName: `dream:${TRIAL_EXPIRY_JOB_KEY}`,
        expression: '30 2 * * *',
        timezone: TRIAL_EXPIRY_TIMEZONE,
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'sync',
      },
      {
        jobKey: STAFF_LIFECYCLE_JOB_KEY,
        cronName: `dream:${STAFF_LIFECYCLE_JOB_KEY}`,
        expression: '5 0 * * *',
        timezone: STAFF_LIFECYCLE_TIMEZONE,
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'sync',
      },
      {
        jobKey: UNASSIGNED_CLASS_REMIND_JOB_KEY,
        cronName: `dream:${UNASSIGNED_CLASS_REMIND_JOB_KEY}`,
        expression: '0 9 * * *',
        timezone: UNASSIGNED_CLASS_REMIND_TIMEZONE,
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'sync',
      },
      {
        jobKey: DAILY_MAINTENANCE_CLEANUP_JOB_KEY,
        cronName: `dream:${DAILY_MAINTENANCE_CLEANUP_JOB_KEY}`,
        expression: '45 3 * * *',
        timezone: DAILY_MAINTENANCE_CLEANUP_TIMEZONE,
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'sync',
      },
      {
        jobKey: 'poll-leave-and-hold',
        cronName: 'dream:poll-leave-and-hold',
        expression: '*/10 * * * *',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'sync',
      },
      {
        jobKey: 'renewal-t24h-reminder',
        cronName: 'dream:renewal-t24h-reminder',
        expression: '*/30 * * * *',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'sync',
      },
      {
        jobKey: 'daily-close-lessons',
        cronName: 'dream:daily-close-lessons',
        expression: '0 2 * * *',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'sync',
      },
      {
        jobKey: 'weekly-monday-salary-generation',
        cronName: 'dream:weekly-monday-salary-generation',
        expression: '0 3 * * 1',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'sync',
      },
      {
        jobKey: 'weekly-monday-transfer-generation',
        cronName: 'dream:weekly-monday-transfer-generation',
        expression: '30 3 * * 1',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'sync',
      },
      {
        jobKey: 'weekly-monday-transfer-remind',
        cronName: 'dream:weekly-monday-transfer-remind',
        expression: '0 8 * * 1',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'sync',
      },
      {
        jobKey: 'weekly-monday-pipeline',
        cronName: 'dream:weekly-monday-pipeline',
        expression: '30 8 * * 1',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'sync',
      },
      {
        jobKey: 'weekly-tuesday-release',
        cronName: 'dream:weekly-tuesday-release',
        expression: '0 20 * * 2',
        timezone: 'Asia/Shanghai',
        misfirePolicy: 'RUN_ONCE',
        executionMode: 'sync',
      },
    ]);

    expect(NOTIFICATION_CLEANUP_CRON).toBe('0 3 * * *');
    expect(TRIAL_EXPIRY_CRON).toBe('30 2 * * *');
    expect(STAFF_LIFECYCLE_CRON).toBe('5 0 * * *');
    expect(UNASSIGNED_CLASS_REMIND_CRON).toBe('0 9 * * *');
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

  it('forwards scheduledAt context across all 4 default jobs including UTC+8 date boundary conversion', async () => {
    const mockNotificationManager: NotificationCleanupPort = {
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
    const mockUnassignedClass = createMockUnassignedClass();
    const mockClassService: UnassignedClassRemindPort = {
      findUnassignedClassesForRemind: jest.fn(async () => [mockUnassignedClass]),
    };
    const mockDispatcher = jest.fn(async () => {});

    const registry = createJobRegistry({
      notificationManager: mockNotificationManager,
      studentLifecycleService: mockLifecycleService,
      teacherService: mockTeacherService,
      classService: mockClassService,
      unassignedClassRemindDispatcher: mockDispatcher,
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
    expect(mockNotificationManager.cleanup).toHaveBeenCalledWith(
      NOTIFICATION_CLEANUP_RETENTION_DAYS
    );

    const remindScheduledAt = new Date('2026-12-01T01:00:00.000Z');
    await registry.executeJob(UNASSIGNED_CLASS_REMIND_JOB_KEY, {
      scheduledAt: remindScheduledAt,
      taskId: 'tsk_remind_1',
      cronName: `dream:${UNASSIGNED_CLASS_REMIND_JOB_KEY}`,
      traceId: 'trace-3',
      idempotencyKey: 'cron:remind:1',
    });
    expect(mockClassService.findUnassignedClassesForRemind).toHaveBeenCalledWith(remindScheduledAt);
    expect(mockDispatcher).toHaveBeenCalledWith([mockUnassignedClass]);
  });

  it('syncCronSchedules calls saveQueue with extracted hostname and calls saveCron 4 times with Base64 payload and token', async () => {
    const registry = createJobRegistry();
    const saveQueueMock = jest.fn<Promise<GenericResponse>, [QueueData]>(async () => ({
      success: true,
    }));
    const saveCronMock = jest.fn<Promise<GenericResponse>, [CronScheduleData]>(async () => ({
      success: true,
    }));
    const mockRelay: Pick<TaskRelaySyncPort, 'saveQueue' | 'saveCron'> = {
      saveQueue: saveQueueMock,
      saveCron: saveCronMock,
    };

    const result = await registry.syncCronSchedules(mockRelay, {
      queueName: 'dream-cron-jobs',
      workerBaseUrl: 'https://dream-worker.topee.top///',
      inboundSecret: 'super-secret-inbound',
    });

    expect(result).toEqual({
      queueName: 'dream-cron-jobs',
      syncedCrons: [
        'dream:notification-signal-cleanup',
        'dream:trial-student-expiry',
        'dream:staff-resignation-and-price-batch',
        'dream:daily-unassigned-class-remind',
        'dream:daily-maintenance-cleanup',
        'dream:poll-leave-and-hold',
        'dream:renewal-t24h-reminder',
        'dream:daily-close-lessons',
        'dream:weekly-monday-salary-generation',
        'dream:weekly-monday-transfer-generation',
        'dream:weekly-monday-transfer-remind',
        'dream:weekly-monday-pipeline',
        'dream:weekly-tuesday-release',
      ],
    });

    expect(saveQueueMock).toHaveBeenCalledTimes(1);
    expect(saveQueueMock).toHaveBeenCalledWith({
      name: 'dream-cron-jobs',
      max_attempts: 10,
      allowed_domains: ['dream-worker.topee.top'],
    });

    expect(saveCronMock).toHaveBeenCalledTimes(13);
    const firstCall = saveCronMock.mock.calls[0][0];
    expect(firstCall.name).toBe('dream:notification-signal-cleanup');
    expect(firstCall.cronExpression).toBe('0 3 * * *');
    expect(firstCall.timezone).toBe('Asia/Shanghai');
    expect(firstCall.misfirePolicy).toBe('RUN_ONCE');
    expect(firstCall.httpRequest.url).toBe(
      'https://dream-worker.topee.top/internal/jobs/notification-signal-cleanup'
    );
    expect(firstCall.httpRequest.headers?.['x-task-relay-token']).toBe('super-secret-inbound');
    expect(firstCall.httpRequest.body).toBe(
      Buffer.from(JSON.stringify({ source: 'cron' }), 'utf8').toString('base64')
    );
  });

  it('rejects duplicate jobKey and 6-field cron expressions on register', () => {
    const registry = createJobRegistry();

    expect(() =>
      registry.register({
        jobKey: NOTIFICATION_CLEANUP_JOB_KEY,
        expression: '0 4 * * *',
        handler: async () => {},
      })
    ).toThrow('Duplicate cron job key');

    expect(() =>
      registry.register({
        jobKey: 'bad-six-field-job',
        expression: '0 0 4 * * *',
        handler: async () => {},
      })
    ).toThrow('5-field minute expression');
  });

  it('safely no-ops when optional job dependencies are null', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});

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

    await expect(createDailyUnassignedClassRemindHandler(null)()).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('skipping daily unassigned class reminder')
    );

    const mockClassService: UnassignedClassRemindPort = {
      findUnassignedClassesForRemind: jest.fn(async () => [createMockUnassignedClass()]),
    };
    await expect(
      createDailyUnassignedClassRemindHandler(mockClassService, null)()
    ).resolves.toEqual({ matchedCount: 1, dispatched: false });
    expect(infoSpy).toHaveBeenCalledWith(
      expect.stringContaining('M4 notification dispatcher not wired yet')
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
    expect(testCfg.TASK_RELAY_QUEUE_NAME).toBe('dream-cron-jobs');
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
