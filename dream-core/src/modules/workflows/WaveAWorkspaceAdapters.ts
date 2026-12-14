/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import { ClassMapper } from '../../db/ClassMapper.js';
import { ClassStudentMapper } from '../../db/ClassStudentMapper.js';
import { CoursewareMapper } from '../../db/CoursewareMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import type { CoursewareRecord } from '../../types/classCourseware.types.js';
import type { LearningProgressViewDto } from '../courseware/courseware.types.js';
import { LearningProgressService } from '../courseware/LearningProgressService.js';
import type { SystemConfigService } from '../shared/SystemConfigService.js';
import type {
  OpsCapsuleDto,
  OpsCapsulePort,
  ParentAssetsAndBillsDto,
  ParentAssetsQueryInput,
  ParentHomeFeedPort,
  ParentHomeFeedRawData,
  ParentRawCoursewareCandidate,
  TeacherDashboardPort,
  TeacherDashboardRawData,
  TeacherRawCoursewareCandidate,
} from '../workspace/workspace.types.js';

export interface WaveAParentHomeFeedAdapterDeps {
  db?: DatabaseService;
  studentProfileMapper?: StudentProfileMapper;
  classStudentMapper?: ClassStudentMapper;
  coursewareMapper?: CoursewareMapper;
  learningProgressService?: LearningProgressService;
  systemConfigService?: SystemConfigService;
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
 * L5 Wave A read adapter (M1A/M1C/M1E -> M0) for the parent home feed.
 * Resolves real 1v1 and group-class learning progress cards while keeping
 * M2/M3 asset, reminder, and lesson slices safely empty/zero.
 */
export class WaveAParentHomeFeedAdapter implements ParentHomeFeedPort {
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly coursewareMapper: CoursewareMapper;
  private readonly learningProgressService: LearningProgressService;
  private readonly systemConfigService?: SystemConfigService;

  constructor(deps: WaveAParentHomeFeedAdapterDeps = {}) {
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(deps.db);
    this.coursewareMapper = deps.coursewareMapper ?? new CoursewareMapper(deps.db);
    this.learningProgressService =
      deps.learningProgressService ?? new LearningProgressService({ db: deps.db });
    this.systemConfigService = deps.systemConfigService;
  }

