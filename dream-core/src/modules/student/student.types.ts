/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import type {
  PreferredScheduleSlot,
  StudentArchiveReasonType,
  StudentGender,
  StudentMonitorAssociationRecord,
  StudentProfileRecord,
  StudentProfileStatus,
} from '../../types/studentProfile.types.js';
import type { StudentProfileStatusLogRecord } from '../../db/StudentProfileStatusLogMapper.js';
import type { ExternalAccountStatus } from '../identity/identity.types.js';

export const CANONICAL_NICKNAME_REGEX = /^[A-Za-z]{1,24}[A-Z][a-z]{0,2}(0|[1-9]\d?)$/;

export const SchedulePeriodEnum = z.enum([
  'MORNING_06_11',
  'NOON_10_15',
  'AFTERNOON_14_19',
  'EVENING_18_24',
]);
export type SchedulePeriod = z.infer<typeof SchedulePeriodEnum>;

export const ScheduleSlotPreferenceSchema = z.object({
  dayOfWeek: z.number().int().min(1).max(7),
  period: SchedulePeriodEnum,
});
export type ScheduleSlotPreference = z.infer<typeof ScheduleSlotPreferenceSchema>;

export const CreateOfficialStudentSchema = z.object({
  realName: z.string().trim().max(32).default(''),
  englishName: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{1,24}$/, 'English name must be 1-24 letters'),
  surnameInitial: z
    .string()
    .trim()
    .regex(/^[A-Za-z]$/, 'Surname initial must be 1 letter')
    .transform((v) => v.toUpperCase()),
  nicknameSuffix: z
    .string()
    .trim()
    .regex(/^[a-z]{0,2}$/, 'Suffix must be 0-2 lowercase letters')
    .optional()
    .default(''),
  age: z.number().int().min(0).max(99).optional().default(0),
  gender: z.enum(['male', 'female', 'undisclosed']).optional().default('undisclosed'),
  birthDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Birth date must be YYYY-MM-DD')
    .nullable()
    .optional(),
  avatarKey: z.string().trim().max(255).nullable().optional(),
  contactInfo: z.string().trim().min(3, 'Contact info must be 3-64 characters').max(64),
  classinQrKey: z.string().trim().max(255).nullable().optional(),
  preferredCourseTypeIds: z.array(z.string().trim().min(1).max(32)).max(20).optional().default([]),
  preferredScheduleSlots: z.array(ScheduleSlotPreferenceSchema).max(28).optional().default([]),
});
export type CreateOfficialStudentInput = z.infer<typeof CreateOfficialStudentSchema>;

export const UpdateOfficialStudentSchema = z.object({
  realName: z.string().trim().max(32).optional(),
  age: z.number().int().min(0).max(99).optional(),
  gender: z.enum(['male', 'female', 'undisclosed']).optional(),
  birthDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Birth date must be YYYY-MM-DD')
    .nullable()
    .optional(),
  avatarKey: z.string().trim().max(255).nullable().optional(),
  contactInfo: z.string().trim().min(3, 'Contact info must be 3-64 characters').max(64).optional(),
  classinQrKey: z.string().trim().max(255).nullable().optional(),
  preferredCourseTypeIds: z.array(z.string().trim().min(1).max(32)).max(20).optional(),
});
export type UpdateOfficialStudentInput = z.infer<typeof UpdateOfficialStudentSchema>;

export const UpdateStaffStudentProfileSchema = z.object({
  contactInfo: z.string().trim().min(3, 'Contact info must be 3-64 characters').max(64).optional(),
  classinQrKey: z.string().trim().max(255).nullable().optional(),
  avatarKey: z.string().trim().max(255).nullable().optional(),
  realName: z.string().trim().max(32).optional(),
  age: z.number().int().min(0).max(99).optional(),
  gender: z.enum(['male', 'female', 'undisclosed']).optional(),
  preferredScheduleSlots: z.array(ScheduleSlotPreferenceSchema).max(28).optional(),
});
export type UpdateStaffStudentProfileInput = z.infer<typeof UpdateStaffStudentProfileSchema>;

