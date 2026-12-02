/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import {
  createJobRegistry,
  type JobRegistry,
  type TaskRelaySyncPort,
} from './scheduler.js';
import {
  registerInternalJobsRoutes,
  type SendNotificationEmailHandler,
} from './routes/internalJobs.routes.js';

export interface CreateWorkerAppDeps {
  registry?: JobRegistry;
  inboundSecret?: string;
  relayClient?: Pick<TaskRelaySyncPort, 'completeTask'> | null;
  sendNotificationEmailHandler?: SendNotificationEmailHandler;
  enableLogger?: boolean;
}

/**
 * Builds an isolated Fastify instance for `dream-worker` without DB init or TCP listen,
 * enabling deterministic `app.inject()` integration tests.
 */
export async function createWorkerApp(
  deps: CreateWorkerAppDeps = {}
): Promise<FastifyInstance> {
  const app = Fastify({ logger: deps.enableLogger ?? false });
  await app.register(cors, { origin: true });

  app.get('/health', async () => {
    return {
      service: 'dream-worker',
      status: 'UP',
      timestamp: new Date().toISOString(),
    };
  });

  const registry = deps.registry ?? createJobRegistry();
  await registerInternalJobsRoutes(app, {
    registry,
    inboundSecret: deps.inboundSecret ?? '',
    relayClient: deps.relayClient ?? null,
    sendNotificationEmailHandler: deps.sendNotificationEmailHandler,
  });

  return app;
}
