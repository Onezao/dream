/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test, type Page } from '@playwright/test';
import {
  buildContextForRole,
  fulfillJson,
  seedDreamSession,
  setupWaveABaseRoutes,
  type MockBadgePayload,
} from './helpers/waveAFixtures';

test.use({ locale: 'zh-CN' });

const DEFAULT_BADGES: MockBadgePayload = {
  notificationBell: { unreadTotal: 2 },
  homeNotices: {
    parentUrgentCard: null,
    teacherScheduleNotice: null,
  },
  opsBadges: null,
  serverTime: '2026-12-04T01:00:00.000Z',
};

type TestRole = 'parent' | 'teacher' | 'monitor' | 'permanentAdmin';
type RegistrationMode =
  | 'normal'
  | 'unsupported'
  | 'current'
  | 'update-error'
  | 'update-found'
  | 'waiting';
type NativeOutcome = 'accepted' | 'dismissed' | 'reject';

interface PwaStubOptions {
  userAgent?: string;
  standalone?: boolean;
  nativeOutcome?: NativeOutcome;
  registrationMode?: RegistrationMode;
  initialController?: 'none' | 'v1';
}

const ROLE_HOME: Record<TestRole, RegExp> = {
  parent: /\/parent\/home$/,
  teacher: /\/teacher\/home$/,
  monitor: /\/monitor\/home$/,
  permanentAdmin: /\/admin\/home$/,
};

const IOS_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const WECHAT_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.49 NetType/WIFI';
const SAMSUNG_UA =
  'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36';
const DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const GUIDE_DISMISSAL_KEY = 'dream_pwa_install_guide_dismissed_at';
const DAY_MS = 24 * 60 * 60 * 1000;

interface PwaTestState {
  loads: number;
  promptCalls: number;
  updateCalls: number;
  updateFoundCalls: number;
  controllerChanges: number;
  nativeOutcome: NativeOutcome;
  controller: { scriptURL: string } | null;
  registration: unknown;
  emitControllerChange: (scriptURL: string) => void;
  emitUpdateFound: () => void;
}

/**
 * The PWA plugin deliberately serves a no-op registerSW in Vite dev. Replacing
 * only that virtual module lets the real adapter run against browser stubs;
 * no service worker or backend is involved in E2E.
 */
