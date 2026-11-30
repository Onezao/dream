/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect, type Page, type Route, type TestInfo } from '@playwright/test';

test.use({ viewport: { width: 390, height: 812 } });

interface MockDreamContext {
  accountId: string;
  emailMasked: string;
  email: string;
  primaryRole: 'admin' | 'monitor' | 'teacher' | 'parent';
  effectiveRoles: Array<'admin' | 'monitor' | 'teacher' | 'parent'>;
  adminAccount: { id: string; displayName: string; isPermanentPrimary: boolean } | null;
  monitorProfile: { id: string; displayName: string; status: string } | null;
  teacherProfile: { id: string; displayName: string; status: string } | null;
  studentProfiles: Array<{ id: string; nickname: string; avatarKey: string | null }>;
  preferences: { locale: 'zh-CN' | 'en-US'; timezone: string };
  currentStudentProfileId?: string;
}

interface MockStudentProfile {
  id: string;
  accountId: string;
  realName: string;
  englishName: string;
  surnameInitial: string;
  age: number;
  nickname: string;
  gender: 'male' | 'female' | 'undisclosed';
  birthDate: string | null;
  avatarKey: string | null;
  avatarUrl: string | null;
  preferredCourseTypeIds: string[];
  createdAt: string;
  updatedAt: string;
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

interface RouteParitySpec {
  route: string;
  isSubpage: boolean;
  waitForText: string;
  hasPrimaryCta?: boolean;
  hasFilterPills?: boolean;
  hasListCards?: boolean;
}

const MOCK_AVATAR_DATA_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#4f46e5"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="26" font-weight="700">S</text></svg>'
  );

const MOCK_AUTH_USER = {
  id: 'acc_admin001',
  email: 'sarah@topee.top',
  nickname: 'Sarah',
  username: 'Sarah',
  avatar: MOCK_AVATAR_DATA_URI,
  avatar_url: MOCK_AVATAR_DATA_URI,
};

const MOCK_DREAM_CONTEXT: MockDreamContext = {
  accountId: 'acc_admin001',
  emailMasked: 's***h@topee.top',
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
  teacherProfile: null,
  studentProfiles: [
    {
      id: 'stu_00000001',
      nickname: 'AliceZ12',
      avatarKey: null,
    },
  ],
  preferences: {
    locale: 'zh-CN',
    timezone: 'Asia/Shanghai',
  },
  currentStudentProfileId: 'stu_00000001',
};

const MOCK_STUDENTS: MockStudentProfile[] = [
  {
    id: 'stu_00000001',
    accountId: 'acc_admin001',
    realName: '张小丽',
    englishName: 'Alice',
    surnameInitial: 'Z',
    age: 12,
    nickname: 'AliceZ12',
    gender: 'female',
    birthDate: '2014-05-01',
    avatarKey: null,
    avatarUrl: null,
    preferredCourseTypeIds: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

const MOCK_ADMINS: MockAdminAccountItem[] = [
  {
    id: 'adm_00000001',
    accountId: 'acc_admin001',
    displayName: 'Sarah',
    emailMasked: 's***h@topee.top',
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
    emailMasked: 'l***o@topee.top',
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
    emailMasked: 'f***s@topee.top',
    isPermanentPrimary: false,
    status: 'REVOKED',
    coRoles: [],
    grantedByName: 'Sarah',
    grantedAt: '2026-01-15T00:00:00.000Z',
    revokedByName: 'Sarah',
    revokedAt: '2026-03-01T00:00:00.000Z',
  },
];

function resolvePrototypePath(filename: string): string {
  const candidates = [
    path.resolve(process.cwd(), 'prototype', filename),
    path.resolve(process.cwd(), '../prototype', filename),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0];
}

/** Checks whether a computed CSS box-shadow string renders no visible shadow. */
function isZeroRenderedBoxShadow(boxShadow: string): boolean {
  const normalized = boxShadow.trim();
  if (normalized === 'none') {
    return true;
  }
  const layers = normalized.split(/,(?![^()]*\))/).map((layer) => layer.trim());
  if (layers.length === 0) {
    return false;
  }
  const zeroColorFirstPattern =
    /^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*0(?:\.0+)?\s*\)\s+0px\s+0px\s+0px\s+0px$/i;
  const zeroGeometryFirstPattern =
    /^0px\s+0px\s+0px\s+0px\s+rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*0(?:\.0+)?\s*\)$/i;
  return layers.every(
    (layer) => zeroColorFirstPattern.test(layer) || zeroGeometryFirstPattern.test(layer)
  );
}

