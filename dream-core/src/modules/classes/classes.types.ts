/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import type {
  ClassStudentRecord,
  GroupClassRecord,
} from '../../types/classCourseware.types.js';

export const CarryOverLearningProgressSchema = z.object({
  sourceClassId: z.string().trim().min(1, 'Source class ID is required').max(12),
  progressIds: z.array(z.string().trim().min(1).max(12)).optional(),
});
export type CarryOverLearningProgressInput = z.infer<typeof CarryOverLearningProgressSchema>;

export const CreateGroupClassSchema = z.object({
  name: z.string().trim().min(1, 'Class name is required').max(64),
  shortName: z
    .string()
    .trim()
    .min(2, 'Class short name must be at least 2 characters')
    .max(12, 'Class short name cannot exceed 12 characters'),
  monitorProfileId: z.string().trim().min(1, 'Monitor profile ID is required').max(12),
  teacherProfileId: z.string().trim().min(1).max(12).nullable().optional(),
  maxStudents: z
    .number()
    .int('Max students must be an integer')
    .min(2, 'Max students must be at least 2')
    .max(20, 'Max students cannot exceed 20')
    .optional()
    .default(3),
  feePointsPerLesson: z
    .number()
    .int('Fee points per lesson must be an integer')
    .min(1, 'Fee points per lesson must be greater than 0'),
  carryOverLearningProgress: CarryOverLearningProgressSchema.optional(),
});
export type CreateGroupClassInput = z.infer<typeof CreateGroupClassSchema>;

export const UpdateGroupClassSchema = z.object({
  name: z.string().trim().min(1).max(64).optional(),
  shortName: z.string().trim().min(2).max(12).optional(),
  teacherProfileId: z.string().trim().min(1).max(12).nullable().optional(),
  maxStudents: z.number().int().min(2).max(20).optional(),
  feePointsPerLesson: z.number().int().min(1).optional(),
  autoRenewalPaused: z.boolean().optional(),
});
export type UpdateGroupClassInput = z.infer<typeof UpdateGroupClassSchema>;

export const BindClassStudentSchema = z.object({
  studentProfileId: z.string().trim().min(1, 'Student profile ID is required').max(12),
});
export type BindClassStudentInput = z.infer<typeof BindClassStudentSchema>;

export const DissolveGroupClassSchema = z.object({
  dissolveReason: z.enum([
    'TEACHER_RESIGN_OR_ABSENT',
    'SCHEDULE_CONFLICT',
    'PARENTS_REQUEST_SWITCH',
    'TEACHER_UNASSIGNED_CANCEL',
    'OTHER_OBJECTIVE_REASON',
  ]),
  dissolveDisposition: z.enum(['TRANSFER_NEW_CLASS', 'REFUND_CLOSE']),
  dissolveRemark: z.string().trim().min(1, 'Dissolve remark is required').max(200),
});
export type DissolveGroupClassInput = z.infer<typeof DissolveGroupClassSchema>;

export const SearchClassStudentCandidatesQuerySchema = z.object({
  q: z.string().trim().min(3).max(30),
});
export type SearchClassStudentCandidatesQueryInput = z.infer<
  typeof SearchClassStudentCandidatesQuerySchema
>;

export interface ClassStudentCandidateDto {
  id: string;
  nickname: string;
  age: number;
  status: 'ACTIVE' | 'UNBOUND';
}

export interface ParentOpenClassScheduleSummary {
  weekday: number;
  startTime: string;
  endTime: string;
}

export interface ParentOpenClassCoursewareSummary {
  coursewareName: string;
  levelName: string | null;
}

export interface ParentOpenClassChildDto {
  id: string;
  nickname: string;
}

export interface ParentOpenClassItemDto {
  id: string;
  name: string;
  shortName: string;
  maxStudents: number;
  remainingSeats: number;
  teacherDisplayName: string | null;
  scheduleSummaries: ParentOpenClassScheduleSummary[];
  coursewares: ParentOpenClassCoursewareSummary[];
  monitorDisplayName: string;
  hasMonitorWechatQr: boolean;
  enrolledChildIds: string[];
}

export interface ParentOpenClassesResponseDto {
  children: ParentOpenClassChildDto[];
  items: ParentOpenClassItemDto[];
}

export interface ParentOpenClassContactDto {
  classId: string;
  className: string;
  shortName: string;
  monitorProfileId: string;
  monitorDisplayName: string;
  hasMonitorWechatQr: boolean;
  monitorWechatQrKey: string | null;
}

/**
 * Port for downstream schedule/order lifecycle guards before archiving or dissolving a group class.
 */
export interface ClassLifecycleGuardPort {
  isReady(): boolean;
  assertCanArchive(classId: string, client?: PoolClient): Promise<void>;
  assertCanArchiveOrDissolve(classId: string, client?: PoolClient): Promise<void>;
  hasActiveScheduledLessons(classId: string, client?: PoolClient): Promise<boolean>;
  hasOrdersOrTimeslots?(classId: string, client?: PoolClient): Promise<boolean>;
}

export interface ClassOrderLockResult {
  feePointsPerLesson: number;
  monitorProfileId: string;
  ownerMonitorAccountId: string;
  teacherProfileId: string | null;
}

/**
 * Writable port exposed by M1C classes for M2A course orders to atomically lock
 * a group class on first order and reconcile back to Phase 1 when all orders are cancelled.
 */
export interface ClassOrderLockPort {
  lockForOrder(classId: string, client: PoolClient): Promise<ClassOrderLockResult>;
  reconcilePhase1IfNoOrders(classId: string, client: PoolClient): Promise<boolean>;
}

/**
 * Fail-closed stub until downstream M2/M3 schedule & order guards are wired.
 */
export class FailClosedClassLifecycleGuardStub implements ClassLifecycleGuardPort {
  isReady(): boolean {
    return false;
  }

  async assertCanArchive(_classId: string, _client?: PoolClient): Promise<void> {
    throw new ApiError('Class lifecycle guard is not ready', 503, 'GUARD_NOT_READY');
  }

  async assertCanArchiveOrDissolve(_classId: string, _client?: PoolClient): Promise<void> {
    throw new ApiError('Class lifecycle guard is not ready', 503, 'GUARD_NOT_READY');
  }

  async hasActiveScheduledLessons(_classId: string, _client?: PoolClient): Promise<boolean> {
    throw new ApiError('Class lifecycle guard is not ready', 503, 'GUARD_NOT_READY');
  }

  async hasOrdersOrTimeslots(_classId: string, _client?: PoolClient): Promise<boolean> {
    throw new ApiError('Class lifecycle guard is not ready', 503, 'GUARD_NOT_READY');
  }
}

export interface ClassDissolveResult {
  groupClass: GroupClassRecord;
  archivedMembers: ClassStudentRecord[];
  cancelledPendingOrderIds?: string[];
  cancelledSubstitutionTicketIds?: string[];
  releasedHoldCount?: number;
  deductionId?: string | null;
  futureScheduledCount?: number;
  unscheduledCount?: number;
}
