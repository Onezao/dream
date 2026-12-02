<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="max-w-2xl mx-auto px-4 py-4 pb-10 space-y-4">
    <!-- Greeting & Teaching Cycle -->
    <section class="flex items-end justify-between gap-2 px-1">
      <div class="min-w-0">
        <h2 class="text-[18px] font-bold tracking-tight text-slate-900 truncate">
          {{ greetingTitle }}
        </h2>
        <p v-if="cycle" class="mt-0.5 text-[12px] font-medium text-slate-600 truncate">
          {{
            t('workspaceShell.teachingCycleLabel', {
              week: cycle.currentCycle.weekIndex,
              start: cycle.currentCycle.startDate,
              end: cycle.currentCycle.endDate,
            })
          }}
        </p>
      </div>
      <router-link
        to="/policies"
        class="shrink-0 text-[12px] font-semibold text-indigo-600 hover:underline"
      >
        {{ t('policies.linkLabel') }}
      </router-link>
    </section>

    <!-- Teacher Schedule Notice Card -->
    <DreamCard
      v-if="badgeStore.teacherRecentCard"
      :variant="badgeStore.teacherRecentCard.severity === 'urgent' ? 'rose' : 'amber'"
      padding="p-3.5"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="text-[14px] font-bold text-slate-900">
          {{
            locale === 'en-US'
              ? badgeStore.teacherRecentCard.titleEn
              : badgeStore.teacherRecentCard.titleZh
          }}
        </span>
        <span
          :class="[
            'rounded-full px-2 py-0.5 text-[12px] font-bold',
            badgeStore.teacherRecentCard.severity === 'urgent'
              ? 'bg-rose-600 text-white'
              : 'bg-amber-200 text-amber-950',
          ]"
        >
          {{ badgeStore.teacherRecentCard.unreadCount }}
        </span>
      </div>
    </DreamCard>

    <!-- Teacher Quick King Tiles -->
    <section>
      <div class="grid grid-cols-4 gap-2">
        <button
          v-for="item in quickTiles"
          :key="item.id"
          type="button"
          class="relative flex flex-col items-center gap-1 rounded-xl border border-slate-200 bg-slate-50/70 px-0.5 py-2 transition active:scale-95"
          @click="router.push(item.to)"
        >
          <span
            class="grid h-8 w-8 place-items-center rounded-full border border-slate-200 bg-white text-indigo-600"
          >
            <t-icon :name="item.icon" size="16px" />
          </span>
          <span class="max-w-full truncate text-[12px] font-semibold text-slate-700">
            {{ item.label }}
          </span>
        </button>
      </div>
    </section>

    <!-- Weekly Summary Capsule -->
    <section class="grid grid-cols-3 gap-2.5">
      <DreamCard variant="neutral" padding="p-3 text-center">
        <div class="text-[18px] font-bold text-slate-900">
          {{ dashboard?.weeklySummary.upcomingLessons ?? 0 }}
        </div>
        <div class="text-[12px] font-medium text-slate-600">
          {{ t('workspaceShell.teacher.upcomingCount') }}
        </div>
      </DreamCard>
      <DreamCard variant="neutral" padding="p-3 text-center">
        <div class="text-[18px] font-bold text-slate-900">
          {{ dashboard?.weeklySummary.completedLessons ?? 0 }}
        </div>
        <div class="text-[12px] font-medium text-slate-600">
          {{ t('workspaceShell.teacher.completedCount') }}
        </div>
      </DreamCard>
      <DreamCard variant="neutral" padding="p-3 text-center">
        <div class="text-[18px] font-bold text-slate-900">
          {{ dashboard?.weeklySummary.totalHours ?? 0 }}
        </div>
        <div class="text-[12px] font-medium text-slate-600">
          {{ t('workspaceShell.teacher.totalHours') }}
        </div>
      </DreamCard>
    </section>

    <!-- Upcoming Classes -->
    <DreamCard variant="neutral" padding="p-4 space-y-3">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-[14px] font-bold text-slate-900">
          {{ t('workspaceShell.teacher.upcomingClassesTitle') }}
        </h3>
        <router-link
          to="/teacher/schedule"
          class="text-[12px] font-semibold text-indigo-600 hover:underline"
        >
          {{ t('home.fullScheduleLink') }}
        </router-link>
      </div>

      <div v-if="loading" class="py-4 text-center text-[12px] text-slate-600">
        {{ t('common.loading') }}
      </div>

      <div v-else-if="dashboard?.upcomingClasses.length" class="divide-y divide-slate-200">
        <div
          v-for="lesson in dashboard.upcomingClasses"
          :key="lesson.cardId"
          class="py-2.5 first:pt-0 last:pb-0 space-y-1"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="font-bold text-[14px] text-slate-900 truncate">
                {{ lesson.studentNickname }}
              </span>
              <span
                v-if="lesson.isSub"
                class="rounded-md border border-purple-200 bg-purple-100 px-1.5 py-0.5 text-[12px] font-bold text-purple-800"
              >
                {{ t('workspaceShell.teacher.subBadge') }}
              </span>
            </div>
            <span class="text-[12px] font-semibold text-slate-700 shrink-0">
              {{ lesson.lessonDate }} {{ lesson.startTime }}–{{ lesson.endTime }}
            </span>
          </div>
          <div v-if="lesson.courseware" class="text-[12px] text-slate-600 truncate">
            {{ lesson.courseware.primaryTitle }} · {{ lesson.courseware.summaryPreview }}
          </div>
        </div>
      </div>

      <div
        v-else
        class="py-4 text-center text-[12px] font-medium text-slate-600"
      >
        {{ t('workspaceShell.teacher.noUpcoming') }}
      </div>
    </DreamCard>

    <!-- Completed Classes -->
    <DreamCard variant="neutral" padding="p-4 space-y-3">
      <h3 class="text-[14px] font-bold text-slate-900">
        {{ t('workspaceShell.teacher.completedClassesTitle') }}
      </h3>
      <div v-if="dashboard?.completedClasses.length" class="divide-y divide-slate-200">
        <div
          v-for="lesson in dashboard.completedClasses"
          :key="lesson.cardId"
          class="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-[12px]"
        >
          <span class="font-bold text-slate-800 truncate">{{ lesson.studentNickname }}</span>
          <span class="text-slate-600 shrink-0">
            {{ lesson.lessonDate }} {{ lesson.startTime }}–{{ lesson.endTime }}
          </span>
        </div>
      </div>
      <div
        v-else
        class="py-4 text-center text-[12px] font-medium text-slate-600"
      >
        {{ t('workspaceShell.teacher.noCompleted') }}
      </div>
    </DreamCard>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import { useBadgeStore } from '../../stores/badge';
