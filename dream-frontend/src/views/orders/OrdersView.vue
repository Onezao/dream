<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import {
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
import RenewalOrderEditSheet from '../../components/orders/RenewalOrderEditSheet.vue';
import {
  cancelOrder,
  confirmOrderPayment,
  fetchOrderOperationalLimits,
  getOrderDetail,
  listOrders,
  type CourseOrderDto,
  type OrderSource,
  type OrderStatus,
  type PreScheduleHoldDto,
} from '../../api/orders';
import { hasUnder3hHeldSlot } from '../../utils/preSchedule';
import {
  getCurrentUtc8Month,
  getOffsetUtc8Month,
  getRecentUtc8Months,
  isOrderMonthFilterBypassed,
  mergeUniqueOrdersById,
} from '../../utils/orderMonthFilter';
import {
  listAdminStudents,
  listMonitorStudents,
  type AdminStudentDto,
  type MonitorStudentDto,
} from '../../api/students';
import { listClasses, type GroupClassDto } from '../../api/classesCourseware';
import {
  getPublicTeachers,
  listAdminMonitors,
  type MonitorProfileDto,
  type PublicTeacherCardDto,
} from '../../api/staff';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();

const isStaff = computed(() => authStore.hasAnyRole(['admin', 'monitor']));
const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const isMonitor = computed(() => authStore.hasAnyRole(['monitor']));
const rolePrefix = computed(() => (isAdmin.value ? 'admin' : 'monitor'));

// Reactive offline state
const isOffline = ref(typeof navigator !== 'undefined' ? !navigator.onLine : false);
function syncOnlineStatus(): void {
  isOffline.value = typeof navigator !== 'undefined' ? !navigator.onLine : false;
}

const DEFAULT_TRIAL_ORDER_MAX_LESSONS = 50;
const STAFF_ORDERS_PAGE_SIZE = 20;

const loading = ref(false);
const pageError = ref('');
const trialOrderMaxLessons = ref<number>(DEFAULT_TRIAL_ORDER_MAX_LESSONS);
const orders = ref<CourseOrderDto[]>([]);
const statusFilter = ref<'ALL' | OrderStatus>('ALL');
const sourceFilter = ref<'ALL' | 'MANUAL' | 'AUTO_RENEWAL' | 'PRE_SCHEDULED'>('ALL');
const hasRefundableUnscheduled = ref(false);
const studentProfileIdFilter = ref('');
const selectedChildFilter = ref<string>('ALL');
const searchKeyword = ref('');

// Staff month filter & pagination state (parent view remains unchanged)
const selectedMonth = ref<string>(getCurrentUtc8Month());
const total = ref(0);
const hasMore = ref(false);
const offset = ref(0);
const loadingMore = ref(false);
const loadMoreError = ref('');
const serverPendingCount = ref<number | null>(null);
let requestSeq = 0;
let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;

const students = ref<Array<MonitorStudentDto | AdminStudentDto>>([]);
const classesList = ref<GroupClassDto[]>([]);
const teachers = ref<PublicTeacherCardDto[]>([]);
const monitors = ref<MonitorProfileDto[]>([]);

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

const teacherNameMap = computed(() => {
  const map = new Map<string, string>();
  for (const tc of teachers.value) {
    map.set(tc.id, tc.displayName);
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

const parentChildren = computed(() => authStore.dreamContext?.studentProfiles ?? []);
const showParentChildSwitcher = computed(() => !isStaff.value && parentChildren.value.length > 1);

const childFilterOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('orders.allChildren') },
  ...parentChildren.value.map((c) => ({ value: c.id, label: c.nickname })),
]);

const statusFilterOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('orders.statusAll') },
  { value: 'PENDING_CONFIRM', label: t('orders.statusPending') },
  { value: 'PAID', label: t('orders.statusPaid') },
  { value: 'CANCELLED', label: t('orders.statusCancelled') },
]);

const sourceFilterOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('orders.sourceAll') },
  { value: 'MANUAL', label: t('orders.sourceManual') },
  { value: 'AUTO_RENEWAL', label: t('orders.sourceAutoRenewal') },
  { value: 'PRE_SCHEDULED', label: t('orders.sourcePreScheduled') },
]);

const roleContextLabel = computed(() => {
  if (isAdmin.value) return t('orders.roleAdmin');
  if (isMonitor.value) return t('orders.roleMonitor');
  return t('orders.roleParent');
});

const thisMonthValue = computed(() => getCurrentUtc8Month());
const lastMonthValue = computed(() => getOffsetUtc8Month(thisMonthValue.value, -1));

