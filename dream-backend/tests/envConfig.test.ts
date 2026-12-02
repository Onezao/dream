/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import { generateKeyPairSync } from 'node:crypto';
import { EnvSecureConf } from '@topeetop/env-secure-conf';
import { resolveDatabaseSslOption } from '../src/app.js';
import {
  getConfig,
  loadConfig,
  loadConfigAsync,
  maskDbUrl,
  normalizePemKey,
  resetConfigCache,
} from '../src/config/env.config.js';

describe('env.config hardening (reference parity with topee-read user-backend)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv, NODE_ENV: 'test', CONFIG_PATH: '/dev/null' };
    delete process.env.DB_URL_CIPHER;
    delete process.env.TASK_RELAY_TOKEN_CIPHER;
    delete process.env.S3_ACCESS_KEY_ID_CIPHER;
    delete process.env.S3_SECRET_ACCESS_KEY_CIPHER;
    delete process.env.S3_PUB_BUCKET;
    delete process.env.S3_PUB_REGION;
    delete process.env.S3_PUB_ENDPOINT;
    delete process.env.S3_PUB_PUBLIC_DOMAIN;
    delete process.env.S3_PUB_FORCE_PATH_STYLE;
    delete process.env.S3_PUB_FORCEPATHSTYLE;
    delete process.env.S3_PUB_ACCESS_KEY_ID;
    delete process.env.S3_PUB_SECRET_ACCESS_KEY;
    delete process.env.S3_PUB_ACCESS_KEY_ID_CIPHER;
    delete process.env.S3_PUB_SECRET_ACCESS_KEY_CIPHER;
    delete process.env.S3_PRI_BUCKET;
    delete process.env.S3_PRI_REGION;
    delete process.env.S3_PRI_ENDPOINT;
    delete process.env.S3_PRI_FORCE_PATH_STYLE;
    delete process.env.S3_PRI_FORCEPATHSTYLE;
    delete process.env.S3_PRI_ACCESS_KEY_ID;
    delete process.env.S3_PRI_SECRET_ACCESS_KEY;
    delete process.env.S3_PRI_ACCESS_KEY_ID_CIPHER;
    delete process.env.S3_PRI_SECRET_ACCESS_KEY_CIPHER;
    delete process.env.EMAIL_API_KEY_CIPHER;
    delete process.env.SMS_ACCESS_KEY_SECRET_CIPHER;
    delete process.env.JWT_CURRENT_PRIVATE_KEY_CIPHER;
    delete process.env.PREVIEW_MODE;
    resetConfigCache();
  });

  afterAll(() => {
    process.env = originalEnv;
    resetConfigCache();
  });

  it('normalizePemKey handles single-line escaped newlines, headerless base64, and PKCS#1 -> SPKI', () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const singleLinePub = publicKey.replace(/\n/g, '\\n');
    expect(normalizePemKey(singleLinePub, 'public')).toContain('-----BEGIN PUBLIC KEY-----');

    const headerlessPriv = privateKey
      .replace(/-----BEGIN[^-]+-----/g, '')
      .replace(/-----END[^-]+-----/g, '')
      .replace(/\n/g, '');
    expect(normalizePemKey(headerlessPriv, 'private')).toContain('-----BEGIN PRIVATE KEY-----');
  });

  it('maskDbUrl hides credentials cleanly', () => {
    expect(maskDbUrl('postgresql://dream_user:super_secret_pw@db.internal:5432/dream_prod')).toBe(
      'postgresql://***:***@db.internal:5432/dream_prod'
    );
  });

  it('loadConfigAsync decrypts cipher secrets, normalizes R2 aliases, and strips email quotes', async () => {
    const masterKey = 'unit-test-master-key-32-chars!!';
    process.env.SECRET_MASTER_KEY = masterKey;
    process.env.DB_URL_CIPHER = EnvSecureConf.encrypt(
      'postgresql://u:p@localhost:5432/dream_unit',
      masterKey
    );
    process.env.TASK_RELAY_TOKEN_CIPHER = EnvSecureConf.encrypt('psk-decrypted-123', masterKey);
    process.env.R2_BUCKET = 'r2-dream-bucket';
    process.env.R2_FORCE_PATH_STYLE = 'true';
    process.env.EMAIL_SENDER_EMAIL = '"noreply@topee.top"';
    delete process.env.S3_BUCKET;
    delete process.env.DB_URL;
    delete process.env.TASK_RELAY_TOKEN;

    const cfg = await loadConfigAsync();
    expect(cfg.DB_URL).toBe('postgresql://u:p@localhost:5432/dream_unit');
    expect(cfg.TASK_RELAY_TOKEN).toBe('psk-decrypted-123');
    expect(cfg.S3_BUCKET).toBe('r2-dream-bucket');
    expect(cfg.S3_FORCE_PATH_STYLE).toBe(true);
    expect(cfg.EMAIL_SENDER_EMAIL).toBe('noreply@topee.top');
    expect(getConfig()).toBe(cfg);
  });

  it('rejects plaintext critical secrets in strict production mode', () => {
    process.env.NODE_ENV = 'production';
    process.env.DB_URL = 'postgresql://u:p@prod-db:5432/dream';
    delete process.env.DB_URL_CIPHER;

    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const exitSpy = jest
      .spyOn(process, 'exit')
      .mockImplementation((() => {
        throw new Error('PROCESS_EXIT_1');
      }) as never);

    expect(() => loadConfig()).toThrow('PROCESS_EXIT_1');
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('Plaintext DB_URL is prohibited in production')
    );

    exitSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it('loadConfigAsync decrypts dual S3_PUB_* and S3_PRI_* secrets, parses FORCEPATHSTYLE aliases, and preserves distinct endpoints/regions', async () => {
    const masterKey = 'unit-test-master-key-32-chars!!';
    process.env.SECRET_MASTER_KEY = masterKey;
    process.env.DB_URL_CIPHER = EnvSecureConf.encrypt(
      'postgresql://u:p@localhost:5432/dream_dual_s3',
      masterKey
    );
    delete process.env.DB_URL;

    process.env.S3_PUB_BUCKET = 'dream-pub-bj';
    process.env.S3_PUB_REGION = 'ap-beijing';
    process.env.S3_PUB_ENDPOINT = 'https://cos.ap-beijing.myqcloud.com';
    process.env.S3_PUB_PUBLIC_DOMAIN = 'https://pub.topee.top';
    process.env.S3_PUB_FORCEPATHSTYLE = 'false';
    process.env.S3_PUB_ACCESS_KEY_ID_CIPHER = EnvSecureConf.encrypt('pub-ak-decrypted', masterKey);
    process.env.S3_PUB_SECRET_ACCESS_KEY_CIPHER = EnvSecureConf.encrypt('pub-sk-decrypted', masterKey);

    process.env.S3_PRI_BUCKET = 'dream-pri-gz';
    process.env.S3_PRI_REGION = 'ap-guangzhou';
    process.env.S3_PRI_ENDPOINT = 'https://cos.ap-guangzhou.myqcloud.com';
    process.env.S3_PRI_FORCEPATHSTYLE = 'true';
    process.env.S3_PRI_ACCESS_KEY_ID_CIPHER = EnvSecureConf.encrypt('pri-ak-decrypted', masterKey);
    process.env.S3_PRI_SECRET_ACCESS_KEY_CIPHER = EnvSecureConf.encrypt('pri-sk-decrypted', masterKey);

    const cfg = await loadConfigAsync();
    expect(cfg.S3_PUB_BUCKET).toBe('dream-pub-bj');
    expect(cfg.S3_PUB_REGION).toBe('ap-beijing');
    expect(cfg.S3_PUB_ENDPOINT).toBe('https://cos.ap-beijing.myqcloud.com');
    expect(cfg.S3_PUB_PUBLIC_DOMAIN).toBe('https://pub.topee.top');
    expect(cfg.S3_PUB_FORCE_PATH_STYLE).toBe(false);
    expect(cfg.S3_PUB_ACCESS_KEY_ID).toBe('pub-ak-decrypted');
    expect(cfg.S3_PUB_SECRET_ACCESS_KEY).toBe('pub-sk-decrypted');

    expect(cfg.S3_PRI_BUCKET).toBe('dream-pri-gz');
    expect(cfg.S3_PRI_REGION).toBe('ap-guangzhou');
    expect(cfg.S3_PRI_ENDPOINT).toBe('https://cos.ap-guangzhou.myqcloud.com');
    expect(cfg.S3_PRI_FORCE_PATH_STYLE).toBe(true);
    expect(cfg.S3_PRI_ACCESS_KEY_ID).toBe('pri-ak-decrypted');
    expect(cfg.S3_PRI_SECRET_ACCESS_KEY).toBe('pri-sk-decrypted');

    // Legacy mirrors
    expect(cfg.S3_BUCKET).toBe('dream-pub-bj');
    expect(cfg.S3_PRIVATE_BUCKET).toBe('dream-pri-gz');
    expect(cfg.S3_REGION).toBe('ap-beijing');
    expect(cfg.S3_ENDPOINT).toBe('https://cos.ap-beijing.myqcloud.com');
    expect(cfg.S3_PUBLIC_DOMAIN).toBe('https://pub.topee.top');
    expect(cfg.S3_FORCE_PATH_STYLE).toBe(false);
    expect(cfg.S3_ACCESS_KEY_ID).toBe('pub-ak-decrypted');
    expect(cfg.S3_SECRET_ACCESS_KEY).toBe('pub-sk-decrypted');
  });

  it('strict production mode rejects missing S3_PRI_BUCKET or S3_PRI_BUCKET === S3_PUB_BUCKET via process.exit(1)', async () => {
    const masterKey = 'unit-test-master-key-32-chars!!';
    const setupStrictProdEnv = () => {
      process.env.NODE_ENV = 'production';
      process.env.SECRET_MASTER_KEY = masterKey;
      process.env.DB_URL_CIPHER = EnvSecureConf.encrypt(
        'postgresql://u:p@prod-db:5432/dream',
        masterKey
      );
      delete process.env.DB_URL;
      delete process.env.JWT_CURRENT_PRIVATE_KEY;
      delete process.env.S3_SECRET_ACCESS_KEY;
      delete process.env.S3_PUB_SECRET_ACCESS_KEY;
      delete process.env.S3_PRI_SECRET_ACCESS_KEY;
      delete process.env.EMAIL_API_KEY;
      delete process.env.TASK_RELAY_TOKEN;
      delete process.env.S3_PRIVATE_BUCKET;
      delete process.env.R2_PRIVATE_BUCKET;
      delete process.env.S3_PRI_BUCKET;
      process.env.S3_PUB_BUCKET = 'dream-pub-prod';
      process.env.S3_PUB_ACCESS_KEY_ID_CIPHER = EnvSecureConf.encrypt('pub-ak-prod', masterKey);
      process.env.S3_PUB_SECRET_ACCESS_KEY_CIPHER = EnvSecureConf.encrypt('pub-sk-prod', masterKey);
      process.env.S3_PRI_ACCESS_KEY_ID_CIPHER = EnvSecureConf.encrypt('pri-ak-prod', masterKey);
      process.env.S3_PRI_SECRET_ACCESS_KEY_CIPHER = EnvSecureConf.encrypt('pri-sk-prod', masterKey);
    };

    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const exitSpy = jest
      .spyOn(process, 'exit')
      .mockImplementation((() => {
        throw new Error('PROCESS_EXIT_1');
      }) as never);

    try {
      // 1) Missing S3_PRI_BUCKET
      setupStrictProdEnv();
      await expect(loadConfigAsync()).rejects.toThrow('PROCESS_EXIT_1');
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('S3_PRI_BUCKET is required'));

      // 2) S3_PRI_BUCKET === S3_PUB_BUCKET
      jest.clearAllMocks();
      resetConfigCache();
      setupStrictProdEnv();
      process.env.S3_PRI_BUCKET = 'dream-pub-prod';
      await expect(loadConfigAsync()).rejects.toThrow('PROCESS_EXIT_1');
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('S3_PRI_BUCKET must be distinct from S3_PUB_BUCKET')
      );
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('resolveDatabaseSslOption returns false when disabled and { rejectUnauthorized: false } when enabled', () => {
    expect(resolveDatabaseSslOption(false)).toBe(false);
    expect(resolveDatabaseSslOption(true)).toEqual({ rejectUnauthorized: false });
  });
});
