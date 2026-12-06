<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <t-popup
    :visible="visible"
    placement="center"
    :close-on-overlay-click="true"
    :z-index="zIndex"
    class="w-screen h-screen max-w-none bg-transparent"
    @visible-change="handleVisibleChange"
  >
    <div
      data-testid="image-preview-backdrop"
      class="fixed inset-0 flex flex-col bg-slate-950/90 text-white"
      @click.self="handleClose"
    >
      <!-- Top Bar -->
      <div
        class="flex items-center justify-between gap-3 px-4 py-3 shrink-0"
        @click.self="handleClose"
      >
        <div class="min-w-0 flex-1">
          <h3 v-if="title" class="truncate text-[15px] font-bold text-white">
            {{ title }}
          </h3>
          <p v-if="subtitle" class="mt-0.5 truncate text-[12px] font-medium text-slate-300">
            {{ subtitle }}
          </p>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <span
            v-if="resolvedImages.length > 1"
            data-testid="image-preview-counter"
            class="rounded-full bg-white/15 px-2.5 py-1 text-[12px] font-bold text-white tabular-nums"
          >
            {{ currentIndex + 1 }} / {{ resolvedImages.length }}
          </span>
          <button
            type="button"
            data-testid="image-preview-close"
            class="grid min-h-[44px] min-w-[44px] place-items-center rounded-xl bg-white/10 text-white transition hover:bg-white/20"
            :aria-label="closeAriaLabel"
            @click="handleClose"
          >
            <t-icon name="close" size="20px" />
          </button>
        </div>
      </div>

      <!-- Center Stage -->
      <div
        class="flex flex-1 items-center justify-center overflow-hidden px-4 py-2"
        @click.self="handleClose"
      >
        <p
          v-if="loading"
          data-testid="image-preview-loading"
          class="text-[14px] font-medium text-slate-200"
        >
          {{ loadingText }}
        </p>
        <div
          v-else-if="errorMessage"
          data-testid="image-preview-error"
          role="alert"
          class="max-w-sm rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-700"
        >
          {{ errorMessage }}
        </div>
        <img
          v-else-if="currentSrc"
          :src="currentSrc"
          :alt="alt || title || 'Image preview'"
          data-testid="image-preview-img"
          class="max-h-[75vh] max-w-[92vw] rounded-xl object-contain select-none"
        />
      </div>

      <!-- Bottom Multi-Image Controls -->
      <div
        v-if="resolvedImages.length > 1"
        class="flex items-center justify-center gap-4 px-4 pb-6 pt-2 shrink-0"
        @click.self="handleClose"
      >
        <button
          type="button"
          data-testid="image-preview-prev"
          class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-full border border-white/20 bg-white/10 px-4 text-[13px] font-semibold text-white transition hover:bg-white/20"
          :aria-label="prevLabel"
          @click.stop="handlePrev"
        >
          <t-icon name="chevron-left" size="18px" />
          <span>{{ prevLabel }}</span>
        </button>
        <button
          type="button"
          data-testid="image-preview-next"
          class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-full border border-white/20 bg-white/10 px-4 text-[13px] font-semibold text-white transition hover:bg-white/20"
          :aria-label="nextLabel"
          @click.stop="handleNext"
        >
          <span>{{ nextLabel }}</span>
          <t-icon name="chevron-right" size="18px" />
        </button>
      </div>
    </div>
  </t-popup>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon, Popup as TPopup } from 'tdesign-mobile-vue';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    src?: string;
    images?: string[];
    initialIndex?: number;
    title?: string;
    subtitle?: string;
    alt?: string;
    loading?: boolean;
    errorMessage?: string;
    zIndex?: number;
  }>(),
  {
    src: '',
    images: () => [],
    initialIndex: 0,
    title: '',
    subtitle: '',
    alt: '',
    loading: false,
    errorMessage: '',
    zIndex: 2800,
  }
);

const emit = defineEmits<{
  'update:visible': [value: boolean];
  close: [];
}>();

const { t, te } = useI18n();

const resolvedImages = computed<string[]>(() => {
  const list = (props.images ?? []).filter((item) => typeof item === 'string' && item.trim().length > 0);
  if (list.length > 0) {
    return list;
  }
  return props.src && props.src.trim().length > 0 ? [props.src] : [];
});

const currentIndex = ref(0);

watch(
  () => [props.visible, props.initialIndex, resolvedImages.value.length] as const,
  ([isVisible, initialIdx, len]) => {
    if (!isVisible && len === 0) {
      currentIndex.value = 0;
      return;
    }
    if (len <= 0) {
      currentIndex.value = 0;
      return;
    }
    const normalized = Number.isFinite(initialIdx) ? Math.trunc(initialIdx) : 0;
    currentIndex.value = Math.min(Math.max(0, normalized), len - 1);
  },
  { immediate: true }
);

const currentSrc = computed(() => resolvedImages.value[currentIndex.value] ?? '');

const closeAriaLabel = computed(() => (te('common.close') ? t('common.close') : 'Close'));
const loadingText = computed(() => (te('common.loading') ? t('common.loading') : 'Loading...'));
const prevLabel = computed(() => (te('common.prevImage') ? t('common.prevImage') : 'Previous'));
const nextLabel = computed(() => (te('common.nextImage') ? t('common.nextImage') : 'Next'));

function handlePrev() {
  const len = resolvedImages.value.length;
  if (len <= 1) return;
  currentIndex.value = (currentIndex.value - 1 + len) % len;
}

function handleNext() {
  const len = resolvedImages.value.length;
  if (len <= 1) return;
  currentIndex.value = (currentIndex.value + 1) % len;
}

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
