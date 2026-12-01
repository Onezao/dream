<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <WorkspaceBottomNav
    v-if="authStore.isLoggedIn && !route.meta.public && !route.meta.backTo"
  />
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { useAuthStore } from '../stores/auth';
import WorkspaceBottomNav from './workspace/WorkspaceBottomNav.vue';

const route = useRoute();
const authStore = useAuthStore();
</script>
