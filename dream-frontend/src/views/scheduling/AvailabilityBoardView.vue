<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div class="min-h-screen bg-white pb-6">
    <div class="mx-auto w-full max-w-[720px] px-3 pb-2 pt-2">
      <!-- 1. Single-row Step Hint -->
      <div class="flex items-center gap-1.5 text-[12px] font-medium text-slate-600">
        <span class="rounded-md bg-slate-900 px-1.5 py-0.5 font-semibold text-white">
          {{ t('scheduling.step1Chip') }}
        </span>
        <span class="text-slate-500">→</span>
        <span
          class="rounded-md bg-white px-1.5 py-0.5 font-semibold text-slate-700 ring-1 ring-inset ring-slate-200"
        >
          {{ t('scheduling.step2Chip') }}
        </span>
        <span class="ml-auto inline-flex items-center gap-1 truncate text-slate-500">
          <t-icon name="view-module" size="14px" />
          <span>{{ t('scheduling.sevenColsHint') }}</span>
        </span>
      </div>

      <div
        v-if="renewalModeActive"
        data-testid="availability-renewal-banner"
        class="mt-1.5 flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50/60 px-2 py-1.5 text-[12px] font-semibold text-indigo-900"
      >
        <span class="shrink-0 rounded bg-indigo-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
          {{ t('scheduling.renewalBoardBadge') }}
        </span>
      </div>

      <!-- 2. Context Card -->
      <button
        v-if="selectedStudent"
        type="button"
        data-testid="context-card-student"
        class="mt-1.5 flex w-full items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50/70 px-2 py-1.5 text-left transition active:scale-[0.995]"
        :aria-label="t('scheduling.contextSwitchBtn')"
        @click="contextSheetVisible = true"
      >
        <span
          class="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-indigo-100 bg-indigo-50 text-[13px] font-bold text-indigo-700"
        >
          {{ selectedStudent.nickname.trim().slice(0, 1).toUpperCase() || 'S' }}
        </span>
        <span class="min-w-0 flex-1">
          <span class="flex min-w-0 items-center gap-1">
            <span class="truncate text-[14px] font-bold text-slate-900">
              {{ selectedStudent.nickname }}
            </span>
            <span
              v-if="targetStudentTier !== null"
              class="shrink-0 rounded bg-slate-100 px-1 py-0.5 text-[12px] font-bold leading-none text-slate-700"
            >
              {{ t('scheduling.priceTierCompact', { points: targetStudentTier }) }}
            </span>
          </span>
          <span class="mt-0.5 block truncate text-[12px] font-medium text-slate-600">
            {{
              t('scheduling.contextStudentMeta', {
                summary: studentTierSummaryText,
              })
            }}
          </span>
        </span>
        <span class="shrink-0 text-[12px] font-semibold text-indigo-600">
          {{ t('scheduling.contextSwitchBtn') }}
        </span>
      </button>

      <button
        v-else-if="selectedClass"
        type="button"
        data-testid="context-card-class"
        class="mt-1.5 flex w-full items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50/70 px-2 py-1.5 text-left transition active:scale-[0.995]"
        :aria-label="t('scheduling.contextSwitchBtn')"
        @click="contextSheetVisible = true"
      >
        <span
          class="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-emerald-200 bg-emerald-50 text-[14px] font-bold text-emerald-800"
        >
          {{ (selectedClass.shortName || selectedClass.name).slice(0, 1).toUpperCase() }}
        </span>
        <span class="min-w-0 flex-1">
          <span class="flex min-w-0 items-center gap-1">
            <span class="truncate text-[14px] font-bold text-slate-900">
              {{ selectedClass.name }}
            </span>
            <span
              v-if="selectedClass.shortName"
              class="shrink-0 rounded bg-slate-100 px-1 py-0.5 text-[12px] font-bold leading-none text-slate-700"
            >
              {{ selectedClass.shortName }}
            </span>
            <span
              v-if="!selectedClass.teacherProfileId"
              class="shrink-0 rounded border border-amber-300 bg-amber-50 px-1 py-0.5 text-[12px] font-bold leading-none text-amber-900"
            >
              {{ t('scheduling.leadTeacherUnassignedTag') }}
            </span>
          </span>
          <span
            :class="[
              'mt-0.5 block truncate text-[12px] font-medium',
              selectedClass.teacherProfileId ? 'text-slate-600' : 'text-amber-900',
            ]"
          >
            {{ t('scheduling.classAvailablePrefix') }}
            <span class="font-bold text-indigo-700">{{ selectedClass.unscheduledCount }}</span>
            {{ t('scheduling.lessonUnit') }} ·
            {{
              selectedClass.teacherDisplayName
                ? t('scheduling.leadTeacherWithName', { name: selectedClass.teacherDisplayName })
                : t('scheduling.leadTeacherAssignHint')
            }}
          </span>
        </span>
        <span class="shrink-0 text-[12px] font-semibold text-indigo-600">
          {{ t('scheduling.contextSwitchBtn') }}
        </span>
      </button>

      <button
        v-else
        type="button"
        data-testid="context-card-empty"
        class="mt-1.5 flex w-full items-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-2 py-1.5 text-left transition active:scale-[0.995]"
        :aria-label="t('scheduling.contextEmptyTitle')"
        @click="contextSheetVisible = true"
      >
        <span
          class="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-slate-200 bg-white text-slate-500"
        >
          <t-icon name="user-add" size="16px" />
        </span>
        <span class="min-w-0 flex-1">
          <span class="block truncate text-[14px] font-bold text-slate-900">
            {{ t('scheduling.contextEmptyTitle') }}
          </span>
          <span class="mt-0.5 block truncate text-[12px] font-medium text-slate-600">
            {{ t('scheduling.contextEmptyDesc') }}
          </span>
        </span>
        <span class="shrink-0 text-[12px] font-semibold text-indigo-600">
          {{ t('scheduling.contextSelectBtn') }}
        </span>
      </button>

      <!-- 3. Week Toggle + Date Range + Tomorrow Rule Notice -->
      <div class="mt-1.5 flex items-center justify-between gap-2">
        <div class="inline-flex rounded-lg bg-slate-100 p-0.5">
          <button
            type="button"
            data-testid="week-toggle-0"
            :aria-pressed="weekOffset === 0"
            :class="[
              'h-6 rounded-md px-3 text-[12px] font-semibold transition',
              weekOffset === 0
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900',
            ]"
            @click="switchWeek(0)"
          >
            {{ t('scheduling.thisWeek') }}
          </button>
          <button
            type="button"
            data-testid="week-toggle-1"
            :aria-pressed="weekOffset === 1"
            :class="[
              'h-6 rounded-md px-3 text-[12px] font-semibold transition',
              weekOffset === 1
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900',
            ]"
            @click="switchWeek(1)"
          >
            {{ t('scheduling.nextWeek') }}
          </button>
        </div>
        <span class="text-[12px] font-medium text-slate-600">
          {{ weekRange.shortRange }}
        </span>
      </div>
      <p
        v-if="weekOffset === 0"
        data-testid="this-week-tomorrow-notice"
        class="mt-0.5 text-[11px] font-medium text-slate-500"
      >
        {{ t('scheduling.thisWeekTomorrowNotice') }}
      </p>

      <!-- 4. Original Price Tier Pills -->
      <div
        class="mt-1.5 flex items-start gap-1.5"
        :aria-label="t('scheduling.priceTierFilterLabel')"
      >
        <span class="shrink-0 pt-1 text-[12px] font-medium leading-4 text-slate-600">
          {{ t('scheduling.priceTierFilterLabel') }}
        </span>
        <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1">
          <button
            v-for="opt in priceTierOptions"
            :key="opt.value"
            type="button"
            :data-testid="`price-pill-${opt.value}`"
            :aria-pressed="priceFilter === opt.value"
            :class="[
              'h-6 shrink-0 rounded-full px-2.5 text-[11px] transition',
              priceFilter === opt.value
                ? 'bg-slate-900 font-semibold text-white'
                : 'bg-slate-100 font-medium text-slate-600 hover:bg-slate-200/80',
            ]"
            @click="setPriceFilter(opt.value)"
          >
            {{ opt.label }}
          </button>
        </div>
      </div>

      <!-- 5. Period Window Pills (4 Fixed Periods, Default evening, NO All) -->
      <div
        class="mt-1.5 flex h-6 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        :aria-label="t('scheduling.periodFilterLabel')"
      >
        <span class="shrink-0 text-[12px] font-medium text-slate-600">
          {{ t('scheduling.periodFilterLabel') }}
        </span>
        <button
          v-for="pKey in PERIOD_ORDER"
          :key="pKey"
          type="button"
          :data-testid="`period-pill-${pKey}`"
          :aria-pressed="periodKey === pKey"
          :class="[
            'h-6 shrink-0 rounded-full px-2.5 text-[11px] transition',
            periodKey === pKey
              ? 'bg-slate-900 font-semibold text-white'
              : 'bg-slate-100 font-medium text-slate-600 hover:bg-slate-200/80',
          ]"
          @click="setPeriodKey(pKey)"
        >
          {{ t(`scheduling.periods.${pKey}`) }}
        </button>
      </div>

      <!-- 6. Summary + Legend + Zero-Free Hidden Count -->
      <div class="mt-1.5 flex items-center justify-between gap-2">
        <p class="min-w-0 truncate text-[12px] font-medium text-slate-600">
          {{ t('scheduling.summaryTeachersOpen', { count: totalTeachers }) }}
        </p>
        <span
          class="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[12px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200"
        >
          {{ t(`scheduling.periods.${periodKey}`) }}
        </span>
      </div>
      <div class="mt-0.5 flex items-center gap-x-2 text-[12px] font-medium text-slate-600">
        <span class="flex items-center gap-1">
          <span class="h-1.5 w-3 rounded-[1px] bg-emerald-500" />
          <span>{{ t('scheduling.legendOpen') }}</span>
        </span>
        <span class="flex items-center gap-1">
          <span class="h-1.5 w-3 rounded-[1px] bg-slate-200" />
          <span>{{ t('scheduling.legendBusy') }}</span>
        </span>
        <span
          v-if="hiddenZeroFreeCount > 0"
          data-testid="zero-free-hidden"
          class="ml-auto truncate text-slate-500"
        >
          {{ t('scheduling.hiddenZeroFree', { count: hiddenZeroFreeCount }) }}
        </span>
      </div>

      <!-- Error / Loading -->
      <div
        v-if="pageError"
        role="alert"
        class="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] font-medium text-rose-700"
      >
        {{ pageError }}
      </div>

      <div
        v-if="loading"
        class="mt-3 rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-8 text-center text-[13px] text-slate-600"
      >
        {{ t('common.loading') }}
      </div>

      <template v-else>
        <!-- 7. Sticky Matrix Header -->
        <div
          v-if="visibleTeachers.length > 0"
          data-testid="sticky-matrix-header"
          class="sticky top-0 z-10 mt-1.5 flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white/95 px-2 py-1 backdrop-blur-sm"
        >
          <div class="flex min-w-0 flex-1 items-center gap-1">
            <template v-if="hasHighlight">
              <span class="truncate text-[12px] font-bold text-indigo-700">
                {{ t('scheduling.focusPrefix', { parts: focusPartsText }) }}
              </span>
              <button
                type="button"
                data-testid="clear-highlight-btn"
                class="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[12px] font-semibold text-slate-600 hover:bg-slate-200"
                @click="clearHighlights"
              >
                {{ t('scheduling.focusClear') }}
              </button>
            </template>
            <span v-else class="truncate text-[12px] font-medium text-slate-500">
              {{ t('scheduling.focusHint') }}
            </span>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            <span class="w-9 shrink-0 pr-0.5 text-right text-[11px] font-medium text-slate-600">
              {{ t('scheduling.matrixPeriodCol') }}
            </span>
            <div class="grid grid-cols-7 gap-px">
              <button
                v-for="(dayLabel, dayIdx) in weekdaysShort"
                :key="dayIdx"
                type="button"
                :data-testid="`day-header-${dayIdx}`"
                :aria-pressed="highlightDay === dayIdx"
                :class="[
                  'flex h-5 w-4 items-center justify-center rounded text-[11px] font-bold transition',
                  highlightDay === dayIdx
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-indigo-50 hover:text-indigo-700',
                ]"
                @click="toggleHighlightDay(dayIdx)"
              >
                {{ dayLabel }}
              </button>
            </div>
          </div>
        </div>

        <!-- 8. Teacher Cards List or Empty State -->
        <section
          v-if="visibleTeachers.length > 0"
          class="mt-1 space-y-1"
          :aria-label="t('scheduling.boardTitle')"
        >
          <AvailabilityTeacherCard
            v-for="entry in visibleTeachers"
            :key="entry.teacher.teacherId"
            :teacher="entry.teacher"
            :dates="weekRange.dates"
            :period-key="periodKey"
            :week-offset="weekOffset"
            :role="boardRole"
            :my-monitor-profile-id="myMonitorProfileId"
            :target-student-tier="targetStudentTier"
            :is-focused="focusTeacherId === entry.teacher.teacherId"
            :highlight-day="highlightDay"
            :highlight-hour="highlightHour"
            :selected-student-active="Boolean(selectedStudent)"
            :show-calendar-action="boardRole !== 'parent' && !renewalModeActive"
            @select-teacher="openTeacherCalendar"
            @open-calendar="openTeacherSchedule"
            @toggle-hour="toggleHighlightHour"
          />
        </section>

        <div
          v-else
          data-testid="empty-teachers-state"
          class="mt-3 rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 px-4 py-8 text-center"
        >
          <div
            class="mx-auto grid h-11 w-11 place-items-center rounded-2xl border border-slate-200 bg-white text-slate-500"
          >
            <t-icon name="search" size="20px" />
          </div>
          <p class="mt-2 text-[14px] font-bold text-slate-900">
            {{ t('scheduling.emptyTitle') }}
          </p>
          <p class="mt-1 text-[12px] font-medium text-slate-600">
            {{ t('scheduling.emptyHint') }}
          </p>
        </div>

        <!-- 9. Pagination / Cap Box + Footer Hint -->
        <template v-if="totalTeachers > 0">
          <p
            v-if="totalTeachers <= BOARD_PAGE_STEP"
            class="mt-2 text-center text-[12px] font-medium text-slate-500"
          >
            {{ t('scheduling.allShown', { count: visibleCount }) }}
          </p>
          <div
            v-else-if="visibleCount >= BOARD_MAX_SHOWN"
            data-testid="cap-reached-box"
            class="mt-2 rounded-lg border border-slate-300 bg-slate-50/70 px-3 py-1.5 text-center text-[12px] font-medium leading-relaxed text-slate-600"
          >
            <span class="font-bold text-slate-800">
              {{ t('scheduling.capReachedTitle', { count: visibleCount }) }}
            </span>
            <span>{{ t('scheduling.capReachedSub') }}</span>
            <br />
            <span>{{ t('scheduling.capReachedHint') }}</span>
          </div>
          <p
            v-else-if="visibleCount >= totalTeachers"
            class="mt-2 text-center text-[12px] font-medium text-slate-500"
          >
            {{ t('scheduling.allShown', { count: visibleCount }) }}
          </p>
          <button
            v-else
            type="button"
            data-testid="load-more-btn"
            class="mt-2 flex h-9 w-full items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white text-[14px] font-semibold text-slate-800 transition hover:bg-slate-50 active:bg-slate-100"
            @click="loadMoreTeachers"
          >
            <t-icon name="chevron-down" size="16px" />
            <span>{{ t('scheduling.loadMoreBtn') }}</span>
            <span class="text-[12px] font-medium text-slate-500">
              {{
                t('scheduling.loadMoreCount', {
                  shown: visibleCount,
                  limit: BOARD_MAX_SHOWN,
                })
              }}
            </span>
          </button>
        </template>

        <p class="mt-2 text-center text-[12px] font-medium leading-relaxed text-slate-500">
          {{ t('scheduling.footerNotice') }}
        </p>
      </template>
    </div>

    <!-- Shared Context Sheet -->
    <AvailabilityContextSheet
      v-model:visible="contextSheetVisible"
      :role="boardRole"
      :students="activeContextStudents"
      :classes="contextClasses"
      :selected-kind="selectedKind"
      :selected-id="selectedContextId"
      :search-loading="contextSearchLoading"
      @select-student="handleSelectStudent"
      @select-class="handleSelectClass"
      @clear-context="handleClearContext"
      @search-query="handleContextSearchQuery"
    />

    <!-- Shared Rules Sheet -->
    <AvailabilityRulesSheet v-model:visible="rulesSheetVisible" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watchEffect } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import { usePageHeaderStore } from '../../stores/pageHeader';
