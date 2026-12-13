<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamFormInput,
  DreamFormTextarea,
  DreamModal,
  type DreamCardVariant,
} from '../../components/ui';
import RenewalOrderEditSheet from '../../components/orders/RenewalOrderEditSheet.vue';
import { parseApiFormError } from '../../utils/apiError';
import {
  addOrderProofs,
  cancelOrder,
  confirmOrderPayment,
  getOrderDetail,
  submitParentRenewalAction,
  type OrderDetailDto,
  type OrderSource,
  type OrderStatus,
  type TimeslotDto,
} from '../../api/orders';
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
import { listAdminMonitors, type MonitorProfileDto } from '../../api/staff';

const { t } = useI18n();
const route = useRoute();
const authStore = useAuthStore();

const orderId = computed(() => String(route.params.id ?? ''));
const isStaff = computed(() => authStore.hasAnyRole(['admin', 'monitor']));
const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const isParentOnly = computed(
  () =>
    authStore.hasAnyRole(['parent']) &&
    !authStore.hasAnyRole(['admin', 'monitor', 'teacher'])
);

const isOffline = ref(typeof navigator !== 'undefined' ? !navigator.onLine : false);
function syncOnlineStatus(): void {
  isOffline.value = typeof navigator !== 'undefined' ? !navigator.onLine : false;
}

const loading = ref(false);
const pageError = ref('');
const detail = ref<OrderDetailDto | null>(null);

const students = ref<Array<MonitorStudentDto | AdminStudentDto>>([]);
const classesList = ref<GroupClassDto[]>([]);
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

const monitorAccountNameMap = computed(() => {
  const map = new Map<string, string>();
  for (const m of monitors.value) {
    map.set(m.accountId, m.displayName);
  }
  return map;
});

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

onMounted(async () => {
  window.addEventListener('online', syncOnlineStatus);
  window.addEventListener('offline', syncOnlineStatus);
  await Promise.all([fetchDetail(), fetchReferenceData()]);
});

onUnmounted(() => {
  window.removeEventListener('online', syncOnlineStatus);
  window.removeEventListener('offline', syncOnlineStatus);
});

// Auto-renewal edit drawer entry
const showRenewalEditSheet = ref(false);
const renewalEditOrderId = ref<string | null>(null);

const isOrderHolder = computed(
  () =>
    detail.value?.order.holderAccountId === authStore.userInfo?.id
);

const canManageOrderBilling = computed(
  () => isAdmin.value || isOrderHolder.value
);

const canEditRenewalOrder = computed(() => {
  const order = detail.value?.order;
  return (
    Boolean(order) &&
    isStaff.value &&
    order?.source === 'AUTO_RENEWAL' &&
    order?.status === 'PENDING_CONFIRM'
  );
});

const renewalEditActionLabel = computed(() =>
  isAdmin.value || isOrderHolder.value
    ? t('orders.renewalEditBtn')
    : t('orders.renewalAdjustScheduleBtn')
);

const isCollaboratorRenewal = computed(
  () =>
    isStaff.value &&
    !isAdmin.value &&
    !isOrderHolder.value &&
    detail.value?.order.source === 'AUTO_RENEWAL' &&
    detail.value?.order.status === 'PENDING_CONFIRM'
);

function openRenewalEdit(): void {
  if (!detail.value) return;
  renewalEditOrderId.value = detail.value.order.id;
  showRenewalEditSheet.value = true;
}

function handleRenewalSheetClose(): void {
  showRenewalEditSheet.value = false;
}

async function handleRenewalSaved(): Promise<void> {
  showRenewalEditSheet.value = false;
  await fetchDetail();
}

// Parent renewal actions
const parentRenewalTagOptions = [
  { value: 'CHANGE_TIME', labelKey: 'orders.adjustTagChangeTime' },
  { value: 'CHANGE_TEACHER', labelKey: 'orders.adjustTagChangeTeacher' },
  { value: 'PAUSE_RENEWAL', labelKey: 'orders.adjustTagPauseRenewal' },
  { value: 'CHANGE_LESSON_COUNT', labelKey: 'orders.adjustTagChangeLessonCount' },
  { value: 'OTHER', labelKey: 'orders.adjustTagOther' },
] as const;

