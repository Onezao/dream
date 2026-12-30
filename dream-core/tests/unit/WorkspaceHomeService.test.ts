/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  type OpsTodoAggregatePort,
  type OpsTodoAggregateRawData,
  type ParentHomeFeedPort,
  type ParentHomeFeedRawData,
  type RoleResolutionSnapshot,
  type SystemConfigService,
  type TeacherDashboardPort,
  type TeacherDashboardRawData,
  WorkspaceHomeService,
} from '../../src/index.js';

function makeSnapshot(
  primaryRole: 'admin' | 'monitor' | 'teacher' | 'parent',
  overrides: Partial<RoleResolutionSnapshot> = {}
): RoleResolutionSnapshot {
  return {
    accountId: 'acc_test_0001',
    primaryRole,
    effectiveRoles: [primaryRole],
    adminAccount:
      primaryRole === 'admin'
        ? { id: 'adm_test_0001', displayName: 'Admin One', isPermanentPrimary: true }
        : null,
    monitorProfile:
      primaryRole === 'monitor'
        ? { id: 'mon_test_0001', displayName: 'Monitor One', status: 'ACTIVE' }
        : null,
    teacherProfile:
      primaryRole === 'teacher'
        ? { id: 'tch_test_0001', displayName: 'Teacher One', status: 'ACTIVE' }
        : null,
    ...overrides,
  };
}

