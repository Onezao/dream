/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import type { TimeWindowBucket } from '../../db/AttendanceAnomalyMapper.js';
import type { TimeslotRecord } from '../orders/orders.types.js';

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;
const UTC8_OFFSET_MS = 8 * MS_PER_HOUR;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const SLOT_TIME_PATTERN = /^([01]\d|2[0-3]):(00|30)$/;
const YEAR_MONTH_PATTERN = /^(\d{4})-(\d{2})$/;

const ShortIdSchema = z.string().trim().min(1).max(12);
const IsoDateSchema = z
  .string()
  .trim()
  .regex(DATE_PATTERN, 'Date must be in YYYY-MM-DD format');
const SlotTimeHmSchema = z
  .string()
  .trim()
  .regex(SLOT_TIME_PATTERN, 'Slot start time must be HH:00 or HH:30');

export const Under3hDispositionSchema = z.enum(['LENIENT_RETURN', 'STUDENT_ABSENT_DEDUCT']);
export type Under3hDisposition = z.infer<typeof Under3hDispositionSchema>;

export const OneOnOneLeaveSchema = z.object({
  timeslotIds: z.array(ShortIdSchema).min(1).max(4),
  under3hDisposition: Under3hDispositionSchema.optional(),
  reason: z.string().trim().max(200).optional(),
  confirmPostStart: z.boolean().optional(),
});
export type OneOnOneLeaveInput = z.infer<typeof OneOnOneLeaveSchema>;

export const SameTeacherMoveSchema = z.object({
  timeslotIds: z.array(ShortIdSchema).min(1).max(4),
  targetLessonDate: IsoDateSchema,
  targetSlotStartAt: SlotTimeHmSchema,
  reason: z.string().trim().max(200).optional(),
  confirmPostStart: z.boolean().optional(),
});
export type SameTeacherMoveInput = z.infer<typeof SameTeacherMoveSchema>;

export const ChangeStudentSchema = z.object({
  timeslotId: ShortIdSchema,
  targetStudentProfileId: ShortIdSchema,
  crossFamilyNote: z.string().trim().max(200).optional(),
  confirmPostStart: z.boolean().optional(),
});
export type ChangeStudentInput = z.infer<typeof ChangeStudentSchema>;

export const HandoffNoteItemSchema = z.object({
  targetType: z.enum(['STUDENT', 'CLASS']).default('STUDENT'),
  targetKey: z.string().trim().min(1).max(64),
  processNote: z.string().trim().max(3000).optional(),
  studentNote: z.string().trim().max(3000).optional(),
  confirmMatchedWords: z.array(z.string().min(1)).optional(),
});
export type HandoffNoteItem = z.infer<typeof HandoffNoteItemSchema>;

export const TeacherLeaveSchema = z.object({
  teacherId: ShortIdSchema,
  lessonDate: IsoDateSchema,
  slotStartAts: z.array(SlotTimeHmSchema).min(1).max(12),
  reason: z.string().trim().min(1).max(200),
  handoffNotes: z.array(HandoffNoteItemSchema).optional(),
  confirmPostStart: z.boolean().optional(),
});
export type TeacherLeaveInput = z.infer<typeof TeacherLeaveSchema>;

export const TeacherResumeSchema = z.object({
  teacherId: ShortIdSchema,
  lessonDate: IsoDateSchema,
  slotStartAts: z.array(SlotTimeHmSchema).min(1).max(12),
});
export type TeacherResumeInput = z.infer<typeof TeacherResumeSchema>;

export const OneStepSubstitutionSchema = z.object({
  timeslotIds: z.array(ShortIdSchema).min(1).max(4),
  mode: z.enum(['ASSIGN', 'LEAVE_ONLY']),
  subTeacherId: ShortIdSchema.optional(),
  attribution: z.enum(['TEACHER_REASON', 'ADMIN_ADJUST']).optional(),
  reason: z.string().trim().min(1).max(200),
  confirmPostStart: z.boolean().optional(),
});
export type OneStepSubstitutionInput = z.infer<typeof OneStepSubstitutionSchema>;

