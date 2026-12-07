<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <nav
    aria-label="Workspace Navigation"
    class="fixed bottom-0 inset-x-0 z-40 border-t border-slate-200 bg-white px-1 pb-1.5 pt-1"
  >
    <div class="mx-auto flex w-full max-w-[640px] items-stretch justify-around">
      <router-link
        v-for="item in items"
        :key="item.id"
        :to="item.to"
        :data-testid="`nav-tab-${item.id}`"
        :class="[
          'relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl py-1 min-h-[44px] transition',
          isActive(item)
            ? 'font-bold text-indigo-600'
            : 'font-medium text-slate-600 hover:bg-slate-50',
        ]"
      >
        <div class="relative inline-flex items-center justify-center">
          <t-icon :name="item.icon" size="18px" />
          <OpsRedDot
            :visible="item.hasRedDot"
            class="absolute -right-2 -top-0.5"
          />
        </div>
        <span
          :class="[
            'text-[12px] leading-tight truncate max-w-full px-1',
            isActive(item) ? 'font-bold' : 'font-medium',
          ]"
        >
          {{ t(item.labelKey) }}
        </span>
      </router-link>
    </div>
  </nav>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import { useBadgeStore } from '../../stores/badge';
import { usePageHeaderStore } from '../../stores/pageHeader';
import OpsRedDot from './OpsRedDot.vue';
import { getRoleTabItems, type WorkspaceTabConfig } from './workspaceNav';

const { t } = useI18n();
const route = useRoute();
const authStore = useAuthStore();
const badgeStore = useBadgeStore();
const pageHeaderStore = usePageHeaderStore();

const items = computed<WorkspaceTabConfig[]>(() =>
  getRoleTabItems(
    authStore.primaryRole,
    badgeStore.opsBadges,
    authStore.isPermanentPrimary
  )
);

function isActive(item: WorkspaceTabConfig): boolean {
  const activeTabOverride = pageHeaderStore.override?.activeTab;
  if (activeTabOverride) {
    return activeTabOverride === item.id;
  }
  if (route.path === item.to) {
    return true;
  }
  if (item.id === 'profile') {
    return (
      route.path.startsWith('/profile') ||
      route.path.startsWith('/account') ||
      route.path.startsWith('/admin/admins')
    );
  }
  return route.meta.activeTab === item.id;
}
</script>
