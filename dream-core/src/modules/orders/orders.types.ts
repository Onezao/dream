/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { z } from 'zod';

export const ShortIdSchema = z.string().trim().min(1).max(12);

export type OrderKind = 'ONE_ON_ONE' | 'GROUP';
export type OrderSource = 'MANUAL' | 'AUTO_RENEWAL' | 'QUICK_BOOKING' | 'PRE_SCHEDULED';
export type PreScheduleKind = 'FIXED' | 'TEMP';
export type OrderStatus = 'PENDING_CONFIRM' | 'PAID' | 'CANCELLED';
export type NegotiationStatus = 'PENDING_MONITOR' | 'HANDLED';
export type ProofUploaderRole = 'MONITOR' | 'ADMIN' | 'PARENT';

export type TimeslotKind = 'ONE_ON_ONE' | 'GROUP';
export type TimeslotStatus = 'UNSCHEDULED' | 'SCHEDULED' | 'COMPLETED' | 'CANCELLED';
export type TimeslotScheduleKind = 'FIXED' | 'TEMP';
export type TimeslotCancelledReason = 'DEDUCTION' | 'CLASS_DISSOLVE' | 'ABNORMAL_ROLLBACK';
export type TimeslotLeaveState = 'NONE' | 'PENDING_REASSIGN';

export type DeductionKind = 'ONE_ON_ONE_MANUAL' | 'GROUP_CLASS_DISSOLVE';
export type DeductionSourceTag = 'DISSOLVE_REFUND' | 'DISSOLVE_CARRYOVER';

export const AdjustTagEnum = z.enum([
  'CHANGE_TIME',
  'CHANGE_TEACHER',
  'PAUSE_RENEWAL',
  'CHANGE_LESSON_COUNT',
  'OTHER',
]);
export type AdjustTag = z.infer<typeof AdjustTagEnum>;

export const OrderItemInputSchema = z.object({
  priceTierId: ShortIdSchema,
  lessonCount: z.number().int().min(1).max(200),
});
export type OrderItemInput = z.infer<typeof OrderItemInputSchema>;

export const CreateOneOnOneOrderSchema = z
  .object({
    studentProfileId: ShortIdSchema,
    intendedTeacherProfileId: ShortIdSchema.optional(),
    hasExtraPrepFee: z.boolean().default(false),
    items: z.array(OrderItemInputSchema).min(1).max(10),
    receivedPoints: z.number().int().positive(),
    forceSubmit: z.boolean().default(false),
    forceReason: z.string().trim().min(1).max(200).optional(),
    proofKeys: z.array(z.string().trim().min(1).max(512)).max(5).default([]),
  })
  .superRefine((val, ctx) => {
    if (val.forceSubmit && !val.forceReason) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['forceReason'],
        message: 'Force submit reason is required when forceSubmit is true',
      });
    }
    if (!val.forceSubmit && val.forceReason) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['forceReason'],
        message: 'Force submit reason must only be provided when forceSubmit is true',
      });
    }
  });
export type CreateOneOnOneOrderInput = z.input<typeof CreateOneOnOneOrderSchema>;

export const CreateGroupOrderSchema = z.object({
  classId: ShortIdSchema,
  lessonCount: z.number().int().min(1).max(200),
  receivedPoints: z.number().int().positive(),
  linkedDissolvedClassId: ShortIdSchema.optional(),
  businessRemark: z.string().trim().max(200).optional(),
  proofKeys: z.array(z.string().trim().min(1).max(512)).max(5).default([]),
});
export type CreateGroupOrderInput = z.input<typeof CreateGroupOrderSchema>;

export const CancelOrderSchema = z.object({
  reason: z.string().trim().min(1).max(200),
  expectedEditVersion: z.number().int().nonnegative(),
  cancelFixedRenewal: z.boolean().optional(),
});
export type CancelOrderInput = z.infer<typeof CancelOrderSchema>;

export const AddOrderProofsSchema = z.object({
  proofKeys: z.array(z.string().trim().min(1).max(512)).min(1).max(5),
});
export type AddOrderProofsInput = z.infer<typeof AddOrderProofsSchema>;

export const ConfirmPaymentSchema = z.object({
  expectedEditVersion: z.number().int().nonnegative().optional(),
  confirmUnder3hSlots: z.boolean().optional(),
});
export type ConfirmPaymentInput = z.infer<typeof ConfirmPaymentSchema>;