async function installPwaStubs(page: Page, options: PwaStubOptions = {}): Promise<void> {
  await page.route(/\/@vite-plugin-pwa\/virtual:pwa-register(?:\?|$)/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/javascript; charset=utf-8',
      body: `export function registerSW(options = {}) {
  const state = globalThis.__PWA_E2E__;
  options.onRegisteredSW?.('/sw.js', state?.registration ?? undefined);
  state?.registration?.addEventListener?.('updatefound', () => options.onNeedReload?.());
  return async () => {};
}`,
    })
  );

  await page.addInitScript((config: PwaStubOptions) => {
    const loadKey = '__pwa_e2e_loads__';
    const loads = Number(window.sessionStorage.getItem(loadKey) ?? '0') + 1;
    window.sessionStorage.setItem(loadKey, String(loads));

    const state = {
      loads,
      promptCalls: 0,
      updateCalls: 0,
      updateFoundCalls: 0,
      controllerChanges: 0,
      nativeOutcome: config.nativeOutcome ?? 'dismissed',
      controller: null as { scriptURL: string } | null,
      registration: null as unknown,
      emitControllerChange: (_scriptURL: string) => undefined,
      emitUpdateFound: () => undefined,
    };
    Object.defineProperty(window, '__PWA_E2E__', { configurable: true, value: state });

    if (config.userAgent) {
      Object.defineProperty(navigator, 'userAgent', {
        configurable: true,
        get: () => config.userAgent,
      });
    }
    if (config.standalone) {
      Object.defineProperty(navigator, 'standalone', { configurable: true, get: () => true });
    }

    const swListeners = new Set<(event: Event) => void>();
    if (config.initialController === 'v1') {
      state.controller = { scriptURL: '/sw-v1.js' };
    }
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        get controller() {
          return state.controller;
        },
        addEventListener(type: string, listener: (event: Event) => void) {
          if (type === 'controllerchange') swListeners.add(listener);
        },
        removeEventListener(type: string, listener: (event: Event) => void) {
          if (type === 'controllerchange') swListeners.delete(listener);
        },
        register: async () => state.registration,
      },
    });
    state.emitControllerChange = (scriptURL: string) => {
      state.controller = { scriptURL };
      state.controllerChanges += 1;
      const event = new Event('controllerchange');
      for (const listener of [...swListeners]) listener(event);
    };

    if (config.registrationMode !== 'unsupported') {
      const registrationListeners = new Set<() => void>();
      const registration: {
        waiting: { state: string; scriptURL: string } | null;
        installing: { state: string } | null;
        update: () => Promise<void>;
        addEventListener: (type: string, listener: () => void) => void;
        removeEventListener: (type: string, listener: () => void) => void;
      } = {
        waiting:
          config.registrationMode === 'waiting'
            ? { state: 'installed', scriptURL: '/sw-waiting.js' }
            : null,
        installing: null,
        update: async () => {
          state.updateCalls += 1;
          if (config.registrationMode === 'update-error') {
            throw new Error('stubbed offline update check');
          }
          if (config.registrationMode === 'update-found') {
            state.emitUpdateFound();
          }
        },
        addEventListener(type, listener) {
          if (type === 'updatefound') registrationListeners.add(listener);
        },
        removeEventListener(type, listener) {
          if (type === 'updatefound') registrationListeners.delete(listener);
        },
      };
      state.registration = registration;
      state.emitUpdateFound = () => {
        state.updateFoundCalls += 1;
        if (!registration.installing) {
          registration.installing = { state: 'installed' };
        }
        for (const listener of [...registrationListeners]) listener();
      };
    }
  }, options);
}

async function seedSessionAndRoutes(page: Page, role: TestRole = 'parent'): Promise<void> {
  const context = buildContextForRole(role);
  await seedDreamSession(page, context);
  await setupWaveABaseRoutes(page, context, DEFAULT_BADGES);
  await page.route('**/api/auth/v1/user', (route) =>
    fulfillJson(route, 200, {
      user: {
        id: context.accountId,
        email: context.email,
        nickname: context.email.split('@')[0],
      },
    })
  );
}

async function openProfile(page: Page, role: TestRole = 'parent'): Promise<void> {
  await seedSessionAndRoutes(page, role);
  await page.goto('/profile');
  await expect(page).toHaveURL(/\/profile$/);
  await expect(installHint(page)).toBeVisible();
}

async function dispatchDeferredPrompt(page: Page, outcome?: NativeOutcome): Promise<void> {
  await page.evaluate((overrideOutcome) => {
    const state = (window as unknown as { __PWA_E2E__: PwaTestState }).__PWA_E2E__;
    const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: string }>;
    };
    let resolveChoice: (choice: { outcome: string }) => void = () => undefined;
    const userChoice = new Promise<{ outcome: string }>((resolve) => {
      resolveChoice = resolve;
    });
    event.prompt = async () => {
      state.promptCalls += 1;
      const chosen = overrideOutcome ?? state.nativeOutcome;
      if (chosen === 'reject') throw new Error('stubbed install rejection');
      resolveChoice({ outcome: chosen });
    };
    Object.defineProperty(event, 'userChoice', { value: userChoice });
    window.dispatchEvent(event);
  }, outcome);
}

async function readCounters(page: Page): Promise<{
  loads: number;
  promptCalls: number;
  updateCalls: number;
  updateFoundCalls: number;
  controllerChanges: number;
}> {
  return page.evaluate(() => {
    const state = (window as unknown as { __PWA_E2E__: PwaTestState }).__PWA_E2E__;
    return {
      loads: state.loads,
      promptCalls: state.promptCalls,
      updateCalls: state.updateCalls,
      updateFoundCalls: state.updateFoundCalls,
      controllerChanges: state.controllerChanges,
    };
  });
}

