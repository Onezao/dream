/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { request, type ApiResponse } from './auth';
import { getPresignedUploadUrl, uploadFileToPresignedUrl } from './file';
import { extractApiErrorCode } from '../utils/apiError';
import {
  compressImageToWebpMaxWidth,
  MAX_GALLERY_WEBP_BYTES,
  TEACHER_PHOTO_MAX_WIDTH_PX,
} from '../utils/avatarCrop';

export type GroupClassStatus = 'ACTIVE' | 'ARCHIVED' | 'DISSOLVED_EARLY';
export type ClassStudentStatus = 'ACTIVE' | 'REMOVED' | 'CLASS_ARCHIVED_READONLY';
export type CoursewareStatus = 'ACTIVE' | 'DISABLED';
export type LearningProgressTargetType = 'STUDENT' | 'CLASS';
export type DissolveReason =
  | 'TEACHER_RESIGN_OR_ABSENT'
  | 'SCHEDULE_CONFLICT'
  | 'PARENTS_REQUEST_SWITCH'
  | 'TEACHER_UNASSIGNED_CANCEL'
  | 'OTHER_OBJECTIVE_REASON';
export type DissolveDisposition = 'TRANSFER_NEW_CLASS' | 'REFUND_CLOSE';

export interface GroupClassCoursewareSummaryDto {
  coursewareId: string;
  nameZh: string;
  nameEn: string;
  currentLevelId: string | null;
  levelNameEn: string | null;
  processNoteExcerpt: string;
}

export interface GroupClassDto {
  id: string;
  name: string;
  shortName: string;
  monitorProfileId: string;
  teacherProfileId: string | null;
  maxStudents: number;
  feePointsPerLesson: number;
  hasEverOrdered: boolean;
  firstScheduledAt: string | null;
  autoRenewalPaused: boolean;
  status: GroupClassStatus;
  dissolveReason: DissolveReason | null;
  dissolveDisposition: DissolveDisposition | null;
  dissolveRemark: string | null;
  dissolvedAt: string | null;
  archivedAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  activeStudentCount?: number;
  unscheduledCount?: number;
  scheduledCount?: number;
  remainingLessonCount?: number;
  activeCoursewares?: GroupClassCoursewareSummaryDto[];
}

export interface ClassStudentDto {
  id: string;
  classId: string;
  studentProfileId: string;
  status: ClassStudentStatus;
  boundBy: string;
  boundAt: string;
  removedAt: string | null;
  removedBy: string | null;
  studentNickname?: string | null;
  studentAge?: number | null;
  studentStatus?: 'UNBOUND' | 'ACTIVE' | 'ARCHIVED' | null;
}

export interface ClassStudentCandidateDto {
  id: string;
  nickname: string;
  age: number;
  status?: 'UNBOUND' | 'ACTIVE' | 'ARCHIVED';
}

