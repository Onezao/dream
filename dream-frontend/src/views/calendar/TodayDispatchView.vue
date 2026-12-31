<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import { usePageHeaderStore } from '../../stores/pageHeader';
import {
  DreamButton,
  DreamFormInput,
  type DreamSelectOption,
} from '../../components/ui';
import TodayDispatchGrid from '../../components/calendar/TodayDispatchGrid.vue';
import PostStartConfirmModal from '../../components/calendar/PostStartConfirmModal.vue';
import { useCalendarStore } from '../../stores/calendar';
import { extractPostStartConfirmDetails } from '../../utils/slotExpiry';
import TodayDispatchCellSheet from '../../components/calendar/TodayDispatchCellSheet.vue';
import TodayDispatchFreeSheet from '../../components/calendar/TodayDispatchFreeSheet.vue';
import {
  getTodayDispatch,
  type DispatchScope,
  type TodayDispatchCellDto,
  type TodayDispatchDto,
} from '../../api/calendar';
import { moveSameTeacher } from '../../api/attendance';
import { getSubstitutionCandidates } from '../../api/substitution';
import { listAdminStudents, listMonitorStudents } from '../../api/students';
import { parseApiFormError } from '../../utils/apiError';
import {
  buildDispatchColumns,
  findCompareSearchConflictHint,
  findConsecutiveLessons,
  findSameDayFreeSlots,
  formatTabSlashDate,
  getWeekdayLabel,
  parseServerNowUtc8,
  type DispatchCompareState,
  type DispatchGridColumn,
  type ServerUtc8Clock,
} from '../../utils/todayDispatch';

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const calendarStore = useCalendarStore();
const pageHeaderStore = usePageHeaderStore();

const dayOffset = ref<number>(0);
const viewMode = ref<'TEACHER' | 'STUDENT_CLASS'>('TEACHER');
const scope = ref<DispatchScope>(
  authStore.hasAnyRole(['admin']) && route.query.scope !== 'MANAGED' ? 'ALL' : 'MANAGED'
);
const onlyAnomaly = ref<'ALL' | 'ANOMALY'>(
  route.query.onlyAnomaly === 'true' ? 'ANOMALY' : 'ALL'
);
const keyword = ref('');
const suppressFilterWatch = ref(false);

const loading = ref(false);
const pageError = ref('');
const dispatchData = ref<TodayDispatchDto | null>(null);
const clockTickMs = ref(Date.now());
const clockAnchor = ref<ServerUtc8Clock | null>(null);

const studentOptions = ref<DreamSelectOption[]>([]);

// Same-screen Compare Mode state
const compareState = ref<DispatchCompareState | null>(null);
const compareIncidentColumn = ref<DispatchGridColumn | null>(null);
const compareIncidentCell = ref<TodayDispatchCellDto | null>(null);
const preselectedSubTeacherId = ref<string | null>(null);

// Grid same-teacher move mode state
const gridMoveState = ref<{
  teacherId: string;
  teacherName: string;
  lessonDate: string;
  timeslotIds: string[];
  isGroup: boolean;
  count: number;
  targetSlots: Set<string>;
} | null>(null);

// Cell action sheet state
const cellSheetVisible = ref(false);
const selectedColumn = ref<DispatchGridColumn | null>(null);
const selectedCell = ref<TodayDispatchCellDto | null>(null);
const selectedConsecutiveTimeslotIds = ref<string[]>([]);

// Free cell action sheet state
const freeSheetVisible = ref(false);
const selectedFreeTeacher = ref<{
  teacherId: string;
  teacherName: string;
  priceTierPoints: number | null;
  cells: Record<string, TodayDispatchCellDto>;
  isManagedByActor: boolean;
} | null>(null);
const selectedFreeCell = ref<TodayDispatchCellDto | null>(null);

const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const myMonitorProfileId = computed(() => authStore.dreamContext?.monitorProfile?.id ?? null);

