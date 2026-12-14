/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import {
  ClassMapper,
  ClassStudentMapper,
  CoursewareMapper,
  LearningProgressService,
  type RoleResolutionSnapshot,
  StudentArchiveClassCleanupAdapter,
  StudentLifecycleService,
  StudentProfileMapper,
  TeacherProfileMapper,
  WaveAOpsCapsuleAdapter,
  WaveAParentHomeFeedAdapter,
  WaveATeacherDashboardAdapter,
  WorkspaceHomeService,
} from '../../src/index.js';

function makeParentIdentity(accountId = 'acc_parent_1'): RoleResolutionSnapshot {
  return {
    accountId,
    primaryRole: 'parent',
    effectiveRoles: ['parent'],
    adminAccount: null,
    monitorProfile: null,
    teacherProfile: null,
  };
}

describe('Wave A Cross-Module Port Wiring', () => {
  describe('StudentArchiveClassCleanupAdapter (M1A -> M1C)', () => {
    it('calls ClassStudentMapper.removeActiveMembershipsByStudent with the caller tx client', async () => {
      const mockClient = { query: jest.fn() } as unknown as PoolClient;
      const removeActiveMembershipsByStudent = jest.fn(async () => []);
      const mockClassStudentMapper = {
        removeActiveMembershipsByStudent,
      } as unknown as ClassStudentMapper;

      const adapter = new StudentArchiveClassCleanupAdapter({
        classStudentMapper: mockClassStudentMapper,
      });

      await adapter.onStudentArchivedOrDeleted('stu_00000001', 'acc_actor_01', mockClient);

      expect(removeActiveMembershipsByStudent).toHaveBeenCalledTimes(1);
      expect(removeActiveMembershipsByStudent).toHaveBeenCalledWith(
        'stu_00000001',
        'acc_actor_01',
        mockClient
      );
    });

    it('propagates student archival to ClassStudentMapper inside StudentLifecycleService tx', async () => {
      const mockClient = { query: jest.fn() } as unknown as PoolClient;
      const mockDb = {
        executeTx: jest.fn(async (fn: (client: PoolClient) => Promise<unknown>) => fn(mockClient)),
      } as unknown as DatabaseService;

      const existingStudent = {
        id: 'stu_00000002',
        accountId: 'acc_parent_1',
        status: 'ACTIVE' as const,
        realName: 'Student Two',
        englishName: 'Two',
        surnameInitial: 'S',
        age: 8,
        nickname: 'S.Two',
        nicknameSuffix: '',
        gender: 'undisclosed' as const,
        birthDate: null,
        avatarKey: null,
        preferredCourseTypeIds: [],
        archiveReasonType: null,
        preferredScheduleSlots: [],
        studentNote: '',
        noteVersion: 1,
        schedulePrefVersion: 1,
        trialOwnerMonitorId: null,
        trialContact: null,
        contactInfo: '13800138000',
        classinQrKey: null,
        claimedAt: null,
        archivedAt: null,
        reactivatedAt: null,
        reactivateCount: 0,
        lastTrialTsSettledAt: null,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z'),
        deletedAt: null,
      };

      const archivedStudent = {
        ...existingStudent,
        status: 'ARCHIVED' as const,
        archiveReasonType: 'OFFICIAL_PAUSED' as const,
      };

      const mockStudentProfileMapper = {
        findByIdForUpdate: jest.fn(async () => existingStudent),
        archiveProfile: jest.fn(async () => archivedStudent),
      } as unknown as StudentProfileMapper;

      const removeActiveMembershipsByStudent = jest.fn(async () => []);
      const cleanupAdapter = new StudentArchiveClassCleanupAdapter({
        classStudentMapper: {
          removeActiveMembershipsByStudent,
        } as unknown as ClassStudentMapper,
      });

      const lifecycleService = new StudentLifecycleService({
        db: mockDb,
        studentProfileMapper: mockStudentProfileMapper,
        studentProfileStatusLogMapper: { append: jest.fn(async () => ({})) } as never,
        auditLogMapper: { append: jest.fn(async () => ({})) } as never,
        studentAssetCheckPort: {
          isReady: () => true,
          getBlockingAssetCounts: jest.fn(async () => ({
            activeOrders: 0,
            scheduledLessons: 0,
            pendingRefunds: 0,
            activeGroupMemberships: 0,
            unsettledSettlements: 0,
          })),
          hasAnyHistory: jest.fn(async () => false),
        },
        studentArchivePropagationPort: cleanupAdapter,
      });

      const result = await lifecycleService.archiveProfile(
        { accountId: 'acc_parent_1', role: 'parent' },
        'stu_00000002',
        'trace_123'
      );

      expect(result.status).toBe('ARCHIVED');
      expect(removeActiveMembershipsByStudent).toHaveBeenCalledTimes(1);
      expect(removeActiveMembershipsByStudent).toHaveBeenCalledWith(
        'stu_00000002',
        'acc_parent_1',
        mockClient
      );
    });
  });

  describe('WaveAParentHomeFeedAdapter (M1A/M1C/M1E -> M0)', () => {
    it('resolves 1v1 and group_class learning progress with safe empty M2/M3 defaults', async () => {
      const mockStudentProfileMapper = {
        findActiveByAccountId: jest.fn(async () => [
          { id: 'stu_1', nickname: 'Alice', avatarKey: null },
        ]),
      } as unknown as StudentProfileMapper;

      const mockClassStudentMapper = {
        listActiveClassIdsByStudent: jest.fn(async () => ['cls_1']),
      } as unknown as ClassStudentMapper;

      const mockCoursewareMapper = {
        findById: jest.fn(async (id: string) => ({
          id,
          nameZh: '牛津树',
          nameEn: 'Oxford Reading Tree',
          introZh: '',
          introEn: '',
          coverKey: null,
          status: 'ACTIVE',
          createdBy: 'adm_1',
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-01T00:00:00Z'),
          deletedAt: null,
        })),
      } as unknown as CoursewareMapper;

      const mockLearningProgressService = {
        listTargetProgress: jest.fn(async (_actor: unknown, targetType: string) => {
          if (targetType === 'STUDENT') {
            return [
              {
                id: 'lp_1v1',
                targetType: 'STUDENT',
                targetId: 'stu_1',
                coursewareId: 'cw_ort',
                currentLevelId: 'lvl_1',
                processNote: 'Unit 3 completed with great pronunciation and fluency today',
                status: 'ACTIVE',
                sortOrder: 0,
                version: 2,
                lastUpdatedByAccountId: 'acc_tch_1',
                lastUpdatedByRole: 'teacher',
                lastUpdatedAt: new Date('2026-02-10T10:00:00.000Z'),
                lastTeacherUpdatedAt: new Date('2026-02-10T10:00:00.000Z'),
                primaryTeacherProfileId: 'tch_1',
                teacherUpdateStats: {},
                boundAt: new Date('2026-01-10T00:00:00.000Z'),
                removedAt: null,
                createdAt: new Date('2026-01-10T00:00:00.000Z'),
                updatedAt: new Date('2026-02-10T10:00:00.000Z'),
                isStale180d: false,
              },
            ];
          }
          return [
            {
              id: 'lp_grp',
              targetType: 'CLASS',
              targetId: 'cls_1',
              coursewareId: 'cw_phonics',
              currentLevelId: 'lvl_2',
              processNote: 'Group class lesson 5',
              status: 'ACTIVE',
              sortOrder: 0,
              version: 1,
              lastUpdatedByAccountId: 'acc_tch_2',
              lastUpdatedByRole: 'teacher',
              lastUpdatedAt: new Date('2026-02-01T10:00:00.000Z'),
              lastTeacherUpdatedAt: new Date('2026-02-01T10:00:00.000Z'),
              primaryTeacherProfileId: 'tch_2',
              teacherUpdateStats: {},
              boundAt: new Date('2026-01-15T00:00:00.000Z'),
              removedAt: null,
              createdAt: new Date('2026-01-15T00:00:00.000Z'),
              updatedAt: new Date('2026-02-01T10:00:00.000Z'),
              isStale180d: false,
            },
          ];
        }),
      } as unknown as LearningProgressService;

      const adapter = new WaveAParentHomeFeedAdapter({
        studentProfileMapper: mockStudentProfileMapper,
        classStudentMapper: mockClassStudentMapper,
        coursewareMapper: mockCoursewareMapper,
        learningProgressService: mockLearningProgressService,
      });

      const workspaceService = new WorkspaceHomeService({
        parentHomeFeedPort: adapter,
      });

      const feed = await workspaceService.getParentHomeFeed(makeParentIdentity(), {});

      expect(feed.courseCard).toBeNull();
      expect(feed.notificationCard).toBeNull();
      expect(feed.reminderCard).toBeNull();
      expect(feed.assetCard).toEqual({
        totalAvailableCount: 0,
        tierBreakdown: [],
      });
      expect(feed.coursewareCard).toEqual({
        totalActiveCourses: 2,
        isGroupReadOnly: false,
        primaryTitle: 'Oxford Reading Tree',
        summaryPreview: 'Unit 3 completed with great pronunciatio',
        updatedAt: '2026-02-10T10:00:00.000Z',
      });

      const assets = await workspaceService.getParentAssetsAndBills(makeParentIdentity(), {
        tab: 'orders',
        limit: 20,
      });
      expect(assets.assetSummary).toEqual({ totalAvailableCount: 0, tierBreakdown: [] });
      expect(assets.bookedTimeslots).toEqual([]);
      expect(assets.orders).toEqual([]);
      expect(assets.movements).toEqual([]);
      expect(assets.hasMore).toBe(false);
    });
  });

  describe('WaveATeacherDashboardAdapter (M1C/M1E -> M0)', () => {
    it('loads class courseware candidates while keeping M3 lesson slices zero-safe', async () => {
      const mockClassMapper = {
        listByFilter: jest.fn(async () => [
          {
            id: 'cls_active_1',
            name: 'Class A',
            shortName: 'CA',
            monitorProfileId: 'mon_1',
            teacherProfileId: 'tch_1',
            maxStudents: 3,
            feePointsPerLesson: 100,
            status: 'ACTIVE',
            hasEverOrdered: false,
            firstScheduledAt: null,
            autoRenewalPaused: false,
            dissolvedAt: null,
            archivedAt: null,
            createdBy: 'mon_1',
            createdAt: new Date(),
            updatedAt: new Date(),
            deletedAt: null,
          },
        ]),
      } as unknown as ClassMapper;

      const mockCoursewareMapper = {
        listAll: jest.fn(async () => [
          {
            id: 'cw_1',
            nameZh: '自然拼读',
            nameEn: 'Phonics',
            introZh: '',
            introEn: '',
            coverKey: null,
            status: 'ACTIVE',
            createdBy: 'adm_1',
            createdAt: new Date(),
            updatedAt: new Date(),
            deletedAt: null,
          },
        ]),
      } as unknown as CoursewareMapper;

      const mockLearningProgressService = {
        listTargetProgress: jest.fn(async () => [
          {
            id: 'lp_cls_1',
            targetType: 'CLASS',
            targetId: 'cls_active_1',
            coursewareId: 'cw_1',
            currentLevelId: null,
            processNote: 'Lesson 1 note',
            status: 'ACTIVE',
            sortOrder: 0,
            version: 1,
            lastUpdatedByAccountId: 'acc_tch_1',
            lastUpdatedByRole: 'teacher',
            lastUpdatedAt: new Date('2026-02-05T08:00:00.000Z'),
            lastTeacherUpdatedAt: new Date('2026-02-05T08:00:00.000Z'),
            primaryTeacherProfileId: 'tch_1',
            teacherUpdateStats: {},
            boundAt: new Date('2026-01-01T00:00:00.000Z'),
            removedAt: null,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            updatedAt: new Date('2026-02-05T08:00:00.000Z'),
            isStale180d: false,
          },
        ]),
      } as unknown as LearningProgressService;

      const adapter = new WaveATeacherDashboardAdapter({
        classMapper: mockClassMapper,
        coursewareMapper: mockCoursewareMapper,
        learningProgressService: mockLearningProgressService,
      });

      const raw = await adapter.getRawDashboard({
        accountId: 'acc_tch_1',
        teacherProfileId: 'tch_1',
        upcomingOffset: 0,
        completedOffset: 0,
        limit: 6,
      });

      expect(raw.weeklySummary).toEqual({
        completedLessons: 0,
        upcomingLessons: 0,
        totalHours: 0,
      });
      expect(raw.upcomingSlots).toEqual([]);
      expect(raw.completedSlots).toEqual([]);
      expect(raw.coursewareCandidatesByTarget?.cls_active_1).toHaveLength(1);
      expect(raw.coursewareCandidatesByTarget?.cls_active_1[0].title).toBe('Phonics');
    });
  });

  describe('WaveAOpsCapsuleAdapter (M1A/M1B/M1C -> M0)', () => {
    it('returns real student, teacher, and class counts for monitor and admin capsules', async () => {
      const mockStudentProfileMapper = {
        countActiveProfiles: jest.fn(async () => 42),
      } as unknown as StudentProfileMapper;

      const mockTeacherProfileMapper = {
        findByMonitorProfileId: jest.fn(async () => [
          { id: 'tch_1', status: 'ACTIVE' },
          { id: 'tch_2', status: 'ON_LEAVE' },
          { id: 'tch_3', status: 'RESIGNED' },
        ]),
        findAllWithDetails: jest.fn(async () => [
          { id: 'tch_1', status: 'ACTIVE' },
          { id: 'tch_2', status: 'ON_LEAVE' },
          { id: 'tch_3', status: 'RESIGNED' },
          { id: 'tch_4', status: 'RESIGNING' },
        ]),
      } as unknown as TeacherProfileMapper;

      const mockClassMapper = {
        listByFilter: jest.fn(async (filter: { monitorProfileId?: string }) =>
          filter.monitorProfileId ? [{ id: 'cls_1' }, { id: 'cls_2' }] : [{ id: 'cls_1' }, { id: 'cls_2' }, { id: 'cls_3' }]
        ),
      } as unknown as ClassMapper;

      const adapter = new WaveAOpsCapsuleAdapter({
        studentProfileMapper: mockStudentProfileMapper,
        teacherProfileMapper: mockTeacherProfileMapper,
        classMapper: mockClassMapper,
      });

      const monitorCapsule = await adapter.getOpsCapsule({
        accountId: 'acc_mon_1',
        role: 'monitor',
        monitorProfileId: 'mon_1',
      });
      expect(monitorCapsule).toEqual({
        studentCount: 42,
        teacherCount: 2,
        classCount: 2,
      });

      const adminCapsule = await adapter.getOpsCapsule({
        accountId: 'acc_adm_1',
        role: 'admin',
      });
      expect(adminCapsule).toEqual({
        studentCount: 42,
        teacherCount: 3,
        classCount: 3,
      });
    });
  });
});