export const PreScheduleSlotInputSchema = z.object({
  lessonDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format'),
  slotStartAt: z
    .string()
    .trim()
    .regex(/^([01]\d|2[0-3]):(00|30)$/, 'Slot start time must be HH:00 or HH:30'),
});
export type PreScheduleSlotInput = z.infer<typeof PreScheduleSlotInputSchema>;

export const PreScheduleSubmitConfigSchema = z
  .object({
    enabled: z.boolean(),
    useExistingSameTierCredits: z.boolean().default(true),
    confirmDuplicatePreSchedule: z.boolean().default(false),
    hasExtraPrepFee: z.boolean().default(false),
    receivedPoints: z.number().int().positive().optional(),
    forceSubmit: z.boolean().default(false),
    forceReason: z.string().trim().min(1).max(200).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.forceSubmit && !val.forceReason) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['forceReason'],
        message: 'Force submit reason is required when forceSubmit is true',
      });
    }
    if (!val.forceSubmit && val.forceReason) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['forceReason'],
        message: 'Force submit reason must only be provided when forceSubmit is true',
      });
    }
  });
export type PreScheduleSubmitConfig = z.input<typeof PreScheduleSubmitConfigSchema>;

export interface PreScheduleHoldSlotDto {
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAt: string;
}

export interface ConvertedSlotInfo {
  timeslotId: string;
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAt: Date;
}

export interface PreScheduledOrderSummaryDto {
  id: string;
  source: OrderSource;
  preScheduleKind: PreScheduleKind;
  status: OrderStatus;
  totalLessons: number;
  expectedPoints: number | null;
  receivedPoints: number;
  overdueCancelAt: string | null;
}

export const DeleteOrderProofSchema = z.object({
  proofKey: z.string().trim().min(1).max(512),
});
export type DeleteOrderProofInput = z.infer<typeof DeleteOrderProofSchema>;

export const HoldSlotDraftSchema = z.object({
  weekday: z.number().int().min(1).max(7),
  startSlot: z.number().int().min(0).max(47),
  weekIndex: z.number().int().min(1).max(4).optional(),
});
export type HoldSlotDraft = z.infer<typeof HoldSlotDraftSchema>;

export const UpdateAutoRenewalOrderSchema = z.object({
  expectedEditVersion: z.number().int().nonnegative(),
  lessonCount: z.number().int().positive(),
  receivedPoints: z.number().int().positive(),
  teacherProfileId: ShortIdSchema.optional(),
  holdSlots: z.array(HoldSlotDraftSchema).max(40).default([]),
  preScheduleSlots: z.array(PreScheduleSlotInputSchema).max(40).optional(),
  hasExtraPrepFee: z.boolean().optional(),
  forceReason: z.string().trim().min(1).max(200).optional(),
});
export type UpdateAutoRenewalOrderInput = z.input<typeof UpdateAutoRenewalOrderSchema>;
export const UpdateHoldOrderSchema = UpdateAutoRenewalOrderSchema;
export type UpdateHoldOrderInput = UpdateAutoRenewalOrderInput;

export const ParentRenewalActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ATTACH_PROOF'),
    proofKeys: z.array(z.string().trim().min(1).max(512)).min(1).max(5),
  }),
  z.object({
    action: z.literal('REQUEST_ADJUST'),
    tags: z.array(AdjustTagEnum).min(1),
    note: z.string().trim().max(200),
  }),
  z.object({
    action: z.literal('DECLINE_RENEWAL'),
  }),
]);
export type ParentRenewalActionInput = z.infer<typeof ParentRenewalActionSchema>;

export const ReallocateGroupInputSchema = z.object({
  priceTierPoints: z.number().int().positive(),
  extraPrepFeePoints: z.union([z.literal(0), z.literal(10)]),
  lessonCount: z.number().int().min(0),
});
export type ReallocateGroupInput = z.infer<typeof ReallocateGroupInputSchema>;

export const ReallocateCreditsSchema = z.object({
  fromStudentProfileId: ShortIdSchema,
  toStudentProfileId: ShortIdSchema,
  sourceOrderId: ShortIdSchema.optional(),
  groups: z.array(ReallocateGroupInputSchema).min(1),
  remark: z.string().trim().min(1).max(200),
});
export type ReallocateCreditsInput = z.infer<typeof ReallocateCreditsSchema>;