export const AssignSubstitutionSchema = z.object({
  ticketId: ShortIdSchema,
  subTeacherId: ShortIdSchema,
  attribution: z.enum(['TEACHER_REASON', 'ADMIN_ADJUST']).optional(),
  reason: z.string().trim().max(200).optional(),
  confirmPostStart: z.boolean().optional(),
});
export type AssignSubstitutionInput = z.infer<typeof AssignSubstitutionSchema>;

export const RevokeSubstitutionSchema = z.object({
  ticketId: ShortIdSchema,
  reason: z.string().trim().min(1).max(200),
  confirmPostStart: z.boolean().optional(),
});
export type RevokeSubstitutionInput = z.infer<typeof RevokeSubstitutionSchema>;

export const PendingReleaseSchema = z.object({
  timeslotId: ShortIdSchema,
  reason: z.string().trim().max(200).optional(),
});
export type PendingReleaseInput = z.infer<typeof PendingReleaseSchema>;

export const GroupPauseSchema = z.object({
  timeslotIds: z.array(ShortIdSchema).min(1).max(8),
  reason: z.string().trim().min(1).max(200),
  confirmPostStart: z.boolean().optional(),
});
export type GroupPauseInput = z.infer<typeof GroupPauseSchema>;

export const AttendanceExceptionActionSchema = z.enum([
  'STUDENT_ABSENT',
  'TEACHER_ABSENT',
  'TEACHER_LATE',
  'TEACHER_EARLY_LEAVE',
  'RESTORE_NORMAL',
]);
export type AttendanceExceptionAction = z.infer<typeof AttendanceExceptionActionSchema>;

export const MarkAttendanceExceptionSchema = z.object({
  timeslotId: ShortIdSchema,
  action: AttendanceExceptionActionSchema,
  reason: z.string().trim().max(200).optional(),
});
export type MarkAttendanceExceptionInput = z.infer<typeof MarkAttendanceExceptionSchema>;

export const RefundAnomalyUnattendedSchema = z.object({
  timeslotId: ShortIdSchema,
  responsibility: z.enum(['TEACHER', 'PLATFORM']),
  reason: z.string().trim().min(1).max(200),
});
export type RefundAnomalyUnattendedInput = z.infer<typeof RefundAnomalyUnattendedSchema>;

export const TeacherHistoryRangeSchema = z
  .string()
  .trim()
  .refine(
    (val) =>
      val === 'THIS_WEEK' ||
      val === 'LAST_WEEK' ||
      val === 'THIS_MONTH' ||
      val === 'LAST_MONTH' ||
      YEAR_MONTH_PATTERN.test(val),
    'Range must be THIS_WEEK, LAST_WEEK, THIS_MONTH, LAST_MONTH, or YYYY-MM'
  );

export const TeacherHistoryQuerySchema = z.object({
  range: TeacherHistoryRangeSchema.default('THIS_MONTH'),
  studentProfileId: ShortIdSchema.optional(),
  fulfillmentType: z.enum(['NORMAL', 'SUB_COVER', 'SUBBED', 'EXCEPTION']).optional(),
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(50).default(20),
});
export type TeacherHistoryQueryInput = z.input<typeof TeacherHistoryQuerySchema>;

export const UpdateTeacherHistoryNotesSchema = z.object({
  studentNote: z.string().max(3000).optional(),
  processNote: z.string().max(3000).optional(),
  coursewareLevelId: ShortIdSchema.optional(),
  progressId: ShortIdSchema.optional(),
  confirmMatchedWords: z.array(z.string().min(1)).optional(),
});
export type UpdateTeacherHistoryNotesInput = z.infer<typeof UpdateTeacherHistoryNotesSchema>;

export type TeacherLeaveDaySlotStatus = 'AVAILABLE' | 'BOOKED' | 'LEAVE' | 'LOCKED' | 'REST';

export interface TeacherLeaveDaySlotItem {
  slotStartAt: string;
  slotEndAt: string;
  status: TeacherLeaveDaySlotStatus;
  targetSummary?: string;
}

export interface StudentRecentChangeStats {
  leaveCount30d: number;
  under3hCount30d: number;
}

