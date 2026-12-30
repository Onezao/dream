/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { BusinessView } from '../notification.types.js';

export const NOTIFICATION_TEMPLATE_KEYS = [
  // M1B: Teacher schedule & price adjustments
  'M1B_WEEKLY_TEMPLATE_CONFLICT',
  'M1B_PRICE_CHANGE_SCHEDULED',
  'M1B_PRICE_CHANGE_APPLIED',

  // M1C: Class dissolution
  'M1C_CLASS_DISSOLVED_ADMIN',
  'M1C_CLASS_DISSOLVED_TEACHER',
  'M1C_CLASS_DISSOLVED_SUB',
  'M1C_CLASS_DISSOLVED_PARENT',

  // M2A: Auto-renewal & admin fallback deduction
  'M2A_RENEWAL_FIRST_BILL',
  'M2A_ZERO_FREE_WEEKS',
  'M2A_T24H_REMINDER',
  'M2A_GROUP_T48H_REMINDER',
  'M2A_PROOF_PENDING_URGENT',
  'M2A_OVERDUE_RELEASED',
  'M2A_SKIPPED_RESIGNATION',
  'M2A_SKIPPED_HANDOVER_FROZEN',
  'M2A_SKIPPED_NO_EFFECTIVE_TIER',
  'M2A_SKIPPED_TRIAL_LIMIT',
  'M2A_TRIAL_FORCE_SUBMIT_AUDIT',
  'M2A_GROUP_RENEWAL_PAUSED',
  'M2A_RENEWAL_UPDATED',
  'M2A_PARENT_REQUEST',
  'M2A_PARTIAL_WEEKS_SKIPPED',
  'M2A_PARENT_PROOF_UPLOADED',
  'M2A_PARENT_DECLINED',
  'M2A_PROOF_REJECTED',
  'M2A_ADMIN_FALLBACK_DEDUCTION_ADMIN',
  'M2A_ADMIN_FALLBACK_DEDUCTION_MONITOR',

  // M4B: 1v1 Manual pre-schedule hold notifications
  'M4B_PRE_SCHEDULE_CREATED',
  'M4B_PRE_SCHEDULE_REMINDER',
  'M4B_PRE_SCHEDULE_TRIAL_HOLDER_REMINDER',
  'M4B_PRE_SCHEDULE_UPDATED',
  'M4B_PRE_SCHEDULE_PARENT_CANCELLED',
  'M4B_PRE_SCHEDULE_OVERDUE_RELEASED',

  // M2B: Anomaly refund collaboration
  'M2B_ANOMALY_REFUND_COLLAB',

  // M3B: Attendance, leave, substitution, student change
  'M3B_ATTENDANCE_EXCEPTION',
  'M3B_ANOMALY_REFUND_UNATTENDED',
  'M3B_ONE_STEP_SUBSTITUTION',
  'M3B_ONE_STEP_LEAVE_ONLY',
  'M3B_ASSIGN_SUBSTITUTION',
  'M3B_REVOKE_SUBSTITUTION',
  'M3B_TIMEOUT_RELEASE',
  'M3B_PARENT_PENDING_RELEASE',
  'M3B_ONE_ON_ONE_LEAVE',
  'M3B_SAME_TEACHER_MOVE',
  'M3B_CHANGE_STUDENT',
  'M3B_TEACHER_LEAVE',
  'M3B_TEACHER_LEAVE_RESUME',
  'M3B_GROUP_PAUSE',

  // M3D: Scheduling, cross-group temp booking, conflict, unscheduling
  'M3D_SCHEDULE_COMPLETED',
  'M3D_CROSS_GROUP_NOTICE',
  'M3D_GROUP_MAKEUP_PARENT',
  'M3D_RENEWAL_REPLACED',
  'M3D_SCHEDULE_CONFLICT_MONITOR',
  'M3D_SCHEDULE_CONFLICT_PARENT',
  'M3D_TIMESLOT_UNSCHEDULED',
  'M3D_BATCH_UNSCHEDULED',

  // M5A: Weekly transfer collection
  'M5A_WEEKLY_TRANSFER_REMIND',
  'M5A_WEEKLY_TRANSFER_PREPOOLED',
  'M5A_TRANSFER_PROXY_SUBMITTED',
  'M5A_TRANSFER_REJECTED',

  // M5B: Weekly teacher payout
  'M5B_SALARY_DRAFT_READY',
  'M5B_SALARY_DRAFT_ZERO_ANOMALY',
  'M5B_SALARY_PAID',
  'M5B_SALARY_PAYOUT_WARNING',
] as const;