import {
  getAvailabilityBoard,
  getAvailabilityContexts,
  type AvailabilityBoardDto,
  type AvailabilityContextClassDto,
  type AvailabilityContextStudentDto,
  type AvailabilityTeacherSummary,
} from '../../api/scheduling';
import { usePriceTierStore } from '../../stores/priceTier';
import { formatPriceTierIconOnly } from '../../utils/priceTierDisplay';
import { getOrderDetail } from '../../api/orders';
import { parseApiFormError } from '../../utils/apiError';
import {
  BOARD_MAX_SHOWN,
  BOARD_PAGE_STEP,
  computeVisibleCount,
  formatStudentTierSummary,
  getStudentPrimaryTierPoints,
  getUtc8WeekRange,
  PERIOD_ORDER,
  pickDefaultPriceTierForStudent,
  resolveUiLocale,
  sortAndFilterTeachers,
  type PeriodKey,
} from '../../utils/availabilityBoard';
import AvailabilityContextSheet from '../../components/scheduling/AvailabilityContextSheet.vue';
import AvailabilityRulesSheet from '../../components/scheduling/AvailabilityRulesSheet.vue';
import AvailabilityTeacherCard from '../../components/scheduling/AvailabilityTeacherCard.vue';

const { t, tm, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const pageHeaderStore = usePageHeaderStore();

const boardRole = computed<'admin' | 'monitor' | 'parent'>(() => {
  if (authStore.primaryRole === 'admin') return 'admin';
  if (authStore.primaryRole === 'monitor') return 'monitor';
  return 'parent';
});

const myMonitorProfileId = computed(() => authStore.dreamContext?.monitorProfile?.id ?? null);

const weekOffset = ref<0 | 1>(route.query.weekOffset === '1' ? 1 : 0);
const periodKey = ref<PeriodKey>('evening');
const priceFilter = ref<string>('all');
const shown = ref<number>(BOARD_PAGE_STEP);
const focusTeacherId = ref<string>(
  typeof route.query.focusTeacherId === 'string' ? route.query.focusTeacherId : ''
);
const renewalOrderId = ref<string>(
  typeof route.query.renewalOrderId === 'string' ? route.query.renewalOrderId : ''
);
const renewalStudentProfileId = ref<string>('');
const renewalModeActive = computed(() => Boolean(renewalOrderId.value));
const highlightDay = ref<number | null>(null);
const highlightHour = ref<number | null>(null);

const contextSheetVisible = ref(false);
const rulesSheetVisible = ref(false);

const loading = ref(false);
const pageError = ref('');
const board = ref<AvailabilityBoardDto | null>(null);

const baseStudents = ref<AvailabilityContextStudentDto[]>([]);
const remoteStudents = ref<AvailabilityContextStudentDto[] | null>(null);
const contextClasses = ref<AvailabilityContextClassDto[]>([]);
const contextSearchLoading = ref(false);

const selectedStudent = ref<AvailabilityContextStudentDto | null>(null);
const selectedClass = ref<AvailabilityContextClassDto | null>(null);
const adminTierPoints = ref<number[]>([]);

const weekRange = computed(() => getUtc8WeekRange(weekOffset.value));

watchEffect(() => {
  const weekLabel = weekOffset.value === 0 ? t('scheduling.thisWeek') : t('scheduling.nextWeek');
  pageHeaderStore.setOverride({
    title: t('scheduling.boardTitle'),
    subtitle: `${weekLabel} ${weekRange.value.shortRange} · ${t('scheduling.headerStepSubtitle')}`,
    showBack: true,
    hideBottomTabs: true,
    rightAction: {
      label: t('scheduling.rulesBtn'),
      icon: 'info-circle',
      onClick: () => {
        rulesSheetVisible.value = true;
      },
    },
    onBack: () => {
      const backPath =
        typeof window !== 'undefined' && typeof window.history.state?.back === 'string'
          ? window.history.state.back
          : '';
      if (backPath && !backPath.includes('from=availability')) {
        router.back();
      } else {
        void router.replace('/');
      }
    },
  });
});

onUnmounted(() => {
  pageHeaderStore.reset();
});

const activeContextStudents = computed(() => remoteStudents.value ?? baseStudents.value);

const selectedKind = computed<'NONE' | 'STUDENT' | 'CLASS'>(() => {
  if (selectedStudent.value) return 'STUDENT';
  if (selectedClass.value) return 'CLASS';
  return 'NONE';
});

const selectedContextId = computed(() => {
  if (selectedStudent.value) return selectedStudent.value.id;
  if (selectedClass.value) return selectedClass.value.id;
  return '';
});

const targetStudentTier = computed(() => getStudentPrimaryTierPoints(selectedStudent.value));

const studentTierSummaryText = computed(() => {
  if (!selectedStudent.value) return '';
  const hasAny = Object.values(selectedStudent.value.tiersByPrice).some((count) => count > 0);
  if (!hasAny) return t('scheduling.noUnscheduledLessons');
  return formatStudentTierSummary(selectedStudent.value.tiersByPrice, resolveUiLocale(locale.value));
});

const availableTierPoints = computed<number[]>(() => {
  if (adminTierPoints.value.length > 0) {
    return adminTierPoints.value;
  }
  const fromTeachers = new Set<number>();
  for (const teacher of board.value?.teachers ?? []) {
    if (teacher.priceTierPoints !== null) {
      fromTeachers.add(teacher.priceTierPoints);
    }
  }
  if (fromTeachers.size > 0) {
    return [...fromTeachers].sort((a, b) => a - b);
  }
  return [16, 18, 21];
});

const priceTierOptions = computed(() => [
  { value: 'all', label: t('scheduling.allPriceTiers') },
  ...availableTierPoints.value.map((points) => ({
    value: String(points),
    label: formatPriceTierIconOnly(points),
  })),
]);

const weekdaysShort = computed(() => tm('scheduling.weekdaysShort') as string[]);
const weekdaysFull = computed(() => tm('scheduling.weekdaysFull') as string[]);

const sortedResult = computed(() =>
  sortAndFilterTeachers({
    teachers: board.value?.teachers ?? [],
    dates: weekRange.value.dates,
    periodKey: periodKey.value,
    priceFilter: priceFilter.value,
    selectedStudent: selectedStudent.value,
    selectedClass: selectedClass.value,
  })
);

const totalTeachers = computed(() => sortedResult.value.visible.length);
const hiddenZeroFreeCount = computed(() => sortedResult.value.hiddenCount);
const visibleCount = computed(() => computeVisibleCount(shown.value, totalTeachers.value));
const visibleTeachers = computed(() => sortedResult.value.visible.slice(0, visibleCount.value));

const hasHighlight = computed(() => highlightDay.value !== null || highlightHour.value !== null);

const focusPartsText = computed(() => {
  const parts: string[] = [];
  if (highlightDay.value !== null) {
    parts.push(weekdaysFull.value[highlightDay.value] ?? '');
  }
  if (highlightHour.value !== null) {
    parts.push(`${String(highlightHour.value).padStart(2, '0')}:00`);
  }
  return parts.filter(Boolean).join(' · ');
});

async function loadBoard(): Promise<void> {
  loading.value = true;
  pageError.value = '';
  try {
    const mode: 'TEMP' | 'GROUP' = selectedClass.value ? 'GROUP' : 'TEMP';
    board.value = await getAvailabilityBoard({
      dateFrom: weekRange.value.dateFrom,
      dateTo: weekRange.value.dateTo,
      mode,
      studentProfileId: selectedStudent.value?.id,
      classId: selectedClass.value?.id,
    });
  } catch (err: unknown) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
  }
}

