/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export const ASYNC_TASK_KEYS = {
  RENEWAL_T48H_REMIND: 'renewal-t48h-remind',
  RENEWAL_EXPIRE_VOID: 'renewal-expire-void',
  LEAVE_EXPIRE_RELEASE: 'leave-expire-release',
} as const;

export type AsyncTaskKey = (typeof ASYNC_TASK_KEYS)[keyof typeof ASYNC_TASK_KEYS];

export const MAX_TASK_RELAY_DELAY_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Builds the deterministic idempotency key for an ASYNC-T1 renewal reminder task.
 */
export function buildRenewalT48hIdempotencyKey(orderId: string): string {
  return `dream:renewal-48h:${orderId}`;
}

/**
 * Builds the deterministic idempotency key for an ASYNC-T2 renewal expiration task.
 */
export function buildRenewalExpireIdempotencyKey(orderId: string): string {
  return `dream:renewal-expire:${orderId}`;
}

/**
 * Builds the deterministic idempotency key for an ASYNC-T3 leave expiration release task.
 */
export function buildLeaveExpireIdempotencyKey(timeslotId: string): string {
  return `dream:leave-expire:${timeslotId}`;
}

export interface TaskDelayScheduleInput {
  taskKey: AsyncTaskKey;
  idempotencyKey: string;
  scheduleAt: Date;
  payload: Record<string, unknown>;
  traceId?: string;
}

export interface TaskDelayScheduleResult {
  scheduled: boolean;
  taskId: string | null;
  skippedReason?: string;
}

export interface TaskDelayCancelResult {
  cancelled: boolean;
}

/**
 * Dependency-inversion port for scheduling and cancelling single-shot delayed tasks
 * (e.g. TaskRelay V2) without coupling dream-core to transport clients.
 */
export interface TaskDelaySchedulerPort {
  isReady(): boolean;
  scheduleDelayedTask(input: TaskDelayScheduleInput): Promise<TaskDelayScheduleResult>;
  cancelDelayedTask(idempotencyKey: string): Promise<TaskDelayCancelResult>;
}

/**
 * Fail-safe no-op implementation used when no delayed-task scheduler is wired.
 */
export class NoopTaskDelaySchedulerStub implements TaskDelaySchedulerPort {
  isReady(): boolean {
    return false;
  }

  async scheduleDelayedTask(): Promise<TaskDelayScheduleResult> {
    return { scheduled: false, taskId: null, skippedReason: 'SCHEDULER_NOT_READY' };
  }

  async cancelDelayedTask(): Promise<TaskDelayCancelResult> {
    return { cancelled: false };
  }
}

/**
 * Best-effort helper to schedule a delayed task after a transaction commits.
 * Swallows transport/scheduler errors so business transactions are never impacted.
 */
export async function bestEffortScheduleDelayedTask(
  port: TaskDelaySchedulerPort | undefined,
  input: TaskDelayScheduleInput
): Promise<void> {
  if (!port || !port.isReady()) {
    return;
  }
  try {
    await port.scheduleDelayedTask(input);
  } catch {
    // Best-effort post-commit scheduling must never fail the caller.
  }
}

/**
 * Best-effort helper to cancel a delayed task after a transaction commits.
 * Swallows transport/scheduler errors so business transactions are never impacted.
 */
export async function bestEffortCancelDelayedTask(
  port: TaskDelaySchedulerPort | undefined,
  idempotencyKey: string
): Promise<void> {
  if (!port || !port.isReady()) {
    return;
  }
  try {
    await port.cancelDelayedTask(idempotencyKey);
  } catch {
    // Best-effort post-commit cancellation must never fail the caller.
  }
}
