/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { APP_VERSION } from '../src/utils/appVersion';
import {
  API_WRITE_TIMEOUT_MS,
  PWA_UPDATE_NOTICE_KEY,
  RELOAD_POLL_INTERVAL_MS,
  UPDATE_NOTICE_KEY,
  UPLOAD_WRITE_TIMEOUT_MS,
  checkForAppUpdate,
  createReloadGuard,
  createWriteTracker,
  shouldReloadOnControllerChange,
  type PwaRegistrationLike,
  type ReloadGuardOptions,
  type ReloadNoticeStorage,
  type UpdateWorkerLike,
} from '../src/utils/pwaLifecycle';

interface ScheduledTask {
  callback: () => void;
  delayMs: number;
  at: number;
  handle: number;
}

function createClock(start = 0) {
  let current = start;
  let nextHandle = 1;
  const tasks = new Map<number, ScheduledTask>();

  const schedule = (callback: () => void, delayMs: number): unknown => {
    const handle = nextHandle++;
    tasks.set(handle, { callback, delayMs, at: current, handle });
    return handle;
  };
  const cancel = (handle: unknown): void => {
    tasks.delete(handle as number);
  };
  const advance = (ms: number): void => {
    const target = current + ms;
    for (;;) {
      const next = [...tasks.values()]
        .filter((task) => task.at + task.delayMs <= target)
        .sort((a, b) => a.at + a.delayMs - (b.at + b.delayMs))[0];
      if (!next) break;
      current = Math.max(current, next.at + next.delayMs);
      tasks.delete(next.handle);
      next.callback();
    }
    current = target;
  };

  return {
    now: () => current,
    schedule,
    cancel,
    advance,
    pendingDelays: () => [...tasks.values()].map((task) => task.delayMs),
    pendingCount: () => tasks.size,
  };
}

interface FakeRegistration extends PwaRegistrationLike {
  events: string[];
  listeners: Array<() => void>;
}

function fakeRegistration(config: {
  update?: () => Promise<unknown>;
  waiting?: UpdateWorkerLike | null;
  installing?: UpdateWorkerLike | null;
} = {}): FakeRegistration {
  const events: string[] = [];
  const listeners: Array<() => void> = [];

  return {
    events,
    listeners,
    waiting: config.waiting ?? null,
    installing: config.installing ?? null,
    update: config.update ?? (async () => { events.push('update'); }),
    addEventListener: (_type, listener) => {
      events.push('listen:updatefound');
      listeners.push(listener);
    },
    removeEventListener: (_type, listener) => {
      events.push('remove:updatefound');
      const index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    },
  };
}

describe('PWA write tracker', () => {
  it('counts only beginWrite() calls and makes end() idempotent', () => {
    const tracker = createWriteTracker();
    expect(tracker.hasPendingWrites()).toBe(false);
    expect(tracker.getPendingCount()).toBe(0);

    // GET requests must never call beginWrite(); plain state reads are harmless.
    expect(tracker.getPendingCount()).toBe(0);

    const endApi = tracker.beginWrite();
    const endUpload = tracker.beginWrite('upload');
    expect(tracker.getPendingCount()).toBe(2);
    expect(tracker.getPendingUploadCount()).toBe(1);
    expect(tracker.hasPendingWrites()).toBe(true);
    expect(tracker.hasPendingUpload()).toBe(true);

    endApi();
    endApi();
    expect(tracker.getPendingCount()).toBe(1);
    expect(tracker.getPendingUploadCount()).toBe(1);

    endUpload();
    endUpload();
    expect(tracker.getPendingCount()).toBe(0);
    expect(tracker.getPendingUploadCount()).toBe(0);
    expect(tracker.hasPendingWrites()).toBe(false);
    expect(tracker.hasPendingUpload()).toBe(false);
  });

  it('tracks concurrent writes independently', () => {
    const tracker = createWriteTracker();
    const ends = Array.from({ length: 5 }, () => tracker.beginWrite());
    expect(tracker.getPendingCount()).toBe(5);
    ends.slice(0, 4).forEach((end) => end());
    expect(tracker.getPendingCount()).toBe(1);
    ends[4]();
    expect(tracker.getPendingCount()).toBe(0);
  });
});

