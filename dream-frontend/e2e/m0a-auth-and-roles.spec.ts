/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { test, expect, type Page, type Route } from '@playwright/test';

test.use({ viewport: { width: 390, height: 812 } });

type BusinessRole = 'admin' | 'monitor' | 'teacher' | 'parent';

interface MockDreamContext {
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

interface MockAuthUser {
  id: string;
  email: string;
  nickname: string;
  username: string;
  avatar: string;
  avatar_url: string;
}

interface MockAdminAccountItem {
  id: string;
  accountId: string;
  displayName: string;
  emailMasked: string;
  isPermanentPrimary: boolean;
  status: 'ACTIVE' | 'REVOKED';
  coRoles: Array<'monitor' | 'teacher' | 'parent'>;
  grantedByName: string | null;
  grantedAt: string;
  revokedByName: string | null;
  revokedAt: string | null;
}

interface SeedSessionOptions {
  accessToken?: string | null;
  refreshToken?: string | null;
  dreamContext?: MockDreamContext | null;
  userInfo?: MockAuthUser | null;
  extraLocalStorage?: Record<string, string>;
}

const MOCK_AVATAR_DATA_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#4f46e5"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="26" font-weight="700">S</text></svg>'
  );

const MOCK_SVG_CAPTCHA =
  '<svg xmlns="http://www.w3.org/2000/svg" width="112" height="48" viewBox="0 0 112 48"><rect width="112" height="48" fill="#1e293b"/><text x="18" y="31" fill="#f8fafc" font-family="monospace" font-size="22" font-weight="700">K7M2</text></svg>';

function buildMockUser(overrides: Partial<MockAuthUser> = {}): MockAuthUser {
  return {
    id: 'acc_parent001',
    email: 'parent@topee.top',
    nickname: 'Amy',
    username: 'Amy',
    avatar: MOCK_AVATAR_DATA_URI,
    avatar_url: MOCK_AVATAR_DATA_URI,
    ...overrides,
  };
}

function buildDreamContext(overrides: Partial<MockDreamContext> = {}): MockDreamContext {
  return {
    accountId: 'acc_parent001',
    emailMasked: 'pa***@topee.top',
    email: 'parent@topee.top',
    primaryRole: 'parent',
    effectiveRoles: ['parent'],
    adminAccount: null,
    monitorProfile: null,
    teacherProfile: null,
    studentProfiles: [],
    preferences: {
      locale: 'zh-CN',
      timezone: 'Asia/Shanghai',
    },
    ...overrides,
  };
}

function buildPermanentAdminContext(): MockDreamContext {
  return buildDreamContext({
    accountId: 'acc_admin001',
    emailMasked: 'sa***@topee.top',
    email: 'sarah@topee.top',
    primaryRole: 'admin',
    effectiveRoles: ['admin', 'monitor', 'parent'],
    adminAccount: {
      id: 'adm_00000001',
      displayName: 'Sarah',
      isPermanentPrimary: true,
    },
    monitorProfile: {
      id: 'mon_00000001',
      displayName: 'Sarah',
      status: 'ACTIVE',
    },
  });
}

function buildInitialAdmins(): MockAdminAccountItem[] {
  return [
    {
      id: 'adm_00000001',
      accountId: 'acc_admin001',
      displayName: 'Sarah',
      emailMasked: 'sa***@topee.top',
      isPermanentPrimary: true,
      status: 'ACTIVE',
      coRoles: ['monitor', 'parent'],
      grantedByName: null,
      grantedAt: '2026-01-01T00:00:00.000Z',
      revokedByName: null,
      revokedAt: null,
    },
    {
      id: 'adm_00000002',
      accountId: 'acc_admin002',
      displayName: 'Leo',
      emailMasked: 'le***@topee.top',
      isPermanentPrimary: false,
      status: 'ACTIVE',
      coRoles: ['monitor'],
      grantedByName: 'Sarah',
      grantedAt: '2026-02-01T00:00:00.000Z',
      revokedByName: null,
      revokedAt: null,
    },
    {
      id: 'adm_00000003',
      accountId: 'acc_admin003',
      displayName: 'FormerOps',
      emailMasked: 'fo***@topee.top',
      isPermanentPrimary: false,
      status: 'REVOKED',
      coRoles: [],
      grantedByName: 'Sarah',
      grantedAt: '2026-01-15T00:00:00.000Z',
      revokedByName: 'Sarah',
      revokedAt: '2026-03-01T00:00:00.000Z',
    },
  ];
}

async function fulfillJson(route: Route, payload: unknown, status = 200): Promise<void> {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(payload),
  });
}

async function seedLocaleOnly(page: Page, locale: 'zh-CN' | 'en-US' = 'zh-CN'): Promise<void> {
  await page.addInitScript((targetLocale) => {
    if (!sessionStorage.getItem('__e2e_locale_seeded')) {
      sessionStorage.setItem('__e2e_locale_seeded', '1');
      localStorage.setItem('dream_locale', targetLocale);
    }
  }, locale);
}

