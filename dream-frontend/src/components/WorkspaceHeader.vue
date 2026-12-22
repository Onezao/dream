<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <WorkspaceTopBar
    v-if="showHeader"
    :role="activeWorkspace"
    :title="resolvedTitle"
    :subtitle="resolvedSubtitle"
    :back-label="resolvedBackLabel"
    :initial="userInitial"
    :show-back="resolvedShowBack"
    :right-badge="resolvedRightBadge"
    :right-action="resolvedRightAction"
    :show-help="resolvedShowHelp"
    :help-has-unread="resolvedHelpUnread"
    @back="handleBack"
    @bell-click="handleBellClick"
    @help-click="handleHelpClick"
  />
  <PageHelpSheet
    v-if="showHeader"
    v-model:visible="helpSheetVisible"
    :loading="helpLoading"
    :help-result="activeHelpResult"
  />
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth';
import { usePageHeaderStore } from '../stores/pageHeader';
import { useWorkspaceStore } from '../stores/workspace';
import type { ResolvedHelpResult } from '../types/help';
import { hasHelpDocument, isHelpUnread, loadHelpDocument, markHelpRead } from '../utils/helpLoader';
import { type WorkspaceRole } from './ui';
import PageHelpSheet from './help/PageHelpSheet.vue';
import WorkspaceTopBar from './workspace/WorkspaceTopBar.vue';

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const pageHeaderStore = usePageHeaderStore();
const workspaceStore = useWorkspaceStore();

const helpSheetVisible = ref(false);
const helpLoading = ref(false);
const activeHelpResult = ref<ResolvedHelpResult | null>(null);
const helpReadTick = ref(0);

const showHeader = computed(
  () => !route.meta.public || Boolean(route.meta.titleKey)
);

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

const resolvedTitle = computed(() => pageHeaderStore.override?.title ?? bannerTitle.value);
const resolvedSubtitle = computed(() => pageHeaderStore.override?.subtitle ?? '');
const resolvedBackLabel = computed(() => pageHeaderStore.override?.backLabel ?? '');
const resolvedShowBack = computed(
  () => Boolean(route.meta.backTo) || Boolean(pageHeaderStore.override?.showBack)
);
const resolvedRightBadge = computed(() => pageHeaderStore.override?.rightBadge ?? '');
const resolvedRightAction = computed(() => pageHeaderStore.override?.rightAction ?? null);

const effectiveHelpKey = computed<string | null>(() => {
  if (pageHeaderStore.override?.helpKey !== undefined) {
    return pageHeaderStore.override.helpKey;
  }
  const metaKey = route.meta.helpKey;
  return typeof metaKey === 'string' && metaKey.trim() ? metaKey.trim() : null;
});

const resolvedShowHelp = computed(() =>
  hasHelpDocument(effectiveHelpKey.value, activeWorkspace.value)
);

const resolvedHelpUnread = computed(() => {
  // Touch tick so clicking immediately clears the unread indicator.
  void helpReadTick.value;
  return isHelpUnread(effectiveHelpKey.value, activeWorkspace.value);
});

watch(
  () => route.fullPath,
  () => {
    helpSheetVisible.value = false;
  }
);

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

const AUTH_ROUTE_PREFIXES = ['/login', '/register', '/signup', '/forgot-password'];

function isAuthRoute(path: string): boolean {
  return AUTH_ROUTE_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function handleBack(): void {
  if (pageHeaderStore.override?.onBack) {
    pageHeaderStore.override.onBack();
    return;
  }
  const historyBack: unknown = typeof window !== 'undefined' ? window.history.state?.back : undefined;
  if (typeof historyBack === 'string' && historyBack.length > 0 && !isAuthRoute(historyBack)) {
    router.back();
    return;
  }
  if (route.meta.backTo) {
    void router.push(String(route.meta.backTo));
  }
}

function handleBellClick() {
  void router.push('/notifications');
}

async function handleHelpClick() {
  const key = effectiveHelpKey.value;
  if (!key) return;
  markHelpRead(key, activeWorkspace.value);
  helpReadTick.value += 1;
  helpSheetVisible.value = true;
  helpLoading.value = true;
  try {
    activeHelpResult.value = await loadHelpDocument(
      key,
      activeWorkspace.value,
      locale.value,
      { isPermanentPrimary: authStore.isPermanentPrimary }
    );
  } finally {
    helpLoading.value = false;
  }
}
</script>