const serverNowMs = computed(() => {
  if (clockAnchor.value) {
    return clockAnchor.value.nowMs(clockTickMs.value);
  }
  return clockTickMs.value;
});

const currentUtc8Hm = computed(() => {
  if (clockAnchor.value) {
    return clockAnchor.value.hm(clockTickMs.value);
  }
  return dispatchData.value?.serverNowHm ?? '09:00';
});

const loadedLessonDate = computed(() => {
  if (dispatchData.value?.lessonDate) return dispatchData.value.lessonDate;
  return new Date(serverNowMs.value + 8 * 3600_000).toISOString().slice(0, 10);
});

const loadedWeekday = computed(() => getWeekdayLabel(loadedLessonDate.value, locale.value));
const loadedSlashDate = computed(() =>
  formatTabSlashDate(loadedLessonDate.value, dayOffset.value, dayOffset.value)
);

const dayPills = computed(() => [
  { offset: -1, label: t('dispatch.days.yesterday') },
  { offset: 0, label: t('dispatch.days.today') },
  { offset: 1, label: t('dispatch.days.tomorrow') },
  { offset: 2, label: t('dispatch.days.dayAfter') },
  { offset: 3, label: t('dispatch.days.inThreeDays') },
].map((item) => ({
  ...item,
  slash: formatTabSlashDate(loadedLessonDate.value, dayOffset.value, item.offset),
})));

const abnormalTotalCount = computed(() => {
  const data = dispatchData.value;
  if (!data) return 0;
  if (viewMode.value === 'TEACHER') {
    if (data.teachers.length > 0) {
      return data.teachers
        .filter((col) => (scope.value === 'MANAGED' ? col.isManagedByActor : true))
        .reduce((sum, col) => sum + col.abnormalCount, 0);
    }
    return data.anomalies.length;
  }
  const merged = [...data.students, ...data.groupClasses];
  if (merged.length > 0) {
    return merged.reduce((sum, col) => sum + col.abnormalCount, 0);
  }
  return data.anomalies.length;
});

const visibleColumns = computed<DispatchGridColumn[]>(() => {
  if (!dispatchData.value) return [];
  return buildDispatchColumns({
    dispatch: dispatchData.value,
    viewMode: viewMode.value,
    scope: scope.value,
    onlyAnomaly: onlyAnomaly.value === 'ANOMALY',
    keyword: keyword.value,
    compareState: compareState.value,
    locale: locale.value,
    isAdmin: isAdmin.value,
    myMonitorProfileId: myMonitorProfileId.value,
    serverNowMs: serverNowMs.value,
  });
});

const compareConflictHintText = computed(() => {
  if (!dispatchData.value || !compareState.value) return '';
  const hint = findCompareSearchConflictHint({
    teachers: dispatchData.value.teachers,
    compareState: compareState.value,
    keyword: keyword.value,
  });
  if (!hint) return '';
  const weekday = getWeekdayLabel(dispatchData.value.lessonDate, locale.value);
  return t(
    hint.reasonKind === 'BOOKED'
      ? 'dispatch.compareConflictBooked'
      : 'dispatch.compareConflictClosed',
    {
      teacher: hint.teacherName,
      weekday,
      time: hint.slotTime,
    }
  );
});

const compareBannerTeacherName = computed(() => {
  if (!compareState.value || !dispatchData.value) return '';
  const found = dispatchData.value.teachers.find(
    (item) => item.teacherId === compareState.value?.incidentTeacherId
  );
  return found?.shortName || found?.displayName || '';
});

const consecutiveCellsForSelected = computed<TodayDispatchCellDto[]>(() => {
  if (!selectedColumn.value || !selectedCell.value) return [];
  return findConsecutiveLessons(selectedColumn.value, selectedCell.value.slotStartAt);
});

