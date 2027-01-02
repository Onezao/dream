<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon, Switch as TSwitch } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import { usePageHeaderStore } from '../../stores/pageHeader';
import { useUnsavedChangesGuard } from '../../composables/useUnsavedChangesGuard';
import {
  DreamButton,
  DreamDrawerSelect,
  DreamEntityErrorState,
  DreamFormInput,
  DreamModal,
  type DreamEntityErrorKind,
  type DreamSelectOption,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import { formatPriceTierIconOnly } from '../../utils/priceTierDisplay';
import {
  getPublicTeachers,
  listAdminMonitors,
  listAdminTeachers,
  type MonitorProfileDto,
  type PublicTeacherCardDto,
  type TeacherProfileDto,
} from '../../api/staff';
import {
  createClass,
  getClassById,
  listClasses,
  listLearningProgress,
  updateClass,
  type GroupClassDto,
} from '../../api/classesCourseware';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const pageHeaderStore = usePageHeaderStore();

const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const rolePrefix = computed(() => (isAdmin.value ? 'admin' : 'monitor'));
const editingClassId = computed(() => {
  const raw = route.params.id;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
});
const isEditMode = computed(() => Boolean(editingClassId.value));
const fallbackListPath = computed(() => `/${rolePrefix.value}/classes`);

const loading = ref(false);
const saving = ref(false);
const errorKind = ref<DreamEntityErrorKind | null>(null);
const errorDescription = ref('');
const formError = ref('');
const fieldErrors = ref<Record<string, string>>({});

const editingClass = ref<GroupClassDto | null>(null);
const dissolvedClasses = ref<GroupClassDto[]>([]);
const teacherOptionsSource = ref<Array<TeacherProfileDto | PublicTeacherCardDto>>([]);
const monitorOptionsSource = ref<MonitorProfileDto[]>([]);

const classForm = ref({
  name: '',
  shortName: '',
  monitorProfileId: '',
  teacherProfileId: '',
  maxStudents: 3,
  feePointsPerLesson: 50,
  autoRenewalPaused: false,
  carryOverSourceClassId: '',
});

const { showLeaveModal, resetBaseline, markClean, confirmLeave, cancelLeave } =
  useUnsavedChangesGuard(() => JSON.stringify(classForm.value));

const carryOverCount = ref<number | null>(null);
let carryOverPreviewSeq = 0;

const carryOverSourceOptions = computed<DreamSelectOption[]>(() => {
  const monitorId = classForm.value.monitorProfileId;
  if (!monitorId) return [];
  return dissolvedClasses.value
    .filter((c) => c.status === 'DISSOLVED_EARLY' && c.monitorProfileId === monitorId)
    .map((c) => ({
      value: c.id,
      label: `${c.name} (${c.shortName})`,
    }));
});

const carryOverSelectHint = computed(() => {
  if (!classForm.value.carryOverSourceClassId) return '';
  const base = t('classes.carryOverHint');
  if (carryOverCount.value && carryOverCount.value > 0) {
    return `${base} · ${t('classes.carryOverCount', { count: carryOverCount.value })}`;
  }
  return base;
});

function resetCarryOverPreview(): void {
  carryOverPreviewSeq += 1;
  carryOverCount.value = null;
}

async function handleCarryOverSourceChange(sourceClassId: string): Promise<void> {
  carryOverPreviewSeq += 1;
  const seq = carryOverPreviewSeq;
  carryOverCount.value = null;
  if (!sourceClassId) return;
  try {
    const progress = await listLearningProgress('CLASS', sourceClassId);
    if (seq !== carryOverPreviewSeq) return;
    carryOverCount.value = progress.length;
  } catch {
    if (seq !== carryOverPreviewSeq) return;
    carryOverCount.value = null;
  }
}

watch(
  () => classForm.value.monitorProfileId,
  (monitorId) => {
    const selectedId = classForm.value.carryOverSourceClassId;
    if (!selectedId) return;
    const selected = dissolvedClasses.value.find((c) => c.id === selectedId);
    if (!selected || selected.monitorProfileId !== monitorId) {
      classForm.value.carryOverSourceClassId = '';
      resetCarryOverPreview();
    }
  }
);

const isMonitorAndFeeLocked = computed(() => Boolean(editingClass.value?.hasEverOrdered));
const isCapacityAndTeacherLocked = computed(() => Boolean(editingClass.value?.firstScheduledAt));

const teacherSelectOptions = computed<DreamSelectOption[]>(() => {
  const unassigned: DreamSelectOption = {
    value: '',
    label: t('classes.unassignedTeacherOption'),
  };
  const items = teacherOptionsSource.value.map((teacher): DreamSelectOption => {
    const isUnavailable = teacher.status !== 'ACTIVE' || Boolean(teacher.resignationDate);
    const tierIcon =
      teacher.priceTierPoints !== null && teacher.priceTierPoints !== undefined
        ? formatPriceTierIconOnly(teacher.priceTierPoints, teacher.priceTierIcon)
        : '';
    const label = tierIcon ? `${teacher.displayName} · ${tierIcon}` : teacher.displayName;
    let description: string | undefined;
    if (teacher.resignationDate) {
      description = t('classes.teacherResigningTag', { date: teacher.resignationDate });
    } else if (teacher.status !== 'ACTIVE') {
      description = t('classes.teacherInactiveTag');
    } else if (teacher.monitorDisplayName) {
      description = teacher.monitorDisplayName;
    }
    return {
      value: teacher.id,
      label,
      description,
      disabled: isUnavailable,
    };
  });
  return [unassigned, ...items];
});

const monitorSelectOptions = computed<DreamSelectOption[]>(() =>
  monitorOptionsSource.value.map((monitor) => ({
    value: monitor.id,
    label: monitor.displayName,
    description: monitor.emailMasked || undefined,
  }))
);

const lockedMonitorDisplayName = computed(() => {
  const fromContext = authStore.dreamContext?.monitorProfile?.displayName;
  const fromList = monitorOptionsSource.value.find(
    (m) => m.id === classForm.value.monitorProfileId
  )?.displayName;
  const name = fromContext || fromList || t('classes.currentMonitorFallback');
  return `${name} (${t('classes.monitorLockedSuffix')})`;
});

function resolveErrorKind(err: unknown): DreamEntityErrorKind {
  const errObj = err as { response?: { status?: number }; status?: number; statusCode?: number };
  const status = errObj?.response?.status ?? errObj?.status ?? errObj?.statusCode;
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  const code = parseApiFormError(err).code ?? '';
  if (code.includes('FORBIDDEN')) return 'forbidden';
  if (code.includes('NOT_FOUND')) return 'not_found';
  return 'error';
}

function isAuthRoute(path: string): boolean {
  return ['/login', '/register', '/signup', '/forgot-password'].some((prefix) =>
    path.startsWith(prefix)
  );
}

function goBackToList(): void {
  markClean();
  void router.push(fallbackListPath.value);
}

function handleCancel(): void {
  if (isEditMode.value && editingClassId.value) {
    const historyBack: unknown =
      typeof window !== 'undefined' ? window.history.state?.back : undefined;
    if (typeof historyBack === 'string' && historyBack.length > 0 && !isAuthRoute(historyBack)) {
      router.back();
      return;
    }
    void router.push(`/${rolePrefix.value}/classes/${editingClassId.value}`);
    return;
  }
  void router.push(fallbackListPath.value);
}

function syncPageHeader(): void {
  pageHeaderStore.setOverride({
    title: isEditMode.value ? t('classes.editBtn') : t('classes.createBtn'),
    showBack: true,
    hideBottomTabs: true,
    helpKey: 'classes',
  });
}

async function loadStaffOptions(): Promise<void> {
  try {
    teacherOptionsSource.value = isAdmin.value
      ? await listAdminTeachers()
      : await getPublicTeachers();
  } catch {
    try {
      teacherOptionsSource.value = await getPublicTeachers();
    } catch {
      teacherOptionsSource.value = [];
    }
  }
  if (isAdmin.value) {
    try {
      const list = await listAdminMonitors();
      monitorOptionsSource.value = list.filter((m) => m.status === 'ACTIVE');
    } catch {
      monitorOptionsSource.value = [];
    }
  } else {
    monitorOptionsSource.value = [];
  }
}

async function initForm(): Promise<void> {
  errorKind.value = null;
  errorDescription.value = '';
  formError.value = '';
  fieldErrors.value = {};
  resetCarryOverPreview();

  if (isEditMode.value && editingClassId.value) {
    loading.value = true;
    try {
      const item = await getClassById(editingClassId.value);
      editingClass.value = item;
      classForm.value = {
        name: item.name,
        shortName: item.shortName,
        monitorProfileId: item.monitorProfileId,
        teacherProfileId: item.teacherProfileId ?? '',
        maxStudents: item.maxStudents,
        feePointsPerLesson: item.feePointsPerLesson,
        autoRenewalPaused: Boolean(item.autoRenewalPaused),
        carryOverSourceClassId: '',
      };
      resetBaseline();
    } catch (err) {
      editingClass.value = null;
      errorKind.value = resolveErrorKind(err);
      errorDescription.value = parseApiFormError(err).summary || '';
    } finally {
      loading.value = false;
    }
  } else {
    editingClass.value = null;
    classForm.value = {
      name: '',
      shortName: '',
      monitorProfileId: authStore.dreamContext?.monitorProfile?.id ?? '',
      teacherProfileId: '',
      maxStudents: 3,
      feePointsPerLesson: 50,
      autoRenewalPaused: false,
      carryOverSourceClassId: '',
    };
    resetBaseline();
    try {
      dissolvedClasses.value = await listClasses({ status: 'DISSOLVED_EARLY' });
    } catch {
      dissolvedClasses.value = [];
    }
  }
}

function validateClassForm(): boolean {
  const errors: Record<string, string> = {};
  if (!classForm.value.name.trim()) {
    errors.name = t('classes.validationNameRequired');
  }
  const shortTrimmed = classForm.value.shortName.trim();
  if (!shortTrimmed) {
    errors.shortName = t('classes.validationShortNameRequired');
  } else if (shortTrimmed.length < 2 || shortTrimmed.length > 12) {
    errors.shortName = t('classes.validationShortNameLength');
  }
  if (!classForm.value.monitorProfileId.trim()) {
    errors.monitorProfileId = t('classes.validationMonitorRequired');
  }
  const maxVal = Number(classForm.value.maxStudents);
  if (!Number.isInteger(maxVal) || maxVal < 2 || maxVal > 20) {
    errors.maxStudents = t('classes.validationMaxStudentsRange');
  }
  const feeVal = Number(classForm.value.feePointsPerLesson);
  if (!Number.isInteger(feeVal) || feeVal < 1) {
    errors.feePointsPerLesson = t('classes.validationFeePointsMin');
  }

  fieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    formError.value = firstError;
    return false;
  }
  formError.value = '';
  return true;
}