describe('WorkspaceHomeService', () => {
  describe('getTeachingCycle', () => {
    it('includes anchorMonday for admin and omits it for non-admin roles', async () => {
      const mockConfig = {
        getConfigValue: jest.fn(async () => '2026-01-05'),
      } as unknown as SystemConfigService;

      // 2026-01-14T10:00:00+08:00 -> week 2 of cycle 0 (2026-01-05 .. 2026-02-01)
      const nowMs = Date.parse('2026-01-14T10:00:00+08:00');
      const service = new WorkspaceHomeService({
        systemConfigService: mockConfig,
        now: () => nowMs,
      });

      const adminCycle = await service.getTeachingCycle(makeSnapshot('admin'));
      expect(adminCycle).toEqual({
        timezone: 'Asia/Shanghai',
        currentCycle: {
          startDate: '2026-01-05',
          endDate: '2026-02-01',
          weekIndex: 2,
        },
        nextCycle: {
          startDate: '2026-02-02',
          endDate: '2026-03-01',
        },
        anchorMonday: '2026-01-05',
      });

      const parentCycle = await service.getTeachingCycle(makeSnapshot('parent'));
      expect(parentCycle.anchorMonday).toBeUndefined();
      expect(parentCycle.currentCycle).toEqual(adminCycle.currentCycle);
      expect(parentCycle.nextCycle).toEqual(adminCycle.nextCycle);
    });
  });

  describe('getCurrentPolicies', () => {
    it('returns policy summary for about, terms, and privacy', async () => {
      const service = new WorkspaceHomeService();
      const policies = await service.getCurrentPolicies();
      expect(policies.about.version).toBeTruthy();
      expect(policies.terms.version).toBeTruthy();
      expect(policies.privacy.version).toBeTruthy();
    });
  });

  describe('getParentHomeFeed', () => {
    it('prioritizes 1v1 over overlapping group_class, gates teacherClassinQrKey by accountHasPaidOrder, and truncates summaryPreview to 40 chars', async () => {
      const mockParentPort: ParentHomeFeedPort = {
        getRawHomeFeed: jest.fn(async (): Promise<ParentHomeFeedRawData> => ({
          filterStudentProfileId: null,
          notificationCard: null,
          nextLessonCandidates: [
            {
              kind: 'group_class',
              studentProfileId: 'stu_00000001',
              studentNickname: 'Leo',
              lessonDate: '2026-03-10',
              startTime: '18:00',
              endTime: '18:50',
              teacherDisplayName: 'Ms. Jane',
              countdownSeconds: 3600,
              teacherClassinQrKey: 'private/qr/teacher1.webp',
              monitorWechatQrKey: 'private/qr/monitor1.webp',
              canLeave: true,
              canReschedule: true,
              classMemberCount: 6,
              classmateNames: ['Amy', 'Bob'],
            },
            {
              kind: '1v1',
              studentProfileId: 'stu_00000001',
              studentNickname: 'Leo',
              lessonDate: '2026-03-10',
              startTime: '18:00',
              endTime: '18:50',
              teacherDisplayName: 'Mr. Tom',
              countdownSeconds: 3600,
              teacherClassinQrKey: 'private/qr/teacher2.webp',
              monitorWechatQrKey: 'private/qr/monitor1.webp',
            },
          ],
          accountHasPaidOrder: false,
          reminderCard: null,
          assetCard: { totalAvailableCount: 4, tierBreakdown: [{ priceTierPoints: 100, count: 4 }] },
          coursewareCandidate: {
            totalActiveCourses: 2,
            isGroupReadOnly: false,
            primaryTitle: 'Oxford Reading Tree',
            rawNote: 'Line one\nLine two\r\nLine three with extra details exceeding forty chars',
            updatedAt: '2026-03-09T10:00:00.000Z',
          },
        })),
        getAssetsAndBills: jest.fn(),
      };

      const service = new WorkspaceHomeService({ parentHomeFeedPort: mockParentPort });
      const feed = await service.getParentHomeFeed(makeSnapshot('parent'), {});

      expect(feed.courseCard?.kind).toBe('1v1');
      expect(feed.courseCard?.teacherDisplayName).toBe('Mr. Tom');
      expect(feed.courseCard?.accountHasPaidOrder).toBe(false);
      expect(feed.courseCard?.teacherClassinQrKey).toBeNull();
      expect(feed.courseCard?.monitorWechatQrKey).toBe('private/qr/monitor1.webp');
      expect(feed.coursewareCard?.summaryPreview.length).toBeLessThanOrEqual(40);
      expect(feed.coursewareCard?.summaryPreview).not.toContain('\n');
      expect(feed.coursewareCard?.summaryPreview).toBe(
        'Line one Line two Line three with extra '
      );
    });

    it('forces canLeave=false, canReschedule=false and strips classMemberCount/classmateNames for group_class, and unlocks teacherClassinQrKey when paid', async () => {
      const mockParentPort: ParentHomeFeedPort = {
        getRawHomeFeed: jest.fn(async (): Promise<ParentHomeFeedRawData> => ({
          filterStudentProfileId: 'stu_00000002',
          notificationCard: null,
          nextLessonCandidates: [
            {
              kind: 'group_class',
              studentProfileId: 'stu_00000002',
              studentNickname: 'Mia',
              lessonDate: '2026-03-11',
              startTime: '19:00',
              endTime: '19:50',
              teacherDisplayName: 'Ms. Jane',
              countdownSeconds: 7200,
              teacherClassinQrKey: 'private/qr/teacher1.webp',
              monitorWechatQrKey: 'private/qr/monitor1.webp',
              canLeave: true,
              canReschedule: true,
              classMemberCount: 8,
              classmateNames: ['SecretA', 'SecretB'],
            },
          ],
          accountHasPaidOrder: true,
          reminderCard: null,
          assetCard: { totalAvailableCount: 0, tierBreakdown: [] },
          coursewareCandidate: null,
        })),
        getAssetsAndBills: jest.fn(),
      };

      const service = new WorkspaceHomeService({ parentHomeFeedPort: mockParentPort });
      const feed = await service.getParentHomeFeed(makeSnapshot('parent'), {
        studentProfileId: 'stu_00000002',
      });

      expect(feed.courseCard?.kind).toBe('group_class');
      expect(feed.courseCard?.canLeave).toBe(false);
      expect(feed.courseCard?.canReschedule).toBe(false);
      expect(feed.courseCard?.classMemberCount).toBeUndefined();
      expect(feed.courseCard?.classmateNames).toBeUndefined();
      expect(feed.courseCard?.teacherClassinQrKey).toBe('private/qr/teacher1.webp');
    });

    it('derives canLeave (>=24h) and canReschedule (>=3h) from countdownSeconds and passes monitorProfileId', async () => {
      const makePort = (countdownSeconds: number, kind: '1v1' | 'group_class' = '1v1'): ParentHomeFeedPort => ({
        getRawHomeFeed: jest.fn(async (): Promise<ParentHomeFeedRawData> => ({
          filterStudentProfileId: null,
          notificationCard: null,
          nextLessonCandidates: [
            {
              kind,
              studentProfileId: 'stu_00000001',
              studentNickname: 'Leo',
              lessonDate: '2026-03-12',
              startTime: '10:00',
              endTime: '10:30',
              teacherDisplayName: 'Mr. Tom',
              countdownSeconds,
              teacherClassinQrKey: 'private/qr/teacher.webp',
              monitorWechatQrKey: 'private/qr/monitor.webp',
              monitorProfileId: 'mon_00000001',
            },
          ],
          accountHasPaidOrder: false,
          reminderCard: null,
          assetCard: { totalAvailableCount: 0, tierBreakdown: [] },
          coursewareCandidate: null,
        })),
        getAssetsAndBills: jest.fn(),
      });

      const at24h = await new WorkspaceHomeService({
        parentHomeFeedPort: makePort(24 * 60 * 60),
      }).getParentHomeFeed(makeSnapshot('parent'), {});
      expect(at24h.courseCard?.canLeave).toBe(true);
      expect(at24h.courseCard?.canReschedule).toBe(true);
      expect(at24h.courseCard?.monitorProfileId).toBe('mon_00000001');

      const at3h = await new WorkspaceHomeService({
        parentHomeFeedPort: makePort(3 * 60 * 60),
      }).getParentHomeFeed(makeSnapshot('parent'), {});
      expect(at3h.courseCard?.canLeave).toBe(false);
      expect(at3h.courseCard?.canReschedule).toBe(true);

      const under3h = await new WorkspaceHomeService({
        parentHomeFeedPort: makePort(3 * 60 * 60 - 1),
      }).getParentHomeFeed(makeSnapshot('parent'), {});
      expect(under3h.courseCard?.canLeave).toBe(false);
      expect(under3h.courseCard?.canReschedule).toBe(false);

      const group = await new WorkspaceHomeService({
        parentHomeFeedPort: makePort(48 * 60 * 60, 'group_class'),
      }).getParentHomeFeed(makeSnapshot('parent'), {});
      expect(group.courseCard?.canLeave).toBe(false);
      expect(group.courseCard?.canReschedule).toBe(false);
    });
  });

  describe('getTeacherHomeDashboard', () => {
    it('merges adjacent <=30m slots, strips studentRealName, and applies 4-level courseware priority', async () => {
      const mockTeacherPort: TeacherDashboardPort = {
        getRawDashboard: jest.fn(async (): Promise<TeacherDashboardRawData> => ({
          weeklySummary: { completedLessons: 3, upcomingLessons: 4, totalHours: 5.5 },
          upcomingSlots: [
            {
              tsId: 'ts_000000001',
              kind: '1v1',
              studentProfileId: 'stu_00000001',
              classId: null,
              studentNickname: 'Leo',
              studentRealName: 'Zhang San',
              lessonDate: '2026-03-12',
              startTime: '10:00',
              endTime: '10:50',
              isSub: false,
              originalTeacherId: null,
              coursewareCandidates: [
                {
                  coursewareId: 'cw_other',
                  title: 'Other CW',
                  rawNote: 'Other note',
                  primaryUpdateTeacherId: 'tch_other',
                  progressUpdatedAt: '2026-03-11T12:00:00.000Z',
                  sortOrder: 1,
                },
                {
                  coursewareId: 'cw_mine',
                  title: 'My Primary CW',
                  rawNote: 'First line\nSecond line of a very long teaching note for student',
                  primaryUpdateTeacherId: 'tch_test_0001',
                  progressUpdatedAt: '2026-03-10T12:00:00.000Z',
                  sortOrder: 2,
                },
              ],
            },
            {
              tsId: 'ts_000000002',
              kind: '1v1',
              studentProfileId: 'stu_00000001',
              classId: null,
              studentNickname: 'Leo',
              studentRealName: 'Zhang San',
              lessonDate: '2026-03-12',
              startTime: '11:20', // 30m gap -> merges
              endTime: '12:10',
              isSub: false,
              originalTeacherId: null,
            },
            {
              tsId: 'ts_000000003',
              kind: '1v1',
              studentProfileId: 'stu_00000001',
              classId: null,
              studentNickname: 'Leo',
              studentRealName: 'Zhang San',
              lessonDate: '2026-03-12',
              startTime: '12:41', // 31m gap -> does NOT merge
              endTime: '13:31',
              isSub: true,
              originalTeacherId: 'tch_orig_001',
              coursewareCandidates: [
                {
                  coursewareId: 'cw_latest',
                  title: 'Latest CW',
                  rawNote: 'Latest note',
                  primaryUpdateTeacherId: 'tch_random',
                  progressUpdatedAt: '2026-03-11T15:00:00.000Z',
                  sortOrder: 1,
                },
                {
                  coursewareId: 'cw_orig',
                  title: 'Original Teacher CW',
                  rawNote: 'Orig teacher note',
                  primaryUpdateTeacherId: 'tch_orig_001',
                  progressUpdatedAt: '2026-03-01T10:00:00.000Z',
                  sortOrder: 3,
                },
              ],
            },
          ],
          completedSlots: [],
          upcomingTotal: 3,
          completedTotal: 0,
          hasMoreUpcoming: false,
          hasMoreCompleted: false,
        })),
      };

      const service = new WorkspaceHomeService({ teacherDashboardPort: mockTeacherPort });
      const dashboard = await service.getTeacherHomeDashboard(makeSnapshot('teacher'), {
        upcomingOffset: 0,
        completedOffset: 0,
        limit: 6,
      });

      expect(dashboard.upcomingClasses).toHaveLength(2);
      const merged = dashboard.upcomingClasses[0];
      expect(merged.slotCount).toBe(2);
      expect(merged.totalMinutes).toBe(100);
      expect(merged.startTime).toBe('10:00');
      expect(merged.endTime).toBe('12:10');
      expect(merged.tsIds).toEqual(['ts_000000001', 'ts_000000002']);
      expect((merged as unknown as Record<string, unknown>).studentRealName).toBeUndefined();
      expect(merged.courseware?.primaryTitle).toBe('My Primary CW');
      expect(merged.courseware?.summaryPreview.length).toBeLessThanOrEqual(40);
      expect(merged.courseware?.fullNote).toBe(
        'First line\nSecond line of a very long teaching note for student'
      );

      // Sub lesson selects original teacher's primary courseware over newer unrelated one
      const subCard = dashboard.upcomingClasses[1];
      expect(subCard.slotCount).toBe(1);
      expect(subCard.courseware?.primaryTitle).toBe('Original Teacher CW');
    });
  });

  describe('getOpsCapsule & getOpsTodos', () => {
    it('returns safe empty-state defaults when no ports are provided', async () => {
      const service = new WorkspaceHomeService();
      const capsule = await service.getOpsCapsule(makeSnapshot('monitor'));
      expect(capsule).toEqual({ studentCount: 0, teacherCount: 0, classCount: 0 });

      const todos = await service.getMonitorOpsTodos(makeSnapshot('monitor'), {
        ownership: 'all',
        category: 'ALL',
        limit: 20,
      });
      expect(todos.items).toEqual([]);
      expect(todos.hasMore).toBe(false);
    });

    it('enforces strict <3h cross-group rescue visibility and strips PII on cross-group items', async () => {
      const nowMs = Date.parse('2026-03-15T10:00:00.000Z');
      const mockTodoPort: OpsTodoAggregatePort = {
        getOpsTodos: jest.fn(async (): Promise<OpsTodoAggregateRawData> => ({
          counts: { ALL: 3, SCHEDULING: 3 },
          items: [
            {
              todoId: 'todo_own_001',
              tierRank: 1,
              severity: 'urgent',
              todoType: 'SUB_NEEDED',
              isCrossGroupRescue: false,
              ownerMonitorName: 'Monitor One',
              studentNickname: 'Leo',
              realName: 'Secret Real',
              phone: '13800138000',
              rescueAllowed: true,
              lessonStartAtMs: nowMs + 5 * 3_600_000,
            },
            {
              todoId: 'todo_x_2h59',
              tsId: 'ts_000000010',
              tierRank: 2,
              severity: 'urgent',
              todoType: 'SUB_NEEDED',
              isCrossGroupRescue: true,
              ownerMonitorName: 'Monitor Two',
              studentNickname: 'Mia',
              studentRealName: 'Hidden Name',
              parentPhone: '13900139000',
              trialContact: 'wx_secret',
              rescueAllowed: true,
              lessonStartAtMs: nowMs + 3 * 3_600_000 - 1000, // 2h59m59s -> visible
            },
            {
              todoId: 'todo_x_3h00',
              tsId: 'ts_000000011',
              tierRank: 2,
              severity: 'urgent',
              todoType: 'SUB_NEEDED',
              isCrossGroupRescue: true,
              ownerMonitorName: 'Monitor Two',
              studentNickname: 'Noah',
              rescueAllowed: true,
              lessonStartAtMs: nowMs + 3 * 3_600_000, // 3h00m00s -> NOT visible
            },
          ],
          nextCursor: null,
          hasMore: false,
        })),
      };

      const service = new WorkspaceHomeService({
        opsTodoAggregatePort: mockTodoPort,
        now: () => nowMs,
      });

      const res = await service.getMonitorOpsTodos(makeSnapshot('monitor'), {
        ownership: 'all',
        category: 'ALL',
        limit: 20,
      });

      expect(res.items.map((i) => i.todoId)).toEqual(['todo_own_001', 'todo_x_2h59']);
      const crossItem = res.items[1] as unknown as Record<string, unknown>;
      expect(crossItem.studentNickname).toBe('Mia');
      expect(crossItem.studentRealName).toBeUndefined();
      expect(crossItem.parentPhone).toBeUndefined();
      expect(crossItem.trialContact).toBeUndefined();
    });

    it('re-filters cross-group rescue with the same 1h lower grace', async () => {
      const nowMs = Date.parse('2026-03-15T10:00:00.000Z');
      const mockTodoPort: OpsTodoAggregatePort = {
        getOpsTodos: jest.fn(async (): Promise<OpsTodoAggregateRawData> => ({
          counts: { ALL: 2, SCHEDULING: 2 },
          items: [
            {
              todoId: 'todo_x_recent',
              tierRank: 2,
              severity: 'urgent',
              todoType: 'DAILY_DISPATCH',
              isCrossGroupRescue: true,
              ownerMonitorName: 'Monitor Two',
              studentNickname: 'Mia',
              rescueAllowed: true,
              lessonStartAtMs: nowMs - 30 * 60 * 1000,
            },
            {
              todoId: 'todo_x_stale',
              tierRank: 2,
              severity: 'urgent',
              todoType: 'DAILY_DISPATCH',
              isCrossGroupRescue: true,
              ownerMonitorName: 'Monitor Two',
              studentNickname: 'Noah',
              rescueAllowed: true,
              lessonStartAtMs: nowMs - 10 * 3_600_000,
            },
          ],
          nextCursor: null,
          hasMore: false,
        })),
      };

      const service = new WorkspaceHomeService({
        opsTodoAggregatePort: mockTodoPort,
        now: () => nowMs,
      });

      const res = await service.getMonitorOpsTodos(makeSnapshot('monitor'), {
        ownership: 'all',
        category: 'ALL',
        limit: 20,
      });

      expect(res.items.map((i) => i.todoId)).toEqual(['todo_x_recent']);
    });

    it('sanitizes the new navigation/badge fields while keeping PII stripped', async () => {
      const nowMs = Date.parse('2026-03-15T10:00:00.000Z');
      const mockTodoPort: OpsTodoAggregatePort = {
        getOpsTodos: jest.fn(async (): Promise<OpsTodoAggregateRawData> => ({
          counts: { ALL: 1, SCHEDULING: 1 },
          items: [
            {
              todoId: 'todo_nav_001',
              tsId: 'ts_000000001',
              tierRank: 1,
              severity: 'urgent',
              todoType: 'SUB_REQUIRED',
              isCrossGroupRescue: false,
              ownerMonitorName: 'Monitor One',
              studentNickname: 'Leo',
              realName: 'Secret Real',
              phone: '13800138000',
              trialContact: 'wx_secret',
              rescueAllowed: true,
              category: 'SCHEDULING',
              studentProfileId: 'stu_00000001',
              classId: 'cls_00000001',
              teacherId: 'tch_00000001',
              orderId: 'or_000000001',
              transferOrderId: 'tf_000000001',
              salaryReportId: 'sr_000000001',
              overdueAt: '2026-03-15T12:00:00.000Z',
              badgeCode: 'RENEWAL_PROOF_PENDING_REVIEW',
            },
          ],
          nextCursor: null,
          hasMore: false,
        })),
      };

      const service = new WorkspaceHomeService({
        opsTodoAggregatePort: mockTodoPort,
        now: () => nowMs,
      });

      const res = await service.getMonitorOpsTodos(makeSnapshot('monitor'), {
        ownership: 'all',
        category: 'ALL',
        limit: 20,
      });

      const item = res.items[0] as unknown as Record<string, unknown>;
      expect(item.category).toBe('SCHEDULING');
      expect(item.studentProfileId).toBe('stu_00000001');
      expect(item.classId).toBe('cls_00000001');
      expect(item.teacherId).toBe('tch_00000001');
      expect(item.orderId).toBe('or_000000001');
      expect(item.transferOrderId).toBe('tf_000000001');
      expect(item.salaryReportId).toBe('sr_000000001');
      expect(item.overdueAt).toBe('2026-03-15T12:00:00.000Z');
      expect(item.badgeCode).toBe('RENEWAL_PROOF_PENDING_REVIEW');
      expect(item.realName).toBeUndefined();
      expect(item.phone).toBeUndefined();
      expect(item.trialContact).toBeUndefined();
    });

    it('forwards merged SUB_REQUIRED fields for monitor, admin, and cross-group <3h items while stripping PII', async () => {
      const nowMs = Date.parse('2026-03-15T10:00:00.000Z');
      const mergedSlots = [
        { tsId: 'ts_000000001', ticketId: 'tk_000000001', startTime: '18:00', endTime: '18:30' },
        { tsId: 'ts_000000002', ticketId: 'tk_000000002', startTime: '18:30', endTime: '19:00' },
      ];
      const crossSlot = [
        { tsId: 'ts_000000003', ticketId: 'tk_000000003', startTime: '12:00', endTime: '12:30' },
      ];
      const mockTodoPort: OpsTodoAggregatePort = {
        getOpsTodos: jest.fn(async (): Promise<OpsTodoAggregateRawData> => ({
          counts: { ALL: 2, SCHEDULING: 2 },
          items: [
            {
              todoId: 'tk_000000001',
              tsId: 'ts_000000001',
              timeslotIds: ['ts_000000001', 'ts_000000002'],
              ticketIds: ['tk_000000001', 'tk_000000002'],
              lessonCount: 2,
              slots: mergedSlots,
              isGroup: true,
              className: 'Class Alpha',
              tierRank: 1,
              severity: 'urgent',
              todoType: 'SUB_REQUIRED',
              isCrossGroupRescue: false,
              ownerMonitorName: 'Monitor One',
              studentNickname: 'Leo',
              realName: 'Secret Real',
              phone: '13800138000',
              rescueAllowed: true,
              category: 'SCHEDULING',
              classId: 'cls_00000001',
              teacherId: 'tch_00000001',
            },
            {
              todoId: 'tk_000000003',
              tsId: 'ts_000000003',
              timeslotIds: ['ts_000000003'],
              ticketIds: ['tk_000000003'],
              lessonCount: 1,
              slots: crossSlot,
              isGroup: false,
              className: 'Cross Group Label',
              tierRank: 2,
              severity: 'urgent',
              todoType: 'SUB_REQUIRED',
              isCrossGroupRescue: true,
              ownerMonitorName: 'Monitor Two',
              studentNickname: 'Mia',
              studentRealName: 'Hidden Name',
              parentPhone: '13900139000',
              trialContact: 'wx_secret',
              rescueAllowed: true,
              category: 'SCHEDULING',
              lessonStartAtMs: nowMs + 2 * 3_600_000,
            },
          ],
          nextCursor: null,
          hasMore: false,
        })),
      };

      const service = new WorkspaceHomeService({
        opsTodoAggregatePort: mockTodoPort,
        now: () => nowMs,
      });

      const monitorRes = await service.getMonitorOpsTodos(makeSnapshot('monitor'), {
        ownership: 'all',
        category: 'ALL',
        limit: 20,
      });
      expect(monitorRes.items).toHaveLength(2);
      expect(monitorRes.items[0]).toMatchObject({
        timeslotIds: ['ts_000000001', 'ts_000000002'],
        ticketIds: ['tk_000000001', 'tk_000000002'],
        lessonCount: 2,
        slots: mergedSlots,
        isGroup: true,
        className: 'Class Alpha',
      });
      expect((monitorRes.items[0] as unknown as Record<string, unknown>).realName).toBeUndefined();
      expect((monitorRes.items[0] as unknown as Record<string, unknown>).phone).toBeUndefined();

      expect(monitorRes.items[1]).toMatchObject({
        timeslotIds: ['ts_000000003'],
        ticketIds: ['tk_000000003'],
        lessonCount: 1,
        slots: crossSlot,
        isGroup: false,
        className: 'Cross Group Label',
        isCrossGroupRescue: true,
      });
      expect((monitorRes.items[1] as unknown as Record<string, unknown>).studentRealName).toBeUndefined();
      expect((monitorRes.items[1] as unknown as Record<string, unknown>).parentPhone).toBeUndefined();
      expect((monitorRes.items[1] as unknown as Record<string, unknown>).trialContact).toBeUndefined();

      const adminRes = await service.getAdminOpsTodos(makeSnapshot('admin'), {
        monitorScope: 'ALL',
        category: 'ALL',
        limit: 20,
      });
      expect(adminRes.items).toHaveLength(2);
      expect(adminRes.items[0]).toMatchObject({
        timeslotIds: ['ts_000000001', 'ts_000000002'],
        ticketIds: ['tk_000000001', 'tk_000000002'],
        lessonCount: 2,
        slots: mergedSlots,
        isGroup: true,
        className: 'Class Alpha',
      });
      expect((adminRes.items[0] as unknown as Record<string, unknown>).realName).toBeUndefined();
      expect((adminRes.items[0] as unknown as Record<string, unknown>).phone).toBeUndefined();
    });
  });
});
