/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, DatabaseService } from '@topeetop/shared-core';
import { ClassStudentMapper } from '../../db/ClassStudentMapper.js';
import { SlotOverrideMapper } from '../../db/SlotOverrideMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import {
  type CreateTeacherSlotOccupancyDbInput,
  TeacherSlotOccupancyMapper,
  type TeacherSlotOccupancyRecord,
} from '../../db/TeacherSlotOccupancyMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type {
  ConvertHoldsDetailedParams,
  ConvertHoldsDetailedResult,
  ReservedExplicitHoldSlot,
  ReservedHoldSlot,
  ReserveExplicitHoldsParams,
  ReserveExplicitHoldsResult,
  ReserveHoldsParams,
  ReserveHoldsResult,
  ScheduleHoldPort,
  SwapExplicitHoldsParams,
} from '../orders/ScheduleHoldPort.js';
import type { ConvertedSlotInfo } from '../orders/orders.types.js';
import { type ClassSchedulePort, type ExpandedSlot30m, TimeSlotClock } from './scheduling.types.js';
import { StudentScheduleConflictChecker } from './StudentScheduleConflictChecker.js';

export interface ScheduleHoldServiceDeps {
  db?: DatabaseService;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  slotOverrideMapper?: SlotOverrideMapper;
  timeslotMapper?: TimeslotMapper;
  classSchedulePort?: ClassSchedulePort;
  studentProfileMapper?: StudentProfileMapper;
  classStudentMapper?: ClassStudentMapper;
  conflictChecker?: StudentScheduleConflictChecker;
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
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly conflictChecker: StudentScheduleConflictChecker;

