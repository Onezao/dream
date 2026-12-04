/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

/** Non-GET request classification; uploads get a longer drain window. */
export type WriteKind = 'api' | 'upload';

export const UPDATE_NOTICE_KEY = 'dream_pwa_update_notice';
/** Alias kept for callers that prefer the fully qualified key name. */
export const PWA_UPDATE_NOTICE_KEY = UPDATE_NOTICE_KEY;
export const RELOAD_POLL_INTERVAL_MS = 250;
export const API_WRITE_TIMEOUT_MS = 30_000;
export const UPLOAD_WRITE_TIMEOUT_MS = 60_000;

export interface WriteTracker {
  /** Call only for non-GET requests; the returned end() is idempotent. */
  beginWrite: (kind?: WriteKind) => () => void;
  hasPendingWrites: () => boolean;
  hasPendingUpload: () => boolean;
  getPendingCount: () => number;
  getPendingUploadCount: () => number;
}

/** In-flight write counter shared by the request layer and the reload guard. */
export function createWriteTracker(): WriteTracker {
  let pendingCount = 0;
  let uploadCount = 0;

  return {
    beginWrite(kind: WriteKind = 'api') {
      const isUpload = kind === 'upload';
      pendingCount += 1;
      if (isUpload) uploadCount += 1;

      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        pendingCount = Math.max(0, pendingCount - 1);
        if (isUpload) uploadCount = Math.max(0, uploadCount - 1);
      };
    },
    hasPendingWrites: () => pendingCount > 0,
    hasPendingUpload: () => uploadCount > 0,
    getPendingCount: () => pendingCount,
    getPendingUploadCount: () => uploadCount,
  };
}

/** Single tracker shared by the request/upload layers and the reload guard. */
export const pwaWriteTracker = createWriteTracker();

/** Write hook for request and upload layers; the returned end() is idempotent. */
export function beginWrite(kind: WriteKind = 'api'): () => void {
  return pwaWriteTracker.beginWrite(kind);
}

/**
 * First-time controller acquisition (null -> service worker) is not a version
 * change. Only a switch between two distinct real controllers is.
 */
export function shouldReloadOnControllerChange(
  previousController: ServiceWorker | null | undefined,
  nextController: ServiceWorker | null | undefined
): boolean {
  if (!previousController || !nextController) return false;
  return previousController !== nextController;
}

export interface PendingWriteSource {
  hasPendingWrites(): boolean;
  hasPendingUpload(): boolean;
}

/** Minimal session-storage surface; the adapter passes `sessionStorage`. */
export interface ReloadNoticeStorage {
  setItem(key: string, value: string): void;
}

export interface ReloadGuardOptions {
  writes: PendingWriteSource;
  reload: () => void;
  /** Required: a timeout must always be able to persist the session notice. */
  noticeStorage: ReloadNoticeStorage;
  now?: () => number;
  schedule?: (callback: () => void, delayMs: number) => unknown;
  cancel?: (handle: unknown) => void;
  pollIntervalMs?: number;
  apiTimeoutMs?: number;
  uploadTimeoutMs?: number;
}

export interface ReloadGuard {
  /** Returns false when this update cycle has already consumed the guard. */
  requestReload: () => boolean;
  hasTriggered: () => boolean;
  /** Explicitly opens the guard for a subsequent update cycle. */
  reset: () => void;
}

/**
 * One-shot reload guard: drains in-flight writes in 250ms steps, waits at most
 * 30s for API writes / 60s for uploads, marks a session notice on timeout and
 * reloads exactly once per update cycle. Never touches IndexedDB, L3 snapshots
 * or the locale preference.
 */
