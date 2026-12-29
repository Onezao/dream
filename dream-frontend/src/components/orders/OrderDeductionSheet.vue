<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamDrawerSelect,
  DreamFormInput,
  DreamFormTextarea,
  DreamModal,
  type DreamSelectOption,
} from '../ui';
import { parseApiFormError } from '../../utils/apiError';
import { formatPriceTierWithPoints } from '../../utils/priceTierDisplay';
import {
  isValidDeductionRemark,
  parseConfirmTotalLessons,
  sumFifoPrefixPoints,
  DEDUCTION_PROOF_MAX_KEYS,
  DEDUCTION_PROOF_MIN_KEYS,
} from '../../utils/creditDeduction';
import {
  createDeduction,
  previewOrderDeduction,
  type ArchivedFallbackHolderDto,
  type DeductionMode,
  type OrderDeductionLineDto,
  type OrderDeductionPreviewDto,
} from '../../api/orders';
import {
  getPresignedUploadUrl,
  uploadFileToPresignedUrl,
  type AllowedFileContentType,
} from '../../api/file';
import { MAX_PROOF_FILES, prepareProofUploadFile } from '../../utils/proofUpload';

export interface OrderDeductionOrderMeta {
  createdAt?: string | null;
  totalLessons?: number;
  receivedPoints?: number;
  items?: Array<{ priceTierPoints: number; lessonCount: number }>;
  hasExtraPrepFee?: boolean;
}

const props = defineProps<{
  modelValue: boolean;
  orderId: string;
  orderMeta?: OrderDeductionOrderMeta | null;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'submitted'): void;
}>();

const { t, locale } = useI18n();
const router = useRouter();
const authStore = useAuthStore();

const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const rolePrefix = computed(() => (isAdmin.value ? 'admin' : 'monitor'));

const isOffline = ref(typeof navigator !== 'undefined' ? !navigator.onLine : false);
function syncOnlineStatus(): void {
  isOffline.value = typeof navigator !== 'undefined' ? !navigator.onLine : false;
}

onMounted(() => {
  window.addEventListener('online', syncOnlineStatus);
  window.addEventListener('offline', syncOnlineStatus);
});

onUnmounted(() => {
  window.removeEventListener('online', syncOnlineStatus);
  window.removeEventListener('offline', syncOnlineStatus);
});

const loading = ref(false);
const modalError = ref('');
const fieldErrors = ref<Record<string, string>>({});
const preview = ref<OrderDeductionPreviewDto | null>(null);

const mode = ref<DeductionMode>('ORIGINAL_STUDENT');
const selectedFallbackStudentId = ref('');
const lineCounts = ref<Record<string, number>>({});
const financeRemark = ref('');
const uploadedProofKeys = ref<string[]>([]);
const proofUploading = ref(false);
const proofUploadProgress = ref(0);
const proofFileInputRef = ref<HTMLInputElement | null>(null);

const showConfirmModal = ref(false);
const confirmValue = ref('');
const confirmTotalLessons = ref('');
const confirmModalError = ref('');
const submitting = ref(false);

