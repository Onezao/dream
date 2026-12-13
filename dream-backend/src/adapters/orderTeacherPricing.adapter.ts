/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import type { OrderTeacherPricingPort } from '@topeetop/dream-core';
import {
  AttendanceTeacherPricingAdapter,
  type AttendanceTeacherPricingAdapterDeps,
} from './attendanceTeacherPricing.adapter.js';

export interface OrderTeacherPricingAdapterDeps extends AttendanceTeacherPricingAdapterDeps {
  attendanceTeacherPricingAdapter?: AttendanceTeacherPricingAdapter;
}

/**
 * Adapter implementing `OrderTeacherPricingPort` by delegating to `AttendanceTeacherPricingAdapter`
 * and translating `{ priceTierId, pricePoints }` into `{ tierId, points } | null`.
 */
export class OrderTeacherPricingAdapter implements OrderTeacherPricingPort {
  private readonly attendanceTeacherPricingAdapter: AttendanceTeacherPricingAdapter;

  constructor(deps: OrderTeacherPricingAdapterDeps = {}) {
    this.attendanceTeacherPricingAdapter =
      deps.attendanceTeacherPricingAdapter ??
      new AttendanceTeacherPricingAdapter({
        teacherScheduleQueryPort: deps.teacherScheduleQueryPort,
      });
  }

  async getEffectiveTierOnDate(
    teacherId: string,
    targetDateUtc8: string,
    client?: PoolClient
  ): Promise<{ tierId: string; points: number } | null> {
    const resolved = await this.attendanceTeacherPricingAdapter.getEffectiveTierOnDate(
      teacherId,
      targetDateUtc8,
      client
    );
    if (!resolved.priceTierId || resolved.pricePoints === null) {
      return null;
    }
    return {
      tierId: resolved.priceTierId,
      points: resolved.pricePoints,
    };
  }
}
