<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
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
  createDeduction,
  previewDeduction,
  syncDeductions,
  type CreditDeductionDto,
  type DeductionPreviewDto,
  type UnscheduledTimeslotGroupDto,
} from '../../api/orders';
import {
  getPresignedUploadUrl,
  uploadFileToPresignedUrl,
  type AllowedFileContentType,
} from '../../api/file';
import { MAX_PROOF_FILES, prepareProofUploadFile } from '../../utils/proofUpload';
import {
  canOperateDeductionGroup,
  deductionGroupKey,
  fillPermittedGroupCounts,
  resetAllGroupCounts,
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

const isStaff = computed(() => authStore.hasAnyRole(['admin', 'monitor']));
const isAdmin = computed(() => authStore.hasAnyRole(['admin']));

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
const typeFilter = ref<'ALL' | 'ONE_ON_ONE_MANUAL' | 'GROUP_CLASS_DISSOLVE'>('ALL');

const timeRangeOptions = computed<DreamFilterOption[]>(() => [
  { value: '30d', label: t('deductions.range30d') },
  { value: '90d', label: t('deductions.range90d') },
  { value: 'all', label: t('deductions.rangeAll') },
]);

const typeFilterOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('deductions.filterAll') },
  { value: 'ONE_ON_ONE_MANUAL', label: t('deductions.filterManual') },
  { value: 'GROUP_CLASS_DISSOLVE', label: t('deductions.filterGroupDissolve') },
]);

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

const studentOptions = computed<DreamSelectOption[]>(() =>
  students.value
    .filter((s) => s.status !== 'ARCHIVED')
    .map((s) => ({
      value: s.id,
      label: s.nickname,
    }))
);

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

function deductionCardVariant(item: CreditDeductionDto): DreamCardVariant {
  if (item.isAdminFallback) return 'amber';
  return 'neutral';
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

const filteredRecords = computed(() => {
  const kw = searchKeyword.value.trim().toLowerCase();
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
    if (typeFilter.value === 'ONE_ON_ONE_MANUAL' && item.deductionKind !== 'ONE_ON_ONE_MANUAL') {
      return false;
    }
    if (
      typeFilter.value === 'GROUP_CLASS_DISSOLVE' &&
      item.deductionKind !== 'GROUP_CLASS_DISSOLVE'
    ) {
      return false;
    }
    if (!kw) return true;
    const subjectName = resolveSubjectName(item).toLowerCase();
    return (
      subjectName.includes(kw) ||
      item.financeRemark.toLowerCase().includes(kw) ||
      item.id.toLowerCase().includes(kw)
    );
  });
});

function resetFilters(): void {
  searchKeyword.value = '';
  timeRangeFilter.value = 'all';
  typeFilter.value = 'ALL';
}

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

function openDetailSheet(item: CreditDeductionDto): void {
  detailTarget.value = item;
  showDetailSheet.value = true;
}

// Create Deduction BottomSheet + Step-2 Blind Confirmation Modal
const showCreateSheet = ref(false);
const showBlindConfirmModal = ref(false);
const createSaving = ref(false);
const previewLoading = ref(false);
const createModalError = ref('');
const blindConfirmError = ref('');
const createFieldErrors = ref<Record<string, string>>({});
const selectedStudentId = ref('');
const previewData = ref<DeductionPreviewDto | null>(null);
const groupCounts = ref<Record<string, number>>({});
const financeRemark = ref('');
const confirmNickname = ref('');
const confirmTotalLessons = ref(1);
const uploadedProofKeys = ref<string[]>([]);
const proofUploading = ref(false);
const proofUploadProgress = ref(0);
const proofFileInputRef = ref<HTMLInputElement | null>(null);

function groupKey(g: {
  priceTierPoints: number | null;
  extraPrepFeePoints: number;
  holderAccountId: string;
}): string {
  return deductionGroupKey(g);
}

function canOperateGroup(g: Pick<UnscheduledTimeslotGroupDto, 'holderAccountId'>): boolean {
  return canOperateDeductionGroup(g, {
    isAdmin: isAdmin.value,
    currentAccountId: authStore.userInfo?.id,
  });
}

const holderGroupedPreview = computed(() => {
  if (!previewData.value) return [];
  const map = new Map<string, { holderAccountId: string; holderName: string; groups: UnscheduledTimeslotGroupDto[] }>();
  for (const g of previewData.value.groups) {
    const existing = map.get(g.holderAccountId);
    if (existing) {
      existing.groups.push(g);
    } else {
      map.set(g.holderAccountId, {
        holderAccountId: g.holderAccountId,
        holderName: resolveHolderName(g.holderAccountId),
        groups: [g],
      });
    }
  }
  return Array.from(map.values());
});

const totalAvailableLessons = computed(() => {
  if (!previewData.value) return 0;
  return previewData.value.groups.reduce((sum, g) => sum + g.lessonCount, 0);
});

