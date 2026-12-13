<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamFormInput,
  type DreamFilterOption,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  createResignationHandover,
  getResignationHandoverPreview,
  listTransferOrders,
  type ResignationHandoverPreviewDto,
  type TransferOrderDto,
  type TransferOrderStatus,
} from '../../api/finance';
import {
  matchesTransferOrderKeyword,
  resolveTransferCardVariant,
  sortTransferOrdersByPriority,
} from '../../utils/transferOrder';
import { listAdminMonitors, type MonitorProfileDto } from '../../api/staff';

const { t } = useI18n();
const router = useRouter();
const authStore = useAuthStore();

const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const isPermanentSuperAdmin = computed(() => Boolean(authStore.isPermanentPrimary));
const loading = ref(false);
const pageError = ref('');
const orders = ref<TransferOrderDto[]>([]);
const monitors = ref<MonitorProfileDto[]>([]);

const statusFilter = ref<string>('ALL');
const typeFilter = ref<string>('ALL');
const overdueOnly = ref(false);

const SEARCH_DEBOUNCE_MS = 300;
const searchKeyword = ref('');
const debouncedKeyword = ref('');
let searchTimer: ReturnType<typeof setTimeout> | null = null;

watch(searchKeyword, (value) => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    debouncedKeyword.value = value;
    searchTimer = null;
  }, SEARCH_DEBOUNCE_MS);
});

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer);
});

const statusOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('m5.filterAll') },
  { value: 'DRAFT_PENDING_PAY', label: t('m5.filterDraftPendingPay') },
  { value: 'PENDING_CONFIRM', label: t('m5.filterPendingConfirm') },
  { value: 'PENDING_WRITE_OFF', label: t('m5.filterPendingWriteOff') },
  { value: 'COMPLETED_DEPOSITED', label: t('m5.filterCompletedDeposited') },
  { value: 'VOIDED', label: t('m5.filterVoided') },
]);

const typeOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('m5.filterAll') },
  { value: 'WEEKLY', label: t('m5.filterWeekly') },
  { value: 'RESIGNATION', label: t('m5.filterResignation') },
]);

const monitorAccountNameMap = computed(() => {
  const map = new Map<string, string>();
  for (const m of monitors.value) {
    if (m.accountId) {
      map.set(m.accountId, m.displayName);
    }
  }
  const selfMonitor = authStore.dreamContext?.monitorProfile;
  if (selfMonitor && authStore.userInfo?.id) {
    map.set(authStore.userInfo.id, selfMonitor.displayName);
  }
  return map;
});

function resolveHolderName(holderAccountId: string): string {
  if (holderAccountId === authStore.userInfo?.id) {
    return (
      authStore.dreamContext?.monitorProfile?.displayName ||
      authStore.userInfo?.nickname ||
      authStore.userInfo?.username ||
      t('m5.holderSelf')
    );
  }
  return monitorAccountNameMap.value.get(holderAccountId) || t('m5.holderPlatformOrMonitor');
}

function isOrderOverdue(order: TransferOrderDto): boolean {
  if (!order.dueAt) return false;
  if (order.status !== 'DRAFT_PENDING_PAY' && order.status !== 'PENDING_CONFIRM') {
    return false;
  }
  return new Date(order.dueAt).getTime() < Date.now();
}

const filteredOrders = computed(() => {
  let list = orders.value;
  if (statusFilter.value === 'PENDING_WRITE_OFF') {
    list = list.filter(
      (o) => o.status === 'DRAFT_PENDING_PAY' && o.cashDuePoints === 0 && o.prePooledPoints > 0
    );
  }
  if (isAdmin.value && debouncedKeyword.value.trim()) {
    list = list.filter((o) =>
      matchesTransferOrderKeyword(
        o,
        resolveHolderName(o.holderAccountId),
        debouncedKeyword.value
      )
    );
  }
  return sortTransferOrdersByPriority(list);
});

const pendingConfirmOrders = computed(() =>
  orders.value.filter((o) => o.status === 'PENDING_CONFIRM')
);

const pendingConfirmPoints = computed(() =>
  pendingConfirmOrders.value.reduce((sum, o) => sum + o.cashDuePoints, 0)
);

