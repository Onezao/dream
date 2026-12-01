/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

interface CachedBucketEntry<T> {
  bucket: number;
  value: T;
}

/**
 * Serverless-safe minute-boundary in-memory cache with single-flight coalescing
 * and epoch-guarded invalidation (zero background timers).
 */
export class MinuteBucketCache<T> {
  private readonly loader: () => Promise<T>;
  private readonly now: () => number;

  private cachedEntry: CachedBucketEntry<T> | null = null;
  private refreshPromise: Promise<T> | null = null;
  private cacheEpoch = 0;

  constructor(loader: () => Promise<T>, now: () => number = () => Date.now()) {
    this.loader = loader;
    this.now = now;
  }

  /**
   * Returns the cached value for the current UTC minute bucket, or triggers a
   * single-flight refresh on cache miss / minute rollover.
   */
  async get(): Promise<T> {
    const currentBucket = Math.floor(this.now() / 60_000);
    if (this.cachedEntry && this.cachedEntry.bucket === currentBucket) {
      return this.cachedEntry.value;
    }

    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    const epochAtStart = this.cacheEpoch;
    this.refreshPromise = (async () => {
      try {
        const value = await this.loader();
        if (epochAtStart === this.cacheEpoch) {
          this.cachedEntry = {
            bucket: currentBucket,
            value,
          };
        }
        return value;
      } finally {
        if (epochAtStart === this.cacheEpoch) {
          this.refreshPromise = null;
        }
      }
    })();

    return this.refreshPromise;
  }

  /**
   * Clears the cached entry and advances the epoch so any stale in-flight
   * refresh will not overwrite the invalidated state.
   */
  invalidate(): void {
    this.cacheEpoch += 1;
    this.cachedEntry = null;
    this.refreshPromise = null;
  }
}
