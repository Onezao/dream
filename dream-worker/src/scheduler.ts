/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import { TaskRelayDispatcher } from '@topeetop/dream-core';
import type {
  CronScheduleData,
  GenericResponse,
  QueueData,
} from '@topeetop/task-relay-client';
import {
  createNotificationCleanupHandler,
  NOTIFICATION_CLEANUP_CRON,
  NOTIFICATION_CLEANUP_JOB_KEY,
  NOTIFICATION_CLEANUP_TIMEZONE,
  type NotificationCleanupPort,
} from './jobs/notificationCleanup.job.js';
import {
  createTrialExpiryHandler,
  TRIAL_EXPIRY_CRON,
  TRIAL_EXPIRY_JOB_KEY,
  TRIAL_EXPIRY_TIMEZONE,
  type TrialExpiryPort,
} from './jobs/trialExpiry.job.js';
import {
  createStaffLifecycleHandler,
  STAFF_LIFECYCLE_CRON,
  STAFF_LIFECYCLE_JOB_KEY,
  STAFF_LIFECYCLE_TIMEZONE,
  type StaffLifecyclePort,
} from './jobs/staffLifecycle.job.js';
import {
  createDailyUnassignedClassRemindHandler,
  UNASSIGNED_CLASS_REMIND_CRON,
  UNASSIGNED_CLASS_REMIND_JOB_KEY,
  UNASSIGNED_CLASS_REMIND_TIMEZONE,
  type UnassignedClassRemindDispatcher,
  type UnassignedClassRemindPort,
} from './jobs/dailyUnassignedClassRemind.job.js';
import {
  createDailyMaintenanceCleanupHandler,
  DAILY_MAINTENANCE_CLEANUP_CRON,
  DAILY_MAINTENANCE_CLEANUP_JOB_KEY,
  DAILY_MAINTENANCE_CLEANUP_TIMEZONE,
  type DailyMaintenanceCleanupPort,
  type SlotOverrideCleanupPort,
} from './jobs/dailyMaintenanceCleanup.job.js';
import {
  createPollLeaveAndHoldHandler,
  createRenewalReminderHandler,
  POLL_LEAVE_AND_HOLD_CRON,
  POLL_LEAVE_AND_HOLD_JOB_KEY,
  POLL_LEAVE_AND_HOLD_TIMEZONE,
  RENEWAL_REMINDER_CRON,
  RENEWAL_REMINDER_JOB_KEY,
  RENEWAL_REMINDER_TIMEZONE,
  type PendingSubstitutionReleasePort,
  type PollLeaveAndHoldPort,
  type RenewalReminderPort,
} from './jobs/pollLeaveAndHold.job.js';
import type { M4NotificationPort } from '@topeetop/dream-core';
import {
  createDailyCloseLessonsHandler,
  DAILY_CLOSE_LESSONS_CRON,
  DAILY_CLOSE_LESSONS_JOB_KEY,
  DAILY_CLOSE_LESSONS_TIMEZONE,
  type DailyCloseLessonPort,
} from './jobs/dailyCloseLessons.job.js';
import {
  createWeeklyMondayPipelineHandler,
  createWeeklyMondaySalaryGenerationHandler,
  createWeeklyMondayTransferGenerationHandler,
  createWeeklyMondayTransferRemindHandler,
  WEEKLY_MONDAY_PIPELINE_CRON,
  WEEKLY_MONDAY_PIPELINE_JOB_KEY,
  WEEKLY_MONDAY_PIPELINE_TIMEZONE,
  WEEKLY_MONDAY_SALARY_GENERATION_CRON,
  WEEKLY_MONDAY_SALARY_GENERATION_JOB_KEY,
  WEEKLY_MONDAY_SALARY_GENERATION_TIMEZONE,
  WEEKLY_MONDAY_TRANSFER_GENERATION_CRON,
  WEEKLY_MONDAY_TRANSFER_GENERATION_JOB_KEY,
  WEEKLY_MONDAY_TRANSFER_GENERATION_TIMEZONE,
  WEEKLY_MONDAY_TRANSFER_REMIND_CRON,
  WEEKLY_MONDAY_TRANSFER_REMIND_JOB_KEY,
  WEEKLY_MONDAY_TRANSFER_REMIND_TIMEZONE,
  type WeeklyMondayPipelinePort,
  type WeeklyMondaySalaryPort,
  type WeeklyMondayTransferPort,
  type WeeklyMondayTransferRemindPort,
} from './jobs/weeklyMondayPipeline.job.js';
import {
  createWeeklyTuesdayReleaseHandler,
  WEEKLY_TUESDAY_RELEASE_CRON,
  WEEKLY_TUESDAY_RELEASE_JOB_KEY,
  WEEKLY_TUESDAY_RELEASE_TIMEZONE,
  type WeeklyTuesdayReleasePort,
} from './jobs/weeklyTuesdayRelease.job.js';
import type { JobExecutionContext, JobHandler } from './jobs/types.js';

