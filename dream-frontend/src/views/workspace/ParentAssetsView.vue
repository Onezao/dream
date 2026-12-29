<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="max-w-2xl mx-auto px-4 py-4 pb-10 space-y-4">
    <!-- Multi-child Filter -->
    <section v-if="profileStore.profiles.length > 0">
      <DreamFilterPills
        :model-value="selectedStudentId"
        :options="studentOptions"
        size="sm"
        @update:model-value="handleStudentChange"
      />
    </section>

    <!-- Points Summary Card -->
    <DreamCard variant="neutral" padding="p-4 space-y-2">
      <div class="text-[14px] font-bold text-slate-900">
        {{ t('workspaceShell.parent.assetsTitle') }}
      </div>
      <p class="text-[18px] font-bold text-slate-900">
        {{ data?.assetSummary.totalAvailableCount ?? 0 }}
        <span class="text-[12px] font-medium text-slate-600">
          {{ t('workspaceShell.lessonUnit') }}
        </span>
      </p>
      <p class="text-[12px] text-slate-500">
        {{ t('workspaceShell.parent.lessonDurationAnchor') }}
      </p>
      <div v-if="data?.assetSummary.tierBreakdown.length" class="flex flex-wrap gap-1.5">
        <span
          v-for="tier in data.assetSummary.tierBreakdown"
          :key="tier.priceTierPoints"
          class="rounded-md bg-white border border-slate-200 px-2 py-0.5 text-[12px] font-medium text-slate-700"
        >
          {{ formatPriceTierWithPoints(tier.priceTierPoints, locale) }} × {{ tier.count }}
        </span>
      </div>
    </DreamCard>

    <!-- Tab Switcher (Orders vs Movements) -->
    <DreamFilterPills
      :model-value="activeTab"
      :options="tabOptions"
      size="md"
      @update:model-value="handleTabChange"
    />

    <!-- List Content -->
    <DreamCard variant="neutral" padding="p-4 space-y-2.5">
      <div v-if="loading && listEmpty" class="py-6 text-center text-[12px] text-slate-600">
        {{ t('common.loading') }}
      </div>

      <template v-else-if="activeTab === 'orders'">
        <div v-if="data?.orders.length" class="divide-y divide-slate-200">
          <div
            v-for="order in data.orders"
            :key="order.orderId"
            class="py-3 first:pt-0 last:pb-0 space-y-1"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-[14px] font-bold text-slate-900 truncate">{{ order.packageName }}</span>
              <span class="text-[12px] font-semibold text-indigo-600 shrink-0">
                {{ order.remainingCount }}/{{ order.totalCount }}
              </span>
            </div>
            <div class="flex items-center justify-between text-[12px] text-slate-600">
              <span>{{ order.studentNickname }} · {{ formatPriceTierWithPoints(order.priceTierPoints, locale) }}</span>
              <span>{{ formatOrderStatus(order.status) }}</span>
            </div>
          </div>
        </div>
        <div
          v-else
          class="py-6 text-center text-[12px] text-slate-600"
        >
          {{ t('workspaceShell.parent.noOrders') }}
        </div>
      </template>

      <template v-else>
        <div v-if="data?.movements.length" class="divide-y divide-slate-200">
          <div
            v-for="mov in data.movements"
            :key="mov.movementId"
            data-testid="parent-movement-row"
            class="py-3 first:pt-0 last:pb-0 space-y-1"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="text-[14px] font-bold text-slate-900 truncate">
                  {{ formatMovementReason(mov.reasonCode) }}
                </div>
                <div class="text-[12px] text-slate-600">{{ mov.studentNickname }}</div>
              </div>
              <span
                :class="[
                  'text-[13px] font-bold shrink-0 text-right',
                  mov.deltaCount >= 0 ? 'text-emerald-700' : 'text-rose-700',
                ]"
              >
                {{ mov.deltaCount >= 0 ? `+${mov.deltaCount}` : mov.deltaCount }}
                {{ t('orders.lessonsUnit') }} · {{ mov.totalPoints }} {{ t('orders.pointsUnit') }}
              </span>
            </div>
            <p
              v-if="mov.financeRemark"
              data-testid="parent-movement-finance-remark"
              class="text-[12px] font-medium text-slate-600 break-words"
            >
              {{ mov.financeRemark }}
            </p>
          </div>
        </div>
        <div
          v-else
          class="py-6 text-center text-[12px] text-slate-600"
        >
          {{ t('workspaceShell.parent.noMovements') }}
        </div>
      </template>
    </DreamCard>

    <!-- Footer Links -->
    <div class="flex items-center justify-between px-1 pt-1 text-[12px] font-semibold">
      <button
        type="button"
        data-testid="parent-assets-browse-btn"
        class="text-indigo-600 hover:underline"
        @click="gateStore.requestBrowseNavigation(router, '/parent/teachers')"
      >
        {{ t('workspaceShell.parent.contactMonitor') }}
      </button>
      <router-link to="/parent/orders" class="text-indigo-600 hover:underline">
        {{ t('workspaceShell.parent.allOrdersLink') }} →
      </router-link>
    </div>
  </main>
