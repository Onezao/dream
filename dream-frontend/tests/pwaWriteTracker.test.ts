/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { request } from '../src/api/auth';
import { getPresignedUploadUrl, uploadFileToPresignedUrl } from '../src/api/file';
import {
  createStudentProfile,
  deleteStudentProfile,
  updateStudentProfile,
} from '../src/api/profile';
import {
  API_WRITE_TIMEOUT_MS,
  RELOAD_POLL_INTERVAL_MS,
  UPLOAD_WRITE_TIMEOUT_MS,
  UPDATE_NOTICE_KEY,
  beginWrite,
  createReloadGuard,
  pwaWriteTracker,
} from '../src/utils/pwaLifecycle';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function okResponse(body: unknown = { data: {} }): Response {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as unknown as Response;
}

const originalFetch = globalThis.fetch;
const originalStorage = (globalThis as unknown as { localStorage?: unknown }).localStorage;
const originalXhr = (globalThis as unknown as { XMLHttpRequest?: unknown }).XMLHttpRequest;

type TerminalEvent = 'onload' | 'onerror' | 'onabort' | 'ontimeout';

class FakeXhr {
  static instances: FakeXhr[] = [];
  static failNextOpen = false;
  static failNextHeader = false;
  static failNextSend = false;

  status = 200;
  method = '';
  url = '';
  headers: Record<string, string> = {};
  body: unknown = null;
  upload = { onprogress: null as ((event: ProgressEvent) => void) | null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  ontimeout: (() => void) | null = null;

  constructor() {
    FakeXhr.instances.push(this);
  }

  open(method: string, url: string): void {
    if (FakeXhr.failNextOpen) {
      FakeXhr.failNextOpen = false;
      throw new Error('open failed');
    }
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string): void {
    if (FakeXhr.failNextHeader) {
      FakeXhr.failNextHeader = false;
      throw new Error('setRequestHeader failed');
    }
    this.headers[name] = value;
  }

  send(body: unknown): void {
    if (FakeXhr.failNextSend) {
      FakeXhr.failNextSend = false;
      throw new Error('send failed');
    }
    this.body = body;
  }
}

let fetchMock: jest.Mock;

describe('PWA in-flight write tracking', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        getItem: jest.fn((key: string) =>
          key === 'access_token'
            ? 'test-token'
            : key === 'refresh_token'
              ? 'test-refresh-token'
              : null
        ),
        setItem: jest.fn(),
        removeItem: jest.fn(),
      },
    });
    fetchMock = jest.fn(async () => okResponse());
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    jest.useRealTimers();
    globalThis.fetch = originalFetch;
    (globalThis as unknown as { localStorage?: unknown }).localStorage = originalStorage;
    (globalThis as unknown as { XMLHttpRequest?: unknown }).XMLHttpRequest = originalXhr;
    FakeXhr.failNextOpen = false;
    FakeXhr.failNextHeader = false;
    FakeXhr.failNextSend = false;
    jest.clearAllMocks();
    expect(pwaWriteTracker.getPendingCount()).toBe(0);
    expect(pwaWriteTracker.getPendingUploadCount()).toBe(0);
  });

  it('keeps API, upload and concurrent counts independent and ends idempotently', () => {
    const endApiA = beginWrite('api');
    const endApiB = beginWrite('api');
    const endUpload = beginWrite('upload');

    expect(pwaWriteTracker.getPendingCount()).toBe(3);
    expect(pwaWriteTracker.getPendingUploadCount()).toBe(1);

    endApiA();
    endApiA();
    expect(pwaWriteTracker.getPendingCount()).toBe(2);
    expect(pwaWriteTracker.getPendingUploadCount()).toBe(1);

    endUpload();
    endUpload();
    expect(pwaWriteTracker.getPendingCount()).toBe(1);
    expect(pwaWriteTracker.getPendingUploadCount()).toBe(0);

    endApiB();
    expect(pwaWriteTracker.getPendingCount()).toBe(0);
  });

  it('does not count GET requests in the shared request layer', async () => {
    const pending = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(pending.promise);

    const result = request('/api/dream/v1/me/context', { method: 'GET' });
    expect(pwaWriteTracker.getPendingCount()).toBe(0);

    pending.resolve(okResponse({ data: { primaryRole: 'parent' } }));
    await expect(result).resolves.toEqual({ data: { primaryRole: 'parent' } });
    expect(pwaWriteTracker.getPendingCount()).toBe(0);
  });

  it('counts non-GET requests until success or failure', async () => {
    const pending = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(pending.promise);

    const result = request('/api/dream/v1/me/preferences', { method: 'PUT', body: '{}' });
    expect(pwaWriteTracker.getPendingCount()).toBe(1);
    expect(pwaWriteTracker.getPendingUploadCount()).toBe(0);

    pending.resolve(okResponse({ data: { locale: 'zh-CN' } }));
    await result;
    expect(pwaWriteTracker.getPendingCount()).toBe(0);

    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(request('/api/dream/v1/orders', { method: 'POST' })).rejects.toThrow('offline');
    expect(pwaWriteTracker.getPendingCount()).toBe(0);
  });

  it('counts every legacy student-profile mutation as an API write', async () => {
    const mutations = [
      () =>
        createStudentProfile({
          realName: 'Test Child',
          englishName: 'Test',
          surnameInitial: 'T',
          age: 9,
        }),
      () => deleteStudentProfile('sp_0000000001'),
    ];

    for (const mutate of mutations) {
      const pending = createDeferred<Response>();
      fetchMock.mockReturnValueOnce(pending.promise);

      const result = mutate();
      expect(pwaWriteTracker.getPendingCount()).toBe(1);

      pending.resolve(okResponse({ data: { success: true } }));
      await result;
      expect(pwaWriteTracker.getPendingCount()).toBe(0);
    }
  });

  it('blocks the shared reload guard while a profile PATCH is in flight', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(0);
    const reload = jest.fn();
    const setItem = jest.fn();
    const guard = createReloadGuard({
      writes: pwaWriteTracker,
      reload,
      noticeStorage: { setItem },
      now: () => Date.now(),
    });
    const pending = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(pending.promise);

    const result = updateStudentProfile('sp_0000000001', { age: 9 });
    expect(fetchMock.mock.calls[0][1]?.method).toBe('PATCH');
    expect(pwaWriteTracker.getPendingCount()).toBe(1);

    expect(guard.requestReload()).toBe(true);
    jest.advanceTimersByTime(API_WRITE_TIMEOUT_MS - 1);
    expect(reload).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();

    pending.resolve(okResponse({ data: { id: 'sp_0000000001' } }));
    await result;
    jest.advanceTimersByTime(RELOAD_POLL_INTERVAL_MS);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(setItem).not.toHaveBeenCalled();
    guard.reset();
  });

  it('does not count token endpoint requests', async () => {
    for (const url of [
      '/api/auth/v1/token?grant_type=password',
      '/api/auth/v1/token?grant_type=refresh_token',
    ]) {
      const pending = createDeferred<Response>();
      fetchMock.mockReturnValueOnce(pending.promise);

      const result = request(url, { method: 'POST', body: '{}' });
      expect(pwaWriteTracker.getPendingCount()).toBe(0);

      pending.resolve(okResponse({ access_token: 'token' }));
      await result;
      expect(pwaWriteTracker.getPendingCount()).toBe(0);
    }
  });

  it('does not count the internal 401 token refresh or its retry', async () => {
    const refresh = createDeferred<Response>();
    const retry = createDeferred<Response>();
    fetchMock
      .mockResolvedValueOnce(errorResponse(401, { code: 'UNAUTHORIZED' }))
      .mockReturnValueOnce(refresh.promise)
      .mockReturnValueOnce(retry.promise);

    const result = request('/api/dream/v1/orders', { method: 'POST', body: '{}' });
    expect(pwaWriteTracker.getPendingCount()).toBe(1);

    await new Promise((done) => setImmediate(done));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain('grant_type=refresh_token');
    expect(pwaWriteTracker.getPendingCount()).toBe(1);

    refresh.resolve(okResponse({ access_token: 'fresh', refresh_token: 'rotated' }));
    await new Promise((done) => setImmediate(done));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(pwaWriteTracker.getPendingCount()).toBe(1);

    retry.resolve(okResponse({ data: { saved: true } }));
    await expect(result).resolves.toEqual({ data: { saved: true } });
    expect(pwaWriteTracker.getPendingCount()).toBe(0);
  });

  it('counts concurrent request-layer writes independently', async () => {
    const first = createDeferred<Response>();
    const second = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const firstResult = request('/api/dream/v1/orders', { method: 'POST' });
    const secondResult = request('/api/dream/v1/scheduling', { method: 'PATCH' });
    expect(pwaWriteTracker.getPendingCount()).toBe(2);

    first.resolve(okResponse());
    await firstResult;
    expect(pwaWriteTracker.getPendingCount()).toBe(1);

    second.resolve(okResponse());
    await secondResult;
    expect(pwaWriteTracker.getPendingCount()).toBe(0);
  });

  it('counts the presigned-URL POST and ends it on every outcome', async () => {
    const pending = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(pending.promise);

    const result = getPresignedUploadUrl({ bizType: 'order_payment_proof', contentType: 'application/pdf' });
    expect(pwaWriteTracker.getPendingCount()).toBe(1);

    pending.resolve(okResponse({ data: { uploadUrl: 'https://upload.example.com/put' } }));
    await expect(result).resolves.toEqual({ uploadUrl: 'https://upload.example.com/put' });
    expect(pwaWriteTracker.getPendingCount()).toBe(0);

    fetchMock.mockResolvedValueOnce(errorResponse(500, { message: 'signing failed' }));
    await expect(
      getPresignedUploadUrl({ bizType: 'student_avatar', contentType: 'image/webp' })
    ).rejects.toThrow();
    expect(pwaWriteTracker.getPendingCount()).toBe(0);
  });

  describe('direct XHR upload', () => {
    beforeEach(() => {
      FakeXhr.instances = [];
      (globalThis as unknown as { XMLHttpRequest?: unknown }).XMLHttpRequest = FakeXhr;
    });

    it.each<TerminalEvent>(['onload', 'onerror', 'onabort', 'ontimeout'])(
      'ends the upload kind exactly once on %s',
      async (event) => {
        const result = uploadFileToPresignedUrl('https://upload.example.com/put', new Blob(['x']), 'image/webp');
        const settled = result.catch(() => undefined);

        expect(pwaWriteTracker.getPendingCount()).toBe(1);
        expect(pwaWriteTracker.getPendingUploadCount()).toBe(1);

        const xhr = FakeXhr.instances[0];
        expect(xhr.method).toBe('PUT');
        expect(xhr.url).toBe('https://upload.example.com/put');
        expect(xhr.headers['Content-Type']).toBe('image/webp');

        if (event === 'onload') xhr.status = 200;
        xhr[event]?.();
        await settled;
        expect(pwaWriteTracker.getPendingCount()).toBe(0);
        expect(pwaWriteTracker.getPendingUploadCount()).toBe(0);

        // A duplicate terminal event must not underflow the shared counters.
        xhr[event]?.();
        expect(pwaWriteTracker.getPendingCount()).toBe(0);
        expect(pwaWriteTracker.getPendingUploadCount()).toBe(0);
      }
    );

    it.each([
      ['open()', 'failNextOpen', 'open failed'],
      ['setRequestHeader()', 'failNextHeader', 'setRequestHeader failed'],
      ['send()', 'failNextSend', 'send failed'],
    ] as const)('ends the upload when %s throws synchronously', async (_label, flag, message) => {
      FakeXhr[flag] = true;
      await expect(
        uploadFileToPresignedUrl('https://upload.example.com/put', new Blob(['x']), 'image/webp')
      ).rejects.toThrow(message);
      expect(pwaWriteTracker.getPendingCount()).toBe(0);
      expect(pwaWriteTracker.getPendingUploadCount()).toBe(0);
    });
  });
});

