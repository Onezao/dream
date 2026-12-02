/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { EnvSecureConf } from '@topeetop/env-secure-conf';
import { getWorkerConfig, resetWorkerConfigCache } from '../src/config/env.config.js';

describe('dream-worker env.config email, SSL, and cipher settings', () => {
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
    delete process.env.DB_SSL;
    delete process.env.DB_USE_SSL;
    delete process.env.SECRET_MASTER_KEY;
    delete process.env.DB_URL_CIPHER;
    delete process.env.TASK_RELAY_TOKEN;
    delete process.env.TASK_RELAY_TOKEN_CIPHER;
    delete process.env.TASK_RELAY_INBOUND_SECRET;
    delete process.env.TASK_RELAY_INBOUND_SECRET_CIPHER;
    delete process.env.EMAIL_API_KEY_CIPHER;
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

  it('resolves DB_SSL from DB_USE_SSL and preserves explicit DB_SSL', () => {
    process.env.DB_USE_SSL = 'true';
    expect(getWorkerConfig().DB_SSL).toBe(true);

    resetWorkerConfigCache();
    process.env.DB_USE_SSL = 'false';
    expect(getWorkerConfig().DB_SSL).toBe(false);

    resetWorkerConfigCache();
    delete process.env.DB_USE_SSL;
    process.env.DB_SSL = 'true';
    expect(getWorkerConfig().DB_SSL).toBe(true);
  });

  it('decrypts DB_URL_CIPHER, TASK_RELAY_TOKEN_CIPHER, TASK_RELAY_INBOUND_SECRET_CIPHER, and EMAIL_API_KEY_CIPHER with SECRET_MASTER_KEY', () => {
    const masterKey = 'worker-unit-test-master-key-32!!';
    process.env.SECRET_MASTER_KEY = masterKey;
    delete process.env.DB_URL;
    process.env.DB_URL_CIPHER = EnvSecureConf.encrypt(
      'postgresql://worker:secret@db.internal:5432/dream_prod',
      masterKey
    );
    process.env.TASK_RELAY_TOKEN_CIPHER = EnvSecureConf.encrypt('relay-token-ciphered', masterKey);
    process.env.TASK_RELAY_INBOUND_SECRET_CIPHER = EnvSecureConf.encrypt(
      'inbound-secret-ciphered',
      masterKey
    );
    process.env.EMAIL_API_KEY_CIPHER = EnvSecureConf.encrypt('xkeysib-ciphered-999', masterKey);

    const config = getWorkerConfig();
    expect(config.DB_URL).toBe('postgresql://worker:secret@db.internal:5432/dream_prod');
    expect(config.TASK_RELAY_TOKEN).toBe('relay-token-ciphered');
    expect(config.TASK_RELAY_INBOUND_SECRET).toBe('inbound-secret-ciphered');
    expect(config.EMAIL_API_KEY).toBe('xkeysib-ciphered-999');
  });

  it('fails fast in production when cipher secret cannot be decrypted or SECRET_MASTER_KEY is missing', () => {
    process.env.NODE_ENV = 'production';
    process.env.DB_URL_CIPHER = 'invalid-ciphertext';
    process.env.TASK_RELAY_ENDPOINT = 'https://relay.topee.top';
    process.env.TASK_RELAY_TOKEN = 'plain-token';
    process.env.WORKER_PUBLIC_BASE_URL = 'https://worker.topee.top';

    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const exitSpy = jest
      .spyOn(process, 'exit')
      .mockImplementation((() => {
        throw new Error('PROCESS_EXIT_1');
      }) as never);

    try {
      expect(() => getWorkerConfig()).toThrow('PROCESS_EXIT_1');
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Detected DB_URL_CIPHER without SECRET_MASTER_KEY')
      );

      jest.clearAllMocks();
      resetWorkerConfigCache();
      process.env.SECRET_MASTER_KEY = 'worker-unit-test-master-key-32!!';
      expect(() => getWorkerConfig()).toThrow('PROCESS_EXIT_1');
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to decrypt DB_URL_CIPHER')
      );
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});
