<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <span>
    <template v-for="(span, idx) in spans" :key="idx">
      <strong v-if="span.type === 'bold'" class="font-bold text-slate-900">{{ span.text }}</strong>
      <code
        v-else-if="span.type === 'code'"
        class="mx-0.5 rounded-md bg-slate-100 px-1.5 py-0.5 text-[12px] font-semibold text-indigo-700"
      >{{ span.text }}</code>
      <a
        v-else-if="span.type === 'link'"
        :href="span.href"
        target="_blank"
        rel="noopener noreferrer"
        class="font-semibold text-indigo-600 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-700"
      >{{ span.text }}</a>
      <template v-else>{{ span.text }}</template>
    </template>
  </span>
</template>

<script setup lang="ts">
import type { HelpInlineSpan } from '../../types/help';

defineProps<{
  spans: HelpInlineSpan[];
}>();
</script>
