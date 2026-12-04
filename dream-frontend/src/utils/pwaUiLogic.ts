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
  android: ['pwaInstall.stepsNative'],
  samsung: ['pwaInstall.stepsSamsung'],
  'chinese-browser': ['pwaInstall.stepsChinese'],
  desktop: ['pwaInstall.stepsDesktop'],
  generic: ['pwaInstall.stepsGeneric'],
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
  primaryCopyKey: 'pwaInstall.install' | 'pwaInstall.gotIt';
}

/**
 * Native install is offered only while the guide is open and a deferred prompt
 * was captured. WeChat and iOS always keep their manual instructions.
 */
export function resolveGuidePresentation(input: {
  visible: boolean;
  env: PwaInstallEnv;
}): GuidePresentation {
  const variant = resolveInstallGuideVariant(input.env);
  const canInstallNatively =
    input.visible && input.env.canPromptNative && variant !== 'wechat' && variant !== 'ios';

  return {
    variant,
    canInstallNatively,
    stepKeys: GUIDE_STEP_KEYS[variant],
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