function lineKey(line: Pick<OrderDeductionLineDto, 'priceTierPoints' | 'extraPrepFeePoints'>): string {
  return `${line.priceTierPoints}:${line.extraPrepFeePoints}`;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

const isOriginalArchived = computed(
  () => preview.value?.originalStudentStatus === 'ARCHIVED'
);

const isBlocked = computed(
  () =>
    Boolean(preview.value) &&
    !preview.value!.canDeductNormal &&
    !preview.value!.archivedFallbackEligible
);

const blockMessage = computed(() => {
  const reason = preview.value?.blockReason;
  if (reason === 'ONLY_REALLOCATED_REMAINING') {
    return t('deductions.blockOnlyReallocatedRemaining');
  }
  if (reason === 'ALL_LESSONS_SCHEDULED') {
    return t('deductions.blockAllLessonsScheduled');
  }
  return t('deductions.blockNoRefundableLessons');
});

const activeFallbackHolder = computed<ArchivedFallbackHolderDto | null>(() => {
  if (!preview.value || mode.value !== 'ARCHIVED_REALLOCATED') return null;
  const holders = preview.value.archivedFallbackHolders;
  if (holders.length === 0) return null;
  return (
    holders.find((h) => h.studentProfileId === selectedFallbackStudentId.value) ??
    holders[0]
  );
});

const fallbackHolderOptions = computed<DreamSelectOption[]>(() =>
  (preview.value?.archivedFallbackHolders ?? []).map((h) => ({
    value: h.studentProfileId,
    label: h.studentCanonicalName,
  }))
);

const activeLines = computed<OrderDeductionLineDto[]>(() => {
  if (!preview.value) return [];
  if (mode.value === 'ARCHIVED_REALLOCATED') {
    return activeFallbackHolder.value?.lines ?? [];
  }
  return preview.value.normalLines;
});

const activeOtherOrdersFutureCount = computed(() => {
  if (!preview.value) return 0;
  if (mode.value === 'ARCHIVED_REALLOCATED') {
    return activeFallbackHolder.value?.otherOrdersFutureScheduledCount ?? 0;
  }
  return preview.value.otherOrdersFutureScheduledCount;
});

const firstUnscheduledReallocatedHolder = computed(() => {
  const holders = preview.value?.reallocatedHolders ?? [];
  return holders.find((h) => h.unscheduledCount > 0) ?? null;
});

function clampLineCount(line: OrderDeductionLineDto): number {
  const raw = Number(lineCounts.value[lineKey(line)] ?? 0);
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(line.refundableCount, Math.floor(raw)));
}

function linePoints(line: OrderDeductionLineDto): number {
  return sumFifoPrefixPoints(line.slotPointsFifo, clampLineCount(line));
}

const totalRefundableCount = computed(() =>
  activeLines.value.reduce((sum, line) => sum + line.refundableCount, 0)
);

const totalDeductLessons = computed(() =>
  activeLines.value.reduce((sum, line) => sum + clampLineCount(line), 0)
);

const totalRefundPoints = computed(() =>
  activeLines.value.reduce((sum, line) => sum + linePoints(line), 0)
);

const remainingAfterDeduct = computed(() =>
  Math.max(0, totalRefundableCount.value - totalDeductLessons.value)
);

const selectedLines = computed(() =>
  activeLines.value
    .map((line) => ({
      line,
      lessonCount: clampLineCount(line),
      points: linePoints(line),
    }))
    .filter((entry) => entry.lessonCount > 0)
);

const requiresFallbackProof = computed(
  () => preview.value?.requiresAdminFallbackProof === true
);

const financeRemarkTooLong = computed(() => financeRemark.value.trim().length > 200);

const financeRemarkError = computed(() => {
  if (fieldErrors.value.financeRemark) return fieldErrors.value.financeRemark;
  if (financeRemarkTooLong.value) return t('deductions.financeRemarkTooLong');
  return '';
});

const canProceedToConfirm = computed(
  () =>
    Boolean(preview.value) &&
    !isBlocked.value &&
    selectedLines.value.length > 0 &&
    totalDeductLessons.value > 0 &&
    isValidDeductionRemark(financeRemark.value) &&
    !isOffline.value
);

function resetLineInputs(): void {
  const next: Record<string, number> = {};
  for (const line of activeLines.value) {
    next[lineKey(line)] = 0;
  }
  lineCounts.value = next;
  delete fieldErrors.value.lines;
}

function fillAllLines(): void {
  const next: Record<string, number> = {};
  for (const line of activeLines.value) {
    next[lineKey(line)] = line.refundableCount;
  }
  lineCounts.value = next;
  delete fieldErrors.value.lines;
}

function stepLineCount(line: OrderDeductionLineDto, delta: number): void {
  const key = lineKey(line);
  const current = clampLineCount(line);
  lineCounts.value[key] = Math.max(0, Math.min(line.refundableCount, current + delta));
  delete fieldErrors.value.lines;
}

