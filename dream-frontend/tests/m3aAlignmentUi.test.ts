/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import type { CalendarGridCellDto, CalendarWeekGridDto } from '../src/api/calendar';
import {
  findConsecutiveWeekGridCells,
  findWeekGridMoveTargets,
  resolveWeekCellLabel,
} from '../src/utils/calendarAlignment';
import i18n, { setLocale } from '../src/i18n';

const readSource = (relativePath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');

function makeCell(overrides: Partial<CalendarGridCellDto> = {}): CalendarGridCellDto {
  return {
    lessonDate: '2026-12-14',
    slotStartAt: '09:00',
    slotEndAt: '09:30',
    color: 'ORANGE_FIXED',
    spanRows: 1,
    status: 'SCHEDULED',
    ...overrides,
  };
}

describe('M3A-1 Weekly/Daily Alignment', () => {
  describe('resolveWeekCellLabel', () => {
    it('prioritizes studentEnglishName in teacher/group views and teacherShortName in student view', () => {
      const map = new Map<string, string>([['stu_1', 'FallbackName']]);

      expect(
        resolveWeekCellLabel({
          cell: makeCell({
            studentProfileId: 'stu_1',
            studentEnglishName: 'Alice',
            teacherShortName: 'T.Bob',
          }),
          viewKind: 'TEACHER',
          studentNameMap: map,
          colorLabel: '固定课',
        })
      ).toBe('Alice');

      expect(
        resolveWeekCellLabel({
          cell: makeCell({
            studentProfileId: 'stu_1',
            studentEnglishName: 'Alice',
            teacherShortName: 'T.Bob',
          }),
          viewKind: 'STUDENT',
          studentNameMap: map,
          colorLabel: '固定课',
        })
      ).toBe('T.Bob');

      expect(
        resolveWeekCellLabel({
          cell: makeCell({
            classId: 'cls_1',
            classShortName: 'G1-A',
            studentEnglishName: 'Alice',
          }),
          viewKind: 'STUDENT',
          studentNameMap: map,
          colorLabel: '小班课',
        })
      ).toBe('G1-A');
    });
  });

  describe('findConsecutiveWeekGridCells', () => {
    it('finds up to 4 consecutive 1v1 slots for the same student and teacher', () => {
      const dayCells: Record<string, CalendarGridCellDto> = {
        '09:00': makeCell({ slotStartAt: '09:00', slotEndAt: '09:30', timeslotId: 'ts_1', studentProfileId: 'stu_1', originalTeacherId: 't_1' }),
        '09:30': makeCell({ slotStartAt: '09:30', slotEndAt: '10:00', timeslotId: 'ts_2', studentProfileId: 'stu_1', originalTeacherId: 't_1' }),
        '10:00': makeCell({ slotStartAt: '10:00', slotEndAt: '10:30', timeslotId: 'ts_3', studentProfileId: 'stu_1', originalTeacherId: 't_1' }),
        '10:30': makeCell({ slotStartAt: '10:30', slotEndAt: '11:00', timeslotId: 'ts_4', studentProfileId: 'stu_1', originalTeacherId: 't_1' }),
        '11:00': makeCell({ slotStartAt: '11:00', slotEndAt: '11:30', timeslotId: 'ts_5', studentProfileId: 'stu_1', originalTeacherId: 't_1' }),
      };

      const chunk = findConsecutiveWeekGridCells(dayCells, dayCells['09:30']);
      expect(chunk.map((c) => c.timeslotId)).toEqual(['ts_1', 'ts_2', 'ts_3', 'ts_4']);
    });

    it('finds consecutive 60-min GROUP slots', () => {
      const dayCells: Record<string, CalendarGridCellDto> = {
        '18:00': makeCell({ slotStartAt: '18:00', slotEndAt: '19:00', spanRows: 2, color: 'TEAL_GROUP', timeslotId: 'g_1', classId: 'cls_1' }),
        '18:30': makeCell({ slotStartAt: '18:30', slotEndAt: '19:00', coveredByPrevSlot: true }),
        '19:00': makeCell({ slotStartAt: '19:00', slotEndAt: '20:00', spanRows: 2, color: 'TEAL_GROUP', timeslotId: 'g_2', classId: 'cls_1' }),
      };

      const chunk = findConsecutiveWeekGridCells(dayCells, dayCells['18:00']);
      expect(chunk.map((c) => c.timeslotId)).toEqual(['g_1', 'g_2']);
    });
  });

  describe('findWeekGridMoveTargets', () => {
    it('highlights consecutive GREEN_OPEN slots and excludes past or >= resignationDate', () => {
      const grid: CalendarWeekGridDto = {
        weekStartDate: '2026-12-14',
        weekEndDate: '2026-12-20',
        cycleIndex: 1,
        weekInCycle: 1,
        minTimeSlot: '09:00',
        maxTimeSlot: '11:00',
        visibleTimeSlots: ['09:00', '09:30', '10:00', '10:30'],
        foldedGaps: [],
        resignationDate: '2026-12-16',
        days: [
          {
            lessonDate: '2026-12-14',
            weekday: 1,
            cells: {
              '09:00': makeCell({ lessonDate: '2026-12-14', slotStartAt: '09:00', color: 'GREEN_OPEN' }),
              '09:30': makeCell({ lessonDate: '2026-12-14', slotStartAt: '09:30', color: 'GREEN_OPEN' }),
              '10:00': makeCell({ lessonDate: '2026-12-14', slotStartAt: '10:00', color: 'GRAY_OFF' }),
            },
          },
          {
            lessonDate: '2026-12-16',
            weekday: 3,
            cells: {
              '09:00': makeCell({ lessonDate: '2026-12-16', slotStartAt: '09:00', color: 'GREEN_OPEN' }),
              '09:30': makeCell({ lessonDate: '2026-12-16', slotStartAt: '09:30', color: 'GREEN_OPEN' }),
            },
          },
        ],
      };

      // Server now is 2026-12-14 08:00 UTC+8
      const serverNowMs = Date.parse('2026-12-14T08:00:00+08:00');
      const targets = findWeekGridMoveTargets({
        grid,
        isGroup: false,
        count: 2,
        serverNowMs,
      });

      expect(Array.from(targets)).toEqual(['2026-12-14|09:00']);
    });
  });

  describe('API & SFC wiring', () => {
    it('extends calendar.ts DTOs and adds getMonitorTeachersLoad + teacher-week bookingMode', () => {
      const src = readSource('src/api/calendar.ts');
      expect(src).toContain('studentEnglishName?: string | null;');
      expect(src).toContain('isTempOpen?: boolean;');
      expect(src).toContain('coursewareTitle?: string | null;');
      expect(src).toContain('teacherClassinQrKey?: string | null;');
      expect(src).toContain('serverNowMs: number;');
      expect(src).toContain('dateEffectivePriceMap?: Record<string, number>;');
      expect(src).toContain('export function getMonitorTeachersLoad');
      expect(src).toContain("bookingMode?: 'PARENT_TEACHER_PICK';");
    });

    it('guards RESTORE_OFF with isTempOpen === true and wires grid move & inline teaching details in CalendarView.vue', () => {
      const src = readSource('src/views/calendar/CalendarView.vue');
      expect(src).toContain("selectedCell.color === 'GREEN_OPEN' && selectedCell.isTempOpen === true");
      expect(src).toContain('data-testid="calendar-grid-move-banner"');
      expect(src).toContain('data-testid="calendar-cell-teaching-details"');
      expect(src).toContain('moveSameTeacher');
      expect(src).toContain('findConsecutiveWeekGridCells');
    });

    it('hides CalendarView ClassIn QR action when teacherClassinQrKey is null', () => {
      const src = readSource('src/views/calendar/CalendarView.vue');
      expect(src).toContain('if (!cell.teacherClassinQrKey) return;');
      expect(src).toContain('v-if="selectedCell.teacherClassinQrKey"');
    });

    it('wires consecutive selector, remote student search, attendance gate, layer-3 mutex, and <3h cross-group trimming in M3bActionDrawerContent.vue', () => {
      const src = readSource('src/components/calendar/M3bActionDrawerContent.vue');
      expect(src).toContain('data-testid="m3b-consecutive-section"');
      expect(src).toContain('searchSchedulingStudentCandidates');
      expect(src).toContain('hasLessonStarted');
      expect(src).toContain('executeAnomalyRefund');
      expect(src).toContain('revokeSubstitutionTicket');
      expect(src).toContain('unscheduleTimeslot');
      expect(src).toContain('isCrossRescue');
      expect(src).toContain('isCrossReadonly');
    });

    it('wires parent same-teacher move button through handleMoveButtonClick for grid selection', () => {
      const src = readSource('src/components/calendar/M3bActionDrawerContent.vue');
      const matches = src.match(/openPanel\('MOVE'\)/g) ?? [];
      expect(matches.length).toBe(1);
      expect(src).toContain(':disabled="!parentActions.canReschedule"\n            @click="handleMoveButtonClick"');
    });

    it('provides zh-CN and en-US translations for new M3A-1 calendar keys', () => {
      const keys = [
        'calendar.coursewareLabel',
        'calendar.viewClassinQr',
        'calendar.gridMoveBanner',
        'calendar.exitGridMove',
        'calendar.gridMoveConfirmTitle',
        'calendar.gridMoveConfirmDesc',
      ];
      for (const loc of ['zh-CN', 'en-US'] as const) {
        setLocale(loc);
        for (const key of keys) {
          const translated = i18n.global.t(key);
          expect(translated).not.toBe(key);
          expect(translated.length).toBeGreaterThan(0);
        }
      }
      setLocale('zh-CN');
    });
  });
});
