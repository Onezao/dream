/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import { z } from 'zod';
import type {
  MonitorProfileRecord,
  TeacherGalleryPhoto,
  TeacherProfileRecord,
  TeacherProfileStatus,
  TeacherProfileWithDetailsRecord,
} from '../../types/teacherProfile.types.js';
import type { SlotsByDayMap } from '../../db/TeacherWeeklyTemplateMapper.js';
import type { AuthAccountPort } from '../identity/identity.types.js';

export const TeacherGalleryPhotoSchema = z.object({
  key: z.string().trim().min(1, 'Photo key is required').max(255),
  sortOrder: z.number().int().min(0).optional(),
});

export const CreatePriceTierSchema = z.object({
  points: z
    .number()
    .int('Points must be an integer')
    .min(1, 'Points must be at least 1')
    .max(200, 'Points cannot exceed 200'),
  icon: z.string().trim().min(1, 'Icon is required').max(16),
  labelZh: z.string().trim().min(1, 'Chinese label is required').max(64),
  labelEn: z.string().trim().min(1, 'English label is required').max(64),
});
export type CreatePriceTierInput = z.infer<typeof CreatePriceTierSchema>;

export const UpdatePriceTierStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'DISABLED']),
});
export type UpdatePriceTierStatusInput = z.infer<typeof UpdatePriceTierStatusSchema>;

export const LookupStaffAccountByEmailSchema = z.object({
  email: z.string().trim().email('Invalid email format').transform((v) => v.toLowerCase()),
});
export type LookupStaffAccountByEmailInput = z.infer<typeof LookupStaffAccountByEmailSchema>;

export type StaffAccountLookupEligibility =
  | 'ELIGIBLE'
  | 'ALREADY_ACTIVE_MONITOR'
  | 'HANDOVER_FROZEN'
  | 'ALREADY_BOUND_TEACHER'
  | 'ELIGIBLE_REHIRE'
  | 'ACCOUNT_BANNED'
  | 'NOT_FOUND';

export interface StaffAccountLookupResult {
  found: boolean;
  eligibility: StaffAccountLookupEligibility;
  accountId?: string;
  emailMasked?: string;
  displayName?: string;
  existingProfileId?: string;
}

export const CreateTeacherSchema = z
  .object({
    accountId: z.string().trim().min(1).max(12).nullable().optional(),
    accountEmail: z
      .string()
      .trim()
      .email('Invalid email format')
      .transform((v) => v.toLowerCase())
      .optional(),
    displayName: z.string().trim().min(1, 'Display name is required').max(64),
    monitorProfileId: z.string().trim().min(1).max(12).optional(),
    nationalityTimezone: z.string().trim().min(1).max(64).optional().default('UTC'),
    currentPriceTierId: z.string().trim().min(1).max(12).nullable().optional(),
    introZh: z.string().trim().max(2000).optional().default(''),
    introEn: z.string().trim().max(2000).optional().default(''),
    photoKey: z.string().trim().max(255).nullable().optional(),
    avatarCropKey: z.string().trim().max(255).nullable().optional(),
    avatarCropSourceKey: z.string().trim().max(255).nullable().optional(),
    galleryPhotos: z.array(TeacherGalleryPhotoSchema).max(6).optional().default([]),
    videoKey: z.string().trim().max(255).nullable().optional(),
    classinQrKey: z.string().trim().max(255).nullable().optional(),
  })
  .refine((v) => Boolean(v.accountId) || Boolean(v.accountEmail), {
    message: 'Either accountEmail or accountId is required',
    path: ['accountEmail'],
  });
export type CreateTeacherInput = z.infer<typeof CreateTeacherSchema>;

export const CreateMonitorTeacherSchema = z.object({
  displayName: z.string().trim().min(1, 'Display name is required').max(64),
  nationalityTimezone: z.string().trim().min(1).max(64).optional().default('UTC+8'),
  currentPriceTierId: z.string().trim().min(1, 'Price tier ID is required').max(12),
  introZh: z.string().trim().max(2000).optional().default(''),
  introEn: z.string().trim().max(2000).optional().default(''),
  photoKey: z.string().trim().max(255).nullable().optional(),
  avatarCropKey: z.string().trim().max(255).nullable().optional(),
  avatarCropSourceKey: z.string().trim().max(255).nullable().optional(),
  galleryPhotos: z.array(TeacherGalleryPhotoSchema).max(6).optional().default([]),
  videoKey: z.string().trim().max(255).nullable().optional(),
  classinQrKey: z.string().trim().max(255).nullable().optional(),
});
export type CreateMonitorTeacherInput = z.infer<typeof CreateMonitorTeacherSchema>;

