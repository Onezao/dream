<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
  DreamButton,
  DreamFormInput,
  DreamModal,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  addOrderProofs,
  cancelOrder,
  confirmOrderPayment,
  getOrderDetail,
  type OrderDetailDto,
} from '../../api/orders';

const { t } = useI18n();
const route = useRoute();
const authStore = useAuthStore();

const orderId = computed(() => String(route.params.id ?? ''));
const isStaff = computed(() => authStore.hasAnyRole(['admin', 'monitor']));

const loading = ref(false);
const pageError = ref('');
const detail = ref<OrderDetailDto | null>(null);

async function fetchDetail(): Promise<void> {
  if (!orderId.value) return;
  loading.value = true;
  pageError.value = '';
  try {
    detail.value = await getOrderDetail(orderId.value);
  } catch (err) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
  }
}

onMounted(fetchDetail);

// Confirm Payment Modal
const showConfirmModal = ref(false);
const confirmSaving = ref(false);
const confirmModalError = ref('');

function openConfirmModal(): void {
  confirmModalError.value = '';
  showConfirmModal.value = true;
}

async function handleConfirmPayment(): Promise<void> {
  confirmSaving.value = true;
  confirmModalError.value = '';
  try {
    await confirmOrderPayment(orderId.value);
    showConfirmModal.value = false;
    await fetchDetail();
  } catch (err) {
    confirmModalError.value = parseApiFormError(err).summary;
  } finally {
    confirmSaving.value = false;
  }
}

// Void Order Modal
const showVoidModal = ref(false);
const voidSaving = ref(false);
const voidModalError = ref('');
const voidFieldErrors = ref<Record<string, string>>({});
const voidReason = ref('');

function openVoidModal(): void {
  voidModalError.value = '';
  voidFieldErrors.value = {};
  voidReason.value = '';
  showVoidModal.value = true;
}

async function handleVoidOrder(): Promise<void> {
  if (!detail.value) return;
  voidSaving.value = true;
  voidModalError.value = '';
  voidFieldErrors.value = {};
  try {
    await cancelOrder(orderId.value, {
      reason: voidReason.value.trim(),
      expectedEditVersion: detail.value.order.editVersion,
    });
    showVoidModal.value = false;
    await fetchDetail();
  } catch (err) {
    const parsed = parseApiFormError(err);
    voidModalError.value = parsed.summary;
    voidFieldErrors.value = parsed.fieldErrors;
  } finally {
    voidSaving.value = false;
  }
}

// Upload Proof BottomSheet
const showProofSheet = ref(false);
const proofSaving = ref(false);
const proofModalError = ref('');
const proofFieldErrors = ref<Record<string, string>>({});
const proofKeyInput = ref('');

function openProofSheet(): void {
  proofModalError.value = '';
  proofFieldErrors.value = {};
  proofKeyInput.value = '';
  showProofSheet.value = true;
}

