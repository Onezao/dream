/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import type { ConvertedSlotInfo, TimeslotScheduleKind } from './orders.types.js';

export interface ReservedHoldSlot {
  weekIndex: number;
  weekday: number;
  startSlot: number;
  lessonStartAtUtc8: Date;
}

export interface ExplicitHoldSlotInput {
  lessonDate: string;
  slotStartAt: string;
}

export interface ReservedExplicitHoldSlot {
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAtUtc8: Date;
  lessonEndAtUtc8: Date;
}

export interface ReserveExplicitHoldsParams {
  orderId: string;
  occupancyKind: 'PRE_SCHEDULE_HOLD';
  teacherId: string;
  studentProfileId: string;
  slots: ExplicitHoldSlotInput[];
}

export interface ReserveExplicitHoldsResult {
  reservedSlots: ReservedExplicitHoldSlot[];
}

export interface SwapExplicitHoldsParams extends ReserveExplicitHoldsParams {
  reason: string;
}

export interface ConvertHoldsDetailedParams {
  orderId: string;
  scheduleKind?: TimeslotScheduleKind;
  nowUtc8?: Date;
  allowUnder3h?: boolean;
}

export interface ConvertHoldsDetailedResult {
  convertedCount: number;
  convertedSlots: ConvertedSlotInfo[];
  expiredFallbackCount: number;
  under3hFallbackCount: number;
}

export interface ReserveHoldsParams {
  orderId: string;
  slotKind: 'ONE_ON_ONE' | 'GROUP';
  teacherId: string;
  studentProfileId?: string | null;
  classId?: string | null;
  nextCycleStartUtc8: string;
  slots: Array<{
    weekday: number;
    startSlot: number;
    weekIndex?: number;
  }>;
}

export interface ReserveHoldsResult {
  reservedSlots: ReservedHoldSlot[];
  skippedWeeks: number[];
}

/**
 * Port for M3A/M3D renewal hold occupancy management.
 */
export interface ScheduleHoldPort {
  isReady(): boolean;
  hasActiveHolds(client: PoolClient, orderId: string): Promise<boolean>;
  reserveHolds(client: PoolClient, params: ReserveHoldsParams): Promise<ReserveHoldsResult>;
  swapHolds(
    client: PoolClient,
    params: {
      orderId: string;
      slotKind: 'ONE_ON_ONE' | 'GROUP';
      teacherId: string;
      studentProfileId?: string | null;
      classId?: string | null;
      nextCycleStartUtc8: string;
      slots: Array<{ weekday: number; startSlot: number; weekIndex?: number }>;
      reason: string;
    }
  ): Promise<ReserveHoldsResult>;
  releaseHolds(client: PoolClient, orderId: string, reason: string): Promise<number>;
  convertHoldsToScheduled(
    client: PoolClient,
    params: { orderId: string; nowUtc8?: Date }
  ): Promise<number>;
  reserveExplicitHolds(
    client: PoolClient,
    params: ReserveExplicitHoldsParams
  ): Promise<ReserveExplicitHoldsResult>;
  swapExplicitHolds(
    client: PoolClient,
    params: SwapExplicitHoldsParams
  ): Promise<ReserveExplicitHoldsResult>;
  convertHoldsToScheduledDetailed(
    client: PoolClient,
    params: ConvertHoldsDetailedParams
  ): Promise<ConvertHoldsDetailedResult>;
}

/**
 * Fail-closed stub until M3A/M3D schedule hold adapter is wired.
 */
export class FailClosedScheduleHoldStub implements ScheduleHoldPort {
  isReady(): boolean {
    return false;
  }

  async hasActiveHolds(_client: PoolClient, _orderId: string): Promise<boolean> {
    throw new ApiError('Schedule hold port is not ready', 503, 'GUARD_NOT_READY');
  }

  async reserveHolds(
    _client: PoolClient,
    _params: ReserveHoldsParams
  ): Promise<ReserveHoldsResult> {
    throw new ApiError('Schedule hold port is not ready', 503, 'GUARD_NOT_READY');
  }

  async swapHolds(
    _client: PoolClient,
    _params: {
      orderId: string;
      slotKind: 'ONE_ON_ONE' | 'GROUP';
      teacherId: string;
      studentProfileId?: string | null;
      classId?: string | null;
      nextCycleStartUtc8: string;
      slots: Array<{ weekday: number; startSlot: number; weekIndex?: number }>;
      reason: string;
    }
  ): Promise<ReserveHoldsResult> {
    throw new ApiError('Schedule hold port is not ready', 503, 'GUARD_NOT_READY');
  }

  async releaseHolds(_client: PoolClient, _orderId: string, _reason: string): Promise<number> {
    throw new ApiError('Schedule hold port is not ready', 503, 'GUARD_NOT_READY');
  }

  async convertHoldsToScheduled(
    _client: PoolClient,
    _params: { orderId: string; nowUtc8?: Date }
  ): Promise<number> {
    throw new ApiError('Schedule hold port is not ready', 503, 'GUARD_NOT_READY');
  }

  async reserveExplicitHolds(
    _client: PoolClient,
    _params: ReserveExplicitHoldsParams
  ): Promise<ReserveExplicitHoldsResult> {
    throw new ApiError('Schedule hold port is not ready', 503, 'GUARD_NOT_READY');
  }

  async swapExplicitHolds(
    _client: PoolClient,
    _params: SwapExplicitHoldsParams
  ): Promise<ReserveExplicitHoldsResult> {
    throw new ApiError('Schedule hold port is not ready', 503, 'GUARD_NOT_READY');
  }

  async convertHoldsToScheduledDetailed(
    _client: PoolClient,
    _params: ConvertHoldsDetailedParams
  ): Promise<ConvertHoldsDetailedResult> {
    throw new ApiError('Schedule hold port is not ready', 503, 'GUARD_NOT_READY');
  }
}
