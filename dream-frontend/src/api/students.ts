/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { normalizeEmail, request, type ApiResponse } from './auth';

export type StudentRole = 'parent' | 'monitor' | 'teacher' | 'admin';
export type StudentProfileStatus = 'UNBOUND' | 'ACTIVE' | 'ARCHIVED';
export type StudentGender = 'male' | 'female' | 'undisclosed';

export interface PreferredScheduleSlotDto {
  weekday: number;
  startTime: string;
  endTime: string;
}

export interface ParentStudentDto {
  id: string;
  accountId: string | null;
  status: StudentProfileStatus;
  archiveReasonType: string | null;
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
  preferredScheduleSlots: PreferredScheduleSlotDto[];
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

export type StudentMonitorRelation = 'TRIAL_OWNER' | 'TEACHER' | 'HOLDER' | 'OWN_CHILD';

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

export interface StudentStatusLogDto {
  id: string;
  studentProfileId: string;
  fromStatus: StudentProfileStatus | null;
  toStatus: StudentProfileStatus;
  archiveReasonType: string | null;
  triggerSource: string;
  actorAccountId: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  traceId: string | null;
  createdAt: string;
}

export interface StudentDrawerDto {
  profile: RoleScopedStudentDto;
  statusLogs: StudentStatusLogDto[];
}

export interface AdminTrialSegmentsDto {
  pendingClaim: AdminStudentDto[];
  inTrial: AdminStudentDto[];
  converted: AdminStudentDto[];
  archived: AdminStudentDto[];
}

export interface NicknameAvailabilityDto {
  nickname: string;
  available: boolean;
  suggestions: string[];
}

export interface SelfClaimPreviewDto {
  profileId: string;
  nickname: string;
  age: number;
  gender: string;
}

export type SchedulePeriod =
  | 'MORNING_06_11'
  | 'NOON_10_15'
  | 'AFTERNOON_14_19'
  | 'EVENING_18_24';

export interface ScheduleSlotPreferenceInput {
  dayOfWeek: number;
  period: SchedulePeriod;
}

export interface CreateOfficialStudentPayload {
  realName?: string;
  englishName: string;
  surnameInitial: string;
  nicknameSuffix?: string;
  age: number;
  gender?: StudentGender;
  birthDate?: string | null;
  avatarKey?: string | null;
  contactInfo: string;
  classinQrKey?: string | null;
  preferredCourseTypeIds?: string[];
  preferredScheduleSlots?: ScheduleSlotPreferenceInput[];
}

export interface UpdateOfficialStudentPayload {
  realName?: string;
  age?: number;
  gender?: StudentGender;
  birthDate?: string | null;
  avatarKey?: string | null;
  contactInfo?: string;
  classinQrKey?: string | null;
  preferredCourseTypeIds?: string[];
}

export interface UpdateStaffStudentPayload {
  contactInfo?: string;
  classinQrKey?: string | null;
  avatarKey?: string | null;
  realName?: string;
  age?: number;
  gender?: StudentGender;
  preferredScheduleSlots?: ScheduleSlotPreferenceInput[];
}

export type CreateTrialStudentPayload =
  | (CreateOfficialStudentPayload & {
      trialContact?: string;
      classinQrKey?: string | null;
    })
  | {
      mode: 'quick';
      canonicalNickname: string;
      contactInfo: string;
      trialContact?: string;
      classinQrKey?: string | null;
    };

export interface StudentRoleVisibility {
  canSeeRealName: boolean;
  canSeeContactInfo: boolean;
  canEditContactInfo: boolean;
  canSeeTrialContact: boolean;
  canSeeSchedulePrefs: boolean;
  canSeeLogs: boolean;
  canClaimByEmail: boolean;
  canSelfClaim: boolean;
  canCreateOfficial: boolean;
  canCreateTrial: boolean;
}

export function getStudentRoleVisibility(role: StudentRole): StudentRoleVisibility {
  return {
    canSeeRealName: role !== 'teacher',
    canSeeContactInfo: role !== 'teacher',
    canEditContactInfo: role !== 'teacher',
    canSeeTrialContact: role === 'monitor' || role === 'admin',
    canSeeSchedulePrefs: role !== 'teacher',
    canSeeLogs: role === 'monitor' || role === 'admin',
    canClaimByEmail: role === 'monitor' || role === 'admin',
    canSelfClaim: role === 'parent',
    canCreateOfficial: role === 'parent',
    canCreateTrial: role === 'monitor' || role === 'admin',
  };
}

function unwrapData<T>(res: ApiResponse<T>): T {
  if (res.data === undefined) {
    throw new Error('Unexpected empty API response');
  }
  return res.data;
}

export async function listParentStudents(includeArchived = false): Promise<ParentStudentDto[]> {
  const query = includeArchived ? '?includeArchived=true' : '';
  const res = await request<ApiResponse<ParentStudentDto[]>>(
    `/api/dream/v1/parent/student-profiles${query}`
  );
  return res.data ?? [];
}

export async function createParentStudent(
  payload: CreateOfficialStudentPayload
): Promise<ParentStudentDto> {
  const res = await request<ApiResponse<ParentStudentDto>>('/api/dream/v1/parent/student-profiles', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return unwrapData(res);
}

export async function updateParentStudent(
  id: string,
  payload: UpdateOfficialStudentPayload
): Promise<ParentStudentDto> {
  const res = await request<ApiResponse<ParentStudentDto>>(
    `/api/dream/v1/parent/student-profiles/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
  return unwrapData(res);
}

export async function checkNicknameAvailability(
  nickname: string,
  excludeProfileId?: string
): Promise<NicknameAvailabilityDto> {
  const params = new URLSearchParams({ nickname });
  if (excludeProfileId && excludeProfileId.trim()) {
    params.set('excludeProfileId', excludeProfileId.trim());
  }
  const res = await request<ApiResponse<NicknameAvailabilityDto>>(
    `/api/dream/v1/parent/nicknames/availability?${params.toString()}`
  );
  return unwrapData(res);
}

export async function previewSelfClaim(
  nickname: string,
  contactLast4: string
): Promise<SelfClaimPreviewDto> {
  const res = await request<ApiResponse<SelfClaimPreviewDto>>(
    '/api/dream/v1/parent/student-profiles/claim/preview',
    {
      method: 'POST',
      body: JSON.stringify({ nickname, contactLast4 }),
    }
  );
  return unwrapData(res);
}

export async function confirmSelfClaim(
  nickname: string,
  contactLast4: string
): Promise<ParentStudentDto> {
  const res = await request<ApiResponse<ParentStudentDto>>(
    '/api/dream/v1/parent/student-profiles/claim',
    {
      method: 'POST',
      body: JSON.stringify({ nickname, contactLast4 }),
    }
  );
  return unwrapData(res);
}

export async function deleteParentStudent(id: string): Promise<void> {
  await request<unknown>(`/api/dream/v1/parent/student-profiles/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function deleteStaffStudent(role: 'monitor' | 'admin', id: string): Promise<void> {
  await request<unknown>(
    `/api/dream/v1/${role}/student-profiles/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    }
  );
}

export async function listMonitorStudents(): Promise<MonitorStudentDto[]> {
  const res = await request<ApiResponse<MonitorStudentDto[]>>('/api/dream/v1/monitor/students');
  return res.data ?? [];
}

export async function listMonitorTrialStudents(): Promise<MonitorStudentDto[]> {
  const res = await request<ApiResponse<MonitorStudentDto[]>>(
    '/api/dream/v1/monitor/trial-students'
  );
  return res.data ?? [];
}

export async function createMonitorTrialStudent(
  payload: CreateTrialStudentPayload
): Promise<MonitorStudentDto> {
  const res = await request<ApiResponse<MonitorStudentDto>>(
    '/api/dream/v1/monitor/trial-students',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return unwrapData(res);
}

export async function listAdminStudents(): Promise<AdminStudentDto[]> {
  const res = await request<ApiResponse<AdminStudentDto[]>>('/api/dream/v1/admin/students');
  return res.data ?? [];
}

export async function listAdminTrialSegments(): Promise<AdminTrialSegmentsDto> {
  const res = await request<ApiResponse<AdminTrialSegmentsDto>>(
    '/api/dream/v1/admin/trial-students'
  );
  return res.data ?? { pendingClaim: [], inTrial: [], converted: [], archived: [] };
}

export async function createAdminTrialStudent(
  payload: CreateTrialStudentPayload
): Promise<AdminStudentDto> {
  const res = await request<ApiResponse<AdminStudentDto>>('/api/dream/v1/admin/trial-students', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return unwrapData(res);
}

export async function updateMonitorStudent(
  id: string,
  payload: UpdateStaffStudentPayload
): Promise<MonitorStudentDto> {
  const res = await request<ApiResponse<MonitorStudentDto>>(
    `/api/dream/v1/monitor/student-profiles/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
  return unwrapData(res);
}

export async function updateAdminStudent(
  id: string,
  payload: UpdateStaffStudentPayload
): Promise<AdminStudentDto> {
  const res = await request<ApiResponse<AdminStudentDto>>(
    `/api/dream/v1/admin/student-profiles/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
  return unwrapData(res);
}

export async function updateStaffStudentNickname(
  role: 'monitor' | 'admin',
  id: string,
  nickname: string
): Promise<MonitorStudentDto | AdminStudentDto> {
  const res = await request<ApiResponse<MonitorStudentDto | AdminStudentDto>>(
    `/api/dream/v1/${role}/student-profiles/${encodeURIComponent(id)}/nickname`,
    {
      method: 'PATCH',
      body: JSON.stringify({ nickname }),
    }
  );
  return unwrapData(res);
}

export async function listTeacherStudents(): Promise<TeacherStudentDto[]> {
  const res = await request<ApiResponse<TeacherStudentDto[]>>('/api/dream/v1/teacher/students');
  return res.data ?? [];
}

export async function claimByEmail(
  role: 'monitor' | 'admin',
  id: string,
  email: string
): Promise<MonitorStudentDto> {
  const res = await request<ApiResponse<MonitorStudentDto>>(
    `/api/dream/v1/${role}/student-profiles/${encodeURIComponent(id)}/claim-by-email`,
    {
      method: 'POST',
      body: JSON.stringify({ email: normalizeEmail(email) }),
    }
  );
  return unwrapData(res);
}

export async function archiveStudent(
  role: 'parent' | 'monitor' | 'admin',
  id: string
): Promise<ParentStudentDto> {
  const res = await request<ApiResponse<ParentStudentDto>>(
    `/api/dream/v1/${role}/student-profiles/${encodeURIComponent(id)}/archive`,
    { method: 'POST' }
  );
  return unwrapData(res);
}

export async function reactivateStudent(
  role: 'parent' | 'monitor' | 'admin',
  id: string
): Promise<ParentStudentDto> {
  const res = await request<ApiResponse<ParentStudentDto>>(
    `/api/dream/v1/${role}/student-profiles/${encodeURIComponent(id)}/reactivate`,
    { method: 'POST' }
  );
  return unwrapData(res);
}

export async function getStudentDrawer(
  role: StudentRole,
  id: string
): Promise<StudentDrawerDto> {
  const res = await request<ApiResponse<StudentDrawerDto>>(
    `/api/dream/v1/${role}/student-profiles/${encodeURIComponent(id)}/drawer`
  );
  return unwrapData(res);
}

export async function updateStudentNote(
  role: StudentRole,
  id: string,
  studentNote: string,
  noteVersion: number
): Promise<RoleScopedStudentDto> {
  const res = await request<ApiResponse<RoleScopedStudentDto>>(
    `/api/dream/v1/${role}/student-profiles/${encodeURIComponent(id)}/note`,
    {
      method: 'PATCH',
      body: JSON.stringify({ studentNote, noteVersion }),
    }
  );
  return unwrapData(res);
}

export async function getStudentLogs(
  role: 'monitor' | 'admin',
  id: string
): Promise<StudentStatusLogDto[]> {
  const res = await request<ApiResponse<StudentStatusLogDto[]>>(
    `/api/dream/v1/${role}/student-profiles/${encodeURIComponent(id)}/logs`
  );
  return res.data ?? [];
}
