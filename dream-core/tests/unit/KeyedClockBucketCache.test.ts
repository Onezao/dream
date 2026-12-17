/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { KeyedClockBucketCache } from '../../src/modules/shared/index.js';

describe('KeyedClockBucketCache (Unit Tests)', () => {
  it('caches hits within the same 30s bucket, loads only missing keys, and rolls over at 30s', async () => {
    let nowMs = 30_000 * 10 + 1_000; // bucket 10
    const loaderCalls: string[][] = [];
    const cache = new KeyedClockBucketCache<string, string>(
      async (missingKeys) => {
        loaderCalls.push(missingKeys);
        const map = new Map<string, string>();
        for (const k of missingKeys) {
          map.set(k, `name-${k}`);
        }
        return map;
      },
      { bucketMs: 30_000, now: () => nowMs }
    );

    const first = await cache.getMany(['t1', 't2']);
    expect(first.get('t1')).toBe('name-t1');
    expect(first.get('t2')).toBe('name-t2');
    expect(loaderCalls).toEqual([['t1', 't2']]);

    // Repeat t1 and introduce t3 within same 30s bucket -> only t3 loaded
    nowMs = 30_000 * 10 + 29_999;
    const second = await cache.getMany(['t1', 't3']);
    expect(second.get('t1')).toBe('name-t1');
    expect(second.get('t3')).toBe('name-t3');
    expect(loaderCalls).toEqual([['t1', 't2'], ['t3']]);

    // Roll over to bucket 11 -> cache cleared, both t1 and t2 reloaded
    nowMs = 30_000 * 11;
    const third = await cache.getMany(['t1', 't2']);
    expect(third.get('t1')).toBe('name-t1');
    expect(third.get('t2')).toBe('name-t2');
    expect(loaderCalls).toEqual([['t1', 't2'], ['t3'], ['t1', 't2']]);
  });

  it('coalesces concurrent misses via single-flight inflight promises', async () => {
    let resolveBatch: ((m: Map<string, string>) => void) | null = null;
    const loader = jest.fn(
      () =>
        new Promise<Map<string, string>>((resolve) => {
          resolveBatch = resolve;
        })
    );

    const cache = new KeyedClockBucketCache<string, string>(loader, {
      bucketMs: 30_000,
      now: () => 30_000 * 5,
    });

    const p1 = cache.getMany(['a', 'b']);
    const p2 = cache.getMany(['a', 'b']);

    expect(loader).toHaveBeenCalledTimes(1);
    resolveBatch!(
      new Map([
        ['a', 'Alice'],
        ['b', 'Bob'],
      ])
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.get('a')).toBe('Alice');
    expect(r2.get('b')).toBe('Bob');
  });

  it('negatively caches missing IDs within the active bucket and respects maxEntries', async () => {
    const loaderCalls: string[][] = [];
    const cache = new KeyedClockBucketCache<string, string>(
      async (missingKeys) => {
        loaderCalls.push(missingKeys);
        const map = new Map<string, string>();
        for (const k of missingKeys) {
          if (k !== 'missing') {
            map.set(k, `val-${k}`);
          }
        }
        return map;
      },
      { bucketMs: 30_000, maxEntries: 2, now: () => 30_000 * 2 }
    );

    const r1 = await cache.getMany(['k1', 'missing']);
    expect(r1.has('missing')).toBe(false);
    expect(r1.get('k1')).toBe('val-k1');

    // 'missing' is negatively cached in the same bucket -> loader not called again
    const r2 = await cache.getMany(['missing']);
    expect(r2.size).toBe(0);
    expect(loaderCalls).toHaveLength(1);

    // Bucket already has 2 entries ('k1', 'missing'); k2 still returns but is not stored beyond maxEntries
    const r3 = await cache.getMany(['k2']);
    expect(r3.get('k2')).toBe('val-k2');
    const r4 = await cache.getMany(['k2']);
    expect(r4.get('k2')).toBe('val-k2');
    expect(loaderCalls).toHaveLength(3);
  });

  it('prevents stale in-flight load from populating cache after invalidate()', async () => {
    let resolveFirst: ((m: Map<string, string>) => void) | null = null;
    let resolveSecond: ((m: Map<string, string>) => void) | null = null;
    let call = 0;

    const loader = jest.fn(() => {
      call += 1;
      if (call === 1) {
        return new Promise<Map<string, string>>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return new Promise<Map<string, string>>((resolve) => {
        resolveSecond = resolve;
      });
    });

    const cache = new KeyedClockBucketCache<string, string>(loader, {
      bucketMs: 30_000,
      now: () => 30_000 * 8,
    });

    const first = cache.getMany(['t1']);
    cache.invalidate(['t1']);
    const second = cache.getMany(['t1']);

    resolveFirst!(new Map([['t1', 'Stale Name']]));
    await first;

    resolveSecond!(new Map([['t1', 'Fresh Name']]));
    const secondResult = await second;
    expect(secondResult.get('t1')).toBe('Fresh Name');

    const thirdResult = await cache.getMany(['t1']);
    expect(thirdResult.get('t1')).toBe('Fresh Name');
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
