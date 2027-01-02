<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Toast } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import { usePageHeaderStore } from '../../stores/pageHeader';
import { usePriceTierStore } from '../../stores/priceTier';
import { useUnsavedChangesGuard } from '../../composables/useUnsavedChangesGuard';
import {
  DreamButton,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamFormInput,
  DreamModal,
  type DreamFilterOption,
  type DreamSelectOption,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  formatPriceTierIconOnly,
  formatPriceTierWithPoints,
  sortPriceTiersAsc,
} from '../../utils/priceTierDisplay';
import {
  listReverseReallocationCandidates,
  transferCredits,
  type ReverseReallocationCandidateDto,
} from '../../api/orders';
import {
  listAdminStudents,
  listMonitorStudents,
  type AdminStudentDto,
  type MonitorStudentDto,
} from '../../api/students';
import type { PriceTierDto } from '../../api/staff';

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const pageHeaderStore = usePageHeaderStore();

const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const rolePrefix = computed(() => (isAdmin.value ? 'admin' : 'monitor'));
const fallbackListPath = computed(() => `/${rolePrefix.value}/orders`);

const isOffline = ref(typeof navigator !== 'undefined' ? !navigator.onLine : false);
function syncOnlineStatus(): void {
  isOffline.value = typeof navigator !== 'undefined' ? !navigator.onLine : false;
}

const loading = ref(false);
const saving = ref(false);
const formError = ref('');
const fieldErrors = ref<Record<string, string>>({});

const students = ref<Array<MonitorStudentDto | AdminStudentDto>>([]);
const priceTiers = ref<PriceTierDto[]>([]);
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

const { showLeaveModal, resetBaseline, markClean, confirmLeave, cancelLeave } =
  useUnsavedChangesGuard(() =>
    JSON.stringify({
      form: transferForm.value,
      candidateKey: selectedReverseCandidateKey.value,
    })
  );

const studentOptions = computed<DreamSelectOption[]>(() =>
  students.value
    .filter((s) => s.status !== 'ARCHIVED')
    .map((s) => ({
      value: s.id,
      label: s.nickname,
      description: s.status === 'UNBOUND' ? t('orders.trialTag') : undefined,
    }))
);

const transferTierOptions = computed<DreamSelectOption[]>(() =>
  sortPriceTiersAsc(priceTiers.value.filter((pt) => pt.status === 'ACTIVE')).map((pt) => ({
    value: String(pt.points),
    label: formatPriceTierIconOnly(pt.points, pt.icon),
  }))
);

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

