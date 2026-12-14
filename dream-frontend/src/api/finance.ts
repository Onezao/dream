/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { request } from './auth';

const API_PREFIX = '/api/dream/v1';

export type TransferOrderType = 'WEEKLY' | 'RESIGNATION_HANDOVER';
export type TransferOrderStatus =
  | 'DRAFT_PENDING_PAY'
  | 'PENDING_CONFIRM'
  | 'COMPLETED_DEPOSITED'
  | 'VOIDED';
export type PoolSourceTag = 'MONITOR_COLLECTED_DUE' | 'PRE_POOLED_RECONCILE';
export type TeacherSalaryReportStatus = 'DRAFT_REVIEW' | 'READY_TO_PAY' | 'PAID';
export type AdjustmentCategory = '1V1' | 'GROUP';
export type AnomalyResponsibility = 'TEACHER' | 'PLATFORM';

export interface TransferOrderDto {
  id: string;
  orderNo: string;
  orderType: TransferOrderType;
  holderAccountId: string;
  weekStartDate: string | null;
  weekEndDate: string | null;
  status: TransferOrderStatus;
  totalPoints: number;
  prePooledPoints: number;
  cashDuePoints: number;
  totalSlotCount: number;
  proofFileKeys: string[];
  proxySubmittedBy: string | null;
  proxyNote: string | null;
  rejectReason: string | null;
  voidReason: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  dueAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TransferOrderItemDto {
  id: string;
  transferOrderId: string;
  timeslotId: string;
  isActiveBinding: boolean;
  releasedReason: string | null;
  releasedAt: string | null;
  poolSourceTag: PoolSourceTag;
  sourceRefNo: string | null;
  slotKind: 'ONE_ON_ONE' | 'GROUP';
  studentProfileId: string | null;
  classId: string | null;
  teacherId: string | null;
  lessonDate: string | null;
  pointsSnapshot: number;
  createdAt: string;
  studentCanonicalName: string;
  actualStudentCanonicalName: string;
  payingParentName: string;
  teacherPriceTierPoints: number | null;
  isSubstitute: boolean;
  originalTeacherName: string | null;
  className: string | null;
  classDissolved: boolean;
}

export interface CorporateBankInfoDto {
  accountName: string;
  bankName: string;
  accountNumber: string;
  remark: string | null;
}

export interface TransferOrderDetailDto {
  order: TransferOrderDto;
  items: TransferOrderItemDto[];
  approvedByName: string | null;
  corporateBankInfo: CorporateBankInfoDto | null;
}

export interface ResignationHandoverPreviewDto {
  unscheduledCount: number;
  unscheduledPoints: number;
  scheduledCount: number;
  scheduledPoints: number;
  completedUnpackedCount: number;
  completedUnpackedPoints: number;
  blockingPendingTransferCount: number;
  blockingPendingOrderCount: number;
}

export interface LastRefRateEntryDto {
  rate: number;
  isoWeekCode: string;
  weekStartDate: string;
}

export interface LastRefRatesDto {
  oneOnOne: LastRefRateEntryDto | null;
  group: LastRefRateEntryDto | null;
}

export interface TeacherSalaryReportDto {
  id: string;
  reportNo: string;
  teacherId: string;
  isoWeekCode: string;
  weekStartDate: string;
  weekEndDate: string;
  status: TeacherSalaryReportStatus;
  oneOnOneRegularCount: number;
  subCoverCount: number;
  sub1v1Count: number;
  subGroupCount: number;
  groupRegularCount: number;
  extraPrepFeeCount: number;
  actualAttendanceTotalCount: number;
  adjustmentNetCount: number;
  payoutSettlementTotalCount: number;
  hasIrregularWarning: boolean;
  proofFileKey: string | null;
  payoutNote: string | null;
  paidBy: string | null;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
  // Permanent Master Admin only
  manual1v1RatePoints?: number | null;
  manualGroupRatePoints?: number | null;
  trialTotalPoints?: number | null;
  lastRefRates?: LastRefRatesDto | null;
  // Admin only
  warningMessage?: string | null;
}

export interface TeacherSalaryItemDto {
  id: string;
  salaryReportId: string;
  timeslotId: string;
  slotKind: 'ONE_ON_ONE' | 'GROUP';
  isSubstitute: boolean;
  originalTeacherId: string | null;
  hasExtraPrepFee: boolean;
  studentEnglishName: string | null;
  className: string | null;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  createdAt: string;
  originalTeacherName?: string | null;
  transferOrderNo?: string | null;
  transferOrderId?: string | null;
  transferPointsSnapshot?: number | null;
}

export interface SalaryAdjustmentDto {
  id: string;
  salaryReportId: string;
  adjustmentCategory: AdjustmentCategory;
  deltaCount: number;
  reason: string;
  approvalRef: string | null;
  createdBy: string;
  createdAt: string;
}

export interface TeacherSalaryReportDetailDto {
  report: TeacherSalaryReportDto;
  items: TeacherSalaryItemDto[];
  adjustments: SalaryAdjustmentDto[];
  missingRateWarning: boolean;
}

export interface AnomalyRefundPayload {
  timeslotId: string;
  responsibility: AnomalyResponsibility;
  reason: string;
}

export interface AnomalyRefundResult {
  cancelledTimeslotId: string;
  replacementTimeslotId: string;
  draftTransferOrderId: string | null;
  draftTransferOrderVoided: boolean;
  salaryReportId: string | null;
}

export async function executeAnomalyRefund(
  payload: AnomalyRefundPayload
): Promise<AnomalyRefundResult> {
  return request<AnomalyRefundResult>(`${API_PREFIX}/finance/anomaly-refund`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function listTransferOrders(params?: {
  type?: 'WEEKLY' | 'RESIGNATION' | 'RESIGNATION_HANDOVER';
  status?: TransferOrderStatus;
  overdueOnly?: boolean;
}): Promise<TransferOrderDto[]> {
  const qs = new URLSearchParams();
  if (params?.type) qs.set('type', params.type);
  if (params?.status) qs.set('status', params.status);
  if (params?.overdueOnly) qs.set('overdueOnly', 'true');
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await request<{ orders: TransferOrderDto[] }>(
    `${API_PREFIX}/finance/transfer-orders${suffix}`
  );
  return res.orders;
}

export async function getTransferOrderDetail(id: string): Promise<TransferOrderDetailDto> {
  return request<TransferOrderDetailDto>(
    `${API_PREFIX}/finance/transfer-orders/${encodeURIComponent(id)}`
  );
}

export async function submitTransferProof(
  id: string,
  payload: { proofFileKeys?: string[]; proxyNote?: string }
): Promise<TransferOrderDto> {
  const res = await request<{ order: TransferOrderDto }>(
    `${API_PREFIX}/finance/transfer-orders/${encodeURIComponent(id)}/submit-proof`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return res.order;
}

export async function directReconcileTransferOrder(id: string): Promise<TransferOrderDto> {
  const res = await request<{ order: TransferOrderDto }>(
    `${API_PREFIX}/finance/transfer-orders/${encodeURIComponent(id)}/direct-reconcile`,
    { method: 'POST', body: JSON.stringify({}) }
  );
  return res.order;
}

export async function approveTransferOrder(id: string): Promise<TransferOrderDto> {
  const res = await request<{ order: TransferOrderDto }>(
    `${API_PREFIX}/finance/transfer-orders/${encodeURIComponent(id)}/approve`,
    { method: 'POST', body: JSON.stringify({}) }
  );
  return res.order;
}

export async function rejectTransferOrder(id: string, reason: string): Promise<TransferOrderDto> {
  const res = await request<{ order: TransferOrderDto }>(
    `${API_PREFIX}/finance/transfer-orders/${encodeURIComponent(id)}/reject`,
    { method: 'POST', body: JSON.stringify({ reason }) }
  );
  return res.order;
}

export async function voidTransferOrder(id: string, reason: string): Promise<TransferOrderDto> {
  const res = await request<{ order: TransferOrderDto }>(
    `${API_PREFIX}/finance/transfer-orders/${encodeURIComponent(id)}/void`,
    { method: 'POST', body: JSON.stringify({ reason }) }
  );
  return res.order;
}

export async function createResignationHandover(monitorId: string): Promise<TransferOrderDto> {
  const res = await request<{ order: TransferOrderDto }>(
    `${API_PREFIX}/finance/transfer-orders/resignation-handover`,
    { method: 'POST', body: JSON.stringify({ monitorId }) }
  );
  return res.order;
}

export async function getResignationHandoverPreview(
  monitorAccountId: string
): Promise<ResignationHandoverPreviewDto> {
  const qs = new URLSearchParams({ monitorAccountId });
  return request<ResignationHandoverPreviewDto>(
    `${API_PREFIX}/finance/resignation-handover/preview?${qs.toString()}`
  );
}

export async function listSalaryReports(params?: {
  weekStart?: string;
  onlyIrregular?: boolean;
  status?: TeacherSalaryReportStatus;
}): Promise<TeacherSalaryReportDto[]> {
  const qs = new URLSearchParams();
  if (params?.weekStart) qs.set('weekStart', params.weekStart);
  if (params?.onlyIrregular) qs.set('onlyIrregular', 'true');
  if (params?.status) qs.set('status', params.status);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await request<{ reports: TeacherSalaryReportDto[] }>(
    `${API_PREFIX}/finance/salary-reports${suffix}`
  );
  return res.reports;
}

export async function getSalaryReportDetail(id: string): Promise<TeacherSalaryReportDetailDto> {
  return request<TeacherSalaryReportDetailDto>(
    `${API_PREFIX}/finance/salary-reports/${encodeURIComponent(id)}`
  );
}

export async function updateSalaryRates(
  id: string,
  payload: { manual1v1RatePoints?: number | null; manualGroupRatePoints?: number | null }
): Promise<TeacherSalaryReportDto> {
  const res = await request<{ report: TeacherSalaryReportDto }>(
    `${API_PREFIX}/finance/salary-reports/${encodeURIComponent(id)}/rates`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
  return res.report;
}

export async function addSalaryAdjustment(
  id: string,
  payload: {
    adjustmentCategory: AdjustmentCategory;
    deltaCount: number;
    reason: string;
    approvalRef?: string;
  }
): Promise<TeacherSalaryReportDto> {
  const res = await request<{ report: TeacherSalaryReportDto }>(
    `${API_PREFIX}/finance/salary-reports/${encodeURIComponent(id)}/adjustments`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return res.report;
}

export async function batchReleaseSalaryReports(
  reportIds: string[]
): Promise<TeacherSalaryReportDto[]> {
  const res = await request<{ reports: TeacherSalaryReportDto[] }>(
    `${API_PREFIX}/finance/salary-reports/batch-release`,
    {
      method: 'POST',
      body: JSON.stringify({ reportIds }),
    }
  );
  return res.reports;
}

export async function markSalaryPaid(
  id: string,
  payload: {
    proofFileKey?: string;
    payoutNote?: string;
    warningMessage?: string;
    sendWarningNotification?: boolean;
  }
): Promise<TeacherSalaryReportDto> {
  const res = await request<{ report: TeacherSalaryReportDto }>(
    `${API_PREFIX}/finance/salary-reports/${encodeURIComponent(id)}/mark-paid`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return res.report;
}
