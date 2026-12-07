<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div v-if="visible && (loading || error || summary)" class="space-y-2">
    <div
      v-if="loading"
      data-testid="student-verification-loading"
      class="rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2.5 text-[12px] font-medium text-slate-500 animate-pulse"
    >
      {{ t('orders.verificationLoading') }}
    </div>

    <div
      v-else-if="error"
      data-testid="student-verification-error"
      class="rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-[12px] font-medium text-rose-700"
    >
      {{ error || t('orders.verificationLoadFailed') }}
    </div>

    <template v-else-if="summary">
      <div
        data-testid="student-verification-card"
        class="rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2.5 space-y-1.5 text-[12px]"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="font-medium text-slate-600">{{ t('orders.contactLast4Label') }}</span>
          <span class="font-semibold text-slate-900">{{ summary.contactMask ?? '—' }}</span>
        </div>
        <div class="flex items-center justify-between gap-2">
          <span class="font-medium text-slate-600">{{ t('orders.lastPaidHolderLabel') }}</span>
          <span class="font-semibold text-slate-900">{{ holderDisplay }}</span>
        </div>
      </div>

      <p
        v-if="summary.isCrossMonitor"
        data-testid="student-cross-monitor-reminder"
        class="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[12px] font-medium text-amber-900"
      >
        {{ t('orders.crossMonitorReminder', { holder: holderDisplay }) }}
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { StudentOrderVerificationSummaryDto } from '../../api/orders';

const props = withDefaults(
  defineProps<{
    summary: StudentOrderVerificationSummaryDto | null;
    loading?: boolean;
    error?: string;
    visible?: boolean;
  }>(),
  {
    loading: false,
    error: '',
    visible: true,
  }
);

const { t } = useI18n();

const holderDisplay = computed(() => {
  if (!props.summary) return '—';
  if (props.summary.lastPaidHolderType === 'NONE') {
    return t('orders.lastPaidHolderNone');
  }
  if (props.summary.lastPaidHolderType === 'PLATFORM') {
    return t('orders.lastPaidHolderPlatform');
  }
  return props.summary.lastPaidHolderName || '—';
});
</script>
