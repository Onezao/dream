<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  DreamBottomSheet,
  DreamButton,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamFormInput,
  type DreamSelectOption,
} from '../ui';
import {
  quickTrialBook,
  searchSchedulingStudentCandidates,
  type QuickTrialBookResult,
  type QuickTrialEntrySource,
  type QuickTrialPaymentMode,
  type QuickTrialStudentMode,
  type SchedulingStudentCandidateDto,
} from '../../api/scheduling';
import { parseApiFormError } from '../../utils/apiError';
import { buildIdempotencyKey } from '../../utils/idempotencyKey';

export interface PreselectedQuickTrialStudent {
  id: string;
  nickname: string;
  tiersByPrice?: Record<string, number>;
  isTrial?: boolean;
}

interface DuplicatePreScheduleOrder {
  id: string;
  totalLessons: number;
  overdueCancelAt: string | null;
}

const props = withDefaults(
  defineProps<{
    visible: boolean;
    entrySource: QuickTrialEntrySource;
    teacherId: string;
    teacherDisplayName: string;
    effectivePriceTierPoints: number | null;
    lessonDate: string;
    slotStartAt: string;
    maxConsecutiveOpenSlots: number;
    canPreScheduleHold: boolean;
    isCrossGroupBlocked: boolean;
    preselectedStudent?: PreselectedQuickTrialStudent | null;
    initialStudentMode?: QuickTrialStudentMode;
    trialOrderMaxLessons?: number;
  }>(),
  {
    preselectedStudent: null,
    initialStudentMode: 'EXISTING',
    trialOrderMaxLessons: 4,
  }
);

const emit = defineEmits<{
  'update:visible': [value: boolean];
  success: [result: QuickTrialBookResult];
}>();

const { t } = useI18n();

// Independent tabs preserving draft inputs across switches
const studentMode = ref<QuickTrialStudentMode>('EXISTING');
const paymentMode = ref<QuickTrialPaymentMode>('PAID');
const lessonCount = ref('1');
const useExistingSameTierCredits = ref(true);
const paymentConfirmed = ref(false);

// Existing student draft
const selectedStudentId = ref('');
const studentSearchOptions = ref<DreamSelectOption[]>([]);
const studentSearchLoading = ref(false);
const studentSearchHint = ref('');
const candidateMap = ref<Record<string, SchedulingStudentCandidateDto>>({});

// New trial profile draft (preserved when switching tabs)
const trialEnglishName = ref('');
const trialSurnameInitial = ref('');
const trialAge = ref('0');
const trialSuffix = ref('');
const trialContactInfo = ref('');

// Submission & error state
const submitting = ref(false);
const modalError = ref('');
const fieldErrors = ref<Record<string, string>>({});
const currentIdempotencyKey = ref('');

// Inline duplicate pre-schedule confirmation (no stacked second modal)
const duplicateConfirmActive = ref(false);
const duplicateOrders = ref<DuplicatePreScheduleOrder[]>([]);

function generateFreshIdempotencyKey(): string {
  const nonce = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return buildIdempotencyKey('qtb', [
    props.entrySource,
    props.teacherId,
    props.lessonDate,
    props.slotStartAt,
    nonce,
  ]).slice(0, 64);
}

const studentModeOptions = computed(() => [
  { value: 'EXISTING', label: t('quickTrial.modeExisting') },
  { value: 'NEW_TRIAL', label: t('quickTrial.modeNewTrial') },
]);

const paymentModeOptions = computed(() => [
  { value: 'PAID', label: t('quickTrial.paymentPaid') },
  { value: 'HOLD', label: t('quickTrial.paymentHold') },
]);

const clampedMaxCount = computed(() =>
  Math.min(4, Math.max(1, Number(props.maxConsecutiveOpenSlots) || 1))
);

const countOptions = computed(() =>
  Array.from({ length: clampedMaxCount.value }, (_, idx) => {
    const n = idx + 1;
    return {
      value: String(n),
      label: t('quickTrial.countOption', { n }),
    };
  })
);

const numericCount = computed(() =>
  Math.min(clampedMaxCount.value, Math.max(1, Number(lessonCount.value) || 1))
);

