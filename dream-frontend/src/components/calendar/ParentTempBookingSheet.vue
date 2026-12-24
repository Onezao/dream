<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <DreamBottomSheet
    :visible="visible"
    :title="t('calendar.parentBooking.sheetTitle')"
    :subtitle="subtitleText"
    :error-message="errorMessage"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="space-y-3.5">
      <p class="text-[12px] font-medium text-slate-600">
        {{ t('calendar.parentBooking.windowHint') }}
      </p>

      <!-- Price Tier Section -->
      <div v-if="isLockedTeacher" class="rounded-xl border border-indigo-100 bg-indigo-50/70 px-3 py-2 text-[12px] font-semibold text-indigo-800">
        {{
          t('calendar.parentBooking.lockedTierInfo', {
            points: effectivePriceTier ?? '-',
            count: currentTierCredits,
          })
        }}
      </div>

      <div v-else class="space-y-1.5">
        <div class="text-[12px] font-semibold text-slate-700">
          {{ t('calendar.parentBooking.priceTierLabel') }}
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="tier in tierOptions"
            :key="tier"
            type="button"
            :data-testid="`parent-booking-tier-${tier}`"
            :class="[
              'rounded-full border px-3 py-1 text-[12px] transition',
              selectedPriceTier === tier
                ? 'border-slate-900 bg-slate-900 font-semibold text-white'
                : 'border-slate-200 bg-white font-medium text-slate-700 hover:bg-slate-50',
            ]"
            @click="selectedPriceTier = tier"
          >
            {{
              (tiersByPrice[String(tier)] ?? 0) > 0
                ? t('calendar.parentBooking.tierOption', {
                    points: tier,
                    count: tiersByPrice[String(tier)] ?? 0,
                  })
                : t('calendar.parentBooking.tierOptionEmpty', { points: tier })
            }}
          </button>
        </div>
      </div>

      <!-- Consecutive Duration (1..4) -->
      <div class="space-y-1.5">
        <div class="text-[12px] font-semibold text-slate-700">
          {{ t('calendar.parentBooking.durationLabel') }}
        </div>
        <div class="grid grid-cols-2 gap-2">
          <button
            v-for="opt in durationOptions"
            :key="opt.count"
            type="button"
            :data-testid="`parent-booking-duration-${opt.count}`"
            :disabled="!opt.available"
            :class="[
              'rounded-xl border px-3 py-2 text-left text-[12px] transition',
              !opt.available
                ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-500 opacity-70'
                : selectedCount === opt.count
                  ? 'border-indigo-600 bg-indigo-50 font-semibold text-indigo-900 ring-1 ring-indigo-600'
                  : 'border-slate-200 bg-white font-medium text-slate-700 hover:border-indigo-300',
            ]"
            @click="selectedCount = opt.count"
          >
            {{ opt.label }}
          </button>
        </div>
      </div>

      <!-- Smart Teacher Filter (Student Week Grid Mode Only) -->
      <div v-if="!isLockedTeacher" class="space-y-1.5">
        <div class="text-[12px] font-semibold text-slate-700">
          {{ t('calendar.parentBooking.teacherFilterLabel') }}
        </div>
        <div
          v-if="loadingTeachers"
          class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-center text-[12px] text-slate-500"
        >
          {{ t('calendar.parentBooking.loadingTeachers') }}
        </div>
        <div
          v-else-if="matchingTeachers.length === 0"
          data-testid="parent-booking-no-teachers"
          class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-center text-[12px] text-slate-600"
        >
          {{ t('calendar.parentBooking.noMatchingTeachers') }}
        </div>
        <div v-else class="max-h-44 space-y-1.5 overflow-y-auto pr-0.5">
          <button
            v-for="teacher in matchingTeachers"
            :key="teacher.teacherId"
            type="button"
            :data-testid="`parent-booking-teacher-${teacher.teacherId}`"
            :class="[
              'flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition',
              selectedTeacherId === teacher.teacherId
                ? 'border-indigo-600 bg-indigo-50 ring-1 ring-indigo-600'
                : 'border-slate-200 bg-white hover:border-indigo-300',
            ]"
            @click="selectedTeacherId = teacher.teacherId"
          >
            <span class="flex min-w-0 items-center gap-2">
              <span class="truncate text-[13px] font-bold text-slate-900">
                {{ teacher.displayName }}
              </span>
              <span
                v-if="teacher.taughtBefore"
                class="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800"
              >
                {{ t('calendar.parentBooking.taughtBeforeBadge') }}
              </span>
            </span>
            <span class="shrink-0 text-[11px] font-semibold text-indigo-700">
              {{ selectedPriceTier ?? teacher.priceTierPoints }} Pts
            </span>
          </button>
        </div>
      </div>

      <!-- Insufficient Credits -> Monitor Contact Prompt -->
      <div
        v-if="!hasMatchingCredits"
        data-testid="parent-booking-no-credits"
        role="alert"
        class="space-y-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[12px] font-semibold text-amber-900"
      >
        <p>
          {{
            effectivePriceTier !== null
              ? t('calendar.parentBooking.noMatchingCreditsPrompt', { points: effectivePriceTier })
              : t('calendar.parentBooking.noAnyCreditsPrompt')
          }}
        </p>
        <DreamButton
          variant="secondary"
          size="sm"
          data-testid="parent-booking-contact-monitor-btn"
          @click="monitorContactVisible = true"
        >
          {{ t('calendar.parentBooking.contactMonitorBtn') }}
        </DreamButton>
      </div>

      <!-- Submit Action -->
      <div class="pt-1">
        <DreamButton
          variant="primary"
          class="w-full"
          data-testid="parent-booking-submit-btn"
          :disabled="!canSubmit || submitting"
          @click="handleSubmit"
        >
          {{
            submitting
              ? t('calendar.parentBooking.submittingBtn')
              : t('calendar.parentBooking.submitBtn', { count: selectedCount })
          }}
        </DreamButton>
      </div>
    </div>

    <MonitorContactSheet
      v-model:visible="monitorContactVisible"
      :monitor-profile-id="monitorContactInfo?.monitorProfileId ?? null"
      :qr-key="monitorContactInfo?.monitorWechatQrKey ?? null"
      :monitor-name="monitorContactInfo?.monitorDisplayName ?? null"
    />
  </DreamBottomSheet>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { CalendarGridCellDto, StudentUnscheduledSummaryItem } from '../../api/calendar';
