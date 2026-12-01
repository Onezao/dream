/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { Page, Route } from '@playwright/test';

export type BusinessRole = 'admin' | 'monitor' | 'teacher' | 'parent';

export interface MockDreamContext {
  accountId: string;
  emailMasked: string;
  email: string;
  primaryRole: BusinessRole;
  effectiveRoles: BusinessRole[];
  adminAccount: { id: string; displayName: string; isPermanentPrimary: boolean } | null;
  monitorProfile: { id: string; displayName: string; status: string } | null;
  teacherProfile: { id: string; displayName: string; status: string } | null;
  studentProfiles: Array<{ id: string; nickname: string; avatarKey: string | null }>;
  preferences: { locale: 'zh-CN' | 'en-US'; timezone: string };
  currentStudentProfileId?: string;
}

export interface MockBadgePayload {
  notificationBell: {
    unreadTotal: number;
  };
  homeNotices: {
    parentUrgentCard: {
      id: string;
      studentProfileId: string | null;
      tagCode: string;
      titleZh: string;
      titleEn: string;
      summaryZh: string;
      summaryEn: string;
      severity: 'urgent' | 'warning' | 'normal';
      urgentCount: number;
      createdAt: string;
    } | null;
    teacherScheduleNotice: {
      id: string;
      tagCode: string;
      titleZh: string;
      titleEn: string;
      severity: 'urgent' | 'warning' | 'normal';
      unreadCount: number;
      createdAt: string;
    } | null;
  };
  opsBadges: {
    dailyDispatch: boolean;
    courseOrders: boolean;
    refundOrders: boolean;
    monitorTransferSubmit: boolean;
    adminTransferAudit: boolean;
    weeklySettlements: boolean;
    abnormalRollback: boolean;
  } | null;
  serverTime: string;
}

export function buildContextForRole(role: 'parent' | 'teacher' | 'monitor' | 'ordinaryAdmin' | 'permanentAdmin'): MockDreamContext {
  if (role === 'parent') {
    return {
      accountId: 'acc_parent01',
      emailMasked: 'pa***@topee.top',
      email: 'parent@topee.top',
      primaryRole: 'parent',
      effectiveRoles: ['parent'],
      adminAccount: null,
      monitorProfile: null,
      teacherProfile: null,
      studentProfiles: [
        { id: 'stu_00000001', nickname: 'AliceL8', avatarKey: null },
        { id: 'stu_00000002', nickname: 'BobL6', avatarKey: null },
      ],
      preferences: { locale: 'zh-CN', timezone: 'Asia/Shanghai' },
    };
  }
  if (role === 'teacher') {
    return {
      accountId: 'acc_teach001',
      emailMasked: 'te***@topee.top',
      email: 'teacher@topee.top',
      primaryRole: 'teacher',
      effectiveRoles: ['teacher'],
      adminAccount: null,
      monitorProfile: null,
      teacherProfile: { id: 'tch_00000001', displayName: 'Teacher Emma', status: 'ACTIVE' },
      studentProfiles: [],
      preferences: { locale: 'zh-CN', timezone: 'Asia/Shanghai' },
    };
  }
  if (role === 'monitor') {
    return {
      accountId: 'acc_mon00001',
      emailMasked: 'mo***@topee.top',
      email: 'monitor@topee.top',
      primaryRole: 'monitor',
      effectiveRoles: ['monitor', 'parent'],
      adminAccount: null,
      monitorProfile: { id: 'mon_00000001', displayName: 'Monitor Leo', status: 'ACTIVE' },
      teacherProfile: null,
      studentProfiles: [{ id: 'stu_00000001', nickname: 'AliceL8', avatarKey: null }],
      preferences: { locale: 'zh-CN', timezone: 'Asia/Shanghai' },
    };
  }
  if (role === 'ordinaryAdmin') {
    return {
      accountId: 'acc_adm_ord1',
      emailMasked: 'ad***@topee.top',
      email: 'admin.ord@topee.top',
      primaryRole: 'admin',
      effectiveRoles: ['admin', 'monitor', 'parent'],
      adminAccount: { id: 'adm_ord_0001', displayName: 'Ordinary Admin', isPermanentPrimary: false },
      monitorProfile: { id: 'mon_00000002', displayName: 'Ordinary Admin', status: 'ACTIVE' },
      teacherProfile: null,
      studentProfiles: [],
      preferences: { locale: 'zh-CN', timezone: 'Asia/Shanghai' },
    };
  }
  return {
    accountId: 'acc_adm_pri1',
    emailMasked: 'sa***@topee.top',
    email: 'sarah@topee.top',
    primaryRole: 'admin',
    effectiveRoles: ['admin', 'monitor', 'parent'],
    adminAccount: { id: 'adm_pri_0001', displayName: 'Sarah', isPermanentPrimary: true },
    monitorProfile: { id: 'mon_00000001', displayName: 'Sarah', status: 'ACTIVE' },
    teacherProfile: null,
    studentProfiles: [],
    preferences: { locale: 'zh-CN', timezone: 'Asia/Shanghai' },
  };
}

export async function seedDreamSession(page: Page, context: MockDreamContext): Promise<void> {
  const mockUser = {
    id: context.accountId,
    email: context.email,
    nickname: context.adminAccount?.displayName || context.monitorProfile?.displayName || context.teacherProfile?.displayName || 'Amy',
    username: context.email.split('@')[0],
    avatar: '',
    avatar_url: '',
  };

  await page.addInitScript(
    ({ ctx, user }) => {
      window.localStorage.setItem('access_token', 'mock-access-token');
      window.localStorage.setItem('refresh_token', 'mock-refresh-token');
      window.localStorage.setItem('user_info', JSON.stringify(user));
      window.localStorage.setItem('dream_context', JSON.stringify(ctx));
      window.localStorage.setItem('dream_locale', ctx.preferences.locale);
    },
    { ctx: context, user: mockUser }
  );
}

