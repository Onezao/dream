<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <article
    :data-testid="`teacher-card-${teacher.teacherId}`"
    :class="[
      'rounded-xl border bg-slate-50/70 px-2 py-1',
      isFocused ? 'border-indigo-300 ring-2 ring-inset ring-indigo-200' : 'border-slate-300',
    ]"
  >
    <div class="flex items-center gap-1.5">
      <div class="flex min-w-0 flex-1 flex-col">
        <div class="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5">
          <span class="max-w-[112px] truncate text-[12px] font-bold leading-none text-slate-900">
            {{ teacher.displayName }}
          </span>
          <span
            v-if="teacher.priceTierPoints !== null"
            class="rounded bg-slate-100 px-1 py-0.5 text-[12px] font-bold leading-none text-slate-700"
          >
            {{ formatPriceTierIconOnly(teacher.priceTierPoints) }}
          </span>
          <template v-if="role === 'monitor'">
            <span
              v-if="isMyTeacher"
              data-testid="ownership-mine-badge"
              class="rounded bg-slate-900 px-1 py-0.5 text-[12px] font-bold leading-none text-white"
            >
              {{ t('scheduling.ownershipMine') }}
            </span>
            <span
              v-else
              data-testid="ownership-cross-badge"
              class="rounded bg-sky-50 px-1 py-0.5 text-[12px] font-bold leading-none text-sky-700"
            >
              {{ t('scheduling.ownershipOther') }}
            </span>
          </template>
          <span
            v-if="selectedStudentActive && teacher.taughtBefore"
            class="rounded bg-indigo-50 px-1 py-0.5 text-[12px] font-bold leading-none text-indigo-700"
          >
            {{ t('scheduling.taughtBeforeTag') }}
          </span>
          <span
            v-if="isSamePrice"
            class="rounded bg-emerald-50 px-1 py-0.5 text-[12px] font-bold leading-none text-emerald-700"
          >
            {{ t('scheduling.samePriceTag') }}
          </span>
          <span
            v-if="isFocused"
            class="rounded bg-indigo-600 px-1 py-0.5 text-[12px] font-bold leading-none text-white"
          >
            {{ t('scheduling.focusedTag') }}
          </span>
        </div>

        <p class="mt-1 truncate text-[12px] font-medium text-slate-600">
          {{
            weekOffset === 0
              ? t('scheduling.thisWeekLoadPrefix')
              : t('scheduling.nextWeekLoadPrefix')
          }}
          <span class="text-[12px] font-bold text-slate-900">{{ teacher.weeklyBookedCount }}</span
          >/{{ teacher.weeklyCapacity }} {{ t('scheduling.lessonUnit') }}
        </p>

        <div class="mt-1.5 flex items-center gap-1.5">
          <button
            type="button"
            :data-testid="`select-teacher-${teacher.teacherId}`"
            class="inline-flex h-7 shrink-0 items-center justify-center gap-0.5 whitespace-nowrap rounded-lg border border-indigo-200 bg-indigo-50/80 px-2.5 text-[12px] font-bold text-indigo-700 transition hover:bg-indigo-100/70 active:scale-[0.98]"
            :aria-label="`${t('scheduling.pickTeacherBtn')} ${teacher.displayName}`"
            @click="emit('select-teacher', teacher)"
          >
            <svg
              class="h-3.5 w-3.5 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <polyline points="15 14 20 9 15 4" />
              <path d="M 4 20v-7a4 4 0 0 1 4-4h12" />
            </svg>
            <span>{{ t('scheduling.pickTeacherBtn') }}</span>
          </button>
          <button
            v-if="showCalendarAction"
            type="button"
            :data-testid="`open-calendar-${teacher.teacherId}`"
            class="inline-flex h-7 shrink-0 items-center justify-center gap-0.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-[12px] font-medium text-slate-600 transition hover:bg-slate-100 active:scale-[0.98]"
            :aria-label="`${t('scheduling.viewCalendarBtn')} ${teacher.displayName}`"
            @click="emit('open-calendar', teacher)"
          >
            <span>{{ t('scheduling.viewCalendarBtn') }}</span>
          </button>
        </div>
      </div>

      <div class="flex shrink-0 items-start gap-1">
        <div class="flex w-9 shrink-0 flex-col gap-px">
          <button
            v-for="item in hourButtons"
            :key="item.hour"
            type="button"
            :data-testid="`hour-btn-${item.hour}`"
            :aria-pressed="highlightHour === item.hour"
            :class="[
              'flex h-[13px] w-full items-center justify-end rounded px-0.5 font-mono text-[11px] leading-none transition',
              highlightHour === item.hour
                ? 'bg-indigo-600 font-bold text-white'
                : 'text-slate-500 hover:bg-indigo-50 hover:text-indigo-700',
            ]"
            @click="emit('toggle-hour', item.hour)"
          >
            {{ item.label }}
          </button>
        </div>

        <div class="grid grid-cols-7 gap-px">
          <span
            v-for="cell in matrixCells"
            :key="cell.key"
            :class="['h-1.5 w-4 rounded-[1px] transition-opacity', cell.toneClass]"
          />
        </div>
      </div>
    </div>
  </article>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { AvailabilityTeacherSummary } from '../../api/scheduling';
