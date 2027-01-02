<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import { usePriceTierStore } from '../../stores/priceTier';
import {
  formatPriceTierIconOnly,
  formatPriceTierWithPoints,
  sortPriceTiersAsc,
} from '../../utils/priceTierDisplay';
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
import { createControlledStudentPicker } from '../../utils/controlledStudentPicker';
import StudentVerificationCard from '../../components/orders/StudentVerificationCard.vue';
import RenewalOrderEditSheet from '../../components/orders/RenewalOrderEditSheet.vue';
import {
  cancelOrder,
  confirmOrderPayment,
  createGroupOrder,
  createOneOnOneOrder,
  fetchOrderOperationalLimits,
  getOrderDetail,
  getStudentOrderVerificationSummary,
  listOrders,
  listReverseReallocationCandidates,
  searchOrderStudentCandidates,
  transferCredits,
  type CourseOrderDto,
  type OrderKind,
  type OrderSource,
  type OrderStatus,
  type PreScheduleHoldDto,
  type ReverseReallocationCandidateDto,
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
  getPresignedUploadUrl,
  uploadFileToPresignedUrl,
  type AllowedFileContentType,
} from '../../api/file';
import { MAX_PROOF_FILES, prepareProofUploadFile } from '../../utils/proofUpload';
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
  type PriceTierDto,
  type PublicTeacherCardDto,
} from '../../api/staff';

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();

const isStaff = computed(() => authStore.hasAnyRole(['admin', 'monitor']));
const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const isMonitor = computed(() => authStore.hasAnyRole(['monitor']));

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
const priceTiers = ref<PriceTierDto[]>([]);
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

const studentOptions = computed<DreamSelectOption[]>(() =>
  students.value
    .filter((s) => s.status !== 'ARCHIVED')
    .map((s) => ({
      value: s.id,
      label: s.nickname,
      description: s.status === 'UNBOUND' ? t('orders.trialTag') : undefined,
    }))
);

const classOptions = computed<DreamSelectOption[]>(() =>
  classesList.value
    .filter((c) => c.status === 'ACTIVE')
    .map((c) => ({
      value: c.id,
      label: c.name,
      description: `${c.feePointsPerLesson} ${t('orders.pointsUnit')}`,
    }))
);

const teacherOptions = computed<DreamSelectOption[]>(() => [
  { value: '', label: t('orders.selectTeacherPlaceholder') },
  ...teachers.value.map((tc) => ({
    value: tc.id,
    label: tc.displayName,
  })),
]);

const priceTierOptions = computed<DreamSelectOption[]>(() =>
  sortPriceTiersAsc(priceTiers.value.filter((pt) => pt.status === 'ACTIVE')).map((pt) => ({
    value: pt.id,
    label: formatPriceTierWithPoints(pt.points, locale.value, pt.icon),
  }))
);

const transferTierOptions = computed<DreamSelectOption[]>(() =>
  sortPriceTiersAsc(priceTiers.value.filter((pt) => pt.status === 'ACTIVE')).map((pt) => ({
    value: String(pt.points),
    label: formatPriceTierIconOnly(pt.points, pt.icon),
  }))
);

