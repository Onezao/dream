/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { getWorkerConfig, resetWorkerConfigCache } from '../src/config/env.config.js';

describe('dream-worker env.config email settings', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    resetWorkerConfigCache();
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      DB_URL: 'postgres://postgres:postgres@localhost:5432/dream_test',
    };
    delete process.env.EMAIL_API_KEY;
    delete process.env.EMAIL_SENDER_EMAIL;
    delete process.env.EMAIL_SENDER_NAME;
  });

  afterAll(() => {
    resetWorkerConfigCache();
    process.env = originalEnv;
  });

  it('provides optional EMAIL_API_KEY and default EMAIL_SENDER_EMAIL / EMAIL_SENDER_NAME', () => {
    const config = getWorkerConfig();
    expect(config.EMAIL_API_KEY).toBeUndefined();
    expect(config.EMAIL_SENDER_EMAIL).toBe('hai@topee.top');
    expect(config.EMAIL_SENDER_NAME).toBe('Topee');
  });

  it('parses configured EMAIL_API_KEY, quoted EMAIL_SENDER_EMAIL, and EMAIL_SENDER_NAME', () => {
    process.env.EMAIL_API_KEY = 'xkeysib-test-key';
    process.env.EMAIL_SENDER_EMAIL = '"noreply@topee.top"';
    process.env.EMAIL_SENDER_NAME = 'Topee Dream';

    const config = getWorkerConfig();
    expect(config.EMAIL_API_KEY).toBe('xkeysib-test-key');
    expect(config.EMAIL_SENDER_EMAIL).toBe('noreply@topee.top');
    expect(config.EMAIL_SENDER_NAME).toBe('Topee Dream');
  });
});
