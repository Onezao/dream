/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ClassLifecycleGuardAdapter,
  CourseOrderMapper,
  TimeslotMapper,
} from '../../src/index.js';

describe('ClassLifecycleGuardAdapter', () => {
  const mockClient = { query: jest.fn() } as unknown as PoolClient;

  it('isReady returns true and checks active scheduled lessons / orders or timeslots', async () => {
    const courseOrderMapper = {
      countEffectiveByClass: jest.fn().mockResolvedValue(0),
    } as unknown as CourseOrderMapper;
    const timeslotMapper = {
      countScheduledByClass: jest.fn().mockResolvedValue(0),
      countTotalByClass: jest.fn().mockResolvedValue(0),
    } as unknown as TimeslotMapper;

    const adapter = new ClassLifecycleGuardAdapter({
      courseOrderMapper,
      timeslotMapper,
    });

    expect(adapter.isReady()).toBe(true);
    await expect(adapter.hasActiveScheduledLessons('cls_1', mockClient)).resolves.toBe(false);
    await expect(adapter.hasOrdersOrTimeslots('cls_1', mockClient)).resolves.toBe(false);
    await expect(adapter.assertCanArchiveOrDissolve('cls_1', mockClient)).resolves.toBeUndefined();
  });

  it('blocks archive/dissolve when scheduled lessons exist', async () => {
    const courseOrderMapper = {
      countEffectiveByClass: jest.fn().mockResolvedValue(2),
    } as unknown as CourseOrderMapper;
    const timeslotMapper = {
      countScheduledByClass: jest.fn().mockResolvedValue(3),
      countTotalByClass: jest.fn().mockResolvedValue(10),
    } as unknown as TimeslotMapper;

    const adapter = new ClassLifecycleGuardAdapter({
      courseOrderMapper,
      timeslotMapper,
    });

    await expect(adapter.hasActiveScheduledLessons('cls_1', mockClient)).resolves.toBe(true);
    await expect(adapter.hasOrdersOrTimeslots('cls_1', mockClient)).resolves.toBe(true);
    await expect(adapter.assertCanArchiveOrDissolve('cls_1', mockClient)).rejects.toMatchObject({
      errorCode: 'CLASS_HAS_ACTIVE_LESSONS',
    });
  });
});
