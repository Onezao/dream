/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  type CalendarCellColor,
  type CalendarCellCoursewareDto,
  type CalendarGridCellDto,
  type CalendarWeekGridDto,
  type DispatchAnomalyType,
  type DispatchAttendanceMark,
  type DispatchScope,
  type FoldedGapDto,
  type GroupClassGridMetaDto,
  type LatestUndoableFixedBatchDto,
  type PendingPriceScheduleSummary,
  type StudentUnscheduledSummaryItem,
  TimeSlotClock,
  type TodayDispatchCellColor,
  type TodayDispatchCellDto,
  type TodayDispatchClassColumnDto,
  type TodayDispatchDto,
  type TodayDispatchItemDto,
  type TodayDispatchStudentColumnDto,
  type TodayDispatchTeacherColumnDto,
} from './scheduling.types.js';

const GRID_MIN_SLOT_INDEX = 12; // 06:00
const GRID_MAX_SLOT_INDEX = 47; // 23:30

function buildStandardGridSlots(): readonly string[] {
  const slots: string[] = [];
  for (let i = GRID_MIN_SLOT_INDEX; i <= GRID_MAX_SLOT_INDEX; i += 1) {
    slots.push(TimeSlotClock.slotIndexToHm(i));
  }
  return slots;
}

export const CALENDAR_STANDARD_GRID_SLOTS: readonly string[] = buildStandardGridSlots();

const WEEK_CELL_FALSE_OMIT_KEYS = new Set<keyof CalendarGridCellDto>([
  'coveredByPrevSlot',
  'canAnomalyRefund',
  'isNearUnder3h',
  'isTempOpen',
  'isLocked',
  'isGroupArchivedReadOnly',
  'isGroupHold',
]);

const DISPATCH_CELL_FALSE_OMIT_KEYS = new Set<keyof TodayDispatchCellDto>([
  'coveredByPrevSlot',
  'isCrossGroupMasked',
  'isCrossGroupRescue',
  'canAnomalyRefund',
  'isNearUnder3h',
  'isGroupHold',
]);

const DISPATCH_ITEM_FALSE_OMIT_KEYS = new Set<keyof TodayDispatchItemDto>([
  'isNearUnder3h',
  'isCrossGroupMasked',
  'isCrossGroupRescue',
  'canAnomalyRefund',
]);

export interface CompactCalendarGridCellDto {
  color: CalendarCellColor;
  spanRows?: 1 | 2;
  coveredByPrevSlot?: boolean;
  timeslotId?: string;
  orderId?: string;
  scheduleKind?: 'FIXED' | 'TEMP';
  leaveState?: 'PENDING_REASSIGN';
  studentProfileId?: string;
  studentEnglishName?: string;
  studentNickname?: string;
  teacherShortName?: string;
  originalTeacherId?: string;
  currentTeacherId?: string;
  originalTeacherName?: string;
  currentTeacherName?: string;
  status?: string;
  lessonStartAt?: string;
  canAnomalyRefund?: boolean;
  attendanceMark?: string;
  isNearUnder3h?: boolean;
  isTempOpen?: boolean;
  isLocked?: boolean;
  isGroupArchivedReadOnly?: boolean;
  coursewareTitle?: string;
  coursewareUrl?: string;
  processNote?: string;
  coursewares?: CalendarCellCoursewareDto[];
  studentNote?: string;
  teacherClassinQrKey?: string;
  classId?: string;
  classShortName?: string;
  className?: string;
  monitorDisplayName?: string;
  isGroupHold?: boolean;
  isReadOnly?: boolean;
  subRole?: 'ORIGINAL' | 'COVER';
  monitorProfileId?: string;
  monitorWechatQrKey?: string;
  ticketId?: string;
  conflictReason?: string;
  preScheduleKind?: 'FIXED' | 'TEMP';
  overdueCancelAt?: string;
  hasProof?: boolean;
}

