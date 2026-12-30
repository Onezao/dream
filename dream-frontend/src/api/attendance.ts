/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { request } from './auth';

export type Under3hDisposition = 'LENIENT_RETURN' | 'STUDENT_ABSENT_DEDUCT';
export type AttendanceExceptionAction =
  | 'STUDENT_ABSENT'
  | 'TEACHER_ABSENT'
  | 'TEACHER_LATE'
  | 'TEACHER_EARLY_LEAVE'
  | 'RESTORE_NORMAL';

export interface OneOnOneLeavePayload {
  timeslotIds: string[];
  under3hDisposition?: Under3hDisposition;
  reason?: string;
  confirmPostStart?: boolean;
}

export interface OneOnOneLeaveResponse {
  processedTimeslotIds: string[];
  disposition: 'UNSCHEDULED' | 'STUDENT_ABSENT_DEDUCT';
  operationRecordId: string;
  isCrossGroupRescue: boolean;
}

export interface SameTeacherMovePayload {
  timeslotIds: string[];
  targetLessonDate: string;
  targetSlotStartAt: string;
  reason?: string;
  confirmPostStart?: boolean;
}

export interface SameTeacherMoveResponse {
  movedTimeslotIds: string[];
  operationRecordId: string;
  isCrossGroupRescue: boolean;
}

export interface ChangeStudentPayload {
  timeslotId: string;
  targetStudentProfileId: string;
  crossFamilyNote?: string;
  confirmPostStart?: boolean;
}

export interface ChangeStudentResponse {
  timeslotId: string;
  actualStudentProfileId: string;
  isCrossFamily: boolean;
  operationRecordId: string;
}

export interface HandoffNoteItem {
  targetType: 'STUDENT' | 'CLASS';
  targetKey: string;
  processNote?: string;
  studentNote?: string;
  confirmMatchedWords?: string[];
}

export interface TeacherLeaveHandoffTarget {
  targetType: 'STUDENT' | 'CLASS';
  targetId: string;
  displayName: string;
  slotStarts: string[];
}

export type TeacherLeaveDaySlotStatus = 'AVAILABLE' | 'BOOKED' | 'LEAVE' | 'LOCKED' | 'REST';

export interface TeacherLeaveDaySlotItem {
  slotStartAt: string;
  slotEndAt: string;
  status: TeacherLeaveDaySlotStatus;
  targetSummary?: string;
}

export interface TeacherLeaveHandoffContextResponse {
  targets: TeacherLeaveHandoffTarget[];
  daySlots: TeacherLeaveDaySlotItem[];
}

export interface StudentRecentChangeStatsResponse {
  leaveCount30d: number;
  under3hCount30d: number;
}

export interface TeacherLeavePayload {
  teacherId: string;
  lessonDate: string;
  slotStartAts: string[];
  reason: string;
  handoffNotes?: HandoffNoteItem[];
  confirmPostStart?: boolean;
}

export interface TeacherLeaveResponse {
  leaveRequestId: string | null;
  affectedTimeslotIds: string[];
  idleSlotStarts: string[];
  ticketIds: string[];
}

export interface TeacherResumePayload {
  teacherId: string;
  lessonDate: string;
  slotStartAts: string[];
}

export interface TeacherResumeResponse {
  resumedTimeslotIds: string[];
  skippedAssignedTimeslotIds: string[];
  restoredIdleSlots: string[];
}

export interface MarkAttendanceExceptionPayload {
  timeslotId: string;
  action: AttendanceExceptionAction;
  reason?: string;
}

export interface MarkAttendanceExceptionResponse {
  timeslotId: string;
  action: AttendanceExceptionAction;
  attributedTeacherId: string | null;
  anomalyId: string | null;
  operationRecordId: string;
}

export interface OperationRecordDisplayDto {
  lessonDate: string | null;
  slotStartAt: string | null;
  slotEndAt: string | null;
  slotCount: number | null;
  slotKind: string | null;
  studentNickname: string | null;
  teacherName: string | null;
  subTeacherName: string | null;
  className: string | null;
  classShortName: string | null;
  responsibility: string | null;
  targetDate: string | null;
  targetSlotStartAt: string | null;
  targetStudentNickname: string | null;
  isCrossFamily: boolean;
  returnedToPool: boolean;
  counts: Record<string, number> | null;
  legacyFallbackText: string | null;
}

export interface OperationRecordNavigation {
  studentProfileId?: string | null;
  classId?: string | null;
  teacherId?: string | null;
  timeslotId?: string | null;
  lessonDate?: string | null;
}

