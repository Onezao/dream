<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="max-w-2xl mx-auto px-4 py-4 pb-10 space-y-4">
    <!-- Greeting & Teaching Cycle Header -->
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

    <!-- Multi-child Student Profile Filter Pills -->
    <section v-if="profileStore.profiles.length > 0" class="space-y-2">
      <DreamFilterPills
        :model-value="selectedStudentId"
        :options="studentFilterOptions"
        size="sm"
        @update:model-value="handleSelectStudent"
      />
    </section>

    <!-- Parent Quick King Tiles -->
    <section>
      <div class="grid grid-cols-4 gap-2">
        <button
          v-for="item in familyQuickTiles"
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
            {{ t(item.labelKey) }}
          </span>
        </button>
      </div>
    </section>

    <!-- Urgent / Recent Notification Card (Single-Child Override vs All-Children Badge) -->
    <DreamCard
      v-if="activeNoticeCard"
      :variant="activeNoticeCard.severity === 'urgent' ? 'rose' : 'amber'"
      padding="p-4 space-y-1.5"
      data-testid="parent-notification-card"
    >
      <div class="flex items-center justify-between gap-2">
        <span
          :class="[
            'text-[14px] font-bold',
            activeNoticeCard.severity === 'urgent' ? 'text-rose-900' : 'text-amber-950',
          ]"
        >
          {{ locale === 'en-US' ? activeNoticeCard.titleEn : activeNoticeCard.titleZh }}
        </span>
        <span
          v-if="activeNoticeCard.urgentCount > 0"
          class="rounded-full bg-rose-600 px-2 py-0.5 text-[12px] font-bold text-white"
        >
          {{ activeNoticeCard.urgentCount }}
        </span>
      </div>
      <p
        :class="[
          'text-[12px] leading-relaxed',
          activeNoticeCard.severity === 'urgent' ? 'text-rose-800' : 'text-amber-900',
        ]"
      >
        {{ locale === 'en-US' ? activeNoticeCard.summaryEn : activeNoticeCard.summaryZh }}
      </p>
    </DreamCard>

    <!-- Empty Child Prompt -->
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
      <DreamButton variant="primary" @click="router.push('/profile')">
        <t-icon name="add" size="16px" />
        <span>{{ t('home.addFirstChild') }}</span>
      </DreamButton>
    </DreamCard>

    <!-- Next Upcoming Lesson Card -->
    <DreamCard variant="neutral" padding="p-4 space-y-3">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-[14px] font-bold text-slate-900">
          {{ t('workspaceShell.parent.upcomingLessonTitle') }}
        </h3>
        <router-link
          to="/parent/schedule"
          class="text-[12px] font-semibold text-indigo-600 hover:underline"
        >
          {{ t('home.fullScheduleLink') }}
        </router-link>
      </div>

      <div v-if="loading" class="py-4 text-center text-[12px] text-slate-600">
        {{ t('common.loading') }}
      </div>

      <div v-else-if="feed?.courseCard" class="space-y-2.5 pt-1 border-t border-slate-200">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <span class="rounded-md bg-indigo-50 px-2 py-0.5 text-[12px] font-bold text-indigo-700">
              {{
                feed.courseCard.kind === '1v1'
                  ? t('workspaceShell.lessonKind1v1')
                  : t('workspaceShell.lessonKindGroup')
              }}
            </span>
            <span class="text-[14px] font-bold text-slate-900 truncate">
              {{ feed.courseCard.studentNickname }}
            </span>
          </div>
          <span class="text-[12px] font-semibold text-slate-700 shrink-0">
            {{ feed.courseCard.lessonDate }} {{ feed.courseCard.startTime }}–{{ feed.courseCard.endTime }}
          </span>
        </div>

        <div class="flex items-center justify-between text-[12px] text-slate-600">
          <span>
            {{ t('workspaceShell.teacherLabel', { name: feed.courseCard.teacherDisplayName }) }}
          </span>
          <span v-if="feed.courseCard.countdownSeconds > 0" class="font-semibold text-indigo-600">
            {{ formatCountdown(feed.courseCard.countdownSeconds) }}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2 pt-1">
          <DreamButton
            v-if="feed.courseCard.canLeave"
            variant="compact-pill"
            tone="amber"
            @click="router.push('/parent/schedule')"
          >
            {{ t('workspaceShell.parent.leaveAction') }}
          </DreamButton>
          <DreamButton
            v-if="feed.courseCard.canReschedule"
            variant="compact-pill"
            tone="indigo"
            @click="router.push('/parent/schedule')"
          >
            {{ t('workspaceShell.parent.rescheduleAction') }}
          </DreamButton>
          <div v-if="showParentContact" class="w-full space-y-1.5 pt-1">
            <p class="text-[12px] font-medium leading-relaxed text-amber-800">
              {{ t(parentContactReasonKey) }}
            </p>
            <DreamButton
              variant="compact-pill"
              tone="amber"
              @click="parentContactVisible = true"
            >
              {{ t('m3b.drawer.monitorContact') }}
            </DreamButton>
          </div>
        </div>
      </div>

      <div
        v-else
        class="py-4 text-center text-[12px] font-medium text-slate-600"
      >
        {{ t('home.weeklyEmptyHint') }}
      </div>
    </DreamCard>

    <!-- Low Balance / Renewal Reminder Card -->
    <DreamCard v-if="feed?.reminderCard" variant="amber" padding="p-4 space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[14px] font-bold text-amber-950">
          {{
            t('workspaceShell.parent.lowBalanceTitle', {
              name: feed.reminderCard.studentNickname,
              count: feed.reminderCard.remainingCount,
            })
          }}
        </span>
        <DreamButton variant="compact-pill" tone="amber" @click="router.push('/parent/assets')">
          {{ t('workspaceShell.parent.viewAssetsAction') }}
        </DreamButton>
      </div>
    </DreamCard>

    <!-- Assets & Courseware Summary Grid -->
    <section class="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <DreamCard variant="neutral" padding="p-4 space-y-2">
        <div class="flex items-center justify-between">
          <span class="text-[14px] font-bold text-slate-900">
            {{ t('workspaceShell.parent.assetsTitle') }}
          </span>
          <router-link
            to="/parent/assets"
            class="text-[12px] font-semibold text-indigo-600 hover:underline"
          >
            {{ t('workspaceShell.parent.viewDetails') }}
          </router-link>
        </div>
        <p class="text-[18px] font-bold text-slate-900">
          {{ feed?.assetCard.totalAvailableCount ?? 0 }}
          <span class="text-[12px] font-medium text-slate-600">
            {{ t('orders.pointsUnit') }}
          </span>
        </p>
        <div v-if="feed?.assetCard.tierBreakdown.length" class="flex flex-wrap gap-1.5">
          <span
            v-for="tier in feed.assetCard.tierBreakdown"
            :key="tier.priceTierPoints"
            class="rounded-md bg-white border border-slate-200 px-2 py-0.5 text-[12px] font-medium text-slate-700"
          >
            {{ tier.priceTierPoints }} {{ t('orders.pointsUnit') }} × {{ tier.count }}
          </span>
        </div>
      </DreamCard>

      <DreamCard variant="neutral" padding="p-4 space-y-2">
        <div class="flex items-center justify-between">
          <span class="text-[14px] font-bold text-slate-900">
            {{ t('workspaceShell.parent.coursewareTitle') }}
          </span>
          <span v-if="feed?.coursewareCard?.isGroupReadOnly" class="text-[12px] font-medium text-slate-600">
            {{ t('workspaceShell.readOnlyLabel') }}
          </span>
        </div>
        <template v-if="feed?.coursewareCard">
          <p class="text-[14px] font-bold text-slate-800 truncate">
            {{ feed.coursewareCard.primaryTitle }}
          </p>
          <p class="text-[12px] text-slate-600 line-clamp-2">
            {{ feed.coursewareCard.summaryPreview }}
          </p>
        </template>
        <p v-else class="text-[12px] text-slate-600">
          {{ t('workspaceShell.parent.noCourseware') }}
        </p>
      </DreamCard>
    </section>

    <MonitorContactSheet
      v-if="feed?.courseCard"
      v-model:visible="parentContactVisible"
      :monitor-profile-id="feed?.courseCard?.monitorProfileId ?? null"
      :qr-key="feed?.courseCard?.monitorWechatQrKey ?? null"
    />
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import { useBadgeStore } from '../../stores/badge';
import { useProfileStore } from '../../stores/profile';
import {
  fetchParentHomeFeed,
  fetchTeachingCycle,
  type ParentHomeFeedDto,
  type TeachingCycleDto,
} from '../../api/workspace';
import { DreamButton, DreamCard, DreamFilterPills, type DreamFilterOption } from '../../components/ui';
import MonitorContactSheet from '../../components/workspace/MonitorContactSheet.vue';
import { buildFamilyQuickTiles } from '../../components/workspace/quickTiles';
import { resolveParentNotificationCard } from '../../components/workspace/workspaceNav';

