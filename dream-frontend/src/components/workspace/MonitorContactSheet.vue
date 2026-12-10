<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <DreamBottomSheet
    :visible="visible"
    :title="t('m3b.drawer.monitorContactTitle')"
    :subtitle="monitorName || undefined"
    @update:visible="handleVisibleChange"
    @close="handleClose"
  >
    <div class="space-y-3">
      <div
        v-if="isEmpty"
        data-testid="monitor-contact-empty"
        class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-4 text-center text-[13px] font-medium text-slate-600"
      >
        {{ t('m3b.drawer.monitorContactEmpty') }}
      </div>

      <div
        v-else-if="loading"
        data-testid="monitor-contact-loading"
        class="py-6 text-center text-[13px] font-medium text-slate-600"
      >
        {{ t('common.loading') }}
      </div>

      <div
        v-else-if="errorMessage"
        data-testid="monitor-contact-error"
        role="alert"
        class="space-y-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-center text-[13px] font-medium text-rose-700"
      >
        <p>{{ errorMessage }}</p>
        <DreamButton variant="secondary" size="sm" @click="loadQr">
          {{ t('common.retry') }}
        </DreamButton>
      </div>

      <div v-else-if="readUrl" class="flex justify-center">
        <img
          :src="readUrl"
          :alt="t('m3b.drawer.monitorContactTitle')"
          data-testid="monitor-contact-qr"
          class="w-full max-w-[280px] rounded-xl border border-slate-200 bg-white object-contain"
        />
      </div>
    </div>
  </DreamBottomSheet>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { getPrivateReadUrl } from '../../api/file';
import { DreamBottomSheet, DreamButton } from '../ui';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    monitorProfileId: string | null;
    qrKey: string | null;
    monitorName?: string | null;
  }>(),
  {
    monitorName: null,
  }
);

const emit = defineEmits<{
  'update:visible': [value: boolean];
  close: [];
}>();

const { t } = useI18n();

const loading = ref(false);
const readUrl = ref('');
const errorMessage = ref('');
let requestToken = 0;

const isEmpty = computed(() => !props.qrKey || !props.monitorProfileId);

function reset(): void {
  requestToken += 1;
  loading.value = false;
  readUrl.value = '';
  errorMessage.value = '';
}

async function loadQr(): Promise<void> {
  if (!props.visible) return;
  const token = (requestToken += 1);
  readUrl.value = '';
  errorMessage.value = '';

  if (isEmpty.value) {
    loading.value = false;
    return;
  }

  loading.value = true;
  try {
    const res = await getPrivateReadUrl({
      key: props.qrKey as string,
      resourceType: 'monitor_wechat_qr',
      resourceId: props.monitorProfileId as string,
    });
    if (token !== requestToken) return;
    readUrl.value = res.readUrl;
  } catch {
    if (token !== requestToken) return;
    errorMessage.value = t('common.loadFailed');
  } finally {
    if (token === requestToken) {
      loading.value = false;
    }
  }
}

watch(
  () => [props.visible, props.qrKey, props.monitorProfileId] as const,
  () => {
    reset();
    void loadQr();
  },
  { immediate: true }
);

function handleVisibleChange(value: boolean): void {
  if (!value) {
    reset();
  }
  emit('update:visible', value);
}

function handleClose(): void {
  reset();
  emit('close');
}
</script>