const totalSelectedLessons = computed(() => {
  if (!previewData.value) return 0;
  return previewData.value.groups.reduce((sum, g) => {
    const count = Number(groupCounts.value[groupKey(g)] ?? 0);
    return sum + Math.max(0, Math.min(g.lessonCount, count));
  }, 0);
});

const totalSelectedPoints = computed(() => {
  if (!previewData.value) return 0;
  return previewData.value.groups.reduce((sum, g) => {
    const count = Math.max(0, Math.min(g.lessonCount, Number(groupCounts.value[groupKey(g)] ?? 0)));
    const unit = (g.priceTierPoints ?? 0) + g.extraPrepFeePoints;
    return sum + count * unit;
  }, 0);
});

const remainingLessonsAfterDeduct = computed(() =>
  Math.max(0, totalAvailableLessons.value - totalSelectedLessons.value)
);

function stepGroupCount(g: UnscheduledTimeslotGroupDto, delta: number): void {
  if (!canOperateGroup(g)) return;
  const key = groupKey(g);
  const current = Number(groupCounts.value[key] ?? 0);
  const next = Math.max(0, Math.min(g.lessonCount, current + delta));
  groupCounts.value[key] = next;
}

function clearAllGroupCounts(): void {
  if (!previewData.value) return;
  groupCounts.value = fillPermittedGroupCounts(
    previewData.value.groups,
    groupCounts.value,
    {
      isAdmin: isAdmin.value,
      currentAccountId: authStore.userInfo?.id,
    }
  );
}

function resetGroupCounts(): void {
  if (!previewData.value) return;
  groupCounts.value = resetAllGroupCounts(previewData.value.groups);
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

watch(selectedStudentId, (nextId, prevId) => {
  if (showCreateSheet.value && nextId && nextId !== prevId) {
    void handlePreview();
  }
});

function openCreateSheet(): void {
  createModalError.value = '';
  blindConfirmError.value = '';
  createFieldErrors.value = {};
  const defaultStudentId = studentOptions.value[0]?.value
    ? String(studentOptions.value[0].value)
    : '';
  selectedStudentId.value = '';
  previewData.value = null;
  groupCounts.value = {};
  financeRemark.value = '';
  confirmNickname.value = '';
  confirmTotalLessons.value = 1;
  uploadedProofKeys.value = [];
  showCreateSheet.value = true;
  if (defaultStudentId) {
    selectedStudentId.value = defaultStudentId;
  }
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
      bizType: 'refund_proof',
      contentType,
      fileSizeBytes: preparedFile.size,
      fileName: preparedFile.name,
    });
    await uploadFileToPresignedUrl(presigned.uploadUrl, preparedFile, contentType, (pct) => {
      proofUploadProgress.value = pct;
    });
    uploadedProofKeys.value.push(presigned.key);
  } catch (err) {
    createModalError.value = parseApiFormError(err).summary;
  } finally {
    proofUploading.value = false;
  }
}

function openBlindConfirmStep(): void {
  createModalError.value = '';
  blindConfirmError.value = '';
  createFieldErrors.value = {};
  confirmNickname.value = '';
  confirmTotalLessons.value = Math.max(1, totalSelectedLessons.value);
  showBlindConfirmModal.value = true;
}

