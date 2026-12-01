<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamDrawerSelect,
  DreamFilterPills,
  type DreamCardVariant,
  type DreamFilterOption,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  createResignationHandover,
  listTransferOrders,
  type TransferOrderDto,
  type TransferOrderStatus,
} from '../../api/finance';
import { listAdminMonitors, type MonitorProfileDto } from '../../api/staff';

const { t } = useI18n();
const router = useRouter();
const authStore = useAuthStore();

const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const loading = ref(false);
const pageError = ref('');
const orders = ref<TransferOrderDto[]>([]);

const statusFilter = ref<string>('ALL');
const typeFilter = ref<string>('ALL');
const overdueOnly = ref(false);

const statusOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('m5.filterAll') },
  { value: 'DRAFT_PENDING_PAY', label: t('m5.filterDraftPendingPay') },
  { value: 'PENDING_CONFIRM', label: t('m5.filterPendingConfirm') },
  { value: 'COMPLETED_DEPOSITED', label: t('m5.filterCompletedDeposited') },
  { value: 'VOIDED', label: t('m5.filterVoided') },
]);

const typeOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('m5.filterAll') },
  { value: 'WEEKLY', label: t('m5.filterWeekly') },
  { value: 'RESIGNATION', label: t('m5.filterResignation') },
]);

function isOrderOverdue(order: TransferOrderDto): boolean {
  if (!order.dueAt) return false;
  if (order.status !== 'DRAFT_PENDING_PAY' && order.status !== 'PENDING_CONFIRM') {
    return false;
  }
  return new Date(order.dueAt).getTime() < Date.now();
}

const totalOverduePoints = computed(() =>
  orders.value
    .filter((o) => isOrderOverdue(o))
    .reduce((sum, o) => sum + o.cashDuePoints, 0)
);

function cardVariantForOrder(order: TransferOrderDto): DreamCardVariant {
  if (isOrderOverdue(order)) return 'rose';
  if (order.status === 'PENDING_CONFIRM' || order.status === 'DRAFT_PENDING_PAY') return 'amber';
  return 'neutral';
}

function statusBadgeLabel(status: TransferOrderStatus): string {
  switch (status) {
    case 'DRAFT_PENDING_PAY':
      return t('m5.filterDraftPendingPay');
    case 'PENDING_CONFIRM':
      return t('m5.filterPendingConfirm');
    case 'COMPLETED_DEPOSITED':
      return t('m5.filterCompletedDeposited');
    case 'VOIDED':
      return t('m5.filterVoided');
  }
}

async function fetchOrders(): Promise<void> {
  loading.value = true;
  pageError.value = '';
  try {
    orders.value = await listTransferOrders({
      status: statusFilter.value === 'ALL' ? undefined : (statusFilter.value as TransferOrderStatus),
      type:
        typeFilter.value === 'ALL'
          ? undefined
          : (typeFilter.value as 'WEEKLY' | 'RESIGNATION'),
      overdueOnly: overdueOnly.value || undefined,
    });
  } catch (err) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
  }
}

onMounted(fetchOrders);
watch([statusFilter, typeFilter, overdueOnly], fetchOrders);

// Resignation Handover Sheet
const showHandoverSheet = ref(false);
const handoverSaving = ref(false);
const handoverModalError = ref('');
const monitors = ref<MonitorProfileDto[]>([]);
const selectedMonitorId = ref('');

const monitorOptions = computed(() =>
  monitors.value.map((m) => ({
    value: m.id,
    label: m.displayName,
    description: m.status,
  }))
);

async function openHandoverSheet(): Promise<void> {
  handoverModalError.value = '';
  if (isAdmin.value) {
    selectedMonitorId.value = '';
    try {
      monitors.value = await listAdminMonitors();
    } catch (err) {
      handoverModalError.value = parseApiFormError(err).summary;
    }
  } else {
    selectedMonitorId.value = authStore.dreamContext?.monitorProfile?.id ?? '';
  }
  showHandoverSheet.value = true;
}

async function handleCreateHandover(): Promise<void> {
  if (!selectedMonitorId.value) return;
  handoverSaving.value = true;
  handoverModalError.value = '';
  try {
    const created = await createResignationHandover(selectedMonitorId.value);
    showHandoverSheet.value = false;
    await router.push(`/finance/transfer-orders/${created.id}`);
  } catch (err) {
    handoverModalError.value = parseApiFormError(err).summary;
  } finally {
    handoverSaving.value = false;
  }
}

function goDetail(id: string): void {
  void router.push(`/finance/transfer-orders/${id}`);
}
</script>

