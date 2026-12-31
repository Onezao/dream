/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  IdentityContextService,
  SchedulingEngineService,
  type RoleResolutionSnapshot,
} from '@topeetop/dream-core';
import { buildApp } from '../../src/app.js';
import { resetConfigCache } from '../../src/config/env.config.js';
import {
  resetIdentityContextService,
  setActiveAccountLookup,
  resetActiveAccountLookup,
} from '../../src/middlewares/auth.middleware.js';

const monitorSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_mon_0001',
  primaryRole: 'monitor',
  effectiveRoles: ['monitor'],
  adminAccount: null,
  monitorProfile: { id: 'mon_00000001', displayName: 'Monitor Alpha', status: 'ACTIVE' },
  teacherProfile: null,
};

const parentSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_par_0001',
  primaryRole: 'parent',
  effectiveRoles: ['parent'],
  adminAccount: null,
  monitorProfile: null,
  teacherProfile: null,
};

function createMockIdentityService(snapshot: RoleResolutionSnapshot): IdentityContextService {
  const service = new IdentityContextService();
  jest.spyOn(service, 'resolveRolesFromCache').mockResolvedValue(snapshot);
  return service;
}

describe('POST /api/dream/v1/scheduling/batches/:batchId/undo', () => {
  let app: FastifyInstance | null = null;

  beforeEach(() => {
    resetConfigCache();
    resetIdentityContextService();
    setActiveAccountLookup(async (id) => ({
      id,
      email: `${id}@topee.top`,
      nickname: null,
      emailConfirmedAt: new Date('2026-01-01T00:00:00.000Z'),
      bannedUntil: null,
      lockedUntil: null,
      deletedAt: null,
      accountStatus: 'ACTIVE',
    }));
  });

  afterEach(async () => {
    resetActiveAccountLookup();
    if (app) {
      await app.close();
      app = null;
    }
    jest.restoreAllMocks();
  });

  it('forwards batchId, confirmation flags, and authenticated actor to undoSchedulingBatch', async () => {
    const schedService = new SchedulingEngineService();
    const undoSpy = jest.spyOn(schedService, 'undoSchedulingBatch').mockResolvedValue({
      batchId: 'bat_00000001',
      undoneCount: 4,
      skippedCount: 0,
      skipped: [],
      undoneTimeslotIds: ['ts_1', 'ts_2', 'ts_3', 'ts_4'],
      remainingUndoableCount: 0,
      poolReturnedCount: 4,
      holdRestored: false,
    } as never);

    app = await buildApp({
      skipDbInit: true,
      enableCompression: false,
      identityService: createMockIdentityService(monitorSnapshot),
      schedulingEngineService: schedService,
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/scheduling/batches/bat_00000001/undo',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': monitorSnapshot.accountId,
        'x-roles': 'monitor',
      },
      payload: { confirmUnder3h: true, confirmHoldNotRestored: false },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      batchId: 'bat_00000001',
      undoneCount: 4,
    });
    expect(undoSpy).toHaveBeenCalledWith(
      'bat_00000001',
      { confirmUnder3h: true, confirmHoldNotRestored: false },
      expect.objectContaining({
        accountId: 'acc_mon_0001',
        accountName: 'Monitor Alpha',
        role: 'MONITOR',
        monitorProfileId: 'mon_00000001',
      })
    );
  });

  it('serializes 409 confirmation errors and rejects parent role with 403', async () => {
    const schedService = new SchedulingEngineService();
    jest.spyOn(schedService, 'undoSchedulingBatch').mockRejectedValue(
      new ApiError('Confirmation required under 3h', 409, 'BATCH_UNDO_UNDER_3H_CONFIRM_REQUIRED', {
        under3hCount: 1,
      })
    );

    app = await buildApp({
      skipDbInit: true,
      enableCompression: false,
      identityService: createMockIdentityService(monitorSnapshot),
      schedulingEngineService: schedService,
    });

    const conflictRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/scheduling/batches/bat_00000001/undo',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': monitorSnapshot.accountId,
        'x-roles': 'monitor',
      },
      payload: {},
    });
    expect(conflictRes.statusCode).toBe(409);
    expect(conflictRes.json()).toMatchObject({
      code: 'BATCH_UNDO_UNDER_3H_CONFIRM_REQUIRED',
      details: { under3hCount: 1 },
    });

    await app.close();
    app = await buildApp({
      skipDbInit: true,
      enableCompression: false,
      identityService: createMockIdentityService(parentSnapshot),
      schedulingEngineService: schedService,
    });
    setActiveAccountLookup(async (id) => ({
      id,
      email: `${id}@topee.top`,
      nickname: null,
      emailConfirmedAt: new Date('2026-01-01T00:00:00.000Z'),
      bannedUntil: null,
      lockedUntil: null,
      deletedAt: null,
      accountStatus: 'ACTIVE',
    }));

    const forbiddenRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/scheduling/batches/bat_00000001/undo',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': parentSnapshot.accountId,
        'x-roles': 'parent',
      },
      payload: {},
    });
    expect(forbiddenRes.statusCode).toBe(403);
  });
});