export type NotificationTemplateKey = (typeof NOTIFICATION_TEMPLATE_KEYS)[number];
export type TemplateLocale = 'zh' | 'en';

export interface ScheduleDisplayInput {
  mode: 'SINGLE_OR_FEW' | 'WEEKLY_RECURRING' | 'IRREGULAR_MULTI';
  slots?: Array<{ lessonDate: string; startAt: string; endAt?: string }>;
  /** 0 (Sun) - 6 (Sat) for weekly recurring */
  weekday?: number;
  slotStartAt?: string;
  slotEndAt?: string;
  firstLessonDate?: string;
  lastLessonDate?: string;
  totalLessons?: number;
}

export interface PriceDisplayInput {
  tierPoints?: number | null;
  priceTierIcon?: string | null;
  totalLessons?: number | null;
  totalPoints?: number | null;
  cashDuePoints?: number | null;
  isFullyPrePooled?: boolean;
}

export interface StudentDisplayInput {
  canonicalEnglishName: string;
  /** Optional pet name; physically stripped unless businessView === 'PARENT' && !isGroupClass */
  petName?: string | null;
}

export interface M1bWeeklyTemplateConflictPayload {
  teacherName: string;
  schedule?: ScheduleDisplayInput;
  affectedLessonCount?: number;
  student?: StudentDisplayInput;
  className?: string;
}

export interface M1bPriceChangePayload {
  teacherName: string;
  student?: StudentDisplayInput;
  price?: PriceDisplayInput;
  effectiveDate: string;
  schedule?: ScheduleDisplayInput;
}

export interface M1cClassDissolvedAdminPayload {
  className: string;
  groupMasterName?: string;
  dissolveReason?: string;
  voidedLessonCount?: number;
  scheduledVoidedCount?: number;
  pendingVoidedCount?: number;
  price?: PriceDisplayInput;
}

export interface M1cClassDissolvedTeacherPayload {
  className: string;
  schedule?: ScheduleDisplayInput;
  releasedLessonCount?: number;
  firstLessonDate?: string;
}

export interface M1cClassDissolvedParentPayload {
  className: string;
  schedule?: ScheduleDisplayInput;
  cancelledLessonCount?: number;
}

export interface M2aRenewalPayload {
  orderNo?: string;
  student?: StudentDisplayInput;
  className?: string;
  teacherName?: string;
  schedule?: ScheduleDisplayInput;
  price?: PriceDisplayInput;
  deadlineAt?: string;
  conflictCount?: number;
  uploadedAt?: string;
  rejectReason?: string;
  skippedWeeksText?: string;
  consecutiveOverdueRounds?: number;
  lessonCount?: number;
  maxLessons?: number;
  scheduleSummary?: string;
}

export interface M2aTrialForceSubmitAuditPayload {
  orderId: string;
  studentCanonicalName: string;
  monitorName: string;
  totalLessons: number;
  expectedPoints: number;
  receivedPoints: number;
  pointsDelta: number;
  forceReason: string;
}

export interface M2aAdminFallbackDeductionPayload {
  orderNo: string;
  student: StudentDisplayInput;
  holderDisplayName: string;
  deductedLessonCount: number;
  price?: PriceDisplayInput;
  financeRemark?: string;
}

export interface M2bAnomalyRefundCollabPayload {
  student: StudentDisplayInput;
  teacherName: string;
  schedule?: ScheduleDisplayInput;
  operatorName?: string;
  responsibility?: string;
  returnedLessonCount?: number;
}