const totalOverduePoints = computed(() =>
  orders.value
    .filter((o) => isOrderOverdue(o))
    .reduce((sum, o) => sum + o.cashDuePoints, 0)
);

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
    const apiStatus =
      statusFilter.value === 'ALL' || statusFilter.value === 'PENDING_WRITE_OFF'
        ? undefined
        : (statusFilter.value as TransferOrderStatus);
    const [orderList, monitorList] = await Promise.all([
      listTransferOrders({
        status: apiStatus,
        type:
          typeFilter.value === 'ALL'
            ? undefined
            : (typeFilter.value as 'WEEKLY' | 'RESIGNATION'),
        overdueOnly: overdueOnly.value || undefined,
      }),
      isAdmin.value ? listAdminMonitors().catch(() => []) : Promise.resolve([]),
    ]);
    orders.value = orderList;
    if (monitorList.length > 0) {
      monitors.value = monitorList;
    }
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
const selectedMonitorId = ref('');
const handoverPreview = ref<ResignationHandoverPreviewDto | null>(null);
const handoverPreviewLoading = ref(false);
const handoverPreviewError = ref('');
let handoverPreviewRequestId = 0;

function monitorStatusLabel(status: MonitorProfileDto['status']): string {
  const map: Record<MonitorProfileDto['status'], string> = {
    ACTIVE: t('staff.statusActive'),
    HANDOVER_FROZEN: t('staff.statusFrozen'),
    RESIGNED: t('staff.statusResigned'),
  };
  return map[status] ?? status;
}

const monitorOptions = computed(() =>
  monitors.value.map((m) => ({
    value: m.id,
    label: m.displayName,
    description: monitorStatusLabel(m.status),
  }))
);

const selectedMonitor = computed(
  () => monitors.value.find((m) => m.id === selectedMonitorId.value) ?? null
);

function resetHandoverPreview(): void {
  handoverPreviewRequestId += 1;
  handoverPreview.value = null;
  handoverPreviewError.value = '';
  handoverPreviewLoading.value = false;
}

async function loadHandoverPreview(monitorAccountId: string): Promise<void> {
  const requestId = ++handoverPreviewRequestId;
  handoverPreview.value = null;
  handoverPreviewError.value = '';
  handoverPreviewLoading.value = true;
  try {
    const preview = await getResignationHandoverPreview(monitorAccountId);
    if (requestId === handoverPreviewRequestId) {
      handoverPreview.value = preview;
    }
  } catch {
    if (requestId === handoverPreviewRequestId) {
      // Neutral, non-blocking: creation is still allowed without a preview.
      handoverPreviewError.value = t('m5.handoverPreviewUnavailable');
    }
  } finally {
    if (requestId === handoverPreviewRequestId) {
      handoverPreviewLoading.value = false;
    }
  }
}

watch(selectedMonitorId, (monitorId) => {
  if (!isAdmin.value || !showHandoverSheet.value) return;
  resetHandoverPreview();
  if (!monitorId) return;
  const accountId = selectedMonitor.value?.accountId;
  if (accountId) {
    void loadHandoverPreview(accountId);
  }
});

