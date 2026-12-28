/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import {
  getGroupClassWeekGrid,
  getStudentWeekGrid,
  getTeacherWeekGrid,
  type CalendarCellColor,
  type CalendarWeekGridDto,
} from '../api/calendar';
import type { SchedulingBatchMode } from '../api/scheduling';
import {
  checkCellBookable,
  computeFourWeekPlans,
  getWeekdayIso,
  hmToSlotIndex,
  resolveCycleWeekForDate,
  resolveTemplateWeekIndex,
  slotIndexToHm,
  type FourWeekPlanResult,
  type PreSchedulePlanContext,
  type TemplateSlotPattern,
} from '../utils/schedulingStep2';
import {
  groupRenewalHoldsByWeek,
  type RenewalHold,
} from '../utils/renewalSchedule';
import {
  computeServerOffsetMs,
  getEstimatedServerNowMs,
} from '../utils/slotExpiry';

export type CalendarViewKind = 'TEACHER' | 'STUDENT' | 'GROUP_CLASS';
export type WeekDraftState =
  | 'TEMPLATE'
  | 'FOLLOW_TEMPLATE'
  | 'ADJUSTED'
  | 'CONFLICT_PENDING'
  | 'EXPIRED';

export interface DraftSlotItem {
  lessonDate: string;
  slotStartAt: string;
}

export interface DraftSnapshot {
  mode: SchedulingBatchMode;
  studentProfileId: string;
  classId: string;
  priceTier: number | undefined;
  fromAvailability: boolean;
  cycleOffset: number;
  weekIndex: number;
  week1Template: TemplateSlotPattern[];
  templateWeekIndex?: 1 | 2 | 3 | 4 | null;
  adjustedWeeks: {
    weekAdjusted: Record<number, boolean>;
    weekManualSlots: Record<number, DraftSlotItem[]>;
  };
  selectedMakeupSlots: DraftSlotItem[];
}

export interface RenewalEditContext {
  orderId: string;
  orderKind: 'ONE_ON_ONE' | 'GROUP';
  source?: 'AUTO_RENEWAL' | 'PRE_SCHEDULED';
  preScheduleKind?: 'FIXED' | 'TEMP' | null;
  lessonCount: number;
  expectedEditVersion: number;
  teacherProfileId: string | null;
  studentProfileId: string | null;
  classId: string | null;
  cycleStart: string;
  permissions: {
    canEditBilling: boolean;
    canEditSchedule: boolean;
    canChangeTeacher: boolean;
  };
}

// Student-week calendars emit GRAY_OFF for free slots (CalendarGridService fallback).
// Only these colors represent an actual student occupation.
const STUDENT_OCCUPIED_CELL_COLORS = new Set<CalendarCellColor>([
  'ORANGE_FIXED',
  'YELLOW_TEMP',
  'BLUE_SUBBED',
  'RED_LEAVE_PENDING',
  'TEAL_GROUP',
  'RENEWAL_HOLD',
  'PRE_SCHEDULE_FIXED_HOLD',
  'PRE_SCHEDULE_TEMP_HOLD',
  'GRAY_GROUP_OCCUPIED',
]);

