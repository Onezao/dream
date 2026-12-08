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

    it('resolves OpsTodosView quick tile labels including deductions.title in zh-CN and en-US', () => {
      const opsTodosSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/workspace/OpsTodosView.vue'),
        'utf8'
      );
      expect(opsTodosSource).toContain("t('deductions.title')");

      setLocale('zh-CN');
      expect(i18n.global.te('deductions.title')).toBe(true);
      expect(i18n.global.t('deductions.title')).toBe('退款管理');

      setLocale('en-US');
      expect(i18n.global.te('deductions.title')).toBe(true);
      expect(i18n.global.t('deductions.title')).toBe('Refunds');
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
});
