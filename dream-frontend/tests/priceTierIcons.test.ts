/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { setActivePinia, createPinia } from 'pinia';
import type { NavigationGuardNext, RouteLocationNormalized } from 'vue-router';
import { Toast } from 'tdesign-mobile-vue';
import { setLocale } from '../src/i18n';
import { useAuthStore } from '../src/stores/auth';
import { usePriceTierStore } from '../src/stores/priceTier';
import {
  formatPriceTierIconOnly,
  formatPriceTierWithPoints,
  PRICE_TIER_FALLBACK_ICON,
  sortPriceTiersAsc,
} from '../src/utils/priceTierDisplay';
import { authBeforeEach } from '../src/router/guard';
import * as authApi from '../src/api/auth';
import * as staffApi from '../src/api/staff';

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

jest.mock('../src/api/staff', () => {
  const actual = jest.requireActual('../src/api/staff');
  return {
    ...actual,
    listPriceTierCatalog: jest.fn(),
  };
});

function makeContext(
  overrides: Partial<authApi.DreamContext> = {}
): authApi.DreamContext {
  return {
    accountId: 'acc_admin_1',
    primaryRole: 'admin',
    effectiveRoles: ['admin'],
    adminAccount: {
      id: 'adm_1',
      status: 'ACTIVE',
      isPermanentPrimary: false,
    },
    monitorProfile: null,
    teacherProfile: null,
    studentProfiles: [],
    preferences: { locale: 'zh-CN', timezone: 'Asia/Shanghai' },
    ...overrides,
  };
}