import {
  getAvailabilityBoard,
  getAvailabilityContexts,
  submitSchedulingBatch,
  type AvailabilityTeacherSummary,
} from '../../api/scheduling';
import { fetchParentHomeFeed } from '../../api/workspace';
import { useAuthStore } from '../../stores/auth';
import { parseApiFormError } from '../../utils/apiError';
import { buildIdempotencyKey } from '../../utils/idempotencyKey';
import { hmToSlotIndex, slotIndexToHm } from '../../utils/schedulingStep2';
import { DreamBottomSheet, DreamButton } from '../ui';
import MonitorContactSheet from '../workspace/MonitorContactSheet.vue';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    studentProfileId: string;
    studentName?: string;
    lessonDate: string;
    slotStartAt: string;
    dayCells?: Record<string, CalendarGridCellDto>;
    unscheduledSummary?: StudentUnscheduledSummaryItem[];
    lockedTeacherId?: string | null;
    lockedTeacherName?: string | null;
    lockedDatePriceTier?: number | null;
    lockedMonitorProfileId?: string | null;
  }>(),
  {
    studentName: '',
    dayCells: () => ({}),
    unscheduledSummary: () => [],
    lockedTeacherId: null,
    lockedTeacherName: null,
    lockedDatePriceTier: null,
    lockedMonitorProfileId: null,
  }
);

const emit = defineEmits<{
  'update:visible': [value: boolean];
  booked: [flashKeys: string[]];
}>();

const { t } = useI18n();
const authStore = useAuthStore();

const selectedPriceTier = ref<number | null>(null);
const selectedCount = ref<1 | 2 | 3 | 4>(1);
const selectedTeacherId = ref('');
const tiersByPrice = ref<Record<string, number>>({});
const activePriceTiers = ref<number[]>([]);
const boardTeachers = ref<AvailabilityTeacherSummary[]>([]);
const loadingTeachers = ref(false);
const submitting = ref(false);
const errorMessage = ref('');
const monitorContactVisible = ref(false);
const monitorContactInfo = ref<{
  monitorProfileId: string | null;
  monitorWechatQrKey: string | null;
  monitorDisplayName: string | null;
} | null>(null);

const isLockedTeacher = computed(() => Boolean(props.lockedTeacherId));

const effectivePriceTier = computed<number | null>(() => {
  if (isLockedTeacher.value) {
    return props.lockedDatePriceTier ?? null;
  }
  return selectedPriceTier.value;
});

