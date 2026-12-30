<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter, type RouteLocationRaw } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import { usePageHeaderStore } from '../../stores/pageHeader';
import DreamButton from '../../components/ui/DreamButton.vue';
import DreamDrawerSelect from '../../components/ui/DreamDrawerSelect.vue';
import DreamModal from '../../components/ui/DreamModal.vue';
import { extractApiErrorCode, parseApiFormError } from '../../utils/apiError';
import { ALL_36_SLOTS } from '../../utils/schedulingStep2';
import {
  areSlotsByDayEqual,
  cloneSlotsByDay,
  copyDaySlotsToTargets,
  createEmptySlotsByDay,
  toggleWeeklySlot,
  WEEKLY_DAYS,
  WEEKLY_WORKDAYS,
} from '../../utils/weeklyAvailability';
import {
  getAdminTeacherWeeklyTemplate,
  getMonitorTeacherWeeklyTemplate,
  getMyWeeklyTemplate,
  updateAdminTeacherWeeklyTemplate,
  updateMonitorTeacherWeeklyTemplate,
  updateMyWeeklyTemplate,
  type SlotsByDayMap,
  type TeacherProfileStatus,
} from '../../api/staff';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const pageHeaderStore = usePageHeaderStore();

const TIME_SLOTS = ALL_36_SLOTS;

const viewMode = computed<'admin' | 'monitor' | 'teacher'>(() => {
  if (route.path.startsWith('/admin/')) return 'admin';
  if (route.path.startsWith('/monitor/')) return 'monitor';
  return 'teacher';
});

const teacherId = computed(() =>
  viewMode.value === 'teacher' ? '' : String(route.params.teacherId || '').trim()
);

const backTarget = computed<string>(() => {
  if (typeof route.meta.backTo === 'string' && route.meta.backTo) {
    return route.meta.backTo;
  }
  if (viewMode.value === 'admin') return '/admin/teachers';
  if (viewMode.value === 'monitor') return '/monitor/teachers';
  return '/teacher/home';
});

const isMonitorFrozen = computed(
  () =>
    viewMode.value === 'monitor' &&
    authStore.dreamContext?.monitorProfile?.status === 'HANDOVER_FROZEN'
);

const loading = ref(false);
const saving = ref(false);
const templateVersion = ref(0);
const teacherDisplayName = ref('');
const teacherStatus = ref<TeacherProfileStatus | null>(null);
const resignationDate = ref<string | null>(null);
const errorMessage = ref('');
const successMessage = ref('');
const showStaleTemplateRefresh = ref(false);
const showTemplateConflictConfirm = ref(false);
const templateConflictError = ref('');
const templateConflictSummary = ref({ conflictCount: 0, closedSlotCount: 0 });

const slotsByDay = ref<SlotsByDayMap>(createEmptySlotsByDay());
const originalSlotsByDay = ref<SlotsByDayMap>(createEmptySlotsByDay());

const copySourceDay = ref<keyof SlotsByDayMap>('1');
const copySourceDayOptions = computed(() =>
  WEEKLY_DAYS.map((day) => ({
    value: day,
    label: t(`staff.weekdays.${day}`),
  }))
);

const isResignedReadOnly = computed(() => teacherStatus.value === 'RESIGNED');
const isReadOnly = computed(() => isResignedReadOnly.value || isMonitorFrozen.value);

const isDirty = computed(
  () => !isReadOnly.value && !areSlotsByDayEqual(slotsByDay.value, originalSlotsByDay.value)
);

const headerTitle = computed(() => {
  if (teacherDisplayName.value) {
    return t('staff.weeklyAvailabilityPageTitle', { name: teacherDisplayName.value });
  }
  return t('staff.weeklyTemplateTitle');
});

// Unsaved changes guard state
const showLeaveConfirmModal = ref(false);
let pendingNavigation: RouteLocationRaw | null = null;
let bypassLeaveGuardOnce = false;

function syncPageHeader(): void {
  pageHeaderStore.setOverride({
    title: headerTitle.value,
    showBack: true,
    activeTab: 'workbench',
    onBack: () => {
      handleBackClick();
    },
  });
}

function handleBackClick(): void {
  if (isDirty.value) {
    pendingNavigation = backTarget.value;
    showLeaveConfirmModal.value = true;
    return;
  }
  void router.replace(backTarget.value);
}

function cancelLeave(): void {
  showLeaveConfirmModal.value = false;
  pendingNavigation = null;
}

