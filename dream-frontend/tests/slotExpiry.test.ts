/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  computeServerOffsetMs,
  extractPostStartConfirmDetails,
  getEstimatedServerNowMs,
  isPostStartOperationRecord,
  isSlotExpiredUtc8,
  resolveEffectiveEmptyColor,
} from '../src/utils/slotExpiry';
import {
  hydrateCalendarWeekGrid,
  hydrateTodayDispatch,
  type CompactCalendarWeekGridPayload,
  type CompactTodayDispatchPayload,
} from '../src/utils/calendarHydration';
import { M3_SCHEDULING_ERROR_CODES } from '../src/utils/apiError';
import { checkCellBookable } from '../src/utils/schedulingStep2';
import type { CalendarWeekGridDto } from '../src/api/calendar';

describe('slotExpiry helpers', () => {
  it('computes server clock offset and estimates server time', () => {
    const deviceNow = 1_700_000_000_000;
    const serverNow = deviceNow + 45_000;
    const offset = computeServerOffsetMs(serverNow, deviceNow);
    expect(offset).toBe(45_000);
    expect(getEstimatedServerNowMs(offset, deviceNow + 10_000)).toBe(serverNow + 10_000);
  });

  it('evaluates UTC+8 exact slot start boundary', () => {
    // 2026-12-20 10:00:00+08:00 === 2026-12-20 02:00:00Z
    const exactStartMs = Date.parse('2026-12-20T02:00:00Z');
    expect(isSlotExpiredUtc8('2026-12-20', '10:00', exactStartMs - 1)).toBe(false);
    expect(isSlotExpiredUtc8('2026-12-20', '10:00', exactStartMs)).toBe(true);
    expect(isSlotExpiredUtc8('2026-12-20', '10:00', exactStartMs + 60_000)).toBe(true);
  });

  it('flips expired no-lesson cells across hour/half-hour boundaries while preserving holds and lessons', () => {
    const beforeMs = Date.parse('2026-12-20T01:59:59Z'); // 09:59:59+08:00
    const afterMs = Date.parse('2026-12-20T02:00:00Z'); // 10:00:00+08:00

    for (const color of ['GREEN_OPEN', 'GRAY_OFF', 'RED_LEAVE', 'GRAY_LOCKED'] as const) {
      expect(resolveEffectiveEmptyColor(color, '2026-12-20', '10:00', beforeMs, false)).toBe(color);
      expect(resolveEffectiveEmptyColor(color, '2026-12-20', '10:00', afterMs, false)).toBe(
        'GRAY_EXPIRED'
      );
    }

    expect(resolveEffectiveEmptyColor('RENEWAL_HOLD', '2026-12-20', '10:00', afterMs, false)).toBe(
      'RENEWAL_HOLD'
    );
    expect(resolveEffectiveEmptyColor('GREEN_OPEN', '2026-12-20', '10:00', afterMs, true)).toBe(
      'GREEN_OPEN'
    );
    expect(resolveEffectiveEmptyColor('ORANGE_FIXED', '2026-12-20', '10:00', afterMs, true)).toBe(
      'ORANGE_FIXED'
    );
  });

  it('extracts POST_START_CONFIRM_REQUIRED details and detects postStart operation records', () => {
    const details = extractPostStartConfirmDetails({
      response: {
        status: 409,
        data: {
          code: 'POST_START_CONFIRM_REQUIRED',
          details: { minutesSinceStart: 17.8, timeslotIds: ['ts1', 'ts2'] },
        },
      },
    });
    expect(details).toEqual({ minutesSinceStart: 17, timeslotIds: ['ts1', 'ts2'] });
    expect(extractPostStartConfirmDetails({ response: { data: { code: 'OTHER' } } })).toBeNull();

    expect(isPostStartOperationRecord({ contextJson: { postStart: true } })).toBe(true);
    expect(isPostStartOperationRecord({ context_json: { postStart: true } })).toBe(true);
    expect(isPostStartOperationRecord({ contextJson: { postStart: false } })).toBe(false);
    expect(isPostStartOperationRecord({})).toBe(false);
  });

  it('includes SLOT_EXPIRED and POST_START_CONFIRM_REQUIRED in known error codes', () => {
    expect(M3_SCHEDULING_ERROR_CODES).toContain('SLOT_EXPIRED');
    expect(M3_SCHEDULING_ERROR_CODES).toContain('POST_START_CONFIRM_REQUIRED');
  });

  it('preserves GRAY_EXPIRED and serverNowMs through compact calendar hydration', () => {
    const serverNowMs = Date.parse('2026-12-20T02:05:00Z');
    const compactWeek: CompactCalendarWeekGridPayload = {
      compactVersion: 1,
      weekStartDate: '2026-12-14',
      weekEndDate: '2026-12-20',
      cycleIndex: 12,
      weekInCycle: 1,
      minTimeSlot: '10:00',
      maxTimeSlot: '11:00',
      visibleTimeSlots: ['10:00', '10:30'],
      foldedGaps: [],
      serverNowMs,
      days: [
        {
          lessonDate: '2026-12-20',
          weekday: 7,
          cells: {
            '10:00': { color: 'GRAY_EXPIRED' },
            '10:30': { color: 'GREEN_OPEN' },
          },
        },
      ],
    };

    const hydratedWeek = hydrateCalendarWeekGrid(compactWeek);
    expect(hydratedWeek.serverNowMs).toBe(serverNowMs);
    expect(hydratedWeek.days[0].cells['10:00'].color).toBe('GRAY_EXPIRED');
    expect(hydratedWeek.days[0].cells['10:30'].color).toBe('GREEN_OPEN');

    const compactDispatch: CompactTodayDispatchPayload = {
      compactVersion: 1,
      lessonDate: '2026-12-20',
      dayOffset: 0,
      isReadOnlyHistory: false,
      viewMode: 'TEACHER',
      serverNowUtc8: '2026-12-20T10:05:00+08:00',
      serverNowHm: '10:05',
      serverNowMs,
      scope: 'MANAGED',
      visibleTimeSlots: ['10:00'],
      teachers: [
        {
          teacherId: 't1',
          displayName: 'Teacher One',
          shortName: 'T1',
          monitorProfileId: 'm1',
          monitorDisplayName: 'M1',
          priceTierPoints: 100,
          weeklyBookedCount: 1,
          isManagedByActor: true,
          abnormalCount: 0,
          earliestAbnormalSlot: null,
          cells: {
            '10:00': { color: 'GRAY_EXPIRED' },
          },
        },
      ],
      students: [],
      groupClasses: [],
      anomalies: [],
    };

    const hydratedDispatch = hydrateTodayDispatch(compactDispatch);
    expect(hydratedDispatch.serverNowMs).toBe(serverNowMs);
    expect(hydratedDispatch.teachers[0].cells['10:00'].color).toBe('GRAY_EXPIRED');
  });

  it('treats GRAY_EXPIRED as unbookable in checkCellBookable', () => {
    const grid: CalendarWeekGridDto = {
      weekStartDate: '2026-12-14',
      weekEndDate: '2026-12-20',
      cycleIndex: 12,
      weekInCycle: 1,
      minTimeSlot: '10:00',
      maxTimeSlot: '11:00',
      visibleTimeSlots: ['10:00'],
      foldedGaps: [],
      serverNowMs: Date.parse('2026-12-20T02:05:00Z'),
      days: [
        {
          lessonDate: '2026-12-21',
          weekday: 1,
          cells: {
            '10:00': {
              lessonDate: '2026-12-21',
              slotStartAt: '10:00',
              slotEndAt: '10:30',
              color: 'GRAY_EXPIRED',
              spanRows: 1,
            },
          },
        },
      ],
    };

    const result = checkCellBookable(grid, '2026-12-21', '10:00', false, false, '2026-12-20', 'zh');
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('已过期时段');
  });
});
