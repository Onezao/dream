<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <span
    v-if="visible"
    data-testid="ops-red-dot"
    aria-hidden="true"
    class="inline-block w-[7px] h-[7px] rounded-full bg-red-500 shrink-0"
  />
</template>

<script setup lang="ts">
defineProps<{
  visible: boolean;
}>();
</script>
