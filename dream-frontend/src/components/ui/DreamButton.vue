<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <button
    :type="type"
    :disabled="isDisabled"
    :class="[buttonClasses, block ? 'w-full' : '', loading ? 'opacity-80 cursor-wait' : '']"
    @click="handleClick"
  >
    <t-loading v-if="loading" size="16px" inherit-color />
    <slot />
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Loading as TLoading } from 'tdesign-mobile-vue';
import { getButtonClasses, type DreamButtonTone, type DreamButtonVariant } from './uiTokens';

const props = withDefaults(
  defineProps<{
    variant?: DreamButtonVariant;
    tone?: DreamButtonTone;
    type?: 'button' | 'submit' | 'reset';
    disabled?: boolean;
    loading?: boolean;
    block?: boolean;
  }>(),
  {
    variant: 'primary',
    tone: 'neutral',
    type: 'button',
    disabled: false,
    loading: false,
    block: false,
  }
);

const emit = defineEmits<{
  click: [event: MouseEvent];
}>();

const isDisabled = computed(() => props.disabled || props.loading);
const buttonClasses = computed(() => getButtonClasses(props.variant, props.tone));

function handleClick(event: MouseEvent) {
  if (isDisabled.value) return;
  emit('click', event);
}
</script>