<template>
  <div class="min-h-screen bg-slate-50 pb-16">
    <div class="mx-auto max-w-2xl px-4 py-4 space-y-3.5">
      <!-- Admin Overdue Summary Banner -->
      <DreamCard v-if="isAdmin && totalOverduePoints > 0" variant="rose">
        <div class="flex items-center justify-between gap-3">
          <div>
            <p class="text-[12px] font-semibold text-rose-700">
              {{ t('m5.overdueBannerTitle') }}
            </p>
            <p class="mt-0.5 text-[22px] font-bold tabular-nums text-rose-950">
              {{ t('m5.pointsUnit', { points: totalOverduePoints }) }}
            </p>
          </div>
          <button
            type="button"
            :class="[
              'h-8 rounded-full px-3 text-[12px] font-semibold transition',
              overdueOnly
                ? 'bg-rose-600 text-white'
                : 'border border-rose-200 bg-white text-rose-700 hover:bg-rose-50',
            ]"
            @click="overdueOnly = !overdueOnly"
          >
            {{ t('m5.filterOverdueOnly') }}
          </button>
        </div>
      </DreamCard>

      <!-- Filters & Actions -->
      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <DreamFilterPills v-model="typeFilter" :options="typeOptions" size="sm" />
          <DreamButton variant="secondary" @click="openHandoverSheet">
            {{ t('m5.createResignationHandover') }}
          </DreamButton>
        </div>
        <DreamFilterPills v-model="statusFilter" :options="statusOptions" size="md" />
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
        v-else-if="orders.length === 0"
        class="rounded-2xl border border-slate-200/80 bg-white px-4 py-10 text-center text-[13px] text-slate-500"
      >
        {{ t('m5.emptyTransferOrders') }}
      </div>

      <!-- Transfer Orders List -->
      <div v-else class="space-y-3">
        <DreamCard
          v-for="order in orders"
          :key="order.id"
          :variant="cardVariantForOrder(order)"
          class="cursor-pointer transition hover:border-slate-300"
          @click="goDetail(order.id)"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="font-mono text-[13px] font-bold text-slate-900">
                  {{ order.orderNo }}
                </span>
                <span
                  class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700"
                >
                  {{
                    order.orderType === 'RESIGNATION_HANDOVER'
                      ? t('m5.filterResignation')
                      : t('m5.filterWeekly')
                  }}
                </span>
                <span
                  v-if="isOrderOverdue(order)"
                  class="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700"
                >
                  {{ t('m5.overdueTag') }}
                </span>
              </div>
              <p v-if="order.weekStartDate" class="mt-1 text-[12px] text-slate-600">
                {{ order.weekStartDate }} ~ {{ order.weekEndDate }} ·
                {{ t('m5.slotCountUnit', { count: order.totalSlotCount }) }}
              </p>
            </div>
            <span
              class="shrink-0 rounded-full bg-white/80 px-2.5 py-1 text-[11px] font-bold text-slate-800 border border-slate-200/80"
            >
              {{ statusBadgeLabel(order.status) }}
            </span>
          </div>

          <div class="mt-3 grid grid-cols-3 gap-2 border-t border-slate-200/70 pt-2.5 text-[12px]">
            <div>
              <div class="text-slate-500">{{ t('m5.cashDuePointsLabel') }}</div>
              <div class="font-bold tabular-nums text-slate-900">
                {{ t('m5.pointsUnit', { points: order.cashDuePoints }) }}
              </div>
            </div>
            <div>
              <div class="text-slate-500">{{ t('m5.prePooledPointsLabel') }}</div>
              <div class="font-semibold tabular-nums text-slate-700">
                {{ t('m5.pointsUnit', { points: order.prePooledPoints }) }}
              </div>
            </div>
            <div class="text-right">
              <div class="text-slate-500">{{ t('m5.totalPointsLabel') }}</div>
              <div class="font-semibold tabular-nums text-slate-700">
                {{ t('m5.pointsUnit', { points: order.totalPoints }) }}
              </div>
            </div>
          </div>
        </DreamCard>
      </div>
    </div>

    <!-- Resignation Handover Bottom Sheet -->
    <DreamBottomSheet
      v-model:visible="showHandoverSheet"
      :title="t('m5.createResignationHandover')"
      :error-message="handoverModalError"
    >
      <div class="space-y-4">
        <DreamDrawerSelect
          v-if="isAdmin"
          v-model="selectedMonitorId"
          :label="t('m5.monitorSelectLabel')"
          :options="monitorOptions"
          searchable
        />
        <p v-else class="text-[13px] text-slate-700">
          {{ authStore.dreamContext?.monitorProfile?.displayName }}
        </p>
      </div>
      <template #footer>
        <div class="flex items-center justify-end gap-2.5">
          <DreamButton variant="secondary" @click="showHandoverSheet = false">
            {{ t('m5.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            :loading="handoverSaving"
            :disabled="!selectedMonitorId"
            @click="handleCreateHandover"
          >
            {{ handoverSaving ? t('m5.submitting') : t('m5.confirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>
  </div>
</template>