function computeBlockedSlotsForCell(
  cell: TodayDispatchCellDto | null,
  excludeCells: TodayDispatchCellDto[]
): Set<string> {
  const blocked = new Set<string>();
  if (!cell || !dispatchData.value) return blocked;
  const excludeIds = new Set(excludeCells.map((c) => c.timeslotId).filter(Boolean));

  if (cell.slotKind === 'ONE_ON_ONE' && cell.studentProfileId) {
    const stu = dispatchData.value.students.find(
      (s) => s.studentProfileId === cell.studentProfileId
    );
    if (stu) {
      for (const [hm, c] of Object.entries(stu.cells)) {
        if (c.timeslotId && excludeIds.has(c.timeslotId)) continue;
        if (
          c.timeslotId ||
          c.color === 'RENEWAL_HOLD' ||
          c.color === 'PRE_SCHEDULE_FIXED_HOLD' ||
          c.color === 'PRE_SCHEDULE_TEMP_HOLD'
        ) {
          blocked.add(hm);
        }
      }
    }
  } else if (cell.slotKind === 'GROUP' && cell.classId) {
    const cls = dispatchData.value.groupClasses.find((g) => g.classId === cell.classId);
    if (cls) {
      for (const [hm, c] of Object.entries(cls.cells)) {
        if (c.timeslotId && excludeIds.has(c.timeslotId)) continue;
        if (
          c.timeslotId ||
          c.coveredByPrevSlot ||
          c.color === 'RENEWAL_HOLD' ||
          c.color === 'PRE_SCHEDULE_FIXED_HOLD' ||
          c.color === 'PRE_SCHEDULE_TEMP_HOLD'
        ) {
          blocked.add(hm);
        }
      }
    }
  }
  return blocked;
}

const activeSelectedCells = computed<TodayDispatchCellDto[]>(() => {
  if (selectedConsecutiveTimeslotIds.value.length === 0) {
    return consecutiveCellsForSelected.value;
  }
  const idSet = new Set(selectedConsecutiveTimeslotIds.value);
  const matched = consecutiveCellsForSelected.value.filter(
    (c) => c.timeslotId && idSet.has(c.timeslotId)
  );
  return matched.length > 0 ? matched : consecutiveCellsForSelected.value;
});

const sameDayFreeSlotsForSelected = computed<string[]>(() => {
  if (!selectedCell.value || !dispatchData.value) return [];
  const teacherId =
    selectedCell.value.originalTeacherId || selectedCell.value.currentTeacherId;
  if (!teacherId) return [];
  const isGroup = selectedCell.value.slotKind === 'GROUP';
  const count = Math.max(1, activeSelectedCells.value.length);
  const blocked = computeBlockedSlotsForCell(
    selectedCell.value,
    activeSelectedCells.value
  );
  return findSameDayFreeSlots({
    teachers: dispatchData.value.teachers,
    teacherId,
    dayOffset: dayOffset.value,
    currentUtc8Hm: currentUtc8Hm.value,
    isGroup,
    count,
    blockedSlots: blocked,
    limit: 8,
  });
});

watch(
  [loadedWeekday, loadedSlashDate, abnormalTotalCount, locale],
  () => {
    const subtitle =
      abnormalTotalCount.value > 0
        ? t('dispatch.bannerSubtitleWithCount', {
            weekday: loadedWeekday.value,
            date: loadedSlashDate.value,
            count: abnormalTotalCount.value,
          })
        : t('dispatch.bannerSubtitleClear', {
            weekday: loadedWeekday.value,
            date: loadedSlashDate.value,
          });
    pageHeaderStore.setOverride({
      title: t('dispatch.bannerTitle'),
      subtitle,
    });
  },
  { immediate: true }
);

async function loadStudentOptions(): Promise<void> {
  try {
    const students = isAdmin.value ? await listAdminStudents() : await listMonitorStudents();
    studentOptions.value = students.map((s) => ({
      value: s.id,
      label: s.nickname,
    }));
  } catch {
    // Non-blocking fallback
  }
}

