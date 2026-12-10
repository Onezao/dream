/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  TeacherScheduleQueryAdapter,
  type AttendanceTeacherPricingQueryPort,
  type TeacherScheduleQueryPort,
} from '@topeetop/dream-core';

export interface AttendanceTeacherPricingAdapterDeps {
  teacherScheduleQueryPort?: TeacherScheduleQueryPort;
}

/**
 * Infrastructure adapter resolving a teacher's effective price on a lesson date
 * for M3 substitution candidate filtering.
 *
 * Limitation: only the current tier plus one future pending price change are
 * covered; historical already-effective tier changes are not replayed. This is
 * acceptable because candidate filtering only applies to future lessons.
 */
export class AttendanceTeacherPricingAdapter implements AttendanceTeacherPricingQueryPort {
  private readonly teacherScheduleQueryPort: TeacherScheduleQueryPort;

  constructor(deps: AttendanceTeacherPricingAdapterDeps = {}) {
    this.teacherScheduleQueryPort =
      deps.teacherScheduleQueryPort ?? new TeacherScheduleQueryAdapter();
  }

  async getEffectiveTierOnDate(
    teacherId: string,
    lessonDate: string,
    client?: PoolClient
  ): Promise<{ priceTierId: string | null; pricePoints: number | null }> {
    const ctx = await this.teacherScheduleQueryPort.getScheduleContext(teacherId, client);
    if (ctx.pendingPriceSchedule && ctx.pendingPriceSchedule.effectiveDate <= lessonDate) {
      return {
        priceTierId: ctx.pendingPriceSchedule.toPriceTierId,
        pricePoints: ctx.pendingPriceSchedule.toPricePoints,
      };
    }
    return {
      priceTierId: ctx.currentPriceTierId,
      pricePoints: ctx.currentPricePoints,
    };
  }
}
