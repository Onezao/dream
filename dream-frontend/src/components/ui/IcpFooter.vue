<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <footer v-if="icpNumber || psbNumber" class="mt-auto pt-6 pb-[env(safe-area-inset-bottom)] text-center max-w-md w-full mx-auto">
    <div class="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
      <a
        v-if="icpNumber"
        href="https://beian.miit.gov.cn/"
        target="_blank"
        rel="noopener noreferrer"
        class="inline-flex items-center justify-center text-[12px] font-medium text-slate-500 hover:text-indigo-600 hover:underline transition-colors"
      >
        {{ icpNumber }}
      </a>
      <a
        v-if="psbNumber"
        :href="psbHref"
        target="_blank"
        rel="noopener noreferrer"
        class="inline-flex items-center justify-center text-[12px] font-medium text-slate-500 hover:text-indigo-600 hover:underline transition-colors"
      >
        {{ psbNumber }}
      </a>
    </div>
  </footer>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const icpNumber = computed(() => String(import.meta.env.VITE_ICP_NUMBER ?? '').trim());
const psbNumber = computed(() => String(import.meta.env.VITE_PSB_ICP_NUMBER ?? '').trim());
const psbHref = computed(() => {
  const digits = psbNumber.value.replace(/\D/g, '');
  return digits
    ? `https://beian.mps.gov.cn/#/query/webSearch?code=${digits}`
    : 'https://beian.mps.gov.cn/#/query/webSearch';
});
</script>
