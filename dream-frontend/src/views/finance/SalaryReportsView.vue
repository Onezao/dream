<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon, Toast } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import {
  DreamButton,
  DreamCard,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamModal,
  type DreamCardVariant,
  type DreamFilterOption,
  type DreamSelectOption,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import { buildRecentIsoWeekOptions, getPreviousIsoWeekBounds } from '../../utils/salaryWeek';
import {
  batchReleaseSalaryReports,
  listSalaryReports,
  markSalaryPaid,
  type TeacherSalaryReportDto,
  type TeacherSalaryReportStatus,
} from '../../api/finance';
import { getPublicTeachers, type PublicTeacherCardDto } from '../../api/staff';

const { t } = useI18n();
const router = useRouter();
const authStore = useAuthStore();

const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const isPermanentSuperAdmin = computed(() => Boolean(authStore.isPermanentPrimary));

const loading = ref(false);
const pageError = ref('');
const reports = ref<TeacherSalaryReportDto[]>([]);
const teachers = ref<PublicTeacherCardDto[]>([]);
const statusFilter = ref<string>('ALL');
const onlyIrregular = ref(false);
const searchQuery = ref('');
const releasing = ref(false);
const actionBusyId = ref<string | null>(null);

const weekAnchor = new Date();
const weekOptions = computed<DreamSelectOption[]>(() =>
  buildRecentIsoWeekOptions(weekAnchor, 16).map((option) => ({
    value: option.value,
    label: option.label,
    description: t('m5.weekOptionLabel', {
      start: option.weekStartDate,
      end: option.weekEndDate,
    }),
  }))
);
const selectedWeekStart = ref(getPreviousIsoWeekBounds(weekAnchor).weekStartDate);

const teacherNameMap = computed(() => {
  const map = new Map<string, string>();
  for (const tch of teachers.value) {
    map.set(tch.id, tch.displayName);
  }
  const selfTeacher = authStore.dreamContext?.teacherProfile;
  if (selfTeacher) {
    map.set(selfTeacher.id, selfTeacher.displayName);
  }
  return map;
});

function resolveTeacherName(teacherId: string): string {
  return teacherNameMap.value.get(teacherId) || t('m5.teacherFallback');
}

const statusOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('m5.filterSalaryAll') },
  { value: 'DRAFT_REVIEW', label: t('m5.filterDraftReview') },
  { value: 'READY_TO_PAY', label: t('m5.filterReadyToPay') },
  { value: 'PAID', label: t('m5.filterPaid') },
]);

const filteredReports = computed(() => {
  // Status is filtered client-side so the teacher compact summary (reports[0])
  // always reflects the selected week regardless of the active status pill.
  const statusScoped =
    statusFilter.value === 'ALL'
      ? reports.value
      : reports.value.filter((r) => r.status === statusFilter.value);
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return statusScoped;
  return statusScoped.filter((r) => {
    const teacherName = resolveTeacherName(r.teacherId).toLowerCase();
    return (
      teacherName.includes(q) ||
      r.reportNo.toLowerCase().includes(q) ||
      r.isoWeekCode.toLowerCase().includes(q)
    );
  });
});

const draftReportIds = computed(() =>
  filteredReports.value.filter((r) => r.status === 'DRAFT_REVIEW').map((r) => r.id)
);

const teacherCompactReport = computed<TeacherSalaryReportDto | null>(
  () => reports.value[0] ?? null
);

const aggregateKpis = computed(() => {
  const list = filteredReports.value;
  const attendanceSum = list.reduce((sum, r) => sum + r.actualAttendanceTotalCount, 0);
  const settlementSum = list.reduce((sum, r) => sum + r.payoutSettlementTotalCount, 0);
  const trialSum = list.reduce((sum, r) => sum + (r.trialTotalPoints ?? 0), 0);
  return {
    count: list.length,
    attendanceSum,
    settlementSum,
    trialSum,
  };
});

