/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { detectPwaInstallEnv, type PwaInstallEnv } from './pwaInstallEnv';

/**
 * Reads only the browser globals needed for the install guide and hands them to
 * the pure detector. The detector itself stays free of browser dependencies.
 */
export function readBrowserInstallEnv(canPromptNative: boolean): PwaInstallEnv {
  let displayModeStandalone = false;
  try {
    displayModeStandalone =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches;
  } catch {
    // Browsers without matchMedia simply use the standalone navigator flag.
  }

  if (typeof navigator === 'undefined') {
    return detectPwaInstallEnv({ displayModeStandalone, canPromptNative });
  }

  const nav = navigator as Navigator & { standalone?: boolean };
  return detectPwaInstallEnv({
    userAgent: nav.userAgent,
    navigatorStandalone: nav.standalone,
    displayModeStandalone,
    canPromptNative,
  });
}