const subtitleText = computed(() => {
  const parts = [props.lockedTeacherName || props.studentName, props.lessonDate, props.slotStartAt];
  return parts.filter(Boolean).join(' · ');
});

const tierOptions = computed<number[]>(() => {
  const set = new Set<number>();
  for (const tier of activePriceTiers.value) {
    if (Number.isFinite(tier) && tier > 0) set.add(tier);
  }
  for (const [k, count] of Object.entries(tiersByPrice.value)) {
    const num = Number(k);
    if (Number.isFinite(num) && num > 0 && count > 0) set.add(num);
  }
  return Array.from(set).sort((a, b) => a - b);
});

const currentTierCredits = computed(() => {
  if (effectivePriceTier.value === null) return 0;
  return tiersByPrice.value[String(effectivePriceTier.value)] ?? 0;
});

const hasMatchingCredits = computed(() => {
  if (effectivePriceTier.value === null) return false;
  return currentTierCredits.value >= selectedCount.value;
});

function buildSlotHms(startAt: string, count: number): string[] {
  const startIdx = hmToSlotIndex(startAt);
  if (startIdx < 0) return [];
  const hms: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const idx = startIdx + i;
    if (idx >= 48) return [];
    hms.push(slotIndexToHm(idx));
  }
  return hms;
}

const durationOptions = computed(() => {
  return ([1, 2, 3, 4] as const).map((count) => {
    const hms = buildSlotHms(props.slotStartAt, count);
    if (hms.length < count) {
      return {
        count,
        available: false,
        label: isLockedTeacher.value
          ? t('calendar.parentBooking.durationBlockedTeacher', { count })
          : t('calendar.parentBooking.durationBlockedStudent', { count }),
      };
    }

    let available = true;
    for (const hm of hms) {
      const cell = props.dayCells[hm];
      if (cell?.color === 'GRAY_EXPIRED') {
        available = false;
        break;
      }
      if (isLockedTeacher.value) {
        if (cell?.color !== 'GREEN_OPEN') {
          available = false;
          break;
        }
      } else if (
        cell &&
        (cell.color !== 'GRAY_OFF' ||
          Boolean(cell.timeslotId) ||
          Boolean(cell.isReadOnly) ||
          Boolean(cell.conflictReason))
      ) {
        available = false;
        break;
      }
    }

    const lastIdx = hmToSlotIndex(hms[hms.length - 1]);
    const endAt = lastIdx + 1 < 48 ? slotIndexToHm(lastIdx + 1) : '24:00';
    const range = `${hms[0]}-${endAt}`;

    return {
      count,
      available,
      label: available
        ? t('calendar.parentBooking.durationOption', { count, range })
        : isLockedTeacher.value
          ? t('calendar.parentBooking.durationBlockedTeacher', { count })
          : t('calendar.parentBooking.durationBlockedStudent', { count }),
    };
  });
});

const requiredSlotHms = computed(() => buildSlotHms(props.slotStartAt, selectedCount.value));

const matchingTeachers = computed(() => {
  if (isLockedTeacher.value || !props.lessonDate || requiredSlotHms.value.length === 0) {
    return [];
  }
  return boardTeachers.value
    .filter((teacher) => {
      const daySlots = teacher.availableByDate[props.lessonDate] ?? [];
      const set = new Set(daySlots);
      return requiredSlotHms.value.every((hm) => set.has(hm));
    })
    .slice()
    .sort((a, b) => Number(b.taughtBefore) - Number(a.taughtBefore) || b.matchScore - a.matchScore);
});

const canSubmit = computed(() => {
  if (!props.studentProfileId || !props.lessonDate || requiredSlotHms.value.length === 0) {
    return false;
  }
  if (!hasMatchingCredits.value) return false;
  if (isLockedTeacher.value) return Boolean(props.lockedTeacherId);
  return Boolean(selectedTeacherId.value) && matchingTeachers.value.some((tItem) => tItem.teacherId === selectedTeacherId.value);
});