export const useCalendarStore = defineStore('calendar', () => {
  const viewKind = ref<CalendarViewKind>('TEACHER');
  const targetId = ref('');
  const initialCycleWeek = resolveCycleWeekForDate();
  const cycleOffset = ref(initialCycleWeek.cycleOffset);
  const weekIndex = ref(initialCycleWeek.weekIndex);
  const grid = ref<CalendarWeekGridDto | null>(null);
  const loading = ref(false);
  const error = ref('');
  const pickStudentProfileId = ref<string | undefined>(undefined);
  const bookingMode = ref<'PARENT_TEACHER_PICK' | undefined>(undefined);

  // Server clock offset & minute-aligned reactive tick for display-only slot expiry flip
  const serverOffsetMs = ref(0);
  const serverNowTickMs = ref(Date.now());
  let clockTickTimer: ReturnType<typeof setTimeout> | null = null;
  let clockVisibilityBound = false;
  let clockSubscribers = 0;

  function updateServerClock(serverNowMs: number | undefined): void {
    if (typeof serverNowMs !== 'number' || !Number.isFinite(serverNowMs)) return;
    const deviceNow = Date.now();
    serverOffsetMs.value = computeServerOffsetMs(serverNowMs, deviceNow);
    serverNowTickMs.value = getEstimatedServerNowMs(serverOffsetMs.value, deviceNow);
  }

  function refreshClockTick(): void {
    serverNowTickMs.value = getEstimatedServerNowMs(serverOffsetMs.value, Date.now());
  }

  function scheduleNextMinuteTick(): void {
    if (clockTickTimer !== null) {
      clearTimeout(clockTickTimer);
      clockTickTimer = null;
    }
    const now = Date.now();
    const delayMs = 60_000 - (now % 60_000) + 50;
    clockTickTimer = setTimeout(() => {
      clockTickTimer = null;
      refreshClockTick();
      if (clockSubscribers > 0) {
        scheduleNextMinuteTick();
      }
    }, delayMs);
  }

  function handleClockVisibilityChange(): void {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      refreshClockTick();
      if (clockSubscribers > 0) {
        scheduleNextMinuteTick();
      }
    }
  }

  function startClockTick(): () => void {
    clockSubscribers += 1;
    refreshClockTick();
    if (clockSubscribers === 1) {
      scheduleNextMinuteTick();
      if (typeof document !== 'undefined' && !clockVisibilityBound) {
        document.addEventListener('visibilitychange', handleClockVisibilityChange);
        clockVisibilityBound = true;
      }
    }
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      clockSubscribers = Math.max(0, clockSubscribers - 1);
      if (clockSubscribers === 0) {
        if (clockTickTimer !== null) {
          clearTimeout(clockTickTimer);
          clockTickTimer = null;
        }
        if (typeof document !== 'undefined' && clockVisibilityBound) {
          document.removeEventListener('visibilitychange', handleClockVisibilityChange);
          clockVisibilityBound = false;
        }
      }
    };
  }

  // Multi-week scheduling draft state (Step 2)
  const draftMode = ref<SchedulingBatchMode | null>(null);
  const draftStudentId = ref('');
  const draftClassId = ref('');
  const draftPriceTier = ref<number | undefined>(undefined);
  const draftFromAvailability = ref(false);
  const onlyAvailable = ref(true);
  const renewalContext = ref<RenewalEditContext | null>(null);

  const cycleGridsByWeek = ref<Record<number, CalendarWeekGridDto>>({});
  const templateSlots = ref<TemplateSlotPattern[]>([]);
  const templateWeekIndex = ref<1 | 2 | 3 | 4 | null>(4);
  const preScheduleContext = ref<PreSchedulePlanContext | null>(null);
  const lastPlanResult = ref<FourWeekPlanResult | null>(null);
  const weekAdjusted = ref<Record<number, boolean>>({ 1: false, 2: false, 3: false, 4: false });
  const weekManualSlots = ref<Record<number, DraftSlotItem[]>>({ 1: [], 2: [], 3: [], 4: [] });
  const selectedMakeupSlots = ref<DraftSlotItem[]>([]);
  const studentOccupiedKeys = ref<Set<string>>(new Set());
  let studentConflictLoadSeq = 0;

  const weekStates = ref<Record<number, WeekDraftState>>({
    1: 'FOLLOW_TEMPLATE',
    2: 'FOLLOW_TEMPLATE',
    3: 'FOLLOW_TEMPLATE',
    4: 'TEMPLATE',
  });
  const draftSlotsByWeek = ref<Record<number, DraftSlotItem[]>>({
    1: [],
    2: [],
    3: [],
    4: [],
  });
  const flashSlotKeys = ref<string[]>([]);

  function setPreScheduleContext(ctx: PreSchedulePlanContext | null): void {
    preScheduleContext.value = ctx;
    syncDraftDerivedState();
  }

  function syncDraftDerivedState(serverNowMs = serverNowTickMs.value): void {
    const mode = draftMode.value;
    if (!mode) return;

    if (mode === 'FIXED_4W' || mode === 'GROUP_4W') {
      const hasAnyGrid = Object.keys(cycleGridsByWeek.value).length > 0;
      if (!hasAnyGrid) return;

      const result = computeFourWeekPlans({
        templateSlots: templateSlots.value,
        cycleGridsByWeek: cycleGridsByWeek.value,
        weekAdjusted: weekAdjusted.value,
        weekManualSlots: weekManualSlots.value,
        isClass: mode === 'GROUP_4W',
        isBatchMode: true,
        serverNowMs,
        studentOccupiedKeys: studentOccupiedKeys.value,
        renewalOrderId: renewalContext.value?.orderId,
        preScheduleContext: preScheduleContext.value,
      });

      lastPlanResult.value = result;
      templateWeekIndex.value = result.templateWeekIndex;

      draftSlotsByWeek.value = {
        1: result.plansByWeek[1]?.slots ?? [],
        2: result.plansByWeek[2]?.slots ?? [],
        3: result.plansByWeek[3]?.slots ?? [],
        4: result.plansByWeek[4]?.slots ?? [],
      };
      weekStates.value = {
        1: result.plansByWeek[1]?.status ?? 'FOLLOW_TEMPLATE',
        2: result.plansByWeek[2]?.status ?? 'FOLLOW_TEMPLATE',
        3: result.plansByWeek[3]?.status ?? 'FOLLOW_TEMPLATE',
        4: result.plansByWeek[4]?.status ?? 'TEMPLATE',
      };
      return;
    }

    if (
      mode === 'GROUP_MAKEUP' ||
      (mode === 'TEMP_1V1' && renewalContext.value?.source === 'PRE_SCHEDULED')
    ) {
      const nextByWeek: Record<number, DraftSlotItem[]> = { 1: [], 2: [], 3: [], 4: [] };
      const allWeeks = Object.entries(cycleGridsByWeek.value);
      if (allWeeks.length > 0) {
        for (const slot of selectedMakeupSlots.value) {
          let matchedWeek = weekIndex.value;
          for (const [wKey, wGrid] of allWeeks) {
            if (wGrid.days.some((d) => d.lessonDate === slot.lessonDate)) {
              matchedWeek = Number(wKey);
              break;
            }
          }
          if (!nextByWeek[matchedWeek]) nextByWeek[matchedWeek] = [];
          nextByWeek[matchedWeek].push(slot);
        }
      } else {
        nextByWeek[weekIndex.value] = [...selectedMakeupSlots.value];
      }
      draftSlotsByWeek.value = nextByWeek;
    }
  }

  watch(
    [templateSlots, weekAdjusted, weekManualSlots, selectedMakeupSlots, cycleGridsByWeek, draftMode],
    () => {
      syncDraftDerivedState();
    },
    { deep: true }
  );

  async function fetchGrid(params?: {
    kind?: CalendarViewKind;
    id?: string;
    cycleOffset?: number;
    weekIndex?: number;
    studentProfileId?: string;
    bookingMode?: 'PARENT_TEACHER_PICK';
  }): Promise<void> {
    const targetChanged =
      (params?.kind && params.kind !== viewKind.value) ||
      (params?.id !== undefined && params.id !== targetId.value) ||
      (params?.cycleOffset !== undefined && params.cycleOffset !== cycleOffset.value);

    if (params?.kind) viewKind.value = params.kind;
    if (params?.id !== undefined) targetId.value = params.id;
    if (params?.cycleOffset !== undefined) cycleOffset.value = params.cycleOffset;
    if (params?.weekIndex !== undefined) weekIndex.value = params.weekIndex;
    if (params && 'bookingMode' in params) {
      bookingMode.value = params.bookingMode;
      pickStudentProfileId.value = params.studentProfileId;
    } else if (params?.kind && params.kind !== 'TEACHER') {
      bookingMode.value = undefined;
      pickStudentProfileId.value = undefined;
    }

    if (targetChanged) {
      cycleGridsByWeek.value = {};
    }

    if (!targetId.value) {
      grid.value = null;
      return;
    }

    loading.value = true;
    error.value = '';
    try {
      if (viewKind.value === 'TEACHER') {
        const fetched = await getTeacherWeekGrid({
          teacherId: targetId.value,
          cycleOffset: cycleOffset.value,
          weekIndex: weekIndex.value,
          studentProfileId: bookingMode.value === 'PARENT_TEACHER_PICK' ? pickStudentProfileId.value : undefined,
          bookingMode: bookingMode.value,
        });
        grid.value = fetched;
        updateServerClock(fetched.serverNowMs);
        cycleGridsByWeek.value = {
          ...cycleGridsByWeek.value,
          [weekIndex.value]: fetched,
        };
        syncDraftDerivedState();
      } else if (viewKind.value === 'STUDENT') {
        const fetched = await getStudentWeekGrid({
          studentProfileId: targetId.value,
          cycleOffset: cycleOffset.value,
          weekIndex: weekIndex.value,
        });
        grid.value = fetched;
        updateServerClock(fetched.serverNowMs);
      } else {
        const fetched = await getGroupClassWeekGrid({
          classId: targetId.value,
          cycleOffset: cycleOffset.value,
          weekIndex: weekIndex.value,
        });
        grid.value = fetched;
        updateServerClock(fetched.serverNowMs);
      }
    } catch (err: unknown) {
      error.value = err instanceof Error ? err.message : 'Failed to load calendar';
    } finally {
      loading.value = false;
    }
  }

  async function fetchAllCycleWeeks(
    teacherId?: string,
    nextCycleOffset?: number,
    options?: { snapToTemplateWeek?: boolean; resetBatchDraft?: boolean }
  ): Promise<void> {
    if (teacherId !== undefined) {
      viewKind.value = 'TEACHER';
      targetId.value = teacherId;
    }
    if (nextCycleOffset !== undefined) {
      cycleOffset.value = nextCycleOffset;
    }
    if (options?.resetBatchDraft) {
      templateSlots.value = [];
      weekAdjusted.value = { 1: false, 2: false, 3: false, 4: false };
      weekManualSlots.value = { 1: [], 2: [], 3: [], 4: [] };
      selectedMakeupSlots.value = [];
    }
    if (!targetId.value) {
      grid.value = null;
      cycleGridsByWeek.value = {};
      return;
    }

    loading.value = true;
    error.value = '';
    try {
      const [g1, g2, g3, g4] = await Promise.all(
        [1, 2, 3, 4].map((w) =>
          getTeacherWeekGrid({
            teacherId: targetId.value,
            cycleOffset: cycleOffset.value,
            weekIndex: w,
          })
        )
      );
      cycleGridsByWeek.value = { 1: g1, 2: g2, 3: g3, 4: g4 };
      const initialGrid = cycleGridsByWeek.value[weekIndex.value] ?? g4;
      updateServerClock(initialGrid.serverNowMs);
      syncDraftDerivedState();
      if (options?.snapToTemplateWeek) {
        weekIndex.value = templateWeekIndex.value ?? 4;
      }
      grid.value = cycleGridsByWeek.value[weekIndex.value] ?? g4;
    } catch (err: unknown) {
      error.value = err instanceof Error ? err.message : 'Failed to load 4-week calendar';
    } finally {
      loading.value = false;
    }
  }

  async function loadStudentConflicts(params: {
    studentProfileId: string;
    cycleOffset: number;
    weekIndices?: number[];
  }): Promise<void> {
    const seq = ++studentConflictLoadSeq;
    studentOccupiedKeys.value = new Set();
    try {
      const weekIndices = params.weekIndices ?? [1, 2, 3, 4];
      const grids = await Promise.all(
        weekIndices.map((weekIndex) =>
          getStudentWeekGrid({
            studentProfileId: params.studentProfileId,
            cycleOffset: params.cycleOffset,
            weekIndex,
          })
        )
      );
      if (seq !== studentConflictLoadSeq) return;

      const occupied = new Set<string>();
      for (const weekGrid of grids) {
        for (const day of weekGrid.days) {
          for (const cell of Object.values(day.cells)) {
            if (STUDENT_OCCUPIED_CELL_COLORS.has(cell.color)) {
              occupied.add(`${day.lessonDate}|${cell.slotStartAt}`);
            }
          }
        }
      }
      studentOccupiedKeys.value = occupied;
      syncDraftDerivedState();
    } catch (err: unknown) {
      if (seq !== studentConflictLoadSeq) return;
      studentOccupiedKeys.value = new Set();
      error.value = err instanceof Error ? err.message : 'Failed to load student conflicts';
      syncDraftDerivedState();
    }
  }

  function clearStudentConflicts(): void {
    studentConflictLoadSeq += 1;
    studentOccupiedKeys.value = new Set();
    syncDraftDerivedState();
  }

  function startDraft(params: {
    mode: SchedulingBatchMode;
    studentProfileId?: string;
    classId?: string;
    priceTierPoints?: number;
    fromAvailability?: boolean;
  }): void {
    renewalContext.value = null;
    const nextStudentId = params.studentProfileId ?? '';
    if (nextStudentId !== draftStudentId.value) {
      studentConflictLoadSeq += 1;
      studentOccupiedKeys.value = new Set();
    }
    draftMode.value = params.mode;
    draftStudentId.value = nextStudentId;
    draftClassId.value = params.classId ?? '';
    draftPriceTier.value = params.priceTierPoints;
    if (params.fromAvailability !== undefined) {
      draftFromAvailability.value = params.fromAvailability;
    }
    templateSlots.value = [];
    templateWeekIndex.value = 4;
    lastPlanResult.value = null;
    weekAdjusted.value = { 1: false, 2: false, 3: false, 4: false };
    weekManualSlots.value = { 1: [], 2: [], 3: [], 4: [] };
    selectedMakeupSlots.value = [];
    weekStates.value = {
      1: 'FOLLOW_TEMPLATE',
      2: 'FOLLOW_TEMPLATE',
      3: 'FOLLOW_TEMPLATE',
      4: 'TEMPLATE',
    };
    draftSlotsByWeek.value = { 1: [], 2: [], 3: [], 4: [] };
  }

  function startRenewalDraft(context: RenewalEditContext): void {
    const mode: SchedulingBatchMode =
      context.source === 'PRE_SCHEDULED' && context.preScheduleKind === 'TEMP'
        ? 'TEMP_1V1'
        : context.orderKind === 'GROUP'
          ? 'GROUP_4W'
          : 'FIXED_4W';
    startDraft({
      mode,
      studentProfileId: context.studentProfileId ?? undefined,
      classId: context.classId ?? undefined,
    });
    renewalContext.value = {
      ...context,
      permissions: { ...context.permissions },
    };
    if (context.teacherProfileId) {
      viewKind.value = 'TEACHER';
      targetId.value = context.teacherProfileId;
    }
  }

  /**
   * Seeds the four-week draft from the renewal order's own HOLDs. The resolved
   * template week (usually Week 4, falling back 4 -> 3 -> 2 -> 1) becomes the
   * template; any earlier week whose pattern differs (including when the
   * template week is empty due to a conflict skip-gap) is marked adjusted with
   * its exact HOLD slots so no existing hold is lost.
   */
  function preloadRenewalHolds(holds: readonly RenewalHold[]): void {
    const groups = groupRenewalHoldsByWeek(holds);

    const tplWeek =
      resolveTemplateWeekIndex({
        cycleGridsByWeek: cycleGridsByWeek.value,
        serverNowMs: serverNowTickMs.value,
        isClass: draftMode.value === 'GROUP_4W',
        isRenewalMode: true,
      }) ?? 4;

    const tplPatterns = (groups[tplWeek] ?? []).map((hold) => ({
      weekday: hold.weekday,
      slotStartAt: slotIndexToHm(hold.startSlot),
    }));
    const templateKeys = new Set(
      tplPatterns.map((slot) => `${slot.weekday}|${slot.slotStartAt}`)
    );

    const nextAdjusted: Record<number, boolean> = { 1: false, 2: false, 3: false, 4: false };
    const nextManual: Record<number, DraftSlotItem[]> = { 1: [], 2: [], 3: [], 4: [] };

    for (const week of [1, 2, 3, 4] as const) {
      if (week >= tplWeek) continue;
      const weekGroup = groups[week] ?? [];
      const weekSlots = weekGroup.map((hold) => ({
        lessonDate: hold.lessonDate,
        slotStartAt: slotIndexToHm(hold.startSlot),
      }));
      const weekKeys = new Set(
        weekGroup.map((hold) => `${hold.weekday}|${slotIndexToHm(hold.startSlot)}`)
      );
      const matchesTemplate =
        weekKeys.size === templateKeys.size &&
        [...weekKeys].every((key) => templateKeys.has(key));
      if (!matchesTemplate) {
        nextAdjusted[week] = true;
        nextManual[week] = weekSlots;
      }
    }

    templateWeekIndex.value = tplWeek;
    templateSlots.value = tplPatterns;
    weekAdjusted.value = nextAdjusted;
    weekManualSlots.value = nextManual;
    syncDraftDerivedState();
  }

  /**
   * Seeds the draft from a PRE_SCHEDULED order's own holds.
   * - TEMP_1V1: stores exact `{ lessonDate, slotStartAt }` items in `selectedMakeupSlots`.
   * - FIXED_4W: converts holds into RenewalHold shape and delegates to `preloadRenewalHolds`.
   */
  function preloadPreScheduleHolds(
    holds: readonly { lessonDate: string; slotStartAt: string; slotEndAt?: string }[]
  ): void {
    if (draftMode.value === 'TEMP_1V1') {
      selectedMakeupSlots.value = holds.map((hold) => ({
        lessonDate: hold.lessonDate,
        slotStartAt: hold.slotStartAt,
      }));
      syncDraftDerivedState();
      return;
    }

    const converted: RenewalHold[] = holds.map((hold) => {
      const startSlot = hmToSlotIndex(hold.slotStartAt);
      const { weekIndex: resolvedWeek } = resolveCycleWeekForDate(hold.lessonDate);
      return {
        lessonDate: hold.lessonDate,
        slotStartAt: hold.slotStartAt,
        slotEndAt: hold.slotEndAt ?? slotIndexToHm(startSlot + 1),
        weekIndex: resolvedWeek,
        weekday: getWeekdayIso(hold.lessonDate),
        startSlot,
        isGroupHold: false,
      };
    });
    preloadRenewalHolds(converted);
  }

  function toggleTemplateSlot(weekday: number, slotStartAt: string): void {
    const next = [...templateSlots.value];
    const idx = next.findIndex((s) => s.weekday === weekday && s.slotStartAt === slotStartAt);
    if (idx >= 0) {
      next.splice(idx, 1);
    } else {
      next.push({ weekday, slotStartAt });
    }
    templateSlots.value = next;
    syncDraftDerivedState();
  }

  function toggleWeekManualSlot(
    week: number,
    lessonDate: string,
    weekday: number,
    slotStartAt: string,
    currentPlanSlots: DraftSlotItem[]
  ): void {
    const tplWeek = templateWeekIndex.value;
    if (tplWeek === null) return;
    if (week === tplWeek) {
      toggleTemplateSlot(weekday, slotStartAt);
      return;
    }
    if (week > tplWeek) {
      return;
    }

    const baseSlots = weekAdjusted.value[week]
      ? [...(weekManualSlots.value[week] ?? [])]
      : [...currentPlanSlots];

    const idx = baseSlots.findIndex(
      (s) => s.lessonDate === lessonDate && s.slotStartAt === slotStartAt
    );
    if (idx >= 0) {
      baseSlots.splice(idx, 1);
    } else {
      baseSlots.push({ lessonDate, slotStartAt });
    }

    weekAdjusted.value = {
      ...weekAdjusted.value,
      [week]: true,
    };
    weekManualSlots.value = {
      ...weekManualSlots.value,
      [week]: baseSlots,
    };
    syncDraftDerivedState();
  }

  function toggleMakeupSlot(lessonDate: string, slotStartAt: string): void {
    const next = [...selectedMakeupSlots.value];
    const idx = next.findIndex(
      (s) => s.lessonDate === lessonDate && s.slotStartAt === slotStartAt
    );
    if (idx >= 0) {
      next.splice(idx, 1);
    } else {
      next.push({ lessonDate, slotStartAt });
    }
    selectedMakeupSlots.value = next;
    syncDraftDerivedState();
  }

  function toggleDraftSlot(lessonDate: string, slotStartAt: string): void {
    if (draftMode.value === 'GROUP_MAKEUP') {
      toggleMakeupSlot(lessonDate, slotStartAt);
      return;
    }
    if (draftMode.value === 'FIXED_4W' || draftMode.value === 'GROUP_4W') {
      const weekday =
        grid.value?.days.find((d) => d.lessonDate === lessonDate)?.weekday ??
        getWeekdayIso(lessonDate);
      const tplWeek = templateWeekIndex.value;
      if (tplWeek === null) return;
      if (weekIndex.value === tplWeek) {
        toggleTemplateSlot(weekday, slotStartAt);
      } else if (weekIndex.value < tplWeek) {
        toggleWeekManualSlot(
          weekIndex.value,
          lessonDate,
          weekday,
          slotStartAt,
          draftSlotsByWeek.value[weekIndex.value] ?? []
        );
      }
      return;
    }

    const week = weekIndex.value;
    const current = [...(draftSlotsByWeek.value[week] ?? [])];
    const idx = current.findIndex(
      (s) => s.lessonDate === lessonDate && s.slotStartAt === slotStartAt
    );
    if (idx >= 0) {
      current.splice(idx, 1);
    } else {
      current.push({ lessonDate, slotStartAt });
    }
    draftSlotsByWeek.value[week] = current;
    if (week > 1) {
      weekStates.value[week] = 'ADJUSTED';
    }
  }

  function restoreWeekToTemplate(week: number): void {
    const tplWeek = templateWeekIndex.value;
    if (tplWeek === null || week >= tplWeek) return;
    weekAdjusted.value = {
      ...weekAdjusted.value,
      [week]: false,
    };
    weekManualSlots.value = {
      ...weekManualSlots.value,
      [week]: [],
    };

    if (
      (draftMode.value === 'FIXED_4W' || draftMode.value === 'GROUP_4W') &&
      Object.keys(cycleGridsByWeek.value).length > 0
    ) {
      syncDraftDerivedState();
      return;
    }

    const tplSlots = draftSlotsByWeek.value[tplWeek] ?? [];
    const dayShift = (week - tplWeek) * 7;
    draftSlotsByWeek.value[week] = tplSlots.map((slot) => {
      const [y, m, d] = slot.lessonDate.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d + dayShift));
      return {
        lessonDate: dt.toISOString().slice(0, 10),
        slotStartAt: slot.slotStartAt,
      };
    });
    weekStates.value[week] = 'FOLLOW_TEMPLATE';
  }

  async function applyServerConflictHints(_errorPayload?: unknown): Promise<void> {
    const mode = draftMode.value;
    if (!mode || !targetId.value) return;

    if (mode === 'FIXED_4W' || mode === 'GROUP_4W') {
      await fetchAllCycleWeeks();
      const serverNowMs = serverNowTickMs.value;
      const isClass = mode === 'GROUP_4W';
      const cleanedManual: Record<number, DraftSlotItem[]> = { ...weekManualSlots.value };
      for (const w of [1, 2, 3, 4] as const) {
        if (!weekAdjusted.value[w]) continue;
        const wGrid = cycleGridsByWeek.value[w];
        if (!wGrid) continue;
        cleanedManual[w] = (cleanedManual[w] ?? []).filter(
          (s) =>
            checkCellBookable(
              wGrid,
              s.lessonDate,
              s.slotStartAt,
              isClass,
              false,
              serverNowMs,
              'zh',
              renewalContext.value?.orderId
            ).ok
        );
      }
      weekManualSlots.value = cleanedManual;
      syncDraftDerivedState(serverNowMs);
    } else {
      await fetchGrid();
      if (mode === 'GROUP_MAKEUP' && grid.value) {
        const serverNowMs = serverNowTickMs.value;
        const activeGrid = grid.value;
        selectedMakeupSlots.value = selectedMakeupSlots.value.filter((s) => {
          const inGrid = activeGrid.days.some((d) => d.lessonDate === s.lessonDate);
          if (!inGrid) return true;
          return checkCellBookable(
            activeGrid,
            s.lessonDate,
            s.slotStartAt,
            true,
            false,
            serverNowMs,
            'zh',
            renewalContext.value?.orderId
          ).ok;
        });
        syncDraftDerivedState(serverNowMs);
      }
    }
  }

  function captureDraftSnapshot(): DraftSnapshot | null {
    if (!draftMode.value) return null;
    const clonedManual: Record<number, DraftSlotItem[]> = {};
    for (const [k, list] of Object.entries(weekManualSlots.value)) {
      clonedManual[Number(k)] = list.map((item) => ({ ...item }));
    }
    return {
      mode: draftMode.value,
      studentProfileId: draftStudentId.value,
      classId: draftClassId.value,
      priceTier: draftPriceTier.value,
      fromAvailability: draftFromAvailability.value,
      cycleOffset: cycleOffset.value,
      weekIndex: weekIndex.value,
      week1Template: templateSlots.value.map((item) => ({ ...item })),
      templateWeekIndex: templateWeekIndex.value,
      adjustedWeeks: {
        weekAdjusted: { ...weekAdjusted.value },
        weekManualSlots: clonedManual,
      },
      selectedMakeupSlots: selectedMakeupSlots.value.map((item) => ({ ...item })),
    };
  }

  function restoreDraftSnapshot(snapshot: DraftSnapshot): void {
    renewalContext.value = null;
    error.value = '';
    draftMode.value = snapshot.mode;
    draftStudentId.value = snapshot.studentProfileId;
    draftClassId.value = snapshot.classId;
    draftPriceTier.value = snapshot.priceTier;
    draftFromAvailability.value = snapshot.fromAvailability;
    cycleOffset.value = snapshot.cycleOffset;
    weekIndex.value = snapshot.weekIndex;
    templateSlots.value = snapshot.week1Template.map((item) => ({ ...item }));
    if (snapshot.templateWeekIndex !== undefined) {
      templateWeekIndex.value = snapshot.templateWeekIndex;
    }
    weekAdjusted.value = {
      1: false,
      2: false,
      3: false,
      4: false,
      ...snapshot.adjustedWeeks.weekAdjusted,
    };
    const restoredManual: Record<number, DraftSlotItem[]> = { 1: [], 2: [], 3: [], 4: [] };
    for (const [k, list] of Object.entries(snapshot.adjustedWeeks.weekManualSlots)) {
      restoredManual[Number(k)] = list.map((item) => ({ ...item }));
    }
    weekManualSlots.value = restoredManual;
    selectedMakeupSlots.value = snapshot.selectedMakeupSlots.map((item) => ({ ...item }));
    syncDraftDerivedState();
  }

  function clearDraft(): void {
    studentConflictLoadSeq += 1;
    studentOccupiedKeys.value = new Set();
    draftMode.value = null;
    draftStudentId.value = '';
    draftClassId.value = '';
    draftPriceTier.value = undefined;
    draftFromAvailability.value = false;
    renewalContext.value = null;
    templateSlots.value = [];
    templateWeekIndex.value = 4;
    preScheduleContext.value = null;
    lastPlanResult.value = null;
    weekAdjusted.value = { 1: false, 2: false, 3: false, 4: false };
    weekManualSlots.value = { 1: [], 2: [], 3: [], 4: [] };
    selectedMakeupSlots.value = [];
    weekStates.value = {
      1: 'FOLLOW_TEMPLATE',
      2: 'FOLLOW_TEMPLATE',
      3: 'FOLLOW_TEMPLATE',
      4: 'TEMPLATE',
    };
    draftSlotsByWeek.value = { 1: [], 2: [], 3: [], 4: [] };
  }

  function triggerFlashSlots(keys: string[]): void {
    flashSlotKeys.value = [...keys];
    setTimeout(() => {
      flashSlotKeys.value = [];
    }, 1000);
  }

  return {
    viewKind,
    targetId,
    cycleOffset,
    weekIndex,
    grid,
    loading,
    error,
    draftMode,
    draftStudentId,
    draftClassId,
    draftPriceTier,
    draftFromAvailability,
    onlyAvailable,
    renewalContext,
    cycleGridsByWeek,
    templateSlots,
    templateWeekIndex,
    preScheduleContext,
    lastPlanResult,
    weekAdjusted,
    weekManualSlots,
    selectedMakeupSlots,
    weekStates,
    draftSlotsByWeek,
    flashSlotKeys,
    studentOccupiedKeys,
    serverOffsetMs,
    serverNowTickMs,
    updateServerClock,
    startClockTick,
    fetchGrid,
    fetchAllCycleWeeks,
    setPreScheduleContext,
    loadStudentConflicts,
    clearStudentConflicts,
    startDraft,
    startRenewalDraft,
    preloadRenewalHolds,
    preloadPreScheduleHolds,
    toggleTemplateSlot,
    toggleWeekManualSlot,
    toggleMakeupSlot,
    toggleDraftSlot,
    restoreWeekToTemplate,
    applyServerConflictHints,
    captureDraftSnapshot,
    restoreDraftSnapshot,
    clearDraft,
    triggerFlashSlots,
  };
});