const { t, locale } = useI18n();
const router = useRouter();
const authStore = useAuthStore();
const badgeStore = useBadgeStore();
const profileStore = useProfileStore();

const loading = ref(false);
const selectedStudentId = ref<string>('ALL');
const feed = ref<ParentHomeFeedDto | null>(null);
const cycle = ref<TeachingCycleDto | null>(null);
const parentContactVisible = ref(false);

const showParentContact = computed(() => {
  const card = feed.value?.courseCard;
  return Boolean(card && (!card.canLeave || !card.canReschedule));
});

const parentContactReasonKey = computed(() => {
  const card = feed.value?.courseCard;
  if (!card) return 'm3b.drawer.leaveUnder24hParent';
  if (card.kind === 'group_class') return 'm3b.drawer.groupContactHint';
  return card.canLeave === false
    ? 'm3b.drawer.leaveUnder24hParent'
    : 'm3b.drawer.moveUnder3hParent';
});

const greetingTitle = computed(() => {
  const displayName = authStore.userInfo?.nickname || authStore.userInfo?.username;
  return displayName ? t('home.greeting', { name: displayName }) : t('home.greetingDefault');
});

const studentFilterOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('workspaceShell.parent.allChildren') },
  ...profileStore.profiles.map((p) => ({
    value: p.id,
    label: p.nickname,
  })),
]);