export const ReverseReallocationCandidatesQuerySchema = z.object({
  fromStudentProfileId: ShortIdSchema,
  toStudentProfileId: ShortIdSchema,
});
export type ReverseReallocationCandidatesQueryInput = z.infer<
  typeof ReverseReallocationCandidatesQuerySchema
>;

export interface ReverseReallocationCandidateDto {
  orderId: string;
  priceTierPoints: number;
  extraPrepFeePoints: 0 | 10;
  refundableCount: number;
}

export const ListOrdersQuerySchema = z.object({
  status: z.enum(['PENDING_CONFIRM', 'PAID', 'CANCELLED']).optional(),
  source: z.enum(['MANUAL', 'AUTO_RENEWAL', 'QUICK_BOOKING', 'PRE_SCHEDULED']).optional(),
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  keyword: z.string().trim().max(64).optional(),
  holderAccountId: ShortIdSchema.optional(),
  studentProfileId: ShortIdSchema.optional(),
  orderKind: z.enum(['ONE_ON_ONE', 'GROUP']).optional(),
  hasRefundableUnscheduled: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  includePendingCount: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});
export type ListOrdersQueryInput = z.infer<typeof ListOrdersQuerySchema>;

export interface ListOrdersPageResult {
  items: CourseOrderRecord[];
  limit: number;
  offset: number;
  total: number;
  hasMore: boolean;
  pendingCount?: number;
}

export type DeductionMode = 'ORIGINAL_STUDENT' | 'ARCHIVED_REALLOCATED';

export type DeductionBlockReason =
  | 'ONLY_REALLOCATED_REMAINING'
  | 'ALL_LESSONS_SCHEDULED'
  | 'NO_REFUNDABLE_LESSONS';

export const DeductionGroupInputSchema = z.object({
  priceTierPoints: z.number().int().positive(),
  extraPrepFeePoints: z.union([z.literal(0), z.literal(10)]),
  holderId: ShortIdSchema,
  lessonCount: z.number().int().min(0),
});
export type DeductionGroupInput = z.infer<typeof DeductionGroupInputSchema>;

export const OrderDeductionLineInputSchema = z.object({
  priceTierPoints: z.number().int().positive(),
  extraPrepFeePoints: z.union([z.literal(0), z.literal(10)]),
  lessonCount: z.number().int().min(0),
});
export type OrderDeductionLineInput = z.infer<typeof OrderDeductionLineInputSchema>;

