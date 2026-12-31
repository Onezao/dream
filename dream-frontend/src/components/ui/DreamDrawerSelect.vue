<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div :class="variant === 'field' ? 'space-y-1.5' : 'inline-block min-w-0 max-w-full'">
    <label v-if="label && variant === 'field'" class="block px-0.5 text-[12px] font-bold text-slate-600">
      <span>{{ label }}</span>
      <span v-if="required" class="ml-0.5 text-rose-600">*</span>
    </label>

    <button
      type="button"
      data-testid="drawer-select-trigger"
      :disabled="disabled"
      :class="triggerClasses"
      @click="openDrawer"
    >
      <span class="min-w-0 truncate">{{ displayLabel }}</span>
      <t-icon
        name="chevron-down"
        :size="variant === 'field' ? '16px' : '14px'"
        class="shrink-0 opacity-75"
      />
    </button>

    <p v-if="variant === 'field' && error" class="px-0.5 text-[12px] font-medium text-rose-600">
      {{ error }}
    </p>
    <p v-else-if="variant === 'field' && hint" class="px-0.5 text-[12px] text-slate-500">
      {{ hint }}
    </p>

    <DreamBottomSheet
      v-model:visible="sheetVisible"
      :title="drawerTitle"
      :subtitle="subtitle"
      :z-index="zIndex"
      @close="resetSearch"
    >
      <div v-if="searchable" class="mb-3">
        <DreamFormInput
          v-model="searchQuery"
          :placeholder="resolvedSearchPlaceholder"
          clearable
        >
          <template #prefix>
            <t-icon name="search" size="16px" class="text-slate-500" />
          </template>
        </DreamFormInput>
      </div>

      <p v-if="searchHint" class="mb-2 px-1 text-[12px] font-medium text-slate-500">
        {{ searchHint }}
      </p>

      <div v-if="searchLoading" class="py-8 text-center text-[13px] font-medium text-slate-500">
        {{ t('common.loading') }}
      </div>

      <div v-else-if="filteredOptions.length > 0" class="space-y-1.5">
        <button
          v-for="option in filteredOptions"
          :key="option.value"
          type="button"
          :disabled="option.disabled"
          :data-testid="`drawer-select-option-${option.value}`"
          :class="[
            'flex w-full min-h-[44px] items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition',
            option.disabled
              ? 'opacity-50 cursor-not-allowed text-slate-500'
              : option.value === modelValue
                ? 'bg-indigo-50/80 text-indigo-700 font-semibold'
                : 'text-slate-800 hover:bg-slate-50 font-medium',
          ]"
          @click="!option.disabled && selectOption(option.value)"
        >
          <div class="min-w-0">
            <div class="truncate text-[14px]">{{ option.label }}</div>
            <div v-if="option.description" class="truncate text-[12px] text-slate-600">
              {{ option.description }}
            </div>
          </div>
          <t-icon
            v-if="option.value === modelValue"
            name="check"
            size="18px"
            class="shrink-0 text-indigo-600"
          />
        </button>
      </div>

      <div v-else-if="!remoteSearch || !searchHint" class="py-8 text-center text-[13px] font-medium text-slate-600">
        {{ emptyLabel }}
      </div>

      <template v-if="allowReset" #footer>
        <DreamButton variant="secondary" block @click="handleReset">
          {{ resolvedResetLabel }}
        </DreamButton>
      </template>
    </DreamBottomSheet>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import DreamBottomSheet from './DreamBottomSheet.vue';
import DreamButton from './DreamButton.vue';
import DreamFormInput from './DreamFormInput.vue';
import type { DreamSelectOption } from './uiTokens';

const props = withDefaults(
  defineProps<{
    modelValue: string;
    options: DreamSelectOption[];
    placeholder?: string;
    title?: string;
    subtitle?: string;
    label?: string;
    variant?: 'pill' | 'field';
    searchable?: boolean;
    searchPlaceholder?: string;
    allowReset?: boolean;
    resetLabel?: string;
    emptyText?: string;
    disabled?: boolean;
    active?: boolean;
    required?: boolean;
    error?: string;
    hint?: string;
    zIndex?: number;
    remoteSearch?: boolean;
    searchHint?: string;
    searchLoading?: boolean;
    selectedLabelFallback?: string;
  }>(),
  {
    placeholder: '',
    title: '',
    subtitle: '',
    label: '',
    variant: 'pill',
    searchable: false,
    searchPlaceholder: '',
    allowReset: false,
    resetLabel: '',
    emptyText: '',
    disabled: false,
    active: false,
    required: false,
    error: '',
    hint: '',
    zIndex: 2600,
    remoteSearch: false,
    searchHint: '',
    searchLoading: false,
    selectedLabelFallback: '',
  }
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  change: [value: string];
  reset: [];
  search: [query: string];
}>();

const { t } = useI18n();

const sheetVisible = ref(false);
const searchQuery = ref('');

const selectedOption = computed(() =>
  props.options.find((opt) => opt.value === props.modelValue)
);

const displayLabel = computed(
  () =>
    selectedOption.value?.label ||
    props.selectedLabelFallback ||
    props.placeholder ||
    props.label ||
    ''
);

const drawerTitle = computed(() => props.title || props.label || props.placeholder);

const isHighlighted = computed(() => props.active || (props.variant === 'pill' && Boolean(props.modelValue)));

const triggerClasses = computed(() => {
  const disabledCls = props.disabled ? 'opacity-50 cursor-not-allowed' : '';
  if (props.variant === 'field') {
    const stateCls = props.error
      ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:bg-white focus:ring-2 focus:ring-rose-500/15'
      : 'border-slate-200 bg-slate-50/70 hover:bg-white focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15';
    return [
      'flex h-11 min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border px-3.5 text-left text-[16px] text-slate-900 outline-none transition',
      stateCls,
      disabledCls,
    ];
  }
  const pillState = isHighlighted.value
    ? 'border-indigo-500 bg-indigo-50/50 text-indigo-700'
    : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700';
  return [
    'inline-flex min-h-[36px] min-w-0 max-w-full shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-[12px] font-medium transition',
    pillState,
    disabledCls,
  ];
});

const filteredOptions = computed(() => {
  if (props.remoteSearch) return props.options;
  const query = searchQuery.value.trim().toLowerCase();
  if (!query) return props.options;
  return props.options.filter(
    (opt) =>
      opt.label.toLowerCase().includes(query) ||
      (opt.description && opt.description.toLowerCase().includes(query))
  );
});

const resolvedSearchPlaceholder = computed(
  () => props.searchPlaceholder || t('ui.searchPlaceholder')
);

const resolvedResetLabel = computed(
  () => props.resetLabel || t('ui.resetSelection')
);

const emptyLabel = computed(
  () => props.emptyText || t('ui.noMatchingOptions')
);

watch(searchQuery, (val) => {
  emit('search', val);
});

function syncEmptySearchAndNotify() {
  const wasEmpty = searchQuery.value === '';
  searchQuery.value = '';
  if (wasEmpty) {
    emit('search', '');
  }
}

function openDrawer() {
  if (props.disabled) return;
  syncEmptySearchAndNotify();
  sheetVisible.value = true;
}

function resetSearch() {
  syncEmptySearchAndNotify();
}

function selectOption(value: string) {
  emit('update:modelValue', value);
  emit('change', value);
  sheetVisible.value = false;
  resetSearch();
}

function handleReset() {
  emit('update:modelValue', '');
  emit('change', '');
  emit('reset');
  sheetVisible.value = false;
  resetSearch();
}
</script>
