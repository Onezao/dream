/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { AppUpdateResult } from './pwaLifecycle';
import {
  isGuideSuppressed,
  resolveInstallGuideVariant,
  type InstallGuideVariant,
  type PwaInstallEnv,
} from './pwaInstallEnv';

/** Pure copy keys keep the guide's branch resolution testable without a DOM. */
export const GUIDE_STEP_KEYS: Record<InstallGuideVariant, string[]> = {
  wechat: ['pwaInstall.stepsWechatBrowser', 'pwaInstall.stepsWechatThen'],
  ios: ['pwaInstall.stepsIosShare', 'pwaInstall.stepsIosAdd'],
  'ios-chrome': ['pwaInstall.stepsIosChromeShare', 'pwaInstall.stepsIosChromeAdd'],
  android: ['pwaInstall.stepsNative'],
  samsung: ['pwaInstall.stepsSamsung'],
  xiaomi: ['pwaInstall.stepsXiaomi'],
  huawei: ['pwaInstall.stepsHuawei'],
  vivo: ['pwaInstall.stepsVivo'],
  oppo: ['pwaInstall.stepsOppo'],
  'android-chrome': ['pwaInstall.stepsAndroidChrome'],
  desktop: ['pwaInstall.stepsDesktop'],
  generic: ['pwaInstall.stepsGeneric'],
};

/** Structured per-device/browser tutorial bullets shown under the numbered steps. */
export const GUIDE_TUTORIAL_KEYS: Record<InstallGuideVariant, string[]> = {
  wechat: [
    'pwaInstall.tutorialWechatMenu',
    'pwaInstall.tutorialWechatIos',
    'pwaInstall.tutorialWechatAndroid',
  ],
  ios: [
    'pwaInstall.tutorialIosSafari',
    'pwaInstall.tutorialIosShareScroll',
    'pwaInstall.tutorialIosName',
  ],
  'ios-chrome': [
    'pwaInstall.tutorialIosChromeShare',
    'pwaInstall.tutorialIosChromeMenu',
    'pwaInstall.tutorialIosChromeDone',
  ],
  android: [
    'pwaInstall.tutorialNativeConfirm',
    'pwaInstall.tutorialNativeFallback',
    'pwaInstall.tutorialPermission',
  ],
  samsung: [
    'pwaInstall.tutorialSamsungMenu',
    'pwaInstall.tutorialSamsungAlternate',
    'pwaInstall.tutorialPermission',
  ],
  xiaomi: [
    'pwaInstall.tutorialXiaomiMenu',
    'pwaInstall.tutorialMenuAlternates',
    'pwaInstall.tutorialPermission',
  ],
  huawei: [
    'pwaInstall.tutorialHuaweiMenu',
    'pwaInstall.tutorialMenuAlternates',
    'pwaInstall.tutorialPermission',
  ],
  vivo: [
    'pwaInstall.tutorialVivoMenu',
    'pwaInstall.tutorialMenuAlternates',
    'pwaInstall.tutorialPermission',
  ],
  oppo: [
    'pwaInstall.tutorialOppoMenu',
    'pwaInstall.tutorialMenuAlternates',
    'pwaInstall.tutorialPermission',
  ],
  'android-chrome': [
    'pwaInstall.tutorialAndroidChromeMenu',
    'pwaInstall.tutorialMenuAlternates',
    'pwaInstall.tutorialPermission',
  ],
  desktop: [
    'pwaInstall.tutorialDesktopMenu',
    'pwaInstall.tutorialDesktopAddressBar',
    'pwaInstall.tutorialDesktopSafari',
  ],
  generic: [
    'pwaInstall.tutorialGenericMenu',
    'pwaInstall.tutorialMenuAlternates',
    'pwaInstall.tutorialPermission',
  ],
};

export interface InstallHintVisibilityInput {
  isStandalone: boolean;
  isInstalled: boolean;
  storedDismissedAt: unknown;
  nowMs?: number;
}

/** The inline hint is the only automatic install surface, and is strictly gated. */
export function shouldShowInstallHint(input: InstallHintVisibilityInput): boolean {
  if (input.isStandalone || input.isInstalled) return false;
  return !isGuideSuppressed(input.storedDismissedAt, input.nowMs);
}

export interface GuidePresentation {
  variant: InstallGuideVariant;
  canInstallNatively: boolean;
  stepKeys: string[];
  tutorialKeys: string[];
  primaryCopyKey: 'pwaInstall.install' | 'pwaInstall.gotIt';
}

/**
 * Native install is offered only while the guide is open and a deferred prompt
 * was captured. WeChat and all iOS browsers always keep their manual
 * instructions.
 */
export function resolveGuidePresentation(input: {
  visible: boolean;
  env: PwaInstallEnv;
}): GuidePresentation {
  const variant = resolveInstallGuideVariant(input.env);
  const canInstallNatively =
    input.visible &&
    input.env.canPromptNative &&
    variant !== 'wechat' &&
    variant !== 'ios' &&
    variant !== 'ios-chrome';

  return {
    variant,
    canInstallNatively,
    stepKeys: GUIDE_STEP_KEYS[variant],
    tutorialKeys: GUIDE_TUTORIAL_KEYS[variant],
    primaryCopyKey: canInstallNatively ? 'pwaInstall.install' : 'pwaInstall.gotIt',
  };
}

export interface UpdateNotice {
  copyKey:
    | 'pwaUpdate.updateAvailable'
    | 'pwaUpdate.updateCurrent'
    | 'pwaUpdate.updateUnavailable';
  theme: 'success' | 'error';
}

/** Maps the four lifecycle results to the three user-facing outcomes. */
export function resolveUpdateNotice(result: AppUpdateResult): UpdateNotice {
  if (result === 'available') {
    return { copyKey: 'pwaUpdate.updateAvailable', theme: 'success' };
  }
  if (result === 'current') {
    return { copyKey: 'pwaUpdate.updateCurrent', theme: 'success' };
  }
  return { copyKey: 'pwaUpdate.updateUnavailable', theme: 'error' };
}

/** Compile-time APP_ENV is the only banner switch; production never renders it. */
export function shouldShowTestEnvBanner(appEnv: 'test' | 'product' | undefined): boolean {
  return appEnv === 'test';
}