const sameTierAvailableCredits = computed<number>(() => {
  if (studentMode.value !== 'EXISTING' || !selectedStudentId.value) return 0;
  const tierPoints = props.effectivePriceTierPoints;
  if (tierPoints === null || tierPoints <= 0) return 0;
  const candidate = candidateMap.value[selectedStudentId.value];
  if (candidate?.tiersByPrice?.length) {
    const found = candidate.tiersByPrice.find((item) => item.priceTierPoints === tierPoints);
    return found ? Math.max(0, found.unscheduledCount) : 0;
  }
  if (
    props.preselectedStudent &&
    props.preselectedStudent.id === selectedStudentId.value &&
    props.preselectedStudent.tiersByPrice
  ) {
    const val = props.preselectedStudent.tiersByPrice[String(tierPoints)];
    return typeof val === 'number' && val > 0 ? val : 0;
  }
  return 0;
});

const consumedExistingCount = computed(() => {
  if (studentMode.value !== 'EXISTING' || !useExistingSameTierCredits.value) return 0;
  return Math.min(sameTierAvailableCredits.value, numericCount.value);
});

const newlyOrderedCount = computed(() =>
  Math.max(0, numericCount.value - consumedExistingCount.value)
);

const newOrderPoints = computed(() => {
  if (newlyOrderedCount.value <= 0 || props.effectivePriceTierPoints === null) return 0;
  return newlyOrderedCount.value * props.effectivePriceTierPoints;
});

const isHybridSplit = computed(
  () =>
    studentMode.value === 'EXISTING' &&
    consumedExistingCount.value > 0 &&
    newlyOrderedCount.value > 0
);

const isAllExistingCredits = computed(
  () => studentMode.value === 'EXISTING' && newlyOrderedCount.value === 0
);

const selectedStudentLabelFallback = computed(() => {
  if (!selectedStudentId.value) return '';
  const candidate = candidateMap.value[selectedStudentId.value];
  if (candidate) return candidate.nickname;
  if (props.preselectedStudent?.id === selectedStudentId.value) {
    return props.preselectedStudent.nickname;
  }
  return '';
});

const sheetSubtitle = computed(() =>
  [props.teacherDisplayName, props.lessonDate, props.slotStartAt].filter(Boolean).join(' · ')
);

const exceedsTrialLimit = computed(() => {
  if (studentMode.value !== 'NEW_TRIAL' && !props.preselectedStudent?.isTrial) return false;
  const maxAllowed = Math.min(4, Math.max(1, props.trialOrderMaxLessons ?? 4));
  return newlyOrderedCount.value > maxAllowed;
});

const canSubmit = computed(() => {
  if (props.isCrossGroupBlocked || submitting.value) return false;
  if (exceedsTrialLimit.value) return false;
  if (studentMode.value === 'EXISTING') {
    if (!selectedStudentId.value) return false;
  } else {
    if (!trialEnglishName.value.trim() || !trialSurnameInitial.value.trim()) return false;
    if (trialContactInfo.value.trim().length < 3) return false;
  }
  if (!isAllExistingCredits.value && paymentMode.value === 'PAID' && !paymentConfirmed.value) {
    return false;
  }
  return true;
});

function refreshKeyOnDraftEdit(): void {
  if (modalError.value) {
    currentIdempotencyKey.value = generateFreshIdempotencyKey();
  }
  duplicateConfirmActive.value = false;
  duplicateOrders.value = [];
}

watch(
  () => props.visible,
  (isOpen) => {
    if (!isOpen) return;
    currentIdempotencyKey.value = generateFreshIdempotencyKey();
    modalError.value = '';
    fieldErrors.value = {};
    duplicateConfirmActive.value = false;
    duplicateOrders.value = [];
    paymentConfirmed.value = false;
    lessonCount.value = '1';
    if (!props.canPreScheduleHold && paymentMode.value === 'HOLD') {
      paymentMode.value = 'PAID';
    }
    if (props.preselectedStudent?.id) {
      studentMode.value = 'EXISTING';
      selectedStudentId.value = props.preselectedStudent.id;
      studentSearchOptions.value = [
        {
          value: props.preselectedStudent.id,
          label: props.preselectedStudent.nickname,
        },
      ];
    } else {
      studentMode.value = props.initialStudentMode ?? 'EXISTING';
      selectedStudentId.value = '';
      studentSearchOptions.value = [];
    }
  }
);