async function loadDispatch(): Promise<void> {
  loading.value = true;
  pageError.value = '';
  try {
    const data = await getTodayDispatch({
      dayOffset: dayOffset.value,
      viewMode: viewMode.value,
      scope: scope.value,
      onlyAnomaly: onlyAnomaly.value === 'ANOMALY',
    });
    dispatchData.value = data;
    if (typeof data.serverNowMs === 'number' && Number.isFinite(data.serverNowMs)) {
      calendarStore.updateServerClock(data.serverNowMs);
    }
    if (data.serverNowUtc8) {
      clockAnchor.value = parseServerNowUtc8(data.serverNowUtc8);
      clockTickMs.value = Date.now();
    }
  } catch (err: unknown) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
  }
}

function exitCompare(): void {
  compareState.value = null;
  compareIncidentColumn.value = null;
  compareIncidentCell.value = null;
  preselectedSubTeacherId.value = null;
}

function exitGridMove(): void {
  gridMoveState.value = null;
}

function handleCellClick(col: DispatchGridColumn, cell: TodayDispatchCellDto): void {
  selectedColumn.value = col;
  selectedCell.value = cell;
  selectedConsecutiveTimeslotIds.value = [];
  preselectedSubTeacherId.value = null;
  cellSheetVisible.value = true;
}

function handleFreeCellClick(col: DispatchGridColumn, cell: TodayDispatchCellDto): void {
  if (!dispatchData.value) return;
  if (cell.color === 'GRAY_EXPIRED') {
    selectedFreeTeacher.value = {
      teacherId: col.teacherId ?? '',
      teacherName: col.title,
      priceTierPoints: null,
      cells: col.cells,
      isManagedByActor: false,
    };
    selectedFreeCell.value = cell;
    freeSheetVisible.value = true;
    return;
  }
  if (col.kind !== 'TEACHER' || !col.teacherId) return;
  const teacher = dispatchData.value.teachers.find((item) => item.teacherId === col.teacherId);
  if (!teacher) return;
  selectedFreeTeacher.value = {
    teacherId: teacher.teacherId,
    teacherName: teacher.displayName,
    priceTierPoints: teacher.priceTierPoints,
    cells: teacher.cells,
    isManagedByActor: teacher.isManagedByActor,
  };
  selectedFreeCell.value = cell;
  freeSheetVisible.value = true;
}

async function handleToggleCompare(payload: {
  teacherId: string;
  startSlot: string;
  consecutiveSlots: string[];
  isGroup: boolean;
  timeslotIds: string[];
}): Promise<void> {
  if (compareState.value && compareState.value.incidentTeacherId === payload.teacherId && compareState.value.startSlot === payload.startSlot) {
    exitCompare();
    cellSheetVisible.value = false;
    return;
  }

  pageError.value = '';
  try {
    if (onlyAnomaly.value === 'ANOMALY') {
      suppressFilterWatch.value = true;
      onlyAnomaly.value = 'ALL';
      await nextTick();
      suppressFilterWatch.value = false;
      await loadDispatch();
    }
    const res = await getSubstitutionCandidates({
      timeslotIds: payload.timeslotIds,
    });
    compareIncidentColumn.value = selectedColumn.value;
    compareIncidentCell.value = selectedCell.value;
    compareState.value = {
      incidentTeacherId: payload.teacherId,
      startSlot: payload.startSlot,
      consecutiveSlots: payload.consecutiveSlots,
      isGroup: payload.isGroup,
      candidates: res.candidates,
      timeslotIds: payload.timeslotIds,
    };
    cellSheetVisible.value = false;
  } catch (err: unknown) {
    pageError.value = parseApiFormError(err).summary;
  }
}