describe('controller-change reload decision', () => {
  it('ignores first activation, same controller and controller loss', () => {
    const first = {} as ServiceWorker;
    const second = {} as ServiceWorker;

    expect(shouldReloadOnControllerChange(null, first)).toBe(false);
    expect(shouldReloadOnControllerChange(undefined, first)).toBe(false);
    expect(shouldReloadOnControllerChange(first, first)).toBe(false);
    expect(shouldReloadOnControllerChange(first, null)).toBe(false);
    expect(shouldReloadOnControllerChange(first, second)).toBe(true);
  });
});

describe('one-shot reload guard', () => {
  it('requires noticeStorage in the options contract', () => {
    type NoticeStorageIsRequired =
      ReloadGuardOptions['noticeStorage'] extends ReloadNoticeStorage ? true : false;
    const required: NoticeStorageIsRequired = true;
    expect(required).toBe(true);
  });

  it('reloads immediately with no writes and at most once per cycle', () => {
    const clock = createClock();
    const tracker = createWriteTracker();
    const reload = jest.fn();
    const setItem = jest.fn();
    const guard = createReloadGuard({
      writes: tracker,
      reload,
      noticeStorage: { setItem },
      now: clock.now,
      schedule: clock.schedule,
      cancel: clock.cancel,
    });

    expect(guard.requestReload()).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(setItem).not.toHaveBeenCalled();
    expect(guard.hasTriggered()).toBe(true);
    expect(guard.requestReload()).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    guard.reset();
    expect(guard.hasTriggered()).toBe(false);
    expect(guard.requestReload()).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('polls every 250ms until in-flight writes drain', () => {
    const clock = createClock();
    const tracker = createWriteTracker();
    const endWrite = tracker.beginWrite();
    const reload = jest.fn();
    const setItem = jest.fn();
    const guard = createReloadGuard({
      writes: tracker,
      reload,
      noticeStorage: { setItem },
      now: clock.now,
      schedule: clock.schedule,
      cancel: clock.cancel,
    });

    guard.requestReload();
    expect(RELOAD_POLL_INTERVAL_MS).toBe(250);
    expect(clock.pendingDelays()).toEqual([250]);
    clock.advance(249);
    expect(reload).not.toHaveBeenCalled();

    endWrite();
    clock.advance(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(setItem).not.toHaveBeenCalled();
    expect(clock.pendingCount()).toBe(0);
  });

  it('forces reload after the 30s API timeout and writes the session notice', () => {
    const clock = createClock();
    const tracker = createWriteTracker();
    const endWrite = tracker.beginWrite();
    const reload = jest.fn();
    const setItem = jest.fn();
    const guard = createReloadGuard({
      writes: tracker,
      reload,
      noticeStorage: { setItem },
      now: clock.now,
      schedule: clock.schedule,
      cancel: clock.cancel,
    });

    expect(API_WRITE_TIMEOUT_MS).toBe(30_000);
    guard.requestReload();
    clock.advance(29_999);
    expect(reload).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();

    clock.advance(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledWith(UPDATE_NOTICE_KEY, '1');
    expect(UPDATE_NOTICE_KEY).toBe('dream_pwa_update_notice');
    expect(PWA_UPDATE_NOTICE_KEY).toBe(UPDATE_NOTICE_KEY);

    endWrite();
    clock.advance(60_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('still reloads when the session notice write throws', () => {
    const clock = createClock();
    const tracker = createWriteTracker();
    const endWrite = tracker.beginWrite();
    const reload = jest.fn();
    const setItem = jest.fn(() => {
      throw new Error('SecurityError');
    });
    const guard = createReloadGuard({
      writes: tracker,
      reload,
      noticeStorage: { setItem },
      now: clock.now,
      schedule: clock.schedule,
      cancel: clock.cancel,
    });

    guard.requestReload();
    clock.advance(API_WRITE_TIMEOUT_MS);
    expect(setItem).toHaveBeenCalledWith(UPDATE_NOTICE_KEY, '1');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(guard.hasTriggered()).toBe(true);

    endWrite();
    clock.advance(60_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('extends the drain window to 60s for an upload', () => {
    const clock = createClock();
    const tracker = createWriteTracker();
    const endUpload = tracker.beginWrite('upload');
    const reload = jest.fn();
    const setItem = jest.fn();
    const guard = createReloadGuard({
      writes: tracker,
      reload,
      noticeStorage: { setItem },
      now: clock.now,
      schedule: clock.schedule,
      cancel: clock.cancel,
    });

    expect(UPLOAD_WRITE_TIMEOUT_MS).toBe(60_000);
    guard.requestReload();
    clock.advance(59_999);
    expect(reload).not.toHaveBeenCalled();
    clock.advance(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledTimes(1);

    endUpload();
    clock.advance(60_000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledTimes(1);
  });

  it('extends an API wait when an upload starts mid-wait', () => {
    const clock = createClock();
    const tracker = createWriteTracker();
    const endApi = tracker.beginWrite();
    const reload = jest.fn();
    const setItem = jest.fn();
    const guard = createReloadGuard({
      writes: tracker,
      reload,
      noticeStorage: { setItem },
      now: clock.now,
      schedule: clock.schedule,
      cancel: clock.cancel,
    });

    guard.requestReload();
    clock.advance(20_000);
    const endUpload = tracker.beginWrite('upload');
    clock.advance(10_000);
    expect(reload).not.toHaveBeenCalled();

    clock.advance(51_000);
    expect(reload).toHaveBeenCalledTimes(1);
    endUpload();
    endApi();
  });
});

describe('manual app-update check', () => {
  it('returns unsupported when no usable registration is available', async () => {
    await expect(checkForAppUpdate(null)).resolves.toBe('unsupported');
    await expect(checkForAppUpdate(undefined)).resolves.toBe('unsupported');
    await expect(checkForAppUpdate({})).resolves.toBe('unsupported');
  });

  it('accepts the native ServiceWorkerRegistration type without adapter casts', async () => {
    const nativeRegistration = {} as ServiceWorkerRegistration;
    await expect(checkForAppUpdate(nativeRegistration)).resolves.toBe('unsupported');
  });

  it('registers updatefound before calling update() and cleans up afterwards', async () => {
    const registration = fakeRegistration();
    await expect(checkForAppUpdate(registration, { waitForInstallation: async () => false })).resolves.toBe(
      'current'
    );
    expect(registration.events).toEqual([
      'listen:updatefound',
      'update',
      'remove:updatefound',
    ]);
    expect(registration.listeners).toHaveLength(0);
  });

  it('treats an existing waiting worker as available without probing', async () => {
    const registration = fakeRegistration({ waiting: { state: 'installed' } });
    await expect(checkForAppUpdate(registration)).resolves.toBe('available');
    expect(registration.events).toEqual([]);
  });

  it('returns error when update() rejects', async () => {
    const registration = fakeRegistration({
      update: async () => {
        throw new Error('offline');
      },
    });
    await expect(checkForAppUpdate(registration)).resolves.toBe('error');
    expect(registration.events).toEqual(['listen:updatefound', 'remove:updatefound']);
  });

  it('returns current when no new worker becomes ready', async () => {
    const registration = fakeRegistration();
    const waitForInstallation = jest.fn(async () => false);
    await expect(
      checkForAppUpdate(registration, { waitForInstallation })
    ).resolves.toBe('current');
    expect(waitForInstallation).toHaveBeenCalledWith(registration);
  });

  it('returns available when a waiting worker appears during update()', async () => {
    const registration = fakeRegistration();
    registration.update = async () => {
      registration.waiting = { state: 'installed' };
    };
    await expect(
      checkForAppUpdate(registration, { waitForInstallation: async () => false })
    ).resolves.toBe('available');
  });

  it('returns available from a ready installing worker and forwards updatefound', async () => {
    const onUpdateFound = jest.fn();
    const registration = fakeRegistration({ installing: { state: 'installed' } });
    registration.update = async () => {
      registration.listeners[0]?.();
    };
    await expect(checkForAppUpdate(registration, { onUpdateFound })).resolves.toBe('available');
    expect(onUpdateFound).toHaveBeenCalledTimes(1);
  });

  it('uses the build-injected version with a node-safe fallback', () => {
    expect(APP_VERSION).toBe('dev');
  });
});
