<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import { useProfileStore } from '../../stores/profile';
import { useCalendarStore, type CalendarViewKind } from '../../stores/calendar';
import {
  DreamBottomSheet,
  DreamButton,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamFormInput,
  DreamRoleBanner,
  type DreamSelectOption,
  type WorkspaceRole,
} from '../../components/ui';
import {
  upsertSlotOverride,
  type CalendarCellColor,
  type CalendarGridCellDto,
  type SlotOverrideAction,
} from '../../api/calendar';
import {
  quickBookAndOrder,
  submitSchedulingBatch,
  unscheduleTimeslot,
} from '../../api/scheduling';
import { getPublicTeachers, listAdminTeachers, listMonitorTeachers } from '../../api/staff';
import { listAdminStudents, listMonitorStudents, listParentStudents } from '../../api/students';
import { listClasses } from '../../api/classesCourseware';
import { parseApiFormError } from '../../utils/apiError';
import M3bActionDrawerContent from '../../components/calendar/M3bActionDrawerContent.vue';

const { t, tm } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const profileStore = useProfileStore();
const calendarStore = useCalendarStore();

const isStaff = computed(() => authStore.hasAnyRole(['admin', 'monitor']));
const isTeacherOnly = computed(
  () => authStore.hasAnyRole(['teacher']) && !authStore.hasAnyRole(['admin', 'monitor'])
);
const isParentOnly = computed(
  () => authStore.hasAnyRole(['parent']) && !authStore.hasAnyRole(['admin', 'monitor', 'teacher'])
);
const bannerRole = computed<WorkspaceRole>(() => {
  if (authStore.hasAnyRole(['admin'])) return 'admin';
  if (authStore.hasAnyRole(['monitor'])) return 'monitor';
  if (authStore.hasAnyRole(['teacher'])) return 'teacher';
  return 'parent';
});

const teacherOptions = ref<DreamSelectOption[]>([]);
const studentOptions = ref<DreamSelectOption[]>([]);
const groupClassOptions = ref<DreamSelectOption[]>([]);
const expandedGaps = ref<Record<string, boolean>>({});

// Cell action sheet state (modalError scoped locally and cleared on open)
const cellSheetVisible = ref(false);
const selectedCell = ref<CalendarGridCellDto | null>(null);
const overrideReason = ref('');
const quickBookMode = ref(false);
const quickBookStudentId = ref('');
const quickBookCount = ref('1');
const modalError = ref('');
const actionSubmitting = ref(false);

const viewKindOptions = computed(() => {
  if (isStaff.value) {
    return [
      { value: 'TEACHER', label: t('calendar.teacherView') },
      { value: 'STUDENT', label: t('calendar.studentView') },
      { value: 'GROUP_CLASS', label: t('calendar.groupClassView') },
    ];
  }
  return [];
});

const weekIndexOptions = computed(() => [
  { value: '1', label: t('calendar.weekLabel', { n: 1 }) },
  { value: '2', label: t('calendar.weekLabel', { n: 2 }) },
  { value: '3', label: t('calendar.weekLabel', { n: 3 }) },
  { value: '4', label: t('calendar.weekLabel', { n: 4 }) },
]);

const weekdayNames = computed(() => tm('calendar.weekdays') as string[]);

const currentTargetOptions = computed<DreamSelectOption[]>(() => {
  if (calendarStore.viewKind === 'TEACHER') return teacherOptions.value;
  if (calendarStore.viewKind === 'STUDENT') return studentOptions.value;
  return groupClassOptions.value;
});

const currentTargetPlaceholder = computed(() => {
  if (calendarStore.viewKind === 'TEACHER') return t('calendar.selectTeacher');
  if (calendarStore.viewKind === 'STUDENT') return t('calendar.selectStudent');
  return t('calendar.selectGroupClass');
});

const foldedGapAtSlot = computed(() => {
  const map = new Map<string, { startAt: string; endAt: string; slotCount: number }>();
  for (const gap of calendarStore.grid?.foldedGaps ?? []) {
    map.set(gap.startAt, gap);
  }
  return map;
});