async function loadInitialContextsAndTiers(): Promise<void> {
  const contexts = await getAvailabilityContexts().catch(() => ({
    students: [],
    classes: [],
    activePriceTiers: [],
  }));

  baseStudents.value = contexts.students;
  contextClasses.value = contexts.classes;

  let activePoints = [...(contexts.activePriceTiers ?? [])]
    .filter((pts) => typeof pts === 'number' && Number.isFinite(pts))
    .sort((a, b) => a - b);

  if (activePoints.length === 0) {
    const priceTierStore = usePriceTierStore();
    await priceTierStore.ensureLoaded().catch(() => []);
    activePoints = priceTierStore.activeTiers.map((tier) => tier.points);
  }
  adminTierPoints.value = activePoints;

  const qStudentId =
    typeof route.query.studentProfileId === 'string' ? route.query.studentProfileId : '';
  const qClassId = typeof route.query.classId === 'string' ? route.query.classId : '';

  if (qStudentId) {
    const found = contexts.students.find((s) => s.id === qStudentId) ?? null;
    if (found) {
      selectedStudent.value = found;
      selectedClass.value = null;
      priceFilter.value = pickDefaultPriceTierForStudent(found, activePoints.length ? activePoints : undefined);
      return;
    }
  }

  if (qClassId) {
    const found = contexts.classes.find((c) => c.id === qClassId) ?? null;
    if (found) {
      selectedClass.value = found;
      selectedStudent.value = null;
      priceFilter.value = availableTierPoints.value.includes(found.feePointsPerLesson)
        ? String(found.feePointsPerLesson)
        : 'all';
      return;
    }
  }

  priceFilter.value = pickDefaultPriceTierForStudent(
    null,
    activePoints.length ? activePoints : undefined
  );
}

