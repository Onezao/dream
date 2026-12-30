<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import {
  DreamButton,
  DreamCard,
  DreamFilterPills,
  getFilterPillClasses,
} from '../../components/ui';
import {
  listOperationRecords,
  type MonitorRecordFacet,
  type OperationRecordItem,
} from '../../api/attendance';
import { parseApiFormError } from '../../utils/apiError';
import { getUtc8TodayIso } from '../../utils/availabilityBoard';
import {
  buildOperationRecordsQuery,
  formatOperationRecordCard,
  formatOperationRecordReason,
  hasOperationRecordScheduleTarget,
  resolveOperationRecordCardVariant,
  shouldShowMonitorExpand,
  visibleMonitorFacets,
  type OperationRecordCategory,
  type OperationRecordRange,
} from '../../utils/operationRecords';

const { t } = useI18n();
const authStore = useAuthStore();
const route = useRoute();
const router = useRouter();

const isAdmin = computed(() => authStore.hasAnyRole(['admin']));

const VALID_CATEGORIES = new Set(['ALL', 'SUBSTITUTION', 'LEAVE_RESCHEDULE', 'ANOMALY', 'SCHEDULING']);
const initialCategory =
  typeof route.query.category === 'string' && VALID_CATEGORIES.has(route.query.category)
    ? route.query.category
    : 'ALL';
const initialMonitorId =
  typeof route.query.monitorId === 'string'
    ? route.query.monitorId
    : typeof route.query.operatorId === 'string'
      ? route.query.operatorId
      : '';

const categoryFilter = ref<string>(initialCategory);
const timeRangeFilter = ref<OperationRecordRange>('7d');
const sortOrder = ref<'newest' | 'oldest'>('newest');
const selectedMonitorId = ref<string>(initialMonitorId);
const monitorFacets = ref<MonitorRecordFacet[]>([]);
const monitorExpanded = ref(false);

const loading = ref(false);
const loadingMore = ref(false);
const pageError = ref('');
const items = ref<OperationRecordItem[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 20;
const hasMore = ref(false);

const categoryFilterOptions = computed(() => [
  { value: 'ALL', label: t('m3b.operationRecordsCategoryAll') },
  { value: 'SUBSTITUTION', label: t('m3b.operationRecordsCategorySubstitution') },
  { value: 'LEAVE_RESCHEDULE', label: t('m3b.operationRecordsCategoryLeave') },
  { value: 'ANOMALY', label: t('m3b.operationRecordsCategoryAnomaly') },
  { value: 'SCHEDULING', label: t('m3b.operationRecordsCategoryScheduling') },
]);

async function fetchRecords(reset = true): Promise<void> {
  const requestedPage = reset ? 1 : page.value + 1;
  if (reset) {
    loading.value = true;
  } else {
    loadingMore.value = true;
  }
  pageError.value = '';
  try {
    const res = await listOperationRecords(
      buildOperationRecordsQuery({
        range: timeRangeFilter.value,
        category:
          categoryFilter.value === 'ALL'
            ? undefined
            : (categoryFilter.value as OperationRecordCategory),
        sort: sortOrder.value,
        monitorId: isAdmin.value && selectedMonitorId.value ? selectedMonitorId.value : undefined,
        page: requestedPage,
        pageSize,
        todayUtc8: getUtc8TodayIso(),
      })
    );
    if (reset) {
      items.value = res.items;
      monitorFacets.value = res.monitorFacets ?? [];
      if (!monitorFacets.value.some((f) => f.operatorId === selectedMonitorId.value)) {
        selectedMonitorId.value = '';
      }
    } else {
      items.value = [...items.value, ...res.items];
    }
    // Advance the cursor only after a successful response so a retry
    // after a failed page fetch does not skip a page.
    page.value = requestedPage;
    total.value = res.total;
    hasMore.value = items.value.length < res.total;
  } catch (err: unknown) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
    loadingMore.value = false;
  }
}

function loadMore(): void {
  if (loadingMore.value || !hasMore.value) return;
  fetchRecords(false);
}

function isCrossHighTier(rec: OperationRecordItem): boolean {
  return rec.isCrossHighTier === true;
}

function isPostStartRecord(rec: OperationRecordItem): boolean {
  return rec.isPostStart === true;
}

function hasScheduleTarget(rec: OperationRecordItem): boolean {
  return hasOperationRecordScheduleTarget(rec);
}

function goToStudent(rec: OperationRecordItem): void {
  if (!rec.navigation?.studentProfileId) return;
  router.push({
    path: isAdmin.value ? '/admin/students' : '/monitor/students',
    query: { studentProfileId: rec.navigation.studentProfileId },
  });
}

