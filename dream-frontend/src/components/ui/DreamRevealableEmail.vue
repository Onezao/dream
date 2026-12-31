<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <span class="inline-flex max-w-full min-w-0 items-center gap-1">
    <template v-if="hasPlaintext">
      <template v-if="revealed">
        <span class="truncate">{{ plaintext }}</span>
        <button
          type="button"
          class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-100"
          :aria-label="t('staff.copyEmail')"
          :title="t('staff.copyEmail')"
          @click="handleCopy"
        >
          <t-icon name="copy" size="14px" />
        </button>
        <button
          type="button"
          class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-100"
          :aria-label="t('staff.hideEmail')"
          :title="t('staff.hideEmail')"
          @click="revealed = false"
        >
          <t-icon name="browse-off" size="14px" />
        </button>
      </template>
      <template v-else>
        <span class="truncate">{{ masked || '—' }}</span>
        <button
          type="button"
          class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-100"
          :aria-label="t('staff.revealEmail')"
          :title="t('staff.revealEmail')"
          @click="revealed = true"
        >
          <t-icon name="browse" size="14px" />
        </button>
      </template>
    </template>
    <span v-else-if="masked" class="truncate">{{ masked }}</span>
    <span v-else class="text-slate-500">—</span>
  </span>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon, Toast } from 'tdesign-mobile-vue';
import { copyTextToClipboard } from '../../utils/studentContact';

const props = defineProps<{
  masked?: string | null;
  plaintext?: string | null;
}>();

const { t } = useI18n();

const revealed = ref(false);

watch(
  () => [props.plaintext, props.masked],
  () => {
    revealed.value = false;
  }
);

const hasPlaintext = computed(() => Boolean(props.plaintext && props.plaintext.trim()));

async function handleCopy() {
  if (!props.plaintext) {
    return;
  }
  const copied = await copyTextToClipboard(props.plaintext);
  if (copied) {
    Toast({ message: t('staff.emailCopied'), theme: 'success' });
  } else {
    Toast({ message: t('staff.emailCopyFailed'), theme: 'error' });
  }
}
</script>
