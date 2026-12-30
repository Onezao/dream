/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import type { SlotsByDayMap } from '../../db/TeacherWeeklyTemplateMapper.js';
import type { PreferredScheduleSlot } from '../../types/studentProfile.types.js';
import {
  PreScheduleSubmitConfigSchema,
  type PreScheduleSubmitConfig,
  type TimeslotLeaveState,
  type TimeslotScheduleKind,
} from '../orders/orders.types.js';
export type { PreScheduleSubmitConfig };

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;
const UTC8_OFFSET_MS = 8 * 60 * MS_PER_MINUTE;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const SLOT_TIME_PATTERN = /^([01]\d|2[0-3]):(00|30)$/;

export const CalendarCellColorEnum = [
  'ORANGE_FIXED',
  'YELLOW_TEMP',
  'BLUE_SUBBED',
  'PURPLE_SUB_COVER',
  'TEAL_GROUP',
  'RED_LEAVE',
  'RED_LEAVE_PENDING',
  'GRAY_OFF',
  'GRAY_EXPIRED',
  'GREEN_OPEN',
  'GRAY_GROUP_OCCUPIED',
  'RENEWAL_HOLD',
  'PRE_SCHEDULE_FIXED_HOLD',
  'PRE_SCHEDULE_TEMP_HOLD',
] as const;

export type CalendarCellColor = (typeof CalendarCellColorEnum)[number];

export const SlotOverrideActionSchema = z.enum([
  'OPEN',
  'RESTORE_OFF',
  'LOCK',
  'UNLOCK',
  'LEAVE',
  'CANCEL_LEAVE',
]);
export type SlotOverrideAction = z.infer<typeof SlotOverrideActionSchema>;

export const SlotTimeHmSchema = z
  .string()
  .trim()
  .regex(SLOT_TIME_PATTERN, 'Slot start time must be HH:00 or HH:30');

export const IsoDateSchema = z
  .string()
  .trim()
  .regex(DATE_PATTERN, 'Date must be in YYYY-MM-DD format');

export const UpsertSlotOverrideSchema = z.object({
  teacherId: z.string().trim().min(1).max(12),
  lessonDate: IsoDateSchema,
  slotStartAt: SlotTimeHmSchema,
  action: SlotOverrideActionSchema,
  reason: z.string().trim().max(200).optional(),
});
export type UpsertSlotOverrideInput = z.infer<typeof UpsertSlotOverrideSchema>;

export const SchedulingSlotInputSchema = z.object({
  lessonDate: IsoDateSchema,
  slotStartAt: SlotTimeHmSchema,
});
export type SchedulingSlotInput = z.infer<typeof SchedulingSlotInputSchema>;

export const SubmitSchedulingBatchSchema = z.object({
  mode: z.enum(['TEMP_1V1', 'FIXED_4W', 'GROUP_4W', 'GROUP_MAKEUP']),
  teacherId: z.string().trim().min(1).max(12),
  studentProfileId: z.string().trim().min(1).max(12).optional(),
  classId: z.string().trim().min(1).max(12).optional(),
  priceTierPoints: z.number().int().positive().optional(),
  slots: z.array(SchedulingSlotInputSchema).min(1).max(40),
  idempotencyKey: z.string().trim().min(6).max(64).optional(),
  preSchedule: PreScheduleSubmitConfigSchema.optional(),
});
export type SubmitSchedulingBatchInput = z.input<typeof SubmitSchedulingBatchSchema>;

export const UndoSchedulingBatchSchema = z.object({
  confirmUnder3h: z.boolean().optional(),
  confirmHoldNotRestored: z.boolean().optional(),
});
export type UndoSchedulingBatchInput = z.infer<typeof UndoSchedulingBatchSchema>;

export interface UndoableBatchSlotDto {
  timeslotId: string;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
}

export interface LatestUndoableFixedBatchDto {
  batchId: string;
  teacherId: string;
  teacherDisplayName: string;
  studentProfileId: string;
  studentNickname: string;
  createdAt: string;
  expiresAt: string;
  originalScheduledCount: number;
  undoableCount: number;
  skippedCount: number;
  hasUnder3h: boolean;
  replacedRenewalOrderId: string | null;
  undoableSlots: UndoableBatchSlotDto[];
}

