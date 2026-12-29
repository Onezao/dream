<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div class="min-h-screen flex flex-col bg-white text-slate-900 font-sans">
    <WorkspaceHeader />
    <div
      v-if="isTestEnv"
      data-testid="test-env-banner"
      role="status"
      class="pointer-events-none select-none border-b border-amber-300 bg-amber-50 px-4 py-1.5 text-center text-[12px] font-semibold text-amber-900"
    >
      {{ t('pwaUpdate.testEnvBanner') }}
    </div>
    <div :class="['flex-1', showBottomTabs ? 'pb-20' : '']">
      <router-view />
    </div>
    <BottomTabBar />
    <ParentBrowseLockedModal />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Toast } from 'tdesign-mobile-vue';
import { useI18n } from 'vue-i18n';
import WorkspaceHeader from './components/WorkspaceHeader.vue';
import BottomTabBar from './components/BottomTabBar.vue';
import ParentBrowseLockedModal from './components/workspace/ParentBrowseLockedModal.vue';
import { useAuthStore } from './stores/auth';
import { useBadgeStore } from './stores/badge';
import { usePageHeaderStore } from './stores/pageHeader';
import { usePriceTierStore } from './stores/priceTier';
import { UPDATE_NOTICE_KEY } from './utils/pwaLifecycle';
import { shouldShowTestEnvBanner } from './utils/pwaUiLogic';

const { t } = useI18n();
const isTestEnv = shouldShowTestEnvBanner(
  typeof APP_ENV !== 'undefined' ? APP_ENV : undefined
);
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const badgeStore = useBadgeStore();
const pageHeaderStore = usePageHeaderStore();
const priceTierStore = usePriceTierStore();

const showBottomTabs = computed(
  () =>
    authStore.isLoggedIn &&
    !route.meta.public &&
    !route.meta.backTo &&
    !pageHeaderStore.override?.hideBottomTabs
);

watch(
  () => authStore.isLoggedIn,
  (loggedIn) => {
    if (loggedIn) {
      badgeStore.initRealtimeBadges(async () => {
        await authStore.fetchDreamContext();
        const currentPath = router.currentRoute.value.path;
        if (currentPath.startsWith('/admin') && !authStore.hasAnyRole(['admin'])) {
          Toast({ message: t('errors.FORBIDDEN'), theme: 'warning' });
          void router.replace('/');
        }
      });
      void badgeStore.refresh('all');
    } else {
      badgeStore.destroyRealtimeBadges();
      priceTierStore.reset();
    }
  },
  { immediate: true }
);

watch(
  () => authStore.primaryRole,
  (role) => {
    if (role === 'teacher') {
      priceTierStore.reset();
    } else if (authStore.isLoggedIn) {
      void priceTierStore.ensureLoaded();
    }
  },
  { immediate: true }
);

function handleVisibilityChange(): void {
  if (
    typeof document !== 'undefined' &&
    document.visibilityState === 'visible' &&
    authStore.isLoggedIn &&
    authStore.dreamContextStatus === 'ready' &&
    !authStore.canBrowseParentHall
  ) {
    void authStore.fetchDreamContext();
  }
}

onMounted(() => {
  // A forced version reload lands on the role home page, so the one-shot
  // notice belongs to the shared shell rather than to the My page.
  try {
    if (globalThis.sessionStorage?.getItem(UPDATE_NOTICE_KEY)) {
      Toast({ message: t('pwaUpdate.reloadNotice'), theme: 'warning' });
      globalThis.sessionStorage.removeItem(UPDATE_NOTICE_KEY);
    }
  } catch {
    // A blocked session store must not break the app shell.
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }
});

onUnmounted(() => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleVisibilityChange);
  }
});
</script>