const isMonthBypassed = computed(() =>
  isOrderMonthFilterBypassed({
    statusFilter: statusFilter.value,
    hasRefundableUnscheduled: hasRefundableUnscheduled.value,
    studentProfileIdFilter: studentProfileIdFilter.value,
  })
);

const monthQuickOptions = computed<DreamFilterOption[]>(() => [
  { value: thisMonthValue.value, label: t('orders.monthThis') },
  { value: lastMonthValue.value, label: t('orders.monthLast') },
]);

const isCustomOrAllMonth = computed(
  () =>
    selectedMonth.value === 'ALL' ||
    (selectedMonth.value !== thisMonthValue.value &&
      selectedMonth.value !== lastMonthValue.value)
);

const monthQuickModelValue = computed({
  get: () =>
    selectedMonth.value === thisMonthValue.value ||
    selectedMonth.value === lastMonthValue.value
      ? selectedMonth.value
      : '',
  set: (value: string) => {
    if (value) {
      selectedMonth.value = value;
    }
  },
});

const monthDrawerModelValue = computed({
  get: () => (isCustomOrAllMonth.value ? selectedMonth.value : ''),
  set: (value: string) => {
    if (value) {
      selectedMonth.value = value;
    }
  },
});

const monthDrawerOptions = computed<DreamSelectOption[]>(() => [
  ...getRecentUtc8Months(12).map((month) => ({
    value: month,
    label: month,
  })),
  { value: 'ALL', label: t('orders.monthAllTime') },
]);

const moreMonthButtonLabel = computed(() => {
  if (selectedMonth.value === 'ALL') return t('orders.monthAllTime');
  if (isCustomOrAllMonth.value) return selectedMonth.value;
  return t('orders.monthMore');
});

const showSearchAllTimeShortcut = computed(
  () =>
    isStaff.value &&
    !isMonthBypassed.value &&
    selectedMonth.value !== 'ALL' &&
    searchKeyword.value.trim().length > 0
);

const pendingCount = computed(() => {
  if (isStaff.value && serverPendingCount.value !== null) {
    return serverPendingCount.value;
  }
  return orders.value.filter((o) => o.status === 'PENDING_CONFIRM').length;
});

function isPreScheduleOverdueExempt(order: CourseOrderDto): boolean {
  if (order.source !== 'PRE_SCHEDULED' || order.status !== 'PENDING_CONFIRM') return false;
  if (!order.hasProof || !order.overdueCancelAt) return false;
  const deadlineMs = Date.parse(order.overdueCancelAt);
  return Number.isFinite(deadlineMs) && deadlineMs <= Date.now();
}

function isPinnedHoldOrder(order: CourseOrderDto): boolean {
  return (
    order.status === 'PENDING_CONFIRM' &&
    (order.source === 'AUTO_RENEWAL' || order.source === 'PRE_SCHEDULED')
  );
}

function isOrderUrgent(order: CourseOrderDto): boolean {
  if (order.status !== 'PENDING_CONFIRM') return false;
  if (order.source === 'PRE_SCHEDULED') {
    return isPreScheduleOverdueExempt(order);
  }
  return Boolean(
    order.overdueCancelAt || order.holdSkipReason || order.negotiationStatus === 'PENDING_MONITOR'
  );
}

function orderCardVariant(order: CourseOrderDto): DreamCardVariant {
  if (order.status === 'CANCELLED') return 'archived';
  if (order.status === 'PAID') return 'neutral';
  return isOrderUrgent(order) ? 'rose' : 'amber';
}

function statusPriority(status: OrderStatus): number {
  if (status === 'PENDING_CONFIRM') return 0;
  if (status === 'PAID') return 1;
  return 2;
}

const filteredOrders = computed(() => {
  const kw = searchKeyword.value.trim().toLowerCase();
  return orders.value
    .filter((item) => {
      if (statusFilter.value !== 'ALL' && item.status !== statusFilter.value) {
        return false;
      }
      if (sourceFilter.value !== 'ALL' && item.source !== sourceFilter.value) {
        return false;
      }
      if (
        showParentChildSwitcher.value &&
        selectedChildFilter.value !== 'ALL' &&
        item.studentProfileId !== selectedChildFilter.value
      ) {
        return false;
      }
      if (!kw) return true;
      const studentName = item.studentProfileId
        ? (studentNameMap.value.get(item.studentProfileId) ?? '').toLowerCase()
        : '';
      const className = item.classId
        ? (classNameMap.value.get(item.classId) ?? '').toLowerCase()
        : '';
      return (
        item.id.toLowerCase().includes(kw) ||
        studentName.includes(kw) ||
        className.includes(kw)
      );
    })
    .slice()
    .sort((a, b) => {
      const pDiff = statusPriority(a.status) - statusPriority(b.status);
      if (pDiff !== 0) return pDiff;
      if (isOrderUrgent(a) !== isOrderUrgent(b)) {
        return isOrderUrgent(a) ? -1 : 1;
      }
      if (isPinnedHoldOrder(a) !== isPinnedHoldOrder(b)) {
        return isPinnedHoldOrder(a) ? -1 : 1;
      }
      return b.createdAt.localeCompare(a.createdAt);
    });
});

