/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

/** Browser family recognised by the installation guide. */
export type PwaBrowserVendor =
  | 'wechat'
  | 'samsung'
  | 'safari'
  | 'chrome'
  | 'xiaomi'
  | 'huawei'
  | 'vivo'
  | 'oppo'
  | 'unknown';

/** User-facing guide variant, resolved in strict priority order. */
export type InstallGuideVariant =
  | 'wechat'
  | 'ios'
  | 'ios-chrome'
  | 'android'
  | 'samsung'
  | 'xiaomi'
  | 'huawei'
  | 'vivo'
  | 'oppo'
  | 'android-chrome'
  | 'desktop'
  | 'generic';

/** All inputs are supplied by the caller; this module never reads browser globals. */
export interface PwaInstallEnvInput {
  userAgent?: string | null;
  navigatorStandalone?: boolean;
  displayModeStandalone?: boolean;
  canPromptNative?: boolean;
}

export interface PwaInstallEnv {
  isStandalone: boolean;
  isWechat: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  isDesktop: boolean;
  vendor: PwaBrowserVendor;
  canPromptNative: boolean;
}

/** localStorage key holding the guide dismissal timestamp (milliseconds). */
export const PWA_INSTALL_GUIDE_DISMISSED_AT_KEY =
  'dream_pwa_install_guide_dismissed_at';

/** Alias kept for callers that prefer the generic suppression-key naming. */
export const INSTALL_GUIDE_SUPPRESSION_KEY = PWA_INSTALL_GUIDE_DISMISSED_AT_KEY;

/** 7 days = 168 hours. */
export const GUIDE_SUPPRESSION_MS = 7 * 24 * 60 * 60 * 1000;

function detectVendor(userAgent: string, isWechat: boolean): PwaBrowserVendor {
  if (isWechat) return 'wechat';
  // Browser-specific tokens always win so Chrome/Edge on a vendor-branded
  // device is not mistaken for the vendor's own browser.
  if (/SamsungBrowser/i.test(userAgent)) return 'samsung';
  if (/MiuiBrowser/i.test(userAgent)) return 'xiaomi';
  if (/HuaweiBrowser/i.test(userAgent)) return 'huawei';
  if (/VivoBrowser/i.test(userAgent)) return 'vivo';
  if (/OppoBrowser/i.test(userAgent)) return 'oppo';
  if (/CriOS|Chrome|Chromium/i.test(userAgent)) return 'chrome';
  if (/Safari/i.test(userAgent)) return 'safari';
  // Bare device-brand tokens are a fallback only when no browser token matched.
  if (/MIUI|MIX|Redmi|XiaoMi|MiPad/i.test(userAgent)) return 'xiaomi';
  if (/Huawei|Honor|EMUI|HarmonyOS/i.test(userAgent)) return 'huawei';
  if (/vivo/i.test(userAgent)) return 'vivo';
  if (/OPPO|Realme/i.test(userAgent)) return 'oppo';
  return 'unknown';
}

/**
 * Derive installation capability flags from explicit inputs only.
 * No `navigator`, `window` or other browser global is read here.
 */
export function detectPwaInstallEnv(
  input: PwaInstallEnvInput = {}
): PwaInstallEnv {
  const userAgent = typeof input.userAgent === 'string' ? input.userAgent : '';
  const isWechat = /MicroMessenger|wxwork/i.test(userAgent);
  const isIOS = /iPhone|iPad|iPod/i.test(userAgent);
  const isAndroid = !isIOS && /Android/i.test(userAgent);
  const isStandalone = input.navigatorStandalone === true || input.displayModeStandalone === true;

  return {
    isStandalone,
    isWechat,
    isIOS,
    isAndroid,
    isDesktop:
      !isIOS && !isAndroid && /Windows NT|Macintosh|X11|Linux/i.test(userAgent),
    vendor: detectVendor(userAgent, isWechat),
    // An installed app cannot be installed again, and WeChat must always show
    // the "open in browser" instructions before any native install action.
    canPromptNative: input.canPromptNative === true && !isStandalone && !isWechat,
  };
}

/**
 * Priority is fixed: Wechat -> iOS (iOS Chrome -> `ios-chrome`, all other iOS
 * browsers -> `ios`) -> Android native -> Samsung Internet ->
 * Chinese vendor browsers -> Android Chrome/Chromium -> desktop -> generic.
 * A Samsung browser with native install capability takes the earlier
 * Android-native branch; otherwise it receives the Samsung-specific manual
 * menu steps. Android browsers whose vendor cannot be identified fall back to
 * the generic manual steps.
 */
export function resolveInstallGuideVariant(env: PwaInstallEnv): InstallGuideVariant {
  if (env.isWechat) return 'wechat';
  if (env.isIOS) return env.vendor === 'chrome' ? 'ios-chrome' : 'ios';
  if (env.isAndroid && env.canPromptNative) return 'android';
  if (env.vendor === 'samsung') return env.canPromptNative ? 'android' : 'samsung';
  if (env.vendor === 'xiaomi') return 'xiaomi';
  if (env.vendor === 'huawei') return 'huawei';
  if (env.vendor === 'vivo') return 'vivo';
  if (env.vendor === 'oppo') return 'oppo';
  if (env.isAndroid && env.vendor === 'chrome') return 'android-chrome';
  if (env.isDesktop) return 'desktop';
  return 'generic';
}

function toTimestamp(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * A dismissal is active for exactly 168 hours; at the boundary it has expired.
 * Invalid stored values (or an invalid `nowMs`) are treated as not suppressed.
 */
export function isGuideSuppressed(storedAtMs: unknown, nowMs: number = Date.now()): boolean {
  if (!Number.isFinite(nowMs) || nowMs < 0) return false;
  const stored = toTimestamp(storedAtMs);
  if (stored === null) return false;
  const elapsed = nowMs - stored;
  return elapsed >= 0 && elapsed < GUIDE_SUPPRESSION_MS;
}
