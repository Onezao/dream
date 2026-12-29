<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <DreamBottomSheet
    :visible="open"
    :title="t('orders.renewalEditSheetTitle')"
    :error-message="modalError"
    body-tone="muted"
    @close="handleClose"
  >
    <div v-if="loading" class="py-10 text-center text-[13px] font-medium text-slate-600">
      {{ t('common.loading') }}
    </div>

    <div
      v-else-if="!detail && !modalError"
      class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] font-medium text-rose-700"
    >
      {{ t('orders.renewalLoadFailed') }}
    </div>

    <div v-else class="space-y-3">
      <!-- Quiet current teacher / price row -->
      <div class="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2">
        <div class="min-w-0">
          <div class="text-[12px] font-medium text-slate-600">
            {{ t('orders.renewalCurrentTeacherLabel') }}
          </div>
          <div class="mt-0.5 truncate text-[14px] font-bold text-slate-900">
            {{ currentTeacherName }}
            <span v-if="currentClassName" class="font-medium text-slate-600">
              · {{ currentClassName }}
            </span>
          </div>
        </div>
        <div class="shrink-0 text-right">
          <div class="text-[12px] font-medium text-slate-600">
            {{ t('orders.renewalPriceLabel') }}
          </div>
          <div class="mt-0.5 text-[14px] font-bold text-slate-900">
            {{ priceLabel }}
          </div>
        </div>
      </div>

      <!-- Primary focus: 4-week schedule summary -->
      <section class="rounded-2xl border border-indigo-200/80 bg-indigo-50/50 p-4 space-y-3">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <h3 class="text-[14px] font-bold text-slate-900">
              {{ t('orders.renewalScheduleSectionTitle') }}
            </h3>
            <p class="mt-0.5 text-[12px] font-medium leading-relaxed text-slate-600">
              {{ hasDraft ? t('orders.renewalDraftSlotsHint') : t('orders.renewalHoldSlotsHint') }}
            </p>
          </div>
          <span
            :class="[
              'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-bold',
              hasDraft
                ? 'border-indigo-200 bg-indigo-100 text-indigo-800'
                : 'border-amber-300 bg-amber-100 text-amber-900',
            ]"
          >
            {{ hasDraft ? t('orders.renewalDraftBadge') : t('orders.renewalHoldBadge') }}
          </span>
        </div>

        <div class="grid grid-cols-4 gap-1.5">
          <div
            v-for="week in RENEWAL_WEEKS"
            :key="week"
            class="rounded-xl border border-slate-200 bg-white px-1.5 py-2"
          >
            <div class="text-center text-[11px] font-bold text-slate-600">
              {{ t('orders.renewalWeekLabel', { week }) }}
            </div>
            <div
              v-if="weekLabels(week).length === 0"
              class="mt-1 text-center text-[11px] font-semibold text-rose-600"
            >
              {{ t('orders.renewalWeekEmpty') }}
            </div>
            <div v-else class="mt-1 space-y-0.5">
              <div
                v-for="(label, index) in weekLabels(week)"
                :key="index"
                class="text-center text-[11px] font-semibold leading-tight text-slate-900"
              >
                {{ label }}
              </div>
            </div>
          </div>
        </div>

        <p
          v-if="isTeacherChanged && draftTeacherName"
          class="text-[12px] font-semibold text-indigo-800"
        >
          {{ t('orders.renewalTeacherChangedHint', { teacher: draftTeacherName }) }}
        </p>

        <div
          v-if="hasDraft"
          class="rounded-xl bg-white px-3 py-2 text-[12px] font-semibold text-slate-800"
        >
          {{
            t('orders.renewalSelectedSummary', {
              selected: selectedCount,
              total: totalLessons,
              remaining: remainingLessons,
            })
          }}
        </div>
        <p v-else-if="noHolds" class="text-[12px] font-medium text-slate-600">
          {{ t('orders.renewalNoHolds') }}
        </p>

        <div class="grid gap-2">
          <DreamButton
            v-if="permissions.canEditSchedule"
            variant="secondary"
            block
            :disabled="isOffline"
            @click="goCalendar"
          >
            <span aria-hidden="true">📅</span>
            {{ t('orders.renewalAdjustOnCalendarBtn') }}
          </DreamButton>
          <DreamButton
            v-if="isOneOnOne && permissions.canChangeTeacher"
            variant="secondary"
            block
            :disabled="isOffline"
            @click="goChangeTeacher"
          >
            <span aria-hidden="true">🔍</span>
            {{ t('orders.renewalChangeTeacherBtn') }}
          </DreamButton>
        </div>
      </section>

      <!-- Billing fields -->
      <DreamCard variant="form-section" padding="p-4 space-y-3.5">
        <div class="flex items-center gap-2">
          <span
            class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600"
          >
            2
          </span>
          <h3 class="text-[14px] font-bold text-slate-900">
            {{ t('orders.renewalBillingSectionTitle') }}
          </h3>
        </div>

        <div
          v-if="isPreScheduled && order?.overdueCancelAt"
          data-testid="pre-schedule-edit-deadline"
          class="rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-[12px] font-medium text-amber-900 space-y-0.5"
        >
          <div class="font-bold">
            {{ t('orders.preScheduleDeadlineLabel') }}: {{ formatDeadline(order.overdueCancelAt) }}
          </div>
          <div v-if="isPreScheduledFixed" class="text-[11px]">
            {{ t('orders.preSchedule48hCapNote') }}
          </div>
        </div>

        <p
          v-if="!permissions.canEditBilling"
          class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] font-medium leading-relaxed text-slate-600"
        >
          {{ t('orders.renewalBillingDisabledHint') }}
        </p>

        <DreamFormInput
          v-model="form.lessonCount"
          type="number"
          inputmode="numeric"
          :disabled="!permissions.canEditBilling"
          :label="t('orders.renewalLessonCountLabel')"
          :hint="
            isPreScheduled
              ? t('orders.preScheduleLessonCountHint', { max: effectiveTrialOrderMaxLessons })
              : t('orders.renewalLessonCountHint')
          "
          :error="fieldErrors.lessonCount"
        />

        <label
          v-if="isPreScheduled"
          class="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] font-semibold text-slate-800"
        >
          <input
            v-model="form.hasExtraPrepFee"
            type="checkbox"
            :disabled="!permissions.canEditBilling"
            data-testid="pre-schedule-edit-prep-fee"
            class="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
          />
          <span>{{ t('orders.preSchedulePrepFeeCheckbox') }}</span>
        </label>

        <DreamFormInput
          v-model="form.receivedPoints"
          type="number"
          inputmode="numeric"
          :disabled="!permissions.canEditBilling"
          :label="t('orders.receivedLabel')"
          :hint="expectedHint"
          :error="fieldErrors.receivedPoints"
        />

        <DreamFormInput
          v-if="showForceReason"
          v-model="form.forceReason"
          :maxlength="200"
          :disabled="!permissions.canEditBilling"
          :label="t('orders.renewalForceReasonLabel')"
          :placeholder="t('orders.renewalForceReasonPlaceholder')"
          :hint="t('orders.renewalForceReasonHint')"
          :error="fieldErrors.forceReason"
        />

        <p
          v-if="!isGroup && isTeacherChanged"
          class="rounded-xl border border-indigo-200 bg-indigo-50/60 px-3 py-2 text-[12px] font-medium leading-relaxed text-indigo-900"
        >
          {{ t('orders.renewalTeacherRecalcHint') }}
        </p>
      </DreamCard>
    </div>

    <template #footer>
      <div class="w-full space-y-2">
        <DreamButton
          v-if="canCancelFixedRenewal"
          variant="danger"
          block
          :disabled="loading || isOffline"
          @click="openCancelFixedModal"
        >
          {{ t('orders.renewalCancelFixedBtn') }}
        </DreamButton>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="handleClose">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-[2]"
            :loading="saving"
            :disabled="loading || !detail || isOffline"
            @click="handleSave"
          >
            {{ t('orders.renewalSaveBtn') }}
          </DreamButton>
        </div>
      </div>
    </template>
  </DreamBottomSheet>

  <DreamModal
    v-model:visible="showCancelModal"
    :title="t('orders.renewalCancelFixedTitle')"
    :error-message="cancelModalError"
  >
    <div class="space-y-3">
      <p class="text-[13px] leading-relaxed text-slate-700">
        {{ t('orders.renewalCancelFixedDesc') }}
      </p>
      <DreamFormInput
        v-model="cancelReason"
        :label="t('orders.renewalCancelFixedReasonLabel')"
        :placeholder="t('orders.renewalCancelFixedDefaultReason')"
      />
    </div>
    <template #footer>
      <div class="flex gap-2">
        <DreamButton variant="secondary" class="flex-1" @click="showCancelModal = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          class="flex-1"
          :loading="cancelSaving"
          @click="handleCancelFixedRenewal"
        >
          {{ t('orders.renewalCancelFixedConfirmBtn') }}
        </DreamButton>
      </div>
    </template>
  </DreamModal>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Toast } from 'tdesign-mobile-vue';
