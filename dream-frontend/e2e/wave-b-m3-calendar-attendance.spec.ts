/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test, type Page } from '@playwright/test';
import {
  buildContextForRole,
  fulfillJson,
  seedDreamSession,
  setupWaveABaseRoutes,
  type MockBadgePayload,
} from './helpers/waveAFixtures';

test.use({ viewport: { width: 390, height: 812 } });

const ADMIN_BADGES: MockBadgePayload = {
  notificationBell: { unreadTotal: 1 },
  homeNotices: {
    parentUrgentCard: null,
    teacherScheduleNotice: null,
  },
  opsBadges: {
    dailyDispatch: true,
    courseOrders: false,
    refundOrders: false,
    monitorTransferSubmit: false,
    adminTransferAudit: false,
    weeklySettlements: false,
    abnormalRollback: false,
  },
  serverTime: '2026-12-01T01:00:00.000Z',
};

const TEACHER_BADGES: MockBadgePayload = {
  notificationBell: { unreadTotal: 0 },
  homeNotices: {
    parentUrgentCard: null,
    teacherScheduleNotice: null,
  },
  opsBadges: null,
  serverTime: '2026-12-01T01:00:00.000Z',
};

const WEEK_DATES = [
  '2026-11-30',
  '2026-12-01',
  '2026-12-02',
  '2026-12-03',
  '2026-12-04',
  '2026-12-05',
  '2026-12-06',
];

function buildCalendarWeekGrid(weekInCycle = 1, cycleIndex = 0) {
  const days = WEEK_DATES.map((lessonDate, idx) => {
    const cells: Record<string, unknown> = {
      '08:00': {
        lessonDate,
        slotStartAt: '08:00',
        slotEndAt: '08:30',
        color: 'GREEN_OPEN',
        spanRows: 1,
      },
      '09:00':
        idx === 1
          ? {
              lessonDate,
              slotStartAt: '09:00',
              slotEndAt: '09:30',
              color: 'ORANGE_FIXED',
              spanRows: 1,
              timeslotId: 'ts_booked_01',
              orderId: 'ord_00000001',
              scheduleKind: 'FIXED',
              leaveState: 'NONE',
              studentProfileId: 'stu_00000001',
              classShortName: 'AliceL8',
              monitorDisplayName: 'Monitor Leo',
            }
          : {
              lessonDate,
              slotStartAt: '09:00',
              slotEndAt: '09:30',
              color: 'GRAY_OFF',
              spanRows: 1,
            },
    };
    return {
      lessonDate,
      weekday: idx + 1,
      cells,
    };
  });

  return {
    weekStartDate: weekInCycle === 2 ? '2026-12-07' : '2026-11-30',
    weekEndDate: weekInCycle === 2 ? '2026-12-13' : '2026-12-06',
    cycleIndex,
    weekInCycle,
    minTimeSlot: '08:00',
    maxTimeSlot: '09:30',
    visibleTimeSlots: ['08:00', '09:00'],
    foldedGaps: [],
    days,
    pendingPriceSchedule: null,
    resignationDate: null,
  };
}

