/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { QueryResultRow } from 'pg';
import type { StudentProfileStatus } from './studentProfile.types.js';

function parseOptionalDate(val: Date | string | null | undefined): Date | null {
  if (!val) {
    return null;
  }
  return val instanceof Date ? val : new Date(val);
}

function parseRequiredDate(val: Date | string): Date {
  return val instanceof Date ? val : new Date(val);
}

// =============================================================================
// 1. Group Classes (dream.classes)
// =============================================================================

export type GroupClassStatus = 'ACTIVE' | 'ARCHIVED' | 'DISSOLVED_EARLY';

export type GroupClassDissolveReason =
  | 'TEACHER_RESIGN_OR_ABSENT'
  | 'SCHEDULE_CONFLICT'
  | 'PARENTS_REQUEST_SWITCH'
  | 'TEACHER_UNASSIGNED_CANCEL'
  | 'OTHER_OBJECTIVE_REASON';

export type GroupClassDissolveDisposition = 'TRANSFER_NEW_CLASS' | 'REFUND_CLOSE';

export interface GroupClassRow extends QueryResultRow {
  id: string;
  name: string;
  short_name: string;
  monitor_profile_id: string;
  teacher_profile_id: string | null;
  max_students: number;
  fee_points_per_lesson: number;
  status: GroupClassStatus | string;
  has_ever_ordered: boolean;
  first_scheduled_at: Date | string | null;
  auto_renewal_paused: boolean;
  dissolve_reason: string | null;
  dissolve_disposition: string | null;
  dissolve_remark: string | null;
  dissolved_at: Date | string | null;
  archived_at: Date | string | null;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

export interface GroupClassRecord {
  id: string;
  name: string;
  shortName: string;
  monitorProfileId: string;
  teacherProfileId: string | null;
  maxStudents: number;
  feePointsPerLesson: number;
  status: GroupClassStatus;
  hasEverOrdered: boolean;
  firstScheduledAt: Date | null;
  autoRenewalPaused: boolean;
  dissolveReason: string | null;
  dissolveDisposition: string | null;
  dissolveRemark: string | null;
  dissolvedAt: Date | null;
  archivedAt: Date | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface GroupClassCoursewareSummary {
  coursewareId: string;
  nameZh: string;
  nameEn: string;
  currentLevelId: string | null;
  levelNameEn: string | null;
  processNoteExcerpt: string;
}

export interface GroupClassListItemRecord extends GroupClassRecord {
  activeStudentCount: number;
  unscheduledCount: number;
  scheduledCount: number;
  remainingLessonCount: number;
  activeCoursewares: GroupClassCoursewareSummary[];
}

export interface CreateGroupClassDbInput {
  id?: string;
  name: string;
  shortName: string;
  monitorProfileId: string;
  teacherProfileId?: string | null;
  maxStudents?: number;
  feePointsPerLesson: number;
  status?: GroupClassStatus;
  hasEverOrdered?: boolean;
  firstScheduledAt?: Date | string | null;
  autoRenewalPaused?: boolean;
  createdBy: string;
}

export interface UpdateGroupClassDbInput {
  name?: string;
  shortName?: string;
  teacherProfileId?: string | null;
  maxStudents?: number;
  feePointsPerLesson?: number;
  hasEverOrdered?: boolean;
  firstScheduledAt?: Date | string | null;
  autoRenewalPaused?: boolean;
}

export interface DissolveGroupClassDbInput {
  dissolveReason: GroupClassDissolveReason | string;
  dissolveDisposition: GroupClassDissolveDisposition | string;
  dissolveRemark: string;
}

export interface GroupClassListFilter {
  monitorProfileId?: string;
  teacherProfileId?: string;
  status?: GroupClassStatus | GroupClassStatus[];
  unassignedOnly?: boolean;
}

function parseGroupClassStatus(val: unknown): GroupClassStatus {
  if (val === 'ARCHIVED' || val === 'DISSOLVED_EARLY' || val === 'ACTIVE') {
    return val;
  }
  return 'ACTIVE';
}

export function mapRowToGroupClassRecord(row: GroupClassRow): GroupClassRecord {
  return {
    id: row.id,
    name: row.name,
    shortName: row.short_name,
    monitorProfileId: row.monitor_profile_id,
    teacherProfileId: row.teacher_profile_id ?? null,
    maxStudents: Number(row.max_students),
    feePointsPerLesson: Number(row.fee_points_per_lesson),
    status: parseGroupClassStatus(row.status),
    hasEverOrdered: Boolean(row.has_ever_ordered),
    firstScheduledAt: parseOptionalDate(row.first_scheduled_at),
    autoRenewalPaused: Boolean(row.auto_renewal_paused),
    dissolveReason: row.dissolve_reason ?? null,
    dissolveDisposition: row.dissolve_disposition ?? null,
    dissolveRemark: row.dissolve_remark ?? null,
    dissolvedAt: parseOptionalDate(row.dissolved_at),
    archivedAt: parseOptionalDate(row.archived_at),
    createdBy: row.created_by,
    createdAt: parseRequiredDate(row.created_at),
    updatedAt: parseRequiredDate(row.updated_at),
    deletedAt: parseOptionalDate(row.deleted_at),
  };
}

// =============================================================================
// 2. Class Students (dream.class_students)
// =============================================================================

export type ClassStudentStatus = 'ACTIVE' | 'REMOVED' | 'CLASS_ARCHIVED_READONLY';

export interface ClassStudentRow extends QueryResultRow {
  id: string;
  class_id: string;
  student_profile_id: string;
  status: ClassStudentStatus | string;
  bound_by: string;
  bound_at: Date | string;
  unbound_by: string | null;
  unbound_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface ClassStudentRecord {
  id: string;
  classId: string;
  studentProfileId: string;
  status: ClassStudentStatus;
  boundBy: string;
  boundAt: Date;
  unboundBy: string | null;
  unboundAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ClassStudentMemberRecord extends ClassStudentRecord {
  studentNickname: string | null;
  studentAge: number | null;
  studentStatus: StudentProfileStatus | null;
}

export interface BindClassStudentDbInput {
  id?: string;
  classId: string;
  studentProfileId: string;
  boundBy: string;
  boundAt?: Date | string;
}

function parseClassStudentStatus(val: unknown): ClassStudentStatus {
  if (val === 'REMOVED' || val === 'CLASS_ARCHIVED_READONLY' || val === 'ACTIVE') {
    return val;
  }
  return 'ACTIVE';
}

export function mapRowToClassStudentRecord(row: ClassStudentRow): ClassStudentRecord {
  return {
    id: row.id,
    classId: row.class_id,
    studentProfileId: row.student_profile_id,
    status: parseClassStudentStatus(row.status),
    boundBy: row.bound_by,
    boundAt: parseRequiredDate(row.bound_at),
    unboundBy: row.unbound_by ?? null,
    unboundAt: parseOptionalDate(row.unbound_at),
    createdAt: parseRequiredDate(row.created_at),
    updatedAt: parseRequiredDate(row.updated_at),
  };
}

// =============================================================================
// 3. Courseware Catalog (dream.coursewares)
// =============================================================================

export type CoursewareStatus = 'DISABLED' | 'ACTIVE';

export interface CoursewareRow extends QueryResultRow {
  id: string;
  name_zh: string;
  name_en: string;
  intro_zh: string;
  intro_en: string;
  cover_key: string | null;
  status: CoursewareStatus | string;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

export interface CoursewareRecord {
  id: string;
  nameZh: string;
  nameEn: string;
  introZh: string;
  introEn: string;
  coverKey: string | null;
  status: CoursewareStatus;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface CreateCoursewareDbInput {
  id?: string;
  nameZh: string;
  nameEn: string;
  introZh?: string;
  introEn?: string;
  coverKey?: string | null;
  status?: CoursewareStatus;
  createdBy: string;
}

export interface UpdateCoursewareDbInput {
  nameZh?: string;
  nameEn?: string;
  introZh?: string;
  introEn?: string;
  coverKey?: string | null;
  status?: CoursewareStatus;
}

function parseCoursewareStatus(val: unknown): CoursewareStatus {
  return val === 'ACTIVE' ? 'ACTIVE' : 'DISABLED';
}

export function mapRowToCoursewareRecord(row: CoursewareRow): CoursewareRecord {
  return {
    id: row.id,
    nameZh: row.name_zh,
    nameEn: row.name_en,
    introZh: row.intro_zh ?? '',
    introEn: row.intro_en ?? '',
    coverKey: row.cover_key ?? null,
    status: parseCoursewareStatus(row.status),
    createdBy: row.created_by,
    createdAt: parseRequiredDate(row.created_at),
    updatedAt: parseRequiredDate(row.updated_at),
    deletedAt: parseOptionalDate(row.deleted_at),
  };
}

// =============================================================================
// 4. Courseware Levels (dream.courseware_levels)
// =============================================================================

export type CoursewareLevelStatus = 'ACTIVE' | 'DISABLED';

export interface CoursewareLevelRow extends QueryResultRow {
  id: string;
  courseware_id: string;
  name_en: string;
  sort_order: number;
  sample_image_keys: string[] | string;
  status: CoursewareLevelStatus | string;
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

export interface CoursewareLevelRecord {
  id: string;
  coursewareId: string;
  nameEn: string;
  sortOrder: number;
  sampleImageKeys: string[];
  status: CoursewareLevelStatus;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface CreateCoursewareLevelDbInput {
  id?: string;
  coursewareId: string;
  nameEn: string;
  sortOrder?: number;
  sampleImageKeys?: string[];
  status?: CoursewareLevelStatus;
}

export interface UpdateCoursewareLevelDbInput {
  nameEn?: string;
  sortOrder?: number;
  sampleImageKeys?: string[];
  status?: CoursewareLevelStatus;
}

function parseCoursewareLevelStatus(val: unknown): CoursewareLevelStatus {
  return val === 'DISABLED' ? 'DISABLED' : 'ACTIVE';
}

export function parseSampleImageKeys(val: unknown): string[] {
  if (!val) {
    return [];
  }
  let raw: unknown[] = [];
  if (Array.isArray(val)) {
    raw = val;
  } else if (typeof val === 'string') {
    try {
      const parsed: unknown = JSON.parse(val);
      if (Array.isArray(parsed)) {
        raw = parsed;
      }
    } catch {
      return [];
    }
  }
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

export function mapRowToCoursewareLevelRecord(row: CoursewareLevelRow): CoursewareLevelRecord {
  return {
    id: row.id,
    coursewareId: row.courseware_id,
    nameEn: row.name_en,
    sortOrder: Number(row.sort_order),
    sampleImageKeys: parseSampleImageKeys(row.sample_image_keys),
    status: parseCoursewareLevelStatus(row.status),
    createdAt: parseRequiredDate(row.created_at),
    updatedAt: parseRequiredDate(row.updated_at),
    deletedAt: parseOptionalDate(row.deleted_at),
  };
}

// =============================================================================
// 5. Learning Progress (dream.learning_progress)
// =============================================================================

export type LearningProgressTargetType = 'STUDENT' | 'CLASS';

export type LearningProgressStatus = 'ACTIVE' | 'REMOVED';

export interface TeacherUpdateStatEntry {
  count: number;
  lastAt: string;
}

export type TeacherUpdateStatsMap = Record<string, TeacherUpdateStatEntry>;

export interface LearningProgressRow extends QueryResultRow {
  id: string;
  target_type: LearningProgressTargetType | string;
  target_id: string;
  courseware_id: string;
  current_level_id: string | null;
  process_note: string;
  status: LearningProgressStatus | string;
  sort_order: number;
  version: number;
  last_updated_by_account_id: string | null;
  last_updated_by_role: string | null;
  last_updated_at: Date | string | null;
  last_teacher_updated_at: Date | string | null;
  primary_teacher_profile_id: string | null;
  teacher_update_stats: TeacherUpdateStatsMap | string;
  bound_at: Date | string;
  removed_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface LearningProgressRecord {
  id: string;
  targetType: LearningProgressTargetType;
  targetId: string;
  coursewareId: string;
  currentLevelId: string | null;
  processNote: string;
  status: LearningProgressStatus;
  sortOrder: number;
  version: number;
  lastUpdatedByAccountId: string | null;
  lastUpdatedByRole: string | null;
  lastUpdatedAt: Date | null;
  lastTeacherUpdatedAt: Date | null;
  primaryTeacherProfileId: string | null;
  teacherUpdateStats: TeacherUpdateStatsMap;
  boundAt: Date;
  removedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface BindLearningProgressDbInput {
  id?: string;
  targetType: LearningProgressTargetType;
  targetId: string;
  coursewareId: string;
  currentLevelId?: string | null;
  processNote?: string;
  sortOrder?: number;
  lastUpdatedByAccountId?: string | null;
  lastUpdatedByRole?: string | null;
  lastUpdatedAt?: Date | string | null;
  lastTeacherUpdatedAt?: Date | string | null;
  primaryTeacherProfileId?: string | null;
  teacherUpdateStats?: TeacherUpdateStatsMap;
  boundAt?: Date | string;
}

export interface LearningProgressUpdateAuditMeta {
  lastUpdatedByAccountId: string;
  lastUpdatedByRole: string;
  lastUpdatedAt?: Date | string;
  lastTeacherUpdatedAt?: Date | string | null;
  primaryTeacherProfileId?: string | null;
  teacherUpdateStats?: TeacherUpdateStatsMap;
}

function parseLearningProgressTargetType(val: unknown): LearningProgressTargetType {
  return val === 'CLASS' ? 'CLASS' : 'STUDENT';
}

function parseLearningProgressStatus(val: unknown): LearningProgressStatus {
  return val === 'REMOVED' ? 'REMOVED' : 'ACTIVE';
}

export function parseTeacherUpdateStats(val: unknown): TeacherUpdateStatsMap {
  let source: Record<string, unknown> | null = null;
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    source = val as Record<string, unknown>;
  } else if (typeof val === 'string') {
    try {
      const parsed: unknown = JSON.parse(val);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        source = parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  if (!source) {
    return {};
  }

  const stats: TeacherUpdateStatsMap = {};
  for (const [teacherId, entry] of Object.entries(source)) {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      if (typeof obj.count === 'number' && typeof obj.lastAt === 'string') {
        stats[teacherId] = { count: obj.count, lastAt: obj.lastAt };
      }
    }
  }
  return stats;
}

export function mapRowToLearningProgressRecord(
  row: LearningProgressRow
): LearningProgressRecord {
  return {
    id: row.id,
    targetType: parseLearningProgressTargetType(row.target_type),
    targetId: row.target_id,
    coursewareId: row.courseware_id,
    currentLevelId: row.current_level_id ?? null,
    processNote: row.process_note ?? '',
    status: parseLearningProgressStatus(row.status),
    sortOrder: Number(row.sort_order),
    version: Number(row.version),
    lastUpdatedByAccountId: row.last_updated_by_account_id ?? null,
    lastUpdatedByRole: row.last_updated_by_role ?? null,
    lastUpdatedAt: parseOptionalDate(row.last_updated_at),
    lastTeacherUpdatedAt: parseOptionalDate(row.last_teacher_updated_at),
    primaryTeacherProfileId: row.primary_teacher_profile_id ?? null,
    teacherUpdateStats: parseTeacherUpdateStats(row.teacher_update_stats),
    boundAt: parseRequiredDate(row.bound_at),
    removedAt: parseOptionalDate(row.removed_at),
    createdAt: parseRequiredDate(row.created_at),
    updatedAt: parseRequiredDate(row.updated_at),
  };
}
