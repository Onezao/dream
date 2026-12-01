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

test.describe('Wave A M1A / M1B / M1C / M1E Core Journeys', () => {
  test('@critical M1A: parent creates student profile, opens drawer, and saves note without lifecycle logs', async ({
    page,
  }) => {
    const context = buildContextForRole('parent');
    await seedDreamSession(page, context);
    await setupWaveABaseRoutes(page, context, QUIET_BADGES);

    const students = [
      {
        id: 'stu_00000001',
        accountId: context.accountId,
        realName: '小艾',
        englishName: 'Alice',
        surnameInitial: 'L',
        nicknameSuffix: '',
        age: 8,
        nickname: 'AliceL8',
        gender: 'female',
        status: 'ACTIVE',
        archiveReasonType: null,
        preferredScheduleSlots: [],
        studentNote: 'Initial parent note',
        noteVersion: 1,
        schedulePrefVersion: 1,
        createdAt: '2026-11-01T00:00:00.000Z',
      },
    ];

    await page.route('**/api/dream/v1/parent/nicknames/availability**', (route) =>
      fulfillJson(route, 200, { data: { available: true, canonicalNickname: 'MiaZ7' } })
    );
    await page.route('**/api/dream/v1/parent/student-profiles**', async (route) => {
      const url = new URL(route.request().url());
      const method = route.request().method();

      if (url.pathname === '/api/dream/v1/parent/student-profiles' && method === 'GET') {
        return fulfillJson(route, 200, { data: students });
      }
      if (url.pathname === '/api/dream/v1/parent/student-profiles' && method === 'POST') {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        const created = {
          id: 'stu_00000099',
          accountId: context.accountId,
          realName: String(body.realName ?? ''),
          englishName: String(body.englishName ?? 'Mia'),
          surnameInitial: String(body.surnameInitial ?? 'Z'),
          nicknameSuffix: '',
          age: Number(body.age ?? 7),
          nickname: 'MiaZ7',
          gender: 'undisclosed',
          status: 'ACTIVE',
          archiveReasonType: null,
          preferredScheduleSlots: [],
          studentNote: '',
          noteVersion: 1,
          schedulePrefVersion: 1,
          createdAt: '2026-12-01T02:00:00.000Z',
        };
        students.push(created);
        return fulfillJson(route, 201, { data: created });
      }
      if (url.pathname.endsWith('/drawer') && method === 'GET') {
        return fulfillJson(route, 200, { data: { profile: students[0] } });
      }
      if (url.pathname.endsWith('/note') && method === 'PATCH') {
        const body = route.request().postDataJSON() as { studentNote: string };
        students[0].studentNote = body.studentNote;
        students[0].noteVersion += 1;
        return fulfillJson(route, 200, { data: students[0] });
      }
      return route.fallback();
    });

    await page.goto('/parent/students');
    await expect(page.getByText('AliceL8')).toBeVisible();

    // Create a new official student profile
    await page.getByRole('button', { name: /新增正式学员|Add Student/ }).click();
    const modal = page.locator('.fixed.inset-0').last();
    await modal.locator('input[type="text"]').nth(1).fill('Mia');
    await modal.locator('input[maxlength="1"]').fill('Z');
    await modal.locator('input[type="number"]').fill('7');
    await modal.getByRole('button', { name: /保存|Save/ }).click();
    await expect(page.getByText('MiaZ7')).toBeVisible();

    // Open AliceL8 drawer & verify note save + no lifecycle logs section for parent
    await page.getByRole('button', { name: /查看详情|Details/ }).first().click();
    const noteTextarea = page.locator('textarea').first();
    await expect(noteTextarea).toBeVisible();
    await noteTextarea.fill('Updated parent note for Alice');
    await page.getByRole('button', { name: /保存备忘|Save Note/ }).click();
    await expect(noteTextarea).toHaveValue('Updated parent note for Alice');
    await expect(page.getByText(/状态流转日志|Lifecycle Logs/)).toHaveCount(0);
  });

  test('@critical M1B: admin price tier creation and fail-closed 503 delete guard', async ({
    page,
  }) => {
    const context = buildContextForRole('permanentAdmin');
    await seedDreamSession(page, context);
    await setupWaveABaseRoutes(page, context, QUIET_BADGES);

    const tiers = [
      {
        id: 'tier_0000016',
        points: 16,
        labelZh: '16积分标准档',
        labelEn: '16 pts Standard',
        status: 'ACTIVE',
      },
    ];

    await page.route('**/api/dream/v1/admin/price-tiers**', async (route) => {
      const url = new URL(route.request().url());
      const method = route.request().method();
      if (url.pathname === '/api/dream/v1/admin/price-tiers' && method === 'GET') {
        return fulfillJson(route, 200, { data: tiers });
      }
      if (method === 'DELETE') {
        return fulfillJson(route, 503, {
          error: 'GUARD_NOT_READY',
          message: 'Price tier usage guard is not ready',
        });
      }
      return route.fallback();
    });

    await page.goto('/admin/price-tiers');
    await expect(page.getByText('16积分标准档')).toBeVisible();

    // Trigger fail-closed delete and verify error feedback appears without crashing
    await page.getByRole('button', { name: /删除档位|Delete/ }).first().click();
    await expect(page.getByText(/暂未就绪|GUARD_NOT_READY|Price tier usage guard/)).toBeVisible();
  });

  test('@critical M1C/M1E: admin edits class Process Note with 409 privacy confirm override flow', async ({
    page,
  }) => {
    const context = buildContextForRole('permanentAdmin');
    await seedDreamSession(page, context);
    await setupWaveABaseRoutes(page, context, QUIET_BADGES);

    const classes = [
      {
        id: 'cls_00000001',
        name: 'Wonders Small Group A',
        shortName: 'WondA',
        monitorProfileId: 'mon_00000001',
        teacherProfileId: 'tch_00000001',
        maxStudents: 4,
        feePointsPerLesson: 50,
        status: 'ACTIVE',
        hasEverOrdered: false,
        autoRenewalPaused: false,
        createdAt: '2026-11-10T00:00:00.000Z',
      },
    ];
    const progressItems = [
      {
        id: 'lp_000000001',
        targetType: 'CLASS',
        targetId: 'cls_00000001',
        coursewareId: 'cw_000000001',
        currentLevelId: 'lvl_00000001',
        processNote: 'Unit 1 good',
        status: 'ACTIVE',
        sortOrder: 0,
        version: 1,
        isStale180d: false,
      },
    ];

    await page.route('**/api/dream/v1/classes**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/dream/v1/classes') {
        return fulfillJson(route, 200, { data: classes });
      }
      if (url.pathname.endsWith('/students')) {
        return fulfillJson(route, 200, { data: [] });
      }
      return route.fallback();
    });
    await page.route('**/api/dream/v1/coursewares**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/dream/v1/coursewares') {
        return fulfillJson(route, 200, {
          data: [
            {
              id: 'cw_000000001',
              nameZh: 'Wonders G1',
              nameEn: 'Wonders G1',
              introZh: '',
              introEn: '',
              coverKey: null,
              status: 'ACTIVE',
            },
          ],
        });
      }
      if (url.pathname.endsWith('/levels')) {
        return fulfillJson(route, 200, {
          data: [
            {
              id: 'lvl_00000001',
              coursewareId: 'cw_000000001',
              nameEn: 'Level 1',
              sortOrder: 1,
              sampleImageKeys: [],
              status: 'ACTIVE',
            },
          ],
        });
      }
      return route.fallback();
    });
    await page.route('**/api/dream/v1/learning-progress/**', async (route) => {
      const method = route.request().method();
      if (method === 'GET') {
        return fulfillJson(route, 200, { data: progressItems });
      }
      if (method === 'PATCH') {
        const body = route.request().postDataJSON() as {
          processNote: string;
          confirmMatchedWords?: string[];
        };
        if (!body.confirmMatchedWords || body.confirmMatchedWords.length === 0) {
          return fulfillJson(route, 409, {
            code: 'PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED',
            error: 'PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED',
            message: 'Student name detected in process note',
            details: { matchedWords: ['Alice'] },
          });
        }
        progressItems[0].processNote = body.processNote;
        progressItems[0].version += 1;
        return fulfillJson(route, 200, { data: progressItems[0] });
      }
      return route.fallback();
    });

    await page.goto('/admin/classes');
    await expect(page.getByText('WondA')).toBeVisible();

    // Open Learning Progress drawer & edit existing progress item's note (last textarea)
    await page.getByRole('button', { name: /学习进度|Progress/ }).first().click();
    await expect(page.getByRole('button', { name: /保存进度|Save Progress/ }).first()).toBeVisible();
    const noteBox = page.locator('textarea').last();
    await noteBox.fill('Alice did great in Unit 2');
    await page.getByRole('button', { name: /保存进度|Save Progress/ }).first().click();

    // Privacy confirmation modal should show matched word "Alice"
    await expect(page.getByText('Alice')).toBeVisible();
    await page.getByRole('button', { name: /确认并保存|Confirm & Save/ }).click();

    // After confirm override, note is saved and modal closes
    await expect(noteBox).toHaveValue('Alice did great in Unit 2');
  });
});