async function loadInitialContext(): Promise<void> {
  const fallbackMap: Record<string, number> = {};
  for (const item of props.unscheduledSummary) {
    fallbackMap[String(item.priceTierPoints)] =
      (fallbackMap[String(item.priceTierPoints)] ?? 0) + item.count;
  }
  tiersByPrice.value = fallbackMap;

  try {
    const contexts = await getAvailabilityContexts();
    activePriceTiers.value = contexts.activePriceTiers ?? [];
    const matched = contexts.students.find((s) => s.id === props.studentProfileId);
    if (matched) {
      tiersByPrice.value = matched.tiersByPrice;
    }
  } catch {
    // Keep fallback from unscheduledSummary
  }

  if (!isLockedTeacher.value) {
    const firstWithCredits = tierOptions.value.find(
      (tier) => (tiersByPrice.value[String(tier)] ?? 0) > 0
    );
    selectedPriceTier.value = firstWithCredits ?? tierOptions.value[0] ?? null;
  }

  // Preload monitor contact in case student lacks credits
  try {
    const feed = await fetchParentHomeFeed({ studentProfileId: props.studentProfileId });
    if (feed.emptyCourseMonitorContact) {
      monitorContactInfo.value = feed.emptyCourseMonitorContact;
    } else if (feed.courseCard?.monitorProfileId) {
      monitorContactInfo.value = {
        monitorProfileId: feed.courseCard.monitorProfileId,
        monitorWechatQrKey: feed.courseCard.monitorWechatQrKey,
        monitorDisplayName: null,
      };
    } else if (feed.reminderCard?.monitorProfileId) {
      monitorContactInfo.value = {
        monitorProfileId: feed.reminderCard.monitorProfileId,
        monitorWechatQrKey: feed.reminderCard.monitorWechatQrKey,
        monitorDisplayName: null,
      };
    }
  } catch {
    if (props.lockedMonitorProfileId) {
      monitorContactInfo.value = {
        monitorProfileId: props.lockedMonitorProfileId,
        monitorWechatQrKey: null,
        monitorDisplayName: null,
      };
    }
  }
}

async function loadAvailableTeachers(): Promise<void> {
  if (isLockedTeacher.value || !props.visible || !props.lessonDate || selectedPriceTier.value === null) {
    boardTeachers.value = [];
    return;
  }
  loadingTeachers.value = true;
  try {
    const board = await getAvailabilityBoard({
      studentProfileId: props.studentProfileId,
      mode: 'TEMP',
      dateFrom: props.lessonDate,
      dateTo: props.lessonDate,
      priceTier: selectedPriceTier.value,
    });
    boardTeachers.value = board.teachers;
  } catch {
    boardTeachers.value = [];
  } finally {
    loadingTeachers.value = false;
  }
}

watch(
  () => props.visible,
  async (visible) => {
    if (!visible) return;
    errorMessage.value = '';
    selectedCount.value = 1;
    selectedTeacherId.value = props.lockedTeacherId ?? '';
    await loadInitialContext();
    if (!isLockedTeacher.value) {
      await loadAvailableTeachers();
    }
  }
);

watch(selectedPriceTier, () => {
  if (props.visible && !isLockedTeacher.value) {
    void loadAvailableTeachers();
  }
});

watch(matchingTeachers, (list) => {
  if (isLockedTeacher.value) return;
  if (list.length === 0) {
    selectedTeacherId.value = '';
  } else if (!list.some((item) => item.teacherId === selectedTeacherId.value)) {
    selectedTeacherId.value = list[0].teacherId;
  }
});

async function handleSubmit(): Promise<void> {
  if (!canSubmit.value) return;
  const teacherId = isLockedTeacher.value ? props.lockedTeacherId! : selectedTeacherId.value;
  const slots = requiredSlotHms.value.map((hm) => ({
    lessonDate: props.lessonDate,
    slotStartAt: hm,
  }));
  const flashKeys = slots.map((s) => `${s.lessonDate}|${s.slotStartAt}`);
  const idempotencyKey = buildIdempotencyKey('ptemp', [
    authStore.userInfo?.id ?? 'usr',
    teacherId,
    props.lessonDate,
    props.slotStartAt,
    selectedCount.value,
    Date.now(),
  ]);

  submitting.value = true;
  errorMessage.value = '';
  try {
    await submitSchedulingBatch({
      mode: 'TEMP_1V1',
      teacherId,
      studentProfileId: props.studentProfileId,
      priceTierPoints: effectivePriceTier.value ?? undefined,
      slots,
      idempotencyKey,
    });
    emit('booked', flashKeys);
    emit('update:visible', false);
  } catch (err: unknown) {
    errorMessage.value = parseApiFormError(err).summary;
  } finally {
    submitting.value = false;
  }
}
</script>
