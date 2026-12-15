/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from '../fixtures/roles';
import type { E2ERole } from '../helpers/env';

interface RoleSmokeTarget {
  role: E2ERole;
  homePath: string;
}

const ROLE_TARGETS: RoleSmokeTarget[] = [
  { role: 'admin', homePath: '/admin/home' },
  { role: 'monitor', homePath: '/monitor/home' },
  { role: 'teacher', homePath: '/teacher/home' },
  { role: 'parent', homePath: '/parent/home' },
];

function extractContextRoles(payload: unknown): {
  primaryRole: string | null;
  effectiveRoles: E2ERole[];
} {
  if (!payload || typeof payload !== 'object') {
    return { primaryRole: null, effectiveRoles: [] };
  }
  const obj = payload as Record<string, unknown>;
  const target =
    obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : obj;

  const primaryRole = typeof target.primaryRole === 'string' ? target.primaryRole : null;
  const effectiveRoles = Array.isArray(target.effectiveRoles)
    ? target.effectiveRoles.filter((r): r is E2ERole =>
        r === 'admin' || r === 'monitor' || r === 'teacher' || r === 'parent'
      )
    : [];

  return { primaryRole, effectiveRoles };
}

test.describe('@smoke Workspace isolation & home rendering', () => {
  for (const target of ROLE_TARGETS) {
    test(`${target.role} loads own workspace and /me/context matches`, async ({
      adminPage,
      monitorPage,
      teacherPage,
      parentPage,
      adminApi,
      monitorApi,
      teacherApi,
      parentApi,
    }) => {
      const pageMap: Record<E2ERole, Page> = {
        admin: adminPage,
        monitor: monitorPage,
        teacher: teacherPage,
        parent: parentPage,
      };
      const apiMap: Record<E2ERole, APIRequestContext> = {
        admin: adminApi,
        monitor: monitorApi,
        teacher: teacherApi,
        parent: parentApi,
      };

      const page = pageMap[target.role];
      const api = apiMap[target.role];

      const ctxRes = await api.get('/api/dream/v1/me/context');
      expect(ctxRes.status(), `GET /me/context for ${target.role}`).toBe(200);
      const ctxBody = await ctxRes.json();
      expect(extractContextRoles(ctxBody).primaryRole).toBe(target.role);

      await page.goto(target.homePath, { waitUntil: 'domcontentloaded' });
      await expect(page).toHaveURL(new RegExp(`${target.homePath}(?:\\?|$)`));
      await expect(page.locator('#app')).toBeVisible();
      await expect(page.locator('body')).not.toBeEmpty();
    });

    test(`${target.role} is redirected away from unauthorized role workspaces`, async ({
      adminPage,
      monitorPage,
      teacherPage,
      parentPage,
      adminApi,
      monitorApi,
      teacherApi,
      parentApi,
    }) => {
      const pageMap: Record<E2ERole, Page> = {
        admin: adminPage,
        monitor: monitorPage,
        teacher: teacherPage,
        parent: parentPage,
      };
      const apiMap: Record<E2ERole, APIRequestContext> = {
        admin: adminApi,
        monitor: monitorApi,
        teacher: teacherApi,
        parent: parentApi,
      };
      const page = pageMap[target.role];
      const api = apiMap[target.role];

      const ctxRes = await api.get('/api/dream/v1/me/context');
      expect(ctxRes.status()).toBe(200);
      const { effectiveRoles } = extractContextRoles(await ctxRes.json());

      const rolePaths: Array<{ role: E2ERole; path: string }> = [
        { role: 'admin', path: '/admin/home' },
        { role: 'monitor', path: '/monitor/home' },
        { role: 'teacher', path: '/teacher/home' },
        { role: 'parent', path: '/parent/home' },
      ];

      for (const item of rolePaths) {
        if (item.role === target.role || effectiveRoles.includes(item.role)) {
          continue;
        }
        await page.goto(item.path, { waitUntil: 'domcontentloaded' });
        await page.waitForURL((url) => url.pathname.startsWith(target.homePath), {
          timeout: 15_000,
        });
        expect(new URL(page.url()).pathname.startsWith(target.homePath)).toBe(true);
      }
    });
  }
});
