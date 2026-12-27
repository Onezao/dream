/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { VitePWA } from 'vite-plugin-pwa';

type AppEnv = 'test' | 'product';

interface EnvIdentity {
  name: string;
  shortName: string;
  themeColor: string;
  backgroundColor: string;
  manifestId: string;
  icon192: string;
  icon512: string;
  appleIcon: string;
}

const packageJson = JSON.parse(
  readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')
) as { version: string };
const appVersion = packageJson.version;

const envIdentity: Record<AppEnv, EnvIdentity> = {
  test: {
    name: 'Dream 测试',
    shortName: 'Dream Test',
    themeColor: '#f59e0b',
    backgroundColor: '#fffbeb',
    manifestId: '/dream-test/',
    icon192: '/icons/pwa-192-test-v1.png',
    icon512: '/icons/pwa-512-test-v1.png',
    appleIcon: '/icons/apple-touch-test-v1.png',
  },
  product: {
    name: 'DreamVip',
    shortName: 'DreamVip',
    themeColor: '#0f172a',
    backgroundColor: '#ffffff',
    manifestId: '/dream-product/',
    icon192: '/icons/pwa-192-v2.png',
    icon512: '/icons/pwa-512-v2.png',
    appleIcon: '/icons/apple-touch-v2.png',
  },
};

// Local development always uses the test identity; builds still must name the
// environment explicitly so a release artifact can never be ambiguous.
export default defineConfig(({ command }) => {
  const rawAppEnv = process.env.APP_ENV ?? (command === 'serve' ? 'test' : undefined);
  if (rawAppEnv !== 'test' && rawAppEnv !== 'product') {
    throw new Error(`Invalid APP_ENV "${rawAppEnv ?? ''}". Expected "test" or "product".`);
  }
  const appEnv: AppEnv = rawAppEnv;
  const identity = envIdentity[appEnv];

  const htmlEnvPlugin: Plugin = {
    name: 'dream-html-env',
    transformIndexHtml(html) {
      return html
        .replace(/__APP_NAME__/g, identity.name)
        .replace(/__APP_THEME_COLOR__/g, identity.themeColor)
        .replace(/__APP_TOUCH_ICON__/g, identity.appleIcon);
    },
  };

  return {
    plugins: [
      vue(),
      htmlEnvPlugin,
      VitePWA({
        filename: 'sw.js',
        manifestFilename: 'manifest.webmanifest',
        registerType: 'autoUpdate',
        injectRegister: null,
        manifest: {
          id: identity.manifestId,
          lang: 'zh-CN',
          name: identity.name,
          short_name: identity.shortName,
          theme_color: identity.themeColor,
          background_color: identity.backgroundColor,
          start_url: '/',
          scope: '/',
          display: 'standalone',
          icons: [
            {
              src: identity.icon192,
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any maskable',
            },
            {
              src: identity.icon512,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable',
            },
          ],
        },
        workbox: {
          clientsClaim: true,
          skipWaiting: true,
          cleanupOutdatedCaches: true,
          cacheId: `dream-${appEnv}-${appVersion}`,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/internal\//],
          globPatterns: ['index.html', 'assets/**/*.{js,css}', 'icons/*.png', 'vite.svg'],
          runtimeCaching: [
            {
              method: 'GET',
              urlPattern: ({ request, url }: { request: Request; url: URL }) =>
                request.mode === 'navigate' &&
                !url.pathname.startsWith('/api/') &&
                !url.pathname.startsWith('/internal/'),
              handler: 'NetworkFirst',
              options: {
                networkTimeoutSeconds: 3,
                cacheName: `${appEnv}-dream-navigation-${appVersion}`,
                cacheableResponse: { statuses: [200] },
              },
            },
            {
              method: 'GET',
              urlPattern: ({ url }: { url: URL }) =>
                url.pathname.startsWith('/assets/') || url.pathname.startsWith('/libs/'),
              handler: 'CacheFirst',
              options: {
                cacheName: `${appEnv}-dream-assets-${appVersion}`,
                expiration: { maxEntries: 256, maxAgeSeconds: 60 * 60 * 24 * 100 },
                cacheableResponse: { statuses: [200] },
              },
            },
          ],
        },
        devOptions: { enabled: false },
      }),
    ],
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      APP_ENV: JSON.stringify(appEnv),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      port: 5173,
      host: '0.0.0.0',
      proxy: {
        '/api/sse/v1': {
          target: process.env.VITE_SSE_PROXY_TARGET || 'http://localhost:8080',
          changeOrigin: true,
        },
        '/api': {
          target: 'http://localhost:8070',
          changeOrigin: true,
        },
      },
    },
  };
});
