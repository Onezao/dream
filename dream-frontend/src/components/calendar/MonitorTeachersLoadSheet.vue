<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <DreamBottomSheet
    :visible="visible"
    :title="t('calendar.teachersLoad.drawerTitle')"
    :subtitle="t('calendar.teachersLoad.drawerSubtitle', { weekStart })"
    :error-message="errorMessage"
    @update:visible="emit('update:visible', $event)"
  >
    <div v-if="loading" class="py-6 text-center text-[13px] text-slate-500">
      {{ t('calendar.teachersLoad.loading') }}
    </div>
    <div
      v-else-if="items.length === 0"
      class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-6 text-center text-[13px] text-slate-500"
    >
      {{ t('calendar.teachersLoad.empty') }}
    </div>
    <div v-else class="max-h-[60vh] space-y-2 overflow-y-auto pr-0.5">
      <button
        v-for="teacher in items"
        :key="teacher.teacherId"
        type="button"
        :data-testid="`teacher-load-row-${teacher.teacherId}`"
        :class="[
          'w-full rounded-xl border px-3 py-2.5 text-left transition',
          teacher.teacherId === currentTeacherId
            ? 'border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500'
            : 'border-slate-200 bg-white hover:border-indigo-300',
        ]"
        @click="selectTeacher(teacher.teacherId)"
      >
        <div class="flex items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-1.5">
            <span class="truncate text-[13px] font-bold text-slate-900">
              {{ teacher.displayName }}
            </span>
            <span
              v-if="teacher.priceTierPoints !== null"
              class="shrink-0 rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-800"
            >
              {{ formatPriceTierIconOnly(teacher.priceTierPoints) }}
            </span>
            <span
              v-if="teacher.resignationDate"
              class="shrink-0 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700"
            >
              {{ t('calendar.teachersLoad.resigningTag', { date: teacher.resignationDate }) }}
            </span>
          </div>
          <span class="shrink-0 text-[11px] font-semibold text-slate-600">
            {{
              t('calendar.teachersLoad.rowLoadLabel', {
                booked: teacher.weeklyBookedCount,
                capacity: teacher.weeklyCapacity,
              })
            }}
          </span>
        </div>
        <div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
          <div
            :class="[
              'h-full rounded-full transition-all',
              loadBarClass(teacher.weeklyBookedCount, teacher.weeklyCapacity),
            ]"
            :style="{ width: `${loadPercent(teacher.weeklyBookedCount, teacher.weeklyCapacity)}%` }"
          />
        </div>
      </button>
    </div>
  </DreamBottomSheet>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { DreamBottomSheet } from '../ui';
import type { MonitorTeacherWeeklyLoadItem } from '../../api/calendar';
import { formatPriceTierIconOnly } from '../../utils/priceTierDisplay';

defineProps<{
  visible: boolean;
  weekStart: string;
  currentTeacherId: string;
  items: MonitorTeacherWeeklyLoadItem[];
  loading: boolean;
  errorMessage?: string;
}>();

const emit = defineEmits<{
  'update:visible': [value: boolean];
  select: [teacherId: string];
}>();

const { t } = useI18n();

function loadPercent(booked: number, capacity: number): number {
  if (capacity <= 0) return booked > 0 ? 100 : 0;
  return Math.min(100, Math.round((booked / capacity) * 100));
}

function loadBarClass(booked: number, capacity: number): string {
  const pct = loadPercent(booked, capacity);
  if (pct >= 100) return 'bg-rose-500';
  if (pct >= 85) return 'bg-amber-500';
  return 'bg-indigo-600';
}

function selectTeacher(teacherId: string): void {
  emit('select', teacherId);
  emit('update:visible', false);
}
</script>
