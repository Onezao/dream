/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { request } from './auth';

export type CalendarCellColor =
  | 'ORANGE_FIXED'
  | 'YELLOW_TEMP'
  | 'BLUE_SUBBED'
  | 'PURPLE_SUB_COVER'
  | 'TEAL_GROUP'
  | 'RED_LEAVE'
  | 'RED_LEAVE_PENDING'
  | 'GRAY_OFF'
  | 'GREEN_OPEN'
  | 'GRAY_GROUP_OCCUPIED'
  | 'RENEWAL_HOLD';

export type SlotOverrideAction =
  | 'OPEN'
  | 'RESTORE_OFF'
  | 'LOCK'
  | 'UNLOCK'
  | 'LEAVE'
  | 'CANCEL_LEAVE';

export interface PendingPriceScheduleSummary {
  effectiveDate: string;
  toPriceTierId: string;
  toPricePoints: number;
}

export interface CalendarGridCellDto {
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  color: CalendarCellColor;
  spanRows: 1 | 2;
  coveredByPrevSlot?: boolean;
  timeslotId?: string;
  orderId?: string;
  scheduleKind?: 'FIXED' | 'TEMP' | null;
  leaveState?: 'NONE' | 'PENDING_REASSIGN';
  studentProfileId?: string | null;
  classId?: string | null;
  classShortName?: string | null;
  monitorDisplayName?: string | null;
  isGroupHold?: boolean;
  isReadOnly?: boolean;
  subRole?: 'ORIGINAL' | 'COVER' | null;
}

export interface FoldedGapDto {
  startAt: string;
  endAt: string;
  slotCount: number;
}

export interface StudentUnscheduledSummaryItem {
  priceTierPoints: number;
  extraPrepFeePoints: 0 | 10;
  count: number;
}

export interface CalendarWeekGridDto {
  weekStartDate: string;
  weekEndDate: string;
  cycleIndex: number;
  weekInCycle: number;
  minTimeSlot: string;
  maxTimeSlot: string;
  visibleTimeSlots: string[];
  foldedGaps: FoldedGapDto[];
  days: Array<{
    lessonDate: string;
    weekday: number;
    cells: Record<string, CalendarGridCellDto>;
  }>;
  unscheduledSummary?: StudentUnscheduledSummaryItem[];
  pendingPriceSchedule?: PendingPriceScheduleSummary | null;
  resignationDate?: string | null;
  teacherMeta?: {
    teacherId: string;
    displayName: string;
    priceTierPoints: number | null;
    monitorProfileId: string | null;
  } | null;
}

export type DispatchAnomalyType =
  | 'PENDING_REASSIGN'
  | 'EMERGENCY_RESCUE'
  | 'ATTENDANCE_ANOMALY';

export interface TodayDispatchItemDto {
  timeslotId: string;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAt: string | null;
  lessonEndAt: string | null;
  slotKind: 'ONE_ON_ONE' | 'GROUP';
  status: string;
  leaveState: 'NONE' | 'PENDING_REASSIGN';
  originalTeacherId: string | null;
  currentTeacherId: string | null;
  studentProfileId: string | null;
  classId: string | null;
  monitorProfileId: string | null;
  monitorDisplayName: string | null;
  anomalyType: DispatchAnomalyType | null;
}

export interface TodayDispatchDto {
  lessonDate: string;
  dayOffset: number;
  isReadOnlyHistory: boolean;
  viewMode: 'TEACHER' | 'STUDENT_CLASS';
  anomalies: TodayDispatchItemDto[];
  items: TodayDispatchItemDto[];
}

export interface SlotOverrideDto {
  id: string;
  teacherId: string;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  overrideType: 'TEMP_OPEN' | 'LOCKED_UNAVAILABLE' | 'LEAVE_UNAVAILABLE';
  sourceBefore: 'TEMPLATE' | 'TEMP_OPEN' | null;
  reason: string | null;
}

export function getTeacherWeekGrid(params: {
  teacherId: string;
  cycleOffset?: number;
  weekIndex?: number;
  anchorDate?: string;
}): Promise<CalendarWeekGridDto> {
  const qs = new URLSearchParams({ teacherId: params.teacherId });
  if (params.cycleOffset !== undefined) qs.set('cycleOffset', String(params.cycleOffset));
  if (params.weekIndex !== undefined) qs.set('weekIndex', String(params.weekIndex));
  if (params.anchorDate) qs.set('anchorDate', params.anchorDate);
  return request<CalendarWeekGridDto>(`/api/dream/v1/calendar/teacher-week?${qs.toString()}`);
}

export function getStudentWeekGrid(params: {
  studentProfileId: string;
  cycleOffset?: number;
  weekIndex?: number;
  anchorDate?: string;
}): Promise<CalendarWeekGridDto> {
  const qs = new URLSearchParams({ studentProfileId: params.studentProfileId });
  if (params.cycleOffset !== undefined) qs.set('cycleOffset', String(params.cycleOffset));
  if (params.weekIndex !== undefined) qs.set('weekIndex', String(params.weekIndex));
  if (params.anchorDate) qs.set('anchorDate', params.anchorDate);
  return request<CalendarWeekGridDto>(`/api/dream/v1/calendar/student-week?${qs.toString()}`);
}

export function getGroupClassWeekGrid(params: {
  classId: string;
  cycleOffset?: number;
  weekIndex?: number;
  anchorDate?: string;
}): Promise<CalendarWeekGridDto> {
  const qs = new URLSearchParams({ classId: params.classId });
  if (params.cycleOffset !== undefined) qs.set('cycleOffset', String(params.cycleOffset));
  if (params.weekIndex !== undefined) qs.set('weekIndex', String(params.weekIndex));
  if (params.anchorDate) qs.set('anchorDate', params.anchorDate);
  return request<CalendarWeekGridDto>(`/api/dream/v1/calendar/group-class-week?${qs.toString()}`);
}

export function getTodayDispatch(params: {
  dayOffset?: number;
  viewMode?: 'TEACHER' | 'STUDENT_CLASS';
  keyword?: string;
  onlyAnomaly?: boolean;
}): Promise<TodayDispatchDto> {
  const qs = new URLSearchParams();
  if (params.dayOffset !== undefined) qs.set('dayOffset', String(params.dayOffset));
  if (params.viewMode) qs.set('viewMode', params.viewMode);
  if (params.keyword?.trim()) qs.set('keyword', params.keyword.trim());
  if (params.onlyAnomaly !== undefined) qs.set('onlyAnomaly', String(params.onlyAnomaly));
  const query = qs.toString();
  return request<TodayDispatchDto>(
    `/api/dream/v1/calendar/today-dispatch${query ? `?${query}` : ''}`
  );
}

export function upsertSlotOverride(payload: {
  teacherId: string;
  lessonDate: string;
  slotStartAt: string;
  action: SlotOverrideAction;
  reason?: string;
}): Promise<{ override: SlotOverrideDto | null }> {
  return request<{ override: SlotOverrideDto | null }>('/api/dream/v1/calendar/overrides', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}
