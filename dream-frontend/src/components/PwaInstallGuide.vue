<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <component
    :is="isDesktop ? DreamModal : DreamBottomSheet"
    :visible="visible"
    data-testid="pwa-install-guide"
    :title="t('pwaInstall.guideTitle')"
    @update:visible="handleVisibleChange"
  >
    <ol class="space-y-3">
      <li
        v-for="(step, index) in stepKeys"
        :key="step"
        :data-testid="`pwa-install-guide-step-${index}`"
        class="flex items-start gap-3 text-[14px] font-medium leading-6 text-slate-800"
      >
        <span
          class="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-indigo-50 text-[12px] font-bold text-indigo-700"
        >
          {{ index + 1 }}
        </span>
        <span>{{ t(step) }}</span>
      </li>
    </ol>

    <section
      data-testid="pwa-install-guide-tutorial"
      class="mt-4 rounded-xl bg-slate-50 px-3.5 py-3"
    >
      <p class="text-[12px] font-bold text-slate-500">
        {{ t('pwaInstall.tutorialTitle') }}
      </p>
      <ul class="mt-2 space-y-1.5">
        <li
          v-for="(line, index) in tutorialKeys"
          :key="line"
          :data-testid="`pwa-install-guide-tutorial-${index}`"
          class="flex items-start gap-2 text-[13px] leading-5 text-slate-600"
        >
          <span class="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-slate-500" />
          <span>{{ t(line) }}</span>
        </li>
      </ul>
    </section>

    <template #footer>
      <DreamButton
        v-if="canInstallNatively"
        data-testid="pwa-install-guide-native"
        variant="primary"
        :loading="busy"
        @click="handleInstall"
      >
        {{ t('pwaInstall.install') }}
      </DreamButton>
      <DreamButton
        v-else
        data-testid="pwa-install-guide-ack"
        variant="secondary"
        @click="close"
      >
        {{ t('pwaInstall.gotIt') }}
      </DreamButton>
    </template>
  </component>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Toast } from 'tdesign-mobile-vue';
import {
  getPwaInstallState,
  subscribeInstallEvents,
  takePendingInstallPrompt,
} from '../pwa/registerPwa';
import { readBrowserInstallEnv } from '../utils/pwaBrowserEnv';
import { suppressInstallGuide } from '../utils/pwaGuidePrefs';
import { resolveGuidePresentation } from '../utils/pwaUiLogic';
import { DreamBottomSheet, DreamButton, DreamModal } from './ui';

/** Accepted is only an intent; claim success on appinstalled or after this wait. */
const INSTALL_CONFIRMATION_TIMEOUT_MS = 15_000;

const props = defineProps<{
  visible: boolean;
  /** Hint-driven opens already suppress; manual settings opens are read-only. */
  suppressOnClose?: boolean;
}>();

const emit = defineEmits<{
  'update:visible': [value: boolean];
  installed: [];
}>();

const { t } = useI18n();
const isDesktop = ref(false);
const busy = ref(false);
const installed = ref(false);
const pendingPrompt = ref(getPwaInstallState().hasPendingPrompt);
let unsubscribe: (() => void) | undefined;
let installConfirmationHandle: ReturnType<typeof setTimeout> | null = null;

const env = computed(() => readBrowserInstallEnv(props.visible && pendingPrompt.value));
const presentation = computed(() =>
  resolveGuidePresentation({ visible: props.visible, env: env.value })
);
const stepKeys = computed(() => presentation.value.stepKeys);
const tutorialKeys = computed(() => presentation.value.tutorialKeys);
const canInstallNatively = computed(() => presentation.value.canInstallNatively);

watch(
  () => props.visible,
  (nextVisible) => {
    if (!nextVisible) return;
    const state = getPwaInstallState();
    busy.value = false;
    installed.value = state.isInstalled;
    pendingPrompt.value = state.hasPendingPrompt;
  }
);

function syncViewport(): void {
  isDesktop.value = typeof window !== 'undefined' && window.innerWidth >= 768;
}

onMounted(() => {
  syncViewport();
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', syncViewport);
  }
  unsubscribe = subscribeInstallEvents((event) => {
    pendingPrompt.value = event.hasPendingPrompt;
    if (event.isInstalled) markInstalled();
  });
});

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', syncViewport);
  }
  unsubscribe?.();
  unsubscribe = undefined;
  clearInstallConfirmation();
});

function clearInstallConfirmation(): void {
  if (installConfirmationHandle === null) return;
  clearTimeout(installConfirmationHandle);
  installConfirmationHandle = null;
}

function close(): void {
  if (props.suppressOnClose) suppressInstallGuide();
  emit('update:visible', false);
}

function handleVisibleChange(nextVisible: boolean): void {
  if (!nextVisible) close();
}

function markInstalled(): void {
  if (installed.value) return;
  clearInstallConfirmation();
  installed.value = true;
  suppressInstallGuide();
  Toast({ message: t('pwaInstall.installSuccess'), theme: 'success' });
  emit('installed');
  emit('update:visible', false);
}

function waitForInstallConfirmation(): void {
  clearInstallConfirmation();
  installConfirmationHandle = setTimeout(() => {
    installConfirmationHandle = null;
    markInstalled();
  }, INSTALL_CONFIRMATION_TIMEOUT_MS);
}

async function handleInstall(): Promise<void> {
  if (busy.value || !canInstallNatively.value) return;
  const promptEvent = takePendingInstallPrompt();
  if (!promptEvent) {
    pendingPrompt.value = false;
    return;
  }

  busy.value = true;
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice.outcome === 'accepted') {
      // The browser finishes installing asynchronously; never claim success
      // from the intent alone. appinstalled confirms, with a bounded fallback.
      if (!installed.value) waitForInstallConfirmation();
      close();
    } else {
      suppressInstallGuide();
      close();
    }
  } catch {
    suppressInstallGuide();
    close();
    Toast({ message: t('pwaInstall.installFailed'), theme: 'error' });
  } finally {
    busy.value = false;
    pendingPrompt.value = getPwaInstallState().hasPendingPrompt;
  }
}
</script>
