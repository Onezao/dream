/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { test, expect } from '@playwright/test';
import {
  buildContextForRole,
  fulfillJson,
  seedDreamSession,
  setupWaveABaseRoutes,
  type MockBadgePayload,
} from './helpers/waveAFixtures';

test.use({ viewport: { width: 390, height: 812 } });

const QUIET_BADGES: MockBadgePayload = {
  notificationBell: { unreadTotal: 0 },
  homeNotices: { parentUrgentCard: null, teacherScheduleNotice: null },
  opsBadges: null,
  serverTime: '2026-12-01T01:00:00.000Z',
};

test.describe('StudentDetailView courseware config sheet & nested popup regression', () => {
  test('navigates to standalone /parent/students/:id, stacks courseware config sheet/select/confirm properly, and returns to list', async ({
    page,
  }) => {
    const context = buildContextForRole('parent');
    await seedDreamSession(page, context);
    await setupWaveABaseRoutes(page, context, QUIET_BADGES);

    const student = {
      id: 'stu_00000001',
      accountId: context.accountId,
      realName: '小艾',
      englishName: 'Alice',
      surnameInitial: 'L',
      nicknameSuffix: '',
      age: 8,
      nickname: 'AliceL8',
      gender: 'female',
      birthDate: null,
      avatarKey: null,
      status: 'ACTIVE',
      archiveReasonType: null,
      contactInfo: 'wx_alice_parent',
      classinQrKey: null,
      preferredCourseTypeIds: [],
      preferredScheduleSlots: [],
      studentNote: 'Initial note',
      noteVersion: 1,
      schedulePrefVersion: 1,
      claimedAt: null,
      archivedAt: null,
      reactivatedAt: null,
      reactivateCount: 0,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    };

    const coursewares = [
      {
        id: 'cw_wonders01',
        nameZh: 'Wonders 精读',
        nameEn: 'Wonders',
        introZh: '',
        introEn: '',
        coverKey: null,
        status: 'ACTIVE',
        createdBy: 'adm_00000001',
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      },
    ];

    const levels = [
      {
        id: 'lvl_g1_00001',
        coursewareId: 'cw_wonders01',
        nameEn: 'G1',
        sortOrder: 1,
        sampleImageKeys: [],
        status: 'ACTIVE',
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      },
    ];

    let learningProgress: Array<Record<string, unknown>> = [];

    await page.route('**/api/dream/v1/parent/student-profiles**', async (route) => {
      const url = new URL(route.request().url());
      const method = route.request().method();

      if (url.pathname === '/api/dream/v1/parent/student-profiles' && method === 'GET') {
        return fulfillJson(route, 200, { data: [student] });
      }
      if (url.pathname.endsWith('/drawer') && method === 'GET') {
        return fulfillJson(route, 200, { data: { profile: student, statusLogs: [] } });
      }
      return route.fallback();
    });

    await page.route('**/api/dream/v1/coursewares**', async (route) => {
      const url = new URL(route.request().url());
      const method = route.request().method();

      if (url.pathname === '/api/dream/v1/coursewares' && method === 'GET') {
        return fulfillJson(route, 200, { data: coursewares });
      }
      if (url.pathname === '/api/dream/v1/coursewares/cw_wonders01/levels' && method === 'GET') {
        return fulfillJson(route, 200, { data: levels });
      }
      return route.fallback();
    });

    await page.route('**/api/dream/v1/learning-progress**', async (route) => {
      const url = new URL(route.request().url());
      const method = route.request().method();

      if (
        url.pathname === '/api/dream/v1/learning-progress/STUDENT/stu_00000001' &&
        method === 'GET'
      ) {
        return fulfillJson(route, 200, { data: learningProgress });
      }
      if (
        url.pathname === '/api/dream/v1/learning-progress/STUDENT/stu_00000001/bind' &&
        method === 'POST'
      ) {
        const body = route.request().postDataJSON() as {
          coursewareId: string;
          currentLevelId?: string | null;
        };
        const created = {
          id: 'lp_00000001',
          targetType: 'STUDENT',
          targetId: 'stu_00000001',
          coursewareId: body.coursewareId,
          currentLevelId: body.currentLevelId ?? null,
          processNote: '',
          sortOrder: 0,
          status: 'ACTIVE',
          version: 1,
          lastUpdatedByAccountId: context.accountId,
          lastUpdatedByRole: 'parent',
          lastUpdatedAt: '2026-12-01T02:00:00.000Z',
          lastTeacherUpdatedAt: null,
          primaryTeacherProfileId: null,
          boundAt: '2026-12-01T02:00:00.000Z',
          updatedAt: '2026-12-01T02:00:00.000Z',
          coursewareNameZh: 'Wonders 精读',
          coursewareNameEn: 'Wonders',
          coursewareStatus: 'ACTIVE',
          currentLevelNameEn: body.currentLevelId ? 'G1' : null,
          currentLevelStatus: body.currentLevelId ? 'ACTIVE' : null,
        };
        learningProgress = [created];
        return fulfillJson(route, 201, { data: created });
      }
      if (url.pathname === '/api/dream/v1/learning-progress/lp_00000001' && method === 'DELETE') {
        const removed = { ...(learningProgress[0] ?? {}), status: 'REMOVED' };
        learningProgress = [];
        return fulfillJson(route, 200, { data: removed });
      }
      return route.fallback();
    });

    await page.goto('/parent/students');
    await expect(page.getByText('AliceL8')).toBeVisible();

    // Click card detail link -> navigates to standalone StudentDetailView page
    await page.getByRole('button', { name: /查看详情|Details/ }).first().click();
    await expect(page).toHaveURL(/\/parent\/students\/stu_00000001$/);
    const configBtn = page.getByTestId('drawer-courseware-config-btn');
    await expect(configBtn).toBeVisible();

    // Click 「配置课件」
    await configBtn.click();

    // The config sheet's add toggle button MUST be visible AND unobstructed on top
    const addToggleBtn = page.getByTestId('drawer-courseware-add-toggle-btn');
    await expect(addToggleBtn).toBeVisible();
    await expect(addToggleBtn).toBeInViewport();
    await page.waitForTimeout(400);

    const hitTestAddToggle = await addToggleBtn.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const topEl = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return {
        isHit: Boolean(topEl && (topEl === el || el.contains(topEl))),
        topTag: topEl?.tagName ?? null,
        topClass: topEl instanceof HTMLElement ? topEl.className : null,
      };
    });
    expect(hitTestAddToggle.isHit, `Expected elementFromPoint to hit add toggle button, got ${JSON.stringify(hitTestAddToggle)}`).toBe(true);

    // Click without force to verify real user clickability
    await addToggleBtn.click();

    // Open DreamDrawerSelect for courseware (z-index 2600 must stay above config sheet 2200)
    const coursewareTrigger = page.getByTestId('drawer-select-trigger').first();
    await expect(coursewareTrigger).toBeVisible();
    await coursewareTrigger.click();

    const cwOption = page.getByTestId('drawer-select-option-cw_wonders01');
    await expect(cwOption).toBeVisible();
    await cwOption.click();

    // Submit add courseware
    const addSubmitBtn = page.getByTestId('drawer-courseware-add-submit-btn');
    await expect(addSubmitBtn).toBeEnabled();
    await addSubmitBtn.click();

    // Verify bound courseware row appears in the config sheet
    const removeBtn = page.getByTestId('drawer-courseware-remove-btn-lp_00000001');
    await expect(removeBtn).toBeVisible();

    // Click remove as parent -> opens nested DreamModal confirm (z-index 2500 must render above config sheet 2200)
    await removeBtn.click();
    const confirmRemoveBtn = page.getByTestId('drawer-courseware-remove-confirm-btn');
    await expect(confirmRemoveBtn).toBeVisible();
    await expect(confirmRemoveBtn).toBeInViewport();
    await page.waitForTimeout(400);

    const hitTestConfirm = await confirmRemoveBtn.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const topEl = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return {
        isHit: Boolean(topEl && (topEl === el || el.contains(topEl))),
        topTag: topEl?.tagName ?? null,
        topClass: topEl instanceof HTMLElement ? topEl.className : null,
      };
    });
    expect(hitTestConfirm.isHit, `Expected elementFromPoint to hit remove confirm button, got ${JSON.stringify(hitTestConfirm)}`).toBe(true);

    await confirmRemoveBtn.click();
    await expect(page.getByTestId('drawer-courseware-config-empty')).toBeVisible();

    // Close config sheet and navigate back to /parent/students via header back button
    await page.locator('.t-popup:visible').last().getByTestId('bottom-sheet-close').click();
    await page.getByTestId('banner-back').click();
    await expect(page).toHaveURL(/\/parent\/students$/);
  });
});