async function submitClassForm(): Promise<void> {
  if (!validateClassForm()) return;
  saving.value = true;
  formError.value = '';
  fieldErrors.value = {};
  try {
    const teacherProfileId = classForm.value.teacherProfileId.trim() || null;
    if (isEditMode.value && editingClassId.value) {
      await updateClass(editingClassId.value, {
        name: classForm.value.name.trim(),
        shortName: classForm.value.shortName.trim(),
        ...(isMonitorAndFeeLocked.value
          ? {}
          : {
              monitorProfileId: classForm.value.monitorProfileId.trim(),
              feePointsPerLesson: Number(classForm.value.feePointsPerLesson),
            }),
        ...(isCapacityAndTeacherLocked.value
          ? {}
          : {
              teacherProfileId,
              maxStudents: Number(classForm.value.maxStudents),
            }),
        autoRenewalPaused: classForm.value.autoRenewalPaused,
      });
      markClean();
      const historyBack: unknown =
        typeof window !== 'undefined' ? window.history.state?.back : undefined;
      if (typeof historyBack === 'string' && historyBack.length > 0 && !isAuthRoute(historyBack)) {
        router.back();
      } else {
        await router.replace(`/${rolePrefix.value}/classes/${editingClassId.value}`);
      }
    } else {
      const created = await createClass({
        name: classForm.value.name.trim(),
        shortName: classForm.value.shortName.trim(),
        monitorProfileId: classForm.value.monitorProfileId.trim(),
        teacherProfileId,
        maxStudents: Number(classForm.value.maxStudents),
        feePointsPerLesson: Number(classForm.value.feePointsPerLesson),
        ...(classForm.value.carryOverSourceClassId
          ? {
              carryOverLearningProgress: {
                sourceClassId: classForm.value.carryOverSourceClassId,
              },
            }
          : {}),
      });
      markClean();
      await router.replace(`/${rolePrefix.value}/classes/${created.id}`);
    }
  } catch (err) {
    const parsed = parseApiFormError(err, {
      name: t('classes.nameLabel'),
      shortName: t('classes.shortNameLabel'),
      monitorProfileId: t('classes.monitorLabel'),
      teacherProfileId: t('classes.teacherLabel'),
      maxStudents: t('classes.maxStudentsLabel'),
      feePointsPerLesson: t('classes.feePointsLabel'),
      carryOverLearningProgress: t('classes.carryOverSourceLabel'),
      'carryOverLearningProgress.sourceClassId': t('classes.carryOverSourceLabel'),
    });
    const nextFieldErrors = { ...parsed.fieldErrors };
    if (
      nextFieldErrors['carryOverLearningProgress.sourceClassId'] &&
      !nextFieldErrors.carryOverLearningProgress
    ) {
      nextFieldErrors.carryOverLearningProgress =
        nextFieldErrors['carryOverLearningProgress.sourceClassId'];
    }
    fieldErrors.value = nextFieldErrors;
    formError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

watch(editingClassId, () => {
  syncPageHeader();
  void initForm();
});

onMounted(() => {
  syncPageHeader();
  void loadStaffOptions();
  void initForm();
});

onUnmounted(() => {
  pageHeaderStore.reset();
});
</script>

<template>
  <div class="min-h-full bg-slate-50">
    <div v-if="loading" class="mx-auto max-w-2xl px-4 py-12 text-center text-[13px] font-medium text-slate-600">
      {{ $t('common.loading') }}
    </div>

    <DreamEntityErrorState
      v-else-if="errorKind"
      :kind="errorKind"
      :description="errorDescription || undefined"
      @back="goBackToList"
    />

    <form v-else class="mx-auto max-w-2xl space-y-4 px-4 py-4 pb-24" @submit.prevent="submitClassForm">
      <div
        v-if="formError"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-[13px] font-medium text-rose-700"
      >
        {{ formError }}
      </div>

      <!-- Section 1: Basic Info -->
      <section class="rounded-2xl border border-slate-200/80 bg-white p-4">
        <div class="flex items-center gap-2">
          <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">1</span>
          <h2 class="text-[14px] font-bold text-slate-900">{{ $t('classes.sectionBasicInfo') }}</h2>
        </div>
        <div class="mt-3 space-y-3.5">
          <DreamFormInput
            v-model="classForm.name"
            required
            :maxlength="64"
            :label="$t('classes.nameLabel')"
            :placeholder="$t('classes.namePlaceholder')"
            :error="fieldErrors.name"
          />
          <DreamFormInput
            v-model="classForm.shortName"
            required
            :maxlength="12"
            :label="$t('classes.shortNameLabel')"
            :placeholder="$t('classes.shortNamePlaceholder')"
            :error="fieldErrors.shortName"
          />
          <DreamDrawerSelect
            v-model="classForm.teacherProfileId"
            variant="field"
            searchable
            allow-reset
            :disabled="isCapacityAndTeacherLocked"
            :label="$t('classes.teacherLabel')"
            :placeholder="$t('classes.unassignedTeacherOption')"
            :hint="isCapacityAndTeacherLocked ? $t('classes.lockedAfterScheduleHint') : ''"
            :options="teacherSelectOptions"
            :error="fieldErrors.teacherProfileId"
          />
          <DreamDrawerSelect
            v-if="isAdmin"
            v-model="classForm.monitorProfileId"
            variant="field"
            searchable
            required
            :disabled="isMonitorAndFeeLocked"
            :label="$t('classes.monitorLabel')"
            :placeholder="$t('classes.selectMonitor')"
            :hint="isMonitorAndFeeLocked ? $t('classes.lockedAfterOrderHint') : ''"
            :options="monitorSelectOptions"
            :error="fieldErrors.monitorProfileId"
          />
          <div v-else class="space-y-1.5">
            <label class="block px-0.5 text-[12px] font-bold text-slate-600">
              <span>{{ $t('classes.monitorLabel') }}</span>
              <span class="ml-0.5 text-rose-600">*</span>
            </label>
            <div class="flex h-11 min-h-[44px] items-center justify-between rounded-xl border border-slate-200 bg-slate-100 px-3.5 text-[14px] font-medium text-slate-600">
              <span class="truncate">{{ lockedMonitorDisplayName }}</span>
              <t-icon name="lock-on" size="16px" class="shrink-0 text-slate-500" />
            </div>
            <p v-if="fieldErrors.monitorProfileId" class="px-0.5 text-[12px] font-medium text-rose-600">
              {{ fieldErrors.monitorProfileId }}
            </p>
          </div>
          <DreamDrawerSelect
            v-if="!isEditMode"
            v-model="classForm.carryOverSourceClassId"
            variant="field"
            searchable
            allow-reset
            :label="$t('classes.carryOverSourceLabel')"
            :placeholder="$t('classes.carryOverSourcePlaceholder')"
            :hint="carryOverSelectHint"
            :options="carryOverSourceOptions"
            :error="
              fieldErrors.carryOverLearningProgress ||
              fieldErrors['carryOverLearningProgress.sourceClassId']
            "
            @change="handleCarryOverSourceChange"
          />
        </div>
      </section>

      <!-- Section 2: Class Capacity -->
      <section class="rounded-2xl border border-slate-200/80 bg-white p-4">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">2</span>
            <h2 class="text-[14px] font-bold text-slate-900">{{ $t('classes.sectionCapacity') }}</h2>
          </div>
          <span class="text-[12px] font-medium text-slate-500">2~20</span>
        </div>
        <div class="mt-3">
          <DreamFormInput
            v-model="classForm.maxStudents"
            type="number"
            inputmode="numeric"
            required
            :disabled="isCapacityAndTeacherLocked"
            :label="$t('classes.maxStudentsLabel')"
            :hint="isCapacityAndTeacherLocked ? $t('classes.lockedAfterScheduleHint') : $t('classes.maxStudentsHint')"
            :error="fieldErrors.maxStudents"
          />
        </div>
      </section>

      <!-- Section 3: Finance -->
      <section class="rounded-2xl border border-slate-200/80 bg-white p-4">
        <div class="flex items-center gap-2">
          <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">3</span>
          <h2 class="text-[14px] font-bold text-slate-900">{{ $t('classes.sectionFinance') }}</h2>
        </div>
        <div class="mt-3 space-y-3.5">
          <DreamFormInput
            v-model="classForm.feePointsPerLesson"
            type="number"
            inputmode="numeric"
            required
            :disabled="isMonitorAndFeeLocked"
            :label="$t('classes.feePointsLabel')"
            :hint="isMonitorAndFeeLocked ? $t('classes.lockedAfterOrderHint') : $t('classes.feePointsHint')"
            :error="fieldErrors.feePointsPerLesson"
          />
          <div
            v-if="isEditMode"
            class="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5"
          >
            <div class="min-w-0">
              <p class="text-[14px] font-semibold text-slate-900">
                {{ $t('classes.autoRenewalPausedLabel') }}
              </p>
              <p class="text-[12px] text-slate-600">
                {{ $t('classes.autoRenewalPausedHint') }}
              </p>
            </div>
            <t-switch v-model="classForm.autoRenewalPaused" />
          </div>
        </div>
      </section>

      <!-- Sticky Bottom CTA Bar -->
      <div class="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div class="mx-auto flex max-w-2xl gap-2.5">
          <DreamButton variant="secondary" type="button" class="flex-1" @click="handleCancel">
            {{ $t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            type="submit"
            class="flex-[2]"
            data-testid="class-form-submit-btn"
            :loading="saving"
          >
            {{ isEditMode ? $t('common.save') : $t('classes.createSubmitBtn') }}
          </DreamButton>
        </div>
      </div>
    </form>

    <!-- Unsaved Changes Guard Modal -->
    <DreamModal
      v-model:visible="showLeaveModal"
      :title="$t('unsavedChanges.title')"
    >
      <p class="text-[14px] leading-relaxed text-slate-700">
        {{ $t('unsavedChanges.description') }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" @click="cancelLeave">
          {{ $t('unsavedChanges.stayBtn') }}
        </DreamButton>
        <DreamButton variant="danger" @click="confirmLeave">
          {{ $t('unsavedChanges.leaveBtn') }}
        </DreamButton>
      </template>
    </DreamModal>
  </div>
</template>