export type { JobExecutionContext, JobHandler };

export type JobExecutionMode = 'sync' | 'async_callback';

export interface RegisteredJob {
  jobKey: string;
  cronName: string;
  expression: string;
  timezone: string;
  misfirePolicy: 'SKIP' | 'RUN_ONCE';
  executionMode: JobExecutionMode;
  handler: JobHandler;
}

export interface RegisterJobInput {
  jobKey: string;
  cronName?: string;
  expression: string;
  timezone?: string;
  misfirePolicy?: 'SKIP' | 'RUN_ONCE';
  executionMode?: JobExecutionMode;
  handler: JobHandler;
}

export interface SchedulerDeps {
  notificationManager?: NotificationCleanupPort | null;
  notificationCenterService?: DailyMaintenanceCleanupPort | null;
  slotOverrideService?: SlotOverrideCleanupPort | null;
  studentLifecycleService?: TrialExpiryPort | null;
  teacherService?: StaffLifecyclePort | null;
  classService?: UnassignedClassRemindPort | null;
  unassignedClassRemindDispatcher?: UnassignedClassRemindDispatcher | null;
  pollLeaveAndHoldPort?: PollLeaveAndHoldPort | null;
  substitutionService?: PendingSubstitutionReleasePort | null;
  renewalReminderPort?: RenewalReminderPort | null;
  weeklyMondayPipelinePort?: WeeklyMondayPipelinePort | null;
  dailyCloseLessonService?: DailyCloseLessonPort | null;
  teacherSalaryService?: (WeeklyMondaySalaryPort & WeeklyTuesdayReleasePort) | null;
  transferCollectionService?: WeeklyMondayTransferPort | null;
  weeklyMondayTransferRemindPort?: WeeklyMondayTransferRemindPort | null;
  m4NotificationPort?: M4NotificationPort | null;
}

/**
 * Minimal Dependency Inversion port compatible with `@topeetop/task-relay-client`'s `TaskRelayClient`.
 */
export interface TaskRelaySyncPort {
  saveQueue(queueData: QueueData): Promise<GenericResponse>;
  saveCron(data: CronScheduleData): Promise<GenericResponse>;
  completeTask(taskId: string, finalStatus?: string, result?: unknown): Promise<GenericResponse>;
}

export interface SyncCronSchedulesOptions {
  queueName: string;
  workerBaseUrl: string;
  inboundSecret: string;
  maxAttempts?: number;
}

export interface SyncCronSchedulesResult {
  queueName: string;
  syncedCrons: string[];
}

export interface JobRegistry {
  register(input: RegisterJobInput): RegisteredJob;
  getJob(jobKey: string): RegisteredJob | undefined;
  listJobs(): RegisteredJob[];
  executeJob(jobKey: string, ctx?: JobExecutionContext): Promise<unknown>;
  syncCronSchedules(
    relay: Pick<TaskRelaySyncPort, 'saveQueue' | 'saveCron'>,
    options: SyncCronSchedulesOptions
  ): Promise<SyncCronSchedulesResult>;
}

const DEFAULT_TIMEZONE = 'Asia/Shanghai';

function normalizeJobDefinition(
  input: RegisterJobInput,
  existingJobs: ReadonlyMap<string, RegisteredJob>
): RegisteredJob {
  const jobKey = input.jobKey.trim();
  if (!jobKey) {
    throw new ApiError('Job key is required', 400, 'INVALID_CRON_JOB_KEY');
  }
  if (existingJobs.has(jobKey)) {
    throw new ApiError(`Duplicate cron job key: ${jobKey}`, 409, 'DUPLICATE_CRON_JOB_KEY');
  }

  const cronName = input.cronName?.trim() || `dream:${jobKey}`;
  const timezone = input.timezone?.trim() || DEFAULT_TIMEZONE;
  const misfirePolicy = input.misfirePolicy ?? 'RUN_ONCE';
  const executionMode = input.executionMode ?? 'sync';

  // Delegate 5-field minute cron validation to dream-core's TaskRelayDispatcher.
  const validated = TaskRelayDispatcher.buildCronScheduleEnvelope({
    name: cronName,
    cronExpression: input.expression,
    timezone,
    queue: 'validation-probe',
    misfirePolicy,
    url: `https://validation.local/internal/jobs/${jobKey}`,
  });

  return {
    jobKey,
    cronName: validated.name,
    expression: validated.cronExpression,
    timezone: validated.timezone,
    misfirePolicy: validated.misfirePolicy,
    executionMode,
    handler: input.handler,
  };
}

