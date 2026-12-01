<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div class="min-h-screen flex flex-col bg-white text-slate-900 font-sans">
    <WorkspaceTopBar
      :role="role"
      :title="title"
      :subtitle="subtitle"
      :initial="initial"
      :show-back="showBack"
      @back="emit('back')"
      @bell-click="emit('bellClick')"
    />
    <main class="flex-1 w-full max-w-2xl mx-auto px-4 py-4 pb-24">
      <slot />
    </main>
    <WorkspaceBottomNav v-if="showBottomNav" />
  </div>
</template>

<script setup lang="ts">
import type { WorkspaceRole } from '../components/ui';
import WorkspaceTopBar from '../components/workspace/WorkspaceTopBar.vue';
import WorkspaceBottomNav from '../components/workspace/WorkspaceBottomNav.vue';

withDefaults(
  defineProps<{
    role: WorkspaceRole;
    title: string;
    subtitle?: string;
    initial?: string;
    showBack?: boolean;
    showBottomNav?: boolean;
  }>(),
  {
    subtitle: '',
    initial: '',
    showBack: false,
    showBottomNav: true,
  }
);

const emit = defineEmits<{
  back: [];
  bellClick: [];
}>();
</script>
