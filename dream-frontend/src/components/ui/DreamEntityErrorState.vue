<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div class="mx-auto flex w-full max-w-md items-center justify-center px-4 py-12">
    <div
      data-testid="entity-error-state"
      class="w-full rounded-2xl border border-slate-200 bg-white px-6 py-8 text-center"
    >
      <div
        class="mx-auto flex h-12 w-12 items-center justify-center rounded-full"
        :class="iconBgClass"
      >
        <t-icon :name="iconName" size="24px" :class="iconColorClass" />
      </div>
      <h2 class="mt-4 text-[16px] font-bold text-slate-900">
        {{ resolvedTitle }}
      </h2>
      <p class="mt-2 text-[13px] leading-relaxed text-slate-600">
        {{ resolvedDescription }}
      </p>
      <div class="mt-6">
        <DreamButton
          data-testid="entity-error-back-btn"
          variant="primary"
          block
          @click="emit('back')"
        >
          {{ resolvedBackLabel }}
        </DreamButton>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import DreamButton from './DreamButton.vue';

export type DreamEntityErrorKind = 'not_found' | 'forbidden' | 'error';

const props = defineProps<{
  kind: DreamEntityErrorKind;
  title?: string;
  description?: string;
  backLabel?: string;
}>();

const emit = defineEmits<{
  back: [];
}>();

const { t } = useI18n();

const iconName = computed(() => {
  if (props.kind === 'forbidden') return 'lock-on';
  if (props.kind === 'not_found') return 'file-search';
  return 'error-circle';
});

const iconBgClass = computed(() => {
  if (props.kind === 'forbidden') return 'bg-amber-50';
  if (props.kind === 'not_found') return 'bg-slate-100';
  return 'bg-rose-50';
});

const iconColorClass = computed(() => {
  if (props.kind === 'forbidden') return 'text-amber-600';
  if (props.kind === 'not_found') return 'text-slate-600';
  return 'text-rose-600';
});

const resolvedTitle = computed(() => {
  if (props.title) return props.title;
  if (props.kind === 'forbidden') return t('entityError.forbiddenTitle');
  if (props.kind === 'not_found') return t('entityError.notFoundTitle');
  return t('entityError.errorTitle');
});

const resolvedDescription = computed(() => {
  if (props.description) return props.description;
  if (props.kind === 'forbidden') return t('entityError.forbiddenDesc');
  if (props.kind === 'not_found') return t('entityError.notFoundDesc');
  return t('entityError.errorDesc');
});

const resolvedBackLabel = computed(() => props.backLabel || t('entityError.backToList'));
</script>
