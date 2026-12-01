<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <button
    type="button"
    data-testid="notification-bell"
    :class="[
      'relative grid h-9 w-9 min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-full text-white transition cursor-pointer',
      urgent
        ? 'bg-rose-500/30 ring-2 ring-rose-300 hover:bg-rose-500/40'
        : 'bg-white/15 ring-1 ring-white/20 hover:bg-white/25',
    ]"
    :aria-label="t('common.notifications')"
    @click="emit('click')"
  >
    <t-icon name="notification" size="18px" />
    <span
      v-if="badgeText"
      data-testid="notification-bell-count"
      :class="[
        'absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-red-500 px-1 text-[11px] font-bold leading-none text-white ring-2',
        urgent ? 'ring-rose-200' : 'ring-white/60',
      ]"
    >
      {{ badgeText }}
    </span>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { formatBellCount } from './workspaceNav';

const props = withDefaults(
  defineProps<{
    unreadCount?: number;
    urgent?: boolean;
  }>(),
  {
    unreadCount: 0,
    urgent: false,
  }
);

const emit = defineEmits<{
  click: [];
}>();

const { t } = useI18n();
const badgeText = computed(() => formatBellCount(props.unreadCount));
</script>