function handleComparePickCandidate(teacherId: string): void {
  if (!compareIncidentColumn.value || !compareIncidentCell.value) return;
  selectedColumn.value = compareIncidentColumn.value;
  selectedCell.value = compareIncidentCell.value;
  selectedConsecutiveTimeslotIds.value = [];
  preselectedSubTeacherId.value = teacherId;
  cellSheetVisible.value = true;
}

function handleStartGridMove(payload: {
  teacherId: string;
  timeslotIds: string[];
  isGroup: boolean;
  count: number;
}): void {
  if (!dispatchData.value || !selectedCell.value) return;
  const teacher = dispatchData.value.teachers.find((item) => item.teacherId === payload.teacherId);
  if (!teacher) return;
  const blocked = computeBlockedSlotsForCell(selectedCell.value, consecutiveCellsForSelected.value);
  const targets = findSameDayFreeSlots({
    teachers: dispatchData.value.teachers,
    teacherId: payload.teacherId,
    dayOffset: dayOffset.value,
    currentUtc8Hm: currentUtc8Hm.value,
    isGroup: payload.isGroup,
    count: payload.count,
    blockedSlots: blocked,
    limit: 48,
  });
  gridMoveState.value = {
    teacherId: payload.teacherId,
    teacherName: teacher.shortName || teacher.displayName,
    lessonDate: selectedCell.value.lessonDate,
    timeslotIds: payload.timeslotIds,
    isGroup: payload.isGroup,
    count: payload.count,
    targetSlots: new Set(targets),
  };
  cellSheetVisible.value = false;
}

const postStartVisible = ref(false);
const postStartMinutes = ref(0);
const postStartLoading = ref(false);
const postStartError = ref('');
const pendingGridMoveSlot = ref<string | null>(null);

async function handleGridMoveTargetClick(
  targetSlot: string,
  confirmPostStart = false
): Promise<void> {
  if (!gridMoveState.value) return;
  pageError.value = '';
  try {
    await moveSameTeacher({
      timeslotIds: gridMoveState.value.timeslotIds,
      targetLessonDate: gridMoveState.value.lessonDate,
      targetSlotStartAt: targetSlot,
      ...(confirmPostStart ? { confirmPostStart: true } : {}),
    });
    gridMoveState.value = null;
    pendingGridMoveSlot.value = null;
    postStartVisible.value = false;
    await loadDispatch();
  } catch (err: unknown) {
    if (!confirmPostStart) {
      const details = extractPostStartConfirmDetails(err);
      if (details) {
        postStartMinutes.value = details.minutesSinceStart;
        postStartError.value = '';
        pendingGridMoveSlot.value = targetSlot;
        postStartVisible.value = true;
        return;
      }
    }
    const summary = parseApiFormError(err).summary;
    if (confirmPostStart) {
      postStartError.value = summary;
    } else {
      pageError.value = summary;
    }
  }
}

async function handlePostStartGridMoveConfirm(): Promise<void> {
  if (!pendingGridMoveSlot.value) return;
  postStartLoading.value = true;
  postStartError.value = '';
  try {
    await handleGridMoveTargetClick(pendingGridMoveSlot.value, true);
  } finally {
    postStartLoading.value = false;
  }
}

function handlePostStartGridMoveCancel(): void {
  pendingGridMoveSlot.value = null;
  postStartError.value = '';
}

async function handleSheetDone(): Promise<void> {
  exitCompare();
  exitGridMove();
  await loadDispatch();
}

function goBackToOps(): void {
  void router.push(isAdmin.value ? '/admin/ops-todos' : '/monitor/ops-todos');
}

watch([dayOffset, viewMode, scope, onlyAnomaly], () => {
  if (suppressFilterWatch.value) return;
  exitCompare();
  exitGridMove();
  void loadDispatch();
});

let clockTimer: ReturnType<typeof setInterval> | null = null;

onMounted(() => {
  void loadStudentOptions();
  void loadDispatch();
  clockTimer = setInterval(() => {
    clockTickMs.value = Date.now();
  }, 15_000);
});