function cardVariantForReport(report: TeacherSalaryReportDto): DreamCardVariant {
  if (report.hasIrregularWarning) return 'rose';
  if (report.status === 'DRAFT_REVIEW' || report.status === 'READY_TO_PAY') return 'amber';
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

let fetchSeq = 0;

async function fetchReports(): Promise<void> {
  const seq = ++fetchSeq;
  loading.value = true;
  pageError.value = '';
  try {
    const [reportList, teacherList] = await Promise.all([
      listSalaryReports({
        weekStart: selectedWeekStart.value || undefined,
        onlyIrregular: onlyIrregular.value || undefined,
      }),
      getPublicTeachers().catch(() => []),
    ]);
    // Discard stale responses so a slow older week can never overwrite the
    // displayed reports (or the draft IDs used by batch release).
    if (seq !== fetchSeq) return;
    reports.value = reportList;
    if (teacherList.length > 0) {
      teachers.value = teacherList;
    }
  } catch (err) {
    if (seq !== fetchSeq) return;
    pageError.value = parseApiFormError(err).summary;
  } finally {
    if (seq === fetchSeq) {
      loading.value = false;
    }
  }
}

onMounted(fetchReports);
watch([onlyIrregular, selectedWeekStart], fetchReports);

const showBatchReleaseModal = ref(false);
const batchReleaseError = ref('');
const releaseTargetReport = ref<TeacherSalaryReportDto | null>(null);
const releaseSingleError = ref('');
const archiveZeroTargetReport = ref<TeacherSalaryReportDto | null>(null);
const archiveZeroError = ref('');

function promptBatchRelease(): void {
  if (!isPermanentSuperAdmin.value || draftReportIds.value.length === 0) return;
  batchReleaseError.value = '';
  showBatchReleaseModal.value = true;
}

async function handleBatchRelease(): Promise<void> {
  if (!isPermanentSuperAdmin.value || draftReportIds.value.length === 0) return;
  releasing.value = true;
  batchReleaseError.value = '';
  pageError.value = '';
  try {
    await batchReleaseSalaryReports(draftReportIds.value);
    showBatchReleaseModal.value = false;
    Toast({ message: t('m5.batchReleaseSuccessToast', { count: draftReportIds.value.length }) });
    await fetchReports();
  } catch (err) {
    batchReleaseError.value = parseApiFormError(err).summary;
  } finally {
    releasing.value = false;
  }
}

function promptQuickRelease(report: TeacherSalaryReportDto): void {
  if (!isPermanentSuperAdmin.value) return;
  releaseSingleError.value = '';
  releaseTargetReport.value = report;
}

async function handleQuickRelease(): Promise<void> {
  const report = releaseTargetReport.value;
  if (!isPermanentSuperAdmin.value || !report) return;
  actionBusyId.value = report.id;
  releaseSingleError.value = '';
  pageError.value = '';
  try {
    await batchReleaseSalaryReports([report.id]);
    releaseTargetReport.value = null;
    Toast({ message: t('m5.releaseSuccessToast') });
    await fetchReports();
  } catch (err) {
    releaseSingleError.value = parseApiFormError(err).summary;
  } finally {
    actionBusyId.value = null;
  }
}

function promptQuickArchiveZero(report: TeacherSalaryReportDto): void {
  if (!isPermanentSuperAdmin.value) return;
  archiveZeroError.value = '';
  archiveZeroTargetReport.value = report;
}

async function handleQuickArchiveZero(): Promise<void> {
  const report = archiveZeroTargetReport.value;
  if (!isPermanentSuperAdmin.value || !report) return;
  actionBusyId.value = report.id;
  archiveZeroError.value = '';
  pageError.value = '';
  try {
    await markSalaryPaid(report.id, {});
    archiveZeroTargetReport.value = null;
    Toast({ message: t('m5.archiveZeroSuccessToast') });
    await fetchReports();
  } catch (err) {
    archiveZeroError.value = parseApiFormError(err).summary;
  } finally {
    actionBusyId.value = null;
  }
}

function goDetail(id: string): void {
  void router.push(`/finance/salary-reports/${id}`);
}
</script>

<template>
  <div class="min-h-screen bg-white pb-16">
    <div class="mx-auto max-w-3xl px-4 py-4 space-y-3.5">
      <!-- Teacher vs Admin Summary Header -->
      <DreamCard variant="neutral" padding="p-3.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p class="text-[14px] font-bold text-slate-900">
              {{ isAdmin ? t('m5.salaryAdminSummaryTitle') : t('m5.salaryTeacherSummaryTitle') }}
            </p>
            <p class="mt-0.5 text-[12px] font-medium text-slate-600">
              {{ isAdmin ? t('m5.salaryAdminSummarySubtitle') : t('m5.salaryTeacherSummarySubtitle') }}
            </p>
          </div>
          <span
            v-if="isAdmin"
            :class="[
              'inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-[12px] font-bold',
              isPermanentSuperAdmin
                ? 'border-indigo-200 bg-indigo-50 text-indigo-800'
                : 'border-slate-300 bg-white text-slate-700',
            ]"
          >
            {{ isPermanentSuperAdmin ? t('m5.roleBadgeMaster') : t('m5.roleBadgeReadonly') }}
          </span>
        </div>

        <!-- Aggregate KPI Summary Bar (Admin) -->
        <div
          v-if="isAdmin"
          class="mt-3 grid grid-cols-3 gap-2 border-t border-slate-200/70 pt-2.5 text-[12px]"
        >
          <div>
            <div class="font-semibold text-slate-600">{{ t('m5.kpiReportCountLabel') }}</div>
            <div class="text-[16px] font-bold tabular-nums text-slate-900">
              {{ aggregateKpis.count }}
            </div>
          </div>
          <div>
            <div class="font-semibold text-slate-600">{{ t('m5.kpiSettlementLessonsLabel') }}</div>
            <div class="text-[16px] font-bold tabular-nums text-indigo-700">
              {{ t('m5.slotCountUnit', { count: aggregateKpis.settlementSum }) }}
            </div>
          </div>
          <div class="text-right">
            <div class="font-semibold text-slate-600">
              {{ isPermanentSuperAdmin ? t('m5.trialTotalLabel') : t('m5.actualAttendanceTotal') }}
            </div>
            <div class="text-[16px] font-bold tabular-nums text-slate-900">
              {{
                isPermanentSuperAdmin
                  ? t('m5.pointsUnit', { points: aggregateKpis.trialSum })
                  : t('m5.slotCountUnit', { count: aggregateKpis.attendanceSum })
              }}
            </div>
          </div>
        </div>

        <!-- Teacher Compact Attendance Summary (single row, no admin KPI block) -->
        <div
          v-else
          data-testid="teacher-compact-summary"
          class="mt-3 border-t border-slate-200/70 pt-2.5"
        >
          <p class="text-[12px] font-semibold text-slate-600">
            {{ t('m5.teacherCompactSummaryTitle') }}
          </p>
          <p v-if="loading" class="mt-1 text-[12px] font-medium text-slate-600">
            {{ t('common.loading') }}
          </p>
          <div
            v-else-if="teacherCompactReport"
            class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]"
          >
            <span class="font-semibold text-slate-800">
              {{ t('m5.compactActualAttendance') }}
              <span class="font-bold tabular-nums text-slate-900">
                {{ t('m5.slotCountUnit', { count: teacherCompactReport.actualAttendanceTotalCount }) }}
              </span>
            </span>
            <template v-if="teacherCompactReport.adjustmentNetCount !== 0">
              <span class="font-semibold text-slate-800">
                {{ t('m5.compactAdjustment') }}
                <span class="font-bold tabular-nums text-slate-900">
                  {{ teacherCompactReport.adjustmentNetCount > 0 ? '+' : ''
                  }}{{ t('m5.slotCountUnit', { count: teacherCompactReport.adjustmentNetCount }) }}
                </span>
              </span>
              <span class="font-semibold text-slate-800">
                {{ t('m5.compactSettlement') }}
                <span class="font-bold tabular-nums text-indigo-700">
                  {{ t('m5.slotCountUnit', { count: teacherCompactReport.payoutSettlementTotalCount }) }}
                </span>
              </span>
            </template>
            <span class="inline-flex items-center rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-medium text-slate-700">
              1v1 {{ teacherCompactReport.oneOnOneRegularCount }}
            </span>
            <span class="inline-flex items-center rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-medium text-slate-700">
              {{ t('m5.catSubShort') }} {{ teacherCompactReport.subCoverCount }}
            </span>
            <span class="inline-flex items-center rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-medium text-slate-700">
              {{ t('m5.catPrepShort') }} {{ teacherCompactReport.extraPrepFeeCount }}
            </span>
            <span class="inline-flex items-center rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-medium text-slate-700">
              {{ t('m5.catGroupShort') }} {{ teacherCompactReport.groupRegularCount }}
            </span>
          </div>
          <p v-else class="mt-1 text-[12px] font-medium text-slate-600">
            {{ t('m5.emptySalaryReports') }}
          </p>
        </div>
      </DreamCard>

      <!-- Ordinary Admin Read-Only Notice -->
      <div
        v-if="isAdmin && !isPermanentSuperAdmin"
        data-testid="salary-readonly-notice"
        class="rounded-xl border border-indigo-200 bg-indigo-50/80 px-3.5 py-2.5 text-[12px] font-medium leading-relaxed text-indigo-900"
      >
        {{ t('m5.readonlyAdminHint') }}
      </div>

      <!-- Teacher Search & Filter Bar -->
      <div class="space-y-2">
        <div v-if="isAdmin" class="relative">
          <t-icon
            name="search"
            size="16px"
            class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
          />
          <input
            v-model="searchQuery"
            type="search"
            :placeholder="t('m5.searchTeacherPlaceholder')"
            class="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-3.5 text-[14px] text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
          />
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-[12px] font-semibold text-slate-600">
            {{ t('m5.weekSelectLabel') }}
          </span>
          <DreamDrawerSelect
            v-model="selectedWeekStart"
            variant="pill"
            :title="t('m5.weekSelectLabel')"
            :options="weekOptions"
          />
        </div>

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
          <DreamButton variant="primary" :loading="releasing" @click="promptBatchRelease">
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

      <div v-if="loading" class="py-12 text-center text-[13px] text-slate-600">
        {{ t('common.loading') }}
      </div>

      <div
        v-else-if="filteredReports.length === 0"
        class="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 px-4 py-10 text-center text-[13px] font-medium text-slate-600"
      >
        {{ t('m5.emptySalaryReports') }}
      </div>

      <!-- Reports List (Tablet 2-col grid) -->
      <div v-else class="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-2">
        <DreamCard
          v-for="report in filteredReports"
          :key="report.id"
          :variant="cardVariantForReport(report)"
          class="cursor-pointer transition hover:border-slate-400"
          @click="goDetail(report.id)"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="text-[14px] font-bold text-slate-900">
                  {{ resolveTeacherName(report.teacherId) }}
                </span>
                <span
                  v-if="report.hasIrregularWarning"
                  class="inline-flex shrink-0 items-center rounded-full border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[12px] font-bold leading-none text-rose-800"
                >
                  {{ t('m5.irregularShortBadge') }}
                </span>
              </div>
              <p class="mt-0.5 font-mono text-[12px] text-slate-600">
                {{ report.reportNo }} · {{ report.isoWeekCode }}
              </p>
            </div>
            <span
              :class="[
                'shrink-0 rounded-full border px-2.5 py-1 text-[12px] font-bold',
                report.status === 'DRAFT_REVIEW' || report.status === 'READY_TO_PAY'
                  ? 'border-amber-300 bg-amber-100 text-amber-900'
                  : 'border-slate-200 bg-white text-slate-800',
              ]"
            >
              {{ statusLabel(report.status) }}
            </span>
          </div>

          <!-- Category Counts -->
          <div class="mt-2.5 flex flex-wrap items-center gap-1.5 text-[12px]">
            <span class="rounded-md bg-white border border-slate-200 px-1.5 py-0.5 font-medium text-slate-700">
              1v1 {{ report.oneOnOneRegularCount }}
            </span>
            <span class="rounded-md bg-white border border-slate-200 px-1.5 py-0.5 font-medium text-slate-700">
              {{ t('m5.catSubShort') }} {{ report.subCoverCount }}
            </span>
            <span class="rounded-md bg-white border border-slate-200 px-1.5 py-0.5 font-medium text-slate-700">
              {{ t('m5.catPrepShort') }} {{ report.extraPrepFeeCount }}
            </span>
            <span class="rounded-md bg-white border border-slate-200 px-1.5 py-0.5 font-medium text-slate-700">
              {{ t('m5.catGroupShort') }} {{ report.groupRegularCount }}
            </span>
          </div>

          <div class="mt-3 grid grid-cols-3 gap-2 border-t border-slate-200/70 pt-2.5 text-[12px]">
            <div>
              <div class="font-semibold text-slate-600">{{ t('m5.actualAttendanceTotal') }}</div>
              <div class="font-bold tabular-nums text-slate-900">
                {{ t('m5.slotCountUnit', { count: report.actualAttendanceTotalCount }) }}
              </div>
            </div>
            <div>
              <div class="font-semibold text-slate-600">{{ t('m5.payoutSettlementTotal') }}</div>
              <div class="font-bold tabular-nums text-indigo-700">
                {{ t('m5.slotCountUnit', { count: report.payoutSettlementTotalCount }) }}
              </div>
            </div>
            <!-- Trial total physically hidden for ordinary admins & teachers -->
            <div v-if="isPermanentSuperAdmin" class="text-right">
              <div class="font-semibold text-slate-600">{{ t('m5.trialTotalLabel') }}</div>
              <div class="font-bold tabular-nums text-slate-900">
                {{
                  report.trialTotalPoints !== null && report.trialTotalPoints !== undefined
                    ? t('m5.pointsUnit', { points: report.trialTotalPoints })
                    : '—'
                }}
              </div>
            </div>
          </div>

          <!-- Inline Quick Actions (Permanent Master Admin) -->
          <div
            v-if="isPermanentSuperAdmin && report.status !== 'PAID'"
            class="mt-2.5 flex items-center justify-end gap-2 border-t border-slate-200/60 pt-2"
          >
            <DreamButton
              v-if="report.status === 'DRAFT_REVIEW'"
              variant="compact-pill"
              tone="amber"
              :loading="actionBusyId === report.id"
              @click.stop="promptQuickRelease(report)"
            >
              {{ t('m5.releaseActionShort') }}
            </DreamButton>
            <DreamButton
              v-else-if="report.status === 'READY_TO_PAY' && report.payoutSettlementTotalCount <= 0"
              variant="compact-pill"
              tone="neutral"
              :loading="actionBusyId === report.id"
              @click.stop="promptQuickArchiveZero(report)"
            >
              {{ t('m5.archiveZeroShort') }}
            </DreamButton>
            <DreamButton
              v-else-if="report.status === 'READY_TO_PAY'"
              variant="compact-pill"
              tone="indigo"
              @click.stop="goDetail(report.id)"
            >
              {{ t('m5.goMarkPaidShort') }}
            </DreamButton>
          </div>
        </DreamCard>
      </div>
    </div>

    <!-- Batch Release Confirmation Modal -->
    <DreamModal
      v-model:visible="showBatchReleaseModal"
      :title="t('m5.confirmBatchReleaseTitle')"
      :error-message="batchReleaseError"
    >
      <p class="text-[14px] leading-relaxed text-slate-700">
        {{ t('m5.confirmBatchReleaseDesc', { count: draftReportIds.length }) }}
      </p>
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <DreamButton variant="secondary" :disabled="releasing" @click="showBatchReleaseModal = false">
            {{ t('m5.cancel') }}
          </DreamButton>
          <DreamButton variant="primary" :loading="releasing" @click="handleBatchRelease">
            {{ releasing ? t('m5.submitting') : t('m5.confirmReleaseBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- Single Quick Release Confirmation Modal -->
    <DreamModal
      :visible="releaseTargetReport !== null"
      :title="t('m5.confirmReleaseSingleTitle')"
      :error-message="releaseSingleError"
      @update:visible="(v) => { if (!v) releaseTargetReport = null; }"
    >
      <p class="text-[14px] leading-relaxed text-slate-700">
        {{ t('m5.confirmReleaseSingleDesc', { teacher: releaseTargetReport ? resolveTeacherName(releaseTargetReport.teacherId) : '' }) }}
      </p>
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <DreamButton variant="secondary" :disabled="actionBusyId !== null" @click="releaseTargetReport = null">
            {{ t('m5.cancel') }}
          </DreamButton>
          <DreamButton variant="primary" :loading="actionBusyId !== null" @click="handleQuickRelease">
            {{ actionBusyId !== null ? t('m5.submitting') : t('m5.confirmReleaseBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- Quick Archive Zero Confirmation Modal -->
    <DreamModal
      :visible="archiveZeroTargetReport !== null"
      :title="t('m5.confirmArchiveZeroBtn')"
      :error-message="archiveZeroError"
      @update:visible="(v) => { if (!v) archiveZeroTargetReport = null; }"
    >
      <p class="text-[14px] leading-relaxed text-slate-700">
        {{ t('m5.confirmArchiveZeroDesc') }}
      </p>
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <DreamButton variant="secondary" :disabled="actionBusyId !== null" @click="archiveZeroTargetReport = null">
            {{ t('m5.cancel') }}
          </DreamButton>
          <DreamButton variant="primary" :loading="actionBusyId !== null" @click="handleQuickArchiveZero">
            {{ actionBusyId !== null ? t('m5.submitting') : t('m5.confirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>
  </div>
</template>