export interface OperationRecordItem {
  id: string;
  operatorId: string;
  operatorName: string;
  operatorRole: string;
  actionType: string;
  cardVariant?: string;
  targetSummary: string;
  detailSummary: string;
  responsibleTeacherId: string | null;
  isUnder3h: boolean;
  isPostStart?: boolean;
  isCrossGroupRescue: boolean;
  isCrossHighTier: boolean;
  origOwnerName: string | null;
  reason: string | null;
  createdAt: string;
  display?: OperationRecordDisplayDto;
  navigation: OperationRecordNavigation;
}

export interface MonitorRecordFacet {
  operatorId: string;
  operatorName: string;
  count: number;
}

export interface OperationRecordsResponse {
  items: OperationRecordItem[];
  total: number;
  page: number;
  pageSize: number;
  monitorFacets: MonitorRecordFacet[];
}

export interface AttendanceAnomalyItem {
  id: string;
  recordDomain: 'TEACHER' | 'STUDENT';
  teacherId: string | null;
  studentProfileId: string | null;
  timeslotId: string;
  slotKind: string;
  anomalyType: string;
  timeWindowBucket: string;
  hoursBeforeStart: number;
  isIrregularCounted: boolean;
  weekStartDate: string;
  sourceRole: string;
  operatorId: string;
  reason: string;
  dispositionResult: string | null;
  status: 'ACTIVE' | 'REVOKED';
  createdAt: string;
}

export type TeacherHistoryFulfillmentType = 'NORMAL' | 'SUB_COVER' | 'SUBBED' | 'EXCEPTION';

export type TeachingHistoryBadgeState =
  | 'PENDING_REPORT'
  | 'REPORT_DRAFT'
  | 'REPORT_READY'
  | 'PAID'
  | 'NOT_PAYABLE';

export interface TeachingHistorySettlementBadge {
  state: TeachingHistoryBadgeState;
  isoWeekCode: string | null;
  salaryReportId: string | null;
}

export interface TeachingHistoryGroupedCard {
  groupKey: string;
  lessonDate: string;
  startSlot: string;
  endSlot: string;
  slotCount: number;
  timeslotIds: string[];
  primaryTimeslotId: string;
  slotKind: 'ONE_ON_ONE' | 'GROUP';
  studentProfileId: string | null;
  studentEnglishName: string | null;
  classId: string | null;
  className: string | null;
  fulfillmentType: TeacherHistoryFulfillmentType;
  status: string;
  isEditable: boolean;
  completedAt: string | null;
  studentNote: string | null;
  processNote: string | null;
  settlement: TeachingHistorySettlementBadge;
}

export interface TeachingHistoryResponse {
  items: TeachingHistoryGroupedCard[];
  totalGrouped: number;
  hasMore: boolean;
  summaryStats: {
    normalCount: number;
    subCoverCount: number;
    subbedCount: number;
    exceptionCount: number;
    billableCount: number;
  };
}