async function seedSession(page: Page, options: SeedSessionOptions = {}): Promise<void> {
  const accessToken =
    options.accessToken === undefined ? 'mock-e2e-access-token' : options.accessToken;
  const refreshToken =
    options.refreshToken === undefined ? 'mock-e2e-refresh-token' : options.refreshToken;
  const dreamContext =
    options.dreamContext === undefined ? buildDreamContext() : options.dreamContext;
  const userInfo =
    options.userInfo === undefined
      ? buildMockUser({
          id: dreamContext?.accountId || 'acc_parent001',
          email: dreamContext?.email || 'parent@topee.top',
          nickname: dreamContext?.adminAccount?.displayName || 'Amy',
          username: dreamContext?.adminAccount?.displayName || 'Amy',
        })
      : options.userInfo;

  await page.addInitScript(
    ({ token, refresh, context, user, extras }) => {
      if (sessionStorage.getItem('__e2e_session_seeded')) {
        return;
      }
      sessionStorage.setItem('__e2e_session_seeded', '1');
      localStorage.setItem('dream_locale', 'zh-CN');
      if (token) {
        localStorage.setItem('access_token', token);
      } else {
        localStorage.removeItem('access_token');
      }
      if (refresh) {
        localStorage.setItem('refresh_token', refresh);
      } else {
        localStorage.removeItem('refresh_token');
      }
      if (context) {
        localStorage.setItem('dream_context', JSON.stringify(context));
      } else {
        localStorage.removeItem('dream_context');
      }
      if (user) {
        localStorage.setItem('user_info', JSON.stringify(user));
      } else {
        localStorage.removeItem('user_info');
      }
      if (extras) {
        for (const [k, v] of Object.entries(extras)) {
          localStorage.setItem(k, v);
        }
      }
    },
    {
      token: accessToken,
      refresh: refreshToken,
      context: dreamContext,
      user: userInfo,
      extras: options.extraLocalStorage ?? null,
    }
  );
}

async function mockBaselineRoutes(
  page: Page,
  context: MockDreamContext = buildDreamContext(),
  user: MockAuthUser = buildMockUser({ id: context.accountId, email: context.email })
): Promise<void> {
  await page.route('**/api/auth/v1/config', (route) =>
    fulfillJson(route, { 'global.allow_register': 'false' })
  );
  await page.route('**/api/auth/v1/user', (route) => fulfillJson(route, { user }));
  await page.route('**/api/dream/v1/me/context', (route) =>
    fulfillJson(route, { code: 'OK', data: context })
  );
  await page.route('**/api/dream/v1/parent/student-profiles', (route) =>
    fulfillJson(route, { code: 'OK', data: [], meta: { total: 0, limit: 10 } })
  );
  await page.route('**/api/dream/v1/me/home-badges*', (route) =>
    fulfillJson(route, {
      code: 'OK',
      data: {
        notificationBell: { unreadTotal: 0 },
        homeNotices: {},
        opsBadges: null,
        serverTime: '2026-12-01T00:00:00.000Z',
      },
    })
  );
  await page.route('**/api/dream/v1/me/teaching-cycle*', (route) =>
    fulfillJson(route, {
      code: 'OK',
      data: {
        timezone: 'Asia/Shanghai',
        currentCycle: { startDate: '2026-11-30', endDate: '2026-12-27', weekIndex: 1 },
        nextCycle: { startDate: '2026-12-28', endDate: '2027-01-24' },
      },
    })
  );
  await page.route('**/api/notification/v1/**', (route) => {
    const url = route.request().url();
    if (url.includes('/events')) {
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        body: 'event: ping\ndata: {}\n\n',
      });
    }
    return fulfillJson(route, { code: 'OK', data: { ticket: '' } });
  });
}

