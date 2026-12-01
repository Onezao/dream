/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { FastifyInstance } from 'fastify';
import {
  IdentityContextService,
  type RoleResolutionSnapshot,
  type SystemConfigService,
  WorkspaceHomeService,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import { resetIdentityContextService } from '../src/middlewares/auth.middleware.js';

describe('M0 Workspace Shell Endpoints', () => {
  const originalEnv = { ...process.env };
  let app: FastifyInstance;

  const snapshotsByAccount = new Map<string, RoleResolutionSnapshot>([
    [
      'acc_parent_1',
      {
        accountId: 'acc_parent_1',
        primaryRole: 'parent',
        effectiveRoles: ['parent'],
        adminAccount: null,
        monitorProfile: null,
        teacherProfile: null,
      },
    ],
    [
      'acc_teacher1',
      {
        accountId: 'acc_teacher1',
        primaryRole: 'teacher',
        effectiveRoles: ['teacher'],
        adminAccount: null,
        monitorProfile: null,
        teacherProfile: { id: 'tch_00000001', displayName: 'Teacher One', status: 'ACTIVE' },
      },
    ],
    [
      'acc_monitor1',
      {
        accountId: 'acc_monitor1',
        primaryRole: 'monitor',
        effectiveRoles: ['monitor'],
        adminAccount: null,
        monitorProfile: { id: 'mon_00000001', displayName: 'Monitor One', status: 'ACTIVE' },
        teacherProfile: null,
      },
    ],
    [
      'acc_admin_01',
      {
        accountId: 'acc_admin_01',
        primaryRole: 'admin',
        effectiveRoles: ['admin'],
        adminAccount: { id: 'adm_00000001', displayName: 'Admin One', isPermanentPrimary: true },
        monitorProfile: null,
        teacherProfile: null,
      },
    ],
  ]);

  beforeAll(async () => {
    process.env.CONFIG_PATH = '/dev/null';
    process.env.DB_URL = 'postgresql://user:pass@localhost:5432/dream_test';
    process.env.SECRET_MASTER_KEY = 'unit-test-master-key-32-chars!!';
    resetConfigCache();

    const mockIdentityService = {
      resolveRolesFromCache: jest.fn(async (accountId: string) => {
        return (
          snapshotsByAccount.get(accountId) ?? {
            accountId,
            primaryRole: 'parent',
            effectiveRoles: ['parent'],
            adminAccount: null,
            monitorProfile: null,
            teacherProfile: null,
          }
        );
      }),
      resolveContext: jest.fn(),
    } as unknown as IdentityContextService;

    const mockConfigService = {
      getConfigValue: jest.fn(async () => '2026-01-05'),
    } as unknown as SystemConfigService;

    const workspaceHomeService = new WorkspaceHomeService({
      systemConfigService: mockConfigService,
      now: () => Date.parse('2026-01-14T10:00:00+08:00'),
    });

    app = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      identityService: mockIdentityService,
      workspaceHomeService,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    resetIdentityContextService();
    process.env = originalEnv;
    resetConfigCache();
  });

  it('serves GET /api/dream/v1/policies/current publicly without auth', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/policies/current',
    });

    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.about.version).toBeTruthy();
    expect(data.terms.version).toBeTruthy();
    expect(data.privacy.version).toBeTruthy();
  });

  it('serves GET /api/dream/v1/me/teaching-cycle with anchorMonday only for admin', async () => {
    const unauth = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/me/teaching-cycle',
    });
    expect(unauth.statusCode).toBe(401);

    const parentRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/me/teaching-cycle',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
      },
    });
    expect(parentRes.statusCode).toBe(200);
    expect(parentRes.json().data.anchorMonday).toBeUndefined();
    expect(parentRes.json().data.currentCycle.weekIndex).toBe(2);

    const adminRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/me/teaching-cycle',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_admin_01',
      },
    });
    expect(adminRes.statusCode).toBe(200);
    expect(adminRes.json().data.anchorMonday).toBe('2026-01-05');
  });

  it('enforces role guards (403) across parent, teacher, monitor, and admin endpoints', async () => {
    const parentToTeacher = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/teacher/home-dashboard',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
      },
    });
    expect(parentToTeacher.statusCode).toBe(403);

    const teacherToParentFeed = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/parent/home-feed',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'acc_teacher1',
      },
    });
    expect(teacherToParentFeed.statusCode).toBe(403);

    const parentToMonitorCapsule = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/monitor/home-capsule',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
      },
    });
    expect(parentToMonitorCapsule.statusCode).toBe(403);

    const monitorToAdminCapsule = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/admin/home-capsule',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_monitor1',
      },
    });
    expect(monitorToAdminCapsule.statusCode).toBe(403);

    const monitorToAdminTodos = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/admin/ops-todos',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_monitor1',
      },
    });
    expect(monitorToAdminTodos.statusCode).toBe(403);
  });

  it('validates Zod query schemas (400 on invalid params)', async () => {
    const badParentFeed = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/parent/home-feed?studentProfileId=short',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
      },
    });
    expect(badParentFeed.statusCode).toBe(400);

    const badTeacherDash = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/teacher/home-dashboard?limit=50',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'acc_teacher1',
      },
    });
    expect(badTeacherDash.statusCode).toBe(400);

    const badMonitorCursor = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/monitor/ops-todos?cursorTier=1',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_monitor1',
      },
    });
    expect(badMonitorCursor.statusCode).toBe(400);

    const badAdminScope = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/admin/ops-todos?monitorScope=SPECIFIC',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_admin_01',
      },
    });
    expect(badAdminScope.statusCode).toBe(400);
  });

  it('returns 200 responses for all remaining role-scoped workspace endpoints', async () => {
    const parentFeed = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/parent/home-feed?studentProfileId=stu_00000001',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
      },
    });
    expect(parentFeed.statusCode).toBe(200);
    expect(parentFeed.json().data.filterStudentProfileId).toBe('stu_00000001');

    const parentAssets = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/parent/assets-and-bills?tab=orders&limit=20',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_parent_1',
      },
    });
    expect(parentAssets.statusCode).toBe(200);
    expect(parentAssets.json().data.tab).toBe('orders');

    const teacherDash = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/teacher/home-dashboard?upcomingOffset=0&completedOffset=0&limit=6',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'acc_teacher1',
      },
    });
    expect(teacherDash.statusCode).toBe(200);
    expect(teacherDash.json().data.weeklySummary).toEqual({
      completedLessons: 0,
      upcomingLessons: 0,
      totalHours: 0,
    });

    const monitorCapsule = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/monitor/home-capsule',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_monitor1',
      },
    });
    expect(monitorCapsule.statusCode).toBe(200);
    expect(monitorCapsule.json().data).toEqual({
      studentCount: 0,
      teacherCount: 0,
      classCount: 0,
    });

    const adminCapsule = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/admin/home-capsule',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_admin_01',
      },
    });
    expect(adminCapsule.statusCode).toBe(200);
    expect(adminCapsule.json().data).toEqual({
      studentCount: 0,
      teacherCount: 0,
      classCount: 0,
    });

    const monitorTodos = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/monitor/ops-todos?ownership=all&category=ALL',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_monitor1',
      },
    });
    expect(monitorTodos.statusCode).toBe(200);
    expect(monitorTodos.json().data.items).toEqual([]);

    const adminTodos = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/admin/ops-todos?monitorScope=ALL&category=ALL',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': 'acc_admin_01',
      },
    });
    expect(adminTodos.statusCode).toBe(200);
    expect(adminTodos.json().data.items).toEqual([]);
  });
});
