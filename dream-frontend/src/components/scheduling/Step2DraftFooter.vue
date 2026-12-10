<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <footer
    data-testid="step2-draft-footer"
    class="sticky bottom-2 z-20 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 shadow-lg"
  >
    <!-- 2x2 Week Summary Cards (Batch Modes) -->
    <div v-if="isBatchMode && planResult" class="mb-1.5 grid grid-cols-2 gap-1">
      <div
        v-for="weekPlan in planResult.weeks"
        :key="weekPlan.weekIndex"
        :data-testid="`footer-week-card-${weekPlan.weekIndex}`"
        class="flex items-center justify-between gap-1 rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-1"
      >
        <span class="flex min-w-0 items-center gap-1 text-[10px] font-bold text-slate-700">
          <span :class="['h-1.5 w-1.5 shrink-0 rounded-full', statusDotClass(weekPlan.status)]" />
          {{ t('calendar.step2.weekNumber', { n: weekPlan.weekIndex }) }}
        </span>
        <span :class="['shrink-0 text-[10px] font-semibold', statusToneClass(weekPlan.status)]">
          {{ statusLabel(weekPlan.status) }} ·
          {{ t('calendar.step2.slotCountUnit', { count: weekPlan.slots.length })
          }}<template v-if="weekPlan.conflicts.length > 0">
            · {{ t('calendar.step2.conflictPendingUnit', { count: weekPlan.conflicts.length }) }}
          </template>
        </span>
      </div>
    </div>

    <!-- Removable Chips (GROUP_MAKEUP) -->
    <div
      v-if="mode === 'GROUP_MAKEUP' && makeupSlots.length > 0"
      class="mb-1.5 flex flex-wrap items-center gap-1"
    >
      <button
        v-for="slot in makeupSlots"
        :key="`${slot.lessonDate}|${slot.slotStartAt}`"
        type="button"
        :data-testid="`makeup-chip-${slot.lessonDate}-${slot.slotStartAt}`"
        class="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700 ring-1 ring-inset ring-indigo-200 hover:bg-indigo-100"
        @click="emit('remove-makeup-slot', slot)"
      >
        <span>{{ formatSlotDisplay(slot.lessonDate, slot.slotStartAt, true, uiLocale) }}</span>
        <span aria-hidden="true">×</span>
      </button>
    </div>

    <!-- Deduction & Pool Line (Batch Mode) -->
    <p v-if="isBatchMode && planResult && !renewal" class="mb-1 text-[11px] font-semibold text-slate-700">
      {{
        planResult.remainingCount > 0
          ? t('calendar.step2.deductSummaryWithRemaining', {
              total: actualTotal,
              remaining: planResult.remainingCount,
            })
          : t('calendar.step2.deductSummaryNoRemaining', { total: actualTotal })
      }}
    </p>

    <!-- Deduction Preview (Makeup Mode) -->
    <p
      v-if="mode === 'GROUP_MAKEUP' && makeupSlots.length > 0"
      class="mb-1.5 text-[11px] font-semibold text-slate-600"
    >
      {{
        t('calendar.step2.makeupDeductSummary', {
          count: makeupSlots.length,
          before: availableCredits,
          after: Math.max(0, availableCredits - makeupSlots.length),
        })
      }}
    </p>

    <!-- Bold Check Box -->
    <div
      v-if="actualTotal > 0 && mode !== 'TEMP_1V1' && !renewal"
      data-testid="step2-confirmation-box"
      class="mb-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2 py-1.5"
    >
      <p class="text-[11px] font-bold text-indigo-900">
        📌 {{ t('calendar.step2.checkPrefix') }}{{ confirmationSummary.teacherName }} ·
        {{ confirmationSummary.typeLabel }} · {{ confirmationSummary.objectLabel }}
      </p>
      <p
        v-if="confirmationSummary.weekSummaries.length > 0"
        class="mt-0.5 text-[11px] font-medium leading-relaxed text-indigo-800"
      >
        {{ confirmationSummary.weekSummaries.join(' / ') }}
      </p>
    </div>

    <!-- Unpaid HOLD Replacement Notice -->
    <p
      v-if="hasHoldReplacement"
      data-testid="step2-hold-replacement-hint"
      class="mb-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800"
    >
      {{ t('calendar.step2.holdReplacementNotice') }}
    </p>

    <!-- Renewal Progress Line -->
    <p
      v-if="renewal"
      data-testid="step2-renewal-summary"
      class="mb-1.5 text-[11px] font-semibold text-slate-700"
    >
      {{
        t('calendar.step2.renewalSelectedSummary', {
          selected: renewal.selectedCount,
          total: renewal.lessonCount,
          remaining: renewal.remainingCount,
        })
      }}
    </p>

    <!-- Blocking Error Box -->
    <p
      v-if="submitError || (!blocking.canSubmit && (blocking.isWarning || renewal))"
      data-testid="step2-blocking-warning"
      role="alert"
      class="mb-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-bold text-rose-700"
    >
      {{ submitError || blocking.reason }}
    </p>

    <!-- Renewal: Back + Confirm -->
    <div v-if="renewal" class="flex gap-2">
      <button
        type="button"
        data-testid="step2-renewal-back-btn"
        class="h-11 flex-1 rounded-xl border border-slate-300 bg-white text-[13px] font-medium text-slate-800 transition hover:bg-slate-50 active:bg-slate-100"
        @click="emit('cancel')"
      >
        {{ t('calendar.step2.renewalBackBtn') }}
      </button>
      <button
        type="button"
        data-testid="step2-renewal-confirm-btn"
        :disabled="!blocking.canSubmit || submitting"
        :class="[
          'h-11 flex-[1.4] rounded-xl text-[13px] font-bold transition',
          blocking.canSubmit && !submitting
            ? 'bg-indigo-600 text-white hover:bg-indigo-700 active:scale-[0.99]'
            : 'cursor-not-allowed bg-slate-200 text-slate-500',
        ]"
        @click="emit('submit')"
      >
        {{ renewalSubmitButtonLabel }}
      </button>
    </div>

    <!-- Full-Width Submit Button -->
    <button
      v-else
      type="button"
      data-testid="step2-submit-btn"
      :disabled="!blocking.canSubmit || submitting"
      :class="[
        'h-11 w-full rounded-xl text-[14px] font-bold transition',
        blocking.canSubmit && !submitting
          ? 'bg-indigo-600 text-white hover:bg-indigo-700 active:scale-[0.99]'
          : 'cursor-not-allowed bg-slate-200 text-slate-500',
      ]"
      @click="emit('submit')"
    >
      {{ submitButtonLabel }}
    </button>
  </footer>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { SchedulingBatchMode } from '../../api/scheduling';
