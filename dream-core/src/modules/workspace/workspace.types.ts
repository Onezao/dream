/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { z } from 'zod';

// ============================================================================
// Query & Cursor Zod Schemas
// ============================================================================

export const ParentHomeFeedQuerySchema = z.object({
  studentProfileId: z.string().length(12).optional(),
});
export type ParentHomeFeedQueryInput = z.infer<typeof ParentHomeFeedQuerySchema>;

export const ParentAssetsQuerySchema = z.object({
  studentProfileId: z.string().length(12).optional(),
  tab: z.enum(['orders', 'movements']).optional().default('orders'),
  cursorTs: z.string().datetime({ offset: true }).optional(),
  cursorId: z.string().length(12).optional(),
  limit: z.coerce.number().int().min(10).max(50).default(20),
});
export type ParentAssetsQueryInput = z.infer<typeof ParentAssetsQuerySchema>;

export const TeacherDashboardQuerySchema = z.object({
  upcomingOffset: z.coerce.number().int().min(0).max(30).default(0),
  completedOffset: z.coerce.number().int().min(0).max(30).default(0),
  limit: z.coerce.number().int().min(1).max(6).default(6),
});
export type TeacherDashboardQueryInput = z.infer<typeof TeacherDashboardQuerySchema>;

export const OpsTodoKeysetCursorSchema = z.object({
  tierRank: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  sortTs: z.string().datetime({ offset: true }),
  itemId: z.string().length(12),
});
export type OpsTodoKeysetCursor = z.infer<typeof OpsTodoKeysetCursorSchema>;

