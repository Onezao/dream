/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { registerSW } from 'virtual:pwa-register';
import {
  beginWrite as beginPwaWrite,
  checkForAppUpdate,
  createReloadGuard,
  pwaWriteTracker,
  shouldReloadOnControllerChange,
  type AppUpdateResult,
  type PwaRegistrationLike,
  type ReloadNoticeStorage,
  type WriteKind,
} from '@/utils/pwaLifecycle';
import type {
  BeforeInstallPromptEvent,
  PwaInstallEventListener,
  PwaInstallState,
  PwaInstallStateEvent,
} from '@/types/pwa';

const installListeners = new Set<PwaInstallEventListener>();

/** Bounded wait for clientsClaim takeover when no controllerchange arrives. */
const CONTROLLER_TAKEOVER_TIMEOUT_MS = 10_000;

/** Minimum interval between automatic update checks on foreground resume. */
const VISIBILITY_UPDATE_CHECK_COOLDOWN_MS = 5 * 60 * 1000;

let registration: PwaRegistrationLike | null = null;
let serviceWorkerUrl: string | null = null;
let pendingPrompt: BeforeInstallPromptEvent | null = null;
let isInstalled = false;
let browserEventsAttached = false;
let swRegistered = false;
let previousController: ServiceWorker | null = null;
let takeoverFallbackHandle: ReturnType<typeof setTimeout> | null = null;
let lastVisibilityUpdateCheckAt = 0;

/** Real sessionStorage adapter; the guard still reloads if storage is blocked. */
function createSessionNoticeStorage(): ReloadNoticeStorage {
  return {
    setItem(key: string, value: string): void {
      try {
        globalThis.sessionStorage?.setItem(key, value);
      } catch {
        // A blocked session store must never prevent the version switch.
      }
    },
  };
}

function reloadPage(): void {
  try {
    globalThis.location?.reload();
  } catch {
    // Non-browser hosts have no location to reload.
  }
}

const reloadGuard = createReloadGuard({
  writes: pwaWriteTracker,
  reload: reloadPage,
  noticeStorage: createSessionNoticeStorage(),
});

function getServiceWorkerContainer(): ServiceWorkerContainer | null {
  const nav = globalThis.navigator;
  return nav && 'serviceWorker' in nav ? (nav.serviceWorker ?? null) : null;
}

function currentState(): PwaInstallState {
  return { isInstalled, hasPendingPrompt: pendingPrompt !== null };
}

function emitInstallEvent(event: PwaInstallStateEvent): void {
  for (const listener of [...installListeners]) {
    try {
      listener(event);
    } catch {
      // A failing view listener must not break the global event capture.
    }
  }
}

function onBeforeInstallPrompt(event: Event): void {
  const promptEvent = event as BeforeInstallPromptEvent;
  // Keep the browser's deferred prompt usable for the explicit guide action.
  promptEvent.preventDefault?.();
  pendingPrompt = promptEvent;
  emitInstallEvent({ type: 'beforeinstallprompt', ...currentState() });
}

function onAppInstalled(): void {
  isInstalled = true;
  pendingPrompt = null;
  emitInstallEvent({ type: 'appinstalled', ...currentState() });
}

function clearTakeoverFallback(): void {
  if (takeoverFallbackHandle === null) return;
  clearTimeout(takeoverFallbackHandle);
  takeoverFallbackHandle = null;
}

/**
 * An activated worker is not necessarily in control of this page yet. Only
 * arm a bounded fallback; `controllerchange` remains the primary reload trigger.
 */
function onUpdateActivated(): void {
  if (takeoverFallbackHandle !== null) return;
  takeoverFallbackHandle = setTimeout(() => {
    takeoverFallbackHandle = null;
    reloadGuard.requestReload();
  }, CONTROLLER_TAKEOVER_TIMEOUT_MS);
}

function onControllerChange(): void {
  const nextController = getServiceWorkerContainer()?.controller ?? null;
  const shouldReload = shouldReloadOnControllerChange(previousController, nextController);
  previousController = nextController;
  if (!shouldReload) return;
  clearTakeoverFallback();
  reloadGuard.requestReload();
}

function onVisibilityChange(): void {
  if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
  if (!registration || typeof registration.update !== 'function') return;
  const now = Date.now();
  if (now - lastVisibilityUpdateCheckAt < VISIBILITY_UPDATE_CHECK_COOLDOWN_MS) return;
  lastVisibilityUpdateCheckAt = now;
  try {
    void Promise.resolve(registration.update()).catch(() => undefined);
  } catch {
    // Offline or network errors must never cause unhandled rejections.
  }
}

function attachBrowserEvents(): void {
  if (browserEventsAttached || typeof window === 'undefined') return;
  browserEventsAttached = true;
  previousController = getServiceWorkerContainer()?.controller ?? null;
  window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt as EventListener);
  window.addEventListener('appinstalled', onAppInstalled);
  getServiceWorkerContainer()?.addEventListener('controllerchange', onControllerChange);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
}

/**
 * Startup entry point (wired by the UI task). Idempotent: browser listeners and
 * service worker registration are installed exactly once per page lifetime.
 * Captures install events without rendering anything.
 */
export function registerPwa(): void {
  attachBrowserEvents();
  if (swRegistered) return;
  swRegistered = true;

  registerSW({
    immediate: true,
    onRegisteredSW(url, swRegistration) {
      serviceWorkerUrl = url;
      registration = swRegistration ?? null;
    },
    // With registerType 'autoUpdate' the plugin reloads the page itself unless
    // onNeedReload is supplied. Activation alone must not reload: the new SW
    // may not control this page yet, which could cause a stale-page reload and
    // a second reload after controllerchange on the fresh page.
    onNeedReload() {
      onUpdateActivated();
    },
  });
}

export function getPwaRegistration(): PwaRegistrationLike | null {
  return registration;
}

export function getPwaScriptUrl(): string | null {
  return serviceWorkerUrl;
}

export function getPwaInstallState(): PwaInstallState {
  return currentState();
}

/** Returns the deferred prompt once and clears it, so native install runs only once. */
export function takePendingInstallPrompt(): BeforeInstallPromptEvent | null {
  const taken = pendingPrompt;
  pendingPrompt = null;
  return taken;
}

export function subscribeInstallEvents(listener: PwaInstallEventListener): () => void {
  installListeners.add(listener);
  attachBrowserEvents();
  return () => {
    installListeners.delete(listener);
  };
}

/**
 * UI-triggered check. An available update enters the same takeover flow as an
 * automatic update; other results leave the page untouched.
 */
export async function requestManualAppUpdateCheck(): Promise<AppUpdateResult> {
  const result = await checkForAppUpdate(registration);
  if (result === 'available') onUpdateActivated();
  return result;
}

/** Write hook for the request/upload layers; the returned end() is idempotent. */
export function beginWrite(kind: WriteKind = 'api'): () => void {
  return beginPwaWrite(kind);
}