test.describe('1. Login Security & Error Guidance (AC-M0A-01, AC-M0A-05, AC-M0A-08)', () => {
  test('renders only Email + Password login without phone or SMS options (AC-M0A-01)', async ({
    page,
  }) => {
    await seedLocaleOnly(page);
    await page.route('**/api/auth/v1/config', (route) =>
      fulfillJson(route, { 'global.allow_register': 'true' })
    );

    await page.goto('/login');

    await expect(page.getByRole('heading', { name: '欢迎登录' })).toBeVisible();
    await expect(page.getByPlaceholder('请输入常用电子邮箱')).toBeVisible();
    await expect(page.getByPlaceholder('请输入登录密码')).toBeVisible();
    await expect(page.getByRole('button', { name: '立即登录' })).toBeVisible();

    await expect(page.getByPlaceholder(/手机|短信|phone|sms/i)).toHaveCount(0);
    await expect(page.getByText(/手机登录|短信登录|验证码登录/)).toHaveCount(0);
  });

  test('CAPTCHA_REQUIRED dynamically displays captcha input & SVG image and signs in on valid retry (AC-M0A-05)', async ({
    page,
  }) => {
    await seedLocaleOnly(page);
    const parentCtx = buildDreamContext();
    const parentUser = buildMockUser();

    await page.route('**/api/auth/v1/config', (route) =>
      fulfillJson(route, { 'global.allow_register': 'true' })
    );
    await page.route('**/api/auth/v1/captcha', (route) =>
      fulfillJson(route, { id: 'cap_login_001', data: MOCK_SVG_CAPTCHA })
    );

    let loginAttempts = 0;
    await page.route('**/api/auth/v1/token*', async (route) => {
      loginAttempts += 1;
      const body = route.request().postDataJSON() as {
        email?: string;
        password?: string;
        captchaId?: string;
        captchaText?: string;
      };
      if (loginAttempts === 1) {
        await fulfillJson(
          route,
          { code: 'CAPTCHA_REQUIRED', message: 'Graphic captcha required' },
          400
        );
        return;
      }
      expect(body.captchaId).toBe('cap_login_001');
      expect(body.captchaText).toBe('K7M2');
      await fulfillJson(route, {
        access_token: 'login-access-token',
        refresh_token: 'login-refresh-token',
        user: parentUser,
      });
    });

    await page.route('**/api/dream/v1/me/context', (route) =>
      fulfillJson(route, { code: 'OK', data: parentCtx })
    );
    await page.route('**/api/dream/v1/parent/student-profiles', (route) =>
      fulfillJson(route, { code: 'OK', data: [], meta: { total: 0, limit: 10 } })
    );
    await page.route('**/api/notification/v1/ticket', (route) =>
      fulfillJson(route, { code: 'OK', data: { ticket: '' } })
    );

    await page.goto('/login');
    await expect(page.getByPlaceholder('输入图形验证码')).toHaveCount(0);

    await page.getByPlaceholder('请输入常用电子邮箱').fill('parent@topee.top');
    await page.getByPlaceholder('请输入登录密码').fill('WrongPass@1');
    await page.getByRole('button', { name: '立即登录' }).click();

    const captchaInput = page.getByPlaceholder('输入图形验证码');
    await expect(captchaInput).toBeVisible();
    const captchaRefreshBtn = page.getByRole('button', { name: '点击刷新' });
    await expect(captchaRefreshBtn).toBeVisible();
    await expect(captchaRefreshBtn.locator('svg')).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('触发安全校验，请输入图形验证码后重试');

    await captchaInput.fill('K7M2');
    await page.getByPlaceholder('请输入登录密码').fill('CorrectPass@2026');
    await page.getByRole('button', { name: '立即登录' }).click();

    await expect(page).toHaveURL(/\/$/);
  });

  test('ACCOUNT_LOCKED displays locked guidance banner with 24h duration and 找回密码 link (AC-M0A-08)', async ({
    page,
  }) => {
    await seedLocaleOnly(page);
    await page.route('**/api/auth/v1/config', (route) =>
      fulfillJson(route, { 'global.allow_register': 'false' })
    );
    await page.route('**/api/auth/v1/token*', (route) =>
      fulfillJson(route, { code: 'ACCOUNT_LOCKED', message: 'Account locked' }, 403)
    );

    await page.goto('/login');
    await page.getByPlaceholder('请输入常用电子邮箱').fill('locked@topee.top');
    await page.getByPlaceholder('请输入登录密码').fill('Pass@1234');
    await page.getByRole('button', { name: '立即登录' }).click();

    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('连续登录失败次数过多，账号已被临时锁定');
    await expect(alert).toContainText('24 小时');
    const forgotLink = alert.getByRole('link', { name: '找回密码' });
    await expect(forgotLink).toBeVisible();
    await expect(forgotLink).toHaveAttribute('href', '/forgot-password');
  });

  test('ACCOUNT_BANNED displays banned guidance banner (AC-M0A-08)', async ({ page }) => {
    await seedLocaleOnly(page);
    await page.route('**/api/auth/v1/config', (route) =>
      fulfillJson(route, { 'global.allow_register': 'false' })
    );
    await page.route('**/api/auth/v1/token*', (route) =>
      fulfillJson(route, { code: 'ACCOUNT_BANNED', message: 'Account banned' }, 403)
    );

    await page.goto('/login');
    await page.getByPlaceholder('请输入常用电子邮箱').fill('banned@topee.top');
    await page.getByPlaceholder('请输入登录密码').fill('Pass@1234');
    await page.getByRole('button', { name: '立即登录' }).click();

    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('账号已被封禁');
    await expect(alert).toContainText('账号处于封禁状态，请联系负责班长或平台管理员处理。');
  });

  test('ACCOUNT_NOT_CONFIRMED displays activation guidance and 重发激活验证 enters 60s cooldown (AC-M0A-08)', async ({
    page,
  }) => {
    await seedLocaleOnly(page);
    let sendCodePayload: Record<string, unknown> | null = null;

    await page.route('**/api/auth/v1/config', (route) =>
      fulfillJson(route, { 'global.allow_register': 'false' })
    );
    await page.route('**/api/auth/v1/token*', (route) =>
      fulfillJson(route, { code: 'ACCOUNT_NOT_CONFIRMED', message: 'Account not confirmed' }, 403)
    );
    await page.route('**/api/auth/v1/send-code', async (route) => {
      sendCodePayload = route.request().postDataJSON() as Record<string, unknown>;
      await fulfillJson(route, { code: 'OK' });
    });

    await page.goto('/login');
    await page.getByPlaceholder('请输入常用电子邮箱').fill('unconfirmed@topee.top');
    await page.getByPlaceholder('请输入登录密码').fill('Pass@1234');
    await page.getByRole('button', { name: '立即登录' }).click();

    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('账号尚未激活');
    await expect(alert).toContainText('该账号尚未完成邮箱激活验证');

    const resendBtn = alert.getByRole('button', { name: '重发激活验证' });
    await expect(resendBtn).toBeVisible();
    await resendBtn.click();

    await expect(alert.getByRole('button', { name: /重发激活验证 \(\d+s\)/ })).toBeDisabled();
    expect(sendCodePayload).toEqual({
      receiver: 'unconfirmed@topee.top',
      channel: 'email',
      scenario: 'signup',
    });
  });
});

