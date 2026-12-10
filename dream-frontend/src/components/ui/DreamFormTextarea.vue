<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div class="space-y-1.5">
    <label v-if="label" class="block px-0.5 text-[12px] font-bold text-slate-600">
      <span>{{ label }}</span>
    </label>

    <div
      :class="[
        'rounded-xl border bg-slate-50/70 text-[16px] text-slate-900 transition focus-within:bg-white focus-within:ring-2',
        error
          ? 'border-rose-400 bg-rose-50/40 focus-within:border-rose-500 focus-within:ring-rose-500/15'
          : 'border-slate-200 focus-within:border-indigo-500 focus-within:ring-indigo-500/15',
        readonly ? 'opacity-60' : '',
      ]"
    >
      <textarea
        :value="modelValue"
        :rows="rows"
        :maxlength="maxlength"
        :readonly="readonly"
        :placeholder="placeholder"
        class="block w-full resize-y bg-transparent px-3.5 py-2.5 text-[16px] leading-relaxed text-slate-900 outline-none placeholder:text-slate-500"
        @input="handleInput"
      />
    </div>

    <div class="flex items-start justify-between gap-2 px-0.5">
      <p v-if="error" class="text-[12px] font-medium text-rose-600">
        {{ error }}
      </p>
      <p v-else-if="hint" class="text-[12px] text-slate-500">
        {{ hint }}
      </p>
      <span
        v-if="showCount"
        class="ml-auto shrink-0 text-[11px] font-medium text-slate-500"
      >
        {{ modelValue.length }} / {{ maxlength }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    modelValue: string;
    label?: string;
    placeholder?: string;
    hint?: string;
    error?: string;
    maxlength?: number;
    readonly?: boolean;
    rows?: number;
    showCount?: boolean;
  }>(),
  {
    label: '',
    placeholder: '',
    hint: '',
    error: '',
    maxlength: 3000,
    readonly: false,
    rows: 3,
    showCount: true,
  }
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

function handleInput(event: Event): void {
  const target = event.target as HTMLTextAreaElement | null;
  emit('update:modelValue', target?.value ?? '');
}
</script>