watch(
  [
    studentMode,
    paymentMode,
    lessonCount,
    useExistingSameTierCredits,
    paymentConfirmed,
    selectedStudentId,
    trialEnglishName,
    trialSurnameInitial,
    trialAge,
    trialSuffix,
    trialContactInfo,
  ],
  () => {
    refreshKeyOnDraftEdit();
  }
);

async function handleStudentSearch(query: string): Promise<void> {
  const trimmed = query.trim();
  if (trimmed.length < 2) {
    studentSearchHint.value = t('orders.studentSearchMinLength');
    studentSearchOptions.value = props.preselectedStudent
      ? [{ value: props.preselectedStudent.id, label: props.preselectedStudent.nickname }]
      : [];
    return;
  }
  studentSearchLoading.value = true;
  studentSearchHint.value = '';
  try {
    const res = await searchSchedulingStudentCandidates({
      q: trimmed,
      lessonDate: props.lessonDate,
      slotStartAt: props.slotStartAt,
      count: numericCount.value,
    });
    const nextMap = { ...candidateMap.value };
    studentSearchOptions.value = res.items.slice(0, 10).map((item) => {
      nextMap[item.id] = item;
      const parts = [t('calendar.quickBookAvailableLessons', { count: item.availableLessonCount })];
      if (item.hasSlotConflict) parts.push(t('calendar.quickBookSlotConflict'));
      return {
        value: item.id,
        label: item.nickname,
        description: parts.join(' · '),
      };
    });
    candidateMap.value = nextMap;
  } catch (err) {
    studentSearchHint.value = parseApiFormError(err).summary;
  } finally {
    studentSearchLoading.value = false;
  }
}

function handleClose(): void {
  emit('update:visible', false);
}

function resetTrialDraft(): void {
  trialEnglishName.value = '';
  trialSurnameInitial.value = '';
  trialAge.value = '0';
  trialSuffix.value = '';
  trialContactInfo.value = '';
}