import { getPeriodRowTimes, PERIODS, type PeriodKey } from '../../utils/availabilityBoard';
import { formatPriceTierIconOnly } from '../../utils/priceTierDisplay';

const props = defineProps<{
  teacher: AvailabilityTeacherSummary;
  dates: string[];
  periodKey: PeriodKey;
  weekOffset: 0 | 1;
  role: 'admin' | 'monitor' | 'parent';
  myMonitorProfileId: string | null;
  targetStudentTier: number | null;
  isFocused: boolean;
  highlightDay: number | null;
  highlightHour: number | null;
  selectedStudentActive: boolean;
  showCalendarAction?: boolean;
}>();

const emit = defineEmits<{
  'select-teacher': [teacher: AvailabilityTeacherSummary];
  'open-calendar': [teacher: AvailabilityTeacherSummary];
  'toggle-hour': [hour: number];
}>();

const { t } = useI18n();

const isMyTeacher = computed(
  () =>
    props.role === 'monitor' &&
    Boolean(props.myMonitorProfileId) &&
    props.teacher.monitorProfileId === props.myMonitorProfileId
);

const isSamePrice = computed(
  () =>
    props.selectedStudentActive &&
    props.targetStudentTier !== null &&
    props.teacher.priceTierPoints === props.targetStudentTier
);

const periodMeta = computed(() => getPeriodRowTimes(props.periodKey));

const hourButtons = computed(() =>
  periodMeta.value.hours.map((hour, index) => ({
    hour,
    label: periodMeta.value.hourLabels[index],
  }))
);

const matrixCells = computed(() => {
  const period = PERIODS[props.periodKey] ?? PERIODS.evening;
  const slots = period.slots;
  const hasHighlight = props.highlightDay !== null || props.highlightHour !== null;
  const bothHighlight = props.highlightDay !== null && props.highlightHour !== null;

  const daySlotSets = props.dates.map(
    (dateStr) => new Set(props.teacher.availableByDate[dateStr] ?? [])
  );

  const cells: Array<{ key: string; toneClass: string }> = [];
  for (let row = 0; row < slots.length; row += 1) {
    const slotTime = slots[row];
    const hour = period.startHour + Math.floor(row / 2);
    const matchHour = props.highlightHour === hour;
    for (let dayIdx = 0; dayIdx < 7; dayIdx += 1) {
      const free = daySlotSets[dayIdx]?.has(slotTime) ?? false;
      const matchDay = props.highlightDay === dayIdx;

      let toneClass: string;
      if (!hasHighlight) {
        toneClass = free ? 'bg-emerald-500' : 'bg-slate-200';
      } else if (bothHighlight) {
        if (matchDay && matchHour) {
          toneClass = free
            ? 'bg-emerald-600 ring-1 ring-indigo-600'
            : 'bg-slate-300 ring-1 ring-indigo-400';
        } else if (matchDay || matchHour) {
          toneClass = free ? 'bg-emerald-500 opacity-85' : 'bg-slate-300 opacity-85';
        } else {
          toneClass = free ? 'bg-emerald-500 opacity-20' : 'bg-slate-200 opacity-20';
        }
      } else if (matchDay || matchHour) {
        toneClass = free ? 'bg-emerald-500' : 'bg-slate-300';
      } else {
        toneClass = free ? 'bg-emerald-500 opacity-25' : 'bg-slate-200 opacity-25';
      }

      cells.push({
        key: `${row}-${dayIdx}`,
        toneClass,
      });
    }
  }
  return cells;
});
</script>
