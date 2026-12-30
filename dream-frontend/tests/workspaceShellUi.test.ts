/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { setActivePinia, createPinia } from 'pinia';
import type { NavigationGuardNext, RouteLocationNormalized } from 'vue-router';
import i18n, { setLocale } from '../src/i18n';
import { authBeforeEach } from '../src/router/guard';
import type { OpsBadgesDto, UrgentNoticeCard } from '../src/api/badges';
import type { ParentHomeFeedNotificationCardDto } from '../src/api/workspace';
import {
  formatBellCount,
  getRoleTabItems,
  hasAnyOpsBadge,
  hasOpsRedDot,
  resolveParentNotificationCard,
  resolveRoleHomePath,
} from '../src/components/workspace/workspaceNav';
import {
  buildFamilyQuickRow,
  buildFamilyQuickTiles,
  buildOpsQuickRows,
} from '../src/components/workspace/quickTiles';

function createMockRoute(
  overrides: Partial<RouteLocationNormalized> = {}
): RouteLocationNormalized {
  return {
    path: '/',
    name: 'home',
    fullPath: '/',
    params: {},
    query: {},
    hash: '',
    matched: [],
    meta: {},
    redirectedFrom: undefined,
    ...overrides,
  } as RouteLocationNormalized;
}

function makeAllTrueOpsBadges(): OpsBadgesDto {
  return {
    dailyDispatch: true,
    courseOrders: true,
    refundOrders: true,
    monitorTransferSubmit: true,
    adminTransferAudit: true,
    weeklySettlements: true,
    abnormalRollback: true,
  };
}