import { DreamBottomSheet, DreamButton, DreamCard, DreamFormInput, DreamModal } from '../ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  cancelOrder,
  fetchOrderOperationalLimits,
  getOrderDetail,
  updateAutoRenewalOrder,
  type CourseOrderDto,
  type OrderDetailDto,
} from '../../api/orders';
import { getPublicTeachers, type PublicTeacherCardDto } from '../../api/staff';
import { listClasses, type GroupClassDto } from '../../api/classesCourseware';
import {
  useRenewalDraftStore,
  type RenewalDraft,
} from '../../stores/renewalDraft';
import {
  RENEWAL_WEEKS,
  countDraftSlots,
  draftSlotsToHoldSlots,
  formatRenewalRemaining,
  groupRenewalHoldsByWeek,
  type RenewalSlotDraft,
  type RenewalWeekIndex,
} from '../../utils/renewalSchedule';

const DEFAULT_TRIAL_ORDER_MAX_LESSONS = 50;

const props = defineProps<{
  orderId: string | null;
  open: boolean;
  trialOrderMaxLessons?: number;
}>();

const emit = defineEmits<{
  close: [];
  saved: [order: CourseOrderDto];
}>();

const { t } = useI18n();
const router = useRouter();
const draftStore = useRenewalDraftStore();

