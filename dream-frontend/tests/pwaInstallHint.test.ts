/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n from '../src/i18n';
import { readGuideDismissedAt, suppressInstallGuide } from '../src/utils/pwaGuidePrefs';
import {
  detectPwaInstallEnv,
  GUIDE_SUPPRESSION_MS,
  PWA_INSTALL_GUIDE_DISMISSED_AT_KEY,
  type PwaInstallEnv,
} from '../src/utils/pwaInstallEnv';
import {
  GUIDE_STEP_KEYS,
  GUIDE_TUTORIAL_KEYS,
  resolveGuidePresentation,
  shouldShowInstallHint,
} from '../src/utils/pwaUiLogic';

const ROOT = path.resolve(__dirname, '..');

function read(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

function listVueFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return listVueFiles(fullPath);
    return entry.isFile() && entry.name.endsWith('.vue') ? [fullPath] : [];
  });
}

describe('PWA install hint and guide wiring', () => {
  it('renders the inline hint only from the My page and reuses Dream primitives', () => {
    const hint = read('src/components/PwaInstallHint.vue');
    const profile = read('src/views/ProfileView.vue');

    expect(hint).toContain('data-testid="pwa-install-hint"');
    expect(hint).toContain('data-testid="pwa-install-hint-view"');
    expect(hint).toContain('data-testid="pwa-install-hint-dismiss"');
    expect(hint).toContain('<DreamCard');
    expect(hint).toContain('<DreamButton');
    expect(hint).toContain('shouldShowInstallHint');
    expect(hint).toContain('getPwaInstallState().isInstalled || env.isStandalone');
    expect(hint).toContain('suppressInstallGuide');
    expect(hint).not.toContain('<style');
    expect(hint).not.toContain('fixed inset-0');

    expect(profile).toContain('<PwaInstallHint');
    const otherViews = listVueFiles(path.join(ROOT, 'src/views')).filter(
      (file) => path.basename(file) !== 'ProfileView.vue'
    );
    for (const file of otherViews) {
      expect(fs.readFileSync(file, 'utf8')).not.toContain('<PwaInstallHint');
    }
  });

  it('keeps the guide controlled, responsive, and driven by the deferred prompt', () => {
    const guide = read('src/components/PwaInstallGuide.vue');

    expect(guide).toContain('visible: boolean');
    expect(guide).toContain("'update:visible': [value: boolean]");
    expect(guide).toContain('DreamBottomSheet');
    expect(guide).toContain('DreamModal');
    expect(guide).toContain('takePendingInstallPrompt()');
    expect(guide).toContain('promptEvent.prompt()');
    expect(guide).toContain('promptEvent.userChoice');
    expect(guide).toContain('subscribeInstallEvents');
    expect(guide).toContain('suppressInstallGuide');
    expect(guide).toContain('pwaInstall.gotIt');
    expect(guide).toContain('data-testid="pwa-install-guide-tutorial"');
    expect(guide).toContain("t('pwaInstall.tutorialTitle')");
    expect(guide).toContain('tutorialKeys');
    expect(guide).not.toContain('fixed inset-0');
    expect(guide).not.toContain('<style');
  });

  it('separates suppression on dismiss from install confirmation', () => {
    const guide = read('src/components/PwaInstallGuide.vue');
    const profile = read('src/views/ProfileView.vue');

    expect(guide).toContain('suppressOnClose?: boolean');
    expect(guide).toContain('if (props.suppressOnClose) suppressInstallGuide()');
    expect(guide).toContain('INSTALL_CONFIRMATION_TIMEOUT_MS');
    expect(guide).toContain('waitForInstallConfirmation()');
    expect(profile).toContain(':suppress-on-close="installGuideFromHint"');
    expect(profile).toContain('@click="installGuideVisible = true"');

    const acceptedBranch = guide.slice(
      guide.indexOf("choice.outcome === 'accepted'"),
      guide.indexOf('} else {', guide.indexOf("choice.outcome === 'accepted'"))
    );
    expect(acceptedBranch).not.toContain('markInstalled()');
  });

  it('registers the app once before Vue mounts', () => {
    const main = read('src/main.ts');
    const registerIndex = main.indexOf('registerPwa()');
    expect(main).toContain("import { registerPwa } from './pwa/registerPwa'");
    expect(registerIndex).toBeGreaterThan(-1);
    expect(registerIndex).toBeLessThan(main.indexOf("app.mount('#app')"));
    expect(main.indexOf('registerPwa()')).toBe(registerIndex);
  });
});

