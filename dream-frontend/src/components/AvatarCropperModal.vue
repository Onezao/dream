<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <Teleport to="body">
    <div
      v-if="visible"
      class="fixed inset-0 z-[2000] flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4"
      @click.self="handleCancel"
    >
      <div
        class="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-100 overflow-hidden flex flex-col max-h-[92vh]"
      >
        <!-- Header -->
        <div class="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
          <div>
            <h3 class="text-base font-bold text-slate-900">
              {{ title || t('avatarCropper.title') }}
            </h3>
            <p class="text-xs text-slate-500 mt-0.5">
              {{ t('avatarCropper.subtitle') }}
            </p>
          </div>
          <button
            type="button"
            :disabled="props.busy"
            @click="handleCancel"
            class="w-11 h-11 -mr-2 rounded-xl grid place-items-center text-slate-500 hover:text-slate-700 hover:bg-slate-100 transition disabled:opacity-40"
            :aria-label="t('common.close')"
          >
            <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <!-- Cropper Area -->
        <div class="p-4 sm:p-5 space-y-3 overflow-y-auto">
          <div class="w-full h-72 sm:h-80 bg-slate-100 rounded-xl overflow-hidden border border-slate-200 flex items-center justify-center">
            <VueCropper
              v-if="imgSrc"
              ref="cropperRef"
              :img="imgSrc"
              :output-size="1"
              output-type="webp"
              :info="true"
              :full="false"
              :can-move="true"
              :can-move-box="false"
              :fixed-box="true"
              :fixed="true"
              :fixed-number="[1, 1]"
              :original="false"
              :auto-crop="true"
              :auto-crop-width="outputSize"
              :auto-crop-height="outputSize"
              :center-box="true"
              :high="true"
              mode="cover"
              @img-load="handleImageLoad"
            />
            <div v-else class="text-xs text-slate-500 px-4 text-center">
              {{ t('avatarCropper.emptyPrompt') }}
            </div>
          </div>

          <!-- Touch-Friendly Controls (min 44px) -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <button
                type="button"
                :disabled="imageStatus !== 'ready' || isBusy"
                @click="changeZoom(-1)"
                class="h-11 px-3 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-40 transition min-w-[44px]"
                :aria-label="t('avatarCropper.zoomOut')"
              >
                －
              </button>
              <button
                type="button"
                :disabled="imageStatus !== 'ready' || isBusy"
                @click="changeZoom(1)"
                class="h-11 px-3 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-40 transition min-w-[44px]"
                :aria-label="t('avatarCropper.zoomIn')"
              >
                ＋
              </button>
              <button
                type="button"
                :disabled="imageStatus !== 'ready' || isBusy"
                @click="rotateRight"
                class="h-11 px-3 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-40 transition min-w-[44px]"
              >
                ↻ {{ t('avatarCropper.rotate') }}
              </button>
            </div>

            <label
              class="h-11 px-3.5 rounded-xl border border-indigo-600 text-indigo-700 text-xs font-semibold hover:bg-indigo-50 cursor-pointer inline-flex items-center transition"
              :class="{ 'opacity-50 pointer-events-none': isBusy }"
            >
              {{ t('avatarCropper.reselect') }}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                :disabled="isBusy"
                class="hidden"
                @change="handleInternalFilePick"
              />
            </label>
          </div>

          <p v-if="errorText" class="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
            {{ errorText }}
          </p>
        </div>

        <!-- Footer -->
        <div class="px-5 py-3.5 border-t border-slate-100 flex gap-3 bg-slate-50/70 shrink-0">
          <button
            type="button"
            :disabled="props.busy"
            @click="handleCancel"
            class="flex-1 h-11 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 transition"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            type="button"
            :disabled="imageStatus !== 'ready' || isBusy"
            @click="handleConfirm"
            class="flex-1 h-11 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-500 transition"
          >
            {{ isBusy ? t('common.loading') : t('avatarCropper.confirmCrop') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { VueCropper } from 'vue-cropper';
import 'vue-cropper/dist/index.css';
import {
  AVATAR_SIZE_PX,
  MAX_AVATAR_WEBP_BYTES,
  resizeBlobToSquareWebp,
} from '../utils/avatarCrop';

interface VueCropperInstance {
  changeScale: (num: number) => void;
  rotateRight: () => void;
  getCropBlob: (cb: (blob: Blob | null) => void) => void;
}

type ImageLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    file?: File | null;
    imageUrl?: string;
    title?: string;
    outputSize?: number;
    maxBytes?: number;
    busy?: boolean;
  }>(),
  {
    file: null,
    imageUrl: '',
    title: '',
    outputSize: AVATAR_SIZE_PX,
    maxBytes: MAX_AVATAR_WEBP_BYTES,
    busy: false,
  }
);

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void;
  (e: 'cancel'): void;
  (e: 'confirm', payload: { blob: Blob; fileName: string }): void;
}>();

