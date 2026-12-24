/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import type {
  CoursewareStatus,
  LearningProgressRecord,
  LearningProgressTargetType,
} from '../../types/classCourseware.types.js';

export const CreateCoursewareSchema = z.object({
  nameZh: z.string().trim().min(1, 'Chinese name is required').max(64),
  nameEn: z.string().trim().min(1, 'English name is required').max(64),
  introZh: z.string().trim().max(2000).optional().default(''),
  introEn: z.string().trim().max(2000).optional().default(''),
  coverKey: z.string().trim().max(255).nullable().optional(),
});
export type CreateCoursewareInput = z.infer<typeof CreateCoursewareSchema>;

export const UpdateCoursewareSchema = z.object({
  nameZh: z.string().trim().min(1).max(64).optional(),
  nameEn: z.string().trim().min(1).max(64).optional(),
  introZh: z.string().trim().max(2000).optional(),
  introEn: z.string().trim().max(2000).optional(),
  coverKey: z.string().trim().max(255).nullable().optional(),
});
export type UpdateCoursewareInput = z.infer<typeof UpdateCoursewareSchema>;

export const ToggleCoursewareStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'DISABLED']),
});
export type ToggleCoursewareStatusInput = z.infer<typeof ToggleCoursewareStatusSchema>;

export const CreateCoursewareLevelSchema = z.object({
  nameEn: z.string().trim().min(1, 'Level English name is required').max(32),
  sortOrder: z.number().int().min(0).optional().default(0),
  sampleImageKeys: z
    .array(z.string().trim().min(1).max(255))
    .min(0)
    .max(9, 'At most 9 sample images are allowed per level')
    .optional()
    .default([]),
  status: z.enum(['ACTIVE', 'DISABLED']).optional().default('ACTIVE'),
});
export type CreateCoursewareLevelInput = z.infer<typeof CreateCoursewareLevelSchema>;

export const UpdateCoursewareLevelSchema = z.object({
  nameEn: z.string().trim().min(1).max(32).optional(),
  sortOrder: z.number().int().min(0).optional(),
  sampleImageKeys: z
    .array(z.string().trim().min(1).max(255))
    .min(0)
    .max(9, 'At most 9 sample images are allowed per level')
    .optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
});
export type UpdateCoursewareLevelInput = z.infer<typeof UpdateCoursewareLevelSchema>;

export const SaveLearningProgressConfigSchema = z.object({
  coursewareId: z.string().trim().min(1, 'Courseware ID is required').max(12),
  currentLevelId: z.string().trim().min(1).max(12).nullable().optional(),
  processNote: z
    .string()
    .max(3000, 'Process note cannot exceed 3000 characters')
    .optional()
    .default(''),
  sortOrder: z.number().int().min(0).optional().default(0),
  confirmMatchedWords: z.array(z.string()).optional(),
});
export type SaveLearningProgressConfigInput = z.infer<typeof SaveLearningProgressConfigSchema>;

export const UpdateLearningProgressNoteSchema = z.object({
  currentLevelId: z.string().trim().min(1).max(12).nullable().optional(),
  processNote: z.string().max(3000, 'Process note cannot exceed 3000 characters').optional(),
  version: z.number().int().min(1, 'Version must be at least 1'),
  confirmMatchedWords: z.array(z.string()).optional(),
});
export type UpdateLearningProgressNoteInput = z.infer<typeof UpdateLearningProgressNoteSchema>;

/**
 * Port for checking whether a courseware or level is referenced by active/historical schedules or orders.
 */
export interface CoursewareUsagePort {
  isReady(): boolean;
  isCoursewareOrLevelInUse(
    coursewareId: string,
    levelId?: string,
    client?: PoolClient
  ): Promise<boolean>;
}

/**
 * Fail-closed stub until downstream schedule/order reference checks are wired.
 */
export class FailClosedCoursewareUsageStub implements CoursewareUsagePort {
  isReady(): boolean {
    return false;
  }

  async isCoursewareOrLevelInUse(
    _coursewareId: string,
    _levelId?: string,
    _client?: PoolClient
  ): Promise<boolean> {
    throw new ApiError('Courseware usage guard is not ready', 503, 'GUARD_NOT_READY');
  }
}

export type LearningProgressActorRole = 'admin' | 'monitor' | 'teacher' | 'parent';

export interface LearningProgressActor {
  accountId: string;
  role: LearningProgressActorRole;
  teacherProfileId?: string;
  monitorProfileId?: string;
}

/**
 * Optional DI port for ownership-aware learning progress authorization.
 *
 * Each method returns `true` only when the actor is allowed to perform the action on the
 * given STUDENT or CLASS target. The service throws 403 when a method returns `false`.
 */
export interface LearningProgressAuthPort {
  assertCanReadProgress(
    actor: LearningProgressActor,
    targetType: LearningProgressTargetType,
    targetId: string,
    client?: PoolClient
  ): Promise<boolean>;
  assertCanManageBindings(
    actor: LearningProgressActor,
    targetType: LearningProgressTargetType,
    targetId: string,
    client?: PoolClient
  ): Promise<boolean>;
  assertCanBindCourseware?(
    actor: LearningProgressActor,
    targetType: LearningProgressTargetType,
    targetId: string,
    client?: PoolClient
  ): Promise<boolean>;
  assertCanUpdateProgress(
    actor: LearningProgressActor,
    targetType: LearningProgressTargetType,
    targetId: string,
    client?: PoolClient
  ): Promise<boolean>;
}

export interface PrivacyScanStudentIdentity {
  realName?: string | null;
  englishName?: string | null;
  nickname?: string | null;
}

export interface PrivacyScanResult {
  matchedWords: string[];
  privacyConfirmOverride: boolean;
}

export interface LearningProgressViewDto extends LearningProgressRecord {
  isStale180d: boolean;
  coursewareNameZh: string | null;
  coursewareNameEn: string | null;
  coursewareStatus: CoursewareStatus | null;
  currentLevelNameEn: string | null;
  currentLevelStatus: CoursewareStatus | null;
}