const displayedOrders = computed(() =>
  isStaff.value ? orders.value : filteredOrders.value
);

function clearSearchDebounce(): void {
  if (searchDebounceTimer !== null) {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = null;
  }
}

async function fetchOrders(options?: { append?: boolean }): Promise<void> {
  const append = Boolean(options?.append) && isStaff.value;
  const seq = ++requestSeq;

  if (append) {
    loadingMore.value = true;
    loadMoreError.value = '';
  } else {
    loading.value = true;
    pageError.value = '';
    loadMoreError.value = '';
  }

  try {
    const res = isStaff.value
      ? await listOrders({
          status: statusFilter.value === 'ALL' ? undefined : statusFilter.value,
          source: sourceFilter.value === 'ALL' ? undefined : sourceFilter.value,
          month:
            isMonthBypassed.value || selectedMonth.value === 'ALL'
              ? undefined
              : selectedMonth.value,
          keyword: searchKeyword.value.trim() || undefined,
          studentProfileId: studentProfileIdFilter.value || undefined,
          hasRefundableUnscheduled: hasRefundableUnscheduled.value ? true : undefined,
          includePendingCount: !append,
          limit: STAFF_ORDERS_PAGE_SIZE,
          offset: append ? orders.value.length : 0,
        })
      : await listOrders({
          status: statusFilter.value === 'ALL' ? undefined : statusFilter.value,
          studentProfileId: studentProfileIdFilter.value || undefined,
          hasRefundableUnscheduled: hasRefundableUnscheduled.value ? true : undefined,
          limit: 100,
          offset: 0,
        });

    if (seq !== requestSeq) return;

    if (isStaff.value) {
      orders.value = append
        ? mergeUniqueOrdersById(orders.value, res.items)
        : res.items;
      total.value = res.total ?? orders.value.length;
      hasMore.value = res.hasMore ?? orders.value.length < total.value;
      offset.value = orders.value.length;
      if (typeof res.pendingCount === 'number') {
        serverPendingCount.value = res.pendingCount;
      }
    } else {
      orders.value = res.items;
    }
  } catch (err) {
    if (seq !== requestSeq) return;
    if (append) {
      loadMoreError.value = t('orders.loadMoreFailed');
    } else {
      pageError.value = parseApiFormError(err).summary;
    }
  } finally {
    if (seq === requestSeq) {
      loading.value = false;
      loadingMore.value = false;
    }
  }
}

function searchAllTime(): void {
  clearSearchDebounce();
  if (selectedMonth.value !== 'ALL') {
    selectedMonth.value = 'ALL';
    return;
  }
  void fetchOrders();
}

watch([sourceFilter, selectedMonth], () => {
  if (!isStaff.value) return;
  clearSearchDebounce();
  void fetchOrders();
});

watch(searchKeyword, () => {
  if (!isStaff.value) return;
  clearSearchDebounce();
  searchDebounceTimer = setTimeout(() => {
    searchDebounceTimer = null;
    void fetchOrders();
  }, 300);
});

function toggleRefundableOnly(): void {
  hasRefundableUnscheduled.value = !hasRefundableUnscheduled.value;
  void fetchOrders();
}

function clearStudentFilter(): void {
  studentProfileIdFilter.value = '';
  void fetchOrders();
}

async function fetchReferenceData(): Promise<void> {
  if (!isStaff.value) return;
  try {
    const [stuList, clsList, tcList, monList] = await Promise.all([
      isAdmin.value ? listAdminStudents() : listMonitorStudents(),
      listClasses().catch(() => []),
      getPublicTeachers().catch(() => []),
      isAdmin.value ? listAdminMonitors().catch(() => []) : Promise.resolve([]),
    ]);
    students.value = stuList;
    classesList.value = clsList;
    teachers.value = tcList;
    monitors.value = monList;
  } catch {
    // Non-blocking reference data
  }
}

async function loadOperationalLimits(): Promise<void> {
  if (!isStaff.value) return;
  try {
    const limits = await fetchOrderOperationalLimits();
    const parsed = Number(limits?.trialOrderMaxLessons);
    trialOrderMaxLessons.value =
      Number.isInteger(parsed) && parsed >= 1 ? parsed : DEFAULT_TRIAL_ORDER_MAX_LESSONS;
  } catch {
    trialOrderMaxLessons.value = DEFAULT_TRIAL_ORDER_MAX_LESSONS;
  }
}

