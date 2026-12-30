<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <DreamBottomSheet
    :visible="visible"
    :title="t('calendar.step2.tempSheetTitle')"
    :subtitle="subtitleText"
    :error-message="errorMessage"
    @update:visible="emit('update:visible', $event)"
  >
    <p class="text-[12px] font-medium leading-relaxed text-slate-600">
      {{
        t(
          props.isParentRole
            ? 'calendar.step2.tempWindowSubtitle'
            : 'calendar.step2.tempWindowSubtitleStaff',
          { date: lessonDate, time: slotStartAt }
        )
      }}
    </p>

    <div
      v-if="showParentCrossTierBlocked"
      data-testid="step2-temp-parent-cross-tier-blocked"
      role="alert"
      class="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-bold leading-relaxed text-rose-700"
    >
      {{
        t('calendar.step2.tempParentCrossTierBlocked', {
          teacherTier: teacherPriceTier,
          studentTiers: studentTierSummary,
        })
      }}
    </div>

    <div
      v-else-if="showCrossTierSoftWarning"
      data-testid="step2-temp-cross-tier-warning"
      class="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-semibold leading-relaxed text-amber-800"
    >
      {{
        t('calendar.step2.tempCrossTierWarning', {
          teacherTier: teacherPriceTier,
          studentTiers: studentTierSummary,
        })
      }}
    </div>

    <div
      v-if="!student"
      data-testid="step2-temp-no-student-warning"
      class="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-semibold text-amber-800"
    >
      {{ t('calendar.step2.tempNeedStudent') }}
    </div>

    <div class="mt-3 space-y-2">
      <button
        v-for="opt in options"
        :key="opt.count"
        type="button"
        :data-testid="`temp-duration-opt-${opt.count}`"
        :disabled="!student || showParentCrossTierBlocked || !opt.available || submitting"
        :class="[
          'flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition',
          student && !showParentCrossTierBlocked && opt.available && !submitting
            ? 'border-slate-300 bg-slate-50/70 hover:border-indigo-300 hover:bg-indigo-50/60 active:scale-[0.99]'
            : 'cursor-not-allowed border-slate-200 bg-slate-100 opacity-60',
        ]"
        @click="emit('confirm-count', opt.count)"
      >
        <span class="min-w-0">
          <span class="block text-[14px] font-bold text-slate-900">
            {{
              opt.count === 1
                ? t('calendar.step2.tempSingleOption', { range: opt.slotRangeText })
                : t('calendar.step2.tempMultiOption', {
                    count: opt.count,
                    range: opt.slotRangeText,
                  })
            }}
          </span>
          <span
            v-if="opt.hitsPreference"
            class="mt-0.5 inline-block rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800"
          >
            {{ t('calendar.step2.preferredHitTag') }}
          </span>
        </span>
        <span
          :class="[
            'shrink-0 text-[12px] font-semibold',
            student && !showParentCrossTierBlocked && opt.available ? 'text-indigo-700' : 'text-slate-500',
          ]"
        >
          {{
            !student
              ? t('calendar.step2.selectStudentShort')
              : opt.available
                ? t('calendar.step2.tempOptionCost', {
                    minutes: opt.count * 25,
                    count: opt.count,
                  })
                : opt.disabledReason
          }}
        </span>
      </button>
    </div>

    <div v-if="!isParentRole" class="mt-3 border-t border-slate-100 pt-3">
      <DreamButton
        variant="secondary"
        block
        data-testid="step2-temp-open-quick-trial-btn"
        @click="emit('open-quick-trial')"
      >
        {{ t('quickTrial.step2EntryBtn') }}
      </DreamButton>
    </div>
  </DreamBottomSheet>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { DreamBottomSheet, DreamButton } from '../ui';
import type { AvailabilityContextStudentDto } from '../../api/scheduling';
import type { TempDurationOption } from '../../utils/schedulingStep2';
import { formatStudentTierSummary, resolveUiLocale } from '../../utils/availabilityBoard';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    lessonDate: string;
    slotStartAt: string;
    teacherName: string;
    teacherPriceTier: number | null;
    student: AvailabilityContextStudentDto | null;
    options: TempDurationOption[];
    submitting: boolean;
    errorMessage?: string;
    isParentRole?: boolean;
  }>(),
  {
    errorMessage: '',
    isParentRole: false,
  }
);

const emit = defineEmits<{
  'update:visible': [value: boolean];
  'confirm-count': [count: 1 | 2 | 3 | 4];
  'open-quick-trial': [];
}>();

const { t, locale } = useI18n();

const subtitleText = computed(() =>
  [props.teacherName, props.lessonDate, props.slotStartAt].filter(Boolean).join(' · ')
);

const studentTierSummary = computed(() =>
  props.student
    ? formatStudentTierSummary(props.student.tiersByPrice, resolveUiLocale(locale.value))
    : ''
);

const hasCrossTierFallback = computed(() => {
  if (!props.student || props.teacherPriceTier === null) return false;
  const matchingCount = props.student.tiersByPrice[String(props.teacherPriceTier)] ?? 0;
  return matchingCount <= 0 && props.student.totalUnscheduledCount > 0;
});

const showParentCrossTierBlocked = computed(
  () => Boolean(props.isParentRole) && hasCrossTierFallback.value
);

const showCrossTierSoftWarning = computed(
  () => !props.isParentRole && hasCrossTierFallback.value
);
</script>
