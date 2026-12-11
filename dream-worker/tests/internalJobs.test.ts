/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import { TASK_RELAY_HEADER_KEYS } from '@topeetop/dream-core';
import type { GenericResponse } from '@topeetop/task-relay-client';
import { createWorkerApp } from '../src/app.js';
import {
  createJobRegistry,
  type TaskRelaySyncPort,
} from '../src/scheduler.js';

const TEST_SECRET = 'task-relay-test-secret-001';

describe('dream-worker internal TaskRelay jobs HTTP executor', () => {
  let appsToClose: FastifyInstance[] = [];

  afterEach(async () => {
    for (const app of appsToClose) {
      await app.close();
    }
    appsToClose = [];
    jest.restoreAllMocks();
  });

  it('GET /health returns 200 UP', async () => {
    const app = await createWorkerApp({ inboundSecret: TEST_SECRET });
    appsToClose.push(app);

    const res = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(res.statusCode).toBe(200);
    const body = res.json<{ service: string; status: string; timestamp: string }>();
    expect(body.service).toBe('dream-worker');
    expect(body.status).toBe('UP');
    expect(typeof body.timestamp).toBe('string');
  });

  it('rejects missing or invalid x-task-relay-token with 401', async () => {
    const app = await createWorkerApp({ inboundSecret: TEST_SECRET });
    appsToClose.push(app);

    const missingRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/notification-signal-cleanup',
    });
    expect(missingRes.statusCode).toBe(401);
    expect(missingRes.json()).toEqual({ error: 'UNAUTHORIZED_TASK_RELAY_TOKEN' });

    const invalidRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/notification-signal-cleanup',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: 'wrong-secret',
      },
    });
    expect(invalidRes.statusCode).toBe(401);
    expect(invalidRes.json()).toEqual({ error: 'UNAUTHORIZED_TASK_RELAY_TOKEN' });
  });

  it('returns 404 for unknown jobKey and 400 INVALID_SCHEDULED_TIME for bad scheduled header', async () => {
    const app = await createWorkerApp({ inboundSecret: TEST_SECRET });
    appsToClose.push(app);

    const unknownRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/non-existent-job',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
      },
    });
    expect(unknownRes.statusCode).toBe(404);
    expect(unknownRes.json()).toEqual({
      error: 'UNKNOWN_CRON_JOB',
      jobKey: 'non-existent-job',
    });

    const badTimeRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/notification-signal-cleanup',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.SCHEDULED_TIME]: 'not-a-valid-date',
      },
    });
    expect(badTimeRes.statusCode).toBe(400);
    expect(badTimeRes.json()).toMatchObject({
      error: 'INVALID_SCHEDULED_TIME',
    });
  });

  it('executes custom sync jobs with 200 OK and forwards scheduledAt', async () => {
    const cleanupHandler = jest.fn(async () => ({ deleted: 5 }));
    const trialHandler = jest.fn(async (ctx) => ({
      scheduledAt: ctx?.scheduledAt.toISOString() ?? null,
    }));

    const registry = createJobRegistry();
    registry.register({
      jobKey: 'custom-sync-cleanup',
      expression: '0 3 * * *',
      executionMode: 'sync',
      handler: cleanupHandler,
    });
    registry.register({
      jobKey: 'custom-sync-trial',
      expression: '30 2 * * *',
      executionMode: 'sync',
      handler: trialHandler,
    });

    const app = await createWorkerApp({
      registry,
      inboundSecret: TEST_SECRET,
    });
    appsToClose.push(app);

    const cleanupRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/custom-sync-cleanup',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.SCHEDULED_TIME]: '2026-12-01T03:00:00+08:00',
      },
    });
    expect(cleanupRes.statusCode).toBe(200);
    expect(cleanupRes.json()).toMatchObject({
      ok: true,
      jobKey: 'custom-sync-cleanup',
      executionMode: 'sync',
      result: { deleted: 5 },
    });

    const trialRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/custom-sync-trial',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.SCHEDULED_TIME]: '2026-12-01T02:30:00+08:00',
      },
    });
    expect(trialRes.statusCode).toBe(200);
    expect(trialHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        scheduledAt: new Date('2026-12-01T02:30:00+08:00'),
      })
    );
  });

  it('returns 500 when a sync job throws an error so TaskRelay can retry', async () => {
    const registry = createJobRegistry();
    registry.register({
      jobKey: 'custom-sync-failing',
      expression: '30 2 * * *',
      executionMode: 'sync',
      handler: async () => {
        throw new Error('DB_TEMP_UNAVAILABLE');
      },
    });

    const app = await createWorkerApp({
      registry,
      inboundSecret: TEST_SECRET,
    });
    appsToClose.push(app);

    const res = await app.inject({
      method: 'POST',
      url: '/internal/jobs/custom-sync-failing',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
      },
    });

    expect(res.statusCode).toBe(500);
  });

  it('awaits async_callback execution and completeTask before replying 200 or 500', async () => {
    const registry = createJobRegistry();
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

    registry.register({
      jobKey: 'weekly-settlement-success',
      expression: '0 3 * * 1',
      executionMode: 'async_callback',
      handler: async (ctx) => ({
        settledAt: ctx?.scheduledAt.toISOString() ?? null,
      }),
    });

    registry.register({
      jobKey: 'weekly-settlement-fail',
      expression: '30 3 * * 1',
      executionMode: 'async_callback',
      handler: async () => {
        throw new Error('SETTLEMENT_BATCH_FAILED');
      },
    });

    const app = await createWorkerApp({
      registry,
      inboundSecret: TEST_SECRET,
      relayClient: mockRelay,
    });
    appsToClose.push(app);

    // Missing x-relay-task-id -> 400
    const missingTaskIdRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/weekly-settlement-success',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
      },
    });
    expect(missingTaskIdRes.statusCode).toBe(400);
    expect(missingTaskIdRes.json()).toEqual({ error: 'MISSING_TASK_CALLBACK_CONTEXT' });

    // async_callback success -> awaits completeTask('SUCCESS', ...) before returning 200
    callbackCompletedBeforeReply = false;
    const successRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/weekly-settlement-success',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.TASK_ID]: 'task_async_ok',
        [TASK_RELAY_HEADER_KEYS.SCHEDULED_TIME]: '2026-12-07T03:00:00+08:00',
      },
    });
    expect(callbackCompletedBeforeReply).toBe(true);
    expect(successRes.statusCode).toBe(200);
    expect(successRes.json()).toMatchObject({
      ok: true,
      jobKey: 'weekly-settlement-success',
      executionMode: 'async_callback',
      taskId: 'task_async_ok',
      result: {
        settledAt: '2026-12-06T19:00:00.000Z',
      },
    });
    expect(completeTaskMock).toHaveBeenCalledWith('task_async_ok', 'SUCCESS', {
      settledAt: '2026-12-06T19:00:00.000Z',
    });

    // async_callback failure -> awaits completeTask('EXHAUSTED', { error }) before returning 500
    callbackCompletedBeforeReply = false;
    const failRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/weekly-settlement-fail',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.TASK_ID]: 'task_async_err',
      },
    });
    expect(callbackCompletedBeforeReply).toBe(true);
    expect(failRes.statusCode).toBe(500);
    expect(failRes.json()).toEqual({
      error: 'ASYNC_TASK_EXECUTION_FAILED',
      message: 'SETTLEMENT_BATCH_FAILED',
      taskId: 'task_async_err',
    });
    expect(completeTaskMock).toHaveBeenCalledTimes(2);
    expect(completeTaskMock).toHaveBeenCalledWith('task_async_err', 'EXHAUSTED', {
      error: 'SETTLEMENT_BATCH_FAILED',
    });

    // completeTask('SUCCESS') throws -> 500 TASK_CALLBACK_FAILED
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    completeTaskMock.mockRejectedValueOnce(new Error('RELAY_UNREACHABLE'));
    const cbFailRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/weekly-settlement-success',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.TASK_ID]: 'task_cb_err',
      },
    });
    expect(cbFailRes.statusCode).toBe(500);
    expect(cbFailRes.json()).toEqual({
      error: 'TASK_CALLBACK_FAILED',
      message: 'RELAY_UNREACHABLE',
      taskId: 'task_cb_err',
    });
    expect(errorSpy).toHaveBeenCalled();

    // Missing relayClient -> 400 MISSING_TASK_CALLBACK_CONTEXT
    const appNoRelay = await createWorkerApp({
      registry,
      inboundSecret: TEST_SECRET,
      relayClient: null,
    });
    appsToClose.push(appNoRelay);
    const missingRelayRes = await appNoRelay.inject({
      method: 'POST',
      url: '/internal/jobs/weekly-settlement-success',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.TASK_ID]: 'task_no_relay',
      },
    });
    expect(missingRelayRes.statusCode).toBe(400);
    expect(missingRelayRes.json()).toEqual({ error: 'MISSING_TASK_CALLBACK_CONTEXT' });
  });
});