export const UpdateStudentNicknameSchema = z.object({
  nickname: z
    .string()
    .trim()
    .regex(CANONICAL_NICKNAME_REGEX, 'Invalid canonical nickname format'),
});
export type UpdateStudentNicknameInput = z.infer<typeof UpdateStudentNicknameSchema>;

const TrialFullStudentSchema = CreateOfficialStudentSchema.omit({ contactInfo: true })
  .extend({
    contactInfo: z.string().trim().min(3, 'Contact info must be 3-64 characters').max(64).optional(),
    trialContact: z.string().trim().min(3, 'Contact info must be 3-64 characters').max(64).optional(),
  })
  .refine((data) => Boolean(data.contactInfo || data.trialContact), {
    message: 'Contact info is required',
    path: ['contactInfo'],
  });

const TrialQuickStudentSchema = z
  .object({
    mode: z.literal('quick'),
    canonicalNickname: z
      .string()
      .trim()
      .regex(CANONICAL_NICKNAME_REGEX, 'Invalid canonical nickname format'),
    contactInfo: z.string().trim().min(3, 'Contact info must be 3-64 characters').max(64).optional(),
    trialContact: z.string().trim().min(3, 'Contact info must be 3-64 characters').max(64).optional(),
    classinQrKey: z.string().trim().max(255).nullable().optional(),
  })
  .refine((data) => Boolean(data.contactInfo || data.trialContact), {
    message: 'Contact info is required',
    path: ['contactInfo'],
  });

export const CreateTrialStudentSchema = z.union([TrialFullStudentSchema, TrialQuickStudentSchema]);
export type CreateTrialStudentInput = z.infer<typeof CreateTrialStudentSchema>;

export const UpdateStudentNoteSchema = z.object({
  studentNote: z.string().max(3000, 'Student note cannot exceed 3000 characters'),
  noteVersion: z.number().int().positive(),
});
export type UpdateStudentNoteInput = z.infer<typeof UpdateStudentNoteSchema>;

export const UpdateSchedulePrefsSchema = z.object({
  preferredScheduleSlots: z.array(ScheduleSlotPreferenceSchema).max(28),
  schedulePrefVersion: z.number().int().positive(),
});
export type UpdateSchedulePrefsInput = z.infer<typeof UpdateSchedulePrefsSchema>;

export const ClaimByEmailSchema = z.object({
  email: z
    .string()
    .trim()
    .email('Invalid email format')
    .transform((v) => v.toLowerCase()),
});
export type ClaimByEmailInput = z.infer<typeof ClaimByEmailSchema>;

export const SelfClaimSchema = z.object({
  nickname: z
    .string()
    .trim()
    .regex(CANONICAL_NICKNAME_REGEX, 'Invalid canonical nickname format'),
  contactLast4: z.string().trim().length(4, 'Last 4 characters of contact are required'),
});
export type SelfClaimInput = z.infer<typeof SelfClaimSchema>;

export interface StudentBlockingAssetCounts {
  unscheduledLessons: number;
  scheduledLessons: number;
  renewalHolds: number;
  activeOrders: number;
  unsettledSettlements: number;
}

/**
 * Port implemented in dream-backend once M1C/M2A/M3A tables are wired.
 * Until then, FailClosedStudentAssetCheckStub blocks destructive lifecycle actions.
 */
export interface StudentAssetCheckPort {
  isReady(): boolean;
  getBlockingAssetCounts(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<StudentBlockingAssetCounts>;
  hasAnyHistory(studentProfileId: string, client?: PoolClient): Promise<boolean>;
}

/**
 * Fail-Closed transition stub: isReady() returns false and any asset query throws 503 GUARD_NOT_READY.
 */
export class FailClosedStudentAssetCheckStub implements StudentAssetCheckPort {
  isReady(): boolean {
    return false;
  }

  async getBlockingAssetCounts(
    _studentProfileId: string,
    _client?: PoolClient
  ): Promise<StudentBlockingAssetCounts> {
    throw new ApiError('Student asset guard is not ready', 503, 'GUARD_NOT_READY');
  }

