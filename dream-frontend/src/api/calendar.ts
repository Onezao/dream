/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { request } from './auth';
import {
  hydrateCalendarWeekGrid,
  hydrateTodayDispatch,
  type CompactCalendarWeekGridPayload,
  type CompactTodayDispatchPayload,
} from '../utils/calendarHydration';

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
  | 'RENEWAL_HOLD'
  | 'PRE_SCHEDULE_FIXED_HOLD'
  | 'PRE_SCHEDULE_TEMP_HOLD'
  | 'GRAY_EXPIRED';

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

export interface CalendarCellCoursewareDto {
  coursewareId: string;
  title: string | null;
  coverKey: string | null;
  levelId: string | null;
  levelNameEn: string | null;
  sampleImageKeys: string[];
  processNote: string;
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
  studentEnglishName?: string | null;
  studentNickname?: string | null;
  teacherShortName?: string | null;
  originalTeacherId?: string | null;
  currentTeacherId?: string | null;
  originalTeacherName?: string | null;
  currentTeacherName?: string | null;
  status?: string | null;
  lessonStartAt?: string | null;
  canAnomalyRefund?: boolean;
  attendanceMark?: string | null;
  isNearUnder3h?: boolean;
  isTempOpen?: boolean;
  isLocked?: boolean;
  isGroupArchivedReadOnly?: boolean;
  coursewareTitle?: string | null;
  coursewareUrl?: string | null;
  processNote?: string | null;
  coursewares?: CalendarCellCoursewareDto[];
  studentNote?: string | null;
  teacherClassinQrKey?: string | null;
  classId?: string | null;
  classShortName?: string | null;
  className?: string | null;
  monitorDisplayName?: string | null;
  isGroupHold?: boolean;
  preScheduleKind?: 'FIXED' | 'TEMP' | null;
  overdueCancelAt?: string | null;
  hasProof?: boolean;
  isReadOnly?: boolean;
  subRole?: 'ORIGINAL' | 'COVER' | null;
  monitorProfileId?: string | null;
  monitorWechatQrKey?: string | null;
  ticketId?: string | null;
  conflictReason?: string | null;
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

export interface GroupClassGridMetaDto {
  classId: string;
  className: string;
  shortName: string;
  unscheduledCount: number;
  isArchivedReadOnly: boolean;
  leadTeacherId: string | null;
  leadTeacherName: string | null;
}

export interface MonitorTeacherWeeklyLoadItem {
  teacherId: string;
  displayName: string;
  priceTierPoints: number | null;
  status: string;
  resignationDate: string | null;
  weeklyBookedCount: number;
  weeklyCapacity: number;
}

export interface UndoableBatchSlotDto {
  timeslotId: string;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
}

export interface LatestUndoableFixedBatchDto {
  batchId: string;
  teacherId: string;
  teacherDisplayName: string;
  studentProfileId: string;
  studentNickname: string;
  createdAt: string;
  expiresAt: string;
  originalScheduledCount: number;
  undoableCount: number;
  skippedCount: number;
  hasUnder3h: boolean;
  replacedRenewalOrderId: string | null;
  undoableSlots: UndoableBatchSlotDto[];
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
    status?: string;
  } | null;
  serverNowMs: number;
  isArchivedReadOnly?: boolean;
  dateEffectivePriceMap?: Record<string, number>;
  groupMeta?: GroupClassGridMetaDto | null;
  latestUndoableFixedBatch?: LatestUndoableFixedBatchDto | null;
}

export type DispatchScope = 'MANAGED' | 'ALL';

export type DispatchAttendanceMark =
  | 'STUDENT_ABSENT'
  | 'TEACHER_ABSENT'
  | 'TEACHER_LATE'
  | 'TEACHER_EARLY_LEAVE';

