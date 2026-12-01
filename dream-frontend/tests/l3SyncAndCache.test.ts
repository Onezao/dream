/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  L3_DB_VERSION,
  L3_LEDGER_PARTITION_TS_INDEX,
  L3_LEDGER_RECORDS_STORE,
  L3_MAX_PARTITION_ITEMS,
  L3_RETENTION_MS,
  L3_SNAPSHOTS_STORE,
  L3_SYNC_CURSORS_STORE,
  clearAccountL3Data,
  clearAllL3Data,
  getPartitionLedgerRecords,
  getPartitionedL3Snapshot,
  getSyncCursor,
  setPartitionedL3Snapshot,
} from '../src/utils/l3Cache';
import { MAX_SYNC_PAGES, l3SyncEngine } from '../src/utils/l3Sync';

type KeyType = string | unknown[];

function serializeKey(key: KeyType): string {
  return Array.isArray(key) ? JSON.stringify(key) : String(key);
}

class MockIDBEnvironment {
  stores = new Map<
    string,
    {
      keyPath?: string[];
      indexes: Map<string, string[]>;
      data: Map<string, { rawKey: KeyType; value: unknown }>;
    }
  >();
  version = 0;

  createDatabase(): IDBDatabase {
    const env = this;

    const db: any = {
      get objectStoreNames() {
        const names = Array.from(env.stores.keys());
        return {
          contains: (name: string) => env.stores.has(name),
          length: names.length,
        };
      },
      createObjectStore(name: string, opts?: { keyPath?: string[] }) {
        const storeMeta = {
          keyPath: opts?.keyPath,
          indexes: new Map<string, string[]>(),
          data: new Map<string, { rawKey: KeyType; value: unknown }>(),
        };
        env.stores.set(name, storeMeta);
        return {
          indexNames: {
            contains: (idxName: string) => storeMeta.indexes.has(idxName),
          },
          createIndex(idxName: string, keyPath: string[]) {
            storeMeta.indexes.set(idxName, keyPath);
          },
        };
      },
      transaction(storeNames: string | string[]) {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        const tx: any = {
          oncomplete: null as null | (() => void),
          onerror: null as null | (() => void),
          error: null,
          objectStore(name: string) {
            if (!names.includes(name)) {
              throw new Error(`Store ${name} not in transaction`);
            }
            const meta = env.stores.get(name)!;
            const makeReq = (executor: () => unknown) => {
              const req: any = {
                result: undefined,
                onsuccess: null as null | (() => void),
                onerror: null as null | (() => void),
              };
              Promise.resolve().then(() => {
                req.result = executor();
                req.onsuccess?.();
              });
              return req;
            };

            const storeApi: any = {
              indexNames: {
                contains: (idxName: string) => meta.indexes.has(idxName),
              },
              put(value: any, explicitKey?: KeyType) {
                const rawKey =
                  explicitKey !== undefined
                    ? explicitKey
                    : meta.keyPath
                      ? meta.keyPath.map((k) => value[k])
                      : '';
                meta.data.set(serializeKey(rawKey), { rawKey, value });
                return makeReq(() => rawKey);
              },
              get(key: KeyType) {
                return makeReq(() => meta.data.get(serializeKey(key))?.value);
              },
              getAll() {
                return makeReq(() => Array.from(meta.data.values()).map((entry) => entry.value));
              },
              getAllKeys() {
                return makeReq(() => Array.from(meta.data.values()).map((entry) => entry.rawKey));
              },
              delete(key: KeyType) {
                meta.data.delete(serializeKey(key));
                return makeReq(() => undefined);
              },
              clear() {
                meta.data.clear();
                return makeReq(() => undefined);
              },
              index(idxName: string) {
                if (!meta.indexes.has(idxName)) {
                  throw new Error(`Index ${idxName} not found`);
                }
                return {
                  getAll() {
                    return makeReq(() =>
                      Array.from(meta.data.values()).map((entry) => entry.value)
                    );
                  },
                };
              },
            };
            return storeApi;
          },
        };

        setTimeout(() => {
          tx.oncomplete?.();
        }, 0);

        return tx;
      },
    };

    return db as IDBDatabase;
  }

  install(): void {
    const env = this;
    const mockIndexedDB = {
      open(_name: string, version: number) {
        const req: any = {
          result: null,
          transaction: null,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
        };
        Promise.resolve().then(() => {
          const db = env.createDatabase();
          req.result = db;
          if (env.version < version) {
            env.version = version;
            req.onupgradeneeded?.({ target: req });
          }
          req.onsuccess?.();
        });
        return req;
      },
    };

    (global as any).window = {
      indexedDB: mockIndexedDB,
    };
  }
}

