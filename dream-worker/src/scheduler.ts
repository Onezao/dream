/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import cron from 'node-cron';
import {
  createNotificationCleanupHandler,
  NOTIFICATION_CLEANUP_CRON,
  type NotificationCleanupPort,
} from './jobs/notificationCleanup.job.js';
import {
  createTrialExpiryHandler,
  TRIAL_EXPIRY_CRON,
  TRIAL_EXPIRY_TIMEZONE,
  type TrialExpiryPort,
} from './jobs/trialExpiry.job.js';
import {
  createStaffLifecycleHandler,
  STAFF_LIFECYCLE_CRON,
  STAFF_LIFECYCLE_TIMEZONE,
  type StaffLifecyclePort,
} from './jobs/staffLifecycle.job.js';
import {
  createDailyUnassignedClassRemindHandler,
  UNASSIGNED_CLASS_REMIND_CRON,
  UNASSIGNED_CLASS_REMIND_TIMEZONE,
  type UnassignedClassRemindDispatcher,
  type UnassignedClassRemindPort,
} from './jobs/dailyUnassignedClassRemind.job.js';

export type JobHandler = () => Promise<void> | void;

export interface SchedulerService {
  register(name: string, cronExpression: string, handler: JobHandler, timezone?: string): void;
  start(): void;
  stop(): void;
}

export interface SchedulerDeps {
  notificationManager?: NotificationCleanupPort | null;
  studentLifecycleService?: TrialExpiryPort | null;
  teacherService?: StaffLifecyclePort | null;
  classService?: UnassignedClassRemindPort | null;
  unassignedClassRemindDispatcher?: UnassignedClassRemindDispatcher | null;
}

interface RegisteredJob {
  name: string;
  expression: string;
  handler: JobHandler;
  timezone?: string;
}

export function registerDefaultJobs(
  scheduler: SchedulerService,
  deps?: SchedulerDeps
): void {
  scheduler.register(
    'notification-signal-cleanup',
    NOTIFICATION_CLEANUP_CRON,
    createNotificationCleanupHandler(deps?.notificationManager)
  );
  scheduler.register(
    'trial-student-expiry',
    TRIAL_EXPIRY_CRON,
    createTrialExpiryHandler(deps?.studentLifecycleService),
    TRIAL_EXPIRY_TIMEZONE
  );
  scheduler.register(
    'staff-resignation-and-price-batch',
    STAFF_LIFECYCLE_CRON,
    createStaffLifecycleHandler(deps?.teacherService),
    STAFF_LIFECYCLE_TIMEZONE
  );
  scheduler.register(
    'daily-unassigned-class-remind',
    UNASSIGNED_CLASS_REMIND_CRON,
    createDailyUnassignedClassRemindHandler(
      deps?.classService,
      deps?.unassignedClassRemindDispatcher
    ),
    UNASSIGNED_CLASS_REMIND_TIMEZONE
  );
}

export function createScheduler(deps?: SchedulerDeps): SchedulerService {
  const jobDefinitions: RegisteredJob[] = [];
  const activeTasks: cron.ScheduledTask[] = [];

  const scheduler: SchedulerService = {
    register(name: string, cronExpression: string, handler: JobHandler, timezone?: string) {
      jobDefinitions.push({ name, expression: cronExpression, handler, timezone });
    },

    start() {
      console.info(
        `[Scheduler] Starting scheduler with ${jobDefinitions.length} registered jobs...`
      );
      for (const job of jobDefinitions) {
        const runner = async () => {
          try {
            console.info(`[Scheduler] Executing job: ${job.name}`);
            await job.handler();
          } catch (error) {
            console.error(`[Scheduler] Error executing job ${job.name}:`, error);
          }
        };
        const task = job.timezone
          ? cron.schedule(job.expression, runner, { timezone: job.timezone })
          : cron.schedule(job.expression, runner);
        activeTasks.push(task);
        console.info(`[Scheduler] Registered job '${job.name}' [${job.expression}]`);
      }
    },

    stop() {
      console.info('[Scheduler] Stopping all active tasks...');
      for (const task of activeTasks) {
        task.stop();
      }
      activeTasks.length = 0;
      console.info('[Scheduler] All tasks stopped.');
    },
  };

  registerDefaultJobs(scheduler, deps);
  return scheduler;
}
