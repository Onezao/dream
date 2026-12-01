<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
  DreamButton,
  DreamDrawerSelect,
  DreamFormInput,
  DreamModal,
  type DreamSelectOption,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  createDeduction,
  previewDeduction,
  raiseDeductionDispute,
  resolveDeductionDispute,
  syncDeductions,
  type CreditDeductionDto,
  type DeductionPreviewDto,
} from '../../api/orders';
import {
  listAdminStudents,
  listMonitorStudents,
  type AdminStudentDto,
  type MonitorStudentDto,
} from '../../api/students';

const { t } = useI18n();
const authStore = useAuthStore();

const isStaff = computed(() => authStore.hasAnyRole(['admin', 'monitor']));
const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const isPermanentMasterAdmin = computed(() => Boolean(authStore.isPermanentPrimary));
const isOffline = computed(() => typeof navigator !== 'undefined' && !navigator.onLine);

const loading = ref(false);
const pageError = ref('');
const records = ref<CreditDeductionDto[]>([]);
const serverTime = ref('');
const students = ref<Array<MonitorStudentDto | AdminStudentDto>>([]);

const studentNameMap = computed(() => {
  const map = new Map<string, string>();
  for (const s of students.value) {
    map.set(s.id, s.nickname);
  }
  return map;
});

const studentOptions = computed<DreamSelectOption[]>(() =>
  students.value
    .filter((s) => s.status !== 'ARCHIVED')
    .map((s) => ({
      value: s.id,
      label: s.nickname,
    }))
);

async function fetchDeductions(): Promise<void> {
  loading.value = true;
  pageError.value = '';
  try {
    const page = await syncDeductions({ limit: 100 });
    records.value = page.items;
    serverTime.value = page.serverTime;
  } catch (err) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
  }
}

async function fetchStudents(): Promise<void> {
  if (!isStaff.value) return;
  try {
    students.value = isAdmin.value ? await listAdminStudents() : await listMonitorStudents();
  } catch {
    // Non-blocking
  }
}

onMounted(async () => {
  await Promise.all([fetchDeductions(), fetchStudents()]);
});

// Create Deduction BottomSheet
const showCreateSheet = ref(false);
const createSaving = ref(false);
const previewLoading = ref(false);
const createModalError = ref('');
const createFieldErrors = ref<Record<string, string>>({});
const selectedStudentId = ref('');
const previewData = ref<DeductionPreviewDto | null>(null);
const groupCounts = ref<Record<string, number>>({});
const financeRemark = ref('');
const confirmNickname = ref('');
const confirmTotalLessons = ref(1);
const proofKeysText = ref('');

function groupKey(g: {
  priceTierPoints: number | null;
  extraPrepFeePoints: number;
  holderAccountId: string;
}): string {
  return `${g.priceTierPoints ?? 0}_${g.extraPrepFeePoints}_${g.holderAccountId}`;
}

function openCreateSheet(): void {
  createModalError.value = '';
  createFieldErrors.value = {};
  selectedStudentId.value = studentOptions.value[0]?.value
    ? String(studentOptions.value[0].value)
    : '';
  previewData.value = null;
  groupCounts.value = {};
  financeRemark.value = '';
  confirmNickname.value = '';
  confirmTotalLessons.value = 1;
  proofKeysText.value = '';
  showCreateSheet.value = true;
}

async function handlePreview(): Promise<void> {
  if (!selectedStudentId.value) return;
  previewLoading.value = true;
  createModalError.value = '';
  try {
    const res = await previewDeduction(selectedStudentId.value);
    previewData.value = res;
    const nextCounts: Record<string, number> = {};
    for (const g of res.groups) {
      nextCounts[groupKey(g)] = 0;
    }
    groupCounts.value = nextCounts;
  } catch (err) {
    createModalError.value = parseApiFormError(err).summary;
  } finally {
    previewLoading.value = false;
  }
}

async function handleCreateDeduction(): Promise<void> {
  if (!previewData.value) return;
  createSaving.value = true;
  createModalError.value = '';
  createFieldErrors.value = {};
  try {
    const groups = previewData.value.groups
      .map((g) => ({
        priceTierPoints: g.priceTierPoints ?? 0,
        extraPrepFeePoints: g.extraPrepFeePoints,
        holderId: g.holderAccountId,
        lessonCount: Number(groupCounts.value[groupKey(g)] ?? 0),
      }))
      .filter((g) => g.lessonCount > 0 && g.priceTierPoints > 0);

    const proofKeys = proofKeysText.value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    await createDeduction({
      studentProfileId: selectedStudentId.value,
      groups,
      financeRemark: financeRemark.value.trim(),
      confirmNickname: confirmNickname.value.trim(),
      confirmTotalLessons: Number(confirmTotalLessons.value),
      proofKeys,
    });
    showCreateSheet.value = false;
    await fetchDeductions();
  } catch (err) {
    const parsed = parseApiFormError(err);
    createModalError.value = parsed.summary;
    createFieldErrors.value = parsed.fieldErrors;
  } finally {
    createSaving.value = false;
  }
}

