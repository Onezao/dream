/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { MinuteBucketCache } from '../../src/modules/shared/index.js';

describe('MinuteBucketCache (Unit Tests)', () => {
  it('should cache within the same UTC minute bucket and refresh on bucket rollover', async () => {
    let nowMs = 60_000 * 100 + 1_000; // bucket 100
    let loadCount = 0;
    const cache = new MinuteBucketCache<string>(
      async () => {
        loadCount += 1;
        return `val-${loadCount}`;
      },
      () => nowMs
    );

    expect(await cache.get()).toBe('val-1');
    expect(await cache.get()).toBe('val-1');
    expect(loadCount).toBe(1);

    nowMs = 60_000 * 100 + 59_999; // still bucket 100
    expect(await cache.get()).toBe('val-1');
    expect(loadCount).toBe(1);

    nowMs = 60_000 * 101; // rolled over to bucket 101
    expect(await cache.get()).toBe('val-2');
    expect(loadCount).toBe(2);
  });

  it('should coalesce concurrent cache misses via single-flight refreshPromise', async () => {
    let resolveLoader: ((val: string) => void) | null = null;
    const loader = jest.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveLoader = resolve;
        })
    );

    const cache = new MinuteBucketCache<string>(loader, () => 60_000 * 50);

    const p1 = cache.get();
    const p2 = cache.get();
    const p3 = cache.get();

    expect(loader).toHaveBeenCalledTimes(1);
    resolveLoader!('shared-value');

    await expect(Promise.all([p1, p2, p3])).resolves.toEqual([
      'shared-value',
      'shared-value',
      'shared-value',
    ]);
  });

  it('should prevent stale in-flight refresh from overwriting cache after invalidate()', async () => {
    let resolveFirst: ((val: string) => void) | null = null;
    let resolveSecond: ((val: string) => void) | null = null;
    let callIdx = 0;

    const loader = jest.fn(() => {
      callIdx += 1;
      if (callIdx === 1) {
        return new Promise<string>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return new Promise<string>((resolve) => {
        resolveSecond = resolve;
      });
    });

    const cache = new MinuteBucketCache<string>(loader, () => 60_000 * 200);

    const firstGet = cache.get();
    cache.invalidate();

    const secondGet = cache.get();
    expect(loader).toHaveBeenCalledTimes(2);

    // Resolve stale first request after invalidate()
    resolveFirst!('stale-value');
    await expect(firstGet).resolves.toBe('stale-value');

    // Resolve fresh second request
    resolveSecond!('fresh-value');
    await expect(secondGet).resolves.toBe('fresh-value');

    // Subsequent get() in same bucket must return fresh-value, never stale-value
    await expect(cache.get()).resolves.toBe('fresh-value');
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