export interface AttendanceActorContext {
  accountId: string;
  accountName?: string;
  role: 'ADMIN' | 'MONITOR' | 'PARENT' | 'TEACHER';
  monitorProfileId?: string | null;
  teacherProfileId?: string | null;
  studentProfileIds?: string[];
}

export const CROSS_MONITOR_RESCUE_ACTIONS = [
  'ASSIGN_SUB',
  'REVOKE_SUB',
  'RETURN_UNSCHEDULED_UNDER_3H',
  'GROUP_PAUSE',
  'TEACHER_LEAVE_PROXY',
  'SAME_TEACHER_MOVE',
  'MARK_TEACHER_ABSENT',
  'MARK_TEACHER_LATE_EARLY',
  'RESTORE_NORMAL_ATTENDANCE',
] as const;

export type CrossMonitorRescueAction = (typeof CROSS_MONITOR_RESCUE_ACTIONS)[number];

export interface TeacherOwnershipInfo {
  teacherId: string;
  monitorProfileId: string | null;
  monitorDisplayName?: string | null;
  status: string;
  resignationDate: string | null;
  displayName?: string;
}

export interface ClassOwnershipInfo {
  classId: string;
  monitorProfileId: string | null;
  monitorDisplayName?: string | null;
  name?: string;
}

export interface StudentOwnershipInfo {
  studentProfileId: string;
  accountId: string;
  monitorProfileId: string | null;
  displayName?: string;
}

export interface CandidateTeacherSummary {
  teacherId: string;
  displayName: string;
  monitorProfileId: string | null;
  status: string;
  resignationDate: string | null;
  currentPriceTierId: string | null;
  currentPricePoints: number | null;
}

export interface ActivePriceTierItem {
  id: string;
  points: number;
}

export interface TeacherOwnershipQueryPort {
  getTeacherOwnership(teacherId: string, client?: PoolClient): Promise<TeacherOwnershipInfo>;
}

export interface ClassOwnershipQueryPort {
  getClassOwnership(classId: string, client?: PoolClient): Promise<ClassOwnershipInfo>;
}

export interface StudentOwnershipQueryPort {
  getStudentOwnership(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<StudentOwnershipInfo>;
}

export interface CandidateTeacherPoolPort {
  listActiveTeachers(client?: PoolClient): Promise<CandidateTeacherSummary[]>;
  listActivePriceTiers(client?: PoolClient): Promise<ActivePriceTierItem[]>;
}

export interface AttendanceTeacherPricingQueryPort {
  getEffectiveTierOnDate(
    teacherId: string,
    lessonDate: string,
    client?: PoolClient
  ): Promise<{ priceTierId: string | null; pricePoints: number | null }>;
}

export interface AttendanceNotificationEvent {
  eventType: string;
  actorAccountId: string;
  timeslotIds: string[];
  isCrossGroupRescue?: boolean;
  origOwnerMonitorId?: string | null;
  payload?: Record<string, unknown>;
}

export interface M4AttendanceNotificationPort {
  dispatchAfterCommit(event: AttendanceNotificationEvent): Promise<void>;
}

export interface TeacherNotesPort {
  updatePostLessonNotes(
    params: {
      timeslot: TimeslotRecord;
      studentNote?: string;
      processNote?: string;
      coursewareLevelId?: string;
      progressId?: string;
      confirmMatchedWords?: string[];
      actor: AttendanceActorContext;
    },
    client: PoolClient
  ): Promise<void>;
  applyHandoffNotes(
    params: {
      items: HandoffNoteItem[];
      actor: AttendanceActorContext;
    },
    client: PoolClient
  ): Promise<{ applied: number; skippedTargetKeys: string[] }>;
}

/**
 * Computes exact hours between `now` and `lessonStartAt`.
 */
export function computeHoursBeforeStart(lessonStartAt: Date, now: Date): number {
  return Number(((lessonStartAt.getTime() - now.getTime()) / MS_PER_HOUR).toFixed(2));
}

/**
 * Classifies `hoursBeforeStart` into `<3h`, `3~24h`, or `>=24h`.
 */
export function deriveTimeWindowBucket(hoursBeforeStart: number): TimeWindowBucket {
  if (hoursBeforeStart < 3) {
    return 'UNDER_3H';
  }
  if (hoursBeforeStart < 24) {
    return 'H3_TO_24H';
  }
  return 'OVER_24H';
}

/**
 * Returns the natural Monday YYYY-MM-DD in Asia/Shanghai (UTC+8) for a Date.
 */
export function getNaturalMondayUtc8(instant: Date): string {
  const utc8Ms = instant.getTime() + UTC8_OFFSET_MS;
  const dayIndex = Math.floor(utc8Ms / MS_PER_DAY);
  const utcDate = new Date(dayIndex * MS_PER_DAY);
  const dow = utcDate.getUTCDay();
  const offsetToMonday = dow === 0 ? 6 : dow - 1;
  const mondayMs = (dayIndex - offsetToMonday) * MS_PER_DAY;
  return new Date(mondayMs).toISOString().slice(0, 10);
}

/**
 * Computes a 30-minute slot end time and UTC+8 Date range from YYYY-MM-DD + HH:mm.
 */
export function computeSlot30mRange(
  lessonDate: string,
  slotStartAt: string
): {
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAt: Date;
  lessonEndAt: Date;
} {
  const dateMatch = DATE_PATTERN.exec(lessonDate);
  const timeMatch = SLOT_TIME_PATTERN.exec(slotStartAt);
  if (!dateMatch || !timeMatch) {
    throw new ApiError('Invalid lessonDate or slotStartAt', 400, 'INVALID_SLOT_TIME');
  }
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  const startUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0) - UTC8_OFFSET_MS;
  const endUtcMs = startUtcMs + 30 * 60_000;
  const endHour = minute === 30 ? hour + 1 : hour;
  const endMinute = minute === 30 ? 0 : 30;
  const slotEndAt = `${String(endHour).padStart(2, '0')}:${String(endMinute).padStart(2, '0')}`;

