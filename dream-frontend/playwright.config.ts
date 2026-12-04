/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:5173',
    viewport: { width: 390, height: 812 },
    headless: true,
  },
  webServer: {
    command: 'npm run dev --workspace=@topeetop/dream-frontend',
    url: 'http://127.0.0.1:5173',
    env: { APP_ENV: 'test' },
    reuseExistingServer: true,
    timeout: 20_000,
  },
});
