<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <DreamBottomSheet
    :visible="visible"
    :title="t('calendar.groupClass.makeupDrawerTitle')"
    :subtitle="className"
    :error-message="errorMessage"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="space-y-3">
      <div
        v-if="!leadTeacherId"
        data-testid="group-makeup-no-lead-teacher"
        class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[12px] font-medium text-amber-800"
      >
        {{ t('calendar.groupClass.makeupNoLeadTeacher') }}
      </div>
      <div
        v-else
        class="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-2.5 text-[12px] text-indigo-900"
      >
        <p class="font-semibold">
          {{
            t('calendar.groupClass.makeupDrawerHint', {
              className,
              teacherName: leadTeacherName || '-',
            })
          }}
        </p>
        <p class="font-medium">
          {{
            t('calendar.groupClass.makeupSlotLabel', {
              date: lessonDate,
              start: slotStartAt,
              end: slotEndAt,
            })
          }}
        </p>
        <p class="font-medium text-indigo-800">
          {{ t('calendar.groupClass.makeupRemainingLabel', { count: unscheduledCount }) }}
        </p>
      </div>

      <div class="flex gap-2">
        <DreamButton
          variant="secondary"
          class="flex-1"
          :disabled="submitting"
          @click="emit('update:visible', false)"
        >
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="primary"
          class="flex-1"
          data-testid="group-makeup-submit-btn"
          :disabled="submitting || !leadTeacherId || unscheduledCount < 1"
          @click="handleSubmit"
        >
          {{ t('calendar.groupClass.makeupSubmitBtn') }}
        </DreamButton>
      </div>
    </div>
  </DreamBottomSheet>

  <Under3hConfirmModal
    v-model:visible="under3hConfirmVisible"
    :slots="under3hConfirmSlots"
    @confirm="confirmUnder3h"
    @cancel="cancelUnder3h"
  />
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { DreamBottomSheet, DreamButton } from '../ui';
import Under3hConfirmModal from './Under3hConfirmModal.vue';
import { useUnder3hConfirm } from '../../composables/useUnder3hConfirm';
import { submitSchedulingBatch } from '../../api/scheduling';
import { parseApiFormError } from '../../utils/apiError';

const props = defineProps<{
  visible: boolean;
  classId: string;
  className: string;
  leadTeacherId: string | null;
  leadTeacherName: string | null;
  unscheduledCount: number;
  lessonDate: string;
  slotStartAt: string;
  serverNowMs?: number;
}>();

const emit = defineEmits<{
  'update:visible': [value: boolean];
  done: [flashKey: string];
}>();

const { t } = useI18n();
const submitting = ref(false);
const errorMessage = ref('');

const slotEndAt = computed(() => {
  const [hhStr, mmStr] = props.slotStartAt.split(':');
  const hh = Number(hhStr);
  const mm = Number(mmStr);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return props.slotStartAt;
  const totalMins = hh * 60 + mm + 60;
  const endH = String(Math.floor(totalMins / 60) % 24).padStart(2, '0');
  const endM = String(totalMins % 60).padStart(2, '0');
  return `${endH}:${endM}`;
});

const {
  visible: under3hConfirmVisible,
  slots: under3hConfirmSlots,
  requestUnder3hConfirm,
  confirmUnder3h,
  cancelUnder3h,
} = useUnder3hConfirm(() => props.serverNowMs ?? Date.now());

watch(
  () => props.visible,
  (open) => {
    if (open) {
      errorMessage.value = '';
    } else {
      cancelUnder3h();
    }
  }
);

async function performSubmit(): Promise<void> {
  if (!props.leadTeacherId || !props.classId || props.unscheduledCount < 1) return;
  submitting.value = true;
  errorMessage.value = '';
  try {
    await submitSchedulingBatch({
      mode: 'GROUP_MAKEUP',
      teacherId: props.leadTeacherId,
      classId: props.classId,
      slots: [{ lessonDate: props.lessonDate, slotStartAt: props.slotStartAt }],
    });
    const flashKey = `${props.lessonDate}|${props.slotStartAt}`;
    emit('update:visible', false);
    emit('done', flashKey);
  } catch (err: unknown) {
    errorMessage.value = parseApiFormError(err).summary;
  } finally {
    submitting.value = false;
  }
}

function handleSubmit(): void {
  if (!props.leadTeacherId || !props.classId || props.unscheduledCount < 1) return;
  requestUnder3hConfirm(
    [
      {
        lessonDate: props.lessonDate,
        slotStartAt: props.slotStartAt,
        slotEndAt: slotEndAt.value,
      },
    ],
    () => {
      void performSubmit();
    }
  );
}
</script>
