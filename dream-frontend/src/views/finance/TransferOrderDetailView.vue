<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamFilterPills,
  DreamFormInput,
  DreamModal,
  type DreamFilterOption,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  approveTransferOrder,
  directReconcileTransferOrder,
  getTransferOrderDetail,
  rejectTransferOrder,
  submitTransferProof,
  voidTransferOrder,
  type TransferOrderDetailDto,
  type TransferOrderItemDto,
} from '../../api/finance';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();

const orderId = computed(() => String(route.params.id ?? ''));
const isPermanentSuperAdmin = computed(() => Boolean(authStore.isPermanentPrimary));

const loading = ref(false);
const pageError = ref('');
const detail = ref<TransferOrderDetailDto | null>(null);
const groupView = ref<string>('STUDENT');

const groupViewOptions = computed<DreamFilterOption[]>(() => [
  { value: 'STUDENT', label: t('m5.groupByStudent') },
  { value: 'TEACHER', label: t('m5.groupByTeacher') },
]);

const groupedItems = computed(() => {
  const items = detail.value?.items ?? [];
  const map = new Map<string, { key: string; totalPoints: number; items: TransferOrderItemDto[] }>();
  for (const item of items) {
    const key =
      groupView.value === 'STUDENT'
        ? item.studentProfileId || item.classId || 'UNKNOWN'
        : item.teacherId || 'UNKNOWN';
    const existing = map.get(key) ?? { key, totalPoints: 0, items: [] };
    existing.totalPoints += item.pointsSnapshot;
    existing.items.push(item);
    map.set(key, existing);
  }
  return Array.from(map.values());
});

async function fetchDetail(): Promise<void> {
  if (!orderId.value) return;
  loading.value = true;
  pageError.value = '';
  try {
    detail.value = await getTransferOrderDetail(orderId.value);
  } catch (err) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
  }
}

onMounted(fetchDetail);

// Submit Proof Sheet
const showProofSheet = ref(false);
const proofSaving = ref(false);
const proofModalError = ref('');
const proofKeysInput = ref('');
const proxyNoteInput = ref('');

function openProofSheet(): void {
  proofModalError.value = '';
  proofKeysInput.value = '';
  proxyNoteInput.value = '';
  showProofSheet.value = true;
}

async function handleSubmitProof(): Promise<void> {
  proofSaving.value = true;
  proofModalError.value = '';
  try {
    const proofFileKeys = proofKeysInput.value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    await submitTransferProof(orderId.value, {
      proofFileKeys: proofFileKeys.length > 0 ? proofFileKeys : undefined,
      proxyNote: proxyNoteInput.value.trim() || undefined,
    });
    showProofSheet.value = false;
    await fetchDetail();
  } catch (err) {
    proofModalError.value = parseApiFormError(err).summary;
  } finally {
    proofSaving.value = false;
  }
}

// Reject Modal (Permanent Master Admin Only)
const showRejectModal = ref(false);
const rejectSaving = ref(false);
const rejectModalError = ref('');
const rejectReasonInput = ref('');

function openRejectModal(): void {
  rejectModalError.value = '';
  rejectReasonInput.value = '';
  showRejectModal.value = true;
}

async function handleReject(): Promise<void> {
  if (!rejectReasonInput.value.trim()) return;
  rejectSaving.value = true;
  rejectModalError.value = '';
  try {
    await rejectTransferOrder(orderId.value, rejectReasonInput.value.trim());
    showRejectModal.value = false;
    await fetchDetail();
  } catch (err) {
    rejectModalError.value = parseApiFormError(err).summary;
  } finally {
    rejectSaving.value = false;
  }
}

// Void Draft Modal
const showVoidModal = ref(false);
const voidSaving = ref(false);
const voidModalError = ref('');
const voidReasonInput = ref('');

function openVoidModal(): void {
  voidModalError.value = '';
  voidReasonInput.value = '';
  showVoidModal.value = true;
}

async function handleVoid(): Promise<void> {
  if (!voidReasonInput.value.trim()) return;
  voidSaving.value = true;
  voidModalError.value = '';
  try {
    await voidTransferOrder(orderId.value, voidReasonInput.value.trim());
    showVoidModal.value = false;
    await fetchDetail();
  } catch (err) {
    voidModalError.value = parseApiFormError(err).summary;
  } finally {
    voidSaving.value = false;
  }
}

