/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import {
  OperationRecordMapper,
} from '../../db/OperationRecordMapper.js';
import {
  SlotOverrideMapper,
  type SlotOverrideRecord,
} from '../../db/SlotOverrideMapper.js';
import {
  TeacherSlotOccupancyMapper,
} from '../../db/TeacherSlotOccupancyMapper.js';
import type { TeacherOwnershipQueryPort } from '../attendance/attendance.types.js';
import {
  type SchedulingActorContext,
  type SlotOverrideAction,
  type SlotOverridePort,
  type TeacherScheduleQueryPort,
  TimeSlotClock,
  type UpsertSlotOverrideInput,
  UpsertSlotOverrideSchema,
} from './scheduling.types.js';

const THREE_HOURS_MS = 3 * 3_600_000;

const AUDITED_SLOT_ACTION_TYPE: Partial<Record<SlotOverrideAction, string>> = {
  LOCK: 'SLOT_LOCK',
  UNLOCK: 'SLOT_UNLOCK',
  LEAVE: 'TEACHER_LEAVE_PROXY',
  CANCEL_LEAVE: 'TEACHER_LEAVE_RESUME',
};

export interface SlotOverrideServiceDeps {
  db?: DatabaseService;
  slotOverrideMapper?: SlotOverrideMapper;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  operationRecordMapper?: OperationRecordMapper;
  teacherScheduleQueryPort?: TeacherScheduleQueryPort;
  teacherOwnershipPort?: TeacherOwnershipQueryPort;
  now?: () => number;
}

/**
 * Manages `dream.slot_overrides` 3-state teacher availability lifecycle and 90-day UTC+8 cleanup.
 */
export class SlotOverrideService implements SlotOverridePort {
  private readonly db?: DatabaseService;
  private readonly slotOverrideMapper: SlotOverrideMapper;
  private readonly occupancyMapper: TeacherSlotOccupancyMapper;
  private readonly operationRecordMapper: OperationRecordMapper;
  private readonly teacherScheduleQueryPort?: TeacherScheduleQueryPort;
  private readonly teacherOwnershipPort?: TeacherOwnershipQueryPort;
  private readonly now: () => number;

