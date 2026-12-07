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
  type DreamSelectOption,
} from '../../components/ui';
import {
  upsertSlotOverride,
  type CalendarCellColor,
  type CalendarGridCellDto,
  type SlotOverrideAction,
} from '../../api/calendar';
import {
  quickBookAndOrder,
  searchSchedulingStudentCandidates,
  submitSchedulingBatch,
  unscheduleTimeslot,
} from '../../api/scheduling';
import { getStudentOrderVerificationSummary } from '../../api/orders';
import { getPublicTeachers, listAdminTeachers, listMonitorTeachers } from '../../api/staff';
import { listAdminStudents, listMonitorStudents, listParentStudents } from '../../api/students';
import { listClasses } from '../../api/classesCourseware';
import { parseApiFormError } from '../../utils/apiError';
import { createControlledStudentPicker } from '../../utils/controlledStudentPicker';
import M3bActionDrawerContent from '../../components/calendar/M3bActionDrawerContent.vue';
import StudentVerificationCard from '../../components/orders/StudentVerificationCard.vue';

const { t, tm } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const profileStore = useProfileStore();
const calendarStore = useCalendarStore();

const FAMILY_TAB_PATHS = new Set(['/parent/schedule', '/monitor/schedule', '/admin/schedule']);

const isStaff = computed(() => authStore.hasAnyRole(['admin', 'monitor']));
const isTeacherOnly = computed(
  () => authStore.hasAnyRole(['teacher']) && !authStore.hasAnyRole(['admin', 'monitor'])
);
const isParentOnly = computed(
  () => authStore.hasAnyRole(['parent']) && !authStore.hasAnyRole(['admin', 'monitor', 'teacher'])
);
const isFamilyTabMode = computed(() => FAMILY_TAB_PATHS.has(route.path));
const isTeacherScheduleMode = computed(
  () => isTeacherOnly.value || route.path === '/teacher/schedule'
);
const showStaffControls = computed(
  () => !isFamilyTabMode.value && !isTeacherScheduleMode.value && isStaff.value
);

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

const quickBookStudentPicker = createControlledStudentPicker({
  dynamicOptions: studentOptions,
  fetchCandidates: async (q: string) => {
    if (!selectedCell.value) return [];
    const count = Math.min(4, Math.max(1, Number(quickBookCount.value) || 1));
    const res = await searchSchedulingStudentCandidates({
      q,
      lessonDate: selectedCell.value.lessonDate,
      slotStartAt: selectedCell.value.slotStartAt,
      count,
    });
    return res.items.slice(0, 10).map((item) => {
      const parts = [
        t('calendar.quickBookAvailableLessons', { count: item.availableLessonCount }),
      ];
      if (item.hasSlotConflict) {
        parts.push(t('calendar.quickBookSlotConflict'));
      }
      return {
        value: item.id,
        label: item.nickname,
        description: parts.join(' · '),
      };
    });
  },
  fetchVerification: getStudentOrderVerificationSummary,
  messages: {
    emptyDynamicGuide: t('orders.studentEmptyGuide'),
    minLengthHint: t('orders.studentSearchMinLength'),
    noMatchText: t('orders.studentSearchNoMatch'),
  },
});

const viewKindOptions = computed(() => {
  if (showStaffControls.value) {
    return [
      { value: 'TEACHER', label: t('calendar.teacherView') },
      { value: 'STUDENT', label: t('calendar.studentView') },
      { value: 'GROUP_CLASS', label: t('calendar.groupClassView') },
    ];
  }
  return [];
});

const familyChildren = computed(() => authStore.dreamContext?.studentProfiles ?? []);
const isFamilyEmpty = computed(
  () => isFamilyTabMode.value && familyChildren.value.length === 0
);

const draftModeOptions = computed(() => [
  { value: 'TEMP_1V1', label: t('calendar.draftModes.TEMP_1V1') },
  { value: 'FIXED_4W', label: t('calendar.draftModes.FIXED_4W') },
  { value: 'GROUP_4W', label: t('calendar.draftModes.GROUP_4W') },
]);