export interface UndoSchedulingBatchResult {
  batchId: string;
  batchMode: string;
  undoneCount: number;
  skippedCount: number;
  undoneSlotIds: string[];
  undoneSlots: UndoableBatchSlotDto[];
  skippedReasons: Array<{ timeslotId: string; reason: string }>;
  hadUnder3h: boolean;
}

export const QuickBookAndOrderSchema = z.object({
  studentProfileId: z.string().trim().min(1).max(12),
  teacherId: z.string().trim().min(1).max(12),
  lessonDate: IsoDateSchema,
  slotStartAt: SlotTimeHmSchema,
  count: z.number().int().min(1).max(4),
  idempotencyKey: z.string().trim().min(6).max(64),
  proofKeys: z.array(z.string().trim().min(1).max(512)).max(5).optional(),
});
export type QuickBookAndOrderInput = z.infer<typeof QuickBookAndOrderSchema>;

export const SearchSchedulingStudentCandidatesQuerySchema = z.object({
  q: z.string().trim().min(3).max(30),
  lessonDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
  slotStartAt: z.string().trim().regex(/^([01]\d|2[0-3]):(00|30)$/),
  count: z.coerce.number().int().min(1).max(4),
});
export type SearchSchedulingStudentCandidatesQueryInput = z.infer<
  typeof SearchSchedulingStudentCandidatesQuerySchema
>;

export interface SchedulingStudentCandidateDto {
  id: string;
  nickname: string;
  status: 'ACTIVE' | 'UNBOUND';
  availableLessonCount: number;
  hasSlotConflict: boolean;
  tiersByPrice: Array<{ priceTierPoints: number; unscheduledCount: number }>;
  contactPhoneLast4: string | null;
  lastPaid1v1HolderMonitorName: string | null;
  isCrossMonitorLastHolder: boolean;
}

export interface SchedulingActorContext {
  accountId: string;
  accountName?: string;
  role: 'ADMIN' | 'MONITOR' | 'PARENT' | 'TEACHER';
  isPermanentMasterAdmin?: boolean;
  monitorProfileId?: string | null;
  teacherProfileId?: string | null;
}

export interface PendingPriceScheduleSummary {
  effectiveDate: string;
  toPriceTierId: string;
  toPricePoints: number;
}

export interface TeacherScheduleContext {
  teacherId: string;
  displayName?: string;
  monitorProfileId: string | null;
  status: string;
  resignationDate: string | null;
  currentPriceTierId: string | null;
  currentPricePoints: number | null;
  pendingPriceSchedule: PendingPriceScheduleSummary | null;
  weeklyTemplate: SlotsByDayMap;
}

/**
 * Port for querying M1B teacher schedule context (template, resignation date, pending price change).
 */
export interface TeacherScheduleQueryPort {
  getScheduleContext(teacherId: string, client?: PoolClient): Promise<TeacherScheduleContext>;
}

/**
 * Port for syncing M1C group class first_scheduled_at within the same transaction.
 */
export interface ClassSchedulePort {
  syncFirstScheduledAt(client: PoolClient, classId: string): Promise<Date | null>;
}

/**
 * Port for M3B leave/reschedule workflows to manipulate slot_overrides cleanly.
 */
export interface SlotOverridePort {
  applyTeacherLeaveOverrides(
    client: PoolClient,
    params: {
      teacherId: string;
      slots: Array<{ lessonDate: string; slotStartAt: string }>;
      reason?: string;
      actorAccountId: string;
    }
  ): Promise<void>;
  restoreTeacherLeaveOverrides(
    client: PoolClient,
    params: {
      teacherId: string;
      slots: Array<{ lessonDate: string; slotStartAt: string }>;
    }
  ): Promise<void>;
}

/**
 * Optional post-commit notification port for M3D scheduling events.
 */