onMounted(async () => {
  window.addEventListener('online', syncOnlineStatus);
  window.addEventListener('offline', syncOnlineStatus);
  const queryStudentId =
    typeof route.query.studentProfileId === 'string' ? route.query.studentProfileId.trim() : '';
  if (isStaff.value) {
    if (route.query.create === '1') {
      const nextQuery: Record<string, string> = {};
      if (typeof route.query.kind === 'string' && route.query.kind.trim()) {
        nextQuery.kind = route.query.kind.trim();
      }
      if (typeof route.query.classId === 'string' && route.query.classId.trim()) {
        nextQuery.classId = route.query.classId.trim();
      }
      if (queryStudentId) {
        nextQuery.studentProfileId = queryStudentId;
      }
      await router.replace({ path: `/${rolePrefix.value}/orders/new`, query: nextQuery });
      return;
    }
    if (route.query.openTransfer === '1') {
      const nextQuery: Record<string, string> = {};
      if (typeof route.query.fromStudentId === 'string' && route.query.fromStudentId.trim()) {
        nextQuery.fromStudentId = route.query.fromStudentId.trim();
      }
      if (typeof route.query.toStudentId === 'string' && route.query.toStudentId.trim()) {
        nextQuery.toStudentId = route.query.toStudentId.trim();
      }
      if (typeof route.query.sourceOrderId === 'string' && route.query.sourceOrderId.trim()) {
        nextQuery.sourceOrderId = route.query.sourceOrderId.trim();
      }
      await router.replace({ path: `/${rolePrefix.value}/orders/transfer`, query: nextQuery });
      return;
    }
  }
  if (queryStudentId) {
    studentProfileIdFilter.value = queryStudentId;
  }
  if (route.query.refundableOnly === '1') {
    hasRefundableUnscheduled.value = true;
  }
  await Promise.all([fetchOrders(), fetchReferenceData(), loadOperationalLimits()]);
});

onUnmounted(() => {
  clearSearchDebounce();
  window.removeEventListener('online', syncOnlineStatus);
  window.removeEventListener('offline', syncOnlineStatus);
});

function statusBadgeClass(status: OrderStatus): string {
  if (status === 'PAID') return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  if (status === 'CANCELLED') return 'bg-slate-100 text-slate-600 border-slate-300';
  return 'bg-amber-100 text-amber-900 border-amber-300';
}

function statusLabel(status: OrderStatus): string {
  if (status === 'PAID') return t('orders.statusPaid');
  if (status === 'CANCELLED') return t('orders.statusCancelled');
  return t('orders.statusPending');
}

function sourceLabel(source: OrderSource, preScheduleKind?: 'FIXED' | 'TEMP' | null): string {
  if (source === 'PRE_SCHEDULED') {
    return preScheduleKind === 'TEMP'
      ? t('orders.sourcePreScheduledTemp')
      : t('orders.sourcePreScheduledFixed');
  }
  if (source === 'AUTO_RENEWAL') return t('orders.sourceAutoRenewal');
  if (source === 'QUICK_BOOKING') return t('orders.sourceQuickBooking');
  return t('orders.sourceManual');
}

function orderTitle(order: CourseOrderDto): string {
  if (order.orderKind === 'GROUP') {
    return (order.classId && classNameMap.value.get(order.classId)) || t('orders.kindGroup');
  }
  return (
    (order.studentProfileId && studentNameMap.value.get(order.studentProfileId)) ||
    t('orders.kindOneOnOne')
  );
}

function resolveHolderDisplay(holderAccountId: string): string {
  if (holderAccountId === authStore.userInfo?.id) {
    return t('orders.holderSelf');
  }
  const monitorName = monitorAccountNameMap.value.get(holderAccountId);
  if (monitorName) return monitorName;
  return t('orders.holderMonitor');
}

function formatShortDate(iso: string): string {
  if (!iso) return '';
  return iso.slice(0, 10);
}

function goCreateOrder(): void {
  void router.push(`/${rolePrefix.value}/orders/new`);
}

function goTransferOrder(): void {
  void router.push(`/${rolePrefix.value}/orders/transfer`);
}

// Quick Confirm & Void Modals
const showConfirmModal = ref(false);
const confirmSaving = ref(false);
const confirmModalError = ref('');
const confirmTargetOrder = ref<CourseOrderDto | null>(null);
const confirmUnder3hChecked = ref(false);
const confirmUnder3hHolds = ref<PreScheduleHoldDto[]>([]);

const confirmTargetHasUnder3h = computed(() =>
  hasUnder3hHeldSlot(confirmUnder3hHolds.value, Date.now())
);

