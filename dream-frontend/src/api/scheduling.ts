/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { request, type ApiResponse } from './auth';
import type { TimeslotDto } from './orders';

export type SchedulingBatchMode = 'TEMP_1V1' | 'FIXED_4W' | 'GROUP_4W' | 'GROUP_MAKEUP';

export interface AvailabilityTeacherSummary {
  teacherId: string;
  displayName: string;
  priceTierPoints: number | null;
  monitorProfileId: string | null;
  resignationDate: string | null;
  openSlotCount: number;
  weeklyBookedCount: number;
  weeklyCapacity: number;
  taughtBefore: boolean;
  matchScore: number;
  availableByDate: Record<string, string[]>;
}

export interface PreferredScheduleSlotDto {
  weekday: number;
  startTime: string;
  endTime: string;
}

export interface AvailabilityContextStudentDto {
  id: string;
  nickname: string;
  status: 'ACTIVE' | 'UNBOUND';
  tiersByPrice: Record<string, number>;
  totalUnscheduledCount: number;
  preferredScheduleSlots: PreferredScheduleSlotDto[];
}

export interface AvailabilityContextClassDto {
  id: string;
  name: string;
  shortName: string;
  monitorProfileId: string;
  teacherProfileId: string | null;
  teacherDisplayName: string | null;
  feePointsPerLesson: number;
  unscheduledCount: number;
}

export interface AvailabilityContextsDto {
  students: AvailabilityContextStudentDto[];
  classes: AvailabilityContextClassDto[];
  activePriceTiers?: number[];
}

export interface AvailabilityBoardDto {
  dateFrom: string;
  dateTo: string;
  mode: 'TEMP' | 'FIXED' | 'GROUP';
  teachers: AvailabilityTeacherSummary[];
}

export interface PreScheduleSubmitConfig {
  enabled: boolean;
  useExistingSameTierCredits?: boolean;
  confirmDuplicatePreSchedule?: boolean;
  hasExtraPrepFee?: boolean;
  receivedPoints?: number;
  forceSubmit?: boolean;
  forceReason?: string;
}

export interface PreScheduledOrderSummaryDto {
  id: string;
  source: 'MANUAL' | 'AUTO_RENEWAL' | 'QUICK_BOOKING' | 'PRE_SCHEDULED';
  preScheduleKind: 'FIXED' | 'TEMP' | null;
  status: 'PENDING_CONFIRM' | 'PAID' | 'CANCELLED';
  totalLessons: number;
  expectedPoints: number | null;
  receivedPoints: number;
  overdueCancelAt: string | null;
}

export interface SubmitSchedulingBatchPayload {
  mode: SchedulingBatchMode;
  teacherId: string;
  studentProfileId?: string;
  classId?: string;
  priceTierPoints?: number;
  slots: Array<{ lessonDate: string; slotStartAt: string }>;
  idempotencyKey?: string;
  preSchedule?: PreScheduleSubmitConfig;
}

export interface SubmitSchedulingBatchResult {
  batchId: string | null;
  scheduledCount: number;
  heldCount?: number;
  remainingUnscheduledCount: number;
  slotIds: string[];
  replacedRenewalOrderId: string | null;
  preScheduledOrder?: PreScheduledOrderSummaryDto | null;
  idempotent: boolean;
  conflictWarnings?: Array<{
    studentProfileId: string;
    conflictType: '1V1' | 'HOLD';
  }>;
}

export interface QuickBookAndOrderPayload {
  studentProfileId: string;
  teacherId: string;
  lessonDate: string;
  slotStartAt: string;
  count: number;
  idempotencyKey: string;
  proofKeys?: string[];
}

export interface QuickBookAndOrderResult {
  orderId: string;
  batchId: string;
  slotIds: string[];
  priceTierPoints: number;
  crossGroup: boolean;
  idempotent: boolean;
}

export type QuickTrialEntrySource = 'TEACHER_CALENDAR' | 'STEP2_TEMP' | 'TODAY_DISPATCH';
export type QuickTrialStudentMode = 'EXISTING' | 'NEW_TRIAL';
export type QuickTrialPaymentMode = 'PAID' | 'HOLD';

export interface QuickTrialProfilePayload {
  englishName: string;
  surnameInitial: string;
  age?: number;
  suffix?: string;
  contactInfo: string;
  trialOwnerMonitorId?: string;
}

export interface QuickTrialBookPayload {
  entrySource: QuickTrialEntrySource;
  studentMode: QuickTrialStudentMode;
  studentProfileId?: string;
  trialProfile?: QuickTrialProfilePayload;
  teacherId: string;
  lessonDate: string;
  slotStartAt: string;
  count: number;
  paymentMode: QuickTrialPaymentMode;
  paymentConfirmed?: boolean;
  useExistingSameTierCredits?: boolean;
  proofKeys?: string[];
  confirmDuplicatePreSchedule?: boolean;
  idempotencyKey: string;
}