const familyQuickTiles = buildFamilyQuickTiles();

const activeNoticeCard = computed(() =>
  resolveParentNotificationCard(
    feed.value?.notificationCard ?? null,
    badgeStore.parentUrgentCard,
    selectedStudentId.value === 'ALL' ? null : selectedStudentId.value
  )
);

function formatCountdown(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hours > 0) {
    return t('workspaceShell.countdownHoursMins', { hours, mins });
  }
  return t('workspaceShell.countdownMins', { mins });
}

async function loadFeed(): Promise<void> {
  loading.value = true;
  try {
    const studentProfileId = selectedStudentId.value === 'ALL' ? undefined : selectedStudentId.value;
    feed.value = await fetchParentHomeFeed(studentProfileId ? { studentProfileId } : undefined);
  } catch {
    // Keep previous feed on transient errors
  } finally {
    loading.value = false;
  }
}

function handleSelectStudent(value: string): void {
  selectedStudentId.value = value;
  if (value !== 'ALL') {
    profileStore.selectProfile(value);
  }
  void loadFeed();
}

onMounted(async () => {
  if (profileStore.profiles.length === 0) {
    await profileStore.fetchProfiles().catch(() => {});
  }
  const [cycleRes] = await Promise.allSettled([fetchTeachingCycle(), loadFeed()]);
  if (cycleRes.status === 'fulfilled') {
    cycle.value = cycleRes.value;
  }
});
</script>
