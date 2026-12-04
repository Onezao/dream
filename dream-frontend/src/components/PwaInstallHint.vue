<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <DreamCard
    v-if="visible"
    data-testid="pwa-install-hint"
    variant="neutral"
    padding="p-3.5"
    class="flex flex-wrap items-center justify-between gap-2"
  >
    <p class="min-w-0 flex-1 text-[14px] font-bold text-slate-900">
      {{ t('pwaInstall.hintTitle') }}
    </p>
    <div class="flex shrink-0 items-center gap-2">
      <DreamButton
        data-testid="pwa-install-hint-view"
        variant="secondary"
        @click="viewGuide"
      >
        {{ t('pwaInstall.hintView') }}
      </DreamButton>
      <DreamButton
        data-testid="pwa-install-hint-dismiss"
        variant="secondary"
        @click="dismiss"
      >
        {{ t('pwaInstall.hintDismiss') }}
      </DreamButton>
    </div>
  </DreamCard>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { getPwaInstallState, subscribeInstallEvents } from '../pwa/registerPwa';
import { readBrowserInstallEnv } from '../utils/pwaBrowserEnv';
import { readGuideDismissedAt, suppressInstallGuide } from '../utils/pwaGuidePrefs';
import { shouldShowInstallHint } from '../utils/pwaUiLogic';
import { DreamButton, DreamCard } from './ui';

const emit = defineEmits<{
  'view-guide': [];
}>();

const { t } = useI18n();
const env = readBrowserInstallEnv(false);
const installed = ref(getPwaInstallState().isInstalled || env.isStandalone);
const dismissedAt = ref<string | number | null>(readGuideDismissedAt());
let unsubscribe: (() => void) | undefined;

const visible = computed(() =>
  shouldShowInstallHint({
    isStandalone: env.isStandalone,
    isInstalled: installed.value,
    storedDismissedAt: dismissedAt.value,
  })
);

onMounted(() => {
  unsubscribe = subscribeInstallEvents((event) => {
    if (!event.isInstalled) return;
    installed.value = true;
    suppressInstallGuide();
    dismissedAt.value = Date.now();
  });
});

onBeforeUnmount(() => {
  unsubscribe?.();
  unsubscribe = undefined;
});

function dismiss(): void {
  suppressInstallGuide();
  dismissedAt.value = Date.now();
}

function viewGuide(): void {
  dismiss();
  emit('view-guide');
}
</script>