const canUseParentRenewalActions = computed(() => {
  const order = detail.value?.order;
  return (
    isParentOnly.value &&
    Boolean(order) &&
    order?.orderKind === 'ONE_ON_ONE' &&
    order?.source === 'AUTO_RENEWAL' &&
    order?.status === 'PENDING_CONFIRM'
  );
});

const showAdjustSheet = ref(false);
const adjustTags = ref<string[]>([]);
const adjustNote = ref('');
const adjustSaving = ref(false);
const adjustModalError = ref('');
const adjustFieldErrors = ref<Record<string, string>>({});

function openAdjustSheet(): void {
  adjustTags.value = [];
  adjustNote.value = '';
  adjustModalError.value = '';
  adjustFieldErrors.value = {};
  showAdjustSheet.value = true;
}

async function submitAdjustRequest(): Promise<void> {
  if (adjustTags.value.length === 0) {
    adjustModalError.value = t('orders.parentAdjustTagsRequired');
    return;
  }
  adjustSaving.value = true;
  adjustModalError.value = '';
  adjustFieldErrors.value = {};
  try {
    await submitParentRenewalAction(orderId.value, {
      action: 'REQUEST_ADJUST',
      tags: [...adjustTags.value],
      note: adjustNote.value.trim(),
    });
    showAdjustSheet.value = false;
    await fetchDetail();
  } catch (err) {
    const parsed = parseApiFormError(err);
    adjustModalError.value =
      parsed.code === 'ORDER_STATE_CHANGED'
        ? t('orders.renewalErrorStateChanged')
        : parsed.summary;
    adjustFieldErrors.value = parsed.fieldErrors;
  } finally {
    adjustSaving.value = false;
  }
}

const showDeclineModal = ref(false);
const declineSaving = ref(false);
const declineModalError = ref('');

function openDeclineModal(): void {
  declineModalError.value = '';
  showDeclineModal.value = true;
}

async function submitDeclineRenewal(): Promise<void> {
  declineSaving.value = true;
  declineModalError.value = '';
  try {
    await submitParentRenewalAction(orderId.value, {
      action: 'DECLINE_RENEWAL',
    });
    showDeclineModal.value = false;
    await fetchDetail();
  } catch (err) {
    const parsed = parseApiFormError(err);
    declineModalError.value =
      parsed.code === 'ORDER_STATE_CHANGED'
        ? t('orders.renewalErrorStateChanged')
        : parsed.summary;
  } finally {
    declineSaving.value = false;
  }
}

const summaryCardVariant = computed<DreamCardVariant>(() => {
  if (!detail.value) return 'neutral';
  const order = detail.value.order;
  if (order.status === 'CANCELLED') return 'archived';
  if (order.status === 'PAID') return 'neutral';
  if (order.overdueCancelAt || order.holdSkipReason || order.negotiationStatus === 'PENDING_MONITOR') {
    return 'rose';
  }
  return 'amber';
});

const subjectDisplayName = computed(() => {
  if (!detail.value) return '';
  const order = detail.value.order;
  if (order.orderKind === 'GROUP') {
    return (order.classId && classNameMap.value.get(order.classId)) || t('orders.kindGroup');
  }
  return (
    (order.studentProfileId && studentNameMap.value.get(order.studentProfileId)) ||
    t('orders.kindOneOnOne')
  );
});

const leaveQuotaDisplay = computed(() => {
  if (!detail.value) return '0';
  const raw = detail.value.order.totalLessons * 0.125;
  return Number.isInteger(raw) ? String(raw) : raw.toFixed(1);
});

