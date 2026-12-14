/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { SseManager } from '@topeetop/sse-core';
import {
  WorkerStaffRoleInvalidationAdapter,
  type WorkerRoleInvalidationSink,
} from '../../src/adapters/staffRoleInvalidation.adapter.js';

describe('WorkerStaffRoleInvalidationAdapter', () => {
  let sink: jest.Mocked<WorkerRoleInvalidationSink>;
  let logger: { warn: jest.Mock };
  let adapter: WorkerStaffRoleInvalidationAdapter;

  beforeEach(() => {
    sink = { createMessage: jest.fn() } as unknown as jest.Mocked<
      Pick<SseManager, 'createMessage'>
    >;
    logger = { warn: jest.fn() };
    adapter = new WorkerStaffRoleInvalidationAdapter({ sink, logger });
  });

  it('does nothing for an empty account list', async () => {
    await adapter.invalidateAccounts([]);
    expect(sink.createMessage).not.toHaveBeenCalled();
  });

  it('enqueues ROLE_CONTEXT_INVALIDATED for every account', async () => {
    await adapter.invalidateAccounts(['acc000000001', 'acc000000002']);

    expect(sink.createMessage).toHaveBeenCalledTimes(2);
    expect(sink.createMessage).toHaveBeenNthCalledWith(1, {
      userId: 'acc000000001',
      audience: 'user',
      eventType: 'ROLE_CONTEXT_INVALIDATED',
      entityId: 'system',
      payload: { reason: 'STAFF_ROLE_CHANGED', adminId: 'system' },
    });
    expect(sink.createMessage).toHaveBeenNthCalledWith(2, {
      userId: 'acc000000002',
      audience: 'user',
      eventType: 'ROLE_CONTEXT_INVALIDATED',
      entityId: 'system',
      payload: { reason: 'STAFF_ROLE_CHANGED', adminId: 'system' },
    });
  });

  it('continues invalidating remaining accounts and logs a structured warning on failure', async () => {
    sink.createMessage
      .mockRejectedValueOnce(new Error('notification.messages insert failed'))
      .mockResolvedValueOnce(undefined);

    await adapter.invalidateAccounts(['acc000000001', 'acc000000002']);

    expect(sink.createMessage).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledWith({
      event: 'STAFF_ROLE_INVALIDATION_FAILED',
      source: 'dream-worker',
      accountId: 'acc000000001',
      reason: 'STAFF_ROLE_CHANGED',
      error: 'notification.messages insert failed',
    });
  });
});