function switchWeek(nextOffset: 0 | 1): void {
  if (weekOffset.value === nextOffset) return;
  weekOffset.value = nextOffset;
  shown.value = BOARD_PAGE_STEP;
  highlightDay.value = null;
  highlightHour.value = null;
  void loadBoard();
}

function setPriceFilter(nextPrice: string): void {
  priceFilter.value = nextPrice;
  shown.value = BOARD_PAGE_STEP;
}

function setPeriodKey(nextPeriod: PeriodKey): void {
  periodKey.value = nextPeriod;
  shown.value = BOARD_PAGE_STEP;
  highlightHour.value = null;
}

function toggleHighlightDay(dayIdx: number): void {
  highlightDay.value = highlightDay.value === dayIdx ? null : dayIdx;
}

function toggleHighlightHour(hour: number): void {
  highlightHour.value = highlightHour.value === hour ? null : hour;
}

function clearHighlights(): void {
  highlightDay.value = null;
  highlightHour.value = null;
}

function loadMoreTeachers(): void {
  shown.value = Math.min(BOARD_MAX_SHOWN, shown.value + BOARD_PAGE_STEP);
}

function handleSelectStudent(student: AvailabilityContextStudentDto): void {
  selectedStudent.value = student;
  selectedClass.value = null;
  priceFilter.value = pickDefaultPriceTierForStudent(student, availableTierPoints.value);
  shown.value = BOARD_PAGE_STEP;
  contextSheetVisible.value = false;
  void loadBoard();
}

