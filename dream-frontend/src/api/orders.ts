/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { request, type ApiResponse } from './auth';

const API_PREFIX = '/api/dream/v1';

export type OrderKind = 'ONE_ON_ONE' | 'GROUP';
export type OrderSource = 'MANUAL' | 'AUTO_RENEWAL' | 'QUICK_BOOKING' | 'PRE_SCHEDULED';
export type PreScheduleKind = 'FIXED' | 'TEMP';
export type OrderStatus = 'PENDING_CONFIRM' | 'PAID' | 'CANCELLED';
export type DeductionKind = 'ONE_ON_ONE_MANUAL' | 'GROUP_CLASS_DISSOLVE';
export type DeductionSourceTag = 'DISSOLVE_REFUND' | 'DISSOLVE_CARRYOVER';
export type DeductionMode = 'ORIGINAL_STUDENT' | 'ARCHIVED_REALLOCATED';
export type DeductionBlockReason =
  | 'ONLY_REALLOCATED_REMAINING'
  | 'ALL_LESSONS_SCHEDULED'
  | 'NO_REFUNDABLE_LESSONS';

export type DeductionTypeFilter =
  | 'ALL'
  | 'ONE_ON_ONE_MANUAL'
  | 'GROUP_CLASS_DISSOLVE'
  | 'ADMIN_FALLBACK';