// Raise Dispute BottomSheet
const showDisputeSheet = ref(false);
const disputeSaving = ref(false);
const disputeModalError = ref('');
const disputeFieldErrors = ref<Record<string, string>>({});
const disputeTargetId = ref('');
const disputeNote = ref('');

function openDisputeSheet(id: string): void {
  disputeTargetId.value = id;
  disputeModalError.value = '';
  disputeFieldErrors.value = {};
  disputeNote.value = '';
  showDisputeSheet.value = true;
}

async function handleRaiseDispute(): Promise<void> {
  disputeSaving.value = true;
  disputeModalError.value = '';
  disputeFieldErrors.value = {};
  try {
    await raiseDeductionDispute(disputeTargetId.value, disputeNote.value.trim());
    showDisputeSheet.value = false;
    await fetchDeductions();
  } catch (err) {
    const parsed = parseApiFormError(err);
    disputeModalError.value = parsed.summary;
    disputeFieldErrors.value = parsed.fieldErrors;
  } finally {
    disputeSaving.value = false;
  }
}

// Resolve Dispute Modal
const showResolveModal = ref(false);
const resolveSaving = ref(false);
const resolveModalError = ref('');
const resolveTargetId = ref('');

function openResolveModal(id: string): void {
  resolveTargetId.value = id;
  resolveModalError.value = '';
  showResolveModal.value = true;
}

async function handleResolveDispute(): Promise<void> {
  resolveSaving.value = true;
  resolveModalError.value = '';
  try {
    await resolveDeductionDispute(resolveTargetId.value);
    showResolveModal.value = false;
    await fetchDeductions();
  } catch (err) {
    resolveModalError.value = parseApiFormError(err).summary;
  } finally {
    resolveSaving.value = false;
  }
}
</script>

