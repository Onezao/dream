/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { QueryResultRow } from 'pg';
import { formatDateOnly } from './teacherProfile.types.js';

export type StudentGender = 'male' | 'female' | 'undisclosed';
export type StudentProfileStatus = 'ACTIVE' | 'UNBOUND' | 'ARCHIVED';
export type StudentArchiveReasonType = 'OFFICIAL_PAUSED' | 'TRIAL_EXPIRED';

export interface PreferredScheduleSlot {
  weekday: number;
  startTime: string;
  endTime: string;
}

/**
 * Relation kinds through which a monitor profile is associated with a student profile.
 * Kept as a leaf type so mappers can return it without importing module-level DTOs.
 */
export type StudentMonitorRelationKind = 'TRIAL_OWNER' | 'TEACHER' | 'HOLDER' | 'OWN_CHILD';

/**
 * Domain record for a monitor-student association (camelCase), as returned by
 * StudentProfileMapper.listMonitorAssociationsByStudentIds.
 */
export interface StudentMonitorAssociationRecord {
  studentProfileId: string;
  monitorProfileId: string;
  displayName: string;
  relation: StudentMonitorRelationKind;
}

/**
 * Raw PostgreSQL row structure for dream.student_profiles (snake_case).
 */
export interface StudentProfileRow extends QueryResultRow {
  id: string;
  account_id: string | null;
  status?: StudentProfileStatus | string;
  real_name: string;
  english_name: string;
  surname_initial: string;
  age: number;
  nickname: string;
  nickname_suffix?: string;
  gender: StudentGender;
  birth_date: string | Date | null;
  avatar_key: string | null;
  preferred_course_type_ids: string[] | string;
  archive_reason_type?: StudentArchiveReasonType | null;
  preferred_schedule_slots?: PreferredScheduleSlot[] | string;
  student_note?: string;
  note_version?: number;
  schedule_pref_version?: number;
  trial_owner_monitor_id?: string | null;
  trial_contact?: string | null;
  contact_info?: string;
  classin_qr_key?: string | null;
  claimed_at?: Date | string | null;
  archived_at?: Date | string | null;
  reactivated_at?: Date | string | null;
  reactivate_count?: number;
  last_trial_ts_settled_at?: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

/**
 * Student profile domain record (camelCase).
 */
export interface StudentProfileRecord {
  id: string;
  accountId: string | null;
  status: StudentProfileStatus;
  realName: string;
  englishName: string;
  surnameInitial: string;
  age: number;
  nickname: string;
  nicknameSuffix: string;
  gender: StudentGender;
  birthDate: string | null;
  avatarKey: string | null;
  preferredCourseTypeIds: string[];
  archiveReasonType: StudentArchiveReasonType | null;
  preferredScheduleSlots: PreferredScheduleSlot[];
  studentNote: string;
  noteVersion: number;
  schedulePrefVersion: number;
  trialOwnerMonitorId: string | null;
  trialContact: string | null;
  contactInfo: string;
  classinQrKey: string | null;
  claimedAt: Date | null;
  archivedAt: Date | null;
  reactivatedAt: Date | null;
  reactivateCount: number;
  lastTrialTsSettledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

/**
 * Mapper input for creating a student profile.
 */
export interface CreateStudentProfileDbInput {
  id?: string;
  accountId: string | null;
  status?: StudentProfileStatus | string;
  realName: string;
  englishName: string;
  surnameInitial: string;
  age: number;
  nickname: string;
  nicknameSuffix?: string;
  gender?: StudentGender;
  birthDate?: string | Date | null;
  avatarKey?: string | null;
  preferredCourseTypeIds?: string[];
  preferredScheduleSlots?: PreferredScheduleSlot[];
  studentNote?: string;
  trialOwnerMonitorId?: string | null;
  trialContact?: string | null;
  contactInfo?: string;
  classinQrKey?: string | null;
}

/**
 * Mapper input for updating mutable student profile fields.
 * Immutable identity fields (englishName, surnameInitial, nickname) are excluded.
 */
export interface UpdateStudentProfileDbInput {
  realName?: string;
  age?: number;
  gender?: StudentGender;
  birthDate?: string | Date | null;
  avatarKey?: string | null;
  preferredCourseTypeIds?: string[];
  preferredScheduleSlots?: PreferredScheduleSlot[];
  schedulePrefVersion?: number;
  trialContact?: string | null;
  contactInfo?: string;
  classinQrKey?: string | null;
}

/**
 * Formats a date or string into YYYY-MM-DD.
 */
export function formatBirthDate(val: string | Date | null | undefined): string | null {
  return formatDateOnly(val);
}

/**
 * Safely parses JSONB preferred course type IDs array.
 */
export function parseCourseTypeIds(val: unknown): string[] {
  if (!val) {
    return [];
  }
  if (Array.isArray(val)) {
    return val.filter((item): item is string => typeof item === 'string');
  }
  if (typeof val === 'string') {
    try {
      const parsed: unknown = JSON.parse(val);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === 'string');
      }
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Safely parses JSONB preferred schedule slots array.
 */
export function parsePreferredScheduleSlots(val: unknown): PreferredScheduleSlot[] {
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

  return rawList.filter((item): item is PreferredScheduleSlot => {
    if (typeof item !== 'object' || item === null) {
      return false;
    }
    const candidate = item as Record<string, unknown>;
    return (
      typeof candidate.weekday === 'number' &&
      typeof candidate.startTime === 'string' &&
      typeof candidate.endTime === 'string'
    );
  });
}

function parseOptionalDate(val: Date | string | null | undefined): Date | null {
  if (!val) {
    return null;
  }
  return val instanceof Date ? val : new Date(val);
}

function parseStudentStatus(val: unknown): StudentProfileStatus {
  if (val === 'UNBOUND' || val === 'ARCHIVED' || val === 'ACTIVE') {
    return val;
  }
  return 'ACTIVE';
}

/**
 * Maps a raw student_profiles row to a StudentProfileRecord.
 */
export function mapRowToStudentProfileRecord(row: StudentProfileRow): StudentProfileRecord {
  return {
    id: row.id,
    accountId: row.account_id ?? null,
    status: parseStudentStatus(row.status),
    realName: row.real_name,
    englishName: row.english_name,
    surnameInitial: row.surname_initial,
    age: Number(row.age),
    nickname: row.nickname,
    nicknameSuffix: row.nickname_suffix ?? '',
    gender: row.gender || 'undisclosed',
    birthDate: formatBirthDate(row.birth_date),
    avatarKey: row.avatar_key ?? null,
    preferredCourseTypeIds: parseCourseTypeIds(row.preferred_course_type_ids),
    archiveReasonType: row.archive_reason_type ?? null,
    preferredScheduleSlots: parsePreferredScheduleSlots(row.preferred_schedule_slots),
    studentNote: row.student_note ?? '',
    noteVersion: row.note_version !== undefined ? Number(row.note_version) : 1,
    schedulePrefVersion:
      row.schedule_pref_version !== undefined ? Number(row.schedule_pref_version) : 1,
    trialOwnerMonitorId: row.trial_owner_monitor_id ?? null,
    trialContact: row.trial_contact ?? null,
    contactInfo: row.contact_info || row.trial_contact || '',
    classinQrKey: row.classin_qr_key ?? null,
    claimedAt: parseOptionalDate(row.claimed_at),
    archivedAt: parseOptionalDate(row.archived_at),
    reactivatedAt: parseOptionalDate(row.reactivated_at),
    reactivateCount: row.reactivate_count !== undefined ? Number(row.reactivate_count) : 0,
    lastTrialTsSettledAt: parseOptionalDate(row.last_trial_ts_settled_at),
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
    deletedAt: parseOptionalDate(row.deleted_at),
  };
}
