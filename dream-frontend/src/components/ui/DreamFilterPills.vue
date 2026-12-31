<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div
    :class="
      wrap
        ? 'flex flex-wrap items-center gap-1.5 py-0.5'
        : 'flex items-center gap-1.5 overflow-x-auto py-0.5'
    "
    role="tablist"
  >
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      role="tab"
      :aria-selected="modelValue === option.value"
      :disabled="option.disabled"
      :aria-disabled="option.disabled"
      :class="getFilterPillClasses(modelValue === option.value, size, option.disabled)"
      @click="!option.disabled && emit('update:modelValue', option.value)"
    >
      {{ option.label }}
    </button>
  </div>
</template>

<script setup lang="ts">
import {
  getFilterPillClasses,
  type DreamFilterOption,
  type DreamFilterSize,
} from './uiTokens';

withDefaults(
  defineProps<{
    modelValue: string;
    options: DreamFilterOption[];
    size?: DreamFilterSize;
    wrap?: boolean;
  }>(),
  {
    size: 'md',
    wrap: false,
  }
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();
</script>