function confirmLeave(): void {
  showLeaveConfirmModal.value = false;
  const target = pendingNavigation ?? backTarget.value;
  pendingNavigation = null;
  bypassLeaveGuardOnce = true;
  if (target === backTarget.value) {
    void router.replace(target);
    return;
  }
  void router.push(target);
}

onBeforeRouteLeave((to) => {
  if (bypassLeaveGuardOnce) {
    bypassLeaveGuardOnce = false;
    return true;
  }
  if (isDirty.value) {
    pendingNavigation = to.fullPath;
    showLeaveConfirmModal.value = true;
    return false;
  }
  return true;
});

function onCopySourceDayChange(value: string): void {
  const matched = WEEKLY_DAYS.find((day) => day === value);
  if (matched) {
    copySourceDay.value = matched;
  }
}

function isSlotSelected(day: keyof SlotsByDayMap, slot: string): boolean {
  return slotsByDay.value[day]?.includes(slot) ?? false;
}

function toggleSlot(day: keyof SlotsByDayMap, slot: string): void {
  if (isReadOnly.value || saving.value) return;
  slotsByDay.value = toggleWeeklySlot(slotsByDay.value, day, slot);
}

function copyDayToWeekdays(day: keyof SlotsByDayMap): void {
  if (isReadOnly.value || saving.value) return;
  slotsByDay.value = copyDaySlotsToTargets(slotsByDay.value, day, WEEKLY_WORKDAYS);
}

function copyDayToFullWeek(day: keyof SlotsByDayMap): void {
  if (isReadOnly.value || saving.value) return;
  slotsByDay.value = copyDaySlotsToTargets(slotsByDay.value, day, WEEKLY_DAYS);
}

function resetSlots(): void {
  if (!isDirty.value || saving.value) return;
  slotsByDay.value = cloneSlotsByDay(originalSlotsByDay.value);
  errorMessage.value = '';
  successMessage.value = '';
}

async function fetchTemplate() {
  if (viewMode.value === 'teacher') {
    return getMyWeeklyTemplate();
  }
  if (viewMode.value === 'monitor') {
    return getMonitorTeacherWeeklyTemplate(teacherId.value);
  }
  return getAdminTeacherWeeklyTemplate(teacherId.value);
}

async function loadTemplate(): Promise<void> {
  if (viewMode.value !== 'teacher' && !teacherId.value) {
    errorMessage.value = t('common.loadFailed');
    return;
  }
  loading.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  showStaleTemplateRefresh.value = false;
  showTemplateConflictConfirm.value = false;
  templateConflictError.value = '';
  try {
    const tpl = await fetchTemplate();
    const cloned = cloneSlotsByDay(tpl.slotsByDay);
    slotsByDay.value = cloned;
    originalSlotsByDay.value = cloneSlotsByDay(cloned);
    templateVersion.value = tpl.version;
    teacherDisplayName.value = tpl.teacherDisplayName || '';
    teacherStatus.value = tpl.teacherStatus ?? null;
    resignationDate.value = tpl.resignationDate ?? null;
    syncPageHeader();
  } catch (err) {
    errorMessage.value = parseApiFormError(err).summary || t('common.loadFailed');
  } finally {
    loading.value = false;
  }
}

async function refreshTemplate(): Promise<void> {
  saving.value = true;
  errorMessage.value = '';
  templateConflictError.value = '';
  try {
    const tpl = await fetchTemplate();
    const cloned = cloneSlotsByDay(tpl.slotsByDay);
    slotsByDay.value = cloned;
    originalSlotsByDay.value = cloneSlotsByDay(cloned);
    templateVersion.value = tpl.version;
    teacherDisplayName.value = tpl.teacherDisplayName || teacherDisplayName.value;
    teacherStatus.value = tpl.teacherStatus ?? teacherStatus.value;
    resignationDate.value = tpl.resignationDate ?? resignationDate.value;
    showStaleTemplateRefresh.value = false;
    showTemplateConflictConfirm.value = false;
    syncPageHeader();
  } catch (err) {
    errorMessage.value = parseApiFormError(err).summary || t('common.loadFailed');
  } finally {
    saving.value = false;
  }
}

