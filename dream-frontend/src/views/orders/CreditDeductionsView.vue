<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamFormInput,
  DreamModal,
  type DreamCardVariant,
  type DreamFilterOption,
  type DreamSelectOption,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  getDeductionDetail,
  syncDeductions,
  type CreditDeductionDetailDto,
  type CreditDeductionDto,
  type DeductionTypeFilter,
} from '../../api/orders';
import { getPrivateReadUrl } from '../../api/file';
import {
  collectDeductionHolderOptions,
  collectDistinctOrderIds,
  matchesDeductionHolder,
  matchesDeductionKeyword,
  matchesDeductionType,
  sortDeductionsDesc,
  summarizeDeductionDetailByHolder,
} from '../../utils/creditDeduction';
import {
  listAdminStudents,
  listMonitorStudents,
  type AdminStudentDto,
  type MonitorStudentDto,
} from '../../api/students';
import { listClasses, type GroupClassDto } from '../../api/classesCourseware';
import { listAdminMonitors, type MonitorProfileDto } from '../../api/staff';

const { t } = useI18n();
const authStore = useAuthStore();
const router = useRouter();

const isStaff = computed(() => authStore.hasAnyRole(['admin', 'monitor']));
const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const currentAccountId = computed(
  () => authStore.userInfo?.id ?? authStore.dreamContext?.accountId ?? ''
);

const isOffline = ref(typeof navigator !== 'undefined' ? !navigator.onLine : false);
function syncOnlineStatus(): void {
  isOffline.value = typeof navigator !== 'undefined' ? !navigator.onLine : false;
}

const loading = ref(false);
const pageError = ref('');
const records = ref<CreditDeductionDto[]>([]);
const serverTime = ref('');
const students = ref<Array<MonitorStudentDto | AdminStudentDto>>([]);
const classesList = ref<GroupClassDto[]>([]);
const monitors = ref<MonitorProfileDto[]>([]);

const searchKeyword = ref('');
const timeRangeFilter = ref<'30d' | '90d' | 'all'>('30d');
const typeFilter = ref<DeductionTypeFilter>('ALL');
const holderFilter = ref<string>('ALL');

const timeRangeOptions = computed<DreamFilterOption[]>(() => [
  { value: '30d', label: t('deductions.range30d') },
  { value: '90d', label: t('deductions.range90d') },
  { value: 'all', label: t('deductions.rangeAll') },
]);

const typeFilterOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('deductions.filterAll') },
  { value: 'ONE_ON_ONE_MANUAL', label: t('deductions.filterManual') },
  { value: 'GROUP_CLASS_DISSOLVE', label: t('deductions.filterGroupDissolve') },
  { value: 'ADMIN_FALLBACK', label: t('deductions.filterAdminFallback') },
]);

const holderFilterOptions = computed<DreamSelectOption[]>(() =>
  collectDeductionHolderOptions(records.value, {
    isAdmin: isAdmin.value,
    allLabel: t('deductions.holderFilterAll'),
    mineLabel: t('deductions.holderFilterMine'),
    resolveName: (accountId) => resolveHolderName(accountId),
  })
);

watch(holderFilterOptions, (options) => {
  if (holderFilter.value === 'ALL') return;
  if (!options.some((option) => option.value === holderFilter.value)) {
    holderFilter.value = 'ALL';
  }
});

const studentNameMap = computed(() => {
  const map = new Map<string, string>();
  for (const s of students.value) {
    map.set(s.id, s.nickname);
  }
  for (const sp of authStore.dreamContext?.studentProfiles ?? []) {
    if (!map.has(sp.id)) map.set(sp.id, sp.nickname);
  }
  return map;
});

const classNameMap = computed(() => {
  const map = new Map<string, string>();
  for (const c of classesList.value) {
    map.set(c.id, c.name);
  }
  return map;
});

const monitorAccountNameMap = computed(() => {
  const map = new Map<string, string>();
  for (const m of monitors.value) {
    map.set(m.accountId, m.displayName);
  }
  return map;
});

function resolveSubjectName(item: CreditDeductionDto): string {
  if (item.studentProfileId) {
    return studentNameMap.value.get(item.studentProfileId) ?? t('deductions.unnamedStudent');
  }
  if (item.classId) {
    return classNameMap.value.get(item.classId) ?? t('deductions.unnamedClass');
  }
  return t('deductions.unnamedStudent');
}

