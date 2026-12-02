/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, DatabaseService } from '@topeetop/shared-core';
import { ClassMapper } from '../../db/ClassMapper.js';
import {
  ClassLifecycleGuardPort,
  ClassOrderLockPort,
  FailClosedClassLifecycleGuardStub,
} from './classes.types.js';

export interface ClassOrderLockAdapterDeps {
  db?: DatabaseService;
  classMapper?: ClassMapper;
  classLifecycleGuardPort?: ClassLifecycleGuardPort;
}

/**
 * Adapter implementing `ClassOrderLockPort` using `ClassMapper` (`FOR UPDATE` row locks)
 * and `ClassLifecycleGuardPort` for independent verification of order/timeslot emptiness.
 */
export class ClassOrderLockAdapter implements ClassOrderLockPort {
  private readonly classMapper: ClassMapper;
  private readonly classLifecycleGuardPort: ClassLifecycleGuardPort;

  constructor(deps: ClassOrderLockAdapterDeps = {}) {
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.classLifecycleGuardPort =
      deps.classLifecycleGuardPort ?? new FailClosedClassLifecycleGuardStub();
  }

  /**
   * Acquires a `FOR UPDATE` row lock on `dream.classes`, validates `status === 'ACTIVE'`,
   * and atomically sets `has_ever_ordered = TRUE` on first order.
   */
  async lockForOrder(
    classId: string,
    client: PoolClient
  ): Promise<{ feePointsPerLesson: number }> {
    const existing = await this.classMapper.findByIdForUpdate(classId, client);
    if (!existing) {
      throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
    }

    if (existing.status !== 'ACTIVE') {
      throw new ApiError('Class is not active for ordering', 409, 'CLASS_NOT_ORDERABLE');
    }

    if (!existing.hasEverOrdered) {
      const updated = await this.classMapper.updateClass(
        classId,
        { hasEverOrdered: true },
        client
      );
      if (!updated) {
        throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
      }
    }

    return { feePointsPerLesson: existing.feePointsPerLesson };
  }

  /**
   * Acquires a `FOR UPDATE` row lock on `dream.classes`, independently verifies via
   * `ClassLifecycleGuardPort` that no effective orders or timeslots exist for the class,
   * and resets `has_ever_ordered = FALSE` (Phase 2 -> Phase 1 reconciliation).
   */
  async reconcilePhase1IfNoOrders(classId: string, client: PoolClient): Promise<boolean> {
    if (!this.classLifecycleGuardPort.isReady()) {
      throw new ApiError('Class lifecycle guard is not ready', 503, 'GUARD_NOT_READY');
    }

    const existing = await this.classMapper.findByIdForUpdate(classId, client);
    if (!existing) {
      throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
    }

    let hasAnyOrdersOrTimeslots = false;
    if (this.classLifecycleGuardPort.hasOrdersOrTimeslots) {
      hasAnyOrdersOrTimeslots = await this.classLifecycleGuardPort.hasOrdersOrTimeslots(
        classId,
        client
      );
    } else {
      try {
        await this.classLifecycleGuardPort.assertCanArchiveOrDissolve(classId, client);
      } catch {
        hasAnyOrdersOrTimeslots = true;
      }
    }

    if (hasAnyOrdersOrTimeslots) {
      return false;
    }

    if (
      existing.status === 'ACTIVE' &&
      existing.hasEverOrdered &&
      existing.firstScheduledAt === null
    ) {
      const updated = await this.classMapper.updateClass(
        classId,
        { hasEverOrdered: false },
        client
      );
      return Boolean(updated);
    }

    return false;
  }
}
