/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import {
  test as base,
  expect,
  type APIRequest,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { getAuthStatePath, getLiveE2EConfig, type E2ERole } from '../helpers/env';

interface StorageStateShape {
  origins?: Array<{
    origin: string;
    localStorage?: Array<{ name: string; value: string }>;
  }>;
}

export interface RoleFixtures {
  adminPage: Page;
  monitorPage: Page;
  teacherPage: Page;
  parentPage: Page;
  adminApi: APIRequestContext;
  monitorApi: APIRequestContext;
  teacherApi: APIRequestContext;
  parentApi: APIRequestContext;
  anonymousApi: APIRequestContext;
}

export function readAccessTokenFromAuthState(role: E2ERole): string {
  const statePath = getAuthStatePath(role);
  if (!fs.existsSync(statePath)) {
    throw new Error(`Missing auth storage state for role "${role}": ${statePath}`);
  }
  const parsed = JSON.parse(fs.readFileSync(statePath, 'utf-8')) as StorageStateShape;
  for (const origin of parsed.origins ?? []) {
    const tokenItem = (origin.localStorage ?? []).find((item) => item.name === 'access_token');
    if (tokenItem?.value) {
      return tokenItem.value;
    }
  }
  throw new Error(`access_token not found in storageState for role "${role}"`);
}

async function createRolePage(
  browser: Browser,
  role: E2ERole
): Promise<{ context: BrowserContext; page: Page; runtimeErrors: string[] }> {
  const { baseUrl } = getLiveE2EConfig();
  const context = await browser.newContext({
    baseURL: baseUrl,
    locale: 'zh-CN',
    viewport: { width: 390, height: 812 },
    storageState: getAuthStatePath(role),
  });
  const page = await context.newPage();
  const runtimeErrors: string[] = [];

  page.on('pageerror', (err) => {
    runtimeErrors.push(`[${role} pageerror] ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // Ignore expected 401/403 network console noise during negative/guard tests if any
      if (!text.includes('status of 401') && !text.includes('status of 403')) {
        runtimeErrors.push(`[${role} console.error] ${text}`);
      }
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 500) {
      runtimeErrors.push(`[${role} HTTP ${res.status()}] ${res.request().method()} ${res.url()}`);
    }
  });

  return { context, page, runtimeErrors };
}

async function createRoleApi(
  requestFactory: APIRequest,
  role: E2ERole | null
): Promise<APIRequestContext> {
  const { baseUrl } = getLiveE2EConfig();
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (role) {
    const token = readAccessTokenFromAuthState(role);
    headers.Authorization = `Bearer ${token}`;
  }
  return requestFactory.newContext({
    baseURL: baseUrl,
    extraHTTPHeaders: headers,
  });
}

export const test = base.extend<RoleFixtures>({
  adminPage: async ({ browser }, use) => {
    const { context, page, runtimeErrors } = await createRolePage(browser, 'admin');
    await use(page);
    await context.close();
    expect(runtimeErrors, `Unexpected runtime errors on adminPage:\n${runtimeErrors.join('\n')}`).toEqual([]);
  },
  monitorPage: async ({ browser }, use) => {
    const { context, page, runtimeErrors } = await createRolePage(browser, 'monitor');
    await use(page);
    await context.close();
    expect(runtimeErrors, `Unexpected runtime errors on monitorPage:\n${runtimeErrors.join('\n')}`).toEqual([]);
  },
  teacherPage: async ({ browser }, use) => {
    const { context, page, runtimeErrors } = await createRolePage(browser, 'teacher');
    await use(page);
    await context.close();
    expect(runtimeErrors, `Unexpected runtime errors on teacherPage:\n${runtimeErrors.join('\n')}`).toEqual([]);
  },
  parentPage: async ({ browser }, use) => {
    const { context, page, runtimeErrors } = await createRolePage(browser, 'parent');
    await use(page);
    await context.close();
    expect(runtimeErrors, `Unexpected runtime errors on parentPage:\n${runtimeErrors.join('\n')}`).toEqual([]);
  },
  adminApi: async ({ playwright }, use) => {
    const api = await createRoleApi(playwright.request, 'admin');
    await use(api);
    await api.dispose();
  },
  monitorApi: async ({ playwright }, use) => {
    const api = await createRoleApi(playwright.request, 'monitor');
    await use(api);
    await api.dispose();
  },
  teacherApi: async ({ playwright }, use) => {
    const api = await createRoleApi(playwright.request, 'teacher');
    await use(api);
    await api.dispose();
  },
  parentApi: async ({ playwright }, use) => {
    const api = await createRoleApi(playwright.request, 'parent');
    await use(api);
    await api.dispose();
  },
  anonymousApi: async ({ playwright }, use) => {
    const api = await createRoleApi(playwright.request, null);
    await use(api);
    await api.dispose();
  },
});

export { expect };
