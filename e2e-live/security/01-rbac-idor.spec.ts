/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { APIRequestContext } from '@playwright/test';
import { expect, test } from '../fixtures/roles';
import type { E2ERole } from '../helpers/env';

interface RbacRule {
  name: string;
  path: string;
  allowed: E2ERole[];
}

const RBAC_MATRIX: RbacRule[] = [
  {
    name: 'Admin list',
    path: '/api/dream/v1/admin/admins',
    allowed: ['admin'],
  },
  {
    name: 'System configs',
    path: '/api/dream/v1/admin/configs',
    allowed: ['admin'],
  },
  {
    name: 'Admin students list',
    path: '/api/dream/v1/admin/students',
    allowed: ['admin'],
  },
  {
    name: 'Monitor students list',
    path: '/api/dream/v1/monitor/students',
    allowed: ['monitor'],
  },
  {
    name: 'Teacher students list',
    path: '/api/dream/v1/teacher/students',
    allowed: ['teacher'],
  },
  {
    name: 'Parent student profiles list',
    path: '/api/dream/v1/parent/student-profiles',
    allowed: ['parent'],
  },
  {
    name: 'Course orders list',
    path: '/api/dream/v1/orders?limit=5',
    allowed: ['admin', 'monitor', 'parent'],
  },
  {
    name: 'Finance transfer orders list',
    path: '/api/dream/v1/finance/transfer-orders?limit=5',
    allowed: ['admin', 'monitor'],
  },
];

function extractItems(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) {
    return payload.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
  }
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.items)) {
      return obj.items.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
    }
    if (obj.data && typeof obj.data === 'object') {
      const dataObj = obj.data as Record<string, unknown>;
      if (Array.isArray(dataObj.items)) {
        return dataObj.items.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
      }
      if (Array.isArray(obj.data)) {
        return obj.data.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
      }
    }
  }
  return [];
}

function extractEffectiveRoles(payload: unknown): E2ERole[] {
  if (!payload || typeof payload !== 'object') {
    return [];
  }
  const obj = payload as Record<string, unknown>;
  const target =
    obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : obj;
  if (!Array.isArray(target.effectiveRoles)) {
    return [];
  }
  return target.effectiveRoles.filter(
    (r): r is E2ERole => r === 'admin' || r === 'monitor' || r === 'teacher' || r === 'parent'
  );
}

test.describe('@security Unauthenticated, RBAC & IDOR protection', () => {
  test('unauthenticated requests to protected endpoints return 401', async ({ anonymousApi }) => {
    const protectedEndpoints = [
      '/api/dream/v1/me/context',
      '/api/dream/v1/admin/admins',
      '/api/dream/v1/admin/students',
      '/api/dream/v1/parent/student-profiles',
      '/api/dream/v1/orders',
      '/api/dream/v1/finance/transfer-orders',
    ];

    for (const endpoint of protectedEndpoints) {
      const res = await anonymousApi.get(endpoint);
      expect(res.status(), `Unauthenticated GET ${endpoint} should return 401`).toBe(401);
    }
  });

  test('RBAC matrix enforces strict role boundaries across endpoints', async ({
    adminApi,
    monitorApi,
    teacherApi,
    parentApi,
  }) => {
    const apis: Record<E2ERole, APIRequestContext> = {
      admin: adminApi,
      monitor: monitorApi,
      teacher: teacherApi,
      parent: parentApi,
    };
    const allRoles: E2ERole[] = ['admin', 'monitor', 'teacher', 'parent'];
    const effectiveRolesMap = {} as Record<E2ERole, E2ERole[]>;
    for (const role of allRoles) {
      const ctxRes = await apis[role].get('/api/dream/v1/me/context');
      expect(ctxRes.status()).toBe(200);
      effectiveRolesMap[role] = extractEffectiveRoles(await ctxRes.json());
    }

    for (const rule of RBAC_MATRIX) {
      for (const role of allRoles) {
        const res = await apis[role].get(rule.path);
        const hasIntersection = rule.allowed.some((allowedRole) =>
          effectiveRolesMap[role].includes(allowedRole)
        );
        const expectedStatus = hasIntersection ? 200 : 403;
        expect(
          res.status(),
          `[${rule.name}] ${role} (effective=${effectiveRolesMap[role].join(',')}) GET ${rule.path} expected ${expectedStatus}, got ${res.status()}`
        ).toBe(expectedStatus);
      }
    }
  });

  test('parent cannot mutate or archive non-owned student profile (IDOR check)', async ({
    adminApi,
    parentApi,
  }) => {
    const parentCtxRes = await parentApi.get('/api/dream/v1/me/context');
    expect(parentCtxRes.status()).toBe(200);
    const parentCtxBody = (await parentCtxRes.json()) as {
      data?: { accountId?: string };
      accountId?: string;
    };
    const parentAccountId = parentCtxBody.data?.accountId ?? parentCtxBody.accountId ?? '';

    const parentListRes = await parentApi.get('/api/dream/v1/parent/student-profiles');
    expect(parentListRes.status()).toBe(200);
    const parentOwnIds = new Set(
      extractItems(await parentListRes.json())
        .map((item) => item.id)
        .filter((id): id is string => typeof id === 'string')
    );

    const adminListRes = await adminApi.get('/api/dream/v1/admin/students?limit=50');
    expect(adminListRes.status()).toBe(200);
    const foreignStudent = extractItems(await adminListRes.json()).find(
      (item) =>
        typeof item.id === 'string' &&
        !parentOwnIds.has(item.id) &&
        typeof item.accountId === 'string' &&
        item.accountId !== parentAccountId
    );

    const targetId =
      typeof foreignStudent?.id === 'string' ? foreignStudent.id : '000000000000';

    const patchRes = await parentApi.patch(`/api/dream/v1/parent/student-profiles/${targetId}`, {
      data: { nickname: 'E2E_IDOR_PROBE' },
    });
    expect(
      [403, 404].includes(patchRes.status()),
      `IDOR PATCH /parent/student-profiles/${targetId} returned ${patchRes.status()}`
    ).toBe(true);

    const archiveRes = await parentApi.post(
      `/api/dream/v1/parent/student-profiles/${targetId}/archive`
    );
    expect(
      [403, 404].includes(archiveRes.status()),
      `IDOR POST /parent/student-profiles/${targetId}/archive returned ${archiveRes.status()}`
    ).toBe(true);
  });
});