async function openQuickConfirmModal(order: CourseOrderDto): Promise<void> {
  confirmTargetOrder.value = order;
  confirmModalError.value = '';
  confirmUnder3hChecked.value = false;
  confirmUnder3hHolds.value = [];
  showConfirmModal.value = true;
  if (order.source === 'PRE_SCHEDULED') {
    try {
      const detail = await getOrderDetail(order.id);
      confirmUnder3hHolds.value = detail.preScheduleHolds ?? [];
    } catch {
      // Non-blocking: backend still enforces default fallback safely
    }
  }
}

async function handleQuickConfirm(): Promise<void> {
  if (!confirmTargetOrder.value) return;
  confirmSaving.value = true;
  confirmModalError.value = '';
  try {
    await confirmOrderPayment(confirmTargetOrder.value.id, {
      expectedEditVersion: confirmTargetOrder.value.editVersion,
      ...(confirmTargetOrder.value.source === 'PRE_SCHEDULED'
        ? { confirmUnder3hSlots: confirmUnder3hChecked.value }
        : {}),
    });
    showConfirmModal.value = false;
    await fetchOrders();
  } catch (err) {
    confirmModalError.value = parseApiFormError(err).summary;
  } finally {
    confirmSaving.value = false;
  }
}

const showVoidModal = ref(false);
const voidSaving = ref(false);
const voidModalError = ref('');
const voidFieldErrors = ref<Record<string, string>>({});
const voidReason = ref('');
const voidTargetOrder = ref<CourseOrderDto | null>(null);

function openQuickVoidModal(order: CourseOrderDto): void {
  voidTargetOrder.value = order;
  voidModalError.value = '';
  voidFieldErrors.value = {};
  voidReason.value = '';
  showVoidModal.value = true;
}

async function handleQuickVoid(): Promise<void> {
  if (!voidTargetOrder.value) return;
  voidSaving.value = true;
  voidModalError.value = '';
  voidFieldErrors.value = {};
  try {
    await cancelOrder(voidTargetOrder.value.id, {
      reason: voidReason.value.trim(),
      expectedEditVersion: voidTargetOrder.value.editVersion,
    });
    showVoidModal.value = false;
    await fetchOrders();
  } catch (err) {
    const parsed = parseApiFormError(err);
    voidModalError.value = parsed.summary;
    voidFieldErrors.value = parsed.fieldErrors;
  } finally {
    voidSaving.value = false;
  }
}

function goDetail(orderId: string): void {
  void router.push(`/orders/${orderId}`);
}

// Auto-renewal edit drawer entry points
const showRenewalEditSheet = ref(false);
const renewalEditOrderId = ref<string | null>(null);

function isOrderHolder(order: CourseOrderDto): boolean {
  return order.holderAccountId === authStore.userInfo?.id;
}

function canEditRenewalOrder(order: CourseOrderDto): boolean {
  return (
    isStaff.value &&
    (order.source === 'AUTO_RENEWAL' || order.source === 'PRE_SCHEDULED') &&
    order.status === 'PENDING_CONFIRM'
  );
}

function renewalEditActionLabel(order: CourseOrderDto): string {
  return isAdmin.value || isOrderHolder(order)
    ? t('orders.renewalEditBtn')
    : t('orders.renewalAdjustScheduleBtn');
}

function isCollaboratorRenewal(order: CourseOrderDto): boolean {
  return (
    isMonitor.value &&
    !isAdmin.value &&
    !isOrderHolder(order) &&
    order.source === 'AUTO_RENEWAL' &&
    order.status === 'PENDING_CONFIRM'
  );
}

function openRenewalEdit(order: CourseOrderDto): void {
  renewalEditOrderId.value = order.id;
  showRenewalEditSheet.value = true;
}

function handleRenewalSheetClose(): void {
  showRenewalEditSheet.value = false;
}

function handleRenewalSaved(): void {
  void fetchOrders();
}

watch(
  () => route.query.editOrderId,
  (value) => {
    const nextId = Array.isArray(value) ? value[0] : value;
    if (typeof nextId !== 'string' || !nextId || !isStaff.value) return;
    void router.replace(`/${rolePrefix.value}/orders/${nextId}/edit`);
  },
  { immediate: true }
);

function goDeductions(): void {
  void router.push(isAdmin.value ? '/admin/deductions' : '/monitor/deductions');
}
</script>

