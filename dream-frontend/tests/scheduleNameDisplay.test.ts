/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import {
  containsCjkChars,
  formatGridShortName,
  getTeacherCellNameClasses,
} from '../src/utils/scheduleNameDisplay';
import { resolveWeekCellLabel } from '../src/utils/calendarAlignment';
import type { CalendarGridCellDto } from '../src/api/calendar';

const readSource = (relativePath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');

describe('scheduleNameDisplay utilities', () => {
  it('truncates ASCII and canonical nicknames to 5 chars by default', () => {
    expect(formatGridShortName('ChristopherW10')).toBe('Chris');
    expect(formatGridShortName('BobL8')).toBe('BobL8');
    expect(formatGridShortName('  AliceZ12  ')).toBe('Alice');
    expect(formatGridShortName(null)).toBe('');
    expect(formatGridShortName(undefined)).toBe('');
    expect(formatGridShortName('   ')).toBe('');
  });

  it('slices by Unicode code points without splitting surrogate pairs', () => {
    expect(formatGridShortName('😀😃😄😁😆😅', 5)).toBe('😀😃😄😁😆');
    expect(formatGridShortName('张老师课程测试', 5)).toBe('张老师课程');
  });

  it('detects CJK characters accurately for compact 2-line wrapping', () => {
    expect(containsCjkChars('王老师')).toBe(true);
    expect(containsCjkChars('Emily老师')).toBe(true);
    expect(containsCjkChars('Christopher')).toBe(false);
    expect(containsCjkChars(null)).toBe(false);
    expect(getTeacherCellNameClasses('王老师')).toContain('line-clamp-2');
    expect(getTeacherCellNameClasses('David')).toContain('truncate');
  });

  it('prioritizes studentNickname and className in resolveWeekCellLabel', () => {
    const oneOnOneCell = {
      lessonDate: '2026-12-30',
      slotStartAt: '19:00',
      slotEndAt: '19:30',
      color: 'ORANGE_FIXED',
      spanRows: 1,
      studentNickname: 'ChristopherW10',
      studentEnglishName: 'Christopher',
    } as CalendarGridCellDto;

    expect(
      resolveWeekCellLabel({
        cell: oneOnOneCell,
        viewKind: 'TEACHER',
        studentNameMap: new Map(),
        colorLabel: 'Fixed',
      })
    ).toBe('Chris');

    const groupCell = {
      lessonDate: '2026-12-30',
      slotStartAt: '19:00',
      slotEndAt: '20:00',
      color: 'TEAL_GROUP',
      spanRows: 2,
      classId: 'cls_12345678',
      className: 'SuperReadingClub',
      classShortName: 'SRC',
    } as CalendarGridCellDto;

    expect(
      resolveWeekCellLabel({
        cell: groupCell,
        viewKind: 'TEACHER',
        studentNameMap: new Map(),
        colorLabel: 'Group',
      })
    ).toBe('SuperReadingClub');
  });
});

describe('schedule grid & popup full-name wiring', () => {
  it('TodayDispatchGrid uses 5-char truncation, corner badges, and locked group double cell', () => {
    const src = readSource('src/components/calendar/TodayDispatchGrid.vue');
    expect(src).toContain('formatGridShortName(cell.studentNickname, 5)');
    expect(src).toContain('line-clamp-3 w-full break-all text-[9.5px]');
    expect(src).toContain('groupDisplayText(col.cells[slot])');
    expect(src).not.toContain('groupTeacherLabel');
  });

  it('TodayDispatchCellSheet removes shortName truncation inside popup', () => {
    const src = readSource('src/components/calendar/TodayDispatchCellSheet.vue');
    expect(src).not.toContain('function shortName(');
    expect(src).toContain('function teacherDisplayName(');
  });

  it('CalendarView displays full student/teacher/class names inside slot drawer', () => {
    const src = readSource('src/views/calendar/CalendarView.vue');
    expect(src).toContain('data-testid="calendar-cell-full-student-name"');
    expect(src).toContain('data-testid="calendar-cell-full-teacher-name"');
    expect(src).toContain('data-testid="calendar-cell-full-class-name"');
  });
});