export interface CourseOrderDto {
  id: string;
  orderKind: OrderKind;
  source: OrderSource;
  status: OrderStatus;
  studentProfileId: string | null;
  parentAccountId: string | null;
  classId: string | null;
  holderAccountId: string;
  intendedTeacherProfileId: string | null;
  hasExtraPrepFee: boolean;
  totalLessons: number;
  expectedPoints: number | null;
  receivedPoints: number;
  forceSubmitReason: string | null;
  cancelReason: string | null;
  negotiationStatus: 'PENDING_MONITOR' | 'HANDLED' | null;
  negotiationTags: string[] | null;
  negotiationNote: string | null;
  hasProof: boolean;
  renewalCycleStart: string | null;
  renewalTargetKey: string | null;
  overdueCancelAt: string | null;
  holdSkipReason: string | null;
  preScheduleKind?: PreScheduleKind | null;
  idempotencyKey?: string | null;
  linkedDissolvedClassId: string | null;
  businessRemark: string | null;
  hasDeduction?: boolean;
  refundableUnscheduledCount?: number;
  editVersion: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CourseOrderItemDto {
  id: string;
  orderId: string;
  lineNo: number;
  priceTierId: string;
  priceTierPoints: number;
  lessonCount: number;
  allocatedPoints: number;
  createdAt: string;
}

export interface CourseOrderProofDto {
  id: string;
  orderId: string;
  objectKey: string;
  uploadedBy: string;
  uploaderRole: 'MONITOR' | 'ADMIN' | 'PARENT';
  createdAt: string;
}

export interface TimeslotDto {
  id: string;
  slotKind: 'ONE_ON_ONE' | 'GROUP';
  status: 'UNSCHEDULED' | 'SCHEDULED' | 'COMPLETED' | 'CANCELLED';
  orderId: string;
  studentProfileId: string | null;
  classId: string | null;
  holderAccountId: string;
  priceTierPoints: number | null;
  extraPrepFeePoints: 0 | 10;
  totalPoints: number;
  scheduleKind: 'FIXED' | 'TEMP' | null;
  cancelledReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EntityStateLogDto {
  id: string;
  entityType: string;
  entityId: string;
  fromStatus: string | null;
  toStatus: string;
  actorAccountId: string | null;
  reason: string | null;
  createdAt: string;
}

export interface CreditDeductionOrderSliceDto {
  id: string;
  deductionId: string;
  orderId: string;
  holderAccountId: string;
  lessonCount: number;
  points: number;
  createdAt: string;
  operatorName: string;
  financeRemark: string;
}

export interface RenewalHoldDto {
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  weekIndex: number;
  weekday: number;
  startSlot: number;
  isGroupHold: boolean;
}

export interface PreScheduleHoldDto {
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAt: string;
}

export interface OrderEditPermissionsDto {
  canEditBilling: boolean;
  canEditSchedule: boolean;
  canChangeTeacher: boolean;
}

export interface OrderReconciliationSummaryDto {
  originalPoints: number;
  deductedPoints: number;
  deductedLessons: number;
  remainingEffectivePoints: number;
  remainingUnscheduledLessons: number;
}

export interface OrderLessonDistributionDto {
  completedCount: number;
  scheduledCount: number;
  unscheduledRefundableCount: number;
  reallocatedCount: number;
  reallocatedUnscheduledCount: number;
  deductedCount: number;
  deductedPoints: number;
  remainingEffectivePoints: number;
}

export interface OrderReallocatedHolderSummaryDto {
  studentProfileId: string;
  studentCanonicalName: string;
  totalCount: number;
  unscheduledCount: number;
}

export interface OrderReallocatedSummaryDto {
  totalCount: number;
  unscheduledCount: number;
  holders: OrderReallocatedHolderSummaryDto[];
}

export interface OrderDeductionLineDto {
  priceTierPoints: number;
  extraPrepFeePoints: 0 | 10;
  refundableCount: number;
  slotPointsFifo: number[];
}

export interface ArchivedFallbackHolderDto {
  studentProfileId: string;
  studentCanonicalName: string;
  otherOrdersFutureScheduledCount: number;
  lines: OrderDeductionLineDto[];
}

export interface OrderDeductionPreviewDto {
  orderId: string;
  orderStatus: OrderStatus;
  orderKind: OrderKind;
  originalStudentProfileId: string;
  originalStudentCanonicalName: string;
  originalStudentStatus: string;
  holderAccountId: string;
  holderDisplayName: string;
  requiresAdminFallbackProof: boolean;
  distribution: OrderLessonDistributionDto;
  thisOrderFutureScheduledCount: number;
  otherOrdersFutureScheduledCount: number;
  canDeductNormal: boolean;
  archivedFallbackEligible: boolean;
  blockReason: DeductionBlockReason | null;
  normalLines: OrderDeductionLineDto[];
  reallocatedHolders: OrderReallocatedHolderSummaryDto[];
  archivedFallbackHolders: ArchivedFallbackHolderDto[];
}

export interface ReverseReallocationCandidateDto {
  orderId: string;
  priceTierPoints: number;
  extraPrepFeePoints: 0 | 10;
  refundableCount: number;
}

export interface OrderHolderMonitorDto {
  id: string;
  displayName: string;
  wechatQrKey: string | null;
}

export interface OrderDetailDto {
  order: CourseOrderDto;
  items: CourseOrderItemDto[];
  proofs: CourseOrderProofDto[];
  timeslots: TimeslotDto[];
  stateLogs: EntityStateLogDto[];
  deductionSlices: CreditDeductionOrderSliceDto[];
  renewalHolds: RenewalHoldDto[];
  preScheduleKind?: PreScheduleKind | null;
  preScheduleHolds?: PreScheduleHoldDto[];
  linkedHybridScheduledCount?: number;
  permissions: OrderEditPermissionsDto;
  referenceLeaveQuota: number;
  reconciliationSummary: OrderReconciliationSummaryDto;
  lessonDistribution?: OrderLessonDistributionDto;
  originalStudentStatus?: string | null;
  reallocatedSummary?: OrderReallocatedSummaryDto | null;
  hasForcePriceDiff: boolean;
  isReadOnlyCollaborator: boolean;
  holderMonitor: OrderHolderMonitorDto | null;
}

export interface UnscheduledTimeslotGroupDto {
  priceTierPoints: number | null;
  extraPrepFeePoints: 0 | 10;
  holderAccountId: string;
  holderDisplayName: string;
  isOwnedByActor: boolean;
  requiresAdminFallbackProof: boolean;
  lessonCount: number;
  totalPoints: number;
}

export interface BlockingFutureSlotDto {
  timeslotId: string;
  lessonDate: string;
  startTime: string;
  endTime: string;
  teacherName: string;
  teacherMonitorName: string;
}

export interface DeductionPreviewDto {
  studentProfileId: string;
  studentCanonicalName: string;
  hasBlockingFutureSlots: boolean;
  blockingFutureSlots: BlockingFutureSlotDto[];
  groups: UnscheduledTimeslotGroupDto[];
}

export interface DeductionDetailEntryDto {
  timeslotId: string;
  orderId: string;
  holderAccountId: string;
  priceTierPoints: number | null;
  extraPrepFeePoints: 0 | 10;
  totalPoints: number;
  actualStudentProfileId?: string;
  originalStudentProfileId?: string;
  originalStudentCanonicalName?: string;
  isArchivedFallback?: boolean;
}

export interface CreditDeductionDto {
  id: string;
  deductionKind: DeductionKind;
  studentProfileId: string | null;
  classId: string | null;
  sourceTag: DeductionSourceTag | null;
  totalLessons: number;
  totalPoints: number;
  financeRemark: string;
  detailJson: DeductionDetailEntryDto[];
  operatorAccountId: string;
  isAdminFallback: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreditDeductionSliceDetailDto {
  id: string;
  deductionId: string;
  orderId: string;
  holderAccountId: string;
  lessonCount: number;
  points: number;
  holderDisplayName: string;
}

export interface CreditDeductionProofDto {
  id: string;
  deductionId: string;
  objectKey: string;
  createdAt: string;
}

export interface CreditDeductionDetailDto {
  deduction: CreditDeductionDto;
  operatorName: string;
  studentNickname: string;
  className: string;
  slices: CreditDeductionSliceDetailDto[];
  proofs: CreditDeductionProofDto[];
}

export interface KeysetDeductionSyncResult {
  items: CreditDeductionDto[];
  nextCursor: { ts: string; id: string } | null;
  hasMore: boolean;
  serverTime: string;
}

export interface OrderStudentCandidateDto {
  id: string;
  nickname: string;
  status: 'ACTIVE' | 'UNBOUND';
}

export type LastPaidHolderType = 'MONITOR' | 'PLATFORM' | 'NONE';

export interface StudentOrderVerificationSummaryDto {
  studentProfileId: string;
  nickname: string;
  status: 'ACTIVE' | 'UNBOUND';
  contactMask: string | null;
  lastPaidHolderType: LastPaidHolderType;
  lastPaidHolderName: string | null;
  isCrossMonitor: boolean;
}

export interface OrderOperationalLimitsDto {
  trialOrderMaxLessons: number;
}

export async function fetchOrderOperationalLimits(): Promise<OrderOperationalLimitsDto> {
  const res = await request<ApiResponse<OrderOperationalLimitsDto>>(
    `${API_PREFIX}/orders/operational-limits`,
    { method: 'GET' }
  );
  return res.data!;
}

export async function searchOrderStudentCandidates(
  q: string
): Promise<{ items: OrderStudentCandidateDto[] }> {
  const res = await request<ApiResponse<{ items: OrderStudentCandidateDto[] }>>(
    `${API_PREFIX}/orders/student-candidates?q=${encodeURIComponent(q)}`
  );
  return res.data!;
}

export async function getStudentOrderVerificationSummary(
  studentId: string
): Promise<StudentOrderVerificationSummaryDto> {
  const res = await request<ApiResponse<StudentOrderVerificationSummaryDto>>(
    `${API_PREFIX}/orders/students/${encodeURIComponent(studentId)}/verification-summary`
  );
  return res.data!;
}

export interface ListOrdersParams {
  status?: OrderStatus;
  orderKind?: OrderKind;
  source?: OrderSource;
  month?: string;
  keyword?: string;
  studentProfileId?: string;
  hasRefundableUnscheduled?: boolean;
  includePendingCount?: boolean;
  limit?: number;
  offset?: number;
}

export interface ListOrdersResponse {
  items: CourseOrderDto[];
  limit: number;
  offset: number;
  total?: number;
  hasMore?: boolean;
  pendingCount?: number;
}

export async function listOrders(
  params: ListOrdersParams = {}
): Promise<ListOrdersResponse> {
  const qs = new URLSearchParams();
  if (params.status) qs.set('status', params.status);
  if (params.orderKind) qs.set('orderKind', params.orderKind);
  if (params.source) qs.set('source', params.source);
  if (params.month) qs.set('month', params.month);
  const trimmedKeyword = params.keyword?.trim();
  if (trimmedKeyword) qs.set('keyword', trimmedKeyword);
  if (params.studentProfileId) qs.set('studentProfileId', params.studentProfileId);
  if (params.hasRefundableUnscheduled === true) {
    qs.set('hasRefundableUnscheduled', 'true');
  }
  if (params.includePendingCount === true) {
    qs.set('includePendingCount', 'true');
  }
  if (params.limit !== undefined) qs.set('limit', String(params.limit));
  if (params.offset !== undefined) qs.set('offset', String(params.offset));
  const queryStr = qs.toString() ? `?${qs.toString()}` : '';
  const res = await request<ApiResponse<ListOrdersResponse>>(`${API_PREFIX}/orders${queryStr}`);
  return res.data!;
}

export async function getOrderDetail(id: string): Promise<OrderDetailDto> {
  const res = await request<ApiResponse<OrderDetailDto>>(`${API_PREFIX}/orders/${id}`);
  return res.data!;
}

export async function createOneOnOneOrder(payload: {
  studentProfileId: string;
  intendedTeacherProfileId?: string;
  hasExtraPrepFee?: boolean;
  items: Array<{ priceTierId: string; lessonCount: number }>;
  receivedPoints: number;
  forceSubmit?: boolean;
  forceReason?: string;
  proofKeys?: string[];
}): Promise<CourseOrderDto> {
  const res = await request<ApiResponse<CourseOrderDto>>(`${API_PREFIX}/orders`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.data!;
}

export async function createGroupOrder(payload: {
  classId: string;
  lessonCount: number;
  receivedPoints: number;
  linkedDissolvedClassId?: string;
  businessRemark?: string;
  proofKeys?: string[];
}): Promise<CourseOrderDto> {
  const res = await request<ApiResponse<CourseOrderDto>>(`${API_PREFIX}/orders`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.data!;
}

export async function addOrderProofs(
  orderId: string,
  proofKeys: string[]
): Promise<CourseOrderProofDto[]> {
  const res = await request<ApiResponse<CourseOrderProofDto[]>>(
    `${API_PREFIX}/orders/${orderId}/proof`,
    {
      method: 'POST',
      body: JSON.stringify({ proofKeys }),
    }
  );
  return res.data!;
}

export async function deleteOrderProof(
  orderId: string,
  proofKey: string
): Promise<void> {
  await request<ApiResponse<{ deleted: boolean }>>(
    `${API_PREFIX}/orders/${orderId}/proofs`,
    {
      method: 'DELETE',
      body: JSON.stringify({ proofKey }),
    }
  );
}

export async function updateAutoRenewalOrder(
  orderId: string,
  payload: {
    expectedEditVersion: number;
    lessonCount: number;
    receivedPoints: number;
    teacherProfileId?: string;
    holdSlots?: Array<{ weekIndex: number; weekday: number; startSlot: number }>;
    preScheduleSlots?: Array<{ lessonDate: string; slotStartAt: string }>;
    hasExtraPrepFee?: boolean;
    forceReason?: string;
  }
): Promise<CourseOrderDto> {
  const res = await request<ApiResponse<CourseOrderDto>>(`${API_PREFIX}/orders/${orderId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return res.data!;
}

export async function submitParentRenewalAction(
  orderId: string,
  payload:
    | { action: 'ATTACH_PROOF'; proofKeys: string[] }
    | { action: 'REQUEST_ADJUST'; tags: string[]; note: string }
    | { action: 'DECLINE_RENEWAL' }
): Promise<CourseOrderDto> {
  const res = await request<ApiResponse<CourseOrderDto>>(
    `${API_PREFIX}/orders/${orderId}/renewal-action`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return res.data!;
}

export async function confirmOrderPayment(
  orderId: string,
  payload?: { expectedEditVersion?: number; confirmUnder3hSlots?: boolean }
): Promise<{
  order: CourseOrderDto;
  timeslots: TimeslotDto[];
  idempotent: boolean;
  convertedCount?: number;
  under3hFallbackCount?: number;
  unscheduledFallbackCount?: number;
}> {
  const res = await request<
    ApiResponse<{
      order: CourseOrderDto;
      timeslots: TimeslotDto[];
      idempotent: boolean;
      convertedCount?: number;
      under3hFallbackCount?: number;
      unscheduledFallbackCount?: number;
    }>
  >(`${API_PREFIX}/orders/${orderId}/confirm-payment`, {
    method: 'POST',
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  });
  return res.data!;
}

export async function cancelOrder(
  orderId: string,
  payload: {
    reason: string;
    expectedEditVersion: number;
    cancelFixedRenewal?: boolean;
  }
): Promise<CourseOrderDto> {
  const res = await request<ApiResponse<CourseOrderDto>>(`${API_PREFIX}/orders/${orderId}/cancel`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.data!;
}

export async function listReverseReallocationCandidates(params: {
  fromStudentProfileId: string;
  toStudentProfileId: string;
}): Promise<ReverseReallocationCandidateDto[]> {
  const qs = new URLSearchParams();
  qs.set('fromStudentProfileId', params.fromStudentProfileId);
  qs.set('toStudentProfileId', params.toStudentProfileId);
  const res = await request<ApiResponse<ReverseReallocationCandidateDto[]>>(
    `${API_PREFIX}/orders/transfer/reverse-candidates?${qs.toString()}`
  );
  return res.data ?? [];
}

export async function transferCredits(payload: {
  fromStudentProfileId: string;
  toStudentProfileId: string;
  sourceOrderId?: string;
  groups: Array<{
    priceTierPoints: number;
    extraPrepFeePoints: 0 | 10;
    lessonCount: number;
  }>;
  remark: string;
}): Promise<{ id: string; totalLessons: number }> {
  const res = await request<ApiResponse<{ id: string; totalLessons: number }>>(
    `${API_PREFIX}/orders/transfer`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return res.data!;
}

export async function previewOrderDeduction(
  orderId: string
): Promise<OrderDeductionPreviewDto> {
  const res = await request<ApiResponse<OrderDeductionPreviewDto>>(
    `${API_PREFIX}/orders/${orderId}/deductions/preview`,
    {
      method: 'POST',
    }
  );
  return res.data!;
}

export async function createDeduction(payload: {
  orderId: string;
  mode: DeductionMode;
  targetStudentProfileId?: string;
  lines: Array<{
    priceTierPoints: number;
    extraPrepFeePoints: 0 | 10;
    lessonCount: number;
  }>;
  financeRemark: string;
  confirmValue: string;
  confirmTotalLessons: number;
  proofKeys?: string[];
}): Promise<CreditDeductionDto> {
  const res = await request<ApiResponse<CreditDeductionDto>>(`${API_PREFIX}/orders/deductions`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.data!;
}

export async function syncDeductions(params: {  cursorTs?: string;
  cursorId?: string;
  limit?: number;
  studentProfileId?: string;
} = {}): Promise<KeysetDeductionSyncResult> {
  const qs = new URLSearchParams();
  if (params.cursorTs) qs.set('cursorTs', params.cursorTs);
  if (params.cursorId) qs.set('cursorId', params.cursorId);
  if (params.limit !== undefined) qs.set('limit', String(params.limit));
  if (params.studentProfileId) qs.set('studentProfileId', params.studentProfileId);
  const queryStr = qs.toString() ? `?${qs.toString()}` : '';
  const res = await request<ApiResponse<KeysetDeductionSyncResult>>(
    `${API_PREFIX}/orders/deductions${queryStr}`
  );
  return res.data!;
}

export async function getDeductionDetail(id: string): Promise<CreditDeductionDetailDto> {
  const res = await request<ApiResponse<CreditDeductionDetailDto>>(
    `${API_PREFIX}/orders/deductions/${id}`
  );
  return res.data!;
}