describe('Workspace Shell UI Contracts', () => {
  let mockStorage: Record<string, string>;

  beforeEach(() => {
    setActivePinia(createPinia());
    mockStorage = {};
    Object.defineProperty(global, 'localStorage', {
      value: {
        getItem: jest.fn((key: string) => mockStorage[key] || null),
        setItem: jest.fn((key: string, value: string) => {
          mockStorage[key] = value.toString();
        }),
        removeItem: jest.fn((key: string) => {
          delete mockStorage[key];
        }),
      },
      writable: true,
    });
  });

  describe('Role-based route resolution', () => {
    it('resolves role home paths in strict priority admin > monitor > teacher > parent', () => {
      expect(resolveRoleHomePath('admin')).toBe('/admin/home');
      expect(resolveRoleHomePath('monitor')).toBe('/monitor/home');
      expect(resolveRoleHomePath('teacher')).toBe('/teacher/home');
      expect(resolveRoleHomePath('parent')).toBe('/parent/home');
    });

    it.each([
      ['admin', '/admin/home'],
      ['monitor', '/monitor/home'],
      ['teacher', '/teacher/home'],
      ['parent', '/parent/home'],
    ] as const)('redirects authenticated / to %s -> %s via authBeforeEach', async (role, expectedPath) => {
      mockStorage['access_token'] = 'valid-token';
      mockStorage['dream_context'] = JSON.stringify({
        primaryRole: role,
        effectiveRoles: [role],
        adminAccount: role === 'admin' ? { id: 'adm_1', displayName: 'Admin' } : null,
        monitorProfile: role === 'monitor' ? { id: 'mon_1', displayName: 'Monitor' } : null,
        teacherProfile: role === 'teacher' ? { id: 'tch_1', displayName: 'Teacher' } : null,
        studentProfiles: [],
        preferences: { locale: 'zh-CN', timezone: 'Asia/Shanghai' },
      });

      const next = jest.fn() as unknown as NavigationGuardNext;
      await authBeforeEach(createMockRoute({ path: '/', name: 'home' }), createMockRoute(), next);

      expect(next).toHaveBeenCalledWith({ path: expectedPath });
    });
  });

  describe('NotificationBell count formatting', () => {
    it('hides count when <= 0, shows exact 1~99, and caps at 99+', () => {
      expect(formatBellCount(0)).toBeNull();
      expect(formatBellCount(-3)).toBeNull();
      expect(formatBellCount(Number.NaN)).toBeNull();
      expect(formatBellCount(1)).toBe('1');
      expect(formatBellCount(42)).toBe('42');
      expect(formatBellCount(99)).toBe('99');
      expect(formatBellCount(100)).toBe('99+');
      expect(formatBellCount(500)).toBe('99+');
    });
  });

  describe('opsBadges 7px red-dot visibility & permanent primary admin isolation', () => {
    it('hides all opsBadges for parent and teacher', () => {
      const allTrue = makeAllTrueOpsBadges();
      expect(hasAnyOpsBadge('parent', allTrue, false)).toBe(false);
      expect(hasAnyOpsBadge('teacher', allTrue, false)).toBe(false);
      expect(hasOpsRedDot('dailyDispatch', allTrue, 'parent', false)).toBe(false);
      expect(hasOpsRedDot('dailyDispatch', allTrue, 'teacher', false)).toBe(false);
    });

    it('shows monitorTransferSubmit only for monitor and hides admin-only badges', () => {
      const allTrue = makeAllTrueOpsBadges();
      expect(hasOpsRedDot('monitorTransferSubmit', allTrue, 'monitor', false)).toBe(true);
      expect(hasOpsRedDot('dailyDispatch', allTrue, 'monitor', false)).toBe(true);
      expect(hasOpsRedDot('courseOrders', allTrue, 'monitor', false)).toBe(true);
      expect(hasOpsRedDot('refundOrders', allTrue, 'monitor', false)).toBe(true);
      expect(hasOpsRedDot('adminTransferAudit', allTrue, 'monitor', false)).toBe(false);
      expect(hasOpsRedDot('weeklySettlements', allTrue, 'monitor', false)).toBe(false);
      expect(hasOpsRedDot('abnormalRollback', allTrue, 'monitor', false)).toBe(false);
    });

    it('isolates adminTransferAudit and weeklySettlements exclusively to permanent primary admin', () => {
      const allTrue = makeAllTrueOpsBadges();
      // Ordinary admin: cannot see adminTransferAudit or weeklySettlements
      expect(hasOpsRedDot('adminTransferAudit', allTrue, 'admin', false)).toBe(false);
      expect(hasOpsRedDot('weeklySettlements', allTrue, 'admin', false)).toBe(false);
      expect(hasOpsRedDot('abnormalRollback', allTrue, 'admin', false)).toBe(true);

      // Permanent primary admin: sees adminTransferAudit and weeklySettlements
      expect(hasOpsRedDot('adminTransferAudit', allTrue, 'admin', true)).toBe(true);
      expect(hasOpsRedDot('weeklySettlements', allTrue, 'admin', true)).toBe(true);

      // Only adminTransferAudit true -> ordinary admin workbench tab dot is false, primary admin is true
      const transferAuditOnly: OpsBadgesDto = {
        dailyDispatch: false,
        courseOrders: false,
        refundOrders: false,
        monitorTransferSubmit: false,
        adminTransferAudit: true,
        weeklySettlements: false,
        abnormalRollback: false,
      };
      expect(hasAnyOpsBadge('admin', transferAuditOnly, false)).toBe(false);
      expect(hasAnyOpsBadge('admin', transferAuditOnly, true)).toBe(true);
    });

    it('returns fixed 4-tab navigation per role with zero cross-role switcher', () => {
      const allTrue = makeAllTrueOpsBadges();
      const parentTabs = getRoleTabItems('parent', allTrue, false);
      const teacherTabs = getRoleTabItems('teacher', allTrue, false);
      const monitorTabs = getRoleTabItems('monitor', allTrue, false);
      const adminTabs = getRoleTabItems('admin', allTrue, true);

      expect(parentTabs).toHaveLength(4);
      expect(teacherTabs).toHaveLength(4);
      expect(monitorTabs).toHaveLength(4);
      expect(adminTabs).toHaveLength(4);

      expect(parentTabs.map((t) => t.to)).toEqual([
        '/parent/home',
        '/parent/schedule',
        '/parent/teachers',
        '/profile',
      ]);
      expect(teacherTabs.map((t) => t.to)).toEqual([
        '/teacher/home',
        '/teacher/schedule',
        '/teacher/students',
        '/profile',
      ]);
      expect(monitorTabs.map((t) => t.to)).toEqual([
        '/monitor/home',
        '/monitor/schedule',
        '/monitor/ops-todos',
        '/profile',
      ]);
      expect(adminTabs.map((t) => t.to)).toEqual([
        '/admin/home',
        '/admin/schedule',
        '/admin/ops-todos',
        '/profile',
      ]);
      expect(parentTabs.map((t) => t.labelKey)).toEqual([
        'nav.home',
        'nav.parentSchedule',
        'nav.parentHall',
        'nav.me',
      ]);
      expect(teacherTabs.map((t) => t.labelKey)).toEqual([
        'nav.home',
        'nav.teacherSchedule',
        'nav.teacherStudents',
        'nav.me',
      ]);
      expect(monitorTabs.map((t) => t.labelKey)).toEqual([
        'nav.home',
        'nav.opsSchedule',
        'nav.opsTodos',
        'nav.me',
      ]);
      expect(adminTabs.map((t) => t.labelKey)).toEqual([
        'nav.home',
        'nav.opsSchedule',
        'nav.opsTodos',
        'nav.adminSettings',
      ]);
      expect(monitorTabs[2].hasRedDot).toBe(true);
      expect(adminTabs[2].hasRedDot).toBe(true);
    });

    it('ensures top-level tab routes do not define meta.backTo so bottom navigation stays visible', () => {
      const routerSource = fs.readFileSync(
        path.resolve(__dirname, '../src/router/index.ts'),
        'utf8'
      );
      const roles = ['parent', 'teacher', 'monitor', 'admin'] as const;
      const tabPaths = Array.from(
        new Set(roles.flatMap((role) => getRoleTabItems(role, null, true).map((tab) => tab.to)))
      );

      expect(tabPaths).toContain('/parent/teachers');
      expect(tabPaths).toContain('/teacher/students');

      for (const tabPath of tabPaths) {
        const escapedPath = tabPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const routeMatch = routerSource.match(
          new RegExp(`path:\\s*'${escapedPath}',[\\s\\S]*?meta:\\s*\\{([^}]*)\\}`)
        );
        expect(routeMatch).not.toBeNull();
        expect(routeMatch?.[1]).not.toMatch(/\bbackTo\s*:/);
      }
    });
  });

  describe('Parent multi-child notificationCard override', () => {
    const childUrgent: UrgentNoticeCard = {
      id: 'notice_child_1',
      studentProfileId: 'stu_00000001',
      tagCode: 'BALANCE_LOW',
      titleZh: '孩子1余额不足',
      titleEn: 'Child 1 Low Balance',
      summaryZh: '请及时续费',
      summaryEn: 'Please renew soon',
      severity: 'urgent',
      urgentCount: 1,
      createdAt: '2026-12-01T00:00:00Z',
    };

    const child2FeedNotice: ParentHomeFeedNotificationCardDto = {
      id: 'notice_child_2',
      studentProfileId: 'stu_00000002',
      tagCode: 'LEAVE_APPROVED',
      titleZh: '孩子2请假已确认',
      titleEn: 'Child 2 Leave Approved',
      summaryZh: '已释放课次',
      summaryEn: 'Lesson released',
      severity: 'warning',
      urgentCount: 0,
      createdAt: '2026-12-01T01:00:00Z',
    };

    it('overrides parentUrgentCard when single-child feed notificationCard is present', () => {
      const resolved = resolveParentNotificationCard(child2FeedNotice, childUrgent, 'stu_00000002');
      expect(resolved?.id).toBe('notice_child_2');
    });

    it('suppresses mismatched child parentUrgentCard when single-child feed notificationCard is null', () => {
      const resolved = resolveParentNotificationCard(null, childUrgent, 'stu_00000002');
      expect(resolved).toBeNull();
    });

    it('keeps matching child or all-children parentUrgentCard when feed notificationCard is null', () => {
      expect(resolveParentNotificationCard(null, childUrgent, 'stu_00000001')?.id).toBe('notice_child_1');
      expect(resolveParentNotificationCard(null, childUrgent, null)?.id).toBe('notice_child_1');
    });
  });

  describe('UI markup & i18n integrity', () => {
    it('OpsRedDot.vue renders exact 7px red dot Tailwind classes without <style>', () => {
      const dotFile = fs.readFileSync(
        path.resolve(__dirname, '../src/components/workspace/OpsRedDot.vue'),
        'utf8'
      );
      expect(dotFile).toContain('w-[7px] h-[7px] rounded-full bg-red-500');
      expect(dotFile).not.toContain('<style');
    });

    it('has zh-CN and en-US keys for workspaceShell, nav tabs, profileMenu, and policies', () => {
      setLocale('zh-CN');
      expect(i18n.global.t('workspaceShell.ops.adminTransferAudit')).toBe('主管理员转账审核');
      expect(i18n.global.t('policies.pageTitle')).toBe('平台协议与政策');
      expect(i18n.global.t('nav.parentHall')).toBe('约课大厅');
      expect(i18n.global.t('nav.opsTodos')).toBe('教务中心');
      expect(i18n.global.t('nav.adminSettings')).toBe('管理与设置');
      expect(i18n.global.t('profileMenu.sectionPlatformGovernance')).toBe('平台机构与主数据治理');

      setLocale('en-US');
      expect(i18n.global.t('workspaceShell.ops.adminTransferAudit')).toBe('Primary Transfer Audit');
      expect(i18n.global.t('policies.pageTitle')).toBe('Policies & Terms');
      expect(i18n.global.t('nav.parentHall')).toBe('Hall');
      expect(i18n.global.t('nav.opsTodos')).toBe('Ops Center');
      expect(i18n.global.t('nav.adminSettings')).toBe('Admin & Settings');
      expect(i18n.global.t('profileMenu.sectionPlatformGovernance')).toBe('Platform & Master Data');
    });

    it('resolves quick tile labels including deductions.title in zh-CN and en-US', () => {
      const quickTilesSource = fs.readFileSync(
        path.resolve(__dirname, '../src/components/workspace/quickTiles.ts'),
        'utf8'
      );
      expect(quickTilesSource).toContain("labelKey: 'deductions.title'");

      setLocale('zh-CN');
      expect(i18n.global.te('deductions.title')).toBe(true);
      expect(i18n.global.t('deductions.title')).toBe('退款管理');

      setLocale('en-US');
      expect(i18n.global.te('deductions.title')).toBe(true);
      expect(i18n.global.t('deductions.title')).toBe('Refunds');
    });

    it('builds the admin ops matrix as 12 tiles in PRD order', () => {
      const rows = buildOpsQuickRows('admin');
      expect(rows.map((row) => row.items.length)).toEqual([4, 4, 4]);
      expect(rows.flatMap((row) => row.items.map((item) => item.id))).toEqual([
        'allStudents',
        'allTeachers',
        'todayDispatch',
        'transferAudit',
        'activeClasses',
        'renewal',
        'refunds',
        'operationRecords',
        'scheduling',
        'platformDirect',
        'payroll',
        'coursewares',
      ]);
      expect(rows.flatMap((row) => row.items.map((item) => item.to))).toEqual([
        '/admin/students',
        '/admin/teachers',
        '/dispatch/today',
        '/finance/transfer-orders',
        '/admin/classes',
        '/admin/orders',
        '/admin/deductions',
        '/admin/operation-records',
        '/scheduling/availability',
        '/admin/orders?create=1',
        '/finance/salary-reports',
        '/admin/coursewares',
      ]);
      expect(rows.flatMap((row) => row.items.map((item) => item.icon))).toEqual([
        'user',
        'user-circle',
        'time',
        'wallet',
        'usergroup',
        'cart',
        'rollback',
        'history',
        'calendar',
        'creditcard',
        'money',
        'book',
      ]);
      expect(
        rows
          .flatMap((row) => row.items)
          .filter((item) => item.badgeKey)
          .map((item) => item.badgeKey)
      ).toEqual([
        'dailyDispatch',
        'adminTransferAudit',
        'courseOrders',
        'refundOrders',
        'weeklySettlements',
      ]);
    });

    it('builds the monitor ops matrix as 8 tiles in PRD order', () => {
      const rows = buildOpsQuickRows('monitor');
      expect(rows.map((row) => row.items.length)).toEqual([4, 4]);
      expect(rows.flatMap((row) => row.items.map((item) => item.id))).toEqual([
        'managedStudents',
        'managedTeachers',
        'todayDispatch',
        'transferBills',
        'managedClasses',
        'renewal',
        'refunds',
        'operationRecords',
      ]);
      expect(rows.flatMap((row) => row.items.map((item) => item.to))).toEqual([
        '/monitor/students',
        '/monitor/teachers',
        '/dispatch/today',
        '/finance/transfer-orders',
        '/monitor/classes',
        '/monitor/orders',
        '/monitor/deductions',
        '/monitor/operation-records',
      ]);
      expect(
        rows
          .flatMap((row) => row.items)
          .filter((item) => item.badgeKey)
          .map((item) => item.badgeKey)
      ).toEqual([
        'dailyDispatch',
        'monitorTransferSubmit',
        'courseOrders',
        'refundOrders',
      ]);
    });

    it('builds the canonical family row shared by parent, monitor and admin homes', () => {
      const family = buildFamilyQuickTiles();
      expect(family.map((item) => item.id)).toEqual([
        'bookTemp',
        'myChildren',
        'familySchedule',
        'orders',
      ]);
      expect(family.map((item) => item.labelKey)).toEqual([
        'home.quick.bookTemp',
        'home.quick.myChildren',
        'home.quick.familySchedule',
        'home.quick.orders',
      ]);
      expect(family.map((item) => item.to)).toEqual([
        '/parent/teachers',
        '/parent/students',
        '/parent/schedule',
        '/parent/orders',
      ]);
      expect(family.map((item) => item.icon)).toEqual([
        'add-circle',
        'user',
        'calendar',
        'creditcard',
      ]);
      expect(family.every((item) => item.badgeKey === undefined)).toBe(true);

      expect(buildFamilyQuickTiles('/parent/schedule')[2].to).toBe('/parent/schedule');
      expect(buildFamilyQuickRow('/admin/schedule').items[2].to).toBe('/admin/schedule');
      expect(buildFamilyQuickRow('/monitor/schedule').items[2].to).toBe('/monitor/schedule');
    });

    it('resolves admin/monitor ops and family labels in zh-CN', () => {
      setLocale('zh-CN');
      expect(
        buildOpsQuickRows('admin')
          .flatMap((row) => row.items)
          .map((item) => i18n.global.t(item.labelKey))
      ).toEqual([
        '全校学员',
        '全校老师',
        '今日调度',
        '周转审核',
        '活跃小班',
        '购课续费',
        '退款管理',
        '经办记录',
        '教务排课',
        '平台直收',
        '课酬发薪',
        '课件管理',
      ]);
      expect(
        buildOpsQuickRows('monitor')
          .flatMap((row) => row.items)
          .map((item) => i18n.global.t(item.labelKey))
      ).toEqual([
        '所辖学员',
        '负责老师',
        '今日调度',
        '周转账单',
        '主理小班',
        '购课续费',
        '退款管理',
        '经办记录',
      ]);
      expect(buildFamilyQuickTiles().map((item) => i18n.global.t(item.labelKey))).toEqual([
        '约课大厅',
        '自家学员',
        '自家课表',
        '购课/账单',
      ]);
      expect(i18n.global.t('home.quick.transferReview')).toBe('审核转账');
    });

    it('resolves new ops labels in en-US', () => {
      setLocale('en-US');
      expect(i18n.global.t('home.quick.familySchedule')).toBe('Family Schedule');
      expect(i18n.global.t('home.ops.allStudents')).toBe('All Students');
      expect(i18n.global.t('home.ops.allTeachers')).toBe('All Teachers');
      expect(i18n.global.t('home.ops.managedStudents')).toBe('Managed Students');
      expect(i18n.global.t('home.ops.activeClasses')).toBe('Active Classes');
      expect(i18n.global.t('home.ops.managedClasses')).toBe('Managed Classes');
      expect(i18n.global.t('home.ops.transferAudit')).toBe('Transfer Audit');
      expect(i18n.global.t('home.ops.transferBills')).toBe('Transfer Bills');
      expect(i18n.global.t('home.ops.platformDirect')).toBe('Platform Direct');
    });

    it('wires the shared matrices into ops and home views', () => {
      const read = (relative: string) =>
        fs.readFileSync(path.resolve(__dirname, relative), 'utf8');
      const opsTodos = read('../src/views/workspace/OpsTodosView.vue');
      const adminHome = read('../src/views/workspace/AdminHomeView.vue');
      const monitorHome = read('../src/views/workspace/MonitorHomeView.vue');
      const parentHome = read('../src/views/workspace/ParentHomeView.vue');

      expect(opsTodos).toContain('buildOpsQuickRows(');
      expect(opsTodos).toContain('opsQuickRows');
      expect(opsTodos).toContain('grid-cols-4');
      expect(opsTodos).toContain('hasOpsRedDot(');
      expect(opsTodos).toContain('showDot(tile.badgeKey)');
      expect(opsTodos).toContain('t(tile.labelKey)');

      expect(adminHome).toContain("buildFamilyQuickRow('/admin/schedule')");
      expect(monitorHome).toContain("buildFamilyQuickRow('/monitor/schedule')");
      for (const source of [adminHome, monitorHome]) {
        expect(source).toContain('buildFamilyQuickRow');
        expect(source).toContain('t(item.labelKey)');
        expect(source).not.toContain('home.quick.bookLesson');
        expect(source).not.toContain('home.quick.historyRecords');
      }
      expect(parentHome).toContain("buildFamilyQuickTiles('/parent/schedule')");
      expect(parentHome).toContain('t(item.labelKey)');
      expect(parentHome).not.toContain('home.quick.bookLesson');
      expect(parentHome).not.toContain('home.quick.historyRecords');

      const teacherHome = read('../src/views/workspace/TeacherHomeView.vue');
      for (const source of [adminHome, monitorHome, teacherHome, parentHome]) {
        expect(source).not.toContain('/policies');
        expect(source).not.toContain('policies.linkLabel');
      }
    });

    it('routes TeacherHomeView myCard to /teacher/card, Monitor/Admin scheduling to /scheduling/availability, and ProfileView teacher card & monitor QR', () => {
      const teacherHomeSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/workspace/TeacherHomeView.vue'),
        'utf8'
      );
      const monitorHomeSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/workspace/MonitorHomeView.vue'),
        'utf8'
      );
      const adminHomeSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/workspace/AdminHomeView.vue'),
        'utf8'
      );
      const profileViewSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/ProfileView.vue'),
        'utf8'
      );

      expect(teacherHomeSource).toMatch(/id:\s*'myCard'[\s\S]*?to:\s*'\/teacher\/card'/);
      expect(monitorHomeSource).toMatch(
        /id:\s*'scheduling'[\s\S]*?to:\s*'\/scheduling\/availability'/
      );
      expect(adminHomeSource).toMatch(
        /id:\s*'scheduling'[\s\S]*?to:\s*'\/scheduling\/availability'/
      );

      expect(profileViewSource).toContain("to: '/teacher/card'");
      expect(profileViewSource).toContain('getMyTeacherProfile');
      expect(profileViewSource).toContain("resourceType: 'monitor_wechat_qr'");
      expect(profileViewSource).toContain("t('profileMenu.myMonitorWithName'");
      expect(profileViewSource).toContain("t('profileMenu.myMonitorQrHint')");
      expect(profileViewSource).toContain("t('profileMenu.myMonitorNoQr')");
      expect(profileViewSource).toContain("t('profileMenu.myMonitorUnbound')");

      setLocale('zh-CN');
      expect(i18n.global.t('profileMenu.myMonitorTitle')).toBe('我的负责班长');
      expect(i18n.global.t('profileMenu.myMonitorWithName', { name: 'Leo' })).toBe(
        '我的负责班长：Leo'
      );
      expect(i18n.global.t('profileMenu.myMonitorUnbound')).toBe('未绑定班长，请联系管理员绑定');

      setLocale('en-US');
      expect(i18n.global.t('profileMenu.myMonitorTitle')).toBe('My Monitor');
      expect(i18n.global.t('profileMenu.myMonitorWithName', { name: 'Leo' })).toBe(
        'My Monitor: Leo'
      );
    });
  });

  describe('M0 Home Feed & Teacher Dashboard UI Contracts', () => {
    const readView = (relative: string) =>
      fs.readFileSync(path.resolve(__dirname, relative), 'utf8');

    it('enforces FamilyHomeFeedSection adaptive child switcher, 5-card order, Tailwind-only rules, and mounting across Parent/Monitor/Admin', () => {
      const feedSource = readView('../src/components/workspace/FamilyHomeFeedSection.vue');
      expect(feedSource).toContain('Topee (https://topee.top)');
      expect(feedSource).not.toContain('<style');
      expect(feedSource).not.toContain('fixed inset-0');

      // Adaptive child switcher thresholds
      expect(feedSource).toContain('profileStore.profiles.length === 0');
      expect(feedSource).toContain('profileStore.profiles.length === 1');
      expect(feedSource).toContain('profileStore.profiles.length === 2');
      expect(feedSource).toContain('profileStore.profiles.length >= 3');

      // 5 cards in strict order
      const noticeIdx = feedSource.indexOf('data-testid="parent-notification-card"');
      const courseIdx = feedSource.indexOf('data-testid="parent-course-card"');
      const reminderIdx = feedSource.indexOf('data-testid="parent-reminder-card"');
      const assetIdx = feedSource.indexOf('data-testid="parent-asset-card"');
      const coursewareIdx = feedSource.indexOf('data-testid="parent-courseware-card"');
      expect(noticeIdx).toBeGreaterThan(-1);
      expect(courseIdx).toBeGreaterThan(noticeIdx);
      expect(reminderIdx).toBeGreaterThan(courseIdx);
      expect(assetIdx).toBeGreaterThan(reminderIdx);
      expect(coursewareIdx).toBeGreaterThan(assetIdx);

      // Strict card height & ClassIn QR + lessonUnit
      expect(feedSource).toContain('h-[120px] rounded-2xl shadow-none overflow-hidden');
      expect(feedSource).toContain("resourceType: 'teacher_classin_qr'");
      expect(feedSource).toContain("t('workspaceShell.lessonUnit')");

      // Mounted in ParentHomeView, MonitorHomeView, AdminHomeView
      for (const rel of [
        '../src/views/workspace/ParentHomeView.vue',
        '../src/views/workspace/MonitorHomeView.vue',
        '../src/views/workspace/AdminHomeView.vue',
      ]) {
        expect(readView(rel)).toContain('<FamilyHomeFeedSection');
      }

      // ParentAssetsView uses lessonUnit for totalAvailableCount
      const assetsSource = readView('../src/views/workspace/ParentAssetsView.vue');
      expect(assetsSource).toContain("t('workspaceShell.lessonUnit')");
    });

    it('hides FamilyHomeFeedSection ClassIn QR entry when key is null and shows existing guidance instead', () => {
      const feedSource = readView('../src/components/workspace/FamilyHomeFeedSection.vue');

      expect(feedSource).toContain('feed.courseCard.accountHasPaidOrder &&');
      expect(feedSource).toContain('feed.courseCard.teacherClassinQrKey &&');
      expect(feedSource).toContain('data-testid="classin-qr-entry"');
      expect(feedSource).toContain('data-testid="classin-paid-guidance-inline"');
      expect(feedSource).toContain('data-testid="classin-unavailable-inline"');
      expect(feedSource).toContain(
        'if (!card?.accountHasPaidOrder || !card.teacherClassinQrKey || !card.teacherId)'
      );
    });

    it('enforces TeacherHomeView batching, notice mark-read, and TeacherNoteEditorSheet contracts', () => {
      const teacherHome = readView('../src/views/workspace/TeacherHomeView.vue');
      const noteSheet = readView('../src/components/workspace/TeacherNoteEditorSheet.vue');

      for (const source of [teacherHome, noteSheet]) {
        expect(source).toContain('Topee (https://topee.top)');
        expect(source).not.toContain('<style');
        expect(source).not.toContain('fixed inset-0');
      }

      expect(teacherHome).toContain('limit: 6');
      expect(teacherHome).toContain('upcomingBatchCount < 5');
      expect(teacherHome).toContain('completedBatchCount < 5');
      expect(teacherHome).toContain('/teacher/schedule');
      expect(teacherHome).toContain('markNotificationRead');
      expect(teacherHome).toContain("badgeStore.refresh('notifications')");
      expect(teacherHome).toContain('<TeacherNoteEditorSheet');

      expect(noteSheet).toContain(':maxlength="3000"');
      expect(noteSheet).toContain('updateStudentNote');
      expect(noteSheet).toContain('updateLearningProgress');
      expect(noteSheet).toContain('extractPrivacyConfirmWords');
      expect(noteSheet).toContain('confirmMatchedWords');
    });

    it('resolves new M0 Home Feed & Teacher i18n keys in zh-CN and en-US without engineering jargon', () => {
      const jargonPattern = /\b(M[0-5]|SSE|TaskRelay|JSON|Token|TTL)\b|一级|二级|三级/;
      const keys = [
        'workspaceShell.familyFeedTitle',
        'workspaceShell.lessonUnit',
        'workspaceShell.feed.noChildrenGuide',
        'workspaceShell.feed.addChildAction',
        'workspaceShell.feed.classinQrAction',
        'workspaceShell.feed.noUpcomingCourse',
        'workspaceShell.feed.renewNowAction',
        'workspaceShell.feed.viewBillsAction',
        'workspaceShell.feed.viewCoursewareAction',
        'workspaceShell.feed.groupReadOnlyBadge',
        'workspaceShell.teacher.weeklyStatsCapsule',
        'workspaceShell.teacher.lastWeekStatsCapsule',
        'workspaceShell.teacher.reconcileLink',
        'workspaceShell.teacher.noticeView',
        'workspaceShell.teacher.noticeMarkRead',
        'workspaceShell.teacher.studentNoteBtn',
        'workspaceShell.teacher.progressNoteBtn',
        'workspaceShell.teacher.openFullScheduleBtn',
      ];

      for (const loc of ['zh-CN', 'en-US'] as const) {
        setLocale(loc);
        for (const key of keys) {
          expect(i18n.global.te(key)).toBe(true);
          const val = i18n.global.t(key, {
            completed: 3,
            total: 5,
            effective: 4,
            count: 2,
          });
          expect(val).not.toMatch(jargonPattern);
        }
      }
    });
  });
});
