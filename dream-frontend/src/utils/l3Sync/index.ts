/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  L3_MAX_PARTITION_ITEMS,
  L3_RETENTION_MS,
  commitLedgerSyncBatch,
  getSyncCursor,
} from '../l3Cache';

export const MAX_SYNC_PAGES = 15;

export interface L3SyncPageResult<T> {
  items: T[];
  nextCursor?: string | null;
  hasMore?: boolean;
}

export interface L3SyncOptions<T> {
  accountId: string;
  roleScope: string;
  storeKey: string;
  fetchPage: (params: {
    cursor: string | null;
    page: number;
    signal: AbortSignal;
  }) => Promise<L3SyncPageResult<T>>;
  getId: (item: T) => string;
  getEvictTs: (item: T) => number;
  signal?: AbortSignal;
  now?: () => number;
  retentionMs?: number;
  maxItems?: number;
  maxPages?: number;
}

export interface L3SyncRunResult {
  pagesFetched: number;
  itemsSynced: number;
  evictedCount: number;
  nextCursor: string | null;
  truncated: boolean;
  aborted: boolean;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: string }).name === 'AbortError';
}

/**
 * L3 IndexedDB 增量同步引擎:
 * - 支持 AbortController 随时中断（角色切换/退出登录）
 * - 单次同步最多拉取 MAX_SYNC_PAGES (15) 页防止死循环
 * - 单事务写入 ledger_records + 更新 sync_cursors + 执行 90 天 / 2000 条滑动窗口淘汰
 */
export const l3SyncEngine = {
  createController(): AbortController {
    return new AbortController();
  },

  async sync<T>(options: L3SyncOptions<T>): Promise<L3SyncRunResult> {
    const controller = new AbortController();
    const externalSignal = options.signal;

    const onExternalAbort = () => {
      controller.abort();
    };

    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    try {
      let cursor = await getSyncCursor(options.accountId, options.roleScope, options.storeKey);

      if (controller.signal.aborted) {
        return {
          pagesFetched: 0,
          itemsSynced: 0,
          evictedCount: 0,
          nextCursor: cursor,
          truncated: false,
          aborted: true,
        };
      }

      const maxPages = Math.min(options.maxPages ?? MAX_SYNC_PAGES, MAX_SYNC_PAGES);
      const collected: T[] = [];
      let pagesFetched = 0;
      let truncated = false;

      for (let page = 1; page <= maxPages; page++) {
        if (controller.signal.aborted) {
          return {
            pagesFetched,
            itemsSynced: 0,
            evictedCount: 0,
            nextCursor: cursor,
            truncated: false,
            aborted: true,
          };
        }

        let res: L3SyncPageResult<T>;
        try {
          res = await options.fetchPage({
            cursor,
            page,
            signal: controller.signal,
          });
        } catch (err) {
          if (controller.signal.aborted || isAbortError(err)) {
            return {
              pagesFetched,
              itemsSynced: 0,
              evictedCount: 0,
              nextCursor: cursor,
              truncated: false,
              aborted: true,
            };
          }
          throw err;
        }

        if (controller.signal.aborted) {
          return {
            pagesFetched,
            itemsSynced: 0,
            evictedCount: 0,
            nextCursor: cursor,
            truncated: false,
            aborted: true,
          };
        }

        pagesFetched += 1;
        if (Array.isArray(res.items) && res.items.length > 0) {
          collected.push(...res.items);
        }

        if (res.nextCursor !== undefined) {
          cursor = res.nextCursor;
        }

        if (!res.hasMore) {
          break;
        }

        if (page === maxPages && res.hasMore) {
          truncated = true;
          break;
        }
      }

      const records = collected.map((item) => ({
        id: options.getId(item),
        evictTs: options.getEvictTs(item),
        data: item,
      }));

      const { writtenCount, evictedCount } = await commitLedgerSyncBatch({
        accountId: options.accountId,
        roleScope: options.roleScope,
        storeKey: options.storeKey,
        records,
        nextCursor: cursor,
        now: options.now ? options.now() : Date.now(),
        retentionMs: options.retentionMs ?? L3_RETENTION_MS,
        maxItems: options.maxItems ?? L3_MAX_PARTITION_ITEMS,
      });

      return {
        pagesFetched,
        itemsSynced: writtenCount,
        evictedCount,
        nextCursor: cursor,
        truncated,
        aborted: false,
      };
    } finally {
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  },
};
