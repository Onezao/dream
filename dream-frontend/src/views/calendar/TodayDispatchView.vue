<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamFilterPills,
  DreamFormInput,
} from '../../components/ui';
import {
  getTodayDispatch,
  type TodayDispatchDto,
  type TodayDispatchItemDto,
} from '../../api/calendar';
import { unscheduleTimeslot } from '../../api/scheduling';
import { listAdminTeachers, listMonitorTeachers } from '../../api/staff';
import { listAdminStudents, listMonitorStudents } from '../../api/students';
import { listClasses } from '../../api/classesCourseware';
import { parseApiFormError } from '../../utils/apiError';
import M3bActionDrawerContent from '../../components/calendar/M3bActionDrawerContent.vue';

const { t } = useI18n();
const authStore = useAuthStore();

const dayOffset = ref<number>(0);
const viewMode = ref<'TEACHER' | 'STUDENT_CLASS'>('TEACHER');
const onlyAnomaly = ref<string>('ALL');
const keyword = ref('');

const loading = ref(false);
const pageError = ref('');
const dispatchData = ref<TodayDispatchDto | null>(null);

// Action drawer state (modalError scoped locally and cleared on open)
const detailSheetVisible = ref(false);
const selectedItem = ref<TodayDispatchItemDto | null>(null);
const modalError = ref('');
const actionSubmitting = ref(false);

const teacherNameMap = ref<Map<string, string>>(new Map());
const studentNameMap = ref<Map<string, string>>(new Map());
const classNameMap = ref<Map<string, string>>(new Map());

function formatTabDate(offset: number): string {
  const baseStr = dispatchData.value?.lessonDate;
  let base: Date;
  if (baseStr) {
    const [y, m, d] = baseStr.split('-').map(Number);
    base = new Date(Date.UTC(y, m - 1, d - dayOffset.value + offset));
  } else {
    const now = new Date();
    base = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset));
  }
  return `${base.getUTCMonth() + 1}/${String(base.getUTCDate()).padStart(2, '0')}`;
}

const dayOptions = computed(() => [
  { value: '-1', label: `${t('dispatch.days.yesterday')} ${formatTabDate(-1)}` },
  { value: '0', label: `${t('dispatch.days.today')} ${formatTabDate(0)}` },
  { value: '1', label: `${t('dispatch.days.tomorrow')} ${formatTabDate(1)}` },
  { value: '2', label: `${t('dispatch.days.dayAfter')} ${formatTabDate(2)}` },
  { value: '3', label: `${t('dispatch.days.inThreeDays')} ${formatTabDate(3)}` },
]);

function resolveTeacherName(item: TodayDispatchItemDto): string {
  const tid = item.currentTeacherId || item.originalTeacherId;
  if (tid && teacherNameMap.value.has(tid)) return teacherNameMap.value.get(tid)!;
  return t('dispatch.teacherFallback');
}

function resolveTargetName(item: TodayDispatchItemDto): string {
  if (item.slotKind === 'GROUP') {
    if (item.classId && classNameMap.value.has(item.classId)) return classNameMap.value.get(item.classId)!;
    return t('dispatch.groupFallback');
  }
  if (item.studentProfileId && studentNameMap.value.has(item.studentProfileId)) {
    return studentNameMap.value.get(item.studentProfileId)!;
  }
  return t('dispatch.studentFallback');
}

function resolveSlotKindLabel(slotKind: string): string {
  if (slotKind === 'GROUP' || slotKind === 'ONE_ON_ONE') {
    return t(`dispatch.slotKinds.${slotKind}`);
  }
  return slotKind;
}

function resolveStatusLabel(status: string): string {
  const known = ['SCHEDULED', 'COMPLETED', 'CANCELLED', 'UNSCHEDULED', 'PENDING_REASSIGN', 'STUDENT_ABSENT', 'TEACHER_ABSENT'];
  if (known.includes(status)) return t(`dispatch.statuses.${status}`);
  return status;
}

function resolveItemCardVariant(item: TodayDispatchItemDto): 'rose' | 'amber' | 'neutral' {
  if (item.anomalyType === 'EMERGENCY_RESCUE' || item.anomalyType === 'ATTENDANCE_ANOMALY') return 'rose';
  if (item.anomalyType === 'PENDING_REASSIGN' || item.leaveState === 'PENDING_REASSIGN') return 'amber';
  return 'neutral';
}

async function loadDirectoryNames(): Promise<void> {
  try {
    const isAdmin = authStore.hasAnyRole(['admin']);
    const [teachers, students, classes] = await Promise.all([
      isAdmin ? listAdminTeachers() : listMonitorTeachers(),
      isAdmin ? listAdminStudents() : listMonitorStudents(),
      listClasses(),
    ]);
    teacherNameMap.value = new Map(teachers.map((item) => [item.id, item.displayName]));
    studentNameMap.value = new Map(students.map((item) => [item.id, item.nickname]));
    classNameMap.value = new Map(classes.map((item) => [item.id, item.shortName || item.name]));
  } catch {
    // Fallback labels will be used if directory preload fails
  }
}