function resolveHolderDisplay(holderAccountId: string): string {
  if (holderAccountId === authStore.userInfo?.id) {
    return t('orders.holderSelf');
  }
  const monitorName = monitorAccountNameMap.value.get(holderAccountId);
  if (monitorName) return monitorName;
  return t('orders.holderMonitor');
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

function orderStatusLabel(status: OrderStatus | string | null): string {
  if (!status) return t('orders.logStatusInit');
  if (status === 'PAID') return t('orders.statusPaid');
  if (status === 'CANCELLED') return t('orders.statusCancelled');
  if (status === 'PENDING_CONFIRM') return t('orders.statusPending');
  return status;
}

function sourceLabel(source: OrderSource): string {
  if (source === 'AUTO_RENEWAL') return t('orders.sourceAutoRenewal');
  if (source === 'QUICK_BOOKING') return t('orders.sourceQuickBooking');
  return t('orders.sourceManual');
}

function negotiationTagLabel(tag: string): string {
  const keyByTag: Record<string, string> = {
    CHANGE_TIME: 'orders.adjustTagChangeTime',
    CHANGE_TEACHER: 'orders.adjustTagChangeTeacher',
    PAUSE_RENEWAL: 'orders.adjustTagPauseRenewal',
    CHANGE_LESSON_COUNT: 'orders.adjustTagChangeLessonCount',
    OTHER: 'orders.adjustTagOther',
  };
  const key = keyByTag[tag];
  return key ? t(key) : tag;
}

function tsStatusLabel(status: TimeslotDto['status']): string {
  if (status === 'SCHEDULED') return t('orders.tsStatusScheduled');
  if (status === 'COMPLETED') return t('orders.tsStatusCompleted');
  if (status === 'CANCELLED') return t('orders.tsStatusCancelled');
  return t('orders.tsStatusUnscheduled');
}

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
const proofUploading = ref(false);
const proofUploadProgress = ref(0);
const proofModalError = ref('');
const proofFieldErrors = ref<Record<string, string>>({});
const uploadedProofKeys = ref<string[]>([]);
const showManualKeyInput = ref(false);
const proofKeyInput = ref('');
const proofFileInputRef = ref<HTMLInputElement | null>(null);

function openProofSheet(): void {
  proofModalError.value = '';
  proofFieldErrors.value = {};
  uploadedProofKeys.value = [];
  showManualKeyInput.value = false;
  proofKeyInput.value = '';
  showProofSheet.value = true;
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
    proofModalError.value = t('m5.proofMaxFiveError');
    return;
  }

  proofUploading.value = true;
  proofUploadProgress.value = 0;
  proofModalError.value = '';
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
    uploadedProofKeys.value.push(presigned.key);
  } catch (err) {
    proofModalError.value = parseApiFormError(err).summary;
  } finally {
    proofUploading.value = false;
  }
}