function isSlotHiddenByFold(slotTime: string): boolean {
  for (const gap of calendarStore.grid?.foldedGaps ?? []) {
    if (expandedGaps.value[gap.startAt]) continue;
    if (slotTime > gap.startAt && slotTime < gap.endAt) {
      return true;
    }
  }
  return false;
}

function toggleFoldGap(startAt: string): void {
  expandedGaps.value[startAt] = !expandedGaps.value[startAt];
}

function cellColorClasses(cell: CalendarGridCellDto): string {
  const map: Record<CalendarCellColor, string> = {
    ORANGE_FIXED: 'bg-orange-50 text-orange-800 border-orange-300',
    YELLOW_TEMP: 'bg-yellow-50 text-yellow-900 border-yellow-300',
    BLUE_SUBBED: 'bg-blue-50 text-blue-900 border-blue-300',
    PURPLE_SUB_COVER: 'bg-purple-50 text-purple-900 border-purple-300',
    TEAL_GROUP: 'bg-teal-50 text-teal-800 border-teal-300', // dream-ui-allow: group-class-teal
    RED_LEAVE: 'bg-rose-50 text-rose-800 border-rose-300',
    RED_LEAVE_PENDING: 'bg-rose-50 text-rose-800 border-rose-300',
    GRAY_OFF: 'bg-slate-100 text-slate-500 border-slate-200',
    GREEN_OPEN: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    GRAY_GROUP_OCCUPIED: 'bg-slate-100 text-slate-500 border-slate-300',
    RENEWAL_HOLD: cell.isGroupHold
      ? 'bg-teal-50/70 text-teal-800 border-teal-400 border-dashed' // dream-ui-allow: group-class-teal
      : 'bg-orange-50/70 text-orange-800 border-orange-400 border-dashed',
  };
  return map[cell.color] ?? 'bg-slate-50 text-slate-600 border-slate-200';
}

function isDraftSelected(lessonDate: string, slotStartAt: string): boolean {
  const list = calendarStore.draftSlotsByWeek[calendarStore.weekIndex] ?? [];
  return list.some((s) => s.lessonDate === lessonDate && s.slotStartAt === slotStartAt);
}

function isFlashSlot(lessonDate: string, slotStartAt: string): boolean {
  return calendarStore.flashSlotKeys.includes(`${lessonDate}|${slotStartAt}`);
}

function isBlockedByPendingPriceOrResign(lessonDate: string): boolean {
  const resign = calendarStore.grid?.resignationDate;
  if (resign && lessonDate >= resign) return true;
  const pending = calendarStore.grid?.pendingPriceSchedule;
  if (pending && lessonDate >= pending.effectiveDate) return true;
  return false;
}

function handleCellClick(cell: CalendarGridCellDto): void {
  if (cell.isReadOnly || cell.color === 'GRAY_GROUP_OCCUPIED') return;

  if (calendarStore.draftMode && cell.color === 'GREEN_OPEN') {
    if (isBlockedByPendingPriceOrResign(cell.lessonDate)) return;
    calendarStore.toggleDraftSlot(cell.lessonDate, cell.slotStartAt);
    return;
  }

  selectedCell.value = cell;
  overrideReason.value = '';
  quickBookMode.value = false;
  quickBookStudentId.value = studentOptions.value[0]?.value ? String(studentOptions.value[0].value) : '';
  quickBookCount.value = '1';
  modalError.value = '';
  cellSheetVisible.value = true;
}

async function handleOverrideAction(action: SlotOverrideAction): Promise<void> {
  if (!selectedCell.value || calendarStore.viewKind !== 'TEACHER') return;
  actionSubmitting.value = true;
  modalError.value = '';
  try {
    await upsertSlotOverride({
      teacherId: calendarStore.targetId,
      lessonDate: selectedCell.value.lessonDate,
      slotStartAt: selectedCell.value.slotStartAt,
      action,
      reason: overrideReason.value.trim() || undefined,
    });
    cellSheetVisible.value = false;
    await calendarStore.fetchGrid();
  } catch (err: unknown) {
    modalError.value = parseApiFormError(err).summary;
  } finally {
    actionSubmitting.value = false;
  }
}

