<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { DreamButton, DreamModal } from '../ui';
import type { Under3hSlot } from '../../composables/useUnder3hConfirm';
import { getWeekdayIso } from '../../utils/schedulingStep2';
import { addMinutesToHm } from '../../utils/todayDispatch';

const props = defineProps<{
  visible: boolean;
  slots: Under3hSlot[];
}>();

const emit = defineEmits<{
  'update:visible': [value: boolean];
  confirm: [];
  cancel: [];
}>();

const { t, tm, locale } = useI18n();

function formatSlotRange(slot: Under3hSlot): string {
  const isoDay = getWeekdayIso(slot.lessonDate);
  const weekdayShortList = tm('scheduling.weekdaysShort') as string[];
  const weekdayLabel = Array.isArray(weekdayShortList) ? (weekdayShortList[isoDay - 1] ?? '') : '';
  const mmDd = slot.lessonDate.slice(5, 10);
  const displayWeekday = locale.value.toLowerCase().startsWith('en')
    ? weekdayLabel
    : `周${weekdayLabel}`;
  const endHm = slot.slotEndAt ?? addMinutesToHm(slot.slotStartAt, 30);
  const timeText = endHm ? `${slot.slotStartAt}-${endHm}` : slot.slotStartAt;
  return `${mmDd} (${displayWeekday}) ${timeText}`;
}

function handleCancel(): void {
  emit('update:visible', false);
  emit('cancel');
}

function handleVisibleChange(nextVisible: boolean): void {
  if (!nextVisible) {
    handleCancel();
  }
}

function handleConfirm(): void {
  emit('update:visible', false);
  emit('confirm');
}
</script>

<template>
  <DreamModal
    :visible="props.visible"
    :title="t('calendar.nearStartConfirm.title')"
    @update:visible="handleVisibleChange"
  >
    <div
      data-testid="under3h-confirm-modal"
      class="space-y-3 text-[13px] leading-relaxed text-slate-700"
    >
      <p>{{ t('calendar.nearStartConfirm.body') }}</p>
      <div>
        <p class="mb-1.5 text-[12px] font-semibold text-slate-600">
          {{ t('calendar.nearStartConfirm.slotsLabel', { count: props.slots.length }) }}
        </p>
        <ul class="space-y-1 rounded-xl border border-amber-200 bg-amber-50/70 p-2">
          <li
            v-for="slot in props.slots"
            :key="`${slot.lessonDate}|${slot.slotStartAt}`"
            class="rounded-lg bg-white/80 px-2.5 py-1.5 font-mono text-[12px] font-medium text-amber-900"
          >
            {{ formatSlotRange(slot) }}
          </li>
        </ul>
      </div>
    </div>

    <template #footer>
      <div class="flex gap-2">
        <DreamButton
          variant="secondary"
          class="flex-1"
          data-testid="under3h-cancel-btn"
          @click="handleCancel"
        >
          {{ t('calendar.nearStartConfirm.cancel') }}
        </DreamButton>
        <DreamButton
          variant="primary"
          class="flex-1"
          data-testid="under3h-confirm-btn"
          @click="handleConfirm"
        >
          {{ t('calendar.nearStartConfirm.confirm') }}
        </DreamButton>
      </div>
    </template>
  </DreamModal>
</template>