async function attachViewportSnapshot(
  page: Page,
  testInfo: TestInfo,
  name: string
): Promise<void> {
  const safeName = name.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'snapshot';
  const filePath = testInfo.outputPath(`${safeName}.png`);
  const buffer = await page.screenshot({ path: filePath, fullPage: false });
  await testInfo.attach(safeName, {
    body: buffer,
    contentType: 'image/png',
  });
}

async function fulfillJson(route: Route, payload: unknown, status = 200): Promise<void> {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(payload),
  });
}

async function seedAuthenticatedSessionAndMocks(page: Page): Promise<void> {
  await page.addInitScript(
    ({ context, avatarUri }) => {
      localStorage.setItem('access_token', 'mock-e2e-access-token');
      localStorage.setItem('refresh_token', 'mock-e2e-refresh-token');
      localStorage.setItem('dream_locale', 'zh-CN');
      localStorage.setItem('dream_context', JSON.stringify(context));
      localStorage.setItem(
        'user_info',
        JSON.stringify({
          id: context.accountId,
          email: context.email,
          nickname: 'Sarah',
          username: 'Sarah',
          avatar: avatarUri,
          avatar_url: avatarUri,
        })
      );
    },
    { context: MOCK_DREAM_CONTEXT, avatarUri: MOCK_AVATAR_DATA_URI }
  );

  await page.route('**/api/auth/v1/user', (route) =>
    fulfillJson(route, { user: MOCK_AUTH_USER })
  );
  await page.route('**/api/auth/v1/config', (route) =>
    fulfillJson(route, { 'global.allow_register': 'false' })
  );
  await page.route('**/api/dream/v1/me/context', (route) =>
    fulfillJson(route, { code: 'OK', data: MOCK_DREAM_CONTEXT })
  );
  await page.route('**/api/dream/v1/parent/student-profiles', (route) =>
    fulfillJson(route, {
      code: 'OK',
      data: MOCK_STUDENTS,
      meta: { total: MOCK_STUDENTS.length, limit: 10 },
    })
  );
  await page.route('**/api/dream/v1/students', (route) =>
    fulfillJson(route, {
      code: 'OK',
      data: MOCK_STUDENTS,
      meta: { total: MOCK_STUDENTS.length, limit: 10 },
    })
  );
  await page.route('**/api/dream/v1/admin/admins', (route) =>
    fulfillJson(route, {
      code: 'OK',
      data: {
        canManage: true,
        items: MOCK_ADMINS,
      },
    })
  );
  await page.route('**/api/notification/v1/ticket', (route) =>
    fulfillJson(route, { code: 'OK', data: { ticket: '' } })
  );
}

