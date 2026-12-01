/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { initializeDatabase, closePool, executeQuery } from '@topeetop/shared-core';
import { createNotificationManager } from '@topeetop/notification-core';
import { TaskRelayClient } from '@topeetop/task-relay-client';
import {
  ClassService,
  StudentArchiveClassCleanupAdapter,
  StudentLifecycleService,
  TeacherService,
} from '@topeetop/dream-core';
import { getWorkerConfig, resolveInboundSecret } from './config/env.config.js';
import { createJobRegistry, syncCronSchedules } from './scheduler.js';
import { createWorkerApp } from './app.js';

async function bootstrap(): Promise<void> {
  const config = getWorkerConfig();

  // Initialize DB pool (delegated to @topeetop/shared-core)
  initializeDatabase({
    connectionString: config.DB_URL,
    max: config.DB_POOL_MAX,
    ssl: config.DB_SSL ? { rejectUnauthorized: false } : false,
  });

  const notificationManager = createNotificationManager(
    {},
    (sql, params) => executeQuery(sql, params as never[]),
    console
  );
  const studentLifecycleService = new StudentLifecycleService({
    studentArchivePropagationPort: new StudentArchiveClassCleanupAdapter(),
  });
  const teacherService = new TeacherService({});
  const classService = new ClassService({});

  const endpoint = config.TASK_RELAY_ENDPOINT?.trim();
  const token = config.TASK_RELAY_TOKEN?.trim();
  const relayClient = endpoint && token ? new TaskRelayClient(endpoint, token) : null;
  const inboundSecret = resolveInboundSecret(config);

  const registry = createJobRegistry({
    notificationManager,
    studentLifecycleService,
    teacherService,
    classService,
    unassignedClassRemindDispatcher: null,
  });

  const app = await createWorkerApp({
    registry,
    inboundSecret,
    relayClient,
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
