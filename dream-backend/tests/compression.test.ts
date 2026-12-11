/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import zlib from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig, loadConfigAsync, resetConfigCache } from '../src/config/env.config.js';
import { resetIdentityContextService } from '../src/middlewares/auth.middleware.js';

describe('HTTP Response Compression', () => {
  const originalEnv = { ...process.env };
  const activeApps: FastifyInstance[] = [];

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.NODE_ENV = 'test';
    process.env.CONFIG_PATH = '/dev/null';
    process.env.DB_URL = 'postgresql://user:pass@localhost:5432/dream_test';
    process.env.SECRET_MASTER_KEY = 'unit-test-master-key-32-chars!!';
    delete process.env.ENABLE_COMPRESSION;
    resetConfigCache();
  });

  afterEach(async () => {
    while (activeApps.length > 0) {
      const app = activeApps.pop();
      if (app) {
        await app.close();
      }
    }
    resetIdentityContextService();
    process.env = { ...originalEnv };
    resetConfigCache();
  });

  it('defaults ENABLE_COMPRESSION to true and parses "false" as false in loadConfig and loadConfigAsync', async () => {
    const syncDefault = loadConfig();
    expect(syncDefault.ENABLE_COMPRESSION).toBe(true);

    resetConfigCache();
    const asyncDefault = await loadConfigAsync();
    expect(asyncDefault.ENABLE_COMPRESSION).toBe(true);

    process.env.ENABLE_COMPRESSION = 'false';
    resetConfigCache();
    const syncDisabled = loadConfig();
    expect(syncDisabled.ENABLE_COMPRESSION).toBe(false);

    resetConfigCache();
    const asyncDisabled = await loadConfigAsync();
    expect(asyncDisabled.ENABLE_COMPRESSION).toBe(false);
  });

  it('compresses JSON responses larger than 2048 bytes with gzip when enableCompression is true', async () => {
    const app = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      enableCompression: true,
    });
    activeApps.push(app);

    const payload = {
      items: Array.from({ length: 100 }, (_, index) => ({
        id: `item_${index}`,
        label: 'Dream response compression verification payload entry',
      })),
    };
    expect(Buffer.byteLength(JSON.stringify(payload))).toBeGreaterThan(2048);

    app.get('/__test/compression', async () => payload);
    await app.ready();

    const res = await app.inject({
      method: 'GET',
      url: '/__test/compression',
      headers: {
        'accept-encoding': 'gzip',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-encoding']).toBe('gzip');

    const decoded = JSON.parse(zlib.gunzipSync(res.rawPayload).toString('utf8')) as typeof payload;
    expect(decoded.items).toHaveLength(100);
    expect(decoded.items[0]?.id).toBe('item_0');
  });

  it('does not compress JSON responses when enableCompression is false', async () => {
    const app = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      enableCompression: false,
    });
    activeApps.push(app);

    const payload = {
      items: Array.from({ length: 100 }, (_, index) => ({
        id: `item_${index}`,
        label: 'Dream response compression verification payload entry',
      })),
    };
    expect(Buffer.byteLength(JSON.stringify(payload))).toBeGreaterThan(2048);

    app.get('/__test/compression-disabled', async () => payload);
    await app.ready();

    const res = await app.inject({
      method: 'GET',
      url: '/__test/compression-disabled',
      headers: {
        'accept-encoding': 'gzip',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.json()).toEqual(payload);
  });
});
