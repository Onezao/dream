/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export interface KeyedClockBucketCacheOptions {
  /** Clock bucket duration in milliseconds (default: 30_000ms). */
  bucketMs?: number;
  /** Maximum cached entries per bucket to bound memory usage (default: 2_000). */
  maxEntries?: number;
  /** Clock provider for deterministic testing (default: Date.now). */
  now?: () => number;
}

/**
 * Serverless-safe, zero-timer keyed in-memory cache partitioned by fixed clock buckets.
 *
 * Features:
 * - Lazy batch loading for missing keys only
 * - Per-key single-flight coalescing for concurrent misses
 * - Negative caching (`null` sentinel) within the active bucket
 * - Epoch-guarded invalidation to prevent stale in-flight writes
 * - Bounded per-bucket capacity (`maxEntries`)
 */
export class KeyedClockBucketCache<K, V> {
  private readonly loader: (missingKeys: K[]) => Promise<Map<K, V>>;
  private readonly bucketMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  private currentBucket: number | null = null;
  private entries = new Map<K, V | null>();
  private inflight = new Map<K, Promise<V | null>>();
  private cacheEpoch = 0;

  constructor(
    loader: (missingKeys: K[]) => Promise<Map<K, V>>,
    options: KeyedClockBucketCacheOptions = {}
  ) {
    this.loader = loader;
    this.bucketMs = options.bucketMs ?? 30_000;
    this.maxEntries = options.maxEntries ?? 2_000;
    this.now = options.now ?? (() => Date.now());
  }

  /**
   * Batch-fetches entries for `keys` within the current clock bucket,
   * loading only uncached keys from `loader`.
   */
  async getMany(keys: readonly K[]): Promise<Map<K, V>> {
    const result = new Map<K, V>();
    if (keys.length === 0) {
      return result;
    }

    const bucket = Math.floor(this.now() / this.bucketMs);
    this.rollBucketIfNeeded(bucket);

    const uniqueKeys = Array.from(new Set(keys));
    const pendingPromises: Array<{ key: K; promise: Promise<V | null> }> = [];
    const keysToLoad: K[] = [];

    for (const key of uniqueKeys) {
      if (this.entries.has(key)) {
        const cached = this.entries.get(key);
        if (cached !== null && cached !== undefined) {
          result.set(key, cached);
        }
        continue;
      }

      const existingInflight = this.inflight.get(key);
      if (existingInflight) {
        pendingPromises.push({ key, promise: existingInflight });
      } else {
        keysToLoad.push(key);
      }
    }

    if (keysToLoad.length > 0) {
      const epochAtStart = this.cacheEpoch;
      const batchPromise = this.loader(keysToLoad)
        .then((loadedMap) => {
          const isBucketValid =
            epochAtStart === this.cacheEpoch && this.currentBucket === bucket;
          if (isBucketValid) {
            for (const key of keysToLoad) {
              if (this.entries.size >= this.maxEntries && !this.entries.has(key)) {
                continue;
              }
              const val = loadedMap.get(key);
              this.entries.set(key, val !== undefined ? val : null);
            }
          }
          return loadedMap;
        })
        .finally(() => {
          if (epochAtStart === this.cacheEpoch && this.currentBucket === bucket) {
            for (const key of keysToLoad) {
              this.inflight.delete(key);
            }
          }
        });

      for (const key of keysToLoad) {
        const keyPromise = batchPromise.then((loadedMap) => loadedMap.get(key) ?? null);
        this.inflight.set(key, keyPromise);
        pendingPromises.push({ key, promise: keyPromise });
      }
    }

    if (pendingPromises.length > 0) {
      const resolved = await Promise.all(pendingPromises.map((item) => item.promise));
      for (let i = 0; i < pendingPromises.length; i += 1) {
        const val = resolved[i];
        if (val !== null && val !== undefined) {
          result.set(pendingPromises[i].key, val);
        }
      }
    }

    return result;
  }

  /**
   * Invalidates either specific keys or the entire current bucket,
   * advancing `cacheEpoch` so in-flight loads cannot write stale data.
   */
  invalidate(keys?: readonly K[]): void {
    this.cacheEpoch += 1;
    if (!keys) {
      this.entries.clear();
      this.inflight.clear();
      return;
    }

    for (const key of keys) {
      this.entries.delete(key);
      this.inflight.delete(key);
    }
  }

  private rollBucketIfNeeded(bucket: number): void {
    if (this.currentBucket === bucket) {
      return;
    }
    this.currentBucket = bucket;
    this.entries.clear();
    this.inflight.clear();
  }
}
