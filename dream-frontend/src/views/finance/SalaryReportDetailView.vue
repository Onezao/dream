<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamFormInput,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  addSalaryAdjustment,
  getSalaryReportDetail,
  markSalaryPaid,
  updateSalaryRates,
  type AdjustmentCategory,
  type TeacherSalaryReportDetailDto,
} from '../../api/finance';

const { t } = useI18n();
const route = useRoute();
const authStore = useAuthStore();

const reportId = computed(() => String(route.params.id ?? ''));
const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const isPermanentSuperAdmin = computed(() => Boolean(authStore.isPermanentPrimary));

const loading = ref(false);
const pageError = ref('');
const detail = ref<TeacherSalaryReportDetailDto | null>(null);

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
    const res = await getSalaryReportDetail(reportId.value);
    detail.value = res;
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

// Add Adjustment Bottom Sheet (Permanent Master Admin Only)
const showAdjustSheet = ref(false);
const adjustSaving = ref(false);
const adjustModalError = ref('');
const adjustCategory = ref<AdjustmentCategory>('1V1');
const adjustDeltaInput = ref('1');
const adjustReasonInput = ref('');
const adjustRefInput = ref('');

function openAdjustSheet(): void {
  adjustModalError.value = '';
  adjustCategory.value = '1V1';
  adjustDeltaInput.value = '1';
  adjustReasonInput.value = '';
  adjustRefInput.value = '';
  showAdjustSheet.value = true;
}

