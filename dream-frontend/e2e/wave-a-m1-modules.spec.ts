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
    const modal = page.locator('.t-popup:visible').last();
    await modal.locator('input:not([type="file"])').nth(0).fill('张米娅');
    await modal.locator('input:not([type="file"])').nth(1).fill('Mia');
    await modal.locator('input:not([type="file"])').nth(2).fill('Z');
    await modal.locator('input[type="number"]').fill('7');
    await modal.getByRole('button', { name: /保存|Save/ }).click();
    await expect(modal).toBeHidden();
    await expect(page.getByRole('heading', { name: 'MiaZ7' })).toBeVisible();

    // Open AliceL8 drawer & verify note save + no lifecycle logs section for parent
    await page.getByRole('button', { name: /查看详情|Details/ }).first().click();
    const noteTextarea = page.locator('textarea').first();
    await expect(noteTextarea).toBeVisible();
    await noteTextarea.fill('Updated parent note for Alice');
    await page.getByRole('button', { name: /保存学生备注|保存备忘|Save Note/ }).click();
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
    await page.getByRole('button', { name: /删除价位|删除档位|Delete/ }).first().click();
    const confirmModal = page.locator('.t-popup:visible').last();
    await confirmModal.getByRole('button', { name: /确认|Confirm/ }).click();
    await expect(confirmModal.getByText(/暂未就绪|GUARD_NOT_READY|Price tier usage guard/)).toBeVisible();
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

    await page.route('**/api/dream/v1/admin/teachers**', async (route) =>
      fulfillJson(route, 200, {
        data: [
          {
            id: 'tch_00000001',
            accountId: 'acc_tch_001',
            monitorProfileId: 'mon_00000001',
            status: 'ACTIVE',
            displayName: 'Teacher Emma',
            nationalityTimezone: 'Asia/Manila',
            currentPriceTierId: 'tier_12',
            priceTierPoints: 12,
            introZh: '擅长启蒙',
            introEn: 'Phonics expert',
            photoKey: null,
            avatarCropKey: null,
            avatarCropSourceKey: null,
            galleryPhotos: [],
            videoKey: null,
            classinQrKey: null,
            resignationDate: null,
            createdAt: '2026-11-01T00:00:00.000Z',
            updatedAt: '2026-11-01T00:00:00.000Z',
          },
        ],
      })
    );
    await page.route('**/api/dream/v1/admin/monitors**', async (route) =>
      fulfillJson(route, 200, {
        data: [
          {
            id: 'mon_00000001',
            accountId: 'acc_mon_001',
            status: 'ACTIVE',
            displayName: 'Monitor Leo',
            emailMasked: 'l***@topee.top',
            wechatQrKey: null,
            activeTeacherCount: 1,
            createdAt: '2026-11-01T00:00:00.000Z',
            updatedAt: '2026-11-01T00:00:00.000Z',
          },
        ],
      })
    );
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

    // Open Process Note drawer & edit existing progress item's note (last textarea)
    await page.getByRole('button', { name: /进度备注|Process Note/ }).first().click();
    await expect(page.getByRole('button', { name: /保存进度备注|Save Process Note/ }).first()).toBeVisible();
    const noteBox = page.locator('textarea').last();
    await noteBox.fill('Alice did great in Unit 2');
    await page.getByRole('button', { name: /保存进度备注|Save Process Note/ }).first().click();

    // Privacy confirmation modal should show matched word "Alice"
    await expect(page.getByText('Alice')).toBeVisible();
    await page.getByRole('button', { name: /确认并保存|Confirm & Save/ }).click();

    // After confirm override, note is saved and modal closes
    await expect(noteBox).toHaveValue('Alice did great in Unit 2');
  });

  test('@critical M1B: admin appoints monitor via Email lookup without any accountId field', async ({
    page,
  }) => {
    const context = buildContextForRole('permanentAdmin');
    await seedDreamSession(page, context);
    await setupWaveABaseRoutes(page, context, QUIET_BADGES);

    const monitors: Array<{
      id: string;
      accountId: string;
      status: string;
      displayName: string;
      phone: string | null;
      wechatQrKey: string | null;
      handoverFrozenAt: string | null;
      handoverExpiresAt: string | null;
      appointedBy: string;
      appointedAt: string;
      resignedAt: string | null;
      createdAt: string;
      updatedAt: string;
    }> = [];

    await page.route('**/api/dream/v1/admin/monitors**', async (route) => {
      const url = new URL(route.request().url());
      const method = route.request().method();

      if (url.pathname === '/api/dream/v1/admin/monitors' && method === 'GET') {
        return fulfillJson(route, 200, { data: monitors });
      }
      if (url.pathname === '/api/dream/v1/admin/monitors/lookup' && method === 'POST') {
        const body = route.request().postDataJSON() as { email: string };
        return fulfillJson(route, 200, {
          data: {
            found: true,
            eligibility: 'ELIGIBLE',
            accountId: 'acc_mon_0001',
            emailMasked: body.email.replace(/(^.).*(@.*$)/, '$1***$2'),
            displayName: 'Monitor Lin',
          },
        });
      }
      if (url.pathname === '/api/dream/v1/admin/monitors/appoint' && method === 'POST') {
        const body = route.request().postDataJSON() as {
          accountEmail: string;
          displayName: string;
          phone?: string | null;
        };
        const created = {
          id: 'mon_00000001',
          accountId: 'acc_mon_0001',
          status: 'ACTIVE',
          displayName: body.displayName,
          phone: body.phone ?? null,
          wechatQrKey: null,
          handoverFrozenAt: null,
          handoverExpiresAt: null,
          appointedBy: context.accountId,
          appointedAt: '2026-12-01T01:00:00.000Z',
          resignedAt: null,
          createdAt: '2026-12-01T01:00:00.000Z',
          updatedAt: '2026-12-01T01:00:00.000Z',
        };
        monitors.push(created);
        return fulfillJson(route, 201, { data: created });
      }
      return route.fallback();
    });

    await page.goto('/admin/monitors');
    await page.getByRole('button', { name: /委任班长|任命新班长|Appoint Monitor/ }).click();

    const modal = page.locator('.t-popup:visible').last();
    await expect(modal.getByText(/关联账号 ID|Account ID/)).toHaveCount(0);

    await modal.locator('input').first().fill('lin@topee.top');
    await modal.getByRole('button', { name: /查验|Verify/ }).click();

    await expect(modal.getByText(/^可用$|^Eligible$/)).toBeVisible();
    await expect(modal.locator('input').nth(1)).toHaveValue('Monitor Lin');
    await modal.locator('input[type="tel"]').fill('13800001111');

    await modal.getByRole('button', { name: /确认|Confirm/ }).click();
    await expect(page.getByRole('heading', { name: 'Monitor Lin' })).toBeVisible();
  });

  test('@critical M1C: create class sheet shows in-sheet validation errors and uses DreamDrawerSelect for monitor & teacher', async ({
    page,
  }) => {
    const context = buildContextForRole('permanentAdmin');
    await seedDreamSession(page, context);
    await setupWaveABaseRoutes(page, context, QUIET_BADGES);

    const classes: Array<Record<string, unknown>> = [];

    await page.route('**/api/dream/v1/admin/teachers**', async (route) =>
      fulfillJson(route, 200, {
        data: [
          {
            id: 'tch_00000001',
            accountId: 'acc_tch_001',
            monitorProfileId: 'mon_00000001',
            status: 'ACTIVE',
            displayName: 'Teacher Emma',
            nationalityTimezone: 'Asia/Manila',
            currentPriceTierId: 'tier_12',
            priceTierPoints: 12,
            introZh: '擅长启蒙',
            introEn: 'Phonics expert',
            photoKey: null,
            avatarCropKey: null,
            avatarCropSourceKey: null,
            galleryPhotos: [],
            videoKey: null,
            classinQrKey: null,
            resignationDate: null,
            createdAt: '2026-11-01T00:00:00.000Z',
            updatedAt: '2026-11-01T00:00:00.000Z',
          },
        ],
      })
    );
    await page.route('**/api/dream/v1/admin/monitors**', async (route) =>
      fulfillJson(route, 200, {
        data: [
          {
            id: 'mon_00000001',
            accountId: 'acc_mon_001',
            status: 'ACTIVE',
            displayName: 'Monitor Leo',
            emailMasked: 'l***@topee.top',
            wechatQrKey: null,
            activeTeacherCount: 1,
            createdAt: '2026-11-01T00:00:00.000Z',
            updatedAt: '2026-11-01T00:00:00.000Z',
          },
        ],
      })
    );
    await page.route('**/api/dream/v1/classes**', async (route) => {
      const method = route.request().method();
      const url = new URL(route.request().url());
      if (method === 'GET' && url.pathname === '/api/dream/v1/classes') {
        return fulfillJson(route, 200, { data: classes });
      }
      if (method === 'POST' && url.pathname === '/api/dream/v1/classes') {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        const created = {
          id: 'cls_new_001',
          name: body.name,
          shortName: body.shortName,
          monitorProfileId: body.monitorProfileId,
          teacherProfileId: body.teacherProfileId ?? null,
          maxStudents: body.maxStudents,
          feePointsPerLesson: body.feePointsPerLesson,
          status: 'ACTIVE',
          hasEverOrdered: false,
          autoRenewalPaused: false,
          createdAt: '2026-12-01T00:00:00.000Z',
        };
        classes.push(created);
        return fulfillJson(route, 201, { data: created });
      }
      return route.fallback();
    });

    await page.goto('/admin/classes');
    await page.getByRole('button', { name: /新建小班|New Class/ }).click();

    const sheet = page.locator('.t-popup:visible').first();
    // Submit empty form -> error must render INSIDE the bottom sheet, not on background page
    await sheet.getByRole('button', { name: /创建并生效|Create/ }).click();
    await expect(sheet.getByTestId('bottom-sheet-error')).toBeVisible();

    // Fill name & shortName, then select Monitor & Teacher via DreamDrawerSelect
    await sheet.locator('input').nth(0).fill('KET Sprint Class');
    await sheet.locator('input').nth(1).fill('KET1');

    const drawerTriggers = sheet.getByTestId('drawer-select-trigger');
    // Trigger 0 = teacher, Trigger 1 = monitor
    await drawerTriggers.nth(0).click();
    await page.locator('.t-popup:visible').last().getByTestId('drawer-select-option-tch_00000001').click();

    await drawerTriggers.nth(1).click();
    await page.locator('.t-popup:visible').last().getByTestId('drawer-select-option-mon_00000001').click();

    await sheet.getByRole('button', { name: /创建并生效|Create/ }).click();
    await expect(page.getByText('KET1')).toBeVisible();
  });
});
