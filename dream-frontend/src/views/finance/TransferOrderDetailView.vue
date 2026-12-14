<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon, Toast } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamFilterPills,
  DreamFormInput,
  DreamModal,
  type DreamCardVariant,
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
  type TransferOrderStatus,
} from '../../api/finance';
import {
  getPresignedUploadUrl,
  getPrivateReadUrl,
  uploadFileToPresignedUrl,
  type AllowedFileContentType,
} from '../../api/file';
import { MAX_PROOF_FILES, prepareProofUploadFile } from '../../utils/proofUpload';
import { isImageProofKey, proofFileName } from '../../utils/transferOrder';
import { listAdminMonitors, getPublicTeachers, type MonitorProfileDto, type PublicTeacherCardDto } from '../../api/staff';
import { listAdminStudents, listMonitorStudents, type MonitorStudentDto } from '../../api/students';
import { listClasses, type GroupClassDto } from '../../api/classesCourseware';

const { t } = useI18n();
const route = useRoute();
const authStore = useAuthStore();

const orderId = computed(() => String(route.params.id ?? ''));
const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const isPermanentSuperAdmin = computed(() => Boolean(authStore.isPermanentPrimary));

const loading = ref(false);
const pageError = ref('');
const detail = ref<TransferOrderDetailDto | null>(null);
const groupView = ref<string>('STUDENT');

// Lookup maps for human-readable group headers & holder names
const monitors = ref<MonitorProfileDto[]>([]);
const teachers = ref<PublicTeacherCardDto[]>([]);
const students = ref<MonitorStudentDto[]>([]);
const classes = ref<GroupClassDto[]>([]);

