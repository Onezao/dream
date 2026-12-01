/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  DAILY_CLOSE_LESSONS_CRON,
  DAILY_CLOSE_LESSONS_JOB_KEY,
} from '../src/jobs/dailyCloseLessons.job.js';
import {
  WEEKLY_MONDAY_PIPELINE_CRON,
  WEEKLY_MONDAY_PIPELINE_JOB_KEY,
  WEEKLY_MONDAY_SALARY_GENERATION_CRON,
  WEEKLY_MONDAY_SALARY_GENERATION_JOB_KEY,
  WEEKLY_MONDAY_TRANSFER_GENERATION_CRON,
  WEEKLY_MONDAY_TRANSFER_GENERATION_JOB_KEY,
  WEEKLY_MONDAY_TRANSFER_REMIND_CRON,
  WEEKLY_MONDAY_TRANSFER_REMIND_JOB_KEY,
} from '../src/jobs/weeklyMondayPipeline.job.js';
import {
  WEEKLY_TUESDAY_RELEASE_CRON,
  WEEKLY_TUESDAY_RELEASE_JOB_KEY,
} from '../src/jobs/weeklyTuesdayRelease.job.js';
import { createJobRegistry } from '../src/scheduler.js';

describe('M5 Settlement Worker Jobs', () => {
  it('registers all M5 cron expressions with Asia/Shanghai schedules', () => {
    expect(DAILY_CLOSE_LESSONS_CRON).toBe('0 2 * * *');
    expect(WEEKLY_MONDAY_SALARY_GENERATION_CRON).toBe('0 3 * * 1');
    expect(WEEKLY_MONDAY_TRANSFER_GENERATION_CRON).toBe('30 3 * * 1');
    expect(WEEKLY_MONDAY_TRANSFER_REMIND_CRON).toBe('0 8 * * 1');
    expect(WEEKLY_MONDAY_PIPELINE_CRON).toBe('30 8 * * 1');
    expect(WEEKLY_TUESDAY_RELEASE_CRON).toBe('0 20 * * 2');
  });

  it('executes dailyCloseLessons, monday salary/transfer/remind, and tuesday auto-release handlers', async () => {
    const closePreviousDayLessons = jest.fn(async () => ({
      targetDate: '2026-04-05',
      closedCount: 12,
      closedTimeslotIds: ['ts_1', 'ts_2'],
    }));
    const generateWeeklyReports = jest.fn(async () => ({
      weekStartDate: '2026-03-30',
      weekEndDate: '2026-04-05',
      isoWeekCode: '2026-W14',
      createdReports: [],
      skippedTeacherIds: [],
    }));
    const autoReleaseTuesdayDrafts = jest.fn(async () => []);
    const generateWeeklyDrafts = jest.fn(async () => ({
      weekStartDate: '2026-03-30',
      weekEndDate: '2026-04-05',
      createdOrders: [],
      skippedHolders: [],
    }));
    const remindPendingWeeklyDrafts = jest.fn(async () => ({
      remindedCount: 1,
      orderIds: ['tr_001'],
    }));

    const registry = createJobRegistry({
      dailyCloseLessonService: { closePreviousDayLessons },
      teacherSalaryService: { generateWeeklyReports, autoReleaseTuesdayDrafts },
      transferCollectionService: { generateWeeklyDrafts },
      weeklyMondayTransferRemindPort: { remindPendingWeeklyDrafts },
    });

    const scheduledAt = new Date('2026-04-06T00:00:00.000Z');
    const ctx = {
      scheduledAt,
      taskId: 'task_1',
      cronName: 'test',
      traceId: 'trace_1',
      idempotencyKey: null,
    };

    const closeRes = await registry.executeJob(DAILY_CLOSE_LESSONS_JOB_KEY, ctx);
    expect(closePreviousDayLessons).toHaveBeenCalledWith(scheduledAt);
    expect(closeRes).toEqual({
      targetDate: '2026-04-05',
      closedCount: 12,
      closedTimeslotIds: ['ts_1', 'ts_2'],
    });

    await registry.executeJob(WEEKLY_MONDAY_SALARY_GENERATION_JOB_KEY, ctx);
    expect(generateWeeklyReports).toHaveBeenCalledWith(scheduledAt);

    await registry.executeJob(WEEKLY_MONDAY_TRANSFER_GENERATION_JOB_KEY, ctx);
    expect(generateWeeklyDrafts).toHaveBeenCalledWith(scheduledAt);

    const remindRes = await registry.executeJob(WEEKLY_MONDAY_TRANSFER_REMIND_JOB_KEY, ctx);
    expect(remindPendingWeeklyDrafts).toHaveBeenCalledWith(scheduledAt);
    expect(remindRes).toMatchObject({
      remindedCount: 1,
      orderIds: ['tr_001'],
    });

    const tueRes = await registry.executeJob(WEEKLY_TUESDAY_RELEASE_JOB_KEY, ctx);
    expect(autoReleaseTuesdayDrafts).toHaveBeenCalledTimes(1);
    expect(tueRes).toMatchObject({ releasedCount: 0, releasedReportIds: [] });

    expect(registry.getJob(WEEKLY_MONDAY_PIPELINE_JOB_KEY)?.expression).toBe('30 8 * * 1');
  });
});
