/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  GUIDE_SUPPRESSION_MS,
  INSTALL_GUIDE_SUPPRESSION_KEY,
  PWA_INSTALL_GUIDE_DISMISSED_AT_KEY,
  detectPwaInstallEnv,
  isGuideSuppressed,
  resolveInstallGuideVariant,
  type PwaInstallEnvInput,
} from '../src/utils/pwaInstallEnv';

const UA = {
  wechatOnIos:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.40(0x18002823) NetType/WIFI Language/zh_CN',
  iosSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  androidChrome:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  samsung:
    'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/21.0 Chrome/110.0.0.0 Mobile Safari/537.36',
  miui:
    'Mozilla/5.0 (Linux; Android 13; Mi 11) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/110.0.0.0 Mobile Safari/537.36 MiuiBrowser/15.0.0',
  huawei:
    'Mozilla/5.0 (Linux; Android 12; HUAWEI P50 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/100.0.4896.58 Mobile Safari/537.36 HuaweiBrowser/12.0.2',
  vivo:
    'Mozilla/5.0 (Linux; Android 13; V2219A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Mobile Safari/537.36 VivoBrowser/15.0.0',
  oppo:
    'Mozilla/5.0 (Linux; Android 13; CPH2451) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Mobile Safari/537.36 OppoBrowser/12.0.1',
  desktopSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
  unknown: 'custom-client/1.0',
} as const;

function envFor(input: PwaInstallEnvInput) {
  const env = detectPwaInstallEnv(input);
  return { env, variant: resolveInstallGuideVariant(env) };
}

describe('PWA install environment detection', () => {
  it('gives WeChat absolute priority even on iOS with a native prompt', () => {
    const { env, variant } = envFor({
      userAgent: UA.wechatOnIos,
      canPromptNative: true,
    });

    expect(env).toMatchObject({
      isWechat: true,
      isIOS: true,
      isAndroid: false,
      vendor: 'wechat',
      canPromptNative: false,
    });
    expect(variant).toBe('wechat');
  });

  it('detects standalone from either navigator.standalone or display-mode matchMedia', () => {
    expect(detectPwaInstallEnv({ userAgent: UA.iosSafari }).isStandalone).toBe(false);
    expect(
      detectPwaInstallEnv({ userAgent: UA.iosSafari, navigatorStandalone: true }).isStandalone
    ).toBe(true);
    expect(
      detectPwaInstallEnv({ userAgent: UA.iosSafari, displayModeStandalone: true }).isStandalone
    ).toBe(true);
    expect(
      detectPwaInstallEnv({
        userAgent: UA.iosSafari,
        displayModeStandalone: true,
        canPromptNative: true,
      }).canPromptNative
    ).toBe(false);
  });

  it('resolves iOS standalone and Android native branches before vendor browsers', () => {
    const ios = envFor({ userAgent: UA.iosSafari, navigatorStandalone: true });
    expect(ios.env.isIOS).toBe(true);
    expect(ios.variant).toBe('ios');

    const androidNative = envFor({ userAgent: UA.androidChrome, canPromptNative: true });
    expect(androidNative.env.isAndroid).toBe(true);
    expect(androidNative.env.canPromptNative).toBe(true);
    expect(androidNative.variant).toBe('android');

    const androidManual = envFor({ userAgent: UA.androidChrome });
    expect(androidManual.variant).toBe('generic');
  });

  it('detects Samsung Internet and uses its manual menu steps without native capability', () => {
    const { env, variant } = envFor({ userAgent: UA.samsung });
    expect(env).toMatchObject({
      isAndroid: true,
      isWechat: false,
      vendor: 'samsung',
      canPromptNative: false,
    });
    expect(variant).toBe('samsung');
  });

  it('prefers native installation for Samsung when the browser can prompt', () => {
    const { env, variant } = envFor({ userAgent: UA.samsung, canPromptNative: true });
    expect(env.canPromptNative).toBe(true);
    expect(variant).toBe('android');
  });

  it('holds WeChat and iOS above Samsung and Samsung above Chinese browsers', () => {
    expect(envFor({ userAgent: `${UA.samsung} MicroMessenger/8.0.40` }).variant).toBe('wechat');
    expect(envFor({ userAgent: `${UA.iosSafari} SamsungBrowser/21.0` }).variant).toBe('ios');
    expect(envFor({ userAgent: UA.samsung }).variant).toBe('samsung');
    expect(envFor({ userAgent: UA.miui }).variant).toBe('chinese-browser');
  });

  it.each([
    ['xiaomi', UA.miui],
    ['huawei', UA.huawei],
    ['vivo', UA.vivo],
    ['oppo', UA.oppo],
  ] as const)('routes the %s browser to the Chinese-browser guide', (vendor, userAgent) => {
    const { env, variant } = envFor({ userAgent });
    expect(env.vendor).toBe(vendor);
    expect(variant).toBe('chinese-browser');
  });

  it('keeps Android native above Chinese vendor browsers in the priority chain', () => {
    const { variant } = envFor({ userAgent: UA.miui, canPromptNative: true });
    expect(variant).toBe('android');
  });

  it('falls back to desktop and generic variants', () => {
    expect(envFor({ userAgent: UA.desktopSafari }).variant).toBe('desktop');
    const unknown = envFor({ userAgent: UA.unknown });
    expect(unknown.variant).toBe('generic');
    expect(unknown.env).toMatchObject({
      isStandalone: false,
      isWechat: false,
      isIOS: false,
      isAndroid: false,
      isDesktop: false,
      vendor: 'unknown',
      canPromptNative: false,
    });
  });

  it('tolerates missing and malformed inputs without reading browser globals', () => {
    expect(detectPwaInstallEnv()).toMatchObject({ isStandalone: false, vendor: 'unknown' });
    expect(detectPwaInstallEnv({ userAgent: null }).isDesktop).toBe(false);
    const env = detectPwaInstallEnv({ userAgent: UA.iosSafari, navigatorStandalone: undefined });
    expect(env.isStandalone).toBe(false);
    expect(Object.keys(env).sort()).toEqual(
      [
        'canPromptNative',
        'isAndroid',
        'isDesktop',
        'isIOS',
        'isStandalone',
        'isWechat',
        'vendor',
      ].sort()
    );
  });
});

