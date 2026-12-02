/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import type { GroupClassRecord } from '@topeetop/dream-core';
import { TASK_RELAY_HEADER_KEYS } from '@topeetop/dream-core';
import type { GenericResponse } from '@topeetop/task-relay-client';
import { createWorkerApp } from '../src/app.js';
import {
  createJobRegistry,
  type TaskRelaySyncPort,
} from '../src/scheduler.js';
import type { NotificationCleanupPort } from '../src/jobs/notificationCleanup.job.js';
import type { TrialExpiryPort } from '../src/jobs/trialExpiry.job.js';
import type { StaffLifecyclePort } from '../src/jobs/staffLifecycle.job.js';
import type { UnassignedClassRemindPort } from '../src/jobs/dailyUnassignedClassRemind.job.js';
import { createSendNotificationEmailHandler } from '../src/jobs/sendNotificationEmail.job.js';

const TEST_SECRET = 'task-relay-test-secret-001';

function createDeferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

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

  it('executes all 4 default sync jobs with 200 OK and forwards scheduledAt', async () => {
    const mockNotificationManager: NotificationCleanupPort = {
      cleanup: jest.fn(async () => ({ deleted: 5 })),
    };
    const mockLifecycleService: TrialExpiryPort = {
      runDailyTrialExpiryBatch: jest.fn(async () => ({ archivedCount: 3 })),
    };
    const mockTeacherService: StaffLifecyclePort = {
      runDailyResignationAndPriceBatch: jest.fn(async () => ({
        appliedSchedulesCount: 2,
        resignedTeachersCount: 1,
      })),
    };
    const mockClassService: UnassignedClassRemindPort = {
      findUnassignedClassesForRemind: jest.fn(async () => [] as GroupClassRecord[]),
    };

    const registry = createJobRegistry({
      notificationManager: mockNotificationManager,
      studentLifecycleService: mockLifecycleService,
      teacherService: mockTeacherService,
      classService: mockClassService,
    });

    const app = await createWorkerApp({
      registry,
      inboundSecret: TEST_SECRET,
    });
    appsToClose.push(app);

    const cleanupRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/notification-signal-cleanup',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.SCHEDULED_TIME]: '2026-12-01T03:00:00+08:00',
      },
    });
    expect(cleanupRes.statusCode).toBe(200);
    expect(cleanupRes.json()).toMatchObject({
      ok: true,
      jobKey: 'notification-signal-cleanup',
      executionMode: 'sync',
      result: { deleted: 5 },
    });

    const trialRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/trial-student-expiry',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.SCHEDULED_TIME]: '2026-12-01T02:30:00+08:00',
      },
    });
    expect(trialRes.statusCode).toBe(200);
    expect(mockLifecycleService.runDailyTrialExpiryBatch).toHaveBeenCalledWith(
      new Date('2026-12-01T02:30:00+08:00')
    );

    const staffRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/staff-resignation-and-price-batch',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.SCHEDULED_TIME]: '2026-11-30T16:05:00.000Z',
      },
    });
    expect(staffRes.statusCode).toBe(200);
    expect(mockTeacherService.runDailyResignationAndPriceBatch).toHaveBeenCalledWith('2026-12-01');

    const remindRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/daily-unassigned-class-remind',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.SCHEDULED_TIME]: '2026-12-01T09:00:00+08:00',
      },
    });
    expect(remindRes.statusCode).toBe(200);
    expect(mockClassService.findUnassignedClassesForRemind).toHaveBeenCalledWith(
      new Date('2026-12-01T09:00:00+08:00')
    );
  });

  it('returns 500 when a sync job throws an error so TaskRelay can retry', async () => {
    const failingService: TrialExpiryPort = {
      runDailyTrialExpiryBatch: jest.fn(async () => {
        throw new Error('DB_TEMP_UNAVAILABLE');
      }),
    };
    const registry = createJobRegistry({
      studentLifecycleService: failingService,
    });

    const app = await createWorkerApp({
      registry,
      inboundSecret: TEST_SECRET,
    });
    appsToClose.push(app);

    const res = await app.inject({
      method: 'POST',
      url: '/internal/jobs/trial-student-expiry',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
      },
    });

    expect(res.statusCode).toBe(500);
  });

  it('handles async_callback validation, 202 SUCCESS callback, and 202 FAILURE callback', async () => {
    const registry = createJobRegistry();
    const callbackDoneSuccess = createDeferred();
    const callbackDoneFailure = createDeferred();
    let completeCallCount = 0;

    const completeTaskMock = jest.fn<
      Promise<GenericResponse>,
      [string, string?, unknown?]
    >(async (_taskId, finalStatus) => {
      completeCallCount += 1;
      if (finalStatus === 'SUCCESS') {
        callbackDoneSuccess.resolve();
      } else if (finalStatus === 'FAILURE') {
        callbackDoneFailure.resolve();
      }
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

    // async_callback success -> immediate 202 + completeTask('SUCCESS', ...)
    const successRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/weekly-settlement-success',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.TASK_ID]: 'task_async_ok',
        [TASK_RELAY_HEADER_KEYS.SCHEDULED_TIME]: '2026-12-07T03:00:00+08:00',
      },
    });
    expect(successRes.statusCode).toBe(202);
    expect(successRes.json()).toMatchObject({
      ok: true,
      accepted: true,
      jobKey: 'weekly-settlement-success',
      taskId: 'task_async_ok',
    });

    await callbackDoneSuccess.promise;
    expect(completeTaskMock).toHaveBeenCalledWith('task_async_ok', 'SUCCESS', {
      settledAt: '2026-12-06T19:00:00.000Z',
    });

    // async_callback failure -> immediate 202 + completeTask('FAILURE', { error })
    const failRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/weekly-settlement-fail',
      headers: {
        [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET,
        [TASK_RELAY_HEADER_KEYS.TASK_ID]: 'task_async_err',
      },
    });
    expect(failRes.statusCode).toBe(202);
    expect(failRes.json()).toMatchObject({
      ok: true,
      accepted: true,
      jobKey: 'weekly-settlement-fail',
      taskId: 'task_async_err',
    });

    await callbackDoneFailure.promise;
    expect(completeCallCount).toBe(2);
    expect(completeTaskMock).toHaveBeenCalledWith('task_async_err', 'FAILURE', {
      error: 'SETTLEMENT_BATCH_FAILED',
    });
  });

  it('POST /internal/jobs/send-notification-email authenticates token, validates body, and sends bilingual email', async () => {
    const sendEmailMock = jest.fn<Promise<{ messageId: string }>, [string, string, string, string?]>(
      async () => ({ messageId: 'msg_1' })
    );
    const handler = createSendNotificationEmailHandler({
      notificationMapper: {
        findById: jest.fn(async () => ({
          id: 'notif0000001',
          recipientAccountId: 'acc_teacher1',
          businessView: 'TEACHER' as const,
          controlledTag: 'LESSON_CHANGE' as const,
          cardSurface: 'URGENT_RED' as const,
          readStatus: 'UNREAD' as const,
          titleZh: '3 小时内代课变更',
          titleEn: 'Substitute change within 3 hours',
          summaryZh: '今日 18:00',
          summaryEn: 'Today 18:00',
          bodyZh: '今日 18:00 代课变更。',
          bodyEn: 'Substitute changed for today at 18:00.',
          actionLabelZh: null,
          actionLabelEn: null,
          actionTargetRoute: '/calendar',
          targetEntityType: 'TIMESLOT',
          targetEntityId: 'ts0000000001',
          dedupKey: null,
          contentHash: 'a'.repeat(64),
          sendEmail: true,
          emailSubjectZh: '紧急代课变更',
          emailSubjectEn: 'Urgent Substitute Change',
          dispatchState: 'PENDING_DISPATCH' as const,
          dispatchedAt: null,
          readStateUpdatedAt: null,
          createdAt: new Date('2026-12-01T10:00:00.000Z'),
        })),
      },
      authAccountPort: {
        findByIds: jest.fn(
          async () =>
            new Map([
              [
                'acc_teacher1',
                {
                  id: 'acc_teacher1',
                  email: 'david@example.com',
                  nickname: null,
                  emailConfirmedAt: new Date('2026-11-01T00:00:00.000Z'),
                  bannedUntil: null,
                  lockedUntil: null,
                  deletedAt: null,
                  accountStatus: 'ACTIVE' as const,
                },
              ],
            ])
        ),
      },
      emailSender: {
        sendEmail: sendEmailMock,
      },
    });

    const app = await createWorkerApp({
      inboundSecret: TEST_SECRET,
      sendNotificationEmailHandler: handler,
    });
    appsToClose.push(app);

    const unauthRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/send-notification-email',
      payload: { notificationId: 'notif0000001' },
    });
    expect(unauthRes.statusCode).toBe(401);

    const invalidRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/send-notification-email',
      headers: { [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET },
      payload: {},
    });
    expect(invalidRes.statusCode).toBe(400);

    const okRes = await app.inject({
      method: 'POST',
      url: '/internal/jobs/send-notification-email',
      headers: { [TASK_RELAY_HEADER_KEYS.TOKEN]: TEST_SECRET },
      payload: { notificationId: 'notif0000001', recipientAccountId: 'acc_teacher1' },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toEqual({
      ok: true,
      jobKey: 'send-notification-email',
      result: { sent: true, notificationId: 'notif0000001' },
    });
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const [to, subject, html, text] = sendEmailMock.mock.calls[0];
    expect(to).toBe('david@example.com');
    expect(subject).toBe('Urgent Substitute Change');
    expect(text).toBeDefined();
    expect(text!.indexOf('Substitute changed')).toBeLessThan(text!.indexOf('代课变更'));
    expect(html).not.toContain('<table');
  });
});
