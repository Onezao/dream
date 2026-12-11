/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import type { GenericResponse } from '@topeetop/task-relay-client';
import {
  ASYNC_TASK_KEYS,
  MAX_TASK_RELAY_DELAY_MS,
  TASK_RELAY_HEADER_KEYS,
  buildLeaveExpireIdempotencyKey,
  buildRenewalExpireIdempotencyKey,
  buildRenewalT48hIdempotencyKey,
} from '@topeetop/dream-core';
import { createWorkerApp } from '../src/app.js';
import type { TaskRelaySyncPort } from '../src/scheduler.js';
import {
  TaskRelayDelaySchedulerAdapter,
  type TaskRelayDelayClient,
} from '../src/adapters/taskDelayScheduler.adapter.js';

const TEST_SECRET = 'task-relay-async-test-secret';

function createMockRelayClient(
  overrides: Partial<TaskRelayDelayClient> = {}
): jest.Mocked<TaskRelayDelayClient> {
  return {
    createTask: jest.fn().mockResolvedValue({ success: true, taskId: 'task-123' }),
    queuePath: jest.fn((queue: string) => `queues/${queue}`),
    getTask: jest.fn().mockResolvedValue({ taskId: 'task-123' }),
    deleteTask: jest.fn().mockResolvedValue({ success: true }),
    ...overrides,
  } as jest.Mocked<TaskRelayDelayClient>;
}

