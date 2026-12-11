/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { initializeDatabase, closePool, executeQuery, executeTx } from '@topeetop/shared-core';
import { createSseManager } from '@topeetop/sse-core';
import { TaskRelayClient } from '@topeetop/task-relay-client';
import { DeliveryClient } from '@topeetop/delivery-client';
import {
  DailyCloseLessonService,
  DeliveryNotificationEmailSender,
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
  const teacherService = new TeacherService({
    staffLifecycleGuardPort: new StaffLifecycleGuardAdapter(),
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
  const dailyCloseLessonService = new DailyCloseLessonService();
  const teacherSalaryService = new TeacherSalaryService({
    m4NotificationPort: notificationCenterService,
  });
  const transferOrderMapper = new TransferOrderMapper();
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
      remindPendingWeeklyDrafts: async (scheduledAt: Date) => {
        const drafts = await transferOrderMapper.list({
          orderType: 'WEEKLY',
          status: 'DRAFT_PENDING_PAY',
        });
        const dueDrafts = drafts.filter((o) => o.cashDuePoints > 0);
        if (dueDrafts.length > 0 && notificationCenterService.isReady()) {
          const anchor = scheduledAt.toISOString().slice(0, 10);
          const handle = await executeTx((client) =>
            notificationCenterService.enqueueInTx(
              client,
              dueDrafts.map((order) => ({
                recipientAccountId: order.holderAccountId,
                businessView: 'MONITOR' as const,
                controlledTag: 'TRANSFER_URGENT' as const,
                cardSurface: 'WARNING_YELLOW' as const,
                titleZh: '本周待上交周转账单提醒',
                titleEn: 'Weekly Transfer Order Reminder',
                summaryZh: `周转账单 ${order.orderNo} 尚有 ${order.cashDuePoints} 积分待上交`,
                summaryEn: `Transfer order ${order.orderNo} has ${order.cashDuePoints} pts pending.`,
                bodyZh: `周转账单 ${order.orderNo} 尚有 ${order.cashDuePoints} 积分待上交，请及时上传转账凭证。`,
                bodyEn: `Please upload transfer proof for ${order.orderNo} (${order.cashDuePoints} pts).`,
                actionLabelZh: '查看转账单',
                actionLabelEn: 'View Transfer Order',
                actionTargetRoute: `/finance/transfer-orders/${order.id}`,
                targetEntityType: 'TRANSFER_ORDER',
                targetEntityId: order.id,
                dedupKey: `M5A_WEEKLY_REMIND:${order.id}:${anchor}`,
                sendEmail: true,
              }))
            )
          );
          await notificationCenterService.flushPostCommit(handle);
        }
        return {
          remindedCount: dueDrafts.length,
          orderIds: dueDrafts.map((o) => o.id),
        };
      },
    },
    m4NotificationPort: notificationCenterService,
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
