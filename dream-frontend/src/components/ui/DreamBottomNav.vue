<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <nav
    aria-label="Bottom Navigation"
    class="fixed bottom-0 inset-x-0 z-40 border-t border-slate-200 bg-white px-1 pb-1.5 pt-1"
  >
    <div class="mx-auto flex w-full max-w-[640px] items-stretch justify-around">
      <router-link
        v-for="item in items"
        :key="item.id"
        :to="item.to"
        :class="[
          'flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl py-1 min-h-[44px] transition',
          item.active ? 'font-bold text-indigo-600' : 'font-medium text-slate-600 hover:bg-slate-50',
        ]"
      >
        <t-icon :name="item.icon" size="18px" />
        <span
          :class="[
            'text-[12px] leading-tight truncate max-w-full px-1',
            item.active ? 'font-bold' : 'font-medium',
          ]"
        >
          {{ item.label }}
        </span>
      </router-link>
    </div>
  </nav>
</template>

<script setup lang="ts">
import { Icon as TIcon } from 'tdesign-mobile-vue';
import type { DreamNavItem } from './uiTokens';

defineProps<{
  items: DreamNavItem[];
}>();
</script>
