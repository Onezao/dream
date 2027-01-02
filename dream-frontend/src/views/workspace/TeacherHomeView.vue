<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="max-w-2xl mx-auto px-4 py-4 pb-10 space-y-4">
    <!-- Inactive Teacher Banner -->
    <section
      v-if="isTeacherInactive"
      data-testid="teacher-inactive-banner"
      class="rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-[13px] font-medium leading-relaxed text-amber-900"
    >
      {{ t('workspaceShell.teacher.inactiveBanner') }}
    </section>

    <!-- Greeting & Teaching Cycle -->
    <section class="px-1">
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
    </section>

    <!-- Teacher Schedule Notice Card -->
    <DreamCard
      v-if="badgeStore.teacherRecentCard"
      :variant="badgeStore.teacherRecentCard.severity === 'urgent' ? 'rose' : 'amber'"
      padding="p-3.5"
      data-testid="teacher-schedule-notice"
    >
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <span class="truncate text-[14px] font-bold text-slate-900">
            {{
              locale === 'en-US'
                ? badgeStore.teacherRecentCard.titleEn
                : badgeStore.teacherRecentCard.titleZh
            }}
          </span>
          <span
            :class="[
              'shrink-0 rounded-full px-2 py-0.5 text-[12px] font-bold',
              badgeStore.teacherRecentCard.severity === 'urgent'
                ? 'bg-rose-600 text-white'
                : 'bg-amber-200 text-amber-950',
            ]"
          >
            {{ badgeStore.teacherRecentCard.unreadCount }}
          </span>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <DreamButton
            variant="compact-pill"
            tone="neutral"
            @click="router.push('/notifications')"
          >
            {{ t('workspaceShell.teacher.noticeView') }}
          </DreamButton>
          <DreamButton
            variant="compact-pill"
            tone="amber"
            :loading="markingNoticeRead"
            @click="handleMarkNoticeRead"
          >
            {{ t('workspaceShell.teacher.noticeMarkRead') }}
          </DreamButton>
        </div>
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

    <!-- Compact 36px Weekly Stats Capsule -->
    <section
      data-testid="teacher-weekly-capsule"
      class="flex h-9 items-center justify-between gap-2 rounded-xl border border-slate-300 bg-slate-50/70 px-3 text-[12px] text-slate-700"
    >
      <div class="flex min-w-0 items-center gap-2 overflow-x-auto whitespace-nowrap">
        <span class="font-semibold text-slate-800">
          {{
            t('workspaceShell.teacher.weeklyStatsCapsule', {
              completed: dashboard?.weeklySummary.completedLessons ?? 0,
              total:
                (dashboard?.weeklySummary.completedLessons ?? 0) +
                (dashboard?.weeklySummary.upcomingLessons ?? 0),
            })
          }}
        </span>
        <span class="text-slate-500">·</span>
        <span class="font-medium text-slate-600">
          {{
            t('workspaceShell.teacher.lastWeekStatsCapsule', {
              completed: dashboard?.weeklySummary.lastWeekCompletedLessons ?? 0,
              effective: dashboard?.weeklySummary.lastWeekEffectiveLessons ?? 0,
            })
          }}
        </span>
      </div>
      <router-link
        to="/finance/salary-reports"
        class="shrink-0 whitespace-nowrap font-bold text-indigo-600 hover:underline"
      >
        {{ t('workspaceShell.teacher.reconcileLink') }}
      </router-link>
    </section>

    <!-- Upcoming Classes (6 + batch load more up to 5 loads) -->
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

      <div v-else-if="upcomingClasses.length" class="divide-y divide-slate-200">
        <div
          v-for="lesson in upcomingClasses"
          :key="lesson.cardId"
          class="py-3 first:pt-0 last:pb-0 space-y-2"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="font-bold text-[14px] text-slate-900 truncate">
                {{ lesson.studentNickname }}
              </span>
              <span
                v-if="lesson.isSub"
                class="rounded-md border border-purple-200 bg-purple-100 px-1.5 py-0.5 text-[12px] font-bold text-purple-800 shrink-0"
              >
                {{ t('workspaceShell.teacher.subBadge') }}
              </span>
            </div>
            <span class="text-[12px] font-semibold text-slate-700 shrink-0">
              {{ lesson.lessonDate }} {{ lesson.startTime }}–{{ lesson.endTime }}
            </span>
          </div>

          <div
            v-if="lesson.studentNote || lesson.courseware"
            class="space-y-1 text-[12px] text-slate-600"
          >
            <p
              v-if="lesson.studentNote"
              :class="isExpanded(lesson.cardId) ? 'whitespace-pre-wrap break-words' : 'truncate'"
            >
              <span class="font-semibold text-slate-700">
                {{ t('workspaceShell.teacher.studentNotePrefix') }}
              </span>
              {{ lesson.studentNote }}
            </p>
            <p
              v-if="lesson.courseware"
              :class="isExpanded(lesson.cardId) ? 'whitespace-pre-wrap break-words' : 'truncate'"
            >
              <span class="font-semibold text-slate-700">
                {{ lesson.courseware.primaryTitle }}:
              </span>
              {{
                isExpanded(lesson.cardId)
                  ? lesson.courseware.fullNote || lesson.courseware.summaryPreview
                  : lesson.courseware.summaryPreview
              }}
            </p>
            <button
              type="button"
              class="text-[12px] font-semibold text-indigo-600 hover:underline"
              @click="toggleExpand(lesson.cardId)"
            >
              {{
                isExpanded(lesson.cardId)
                  ? t('workspaceShell.teacher.collapseNote')
                  : t('workspaceShell.teacher.expandNote')
              }}
            </button>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <DreamButton
              v-if="lesson.kind === '1v1' && lesson.studentProfileId"
              variant="compact-pill"
              tone="neutral"
              @click="openNoteEditor('student', lesson)"
            >
              {{ t('workspaceShell.teacher.studentNoteBtn') }}
            </DreamButton>
            <DreamButton
              v-if="lesson.studentProfileId || lesson.classId"
              variant="compact-pill"
              tone="indigo"
              @click="openNoteEditor('progress', lesson)"
            >
              {{ t('workspaceShell.teacher.progressNoteBtn') }}
            </DreamButton>
          </div>
        </div>
      </div>

      <div
        v-else
        class="py-4 text-center text-[12px] font-medium text-slate-600"
      >
        {{ t('workspaceShell.teacher.noUpcoming') }}
      </div>

      <div v-if="hasMoreUpcoming" class="pt-1 flex justify-center">
        <DreamButton
          v-if="upcomingBatchCount < 5"
          variant="compact-pill"
          tone="indigo"
          :loading="loadingMoreUpcoming"
          @click="loadMoreUpcoming"
        >
          {{ t('workspaceShell.loadMore') }}
        </DreamButton>
        <DreamButton
          v-else
          variant="compact-pill"
          tone="indigo"
          @click="router.push('/teacher/schedule')"
        >
          {{ t('workspaceShell.teacher.openFullScheduleBtn') }}
        </DreamButton>
      </div>
    </DreamCard>

    <!-- Completed Classes (6 + batch load more up to 5 loads) -->
    <DreamCard variant="neutral" padding="p-4 space-y-3">
      <h3 class="text-[14px] font-bold text-slate-900">
        {{ t('workspaceShell.teacher.completedClassesTitle') }}
      </h3>
      <div v-if="completedClasses.length" class="divide-y divide-slate-200">
        <div
          v-for="lesson in completedClasses"
          :key="lesson.cardId"
          class="py-3 first:pt-0 last:pb-0 space-y-2"
        >
          <div class="flex items-center justify-between gap-2 text-[12px]">
            <span class="font-bold text-slate-800 truncate">{{ lesson.studentNickname }}</span>
            <span class="text-slate-600 shrink-0">
              {{ lesson.lessonDate }} {{ lesson.startTime }}–{{ lesson.endTime }}
            </span>
          </div>

          <div
            v-if="lesson.studentNote || lesson.courseware"
            class="space-y-1 text-[12px] text-slate-600"
          >
            <p
              v-if="lesson.studentNote"
              :class="isExpanded(lesson.cardId) ? 'whitespace-pre-wrap break-words' : 'truncate'"
            >
              <span class="font-semibold text-slate-700">
                {{ t('workspaceShell.teacher.studentNotePrefix') }}
              </span>
              {{ lesson.studentNote }}
            </p>
            <p
              v-if="lesson.courseware"
              :class="isExpanded(lesson.cardId) ? 'whitespace-pre-wrap break-words' : 'truncate'"
            >
              <span class="font-semibold text-slate-700">
                {{ lesson.courseware.primaryTitle }}:
              </span>
              {{
                isExpanded(lesson.cardId)
                  ? lesson.courseware.fullNote || lesson.courseware.summaryPreview
                  : lesson.courseware.summaryPreview
              }}
            </p>
            <button
              type="button"
              class="text-[12px] font-semibold text-indigo-600 hover:underline"
              @click="toggleExpand(lesson.cardId)"
            >
              {{
                isExpanded(lesson.cardId)
                  ? t('workspaceShell.teacher.collapseNote')
                  : t('workspaceShell.teacher.expandNote')
              }}
            </button>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <DreamButton
              v-if="lesson.kind === '1v1' && lesson.studentProfileId"
              variant="compact-pill"
              tone="neutral"
              @click="openNoteEditor('student', lesson)"
            >
              {{ t('workspaceShell.teacher.studentNoteBtn') }}
            </DreamButton>
            <DreamButton
              v-if="lesson.studentProfileId || lesson.classId"
              variant="compact-pill"
              tone="indigo"
              @click="openNoteEditor('progress', lesson)"
            >
              {{ t('workspaceShell.teacher.progressNoteBtn') }}
            </DreamButton>
          </div>
        </div>
      </div>
      <div
        v-else
        class="py-4 text-center text-[12px] font-medium text-slate-600"
      >
        {{ t('workspaceShell.teacher.noCompleted') }}
      </div>

      <div v-if="hasMoreCompleted" class="pt-1 flex justify-center">
        <DreamButton
          v-if="completedBatchCount < 5"
          variant="compact-pill"
          tone="indigo"
          :loading="loadingMoreCompleted"
          @click="loadMoreCompleted"
        >
          {{ t('workspaceShell.loadMore') }}
        </DreamButton>
        <DreamButton
          v-else
          variant="compact-pill"
          tone="indigo"
          @click="router.push('/teacher/schedule')"
        >
          {{ t('workspaceShell.teacher.openFullScheduleBtn') }}
        </DreamButton>
      </div>
    </DreamCard>

    <TeacherNoteEditorSheet
      v-model:visible="noteEditor.visible"
      :mode="noteEditor.mode"
      :student-profile-id="noteEditor.studentProfileId"
      :class-id="noteEditor.classId"
      :kind="noteEditor.kind"
      :student-nickname="noteEditor.studentNickname"
      :initial-note="noteEditor.initialNote"
      @saved="reloadDashboard"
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
import { markNotificationRead } from '../../api/notifications';
import {
  fetchTeacherHomeDashboard,
  fetchTeachingCycle,
  type TeacherHomeDashboardDto,
  type TeacherLessonCardDto,
  type TeachingCycleDto,
} from '../../api/workspace';
import { DreamButton, DreamCard } from '../../components/ui';
import TeacherNoteEditorSheet from '../../components/workspace/TeacherNoteEditorSheet.vue';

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
    to: '/teacher/card',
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
const markingNoticeRead = ref(false);
const loadingMoreUpcoming = ref(false);
const loadingMoreCompleted = ref(false);
const dashboard = ref<TeacherHomeDashboardDto | null>(null);
const upcomingClasses = ref<TeacherLessonCardDto[]>([]);
const completedClasses = ref<TeacherLessonCardDto[]>([]);
const hasMoreUpcoming = ref(false);
const hasMoreCompleted = ref(false);
const upcomingBatchCount = ref(0);
const completedBatchCount = ref(0);
const expandedCards = ref<Set<string>>(new Set());
const cycle = ref<TeachingCycleDto | null>(null);

