/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { setActivePinia, createPinia } from 'pinia';
import type { NavigationGuardNext, RouteLocationNormalized, Router } from 'vue-router';
import { Toast } from 'tdesign-mobile-vue';
import i18n, { setLocale } from '../src/i18n';
import { useAuthStore } from '../src/stores/auth';
import { useParentBrowseGateStore } from '../src/stores/parentBrowseGate';
import { authBeforeEach } from '../src/router/guard';
import * as authApi from '../src/api/auth';
import * as fileApi from '../src/api/file';

jest.mock('tdesign-mobile-vue', () => ({
  Toast: jest.fn(),
}));

jest.mock('../src/api/auth', () => {
  const actual = jest.requireActual('../src/api/auth');
  return {
    ...actual,
    getMeContext: jest.fn(),
    logout: jest.fn(),
  };
});

jest.mock('../src/api/file', () => ({
  getPrivateReadUrl: jest.fn(),
}));

function makeContext(
  overrides: Partial<authApi.DreamContext> = {}
): authApi.DreamContext {
  return {
    accountId: 'acc_parent_1',
    primaryRole: 'parent',
    effectiveRoles: ['parent'],
    adminAccount: null,
    monitorProfile: null,
    teacherProfile: null,
    studentProfiles: [],
    preferences: { locale: 'zh-CN', timezone: 'Asia/Shanghai' },
    parentBrowseAccess: {
      canBrowse: false,
      unlockSource: 'LOCKED',
      monitorContact: null,
    },
    ...overrides,
  };
}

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

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');
}

