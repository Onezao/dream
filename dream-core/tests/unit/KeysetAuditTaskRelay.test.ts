/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  AuditHelper,
  formatUtc8Date,
  KeysetSyncHelper,
  MAX_TASK_RELAY_PAYLOAD_BYTES,
  TASK_RELAY_HEADER_KEYS,
  TaskRelayDispatcher,
} from '../../src/modules/shared/index.js';

describe('KeysetSyncHelper, AuditHelper & TaskRelayDispatcher (Unit Tests)', () => {
  describe('KeysetSyncHelper.sliceKeysetPage', () => {
    it('should slice rowsPlusOne when hasMore is true and return nextCursor', () => {
      const rows = [
        { id: 'id1', updatedAt: '2026-12-01T00:00:01Z' },
        { id: 'id2', updatedAt: '2026-12-01T00:00:02Z' },
        { id: 'id3', updatedAt: '2026-12-01T00:00:03Z' },
      ];

      const page = KeysetSyncHelper.sliceKeysetPage(
        rows,
        2,
        (item) => ({ ts: item.updatedAt, id: item.id }),
        () => new Date('2026-12-01T01:00:00Z')
      );

      expect(page).toEqual({
        items: [rows[0], rows[1]],
        nextCursor: { ts: '2026-12-01T00:00:02Z', id: 'id2' },
        hasMore: true,
        serverTime: '2026-12-01T01:00:00.000Z',
      });
    });

    it('should return hasMore=false and nextCursor=null when rows fit within limit', () => {
      const rows = [{ id: 'id1', updatedAt: '2026-12-01T00:00:01Z' }];

      const page = KeysetSyncHelper.sliceKeysetPage(
        rows,
        10,
        (item) => ({ ts: item.updatedAt, id: item.id }),
        () => new Date('2026-12-01T01:00:00Z')
      );

      expect(page).toEqual({
        items: rows,
        nextCursor: null,
        hasMore: false,
        serverTime: '2026-12-01T01:00:00.000Z',
      });
    });
  });

  describe('AuditHelper.computeFieldDiff', () => {
    it('should return only changed fields and redact sensitive keys', () => {
      const diff = AuditHelper.computeFieldDiff(
        {
          displayName: 'Alice',
          configKey: 'parent_leave_cutoff_hours',
          password: 'old-password',
          accessToken: 'old-token',
          secret: 'old-secret',
          key: 'old-key',
          authorization: 'Bearer old',
          cookie: 'sid=1',
          credential: 'cred-1',
          unchangedArr: [1, 2],
        },
        {
          displayName: 'Alice',
          configKey: 'parent_reschedule_cutoff_hours',
          password: 'new-password',
          accessToken: 'new-token',
          secret: 'new-secret',
          key: 'new-key',
          authorization: 'Bearer new',
          cookie: 'sid=2',
          credential: 'cred-2',
          unchangedArr: [1, 2],
          addedField: 'hello',
        }
      );

      expect(diff.beforeState).toEqual({
        configKey: 'parent_leave_cutoff_hours',
        password: '[REDACTED]',
        accessToken: '[REDACTED]',
        secret: '[REDACTED]',
        key: '[REDACTED]',
        authorization: '[REDACTED]',
        cookie: '[REDACTED]',
        credential: '[REDACTED]',
      });
      expect(diff.afterState).toEqual({
        configKey: 'parent_reschedule_cutoff_hours',
        password: '[REDACTED]',
        accessToken: '[REDACTED]',
        secret: '[REDACTED]',
        key: '[REDACTED]',
        authorization: '[REDACTED]',
        cookie: '[REDACTED]',
        credential: '[REDACTED]',
        addedField: 'hello',
      });
    });
  });

  describe('TaskRelayDispatcher', () => {
    it('should build Base64 httpRequest with trace and idempotency headers', () => {
      const req = TaskRelayDispatcher.buildHttpRequest({
        url: 'https://worker.topee.top/internal/tasks/weekly-settlement',
        payload: { cycleIndex: 3, dryRun: false },
        idempotencyKey: 'settle-cycle-3',
        traceId: 'trace-123',
        authToken: 'relay-secret',
      });

      expect(req.httpMethod).toBe('POST');
      expect(req.url).toBe('https://worker.topee.top/internal/tasks/weekly-settlement');
      expect(req.headers['x-trace-id']).toBe('trace-123');
      expect(req.headers['x-idempotency-key']).toBe('settle-cycle-3');
      expect(req.headers['x-task-relay-token']).toBe('relay-secret');
      expect(JSON.parse(Buffer.from(req.body, 'base64').toString('utf8'))).toEqual({
        cycleIndex: 3,
        dryRun: false,
      });
    });

    it('should reject payloads whose Base64 encoding exceeds 200KB', () => {
      const oversizedPayload = { blob: 'A'.repeat(MAX_TASK_RELAY_PAYLOAD_BYTES) };
      expect(() =>
        TaskRelayDispatcher.buildHttpRequest({
          url: 'https://worker.topee.top/internal/tasks/test',
          payload: oversizedPayload,
          idempotencyKey: 'idem-1',
          traceId: 'trace-1',
        })
      ).toThrow();

      try {
        TaskRelayDispatcher.buildHttpRequest({
          url: 'https://worker.topee.top/internal/tasks/test',
          payload: oversizedPayload,
          idempotencyKey: 'idem-1',
          traceId: 'trace-1',
        });
      } catch (err) {
        expect(err).toMatchObject({
          statusCode: 400,
          errorCode: 'TASK_PAYLOAD_TOO_LARGE',
        });
      }
    });

    it('should verify TaskRelay signature using timingSafeEqual', () => {
      expect(TaskRelayDispatcher.verifyTaskRelaySignature('secret-abc', 'secret-abc')).toBe(true);
      expect(TaskRelayDispatcher.verifyTaskRelaySignature('secret-abd', 'secret-abc')).toBe(false);
      expect(TaskRelayDispatcher.verifyTaskRelaySignature('short', 'secret-abc')).toBe(false);
      expect(TaskRelayDispatcher.verifyTaskRelaySignature(undefined, 'secret-abc')).toBe(false);
    });

    it('should export standard lowercase TASK_RELAY_HEADER_KEYS', () => {
      expect(TASK_RELAY_HEADER_KEYS).toEqual({
        TOKEN: 'x-task-relay-token',
        TASK_ID: 'x-relay-task-id',
        CRON_NAME: 'x-relay-cron-name',
        SCHEDULED_TIME: 'x-relay-scheduled-time',
        TRACE_ID: 'x-trace-id',
        IDEMPOTENCY_KEY: 'x-idempotency-key',
      });
    });

    describe('parseInboundCronHeaders', () => {
      it('should parse valid x-relay-scheduled-time and standard headers', () => {
        const meta = TaskRelayDispatcher.parseInboundCronHeaders({
          'x-relay-scheduled-time': '2026-12-01T02:00:00.000Z',
          'x-relay-task-id': 'task-001',
          'x-relay-cron-name': 'dream:daily-close-lessons',
          'x-trace-id': 'trace-cron-1',
          'x-idempotency-key': 'idem-cron-1',
        });

        expect(meta.hasScheduledTimeHeader).toBe(true);
        expect(meta.scheduledAt.toISOString()).toBe('2026-12-01T02:00:00.000Z');
        expect(meta.taskId).toBe('task-001');
        expect(meta.cronName).toBe('dream:daily-close-lessons');
        expect(meta.traceId).toBe('trace-cron-1');
        expect(meta.idempotencyKey).toBe('idem-cron-1');
      });

      it('should fall back to fallbackNow when x-relay-scheduled-time is omitted or blank', () => {
        const fallback = new Date('2026-12-01T08:30:00.000Z');
        const meta = TaskRelayDispatcher.parseInboundCronHeaders(
          {
            'x-relay-scheduled-time': '   ',
            'x-relay-task-id': undefined,
          },
          fallback
        );

        expect(meta.hasScheduledTimeHeader).toBe(false);
        expect(meta.scheduledAt).toBe(fallback);
        expect(meta.taskId).toBeNull();
        expect(meta.cronName).toBeNull();
        expect(meta.traceId).toBeNull();
        expect(meta.idempotencyKey).toBeNull();
      });

      it('should handle array headers and case-insensitive header keys', () => {
        const meta = TaskRelayDispatcher.parseInboundCronHeaders({
          'X-Relay-Scheduled-Time': ['2026-12-01T10:00:00+08:00', '2026-12-01T11:00:00+08:00'],
          'X-Relay-Task-Id': ['  task-arr-1  '],
          'X-Relay-Cron-Name': ['dream:weekly-settlement'],
          'X-Trace-Id': ['trace-arr'],
          'X-Idempotency-Key': ['idem-arr'],
        });

        expect(meta.hasScheduledTimeHeader).toBe(true);
        expect(meta.scheduledAt.toISOString()).toBe('2026-12-01T02:00:00.000Z');
        expect(meta.taskId).toBe('task-arr-1');
        expect(meta.cronName).toBe('dream:weekly-settlement');
        expect(meta.traceId).toBe('trace-arr');
        expect(meta.idempotencyKey).toBe('idem-arr');
      });

      it('should throw 400 INVALID_SCHEDULED_TIME when x-relay-scheduled-time is invalid', () => {
        expect(() =>
          TaskRelayDispatcher.parseInboundCronHeaders({
            'x-relay-scheduled-time': 'not-a-valid-timestamp',
          })
        ).toThrow();

        try {
          TaskRelayDispatcher.parseInboundCronHeaders({
            'x-relay-scheduled-time': 'not-a-valid-timestamp',
          });
        } catch (err) {
          expect(err).toMatchObject({
            statusCode: 400,
            errorCode: 'INVALID_SCHEDULED_TIME',
          });
        }
      });
    });

    describe('formatUtc8Date', () => {
      it('should format dates deterministically in UTC+8 across UTC midnight boundaries', () => {
        expect(formatUtc8Date(new Date('2026-11-30T15:59:59.999Z'))).toBe('2026-11-30');
        expect(formatUtc8Date(new Date('2026-11-30T16:05:00.000Z'))).toBe('2026-12-01');
        expect(formatUtc8Date(new Date('2026-12-01T15:59:59.000Z'))).toBe('2026-12-01');
        expect(formatUtc8Date(new Date('2026-12-01T16:00:00.000Z'))).toBe('2026-12-02');
      });
    });

    describe('buildCronScheduleEnvelope', () => {
      it('should build a valid 5-field cron schedule envelope with Base64 payload and auth token', () => {
        const envelope = TaskRelayDispatcher.buildCronScheduleEnvelope({
          name: 'dream:daily-close-lessons',
          cronExpression: '5 0 * * *',
          queue: 'dream-cron',
          url: 'https://worker.topee.top/internal/cron/daily-close',
          authToken: 'cron-secret-token',
          payload: { job: 'daily-close', dryRun: false },
        });

        expect(envelope).toEqual({
          name: 'dream:daily-close-lessons',
          cronExpression: '5 0 * * *',
          timezone: 'Asia/Shanghai',
          queue: 'dream-cron',
          enabled: true,
          misfirePolicy: 'RUN_ONCE',
          httpRequest: {
            url: 'https://worker.topee.top/internal/cron/daily-close',
            httpMethod: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-task-relay-token': 'cron-secret-token',
            },
            body: expect.any(String),
          },
        });

        expect(
          JSON.parse(Buffer.from(envelope.httpRequest.body, 'base64').toString('utf8'))
        ).toEqual({
          job: 'daily-close',
          dryRun: false,
        });
      });

      it('should use default payload, timezone, enabled, and misfirePolicy when omitted', () => {
        const envelope = TaskRelayDispatcher.buildCronScheduleEnvelope({
          name: 'dream:hourly-check',
          cronExpression: '0 * * * *',
          queue: 'dream-cron',
          url: 'https://worker.topee.top/internal/cron/hourly-check',
        });

        expect(envelope.timezone).toBe('Asia/Shanghai');
        expect(envelope.enabled).toBe(true);
        expect(envelope.misfirePolicy).toBe('RUN_ONCE');
        expect(envelope.httpRequest.headers['x-task-relay-token']).toBeUndefined();
        expect(
          JSON.parse(Buffer.from(envelope.httpRequest.body, 'base64').toString('utf8'))
        ).toEqual({ source: 'cron' });
      });

      it('should reject 6-field cron expression with 400 INVALID_CRON_EXPRESSION', () => {
        try {
          TaskRelayDispatcher.buildCronScheduleEnvelope({
            name: 'dream:bad-cron',
            cronExpression: '0 5 0 * * *',
            queue: 'dream-cron',
            url: 'https://worker.topee.top/internal/cron/bad',
          });
          throw new Error('Expected buildCronScheduleEnvelope to throw');
        } catch (err) {
          expect(err).toMatchObject({
            statusCode: 400,
            errorCode: 'INVALID_CRON_EXPRESSION',
          });
        }
      });

      it('should reject payloads exceeding 200KB with 400 TASK_PAYLOAD_TOO_LARGE', () => {
        const oversizedPayload = { blob: 'A'.repeat(MAX_TASK_RELAY_PAYLOAD_BYTES) };
        try {
          TaskRelayDispatcher.buildCronScheduleEnvelope({
            name: 'dream:oversized-cron',
            cronExpression: '0 2 * * *',
            queue: 'dream-cron',
            url: 'https://worker.topee.top/internal/cron/oversized',
            payload: oversizedPayload,
          });
          throw new Error('Expected buildCronScheduleEnvelope to throw');
        } catch (err) {
          expect(err).toMatchObject({
            statusCode: 400,
            errorCode: 'TASK_PAYLOAD_TOO_LARGE',
          });
        }
      });
    });
  });
});