export type TodayDispatchCellColor =
  | 'GREEN_OPEN'
  | 'ORANGE_FIXED'
  | 'YELLOW_TEMP'
  | 'BLUE_SUBBED'
  | 'PURPLE_SUB_COVER'
  | 'RED_LEAVE_PENDING'
  | 'RED_LEAVE'
  | 'TEAL_GROUP'
  | 'RENEWAL_HOLD'
  | 'PRE_SCHEDULE_FIXED_HOLD'
  | 'PRE_SCHEDULE_TEMP_HOLD'
  | 'GRAY_LOCKED'
  | 'GRAY_OFF'
  | 'GRAY_EXPIRED';

export type DispatchAnomalyType =
  | 'PENDING_REASSIGN'
  | 'EMERGENCY_RESCUE'
  | 'ATTENDANCE_ANOMALY';

export interface TodayDispatchCellDto {
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  color: TodayDispatchCellColor;
  spanRows: 1 | 2;
  coveredByPrevSlot?: boolean;
  timeslotId?: string | null;
  slotKind?: 'ONE_ON_ONE' | 'GROUP' | null;
  scheduleKind?: 'FIXED' | 'TEMP' | null;
  status?: string | null;
  leaveState?: 'NONE' | 'PENDING_REASSIGN' | null;
  originalTeacherId?: string | null;
  currentTeacherId?: string | null;
  originalTeacherName?: string | null;
  currentTeacherName?: string | null;
  studentProfileId?: string | null;
  studentNickname?: string | null;
  classId?: string | null;
  classShortName?: string | null;
  className?: string | null;
  monitorProfileId?: string | null;
  monitorDisplayName?: string | null;
  isCrossGroupMasked?: boolean;
  isCrossGroupRescue?: boolean;
  canAnomalyRefund?: boolean;
  attendanceMark?: DispatchAttendanceMark | null;
  isNearUnder3h?: boolean;
  anomalyType?: DispatchAnomalyType | null;
  ticketId?: string | null;
  isGroupHold?: boolean;
  orderId?: string | null;
}

export interface TodayDispatchTeacherColumnDto {
  teacherId: string;
  displayName: string;
  shortName: string;
  monitorProfileId: string | null;
  monitorDisplayName: string | null;
  priceTierPoints: number | null;
  weeklyBookedCount: number;
  isManagedByActor: boolean;
  abnormalCount: number;
  earliestAbnormalSlot: string | null;
  cells: Record<string, TodayDispatchCellDto>;
}

export interface TodayDispatchStudentColumnDto {
  studentProfileId: string;
  nickname: string;
  monitorProfileId: string | null;
  monitorDisplayName: string | null;
  abnormalCount: number;
  earliestAbnormalSlot: string | null;
  cells: Record<string, TodayDispatchCellDto>;
}

export interface TodayDispatchClassColumnDto {
  classId: string;
  shortName: string;
  name: string;
  monitorProfileId: string | null;
  monitorDisplayName: string | null;
  isOwnClass: boolean;
  abnormalCount: number;
  earliestAbnormalSlot: string | null;
  cells: Record<string, TodayDispatchCellDto>;
}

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
  originalTeacherName?: string | null;
  currentTeacherName?: string | null;
  studentNickname?: string | null;
  classShortName?: string | null;
  className?: string | null;
  scheduleKind?: 'FIXED' | 'TEMP' | null;
  attendanceMark?: DispatchAttendanceMark | null;
  isNearUnder3h?: boolean;
  ticketId?: string | null;
  isCrossGroupMasked?: boolean;
  isCrossGroupRescue?: boolean;
  canAnomalyRefund?: boolean;
}

