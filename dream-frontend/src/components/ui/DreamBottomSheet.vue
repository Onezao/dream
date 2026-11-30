<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <t-popup
    :visible="visible"
    placement="bottom"
    :close-on-overlay-click="closeOnOverlayClick"
    :destroy-on-close="destroyOnClose"
    class="rounded-t-2xl overflow-hidden"
    @visible-change="handleVisibleChange"
  >
    <div class="bg-white rounded-t-2xl max-h-[85vh] flex flex-col w-full">
      <!-- Top Drag Handle -->
      <div class="mx-auto mt-2.5 mb-1 h-1 w-10 rounded-full bg-slate-300 shrink-0" />

      <!-- Header -->
      <div
        v-if="title || subtitle || showClose || $slots.header"
        class="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3 shrink-0"
      >
        <slot name="header">
          <div class="min-w-0">
            <h3 v-if="title" class="truncate text-[16px] font-bold text-slate-900">
              {{ title }}
            </h3>
            <p v-if="subtitle" class="mt-0.5 truncate text-[12px] font-medium text-slate-600">
              {{ subtitle }}
            </p>
          </div>
        </slot>
        <button
          v-if="showClose"
          type="button"
          data-testid="bottom-sheet-close"
          class="grid min-h-[44px] min-w-[44px] -mr-2 shrink-0 place-items-center rounded-xl text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          :aria-label="closeAriaLabel"
          @click="handleClose"
        >
          <t-icon name="close" size="20px" />
        </button>
      </div>

      <!-- Scrollable Body -->
      <div class="flex-1 overflow-y-auto px-5 py-4">
        <slot />
      </div>

      <!-- Optional Sticky Footer -->
      <div v-if="$slots.footer" class="border-t border-slate-100 px-5 py-3.5 bg-white shrink-0">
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
  }>(),
  {
    title: '',
    subtitle: '',
    closeOnOverlayClick: true,
    destroyOnClose: false,
    showClose: true,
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