export interface SchedulingNotificationPort {
  notifyBatchScheduled(params: {
    teacherId: string;
    batchId: string;
    mode: string;
    scheduledCount: number;
    crossGroup?: boolean;
    targetMonitorProfileId?: string | null;
    actorAccountId?: string;
    actorName?: string | null;
    studentProfileId?: string | null;
    slotSummary?: string | null;
    classId?: string | null;
    replacedRenewalOrderId?: string | null;
    firstLessonStartAtMs?: number | null;
  }): Promise<void>;
  notifyScheduleConflicts(params: {
    classId: string;
    batchId: string;
    actorAccountId: string;
    conflicts: Array<{
      studentProfileId: string;
      conflictType: '1V1' | 'HOLD';
      lessonDate?: string;
      slotStartAt?: string;
    }>;
    notifyMonitorProfileIds: string[];
    firstLessonStartAtMs?: number | null;
  }): Promise<void>;
  notifyTimeslotUnscheduled?(params: {
    timeslotId: string;
    slotKind: string;
    lessonDate: string | null;
    slotStartAt: string | null;
    originalTeacherId: string | null;
    currentTeacherId: string | null;
    studentProfileId: string | null;
    classId: string | null;
    actorAccountId: string;
    cancelledTicketId: string | null;
  }): Promise<void>;
  notifyBatchUnscheduled?(params: {
    batchId: string;
    batchMode: string;
    teacherId: string;
    studentProfileId: string | null;
    classId: string | null;
    actorAccountId: string;
    actorName: string | null;
    crossGroup: boolean;
    targetMonitorProfileId: string | null;
    undoneCount: number;
    skippedCount: number;
    undoneSlots: Array<{ lessonDate: string; slotStartAt: string; slotEndAt: string }>;
    hadUnder3h: boolean;
    firstLessonStartAtMs: number | null;
  }): Promise<void>;
}

export interface CalendarCellCoursewareDto {
  coursewareId: string;
  title: string | null;
  coverKey: string | null;
  levelId: string | null;
  levelNameEn: string | null;
  sampleImageKeys: string[];
  processNote: string;
}

export interface CalendarGridCellDto {
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  color: CalendarCellColor;
  spanRows: 1 | 2;
  coveredByPrevSlot?: boolean;
  timeslotId?: string;
  orderId?: string;
  scheduleKind?: TimeslotScheduleKind | null;
  leaveState?: TimeslotLeaveState;
  studentProfileId?: string | null;
  studentEnglishName?: string | null;
  studentNickname?: string | null;
  teacherShortName?: string | null;
  originalTeacherId?: string | null;
  currentTeacherId?: string | null;
  originalTeacherName?: string | null;
  currentTeacherName?: string | null;
  status?: string | null;
  lessonStartAt?: string | null;
  canAnomalyRefund?: boolean;
  attendanceMark?: string | null;
  isNearUnder3h?: boolean;
  isTempOpen?: boolean;
  isLocked?: boolean;
  isGroupArchivedReadOnly?: boolean;
  coursewareTitle?: string | null;
  coursewareUrl?: string | null;
  processNote?: string | null;
  coursewares?: CalendarCellCoursewareDto[];
  studentNote?: string | null;
  teacherClassinQrKey?: string | null;
  classId?: string | null;
  classShortName?: string | null;
  className?: string | null;
  monitorDisplayName?: string | null;
  isGroupHold?: boolean;
  isReadOnly?: boolean;
  subRole?: 'ORIGINAL' | 'COVER' | null;
  monitorProfileId?: string | null;
  monitorWechatQrKey?: string | null;
  ticketId?: string | null;
  conflictReason?: string | null;
  preScheduleKind?: 'FIXED' | 'TEMP' | null;
  overdueCancelAt?: string | null;
  hasProof?: boolean;
}

export interface FoldedGapDto {
  startAt: string;
  endAt: string;
  slotCount: number;
}

export interface StudentUnscheduledSummaryItem {
  priceTierPoints: number;
  extraPrepFeePoints: 0 | 10;
  count: number;
}

export interface GroupClassGridMetaDto {
  classId: string;
  className: string;
  shortName: string;
  unscheduledCount: number;
  isArchivedReadOnly: boolean;
  leadTeacherId: string | null;
  leadTeacherName: string | null;
}

export interface MonitorTeacherWeeklyLoadItem {
  teacherId: string;
  displayName: string;
  priceTierPoints: number | null;
  status: string;
  resignationDate: string | null;
  weeklyBookedCount: number;
  weeklyCapacity: number;
}