function handleSelectClass(cls: AvailabilityContextClassDto): void {
  selectedClass.value = cls;
  selectedStudent.value = null;
  priceFilter.value = availableTierPoints.value.includes(cls.feePointsPerLesson)
    ? String(cls.feePointsPerLesson)
    : 'all';
  shown.value = BOARD_PAGE_STEP;
  contextSheetVisible.value = false;
  void loadBoard();
}

function handleClearContext(): void {
  selectedStudent.value = null;
  selectedClass.value = null;
  priceFilter.value = pickDefaultPriceTierForStudent(null, availableTierPoints.value);
  shown.value = BOARD_PAGE_STEP;
  contextSheetVisible.value = false;
  void loadBoard();
}

let contextSearchSeq = 0;

async function handleContextSearchQuery(query: string): Promise<void> {
  const seq = ++contextSearchSeq;
  if (!query) {
    remoteStudents.value = null;
    contextSearchLoading.value = false;
    return;
  }
  contextSearchLoading.value = true;
  try {
    const res = await getAvailabilityContexts(query);
    if (seq === contextSearchSeq) {
      remoteStudents.value = res.students;
    }
  } catch {
    if (seq === contextSearchSeq) {
      remoteStudents.value = null;
    }
  } finally {
    if (seq === contextSearchSeq) {
      contextSearchLoading.value = false;
    }
  }
}

