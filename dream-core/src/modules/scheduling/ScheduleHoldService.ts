/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import { SlotOverrideMapper } from '../../db/SlotOverrideMapper.js';
import {
  type CreateTeacherSlotOccupancyDbInput,
  TeacherSlotOccupancyMapper,
  type TeacherSlotOccupancyRecord,
} from '../../db/TeacherSlotOccupancyMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type {
  ReservedHoldSlot,
  ReserveHoldsParams,
  ReserveHoldsResult,
  ScheduleHoldPort,
} from '../orders/ScheduleHoldPort.js';
import { type ClassSchedulePort, TimeSlotClock } from './scheduling.types.js';

export interface ScheduleHoldServiceDeps {
  db?: DatabaseService;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  slotOverrideMapper?: SlotOverrideMapper;
  timeslotMapper?: TimeslotMapper;
  classSchedulePort?: ClassSchedulePort;
}

/**
 * Implements M2's `ScheduleHoldPort` using `dream.teacher_slot_occupancies` as the SSOT.
 */
export class ScheduleHoldService implements ScheduleHoldPort {
  private readonly db?: DatabaseService;
  private readonly occupancyMapper: TeacherSlotOccupancyMapper;
  private readonly slotOverrideMapper: SlotOverrideMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly classSchedulePort?: ClassSchedulePort;

