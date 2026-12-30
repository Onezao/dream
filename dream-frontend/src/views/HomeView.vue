<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="max-w-2xl mx-auto px-4 py-4 pb-10 space-y-4">
    <!-- Greeting Header -->
    <section class="flex items-end justify-between gap-2 px-1">
      <div class="min-w-0">
        <h2 class="text-[18px] font-bold tracking-tight text-slate-900 truncate">
          {{ greetingTitle }}
        </h2>
        <p class="mt-0.5 text-[12px] font-medium text-slate-600 truncate">
          {{ greetingSummary }}
        </p>
      </div>
      <span class="shrink-0 text-[12px] font-medium text-slate-600">
        {{ formattedToday }}
      </span>
    </section>

    <!-- King-Kong 4-Icon Quick Row -->
    <section class="grid grid-cols-4 gap-2">
      <button
        v-for="item in quickActions"
        :key="item.key"
        type="button"
        @click="handleQuickAction(item)"
        class="relative flex flex-col items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/70 px-1 py-2.5 transition hover:bg-slate-100/70 active:scale-95 min-h-[44px]"
      >
        <span class="grid h-8 w-8 place-items-center rounded-full border border-slate-200 bg-white text-indigo-600">
          <t-icon :name="item.icon" size="16px" />
        </span>
        <span class="whitespace-nowrap tracking-tight text-[12px] font-bold leading-tight text-slate-700 truncate max-w-full">
          {{ item.label }}
        </span>
      </button>
    </section>

    <!-- Parent Workspace Active Child Card & Schedule -->
    <section v-if="showParentSection" class="space-y-3">
      <!-- Empty Child Amber Reminder -->
      <DreamCard v-if="profileStore.profileCount === 0" variant="amber" padding="p-4 space-y-3">
        <div class="flex items-start gap-3">
          <span class="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-amber-200 bg-white text-amber-700">
            <t-icon name="info-circle" size="18px" />
          </span>
          <div class="text-[12px] leading-relaxed text-amber-900 min-w-0">
            <p class="font-bold text-[14px] mb-1 text-amber-950">
              {{ t('home.emptyChildTitle') }}
            </p>
            <p class="font-medium text-amber-900">
              {{ t('home.emptyChildDesc') }}
            </p>
          </div>
        </div>
        <div class="pt-0.5 flex items-center">
          <DreamButton variant="primary" @click="router.push('/profile')">
            <t-icon name="add" size="16px" />
            <span>{{ t('home.addFirstChild') }}</span>
          </DreamButton>
        </div>
      </DreamCard>

      <!-- Active Child Card & Weekly Schedule Preview -->
      <template v-else-if="profileStore.activeProfile">
        <DreamCard variant="neutral" padding="p-4">
          <div class="flex items-center justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              <div class="relative w-12 h-12 rounded-full overflow-hidden bg-white border border-slate-200 shrink-0 flex items-center justify-center">
                <button
                  v-if="profileStore.activeProfile.avatarUrl"
                  type="button"
                  class="h-full w-full cursor-pointer"
                  :title="t('common.clickToZoom')"
                  :aria-label="t('common.clickToZoom')"
                  @click="avatarPreviewVisible = true"
                >
                  <img
                    :src="profileStore.activeProfile.avatarUrl"
                    class="w-full h-full object-cover"
                    :alt="profileStore.activeProfile.nickname"
                  />
                </button>
                <span v-else class="text-base font-bold text-indigo-700">
                  {{ profileStore.activeProfile.surnameInitial || 'D' }}
                </span>
              </div>
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="font-bold text-slate-900 text-[16px] truncate">
                    {{ profileStore.activeProfile.nickname }}
                  </span>
                  <span class="text-[12px] px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 font-bold shrink-0">
                    {{ formatGender(profileStore.activeProfile.gender) }} · {{ formatStudentAge(profileStore.activeProfile.age, t) }}
                  </span>
                </div>
                <div class="text-[12px] font-medium text-slate-600 mt-0.5 truncate">
                  {{ t('home.realNameLabel') }}: {{ profileStore.activeProfile.realName }}
                </div>
              </div>
            </div>

            <DreamButton
              variant="compact-pill"
              tone="neutral"
              @click="router.push('/profile')"
            >
              {{ t('home.manageChildren', { count: profileStore.profileCount }) }}
            </DreamButton>
          </div>
        </DreamCard>

        <!-- Weekly Schedule Preview -->
        <DreamCard variant="neutral" padding="p-4 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[14px] font-bold text-slate-900 truncate">
              {{ t('home.weeklyScheduleTitle', { name: profileStore.activeProfile.nickname }) }}
            </span>
            <DreamButton variant="text-link" @click="notifyComingSoon">
              {{ t('home.fullScheduleLink') }}
            </DreamButton>
          </div>
          <div class="py-6 px-4 text-center text-[12px] font-medium text-slate-600 bg-white rounded-xl border border-slate-200">
            {{ t('home.weeklyEmptyHint') }}
          </div>
        </DreamCard>
      </template>
    </section>

    <!-- Non-parent Role Overview Card -->
    <DreamCard v-else variant="neutral" padding="p-4 space-y-3">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0 space-y-1">
          <h3 class="text-[16px] font-bold text-slate-900">
            {{ t('home.workspaceCardTitle', { workspace: workspaceTitle }) }}
          </h3>
          <p class="text-[12px] font-medium text-slate-600 leading-relaxed">
            {{ t('home.workspaceCardDesc') }}
          </p>
        </div>
        <span class="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-indigo-600">
          <t-icon name="app" size="18px" />
        </span>
      </div>
      <div class="flex flex-wrap items-center gap-2 pt-1">
        <DreamButton variant="primary" @click="router.push('/profile')">
          {{ t('home.goProfileAction') }}
        </DreamButton>
        <DreamButton
          v-if="authStore.hasAnyRole(['admin'])"
          variant="secondary"
          @click="router.push('/admin/admins')"
        >
          {{ t('home.goAdminGovernance') }}
        </DreamButton>
      </div>
    </DreamCard>
    <DreamImagePreviewModal
      v-model:visible="avatarPreviewVisible"
      :src="profileStore.activeProfile?.avatarUrl || ''"
      :title="profileStore.activeProfile?.nickname || ''"
    />
  </main>
