<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div class="space-y-1.5">
    <label v-if="label" class="block px-0.5 text-[12px] font-bold text-slate-600">
      <span>{{ label }}</span>
      <span v-if="required" class="ml-0.5 text-rose-600">*</span>
    </label>

    <div
      :class="[
        'flex h-11 min-h-[44px] items-center rounded-xl border bg-slate-50/70 text-[16px] text-slate-900 outline-none transition focus-within:bg-white focus-within:ring-2',
        error
          ? 'border-rose-400 bg-rose-50/40 focus-within:border-rose-500 focus-within:ring-rose-500/15'
          : 'border-slate-200 focus-within:border-indigo-500 focus-within:ring-indigo-500/15',
        disabled ? 'opacity-60 cursor-not-allowed' : '',
      ]"
    >
      <t-input
        v-model="innerValue"
        borderless
        :type="type"
        :inputmode="inputmode"
        :placeholder="placeholder"
        :status="error ? 'error' : 'default'"
        :disabled="disabled"
        :readonly="readonly"
        :clearable="clearable"
        :maxlength="maxlength"
        :autocomplete="autocomplete"
        :name="name"
        class="!bg-transparent !px-3.5 !py-2.5 !min-h-[44px] !w-full !text-[16px] !text-slate-900"
        @blur="handleBlur"
        @focus="handleFocus"
      >
        <template v-if="$slots.prefix" #prefixIcon>
          <slot name="prefix" />
        </template>
        <template v-if="$slots.suffix" #suffix>
          <slot name="suffix" />
        </template>
      </t-input>
    </div>

    <p v-if="error" class="px-0.5 text-[12px] font-medium text-rose-600">
      {{ error }}
    </p>
    <p v-else-if="hint" class="px-0.5 text-[12px] text-slate-500">
      {{ hint }}
    </p>
  </div>
</template>

<script setup lang="ts" generic="T extends string | number = string">
import { computed } from 'vue';
import { Input as TInput } from 'tdesign-mobile-vue';

const props = withDefaults(
  defineProps<{
    modelValue: T;
    modelModifiers?: { trim?: boolean };
    label?: string;
    placeholder?: string;
    error?: string;
    hint?: string;
    type?: 'text' | 'number' | 'url' | 'tel' | 'password' | 'search';
    inputmode?: 'search' | 'text' | 'none' | 'url' | 'tel' | 'email' | 'numeric' | 'decimal';
    disabled?: boolean;
    readonly?: boolean;
    required?: boolean;
    clearable?: boolean;
    maxlength?: string | number;
    autocomplete?: string;
    name?: string;
  }>(),
  {
    modelModifiers: () => ({}),
    label: '',
    placeholder: '',
    error: '',
    hint: '',
    type: 'text',
    inputmode: undefined,
    disabled: false,
    readonly: false,
    required: false,
    clearable: false,
    maxlength: undefined,
    autocomplete: undefined,
    name: '',
  }
);

const emit = defineEmits<{
  'update:modelValue': [value: T];
  blur: [event: FocusEvent];
  focus: [event: FocusEvent];
}>();

const innerValue = computed<string | number>({
  get: () => props.modelValue,
  set: (value: string | number | undefined | null) => {
    if (value === undefined || value === null) {
      const normalized = typeof props.modelValue === 'number' ? 0 : '';
      emit('update:modelValue', normalized as T);
      return;
    }
    if (typeof props.modelValue === 'number') {
      const parsed = typeof value === 'number' ? value : Number(value);
      emit('update:modelValue', (Number.isNaN(parsed) ? 0 : parsed) as T);
      return;
    }
    emit('update:modelValue', String(value) as T);
  },
});

function handleBlur(_value: string | number, context: { e: FocusEvent }) {
  if (props.modelModifiers?.trim && typeof props.modelValue === 'string') {
    const trimmed = props.modelValue.trim();
    if (trimmed !== props.modelValue) {
      emit('update:modelValue', trimmed as T);
    }
  }
  emit('blur', context.e);
}

function handleFocus(_value: string | number, context: { e: FocusEvent }) {
  emit('focus', context.e);
}
</script>