async function saveTemplate(confirmConflicts = false): Promise<void> {
  if (isReadOnly.value || saving.value) return;
  const confirmed = confirmConflicts === true;
  saving.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  templateConflictError.value = '';
  showStaleTemplateRefresh.value = false;
  try {
    const updated =
      viewMode.value === 'teacher'
        ? await updateMyWeeklyTemplate(slotsByDay.value, templateVersion.value, confirmed)
        : viewMode.value === 'monitor'
          ? await updateMonitorTeacherWeeklyTemplate(
              teacherId.value,
              slotsByDay.value,
              templateVersion.value,
              confirmed
            )
          : await updateAdminTeacherWeeklyTemplate(
              teacherId.value,
              slotsByDay.value,
              templateVersion.value,
              confirmed
            );
    const cloned = cloneSlotsByDay(updated.slotsByDay);
    slotsByDay.value = cloned;
    originalSlotsByDay.value = cloneSlotsByDay(cloned);
    templateVersion.value = updated.version;
    showTemplateConflictConfirm.value = false;
    successMessage.value = t('staff.templateSaved');
  } catch (err) {
    const code = extractApiErrorCode(err);
    if (code === 'WEEKLY_TEMPLATE_CONFLICTS') {
      const errData = err as {
        response?: {
          data?: { details?: { conflictCount?: unknown; closedSlotCount?: unknown } };
        };
        details?: { conflictCount?: unknown; closedSlotCount?: unknown };
      };
      const details = errData?.response?.data?.details ?? errData?.details;
      const conflictCount = typeof details?.conflictCount === 'number' ? details.conflictCount : 0;
      const closedSlotCount =
        typeof details?.closedSlotCount === 'number' ? details.closedSlotCount : 0;
      templateConflictSummary.value = { conflictCount, closedSlotCount };
      showTemplateConflictConfirm.value = true;
      return;
    }
    if (code === 'STALE_DATA_CONFLICT') {
      showTemplateConflictConfirm.value = false;
      showStaleTemplateRefresh.value = true;
      errorMessage.value = t('staff.staleTemplateConflictHint');
      return;
    }
    const parsed = parseApiFormError(err);
    const msg = parsed.summary || t('common.saveFailed');
    if (showTemplateConflictConfirm.value) {
      templateConflictError.value = msg;
    } else {
      errorMessage.value = msg;
    }
  } finally {
    saving.value = false;
  }
}

watch(
  () => [route.path, teacherId.value],
  () => {
    void loadTemplate();
  }
);

onMounted(() => {
  syncPageHeader();
  void loadTemplate();
});

onBeforeUnmount(() => {
  pageHeaderStore.reset();
});
</script>