export interface TodayDispatchDto {
  lessonDate: string;
  dayOffset: number;
  isReadOnlyHistory: boolean;
  viewMode: 'TEACHER' | 'STUDENT_CLASS';
  serverNowUtc8: string;
  serverNowHm: string;
  serverNowMs: number;
  scope: DispatchScope;
  visibleTimeSlots: string[];
  teachers: TodayDispatchTeacherColumnDto[];
  students: TodayDispatchStudentColumnDto[];
  groupClasses: TodayDispatchClassColumnDto[];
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

export async function getTeacherWeekGrid(params: {
  teacherId: string;
  cycleOffset?: number;
  weekIndex?: number;
  anchorDate?: string;
  studentProfileId?: string;
  bookingMode?: 'PARENT_TEACHER_PICK';
}): Promise<CalendarWeekGridDto> {
  const qs = new URLSearchParams({ teacherId: params.teacherId, compact: '1' });
  if (params.cycleOffset !== undefined) qs.set('cycleOffset', String(params.cycleOffset));
  if (params.weekIndex !== undefined) qs.set('weekIndex', String(params.weekIndex));
  if (params.anchorDate) qs.set('anchorDate', params.anchorDate);
  if (params.studentProfileId) qs.set('studentProfileId', params.studentProfileId);
  if (params.bookingMode) qs.set('bookingMode', params.bookingMode);
  const payload = await request<CalendarWeekGridDto | CompactCalendarWeekGridPayload>(
    `/api/dream/v1/calendar/teacher-week?${qs.toString()}`
  );
  return hydrateCalendarWeekGrid(payload);
}

export function getMonitorTeachersLoad(
  weekStart?: string
): Promise<{ items: MonitorTeacherWeeklyLoadItem[] }> {
  const qs = new URLSearchParams();
  if (weekStart) qs.set('weekStart', weekStart);
  const query = qs.toString();
  return request<{ items: MonitorTeacherWeeklyLoadItem[] }>(
    `/api/dream/v1/calendar/monitor-teachers-load${query ? `?${query}` : ''}`
  );
}

export async function getStudentWeekGrid(params: {
  studentProfileId: string;
  cycleOffset?: number;
  weekIndex?: number;
  anchorDate?: string;
}): Promise<CalendarWeekGridDto> {
  const qs = new URLSearchParams({ studentProfileId: params.studentProfileId, compact: '1' });
  if (params.cycleOffset !== undefined) qs.set('cycleOffset', String(params.cycleOffset));
  if (params.weekIndex !== undefined) qs.set('weekIndex', String(params.weekIndex));
  if (params.anchorDate) qs.set('anchorDate', params.anchorDate);
  const payload = await request<CalendarWeekGridDto | CompactCalendarWeekGridPayload>(
    `/api/dream/v1/calendar/student-week?${qs.toString()}`
  );
  return hydrateCalendarWeekGrid(payload);
}

export async function getGroupClassWeekGrid(params: {
  classId: string;
  cycleOffset?: number;
  weekIndex?: number;
  anchorDate?: string;
}): Promise<CalendarWeekGridDto> {
  const qs = new URLSearchParams({ classId: params.classId, compact: '1' });
  if (params.cycleOffset !== undefined) qs.set('cycleOffset', String(params.cycleOffset));
  if (params.weekIndex !== undefined) qs.set('weekIndex', String(params.weekIndex));
  if (params.anchorDate) qs.set('anchorDate', params.anchorDate);
  const payload = await request<CalendarWeekGridDto | CompactCalendarWeekGridPayload>(
    `/api/dream/v1/calendar/group-class-week?${qs.toString()}`
  );
  return hydrateCalendarWeekGrid(payload);
}

export async function getTodayDispatch(params: {
  dayOffset?: number;
  viewMode?: 'TEACHER' | 'STUDENT_CLASS';
  scope?: DispatchScope;
  keyword?: string;
  onlyAnomaly?: boolean;
}): Promise<TodayDispatchDto> {
  const qs = new URLSearchParams({ compact: '1' });
  if (params.dayOffset !== undefined) qs.set('dayOffset', String(params.dayOffset));
  if (params.viewMode) qs.set('viewMode', params.viewMode);
  if (params.scope) qs.set('scope', params.scope);
  if (params.keyword?.trim()) qs.set('keyword', params.keyword.trim());
  if (params.onlyAnomaly !== undefined) qs.set('onlyAnomaly', String(params.onlyAnomaly));
  const query = qs.toString();
  const payload = await request<TodayDispatchDto | CompactTodayDispatchPayload>(
    `/api/dream/v1/calendar/today-dispatch${query ? `?${query}` : ''}`
  );
  return hydrateTodayDispatch(payload);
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