test.describe('2. Registration Disabled & Forgot Password 2-Step Flow (AC-M0A-02, AC-M0A-10)', () => {
  test('Register page shows disabled notice and disables submit when global.allow_register is false (AC-M0A-02)', async ({
    page,
  }) => {
    await seedLocaleOnly(page);
    await page.route('**/api/auth/v1/config', (route) =>
      fulfillJson(route, { 'global.allow_register': 'false' })
    );
    await page.route('**/api/auth/v1/policies/*', (route) =>
      fulfillJson(route, {
        title: 'User Agreement',
        content: 'Agreement terms',
        version: 1,
        effectiveDate: '2026-01-01',
      })
    );

    await page.goto('/register');

    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('注册通道已关闭');
    await expect(alert).toContainText('平台暂未开放自助注册');

    await expect(page.getByRole('button', { name: '确认注册' })).toBeDisabled();
    await expect(page.getByRole('button', { name: '获取验证码' })).toBeDisabled();
  });

  test('Forgot Password 2-step flow locks email, validates password rules, resets password and redirects to /login (AC-M0A-10)', async ({
    page,
  }) => {
    await seedLocaleOnly(page);
    let sendCodePayload: Record<string, unknown> | null = null;
    let resetPayload: Record<string, unknown> | null = null;

    await page.route('**/api/auth/v1/config', (route) =>
      fulfillJson(route, { 'global.allow_register': 'false' })
    );
    await page.route('**/api/auth/v1/captcha', (route) =>
      fulfillJson(route, { id: 'cap_fp_001', data: MOCK_SVG_CAPTCHA })
    );
    await page.route('**/api/auth/v1/send-code', async (route) => {
      sendCodePayload = route.request().postDataJSON() as Record<string, unknown>;
      await fulfillJson(route, { code: 'OK' });
    });
    await page.route('**/api/auth/v1/reset-password', async (route) => {
      resetPayload = route.request().postDataJSON() as Record<string, unknown>;
      await fulfillJson(route, { code: 'OK' });
    });

    await page.goto('/forgot-password');
    await expect(page.getByText('第 1 步：验证注册邮箱与图形验证码')).toBeVisible();
    await expect(page.getByRole('button', { name: '点击刷新' }).locator('svg')).toBeVisible();

    await page.getByPlaceholder('请输入常用电子邮箱').fill('parent@topee.top');
    await page.getByPlaceholder('输入图形验证码').fill('K7M2');
    await page.getByRole('button', { name: '发送重置验证码' }).click();

    await expect(page.getByText('第 2 步：输入邮箱验证码并设置新密码')).toBeVisible();
    expect(sendCodePayload).toEqual({
      receiver: 'parent@topee.top',
      channel: 'email',
      scenario: 'forgot_password',
      captchaId: 'cap_fp_001',
      captchaText: 'K7M2',
    });

    const lockedEmail = page.locator('input[type="email"][readonly]');
    await expect(lockedEmail).toHaveValue('parent@topee.top');
    await expect(lockedEmail).not.toBeEditable();

    await page.getByPlaceholder('输入 6 位邮箱验证码').fill('654321');
    await page.getByPlaceholder('请设置符合安全规范的新密码').fill('StrongPass#2026');

    await expect(page.getByText('✓ 至少 8 个字符')).toBeVisible();
    await expect(page.getByText('✓ 包含大写字母 (A-Z)')).toBeVisible();
    await expect(page.getByText('✓ 包含小写字母 (a-z)')).toBeVisible();
    await expect(page.getByText('✓ 包含数字 (0-9)')).toBeVisible();
    await expect(page.getByText('✓ 包含特殊字符 (如 !#$%&*)')).toBeVisible();

    await page.getByPlaceholder('请再次输入新密码').fill('StrongPass#2026');
    await page.getByRole('button', { name: '确认重置密码' }).click();

    await expect(page).toHaveURL(/\/login$/);
    expect(resetPayload).toEqual({
      email: 'parent@topee.top',
      code: '654321',
      newPassword: 'StrongPass#2026',
    });
  });
});