async function handleUnschedule(): Promise<void> {
  if (!selectedCell.value?.timeslotId) return;
  actionSubmitting.value = true;
  modalError.value = '';
  try {
    await unscheduleTimeslot(selectedCell.value.timeslotId);
    cellSheetVisible.value = false;
    await calendarStore.fetchGrid();
  } catch (err: unknown) {
    modalError.value = parseApiFormError(err).summary;
  } finally {
    actionSubmitting.value = false;
  }
}

async function handleM3bDone(): Promise<void> {
  cellSheetVisible.value = false;
  await calendarStore.fetchGrid();
}

async function handleQuickBookSubmit(): Promise<void> {
  if (!selectedCell.value) return;
  if (!quickBookStudentId.value) {
    modalError.value = t('calendar.selectStudent');
    return;
  }
  const count = Number(quickBookCount.value);
  if (!Number.isInteger(count) || count < 1 || count > 4) {
    modalError.value = t('calendar.quickBookCountLabel');
    return;
  }
  actionSubmitting.value = true;
  modalError.value = '';
  try {
    const idempotencyKey = `qb_${authStore.userInfo?.id ?? 'usr'}_${calendarStore.targetId}_${selectedCell.value.lessonDate}_${selectedCell.value.slotStartAt}_${count}`;
    await quickBookAndOrder({
      studentProfileId: quickBookStudentId.value,
      teacherId: calendarStore.targetId,
      lessonDate: selectedCell.value.lessonDate,
      slotStartAt: selectedCell.value.slotStartAt,
      count,
      idempotencyKey,
    });
    const flashKey = `${selectedCell.value.lessonDate}|${selectedCell.value.slotStartAt}`;
    cellSheetVisible.value = false;
    await calendarStore.fetchGrid();
    calendarStore.triggerFlashSlots([flashKey]);
  } catch (err: unknown) {
    modalError.value = parseApiFormError(err).summary;
  } finally {
    actionSubmitting.value = false;
  }
}

const totalDraftSlotCount = computed(() =>
  Object.values(calendarStore.draftSlotsByWeek).reduce((sum, list) => sum + list.length, 0)
);

async function handleSubmitDraftBatch(): Promise<void> {
  if (!calendarStore.draftMode || totalDraftSlotCount.value === 0) return;
  const allSlots = Object.values(calendarStore.draftSlotsByWeek).flat();
  const flashKeys = allSlots.map((s) => `${s.lessonDate}|${s.slotStartAt}`);
  calendarStore.error = '';
  try {
    await submitSchedulingBatch({
      mode: calendarStore.draftMode,
      teacherId: calendarStore.targetId,
      studentProfileId: calendarStore.draftStudentId || undefined,
      classId: calendarStore.draftClassId || undefined,
      priceTierPoints: calendarStore.draftPriceTier,
      slots: allSlots,
    });
    calendarStore.clearDraft();
    await calendarStore.fetchGrid();
    calendarStore.triggerFlashSlots(flashKeys);
  } catch (err: unknown) {
    calendarStore.error = parseApiFormError(err).summary;
  }
}

async function loadOptions(): Promise<void> {
  try {
    if (authStore.hasAnyRole(['admin'])) {
      const [teachers, students, classes] = await Promise.all([
        listAdminTeachers(),
        listAdminStudents(),
        listClasses(),
      ]);
      teacherOptions.value = teachers.map((item) => ({
        value: item.id,
        label: item.displayName,
        subLabel: item.priceTierPoints ? `${item.priceTierPoints} Pts` : undefined,
      }));
      studentOptions.value = students.map((item) => ({
        value: item.id,
        label: item.nickname,
      }));
      groupClassOptions.value = classes.map((item) => ({
        value: item.id,
        label: item.shortName || item.name,
      }));
    } else if (authStore.hasAnyRole(['monitor'])) {
      const [teachers, students, classes] = await Promise.all([
        listMonitorTeachers(),
        listMonitorStudents(),
        listClasses(),
      ]);
      teacherOptions.value = teachers.map((item) => ({
        value: item.id,
        label: item.displayName,
      }));
      studentOptions.value = students.map((item) => ({
        value: item.id,
        label: item.nickname,
      }));
      groupClassOptions.value = classes.map((item) => ({
        value: item.id,
        label: item.shortName || item.name,
      }));
    } else if (authStore.hasAnyRole(['parent'])) {
      const children = await listParentStudents();
      studentOptions.value = children.map((item) => ({
        value: item.id,
        label: item.nickname,
      }));
      const publicTeachers = await getPublicTeachers();
      teacherOptions.value = publicTeachers.map((item) => ({
        value: item.id,
        label: item.displayName,
      }));
    }
  } catch {
    // Non-blocking option preload failure
  }
}

