<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <DreamRoleBanner
    :role="role"
    :title="title"
    :subtitle="subtitle"
    :back-label="backLabel"
    :initial="initial"
    :show-back="showBack"
    :show-bell="false"
    @back="emit('back')"
  >
    <template #right>
      <button
        v-if="rightAction"
        type="button"
        data-testid="topbar-right-action"
        class="relative flex h-8 shrink-0 items-center gap-1 rounded-lg bg-white/10 px-2 text-[12px] font-semibold text-white/90 transition hover:bg-white/15 hover:text-white"
        @click="rightAction.onClick()"
      >
        <t-icon v-if="rightAction.icon" :name="rightAction.icon" size="15px" />
        <span>{{ rightAction.label }}</span>
      </button>
      <span
        v-if="rightBadge"
        data-testid="topbar-right-badge"
        class="relative shrink-0 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-bold text-emerald-200 ring-1 ring-inset ring-emerald-400/30"
      >
        {{ rightBadge }}
      </span>
      <NotificationBell
        v-if="!showBack && !rightAction && !rightBadge"
        :unread-count="badgeStore.unreadCount"
        :urgent="hasUrgentBell"
        @click="emit('bellClick')"
      />
    </template>
  </DreamRoleBanner>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { DreamRoleBanner, type WorkspaceRole } from '../ui';
import { useBadgeStore } from '../../stores/badge';
import type { PageHeaderRightAction } from '../../stores/pageHeader';
import NotificationBell from './NotificationBell.vue';

const props = withDefaults(
  defineProps<{
    role: WorkspaceRole;
    title: string;
    subtitle?: string;
    backLabel?: string;
    initial?: string;
    showBack?: boolean;
    rightBadge?: string;
    rightAction?: PageHeaderRightAction | null;
  }>(),
  {
    subtitle: '',
    backLabel: '',
    initial: '',
    showBack: false,
    rightBadge: '',
    rightAction: null,
  }
);

const emit = defineEmits<{
  back: [];
  bellClick: [];
}>();

const badgeStore = useBadgeStore();

const hasUrgentBell = computed(() =>
  Boolean(badgeStore.parentUrgentCard && badgeStore.parentUrgentCard.severity === 'urgent')
);
</script>