describe('Install hint visibility behavior (pure state machine)', () => {
  const now = 1_700_000_000_000;

  it('hides the hint when already installed or opened from the desktop icon', () => {
    expect(
      shouldShowInstallHint({
        isStandalone: true,
        isInstalled: false,
        storedDismissedAt: null,
        nowMs: now,
      })
    ).toBe(false);
    expect(
      shouldShowInstallHint({
        isStandalone: false,
        isInstalled: true,
        storedDismissedAt: null,
        nowMs: now,
      })
    ).toBe(false);
  });

  it('suppresses for exactly 168 hours and expires at the boundary', () => {
    const base = {
      isStandalone: false,
      isInstalled: false,
      nowMs: now,
    };

    expect(shouldShowInstallHint({ ...base, storedDismissedAt: null })).toBe(true);
    expect(
      shouldShowInstallHint({ ...base, storedDismissedAt: now - GUIDE_SUPPRESSION_MS + 1 })
    ).toBe(false);
    expect(
      shouldShowInstallHint({ ...base, storedDismissedAt: String(now - 1_000) })
    ).toBe(false);
    expect(
      shouldShowInstallHint({ ...base, storedDismissedAt: now - GUIDE_SUPPRESSION_MS })
    ).toBe(true);
    expect(shouldShowInstallHint({ ...base, storedDismissedAt: now + 1_000 })).toBe(true);
    expect(shouldShowInstallHint({ ...base, storedDismissedAt: 'not-a-time' })).toBe(true);
  });

  it('writes and reads the suppression timestamp with an injected storage', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
      },
    });

    try {
      suppressInstallGuide(42_000);
      expect(store.get(PWA_INSTALL_GUIDE_DISMISSED_AT_KEY)).toBe('42000');
      expect(readGuideDismissedAt()).toBe('42000');
      expect(
        shouldShowInstallHint({
          isStandalone: false,
          isInstalled: false,
          storedDismissedAt: readGuideDismissedAt(),
          nowMs: 42_000 + GUIDE_SUPPRESSION_MS - 1,
        })
      ).toBe(false);
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});