const effectiveLessonCount = computed(() => {
  const raw = Math.max(0, Math.floor(Number(transferForm.value.lessonCount) || 0));
  if (selectedReverseCandidate.value) {
    return Math.min(raw, selectedReverseCandidate.value.refundableCount);
  }
  return raw;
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
    if (!loading.value) {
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

function handleCancel(): void {
  if (typeof window !== 'undefined' && window.history.state?.back) {
    router.back();
  } else {
    void router.replace(fallbackListPath.value);
  }
}

function validateLocally(): boolean {
  const errors: Record<string, string> = {};
  if (!transferForm.value.fromStudentProfileId) {
    errors.fromStudentProfileId = t('orders.selectStudentPlaceholder');
  }
  if (!transferForm.value.toStudentProfileId) {
    errors.toStudentProfileId = t('orders.selectStudentPlaceholder');
  } else if (
    transferForm.value.fromStudentProfileId &&
    transferForm.value.fromStudentProfileId === transferForm.value.toStudentProfileId
  ) {
    errors.toStudentProfileId = t('orders.transferSameStudentError');
  }
  fieldErrors.value = errors;
  return Object.keys(errors).length === 0;
}

async function submitTransfer(): Promise<void> {
  if (isOffline.value) {
    formError.value = t('orders.transferOfflineHint');
    return;
  }
  if (!validateLocally()) return;
  saving.value = true;
  formError.value = '';
  fieldErrors.value = {};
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
    markClean();
    Toast.success(t('common.saveSuccess'));
    if (typeof window !== 'undefined' && window.history.state?.back) {
      router.back();
    } else {
      await router.replace(fallbackListPath.value);
    }
  } catch (err) {
    const parsed = parseApiFormError(err);
    formError.value = parsed.summary;
    fieldErrors.value = parsed.fieldErrors;
  } finally {
    saving.value = false;
  }
}

async function initPage(): Promise<void> {
  loading.value = true;
  formError.value = '';
  fieldErrors.value = {};
  pageHeaderStore.setOverride({
    title: t('orders.transferSheetTitle'),
  });
  try {
    const priceTierStore = usePriceTierStore();
    const [stuList, tierList] = await Promise.all([
      (isAdmin.value ? listAdminStudents() : listMonitorStudents()).catch(() => []),
      priceTierStore.ensureLoaded().catch(() => []),
    ]);
    students.value = stuList;
    priceTiers.value = tierList;

    const fromId =
      typeof route.query.fromStudentId === 'string' ? route.query.fromStudentId.trim() : '';
    const toId =
      typeof route.query.toStudentId === 'string' ? route.query.toStudentId.trim() : '';
    const sourceOrderId =
      typeof route.query.sourceOrderId === 'string' ? route.query.sourceOrderId.trim() : '';

    pendingPrefillSourceOrderId.value = sourceOrderId;
    const defaultTier = sortPriceTiersAsc(priceTiers.value.filter((pt) => pt.status === 'ACTIVE'))[0];
    transferForm.value = {
      fromStudentProfileId: fromId,
      toStudentProfileId: toId,
      priceTierPoints: defaultTier?.points ?? 18,
      extraPrepFeePoints: 0,
      lessonCount: 1,
      remark: '',
    };

    if (fromId && toId && fromId !== toId) {
      await loadReverseCandidates();
    }
    resetBaseline();
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  window.addEventListener('online', syncOnlineStatus);
  window.addEventListener('offline', syncOnlineStatus);
  void initPage();
});

onUnmounted(() => {
  window.removeEventListener('online', syncOnlineStatus);
  window.removeEventListener('offline', syncOnlineStatus);
  pageHeaderStore.reset();
});
</script>

<template>
  <div class="min-h-full bg-slate-50">
    <div v-if="loading" class="mx-auto max-w-2xl px-4 py-12 text-center text-[13px] font-medium text-slate-600">
      {{ t('common.loading') }}
    </div>

    <form
      v-else
      class="mx-auto max-w-2xl space-y-3 px-4 py-4 pb-28"
      @submit.prevent="submitTransfer"
    >
      <div
        v-if="isOffline"
        data-testid="transfer-offline-hint"
        class="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-[12px] font-semibold text-amber-900"
      >
        {{ t('orders.transferOfflineHint') }}
      </div>

      <div
        v-if="formError"
        data-testid="transfer-form-error"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-[13px] font-medium text-rose-700"
      >
        {{ formError }}
      </div>

      <!-- Section 1: Source Student & Order -->
      <section class="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3.5">
        <div class="flex items-center gap-2">
          <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">1</span>
          <h2 class="text-[14px] font-bold text-slate-900">{{ t('orders.transferSectionFrom') }}</h2>
        </div>

        <DreamDrawerSelect
          v-model="transferForm.fromStudentProfileId"
          variant="field"
          :label="t('orders.fromStudentLabel')"
          :placeholder="t('orders.selectStudentPlaceholder')"
          :options="studentOptions"
          :error="fieldErrors.fromStudentProfileId"
          searchable
        />

        <div v-if="reverseCandidates.length > 0" class="space-y-1.5" data-testid="reverse-candidate-section">
          <DreamDrawerSelect
            v-model="selectedReverseCandidateKey"
            variant="field"
            :label="t('orders.transferReverseSourceLabel')"
            :options="reverseCandidateOptions"
            data-testid="reverse-candidate-select"
          />
          <p
            v-if="selectedReverseCandidate"
            class="rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-1.5 text-[12px] font-semibold text-indigo-900"
          >
            {{
              t('orders.transferReverseLockedHint', {
                count: selectedReverseCandidate.refundableCount,
              })
            }}
          </p>
        </div>
      </section>

      <!-- Section 2: Recipient Student -->
      <section class="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3.5">
        <div class="flex items-center gap-2">
          <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">2</span>
          <h2 class="text-[14px] font-bold text-slate-900">{{ t('orders.transferSectionTo') }}</h2>
        </div>

        <DreamDrawerSelect
          v-model="transferForm.toStudentProfileId"
          variant="field"
          :label="t('orders.toStudentLabel')"
          :placeholder="t('orders.selectStudentPlaceholder')"
          :options="studentOptions"
          :error="fieldErrors.toStudentProfileId"
          searchable
        />
      </section>

      <!-- Section 3: Lesson Count & Remark -->
      <section class="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3.5">
        <div class="flex items-center gap-2">
          <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">3</span>
          <h2 class="text-[14px] font-bold text-slate-900">{{ t('orders.transferSectionCount') }}</h2>
        </div>

        <div class="grid grid-cols-2 gap-3">
          <DreamDrawerSelect
            v-model="transferPriceTierValue"
            variant="field"
            :label="t('orders.tierPointsLabel')"
            :placeholder="t('orders.selectTierPlaceholder')"
            :options="transferTierOptions"
            :disabled="isTransferLockedByCandidate"
            :error="fieldErrors.priceTierPoints"
          />
          <DreamFormInput
            v-model="transferForm.lessonCount"
            type="number"
            :max="selectedReverseCandidate?.refundableCount"
            :label="t('orders.transferLessonsLabel')"
          />
        </div>

        <div class="space-y-1.5" :class="isTransferLockedByCandidate ? 'pointer-events-none opacity-60' : ''">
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
          :error="fieldErrors.remark"
        />
      </section>

      <!-- Live Summary Card -->
      <section
        data-testid="transfer-summary-card"
        class="rounded-2xl border border-indigo-200/80 bg-indigo-50/50 p-3.5 space-y-1.5"
      >
        <div class="flex items-center justify-between">
          <span class="text-[12px] font-semibold text-slate-700">{{ t('orders.transferSummaryLessons') }}</span>
          <span class="text-[16px] font-bold text-slate-900">
            {{ effectiveLessonCount }} {{ t('orders.lessonsUnit') }}
          </span>
        </div>
        <div
          v-if="selectedReverseCandidate"
          class="flex items-center justify-between text-[12px] font-semibold text-indigo-900"
        >
          <span>{{ t('orders.transferSummaryMax') }}</span>
          <span>{{ selectedReverseCandidate.refundableCount }} {{ t('orders.lessonsUnit') }}</span>
        </div>
        <div class="flex items-center justify-between text-[12px] font-medium text-slate-700">
          <span>{{ t('orders.tierPointsLabel') }}</span>
          <span>
            {{ formatPriceTierWithPoints(transferForm.priceTierPoints, locale) }}
            <span v-if="transferForm.extraPrepFeePoints > 0" class="font-semibold text-indigo-700">
              +{{ transferForm.extraPrepFeePoints }}
            </span>
          </span>
        </div>
        <p class="pt-1 text-[12px] font-medium leading-relaxed text-slate-600">
          {{ t('orders.transferSummaryInvariantHint') }}
        </p>
      </section>

      <!-- Sticky Bottom CTA Bar -->
      <div class="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div class="mx-auto flex max-w-2xl gap-2.5">
          <DreamButton variant="secondary" type="button" class="flex-1" @click="handleCancel">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            type="submit"
            class="flex-[2]"
            data-testid="submit-transfer-btn"
            :loading="saving"
            :disabled="isOffline"
          >
            {{ t('orders.submitTransferBtn') }}
          </DreamButton>
        </div>
      </div>
    </form>

    <!-- Unsaved Changes Guard Modal -->
    <DreamModal v-model:visible="showLeaveModal" :title="t('unsavedChanges.title')">
      <p class="text-[14px] leading-relaxed text-slate-700">
        {{ t('unsavedChanges.description') }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" @click="cancelLeave">
          {{ t('unsavedChanges.stayBtn') }}
        </DreamButton>
        <DreamButton variant="danger" @click="confirmLeave">
          {{ t('unsavedChanges.leaveBtn') }}
        </DreamButton>
      </template>
    </DreamModal>
  </div>
</template>