</template>

<script setup lang="ts">
import { formatStudentAge } from '../utils/studentAge';
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { Icon as TIcon, Toast } from 'tdesign-mobile-vue';
import { useAuthStore } from '../stores/auth';
import { useWorkspaceStore } from '../stores/workspace';
import { useProfileStore } from '../stores/profile';
import { DreamButton, DreamCard, DreamImagePreviewModal } from '../components/ui';
import type { StudentGender } from '../types';

interface QuickActionItem {
  key: string;
  icon: string;
  label: string;
  to?: string;
}

const { t, locale } = useI18n();
const router = useRouter();
const authStore = useAuthStore();
const workspaceStore = useWorkspaceStore();
const profileStore = useProfileStore();
const avatarPreviewVisible = ref(false);

const currentRole = computed(() =>
  authStore.dreamContext ? authStore.primaryRole : workspaceStore.currentWorkspace
);

const showParentSection = computed(
  () => currentRole.value === 'parent' || authStore.effectiveRoles.includes('parent')
);

const workspaceTitle = computed(() => {
  switch (currentRole.value) {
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

const greetingTitle = computed(() => {
  const displayName =
    authStore.userInfo?.nickname ||
    authStore.userInfo?.username ||
    authStore.dreamContext?.adminAccount?.displayName ||
    authStore.dreamContext?.monitorProfile?.displayName ||
    authStore.dreamContext?.teacherProfile?.displayName;
  return displayName
    ? t('home.greeting', { name: displayName })
    : t('home.greetingDefault');
});

const greetingSummary = computed(() => {
  if (currentRole.value === 'parent') {
    return profileStore.profileCount > 0
      ? t('home.parentSummary', { count: profileStore.profileCount })
      : t('home.parentEmptySummary');
  }
  return t('home.roleSummary', { workspace: workspaceTitle.value });
});

const formattedToday = computed(() => {
  try {
    return new Intl.DateTimeFormat(locale.value === 'en-US' ? 'en-US' : 'zh-CN', {
      month: 'numeric',
      day: 'numeric',
      weekday: 'short',
    }).format(new Date());
  } catch {
    return '';
  }
});

const quickActions = computed<QuickActionItem[]>(() => {
  if (currentRole.value === 'admin') {
    return [
      { key: 'transfer', icon: 'wallet', label: t('home.quick.transferReview') },
      { key: 'payroll', icon: 'money', label: t('home.quick.payroll') },
      { key: 'scheduling', icon: 'calendar', label: t('home.quick.scheduling') },
      {
        key: 'admins',
        icon: 'usergroup',
        label: t('home.quick.adminGovernance'),
        to: '/admin/admins',
      },
    ];
  }
  if (currentRole.value === 'monitor') {
    return [
      { key: 'renewal', icon: 'cart', label: t('home.quick.renewal') },
      { key: 'scheduling', icon: 'calendar', label: t('home.quick.scheduling') },
      { key: 'dispatch', icon: 'time', label: t('home.quick.todayDispatch') },
      { key: 'teachers', icon: 'usergroup', label: t('home.quick.teachers') },
    ];
  }
  if (currentRole.value === 'teacher') {
    return [
      { key: 'availability', icon: 'time', label: t('home.quick.availability') },
      { key: 'card', icon: 'user', label: t('home.quick.myCard'), to: '/profile' },
      { key: 'history', icon: 'history', label: t('home.quick.teachingHistory') },
      { key: 'pay', icon: 'wallet', label: t('home.quick.weeklyPay') },
    ];
  }
  return [
    { key: 'book', icon: 'calendar-edit', label: t('home.quick.bookTemp') },
    { key: 'children', icon: 'user', label: t('home.quick.myChildren'), to: '/profile' },
    { key: 'familySchedule', icon: 'calendar', label: t('home.quick.familySchedule'), to: '/parent/schedule' },
    { key: 'orders', icon: 'file-paste', label: t('home.quick.orders') },
  ];
});

function formatGender(gender: StudentGender): string {
  switch (gender) {
    case 'male':
      return t('profile.modal.male');
    case 'female':
      return t('profile.modal.female');
    default:
      return t('profile.modal.undisclosed');
  }
}

function handleQuickAction(item: QuickActionItem) {
  if (item.to) {
    void router.push(item.to);
    return;
  }
  notifyComingSoon();
}

function notifyComingSoon() {
  Toast({ message: t('home.comingSoon') });
}

onMounted(async () => {
  if (profileStore.profiles.length === 0) {
    try {
      await profileStore.fetchProfiles();
    } catch {
      // Ignore initial load error
    }
  }
});
</script>