test.describe('Suite A — Prototype Reference Check (390×812)', () => {
  const prototypes: Array<{ file: string; switchScreenSelector?: string }> = [
    { file: 'm0_workspace_home.html' },
    { file: 'm0a_auth_and_account.html', switchScreenSelector: '[data-nav-screen="admins"]' },
  ];

  for (const proto of prototypes) {
    test(`prototype ${proto.file} meets 390px shell, banner, overflow, and flat-card baseline`, async ({
      page,
    }, testInfo) => {
      const fileUrl = pathToFileURL(resolvePrototypePath(proto.file)).href;
      await page.goto(fileUrl, { waitUntil: 'domcontentloaded' });

      if (proto.switchScreenSelector) {
        const navBtn = page.locator(proto.switchScreenSelector);
        await expect(navBtn).toBeVisible();
        await navBtn.click();
      }

      const collapseBtn = page.locator('[data-console-collapse]');
      await expect(collapseBtn).toBeVisible();
      await collapseBtn.click();
      await expect(page.locator('#console')).toBeHidden();

      const frame = page.locator('#frame');
      await expect(frame).toBeVisible();
      const frameBox = await frame.boundingBox();
      expect(frameBox).not.toBeNull();
      expect(Math.round(frameBox?.width ?? 0)).toBe(390);

      const bannerHeader = page.locator('#banner > header');
      await expect(bannerHeader).toBeVisible();
      const bannerBox = await bannerHeader.boundingBox();
      expect(bannerBox).not.toBeNull();
      expect(bannerBox?.height ?? 0).toBeGreaterThanOrEqual(56);
      expect(bannerBox?.height ?? 0).toBeLessThanOrEqual(64);

      const overflowReport = await page.evaluate(() => {
        const docOverflow =
          document.documentElement.scrollWidth > document.documentElement.clientWidth;
        const frameEl = document.getElementById('frame');
        const contentEl = document.getElementById('content');
        const frameOverflow = frameEl ? frameEl.scrollWidth > frameEl.clientWidth : false;
        const contentOverflow = contentEl ? contentEl.scrollWidth > contentEl.clientWidth : false;
        return { docOverflow, frameOverflow, contentOverflow };
      });
      expect(overflowReport).toEqual({
        docOverflow: false,
        frameOverflow: false,
        contentOverflow: false,
      });

      const cardShadows = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll('article, [data-admin-card]'));
        return cards.map((card) => ({
          tag: card.tagName.toLowerCase(),
          boxShadow: window.getComputedStyle(card).boxShadow,
        }));
      });
      expect(cardShadows.length).toBeGreaterThan(0);
      for (const item of cardShadows) {
        expect(
          isZeroRenderedBoxShadow(item.boxShadow),
          `Expected flat card without shadow, got: ${item.boxShadow}`
        ).toBe(true);
      }

      await attachViewportSnapshot(page, testInfo, `proto-${proto.file}`);
    });
  }
});