const effectiveTrialOrderMaxLessons = ref<number>(
  props.trialOrderMaxLessons ?? DEFAULT_TRIAL_ORDER_MAX_LESSONS
);

watch(
  () => props.trialOrderMaxLessons,
  (next) => {
    if (typeof next === 'number' && Number.isInteger(next) && next >= 1) {
      effectiveTrialOrderMaxLessons.value = next;
    }
  }
);

const detail = ref<OrderDetailDto | null>(null);
const teachers = ref<PublicTeacherCardDto[]>([]);
const classes = ref<GroupClassDto[]>([]);
const loading = ref(false);
const saving = ref(false);
const modalError = ref('');
const fieldErrors = ref<Record<string, string>>({});
const cancelSaving = ref(false);
const cancelModalError = ref('');
const showCancelModal = ref(false);
const cancelReason = ref('');
const isOffline = ref(typeof navigator !== 'undefined' ? !navigator.onLine : false);

const form = reactive({
  lessonCount: 4,
  receivedPoints: 0,
  forceReason: '',
  hasExtraPrepFee: false,
});

const matchingDraft = computed<RenewalDraft | null>(() => {
  const current = draftStore.draft;
  return current && current.orderId === props.orderId ? current : null;
});

const order = computed(() => detail.value?.order ?? null);
const isGroup = computed(() => order.value?.orderKind === 'GROUP');
const isOneOnOne = computed(() => order.value?.orderKind === 'ONE_ON_ONE');
const isPreScheduled = computed(() => order.value?.source === 'PRE_SCHEDULED');
const preScheduleKind = computed(
  () => detail.value?.preScheduleKind ?? order.value?.preScheduleKind ?? 'FIXED'
);
const isPreScheduledFixed = computed(
  () => isPreScheduled.value && preScheduleKind.value === 'FIXED'
);
const isPreScheduledTemp = computed(
  () => isPreScheduled.value && preScheduleKind.value === 'TEMP'
);

function formatDeadline(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}
const permissions = computed(
  () =>
    detail.value?.permissions ?? {
      canEditBilling: false,
      canEditSchedule: false,
      canChangeTeacher: false,
    }
);

const teacherMap = computed(() => {
  const map = new Map<string, PublicTeacherCardDto>();
  for (const teacher of teachers.value) {
    map.set(teacher.id, teacher);
  }
  return map;
});

const currentClass = computed(() => {
  if (!isGroup.value || !order.value?.classId) return null;
  return classes.value.find((item) => item.id === order.value?.classId) ?? null;
});

const currentTeacherId = computed(() => {
  if (isGroup.value) return currentClass.value?.teacherProfileId ?? null;
  return order.value?.intendedTeacherProfileId ?? null;
});

const currentTeacherName = computed(
  () =>
    (currentTeacherId.value && teacherMap.value.get(currentTeacherId.value)?.displayName) ||
    t('orders.renewalTeacherFallback')
);

