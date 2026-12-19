<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { DreamButton, DreamModal } from '../ui';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    minutesSinceStart: number;
    actionSummary?: string;
    loading?: boolean;
    errorMessage?: string;
  }>(),
  {
    actionSummary: '',
    loading: false,
    errorMessage: '',
  }
);

const emit = defineEmits<{
  'update:visible': [value: boolean];
  confirm: [];
  cancel: [];
}>();

const { t } = useI18n();

function handleCancel(): void {
  if (props.loading) return;
  emit('update:visible', false);
  emit('cancel');
}

function handleConfirm(): void {
  if (props.loading) return;
  emit('confirm');
}
</script>

<template>
  <DreamModal
    :visible="visible"
    :title="t('calendar.postStart.title', { minutes: minutesSinceStart })"
    :error-message="errorMessage"
    :show-close="!loading"
    :close-on-overlay-click="!loading"
    @update:visible="(val) => { if (!val) handleCancel(); }"
  >
    <div class="space-y-3 text-[13px] leading-relaxed text-slate-700">
      <p>{{ t('calendar.postStart.body') }}</p>
      <p
        v-if="actionSummary"
        class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-semibold text-amber-900"
      >
        {{ actionSummary }}
      </p>
    </div>

    <template #footer>
      <div class="flex gap-2">
        <DreamButton
          variant="secondary"
          class="flex-1"
          :disabled="loading"
          data-testid="post-start-cancel-btn"
          @click="handleCancel"
        >
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="primary"
          class="flex-1"
          :loading="loading"
          data-testid="post-start-confirm-btn"
          @click="handleConfirm"
        >
          {{ t('calendar.postStart.confirm') }}
        </DreamButton>
      </div>
    </template>
  </DreamModal>
</template>