export interface CalendarWeekGridDto {
  weekStartDate: string;
  weekEndDate: string;
  cycleIndex: number;
  weekInCycle: number;
  minTimeSlot: string;
  maxTimeSlot: string;
  visibleTimeSlots: string[];
  foldedGaps: FoldedGapDto[];
  days: Array<{
    lessonDate: string;
    weekday: number;
    cells: Record<string, CalendarGridCellDto>;
  }>;
  pendingPriceSchedule?: PendingPriceScheduleSummary | null;
  resignationDate?: string | null;
  teacherMeta?: {
    teacherId: string;
    displayName: string;
    priceTierPoints: number | null;
    monitorProfileId: string | null;
    status?: string;
  } | null;
  unscheduledSummary?: StudentUnscheduledSummaryItem[];
  serverNowMs: number;
  isArchivedReadOnly?: boolean;
  dateEffectivePriceMap?: Record<string, number>;
  groupMeta?: GroupClassGridMetaDto | null;
  latestUndoableFixedBatch?: LatestUndoableFixedBatchDto | null;
}

export interface AvailabilityBoardQuery {
  studentProfileId?: string;
  classId?: string;
  mode?: 'TEMP' | 'FIXED' | 'GROUP';
  dateFrom?: string;
  dateTo?: string;
  priceTier?: number;
}

export interface AvailabilityTeacherSummary {
  teacherId: string;
  displayName: string;
  priceTierPoints: number | null;
  monitorProfileId: string | null;
  resignationDate: string | null;
  openSlotCount: number;
  weeklyBookedCount: number;
  weeklyCapacity: number;
  taughtBefore: boolean;
  matchScore: number;
  availableByDate: Record<string, string[]>;
}

export interface AvailabilityBoardResult {
  dateFrom: string;
  dateTo: string;
  mode: 'TEMP' | 'FIXED' | 'GROUP';
  teachers: AvailabilityTeacherSummary[];
}

export interface AvailabilityContextStudentDto {
  id: string;
  nickname: string;
  status: 'ACTIVE' | 'UNBOUND';
  tiersByPrice: Record<string, number>;
  totalUnscheduledCount: number;
  preferredScheduleSlots: PreferredScheduleSlot[];
}

export interface AvailabilityContextClassDto {
  id: string;
  name: string;
  shortName: string;
  monitorProfileId: string;
  teacherProfileId: string | null;
  teacherDisplayName: string | null;
  feePointsPerLesson: number;
  unscheduledCount: number;
}

export interface AvailabilityContextsResult {
  students: AvailabilityContextStudentDto[];
  classes: AvailabilityContextClassDto[];
  activePriceTiers: number[];
}

export type DispatchAnomalyType =
  | 'PENDING_REASSIGN'
  | 'EMERGENCY_RESCUE'
  | 'ATTENDANCE_ANOMALY';

export type DispatchScope = 'MANAGED' | 'ALL';

export type DispatchAttendanceMark =
  | 'STUDENT_ABSENT'
  | 'TEACHER_ABSENT'
  | 'TEACHER_LATE'
  | 'TEACHER_EARLY_LEAVE';

export type TodayDispatchCellColor =
  | 'GREEN_OPEN'
  | 'ORANGE_FIXED'
  | 'YELLOW_TEMP'
  | 'BLUE_SUBBED'
  | 'PURPLE_SUB_COVER'
  | 'RED_LEAVE_PENDING'
  | 'RED_LEAVE'
  | 'TEAL_GROUP'
  | 'RENEWAL_HOLD'
  | 'PRE_SCHEDULE_FIXED_HOLD'
  | 'PRE_SCHEDULE_TEMP_HOLD'
  | 'GRAY_LOCKED'
  | 'GRAY_OFF'
  | 'GRAY_EXPIRED';

