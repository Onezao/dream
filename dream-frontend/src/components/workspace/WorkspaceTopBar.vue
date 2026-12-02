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
import { DreamRoleBanner, type WorkspaceRole } from '../ui';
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

const badgeStore = useBadgeStore();

const hasUrgentBell = computed(() =>
  Boolean(badgeStore.parentUrgentCard && badgeStore.parentUrgentCard.severity === 'urgent')
);
</script>