  constructor(deps: ScheduleHoldServiceDeps = {}) {
    this.db = deps.db;
    this.occupancyMapper = deps.occupancyMapper ?? new TeacherSlotOccupancyMapper(this.db);
    this.slotOverrideMapper = deps.slotOverrideMapper ?? new SlotOverrideMapper(this.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(this.db);
    this.classSchedulePort = deps.classSchedulePort;
  }

  isReady(): boolean {
    return true;
  }

  async hasActiveHolds(client: PoolClient, orderId: string): Promise<boolean> {
    return this.occupancyMapper.hasActiveHoldsByOrderId(orderId, client);
  }

  async reserveHolds(
    client: PoolClient,
    params: ReserveHoldsParams
  ): Promise<ReserveHoldsResult> {
    const reservedSlots: ReservedHoldSlot[] = [];
    const skippedWeeksSet = new Set<number>();

    const slotsByWeek = new Map<
      number,
      Array<{ weekday: number; startSlot: number; weekIndex: number }>
    >();
    for (const slot of params.slots) {
      const weekIndex = slot.weekIndex ?? 1;
      const list = slotsByWeek.get(weekIndex) ?? [];
      list.push({ weekday: slot.weekday, startSlot: slot.startSlot, weekIndex });
      slotsByWeek.set(weekIndex, list);
    }

    const sortedWeeks = [...slotsByWeek.keys()].sort((a, b) => a - b);

    for (const weekIndex of sortedWeeks) {
      const weekSlots = slotsByWeek.get(weekIndex) ?? [];
      const expandedInputs: CreateTeacherSlotOccupancyDbInput[] = [];
      const weekReservedCandidates: ReservedHoldSlot[] = [];
      const checkKeys: Array<{ lessonDate: string; slotStartAt: string }> = [];

      for (const s of weekSlots) {
        const dayOffset = (weekIndex - 1) * 7 + (s.weekday - 1);
        const lessonDate = TimeSlotClock.addDaysIsoDate(params.nextCycleStartUtc8, dayOffset);
        const slotStartAt = TimeSlotClock.slotIndexToHm(s.startSlot);

        if (params.slotKind === 'GROUP') {
          const slot60 = TimeSlotClock.computeSlot60m(lessonDate, slotStartAt);
          for (const half of [slot60.first, slot60.second]) {
            checkKeys.push({ lessonDate: half.lessonDate, slotStartAt: half.slotStartAt });
            expandedInputs.push({
              teacherId: params.teacherId,
              lessonDate: half.lessonDate,
              slotStartAt: half.slotStartAt,
              slotEndAt: half.slotEndAt,
              lessonStartAt: half.lessonStartAt,
              lessonEndAt: half.lessonEndAt,
              occupancyKind: 'RENEWAL_HOLD',
              renewalOrderId: params.orderId,
              holdStudentProfileId: null,
              holdClassId: params.classId ?? null,
            });
          }
          weekReservedCandidates.push({
            weekIndex,
            weekday: s.weekday,
            startSlot: s.startSlot,
            lessonStartAtUtc8: slot60.lessonStartAt,
          });
        } else {
          const slot30 = TimeSlotClock.computeSlot30m(lessonDate, slotStartAt);
          checkKeys.push({ lessonDate: slot30.lessonDate, slotStartAt: slot30.slotStartAt });
          expandedInputs.push({
            teacherId: params.teacherId,
            lessonDate: slot30.lessonDate,
            slotStartAt: slot30.slotStartAt,
            slotEndAt: slot30.slotEndAt,
            lessonStartAt: slot30.lessonStartAt,
            lessonEndAt: slot30.lessonEndAt,
            occupancyKind: 'RENEWAL_HOLD',
            renewalOrderId: params.orderId,
            holdStudentProfileId: params.studentProfileId ?? null,
            holdClassId: null,
          });
          weekReservedCandidates.push({
            weekIndex,
            weekday: s.weekday,
            startSlot: s.startSlot,
            lessonStartAtUtc8: slot30.lessonStartAt,
          });
        }
      }

      // Check overrides for unavailable slots in this week
      const overrides = await this.slotOverrideMapper.lockByTeacherSlots(
        params.teacherId,
        checkKeys,
        client
      );
      const hasUnavailableOverride = overrides.some(
        (o) => o.overrideType === 'LOCKED_UNAVAILABLE' || o.overrideType === 'LEAVE_UNAVAILABLE'
      );
      if (hasUnavailableOverride) {
        skippedWeeksSet.add(weekIndex);
        continue;
      }

      expandedInputs.sort((a, b) =>
        `${a.lessonDate}|${a.slotStartAt}`.localeCompare(`${b.lessonDate}|${b.slotStartAt}`)
      );

      const inserted = await this.occupancyMapper.tryInsertHoldOccupancies(
        expandedInputs,
        client
      );

      if (inserted.length < expandedInputs.length) {
        // Partial conflict in this week: roll back inserted rows for this week and skip week
        if (inserted.length > 0) {
          await this.occupancyMapper.deleteByIds(
            inserted.map((r) => r.id),
            client
          );
        }
        skippedWeeksSet.add(weekIndex);
        continue;
      }

      reservedSlots.push(...weekReservedCandidates);
    }

    return {
      reservedSlots,
      skippedWeeks: [...skippedWeeksSet].sort((a, b) => a - b),
    };
  }

  async releaseHolds(client: PoolClient, orderId: string, _reason: string): Promise<number> {
    return this.occupancyMapper.deleteByOrderId(orderId, client);
  }

  async convertHoldsToScheduled(
    client: PoolClient,
    params: { orderId: string; nowUtc8?: Date }
  ): Promise<number> {
    const holds = await this.occupancyMapper.lockHoldsByOrderId(params.orderId, client);
    if (holds.length === 0) {
      return 0;
    }

    const unscheduled = await this.timeslotMapper.lockUnscheduledByOrderId(params.orderId, client);
    const now = params.nowUtc8 ?? new Date();

    const isGroup = holds.some((h) => h.holdClassId !== null);
    const lessonGroups: TeacherSlotOccupancyRecord[][] = [];

    if (isGroup) {
      for (let i = 0; i < holds.length; i += 2) {
        const first = holds[i];
        const second = holds[i + 1];
        if (first && second && first.lessonDate === second.lessonDate) {
          lessonGroups.push([first, second]);
        } else if (first) {
          lessonGroups.push([first]);
        }
      }
    } else {
      for (const h of holds) {
        lessonGroups.push([h]);
      }
    }

    let convertedCount = 0;
    let tsIndex = 0;
    const expiredHoldIds: string[] = [];
    let groupClassId: string | null = null;

    for (const group of lessonGroups) {
      const first = group[0];
      const last = group[group.length - 1];
      const targetTs = unscheduled[tsIndex];

      if (first.lessonStartAt <= now || !targetTs) {
        for (const occ of group) {
          expiredHoldIds.push(occ.id);
        }
        continue;
      }

      tsIndex += 1;
      if (targetTs.classId) {
        groupClassId = targetTs.classId;
      }

      await this.timeslotMapper.markScheduled(
        {
          id: targetTs.id,
          scheduleKind: 'FIXED',
          lessonDate: first.lessonDate,
          slotStartAt: first.slotStartAt,
          slotEndAt: last.slotEndAt,
          lessonStartAt: first.lessonStartAt,
          lessonEndAt: last.lessonEndAt,
          originalTeacherId: first.teacherId,
          currentTeacherId: first.teacherId,
          actualStudentProfileId:
            targetTs.slotKind === 'ONE_ON_ONE'
              ? (targetTs.studentProfileId ?? first.holdStudentProfileId)
              : null,
          scheduleBatchId: null,
        },
        client
      );

      await this.occupancyMapper.upgradeHoldIdsToLessonPrimary(
        group.map((g) => g.id),
        targetTs.id,
        client
      );
      convertedCount += 1;
    }

    if (expiredHoldIds.length > 0) {
      await this.occupancyMapper.deleteByIds(expiredHoldIds, client);
    }

    if (groupClassId && convertedCount > 0 && this.classSchedulePort) {
      await this.classSchedulePort.syncFirstScheduledAt(client, groupClassId);
    }

    return convertedCount;
  }
}
