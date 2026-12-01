<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <WorkspaceTopBar
    v-if="!route.meta.public"
    :role="activeWorkspace"
    :title="bannerTitle"
    :initial="userInitial"
    :show-back="Boolean(route.meta.backTo)"
    @back="handleBack"
    @bell-click="handleBellClick"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { Toast } from 'tdesign-mobile-vue';
import { useAuthStore } from '../stores/auth';
import { useWorkspaceStore } from '../stores/workspace';
import { type WorkspaceRole } from './ui';
import WorkspaceTopBar from './workspace/WorkspaceTopBar.vue';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const workspaceStore = useWorkspaceStore();

const activeWorkspace = computed<WorkspaceRole>(() => {
  const candidate = authStore.dreamContext
    ? authStore.primaryRole
    : workspaceStore.currentWorkspace;
  if (
    candidate === 'admin' ||
    candidate === 'monitor' ||
    candidate === 'teacher' ||
    candidate === 'parent'
  ) {
    return candidate;
  }
  return 'parent';
});

const workspaceBrandTitle = computed(() => {
  switch (activeWorkspace.value) {
    case 'admin':
      return t('workspace.admin');
    case 'monitor':
      return t('workspace.monitor');
    case 'teacher':
      return t('workspace.teacher');
    default:
      return t('workspace.parent');
  }
});

const bannerTitle = computed(() => {
  if (route.meta.titleKey) {
    return t(String(route.meta.titleKey));
  }
  return workspaceBrandTitle.value;
});

const userInitial = computed(() => {
  const raw =
    authStore.userInfo?.nickname ||
    authStore.userInfo?.username ||
    authStore.dreamContext?.adminAccount?.displayName ||
    authStore.dreamContext?.monitorProfile?.displayName ||
    authStore.dreamContext?.teacherProfile?.displayName ||
    '';
  return raw.trim().slice(0, 1).toUpperCase();
});

function handleBack() {
  if (route.meta.backTo) {
    void router.push(String(route.meta.backTo));
  }
}

function handleBellClick() {
  Toast({ message: t('home.comingSoon') });
}
</script>
