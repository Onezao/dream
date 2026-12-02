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
  uploadFileToPresignedUrl,
  type AllowedFileContentType,
} from '../../api/file';
import { listAdminMonitors, getPublicTeachers, type MonitorProfileDto, type PublicTeacherCardDto } from '../../api/staff';
import { listAdminStudents, listMonitorStudents, type AdminStudentDto } from '../../api/students';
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
const students = ref<AdminStudentDto[]>([]);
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

const groupedItems = computed(() => {
  const items = detail.value?.items ?? [];
  const map = new Map<
    string,
    { key: string; label: string; totalPoints: number; items: TransferOrderItemDto[] }
  >();
  for (const item of items) {
    let key = 'UNASSIGNED';
    let label = t('m5.unassignedFallback');
    if (groupView.value === 'STUDENT') {
      if (item.studentProfileId) {
        key = `stu:${item.studentProfileId}`;
        label = studentNameMap.value.get(item.studentProfileId) || t('m5.studentFallback');
      } else if (item.classId) {
        key = `cls:${item.classId}`;
        label = classNameMap.value.get(item.classId) || t('m5.groupClassFallback');
      }
    } else if (item.teacherId) {
      key = `tch:${item.teacherId}`;
      label = teacherNameMap.value.get(item.teacherId) || t('m5.teacherFallback');
    }
    const existing = map.get(key) ?? { key, label, totalPoints: 0, items: [] };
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
  if (uploadedProofKeys.value.length >= 5) {
    proofModalError.value = t('m5.proofMaxFiveError');
    return;
  }

  const allowedTypes: AllowedFileContentType[] = [
    'image/webp',
    'image/jpeg',
    'image/png',
    'application/pdf',
  ];
  const contentType = allowedTypes.includes(file.type as AllowedFileContentType)
    ? (file.type as AllowedFileContentType)
    : 'image/png';

  proofUploading.value = true;
  proofUploadProgress.value = 0;
  proofModalError.value = '';
  try {
    const presigned = await getPresignedUploadUrl({
      bizType: 'transfer_proof',
      contentType,
      fileSizeBytes: file.size,
      fileName: file.name,
    });
    await uploadFileToPresignedUrl(presigned.uploadUrl, file, contentType, (pct) => {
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

        <!-- Proof Keys -->
        <DreamCard v-if="detail.order.proofFileKeys.length > 0" variant="neutral">
          <h3 class="text-[13px] font-bold text-slate-900">{{ t('m5.proofListTitle') }}</h3>
          <ul class="mt-2 space-y-1.5">
            <li
              v-for="(key, idx) in detail.order.proofFileKeys"
              :key="key"
              class="flex items-center justify-between rounded-lg bg-white px-3 py-2 text-[12px] font-medium text-slate-700 border border-slate-200"
            >
              <span>{{ t('m5.proofItemLabel', { index: idx + 1 }) }}</span>
              <span class="font-mono text-[12px] text-slate-600 truncate max-w-[60%]">
                {{ key.split('/').pop() || key }}
              </span>
            </li>
          </ul>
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
                <div class="flex items-center gap-1.5 min-w-0">
                  <span class="truncate text-[13px] font-bold text-slate-900">
                    {{ group.label }}
                  </span>
                  <span class="rounded-full bg-white px-2 py-0.5 text-[12px] font-semibold text-slate-600 border border-slate-200">
                    {{ t('m5.slotCountUnit', { count: group.items.length }) }}
                  </span>
                </div>
                <span class="shrink-0 text-[13px] font-bold tabular-nums text-indigo-700">
                  {{ t('m5.pointsUnit', { points: group.totalPoints }) }}
                </span>
              </summary>
              <div class="mt-2.5 divide-y divide-slate-200/70 border-t border-slate-200/70 pt-1">
                <div
                  v-for="item in group.items"
                  :key="item.id"
                  class="flex items-center justify-between py-2 text-[12px]"
                >
                  <div>
                    <div class="font-medium text-slate-800">
                      {{ item.lessonDate || t('m5.unscheduledLabel') }} ·
                      {{ slotKindLabel(item.slotKind) }}
                    </div>
                    <div class="text-[12px] text-slate-600">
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
                {{ t('m5.proofItemLabel', { index: idx + 1 }) }} · {{ key.split('/').pop() || key }}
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
          <DreamButton variant="primary" :loading="proofSaving" @click="handleSubmitProof">
            {{ proofSaving ? t('m5.submitting') : t('m5.confirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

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
