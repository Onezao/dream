<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../../stores/auth';
import { usePageHeaderStore } from '../../stores/pageHeader';
import {
  DreamButton,
  DreamCard,
  DreamEntityErrorState,
  DreamImagePreviewModal,
  DreamModal,
  type DreamEntityErrorKind,
} from '../../components/ui';
import { getDeductionDetail, type CreditDeductionDetailDto } from '../../api/orders';
import { getPrivateReadUrl } from '../../api/file';
import { parseApiFormError } from '../../utils/apiError';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const pageHeaderStore = usePageHeaderStore();

const deductionId = computed(() => String(route.params.id ?? '').trim());
const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const fallbackListPath = computed(() => (isAdmin.value ? '/admin/deductions' : '/monitor/deductions'));

const loading = ref(false);
const errorKind = ref<DreamEntityErrorKind | null>(null);
const errorDescription = ref('');
const detailData = ref<CreditDeductionDetailDto | null>(null);

interface ProofPreviewState {
  url: string;
  loading: boolean;
  error: boolean;
}

const proofPreviewStates = ref<Record<string, ProofPreviewState>>({});
const showImagePreview = ref(false);
const showPdfModal = ref(false);
const previewProofKey = ref('');

function isPdfObjectKey(key: string): boolean {
  return key.trim().toLowerCase().endsWith('.pdf');
}

function ensureProofPreviewState(key: string): ProofPreviewState {
  const existing = proofPreviewStates.value[key];
  if (existing) return existing;
  const created: ProofPreviewState = { url: '', loading: false, error: false };
  proofPreviewStates.value[key] = created;
  return created;
}

function proofPreviewUrl(key: string): string {
  return proofPreviewStates.value[key]?.url ?? '';
}

function proofPreviewError(key: string): boolean {
  return proofPreviewStates.value[key]?.error === true;
}

function proofPreviewLoading(key: string): boolean {
  return proofPreviewStates.value[key]?.loading === true;
}

