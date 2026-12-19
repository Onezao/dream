/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  CalendarGridCellDto,
  CalendarWeekGridDto,
  TodayDispatchCellDto,
  TodayDispatchDto,
  TodayDispatchItemDto,
} from '../api/calendar';

const GRID_MIN_SLOT_INDEX = 12; // 06:00
const GRID_MAX_SLOT_INDEX = 47; // 23:30

function slotIndexToHm(slotIndex: number): string {
  const hour = Math.floor(slotIndex / 2);
  const minute = (slotIndex % 2) * 30;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function hmToSlotIndex(hm: string): number {
  const [hourStr, minStr] = hm.split(':');
  return Number(hourStr) * 2 + (Number(minStr) === 30 ? 1 : 0);
}

function computeSlotEndAt(slotStartAt: string, spanRows: 1 | 2): string {
  return slotIndexToHm(hmToSlotIndex(slotStartAt) + spanRows);
}

const STANDARD_GRID_SLOTS: readonly string[] = (() => {
  const slots: string[] = [];
  for (let i = GRID_MIN_SLOT_INDEX; i <= GRID_MAX_SLOT_INDEX; i += 1) {
    slots.push(slotIndexToHm(i));
  }
  return slots;
})();

export interface CompactCalendarWeekGridPayload
  extends Omit<CalendarWeekGridDto, 'days'> {
  compactVersion: 1;
  defaultEmptyCellReadOnly?: true;
  days: Array<{
    lessonDate: string;
    weekday: number;
    cells: Record<string, Partial<CalendarGridCellDto> & { color: CalendarGridCellDto['color'] }>;
  }>;
}

export interface CompactTodayDispatchPayload
  extends Omit<TodayDispatchDto, 'teachers' | 'students' | 'groupClasses' | 'anomalies' | 'items'> {
  compactVersion: 1;
  teachers: Array<
    Omit<TodayDispatchDto['teachers'][number], 'cells'> & {
      cells: Record<string, Partial<TodayDispatchCellDto> & { color: TodayDispatchCellDto['color'] }>;
    }
  >;
  students: Array<
    Omit<TodayDispatchDto['students'][number], 'cells'> & {
      cells: Record<string, Partial<TodayDispatchCellDto> & { color: TodayDispatchCellDto['color'] }>;
    }
  >;
  groupClasses: Array<
    Omit<TodayDispatchDto['groupClasses'][number], 'cells'> & {
      cells: Record<string, Partial<TodayDispatchCellDto> & { color: TodayDispatchCellDto['color'] }>;
    }
  >;
  anomalies: Array<Partial<TodayDispatchItemDto>>;
}

function hydrateWeekCell(
  lessonDate: string,
  slotStartAt: string,
  compactCell: Partial<CalendarGridCellDto> & { color: CalendarGridCellDto['color'] }
): CalendarGridCellDto {
  const spanRows: 1 | 2 = compactCell.spanRows === 2 ? 2 : 1;
  const hydrated: CalendarGridCellDto = {
    ...compactCell,
    lessonDate,
    slotStartAt,
    slotEndAt: computeSlotEndAt(slotStartAt, spanRows),
    spanRows,
  };
  if (hydrated.timeslotId && !hydrated.leaveState) {
    hydrated.leaveState = 'NONE';
  }
  if (hydrated.timeslotId && !hydrated.coursewares) {
    hydrated.coursewares = [];
  }
  return hydrated;
}

export function hydrateCalendarWeekGrid(
  payload: CalendarWeekGridDto | CompactCalendarWeekGridPayload
): CalendarWeekGridDto {
  if (!('compactVersion' in payload) || payload.compactVersion !== 1) {
    return payload as CalendarWeekGridDto;
  }

  const defaultReadOnly = payload.defaultEmptyCellReadOnly === true;
  const days = payload.days.map((day) => {
    const cells: Record<string, CalendarGridCellDto> = {};
    for (const slotStartAt of STANDARD_GRID_SLOTS) {
      const compactCell = day.cells[slotStartAt];
      if (!compactCell) {
        cells[slotStartAt] = {
          lessonDate: day.lessonDate,
          slotStartAt,
          slotEndAt: computeSlotEndAt(slotStartAt, 1),
          color: 'GRAY_OFF',
          spanRows: 1,
          ...(defaultReadOnly ? { isReadOnly: true } : {}),
        };
        continue;
      }
      cells[slotStartAt] = hydrateWeekCell(day.lessonDate, slotStartAt, compactCell);
    }

    for (const [slotStartAt, compactCell] of Object.entries(day.cells)) {
      if (cells[slotStartAt]) {
        continue;
      }
      cells[slotStartAt] = hydrateWeekCell(day.lessonDate, slotStartAt, compactCell);
    }

    return {
      lessonDate: day.lessonDate,
      weekday: day.weekday,
      cells,
    };
  });

  const { compactVersion: _cv, defaultEmptyCellReadOnly: _dr, ...rest } = payload;
  const serverNowMs =
    typeof rest.serverNowMs === 'number' && Number.isFinite(rest.serverNowMs)
      ? rest.serverNowMs
      : Date.now();
  return {
    ...rest,
    serverNowMs,
    days,
  };
}

function hydrateDispatchCellsMap(
  lessonDate: string,
  compactCells: Record<string, Partial<TodayDispatchCellDto> & { color: TodayDispatchCellDto['color'] }>
): Record<string, TodayDispatchCellDto> {
  const cells: Record<string, TodayDispatchCellDto> = {};
  for (const slotStartAt of STANDARD_GRID_SLOTS) {
    const compactCell = compactCells[slotStartAt];
    if (!compactCell) {
      cells[slotStartAt] = {
        lessonDate,
        slotStartAt,
        slotEndAt: computeSlotEndAt(slotStartAt, 1),
        color: 'GRAY_OFF',
        spanRows: 1,
      };
      continue;
    }
    const spanRows: 1 | 2 = compactCell.spanRows === 2 ? 2 : 1;
    const hydrated: TodayDispatchCellDto = {
      ...compactCell,
      lessonDate,
      slotStartAt,
      slotEndAt: computeSlotEndAt(slotStartAt, spanRows),
      spanRows,
    };
    if (hydrated.timeslotId && !hydrated.leaveState) {
      hydrated.leaveState = 'NONE';
    }
    cells[slotStartAt] = hydrated;
  }
  return cells;
}

export function hydrateTodayDispatch(
  payload: TodayDispatchDto | CompactTodayDispatchPayload
): TodayDispatchDto {
  if (!('compactVersion' in payload) || payload.compactVersion !== 1) {
    return payload as TodayDispatchDto;
  }

  const { compactVersion: _cv, ...rest } = payload;
  const serverNowMs =
    typeof rest.serverNowMs === 'number' && Number.isFinite(rest.serverNowMs)
      ? rest.serverNowMs
      : Number.isFinite(Date.parse(rest.serverNowUtc8))
        ? Date.parse(rest.serverNowUtc8)
        : Date.now();
  return {
    ...rest,
    serverNowMs,
    teachers: payload.teachers.map((col) => ({
      ...col,
      cells: hydrateDispatchCellsMap(payload.lessonDate, col.cells),
    })),
    students: payload.students.map((col) => ({
      ...col,
      cells: hydrateDispatchCellsMap(payload.lessonDate, col.cells),
    })),
    groupClasses: payload.groupClasses.map((col) => ({
      ...col,
      cells: hydrateDispatchCellsMap(payload.lessonDate, col.cells),
    })),
    anomalies: payload.anomalies as TodayDispatchItemDto[],
    items: [],
  };
}