describe('Install guide presentation behavior (pure branch resolution)', () => {
  function envFor(userAgent: string, canPromptNative: boolean): PwaInstallEnv {
    return detectPwaInstallEnv({ userAgent, canPromptNative });
  }

  const cases: Array<{
    name: string;
    userAgent: string;
    canPromptNative: boolean;
    variant: string;
    native: boolean;
    firstStep: string;
    firstTutorial: string;
    primaryCopyKey: string;
  }> = [
    {
      name: 'WeChat keeps browser-open steps even with a deferred prompt',
      userAgent: 'Mozilla/5.0 (iPhone) MicroMessenger/8.0',
      canPromptNative: true,
      variant: 'wechat',
      native: false,
      firstStep: 'pwaInstall.stepsWechatBrowser',
      firstTutorial: 'pwaInstall.tutorialWechatMenu',
      primaryCopyKey: 'pwaInstall.gotIt',
    },
    {
      name: 'iOS Safari uses manual share steps',
      userAgent: 'Mozilla/5.0 (iPhone) AppleWebKit/605 Safari/605',
      canPromptNative: false,
      variant: 'ios',
      native: false,
      firstStep: 'pwaInstall.stepsIosShare',
      firstTutorial: 'pwaInstall.tutorialIosSafari',
      primaryCopyKey: 'pwaInstall.gotIt',
    },
    {
      name: 'iOS Chrome uses manual Chrome share steps',
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1',
      canPromptNative: true,
      variant: 'ios-chrome',
      native: false,
      firstStep: 'pwaInstall.stepsIosChromeShare',
      firstTutorial: 'pwaInstall.tutorialIosChromeShare',
      primaryCopyKey: 'pwaInstall.gotIt',
    },
    {
      name: 'Android with a deferred prompt uses the native action',
      userAgent: 'Mozilla/5.0 (Linux; Android 13) Chrome/120',
      canPromptNative: true,
      variant: 'android',
      native: true,
      firstStep: 'pwaInstall.stepsNative',
      firstTutorial: 'pwaInstall.tutorialNativeConfirm',
      primaryCopyKey: 'pwaInstall.install',
    },
    {
      name: 'Samsung with native capability resolves to Android native',
      userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-S918B) SamsungBrowser/21',
      canPromptNative: true,
      variant: 'android',
      native: true,
      firstStep: 'pwaInstall.stepsNative',
      firstTutorial: 'pwaInstall.tutorialNativeConfirm',
      primaryCopyKey: 'pwaInstall.install',
    },
    {
      name: 'Samsung without native capability gets branded manual steps',
      userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-S918B) SamsungBrowser/21',
      canPromptNative: false,
      variant: 'samsung',
      native: false,
      firstStep: 'pwaInstall.stepsSamsung',
      firstTutorial: 'pwaInstall.tutorialSamsungMenu',
      primaryCopyKey: 'pwaInstall.gotIt',
    },
    {
      name: 'Xiaomi browser gets its own manual steps and tutorial',
      userAgent: 'Mozilla/5.0 (Linux; Android 13) MiuiBrowser/14',
      canPromptNative: false,
      variant: 'xiaomi',
      native: false,
      firstStep: 'pwaInstall.stepsXiaomi',
      firstTutorial: 'pwaInstall.tutorialXiaomiMenu',
      primaryCopyKey: 'pwaInstall.gotIt',
    },
    {
      name: 'Huawei browser gets its own manual steps and tutorial',
      userAgent: 'Mozilla/5.0 (Linux; Android 13) HuaweiBrowser/12',
      canPromptNative: false,
      variant: 'huawei',
      native: false,
      firstStep: 'pwaInstall.stepsHuawei',
      firstTutorial: 'pwaInstall.tutorialHuaweiMenu',
      primaryCopyKey: 'pwaInstall.gotIt',
    },
    {
      name: 'vivo browser gets its own manual steps and tutorial',
      userAgent: 'Mozilla/5.0 (Linux; Android 13) VivoBrowser/15',
      canPromptNative: false,
      variant: 'vivo',
      native: false,
      firstStep: 'pwaInstall.stepsVivo',
      firstTutorial: 'pwaInstall.tutorialVivoMenu',
      primaryCopyKey: 'pwaInstall.gotIt',
    },
    {
      name: 'OPPO browser gets its own manual steps and tutorial',
      userAgent: 'Mozilla/5.0 (Linux; Android 13) OppoBrowser/12',
      canPromptNative: false,
      variant: 'oppo',
      native: false,
      firstStep: 'pwaInstall.stepsOppo',
      firstTutorial: 'pwaInstall.tutorialOppoMenu',
      primaryCopyKey: 'pwaInstall.gotIt',
    },
    {
      name: 'Android Chrome without a deferred prompt gets manual Chrome steps',
      userAgent: 'Mozilla/5.0 (Linux; Android 13) Chrome/120',
      canPromptNative: false,
      variant: 'android-chrome',
      native: false,
      firstStep: 'pwaInstall.stepsAndroidChrome',
      firstTutorial: 'pwaInstall.tutorialAndroidChromeMenu',
      primaryCopyKey: 'pwaInstall.gotIt',
    },
    {
      name: 'Desktop with a deferred prompt keeps desktop steps and offers install',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120',
      canPromptNative: true,
      variant: 'desktop',
      native: true,
      firstStep: 'pwaInstall.stepsDesktop',
      firstTutorial: 'pwaInstall.tutorialDesktopMenu',
      primaryCopyKey: 'pwaInstall.install',
    },
    {
      name: 'Unknown environment falls back to generic manual steps',
      userAgent: 'custom-client',
      canPromptNative: false,
      variant: 'generic',
      native: false,
      firstStep: 'pwaInstall.stepsGeneric',
      firstTutorial: 'pwaInstall.tutorialGenericMenu',
      primaryCopyKey: 'pwaInstall.gotIt',
    },
  ];

  it.each(cases)('$name', (testCase) => {
    expect(
      resolveGuidePresentation({
        visible: true,
        env: envFor(testCase.userAgent, testCase.canPromptNative),
      })
    ).toEqual({
      variant: testCase.variant,
      canInstallNatively: testCase.native,
      stepKeys: expect.arrayContaining([testCase.firstStep]),
      tutorialKeys: expect.arrayContaining([testCase.firstTutorial]),
      primaryCopyKey: testCase.primaryCopyKey,
    });
  });

  it('never offers the native action while the guide is closed', () => {
    const env = envFor('Mozilla/5.0 (Linux; Android 13) Chrome/120', true);
    expect(resolveGuidePresentation({ visible: false, env }).canInstallNatively).toBe(false);
  });

  it('gives iOS Chrome two Chrome-specific steps and three tutorial bullets', () => {
    const env = envFor(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1',
      true
    );
    const presentation = resolveGuidePresentation({ visible: true, env });

    expect(presentation).toEqual({
      variant: 'ios-chrome',
      canInstallNatively: false,
      stepKeys: ['pwaInstall.stepsIosChromeShare', 'pwaInstall.stepsIosChromeAdd'],
      tutorialKeys: [
        'pwaInstall.tutorialIosChromeShare',
        'pwaInstall.tutorialIosChromeMenu',
        'pwaInstall.tutorialIosChromeDone',
      ],
      primaryCopyKey: 'pwaInstall.gotIt',
    });
    expect(presentation.tutorialKeys).toHaveLength(3);
  });

  it('gives every variant 2-4 concise tutorial bullets with a permission hint on Android', () => {
    for (const keys of Object.values(GUIDE_TUTORIAL_KEYS)) {
      expect(keys.length).toBeGreaterThanOrEqual(2);
      expect(keys.length).toBeLessThanOrEqual(4);
    }
    for (const variant of [
      'android',
      'samsung',
      'xiaomi',
      'huawei',
      'vivo',
      'oppo',
      'android-chrome',
    ] as const) {
      expect(GUIDE_TUTORIAL_KEYS[variant]).toContain('pwaInstall.tutorialPermission');
    }
  });

  it('ships every step and tutorial key in both locales', () => {
    for (const locale of ['zh-CN', 'en-US'] as const) {
      for (const keys of [
        ...Object.values(GUIDE_STEP_KEYS),
        ...Object.values(GUIDE_TUTORIAL_KEYS),
      ]) {
        for (const key of keys) {
          expect(i18n.global.te(key, locale)).toBe(true);
        }
      }
      expect(i18n.global.te('pwaInstall.tutorialTitle', locale)).toBe(true);
    }
  });
});
