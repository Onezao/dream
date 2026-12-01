/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  AuditHelper,
  KeysetSyncHelper,
  MAX_TASK_RELAY_PAYLOAD_BYTES,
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
  });
});