<template>
  <div class="min-h-screen bg-slate-50 pb-24">
    <div class="mx-auto max-w-2xl px-4 py-4 space-y-4">
      <!-- Offline Readonly Banner -->
      <div
        v-if="isOffline"
        class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[12px] font-medium text-amber-900"
      >
        {{ t('deductions.offlineReadonlyHint') }}
        <span v-if="serverTime">· {{ t('deductions.syncedAtLabel') }} {{ serverTime }}</span>
      </div>

      <!-- Top Bar -->
      <div class="flex items-center justify-between gap-2">
        <p v-if="serverTime" class="text-[12px] text-slate-500">
          {{ t('deductions.syncedAtLabel') }}: {{ serverTime }}
        </p>
        <div v-if="isStaff" class="ml-auto">
          <DreamButton
            variant="primary"
            size="sm"
            :disabled="isOffline"
            @click="openCreateSheet"
          >
            {{ t('deductions.newDeductionBtn') }}
          </DreamButton>
        </div>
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
        v-else-if="records.length === 0"
        class="rounded-2xl border border-slate-200/80 bg-white p-8 text-center text-[13px] text-slate-500"
      >
        {{ t('deductions.empty') }}
      </div>

      <!-- Records List -->
      <div v-else class="space-y-3">
        <div
          v-for="item in records"
          :key="item.id"
          class="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-2.5"
        >
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-[15px] font-bold text-slate-900">
                  {{
                    (item.studentProfileId && studentNameMap.get(item.studentProfileId)) ||
                    item.studentProfileId ||
                    item.classId ||
                    item.id
                  }}
                </span>
                <span
                  v-if="item.isAdminFallback"
                  class="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800"
                >
                  {{ t('deductions.adminFallbackBadge') }}
                </span>
                <span
                  v-if="item.disputeStatus === 'PENDING_MASTER_REVIEW'"
                  class="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800"
                >
                  {{ t('deductions.disputePending') }}
                </span>
                <span
                  v-else-if="item.disputeStatus === 'RESOLVED'"
                  class="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800"
                >
                  {{ t('deductions.disputeResolved') }}
                </span>
              </div>
              <p class="mt-0.5 text-[12px] text-slate-500">
                {{
                  item.deductionKind === 'GROUP_CLASS_DISSOLVE'
                    ? t('deductions.kindGroupDissolve')
                    : t('deductions.kindManual')
                }}
                · {{ item.totalLessons }} {{ t('orders.lessonsUnit') }} · {{ item.id }}
              </p>
            </div>
            <div class="text-right">
              <div class="text-[16px] font-bold text-slate-900">
                {{ item.totalPoints }}
                <span class="text-[11px] font-medium text-slate-500">
                  {{ t('orders.pointsUnit') }}
                </span>
              </div>
            </div>
          </div>

          <p class="text-[12px] text-slate-700 bg-slate-50 rounded-xl px-3 py-2">
            {{ item.financeRemark }}
          </p>

          <p
            v-if="item.disputeNote"
            class="text-[12px] text-rose-700 bg-rose-50 rounded-xl px-3 py-2"
          >
            {{ item.disputeNote }}
          </p>

          <div class="flex justify-end gap-2">
            <DreamButton
              v-if="
                item.deductionKind === 'ONE_ON_ONE_MANUAL' &&
                item.isAdminFallback &&
                item.disputeStatus === 'NONE' &&
                isStaff
              "
              variant="secondary"
              size="sm"
              @click="openDisputeSheet(item.id)"
            >
              {{ t('deductions.raiseDisputeBtn') }}
            </DreamButton>
            <DreamButton
              v-if="item.disputeStatus === 'PENDING_MASTER_REVIEW' && isPermanentMasterAdmin"
              variant="primary"
              size="sm"
              @click="openResolveModal(item.id)"
            >
              {{ t('deductions.resolveDisputeBtn') }}
            </DreamButton>
          </div>
        </div>
      </div>
    </div>

    <!-- Create Deduction BottomSheet -->
    <DreamBottomSheet
      v-model:visible="showCreateSheet"
      :title="t('deductions.createSheetTitle')"
      :error-message="createModalError"
    >
      <div class="space-y-4">
        <div class="flex items-end gap-2">
          <div class="flex-1">
            <DreamDrawerSelect
              v-model="selectedStudentId"
              :label="t('deductions.studentLabel')"
              :placeholder="t('deductions.selectStudentPlaceholder')"
              :options="studentOptions"
              :error="createFieldErrors.studentProfileId"
              searchable
            />
          </div>
          <DreamButton variant="secondary" size="sm" :loading="previewLoading" @click="handlePreview">
            {{ t('deductions.previewBtn') }}
          </DreamButton>
        </div>

        <div
          v-if="previewData?.hasBlockingFutureSlots"
          class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-[12px] font-medium text-rose-700"
        >
          {{ t('deductions.blockingAlert') }}
        </div>

        <div v-if="previewData && previewData.groups.length > 0" class="space-y-2">
          <label class="block text-[12px] font-semibold text-slate-700">
            {{ t('deductions.groupTierLabel') }}
          </label>
          <div
            v-for="g in previewData.groups"
            :key="groupKey(g)"
            class="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5"
          >
            <div class="text-[12px]">
              <div class="font-semibold text-slate-900">
                {{ g.priceTierPoints ?? 0 }} {{ t('orders.pointsUnit') }}
                <span v-if="g.extraPrepFeePoints > 0">(+{{ g.extraPrepFeePoints }})</span>
              </div>
              <div class="text-slate-500">
                {{ g.lessonCount }} {{ t('orders.lessonsUnit') }} · {{ g.holderAccountId }}
              </div>
            </div>
            <div class="w-24">
              <DreamFormInput
                v-model="groupCounts[groupKey(g)]"
                type="number"
                :placeholder="t('deductions.deductCountLabel')"
              />
            </div>
          </div>
        </div>

        <DreamFormInput
          v-model="financeRemark"
          :label="t('deductions.financeRemarkLabel')"
          :placeholder="t('deductions.financeRemarkPlaceholder')"
          :error="createFieldErrors.financeRemark"
        />

        <div class="grid grid-cols-2 gap-3">
          <DreamFormInput
            v-model="confirmNickname"
            :label="t('deductions.confirmNicknameLabel')"
            :error="createFieldErrors.confirmNickname"
          />
          <DreamFormInput
            v-model="confirmTotalLessons"
            type="number"
            :label="t('deductions.confirmTotalLessonsLabel')"
            :error="createFieldErrors.confirmTotalLessons"
          />
        </div>

        <DreamFormInput
          v-model="proofKeysText"
          :label="t('deductions.proofKeysLabel')"
          placeholder="private/dream/refunds/proofs/..."
          :error="createFieldErrors.proofKeys"
        />
      </div>

      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showCreateSheet = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="danger"
            class="flex-1"
            :loading="createSaving"
            :disabled="!previewData || previewData.hasBlockingFutureSlots"
            @click="handleCreateDeduction"
          >
            {{ t('deductions.submitDeductionBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Raise Dispute BottomSheet -->
    <DreamBottomSheet
      v-model:visible="showDisputeSheet"
      :title="t('deductions.disputeSheetTitle')"
      :error-message="disputeModalError"
    >
      <DreamFormInput
        v-model="disputeNote"
        :label="t('deductions.disputeNoteLabel')"
        :placeholder="t('deductions.disputeNotePlaceholder')"
        :error="disputeFieldErrors.note"
      />
      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showDisputeSheet = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-1"
            :loading="disputeSaving"
            @click="handleRaiseDispute"
          >
            {{ t('deductions.submitDisputeBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Resolve Dispute Modal -->
    <DreamModal
      v-model:visible="showResolveModal"
      :title="t('deductions.resolveConfirmTitle')"
      :error-message="resolveModalError"
    >
      <p class="text-[13px] text-slate-600">{{ t('deductions.resolveConfirmDesc') }}</p>
      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showResolveModal = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-1"
            :loading="resolveSaving"
            @click="handleResolveDispute"
          >
            {{ t('deductions.resolveDisputeBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>
  </div>
</template>
