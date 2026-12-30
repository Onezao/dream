<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon, Toast } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamFormInput,
  DreamModal,
  type DreamCardVariant,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  addSalaryAdjustment,
  batchReleaseSalaryReports,
  getSalaryReportDetail,
  markSalaryPaid,
  updateSalaryRates,
  type AdjustmentCategory,
  type LastRefRateEntryDto,
  type TeacherSalaryReportDetailDto,
  type TeacherSalaryReportStatus,
} from '../../api/finance';
import {
  getPresignedUploadUrl,
  getPrivateReadUrl,
  uploadFileToPresignedUrl,
  type AllowedFileContentType,
} from '../../api/file';
import { prepareProofUploadFile } from '../../utils/proofUpload';
import { getPreviousWeekStartDate } from '../../utils/salaryWeek';
import { getPublicTeachers, type PublicTeacherCardDto } from '../../api/staff';

const { t } = useI18n();
const route = useRoute();
const authStore = useAuthStore();

const reportId = computed(() => String(route.params.id ?? ''));
const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const isPermanentSuperAdmin = computed(() => Boolean(authStore.isPermanentPrimary));

const loading = ref(false);
const pageError = ref('');
const detail = ref<TeacherSalaryReportDetailDto | null>(null);
const teachers = ref<PublicTeacherCardDto[]>([]);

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

const teacherDisplayName = computed(() => {
  if (!detail.value) return '';
  return teacherNameMap.value.get(detail.value.report.teacherId) || t('m5.teacherFallback');
});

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

function slotKindLabel(slotKind: 'ONE_ON_ONE' | 'GROUP'): string {
  return slotKind === 'GROUP' ? t('m5.slotKindGroup') : t('m5.slotKind1v1');
}

const previousWeekStartDate = computed(() =>
  detail.value ? getPreviousWeekStartDate(detail.value.report.weekStartDate) : ''
);

function refRateText(entry: LastRefRateEntryDto | null | undefined): string {
  if (!entry) return t('m5.refRateNone');
  if (entry.weekStartDate === previousWeekStartDate.value) {
    return t('m5.refRateLastWeek', { rate: entry.rate, week: entry.isoWeekCode });
  }
  return t('m5.refRateNoLastWeek', { rate: entry.rate, week: entry.isoWeekCode });
}

// Permanent Master Admin payout-proof private preview (non-fatal when unavailable)
const proofReadUrl = ref('');
const proofReadLoading = ref(false);
const proofReadError = ref(false);
const showProofPreviewModal = ref(false);