function resolveHolderName(holderAccountId: string): string {
  if (holderAccountId === authStore.userInfo?.id) {
    return t('orders.holderSelf');
  }
  return monitorAccountNameMap.value.get(holderAccountId) ?? t('orders.holderMonitor');
}

function sourceTagLabel(tag: string | null): string {
  if (tag === 'DISSOLVE_REFUND') return t('deductions.sourceTagDissolveRefund');
  if (tag === 'DISSOLVE_CARRYOVER') return t('deductions.sourceTagDissolveCarryover');
  return tag ?? '';
}

function deductionCardVariant(item: CreditDeductionDto): DreamCardVariant {
  if (item.isAdminFallback) return 'amber';
  return 'neutral';
}

function formatOrderIdsSummary(item: CreditDeductionDto): string {
  const orderIds = collectDistinctOrderIds(item.detailJson);
  if (orderIds.length === 1) return orderIds[0];
  if (orderIds.length > 1) {
    return t('deductions.multiOrderJointBadge', { count: orderIds.length });
  }
  return '';
}

function goOrdersList(): void {
  void router.push(isAdmin.value ? '/admin/orders' : '/monitor/orders');
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

const filteredRecords = computed(() => {
  const nowMs = Date.now();
  const rangeMs =
    timeRangeFilter.value === '30d'
      ? 30 * 24 * 60 * 60 * 1000
      : timeRangeFilter.value === '90d'
        ? 90 * 24 * 60 * 60 * 1000
        : null;

  return records.value.filter((item) => {
    if (rangeMs !== null) {
      const createdMs = new Date(item.createdAt).getTime();
      if (!Number.isNaN(createdMs) && nowMs - createdMs > rangeMs) {
        return false;
      }
    }
    if (!matchesDeductionType(item, typeFilter.value)) {
      return false;
    }
    if (
      isAdmin.value &&
      !matchesDeductionHolder(item, holderFilter.value, currentAccountId.value)
    ) {
      return false;
    }
    return matchesDeductionKeyword(item, resolveSubjectName(item), searchKeyword.value);
  });
});

function resetFilters(): void {
  searchKeyword.value = '';
  timeRangeFilter.value = 'all';
  typeFilter.value = 'ALL';
  holderFilter.value = 'ALL';
}

async function fetchDeductions(): Promise<void> {
  loading.value = true;
  pageError.value = '';
  try {
    const page = await syncDeductions({ limit: 100 });
    records.value = sortDeductionsDesc(page.items);
    serverTime.value = page.serverTime;
  } catch (err) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
  }
}

async function fetchReferenceData(): Promise<void> {
  if (!isStaff.value) return;
  try {
    const [stuList, clsList, monList] = await Promise.all([
      isAdmin.value ? listAdminStudents() : listMonitorStudents(),
      listClasses().catch(() => []),
      isAdmin.value ? listAdminMonitors().catch(() => []) : Promise.resolve([]),
    ]);
    students.value = stuList;
    classesList.value = clsList;
    monitors.value = monList;
  } catch {
    // Non-blocking
  }
}

onMounted(async () => {
  window.addEventListener('online', syncOnlineStatus);
  window.addEventListener('offline', syncOnlineStatus);
  await Promise.all([fetchDeductions(), fetchReferenceData()]);
});

onUnmounted(() => {
  window.removeEventListener('online', syncOnlineStatus);
  window.removeEventListener('offline', syncOnlineStatus);
});

// Detail BottomSheet
const showDetailSheet = ref(false);
const detailTarget = ref<CreditDeductionDto | null>(null);
const detailData = ref<CreditDeductionDetailDto | null>(null);
const detailLoading = ref(false);
const detailError = ref('');

interface ProofPreviewState {
  url: string;
  loading: boolean;
  error: boolean;
}

const proofPreviewStates = ref<Record<string, ProofPreviewState>>({});
const showProofModal = ref(false);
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

