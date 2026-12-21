/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  initializeDatabase,
  closePool,
  executeQuery,
  executeTx,
  getOne,
  getPool,
  type DatabaseService,
} from '@topeetop/shared-core';
import { createSseManager } from '@topeetop/sse-core';
import { TaskRelayClient } from '@topeetop/task-relay-client';
import { DeliveryClient } from '@topeetop/delivery-client';
import {
  AdminAccountMapper,
  DailyCloseLessonService,
  DeliveryNotificationEmailSender,
  EntityDisplayCacheService,
  NotificationCenterService,
  NotificationMapper,
  SlotOverrideService,
  StaffLifecycleGuardAdapter,
  StudentArchiveClassCleanupAdapter,
  StudentAssetCheckAdapter,
  StudentLifecycleService,
  SubstitutionService,
  TeacherSalaryService,
  TeacherService,
  TransferCollectionService,
  TransferOrderMapper,
} from '@topeetop/dream-core';
import { getWorkerConfig, resolveInboundSecret } from './config/env.config.js';
import { createAutoRenewalRuntime } from './composition/autoRenewal.composition.js';
import { createJobRegistry } from './scheduler.js';
import { createWorkerApp } from './app.js';
import { WorkerAuthAccountAdapter } from './adapters/authAccount.adapter.js';
import { TaskRelayDelaySchedulerAdapter } from './adapters/taskDelayScheduler.adapter.js';
import { WorkerStaffRoleInvalidationAdapter } from './adapters/staffRoleInvalidation.adapter.js';
import { remindPendingWeeklyDrafts } from './jobs/weeklyTransferRemind.js';
import {
  createReportContinuationSchedulerAdapter,
  createReportRollupPort,
} from './jobs/reportRollup.job.js';

