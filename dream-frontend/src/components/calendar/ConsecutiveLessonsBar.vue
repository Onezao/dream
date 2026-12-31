<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

export interface ConsecutiveLessonItem {
  id: string;
  startHm: string;
  endHm: string;
  statusLabel?: string;
  isSelected?: boolean;
}

const props = defineProps<{
  items: ConsecutiveLessonItem[];
  modelValue: string[];
  anchorId?: string;
  compact?: boolean;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'update:modelValue': [ids: string[]];
}>();

const { t } = useI18n();

const anchorItem = computed<ConsecutiveLessonItem | undefined>(() => {
  if (props.anchorId) {
    const matched = props.items.find((item) => item.id === props.anchorId);
    if (matched) return matched;
  }
  return props.items[0];
});

const fullRangeLabel = computed(() => {
  if (props.items.length === 0) return '';
  const first = props.items[0];
  const last = props.items[props.items.length - 1];
  return `${first.startHm}–${last.endHm}`;
});

const isOnlySingleSelected = computed(() => props.modelValue.length === 1);
const isAllTwoSelected = computed(
  () => props.items.length === 2 && props.modelValue.length === 2
);

function selectOnlyCurrent(): void {
  if (props.disabled) return;
  const anchor = anchorItem.value;
  if (!anchor) return;
  emit('update:modelValue', [anchor.id]);
}

function selectAllTwo(): void {
  if (props.disabled || props.items.length < 2) return;
  emit('update:modelValue', [props.items[0].id, props.items[1].id]);
}

function selectCount(count: number): void {
  if (props.disabled) return;
  if (count <= 1) {
    selectOnlyCurrent();
    return;
  }
  const next = props.items.slice(0, count).map((item) => item.id);
  if (next.length > 0) {
    emit('update:modelValue', next);
  }
}

function toggleItem(id: string): void {
  if (props.disabled) return;
  const exists = props.modelValue.includes(id);
  if (exists) {
    if (props.modelValue.length <= 1) return;
    emit(
      'update:modelValue',
      props.modelValue.filter((itemId) => itemId !== id)
    );
    return;
  }
  const nextSet = new Set([...props.modelValue, id]);
  const ordered = props.items
    .map((item) => item.id)
    .filter((itemId) => nextSet.has(itemId));
  emit('update:modelValue', ordered);
}
</script>

<template>
  <!-- 2 consecutive lessons: single-line compact pill toggle (height <= 40px) -->
  <div
    v-if="items.length === 2"
    data-testid="consecutive-lessons-bar"
    :class="[
      'flex items-center gap-1.5 overflow-x-auto rounded-lg border border-slate-200 bg-slate-50/90 px-2',
      compact ? 'h-9' : 'h-10',
    ]"
  >
    <span class="shrink-0 text-[11px] font-bold text-slate-600">
      {{ t('m3b.drawer.consecutiveTwoLabel') }}
    </span>
    <button
      type="button"
      data-testid="consecutive-pill-single"
      :disabled="disabled"
      :class="[
        'h-7 shrink-0 rounded-full px-2.5 text-[11px] font-bold transition disabled:opacity-50',
        isOnlySingleSelected
          ? 'bg-slate-900 text-white'
          : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100',
      ]"
      @click="selectOnlyCurrent"
    >
      {{ t('m3b.drawer.consecutiveOnlyCurrent', { time: anchorItem?.startHm ?? '' }) }}
    </button>
    <button
      type="button"
      data-testid="consecutive-pill-both"
      :disabled="disabled"
      :class="[
        'h-7 shrink-0 rounded-full px-2.5 text-[11px] font-bold transition disabled:opacity-50',
        isAllTwoSelected
          ? 'bg-slate-900 text-white'
          : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100',
      ]"
      @click="selectAllTwo"
    >
      {{ t('m3b.drawer.consecutiveSelectTwo', { range: fullRangeLabel }) }}
    </button>
  </div>

  <!-- 3+ consecutive lessons: quick pills + compact checkbox row -->
  <div
    v-else-if="items.length >= 3"
    data-testid="consecutive-lessons-bar"
    :class="[
      'space-y-1.5 rounded-xl border border-slate-200 bg-slate-50/80',
      compact ? 'p-2' : 'p-2.5',
    ]"
  >
    <div class="flex flex-wrap items-center justify-between gap-1.5">
      <span class="text-[11px] font-bold text-slate-700">
        {{
          t('dispatch.sheet.consecutiveLabel', {
            selected: modelValue.length,
            total: items.length,
          })
        }}
      </span>
      <div class="flex flex-wrap gap-1">
        <button
          v-for="idx in items.length"
          :key="`consec-quick-${idx}`"
          type="button"
          :disabled="disabled"
          :class="[
            'h-6 rounded-full px-2 text-[11px] font-bold transition disabled:opacity-50',
            modelValue.length === idx
              ? 'bg-slate-900 text-white'
              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100',
          ]"
          @click="selectCount(idx)"
        >
          {{
            idx === 1
              ? t('dispatch.sheet.consecutiveSingle')
              : t('dispatch.sheet.consecutiveN', { n: idx })
          }}
        </button>
      </div>
    </div>
    <div class="flex flex-wrap gap-1.5">
      <label
        v-for="item in items"
        :key="`consec-check-${item.id}`"
        class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px]"
      >
        <input
          type="checkbox"
          :checked="modelValue.includes(item.id)"
          :disabled="disabled"
          class="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
          @change="toggleItem(item.id)"
        />
        <span class="font-mono font-semibold text-slate-800">
          {{ item.startHm }}–{{ item.endHm }}
        </span>
        <span v-if="item.statusLabel" class="text-[10px] font-medium text-slate-500">
          {{ item.statusLabel }}
        </span>
      </label>
    </div>
  </div>
</template>
