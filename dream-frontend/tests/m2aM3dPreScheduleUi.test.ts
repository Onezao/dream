/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import {
  computeHybridSplit,
  computePreScheduleDeadlineIso,
  formatOtherPriceTiersReference,
  hasCrossPriceChangeDate,
  hasUnder3hHeldSlot,
  isAnyHoldColor,
  isPreScheduleHoldColor,
  isSlotTooCloseForPreSchedule,
} from '../src/utils/preSchedule';
import {
  isExpiredNoLessonSlot,
  parseSlotStartMsUtc8,
  resolveEffectiveEmptyColor,
} from '../src/utils/slotExpiry';
import { evaluateStep2BlockingReason } from '../src/utils/schedulingStep2';
import { messages } from '../src/i18n';

const NEW_ERROR_CODES = [
  'FORBIDDEN_PRE_SCHEDULE_TEACHER',
  'PRE_SCHEDULE_MODE_UNSUPPORTED',
  'PRE_SCHEDULE_TOO_CLOSE_FIXED',
  'PRE_SCHEDULE_TOO_CLOSE_TEMP',
  'PRE_SCHEDULE_CROSS_PRICE_CHANGE',
  'PRE_SCHEDULE_DEADLINE_EXPIRED',
  'DUPLICATE_PRE_SCHEDULE_CONFIRM_REQUIRED',
  'AUTO_RENEWAL_PROOF_PENDING',
  'ACTION_NOT_ALLOWED_FOR_ORDER_SOURCE',
] as const;