const studentNameMap = computed(() => new Map(students.value.map((s) => [s.id, s.nickname])));
const classNameMap = computed(() => new Map(classes.value.map((c) => [c.id, c.name])));
const teacherNameMap = computed(() => new Map(teachers.value.map((tch) => [tch.id, tch.displayName])));
const monitorAccountNameMap = computed(() => {
  const map = new Map<string, string>();
  for (const m of monitors.value) {
    if (m.accountId) map.set(m.accountId, m.displayName);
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

function slotKindLabel(slotKind: 'ONE_ON_ONE' | 'GROUP'): string {
  return slotKind === 'GROUP' ? t('m5.slotKindGroup') : t('m5.slotKind1v1');
}

const summaryCardVariant = computed<DreamCardVariant>(() => {
  const order = detail.value?.order;
  if (!order) return 'neutral';
  if (order.status === 'VOIDED') return 'archived';
  if (order.rejectReason) return 'rose';
  if (order.status === 'DRAFT_PENDING_PAY' || order.status === 'PENDING_CONFIRM') return 'amber';
  return 'neutral';
});

const groupViewOptions = computed<DreamFilterOption[]>(() => [
  { value: 'STUDENT', label: t('m5.groupByStudent') },
  { value: 'TEACHER', label: t('m5.groupByTeacher') },
]);

interface TransferItemGroup {
  key: string;
  label: string;
  totalPoints: number;
  items: TransferOrderItemDto[];
  teacherPriceTierPoints: number | null;
}

function resolveTeacherName(item: TransferOrderItemDto): string {
  if (!item.teacherId) return t('m5.teacherFallback');
  return teacherNameMap.value.get(item.teacherId) || t('m5.teacherFallback');
}

const groupedItems = computed<TransferItemGroup[]>(() => {
  const items = detail.value?.items ?? [];
  const map = new Map<string, TransferItemGroup>();
  for (const item of items) {
    let key = 'UNASSIGNED';
    let label = t('m5.unassignedFallback');
    if (groupView.value === 'STUDENT') {
      if (item.studentProfileId) {
        key = `stu:${item.studentProfileId}`;
        label =
          item.studentCanonicalName ||
          studentNameMap.value.get(item.studentProfileId) ||
          t('m5.studentFallback');
      } else if (item.classId) {
        key = `cls:${item.classId}`;
        label =
          item.className ||
          classNameMap.value.get(item.classId) ||
          t('m5.groupClassFallback');
      }
    } else if (item.teacherId) {
      key = `tch:${item.teacherId}`;
      label = teacherNameMap.value.get(item.teacherId) || t('m5.teacherFallback');
    }
    const existing = map.get(key) ?? {
      key,
      label,
      totalPoints: 0,
      items: [],
      teacherPriceTierPoints: null,
    };
    existing.totalPoints += item.pointsSnapshot;
    existing.items.push(item);
    if (
      groupView.value === 'TEACHER' &&
      existing.teacherPriceTierPoints === null &&
      item.teacherPriceTierPoints !== null
    ) {
      existing.teacherPriceTierPoints = item.teacherPriceTierPoints;
    }
    map.set(key, existing);
  }
  return Array.from(map.values());
});

function formatArchiveTime(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (num: number): string => String(num).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

// Private proof preview: presigned read URLs keyed by object key. Failures stay non-fatal.
const proofReadUrls = ref<Record<string, string>>({});
const proofPreviewKey = ref<string | null>(null);
const proofPreviewUrl = computed(() =>
  proofPreviewKey.value ? proofReadUrls.value[proofPreviewKey.value] ?? '' : ''
);
const proofPreviewModalVisible = computed({
  get: () => proofPreviewKey.value !== null,
  set: (visible: boolean) => {
    if (!visible) proofPreviewKey.value = null;
  },
});

async function loadProofReadUrls(keys: string[]): Promise<void> {
  const resolved: Record<string, string> = {};
  await Promise.all(
    keys.map(async (key) => {
      try {
        const result = await getPrivateReadUrl({
          key,
          resourceType: 'transfer_order',
          resourceId: orderId.value,
        });
        if (result?.readUrl) resolved[key] = result.readUrl;
      } catch {
        // Keep the item visible with a neutral placeholder when the signature fails.
      }
    })
  );
  proofReadUrls.value = resolved;
}

function openProofPreview(key: string): void {
  if (!proofReadUrls.value[key]) return;
  proofPreviewKey.value = key;
}

async function fetchDetail(): Promise<void> {
  if (!orderId.value) return;
  loading.value = true;
  pageError.value = '';
  try {
    const [res, monitorList, teacherList, studentList, classList] = await Promise.all([
      getTransferOrderDetail(orderId.value),
      isAdmin.value ? listAdminMonitors().catch(() => []) : Promise.resolve([]),
      getPublicTeachers().catch(() => []),
      (isAdmin.value ? listAdminStudents() : listMonitorStudents()).catch(() => []),
      listClasses().catch(() => []),
    ]);
    detail.value = res;
    monitors.value = monitorList;
    teachers.value = teacherList;
    students.value = studentList;
    classes.value = classList;
    await loadProofReadUrls(res.order.proofFileKeys);
  } catch (err) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
  }
}

onMounted(fetchDetail);

async function copyOrderNo(): Promise<void> {
  const orderNo = detail.value?.order.orderNo;
  if (!orderNo) return;
  try {
    await navigator.clipboard?.writeText(orderNo);
    Toast({ message: t('m5.orderNoCopied') });
  } catch {
    Toast({ message: orderNo });
  }
}

// Submit Proof Sheet (Presigned upload via api/file.ts)
const showProofSheet = ref(false);
const proofSaving = ref(false);
const proofUploading = ref(false);
const proofUploadProgress = ref(0);
const proofModalError = ref('');
const uploadedProofKeys = ref<string[]>([]);
const proxyNoteInput = ref('');
const proofFileInputRef = ref<HTMLInputElement | null>(null);

function openProofSheet(): void {
  proofModalError.value = '';
  uploadedProofKeys.value = [];
  proxyNoteInput.value = '';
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
      bizType: 'transfer_proof',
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

function removeUploadedProof(idx: number): void {
  uploadedProofKeys.value.splice(idx, 1);
}

async function handleSubmitProof(): Promise<void> {
  proofSaving.value = true;
  proofModalError.value = '';
  try {
    await submitTransferProof(orderId.value, {
      proofFileKeys: uploadedProofKeys.value.length > 0 ? uploadedProofKeys.value : undefined,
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

// Approve Confirmation Modal (Permanent Master Admin Only)
const showApproveModal = ref(false);
const approveModalError = ref('');
const actionSaving = ref(false);

function openApproveModal(): void {
  approveModalError.value = '';
  showApproveModal.value = true;
}

async function handleApprove(): Promise<void> {
  actionSaving.value = true;
  approveModalError.value = '';
  try {
    await approveTransferOrder(orderId.value);
    showApproveModal.value = false;
    Toast({ message: t('m5.approveSuccessToast') });
    await fetchDetail();
  } catch (err) {
    approveModalError.value = parseApiFormError(err).summary;
  } finally {
    actionSaving.value = false;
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

// Direct Reconcile Confirmation Modal (Permanent Master Admin Only)
const showDirectReconcileModal = ref(false);

function openDirectReconcileModal(): void {
  showDirectReconcileModal.value = true;
}

async function handleDirectReconcile(): Promise<void> {
  actionSaving.value = true;
  pageError.value = '';
  try {
    await directReconcileTransferOrder(orderId.value);
    showDirectReconcileModal.value = false;
    await fetchDetail();
  } catch (err) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    actionSaving.value = false;
  }
}
</script>

<template>
  <div class="min-h-screen bg-white pb-28">
    <div class="mx-auto max-w-3xl px-4 py-4 space-y-4">
      <div
        v-if="pageError"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-700"
      >
        {{ pageError }}
      </div>

      <div v-if="loading" class="py-12 text-center text-[13px] text-slate-600">
        {{ t('common.loading') }}
      </div>

      <template v-else-if="detail">
        <!-- Summary Card -->
        <DreamCard :variant="summaryCardVariant">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="flex items-center gap-1.5">
                <span class="font-mono text-[15px] font-bold text-slate-900">
                  {{ detail.order.orderNo }}
                </span>
                <button
                  type="button"
                  data-testid="copy-order-no-btn"
                  :aria-label="t('m5.copyOrderNo')"
                  class="grid h-6 w-6 shrink-0 place-items-center rounded border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100"
                  @click="copyOrderNo"
                >
                  <t-icon name="file-copy" size="14px" />
                </button>
              </div>
              <p class="mt-0.5 text-[12px] font-medium text-slate-600">
                {{ resolveHolderName(detail.order.holderAccountId) }}
                <template v-if="detail.order.weekStartDate">
                  · {{ detail.order.weekStartDate }} ~ {{ detail.order.weekEndDate }}
                </template>
              </p>
            </div>
            <span
              :class="[
                'shrink-0 rounded-full border px-2.5 py-1 text-[12px] font-bold',
                detail.order.status === 'PENDING_CONFIRM' ||
                detail.order.status === 'DRAFT_PENDING_PAY'
                  ? 'border-amber-300 bg-amber-100 text-amber-900'
                  : 'border-slate-200 bg-white text-slate-800',
              ]"
            >
              {{ statusBadgeLabel(detail.order.status) }}
            </span>
          </div>

          <div
            v-if="detail.order.rejectReason"
            class="mt-3 rounded-xl border border-rose-200 bg-white px-3 py-2 text-[12px] font-medium text-rose-700"
          >
            {{ t('m5.rejectReasonAlert', { reason: detail.order.rejectReason }) }}
          </div>

          <div class="mt-3 grid grid-cols-3 gap-3 border-t border-slate-200/70 pt-3">
            <div>
              <div class="text-[12px] font-semibold text-slate-600">
                {{ t('m5.cashDuePointsLabel') }}
              </div>
              <div class="text-[18px] font-bold tabular-nums text-slate-900">
                {{ t('m5.pointsUnit', { points: detail.order.cashDuePoints }) }}
              </div>
            </div>
            <div>
              <div class="text-[12px] font-semibold text-slate-600">
                {{ t('m5.prePooledPointsLabel') }}
              </div>
              <div class="text-[16px] font-semibold tabular-nums text-slate-700">
                {{ t('m5.pointsUnit', { points: detail.order.prePooledPoints }) }}
              </div>
            </div>
            <div class="text-right">
              <div class="text-[12px] font-semibold text-slate-600">
                {{ t('m5.totalPointsLabel') }}
              </div>
              <div class="text-[16px] font-semibold tabular-nums text-slate-700">
                {{ t('m5.pointsUnit', { points: detail.order.totalPoints }) }}
              </div>
            </div>
          </div>
        </DreamCard>

        <!-- Proof Receipts (private presigned preview) -->
        <DreamCard v-if="detail.order.proofFileKeys.length > 0" variant="neutral">
          <h3 class="text-[13px] font-bold text-slate-900">{{ t('m5.proofListTitle') }}</h3>
          <ul class="mt-2 space-y-1.5">
            <li
              v-for="(key, idx) in detail.order.proofFileKeys"
              :key="key"
              class="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12px]"
            >
              <button
                v-if="isImageProofKey(key)"
                type="button"
                class="shrink-0 overflow-hidden rounded-lg border border-slate-200"
                :disabled="!proofReadUrls[key]"
                :aria-label="t('m5.proofPreviewTitle')"
                @click="openProofPreview(key)"
              >
                <img
                  v-if="proofReadUrls[key]"
                  :src="proofReadUrls[key]"
                  :alt="proofFileName(key)"
                  class="h-14 w-14 object-cover"
                />
                <span
                  v-else
                  class="grid h-14 w-14 place-items-center bg-slate-50 px-1 text-center text-[11px] font-medium text-slate-600"
                >
                  {{ t('m5.proofPreviewUnavailable') }}
                </span>
              </button>
              <span
                v-else
                class="grid h-14 w-14 shrink-0 place-items-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600"
              >
                <t-icon name="file-pdf" size="22px" />
              </span>

              <div class="min-w-0 flex-1">
                <div class="font-medium text-slate-800">
                  {{ t('m5.proofItemLabel', { index: idx + 1 }) }}
                </div>
                <div class="truncate text-slate-600">{{ proofFileName(key) }}</div>
              </div>

              <template v-if="!isImageProofKey(key)">
                <a
                  v-if="proofReadUrls[key]"
                  :href="proofReadUrls[key]"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[12px] font-semibold text-indigo-700"
                >
                  {{ t('m5.openPdf') }}
                </a>
                <span v-else class="shrink-0 text-[11px] font-medium text-slate-600">
                  {{ t('m5.proofPreviewUnavailable') }}
                </span>
              </template>
            </li>
          </ul>
        </DreamCard>

        <!-- Archive Info (approved / voided) -->
        <DreamCard
          v-if="
            detail.order.status === 'COMPLETED_DEPOSITED' || detail.order.status === 'VOIDED'
          "
          variant="archived"
        >
          <h3 class="text-[13px] font-bold text-slate-900">{{ t('m5.archiveInfoTitle') }}</h3>
          <div
            v-if="detail.order.status === 'COMPLETED_DEPOSITED'"
            class="mt-2 space-y-1 text-[12px] text-slate-700"
          >
            <div class="flex items-center justify-between gap-3">
              <span class="font-medium text-slate-600">{{ t('m5.approvedByLabel') }}</span>
              <span class="font-semibold text-slate-900">
                {{ detail.approvedByName || detail.order.approvedBy || t('m5.unknownAdmin') }}
              </span>
            </div>
            <div class="flex items-center justify-between gap-3">
              <span class="font-medium text-slate-600">{{ t('m5.approvedAtLabel') }}</span>
              <span class="font-semibold tabular-nums text-slate-900">
                {{ formatArchiveTime(detail.order.approvedAt) || t('m5.unknownAdmin') }}
              </span>
            </div>
          </div>
          <p v-else class="mt-2 text-[12px] font-medium text-rose-700">
            {{ t('m5.voidReasonArchive', { reason: detail.order.voidReason || '-' }) }}
          </p>
        </DreamCard>

        <!-- Corporate Collection Account -->
        <DreamCard v-if="detail.corporateBankInfo" variant="neutral">
          <h3 class="text-[13px] font-bold text-slate-900">{{ t('m5.corporateBankTitle') }}</h3>
          <dl class="mt-2 space-y-1 text-[12px]">
            <div class="flex items-start justify-between gap-3">
              <dt class="font-medium text-slate-600">{{ t('m5.corporateBankAccountName') }}</dt>
              <dd class="text-right font-semibold text-slate-900">
                {{ detail.corporateBankInfo.accountName }}
              </dd>
            </div>
            <div class="flex items-start justify-between gap-3">
              <dt class="font-medium text-slate-600">{{ t('m5.corporateBankBankName') }}</dt>
              <dd class="text-right font-semibold text-slate-900">
                {{ detail.corporateBankInfo.bankName }}
              </dd>
            </div>
            <div class="flex items-start justify-between gap-3">
              <dt class="font-medium text-slate-600">
                {{ t('m5.corporateBankAccountNumber') }}
              </dt>
              <dd class="text-right font-semibold tabular-nums text-slate-900">
                {{ detail.corporateBankInfo.accountNumber }}
              </dd>
            </div>
            <div
              v-if="detail.corporateBankInfo.remark"
              class="flex items-start justify-between gap-3"
            >
              <dt class="font-medium text-slate-600">{{ t('m5.corporateBankRemark') }}</dt>
              <dd class="text-right font-medium text-slate-700">
                {{ detail.corporateBankInfo.remark }}
              </dd>
            </div>
          </dl>
        </DreamCard>

        <!-- Dual-View Ledger (Collapsible Groups) -->
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-[14px] font-bold text-slate-900">{{ t('m5.itemsListTitle') }}</h3>
            <DreamFilterPills v-model="groupView" :options="groupViewOptions" size="sm" />
          </div>

          <DreamCard v-for="group in groupedItems" :key="group.key" variant="neutral">
            <details open>
              <summary class="flex cursor-pointer list-none items-center justify-between gap-2">
                <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span class="truncate text-[13px] font-bold text-slate-900">
                    {{ group.label }}
                  </span>
                  <span
                    v-if="groupView === 'TEACHER' && group.teacherPriceTierPoints !== null"
                    class="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[12px] font-semibold text-indigo-700"
                  >
                    {{ t('m5.teacherPriceTierLabel', { points: group.teacherPriceTierPoints }) }}
                  </span>
                  <span
                    class="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[12px] font-semibold text-slate-600"
                  >
                    {{ t('m5.slotCountUnit', { count: group.items.length }) }}
                  </span>
                </div>
                <span class="shrink-0 text-[13px] font-bold tabular-nums text-indigo-700">
                  {{ t('m5.pointsUnit', { points: group.totalPoints }) }}
                </span>
              </summary>
              <p
                v-if="groupView === 'STUDENT' && group.items[0].payingParentName"
                class="mt-1.5 text-[12px] font-medium text-slate-600"
              >
                {{ t('m5.payingParentLabel', { name: group.items[0].payingParentName }) }}
              </p>
              <div class="mt-2.5 divide-y divide-slate-200/70 border-t border-slate-200/70 pt-1">
                <div
                  v-for="item in group.items"
                  :key="item.id"
                  class="flex items-start justify-between gap-3 py-2 text-[12px]"
                >
                  <div class="min-w-0">
                    <div class="font-medium text-slate-800">
                      {{ item.lessonDate || t('m5.unscheduledLabel') }} ·
                      {{ slotKindLabel(item.slotKind) }}
                    </div>
                    <div
                      v-if="groupView === 'STUDENT'"
                      class="text-[12px] text-slate-600"
                    >
                      {{ t('m5.currentTeacherLabel', { name: resolveTeacherName(item) }) }}
                    </div>
                    <div
                      v-if="item.actualStudentCanonicalName !== item.studentCanonicalName"
                      class="mt-0.5 text-[12px] font-medium text-amber-800"
                    >
                      {{
                        t('m5.studentOriginalActualNote', {
                          original: item.studentCanonicalName,
                          actual: item.actualStudentCanonicalName,
                        })
                      }}
                    </div>
                    <div class="mt-1 flex flex-wrap items-center gap-1">
                      <span
                        v-if="item.className"
                        class="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700"
                      >
                        {{ item.className }}
                      </span>
                      <span
                        v-if="item.classDissolved"
                        class="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700"
                      >
                        {{ t('m5.classDissolvedBadge') }}
                      </span>
                      <span
                        v-if="item.isSubstitute"
                        class="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700"
                      >
                        {{ t('m5.substituteBadge') }}
                      </span>
                      <span
                        v-if="item.isSubstitute && item.originalTeacherName"
                        class="text-[11px] font-medium text-slate-600"
                      >
                        {{ t('m5.originalTeacherLabel', { name: item.originalTeacherName }) }}
                      </span>
                      <span class="text-[11px] text-slate-600">
                        {{
                          item.poolSourceTag === 'PRE_POOLED_RECONCILE'
                            ? t('m5.poolPrePooled')
                            : t('m5.poolMonitorDue')
                        }}
                      </span>
                    </div>
                  </div>
                  <span class="shrink-0 font-semibold tabular-nums text-slate-900">
                    {{ t('m5.pointsUnit', { points: item.pointsSnapshot }) }}
                  </span>
                </div>
              </div>
            </details>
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
      <div class="mx-auto flex max-w-3xl flex-wrap items-center justify-end gap-2">
        <template v-if="detail.order.status === 'DRAFT_PENDING_PAY'">
          <DreamButton variant="danger" @click="openVoidModal">
            {{ t('m5.voidDraft') }}
          </DreamButton>
          <DreamButton
            v-if="isPermanentSuperAdmin && detail.order.cashDuePoints === 0"
            variant="primary"
            :loading="actionSaving"
            @click="openDirectReconcileModal"
          >
            {{ t('m5.directReconcileConfirm') }}
          </DreamButton>
          <DreamButton v-else variant="primary" @click="openProofSheet">
            {{ t('m5.submitProof') }}
          </DreamButton>
        </template>

        <template
          v-else-if="detail.order.status === 'PENDING_CONFIRM' && isPermanentSuperAdmin"
        >
          <DreamButton variant="danger" @click="openRejectModal">
            {{ t('m5.rejectTransfer') }}
          </DreamButton>
          <DreamButton variant="primary" :loading="actionSaving" @click="openApproveModal">
            {{ t('m5.approveTransfer') }}
          </DreamButton>
        </template>
      </div>
    </div>

    <!-- Submit Proof Bottom Sheet (Presigned Upload) -->
    <DreamBottomSheet
      v-model:visible="showProofSheet"
      :title="t('m5.submitProof')"
      :error-message="proofModalError"
    >
      <div class="space-y-3">
        <input
          ref="proofFileInputRef"
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          class="hidden"
          @change="handleProofFileSelected"
        />

        <div class="space-y-2">
          <div class="flex items-center justify-between text-[12px]">
            <span class="font-semibold text-slate-700">
              {{ t('m5.proofUploadTitle') }} ({{ uploadedProofKeys.length }}/5)
            </span>
            <span class="text-slate-600">JPG / PNG / PDF</span>
          </div>

          <DreamButton
            variant="secondary"
            block
            :loading="proofUploading"
            :disabled="uploadedProofKeys.length >= 5"
            @click="triggerProofFileSelect"
          >
            {{
              proofUploading
                ? `${t('m5.uploading')} ${proofUploadProgress}%`
                : t('m5.uploadProofButton')
            }}
          </DreamButton>

          <ul v-if="uploadedProofKeys.length > 0" class="space-y-1.5">
            <li
              v-for="(key, idx) in uploadedProofKeys"
              :key="key"
              class="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[12px]"
            >
              <span class="truncate font-medium text-slate-800">
                {{ t('m5.proofItemLabel', { index: idx + 1 }) }} · {{ proofFileName(key) }}
              </span>
              <button
                type="button"
                class="shrink-0 text-[12px] font-semibold text-rose-700 hover:underline"
                @click="removeUploadedProof(idx)"
              >
                {{ t('m5.removeProof') }}
              </button>
            </li>
          </ul>
        </div>

        <DreamFormInput v-model="proxyNoteInput" :label="t('m5.proxyNoteLabel')" />
      </div>
      <template #footer>
        <div class="flex items-center justify-end gap-2.5">
          <DreamButton variant="secondary" @click="showProofSheet = false">
            {{ t('m5.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            :loading="proofSaving"
            :disabled="(detail?.order.cashDuePoints ?? 0) > 0 && uploadedProofKeys.length === 0"
            @click="handleSubmitProof"
          >
            {{ proofSaving ? t('m5.submitting') : t('m5.confirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Proof Image Preview Modal -->
    <DreamModal
      v-model:visible="proofPreviewModalVisible"
      :title="t('m5.proofPreviewTitle')"
    >
      <img
        v-if="proofPreviewUrl"
        :src="proofPreviewUrl"
        :alt="proofPreviewKey ? proofFileName(proofPreviewKey) : t('m5.proofPreviewTitle')"
        class="mx-auto max-h-[60vh] w-full rounded-xl object-contain"
      />
      <p v-else class="py-6 text-center text-[13px] font-medium text-slate-600">
        {{ t('m5.proofPreviewUnavailable') }}
      </p>
    </DreamModal>

    <!-- Direct Reconcile Confirmation Modal -->
    <DreamModal
      v-model:visible="showDirectReconcileModal"
      :title="t('m5.directReconcileConfirmTitle')"
    >
      <p v-if="detail" class="text-[14px] font-medium leading-relaxed text-slate-700">
        {{
          t('m5.directReconcileConfirmDesc', {
            orderNo: detail.order.orderNo,
          })
        }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" @click="showDirectReconcileModal = false">
          {{ t('m5.cancel') }}
        </DreamButton>
        <DreamButton variant="primary" :loading="actionSaving" @click="handleDirectReconcile">
          {{ actionSaving ? t('m5.submitting') : t('m5.confirm') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Approve Confirmation Modal -->
    <DreamModal
      v-model:visible="showApproveModal"
      :title="t('m5.approveConfirmTitle')"
      :error-message="approveModalError"
    >
      <p v-if="detail" class="text-[14px] font-medium leading-relaxed text-slate-700">
        {{
          t('m5.approveConfirmDesc', {
            orderNo: detail.order.orderNo,
            points: detail.order.cashDuePoints,
          })
        }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" @click="showApproveModal = false">
          {{ t('m5.cancel') }}
        </DreamButton>
        <DreamButton variant="primary" :loading="actionSaving" @click="handleApprove">
          {{ actionSaving ? t('m5.submitting') : t('m5.approveTransfer') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Reject Modal -->
    <DreamModal
      v-model:visible="showRejectModal"
      :title="t('m5.rejectTransfer')"
      :error-message="rejectModalError"
    >
      <div class="space-y-1.5">
        <div class="flex items-center justify-between text-[12px] font-semibold text-slate-700">
          <label for="rejectReasonTextarea">{{ t('m5.rejectReasonLabel') }}</label>
          <span class="tabular-nums text-slate-600">{{ rejectReasonInput.length }}/200</span>
        </div>
        <textarea
          id="rejectReasonTextarea"
          v-model="rejectReasonInput"
          rows="3"
          maxlength="200"
          :placeholder="t('m5.rejectReasonPlaceholder')"
          class="w-full resize-none rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-[16px] leading-relaxed text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
        />
      </div>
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
