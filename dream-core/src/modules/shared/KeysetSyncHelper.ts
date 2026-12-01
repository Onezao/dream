/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { KeysetCursor, KeysetSyncPage } from './keyset.types.js';

/**
 * Helper for keyset-based incremental sync pagination using `LIMIT + 1` slicing.
 */
export class KeysetSyncHelper {
  /**
   * Slices `rowsPlusOne` fetched with `LIMIT (limit + 1)` into a deterministic page
   * containing `items`, `nextCursor`, `hasMore`, and ISO `serverTime`.
   */
  static sliceKeysetPage<T>(
    rowsPlusOne: readonly T[],
    limit: number,
    extractCursor: (item: T) => KeysetCursor,
    now: () => Date = () => new Date()
  ): KeysetSyncPage<T> {
    const safeLimit = Math.max(1, Math.floor(limit));
    const hasMore = rowsPlusOne.length > safeLimit;
    const items = hasMore ? rowsPlusOne.slice(0, safeLimit) : [...rowsPlusOne];
    const nextCursor = hasMore && items.length > 0 ? extractCursor(items[items.length - 1]) : null;

    return {
      items,
      nextCursor,
      hasMore,
      serverTime: now().toISOString(),
    };
  }
}
