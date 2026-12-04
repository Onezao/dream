/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

/**
 * Build-injected application version.
 *
 * `__APP_VERSION__` is replaced by Vite `define` in real builds; it is absent in
 * the Jest/node environment, so the typeof guard is required to avoid a
 * ReferenceError. Callers must use this constant instead of hard-coded versions.
 */
export const APP_VERSION: string =
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__.length > 0
    ? __APP_VERSION__
    : 'dev';