<template>
  <div class="min-h-screen bg-slate-50 px-3 pb-8 pt-3 sm:px-4">
    <div class="mx-auto max-w-5xl space-y-3">
      <!-- Top Title & Legend Card -->
      <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <h1 class="truncate text-base font-bold text-slate-900">
              {{ headerTitle }}
            </h1>
            <div class="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-600">
              <span class="inline-flex items-center gap-1.5">
                <span class="inline-flex h-4 w-4 items-center justify-center rounded bg-emerald-500 text-white">
                  <svg class="h-3 w-3" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M3.5 8.5L6.5 11.5L12.5 4.5" />
                  </svg>
                </span>
                {{ t('staff.slotAvailable') }}
              </span>
              <span class="inline-flex items-center gap-1.5">
                <span class="inline-flex h-4 w-4 items-center justify-center rounded border border-slate-200 bg-slate-100 text-[10px] font-bold text-slate-500">
                  —
                </span>
                {{ t('staff.slotUnavailable') }}
              </span>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <DreamButton
              variant="secondary"
              :disabled="!isDirty || saving"
              data-testid="availability-reset-btn"
              @click="resetSlots"
            >
              {{ t('common.reset') }}
            </DreamButton>
            <DreamButton
              variant="primary"
              :disabled="isReadOnly || saving"
              :loading="saving"
              data-testid="availability-save-btn"
              @click="saveTemplate(false)"
            >
              {{ saving ? t('common.saving') : t('staff.saveTemplate') }}
            </DreamButton>
          </div>
        </div>

        <div
          v-if="isResignedReadOnly"
          data-testid="availability-resigned-banner"
          class="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900"
        >
          {{
            resignationDate
              ? t('staff.resignedAvailabilityReadonlyWithDate', { date: resignationDate })
              : t('staff.resignedAvailabilityReadonly')
          }}
        </div>

        <div
          v-if="errorMessage"
          class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
        >
          <span>{{ errorMessage }}</span>
          <DreamButton
            v-if="showStaleTemplateRefresh"
            variant="compact-pill"
            tone="neutral"
            :disabled="saving"
            @click="refreshTemplate"
          >
            {{ t('staff.refreshTemplateBtn') }}
          </DreamButton>
        </div>

        <div
          v-if="successMessage"
          class="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800"
        >
          {{ successMessage }}
        </div>

        <!-- Copy Helpers -->
        <div v-if="!isReadOnly" class="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <span class="text-xs font-medium text-slate-600">
            {{ t('staff.copyFromLabel') }}
          </span>
          <DreamDrawerSelect
            :model-value="copySourceDay"
            variant="pill"
            :title="t('staff.copyFromLabel')"
            :options="copySourceDayOptions"
            @update:model-value="onCopySourceDayChange"
          />
          <DreamButton
            variant="compact-pill"
            tone="neutral"
            :disabled="saving"
            @click="copyDayToWeekdays(copySourceDay)"
          >
            {{ t('staff.copyToWeekdaysShort') }}
          </DreamButton>
          <DreamButton
            variant="compact-pill"
            tone="neutral"
            :disabled="saving"
            @click="copyDayToFullWeek(copySourceDay)"
          >
            {{ t('staff.copyToFullWeekShort') }}
          </DreamButton>
        </div>
      </div>

      <!-- Loading -->
      <div
        v-if="loading"
        class="rounded-2xl border border-slate-200 bg-white px-4 py-12 text-center text-sm font-medium text-slate-500"
      >
        {{ t('common.loading') }}
      </div>

      <!-- 2-Color Slot Grid -->
      <div v-else class="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <table class="w-full min-w-[340px] border-collapse text-xs">
          <thead>
            <tr>
              <th class="sticky left-0 z-10 whitespace-nowrap border border-slate-200 bg-slate-50 px-2 py-2 text-left text-slate-600">
                {{ t('staff.timeColumnLabel') }}
              </th>
              <th
                v-for="day in WEEKLY_DAYS"
                :key="day"
                class="whitespace-nowrap border border-slate-200 bg-slate-50 px-2 py-2 text-center font-semibold text-slate-700"
              >
                {{ t(`staff.weekdays.${day}`) }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="slot in TIME_SLOTS" :key="slot">
              <td class="sticky left-0 z-10 border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-[11px] font-medium text-slate-700">
                {{ slot }}
              </td>
              <td v-for="day in WEEKLY_DAYS" :key="`${day}-${slot}`" class="border border-slate-200 p-1">
                <button
                  type="button"
                  :disabled="isReadOnly || saving"
                  :aria-label="`${t(`staff.weekdays.${day}`)} ${slot} ${isSlotSelected(day, slot) ? t('staff.slotAvailable') : t('staff.slotUnavailable')}`"
                  :aria-pressed="isSlotSelected(day, slot)"
                  :class="
                    isSlotSelected(day, slot)
                      ? 'bg-emerald-500 text-white hover:bg-emerald-600'
                      : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                  "
                  class="flex h-8 w-full items-center justify-center rounded-md transition-colors disabled:cursor-not-allowed disabled:opacity-75"
                  @click="toggleSlot(day, slot)"
                >
                  <svg
                    v-if="isSlotSelected(day, slot)"
                    class="h-4 w-4"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2.5"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M3.5 8.5L6.5 11.5L12.5 4.5" />
                  </svg>
                  <span v-else aria-hidden="true" class="text-xs font-semibold leading-none">—</span>
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Weekly Template Conflict Confirmation Modal -->
    <DreamModal
      v-model:visible="showTemplateConflictConfirm"
      :title="t('staff.weeklyTemplateCloseConfirmTitle')"
      :subtitle="teacherDisplayName"
      :error-message="templateConflictError"
    >
      <div
        class="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-[13px] font-medium leading-relaxed text-amber-900"
      >
        {{
          t('staff.weeklyTemplateCloseConfirmDesc', {
            conflictCount: templateConflictSummary.conflictCount,
            closedSlotCount: templateConflictSummary.closedSlotCount,
          })
        }}
      </div>

      <template #footer>
        <DreamButton variant="secondary" @click="showTemplateConflictConfirm = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          :disabled="saving"
          :loading="saving"
          @click="saveTemplate(true)"
        >
          {{ t('staff.confirmSaveTemplateBtn') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Unsaved Changes Confirmation Modal -->
    <DreamModal
      v-model:visible="showLeaveConfirmModal"
      :title="t('staff.unsavedChangesTitle')"
      data-testid="availability-leave-confirm-modal"
    >
      <p class="text-[13px] font-medium leading-relaxed text-slate-700">
        {{ t('staff.unsavedChangesMessage') }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" @click="cancelLeave">
          {{ t('staff.stayOnPage') }}
        </DreamButton>
        <DreamButton variant="danger" @click="confirmLeave">
          {{ t('staff.discardAndLeave') }}
        </DreamButton>
      </template>
    </DreamModal>
  </div>
</template>