export interface CoursewareDto {
  id: string;
  nameZh: string;
  nameEn: string;
  introZh: string;
  introEn: string;
  coverKey: string | null;
  status: CoursewareStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CoursewareLevelDto {
  id: string;
  coursewareId: string;
  nameEn: string;
  sortOrder: number;
  sampleImageKeys: string[];
  status: CoursewareStatus;
  createdAt: string;
  updatedAt: string;
}

export interface LearningProgressDto {
  id: string;
  targetType: LearningProgressTargetType;
  targetId: string;
  coursewareId: string;
  currentLevelId: string | null;
  processNote: string;
  sortOrder: number;
  status: 'ACTIVE' | 'REMOVED';
  version: number;
  lastUpdatedByAccountId: string | null;
  lastUpdatedByRole: string | null;
  lastUpdatedAt: string;
  lastTeacherUpdatedAt: string | null;
  primaryTeacherProfileId: string | null;
  boundAt: string;
  updatedAt: string;
  isStale180d?: boolean;
  coursewareNameZh?: string | null;
  coursewareNameEn?: string | null;
  coursewareStatus?: CoursewareStatus | null;
  currentLevelNameEn?: string | null;
  currentLevelStatus?: CoursewareStatus | null;
}

export interface CreateGroupClassPayload {
  name: string;
  shortName: string;
  monitorProfileId: string;
  teacherProfileId?: string | null;
  maxStudents?: number;
  feePointsPerLesson: number;
  carryOverLearningProgress?: {
    sourceClassId: string;
    progressIds?: string[];
  };
}

export interface UpdateGroupClassPayload {
  name?: string;
  shortName?: string;
  monitorProfileId?: string;
  teacherProfileId?: string | null;
  maxStudents?: number;
  feePointsPerLesson?: number;
  autoRenewalPaused?: boolean;
}

export interface DissolveGroupClassPayload {
  dissolveReason: DissolveReason;
  dissolveDisposition: DissolveDisposition;
  dissolveRemark: string;
}

export interface CreateCoursewarePayload {
  nameZh: string;
  nameEn: string;
  introZh?: string;
  introEn?: string;
  coverKey?: string | null;
}

export interface UpdateCoursewarePayload {
  nameZh?: string;
  nameEn?: string;
  introZh?: string;
  introEn?: string;
  coverKey?: string | null;
}

export interface CreateCoursewareLevelPayload {
  nameEn: string;
  sortOrder?: number;
  sampleImageKeys?: string[];
  status?: CoursewareStatus;
}

export interface UpdateCoursewareLevelPayload {
  nameEn?: string;
  sortOrder?: number;
  sampleImageKeys?: string[];
  status?: CoursewareStatus;
}

export interface BindLearningProgressPayload {
  coursewareId: string;
  currentLevelId?: string | null;
  processNote?: string;
  sortOrder?: number;
  confirmMatchedWords?: string[];
}

export interface UpdateLearningProgressPayload {
  currentLevelId?: string | null;
  processNote?: string;
  version: number;
  confirmMatchedWords?: string[];
}

export async function listClasses(filter?: {
  status?: GroupClassStatus;
  monitorProfileId?: string;
  teacherProfileId?: string;
  unassignedOnly?: boolean;
}): Promise<GroupClassDto[]> {
  const params = new URLSearchParams();
  if (filter?.status) params.set('status', filter.status);
  if (filter?.monitorProfileId) params.set('monitorProfileId', filter.monitorProfileId);
  if (filter?.teacherProfileId) params.set('teacherProfileId', filter.teacherProfileId);
  if (filter?.unassignedOnly !== undefined) {
    params.set('unassignedOnly', String(filter.unassignedOnly));
  }
  const qs = params.toString();
  const res = await request<ApiResponse<GroupClassDto[]>>(
    `/api/dream/v1/classes${qs ? `?${qs}` : ''}`
  );
  return res.data ?? [];
}

export async function getClassById(id: string): Promise<GroupClassDto> {
  const res = await request<ApiResponse<GroupClassDto>>(
    `/api/dream/v1/classes/${encodeURIComponent(id)}`
  );
  if (!res.data) {
    throw new Error('Unexpected empty API response');
  }
  return res.data;
}

export async function createClass(payload: CreateGroupClassPayload): Promise<GroupClassDto> {
  const res = await request<ApiResponse<GroupClassDto>>('/api/dream/v1/classes', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.data as GroupClassDto;
}

export async function updateClass(
  id: string,
  payload: UpdateGroupClassPayload
): Promise<GroupClassDto> {
  const res = await request<ApiResponse<GroupClassDto>>(
    `/api/dream/v1/classes/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
  return res.data as GroupClassDto;
}

export async function archiveClass(id: string): Promise<GroupClassDto> {
  const res = await request<ApiResponse<GroupClassDto>>(
    `/api/dream/v1/classes/${encodeURIComponent(id)}/archive`,
    {
      method: 'POST',
    }
  );
  return res.data as GroupClassDto;
}

export async function dissolveClass(
  id: string,
  payload: DissolveGroupClassPayload
): Promise<{ groupClass: GroupClassDto; archivedMembers: ClassStudentDto[] }> {
  const res = await request<
    ApiResponse<{ groupClass: GroupClassDto; archivedMembers: ClassStudentDto[] }>
  >(`/api/dream/v1/classes/${encodeURIComponent(id)}/dissolve`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.data as { groupClass: GroupClassDto; archivedMembers: ClassStudentDto[] };
}

export async function listClassStudents(
  classId: string,
  status?: ClassStudentStatus
): Promise<ClassStudentDto[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await request<ApiResponse<ClassStudentDto[]>>(
    `/api/dream/v1/classes/${encodeURIComponent(classId)}/students${qs}`
  );
  return res.data ?? [];
}

export async function searchClassStudentCandidates(
  q: string
): Promise<{ items: ClassStudentCandidateDto[] }> {
  const res = await request<ApiResponse<{ items: ClassStudentCandidateDto[] }>>(
    `/api/dream/v1/classes/student-candidates?q=${encodeURIComponent(q)}`
  );
  return res.data!;
}

export async function bindClassStudent(
  classId: string,
  studentProfileId: string
): Promise<ClassStudentDto> {
  const res = await request<ApiResponse<ClassStudentDto>>(
    `/api/dream/v1/classes/${encodeURIComponent(classId)}/students`,
    {
      method: 'POST',
      body: JSON.stringify({ studentProfileId }),
    }
  );
  return res.data as ClassStudentDto;
}

export async function removeClassStudent(
  classId: string,
  studentId: string
): Promise<ClassStudentDto> {
  const res = await request<ApiResponse<ClassStudentDto>>(
    `/api/dream/v1/classes/${encodeURIComponent(classId)}/students/${encodeURIComponent(studentId)}`,
    {
      method: 'DELETE',
    }
  );
  return res.data as ClassStudentDto;
}

export async function listCoursewares(status?: CoursewareStatus): Promise<CoursewareDto[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await request<ApiResponse<CoursewareDto[]>>(`/api/dream/v1/coursewares${qs}`);
  return res.data ?? [];
}

export async function getCoursewareById(id: string): Promise<CoursewareDto> {
  const res = await request<ApiResponse<CoursewareDto>>(
    `/api/dream/v1/coursewares/${encodeURIComponent(id)}`
  );
  if (!res.data) {
    throw new Error('Unexpected empty API response');
  }
  return res.data;
}

export async function createCourseware(
  payload: CreateCoursewarePayload
): Promise<CoursewareDto> {
  const res = await request<ApiResponse<CoursewareDto>>('/api/dream/v1/coursewares', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.data as CoursewareDto;
}

export async function updateCourseware(
  id: string,
  payload: UpdateCoursewarePayload
): Promise<CoursewareDto> {
  const res = await request<ApiResponse<CoursewareDto>>(
    `/api/dream/v1/coursewares/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
  return res.data as CoursewareDto;
}

export async function toggleCoursewareStatus(
  id: string,
  status: CoursewareStatus
): Promise<CoursewareDto> {
  const res = await request<ApiResponse<CoursewareDto>>(
    `/api/dream/v1/coursewares/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }
  );
  return res.data as CoursewareDto;
}

export async function deleteCourseware(id: string): Promise<{ deleted: boolean }> {
  const res = await request<ApiResponse<{ deleted: boolean }>>(
    `/api/dream/v1/coursewares/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    }
  );
  return res.data ?? { deleted: true };
}

export async function listCoursewareLevels(
  coursewareId: string,
  activeOnly = false
): Promise<CoursewareLevelDto[]> {
  const qs = activeOnly ? '?activeOnly=true' : '';
  const res = await request<ApiResponse<CoursewareLevelDto[]>>(
    `/api/dream/v1/coursewares/${encodeURIComponent(coursewareId)}/levels${qs}`
  );
  return res.data ?? [];
}

export async function createCoursewareLevel(
  coursewareId: string,
  payload: CreateCoursewareLevelPayload
): Promise<CoursewareLevelDto> {
  const res = await request<ApiResponse<CoursewareLevelDto>>(
    `/api/dream/v1/coursewares/${encodeURIComponent(coursewareId)}/levels`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return res.data as CoursewareLevelDto;
}

export async function updateCoursewareLevel(
  coursewareId: string,
  levelId: string,
  payload: UpdateCoursewareLevelPayload
): Promise<CoursewareLevelDto> {
  const res = await request<ApiResponse<CoursewareLevelDto>>(
    `/api/dream/v1/coursewares/${encodeURIComponent(coursewareId)}/levels/${encodeURIComponent(levelId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
  return res.data as CoursewareLevelDto;
}

export async function deleteCoursewareLevel(
  coursewareId: string,
  levelId: string
): Promise<{ deleted: boolean }> {
  const res = await request<ApiResponse<{ deleted: boolean }>>(
    `/api/dream/v1/coursewares/${encodeURIComponent(coursewareId)}/levels/${encodeURIComponent(levelId)}`,
    {
      method: 'DELETE',
    }
  );
  return res.data ?? { deleted: true };
}

export async function listLearningProgress(
  targetType: LearningProgressTargetType,
  targetId: string
): Promise<LearningProgressDto[]> {
  const res = await request<ApiResponse<LearningProgressDto[]>>(
    `/api/dream/v1/learning-progress/${encodeURIComponent(targetType)}/${encodeURIComponent(targetId)}`
  );
  return res.data ?? [];
}

export async function bindLearningProgress(
  targetType: LearningProgressTargetType,
  targetId: string,
  payload: BindLearningProgressPayload
): Promise<LearningProgressDto> {
  const res = await request<ApiResponse<LearningProgressDto>>(
    `/api/dream/v1/learning-progress/${encodeURIComponent(targetType)}/${encodeURIComponent(targetId)}/bind`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return res.data as LearningProgressDto;
}

export async function updateLearningProgress(
  id: string,
  payload: UpdateLearningProgressPayload
): Promise<LearningProgressDto> {
  const res = await request<ApiResponse<LearningProgressDto>>(
    `/api/dream/v1/learning-progress/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
  return res.data as LearningProgressDto;
}

export async function removeLearningProgress(id: string): Promise<LearningProgressDto> {
  const res = await request<ApiResponse<LearningProgressDto>>(
    `/api/dream/v1/learning-progress/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    }
  );
  return res.data as LearningProgressDto;
}

/**
 * Compresses a courseware cover or sample image client-side to WebP (max 768px width, <= 1MB)
 * without upfront raw file size rejection, then uploads via presigned URL.
 */
export async function uploadCoursewareImageAsset(
  bizType: 'courseware_cover' | 'courseware_sample',
  file: File
): Promise<string> {
  const webpBlob = await compressImageToWebpMaxWidth(
    file,
    TEACHER_PHOTO_MAX_WIDTH_PX,
    MAX_GALLERY_WEBP_BYTES
  );
  const baseName = file.name.replace(/\.[^.]+$/, '') || bizType;
  const presigned = await getPresignedUploadUrl({
    bizType,
    contentType: 'image/webp',
    fileSizeBytes: webpBlob.size,
    fileName: `${baseName}.webp`,
  });
  await uploadFileToPresignedUrl(presigned.uploadUrl, webpBlob, 'image/webp');
  if (!presigned.publicUrl) {
    throw new Error('Upload succeeded but no public URL was returned');
  }
  return presigned.publicUrl;
}

/**
 * Extracts `matchedWords` when the backend rejects a class process note with
 * `409 PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED`.
 */
export function extractPrivacyConfirmWords(error: unknown): string[] | null {
  if (extractApiErrorCode(error) !== 'PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED') {
    return null;
  }
  const errObj = error as {
    matchedWords?: unknown;
    details?: { matchedWords?: unknown };
    response?: {
      data?: {
        matchedWords?: unknown;
        details?: { matchedWords?: unknown };
      };
    };
  };
  const candidates =
    errObj?.details?.matchedWords ??
    errObj?.matchedWords ??
    errObj?.response?.data?.matchedWords ??
    errObj?.response?.data?.details?.matchedWords;
  if (Array.isArray(candidates)) {
    return candidates.filter((item): item is string => typeof item === 'string');
  }
  return [];
}