export interface CompactCalendarWeekGridDto {
  compactVersion: 1;
  defaultEmptyCellReadOnly?: true;
  weekStartDate: string;
  weekEndDate: string;
  cycleIndex: number;
  weekInCycle: number;
  minTimeSlot: string;
  maxTimeSlot: string;
  visibleTimeSlots: string[];
  foldedGaps: FoldedGapDto[];
  days: Array<{
    lessonDate: string;
    weekday: number;
    cells: Record<string, CompactCalendarGridCellDto>;
  }>;
  pendingPriceSchedule?: PendingPriceScheduleSummary | null;
  resignationDate?: string | null;
  teacherMeta?: {
    teacherId: string;
    displayName: string;
    priceTierPoints: number | null;
    monitorProfileId: string | null;
    status?: string;
  } | null;
  unscheduledSummary?: StudentUnscheduledSummaryItem[];
  serverNowMs: number;
  isArchivedReadOnly?: boolean;
  dateEffectivePriceMap?: Record<string, number>;
  groupMeta?: GroupClassGridMetaDto | null;
  latestUndoableFixedBatch?: LatestUndoableFixedBatchDto | null;
}

export interface CompactTodayDispatchCellDto {
  color: TodayDispatchCellColor;
  spanRows?: 1 | 2;
  coveredByPrevSlot?: boolean;
  timeslotId?: string;
  slotKind?: 'ONE_ON_ONE' | 'GROUP';
  scheduleKind?: 'FIXED' | 'TEMP';
  status?: string;
  leaveState?: 'PENDING_REASSIGN';
  originalTeacherId?: string;
  currentTeacherId?: string;
  originalTeacherName?: string;
  currentTeacherName?: string;
  studentProfileId?: string;
  studentNickname?: string;
  classId?: string;
  classShortName?: string;
  className?: string;
  monitorProfileId?: string;
  monitorDisplayName?: string;
  isCrossGroupMasked?: boolean;
  isCrossGroupRescue?: boolean;
  canAnomalyRefund?: boolean;
  attendanceMark?: DispatchAttendanceMark;
  isNearUnder3h?: boolean;
  anomalyType?: DispatchAnomalyType;
  ticketId?: string;
  isGroupHold?: boolean;
  orderId?: string;
  preScheduleKind?: 'FIXED' | 'TEMP';
  overdueCancelAt?: string;
  hasProof?: boolean;
}

export interface CompactTodayDispatchDto {
  compactVersion: 1;
  lessonDate: string;
  dayOffset: number;
  isReadOnlyHistory: boolean;
  viewMode: 'TEACHER' | 'STUDENT_CLASS';
  serverNowUtc8: string;
  serverNowHm: string;
  serverNowMs: number;
  scope: DispatchScope;
  visibleTimeSlots: string[];
  teachers: Array<
    Omit<TodayDispatchTeacherColumnDto, 'cells'> & {
      cells: Record<string, CompactTodayDispatchCellDto>;
    }
  >;
  students: Array<
    Omit<TodayDispatchStudentColumnDto, 'cells'> & {
      cells: Record<string, CompactTodayDispatchCellDto>;
    }
  >;
  groupClasses: Array<
    Omit<TodayDispatchClassColumnDto, 'cells'> & {
      cells: Record<string, CompactTodayDispatchCellDto>;
    }
  >;
  anomalies: Array<Partial<TodayDispatchItemDto>>;
}

function computeSlotEndAt(slotStartAt: string, spanRows: 1 | 2): string {
  const startIdx = TimeSlotClock.hmToSlotIndex(slotStartAt);
  return TimeSlotClock.slotIndexToHm(startIdx + spanRows);
}