async function handleAddProof(): Promise<void> {
  proofSaving.value = true;
  proofModalError.value = '';
  proofFieldErrors.value = {};
  try {
    const keys = proofKeyInput.value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    await addOrderProofs(orderId.value, keys);
    showProofSheet.value = false;
    await fetchDetail();
  } catch (err) {
    const parsed = parseApiFormError(err);
    proofModalError.value = parsed.summary;
    proofFieldErrors.value = parsed.fieldErrors;
  } finally {
    proofSaving.value = false;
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
        <div class="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3">
          <div class="flex items-start justify-between gap-3">
            <div>
              <p class="text-[12px] font-medium text-slate-500">{{ detail.order.id }}</p>
              <h2 class="mt-0.5 text-[24px] font-extrabold text-slate-900">
                {{ detail.order.receivedPoints }}
                <span class="text-[13px] font-semibold text-slate-500">
                  {{ t('orders.pointsUnit') }}
                </span>
              </h2>
            </div>
            <span
              :class="[
                'inline-flex items-center rounded-full border px-2.5 py-1 text-[12px] font-semibold',
                detail.order.status === 'PAID'
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                  : detail.order.status === 'CANCELLED'
                    ? 'bg-slate-100 text-slate-600 border-slate-200'
                    : 'bg-amber-100 text-amber-800 border-amber-200',
              ]"
            >
              {{
                detail.order.status === 'PAID'
                  ? t('orders.statusPaid')
                  : detail.order.status === 'CANCELLED'
                    ? t('orders.statusCancelled')
                    : t('orders.statusPending')
              }}
            </span>
          </div>

          <div class="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-[12px] text-slate-600">
            <div>
              {{ t('orders.orderKindLabel') }}:
              <span class="font-semibold text-slate-900">
                {{ detail.order.orderKind === 'GROUP' ? t('orders.kindGroup') : t('orders.kindOneOnOne') }}
              </span>
            </div>
            <div>
              {{ t('orders.lessonCountLabel') }}:
              <span class="font-semibold text-slate-900">
                {{ detail.order.totalLessons }} {{ t('orders.lessonsUnit') }}
              </span>
            </div>
            <div v-if="detail.order.expectedPoints !== null">
              {{ t('orders.expectedLabel') }}:
              <span class="font-semibold text-slate-900">
                {{ detail.order.expectedPoints }} {{ t('orders.pointsUnit') }}
              </span>
            </div>
            <div v-if="detail.order.hasExtraPrepFee" class="text-indigo-700 font-semibold">
              {{ t('orders.prepFeeTag') }}
            </div>
          </div>
        </div>

        <!-- TS Ledger -->
        <div class="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-2.5">
          <h3 class="text-[14px] font-bold text-slate-900">
            {{ t('orders.ledgerSectionTitle') }} ({{ detail.timeslots.length }})
          </h3>
          <div v-if="detail.timeslots.length === 0" class="text-[12px] text-slate-500">
            {{ t('orders.empty') }}
          </div>
          <div v-else class="divide-y divide-slate-100">
            <div
              v-for="ts in detail.timeslots"
              :key="ts.id"
              class="flex items-center justify-between py-2 text-[12px]"
            >
              <div>
                <span class="font-semibold text-slate-800">{{ ts.id }}</span>
                <span class="ml-2 text-slate-500">{{ ts.status }}</span>
              </div>
              <span class="font-bold text-slate-900">
                {{ ts.totalPoints }} {{ t('orders.pointsUnit') }}
              </span>
            </div>
          </div>
        </div>

        <!-- Proofs -->
        <div class="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-2.5">
          <div class="flex items-center justify-between">
            <h3 class="text-[14px] font-bold text-slate-900">
              {{ t('orders.proofsSectionTitle') }} ({{ detail.proofs.length }})
            </h3>
            <DreamButton
              v-if="detail.order.status !== 'CANCELLED'"
              variant="secondary"
              size="sm"
              @click="openProofSheet"
            >
              {{ t('orders.uploadProofBtn') }}
            </DreamButton>
          </div>
          <div v-if="detail.proofs.length === 0" class="text-[12px] text-slate-500">
            {{ t('orders.proofMissing') }}
          </div>
          <ul v-else class="space-y-1.5 text-[12px] text-slate-700">
            <li
              v-for="p in detail.proofs"
              :key="p.id"
              class="rounded-lg bg-slate-50 px-3 py-2 break-all"
            >
              {{ p.objectKey }}
            </li>
          </ul>
        </div>

        <!-- State Timeline -->
        <div class="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-2.5">
          <h3 class="text-[14px] font-bold text-slate-900">
            {{ t('orders.logsSectionTitle') }}
          </h3>
          <div class="space-y-2">
            <div
              v-for="log in detail.stateLogs"
              :key="log.id"
              class="rounded-xl bg-slate-50 px-3 py-2 text-[12px]"
            >
              <div class="font-semibold text-slate-800">
                {{ log.fromStatus ?? 'INIT' }} → {{ log.toStatus }}
              </div>
              <div v-if="log.reason" class="text-slate-600 mt-0.5">{{ log.reason }}</div>
            </div>
          </div>
        </div>
      </template>
    </div>

    <!-- Sticky Footer Actions -->
    <div
      v-if="detail && isStaff && detail.order.status === 'PENDING_CONFIRM'"
      class="fixed bottom-0 inset-x-0 border-t border-slate-200/80 bg-white/95 px-4 py-3"
    >
      <div class="mx-auto max-w-2xl flex gap-2">
        <DreamButton variant="danger" class="flex-1" @click="openVoidModal">
          {{ t('orders.voidOrderBtn') }}
        </DreamButton>
        <DreamButton variant="primary" class="flex-1" @click="openConfirmModal">
          {{ t('orders.confirmPaymentBtn') }}
        </DreamButton>
      </div>
    </div>

    <!-- Confirm Payment Modal -->
    <DreamModal
      v-model:visible="showConfirmModal"
      :title="t('orders.confirmPaymentTitle')"
      :error-message="confirmModalError"
    >
      <p class="text-[13px] text-slate-600">{{ t('orders.confirmPaymentDesc') }}</p>
      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showConfirmModal = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-1"
            :loading="confirmSaving"
            @click="handleConfirmPayment"
          >
            {{ t('common.confirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- Void Order Modal -->
    <DreamModal
      v-model:visible="showVoidModal"
      :title="t('orders.voidConfirmTitle')"
      :error-message="voidModalError"
    >
      <div class="space-y-3">
        <p class="text-[13px] text-slate-600">{{ t('orders.voidConfirmDesc') }}</p>
        <DreamFormInput
          v-model="voidReason"
          :label="t('orders.voidReasonLabel')"
          :placeholder="t('orders.voidReasonPlaceholder')"
          :error="voidFieldErrors.reason"
        />
      </div>
      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showVoidModal = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="danger"
            class="flex-1"
            :loading="voidSaving"
            @click="handleVoidOrder"
          >
            {{ t('orders.voidOrderBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- Upload Proof BottomSheet -->
    <DreamBottomSheet
      v-model:visible="showProofSheet"
      :title="t('orders.uploadProofBtn')"
      :error-message="proofModalError"
    >
      <DreamFormInput
        v-model="proofKeyInput"
        :label="t('orders.proofKeyLabel')"
        placeholder="private/dream/orders/proofs/..."
        :error="proofFieldErrors.proofKeys"
      />
      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showProofSheet = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-1"
            :loading="proofSaving"
            @click="handleAddProof"
          >
            {{ t('orders.submitProofBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>
  </div>
</template>