export interface M3bAttendancePayload {
  student?: StudentDisplayInput;
  oldStudent?: StudentDisplayInput;
  newStudent?: StudentDisplayInput;
  className?: string;
  teacherName?: string;
  originalTeacherName?: string;
  substituteTeacherName?: string;
  schedule?: ScheduleDisplayInput;
  oldSchedule?: ScheduleDisplayInput;
  newSchedule?: ScheduleDisplayInput;
  lessonCount?: number;
  exceptionType?: string;
  noteExcerpt?: string;
  reason?: string;
}

export interface M3dSchedulingPayload {
  scheduleMode?: string;
  student?: StudentDisplayInput;
  className?: string;
  teacherName?: string;
  requesterMonitorName?: string;
  schedule?: ScheduleDisplayInput;
  oldSchedule?: ScheduleDisplayInput;
  newSchedule?: ScheduleDisplayInput;
  lessonCount?: number;
  orderNo?: string;
  conflictType?: string;
  subCancelled?: boolean;
}

export interface M5aTransferPayload {
  orderNo: string;
  isoWeekCode: string;
  price?: PriceDisplayInput;
  holderDisplayName?: string;
  proxyAdminName?: string;
  rejectReason?: string;
  deadlineHint?: string;
}

export interface M5bSalaryPayload {
  reportNo: string;
  isoWeekCode: string;
  actualAttendanceTotalCount?: number;
  payoutSettlementTotalCount?: number;
  adjustmentsSummary?: string;
  warningMessage?: string;
}

export interface NotificationTemplatePayloadMap {
  M1B_WEEKLY_TEMPLATE_CONFLICT: M1bWeeklyTemplateConflictPayload;
  M1B_PRICE_CHANGE_SCHEDULED: M1bPriceChangePayload;
  M1B_PRICE_CHANGE_APPLIED: M1bPriceChangePayload;

  M1C_CLASS_DISSOLVED_ADMIN: M1cClassDissolvedAdminPayload;
  M1C_CLASS_DISSOLVED_TEACHER: M1cClassDissolvedTeacherPayload;
  M1C_CLASS_DISSOLVED_SUB: M1cClassDissolvedTeacherPayload;
  M1C_CLASS_DISSOLVED_PARENT: M1cClassDissolvedParentPayload;

  M2A_RENEWAL_FIRST_BILL: M2aRenewalPayload;
  M2A_ZERO_FREE_WEEKS: M2aRenewalPayload;
  M2A_T24H_REMINDER: M2aRenewalPayload;
  M2A_GROUP_T48H_REMINDER: M2aRenewalPayload;
  M2A_PROOF_PENDING_URGENT: M2aRenewalPayload;
  M2A_OVERDUE_RELEASED: M2aRenewalPayload;
  M2A_SKIPPED_RESIGNATION: M2aRenewalPayload;
  M2A_SKIPPED_HANDOVER_FROZEN: M2aRenewalPayload;
  M2A_SKIPPED_NO_EFFECTIVE_TIER: M2aRenewalPayload;
  M2A_SKIPPED_TRIAL_LIMIT: M2aRenewalPayload;
  M2A_TRIAL_FORCE_SUBMIT_AUDIT: M2aTrialForceSubmitAuditPayload;
  M2A_GROUP_RENEWAL_PAUSED: M2aRenewalPayload;
  M2A_RENEWAL_UPDATED: M2aRenewalPayload;
  M2A_PARENT_REQUEST: M2aRenewalPayload;
  M2A_PARTIAL_WEEKS_SKIPPED: M2aRenewalPayload;
  M2A_PARENT_PROOF_UPLOADED: M2aRenewalPayload;
  M2A_PARENT_DECLINED: M2aRenewalPayload;
  M2A_PROOF_REJECTED: M2aRenewalPayload;
  M2A_ADMIN_FALLBACK_DEDUCTION_ADMIN: M2aAdminFallbackDeductionPayload;
  M2A_ADMIN_FALLBACK_DEDUCTION_MONITOR: M2aAdminFallbackDeductionPayload;

