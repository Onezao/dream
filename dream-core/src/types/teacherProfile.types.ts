/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { QueryResultRow } from 'pg';

export type MonitorProfileStatus = 'ACTIVE' | 'HANDOVER_FROZEN' | 'RESIGNED';

export type TeacherProfileStatus =
  | 'PENDING_BIND'
  | 'ACTIVE'
  | 'ON_LEAVE'
  | 'RESIGNING'
  | 'RESIGNED';

export interface TeacherGalleryPhoto {
  key: string;
  sortOrder?: number;
  url?: string;
}

function parseOptionalDate(val: Date | string | null | undefined): Date | null {
  if (!val) {
    return null;
  }
  return val instanceof Date ? val : new Date(val);
}

export function formatDateOnly(val: Date | string | null | undefined): string | null {
  if (!val) {
    return null;
  }
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) {
      return null;
    }
    // node-postgres parses PostgreSQL DATE columns at local midnight (00:00:00.000);
    // calling toISOString() in UTC+N shifts those dates backward by 1 calendar day.
    if (
      val.getHours() === 0 &&
      val.getMinutes() === 0 &&
      val.getSeconds() === 0 &&
      val.getMilliseconds() === 0
    ) {
      const year = val.getFullYear();
      const month = String(val.getMonth() + 1).padStart(2, '0');
      const day = String(val.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
    return val.toISOString().slice(0, 10);
  }
  const str = String(val).trim();
  if (!str) {
    return null;
  }
  return str.slice(0, 10);
}

function parseMonitorStatus(val: unknown): MonitorProfileStatus {
  if (val === 'HANDOVER_FROZEN' || val === 'RESIGNED' || val === 'ACTIVE') {
    return val;
  }
  return 'ACTIVE';
}

function parseTeacherStatus(val: unknown): TeacherProfileStatus {
  if (
    val === 'PENDING_BIND' ||
    val === 'ACTIVE' ||
    val === 'ON_LEAVE' ||
    val === 'RESIGNING' ||
    val === 'RESIGNED'
  ) {
    return val;
  }
  return 'ACTIVE';
}

export function parseGalleryPhotos(val: unknown): TeacherGalleryPhoto[] {
  if (!val) {
    return [];
  }
  let rawList: unknown[] = [];
  if (Array.isArray(val)) {
    rawList = val;
  } else if (typeof val === 'string') {
    try {
      const parsed: unknown = JSON.parse(val);
      if (Array.isArray(parsed)) {
        rawList = parsed;
      }
    } catch {
      return [];
    }
  }

  const photos: TeacherGalleryPhoto[] = [];
  for (const item of rawList) {
    if (typeof item === 'string' && item.trim().length > 0) {
      photos.push({ key: item });
    } else if (typeof item === 'object' && item !== null) {
      const candidate = item as Record<string, unknown>;
      if (typeof candidate.key === 'string' && candidate.key.trim().length > 0) {
        const photo: TeacherGalleryPhoto = { key: candidate.key };
        if (typeof candidate.sortOrder === 'number') {
          photo.sortOrder = candidate.sortOrder;
        }
        photos.push(photo);
      }
    }
  }
  return photos;
}

// =============================================================================
// 1. Monitor Profiles (dream.monitor_profiles)
// =============================================================================