/**
 * Registers the 4 default Dream periodic jobs using 5-field Asia/Shanghai cron expressions.
 */
export function registerDefaultJobs(
  registry: Pick<JobRegistry, 'register'>,
  deps?: SchedulerDeps
): void {
  registry.register({
    jobKey: NOTIFICATION_CLEANUP_JOB_KEY,
    expression: NOTIFICATION_CLEANUP_CRON,
    timezone: NOTIFICATION_CLEANUP_TIMEZONE,
    misfirePolicy: 'RUN_ONCE',
    executionMode: 'sync',
    handler: createNotificationCleanupHandler(deps?.notificationManager),
  });

  registry.register({
    jobKey: TRIAL_EXPIRY_JOB_KEY,
    expression: TRIAL_EXPIRY_CRON,
    timezone: TRIAL_EXPIRY_TIMEZONE,
    misfirePolicy: 'RUN_ONCE',
    executionMode: 'sync',
    handler: createTrialExpiryHandler(deps?.studentLifecycleService),
  });

  registry.register({
    jobKey: STAFF_LIFECYCLE_JOB_KEY,
    expression: STAFF_LIFECYCLE_CRON,
    timezone: STAFF_LIFECYCLE_TIMEZONE,
    misfirePolicy: 'RUN_ONCE',
    executionMode: 'sync',
    handler: createStaffLifecycleHandler(deps?.teacherService),
  });

  registry.register({
    jobKey: UNASSIGNED_CLASS_REMIND_JOB_KEY,
    expression: UNASSIGNED_CLASS_REMIND_CRON,
    timezone: UNASSIGNED_CLASS_REMIND_TIMEZONE,
    misfirePolicy: 'RUN_ONCE',
    executionMode: 'sync',
    handler: createDailyUnassignedClassRemindHandler(
      deps?.classService,
      deps?.unassignedClassRemindDispatcher
    ),
  });

  registry.register({
    jobKey: DAILY_MAINTENANCE_CLEANUP_JOB_KEY,
    expression: DAILY_MAINTENANCE_CLEANUP_CRON,
    timezone: DAILY_MAINTENANCE_CLEANUP_TIMEZONE,
    misfirePolicy: 'RUN_ONCE',
    executionMode: 'sync',
    handler: createDailyMaintenanceCleanupHandler(
      deps?.notificationCenterService,
      deps?.slotOverrideService
    ),
  });

  registry.register({
    jobKey: POLL_LEAVE_AND_HOLD_JOB_KEY,
    expression: POLL_LEAVE_AND_HOLD_CRON,
    timezone: POLL_LEAVE_AND_HOLD_TIMEZONE,
    misfirePolicy: 'RUN_ONCE',
    executionMode: 'sync',
    handler: createPollLeaveAndHoldHandler(
      deps?.pollLeaveAndHoldPort,
      deps?.substitutionService
    ),
  });

  registry.register({
    jobKey: RENEWAL_REMINDER_JOB_KEY,
    expression: RENEWAL_REMINDER_CRON,
    timezone: RENEWAL_REMINDER_TIMEZONE,
    misfirePolicy: 'RUN_ONCE',
    executionMode: 'sync',
    handler: createRenewalReminderHandler(deps?.renewalReminderPort),
  });

  registry.register({
    jobKey: DAILY_CLOSE_LESSONS_JOB_KEY,
    expression: DAILY_CLOSE_LESSONS_CRON,
    timezone: DAILY_CLOSE_LESSONS_TIMEZONE,
    misfirePolicy: 'RUN_ONCE',
    executionMode: 'sync',
    handler: createDailyCloseLessonsHandler(deps?.dailyCloseLessonService),
  });

  registry.register({
    jobKey: WEEKLY_MONDAY_SALARY_GENERATION_JOB_KEY,
    expression: WEEKLY_MONDAY_SALARY_GENERATION_CRON,
    timezone: WEEKLY_MONDAY_SALARY_GENERATION_TIMEZONE,
    misfirePolicy: 'RUN_ONCE',
    executionMode: 'sync',
    handler: createWeeklyMondaySalaryGenerationHandler(deps?.teacherSalaryService),
  });

  registry.register({
    jobKey: WEEKLY_MONDAY_TRANSFER_GENERATION_JOB_KEY,
    expression: WEEKLY_MONDAY_TRANSFER_GENERATION_CRON,
    timezone: WEEKLY_MONDAY_TRANSFER_GENERATION_TIMEZONE,
    misfirePolicy: 'RUN_ONCE',
    executionMode: 'sync',
    handler: createWeeklyMondayTransferGenerationHandler(deps?.transferCollectionService),
  });

  registry.register({
    jobKey: WEEKLY_MONDAY_TRANSFER_REMIND_JOB_KEY,
    expression: WEEKLY_MONDAY_TRANSFER_REMIND_CRON,
    timezone: WEEKLY_MONDAY_TRANSFER_REMIND_TIMEZONE,
    misfirePolicy: 'RUN_ONCE',
    executionMode: 'sync',
    handler: createWeeklyMondayTransferRemindHandler(deps?.weeklyMondayTransferRemindPort),
  });

  registry.register({
    jobKey: WEEKLY_MONDAY_PIPELINE_JOB_KEY,
    expression: WEEKLY_MONDAY_PIPELINE_CRON,
    timezone: WEEKLY_MONDAY_PIPELINE_TIMEZONE,
    misfirePolicy: 'RUN_ONCE',
    executionMode: 'sync',
    handler: createWeeklyMondayPipelineHandler(deps?.weeklyMondayPipelinePort),
  });

  registry.register({
    jobKey: WEEKLY_TUESDAY_RELEASE_JOB_KEY,
    expression: WEEKLY_TUESDAY_RELEASE_CRON,
    timezone: WEEKLY_TUESDAY_RELEASE_TIMEZONE,
    misfirePolicy: 'RUN_ONCE',
    executionMode: 'sync',
    handler: createWeeklyTuesdayReleaseHandler(deps?.teacherSalaryService),
  });
}

