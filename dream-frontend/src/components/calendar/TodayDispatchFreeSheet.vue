<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  DreamBottomSheet,
  DreamButton,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamFormInput,
  type DreamSelectOption,
} from '../ui';
import StudentVerificationCard from '../orders/StudentVerificationCard.vue';
import QuickTrialBookSheet from '../scheduling/QuickTrialBookSheet.vue';
import Under3hConfirmModal from './Under3hConfirmModal.vue';
import { useUnder3hConfirm } from '../../composables/useUnder3hConfirm';
import { upsertSlotOverride, type TodayDispatchCellDto } from '../../api/calendar';
import {
  quickBookAndOrder,
  searchSchedulingStudentCandidates,
} from '../../api/scheduling';
import { getStudentOrderVerificationSummary } from '../../api/orders';
import { parseApiFormError } from '../../utils/apiError';
import { createControlledStudentPicker } from '../../utils/controlledStudentPicker';
import { buildIdempotencyKey } from '../../utils/idempotencyKey';
import { isExpiredNoLessonSlot } from '../../utils/slotExpiry';
import { formatPriceTierIconOnly } from '../../utils/priceTierDisplay';
import {
  addMinutesToHm,
  getWeekdayLabel,
  hmToMinutes,
} from '../../utils/todayDispatch';

const props = defineProps<{
  visible: boolean;
  cell: TodayDispatchCellDto | null;
  teacherId: string;
  teacherName: string;
  teacherPriceTierPoints: number | null;
  teacherCells: Record<string, TodayDispatchCellDto>;
  isManagedByActor: boolean;
  isAdmin: boolean;
  dayOffset: number;
  currentUtc8Hm: string;
  serverNowMs?: number;
  actorUserId: string;
  studentOptions: DreamSelectOption[];
}>();

const emit = defineEmits<{
  'update:visible': [value: boolean];
  done: [];
}>();

const { t, locale } = useI18n();

const {
  visible: under3hConfirmVisible,
  slots: under3hConfirmSlots,
  requestUnder3hConfirm,
  confirmUnder3h,
  cancelUnder3h,
} = useUnder3hConfirm(() => props.serverNowMs ?? Date.now());

const modalError = ref('');
const submitting = ref(false);
const overrideReason = ref('');
const quickBookMode = ref(false);
const quickTrialVisible = ref(false);
const quickBookStudentId = ref('');
const quickBookCount = ref('1');
const sheetSessionNonce = ref('');

const dynamicOptionsRef = computed(() => props.studentOptions);

const quickBookPicker = createControlledStudentPicker({
  dynamicOptions: dynamicOptionsRef,
  fetchCandidates: async (q: string) => {
    if (!props.cell) return [];
    const count = Math.min(4, Math.max(1, Number(quickBookCount.value) || 1));
    const res = await searchSchedulingStudentCandidates({
      q,
      lessonDate: props.cell.lessonDate,
      slotStartAt: props.cell.slotStartAt,
      count,
    });
    return res.items.slice(0, 10).map((item) => {
      const parts = [t('calendar.quickBookAvailableLessons', { count: item.availableLessonCount })];
      if (item.hasSlotConflict) {
        parts.push(t('calendar.quickBookSlotConflict'));
      }
      return {
        value: item.id,
        label: item.nickname,
        description: parts.join(' · '),
      };
    });
  },
  fetchVerification: getStudentOrderVerificationSummary,
  messages: {
    emptyDynamicGuide: t('orders.studentEmptyGuide'),
    minLengthHint: t('orders.studentSearchMinLength'),
    noMatchText: t('orders.studentSearchNoMatch'),
  },
});