onUnmounted(() => {
  if (clockTimer !== null) {
    clearInterval(clockTimer);
    clockTimer = null;
  }
  pageHeaderStore.reset();
});
</script>

<template>
  <div class="min-h-screen bg-white pb-6">
    <!-- Top Control Strip -->
    <div class="border-b border-slate-200 bg-white px-3 pb-2.5 pt-2">
      <!-- Sub-header: Back to Ops Center + Current Clock -->
      <div class="flex items-center justify-between gap-2">
        <button
          type="button"
          data-testid="dispatch-back-ops"
          class="flex h-8 items-center gap-0.5 text-[12px] font-semibold text-indigo-600 hover:text-indigo-700"
          @click="goBackToOps"
        >
          <t-icon name="chevron-left" size="16px" />
          <span>{{ t('dispatch.backToOps') }}</span>
        </button>
        <span
          data-testid="dispatch-clock-label"
          class="font-mono text-[12px] font-medium text-slate-600"
        >
          {{
            dayOffset === 0
              ? t('dispatch.currentClock', { time: currentUtc8Hm })
              : `${loadedWeekday} ${loadedSlashDate}`
          }}
        </span>
      </div>

      <!-- 5-Day 2-Line Quick Pills -->
      <div class="mt-1.5 grid grid-cols-5 gap-1.5" role="tablist">
        <button
          v-for="pill in dayPills"
          :key="`day-pill-${pill.offset}`"
          type="button"
          role="tab"
          :aria-selected="dayOffset === pill.offset"
          :data-testid="`dispatch-day-${pill.offset}`"
          :class="[
            'h-10 rounded-lg border text-center transition',
            dayOffset === pill.offset
              ? 'border-slate-900 bg-slate-900 text-white'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
          ]"
          @click="dayOffset = pill.offset"
        >
          <span class="block text-[12px] font-bold leading-tight">{{ pill.label }}</span>
          <span
            :class="[
              'block font-mono text-[11px] font-medium leading-tight',
              dayOffset === pill.offset ? 'text-white/80' : 'text-slate-600',
            ]"
          >
            {{ pill.slash }}
          </span>
        </button>
      </div>

      <!-- Segmented Filter Controls -->
      <div class="mt-2 flex flex-wrap items-center gap-1.5">
        <!-- View Mode -->
        <div
          class="flex shrink-0 items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-100 p-0.5"
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            :aria-selected="viewMode === 'TEACHER'"
            data-testid="dispatch-mode-teacher"
            :class="[
              'h-7 rounded-md px-2 text-[12px] font-semibold transition',
              viewMode === 'TEACHER'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-800',
            ]"
            @click="viewMode = 'TEACHER'"
          >
            {{ t('dispatch.viewTeacher') }}
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="viewMode === 'STUDENT_CLASS'"
            data-testid="dispatch-mode-student"
            :class="[
              'h-7 rounded-md px-2 text-[12px] font-semibold transition',
              viewMode === 'STUDENT_CLASS'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-800',
            ]"
            @click="viewMode = 'STUDENT_CLASS'"
          >
            {{ t('dispatch.viewStudentClass') }}
          </button>
        </div>

        <!-- All vs Anomaly -->
        <div
          class="flex shrink-0 items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-100 p-0.5"
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            :aria-selected="onlyAnomaly === 'ALL'"
            data-testid="dispatch-filter-all"
            :class="[
              'h-7 rounded-md px-2 text-[12px] font-semibold transition',
              onlyAnomaly === 'ALL'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-800',
            ]"
            @click="onlyAnomaly = 'ALL'"
          >
            {{ t('dispatch.allPill') }}
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="onlyAnomaly === 'ANOMALY'"
            data-testid="dispatch-filter-anomaly"
            :class="[
              'h-7 rounded-md px-2 text-[12px] font-semibold transition',
              onlyAnomaly === 'ANOMALY'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-800',
            ]"
            @click="onlyAnomaly = 'ANOMALY'"
          >
            {{
              dayOffset === 0
                ? t('dispatch.todayAnomalyCount', { count: abnormalTotalCount })
                : t('dispatch.dayAnomalyCount', { count: abnormalTotalCount })
            }}
          </button>
        </div>

        <!-- Scope Switch (TEACHER mode) -->
        <div
          v-if="viewMode === 'TEACHER'"
          class="flex shrink-0 items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-100 p-0.5"
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            :aria-selected="scope === 'MANAGED'"
            data-testid="dispatch-scope-managed"
            :class="[
              'h-7 rounded-md px-2 text-[12px] font-semibold transition',
              scope === 'MANAGED'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-800',
            ]"
            @click="scope = 'MANAGED'"
          >
            {{ t('dispatch.scopeManaged') }}
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="scope === 'ALL'"
            data-testid="dispatch-scope-all"
            :class="[
              'h-7 rounded-md px-2 text-[12px] font-semibold transition',
              scope === 'ALL'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-800',
            ]"
            @click="scope = 'ALL'"
          >
            {{ t('dispatch.scopeAll') }}
          </button>
        </div>
      </div>

      <!-- Instant Search Input (0ms client-side filter) -->
      <div class="mt-2 flex items-center gap-1.5">
        <div class="min-w-0 flex-1">
          <DreamFormInput
            v-model="keyword"
            :placeholder="t('dispatch.searchPlaceholder')"
          >
            <template #prefix>
              <t-icon name="search" size="16px" class="text-slate-500" />
            </template>
          </DreamFormInput>
        </div>
        <DreamButton
          v-if="keyword.trim().length > 0"
          variant="secondary"
          data-testid="dispatch-clear-search"
          @click="keyword = ''"
        >
          {{ t('dispatch.clearBtn') }}
        </DreamButton>
      </div>

      <!-- Compare Search Conflict Hint Banner -->
      <div
        v-if="compareConflictHintText"
        data-testid="dispatch-compare-conflict"
        class="mt-1.5 flex items-start gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[12px] font-semibold leading-relaxed text-amber-900"
      >
        <t-icon name="error-circle" size="16px" class="mt-0.5 shrink-0" />
        <span>{{ compareConflictHintText }}</span>
      </div>

      <!-- Yesterday Read-Only Banner -->
      <div
        v-if="dayOffset === -1"
        data-testid="dispatch-yesterday-banner"
        class="mt-1.5 rounded-lg border border-slate-300 bg-slate-100 px-2.5 py-1.5 text-[12px] font-semibold leading-relaxed text-slate-700"
      >
        {{ t('dispatch.yesterdayReadonlyFull') }}
      </div>
    </div>

    <!-- Same-Screen Compare Mode Banner -->
    <div
      v-if="compareState"
      data-testid="dispatch-compare-banner"
      class="flex items-center justify-between gap-2 border-b border-indigo-200 bg-indigo-50 px-3 py-2"
    >
      <span class="min-w-0 truncate text-[12px] font-bold text-indigo-800">
        {{
          t('dispatch.compareBanner', {
            teacher: compareBannerTeacherName,
            time: compareState.startSlot,
          })
        }}
      </span>
      <button
        type="button"
        data-testid="dispatch-exit-compare"
        class="shrink-0 rounded-lg border border-indigo-200 bg-white px-2 py-1 text-[12px] font-semibold text-indigo-700 hover:bg-indigo-100"
        @click="exitCompare"
      >
        {{ t('dispatch.exitCompare') }}
      </button>
    </div>

    <!-- Grid Move Mode Banner -->
    <div
      v-if="gridMoveState"
      data-testid="dispatch-grid-move-banner"
      class="flex items-center justify-between gap-2 border-b border-emerald-200 bg-emerald-50 px-3 py-2"
    >
      <span class="min-w-0 truncate text-[12px] font-bold text-emerald-900">
        {{
          t('dispatch.gridMoveBanner', {
            teacher: gridMoveState.teacherName,
            count: gridMoveState.count,
          })
        }}
      </span>
      <button
        type="button"
        class="shrink-0 rounded-lg border border-emerald-300 bg-white px-2 py-1 text-[12px] font-semibold text-emerald-800 hover:bg-emerald-100"
        @click="exitGridMove"
      >
        {{ t('dispatch.exitGridMove') }}
      </button>
    </div>

    <!-- Main Grid Content -->
    <div class="px-3 pb-4 pt-2.5">
      <div
        v-if="pageError"
        role="alert"
        class="mb-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] font-medium text-rose-700"
      >
        {{ pageError }}
      </div>

      <div
        v-if="loading"
        class="rounded-2xl border border-slate-200 bg-white p-8 text-center text-[13px] text-slate-500"
      >
        {{ t('common.loading') }}
      </div>

      <TodayDispatchGrid
        v-else-if="dispatchData"
        :visible-time-slots="dispatchData.visibleTimeSlots"
        :columns="visibleColumns"
        :day-offset="dayOffset"
        :current-utc8-hm="currentUtc8Hm"
        :server-now-ms="serverNowMs"
        :only-anomaly="onlyAnomaly === 'ANOMALY'"
        :has-keyword="keyword.trim().length > 0"
        :compare-state="compareState"
        :grid-move-state="gridMoveState"
        @cell-click="handleCellClick"
        @free-cell-click="handleFreeCellClick"
        @compare-pick-candidate="handleComparePickCandidate"
        @grid-move-target-click="handleGridMoveTargetClick"
        @view-all="onlyAnomaly = 'ALL'"
        @clear-search="keyword = ''"
      />
    </div>

    <!-- Lesson Cell Detail & Action Sheet -->
    <TodayDispatchCellSheet
      v-model:visible="cellSheetVisible"
      :cell="selectedCell"
      :consecutive-cells="consecutiveCellsForSelected"
      :same-day-free-slots="sameDayFreeSlotsForSelected"
      :view-mode="viewMode"
      :day-offset="dayOffset"
      :server-now-ms="serverNowMs"
      :is-admin="isAdmin"
      :my-monitor-profile-id="myMonitorProfileId"
      :is-compare-active="Boolean(compareState)"
      :preselected-sub-teacher-id="preselectedSubTeacherId"
      :student-options="studentOptions"
      @update:selected-timeslot-ids="(ids) => (selectedConsecutiveTimeslotIds = ids)"
      @done="handleSheetDone"
      @toggle-compare="handleToggleCompare"
      @start-grid-move="handleStartGridMove"
    />

    <!-- Free / Leave / Locked Cell Quick Sheet -->
    <TodayDispatchFreeSheet
      v-model:visible="freeSheetVisible"
      :cell="selectedFreeCell"
      :teacher-id="selectedFreeTeacher?.teacherId ?? ''"
      :teacher-name="selectedFreeTeacher?.teacherName ?? ''"
      :teacher-price-tier-points="selectedFreeTeacher?.priceTierPoints ?? null"
      :teacher-cells="selectedFreeTeacher?.cells ?? {}"
      :is-managed-by-actor="selectedFreeTeacher?.isManagedByActor ?? false"
      :is-admin="isAdmin"
      :day-offset="dayOffset"
      :current-utc8-hm="currentUtc8Hm"
      :server-now-ms="serverNowMs"
      :actor-user-id="authStore.userInfo?.id ?? ''"
      :student-options="studentOptions"
      @done="handleSheetDone"
    />

    <PostStartConfirmModal
      v-model:visible="postStartVisible"
      :minutes-since-start="postStartMinutes"
      :loading="postStartLoading"
      :error-message="postStartError"
      @confirm="handlePostStartGridMoveConfirm"
      @cancel="handlePostStartGridMoveCancel"
    />
  </div>
</template>