function hasExtraWeekCellPayload(cell: CalendarGridCellDto): boolean {
  for (const [key, value] of Object.entries(cell) as Array<
    [keyof CalendarGridCellDto, unknown]
  >) {
    if (
      key === 'lessonDate' ||
      key === 'slotStartAt' ||
      key === 'slotEndAt' ||
      key === 'color' ||
      key === 'spanRows' ||
      key === 'isReadOnly'
    ) {
      continue;
    }
    if (value === undefined || value === null) {
      continue;
    }
    if (key === 'leaveState' && value === 'NONE') {
      continue;
    }
    if (key === 'coursewares' && Array.isArray(value) && value.length === 0) {
      continue;
    }
    if (WEEK_CELL_FALSE_OMIT_KEYS.has(key) && value === false) {
      continue;
    }
    return true;
  }
  return false;
}

function isPureEmptyWeekCell(cell: CalendarGridCellDto): boolean {
  return (
    cell.color === 'GRAY_OFF' &&
    cell.spanRows === 1 &&
    (cell.isReadOnly === undefined || cell.isReadOnly === true) &&
    !hasExtraWeekCellPayload(cell)
  );
}

function resolveDefaultEmptyCellReadOnly(grid: CalendarWeekGridDto): boolean {
  let readOnlyCount = 0;
  let nonReadOnlyCount = 0;
  for (const day of grid.days) {
    for (const cell of Object.values(day.cells)) {
      if (!isPureEmptyWeekCell(cell)) {
        continue;
      }
      if (cell.isReadOnly === true) {
        readOnlyCount += 1;
      } else {
        nonReadOnlyCount += 1;
      }
    }
  }
  return readOnlyCount > 0 && readOnlyCount >= nonReadOnlyCount;
}

function compactWeekCell(cell: CalendarGridCellDto): CompactCalendarGridCellDto {
  const out: Record<string, unknown> = { color: cell.color };
  if (cell.spanRows === 2) {
    out.spanRows = 2;
  }
  for (const [key, value] of Object.entries(cell) as Array<
    [keyof CalendarGridCellDto, unknown]
  >) {
    if (
      key === 'lessonDate' ||
      key === 'slotStartAt' ||
      key === 'slotEndAt' ||
      key === 'color' ||
      key === 'spanRows'
    ) {
      continue;
    }
    if (value === undefined || value === null) {
      continue;
    }
    if (key === 'leaveState' && value === 'NONE') {
      continue;
    }
    if (key === 'coursewares' && Array.isArray(value) && value.length === 0) {
      continue;
    }
    if (WEEK_CELL_FALSE_OMIT_KEYS.has(key) && value === false) {
      continue;
    }
    out[key] = value;
  }
  return out as unknown as CompactCalendarGridCellDto;
}

function hasExtraDispatchCellPayload(cell: TodayDispatchCellDto): boolean {
  for (const [key, value] of Object.entries(cell) as Array<
    [keyof TodayDispatchCellDto, unknown]
  >) {
    if (
      key === 'lessonDate' ||
      key === 'slotStartAt' ||
      key === 'slotEndAt' ||
      key === 'color' ||
      key === 'spanRows'
    ) {
      continue;
    }
    if (value === undefined || value === null) {
      continue;
    }
    if (key === 'leaveState' && value === 'NONE') {
      continue;
    }
    if (DISPATCH_CELL_FALSE_OMIT_KEYS.has(key) && value === false) {
      continue;
    }
    return true;
  }
  return false;
}

function isPureEmptyDispatchCell(cell: TodayDispatchCellDto): boolean {
  return (
    cell.color === 'GRAY_OFF' &&
    cell.spanRows === 1 &&
    !hasExtraDispatchCellPayload(cell)
  );
}