describe('L3 IndexedDB v2 Cache & l3SyncEngine', () => {
  let idbEnv: MockIDBEnvironment;
  const origWindow = (global as any).window;
  const origLocalStorage = (global as any).localStorage;
  let localStorageMap: Map<string, string>;

  beforeEach(() => {
    idbEnv = new MockIDBEnvironment();
    idbEnv.install();

    localStorageMap = new Map<string, string>([
      ['access_token', 'l2-access-token'],
      ['refresh_token', 'l2-refresh-token'],
      ['dream_locale', 'zh-CN'],
      ['dream_l3_acc1::parent::old', '{"data":1}'],
    ]);

    (global as any).localStorage = {
      get length() {
        return localStorageMap.size;
      },
      key: (idx: number) => Array.from(localStorageMap.keys())[idx] ?? null,
      getItem: (k: string) => localStorageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        localStorageMap.set(k, v);
      },
      removeItem: (k: string) => {
        localStorageMap.delete(k);
      },
    };
  });

  afterEach(() => {
    (global as any).window = origWindow;
    (global as any).localStorage = origLocalStorage;
  });

  it('upgrades to DB_VERSION 2 with snapshots, sync_cursors, ledger_records and by_partition_ts index', async () => {
    await setPartitionedL3Snapshot('acc1', 'parent', 'profile', { ok: true });

    expect(idbEnv.version).toBe(L3_DB_VERSION);
    expect(idbEnv.stores.has(L3_SNAPSHOTS_STORE)).toBe(true);
    expect(idbEnv.stores.has(L3_SYNC_CURSORS_STORE)).toBe(true);
    expect(idbEnv.stores.has(L3_LEDGER_RECORDS_STORE)).toBe(true);

    const ledgerMeta = idbEnv.stores.get(L3_LEDGER_RECORDS_STORE)!;
    expect(ledgerMeta.keyPath).toEqual(['accountId', 'roleScope', 'storeKey', 'id']);
    expect(ledgerMeta.indexes.get(L3_LEDGER_PARTITION_TS_INDEX)).toEqual([
      'accountId',
      'roleScope',
      'storeKey',
      'evictTs',
    ]);
  });

  it('syncs incrementally with cursor and commits in a single transaction', async () => {
    const nowMs = 1_700_000_000_000;
    const fetchPage = jest
      .fn()
      .mockResolvedValueOnce({
        items: [
          { id: 'r1', ts: nowMs - 1000 },
          { id: 'r2', ts: nowMs - 500 },
        ],
        nextCursor: 'cur-1',
        hasMore: true,
      })
      .mockResolvedValueOnce({
        items: [{ id: 'r3', ts: nowMs }],
        nextCursor: 'cur-2',
        hasMore: false,
      });

    const result = await l3SyncEngine.sync({
      accountId: 'acc1',
      roleScope: 'parent',
      storeKey: 'orders',
      fetchPage,
      getId: (item: { id: string; ts: number }) => item.id,
      getEvictTs: (item: { id: string; ts: number }) => item.ts,
      now: () => nowMs,
    });

    expect(result).toEqual({
      pagesFetched: 2,
      itemsSynced: 3,
      evictedCount: 0,
      nextCursor: 'cur-2',
      truncated: false,
      aborted: false,
    });

    const savedCursor = await getSyncCursor('acc1', 'parent', 'orders');
    expect(savedCursor).toBe('cur-2');

    const records = await getPartitionLedgerRecords<{ id: string; ts: number }>(
      'acc1',
      'parent',
      'orders'
    );
    expect(records.map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);
  });

  it('enforces MAX_SYNC_PAGES = 15 guard against infinite pagination', async () => {
    expect(MAX_SYNC_PAGES).toBe(15);
    const nowMs = 1_700_000_000_000;

    const fetchPage = jest.fn(async ({ page }: { page: number }) => ({
      items: [{ id: `item-${page}`, ts: nowMs + page }],
      nextCursor: `cur-${page}`,
      hasMore: true,
    }));

    const result = await l3SyncEngine.sync({
      accountId: 'acc1',
      roleScope: 'monitor',
      storeKey: 'transfers',
      fetchPage,
      getId: (item) => item.id,
      getEvictTs: (item) => item.ts,
      now: () => nowMs,
    });

    expect(fetchPage).toHaveBeenCalledTimes(15);
    expect(result.pagesFetched).toBe(15);
    expect(result.itemsSynced).toBe(15);
    expect(result.truncated).toBe(true);
    expect(result.aborted).toBe(false);
  });

  it('supports AbortController cancellation mid-sync without committing', async () => {
    const controller = l3SyncEngine.createController();
    const fetchPage = jest.fn(async ({ page }: { page: number }) => {
      if (page === 2) {
        controller.abort();
      }
      return {
        items: [{ id: `p-${page}`, ts: 1000 + page }],
        nextCursor: `cur-${page}`,
        hasMore: true,
      };
    });

    const result = await l3SyncEngine.sync({
      accountId: 'acc1',
      roleScope: 'teacher',
      storeKey: 'salary',
      fetchPage,
      getId: (item) => item.id,
      getEvictTs: (item) => item.ts,
      signal: controller.signal,
    });

    expect(result.aborted).toBe(true);
    expect(result.itemsSynced).toBe(0);
    const records = await getPartitionLedgerRecords('acc1', 'teacher', 'salary');
    expect(records).toHaveLength(0);
  });

  it('evicts records older than 90 days and caps partition at 2000 items', async () => {
    const nowMs = 1_700_000_000_000;
    const oldItem = { id: 'expired-91d', ts: nowMs - L3_RETENTION_MS - 1000 };
    const freshItems = Array.from({ length: L3_MAX_PARTITION_ITEMS + 5 }, (_, idx) => ({
      id: `item-${String(idx).padStart(4, '0')}`,
      ts: nowMs - (L3_MAX_PARTITION_ITEMS + 5 - idx) * 1000,
    }));

    const result = await l3SyncEngine.sync({
      accountId: 'acc1',
      roleScope: 'parent',
      storeKey: 'ledger',
      fetchPage: async () => ({
        items: [oldItem, ...freshItems],
        nextCursor: 'cur-evict',
        hasMore: false,
      }),
      getId: (item) => item.id,
      getEvictTs: (item) => item.ts,
      now: () => nowMs,
    });

    // 1 expired (91d) + 5 overflow over 2000 = 6 evicted
    expect(result.evictedCount).toBe(6);

    const remaining = await getPartitionLedgerRecords<{ id: string; ts: number }>(
      'acc1',
      'parent',
      'ledger'
    );
    expect(remaining).toHaveLength(L3_MAX_PARTITION_ITEMS);
    expect(remaining.some((r) => r.id === 'expired-91d')).toBe(false);
    expect(remaining[0].id).toBe('item-0005');
    expect(remaining[remaining.length - 1].id).toBe('item-2004');
  });

  it('clearAccountL3Data isolates by accountId and clearAllL3Data preserves L2 tokens and dream_locale', async () => {
    await setPartitionedL3Snapshot('acc1', 'parent', 'snap', { a: 1 });
    await setPartitionedL3Snapshot('acc2', 'parent', 'snap', { a: 2 });

    await l3SyncEngine.sync({
      accountId: 'acc1',
      roleScope: 'parent',
      storeKey: 'orders',
      fetchPage: async () => ({
        items: [{ id: 'o1', ts: 1000 }],
        nextCursor: 'c1',
        hasMore: false,
      }),
      getId: (i) => i.id,
      getEvictTs: (i) => i.ts,
      now: () => 2000,
    });

    await l3SyncEngine.sync({
      accountId: 'acc2',
      roleScope: 'parent',
      storeKey: 'orders',
      fetchPage: async () => ({
        items: [{ id: 'o2', ts: 1000 }],
        nextCursor: 'c2',
        hasMore: false,
      }),
      getId: (i) => i.id,
      getEvictTs: (i) => i.ts,
      now: () => 2000,
    });

    await clearAccountL3Data('acc1');

    expect(await getPartitionedL3Snapshot('acc1', 'parent', 'snap')).toBeNull();
    expect(await getSyncCursor('acc1', 'parent', 'orders')).toBeNull();
    expect(await getPartitionLedgerRecords('acc1', 'parent', 'orders')).toHaveLength(0);

    expect(await getPartitionedL3Snapshot('acc2', 'parent', 'snap')).toEqual({ a: 2 });
    expect(await getSyncCursor('acc2', 'parent', 'orders')).toBe('c2');
    expect(await getPartitionLedgerRecords('acc2', 'parent', 'orders')).toHaveLength(1);

    await clearAllL3Data();

    expect(await getPartitionedL3Snapshot('acc2', 'parent', 'snap')).toBeNull();
    expect(await getSyncCursor('acc2', 'parent', 'orders')).toBeNull();
    expect(await getPartitionLedgerRecords('acc2', 'parent', 'orders')).toHaveLength(0);

    expect(localStorageMap.get('access_token')).toBe('l2-access-token');
    expect(localStorageMap.get('refresh_token')).toBe('l2-refresh-token');
    expect(localStorageMap.get('dream_locale')).toBe('zh-CN');
    expect(localStorageMap.has('dream_l3_acc1::parent::old')).toBe(false);
  });
});