export function createReloadGuard(options: ReloadGuardOptions): ReloadGuard {
  const now = options.now ?? Date.now;
  const schedule =
    options.schedule ?? ((callback: () => void, delayMs: number) => setTimeout(callback, delayMs));
  const cancel =
    options.cancel ??
    ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const pollIntervalMs = options.pollIntervalMs ?? RELOAD_POLL_INTERVAL_MS;
  const apiTimeoutMs = options.apiTimeoutMs ?? API_WRITE_TIMEOUT_MS;
  const uploadTimeoutMs = options.uploadTimeoutMs ?? UPLOAD_WRITE_TIMEOUT_MS;

  let triggered = false;
  let finished = false;
  let startedAt = 0;
  let uploadSince: number | null = null;
  let timerHandle: unknown;

  const finish = (timedOut: boolean): void => {
    finished = true;
    if (timedOut) {
      try {
        options.noticeStorage.setItem(UPDATE_NOTICE_KEY, '1');
      } catch {
        // Storage may be unavailable (private mode/quota), but the version
        // switch must still proceed so the user never stays on a stale app.
      }
    }
    options.reload();
  };

  const check = (): void => {
    if (!triggered || finished) return;

    if (!options.writes.hasPendingWrites()) {
      finish(false);
      return;
    }

    const hasUpload = options.writes.hasPendingUpload();
    if (hasUpload && uploadSince === null) uploadSince = now();
    if (!hasUpload) uploadSince = null;

    const apiDeadline = startedAt + apiTimeoutMs;
    const deadline =
      uploadSince === null ? apiDeadline : Math.max(apiDeadline, uploadSince + uploadTimeoutMs);

    if (now() >= deadline) {
      finish(true);
      return;
    }

    timerHandle = schedule(check, pollIntervalMs);
  };

  return {
    requestReload() {
      if (triggered) return false;
      triggered = true;
      finished = false;
      startedAt = now();
      uploadSince = null;
      check();
      return true;
    },
    hasTriggered: () => triggered,
    reset() {
      if (timerHandle !== undefined) cancel(timerHandle);
      timerHandle = undefined;
      triggered = false;
      finished = false;
      startedAt = 0;
      uploadSince = null;
    },
  };
}

export type AppUpdateResult = 'available' | 'current' | 'unsupported' | 'error';

export interface UpdateWorkerLike {
  state: string;
  addEventListener?: (type: 'statechange', listener: () => void) => void;
  removeEventListener?: (type: 'statechange', listener: () => void) => void;
}

/** Structural subset of ServiceWorkerRegistration, so node tests can fake it. */
export interface PwaRegistrationLike {
  waiting?: UpdateWorkerLike | null;
  installing?: UpdateWorkerLike | null;
  update?: () => Promise<unknown>;
  addEventListener?: (type: 'updatefound', listener: () => void) => void;
  removeEventListener?: (type: 'updatefound', listener: () => void) => void;
}

export interface AppUpdateCheckOptions {
  onUpdateFound?: () => void;
  /** Override installation observation; resolves true when a new worker is ready. */
  waitForInstallation?: (registration: PwaRegistrationLike) => Promise<boolean>;
  installationTimeoutMs?: number;
  schedule?: (callback: () => void, delayMs: number) => unknown;
  cancel?: (handle: unknown) => void;
}

function isWorkerReady(worker: UpdateWorkerLike | null | undefined): boolean {
  return !!worker && (worker.state === 'installed' || worker.state === 'activated');
}

async function defaultWaitForInstallation(
  registration: PwaRegistrationLike,
  timeoutMs: number,
  schedule: (callback: () => void, delayMs: number) => unknown,
  cancel: (handle: unknown) => void
): Promise<boolean> {
  const worker = registration.installing;
  if (!worker) return false;
  if (isWorkerReady(worker)) return true;
  if (worker.state === 'redundant') return false;
  const activeWorker: UpdateWorkerLike = worker;

  return new Promise<boolean>((resolve) => {
    let timer: unknown;
    let done = false;

    const finish = (result: boolean): void => {
      if (done) return;
      done = true;
      if (timer !== undefined) cancel(timer);
      activeWorker.removeEventListener?.('statechange', onStateChange);
      resolve(result);
    };

    function onStateChange(): void {
      if (isWorkerReady(activeWorker)) finish(true);
      else if (activeWorker.state === 'redundant') finish(false);
    }

    activeWorker.addEventListener?.('statechange', onStateChange);
    timer = schedule(() => finish(false), timeoutMs);
  });
}

/**
 * Registers `updatefound` BEFORE calling `registration.update()`. A pre-existing
 * waiting worker means the update is already available and no probe is needed.
 */
export async function checkForAppUpdate(
  registration: PwaRegistrationLike | null | undefined,
  options: AppUpdateCheckOptions = {}
): Promise<AppUpdateResult> {
  if (!registration || typeof registration.update !== 'function') return 'unsupported';
  if (registration.waiting) return 'available';

  const onUpdateFound = (): void => {
    options.onUpdateFound?.();
  };
  registration.addEventListener?.('updatefound', onUpdateFound);

  try {
    try {
      await registration.update();
    } catch {
      return 'error';
    }

    if (registration.waiting) return 'available';

    const schedule =
      options.schedule ??
      ((callback: () => void, delayMs: number) => setTimeout(callback, delayMs));
    const cancel =
      options.cancel ??
      ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

    if (options.waitForInstallation) {
      return (await options.waitForInstallation(registration)) ? 'available' : 'current';
    }

    const ready = await defaultWaitForInstallation(
      registration,
      options.installationTimeoutMs ?? 10_000,
      schedule,
      cancel
    );
    return ready ? 'available' : 'current';
  } finally {
    registration.removeEventListener?.('updatefound', onUpdateFound);
  }
}