describe('7-day installation guide suppression', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const NOW = 1_700_000_000_000;

  it('uses a 168-hour window with expiry exactly at the boundary', () => {
    expect(GUIDE_SUPPRESSION_MS).toBe(168 * 60 * 60 * 1000);
    expect(isGuideSuppressed(NOW - 6 * DAY, NOW)).toBe(true);
    expect(isGuideSuppressed(NOW - 7 * DAY + 1, NOW)).toBe(true);
    expect(isGuideSuppressed(NOW - 7 * DAY, NOW)).toBe(false);
    expect(isGuideSuppressed(NOW - 8 * DAY, NOW)).toBe(false);
    expect(isGuideSuppressed(NOW, NOW)).toBe(true);
  });

  it('accepts numeric strings from localStorage and rejects invalid stored values', () => {
    expect(isGuideSuppressed(String(NOW - DAY), NOW)).toBe(true);
    expect(isGuideSuppressed('   ', NOW)).toBe(false);
    for (const bad of [NaN, Infinity, -1, 'abc', '', null, undefined, {}, true, NOW + DAY]) {
      expect(isGuideSuppressed(bad, NOW)).toBe(false);
    }
    expect(isGuideSuppressed(NOW - DAY, NaN)).toBe(false);
    expect(isGuideSuppressed(NOW - DAY, -1)).toBe(false);
  });

  it('exports the single shared suppression key', () => {
    expect(PWA_INSTALL_GUIDE_DISMISSED_AT_KEY).toBe('dream_pwa_install_guide_dismissed_at');
    expect(INSTALL_GUIDE_SUPPRESSION_KEY).toBe(PWA_INSTALL_GUIDE_DISMISSED_AT_KEY);
  });
});