function makeTier(id: string, points: number, icon: string): staffApi.PriceTierDto {
  return {
    id,
    points,
    icon,
    labelZh: `${points}积分`,
    labelEn: `${points} Pts`,
    status: 'ACTIVE',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

function createMockRoute(
  overrides: Partial<RouteLocationNormalized> = {}
): RouteLocationNormalized {
  return {
    path: '/admin/price-tiers',
    name: 'admin-price-tiers',
    fullPath: '/admin/price-tiers',
    params: {},
    query: {},
    hash: '',
    matched: [],
    meta: {
      requiresAuth: true,
      allowedRoles: ['admin'],
      requiresPermanentPrimary: true,
    },
    redirectedFrom: undefined,
    ...overrides,
  } as RouteLocationNormalized;
}

describe('M1B-Icons Task 6: Price Tier Icons & Governance (Frontend)', () => {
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

  describe('priceTierDisplay helpers', () => {
    it('formatPriceTierIconOnly never returns digits and falls back to 🏷️', () => {
      expect(formatPriceTierIconOnly(16)).toBe(PRICE_TIER_FALLBACK_ICON);
      expect(formatPriceTierIconOnly('16')).toBe(PRICE_TIER_FALLBACK_ICON);
      expect(formatPriceTierIconOnly(16, '16')).toBe(PRICE_TIER_FALLBACK_ICON);
      expect(formatPriceTierIconOnly(16, '1️⃣')).toBe(PRICE_TIER_FALLBACK_ICON);
      expect(formatPriceTierIconOnly(null)).toBe(PRICE_TIER_FALLBACK_ICON);
      expect(formatPriceTierIconOnly('')).toBe(PRICE_TIER_FALLBACK_ICON);
      expect(formatPriceTierIconOnly(16, '🍬')).toBe('🍬');
      expect(/\d/.test(formatPriceTierIconOnly(999))).toBe(false);
    });

    it('formatPriceTierIconOnly resolves from store byPoints and byId', async () => {
      mockStorage['access_token'] = 'tok';
      (authApi.getMeContext as jest.Mock).mockResolvedValue({ data: makeContext() });
      (staffApi.listPriceTierCatalog as jest.Mock).mockResolvedValue([
        makeTier('tier_16', 16, '🍬'),
        makeTier('tier_18', 18, '🍭'),
      ]);

      const authStore = useAuthStore();
      await authStore.fetchDreamContext();
      const priceTierStore = usePriceTierStore();
      await priceTierStore.ensureLoaded();

      expect(formatPriceTierIconOnly(16)).toBe('🍬');
      expect(formatPriceTierIconOnly('tier_18')).toBe('🍭');
      expect(formatPriceTierIconOnly('18')).toBe('🍭');
    });

    it('formatPriceTierWithPoints formats zh-CN and en-US dual display', () => {
      expect(formatPriceTierWithPoints(16, 'zh-CN', '🍬')).toBe('🍬 16积分');
      expect(formatPriceTierWithPoints(16, 'en-US', '🍬')).toBe('🍬 16 Pts');
      expect(formatPriceTierWithPoints(18, 'zh-CN')).toBe(`${PRICE_TIER_FALLBACK_ICON} 18积分`);
    });

    it('sortPriceTiersAsc strictly orders 7 tiers by points ASC', () => {
      const unordered = [
        makeTier('t45', 45, '👑'),
        makeTier('t18', 18, '🍭'),
        makeTier('t31', 31, '💎'),
        makeTier('t16', 16, '🍬'),
        makeTier('t39', 39, '🔥'),
        makeTier('t26', 26, '⭐'),
        makeTier('t21', 21, '🌸'),
      ];
      const sorted = sortPriceTiersAsc(unordered);
      expect(sorted.map((t) => t.points)).toEqual([16, 18, 21, 26, 31, 39, 45]);
    });
  });

  describe('usePriceTierStore workspace isolation & reset', () => {
    it('skips fetching for teacher role and resets cleanly', async () => {
      mockStorage['access_token'] = 'tok';
      (authApi.getMeContext as jest.Mock).mockResolvedValue({
        data: makeContext({
          primaryRole: 'teacher',
          effectiveRoles: ['teacher'],
          adminAccount: null,
        }),
      });

      const authStore = useAuthStore();
      await authStore.fetchDreamContext();
      const priceTierStore = usePriceTierStore();

      const result = await priceTierStore.ensureLoaded();
      expect(result).toEqual([]);
      expect(staffApi.listPriceTierCatalog).not.toHaveBeenCalled();
      expect(priceTierStore.tiers).toEqual([]);
    });

    it('clears tiers when reset() is called or on logout', async () => {
      mockStorage['access_token'] = 'tok';
      (authApi.getMeContext as jest.Mock).mockResolvedValue({ data: makeContext() });
      (authApi.logout as jest.Mock).mockResolvedValue({});
      (staffApi.listPriceTierCatalog as jest.Mock).mockResolvedValue([
        makeTier('tier_16', 16, '🍬'),
      ]);

      const authStore = useAuthStore();
      await authStore.fetchDreamContext();
      const priceTierStore = usePriceTierStore();
      await priceTierStore.ensureLoaded();
      expect(priceTierStore.tiers).toHaveLength(1);

      await authStore.logout();
      expect(priceTierStore.tiers).toHaveLength(0);
      expect(priceTierStore.minuteBucket).toBeNull();
    });
  });

  describe('authBeforeEach requiresPermanentPrimary guard', () => {
    it('blocks non-permanent admin and redirects to role home with warning toast', async () => {
      mockStorage['access_token'] = 'tok';
      (authApi.getMeContext as jest.Mock).mockResolvedValue({
        data: makeContext({
          adminAccount: { id: 'adm_2', status: 'ACTIVE', isPermanentPrimary: false },
        }),
      });

      const next = jest.fn() as unknown as NavigationGuardNext;
      await authBeforeEach(createMockRoute(), createMockRoute({ path: '/admin/home' }), next);

      expect(Toast).toHaveBeenCalledWith(
        expect.objectContaining({
          theme: 'warning',
        })
      );
      expect(next).toHaveBeenCalledWith({ path: '/admin/home', replace: true });
    });

    it('allows permanent master admin AFTER hydration completes on cold reload (F5)', async () => {
      mockStorage['access_token'] = 'tok';
      // Simulate cached dream_context in localStorage with status='idle' before hydration
      mockStorage['dream_context'] = JSON.stringify(
        makeContext({
          adminAccount: { id: 'adm_1', status: 'ACTIVE', isPermanentPrimary: false },
        })
      );
      (authApi.getMeContext as jest.Mock).mockResolvedValue({
        data: makeContext({
          adminAccount: { id: 'adm_1', status: 'ACTIVE', isPermanentPrimary: true },
        }),
      });

      const authStore = useAuthStore();
      expect(authStore.dreamContextStatus).toBe('idle');

      const next = jest.fn() as unknown as NavigationGuardNext;
      await authBeforeEach(createMockRoute(), createMockRoute({ path: '/' }), next);

      expect(authApi.getMeContext).toHaveBeenCalledTimes(1);
      expect(authStore.dreamContextStatus).toBe('ready');
      expect(authStore.isPermanentPrimary).toBe(true);
      expect(Toast).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith();
    });
  });
});