/**
 * Idempotently provisions the TaskRelay queue (SSRF domain allowlist) and all registered Cron schedules.
 */
export async function syncCronSchedules(
  registry: Pick<JobRegistry, 'listJobs'>,
  relay: Pick<TaskRelaySyncPort, 'saveQueue' | 'saveCron'>,
  options: SyncCronSchedulesOptions
): Promise<SyncCronSchedulesResult> {
  const { hostname } = new URL(options.workerBaseUrl);
  const baseUrl = options.workerBaseUrl.replace(/\/+$/, '');

  await relay.saveQueue({
    name: options.queueName,
    max_attempts: options.maxAttempts ?? 10,
    allowed_domains: [hostname],
  });

  const syncedCrons: string[] = [];
  for (const job of registry.listJobs()) {
    const envelope = TaskRelayDispatcher.buildCronScheduleEnvelope({
      name: job.cronName,
      cronExpression: job.expression,
      timezone: job.timezone,
      queue: options.queueName,
      misfirePolicy: job.misfirePolicy,
      url: `${baseUrl}/internal/jobs/${job.jobKey}`,
      authToken: options.inboundSecret,
    });
    await relay.saveCron(envelope);
    syncedCrons.push(job.cronName);
  }

  return {
    queueName: options.queueName,
    syncedCrons,
  };
}

/**
 * Creates a stateless in-memory job registry and registers the default periodic jobs.
 */
export function createJobRegistry(deps?: SchedulerDeps): JobRegistry {
  const jobs = new Map<string, RegisteredJob>();

  const registry: JobRegistry = {
    register(input: RegisterJobInput): RegisteredJob {
      const normalized = normalizeJobDefinition(input, jobs);
      jobs.set(normalized.jobKey, normalized);
      return normalized;
    },

    getJob(jobKey: string): RegisteredJob | undefined {
      return jobs.get(jobKey);
    },

    listJobs(): RegisteredJob[] {
      return Array.from(jobs.values());
    },

    async executeJob(jobKey: string, ctx?: JobExecutionContext): Promise<unknown> {
      const job = jobs.get(jobKey);
      if (!job) {
        throw new ApiError(`Unknown cron job: ${jobKey}`, 404, 'UNKNOWN_CRON_JOB');
      }
      return job.handler(ctx);
    },

    syncCronSchedules(
      relay: Pick<TaskRelaySyncPort, 'saveQueue' | 'saveCron'>,
      options: SyncCronSchedulesOptions
    ): Promise<SyncCronSchedulesResult> {
      return syncCronSchedules(registry, relay, options);
    },
  };

  registerDefaultJobs(registry, deps);
  return registry;
}