<template>
  <div class="min-h-screen bg-white pb-24">
    <div class="mx-auto max-w-3xl px-4 py-4 space-y-3">
      <!-- Offline Banner -->
      <div
        v-if="isOffline"
        class="rounded-xl border border-amber-300 bg-amber-50/80 px-3.5 py-2 text-[12px] font-semibold text-amber-900"
      >
        {{ t('orders.offlineBanner') }}
      </div>

      <!-- Top Summary & Staff Action Bar -->
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
        <div class="flex items-center gap-2 flex-wrap">
          <span
            v-if="pendingCount > 0"
            class="inline-flex items-center rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-[12px] font-bold text-amber-900"
          >
            {{ t('orders.pendingCountSummary', { count: pendingCount }) }}
          </span>
          <span class="text-[12px] font-semibold text-slate-700">
            {{ t('orders.roleHolderContext', { role: roleContextLabel }) }}
          </span>
        </div>

        <div v-if="isStaff" class="flex items-center gap-2 flex-wrap">
          <DreamButton variant="secondary" size="sm" @click="goDeductions">
            {{ t('orders.deductionsLink') }}
          </DreamButton>
          <DreamButton variant="secondary" size="sm" :disabled="isOffline" @click="goTransferOrder">
            {{ t('orders.transferBtn') }}
          </DreamButton>
          <DreamButton variant="primary" size="sm" :disabled="isOffline" @click="goCreateOrder">
            {{ t('orders.newOrderBtn') }}
          </DreamButton>
        </div>
      </div>

      <!-- Parent Multi-Child Switcher -->
      <DreamFilterPills
        v-if="showParentChildSwitcher"
        v-model="selectedChildFilter"
        :options="childFilterOptions"
        size="md"
      />

      <!-- Status, Source & Staff Month Filters -->
      <div class="space-y-1.5">
        <DreamFilterPills
          v-model="statusFilter"
          :options="statusFilterOptions"
          size="md"
          @update:model-value="fetchOrders()"
        />
        <DreamFilterPills
          v-model="sourceFilter"
          :options="sourceFilterOptions"
          size="sm"
        />
        <div v-if="isStaff" class="space-y-1">
          <div
            data-testid="orders-month-filter-bar"
            :class="[
              'flex flex-wrap items-center gap-1.5 transition-opacity',
              isMonthBypassed ? 'opacity-50' : '',
            ]"
          >
            <DreamFilterPills
              v-model="monthQuickModelValue"
              :options="monthQuickOptions"
              size="sm"
              wrap
            />
            <DreamDrawerSelect
              v-model="monthDrawerModelValue"
              :options="monthDrawerOptions"
              :placeholder="t('orders.monthMore')"
              :selected-label-fallback="moreMonthButtonLabel"
              :title="t('orders.monthDrawerTitle')"
              :active="isCustomOrAllMonth"
              variant="pill"
            />
          </div>
          <p
            v-if="isMonthBypassed"
            data-testid="orders-month-bypass-hint"
            class="text-[11px] font-medium text-amber-800 bg-amber-50/80 border border-amber-200 rounded-lg px-2.5 py-1"
          >
            {{ t('orders.monthBypassHint') }}
          </p>
        </div>
        <div v-if="isStaff" class="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            data-testid="filter-refundable-only-btn"
            :aria-pressed="hasRefundableUnscheduled"
            :class="[
              'inline-flex items-center rounded-full border px-3 py-1 text-[12px] font-semibold transition',
              hasRefundableUnscheduled
                ? 'border-indigo-500 bg-indigo-50 text-indigo-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
            ]"
            @click="toggleRefundableOnly"
          >
            {{ t('orders.filterRefundableOnly') }}
          </button>
          <span
            v-if="studentProfileIdFilter"
            data-testid="active-student-filter-chip"
            class="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700"
          >
            {{ studentNameMap.get(studentProfileIdFilter) || studentProfileIdFilter }}
            <button
              type="button"
              class="ml-0.5 text-slate-500 hover:text-slate-800"
              @click="clearStudentFilter"
            >
              ×
            </button>
          </span>
        </div>
      </div>

      <!-- Search -->
      <div class="space-y-1.5">
        <DreamFormInput
          v-model="searchKeyword"
          :placeholder="t('orders.searchPlaceholder')"
          type="search"
        />
        <div v-if="showSearchAllTimeShortcut" class="flex items-center justify-end">
          <DreamButton
            variant="text-link"
            data-testid="search-all-time-btn"
            @click="searchAllTime"
          >
            {{ t('orders.searchAllTimeAction') }} →
          </DreamButton>
        </div>
      </div>

      <!-- Error Banner -->
      <div
        v-if="pageError"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-700"
      >
        {{ pageError }}
      </div>

      <!-- Loading -->
      <div v-if="loading" class="py-12 text-center text-[13px] font-medium text-slate-600">
        {{ t('common.loading') }}
      </div>

      <!-- Empty -->
      <DreamCard v-else-if="displayedOrders.length === 0" variant="neutral" padding="p-8">
        <div class="text-center space-y-2">
          <p class="text-[13px] font-medium text-slate-600">
            {{ isStaff ? t('orders.emptyMonthHint') : t('orders.empty') }}
          </p>
          <DreamButton
            v-if="isStaff && !isMonthBypassed && selectedMonth !== 'ALL'"
            variant="text-link"
            data-testid="empty-search-all-time-btn"
            @click="searchAllTime"
          >
            {{ t('orders.monthAllTime') }} →
          </DreamButton>
        </div>
      </DreamCard>

      <!-- Orders List -->
      <div v-else class="space-y-3 md:grid md:grid-cols-2 md:gap-2 md:space-y-0">
        <DreamCard
          v-for="order in displayedOrders"
          :key="order.id"
          :variant="orderCardVariant(order)"
          padding="p-4"
        >
          <div class="flex h-full flex-col justify-between gap-2.5">
            <button
              type="button"
              class="w-full text-left focus:outline-none"
              @click="goDetail(order.id)"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="text-[14px] font-bold text-slate-900 truncate">
                      {{ orderTitle(order) }}
                    </span>
                    <span
                      class="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700"
                    >
                      {{ order.orderKind === 'GROUP' ? t('orders.kindGroupChip') : t('orders.kind1v1Chip') }}
                    </span>
                    <span
                      class="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700"
                    >
                      {{ sourceLabel(order.source, order.preScheduleKind) }}
                    </span>
                    <span
                      v-if="isPreScheduleOverdueExempt(order)"
                      data-testid="pre-schedule-overdue-exempt-badge"
                      class="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700"
                    >
                      {{ t('orders.preScheduleOverdueExemptBadge') }}
                    </span>
                    <span
                      v-if="isCollaboratorRenewal(order)"
                      class="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700"
                    >
                      {{ t('orders.renewalCollaboratorBadge') }}
                    </span>
                    <span
                      :class="[
                        'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                        statusBadgeClass(order.status),
                      ]"
                    >
                      {{ statusLabel(order.status) }}
                    </span>
                    <span
                      v-if="order.status === 'PAID' && order.hasDeduction === true"
                      data-testid="contains-deduction-badge"
                      class="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700"
                    >
                      {{ t('orders.containsDeductionBadge') }}
                    </span>
                  </div>
                  <p class="mt-1 text-[12px] font-semibold text-slate-700">
                    {{ order.orderKind === 'GROUP' ? t('orders.kindGroup') : t('orders.kindOneOnOne') }}
                    · {{ order.totalLessons }} {{ t('orders.lessonsUnit') }}
                    <span
                      v-if="
                        order.orderKind === 'ONE_ON_ONE' &&
                        order.status === 'PAID' &&
                        (order.refundableUnscheduledCount ?? 0) > 0
                      "
                      data-testid="order-refundable-count-note"
                      class="text-indigo-700"
                    >
                      · {{ t('orders.refundableCountNote', { count: order.refundableUnscheduledCount }) }}
                    </span>
                    <span
                      v-if="order.intendedTeacherProfileId && teacherNameMap.get(order.intendedTeacherProfileId)"
                    >
                      · {{ teacherNameMap.get(order.intendedTeacherProfileId) }}
                    </span>
                  </p>
                  <p class="mt-0.5 text-[12px] font-medium text-slate-600">
                    {{ order.id }}
                    <span v-if="order.expectedPoints !== null && order.expectedPoints !== order.receivedPoints">
                      · {{ t('orders.expectedLabel') }} {{ order.expectedPoints }} {{ t('orders.pointsUnit') }}
                    </span>
                  </p>
                </div>

                <div class="text-right shrink-0">
                  <div class="text-[17px] font-bold text-slate-900">
                    {{ order.receivedPoints }}
                    <span class="text-[12px] font-semibold text-slate-600">
                      {{ t('orders.pointsUnit') }}
                    </span>
                  </div>
                  <div class="mt-0.5 text-[12px] font-medium text-slate-600">
                    {{ order.hasProof ? t('orders.proofUploaded') : t('orders.proofMissing') }}
                  </div>
                </div>
              </div>
            </button>

            <div class="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-2">
              <span class="text-[12px] font-medium text-slate-600 truncate">
                {{ t('orders.holderLabel') }}: {{ resolveHolderDisplay(order.holderAccountId) }}
                · {{ formatShortDate(order.createdAt) }}
              </span>
              <div class="flex items-center gap-1.5 shrink-0">
                <DreamButton variant="text-link" @click="goDetail(order.id)">
                  {{ t('orders.viewDetailBtn') }} →
                </DreamButton>
                <template v-if="isStaff && order.status === 'PENDING_CONFIRM'">
                  <DreamButton
                    v-if="canEditRenewalOrder(order)"
                    variant="compact-pill"
                    tone="indigo"
                    :disabled="isOffline"
                    @click="openRenewalEdit(order)"
                  >
                    {{ renewalEditActionLabel(order) }}
                  </DreamButton>
                  <DreamButton
                    v-if="isAdmin || isOrderHolder(order)"
                    variant="compact-pill"
                    tone="rose"
                    :disabled="isOffline"
                    @click="openQuickVoidModal(order)"
                  >
                    {{ t('orders.quickVoidBtn') }}
                  </DreamButton>
                  <DreamButton
                    v-if="isAdmin || isOrderHolder(order)"
                    variant="compact-pill"
                    tone="amber"
                    :disabled="isOffline"
                    @click="openQuickConfirmModal(order)"
                  >
                    {{ t('orders.quickConfirmBtn') }}
                  </DreamButton>
                </template>
              </div>
            </div>
          </div>
        </DreamCard>
      </div>

      <!-- Staff Pagination Footer -->
      <div
        v-if="isStaff && orders.length > 0 && !loading"
        data-testid="orders-pagination-footer"
        class="flex flex-col items-center gap-2 pt-2"
      >
        <div
          v-if="loadMoreError"
          class="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-[12px] font-medium text-rose-700"
        >
          <span>{{ loadMoreError }}</span>
          <DreamButton
            variant="compact-pill"
            tone="rose"
            :disabled="loadingMore"
            @click="fetchOrders({ append: true })"
          >
            {{ t('orders.loadMore') }}
          </DreamButton>
        </div>
        <template v-else-if="hasMore">
          <DreamButton
            variant="secondary"
            :loading="loadingMore"
            :disabled="loadingMore"
            data-testid="orders-load-more-btn"
            @click="fetchOrders({ append: true })"
          >
            {{ loadingMore ? t('orders.loadingMore') : t('orders.loadMore') }}
          </DreamButton>
          <p class="text-[12px] font-medium text-slate-500">
            {{ t('orders.loadedProgress', { shown: orders.length, total }) }}
          </p>
        </template>
        <p v-else class="text-[12px] font-medium text-slate-500">
          {{ t('orders.allLoaded', { total }) }}
        </p>
      </div>
    </div>


    <!-- Quick Confirm Payment Modal -->
    <DreamModal
      v-model:visible="showConfirmModal"
      :title="t('orders.confirmPaymentTitle')"
      :error-message="confirmModalError"
    >
      <div class="space-y-2.5">
        <div
          v-if="confirmTargetOrder"
          class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] font-semibold text-slate-800"
        >
          {{ orderTitle(confirmTargetOrder) }} ·
          {{
            t('orders.confirmOrderSummary', {
              received: confirmTargetOrder.receivedPoints,
              lessons: confirmTargetOrder.totalLessons,
            })
          }}
        </div>
        <p class="text-[13px] text-slate-700">{{ t('orders.confirmPaymentDesc') }}</p>
        <div
          v-if="confirmTargetHasUnder3h"
          data-testid="orders-confirm-under3h-warning"
          class="space-y-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-[12px] text-amber-900"
        >
          <p class="font-semibold">{{ t('orders.preScheduleConfirmUnder3hWarning') }}</p>
          <label class="flex items-center gap-2 font-bold">
            <input
              v-model="confirmUnder3hChecked"
              type="checkbox"
              data-testid="orders-confirm-under3h-checkbox"
              class="h-4 w-4 rounded border-amber-400 text-indigo-600 focus:ring-indigo-500"
            />
            <span>{{ t('orders.preScheduleConfirmUnder3hCheckbox') }}</span>
          </label>
        </div>
        <p class="rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-[12px] font-medium text-indigo-900">
          {{ t('orders.confirmRemainderNotice') }}
        </p>
      </div>
      <template #footer>
        <div class="flex w-full gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showConfirmModal = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-1"
            :loading="confirmSaving"
            @click="handleQuickConfirm"
          >
            {{ t('common.confirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- Quick Void Order Modal -->
    <DreamModal
      v-model:visible="showVoidModal"
      :title="t('orders.voidConfirmTitle')"
      :error-message="voidModalError"
    >
      <div class="space-y-3">
        <p class="text-[13px] text-slate-700">{{ t('orders.voidConfirmDesc') }}</p>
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
            @click="handleQuickVoid"
          >
            {{ t('orders.voidOrderBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>


    <RenewalOrderEditSheet
      :order-id="renewalEditOrderId"
      :open="showRenewalEditSheet"
      :trial-order-max-lessons="trialOrderMaxLessons"
      @close="handleRenewalSheetClose"
      @saved="handleRenewalSaved"
    />
  </div>
</template>