test.describe('Suite B — Vue App Structural & Token Parity (390×812)', () => {
  const routesToVerify: RouteParitySpec[] = [
    {
      route: '/',
      isSubpage: false,
      waitForText: '你好，Sarah',
    },
    {
      route: '/profile',
      isSubpage: false,
      waitForText: '管理员名单管理',
    },
    {
      route: '/admin/admins',
      isSubpage: true,
      waitForText: '永久主管理员',
      hasPrimaryCta: true,
      hasFilterPills: true,
      hasListCards: true,
    },
    {
      route: '/account/security',
      isSubpage: true,
      waitForText: '注销账号',
    },
    {
      route: '/account/change-email',
      isSubpage: true,
      waitForText: '安全换绑邮箱',
      hasPrimaryCta: true,
    },
    {
      route: '/account/change-password',
      isSubpage: true,
      waitForText: '修改登录密码',
      hasPrimaryCta: true,
    },
  ];

  for (const spec of routesToVerify) {
    test(`route ${spec.route} matches visual tokens, banner geometry, and subpage rules`, async ({
      page,
    }, testInfo) => {
      const runtimeErrors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          runtimeErrors.push(msg.text());
        }
      });
      page.on('pageerror', (err) => {
        runtimeErrors.push(err.message);
      });

      await seedAuthenticatedSessionAndMocks(page);
      await page.goto(spec.route);
      await expect(page.getByText(spec.waitForText).first()).toBeVisible({ timeout: 10000 });

      // 2. Zero horizontal overflow
      const overflowCheck = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflowCheck.scrollWidth).toBeLessThanOrEqual(overflowCheck.innerWidth);

      // 3. Top banner geometry, gradient surface, and zero language switcher inside header
      const header = page.locator('header').first();
      await expect(header).toBeVisible();
      const headerBox = await header.boundingBox();
      expect(headerBox).not.toBeNull();
      expect(headerBox?.height ?? 0).toBeGreaterThanOrEqual(56);
      expect(headerBox?.height ?? 0).toBeLessThanOrEqual(64);

      const headerStyles = await header.evaluate((el) => {
        const style = window.getComputedStyle(el);
        const buttonTexts = Array.from(el.querySelectorAll('button')).map((btn) =>
          (btn.textContent || '').trim()
        );
        return {
          backgroundImage: style.backgroundImage,
          backgroundColor: style.backgroundColor,
          buttonTexts,
        };
      });
      expect(headerStyles.backgroundImage).toContain('gradient');
      expect(headerStyles.backgroundColor).not.toBe('rgb(255, 255, 255)');
      for (const btnText of headerStyles.buttonTexts) {
        expect(btnText).not.toMatch(/^(English|简体中文|中文)$/i);
      }

      // 4. Subpage vs root tab navigation parity
      const headerBackButtons = header.locator('button[data-testid="banner-back"]');
      const bottomNav = page.locator('nav[aria-label="Bottom Navigation"]');
      if (spec.isSubpage) {
        await expect(headerBackButtons).toHaveCount(1);
        const backBox = await headerBackButtons.first().boundingBox();
        expect(backBox).not.toBeNull();
        expect(backBox?.height ?? 0).toBeGreaterThanOrEqual(44);
        await expect(bottomNav).toHaveCount(0);

        const mainBackBtnCount = await page.evaluate(() => {
          const mainEl = document.querySelector('main');
          if (!mainEl) return 0;
          const candidates = Array.from(mainEl.querySelectorAll('button, a'));
          return candidates.filter((el) => {
            const text = (el.textContent || '').trim();
            return (
              el.getAttribute('data-testid') === 'banner-back' ||
              /^(返回|Back|返回工作台|Back to)/i.test(text)
            );
          }).length;
        });
        expect(mainBackBtnCount).toBe(0);
      } else {
        await expect(headerBackButtons).toHaveCount(0);
        await expect(bottomNav).toBeVisible();
      }

      // 5. Card flat surface, active filter pill, Indigo CTA, and no slate-400 text
      if (spec.hasListCards) {
        const cardShadows = await page.evaluate(() =>
          Array.from(document.querySelectorAll('main article')).map(
            (el) => window.getComputedStyle(el).boxShadow
          )
        );
        expect(cardShadows.length).toBeGreaterThan(0);
        for (const shadow of cardShadows) {
          expect(
            isZeroRenderedBoxShadow(shadow),
            `Expected flat card without shadow, got: ${shadow}`
          ).toBe(true);
        }
      }

      if (spec.hasFilterPills) {
        const activePill = page.locator('[role="tab"][aria-selected="true"]').first();
        await expect(activePill).toBeVisible();
        const pillBg = await activePill.evaluate(
          (el) => window.getComputedStyle(el).backgroundColor
        );
        expect(pillBg).toBe('rgb(15, 23, 42)');
      }

      if (spec.hasPrimaryCta) {
        const primaryCta =
          spec.route === '/admin/admins'
            ? page.locator('main button').filter({ hasText: /增设普通管理员|Add Ordinary Admin/ }).first()
            : page.locator('main button[type="submit"], main button.bg-indigo-600').first();
        await expect(primaryCta).toBeVisible();
        const ctaBg = await primaryCta.evaluate(
          (el) => window.getComputedStyle(el).backgroundColor
        );
        expect(ctaBg).toBe('rgb(79, 70, 229)');
      }

      const slate400TextCount = await page.evaluate(() => {
        const elements = Array.from(document.body.querySelectorAll('*'));
        let hits = 0;
        for (const el of elements) {
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          const hasDirectText = Array.from(el.childNodes).some(
            (node) => node.nodeType === Node.TEXT_NODE && (node.textContent || '').trim().length > 0
          );
          if (hasDirectText && style.color === 'rgb(148, 163, 184)') {
            hits += 1;
          }
        }
        return hits;
      });
      expect(slate400TextCount).toBe(0);

      // 6. Visual screenshot artifact (390×812)
      await attachViewportSnapshot(
        page,
        testInfo,
        `vue-${spec.route === '/' ? 'home' : spec.route}`
      );

      // 1. Assert zero console/page errors
      expect(runtimeErrors).toEqual([]);
    });
  }
});