/** ProfileView's fallthrough testid currently overrides the child's own anchor. */
function installHint(page: Page) {
  return page.locator(
    '[data-testid="pwa-install-hint"], [data-testid="profile-install-hint"]'
  );
}

async function expectNoInstallSurface(page: Page): Promise<void> {
  await expect(installHint(page)).toHaveCount(0);
  await expect(page.getByTestId('pwa-install-guide')).toHaveCount(0);
}

test.describe('M0 PWA install guidance E2E stubs', () => {
  test('login page shows the test banner but no install surface', async ({ page }) => {
    await installPwaStubs(page);
    await page.goto('/login');
    await expectNoInstallSurface(page);
    await expect(page.getByTestId('test-env-banner')).toHaveText(
      '测试环境 · 数据仅用于验证'
    );
  });

  for (const role of ['parent', 'teacher', 'monitor', 'permanentAdmin'] as const) {
    test(`${role} home shows the test banner but no install surface`, async ({ page }) => {
      await installPwaStubs(page);
      await seedSessionAndRoutes(page, role);
      await page.goto('/');
      await expect(page).toHaveURL(ROLE_HOME[role]);
      await expectNoInstallSurface(page);
      await expect(page.getByTestId('test-env-banner')).toBeVisible();
    });
  }

  test('hint is suppressed for seven days, and settings still opens the guide', async ({
    page,
  }) => {
    await installPwaStubs(page);
    await openProfile(page);

    await page.getByTestId('pwa-install-hint-view').click();
    await expect(page.getByTestId('pwa-install-guide')).toBeVisible();
    await expect(installHint(page)).toHaveCount(0);

    await page.getByTestId('pwa-install-guide-ack').click();
    await page.evaluate(
      ({ key, offsetMs }) => {
        window.localStorage.setItem(key, String(Date.now() - offsetMs));
      },
      { key: GUIDE_DISMISSAL_KEY, offsetMs: 6.9 * DAY_MS }
    );
    await page.reload();
    await expect(installHint(page)).toHaveCount(0);

    await page.evaluate(
      ({ key, offsetMs }) => {
        window.localStorage.setItem(key, String(Date.now() - offsetMs));
      },
      { key: GUIDE_DISMISSAL_KEY, offsetMs: 7.1 * DAY_MS }
    );
    await page.reload();
    await expect(installHint(page)).toBeVisible();

    await page.getByTestId('pwa-install-hint-dismiss').click();
    await expect(installHint(page)).toHaveCount(0);
    const storedAt = await page.evaluate((key) => window.localStorage.getItem(key), GUIDE_DISMISSAL_KEY);
    expect(Number(storedAt)).toBeGreaterThan(Date.now() - 60_000);

    await page.reload();
    await expect(installHint(page)).toHaveCount(0);
    await page.getByTestId('pwa-install-entry').click();
    await expect(page.getByTestId('pwa-install-guide')).toBeVisible();
    await expect(page.getByTestId('pwa-install-guide-native')).toHaveCount(0);

    const staleAt = await page.evaluate(
      ({ key, offsetMs }) => {
        const value = String(Date.now() - offsetMs);
        window.localStorage.setItem(key, value);
        return value;
      },
      { key: GUIDE_DISMISSAL_KEY, offsetMs: 7.1 * DAY_MS }
    );
    await page.getByTestId('pwa-install-guide-ack').click();
    expect(await page.evaluate((key) => window.localStorage.getItem(key), GUIDE_DISMISSAL_KEY)).toBe(
      staleAt
    );
    await page.reload();
    await expect(installHint(page)).toBeVisible();
  });

  test('standalone mode hides the hint and marks the settings entry as added', async ({
    page,
  }) => {
    await installPwaStubs(page, { standalone: true });
    await seedSessionAndRoutes(page);
    await page.goto('/profile');

    await expect(installHint(page)).toHaveCount(0);
    await expect(page.getByTestId('pwa-install-entry')).toContainText('已添加到桌面');
  });

  test('native install button appears only inside the open guide and prompts once', async ({
    page,
  }) => {
    await installPwaStubs(page, { nativeOutcome: 'accepted' });
    await openProfile(page);
    await dispatchDeferredPrompt(page);

    await expect(page.getByTestId('pwa-install-guide-native')).toHaveCount(0);
    expect((await readCounters(page)).promptCalls).toBe(0);

    await page.getByTestId('pwa-install-entry').click();
    await expect(page.getByTestId('pwa-install-guide')).toBeVisible();
    await expect(page.getByTestId('pwa-install-guide-native')).toBeVisible();
    await expect(page.getByTestId('pwa-install-guide-ack')).toHaveCount(0);

    await page.getByTestId('pwa-install-guide-native').click();
    await expect
      .poll(async () => (await readCounters(page)).promptCalls)
      .toBe(1);
    await expect(page.getByText('已添加到桌面', { exact: true })).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));

    await expect(page.getByText('已添加到桌面', { exact: true }).first()).toBeVisible();
    await expect(page.getByTestId('pwa-install-guide')).toBeHidden();
    await expect(installHint(page)).toHaveCount(0);
  });

  test('native install rejection closes the guide without a success message', async ({ page }) => {
    await installPwaStubs(page, { nativeOutcome: 'dismissed' });
    await openProfile(page);
    await dispatchDeferredPrompt(page);
    await page.getByTestId('pwa-install-entry').click();
    await page.getByTestId('pwa-install-guide-native').click();

    await expect(page.getByTestId('pwa-install-guide')).toBeHidden();
    await expect(page.getByText('已添加到桌面', { exact: true })).toHaveCount(0);
    expect((await readCounters(page)).promptCalls).toBe(1);
    const suppressed = await page.evaluate((key) => window.localStorage.getItem(key), GUIDE_DISMISSAL_KEY);
    expect(Number(suppressed)).toBeGreaterThan(Date.now() - 60_000);
  });

  test('without a deferred prompt the guide shows manual steps and never prompts', async ({
    page,
  }) => {
    await installPwaStubs(page, { userAgent: DESKTOP_UA });
    await openProfile(page);
    await page.getByTestId('pwa-install-entry').click();

    await expect(page.getByTestId('pwa-install-guide')).toBeVisible();
    await expect(page.getByTestId('pwa-install-guide-native')).toHaveCount(0);
    await expect(page.getByTestId('pwa-install-guide-ack')).toBeVisible();
    await expect(page.getByTestId('pwa-install-guide-step-0')).toContainText(
      '浏览器菜单 → 安装应用'
    );
    expect((await readCounters(page)).promptCalls).toBe(0);
  });

  const manualBranches = [
    {
      name: 'iOS Safari',
      userAgent: IOS_UA,
      deferredPrompt: true,
      expected: ['分享', '添加到主屏幕'],
    },
    {
      name: 'WeChat',
      userAgent: WECHAT_UA,
      deferredPrompt: true,
      expected: ['右上角 → 在浏览器中打开', '再按浏览器提示添加到桌面'],
    },
    {
      name: 'Samsung Internet without native install',
      userAgent: SAMSUNG_UA,
      deferredPrompt: false,
      expected: ['三星浏览器菜单 → 添加到主屏幕'],
    },
  ] as const;

  for (const branch of manualBranches) {
    test(`${branch.name} shows its own manual steps`, async ({ page }) => {
      await installPwaStubs(page, { userAgent: branch.userAgent, nativeOutcome: 'accepted' });
      await openProfile(page);
      if (branch.deferredPrompt) await dispatchDeferredPrompt(page);
      await page.getByTestId('pwa-install-entry').click();

      await expect(page.getByTestId('pwa-install-guide')).toBeVisible();
      for (const [index, text] of branch.expected.entries()) {
        await expect(page.getByTestId(`pwa-install-guide-step-${index}`)).toContainText(text);
      }
      await expect(page.getByTestId('pwa-install-guide-native')).toHaveCount(0);
      await expect(page.getByTestId('pwa-install-guide-ack')).toBeVisible();
      expect((await readCounters(page)).promptCalls).toBe(0);
    });
  }

  test('Samsung Internet uses the native install button when the browser supports it', async ({
    page,
  }) => {
    await installPwaStubs(page, { userAgent: SAMSUNG_UA });
    await openProfile(page);
    await dispatchDeferredPrompt(page);
    await page.getByTestId('pwa-install-entry').click();

    await expect(page.getByTestId('pwa-install-guide-step-0')).toContainText(
      '点击安装，按设备提示完成'
    );
    await expect(page.getByTestId('pwa-install-guide-native')).toBeVisible();
  });
});

