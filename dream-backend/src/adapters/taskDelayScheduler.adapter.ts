/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { TaskRelayClient } from '@topeetop/task-relay-client';
import {
  MAX_TASK_RELAY_DELAY_MS,
  type TaskDelayCancelResult,
  type TaskDelayScheduleInput,
  type TaskDelayScheduleResult,
  type TaskDelaySchedulerPort,
} from '@topeetop/dream-core';

export type TaskRelayDelayClient = Pick<
  TaskRelayClient,
  'createTask' | 'queuePath' | 'getTask' | 'deleteTask'
>;

export interface TaskRelayDelaySchedulerAdapterDeps {
  relayClient: TaskRelayDelayClient | null;
  workerPublicBaseUrl?: string;
  queueName?: string;
  now?: () => number;
  logger?: Pick<Console, 'warn'>;
}

/**
 * TaskRelay V2 adapter implementing `TaskDelaySchedulerPort` for single-shot
 * delayed task scheduling and best-effort cancellation from `dream-backend`.
 */
export class TaskRelayDelaySchedulerAdapter implements TaskDelaySchedulerPort {
  private readonly relayClient: TaskRelayDelayClient | null;
  private readonly workerPublicBaseUrl: string;
  private readonly queueName: string;
  private readonly now: () => number;
  private readonly logger: Pick<Console, 'warn'>;

  constructor(deps: TaskRelayDelaySchedulerAdapterDeps) {
    this.relayClient = deps.relayClient;
    this.workerPublicBaseUrl = deps.workerPublicBaseUrl?.trim() ?? '';
    this.queueName = deps.queueName?.trim() || 'dream-cron-jobs';
    this.now = deps.now ?? (() => Date.now());
    this.logger = deps.logger ?? console;
  }

  isReady(): boolean {
    return Boolean(this.relayClient && this.workerPublicBaseUrl);
  }

  async scheduleDelayedTask(input: TaskDelayScheduleInput): Promise<TaskDelayScheduleResult> {
    if (!this.isReady() || !this.relayClient) {
      return { scheduled: false, taskId: null, skippedReason: 'NOT_READY' };
    }

    const delayMs = input.scheduleAt.getTime() - this.now();
    if (delayMs <= 0) {
      return { scheduled: false, taskId: null, skippedReason: 'ALREADY_DUE' };
    }
    if (delayMs > MAX_TASK_RELAY_DELAY_MS) {
      return { scheduled: false, taskId: null, skippedReason: 'EXCEEDS_MAX_7D_DELAY' };
    }

    const baseUrl = this.workerPublicBaseUrl.replace(/\/+$/, '');
    const url = `${baseUrl}/internal/tasks/${input.taskKey}`;

    const res = await this.relayClient.createTask({
      parent: this.relayClient.queuePath(this.queueName),
      task: {
        idempotencyKey: input.idempotencyKey,
        scheduleTime: input.scheduleAt.toISOString(),
        httpRequest: {
          url,
          httpMethod: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(input.traceId ? { 'x-trace-id': input.traceId } : {}),
          },
          body: input.payload,
        },
      },
    });

    return {
      scheduled: true,
      taskId: res.taskId ?? null,
    };
  }

  async cancelDelayedTask(idempotencyKey: string): Promise<TaskDelayCancelResult> {
    if (!this.relayClient) {
      return { cancelled: false };
    }

    try {
      const task: unknown = await this.relayClient.getTask(idempotencyKey);
      const taskRecord =
        task && typeof task === 'object' ? (task as { taskId?: unknown; id?: unknown }) : null;
      const taskId =
        typeof taskRecord?.taskId === 'string' && taskRecord.taskId.trim()
          ? taskRecord.taskId
          : typeof taskRecord?.id === 'string' && taskRecord.id.trim()
            ? taskRecord.id
            : idempotencyKey;

      await this.relayClient.deleteTask(taskId);
      return { cancelled: true };
    } catch (err: unknown) {
      this.logger.warn('[TaskRelayDelaySchedulerAdapter] cancelDelayedTask failed:', err);
      return { cancelled: false };
    }
  }
}