function goToClass(rec: OperationRecordItem): void {
  if (!rec.navigation?.classId) return;
  router.push({
    path: isAdmin.value ? '/admin/classes' : '/monitor/classes',
    query: { classId: rec.navigation.classId },
  });
}

function goToSchedule(rec: OperationRecordItem): void {
  const nav = rec.navigation;
  if (!nav || !hasScheduleTarget(rec)) return;
  const query: Record<string, string> = { from: 'operation-records' };
  if (nav.teacherId) query.teacherId = nav.teacherId;
  if (nav.studentProfileId) query.studentProfileId = nav.studentProfileId;
  if (nav.classId) query.classId = nav.classId;
  if (nav.lessonDate) query.lessonDate = nav.lessonDate;
  if (nav.timeslotId) query.timeslotId = nav.timeslotId;
  router.push({ path: '/calendar', query });
}

const timeRangeOptions = computed(() => [
  { value: '7d', label: t('m3b.operationRecordsRange7d') },
  { value: '30d', label: t('m3b.operationRecordsRange30d') },
  { value: 'all', label: t('m3b.operationRecordsRangeAll') },
]);

const sortOptions = computed(() => [
  { value: 'newest', label: t('m3b.operationRecordsSortNewest') },
  { value: 'oldest', label: t('m3b.operationRecordsSortOldest') },
]);

function localizeActionType(actionType: string): string {
  const key = `m3b.actionTypes.${actionType}`;
  const translated = t(key);
  return translated !== key ? translated : actionType;
}

function localizeOperatorRole(role: string): string {
  const normalized = role.toLowerCase();
  const key = `m3b.operatorRoles.${normalized}`;
  const translated = t(key);
  return translated !== key ? translated : role;
}

function resolveCardVariant(rec: OperationRecordItem): 'rose' | 'amber' | 'neutral' {
  return resolveOperationRecordCardVariant(rec);
}

function renderCard(rec: OperationRecordItem) {
  return formatOperationRecordCard(rec, t);
}

