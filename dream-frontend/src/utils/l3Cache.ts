/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export const L3_DB_NAME = 'dream_pwa_l3_db';
export const L3_DB_VERSION = 2;
export const L3_SNAPSHOTS_STORE = 'snapshots';
export const L3_SYNC_CURSORS_STORE = 'sync_cursors';
export const L3_LEDGER_RECORDS_STORE = 'ledger_records';
export const L3_LEDGER_PARTITION_TS_INDEX = 'by_partition_ts';

export const L3_RETENTION_DAYS = 90;
export const L3_RETENTION_MS = L3_RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const L3_MAX_PARTITION_ITEMS = 2000;

const STORAGE_PREFIX = 'dream_l3_';

interface CacheEnvelope<T> {
  data: T;
  cachedAt: number;
}

export interface SyncCursorRecord {
  accountId: string;
  roleScope: string;
  storeKey: string;
  cursor: string | null;
  updatedAt: number;
}

export interface LedgerRecordEnvelope<T = unknown> {
  accountId: string;
  roleScope: string;
  storeKey: string;
  id: string;
  evictTs: number;
  data: T;
  updatedAt: number;
}

export interface CommitLedgerSyncBatchInput<T> {
  accountId: string;
  roleScope: string;
  storeKey: string;
  records: Array<{ id: string; evictTs: number; data: T }>;
  nextCursor: string | null;
  now?: number;
  retentionMs?: number;
  maxItems?: number;
}

export interface CommitLedgerSyncBatchResult {
  writtenCount: number;
  evictedCount: number;
}

export function buildL3PartitionKey(
  accountId: string | undefined | null,
  roleScope: string,
  storeKey: string
): string {
  const safeAccount = accountId?.trim() || 'anon';
  return `${safeAccount}::${roleScope}::${storeKey}`;
}

export function openL3Database(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !window.indexedDB) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(L3_DB_NAME, L3_DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        const tx = (event.target as IDBOpenDBRequest).transaction;

        if (!db.objectStoreNames.contains(L3_SNAPSHOTS_STORE)) {
          db.createObjectStore(L3_SNAPSHOTS_STORE);
        }

        if (!db.objectStoreNames.contains(L3_SYNC_CURSORS_STORE)) {
          db.createObjectStore(L3_SYNC_CURSORS_STORE, {
            keyPath: ['accountId', 'roleScope', 'storeKey'],
          });
        }

        if (!db.objectStoreNames.contains(L3_LEDGER_RECORDS_STORE)) {
          const ledgerStore = db.createObjectStore(L3_LEDGER_RECORDS_STORE, {
            keyPath: ['accountId', 'roleScope', 'storeKey', 'id'],
          });
          ledgerStore.createIndex(
            L3_LEDGER_PARTITION_TS_INDEX,
            ['accountId', 'roleScope', 'storeKey', 'evictTs'],
            { unique: false }
          );
        } else if (tx) {
          const ledgerStore = tx.objectStore(L3_LEDGER_RECORDS_STORE);
          if (!ledgerStore.indexNames.contains(L3_LEDGER_PARTITION_TS_INDEX)) {
            ledgerStore.createIndex(
              L3_LEDGER_PARTITION_TS_INDEX,
              ['accountId', 'roleScope', 'storeKey', 'evictTs'],
              { unique: false }
            );
          }
        }
      };

      request.onsuccess = () => {
        resolve(request.result);
      };

      request.onerror = () => {
        resolve(null);
      };
    } catch {
      resolve(null);
    }
  });
}

/**
 * 写入 L3 IndexedDB 分区快照 ([accountId, roleScope, storeKey])
 */
export async function setPartitionedL3Snapshot<T>(
  accountId: string | undefined | null,
  roleScope: string,
  storeKey: string,
  data: T
): Promise<void> {
  return setL3Snapshot(buildL3PartitionKey(accountId, roleScope, storeKey), data);
}

/**
 * 读取 L3 IndexedDB 分区快照 ([accountId, roleScope, storeKey])
 */
export async function getPartitionedL3Snapshot<T>(
  accountId: string | undefined | null,
  roleScope: string,
  storeKey: string
): Promise<T | null> {
  return getL3Snapshot<T>(buildL3PartitionKey(accountId, roleScope, storeKey));
}

/**
 * 写入 L3 IndexedDB 快照
 */