export async function submitOneOnOneLeave(
  payload: OneOnOneLeavePayload
): Promise<OneOnOneLeaveResponse> {
  return request<OneOnOneLeaveResponse>('/api/dream/v1/attendance/1v1-leave', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function moveSameTeacher(
  payload: SameTeacherMovePayload
): Promise<SameTeacherMoveResponse> {
  return request<SameTeacherMoveResponse>('/api/dream/v1/attendance/same-teacher-move', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function changeStudent(
  payload: ChangeStudentPayload
): Promise<ChangeStudentResponse> {
  return request<ChangeStudentResponse>('/api/dream/v1/attendance/change-student', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function submitTeacherLeave(
  payload: TeacherLeavePayload
): Promise<TeacherLeaveResponse> {
  return request<TeacherLeaveResponse>('/api/dream/v1/attendance/teacher-leave', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function getTeacherLeaveHandoffContext(params: {
  teacherId: string;
  lessonDate: string;
}): Promise<TeacherLeaveHandoffContextResponse> {
  const sp = new URLSearchParams();
  sp.set('teacherId', params.teacherId);
  sp.set('lessonDate', params.lessonDate);
  return request<TeacherLeaveHandoffContextResponse>(
    `/api/dream/v1/attendance/teacher-leave/handoff-context?${sp.toString()}`
  );
}

export async function getStudentRecentChangeStats(
  studentProfileId: string
): Promise<StudentRecentChangeStatsResponse> {
  return request<StudentRecentChangeStatsResponse>(
    `/api/dream/v1/attendance/students/${encodeURIComponent(studentProfileId)}/recent-change-stats`
  );
}

export async function resumeTeacherLeave(
  payload: TeacherResumePayload
): Promise<TeacherResumeResponse> {
  return request<TeacherResumeResponse>('/api/dream/v1/attendance/teacher-leave/resume', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface ReleasePendingTimeslotsPayload {
  timeslotIds: string[];
  reason?: string;
}

export interface ReleasePendingTimeslotsResponse {
  timeslotId: string;
  ticketId: string;
  timeslotIds: string[];
  ticketIds: string[];
  releasedCount: number;
  operationRecordId: string;
}

export async function releasePendingTimeslots(
  payload: ReleasePendingTimeslotsPayload
): Promise<ReleasePendingTimeslotsResponse> {
  return request<ReleasePendingTimeslotsResponse>(
    '/api/dream/v1/attendance/pending-release',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function releasePendingTimeslot(payload: {
  timeslotId: string;
  reason?: string;
}): Promise<{ timeslotId: string; ticketId: string }> {
  const result = await releasePendingTimeslots({
    timeslotIds: [payload.timeslotId],
    ...(payload.reason !== undefined ? { reason: payload.reason } : {}),
  });
  return {
    timeslotId: result.timeslotId,
    ticketId: result.ticketId,
  };
}

export async function markAttendanceException(
  payload: MarkAttendanceExceptionPayload
): Promise<MarkAttendanceExceptionResponse> {
  return request<MarkAttendanceExceptionResponse>('/api/dream/v1/attendance/mark-exception', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function listOperationRecords(params?: {
  from?: string;
  to?: string;
  category?: 'SUBSTITUTION' | 'LEAVE_RESCHEDULE' | 'ANOMALY' | 'SCHEDULING';
  sort?: 'newest' | 'oldest';
  monitorId?: string;
  page?: number;
  pageSize?: number;
}): Promise<OperationRecordsResponse> {
  const sp = new URLSearchParams();
  if (params?.from) sp.set('from', params.from);
  if (params?.to) sp.set('to', params.to);
  if (params?.category) sp.set('category', params.category);
  if (params?.sort) sp.set('sort', params.sort);
  if (params?.monitorId) sp.set('monitorId', params.monitorId);
  if (params?.page) sp.set('page', String(params.page));
  if (params?.pageSize) sp.set('pageSize', String(params.pageSize));
  const qs = sp.toString();
  return request<OperationRecordsResponse>(
    `/api/dream/v1/attendance/operation-records${qs ? `?${qs}` : ''}`
  );
}

export async function listAttendanceAnomalies(params?: {
  teacherId?: string;
  domain?: 'TEACHER' | 'STUDENT';
  weekStart?: string;
}): Promise<{ items: AttendanceAnomalyItem[] }> {
  const sp = new URLSearchParams();
  if (params?.teacherId) sp.set('teacherId', params.teacherId);
  if (params?.domain) sp.set('domain', params.domain);
  if (params?.weekStart) sp.set('weekStart', params.weekStart);
  const qs = sp.toString();
  return request<{ items: AttendanceAnomalyItem[] }>(
    `/api/dream/v1/attendance/anomalies${qs ? `?${qs}` : ''}`
  );
}

export async function listTeacherTeachingHistory(params?: {
  range?: string;
  studentProfileId?: string;
  fulfillmentType?: TeacherHistoryFulfillmentType;
  offset?: number;
  limit?: number;
}): Promise<TeachingHistoryResponse> {
  const sp = new URLSearchParams();
  if (params?.range) sp.set('range', params.range);
  if (params?.studentProfileId) sp.set('studentProfileId', params.studentProfileId);
  if (params?.fulfillmentType) sp.set('fulfillmentType', params.fulfillmentType);
  if (params?.offset !== undefined) sp.set('offset', String(params.offset));
  if (params?.limit !== undefined) sp.set('limit', String(params.limit));
  const qs = sp.toString();
  return request<TeachingHistoryResponse>(
    `/api/dream/v1/teacher/teaching-history${qs ? `?${qs}` : ''}`
  );
}

export async function updateTeacherHistoryNotes(
  timeslotId: string,
  payload: {
    studentNote?: string;
    processNote?: string;
    coursewareLevelId?: string;
    confirmMatchedWords?: string[];
  }
): Promise<{ timeslotId: string; updated: boolean }> {
  return request<{ timeslotId: string; updated: boolean }>(
    `/api/dream/v1/teacher/teaching-history/${encodeURIComponent(timeslotId)}/notes`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}