const currentClassName = computed(() =>
  isGroup.value ? currentClass.value?.name ?? '' : ''
);

const currentPricePoints = computed<number | null>(() => {
  if (isGroup.value) return currentClass.value?.feePointsPerLesson ?? null;
  const teacherId = currentTeacherId.value;
  if (!teacherId) return null;
  return teacherMap.value.get(teacherId)?.priceTierPoints ?? null;
});

const priceLabel = computed(() =>
  currentPricePoints.value === null
    ? '—'
    : t('orders.renewalPriceValue', { points: currentPricePoints.value })
);

const hasDraft = computed(() => Boolean(matchingDraft.value));
const noHolds = computed(
  () => !hasDraft.value && (detail.value?.renewalHolds.length ?? 0) === 0
);

const holdGroups = computed(() =>
  groupRenewalHoldsByWeek(detail.value?.renewalHolds ?? [])
);

const draftGroups = computed<Record<RenewalWeekIndex, RenewalSlotDraft[]>>(() => {
  const groups: Record<RenewalWeekIndex, RenewalSlotDraft[]> = {
    1: [],
    2: [],
    3: [],
    4: [],
  };
  const seen = new Set<string>();
  for (const slot of matchingDraft.value?.slots ?? []) {
    if (!RENEWAL_WEEKS.includes(slot.weekIndex as RenewalWeekIndex)) continue;
    const week = slot.weekIndex as RenewalWeekIndex;
    const key = `${week}|${slot.weekday}|${slot.startSlot}`;
    if (seen.has(key)) continue;
    seen.add(key);
    groups[week].push(slot);
  }
  for (const week of RENEWAL_WEEKS) {
    groups[week].sort(
      (a, b) => a.weekday - b.weekday || a.startSlot - b.startSlot
    );
  }
  return groups;
});

function weekdayLabel(weekday: number): string {
  return t(`orders.renewalWeekdays.${weekday}`);
}

