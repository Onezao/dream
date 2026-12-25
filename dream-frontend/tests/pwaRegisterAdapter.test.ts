/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import type { PwaInstallStateEvent } from '@/types/pwa';

jest.mock(
  'virtual:pwa-register',
  () => ({ registerSW: jest.fn(() => jest.fn(async () => undefined)) }),
  { virtual: true }
);

type Adapter = typeof import('@/pwa/registerPwa');

type FakeListener = (event?: Event) => void;

interface FakeTarget {
  addEventListener: jest.Mock;
  removeEventListener: jest.Mock;
  emit(type: string, event?: Event): void;
}

function createTarget(): FakeTarget {
  const listeners = new Map<string, Set<FakeListener>>();
  return {
    addEventListener: jest.fn((type: string, listener: FakeListener) => {
      const bucket = listeners.get(type) ?? new Set<FakeListener>();
      bucket.add(listener);
      listeners.set(type, bucket);
    }),
    removeEventListener: jest.fn((type: string, listener: FakeListener) => {
      listeners.get(type)?.delete(listener);
    }),
    emit(type, event) {
      for (const listener of listeners.get(type) ?? []) listener(event);
    },
  };
}

const savedGlobals = new Map<string, PropertyDescriptor | undefined>();

function installGlobal(name: string, value: unknown): void {
  savedGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

function restoreGlobals(): void {
  for (const [name, descriptor] of savedGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete (globalThis as unknown as Record<string, unknown>)[name];
  }
  savedGlobals.clear();
}

describe('M0 PWA browser event adapter', () => {
  let windowTarget: FakeTarget;
  let documentTarget: FakeTarget;
  let visibilityState: DocumentVisibilityState;
  let swTarget: FakeTarget;
  let controller: ServiceWorker | null;
  let reloadMock: jest.Mock;
  let sessionSetItem: jest.Mock;
  let registerMock: jest.Mock;
  let adapter: Adapter;

  beforeEach(() => {
    jest.resetModules();
    windowTarget = createTarget();
    documentTarget = createTarget();
    visibilityState = 'visible';
    swTarget = createTarget();
    controller = null;
    reloadMock = jest.fn();
    sessionSetItem = jest.fn();

    installGlobal('window', {
      addEventListener: windowTarget.addEventListener,
      removeEventListener: windowTarget.removeEventListener,
    });
    installGlobal('document', {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: documentTarget.addEventListener,
      removeEventListener: documentTarget.removeEventListener,
    });
    installGlobal('navigator', {
      serviceWorker: {
        get controller() {
          return controller;
        },
        addEventListener: swTarget.addEventListener,
        removeEventListener: swTarget.removeEventListener,
      },
    });
    installGlobal('location', { reload: reloadMock });
    installGlobal('sessionStorage', { setItem: sessionSetItem });
  });

  afterEach(() => {
    jest.useRealTimers();
    restoreGlobals();
    jest.clearAllMocks();
  });

  function loadAdapter(): void {
    jest.isolateModules(() => {
      registerMock = (require('virtual:pwa-register') as { registerSW: jest.Mock }).registerSW;
      adapter = require('@/pwa/registerPwa') as Adapter;
    });
  }

  function registerOptions(): {
    immediate: boolean;
    onRegisteredSW: (url: string, registration?: ServiceWorkerRegistration) => void;
    onNeedReload: () => void;
  } {
    return registerMock.mock.calls[0][0] as ReturnType<typeof registerOptions>;
  }

  it('registers once, keeps the registration and suppresses the plugin reload on activation', () => {
    jest.useFakeTimers();
    loadAdapter();
    adapter.registerPwa();
    adapter.registerPwa();

    expect(registerMock).toHaveBeenCalledTimes(1);
    expect(windowTarget.addEventListener.mock.calls.map(([type]) => type)).toEqual([
      'beforeinstallprompt',
      'appinstalled',
    ]);
    expect(swTarget.addEventListener.mock.calls.map(([type]) => type)).toEqual([
      'controllerchange',
    ]);
    expect(documentTarget.addEventListener.mock.calls.map(([type]) => type)).toEqual([
      'visibilitychange',
    ]);

    const options = registerOptions();
    expect(options.immediate).toBe(true);
    expect(typeof options.onRegisteredSW).toBe('function');
    expect(typeof options.onNeedReload).toBe('function');
    expect(adapter.getPwaRegistration()).toBeNull();

    const nativeRegistration = {
      waiting: { state: 'installed' },
      update: jest.fn(),
    } as unknown as ServiceWorkerRegistration;
    options.onRegisteredSW('/sw.js', nativeRegistration);
    expect(adapter.getPwaRegistration()).toBe(nativeRegistration);
    expect(adapter.getPwaScriptUrl()).toBe('/sw.js');

    options.onNeedReload();
    options.onNeedReload();
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it('stashes the deferred install prompt without UI, then consumes it on appinstalled', () => {
    loadAdapter();
    const events: PwaInstallStateEvent[] = [];
    const unsubscribe = adapter.subscribeInstallEvents((event) => events.push(event));
    adapter.registerPwa();

    const promptEvent = {
      preventDefault: jest.fn(),
      prompt: jest.fn(async () => undefined),
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    } as unknown as Event;

    windowTarget.emit('beforeinstallprompt', promptEvent);
    expect(promptEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(adapter.getPwaInstallState()).toEqual({ isInstalled: false, hasPendingPrompt: true });
    expect(events[0]).toEqual({
      type: 'beforeinstallprompt',
      isInstalled: false,
      hasPendingPrompt: true,
    });
    expect(adapter.takePendingInstallPrompt()).toBe(promptEvent);
    expect(adapter.takePendingInstallPrompt()).toBeNull();

    windowTarget.emit('appinstalled');
    expect(adapter.getPwaInstallState()).toEqual({ isInstalled: true, hasPendingPrompt: false });
    expect(events[1]).toEqual({
      type: 'appinstalled',
      isInstalled: true,
      hasPendingPrompt: false,
    });

    unsubscribe();
    windowTarget.emit('appinstalled');
    expect(events).toHaveLength(2);
  });

  it('ignores first controller acquisition and reloads once for a controller swap', () => {
    loadAdapter();
    adapter.registerPwa();

    controller = { scriptURL: '/sw.js' } as ServiceWorker;
    swTarget.emit('controllerchange');
    expect(reloadMock).not.toHaveBeenCalled();

    controller = { scriptURL: '/sw-v2.js' } as ServiceWorker;
    swTarget.emit('controllerchange');
    expect(reloadMock).toHaveBeenCalledTimes(1);

    swTarget.emit('controllerchange');
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it('checks updates manually and arms the bounded takeover flow for available updates', async () => {
    jest.useFakeTimers();
    loadAdapter();
    adapter.registerPwa();
    await expect(adapter.requestManualAppUpdateCheck()).resolves.toBe('unsupported');
    expect(reloadMock).not.toHaveBeenCalled();

    registerOptions().onRegisteredSW(
      '/sw.js',
      {
        waiting: { state: 'installed' },
        update: jest.fn(),
      } as unknown as ServiceWorkerRegistration
    );

    await expect(adapter.requestManualAppUpdateCheck()).resolves.toBe('available');
    expect(reloadMock).not.toHaveBeenCalled();
    await expect(adapter.requestManualAppUpdateCheck()).resolves.toBe('available');
    jest.advanceTimersByTime(10_000);
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it('does not reload on activation alone and defers the fallback while a write is pending', () => {
    jest.useFakeTimers();
    loadAdapter();
    adapter.registerPwa();

    registerOptions().onNeedReload();
    expect(reloadMock).not.toHaveBeenCalled();
    jest.advanceTimersByTime(9_000);
    expect(reloadMock).not.toHaveBeenCalled();

    const endWrite = adapter.beginWrite('api');
    jest.advanceTimersByTime(1_000);
    expect(reloadMock).not.toHaveBeenCalled();

    endWrite();
    jest.advanceTimersByTime(250);
    expect(reloadMock).toHaveBeenCalledTimes(1);

    controller = { scriptURL: '/sw-v2.js' } as ServiceWorker;
    swTarget.emit('controllerchange');
    jest.advanceTimersByTime(60_000);
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it('cancels the takeover fallback when controllerchange reloads first', () => {
    jest.useFakeTimers();
    loadAdapter();
    adapter.registerPwa();

    registerOptions().onNeedReload();
    controller = { scriptURL: '/sw.js' } as ServiceWorker;
    swTarget.emit('controllerchange');
    expect(reloadMock).not.toHaveBeenCalled();

    controller = { scriptURL: '/sw-v2.js' } as ServiceWorker;
    swTarget.emit('controllerchange');
    expect(reloadMock).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(60_000);
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it('throttles visibilitychange update checks when returning to foreground', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-25T05:00:00Z'));
    loadAdapter();
    adapter.registerPwa();

    const updateMock = jest.fn(async () => undefined);
    registerOptions().onRegisteredSW('/sw.js', {
      update: updateMock,
    } as unknown as ServiceWorkerRegistration);

    // Hidden state must not trigger an update check.
    visibilityState = 'hidden';
    documentTarget.emit('visibilitychange');
    expect(updateMock).not.toHaveBeenCalled();

    // Visible state triggers an update check.
    visibilityState = 'visible';
    documentTarget.emit('visibilitychange');
    expect(updateMock).toHaveBeenCalledTimes(1);

    // Rapid repeat within 5 minutes is throttled.
    jest.advanceTimersByTime(5 * 60 * 1000 - 1);
    documentTarget.emit('visibilitychange');
    expect(updateMock).toHaveBeenCalledTimes(1);

    // After 5 minutes elapsed, triggers another update check.
    jest.advanceTimersByTime(1);
    documentTarget.emit('visibilitychange');
    expect(updateMock).toHaveBeenCalledTimes(2);
  });

  it('swallows rejections from registration.update() on visibilitychange', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-25T05:00:00Z'));
    loadAdapter();
    adapter.registerPwa();

    const updateMock = jest.fn(async () => {
      throw new Error('offline');
    });
    registerOptions().onRegisteredSW('/sw.js', {
      update: updateMock,
    } as unknown as ServiceWorkerRegistration);

    visibilityState = 'visible';
    expect(() => documentTarget.emit('visibilitychange')).not.toThrow();
    expect(updateMock).toHaveBeenCalledTimes(1);

    // Flush microtasks to verify no unhandled rejection occurs.
    await Promise.resolve();
    await Promise.resolve();
  });

  it('exposes an idempotent write hook and stays free of UI dependencies', () => {
    loadAdapter();
    adapter.registerPwa();
    const endWrite = adapter.beginWrite('upload');
    expect(typeof endWrite).toBe('function');
    expect(() => {
      endWrite();
      endWrite();
    }).not.toThrow();

    const source = fs.readFileSync(
      path.resolve(__dirname, '../src/pwa/registerPwa.ts'),
      'utf8'
    );
    expect(source).toContain("from 'virtual:pwa-register'");
    expect(source).toContain('noticeStorage: createSessionNoticeStorage()');
    expect(source).toContain('globalThis.sessionStorage?.setItem(key, value)');
    expect(source).not.toMatch(/from ['"][^'"]*\.vue['"]/);
    expect(source).not.toMatch(
      /\bdocument\.(createElement|querySelector|getElementById|body|head)\b/
    );
    expect(source).not.toMatch(/\bindexedDB\b/);
  });
});