const proofIsPdf = computed(() => {
  const key = detail.value?.report.proofFileKey ?? '';
  return /\.pdf(?:[?#]|$)/i.test(key);
});

async function loadPaidProofPreview(): Promise<void> {
  proofReadUrl.value = '';
  proofReadError.value = false;
  const report = detail.value?.report;
  if (
    !isPermanentSuperAdmin.value ||
    !report ||
    report.status !== 'PAID' ||
    !report.proofFileKey
  ) {
    return;
  }
  proofReadLoading.value = true;
  try {
    const res = await getPrivateReadUrl({
      key: report.proofFileKey,
      resourceType: 'salary_report',
      resourceId: reportId.value,
    });
    proofReadUrl.value = res.readUrl;
  } catch {
    proofReadUrl.value = '';
    proofReadError.value = true;
  } finally {
    proofReadLoading.value = false;
  }
}

function handleProofImageError(): void {
  proofReadUrl.value = '';
  proofReadError.value = true;
}

const summaryCardVariant = computed<DreamCardVariant>(() => {
  const report = detail.value?.report;
  if (!report) return 'neutral';
  if (report.hasIrregularWarning) return 'rose';
  if (report.status === 'DRAFT_REVIEW' || report.status === 'READY_TO_PAY') return 'amber';
  return 'neutral';
});

// Permanent Master Admin Rate Inputs
const rate1v1Input = ref('');
const rateGroupInput = ref('');
const rateSaving = ref(false);
const rateError = ref('');

async function fetchDetail(): Promise<void> {
  if (!reportId.value) return;
  loading.value = true;
  pageError.value = '';
  try {
    const [res, teacherList] = await Promise.all([
      getSalaryReportDetail(reportId.value),
      getPublicTeachers().catch(() => []),
    ]);
    detail.value = res;
    teachers.value = teacherList;
    void loadPaidProofPreview();
    if (isPermanentSuperAdmin.value) {
      rate1v1Input.value =
        res.report.manual1v1RatePoints !== null && res.report.manual1v1RatePoints !== undefined
          ? String(res.report.manual1v1RatePoints)
          : '';
      rateGroupInput.value =
        res.report.manualGroupRatePoints !== null &&
        res.report.manualGroupRatePoints !== undefined
          ? String(res.report.manualGroupRatePoints)
          : '';
    }
  } catch (err) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
  }
}

onMounted(fetchDetail);

async function handleSaveRates(): Promise<void> {
  if (!isPermanentSuperAdmin.value) return;
  rateSaving.value = true;
  rateError.value = '';
  try {
    const r1 = rate1v1Input.value.trim() ? Number(rate1v1Input.value.trim()) : null;
    const r2 = rateGroupInput.value.trim() ? Number(rateGroupInput.value.trim()) : null;
    await updateSalaryRates(reportId.value, {
      manual1v1RatePoints: r1,
      manualGroupRatePoints: r2,
    });
    await fetchDetail();
  } catch (err) {
    rateError.value = parseApiFormError(err).summary;
  } finally {
    rateSaving.value = false;
  }
}

// Release / Archive Zero (Permanent Master Admin Only)
const releaseSaving = ref(false);
const showReleaseModal = ref(false);
const releaseError = ref('');
const showArchiveZeroModal = ref(false);
const archiveZeroError = ref('');

function openReleaseModal(): void {
  releaseError.value = '';
  showReleaseModal.value = true;
}

async function handleRelease(): Promise<void> {
  if (!isPermanentSuperAdmin.value) return;
  releaseSaving.value = true;
  releaseError.value = '';
  pageError.value = '';
  try {
    await batchReleaseSalaryReports([reportId.value]);
    showReleaseModal.value = false;
    Toast({ message: t('m5.releaseSuccessToast') });
    await fetchDetail();
  } catch (err) {
    releaseError.value = parseApiFormError(err).summary;
  } finally {
    releaseSaving.value = false;
  }
}

function openArchiveZeroModal(): void {
  archiveZeroError.value = '';
  showArchiveZeroModal.value = true;
}

async function handleArchiveZero(): Promise<void> {
  if (!isPermanentSuperAdmin.value) return;
  releaseSaving.value = true;
  archiveZeroError.value = '';
  try {
    await markSalaryPaid(reportId.value, {});
    showArchiveZeroModal.value = false;
    Toast({ message: t('m5.archiveZeroSuccessToast') });
    await fetchDetail();
  } catch (err) {
    archiveZeroError.value = parseApiFormError(err).summary;
  } finally {
    releaseSaving.value = false;
  }
}

// Add Adjustment Bottom Sheet (Permanent Master Admin Only)
const showAdjustSheet = ref(false);
const adjustSaving = ref(false);
const adjustModalError = ref('');
const adjustCategory = ref<AdjustmentCategory>('1V1');
const adjustDirection = ref<1 | -1>(1);
const adjustDeltaInput = ref('1');
const adjustReasonInput = ref('');
const adjustRefInput = ref('');

function openAdjustSheet(): void {
  adjustModalError.value = '';
  adjustCategory.value = '1V1';
  adjustDirection.value = 1;
  adjustDeltaInput.value = '1';
  adjustReasonInput.value = '';
  adjustRefInput.value = '';
  showAdjustSheet.value = true;
}

async function handleAddAdjustment(): Promise<void> {
  if (!isPermanentSuperAdmin.value) return;
  const magnitude = Math.abs(Number(adjustDeltaInput.value.trim()));
  if (!Number.isInteger(magnitude) || magnitude === 0 || !adjustReasonInput.value.trim()) {
    adjustModalError.value = t('m5.adjustmentInvalidError');
    return;
  }
  const delta = adjustDirection.value * magnitude;
  adjustSaving.value = true;
  adjustModalError.value = '';
  try {
    await addSalaryAdjustment(reportId.value, {
      adjustmentCategory: adjustCategory.value,
      deltaCount: delta,
      reason: adjustReasonInput.value.trim(),
      approvalRef: adjustRefInput.value.trim() || undefined,
    });
    showAdjustSheet.value = false;
    await fetchDetail();
  } catch (err) {
    adjustModalError.value = parseApiFormError(err).summary;
  } finally {
    adjustSaving.value = false;
  }
}

// Mark Paid Bottom Sheet (Permanent Master Admin Only, presigned upload)
const showPaidSheet = ref(false);
const paidSaving = ref(false);
const paidUploading = ref(false);
const paidUploadProgress = ref(0);
const paidModalError = ref('');
const paidProofKey = ref('');
const paidNoteInput = ref('');
const paidProofFileInputRef = ref<HTMLInputElement | null>(null);

function openPaidSheet(): void {
  paidModalError.value = '';
  paidProofKey.value = '';
  paidNoteInput.value = '';
  showPaidSheet.value = true;
}

function triggerPaidProofSelect(): void {
  paidProofFileInputRef.value?.click();
}

async function handlePaidProofSelected(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  paidUploading.value = true;
  paidUploadProgress.value = 0;
  paidModalError.value = '';
  try {
    const preparedFile = await prepareProofUploadFile(file);
    const contentType = preparedFile.type as AllowedFileContentType;
    const presigned = await getPresignedUploadUrl({
      bizType: 'salary_payout_proof',
      contentType,
      fileSizeBytes: preparedFile.size,
      fileName: preparedFile.name,
    });
    await uploadFileToPresignedUrl(presigned.uploadUrl, preparedFile, contentType, (pct) => {
      paidUploadProgress.value = pct;
    });
    paidProofKey.value = presigned.key;
  } catch (err) {
    paidModalError.value = parseApiFormError(err).summary;
  } finally {
    paidUploading.value = false;
  }
}

async function handleMarkPaid(): Promise<void> {
  if (!isPermanentSuperAdmin.value) return;
  paidSaving.value = true;
  paidModalError.value = '';
  try {
    await markSalaryPaid(reportId.value, {
      proofFileKey: paidProofKey.value || undefined,
      payoutNote: paidNoteInput.value.trim() || undefined,
    });
    showPaidSheet.value = false;
    await fetchDetail();
  } catch (err) {
    paidModalError.value = parseApiFormError(err).summary;
  } finally {
    paidSaving.value = false;
  }
}
</script>

<template>
  <div class="min-h-screen bg-white pb-28">
    <div class="mx-auto max-w-3xl px-4 py-4 space-y-4">
      <div
        v-if="pageError"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-700"
      >
        {{ pageError }}
      </div>

      <div v-if="loading" class="py-12 text-center text-[13px] text-slate-600">
        {{ t('common.loading') }}
      </div>

      <template v-else-if="detail">
        <!-- Paid & Frozen Banner -->
        <div
          v-if="detail.report.status === 'PAID'"
          data-testid="salary-paid-frozen-banner"
          class="flex items-center gap-2 rounded-2xl border border-slate-300 bg-slate-50/70 px-4 py-3 text-[12px] font-bold text-slate-900"
        >
          <t-icon name="lock-on" size="16px" class="shrink-0 text-slate-700" />
          <span>{{ t('m5.paidFrozenBanner') }}</span>
        </div>

        <!-- Payout Receipt (Permanent Master Admin only) -->
        <DreamCard
          v-if="isPermanentSuperAdmin && detail.report.status === 'PAID' && detail.report.proofFileKey"
          data-testid="salary-payout-proof"
          variant="neutral"
        >
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-[13px] font-bold text-slate-900">{{ t('m5.payoutProofTitle') }}</h3>
            <span class="text-[12px] font-medium text-slate-600">
              {{ t('m5.payoutProofView') }}
            </span>
          </div>

          <div class="mt-1.5 space-y-0.5 text-[12px] text-slate-600">
            <p v-if="detail.report.paidAt">
              {{ t('m5.paidAtLabel', { time: detail.report.paidAt }) }}
            </p>
            <p v-if="detail.report.paidBy">
              {{ t('m5.paidByLabel', { name: detail.report.paidBy }) }}
            </p>
          </div>

          <div v-if="proofReadLoading" class="mt-2 py-6 text-center text-[12px] font-medium text-slate-600">
            {{ t('common.loading') }}
          </div>
          <div
            v-else-if="proofReadError || !proofReadUrl"
            data-testid="salary-payout-proof-unavailable"
            class="mt-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-[12px] font-medium text-slate-600"
          >
            {{ t('m5.payoutProofUnavailable') }}
          </div>
          <template v-else>
            <button
              v-if="!proofIsPdf"
              type="button"
              class="mt-2 block w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-50 transition hover:border-indigo-300"
              @click="showProofPreviewModal = true"
            >
              <img
                :src="proofReadUrl"
                :alt="t('m5.payoutProofTitle')"
                class="h-40 w-full object-cover"
                @error="handleProofImageError"
              />
            </button>
            <a
              v-else
              :href="proofReadUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="mt-2 flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-6 text-[13px] font-semibold text-indigo-700 hover:underline"
            >
              {{ t('m5.payoutProofView') }}
            </a>
          </template>
        </DreamCard>

        <!-- Pure Count Summary Card -->
        <DreamCard :variant="summaryCardVariant">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="text-[16px] font-bold text-slate-900">
                  {{ teacherDisplayName }}
                </span>
                <span
                  v-if="detail.report.hasIrregularWarning"
                  class="inline-flex shrink-0 items-center rounded-full border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[12px] font-bold leading-none text-rose-800"
                >
                  {{ t('m5.irregularShortBadge') }}
                </span>
              </div>
              <p class="mt-0.5 font-mono text-[12px] text-slate-600">
                {{ detail.report.reportNo }} · {{ detail.report.isoWeekCode }} ({{
                  detail.report.weekStartDate
                }}
                ~ {{ detail.report.weekEndDate }})
              </p>
            </div>
            <span
              :class="[
                'shrink-0 rounded-full border px-2.5 py-1 text-[12px] font-bold',
                detail.report.status === 'DRAFT_REVIEW' ||
                detail.report.status === 'READY_TO_PAY'
                  ? 'border-amber-300 bg-amber-100 text-amber-900'
                  : 'border-slate-200 bg-white text-slate-800',
              ]"
            >
              {{ statusLabel(detail.report.status) }}
            </span>
          </div>

          <div class="mt-3 grid grid-cols-2 gap-3 border-t border-slate-200/70 pt-3 text-[13px]">
            <div>
              <span class="text-slate-600">{{ t('m5.oneOnOneRegular') }}：</span>
              <span class="font-bold tabular-nums text-slate-900">
                {{ detail.report.oneOnOneRegularCount }}
              </span>
            </div>
            <div>
              <span class="text-slate-600">{{ t('m5.subCover') }}：</span>
              <span class="font-bold tabular-nums text-slate-900">
                {{ detail.report.subCoverCount }}
              </span>
            </div>
            <div>
              <span class="text-slate-600">{{ t('m5.groupRegular') }}：</span>
              <span class="font-bold tabular-nums text-slate-900">
                {{ detail.report.groupRegularCount }}
              </span>
            </div>
            <div>
              <span class="text-slate-600">{{ t('m5.extraPrepFee') }}：</span>
              <span class="font-bold tabular-nums text-slate-900">
                {{ detail.report.extraPrepFeeCount }}
              </span>
            </div>
          </div>

          <div
            :class="[
              'mt-3 grid gap-2 border-t border-slate-200/70 pt-3 text-[12px]',
              detail.report.adjustmentNetCount === 0 ? 'grid-cols-2' : 'grid-cols-3',
            ]"
          >
            <div>
              <div class="font-semibold text-slate-600">{{ t('m5.actualAttendanceTotal') }}</div>
              <div class="text-[16px] font-bold tabular-nums text-slate-900">
                {{ t('m5.slotCountUnit', { count: detail.report.actualAttendanceTotalCount }) }}
              </div>
            </div>
            <div v-if="detail.report.adjustmentNetCount !== 0">
              <div class="font-semibold text-slate-600">{{ t('m5.adjustmentNet') }}</div>
              <div class="text-[16px] font-bold tabular-nums text-slate-900">
                {{ detail.report.adjustmentNetCount }}
              </div>
            </div>
            <div class="text-right">
              <div class="font-semibold text-slate-600">{{ t('m5.payoutSettlementTotal') }}</div>
              <div class="text-[16px] font-bold tabular-nums text-indigo-700">
                {{ t('m5.slotCountUnit', { count: detail.report.payoutSettlementTotalCount }) }}
              </div>
            </div>
          </div>
        </DreamCard>

        <!-- Admin-only internal warning note (hidden from teachers) -->
        <DreamCard v-if="isAdmin && detail.report.warningMessage" variant="amber">
          <p class="text-[12px] font-medium text-amber-900">
            {{ detail.report.warningMessage }}
          </p>
        </DreamCard>

        <!-- Hidden Rate Card for Ordinary Admin -->
        <DreamCard
          v-if="isAdmin && !isPermanentSuperAdmin"
          data-testid="salary-hidden-rates-card"
          variant="neutral"
        >
          <div class="flex items-center gap-2 text-[13px] font-bold text-slate-800">
            <t-icon name="lock-on" size="16px" class="shrink-0 text-slate-600" />
            <span>{{ t('m5.hiddenRatesTitle') }}</span>
          </div>
          <p class="mt-1 text-[12px] font-medium text-slate-600">
            {{ t('m5.readonlyAdminHint') }}
          </p>
        </DreamCard>

        <!-- Permanent Master Admin Exclusive Rate Calculator & Trial Total -->
        <DreamCard v-if="isPermanentSuperAdmin" variant="neutral">
          <h3 class="text-[13px] font-bold text-slate-900">{{ t('m5.internalRatesTitle') }}</h3>

          <div class="mt-2 grid grid-cols-2 gap-2 text-[12px]">
            <div class="rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 py-2">
              <div class="font-semibold leading-snug text-slate-600">
                {{ t('m5.splitSub1v1') }}
              </div>
              <div class="mt-0.5 text-[16px] font-bold tabular-nums text-slate-900">
                {{ detail.report.sub1v1Count }}
              </div>
            </div>
            <div class="rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 py-2">
              <div class="font-semibold leading-snug text-slate-600">
                {{ t('m5.splitSubGroup') }}
              </div>
              <div class="mt-0.5 text-[16px] font-bold tabular-nums text-slate-900">
                {{ detail.report.subGroupCount }}
              </div>
            </div>
          </div>

          <div
            data-testid="salary-ref-rates"
            class="mt-2 space-y-1 rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-[12px] text-slate-700"
          >
            <p>
              <span class="font-semibold">{{ t('m5.refRate1v1Label') }}：</span>
              <span>{{ refRateText(detail.report.lastRefRates?.oneOnOne) }}</span>
            </p>
            <p>
              <span class="font-semibold">{{ t('m5.refRateGroupLabel') }}：</span>
              <span>{{ refRateText(detail.report.lastRefRates?.group) }}</span>
            </p>
          </div>

          <div class="mt-3 grid grid-cols-2 gap-3">
            <DreamFormInput
              v-model="rate1v1Input"
              type="number"
              :label="t('m5.rate1v1Label')"
              :disabled="detail.report.status === 'PAID'"
            />
            <DreamFormInput
              v-model="rateGroupInput"
              type="number"
              :label="t('m5.rateGroupLabel')"
              :disabled="detail.report.status === 'PAID'"
            />
          </div>

          <div
            v-if="rateError"
            class="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700"
          >
            {{ rateError }}
          </div>

          <div class="mt-3 flex items-center justify-between border-t border-slate-200/70 pt-3">
            <div>
              <div class="text-[12px] font-semibold text-slate-600">
                {{ t('m5.trialTotalLabel') }}
              </div>
              <div class="text-[20px] font-bold tabular-nums text-indigo-700">
                {{
                  detail.report.trialTotalPoints !== null &&
                  detail.report.trialTotalPoints !== undefined
                    ? t('m5.pointsUnit', { points: detail.report.trialTotalPoints })
                    : '—'
                }}
              </div>
              <p v-if="detail.missingRateWarning" class="text-[12px] font-medium text-amber-800">
                {{ t('m5.missingRateWarning') }}
              </p>
            </div>
            <DreamButton
              v-if="detail.report.status !== 'PAID'"
              variant="secondary"
              :loading="rateSaving"
              @click="handleSaveRates"
            >
              {{ t('m5.saveRates') }}
            </DreamButton>
          </div>
        </DreamCard>

        <!-- Adjustments List -->
        <DreamCard v-if="detail.adjustments.length > 0" variant="neutral">
          <h3 class="text-[13px] font-bold text-slate-900">{{ t('m5.adjustmentsTitle') }}</h3>
          <div class="mt-2 divide-y divide-slate-200/70">
            <div
              v-for="adj in detail.adjustments"
              :key="adj.id"
              class="flex items-center justify-between py-2 text-[12px]"
            >
              <div>
                <div class="font-medium text-slate-800">
                  [{{ adj.adjustmentCategory === 'GROUP' ? t('m5.slotKindGroup') : t('m5.slotKind1v1') }}]
                  {{ adj.reason }}
                </div>
                <div v-if="adj.approvalRef" class="text-[12px] text-slate-600">
                  {{ adj.approvalRef }}
                </div>
              </div>
              <span class="font-bold tabular-nums text-slate-900">
                {{ adj.deltaCount > 0 ? `+${adj.deltaCount}` : adj.deltaCount }}
              </span>
            </div>
          </div>
        </DreamCard>

        <!-- Lesson Items -->
        <DreamCard variant="neutral">
          <h3 class="text-[13px] font-bold text-slate-900">{{ t('m5.lessonItemsTitle') }}</h3>
          <div v-if="detail.items.length === 0" class="mt-2 text-[12px] font-medium text-slate-600">
            {{ t('m5.zeroLessonDetailHint') }}
          </div>
          <div v-else class="mt-2 divide-y divide-slate-200/70">
            <div
              v-for="item in detail.items"
              :key="item.id"
              class="flex items-center justify-between py-2 text-[12px]"
            >
              <div class="min-w-0">
                <div class="font-medium text-slate-800">
                  {{ item.lessonDate }} {{ item.slotStartAt }} ·
                  {{ item.studentEnglishName || item.className || slotKindLabel(item.slotKind) }}
                </div>
                <div class="mt-1 flex flex-wrap items-center gap-1">
                  <span
                    v-if="item.isSubstitute"
                    class="inline-flex items-center rounded-full border border-purple-300 bg-purple-50 text-purple-800 px-1.5 py-0.5 text-[12px] font-semibold leading-none"
                  >
                    🟣
                    {{
                      t('m5.substituteBadgeWithOriginal', {
                        name: item.originalTeacherName || t('m5.unknownTeacher'),
                      })
                    }}
                  </span>
                  <span
                    v-if="item.hasExtraPrepFee"
                    class="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[12px] font-semibold leading-none text-amber-800"
                  >
                    {{ t('m5.prepFeeBadge') }}
                  </span>
                </div>
                <div v-if="isAdmin && item.transferOrderNo" class="mt-1 text-[12px] text-slate-600">
                  <router-link
                    v-if="item.transferOrderId"
                    :to="`/finance/transfer-orders/${item.transferOrderId}`"
                    class="font-semibold text-indigo-700 hover:underline"
                  >
                    {{
                      t('m5.linkedTransferLabel', {
                        orderNo: item.transferOrderNo,
                        points: item.transferPointsSnapshot ?? 0,
                      })
                    }}
                  </router-link>
                  <span v-else>
                    {{
                      t('m5.linkedTransferLabel', {
                        orderNo: item.transferOrderNo,
                        points: item.transferPointsSnapshot ?? 0,
                      })
                    }}
                  </span>
                </div>
              </div>
              <span class="rounded-full bg-white border border-slate-200 px-2 py-0.5 text-[12px] font-semibold text-slate-700">
                {{ slotKindLabel(item.slotKind) }}
              </span>
            </div>
          </div>
        </DreamCard>
      </template>
    </div>

    <!-- Permanent Master Admin Sticky Footer -->
    <div
      v-if="isPermanentSuperAdmin && detail && detail.report.status !== 'PAID'"
      class="fixed bottom-0 inset-x-0 border-t border-slate-200/80 bg-white/95 backdrop-blur px-4 py-3"
    >
      <div class="mx-auto flex max-w-3xl flex-wrap items-center justify-end gap-2.5">
        <DreamButton variant="secondary" @click="openAdjustSheet">
          {{ t('m5.addAdjustment') }}
        </DreamButton>
        <DreamButton
          v-if="detail.report.status === 'DRAFT_REVIEW'"
          variant="primary"
          :loading="releaseSaving"
          @click="openReleaseModal"
        >
          {{ t('m5.releaseToPayBtn') }}
        </DreamButton>
        <DreamButton
          v-else-if="detail.report.status === 'READY_TO_PAY' && detail.report.payoutSettlementTotalCount <= 0"
          variant="primary"
          :loading="releaseSaving"
          @click="openArchiveZeroModal"
        >
          {{ t('m5.confirmArchiveZeroBtn') }}
        </DreamButton>
        <DreamButton
          v-else-if="detail.report.status === 'READY_TO_PAY'"
          variant="primary"
          @click="openPaidSheet"
        >
          {{ t('m5.markPaid') }}
        </DreamButton>
      </div>
    </div>

    <!-- Payout Receipt Preview Modal -->
    <DreamModal
      v-model:visible="showProofPreviewModal"
      :title="t('m5.payoutProofTitle')"
    >
      <img
        v-if="proofReadUrl"
        :src="proofReadUrl"
        :alt="t('m5.payoutProofTitle')"
        class="w-full rounded-xl border border-slate-200 bg-white object-contain"
        @error="handleProofImageError"
      />
      <div
        v-else
        class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-center text-[13px] font-medium text-slate-600"
      >
        {{ t('m5.payoutProofUnavailable') }}
      </div>
      <template #footer>
        <DreamButton variant="secondary" block @click="showProofPreviewModal = false">
          {{ t('common.close') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Release Confirmation Modal -->
    <DreamModal
      v-model:visible="showReleaseModal"
      :title="t('m5.confirmReleaseSingleTitle')"
      :error-message="releaseError"
    >
      <p class="text-[14px] leading-relaxed text-slate-700">
        {{ t('m5.confirmReleaseSingleDesc', { teacher: teacherDisplayName }) }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" :disabled="releaseSaving" @click="showReleaseModal = false">
          {{ t('m5.cancel') }}
        </DreamButton>
        <DreamButton variant="primary" :loading="releaseSaving" @click="handleRelease">
          {{ releaseSaving ? t('m5.submitting') : t('m5.confirmReleaseBtn') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Archive Zero Confirmation Modal -->
    <DreamModal
      v-model:visible="showArchiveZeroModal"
      :title="t('m5.confirmArchiveZeroBtn')"
      :error-message="archiveZeroError"
    >
      <p class="text-[14px] font-medium leading-relaxed text-slate-700">
        {{ t('m5.confirmArchiveZeroDesc') }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" @click="showArchiveZeroModal = false">
          {{ t('m5.cancel') }}
        </DreamButton>
        <DreamButton variant="primary" :loading="releaseSaving" @click="handleArchiveZero">
          {{ releaseSaving ? t('m5.submitting') : t('m5.confirm') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Add Adjustment Sheet -->
    <DreamBottomSheet
      v-model:visible="showAdjustSheet"
      :title="t('m5.addAdjustment')"
      :error-message="adjustModalError"
    >
      <div class="space-y-3">
        <div>
          <label class="mb-1.5 block text-[12px] font-semibold text-slate-700">
            {{ t('m5.adjustmentCategoryLabel') }}
          </label>
          <div class="grid grid-cols-2 gap-2">
            <button
              v-for="cat in (['1V1', 'GROUP'] as const)"
              :key="cat"
              type="button"
              :class="[
                'h-10 rounded-xl border text-[13px] font-semibold transition',
                adjustCategory === cat
                  ? 'border-indigo-500 bg-indigo-50/70 text-indigo-900 ring-1 ring-indigo-500'
                  : 'border-slate-200 bg-slate-50 text-slate-700',
              ]"
              @click="adjustCategory = cat"
            >
              {{ cat === 'GROUP' ? t('m5.slotKindGroup') : t('m5.slotKind1v1') }}
            </button>
          </div>
        </div>

        <div>
          <label class="mb-1.5 block text-[12px] font-semibold text-slate-700">
            {{ t('m5.adjustmentDirectionLabel') }}
          </label>
          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              :class="[
                'h-10 rounded-xl border text-[13px] font-bold transition',
                adjustDirection === 1
                  ? 'border-indigo-500 bg-indigo-50/70 text-indigo-900 ring-1 ring-indigo-500'
                  : 'border-slate-200 bg-slate-50 text-slate-700',
              ]"
              @click="adjustDirection = 1"
            >
              + {{ t('m5.adjustPlus') }}
            </button>
            <button
              type="button"
              :class="[
                'h-10 rounded-xl border text-[13px] font-bold transition',
                adjustDirection === -1
                  ? 'border-rose-500 bg-rose-50/70 text-rose-900 ring-1 ring-rose-500'
                  : 'border-slate-200 bg-slate-50 text-slate-700',
              ]"
              @click="adjustDirection = -1"
            >
              - {{ t('m5.adjustMinus') }}
            </button>
          </div>
        </div>

        <DreamFormInput
          v-model="adjustDeltaInput"
          type="number"
          min="1"
          :label="t('m5.adjustmentDeltaLabel')"
        />

        <div class="space-y-1.5">
          <div class="flex items-center justify-between text-[12px] font-semibold text-slate-700">
            <label for="adjustReasonTextarea">{{ t('m5.adjustmentReasonLabel') }}</label>
            <span class="tabular-nums text-slate-600">{{ adjustReasonInput.length }}/200</span>
          </div>
          <textarea
            id="adjustReasonTextarea"
            v-model="adjustReasonInput"
            rows="3"
            maxlength="200"
            :placeholder="t('m5.adjustmentReasonPlaceholder')"
            class="w-full resize-none rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-[16px] leading-relaxed text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
          />
        </div>

        <DreamFormInput v-model="adjustRefInput" :label="t('m5.adjustmentRefLabel')" />
      </div>
      <template #footer>
        <div class="flex items-center justify-end gap-2.5">
          <DreamButton variant="secondary" @click="showAdjustSheet = false">
            {{ t('m5.cancel') }}
          </DreamButton>
          <DreamButton variant="primary" :loading="adjustSaving" @click="handleAddAdjustment">
            {{ adjustSaving ? t('m5.submitting') : t('m5.confirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Mark Paid Sheet (Presigned Upload) -->
    <DreamBottomSheet
      v-model:visible="showPaidSheet"
      :title="t('m5.markPaid')"
      :error-message="paidModalError"
    >
      <div class="space-y-3">
        <input
          ref="paidProofFileInputRef"
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          class="hidden"
          @change="handlePaidProofSelected"
        />

        <div class="space-y-2">
          <div class="flex items-center justify-between text-[12px]">
            <span class="font-semibold text-slate-700">{{ t('m5.payoutProofLabel') }}</span>
            <span class="text-slate-600">JPG / PNG / PDF</span>
          </div>

          <DreamButton
            variant="secondary"
            block
            :loading="paidUploading"
            @click="triggerPaidProofSelect"
          >
            {{
              paidUploading
                ? `${t('m5.uploading')} ${paidUploadProgress}%`
                : t('m5.uploadProofButton')
            }}
          </DreamButton>

          <div
            v-if="paidProofKey"
            class="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[12px]"
          >
            <span class="truncate font-medium text-slate-800">
              {{ paidProofKey.split('/').pop() || paidProofKey }}
            </span>
            <button
              type="button"
              class="shrink-0 text-[12px] font-semibold text-rose-700 hover:underline"
              @click="paidProofKey = ''"
            >
              {{ t('m5.removeProof') }}
            </button>
          </div>
        </div>

        <DreamFormInput v-model="paidNoteInput" :label="t('m5.payoutNoteLabel')" />
      </div>
      <template #footer>
        <div class="flex items-center justify-end gap-2.5">
          <DreamButton variant="secondary" @click="showPaidSheet = false">
            {{ t('m5.cancel') }}
          </DreamButton>
          <DreamButton variant="primary" :loading="paidSaving" @click="handleMarkPaid">
            {{ paidSaving ? t('m5.submitting') : t('m5.confirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>
  </div>
</template>
