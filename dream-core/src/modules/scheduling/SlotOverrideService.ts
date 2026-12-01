/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import {
  SlotOverrideMapper,
  type SlotOverrideRecord,
} from '../../db/SlotOverrideMapper.js';
import {
  TeacherSlotOccupancyMapper,
} from '../../db/TeacherSlotOccupancyMapper.js';
import {
  type SchedulingActorContext,
  type SlotOverridePort,
  type TeacherScheduleQueryPort,
  TimeSlotClock,
  type UpsertSlotOverrideInput,
  UpsertSlotOverrideSchema,
} from './scheduling.types.js';

export interface SlotOverrideServiceDeps {
  db?: DatabaseService;
  slotOverrideMapper?: SlotOverrideMapper;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  teacherScheduleQueryPort?: TeacherScheduleQueryPort;
  now?: () => number;
}

/**
 * Manages `dream.slot_overrides` 3-state teacher availability lifecycle and 90-day UTC+8 cleanup.
 */
export class SlotOverrideService implements SlotOverridePort {
  private readonly db?: DatabaseService;
  private readonly slotOverrideMapper: SlotOverrideMapper;
  private readonly occupancyMapper: TeacherSlotOccupancyMapper;
  private readonly teacherScheduleQueryPort?: TeacherScheduleQueryPort;
  private readonly now: () => number;

