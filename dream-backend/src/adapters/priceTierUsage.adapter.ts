/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import {
  CourseOrderItemMapper,
  TeacherPriceScheduleMapper,
  TeacherProfileMapper,
  type PriceTierUsageCheckPort,
} from '@topeetop/dream-core';

export interface PriceTierUsageAdapterDeps {
  db?: DatabaseService;
  teacherProfileMapper?: TeacherProfileMapper;
  teacherPriceScheduleMapper?: TeacherPriceScheduleMapper;
  courseOrderItemMapper?: CourseOrderItemMapper;
}

/**
 * Real read-only `PriceTierUsageCheckPort` replacing `FailClosedPriceTierUsageCheckStub`.
 *
 * A tier is in use when any of the following holds:
 * - a non-deleted ACTIVE / ON_LEAVE / RESIGNING teacher currently uses it;
 * - a PENDING price schedule references it as source or target;
 * - a non-CANCELLED course order item was purchased at it.
 */
export class PriceTierUsageAdapter implements PriceTierUsageCheckPort {
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly teacherPriceScheduleMapper: TeacherPriceScheduleMapper;
  private readonly courseOrderItemMapper: CourseOrderItemMapper;

  constructor(deps: PriceTierUsageAdapterDeps = {}) {
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.teacherPriceScheduleMapper =
      deps.teacherPriceScheduleMapper ?? new TeacherPriceScheduleMapper(deps.db);
    this.courseOrderItemMapper = deps.courseOrderItemMapper ?? new CourseOrderItemMapper(deps.db);
  }

  isReady(): boolean {
    return true;
  }

  async isPriceTierUsed(tierId: string, client?: PoolClient): Promise<boolean> {
    if (await this.teacherProfileMapper.existsByCurrentPriceTier(tierId, client)) {
      return true;
    }

    if (await this.teacherPriceScheduleMapper.existsPendingByPriceTier(tierId, client)) {
      return true;
    }

    return this.courseOrderItemMapper.existsByPriceTierInNonCancelledOrder(tierId, client);
  }
}