const priceTierMap = computed(() => {
  const map = new Map<string, PriceTierDto>();
  for (const pt of priceTiers.value) {
    map.set(pt.id, pt);
  }
  return map;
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
    const priceTierStore = usePriceTierStore();
    const [stuList, clsList, tcList, tierList, monList] = await Promise.all([
      isAdmin.value ? listAdminStudents() : listMonitorStudents(),
      listClasses().catch(() => []),
      getPublicTeachers().catch(() => []),
      priceTierStore.ensureLoaded().catch(() => []),
      isAdmin.value ? listAdminMonitors().catch(() => []) : Promise.resolve([]),
    ]);
    students.value = stuList;
    classesList.value = clsList;
    teachers.value = tcList;
    priceTiers.value = tierList;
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
  if (queryStudentId) {
    studentProfileIdFilter.value = queryStudentId;
  }
  if (route.query.refundableOnly === '1') {
    hasRefundableUnscheduled.value = true;
  }
  await Promise.all([fetchOrders(), fetchReferenceData(), loadOperationalLimits()]);
  if (route.query.create === '1') {
    const kind: OrderKind = route.query.kind === 'GROUP' ? 'GROUP' : 'ONE_ON_ONE';
    const classId = typeof route.query.classId === 'string' ? route.query.classId : '';
    if (kind === 'GROUP' || priceTiers.value.some((pt) => pt.status === 'ACTIVE')) {
      openCreateSheet({ kind, classId });
    }
  }
  if (route.query.openTransfer === '1' && isStaff.value) {
    const fromId =
      typeof route.query.fromStudentId === 'string' ? route.query.fromStudentId.trim() : '';
    const toId =
      typeof route.query.toStudentId === 'string' ? route.query.toStudentId.trim() : '';
    const sourceOrderId =
      typeof route.query.sourceOrderId === 'string' ? route.query.sourceOrderId.trim() : '';
    openTransferSheet({ fromStudentProfileId: fromId, toStudentProfileId: toId, sourceOrderId });
  }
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

// Create Order BottomSheet
interface OrderTierRow {
  priceTierId: string;
  lessonCount: number;
}

const showCreateSheet = ref(false);
watch(showCreateSheet, (visible) => {
  if (!visible && 'create' in route.query) {
    const nextQuery = { ...route.query };
    delete nextQuery.create;
    void router.replace({ query: nextQuery });
  }
});
const createSaving = ref(false);
const createModalError = ref('');
const createFieldErrors = ref<Record<string, string>>({});
const createKind = ref<OrderKind>('ONE_ON_ONE');
const createForm = ref({
  studentProfileId: '',
  classId: '',
  intendedTeacherProfileId: '',
  items: [] as OrderTierRow[],
  lessonCount: 8,
  receivedPoints: 144,
  hasExtraPrepFee: false,
  forceSubmit: false,
  forceReason: '',
  businessRemark: '',
  proofKeys: [] as string[],
});
// Tracks the tier preselected when the sheet opened so intended-teacher
// auto-fill never overwrites a tier the user has already changed.
const defaultFirstTierId = ref('');

const studentPicker = createControlledStudentPicker({
  dynamicOptions: studentOptions,
  fetchCandidates: async (q: string) => {
    const res = await searchOrderStudentCandidates(q);
    return res.items.slice(0, 10).map((item) => ({
      value: item.id,
      label: item.nickname,
      description: item.status === 'UNBOUND' ? t('orders.trialTag') : undefined,
    }));
  },
  fetchVerification: getStudentOrderVerificationSummary,
  messages: {
    emptyDynamicGuide: t('orders.studentEmptyGuide'),
    minLengthHint: t('orders.studentSearchMinLength'),
    noMatchText: t('orders.studentSearchNoMatch'),
  },
});

const selectedStudent = computed(() =>
  students.value.find((s) => s.id === createForm.value.studentProfileId)
);
const isTrialStudent = computed(
  () =>
    studentPicker.verificationSummary.value?.status === 'UNBOUND' ||
    studentPicker.selectedOptionCache.value?.status === 'UNBOUND' ||
    selectedStudent.value?.status === 'UNBOUND'
);

const selectedGroupClass = computed(() =>
  classesList.value.find((c) => c.id === createForm.value.classId)
);

const totalCreateLessons = computed(() => {
  if (createKind.value === 'GROUP') {
    return Math.max(0, Number(createForm.value.lessonCount) || 0);
  }
  return createForm.value.items.reduce((sum, row) => sum + Math.max(0, Number(row.lessonCount) || 0), 0);
});

const expectedPointsPreview = computed(() => {
  if (createKind.value === 'GROUP') {
    const unit = selectedGroupClass.value?.feePointsPerLesson ?? 0;
    return unit * totalCreateLessons.value;
  }
  const base = createForm.value.items.reduce((sum, row) => {
    const tier = priceTierMap.value.get(row.priceTierId);
    return sum + (tier?.points ?? 0) * Math.max(0, Number(row.lessonCount) || 0);
  }, 0);
  const prep = createForm.value.hasExtraPrepFee ? totalCreateLessons.value * 10 : 0;
  return base + prep;
});

const leaveQuotaPreview = computed(() =>
  String(Math.floor(totalCreateLessons.value * 0.125))
);

const showNonMultipleOfFourWarning = computed(
  () => totalCreateLessons.value > 0 && totalCreateLessons.value % 4 !== 0
);

const pointsDiff = computed(
  () => Number(createForm.value.receivedPoints || 0) - expectedPointsPreview.value
);

watch(
  [expectedPointsPreview, isTrialStudent],
  ([nextExpected, trial]) => {
    if (createKind.value === 'ONE_ON_ONE' && trial && !createForm.value.forceSubmit) {
      createForm.value.receivedPoints = nextExpected;
    }
  }
);

watch(isTrialStudent, (trial) => {
  if (
    createKind.value === 'ONE_ON_ONE' &&
    trial &&
    totalCreateLessons.value > trialOrderMaxLessons.value &&
    createForm.value.items[0]
  ) {
    createForm.value.items[0].lessonCount = trialOrderMaxLessons.value;
  }
});

// Auto-fill the first pricing row from the intended teacher's current tier.
// Hero rows (empty tier or still the sheet default) are safe to overwrite;
// rows the user has changed and rows beyond the first stay untouched.
watch(
  () => createForm.value.intendedTeacherProfileId,
  (teacherId) => {
    if (!teacherId) return;
    const teacher = teachers.value.find((item) => item.id === teacherId);
    const tierId = teacher?.currentPriceTierId;
    if (!tierId) return;
    const firstRow = createForm.value.items[0];
    if (!firstRow) return;
    if (!firstRow.priceTierId || firstRow.priceTierId === defaultFirstTierId.value) {
      firstRow.priceTierId = tierId;
    }
  }
);

// GROUP orders never carry expected-points calibration or force submission.
watch(createKind, (kind) => {
  if (kind === 'GROUP') {
    createForm.value.forceSubmit = false;
    createForm.value.forceReason = '';
  }
});

function openCreateSheet(options?: { kind?: OrderKind; classId?: string }): void {
  createModalError.value = '';
  createFieldErrors.value = {};
  createKind.value = options?.kind ?? 'ONE_ON_ONE';
  studentPicker.reset();
  const defaultTier = priceTiers.value.find((pt) => pt.status === 'ACTIVE');
  defaultFirstTierId.value = defaultTier?.id ?? '';
  const defaultExpected = defaultTier ? defaultTier.points * 8 : 144;
  const firstStudentId = studentOptions.value[0]?.value ? String(studentOptions.value[0].value) : '';
  const defaultClassId = classOptions.value[0]?.value ? String(classOptions.value[0].value) : '';
  createForm.value = {
    studentProfileId: firstStudentId,
    classId: options?.classId || defaultClassId,
    intendedTeacherProfileId: '',
    items: [{ priceTierId: defaultTier?.id ?? '', lessonCount: 8 }],
    lessonCount: 8,
    receivedPoints: defaultExpected,
    hasExtraPrepFee: false,
    forceSubmit: false,
    forceReason: '',
    businessRemark: '',
    proofKeys: [],
  };
  showCreateSheet.value = true;
  void loadOperationalLimits();
  if (firstStudentId) {
    void studentPicker.handleSelectStudent(firstStudentId);
  }
}

function addTierRow(): void {
  const defaultTier = priceTiers.value.find((pt) => pt.status === 'ACTIVE');
  createForm.value.items.push({ priceTierId: defaultTier?.id ?? '', lessonCount: 4 });
}

function removeTierRow(idx: number): void {
  if (createForm.value.items.length <= 1) return;
  createForm.value.items.splice(idx, 1);
}

// Proof file upload in Create Order sheet
const proofFileInputRef = ref<HTMLInputElement | null>(null);
const proofUploading = ref(false);
const proofUploadProgress = ref(0);

function triggerProofFileSelect(): void {
  proofFileInputRef.value?.click();
}

async function handleProofFileSelected(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (createForm.value.proofKeys.length >= MAX_PROOF_FILES) {
    createModalError.value = t('m5.proofMaxFiveError');
    return;
  }

  proofUploading.value = true;
  proofUploadProgress.value = 0;
  createModalError.value = '';
  try {
    const preparedFile = await prepareProofUploadFile(file);
    const contentType = preparedFile.type as AllowedFileContentType;
    const presigned = await getPresignedUploadUrl({
      bizType: 'order_payment_proof',
      contentType,
      fileSizeBytes: preparedFile.size,
      fileName: preparedFile.name,
    });
    await uploadFileToPresignedUrl(presigned.uploadUrl, preparedFile, contentType, (pct) => {
      proofUploadProgress.value = pct;
    });
    createForm.value.proofKeys.push(presigned.key);
  } catch (err) {
    createModalError.value = parseApiFormError(err).summary;
  } finally {
    proofUploading.value = false;
  }
}

function removeProofKey(index: number): void {
  createForm.value.proofKeys.splice(index, 1);
}

async function submitCreateOrder(): Promise<void> {
  createSaving.value = true;
  createModalError.value = '';
  createFieldErrors.value = {};
  try {
    const proofKeys =
      createForm.value.proofKeys.length > 0 ? createForm.value.proofKeys : undefined;
    if (createKind.value === 'GROUP') {
      await createGroupOrder({
        classId: createForm.value.classId,
        lessonCount: Number(createForm.value.lessonCount),
        receivedPoints: Number(createForm.value.receivedPoints),
        businessRemark: createForm.value.businessRemark.trim() || undefined,
        proofKeys,
      });
    } else {
      await createOneOnOneOrder({
        studentProfileId: createForm.value.studentProfileId,
        intendedTeacherProfileId: createForm.value.intendedTeacherProfileId || undefined,
        hasExtraPrepFee: createForm.value.hasExtraPrepFee,
        items: createForm.value.items.map((row) => ({
          priceTierId: row.priceTierId,
          lessonCount: Number(row.lessonCount),
        })),
        receivedPoints: Number(createForm.value.receivedPoints),
        forceSubmit: createForm.value.forceSubmit,
        forceReason: createForm.value.forceSubmit
          ? createForm.value.forceReason.trim()
          : undefined,
        proofKeys,
      });
    }
    showCreateSheet.value = false;
    studentPicker.reset();
    await fetchOrders();
  } catch (err) {
    const parsed = parseApiFormError(err);
    createModalError.value = parsed.summary;
    createFieldErrors.value = parsed.fieldErrors;
  } finally {
    createSaving.value = false;
  }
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

// Transfer Credits BottomSheet
const showTransferSheet = ref(false);
const transferSaving = ref(false);
const transferModalError = ref('');
const transferFieldErrors = ref<Record<string, string>>({});
const reverseCandidates = ref<ReverseReallocationCandidateDto[]>([]);
const selectedReverseCandidateKey = ref('');
const pendingPrefillSourceOrderId = ref('');
const transferForm = ref({
  fromStudentProfileId: '',
  toStudentProfileId: '',
  priceTierPoints: 18,
  extraPrepFeePoints: 0 as 0 | 10,
  lessonCount: 1,
  remark: '',
});

function reverseCandidateKey(c: ReverseReallocationCandidateDto): string {
  return `${c.orderId}|${c.priceTierPoints}|${c.extraPrepFeePoints}`;
}

const selectedReverseCandidate = computed<ReverseReallocationCandidateDto | null>(() => {
  if (!selectedReverseCandidateKey.value) return null;
  return (
    reverseCandidates.value.find(
      (c) => reverseCandidateKey(c) === selectedReverseCandidateKey.value
    ) ?? null
  );
});

const reverseCandidateOptions = computed<DreamSelectOption[]>(() => [
  { value: '', label: t('orders.transferReverseRegularOption') },
  ...reverseCandidates.value.map((c) => ({
    value: reverseCandidateKey(c),
    label: t('orders.transferReverseCandidateOption', {
      orderId: c.orderId,
      tier: formatPriceTierWithPoints(c.priceTierPoints, locale.value),
      count: c.refundableCount,
    }),
  })),
]);

const isTransferLockedByCandidate = computed(() => selectedReverseCandidate.value !== null);

const transferExtraPrepOptions = computed<DreamFilterOption[]>(() => [
  { value: '0', label: t('orders.transferExtraPrepNone') },
  { value: '10', label: t('orders.transferExtraPrepAdd') },
]);

const transferExtraPrepValue = computed({
  get: () => String(transferForm.value.extraPrepFeePoints),
  set: (value: string) => {
    if (isTransferLockedByCandidate.value) return;
    transferForm.value.extraPrepFeePoints = value === '10' ? 10 : 0;
  },
});

const transferPriceTierValue = computed({
  get: () => String(transferForm.value.priceTierPoints),
  set: (value: string) => {
    if (isTransferLockedByCandidate.value) return;
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) {
      transferForm.value.priceTierPoints = parsed;
    }
  },
});

async function loadReverseCandidates(): Promise<void> {
  const fromId = transferForm.value.fromStudentProfileId;
  const toId = transferForm.value.toStudentProfileId;
  if (!fromId || !toId || fromId === toId) {
    reverseCandidates.value = [];
    selectedReverseCandidateKey.value = '';
    return;
  }
  try {
    const candidates = await listReverseReallocationCandidates({
      fromStudentProfileId: fromId,
      toStudentProfileId: toId,
    });
    reverseCandidates.value = candidates;
    if (pendingPrefillSourceOrderId.value) {
      const match = candidates.find(
        (c) => c.orderId === pendingPrefillSourceOrderId.value
      );
      if (match) {
        selectedReverseCandidateKey.value = reverseCandidateKey(match);
      }
      pendingPrefillSourceOrderId.value = '';
    } else if (
      selectedReverseCandidateKey.value &&
      !candidates.some((c) => reverseCandidateKey(c) === selectedReverseCandidateKey.value)
    ) {
      selectedReverseCandidateKey.value = '';
    }
  } catch {
    reverseCandidates.value = [];
    selectedReverseCandidateKey.value = '';
  }
}

watch(
  [
    () => transferForm.value.fromStudentProfileId,
    () => transferForm.value.toStudentProfileId,
  ],
  () => {
    if (showTransferSheet.value) {
      void loadReverseCandidates();
    }
  }
);

watch(selectedReverseCandidate, (candidate) => {
  if (!candidate) return;
  transferForm.value.priceTierPoints = candidate.priceTierPoints;
  transferForm.value.extraPrepFeePoints = candidate.extraPrepFeePoints;
  if (Number(transferForm.value.lessonCount) > candidate.refundableCount) {
    transferForm.value.lessonCount = candidate.refundableCount;
  }
});

function openTransferSheet(prefill?: {
  fromStudentProfileId?: string;
  toStudentProfileId?: string;
  sourceOrderId?: string;
}): void {
  transferModalError.value = '';
  transferFieldErrors.value = {};
  reverseCandidates.value = [];
  selectedReverseCandidateKey.value = '';
  pendingPrefillSourceOrderId.value = prefill?.sourceOrderId ?? '';
  const defaultTier = sortPriceTiersAsc(priceTiers.value.filter((pt) => pt.status === 'ACTIVE'))[0];
  transferForm.value = {
    fromStudentProfileId: prefill?.fromStudentProfileId ?? '',
    toStudentProfileId: prefill?.toStudentProfileId ?? '',
    priceTierPoints: defaultTier?.points ?? 18,
    extraPrepFeePoints: 0,
    lessonCount: 1,
    remark: '',
  };
  showTransferSheet.value = true;
  if (
    transferForm.value.fromStudentProfileId &&
    transferForm.value.toStudentProfileId &&
    transferForm.value.fromStudentProfileId !== transferForm.value.toStudentProfileId
  ) {
    void loadReverseCandidates();
  }
}

async function submitTransfer(): Promise<void> {
  if (isOffline.value) {
    transferModalError.value = t('orders.transferOfflineHint');
    return;
  }
  transferSaving.value = true;
  transferModalError.value = '';
  transferFieldErrors.value = {};
  try {
    const candidate = selectedReverseCandidate.value;
    const lessonCount = candidate
      ? Math.min(Number(transferForm.value.lessonCount), candidate.refundableCount)
      : Number(transferForm.value.lessonCount);
    await transferCredits({
      fromStudentProfileId: transferForm.value.fromStudentProfileId,
      toStudentProfileId: transferForm.value.toStudentProfileId,
      ...(candidate ? { sourceOrderId: candidate.orderId } : {}),
      groups: [
        {
          priceTierPoints: Number(transferForm.value.priceTierPoints),
          extraPrepFeePoints: transferForm.value.extraPrepFeePoints,
          lessonCount,
        },
      ],
      remark: transferForm.value.remark.trim(),
    });
    showTransferSheet.value = false;
    await fetchOrders();
  } catch (err) {
    const parsed = parseApiFormError(err);
    transferModalError.value = parsed.summary;
    transferFieldErrors.value = parsed.fieldErrors;
  } finally {
    transferSaving.value = false;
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
    if (typeof nextId !== 'string' || !nextId) return;
    renewalEditOrderId.value = nextId;
    showRenewalEditSheet.value = true;
    // Clean the query after opening so a manual refresh does not reopen a stale drawer.
    const nextQuery = { ...route.query };
    delete nextQuery.editOrderId;
    void router.replace({ query: nextQuery });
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
          <DreamButton variant="secondary" size="sm" :disabled="isOffline" @click="openTransferSheet()">
            {{ t('orders.transferBtn') }}
          </DreamButton>
          <DreamButton variant="primary" size="sm" :disabled="isOffline" @click="openCreateSheet()">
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

    <!-- Create Order BottomSheet -->
    <DreamBottomSheet
      v-model:visible="showCreateSheet"
      :title="t('orders.createSheetTitle')"
      :error-message="createModalError"
      @close="studentPicker.reset()"
    >
      <div class="space-y-3">
        <!-- Section 1: Student & Kind -->
        <DreamCard variant="form-section" padding="p-4 space-y-3.5">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">1</span>
            <h3 class="text-[14px] font-bold text-slate-900">{{ t('orders.sectionStudentKind') }}</h3>
          </div>

          <div>
            <label class="block text-[12px] font-semibold text-slate-700 mb-1.5">
              {{ t('orders.orderKindLabel') }}
            </label>
            <div class="grid grid-cols-2 gap-2">
              <button
                v-for="kind in (['ONE_ON_ONE', 'GROUP'] as const)"
                :key="kind"
                type="button"
                :class="[
                  'h-11 rounded-xl border text-[13px] font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed',
                  createKind === kind
                    ? 'border-indigo-500 bg-indigo-50/60 text-indigo-950 ring-1 ring-indigo-500'
                    : 'border-slate-200 bg-slate-50/60 text-slate-700',
                ]"
                @click="createKind = kind"
              >
                {{ kind === 'ONE_ON_ONE' ? t('orders.kindOneOnOne') : t('orders.kindGroup') }}
              </button>
            </div>
          </div>

          <template v-if="createKind === 'ONE_ON_ONE'">
            <DreamDrawerSelect
              v-model="createForm.studentProfileId"
              variant="field"
              :label="t('orders.studentLabel')"
              :placeholder="t('orders.selectStudentPlaceholder')"
              :options="studentPicker.activeOptions.value"
              :selected-label-fallback="studentPicker.selectedLabel.value"
              :search-hint="studentPicker.searchHint.value"
              :search-loading="studentPicker.searchLoading.value"
              :empty-text="studentPicker.emptyText.value"
              :search-placeholder="t('orders.studentSearchPlaceholder')"
              :error="createFieldErrors.studentProfileId"
              searchable
              remote-search
              @search="studentPicker.handleSearchChange"
              @change="(val) => studentPicker.handleSelectStudent(val)"
            />
            <StudentVerificationCard
              :visible="Boolean(createForm.studentProfileId)"
              :summary="studentPicker.verificationSummary.value"
              :loading="studentPicker.verificationLoading.value"
              :error="studentPicker.verificationError.value"
            />
            <p
              v-if="isTrialStudent"
              class="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[12px] font-medium text-amber-900"
            >
              {{ t('orders.trialRestrictionHint', { max: trialOrderMaxLessons }) }}
            </p>
            <DreamDrawerSelect
              v-model="createForm.intendedTeacherProfileId"
              :label="t('orders.teacherLabel')"
              :placeholder="t('orders.selectTeacherPlaceholder')"
              :options="teacherOptions"
              searchable
            />
          </template>
          <template v-else>
            <DreamDrawerSelect
              v-model="createForm.classId"
              :label="t('orders.classLabel')"
              :placeholder="t('orders.selectClassPlaceholder')"
              :options="classOptions"
              :error="createFieldErrors.classId"
              searchable
            />
            <p
              v-if="selectedGroupClass && selectedGroupClass.teacherProfileId === null"
              data-testid="group-unassigned-teacher-hint"
              class="rounded-xl border border-indigo-200 bg-indigo-50/60 px-3 py-2 text-[12px] font-medium leading-relaxed text-indigo-900"
            >
              {{ t('orders.groupUnassignedTeacherHint') }}
            </p>
          </template>
        </DreamCard>

        <!-- Section 2: Lessons & Pricing -->
        <DreamCard variant="form-section" padding="p-4 space-y-3.5">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">2</span>
              <h3 class="text-[14px] font-bold text-slate-900">{{ t('orders.sectionLessonsPricing') }}</h3>
            </div>
            <DreamButton
              v-if="createKind === 'ONE_ON_ONE'"
              variant="text-link"
              @click="addTierRow"
            >
              {{ t('orders.addTierRowBtn') }}
            </DreamButton>
          </div>

          <template v-if="createKind === 'ONE_ON_ONE'">
            <div
              v-for="(row, idx) in createForm.items"
              :key="idx"
              class="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2.5"
            >
              <div class="grid grid-cols-3 gap-2 items-end">
                <div class="col-span-2">
                  <DreamDrawerSelect
                    v-model="row.priceTierId"
                    :label="t('orders.tierRowLabel')"
                    :placeholder="t('orders.selectTierPlaceholder')"
                    :options="priceTierOptions"
                    :error="idx === 0 ? createFieldErrors.items : undefined"
                  />
                </div>
                <DreamFormInput
                  v-model="row.lessonCount"
                  type="number"
                  :label="t('orders.tierLessonsLabel')"
                />
              </div>
              <div v-if="createForm.items.length > 1" class="flex justify-end">
                <DreamButton variant="text-link" @click="removeTierRow(idx)">
                  {{ t('orders.removeTierRowBtn') }}
                </DreamButton>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              :aria-checked="createForm.hasExtraPrepFee"
              class="flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition"
              :class="
                createForm.hasExtraPrepFee
                  ? 'border-indigo-500 bg-indigo-50/60 text-indigo-950'
                  : 'border-slate-200 bg-slate-50/60 text-slate-700'
              "
              @click="createForm.hasExtraPrepFee = !createForm.hasExtraPrepFee"
            >
              <span class="text-[13px] font-medium">{{ t('orders.extraPrepLabel') }}</span>
              <span
                class="grid h-5 w-5 place-items-center rounded-md border text-[12px] font-bold"
                :class="
                  createForm.hasExtraPrepFee
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-slate-300 bg-white text-transparent'
                "
              >
                ✓
              </span>
            </button>
          </template>

          <template v-else>
            <DreamFormInput
              v-model="createForm.lessonCount"
              type="number"
              :label="t('orders.lessonCountLabel')"
              :error="createFieldErrors.lessonCount"
            />
          </template>

          <p class="text-[12px] text-slate-500">
            {{ t('orders.lessonDurationAnchor') }}
          </p>

          <DreamFormInput
            v-model="createForm.receivedPoints"
            type="number"
            :label="t('orders.receivedPointsLabel')"
            :error="createFieldErrors.receivedPoints"
          />

          <!-- Non-multiple-of-4 weak warning (non-blocking) -->
          <div
            v-if="showNonMultipleOfFourWarning"
            data-testid="create-non-multiple-warning"
            class="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[12px] font-medium leading-relaxed text-amber-900"
          >
            {{ t('orders.nonMultipleOfFourWarning', { lessons: totalCreateLessons }) }}
          </div>

          <!-- GROUP orders have no expected-points calibration -->
          <p
            v-if="createKind === 'GROUP'"
            class="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-[12px] font-medium leading-relaxed text-slate-600"
          >
            {{ t('orders.groupExpectedNote') }}
          </p>

          <!-- Live Calculation Summary -->
          <div class="rounded-2xl border border-indigo-200/80 bg-indigo-50/50 p-3.5 space-y-1.5">
            <div
              v-if="createKind === 'ONE_ON_ONE'"
              class="flex items-center justify-between text-[12px] font-semibold text-slate-700"
            >
              <span>{{ t('orders.expectedSummaryLabel') }}</span>
              <span class="text-[15px] font-bold text-slate-900">
                {{ expectedPointsPreview }} {{ t('orders.pointsUnit') }}
              </span>
            </div>
            <div class="flex items-center justify-between text-[12px] font-medium text-slate-600">
              <span>{{ t('orders.leaveQuotaPreviewLabel') }}</span>
              <span>{{ leaveQuotaPreview }} {{ t('orders.lessonsUnit') }}</span>
            </div>
            <div
              v-if="createKind === 'ONE_ON_ONE'"
              class="flex items-center justify-between text-[12px] font-semibold"
            >
              <span class="text-slate-600">{{ t('orders.receivedLabel') }}</span>
              <span :class="pointsDiff === 0 ? 'text-emerald-700' : 'text-amber-800'">
                {{
                  pointsDiff === 0
                    ? t('orders.diffIndicatorMatch')
                    : t('orders.diffIndicatorMismatch', { diff: pointsDiff > 0 ? `+${pointsDiff}` : pointsDiff })
                }}
              </span>
            </div>
          </div>

          <template v-if="createKind === 'ONE_ON_ONE' && pointsDiff !== 0">
            <button
              type="button"
              role="switch"
              :aria-checked="createForm.forceSubmit"
              class="flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition"
              :class="
                createForm.forceSubmit
                  ? 'border-amber-500 bg-amber-50/70 text-amber-950'
                  : 'border-slate-200 bg-slate-50/60 text-slate-700'
              "
              @click="createForm.forceSubmit = !createForm.forceSubmit"
            >
              <span class="text-[13px] font-semibold">{{ t('orders.forceSubmitLabel') }}</span>
              <span
                class="grid h-5 w-5 place-items-center rounded-md border text-[12px] font-bold"
                :class="
                  createForm.forceSubmit
                    ? 'border-amber-600 bg-amber-600 text-white'
                    : 'border-slate-300 bg-white text-transparent'
                "
              >
                ✓
              </span>
            </button>
            <DreamFormInput
              v-if="createForm.forceSubmit"
              v-model="createForm.forceReason"
              :label="t('orders.forceReasonLabel')"
              :placeholder="t('orders.forceReasonPlaceholder')"
              :error="createFieldErrors.forceReason"
            />
          </template>
        </DreamCard>

        <!-- Section 3: Proofs & Remark -->
        <DreamCard variant="form-section" padding="p-4 space-y-3.5">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">3</span>
            <h3 class="text-[14px] font-bold text-slate-900">{{ t('orders.sectionProofsRemark') }}</h3>
          </div>

          <div class="space-y-2">
            <input
              ref="proofFileInputRef"
              type="file"
              accept="image/webp,image/jpeg,image/png,application/pdf"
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
                    : t('orders.uploadProofFileBtn')
                }}
              </DreamButton>
              <span v-if="createForm.proofKeys.length > 0" class="text-[12px] font-semibold text-emerald-700">
                {{ t('orders.uploadedProofCount', { count: createForm.proofKeys.length }) }}
              </span>
            </div>
          </div>

          <div v-if="createForm.proofKeys.length > 0" class="flex flex-wrap gap-1.5">
            <span
              v-for="(key, index) in createForm.proofKeys"
              :key="`${key}-${index}`"
              data-testid="proof-chip"
              class="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800"
            >
              {{ t('orders.proofChipLabel', { index: index + 1 }) }}
              <button
                type="button"
                :aria-label="t('orders.proofChipRemoveAria', { index: index + 1 })"
                class="grid h-4 w-4 place-items-center rounded-full text-emerald-700 transition hover:bg-emerald-100"
                @click="removeProofKey(index)"
              >
                ×
              </button>
            </span>
          </div>

          <DreamFormInput
            v-if="createKind === 'GROUP'"
            v-model="createForm.businessRemark"
            :label="t('orders.remarkLabel')"
            :error="createFieldErrors.businessRemark"
          />
        </DreamCard>
      </div>

      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showCreateSheet = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-1"
            :loading="createSaving"
            :disabled="isOffline"
            @click="submitCreateOrder"
          >
            {{ t('orders.submitCreateBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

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

    <!-- Transfer Credits BottomSheet -->
    <DreamBottomSheet
      v-model:visible="showTransferSheet"
      :title="t('orders.transferSheetTitle')"
      :error-message="transferModalError"
    >
      <div class="space-y-4">
        <DreamDrawerSelect
          v-model="transferForm.fromStudentProfileId"
          :label="t('orders.fromStudentLabel')"
          :placeholder="t('orders.selectStudentPlaceholder')"
          :options="studentOptions"
          :error="transferFieldErrors.fromStudentProfileId"
          searchable
        />
        <DreamDrawerSelect
          v-model="transferForm.toStudentProfileId"
          :label="t('orders.toStudentLabel')"
          :placeholder="t('orders.selectStudentPlaceholder')"
          :options="studentOptions"
          :error="transferFieldErrors.toStudentProfileId"
          searchable
        />
        <div v-if="reverseCandidates.length > 0" class="space-y-1.5" data-testid="reverse-candidate-section">
          <DreamDrawerSelect
            v-model="selectedReverseCandidateKey"
            :label="t('orders.transferReverseSourceLabel')"
            :options="reverseCandidateOptions"
            data-testid="reverse-candidate-select"
          />
          <p
            v-if="selectedReverseCandidate"
            class="rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-1.5 text-[11px] font-semibold text-indigo-900"
          >
            {{
              t('orders.transferReverseLockedHint', {
                count: selectedReverseCandidate.refundableCount,
              })
            }}
          </p>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <DreamDrawerSelect
            v-model="transferPriceTierValue"
            :label="t('orders.tierPointsLabel')"
            :placeholder="t('orders.selectTierPlaceholder')"
            :options="transferTierOptions"
            :disabled="isTransferLockedByCandidate"
            :error="transferFieldErrors.priceTierPoints"
          />
          <DreamFormInput
            v-model="transferForm.lessonCount"
            type="number"
            :max="selectedReverseCandidate?.refundableCount"
            :label="t('orders.transferLessonsLabel')"
          />
        </div>
        <div class="space-y-1.5" :class="isTransferLockedByCandidate ? 'opacity-60 pointer-events-none' : ''">
          <p class="px-0.5 text-[12px] font-bold text-slate-600">
            {{ t('orders.transferExtraPrepLabel') }}
          </p>
          <DreamFilterPills
            v-model="transferExtraPrepValue"
            :options="transferExtraPrepOptions"
            size="md"
          />
        </div>
        <DreamFormInput
          v-model="transferForm.remark"
          :label="t('orders.transferRemarkLabel')"
          :error="transferFieldErrors.remark"
        />
        <p
          v-if="isOffline"
          data-testid="transfer-offline-hint"
          class="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] font-semibold text-amber-900"
        >
          {{ t('orders.transferOfflineHint') }}
        </p>
      </div>

      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showTransferSheet = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-1"
            :loading="transferSaving"
            :disabled="isOffline"
            data-testid="submit-transfer-btn"
            @click="submitTransfer"
          >
            {{ t('orders.submitTransferBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <RenewalOrderEditSheet
      :order-id="renewalEditOrderId"
      :open="showRenewalEditSheet"
      :trial-order-max-lessons="trialOrderMaxLessons"
      @close="handleRenewalSheetClose"
      @saved="handleRenewalSaved"
    />
  </div>
</template>