export const UpdateTeacherProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(64).optional(),
  monitorProfileId: z.string().trim().min(1).max(12).optional(),
  nationalityTimezone: z.string().trim().min(1).max(64).optional(),
  currentPriceTierId: z.string().trim().min(1).max(12).optional(),
  introZh: z.string().trim().max(2000).optional(),
  introEn: z.string().trim().max(2000).optional(),
  photoKey: z.string().trim().max(255).nullable().optional(),
  avatarCropKey: z.string().trim().max(255).nullable().optional(),
  avatarCropSourceKey: z.string().trim().max(255).nullable().optional(),
  galleryPhotos: z.array(TeacherGalleryPhotoSchema).max(6).optional(),
  videoKey: z.string().trim().max(255).nullable().optional(),
  introVideoKey: z.string().trim().max(255).nullable().optional(),
  classinQrKey: z.string().trim().max(255).nullable().optional(),
});
export type UpdateTeacherProfileInput = z.infer<typeof UpdateTeacherProfileSchema>;

export const UpdateTeacherPricingSchema = z.object({
  priceTierId: z.string().trim().min(1, 'Price tier ID is required').max(12),
  mode: z.enum(['IMMEDIATE', 'NEXT_CYCLE']).optional().default('IMMEDIATE'),
  reason: z.string().trim().max(500).optional(),
});
export type UpdateTeacherPricingInput = z.infer<typeof UpdateTeacherPricingSchema>;

/**
 * Admin account binding input. Exactly one of `accountId` or `email` must be supplied.
 * Emails are trimmed and lower-cased before account lookup.
 */
export const BindTeacherAccountSchema = z
  .object({
    accountId: z.string().trim().min(1, 'Account ID is required').max(12).optional(),
    email: z
      .string()
      .trim()
      .email('Invalid email format')
      .transform((v) => v.toLowerCase())
      .optional(),
  })
  .refine((v) => Boolean(v.accountId) !== Boolean(v.email), {
    message: 'Exactly one of accountId or email is required',
  });
export type BindTeacherAccountInput = z.infer<typeof BindTeacherAccountSchema>;

const TimeSlotStringSchema = z
  .string()
  .trim()
  .regex(
    /^(0[6-9]|1[0-9]|2[0-3]):(00|30)$/,
    'Time slot must be in HH:mm format between 06:00 and 23:30 in 30-minute increments'
  );

export const SlotsByDaySchema = z.object({
  '1': z.array(TimeSlotStringSchema).max(36),
  '2': z.array(TimeSlotStringSchema).max(36),
  '3': z.array(TimeSlotStringSchema).max(36),
  '4': z.array(TimeSlotStringSchema).max(36),
  '5': z.array(TimeSlotStringSchema).max(36),
  '6': z.array(TimeSlotStringSchema).max(36),
  '7': z.array(TimeSlotStringSchema).max(36),
});

export const UpdateTeacherWeeklyTemplateSchema = z.object({
  slotsByDay: SlotsByDaySchema,
  expectedVersion: z.number().int().min(0),
  confirmConflicts: z.boolean().optional().default(false),
});
export type UpdateTeacherWeeklyTemplateInput = z.infer<typeof UpdateTeacherWeeklyTemplateSchema>;

export const TeacherResignationSchema = z.object({
  resignationDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Resignation date must be YYYY-MM-DD'),
  reason: z.string().trim().max(500).optional(),
});
export type TeacherResignationInput = z.infer<typeof TeacherResignationSchema>;

export const AppointMonitorSchema = z
  .object({
    accountEmail: z
      .string()
      .trim()
      .email('Invalid email format')
      .transform((v) => v.toLowerCase())
      .optional(),
    accountId: z.string().trim().min(1, 'Account ID is required').max(12).optional(),
    displayName: z.string().trim().min(1, 'Display name is required').max(64),
    phone: z.string().trim().max(32).nullable().optional(),
    wechatQrKey: z.string().trim().max(255).nullable().optional(),
  })
  .refine((v) => Boolean(v.accountEmail || v.accountId), {
    message: 'Either accountEmail or accountId is required',
  });
export type AppointMonitorInput = z.infer<typeof AppointMonitorSchema>;

export const UpdateMonitorProfileSchema = z.object({
  displayName: z.string().trim().min(1, 'Display name is required').max(64),
  phone: z.string().trim().max(32).nullable().optional(),
  wechatQrKey: z.string().trim().max(255).nullable().optional(),
});
export type UpdateMonitorProfileInput = z.infer<typeof UpdateMonitorProfileSchema>;

export const MonitorResignBodySchema = z.object({
  reason: z.string().trim().max(500).optional(),
});
export type MonitorResignBodyInput = z.infer<typeof MonitorResignBodySchema>;