import {
  fetchTeacherHomeDashboard,
  fetchTeachingCycle,
  type TeacherHomeDashboardDto,
  type TeachingCycleDto,
} from '../../api/workspace';
import { DreamCard } from '../../components/ui';

const { t, locale } = useI18n();
const router = useRouter();
const authStore = useAuthStore();
const badgeStore = useBadgeStore();

const quickTiles = computed(() => [
  {
    id: 'availability',
    icon: 'time',
    label: t('home.quick.availability'),
    to: '/teacher/availability',
  },
  {
    id: 'myCard',
    icon: 'user-circle',
    label: t('home.quick.myCard'),
    to: '/teacher/availability',
  },
  {
    id: 'teachingHistory',
    icon: 'history',
    label: t('home.quick.teachingHistory'),
    to: '/teacher/teaching-history',
  },
  {
    id: 'weeklyPay',
    icon: 'wallet',
    label: t('home.quick.weeklyPay'),
    to: '/finance/salary-reports',
  },
]);

const loading = ref(false);
const dashboard = ref<TeacherHomeDashboardDto | null>(null);
const cycle = ref<TeachingCycleDto | null>(null);

const greetingTitle = computed(() => {
  const displayName =
    authStore.dreamContext?.teacherProfile?.displayName ||
    authStore.userInfo?.nickname ||
    authStore.userInfo?.username;
  return displayName ? t('home.greeting', { name: displayName }) : t('home.greetingDefault');
});

onMounted(async () => {
  loading.value = true;
  try {
    const [cycleRes, dashRes] = await Promise.allSettled([
      fetchTeachingCycle(),
      fetchTeacherHomeDashboard({ limit: 6 }),
    ]);
    if (cycleRes.status === 'fulfilled') {
      cycle.value = cycleRes.value;
    }
    if (dashRes.status === 'fulfilled') {
      dashboard.value = dashRes.value;
    }
  } finally {
    loading.value = false;
  }
});
</script>