const noteEditor = ref<{
  visible: boolean;
  mode: 'student' | 'progress';
  studentProfileId: string | null;
  classId: string | null;
  kind: '1v1' | 'group_class';
  studentNickname: string;
  initialNote: string;
}>({
  visible: false,
  mode: 'student',
  studentProfileId: null,
  classId: null,
  kind: '1v1',
  studentNickname: '',
  initialNote: '',
});

const isTeacherInactive = computed(
  () => authStore.dreamContext?.teacherProfile?.status === 'INACTIVE'
);

const greetingTitle = computed(() => {
  const displayName =
    authStore.dreamContext?.teacherProfile?.displayName ||
    authStore.userInfo?.nickname ||
    authStore.userInfo?.username;
  return displayName ? t('home.greeting', { name: displayName }) : t('home.greetingDefault');
});

function isExpanded(cardId: string): boolean {
  return expandedCards.value.has(cardId);
}

function toggleExpand(cardId: string): void {
  const next = new Set(expandedCards.value);
  if (next.has(cardId)) {
    next.delete(cardId);
  } else {
    next.add(cardId);
  }
  expandedCards.value = next;
}

function openNoteEditor(mode: 'student' | 'progress', lesson: TeacherLessonCardDto): void {
  noteEditor.value = {
    visible: true,
    mode,
    studentProfileId: lesson.studentProfileId,
    classId: lesson.classId,
    kind: lesson.kind,
    studentNickname: lesson.studentNickname,
    initialNote:
      mode === 'student'
        ? lesson.studentNote ?? ''
        : lesson.courseware?.fullNote ?? lesson.courseware?.summaryPreview ?? '',
  };
}