test.describe('M0 PWA update lifecycle E2E stubs', () => {
  test('first controller acquisition does not reload the page', async ({ page }) => {
    await installPwaStubs(page, { initialController: 'none' });
    await openProfile(page);

    await page.evaluate(() => {
      (window as unknown as { __PWA_E2E__: PwaTestState }).__PWA_E2E__.emitControllerChange(
        '/sw-v1.js'
      );
    });
    await page.waitForTimeout(600);

    expect((await readCounters(page)).loads).toBe(1);
  });

  test('updatefound plus repeated controllerchange reloads once after a pending write drains', async ({
    page,
  }) => {
    await installPwaStubs(page, { initialController: 'v1' });
    await openProfile(page);

    let releaseWrite: (() => Promise<void>) | undefined;
    let writeStarted: (() => void) | undefined;
    const writeWasStarted = new Promise<void>((resolve) => {
      writeStarted = resolve;
    });
    await page.route('**/api/dream/v1/me/preferences', async (route) => {
      releaseWrite = async () => {
        await fulfillJson(route, 200, { code: 'OK', data: { locale: 'en-US' } });
      };
      writeStarted?.();
    });

    await page.getByRole('button', { name: 'English' }).click();
    await writeWasStarted;

    await page.evaluate(() => {
      const state = (window as unknown as { __PWA_E2E__: PwaTestState }).__PWA_E2E__;
      state.emitUpdateFound();
      state.emitControllerChange('/sw-v2.js');
      state.emitControllerChange('/sw-v3.js');
    });

    await page.waitForTimeout(700);
    const beforeDrain = await readCounters(page);
    expect(beforeDrain.loads).toBe(1);
    expect(beforeDrain.updateFoundCalls).toBeGreaterThanOrEqual(1);
    expect(beforeDrain.controllerChanges).toBeGreaterThanOrEqual(2);

    const reloaded = page.waitForEvent('load', { timeout: 5_000 });
    expect(releaseWrite).toBeDefined();
    await releaseWrite?.();
    await reloaded;

    const stateAfterReload = await page.evaluate(() => ({
      loads: (window as unknown as { __PWA_E2E__: PwaTestState }).__PWA_E2E__.loads,
      notice: window.sessionStorage.getItem('dream_pwa_update_notice'),
    }));
    expect(stateAfterReload.loads).toBe(2);
    expect(stateAfterReload.notice).toBeNull();
  });

  const manualChecks = [
    { mode: 'update-found' as const, toast: '正在更新' },
    { mode: 'current' as const, toast: '已是最新版本' },
    { mode: 'unsupported' as const, toast: '暂时无法检查，请稍后重试' },
    { mode: 'update-error' as const, toast: '暂时无法检查，请稍后重试' },
  ];

  for (const check of manualChecks) {
    test(`manual update check maps ${check.mode} to the right user message`, async ({ page }) => {
      await installPwaStubs(page, { registrationMode: check.mode });
      await openProfile(page);
      await page.getByTestId('pwa-update-check-entry').click();

      await expect(page.getByText(check.toast, { exact: true })).toBeVisible();
      await expect(page.getByTestId('pwa-update-check-entry')).toBeEnabled();
    });
  }
});
