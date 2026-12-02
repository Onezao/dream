/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { initializeDatabase, closePool, executeQuery, executeTx } from '@topeetop/shared-core';
import { createNotificationManager } from '@topeetop/notification-core';
import { TaskRelayClient } from '@topeetop/task-relay-client';
import {
  ClassService,
  DailyCloseLessonService,
  NotificationCenterService,
  NotificationMapper,
  StudentArchiveClassCleanupAdapter,
  StudentLifecycleService,
  TeacherSalaryService,
  TeacherService,
  TransferCollectionService,
  TransferOrderMapper,
} from '@topeetop/dream-core';
import { getWorkerConfig, resolveInboundSecret } from './config/env.config.js';
import { createJobRegistry, syncCronSchedules } from './scheduler.js';
import { createWorkerApp } from './app.js';
import { createSendNotificationEmailHandler } from './jobs/sendNotificationEmail.job.js';
import { WorkerAuthAccountAdapter } from './adapters/authAccount.adapter.js';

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
  const emailApiKey = config.EMAIL_API_KEY?.trim();
  const shouldEnableEmail = Boolean(endpoint && token && emailApiKey);

  const notificationManager = createNotificationManager(
    {
      ...(shouldEnableEmail && endpoint && token
        ? {
            relay: {
              baseUrl: endpoint,
              psk: token,
              enabled: true,
            },
            email: {
              provider: 'brevo',
              apiKey: emailApiKey,
              from: config.EMAIL_SENDER_EMAIL,
              senderEmail: config.EMAIL_SENDER_EMAIL,
              senderName: config.EMAIL_SENDER_NAME,
            } as never,
          }
        : {}),
    },
    (sql, params) => executeQuery(sql, params as never[]),
    console
  );
  const studentLifecycleService = new StudentLifecycleService({
    studentArchivePropagationPort: new StudentArchiveClassCleanupAdapter(),
  });
  const teacherService = new TeacherService({});
  const classService = new ClassService({});
  const notificationMapper = new NotificationMapper();
  const notificationCenterService = new NotificationCenterService({
    notificationMapper,
  });
  const authAccountPort = new WorkerAuthAccountAdapter();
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

  const registry = createJobRegistry({
    notificationManager,
    notificationCenterService,
    studentLifecycleService,
    teacherService,
    classService,
    unassignedClassRemindDispatcher: null,
    dailyCloseLessonService,
    teacherSalaryService,
    transferCollectionService,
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
                controlledTag: 'AUDIT_TODO' as const,
                cardSurface: 'WARNING_AMBER' as const,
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
    sendNotificationEmailHandler: createSendNotificationEmailHandler({
      notificationMapper,
      authAccountPort,
      emailSender: notificationManager,
    }),
    enableLogger: config.NODE_ENV === 'development',
  });

  const server = await app.listen({ port: config.PORT, host: config.HOST });
  console.info(`[dream-worker] Worker service listening on ${server}`);

  const publicBaseUrl = config.WORKER_PUBLIC_BASE_URL?.trim();
  if (relayClient && publicBaseUrl) {
    try {
      const syncResult = await syncCronSchedules(registry, relayClient, {
        queueName: config.TASK_RELAY_QUEUE_NAME,
        workerBaseUrl: publicBaseUrl,
        inboundSecret,
      });
      console.info(
        `[dream-worker] Synced ${syncResult.syncedCrons.length} TaskRelay crons to queue '${syncResult.queueName}'.`
      );
    } catch (err: unknown) {
      if (config.NODE_ENV === 'production') {
        console.error('[dream-worker] Fatal TaskRelay cron sync failure in production:', err);
        await app.close();
        await closePool();
        throw err;
      }
      console.warn(
        '[dream-worker] TaskRelay cron sync failed in non-production; continuing startup:',
        err
      );
    }
  }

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