test.describe('3. Router Guard Isolation & Concurrent 401 Refresh (AC-M0A-07, AC-M0A-14, AC-M0A-16)', () => {
  const protectedRoutes = ['/profile', '/admin/admins', '/account/security'] as const;

  for (const targetRoute of protectedRoutes) {
    test(`unauthenticated access to ${targetRoute} redirects to /login?redirect=...`, async ({
      page,
    }) => {
      await seedSession(page, {
        accessToken: null,
        refreshToken: null,
        dreamContext: null,
        userInfo: null,
      });
      await page.route('**/api/auth/v1/config', (route) =>
        fulfillJson(route, { 'global.allow_register': 'false' })
      );

      await page.goto(targetRoute);
      await expect(page).toHaveURL(
        (url) => url.pathname === '/login' && url.searchParams.get('redirect') === targetRoute
      );
    });
  }

  const nonAdminRoles: Array<'parent' | 'monitor' | 'teacher'> = [
    'parent',
    'monitor',
    'teacher',
  ];

  for (const role of nonAdminRoles) {
    test(`non-admin role (${role}) visiting /admin/admins is redirected away to / (AC-M0A-16)`, async ({
      page,
    }) => {
      const ctx = buildDreamContext({
        primaryRole: role,
        effectiveRoles: [role],
        adminAccount: null,
        monitorProfile:
          role === 'monitor'
            ? { id: 'mon_001', displayName: 'MonitorUser', status: 'ACTIVE' }
            : null,
        teacherProfile:
          role === 'teacher'
            ? { id: 'tea_001', displayName: 'TeacherUser', status: 'ACTIVE' }
            : null,
      });
      await seedSession(page, { dreamContext: ctx });
      await mockBaselineRoutes(page, ctx);

      await page.goto('/admin/admins');
      await expect(page).toHaveURL(new RegExp(`/${role}/home$`));
    });
  }

  test('concurrent 401 responses trigger ONLY 1 refresh-token call and succeed without redirecting to /login (AC-M0A-07)', async ({
    page,
  }) => {
    const parentCtx = buildDreamContext();
    const parentUser = buildMockUser();

    // Omit dream_context so router guard calls GET /api/dream/v1/me/context concurrently
    // with App.vue calling POST /api/notification/v1/ticket on startup.
    await seedSession(page, {
      accessToken: 'expired-access-token',
      refreshToken: 'valid-refresh-token',
      dreamContext: null,
      userInfo: parentUser,
    });

    let refreshCallCount = 0;
    await page.route('**/api/auth/v1/token*', async (route) => {
      refreshCallCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 60));
      await fulfillJson(route, {
        access_token: 'refreshed-access-token',
        refresh_token: 'refreshed-refresh-token',
      });
    });

    const isFreshToken = (route: Route): boolean =>
      route.request().headers()['authorization'] === 'Bearer refreshed-access-token';

    await page.route('**/api/dream/v1/me/context', async (route) => {
      if (!isFreshToken(route)) {
        await fulfillJson(route, { code: 'UNAUTHORIZED', message: 'Access token expired' }, 401);
        return;
      }
      await fulfillJson(route, { code: 'OK', data: parentCtx });
    });

    await page.route('**/api/notification/v1/ticket', async (route) => {
      if (!isFreshToken(route)) {
        await fulfillJson(route, { code: 'UNAUTHORIZED', message: 'Access token expired' }, 401);
        return;
      }
      await fulfillJson(route, { code: 'OK', data: { ticket: '' } });
    });

    await page.route('**/api/auth/v1/user', async (route) => {
      if (!isFreshToken(route)) {
        await fulfillJson(route, { code: 'UNAUTHORIZED', message: 'Access token expired' }, 401);
        return;
      }
      await fulfillJson(route, { user: parentUser });
    });

    await page.route('**/api/dream/v1/parent/student-profiles', async (route) => {
      if (!isFreshToken(route)) {
        await fulfillJson(route, { code: 'UNAUTHORIZED', message: 'Access token expired' }, 401);
        return;
      }
      await fulfillJson(route, { code: 'OK', data: [], meta: { total: 0, limit: 10 } });
    });

    await page.goto('/profile');

    await expect(page).toHaveURL(/\/profile$/);
    await expect(page.getByText('自家孩子')).toBeVisible();
    expect(refreshCallCount).toBe(1);

    const storedToken = await page.evaluate(() => localStorage.getItem('access_token'));
    expect(storedToken).toBe('refreshed-access-token');
  });
});