async function handleAddProof(): Promise<void> {
  proofSaving.value = true;
  proofModalError.value = '';
  proofFieldErrors.value = {};
  try {
    const manualKeys = proofKeyInput.value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const keys = [...uploadedProofKeys.value, ...manualKeys];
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
  <div class="min-h-screen bg-white pb-28">
    <div class="mx-auto max-w-2xl px-4 py-4 space-y-3">
      <div
        v-if="isOffline"
        class="rounded-xl border border-amber-300 bg-amber-50/80 px-3.5 py-2 text-[12px] font-semibold text-amber-900"
      >
        {{ t('orders.offlineBanner') }}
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

      <template v-else-if="detail">
        <!-- Summary Card -->
        <DreamCard :variant="summaryCardVariant" padding="p-4 space-y-3">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <h2 class="text-[16px] font-bold text-slate-900 truncate">
                  {{ subjectDisplayName }}
                </h2>
                <span class="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                  {{ detail.order.orderKind === 'GROUP' ? t('orders.kindGroupChip') : t('orders.kind1v1Chip') }}
                </span>
                <span class="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                  {{ sourceLabel(detail.order.source) }}
                </span>
              </div>
              <div class="mt-1 text-[22px] font-extrabold text-slate-900">
                {{ detail.order.receivedPoints }}
                <span class="text-[13px] font-semibold text-slate-600">
                  {{ t('orders.pointsUnit') }}
                </span>
                <span class="ml-2 text-[12px] font-semibold text-slate-600">
                  · {{ detail.order.totalLessons }} {{ t('orders.lessonsUnit') }}
                </span>
              </div>
            </div>
            <span
              :class="[
                'inline-flex items-center rounded-full border px-2.5 py-1 text-[12px] font-semibold shrink-0',
                detail.order.status === 'PAID'
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                  : detail.order.status === 'CANCELLED'
                    ? 'bg-slate-100 text-slate-600 border-slate-300'
                    : 'bg-amber-100 text-amber-900 border-amber-300',
              ]"
            >
              {{ orderStatusLabel(detail.order.status) }}
            </span>
          </div>

          <div class="grid grid-cols-2 gap-2.5 rounded-xl bg-white p-3 text-[12px]">
            <div>
              <div class="font-medium text-slate-600">{{ t('orders.orderIdLabel') }}</div>
              <div class="mt-0.5 font-semibold text-slate-900 break-all">{{ detail.order.id }}</div>
            </div>
            <div>
              <div class="font-medium text-slate-600">{{ t('orders.holderLabel') }}</div>
              <div class="mt-0.5 font-semibold text-slate-900">
                {{ resolveHolderDisplay(detail.order.holderAccountId) }}
              </div>
            </div>
            <div>
              <div class="font-medium text-slate-600">{{ t('orders.createdAtLabel') }}</div>
              <div class="mt-0.5 font-semibold text-slate-900">
                {{ formatDateTime(detail.order.createdAt) }}
              </div>
            </div>
            <div>
              <div class="font-medium text-slate-600">{{ t('orders.leaveQuotaLabel') }}</div>
              <div class="mt-0.5 font-semibold text-slate-900">
                {{ t('orders.leaveQuotaFormula', { quota: leaveQuotaDisplay }) }}
              </div>
            </div>
          </div>
        </DreamCard>

        <!-- Conditional: Parent Negotiation -->
        <DreamCard
          v-if="detail.order.negotiationStatus"
          :variant="detail.order.negotiationStatus === 'PENDING_MONITOR' ? 'amber' : 'neutral'"
          padding="p-4 space-y-2"
        >
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-[14px] font-bold text-slate-900">
              {{ t('orders.negotiationSectionTitle') }}
            </h3>
            <span class="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-800 border border-slate-200">
              {{
                detail.order.negotiationStatus === 'PENDING_MONITOR'
                  ? t('orders.negotiationPending')
                  : t('orders.negotiationHandled')
              }}
            </span>
          </div>
          <div v-if="detail.order.negotiationTags?.length" class="flex flex-wrap gap-1.5">
            <span
              v-for="tag in detail.order.negotiationTags"
              :key="tag"
              class="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 border border-slate-200"
            >
              {{ negotiationTagLabel(tag) }}
            </span>
          </div>
          <p v-if="detail.order.negotiationNote" class="text-[12px] text-slate-700">
            {{ detail.order.negotiationNote }}
          </p>
        </DreamCard>

        <!-- Conditional: Dissolved Class / Business Remark -->
        <DreamCard
          v-if="detail.order.linkedDissolvedClassId || detail.order.businessRemark"
          variant="neutral"
          padding="p-4 space-y-1.5"
        >
          <h3 class="text-[14px] font-bold text-slate-900">
            {{ t('orders.dissolvedClassSectionTitle') }}
          </h3>
          <p v-if="detail.order.linkedDissolvedClassId" class="text-[12px] font-semibold text-slate-700">
            {{ classNameMap.get(detail.order.linkedDissolvedClassId) || t('orders.dissolvedClassFallback') }}
          </p>
          <p v-if="detail.order.businessRemark" class="text-[12px] text-slate-700">
            {{ detail.order.businessRemark }}
          </p>
        </DreamCard>

        <!-- Conditional: Renewal & HOLD -->
        <DreamCard
          v-if="detail.order.source === 'AUTO_RENEWAL'"
          variant="neutral"
          padding="p-4 space-y-2"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 flex-wrap">
              <h3 class="text-[14px] font-bold text-slate-900">
                {{ t('orders.renewalSectionTitle') }}
              </h3>
              <span
                v-if="isCollaboratorRenewal"
                class="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700"
              >
                {{ t('orders.renewalCollaboratorBadge') }}
              </span>
            </div>
            <DreamButton
              v-if="canEditRenewalOrder"
              variant="compact-pill"
              tone="indigo"
              :disabled="isOffline"
              @click="openRenewalEdit"
            >
              {{ renewalEditActionLabel }}
            </DreamButton>
          </div>
          <div class="grid grid-cols-2 gap-2 text-[12px]">
            <div v-if="detail.order.renewalCycleStart">
              <span class="text-slate-600">{{ t('orders.renewalCycleLabel') }}:</span>
              <span class="ml-1 font-semibold text-slate-900">{{ detail.order.renewalCycleStart }}</span>
            </div>
            <div v-if="detail.order.overdueCancelAt">
              <span class="text-slate-600">{{ t('orders.overdueCancelLabel') }}:</span>
              <span class="ml-1 font-semibold text-rose-700">
                {{ formatDateTime(detail.order.overdueCancelAt) }}
              </span>
            </div>
          </div>
          <p v-if="detail.order.holdSkipReason" class="text-[12px] font-medium text-amber-900 bg-amber-50 rounded-xl px-3 py-2">
            {{ t('orders.holdSkipReasonLabel') }}: {{ detail.order.holdSkipReason }}
          </p>
        </DreamCard>

        <!-- Parent renewal actions: 1v1 auto-renewal pending confirmation only -->
        <DreamCard
          v-if="canUseParentRenewalActions"
          variant="indigo-info"
          padding="p-4 space-y-2.5"
        >
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-[14px] font-bold text-slate-900">
              {{ t('orders.parentActionsTitle') }}
            </h3>
            <span
              v-if="detail.order.negotiationStatus === 'PENDING_MONITOR'"
              class="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900"
            >
              {{ t('orders.negotiationPending') }}
            </span>
          </div>
          <p class="text-[12px] font-medium leading-relaxed text-slate-700">
            {{ t('orders.parentActionsHint') }}
          </p>
          <div class="grid grid-cols-2 gap-2">
            <DreamButton
              variant="secondary"
              :disabled="isOffline"
              @click="openAdjustSheet"
            >
              {{ t('orders.parentAdjustBtn') }}
            </DreamButton>
            <DreamButton
              variant="secondary"
              :disabled="isOffline"
              @click="openProofSheet"
            >
              {{ t('orders.uploadProofBtn') }}
            </DreamButton>
            <DreamButton
              variant="danger"
              class="col-span-2"
              :disabled="isOffline"
              @click="openDeclineModal"
            >
              {{ t('orders.parentDeclineBtn') }}
            </DreamButton>
          </div>
        </DreamCard>

        <!-- Points & Lessons Breakdown -->
        <DreamCard variant="neutral" padding="p-4 space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-[14px] font-bold text-slate-900">
              {{ t('orders.itemsSectionTitle') }}
            </h3>
            <span v-if="detail.order.expectedPoints !== null" class="text-[12px] font-semibold text-slate-600">
              {{ t('orders.expectedLabel') }}: {{ detail.order.expectedPoints }} {{ t('orders.pointsUnit') }}
            </span>
          </div>

          <div v-if="detail.items.length > 0" class="space-y-1.5">
            <div
              v-for="item in detail.items"
              :key="item.id"
              class="flex items-center justify-between rounded-xl bg-white px-3 py-2 text-[12px]"
            >
              <span class="font-semibold text-slate-800">
                {{ item.priceTierPoints }} {{ t('orders.pointsUnit') }} × {{ item.lessonCount }} {{ t('orders.lessonsUnit') }}
              </span>
              <span class="font-bold text-slate-900">
                {{ item.allocatedPoints }} {{ t('orders.pointsUnit') }}
              </span>
            </div>
          </div>

          <div
            v-if="detail.order.hasExtraPrepFee"
            class="rounded-xl bg-indigo-50/70 px-3 py-2 text-[12px] font-semibold text-indigo-800"
          >
            {{ t('orders.prepFeeTag') }}
          </div>
          <div
            v-if="detail.order.forceSubmitReason"
            class="rounded-xl bg-amber-50/80 px-3 py-2 text-[12px] font-medium text-amber-900"
          >
            {{ t('orders.forceReasonLabel') }}: {{ detail.order.forceSubmitReason }}
          </div>
        </DreamCard>

        <!-- Conditional: Asset Reconciliation -->
        <DreamCard
          v-if="detail.deductionSlices.length > 0"
          variant="neutral"
          padding="p-4 space-y-2"
        >
          <h3 class="text-[14px] font-bold text-slate-900">
            {{ t('orders.reconciliationSectionTitle') }}
          </h3>
          <div class="space-y-1.5">
            <div
              v-for="slice in detail.deductionSlices"
              :key="slice.id"
              class="flex items-center justify-between rounded-xl bg-white px-3 py-2 text-[12px]"
            >
              <span class="font-semibold text-slate-800">
                {{ t('orders.reconciliationItemLabel') }} · {{ resolveHolderDisplay(slice.holderAccountId) }}
              </span>
              <span class="font-bold text-rose-700">
                -{{ slice.lessonCount }} {{ t('orders.lessonsUnit') }} / -{{ slice.points }} {{ t('orders.pointsUnit') }}
              </span>
            </div>
          </div>
        </DreamCard>

        <!-- TS Ledger -->
        <DreamCard variant="neutral" padding="p-4 space-y-2.5">
          <h3 class="text-[14px] font-bold text-slate-900">
            {{ t('orders.ledgerSectionTitle') }} ({{ detail.timeslots.length }})
          </h3>
          <div v-if="detail.timeslots.length === 0" class="text-[12px] font-medium text-slate-600">
            {{ t('orders.empty') }}
          </div>
          <div v-else class="space-y-1.5">
            <div
              v-for="(ts, idx) in detail.timeslots"
              :key="ts.id"
              class="flex items-center justify-between rounded-xl bg-white px-3 py-2 text-[12px]"
            >
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="font-semibold text-slate-900">#{{ idx + 1 }}</span>
                  <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                    {{ tsStatusLabel(ts.status) }}
                  </span>
                </div>
                <div class="mt-0.5 text-[12px] font-medium text-slate-600">
                  <span v-if="ts.priceTierPoints !== null">
                    {{ ts.priceTierPoints }} {{ t('orders.pointsUnit') }}
                  </span>
                  <span v-if="ts.extraPrepFeePoints > 0" class="ml-1.5 text-indigo-700 font-semibold">
                    {{ t('orders.tsPrepFeeBadge', { points: ts.extraPrepFeePoints }) }}
                  </span>
                </div>
              </div>
              <span class="font-bold text-slate-900 shrink-0">
                {{ ts.totalPoints }} {{ t('orders.pointsUnit') }}
              </span>
            </div>
          </div>
        </DreamCard>

        <!-- Proofs -->
        <DreamCard variant="neutral" padding="p-4 space-y-2.5">
          <div class="flex items-center justify-between">
            <h3 class="text-[14px] font-bold text-slate-900">
              {{ t('orders.proofsSectionTitle') }} ({{ detail.proofs.length }})
            </h3>
            <DreamButton
              v-if="
                detail.order.status !== 'CANCELLED' &&
                canManageOrderBilling &&
                !canUseParentRenewalActions
              "
              variant="secondary"
              size="sm"
              :disabled="isOffline"
              @click="openProofSheet"
            >
              {{ t('orders.uploadProofBtn') }}
            </DreamButton>
          </div>
          <div v-if="detail.proofs.length === 0" class="text-[12px] font-medium text-slate-600">
            {{ t('orders.proofMissing') }}
          </div>
          <ul v-else class="space-y-1.5 text-[12px] text-slate-700">
            <li
              v-for="p in detail.proofs"
              :key="p.id"
              class="rounded-xl bg-white px-3 py-2 break-all font-medium"
            >
              {{ p.objectKey }}
            </li>
          </ul>
        </DreamCard>

        <!-- State Timeline -->
        <DreamCard variant="neutral" padding="p-4 space-y-2.5">
          <h3 class="text-[14px] font-bold text-slate-900">
            {{ t('orders.logsSectionTitle') }}
          </h3>
          <div class="space-y-2">
            <div
              v-for="log in detail.stateLogs"
              :key="log.id"
              class="rounded-xl bg-white px-3 py-2 text-[12px]"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="font-semibold text-slate-900">
                  {{ orderStatusLabel(log.fromStatus) }} → {{ orderStatusLabel(log.toStatus) }}
                </span>
                <span class="text-[12px] font-medium text-slate-600">
                  {{ formatDateTime(log.createdAt) }}
                </span>
              </div>
              <div v-if="log.reason" class="text-slate-700 mt-0.5">{{ log.reason }}</div>
            </div>
          </div>
        </DreamCard>
      </template>
    </div>

    <!-- Sticky Footer Actions -->
    <div
      v-if="detail && isStaff && detail.order.status === 'PENDING_CONFIRM' && canManageOrderBilling"
      class="fixed bottom-0 inset-x-0 border-t border-slate-200/80 bg-white/95 px-4 py-3"
    >
      <div class="mx-auto max-w-2xl flex gap-2">
        <DreamButton variant="danger" class="flex-1" :disabled="isOffline" @click="openVoidModal">
          {{ t('orders.voidOrderBtn') }}
        </DreamButton>
        <DreamButton variant="primary" class="flex-1" :disabled="isOffline" @click="openConfirmModal">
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
      <div class="space-y-2.5">
        <div
          v-if="detail"
          class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] font-semibold text-slate-800"
        >
          {{ subjectDisplayName }} ·
          {{
            t('orders.confirmOrderSummary', {
              received: detail.order.receivedPoints,
              lessons: detail.order.totalLessons,
            })
          }}
        </div>
        <p class="text-[13px] text-slate-700">{{ t('orders.confirmPaymentDesc') }}</p>
        <p class="rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-[12px] font-medium text-indigo-900">
          {{ t('orders.confirmRemainderNotice') }}
        </p>
      </div>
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
      <div class="space-y-3">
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
          <span v-if="uploadedProofKeys.length > 0" class="text-[12px] font-semibold text-emerald-700">
            {{ t('orders.uploadedProofCount', { count: uploadedProofKeys.length }) }}
          </span>
        </div>

        <button
          v-if="isStaff"
          type="button"
          class="text-[12px] font-semibold text-indigo-600 hover:underline"
          @click="showManualKeyInput = !showManualKeyInput"
        >
          {{ t('orders.showManualKeyToggle') }}
        </button>

        <DreamFormInput
          v-if="isStaff && showManualKeyInput"
          v-model="proofKeyInput"
          :label="t('orders.proofKeyLabel')"
          placeholder="private/dream/orders/proofs/..."
          :error="proofFieldErrors.proofKeys"
        />
      </div>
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

    <!-- Parent: Request Adjustment BottomSheet -->
    <DreamBottomSheet
      v-model:visible="showAdjustSheet"
      :title="t('orders.parentAdjustTitle')"
      :subtitle="t('orders.parentAdjustSubtitle')"
      :error-message="adjustModalError"
    >
      <div class="space-y-3">
        <div>
          <div class="mb-1.5 px-0.5 text-[13px] font-bold text-slate-700">
            {{ t('orders.parentAdjustTagsLabel') }}
          </div>
          <div class="grid grid-cols-2 gap-2">
            <label
              v-for="tag in parentRenewalTagOptions"
              :key="tag.value"
              :class="[
                'relative flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-2 text-center text-[13px] font-semibold transition',
                adjustTags.includes(tag.value)
                  ? 'border-indigo-500 bg-indigo-50/60 text-indigo-950 ring-1 ring-indigo-500'
                  : 'border-slate-200 bg-slate-50/60 text-slate-700 hover:bg-slate-100',
              ]"
            >
              <input
                v-model="adjustTags"
                type="checkbox"
                :value="tag.value"
                class="sr-only"
              />
              <span>{{ t(tag.labelKey) }}</span>
              <span
                v-if="adjustTags.includes(tag.value)"
                aria-hidden="true"
                class="text-indigo-600"
              >
                ✓
              </span>
            </label>
          </div>
        </div>

        <DreamFormTextarea
          v-model="adjustNote"
          :label="t('orders.parentAdjustNoteLabel')"
          :placeholder="t('orders.parentAdjustNotePlaceholder')"
          :maxlength="200"
          :rows="3"
          :error="adjustFieldErrors.note"
        />

        <p class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-medium leading-relaxed text-amber-900">
          {{ t('orders.parentAdjustNotice') }}
        </p>
      </div>
      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showAdjustSheet = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-[2]"
            :loading="adjustSaving"
            @click="submitAdjustRequest"
          >
            {{ t('orders.parentAdjustSubmitBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Parent: Decline Renewal Modal -->
    <DreamModal
      v-model:visible="showDeclineModal"
      :title="t('orders.parentDeclineTitle')"
      :error-message="declineModalError"
    >
      <p class="text-[13px] leading-relaxed text-slate-700">
        {{ t('orders.parentDeclineDesc') }}
      </p>
      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showDeclineModal = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="danger"
            class="flex-1"
            :loading="declineSaving"
            @click="submitDeclineRenewal"
          >
            {{ t('orders.parentDeclineConfirmBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- Staff: Auto-renewal Edit Drawer -->
    <RenewalOrderEditSheet
      :order-id="renewalEditOrderId"
      :open="showRenewalEditSheet"
      @close="handleRenewalSheetClose"
      @saved="handleRenewalSaved"
    />
  </div>
</template>
