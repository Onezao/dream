/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  computeServerOffsetMs,
  extractPostStartConfirmDetails,
  getEstimatedServerNowMs,
  isExpiredNoLessonSlot,
  isPostStartOperationRecord,
  isSlotExpiredUtc8,
  isSlotNearStartUtc8,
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

  it('flags slots starting strictly within 3 hours (0 < start - now < 3h)', () => {
    // 2026-12-20 10:00:00+08:00 === 2026-12-20 02:00:00Z
    const exactStartMs = Date.parse('2026-12-20T02:00:00Z');
    const hourMs = 3600_000;
    // Exactly 3 hours ahead -> no prompt
    expect(isSlotNearStartUtc8('2026-12-20', '10:00', exactStartMs - 3 * hourMs)).toBe(false);
    // 2 hours 59 minutes ahead -> prompt
    expect(isSlotNearStartUtc8('2026-12-20', '10:00', exactStartMs - (2 * hourMs + 59 * 60_000))).toBe(true);
    // 1 ms before the 3-hour boundary -> prompt
    expect(isSlotNearStartUtc8('2026-12-20', '10:00', exactStartMs - (3 * hourMs - 1))).toBe(true);
    // 1 ms before start -> prompt
    expect(isSlotNearStartUtc8('2026-12-20', '10:00', exactStartMs - 1)).toBe(true);
    // Exactly at start / already started -> no prompt
    expect(isSlotNearStartUtc8('2026-12-20', '10:00', exactStartMs)).toBe(false);
    expect(isSlotNearStartUtc8('2026-12-20', '10:00', exactStartMs + 1)).toBe(false);
    // Malformed / non-finite inputs -> false
    expect(isSlotNearStartUtc8('bad-date', '10:00', exactStartMs - hourMs)).toBe(false);
    expect(isSlotNearStartUtc8('2026-12-20', '25:00', exactStartMs - hourMs)).toBe(false);
    expect(isSlotNearStartUtc8('2026-12-20', '10:00', Number.NaN)).toBe(false);
  });

  it('flips ONLY expired no-lesson GREEN_OPEN to GRAY_EXPIRED while preserving all other colors and lessons', () => {
    const beforeMs = Date.parse('2026-12-20T01:59:59Z'); // 09:59:59+08:00
    const afterMs = Date.parse('2026-12-20T02:00:00Z'); // 10:00:00+08:00

    expect(resolveEffectiveEmptyColor('GREEN_OPEN', '2026-12-20', '10:00', beforeMs, false)).toBe(
      'GREEN_OPEN'
    );
    expect(resolveEffectiveEmptyColor('GREEN_OPEN', '2026-12-20', '10:00', afterMs, false)).toBe(
      'GRAY_EXPIRED'
    );

    for (const color of [
      'GRAY_OFF',
      'RED_LEAVE',
      'GRAY_LOCKED',
      'RENEWAL_HOLD',
      'GRAY_GROUP_OCCUPIED',
    ] as const) {
      expect(resolveEffectiveEmptyColor(color, '2026-12-20', '10:00', beforeMs, false)).toBe(color);
      expect(resolveEffectiveEmptyColor(color, '2026-12-20', '10:00', afterMs, false)).toBe(color);
    }

    expect(resolveEffectiveEmptyColor('GREEN_OPEN', '2026-12-20', '10:00', afterMs, true)).toBe(
      'GREEN_OPEN'
    );
    expect(resolveEffectiveEmptyColor('ORANGE_FIXED', '2026-12-20', '10:00', afterMs, true)).toBe(
      'ORANGE_FIXED'
    );
    expect(resolveEffectiveEmptyColor('COMPLETED', '2026-12-20', '10:00', afterMs, true)).toBe(
      'COMPLETED'
    );
  });

  it('evaluates isExpiredNoLessonSlot across past, boundary, lesson, hold, and group-occupied slots', () => {
    const exactStartMs = Date.parse('2026-12-20T02:00:00Z'); // 2026-12-20 10:00:00+08:00

    // Past yesterday
    expect(
      isExpiredNoLessonSlot(
        { lessonDate: '2026-12-19', slotStartAt: '23:30', color: 'GRAY_OFF' },
        exactStartMs
      )
    ).toBe(true);

    // Today past
    expect(
      isExpiredNoLessonSlot(
        { lessonDate: '2026-12-20', slotStartAt: '09:30', color: 'RED_LEAVE' },
        exactStartMs
      )
    ).toBe(true);

    // Exact start
    expect(
      isExpiredNoLessonSlot(
        { lessonDate: '2026-12-20', slotStartAt: '10:00', color: 'GRAY_LOCKED' },
        exactStartMs
      )
    ).toBe(true);

    // 1ms before start
    expect(
      isExpiredNoLessonSlot(
        { lessonDate: '2026-12-20', slotStartAt: '10:00', color: 'GREEN_OPEN' },
        exactStartMs - 1
      )
    ).toBe(false);

    // Lesson present (timeslotId)
    expect(
      isExpiredNoLessonSlot(
        {
          lessonDate: '2026-12-19',
          slotStartAt: '09:00',
          color: 'ORANGE_FIXED',
          timeslotId: 'ts_123456789',
        },
        exactStartMs
      )
    ).toBe(false);

    // RENEWAL_HOLD & GRAY_GROUP_OCCUPIED excluded
    expect(
      isExpiredNoLessonSlot(
        { lessonDate: '2026-12-19', slotStartAt: '09:00', color: 'RENEWAL_HOLD' },
        exactStartMs
      )
    ).toBe(false);
    expect(
      isExpiredNoLessonSlot(
        { lessonDate: '2026-12-19', slotStartAt: '09:00', color: 'GRAY_GROUP_OCCUPIED' },
        exactStartMs
      )
    ).toBe(false);
  });

  it('keeps all 4 slot-expiry bypass fixes wired in CalendarView and TodayDispatchFreeSheet', () => {
    const freeSheetSrc = readFileSync(
      resolve(__dirname, '../src/components/calendar/TodayDispatchFreeSheet.vue'),
      'utf8'
    );
    const dispatchGridSrc = readFileSync(
      resolve(__dirname, '../src/components/calendar/TodayDispatchGrid.vue'),
      'utf8'
    );
    const calendarViewSrc = readFileSync(
      resolve(__dirname, '../src/views/calendar/CalendarView.vue'),
      'utf8'
    );

    // Bypass #1: TodayDispatchFreeSheet checks isExpiredNoLessonSlot / dayOffset < 0 and hides buttons on v-if="isExpired"
    expect(freeSheetSrc).toContain('isExpiredNoLessonSlot(props.cell, props.serverNowMs)');
    expect(freeSheetSrc).toContain('props.dayOffset < 0 || isSlotPastToday.value');
    expect(freeSheetSrc).toContain('<template v-if="isExpired">');
    expect(freeSheetSrc).toContain('if (!props.cell || !canMutate.value || isExpired.value) return;');

    // TodayDispatchGrid preserves original color on expired TEACHER cell click and attenuates expired cells
    expect(dispatchGridSrc).toContain('if (col.kind === \'TEACHER\' && isExpiredEmptyCell(cell))');
    expect(dispatchGridSrc).toContain('(isPastSlot(slot) || isExpiredEmptyCell(col.cells[slot]))');

    // Bypass #2: CalendarView handleCellClick intercepts isExpiredNoLessonSlot and binds typed title/body
    expect(calendarViewSrc).toContain('isExpiredNoLessonSlot(cell, calendarStore.serverNowTickMs)');
    expect(calendarViewSrc).toContain(':title="expiredSheetTitle"');
    expect(calendarViewSrc).toContain('{{ expiredSheetBody }}');

    // Bypass #3: CalendarView drawer action block uses !isExpiredNoLessonSlot
    expect(calendarViewSrc).toContain(
      '!isExpiredNoLessonSlot(selectedCell, calendarStore.serverNowTickMs)'
    );

    // Bypass #4: isParentStudentTempBookable uses dynamic serverNowTickMs instead of static grid.serverNowMs
    const tempBookableMatch = /function isParentStudentTempBookable[\s\S]*?\n\}/.exec(
      calendarViewSrc
    );
    expect(tempBookableMatch).not.toBeNull();
    expect(tempBookableMatch?.[0]).toContain('calendarStore.serverNowTickMs');
    expect(tempBookableMatch?.[0]).not.toContain('calendarStore.grid?.serverNowMs');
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

    const result = checkCellBookable(
      grid,
      '2026-12-21',
      '10:00',
      false,
      false,
      Date.parse('2026-12-20T02:05:00Z'),
      'zh'
    );
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('已过期时段');
  });
});