  constructor(deps: SlotOverrideServiceDeps = {}) {
    this.db = deps.db;
    this.slotOverrideMapper = deps.slotOverrideMapper ?? new SlotOverrideMapper(this.db);
    this.occupancyMapper = deps.occupancyMapper ?? new TeacherSlotOccupancyMapper(this.db);
    this.teacherScheduleQueryPort = deps.teacherScheduleQueryPort;
    this.now = deps.now ?? (() => Date.now());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  async applyAction(
    rawInput: UpsertSlotOverrideInput,
    actor: SchedulingActorContext
  ): Promise<SlotOverrideRecord | null> {
    const input = UpsertSlotOverrideSchema.parse(rawInput);

    if (actor.role === 'PARENT') {
      throw new ApiError('Parents cannot modify teacher slot overrides', 403, 'FORBIDDEN');
    }

    if (actor.role === 'TEACHER') {
      if (actor.teacherProfileId !== input.teacherId) {
        throw new ApiError(
          'Teachers can only modify their own availability overrides',
          403,
          'FORBIDDEN'
        );
      }
      if (input.action === 'LOCK' || input.action === 'UNLOCK') {
        throw new ApiError(
          'Only monitors or administrators can lock or unlock teacher slots',
          403,
          'FORBIDDEN'
        );
      }
    }

    const todayUtc8 = TimeSlotClock.getTodayDateUtc8(new Date(this.now()));
    if (input.lessonDate < todayUtc8) {
      throw new ApiError(
        'Cannot modify availability overrides for past dates',
        400,
        'OUTSIDE_BOOKING_WINDOW'
      );
    }

    if (this.teacherScheduleQueryPort) {
      const ctx = await this.teacherScheduleQueryPort.getScheduleContext(input.teacherId);
      if (ctx.resignationDate && input.lessonDate >= ctx.resignationDate) {
        throw new ApiError(
          'Slot is on or after teacher resignation date',
          409,
          'TEACHER_RESIGNATION_BLOCKED'
        );
      }
    }

    const slot30m = TimeSlotClock.computeSlot30m(input.lessonDate, input.slotStartAt);

    return this.runTx(async (client) => {
      const existing = await this.slotOverrideMapper.findOneForUpdate(
        input.teacherId,
        slot30m.lessonDate,
        slot30m.slotStartAt,
        client
      );

      if (input.action === 'OPEN') {
        return this.slotOverrideMapper.upsertOverride(
          {
            teacherId: input.teacherId,
            lessonDate: slot30m.lessonDate,
            slotStartAt: slot30m.slotStartAt,
            slotEndAt: slot30m.slotEndAt,
            lessonStartAt: slot30m.lessonStartAt,
            lessonEndAt: slot30m.lessonEndAt,
            overrideType: 'TEMP_OPEN',
            sourceBefore: null,
            reason: input.reason ?? null,
            createdBy: actor.accountId,
          },
          client
        );
      }

      if (input.action === 'RESTORE_OFF') {
        if (existing?.overrideType === 'TEMP_OPEN') {
          await this.slotOverrideMapper.deleteOverride(
            input.teacherId,
            slot30m.lessonDate,
            slot30m.slotStartAt,
            client
          );
        }
        return null;
      }

      if (input.action === 'LOCK') {
        const occupancies = await this.occupancyMapper.findByTeacherInRange(
          input.teacherId,
          slot30m.lessonDate,
          slot30m.lessonDate,
          client
        );
        const hasConflict = occupancies.some((o) => o.slotStartAt === slot30m.slotStartAt);
        if (hasConflict) {
          throw new ApiError(
            'Cannot lock a slot that already has a lesson or renewal hold',
            409,
            'SLOT_CONFLICT_DETECTED'
          );
        }

        return this.slotOverrideMapper.upsertOverride(
          {
            teacherId: input.teacherId,
            lessonDate: slot30m.lessonDate,
            slotStartAt: slot30m.slotStartAt,
            slotEndAt: slot30m.slotEndAt,
            lessonStartAt: slot30m.lessonStartAt,
            lessonEndAt: slot30m.lessonEndAt,
            overrideType: 'LOCKED_UNAVAILABLE',
            sourceBefore: null,
            reason: input.reason ?? null,
            createdBy: actor.accountId,
          },
          client
        );
      }

      if (input.action === 'UNLOCK') {
        if (existing?.overrideType === 'LOCKED_UNAVAILABLE') {
          await this.slotOverrideMapper.deleteOverride(
            input.teacherId,
            slot30m.lessonDate,
            slot30m.slotStartAt,
            client
          );
        }
        return null;
      }

      if (input.action === 'LEAVE') {
        const sourceBefore = existing?.overrideType === 'TEMP_OPEN' ? 'TEMP_OPEN' : 'TEMPLATE';
        return this.slotOverrideMapper.upsertOverride(
          {
            teacherId: input.teacherId,
            lessonDate: slot30m.lessonDate,
            slotStartAt: slot30m.slotStartAt,
            slotEndAt: slot30m.slotEndAt,
            lessonStartAt: slot30m.lessonStartAt,
            lessonEndAt: slot30m.lessonEndAt,
            overrideType: 'LEAVE_UNAVAILABLE',
            sourceBefore,
            reason: input.reason ?? null,
            createdBy: actor.accountId,
          },
          client
        );
      }

      // CANCEL_LEAVE
      if (existing?.overrideType === 'LEAVE_UNAVAILABLE') {
        if (existing.sourceBefore === 'TEMP_OPEN') {
          return this.slotOverrideMapper.upsertOverride(
            {
              teacherId: input.teacherId,
              lessonDate: slot30m.lessonDate,
              slotStartAt: slot30m.slotStartAt,
              slotEndAt: slot30m.slotEndAt,
              lessonStartAt: slot30m.lessonStartAt,
              lessonEndAt: slot30m.lessonEndAt,
              overrideType: 'TEMP_OPEN',
              sourceBefore: null,
              reason: input.reason ?? null,
              createdBy: actor.accountId,
            },
            client
          );
        }
        await this.slotOverrideMapper.deleteOverride(
          input.teacherId,
          slot30m.lessonDate,
          slot30m.slotStartAt,
          client
        );
      }
      return null;
    });
  }

  async applyTeacherLeaveOverrides(
    client: PoolClient,
    params: {
      teacherId: string;
      slots: Array<{ lessonDate: string; slotStartAt: string }>;
      reason?: string;
      actorAccountId: string;
    }
  ): Promise<void> {
    if (params.slots.length === 0) {
      return;
    }
    const existingOverrides = await this.slotOverrideMapper.lockByTeacherSlots(
      params.teacherId,
      params.slots,
      client
    );
    const existingMap = new Map(
      existingOverrides.map((o) => [`${o.lessonDate}|${o.slotStartAt}`, o])
    );

    const sortedSlots = [...params.slots].sort((a, b) =>
      `${a.lessonDate}|${a.slotStartAt}`.localeCompare(`${b.lessonDate}|${b.slotStartAt}`)
    );

    for (const slot of sortedSlots) {
      const slot30m = TimeSlotClock.computeSlot30m(slot.lessonDate, slot.slotStartAt);
      const existing = existingMap.get(`${slot30m.lessonDate}|${slot30m.slotStartAt}`);
      const sourceBefore = existing?.overrideType === 'TEMP_OPEN' ? 'TEMP_OPEN' : 'TEMPLATE';
      await this.slotOverrideMapper.upsertOverride(
        {
          teacherId: params.teacherId,
          lessonDate: slot30m.lessonDate,
          slotStartAt: slot30m.slotStartAt,
          slotEndAt: slot30m.slotEndAt,
          lessonStartAt: slot30m.lessonStartAt,
          lessonEndAt: slot30m.lessonEndAt,
          overrideType: 'LEAVE_UNAVAILABLE',
          sourceBefore,
          reason: params.reason ?? null,
          createdBy: params.actorAccountId,
        },
        client
      );
    }
  }

  async restoreTeacherLeaveOverrides(
    client: PoolClient,
    params: {
      teacherId: string;
      slots: Array<{ lessonDate: string; slotStartAt: string }>;
    }
  ): Promise<void> {
    if (params.slots.length === 0) {
      return;
    }
    const existingOverrides = await this.slotOverrideMapper.lockByTeacherSlots(
      params.teacherId,
      params.slots,
      client
    );
    const existingMap = new Map(
      existingOverrides.map((o) => [`${o.lessonDate}|${o.slotStartAt}`, o])
    );

    for (const slot of params.slots) {
      const slot30m = TimeSlotClock.computeSlot30m(slot.lessonDate, slot.slotStartAt);
      const existing = existingMap.get(`${slot30m.lessonDate}|${slot30m.slotStartAt}`);
      if (!existing || existing.overrideType !== 'LEAVE_UNAVAILABLE') {
        continue;
      }
      if (existing.sourceBefore === 'TEMP_OPEN') {
        await this.slotOverrideMapper.upsertOverride(
          {
            teacherId: params.teacherId,
            lessonDate: slot30m.lessonDate,
            slotStartAt: slot30m.slotStartAt,
            slotEndAt: slot30m.slotEndAt,
            lessonStartAt: slot30m.lessonStartAt,
            lessonEndAt: slot30m.lessonEndAt,
            overrideType: 'TEMP_OPEN',
            sourceBefore: null,
            reason: existing.reason,
            createdBy: existing.createdBy,
          },
          client
        );
      } else {
        await this.slotOverrideMapper.deleteOverride(
          params.teacherId,
          slot30m.lessonDate,
          slot30m.slotStartAt,
          client
        );
      }
    }
  }

  /**
   * Deletes `slot_overrides` strictly older than 90 days in UTC+8.
   */
  async cleanupExpiredOverrides(now?: Date): Promise<number> {
    const todayUtc8 = TimeSlotClock.getTodayDateUtc8(now ?? new Date(this.now()));
    const cutoffDateUtc8 = TimeSlotClock.addDaysIsoDate(todayUtc8, -90);
    return this.slotOverrideMapper.deleteExpiredBeforeDate(cutoffDateUtc8);
  }
}