export interface MonitorProfileRow extends QueryResultRow {
  id: string;
  account_id: string;
  status: MonitorProfileStatus | string;
  display_name: string;
  phone: string | null;
  wechat_qr_key: string | null;
  appointed_by: string | null;
  appointed_at: Date | string | null;
  handover_frozen_at: Date | string | null;
  handover_expires_at: Date | string | null;
  resigned_at: Date | string | null;
  resigned_by: string | null;
  is_platform_direct?: boolean;
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

export interface MonitorProfileRecord {
  id: string;
  accountId: string;
  status: MonitorProfileStatus;
  displayName: string;
  phone: string | null;
  wechatQrKey: string | null;
  appointedBy: string | null;
  appointedAt: Date;
  handoverFrozenAt: Date | null;
  handoverExpiresAt: Date | null;
  resignedAt: Date | null;
  resignedBy: string | null;
  isPlatformDirect: boolean;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface CreateMonitorProfileDbInput {
  id?: string;
  accountId: string;
  status?: MonitorProfileStatus;
  displayName: string;
  phone?: string | null;
  wechatQrKey?: string | null;
  appointedBy?: string | null;
  appointedAt?: Date | string | null;
  isPlatformDirect?: boolean;
}

export interface UpdateMonitorProfileDbInput {
  status?: MonitorProfileStatus;
  displayName?: string;
  phone?: string | null;
  wechatQrKey?: string | null;
  appointedBy?: string | null;
  appointedAt?: Date | string | null;
  handoverFrozenAt?: Date | string | null;
  handoverExpiresAt?: Date | string | null;
  resignedAt?: Date | string | null;
  resignedBy?: string | null;
}

export function mapRowToMonitorProfileRecord(row: MonitorProfileRow): MonitorProfileRecord {
  const createdAt = row.created_at instanceof Date ? row.created_at : new Date(row.created_at);
  return {
    id: row.id,
    accountId: row.account_id,
    status: parseMonitorStatus(row.status),
    displayName: row.display_name,
    phone: row.phone ?? null,
    wechatQrKey: row.wechat_qr_key ?? null,
    appointedBy: row.appointed_by ?? null,
    appointedAt: parseOptionalDate(row.appointed_at) ?? createdAt,
    handoverFrozenAt: parseOptionalDate(row.handover_frozen_at),
    handoverExpiresAt: parseOptionalDate(row.handover_expires_at),
    resignedAt: parseOptionalDate(row.resigned_at),
    resignedBy: row.resigned_by ?? null,
    isPlatformDirect: Boolean(row.is_platform_direct),
    createdAt,
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
    deletedAt: parseOptionalDate(row.deleted_at),
  };
}

// =============================================================================
// 2. Teacher Profiles (dream.teacher_profiles)
// =============================================================================

export interface TeacherProfileRow extends QueryResultRow {
  id: string;
  account_id: string | null;
  status: TeacherProfileStatus | string;
  display_name: string;
  monitor_profile_id: string;
  nationality_timezone: string;
  current_price_tier_id: string | null;
  intro_zh: string;
  intro_en: string;
  photo_key: string | null;
  avatar_crop_key: string | null;
  avatar_crop_source_key: string | null;
  gallery_photos: TeacherGalleryPhoto[] | string[] | string;
  video_key: string | null;
  classin_qr_key: string | null;
  resignation_date: Date | string | null;
  resignation_set_by: string | null;
  resignation_set_at: Date | string | null;
  resigned_at: Date | string | null;
  reactivated_at: Date | string | null;
  reactivate_count: number;
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

export interface TeacherProfileRecord {
  id: string;
  accountId: string | null;
  status: TeacherProfileStatus;
  displayName: string;
  monitorProfileId: string;
  nationalityTimezone: string;
  currentPriceTierId: string | null;
  introZh: string;
  introEn: string;
  photoKey: string | null;
  avatarCropKey: string | null;
  avatarCropSourceKey: string | null;
  galleryPhotos: TeacherGalleryPhoto[];
  videoKey: string | null;
  classinQrKey: string | null;
  resignationDate: string | null;
  resignationSetBy: string | null;
  resignationSetAt: Date | null;
  resignedAt: Date | null;
  reactivatedAt: Date | null;
  reactivateCount: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface CreateTeacherProfileDbInput {
  id?: string;
  accountId?: string | null;
  status?: TeacherProfileStatus;
  displayName: string;
  monitorProfileId: string;
  nationalityTimezone?: string;
  currentPriceTierId?: string | null;
  introZh: string;
  introEn: string;
  photoKey?: string | null;
  avatarCropKey?: string | null;
  avatarCropSourceKey?: string | null;
  galleryPhotos?: TeacherGalleryPhoto[];
  videoKey?: string | null;
  classinQrKey?: string | null;
}

export interface UpdateTeacherProfileDbInput {
  accountId?: string | null;
  status?: TeacherProfileStatus;
  displayName?: string;
  monitorProfileId?: string;
  nationalityTimezone?: string;
  currentPriceTierId?: string | null;
  introZh?: string;
  introEn?: string;
  photoKey?: string | null;
  avatarCropKey?: string | null;
  avatarCropSourceKey?: string | null;
  galleryPhotos?: TeacherGalleryPhoto[];
  videoKey?: string | null;
  classinQrKey?: string | null;
  resignationDate?: string | Date | null;
  resignationSetBy?: string | null;
  resignationSetAt?: string | Date | null;
  resignedAt?: string | Date | null;
  reactivatedAt?: string | Date | null;
  reactivateCount?: number;
}

export function mapRowToTeacherProfileRecord(row: TeacherProfileRow): TeacherProfileRecord {
  return {
    id: row.id,
    accountId: row.account_id ?? null,
    status: parseTeacherStatus(row.status),
    displayName: row.display_name,
    monitorProfileId: row.monitor_profile_id,
    nationalityTimezone: row.nationality_timezone ?? '',
    currentPriceTierId: row.current_price_tier_id ?? null,
    introZh: row.intro_zh,
    introEn: row.intro_en,
    photoKey: row.photo_key ?? null,
    avatarCropKey: row.avatar_crop_key ?? null,
    avatarCropSourceKey: row.avatar_crop_source_key ?? null,
    galleryPhotos: parseGalleryPhotos(row.gallery_photos),
    videoKey: row.video_key ?? null,
    classinQrKey: row.classin_qr_key ?? null,
    resignationDate: formatDateOnly(row.resignation_date),
    resignationSetBy: row.resignation_set_by ?? null,
    resignationSetAt: parseOptionalDate(row.resignation_set_at),
    resignedAt: parseOptionalDate(row.resigned_at),
    reactivatedAt: parseOptionalDate(row.reactivated_at),
    reactivateCount: row.reactivate_count !== undefined ? Number(row.reactivate_count) : 0,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
    deletedAt: parseOptionalDate(row.deleted_at),
  };
}

// =============================================================================
// 3. Teacher Profile With Details (Monitor & Price Tier joins)
// =============================================================================

export interface TeacherProfileWithDetailsRow extends TeacherProfileRow {
  monitor_display_name: string | null;
  price_tier_points?: number | null;
  price_tier_icon?: string | null;
  price_tier_label_zh?: string | null;
  price_tier_label_en?: string | null;
}

export interface TeacherProfileWithDetailsRecord extends TeacherProfileRecord {
  monitorDisplayName: string | null;
  priceTierPoints: number | null;
  priceTierIcon: string | null;
  priceTierLabelZh: string | null;
  priceTierLabelEn: string | null;
}

export function mapRowToTeacherProfileWithDetailsRecord(
  row: TeacherProfileWithDetailsRow
): TeacherProfileWithDetailsRecord {
  const base = mapRowToTeacherProfileRecord(row);
  return {
    ...base,
    monitorDisplayName: row.monitor_display_name ?? null,
    priceTierPoints:
      row.price_tier_points !== undefined && row.price_tier_points !== null
        ? Number(row.price_tier_points)
        : null,
    priceTierIcon: row.price_tier_icon ?? null,
    priceTierLabelZh: row.price_tier_label_zh ?? null,
    priceTierLabelEn: row.price_tier_label_en ?? null,
  };
}
