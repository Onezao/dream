<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <article :class="[cardClasses, padding]">
    <slot />
  </article>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { getCardClasses, type DreamCardVariant } from './uiTokens';

const props = withDefaults(
  defineProps<{
    variant?: DreamCardVariant;
    padding?: string;
  }>(),
  {
    variant: 'neutral',
    padding: 'p-4',
  }
);

const cardClasses = computed(() => getCardClasses(props.variant));
</script>