export const MonitorOpsTodosQuerySchema = z
  .object({
    ownership: z.enum(['all', 'mine']).default('all'),
    category: z.enum(['ALL', 'SCHEDULING', 'RENEWAL', 'REFUND', 'TRANSFER']).default('ALL'),
    keyword: z.string().trim().max(64).optional(),
    cursorTier: z.coerce.number().int().min(1).max(4).optional(),
    cursorTs: z.string().datetime({ offset: true }).optional(),
    cursorId: z.string().length(12).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine(
    (v) =>
      (v.cursorTier === undefined) === (v.cursorTs === undefined) &&
      (v.cursorTs === undefined) === (v.cursorId === undefined),
    { message: 'cursorTier, cursorTs and cursorId must be provided together' }
  );
export type MonitorOpsTodosQueryInput = z.infer<typeof MonitorOpsTodosQuerySchema>;

export const AdminOpsTodosQuerySchema = z
  .object({
    monitorScope: z.enum(['ALL', 'MINE', 'SPECIFIC']).default('ALL'),
    monitorProfileId: z.string().length(12).optional(),
    category: z
      .enum(['ALL', 'SCHEDULING', 'RENEWAL', 'REFUND', 'TRANSFER', 'SALARY'])
      .default('ALL'),
    keyword: z.string().trim().max(64).optional(),
    cursorTier: z.coerce.number().int().min(1).max(4).optional(),
    cursorTs: z.string().datetime({ offset: true }).optional(),
    cursorId: z.string().length(12).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine((v) => v.monitorScope !== 'SPECIFIC' || Boolean(v.monitorProfileId), {
    message: 'monitorProfileId is required when monitorScope is SPECIFIC',
  })
  .refine(
    (v) =>
      (v.cursorTier === undefined) === (v.cursorTs === undefined) &&
      (v.cursorTs === undefined) === (v.cursorId === undefined),
    { message: 'cursorTier, cursorTs and cursorId must be provided together' }
  );
export type AdminOpsTodosQueryInput = z.infer<typeof AdminOpsTodosQuerySchema>;

// ============================================================================
// Response DTO Interfaces
// ============================================================================

export interface TeachingCycleDto {
  timezone: 'Asia/Shanghai';
  currentCycle: {
    startDate: string;
    endDate: string;
    weekIndex: 1 | 2 | 3 | 4;
  };
  nextCycle: {
    startDate: string;
    endDate: string;
  };
  anchorMonday?: string;
}

export interface PolicyDocumentSummary {
  version: string;
  effectiveDate: string;
  url: string;
}

export interface PolicySummaryDto {
  about: PolicyDocumentSummary;
  terms: PolicyDocumentSummary;
  privacy: PolicyDocumentSummary;
}

export interface ParentHomeFeedNotificationCardDto {
  id: string;
  studentProfileId: string;
  tagCode: string;
  titleZh: string;
  titleEn: string;
  summaryZh: string;
  summaryEn: string;
  severity: 'urgent' | 'warning' | 'normal';
  urgentCount: number;
  createdAt: string;
}

export interface ParentHomeFeedCourseCardDto {
  kind: '1v1' | 'group_class';
  studentProfileId: string;
  studentNickname: string;
  lessonDate: string;
  startTime: string;
  endTime: string;
  teacherId?: string;
  teacherDisplayName: string;
  countdownSeconds: number;
  accountHasPaidOrder: boolean;
  teacherClassinQrKey: string | null;
  monitorWechatQrKey: string | null;
  monitorProfileId: string | null;
  canLeave: boolean;
  canReschedule: boolean;
  slotCount?: number;
  otherChildrenCount?: number;
  classMemberCount?: number;
  classmateNames?: string[];
}

export interface ParentHomeFeedReminderCardDto {
  studentProfileId: string;
  studentNickname: string;
  remainingCount: number;
  deadlineAt: string | null;
  monitorWechatQrKey: string | null;
  monitorProfileId: string | null;
  otherChildrenCount?: number;
  packageSummary?: string;
}

export interface ParentHomeFeedAssetCardDto {
  totalAvailableCount: number;
  tierBreakdown: Array<{ priceTierPoints: number; count: number }>;
}

export interface ParentHomeFeedCoursewareItemDto {
  coursewareId: string;
  title: string;
  isGroupReadOnly: boolean;
  summaryPreview: string;
  fullNote: string;
  updatedAt: string | null;
}

export interface ParentHomeFeedCoursewareCardDto {
  totalActiveCourses: number;
  isGroupReadOnly: boolean;
  primaryTitle: string;
  summaryPreview: string;
  updatedAt: string | null;
  items?: ParentHomeFeedCoursewareItemDto[];
}

export interface EmptyCourseMonitorContactDto {
  monitorProfileId: string;
  monitorWechatQrKey: string | null;
  monitorDisplayName: string | null;
}

export interface ParentHomeFeedDto {
  filterStudentProfileId: string | null;
  notificationCard: ParentHomeFeedNotificationCardDto | null;
  courseCard: ParentHomeFeedCourseCardDto | null;
  reminderCard: ParentHomeFeedReminderCardDto | null;
  assetCard: ParentHomeFeedAssetCardDto;
  coursewareCard: ParentHomeFeedCoursewareCardDto | null;
  emptyCourseMonitorContact?: EmptyCourseMonitorContactDto | null;
}

export interface ParentAssetsAndBillsDto {
  filterStudentProfileId: string | null;
  tab: 'orders' | 'movements';
  assetSummary: ParentHomeFeedAssetCardDto;
  bookedTimeslots: Array<{
    tsId: string;
    studentProfileId: string;
    studentNickname: string;
    lessonDate: string;
    startTime: string;
    endTime: string;
    teacherDisplayName: string;
    kind: '1v1' | 'group_class';
    status: string;
  }>;
  orders: Array<{
    orderId: string;
    studentProfileId: string;
    studentNickname: string;
    packageName: string;
    totalCount: number;
    remainingCount: number;
    priceTierPoints: number;
    isRenewalPinned: boolean;
    status: string;
    createdAt: string;
  }>;
  movements: Array<{
    movementId: string;
    studentProfileId: string;
    studentNickname: string;
    deltaCount: number;
    reasonCode: string;
    orderId: string | null;
    tsId: string | null;
    totalPoints: number;
    financeRemark: string;
    createdAt: string;
  }>;
  nextCursor: { cursorTs: string; cursorId: string } | null;
  hasMore: boolean;
}

export interface TeacherCoursewareCardDto {
  totalActiveCourses: number;
  primaryTitle: string;
  summaryPreview: string;
  fullNote: string;
  updatedAt: string | null;
}

export interface TeacherLessonCardDto {
  cardId: string;
  tsIds: string[];
  kind: '1v1' | 'group_class';
  studentProfileId: string | null;
  classId: string | null;
  studentNickname: string;
  studentNote?: string;
  lessonDate: string;
  startTime: string;
  endTime: string;
  slotCount: number;
  totalMinutes: number;
  isSub: boolean;
  originalTeacherId: string | null;
  courseware: TeacherCoursewareCardDto | null;
}

export interface TeacherWeeklySummaryDto {
  completedLessons: number;
  upcomingLessons: number;
  totalHours: number;
  lastWeekCompletedLessons?: number;
  lastWeekEffectiveLessons?: number;
}

export interface TeacherHomeDashboardDto {
  weeklySummary: TeacherWeeklySummaryDto;
  upcomingClasses: TeacherLessonCardDto[];
  completedClasses: TeacherLessonCardDto[];
  upcomingTotal: number;
  completedTotal: number;
  hasMoreUpcoming: boolean;
  hasMoreCompleted: boolean;
}

export interface OpsCapsuleDto {
  studentCount: number;
  teacherCount: number;
  classCount: number;
}

export type MonitorHomeCapsuleDto = OpsCapsuleDto;
export type AdminHomeCapsuleDto = OpsCapsuleDto;

export interface OpsTodoSlotItemDto {
  tsId: string;
  ticketId: string;
  startTime: string;
  endTime: string;
}

export interface OpsTodoItemDto {
  todoId: string;
  tsId?: string;
  timeslotIds?: string[];
  ticketIds?: string[];
  lessonCount?: number;
  slots?: OpsTodoSlotItemDto[];
  isGroup?: boolean;
  className?: string;
  tierRank: 1 | 2 | 3 | 4;
  severity: 'urgent' | 'warning';
  todoType: string;
  isCrossGroupRescue: boolean;
  ownerMonitorName: string | null;
  studentNickname?: string;
  teacherDisplayName?: string;
  lessonDate?: string;
  startTime?: string;
  endTime?: string;
  rescueAllowed: boolean;
  category?: string;
  studentProfileId?: string;
  classId?: string;
  teacherId?: string;
  orderId?: string;
  transferOrderId?: string;
  salaryReportId?: string;
  overdueAt?: string;
  badgeCode?: string;
}

export interface OpsTodosResponseDto {
  counts: Record<string, number>;
  items: OpsTodoItemDto[];
  nextCursor: OpsTodoKeysetCursor | null;
  hasMore: boolean;
}

// ============================================================================
// Read-Only Port Interfaces & Raw Candidate Shapes
// ============================================================================

export interface ParentRawLessonCandidate {
  kind: '1v1' | 'group_class';
  studentProfileId: string;
  studentNickname: string;
  lessonDate: string;
  startTime: string;
  endTime: string;
  teacherId?: string;
  teacherDisplayName: string;
  countdownSeconds: number;
  teacherClassinQrKey: string | null;
  monitorWechatQrKey: string | null;
  canLeave?: boolean;
  canReschedule?: boolean;
  monitorProfileId?: string | null;
  slotCount?: number;
  otherChildrenCount?: number;
  classMemberCount?: number;
  classmateNames?: string[];
}

export interface ParentRawCoursewareCandidate {
  totalActiveCourses: number;
  isGroupReadOnly: boolean;
  primaryTitle: string;
  rawNote: string;
  updatedAt: string | null;
  items?: ParentHomeFeedCoursewareItemDto[];
}

export interface ParentHomeFeedRawData {
  filterStudentProfileId: string | null;
  notificationCard: ParentHomeFeedNotificationCardDto | null;
  nextLessonCandidates: ParentRawLessonCandidate[];
  accountHasPaidOrder: boolean;
  reminderCard: ParentHomeFeedReminderCardDto | null;
  assetCard: ParentHomeFeedAssetCardDto;
  coursewareCandidate: ParentRawCoursewareCandidate | null;
  emptyCourseMonitorContact?: EmptyCourseMonitorContactDto | null;
}

export interface ParentHomeFeedPort {
  getRawHomeFeed(params: {
    accountId: string;
    studentProfileId?: string;
  }): Promise<ParentHomeFeedRawData>;
  getAssetsAndBills(params: {
    accountId: string;
    query: ParentAssetsQueryInput;
  }): Promise<ParentAssetsAndBillsDto>;
}

export interface TeacherRawCoursewareCandidate {
  coursewareId: string;
  title: string;
  rawNote: string;
  primaryUpdateTeacherId: string | null;
  progressUpdatedAt: string | null;
  sortOrder: number;
}

export interface TeacherRawLessonSlot {
  tsId: string;
  kind: '1v1' | 'group_class';
  studentProfileId: string | null;
  classId: string | null;
  studentNickname: string;
  studentRealName?: string | null;
  studentNote?: string;
  lessonDate: string;
  startTime: string;
  endTime: string;
  isSub: boolean;
  originalTeacherId: string | null;
  coursewareCandidates?: TeacherRawCoursewareCandidate[];
}

export interface TeacherDashboardRawData {
  weeklySummary: TeacherWeeklySummaryDto;
  upcomingSlots: TeacherRawLessonSlot[];
  completedSlots: TeacherRawLessonSlot[];
  upcomingTotal: number;
  completedTotal: number;
  hasMoreUpcoming: boolean;
  hasMoreCompleted: boolean;
  coursewareCandidatesByTarget?: Record<string, TeacherRawCoursewareCandidate[]>;
}

export interface TeacherDashboardPort {
  getRawDashboard(params: {
    accountId: string;
    teacherProfileId: string;
    upcomingOffset: number;
    completedOffset: number;
    limit: number;
  }): Promise<TeacherDashboardRawData>;
}

export interface OpsCapsulePort {
  getOpsCapsule(params: {
    accountId: string;
    role: 'monitor' | 'admin';
    monitorProfileId?: string;
  }): Promise<OpsCapsuleDto>;
}

export interface OpsTodoRawItem extends OpsTodoItemDto {
  lessonStartAtMs?: number;
  ownerMonitorId?: string | null;
  realName?: string | null;
  studentRealName?: string | null;
  phone?: string | null;
  parentPhone?: string | null;
  trialContact?: string | null;
}

export interface OpsTodoAggregateRawData {
  counts: Record<string, number>;
  items: OpsTodoRawItem[];
  nextCursor: OpsTodoKeysetCursor | null;
  hasMore: boolean;
}

export interface OpsTodoAggregatePort {
  getOpsTodos(params: {
    role: 'monitor' | 'admin';
    accountId: string;
    monitorProfileId?: string;
    nowMs: number;
    query: MonitorOpsTodosQueryInput | AdminOpsTodosQueryInput;
  }): Promise<OpsTodoAggregateRawData>;
}

// ============================================================================
// Safe Empty-State Default Adapters
// ============================================================================

export class EmptyParentHomeFeedPort implements ParentHomeFeedPort {
  async getRawHomeFeed(params: {
    accountId: string;
    studentProfileId?: string;
  }): Promise<ParentHomeFeedRawData> {
    return {
      filterStudentProfileId: params.studentProfileId ?? null,
      notificationCard: null,
      nextLessonCandidates: [],
      accountHasPaidOrder: false,
      reminderCard: null,
      assetCard: {
        totalAvailableCount: 0,
        tierBreakdown: [],
      },
      coursewareCandidate: null,
    };
  }

  async getAssetsAndBills(params: {
    accountId: string;
    query: ParentAssetsQueryInput;
  }): Promise<ParentAssetsAndBillsDto> {
    return {
      filterStudentProfileId: params.query.studentProfileId ?? null,
      tab: params.query.tab,
      assetSummary: {
        totalAvailableCount: 0,
        tierBreakdown: [],
      },
      bookedTimeslots: [],
      orders: [],
      movements: [],
      nextCursor: null,
      hasMore: false,
    };
  }
}

export class EmptyTeacherDashboardPort implements TeacherDashboardPort {
  async getRawDashboard(): Promise<TeacherDashboardRawData> {
    return {
      weeklySummary: {
        completedLessons: 0,
        upcomingLessons: 0,
        totalHours: 0,
      },
      upcomingSlots: [],
      completedSlots: [],
      upcomingTotal: 0,
      completedTotal: 0,
      hasMoreUpcoming: false,
      hasMoreCompleted: false,
      coursewareCandidatesByTarget: {},
    };
  }
}

export class EmptyOpsCapsulePort implements OpsCapsulePort {
  async getOpsCapsule(): Promise<OpsCapsuleDto> {
    return {
      studentCount: 0,
      teacherCount: 0,
      classCount: 0,
    };
  }
}

export class EmptyOpsTodoAggregatePort implements OpsTodoAggregatePort {
  async getOpsTodos(): Promise<OpsTodoAggregateRawData> {
    return {
      counts: {
        ALL: 0,
        SCHEDULING: 0,
        RENEWAL: 0,
        REFUND: 0,
        TRANSFER: 0,
        SALARY: 0,
      },
      items: [],
      nextCursor: null,
      hasMore: false,
    };
  }
}
