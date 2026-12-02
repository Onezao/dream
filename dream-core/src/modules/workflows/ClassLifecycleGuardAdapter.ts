/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, DatabaseService } from '@topeetop/shared-core';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type { ClassLifecycleGuardPort } from '../classes/classes.types.js';

export interface ClassLifecycleGuardAdapterDeps {
  db?: DatabaseService;
  courseOrderMapper?: CourseOrderMapper;
  timeslotMapper?: TimeslotMapper;
}

/**
 * Real `ClassLifecycleGuardPort` adapter wired to `CourseOrderMapper` and `TimeslotMapper`
 * so M1C class archiving, dissolution, and Phase 2 -> Phase 1 reconciliation do not rely
 * on `FailClosedClassLifecycleGuardStub`.
 */
export class ClassLifecycleGuardAdapter implements ClassLifecycleGuardPort {
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly timeslotMapper: TimeslotMapper;

  constructor(deps: ClassLifecycleGuardAdapterDeps = {}) {
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
  }

  isReady(): boolean {
    return true;
  }

  async hasActiveScheduledLessons(classId: string, client?: PoolClient): Promise<boolean> {
    const scheduledCount = await this.timeslotMapper.countScheduledByClass(classId, client);
    return scheduledCount > 0;
  }

  async hasOrdersOrTimeslots(classId: string, client?: PoolClient): Promise<boolean> {
    const [orderCount, timeslotCount] = await Promise.all([
      this.courseOrderMapper.countEffectiveByClass(classId, client),
      this.timeslotMapper.countTotalByClass(classId, client),
    ]);
    return orderCount > 0 || timeslotCount > 0;
  }

  async assertCanArchiveOrDissolve(classId: string, client?: PoolClient): Promise<void> {
    const hasActive = await this.hasActiveScheduledLessons(classId, client);
    if (hasActive) {
      throw new ApiError(
        'Cannot archive or dissolve class while scheduled lessons remain',
        409,
        'CLASS_HAS_ACTIVE_LESSONS'
      );
    }
  }
}
