/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  ClassMapper,
  ClassStudentMapper,
  CourseOrderMapper,
  CoursewareMapper,
  CreditDeductionMapper,
  EntityDisplayCacheService,
  LearningProgressService,
  MonitorProfileMapper,
  NotificationMapper,
  ProductionNotificationBadgeAdapter,
  ProductionParentHomeFeedAdapter,
  ProductionTeacherDashboardAdapter,
  type RoleResolutionSnapshot,
  StudentProfileMapper,
  TeacherProfileMapper,
  TimeslotMapper,
  WaveAOpsCapsuleAdapter,
  WorkspaceHomeService,
} from '../../src/index.js';

function makeParentIdentity(accountId = 'acc_parent_01'): RoleResolutionSnapshot {
  return {
    accountId,
    primaryRole: 'parent',
    effectiveRoles: ['parent'],
    adminAccount: null,
    monitorProfile: null,
    teacherProfile: null,
  };
}

describe('WorkspaceAggregationAdapters (M0 Home Feed Production Adapters)', () => {
  describe('ProductionNotificationBadgeAdapter', () => {
    it('maps effectiveRoles to businessViews, preserves urgency sort, and separates parent/teacher cards', async () => {
      const listUnreadForHomeBadges = jest.fn(async () => [
        {
          id: 'ntf_p_urgent',
          recipientAccountId: 'acc_dual_01',
          businessView: 'PARENT' as const,
          controlledTag: 'CLASS_LEAVE_APPROVED' as const,
          cardSurface: 'URGENT_RED' as const,
          readStatus: 'UNREAD' as const,
          titleZh: '请假已通过',
          titleEn: 'Leave Approved',
          summaryZh: '摘要',
          summaryEn: 'Summary',
          bodyZh: '正文',
          bodyEn: 'Body',
          actionLabelZh: null,
          actionLabelEn: null,
          actionTargetRoute: null,
          targetEntityType: 'STUDENT_PROFILE',
          targetEntityId: 'stu_00000001',
          dedupKey: null,
          contentHash: 'h1',
          sendEmail: false,
          emailSubjectZh: null,
          emailSubjectEn: null,
          dispatchState: 'DISPATCHED' as const,
          dispatchedAt: new Date('2026-03-01T01:00:00.000Z'),
          readStateUpdatedAt: null,
          createdAt: new Date('2026-03-01T01:00:00.000Z'),
        },
        {
          id: 'ntf_t_warn',
          recipientAccountId: 'acc_dual_01',
          businessView: 'TEACHER' as const,
          controlledTag: 'NEW_SCHEDULE' as const,
          cardSurface: 'WARNING_YELLOW' as const,
          readStatus: 'UNREAD' as const,
          titleZh: '新排课',
          titleEn: 'New Lesson Scheduled',
          summaryZh: '摘要2',
          summaryEn: 'Summary 2',
          bodyZh: '正文2',
          bodyEn: 'Body 2',
          actionLabelZh: null,
          actionLabelEn: null,
          actionTargetRoute: null,
          targetEntityType: 'TIMESLOT',
          targetEntityId: 'ts_000000001',
          dedupKey: null,
          contentHash: 'h2',
          sendEmail: false,
          emailSubjectZh: null,
          emailSubjectEn: null,
          dispatchState: 'DISPATCHED' as const,
          dispatchedAt: new Date('2026-03-01T02:00:00.000Z'),
          readStateUpdatedAt: null,
          createdAt: new Date('2026-03-01T02:00:00.000Z'),
        },
      ]);

      const adapter = new ProductionNotificationBadgeAdapter({
        notificationMapper: { listUnreadForHomeBadges } as unknown as NotificationMapper,
      });

      const summary = await adapter.getUnreadBadgeSummary('acc_dual_01', ['parent', 'teacher']);

      expect(listUnreadForHomeBadges).toHaveBeenCalledWith(
        'acc_dual_01',
        ['PARENT', 'TEACHER'],
        50
      );
      expect(summary.unreadCount).toBe(2);
      expect(summary.parentUrgentCard).toMatchObject({
        id: 'ntf_p_urgent',
        studentProfileId: 'stu_00000001',
        severity: 'urgent',
        urgentCount: 1,
      });
      expect(summary.teacherRecentCard).toMatchObject({
        id: 'ntf_t_warn',
        severity: 'warning',
        unreadCount: 1,
      });
    });

    it('returns empty summary when effectiveRoles has no mapped businessViews', async () => {
      const listUnreadForHomeBadges = jest.fn();
      const adapter = new ProductionNotificationBadgeAdapter({
        notificationMapper: { listUnreadForHomeBadges } as unknown as NotificationMapper,
      });

      const summary = await adapter.getUnreadBadgeSummary('acc_01', []);
      expect(summary).toEqual({
        unreadCount: 0,
        parentUrgentCard: null,
        teacherRecentCard: null,
      });
      expect(listUnreadForHomeBadges).not.toHaveBeenCalled();
    });
  });

  describe('ProductionParentHomeFeedAdapter', () => {
    function buildParentDeps(options: { hasPaidOneOnOneOrder?: boolean } = {}) {
      const mockStudentProfileMapper = {
        findActiveByAccountId: jest.fn(async () => [
          { id: 'stu_00000001', nickname: 'Alice', accountId: 'acc_parent_01', status: 'ACTIVE' },
          { id: 'stu_00000002', nickname: 'Bob', accountId: 'acc_parent_01', status: 'ACTIVE' },
        ]),
      } as unknown as StudentProfileMapper;

      const mockClassStudentMapper = {
        listActiveClassIdsByStudent: jest.fn(async (studentId: string) =>
          studentId === 'stu_00000001' ? ['cls_00000001'] : []
        ),
      } as unknown as ClassStudentMapper;

      const mockNotificationMapper = {
        listUnreadForHomeBadges: jest.fn(async () => [
          {
            id: 'ntf_stu_1',
            recipientAccountId: 'acc_parent_01',
            businessView: 'PARENT',
            controlledTag: 'RENEWAL_REMINDER',
            cardSurface: 'URGENT_RED',
            readStatus: 'UNREAD',
            titleZh: '续费提醒',
            titleEn: 'Renewal Due',
            summaryZh: 'Alice 续费',
            summaryEn: 'Alice renewal due',
            bodyZh: '正文',
            bodyEn: 'Body',
            actionLabelZh: null,
            actionLabelEn: null,
            actionTargetRoute: null,
            targetEntityType: 'STUDENT_PROFILE',
            targetEntityId: 'stu_00000001',
            dedupKey: null,
            contentHash: 'h1',
            sendEmail: false,
            emailSubjectZh: null,
            emailSubjectEn: null,
            dispatchState: 'DISPATCHED',
            dispatchedAt: new Date('2026-03-01T01:00:00.000Z'),
            readStateUpdatedAt: null,
            createdAt: new Date('2026-03-01T01:00:00.000Z'),
          },
        ]),
      } as unknown as NotificationMapper;

      const mockTimeslotMapper = {
        findUpcomingLessonsForStudents: jest.fn(async () => [
          {
            id: 'ts_group_001',
            slotKind: 'GROUP',
            studentProfileId: 'stu_00000001',
            studentNickname: 'Alice',
            classId: 'cls_00000001',
            className: 'Group A',
            lessonDate: '2026-03-10',
            slotStartAt: '19:00',
            slotEndAt: '19:25',
            lessonStartAt: new Date('2026-03-10T11:00:00.000Z'),
            lessonEndAt: new Date('2026-03-10T11:25:00.000Z'),
            teacherId: 'tch_group_01',
            teacherDisplayName: 'Teacher Group',
            teacherClassinQrKey: 'qr_grp',
            monitorProfileId: 'mon_01',
            monitorWechatQrKey: 'qr_mon_01',
            leaveState: 'NONE',
          },
          {
            id: 'ts_1v1_0001',
            slotKind: 'ONE_ON_ONE',
            studentProfileId: 'stu_00000001',
            studentNickname: 'Alice',
            classId: null,
            className: null,
            lessonDate: '2026-03-10',
            slotStartAt: '19:00',
            slotEndAt: '19:25',
            lessonStartAt: new Date('2026-03-10T11:00:00.000Z'),
            lessonEndAt: new Date('2026-03-10T11:25:00.000Z'),
            teacherId: 'tch_1v1_001',
            teacherDisplayName: 'Teacher 1v1',
            teacherClassinQrKey: 'qr_1v1',
            monitorProfileId: 'mon_01',
            monitorWechatQrKey: 'qr_mon_01',
            leaveState: 'NONE',
          },
          {
            id: 'ts_1v1_0002',
            slotKind: 'ONE_ON_ONE',
            studentProfileId: 'stu_00000001',
            studentNickname: 'Alice',
            classId: null,
            className: null,
            lessonDate: '2026-03-10',
            slotStartAt: '19:30',
            slotEndAt: '19:55',
            lessonStartAt: new Date('2026-03-10T11:30:00.000Z'),
            lessonEndAt: new Date('2026-03-10T11:55:00.000Z'),
            teacherId: 'tch_1v1_001',
            teacherDisplayName: 'Teacher 1v1',
            teacherClassinQrKey: 'qr_1v1',
            monitorProfileId: 'mon_01',
            monitorWechatQrKey: 'qr_mon_01',
            leaveState: 'NONE',
          },
        ]),
        listUnscheduledTierSummariesByStudents: jest.fn(
          async () =>
            new Map<string, Record<number, number>>([
              ['stu_00000001', { 120: 4, 150: 2 }],
              ['stu_00000002', { 120: 1 }],
            ])
        ),
        findBookedTimeslotsByStudents: jest.fn(async () => [
          {
            tsId: 'ts_1v1_0001',
            studentProfileId: 'stu_00000001',
            studentNickname: 'Alice',
            lessonDate: '2026-03-10',
            startTime: '19:00',
            endTime: '19:25',
            teacherDisplayName: 'Teacher 1v1',
            kind: '1v1',
            status: 'SCHEDULED',
          },
        ]),
      } as unknown as TimeslotMapper;

      const mockCourseOrderMapper = {
        hasPaidOneOnOneOrderByParentAccount: jest.fn(
          async () => options.hasPaidOneOnOneOrder ?? true
        ),
        findPendingRenewalByStudents: jest.fn(async () => [
          {
            orderId: 'ord_ren_0001',
            studentProfileId: 'stu_00000001',
            studentNickname: 'Alice',
            packageName: '1v1 Renewal',
            totalLessons: 10,
            priceTierPoints: 120,
            overdueCancelAt: new Date('2026-03-15T15:59:59.000Z'),
            monitorProfileId: 'mon_01',
            monitorWechatQrKey: 'qr_mon_01',
          },
        ]),
        findLatestHolderMonitorByStudents: jest.fn(async () => []),
        listParentOrdersKeyset: jest.fn(async () => ({
          hasMore: false,
          items: [
            {
              orderId: 'ord_00000001',
              studentProfileId: 'stu_00000001',
              studentNickname: 'Alice',
              packageName: '1v1 Package',
              totalCount: 10,
              remainingCount: 6,
              priceTierPoints: 120,
              isRenewalPinned: false,
              status: 'PAID',
              createdAt: new Date('2026-03-01T00:00:00.000Z'),
            },
          ],
        })),
      } as unknown as CourseOrderMapper;

      const mockCreditDeductionMapper = {
        listParentMovementsKeyset: jest.fn(async () => ({
          hasMore: false,
          items: [
            {
              movementId: 'ded_00000001',
              studentProfileId: 'stu_00000001',
              studentNickname: 'Alice',
              deltaCount: -2,
              reasonCode: 'ONE_ON_ONE_MANUAL',
              orderId: 'ord_00000001',
              tsId: null,
              totalPoints: 205,
              financeRemark: 'Offline WeChat refund',
              createdAt: new Date('2026-03-02T00:00:00.000Z'),
            },
          ],
        })),
      } as unknown as CreditDeductionMapper;

      const mockCoursewareMapper = {
        listAll: jest.fn(async () => [
          {
            id: 'cw_000000001',
            nameZh: '牛津阅读',
            nameEn: 'Oxford Reading',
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
        listTargetProgress: jest.fn(async (_actor: unknown, targetType: string, targetId: string) => {
          if (targetType === 'STUDENT' && targetId === 'stu_00000001') {
            return [
              {
                id: 'lp_1',
                targetType: 'STUDENT',
                targetId: 'stu_00000001',
                coursewareId: 'cw_000000001',
                currentLevelId: null,
                processNote: 'Unit 3 completed with great fluency',
                status: 'ACTIVE',
                sortOrder: 0,
                version: 1,
                lastUpdatedByAccountId: 'acc_tch_01',
                lastUpdatedByRole: 'teacher',
                lastUpdatedAt: new Date('2026-03-05T10:00:00.000Z'),
                lastTeacherUpdatedAt: new Date('2026-03-05T10:00:00.000Z'),
                primaryTeacherProfileId: 'tch_1v1_001',
                teacherUpdateStats: {},
                boundAt: new Date('2026-02-01T00:00:00.000Z'),
                removedAt: null,
                createdAt: new Date('2026-02-01T00:00:00.000Z'),
                updatedAt: new Date('2026-03-05T10:00:00.000Z'),
                isStale180d: false,
              },
            ];
          }
          return [];
        }),
      } as unknown as LearningProgressService;

      return {
        studentProfileMapper: mockStudentProfileMapper,
        classStudentMapper: mockClassStudentMapper,
        notificationMapper: mockNotificationMapper,
        timeslotMapper: mockTimeslotMapper,
        courseOrderMapper: mockCourseOrderMapper,
        creditDeductionMapper: mockCreditDeductionMapper,
        coursewareMapper: mockCoursewareMapper,
        learningProgressService: mockLearningProgressService,
        now: () => Date.parse('2026-03-08T11:00:00.000Z'),
      };
    }

    it('aggregates parent home feed with 1v1 priority, adjacent slot merging, paid QR gating, and batch courseware items', async () => {
      const adapter = new ProductionParentHomeFeedAdapter(buildParentDeps());
      const service = new WorkspaceHomeService({ parentHomeFeedPort: adapter });

      const feed = await service.getParentHomeFeed(makeParentIdentity(), {});

      expect(feed.courseCard).toMatchObject({
        kind: '1v1',
        studentProfileId: 'stu_00000001',
        teacherId: 'tch_1v1_001',
        startTime: '19:00',
        endTime: '19:55',
        slotCount: 2,
        accountHasPaidOrder: true,
        teacherClassinQrKey: 'qr_1v1',
      });
      expect(feed.assetCard).toEqual({
        totalAvailableCount: 7,
        tierBreakdown: [
          { priceTierPoints: 120, count: 5 },
          { priceTierPoints: 150, count: 2 },
        ],
      });
      expect(feed.coursewareCard?.items).toHaveLength(1);
      expect(feed.coursewareCard?.items?.[0].title).toBe('Oxford Reading');
      expect(feed.reminderCard?.packageSummary).toBe('1v1 Renewal (10 lessons)');
    });

    it('treats group-only paid parents as not paid for QR gating and returns null teacherClassinQrKey', async () => {
      const deps = buildParentDeps({ hasPaidOneOnOneOrder: false });
      const adapter = new ProductionParentHomeFeedAdapter(deps);
      const service = new WorkspaceHomeService({ parentHomeFeedPort: adapter });

      const raw = await adapter.getRawHomeFeed({ accountId: 'acc_parent_01' });
      expect(raw.accountHasPaidOrder).toBe(false);

      const feed = await service.getParentHomeFeed(makeParentIdentity(), {});
      expect(feed.courseCard?.accountHasPaidOrder).toBe(false);
      expect(feed.courseCard?.teacherClassinQrKey).toBeNull();
      expect(
        (deps.courseOrderMapper as unknown as {
          hasPaidOneOnOneOrderByParentAccount: jest.Mock;
        }).hasPaidOneOnOneOrderByParentAccount
      ).toHaveBeenCalledWith('acc_parent_01');
    });

    it('exposes teacherClassinQrKey when the parent has a PAID ONE_ON_ONE order', async () => {
      const deps = buildParentDeps({ hasPaidOneOnOneOrder: true });
      const adapter = new ProductionParentHomeFeedAdapter(deps);
      const service = new WorkspaceHomeService({ parentHomeFeedPort: adapter });

      const feed = await service.getParentHomeFeed(makeParentIdentity(), {});
      expect(feed.courseCard?.accountHasPaidOrder).toBe(true);
      expect(feed.courseCard?.teacherClassinQrKey).toBe('qr_1v1');
      expect(
        (deps.courseOrderMapper as unknown as {
          hasPaidOneOnOneOrderByParentAccount: jest.Mock;
        }).hasPaidOneOnOneOrderByParentAccount
      ).toHaveBeenCalledWith('acc_parent_01');
    });

    it('rejects unowned studentProfileId with 403 FORBIDDEN_STUDENT_PROFILE', async () => {
      const adapter = new ProductionParentHomeFeedAdapter(buildParentDeps());

      await expect(
        adapter.getRawHomeFeed({
          accountId: 'acc_parent_01',
          studentProfileId: 'stu_other_99',
        })
      ).rejects.toMatchObject({
        statusCode: 403,
        errorCode: 'FORBIDDEN_STUDENT_PROFILE',
      });
    });

    it('filters single-child notification out when targetEntityId belongs to another child', async () => {
      const adapter = new ProductionParentHomeFeedAdapter(buildParentDeps());

      const raw = await adapter.getRawHomeFeed({
        accountId: 'acc_parent_01',
        studentProfileId: 'stu_00000002',
      });

      expect(raw.notificationCard).toBeNull();
    });

    it('sorts student and group progress by latest update time, 1v1 before group, then sortOrder', async () => {
      const olderStudentDate = new Date('2026-12-01T00:00:00Z');
      const newerGroupDate = new Date('2026-12-05T00:00:00Z');
      const tieDate = new Date('2026-12-03T00:00:00Z');

      const deps = buildParentDeps();
      deps.classStudentMapper = {
        listActiveClassIdsByStudent: jest.fn(async () => ['cls_1']),
      } as unknown as typeof deps.classStudentMapper;
      deps.learningProgressService = {
        listTargetProgress: jest.fn(async (_actor, targetType) => {
          if (targetType === 'STUDENT') {
            return [
              {
                id: 'lp_s_old',
                coursewareId: 'cw_000000001',
                currentLevelId: null,
                processNote: 'Old student',
                sortOrder: 1,
                lastTeacherUpdatedAt: olderStudentDate,
                lastUpdatedAt: olderStudentDate,
              },
              {
                id: 'lp_s_tie',
                coursewareId: 'cw_000000001',
                currentLevelId: null,
                processNote: 'Tie student',
                sortOrder: 2,
                lastTeacherUpdatedAt: null,
                lastUpdatedAt: tieDate,
              },
            ];
          }
          return [
            {
              id: 'lp_g_new',
              coursewareId: 'cw_000000001',
              currentLevelId: null,
              processNote: 'New group',
              sortOrder: 1,
              lastTeacherUpdatedAt: newerGroupDate,
              lastUpdatedAt: newerGroupDate,
            },
            {
              id: 'lp_g_tie',
              coursewareId: 'cw_000000001',
              currentLevelId: null,
              processNote: 'Tie group',
              sortOrder: 1,
              lastTeacherUpdatedAt: tieDate,
              lastUpdatedAt: tieDate,
            },
          ];
        }),
      } as unknown as typeof deps.learningProgressService;

      const adapter = new ProductionParentHomeFeedAdapter(deps);
      const raw = await adapter.getRawHomeFeed({
        accountId: 'acc_parent_01',
        studentProfileId: 'stu_00000001',
      });

      expect(raw.coursewareCandidate?.items?.map((item) => item.fullNote)).toEqual([
        'New group',
        'Tie student',
        'Tie group',
        'Old student',
      ]);
    });

    it('returns booked timeslots, orders, and movements for getAssetsAndBills', async () => {
      const adapter = new ProductionParentHomeFeedAdapter(buildParentDeps());

      const ordersView = await adapter.getAssetsAndBills({
        accountId: 'acc_parent_01',
        query: { tab: 'orders', limit: 20 },
      });
      expect(ordersView.assetSummary.totalAvailableCount).toBe(7);
      expect(ordersView.bookedTimeslots).toHaveLength(1);
      expect(ordersView.orders).toHaveLength(1);
      expect(ordersView.movements).toEqual([]);

      const movementsView = await adapter.getAssetsAndBills({
        accountId: 'acc_parent_01',
        query: { tab: 'movements', limit: 20 },
      });
      expect(movementsView.movements).toHaveLength(1);
      expect(movementsView.movements[0]).toMatchObject({
        deltaCount: -2,
        totalPoints: 205,
        financeRemark: 'Offline WeChat refund',
      });
    });
  });

  describe('ProductionTeacherDashboardAdapter', () => {
    it('returns weekly summary, upcoming/completed slots with studentNote, and 1v1/group courseware', async () => {
      const mockTimeslotMapper = {
        countTeacherWeeklySummary: jest.fn(async () => ({
          currentCompleted: 4,
          currentEffective: 10,
          lastCompleted: 8,
          lastEffective: 8,
        })),
        findTeacherDashboardSlots: jest.fn(async (params: { status: string }) => {
          if (params.status === 'SCHEDULED') {
            return {
              total: 1,
              rows: [
                {
                  id: 'ts_up_000001',
                  slotKind: 'ONE_ON_ONE',
                  status: 'SCHEDULED',
                  studentProfileId: 'stu_00000001',
                  classId: null,
                  studentNickname: 'Alice',
                  studentNote: 'Focus on phonics',
                  className: null,
                  lessonDate: '2026-03-10',
                  slotStartAt: '19:00',
                  slotEndAt: '19:25',
                  originalTeacherId: 'tch_other_01',
                  currentTeacherId: 'tch_00000001',
                },
              ],
            };
          }
          return { total: 0, rows: [] };
        }),
      } as unknown as TimeslotMapper;

      const mockClassMapper = {
        listByFilter: jest.fn(async () => []),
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
            id: 'lp_1',
            targetType: 'STUDENT',
            targetId: 'stu_00000001',
            coursewareId: 'cw_1',
            currentLevelId: null,
            processNote: 'Lesson 2 done',
            status: 'ACTIVE',
            sortOrder: 0,
            version: 1,
            lastUpdatedByAccountId: 'acc_tch_1',
            lastUpdatedByRole: 'teacher',
            lastUpdatedAt: new Date('2026-03-09T10:00:00.000Z'),
            lastTeacherUpdatedAt: new Date('2026-03-09T10:00:00.000Z'),
            primaryTeacherProfileId: 'tch_00000001',
            teacherUpdateStats: {},
            boundAt: new Date('2026-01-01T00:00:00.000Z'),
            removedAt: null,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            updatedAt: new Date('2026-03-09T10:00:00.000Z'),
            isStale180d: false,
          },
        ]),
      } as unknown as LearningProgressService;

      const adapter = new ProductionTeacherDashboardAdapter({
        timeslotMapper: mockTimeslotMapper,
        classMapper: mockClassMapper,
        coursewareMapper: mockCoursewareMapper,
        learningProgressService: mockLearningProgressService,
        now: () => Date.parse('2026-03-10T04:00:00.000Z'),
      });

      const service = new WorkspaceHomeService({ teacherDashboardPort: adapter });
      const dashboard = await service.getTeacherHomeDashboard(
        {
          accountId: 'acc_tch_01',
          primaryRole: 'teacher',
          effectiveRoles: ['teacher'],
          adminAccount: null,
          monitorProfile: null,
          teacherProfile: { id: 'tch_00000001' } as never,
        },
        { upcomingOffset: 0, completedOffset: 0, limit: 6 }
      );

      expect(dashboard.weeklySummary).toEqual({
        completedLessons: 4,
        upcomingLessons: 6,
        totalHours: 5,
        lastWeekCompletedLessons: 8,
        lastWeekEffectiveLessons: 8,
      });
      expect(dashboard.upcomingClasses[0]).toMatchObject({
        cardId: 'ts_up_000001',
        studentNickname: 'Alice',
        studentNote: 'Focus on phonics',
        isSub: true,
      });
      expect(dashboard.upcomingClasses[0].courseware?.primaryTitle).toBe('Phonics');
    });
  });

  describe('WaveAOpsCapsuleAdapter monitor scoped student count', () => {
    it('uses listDynamicForMonitor when role is monitor with monitorProfileId', async () => {
      const listDynamicForMonitor = jest.fn(async () => [{ id: 'stu_1' }, { id: 'stu_2' }]);
      const countActiveProfiles = jest.fn(async () => 99);
      const findById = jest.fn(async () => ({ id: 'mon_1', accountId: 'acc_mon_1' }));

      const adapter = new WaveAOpsCapsuleAdapter({
        studentProfileMapper: {
          listDynamicForMonitor,
          countActiveProfiles,
        } as unknown as StudentProfileMapper,
        monitorProfileMapper: { findById } as unknown as MonitorProfileMapper,
        teacherProfileMapper: {
          findByMonitorProfileId: jest.fn(async () => [{ id: 'tch_1', status: 'ACTIVE' }]),
        } as unknown as TeacherProfileMapper,
        classMapper: {
          listByFilter: jest.fn(async () => [{ id: 'cls_1' }]),
        } as unknown as ClassMapper,
      });

      const capsule = await adapter.getOpsCapsule({
        accountId: 'acc_mon_1',
        role: 'monitor',
        monitorProfileId: 'mon_1',
      });

      expect(findById).toHaveBeenCalledWith('mon_1');
      expect(listDynamicForMonitor).toHaveBeenCalledWith('mon_1', 'acc_mon_1');
      expect(countActiveProfiles).not.toHaveBeenCalled();
      expect(capsule).toEqual({
        studentCount: 2,
        teacherCount: 1,
        classCount: 1,
      });
    });
  });

  describe('ProductionTeacherDashboardAdapter class candidates', () => {
    it('aggregates CLASS target progress alongside STUDENT target progress', async () => {
      const adapter = new ProductionTeacherDashboardAdapter({
        timeslotMapper: {
          countTeacherWeeklySummary: jest.fn(async () => ({
            currentCompletedCount: 0,
            currentScheduledCount: 1,
            lastCompletedCount: 0,
          })),
          findTeacherDashboardSlots: jest.fn(async ({ status }: { status: string }) =>
            status === 'SCHEDULED'
              ? {
                  total: 1,
                  rows: [
                    {
                      id: 'ts_grp_1',
                      slotKind: 'GROUP',
                      status: 'SCHEDULED',
                      studentProfileId: null,
                      actualStudentProfileId: null,
                      classId: 'cls_1',
                      originalTeacherId: 'tch_1',
                      currentTeacherId: 'tch_1',
                      lessonDate: '2026-03-11',
                      slotStartAt: '10:00',
                      slotEndAt: '10:30',
                      lessonStartAt: new Date('2026-03-11T02:00:00.000Z'),
                      lessonEndAt: new Date('2026-03-11T02:30:00.000Z'),
                    },
                  ],
                }
              : { total: 0, rows: [] }
          ),
        } as never,
        classMapper: {
          listByFilter: jest.fn(async () => [
            { id: 'cls_1', name: 'Group A', shortName: 'GA' },
          ]),
        } as never,
        coursewareMapper: {
          listAll: jest.fn(async () => [{ id: 'cw_1', nameZh: 'CW1', nameEn: 'CW1' }]),
        } as never,
        learningProgressService: {
          listTargetProgress: jest.fn(async () => [
            {
              id: 'lp_cls_1',
              coursewareId: 'cw_1',
              currentLevelId: null,
              processNote: 'Group Note',
              sortOrder: 1,
              lastTeacherUpdatedAt: new Date('2026-03-09T10:00:00.000Z'),
              lastUpdatedAt: new Date('2026-03-09T10:00:00.000Z'),
            },
          ]),
        } as never,
        now: () => Date.parse('2026-03-10T04:00:00.000Z'),
      });

      const raw = await adapter.getRawDashboard({
        accountId: 'acc_t1',
        teacherProfileId: 'tch_1',
        upcomingOffset: 0,
        completedOffset: 0,
        limit: 6,
      });

      expect(raw.coursewareCandidatesByTarget?.cls_1).toHaveLength(1);
    });
  });

  describe('EntityDisplayCacheService enrichment in WorkspaceAggregationAdapters', () => {
    it('ProductionParentHomeFeedAdapter enriches student/teacher/class names via EntityDisplayCacheService and falls back cleanly when omitted', async () => {
      const entityDisplayCacheService = new EntityDisplayCacheService({
        studentProfileMapper: {
          findByIds: jest.fn(async () => new Map([
            ['stu_01', { id: 'stu_01', nickname: 'AliceCache', realName: 'SecretPet', status: 'ACTIVE', archiveReasonType: null }],
          ])) as never,
        },
        teacherProfileMapper: {
          findByIds: jest.fn(async () => new Map([
            ['tch_01', { id: 'tch_01', displayName: 'TeacherCache', accountId: 'acc_t1', monitorProfileId: null }],
          ])) as never,
        },
        classMapper: {
          findByIds: jest.fn(async () => new Map([
            ['cls_01', { id: 'cls_01', name: 'Phonics Group Cache' }],
          ])) as never,
        },
        monitorProfileMapper: { findByIds: jest.fn(async () => new Map()) },
      });

      const baseDeps = {
        studentProfileMapper: {
          findActiveByAccountId: jest.fn(async () => [
            { id: 'stu_01', nickname: 'AliceFallback', accountId: 'acc_p1', status: 'ACTIVE' },
          ]),
        } as unknown as StudentProfileMapper,
        classStudentMapper: {
          listActiveClassIdsByStudent: jest.fn(async () => ['cls_01']),
        } as unknown as ClassStudentMapper,
        notificationMapper: {
          listUnreadForHomeBadges: jest.fn(async () => []),
        } as unknown as NotificationMapper,
        timeslotMapper: {
          findUpcomingLessonsForStudents: jest.fn(async () => [
            {
              id: 'ts_up_1',
              slotKind: 'ONE_ON_ONE' as const,
              studentProfileId: 'stu_01',
              studentNickname: '',
              classId: null,
              className: null,
              lessonDate: '2026-04-01',
              slotStartAt: '19:00',
              slotEndAt: '19:25',
              lessonStartAt: new Date('2026-04-01T11:00:00.000Z'),
              lessonEndAt: new Date('2026-04-01T11:25:00.000Z'),
              teacherId: 'tch_01',
              teacherDisplayName: 'TeacherCache',
              teacherClassinQrKey: null,
              monitorProfileId: null,
              monitorWechatQrKey: null,
              leaveState: 'NONE' as const,
            },
          ]),
          listUnscheduledTierSummariesByStudents: jest.fn(async () => new Map()),
          findBookedTimeslotsByStudents: jest.fn(async () => [
            {
              tsId: 'ts_bk_1',
              studentProfileId: 'stu_01',
              studentNickname: '',
              lessonDate: '2026-04-01',
              startTime: '19:00',
              endTime: '19:25',
              teacherId: 'tch_01',
              teacherDisplayName: '',
              kind: '1v1' as const,
              status: 'SCHEDULED',
            },
          ]),
        } as unknown as TimeslotMapper,
        courseOrderMapper: {
          hasPaidOneOnOneOrderByParentAccount: jest.fn(async () => true),
          findPendingRenewalByStudents: jest.fn(async () => [
            {
              orderId: 'ord_ren_1',
              studentProfileId: 'stu_01',
              studentNickname: '',
              packageName: '1v1 Renewal',
              totalLessons: 8,
              priceTierPoints: 100,
              overdueCancelAt: null,
              monitorProfileId: null,
              monitorWechatQrKey: null,
            },
          ]),
          findLatestHolderMonitorByStudents: jest.fn(async () => []),
          listParentOrdersKeyset: jest.fn(async () => ({
            hasMore: false,
            items: [
              {
                orderId: 'ord_grp_1',
                studentProfileId: 'stu_01',
                studentNickname: '',
                classId: 'cls_01',
                orderKind: 'GROUP' as const,
                packageName: '',
                totalCount: 10,
                remainingCount: 5,
                priceTierPoints: 100,
                isRenewalPinned: false,
                status: 'PAID',
                createdAt: new Date('2026-04-01T00:00:00.000Z'),
              },
            ],
          })),
        } as unknown as CourseOrderMapper,
        creditDeductionMapper: {
          listParentMovementsKeyset: jest.fn(async () => ({
            hasMore: false,
            items: [
              {
                movementId: 'ded_1',
                studentProfileId: 'stu_01',
                studentNickname: '',
                deltaCount: -1,
                reasonCode: 'ONE_ON_ONE_MANUAL',
                orderId: 'ord_grp_1',
                tsId: null,
                totalPoints: 100,
                financeRemark: '',
                createdAt: new Date('2026-04-01T00:00:00.000Z'),
              },
            ],
          })),
        } as unknown as CreditDeductionMapper,
        coursewareMapper: { listAll: jest.fn(async () => []) } as unknown as CoursewareMapper,
        learningProgressService: { listTargetProgress: jest.fn(async () => []) } as unknown as LearningProgressService,
        now: () => Date.parse('2026-04-01T00:00:00.000Z'),
      };

      const cachedAdapter = new ProductionParentHomeFeedAdapter({
        ...baseDeps,
        entityDisplayCacheService,
      });

      const rawFeed = await cachedAdapter.getRawHomeFeed({ accountId: 'acc_p1' });
      expect(rawFeed.nextLessonCandidates[0].studentNickname).toBe('AliceCache');
      expect(rawFeed.nextLessonCandidates[0].teacherDisplayName).toBe('TeacherCache');
      expect(rawFeed.reminderCard?.studentNickname).toBe('AliceCache');

      const ordersAssets = await cachedAdapter.getAssetsAndBills({
        accountId: 'acc_p1',
        query: { tab: 'orders', limit: 10 },
      });
      expect(ordersAssets.bookedTimeslots[0]).toMatchObject({
        studentNickname: 'AliceCache',
        teacherDisplayName: 'TeacherCache',
      });
      expect(ordersAssets.orders[0]).toMatchObject({
        studentNickname: 'AliceCache',
        packageName: 'Phonics Group Cache',
      });

      const movementsAssets = await cachedAdapter.getAssetsAndBills({
        accountId: 'acc_p1',
        query: { tab: 'movements', limit: 10 },
      });
      expect(movementsAssets.movements[0].studentNickname).toBe('AliceCache');

      // Fallback when entityDisplayCacheService is omitted
      const fallbackAdapter = new ProductionParentHomeFeedAdapter(baseDeps);
      const fallbackFeed = await fallbackAdapter.getRawHomeFeed({ accountId: 'acc_p1' });
      expect(fallbackFeed.nextLessonCandidates[0].studentNickname).toBe('AliceFallback');
      const fallbackOrders = await fallbackAdapter.getAssetsAndBills({
        accountId: 'acc_p1',
        query: { tab: 'orders', limit: 10 },
      });
      expect(fallbackOrders.orders[0].studentNickname).toBe('AliceFallback');
      expect(fallbackOrders.orders[0].packageName).toBe('Group Package');
      expect(fallbackOrders.bookedTimeslots[0].teacherDisplayName).toBe('');
    });

    it('ProductionTeacherDashboardAdapter resolves GROUP className via EntityDisplayCacheService and falls back to activeClasses', async () => {
      const entityDisplayCacheService = new EntityDisplayCacheService({
        studentProfileMapper: { findByIds: jest.fn(async () => new Map()) },
        teacherProfileMapper: { findByIds: jest.fn(async () => new Map()) },
        classMapper: {
          findByIds: jest.fn(async () => new Map([
            ['cls_sub', { id: 'cls_sub', name: 'Sub Group Cache' }],
          ])) as never,
        },
        monitorProfileMapper: { findByIds: jest.fn(async () => new Map()) },
      });

      const baseDeps = {
        timeslotMapper: {
          countTeacherWeeklySummary: jest.fn(async () => ({
            currentCompleted: 0,
            currentEffective: 1,
            lastCompleted: 0,
            lastEffective: 0,
          })),
          findTeacherDashboardSlots: jest.fn(async ({ status }: { status: string }) =>
            status === 'SCHEDULED'
              ? {
                  total: 1,
                  rows: [
                    {
                      id: 'ts_grp_sub',
                      slotKind: 'GROUP' as const,
                      status: 'SCHEDULED' as const,
                      studentProfileId: null,
                      classId: 'cls_sub',
                      studentNickname: '',
                      studentNote: '',
                      className: null,
                      lessonDate: '2026-04-01',
                      slotStartAt: '10:00',
                      slotEndAt: '10:30',
                      originalTeacherId: 'tch_other',
                      currentTeacherId: 'tch_1',
                    },
                  ],
                }
              : { total: 0, rows: [] }
          ),
        } as unknown as TimeslotMapper,
        classMapper: {
          listByFilter: jest.fn(async () => [
            { id: 'cls_sub', name: 'Active Class Fallback' },
          ]),
        } as unknown as ClassMapper,
        coursewareMapper: { listAll: jest.fn(async () => []) } as unknown as CoursewareMapper,
        learningProgressService: { listTargetProgress: jest.fn(async () => []) } as unknown as LearningProgressService,
        now: () => Date.parse('2026-04-01T00:00:00.000Z'),
      };

      const cachedAdapter = new ProductionTeacherDashboardAdapter({
        ...baseDeps,
        entityDisplayCacheService,
      });
      const cachedRaw = await cachedAdapter.getRawDashboard({
        accountId: 'acc_t1',
        teacherProfileId: 'tch_1',
        upcomingOffset: 0,
        completedOffset: 0,
        limit: 6,
      });
      expect(cachedRaw.upcomingSlots[0].studentNickname).toBe('Sub Group Cache');

      const fallbackAdapter = new ProductionTeacherDashboardAdapter(baseDeps);
      const fallbackRaw = await fallbackAdapter.getRawDashboard({
        accountId: 'acc_t1',
        teacherProfileId: 'tch_1',
        upcomingOffset: 0,
        completedOffset: 0,
        limit: 6,
      });
      expect(fallbackRaw.upcomingSlots[0].studentNickname).toBe('Active Class Fallback');
    });

    it('ProductionParentHomeFeedAdapter and ProductionTeacherDashboardAdapter avoid coursewareMapper.listAll(), skip cache when no progress exists, and use getCoursewareDisplayByIds when bindings exist', async () => {
      const cwFindByIds = jest.fn(async (ids: string[]) => {
        const map = new Map();
        for (const id of ids) {
          map.set(id, {
            id,
            nameEn: `Cached Courseware ${id}`,
            nameZh: `Cached ZH ${id}`,
            coverKey: null,
          });
        }
        return map;
      });
      const entityDisplayCacheService = new EntityDisplayCacheService({
        studentProfileMapper: { findByIds: jest.fn(async () => new Map()) },
        teacherProfileMapper: { findByIds: jest.fn(async () => new Map()) },
        classMapper: { findByIds: jest.fn(async () => new Map()) },
        monitorProfileMapper: { findByIds: jest.fn(async () => new Map()) },
        coursewareMapper: { findByIds: cwFindByIds } as never,
      });
      const getCwSpy = jest.spyOn(entityDisplayCacheService, 'getCoursewareDisplayByIds');
      const parentListAllSpy = jest.fn(async () => []);

      const parentEmptyAdapter = new ProductionParentHomeFeedAdapter({
        studentProfileMapper: {
          findActiveByAccountId: jest.fn(async () => [{ id: 'stu_1', nickname: 'Leo' }]),
        } as unknown as StudentProfileMapper,
        classStudentMapper: { listActiveClassIdsByStudent: jest.fn(async () => []) } as unknown as ClassStudentMapper,
        notificationMapper: { listUnreadForHomeBadges: jest.fn(async () => []) } as unknown as NotificationMapper,
        timeslotMapper: {
          findUpcomingLessonsForStudents: jest.fn(async () => []),
          listUnscheduledTierSummariesByStudents: jest.fn(async () => new Map()),
        } as unknown as TimeslotMapper,
        courseOrderMapper: {
          hasPaidOneOnOneOrderByParentAccount: jest.fn(async () => true),
          findPendingRenewalByStudents: jest.fn(async () => []),
          findLatestHolderMonitorByStudents: jest.fn(async () => new Map()),
        } as unknown as CourseOrderMapper,
        creditDeductionMapper: {} as unknown as CreditDeductionMapper,
        coursewareMapper: { listAll: parentListAllSpy } as unknown as CoursewareMapper,
        learningProgressService: { listTargetProgress: jest.fn(async () => []) } as unknown as LearningProgressService,
        entityDisplayCacheService,
        now: () => Date.parse('2026-04-01T00:00:00.000Z'),
      });

      const emptyFeed = await parentEmptyAdapter.getRawHomeFeed({ accountId: 'acc_p1' });
      expect(emptyFeed.coursewareCandidate).toBeNull();
      expect(parentListAllSpy).not.toHaveBeenCalled();
      expect(getCwSpy).not.toHaveBeenCalled();

      const parentWithProgressAdapter = new ProductionParentHomeFeedAdapter({
        studentProfileMapper: {
          findActiveByAccountId: jest.fn(async () => [{ id: 'stu_1', nickname: 'Leo' }]),
        } as unknown as StudentProfileMapper,
        classStudentMapper: { listActiveClassIdsByStudent: jest.fn(async () => []) } as unknown as ClassStudentMapper,
        notificationMapper: { listUnreadForHomeBadges: jest.fn(async () => []) } as unknown as NotificationMapper,
        timeslotMapper: {
          findUpcomingLessonsForStudents: jest.fn(async () => []),
          listUnscheduledTierSummariesByStudents: jest.fn(async () => new Map()),
        } as unknown as TimeslotMapper,
        courseOrderMapper: {
          hasPaidOneOnOneOrderByParentAccount: jest.fn(async () => true),
          findPendingRenewalByStudents: jest.fn(async () => []),
          findLatestHolderMonitorByStudents: jest.fn(async () => new Map()),
        } as unknown as CourseOrderMapper,
        creditDeductionMapper: {} as unknown as CreditDeductionMapper,
        coursewareMapper: { listAll: parentListAllSpy } as unknown as CoursewareMapper,
        learningProgressService: {
          listTargetProgress: jest.fn(async () => [
            {
              coursewareId: 'cw_p1',
              processNote: 'Unit 2',
              sortOrder: 1,
              lastTeacherUpdatedAt: new Date('2026-04-01T00:00:00.000Z'),
              lastUpdatedAt: new Date('2026-04-01T00:00:00.000Z'),
            },
          ]),
        } as unknown as LearningProgressService,
        entityDisplayCacheService,
        now: () => Date.parse('2026-04-01T00:00:00.000Z'),
      });

      const populatedFeed = await parentWithProgressAdapter.getRawHomeFeed({ accountId: 'acc_p1' });
      expect(populatedFeed.coursewareCandidate?.primaryTitle).toBe('Cached Courseware cw_p1');
      expect(parentListAllSpy).not.toHaveBeenCalled();
      expect(getCwSpy).toHaveBeenCalledWith(['cw_p1']);

      getCwSpy.mockClear();
      const teacherListAllSpy = jest.fn(async () => []);
      const teacherEmptyAdapter = new ProductionTeacherDashboardAdapter({
        timeslotMapper: {
          countTeacherWeeklySummary: jest.fn(async () => ({
            currentCompleted: 0,
            currentEffective: 0,
            lastCompleted: 0,
            lastEffective: 0,
          })),
          findTeacherDashboardSlots: jest.fn(async () => ({ total: 0, rows: [] })),
        } as unknown as TimeslotMapper,
        classMapper: { listByFilter: jest.fn(async () => []) } as unknown as ClassMapper,
        coursewareMapper: { listAll: teacherListAllSpy } as unknown as CoursewareMapper,
        learningProgressService: { listTargetProgress: jest.fn(async () => []) } as unknown as LearningProgressService,
        entityDisplayCacheService,
        now: () => Date.parse('2026-04-01T00:00:00.000Z'),
      });

      await teacherEmptyAdapter.getRawDashboard({
        accountId: 'acc_t1',
        teacherProfileId: 'tch_1',
        upcomingOffset: 0,
        completedOffset: 0,
        limit: 6,
      });
      expect(teacherListAllSpy).not.toHaveBeenCalled();
      expect(getCwSpy).not.toHaveBeenCalled();

      const teacherWithProgressAdapter = new ProductionTeacherDashboardAdapter({
        timeslotMapper: {
          countTeacherWeeklySummary: jest.fn(async () => ({
            currentCompleted: 0,
            currentEffective: 0,
            lastCompleted: 0,
            lastEffective: 0,
          })),
          findTeacherDashboardSlots: jest.fn(async ({ status }: { status: string }) =>
            status === 'SCHEDULED'
              ? {
                  total: 1,
                  rows: [
                    {
                      id: 'ts_1',
                      slotKind: 'ONE_ON_ONE' as const,
                      status: 'SCHEDULED' as const,
                      studentProfileId: 'stu_1',
                      classId: null,
                      studentNickname: 'Leo',
                      studentNote: '',
                      className: null,
                      lessonDate: '2026-04-01',
                      slotStartAt: '10:00',
                      slotEndAt: '10:30',
                      originalTeacherId: 'tch_1',
                      currentTeacherId: 'tch_1',
                    },
                  ],
                }
              : { total: 0, rows: [] }
          ),
        } as unknown as TimeslotMapper,
        classMapper: { listByFilter: jest.fn(async () => []) } as unknown as ClassMapper,
        coursewareMapper: { listAll: teacherListAllSpy } as unknown as CoursewareMapper,
        learningProgressService: {
          listTargetProgress: jest.fn(async () => [
            {
              coursewareId: 'cw_t1',
              processNote: 'Unit 5',
              primaryTeacherProfileId: 'tch_1',
              sortOrder: 1,
              lastTeacherUpdatedAt: new Date('2026-04-01T00:00:00.000Z'),
              lastUpdatedAt: new Date('2026-04-01T00:00:00.000Z'),
            },
          ]),
        } as unknown as LearningProgressService,
        entityDisplayCacheService,
        now: () => Date.parse('2026-04-01T00:00:00.000Z'),
      });

      const teacherRaw = await teacherWithProgressAdapter.getRawDashboard({
        accountId: 'acc_t1',
        teacherProfileId: 'tch_1',
        upcomingOffset: 0,
        completedOffset: 0,
        limit: 6,
      });
      expect(teacherRaw.coursewareCandidatesByTarget?.['stu_1']?.[0].title).toBe(
        'Cached Courseware cw_t1'
      );
      expect(teacherListAllSpy).not.toHaveBeenCalled();
      expect(getCwSpy).toHaveBeenCalledWith(['cw_t1']);
    });
  });
});
