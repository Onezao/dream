/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { QueryResultRow } from 'pg';
import { z } from 'zod';
import type { TimeslotKind } from '../orders/orders.types.js';

export type TransferOrderType = 'WEEKLY' | 'RESIGNATION_HANDOVER';

export type TransferOrderStatus =
  | 'DRAFT_PENDING_PAY'
  | 'PENDING_CONFIRM'
  | 'COMPLETED_DEPOSITED'
  | 'VOIDED';

export type PoolSourceTag = 'MONITOR_COLLECTED_DUE' | 'PRE_POOLED_RECONCILE';

export type TransferReleaseReason =
  | 'ANOMALY_REFUND'
  | 'DRAFT_VOIDED'
  | 'RESIGNATION_REPACK'
  | 'HANDOVER_REBOUND';

export type TeacherSalaryReportStatus = 'DRAFT_REVIEW' | 'READY_TO_PAY' | 'PAID';

export type AdjustmentCategory = '1V1' | 'GROUP';

export type AnomalyResponsibility = 'TEACHER' | 'PLATFORM';

export type SettlementActorRole = 'ADMIN' | 'MONITOR' | 'TEACHER';

export interface SettlementActorContext {
  accountId: string;
  displayName?: string;
  role: SettlementActorRole;
  isPermanentSuperAdmin: boolean;
  teacherId?: string;
}