function compactDispatchCell(cell: TodayDispatchCellDto): CompactTodayDispatchCellDto {
  const out: Record<string, unknown> = { color: cell.color };
  if (cell.spanRows === 2) {
    out.spanRows = 2;
  }
  for (const [key, value] of Object.entries(cell) as Array<
    [keyof TodayDispatchCellDto, unknown]
  >) {
    if (
      key === 'lessonDate' ||
      key === 'slotStartAt' ||
      key === 'slotEndAt' ||
      key === 'color' ||
      key === 'spanRows'
    ) {
      continue;
    }
    if (value === undefined || value === null) {
      continue;
    }
    if (key === 'leaveState' && value === 'NONE') {
      continue;
    }
    if (DISPATCH_CELL_FALSE_OMIT_KEYS.has(key) && value === false) {
      continue;
    }
    out[key] = value;
  }
  return out as unknown as CompactTodayDispatchCellDto;
}

function compactDispatchCellsMap(
  cells: Record<string, TodayDispatchCellDto>
): Record<string, CompactTodayDispatchCellDto> {
  const compacted: Record<string, CompactTodayDispatchCellDto> = {};
  for (const [slotStartAt, cell] of Object.entries(cells)) {
    if (isPureEmptyDispatchCell(cell)) {
      continue;
    }
    compacted[slotStartAt] = compactDispatchCell(cell);
  }
  return compacted;
}

function compactDispatchAnomalyItem(item: TodayDispatchItemDto): Partial<TodayDispatchItemDto> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(item) as Array<
    [keyof TodayDispatchItemDto, unknown]
  >) {
    if (value === undefined || value === null) {
      continue;
    }
    if (DISPATCH_ITEM_FALSE_OMIT_KEYS.has(key) && value === false) {
      continue;
    }
    out[key] = value;
  }
  return out as Partial<TodayDispatchItemDto>;
}

/**
 * Compacts a CalendarWeekGridDto into a sparse, redundancy-free payload.
 */
export function compactCalendarWeekGrid(
  grid: CalendarWeekGridDto
): CompactCalendarWeekGridDto {
  const defaultEmptyCellReadOnly = resolveDefaultEmptyCellReadOnly(grid);

  const days = grid.days.map((day) => {
    const compactedCells: Record<string, CompactCalendarGridCellDto> = {};
    for (const [slotStartAt, cell] of Object.entries(day.cells)) {
      if (
        isPureEmptyWeekCell(cell) &&
        Boolean(cell.isReadOnly) === defaultEmptyCellReadOnly
      ) {
        continue;
      }
      compactedCells[slotStartAt] = compactWeekCell(cell);
    }
    return {
      lessonDate: day.lessonDate,
      weekday: day.weekday,
      cells: compactedCells,
    };
  });

  return {
    compactVersion: 1,
    ...(defaultEmptyCellReadOnly ? { defaultEmptyCellReadOnly: true as const } : {}),
    weekStartDate: grid.weekStartDate,
    weekEndDate: grid.weekEndDate,
    cycleIndex: grid.cycleIndex,
    weekInCycle: grid.weekInCycle,
    minTimeSlot: grid.minTimeSlot,
    maxTimeSlot: grid.maxTimeSlot,
    visibleTimeSlots: grid.visibleTimeSlots,
    foldedGaps: grid.foldedGaps,
    days,
    ...(grid.pendingPriceSchedule !== undefined
      ? { pendingPriceSchedule: grid.pendingPriceSchedule }
      : {}),
    ...(grid.resignationDate !== undefined ? { resignationDate: grid.resignationDate } : {}),
    ...(grid.teacherMeta !== undefined ? { teacherMeta: grid.teacherMeta } : {}),
    ...(grid.unscheduledSummary !== undefined
      ? { unscheduledSummary: grid.unscheduledSummary }
      : {}),
    serverNowMs: grid.serverNowMs,
    ...(grid.isArchivedReadOnly !== undefined
      ? { isArchivedReadOnly: grid.isArchivedReadOnly }
      : {}),
    ...(grid.dateEffectivePriceMap !== undefined
      ? { dateEffectivePriceMap: grid.dateEffectivePriceMap }
      : {}),
    ...(grid.groupMeta !== undefined ? { groupMeta: grid.groupMeta } : {}),
    ...(grid.latestUndoableFixedBatch !== undefined && grid.latestUndoableFixedBatch !== null
      ? { latestUndoableFixedBatch: grid.latestUndoableFixedBatch }
      : {}),
  };
}