function setLineCountInput(line: OrderDeductionLineDto, rawVal: string | number): void {
  const parsed = Number(rawVal);
  const key = lineKey(line);
  if (!Number.isFinite(parsed)) {
    lineCounts.value[key] = 0;
    return;
  }
  lineCounts.value[key] = Math.max(0, Math.min(line.refundableCount, Math.floor(parsed)));
  delete fieldErrors.value.lines;
}

function toggleFallbackMode(): void {
  if (!preview.value?.archivedFallbackEligible) return;
  if (mode.value === 'ORIGINAL_STUDENT') {
    mode.value = 'ARCHIVED_REALLOCATED';
    if (!selectedFallbackStudentId.value && preview.value.archivedFallbackHolders[0]) {
      selectedFallbackStudentId.value =
        preview.value.archivedFallbackHolders[0].studentProfileId;
    }
  } else {
    mode.value = 'ORIGINAL_STUDENT';
  }
  resetLineInputs();
}

watch(selectedFallbackStudentId, () => {
  if (mode.value === 'ARCHIVED_REALLOCATED') {
    resetLineInputs();
  }
});

async function loadPreview(): Promise<void> {
  if (!props.orderId) return;
  loading.value = true;
  modalError.value = '';
  fieldErrors.value = {};
  preview.value = null;
  financeRemark.value = '';
  uploadedProofKeys.value = [];
  confirmValue.value = '';
  confirmTotalLessons.value = '';
  confirmModalError.value = '';
  showConfirmModal.value = false;
  try {
    const res = await previewOrderDeduction(props.orderId);
    preview.value = res;
    if (!res.canDeductNormal && res.archivedFallbackEligible) {
      mode.value = 'ARCHIVED_REALLOCATED';
    } else {
      mode.value = 'ORIGINAL_STUDENT';
    }
    selectedFallbackStudentId.value =
      res.archivedFallbackHolders[0]?.studentProfileId ?? '';
    resetLineInputs();
  } catch (err) {
    modalError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      void loadPreview();
    }
  },
  { immediate: true }
);

function closeSheet(): void {
  showConfirmModal.value = false;
  emit('update:modelValue', false);
}

function goToCalendar(): void {
  const targetStudentId =
    mode.value === 'ARCHIVED_REALLOCATED' && activeFallbackHolder.value
      ? activeFallbackHolder.value.studentProfileId
      : preview.value?.originalStudentProfileId;
  closeSheet();
  void router.push({
    path: '/calendar',
    query: targetStudentId ? { studentProfileId: targetStudentId } : undefined,
  });
}

function goToDirectedReverse(): void {
  const holder = firstUnscheduledReallocatedHolder.value;
  if (!holder || !preview.value) return;
  closeSheet();
  void router.push({
    path: `/${rolePrefix.value}/orders`,
    query: {
      openTransfer: '1',
      fromStudentId: holder.studentProfileId,
      toStudentId: preview.value.originalStudentProfileId,
      sourceOrderId: preview.value.orderId,
    },
  });
}

function triggerProofFileSelect(): void {
  proofFileInputRef.value?.click();
}

async function handleProofFileSelected(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (uploadedProofKeys.value.length >= MAX_PROOF_FILES) {
    modalError.value = t('m5.proofMaxFiveError');
    return;
  }

  proofUploading.value = true;
  proofUploadProgress.value = 0;
  modalError.value = '';
  try {
    const preparedFile = await prepareProofUploadFile(file);
    const contentType = preparedFile.type as AllowedFileContentType;
    const presigned = await getPresignedUploadUrl({
      bizType: 'refund_proof',
      contentType,
      fileSizeBytes: preparedFile.size,
      fileName: preparedFile.name,
    });
    await uploadFileToPresignedUrl(presigned.uploadUrl, preparedFile, contentType, (pct) => {
      proofUploadProgress.value = pct;
    });
    uploadedProofKeys.value.push(presigned.key);
    delete fieldErrors.value.proofKeys;
  } catch (err) {
    modalError.value = parseApiFormError(err).summary;
  } finally {
    proofUploading.value = false;
  }
}

function removeProofKey(index: number): void {
  uploadedProofKeys.value.splice(index, 1);
}