describe('reload guard shares the in-flight write tracker', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(0);
  });

  afterEach(() => {
    guard.reset();
    jest.useRealTimers();
    jest.clearAllMocks();
    expect(pwaWriteTracker.getPendingCount()).toBe(0);
  });

  const reload = jest.fn();
  const setItem = jest.fn();
  const guard = createReloadGuard({
    writes: pwaWriteTracker,
    reload,
    noticeStorage: { setItem },
    // Resolve Date.now at call time so jest's fake clock drives the deadline.
    now: () => Date.now(),
  });

  it('waits for pending writes and reloads once after they drain', () => {
    const endWrite = beginWrite('api');
    expect(guard.requestReload()).toBe(true);
    jest.advanceTimersByTime(10_000);
    expect(reload).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();

    endWrite();
    jest.advanceTimersByTime(250);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(setItem).not.toHaveBeenCalled();
    expect(guard.requestReload()).toBe(false);
  });

  it('forces reload after the 30s API write timeout', () => {
    expect(API_WRITE_TIMEOUT_MS).toBe(30_000);
    const endWrite = beginWrite('api');
    guard.requestReload();

    jest.advanceTimersByTime(API_WRITE_TIMEOUT_MS - 1);
    expect(reload).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledWith(UPDATE_NOTICE_KEY, '1');

    endWrite();
    jest.advanceTimersByTime(60_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('extends the drain window to 60s for an upload', () => {
    expect(UPLOAD_WRITE_TIMEOUT_MS).toBe(60_000);
    const endUpload = beginWrite('upload');
    guard.requestReload();

    jest.advanceTimersByTime(API_WRITE_TIMEOUT_MS);
    expect(reload).not.toHaveBeenCalled();
    jest.advanceTimersByTime(UPLOAD_WRITE_TIMEOUT_MS - API_WRITE_TIMEOUT_MS - 1);
    expect(reload).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledWith(UPDATE_NOTICE_KEY, '1');

    endUpload();
    jest.advanceTimersByTime(60_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
