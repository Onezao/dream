<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import {
  DreamButton,
  DreamCard,
  DreamFilterPills,
  type DreamCardVariant,
  type DreamFilterOption,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  batchReleaseSalaryReports,
  listSalaryReports,
  type TeacherSalaryReportDto,
  type TeacherSalaryReportStatus,
} from '../../api/finance';

const { t } = useI18n();
const router = useRouter();
const authStore = useAuthStore();

const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const isPermanentSuperAdmin = computed(() => Boolean(authStore.isPermanentPrimary));

const loading = ref(false);
const pageError = ref('');
const reports = ref<TeacherSalaryReportDto[]>([]);
const statusFilter = ref<string>('ALL');
const onlyIrregular = ref(false);
const releasing = ref(false);

const statusOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('m5.filterSalaryAll') },
  { value: 'DRAFT_REVIEW', label: t('m5.filterDraftReview') },
  { value: 'READY_TO_PAY', label: t('m5.filterReadyToPay') },
  { value: 'PAID', label: t('m5.filterPaid') },
]);

const draftReportIds = computed(() =>
  reports.value.filter((r) => r.status === 'DRAFT_REVIEW').map((r) => r.id)
);

function cardVariantForReport(report: TeacherSalaryReportDto): DreamCardVariant {
  if (report.hasIrregularWarning && report.status !== 'PAID') return 'amber';
  return 'neutral';
}

function statusLabel(status: TeacherSalaryReportStatus): string {
  switch (status) {
    case 'DRAFT_REVIEW':
      return t('m5.filterDraftReview');
    case 'READY_TO_PAY':
      return t('m5.filterReadyToPay');
    case 'PAID':
      return t('m5.filterPaid');
  }
}

async function fetchReports(): Promise<void> {
  loading.value = true;
  pageError.value = '';
  try {
    reports.value = await listSalaryReports({
      status:
        statusFilter.value === 'ALL'
          ? undefined
          : (statusFilter.value as TeacherSalaryReportStatus),
      onlyIrregular: onlyIrregular.value || undefined,
    });
  } catch (err) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
  }
}

onMounted(fetchReports);
watch([statusFilter, onlyIrregular], fetchReports);

async function handleBatchRelease(): Promise<void> {
  if (!isPermanentSuperAdmin.value || draftReportIds.value.length === 0) return;
  releasing.value = true;
  pageError.value = '';
  try {
    await batchReleaseSalaryReports(draftReportIds.value);
    await fetchReports();
  } catch (err) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    releasing.value = false;
  }
}

function goDetail(id: string): void {
  void router.push(`/finance/salary-reports/${id}`);
}
</script>

<template>
  <div class="min-h-screen bg-slate-50 pb-16">
    <div class="mx-auto max-w-2xl px-4 py-4 space-y-3.5">
      <!-- Ordinary Admin Read-Only Notice -->
      <div
        v-if="isAdmin && !isPermanentSuperAdmin"
        class="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[12px] text-slate-600"
      >
        {{ t('m5.readonlyAdminHint') }}
      </div>

      <!-- Filter Bar & Permanent Super Admin Batch Release -->
      <div class="space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <DreamFilterPills v-model="statusFilter" :options="statusOptions" size="md" />
          <button
            v-if="isAdmin"
            type="button"
            :class="[
              'h-8 rounded-full px-3 text-[12px] font-semibold transition',
              onlyIrregular
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80',
            ]"
            @click="onlyIrregular = !onlyIrregular"
          >
            {{ t('m5.filterIrregularOnly') }}
          </button>
        </div>

        <div v-if="isPermanentSuperAdmin && draftReportIds.length > 0" class="flex justify-end">
          <DreamButton variant="primary" :loading="releasing" @click="handleBatchRelease">
            {{ t('m5.batchRelease', { count: draftReportIds.length }) }}
          </DreamButton>
        </div>
      </div>

      <div
        v-if="pageError"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-700"
      >
        {{ pageError }}
      </div>

      <div v-if="loading" class="py-12 text-center text-[13px] text-slate-500">
        {{ t('common.loading') }}
      </div>

      <div
        v-else-if="reports.length === 0"
        class="rounded-2xl border border-slate-200/80 bg-white px-4 py-10 text-center text-[13px] text-slate-500"
      >
        {{ t('m5.emptySalaryReports') }}
      </div>

      <div v-else class="space-y-3">
        <DreamCard
          v-for="report in reports"
          :key="report.id"
          :variant="cardVariantForReport(report)"
          class="cursor-pointer transition hover:border-slate-300"
          @click="goDetail(report.id)"
        >
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="font-mono text-[13px] font-bold text-slate-900">
                  {{ report.reportNo }}
                </span>
                <span
                  v-if="report.hasIrregularWarning"
                  class="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800"
                >
                  {{ t('m5.irregularWarningTag') }}
                </span>
              </div>
              <p class="mt-0.5 text-[12px] text-slate-600">
                {{ report.isoWeekCode }} ({{ report.weekStartDate }} ~ {{ report.weekEndDate }})
              </p>
            </div>
            <span
              class="shrink-0 rounded-full border border-slate-200/80 bg-white/80 px-2.5 py-1 text-[11px] font-bold text-slate-800"
            >
              {{ statusLabel(report.status) }}
            </span>
          </div>

          <div class="mt-3 grid grid-cols-3 gap-2 border-t border-slate-200/70 pt-2.5 text-[12px]">
            <div>
              <div class="text-slate-500">{{ t('m5.actualAttendanceTotal') }}</div>
              <div class="font-bold tabular-nums text-slate-900">
                {{ t('m5.slotCountUnit', { count: report.actualAttendanceTotalCount }) }}
              </div>
            </div>
            <div>
              <div class="text-slate-500">{{ t('m5.payoutSettlementTotal') }}</div>
              <div class="font-bold tabular-nums text-indigo-700">
                {{ t('m5.slotCountUnit', { count: report.payoutSettlementTotalCount }) }}
              </div>
            </div>
            <!-- Trial total physically hidden for ordinary admins & teachers -->
            <div v-if="isPermanentSuperAdmin" class="text-right">
              <div class="text-slate-500">{{ t('m5.trialTotalLabel') }}</div>
              <div class="font-bold tabular-nums text-slate-900">
                {{
                  report.trialTotalPoints !== null && report.trialTotalPoints !== undefined
                    ? t('m5.pointsUnit', { points: report.trialTotalPoints })
                    : '—'
                }}
              </div>
            </div>
          </div>
        </DreamCard>
      </div>
    </div>
  </div>
</template>
