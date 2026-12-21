/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance, FastifyReply } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  ASYNC_TASK_KEYS,
  TASK_RELAY_HEADER_KEYS,
  TaskRelayDispatcher,
  type InboundCronMetadata,
} from '@topeetop/dream-core';
import type {
  JobExecutionContext,
  JobRegistry,
  TaskRelaySyncPort,
} from '../scheduler.js';

export interface AsyncTaskHandlers {
  handleRenewalT48hRemind?: (orderId: string, scheduledAt: Date) => Promise<unknown>;
  handleRenewalExpireVoid?: (orderId: string, scheduledAt: Date) => Promise<unknown>;
  handleLeaveExpireRelease?: (timeslotId: string, scheduledAt: Date) => Promise<unknown>;
}

export interface InternalJobsRoutesDeps {
  registry: JobRegistry;
  inboundSecret: string;
  relayClient?: Pick<TaskRelaySyncPort, 'completeTask'> | null;
  asyncTaskHandlers?: AsyncTaskHandlers;
}

function readSingleHeader(raw: string | string[] | undefined): string | undefined {
  return Array.isArray(raw) ? raw[0] : raw;
}

function readNonEmptyStringField(body: unknown, field: string): string | null {
  if (!body || typeof body !== 'object') {
    return null;
  }
  const value = (body as Record<string, unknown>)[field];
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

interface AsyncCallbackExecutionInput {
  reply: FastifyReply;
  relayClient: Pick<TaskRelaySyncPort, 'completeTask'>;
  taskId: string;
  scheduledAt: Date;
  basePayload: { jobKey: string } | { taskKey: string };
  execute: () => Promise<unknown>;
}

async function executeAndCompleteAsyncCallback(
  input: AsyncCallbackExecutionInput
): Promise<unknown> {
  const { reply, relayClient, taskId, scheduledAt, basePayload, execute } = input;
  const label = 'jobKey' in basePayload ? basePayload.jobKey : basePayload.taskKey;
  const startedAt = Date.now();
  let result: unknown;
  try {
    result = await execute();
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
    return reply.code(500).send({
      error: 'ASYNC_TASK_EXECUTION_FAILED',
      message,
      taskId,
    });
  }

  const normalizedResult = result ?? null;
  try {
    await relayClient.completeTask(taskId, 'SUCCESS', normalizedResult);
  } catch (cbErr: unknown) {
    const message = cbErr instanceof Error ? cbErr.message : String(cbErr);
    console.error(
      `[InternalJobs] Failed to report async callback success for task ${taskId}:`,
      cbErr
    );
    return reply.code(500).send({
      error: 'TASK_CALLBACK_FAILED',
      message,
      taskId,
    });
  }

  console.info(`[InternalJobs] ${label} ${taskId} -> SUCCESS in ${Date.now() - startedAt}ms`);

  return reply.code(200).send({
    ok: true,
    ...basePayload,
    executionMode: 'async_callback',
    taskId,
    scheduledAt: scheduledAt.toISOString(),
    result: normalizedResult,
  });
}

type AsyncTaskResolution =
  | { ok: true; execute: () => Promise<unknown> }
  | { ok: false; statusCode: number; payload: Record<string, unknown> };

function resolveAsyncTaskExecution(
  taskKey: string,
  body: unknown,
  scheduledAt: Date,
  asyncTaskHandlers: AsyncTaskHandlers | undefined
): AsyncTaskResolution {
  switch (taskKey) {
    case ASYNC_TASK_KEYS.RENEWAL_T48H_REMIND:
    case ASYNC_TASK_KEYS.RENEWAL_EXPIRE_VOID: {
      const orderId = readNonEmptyStringField(body, 'orderId');
      if (!orderId) {
        return {
          ok: false,
          statusCode: 400,
          payload: { error: 'VALIDATION_FAILED', message: 'orderId is required' },
        };
      }
      const handler =
        taskKey === ASYNC_TASK_KEYS.RENEWAL_T48H_REMIND
          ? asyncTaskHandlers?.handleRenewalT48hRemind
          : asyncTaskHandlers?.handleRenewalExpireVoid;
      if (!handler) {
        return {
          ok: false,
          statusCode: 503,
          payload: { error: 'ASYNC_TASK_HANDLER_NOT_READY', taskKey },
        };
      }
      return { ok: true, execute: () => handler(orderId, scheduledAt) };
    }
    case ASYNC_TASK_KEYS.LEAVE_EXPIRE_RELEASE: {
      const timeslotId = readNonEmptyStringField(body, 'timeslotId');
      if (!timeslotId) {
        return {
          ok: false,
          statusCode: 400,
          payload: { error: 'VALIDATION_FAILED', message: 'timeslotId is required' },
        };
      }
      const handler = asyncTaskHandlers?.handleLeaveExpireRelease;
      if (!handler) {
        return {
          ok: false,
          statusCode: 503,
          payload: { error: 'ASYNC_TASK_HANDLER_NOT_READY', taskKey },
        };
      }
      return { ok: true, execute: () => handler(timeslotId, scheduledAt) };
    }
    default:
      return {
        ok: false,
        statusCode: 404,
        payload: { error: 'UNKNOWN_ASYNC_TASK', taskKey },
      };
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
        body: request.body,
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

      return executeAndCompleteAsyncCallback({
        reply,
        relayClient: deps.relayClient,
        taskId: ctx.taskId,
        scheduledAt: ctx.scheduledAt,
        basePayload: { jobKey: job.jobKey },
        execute: () => deps.registry.executeJob(job.jobKey, ctx),
      });
    }
  );

  app.post<{ Params: { taskKey: string } }>(
    '/internal/tasks/:taskKey',
    async (request, reply) => {
      const token = readSingleHeader(request.headers[TASK_RELAY_HEADER_KEYS.TOKEN]);
      if (!TaskRelayDispatcher.verifyTaskRelaySignature(token, deps.inboundSecret)) {
        return reply.code(401).send({ error: 'UNAUTHORIZED_TASK_RELAY_TOKEN' });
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

      const { taskKey } = request.params;
      const resolved = resolveAsyncTaskExecution(
        taskKey,
        request.body,
        metadata.scheduledAt,
        deps.asyncTaskHandlers
      );
      if (!resolved.ok) {
        return reply.code(resolved.statusCode).send(resolved.payload);
      }

      if (!metadata.taskId || !deps.relayClient) {
        return reply.code(400).send({ error: 'MISSING_TASK_CALLBACK_CONTEXT' });
      }

      return executeAndCompleteAsyncCallback({
        reply,
        relayClient: deps.relayClient,
        taskId: metadata.taskId,
        scheduledAt: metadata.scheduledAt,
        basePayload: { taskKey },
        execute: resolved.execute,
      });
    }
  );
}
