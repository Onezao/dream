/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  TASK_RELAY_HEADER_KEYS,
  TaskRelayDispatcher,
  type InboundCronMetadata,
} from '@topeetop/dream-core';
import type {
  JobExecutionContext,
  JobRegistry,
  TaskRelaySyncPort,
} from '../scheduler.js';

export interface InternalJobsRoutesDeps {
  registry: JobRegistry;
  inboundSecret: string;
  relayClient?: Pick<TaskRelaySyncPort, 'completeTask'> | null;
}

function readSingleHeader(raw: string | string[] | undefined): string | undefined {
  return Array.isArray(raw) ? raw[0] : raw;
}

async function runAsyncCallbackJob(
  registry: JobRegistry,
  relayClient: Pick<TaskRelaySyncPort, 'completeTask'>,
  jobKey: string,
  taskId: string,
  ctx: JobExecutionContext
): Promise<void> {
  try {
    const result = await registry.executeJob(jobKey, ctx);
    await relayClient.completeTask(taskId, 'SUCCESS', result ?? null);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    try {
      await relayClient.completeTask(taskId, 'EXHAUSTED', { error: message });
    } catch (cbErr: unknown) {
      console.error(
        `[InternalJobs] Failed to report async callback failure for task ${taskId}:`,
        cbErr
      );
    }
  }
}

/**
 * Registers authenticated internal TaskRelay cron job execution endpoints.
 */
export async function registerInternalJobsRoutes(
  app: FastifyInstance,
  deps: InternalJobsRoutesDeps
): Promise<void> {
  app.post<{ Params: { jobKey: string } }>(
    '/internal/jobs/:jobKey',
    async (request, reply) => {
      const token = readSingleHeader(request.headers[TASK_RELAY_HEADER_KEYS.TOKEN]);
      if (!TaskRelayDispatcher.verifyTaskRelaySignature(token, deps.inboundSecret)) {
        return reply.code(401).send({ error: 'UNAUTHORIZED_TASK_RELAY_TOKEN' });
      }

      const { jobKey } = request.params;
      const job = deps.registry.getJob(jobKey);
      if (!job) {
        return reply.code(404).send({ error: 'UNKNOWN_CRON_JOB', jobKey });
      }

      let metadata: InboundCronMetadata;
      try {
        metadata = TaskRelayDispatcher.parseInboundCronHeaders(request.headers);
      } catch (err: unknown) {
        if (ApiError.isApiError(err)) {
          return reply.code(err.statusCode).send({
            error: err.errorCode,
            message: err.message,
          });
        }
        throw err;
      }

      const ctx: JobExecutionContext = {
        scheduledAt: metadata.scheduledAt,
        taskId: metadata.taskId,
        cronName: metadata.cronName,
        traceId: metadata.traceId,
        idempotencyKey: metadata.idempotencyKey,
      };

      if (job.executionMode === 'sync') {
        const result = await deps.registry.executeJob(job.jobKey, ctx);
        return reply.code(200).send({
          ok: true,
          jobKey: job.jobKey,
          executionMode: 'sync',
          scheduledAt: ctx.scheduledAt.toISOString(),
          result: result ?? null,
        });
      }

      if (!ctx.taskId || !deps.relayClient) {
        return reply.code(400).send({ error: 'MISSING_TASK_CALLBACK_CONTEXT' });
      }

      const taskId = ctx.taskId;
      const relayClient = deps.relayClient;

      queueMicrotask(() => {
        void runAsyncCallbackJob(deps.registry, relayClient, job.jobKey, taskId, ctx);
      });

      return reply.code(202).send({
        ok: true,
        accepted: true,
        jobKey: job.jobKey,
        taskId,
        scheduledAt: ctx.scheduledAt.toISOString(),
      });
    }
  );
}