test.describe('4. Profile Cache Isolation, Logout, Change Password, Change Email & Deactivate (AC-M0A-09, AC-M0A-10, AC-M0A-12, AC-M0A-13)', () => {
  test('Profile clear cache preserves auth tokens while logout clears session and preserves dream_locale (AC-M0A-12)', async ({
    page,
  }) => {
    const parentCtx = buildDreamContext();
    await seedSession(page, {
      dreamContext: parentCtx,
      extraLocalStorage: {
        'dream_l3_acc_parent001::parent::schedule': JSON.stringify({
          data: { cached: true },
          cachedAt: 1700000000000,
        }),
      },
    });
    await mockBaselineRoutes(page, parentCtx);
    await page.route('**/api/auth/v1/logout', (route) => fulfillJson(route, { code: 'OK' }));

    await page.goto('/profile');

    await page.getByRole('button', { name: /检查更新与清理缓存/ }).click();
    await expect(page.getByText('本地业务缓存已清理（登录状态已保留）')).toBeVisible();

    const afterClear = await page.evaluate(() => ({
      accessToken: localStorage.getItem('access_token'),
      dreamContext: localStorage.getItem('dream_context'),
      dreamLocale: localStorage.getItem('dream_locale'),
      l3Cache: localStorage.getItem('dream_l3_acc_parent001::parent::schedule'),
    }));
    expect(afterClear.accessToken).toBe('mock-e2e-access-token');
    expect(afterClear.dreamContext).not.toBeNull();
    expect(afterClear.dreamLocale).toBe('zh-CN');
    expect(afterClear.l3Cache).toBeNull();

    await page.getByTestId('profile-signout-btn').click();
    await page.getByTestId('profile-signout-confirm-btn').click();
    await expect(page).toHaveURL(/\/login$/);

    const afterLogout = await page.evaluate(() => ({
      accessToken: localStorage.getItem('access_token'),
      refreshToken: localStorage.getItem('refresh_token'),
      dreamContext: localStorage.getItem('dream_context'),
      dreamLocale: localStorage.getItem('dream_locale'),
    }));
    expect(afterLogout.accessToken).toBeNull();
    expect(afterLogout.refreshToken).toBeNull();
    expect(afterLogout.dreamContext).toBeNull();
    expect(afterLogout.dreamLocale).toBe('zh-CN');
  });

  test('Change Password catches mismatched passwords and redirects to /login on valid update (AC-M0A-10)', async ({
    page,
  }) => {
    const parentCtx = buildDreamContext();
    await seedSession(page, { dreamContext: parentCtx });
    await mockBaselineRoutes(page, parentCtx);

    let updatePayload: Record<string, unknown> | null = null;
    await page.route('**/api/auth/v1/user', async (route) => {
      if (route.request().method() === 'PUT') {
        updatePayload = route.request().postDataJSON() as Record<string, unknown>;
        await fulfillJson(route, { user: buildMockUser() });
        return;
      }
      await fulfillJson(route, { user: buildMockUser() });
    });
    await page.route('**/api/auth/v1/logout', (route) => fulfillJson(route, { code: 'OK' }));

    await page.goto('/account/change-password');

    await page.getByPlaceholder('请输入当前登录密码').fill('OldPass@123');
    await page.getByPlaceholder('请设置符合安全规范的新密码').fill('NewPass@456');
    await page.getByPlaceholder('请再次输入新密码').fill('Different@456');

    await expect(page.getByText('两次输入的密码不一致')).toBeVisible();
    await expect(page.getByRole('button', { name: '确认保存' })).toBeDisabled();
    expect(updatePayload).toBeNull();

    await page.getByPlaceholder('请再次输入新密码').fill('NewPass@456');
    await page.getByRole('button', { name: '确认保存' }).click();

    await expect(page).toHaveURL(/\/login$/);
    expect(updatePayload).toEqual({
      oldPassword: 'OldPass@123',
      newPassword: 'NewPass@456',
    });

    const tokenAfter = await page.evaluate(() => localStorage.getItem('access_token'));
    expect(tokenAfter).toBeNull();
  });

  test('Change Email 2-step flow handles SECURITY_TOKEN_INVALID fallback to Step 1 and succeeds on retry (AC-M0A-09)', async ({
    page,
  }) => {
    const parentCtx = buildDreamContext();
    await seedSession(page, { dreamContext: parentCtx });
    await mockBaselineRoutes(page, parentCtx);

    const sentScenarios: string[] = [];
    await page.route('**/api/auth/v1/send-code', async (route) => {
      const body = route.request().postDataJSON() as { scenario: string };
      sentScenarios.push(body.scenario);
      await fulfillJson(route, { code: 'OK' });
    });

    let verifyCount = 0;
    await page.route('**/api/auth/v1/user/verify-current-email', async (route) => {
      verifyCount += 1;
      await fulfillJson(route, {
        securityToken: verifyCount === 1 ? 'sec_expired_token' : 'sec_valid_token',
      });
    });

    let changeEmailAttempt = 0;
    let finalChangeEmailPayload: Record<string, unknown> | null = null;
    await page.route('**/api/auth/v1/user/change-email', async (route) => {
      changeEmailAttempt += 1;
      const body = route.request().postDataJSON() as Record<string, unknown>;
      if (changeEmailAttempt === 1) {
        await fulfillJson(
          route,
          { code: 'SECURITY_TOKEN_INVALID', message: 'Security token invalid' },
          400
        );
        return;
      }
      finalChangeEmailPayload = body;
      await fulfillJson(route, { code: 'OK' });
    });

    await page.goto('/account/change-email');
    await expect(page.getByText(/第 1 步：我们将向当前绑定邮箱/)).toBeVisible();

    await page.getByRole('button', { name: '发送验证码' }).click();
    await page.getByPlaceholder('原邮箱验证码').fill('111222');
    await page.getByRole('button', { name: '确认' }).click();

    await expect(page.getByText('第 2 步：输入新邮箱并完成验证码校验。')).toBeVisible();
    await page.getByPlaceholder('请输入新邮箱地址').fill('newparent@topee.top');
    await page.getByRole('button', { name: '发送验证码' }).click();
    await page.getByPlaceholder('新邮箱验证码').fill('333444');
    await page.getByRole('button', { name: '确认保存' }).click();

    await expect(page.getByText('安全验证已过期，请重新验证当前邮箱')).toBeVisible();
    await expect(page.getByText(/第 1 步：我们将向当前绑定邮箱/)).toBeVisible();

    await page.getByPlaceholder('原邮箱验证码').fill('555666');
    await page.getByRole('button', { name: '确认' }).click();

    await expect(page.getByText('第 2 步：输入新邮箱并完成验证码校验。')).toBeVisible();
    await page.getByPlaceholder('请输入新邮箱地址').fill('newparent@topee.top');
    await page.getByPlaceholder('新邮箱验证码').fill('777888');
    await page.getByRole('button', { name: '确认保存' }).click();

    await expect(page).toHaveURL(/\/profile$/);
    expect(sentScenarios).toEqual(['change_email_verify_old', 'change_email_verify_new']);
    expect(finalChangeEmailPayload).toEqual({
      newEmail: 'newparent@topee.top',
      code: '777888',
      securityToken: 'sec_valid_token',
    });
  });

  test('Account Security hides deactivate form for Permanent Primary Admin (AC-M0A-13)', async ({
    page,
  }) => {
    const masterCtx = buildPermanentAdminContext();
    await seedSession(page, { dreamContext: masterCtx });
    await mockBaselineRoutes(page, masterCtx);

    await page.goto('/account/security');

    await expect(
      page.getByText('您是平台唯一永久主管理员，受系统最高安全保护，不可在此自助注销。')
    ).toBeVisible();
    await expect(page.getByPlaceholder('请输入当前完整登录邮箱')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '确认永久注销账号' })).toHaveCount(0);
  });

  test('Account Security shows DEACTIVATE_BLOCKED_ACTIVE_STUDENTS error and redirects to /login on valid deactivation (AC-M0A-13)', async ({
    page,
  }) => {
    const parentCtx = buildDreamContext();
    await seedSession(page, { dreamContext: parentCtx });
    await mockBaselineRoutes(page, parentCtx);

    let deactivateCall = 0;
    let lastPayload: Record<string, unknown> | null = null;
    await page.route('**/api/dream/v1/me/deactivate', async (route) => {
      deactivateCall += 1;
      lastPayload = route.request().postDataJSON() as Record<string, unknown>;
      if (deactivateCall === 1) {
        await fulfillJson(
          route,
          { code: 'DEACTIVATE_BLOCKED_ACTIVE_STUDENTS', message: 'Active students exist' },
          409
        );
        return;
      }
      await fulfillJson(route, { code: 'OK', data: { deactivated: true } });
    });

    await page.goto('/account/security');

    await page.getByPlaceholder('请输入当前完整登录邮箱').fill('parent@topee.top');
    await page.getByRole('button', { name: '确认永久注销账号' }).click();

    await expect(
      page.getByText('您名下仍有在读学员档案，请先完成退课或清退后再注销账号')
    ).toBeVisible();
    await expect(page).toHaveURL(/\/account\/security$/);

    await page.getByRole('button', { name: '确认永久注销账号' }).click();

    await expect(page).toHaveURL(/\/login$/);
    expect(lastPayload).toEqual({ confirmEmail: 'parent@topee.top' });

    const cleared = await page.evaluate(() => ({
      accessToken: localStorage.getItem('access_token'),
      dreamContext: localStorage.getItem('dream_context'),
    }));
    expect(cleared.accessToken).toBeNull();
    expect(cleared.dreamContext).toBeNull();
  });
});