function handleViewKindChange(nextKind: string | number): void {
  const kind = nextKind as CalendarViewKind;
  let nextId = '';
  if (kind === 'TEACHER') nextId = String(teacherOptions.value[0]?.value ?? '');
  if (kind === 'STUDENT') nextId = String(studentOptions.value[0]?.value ?? '');
  if (kind === 'GROUP_CLASS') nextId = String(groupClassOptions.value[0]?.value ?? '');
  calendarStore.fetchGrid({ kind, id: nextId });
}

function handleTargetChange(nextId: string | number | undefined): void {
  if (!nextId) return;
  calendarStore.fetchGrid({ id: String(nextId) });
}

watch(
  () => [calendarStore.cycleOffset, calendarStore.weekIndex],
  () => {
    if (calendarStore.targetId) {
      calendarStore.fetchGrid();
    }
  }
);

onMounted(async () => {
  await loadOptions();

  const qTeacher = typeof route.query.teacherId === 'string' ? route.query.teacherId : '';
  const qStudent = typeof route.query.studentProfileId === 'string' ? route.query.studentProfileId : '';
  const qClass = typeof route.query.classId === 'string' ? route.query.classId : '';
  const qMode = typeof route.query.mode === 'string' ? route.query.mode : '';

  if (qMode === 'TEMP' || qMode === 'FIXED' || qMode === 'GROUP') {
    calendarStore.startDraft({
      mode: qMode === 'FIXED' ? 'FIXED_4W' : qMode === 'GROUP' ? 'GROUP_4W' : 'TEMP_1V1',
      studentProfileId: qStudent || undefined,
      classId: qClass || undefined,
    });
  }

  if (isTeacherOnly.value) {
    const myTeacherId = authStore.dreamContext?.teacherProfile?.id ?? '';
    await calendarStore.fetchGrid({ kind: 'TEACHER', id: myTeacherId });
    return;
  }

  if (isParentOnly.value) {
    const childId = qStudent || profileStore.currentProfileId || String(studentOptions.value[0]?.value ?? '');
    await calendarStore.fetchGrid({ kind: 'STUDENT', id: childId });
    return;
  }

  if (qTeacher) {
    await calendarStore.fetchGrid({ kind: 'TEACHER', id: qTeacher });
  } else if (qStudent) {
    await calendarStore.fetchGrid({ kind: 'STUDENT', id: qStudent });
  } else if (qClass) {
    await calendarStore.fetchGrid({ kind: 'GROUP_CLASS', id: qClass });
  } else if (teacherOptions.value[0]?.value) {
    await calendarStore.fetchGrid({ kind: 'TEACHER', id: String(teacherOptions.value[0].value) });
  }
});
</script>