  async getRawHomeFeed(params: {
    accountId: string;
    studentProfileId?: string;
  }): Promise<ParentHomeFeedRawData> {
    const activeStudents = await this.studentProfileMapper.findActiveByAccountId(params.accountId);
    const targetStudents = params.studentProfileId
      ? activeStudents.filter((student) => student.id === params.studentProfileId)
      : activeStudents;

    const collected: TaggedProgressItem[] = [];
    const seenClassIds = new Set<string>();

    for (const student of targetStudents) {
      const studentProgress = await this.learningProgressService.listTargetProgress(
        { accountId: params.accountId, role: 'parent' },
        'STUDENT',
        student.id,
        this.systemConfigService,
        // Trusted internal aggregation: target students are already scoped to this parent account.
        { trustedInternal: true }
      );
      for (const progress of studentProgress) {
        collected.push({ progress, isGroupReadOnly: false });
      }

      const activeClassIds = await this.classStudentMapper.listActiveClassIdsByStudent(student.id);
      for (const classId of activeClassIds) {
        if (seenClassIds.has(classId)) {
          continue;
        }
        seenClassIds.add(classId);

        const classProgress = await this.learningProgressService.listTargetProgress(
          { accountId: params.accountId, role: 'parent' },
          'CLASS',
          classId,
          this.systemConfigService,
          // Trusted internal aggregation: class IDs come from the parent's own active students.
          { trustedInternal: true }
        );
        for (const progress of classProgress) {
          collected.push({ progress, isGroupReadOnly: true });
        }
      }
    }

    let coursewareCandidate: ParentRawCoursewareCandidate | null = null;
    if (collected.length > 0) {
      const sorted = [...collected].sort(compareTaggedProgress);
      const primary = sorted[0];
      const courseware = await this.coursewareMapper.findById(primary.progress.coursewareId);
      const primaryTitle = courseware
        ? courseware.nameEn || courseware.nameZh || primary.progress.coursewareId
        : primary.progress.coursewareId;
      const updatedDate =
        primary.progress.lastTeacherUpdatedAt ?? primary.progress.lastUpdatedAt;

      coursewareCandidate = {
        totalActiveCourses: collected.length,
        isGroupReadOnly: primary.isGroupReadOnly,
        primaryTitle,
        rawNote: primary.progress.processNote ?? '',
        updatedAt: updatedDate ? updatedDate.toISOString() : null,
      };
    }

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
      coursewareCandidate,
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

export interface WaveATeacherDashboardAdapterDeps {
  db?: DatabaseService;
  classMapper?: ClassMapper;
  coursewareMapper?: CoursewareMapper;
  learningProgressService?: LearningProgressService;
  systemConfigService?: SystemConfigService;
}

/**
 * L5 Wave A read adapter (M1C/M1E -> M0) for the teacher dashboard.
 * Loads class courseware candidates while keeping M3 lesson slices zero-safe.
 */
export class WaveATeacherDashboardAdapter implements TeacherDashboardPort {
  private readonly classMapper: ClassMapper;
  private readonly coursewareMapper: CoursewareMapper;
  private readonly learningProgressService: LearningProgressService;
  private readonly systemConfigService?: SystemConfigService;

  constructor(deps: WaveATeacherDashboardAdapterDeps = {}) {
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.coursewareMapper = deps.coursewareMapper ?? new CoursewareMapper(deps.db);
    this.learningProgressService =
      deps.learningProgressService ?? new LearningProgressService({ db: deps.db });
    this.systemConfigService = deps.systemConfigService;
  }

  async getRawDashboard(params: {
    accountId: string;
    teacherProfileId: string;
    upcomingOffset: number;
    completedOffset: number;
    limit: number;
  }): Promise<TeacherDashboardRawData> {
    const activeClasses = await this.classMapper.listByFilter({
      teacherProfileId: params.teacherProfileId,
      status: 'ACTIVE',
    });

    const coursewareCandidatesByTarget: Record<string, TeacherRawCoursewareCandidate[]> = {};

    if (activeClasses.length > 0) {
      const coursewares = await this.coursewareMapper.listAll();
      const coursewareMap = new Map<string, CoursewareRecord>(
        coursewares.map((cw) => [cw.id, cw])
      );

      for (const groupClass of activeClasses) {
        const progressList = await this.learningProgressService.listTargetProgress(
          {
            accountId: params.accountId,
            role: 'teacher',
            teacherProfileId: params.teacherProfileId,
          },
          'CLASS',
          groupClass.id,
          this.systemConfigService,
          // Trusted internal aggregation: classes are already filtered by teacherProfileId.
          { trustedInternal: true }
        );
        if (progressList.length === 0) {
          continue;
        }

        coursewareCandidatesByTarget[groupClass.id] = progressList.map((progress) => {
          const cw = coursewareMap.get(progress.coursewareId);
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
    }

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
      coursewareCandidatesByTarget,
    };
  }
}

export interface WaveAOpsCapsuleAdapterDeps {
  db?: DatabaseService;
  studentProfileMapper?: StudentProfileMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  classMapper?: ClassMapper;
  monitorProfileMapper?: MonitorProfileMapper;
}

/**
 * L5 Wave A read adapter (M1A/M1B/M1C -> M0) for monitor and admin home overview capsules.
 */
export class WaveAOpsCapsuleAdapter implements OpsCapsulePort {
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly classMapper: ClassMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;

  constructor(deps: WaveAOpsCapsuleAdapterDeps = {}) {
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
  }

  async getOpsCapsule(params: {
    accountId: string;
    role: 'monitor' | 'admin';
    monitorProfileId?: string;
  }): Promise<OpsCapsuleDto> {
    const isScopedMonitor = params.role === 'monitor' && Boolean(params.monitorProfileId);

    const resolveStudentCount = async (): Promise<number> => {
      if (isScopedMonitor && params.monitorProfileId) {
        if (typeof this.studentProfileMapper.listDynamicForMonitor === 'function') {
          const monitorProfile =
            typeof this.monitorProfileMapper.findById === 'function'
              ? await this.monitorProfileMapper.findById(params.monitorProfileId)
              : null;
          const managedStudents = await this.studentProfileMapper.listDynamicForMonitor(
            params.monitorProfileId,
            monitorProfile?.accountId ?? params.accountId ?? null
          );
          return managedStudents.length;
        }
      }
      return this.studentProfileMapper.countActiveProfiles();
    };

    const [studentCount, teachers, classes] = await Promise.all([
      resolveStudentCount(),
      isScopedMonitor && params.monitorProfileId
        ? this.teacherProfileMapper.findByMonitorProfileId(params.monitorProfileId)
        : this.teacherProfileMapper.findAllWithDetails(),
      this.classMapper.listByFilter({
        ...(isScopedMonitor && params.monitorProfileId
          ? { monitorProfileId: params.monitorProfileId }
          : {}),
        status: 'ACTIVE',
      }),
    ]);

    const teacherCount = teachers.filter((teacher) => teacher.status !== 'RESIGNED').length;

    return {
      studentCount,
      teacherCount,
      classCount: classes.length,
    };
  }
}