export const CreateCreditDeductionSchema = z
  .object({
    orderId: ShortIdSchema,
    mode: z.enum(['ORIGINAL_STUDENT', 'ARCHIVED_REALLOCATED']).default('ORIGINAL_STUDENT'),
    targetStudentProfileId: ShortIdSchema.optional(),
    lines: z.array(OrderDeductionLineInputSchema).min(1),
    financeRemark: z.string().trim().min(1).max(200),
    confirmValue: z.string().trim().min(1),
    confirmTotalLessons: z.number().int().positive(),
    proofKeys: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(512)
          .regex(
            /^private\/dream\/refunds\/proofs\//,
            'Proof key must be under private/dream/refunds/proofs/'
          )
      )
      .max(5)
      .default([]),
  })
  .superRefine((val, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < val.lines.length; i += 1) {
      const key = `${val.lines[i].priceTierPoints}:${val.lines[i].extraPrepFeePoints}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['lines', i],
          message: 'Duplicate (priceTierPoints, extraPrepFeePoints) line is not allowed',
        });
      }
      seen.add(key);
    }
  });
export type CreateCreditDeductionInput = z.input<typeof CreateCreditDeductionSchema>;

export const SearchOrderStudentCandidatesQuerySchema = z.object({
  q: z.string().trim().min(3).max(30),
});
export type SearchOrderStudentCandidatesQueryInput = z.infer<
  typeof SearchOrderStudentCandidatesQuerySchema
>;

export const StudentVerificationSummaryParamsSchema = z.object({
  studentId: ShortIdSchema,
});
export type StudentVerificationSummaryParamsInput = z.infer<
  typeof StudentVerificationSummaryParamsSchema
>;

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

export interface OrderActorContext {
  accountId: string;
  role: 'ADMIN' | 'MONITOR' | 'PARENT';
  isPermanentMasterAdmin?: boolean;
}

// --- DB Row & Domain Record Types ---

export interface HoldSkippedWeekInfo {
  weekIndex: number;
  lessonDate: string;
  reason: string;
}

export interface CourseOrderRow extends QueryResultRow {
  id: string;
  order_kind: string;
  source: string;
  status: string;
  student_profile_id: string | null;
  parent_account_id: string | null;
  class_id: string | null;
  holder_account_id: string;
  intended_teacher_profile_id: string | null;
  has_extra_prep_fee: boolean;
  total_lessons: number;
  expected_points: number | null;
  received_points: number;
  force_submit_reason: string | null;
  cancel_reason: string | null;
  negotiation_status: string | null;
  negotiation_tags: string[] | string | null;
  negotiation_note: string | null;
  has_proof: boolean;
  has_deduction?: boolean | string | null;
  refundable_unscheduled_count?: number | string | null;
  renewal_cycle_start: Date | string | null;
  renewal_target_key: string | null;
  overdue_cancel_at: Date | string | null;
  pre_schedule_kind: string | null;
  idempotency_key: string | null;
  hold_skip_reason: string | null;
  hold_skipped_weeks: HoldSkippedWeekInfo[] | string | null;
  linked_dissolved_class_id: string | null;
  business_remark: string | null;
  edit_version: number;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface CourseOrderRecord {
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
  negotiationStatus: NegotiationStatus | null;
  negotiationTags: string[] | null;
  negotiationNote: string | null;
  hasProof: boolean;
  hasDeduction?: boolean;
  refundableUnscheduledCount?: number;
  renewalCycleStart: string | null;
  renewalTargetKey: string | null;
  overdueCancelAt: Date | null;
  preScheduleKind: PreScheduleKind | null;
  idempotencyKey: string | null;
  holdSkipReason: string | null;
  holdSkippedWeeks: HoldSkippedWeekInfo[] | null;
  linkedDissolvedClassId: string | null;
  businessRemark: string | null;
  editVersion: number;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CourseOrderItemRow extends QueryResultRow {
  id: string;
  order_id: string;
  line_no: number;
  price_tier_id: string;
  price_tier_points: number;
  lesson_count: number;
  allocated_points: number;
  created_at: Date | string;
}

export interface CourseOrderItemRecord {
  id: string;
  orderId: string;
  lineNo: number;
  priceTierId: string;
  priceTierPoints: number;
  lessonCount: number;
  allocatedPoints: number;
  createdAt: Date;
}

export interface CourseOrderProofRow extends QueryResultRow {
  id: string;
  order_id: string;
  object_key: string;
  uploaded_by: string;
  uploader_role: string;
  created_at: Date | string;
}

export interface CourseOrderProofRecord {
  id: string;
  orderId: string;
  objectKey: string;
  uploadedBy: string;
  uploaderRole: ProofUploaderRole;
  createdAt: Date;
}

export interface ReallocationSliceDetail {
  orderId: string;
  holderAccountId: string;
  priceTierPoints: number;
  extraPrepFeePoints: 0 | 10;
  count: number;
}

export interface CourseOrderReallocationLogRow extends QueryResultRow {
  id: string;
  from_student_profile_id: string;
  to_student_profile_id: string;
  primary_holder_account_id: string | null;
  total_lessons: number;
  detail_json: ReallocationSliceDetail[] | string;
  remark: string;
  created_by: string;
  created_at: Date | string;
}

export interface CourseOrderReallocationLogRecord {
  id: string;
  fromStudentProfileId: string;
  toStudentProfileId: string;
  primaryHolderAccountId: string | null;
  totalLessons: number;
  detailJson: ReallocationSliceDetail[];
  remark: string;
  createdBy: string;
  createdAt: Date;
}

export interface TimeslotRow extends QueryResultRow {
  id: string;
  slot_kind: string;
  status: string;
  order_id: string;
  student_profile_id: string | null;
  class_id: string | null;
  holder_account_id: string;
  price_tier_points: number | null;
  extra_prep_fee_points: number;
  total_points: number;
  schedule_kind: string | null;
  cancelled_reason: string | null;
  lesson_date?: Date | string | null;
  slot_start_at?: string | null;
  slot_end_at?: string | null;
  lesson_start_at?: Date | string | null;
  lesson_end_at?: Date | string | null;
  original_teacher_id?: string | null;
  current_teacher_id?: string | null;
  actual_student_profile_id?: string | null;
  leave_state?: string | null;
  schedule_batch_id?: string | null;
  completed_at?: Date | string | null;
  transfer_note?: string | null;
  handover_transfer_order_id?: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface TimeslotRecord {
  id: string;
  slotKind: TimeslotKind;
  status: TimeslotStatus;
  orderId: string;
  studentProfileId: string | null;
  classId: string | null;
  holderAccountId: string;
  priceTierPoints: number | null;
  extraPrepFeePoints: 0 | 10;
  totalPoints: number;
  scheduleKind: TimeslotScheduleKind | null;
  cancelledReason: TimeslotCancelledReason | null;
  lessonDate?: string | null;
  slotStartAt?: string | null;
  slotEndAt?: string | null;
  lessonStartAt?: Date | null;
  lessonEndAt?: Date | null;
  originalTeacherId?: string | null;
  currentTeacherId?: string | null;
  actualStudentProfileId?: string | null;
  leaveState?: TimeslotLeaveState;
  scheduleBatchId?: string | null;
  completedAt?: Date | null;
  transferNote?: string | null;
  handoverTransferOrderId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UnscheduledTimeslotSummaryRow extends QueryResultRow {
  price_tier_points: number | null;
  extra_prep_fee_points: number;
  holder_account_id: string;
  lesson_count: number | string;
  total_points: number | string;
}

export interface UnscheduledTimeslotGroupSummary {
  priceTierPoints: number | null;
  extraPrepFeePoints: 0 | 10;
  holderAccountId: string;
  lessonCount: number;
  totalPoints: number;
  holderDisplayName: string;
  isOwnedByActor: boolean;
  requiresAdminFallbackProof: boolean;
}

export interface DeductionDetailEntry {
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

export interface CreditDeductionRow extends QueryResultRow {
  id: string;
  deduction_kind: string;
  student_profile_id: string | null;
  class_id: string | null;
  source_tag: string | null;
  total_lessons: number;
  total_points: number;
  finance_remark: string;
  detail_json: DeductionDetailEntry[] | string;
  operator_account_id: string;
  is_admin_fallback: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface CreditDeductionRecord {
  id: string;
  deductionKind: DeductionKind;
  studentProfileId: string | null;
  classId: string | null;
  sourceTag: DeductionSourceTag | null;
  totalLessons: number;
  totalPoints: number;
  financeRemark: string;
  detailJson: DeductionDetailEntry[];
  operatorAccountId: string;
  isAdminFallback: boolean;
  futureScheduledCount?: number;
  unscheduledCount?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreditDeductionOrderSliceRow extends QueryResultRow {
  id: string;
  deduction_id: string;
  order_id: string;
  holder_account_id: string;
  lesson_count: number;
  points: number;
}

export interface CreditDeductionOrderSliceRecord {
  id: string;
  deductionId: string;
  orderId: string;
  holderAccountId: string;
  lessonCount: number;
  points: number;
}

export interface CreditDeductionProofRow extends QueryResultRow {
  id: string;
  deduction_id: string;
  object_key: string;
  created_at: Date | string;
}

export interface CreditDeductionProofRecord {
  id: string;
  deductionId: string;
  objectKey: string;
  createdAt: Date;
}

export interface CreditDeductionOrderSliceDetailRecord extends CreditDeductionOrderSliceRecord {
  createdAt: Date;
  operatorName: string;
  financeRemark: string;
}

export interface CreditDeductionSliceDetailRecord extends CreditDeductionOrderSliceRecord {
  holderDisplayName: string;
}

export interface CreditDeductionDetailResult {
  deduction: CreditDeductionRecord;
  operatorName: string;
  studentNickname: string;
  className: string;
  slices: CreditDeductionSliceDetailRecord[];
  proofs: CreditDeductionProofRecord[];
}

export interface EntityStateLogRow extends QueryResultRow {
  id: string;
  entity_type: string;
  entity_id: string;
  from_status: string | null;
  to_status: string;
  actor_account_id: string | null;
  reason: string | null;
  context_json: Record<string, unknown> | string | null;
  trace_id: string | null;
  created_at: Date | string;
}

export interface EntityStateLogRecord {
  id: string;
  entityType: string;
  entityId: string;
  fromStatus: string | null;
  toStatus: string;
  actorAccountId: string | null;
  reason: string | null;
  contextJson: Record<string, unknown> | null;
  traceId: string | null;
  createdAt: Date;
}

// --- Cross-module Ports ---

export interface CreatePaidTempOrderParams {
  studentProfileId: string;
  teacherProfileId: string;
  slotCount: number;
  lessonDateUtc8: string;
  actorAccountId: string;
  actorRole: 'MONITOR' | 'ADMIN';
  proofKeys?: string[];
  traceId?: string;
}

export interface CreatePaidTempOrderResult {
  orderId: string;
  timeslotIds: string[];
  priceTierPoints: number;
}

export interface CreatePreScheduledOrderParams {
  studentProfileId: string;
  teacherProfileId: string;
  preScheduleKind: PreScheduleKind;
  priceTierId: string;
  priceTierPoints: number;
  lessonCount: number;
  hasExtraPrepFee: boolean;
  receivedPoints?: number;
  forceSubmit?: boolean;
  forceReason?: string;
  overdueCancelAt: Date;
  idempotencyKey?: string | null;
  actorAccountId: string;
  actorRole: 'MONITOR' | 'ADMIN';
  traceId?: string;
}

/**
 * Writable transactional port exposed by M2 orders for M3 scheduling.
 */
export interface OrderDeductionPort {
  checkActiveAutoRenewalOrders(
    client: PoolClient,
    studentProfileId: string
  ): Promise<{ pendingOrderIds: string[]; hasProofPendingOrder: boolean }>;
  cancelOrderWithClient(
    client: PoolClient,
    orderId: string,
    actorAccountId: string,
    reason: string,
    traceId?: string
  ): Promise<CourseOrderRecord>;
  createPaidTempOrderAndMintTimeslots(
    client: PoolClient,
    params: CreatePaidTempOrderParams
  ): Promise<CreatePaidTempOrderResult>;
  findPreScheduledByIdempotencyKey?(
    client: PoolClient,
    idempotencyKey: string
  ): Promise<CourseOrderRecord | null>;
  findActivePreScheduledByStudentTeacher?(
    client: PoolClient,
    studentProfileId: string,
    teacherProfileId: string,
    preScheduleKind: PreScheduleKind
  ): Promise<CourseOrderRecord[]>;
  createPreScheduledOrderWithClient?(
    client: PoolClient,
    params: CreatePreScheduledOrderParams
  ): Promise<CourseOrderRecord>;
}

/**
 * Optional port to resolve the permanent master admin account ID for platform-direct collections.
 */
export interface AdminAccountPort {
  getPermanentMasterAdminAccountId(client?: PoolClient): Promise<string>;
}

export interface OrderSnapshotItem {
  priceTierPoints: number | null;
  extraPrepFeePoints: 0 | 10;
  totalPoints: number;
}

export interface ConfirmPaymentResult {
  order: CourseOrderRecord;
  timeslots: TimeslotRecord[];
  idempotent: boolean;
  convertedCount?: number;
  under3hFallbackCount?: number;
  unscheduledFallbackCount?: number;
}

export interface ReferenceLeaveQuotaResult {
  effectiveLessonCount: number;
  referenceLeaveQuota: number;
}

export interface FutureScheduledLessonItem {
  timeslotId: string;
  lessonDate: string;
  startTime: string;
  endTime: string;
  teacherId: string | null;
}

export interface BlockingFutureSlotDto {
  timeslotId: string;
  lessonDate: string;
  startTime: string;
  endTime: string;
  teacherName: string;
  teacherMonitorName: string;
}

export interface DeductionPreviewResult {
  studentProfileId: string;
  studentCanonicalName: string;
  hasBlockingFutureSlots: boolean;
  blockingFutureSlots: BlockingFutureSlotDto[];
  groups: UnscheduledTimeslotGroupSummary[];
}

export interface OrderLessonDistribution {
  completedCount: number;
  scheduledCount: number;
  unscheduledRefundableCount: number;
  reallocatedCount: number;
  reallocatedUnscheduledCount: number;
  deductedCount: number;
  deductedPoints: number;
  remainingEffectivePoints: number;
}

export interface OrderReallocatedHolderSummary {
  studentProfileId: string;
  studentCanonicalName: string;
  totalCount: number;
  unscheduledCount: number;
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

export interface OrderDeductionPreviewResult {
  orderId: string;
  orderStatus: OrderStatus;
  orderKind: OrderKind;
  originalStudentProfileId: string;
  originalStudentCanonicalName: string;
  originalStudentStatus: string;
  holderAccountId: string;
  holderDisplayName: string;
  requiresAdminFallbackProof: boolean;
  distribution: OrderLessonDistribution;
  thisOrderFutureScheduledCount: number;
  otherOrdersFutureScheduledCount: number;
  canDeductNormal: boolean;
  archivedFallbackEligible: boolean;
  blockReason: DeductionBlockReason | null;
  normalLines: OrderDeductionLineDto[];
  reallocatedHolders: OrderReallocatedHolderSummary[];
  archivedFallbackHolders: ArchivedFallbackHolderDto[];
}

// --- Auto-Renewal Notification Port ---

export interface AutoRenewalNotificationEvent {
  type:
    | 'FIRST_BILL'
    | 'ZERO_FREE_WEEKS'
    | 'SKIPPED_RESIGNATION'
    | 'SKIPPED_HANDOVER_FROZEN'
    | 'SKIPPED_NO_EFFECTIVE_TIER'
    | 'SKIPPED_TRIAL_LIMIT'
    | 'OVERDUE_RELEASED'
    | 'PROOF_PENDING_URGENT'
    | 'GROUP_RENEWAL_PAUSED'
    | 'T24H_REMINDER'
    | 'GROUP_T48H_REMINDER'
    | 'RENEWAL_UPDATED'
    | 'PARENT_REQUEST'
    | 'PARTIAL_WEEKS_SKIPPED'
    | 'PARENT_PROOF_UPLOADED'
    | 'PARENT_DECLINED'
    | 'PROOF_REJECTED'
    | 'PRE_SCHEDULE_CREATED'
    | 'PRE_SCHEDULE_REMINDER'
    | 'PRE_SCHEDULE_UPDATED'
    | 'PRE_SCHEDULE_PARENT_CANCELLED'
    | 'PRE_SCHEDULE_OVERDUE_RELEASED';
  orderId?: string;
  targetKey: string;
  kind: 'ONE_ON_ONE' | 'GROUP';
  holderAccountId?: string | null;
  parentAccountId?: string | null;
  classId?: string | null;
  reason?: string;
  skippedWeeks?: HoldSkippedWeekInfo[];
  overdueCancelAt?: Date | null;
  cycleStart?: string | null;
  priceTierIcon?: string | null;
  editVersion?: number;
  eventVersion?: number;
  teacherMonitorAccountId?: string | null;
  lessonCount?: number;
  maxLessons?: number;
  isTrialNoParent?: boolean;
}

export interface AutoRenewalNotificationPort {
  dispatchAfterCommit(event: AutoRenewalNotificationEvent): Promise<void>;
}

// --- R3A Trial Force-Submit Audit Port ---

export interface TrialForceSubmitAuditPayload {
  orderId: string;
  studentProfileId: string;
  studentCanonicalName: string;
  actorAccountId: string;
  actorRole: 'MONITOR' | 'ADMIN';
  monitorName: string;
  totalLessons: number;
  expectedPoints: number;
  receivedPoints: number;
  pointsDelta: number;
  forceReason: string;
  editVersion?: number;
  traceId?: string | null;
}

export interface TrialForceSubmitAuditPort {
  notifyAfterCommit(payload: TrialForceSubmitAuditPayload): Promise<void>;
}

export interface OrderEditPermissions {
  canEditBilling: boolean;
  canEditSchedule: boolean;
  canChangeTeacher: boolean;
}

export interface OrderViewAccess {
  canView: boolean;
  isReadOnlyCollaborator: boolean;
}

export interface OrderReconciliationSummary {
  originalPoints: number;
  deductedPoints: number;
  deductedLessons: number;
  remainingEffectivePoints: number;
  remainingUnscheduledLessons: number;
}

export interface OrderHolderMonitorDto {
  id: string;
  displayName: string;
  wechatQrKey: string | null;
}