<template>
  <div class="min-h-screen bg-slate-50 pb-24">
    <DreamRoleBanner
      :role="bannerRole"
      :title="isParentOnly ? t('calendar.familyScheduleTitle') : t('calendar.pageTitle')"
      :subtitle="calendarStore.grid ? `${calendarStore.grid.weekStartDate} ~ ${calendarStore.grid.weekEndDate}` : ''"
      show-back
      @back="router.back()"
    />

    <div class="mx-auto max-w-4xl space-y-3 px-3 py-3">
      <!-- Role View Switch & Target Picker -->
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3">
        <DreamFilterPills
          v-if="viewKindOptions.length > 0"
          :model-value="calendarStore.viewKind"
          :options="viewKindOptions"
          size="sm"
          @update:model-value="handleViewKindChange"
        />

        <div class="flex items-center gap-2">
          <DreamDrawerSelect
            v-if="!isTeacherOnly && currentTargetOptions.length > 0"
            :model-value="calendarStore.targetId"
            :options="currentTargetOptions"
            :placeholder="currentTargetPlaceholder"
            :drawer-title="currentTargetPlaceholder"
            variant="pill"
            searchable
            @update:model-value="handleTargetChange"
          />

          <DreamButton
            v-if="isStaff && calendarStore.viewKind === 'TEACHER' && calendarStore.targetId"
            variant="secondary"
            @click="
              calendarStore.draftMode
                ? calendarStore.clearDraft()
                : calendarStore.startDraft({ mode: 'TEMP_1V1', studentProfileId: String(studentOptions[0]?.value ?? '') })
            "
          >
            {{ calendarStore.draftMode ? t('calendar.actions.exitDraft') : t('calendar.actions.enterDraft') }}
          </DreamButton>
        </div>
      </div>

      <!-- 4-Week Cycle Navigation -->
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2">
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="h-7 rounded-lg border border-slate-200 px-2.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
            @click="calendarStore.cycleOffset -= 1"
          >
            {{ t('calendar.prevCycle') }}
          </button>
          <button
            type="button"
            class="h-7 rounded-lg border border-slate-200 px-2.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
            @click="calendarStore.cycleOffset += 1"
          >
            {{ t('calendar.nextCycle') }}
          </button>
        </div>

        <DreamFilterPills
          :model-value="String(calendarStore.weekIndex)"
          :options="weekIndexOptions"
          size="sm"
          @update:model-value="(val) => (calendarStore.weekIndex = Number(val))"
        />
      </div>

      <!-- Alerts: Resignation or Pending Price Change -->
      <div
        v-if="calendarStore.grid?.resignationDate"
        class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-700"
      >
        {{ t('calendar.resignationNotice', { date: calendarStore.grid.resignationDate }) }}
      </div>
      <div
        v-if="calendarStore.grid?.pendingPriceSchedule"
        class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-medium text-amber-800"
      >
        {{
          t('calendar.pendingPriceNotice', {
            date: calendarStore.grid.pendingPriceSchedule.effectiveDate,
            points: calendarStore.grid.pendingPriceSchedule.toPricePoints,
          })
        }}
      </div>

      <div
        v-if="calendarStore.error"
        role="alert"
        class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] font-medium text-rose-700"
      >
        {{ calendarStore.error }}
      </div>

      <!-- Empty or Loading -->
      <div
        v-if="calendarStore.loading"
        class="rounded-2xl border border-slate-200 bg-white p-8 text-center text-[13px] text-slate-500"
      >
        {{ t('common.loading') }}
      </div>

      <div
        v-else-if="!calendarStore.grid"
        class="rounded-2xl border border-slate-200 bg-white p-8 text-center text-[13px] text-slate-500"
      >
        {{ t('calendar.emptyTarget') }}
      </div>

      <!-- 7-Column Single-Screen Excel Grid -->
      <div v-else class="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <!-- Sticky Weekday Header -->
        <div class="grid grid-cols-[40px_repeat(7,minmax(0,1fr))] border-b border-slate-200 bg-slate-50 text-center">
          <div class="py-2 text-[10px] font-semibold text-slate-500">UTC+8</div>
          <div
            v-for="(day, idx) in calendarStore.grid.days"
            :key="day.lessonDate"
            class="border-l border-slate-200 py-1.5"
          >
            <div class="text-[11px] font-bold text-slate-800">{{ weekdayNames[idx] ?? '' }}</div>
            <div class="text-[10px] font-mono text-slate-500">{{ day.lessonDate.slice(5) }}</div>
          </div>
        </div>

        <!-- Time Rows -->
        <template v-for="slotTime in calendarStore.grid.visibleTimeSlots" :key="slotTime">
          <!-- Folded Gap Row -->
          <button
            v-if="foldedGapAtSlot.has(slotTime) && !expandedGaps[slotTime]"
            type="button"
            class="flex h-[22px] w-full items-center justify-center border-b border-slate-200 bg-slate-100/80 text-[10px] font-medium text-slate-500 hover:bg-slate-200/70"
            @click="toggleFoldGap(slotTime)"
          >
            {{
              t('calendar.foldGapLabel', {
                start: foldedGapAtSlot.get(slotTime)?.startAt,
                end: foldedGapAtSlot.get(slotTime)?.endAt,
                count: foldedGapAtSlot.get(slotTime)?.slotCount,
              })
            }}
          </button>

          <div
            v-else-if="!isSlotHiddenByFold(slotTime)"
            class="grid grid-cols-[40px_repeat(7,minmax(0,1fr))] border-b border-slate-100"
          >
            <!-- Frozen Time Axis -->
            <div class="flex h-[28px] items-center justify-center bg-slate-50/70 font-mono text-[10px] text-slate-500">
              {{ slotTime }}
            </div>

            <!-- 7 Day Cells -->
            <div
              v-for="day in calendarStore.grid.days"
              :key="`${day.lessonDate}-${slotTime}`"
              class="relative border-l border-slate-100 p-0.5"
            >
              <template v-if="day.cells[slotTime] && !day.cells[slotTime].coveredByPrevSlot">
                <button
                  type="button"
                  :class="[
                    'w-full rounded border px-1 text-left text-[10px] font-semibold leading-tight transition',
                    day.cells[slotTime].spanRows === 2 ? 'h-[54px]' : 'h-[24px]',
                    cellColorClasses(day.cells[slotTime]),
                    isDraftSelected(day.lessonDate, slotTime)
                      ? 'ring-2 ring-inset ring-indigo-600'
                      : '',
                    isFlashSlot(day.lessonDate, slotTime) ? 'animate-pulse ring-2 ring-emerald-500' : '',
                  ]"
                  @click="handleCellClick(day.cells[slotTime])"
                >
                  <span class="block truncate">
                    {{
                      day.cells[slotTime].classShortName ||
                      t(`calendar.colors.${day.cells[slotTime].color}`)
                    }}
                  </span>
                </button>
              </template>
            </div>
          </div>
        </template>
      </div>

      <!-- Draft Submission Sticky Bar -->
      <div
        v-if="calendarStore.draftMode"
        class="sticky bottom-16 z-10 flex items-center justify-between gap-3 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3"
      >
        <div class="flex items-center gap-2 text-[12px] font-semibold text-indigo-900">
          <span>{{ calendarStore.draftMode }}</span>
          <button
            v-if="calendarStore.weekIndex > 1"
            type="button"
            class="rounded-lg border border-indigo-200 bg-white px-2 py-1 text-[11px] font-medium text-indigo-700"
            @click="calendarStore.restoreWeekToTemplate(calendarStore.weekIndex)"
          >
            {{ t('calendar.actions.restoreTemplate') }}
          </button>
        </div>
        <DreamButton
          variant="primary"
          :disabled="totalDraftSlotCount === 0"
          @click="handleSubmitDraftBatch"
        >
          {{ t('calendar.actions.submitDraft', { count: totalDraftSlotCount }) }}
        </DreamButton>
      </div>
    </div>

    <!-- Cell Action Bottom Sheet -->
    <DreamBottomSheet
      v-model:visible="cellSheetVisible"
      :title="t('calendar.cellDetailTitle')"
      :subtitle="selectedCell ? `${selectedCell.lessonDate} ${selectedCell.slotStartAt}-${selectedCell.slotEndAt}` : ''"
      :error-message="modalError"
    >
      <div v-if="selectedCell" class="space-y-3">
        <div class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[13px] text-slate-700">
          <div class="font-semibold">{{ t(`calendar.colors.${selectedCell.color}`) }}</div>
          <div v-if="selectedCell.classShortName" class="mt-0.5 text-[12px] text-slate-600">
            {{ selectedCell.classShortName }}
          </div>
          <div v-if="selectedCell.monitorDisplayName" class="mt-0.5 text-[12px] text-slate-500">
            {{ selectedCell.monitorDisplayName }}
          </div>
        </div>

        <template v-if="calendarStore.viewKind === 'TEACHER' && !quickBookMode">
          <DreamFormInput
            v-model="overrideReason"
            :label="t('calendar.overrideReasonLabel')"
            :placeholder="t('calendar.overrideReasonLabel')"
          />

          <div class="grid grid-cols-2 gap-2">
            <DreamButton
              v-if="selectedCell.color === 'GRAY_OFF'"
              variant="secondary"
              :disabled="actionSubmitting"
              @click="handleOverrideAction('OPEN')"
            >
              {{ t('calendar.actions.openSlot') }}
            </DreamButton>
            <DreamButton
              v-if="selectedCell.color === 'GREEN_OPEN'"
              variant="secondary"
              :disabled="actionSubmitting"
              @click="handleOverrideAction('RESTORE_OFF')"
            >
              {{ t('calendar.actions.restoreOff') }}
            </DreamButton>
            <DreamButton
              v-if="isStaff && selectedCell.color === 'GREEN_OPEN'"
              variant="secondary"
              :disabled="actionSubmitting"
              @click="handleOverrideAction('LOCK')"
            >
              {{ t('calendar.actions.lockSlot') }}
            </DreamButton>
            <DreamButton
              v-if="isStaff && selectedCell.color === 'GRAY_OFF'"
              variant="secondary"
              :disabled="actionSubmitting"
              @click="handleOverrideAction('UNLOCK')"
            >
              {{ t('calendar.actions.unlockSlot') }}
            </DreamButton>
            <DreamButton
              v-if="selectedCell.color === 'GREEN_OPEN'"
              variant="secondary"
              :disabled="actionSubmitting"
              @click="handleOverrideAction('LEAVE')"
            >
              {{ t('calendar.actions.leaveSlot') }}
            </DreamButton>
            <DreamButton
              v-if="selectedCell.color === 'RED_LEAVE'"
              variant="secondary"
              :disabled="actionSubmitting"
              @click="handleOverrideAction('CANCEL_LEAVE')"
            >
              {{ t('calendar.actions.cancelLeave') }}
            </DreamButton>
            <DreamButton
              v-if="isStaff && selectedCell.color === 'GREEN_OPEN'"
              variant="primary"
              :disabled="actionSubmitting"
              @click="quickBookMode = true"
            >
              {{ t('calendar.actions.quickBook') }}
            </DreamButton>
            <DreamButton
              v-if="isStaff && selectedCell.timeslotId"
              variant="danger"
              :disabled="actionSubmitting"
              @click="handleUnschedule"
            >
              {{ t('calendar.actions.unschedule') }}
            </DreamButton>
          </div>

          <M3bActionDrawerContent
            :timeslot-id="selectedCell.timeslotId"
            :lesson-date="selectedCell.lessonDate"
            :slot-start-at="selectedCell.slotStartAt"
            :teacher-id="calendarStore.viewKind === 'TEACHER' ? calendarStore.targetId : null"
            :student-profile-id="selectedCell.studentProfileId"
            :is-group="Boolean(selectedCell.classId)"
            :is-parent-only="isParentOnly"
            :is-teacher-only="isTeacherOnly"
            :is-staff="isStaff"
            :is-read-only="Boolean(selectedCell.isReadOnly)"
            :student-options="studentOptions"
            @done="handleM3bDone"
            @error="(msg) => (modalError = msg)"
          />
        </template>

        <template v-else-if="quickBookMode">
          <DreamDrawerSelect
            v-model="quickBookStudentId"
            :label="t('calendar.selectStudent')"
            :options="studentOptions"
            :drawer-title="t('calendar.selectStudent')"
            searchable
          />
          <DreamFormInput
            v-model="quickBookCount"
            type="number"
            :label="t('calendar.quickBookCountLabel')"
          />
          <div class="flex gap-2">
            <DreamButton variant="secondary" @click="quickBookMode = false">
              {{ t('common.cancel') }}
            </DreamButton>
            <DreamButton
              variant="primary"
              :disabled="actionSubmitting"
              @click="handleQuickBookSubmit"
            >
              {{ t('common.confirm') }}
            </DreamButton>
          </div>
        </template>
      </div>
    </DreamBottomSheet>
  </div>
</template>