function formatShortMmDd(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[1]}/${parts[2]}`;
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

const cycleWeek1Start = computed(() => {
  const ws = calendarStore.grid?.weekStartDate;
  if (!ws) return '';
  return addDaysIso(ws, -(calendarStore.weekIndex - 1) * 7);
});

const cycleDateRangeText = computed(() => {
  if (!cycleWeek1Start.value) return '';
  const cycleEnd = addDaysIso(cycleWeek1Start.value, 27);
  return t('calendar.cycleRangeLabel', {
    start: formatShortMmDd(cycleWeek1Start.value),
    end: formatShortMmDd(cycleEnd),
  });
});

const weekIndexOptions = computed(() =>
  [1, 2, 3, 4].map((n) => {
    const baseLabel = t('calendar.weekLabel', { n });
    if (!cycleWeek1Start.value) return { value: String(n), label: baseLabel };
    const startMmDd = formatShortMmDd(addDaysIso(cycleWeek1Start.value, (n - 1) * 7));
    return { value: String(n), label: `${baseLabel} · ${startMmDd}` };
  })
);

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
    ORANGE_FIXED: 'bg-amber-50 border-amber-300 text-amber-900',
    YELLOW_TEMP: 'bg-yellow-50 border-yellow-300 text-yellow-900',
    BLUE_SUBBED: 'bg-blue-50 border-blue-300 text-blue-900',
    PURPLE_SUB_COVER: 'bg-purple-50 border-purple-300 text-purple-900',
    TEAL_GROUP: 'border-2 border-teal-400 bg-teal-50 text-teal-950', // dream-ui-allow: group-class-teal
    RED_LEAVE: 'bg-rose-50 border-rose-200 text-rose-700',
    RED_LEAVE_PENDING: 'bg-rose-50 border-rose-200 text-rose-700',
    GRAY_OFF: 'bg-slate-100 border-slate-200 text-slate-600',
    GREEN_OPEN: 'bg-emerald-50/80 border-emerald-200 text-emerald-700 hover:bg-emerald-100',
    GRAY_GROUP_OCCUPIED: 'bg-slate-100 border-slate-300 text-slate-600',
    RENEWAL_HOLD: cell.isGroupHold
      ? 'bg-teal-50/70 border-teal-400 border-dashed text-teal-800' // dream-ui-allow: group-class-teal
      : 'bg-amber-50/70 border-amber-400 border-dashed text-amber-800',
  };
  return map[cell.color] ?? 'bg-slate-50 text-slate-600 border-slate-200';
}

const legendItems = computed(() => [
  { color: 'ORANGE_FIXED', swatch: 'bg-amber-50 border-amber-300' },
  { color: 'YELLOW_TEMP', swatch: 'bg-yellow-50 border-yellow-300' },
  { color: 'BLUE_SUBBED', swatch: 'bg-blue-50 border-blue-300' },
  { color: 'PURPLE_SUB_COVER', swatch: 'bg-purple-50 border-purple-300' },
  { color: 'TEAL_GROUP', swatch: 'bg-teal-50 border-2 border-teal-400' }, // dream-ui-allow: group-class-teal
  { color: 'GREEN_OPEN', swatch: 'bg-emerald-50/80 border-emerald-200' },
  { color: 'RED_LEAVE', swatch: 'bg-rose-50 border-rose-200' },
  { color: 'GRAY_OFF', swatch: 'bg-slate-100 border-slate-200' },
  { color: 'RENEWAL_HOLD', swatch: 'bg-amber-50/70 border-amber-400 border-dashed' },
]);

const studentNameMap = computed(() => {
  const map = new Map<string, string>();
  for (const opt of studentOptions.value) {
    map.set(String(opt.value), opt.label);
  }
  return map;
});

function resolveCellLabel(cell: CalendarGridCellDto): string {
  if (cell.classShortName) return cell.classShortName;
  if (cell.studentProfileId && studentNameMap.value.has(cell.studentProfileId)) {
    return studentNameMap.value.get(cell.studentProfileId)!;
  }
  return t(`calendar.colors.${cell.color}`);
}

function resolveCellBadge(cell: CalendarGridCellDto): string {
  if (cell.color === 'RENEWAL_HOLD') return t('calendar.badges.hold');
  if (cell.color === 'TEAL_GROUP' || cell.classId) return t('calendar.badges.group');
  if (
    cell.subRole === 'ORIGINAL' ||
    cell.subRole === 'COVER' ||
    cell.color === 'BLUE_SUBBED' ||
    cell.color === 'PURPLE_SUB_COVER'
  ) {
    return t('calendar.badges.sub');
  }
  return '';
}

function selectParentChild(childId: string): void {
  profileStore.selectProfile(childId);
  calendarStore.fetchGrid({ kind: 'STUDENT', id: childId });
}

function handleDraftModeSwitch(nextMode: string | number): void {
  const m = nextMode as 'TEMP_1V1' | 'FIXED_4W' | 'GROUP_4W';
  calendarStore.startDraft({
    mode: m,
    studentProfileId: m === 'GROUP_4W' ? undefined : String(studentOptions.value[0]?.value ?? ''),
    classId: m === 'GROUP_4W' ? String(groupClassOptions.value[0]?.value ?? '') : undefined,
  });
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
  quickBookStudentPicker.reset();
  quickBookStudentId.value = studentOptions.value[0]?.value ? String(studentOptions.value[0].value) : '';
  quickBookCount.value = '1';
  modalError.value = '';
  cellSheetVisible.value = true;
}

function enterQuickBookMode(): void {
  quickBookMode.value = true;
  quickBookStudentPicker.reset();
  const firstId = studentOptions.value[0]?.value ? String(studentOptions.value[0].value) : '';
  quickBookStudentId.value = firstId;
  if (firstId) {
    void quickBookStudentPicker.handleSelectStudent(firstId);
  }
}

function exitQuickBookMode(): void {
  quickBookMode.value = false;
  quickBookStudentPicker.reset();
}

function handleCellSheetClose(): void {
  quickBookMode.value = false;
  quickBookStudentPicker.reset();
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
    quickBookStudentPicker.reset();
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
  if (isFamilyTabMode.value) {
    studentOptions.value = familyChildren.value.map((item) => ({
      value: item.id,
      label: item.nickname,
    }));
    teacherOptions.value = [];
    groupClassOptions.value = [];
    return;
  }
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
    if (isFamilyEmpty.value) return;
    if (calendarStore.targetId) {
      calendarStore.fetchGrid();
    }
  }
);

async function initCalendarView(): Promise<void> {
  expandedGaps.value = {};
  await loadOptions();

  if (isFamilyTabMode.value) {
    calendarStore.clearDraft();
    if (familyChildren.value.length === 0) {
      calendarStore.viewKind = 'STUDENT';
      calendarStore.targetId = '';
      calendarStore.grid = null;
      calendarStore.error = '';
      return;
    }
    if (familyChildren.value.length === 1) {
      const onlyChildId = familyChildren.value[0].id;
      profileStore.selectProfile(onlyChildId);
      await calendarStore.fetchGrid({ kind: 'STUDENT', id: onlyChildId });
      return;
    }
    const qStudent =
      typeof route.query.studentProfileId === 'string' ? route.query.studentProfileId : '';
    const preferredChildId =
      qStudent && familyChildren.value.some((c) => c.id === qStudent)
        ? qStudent
        : profileStore.currentProfileId &&
            familyChildren.value.some((c) => c.id === profileStore.currentProfileId)
          ? profileStore.currentProfileId
          : familyChildren.value[0].id;
    profileStore.selectProfile(preferredChildId);
    await calendarStore.fetchGrid({ kind: 'STUDENT', id: preferredChildId });
    return;
  }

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

  if (isTeacherScheduleMode.value) {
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
}

watch(
  () => route.path,
  () => {
    void initCalendarView();
  }
);

onMounted(() => {
  void initCalendarView();
});
</script>

<template>
  <div class="min-h-screen bg-white pb-6">
    <div class="mx-auto max-w-4xl space-y-3 px-3 py-3">
      <!-- Family Multi-Child Switcher (shown only when > 1 child) -->
      <div
        v-if="(isFamilyTabMode || isParentOnly) && familyChildren.length > 1"
        data-testid="calendar-family-child-switcher"
        class="flex items-center gap-1.5 overflow-x-auto rounded-2xl border border-slate-200 bg-slate-50/70 px-3 py-2"
      >
        <button
          v-for="child in familyChildren"
          :key="child.id"
          type="button"
          :class="[
            'h-8 shrink-0 rounded-full px-3 text-[12px] transition',
            calendarStore.targetId === child.id
              ? 'bg-slate-900 font-semibold text-white'
              : 'bg-white border border-slate-200 font-medium text-slate-700 hover:bg-slate-100',
          ]"
          @click="selectParentChild(child.id)"
        >
          {{ child.nickname }}
        </button>
      </div>

      <!-- Role View Switch & Target Picker (Management Calendar Only) -->
      <div
        v-if="showStaffControls"
        data-testid="calendar-staff-controls"
        class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-3"
      >
        <DreamFilterPills
          v-if="viewKindOptions.length > 0"
          :model-value="calendarStore.viewKind"
          :options="viewKindOptions"
          size="sm"
          @update:model-value="handleViewKindChange"
        />

        <div class="flex flex-wrap items-center gap-2">
          <DreamDrawerSelect
            v-if="currentTargetOptions.length > 0"
            :model-value="calendarStore.targetId"
            :options="currentTargetOptions"
            :placeholder="currentTargetPlaceholder"
            :drawer-title="currentTargetPlaceholder"
            variant="pill"
            searchable
            @update:model-value="handleTargetChange"
          />

          <DreamButton
            variant="compact-pill"
            tone="indigo"
            @click="router.push('/scheduling/availability')"
          >
            {{ t('calendar.availabilityBoardLink') }}
          </DreamButton>

          <DreamButton
            v-if="calendarStore.viewKind === 'TEACHER' && calendarStore.targetId"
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
      <div
        v-if="!isFamilyEmpty"
        class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50/70 px-3 py-2"
      >
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="h-7 rounded-lg border border-slate-200 bg-white px-2.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
            @click="calendarStore.cycleOffset -= 1"
          >
            {{ t('calendar.prevCycle') }}
          </button>
          <span
            v-if="cycleDateRangeText"
            class="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600"
          >
            {{ cycleDateRangeText }}
          </span>
          <button
            type="button"
            class="h-7 rounded-lg border border-slate-200 bg-white px-2.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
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
        v-if="isFamilyEmpty"
        data-testid="calendar-family-empty"
        class="rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-3"
      >
        <div class="space-y-1">
          <p class="text-[15px] font-bold text-slate-900">
            {{ t('calendar.familyNoChildrenTitle') }}
          </p>
          <p class="text-[12px] font-medium text-slate-600">
            {{ t('calendar.familyNoChildrenDesc') }}
          </p>
        </div>
        <DreamButton variant="primary" @click="router.push('/profile')">
          {{ t('calendar.goManageChildren') }}
        </DreamButton>
      </div>

      <div
        v-else-if="calendarStore.loading"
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
      <div v-else class="space-y-2.5">
        <div class="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <div class="min-w-[356px]">
            <!-- Sticky Weekday Header -->
            <div class="sticky top-0 z-20 grid grid-cols-[44px_repeat(7,minmax(0,1fr))] border-b border-slate-200 bg-slate-50 text-center">
              <div class="sticky left-0 z-30 bg-slate-50 py-2 text-[10px] font-semibold text-slate-600">UTC+8</div>
              <div
                v-for="(day, idx) in calendarStore.grid.days"
                :key="day.lessonDate"
                class="border-l border-slate-200 py-1.5"
              >
                <div class="text-[11px] font-bold text-slate-800">{{ weekdayNames[idx] ?? '' }}</div>
                <div class="text-[10px] font-mono text-slate-600">{{ day.lessonDate.slice(5) }}</div>
              </div>
            </div>

            <!-- Time Rows -->
            <template v-for="slotTime in calendarStore.grid.visibleTimeSlots" :key="slotTime">
              <!-- Collapsed Gap Row -->
              <button
                v-if="foldedGapAtSlot.has(slotTime) && !expandedGaps[slotTime]"
                type="button"
                class="flex h-[24px] w-full items-center justify-center border-b border-slate-200 bg-slate-100/80 text-[11px] font-medium text-slate-600 hover:bg-slate-200/70"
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

              <template v-else-if="!isSlotHiddenByFold(slotTime)">
                <!-- Expanded Gap Collapse Bar -->
                <button
                  v-if="foldedGapAtSlot.has(slotTime) && expandedGaps[slotTime]"
                  type="button"
                  class="flex h-[22px] w-full items-center justify-center border-b border-indigo-200 bg-indigo-50/70 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100/70"
                  @click="toggleFoldGap(slotTime)"
                >
                  {{
                    t('calendar.collapseGapBar', {
                      start: foldedGapAtSlot.get(slotTime)?.startAt,
                      end: foldedGapAtSlot.get(slotTime)?.endAt,
                      count: foldedGapAtSlot.get(slotTime)?.slotCount,
                    })
                  }}
                </button>

                <div class="grid grid-cols-[44px_repeat(7,minmax(0,1fr))] border-b border-slate-100">
                  <!-- Frozen Time Axis -->
                  <div class="sticky left-0 z-10 flex h-[28px] items-center justify-center border-r border-slate-100 bg-slate-50 font-mono text-[10px] font-medium text-slate-600">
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
                          'w-full rounded-md border px-1 text-left text-[10px] font-semibold leading-tight transition',
                          day.cells[slotTime].spanRows === 2 ? 'h-[54px]' : 'h-[24px]',
                          cellColorClasses(day.cells[slotTime]),
                          isDraftSelected(day.lessonDate, slotTime)
                            ? 'ring-2 ring-inset ring-indigo-600'
                            : '',
                          isFlashSlot(day.lessonDate, slotTime) ? 'animate-pulse ring-2 ring-emerald-500' : '',
                        ]"
                        @click="handleCellClick(day.cells[slotTime])"
                      >
                        <span class="flex items-center justify-between gap-0.5">
                          <span class="truncate">{{ resolveCellLabel(day.cells[slotTime]) }}</span>
                          <span
                            v-if="resolveCellBadge(day.cells[slotTime])"
                            class="shrink-0 text-[9px] font-bold opacity-85"
                          >
                            {{ resolveCellBadge(day.cells[slotTime]) }}
                          </span>
                        </span>
                      </button>
                    </template>
                  </div>
                </div>
              </template>
            </template>
          </div>
        </div>

        <!-- 7-Color Legend -->
        <div class="rounded-2xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
          <div class="mb-1.5 text-[11px] font-bold text-slate-600">{{ t('calendar.legendTitle') }}</div>
          <div class="flex flex-wrap gap-x-3 gap-y-1.5">
            <div
              v-for="item in legendItems"
              :key="item.color"
              class="flex items-center gap-1.5 text-[11px] font-medium text-slate-700"
            >
              <span :class="['inline-block h-3 w-3 rounded border', item.swatch]" />
              <span>{{ t(`calendar.colors.${item.color}`) }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Draft Submission Sticky Bar -->
      <div
        v-if="!isFamilyTabMode && calendarStore.draftMode"
        class="sticky bottom-16 z-20 space-y-2 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <DreamFilterPills
            :model-value="calendarStore.draftMode"
            :options="draftModeOptions"
            size="sm"
            @update:model-value="handleDraftModeSwitch"
          />
          <button
            v-if="calendarStore.weekIndex > 1"
            type="button"
            class="rounded-lg border border-indigo-200 bg-white px-2 py-1 text-[11px] font-medium text-indigo-700"
            @click="calendarStore.restoreWeekToTemplate(calendarStore.weekIndex)"
          >
            {{ t('calendar.actions.restoreTemplate') }}
          </button>
        </div>
        <div class="flex items-center justify-between gap-3">
          <span class="text-[12px] font-semibold text-indigo-900">
            {{ t(`calendar.draftModes.${calendarStore.draftMode}`) }}
          </span>
          <DreamButton
            variant="primary"
            :disabled="totalDraftSlotCount === 0"
            @click="handleSubmitDraftBatch"
          >
            {{ t('calendar.actions.submitDraft', { count: totalDraftSlotCount }) }}
          </DreamButton>
        </div>
      </div>
    </div>

    <!-- Cell Action Bottom Sheet -->
    <DreamBottomSheet
      v-model:visible="cellSheetVisible"
      :title="t('calendar.cellDetailTitle')"
      :subtitle="selectedCell ? `${selectedCell.lessonDate} ${selectedCell.slotStartAt}-${selectedCell.slotEndAt}` : ''"
      :error-message="modalError"
      @close="handleCellSheetClose"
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

        <template v-if="!isFamilyTabMode && calendarStore.viewKind === 'TEACHER' && !quickBookMode">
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
              v-if="isStaff && !isFamilyTabMode && selectedCell.color === 'GREEN_OPEN'"
              variant="secondary"
              :disabled="actionSubmitting"
              @click="handleOverrideAction('LOCK')"
            >
              {{ t('calendar.actions.lockSlot') }}
            </DreamButton>
            <DreamButton
              v-if="isStaff && !isFamilyTabMode && selectedCell.color === 'GRAY_OFF'"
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
              v-if="isStaff && !isFamilyTabMode && selectedCell.color === 'GREEN_OPEN'"
              variant="primary"
              :disabled="actionSubmitting"
              @click="enterQuickBookMode"
            >
              {{ t('calendar.actions.quickBook') }}
            </DreamButton>
            <DreamButton
              v-if="isStaff && !isFamilyTabMode && selectedCell.timeslotId"
              variant="danger"
              :disabled="actionSubmitting"
              @click="handleUnschedule"
            >
              {{ t('calendar.actions.unschedule') }}
            </DreamButton>
          </div>
        </template>

        <M3bActionDrawerContent
          v-if="!quickBookMode && selectedCell.timeslotId"
          :timeslot-id="selectedCell.timeslotId"
          :lesson-date="selectedCell.lessonDate"
          :slot-start-at="selectedCell.slotStartAt"
          :teacher-id="calendarStore.viewKind === 'TEACHER' ? calendarStore.targetId : null"
          :student-profile-id="
            selectedCell.studentProfileId ||
            (calendarStore.viewKind === 'STUDENT' ? calendarStore.targetId : null)
          "
          :is-group="Boolean(selectedCell.classId || calendarStore.viewKind === 'GROUP_CLASS')"
          :is-parent-only="isParentOnly || isFamilyTabMode"
          :is-teacher-only="isTeacherScheduleMode"
          :is-staff="isStaff && !isFamilyTabMode"
          :is-read-only="Boolean(selectedCell.isReadOnly)"
          :student-options="studentOptions"
          @done="handleM3bDone"
          @error="(msg) => (modalError = msg)"
        />

        <template v-else-if="quickBookMode">
          <DreamDrawerSelect
            v-model="quickBookStudentId"
            variant="field"
            :label="t('calendar.selectStudent')"
            :placeholder="t('calendar.selectStudent')"
            :title="t('calendar.selectStudent')"
            :options="quickBookStudentPicker.activeOptions.value"
            :selected-label-fallback="quickBookStudentPicker.selectedLabel.value"
            :search-hint="quickBookStudentPicker.searchHint.value"
            :search-loading="quickBookStudentPicker.searchLoading.value"
            :empty-text="quickBookStudentPicker.emptyText.value"
            :search-placeholder="t('orders.studentSearchPlaceholder')"
            searchable
            remote-search
            @search="quickBookStudentPicker.handleSearchChange"
            @change="(val) => quickBookStudentPicker.handleSelectStudent(val)"
          />
          <StudentVerificationCard
            :visible="Boolean(quickBookStudentId)"
            :summary="quickBookStudentPicker.verificationSummary.value"
            :loading="quickBookStudentPicker.verificationLoading.value"
            :error="quickBookStudentPicker.verificationError.value"
          />
          <DreamFormInput
            v-model="quickBookCount"
            type="number"
            :label="t('calendar.quickBookCountLabel')"
          />
          <div class="flex gap-2">
            <DreamButton variant="secondary" @click="exitQuickBookMode">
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
