<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <t-popup
    :visible="visible"
    placement="center"
    :close-on-overlay-click="closeOnOverlayClick"
    :destroy-on-close="destroyOnClose"
    :z-index="zIndex"
    class="rounded-2xl overflow-hidden w-[348px] max-w-[calc(100vw-32px)]"
    @visible-change="handleVisibleChange"
  >
    <div class="bg-white rounded-2xl p-5 flex flex-col gap-4 max-h-[85vh] overflow-hidden">
      <!-- Header -->
      <div v-if="title || subtitle || showClose || $slots.header" class="flex items-start justify-between gap-3 shrink-0">
        <slot name="header">
          <div class="min-w-0">
            <h3 v-if="title" class="text-[16px] font-bold text-slate-900">
              {{ title }}
            </h3>
            <p v-if="subtitle" class="mt-1 text-[12px] font-medium leading-relaxed text-slate-600">
              {{ subtitle }}
            </p>
          </div>
        </slot>
        <button
          v-if="showClose"
          type="button"
          data-testid="modal-close"
          class="grid min-h-[44px] min-w-[44px] -mr-2 -mt-2 shrink-0 place-items-center rounded-xl text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          :aria-label="closeAriaLabel"
          @click="handleClose"
        >
          <t-icon name="close" size="18px" />
        </button>
      </div>

      <!-- Body -->
      <div class="flex-1 overflow-y-auto text-[14px] text-slate-700">
        <slot />
      </div>

      <!-- Inline Error Banner -->
      <div
        v-if="errorMessage"
        data-testid="modal-error"
        role="alert"
        class="shrink-0 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] font-medium text-rose-700"
      >
        {{ errorMessage }}
      </div>

      <!-- Footer -->
      <div v-if="$slots.footer" class="flex items-center justify-end gap-2.5 pt-1 shrink-0">
        <slot name="footer" />
      </div>
    </div>
  </t-popup>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon, Popup as TPopup } from 'tdesign-mobile-vue';

withDefaults(
  defineProps<{
    visible: boolean;
    title?: string;
    subtitle?: string;
    closeOnOverlayClick?: boolean;
    destroyOnClose?: boolean;
    showClose?: boolean;
    errorMessage?: string;
    zIndex?: number;
  }>(),
  {
    title: '',
    subtitle: '',
    closeOnOverlayClick: true,
    destroyOnClose: false,
    showClose: true,
    errorMessage: '',
    zIndex: undefined,
  }
);

const emit = defineEmits<{
  'update:visible': [value: boolean];
  close: [];
}>();

const { t, te } = useI18n();

const closeAriaLabel = computed(() => (te('common.close') ? t('common.close') : 'Close'));

function handleClose() {
  emit('update:visible', false);
  emit('close');
}

function handleVisibleChange(nextVisible: boolean) {
  emit('update:visible', nextVisible);
  if (!nextVisible) {
    emit('close');
  }
}
</script>