watch(
  () => [props.visible, props.cell?.lessonDate, props.cell?.slotStartAt, props.teacherId],
  () => {
    modalError.value = '';
    overrideReason.value = '';
    quickBookMode.value = false;
    quickBookCount.value = '1';
    quickBookStudentId.value = '';
    sheetSessionNonce.value = props.visible
      ? `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
      : '';
    quickBookPicker.reset();
  }
);

const canMutate = computed(
  () => props.dayOffset >= 0 && (props.isAdmin || props.isManagedByActor)
);

const isSlotPastToday = computed(() => {
  if (!props.cell || props.dayOffset !== 0) return false;
  return hmToMinutes(props.cell.slotStartAt) <= hmToMinutes(props.currentUtc8Hm);
});

const maxConsecutiveOpen = computed(() => {
  if (!props.cell || props.cell.color !== 'GREEN_OPEN') return 1;
  let count = 0;
  let cursor: string | null = props.cell.slotStartAt;
  while (cursor && count < 4) {
    if (props.teacherCells[cursor]?.color !== 'GREEN_OPEN') break;
    count += 1;
    cursor = addMinutesToHm(cursor, 30);
  }
  return Math.max(1, count);
});

const countOptions = computed(() =>
  Array.from({ length: maxConsecutiveOpen.value }, (_, idx) => {
    const n = idx + 1;
    return {
      value: String(n),
      label: t('dispatch.sheet.consecutiveN', { n }),
    };
  })
);

const isExpired = computed(() => {
  if (!props.cell) return false;
  if (props.cell.color === 'GRAY_EXPIRED') return true;
  if (typeof props.serverNowMs === 'number' && Number.isFinite(props.serverNowMs)) {
    return isExpiredNoLessonSlot(props.cell, props.serverNowMs);
  }
  return props.dayOffset < 0 || isSlotPastToday.value;
});

const sheetTitle = computed(() => {
  if (!props.cell) return '';
  if (isExpired.value) {
    if (props.cell.color === 'RED_LEAVE') return t('calendar.expired.leaveTitle');
    if (props.cell.color === 'GRAY_LOCKED') return t('calendar.expired.lockedTitle');
    return t('calendar.expired.title');
  }
  if (props.cell.color === 'RED_LEAVE') return t('dispatch.freeSheet.leaveFreeTitle');
  if (props.cell.color === 'GRAY_LOCKED') return t('dispatch.freeSheet.lockedTitle');
  return t('dispatch.freeSheet.openTitle');
});

const sheetSubtitle = computed(() => {
  if (!props.cell) return '';
  const wd = getWeekdayLabel(props.cell.lessonDate, locale.value);
  const slash = `${Number(props.cell.lessonDate.slice(5, 7))}/${props.cell.lessonDate.slice(8, 10)}`;
  const timeRange = `${wd} ${slash} ${props.cell.slotStartAt}-${props.cell.slotEndAt}`;
  return props.teacherName ? `${timeRange} · ${props.teacherName}` : timeRange;
});

function closeSheet(): void {
  emit('update:visible', false);
}

function openQuickTrial(): void {
  modalError.value = '';
  quickTrialVisible.value = true;
}

function handleQuickTrialSuccess(): void {
  quickTrialVisible.value = false;
  closeSheet();
  emit('done');
}

function enterQuickBook(): void {
  modalError.value = '';
  quickBookMode.value = true;
  quickBookPicker.reset();
  const firstId = props.studentOptions[0]?.value ? String(props.studentOptions[0].value) : '';
  quickBookStudentId.value = firstId;
  if (firstId) {
    void quickBookPicker.handleSelectStudent(firstId);
  }
}

async function handleOverride(action: 'CANCEL_LEAVE' | 'UNLOCK' | 'LOCK'): Promise<void> {
  if (!props.cell || !canMutate.value || isExpired.value) return;
  submitting.value = true;
  modalError.value = '';
  try {
    await upsertSlotOverride({
      teacherId: props.teacherId,
      lessonDate: props.cell.lessonDate,
      slotStartAt: props.cell.slotStartAt,
      action,
      reason:
        overrideReason.value.trim() ||
        (action === 'LOCK' ? t('dispatch.freeSheet.confirmLockReason') : undefined),
    });
    closeSheet();
    emit('done');
  } catch (err: unknown) {
    modalError.value = parseApiFormError(err).summary;
  } finally {
    submitting.value = false;
  }
}

async function performQuickBookSubmit(count: number): Promise<void> {
  if (!props.cell) return;
  submitting.value = true;
  modalError.value = '';
  try {
    const cell = props.cell;
    const nonce = sheetSessionNonce.value || Date.now().toString(36);
    const idempotencyKey = buildIdempotencyKey('qbd', [
      props.actorUserId || 'usr',
      props.teacherId,
      quickBookStudentId.value,
      cell.lessonDate,
      cell.slotStartAt,
      count,
      nonce,
    ]);
    await quickBookAndOrder({
      studentProfileId: quickBookStudentId.value,
      teacherId: props.teacherId,
      lessonDate: cell.lessonDate,
      slotStartAt: cell.slotStartAt,
      count,
      idempotencyKey,
    });
    closeSheet();
    emit('done');
  } catch (err: unknown) {
    modalError.value = parseApiFormError(err).summary;
  } finally {
    submitting.value = false;
  }
}

function handleQuickBookSubmit(): void {
  if (!props.cell || !canMutate.value || isExpired.value) return;
  if (!quickBookStudentId.value) {
    modalError.value = t('calendar.selectStudent');
    return;
  }
  const count = Number(quickBookCount.value);
  if (!Number.isInteger(count) || count < 1 || count > 4) {
    modalError.value = t('calendar.quickBookCountLabel');
    return;
  }
  const cell = props.cell;
  const rawSlots = Array.from({ length: count }, (_, idx) => {
    const start =
      idx === 0
        ? cell.slotStartAt
        : addMinutesToHm(cell.slotStartAt, idx * 30) ?? cell.slotStartAt;
    const end = addMinutesToHm(cell.slotStartAt, (idx + 1) * 30) ?? undefined;
    return { lessonDate: cell.lessonDate, slotStartAt: start, slotEndAt: end };
  });
  requestUnder3hConfirm(rawSlots, () => {
    void performQuickBookSubmit(count);
  });
}
</script>

<template>
  <DreamBottomSheet
    :visible="visible"
    :title="sheetTitle"
    :subtitle="sheetSubtitle"
    :error-message="modalError"
    @update:visible="(val) => emit('update:visible', val)"
  >
    <div v-if="cell" class="space-y-3">
      <!-- Expired / Past Read-Only (zero action buttons) -->
      <template v-if="isExpired">
        <div
          data-testid="dispatch-expired-readonly-sheet"
          class="rounded-xl border border-slate-200 bg-slate-100 p-3 text-[13px] font-medium leading-relaxed text-slate-600"
        >
          {{
            cell.color === 'RED_LEAVE'
              ? t('calendar.expired.leaveBody')
              : cell.color === 'GRAY_LOCKED'
                ? t('calendar.expired.lockedBody')
                : t('calendar.expired.body')
          }}
        </div>
      </template>

      <!-- RED_LEAVE -->
      <template v-else-if="cell.color === 'RED_LEAVE'">
        <div class="rounded-xl border border-rose-200 bg-rose-50 p-3 text-[12px] font-medium leading-relaxed text-rose-800">
          <div class="font-bold text-rose-900">{{ teacherName }}</div>
          <p class="mt-1">{{ t('dispatch.freeSheet.leaveFreeDesc') }}</p>
        </div>
        <p v-if="!canMutate" class="text-[12px] font-semibold text-slate-600">
          {{ t('dispatch.freeSheet.readonlyDesc') }}
        </p>
        <DreamButton
          v-else
          variant="primary"
          block
          :disabled="isExpired"
          :loading="submitting"
          @click="handleOverride('CANCEL_LEAVE')"
        >
          {{ t('dispatch.freeSheet.restoreLeaveBtn') }}
        </DreamButton>
      </template>

      <!-- GRAY_LOCKED -->
      <template v-else-if="cell.color === 'GRAY_LOCKED'">
        <div class="rounded-xl border border-slate-300 bg-slate-50/70 p-3 text-[12px] font-medium leading-relaxed text-slate-700">
          <div class="text-[14px] font-bold text-slate-900">{{ teacherName }}</div>
          <p class="mt-1">{{ t('dispatch.freeSheet.lockedDesc') }}</p>
        </div>
        <div
          data-testid="dispatch-closed-slot-income-hint"
          class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-medium leading-relaxed text-amber-900"
        >
          {{ t('dispatch.freeSheet.closedSlotIncomeHint') }}
        </div>
        <p v-if="!canMutate" class="text-[12px] font-semibold text-slate-600">
          {{ t('dispatch.freeSheet.readonlyDesc') }}
        </p>
        <DreamButton
          v-else
          variant="primary"
          block
          :disabled="isExpired"
          :loading="submitting"
          @click="handleOverride('UNLOCK')"
        >
          {{ t('dispatch.freeSheet.unlockBtn') }}
        </DreamButton>
      </template>

      <!-- GREEN_OPEN -->
      <template v-else-if="cell.color === 'GREEN_OPEN'">
        <div class="rounded-xl border border-slate-300 bg-slate-50/70 p-3">
          <div class="text-[14px] font-bold text-slate-900">
            {{ teacherName }}
            <span v-if="teacherPriceTierPoints !== null" class="ml-1 text-[12px] font-semibold text-slate-600">
              ({{ formatPriceTierIconOnly(teacherPriceTierPoints) }})
            </span>
          </div>
          <p class="mt-1 text-[12px] font-medium text-slate-600">
            {{ t('dispatch.freeSheet.openDesc') }}
          </p>
        </div>

        <p v-if="!canMutate" class="text-[12px] font-semibold text-slate-600">
          {{ t('dispatch.freeSheet.readonlyDesc') }}
        </p>

        <div v-if="!canMutate && !isExpired" class="pt-1">
          <DreamButton
            variant="secondary"
            block
            data-testid="dispatch-open-quick-trial-blocked-btn"
            @click="openQuickTrial"
          >
            {{ t('quickTrial.title') }}
          </DreamButton>
        </div>

        <template v-else-if="!quickBookMode">
          <p
            v-if="isSlotPastToday"
            data-testid="free-sheet-past-warning"
            class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-semibold text-amber-900"
          >
            {{ t('dispatch.freeSheet.quickBookStartedDisabled') }}
          </p>

          <div class="space-y-2">
            <DreamButton
              variant="primary"
              block
              :disabled="isSlotPastToday || submitting"
              @click="enterQuickBook"
            >
              {{ t('dispatch.freeSheet.quickBookBtn') }}
            </DreamButton>
            <DreamButton
              variant="secondary"
              block
              :disabled="isSlotPastToday || submitting"
              data-testid="dispatch-open-quick-trial-btn"
              @click="openQuickTrial"
            >
              {{ t('quickTrial.openEntryBtn') }}
            </DreamButton>
            <DreamFormInput
              v-model="overrideReason"
              :placeholder="t('calendar.overrideReasonLabel')"
            />
            <DreamButton
              variant="secondary"
              block
              :disabled="isExpired"
              :loading="submitting"
              @click="handleOverride('LOCK')"
            >
              {{ t('dispatch.freeSheet.lockSlotBtn') }}
            </DreamButton>
          </div>
        </template>

        <template v-else>
          <div class="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <DreamDrawerSelect
              v-model="quickBookStudentId"
              variant="field"
              :label="t('calendar.selectStudent')"
              :placeholder="t('calendar.selectStudent')"
              :title="t('calendar.selectStudent')"
              :options="quickBookPicker.activeOptions.value"
              :selected-label-fallback="quickBookPicker.selectedLabel.value"
              :search-hint="quickBookPicker.searchHint.value"
              :search-loading="quickBookPicker.searchLoading.value"
              :empty-text="quickBookPicker.emptyText.value"
              :search-placeholder="t('orders.studentSearchPlaceholder')"
              searchable
              remote-search
              @search="quickBookPicker.handleSearchChange"
              @change="(val) => quickBookPicker.handleSelectStudent(String(val))"
            />
            <StudentVerificationCard
              :visible="Boolean(quickBookStudentId)"
              :summary="quickBookPicker.verificationSummary.value"
              :loading="quickBookPicker.verificationLoading.value"
              :error="quickBookPicker.verificationError.value"
            />
            <div class="space-y-1">
              <div class="text-[12px] font-bold text-slate-700">
                {{ t('calendar.quickBookCountLabel') }}
              </div>
              <DreamFilterPills
                v-model="quickBookCount"
                :options="countOptions"
                size="sm"
              />
            </div>
            <div class="flex gap-2">
              <DreamButton
                variant="secondary"
                class="flex-1"
                :disabled="submitting"
                @click="quickBookMode = false"
              >
                {{ t('common.cancel') }}
              </DreamButton>
              <DreamButton
                variant="primary"
                class="flex-1"
                :loading="submitting"
                :disabled="isSlotPastToday || !quickBookStudentId"
                @click="handleQuickBookSubmit"
              >
                {{ t('common.confirm') }}
              </DreamButton>
            </div>
          </div>
        </template>
      </template>
    </div>
  </DreamBottomSheet>

  <Under3hConfirmModal
    v-model:visible="under3hConfirmVisible"
    :slots="under3hConfirmSlots"
    @confirm="confirmUnder3h"
    @cancel="cancelUnder3h"
  />

  <QuickTrialBookSheet
    v-if="cell"
    v-model:visible="quickTrialVisible"
    entry-source="TODAY_DISPATCH"
    :teacher-id="teacherId"
    :teacher-display-name="teacherName"
    :effective-price-tier-points="teacherPriceTierPoints"
    :lesson-date="cell.lessonDate"
    :slot-start-at="cell.slotStartAt"
    :max-consecutive-open-slots="maxConsecutiveOpen"
    :can-pre-schedule-hold="isAdmin || isManagedByActor"
    :is-cross-group-blocked="!isAdmin && !isManagedByActor"
    @success="handleQuickTrialSuccess"
  />
</template>