async function submitQuickTrial(confirmDuplicate = false): Promise<void> {
  if (props.isCrossGroupBlocked || submitting.value) return;
  submitting.value = true;
  modalError.value = '';
  fieldErrors.value = {};

  if (!currentIdempotencyKey.value) {
    currentIdempotencyKey.value = generateFreshIdempotencyKey();
  }

  try {
    const parsedAge = trialAge.value.trim() === '' ? 0 : Number(trialAge.value);
    const payload =
      studentMode.value === 'EXISTING'
        ? {
            entrySource: props.entrySource,
            studentMode: 'EXISTING' as const,
            studentProfileId: selectedStudentId.value,
            teacherId: props.teacherId,
            lessonDate: props.lessonDate,
            slotStartAt: props.slotStartAt,
            count: numericCount.value,
            paymentMode: isAllExistingCredits.value ? ('PAID' as const) : paymentMode.value,
            ...(isAllExistingCredits.value || paymentMode.value === 'HOLD'
              ? {}
              : { paymentConfirmed: paymentConfirmed.value }),
            useExistingSameTierCredits: useExistingSameTierCredits.value,
            confirmDuplicatePreSchedule: confirmDuplicate,
            idempotencyKey: currentIdempotencyKey.value,
          }
        : {
            entrySource: props.entrySource,
            studentMode: 'NEW_TRIAL' as const,
            trialProfile: {
              englishName: trialEnglishName.value.trim(),
              surnameInitial: trialSurnameInitial.value.trim().toUpperCase(),
              age: Number.isInteger(parsedAge) ? parsedAge : 0,
              ...(trialSuffix.value.trim() ? { suffix: trialSuffix.value.trim().toLowerCase() } : {}),
              contactInfo: trialContactInfo.value.trim(),
            },
            teacherId: props.teacherId,
            lessonDate: props.lessonDate,
            slotStartAt: props.slotStartAt,
            count: numericCount.value,
            paymentMode: paymentMode.value,
            ...(paymentMode.value === 'PAID' ? { paymentConfirmed: paymentConfirmed.value } : {}),
            useExistingSameTierCredits: false,
            confirmDuplicatePreSchedule: confirmDuplicate,
            idempotencyKey: currentIdempotencyKey.value,
          };

    const result = await quickTrialBook(payload);
    duplicateConfirmActive.value = false;
    duplicateOrders.value = [];
    resetTrialDraft();
    emit('success', result);
    emit('update:visible', false);
  } catch (err: unknown) {
    const parsed = parseApiFormError(err);
    if (parsed.code === 'DUPLICATE_PRE_SCHEDULE_CONFIRM_REQUIRED') {
      const errObj = err as {
        details?: { existingOrders?: DuplicatePreScheduleOrder[] };
        response?: { data?: { details?: { existingOrders?: DuplicatePreScheduleOrder[] } } };
      };
      const existing =
        errObj?.details?.existingOrders ?? errObj?.response?.data?.details?.existingOrders ?? [];
      duplicateOrders.value = existing;
      duplicateConfirmActive.value = true;
      return;
    }
    modalError.value = parsed.summary;
    fieldErrors.value = parsed.fieldErrors;
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <DreamBottomSheet
    :visible="visible"
    :title="t('quickTrial.title')"
    :subtitle="sheetSubtitle"
    :error-message="modalError"
    @update:visible="(val) => emit('update:visible', val)"
  >
    <!-- Cross-group blocked read-only state (form & submit physically hidden) -->
    <div
      v-if="isCrossGroupBlocked"
      data-testid="quick-trial-cross-group-blocked"
      role="alert"
      class="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-4 text-center text-[13px] font-semibold text-amber-900"
    >
      {{ t('quickTrial.crossGroupBlocked') }}
    </div>

    <!-- Inline duplicate pre-schedule confirmation card (no stacked modal) -->
    <div
      v-else-if="duplicateConfirmActive"
      data-testid="quick-trial-duplicate-confirm"
      class="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5"
    >
      <div class="text-[14px] font-bold text-amber-950">
        {{ t('quickTrial.duplicateTitle') }}
      </div>
      <p class="text-[12px] font-medium leading-relaxed text-amber-900">
        {{ t('quickTrial.duplicateDesc') }}
      </p>
      <ul v-if="duplicateOrders.length > 0" class="space-y-1 text-[12px] text-amber-900">
        <li
          v-for="order in duplicateOrders"
          :key="order.id"
          class="rounded-lg border border-amber-200 bg-white/80 px-2.5 py-1.5 font-medium"
        >
          {{ order.id }} · {{ t('quickTrial.countOption', { n: order.totalLessons }) }}
        </li>
      </ul>
      <div class="flex gap-2">
        <DreamButton
          variant="secondary"
          class="flex-1"
          :disabled="submitting"
          @click="duplicateConfirmActive = false"
        >
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="primary"
          class="flex-1"
          :loading="submitting"
          data-testid="quick-trial-duplicate-proceed-btn"
          @click="submitQuickTrial(true)"
        >
          {{ t('quickTrial.duplicateProceedBtn') }}
        </DreamButton>
      </div>
    </div>

    <!-- Normal form -->
    <div v-else class="space-y-3">
      <!-- Independent studentMode switcher -->
      <DreamFilterPills
        v-model="studentMode"
        :options="studentModeOptions"
        size="sm"
      />

      <!-- EXISTING student fields (draft preserved) -->
      <div v-show="studentMode === 'EXISTING'" class="space-y-2.5">
        <DreamDrawerSelect
          v-model="selectedStudentId"
          variant="field"
          :label="t('calendar.selectStudent')"
          :placeholder="t('calendar.selectStudent')"
          :title="t('calendar.selectStudent')"
          :options="studentSearchOptions"
          :selected-label-fallback="selectedStudentLabelFallback"
          :search-hint="studentSearchHint"
          :search-loading="studentSearchLoading"
          :search-placeholder="t('orders.studentSearchPlaceholder')"
          searchable
          remote-search
          @search="handleStudentSearch"
        />

        <div
          v-if="selectedStudentId && sameTierAvailableCredits > 0"
          class="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[12px] text-emerald-900"
        >
          <span class="font-medium">
            {{ t('quickTrial.sameTierCreditAvailable', { count: sameTierAvailableCredits }) }}
          </span>
          <label class="inline-flex cursor-pointer items-center gap-1.5 font-semibold">
            <input
              v-model="useExistingSameTierCredits"
              type="checkbox"
              class="h-4 w-4 rounded border-emerald-400 text-emerald-600"
            />
            <span>{{ t('quickTrial.useExistingToggle') }}</span>
          </label>
        </div>
      </div>

      <!-- NEW_TRIAL fields (draft preserved) -->
      <div v-show="studentMode === 'NEW_TRIAL'" class="space-y-2.5">
        <div class="grid grid-cols-2 gap-2">
          <DreamFormInput
            v-model="trialEnglishName"
            :label="t('quickTrial.englishNameLabel')"
            :placeholder="t('quickTrial.englishNamePlaceholder')"
            :error-message="fieldErrors['trialProfile.englishName'] || fieldErrors.englishName"
          />
          <DreamFormInput
            v-model="trialSurnameInitial"
            :label="t('quickTrial.surnameInitialLabel')"
            :placeholder="t('quickTrial.surnameInitialPlaceholder')"
            :error-message="fieldErrors['trialProfile.surnameInitial'] || fieldErrors.surnameInitial"
          />
        </div>
        <div class="grid grid-cols-2 gap-2">
          <DreamFormInput
            v-model="trialAge"
            :label="t('quickTrial.ageLabel')"
            placeholder="0"
            :error-message="fieldErrors['trialProfile.age'] || fieldErrors.age"
          />
          <DreamFormInput
            v-model="trialSuffix"
            :label="t('quickTrial.suffixLabel')"
            :placeholder="t('quickTrial.suffixPlaceholder')"
            :error-message="fieldErrors['trialProfile.suffix'] || fieldErrors.suffix"
          />
        </div>
        <DreamFormInput
          v-model="trialContactInfo"
          :label="t('quickTrial.contactInfoLabel')"
          :placeholder="t('quickTrial.contactInfoPlaceholder')"
          :error-message="fieldErrors['trialProfile.contactInfo'] || fieldErrors.contactInfo"
        />
      </div>

      <!-- Lesson count selector -->
      <div class="space-y-1">
        <div class="text-[12px] font-bold text-slate-700">
          {{ t('calendar.quickBookCountLabel') }}
        </div>
        <DreamFilterPills
          v-model="lessonCount"
          :options="countOptions"
          size="sm"
        />
        <p
          v-if="exceedsTrialLimit"
          class="text-[12px] font-semibold text-rose-700"
        >
          {{ t('quickTrial.trialLimitExceeded', { max: Math.min(4, trialOrderMaxLessons ?? 4) }) }}
        </p>
      </div>

      <!-- All existing credits consumed: hide payment toggle & checkbox -->
      <div
        v-if="isAllExistingCredits"
        data-testid="quick-trial-consume-existing-only"
        class="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-[12px] font-semibold text-emerald-900"
      >
        {{ t('quickTrial.consumeExistingImmediate', { count: consumedExistingCount }) }}
      </div>

      <!-- Payment mode + hybrid split summary when new lessons must be ordered -->
      <template v-else>
        <div v-if="canPreScheduleHold" class="space-y-1">
          <div class="text-[12px] font-bold text-slate-700">
            {{ t('quickTrial.paymentModeLabel') }}
          </div>
          <DreamFilterPills
            v-model="paymentMode"
            :options="paymentModeOptions"
            size="sm"
          />
        </div>

        <div
          v-if="isHybridSplit && paymentMode === 'PAID'"
          data-testid="quick-trial-hybrid-split"
          class="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2.5 text-[12px] font-semibold text-indigo-900"
        >
          {{
            t('quickTrial.hybridSplitSummary', {
              existing: consumedExistingCount,
              newCount: newlyOrderedCount,
              points: newOrderPoints,
            })
          }}
        </div>

        <label
          v-if="paymentMode === 'PAID'"
          class="flex cursor-pointer items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-[12px] font-medium text-slate-800"
        >
          <input
            v-model="paymentConfirmed"
            type="checkbox"
            data-testid="quick-trial-payment-confirmed"
            class="mt-0.5 h-4 w-4 rounded border-slate-400 text-indigo-600"
          />
          <span>
            {{
              t('quickTrial.paymentConfirmLabel', {
                count: newlyOrderedCount,
                points: newOrderPoints,
              })
            }}
          </span>
        </label>
      </template>

      <div class="flex gap-2 pt-1">
        <DreamButton
          variant="secondary"
          class="flex-1"
          :disabled="submitting"
          @click="handleClose"
        >
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="primary"
          class="flex-1"
          :loading="submitting"
          :disabled="!canSubmit"
          data-testid="quick-trial-submit-btn"
          @click="submitQuickTrial(false)"
        >
          {{ t('common.confirm') }}
        </DreamButton>
      </div>
    </div>
  </DreamBottomSheet>
</template>
