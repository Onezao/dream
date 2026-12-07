<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <WorkspaceBottomNav
    v-if="
      authStore.isLoggedIn &&
      !route.meta.public &&
      !route.meta.backTo &&
      !pageHeaderStore.override?.hideBottomTabs
    "
  />
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { useAuthStore } from '../stores/auth';
import { usePageHeaderStore } from '../stores/pageHeader';
import WorkspaceBottomNav from './workspace/WorkspaceBottomNav.vue';

const route = useRoute();
const authStore = useAuthStore();
const pageHeaderStore = usePageHeaderStore();
</script>
