<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <DreamRoleBanner
    :role="role"
    :title="title"
    :subtitle="subtitle"
    :initial="initial"
    :show-back="showBack"
    :show-bell="false"
    @back="emit('back')"
  >
    <template #right>
      <span
        data-testid="workspace-role-badge"
        class="hidden sm:inline-flex items-center rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold text-white ring-1 ring-white/25"
      >
        {{ roleBadgeLabel }}
      </span>
      <NotificationBell
        v-if="!showBack"
        :unread-count="badgeStore.unreadCount"
        :urgent="hasUrgentBell"
        @click="emit('bellClick')"
      />
    </template>
  </DreamRoleBanner>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { DreamRoleBanner, type WorkspaceRole } from '../ui';
import { useAuthStore } from '../../stores/auth';
import { useBadgeStore } from '../../stores/badge';
import NotificationBell from './NotificationBell.vue';

const props = withDefaults(
  defineProps<{
    role: WorkspaceRole;
    title: string;
    subtitle?: string;
    initial?: string;
    showBack?: boolean;
  }>(),
  {
    subtitle: '',
    initial: '',
    showBack: false,
  }
);

const emit = defineEmits<{
  back: [];
  bellClick: [];
}>();

const { t } = useI18n();
const authStore = useAuthStore();
const badgeStore = useBadgeStore();

const roleBadgeLabel = computed(() => {
  if (props.role === 'admin' && authStore.isPermanentPrimary) {
    return t('workspace.permanentMasterBadge');
  }
  return t(`workspace.${props.role}`);
});

const hasUrgentBell = computed(() =>
  Boolean(badgeStore.parentUrgentCard && badgeStore.parentUrgentCard.severity === 'urgent')
);
</script>
