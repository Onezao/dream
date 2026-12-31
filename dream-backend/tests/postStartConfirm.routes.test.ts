/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  IdentityContextService,
  LeaveAndRescheduleService,
  SchedulingEngineService,
  SubstitutionService,
  type RoleResolutionSnapshot,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import {
  resetIdentityContextService,
  setActiveAccountLookup,
  resetActiveAccountLookup,
} from '../src/middlewares/auth.middleware.js';

const monitorSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_mon_0001',
  primaryRole: 'monitor',
  effectiveRoles: ['monitor'],
  adminAccount: null,
  monitorProfile: { id: 'mon_00000001', displayName: 'Monitor Alpha', status: 'ACTIVE' },
  teacherProfile: null,
};

function createMockIdentityService(snapshot: RoleResolutionSnapshot): IdentityContextService {
  const service = new IdentityContextService();
  jest.spyOn(service, 'resolveRolesFromCache').mockResolvedValue(snapshot);
  return service;
}

describe('Post-start confirmation route schemas & 409 serialization', () => {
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

  it('accepts confirmPostStart optional boolean and serializes 409 details', async () => {
    const leaveService = new LeaveAndRescheduleService();
    jest.spyOn(leaveService, 'submitOneOnOneLeave').mockRejectedValue(
      new ApiError(
        'Lesson has already started; confirmation is required before proceeding',
        409,
        'POST_START_CONFIRM_REQUIRED',
        { minutesSinceStart: 18, timeslotIds: ['ts-00000001'] }
      )
    );

    const subService = new SubstitutionService();
    const assignSpy = jest.spyOn(subService, 'assignTicket').mockResolvedValue({
      ticketId: 'tkt-00000001',
      timeslotId: 'ts-00000001',
      substituteTeacherId: 'tch-00000002',
      isCrossGroupRescue: false,
    });
    const revokeSpy = jest.spyOn(subService, 'revokeSubstitution').mockResolvedValue({
      ticketId: 'tkt-00000001',
      timeslotId: 'ts-00000001',
      resultingTicketStatus: 'CANCELLED',
      resultingLeaveState: 'NONE',
    });

    const schedService = new SchedulingEngineService();
    const unschedSpy = jest.spyOn(schedService, 'unscheduleTimeslot').mockResolvedValue({
      id: 'ts-00000001',
      status: 'UNSCHEDULED',
    } as never);

    app = await buildApp({
      skipDbInit: true,
      enableCompression: false,
      identityService: createMockIdentityService(monitorSnapshot),
      leaveAndRescheduleService: leaveService,
      substitutionService: subService,
      schedulingEngineService: schedService,
    });

    const headers = {
      authorization: 'Bearer mock-monitor-token',
      'x-account-id': monitorSnapshot.accountId,
      'x-roles': 'monitor',
    };

    // 1. 1v1-leave returns 409 POST_START_CONFIRM_REQUIRED with details
    const leaveRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/attendance/1v1-leave',
      headers,
      payload: { timeslotIds: ['ts-00000001'], confirmPostStart: false },
    });
    expect(leaveRes.statusCode).toBe(409);
    expect(leaveRes.json()).toMatchObject({
      code: 'POST_START_CONFIRM_REQUIRED',
      details: { minutesSinceStart: 18, timeslotIds: ['ts-00000001'] },
    });

    // 2. assign ticket forwards confirmPostStart: true
    const assignRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/substitution/tickets/tkt-00000001/assign',
      headers,
      payload: { subTeacherId: 'tch-00000002', confirmPostStart: true },
    });
    expect(assignRes.statusCode).toBe(200);
    expect(assignSpy).toHaveBeenCalledWith(
      expect.objectContaining({ ticketId: 'tkt-00000001', confirmPostStart: true }),
      expect.anything()
    );

    // 3. revoke ticket forwards confirmPostStart: true
    const revokeRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/substitution/tickets/tkt-00000001/revoke',
      headers,
      payload: { reason: 'mistake', confirmPostStart: true },
    });
    expect(revokeRes.statusCode).toBe(200);
    expect(revokeSpy).toHaveBeenCalledWith(
      expect.objectContaining({ ticketId: 'tkt-00000001', confirmPostStart: true }),
      expect.anything()
    );

    // 4. unschedule forwards confirmPostStart: true AND accepts empty body
    const unschedRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/scheduling/timeslots/ts-00000001/unschedule',
      headers,
      payload: { confirmPostStart: true },
    });
    expect(unschedRes.statusCode).toBe(200);
    expect(unschedSpy).toHaveBeenCalledWith(
      'ts-00000001',
      expect.anything(),
      { confirmPostStart: true }
    );

    const unschedEmptyRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/scheduling/timeslots/ts-00000001/unschedule',
      headers,
    });
    expect(unschedEmptyRes.statusCode).toBe(200);
    expect(unschedSpy).toHaveBeenCalledWith(
      'ts-00000001',
      expect.anything(),
      { confirmPostStart: undefined }
    );

    // 5. Rejects non-boolean confirmPostStart
    const invalidRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/scheduling/timeslots/ts-00000001/unschedule',
      headers,
      payload: { confirmPostStart: 'yes' },
    });
    expect(invalidRes.statusCode).toBe(400);
  });
});