export const MonitorHandoverSchema = z.object({
  fromMonitorId: z.string().trim().min(1, 'Source monitor ID is required').max(12),
  toMonitorId: z.string().trim().min(1, 'Target monitor ID is required').max(12),
  reason: z.string().trim().min(1, 'Handover reason is required').max(500),
});
export type MonitorHandoverInput = z.infer<typeof MonitorHandoverSchema>;

export const MonitorHandoverCancelSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});
export type MonitorHandoverCancelInput = z.infer<typeof MonitorHandoverCancelSchema>;

/**
 * Port to check whether a price tier is currently referenced by any teacher or order.
 */
export interface PriceTierUsageCheckPort {
  isReady(): boolean;
  isPriceTierUsed(tierId: string, client?: PoolClient): Promise<boolean>;
}

/**
 * Fail-Closed transition stub: blocks destructive price tier deletion until downstream guards are wired.
 */
export class FailClosedPriceTierUsageCheckStub implements PriceTierUsageCheckPort {
  isReady(): boolean {
    return false;
  }

  async isPriceTierUsed(_tierId: string, _client?: PoolClient): Promise<boolean> {
    throw new ApiError('Price tier usage guard is not ready', 503, 'GUARD_NOT_READY');
  }
}

/**
 * Port to check whether a teacher or monitor has blocking active classes/settlements before resignation.
 */
export interface StaffLifecycleGuardPort {
  isReady(): boolean;
  hasBlockingAssetsForTeacherResign(
    teacherId: string,
    client?: PoolClient,
    effectiveResignationDate?: string
  ): Promise<boolean>;
  hasBlockingAssetsForMonitorResign(monitorId: string, client?: PoolClient): Promise<boolean>;
  hasAnyBusinessRecordsForTeacherDelete(teacherId: string, client?: PoolClient): Promise<boolean>;
}

/**
 * Fail-Closed transition stub: blocks staff resignation until M2/M3/M4 guards are wired.
 */
export class FailClosedStaffLifecycleGuardStub implements StaffLifecycleGuardPort {
  isReady(): boolean {
    return false;
  }

  async hasBlockingAssetsForTeacherResign(
    _teacherId: string,
    _client?: PoolClient,
    _effectiveResignationDate?: string
  ): Promise<boolean> {
    throw new ApiError('Staff lifecycle guard is not ready', 503, 'GUARD_NOT_READY');
  }

  async hasBlockingAssetsForMonitorResign(
    _monitorId: string,
    _client?: PoolClient
  ): Promise<boolean> {
    throw new ApiError('Staff lifecycle guard is not ready', 503, 'GUARD_NOT_READY');
  }

  async hasAnyBusinessRecordsForTeacherDelete(
    _teacherId: string,
    _client?: PoolClient
  ): Promise<boolean> {
    throw new ApiError('Staff lifecycle guard is not ready', 503, 'GUARD_NOT_READY');
  }
}

/**
 * Query port for downstream modules (e.g. M2A/M3A) to read current teacher pricing points.
 */
export interface TeacherPricingQueryPort {
  getCurrentPricePoints(teacherId: string, client?: PoolClient): Promise<number | null>;
  getBatchPricePoints(
    teacherIds: string[],
    client?: PoolClient
  ): Promise<Map<string, number | null>>;
}

/**
 * Query port for downstream modules (e.g. M2A) to read a teacher's effective
 * price tier on a target UTC+8 date (YYYY-MM-DD).
 */
export interface TeacherEffectivePricingPort {
  getEffectiveTierOnDate(
    teacherId: string,
    targetDateUtc8: string,
    client?: PoolClient
  ): Promise<{ priceTierId: string | null; pricePoints: number | null }>;
}

/**
 * Query port for downstream modules (e.g. M3A) to read a teacher's weekly availability template.
 */
export interface TeacherAvailabilityQueryPort {
  getWeeklyTemplate(teacherId: string, client?: PoolClient): Promise<SlotsByDayMap>;
}

/**
 * Optional post-transaction callback port to invalidate cached role/session state for staff accounts.
 */
export interface StaffRoleInvalidationPort {
  invalidateAccounts(accountIds: string[]): Promise<void>;
}

export interface TeacherWeeklyTemplateDto {
  id: string;
  teacherProfileId: string;
  slotsByDay: SlotsByDayMap;
  version: number;
  updatedBy: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  teacherDisplayName?: string;
  teacherStatus?: TeacherProfileStatus;
  resignationDate?: string | null;
}