function formatCreatedAt(val: string): string {
  if (!val) return '';
  const dt = new Date(val);
  if (Number.isNaN(dt.getTime())) return val.slice(0, 16).replace('T', ' ');
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  const hh = String(dt.getHours()).padStart(2, '0');
  const min = String(dt.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function selectMonitor(operatorId: string): void {
  selectedMonitorId.value = operatorId;
}

watch([categoryFilter, timeRangeFilter, sortOrder, selectedMonitorId], () => {
  fetchRecords(true);
});

onMounted(() => {
  fetchRecords(true);
});
</script>

<template>
  <div class="min-h-screen bg-white pb-6">
    <div class="mx-auto max-w-3xl space-y-3 px-3 py-3">
      <div class="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[12px] font-bold text-slate-700">{{ t('m3b.operationRecordsTitle') }}</span>
          <span class="inline-flex items-center gap-1 rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
            <t-icon name="lock-on" size="12px" />
            {{ t('m3b.operationRecordsReadonly') }}
          </span>
        </div>
        <p class="text-[12px] text-slate-600">
          {{ isAdmin ? t('m3b.operationRecordsDescAdmin') : t('m3b.operationRecordsDescMonitor') }}
        </p>
        <p class="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600">
          {{ t('m3b.operationRecordsAppendNotice') }}
        </p>

        <DreamFilterPills
          v-model="categoryFilter"
          :options="categoryFilterOptions"
          size="md"
        />

        <div class="flex flex-wrap items-center justify-between gap-2">
          <DreamFilterPills
            v-model="timeRangeFilter"
            :options="timeRangeOptions"
            size="sm"
          />
          <DreamFilterPills
            v-model="sortOrder"
            :options="sortOptions"
            size="sm"
          />
        </div>

        <div v-if="isAdmin && monitorFacets.length > 0" class="pt-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              :aria-pressed="selectedMonitorId === ''"
              :class="getFilterPillClasses(selectedMonitorId === '', 'md')"
              @click="selectMonitor('')"
            >
              {{ t('m3b.operationRecordsAllMonitors') }}
            </button>
            <button
              v-for="facet in visibleMonitorFacets(
                monitorFacets,
                monitorExpanded,
                selectedMonitorId
              )"
              :key="facet.operatorId"
              type="button"
              :aria-pressed="selectedMonitorId === facet.operatorId"
              :class="getFilterPillClasses(selectedMonitorId === facet.operatorId, 'md')"
              @click="selectMonitor(facet.operatorId)"
            >
              {{ facet.operatorName }} {{ facet.count }}
            </button>
            <DreamButton
              v-if="shouldShowMonitorExpand(monitorFacets)"
              variant="text-link"
              @click="monitorExpanded = !monitorExpanded"
            >
              {{
                monitorExpanded
                  ? t('m3b.operationRecordsCollapseMonitors')
                  : t('m3b.operationRecordsExpandMonitors')
              }}
            </DreamButton>
          </div>
        </div>
      </div>

      <!-- Summary Count Bar -->
      <div class="flex items-center justify-between px-1 text-[12px] font-semibold text-slate-600">
        <span>{{ t('m3b.operationRecordsCount', { n: total }) }}</span>
      </div>

      <div
        v-if="pageError"
        class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-800"
      >
        {{ pageError }}
      </div>

      <div v-if="loading" class="space-y-2">
        <div
          v-for="idx in 3"
          :key="idx"
          class="h-28 animate-pulse rounded-2xl border border-slate-200 bg-slate-50"
        />
      </div>

      <div v-else-if="items.length === 0" class="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 px-5 py-8 text-center">
        <div class="text-[14px] font-bold text-slate-900">{{ t('m3b.operationRecordsEmpty') }}</div>
        <div class="mt-1 text-[12px] text-slate-600">{{ t('m3b.operationRecordsEmptyDesc') }}</div>
      </div>

      <div v-else class="space-y-2.5">
        <DreamCard
          v-for="rec in items"
          :key="rec.id"
          :variant="resolveCardVariant(rec)"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                {{ localizeActionType(rec.cardVariant || rec.actionType) }}
              </span>
              <span
                v-if="rec.isUnder3h"
                class="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700 border border-rose-200"
              >
                {{ t('m3b.operationRecordsUnder3h') }}
              </span>
              <span
                v-if="rec.isCrossGroupRescue"
                class="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900 border border-amber-300"
              >
                {{
                  rec.origOwnerName
                    ? t('m3b.operationRecordsCrossGroup', { name: rec.origOwnerName })
                    : t('m3b.operationRecordsCrossGroupNoOwner')
                }}
              </span>
              <span
                v-if="isCrossHighTier(rec)"
                class="rounded-full bg-yellow-100 px-2 py-0.5 text-[11px] font-bold text-yellow-900 border border-yellow-300"
              >
                {{ t('m3b.operationRecordsCrossHigh') }}
              </span>
              <span
                v-if="isPostStartRecord(rec)"
                class="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700 border border-rose-200"
              >
                {{ t('calendar.postStart.marker') }}
              </span>
            </div>
            <span class="shrink-0 text-[11px] font-medium text-slate-600">
              {{ formatCreatedAt(rec.createdAt) }}
            </span>
          </div>

          <div class="mt-2 text-[14px] font-bold text-slate-900">
            {{ renderCard(rec).title }}
          </div>

          <div class="mt-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-[12px] font-medium text-slate-800">
            {{ renderCard(rec).detail }}
          </div>

          <div class="mt-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-600">
            <span>{{ rec.operatorName }} ({{ localizeOperatorRole(rec.operatorRole) }})</span>
            <span v-if="formatOperationRecordReason(rec)" class="truncate max-w-[220px]">
              {{ formatOperationRecordReason(rec) }}
            </span>
          </div>

          <div
            v-if="rec.navigation && (rec.navigation.studentProfileId || rec.navigation.classId || hasScheduleTarget(rec))"
            class="mt-2 flex flex-wrap items-center gap-1.5"
          >
            <DreamButton
              v-if="rec.navigation.studentProfileId"
              variant="secondary"
              @click="goToStudent(rec)"
            >
              {{ t('m3b.operationRecordsViewStudent') }}
            </DreamButton>
            <DreamButton
              v-if="rec.navigation.classId"
              variant="secondary"
              @click="goToClass(rec)"
            >
              {{ t('m3b.operationRecordsViewClass') }}
            </DreamButton>
            <DreamButton
              v-if="hasScheduleTarget(rec)"
              variant="secondary"
              @click="goToSchedule(rec)"
            >
              {{ t('m3b.operationRecordsViewSchedule') }}
            </DreamButton>
          </div>
        </DreamCard>

        <DreamButton
          v-if="hasMore"
          variant="secondary"
          block
          :loading="loadingMore"
          @click="loadMore"
        >
          {{ t('m3b.operationRecordsLoadMore') }}
        </DreamButton>

        <div class="pt-2 text-center text-[11px] font-semibold text-slate-600">
          {{ t('m3b.operationRecordsFooterLock') }}
        </div>
      </div>
    </div>
  </div>
</template>