async function bootstrap(): Promise<void> {
  const config = getWorkerConfig();

  // Initialize DB pool (delegated to @topeetop/shared-core)
  initializeDatabase({
    connectionString: config.DB_URL,
    max: config.DB_POOL_MAX,
    ssl: config.DB_SSL ? { rejectUnauthorized: false } : false,
  });

  const endpoint = config.TASK_RELAY_ENDPOINT?.trim();
  const token = config.TASK_RELAY_TOKEN?.trim();

  const sseManager = createSseManager(
    (sql, params) => executeQuery(sql, params as never[]),
    console
  );
  const studentLifecycleService = new StudentLifecycleService({
    studentArchivePropagationPort: new StudentArchiveClassCleanupAdapter(),
    studentAssetCheckPort: new StudentAssetCheckAdapter(),
  });
  const staffRoleInvalidationPort = new WorkerStaffRoleInvalidationAdapter({
    sink: sseManager,
    logger: console,
  });
  const teacherService = new TeacherService({
    staffLifecycleGuardPort: new StaffLifecycleGuardAdapter(),
    staffRoleInvalidationPort,
  });
  const notificationMapper = new NotificationMapper();
  const authAccountPort = new WorkerAuthAccountAdapter();
  const deliveryEndpoint = config.DELIVERY_ENDPOINT?.trim();
  const deliveryPsk = config.DELIVERY_PSK?.trim();
  const deliveryClient =
    deliveryEndpoint && deliveryPsk ? new DeliveryClient(deliveryEndpoint, deliveryPsk) : null;
  const notificationCenterService = new NotificationCenterService({
    notificationMapper,
    emailSender: new DeliveryNotificationEmailSender({
      deliveryClient,
      notificationMapper,
      authAccountPort,
      logger: console,
    }),
  });
  const entityDisplayCacheService = new EntityDisplayCacheService();
  const dailyCloseLessonService = new DailyCloseLessonService();
  const teacherSalaryService = new TeacherSalaryService({
    m4NotificationPort: notificationCenterService,
    entityDisplayCacheService,
  });
  const transferOrderMapper = new TransferOrderMapper();
  const adminAccountMapper = new AdminAccountMapper();
  const transferCollectionService = new TransferCollectionService({
    transferOrderMapper,
    m4NotificationPort: notificationCenterService,
  });

  const relayClient = endpoint && token ? new TaskRelayClient(endpoint, token) : null;
  const inboundSecret = resolveInboundSecret(config);
  const taskDelaySchedulerAdapter = new TaskRelayDelaySchedulerAdapter({
    relayClient,
    workerPublicBaseUrl: config.WORKER_PUBLIC_BASE_URL,
    logger: console,
  });

  const substitutionService = new SubstitutionService();
  const autoRenewalRuntime = createAutoRenewalRuntime({
    notificationCenterService,
    substitutionService,
    taskDelaySchedulerPort: taskDelaySchedulerAdapter,
    logger: console,
  });

  const sharedDbAdapter = {
    getPool,
    close: closePool,
    executeQuery,
    getOne,
    executeTx,
  } as unknown as DatabaseService;

  const reportContinuationScheduler = createReportContinuationSchedulerAdapter({
    relayClient,
    workerPublicBaseUrl: config.WORKER_PUBLIC_BASE_URL,
  });
  const reportRollupPort = createReportRollupPort({
    db: sharedDbAdapter,
    continuationScheduler: reportContinuationScheduler,
    tuning: {
      windowDays: config.REPORT_RECOMPUTE_WINDOW_DAYS,
      maxSettlementDays: config.REPORT_SETTLEMENT_WINDOW_DAYS,
      softBudgetMs: config.REPORT_SOFT_BUDGET_MS,
      maxContinuations: config.REPORT_MAX_CONTINUATIONS,
    },
  });

  const registry = createJobRegistry({
    sseManager,
    notificationCenterService,
    studentLifecycleService,
    teacherService,
    substitutionService,
    slotOverrideService: new SlotOverrideService(),
    dailyCloseLessonService,
    teacherSalaryService,
    transferCollectionService,
    weeklyMondayPipelinePort: autoRenewalRuntime.batchWorkflow,
    pollLeaveAndHoldPort: autoRenewalRuntime.releaseService,
    renewalReminderPort: autoRenewalRuntime.reminderService,
    weeklyMondayTransferRemindPort: {
      remindPendingWeeklyDrafts: (scheduledAt: Date) =>
        remindPendingWeeklyDrafts(
          {
            listWeeklyDrafts: () => transferOrderMapper.listWeeklyDraftsForMondayReminder(),
            getPermanentMasterAccountId: async () =>
              (await adminAccountMapper.findPermanentPrimaryActive())?.accountId ?? null,
            isNotificationReady: () => notificationCenterService.isReady(),
            enqueueInTx: (client, items) =>
              notificationCenterService.enqueueInTx(client, items),
            flushPostCommit: (handle) =>
              notificationCenterService.flushPostCommit(handle),
            runTx: (run) => executeTx(run),
          },
          scheduledAt
        ),
    },
    m4NotificationPort: notificationCenterService,
    reportRollupPort,
  });

  const app = await createWorkerApp({
    registry,
    inboundSecret,
    relayClient,
    asyncTaskHandlers: {
      handleRenewalT48hRemind: (orderId, scheduledAt) =>
        autoRenewalRuntime.reminderService.sendOrderRenewalReminderById(orderId, scheduledAt),
      handleRenewalExpireVoid: (orderId, scheduledAt) =>
        autoRenewalRuntime.releaseService.releaseOverdueOrderById(orderId, scheduledAt),
      handleLeaveExpireRelease: (timeslotId, scheduledAt) =>
        substitutionService.releasePendingSubstitutionByTimeslotId(timeslotId, scheduledAt),
    },
    enableLogger: config.NODE_ENV === 'development',
  });

  const server = await app.listen({ port: config.PORT, host: config.HOST });
  console.info(`[dream-worker] Worker service listening on ${server}`);

  const shutdown = async (signal: string): Promise<void> => {
    console.info(`[dream-worker] Received ${signal}. Gracefully terminating...`);
    await app.close();
    await closePool();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

bootstrap().catch((err: unknown) => {
  console.error('[dream-worker] Fatal bootstrap error:', err);
  process.exit(1);
});
