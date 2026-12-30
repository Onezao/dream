/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AttendanceAnomalyMapper } from '../../db/AttendanceAnomalyMapper.js';
import { ClassStudentMapper } from '../../db/ClassStudentMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import { OperationRecordMapper } from '../../db/OperationRecordMapper.js';
import { SlotOverrideMapper, type SlotOverrideRecord } from '../../db/SlotOverrideMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import {
  type SubstitutionAttribution,
  SubstitutionTicketMapper,
  type SubstitutionTicketRecord,
} from '../../db/SubstitutionTicketMapper.js';
import { TeacherLeaveRequestMapper } from '../../db/TeacherLeaveRequestMapper.js';
import { TeacherLeaveSlotMapper } from '../../db/TeacherLeaveSlotMapper.js';
import {
  type CreateTeacherSlotOccupancyDbInput,
  TeacherSlotOccupancyMapper,
} from '../../db/TeacherSlotOccupancyMapper.js';
import {
  TeacherWeeklyTemplateMapper,
  type WeeklyDayKey,
} from '../../db/TeacherWeeklyTemplateMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type { TimeslotRecord } from '../orders/orders.types.js';
import { TimeSlotClock } from '../scheduling/scheduling.types.js';
import {
  assertPostStartConfirmed,
  mergePostStartContext,
  type PostStartCheckResult,
} from '../shared/PostStartConfirmHelper.js';
import {
  bestEffortCancelDelayedTask,
  buildLeaveExpireIdempotencyKey,
  type TaskDelaySchedulerPort,
} from '../shared/TaskDelaySchedulerPort.js';
import {
  type AssignSubstitutionInput,
  AssignSubstitutionSchema,
  type AttendanceActorContext,
  type CandidateTeacherPoolPort,
  type ClassOwnershipQueryPort,
  computeHoursBeforeStart,
  CrossMonitorRescueGuard,
  deriveTimeWindowBucket,
  getNaturalMondayUtc8,
  type GroupPauseInput,
  GroupPauseSchema,
  type M4AttendanceNotificationPort,
  type OneStepSubstitutionInput,
  OneStepSubstitutionSchema,
  type RevokeSubstitutionInput,
  RevokeSubstitutionSchema,
  type TeacherOwnershipQueryPort,
  type AttendanceTeacherPricingQueryPort,
} from './attendance.types.js';

export interface CandidateTeacherRankedItem {
  teacherId: string;
  displayName: string;
  priceTierPoints: number | null;
  tierDelta: number | null;
  hasTaughtBefore: boolean;
  weeklyBookedCount: number;
  isCrossHighTier: boolean;
}

export type CandidateDisabledReasonCode =
  | 'RESIGNED'
  | 'LEAVE_OR_LOCKED'
  | 'REST_SLOT'
  | 'SLOT_CONFLICT'
  | 'EXCLUDED';

export interface UnavailableCandidateTeacherItem {
  teacherId: string;
  teacherName: string;
  displayName: string;
  tierCode: string | null;
  priceTierPoints: number | null;
  selectable: false;
  disabledReasonCode: CandidateDisabledReasonCode;
  conflictSlots: string[];
}

export interface SubstitutionServiceDeps {
  db?: DatabaseService;
  timeslotMapper?: TimeslotMapper;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  teacherWeeklyTemplateMapper?: TeacherWeeklyTemplateMapper;
  slotOverrideMapper?: SlotOverrideMapper;
  classStudentMapper?: ClassStudentMapper;
  substitutionTicketMapper?: SubstitutionTicketMapper;
  teacherLeaveRequestMapper?: TeacherLeaveRequestMapper;
  teacherLeaveSlotMapper?: TeacherLeaveSlotMapper;
  attendanceAnomalyMapper?: AttendanceAnomalyMapper;
  operationRecordMapper?: OperationRecordMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  studentProfileMapper?: StudentProfileMapper;
  candidateTeacherPoolPort?: CandidateTeacherPoolPort;
  teacherPricingQueryPort?: AttendanceTeacherPricingQueryPort;
  teacherOwnershipPort?: TeacherOwnershipQueryPort;
  classOwnershipPort?: ClassOwnershipQueryPort;
  notificationPort?: M4AttendanceNotificationPort;
  taskDelaySchedulerPort?: TaskDelaySchedulerPort;
  now?: () => Date;
}