function openConfirmStep(): void {
  modalError.value = '';
  confirmModalError.value = '';
  fieldErrors.value = {};
  if (isOffline.value) {
    modalError.value = t('deductions.offlineUnavailableHint');
    return;
  }
  const errors: Record<string, string> = {};
  if (selectedLines.value.length === 0) {
    errors.lines = t('deductions.noSelectionError');
  }
  if (!isValidDeductionRemark(financeRemark.value)) {
    errors.financeRemark = financeRemarkTooLong.value
      ? t('deductions.financeRemarkTooLong')
      : t('deductions.financeRemarkRequired');
  }
  if (
    requiresFallbackProof.value &&
    (uploadedProofKeys.value.length < DEDUCTION_PROOF_MIN_KEYS ||
      uploadedProofKeys.value.length > DEDUCTION_PROOF_MAX_KEYS)
  ) {
    errors.proofKeys = t('deductions.proofRequiredError');
  }
  if (Object.keys(errors).length > 0) {
    fieldErrors.value = errors;
    return;
  }
  confirmValue.value = '';
  confirmTotalLessons.value = '';
  showConfirmModal.value = true;
}

async function handleSubmit(): Promise<void> {
  if (!preview.value) return;
  confirmModalError.value = '';
  fieldErrors.value = {};
  if (isOffline.value) {
    confirmModalError.value = t('deductions.offlineUnavailableHint');
    return;
  }
  const parsedTotalLessons = parseConfirmTotalLessons(confirmTotalLessons.value);
  if (parsedTotalLessons === null) {
    fieldErrors.value = {
      confirmTotalLessons: t('deductions.confirmTotalLessonsInvalid'),
    };
    return;
  }
  submitting.value = true;
  try {
    await createDeduction({
      orderId: preview.value.orderId,
      mode: mode.value,
      ...(mode.value === 'ARCHIVED_REALLOCATED' && activeFallbackHolder.value
        ? { targetStudentProfileId: activeFallbackHolder.value.studentProfileId }
        : {}),
      lines: activeLines.value.map((line) => ({
        priceTierPoints: line.priceTierPoints,
        extraPrepFeePoints: line.extraPrepFeePoints,
        lessonCount: clampLineCount(line),
      })),
      financeRemark: financeRemark.value.trim(),
      confirmValue: confirmValue.value.trim(),
      confirmTotalLessons: parsedTotalLessons,
      proofKeys: uploadedProofKeys.value,
    });
    showConfirmModal.value = false;
    emit('update:modelValue', false);
    emit('submitted');
  } catch (err) {
    const parsed = parseApiFormError(err);
    confirmModalError.value = parsed.summary;
    fieldErrors.value = parsed.fieldErrors;
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <DreamBottomSheet
    :visible="modelValue"
    :title="t('deductions.orderSheetTitle')"
    :subtitle="orderId"
    :error-message="modalError"
    @update:visible="(val) => { if (!val) closeSheet(); }"
  >
    <div v-if="loading" class="py-10 text-center text-[13px] font-medium text-slate-600">
      {{ t('common.loading') }}
    </div>

    <div v-else-if="preview" class="space-y-3.5">
      <!-- Offline Warning -->
      <div
        v-if="isOffline"
        data-testid="order-deduction-offline-hint"
        class="rounded-xl border border-amber-300 bg-amber-50/80 px-3 py-2 text-[12px] font-semibold text-amber-900"
      >
        {{ t('deductions.offlineUnavailableHint') }}
      </div>

      <!-- Section 1: Order Summary & 5-State Distribution -->
      <DreamCard variant="neutral" padding="p-3.5 space-y-2.5" data-testid="order-deduction-summary-card">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-[14px] font-bold text-slate-900">
                {{ preview.originalStudentCanonicalName }}
              </span>
              <span
                v-if="isOriginalArchived"
                data-testid="original-student-archived-badge"
                class="rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600"
              >
                {{ t('orders.archivedBadge') }}
              </span>
            </div>
            <p class="mt-0.5 text-[12px] font-medium text-slate-600">
              {{ preview.orderId }}
              <span v-if="orderMeta?.createdAt"> · {{ formatDateTime(orderMeta.createdAt) }}</span>
              · {{ t('orders.holderLabel') }}: {{ preview.holderDisplayName }}
            </p>
          </div>
          <div v-if="orderMeta?.receivedPoints !== undefined" class="shrink-0 text-right">
            <div class="text-[15px] font-bold text-slate-900">
              {{ orderMeta.receivedPoints }} {{ t('orders.pointsUnit') }}
            </div>
            <div v-if="orderMeta.totalLessons !== undefined" class="text-[11px] font-medium text-slate-600">
              {{ orderMeta.totalLessons }} {{ t('orders.lessonsUnit') }}
            </div>
          </div>
        </div>

        <div v-if="orderMeta?.items?.length" class="flex flex-wrap gap-1.5">
          <span
            v-for="(item, idx) in orderMeta.items"
            :key="idx"
            class="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 border border-slate-200"
          >
            {{ formatPriceTierWithPoints(item.priceTierPoints, locale) }} × {{ item.lessonCount }}
            <span v-if="orderMeta.hasExtraPrepFee" class="text-indigo-700">+10</span>
          </span>
        </div>

        <div class="grid grid-cols-3 gap-1.5 rounded-xl bg-white p-2.5 text-center text-[11px] sm:grid-cols-5">
          <div>
            <div class="text-slate-500">{{ t('orders.distCompleted') }}</div>
            <div class="mt-0.5 text-[13px] font-bold text-slate-900" data-testid="sheet-dist-completed">
              {{ preview.distribution.completedCount }}
            </div>
          </div>
          <div>
            <div class="text-slate-500">{{ t('orders.distScheduled') }}</div>
            <div class="mt-0.5 text-[13px] font-bold text-slate-900" data-testid="sheet-dist-scheduled">
              {{ preview.distribution.scheduledCount }}
            </div>
          </div>
          <div>
            <div class="text-slate-500">{{ t('orders.distUnscheduledRefundable') }}</div>
            <div class="mt-0.5 text-[13px] font-bold text-indigo-700" data-testid="sheet-dist-unscheduled">
              {{ preview.distribution.unscheduledRefundableCount }}
            </div>
          </div>
          <div>
            <div class="text-slate-500">{{ t('orders.distReallocated') }}</div>
            <div class="mt-0.5 text-[13px] font-bold text-slate-900" data-testid="sheet-dist-reallocated">
              {{ preview.distribution.reallocatedCount }}
            </div>
            <div
              v-if="preview.distribution.reallocatedUnscheduledCount > 0"
              class="text-[10px] font-medium text-amber-800"
            >
              {{
                t('orders.distReallocatedUnscheduledNote', {
                  count: preview.distribution.reallocatedUnscheduledCount,
                })
              }}
            </div>
          </div>
          <div>
            <div class="text-slate-500">{{ t('orders.distDeducted') }}</div>
            <div class="mt-0.5 text-[13px] font-bold text-rose-700" data-testid="sheet-dist-deducted">
              {{ preview.distribution.deductedCount }}
            </div>
          </div>
        </div>

        <div class="flex items-center justify-between text-[11px] font-medium text-slate-600 px-0.5">
          <span>
            {{ t('orders.distDeductedPoints') }}:
            <strong class="text-rose-700">{{ preview.distribution.deductedPoints }} {{ t('orders.pointsUnit') }}</strong>
          </span>
          <span>
            {{ t('orders.distRemainingEffectivePoints') }}:
            <strong class="text-slate-900">{{ preview.distribution.remainingEffectivePoints }} {{ t('orders.pointsUnit') }}</strong>
          </span>
        </div>
      </DreamCard>

      <!-- Section 2: Non-blocking Warning / Info Strips -->
      <div
        v-if="preview.thisOrderFutureScheduledCount > 0"
        data-testid="this-order-future-warning"
        class="space-y-2 rounded-xl border border-amber-300 bg-amber-50/80 px-3 py-2.5 text-[12px] font-medium text-amber-900"
      >
        <p>
          {{
            t('deductions.thisOrderFutureScheduledWarning', {
              count: preview.thisOrderFutureScheduledCount,
            })
          }}
        </p>
        <DreamButton variant="compact-pill" tone="amber" @click="goToCalendar">
          {{ t('deductions.goCalendarReleaseBtn') }}
        </DreamButton>
      </div>

      <div
        v-if="activeOtherOrdersFutureCount > 0"
        data-testid="other-orders-future-warning"
        class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] font-medium text-slate-700"
      >
        <span class="min-w-0 flex-1">
          {{
            t('deductions.otherOrdersFutureScheduledWarning', {
              count: activeOtherOrdersFutureCount,
            })
          }}
        </span>
        <DreamButton variant="text-link" @click="goToCalendar">
          {{ t('deductions.goCalendarBtn') }}
        </DreamButton>
      </div>

      <div
        v-if="preview.distribution.reallocatedCount > 0 && !isOriginalArchived"
        data-testid="reallocated-info-strip"
        class="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/60 px-3 py-2.5 text-[12px] font-medium text-indigo-900"
      >
        <p>
          {{
            t('deductions.reallocatedInfoLine', {
              total: preview.distribution.reallocatedCount,
              unscheduled: preview.distribution.reallocatedUnscheduledCount,
            })
          }}
        </p>
        <DreamButton
          v-if="preview.distribution.reallocatedUnscheduledCount > 0 && firstUnscheduledReallocatedHolder"
          variant="compact-pill"
          tone="indigo"
          data-testid="go-directed-reverse-btn"
          @click="goToDirectedReverse"
        >
          {{ t('deductions.goDirectedReverseBtn') }}
        </DreamButton>
      </div>

      <div
        v-if="preview.archivedFallbackEligible"
        data-testid="archived-fallback-panel"
        class="space-y-2 rounded-xl border border-amber-300 bg-amber-50/70 px-3 py-2.5"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span
            v-if="mode === 'ARCHIVED_REALLOCATED'"
            class="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900"
          >
            {{ t('deductions.archivedFallbackActiveBadge') }}
          </span>
          <DreamButton
            variant="compact-pill"
            tone="amber"
            data-testid="archived-fallback-toggle-btn"
            @click="toggleFallbackMode"
          >
            {{
              mode === 'ARCHIVED_REALLOCATED'
                ? t('deductions.archivedFallbackLockBtn')
                : t('deductions.archivedFallbackUnlockBtn')
            }}
          </DreamButton>
        </div>
        <DreamDrawerSelect
          v-if="mode === 'ARCHIVED_REALLOCATED' && preview.archivedFallbackHolders.length > 1"
          v-model="selectedFallbackStudentId"
          variant="field"
          :label="t('deductions.archivedFallbackHolderLabel')"
          :options="fallbackHolderOptions"
        />
      </div>

      <!-- Block State -->
      <div
        v-if="isBlocked"
        data-testid="order-deduction-blocked"
        class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-[12px] font-semibold text-rose-700"
      >
        {{ blockMessage }}
      </div>

      <!-- Section 3 & 4: Per-line Inputs + Exact Live Summary + Form -->
      <template v-else>
        <div class="space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[12px] font-bold text-slate-800">
              {{ t('deductions.groupTierLabel') }}
            </span>
            <div class="flex items-center gap-3">
              <DreamButton variant="text-link" data-testid="order-reset-btn" @click="resetLineInputs">
                {{ t('deductions.orderResetBtn') }}
              </DreamButton>
              <DreamButton variant="text-link" data-testid="order-clear-all-btn" @click="fillAllLines">
                {{ t('deductions.orderClearAllBtn') }}
              </DreamButton>
            </div>
          </div>

          <p
            v-if="fieldErrors.lines"
            class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-700"
          >
            {{ fieldErrors.lines }}
          </p>

          <div
            v-for="line in activeLines"
            :key="lineKey(line)"
            :data-testid="`deduction-line-${line.priceTierPoints}-${line.extraPrepFeePoints}`"
            class="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5"
          >
            <div class="min-w-0 text-[12px]">
              <div class="font-semibold text-slate-900">
                {{ formatPriceTierWithPoints(line.priceTierPoints, locale) }}
                <span v-if="line.extraPrepFeePoints > 0" class="ml-1 text-indigo-700 font-bold">
                  +{{ line.extraPrepFeePoints }}
                </span>
              </div>
              <div class="mt-0.5 text-slate-600">
                {{ t('deductions.lineRefundableLabel', { count: line.refundableCount }) }}
                ·
                {{
                  t('deductions.lineRemainingLabel', {
                    count: Math.max(0, line.refundableCount - clampLineCount(line)),
                  })
                }}
              </div>
            </div>

            <div class="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                class="grid h-8 w-8 place-items-center rounded-lg border border-slate-300 bg-white text-[14px] font-bold text-slate-800 hover:bg-slate-50"
                :data-testid="`line-minus-${line.priceTierPoints}-${line.extraPrepFeePoints}`"
                @click="stepLineCount(line, -1)"
              >
                −
              </button>
              <div class="w-16">
                <DreamFormInput
                  :model-value="lineCounts[lineKey(line)] ?? 0"
                  type="number"
                  :placeholder="t('deductions.deductCountLabel')"
                  :data-testid="`line-input-${line.priceTierPoints}-${line.extraPrepFeePoints}`"
                  @update:model-value="(val) => setLineCountInput(line, val)"
                />
              </div>
              <button
                type="button"
                class="grid h-8 w-8 place-items-center rounded-lg border border-slate-300 bg-white text-[14px] font-bold text-slate-800 hover:bg-slate-50"
                :data-testid="`line-plus-${line.priceTierPoints}-${line.extraPrepFeePoints}`"
                @click="stepLineCount(line, 1)"
              >
                +
              </button>
            </div>
          </div>

          <div
            data-testid="live-fifo-summary"
            class="rounded-2xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-center text-[13px] font-bold text-indigo-950"
          >
            {{
              t('deductions.liveSummaryLine', {
                deduct: totalDeductLessons,
                points: totalRefundPoints,
                remaining: remainingAfterDeduct,
              })
            }}
          </div>
        </div>

        <DreamFormTextarea
          v-model="financeRemark"
          :label="t('deductions.financeRemarkLabel')"
          :placeholder="t('deductions.financeRemarkPlaceholder')"
          :maxlength="200"
          :rows="2"
          :error="financeRemarkError"
          data-testid="order-deduction-remark"
        />

        <!-- Proof Upload -->
        <div class="space-y-2">
          <div class="text-[12px] font-semibold text-slate-700">
            {{ t('deductions.proofKeysLabel') }}
          </div>
          <p class="text-[11px] font-medium" :class="requiresFallbackProof ? 'text-amber-800 font-semibold' : 'text-slate-600'">
            {{
              requiresFallbackProof
                ? t('deductions.proofUploadRequiredHint')
                : t('deductions.proofUploadHint')
            }}
          </p>
          <input
            ref="proofFileInputRef"
            type="file"
            accept="image/jpeg,image/png,application/pdf"
            class="hidden"
            @change="handleProofFileSelected"
          />
          <div class="flex items-center justify-between gap-2">
            <DreamButton
              variant="secondary"
              size="sm"
              :loading="proofUploading"
              @click="triggerProofFileSelect"
            >
              {{
                proofUploading
                  ? t('orders.uploadingProof', { percent: proofUploadProgress })
                  : t('deductions.uploadProofBtn')
              }}
            </DreamButton>
            <span v-if="uploadedProofKeys.length > 0" class="text-[12px] font-semibold text-emerald-700">
              {{ t('orders.uploadedProofCount', { count: uploadedProofKeys.length }) }}
            </span>
          </div>
          <div v-if="uploadedProofKeys.length > 0" class="flex flex-wrap gap-1.5">
            <span
              v-for="(key, index) in uploadedProofKeys"
              :key="`${key}-${index}`"
              class="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800"
            >
              {{ t('orders.proofChipLabel', { index: index + 1 }) }}
              <button
                type="button"
                class="grid h-4 w-4 place-items-center rounded-full text-emerald-700 hover:bg-emerald-100"
                @click="removeProofKey(index)"
              >
                ×
              </button>
            </span>
          </div>
          <p v-if="fieldErrors.proofKeys" class="text-[11px] font-medium text-rose-600">
            {{ fieldErrors.proofKeys }}
          </p>
        </div>
      </template>
    </div>

    <template #footer>
      <div class="flex gap-2">
        <DreamButton variant="secondary" class="flex-1" @click="closeSheet">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          class="flex-1"
          data-testid="order-deduction-proceed-btn"
          :disabled="!canProceedToConfirm"
          @click="openConfirmStep"
        >
          {{ t('deductions.proceedConfirmBtn') }}
        </DreamButton>
      </div>
    </template>
  </DreamBottomSheet>

  <!-- Section 5: Dual-Factor Blind Confirmation Modal -->
  <DreamModal
    v-model:visible="showConfirmModal"
    :title="t('deductions.blindConfirmTitle')"
    :error-message="confirmModalError"
    :z-index="2600"
  >
    <div v-if="preview" class="space-y-3">
      <div class="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-[12px]">
        <div class="font-semibold text-slate-900">
          {{ t('deductions.confirmOrderIdLine', { orderId: preview.orderId }) }}
        </div>
        <div class="text-slate-700">
          {{
            t('deductions.confirmOriginalStudentLine', {
              name: preview.originalStudentCanonicalName,
            })
          }}
        </div>
        <div
          v-if="mode === 'ARCHIVED_REALLOCATED' && activeFallbackHolder"
          data-testid="confirm-actual-holder-highlight"
          class="rounded-lg border border-amber-300 bg-amber-100 px-2.5 py-1.5 font-bold text-amber-950"
        >
          {{
            t('deductions.confirmActualHolderHighlight', {
              name: activeFallbackHolder.studentCanonicalName,
            })
          }}
        </div>
        <div
          v-for="row in selectedLines"
          :key="lineKey(row.line)"
          class="text-slate-700"
        >
          {{ formatPriceTierWithPoints(row.line.priceTierPoints, locale) }}
          <span v-if="row.line.extraPrepFeePoints > 0">(+{{ row.line.extraPrepFeePoints }})</span>
          × {{ row.lessonCount }} {{ t('orders.lessonsUnit') }} =
          {{ row.points }} {{ t('orders.pointsUnit') }}
        </div>
        <div class="pt-1 font-bold text-slate-900">
          {{
            t('deductions.blindConfirmTotalsLine', {
              lessons: totalDeductLessons,
              points: totalRefundPoints,
            })
          }}
        </div>
        <div class="text-slate-700">
          {{ t('deductions.blindConfirmRemarkLine', { remark: financeRemark.trim() }) }}
        </div>
      </div>

      <div class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-semibold text-rose-700">
        {{ t('deductions.irreversibleWarning') }}
      </div>

      <p
        v-if="isOffline"
        class="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] font-semibold text-amber-900"
      >
        {{ t('deductions.offlineUnavailableHint') }}
      </p>

      <DreamFormInput
        v-model="confirmValue"
        data-testid="confirm-blind-value-input"
        :label="
          mode === 'ARCHIVED_REALLOCATED'
            ? t('deductions.confirmOrderIdLabel')
            : t('deductions.confirmNicknameLabel')
        "
        :placeholder="
          mode === 'ARCHIVED_REALLOCATED'
            ? t('deductions.confirmOrderIdPlaceholder', { orderId: preview.orderId })
            : undefined
        "
        :error="fieldErrors.confirmValue"
      />

      <DreamFormInput
        v-model="confirmTotalLessons"
        type="number"
        data-testid="confirm-total-lessons-input"
        :label="t('deductions.confirmTotalLessonsLabel')"
        :error="fieldErrors.confirmTotalLessons"
      />
    </div>

    <template #footer>
      <div class="flex gap-2">
        <DreamButton variant="secondary" class="flex-1" @click="showConfirmModal = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          class="flex-1"
          data-testid="order-deduction-submit-btn"
          :loading="submitting"
          :disabled="isOffline"
          @click="handleSubmit"
        >
          {{ t('deductions.submitDeductionBtn') }}
        </DreamButton>
      </div>
    </template>
  </DreamModal>
</template>
