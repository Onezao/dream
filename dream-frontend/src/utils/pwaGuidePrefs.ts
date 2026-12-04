/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { PWA_INSTALL_GUIDE_DISMISSED_AT_KEY } from './pwaInstallEnv';

/** Reads the stored dismissal time; blocked or unavailable storage returns null. */
export function readGuideDismissedAt(): string | null {
  try {
    return globalThis.localStorage?.getItem(PWA_INSTALL_GUIDE_DISMISSED_AT_KEY) ?? null;
  } catch {
    return null;
  }
}

/** Starts a fresh 7-day suppression window from the current interaction. */
export function suppressInstallGuide(nowMs: number = Date.now()): void {
  try {
    globalThis.localStorage?.setItem(PWA_INSTALL_GUIDE_DISMISSED_AT_KEY, String(nowMs));
  } catch {
    // Storage blocked: the guide still closes for this page visit.
  }
}