async function handleMarkNoticeRead(): Promise<void> {
  const notice = badgeStore.teacherRecentCard;
  if (!notice || markingNoticeRead.value) return;
  markingNoticeRead.value = true;
  try {
    await markNotificationRead(notice.id);
    await badgeStore.refresh('notifications');
  } catch {
    // Ignore transient errors
  } finally {
    markingNoticeRead.value = false;
  }
}

async function loadInitialDashboard(): Promise<void> {
  const res = await fetchTeacherHomeDashboard({ limit: 6 });
  dashboard.value = res;
  upcomingClasses.value = res.upcomingClasses;
  completedClasses.value = res.completedClasses;
  hasMoreUpcoming.value = res.hasMoreUpcoming;
  hasMoreCompleted.value = res.hasMoreCompleted;
  upcomingBatchCount.value = 0;
  completedBatchCount.value = 0;
}

async function reloadDashboard(): Promise<void> {
  try {
    await loadInitialDashboard();
  } catch {
    // Keep current state on error
  }
}

async function loadMoreUpcoming(): Promise<void> {
  if (loadingMoreUpcoming.value || upcomingBatchCount.value >= 5) return;
  loadingMoreUpcoming.value = true;
  try {
    const res = await fetchTeacherHomeDashboard({
      upcomingOffset: upcomingClasses.value.length,
      limit: 6,
    });
    upcomingClasses.value = [...upcomingClasses.value, ...res.upcomingClasses];
    hasMoreUpcoming.value = res.hasMoreUpcoming;
    upcomingBatchCount.value += 1;
  } catch {
    // Ignore transient errors
  } finally {
    loadingMoreUpcoming.value = false;
  }
}

async function loadMoreCompleted(): Promise<void> {
  if (loadingMoreCompleted.value || completedBatchCount.value >= 5) return;
  loadingMoreCompleted.value = true;
  try {
    const res = await fetchTeacherHomeDashboard({
      completedOffset: completedClasses.value.length,
      limit: 6,
    });
    completedClasses.value = [...completedClasses.value, ...res.completedClasses];
    hasMoreCompleted.value = res.hasMoreCompleted;
    completedBatchCount.value += 1;
  } catch {
    // Ignore transient errors
  } finally {
    loadingMoreCompleted.value = false;
  }
}

onMounted(async () => {
  loading.value = true;
  try {
    const [cycleRes] = await Promise.allSettled([
      fetchTeachingCycle(),
      loadInitialDashboard(),
    ]);
    if (cycleRes.status === 'fulfilled') {
      cycle.value = cycleRes.value;
    }
  } finally {
    loading.value = false;
  }
});
</script>