export interface TodayDispatchCellDto {
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  color: TodayDispatchCellColor;
  spanRows: 1 | 2;
  coveredByPrevSlot?: boolean;
  timeslotId?: string | null;
  slotKind?: 'ONE_ON_ONE' | 'GROUP' | null;
  scheduleKind?: 'FIXED' | 'TEMP' | null;
  status?: string | null;
  leaveState?: 'NONE' | 'PENDING_REASSIGN' | null;
  originalTeacherId?: string | null;
  currentTeacherId?: string | null;
  originalTeacherName?: string | null;
  currentTeacherName?: string | null;
  studentProfileId?: string | null;
  studentNickname?: string | null;
  classId?: string | null;
  classShortName?: string | null;
  className?: string | null;
  monitorProfileId?: string | null;
  monitorDisplayName?: string | null;
  isCrossGroupMasked?: boolean;
  isCrossGroupRescue?: boolean;
  canAnomalyRefund?: boolean;
  attendanceMark?: DispatchAttendanceMark | null;
  isNearUnder3h?: boolean;
  anomalyType?: DispatchAnomalyType | null;
  ticketId?: string | null;
  isGroupHold?: boolean;
  orderId?: string | null;
  preScheduleKind?: 'FIXED' | 'TEMP' | null;
  overdueCancelAt?: string | null;
  hasProof?: boolean;
}

export interface TodayDispatchTeacherColumnDto {
  teacherId: string;
  displayName: string;
  shortName: string;
  monitorProfileId: string | null;
  monitorDisplayName: string | null;
  priceTierPoints: number | null;
  weeklyBookedCount: number;
  isManagedByActor: boolean;
  abnormalCount: number;
  earliestAbnormalSlot: string | null;
  cells: Record<string, TodayDispatchCellDto>;
}

export interface TodayDispatchStudentColumnDto {
  studentProfileId: string;
  nickname: string;
  monitorProfileId: string | null;
  monitorDisplayName: string | null;
  abnormalCount: number;
  earliestAbnormalSlot: string | null;
  cells: Record<string, TodayDispatchCellDto>;
}

export interface TodayDispatchClassColumnDto {
  classId: string;
  shortName: string;
  name: string;
  monitorProfileId: string | null;
  monitorDisplayName: string | null;
  isOwnClass: boolean;
  abnormalCount: number;
  earliestAbnormalSlot: string | null;
  cells: Record<string, TodayDispatchCellDto>;
}

export interface TodayDispatchItemDto {
  timeslotId: string;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAt: Date | null;
  lessonEndAt: Date | null;
  slotKind: 'ONE_ON_ONE' | 'GROUP';
  status: string;
  leaveState: TimeslotLeaveState;
  originalTeacherId: string | null;
  currentTeacherId: string | null;
  studentProfileId: string | null;
  classId: string | null;
  monitorProfileId: string | null;
  monitorDisplayName: string | null;
  anomalyType: DispatchAnomalyType | null;
  originalTeacherName?: string | null;
  currentTeacherName?: string | null;
  studentNickname?: string | null;
  classShortName?: string | null;
  className?: string | null;
  scheduleKind?: 'FIXED' | 'TEMP' | null;
  attendanceMark?: DispatchAttendanceMark | null;
  isNearUnder3h?: boolean;
  ticketId?: string | null;
  isCrossGroupMasked?: boolean;
  isCrossGroupRescue?: boolean;
  canAnomalyRefund?: boolean;
}

export interface TodayDispatchDto {
  lessonDate: string;
  dayOffset: number;
  isReadOnlyHistory: boolean;
  viewMode: 'TEACHER' | 'STUDENT_CLASS';
  serverNowUtc8: string;
  serverNowHm: string;
  serverNowMs: number;
  scope: DispatchScope;
  visibleTimeSlots: string[];
  teachers: TodayDispatchTeacherColumnDto[];
  students: TodayDispatchStudentColumnDto[];
  groupClasses: TodayDispatchClassColumnDto[];
  anomalies: TodayDispatchItemDto[];
  items: TodayDispatchItemDto[];
}

export interface ExpandedSlot30m {
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAt: Date;
  lessonEndAt: Date;
}

/**
 * Pure UTC+8 (Asia/Shanghai) slot clock helper ensuring DB trigger compatibility.
 */
export class TimeSlotClock {
  static parseIsoDate(dateStr: string): { year: number; month: number; day: number } {
    const match = DATE_PATTERN.exec(dateStr.trim());
    if (!match) {
      throw new ApiError('Date must be in YYYY-MM-DD format', 400, 'INVALID_DATE_FORMAT');
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const check = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    ) {
      throw new ApiError(`Invalid calendar date '${dateStr}'`, 400, 'INVALID_DATE_FORMAT');
    }
    return { year, month, day };
  }

