/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  WeeklySalaryGenerationResult,
  WeeklyTransferGenerationResult,
} from '@topeetop/dream-core';
import type { JobExecutionContext } from './types.js';

export interface WeeklyMondayPipelineResult {
  generatedOrderCount: number;
  reservedHoldCount: number;
  skippedCount: number;
  executedAt: string;
}

export interface WeeklyMondayPipelinePort {
  runMondayAutoRenewalScan(nowUtc8: Date): Promise<{
    generatedOrderCount: number;
    reservedHoldCount: number;
    skippedCount: number;
  }>;
}

export interface WeeklyMondaySalaryPort {
  generateWeeklyReports(referenceDate?: Date): Promise<WeeklySalaryGenerationResult>;
}

export interface WeeklyMondayTransferPort {
  generateWeeklyDrafts(referenceDate?: Date): Promise<WeeklyTransferGenerationResult>;
}

export interface WeeklyMondayTransferRemindPort {
  remindPendingWeeklyDrafts(scheduledAt: Date): Promise<{
    remindedCount: number;
    orderIds: string[];
  }>;
}

export interface WeeklyMondayTransferRemindResult {
  remindedCount: number;
  orderIds: string[];
  executedAt: string;
}

export const WEEKLY_MONDAY_SALARY_GENERATION_JOB_KEY = 'weekly-monday-salary-generation';
export const WEEKLY_MONDAY_SALARY_GENERATION_CRON = '0 3 * * 1';
export const WEEKLY_MONDAY_SALARY_GENERATION_TIMEZONE = 'Asia/Shanghai';

export const WEEKLY_MONDAY_TRANSFER_GENERATION_JOB_KEY = 'weekly-monday-transfer-generation';
export const WEEKLY_MONDAY_TRANSFER_GENERATION_CRON = '30 3 * * 1';
export const WEEKLY_MONDAY_TRANSFER_GENERATION_TIMEZONE = 'Asia/Shanghai';

export const WEEKLY_MONDAY_TRANSFER_REMIND_JOB_KEY = 'weekly-monday-transfer-remind';
export const WEEKLY_MONDAY_TRANSFER_REMIND_CRON = '0 8 * * 1';
export const WEEKLY_MONDAY_TRANSFER_REMIND_TIMEZONE = 'Asia/Shanghai';

export const WEEKLY_MONDAY_PIPELINE_JOB_KEY = 'weekly-monday-pipeline';
export const WEEKLY_MONDAY_PIPELINE_CRON = '30 8 * * 1';
export const WEEKLY_MONDAY_PIPELINE_TIMEZONE = 'Asia/Shanghai';

/**
 * Monday 03:00 Asia/Shanghai: Generate M5B teacher weekly salary draft reports.
 */
export function createWeeklyMondaySalaryGenerationHandler(
  port?: WeeklyMondaySalaryPort | null,
  now: () => number = () => Date.now()
): (ctx?: JobExecutionContext) => Promise<WeeklySalaryGenerationResult | undefined> {
  return async (ctx?: JobExecutionContext) => {
    if (!port) {
      console.warn(
        '[WeeklyMondaySalary] teacherSalaryService is not initialized; skipping Monday 03:00 salary generation.'
      );
      return undefined;
    }
    const refDate = ctx?.scheduledAt ?? new Date(now());
    return port.generateWeeklyReports(refDate);
  };
}

/**
 * Monday 03:30 Asia/Shanghai: Generate M5A weekly transfer order drafts.
 */
export function createWeeklyMondayTransferGenerationHandler(
  port?: WeeklyMondayTransferPort | null,
  now: () => number = () => Date.now()
): (ctx?: JobExecutionContext) => Promise<WeeklyTransferGenerationResult | undefined> {
  return async (ctx?: JobExecutionContext) => {
    if (!port) {
      console.warn(
        '[WeeklyMondayTransfer] transferCollectionService is not initialized; skipping Monday 03:30 transfer generation.'
      );
      return undefined;
    }
    const refDate = ctx?.scheduledAt ?? new Date(now());
    return port.generateWeeklyDrafts(refDate);
  };
}

/**
 * Monday 08:00 Asia/Shanghai: Remind holders of regular WEEKLY DRAFT_PENDING_PAY transfer orders (excludes resignation orders).
 */
export function createWeeklyMondayTransferRemindHandler(
  port?: WeeklyMondayTransferRemindPort | null,
  now: () => number = () => Date.now()
): (ctx?: JobExecutionContext) => Promise<WeeklyMondayTransferRemindResult | undefined> {
  return async (ctx?: JobExecutionContext) => {
    if (!port) {
      console.warn(
        '[WeeklyMondayTransferRemind] transferRemindPort is not initialized; skipping Monday 08:00 reminder.'
      );
      return undefined;
    }

    const scheduledAt = ctx?.scheduledAt ?? new Date(now());
    const result = await port.remindPendingWeeklyDrafts(scheduledAt);
    return {
      remindedCount: result.remindedCount,
      orderIds: result.orderIds,
      executedAt: scheduledAt.toISOString(),
    };
  };
}

/**
 * Creates the Monday 08:30 Asia/Shanghai auto-renewal scan handler.
 */
export function createWeeklyMondayPipelineHandler(
  port?: WeeklyMondayPipelinePort | null,
  now: () => number = () => Date.now()
): (ctx?: JobExecutionContext) => Promise<WeeklyMondayPipelineResult | undefined> {
  return async (ctx?: JobExecutionContext) => {
    if (!port) {
      console.warn(
        '[WeeklyMondayPipeline] weeklyMondayPipelinePort is not initialized; skipping Monday 08:30 auto-renewal scan.'
      );
      return undefined;
    }

    const nowUtc8 = ctx?.scheduledAt ?? new Date(now());
    const result = await port.runMondayAutoRenewalScan(nowUtc8);
    return {
      generatedOrderCount: result.generatedOrderCount,
      reservedHoldCount: result.reservedHoldCount,
      skippedCount: result.skippedCount,
      executedAt: nowUtc8.toISOString(),
    };
  };
}
