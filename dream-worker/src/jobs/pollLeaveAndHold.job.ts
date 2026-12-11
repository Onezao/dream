/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { JobExecutionContext } from './types.js';

export interface PollLeaveAndHoldResult {
  releasedCount: number;
  exemptedProofPendingCount: number;
  releasedPendingSubstitutionCount: number;
  isMondaySweep: boolean;
  scannedAt: string;
}

export interface RenewalReminderResult {
  remindedCount: number;
  scannedAt: string;
}

export interface PendingSubstitutionReleasePort {
  releaseExpiredPendingSubstitutions(
    referenceNow?: Date
  ): Promise<{
    releasedTimeslotIds: string[];
  }>;
}

export interface PollLeaveAndHoldPort {
  releaseOverdueHolds(params: {
    nowUtc8: Date;
    isMondaySweep: boolean;
    exemptProofPending: boolean;
  }): Promise<{
    releasedCount: number;
    exemptedProofPendingCount: number;
  }>;
  releaseExpiredPendingSubstitutions?(
    referenceNow?: Date
  ): Promise<{
    releasedTimeslotIds: string[];
  }>;
}

export interface RenewalReminderPort {
  sendT24hRenewalReminders(nowUtc8: Date): Promise<{
    remindedCount: number;
  }>;
}

export const POLL_LEAVE_AND_HOLD_JOB_KEY = 'poll-leave-and-hold';
export const POLL_LEAVE_AND_HOLD_CRON = '*/10 * * * *';
export const POLL_LEAVE_AND_HOLD_TIMEZONE = 'Asia/Shanghai';

export const RENEWAL_REMINDER_JOB_KEY = 'renewal-t24h-reminder';
export const RENEWAL_REMINDER_CRON = '*/30 * * * *';
export const RENEWAL_REMINDER_TIMEZONE = 'Asia/Shanghai';

const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * Determines whether the given timestamp falls in the Monday 01:00–01:59 UTC+8 sweep window.
 */
export function isMondaySweepWindowUtc8(nowUtc8: Date): boolean {
  const shifted = new Date(nowUtc8.getTime() + UTC8_OFFSET_MS);
  const utcDay = shifted.getUTCDay(); // 1 = Monday
  const hour = shifted.getUTCHours();
  return utcDay === 1 && hour === 1;
}

/**
 * Creates the every-10-minutes handler that releases overdue HOLD/G-HOLD occupancies,
 * expires PENDING_REASSIGN 1v1 substitutions, and performs the Monday 01:00 UTC+8 sweep.
 */
export function createPollLeaveAndHoldHandler(
  port?: PollLeaveAndHoldPort | null,
  substitutionPortOrNow?: PendingSubstitutionReleasePort | null | (() => number),
  maybeNow: () => number = () => Date.now()
): (ctx?: JobExecutionContext) => Promise<PollLeaveAndHoldResult | undefined> {
  const substitutionPort =
    typeof substitutionPortOrNow === 'function' ? undefined : substitutionPortOrNow;
  const now = typeof substitutionPortOrNow === 'function' ? substitutionPortOrNow : maybeNow;

  return async (ctx?: JobExecutionContext) => {
    if (!port && !substitutionPort) {
      console.warn(
        '[PollLeaveAndHold] pollLeaveAndHoldPort is not initialized; skipping hold sweep.'
      );
      return undefined;
    }

    const nowUtc8 = ctx?.scheduledAt ?? new Date(now());
    const isMondaySweep = isMondaySweepWindowUtc8(nowUtc8);
    const holdResult = port
      ? await port.releaseOverdueHolds({
          nowUtc8,
          isMondaySweep,
          exemptProofPending: true,
        })
      : { releasedCount: 0, exemptedProofPendingCount: 0 };

    const subReleaser = substitutionPort?.releaseExpiredPendingSubstitutions
      ? (refNow: Date) => substitutionPort.releaseExpiredPendingSubstitutions(refNow)
      : port?.releaseExpiredPendingSubstitutions
        ? (refNow: Date) => port.releaseExpiredPendingSubstitutions!(refNow)
        : undefined;

    const subResult = subReleaser
      ? await subReleaser(nowUtc8)
      : { releasedTimeslotIds: [] };

    return {
      releasedCount: holdResult.releasedCount,
      exemptedProofPendingCount: holdResult.exemptedProofPendingCount,
      releasedPendingSubstitutionCount: subResult.releasedTimeslotIds.length,
      isMondaySweep,
      scannedAt: nowUtc8.toISOString(),
    };
  };
}

/**
 * Creates the every-30-minutes handler for T-24h renewal reminder notifications.
 */
export function createRenewalReminderHandler(
  port?: RenewalReminderPort | null,
  now: () => number = () => Date.now()
): (ctx?: JobExecutionContext) => Promise<RenewalReminderResult | undefined> {
  return async (ctx?: JobExecutionContext) => {
    if (!port) {
      console.warn(
        '[RenewalReminder] renewalReminderPort is not initialized; skipping T-24h reminders.'
      );
      return undefined;
    }

    const nowUtc8 = ctx?.scheduledAt ?? new Date(now());
    const result = await port.sendT24hRenewalReminders(nowUtc8);
    return {
      remindedCount: result.remindedCount,
      scannedAt: nowUtc8.toISOString(),
    };
  };
}