const viewModeOptions = computed(() => [
  { value: 'TEACHER', label: t('dispatch.viewTeacher') },
  { value: 'STUDENT_CLASS', label: t('dispatch.viewStudentClass') },
]);

const anomalyFilterOptions = computed(() => [
  { value: 'ALL', label: t('dispatch.allLessons') },
  { value: 'ANOMALY', label: t('dispatch.onlyAnomaly') },
]);

async function loadDispatch(): Promise<void> {
  loading.value = true;
  pageError.value = '';
  try {
    dispatchData.value = await getTodayDispatch({
      dayOffset: dayOffset.value,
      viewMode: viewMode.value,
      keyword: keyword.value.trim() || undefined,
      onlyAnomaly: onlyAnomaly.value === 'ANOMALY',
    });
  } catch (err: unknown) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
  }
}

function openItemDrawer(item: TodayDispatchItemDto): void {
  selectedItem.value = item;
  modalError.value = '';
  detailSheetVisible.value = true;
}

async function handleUnschedule(): Promise<void> {
  if (!selectedItem.value || dispatchData.value?.isReadOnlyHistory) return;
  actionSubmitting.value = true;
  modalError.value = '';
  try {
    await unscheduleTimeslot(selectedItem.value.timeslotId);
    detailSheetVisible.value = false;
    await loadDispatch();
  } catch (err: unknown) {
    modalError.value = parseApiFormError(err).summary;
  } finally {
    actionSubmitting.value = false;
  }
}

async function handleM3bDone(): Promise<void> {
  detailSheetVisible.value = false;
  await loadDispatch();
}

watch([dayOffset, viewMode, onlyAnomaly], () => {
  loadDispatch();
});

onMounted(() => {
  loadDirectoryNames();
  loadDispatch();
});
</script>

