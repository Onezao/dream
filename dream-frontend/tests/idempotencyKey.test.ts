/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'fs';
import path from 'path';
import { buildIdempotencyKey } from '../src/utils/idempotencyKey';

describe('buildIdempotencyKey', () => {
  it('returns deterministic keys for identical inputs and distinct keys for different inputs', () => {
    const parts = ['usr123456789', 'tch123456789', 'stu123456789', '2026-12-24', '14:30', 2, 'm9abcd'];
    const first = buildIdempotencyKey('qbd', parts);
    const second = buildIdempotencyKey('qbd', parts);
    expect(first).toBe(second);

    const changed = buildIdempotencyKey('qbd', [
      'usr123456789',
      'tch123456789',
      'stu123456789',
      '2026-12-24',
      '14:30',
      3,
      'm9abcd',
    ]);
    expect(changed).not.toBe(first);
  });

  it('keeps length strictly within [6, 64] for TodayDispatchFreeSheet, UUIDs, and huge payloads', () => {
    const uuidA = '550e8400-e29b-41d4-a716-446655440000';
    const uuidB = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
    const uuidC = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

    const dispatchKey = buildIdempotencyKey('qbd', [
      'usr123456789',
      'tch123456789',
      'stu123456789',
      '2026-12-24',
      '14:30',
      2,
      'm9abcdefgh',
    ]);
    const uuidKey = buildIdempotencyKey('ptemp', [uuidA, uuidB, '2026-12-24', '14:30', 4, 1735043429000]);
    const hugeKey = buildIdempotencyKey('very_long_prefix_exceeding_limit_12345', [
      uuidA,
      uuidB,
      uuidC,
      'x'.repeat(2000),
      null,
      undefined,
    ]);
    const emptyPrefixKey = buildIdempotencyKey('---', []);

    for (const key of [dispatchKey, uuidKey, hugeKey, emptyPrefixKey]) {
      expect(key.length).toBeGreaterThanOrEqual(6);
      expect(key.length).toBeLessThanOrEqual(64);
      expect(key).toMatch(/^[a-z0-9]+_[0-9a-f]{24}$/);
    }
    expect(dispatchKey.startsWith('qbd_')).toBe(true);
    expect(uuidKey.startsWith('ptemp_')).toBe(true);
    expect(hugeKey.startsWith('verylongpref_')).toBe(true);
    expect(emptyPrefixKey.startsWith('idk_')).toBe(true);
  });

  it('wires all 3 calendar Vue files through buildIdempotencyKey with no raw legacy templates', () => {
    const rootDir = path.resolve(__dirname, '..');
    const dispatchSource = fs.readFileSync(
      path.join(rootDir, 'src/components/calendar/TodayDispatchFreeSheet.vue'),
      'utf8',
    );
    const parentTempSource = fs.readFileSync(
      path.join(rootDir, 'src/components/calendar/ParentTempBookingSheet.vue'),
      'utf8',
    );
    const calendarViewSource = fs.readFileSync(
      path.join(rootDir, 'src/views/calendar/CalendarView.vue'),
      'utf8',
    );

    expect(dispatchSource).toContain("buildIdempotencyKey('qbd'");
    expect(dispatchSource).not.toContain('qb_dispatch_');

    expect(parentTempSource).toContain("buildIdempotencyKey('ptemp'");
    expect(parentTempSource).not.toContain('`ptemp_');

    expect(calendarViewSource).toContain("buildIdempotencyKey('qb'");
    expect(calendarViewSource).toContain("buildIdempotencyKey('temp'");
    expect(calendarViewSource).toContain("buildIdempotencyKey('batch'");
    expect(calendarViewSource).not.toContain('`qb_');
    expect(calendarViewSource).not.toContain('`temp_');
    expect(calendarViewSource).not.toContain('`batch_');
  });
});