describe('M0-T7 Parent Browse Gate (Frontend)', () => {
  let mockStorage: Record<string, string>;

  beforeEach(() => {
    setActivePinia(createPinia());
    jest.clearAllMocks();
    setLocale('zh-CN');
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

  describe('useAuthStore dreamContextStatus & Fail-Closed computed', () => {
    it('starts idle and Fail-Closed even when dream_context exists in localStorage', () => {
      mockStorage['access_token'] = 'tok';
      mockStorage['dream_context'] = JSON.stringify(
        makeContext({
          parentBrowseAccess: {
            canBrowse: true,
            unlockSource: 'PAID_ONE_ON_ONE_ORDER',
            monitorContact: null,
          },
        })
      );

      const authStore = useAuthStore();
      expect(authStore.dreamContextStatus).toBe('idle');
      expect(authStore.canBrowseParentHall).toBe(false);
    });

    it('transitions idle -> ready on fetchDreamContext success and resets to idle on logout', async () => {
      mockStorage['access_token'] = 'tok';
      (authApi.getMeContext as jest.Mock).mockResolvedValue({
        data: makeContext({
          parentBrowseAccess: {
            canBrowse: true,
            unlockSource: 'GROUP_CLASS_BINDING',
            monitorContact: null,
          },
        }),
      });
      (authApi.logout as jest.Mock).mockResolvedValue({ success: true });

      const authStore = useAuthStore();
      await authStore.fetchDreamContext();
      expect(authStore.dreamContextStatus).toBe('ready');
      expect(authStore.canBrowseParentHall).toBe(true);

      await authStore.logout();
      expect(authStore.dreamContextStatus).toBe('idle');
      expect(authStore.canBrowseParentHall).toBe(false);
    });

    it('transitions to error on fetchDreamContext failure and remains Fail-Closed', async () => {
      mockStorage['access_token'] = 'tok';
      (authApi.getMeContext as jest.Mock).mockRejectedValue(new Error('Network down'));

      const authStore = useAuthStore();
      const result = await authStore.fetchDreamContext();
      expect(result).toBeNull();
      expect(authStore.dreamContextStatus).toBe('error');
      expect(authStore.canBrowseParentHall).toBe(false);
    });
  });

  describe('useParentBrowseGateStore', () => {
    it('passes through immediately when already unlocked without refetching', async () => {
      mockStorage['access_token'] = 'tok';
      (authApi.getMeContext as jest.Mock).mockResolvedValue({
        data: makeContext({
          parentBrowseAccess: {
            canBrowse: true,
            unlockSource: 'STAFF_EXEMPT',
            monitorContact: null,
          },
        }),
      });

      const authStore = useAuthStore();
      await authStore.fetchDreamContext();
      jest.clearAllMocks();

      const gateStore = useParentBrowseGateStore();
      const onAllowed = jest.fn();
      const allowed = await gateStore.requestBrowseAction(onAllowed);

      expect(allowed).toBe(true);
      expect(onAllowed).toHaveBeenCalledTimes(1);
      expect(authApi.getMeContext).not.toHaveBeenCalled();
      expect(gateStore.modalOpen).toBe(false);
    });

    it('opens locked modal and blocks action when still locked after refresh', async () => {
      mockStorage['access_token'] = 'tok';
      (authApi.getMeContext as jest.Mock).mockResolvedValue({
        data: makeContext({
          parentBrowseAccess: {
            canBrowse: false,
            unlockSource: 'LOCKED',
            monitorContact: null,
          },
        }),
      });

      const gateStore = useParentBrowseGateStore();
      const onAllowed = jest.fn();
      const allowed = await gateStore.requestBrowseAction(onAllowed);

      expect(allowed).toBe(false);
      expect(onAllowed).not.toHaveBeenCalled();
      expect(gateStore.modalOpen).toBe(true);
      expect(Toast).not.toHaveBeenCalled();
    });

    it('unlocks in-place and runs callback when refresh reveals newly unlocked status', async () => {
      mockStorage['access_token'] = 'tok';
      (authApi.getMeContext as jest.Mock).mockResolvedValue({
        data: makeContext({
          parentBrowseAccess: {
            canBrowse: true,
            unlockSource: 'SCHEDULED_OR_COMPLETED_TIMESLOT',
            monitorContact: null,
          },
        }),
      });

      const gateStore = useParentBrowseGateStore();
      const mockRouter = { push: jest.fn() } as unknown as Router;
      const allowed = await gateStore.requestBrowseNavigation(mockRouter, '/parent/teachers');

      expect(allowed).toBe(true);
      expect(mockRouter.push).toHaveBeenCalledWith('/parent/teachers');
      expect(gateStore.modalOpen).toBe(false);
    });

    it('shows network retry Toast and NEVER opens locked modal on network error', async () => {
      mockStorage['access_token'] = 'tok';
      (authApi.getMeContext as jest.Mock).mockRejectedValue(new Error('timeout'));

      const gateStore = useParentBrowseGateStore();
      const onAllowed = jest.fn();
      const allowed = await gateStore.requestBrowseAction(onAllowed);

      expect(allowed).toBe(false);
      expect(onAllowed).not.toHaveBeenCalled();
      expect(gateStore.modalOpen).toBe(false);
      expect(Toast).toHaveBeenCalledWith(
        expect.objectContaining({
          message: i18n.global.t('errors.NETWORK_ERROR'),
          theme: 'warning',
        })
      );
    });

    it('opens monitor WeChat QR modal using private read-url helper when monitorContact is present', async () => {
      mockStorage['access_token'] = 'tok';
      (authApi.getMeContext as jest.Mock).mockResolvedValue({
        data: makeContext({
          parentBrowseAccess: {
            canBrowse: false,
            unlockSource: 'LOCKED',
            monitorContact: {
              monitorProfileId: 'mon_001',
              monitorDisplayName: 'Lisa',
              monitorWechatQrKey: 'private/monitors/mon_001/wechat.webp',
            },
          },
        }),
      });
      (fileApi.getPrivateReadUrl as jest.Mock).mockResolvedValue({
        readUrl: 'https://signed.example.com/qr.webp',
      });

      const authStore = useAuthStore();
      await authStore.fetchDreamContext();

      const gateStore = useParentBrowseGateStore();
      gateStore.openLockedModal();
      expect(gateStore.modalOpen).toBe(true);

      await gateStore.openMonitorContactQr();

      expect(gateStore.modalOpen).toBe(false);
      expect(gateStore.qrModalOpen).toBe(true);
      expect(fileApi.getPrivateReadUrl).toHaveBeenCalledWith({
        key: 'private/monitors/mon_001/wechat.webp',
        resourceType: 'monitor_wechat_qr',
        resourceId: 'mon_001',
      });
      expect(gateStore.qrReadUrl).toBe('https://signed.example.com/qr.webp');
    });
  });

  describe('router/guard.ts direct URL protection', () => {
    it('blocks direct URL to /parent/teachers and /scheduling/availability when locked and opens modal', async () => {
      mockStorage['access_token'] = 'tok';
      (authApi.getMeContext as jest.Mock).mockResolvedValue({
        data: makeContext({
          parentBrowseAccess: {
            canBrowse: false,
            unlockSource: 'LOCKED',
            monitorContact: null,
          },
        }),
      });

      const gateStore = useParentBrowseGateStore();

      for (const [routeName, pathName] of [
        ['parent-teachers', '/parent/teachers'],
        ['scheduling-availability', '/scheduling/availability'],
      ] as const) {
        const next = jest.fn() as unknown as NavigationGuardNext;
        await authBeforeEach(
          createMockRoute({
            name: routeName,
            path: pathName,
            fullPath: pathName,
            meta: {
              requiresAuth: true,
              allowedRoles: ['admin', 'monitor', 'parent'],
              requiresParentBrowseUnlocked: true,
            },
          }),
          createMockRoute(),
          next
        );
        expect(next).toHaveBeenCalledWith({ path: '/parent/home', replace: true });
        expect(gateStore.modalOpen).toBe(true);
        gateStore.closeLockedModal();
      }
    });

    it('blocks direct URL to /calendar?teacherId=... for locked parent', async () => {
      mockStorage['access_token'] = 'tok';
      (authApi.getMeContext as jest.Mock).mockResolvedValue({
        data: makeContext({
          parentBrowseAccess: {
            canBrowse: false,
            unlockSource: 'LOCKED',
            monitorContact: null,
          },
        }),
      });

      const next = jest.fn() as unknown as NavigationGuardNext;
      await authBeforeEach(
        createMockRoute({
          name: 'calendar',
          path: '/calendar',
          fullPath: '/calendar?teacherId=tch_001',
          query: { teacherId: 'tch_001' },
          meta: {
            requiresAuth: true,
            allowedRoles: ['admin', 'monitor', 'teacher', 'parent'],
          },
        }),
        createMockRoute(),
        next
      );

      expect(next).toHaveBeenCalledWith({ path: '/parent/home', replace: true });
      expect(useParentBrowseGateStore().modalOpen).toBe(true);
    });

    it('redirects with network Toast and does NOT open locked modal when fetchDreamContext fails', async () => {
      mockStorage['access_token'] = 'tok';
      (authApi.getMeContext as jest.Mock).mockRejectedValue(new Error('Network down'));

      const next = jest.fn() as unknown as NavigationGuardNext;
      await authBeforeEach(
        createMockRoute({
          name: 'parent-teachers',
          path: '/parent/teachers',
          fullPath: '/parent/teachers',
          meta: {
            requiresAuth: true,
            allowedRoles: ['parent'],
            requiresParentBrowseUnlocked: true,
          },
        }),
        createMockRoute(),
        next
      );

      expect(next).toHaveBeenCalledWith({ path: '/parent/home', replace: true });
      expect(useParentBrowseGateStore().modalOpen).toBe(false);
      expect(Toast).toHaveBeenCalledWith(
        expect.objectContaining({ theme: 'warning' })
      );
    });

    it('allows unlocked parent through /parent/teachers', async () => {
      mockStorage['access_token'] = 'tok';
      (authApi.getMeContext as jest.Mock).mockResolvedValue({
        data: makeContext({
          parentBrowseAccess: {
            canBrowse: true,
            unlockSource: 'PAID_ONE_ON_ONE_ORDER',
            monitorContact: null,
          },
        }),
      });

      const next = jest.fn() as unknown as NavigationGuardNext;
      await authBeforeEach(
        createMockRoute({
          name: 'parent-teachers',
          path: '/parent/teachers',
          fullPath: '/parent/teachers',
          meta: {
            requiresAuth: true,
            allowedRoles: ['parent'],
            requiresParentBrowseUnlocked: true,
          },
        }),
        createMockRoute(),
        next
      );

      expect(next).toHaveBeenCalledWith();
      expect(useParentBrowseGateStore().modalOpen).toBe(false);
    });
  });

  describe('UI component & i18n contracts', () => {
    it('WorkspaceBottomNav renders locked Tab 3 button with lock-on icon when locked', () => {
      const source = readSource('src/components/workspace/WorkspaceBottomNav.vue');
      expect(source).toContain('data-testid="nav-tab-assets-locked"');
      expect(source).toContain('name="lock-on"');
      expect(source).toContain('gateStore.requestBrowseNavigation(router, item.to)');
      expect(source).not.toContain('<style');
    });

    it('ParentBrowseLockedModal reuses DreamModal/DreamButton, handles monitorContact vs fallback, and uses pure Tailwind', () => {
      const source = readSource('src/components/workspace/ParentBrowseLockedModal.vue');
      expect(source).toContain('DreamModal');
      expect(source).toContain('DreamButton');
      expect(source).toContain('v-if="!hasMonitorContact"');
      expect(source).toContain('v-if="hasMonitorContact"');
      expect(source).toContain("parentBrowseGate.noMonitorFallback");
      expect(source).toContain("parentBrowseGate.contactMonitorAction");
      expect(source).not.toContain('<style');
      expect(source).not.toContain('fixed inset-0');
    });

    it('all 6 frontend entrypoints are gated via useParentBrowseGateStore', () => {
      expect(readSource('src/components/workspace/WorkspaceBottomNav.vue')).toContain(
        'gateStore.requestBrowseNavigation'
      );
      expect(readSource('src/views/workspace/ParentHomeView.vue')).toContain(
        'gateStore.requestBrowseNavigation'
      );
      expect(readSource('src/components/workspace/FamilyHomeFeedSection.vue')).toContain(
        "gateStore.requestBrowseNavigation(router, '/parent/teachers')"
      );
      expect(readSource('src/views/workspace/ParentAssetsView.vue')).toContain(
        "gateStore.requestBrowseNavigation(router, '/parent/teachers')"
      );
      const calendarSource = readSource('src/views/calendar/CalendarView.vue');
      expect(calendarSource).toContain(
        "gateStore.requestBrowseNavigation(router, '/parent/teachers')"
      );
      expect(calendarSource).toContain('gateStore.requestBrowseAction');
    });

    it('App.vue mounts ParentBrowseLockedModal and registers/cleans visibilitychange listener', () => {
      const appSource = readSource('src/App.vue');
      expect(appSource).toContain('<ParentBrowseLockedModal />');
      expect(appSource).toContain("addEventListener('visibilitychange'");
      expect(appSource).toContain("removeEventListener('visibilitychange'");
    });

    it('i18n includes zh-CN and en-US keys without banned terms', () => {
      setLocale('zh-CN');
      expect(i18n.global.t('errors.PARENT_BROWSE_LOCKED')).toBe(
        '完成首次购课后即可浏览老师与小班'
      );
      expect(i18n.global.t('parentBrowseGate.lockedTitle')).toBe('完成首购后解锁约课大厅');
      expect(i18n.global.t('parentBrowseGate.manageChildrenAction')).toBe('管理 / 认领自家孩子');
      expect(i18n.global.t('parentBrowseGate.viewOrdersAction')).toBe('查看我的购课单');
      expect(i18n.global.t('parentBrowseGate.contactMonitorAction')).toBe('联系班长');
      expect(i18n.global.t('parentBrowseGate.noMonitorFallback')).toBe(
        '如需咨询试课或首购，请联系邀请您的班长或平台客服。'
      );

      const zhAll = [
        i18n.global.t('errors.PARENT_BROWSE_LOCKED'),
        i18n.global.t('parentBrowseGate.lockedTitle'),
        i18n.global.t('parentBrowseGate.lockedDescription'),
        i18n.global.t('parentBrowseGate.manageChildrenAction'),
        i18n.global.t('parentBrowseGate.viewOrdersAction'),
        i18n.global.t('parentBrowseGate.contactMonitorAction'),
        i18n.global.t('parentBrowseGate.noMonitorFallback'),
        i18n.global.t('parentBrowseGate.gotIt'),
      ].join(' ');
      for (const banned of ['外教', '教师', '课节', '课时', 'TS', '我的孩子']) {
        expect(zhAll).not.toContain(banned);
      }

      setLocale('en-US');
      expect(i18n.global.t('errors.PARENT_BROWSE_LOCKED')).toBe(
        'Complete your first purchase to browse teachers and group classes'
      );
      expect(i18n.global.t('parentBrowseGate.lockedTitle')).toBe(
        'Complete First Purchase to Unlock'
      );
    });
  });
});
