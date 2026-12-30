/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { request, type ApiResponse } from './auth';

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
  slotCount?: number;
  otherChildrenCount?: number;
  countdownSeconds: number;
  accountHasPaidOrder: boolean;
  teacherClassinQrKey: string | null;
  monitorWechatQrKey: string | null;
  monitorProfileId: string | null;
  canLeave: boolean;
  canReschedule: boolean;
  classMemberCount?: number;
  classmateNames?: string[];
}

export interface ParentHomeFeedReminderCardDto {
  studentProfileId: string;
  studentNickname: string;
  remainingCount: number;
  deadlineAt: string | null;
  monitorProfileId?: string | null;
  monitorWechatQrKey: string | null;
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
  levelLabel: string | null;
  processNote: string;
  isGroupReadOnly: boolean;
  studentNickname?: string;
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

export interface ParentHomeFeedDto {
  filterStudentProfileId: string | null;
  notificationCard: ParentHomeFeedNotificationCardDto | null;
  courseCard: ParentHomeFeedCourseCardDto | null;
  emptyCourseMonitorContact?: {
    monitorProfileId: string;
    monitorWechatQrKey: string | null;
    monitorDisplayName: string | null;
  } | null;
  reminderCard: ParentHomeFeedReminderCardDto | null;
  assetCard: ParentHomeFeedAssetCardDto;
  coursewareCard: ParentHomeFeedCoursewareCardDto | null;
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
  lessonDate: string;
  startTime: string;
  endTime: string;
  slotCount: number;
  totalMinutes: number;
  isSub: boolean;
  originalTeacherId: string | null;
  studentNote?: string;
  courseware: TeacherCoursewareCardDto | null;
}

export interface TeacherHomeDashboardDto {
  weeklySummary: {
    completedLessons: number;
    upcomingLessons: number;
    totalHours: number;
    lastWeekCompletedLessons?: number;
    lastWeekEffectiveLessons?: number;
  };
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

export interface OpsTodoKeysetCursor {
  tierRank: 1 | 2 | 3 | 4;
  sortTs: string;
  itemId: string;
}

export type OpsTodoCategory =
  | 'ALL'
  | 'SCHEDULING'
  | 'RENEWAL'
  | 'REFUND'
  | 'TRANSFER'
  | 'SALARY';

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
  category?: OpsTodoCategory;
  studentProfileId?: string;
  classId?: string;
  teacherId?: string;
  orderId?: string;
  transferOrderId?: string;
  salaryReportId?: string;
  overdueAt?: string;
  badgeCode?: string;
}

export type OpsTodoCountsDto = Record<OpsTodoCategory, number>;

export interface OpsTodosResponseDto {
  counts: OpsTodoCountsDto;
  items: OpsTodoItemDto[];
  nextCursor: OpsTodoKeysetCursor | null;
  hasMore: boolean;
}

export interface ParentHomeFeedQuery {
  studentProfileId?: string;
}

export interface ParentAssetsQuery {
  studentProfileId?: string;
  tab?: 'orders' | 'movements';
  cursorTs?: string;
  cursorId?: string;
  limit?: number;
}

export interface TeacherDashboardQuery {
  upcomingOffset?: number;
  completedOffset?: number;
  limit?: number;
}

export interface MonitorOpsTodosQuery {
  ownership?: 'all' | 'mine';
  category?: 'ALL' | 'SCHEDULING' | 'RENEWAL' | 'REFUND' | 'TRANSFER';
  keyword?: string;
  cursorTier?: number;
  cursorTs?: string;
  cursorId?: string;
  limit?: number;
}

export interface AdminOpsTodosQuery {
  monitorScope?: 'ALL' | 'MINE' | 'SPECIFIC';
  monitorProfileId?: string;
  category?: 'ALL' | 'SCHEDULING' | 'RENEWAL' | 'REFUND' | 'TRANSFER' | 'SALARY';
  keyword?: string;
  cursorTier?: number;
  cursorTs?: string;
  cursorId?: string;
  limit?: number;
}

function buildQueryString(params?: Record<string, string | number | undefined>): string {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

function unwrapData<T>(res: ApiResponse<T> | T): T {
  if (res && typeof res === 'object' && 'data' in res && res.data !== undefined) {
    return res.data;
  }
  return res as T;
}

export async function fetchTeachingCycle(): Promise<TeachingCycleDto> {
  const res = await request<ApiResponse<TeachingCycleDto> | TeachingCycleDto>(
    '/api/dream/v1/me/teaching-cycle',
    { method: 'GET' }
  );
  return unwrapData(res);
}

export async function fetchCurrentPolicies(): Promise<PolicySummaryDto> {
  const res = await request<ApiResponse<PolicySummaryDto> | PolicySummaryDto>(
    '/api/dream/v1/policies/current',
    { method: 'GET' }
  );
  return unwrapData(res);
}

export async function fetchParentHomeFeed(
  query?: ParentHomeFeedQuery
): Promise<ParentHomeFeedDto> {
  const qs = buildQueryString(query as Record<string, string | number | undefined>);
  const res = await request<ApiResponse<ParentHomeFeedDto> | ParentHomeFeedDto>(
    `/api/dream/v1/parent/home-feed${qs}`,
    { method: 'GET' }
  );
  return unwrapData(res);
}

export async function fetchParentAssetsAndBills(
  query?: ParentAssetsQuery
): Promise<ParentAssetsAndBillsDto> {
  const qs = buildQueryString(query as Record<string, string | number | undefined>);
  const res = await request<ApiResponse<ParentAssetsAndBillsDto> | ParentAssetsAndBillsDto>(
    `/api/dream/v1/parent/assets-and-bills${qs}`,
    { method: 'GET' }
  );
  return unwrapData(res);
}

export async function fetchTeacherHomeDashboard(
  query?: TeacherDashboardQuery
): Promise<TeacherHomeDashboardDto> {
  const qs = buildQueryString(query as Record<string, string | number | undefined>);
  const res = await request<ApiResponse<TeacherHomeDashboardDto> | TeacherHomeDashboardDto>(
    `/api/dream/v1/teacher/home-dashboard${qs}`,
    { method: 'GET' }
  );
  return unwrapData(res);
}

export async function fetchMonitorHomeCapsule(): Promise<MonitorHomeCapsuleDto> {
  const res = await request<ApiResponse<MonitorHomeCapsuleDto> | MonitorHomeCapsuleDto>(
    '/api/dream/v1/monitor/home-capsule',
    { method: 'GET' }
  );
  return unwrapData(res);
}

export async function fetchAdminHomeCapsule(): Promise<AdminHomeCapsuleDto> {
  const res = await request<ApiResponse<AdminHomeCapsuleDto> | AdminHomeCapsuleDto>(
    '/api/dream/v1/admin/home-capsule',
    { method: 'GET' }
  );
  return unwrapData(res);
}

export async function fetchMonitorOpsTodos(
  query?: MonitorOpsTodosQuery
): Promise<OpsTodosResponseDto> {
  const qs = buildQueryString(query as Record<string, string | number | undefined>);
  const res = await request<ApiResponse<OpsTodosResponseDto> | OpsTodosResponseDto>(
    `/api/dream/v1/monitor/ops-todos${qs}`,
    { method: 'GET' }
  );
  return unwrapData(res);
}

export async function fetchAdminOpsTodos(
  query?: AdminOpsTodosQuery
): Promise<OpsTodosResponseDto> {
  const qs = buildQueryString(query as Record<string, string | number | undefined>);
  const res = await request<ApiResponse<OpsTodosResponseDto> | OpsTodosResponseDto>(
    `/api/dream/v1/admin/ops-todos${qs}`,
    { method: 'GET' }
  );
  return unwrapData(res);
}