</template>

<script setup lang="ts">
import { formatPriceTierWithPoints } from '../../utils/priceTierDisplay';
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { useProfileStore } from '../../stores/profile';
import { useParentBrowseGateStore } from '../../stores/parentBrowseGate';
import {
  fetchParentAssetsAndBills,
  type ParentAssetsAndBillsDto,
} from '../../api/workspace';
import { DreamCard, DreamFilterPills, type DreamFilterOption } from '../../components/ui';

const { t, te, locale } = useI18n();
const router = useRouter();
const profileStore = useProfileStore();
const gateStore = useParentBrowseGateStore();

function formatOrderStatus(status: string): string {
  const key = `workspaceShell.parent.orderStatus.${status}`;
  return te(key) ? t(key) : t('workspaceShell.parent.orderStatus.PAID');
}

function formatMovementReason(reasonCode: string): string {
  const key = `workspaceShell.parent.movementReason.${reasonCode}`;
  return te(key) ? t(key) : t('workspaceShell.parent.movementReason.MANUAL_ADJUST');
}

const selectedStudentId = ref('ALL');
const activeTab = ref<'orders' | 'movements'>('orders');
const data = ref<ParentAssetsAndBillsDto | null>(null);
const loading = ref(false);

const studentOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('workspaceShell.parent.allChildren') },
  ...profileStore.profiles.map((p) => ({ value: p.id, label: p.nickname })),
]);

const tabOptions = computed<DreamFilterOption[]>(() => [
  { value: 'orders', label: t('workspaceShell.parent.ordersTab') },
  { value: 'movements', label: t('workspaceShell.parent.movementsTab') },
]);

const listEmpty = computed(() =>
  activeTab.value === 'orders' ? !data.value?.orders.length : !data.value?.movements.length
);

async function loadAssets(): Promise<void> {
  loading.value = true;
  try {
    const studentProfileId = selectedStudentId.value === 'ALL' ? undefined : selectedStudentId.value;
    data.value = await fetchParentAssetsAndBills({
      ...(studentProfileId ? { studentProfileId } : {}),
      tab: activeTab.value,
    });
  } catch {
    // Keep previous snapshot on transient error
  } finally {
    loading.value = false;
  }
}

function handleStudentChange(val: string): void {
  selectedStudentId.value = val;
  void loadAssets();
}

function handleTabChange(val: string): void {
  activeTab.value = val === 'movements' ? 'movements' : 'orders';
  void loadAssets();
}

onMounted(async () => {
  if (profileStore.profiles.length === 0) {
    await profileStore.fetchProfiles().catch(() => {});
  }
  void loadAssets();
});
</script>