async function loadProofPreview(key: string): Promise<void> {
  const deductionId = detailData.value?.deduction.id ?? detailTarget.value?.id;
  if (!key || !deductionId) return;
  const state = ensureProofPreviewState(key);
  state.loading = true;
  state.error = false;
  try {
    const res = await getPrivateReadUrl({
      key,
      resourceType: 'credit_deduction',
      resourceId: deductionId,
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

async function loadDeductionDetail(id: string): Promise<void> {
  detailLoading.value = true;
  detailError.value = '';
  try {
    const response = await getDeductionDetail(id);
    if (detailTarget.value?.id !== id) return;
    detailData.value = response;
    await loadProofPreviews();
  } catch {
    if (detailTarget.value?.id !== id) return;
    detailData.value = null;
    detailError.value = t('deductions.detailLoadFailed');
  } finally {
    if (detailTarget.value?.id === id) {
      detailLoading.value = false;
    }
  }
}

function openDetailSheet(item: CreditDeductionDto): void {
  detailTarget.value = item;
  detailData.value = null;
  detailError.value = '';
  proofPreviewStates.value = {};
  showProofModal.value = false;
  previewProofKey.value = '';
  showDetailSheet.value = true;
  void loadDeductionDetail(item.id);
}

function openProofPreview(objectKey: string): void {
  previewProofKey.value = objectKey;
  showProofModal.value = true;
  if (!proofPreviewStates.value[objectKey]?.url && !proofPreviewStates.value[objectKey]?.loading) {
    void loadProofPreview(objectKey);
  }
}

const previewProofState = computed(() =>
  previewProofKey.value ? proofPreviewStates.value[previewProofKey.value] : undefined
);
const previewProofUrl = computed(() =>
  previewProofKey.value ? proofPreviewUrl(previewProofKey.value) : ''
);
const previewProofIsPdf = computed(() =>
  previewProofKey.value ? isPdfObjectKey(previewProofKey.value) : false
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
</script>

<template>
  <div class="min-h-screen bg-white pb-24">
    <!-- Sticky Sub-header -->
    <div class="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur px-4 py-2.5">
      <div class="mx-auto flex max-w-3xl items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="rounded-full bg-slate-100 px-2.5 py-0.5 text-[12px] font-bold text-slate-800">
            {{ t('deductions.totalCountLabel', { count: filteredRecords.length }) }}
          </span>
          <span v-if="serverTime" class="text-[12px] font-medium text-slate-600 hidden sm:inline">
            {{ t('deductions.syncedAtLabel') }}: {{ formatDateTime(serverTime) }}
          </span>
        </div>
      </div>
    </div>

    <div class="mx-auto max-w-3xl px-4 py-4 space-y-3">
      <!-- Read-only Ledger Banner -->
      <div
        v-if="isStaff"
        data-testid="deductions-readonly-banner"
        class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-2.5 text-[12px] font-medium text-indigo-900"
      >
        <span class="min-w-0 flex-1">{{ t('deductions.ledgerReadonlyBanner') }}</span>
        <DreamButton variant="compact-pill" tone="indigo" @click="goOrdersList">
          {{ t('deductions.goOrdersBtn') }}
        </DreamButton>
      </div>

      <!-- Offline Readonly Banner -->
      <div
        v-if="isOffline"
        class="rounded-xl border border-amber-300 bg-amber-50/80 px-4 py-2.5 text-[12px] font-semibold text-amber-900"
      >
        {{ t('deductions.offlineReadonlyHint') }}
        <span v-if="serverTime">· {{ t('deductions.syncedAtLabel') }} {{ formatDateTime(serverTime) }}</span>
      </div>

      <!-- Filters & Search -->
      <div class="space-y-2">
        <DreamFormInput
          v-model="searchKeyword"
          :placeholder="t('deductions.searchPlaceholder')"
          type="search"
        />
        <DreamFilterPills
          v-model="typeFilter"
          :options="typeFilterOptions"
          size="md"
        />
        <DreamFilterPills
          v-model="timeRangeFilter"
          :options="timeRangeOptions"
          size="sm"
        />
        <div v-if="isAdmin">
          <DreamDrawerSelect
            v-model="holderFilter"
            variant="field"
            :label="t('deductions.holderFilterLabel')"
            :options="holderFilterOptions"
            searchable
          />
        </div>
      </div>

      <div
        v-if="pageError"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-700"
      >
        {{ pageError }}
      </div>

      <div v-if="loading" class="py-12 text-center text-[13px] font-medium text-slate-600">
        {{ t('common.loading') }}
      </div>

      <DreamCard v-else-if="filteredRecords.length === 0" variant="neutral" padding="p-8">
        <div class="text-center space-y-3">
          <p class="text-[13px] font-medium text-slate-600">
            {{ t('deductions.empty') }}
          </p>
          <DreamButton
            v-if="searchKeyword || typeFilter !== 'ALL' || timeRangeFilter !== 'all' || holderFilter !== 'ALL'"
            variant="secondary"
            size="sm"
            @click="resetFilters"
          >
            {{ t('deductions.resetFiltersBtn') }}
          </DreamButton>
        </div>
      </DreamCard>

      <!-- Records List -->
      <div v-else class="space-y-3 md:grid md:grid-cols-2 md:gap-2 md:space-y-0">
        <DreamCard
          v-for="item in filteredRecords"
          :key="item.id"
          :variant="deductionCardVariant(item)"
          padding="p-4"
        >
          <div class="space-y-2.5">
            <button
              type="button"
              class="w-full text-left focus:outline-none"
              @click="openDetailSheet(item)"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="text-[14px] font-bold text-slate-900">
                      <template v-if="item.deductionKind === 'GROUP_CLASS_DISSOLVE'">🏫 </template>
                      {{ resolveSubjectName(item) }}
                    </span>
                    <span
                      v-if="item.deductionKind === 'GROUP_CLASS_DISSOLVE' && item.sourceTag"
                      class="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-900"
                    >
                      {{ sourceTagLabel(item.sourceTag) }}
                    </span>
                    <span
                      v-if="item.isAdminFallback"
                      class="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900"
                    >
                      {{ t('deductions.adminFallbackBadge') }}
                    </span>
                  </div>
                  <p class="mt-0.5 text-[12px] font-semibold text-slate-700">
                    {{
                      item.deductionKind === 'GROUP_CLASS_DISSOLVE'
                        ? t('deductions.kindGroupDissolve')
                        : t('deductions.kindManual')
                    }}
                    · {{ item.totalLessons }} {{ t('orders.lessonsUnit') }}
                  </p>
                  <p class="mt-0.5 text-[12px] font-medium text-slate-600">
                    {{ item.id }}
                    <span v-if="formatOrderIdsSummary(item)" data-testid="deduction-order-id-summary">
                      · {{ formatOrderIdsSummary(item) }}
                    </span>
                    · {{ formatDateTime(item.createdAt) }}
                  </p>
                </div>
                <div class="text-right shrink-0">
                  <div
                    v-if="item.deductionKind === 'GROUP_CLASS_DISSOLVE'"
                    class="text-[11px] font-medium text-slate-600"
                  >
                    {{ t('deductions.groupDissolvePendingPointsLabel') }}
                  </div>
                  <div class="text-[17px] font-bold text-slate-900">
                    {{ item.totalPoints }}
                    <span class="text-[12px] font-semibold text-slate-600">
                      {{ t('orders.pointsUnit') }}
                    </span>
                  </div>
                </div>
              </div>

              <div
                v-if="item.deductionKind === 'GROUP_CLASS_DISSOLVE'"
                class="mt-2 space-y-1 rounded-xl bg-white px-3 py-2"
              >
                <div class="text-[11px] font-semibold text-slate-600">
                  {{ t('deductions.groupDissolveBreakdownLabel') }}
                </div>
                <div
                  v-for="holderRow in summarizeDeductionDetailByHolder(item.detailJson)"
                  :key="holderRow.holderAccountId"
                  class="flex items-center justify-between gap-2 text-[12px]"
                >
                  <span class="truncate font-medium text-slate-800">
                    {{ resolveHolderName(holderRow.holderAccountId) }}
                  </span>
                  <span class="shrink-0 text-slate-700">
                    {{ holderRow.lessonCount }} {{ t('orders.lessonsUnit') }} ·
                    {{ holderRow.points }} {{ t('orders.pointsUnit') }}
                  </span>
                </div>
              </div>

              <p class="mt-2 text-[12px] text-slate-700 bg-white rounded-xl px-3 py-2">
                {{ item.financeRemark }}
              </p>
            </button>

            <div class="flex items-center justify-between gap-2 pt-1">
              <DreamButton variant="text-link" @click="openDetailSheet(item)">
                {{ t('orders.viewDetailBtn') }} →
              </DreamButton>
            </div>
          </div>
        </DreamCard>
      </div>
    </div>

    <!-- Detail BottomSheet -->
    <DreamBottomSheet
      v-model:visible="showDetailSheet"
      :title="t('deductions.detailTitle')"
    >
      <div v-if="detailTarget" class="space-y-3">
        <div class="grid grid-cols-3 gap-2">
          <div class="rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
            <div class="text-[12px] font-medium text-slate-600">{{ t('deductions.summaryDeductLessons') }}</div>
            <div class="mt-0.5 text-[16px] font-bold text-slate-900">
              {{ detailTarget.totalLessons }} {{ t('orders.lessonsUnit') }}
            </div>
          </div>
          <div class="rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
            <div class="text-[12px] font-medium text-slate-600">{{ t('deductions.summaryRefundPoints') }}</div>
            <div class="mt-0.5 text-[16px] font-bold text-slate-900">
              {{ detailTarget.totalPoints }} {{ t('orders.pointsUnit') }}
            </div>
          </div>
          <div class="rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
            <div class="text-[12px] font-medium text-slate-600">{{ t('deductions.operatorLabel') }}</div>
            <div class="mt-0.5 text-[13px] font-bold text-slate-900 truncate">
              {{ resolveHolderName(detailTarget.operatorAccountId) }}
            </div>
          </div>
        </div>

        <div class="rounded-xl border border-slate-200 bg-white p-3 space-y-1.5 text-[12px]">
          <div class="font-semibold text-slate-700">{{ t('deductions.financeRemarkLabel') }}</div>
          <p class="text-slate-900">{{ detailTarget.financeRemark }}</p>
        </div>

        <div
          v-if="detailLoading"
          class="py-3 text-center text-[12px] font-medium text-slate-600"
        >
          {{ t('common.loading') }}
        </div>
        <div
          v-else-if="detailError"
          class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-[12px] font-medium text-slate-700"
        >
          {{ detailError }}
        </div>
        <template v-else-if="detailData">
          <div class="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-[12px]">
            <div class="font-semibold text-slate-700">
              {{ t('deductions.slicesSectionTitle') }}
            </div>
            <div v-if="detailData.slices.length === 0" class="text-slate-500">—</div>
            <div
              v-for="slice in detailData.slices"
              :key="slice.id"
              class="flex items-start justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-2"
            >
              <div class="min-w-0">
                <div class="truncate text-[12px] font-semibold text-slate-900">
                  {{ slice.orderId }}
                </div>
                <div class="text-[12px] text-slate-600">
                  {{ slice.holderDisplayName || resolveHolderName(slice.holderAccountId) }}
                </div>
              </div>
              <div class="shrink-0 text-right text-[12px] font-medium text-slate-700">
                {{ slice.lessonCount }} {{ t('orders.lessonsUnit') }} ·
                {{ slice.points }} {{ t('orders.pointsUnit') }}
              </div>
            </div>
          </div>

          <div class="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-[12px]">
            <div class="font-semibold text-slate-700">
              {{ t('deductions.proofsSectionTitle') }}
            </div>
            <div v-if="detailData.proofs.length === 0" class="text-slate-500">
              {{ t('deductions.noProofsLabel') }}
            </div>
            <div v-else class="grid grid-cols-3 gap-2">
              <button
                v-for="proof in detailData.proofs"
                :key="proof.id"
                type="button"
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
        </template>
      </div>

      <template #footer>
        <div v-if="detailTarget" class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showDetailSheet = false">
            {{ t('common.close') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Private Proof Preview Modal -->
    <DreamModal
      v-model:visible="showProofModal"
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
        <img
          v-else-if="previewProofUrl && !previewProofIsPdf"
          :src="previewProofUrl"
          :alt="t('orders.proofImageAlt')"
          class="w-full rounded-xl border border-slate-200 bg-white object-contain"
          @error="markProofPreviewError(previewProofKey)"
        />
        <div
          v-else-if="previewProofUrl && previewProofIsPdf"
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
        <DreamButton variant="secondary" block @click="showProofModal = false">
          {{ t('common.close') }}
        </DreamButton>
      </template>
    </DreamModal>
  </div>
</template>