export async function fulfillJson(route: Route, status: number, body: unknown): Promise<void> {
  await route.fulfill({
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(body),
  });
}

export async function setupWaveABaseRoutes(
  page: Page,
  context: MockDreamContext,
  badges: MockBadgePayload
): Promise<void> {
  await page.route('**/api/notification/v1/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/ticket')) {
      return fulfillJson(route, 200, { ticket: 'mock-sse-ticket-10s' });
    }
    if (url.includes('/events')) {
      return route.fulfill({
        status: 200,
        headers: {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache, no-transform',
        },
        body: 'event: ping\ndata: {}\n\n',
      });
    }
    return fulfillJson(route, 200, { data: [] });
  });

  await page.route('**/api/dream/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    const method = route.request().method();

    if (pathname === '/api/dream/v1/me/context' && method === 'GET') {
      return fulfillJson(route, 200, { data: context });
    }
    if (pathname === '/api/dream/v1/me/home-badges' && method === 'GET') {
      return fulfillJson(route, 200, { data: badges });
    }
    if (pathname === '/api/dream/v1/me/teaching-cycle' && method === 'GET') {
      return fulfillJson(route, 200, {
        data: {
          timezone: 'Asia/Shanghai',
          currentCycle: { startDate: '2026-11-30', endDate: '2026-12-27', weekIndex: 1 },
          nextCycle: { startDate: '2026-12-28', endDate: '2027-01-24' },
          ...(context.primaryRole === 'admin' ? { anchorMonday: '2026-01-05' } : {}),
        },
      });
    }
    if (pathname === '/api/dream/v1/policies/current' && method === 'GET') {
      return fulfillJson(route, 200, {
        data: {
          about: { version: '2026.1', effectiveDate: '2026-01-05', url: '/policies#about' },
          terms: { version: '2026.1', effectiveDate: '2026-01-05', url: '/policies#terms' },
          privacy: { version: '2026.1', effectiveDate: '2026-01-05', url: '/policies#privacy' },
        },
      });
    }
    if (pathname === '/api/dream/v1/parent/student-profiles' && method === 'GET') {
      return fulfillJson(route, 200, {
        data: context.studentProfiles.map((s) => ({
          id: s.id,
          accountId: context.accountId,
          realName: s.nickname === 'AliceL8' ? '小艾' : '小波',
          englishName: s.nickname.replace(/[A-Z]\d+$/, ''),
          surnameInitial: 'L',
          nicknameSuffix: '',
          age: s.nickname === 'AliceL8' ? 8 : 6,
          nickname: s.nickname,
          gender: 'undisclosed',
          status: 'ACTIVE',
          archiveReasonType: null,
          preferredScheduleSlots: [],
          studentNote: '',
          noteVersion: 1,
          schedulePrefVersion: 1,
          createdAt: '2026-11-01T00:00:00.000Z',
        })),
      });
    }
    if (pathname === '/api/dream/v1/parent/home-feed' && method === 'GET') {
      const studentId = url.searchParams.get('studentProfileId');
      return fulfillJson(route, 200, {
        data: {
          filterStudentProfileId: studentId,
          notificationCard:
            studentId === 'stu_00000002'
              ? {
                  id: 'ntf_bob_only',
                  studentProfileId: 'stu_00000002',
                  tagCode: 'RENEWAL_REMIND',
                  titleZh: 'BobL6 专属续费提醒',
                  titleEn: 'BobL6 Renewal Reminder',
                  summaryZh: '仅针对 BobL6 的单孩筛选通知卡',
                  summaryEn: 'Single-child filtered notice for BobL6',
                  severity: 'warning',
                  urgentCount: 1,
                  createdAt: '2026-12-01T01:00:00.000Z',
                }
              : null,
          courseCard: null,
          reminderCard: null,
          assetCard: { totalAvailableCount: 0, tierBreakdown: [] },
          coursewareCard: {
            totalActiveCourses: 1,
            isGroupReadOnly: false,
            primaryTitle: 'Wonders G1',
            summaryPreview: 'Unit 2 Lesson 3 completed smoothly',
            updatedAt: '2026-12-01T02:00:00.000Z',
          },
        },
      });
    }
    if (pathname === '/api/dream/v1/teacher/home-dashboard' && method === 'GET') {
      return fulfillJson(route, 200, {
        data: {
          weeklySummary: { completedCount: 4, upcomingCount: 2, totalMinutes: 120 },
          upcomingClasses: [],
          completedClasses: [],
          hasMoreUpcoming: false,
          hasMoreCompleted: false,
        },
      });
    }
    if (pathname === '/api/dream/v1/monitor/home-capsule' && method === 'GET') {
      return fulfillJson(route, 200, {
        data: { studentCount: 12, teacherCount: 4, classCount: 3 },
      });
    }
    if (pathname === '/api/dream/v1/admin/home-capsule' && method === 'GET') {
      return fulfillJson(route, 200, {
        data: { studentCount: 48, teacherCount: 12, classCount: 9 },
      });
    }
    if ((pathname === '/api/dream/v1/monitor/ops-todos' || pathname === '/api/dream/v1/admin/ops-todos') && method === 'GET') {
      return fulfillJson(route, 200, {
        data: { counts: { ALL: 0 }, items: [], nextCursor: null, hasMore: false },
      });
    }
    return route.fallback();
  });
}