  static parseSlotStartAt(slotStartAt: string): { hour: number; minute: number } {
    const match = SLOT_TIME_PATTERN.exec(slotStartAt.trim());
    if (!match) {
      throw new ApiError(
        `Invalid slotStartAt '${slotStartAt}': expected HH:00 or HH:30`,
        400,
        'INVALID_SLOT_TIME'
      );
    }
    return { hour: Number(match[1]), minute: Number(match[2]) };
  }

  static slotIndexToHm(slotIndex: number): string {
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex > 48) {
      throw new ApiError(`Invalid slot index '${slotIndex}'`, 400, 'INVALID_SLOT_TIME');
    }
    const hour = Math.floor(slotIndex / 2);
    const minute = (slotIndex % 2) * 30;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  }

  static hmToSlotIndex(hm: string): number {
    const { hour, minute } = TimeSlotClock.parseSlotStartAt(hm);
    return hour * 2 + (minute === 30 ? 1 : 0);
  }

  static computeSlot30m(lessonDate: string, slotStartAt: string): ExpandedSlot30m {
    const { year, month, day } = TimeSlotClock.parseIsoDate(lessonDate);
    const { hour, minute } = TimeSlotClock.parseSlotStartAt(slotStartAt);
    const slotIndex = hour * 2 + (minute === 30 ? 1 : 0);
    const slotEndAt = TimeSlotClock.slotIndexToHm(slotIndex + 1);
    const lessonStartAt = new Date(Date.UTC(year, month - 1, day, hour - 8, minute, 0, 0));
    const lessonEndAt = new Date(lessonStartAt.getTime() + 30 * MS_PER_MINUTE);
    return {
      lessonDate: lessonDate.trim(),
      slotStartAt: slotStartAt.trim(),
      slotEndAt,
      lessonStartAt,
      lessonEndAt,
    };
  }

  static computeSlot60m(
    lessonDate: string,
    slotStartAt: string
  ): {
    first: ExpandedSlot30m;
    second: ExpandedSlot30m;
    lessonStartAt: Date;
    lessonEndAt: Date;
    slotEndAt: string;
  } {
    const first = TimeSlotClock.computeSlot30m(lessonDate, slotStartAt);
    const nextIndex = TimeSlotClock.hmToSlotIndex(slotStartAt) + 1;
    if (nextIndex >= 48) {
      throw new ApiError(
        'Group lesson cannot start at 23:30 across midnight',
        400,
        'INVALID_SLOT_TIME'
      );
    }
    const second = TimeSlotClock.computeSlot30m(lessonDate, TimeSlotClock.slotIndexToHm(nextIndex));
    return {
      first,
      second,
      lessonStartAt: first.lessonStartAt,
      lessonEndAt: second.lessonEndAt,
      slotEndAt: second.slotEndAt,
    };
  }

  static getTodayDateUtc8(now: Date = new Date()): string {
    return new Date(now.getTime() + UTC8_OFFSET_MS).toISOString().slice(0, 10);
  }

  static addDaysIsoDate(dateStr: string, days: number): string {
    const { year, month, day } = TimeSlotClock.parseIsoDate(dateStr);
    const utcMidnight = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
    return new Date(utcMidnight + days * MS_PER_DAY).toISOString().slice(0, 10);
  }

  static diffDaysIsoDate(fromDateStr: string, toDateStr: string): number {
    const from = TimeSlotClock.parseIsoDate(fromDateStr);
    const to = TimeSlotClock.parseIsoDate(toDateStr);
    const fromMs = Date.UTC(from.year, from.month - 1, from.day);
    const toMs = Date.UTC(to.year, to.month - 1, to.day);
    return Math.round((toMs - fromMs) / MS_PER_DAY);
  }

  static getWeekdayIso(dateStr: string): 1 | 2 | 3 | 4 | 5 | 6 | 7 {
    const { year, month, day } = TimeSlotClock.parseIsoDate(dateStr);
    const utcDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    return (utcDay === 0 ? 7 : utcDay) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
  }

  static isSlotExpired(
    lessonDate: string,
    slotStartAt: string,
    serverNowMs: number = Date.now()
  ): boolean {
    const slotStartAtMs = TimeSlotClock.computeSlot30m(
      lessonDate,
      slotStartAt
    ).lessonStartAt.getTime();
    return serverNowMs >= slotStartAtMs;
  }
}