async function handleAddAdjustment(): Promise<void> {
  if (!isPermanentSuperAdmin.value) return;
  const delta = Number(adjustDeltaInput.value.trim());
  if (!Number.isInteger(delta) || delta === 0 || !adjustReasonInput.value.trim()) return;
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

// Mark Paid Bottom Sheet (Permanent Master Admin Only)
const showPaidSheet = ref(false);
const paidSaving = ref(false);
const paidModalError = ref('');
const paidProofInput = ref('');
const paidNoteInput = ref('');
const paidWarningInput = ref('');
const paidSendWarning = ref(false);

function openPaidSheet(): void {
  paidModalError.value = '';
  paidProofInput.value = '';
  paidNoteInput.value = '';
  paidWarningInput.value = detail.value?.report.warningMessage ?? '';
  paidSendWarning.value = false;
  showPaidSheet.value = true;
}

async function handleMarkPaid(): Promise<void> {
  if (!isPermanentSuperAdmin.value) return;
  paidSaving.value = true;
  paidModalError.value = '';
  try {
    await markSalaryPaid(reportId.value, {
      proofFileKey: paidProofInput.value.trim() || undefined,
      payoutNote: paidNoteInput.value.trim() || undefined,
      warningMessage: paidWarningInput.value.trim() || undefined,
      sendWarningNotification: paidSendWarning.value,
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
  <div class="min-h-screen bg-slate-50 pb-28">
    <div class="mx-auto max-w-2xl px-4 py-4 space-y-4">
      <div
        v-if="pageError"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-700"
      >
        {{ pageError }}
      </div>

      <div v-if="loading" class="py-12 text-center text-[13px] text-slate-500">
        {{ t('common.loading') }}
      </div>

      <template v-else-if="detail">
        <!-- Pure Count Summary Card -->
        <DreamCard variant="neutral">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="font-mono text-[15px] font-bold text-slate-900">
                {{ detail.report.reportNo }}
              </div>
              <p class="mt-0.5 text-[12px] text-slate-600">
                {{ detail.report.isoWeekCode }} ({{ detail.report.weekStartDate }} ~
                {{ detail.report.weekEndDate }})
              </p>
            </div>
            <span
              class="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-800"
            >
              {{ detail.report.status }}
            </span>
          </div>

          <div class="mt-3 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-[13px]">
            <div>
              <span class="text-slate-500">{{ t('m5.oneOnOneRegular') }}：</span>
              <span class="font-bold tabular-nums text-slate-900">
                {{ detail.report.oneOnOneRegularCount }}
              </span>
            </div>
            <div>
              <span class="text-slate-500">{{ t('m5.subCover') }}：</span>
              <span class="font-bold tabular-nums text-slate-900">
                {{ detail.report.subCoverCount }}
              </span>
            </div>
            <div>
              <span class="text-slate-500">{{ t('m5.groupRegular') }}：</span>
              <span class="font-bold tabular-nums text-slate-900">
                {{ detail.report.groupRegularCount }}
              </span>
            </div>
            <div>
              <span class="text-slate-500">{{ t('m5.extraPrepFee') }}：</span>
              <span class="font-bold tabular-nums text-slate-900">
                {{ detail.report.extraPrepFeeCount }}
              </span>
            </div>
          </div>

          <div class="mt-3 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3 text-[12px]">
            <div>
              <div class="text-slate-500">{{ t('m5.actualAttendanceTotal') }}</div>
              <div class="text-[16px] font-bold tabular-nums text-slate-900">
                {{ t('m5.slotCountUnit', { count: detail.report.actualAttendanceTotalCount }) }}
              </div>
            </div>
            <div>
              <div class="text-slate-500">{{ t('m5.adjustmentNet') }}</div>
              <div class="text-[16px] font-bold tabular-nums text-slate-900">
                {{ detail.report.adjustmentNetCount }}
              </div>
            </div>
            <div class="text-right">
              <div class="text-slate-500">{{ t('m5.payoutSettlementTotal') }}</div>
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

        <!-- Permanent Master Admin Exclusive Rate Calculator & Trial Total -->
        <DreamCard v-if="isPermanentSuperAdmin" variant="neutral">
          <h3 class="text-[13px] font-bold text-slate-900">{{ t('m5.internalRatesTitle') }}</h3>
          <p v-if="detail.report.lastRefRates" class="mt-1 text-[12px] text-slate-600">
            {{
              t('m5.lastRefRatesHint', {
                r1: detail.report.lastRefRates.manual1v1RatePoints ?? '—',
                r2: detail.report.lastRefRates.manualGroupRatePoints ?? '—',
                week: detail.report.lastRefRates.weekStartDate,
              })
            }}
          </p>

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

          <div class="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
            <div>
              <div class="text-[11px] text-slate-500">{{ t('m5.trialTotalLabel') }}</div>
              <div class="text-[20px] font-bold tabular-nums text-indigo-700">
                {{
                  detail.report.trialTotalPoints !== null &&
                  detail.report.trialTotalPoints !== undefined
                    ? t('m5.pointsUnit', { points: detail.report.trialTotalPoints })
                    : '—'
                }}
              </div>
              <p v-if="detail.missingRateWarning" class="text-[11px] text-amber-700">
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
          <div class="mt-2 divide-y divide-slate-100">
            <div
              v-for="adj in detail.adjustments"
              :key="adj.id"
              class="flex items-center justify-between py-2 text-[12px]"
            >
              <div>
                <div class="font-medium text-slate-800">
                  [{{ adj.adjustmentCategory }}] {{ adj.reason }}
                </div>
                <div v-if="adj.approvalRef" class="text-[11px] text-slate-500">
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
          <div class="mt-2 divide-y divide-slate-100">
            <div
              v-for="item in detail.items"
              :key="item.id"
              class="flex items-center justify-between py-2 text-[12px]"
            >
              <div>
                <div class="font-medium text-slate-800">
                  {{ item.lessonDate }} {{ item.slotStartAt }} ·
                  {{ item.studentEnglishName || item.className || item.slotKind }}
                </div>
                <div
                  v-if="isAdmin && item.transferOrderNo"
                  class="text-[11px] text-slate-500"
                >
                  {{
                    t('m5.linkedTransferLabel', {
                      orderNo: item.transferOrderNo,
                      points: item.transferPointsSnapshot ?? 0,
                    })
                  }}
                </div>
              </div>
              <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                {{ item.slotKind }}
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
      <div class="mx-auto flex max-w-2xl items-center justify-end gap-2.5">
        <DreamButton variant="secondary" @click="openAdjustSheet">
          {{ t('m5.addAdjustment') }}
        </DreamButton>
        <DreamButton
          v-if="detail.report.status === 'READY_TO_PAY'"
          variant="primary"
          @click="openPaidSheet"
        >
          {{ t('m5.markPaid') }}
        </DreamButton>
      </div>
    </div>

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
              {{ cat }}
            </button>
          </div>
        </div>
        <DreamFormInput
          v-model="adjustDeltaInput"
          type="number"
          :label="t('m5.adjustmentDeltaLabel')"
        />
        <DreamFormInput v-model="adjustReasonInput" :label="t('m5.adjustmentReasonLabel')" />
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

    <!-- Mark Paid Sheet -->
    <DreamBottomSheet
      v-model:visible="showPaidSheet"
      :title="t('m5.markPaid')"
      :error-message="paidModalError"
    >
      <div class="space-y-3">
        <DreamFormInput v-model="paidProofInput" :label="t('m5.payoutProofLabel')" />
        <DreamFormInput v-model="paidNoteInput" :label="t('m5.payoutNoteLabel')" />
        <DreamFormInput v-model="paidWarningInput" :label="t('m5.warningMessageLabel')" />
        <label class="flex items-center gap-2 text-[13px] text-slate-700">
          <input v-model="paidSendWarning" type="checkbox" class="h-4 w-4 rounded border-slate-300" />
          <span>{{ t('m5.sendWarningNotificationLabel') }}</span>
        </label>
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