test.describe('5. Admin Governance /admin/admins (AC-M0A-16, AC-M0A-17, AC-M0A-18, AC-M0A-19, AC-M0A-20)', () => {
  test('Permanent Primary Admin sees write buttons, no revoke on self, zero audit logs, and toggles emergency info overlay', async ({
    page,
  }) => {
    const masterCtx = buildPermanentAdminContext();
    const admins = buildInitialAdmins();
    await seedSession(page, { dreamContext: masterCtx });
    await mockBaselineRoutes(page, masterCtx);
    await page.route('**/api/dream/v1/admin/admins', (route) =>
      fulfillJson(route, { code: 'OK', data: { canManage: true, items: admins } })
    );

    await page.goto('/admin/admins');

    await expect(page.getByRole('button', { name: '增设普通管理员' })).toBeVisible();
    await expect(page.getByText(/审计日志|操作日志|Audit Log/i)).toHaveCount(0);

    const primaryCard = page.locator('article').filter({ hasText: '永久主管理员 · 受保护' });
    await expect(primaryCard).toBeVisible();
    await expect(primaryCard.getByText('Sarah', { exact: true })).toBeVisible();
    await expect(primaryCard.getByRole('button', { name: '改名' })).toHaveCount(0);
    await expect(primaryCard.getByRole('button', { name: '撤销' })).toHaveCount(0);

    const ordinaryCard = page.locator('article').filter({ hasText: 'le***@topee.top' });
    await expect(ordinaryCard.getByRole('button', { name: '改名' })).toBeVisible();
    await expect(ordinaryCard.getByRole('button', { name: '撤销' })).toBeVisible();

    const emergencyBtn = page.getByRole('button', { name: '主管理员保护与失联应急机制说明' });
    await expect(page.getByText(/全平台有且仅有唯一一名永久主管理员/)).toHaveCount(0);
    await emergencyBtn.click();
    await expect(page.getByText(/全平台有且仅有唯一一名永久主管理员/)).toBeVisible();
    await emergencyBtn.click();
    await expect(page.getByText(/全平台有且仅有唯一一名永久主管理员/)).toHaveCount(0);
  });

  test('Permanent Primary Admin lookup, grant, rename, revoke and filter pills update roster state', async ({
    page,
  }) => {
    const masterCtx = buildPermanentAdminContext();
    const roster = buildInitialAdmins();
    await seedSession(page, { dreamContext: masterCtx });
    await mockBaselineRoutes(page, masterCtx);

    await page.route('**/api/dream/v1/admin/admins', async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as {
          email: string;
          displayName: string;
          confirmText: string;
        };
        const created: MockAdminAccountItem = {
          id: 'adm_00000004',
          accountId: 'acc_admin004',
          displayName: body.displayName,
          emailMasked: 'ne***@topee.top',
          isPermanentPrimary: false,
          status: 'ACTIVE',
          coRoles: ['teacher'],
          grantedByName: 'Sarah',
          grantedAt: '2026-04-01T00:00:00.000Z',
          revokedByName: null,
          revokedAt: null,
        };
        roster.splice(2, 0, created);
        await fulfillJson(route, { code: 'OK', data: created }, 201);
        return;
      }
      await fulfillJson(route, { code: 'OK', data: { canManage: true, items: roster } });
    });

    await page.route('**/api/dream/v1/admin/admins/*', async (route) => {
      if (route.request().method() === 'PATCH') {
        const id = route.request().url().split('/').pop() || '';
        const body = route.request().postDataJSON() as { displayName: string };
        const target = roster.find((item) => item.id === id);
        if (target) {
          target.displayName = body.displayName;
        }
        await fulfillJson(route, { code: 'OK', data: target });
        return;
      }
      await route.fallback();
    });

    await page.route('**/api/dream/v1/admin/admins/*/revoke', async (route) => {
      const id = route.request().url().split('/').slice(-2)[0];
      const target = roster.find((item) => item.id === id);
      if (target) {
        target.status = 'REVOKED';
        target.revokedByName = 'Sarah';
        target.revokedAt = '2026-04-02T00:00:00.000Z';
      }
      await fulfillJson(route, { code: 'OK', data: target });
    });

    await page.route('**/api/dream/v1/admin/admins/lookup', async (route) => {
      const body = route.request().postDataJSON() as { email: string };
      expect(body.email).toBe('newops@topee.top');
      await fulfillJson(route, {
        code: 'OK',
        data: {
          accountId: 'acc_admin004',
          emailMasked: 'ne***@topee.top',
          accountStatus: 'ACTIVE',
          isEligibleToGrant: true,
          currentAdminStatus: 'NONE',
          currentAdminId: null,
          currentDisplayName: null,
          coRoles: ['teacher'],
        },
      });
    });

    await page.goto('/admin/admins');

    // 1. Lookup & Grant
    await page.getByRole('button', { name: '增设普通管理员' }).click();
    await page.getByPlaceholder('请输入待授权用户的完整电子邮箱').fill('newops@topee.top');
    await page.getByRole('button', { name: '精准查验账号' }).click();
    await expect(page.getByText('账号正常生效，可设为普通管理员')).toBeVisible();

    await page
      .getByPlaceholder('请输入 1-50 字内部识别名称')
      .filter({ visible: true })
      .fill('NewOps');
    await page
      .locator('label', { hasText: '请输入对方邮箱或显示名称确认授权' })
      .locator('..')
      .getByRole('textbox')
      .fill('NewOps');
    await page.getByRole('button', { name: '确认授予普通管理员' }).click();
    await expect(page.getByRole('button', { name: '确认授予普通管理员' })).toBeHidden();

    const grantedCard = page.locator('article').filter({ hasText: 'NewOps' });
    await expect(grantedCard).toBeVisible();

    // 2. Rename
    await grantedCard.getByRole('button', { name: '改名' }).click();
    await page
      .getByPlaceholder('请输入 1-50 字内部识别名称')
      .filter({ visible: true })
      .fill('NewOpsRenamed');
    await page.getByRole('button', { name: '确认保存' }).click();

    const renamedCard = page.locator('article').filter({ hasText: 'NewOpsRenamed' });
    await expect(renamedCard).toBeVisible();

    // 3. Revoke
    await renamedCard.getByRole('button', { name: '撤销' }).click();
    await page
      .locator('label', { hasText: '请输入对方显示名称' })
      .locator('..')
      .getByRole('textbox')
      .fill('NewOpsRenamed');
    await page.getByRole('button', { name: '确认撤销管理员权限' }).click();

    await expect(renamedCard.getByText('已撤销', { exact: true })).toBeVisible();

    // 4. Filter Pills
    const primaryCard = page.locator('article').filter({ hasText: 'sa***@topee.top' });
    const leoCard = page.locator('article').filter({ hasText: 'le***@topee.top' });
    const formerCard = page.locator('article').filter({ hasText: 'fo***@topee.top' });

    await page.getByRole('tab', { name: '在任' }).click();
    await expect(primaryCard).toBeVisible();
    await expect(leoCard).toBeVisible();
    await expect(renamedCard).toHaveCount(0);

    await page.getByRole('tab', { name: '已撤销' }).click();
    await expect(renamedCard).toBeVisible();
    await expect(formerCard).toBeVisible();
    await expect(primaryCard).toHaveCount(0);

    await page.getByRole('tab', { name: '全部' }).click();
    await expect(primaryCard).toBeVisible();
    await expect(renamedCard).toBeVisible();
  });

  test('Ordinary Admin sees read-only banner and zero write buttons (AC-M0A-16)', async ({
    page,
  }) => {
    const ordinaryAdminCtx = buildDreamContext({
      accountId: 'acc_admin002',
      emailMasked: 'le***@topee.top',
      email: 'leo@topee.top',
      primaryRole: 'admin',
      effectiveRoles: ['admin', 'monitor'],
      adminAccount: {
        id: 'adm_00000002',
        displayName: 'Leo',
        isPermanentPrimary: false,
      },
      monitorProfile: {
        id: 'mon_00000002',
        displayName: 'Leo',
        status: 'ACTIVE',
      },
    });
    const admins = buildInitialAdmins();

    await seedSession(page, { dreamContext: ordinaryAdminCtx });
    await mockBaselineRoutes(page, ordinaryAdminCtx);
    await page.route('**/api/dream/v1/admin/admins', (route) =>
      fulfillJson(route, { code: 'OK', data: { canManage: false, items: admins } })
    );

    await page.goto('/admin/admins');

    await expect(
      page.getByText('当前为普通管理员只读视图，仅平台唯一永久主管理员可执行增设、改名或撤销操作。')
    ).toBeVisible();
    await expect(page.getByText('只读查看')).toBeVisible();

    await expect(page.getByRole('button', { name: '增设普通管理员' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '改名' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '撤销' })).toHaveCount(0);
  });
});