async function openHandoverSheet(): Promise<void> {
  handoverModalError.value = '';
  resetHandoverPreview();
  if (isAdmin.value) {
    selectedMonitorId.value = '';
    if (monitors.value.length === 0) {
      try {
        monitors.value = await listAdminMonitors();
      } catch (err) {
        handoverModalError.value = parseApiFormError(err).summary;
      }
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
  <div class="min-h-screen bg-white pb-16">
    <div class="mx-auto max-w-3xl px-4 py-4 space-y-3.5">
      <!-- Admin Pending Confirmation Summary & Role Badge -->
      <DreamCard v-if="isAdmin" variant="neutral" padding="p-3.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p class="text-[12px] font-semibold text-slate-600">
              {{ t('m5.pendingConfirmSummaryLabel', { count: pendingConfirmOrders.length }) }}
            </p>
            <p class="mt-0.5 text-[18px] font-bold tabular-nums text-slate-900">
              {{ t('m5.pointsUnit', { points: pendingConfirmPoints }) }}
            </p>
          </div>
          <span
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
      </DreamCard>

      <!-- Ordinary Admin Read-Only Notice -->
      <div
        v-if="isAdmin && !isPermanentSuperAdmin"
        data-testid="transfer-readonly-notice"
        class="rounded-xl border border-indigo-200 bg-indigo-50/80 px-3.5 py-2.5 text-[12px] font-medium leading-relaxed text-indigo-900"
      >
        {{ t('m5.transferReadonlyAdminNotice') }}
      </div>

      <!-- Monitor Pending Confirmation Hint -->
      <div
        v-if="!isAdmin"
        data-testid="monitor-pending-hint"
        class="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-[12px] font-semibold leading-relaxed text-amber-900"
      >
        {{ t('m5.monitorPendingHint', { count: pendingConfirmOrders.length }) }}
      </div>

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
        <DreamFormInput
          v-if="isAdmin"
          v-model="searchKeyword"
          data-testid="transfer-search-input"
          type="search"
          inputmode="search"
          clearable
          :placeholder="t('m5.searchTransferPlaceholder')"
        />
        <div class="flex flex-wrap items-center justify-between gap-2">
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

      <div v-if="loading" class="py-12 text-center text-[13px] text-slate-600">
        {{ t('common.loading') }}
      </div>

      <div
        v-else-if="filteredOrders.length === 0"
        class="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 px-4 py-10 text-center text-[13px] font-medium text-slate-600"
      >
        {{ t('m5.emptyTransferOrders') }}
      </div>

      <!-- Transfer Orders List (Tablet 2-col grid) -->
      <div v-else class="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-2">
        <DreamCard
          v-for="order in filteredOrders"
          :key="order.id"
          :variant="resolveTransferCardVariant(order)"
          class="cursor-pointer transition hover:border-slate-400"
          @click="goDetail(order.id)"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="font-mono text-[13px] font-bold text-slate-900">
                  {{ order.orderNo }}
                </span>
                <span
                  class="rounded-full bg-slate-100 px-2 py-0.5 text-[12px] font-bold text-slate-700"
                >
                  {{
                    order.orderType === 'RESIGNATION_HANDOVER'
                      ? t('m5.filterResignation')
                      : t('m5.filterWeekly')
                  }}
                </span>
                <span
                  v-if="isOrderOverdue(order)"
                  class="rounded-full bg-rose-100 px-2 py-0.5 text-[12px] font-bold text-rose-700"
                >
                  {{ t('m5.overdueTag') }}
                </span>
                <span
                  v-if="order.rejectReason"
                  class="rounded-full bg-rose-100 px-2 py-0.5 text-[12px] font-bold text-rose-700"
                >
                  {{ t('m5.rejectReasonTag') }}
                </span>
              </div>
              <p class="mt-1 text-[12px] font-semibold text-slate-700">
                {{ resolveHolderName(order.holderAccountId) }}
                <template v-if="order.weekStartDate">
                  · {{ order.weekStartDate }} ~ {{ order.weekEndDate }} ·
                  {{ t('m5.slotCountUnit', { count: order.totalSlotCount }) }}
                </template>
              </p>
            </div>
            <span
              :class="[
                'shrink-0 rounded-full border px-2.5 py-1 text-[12px] font-bold',
                order.status === 'PENDING_CONFIRM' || order.status === 'DRAFT_PENDING_PAY'
                  ? 'border-amber-300 bg-amber-100 text-amber-900'
                  : 'border-slate-200 bg-white text-slate-800',
              ]"
            >
              {{ statusBadgeLabel(order.status) }}
            </span>
          </div>

          <!-- Pool / Voucher Status Tags -->
          <div class="mt-2 flex flex-wrap items-center gap-1.5 text-[12px]">
            <span
              v-if="order.prePooledPoints > 0 && order.cashDuePoints === 0"
              class="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 font-semibold text-emerald-800"
            >
              {{ t('m5.prePooledNoReceiptTag') }}
            </span>
            <span
              v-if="order.proofFileKeys.length > 0"
              class="rounded-full bg-white border border-slate-200 px-2 py-0.5 font-medium text-slate-700"
            >
              {{ t('m5.proofUploadedCount', { count: order.proofFileKeys.length }) }}
            </span>
            <span
              v-else-if="order.cashDuePoints > 0 && order.status === 'DRAFT_PENDING_PAY'"
              class="rounded-full bg-white border border-amber-300 px-2 py-0.5 font-medium text-amber-900"
            >
              {{ t('m5.proofPendingTag') }}
            </span>
          </div>

          <!-- Reject Reason Preview -->
          <div
            v-if="order.rejectReason"
            class="mt-2 truncate rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-[12px] font-medium text-rose-700"
          >
            {{ t('m5.rejectReasonAlert', { reason: order.rejectReason }) }}
          </div>

          <div class="mt-3 grid grid-cols-3 gap-2 border-t border-slate-200/70 pt-2.5 text-[12px]">
            <div>
              <div class="font-semibold text-slate-600">{{ t('m5.cashDuePointsLabel') }}</div>
              <div class="font-bold tabular-nums text-slate-900">
                {{ t('m5.pointsUnit', { points: order.cashDuePoints }) }}
              </div>
            </div>
            <div>
              <div class="font-semibold text-slate-600">{{ t('m5.prePooledPointsLabel') }}</div>
              <div class="font-semibold tabular-nums text-slate-700">
                {{ t('m5.pointsUnit', { points: order.prePooledPoints }) }}
              </div>
            </div>
            <div class="text-right">
              <div class="font-semibold text-slate-600">{{ t('m5.totalPointsLabel') }}</div>
              <div class="font-semibold tabular-nums text-slate-700">
                {{ t('m5.pointsUnit', { points: order.totalPoints }) }}
              </div>
            </div>
          </div>

          <!-- Detail-page entry (single action, no inline approval) -->
          <div
            v-if="order.status === 'DRAFT_PENDING_PAY'"
            class="mt-2.5 flex items-center justify-end border-t border-slate-200/60 pt-2"
          >
            <DreamButton
              variant="compact-pill"
              tone="amber"
              @click.stop="goDetail(order.id)"
            >
              {{
                order.cashDuePoints === 0
                  ? t('m5.viewDetailAction')
                  : t('m5.submitProofShort')
              }}
            </DreamButton>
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
        <p v-else class="text-[13px] font-medium text-slate-700">
          {{ authStore.dreamContext?.monitorProfile?.displayName }}
        </p>

        <!-- Admin asset preview for the selected monitor -->
        <div v-if="isAdmin && selectedMonitorId" class="space-y-2" data-testid="handover-preview">
          <div
            v-if="handoverPreviewLoading"
            class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] font-medium text-slate-600"
          >
            {{ t('m5.handoverPreviewLoading') }}
          </div>
          <div
            v-else-if="handoverPreviewError"
            data-testid="handover-preview-error"
            class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] font-medium text-slate-600"
          >
            {{ handoverPreviewError }}
          </div>
          <template v-else-if="handoverPreview">
            <div class="grid grid-cols-3 gap-2" data-testid="handover-preview-cards">
              <DreamCard variant="neutral" padding="p-2.5">
                <p class="text-[11px] font-semibold text-slate-600">
                  {{ t('m5.handoverUnscheduled') }}
                </p>
                <p class="mt-0.5 text-[13px] font-bold tabular-nums text-slate-900">
                  {{
                    t('m5.handoverCountPoints', {
                      count: handoverPreview.unscheduledCount,
                      points: handoverPreview.unscheduledPoints,
                    })
                  }}
                </p>
              </DreamCard>
              <DreamCard variant="neutral" padding="p-2.5">
                <p class="text-[11px] font-semibold text-slate-600">
                  {{ t('m5.handoverScheduled') }}
                </p>
                <p class="mt-0.5 text-[13px] font-bold tabular-nums text-slate-900">
                  {{
                    t('m5.handoverCountPoints', {
                      count: handoverPreview.scheduledCount,
                      points: handoverPreview.scheduledPoints,
                    })
                  }}
                </p>
              </DreamCard>
              <DreamCard variant="neutral" padding="p-2.5">
                <p class="text-[11px] font-semibold text-slate-600">
                  {{ t('m5.handoverCompletedUnpacked') }}
                </p>
                <p class="mt-0.5 text-[13px] font-bold tabular-nums text-slate-900">
                  {{
                    t('m5.handoverCountPoints', {
                      count: handoverPreview.completedUnpackedCount,
                      points: handoverPreview.completedUnpackedPoints,
                    })
                  }}
                </p>
              </DreamCard>
            </div>
            <div
              v-if="
                handoverPreview.blockingPendingTransferCount > 0 ||
                handoverPreview.blockingPendingOrderCount > 0
              "
              data-testid="handover-blocking-warning"
              class="space-y-1 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-[12px] font-semibold text-amber-900"
            >
              <p v-if="handoverPreview.blockingPendingTransferCount > 0">
                {{
                  t('m5.handoverBlockingTransfer', {
                    count: handoverPreview.blockingPendingTransferCount,
                  })
                }}
              </p>
              <p v-if="handoverPreview.blockingPendingOrderCount > 0">
                {{
                  t('m5.handoverBlockingOrder', {
                    count: handoverPreview.blockingPendingOrderCount,
                  })
                }}
              </p>
            </div>
          </template>
        </div>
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
