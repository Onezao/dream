/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');
}

function pngDimensions(relativePath: string): [number, number] {
  const buffer = fs.readFileSync(path.resolve(__dirname, relativePath));
  expect(buffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return [buffer.readUInt32BE(16), buffer.readUInt32BE(20)];
}

describe('M0 PWA build foundation and dual-environment config', () => {
  it('declares the mandated PWA plugin version', () => {
    const packageJson = JSON.parse(readSource('../package.json')) as {
      devDependencies: Record<string, string>;
    };

    expect(packageJson.devDependencies['vite-plugin-pwa']).toBe('^1.2.0');
  });

  it('emits root service worker and manifest with adapter-driven automatic updates', () => {
    const config = readSource('../vite.config.ts');

    expect(config).toContain("import { VitePWA } from 'vite-plugin-pwa';");
    expect(config).toContain('VitePWA({');
    expect(config).toContain("filename: 'sw.js'");
    expect(config).toContain("manifestFilename: 'manifest.webmanifest'");
    expect(config).toContain("registerType: 'autoUpdate'");
    expect(config).toContain('injectRegister: null');
    expect(config).toContain('devOptions: { enabled: false }');
  });

  it('pre-caches only the app shell and excludes API/internal paths from SPA fallback', () => {
    const config = readSource('../vite.config.ts');

    expect(config).toContain('clientsClaim: true');
    expect(config).toContain('skipWaiting: true');
    expect(config).toContain('cleanupOutdatedCaches: true');
    expect(config).toContain("navigateFallback: '/index.html'");
    expect(config).toContain(
      'navigateFallbackDenylist: [/^\\/api\\//, /^\\/internal\\//]'
    );
    expect(config).toContain(
      "globPatterns: ['index.html', 'assets/**/*.{js,css}', 'icons/*.png', 'vite.svg']"
    );
  });

  it('keeps exactly two GET runtime cache rules and never caches API/internal traffic', () => {
    const config = readSource('../vite.config.ts');
    const start = config.indexOf('runtimeCaching:');
    const end = config.indexOf('devOptions:', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);

    const runtimeCaching = config.slice(start, end);
    expect(runtimeCaching.match(/method: 'GET'/g) ?? []).toHaveLength(2);
    expect(runtimeCaching.match(/urlPattern:/g) ?? []).toHaveLength(2);
    expect(runtimeCaching.match(/handler:/g) ?? []).toHaveLength(2);
    expect(runtimeCaching).toContain(
      '({ request, url }: { request: Request; url: URL })'
    );
    expect(runtimeCaching).toContain("request.mode === 'navigate' &&");
    expect(runtimeCaching).toContain("!url.pathname.startsWith('/api/')");
    expect(runtimeCaching).toContain("!url.pathname.startsWith('/internal/')");

    const navigationIndex = runtimeCaching.indexOf("request.mode === 'navigate'");
    const apiGuardIndex = runtimeCaching.indexOf(
      "!url.pathname.startsWith('/api/')",
      navigationIndex
    );
    const internalGuardIndex = runtimeCaching.indexOf(
      "!url.pathname.startsWith('/internal/')",
      apiGuardIndex
    );
    const cacheFirstIndex = runtimeCaching.indexOf("handler: 'CacheFirst'");
    expect(apiGuardIndex).toBeGreaterThan(navigationIndex);
    expect(internalGuardIndex).toBeGreaterThan(apiGuardIndex);
    expect(internalGuardIndex).toBeLessThan(cacheFirstIndex);

    const unprotectedRuntime = runtimeCaching
      .replace(/!url\.pathname\.startsWith\('\/api\/'\)/g, '')
      .replace(/!url\.pathname\.startsWith\('\/internal\/'\)/g, '');
    expect(unprotectedRuntime).not.toContain('/api');
    expect(unprotectedRuntime).not.toContain('/internal');
    expect(unprotectedRuntime).not.toMatch(/cacheName: [^\n]*(api|internal)/i);

    expect(runtimeCaching).toContain('networkTimeoutSeconds: 3');
    expect(runtimeCaching).toContain("url.pathname.startsWith('/assets/')");
    expect(runtimeCaching).toContain("url.pathname.startsWith('/libs/')");
    expect(runtimeCaching).toContain('handler: \'CacheFirst\'');
    expect(runtimeCaching).toContain('maxAgeSeconds: 60 * 60 * 24 * 100');
  });

  it('injects the package version and strictly validates APP_ENV at build time', () => {
    const config = readSource('../vite.config.ts');

    expect(config).toContain(
      "readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')"
    );
    expect(config).toContain('const appVersion = packageJson.version;');
    expect(config).toContain('defineConfig(({ command }) =>');
    expect(config).toContain(
      "const rawAppEnv = process.env.APP_ENV ?? (command === 'serve' ? 'test' : undefined);"
    );
    expect(config).toContain(
      "rawAppEnv !== 'test' && rawAppEnv !== 'product'"
    );
    expect(config).toContain('throw new Error(');
    expect(config).toContain('__APP_VERSION__: JSON.stringify(appVersion)');
    expect(config).toContain('APP_ENV: JSON.stringify(appEnv)');

    const declarations = readSource('../src/vite-env.d.ts');
    expect(declarations).toContain('/// <reference types="vite-plugin-pwa/client" />');
    expect(declarations).toContain('declare const __APP_VERSION__: string;');
    expect(declarations).toContain("declare const APP_ENV: 'test' | 'product';");
  });

  it('defaults local serve to the test identity and pins Playwright to it', () => {
    const config = readSource('../vite.config.ts');
    const rootPlaywright = readSource('../../playwright.config.ts');
    const frontendPlaywright = readSource('../playwright.config.ts');

    expect(config).toContain("command === 'serve' ? 'test' : undefined");
    for (const playwright of [rootPlaywright, frontendPlaywright]) {
      expect(playwright).toContain("APP_ENV: 'test'");
    }

    const deployDocs = readSource('../../deploy/README.md');
    expect(deployDocs).toContain('前端开发服务器默认使用测试环境标识');
  });

  it('gives each environment unique names, theme colors, manifest ids and icon filenames', () => {
    const config = readSource('../vite.config.ts');

    for (const fragment of [
      "name: 'Dream 测试'",
      "shortName: 'Dream Test'",
      "themeColor: '#f59e0b'",
      "manifestId: '/dream-test/'",
      "icon192: '/icons/pwa-192-test-v1.png'",
      "icon512: '/icons/pwa-512-test-v1.png'",
      "appleIcon: '/icons/apple-touch-test-v1.png'",
      "name: 'Dream 教务排课'",
      "shortName: 'Dream'",
      "themeColor: '#0f172a'",
      "manifestId: '/dream-product/'",
      "icon192: '/icons/pwa-192-v1.png'",
      "icon512: '/icons/pwa-512-v1.png'",
      "appleIcon: '/icons/apple-touch-v1.png'",
      'id: identity.manifestId',
      "lang: 'zh-CN',",
      'name: identity.name',
      'short_name: identity.shortName',
      'theme_color: identity.themeColor',
      'src: identity.icon192',
      'src: identity.icon512',
      '.replace(/__APP_NAME__/g, identity.name)',
      '.replace(/__APP_THEME_COLOR__/g, identity.themeColor)',
      '.replace(/__APP_TOUCH_ICON__/g, identity.appleIcon)',
    ]) {
      expect(config).toContain(fragment);
    }
  });

  it('declares Apple mobile metadata without a hand-written manifest link', () => {
    const html = readSource('../index.html');

    expect(html).toContain('href="/vite.svg"');
    for (const fragment of [
      'name="apple-mobile-web-app-capable"',
      'name="apple-mobile-web-app-status-bar-style"',
      'name="apple-mobile-web-app-title"',
      'rel="apple-touch-icon"',
      'name="theme-color"',
    ]) {
      expect(html).toContain(fragment);
    }
    expect(html).toContain('content="__APP_NAME__"');
    expect(html).toContain('href="__APP_TOUCH_ICON__"');
    expect(html).toContain('content="__APP_THEME_COLOR__"');
    expect(html).not.toMatch(/<link[^>]+manifest/i);
  });

  it('compile-time gates the test-env banner and keeps product identity free of test labels', () => {
    const config = readSource('../vite.config.ts');
    const app = readSource('../src/App.vue');
    const uiLogic = readSource('../src/utils/pwaUiLogic.ts');

    expect(config).toContain('defineConfig(({ command }) =>');
    expect(config).toContain(
      "const rawAppEnv = process.env.APP_ENV ?? (command === 'serve' ? 'test' : undefined);"
    );
    expect(config).toContain("rawAppEnv !== 'test' && rawAppEnv !== 'product'");
    expect(config).toContain('APP_ENV: JSON.stringify(appEnv)');
    expect(uiLogic).toContain("return appEnv === 'test'");
    expect(app).toContain('shouldShowTestEnvBanner(');
    expect(app).toContain('data-testid="test-env-banner"');

    const productStart = config.indexOf('product: {');
    expect(productStart).toBeGreaterThan(-1);
    const productIdentity = config.slice(productStart, productStart + 500);
    expect(productIdentity).toContain("name: 'Dream 教务排课'");
    expect(productIdentity).toContain("manifestId: '/dream-product/'");
    expect(productIdentity).not.toContain('测试');
  });

  it('ships versioned environment-specific icon assets in all required sizes', () => {
    const iconsDir = path.resolve(__dirname, '../public/icons');
    const expectedIcons = [
      ['pwa-192-v1.png', 192],
      ['pwa-512-v1.png', 512],
      ['pwa-192-test-v1.png', 192],
      ['pwa-512-test-v1.png', 512],
      ['apple-touch-v1.png', 180],
      ['apple-touch-test-v1.png', 180],
    ] as const;

    expect(fs.readdirSync(iconsDir).filter((name) => name.endsWith('.png')).sort()).toEqual(
      expectedIcons.map(([name]) => name).sort()
    );

    for (const [filename, size] of expectedIcons) {
      expect(pngDimensions(`../public/icons/${filename}`)).toEqual([size, size]);
    }
  });
});
