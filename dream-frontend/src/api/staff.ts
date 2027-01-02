/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { normalizeEmail, request, type ApiResponse } from './auth';
import { getPresignedUploadUrl, uploadFileToPresignedUrl, type FileBizType } from './file';
import {
  compressImageToWebpMaxWidth,
  MAX_GALLERY_WEBP_BYTES,
  TEACHER_PHOTO_MAX_WIDTH_PX,
} from '../utils/avatarCrop';

export type PriceTierStatus = 'ACTIVE' | 'DISABLED';
export type TeacherProfileStatus =
  | 'PENDING_BIND'
  | 'ACTIVE'
  | 'ON_LEAVE'
  | 'RESIGNING'
  | 'RESIGNED';
export type MonitorProfileStatus = 'ACTIVE' | 'HANDOVER_FROZEN' | 'RESIGNED';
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

export interface TeacherGalleryPhotoDto {
  key: string;
  sortOrder?: number;
  url?: string;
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

export interface PriceTierDto {
  id: string;
  points: number;
  icon: string;
  labelZh: string;
  labelEn: string;
  status: PriceTierStatus;
  createdAt: string;
  updatedAt: string;
}

export interface PublicTeacherCardDto {
  id: string;
  status: TeacherProfileStatus;
  displayName: string;
  nationalityTimezone: string;
  currentPriceTierId: string | null;
  priceTierPoints: number | null;
  priceTierIcon?: string | null;
  priceTierLabelZh: string | null;
  priceTierLabelEn: string | null;
  introZh: string;
  introEn: string;
  photoKey: string | null;
  photoUrl?: string | null;
  avatarCropKey: string | null;
  galleryPhotos: TeacherGalleryPhotoDto[];
  videoKey: string | null;
  videoUrl?: string | null;
  hasClassinQr: boolean;
  monitorDisplayName: string | null;
  resignationDate: string | null;
}

export interface TeacherProfileDto {
  id: string;
  accountId: string | null;
  monitorProfileId: string | null;
  status: TeacherProfileStatus;
  displayName: string;
  nationalityTimezone: string;
  currentPriceTierId: string | null;
  introZh: string;
  introEn: string;
  photoKey: string | null;
  photoUrl?: string | null;
  avatarCropKey: string | null;
  avatarCropSourceKey: string | null;
  galleryPhotos: TeacherGalleryPhotoDto[];
  videoKey: string | null;
  videoUrl?: string | null;
  classinQrKey: string | null;
  resignationDate: string | null;
  emailMasked?: string | null;
  emailPlaintext?: string | null;
  monitorDisplayName?: string | null;
  priceTierPoints?: number | null;
  priceTierIcon?: string | null;
  priceTierLabelZh?: string | null;
  priceTierLabelEn?: string | null;
  pendingPriceSchedule?: PendingTeacherPriceScheduleSummary | null;
  createdAt: string;
  updatedAt: string;
}

export interface TeacherSelfMonitorInfo {
  id: string;
  displayName: string;
  wechatQrKey: string | null;
}

export interface TeacherSelfProfileDto extends TeacherProfileDto {
  videoUrl?: string | null;
  monitor: TeacherSelfMonitorInfo | null;
}

export interface TeacherPriceScheduleDto {
  id: string;
  teacherProfileId: string;
  fromPriceTierId: string;
  toPriceTierId: string;
  effectiveDate: string;
  status: 'PENDING' | 'APPLIED' | 'CANCELLED_BY_IMMEDIATE' | 'CANCELLED_BY_RESIGNATION';
  createdAt: string;
}

export type SlotsByDayMap = {
  '1': string[];
  '2': string[];
  '3': string[];
  '4': string[];
  '5': string[];
  '6': string[];
  '7': string[];
};

export interface TeacherWeeklyTemplateDto {
  id: string;
  teacherProfileId: string;
  slotsByDay: SlotsByDayMap;
  version: number;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  teacherDisplayName?: string;
  teacherStatus?: TeacherProfileStatus;
  resignationDate?: string | null;
}

export interface MonitorProfileDto {
  id: string;
  accountId: string;
  status: MonitorProfileStatus;
  isPlatformDirect?: boolean;
  displayName: string;
  emailMasked?: string | null;
  emailPlaintext?: string | null;
  phone: string | null;
  wechatQrKey: string | null;
  handoverFrozenAt: string | null;
  handoverExpiresAt: string | null;
  appointedBy: string;
  appointedAt: string;
  resignedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MonitorHandoverResultDto {
  fromMonitor: MonitorProfileDto;
  toMonitor: MonitorProfileDto;
  reassignedTeacherCount: number;
  reassignedTrialStudentCount: number;
}

export interface CreatePriceTierPayload {
  points: number;
  icon: string;
  labelZh: string;
  labelEn: string;
}

export interface CreateTeacherPayload {
  accountEmail?: string;
  displayName: string;
  monitorProfileId?: string;
  nationalityTimezone?: string;
  currentPriceTierId?: string | null;
  introZh?: string;
  introEn?: string;
  photoKey?: string | null;
  galleryPhotos?: TeacherGalleryPhotoDto[];
  videoKey?: string | null;
  classinQrKey?: string | null;
}

export interface CreateMonitorTeacherPayload {
  displayName: string;
  nationalityTimezone: string;
  currentPriceTierId: string;
  introZh?: string;
  introEn?: string;
  photoKey?: string | null;
  avatarCropKey?: string | null;
  avatarCropSourceKey?: string | null;
  galleryPhotos?: TeacherGalleryPhotoDto[];
  videoKey?: string | null;
  classinQrKey?: string | null;
}

export interface UpdateTeacherPayload {
  displayName?: string;
  monitorProfileId?: string;
  nationalityTimezone?: string;
  currentPriceTierId?: string;
  introZh?: string;
  introEn?: string;
  photoKey?: string | null;
  galleryPhotos?: TeacherGalleryPhotoDto[];
  videoKey?: string | null;
  classinQrKey?: string | null;
}

export interface AppointMonitorPayload {
  accountEmail: string;
  displayName: string;
  phone?: string | null;
  wechatQrKey?: string | null;
}

export interface UpdateMonitorProfilePayload {
  displayName: string;
  phone?: string | null;
  wechatQrKey?: string | null;
}

function unwrapData<T>(res: ApiResponse<T>): T {
  if (res.data === undefined) {
    throw new Error('Unexpected empty API response');
  }
  return res.data;
}

const API_PREFIX = '/api/dream/v1';

// ==========================================
// Public / Authenticated Teacher Directory
// ==========================================

export async function getPublicTeachers(priceTierId?: string): Promise<PublicTeacherCardDto[]> {
  const query = priceTierId ? `?priceTierId=${encodeURIComponent(priceTierId)}` : '';
  const res = await request<ApiResponse<PublicTeacherCardDto[]>>(
    `${API_PREFIX}/teachers/public${query}`
  );
  return unwrapData(res);
}

export async function getTeacherClassinQrKey(teacherId: string): Promise<{ key: string }> {
  const res = await request<ApiResponse<{ key: string }>>(
    `${API_PREFIX}/teachers/${encodeURIComponent(teacherId)}/classin-qr-key`
  );
  return unwrapData(res);
}

// ==========================================
// Admin Price Tiers
// ==========================================

export async function listAdminPriceTiers(): Promise<PriceTierDto[]> {
  const res = await request<ApiResponse<PriceTierDto[]>>(`${API_PREFIX}/admin/price-tiers`);
  return unwrapData(res);
}

export async function createAdminPriceTier(payload: CreatePriceTierPayload): Promise<PriceTierDto> {
  const res = await request<ApiResponse<PriceTierDto>>(`${API_PREFIX}/admin/price-tiers`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return unwrapData(res);
}

export async function toggleAdminPriceTierStatus(
  id: string,
  status: PriceTierStatus
): Promise<PriceTierDto> {
  const res = await request<ApiResponse<PriceTierDto>>(
    `${API_PREFIX}/admin/price-tiers/${id}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }
  );
  return unwrapData(res);
}

export async function deleteAdminPriceTier(id: string): Promise<void> {
  await request<ApiResponse<{ deleted: boolean }>>(`${API_PREFIX}/admin/price-tiers/${id}`, {
    method: 'DELETE',
  });
}

// ==========================================
// Admin & Monitor Teacher Management
// ==========================================

export async function listAdminTeachers(): Promise<TeacherProfileDto[]> {
  const res = await request<ApiResponse<TeacherProfileDto[]>>(`${API_PREFIX}/admin/teachers`);
  return unwrapData(res);
}

export async function getAdminTeacherById(id: string): Promise<TeacherProfileDto> {
  const res = await request<ApiResponse<TeacherProfileDto>>(
    `${API_PREFIX}/admin/teachers/${encodeURIComponent(id)}`
  );
  return unwrapData(res);
}

export async function lookupTeacherAccountByEmail(
  email: string
): Promise<StaffAccountLookupResult> {
  const res = await request<ApiResponse<StaffAccountLookupResult>>(
    `${API_PREFIX}/admin/teachers/lookup`,
    {
      method: 'POST',
      body: JSON.stringify({ email: normalizeEmail(email) }),
    }
  );
  return unwrapData(res);
}

export async function createAdminTeacher(
  payload: CreateTeacherPayload
): Promise<TeacherProfileDto> {
  const res = await request<ApiResponse<TeacherProfileDto>>(`${API_PREFIX}/admin/teachers`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return unwrapData(res);
}

export async function updateAdminTeacher(
  id: string,
  payload: UpdateTeacherPayload
): Promise<TeacherProfileDto> {
  const res = await request<ApiResponse<TeacherProfileDto>>(`${API_PREFIX}/admin/teachers/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return unwrapData(res);
}

export async function updateTeacherImmediatePrice(
  id: string,
  priceTierId: string,
  reason?: string
): Promise<TeacherProfileDto> {
  const res = await request<ApiResponse<TeacherProfileDto>>(
    `${API_PREFIX}/admin/teachers/${id}/price/immediate`,
    {
      method: 'PUT',
      body: JSON.stringify({ priceTierId, reason }),
    }
  );
  return unwrapData(res);
}

export async function scheduleTeacherPrice(
  id: string,
  priceTierId: string,
  reason?: string,
  confirmOverwrite?: boolean
): Promise<TeacherPriceScheduleDto> {
  const payload: { priceTierId: string; reason?: string; confirmOverwrite?: boolean } = {
    priceTierId,
    reason,
  };
  if (confirmOverwrite !== undefined) {
    payload.confirmOverwrite = confirmOverwrite;
  }
  const res = await request<ApiResponse<TeacherPriceScheduleDto>>(
    `${API_PREFIX}/admin/teachers/${id}/price/schedule`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return unwrapData(res);
}

export async function resignAdminTeacher(
  id: string,
  resignationDate: string,
  reason?: string
): Promise<TeacherProfileDto> {
  const res = await request<ApiResponse<TeacherProfileDto>>(
    `${API_PREFIX}/admin/teachers/${id}/resign`,
    {
      method: 'POST',
      body: JSON.stringify({ resignationDate, reason }),
    }
  );
  return unwrapData(res);
}

export async function listPriceTierCatalog(): Promise<PriceTierDto[]> {
  const res = await request<ApiResponse<PriceTierDto[]>>(`${API_PREFIX}/price-tiers/catalog`);
  return unwrapData(res);
}

export async function listMonitorPriceTiers(): Promise<PriceTierDto[]> {
  const res = await request<ApiResponse<PriceTierDto[]>>(`${API_PREFIX}/monitor/price-tiers`);
  return unwrapData(res);
}

/**
 * Resolve selectable price tiers using the read-only catalog endpoint permitted for admin/monitor/parent.
 */
export async function listStaffPriceTiers(roleFlags: {
  isAdmin: boolean;
  isMonitor: boolean;
}): Promise<PriceTierDto[]> {
  if (roleFlags.isAdmin || roleFlags.isMonitor) {
    return listPriceTierCatalog();
  }
  return [];
}

export async function listMonitorTeachers(): Promise<TeacherProfileDto[]> {
  const res = await request<ApiResponse<TeacherProfileDto[]>>(`${API_PREFIX}/monitor/teachers`);
  return unwrapData(res);
}

export async function getMonitorTeacherById(id: string): Promise<TeacherProfileDto> {
  const res = await request<ApiResponse<TeacherProfileDto>>(
    `${API_PREFIX}/monitor/teachers/${encodeURIComponent(id)}`
  );
  return unwrapData(res);
}

export async function createMonitorTeacher(
  payload: CreateMonitorTeacherPayload
): Promise<TeacherProfileDto> {
  const res = await request<ApiResponse<TeacherProfileDto>>(`${API_PREFIX}/monitor/teachers`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return unwrapData(res);
}

export async function updateMonitorTeacher(
  id: string,
  payload: UpdateTeacherPayload
): Promise<TeacherProfileDto> {
  const res = await request<ApiResponse<TeacherProfileDto>>(
    `${API_PREFIX}/monitor/teachers/${id}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
  return unwrapData(res);
}

export async function getMonitorTeacherWeeklyTemplate(
  id: string
): Promise<TeacherWeeklyTemplateDto> {
  const res = await request<ApiResponse<TeacherWeeklyTemplateDto>>(
    `${API_PREFIX}/monitor/teachers/${id}/weekly-template`
  );
  return unwrapData(res);
}

export async function updateMonitorTeacherWeeklyTemplate(
  id: string,
  slotsByDay: SlotsByDayMap,
  expectedVersion: number,
  confirmConflicts?: boolean
): Promise<TeacherWeeklyTemplateDto> {
  const res = await request<ApiResponse<TeacherWeeklyTemplateDto>>(
    `${API_PREFIX}/monitor/teachers/${id}/weekly-template`,
    {
      method: 'PUT',
      body: JSON.stringify({
        slotsByDay,
        expectedVersion,
        ...(confirmConflicts ? { confirmConflicts: true } : {}),
      }),
    }
  );
  return unwrapData(res);
}

export async function getMyTeacherProfile(): Promise<TeacherSelfProfileDto> {
  const res = await request<ApiResponse<TeacherSelfProfileDto>>(`${API_PREFIX}/teacher/me/profile`);
  return unwrapData(res);
}

export async function getMyWeeklyTemplate(): Promise<TeacherWeeklyTemplateDto> {
  const res = await request<ApiResponse<TeacherWeeklyTemplateDto>>(
    `${API_PREFIX}/teacher/me/weekly-template`
  );
  return unwrapData(res);
}

export async function updateMyWeeklyTemplate(
  slotsByDay: SlotsByDayMap,
  expectedVersion: number,
  confirmConflicts?: boolean
): Promise<TeacherWeeklyTemplateDto> {
  const res = await request<ApiResponse<TeacherWeeklyTemplateDto>>(
    `${API_PREFIX}/teacher/me/weekly-template`,
    {
      method: 'PUT',
      body: JSON.stringify({
        slotsByDay,
        expectedVersion,
        ...(confirmConflicts ? { confirmConflicts: true } : {}),
      }),
    }
  );
  return unwrapData(res);
}

export async function getAdminTeacherWeeklyTemplate(
  id: string
): Promise<TeacherWeeklyTemplateDto> {
  const res = await request<ApiResponse<TeacherWeeklyTemplateDto>>(
    `${API_PREFIX}/admin/teachers/${id}/weekly-template`
  );
  return unwrapData(res);
}

export async function updateAdminTeacherWeeklyTemplate(
  id: string,
  slotsByDay: SlotsByDayMap,
  expectedVersion: number,
  confirmConflicts?: boolean
): Promise<TeacherWeeklyTemplateDto> {
  const res = await request<ApiResponse<TeacherWeeklyTemplateDto>>(
    `${API_PREFIX}/admin/teachers/${id}/weekly-template`,
    {
      method: 'PUT',
      body: JSON.stringify({
        slotsByDay,
        expectedVersion,
        ...(confirmConflicts ? { confirmConflicts: true } : {}),
      }),
    }
  );
  return unwrapData(res);
}

// ==========================================
// Monitor Governance
// ==========================================

export async function listAdminMonitors(): Promise<MonitorProfileDto[]> {
  const res = await request<ApiResponse<MonitorProfileDto[]>>(`${API_PREFIX}/admin/monitors`);
  return unwrapData(res);
}

export async function lookupMonitorAccountByEmail(
  email: string
): Promise<StaffAccountLookupResult> {
  const res = await request<ApiResponse<StaffAccountLookupResult>>(
    `${API_PREFIX}/admin/monitors/lookup`,
    {
      method: 'POST',
      body: JSON.stringify({ email: normalizeEmail(email) }),
    }
  );
  return unwrapData(res);
}

export async function appointMonitor(payload: AppointMonitorPayload): Promise<MonitorProfileDto> {
  const res = await request<ApiResponse<MonitorProfileDto>>(
    `${API_PREFIX}/admin/monitors/appoint`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return unwrapData(res);
}

export async function updateMonitorProfile(
  id: string,
  payload: UpdateMonitorProfilePayload
): Promise<MonitorProfileDto> {
  const res = await request<ApiResponse<MonitorProfileDto>>(
    `${API_PREFIX}/admin/monitors/${id}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
  return unwrapData(res);
}

export async function handoverMonitor(
  fromMonitorId: string,
  toMonitorId: string,
  reason: string
): Promise<MonitorHandoverResultDto> {
  const res = await request<ApiResponse<MonitorHandoverResultDto>>(
    `${API_PREFIX}/admin/monitors/${fromMonitorId}/handover`,
    {
      method: 'POST',
      body: JSON.stringify({ toMonitorId, reason }),
    }
  );
  return unwrapData(res);
}

export async function resignMonitor(id: string): Promise<MonitorProfileDto> {
  const res = await request<ApiResponse<MonitorProfileDto>>(
    `${API_PREFIX}/admin/monitors/${id}/resign`,
    {
      method: 'POST',
    }
  );
  return unwrapData(res);
}

export async function updateMyMonitorQr(wechatQrKey: string | null): Promise<MonitorProfileDto> {
  const res = await request<ApiResponse<MonitorProfileDto>>(`${API_PREFIX}/monitor/me/qr`, {
    method: 'PATCH',
    body: JSON.stringify({ wechatQrKey }),
  });
  return unwrapData(res);
}

// ==========================================
// 768px Proportional WebP Upload Helper
// ==========================================

/**
 * Compresses any original image proportionally to max 768px WebP (<= 1MB) without upfront size rejection,
 * requests a presigned URL for the given bizType (default `teacher_photo`), and uploads directly to S3.
 */
export async function uploadProportionalWebpAsset(
  file: Blob,
  bizType: FileBizType = 'teacher_photo',
  fileName = 'photo.webp'
): Promise<string> {
  const webpBlob = await compressImageToWebpMaxWidth(
    file,
    TEACHER_PHOTO_MAX_WIDTH_PX,
    MAX_GALLERY_WEBP_BYTES
  );
  const presigned = await getPresignedUploadUrl({
    bizType,
    contentType: 'image/webp',
    fileSizeBytes: webpBlob.size,
    fileName,
  });
  await uploadFileToPresignedUrl(presigned.uploadUrl, webpBlob, 'image/webp');
  return presigned.key;
}

// ==========================================
// Lossless Original Image Upload Helper (QR codes)
// ==========================================

export const ORIGINAL_IMAGE_MAX_BYTES = 1024 * 1024;

export const ORIGINAL_IMAGE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type OriginalImageContentType = (typeof ORIGINAL_IMAGE_CONTENT_TYPES)[number];

export type ImageUploadValidationErrorCode = 'INVALID_IMAGE_TYPE' | 'IMAGE_TOO_LARGE';

export class ImageUploadValidationError extends Error {
  readonly code: ImageUploadValidationErrorCode;

  constructor(code: ImageUploadValidationErrorCode, message: string) {
    super(message);
    this.name = 'ImageUploadValidationError';
    this.code = code;
  }
}

/**
 * Uploads an original image without any compression, cropping, or format conversion.
 * Only JPG/PNG/WebP up to 1MB are accepted; validation happens before requesting a presigned URL.
 */
export async function uploadOriginalImageAsset(
  file: Blob,
  bizType: FileBizType,
  fileName: string
): Promise<string> {
  const contentType = (file.type || '').toLowerCase();
  if (!(ORIGINAL_IMAGE_CONTENT_TYPES as readonly string[]).includes(contentType)) {
    throw new ImageUploadValidationError(
      'INVALID_IMAGE_TYPE',
      'Only image/jpeg, image/png, and image/webp are supported'
    );
  }
  if (file.size > ORIGINAL_IMAGE_MAX_BYTES) {
    throw new ImageUploadValidationError(
      'IMAGE_TOO_LARGE',
      'Image must be 1MB or smaller'
    );
  }
  const presigned = await getPresignedUploadUrl({
    bizType,
    contentType: contentType as OriginalImageContentType,
    fileSizeBytes: file.size,
    fileName,
  });
  await uploadFileToPresignedUrl(presigned.uploadUrl, file, contentType);
  return presigned.key;
}

// ==========================================
// Teacher Intro Video Upload Helper (MP4 only, <= 50 MiB)
// ==========================================

export const TEACHER_VIDEO_MAX_BYTES = 50 * 1024 * 1024;
export const TEACHER_VIDEO_CONTENT_TYPE = 'video/mp4' as const;

export type VideoUploadValidationErrorCode = 'INVALID_VIDEO_TYPE' | 'VIDEO_TOO_LARGE';

export class VideoUploadValidationError extends Error {
  readonly code: VideoUploadValidationErrorCode;

  constructor(code: VideoUploadValidationErrorCode, message: string) {
    super(message);
    this.name = 'VideoUploadValidationError';
    this.code = code;
  }
}

function resolveVideoFileName(file: Blob, fileName?: string): string {
  return (
    fileName ||
    (typeof File !== 'undefined' && file instanceof File ? file.name : '') ||
    ''
  ).toLowerCase();
}

function isCompatibleMp4Video(file: Blob, fileName?: string): boolean {
  const resolvedName = resolveVideoFileName(file, fileName);
  if (resolvedName.endsWith('.webm')) {
    return false;
  }
  const contentType = (file.type || '').toLowerCase();
  if (contentType) {
    return contentType === TEACHER_VIDEO_CONTENT_TYPE;
  }
  return resolvedName.endsWith('.mp4');
}

/**
 * Uploads an original MP4 teacher intro video without transcoding.
 * Rejects non-MP4 (including WebM) and files over 50 MiB before requesting a presigned URL.
 */
export async function uploadTeacherVideoAsset(
  file: Blob,
  fileName?: string
): Promise<string> {
  if (!isCompatibleMp4Video(file, fileName)) {
    throw new VideoUploadValidationError(
      'INVALID_VIDEO_TYPE',
      'Only video/mp4 is supported'
    );
  }
  if (file.size > TEACHER_VIDEO_MAX_BYTES) {
    throw new VideoUploadValidationError(
      'VIDEO_TOO_LARGE',
      'Video must be 50MB or smaller'
    );
  }
  const resolvedFileName =
    fileName ||
    (typeof File !== 'undefined' && file instanceof File ? file.name : '') ||
    undefined;
  const presigned = await getPresignedUploadUrl({
    bizType: 'teacher_video',
    contentType: TEACHER_VIDEO_CONTENT_TYPE,
    fileSizeBytes: file.size,
    ...(resolvedFileName ? { fileName: resolvedFileName } : {}),
  });
  await uploadFileToPresignedUrl(presigned.uploadUrl, file, TEACHER_VIDEO_CONTENT_TYPE);
  return presigned.key;
}
