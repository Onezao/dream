/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { execSync } from 'node:child_process';
import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['cjs'],
  target: 'node20',
  splitting: false,
  clean: true,
  sourcemap: false,
  dts: false,
  minify: true,
  bundle: true,
  external: [
    'pg',
    'zod',
    '@fastify/cors',
    'fastify',
    '@topeetop/auth-core',
    '@topeetop/dream-core',
    '@topeetop/delivery-client',
    '@topeetop/shared-core',
    '@topeetop/env-secure-conf',
    '@topeetop/sse-core',
    '@topeetop/task-relay-client',
  ],
  onSuccess: async () => {
    if (process.env.SKIP_OBFUSCATION === 'true') {
      return;
    }
    execSync(
      'npx javascript-obfuscator dist/index.js --output dist/index.js --compact true --string-array true --string-array-rotate true --string-array-threshold 0.75',
      { stdio: 'inherit' }
    );
  },
});