import type { DraftSlotItem } from '../../stores/calendar';
import { resolveUiLocale } from '../../utils/availabilityBoard';
import {
  formatSlotDisplay,
  type FourWeekPlanResult,
  type Step2BlockingResult,
  type Step2ConfirmationSummary,
  type Step2WeekPlanStatus,
} from '../../utils/schedulingStep2';

const props = withDefaults(
  defineProps<{
    mode: SchedulingBatchMode;
    teacherName: string;
    isClass: boolean;
    objectLabel: string;
    planResult: FourWeekPlanResult | null;
    makeupSlots: DraftSlotItem[];
    availableCredits: number;
    blocking: Step2BlockingResult;
    hasHoldReplacement: boolean;
    confirmationSummary: Step2ConfirmationSummary;
    submitting: boolean;
    submitError?: string;
    renewal?: {
      lessonCount: number;
      selectedCount: number;
      remainingCount: number;
    };
  }>(),
  {
    submitError: '',
  }
);

const emit = defineEmits<{
  submit: [];
  cancel: [];
  'remove-makeup-slot': [slot: DraftSlotItem];
}>();

const { t, locale } = useI18n();
const uiLocale = computed(() => resolveUiLocale(locale.value));

const isBatchMode = computed(() => props.mode === 'FIXED_4W' || props.mode === 'GROUP_4W');

const actualTotal = computed(() => {
  if (isBatchMode.value) return props.planResult?.totalSelectedCount ?? 0;
  if (props.mode === 'GROUP_MAKEUP') return props.makeupSlots.length;
  return 0;
});

function statusLabel(status: Step2WeekPlanStatus): string {
  return t(`calendar.step2.weekStatuses.${status}`);
}

function statusDotClass(status: Step2WeekPlanStatus): string {
  switch (status) {
    case 'TEMPLATE':
      return 'bg-indigo-500';
    case 'ADJUSTED':
      return 'bg-amber-500';
    case 'CONFLICT_PENDING':
      return 'bg-rose-500';
    default:
      return 'bg-emerald-500';
  }
}

function statusToneClass(status: Step2WeekPlanStatus): string {
  switch (status) {
    case 'TEMPLATE':
      return 'text-indigo-700';
    case 'ADJUSTED':
      return 'text-amber-800';
    case 'CONFLICT_PENDING':
      return 'text-rose-700';
    default:
      return 'text-emerald-700';
  }
}

const renewalSubmitButtonLabel = computed(() => {
  if (props.submitting) return t('common.loading');
  return t('calendar.step2.renewalConfirmBtn');
});

const submitButtonLabel = computed(() => {
  if (!props.blocking.canSubmit) {
    return props.blocking.reason;
  }
  if (props.submitting) {
    return t('common.loading');
  }
  if (props.mode === 'GROUP_MAKEUP') {
    return t('calendar.step2.submitMakeupBtn', { count: actualTotal.value });
  }
  if (isBatchMode.value) {
    return t('calendar.step2.submitBatchBtn', { count: actualTotal.value });
  }
  return t('calendar.step2.submitTempBtn');
});
</script>