  M4B_PRE_SCHEDULE_CREATED: M2aRenewalPayload;
  M4B_PRE_SCHEDULE_REMINDER: M2aRenewalPayload;
  M4B_PRE_SCHEDULE_TRIAL_HOLDER_REMINDER: M2aRenewalPayload;
  M4B_PRE_SCHEDULE_UPDATED: M2aRenewalPayload;
  M4B_PRE_SCHEDULE_PARENT_CANCELLED: M2aRenewalPayload;
  M4B_PRE_SCHEDULE_OVERDUE_RELEASED: M2aRenewalPayload;

  M2B_ANOMALY_REFUND_COLLAB: M2bAnomalyRefundCollabPayload;

  M3B_ATTENDANCE_EXCEPTION: M3bAttendancePayload;
  M3B_ANOMALY_REFUND_UNATTENDED: M3bAttendancePayload;
  M3B_ONE_STEP_SUBSTITUTION: M3bAttendancePayload;
  M3B_ONE_STEP_LEAVE_ONLY: M3bAttendancePayload;
  M3B_ASSIGN_SUBSTITUTION: M3bAttendancePayload;
  M3B_REVOKE_SUBSTITUTION: M3bAttendancePayload;
  M3B_TIMEOUT_RELEASE: M3bAttendancePayload;
  M3B_PARENT_PENDING_RELEASE: M3bAttendancePayload;
  M3B_ONE_ON_ONE_LEAVE: M3bAttendancePayload;
  M3B_SAME_TEACHER_MOVE: M3bAttendancePayload;
  M3B_CHANGE_STUDENT: M3bAttendancePayload;
  M3B_TEACHER_LEAVE: M3bAttendancePayload;
  M3B_TEACHER_LEAVE_RESUME: M3bAttendancePayload;
  M3B_GROUP_PAUSE: M3bAttendancePayload;

  M3D_SCHEDULE_COMPLETED: M3dSchedulingPayload;
  M3D_CROSS_GROUP_NOTICE: M3dSchedulingPayload;
  M3D_GROUP_MAKEUP_PARENT: M3dSchedulingPayload;
  M3D_RENEWAL_REPLACED: M3dSchedulingPayload;
  M3D_SCHEDULE_CONFLICT_MONITOR: M3dSchedulingPayload;
  M3D_SCHEDULE_CONFLICT_PARENT: M3dSchedulingPayload;
  M3D_TIMESLOT_UNSCHEDULED: M3dSchedulingPayload;
  M3D_BATCH_UNSCHEDULED: M3dSchedulingPayload;

  M5A_WEEKLY_TRANSFER_REMIND: M5aTransferPayload;
  M5A_WEEKLY_TRANSFER_PREPOOLED: M5aTransferPayload;
  M5A_TRANSFER_PROXY_SUBMITTED: M5aTransferPayload;
  M5A_TRANSFER_REJECTED: M5aTransferPayload;

  M5B_SALARY_DRAFT_READY: M5bSalaryPayload;
  M5B_SALARY_DRAFT_ZERO_ANOMALY: M5bSalaryPayload;
  M5B_SALARY_PAID: M5bSalaryPayload;
  M5B_SALARY_PAYOUT_WARNING: M5bSalaryPayload;
}

export interface RenderNotificationInput<
  K extends NotificationTemplateKey = NotificationTemplateKey,
> {
  templateKey: K;
  businessView: BusinessView;
  isGroupClass?: boolean;
  payload: NotificationTemplatePayloadMap[K];
}

export interface RenderedNotificationContent {
  titleZh: string;
  titleEn: string;
  summaryZh: string;
  summaryEn: string;
  bodyZh: string;
  bodyEn: string;
  actionLabelZh?: string;
  actionLabelEn?: string;
  emailSubjectZh: string;
  emailSubjectEn: string;
}