/**
 * Compacts a TodayDispatchDto into a sparse payload (omitting top-level items per Option B).
 */
export function compactTodayDispatch(dispatch: TodayDispatchDto): CompactTodayDispatchDto {
  return {
    compactVersion: 1,
    lessonDate: dispatch.lessonDate,
    dayOffset: dispatch.dayOffset,
    isReadOnlyHistory: dispatch.isReadOnlyHistory,
    viewMode: dispatch.viewMode,
    serverNowUtc8: dispatch.serverNowUtc8,
    serverNowHm: dispatch.serverNowHm,
    serverNowMs: dispatch.serverNowMs,
    scope: dispatch.scope,
    visibleTimeSlots: dispatch.visibleTimeSlots,
    teachers: dispatch.teachers.map((col) => ({
      ...col,
      cells: compactDispatchCellsMap(col.cells),
    })),
    students: dispatch.students.map((col) => ({
      ...col,
      cells: compactDispatchCellsMap(col.cells),
    })),
    groupClasses: dispatch.groupClasses.map((col) => ({
      ...col,
      cells: compactDispatchCellsMap(col.cells),
    })),
    anomalies: dispatch.anomalies.map((item) => compactDispatchAnomalyItem(item)),
  };
}

/**
 * Losslessly hydrates a compact or standard CalendarWeekGridDto back to full DTO shape.
 */
export function hydrateCalendarWeekGrid(
  payload: CalendarWeekGridDto | CompactCalendarWeekGridDto
): CalendarWeekGridDto {
  if (!('compactVersion' in payload) || payload.compactVersion !== 1) {
    return payload as CalendarWeekGridDto;
  }

  const defaultReadOnly = payload.defaultEmptyCellReadOnly === true;
  const days = payload.days.map((day) => {
    const cells: Record<string, CalendarGridCellDto> = {};
    for (const slotStartAt of CALENDAR_STANDARD_GRID_SLOTS) {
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

      const spanRows: 1 | 2 = compactCell.spanRows === 2 ? 2 : 1;
      const hydrated: CalendarGridCellDto = {
        ...compactCell,
        lessonDate: day.lessonDate,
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
      cells[slotStartAt] = hydrated;
    }

    // Preserve any unexpected slot keys outside standard 06:00-23:30 if ever present
    for (const [slotStartAt, compactCell] of Object.entries(day.cells)) {
      if (cells[slotStartAt]) {
        continue;
      }
      const spanRows: 1 | 2 = compactCell.spanRows === 2 ? 2 : 1;
      const hydrated: CalendarGridCellDto = {
        ...compactCell,
        lessonDate: day.lessonDate,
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
      cells[slotStartAt] = hydrated;
    }

    return {
      lessonDate: day.lessonDate,
      weekday: day.weekday,
      cells,
    };
  });

  const { compactVersion: _cv, defaultEmptyCellReadOnly: _dr, ...rest } = payload;
  return {
    ...rest,
    days,
  };
}

function hydrateDispatchCellsMap(
  lessonDate: string,
  compactCells: Record<string, CompactTodayDispatchCellDto>
): Record<string, TodayDispatchCellDto> {
  const cells: Record<string, TodayDispatchCellDto> = {};
  for (const slotStartAt of CALENDAR_STANDARD_GRID_SLOTS) {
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

/**
 * Losslessly hydrates a compact or standard TodayDispatchDto back to full DTO shape.
 */
export function hydrateTodayDispatch(
  payload: TodayDispatchDto | CompactTodayDispatchDto
): TodayDispatchDto {
  if (!('compactVersion' in payload) || payload.compactVersion !== 1) {
    return payload as TodayDispatchDto;
  }

  const { compactVersion: _cv, ...rest } = payload;
  return {
    ...rest,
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