<template>
  <div class="min-h-screen bg-white pb-6">
    <div class="mx-auto max-w-3xl space-y-3 px-3 py-3">
      <!-- 5-Day Quick Tabs -->
      <div class="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
        <div v-if="dispatchData?.lessonDate" class="flex items-center justify-end">
          <span class="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
            {{ dispatchData.lessonDate }}
          </span>
        </div>
        <DreamFilterPills
          :model-value="String(dayOffset)"
          :options="dayOptions"
          size="md"
          @update:model-value="(val) => (dayOffset = Number(val))"
        />

        <div class="flex flex-wrap items-center justify-between gap-2">
          <DreamFilterPills
            :model-value="viewMode"
            :options="viewModeOptions"
            size="sm"
            @update:model-value="(val) => (viewMode = val as 'TEACHER' | 'STUDENT_CLASS')"
          />
          <DreamFilterPills
            :model-value="onlyAnomaly"
            :options="anomalyFilterOptions"
            size="sm"
            @update:model-value="(val) => (onlyAnomaly = String(val))"
          />
        </div>

        <div class="flex items-center gap-2">
          <div class="flex-1">
            <DreamFormInput
              v-model="keyword"
              :placeholder="t('dispatch.searchPlaceholder')"
              @keyup.enter="loadDispatch"
            />
          </div>
          <DreamButton variant="secondary" @click="loadDispatch">
            {{ t('common.search') }}
          </DreamButton>
        </div>
      </div>

      <!-- Yesterday Read-Only Banner -->
      <div
        v-if="dispatchData?.isReadOnlyHistory"
        class="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[12px] font-medium text-amber-800"
      >
        {{ t('dispatch.yesterdayReadonly') }}
      </div>

      <div
        v-if="pageError"
        role="alert"
        class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] font-medium text-rose-700"
      >
        {{ pageError }}
      </div>

      <div
        v-if="loading"
        class="rounded-2xl border border-slate-200 bg-white p-8 text-center text-[13px] text-slate-500"
      >
        {{ t('common.loading') }}
      </div>

      <template v-else-if="dispatchData">
        <!-- Pinned Anomalies -->
        <div
          v-if="dispatchData.anomalies.length > 0"
          class="space-y-2"
        >
          <div class="text-[13px] font-bold text-rose-800 px-1">
            {{ t('dispatch.anomalySectionTitle') }} ({{ dispatchData.anomalies.length }})
          </div>
          <DreamCard
            v-for="item in dispatchData.anomalies"
            :key="`anom-${item.timeslotId}`"
            variant="rose"
            padding="p-3.5"
          >
            <div class="flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="font-mono text-[13px] font-bold text-slate-900">
                    {{ item.slotStartAt }}-{{ item.slotEndAt }}
                  </span>
                  <span class="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700">
                    {{ item.anomalyType ? t(`dispatch.anomalies.${item.anomalyType}`) : '' }}
                  </span>
                </div>
                <div class="mt-1 truncate text-[12px] font-semibold text-slate-700">
                  {{ resolveTeacherName(item) }} · {{ resolveTargetName(item) }}
                </div>
                <div v-if="item.monitorDisplayName" class="mt-0.5 text-[11px] text-slate-600">
                  {{ t('dispatch.monitorLabel', { name: item.monitorDisplayName }) }}
                </div>
              </div>
              <DreamButton
                variant="compact-pill"
                tone="rose"
                @click="openItemDrawer(item)"
              >
                {{
                  item.anomalyType === 'PENDING_REASSIGN'
                    ? t('dispatch.quickActions.assignSub')
                    : t('dispatch.quickActions.handle')
                }}
              </DreamButton>
            </div>
          </DreamCard>
        </div>

        <!-- Full Day Schedule List -->
        <div class="space-y-2">
          <div class="text-[13px] font-bold text-slate-800 px-1">
            {{ t('dispatch.allSectionTitle') }} ({{ dispatchData.items.length }})
          </div>

          <div
            v-if="dispatchData.items.length === 0"
            class="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 py-6 text-center text-[13px] text-slate-600"
          >
            {{ t('dispatch.emptyItems') }}
          </div>

          <DreamCard
            v-for="item in dispatchData.items"
            :key="item.timeslotId"
            :variant="resolveItemCardVariant(item)"
            padding="p-3.5"
            class="cursor-pointer transition hover:border-slate-400"
            @click="openItemDrawer(item)"
          >
            <div class="flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <span class="font-mono text-[13px] font-bold text-slate-900">
                    {{ item.slotStartAt }}-{{ item.slotEndAt }}
                  </span>
                  <!-- dream-ui-allow: group-class-teal -->
                  <span
                    :class="[
                      'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                      item.slotKind === 'GROUP'
                        ? 'bg-teal-100 text-teal-800'
                        : 'bg-amber-100 text-amber-900',
                    ]"
                  >
                    {{ resolveSlotKindLabel(item.slotKind) }}
                  </span>
                </div>
                <div class="mt-1 truncate text-[12px] font-semibold text-slate-700">
                  {{ resolveTeacherName(item) }} · {{ resolveTargetName(item) }}
                </div>
              </div>
              <span class="shrink-0 rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 border border-slate-200">
                {{ resolveStatusLabel(item.status) }}
              </span>
            </div>
          </DreamCard>
        </div>
      </template>
    </div>

    <!-- Item Detail & Action Sheet -->
    <DreamBottomSheet
      v-model:visible="detailSheetVisible"
      :title="t('calendar.cellDetailTitle')"
      :subtitle="selectedItem ? `${selectedItem.lessonDate} ${selectedItem.slotStartAt}-${selectedItem.slotEndAt}` : ''"
      :error-message="modalError"
    >
      <div v-if="selectedItem" class="space-y-3">
        <div class="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[13px] text-slate-700 space-y-1">
          <div class="font-semibold text-slate-900">
            {{ resolveSlotKindLabel(selectedItem.slotKind) }} · {{ resolveStatusLabel(selectedItem.status) }}
          </div>
          <div class="text-[12px] text-slate-700">
            {{ resolveTeacherName(selectedItem) }} · {{ resolveTargetName(selectedItem) }}
          </div>
          <div v-if="selectedItem.monitorDisplayName" class="text-[12px] text-slate-600">
            {{ t('dispatch.monitorLabel', { name: selectedItem.monitorDisplayName }) }}
          </div>
        </div>

        <DreamButton
          v-if="!dispatchData?.isReadOnlyHistory && selectedItem.status === 'SCHEDULED'"
          variant="danger"
          :disabled="actionSubmitting"
          @click="handleUnschedule"
        >
          {{ t('calendar.actions.unschedule') }}
        </DreamButton>

        <M3bActionDrawerContent
          :timeslot-id="selectedItem.timeslotId"
          :lesson-date="selectedItem.lessonDate"
          :slot-start-at="selectedItem.slotStartAt"
          :teacher-id="selectedItem.currentTeacherId || selectedItem.originalTeacherId"
          :student-profile-id="selectedItem.studentProfileId"
          :is-group="selectedItem.slotKind === 'GROUP'"
          is-staff
          :is-read-only="Boolean(dispatchData?.isReadOnlyHistory)"
          @done="handleM3bDone"
          @error="(msg) => (modalError = msg)"
        />
      </div>
    </DreamBottomSheet>
  </div>
</template>