function markProofPreviewError(key: string): void {
  const state = ensureProofPreviewState(key);
  state.url = '';
  state.error = true;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

function sourceTagLabel(tag: string | null): string {
  if (tag === 'DISSOLVE_REFUND') return t('deductions.sourceTagDissolveRefund');
  if (tag === 'DISSOLVE_CARRYOVER') return t('deductions.sourceTagDissolveCarryover');
  return tag ?? '';
}

function resolveHolderName(holderAccountId: string, displayName?: string): string {
  if (displayName && displayName.trim()) {
    return displayName;
  }
  if (holderAccountId === authStore.userInfo?.id) {
    return t('orders.holderSelf');
  }
  return t('orders.holderMonitor');
}

function isAuthRoute(path: string): boolean {
  return ['/login', '/register', '/signup', '/forgot-password'].some((prefix) =>
    path.startsWith(prefix)
  );
}

function handleBack(): void {
  const historyBack: unknown = typeof window !== 'undefined' ? window.history.state?.back : undefined;
  if (typeof historyBack === 'string' && historyBack.length > 0 && !isAuthRoute(historyBack)) {
    router.back();
    return;
  }
  void router.push(fallbackListPath.value);
}

function goBackToList(): void {
  void router.push(fallbackListPath.value);
}

function openOrderDetail(orderId: string): void {
  if (!orderId) return;
  void router.push(`/orders/${orderId}`);
}

const subjectDisplay = computed(() => {
  const d = detailData.value;
  if (!d) return '';
  if (d.deduction.deductionKind === 'GROUP_CLASS_DISSOLVE') {
    return d.className || t('deductions.unnamedClass');
  }
  return d.studentNickname || t('deductions.unnamedStudent');
});

const kindBadgeLabel = computed(() => {
  const d = detailData.value?.deduction;
  if (!d) return '';
  return d.deductionKind === 'GROUP_CLASS_DISSOLVE'
    ? t('deductions.kindGroupDissolve')
    : t('deductions.kindManual');
});

function syncPageHeader(): void {
  const d = detailData.value?.deduction;
  pageHeaderStore.setOverride({
    title: d ? `${t('deductions.detailTitle')} · ${d.id}` : t('deductions.detailTitle'),
    subtitle: d ? subjectDisplay.value : deductionId.value,
    showBack: true,
    hideBottomTabs: true,
    rightBadge: d ? kindBadgeLabel.value : '',
    helpKey: 'orders',
    onBack: handleBack,
  });
}

function resolveErrorKind(err: unknown): DreamEntityErrorKind {
  const errObj = err as { response?: { status?: number }; status?: number; statusCode?: number };
  const status = errObj?.response?.status ?? errObj?.status ?? errObj?.statusCode;
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  const code = parseApiFormError(err).code ?? '';
  if (code.includes('FORBIDDEN')) return 'forbidden';
  if (code.includes('NOT_FOUND')) return 'not_found';
  return 'error';
}

async function loadProofPreview(key: string): Promise<void> {
  const id = detailData.value?.deduction.id ?? deductionId.value;
  if (!key || !id) return;
  const state = ensureProofPreviewState(key);
  state.loading = true;
  state.error = false;
  try {
    const res = await getPrivateReadUrl({
      key,
      resourceType: 'credit_deduction',
      resourceId: id,
    });
    state.url = res.readUrl;
  } catch {
    state.url = '';
    state.error = true;
  } finally {
    state.loading = false;
  }
}

async function loadProofPreviews(): Promise<void> {
  const proofs = detailData.value?.proofs ?? [];
  proofPreviewStates.value = {};
  await Promise.all(proofs.map((proof) => loadProofPreview(proof.objectKey)));
}

async function loadDetail(id: string): Promise<void> {
  if (!id) {
    errorKind.value = 'not_found';
    detailData.value = null;
    syncPageHeader();
    return;
  }
  loading.value = true;
  errorKind.value = null;
  errorDescription.value = '';
  try {
    const response = await getDeductionDetail(id);
    if (deductionId.value !== id) return;
    detailData.value = response;
    syncPageHeader();
    await loadProofPreviews();
  } catch (err) {
    if (deductionId.value !== id) return;
    detailData.value = null;
    errorKind.value = resolveErrorKind(err);
    errorDescription.value =
      errorKind.value === 'error' ? parseApiFormError(err).summary : '';
    syncPageHeader();
  } finally {
    if (deductionId.value === id) {
      loading.value = false;
    }
  }
}

function openProofPreview(objectKey: string): void {
  previewProofKey.value = objectKey;
  if (!proofPreviewStates.value[objectKey]?.url && !proofPreviewStates.value[objectKey]?.loading) {
    void loadProofPreview(objectKey);
  }
  if (isPdfObjectKey(objectKey)) {
    showPdfModal.value = true;
  } else {
    showImagePreview.value = true;
  }
}

const previewProofState = computed(() =>
  previewProofKey.value ? proofPreviewStates.value[previewProofKey.value] : undefined
);
const previewProofUrl = computed(() =>
  previewProofKey.value ? proofPreviewUrl(previewProofKey.value) : ''
);

function openProofPdfInNewWindow(): void {
  const url = previewProofUrl.value;
  if (!url || typeof window === 'undefined') return;
  window.open(url, '_blank', 'noopener,noreferrer');
}

async function retryPreviewProof(): Promise<void> {
  if (previewProofKey.value) {
    await loadProofPreview(previewProofKey.value);
  }
}

watch(
  deductionId,
  (nextId) => {
    void loadDetail(nextId);
  },
  { immediate: false }
);

onMounted(() => {
  syncPageHeader();
  void loadDetail(deductionId.value);
});

onUnmounted(() => {
  pageHeaderStore.reset();
});
</script>

<template>
  <div class="min-h-screen bg-slate-50 pb-10">
    <div v-if="loading" class="py-16 text-center text-[13px] font-medium text-slate-600">
      {{ t('common.loading') }}
    </div>

    <DreamEntityErrorState
      v-else-if="errorKind"
      :kind="errorKind"
      :description="errorDescription || undefined"
      @back="goBackToList"
    />

    <div v-else-if="detailData" class="mx-auto max-w-3xl space-y-3 px-4 py-4">
      <!-- 1. Summary Card -->
      <DreamCard variant="neutral" padding="p-4">
        <div class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5 min-w-0">
              <span class="text-[15px] font-bold text-slate-900">
                <template v-if="detailData.deduction.deductionKind === 'GROUP_CLASS_DISSOLVE'">🏫 </template>
                {{ subjectDisplay }}
              </span>
              <span
                v-if="detailData.deduction.deductionKind === 'GROUP_CLASS_DISSOLVE' && detailData.deduction.sourceTag"
                class="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-900"
              >
                {{ sourceTagLabel(detailData.deduction.sourceTag) }}
              </span>
              <span
                v-if="detailData.deduction.isAdminFallback"
                class="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900"
              >
                {{ t('deductions.adminFallbackBadge') }}
              </span>
            </div>
            <span class="text-[12px] font-medium text-slate-500">
              {{ detailData.deduction.id }}
            </span>
          </div>

          <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div class="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div class="text-[11px] font-medium text-slate-600">
                {{ t('deductions.summaryDeductLessons') }}
              </div>
              <div class="mt-1 text-[16px] font-bold text-slate-900">
                {{ detailData.deduction.totalLessons }}
                <span class="text-[12px] font-semibold text-slate-600">{{ t('orders.lessonsUnit') }}</span>
              </div>
            </div>
            <div class="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div class="text-[11px] font-medium text-slate-600">
                {{ t('deductions.summaryRefundPoints') }}
              </div>
              <div class="mt-1 text-[16px] font-bold text-slate-900">
                {{ detailData.deduction.totalPoints }}
                <span class="text-[12px] font-semibold text-slate-600">{{ t('orders.pointsUnit') }}</span>
              </div>
            </div>
            <div class="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div class="text-[11px] font-medium text-slate-600">
                {{ t('deductions.operatorLabel') }}
              </div>
              <div class="mt-1 truncate text-[13px] font-bold text-slate-900">
                {{ resolveHolderName(detailData.deduction.operatorAccountId, detailData.operatorName) }}
              </div>
            </div>
            <div class="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div class="text-[11px] font-medium text-slate-600">
                {{ t('deductions.createdAtLabel') }}
              </div>
              <div class="mt-1 text-[12px] font-semibold text-slate-900">
                {{ formatDateTime(detailData.deduction.createdAt) }}
              </div>
            </div>
          </div>
        </div>
      </DreamCard>

      <!-- 2. Finance Remark Card -->
      <DreamCard variant="neutral" padding="p-4">
        <div class="space-y-1.5">
          <h2 class="text-[13px] font-bold text-slate-900">
            {{ t('deductions.financeRemarkLabel') }}
          </h2>
          <p class="whitespace-pre-wrap text-[13px] leading-relaxed text-slate-700">
            {{ detailData.deduction.financeRemark || '—' }}
          </p>
        </div>
      </DreamCard>

      <!-- 3. Allocation Slices -->
      <DreamCard variant="neutral" padding="p-4">
        <div class="space-y-2.5">
          <h2 class="text-[13px] font-bold text-slate-900">
            {{ t('deductions.slicesSectionTitle') }}
          </h2>
          <div v-if="detailData.slices.length === 0" class="text-[13px] text-slate-500">
            —
          </div>
          <div v-else class="space-y-2">
            <button
              v-for="slice in detailData.slices"
              :key="slice.id"
              type="button"
              data-testid="deduction-slice-item"
              class="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-left transition hover:border-indigo-300 hover:bg-indigo-50/40 focus:outline-none focus:ring-2 focus:ring-indigo-300"
              @click="openOrderDetail(slice.orderId)"
            >
              <div class="min-w-0 flex-1">
                <div class="truncate text-[13px] font-bold text-indigo-700">
                  {{ slice.orderId }}
                </div>
                <div class="mt-0.5 truncate text-[12px] text-slate-600">
                  {{ resolveHolderName(slice.holderAccountId, slice.holderDisplayName) }}
                </div>
              </div>
              <div class="shrink-0 text-right">
                <div class="text-[13px] font-bold text-slate-900">
                  {{ slice.lessonCount }} {{ t('orders.lessonsUnit') }} ·
                  {{ slice.points }} {{ t('orders.pointsUnit') }}
                </div>
                <div class="mt-0.5 text-[11px] font-semibold text-indigo-600">
                  {{ t('deductions.viewOrderDetail') }} →
                </div>
              </div>
            </button>
          </div>
        </div>
      </DreamCard>

      <!-- 4. Transfer Proofs -->
      <DreamCard variant="neutral" padding="p-4">
        <div class="space-y-2.5">
          <h2 class="text-[13px] font-bold text-slate-900">
            {{ t('deductions.proofsSectionTitle') }}
          </h2>
          <div v-if="detailData.proofs.length === 0" class="text-[13px] text-slate-500">
            {{ t('deductions.noProofsLabel') }}
          </div>
          <div v-else class="grid grid-cols-3 gap-2 sm:grid-cols-4">
            <button
              v-for="proof in detailData.proofs"
              :key="proof.id"
              type="button"
              data-testid="deduction-proof-item"
              class="relative aspect-square w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-50 transition hover:border-indigo-300 focus:outline-none focus:ring-2 focus:ring-indigo-300"
              @click="openProofPreview(proof.objectKey)"
            >
              <template v-if="isPdfObjectKey(proof.objectKey)">
                <span class="flex h-full w-full flex-col items-center justify-center gap-1 text-slate-600">
                  <span class="text-[11px] font-bold">{{ t('orders.proofPdfLabel') }}</span>
                </span>
              </template>
              <img
                v-else-if="proofPreviewUrl(proof.objectKey)"
                :src="proofPreviewUrl(proof.objectKey)"
                :alt="t('orders.proofImageAlt')"
                class="h-full w-full object-cover"
                @error="markProofPreviewError(proof.objectKey)"
              />
              <span
                v-else-if="proofPreviewError(proof.objectKey)"
                class="flex h-full w-full items-center justify-center px-1.5 text-center text-[11px] font-semibold text-rose-700"
              >
                {{ t('orders.proofPreviewFailed') }}
              </span>
              <span
                v-else
                class="flex h-full w-full items-center justify-center text-[11px] font-semibold text-slate-600"
              >
                {{
                  proofPreviewLoading(proof.objectKey)
                    ? t('common.loading')
                    : t('orders.proofPreviewTitle')
                }}
              </span>
            </button>
          </div>
        </div>
      </DreamCard>
    </div>

    <!-- Image Lightbox Preview -->
    <DreamImagePreviewModal
      v-model:visible="showImagePreview"
      :src="previewProofUrl"
      :title="t('orders.proofPreviewTitle')"
      :alt="t('orders.proofImageAlt')"
      :loading="Boolean(previewProofState?.loading)"
      :error-message="previewProofState?.error ? t('orders.proofPreviewFailed') : ''"
    />

    <!-- PDF Preview Modal -->
    <DreamModal
      v-model:visible="showPdfModal"
      :title="t('orders.proofPreviewTitle')"
    >
      <div class="space-y-3">
        <div
          v-if="previewProofState?.loading"
          class="py-10 text-center text-[13px] font-medium text-slate-600"
        >
          {{ t('common.loading') }}
        </div>
        <div
          v-else-if="previewProofState?.error"
          class="space-y-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-center"
        >
          <p class="text-[13px] font-medium text-rose-700">
            {{ t('orders.proofPreviewFailed') }}
          </p>
          <DreamButton variant="secondary" size="sm" @click="retryPreviewProof">
            {{ t('common.retry') }}
          </DreamButton>
        </div>
        <div
          v-else-if="previewProofUrl"
          class="space-y-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-6 text-center"
        >
          <p class="text-[13px] font-semibold text-slate-700">
            {{ t('orders.proofPdfLabel') }}
          </p>
          <DreamButton variant="secondary" block @click="openProofPdfInNewWindow">
            {{ t('orders.proofOpenPdfBtn') }}
          </DreamButton>
        </div>
      </div>
      <template #footer>
        <DreamButton variant="secondary" block @click="showPdfModal = false">
          {{ t('common.close') }}
        </DreamButton>
      </template>
    </DreamModal>
  </div>
</template>