function slotTimeLabel(startSlot: number): string {
  const totalMinutes = startSlot * 30;
  const hours = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const minutes = String(totalMinutes % 60).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function weekLabels(week: RenewalWeekIndex): string[] {
  if (hasDraft.value) {
    return draftGroups.value[week].map(
      (slot) => `${weekdayLabel(slot.weekday)} ${slotTimeLabel(slot.startSlot)}`
    );
  }
  return holdGroups.value[week].map(
    (hold) => `${weekdayLabel(hold.weekday)} ${hold.slotStartAt}`
  );
}

const selectedCount = computed(() => {
  if (matchingDraft.value) {
    return (
      matchingDraft.value.selectedCount ||
      countDraftSlots(matchingDraft.value.slots)
    );
  }
  return RENEWAL_WEEKS.reduce(
    (sum, week) => sum + holdGroups.value[week].length,
    0
  );
});

const totalLessons = computed(() => order.value?.totalLessons ?? 0);
const remainingLessons = computed(() =>
  formatRenewalRemaining(selectedCount.value, totalLessons.value)
);

const expectedPoints = computed<number | null>(() => {
  // Group classes never expose an expected-points calibration.
  if (isGroup.value) return null;

  const draftTeacherId = matchingDraft.value?.teacherProfileId;
  const teacherChanged = Boolean(
    draftTeacherId && draftTeacherId !== order.value?.intendedTeacherProfileId
  );

  let unitPoints: number | null;
  const currentExpected = order.value?.expectedPoints;
  if (teacherChanged) {
    unitPoints = draftTeacherId
      ? teacherMap.value.get(draftTeacherId)?.priceTierPoints ?? null
      : null;
  } else if (currentExpected !== null && currentExpected !== undefined && totalLessons.value > 0) {
    unitPoints =
      isPreScheduled.value && order.value?.hasExtraPrepFee
        ? Math.max(0, currentExpected - 10) / totalLessons.value
        : currentExpected / totalLessons.value;
  } else {
    unitPoints = currentPricePoints.value;
  }

  const lessonCount = Number(form.lessonCount);
  if (
    unitPoints === null ||
    !Number.isFinite(unitPoints) ||
    unitPoints <= 0 ||
    !(lessonCount > 0)
  ) {
    return null;
  }
  const prepFee = isPreScheduled.value && form.hasExtraPrepFee ? 10 : 0;
  return Math.round(unitPoints * lessonCount) + prepFee;
});

const isMismatch = computed(
  () =>
    expectedPoints.value !== null &&
    Number(form.receivedPoints) !== expectedPoints.value
);

const isTeacherChanged = computed(() => {
  if (!matchingDraft.value?.teacherProfileId) return false;
  return matchingDraft.value.teacherProfileId !== order.value?.intendedTeacherProfileId;
});

const draftTeacherName = computed(() => {
  const teacherId = matchingDraft.value?.teacherProfileId;
  if (!teacherId) return '';
  return teacherMap.value.get(teacherId)?.displayName ?? '';
});

const showForceReason = computed(
  () => !isGroup.value && (isMismatch.value || isTeacherChanged.value)
);

const canCancelFixedRenewal = computed(
  () =>
    order.value?.status === 'PENDING_CONFIRM' &&
    permissions.value.canEditBilling
);

const expectedHint = computed(() => {
  if (isGroup.value || expectedPoints.value === null) return '';
  if (isMismatch.value) {
    return t('orders.renewalMismatchHint', { points: expectedPoints.value });
  }
  return t('orders.renewalExpectedHint', { points: expectedPoints.value });
});

function syncFormFromDetail(next: OrderDetailDto): void {
  form.lessonCount = next.order.totalLessons;
  form.receivedPoints = next.order.receivedPoints;
  form.forceReason = next.order.forceSubmitReason ?? '';
  form.hasExtraPrepFee = Boolean(next.order.hasExtraPrepFee);
}

async function loadDetail(): Promise<void> {
  if (!props.orderId) return;
  loading.value = true;
  modalError.value = '';
  fieldErrors.value = {};
  try {
    const [nextDetail, teacherList, classList] = await Promise.all([
      getOrderDetail(props.orderId),
      getPublicTeachers().catch(() => [] as PublicTeacherCardDto[]),
      listClasses().catch(() => [] as GroupClassDto[]),
    ]);
    detail.value = nextDetail;
    teachers.value = teacherList;
    classes.value = classList;
    syncFormFromDetail(nextDetail);
    if (
      nextDetail.order.source === 'PRE_SCHEDULED' &&
      props.trialOrderMaxLessons === undefined
    ) {
      void fetchOrderOperationalLimits()
        .then((limits) => {
          const parsed = Number(limits?.trialOrderMaxLessons);
          effectiveTrialOrderMaxLessons.value =
            Number.isInteger(parsed) && parsed >= 1
              ? parsed
              : DEFAULT_TRIAL_ORDER_MAX_LESSONS;
        })
        .catch(() => {
          effectiveTrialOrderMaxLessons.value = DEFAULT_TRIAL_ORDER_MAX_LESSONS;
        });
    }
  } catch (err) {
    detail.value = null;
    modalError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
  }
}

watch(
  () => [props.open, props.orderId] as const,
  ([open]) => {
    if (open) {
      isOffline.value =
        typeof navigator !== 'undefined' ? !navigator.onLine : false;
      void loadDetail();
    }
  },
  { immediate: true }
);

function handleClose(): void {
  if (props.orderId) {
    draftStore.clearDraft(props.orderId);
  }
  emit('close');
}

function openCancelFixedModal(): void {
  cancelModalError.value = '';
  cancelReason.value = t('orders.renewalCancelFixedDefaultReason');
  showCancelModal.value = true;
}

async function handleCancelFixedRenewal(): Promise<void> {
  const current = order.value;
  if (!current) return;
  cancelSaving.value = true;
  cancelModalError.value = '';
  try {
    const reason =
      cancelReason.value.trim() || t('orders.renewalCancelFixedDefaultReason');
    const cancelled = await cancelOrder(current.id, {
      reason,
      expectedEditVersion: current.editVersion,
      cancelFixedRenewal: true,
    });
    showCancelModal.value = false;
    if (props.orderId) {
      draftStore.clearDraft(props.orderId);
    }
    emit('saved', cancelled);
    emit('close');
  } catch (err) {
    cancelModalError.value = parseApiFormError(err).summary;
  } finally {
    cancelSaving.value = false;
  }
}

function goCalendar(): void {
  const current = order.value;
  if (!current) return;
  const query: Record<string, string> = {
    mode: isGroup.value
      ? 'GROUP'
      : isPreScheduledTemp.value
        ? 'TEMP'
        : 'FIXED',
    renewalOrderId: current.id,
  };
  if (isGroup.value) {
    if (current.classId) query.classId = current.classId;
  } else if (current.intendedTeacherProfileId) {
    query.teacherId = current.intendedTeacherProfileId;
  }
  void router.push({ path: '/calendar', query });
}

function goChangeTeacher(): void {
  const current = order.value;
  if (!current?.studentProfileId) return;
  void router.push({
    path: '/scheduling/availability',
    query: {
      renewalOrderId: current.id,
      studentProfileId: current.studentProfileId,
    },
  });
}

function resolveRenewalError(code?: string, fallback?: string): string {
  if (code === 'ORDER_STATE_CHANGED') {
    return t('orders.renewalErrorStateChanged');
  }
  if (code === 'LESSON_COUNT_TOO_LOW') {
    return t('orders.renewalErrorLessonCountTooLow');
  }
  if (code === 'SLOT_CONFLICT_DETECTED') {
    return t('orders.renewalErrorSlotConflict');
  }
  if (code === 'FORCE_REASON_REQUIRED') {
    return t('orders.renewalErrorForceReasonRequired');
  }
  return fallback || t('orders.renewalErrorGeneric');
}

function validateForm(): boolean {
  const errors: Record<string, string> = {};
  const lessonCount = Number(form.lessonCount);
  const receivedPoints = Number(form.receivedPoints);

  if (isPreScheduled.value) {
    if (!Number.isInteger(lessonCount) || lessonCount < 1) {
      errors.lessonCount = t('orders.preScheduleLessonCountHint', {
        max: effectiveTrialOrderMaxLessons.value,
      });
    }
  } else if (
    !Number.isInteger(lessonCount) ||
    lessonCount < 4 ||
    lessonCount % 4 !== 0
  ) {
    errors.lessonCount = t('orders.renewalLessonCountInvalid');
  }
  if (!Number.isInteger(receivedPoints) || receivedPoints <= 0) {
    errors.receivedPoints = t('orders.renewalReceivedInvalid');
  }
  if (
    isMismatch.value &&
    (!form.forceReason.trim() || form.forceReason.trim().length > 200)
  ) {
    errors.forceReason = t('orders.renewalErrorForceReasonRequired');
  }
  const draftCount = isPreScheduled.value
    ? matchingDraft.value?.preScheduleSlots?.length ?? matchingDraft.value?.slots.length ?? 0
    : matchingDraft.value?.slots.length ?? 0;
  if (matchingDraft.value && draftCount > lessonCount) {
    errors.lessonCount = t('orders.renewalErrorLessonCountTooLow');
  }

  fieldErrors.value = errors;
  return Object.keys(errors).length === 0;
}

async function handleSave(): Promise<void> {
  const current = detail.value;
  if (!current) return;
  modalError.value = '';
  if (!validateForm()) return;

  saving.value = true;
  try {
    const teacherProfileId =
      matchingDraft.value?.teacherProfileId ??
      current.order.intendedTeacherProfileId ??
      undefined;
    const preScheduleSlots = isPreScheduled.value
      ? matchingDraft.value?.preScheduleSlots ??
        current.preScheduleHolds?.map((h) => ({
          lessonDate: h.lessonDate,
          slotStartAt: h.slotStartAt,
        }))
      : undefined;
    const holdSlots =
      !isPreScheduled.value && matchingDraft.value
        ? draftSlotsToHoldSlots(matchingDraft.value)
        : [];
    const updated = await updateAutoRenewalOrder(current.order.id, {
      expectedEditVersion: current.order.editVersion,
      lessonCount: Number(form.lessonCount),
      receivedPoints: Number(form.receivedPoints),
      teacherProfileId,
      holdSlots,
      ...(isPreScheduled.value
        ? {
            hasExtraPrepFee: form.hasExtraPrepFee,
            ...(preScheduleSlots ? { preScheduleSlots } : {}),
          }
        : {}),
      ...(form.forceReason.trim()
        ? { forceReason: form.forceReason.trim() }
        : {}),
    });
    draftStore.clearDraft(current.order.id);
    Toast({ message: t('orders.renewalSaveSuccess'), theme: 'success' });
    emit('saved', updated);
    emit('close');
  } catch (err) {
    const parsed = parseApiFormError(err);
    const message = resolveRenewalError(parsed.code, parsed.summary);
    if (parsed.code === 'ORDER_STATE_CHANGED') {
      await loadDetail();
    }
    modalError.value = message;
    fieldErrors.value = parsed.fieldErrors;
  } finally {
    saving.value = false;
  }
}
</script>