  async hasAnyHistory(_studentProfileId: string, _client?: PoolClient): Promise<boolean> {
    throw new ApiError('Student asset guard is not ready', 503, 'GUARD_NOT_READY');
  }
}

/**
 * Port for propagating student archival or soft-deletion to downstream M1C class memberships.
 */
export interface StudentArchivePropagationPort {
  onStudentArchivedOrDeleted(
    studentProfileId: string,
    actorAccountId: string,
    client: PoolClient
  ): Promise<void>;
}

/**
 * No-op transition stub until M1C lands in Step 4.
 */
export class NoopStudentArchivePropagationStub implements StudentArchivePropagationPort {
  async onStudentArchivedOrDeleted(
    _studentProfileId: string,
    _actorAccountId: string,
    _client: PoolClient
  ): Promise<void> {
    // Intentionally no-op until M1C is implemented.
  }
}

export interface StaffAccountCheckResult {
  accountId: string | null;
  isForbiddenStaff: boolean;
  reason?: string;
  accountStatus?: ExternalAccountStatus;
}

/**
 * Port for Channel A (claim-by-email) to verify target email exists and is not an active/frozen staff/admin.
 */
export interface StaffAccountCheckPort {
  checkEmailForTrialClaim(email: string, client?: PoolClient): Promise<StaffAccountCheckResult>;
}

/**
 * Port for verifying whether a teacher currently has active scheduled/assigned access to a student.
 */
export interface TeacherStudentAccessPort {
  hasActiveStudentAccess(
    teacherAccountId: string,
    studentProfileId: string,
    client?: PoolClient
  ): Promise<boolean>;
}

export type StudentActorRole = 'parent' | 'monitor' | 'teacher' | 'admin';

export interface StudentActor {
  accountId: string;
  role: StudentActorRole;
  monitorProfileId?: string;
  teacherProfileId?: string;
}

export interface StudentStatusLogDto {
  id: string;
  studentProfileId: string;
  fromStatus: StudentProfileStatus | null;
  toStatus: StudentProfileStatus;
  archiveReasonType: StudentArchiveReasonType | null;
  triggerSource: string;
  actorAccountId: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  traceId: string | null;
  createdAt: string;
}

export interface ParentStudentDto {
  id: string;
  accountId: string | null;
  status: StudentProfileStatus;
  archiveReasonType: StudentArchiveReasonType | null;
  realName: string;
  englishName: string;
  surnameInitial: string;
  nicknameSuffix: string;
  age: number;
  nickname: string;
  gender: StudentGender;
  birthDate: string | null;
  avatarKey: string | null;
  contactInfo: string;
  classinQrKey: string | null;
  preferredCourseTypeIds: string[];
  preferredScheduleSlots: PreferredScheduleSlot[];
  studentNote: string;
  noteVersion: number;
  schedulePrefVersion: number;
  claimedAt: string | null;
  archivedAt: string | null;
  reactivatedAt: string | null;
  reactivateCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface MonitorStudentDto extends ParentStudentDto {
  trialOwnerMonitorId: string | null;
  trialContact: string | null;
  lastTrialTsSettledAt: string | null;
}

export interface TeacherStudentDto {
  id: string;
  status: StudentProfileStatus;
  englishName: string;
  surnameInitial: string;
  age: number;
  nickname: string;
  gender: StudentGender;
  avatarKey: string | null;
  preferredCourseTypeIds: string[];
  studentNote: string;
  noteVersion: number;
  completedCount: number;
  totalCount: number;
  createdAt: string;
  updatedAt: string;
}

export type StudentMonitorRelation = StudentMonitorAssociationRecord['relation'];

export interface StudentMonitorAssociationDto {
  monitorProfileId: string;
  displayName: string;
  relation: StudentMonitorRelation;
}

export interface AdminStudentDto extends MonitorStudentDto {
  monitorAssociations: StudentMonitorAssociationDto[];
}

export type RoleScopedStudentDto =
  | ParentStudentDto
  | MonitorStudentDto
  | TeacherStudentDto
  | AdminStudentDto;

export interface StudentDrawerDto {
  profile: RoleScopedStudentDto;
  statusLogs: StudentStatusLogDto[];
}

export function mapRecordToParentDto(record: StudentProfileRecord): ParentStudentDto {
  return {
    id: record.id,
    accountId: record.accountId,
    status: record.status,
    archiveReasonType: record.archiveReasonType,
    realName: record.realName,
    englishName: record.englishName,
    surnameInitial: record.surnameInitial,
    nicknameSuffix: record.nicknameSuffix,
    age: record.age,
    nickname: record.nickname,
    gender: record.gender,
    birthDate: record.birthDate,
    avatarKey: record.avatarKey,
    contactInfo: record.contactInfo,
    classinQrKey: record.classinQrKey,
    preferredCourseTypeIds: record.preferredCourseTypeIds,
    preferredScheduleSlots: record.preferredScheduleSlots,
    studentNote: record.studentNote,
    noteVersion: record.noteVersion,
    schedulePrefVersion: record.schedulePrefVersion,
    claimedAt: record.claimedAt ? record.claimedAt.toISOString() : null,
    archivedAt: record.archivedAt ? record.archivedAt.toISOString() : null,
    reactivatedAt: record.reactivatedAt ? record.reactivatedAt.toISOString() : null,
    reactivateCount: record.reactivateCount,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function mapRecordToMonitorDto(record: StudentProfileRecord): MonitorStudentDto {
  return {
    ...mapRecordToParentDto(record),
    trialOwnerMonitorId: record.trialOwnerMonitorId,
    trialContact: record.trialContact,
    lastTrialTsSettledAt: record.lastTrialTsSettledAt
      ? record.lastTrialTsSettledAt.toISOString()
      : null,
  };
}

export interface TeacherStudentCycleStats {
  completedCount: number;
  totalCount: number;
}

export function mapRecordToTeacherDto(
  record: StudentProfileRecord,
  stats?: TeacherStudentCycleStats
): TeacherStudentDto {
  return {
    id: record.id,
    status: record.status,
    englishName: record.englishName,
    surnameInitial: record.surnameInitial,
    age: record.age,
    nickname: record.nickname,
    gender: record.gender,
    avatarKey: record.avatarKey,
    preferredCourseTypeIds: record.preferredCourseTypeIds,
    studentNote: record.studentNote,
    noteVersion: record.noteVersion,
    completedCount: stats?.completedCount ?? 0,
    totalCount: stats?.totalCount ?? 0,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function mapRecordToAdminDto(
  record: StudentProfileRecord,
  monitorAssociations: StudentMonitorAssociationDto[] = []
): AdminStudentDto {
  return {
    ...mapRecordToMonitorDto(record),
    monitorAssociations,
  };
}

export function mapStatusLogToDto(log: StudentProfileStatusLogRecord): StudentStatusLogDto {
  return {
    id: log.id,
    studentProfileId: log.studentProfileId,
    fromStatus: log.fromStatus,
    toStatus: log.toStatus,
    archiveReasonType: log.archiveReasonType,
    triggerSource: log.triggerSource,
    actorAccountId: log.actorAccountId,
    reason: log.reason,
    metadata: log.metadata,
    traceId: log.traceId,
    createdAt: log.createdAt.toISOString(),
  };
}

const PERIOD_TIME_RANGES: Record<SchedulePeriod, { startTime: string; endTime: string }> = {
  MORNING_06_11: { startTime: '06:00', endTime: '11:00' },
  NOON_10_15: { startTime: '10:00', endTime: '15:00' },
  AFTERNOON_14_19: { startTime: '14:00', endTime: '19:00' },
  EVENING_18_24: { startTime: '18:00', endTime: '24:00' },
};

export function mapScheduleSlotPreferencesToDb(
  slots: ScheduleSlotPreference[]
): PreferredScheduleSlot[] {
  return slots.map((slot) => ({
    weekday: slot.dayOfWeek,
    startTime: PERIOD_TIME_RANGES[slot.period].startTime,
    endTime: PERIOD_TIME_RANGES[slot.period].endTime,
  }));
}