describe('m2a/m3d pre-schedule UI helpers', () => {
  it('recognizes pre-schedule hold colors correctly', () => {
    expect(isPreScheduleHoldColor('PRE_SCHEDULE_FIXED_HOLD')).toBe(true);
    expect(isPreScheduleHoldColor('PRE_SCHEDULE_TEMP_HOLD')).toBe(true);
    expect(isPreScheduleHoldColor('RENEWAL_HOLD')).toBe(false);
    expect(isPreScheduleHoldColor('GREEN_OPEN')).toBe(false);

    expect(isAnyHoldColor('RENEWAL_HOLD')).toBe(true);
    expect(isAnyHoldColor('PRE_SCHEDULE_FIXED_HOLD')).toBe(true);
    expect(isAnyHoldColor('PRE_SCHEDULE_TEMP_HOLD')).toBe(true);
    expect(isAnyHoldColor('ORANGE_FIXED')).toBe(false);
  });

  it('splits hybrid slots chronologically with reuse toggle on/off', () => {
    const slots = [
      { lessonDate: '2027-01-12', slotStartAt: '19:00' },
      { lessonDate: '2027-01-05', slotStartAt: '19:00' },
      { lessonDate: '2027-01-08', slotStartAt: '18:00' },
      { lessonDate: '2027-01-15', slotStartAt: '18:00' },
    ];

    const hybrid = computeHybridSplit({
      slots,
      availableSameTierCredits: 2,
      useExistingSameTierCredits: true,
    });
    expect(hybrid.scheduledCount).toBe(2);
    expect(hybrid.heldCount).toBe(2);
    expect(hybrid.scheduledSlots.map((s) => s.lessonDate)).toEqual([
      '2027-01-05',
      '2027-01-08',
    ]);
    expect(hybrid.heldSlots.map((s) => s.lessonDate)).toEqual([
      '2027-01-12',
      '2027-01-15',
    ]);

    const pure = computeHybridSplit({
      slots,
      availableSameTierCredits: 2,
      useExistingSameTierCredits: false,
    });
    expect(pure.scheduledCount).toBe(0);
    expect(pure.heldCount).toBe(4);
  });

  it('detects <3h held slots accurately', () => {
    const nowMs = parseSlotStartMsUtc8('2027-01-05', '17:00')!;
    const nearIso = new Date(nowMs + 2 * 3_600_000).toISOString();
    const farIso = new Date(nowMs + 4 * 3_600_000).toISOString();
    const exact3hIso = new Date(nowMs + 3 * 3_600_000).toISOString();

    expect(
      hasUnder3hHeldSlot(
        [{ lessonDate: '2027-01-05', slotStartAt: '19:00', lessonStartAt: nearIso }],
        nowMs
      )
    ).toBe(true);
    expect(
      hasUnder3hHeldSlot(
        [{ lessonDate: '2027-01-05', slotStartAt: '20:00', lessonStartAt: exact3hIso }],
        nowMs
      )
    ).toBe(false);
    expect(
      hasUnder3hHeldSlot(
        [{ lessonDate: '2027-01-05', slotStartAt: '21:00', lessonStartAt: farIso }],
        nowMs
      )
    ).toBe(false);
  });

  it('enforces lead time for FIXED (24h) and TEMP (3h)', () => {
    const nowMs = parseSlotStartMsUtc8('2027-01-05', '10:00')!;
    expect(
      isSlotTooCloseForPreSchedule({
        lessonDate: '2027-01-06',
        slotStartAt: '09:30',
        kind: 'FIXED',
        serverNowMs: nowMs,
      })
    ).toBe(true);
    expect(
      isSlotTooCloseForPreSchedule({
        lessonDate: '2027-01-06',
        slotStartAt: '10:00',
        kind: 'FIXED',
        serverNowMs: nowMs,
      })
    ).toBe(false);
    expect(
      isSlotTooCloseForPreSchedule({
        lessonDate: '2027-01-05',
        slotStartAt: '12:30',
        kind: 'TEMP',
        serverNowMs: nowMs,
      })
    ).toBe(true);
    expect(
      isSlotTooCloseForPreSchedule({
        lessonDate: '2027-01-05',
        slotStartAt: '13:00',
        kind: 'TEMP',
        serverNowMs: nowMs,
      })
    ).toBe(false);
  });

  it('detects slots straddling a pending price change date', () => {
    expect(
      hasCrossPriceChangeDate(
        [
          { lessonDate: '2027-01-05', slotStartAt: '19:00' },
          { lessonDate: '2027-01-12', slotStartAt: '19:00' },
        ],
        '2027-01-10'
      )
    ).toBe(true);
    expect(
      hasCrossPriceChangeDate(
        [
          { lessonDate: '2027-01-10', slotStartAt: '19:00' },
          { lessonDate: '2027-01-12', slotStartAt: '19:00' },
        ],
        '2027-01-10'
      )
    ).toBe(false);
  });

  it('computes fixed (min(48h, T-24h)) and temp (T-3h) deadlines', () => {
    const createdMs = parseSlotStartMsUtc8('2027-01-01', '10:00')!;
    const farFixed = computePreScheduleDeadlineIso({
      kind: 'FIXED',
      heldSlots: [{ lessonDate: '2027-01-10', slotStartAt: '19:00' }],
      baseCreatedAtMs: createdMs,
    });
    expect(farFixed).toBe(new Date(createdMs + 48 * 3_600_000).toISOString());

    const nearFixed = computePreScheduleDeadlineIso({
      kind: 'FIXED',
      heldSlots: [{ lessonDate: '2027-01-03', slotStartAt: '08:00' }],
      baseCreatedAtMs: createdMs,
    });
    expect(nearFixed).toBe(
      new Date(parseSlotStartMsUtc8('2027-01-03', '08:00')! - 24 * 3_600_000).toISOString()
    );

    const temp = computePreScheduleDeadlineIso({
      kind: 'TEMP',
      heldSlots: [{ lessonDate: '2027-01-02', slotStartAt: '15:00' }],
      baseCreatedAtMs: createdMs,
    });
    expect(temp).toBe(
      new Date(parseSlotStartMsUtc8('2027-01-02', '15:00')! - 3 * 3_600_000).toISOString()
    );
  });

  it('extracts other price tiers for read-only reference only', () => {
    expect(
      formatOtherPriceTiersReference({ '16': 2, '18': 3, '21': 0 }, 18)
    ).toEqual([{ priceTierPoints: 16, count: 2 }]);
  });

  it('never flips PRE_SCHEDULE_*_HOLD to GRAY_EXPIRED', () => {
    const afterMs = parseSlotStartMsUtc8('2027-01-06', '10:00')!;
    expect(
      resolveEffectiveEmptyColor('PRE_SCHEDULE_FIXED_HOLD', '2027-01-05', '19:00', afterMs, false)
    ).toBe('PRE_SCHEDULE_FIXED_HOLD');
    expect(
      resolveEffectiveEmptyColor('PRE_SCHEDULE_TEMP_HOLD', '2027-01-05', '19:00', afterMs, false)
    ).toBe('PRE_SCHEDULE_TEMP_HOLD');
    expect(
      isExpiredNoLessonSlot(
        { lessonDate: '2027-01-05', slotStartAt: '19:00', color: 'PRE_SCHEDULE_FIXED_HOLD' },
        afterMs
      )
    ).toBe(false);
    expect(
      isExpiredNoLessonSlot(
        { lessonDate: '2027-01-05', slotStartAt: '19:00', color: 'PRE_SCHEDULE_TEMP_HOLD' },
        afterMs
      )
    ).toBe(false);
  });

  it('allows M > K in evaluateStep2BlockingReason only when allowPreSchedule is true', () => {
    const base = {
      mode: 'FIXED_4W' as const,
      role: 'monitor' as const,
      myMonitorId: 'mon_1',
      teacherMonitorId: 'mon_1',
      teacherPriceTier: 18,
      selectedStudent: {
        id: 'stu_1',
        nickname: 'Alice',
        status: 'ACTIVE' as const,
        tiersByPrice: { '18': 1 },
        totalUnscheduledCount: 1,
        preferredScheduleSlots: [],
      },
      selectedClass: null,
      templateSlotsCount: 1,
      totalSelectedCount: 4,
    };

    expect(evaluateStep2BlockingReason({ ...base, allowPreSchedule: false }).canSubmit).toBe(false);
    expect(evaluateStep2BlockingReason({ ...base, allowPreSchedule: true }).canSubmit).toBe(true);
  });

  it('defines all new pre-schedule error codes in both zh-CN and en-US', () => {
    const zhErrors = messages['zh-CN'].errors as Record<string, string>;
    const enErrors = messages['en-US'].errors as Record<string, string>;
    for (const code of NEW_ERROR_CODES) {
      expect(typeof zhErrors[code] === 'string' && zhErrors[code].length > 0).toBe(true);
      expect(typeof enErrors[code] === 'string' && enErrors[code].length > 0).toBe(true);
    }
    expect(messages['zh-CN'].calendar.colors.PRE_SCHEDULE_FIXED_HOLD).toBeTruthy();
    expect(messages['zh-CN'].calendar.colors.PRE_SCHEDULE_TEMP_HOLD).toBeTruthy();
    expect(messages['en-US'].calendar.colors.PRE_SCHEDULE_FIXED_HOLD).toBeTruthy();
    expect(messages['en-US'].calendar.colors.PRE_SCHEDULE_TEMP_HOLD).toBeTruthy();
  });

  it('guards pre-schedule hold details behind responsible role and listens to online/offline events', () => {
    const calendarViewSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/views/calendar/CalendarView.vue'),
      'utf8'
    );
    expect(calendarViewSrc).toContain(
      'v-if="isTeacherScheduleMode || !isResponsibleForCurrentTeacher"'
    );
    expect(calendarViewSrc).toContain("window.addEventListener('online', syncOnlineStatus)");
    expect(calendarViewSrc).toContain("window.addEventListener('offline', syncOnlineStatus)");
    expect(calendarViewSrc).toContain("window.removeEventListener('online', syncOnlineStatus)");
    expect(calendarViewSrc).toContain("window.removeEventListener('offline', syncOnlineStatus)");
  });
});
