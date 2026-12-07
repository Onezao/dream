<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <header
    :class="[
      'sticky top-0 z-30 flex h-14 sm:h-16 shrink-0 items-center overflow-hidden bg-gradient-to-br px-4 text-white',
      gradientClasses,
    ]"
  >
    <!-- Role-specific decorative SVG pattern (declarative inline SVG) -->
    <svg
      v-if="role === 'parent'"
      class="pointer-events-none absolute inset-0 h-full w-full"
      viewBox="0 0 390 80"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M -20 64 C50 30 110 82 190 48 S300 18 410 44"
        stroke="white"
        stroke-opacity=".10"
        stroke-width="18"
        stroke-linecap="round"
      />
      <circle cx="320" cy="20" r="34" fill="white" fill-opacity=".05" />
    </svg>
    <svg
      v-else-if="role === 'teacher'"
      class="pointer-events-none absolute inset-0 h-full w-full"
      viewBox="0 0 390 80"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="325" cy="20" r="40" fill="white" fill-opacity=".06" />
      <circle cx="325" cy="20" r="22" fill="white" fill-opacity=".04" />
      <path
        d="M 28 22 L96 22 M 28 38 L72 38"
        stroke="white"
        stroke-opacity=".10"
        stroke-width="6"
        stroke-linecap="round"
      />
    </svg>
    <svg
      v-else-if="role === 'monitor'"
      class="pointer-events-none absolute inset-0 h-full w-full"
      viewBox="0 0 390 80"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      aria-hidden="true"
    >
      <path d="M 0 20 H390 M 0 40 H390 M 0 60 H390" stroke="white" stroke-opacity=".06" />
      <path
        d="M 65 0 V80 M 130 0 V80 M 195 0 V80 M 260 0 V80 M 325 0 V80"
        stroke="white"
        stroke-opacity=".04"
      />
      <circle cx="330" cy="20" r="34" fill="white" fill-opacity=".05" />
    </svg>
    <svg
      v-else
      class="pointer-events-none absolute inset-0 h-full w-full"
      viewBox="0 0 390 80"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="325" cy="18" r="38" stroke="white" stroke-opacity=".08" />
      <circle cx="325" cy="18" r="24" stroke="white" stroke-opacity=".06" />
      <path
        d="M 0 68 C60 40 120 82 190 52 S300 20 390 48"
        stroke="white"
        stroke-opacity=".07"
        stroke-width="16"
        stroke-linecap="round"
      />
    </svg>

    <div class="relative flex w-full items-center justify-between gap-2">
      <div class="flex min-w-0 items-center gap-2.5">
        <button
          v-if="showBack"
          type="button"
          data-testid="banner-back"
          class="inline-flex h-8 min-h-[44px] shrink-0 items-center gap-1 rounded-lg px-2 -ml-2 text-[13px] font-semibold text-white/90 transition hover:bg-white/10 active:bg-white/15"
          @click="emit('back')"
        >
          <t-icon name="chevron-left" size="18px" />
          <span>{{ backLabel || t('common.back') }}</span>
        </button>
        <span
          v-else
          class="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-white/20 text-[14px] font-bold ring-1 ring-white/30"
        >
          {{ resolvedInitial }}
        </span>

        <div class="min-w-0">
          <h1 class="truncate text-[18px] font-bold tracking-tight">{{ title }}</h1>
          <p v-if="subtitle" class="truncate text-[12px] text-white/75">{{ subtitle }}</p>
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <slot name="right" />

        <button
          v-if="showBell"
          type="button"
          data-testid="banner-bell"
          :disabled="!clickableBell"
          :class="[
            'relative grid h-9 w-9 min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-full text-white transition',
            urgentBell
              ? 'bg-rose-500/30 ring-2 ring-rose-300 hover:bg-rose-500/40'
              : 'bg-white/15 ring-1 ring-white/20 hover:bg-white/25',
            clickableBell ? 'cursor-pointer' : 'cursor-default opacity-80',
          ]"
          :aria-label="bellAriaLabel"
          @click="handleBellClick"
        >
          <t-icon name="notification" size="18px" />
          <span
            v-if="unreadCount > 0"
            data-testid="banner-unread-badge"
            :class="[
              'absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-rose-500 px-1 text-[12px] font-bold leading-none text-white ring-2',
              urgentBell ? 'ring-rose-200' : 'ring-white/60',
            ]"
          >
            {{ formattedUnreadCount }}
          </span>
        </button>
      </div>
    </div>
  </header>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { getRoleBannerGradient, type WorkspaceRole } from './uiTokens';

const props = withDefaults(
  defineProps<{
    role: WorkspaceRole;
    title: string;
    subtitle?: string;
    backLabel?: string;
    initial?: string;
    showBack?: boolean;
    unreadCount?: number;
    showBell?: boolean;
    urgentBell?: boolean;
    clickableBell?: boolean;
  }>(),
  {
    subtitle: '',
    backLabel: '',
    initial: '',
    showBack: false,
    unreadCount: 0,
    showBell: true,
    urgentBell: false,
    clickableBell: true,
  }
);

const emit = defineEmits<{
  back: [];
  bellClick: [];
}>();

const { t, te } = useI18n();

const DEFAULT_ROLE_INITIALS: Record<WorkspaceRole, string> = {
  parent: 'P',
  teacher: 'T',
  monitor: 'M',
  admin: 'A',
};

const gradientClasses = computed(() => getRoleBannerGradient(props.role));

const resolvedInitial = computed(() => {
  const custom = props.initial.trim();
  if (custom) return custom.slice(0, 1).toUpperCase();
  return DEFAULT_ROLE_INITIALS[props.role];
});

const formattedUnreadCount = computed(() => {
  if (props.unreadCount > 99) return '99+';
  return String(props.unreadCount);
});

const bellAriaLabel = computed(() =>
  te('common.notifications') ? t('common.notifications') : 'Notifications'
);

function handleBellClick() {
  if (!props.clickableBell) return;
  emit('bellClick');
}
</script>