describe('TaskRelayDelaySchedulerAdapter', () => {
  const fixedNowMs = Date.parse('2026-12-10T00:00:00.000Z');

  it('reports isReady() accurately based on relayClient and workerPublicBaseUrl', () => {
    const mockClient = createMockRelayClient();

    expect(
      new TaskRelayDelaySchedulerAdapter({
        relayClient: null,
        workerPublicBaseUrl: 'https://worker.example.com',
      }).isReady()
    ).toBe(false);

    expect(
      new TaskRelayDelaySchedulerAdapter({
        relayClient: mockClient,
        workerPublicBaseUrl: '   ',
      }).isReady()
    ).toBe(false);

    expect(
      new TaskRelayDelaySchedulerAdapter({
        relayClient: mockClient,
        workerPublicBaseUrl: 'https://worker.example.com',
      }).isReady()
    ).toBe(true);
  });

  it('skips scheduling when NOT_READY, ALREADY_DUE, or EXCEEDS_MAX_7D_DELAY', async () => {
    const mockClient = createMockRelayClient();

    const notReadyAdapter = new TaskRelayDelaySchedulerAdapter({
      relayClient: null,
      workerPublicBaseUrl: 'https://worker.example.com',
      now: () => fixedNowMs,
    });
    expect(
      await notReadyAdapter.scheduleDelayedTask({
        taskKey: ASYNC_TASK_KEYS.RENEWAL_T48H_REMIND,
        idempotencyKey: buildRenewalT48hIdempotencyKey('ord_1'),
        scheduleAt: new Date(fixedNowMs + 60_000),
        payload: { orderId: 'ord_1' },
      })
    ).toEqual({ scheduled: false, taskId: null, skippedReason: 'NOT_READY' });

    const adapter = new TaskRelayDelaySchedulerAdapter({
      relayClient: mockClient,
      workerPublicBaseUrl: 'https://worker.example.com/',
      now: () => fixedNowMs,
    });

    expect(
      await adapter.scheduleDelayedTask({
        taskKey: ASYNC_TASK_KEYS.RENEWAL_T48H_REMIND,
        idempotencyKey: buildRenewalT48hIdempotencyKey('ord_1'),
        scheduleAt: new Date(fixedNowMs),
        payload: { orderId: 'ord_1' },
      })
    ).toEqual({ scheduled: false, taskId: null, skippedReason: 'ALREADY_DUE' });

    expect(
      await adapter.scheduleDelayedTask({
        taskKey: ASYNC_TASK_KEYS.RENEWAL_EXPIRE_VOID,
        idempotencyKey: buildRenewalExpireIdempotencyKey('ord_1'),
        scheduleAt: new Date(fixedNowMs + MAX_TASK_RELAY_DELAY_MS + 1),
        payload: { orderId: 'ord_1' },
      })
    ).toEqual({ scheduled: false, taskId: null, skippedReason: 'EXCEEDS_MAX_7D_DELAY' });

    expect(mockClient.createTask).not.toHaveBeenCalled();
  });

  it('schedules delayed tasks within 7d window with normalized URL and trace header', async () => {
    const mockClient = createMockRelayClient();
    const adapter = new TaskRelayDelaySchedulerAdapter({
      relayClient: mockClient,
      workerPublicBaseUrl: 'https://worker.example.com///',
      now: () => fixedNowMs,
    });

    const scheduleAt = new Date(fixedNowMs + MAX_TASK_RELAY_DELAY_MS);
    const idempotencyKey = buildLeaveExpireIdempotencyKey('slot_9');

    const result = await adapter.scheduleDelayedTask({
      taskKey: ASYNC_TASK_KEYS.LEAVE_EXPIRE_RELEASE,
      idempotencyKey,
      scheduleAt,
      payload: { timeslotId: 'slot_9' },
      traceId: 'trace-abc',
    });

    expect(result).toEqual({ scheduled: true, taskId: 'task-123' });
    expect(mockClient.queuePath).toHaveBeenCalledWith('dream-cron-jobs');
    expect(mockClient.createTask).toHaveBeenCalledWith({
      parent: 'queues/dream-cron-jobs',
      task: {
        idempotencyKey,
        scheduleTime: scheduleAt.toISOString(),
        httpRequest: {
          url: 'https://worker.example.com/internal/tasks/leave-expire-release',
          httpMethod: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-trace-id': 'trace-abc',
          },
          body: { timeslotId: 'slot_9' },
        },
      },
    });
  });

  it('cancels delayed tasks best-effort and handles missing/failing tasks gracefully', async () => {
    const noClientAdapter = new TaskRelayDelaySchedulerAdapter({
      relayClient: null,
      workerPublicBaseUrl: 'https://worker.example.com',
    });
    expect(await noClientAdapter.cancelDelayedTask('key-1')).toEqual({ cancelled: false });

    const mockClient = createMockRelayClient({
      getTask: jest.fn().mockResolvedValue({ id: 'resolved-task-id' }),
    });
    const warnSpy = jest.fn();
    const adapter = new TaskRelayDelaySchedulerAdapter({
      relayClient: mockClient,
      workerPublicBaseUrl: 'https://worker.example.com',
      logger: { warn: warnSpy },
    });

    expect(await adapter.cancelDelayedTask('key-2')).toEqual({ cancelled: true });
    expect(mockClient.getTask).toHaveBeenCalledWith('key-2');
    expect(mockClient.deleteTask).toHaveBeenCalledWith('resolved-task-id');

    mockClient.getTask.mockRejectedValueOnce(new Error('not found'));
    expect(await adapter.cancelDelayedTask('key-3')).toEqual({ cancelled: false });
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});

describe('POST /internal/tasks/:taskKey', () => {
  let appsToClose: FastifyInstance[] = [];

  afterEach(async () => {
    for (const app of appsToClose) {
      await app.close();
    }
    appsToClose = [];
    jest.restoreAllMocks();
  });

  it('returns 401 when x-task-relay-token is missing or invalid', async () => {
    const app = await createWorkerApp({ inboundSecret: TEST_SECRET });
    appsToClose.push(app);

    const res = await app.inject({
      method: 'POST',
      url: `/internal/tasks/${ASYNC_TASK_KEYS.RENEWAL_T48H_REMIND}`,
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: 'bad-token',
      },
      payload: { orderId: 'ord_1' },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'UNAUTHORIZED_TASK_RELAY_TOKEN' });
  });

  it('returns 404 for unknown taskKey and 400 for invalid scheduled time or missing body fields', async () => {
    const handleRenewalT48hRemind = jest.fn().mockResolvedValue({ reminded: true });
    const app = await createWorkerApp({
      inboundSecret: TEST_SECRET,
      asyncTaskHandlers: { handleRenewalT48hRemind },
    });
    appsToClose.push(app);

    const unknownRes = await app.inject({
      method: 'POST',
      url: '/internal/tasks/unknown-task-key',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
      },
      payload: {},
    });
    expect(unknownRes.statusCode).toBe(404);
    expect(unknownRes.json()).toEqual({
      error: 'UNKNOWN_ASYNC_TASK',
      taskKey: 'unknown-task-key',
    });

    const badTimeRes = await app.inject({
      method: 'POST',
      url: `/internal/tasks/${ASYNC_TASK_KEYS.RENEWAL_T48H_REMIND}`,
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.SCHEDULED_TIME]: 'invalid-iso-date',
      },
      payload: { orderId: 'ord_1' },
    });
    expect(badTimeRes.statusCode).toBe(400);
    expect(badTimeRes.json()).toMatchObject({ error: 'INVALID_SCHEDULED_TIME' });

    const missingOrderRes = await app.inject({
      method: 'POST',
      url: `/internal/tasks/${ASYNC_TASK_KEYS.RENEWAL_T48H_REMIND}`,
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
      },
      payload: { orderId: '   ' },
    });
    expect(missingOrderRes.statusCode).toBe(400);
    expect(missingOrderRes.json()).toEqual({
      error: 'VALIDATION_FAILED',
      message: 'orderId is required',
    });

    const missingSlotRes = await app.inject({
      method: 'POST',
      url: `/internal/tasks/${ASYNC_TASK_KEYS.LEAVE_EXPIRE_RELEASE}`,
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
      },
      payload: {},
    });
    expect(missingSlotRes.statusCode).toBe(400);
    expect(missingSlotRes.json()).toEqual({
      error: 'VALIDATION_FAILED',
      message: 'timeslotId is required',
    });
    expect(handleRenewalT48hRemind).not.toHaveBeenCalled();
  });

  it('returns 503 when async task handler is not wired', async () => {
    const app = await createWorkerApp({ inboundSecret: TEST_SECRET });
    appsToClose.push(app);

    const res = await app.inject({
      method: 'POST',
      url: `/internal/tasks/${ASYNC_TASK_KEYS.RENEWAL_EXPIRE_VOID}`,
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
      },
      payload: { orderId: 'ord_1' },
    });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      error: 'ASYNC_TASK_HANDLER_NOT_READY',
      taskKey: ASYNC_TASK_KEYS.RENEWAL_EXPIRE_VOID,
    });
  });

  it('returns 400 MISSING_TASK_CALLBACK_CONTEXT when taskId or relayClient is missing', async () => {
    const handleRenewalT48hRemind = jest.fn().mockResolvedValue({ reminded: true });
    const completeTaskMock = jest.fn<
      Promise<GenericResponse>,
      [string, string?, unknown?]
    >(async () => ({ success: true }));

    const appWithRelay = await createWorkerApp({
      inboundSecret: TEST_SECRET,
      relayClient: { completeTask: completeTaskMock },
      asyncTaskHandlers: { handleRenewalT48hRemind },
    });
    appsToClose.push(appWithRelay);

    const missingTaskIdRes = await appWithRelay.inject({
      method: 'POST',
      url: `/internal/tasks/${ASYNC_TASK_KEYS.RENEWAL_T48H_REMIND}`,
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
      },
      payload: { orderId: 'ord_1' },
    });
    expect(missingTaskIdRes.statusCode).toBe(400);
    expect(missingTaskIdRes.json()).toEqual({ error: 'MISSING_TASK_CALLBACK_CONTEXT' });
    expect(handleRenewalT48hRemind).not.toHaveBeenCalled();

    const appNoRelay = await createWorkerApp({
      inboundSecret: TEST_SECRET,
      relayClient: null,
      asyncTaskHandlers: { handleRenewalT48hRemind },
    });
    appsToClose.push(appNoRelay);

    const missingRelayRes = await appNoRelay.inject({
      method: 'POST',
      url: `/internal/tasks/${ASYNC_TASK_KEYS.RENEWAL_T48H_REMIND}`,
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.TASK_ID]: 'task_no_relay',
      },
      payload: { orderId: 'ord_1' },
    });
    expect(missingRelayRes.statusCode).toBe(400);
    expect(missingRelayRes.json()).toEqual({ error: 'MISSING_TASK_CALLBACK_CONTEXT' });
    expect(handleRenewalT48hRemind).not.toHaveBeenCalled();
  });

  it('executes all 3 async task handlers, awaits completeTask SUCCESS, and returns 200', async () => {
    const handleRenewalT48hRemind = jest.fn().mockResolvedValue({ reminded: true });
    const handleRenewalExpireVoid = jest.fn().mockResolvedValue({ action: 'released' });
    const handleLeaveExpireRelease = jest.fn().mockResolvedValue({ released: true });

    let callbackCompletedBeforeReply = false;
    const completeTaskMock = jest.fn<
      Promise<GenericResponse>,
      [string, string?, unknown?]
    >(async () => {
      await Promise.resolve();
      callbackCompletedBeforeReply = true;
      return { success: true };
    });
    const mockRelay: Pick<TaskRelaySyncPort, 'completeTask'> = {
      completeTask: completeTaskMock,
    };

    const app = await createWorkerApp({
      inboundSecret: TEST_SECRET,
      relayClient: mockRelay,
      asyncTaskHandlers: {
        handleRenewalT48hRemind,
        handleRenewalExpireVoid,
        handleLeaveExpireRelease,
      },
    });
    appsToClose.push(app);

    const scheduledIso = '2026-12-11T08:30:00.000Z';

    callbackCompletedBeforeReply = false;
    const t1Res = await app.inject({
      method: 'POST',
      url: `/internal/tasks/${ASYNC_TASK_KEYS.RENEWAL_T48H_REMIND}`,
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.TASK_ID]: 'task_t48h_1',
        [TASK_RELAY_HEADER_KEYS.SCHEDULED_TIME]: scheduledIso,
      },
      payload: { orderId: 'ord_101' },
    });
    expect(callbackCompletedBeforeReply).toBe(true);
    expect(t1Res.statusCode).toBe(200);
    expect(t1Res.json()).toEqual({
      ok: true,
      taskKey: ASYNC_TASK_KEYS.RENEWAL_T48H_REMIND,
      executionMode: 'async_callback',
      taskId: 'task_t48h_1',
      scheduledAt: scheduledIso,
      result: { reminded: true },
    });
    expect(handleRenewalT48hRemind).toHaveBeenCalledWith('ord_101', new Date(scheduledIso));
    expect(completeTaskMock).toHaveBeenCalledWith('task_t48h_1', 'SUCCESS', { reminded: true });

    callbackCompletedBeforeReply = false;
    const t2Res = await app.inject({
      method: 'POST',
      url: `/internal/tasks/${ASYNC_TASK_KEYS.RENEWAL_EXPIRE_VOID}`,
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.TASK_ID]: 'task_expire_2',
        [TASK_RELAY_HEADER_KEYS.SCHEDULED_TIME]: scheduledIso,
      },
      payload: { orderId: 'ord_102' },
    });
    expect(callbackCompletedBeforeReply).toBe(true);
    expect(t2Res.statusCode).toBe(200);
    expect(t2Res.json()).toEqual({
      ok: true,
      taskKey: ASYNC_TASK_KEYS.RENEWAL_EXPIRE_VOID,
      executionMode: 'async_callback',
      taskId: 'task_expire_2',
      scheduledAt: scheduledIso,
      result: { action: 'released' },
    });
    expect(handleRenewalExpireVoid).toHaveBeenCalledWith('ord_102', new Date(scheduledIso));
    expect(completeTaskMock).toHaveBeenCalledWith('task_expire_2', 'SUCCESS', {
      action: 'released',
    });

    callbackCompletedBeforeReply = false;
    const t3Res = await app.inject({
      method: 'POST',
      url: `/internal/tasks/${ASYNC_TASK_KEYS.LEAVE_EXPIRE_RELEASE}`,
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.TASK_ID]: 'task_leave_3',
      },
      payload: { timeslotId: 'slot_202' },
    });
    expect(callbackCompletedBeforeReply).toBe(true);
    expect(t3Res.statusCode).toBe(200);
    const t3Body = t3Res.json<{
      ok: boolean;
      taskKey: string;
      executionMode: string;
      taskId: string;
      scheduledAt: string;
      result: { released: boolean };
    }>();
    expect(t3Body.ok).toBe(true);
    expect(t3Body.taskKey).toBe(ASYNC_TASK_KEYS.LEAVE_EXPIRE_RELEASE);
    expect(t3Body.executionMode).toBe('async_callback');
    expect(t3Body.taskId).toBe('task_leave_3');
    expect(t3Body.result).toEqual({ released: true });
    expect(handleLeaveExpireRelease).toHaveBeenCalledWith('slot_202', expect.any(Date));
    expect(completeTaskMock).toHaveBeenCalledWith('task_leave_3', 'SUCCESS', { released: true });
  });

  it('reports EXHAUSTED via completeTask and returns 500 when async task handler throws', async () => {
    const handleRenewalExpireVoid = jest.fn().mockRejectedValue(new Error('VOID_FAILED'));
    const completeTaskMock = jest.fn<
      Promise<GenericResponse>,
      [string, string?, unknown?]
    >(async () => ({ success: true }));

    const app = await createWorkerApp({
      inboundSecret: TEST_SECRET,
      relayClient: { completeTask: completeTaskMock },
      asyncTaskHandlers: { handleRenewalExpireVoid },
    });
    appsToClose.push(app);

    const res = await app.inject({
      method: 'POST',
      url: `/internal/tasks/${ASYNC_TASK_KEYS.RENEWAL_EXPIRE_VOID}`,
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.TASK_ID]: 'task_fail_1',
      },
      payload: { orderId: 'ord_fail' },
    });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({
      error: 'ASYNC_TASK_EXECUTION_FAILED',
      message: 'VOID_FAILED',
      taskId: 'task_fail_1',
    });
    expect(completeTaskMock).toHaveBeenCalledWith('task_fail_1', 'EXHAUSTED', {
      error: 'VOID_FAILED',
    });
  });
});