function addDaysIsoDate(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function getTierDeltaRank(delta: number | null): number {
  if (delta === 0) return 0;
  if (delta === -1) return 1;
  if (delta === 1) return 2;
  return 3;
}

/**
 * M3B service for smart candidate teacher ranking, one-step/two-step substitution,
 * anti-empty-slot revocation, and 10-minute timeout release.
 */
export class SubstitutionService {
  private readonly db?: DatabaseService;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly occupancyMapper: TeacherSlotOccupancyMapper;
  private readonly teacherWeeklyTemplateMapper?: TeacherWeeklyTemplateMapper;
  private readonly slotOverrideMapper?: SlotOverrideMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly substitutionTicketMapper: SubstitutionTicketMapper;
  private readonly teacherLeaveRequestMapper: TeacherLeaveRequestMapper;
  private readonly teacherLeaveSlotMapper: TeacherLeaveSlotMapper;
  private readonly attendanceAnomalyMapper: AttendanceAnomalyMapper;
  private readonly operationRecordMapper: OperationRecordMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly candidateTeacherPoolPort?: CandidateTeacherPoolPort;
  private readonly teacherPricingQueryPort?: AttendanceTeacherPricingQueryPort;
  private readonly teacherOwnershipPort?: TeacherOwnershipQueryPort;
  private readonly classOwnershipPort?: ClassOwnershipQueryPort;
  private readonly notificationPort?: M4AttendanceNotificationPort;
  private readonly taskDelaySchedulerPort?: TaskDelaySchedulerPort;
  private readonly now: () => Date;

  constructor(deps: SubstitutionServiceDeps = {}) {
    this.db = deps.db;
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(this.db);
    this.occupancyMapper = deps.occupancyMapper ?? new TeacherSlotOccupancyMapper(this.db);
    this.teacherWeeklyTemplateMapper = deps.teacherWeeklyTemplateMapper;
    this.slotOverrideMapper = deps.slotOverrideMapper;
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(this.db);
    this.substitutionTicketMapper =
      deps.substitutionTicketMapper ?? new SubstitutionTicketMapper(this.db);
    this.teacherLeaveRequestMapper =
      deps.teacherLeaveRequestMapper ?? new TeacherLeaveRequestMapper(this.db);
    this.teacherLeaveSlotMapper =
      deps.teacherLeaveSlotMapper ?? new TeacherLeaveSlotMapper(this.db);
    this.attendanceAnomalyMapper =
      deps.attendanceAnomalyMapper ?? new AttendanceAnomalyMapper(this.db);
    this.operationRecordMapper = deps.operationRecordMapper ?? new OperationRecordMapper(this.db);
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper(this.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(this.db);
    this.candidateTeacherPoolPort = deps.candidateTeacherPoolPort;
    this.teacherPricingQueryPort = deps.teacherPricingQueryPort;
    this.teacherOwnershipPort = deps.teacherOwnershipPort;
    this.classOwnershipPort = deps.classOwnershipPort;
    this.notificationPort = deps.notificationPort;
    this.taskDelaySchedulerPort = deps.taskDelaySchedulerPort;
    this.now = deps.now ?? (() => new Date());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  private expandSlotRefsForTimeslots(
    timeslots: TimeslotRecord[]
  ): Array<{ lessonDate: string; slotStartAt: string }> {
    const refs: Array<{ lessonDate: string; slotStartAt: string }> = [];
    for (const ts of timeslots) {
      if (!ts.lessonDate || !ts.slotStartAt) {
        continue;
      }
      refs.push({ lessonDate: ts.lessonDate, slotStartAt: ts.slotStartAt });
      if (ts.slotKind === 'GROUP') {
        const nextIndex = TimeSlotClock.hmToSlotIndex(ts.slotStartAt) + 1;
        if (nextIndex < 48) {
          refs.push({
            lessonDate: ts.lessonDate,
            slotStartAt: TimeSlotClock.slotIndexToHm(nextIndex),
          });
        }
      }
    }
    return refs;
  }

  private buildSubCoverOccupanciesForTimeslot(
    ts: TimeslotRecord,
    subTeacherId: string
  ): CreateTeacherSlotOccupancyDbInput[] {
    if (ts.slotKind === 'GROUP') {
      const slot60 = TimeSlotClock.computeSlot60m(ts.lessonDate!, ts.slotStartAt!);
      return [
        {
          teacherId: subTeacherId,
          lessonDate: slot60.first.lessonDate,
          slotStartAt: slot60.first.slotStartAt,
          slotEndAt: slot60.first.slotEndAt,
          lessonStartAt: slot60.first.lessonStartAt,
          lessonEndAt: slot60.first.lessonEndAt,
          occupancyKind: 'LESSON_SUB_COVER',
          timeslotId: ts.id,
        },
        {
          teacherId: subTeacherId,
          lessonDate: slot60.second.lessonDate,
          slotStartAt: slot60.second.slotStartAt,
          slotEndAt: slot60.second.slotEndAt,
          lessonStartAt: slot60.second.lessonStartAt,
          lessonEndAt: slot60.second.lessonEndAt,
          occupancyKind: 'LESSON_SUB_COVER',
          timeslotId: ts.id,
        },
      ];
    }

    const slot30 = TimeSlotClock.computeSlot30m(ts.lessonDate!, ts.slotStartAt!);
    return [
      {
        teacherId: subTeacherId,
        lessonDate: slot30.lessonDate,
        slotStartAt: slot30.slotStartAt,
        slotEndAt: slot30.slotEndAt,
        lessonStartAt: slot30.lessonStartAt,
        lessonEndAt: slot30.lessonEndAt,
        occupancyKind: 'LESSON_SUB_COVER',
        timeslotId: ts.id,
      },
    ];
  }

  private async resolveOwner(
    ts: TimeslotRecord,
    client: PoolClient
  ): Promise<{ monitorProfileId: string | null; monitorDisplayName: string | null }> {
    if (ts.slotKind === 'GROUP' && ts.classId && this.classOwnershipPort) {
      const cls = await this.classOwnershipPort.getClassOwnership(ts.classId, client);
      return {
        monitorProfileId: cls.monitorProfileId,
        monitorDisplayName: cls.monitorDisplayName ?? null,
      };
    }
    if (ts.originalTeacherId && this.teacherOwnershipPort) {
      const info = await this.teacherOwnershipPort.getTeacherOwnership(
        ts.originalTeacherId,
        client
      );
      return {
        monitorProfileId: info.monitorProfileId,
        monitorDisplayName: info.monitorDisplayName ?? null,
      };
    }
    return { monitorProfileId: null, monitorDisplayName: null };
  }

  /**
   * Releases active `teacher_leave_slots` for the given timeslots after a substitute is
   * assigned. Closes the corresponding `TeacherLeaveRequest` once its active slots reach
   * zero (assignment is a non-resume disposition, so it never goes REVOKED_BY_RESUME).
   */
  private async releaseLeaveLocksForTimeslots(
    timeslotIds: string[],
    client: PoolClient
  ): Promise<void> {
    const leaveRequestIds = new Set<string>();
    const activeTimeslotIds: string[] = [];
    for (const timeslotId of timeslotIds) {
      const activeSlot = await this.teacherLeaveSlotMapper.findActiveByTimeslotIdForUpdate(
        timeslotId,
        client
      );
      if (activeSlot) {
        activeTimeslotIds.push(timeslotId);
        leaveRequestIds.add(activeSlot.leaveRequestId);
      }
    }

    if (activeTimeslotIds.length === 0) {
      return;
    }

    // Serialize concurrent releases of the same leave request by locking its row before
    // deactivating its slots; the count-after-deactivate check then observes a stable snapshot.
    for (const leaveRequestId of leaveRequestIds) {
      await this.teacherLeaveRequestMapper.findByIdForUpdate(leaveRequestId, client);
    }

    await this.teacherLeaveSlotMapper.deactivateByTimeslotIds(activeTimeslotIds, client);
    for (const leaveRequestId of leaveRequestIds) {
      const remaining = await this.teacherLeaveSlotMapper.countActiveByLeaveRequestId(
        leaveRequestId,
        client
      );
      if (remaining === 0) {
        await this.teacherLeaveRequestMapper.updateStatus(leaveRequestId, 'CLOSED', client);
      }
    }
  }

  /**
   * Ranks available substitute teachers and returns unavailable candidates with reason codes:
   * taught before -> tier delta (0, -1, +1, other) -> weekly load ASC.
   */
  async findCandidateTeachers(
    params: { timeslotIds: string[]; keyword?: string },
    actor: AttendanceActorContext
  ): Promise<{
    candidates: CandidateTeacherRankedItem[];
    unavailableCandidates: UnavailableCandidateTeacherItem[];
    requiresHighTierWarning: boolean;
  }> {
    if (!this.candidateTeacherPoolPort) {
      throw new ApiError(
        'Candidate teacher pool port is not configured',
        503,
        'CANDIDATE_POOL_NOT_READY'
      );
    }

    const uniqueIds = Array.from(new Set(params.timeslotIds)).sort();
    const now = this.now();

    return this.runTx(async (client) => {
      const timeslots = await this.timeslotMapper.findByIdsForUpdate(uniqueIds, client);
      if (timeslots.length !== uniqueIds.length) {
        throw new ApiError('One or more timeslots were not found', 404, 'TIMESLOT_NOT_FOUND');
      }

      const firstTs = timeslots[0];
      const lessonDate = firstTs.lessonDate;
      if (!lessonDate) {
        throw new ApiError('Timeslots must be scheduled', 409, 'INVALID_TIMESLOT_STATE');
      }

      if (actor.role === 'PARENT') {
        for (const ts of timeslots) {
          if (!ts.lessonStartAt || computeHoursBeforeStart(ts.lessonStartAt, now) < 3) {
            throw new ApiError(
              'Parents cannot switch teachers within 3 hours of lesson start',
              403,
              'PARENT_MOVE_UNDER_3H'
            );
          }
          const targetStudentId = ts.actualStudentProfileId ?? ts.studentProfileId;
          if (!targetStudentId) {
            throw new ApiError(
              'Student profile does not belong to current parent',
              403,
              'FORBIDDEN'
            );
          }
          const owned = await this.studentProfileMapper.isOwnedByAccount(
            targetStudentId,
            actor.accountId,
            client
          );
          if (!owned) {
            throw new ApiError(
              'Student profile does not belong to current parent',
              403,
              'FORBIDDEN'
            );
          }
        }
      }

      const [activeTeachers, activeTiers] = await Promise.all([
        this.candidateTeacherPoolPort!.listActiveTeachers(client),
        this.candidateTeacherPoolPort!.listActivePriceTiers(client),
      ]);

      const excludedTeacherIds = new Set<string>();
      for (const ts of timeslots) {
        if (ts.originalTeacherId) excludedTeacherIds.add(ts.originalTeacherId);
        if (ts.currentTeacherId) excludedTeacherIds.add(ts.currentTeacherId);
      }

      const keywordLower = params.keyword?.trim().toLowerCase() ?? '';
      const keywordMatchedTeachers = keywordLower
        ? activeTeachers.filter((t) => t.displayName.toLowerCase().includes(keywordLower))
        : activeTeachers;

      const unavailableCandidates: UnavailableCandidateTeacherItem[] = [];
      const toUnavailable = (
        t: (typeof activeTeachers)[number],
        disabledReasonCode: CandidateDisabledReasonCode,
        conflictSlots: string[] = []
      ): UnavailableCandidateTeacherItem => ({
        teacherId: t.teacherId,
        teacherName: t.displayName,
        displayName: t.displayName,
        tierCode: t.currentPriceTierId,
        priceTierPoints: t.currentPricePoints,
        selectable: false,
        disabledReasonCode,
        conflictSlots,
      });

      // Layer 1: active status, resignation date, and excluded (original/current) teachers
      const layer1Teachers: typeof activeTeachers = [];
      for (const t of keywordMatchedTeachers) {
        if (excludedTeacherIds.has(t.teacherId)) {
          unavailableCandidates.push(toUnavailable(t, 'EXCLUDED'));
          continue;
        }
        if (t.status !== 'ACTIVE' || (t.resignationDate && lessonDate >= t.resignationDate)) {
          unavailableCandidates.push(toUnavailable(t, 'RESIGNED'));
          continue;
        }
        layer1Teachers.push(t);
      }

      const slots = this.expandSlotRefsForTimeslots(timeslots);

      // Layer 2: weekly template + slot_overrides joint availability check
      const layer1Ids = layer1Teachers.map((t) => t.teacherId);
      const weeklyTemplates =
        this.teacherWeeklyTemplateMapper && layer1Ids.length > 0
          ? await this.teacherWeeklyTemplateMapper.findAllByTeacherIds(layer1Ids, client)
          : null;

      const overrideMap = new Map<string, SlotOverrideRecord>();
      if (this.slotOverrideMapper && layer1Ids.length > 0 && slots.length > 0) {
        const distinctDates = Array.from(new Set(slots.map((s) => s.lessonDate)));
        const overrideBatches = await Promise.all(
          distinctDates.map((d) =>
            this.slotOverrideMapper!.findByDateForTeachers(d, layer1Ids, client)
          )
        );
        for (const batch of overrideBatches) {
          for (const ov of batch) {
            overrideMap.set(`${ov.teacherId}|${ov.lessonDate}|${ov.slotStartAt}`, ov);
          }
        }
      }

      const layer2Teachers: typeof activeTeachers = [];
      for (const t of layer1Teachers) {
        const leaveOrLockedSlots: string[] = [];
        const restSlots: string[] = [];
        const teacherTemplate = weeklyTemplates?.get(t.teacherId);

        for (const slot of slots) {
          const ov = overrideMap.get(`${t.teacherId}|${slot.lessonDate}|${slot.slotStartAt}`);
          if (
            ov?.overrideType === 'LEAVE_UNAVAILABLE' ||
            ov?.overrideType === 'LOCKED_UNAVAILABLE'
          ) {
            if (!leaveOrLockedSlots.includes(slot.slotStartAt)) {
              leaveOrLockedSlots.push(slot.slotStartAt);
            }
            continue;
          }
          if (ov?.overrideType === 'TEMP_OPEN') {
            continue;
          }
          if (weeklyTemplates) {
            const weekdayKey = String(TimeSlotClock.getWeekdayIso(slot.lessonDate)) as WeeklyDayKey;
            const daySlots = teacherTemplate?.[weekdayKey] ?? [];
            if (!daySlots.includes(slot.slotStartAt) && !restSlots.includes(slot.slotStartAt)) {
              restSlots.push(slot.slotStartAt);
            }
          }
        }

        if (leaveOrLockedSlots.length > 0) {
          unavailableCandidates.push(toUnavailable(t, 'LEAVE_OR_LOCKED', leaveOrLockedSlots));
          continue;
        }
        if (restSlots.length > 0) {
          unavailableCandidates.push(toUnavailable(t, 'REST_SLOT', restSlots));
          continue;
        }
        layer2Teachers.push(t);
      }

      // Layer 3: real-time slot occupancy check
      let busySlotsByTeacher = new Map<string, string[]>();
      let busyIds = new Set<string>();
      if (layer2Teachers.length > 0) {
        const layer2Ids = layer2Teachers.map((t) => t.teacherId);
        if (typeof this.occupancyMapper.findBusySlotsByTeacherIds === 'function') {
          busySlotsByTeacher = await this.occupancyMapper.findBusySlotsByTeacherIds(
            layer2Ids,
            slots,
            client
          );
          busyIds = new Set(busySlotsByTeacher.keys());
        } else {
          busyIds = await this.occupancyMapper.findBusyTeacherIdsInSlots(layer2Ids, slots, client);
        }
      }

      const freeTeachers: typeof activeTeachers = [];
      for (const t of layer2Teachers) {
        if (busyIds.has(t.teacherId)) {
          unavailableCandidates.push(
            toUnavailable(t, 'SLOT_CONFLICT', busySlotsByTeacher.get(t.teacherId) ?? [])
          );
          continue;
        }
        freeTeachers.push(t);
      }

      const effectivePointsMap = new Map<string, number | null>();
      for (const t of freeTeachers) {
        if (this.teacherPricingQueryPort) {
          const eff = await this.teacherPricingQueryPort.getEffectiveTierOnDate(
            t.teacherId,
            lessonDate,
            client
          );
          effectivePointsMap.set(t.teacherId, eff.pricePoints);
        } else {
          effectivePointsMap.set(t.teacherId, t.currentPricePoints);
        }
      }

      const filteredTeachers =
        actor.role === 'PARENT'
          ? freeTeachers.filter(
              (t) => effectivePointsMap.get(t.teacherId) === firstTs.priceTierPoints
            )
          : freeTeachers;

      const sortedTiers = [...activeTiers].sort((a, b) => a.points - b.points);
      const tsTierIdx = sortedTiers.findIndex((tier) => tier.points === firstTs.priceTierPoints);

      const weekStart = getNaturalMondayUtc8(firstTs.lessonStartAt ?? now);
      const weekEnd = addDaysIsoDate(weekStart, 6);

      const [taughtBeforeSet, weeklyLoadMap] = await Promise.all([
        this.timeslotMapper.findTaughtBeforeTeacherIds(
          firstTs.actualStudentProfileId ?? firstTs.studentProfileId,
          firstTs.classId,
          client
        ),
        this.timeslotMapper.countWeeklyBookedByTeachers(
          filteredTeachers.map((t) => t.teacherId),
          weekStart,
          weekEnd,
          client
        ),
      ]);

      const ranked: CandidateTeacherRankedItem[] = filteredTeachers.map((t) => {
        const candPoints = effectivePointsMap.get(t.teacherId) ?? null;
        const candTierIdx =
          candPoints !== null ? sortedTiers.findIndex((tier) => tier.points === candPoints) : -1;
        const tierDelta = tsTierIdx >= 0 && candTierIdx >= 0 ? candTierIdx - tsTierIdx : null;
        return {
          teacherId: t.teacherId,
          displayName: t.displayName,
          priceTierPoints: candPoints,
          tierDelta,
          hasTaughtBefore: taughtBeforeSet.has(t.teacherId),
          weeklyBookedCount: weeklyLoadMap.get(t.teacherId) ?? 0,
          isCrossHighTier: tierDelta !== null && tierDelta >= 2,
        };
      });

      ranked.sort((a, b) => {
        if (a.hasTaughtBefore !== b.hasTaughtBefore) {
          return a.hasTaughtBefore ? -1 : 1;
        }
        const rankA = getTierDeltaRank(a.tierDelta);
        const rankB = getTierDeltaRank(b.tierDelta);
        if (rankA !== rankB) {
          return rankA - rankB;
        }
        if (a.tierDelta !== null && b.tierDelta !== null && a.tierDelta !== b.tierDelta) {
          const absDiff = Math.abs(a.tierDelta) - Math.abs(b.tierDelta);
          if (absDiff !== 0) return absDiff;
          return a.tierDelta - b.tierDelta;
        }
        if (a.weeklyBookedCount !== b.weeklyBookedCount) {
          return a.weeklyBookedCount - b.weeklyBookedCount;
        }
        return a.teacherId.localeCompare(b.teacherId);
      });

      return {
        candidates: ranked,
        unavailableCandidates,
        requiresHighTierWarning: ranked.some((c) => c.isCrossHighTier),
      };
    });
  }

  /**
   * One-step substitution (`ASSIGN` or `LEAVE_ONLY`) for 1-4 timeslots.
   */
  async executeOneStep(
    rawInput: OneStepSubstitutionInput,
    actor: AttendanceActorContext
  ): Promise<{
    ticketIds: string[];
    operationRecordId: string;
    crossTierMarked: boolean;
    isCrossGroupRescue: boolean;
  }> {
    const input = OneStepSubstitutionSchema.parse(rawInput);
    const uniqueIds = Array.from(new Set(input.timeslotIds)).sort();
    const now = this.now();

    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError(
        'Only monitors or administrators can execute one-step substitution',
        403,
        'FORBIDDEN'
      );
    }
    if (input.mode === 'ASSIGN' && !input.subTeacherId) {
      throw new ApiError(
        'Substitute teacher ID is required when mode is ASSIGN',
        400,
        'SUBSTITUTE_TEACHER_REQUIRED'
      );
    }

    const txResult = await this.runTx(async (client) => {
      const timeslots = await this.timeslotMapper.findByIdsForUpdate(uniqueIds, client);
      if (timeslots.length !== uniqueIds.length) {
        throw new ApiError('One or more timeslots were not found', 404, 'TIMESLOT_NOT_FOUND');
      }

      for (const ts of timeslots) {
        if (ts.status !== 'SCHEDULED' || !ts.lessonStartAt || !ts.lessonEndAt || !ts.lessonDate) {
          throw new ApiError(
            'Only scheduled timeslots support substitution',
            409,
            'INVALID_TIMESLOT_STATE'
          );
        }
        const activeTicket = await this.substitutionTicketMapper.findActiveByTimeslotIdForUpdate(
          ts.id,
          client
        );
        if (activeTicket?.status === 'ASSIGNED') {
          throw new ApiError(
            'Timeslot has already been handled by another monitor',
            409,
            'HANDLED_BY_OTHER_MONITOR',
            { handledByName: activeTicket.handledByName }
          );
        }
      }

      const owner = await this.resolveOwner(timeslots[0], client);
      const ownerMonitorId = owner.monitorProfileId;
      const guard = CrossMonitorRescueGuard.evaluate({
        actor,
        action: input.mode === 'ASSIGN' ? 'ASSIGN_SUB' : 'TEACHER_LEAVE_PROXY',
        ownerMonitorProfileId: ownerMonitorId,
        timeslots,
        now,
      });

      const weekStartDate = getNaturalMondayUtc8(now);
      const ticketIds: string[] = [];
      let crossTierMarked = false;
      let postStartResult: PostStartCheckResult | null = null;

      if (input.mode === 'ASSIGN') {
        const subTeacherId = input.subTeacherId!;
        const slotRefs = this.expandSlotRefsForTimeslots(timeslots);
        const busyIds = await this.occupancyMapper.findBusyTeacherIdsInSlots(
          [subTeacherId],
          slotRefs,
          client
        );
        if (busyIds.has(subTeacherId)) {
          throw new ApiError(
            'Substitute teacher is not available for all selected slots',
            409,
            'SUBSTITUTE_TEACHER_NOT_AVAILABLE'
          );
        }

        for (const ts of timeslots) {
          const hoursBefore = computeHoursBeforeStart(ts.lessonStartAt!, now);
          if (hoursBefore >= 24 && !input.attribution) {
            throw new ApiError(
              'Attribution is required for substitutions 24 hours or more before the lesson',
              400,
              'VALIDATION_FAILED'
            );
          }
        }

        postStartResult = assertPostStartConfirmed(timeslots, input.confirmPostStart, now);

        let isCrossHighTier = false;
        if (this.teacherPricingQueryPort && this.candidateTeacherPoolPort) {
          const [eff, tiers] = await Promise.all([
            this.teacherPricingQueryPort.getEffectiveTierOnDate(
              subTeacherId,
              timeslots[0].lessonDate!,
              client
            ),
            this.candidateTeacherPoolPort.listActivePriceTiers(client),
          ]);
          const sortedTiers = [...tiers].sort((a, b) => a.points - b.points);
          const tsIdx = sortedTiers.findIndex((t) => t.points === timeslots[0].priceTierPoints);
          const subIdx = sortedTiers.findIndex((t) => t.points === eff.pricePoints);
          if (tsIdx >= 0 && subIdx >= 0 && subIdx - tsIdx >= 2) {
            isCrossHighTier = true;
            crossTierMarked = true;
          }
        }

        for (const ts of timeslots) {
          const hoursBefore = computeHoursBeforeStart(ts.lessonStartAt!, now);
          const isUnder3h = hoursBefore < 3;
          if (hoursBefore >= 24 && !input.attribution) {
            throw new ApiError(
              'Attribution is required for substitutions 24 hours or more before the lesson',
              400,
              'VALIDATION_FAILED'
            );
          }
          const attribution: SubstitutionAttribution =
            hoursBefore < 24 ? 'TEACHER_REASON' : input.attribution!;

          await this.occupancyMapper.insertOccupanciesStrict(
            this.buildSubCoverOccupanciesForTimeslot(ts, subTeacherId),
            client
          );

          await this.timeslotMapper.assignSubstituteTeacher(ts.id, subTeacherId, client);

          let ticket = await this.substitutionTicketMapper.findActiveByTimeslotIdForUpdate(
            ts.id,
            client
          );
          if (ticket) {
            ticket = await this.substitutionTicketMapper.markAssigned(
              {
                id: ticket.id,
                substituteTeacherId: subTeacherId,
                attribution,
                isUnder3h,
                isCrossGroupRescue: guard.isCrossGroupRescue,
                isCrossHighTier,
                handledBy: actor.accountId,
                handledByName: actor.accountName ?? actor.accountId,
              },
              client
            );
          } else {
            let leaveRequestId: string | null = null;
            if (attribution === 'TEACHER_REASON' || hoursBefore < 24) {
              const archive = await this.teacherLeaveRequestMapper.create(
                {
                  teacherId: ts.originalTeacherId!,
                  lessonDate: ts.lessonDate!,
                  sourceType: 'ONE_STEP_ARCHIVE',
                  status: 'CLOSED',
                  reason: input.reason,
                  slotStarts: [ts.slotStartAt!],
                  affectedTimeslotIds: [ts.id],
                  createdBy: actor.accountId,
                  createdRole: actor.role,
                },
                client
              );
              leaveRequestId = archive.id;
            }
            ticket = await this.substitutionTicketMapper.create(
              {
                timeslotId: ts.id,
                leaveRequestId,
                slotKind: ts.slotKind,
                originalTeacherId: ts.originalTeacherId!,
                substituteTeacherId: subTeacherId,
                status: 'ASSIGNED',
                attribution,
                isUnder3h,
                isCrossGroupRescue: guard.isCrossGroupRescue,
                isCrossHighTier,
                handledBy: actor.accountId,
                handledByName: actor.accountName ?? actor.accountId,
              },
              client
            );
          }
          if (ticket) {
            ticketIds.push(ticket.id);
          }

          if (attribution === 'TEACHER_REASON' || hoursBefore < 24) {
            await this.attendanceAnomalyMapper.create(
              {
                recordDomain: 'TEACHER',
                teacherId: ts.originalTeacherId!,
                timeslotId: ts.id,
                slotKind: ts.slotKind,
                anomalyType: hoursBefore < 24 ? 'IRREGULAR_DIRECT_SUB' : 'TEACHER_LEAVE',
                timeWindowBucket: deriveTimeWindowBucket(hoursBefore),
                hoursBeforeStart: hoursBefore,
                isIrregularCounted: hoursBefore < 24,
                weekStartDate,
                sourceRole: actor.role,
                operatorId: actor.accountId,
                reason: input.reason,
              },
              client
            );
          }

          await this.entityStateLogMapper.append(
            {
              entityType: 'SUBSTITUTION_TICKET',
              entityId: ticket!.id,
              fromStatus: null,
              toStatus: 'ASSIGNED',
              actorAccountId: actor.accountId,
              reason: input.reason,
              contextJson: mergePostStartContext(
                { timeslotId: ts.id, subTeacherId, attribution },
                postStartResult
              ),
            },
            client
          );

          await this.releaseLeaveLocksForTimeslots([ts.id], client);
        }
      } else {
        postStartResult = assertPostStartConfirmed(timeslots, input.confirmPostStart, now);

        // LEAVE_ONLY: group affected timeslots by (originalTeacherId, lessonDate) and create
        // one ACTIVE TeacherLeaveRequest per group for timeslots without an existing active
        // leave slot, then bulk-insert the active teacher_leave_slots.
        const leaveGroups = new Map<
          string,
          { originalTeacherId: string; lessonDate: string; timeslots: TimeslotRecord[] }
        >();
        for (const ts of timeslots) {
          const key = `${ts.originalTeacherId}|${ts.lessonDate}`;
          let group = leaveGroups.get(key);
          if (!group) {
            group = {
              originalTeacherId: ts.originalTeacherId!,
              lessonDate: ts.lessonDate!,
              timeslots: [],
            };
            leaveGroups.set(key, group);
          }
          group.timeslots.push(ts);
        }

        const leaveRequestIdByTimeslot = new Map<string, string>();
        for (const group of leaveGroups.values()) {
          const newLeaveTimeslots: TimeslotRecord[] = [];
          for (const ts of group.timeslots) {
            const activeSlot = await this.teacherLeaveSlotMapper.findActiveByTimeslotIdForUpdate(
              ts.id,
              client
            );
            if (!activeSlot) {
              newLeaveTimeslots.push(ts);
            }
          }
          if (newLeaveTimeslots.length > 0) {
            const request = await this.teacherLeaveRequestMapper.create(
              {
                teacherId: group.originalTeacherId,
                lessonDate: group.lessonDate,
                sourceType: 'MONITOR_PROXY',
                status: 'ACTIVE',
                reason: input.reason,
                slotStarts: newLeaveTimeslots.map((ts) => ts.slotStartAt!),
                affectedTimeslotIds: newLeaveTimeslots.map((ts) => ts.id),
                createdBy: actor.accountId,
                createdRole: actor.role,
              },
              client
            );
            await this.teacherLeaveSlotMapper.bulkInsertActive(
              request.id,
              newLeaveTimeslots.map((ts) => ts.id),
              client
            );
            for (const ts of newLeaveTimeslots) {
              leaveRequestIdByTimeslot.set(ts.id, request.id);
            }
          }
        }

        for (const ts of timeslots) {
          const hoursBefore = computeHoursBeforeStart(ts.lessonStartAt!, now);
          const isUnder3h = hoursBefore < 3;

          await this.timeslotMapper.updateLeaveState(ts.id, 'PENDING_REASSIGN', client);
          const ticket = await this.substitutionTicketMapper.create(
            {
              timeslotId: ts.id,
              leaveRequestId: leaveRequestIdByTimeslot.get(ts.id) ?? null,
              slotKind: ts.slotKind,
              originalTeacherId: ts.originalTeacherId!,
              substituteTeacherId: null,
              status: 'PENDING_ASSIGN',
              attribution: null,
              isUnder3h,
              isCrossGroupRescue: guard.isCrossGroupRescue,
              handledBy: actor.accountId,
              handledByName: actor.accountName ?? actor.accountId,
            },
            client
          );
          ticketIds.push(ticket.id);

          await this.attendanceAnomalyMapper.create(
            {
              recordDomain: 'TEACHER',
              teacherId: ts.originalTeacherId!,
              timeslotId: ts.id,
              slotKind: ts.slotKind,
              anomalyType: 'TEACHER_LEAVE',
              timeWindowBucket: deriveTimeWindowBucket(hoursBefore),
              hoursBeforeStart: hoursBefore,
              isIrregularCounted: hoursBefore < 24,
              weekStartDate,
              sourceRole: actor.role,
              operatorId: actor.accountId,
              reason: input.reason,
            },
            client
          );

          await this.entityStateLogMapper.append(
            {
              entityType: 'SUBSTITUTION_TICKET',
              entityId: ticket.id,
              fromStatus: null,
              toStatus: 'PENDING_ASSIGN',
              actorAccountId: actor.accountId,
              reason: input.reason,
              contextJson: mergePostStartContext(
                { timeslotId: ts.id, mode: 'LEAVE_ONLY' },
                postStartResult
              ),
            },
            client
          );
        }
      }

      const firstSubTs = timeslots[0];
      const op = await this.operationRecordMapper.append(
        {
          operatorId: actor.accountId,
          operatorName: actor.accountName ?? actor.accountId,
          operatorRole: actor.role,
          actionType: input.mode === 'ASSIGN' ? 'ONE_STEP_SUB_ASSIGN' : 'ONE_STEP_LEAVE_ONLY',
          targetSummary: `Timeslots x${timeslots.length}`,
          detailSummary: `${input.mode} for ${timeslots.length} slot(s)`,
          responsibleTeacherId: firstSubTs.originalTeacherId,
          isUnder3h: timeslots.some((ts) => computeHoursBeforeStart(ts.lessonStartAt!, now) < 3),
          isCrossGroupRescue: guard.isCrossGroupRescue,
          origOwnerName: guard.isCrossGroupRescue ? owner.monitorDisplayName : null,
          reason: input.reason,
          contextJson: mergePostStartContext(
            {
              timeslotIds: uniqueIds,
              ticketIds,
              isCrossHighTier: crossTierMarked,
              subTeacherId: input.mode === 'ASSIGN' ? (input.subTeacherId ?? null) : null,
              origTeacherId: firstSubTs.originalTeacherId,
              lessonDate: firstSubTs.lessonDate,
              slotStartAt: firstSubTs.slotStartAt,
              slotCount: timeslots.length,
              slotKind: firstSubTs.slotKind,
              studentProfileId:
                firstSubTs.actualStudentProfileId ?? firstSubTs.studentProfileId,
              classId: firstSubTs.classId,
            },
            postStartResult
          ),
        },
        client
      );

      return {
        ticketIds,
        operationRecordId: op.id,
        crossTierMarked,
        isCrossGroupRescue: guard.isCrossGroupRescue,
        ownerMonitorId,
        reassignedTimeslotIds:
          input.mode === 'ASSIGN'
            ? timeslots
                .filter((ts) => ts.leaveState === 'PENDING_REASSIGN')
                .map((ts) => ts.id)
            : [],
      };
    });

    if (this.notificationPort) {
      await this.notificationPort.dispatchAfterCommit({
        eventType: 'ONE_STEP_SUBSTITUTION',
        actorAccountId: actor.accountId,
        timeslotIds: uniqueIds,
        isCrossGroupRescue: txResult.isCrossGroupRescue,
        origOwnerMonitorId: txResult.ownerMonitorId,
        payload: { mode: input.mode, ticketIds: txResult.ticketIds },
      });
    }

    for (const timeslotId of txResult.reassignedTimeslotIds) {
      await bestEffortCancelDelayedTask(
        this.taskDelaySchedulerPort,
        buildLeaveExpireIdempotencyKey(timeslotId)
      );
    }

    return {
      ticketIds: txResult.ticketIds,
      operationRecordId: txResult.operationRecordId,
      crossTierMarked: txResult.crossTierMarked,
      isCrossGroupRescue: txResult.isCrossGroupRescue,
    };
  }

  /**
   * Two-step assignment for a PENDING_ASSIGN ticket (or parent >=3h same-tier self-switch).
   */
  async assignTicket(
    rawInput: AssignSubstitutionInput,
    actor: AttendanceActorContext
  ): Promise<{
    ticketId: string;
    timeslotId: string;
    substituteTeacherId: string;
    isCrossGroupRescue: boolean;
  }> {
    const input = AssignSubstitutionSchema.parse(rawInput);
    const now = this.now();

    const txResult = await this.runTx(async (client) => {
      const ticket = await this.substitutionTicketMapper.findByIdForUpdate(input.ticketId, client);
      if (!ticket) {
        throw new ApiError('Substitution ticket not found', 404, 'TICKET_NOT_FOUND');
      }
      if (ticket.status !== 'PENDING_ASSIGN') {
        throw new ApiError(
          'Substitution ticket has already been handled by another monitor',
          409,
          'HANDLED_BY_OTHER_MONITOR',
          { handledByName: ticket.handledByName }
        );
      }

      const ts = await this.timeslotMapper.findByIdForUpdate(ticket.timeslotId, client);
      if (!ts || ts.status !== 'SCHEDULED' || !ts.lessonStartAt || !ts.lessonEndAt || !ts.lessonDate) {
        throw new ApiError('Timeslot is not in a valid scheduled state', 409, 'INVALID_TIMESLOT_STATE');
      }

      const hoursBefore = computeHoursBeforeStart(ts.lessonStartAt, now);
      let isCrossGroupRescue = false;
      const owner = await this.resolveOwner(ts, client);
      const ownerMonitorId = owner.monitorProfileId;

      if (actor.role === 'PARENT') {
        if (hoursBefore < 3) {
          throw new ApiError(
            'Parents cannot switch teachers within 3 hours of lesson start',
            403,
            'PARENT_MOVE_UNDER_3H'
          );
        }
        if (this.teacherPricingQueryPort) {
          const eff = await this.teacherPricingQueryPort.getEffectiveTierOnDate(
            input.subTeacherId,
            ts.lessonDate,
            client
          );
          if (eff.pricePoints !== ts.priceTierPoints) {
            throw new ApiError(
              'Parents can only switch to a substitute teacher at the same price tier',
              403,
              'SAME_TIER_REQUIRED_FOR_PARENT'
            );
          }
        }
      } else if (actor.role === 'MONITOR') {
        const guard = CrossMonitorRescueGuard.evaluate({
          actor,
          action: 'ASSIGN_SUB',
          ownerMonitorProfileId: ownerMonitorId,
          timeslots: [ts],
          now,
        });
        isCrossGroupRescue = guard.isCrossGroupRescue;
      } else if (actor.role !== 'ADMIN') {
        throw new ApiError('Teachers cannot assign substitution tickets', 403, 'FORBIDDEN');
      }

      if (actor.role !== 'PARENT' && hoursBefore >= 24 && !input.attribution) {
        throw new ApiError(
          'Attribution is required for substitutions 24 hours or more before the lesson',
          400,
          'VALIDATION_FAILED'
        );
      }

      const busyIds = await this.occupancyMapper.findBusyTeacherIdsInSlots(
        [input.subTeacherId],
        this.expandSlotRefsForTimeslots([ts]),
        client
      );
      if (busyIds.has(input.subTeacherId)) {
        throw new ApiError(
          'Substitute teacher is not available for this slot',
          409,
          'SUBSTITUTE_TEACHER_NOT_AVAILABLE'
        );
      }

      const postStartResult =
        actor.role === 'MONITOR' || actor.role === 'ADMIN'
          ? assertPostStartConfirmed([ts], input.confirmPostStart, now)
          : null;

      await this.occupancyMapper.insertOccupanciesStrict(
        this.buildSubCoverOccupanciesForTimeslot(ts, input.subTeacherId),
        client
      );

      await this.timeslotMapper.assignSubstituteTeacher(ts.id, input.subTeacherId, client);

      const attribution: SubstitutionAttribution = input.attribution ?? 'TEACHER_REASON';
      await this.substitutionTicketMapper.markAssigned(
        {
          id: ticket.id,
          substituteTeacherId: input.subTeacherId,
          attribution,
          isUnder3h: hoursBefore < 3,
          isCrossGroupRescue,
          isCrossHighTier: false,
          handledBy: actor.accountId,
          handledByName: actor.accountName ?? actor.accountId,
        },
        client
      );

      await this.entityStateLogMapper.append(
        {
          entityType: 'SUBSTITUTION_TICKET',
          entityId: ticket.id,
          fromStatus: 'PENDING_ASSIGN',
          toStatus: 'ASSIGNED',
          actorAccountId: actor.accountId,
          reason: input.reason ?? 'Assign substitute teacher',
          contextJson: mergePostStartContext({ subTeacherId: input.subTeacherId }, postStartResult),
        },
        client
      );

      await this.releaseLeaveLocksForTimeslots([ts.id], client);

      await this.operationRecordMapper.append(
        {
          operatorId: actor.accountId,
          operatorName: actor.accountName ?? actor.accountId,
          operatorRole: actor.role,
          actionType: 'ASSIGN_SUB',
          targetSummary: `Ticket ${ticket.id}`,
          detailSummary: `Assigned substitute ${input.subTeacherId} to timeslot ${ts.id}`,
          responsibleTeacherId: ts.originalTeacherId,
          isUnder3h: hoursBefore < 3,
          isCrossGroupRescue,
          origOwnerName: isCrossGroupRescue ? owner.monitorDisplayName : null,
          reason: input.reason ?? null,
          contextJson: mergePostStartContext(
            {
              timeslotId: ts.id,
              isCrossHighTier: false,
              subTeacherId: input.subTeacherId,
              origTeacherId: ts.originalTeacherId,
              lessonDate: ts.lessonDate,
              slotStartAt: ts.slotStartAt,
              slotKind: ts.slotKind,
              studentProfileId: ts.actualStudentProfileId ?? ts.studentProfileId,
              classId: ts.classId,
            },
            postStartResult
          ),
        },
        client
      );

      return {
        ticketId: ticket.id,
        timeslotId: ts.id,
        substituteTeacherId: input.subTeacherId,
        isCrossGroupRescue,
        ownerMonitorId,
      };
    });

    if (this.notificationPort) {
      await this.notificationPort.dispatchAfterCommit({
        eventType: 'ASSIGN_SUBSTITUTION',
        actorAccountId: actor.accountId,
        timeslotIds: [txResult.timeslotId],
        isCrossGroupRescue: txResult.isCrossGroupRescue,
        origOwnerMonitorId: txResult.ownerMonitorId,
      });
    }

    await bestEffortCancelDelayedTask(
      this.taskDelaySchedulerPort,
      buildLeaveExpireIdempotencyKey(txResult.timeslotId)
    );

    return {
      ticketId: txResult.ticketId,
      timeslotId: txResult.timeslotId,
      substituteTeacherId: txResult.substituteTeacherId,
      isCrossGroupRescue: txResult.isCrossGroupRescue,
    };
  }

  /**
   * Revokes an assigned substitution ticket with anti-empty-slot branching:
   * - If original teacher still has an active leave lock (or ONE_STEP_ARCHIVE with TEACHER_REASON),
   *   reverts ticket to PENDING_ASSIGN and timeslot leave_state to PENDING_REASSIGN.
   * - Otherwise cancels ticket (ADMIN_ADJUST_REVOKE) and restores original teacher with leave_state = NONE.
   */
  async revokeSubstitution(
    rawInput: RevokeSubstitutionInput,
    actor: AttendanceActorContext
  ): Promise<{
    ticketId: string;
    timeslotId: string;
    resultingTicketStatus: 'PENDING_ASSIGN' | 'CANCELLED';
    resultingLeaveState: 'PENDING_REASSIGN' | 'NONE';
  }> {
    const input = RevokeSubstitutionSchema.parse(rawInput);
    const now = this.now();

    const txResult = await this.runTx(async (client) => {
      const ticket = await this.substitutionTicketMapper.findByIdForUpdate(input.ticketId, client);
      if (!ticket) {
        throw new ApiError('Substitution ticket not found', 404, 'TICKET_NOT_FOUND');
      }
      if (ticket.status !== 'ASSIGNED') {
        throw new ApiError(
          'Only ASSIGNED substitution tickets can be revoked',
          409,
          'INVALID_TICKET_STATE'
        );
      }

      const ts = await this.timeslotMapper.findByIdForUpdate(ticket.timeslotId, client);
      if (!ts || ts.status !== 'SCHEDULED') {
        throw new ApiError('Timeslot is not in a valid scheduled state', 409, 'INVALID_TIMESLOT_STATE');
      }

      const owner = await this.resolveOwner(ts, client);
      const ownerMonitorId = owner.monitorProfileId;
      const guard = CrossMonitorRescueGuard.evaluate({
        actor,
        action: 'REVOKE_SUB',
        ownerMonitorProfileId: ownerMonitorId,
        timeslots: [ts],
        now,
      });

      const postStartResult = assertPostStartConfirmed([ts], input.confirmPostStart, now);

      await this.occupancyMapper.deleteByTimeslotIdAndKind(ts.id, 'LESSON_SUB_COVER', client);

      const activeLeaveSlot = await this.teacherLeaveSlotMapper.findActiveByTimeslotIdForUpdate(
        ts.id,
        client
      );
      const effectiveArchive = activeLeaveSlot
        ? null
        : await this.teacherLeaveRequestMapper.findEffectiveArchiveForTimeslot(ts.id, client);

      const stillOnLeave =
        Boolean(activeLeaveSlot) ||
        (Boolean(effectiveArchive) && ticket.attribution === 'TEACHER_REASON');

      if (stillOnLeave) {
        await this.substitutionTicketMapper.revertToPendingAssign(
          {
            id: ticket.id,
            handledBy: actor.accountId,
            handledByName: actor.accountName ?? actor.accountId,
          },
          client
        );
        await this.timeslotMapper.restoreOriginalTeacher(ts.id, 'PENDING_REASSIGN', client);
        await this.entityStateLogMapper.append(
          {
            entityType: 'SUBSTITUTION_TICKET',
            entityId: ticket.id,
            fromStatus: 'ASSIGNED',
            toStatus: 'PENDING_ASSIGN',
            actorAccountId: actor.accountId,
            reason: input.reason,
            contextJson: postStartResult.isPostStart
              ? mergePostStartContext({}, postStartResult)
              : undefined,
          },
          client
        );
      } else {
        await this.substitutionTicketMapper.markCancelled(
          {
            id: ticket.id,
            cancelCode: 'ADMIN_ADJUST_REVOKE',
            cancelReason: input.reason,
            handledBy: actor.accountId,
            handledByName: actor.accountName ?? actor.accountId,
          },
          client
        );
        await this.timeslotMapper.restoreOriginalTeacher(ts.id, 'NONE', client);
        await this.entityStateLogMapper.append(
          {
            entityType: 'SUBSTITUTION_TICKET',
            entityId: ticket.id,
            fromStatus: 'ASSIGNED',
            toStatus: 'CANCELLED',
            actorAccountId: actor.accountId,
            reason: input.reason,
            contextJson: postStartResult.isPostStart
              ? mergePostStartContext({}, postStartResult)
              : undefined,
          },
          client
        );
      }

      await this.operationRecordMapper.append(
        {
          operatorId: actor.accountId,
          operatorName: actor.accountName ?? actor.accountId,
          operatorRole: actor.role,
          actionType: 'REVOKE_SUB',
          targetSummary: `Ticket ${ticket.id}`,
          detailSummary: stillOnLeave
            ? `Revoked substitute; reverted timeslot ${ts.id} to PENDING_REASSIGN`
            : `Revoked substitute; restored original teacher on ${ts.id}`,
          responsibleTeacherId: ts.originalTeacherId,
          isUnder3h: ts.lessonStartAt ? computeHoursBeforeStart(ts.lessonStartAt, now) < 3 : false,
          isCrossGroupRescue: guard.isCrossGroupRescue,
          origOwnerName: guard.isCrossGroupRescue ? owner.monitorDisplayName : null,
          reason: input.reason,
          contextJson: mergePostStartContext(
            {
              timeslotId: ts.id,
              subTeacherId: ticket.substituteTeacherId ?? null,
              origTeacherId: ts.originalTeacherId,
              lessonDate: ts.lessonDate,
              slotStartAt: ts.slotStartAt,
              slotKind: ts.slotKind,
              studentProfileId: ts.actualStudentProfileId ?? ts.studentProfileId,
              classId: ts.classId,
            },
            postStartResult
          ),
        },
        client
      );

      return {
        ticketId: ticket.id,
        timeslotId: ts.id,
        previousSubTeacherId: ticket.substituteTeacherId ?? null,
        resultingTicketStatus: stillOnLeave
          ? ('PENDING_ASSIGN' as const)
          : ('CANCELLED' as const),
        resultingLeaveState: stillOnLeave ? ('PENDING_REASSIGN' as const) : ('NONE' as const),
        isCrossGroupRescue: guard.isCrossGroupRescue,
        ownerMonitorId,
      };
    });

    if (this.notificationPort) {
      await this.notificationPort.dispatchAfterCommit({
        eventType: 'REVOKE_SUBSTITUTION',
        actorAccountId: actor.accountId,
        timeslotIds: [txResult.timeslotId],
        isCrossGroupRescue: txResult.isCrossGroupRescue,
        origOwnerMonitorId: txResult.ownerMonitorId,
        payload: {
          ticketId: txResult.ticketId,
          previousSubTeacherId: txResult.previousSubTeacherId,
          resultingTicketStatus: txResult.resultingTicketStatus,
          reason: input.reason,
        },
      });
    }

    return {
      ticketId: txResult.ticketId,
      timeslotId: txResult.timeslotId,
      resultingTicketStatus: txResult.resultingTicketStatus,
      resultingLeaveState: txResult.resultingLeaveState,
    };
  }

  /**
   * Atomically pauses 1-8 scheduled GROUP timeslots back to the unscheduled pool (`GROUP_PAUSE`),
   * releases teacher occupancies, cancels active substitution tickets, logs operation records,
   * and emits an after-commit attendance notification event.
   */
  async pauseGroupTimeslots(
    rawInput: GroupPauseInput,
    actor: AttendanceActorContext
  ): Promise<{
    pausedCount: number;
    classId: string;
    operationRecordId: string;
  }> {
    const input = GroupPauseSchema.parse(rawInput);
    const uniqueIds = Array.from(new Set(input.timeslotIds)).sort();
    const now = this.now();

    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError(
        'Only monitors or administrators can pause group timeslots',
        403,
        'FORBIDDEN'
      );
    }

    const txResult = await this.runTx(async (client) => {
      const timeslots = await this.timeslotMapper.findByIdsForUpdate(uniqueIds, client);
      if (timeslots.length !== uniqueIds.length) {
        throw new ApiError('One or more timeslots were not found', 404, 'TIMESLOT_NOT_FOUND');
      }

      const firstTs = timeslots[0];
      if (firstTs.slotKind !== 'GROUP' || !firstTs.classId) {
        throw new ApiError(
          'Only group class timeslots can be paused to pool',
          409,
          'INVALID_TIMESLOT_STATE'
        );
      }
      const classId = firstTs.classId;

      for (const ts of timeslots) {
        if (ts.slotKind !== 'GROUP' || ts.classId !== classId) {
          throw new ApiError(
            'All timeslots must belong to the same group class',
            400,
            'INVALID_GROUP_TIMESLOT_BATCH'
          );
        }
        if (ts.status !== 'SCHEDULED' || !ts.lessonStartAt || !ts.lessonDate || !ts.slotStartAt) {
          throw new ApiError(
            'Only scheduled group timeslots can be paused',
            409,
            'INVALID_TIMESLOT_STATE'
          );
        }
        if (ts.lessonStartAt.getTime() <= now.getTime()) {
          throw new ApiError(
            'Cannot pause group timeslots that have already started',
            409,
            'LESSON_ALREADY_STARTED'
          );
        }
      }

      const owner = await this.resolveOwner(firstTs, client);
      const ownerMonitorId = owner.monitorProfileId;
      const guard = CrossMonitorRescueGuard.evaluate({
        actor,
        action: 'GROUP_PAUSE',
        ownerMonitorProfileId: ownerMonitorId,
        timeslots,
        now,
      });

      const postStartResult = assertPostStartConfirmed(timeslots, input.confirmPostStart, now);

      const lessonDate = firstTs.lessonDate!;
      const slotStarts = timeslots.map((ts) => ts.slotStartAt!);
      const originalTeacherId = firstTs.originalTeacherId;
      const isUnder3h = timeslots.some((ts) => computeHoursBeforeStart(ts.lessonStartAt!, now) < 3);

      const activeMembers = await this.classStudentMapper.listByClassId(
        classId,
        ['ACTIVE'],
        client
      );
      const affectedStudentProfileIds = activeMembers.map((m) => m.studentProfileId);

      for (const ts of timeslots) {
        await this.occupancyMapper.deleteByTimeslotId(ts.id, client);

        const unscheduled = await this.timeslotMapper.unscheduleToPool(ts.id, client);
        if (!unscheduled) {
          throw new ApiError(
            'Timeslot is not in a valid scheduled state',
            409,
            'INVALID_TIMESLOT_STATE'
          );
        }

        const activeTicket =
          await this.substitutionTicketMapper.findActiveByTimeslotIdForUpdate(ts.id, client);
        if (activeTicket) {
          await this.substitutionTicketMapper.markCancelled(
            {
              id: activeTicket.id,
              cancelCode: 'RETURNED_OR_MOVED',
              cancelReason: input.reason,
              handledBy: actor.accountId,
              handledByName: actor.accountName ?? actor.accountId,
            },
            client
          );
          await this.entityStateLogMapper.append(
            {
              entityType: 'SUBSTITUTION_TICKET',
              entityId: activeTicket.id,
              fromStatus: activeTicket.status,
              toStatus: 'CANCELLED',
              actorAccountId: actor.accountId,
              reason: input.reason,
              contextJson: mergePostStartContext(
                { timeslotId: ts.id, actionType: 'GROUP_PAUSE' },
                postStartResult
              ),
            },
            client
          );
        }

        await this.releaseLeaveLocksForTimeslots([ts.id], client);

        await this.entityStateLogMapper.append(
          {
            entityType: 'TIMESLOT',
            entityId: ts.id,
            fromStatus: 'SCHEDULED',
            toStatus: 'UNSCHEDULED',
            actorAccountId: actor.accountId,
            reason: input.reason,
            contextJson: mergePostStartContext(
              { classId, actionType: 'GROUP_PAUSE' },
              postStartResult
            ),
          },
          client
        );
      }

      const op = await this.operationRecordMapper.append(
        {
          operatorId: actor.accountId,
          operatorName: actor.accountName ?? actor.accountId,
          operatorRole: actor.role,
          actionType: 'GROUP_PAUSE',
          targetSummary: `Class ${classId} x${timeslots.length}`,
          detailSummary: `Paused ${timeslots.length} group timeslot(s) back to pool`,
          responsibleTeacherId: originalTeacherId,
          isUnder3h,
          isCrossGroupRescue: guard.isCrossGroupRescue,
          origOwnerName: guard.isCrossGroupRescue ? owner.monitorDisplayName : null,
          reason: input.reason,
          contextJson: mergePostStartContext(
            {
              classId,
              timeslotIds: uniqueIds,
              teacherId: originalTeacherId,
              lessonDate,
              slotStartAt: firstTs.slotStartAt,
              slotCount: timeslots.length,
              slotStarts,
              affectedStudentProfileIds,
            },
            postStartResult
          ),
        },
        client
      );

      return {
        pausedCount: uniqueIds.length,
        classId,
        lessonDate,
        slotStarts,
        lessonStartAtMs: firstTs.lessonStartAt!.getTime(),
        originalTeacherId,
        affectedStudentProfileIds,
        operationRecordId: op.id,
        isCrossGroupRescue: guard.isCrossGroupRescue,
        ownerMonitorId,
      };
    });

    if (this.notificationPort) {
      await this.notificationPort.dispatchAfterCommit({
        eventType: 'GROUP_PAUSE',
        actorAccountId: actor.accountId,
        timeslotIds: uniqueIds,
        isCrossGroupRescue: txResult.isCrossGroupRescue,
        origOwnerMonitorId: txResult.ownerMonitorId,
        payload: {
          classId: txResult.classId,
          timeslotIds: uniqueIds,
          lessonDate: txResult.lessonDate,
          slotStarts: txResult.slotStarts,
          lessonStartAtMs: txResult.lessonStartAtMs,
          originalTeacherId: txResult.originalTeacherId,
          previousTeacherId: txResult.originalTeacherId,
          affectedStudentProfileIds: txResult.affectedStudentProfileIds,
          reason: input.reason,
          actorAccountId: actor.accountId,
        },
      });
    }

    for (const tsId of uniqueIds) {
      await bestEffortCancelDelayedTask(
        this.taskDelaySchedulerPort,
        buildLeaveExpireIdempotencyKey(tsId)
      );
    }

    return {
      pausedCount: txResult.pausedCount,
      classId: txResult.classId,
      operationRecordId: txResult.operationRecordId,
    };
  }

  /**
   * Releases a teacher-leave PENDING_REASSIGN 1v1 lesson back to the unscheduled pool for
   * parents (ownership-checked) or monitors/admins (cross-monitor rescue guard).
   */
  async releasePendingTimeslotForParent(
    rawInput: { timeslotId: string; reason?: string },
    actor: AttendanceActorContext
  ): Promise<{ timeslotId: string; ticketId: string }> {
    const result = await this.releasePendingTimeslots(
      { timeslotIds: [rawInput.timeslotId], reason: rawInput.reason },
      actor
    );
    return { timeslotId: result.timeslotId, ticketId: result.ticketId };
  }

  /**
   * Atomically releases 1..4 teacher-leave PENDING_REASSIGN 1v1 lessons back to the unscheduled
   * pool inside a single transaction, writing one merged operation record and dispatching one
   * merged after-commit M4 notification per student recipient group.
   */
  async releasePendingTimeslots(
    rawInput: { timeslotIds: string[]; reason?: string },
    actor: AttendanceActorContext
  ): Promise<{
    timeslotId: string;
    ticketId: string;
    timeslotIds: string[];
    ticketIds: string[];
    releasedCount: number;
    operationRecordId: string;
  }> {
    if (!Array.isArray(rawInput?.timeslotIds)) {
      throw new ApiError('timeslotIds must be an array of 1 to 4 IDs', 400, 'VALIDATION_FAILED');
    }

    const normalizedIds: string[] = [];
    for (const rawId of rawInput.timeslotIds) {
      if (typeof rawId !== 'string') {
        throw new ApiError('Each timeslotId must be a non-empty string', 400, 'VALIDATION_FAILED');
      }
      const trimmed = rawId.trim();
      if (trimmed.length === 0 || trimmed.length > 12) {
        throw new ApiError(
          'Each timeslotId must be between 1 and 12 characters',
          400,
          'VALIDATION_FAILED'
        );
      }
      normalizedIds.push(trimmed);
    }

    const uniqueIds = Array.from(new Set(normalizedIds)).sort();
    if (uniqueIds.length < 1 || uniqueIds.length > 4) {
      throw new ApiError(
        'timeslotIds must contain between 1 and 4 unique IDs',
        400,
        'VALIDATION_FAILED'
      );
    }

    let trimmedReason: string | undefined;
    if (rawInput.reason !== undefined) {
      if (typeof rawInput.reason !== 'string') {
        throw new ApiError('reason must be a string', 400, 'VALIDATION_FAILED');
      }
      const cleaned = rawInput.reason.trim();
      if (cleaned.length > 200) {
        throw new ApiError('reason must be at most 200 characters', 400, 'VALIDATION_FAILED');
      }
      if (cleaned.length > 0) {
        trimmedReason = cleaned;
      }
    }

    if (actor.role !== 'PARENT' && actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError('Teachers cannot release pending lessons', 403, 'FORBIDDEN');
    }

    const now = this.now();
    const releaseReason =
      trimmedReason ??
      (actor.role === 'PARENT' ? 'Parent returned pending lesson' : 'Pending lesson released to pool');

    const txResult = await this.runTx(async (client) => {
      // Lock timeslots in ascending id order to avoid deadlocks across concurrent requests.
      const timeslots: TimeslotRecord[] = [];
      for (const timeslotId of uniqueIds) {
        const ts = await this.timeslotMapper.findByIdForUpdate(timeslotId, client);
        if (
          !ts ||
          ts.slotKind !== 'ONE_ON_ONE' ||
          ts.status !== 'SCHEDULED' ||
          ts.leaveState !== 'PENDING_REASSIGN'
        ) {
          throw new ApiError(
            'Timeslot is not in a valid pending reassignment state',
            409,
            'INVALID_TIMESLOT_STATE'
          );
        }
        timeslots.push(ts);
      }

      const ownersByTsId = new Map<
        string,
        { monitorProfileId: string | null; monitorDisplayName: string | null }
      >();
      let isCrossGroupRescue = false;
      let rescueOwnerMonitorId: string | null = null;
      let rescueOwnerName: string | null = null;

      if (actor.role === 'PARENT') {
        let sharedStudentId: string | null = null;
        for (const ts of timeslots) {
          const targetStudentId = ts.actualStudentProfileId ?? ts.studentProfileId;
          if (!targetStudentId) {
            throw new ApiError(
              'Student profile does not belong to current parent',
              403,
              'FORBIDDEN'
            );
          }
          if (sharedStudentId === null) {
            sharedStudentId = targetStudentId;
          } else if (targetStudentId !== sharedStudentId) {
            throw new ApiError(
              'All released timeslots must belong to the same student',
              400,
              'VALIDATION_FAILED'
            );
          }
          ownersByTsId.set(ts.id, await this.resolveOwner(ts, client));
        }
        const owned = await this.studentProfileMapper.isOwnedByAccount(
          sharedStudentId!,
          actor.accountId,
          client
        );
        if (!owned) {
          throw new ApiError(
            'Student profile does not belong to current parent',
            403,
            'FORBIDDEN'
          );
        }
      } else {
        const timeslotsByOwnerKey = new Map<
          string,
          {
            monitorProfileId: string | null;
            monitorDisplayName: string | null;
            timeslots: TimeslotRecord[];
          }
        >();
        for (const ts of timeslots) {
          const owner = await this.resolveOwner(ts, client);
          ownersByTsId.set(ts.id, owner);
          const ownerKey = owner.monitorProfileId ?? '__NONE__';
          let bucket = timeslotsByOwnerKey.get(ownerKey);
          if (!bucket) {
            bucket = {
              monitorProfileId: owner.monitorProfileId,
              monitorDisplayName: owner.monitorDisplayName,
              timeslots: [],
            };
            timeslotsByOwnerKey.set(ownerKey, bucket);
          }
          bucket.timeslots.push(ts);
        }
        for (const bucket of timeslotsByOwnerKey.values()) {
          const guard = CrossMonitorRescueGuard.evaluate({
            actor,
            action: 'RETURN_UNSCHEDULED_UNDER_3H',
            ownerMonitorProfileId: bucket.monitorProfileId,
            timeslots: bucket.timeslots,
            now,
          });
          if (guard.isCrossGroupRescue && !isCrossGroupRescue) {
            isCrossGroupRescue = true;
            rescueOwnerMonitorId = bucket.monitorProfileId;
            rescueOwnerName = bucket.monitorDisplayName;
          }
        }
      }

      // Validate every active ticket before applying any mutation.
      const activeTickets: SubstitutionTicketRecord[] = [];
      for (const ts of timeslots) {
        const activeTicket = await this.substitutionTicketMapper.findActiveByTimeslotIdForUpdate(
          ts.id,
          client
        );
        if (!activeTicket || activeTicket.status !== 'PENDING_ASSIGN') {
          throw new ApiError(
            'Substitution ticket is not in PENDING_ASSIGN state',
            409,
            'INVALID_TICKET_STATE'
          );
        }
        activeTickets.push(activeTicket);
      }

      for (let i = 0; i < timeslots.length; i += 1) {
        const ts = timeslots[i];
        const activeTicket = activeTickets[i];

        await this.occupancyMapper.deleteByTimeslotId(ts.id, client);

        const unscheduled = await this.timeslotMapper.unscheduleToPool(ts.id, client);
        if (!unscheduled) {
          throw new ApiError(
            'Timeslot is not in a valid scheduled state',
            409,
            'INVALID_TIMESLOT_STATE'
          );
        }

        await this.substitutionTicketMapper.markCancelled(
          {
            id: activeTicket.id,
            cancelCode: 'RETURNED_OR_MOVED',
            cancelReason: releaseReason,
            handledBy: actor.accountId,
            handledByName: actor.accountName ?? actor.accountId,
          },
          client
        );
      }

      await this.releaseLeaveLocksForTimeslots(uniqueIds, client);

      for (let i = 0; i < timeslots.length; i += 1) {
        const ts = timeslots[i];
        const activeTicket = activeTickets[i];
        await this.entityStateLogMapper.append(
          {
            entityType: 'SUBSTITUTION_TICKET',
            entityId: activeTicket.id,
            fromStatus: 'PENDING_ASSIGN',
            toStatus: 'CANCELLED',
            actorAccountId: actor.accountId,
            reason: releaseReason,
            contextJson: { timeslotId: ts.id, cancelCode: 'RETURNED_OR_MOVED' },
          },
          client
        );
        await this.entityStateLogMapper.append(
          {
            entityType: 'TIMESLOT',
            entityId: ts.id,
            fromStatus: 'SCHEDULED',
            toStatus: 'UNSCHEDULED',
            actorAccountId: actor.accountId,
            reason: releaseReason,
          },
          client
        );
      }

      const firstTs = timeslots[0];
      const ticketIds = activeTickets.map((ticket) => ticket.id);
      const isBatch = timeslots.length > 1;
      const isUnder3h = timeslots.some((ts) =>
        ts.lessonStartAt ? computeHoursBeforeStart(ts.lessonStartAt, now) < 3 : false
      );

      const op = await this.operationRecordMapper.append(
        {
          operatorId: actor.accountId,
          operatorName: actor.accountName ?? actor.accountId,
          operatorRole: actor.role,
          actionType: 'PARENT_PENDING_RELEASE',
          targetSummary: isBatch ? `Timeslots x${timeslots.length}` : `Timeslot ${firstTs.id}`,
          detailSummary: isBatch
            ? `Released ${timeslots.length} pending lessons back to pool`
            : `Released pending lesson ${firstTs.id} back to pool`,
          responsibleTeacherId: firstTs.originalTeacherId,
          isUnder3h,
          isCrossGroupRescue,
          origOwnerName: isCrossGroupRescue ? rescueOwnerName : null,
          reason: releaseReason,
          contextJson: {
            timeslotId: firstTs.id,
            ticketId: ticketIds[0],
            timeslotIds: uniqueIds,
            ticketIds,
            releasedCount: timeslots.length,
            teacherId: firstTs.originalTeacherId,
            lessonDate: firstTs.lessonDate,
            slotStartAt: firstTs.slotStartAt,
            slotKind: firstTs.slotKind,
            studentProfileId: firstTs.actualStudentProfileId ?? firstTs.studentProfileId,
            classId: firstTs.classId,
          },
        },
        client
      );

      const notificationGroupsMap = new Map<
        string,
        {
          timeslotIds: string[];
          ticketIds: string[];
          isCrossGroupRescue: boolean;
          origOwnerMonitorId: string | null;
        }
      >();
      for (let i = 0; i < timeslots.length; i += 1) {
        const ts = timeslots[i];
        const ticket = activeTickets[i];
        const owner = ownersByTsId.get(ts.id);
        const studentKey = ts.actualStudentProfileId ?? ts.studentProfileId ?? '__NONE__';
        let group = notificationGroupsMap.get(studentKey);
        if (!group) {
          group = {
            timeslotIds: [],
            ticketIds: [],
            isCrossGroupRescue: false,
            origOwnerMonitorId: owner?.monitorProfileId ?? rescueOwnerMonitorId,
          };
          notificationGroupsMap.set(studentKey, group);
        }
        group.timeslotIds.push(ts.id);
        group.ticketIds.push(ticket.id);
        if (isCrossGroupRescue) {
          group.isCrossGroupRescue = true;
          group.origOwnerMonitorId = rescueOwnerMonitorId ?? group.origOwnerMonitorId;
        }
      }

      return {
        timeslotId: uniqueIds[0],
        ticketId: ticketIds[0],
        timeslotIds: uniqueIds,
        ticketIds,
        releasedCount: uniqueIds.length,
        operationRecordId: op.id,
        notificationGroups: Array.from(notificationGroupsMap.values()),
      };
    });

    if (this.notificationPort) {
      for (const group of txResult.notificationGroups) {
        await this.notificationPort.dispatchAfterCommit({
          eventType: 'PARENT_PENDING_RELEASE',
          actorAccountId: actor.accountId,
          timeslotIds: group.timeslotIds,
          isCrossGroupRescue: group.isCrossGroupRescue,
          origOwnerMonitorId: group.origOwnerMonitorId,
          payload: {
            ticketId: group.ticketIds[0],
            ticketIds: group.ticketIds,
          },
        });
      }
    }

    return {
      timeslotId: txResult.timeslotId,
      ticketId: txResult.ticketId,
      timeslotIds: txResult.timeslotIds,
      ticketIds: txResult.ticketIds,
      releasedCount: txResult.releasedCount,
      operationRecordId: txResult.operationRecordId,
    };
  }

  /**
   * Releases 1v1 SCHEDULED + PENDING_REASSIGN timeslots whose lesson_end_at <= now.
   * Intended for 10-minute TaskRelay cron job (`pollLeaveAndHold.job.ts`).
   */
  async releaseExpiredPendingSubstitutions(
    referenceNow?: Date
  ): Promise<{ releasedTimeslotIds: string[] }> {
    const now = referenceNow ?? this.now();
    const expiredCandidates = await this.timeslotMapper.findExpiredPendingReassign1v1(now);
    const releasedTimeslotIds: string[] = [];

    for (const candidate of expiredCandidates) {
      const outcome = await this.releasePendingSubstitutionInTx(candidate.id, now);
      if (outcome.released) {
        releasedTimeslotIds.push(candidate.id);
      }
    }

    if (this.notificationPort && releasedTimeslotIds.length > 0) {
      await this.notificationPort.dispatchAfterCommit({
        eventType: 'TIMEOUT_RELEASE_PENDING_SUBSTITUTION',
        actorAccountId: 'SYSTEM',
        timeslotIds: releasedTimeslotIds,
      });
    }

    return { releasedTimeslotIds };
  }

  /**
   * Idempotent single-timeslot timeout release handler for delayed task callbacks (ASYNC-T3).
   */
  async releasePendingSubstitutionByTimeslotId(
    timeslotId: string,
    referenceNow?: Date
  ): Promise<{ released: boolean; skippedReason?: string }> {
    const now = referenceNow ?? this.now();
    const outcome = await this.releasePendingSubstitutionInTx(timeslotId, now);

    if (outcome.released && this.notificationPort) {
      await this.notificationPort.dispatchAfterCommit({
        eventType: 'TIMEOUT_RELEASE_PENDING_SUBSTITUTION',
        actorAccountId: 'SYSTEM',
        timeslotIds: [timeslotId],
      });
    }

    return outcome;
  }

  private async releasePendingSubstitutionInTx(
    timeslotId: string,
    now: Date
  ): Promise<{ released: boolean; skippedReason?: string }> {
    return this.runTx(async (client) => {
      const ts = await this.timeslotMapper.findByIdForUpdate(timeslotId, client);
      if (!ts) {
        return { released: false, skippedReason: 'TIMESLOT_NOT_FOUND' };
      }
      if (ts.slotKind !== 'ONE_ON_ONE') {
        return { released: false, skippedReason: 'NOT_ONE_ON_ONE' };
      }
      if (ts.status !== 'SCHEDULED') {
        return { released: false, skippedReason: 'NOT_SCHEDULED' };
      }
      if (ts.leaveState !== 'PENDING_REASSIGN') {
        return { released: false, skippedReason: 'NOT_PENDING_REASSIGN' };
      }
      if (!ts.lessonEndAt || ts.lessonEndAt.getTime() > now.getTime()) {
        return { released: false, skippedReason: 'NOT_EXPIRED' };
      }

      await this.occupancyMapper.deleteByTimeslotIdAndKind(ts.id, 'LESSON_PRIMARY', client);
      await this.timeslotMapper.unscheduleToPool(ts.id, client);

      const activeTicket = await this.substitutionTicketMapper.findActiveByTimeslotIdForUpdate(
        ts.id,
        client
      );
      if (activeTicket) {
        await this.substitutionTicketMapper.markCancelled(
          {
            id: activeTicket.id,
            cancelCode: 'TIMEOUT_RELEASE',
            cancelReason: 'Pending reassignment expired after lesson end',
          },
          client
        );
        await this.entityStateLogMapper.append(
          {
            entityType: 'SUBSTITUTION_TICKET',
            entityId: activeTicket.id,
            fromStatus: activeTicket.status,
            toStatus: 'CANCELLED',
            actorAccountId: null,
            reason: 'TIMEOUT_RELEASE',
          },
          client
        );
      }

      const deactivated = await this.teacherLeaveSlotMapper.deactivateByTimeslotIds([ts.id], client);
      for (const slot of deactivated) {
        const remaining = await this.teacherLeaveSlotMapper.countActiveByLeaveRequestId(
          slot.leaveRequestId,
          client
        );
        if (remaining === 0) {
          await this.teacherLeaveRequestMapper.updateStatus(
            slot.leaveRequestId,
            'CLOSED',
            client
          );
        }
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'TIMESLOT',
          entityId: ts.id,
          fromStatus: 'SCHEDULED',
          toStatus: 'UNSCHEDULED',
          actorAccountId: null,
          reason: 'TIMEOUT_RELEASE',
        },
        client
      );

      return { released: true };
    });
  }
}