export interface QuickTrialBookResult {
  studentProfileId: string;
  studentNickname: string;
  createdTrialProfile: boolean;
  paymentMode: QuickTrialPaymentMode;
  orderId: string | null;
  batchId: string;
  slotIds: string[];
  consumedExistingCount: number;
  newlyOrderedCount: number;
  priceTierPoints: number;
  crossGroup: boolean;
  idempotent: boolean;
}

export async function quickTrialBook(
  payload: QuickTrialBookPayload
): Promise<QuickTrialBookResult> {
  const res = await request<ApiResponse<QuickTrialBookResult>>(
    '/api/dream/v1/scheduling/quick-trial-book',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return res.data!;
}

export interface SchedulingStudentCandidateDto {
  id: string;
  nickname: string;
  status: 'ACTIVE' | 'UNBOUND';
  availableLessonCount: number;
  hasSlotConflict: boolean;
  tiersByPrice: Array<{ priceTierPoints: number; unscheduledCount: number }>;
  contactPhoneLast4: string | null;
  lastPaid1v1HolderMonitorName: string | null;
  isCrossMonitorLastHolder: boolean;
}

export async function searchSchedulingStudentCandidates(params: {
  q: string;
  lessonDate: string;
  slotStartAt: string;
  count: number;
}): Promise<{ items: SchedulingStudentCandidateDto[] }> {
  const qs = new URLSearchParams({
    q: params.q,
    lessonDate: params.lessonDate,
    slotStartAt: params.slotStartAt,
    count: String(params.count),
  });
  const res = await request<ApiResponse<{ items: SchedulingStudentCandidateDto[] }>>(
    `/api/dream/v1/scheduling/student-candidates?${qs.toString()}`
  );
  return res.data!;
}

export function getAvailabilityContexts(q?: string): Promise<AvailabilityContextsDto> {
  return request<AvailabilityContextsDto>(
    `/api/dream/v1/scheduling/availability-contexts${q ? `?q=${encodeURIComponent(q)}` : ''}`
  );
}

export function getAvailabilityBoard(params: {
  studentProfileId?: string;
  classId?: string;
  mode?: 'TEMP' | 'FIXED' | 'GROUP';
  dateFrom?: string;
  dateTo?: string;
  priceTier?: number;
}): Promise<AvailabilityBoardDto> {
  const qs = new URLSearchParams();
  if (params.studentProfileId) qs.set('studentProfileId', params.studentProfileId);
  if (params.classId) qs.set('classId', params.classId);
  if (params.mode) qs.set('mode', params.mode);
  if (params.dateFrom) qs.set('dateFrom', params.dateFrom);
  if (params.dateTo) qs.set('dateTo', params.dateTo);
  if (params.priceTier !== undefined) qs.set('priceTier', String(params.priceTier));
  const query = qs.toString();
  return request<AvailabilityBoardDto>(
    `/api/dream/v1/scheduling/availability-board${query ? `?${query}` : ''}`
  );
}

export function submitSchedulingBatch(
  payload: SubmitSchedulingBatchPayload
): Promise<SubmitSchedulingBatchResult> {
  return request<SubmitSchedulingBatchResult>('/api/dream/v1/scheduling/batches', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function quickBookAndOrder(
  payload: QuickBookAndOrderPayload
): Promise<QuickBookAndOrderResult> {
  return request<QuickBookAndOrderResult>('/api/dream/v1/scheduling/quick-book-and-order', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function unscheduleTimeslot(
  timeslotId: string,
  options?: { confirmPostStart?: boolean }
): Promise<{ timeslot: TimeslotDto }> {
  return request<{ timeslot: TimeslotDto }>(
    `/api/dream/v1/scheduling/timeslots/${encodeURIComponent(timeslotId)}/unschedule`,
    {
      method: 'POST',
      body: JSON.stringify(options?.confirmPostStart ? { confirmPostStart: true } : {}),
    }
  );
}

export interface UndoSchedulingBatchPayload {
  confirmUnder3h?: boolean;
  confirmHoldNotRestored?: boolean;
}

export interface UndoSchedulingBatchResult {
  batchId: string;
  batchMode: SchedulingBatchMode;
  undoneCount: number;
  skippedCount: number;
  undoneSlotIds: string[];
  undoneSlots: Array<{
    timeslotId: string;
    lessonDate: string;
    slotStartAt: string;
    slotEndAt: string;
  }>;
  skippedReasons: Array<{ timeslotId: string; reason: string }>;
  hadUnder3h: boolean;
}

export function undoSchedulingBatch(
  batchId: string,
  payload: UndoSchedulingBatchPayload = {}
): Promise<UndoSchedulingBatchResult> {
  return request<UndoSchedulingBatchResult>(
    `/api/dream/v1/scheduling/batches/${encodeURIComponent(batchId)}/undo`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}
