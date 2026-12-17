/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import { ClassMapper } from '../../db/ClassMapper.js';
import { ClassStudentMapper } from '../../db/ClassStudentMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { CoursewareMapper } from '../../db/CoursewareMapper.js';
import { CreditDeductionMapper } from '../../db/CreditDeductionMapper.js';
import { NotificationMapper } from '../../db/NotificationMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import {
  TimeslotMapper,
  type TeacherDashboardSlotRowRecord,
} from '../../db/TimeslotMapper.js';
import type { CoursewareRecord } from '../../types/classCourseware.types.js';
import type { LearningProgressViewDto } from '../courseware/courseware.types.js';
import { LearningProgressService } from '../courseware/LearningProgressService.js';
import type {
  NotificationBadgePort,
  NotificationBadgeSummary,
  RecentNoticeCard,
  UrgentNoticeCard,
} from '../m0/homeBadge.types.js';
import type { BusinessView, CardSurface, NotificationRecord } from '../notification/notification.types.js';
import type {
  ClassDisplayProjection,
  CoursewareDisplayProjection,
  EntityDisplayCacheService,
  StudentDisplayProjection,
  TeacherDisplayProjection,
} from '../shared/EntityDisplayCacheService.js';
import type { SystemConfigService } from '../shared/SystemConfigService.js';
import type {
  EmptyCourseMonitorContactDto,
  ParentAssetsAndBillsDto,
  ParentAssetsQueryInput,
  ParentHomeFeedCoursewareItemDto,
  ParentHomeFeedNotificationCardDto,
  ParentHomeFeedPort,
  ParentHomeFeedRawData,
  ParentHomeFeedReminderCardDto,
  ParentRawCoursewareCandidate,
  ParentRawLessonCandidate,
  TeacherDashboardPort,
  TeacherDashboardRawData,
  TeacherRawCoursewareCandidate,
  TeacherRawLessonSlot,
} from '../workspace/workspace.types.js';

const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const COURSEWARE_PREVIEW_MAX_LENGTH = 40;

async function resolveCoursewareDisplayMap(
  coursewareIds: readonly string[],
  entityDisplayCacheService: EntityDisplayCacheService | undefined,
  coursewareMapper: CoursewareMapper
): Promise<Map<string, CoursewareDisplayProjection | CoursewareRecord>> {
  if (coursewareIds.length === 0) {
    return new Map();
  }
  if (entityDisplayCacheService) {
    return entityDisplayCacheService.getCoursewareDisplayByIds(coursewareIds);
  }
  if (typeof coursewareMapper.findByIds === 'function') {
    return coursewareMapper.findByIds([...coursewareIds]);
  }
  const all = await coursewareMapper.listAll();
  return new Map(all.map((cw) => [cw.id, cw]));
}

