<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
  DreamButton,
  DreamFilterPills,
  DreamFormInput,
  DreamRoleBanner,
  type WorkspaceRole,
} from '../../components/ui';
import {
  getTodayDispatch,
  type TodayDispatchDto,
  type TodayDispatchItemDto,
} from '../../api/calendar';
import { unscheduleTimeslot } from '../../api/scheduling';
import { parseApiFormError } from '../../utils/apiError';
import M3bActionDrawerContent from '../../components/calendar/M3bActionDrawerContent.vue';

const { t } = useI18n();
const router = useRouter();
const authStore = useAuthStore();
const bannerRole = computed<WorkspaceRole>(() =>
  authStore.hasAnyRole(['admin']) ? 'admin' : 'monitor'
);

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

const dayOptions = computed(() => [
  { value: '-1', label: t('dispatch.days.yesterday') },
  { value: '0', label: t('dispatch.days.today') },
  { value: '1', label: t('dispatch.days.tomorrow') },
  { value: '2', label: t('dispatch.days.dayAfter') },
  { value: '3', label: t('dispatch.days.inThreeDays') },
]);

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
  loadDispatch();
});
</script>

<template>
  <div class="min-h-screen bg-slate-50 pb-20">
    <DreamRoleBanner
      :role="bannerRole"
      :title="t('dispatch.pageTitle')"
      :subtitle="dispatchData?.lessonDate ?? ''"
      show-back
      @back="router.back()"
    />

    <div class="mx-auto max-w-3xl space-y-3 px-3 py-3">
      <!-- 5-Day Quick Tabs -->
      <div class="rounded-2xl border border-slate-200 bg-white p-3 space-y-2.5">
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
          class="space-y-2 rounded-2xl border border-rose-200 bg-rose-50/40 p-3"
        >
          <div class="text-[13px] font-bold text-rose-800">
            {{ t('dispatch.anomalySectionTitle') }} ({{ dispatchData.anomalies.length }})
          </div>
          <button
            v-for="item in dispatchData.anomalies"
            :key="`anom-${item.timeslotId}`"
            type="button"
            class="flex w-full items-center justify-between gap-3 rounded-xl border border-rose-200 bg-white px-3.5 py-2.5 text-left transition hover:bg-rose-50/50"
            @click="openItemDrawer(item)"
          >
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="font-mono text-[12px] font-bold text-slate-900">
                  {{ item.slotStartAt }}-{{ item.slotEndAt }}
                </span>
                <span class="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                  {{ item.anomalyType ? t(`dispatch.anomalies.${item.anomalyType}`) : '' }}
                </span>
              </div>
              <div class="mt-0.5 truncate text-[12px] text-slate-600">
                {{ item.currentTeacherId || item.originalTeacherId }} ·
                {{ item.slotKind === 'GROUP' ? item.classId : item.studentProfileId }}
              </div>
            </div>
            <span class="text-[12px] font-semibold text-indigo-600">→</span>
          </button>
        </div>

        <!-- Full Day Schedule List -->
        <div class="space-y-2 rounded-2xl border border-slate-200 bg-white p-3">
          <div class="text-[13px] font-bold text-slate-800">
            {{ t('dispatch.allSectionTitle') }} ({{ dispatchData.items.length }})
          </div>

          <div
            v-if="dispatchData.items.length === 0"
            class="py-6 text-center text-[13px] text-slate-500"
          >
            {{ t('dispatch.emptyItems') }}
          </div>

          <button
            v-for="item in dispatchData.items"
            :key="item.timeslotId"
            type="button"
            class="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-left transition hover:bg-slate-100/70"
            @click="openItemDrawer(item)"
          >
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="font-mono text-[12px] font-bold text-slate-900">
                  {{ item.slotStartAt }}-{{ item.slotEndAt }}
                </span>
                <!-- dream-ui-allow: group-class-teal -->
                <span
                  :class="[
                    'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                    item.slotKind === 'GROUP'
                      ? 'bg-teal-100 text-teal-800'
                      : 'bg-orange-100 text-orange-800',
                  ]"
                >
                  {{ item.slotKind === 'GROUP' ? '1vN' : '1v1' }}
                </span>
              </div>
              <div class="mt-0.5 truncate text-[12px] text-slate-600">
                {{ item.currentTeacherId || item.originalTeacherId }} ·
                {{ item.slotKind === 'GROUP' ? item.classId : item.studentProfileId }}
              </div>
            </div>
            <span class="text-[12px] font-medium text-slate-500">{{ item.status }}</span>
          </button>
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
          <div>{{ selectedItem.slotKind }} · {{ selectedItem.status }}</div>
          <div v-if="selectedItem.monitorDisplayName">{{ selectedItem.monitorDisplayName }}</div>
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
