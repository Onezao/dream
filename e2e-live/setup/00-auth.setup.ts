/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { expect, test as setup } from '@playwright/test';
import { getAuthStatePath, getLiveE2EConfig, type E2ERole } from '../helpers/env';

const ROLE_HOME_MAP: Record<E2ERole, string> = {
  admin: '/admin/home',
  monitor: '/monitor/home',
  teacher: '/teacher/home',
  parent: '/parent/home',
};

const ROLES: E2ERole[] = ['admin', 'monitor', 'teacher', 'parent'];

for (const role of ROLES) {
  setup(`authenticate as ${role}`, async ({ browser }) => {
    const config = getLiveE2EConfig();
    const creds = config.roles[role];
    const authFile = getAuthStatePath(role);

    fs.mkdirSync(path.dirname(authFile), { recursive: true });

    const context = await browser.newContext({
      baseURL: config.baseUrl,
      locale: 'zh-CN',
      viewport: { width: 390, height: 812 },
    });
    const page = await context.newPage();

    try {
      await page.goto('/login', { waitUntil: 'domcontentloaded' });

      const emailInput = page.getByPlaceholder(/邮箱|email/i).first();
      const passwordInput = page.getByPlaceholder(/密码|password/i).first();
      const submitButton = page.getByRole('button', { name: /立即登录|Sign In/i });

      await expect(emailInput).toBeVisible();
      await emailInput.fill(creds.email);
      await passwordInput.fill(creds.password);
      await submitButton.click();

      const expectedHome = ROLE_HOME_MAP[role];
      await page.waitForURL((url) => url.pathname.startsWith(expectedHome), {
        timeout: 20_000,
        waitUntil: 'domcontentloaded',
      });

      const accessToken = await page.evaluate(() => window.localStorage.getItem('access_token'));
      expect(accessToken, `Expected non-empty access_token in localStorage for ${role}`).toBeTruthy();

      await context.storageState({ path: authFile });
    } finally {
      await context.close();
    }
  });
}