export interface TransferOrderRow extends QueryResultRow {
  id: string;
  order_no: string;
  order_type: string;
  holder_account_id: string;
  week_start_date: Date | string | null;
  week_end_date: Date | string | null;
  status: string;
  total_points: number;
  pre_pooled_points: number;
  cash_due_points: number;
  total_slot_count: number;
  proof_file_keys_json: string[] | string | null;
  proxy_submitted_by: string | null;
  proxy_note: string | null;
  reject_reason: string | null;
  void_reason: string | null;
  approved_by: string | null;
  approved_at: Date | string | null;
  due_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface TransferOrderRecord {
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
  approvedAt: Date | null;
  dueAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TransferOrderItemRow extends QueryResultRow {
  id: string;
  transfer_order_id: string;
  timeslot_id: string;
  is_active_binding: boolean;
  released_reason: string | null;
  released_at: Date | string | null;
  pool_source_tag: string;
  source_ref_no: string | null;
  slot_kind: string;
  student_profile_id: string | null;
  class_id: string | null;
  teacher_id: string | null;
  lesson_date: Date | string | null;
  points_snapshot: number;
  created_at: Date | string;
}

export interface TransferOrderItemRecord {
  id: string;
  transferOrderId: string;
  timeslotId: string;
  isActiveBinding: boolean;
  releasedReason: TransferReleaseReason | null;
  releasedAt: Date | null;
  poolSourceTag: PoolSourceTag;
  sourceRefNo: string | null;
  slotKind: TimeslotKind;
  studentProfileId: string | null;
  classId: string | null;
  teacherId: string | null;
  lessonDate: string | null;
  pointsSnapshot: number;
  createdAt: Date;
}

/**
 * Detail view item enriched from the live `dream.timeslots` / `dream.student_profiles` /
 * `dream.teacher_profiles` / `dream.classes` join. Points and binding stay the transfer-order-item
 * snapshot; only display metadata follows the live lesson asset.
 */
export interface TransferOrderItemDetailRecord extends TransferOrderItemRecord {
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

export interface TransferOrderDetailResult {
  order: TransferOrderRecord;
  items: TransferOrderItemDetailRecord[];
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

export interface TeacherSalaryReportRow extends QueryResultRow {
  id: string;
  report_no: string;
  teacher_id: string;
  iso_week_code: string;
  week_start_date: Date | string;
  week_end_date: Date | string;
  status: string;
  one_on_one_regular_count: number;
  sub_cover_count: number;
  sub_1v1_count: number;
  sub_group_count: number;
  group_regular_count: number;
  extra_prep_fee_count: number;
  actual_attendance_total_count: number;
  adjustment_net_count: number;
  payout_settlement_total_count: number;
  has_irregular_warning: boolean;
  manual_1v1_rate_points: number | null;
  manual_group_rate_points: number | null;
  trial_total_points: number | null;
  proof_file_key: string | null;
  payout_note: string | null;
  warning_message: string | null;
  paid_by: string | null;
  paid_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface TeacherSalaryReportRecord {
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
  manual1v1RatePoints: number | null;
  manualGroupRatePoints: number | null;
  trialTotalPoints: number | null;
  proofFileKey: string | null;
  payoutNote: string | null;
  warningMessage: string | null;
  paidBy: string | null;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TeacherSalaryItemRow extends QueryResultRow {
  id: string;
  salary_report_id: string;
  timeslot_id: string;
  slot_kind: string;
  is_substitute: boolean;
  original_teacher_id: string | null;
  has_extra_prep_fee: boolean;
  student_english_name: string | null;
  class_name: string | null;
  lesson_date: Date | string;
  slot_start_at: string;
  slot_end_at: string;
  created_at: Date | string;
}

export interface TeacherSalaryItemRecord {
  id: string;
  salaryReportId: string;
  timeslotId: string;
  slotKind: TimeslotKind;
  isSubstitute: boolean;
  originalTeacherId: string | null;
  hasExtraPrepFee: boolean;
  studentEnglishName: string | null;
  className: string | null;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  createdAt: Date;
}

export interface SalaryAdjustmentRow extends QueryResultRow {
  id: string;
  salary_report_id: string;
  adjustment_category: string;
  delta_count: number;
  reason: string;
  approval_ref: string | null;
  created_by: string;
  created_at: Date | string;
}

export interface SalaryAdjustmentRecord {
  id: string;
  salaryReportId: string;
  adjustmentCategory: AdjustmentCategory;
  deltaCount: number;
  reason: string;
  approvalRef: string | null;
  createdBy: string;
  createdAt: Date;
}

export const AnomalyRefundSchema = z.object({
  timeslotId: z.string().trim().min(1).max(12),
  responsibility: z.enum(['TEACHER', 'PLATFORM']),
  reason: z.string().trim().min(1).max(200),
});
export type AnomalyRefundInput = z.infer<typeof AnomalyRefundSchema>;

export interface AnomalyRefundResult {
  cancelledTimeslotId: string;
  replacementTimeslotId: string;
  draftTransferOrderId: string | null;
  draftTransferOrderVoided: boolean;
  salaryReportId: string | null;
}

export const SubmitTransferProofSchema = z.object({
  proofFileKeys: z.array(z.string().trim().min(1).max(256)).max(5).optional(),
  proxyNote: z.string().trim().max(200).optional(),
});
export type SubmitTransferProofInput = z.infer<typeof SubmitTransferProofSchema>;

export const RejectTransferOrderSchema = z.object({
  reason: z.string().trim().min(1).max(200),
});
export type RejectTransferOrderInput = z.infer<typeof RejectTransferOrderSchema>;

export const VoidTransferOrderSchema = z.object({
  reason: z.string().trim().min(1).max(200),
});
export type VoidTransferOrderInput = z.infer<typeof VoidTransferOrderSchema>;

export const CreateResignationHandoverSchema = z.object({
  monitorId: z.string().trim().min(1).max(12),
});
export type CreateResignationHandoverInput = z.infer<typeof CreateResignationHandoverSchema>;

export const UpdateSalaryRatesSchema = z.object({
  manual1v1RatePoints: z.number().int().positive().nullable().optional(),
  manualGroupRatePoints: z.number().int().positive().nullable().optional(),
});
export type UpdateSalaryRatesInput = z.infer<typeof UpdateSalaryRatesSchema>;

export const AddSalaryAdjustmentSchema = z.object({
  adjustmentCategory: z.enum(['1V1', 'GROUP']),
  deltaCount: z
    .number()
    .int()
    .refine((v) => v !== 0, { message: 'deltaCount must not be zero' }),
  reason: z.string().trim().min(1).max(200),
  approvalRef: z.string().trim().max(64).optional(),
});
export type AddSalaryAdjustmentInput = z.infer<typeof AddSalaryAdjustmentSchema>;

export const BatchReleaseSalarySchema = z.object({
  reportIds: z.array(z.string().trim().min(1).max(12)).min(1),
});
export type BatchReleaseSalaryInput = z.infer<typeof BatchReleaseSalarySchema>;

export const MarkSalaryPaidSchema = z.object({
  proofFileKey: z.string().trim().max(256).optional(),
  payoutNote: z.string().trim().max(300).optional(),
  warningMessage: z.string().trim().max(300).optional(),
  sendWarningNotification: z.boolean().optional(),
});
export type MarkSalaryPaidInput = z.infer<typeof MarkSalaryPaidSchema>;

export interface LastRefRateEntryDto {
  rate: number;
  isoWeekCode: string;
  weekStartDate: string;
}

export interface LastRefRatesDto {
  oneOnOne: LastRefRateEntryDto | null;
  group: LastRefRateEntryDto | null;
}

export interface TeacherSalaryReportViewDto {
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
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  // Permanent super admin only fields (physically omitted for regular admin & teacher):
  manual1v1RatePoints?: number | null;
  manualGroupRatePoints?: number | null;
  trialTotalPoints?: number | null;
  lastRefRates?: LastRefRatesDto | null;
  // Permanent super admin only field (physically omitted for regular admin & teacher):
  warningMessage?: string | null;
}

export interface TeacherSalaryItemViewDto extends TeacherSalaryItemRecord {
  originalTeacherName?: string | null;
  transferOrderNo?: string | null;
  transferOrderId?: string | null;
  transferPointsSnapshot?: number | null;
}

export interface TeacherSalaryReportDetailDto {
  report: TeacherSalaryReportViewDto;
  items: TeacherSalaryItemViewDto[];
  adjustments: SalaryAdjustmentRecord[];
  missingRateWarning: boolean;
}
