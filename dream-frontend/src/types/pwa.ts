/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { AppUpdateResult, WriteKind } from '@/utils/pwaLifecycle';
import type { InstallGuideVariant, PwaInstallEnv } from '@/utils/pwaInstallEnv';

/** Result of the browser's native install choice. */
export interface BeforeInstallPromptChoice {
  outcome: 'accepted' | 'dismissed';
  platform?: string;
}

/**
 * Deferred native install capability. Captured by the browser adapter and
 * consumed explicitly by the install guide; no UI is triggered on capture.
 */
export interface BeforeInstallPromptEvent extends Event {
  readonly userChoice: Promise<BeforeInstallPromptChoice>;
  prompt(): Promise<void>;
}

export type { PwaInstallEnv, InstallGuideVariant, AppUpdateResult, WriteKind };
export type { PwaBrowserVendor } from '@/utils/pwaInstallEnv';

/** Shared aliases so UI code does not depend on individual utility modules. */
export type PwaInstallEnvironment = PwaInstallEnv;
export type PwaUpdateResult = AppUpdateResult;

export type PwaInstallEventType = 'beforeinstallprompt' | 'appinstalled';

/** Observable install state snapshot; deliberately free of browser event objects. */
export interface PwaInstallState {
  isInstalled: boolean;
  hasPendingPrompt: boolean;
}

export interface PwaInstallStateEvent extends PwaInstallState {
  type: PwaInstallEventType;
}

export type PwaInstallEventListener = (event: PwaInstallStateEvent) => void;
