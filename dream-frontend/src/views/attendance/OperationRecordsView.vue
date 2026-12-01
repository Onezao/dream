<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import {
  DreamButton,
  DreamCard,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamRoleBanner,
  type DreamSelectOption,
  type WorkspaceRole,
} from '../../components/ui';
import {
  listOperationRecords,
  type OperationRecordItem,
} from '../../api/attendance';
import { listAdminMonitors } from '../../api/staff';
import { parseApiFormError } from '../../utils/apiError';

const { t } = useI18n();
const router = useRouter();
const authStore = useAuthStore();

const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const bannerRole = computed<WorkspaceRole>(() => (isAdmin.value ? 'admin' : 'monitor'));

const actionTypeFilter = ref<string>('ALL');
const selectedMonitorId = ref<string>('');
const monitorOptions = ref<DreamSelectOption[]>([]);

const loading = ref(false);
const loadingMore = ref(false);
const pageError = ref('');
const items = ref<OperationRecordItem[]>([]);
const page = ref(1);
const pageSize = 20;
const hasMore = ref(false);

const actionFilterOptions = computed(() => [
  { value: 'ALL', label: t('m3b.operationRecordsFilterAll') },
  { value: 'ONE_ON_ONE_LEAVE', label: t('m3b.operationRecordsFilterLeave') },
  { value: 'ASSIGN_SUB', label: t('m3b.operationRecordsFilterSub') },
  { value: 'MARK_TEACHER_ABSENT', label: t('m3b.operationRecordsFilterAttendance') },
  { value: 'CHANGE_STUDENT', label: t('m3b.operationRecordsFilterChangeStudent') },
]);

async function loadMonitorOptions(): Promise<void> {
  if (!isAdmin.value) return;
  try {
    const monitors = await listAdminMonitors();
    monitorOptions.value = [
      { value: '', label: t('m3b.operationRecordsAllMonitors') },
      ...monitors.map((m) => ({
        value: m.accountId,
        label: m.displayName,
      })),
    ];
  } catch {
    monitorOptions.value = [];
  }
}

async function fetchRecords(reset = true): Promise<void> {
  if (reset) {
    page.value = 1;
    loading.value = true;
  } else {
    loadingMore.value = true;
  }
  pageError.value = '';
  try {
    const res = await listOperationRecords({
      monitorId: isAdmin.value && selectedMonitorId.value ? selectedMonitorId.value : undefined,
      actionType: actionTypeFilter.value === 'ALL' ? undefined : actionTypeFilter.value,
      page: page.value,
      pageSize,
    });
    if (reset) {
      items.value = res.items;
    } else {
      items.value = [...items.value, ...res.items];
    }
    hasMore.value = res.items.length >= pageSize;
  } catch (err: unknown) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
    loadingMore.value = false;
  }
}

function loadMore(): void {
  if (loadingMore.value || !hasMore.value) return;
  page.value += 1;
  fetchRecords(false);
}

function isCrossHighTier(rec: OperationRecordItem): boolean {
  return Boolean(rec.contextJson && rec.contextJson.isCrossHighTier === true);
}

function formatCreatedAt(val: string): string {
  if (!val) return '';
  return val.slice(0, 16).replace('T', ' ');
}

watch([actionTypeFilter, selectedMonitorId], () => {
  fetchRecords(true);
});

onMounted(() => {
  loadMonitorOptions();
  fetchRecords(true);
});
</script>

<template>
  <div class="min-h-screen bg-slate-50 pb-20">
    <DreamRoleBanner
      :role="bannerRole"
      :title="t('m3b.operationRecordsTitle')"
      :subtitle="isAdmin ? t('m3b.operationRecordsDescAdmin') : t('m3b.operationRecordsDescMonitor')"
      show-back
      @back="router.back()"
    />

    <div class="mx-auto max-w-3xl space-y-3 px-3 py-3">
      <div class="rounded-2xl border border-slate-200 bg-white p-3 space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[12px] font-bold text-slate-700">{{ t('m3b.operationRecordsTitle') }}</span>
          <span class="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
            <t-icon name="lock" size="12px" />
            {{ t('m3b.operationRecordsReadonly') }}
          </span>
        </div>

        <DreamFilterPills
          v-model="actionTypeFilter"
          :options="actionFilterOptions"
          size="md"
        />

        <div v-if="isAdmin && monitorOptions.length > 0" class="pt-1">
          <DreamDrawerSelect
            v-model="selectedMonitorId"
            :options="monitorOptions"
            :placeholder="t('m3b.operationRecordsAllMonitors')"
            :drawer-title="t('m3b.operationRecordsAllMonitors')"
            variant="pill"
            allow-reset
          />
        </div>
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
          class="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white"
        />
      </div>

      <div v-else-if="items.length === 0" class="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-8 text-center">
        <div class="text-[14px] font-bold text-slate-900">{{ t('m3b.operationRecordsEmpty') }}</div>
        <div class="mt-1 text-[12px] text-slate-500">{{ t('m3b.operationRecordsEmptyDesc') }}</div>
      </div>

      <div v-else class="space-y-2.5">
        <DreamCard
          v-for="rec in items"
          :key="rec.id"
          :class="rec.isCrossGroupRescue ? 'border-amber-300 border-l-4 border-l-amber-500' : ''"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                {{ rec.actionType }}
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
                {{ t('m3b.operationRecordsCrossGroup', { name: rec.origOwnerName || '—' }) }}
              </span>
              <span
                v-if="isCrossHighTier(rec)"
                class="rounded-full bg-yellow-100 px-2 py-0.5 text-[11px] font-bold text-yellow-900 border border-yellow-300"
              >
                {{ t('m3b.operationRecordsCrossHigh') }}
              </span>
            </div>
            <span class="shrink-0 text-[11px] font-medium text-slate-500">
              {{ formatCreatedAt(rec.createdAt) }}
            </span>
          </div>

          <div class="mt-2 text-[14px] font-bold text-slate-900">
            {{ rec.targetSummary }}
          </div>

          <div class="mt-1.5 rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-[12px] font-medium text-slate-800">
            {{ rec.detailSummary }}
          </div>

          <div class="mt-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-500">
            <span>{{ rec.operatorName }} ({{ rec.operatorRole }})</span>
            <span v-if="rec.reason" class="truncate max-w-[220px]">{{ rec.reason }}</span>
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
      </div>
    </div>
  </div>
</template>