async function setupM3AdminMocks(
  page: Page,
  options?: {
    onCalendarRequest?: (url: URL) => void;
    onDispatchRequest?: (url: URL) => void;
  }
): Promise<void> {
  const ctx = buildContextForRole('permanentAdmin');
  await seedDreamSession(page, ctx);

  await page.route('**/api/dream/v1/admin/teachers**', (route) =>
    fulfillJson(route, 200, {
      data: [
        {
          id: 'tch_00000001',
          displayName: 'Teacher Emma',
          status: 'ACTIVE',
          priceTierPoints: 80,
        },
      ],
    })
  );

  await page.route('**/api/dream/v1/admin/students**', (route) =>
    fulfillJson(route, 200, {
      data: [{ id: 'stu_00000001', nickname: 'AliceL8' }],
    })
  );

  await page.route('**/api/dream/v1/classes**', (route) =>
    fulfillJson(route, 200, {
      data: [{ id: 'cls_00000001', name: 'Phonics G1', shortName: 'Phonics' }],
    })
  );

  await page.route('**/api/dream/v1/admin/monitors**', (route) =>
    fulfillJson(route, 200, {
      data: [{ id: 'mon_00000001', accountId: 'acc_mon00001', displayName: 'Monitor Leo', status: 'ACTIVE' }],
    })
  );

  await page.route('**/api/dream/v1/admin/price-tiers**', (route) =>
    fulfillJson(route, 200, {
      data: [
        { id: 'pt_80', points: 80, status: 'ACTIVE' },
        { id: 'pt_100', points: 100, status: 'ACTIVE' },
      ],
    })
  );

  await page.route('**/api/dream/v1/calendar/teacher-week**', (route) => {
    const url = new URL(route.request().url());
    options?.onCalendarRequest?.(url);
    const weekIndex = Number(url.searchParams.get('weekIndex') || '1');
    const cycleOffset = Number(url.searchParams.get('cycleOffset') || '0');
    return fulfillJson(route, 200, buildCalendarWeekGrid(weekIndex, cycleOffset));
  });

  await page.route('**/api/dream/v1/calendar/today-dispatch**', (route) => {
    const url = new URL(route.request().url());
    options?.onDispatchRequest?.(url);
    const dayOffset = Number(url.searchParams.get('dayOffset') || '0');
    const viewMode = (url.searchParams.get('viewMode') || 'TEACHER') as 'TEACHER' | 'STUDENT_CLASS';
    const scope = (url.searchParams.get('scope') || 'MANAGED') as 'MANAGED' | 'ALL';
    const onlyAnomaly = url.searchParams.get('onlyAnomaly') === 'true';
    const lessonDate = dayOffset === 1 ? '2026-12-02' : '2026-12-01';

    const anomalyItem = {
      timeslotId: 'ts_anom_01',
      lessonDate,
      slotStartAt: '10:00',
      slotEndAt: '10:30',
      lessonStartAt: `${lessonDate}T02:00:00.000Z`,
      lessonEndAt: `${lessonDate}T02:30:00.000Z`,
      slotKind: 'ONE_ON_ONE',
      status: 'SCHEDULED',
      leaveState: 'PENDING_REASSIGN',
      originalTeacherId: 'tch_00000001',
      currentTeacherId: 'tch_00000001',
      originalTeacherName: 'Teacher Emma',
      currentTeacherName: 'Teacher Emma',
      studentProfileId: 'stu_00000001',
      studentNickname: 'AliceL8',
      classId: null,
      monitorProfileId: 'mon_00000001',
      monitorDisplayName: 'Monitor Leo',
      anomalyType: 'PENDING_REASSIGN',
    };

    const normalItem = {
      timeslotId: 'ts_norm_01',
      lessonDate,
      slotStartAt: '14:00',
      slotEndAt: '14:30',
      lessonStartAt: `${lessonDate}T06:00:00.000Z`,
      lessonEndAt: `${lessonDate}T06:30:00.000Z`,
      slotKind: 'ONE_ON_ONE',
      status: 'SCHEDULED',
      leaveState: 'NONE',
      originalTeacherId: 'tch_00000002',
      currentTeacherId: 'tch_00000002',
      originalTeacherName: 'Teacher Mia',
      currentTeacherName: 'Teacher Mia',
      studentProfileId: 'stu_00000002',
      studentNickname: 'LeoK9',
      classId: null,
      monitorProfileId: 'mon_00000001',
      monitorDisplayName: 'Monitor Leo',
      anomalyType: null,
    };

    const visibleTimeSlots = ['09:30', '10:00', '10:30', '13:30', '14:00', '14:30'];
    const buildEmptyCells = () =>
      Object.fromEntries(
        visibleTimeSlots.map((hm) => [
          hm,
          {
            lessonDate,
            slotStartAt: hm,
            slotEndAt: hm,
            color: 'GREEN_OPEN',
            spanRows: 1,
          },
        ])
      );

    const emmaCells = buildEmptyCells();
    emmaCells['10:00'] = {
      lessonDate,
      slotStartAt: '10:00',
      slotEndAt: '10:30',
      color: 'RED_LEAVE_PENDING',
      spanRows: 1,
      timeslotId: 'ts_anom_01',
      slotKind: 'ONE_ON_ONE',
      scheduleKind: 'FIXED',
      status: 'SCHEDULED',
      leaveState: 'PENDING_REASSIGN',
      originalTeacherId: 'tch_00000001',
      currentTeacherId: 'tch_00000001',
      originalTeacherName: 'Teacher Emma',
      currentTeacherName: 'Teacher Emma',
      studentProfileId: 'stu_00000001',
      studentNickname: 'AliceL8',
      monitorProfileId: 'mon_00000001',
      monitorDisplayName: 'Monitor Leo',
      anomalyType: 'PENDING_REASSIGN',
    };

    const miaCells = buildEmptyCells();
    miaCells['14:00'] = {
      lessonDate,
      slotStartAt: '14:00',
      slotEndAt: '14:30',
      color: 'ORANGE_FIXED',
      spanRows: 1,
      timeslotId: 'ts_norm_01',
      slotKind: 'ONE_ON_ONE',
      scheduleKind: 'FIXED',
      status: 'SCHEDULED',
      leaveState: 'NONE',
      originalTeacherId: 'tch_00000002',
      currentTeacherId: 'tch_00000002',
      originalTeacherName: 'Teacher Mia',
      currentTeacherName: 'Teacher Mia',
      studentProfileId: 'stu_00000002',
      studentNickname: 'LeoK9',
      monitorProfileId: 'mon_00000001',
      monitorDisplayName: 'Monitor Leo',
      anomalyType: null,
    };

    const allTeachers = [
      {
        teacherId: 'tch_00000001',
        displayName: 'Teacher Emma',
        shortName: 'Emma',
        monitorProfileId: 'mon_00000001',
        monitorDisplayName: 'Monitor Leo',
        priceTierPoints: 80,
        weeklyBookedCount: 4,
        isManagedByActor: true,
        abnormalCount: 1,
        earliestAbnormalSlot: '10:00',
        cells: emmaCells,
      },
      {
        teacherId: 'tch_00000002',
        displayName: 'Teacher Mia',
        shortName: 'Mia',
        monitorProfileId: 'mon_00000001',
        monitorDisplayName: 'Monitor Leo',
        priceTierPoints: 80,
        weeklyBookedCount: 2,
        isManagedByActor: true,
        abnormalCount: 0,
        earliestAbnormalSlot: null,
        cells: miaCells,
      },
    ];

    const allStudents = [
      {
        studentProfileId: 'stu_00000001',
        nickname: 'AliceL8',
        monitorProfileId: 'mon_00000001',
        monitorDisplayName: 'Monitor Leo',
        abnormalCount: 1,
        earliestAbnormalSlot: '10:00',
        cells: { '10:00': emmaCells['10:00'] },
      },
      {
        studentProfileId: 'stu_00000002',
        nickname: 'LeoK9',
        monitorProfileId: 'mon_00000001',
        monitorDisplayName: 'Monitor Leo',
        abnormalCount: 0,
        earliestAbnormalSlot: null,
        cells: { '14:00': miaCells['14:00'] },
      },
    ];

    return fulfillJson(route, 200, {
      lessonDate,
      dayOffset,
      isReadOnlyHistory: dayOffset === -1,
      viewMode,
      serverNowUtc8: `${lessonDate}T09:30:00+08:00`,
      serverNowHm: '09:30',
      scope,
      visibleTimeSlots,
      teachers: onlyAnomaly ? allTeachers.filter((t) => t.abnormalCount > 0) : allTeachers,
      students: onlyAnomaly ? allStudents.filter((s) => s.abnormalCount > 0) : allStudents,
      groupClasses: [],
      anomalies: [anomalyItem],
      items: onlyAnomaly ? [anomalyItem] : [anomalyItem, normalItem],
    });
  });

  await page.route('**/api/dream/v1/scheduling/availability-board**', (route) =>
    fulfillJson(route, 200, {
      dateFrom: '2026-12-01',
      dateTo: '2026-12-07',
      mode: 'TEMP',
      teachers: [
        {
          teacherId: 'tch_00000001',
          displayName: 'Teacher Emma',
          priceTierPoints: 80,
          monitorProfileId: 'mon_00000001',
          resignationDate: null,
          openSlotCount: 6,
          matchScore: 95,
          availableByDate: {
            '2026-12-01': ['08:00', '08:30'],
            '2026-12-02': ['09:00'],
          },
        },
      ],
    })
  );

  await page.route('**/api/dream/v1/attendance/operation-records**', (route) =>
    fulfillJson(route, 200, {
      items: [
        {
          id: 'opr_00000001',
          operatorId: 'acc_adm_pri1',
          operatorName: 'Sarah',
          operatorRole: 'admin',
          actionType: 'ASSIGN_SUB',
          targetSummary: '2026-12-01 09:00 · AliceL8',
          detailSummary: 'Teacher Emma -> Teacher Mia',
          responsibleTeacherId: 'tch_00000001',
          isUnder3h: true,
          isCrossGroupRescue: true,
          isCrossHighTier: true,
          origOwnerName: 'Monitor Leo',
          reason: 'Teacher sick leave',
          createdAt: '2026-12-01T08:30:00.000Z',
          navigation: {
            studentProfileId: 'stu_00000001',
            timeslotId: 'ts_00000001',
            lessonDate: '2026-12-01',
          },
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    })
  );

  await setupWaveABaseRoutes(page, ctx, ADMIN_BADGES);
}

test.describe('Wave B M3A/M3D Calendar, Scheduling & M3B Attendance E2E', () => {
  test('Admin /admin/schedule renders 7-column grid, 4-week cycle nav, and M3B action drawer on booked cell click', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const requestedUrls: string[] = [];
    await setupM3AdminMocks(page, {
      onCalendarRequest: (url) => requestedUrls.push(url.search),
    });

    await page.goto('/admin/schedule');

    // 7-column header dates rendered
    for (const dateStr of WEEK_DATES) {
      await expect(page.getByText(dateStr.slice(5), { exact: true })).toBeVisible();
    }

    // 4-week cycle navigation
    await expect(page.getByRole('button', { name: /上一轮|Prev Cycle/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /下一轮|Next Cycle/i })).toBeVisible();
    await page.getByRole('tab', { name: /第 2 周|Week 2/i }).click();
    await expect
      .poll(() => requestedUrls.some((qs) => qs.includes('weekIndex=2')))
      .toBe(true);

    // Click booked cell to open DreamBottomSheet with M3B actions
    await page.getByRole('button', { name: 'AliceL8' }).click();
    await expect(page.getByText('2026-12-01 09:00-09:30')).toBeVisible();
    await expect(
      page.getByRole('button', { name: /1v1 请假退期待排|1v1 Leave/i })
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /同师挪位|Same-Teacher Reschedule/i })
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /更换上课学员|Change Student/i })
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /一步指派代课|One-Step Substitute/i })
    ).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('/dispatch/today supports multi-column grid, 5-day tabs, view mode switch, and anomaly toggle', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const dispatchQueries: string[] = [];
    await setupM3AdminMocks(page, {
      onDispatchRequest: (url) => dispatchQueries.push(url.search),
    });

    await page.goto('/dispatch/today');

    await expect(page.getByTestId('dispatch-col-tch_00000001')).toBeVisible();
    await expect(page.getByTestId('dispatch-col-tch_00000002')).toBeVisible();
    await expect(page.getByText('10:00').first()).toBeVisible();
    await expect(page.getByText('LeoK9').first()).toBeVisible();

    // 5-day tabs
    await page.getByRole('tab', { name: /明天|Tomorrow/i }).click();
    await expect
      .poll(() => dispatchQueries.some((qs) => qs.includes('dayOffset=1')))
      .toBe(true);

    // View mode switch
    await page.getByRole('tab', { name: /学员|Student/i }).click();
    await expect
      .poll(() => dispatchQueries.some((qs) => qs.includes('viewMode=STUDENT_CLASS')))
      .toBe(true);
    await expect(page.getByTestId('dispatch-col-stu_00000001')).toBeVisible();
    await expect(page.getByTestId('dispatch-col-stu_00000002')).toBeVisible();

    // Anomaly toggle
    await page.getByRole('tab', { name: /异常|Alerts/i }).click();
    await expect
      .poll(() => dispatchQueries.some((qs) => qs.includes('onlyAnomaly=true')))
      .toBe(true);
    await expect(page.getByTestId('dispatch-col-stu_00000001')).toBeVisible();
    await expect(page.getByTestId('dispatch-col-stu_00000002')).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test('/scheduling/availability renders candidate teachers and navigates to booking calendar', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await setupM3AdminMocks(page);
    await page.goto('/scheduling/availability');

    await expect(page.getByText('Teacher Emma')).toBeVisible();
    await expect(page.getByText(/95/)).toBeVisible();

    await page.getByRole('button', { name: /进入课表排课|Open Calendar/i }).click();
    await expect(page).toHaveURL(/\/calendar\?teacherId=tch_00000001&mode=TEMP/);

    expect(pageErrors).toEqual([]);
  });

  test('/admin/operation-records renders read-only audit records', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await setupM3AdminMocks(page);
    await page.goto('/admin/operation-records');

    await expect(page.getByText('2026-12-01 09:00 · AliceL8')).toBeVisible();
    await expect(page.getByText('Teacher Emma -> Teacher Mia')).toBeVisible();
    await expect(page.getByText(/指派代课|Assign Sub/i)).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('/teacher/teaching-history displays 3 pure count stats, zero rate/money, and opens rules modal', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const ctx = buildContextForRole('teacher');
    await seedDreamSession(page, ctx);

    await page.route('**/api/dream/v1/teacher/teaching-history**', (route) =>
      fulfillJson(route, 200, {
        items: [
          {
            groupKey: '2026-12-01|09:00|stu_00000001',
            lessonDate: '2026-12-01',
            startSlot: '09:00',
            endSlot: '10:00',
            slotCount: 2,
            timeslotIds: ['ts_1', 'ts_2'],
            primaryTimeslotId: 'ts_1',
            slotKind: 'ONE_ON_ONE',
            studentProfileId: 'stu_00000001',
            classId: null,
            fulfillmentType: 'NORMAL',
            status: 'COMPLETED',
            isEditable: true,
            completedAt: '2026-12-01T10:00:00.000Z',
            studentNote: 'Great pronunciation',
            processNote: 'Completed Unit 2',
          },
        ],
        totalGrouped: 1,
        hasMore: false,
        summaryStats: {
          normalCount: 12,
          subCoverCount: 3,
          subbedCount: 1,
        },
      })
    );

    await setupWaveABaseRoutes(page, ctx, TEACHER_BADGES);
    await page.goto('/teacher/teaching-history');

    await expect(page.getByText('12', { exact: true })).toBeVisible();
    await expect(page.getByText('1', { exact: true })).toBeVisible();
    await expect(page.getByText('0', { exact: true })).toBeVisible();
    await expect(page.getByText('2026-12-01 · 09:00 - 10:00')).toBeVisible();

    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toMatch(/¥|\$|单价|试算|积分|Pts/);

    // Open ⓘ rules modal
    await page.getByRole('button', { name: /规则|Rules/i }).click();
    await expect(
      page.getByRole('heading', { name: /授课历史规则说明|Teaching History Rules/i })
    ).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('P0: M3B one-step substitute handles 409 conflict error UI, resets loading, and succeeds on retry', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.clock.install({ time: new Date('2026-11-30T08:00:00+08:00') });
    await setupM3AdminMocks(page);

    await page.route('**/api/dream/v1/substitution/candidates**', (route) =>
      fulfillJson(route, 200, {
        candidates: [
          {
            teacherId: 'tch_00000002',
            displayName: 'Teacher Leo',
            hasTaughtBefore: false,
            weeklyBookedCount: 3,
            tierDelta: 0,
            isCrossHighTier: false,
          },
        ],
        unavailableCandidates: [],
      })
    );

    let subAttempts = 0;
    const submittedPayloads: Array<Record<string, unknown>> = [];
    await page.route('**/api/dream/v1/substitution/one-step', async (route) => {
      subAttempts += 1;
      submittedPayloads.push(route.request().postDataJSON() as Record<string, unknown>);
      if (subAttempts === 1) {
        return fulfillJson(route, 409, {
          success: false,
          error: {
            code: 'TEACHER_BUSY',
            message: 'Substitute teacher already booked at this slot',
          },
        });
      }
      return fulfillJson(route, 200, {
        success: true,
        data: { ticketId: 'sub_ticket_01', status: 'ASSIGNED' },
      });
    });

    await page.goto('/calendar');
    await page.getByRole('button', { name: 'AliceL8' }).click();

    await page.getByRole('button', { name: /一步指派代课|One-Step Substitute/i }).click();
    await page.getByRole('button', { name: /智能筛师|Find Candidates/i }).click();
    await page.getByRole('button', { name: /Teacher Leo/i }).click();
    await page.getByPlaceholder(/请填写原因说明|Enter reason/i).fill('原老师临时请假');

    const submitBtn = page.getByRole('button', { name: /^(提交|Submit)$/ });

    // First submit -> 409 conflict
    const firstSubPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/dream/v1/substitution/one-step' &&
        res.request().method() === 'POST'
    );
    await submitBtn.click();
    const firstSubRes = await firstSubPromise;
    expect(firstSubRes.status()).toBe(409);

    await expect(page.getByText('Substitute teacher already booked at this slot')).toBeVisible();
    await expect(submitBtn).toBeEnabled();

    // Retry submit -> 200 success
    const retrySubPromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/dream/v1/substitution/one-step' &&
        res.request().method() === 'POST'
    );
    await submitBtn.click();
    const retrySubRes = await retrySubPromise;
    expect(retrySubRes.status()).toBe(200);
    expect(submittedPayloads).toHaveLength(2);
    expect(submittedPayloads[1]).toMatchObject({
      subTeacherId: 'tch_00000002',
      reason: '原老师临时请假',
    });

    await expect(page.getByText('Substitute teacher already booked at this slot')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('P0: M3B 1v1 leave handles 500 server error, preserves drawer state, and succeeds on retry', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.clock.install({ time: new Date('2026-11-30T08:00:00+08:00') });
    await setupM3AdminMocks(page);

    let leaveAttempts = 0;
    const leavePayloads: Array<Record<string, unknown>> = [];
    await page.route('**/api/dream/v1/attendance/1v1-leave', async (route) => {
      leaveAttempts += 1;
      leavePayloads.push(route.request().postDataJSON() as Record<string, unknown>);
      if (leaveAttempts === 1) {
        return fulfillJson(route, 500, {
          success: false,
          error: {
            code: 'INTERNAL_ERROR',
            message: 'Temporary attendance service failure',
          },
        });
      }
      return fulfillJson(route, 200, {
        success: true,
        data: { releasedCount: 1 },
      });
    });

    await page.goto('/calendar');
    await page.getByRole('button', { name: 'AliceL8' }).click();

    await page.getByRole('button', { name: /1v1 请假退期待排|1v1 Leave/i }).click();
    await page.getByPlaceholder(/请填写原因说明|Enter reason/i).fill('学员生病请假');

    const submitBtn = page.getByRole('button', { name: /^(提交|Submit)$/ });

    // First submit -> 500
    const firstLeavePromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/dream/v1/attendance/1v1-leave' &&
        res.request().method() === 'POST'
    );
    await submitBtn.click();
    const firstLeaveRes = await firstLeavePromise;
    expect(firstLeaveRes.status()).toBe(500);

    await expect(page.getByText('Temporary attendance service failure')).toBeVisible();
    await expect(submitBtn).toBeEnabled();

    // Retry submit -> 200
    const retryLeavePromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/dream/v1/attendance/1v1-leave' &&
        res.request().method() === 'POST'
    );
    await submitBtn.click();
    const retryLeaveRes = await retryLeavePromise;
    expect(retryLeaveRes.status()).toBe(200);
    expect(leavePayloads).toHaveLength(2);
    expect(leavePayloads[1]).toMatchObject({
      reason: '学员生病请假',
    });

    await expect(page.getByText('Temporary attendance service failure')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
});