  constructor(deps: SlotOverrideServiceDeps = {}) {
    this.db = deps.db;
    this.slotOverrideMapper = deps.slotOverrideMapper ?? new SlotOverrideMapper(this.db);
    this.occupancyMapper = deps.occupancyMapper ?? new TeacherSlotOccupancyMapper(this.db);
    this.operationRecordMapper = deps.operationRecordMapper ?? new OperationRecordMapper(this.db);
    this.teacherScheduleQueryPort = deps.teacherScheduleQueryPort;
    this.teacherOwnershipPort = deps.teacherOwnershipPort;
    this.now = deps.now ?? (() => Date.now());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  private async appendAuditRecord(
    client: PoolClient,
    params: {
      actor: SchedulingActorContext;
      input: UpsertSlotOverrideInput;
      slot30m: { lessonDate: string; slotStartAt: string };
      isUnder3h: boolean;
      isCrossGroupRescue: boolean;
    }
  ): Promise<void> {
    if (params.actor.role !== 'MONITOR' && params.actor.role !== 'ADMIN') {
      return;
    }
    const actionType = AUDITED_SLOT_ACTION_TYPE[params.input.action];
    if (!actionType) {
      return;
    }
    let origOwnerName: string | null = null;
    if (params.isCrossGroupRescue && this.teacherOwnershipPort) {
      const ownership = await this.teacherOwnershipPort.getTeacherOwnership(
        params.input.teacherId,
        client
      );
      origOwnerName = ownership.monitorDisplayName ?? null;
    }
    await this.operationRecordMapper.append(
      {
        operatorId: params.actor.accountId,
        operatorName: params.actor.accountName ?? params.actor.accountId,
        operatorRole: params.actor.role,
        actionType,
        targetSummary: `Teacher ${params.input.teacherId} ${params.slot30m.lessonDate} ${params.slot30m.slotStartAt}`,
        detailSummary: `Slot ${params.input.action} on ${params.slot30m.lessonDate} ${params.slot30m.slotStartAt}`,
        responsibleTeacherId: params.input.teacherId,
        isUnder3h: params.isUnder3h,
        isCrossGroupRescue: params.isCrossGroupRescue,
        origOwnerName,
        reason: params.input.reason ?? null,
        contextJson: {
          teacherId: params.input.teacherId,
          lessonDate: params.slot30m.lessonDate,
          slotStartAt: params.slot30m.slotStartAt,
          action: params.input.action,
        },
      },
      client
    );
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

    if (actor.role === 'MONITOR' && !this.teacherScheduleQueryPort) {
      throw new ApiError(
        'Teacher schedule query port is not configured',
        503,
        'GUARD_NOT_READY'
      );
    }

    const nowMs = this.now();
    if (TimeSlotClock.isSlotExpired(input.lessonDate, input.slotStartAt, nowMs)) {
      throw new ApiError(
        'Slot has already started or passed and cannot be modified',
        400,
        'SLOT_EXPIRED',
        { lessonDate: input.lessonDate, slotStartAt: input.slotStartAt }
      );
    }

    const slot30m = TimeSlotClock.computeSlot30m(input.lessonDate, input.slotStartAt);
    const isUnder3h = slot30m.lessonStartAt.getTime() - nowMs < THREE_HOURS_MS;
    let isCrossGroupRescue = false;

    if (this.teacherScheduleQueryPort) {
      const teacherCtx = await this.teacherScheduleQueryPort.getScheduleContext(input.teacherId);
      if (teacherCtx.status === 'RESIGNED') {
        throw new ApiError(
          'Teacher is resigned and slots are read-only',
          409,
          'TEACHER_RESIGNED_READONLY'
        );
      }
      if (teacherCtx.status === 'PENDING_BIND') {
        throw new ApiError(
          'Teacher account is pending bind and slots are read-only',
          409,
          'TEACHER_PENDING_BIND_READONLY'
        );
      }
      if (teacherCtx.resignationDate && input.lessonDate >= teacherCtx.resignationDate) {
        throw new ApiError(
          'Slot is on or after teacher resignation date',
          409,
          'TEACHER_RESIGNATION_BLOCKED'
        );
      }
      if (actor.role === 'MONITOR' && (!actor.monitorProfileId || teacherCtx.monitorProfileId !== actor.monitorProfileId)) {
        if (input.action !== 'LEAVE') {
          throw new ApiError(
            'Monitors cannot modify slots of teachers outside their group',
            403,
            'FORBIDDEN_CROSS_MONITOR_ACTION'
          );
        }
        if (!isUnder3h) {
          throw new ApiError(
            'Cross-group teacher leave proxy is only allowed within 3 hours before lesson start',
            403,
            'FORBIDDEN_CROSS_MONITOR_ACTION'
          );
        }
        isCrossGroupRescue = true;
      }
    }

    return this.runTx(async (client) => {
      const existing = await this.slotOverrideMapper.findOneForUpdate(
        input.teacherId,
        slot30m.lessonDate,
        slot30m.slotStartAt,
        client
      );

      if (input.action === 'OPEN') {
        if (existing?.overrideType === 'LOCKED_UNAVAILABLE' && actor.role === 'TEACHER') {
          throw new ApiError(
            'Teachers cannot override a slot locked by staff',
            403,
            'FORBIDDEN'
          );
        }
        const occupancies = await this.occupancyMapper.findByTeacherInRange(
          input.teacherId,
          slot30m.lessonDate,
          slot30m.lessonDate,
          client
        );
        const hasHoldConflict = occupancies.some(
          (o) =>
            o.slotStartAt === slot30m.slotStartAt &&
            (o.occupancyKind === 'RENEWAL_HOLD' || o.occupancyKind === 'PRE_SCHEDULE_HOLD')
        );
        if (hasHoldConflict) {
          throw new ApiError(
            'Cannot open a slot with an active hold',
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

        const saved = await this.slotOverrideMapper.upsertOverride(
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
        await this.appendAuditRecord(client, {
          actor,
          input,
          slot30m,
          isUnder3h,
          isCrossGroupRescue,
        });
        return saved;
      }

      if (input.action === 'UNLOCK') {
        if (existing?.overrideType === 'LOCKED_UNAVAILABLE') {
          await this.slotOverrideMapper.deleteOverride(
            input.teacherId,
            slot30m.lessonDate,
            slot30m.slotStartAt,
            client
          );
          await this.appendAuditRecord(client, {
            actor,
            input,
            slot30m,
            isUnder3h,
            isCrossGroupRescue,
          });
        }
        return null;
      }

      if (input.action === 'LEAVE') {
        const occupancies = await this.occupancyMapper.findByTeacherInRange(
          input.teacherId,
          slot30m.lessonDate,
          slot30m.lessonDate,
          client
        );
        const hasHoldConflict = occupancies.some(
          (o) =>
            o.slotStartAt === slot30m.slotStartAt &&
            (o.occupancyKind === 'RENEWAL_HOLD' || o.occupancyKind === 'PRE_SCHEDULE_HOLD')
        );
        if (hasHoldConflict) {
          throw new ApiError(
            'Cannot mark leave on a slot with an active hold',
            409,
            'SLOT_CONFLICT_DETECTED'
          );
        }

        const sourceBefore = existing?.overrideType === 'TEMP_OPEN' ? 'TEMP_OPEN' : 'TEMPLATE';
        const saved = await this.slotOverrideMapper.upsertOverride(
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
        await this.appendAuditRecord(client, {
          actor,
          input,
          slot30m,
          isUnder3h,
          isCrossGroupRescue,
        });
        return saved;
      }

      // CANCEL_LEAVE
      if (existing?.overrideType === 'LEAVE_UNAVAILABLE') {
        if (existing.sourceBefore === 'TEMP_OPEN') {
          const saved = await this.slotOverrideMapper.upsertOverride(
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
          await this.appendAuditRecord(client, {
            actor,
            input,
            slot30m,
            isUnder3h,
            isCrossGroupRescue,
          });
          return saved;
        }
        await this.slotOverrideMapper.deleteOverride(
          input.teacherId,
          slot30m.lessonDate,
          slot30m.slotStartAt,
          client
        );
        await this.appendAuditRecord(client, {
          actor,
          input,
          slot30m,
          isUnder3h,
          isCrossGroupRescue,
        });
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