async function handleCreateDeduction(): Promise<void> {
  if (!previewData.value) return;
  createSaving.value = true;
  blindConfirmError.value = '';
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

    await createDeduction({
      studentProfileId: selectedStudentId.value,
      groups,
      financeRemark: financeRemark.value.trim(),
      confirmNickname: confirmNickname.value.trim(),
      confirmTotalLessons: Number(confirmTotalLessons.value),
      proofKeys: uploadedProofKeys.value,
    });
    showBlindConfirmModal.value = false;
    showCreateSheet.value = false;
    await fetchDeductions();
  } catch (err) {
    const parsed = parseApiFormError(err);
    blindConfirmError.value = parsed.summary;
    createFieldErrors.value = parsed.fieldErrors;
  } finally {
    createSaving.value = false;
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
        <div v-if="isStaff">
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
    </div>

    <div class="mx-auto max-w-3xl px-4 py-4 space-y-3">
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
            v-if="searchKeyword || typeFilter !== 'ALL' || timeRangeFilter !== 'all'"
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
                      {{ resolveSubjectName(item) }}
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
                    {{ item.id }} · {{ formatDateTime(item.createdAt) }}
                  </p>
                </div>
                <div class="text-right shrink-0">
                  <div class="text-[17px] font-bold text-slate-900">
                    {{ item.totalPoints }}
                    <span class="text-[12px] font-semibold text-slate-600">
                      {{ t('orders.pointsUnit') }}
                    </span>
                  </div>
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
      </div>

      <template #footer>
        <div v-if="detailTarget" class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showDetailSheet = false">
            {{ t('common.close') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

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

        <div v-if="previewData && previewData.groups.length > 0" class="space-y-3">
          <div class="flex items-center justify-between">
            <label class="block text-[12px] font-semibold text-slate-700">
              {{ t('deductions.groupTierLabel') }}
            </label>
            <div class="flex items-center gap-3">
              <DreamButton variant="text-link" @click="resetGroupCounts">
                {{ t('deductions.resetInputsBtn') }}
              </DreamButton>
              <DreamButton variant="text-link" @click="clearAllGroupCounts">
                {{ t('deductions.clearAllBtn') }}
              </DreamButton>
            </div>
          </div>

          <div
            v-for="holderGroup in holderGroupedPreview"
            :key="holderGroup.holderAccountId"
            class="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 space-y-2"
          >
            <div class="text-[12px] font-bold text-slate-800">
              {{ t('orders.holderLabel') }}: {{ holderGroup.holderName }}
            </div>

            <div
              v-for="g in holderGroup.groups"
              :key="groupKey(g)"
              class="flex items-center justify-between gap-3 rounded-xl bg-white px-3 py-2.5 border border-slate-200/80"
            >
              <div class="text-[12px]">
                <div class="font-semibold text-slate-900">
                  {{ g.priceTierPoints ?? 0 }} {{ t('orders.pointsUnit') }}
                  <span v-if="g.extraPrepFeePoints > 0">(+{{ g.extraPrepFeePoints }})</span>
                </div>
                <div class="text-slate-600">
                  {{ g.lessonCount }} {{ t('orders.lessonsUnit') }} · {{ holderGroup.holderName }}
                </div>
              </div>

              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  :disabled="!canOperateGroup(g)"
                  class="grid h-8 w-8 place-items-center rounded-lg border border-slate-300 bg-white text-[14px] font-bold text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  @click="stepGroupCount(g, -1)"
                >
                  −
                </button>
                <div class="w-16">
                  <DreamFormInput
                    v-model="groupCounts[groupKey(g)]"
                    type="number"
                    :disabled="!canOperateGroup(g)"
                    :placeholder="t('deductions.deductCountLabel')"
                  />
                </div>
                <button
                  type="button"
                  :disabled="!canOperateGroup(g)"
                  class="grid h-8 w-8 place-items-center rounded-lg border border-slate-300 bg-white text-[14px] font-bold text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  @click="stepGroupCount(g, 1)"
                >
                  +
                </button>
              </div>
            </div>
          </div>

          <!-- Sticky 3-col Live Summary -->
          <div class="grid grid-cols-3 gap-2 rounded-2xl border border-indigo-200 bg-indigo-50/60 p-3 text-center">
            <div>
              <div class="text-[12px] font-medium text-slate-600">{{ t('deductions.summaryDeductLessons') }}</div>
              <div class="text-[15px] font-bold text-slate-900">
                {{ totalSelectedLessons }} {{ t('orders.lessonsUnit') }}
              </div>
            </div>
            <div>
              <div class="text-[12px] font-medium text-slate-600">{{ t('deductions.summaryRefundPoints') }}</div>
              <div class="text-[15px] font-bold text-indigo-700">
                {{ totalSelectedPoints }} {{ t('orders.pointsUnit') }}
              </div>
            </div>
            <div>
              <div class="text-[12px] font-medium text-slate-600">{{ t('deductions.summaryRemainingLessons') }}</div>
              <div class="text-[15px] font-bold text-slate-900">
                {{ remainingLessonsAfterDeduct }} {{ t('orders.lessonsUnit') }}
              </div>
            </div>
          </div>
        </div>

        <DreamFormInput
          v-model="financeRemark"
          :label="t('deductions.financeRemarkLabel')"
          :placeholder="t('deductions.financeRemarkPlaceholder')"
          :error="createFieldErrors.financeRemark"
        />

        <!-- Proof File Upload -->
        <div class="space-y-2">
          <label class="block text-[12px] font-semibold text-slate-700">
            {{ t('deductions.proofKeysLabel') }}
          </label>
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
                  : t('deductions.uploadProofBtn')
              }}
            </DreamButton>
            <span v-if="uploadedProofKeys.length > 0" class="text-[12px] font-semibold text-emerald-700">
              {{ t('orders.uploadedProofCount', { count: uploadedProofKeys.length }) }}
            </span>
          </div>
        </div>
      </div>

      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showCreateSheet = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="danger"
            class="flex-1"
            :disabled="!previewData || previewData.hasBlockingFutureSlots || totalSelectedLessons <= 0 || isOffline"
            @click="openBlindConfirmStep"
          >
            {{ t('deductions.proceedConfirmBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Step-2 Double-Factor Blind Confirmation Modal -->
    <DreamModal
      v-model:visible="showBlindConfirmModal"
      :title="t('deductions.blindConfirmTitle')"
      :error-message="blindConfirmError"
    >
      <div class="space-y-3">
        <p class="text-[12px] text-slate-700">{{ t('deductions.blindConfirmDesc') }}</p>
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
      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showBlindConfirmModal = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="danger"
            class="flex-1"
            :loading="createSaving"
            @click="handleCreateDeduction"
          >
            {{ t('deductions.submitDeductionBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

  </div>
</template>
