/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { defineConfig, devices } from '@playwright/test';
import { getLiveE2EConfig } from './e2e-live/helpers/env';

const liveConfig = getLiveE2EConfig();

export default defineConfig({
  testDir: './e2e-live',
  outputDir: './test-results-live',
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report-live', open: 'never' }],
  ],
  use: {
    baseURL: liveConfig.baseUrl,
    locale: 'zh-CN',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'auth-setup',
      testMatch: /setup\/.*\.setup\.ts/,
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 390, height: 812 },
      },
    },
    {
      name: 'live-smoke',
      dependencies: ['auth-setup'],
      testMatch: /smoke\/.*\.spec\.ts/,
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 390, height: 812 },
      },
    },
    {
      name: 'live-security',
      dependencies: ['auth-setup'],
      testMatch: /security\/.*\.spec\.ts/,
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 390, height: 812 },
      },
    },
    {
      name: 'live-journeys',
      dependencies: ['auth-setup'],
      testMatch: /journeys\/.*\.spec\.ts/,
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 390, height: 812 },
      },
    },
  ],
});