const { t } = useI18n();
const cropperRef = ref<VueCropperInstance | null>(null);
const imgSrc = ref('');
const imageStatus = ref<ImageLoadStatus>('idle');
const cropping = ref(false);
const isBusy = computed(() => cropping.value || props.busy);
const errorText = ref('');
let ownedObjectUrl: string | null = null;

function revokeOwnedUrl() {
  if (ownedObjectUrl) {
    URL.revokeObjectURL(ownedObjectUrl);
    ownedObjectUrl = null;
  }
}

function loadFromFile(file: File | null | undefined) {
  revokeOwnedUrl();
  errorText.value = '';
  if (!file) {
    imgSrc.value = '';
    imageStatus.value = 'idle';
    return;
  }
  imageStatus.value = 'loading';
  ownedObjectUrl = URL.createObjectURL(file);
  imgSrc.value = ownedObjectUrl;
}

watch(
  () => [props.visible, props.file, props.imageUrl] as const,
  ([isVisible, nextFile, nextUrl]) => {
    if (!isVisible) {
      revokeOwnedUrl();
      imgSrc.value = '';
      imageStatus.value = 'idle';
      errorText.value = '';
      cropping.value = false;
      return;
    }
    if (nextFile) {
      loadFromFile(nextFile);
    } else if (nextUrl) {
      revokeOwnedUrl();
      errorText.value = '';
      imageStatus.value = 'loading';
      imgSrc.value = nextUrl;
    } else {
      revokeOwnedUrl();
      imgSrc.value = '';
      imageStatus.value = 'idle';
      errorText.value = '';
    }
  },
  { immediate: true }
);

onUnmounted(() => {
  revokeOwnedUrl();
});

function handleImageLoad(status: string) {
  if (status === 'success') {
    imageStatus.value = 'ready';
    errorText.value = '';
  } else if (status === 'error') {
    imageStatus.value = 'error';
    errorText.value = t('avatarCropper.cropFailed');
  }
}

function handleInternalFilePick(event: Event) {
  if (isBusy.value) return;
  const input = event.target as HTMLInputElement;
  const next = input.files?.[0];
  if (next) {
    loadFromFile(next);
  }
  input.value = '';
}

function changeZoom(delta: number) {
  if (imageStatus.value !== 'ready' || isBusy.value) return;
  cropperRef.value?.changeScale(delta);
}

function rotateRight() {
  if (imageStatus.value !== 'ready' || isBusy.value) return;
  cropperRef.value?.rotateRight();
}

function handleCancel() {
  if (props.busy) return;
  emit('update:visible', false);
  emit('cancel');
}

function handleConfirm() {
  if (!cropperRef.value || imageStatus.value !== 'ready' || isBusy.value) return;
  cropping.value = true;
  errorText.value = '';

  cropperRef.value.getCropBlob(async (rawBlob) => {
    if (!rawBlob) {
      cropping.value = false;
      errorText.value = t('avatarCropper.cropFailed');
      return;
    }
    try {
      const normalizedBlob = await resizeBlobToSquareWebp(
        rawBlob,
        props.outputSize,
        props.maxBytes
      );
      emit('confirm', {
        blob: normalizedBlob,
        fileName: `avatar_${Date.now()}.webp`,
      });
    } catch {
      errorText.value = t('avatarCropper.cropFailed');
    } finally {
      cropping.value = false;
    }
  });
}
</script>