  return {
    lessonDate,
    slotStartAt,
    slotEndAt,
    lessonStartAt: new Date(startUtcMs),
    lessonEndAt: new Date(endUtcMs),
  };
}

/**
 * Exhaustive guard for `<3h` cross-monitor emergency rescue actions.
 */
export const CrossMonitorRescueGuard = {
  isAllowedRescueAction(action: string): action is CrossMonitorRescueAction {
    return (CROSS_MONITOR_RESCUE_ACTIONS as readonly string[]).includes(action);
  },

  evaluate(params: {
    actor: AttendanceActorContext;
    action: string;
    ownerMonitorProfileId: string | null;
    timeslots: TimeslotRecord[];
    now: Date;
  }): { isCrossGroupRescue: boolean } {
    const { actor, action, ownerMonitorProfileId, timeslots, now } = params;

    if (actor.role === 'ADMIN') {
      return { isCrossGroupRescue: false };
    }

    if (actor.role !== 'MONITOR') {
      throw new ApiError(
        'Only monitors or administrators can perform this action',
        403,
        'FORBIDDEN_CROSS_MONITOR_ACTION'
      );
    }

    if (
      actor.monitorProfileId &&
      ownerMonitorProfileId &&
      actor.monitorProfileId === ownerMonitorProfileId
    ) {
      return { isCrossGroupRescue: false };
    }

    if (!CrossMonitorRescueGuard.isAllowedRescueAction(action)) {
      throw new ApiError(
        'Cross-monitor action is forbidden for this operation',
        403,
        'FORBIDDEN_CROSS_MONITOR_ACTION'
      );
    }

    for (const ts of timeslots) {
      if (!ts.lessonStartAt) {
        throw new ApiError(
          'Timeslot is missing lesson start time for cross-monitor rescue check',
          403,
          'FORBIDDEN_CROSS_MONITOR_ACTION'
        );
      }
      const hoursBefore = computeHoursBeforeStart(ts.lessonStartAt, now);
      if (hoursBefore >= 3) {
        throw new ApiError(
          'Cross-monitor rescue is only permitted within 3 hours of lesson start',
          403,
          'FORBIDDEN_CROSS_MONITOR_ACTION'
        );
      }
    }

    return { isCrossGroupRescue: true };
  },
};