export async function setL3Snapshot<T>(key: string, data: T): Promise<void> {
  const envelope: CacheEnvelope<T> = {
    data,
    cachedAt: Date.now(),
  };

  const db = await openL3Database();
  if (!db) {
    try {
      if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
        localStorage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(envelope));
      }
    } catch {
      // ignore storage errors
    }
    return;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(L3_SNAPSHOTS_STORE, 'readwrite');
      const store = tx.objectStore(L3_SNAPSHOTS_STORE);
      store.put(envelope, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * 读取 L3 IndexedDB 快照
 */
export async function getL3Snapshot<T>(key: string): Promise<T | null> {
  const db = await openL3Database();
  if (!db) {
    try {
      if (typeof localStorage === 'undefined' || typeof localStorage.getItem !== 'function') {
        return null;
      }
      const raw = localStorage.getItem(`${STORAGE_PREFIX}${key}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as CacheEnvelope<T>;
      return parsed.data ?? null;
    } catch {
      return null;
    }
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(L3_SNAPSHOTS_STORE, 'readonly');
      const store = tx.objectStore(L3_SNAPSHOTS_STORE);
      const req = store.get(key);

      req.onsuccess = () => {
        const res = req.result as CacheEnvelope<T> | undefined;
        resolve(res ? res.data : null);
      };

      req.onerror = () => {
        resolve(null);
      };
    } catch {
      resolve(null);
    }
  });
}

/**
 * 读取增量同步游标
 */
export async function getSyncCursor(
  accountId: string,
  roleScope: string,
  storeKey: string
): Promise<string | null> {
  const db = await openL3Database();
  if (!db) {
    return null;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(L3_SYNC_CURSORS_STORE, 'readonly');
      const store = tx.objectStore(L3_SYNC_CURSORS_STORE);
      const req = store.get([accountId, roleScope, storeKey]);
      req.onsuccess = () => {
        const rec = req.result as SyncCursorRecord | undefined;
        resolve(rec?.cursor ?? null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * 读取分区内的台账记录（按 evictTs 升序）
 */
export async function getPartitionLedgerRecords<T>(
  accountId: string,
  roleScope: string,
  storeKey: string
): Promise<LedgerRecordEnvelope<T>[]> {
  const db = await openL3Database();
  if (!db) {
    return [];
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(L3_LEDGER_RECORDS_STORE, 'readonly');
      const store = tx.objectStore(L3_LEDGER_RECORDS_STORE);
      const hasIndex = store.indexNames.contains(L3_LEDGER_PARTITION_TS_INDEX);
      const req =
        hasIndex && typeof IDBKeyRange !== 'undefined'
          ? store
              .index(L3_LEDGER_PARTITION_TS_INDEX)
              .getAll(
                IDBKeyRange.bound(
                  [accountId, roleScope, storeKey, -Number.MAX_SAFE_INTEGER],
                  [accountId, roleScope, storeKey, Number.MAX_SAFE_INTEGER]
                )
              )
          : store.getAll();

      req.onsuccess = () => {
        const all = (req.result || []) as LedgerRecordEnvelope<T>[];
        const filtered = all
          .filter(
            (item) =>
              item.accountId === accountId &&
              item.roleScope === roleScope &&
              item.storeKey === storeKey
          )
          .sort((a, b) => a.evictTs - b.evictTs);
        resolve(filtered);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

/**
 * 单事务原子写入增量台账记录、更新游标，并执行 90 天 / 2000 条滑动窗口淘汰
 */
export async function commitLedgerSyncBatch<T>(
  input: CommitLedgerSyncBatchInput<T>
): Promise<CommitLedgerSyncBatchResult> {
  const db = await openL3Database();
  if (!db) {
    return { writtenCount: 0, evictedCount: 0 };
  }

  const now = input.now ?? Date.now();
  const retentionMs = input.retentionMs ?? L3_RETENTION_MS;
  const maxItems = input.maxItems ?? L3_MAX_PARTITION_ITEMS;
  const cutoffTs = now - retentionMs;

  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction([L3_SYNC_CURSORS_STORE, L3_LEDGER_RECORDS_STORE], 'readwrite');
      const cursorStore = tx.objectStore(L3_SYNC_CURSORS_STORE);
      const ledgerStore = tx.objectStore(L3_LEDGER_RECORDS_STORE);

      for (const item of input.records) {
        const envelope: LedgerRecordEnvelope<T> = {
          accountId: input.accountId,
          roleScope: input.roleScope,
          storeKey: input.storeKey,
          id: item.id,
          evictTs: item.evictTs,
          data: item.data,
          updatedAt: now,
        };
        ledgerStore.put(envelope);
      }

      const cursorRecord: SyncCursorRecord = {
        accountId: input.accountId,
        roleScope: input.roleScope,
        storeKey: input.storeKey,
        cursor: input.nextCursor,
        updatedAt: now,
      };
      cursorStore.put(cursorRecord);

      let evictedCount = 0;
      const hasIndex = ledgerStore.indexNames.contains(L3_LEDGER_PARTITION_TS_INDEX);
      const readReq =
        hasIndex && typeof IDBKeyRange !== 'undefined'
          ? ledgerStore
              .index(L3_LEDGER_PARTITION_TS_INDEX)
              .getAll(
                IDBKeyRange.bound(
                  [input.accountId, input.roleScope, input.storeKey, -Number.MAX_SAFE_INTEGER],
                  [input.accountId, input.roleScope, input.storeKey, Number.MAX_SAFE_INTEGER]
                )
              )
          : ledgerStore.getAll();

      readReq.onsuccess = () => {
        const raw = (readReq.result || []) as LedgerRecordEnvelope<T>[];
        const partitionRecords = raw
          .filter(
            (r) =>
              r.accountId === input.accountId &&
              r.roleScope === input.roleScope &&
              r.storeKey === input.storeKey
          )
          .sort((a, b) => a.evictTs - b.evictTs);

        const remaining: LedgerRecordEnvelope<T>[] = [];
        for (const rec of partitionRecords) {
          if (rec.evictTs < cutoffTs) {
            ledgerStore.delete([rec.accountId, rec.roleScope, rec.storeKey, rec.id]);
            evictedCount += 1;
          } else {
            remaining.push(rec);
          }
        }

        if (remaining.length > maxItems) {
          const overflowCount = remaining.length - maxItems;
          for (let i = 0; i < overflowCount; i++) {
            const oldest = remaining[i];
            ledgerStore.delete([oldest.accountId, oldest.roleScope, oldest.storeKey, oldest.id]);
            evictedCount += 1;
          }
        }
      };

      tx.oncomplete = () => {
        resolve({
          writtenCount: input.records.length,
          evictedCount,
        });
      };
      tx.onerror = () => {
        reject(tx.error ?? new Error('L3_SYNC_COMMIT_FAILED'));
      };
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * 清空指定账号名下的全部 L3 本地数据（snapshots、sync_cursors、ledger_records）
 */
export async function clearAccountL3Data(accountId?: string | null): Promise<void> {
  const safeAccount = accountId?.trim();
  if (!safeAccount) {
    return clearAllL3Data();
  }

  const targetPrefix = `${safeAccount}::`;
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.key === 'function') {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(`${STORAGE_PREFIX}${targetPrefix}`)) {
          keysToRemove.push(key);
        }
      }
      for (const key of keysToRemove) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // ignore storage access errors
  }

  const db = await openL3Database();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const storeNames = [
        L3_SNAPSHOTS_STORE,
        L3_SYNC_CURSORS_STORE,
        L3_LEDGER_RECORDS_STORE,
      ].filter((name) => db.objectStoreNames.contains(name));

      if (storeNames.length === 0) {
        resolve();
        return;
      }

      const tx = db.transaction(storeNames, 'readwrite');

      if (storeNames.includes(L3_SNAPSHOTS_STORE)) {
        const snapStore = tx.objectStore(L3_SNAPSHOTS_STORE);
        const snapReq = snapStore.getAllKeys();
        snapReq.onsuccess = () => {
          for (const rawKey of snapReq.result || []) {
            if (typeof rawKey === 'string' && rawKey.startsWith(targetPrefix)) {
              snapStore.delete(rawKey);
            }
          }
        };
      }

      for (const compositeStoreName of [L3_SYNC_CURSORS_STORE, L3_LEDGER_RECORDS_STORE]) {
        if (storeNames.includes(compositeStoreName)) {
          const store = tx.objectStore(compositeStoreName);
          const req = store.getAllKeys();
          req.onsuccess = () => {
            for (const rawKey of req.result || []) {
              if (Array.isArray(rawKey) && rawKey[0] === safeAccount) {
                store.delete(rawKey);
              }
            }
          };
        }
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * 清空 L3 非认证本地业务缓存（严禁删除登录凭据 L2 与语言设置 dream_locale）
 */
export async function clearAllL3Data(): Promise<void> {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.key === 'function') {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(STORAGE_PREFIX)) {
          keysToRemove.push(key);
        }
      }
      for (const key of keysToRemove) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // ignore storage access errors
  }

  const db = await openL3Database();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const storeNames = [
        L3_SNAPSHOTS_STORE,
        L3_SYNC_CURSORS_STORE,
        L3_LEDGER_RECORDS_STORE,
      ].filter((name) => db.objectStoreNames.contains(name));

      if (storeNames.length === 0) {
        resolve();
        return;
      }

      const tx = db.transaction(storeNames, 'readwrite');
      for (const name of storeNames) {
        tx.objectStore(name).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export const clearAccountL3Snapshots = clearAccountL3Data;
export const clearL3Snapshots = clearAllL3Data;