export interface PendingTeacherPriceScheduleSummary {
  id: string;
  toPriceTierId: string;
  toPriceTierPoints: number | null;
  toPriceTierIcon?: string | null;
  toPriceTierLabelZh: string | null;
  toPriceTierLabelEn: string | null;
  effectiveDate: string;
}

export interface TeacherSelfMonitorInfo {
  id: string;
  displayName: string;
  wechatQrKey: string | null;
}

export interface TeacherSelfProfileDto extends TeacherProfileWithDetailsRecord {
  photoUrl?: string | null;
  videoUrl?: string | null;
  pendingPriceSchedule?: PendingTeacherPriceScheduleSummary | null;
  monitor: TeacherSelfMonitorInfo | null;
}

/**
 * Staff management list projection for teachers (admin/monitor views).
 * `emailMasked` is aggregated via AuthAccountPort.findByIds.
 * `emailPlaintext` is populated only when the caller requests it with `includePlaintextEmail=true`;
 * otherwise it is always `null`.
 */
export interface StaffTeacherListItemDto extends TeacherProfileWithDetailsRecord {
  emailMasked: string | null;
  emailPlaintext: string | null;
  photoUrl?: string | null;
  pendingPriceSchedule?: PendingTeacherPriceScheduleSummary | null;
}

/**
 * Monitor-view teacher list projection (targeted monitor query, no admin-only joins).
 */
export interface MonitorTeacherListItemDto extends TeacherProfileRecord {
  emailMasked: string | null;
  photoUrl?: string | null;
}

/**
 * Staff management list projection for monitors (admin view).
 * `emailMasked` is aggregated via AuthAccountPort.findByIds.
 * `emailPlaintext` is populated only when the caller requests it with `includePlaintextEmail=true`;
 * otherwise it is always `null`.
 */
export interface MonitorListItemDto extends MonitorProfileRecord {
  emailMasked: string | null;
  emailPlaintext: string | null;
}

export interface PublicTeacherCardDto {
  id: string;
  status: TeacherProfileStatus;
  displayName: string;
  nationalityTimezone: string;
  currentPriceTierId: string | null;
  priceTierPoints: number | null;
  priceTierIcon: string | null;
  priceTierLabelZh: string | null;
  priceTierLabelEn: string | null;
  introZh: string;
  introEn: string;
  photoKey: string | null;
  photoUrl?: string | null;
  avatarCropKey: string | null;
  galleryPhotos: TeacherGalleryPhoto[];
  videoKey: string | null;
  hasClassinQr: boolean;
  monitorDisplayName: string | null;
  resignationDate: string | null;
}

export function mapRecordToPublicTeacherCardDto(
  record: TeacherProfileWithDetailsRecord
): PublicTeacherCardDto {
  return {
    id: record.id,
    status: record.status,
    displayName: record.displayName,
    nationalityTimezone: record.nationalityTimezone,
    currentPriceTierId: record.currentPriceTierId,
    priceTierPoints: record.priceTierPoints,
    priceTierIcon: record.priceTierIcon ?? null,
    priceTierLabelZh: record.priceTierLabelZh,
    priceTierLabelEn: record.priceTierLabelEn,
    introZh: record.introZh,
    introEn: record.introEn,
    photoKey: record.photoKey,
    avatarCropKey: record.avatarCropKey,
    galleryPhotos: record.galleryPhotos,
    videoKey: record.videoKey,
    hasClassinQr: Boolean(record.classinQrKey),
    monitorDisplayName: record.monitorDisplayName,
    resignationDate: record.resignationDate,
  };
}

/**
 * Parses either a raw email string or `{ email }` payload via LookupStaffAccountByEmailSchema.
 */
export function parseEmailLookupInput(rawInput: unknown): string {
  const normalizedInput = typeof rawInput === 'string' ? { email: rawInput } : rawInput;
  const parsed = LookupStaffAccountByEmailSchema.safeParse(normalizedInput);
  if (!parsed.success) {
    throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
  }
  return parsed.data.email;
}

/**
 * Resolves an active M0A accountId from an email address via AuthAccountPort.
 */
export async function resolveActiveAccountIdByEmail(
  accountLookupPort: AuthAccountPort | undefined,
  email: string
): Promise<string> {
  if (!accountLookupPort) {
    throw new ApiError('Account lookup port is not ready', 503, 'GUARD_NOT_READY');
  }
  const account = await accountLookupPort.findByEmail(email);
  if (!account || account.accountStatus === 'DEACTIVATED') {
    throw new ApiError('Account not found for the specified email', 404, 'ACCOUNT_NOT_FOUND');
  }
  if (account.accountStatus !== 'ACTIVE') {
    throw new ApiError('Target account is not active', 400, 'ACCOUNT_BANNED');
  }
  return account.id;
}
