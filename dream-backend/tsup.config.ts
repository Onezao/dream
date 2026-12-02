/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { execSync } from 'node:child_process';
import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/app.ts'],
  format: ['cjs'],
  target: 'node20',
  splitting: false,
  sourcemap: false,
  clean: true,
  minify: true,
  bundle: true,
  external: [
    'pg',
    'zod',
    '@fastify/cors',
    'fastify',
    'fastify-type-provider-zod',
    '@topeetop/dream-core',
    '@topeetop/shared-core',
    '@topeetop/security-core',
    '@topeetop/auth-core',
    '@topeetop/notification-client',
    '@topeetop/notification-core',
    '@topeetop/telemetry-core',
    '@topeetop/env-secure-conf',
  ],
  onSuccess: async () => {
    if (process.env.SKIP_OBFUSCATION === 'true') {
      return;
    }
    execSync(
      'npx javascript-obfuscator dist/app.js --output dist/app.js --compact true --string-array true --string-array-rotate true --string-array-threshold 0.75',
      { stdio: 'inherit' }
    );
  },
});