function formatUtc8Date(ms: number): string {
  const shifted = new Date(ms + UTC8_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getUtc8WeekRange(nowMs: number, weekOffset: number): { startDate: string; endDate: string } {
  const shifted = new Date(nowMs + UTC8_OFFSET_MS);
  const dayOfWeek = shifted.getUTCDay(); // 0 = Sun, 1 = Mon, ...
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const mondayUtcMs =
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) +
    (diffToMonday + weekOffset * 7) * MS_PER_DAY;
  const sundayUtcMs = mondayUtcMs + 6 * MS_PER_DAY;
  return {
    startDate: new Date(mondayUtcMs).toISOString().slice(0, 10),
    endDate: new Date(sundayUtcMs).toISOString().slice(0, 10),
  };
}

function mapCardSurfaceToSeverity(surface: CardSurface): 'urgent' | 'warning' | 'normal' {
  if (surface === 'URGENT_RED') {
    return 'urgent';
  }
  if (surface === 'WARNING_YELLOW') {
    return 'warning';
  }
  return 'normal';
}

function truncatePreview(rawNote: string): string {
  const collapsed = rawNote.replace(/[\r\n]+/g, ' ').trim();
  if (collapsed.length <= COURSEWARE_PREVIEW_MAX_LENGTH) {
    return collapsed;
  }
  return collapsed.slice(0, COURSEWARE_PREVIEW_MAX_LENGTH);
}

function mapRolesToBusinessViews(effectiveRoles: string[]): BusinessView[] {
  const views = new Set<BusinessView>();
  for (const role of effectiveRoles) {
    if (role === 'parent') {
      views.add('PARENT');
    } else if (role === 'teacher') {
      views.add('TEACHER');
    } else if (role === 'monitor') {
      views.add('MONITOR');
      views.add('GROUP_MASTER');
    } else if (role === 'admin') {
      views.add('ADMIN');
    }
  }
  return Array.from(views);
}

// ============================================================================
// 1. ProductionNotificationBadgeAdapter
// ============================================================================

export interface ProductionNotificationBadgeAdapterDeps {
  db?: DatabaseService;
  notificationMapper?: NotificationMapper;
}

/**
 * Production NotificationBadgePort backed by NotificationMapper.listUnreadForHomeBadges.
 */
export class ProductionNotificationBadgeAdapter implements NotificationBadgePort {
  private readonly notificationMapper: NotificationMapper;

  constructor(deps: ProductionNotificationBadgeAdapterDeps = {}) {
    this.notificationMapper = deps.notificationMapper ?? new NotificationMapper(deps.db);
  }

  async getUnreadBadgeSummary(
    accountId: string,
    effectiveRoles: string[]
  ): Promise<NotificationBadgeSummary> {
    const businessViews = mapRolesToBusinessViews(effectiveRoles);
    if (businessViews.length === 0) {
      return {
        unreadCount: 0,
        parentUrgentCard: null,
        teacherRecentCard: null,
      };
    }

    const unreadRows = await this.notificationMapper.listUnreadForHomeBadges(
      accountId,
      businessViews,
      50
    );

    const parentUrgentRows = unreadRows.filter(
      (row) => row.businessView === 'PARENT' && row.cardSurface === 'URGENT_RED'
    );
    const parentUrgentCard: UrgentNoticeCard | null =
      parentUrgentRows.length > 0
        ? {
            id: parentUrgentRows[0].id,
            studentProfileId:
              parentUrgentRows[0].targetEntityType === 'STUDENT' ||
              parentUrgentRows[0].targetEntityType === 'STUDENT_PROFILE'
                ? parentUrgentRows[0].targetEntityId
                : null,
            tagCode: parentUrgentRows[0].controlledTag,
            titleZh: parentUrgentRows[0].titleZh,
            titleEn: parentUrgentRows[0].titleEn,
            summaryZh: parentUrgentRows[0].summaryZh,
            summaryEn: parentUrgentRows[0].summaryEn,
            severity: mapCardSurfaceToSeverity(parentUrgentRows[0].cardSurface),
            urgentCount: parentUrgentRows.length,
            createdAt: parentUrgentRows[0].createdAt.toISOString(),
          }
        : null;

    const teacherRows = unreadRows.filter((row) => row.businessView === 'TEACHER');
    const teacherRecentCard: RecentNoticeCard | null =
      teacherRows.length > 0
        ? {
            id: teacherRows[0].id,
            tagCode: teacherRows[0].controlledTag,
            titleZh: teacherRows[0].titleZh,
            titleEn: teacherRows[0].titleEn,
            severity: mapCardSurfaceToSeverity(teacherRows[0].cardSurface),
            unreadCount: teacherRows.length,
            createdAt: teacherRows[0].createdAt.toISOString(),
          }
        : null;

    return {
      unreadCount: unreadRows.length,
      parentUrgentCard,
      teacherRecentCard,
    };
  }
}

// ============================================================================
// 2. ProductionParentHomeFeedAdapter
// ============================================================================

export interface ProductionParentHomeFeedAdapterDeps {
  db?: DatabaseService;
  studentProfileMapper?: StudentProfileMapper;
  classStudentMapper?: ClassStudentMapper;
  coursewareMapper?: CoursewareMapper;
  learningProgressService?: LearningProgressService;
  systemConfigService?: SystemConfigService;
  notificationMapper?: NotificationMapper;
  timeslotMapper?: TimeslotMapper;
  courseOrderMapper?: CourseOrderMapper;
  creditDeductionMapper?: CreditDeductionMapper;
  now?: () => number;
  entityDisplayCacheService?: EntityDisplayCacheService;
}

interface TaggedProgressItem {
  progress: LearningProgressViewDto;
  isGroupReadOnly: boolean;
}

function getProgressSortTimeMs(progress: LearningProgressViewDto): number {
  const ref = progress.lastTeacherUpdatedAt ?? progress.lastUpdatedAt;
  return ref ? ref.getTime() : 0;
}

function compareTaggedProgress(a: TaggedProgressItem, b: TaggedProgressItem): number {
  const timeDiff = getProgressSortTimeMs(b.progress) - getProgressSortTimeMs(a.progress);
  if (timeDiff !== 0) {
    return timeDiff;
  }
  if (a.isGroupReadOnly !== b.isGroupReadOnly) {
    return a.isGroupReadOnly ? 1 : -1;
  }
  return a.progress.sortOrder - b.progress.sortOrder;
}

/**
 * Production ParentHomeFeedPort using batch Mapper queries and Promise.all.
 */
export class ProductionParentHomeFeedAdapter implements ParentHomeFeedPort {
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly coursewareMapper: CoursewareMapper;
  private readonly learningProgressService: LearningProgressService;
  private readonly systemConfigService?: SystemConfigService;
  private readonly notificationMapper: NotificationMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly creditDeductionMapper: CreditDeductionMapper;
  private readonly now: () => number;
  private readonly entityDisplayCacheService?: EntityDisplayCacheService;

  constructor(deps: ProductionParentHomeFeedAdapterDeps = {}) {
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(deps.db);
    this.coursewareMapper = deps.coursewareMapper ?? new CoursewareMapper(deps.db);
    this.learningProgressService =
      deps.learningProgressService ?? new LearningProgressService({ db: deps.db });
    this.systemConfigService = deps.systemConfigService;
    this.notificationMapper = deps.notificationMapper ?? new NotificationMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.creditDeductionMapper = deps.creditDeductionMapper ?? new CreditDeductionMapper(deps.db);
    this.now = deps.now ?? (() => Date.now());
    this.entityDisplayCacheService = deps.entityDisplayCacheService;
  }

  private filterNotificationsForStudent(
    notifications: NotificationRecord[],
    studentProfileId: string | undefined,
    classIds: string[],
    knownOrderIdsForStudent: Set<string>,
    knownTimeslotIdsForStudent: Set<string>
  ): NotificationRecord[] {
    if (!studentProfileId) {
      return notifications;
    }

    const classSet = new Set(classIds);
    return notifications.filter((n) => {
      const entityType = n.targetEntityType;
      const entityId = n.targetEntityId;
      if (!entityType || !entityId) {
        return true;
      }
      if (entityType === 'STUDENT' || entityType === 'STUDENT_PROFILE') {
        return entityId === studentProfileId;
      }
      if (entityType === 'CLASS') {
        return classSet.has(entityId);
      }
      if (entityType === 'COURSE_ORDER') {
        return knownOrderIdsForStudent.size === 0 || knownOrderIdsForStudent.has(entityId);
      }
      if (entityType === 'TIMESLOT') {
        return knownTimeslotIdsForStudent.size === 0 || knownTimeslotIdsForStudent.has(entityId);
      }
      return true;
    });
  }

  async getRawHomeFeed(params: {
    accountId: string;
    studentProfileId?: string;
  }): Promise<ParentHomeFeedRawData> {
    const activeStudents = await this.studentProfileMapper.findActiveByAccountId(params.accountId);

    if (params.studentProfileId) {
      const ownsStudent = activeStudents.some((s) => s.id === params.studentProfileId);
      if (!ownsStudent) {
        throw new ApiError(
          'Student profile not found or access denied',
          403,
          'FORBIDDEN_STUDENT_PROFILE'
        );
      }
    }

    const targetStudents = params.studentProfileId
      ? activeStudents.filter((s) => s.id === params.studentProfileId)
      : activeStudents;
    const targetStudentIds = targetStudents.map((s) => s.id);

    if (targetStudentIds.length === 0) {
      const accountHasPaidOrder =
        await this.courseOrderMapper.hasPaidOneOnOneOrderByParentAccount(params.accountId);
      return {
        filterStudentProfileId: params.studentProfileId ?? null,
        notificationCard: null,
        nextLessonCandidates: [],
        accountHasPaidOrder,
        reminderCard: null,
        assetCard: { totalAvailableCount: 0, tierBreakdown: [] },
        coursewareCandidate: null,
        emptyCourseMonitorContact: null,
      };
    }

    const classIdLists = await Promise.all(
      targetStudentIds.map((id) => this.classStudentMapper.listActiveClassIdsByStudent(id))
    );
    const uniqueClassIds = Array.from(new Set(classIdLists.flat()));

    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();

    const [
      unreadNotifications,
      upcomingLessons,
      accountHasPaidOrder,
      pendingRenewals,
      tierSummaryByStudent,
      holderMonitors,
      studentProgressLists,
      classProgressLists,
    ] = await Promise.all([
      this.notificationMapper.listUnreadForHomeBadges(params.accountId, ['PARENT'], 50),
      this.timeslotMapper.findUpcomingLessonsForStudents(
        targetStudentIds,
        uniqueClassIds,
        nowIso
      ),
      this.courseOrderMapper.hasPaidOneOnOneOrderByParentAccount(params.accountId),
      this.courseOrderMapper.findPendingRenewalByStudents(targetStudentIds),
      this.timeslotMapper.listUnscheduledTierSummariesByStudents(targetStudentIds),
      this.courseOrderMapper.findLatestHolderMonitorByStudents(targetStudentIds),
      Promise.all(
        targetStudentIds.map((studentId) =>
          this.learningProgressService.listTargetProgress(
            { accountId: params.accountId, role: 'parent' },
            'STUDENT',
            studentId,
            this.systemConfigService,
            // Trusted internal aggregation: student IDs are scoped to this parent account.
            { trustedInternal: true }
          )
        )
      ),
      Promise.all(
        uniqueClassIds.map((classId) =>
          this.learningProgressService.listTargetProgress(
            { accountId: params.accountId, role: 'parent' },
            'CLASS',
            classId,
            this.systemConfigService,
            // Trusted internal aggregation: class IDs belong to this parent's active students.
            { trustedInternal: true }
          )
        )
      ),
    ]);

    const activeStudentNameMap = new Map<string, string>(
      activeStudents.map((s) => [s.id, s.nickname])
    );

    const displayStudentIds = Array.from(
      new Set([
        ...upcomingLessons.map((l) => l.studentProfileId),
        ...pendingRenewals.map((r) => r.studentProfileId),
      ].filter((id) => id.length > 0))
    );
    const displayTeacherIds = Array.from(
      new Set(upcomingLessons.map((l) => l.teacherId).filter((id) => id.length > 0))
    );

    const [studentDisplayMap, teacherDisplayMap] = this.entityDisplayCacheService
      ? await Promise.all([
          displayStudentIds.length > 0
            ? this.entityDisplayCacheService.getStudentDisplayByIds(displayStudentIds)
            : Promise.resolve(new Map<string, StudentDisplayProjection>()),
          displayTeacherIds.length > 0
            ? this.entityDisplayCacheService.getTeacherDisplayByIds(displayTeacherIds)
            : Promise.resolve(new Map<string, TeacherDisplayProjection>()),
        ])
      : [
          new Map<string, StudentDisplayProjection>(),
          new Map<string, TeacherDisplayProjection>(),
        ];

    // 1. Notification card
    const knownOrderIds = new Set(pendingRenewals.map((r) => r.orderId));
    const knownTimeslotIds = new Set(upcomingLessons.map((l) => l.id));
    const filteredNotifications = this.filterNotificationsForStudent(
      unreadNotifications.filter((n) => n.businessView === 'PARENT'),
      params.studentProfileId,
      uniqueClassIds,
      knownOrderIds,
      knownTimeslotIds
    );

    let notificationCard: ParentHomeFeedNotificationCardDto | null = null;
    if (filteredNotifications.length > 0) {
      const top = filteredNotifications[0];
      const urgentCount = filteredNotifications.filter(
        (n) => n.cardSurface === 'URGENT_RED'
      ).length;
      const resolvedStudentId =
        params.studentProfileId ??
        (top.targetEntityType === 'STUDENT' || top.targetEntityType === 'STUDENT_PROFILE'
          ? top.targetEntityId
          : null) ??
        targetStudentIds[0];

      notificationCard = {
        id: top.id,
        studentProfileId: resolvedStudentId ?? '',
        tagCode: top.controlledTag,
        titleZh: top.titleZh,
        titleEn: top.titleEn,
        summaryZh: top.summaryZh,
        summaryEn: top.summaryEn,
        severity: mapCardSurfaceToSeverity(top.cardSurface),
        urgentCount,
        createdAt: top.createdAt.toISOString(),
      };
    }

    // 2. Upcoming lesson candidates
    const distinctLessonStudents = new Set(upcomingLessons.map((l) => l.studentProfileId));
    const nextLessonCandidates: ParentRawLessonCandidate[] = upcomingLessons.map((lesson) => {
      const otherChildrenCount = params.studentProfileId
        ? 0
        : Math.max(
            0,
            distinctLessonStudents.size - (distinctLessonStudents.has(lesson.studentProfileId) ? 1 : 0)
          );
      return {
        kind: lesson.slotKind === 'GROUP' ? 'group_class' : '1v1',
        studentProfileId: lesson.studentProfileId,
        studentNickname:
          studentDisplayMap.get(lesson.studentProfileId)?.canonicalEnglishName ??
          (lesson.studentNickname || activeStudentNameMap.get(lesson.studentProfileId) || ''),
        lessonDate: lesson.lessonDate,
        startTime: lesson.slotStartAt,
        endTime: lesson.slotEndAt,
        teacherId: lesson.teacherId,
        teacherDisplayName:
          teacherDisplayMap.get(lesson.teacherId)?.displayName ??
          (lesson.teacherDisplayName || ''),
        countdownSeconds: Math.max(0, Math.floor((lesson.lessonStartAt.getTime() - nowMs) / 1000)),
        teacherClassinQrKey: lesson.teacherClassinQrKey,
        monitorWechatQrKey: lesson.monitorWechatQrKey,
        monitorProfileId: lesson.monitorProfileId,
        canLeave: lesson.slotKind === 'ONE_ON_ONE' && lesson.leaveState === 'NONE',
        canReschedule: lesson.slotKind === 'ONE_ON_ONE' && lesson.leaveState === 'NONE',
        otherChildrenCount,
      };
    });

    // 3. Empty course monitor contact fallback
    let emptyCourseMonitorContact: EmptyCourseMonitorContactDto | null = null;
    if (nextLessonCandidates.length === 0 && holderMonitors.length > 0) {
      const contact = holderMonitors[0];
      emptyCourseMonitorContact = {
        monitorProfileId: contact.monitorProfileId,
        monitorWechatQrKey: contact.monitorWechatQrKey,
        monitorDisplayName: contact.monitorDisplayName,
      };
    }

    // 4. Renewal reminder card
    let reminderCard: ParentHomeFeedReminderCardDto | null = null;
    if (pendingRenewals.length > 0) {
      const firstRenewal = pendingRenewals[0];
      const distinctRenewalStudents = new Set(pendingRenewals.map((r) => r.studentProfileId));
      const otherChildrenCount = params.studentProfileId
        ? 0
        : Math.max(0, distinctRenewalStudents.size - 1);
      reminderCard = {
        studentProfileId: firstRenewal.studentProfileId,
        studentNickname:
          studentDisplayMap.get(firstRenewal.studentProfileId)?.canonicalEnglishName ??
          (firstRenewal.studentNickname ||
            activeStudentNameMap.get(firstRenewal.studentProfileId) ||
            ''),
        remainingCount: firstRenewal.totalLessons,
        deadlineAt: firstRenewal.overdueCancelAt
          ? firstRenewal.overdueCancelAt.toISOString()
          : null,
        monitorWechatQrKey: firstRenewal.monitorWechatQrKey,
        monitorProfileId: firstRenewal.monitorProfileId,
        otherChildrenCount,
        packageSummary: `${firstRenewal.packageName} (${firstRenewal.totalLessons} lessons)`,
      };
    }

    // 5. 1v1 unscheduled asset aggregation (excluding group classes)
    const aggregatedTiers = new Map<number, number>();
    for (const studentId of targetStudentIds) {
      const studentTiers = tierSummaryByStudent.get(studentId) ?? {};
      for (const [tierStr, count] of Object.entries(studentTiers)) {
        const tierPoints = Number(tierStr);
        aggregatedTiers.set(tierPoints, (aggregatedTiers.get(tierPoints) ?? 0) + count);
      }
    }
    const tierBreakdown = Array.from(aggregatedTiers.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([priceTierPoints, count]) => ({ priceTierPoints, count }));
    const totalAvailableCount = tierBreakdown.reduce((sum, item) => sum + item.count, 0);

    // 6. Courseware candidate + items for read-only drawer
    const collected: TaggedProgressItem[] = [];
    for (const list of studentProgressLists) {
      for (const progress of list) {
        collected.push({ progress, isGroupReadOnly: false });
      }
    }
    for (const list of classProgressLists) {
      for (const progress of list) {
        collected.push({ progress, isGroupReadOnly: true });
      }
    }

    let coursewareCandidate: ParentRawCoursewareCandidate | null = null;
    if (collected.length > 0) {
      const coursewareIds = Array.from(
        new Set(collected.map((entry) => entry.progress.coursewareId))
      );
      const coursewareDisplayMap = await resolveCoursewareDisplayMap(
        coursewareIds,
        this.entityDisplayCacheService,
        this.coursewareMapper
      );
      const sorted = [...collected].sort(compareTaggedProgress);
      const items: ParentHomeFeedCoursewareItemDto[] = sorted.map((entry) => {
        const cw = coursewareDisplayMap.get(entry.progress.coursewareId);
        const title = cw
          ? cw.nameEn || cw.nameZh || entry.progress.coursewareId
          : entry.progress.coursewareId;
        const updatedDate =
          entry.progress.lastTeacherUpdatedAt ?? entry.progress.lastUpdatedAt;
        const fullNote = entry.progress.processNote ?? '';
        return {
          coursewareId: entry.progress.coursewareId,
          title,
          isGroupReadOnly: entry.isGroupReadOnly,
          summaryPreview: truncatePreview(fullNote),
          fullNote,
          updatedAt: updatedDate ? updatedDate.toISOString() : null,
        };
      });

      const primary = items[0];
      coursewareCandidate = {
        totalActiveCourses: items.length,
        isGroupReadOnly: primary.isGroupReadOnly,
        primaryTitle: primary.title,
        rawNote: primary.fullNote,
        updatedAt: primary.updatedAt,
        items,
      };
    }

    return {
      filterStudentProfileId: params.studentProfileId ?? null,
      notificationCard,
      nextLessonCandidates,
      accountHasPaidOrder,
      reminderCard,
      assetCard: {
        totalAvailableCount,
        tierBreakdown,
      },
      coursewareCandidate,
      emptyCourseMonitorContact,
    };
  }

  async getAssetsAndBills(params: {
    accountId: string;
    query: ParentAssetsQueryInput;
  }): Promise<ParentAssetsAndBillsDto> {
    const activeStudents = await this.studentProfileMapper.findActiveByAccountId(params.accountId);

    if (params.query.studentProfileId) {
      const ownsStudent = activeStudents.some((s) => s.id === params.query.studentProfileId);
      if (!ownsStudent) {
        throw new ApiError(
          'Student profile not found or access denied',
          403,
          'FORBIDDEN_STUDENT_PROFILE'
        );
      }
    }

    const targetStudentIds = params.query.studentProfileId
      ? [params.query.studentProfileId]
      : activeStudents.map((s) => s.id);

    if (targetStudentIds.length === 0) {
      return {
        filterStudentProfileId: params.query.studentProfileId ?? null,
        tab: params.query.tab,
        assetSummary: { totalAvailableCount: 0, tierBreakdown: [] },
        bookedTimeslots: [],
        orders: [],
        movements: [],
        nextCursor: null,
        hasMore: false,
      };
    }

    const todayUtc8 = formatUtc8Date(this.now());

    const [tierSummaryByStudent, bookedTimeslots, ordersPage, movementsPage] = await Promise.all([
      this.timeslotMapper.listUnscheduledTierSummariesByStudents(targetStudentIds),
      this.timeslotMapper.findBookedTimeslotsByStudents(targetStudentIds, todayUtc8, 50),
      params.query.tab === 'orders'
        ? this.courseOrderMapper.listParentOrdersKeyset({
            parentAccountId: params.accountId,
            studentProfileId: params.query.studentProfileId,
            cursorTs: params.query.cursorTs,
            cursorId: params.query.cursorId,
            limit: params.query.limit,
          })
        : Promise.resolve({ items: [], hasMore: false }),
      params.query.tab === 'movements'
        ? this.creditDeductionMapper.listParentMovementsKeyset({
            studentProfileIds: targetStudentIds,
            cursorTs: params.query.cursorTs,
            cursorId: params.query.cursorId,
            limit: params.query.limit,
          })
        : Promise.resolve({ items: [], hasMore: false }),
    ]);

    const activeStudentNameMap = new Map<string, string>(
      activeStudents.map((s) => [s.id, s.nickname])
    );

    const displayStudentIds = Array.from(
      new Set([
        ...bookedTimeslots.map((b) => b.studentProfileId),
        ...ordersPage.items.map((o) => o.studentProfileId),
        ...movementsPage.items.map((m) => m.studentProfileId),
      ].filter((id) => id.length > 0))
    );
    const displayTeacherIds = Array.from(
      new Set(
        bookedTimeslots
          .map((b) => b.teacherId ?? '')
          .filter((id) => id.length > 0)
      )
    );
    const displayClassIds = Array.from(
      new Set(
        ordersPage.items
          .map((o) => o.classId ?? '')
          .filter((id) => id.length > 0)
      )
    );

    const [studentDisplayMap, teacherDisplayMap, classDisplayMap] = this.entityDisplayCacheService
      ? await Promise.all([
          displayStudentIds.length > 0
            ? this.entityDisplayCacheService.getStudentDisplayByIds(displayStudentIds)
            : Promise.resolve(new Map<string, StudentDisplayProjection>()),
          displayTeacherIds.length > 0
            ? this.entityDisplayCacheService.getTeacherDisplayByIds(displayTeacherIds)
            : Promise.resolve(new Map<string, TeacherDisplayProjection>()),
          displayClassIds.length > 0
            ? this.entityDisplayCacheService.getClassDisplayByIds(displayClassIds)
            : Promise.resolve(new Map<string, ClassDisplayProjection>()),
        ])
      : [
          new Map<string, StudentDisplayProjection>(),
          new Map<string, TeacherDisplayProjection>(),
          new Map<string, ClassDisplayProjection>(),
        ];

    const enrichedBookedTimeslots = bookedTimeslots.map((slot) => ({
      tsId: slot.tsId,
      studentProfileId: slot.studentProfileId,
      studentNickname:
        studentDisplayMap.get(slot.studentProfileId)?.canonicalEnglishName ??
        (slot.studentNickname || activeStudentNameMap.get(slot.studentProfileId) || ''),
      lessonDate: slot.lessonDate,
      startTime: slot.startTime,
      endTime: slot.endTime,
      teacherDisplayName:
        (slot.teacherId ? teacherDisplayMap.get(slot.teacherId)?.displayName : undefined) ??
        (slot.teacherDisplayName || ''),
      kind: slot.kind,
      status: slot.status,
    }));

    const aggregatedTiers = new Map<number, number>();
    for (const studentId of targetStudentIds) {
      const studentTiers = tierSummaryByStudent.get(studentId) ?? {};
      for (const [tierStr, count] of Object.entries(studentTiers)) {
        const tierPoints = Number(tierStr);
        aggregatedTiers.set(tierPoints, (aggregatedTiers.get(tierPoints) ?? 0) + count);
      }
    }
    const tierBreakdown = Array.from(aggregatedTiers.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([priceTierPoints, count]) => ({ priceTierPoints, count }));
    const totalAvailableCount = tierBreakdown.reduce((sum, item) => sum + item.count, 0);

    const orders = ordersPage.items.map((o) => {
      const fallbackPackageName =
        o.packageName || (o.orderKind === 'GROUP' ? 'Group Package' : '1v1 Package');
      const resolvedPackageName =
        (o.classId ? classDisplayMap.get(o.classId)?.className : undefined) ??
        fallbackPackageName;
      return {
        orderId: o.orderId,
        studentProfileId: o.studentProfileId,
        studentNickname:
          studentDisplayMap.get(o.studentProfileId)?.canonicalEnglishName ??
          (o.studentNickname || activeStudentNameMap.get(o.studentProfileId) || ''),
        packageName: resolvedPackageName,
        totalCount: o.totalCount,
        remainingCount: o.remainingCount,
        priceTierPoints: o.priceTierPoints,
        isRenewalPinned: o.isRenewalPinned,
        status: o.status,
        createdAt: o.createdAt.toISOString(),
      };
    });

    const movements = movementsPage.items.map((m) => ({
      movementId: m.movementId,
      studentProfileId: m.studentProfileId,
      studentNickname:
        studentDisplayMap.get(m.studentProfileId)?.canonicalEnglishName ??
        (m.studentNickname || activeStudentNameMap.get(m.studentProfileId) || ''),
      deltaCount: m.deltaCount,
      reasonCode: m.reasonCode,
      orderId: m.orderId,
      tsId: m.tsId,
      totalPoints: m.totalPoints,
      financeRemark: m.financeRemark,
      createdAt: m.createdAt.toISOString(),
    }));

    const hasMore = params.query.tab === 'orders' ? ordersPage.hasMore : movementsPage.hasMore;
    let nextCursor: { cursorTs: string; cursorId: string } | null = null;
    if (hasMore) {
      if (params.query.tab === 'orders' && orders.length > 0) {
        const last = orders[orders.length - 1];
        nextCursor = { cursorTs: last.createdAt, cursorId: last.orderId };
      } else if (params.query.tab === 'movements' && movements.length > 0) {
        const last = movements[movements.length - 1];
        nextCursor = { cursorTs: last.createdAt, cursorId: last.movementId };
      }
    }

    return {
      filterStudentProfileId: params.query.studentProfileId ?? null,
      tab: params.query.tab,
      assetSummary: {
        totalAvailableCount,
        tierBreakdown,
      },
      bookedTimeslots: enrichedBookedTimeslots,
      orders,
      movements,
      nextCursor,
      hasMore,
    };
  }
}

// ============================================================================
// 3. ProductionTeacherDashboardAdapter
// ============================================================================

export interface ProductionTeacherDashboardAdapterDeps {
  db?: DatabaseService;
  timeslotMapper?: TimeslotMapper;
  classMapper?: ClassMapper;
  coursewareMapper?: CoursewareMapper;
  learningProgressService?: LearningProgressService;
  systemConfigService?: SystemConfigService;
  now?: () => number;
  entityDisplayCacheService?: EntityDisplayCacheService;
}

function mapSlotRowToTeacherRawSlot(
  row: TeacherDashboardSlotRowRecord,
  teacherProfileId: string,
  classDisplayMap: ReadonlyMap<string, ClassDisplayProjection>,
  activeClassNameMap: ReadonlyMap<string, string>
): TeacherRawLessonSlot {
  const resolvedClassName = row.classId
    ? (classDisplayMap.get(row.classId)?.className ??
      row.className ??
      activeClassNameMap.get(row.classId) ??
      null)
    : null;
  const studentNickname =
    row.slotKind === 'GROUP'
      ? row.studentNickname || resolvedClassName || ''
      : row.studentNickname;

  return {
    tsId: row.id,
    kind: row.slotKind === 'GROUP' ? 'group_class' : '1v1',
    studentProfileId: row.studentProfileId,
    classId: row.classId,
    studentNickname,
    studentNote: row.studentNote,
    lessonDate: row.lessonDate,
    startTime: row.slotStartAt,
    endTime: row.slotEndAt,
    isSub: Boolean(row.originalTeacherId && row.originalTeacherId !== teacherProfileId),
    originalTeacherId: row.originalTeacherId,
  };
}

/**
 * Production TeacherDashboardPort backed by TimeslotMapper + LearningProgressService.
 */
export class ProductionTeacherDashboardAdapter implements TeacherDashboardPort {
  private readonly timeslotMapper: TimeslotMapper;
  private readonly classMapper: ClassMapper;
  private readonly coursewareMapper: CoursewareMapper;
  private readonly learningProgressService: LearningProgressService;
  private readonly systemConfigService?: SystemConfigService;
  private readonly now: () => number;
  private readonly entityDisplayCacheService?: EntityDisplayCacheService;

  constructor(deps: ProductionTeacherDashboardAdapterDeps = {}) {
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.coursewareMapper = deps.coursewareMapper ?? new CoursewareMapper(deps.db);
    this.learningProgressService =
      deps.learningProgressService ?? new LearningProgressService({ db: deps.db });
    this.systemConfigService = deps.systemConfigService;
    this.now = deps.now ?? (() => Date.now());
    this.entityDisplayCacheService = deps.entityDisplayCacheService;
  }

  async getRawDashboard(params: {
    accountId: string;
    teacherProfileId: string;
    upcomingOffset: number;
    completedOffset: number;
    limit: number;
  }): Promise<TeacherDashboardRawData> {
    const nowMs = this.now();
    const todayStr = formatUtc8Date(nowMs);
    const upcomingEndStr = formatUtc8Date(nowMs + 6 * MS_PER_DAY);
    const completedStartStr = formatUtc8Date(nowMs - 6 * MS_PER_DAY);
    const currentWeek = getUtc8WeekRange(nowMs, 0);
    const lastWeek = getUtc8WeekRange(nowMs, -1);

    const [weeklyCounts, upcomingResult, completedResult, activeClasses] =
      await Promise.all([
        this.timeslotMapper.countTeacherWeeklySummary(
          params.teacherProfileId,
          currentWeek.startDate,
          currentWeek.endDate,
          lastWeek.startDate,
          lastWeek.endDate
        ),
        this.timeslotMapper.findTeacherDashboardSlots({
          teacherProfileId: params.teacherProfileId,
          status: 'SCHEDULED',
          fromDate: todayStr,
          toDate: upcomingEndStr,
          order: 'ASC',
          limit: params.limit,
          offset: params.upcomingOffset,
        }),
        this.timeslotMapper.findTeacherDashboardSlots({
          teacherProfileId: params.teacherProfileId,
          status: 'COMPLETED',
          fromDate: completedStartStr,
          toDate: todayStr,
          order: 'DESC',
          limit: params.limit,
          offset: params.completedOffset,
        }),
        this.classMapper.listByFilter({
          teacherProfileId: params.teacherProfileId,
          status: 'ACTIVE',
        }),
      ]);

    const studentTargetIds = new Set<string>();
    const classTargetIds = new Set<string>(activeClasses.map((c) => c.id));

    for (const row of [...upcomingResult.rows, ...completedResult.rows]) {
      if (row.slotKind === 'ONE_ON_ONE' && row.studentProfileId) {
        studentTargetIds.add(row.studentProfileId);
      } else if (row.slotKind === 'GROUP' && row.classId) {
        classTargetIds.add(row.classId);
      }
    }

    const uniqueStudents = Array.from(studentTargetIds);
    const uniqueClasses = Array.from(classTargetIds);

    const [studentProgressEntries, classProgressEntries] = await Promise.all([
      Promise.all(
        uniqueStudents.map(async (studentId) => ({
          targetId: studentId,
          progress: await this.learningProgressService.listTargetProgress(
            {
              accountId: params.accountId,
              role: 'teacher',
              teacherProfileId: params.teacherProfileId,
            },
            'STUDENT',
            studentId,
            this.systemConfigService,
            // Trusted internal aggregation: students come from this teacher's own lessons.
            { trustedInternal: true }
          ),
        }))
      ),
      Promise.all(
        uniqueClasses.map(async (classId) => ({
          targetId: classId,
          progress: await this.learningProgressService.listTargetProgress(
            {
              accountId: params.accountId,
              role: 'teacher',
              teacherProfileId: params.teacherProfileId,
            },
            'CLASS',
            classId,
            this.systemConfigService,
            // Trusted internal aggregation: classes come from this teacher's own lessons.
            { trustedInternal: true }
          ),
        }))
      ),
    ]);

    const allProgressEntries = [...studentProgressEntries, ...classProgressEntries];
    const coursewareIds = Array.from(
      new Set(
        allProgressEntries.flatMap((entry) =>
          entry.progress.map((progress) => progress.coursewareId)
        )
      )
    );
    const coursewareDisplayMap = await resolveCoursewareDisplayMap(
      coursewareIds,
      this.entityDisplayCacheService,
      this.coursewareMapper
    );
    const coursewareCandidatesByTarget: Record<string, TeacherRawCoursewareCandidate[]> = {};

    for (const entry of allProgressEntries) {
      if (entry.progress.length === 0) {
        continue;
      }
      coursewareCandidatesByTarget[entry.targetId] = entry.progress.map((progress) => {
        const cw = coursewareDisplayMap.get(progress.coursewareId);
        const updatedDate = progress.lastTeacherUpdatedAt ?? progress.lastUpdatedAt;
        return {
          coursewareId: progress.coursewareId,
          title: cw ? cw.nameEn || cw.nameZh || progress.coursewareId : progress.coursewareId,
          rawNote: progress.processNote ?? '',
          primaryUpdateTeacherId: progress.primaryTeacherProfileId,
          progressUpdatedAt: updatedDate ? updatedDate.toISOString() : null,
          sortOrder: progress.sortOrder,
        };
      });
    }

    const activeClassNameMap = new Map<string, string>(
      activeClasses.map((c) => [c.id, c.name])
    );
    const slotClassIds = Array.from(
      new Set(
        [...upcomingResult.rows, ...completedResult.rows]
          .map((row) => row.classId ?? '')
          .filter((id) => id.length > 0)
      )
    );
    const classDisplayMap =
      this.entityDisplayCacheService && slotClassIds.length > 0
        ? await this.entityDisplayCacheService.getClassDisplayByIds(slotClassIds)
        : new Map<string, ClassDisplayProjection>();

    const upcomingSlots = upcomingResult.rows.map((row) =>
      mapSlotRowToTeacherRawSlot(row, params.teacherProfileId, classDisplayMap, activeClassNameMap)
    );
    const completedSlots = completedResult.rows.map((row) =>
      mapSlotRowToTeacherRawSlot(row, params.teacherProfileId, classDisplayMap, activeClassNameMap)
    );

    const upcomingLessonsCount = Math.max(
      0,
      weeklyCounts.currentEffective - weeklyCounts.currentCompleted
    );

    return {
      weeklySummary: {
        completedLessons: weeklyCounts.currentCompleted,
        upcomingLessons: upcomingLessonsCount,
        totalHours: Number((weeklyCounts.currentEffective * 0.5).toFixed(1)),
        lastWeekCompletedLessons: weeklyCounts.lastCompleted,
        lastWeekEffectiveLessons: weeklyCounts.lastEffective,
      },
      upcomingSlots,
      completedSlots,
      upcomingTotal: upcomingResult.total,
      completedTotal: completedResult.total,
      hasMoreUpcoming: params.upcomingOffset + upcomingSlots.length < upcomingResult.total,
      hasMoreCompleted: params.completedOffset + completedSlots.length < completedResult.total,
      coursewareCandidatesByTarget,
    };
  }
}