async function loadRenewalOrderContext(): Promise<void> {
  if (!renewalOrderId.value) return;
  try {
    const detail = await getOrderDetail(renewalOrderId.value);
    const order = detail.order;
    // Group renewal goes straight to the group calendar; the board is 1v1-only.
    if (order.orderKind !== 'ONE_ON_ONE') {
      const foundClass =
        contextClasses.value.find((item) => item.id === order.classId) ?? null;
      if (foundClass) {
        selectedClass.value = foundClass;
        selectedStudent.value = null;
      }
      return;
    }
    renewalStudentProfileId.value = order.studentProfileId ?? '';
    if (!renewalStudentProfileId.value) return;
    const found =
      baseStudents.value.find((student) => student.id === renewalStudentProfileId.value) ??
      remoteStudents.value?.find(
        (student) => student.id === renewalStudentProfileId.value
      ) ??
      null;
    if (found) {
      selectedStudent.value = found;
      selectedClass.value = null;
      priceFilter.value = pickDefaultPriceTierForStudent(found, availableTierPoints.value);
    }
  } catch (err: unknown) {
    pageError.value = parseApiFormError(err).summary;
  }
}

function openTeacherSchedule(teacher: AvailabilityTeacherSummary): void {
  void router.push({
    path: '/calendar',
    query: {
      teacherId: teacher.teacherId,
      weekOffset: String(weekOffset.value),
      from: 'availability-calendar',
    },
  });
}

function openTeacherCalendar(teacher: AvailabilityTeacherSummary): void {
  if (renewalModeActive.value) {
    const studentId = renewalStudentProfileId.value || selectedStudent.value?.id || '';
    void router.push({
      path: '/calendar',
      query: {
        renewalOrderId: renewalOrderId.value,
        teacherId: teacher.teacherId,
        mode: 'FIXED',
        ...(studentId ? { studentProfileId: studentId } : {}),
      },
    });
    return;
  }

  const mode = selectedClass.value
    ? selectedClass.value.unscheduledCount > 0 && selectedClass.value.unscheduledCount < 4
      ? 'GROUP_MAKEUP'
      : 'GROUP'
    : 'TEMP';

  void router.push({
    path: '/calendar',
    query: {
      teacherId: teacher.teacherId,
      weekOffset: String(weekOffset.value),
      from: 'availability',
      mode,
      ...(selectedStudent.value ? { studentProfileId: selectedStudent.value.id } : {}),
      ...(selectedClass.value ? { classId: selectedClass.value.id } : {}),
    },
  });
}

onMounted(async () => {
  await loadInitialContextsAndTiers();
  await loadRenewalOrderContext();
  await loadBoard();
});
</script>