  constructor(deps: ScheduleHoldServiceDeps = {}) {
    this.db = deps.db;
    this.occupancyMapper = deps.occupancyMapper ?? new TeacherSlotOccupancyMapper(this.db);
    this.slotOverrideMapper = deps.slotOverrideMapper ?? new SlotOverrideMapper(this.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(this.db);
    this.classSchedulePort = deps.classSchedulePort;
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(this.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(this.db);
    this.conflictChecker =
      deps.conflictChecker ??
      new StudentScheduleConflictChecker({
        timeslotMapper: this.timeslotMapper,
        occupancyMapper: this.occupancyMapper,
        classStudentMapper: this.classStudentMapper,
      });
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

  /**
   * Atomically replaces an auto-renewal order's HOLDs inside the caller's transaction.
   * The caller owns commit/rollback; this method never opens its own connection.
   * Students are locked before occupancy rows (same order as submitBatch) to avoid
   * lock-order deadlocks between concurrent renewal swaps and scheduling batches.
   */
  async swapHolds(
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
  ): Promise<ReserveHoldsResult> {
    if (params.slots.length === 0) {
      throw new ApiError(
        'At least one slot is required for hold swap',
        400,
        'VALIDATION_FAILED'
      );
    }

    const studentIds = await this.resolveAndLockStudents(client, params);
    await this.releaseHolds(client, params.orderId, params.reason);
    const expandedSlots = this.expandRequestedSlots(params);

    if (params.slotKind === 'GROUP') {
      await this.conflictChecker.assertNoGroupOverlap(studentIds, expandedSlots, client);
    } else {
      await this.conflictChecker.assertNoOverlap(studentIds, expandedSlots, client);
    }

    const { reason: _reason, ...reserveParams } = params;
    const reserved = await this.reserveHolds(client, reserveParams);
    if (reserved.skippedWeeks.length > 0) {
      throw new ApiError(
        'Requested slot conflicts with an existing occupancy',
        409,
        'SLOT_CONFLICT_DETECTED'
      );
    }
    return reserved;
  }

  private async resolveAndLockStudents(
    client: PoolClient,
    params: {
      slotKind: 'ONE_ON_ONE' | 'GROUP';
      studentProfileId?: string | null;
      classId?: string | null;
    }
  ): Promise<string[]> {
    if (params.slotKind === 'GROUP') {
      if (!params.classId) {
        throw new ApiError(
          'classId is required for group hold swap',
          400,
          'VALIDATION_FAILED'
        );
      }
      const members = await this.classStudentMapper.listByClassId(
        params.classId,
        ['ACTIVE'],
        client
      );
      const studentIds = [...new Set(members.map((m) => m.studentProfileId))].sort((a, b) =>
        a.localeCompare(b)
      );
      for (const sid of studentIds) {
        const student = await this.studentProfileMapper.findByIdForUpdate(sid, client);
        if (!student) {
          throw new ApiError('Student profile not found', 404, 'STUDENT_NOT_FOUND');
        }
      }
      return studentIds;
    }

    if (!params.studentProfileId) {
      throw new ApiError(
        'studentProfileId is required for 1v1 hold swap',
        400,
        'VALIDATION_FAILED'
      );
    }
    const student = await this.studentProfileMapper.findByIdForUpdate(
      params.studentProfileId,
      client
    );
    if (!student) {
      throw new ApiError('Student profile not found', 404, 'STUDENT_NOT_FOUND');
    }
    return [params.studentProfileId];
  }

  private expandRequestedSlots(params: {
    slotKind: 'ONE_ON_ONE' | 'GROUP';
    nextCycleStartUtc8: string;
    slots: Array<{ weekday: number; startSlot: number; weekIndex?: number }>;
  }): ExpandedSlot30m[] {
    const expandedSlots: ExpandedSlot30m[] = [];
    for (const slot of params.slots) {
      const weekIndex = slot.weekIndex ?? 1;
      const dayOffset = (weekIndex - 1) * 7 + (slot.weekday - 1);
      const lessonDate = TimeSlotClock.addDaysIsoDate(params.nextCycleStartUtc8, dayOffset);
      const slotStartAt = TimeSlotClock.slotIndexToHm(slot.startSlot);

      if (params.slotKind === 'GROUP') {
        const slot60 = TimeSlotClock.computeSlot60m(lessonDate, slotStartAt);
        expandedSlots.push(slot60.first, slot60.second);
      } else {
        expandedSlots.push(TimeSlotClock.computeSlot30m(lessonDate, slotStartAt));
      }
    }
    return expandedSlots;
  }

  async releaseHolds(client: PoolClient, orderId: string, _reason: string): Promise<number> {
    return this.occupancyMapper.deleteByOrderId(orderId, client);
  }

  /**
   * Reserves explicit calendar dates as PRE_SCHEDULE_HOLD occupancies.
   * Throws 409 SLOT_CONFLICT_DETECTED if any slot has an unavailable override or existing occupancy.
   */
  async reserveExplicitHolds(
    client: PoolClient,
    params: ReserveExplicitHoldsParams
  ): Promise<ReserveExplicitHoldsResult> {
    if (params.slots.length === 0) {
      return { reservedSlots: [] };
    }

    const expanded = params.slots.map((s) => TimeSlotClock.computeSlot30m(s.lessonDate, s.slotStartAt));
    expanded.sort((a, b) =>
      `${a.lessonDate}|${a.slotStartAt}`.localeCompare(`${b.lessonDate}|${b.slotStartAt}`)
    );

    const checkKeys = expanded.map((s) => ({
      lessonDate: s.lessonDate,
      slotStartAt: s.slotStartAt,
    }));
    const overrides = await this.slotOverrideMapper.lockByTeacherSlots(
      params.teacherId,
      checkKeys,
      client
    );
    const hasUnavailable = overrides.some(
      (o) => o.overrideType === 'LOCKED_UNAVAILABLE' || o.overrideType === 'LEAVE_UNAVAILABLE'
    );
    if (hasUnavailable) {
      throw new ApiError(
        'Requested slot is unavailable due to teacher lock or leave',
        409,
        'SLOT_CONFLICT_DETECTED'
      );
    }

    const inputs: CreateTeacherSlotOccupancyDbInput[] = expanded.map((slot30) => ({
      teacherId: params.teacherId,
      lessonDate: slot30.lessonDate,
      slotStartAt: slot30.slotStartAt,
      slotEndAt: slot30.slotEndAt,
      lessonStartAt: slot30.lessonStartAt,
      lessonEndAt: slot30.lessonEndAt,
      occupancyKind: params.occupancyKind,
      renewalOrderId: params.orderId,
      holdStudentProfileId: params.studentProfileId,
      holdClassId: null,
    }));

    const inserted = await this.occupancyMapper.tryInsertHoldOccupancies(inputs, client);
    if (inserted.length < inputs.length) {
      if (inserted.length > 0) {
        await this.occupancyMapper.deleteByIds(
          inserted.map((r) => r.id),
          client
        );
      }
      throw new ApiError(
        'Requested slot conflicts with an existing occupancy',
        409,
        'SLOT_CONFLICT_DETECTED'
      );
    }

    const reservedSlots: ReservedExplicitHoldSlot[] = expanded.map((slot30) => ({
      lessonDate: slot30.lessonDate,
      slotStartAt: slot30.slotStartAt,
      slotEndAt: slot30.slotEndAt,
      lessonStartAtUtc8: slot30.lessonStartAt,
      lessonEndAtUtc8: slot30.lessonEndAt,
    }));

    return { reservedSlots };
  }

  /**
   * Atomically replaces an order's explicit PRE_SCHEDULE_HOLD occupancies inside the caller's tx.
   * Follows strict lock order: student -> releaseHolds -> conflictChecker.assertNoOverlap -> reserveExplicitHolds.
   */
  async swapExplicitHolds(
    client: PoolClient,
    params: SwapExplicitHoldsParams
  ): Promise<ReserveExplicitHoldsResult> {
    const student = await this.studentProfileMapper.findByIdForUpdate(
      params.studentProfileId,
      client
    );
    if (!student) {
      throw new ApiError('Student profile not found', 404, 'STUDENT_NOT_FOUND');
    }

    await this.releaseHolds(client, params.orderId, params.reason);

    if (params.slots.length === 0) {
      return { reservedSlots: [] };
    }

    const expandedSlots = params.slots.map((s) =>
      TimeSlotClock.computeSlot30m(s.lessonDate, s.slotStartAt)
    );
    await this.conflictChecker.assertNoOverlap([params.studentProfileId], expandedSlots, client);

    return this.reserveExplicitHolds(client, {
      orderId: params.orderId,
      occupancyKind: params.occupancyKind,
      teacherId: params.teacherId,
      studentProfileId: params.studentProfileId,
      slots: params.slots,
    });
  }

  async convertHoldsToScheduledDetailed(
    client: PoolClient,
    params: ConvertHoldsDetailedParams
  ): Promise<ConvertHoldsDetailedResult> {
    const holds = await this.occupancyMapper.lockHoldsByOrderId(params.orderId, client);
    if (holds.length === 0) {
      return {
        convertedCount: 0,
        convertedSlots: [],
        expiredFallbackCount: 0,
        under3hFallbackCount: 0,
      };
    }

    const unscheduled = await this.timeslotMapper.lockUnscheduledByOrderId(params.orderId, client);
    const now = params.nowUtc8 ?? new Date();
    const nowMs = now.getTime();
    const scheduleKind = params.scheduleKind ?? 'FIXED';
    const threeHoursMs = 3 * 3_600_000;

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
    let expiredFallbackCount = 0;
    let under3hFallbackCount = 0;
    const convertedSlots: ConvertedSlotInfo[] = [];
    let tsIndex = 0;
    const releasedHoldIds: string[] = [];
    let groupClassId: string | null = null;

    for (const group of lessonGroups) {
      const first = group[0];
      const last = group[group.length - 1];
      const targetTs = unscheduled[tsIndex];
      const startMs = first.lessonStartAt.getTime();

      if (startMs <= nowMs) {
        for (const occ of group) {
          releasedHoldIds.push(occ.id);
        }
        expiredFallbackCount += 1;
        continue;
      }

      if (params.allowUnder3h === false && startMs - nowMs < threeHoursMs) {
        for (const occ of group) {
          releasedHoldIds.push(occ.id);
        }
        under3hFallbackCount += 1;
        continue;
      }

      if (!targetTs) {
        for (const occ of group) {
          releasedHoldIds.push(occ.id);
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
          scheduleKind,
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
      convertedSlots.push({
        timeslotId: targetTs.id,
        lessonDate: first.lessonDate,
        slotStartAt: first.slotStartAt,
        slotEndAt: last.slotEndAt,
        lessonStartAt: first.lessonStartAt,
      });
    }

    if (releasedHoldIds.length > 0) {
      await this.occupancyMapper.deleteByIds(releasedHoldIds, client);
    }

    if (groupClassId && convertedCount > 0 && this.classSchedulePort) {
      await this.classSchedulePort.syncFirstScheduledAt(client, groupClassId);
    }

    return {
      convertedCount,
      convertedSlots,
      expiredFallbackCount,
      under3hFallbackCount,
    };
  }

  async convertHoldsToScheduled(
    client: PoolClient,
    params: { orderId: string; nowUtc8?: Date }
  ): Promise<number> {
    const detailed = await this.convertHoldsToScheduledDetailed(client, {
      orderId: params.orderId,
      nowUtc8: params.nowUtc8,
      scheduleKind: 'FIXED',
    });
    return detailed.convertedCount;
  }
}