// Permanent Master Admin Direct Actions
const actionSaving = ref(false);

async function handleApprove(): Promise<void> {
  actionSaving.value = true;
  pageError.value = '';
  try {
    await approveTransferOrder(orderId.value);
    await fetchDetail();
  } catch (err) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    actionSaving.value = false;
  }
}

async function handleDirectReconcile(): Promise<void> {
  actionSaving.value = true;
  pageError.value = '';
  try {
    await directReconcileTransferOrder(orderId.value);
    await fetchDetail();
  } catch (err) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    actionSaving.value = false;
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
        <!-- Summary Card -->
        <DreamCard variant="neutral">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="font-mono text-[15px] font-bold text-slate-900">
                {{ detail.order.orderNo }}
              </div>
              <p v-if="detail.order.weekStartDate" class="mt-0.5 text-[12px] text-slate-600">
                {{ detail.order.weekStartDate }} ~ {{ detail.order.weekEndDate }}
              </p>
            </div>
            <span
              class="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-800"
            >
              {{ detail.order.status }}
            </span>
          </div>

          <div
            v-if="detail.order.rejectReason"
            class="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-medium text-amber-900"
          >
            {{ t('m5.rejectReasonAlert', { reason: detail.order.rejectReason }) }}
          </div>

          <div class="mt-3 grid grid-cols-3 gap-3 border-t border-slate-100 pt-3">
            <div>
              <div class="text-[11px] text-slate-500">{{ t('m5.cashDuePointsLabel') }}</div>
              <div class="text-[18px] font-bold tabular-nums text-slate-900">
                {{ t('m5.pointsUnit', { points: detail.order.cashDuePoints }) }}
              </div>
            </div>
            <div>
              <div class="text-[11px] text-slate-500">{{ t('m5.prePooledPointsLabel') }}</div>
              <div class="text-[16px] font-semibold tabular-nums text-slate-700">
                {{ t('m5.pointsUnit', { points: detail.order.prePooledPoints }) }}
              </div>
            </div>
            <div class="text-right">
              <div class="text-[11px] text-slate-500">{{ t('m5.totalPointsLabel') }}</div>
              <div class="text-[16px] font-semibold tabular-nums text-slate-700">
                {{ t('m5.pointsUnit', { points: detail.order.totalPoints }) }}
              </div>
            </div>
          </div>
        </DreamCard>

        <!-- Proof Keys -->
        <DreamCard v-if="detail.order.proofFileKeys.length > 0" variant="neutral">
          <h3 class="text-[13px] font-bold text-slate-900">{{ t('m5.proofListTitle') }}</h3>
          <ul class="mt-2 space-y-1.5">
            <li
              v-for="key in detail.order.proofFileKeys"
              :key="key"
              class="rounded-lg bg-slate-50 px-3 py-2 font-mono text-[12px] text-slate-700 break-all"
            >
              {{ key }}
            </li>
          </ul>
        </DreamCard>

        <!-- Dual-View Ledger -->
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-[14px] font-bold text-slate-900">{{ t('m5.itemsListTitle') }}</h3>
            <DreamFilterPills v-model="groupView" :options="groupViewOptions" size="sm" />
          </div>

          <DreamCard v-for="group in groupedItems" :key="group.key" variant="neutral">
            <div class="flex items-center justify-between border-b border-slate-100 pb-2">
              <span class="font-mono text-[13px] font-bold text-slate-900">{{ group.key }}</span>
              <span class="text-[13px] font-bold tabular-nums text-indigo-700">
                {{ t('m5.pointsUnit', { points: group.totalPoints }) }}
              </span>
            </div>
            <div class="mt-2 divide-y divide-slate-100">
              <div
                v-for="item in group.items"
                :key="item.id"
                class="flex items-center justify-between py-2 text-[12px]"
              >
                <div>
                  <div class="font-medium text-slate-800">
                    {{ item.lessonDate || 'UNSCHEDULED' }} · {{ item.slotKind }}
                  </div>
                  <div class="text-[11px] text-slate-500">
                    {{
                      item.poolSourceTag === 'PRE_POOLED_RECONCILE'
                        ? t('m5.poolPrePooled')
                        : t('m5.poolMonitorDue')
                    }}
                  </div>
                </div>
                <span class="font-semibold tabular-nums text-slate-900">
                  {{ t('m5.pointsUnit', { points: item.pointsSnapshot }) }}
                </span>
              </div>
            </div>
          </DreamCard>
        </div>
      </template>
    </div>

    <!-- Sticky Footer Actions -->
    <div
      v-if="
        detail &&
        (detail.order.status === 'DRAFT_PENDING_PAY' || detail.order.status === 'PENDING_CONFIRM')
      "
      class="fixed bottom-0 inset-x-0 border-t border-slate-200/80 bg-white/95 backdrop-blur px-4 py-3"
    >
      <div class="mx-auto flex max-w-2xl flex-wrap items-center justify-end gap-2">
        <template v-if="detail.order.status === 'DRAFT_PENDING_PAY'">
          <DreamButton variant="danger" @click="openVoidModal">
            {{ t('m5.voidDraft') }}
          </DreamButton>
          <DreamButton
            v-if="isPermanentSuperAdmin && detail.order.cashDuePoints === 0"
            variant="secondary"
            :loading="actionSaving"
            @click="handleDirectReconcile"
          >
            {{ t('m5.directReconcile') }}
          </DreamButton>
          <DreamButton variant="primary" @click="openProofSheet">
            {{ t('m5.submitProof') }}
          </DreamButton>
        </template>

        <template
          v-else-if="detail.order.status === 'PENDING_CONFIRM' && isPermanentSuperAdmin"
        >
          <DreamButton variant="danger" @click="openRejectModal">
            {{ t('m5.rejectTransfer') }}
          </DreamButton>
          <DreamButton variant="primary" :loading="actionSaving" @click="handleApprove">
            {{ t('m5.approveTransfer') }}
          </DreamButton>
        </template>
      </div>
    </div>

    <!-- Submit Proof Bottom Sheet -->
    <DreamBottomSheet
      v-model:visible="showProofSheet"
      :title="t('m5.submitProof')"
      :error-message="proofModalError"
    >
      <div class="space-y-3">
        <DreamFormInput
          v-model="proofKeysInput"
          :label="t('m5.proofKeysLabel')"
          placeholder="receipt_01.jpg, receipt_02.jpg"
        />
        <DreamFormInput v-model="proxyNoteInput" :label="t('m5.proxyNoteLabel')" />
      </div>
      <template #footer>
        <div class="flex items-center justify-end gap-2.5">
          <DreamButton variant="secondary" @click="showProofSheet = false">
            {{ t('m5.cancel') }}
          </DreamButton>
          <DreamButton variant="primary" :loading="proofSaving" @click="handleSubmitProof">
            {{ proofSaving ? t('m5.submitting') : t('m5.confirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Reject Modal -->
    <DreamModal
      v-model:visible="showRejectModal"
      :title="t('m5.rejectTransfer')"
      :error-message="rejectModalError"
    >
      <DreamFormInput v-model="rejectReasonInput" :label="t('m5.rejectReasonLabel')" />
      <template #footer>
        <DreamButton variant="secondary" @click="showRejectModal = false">
          {{ t('m5.cancel') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          :loading="rejectSaving"
          :disabled="!rejectReasonInput.trim()"
          @click="handleReject"
        >
          {{ rejectSaving ? t('m5.submitting') : t('m5.confirm') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Void Modal -->
    <DreamModal
      v-model:visible="showVoidModal"
      :title="t('m5.voidDraft')"
      :error-message="voidModalError"
    >
      <DreamFormInput v-model="voidReasonInput" :label="t('m5.voidReasonLabel')" />
      <template #footer>
        <DreamButton variant="secondary" @click="showVoidModal = false">
          {{ t('m5.cancel') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          :loading="voidSaving"
          :disabled="!voidReasonInput.trim()"
          @click="handleVoid"
        >
          {{ voidSaving ? t('m5.submitting') : t('m5.confirm') }}
        </DreamButton>
      </template>
    </DreamModal>
  </div>
</template>
