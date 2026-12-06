<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div class="space-y-1.5">
    <div class="flex items-center justify-between gap-2 px-0.5">
      <span class="text-[12px] font-bold text-slate-600">
        {{ t('students.classinQr') }}
        <span class="ml-1 font-normal text-slate-600">({{ t('students.form.section2Optional') }})</span>
      </span>
      <span
        :class="[
          'text-[12px] font-semibold',
          modelValue ? 'text-emerald-700' : 'text-slate-600',
        ]"
      >
        {{ modelValue ? t('students.classinQrUploaded') : t('students.classinQrEmpty') }}
      </span>
    </div>

    <div class="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
      <div
        class="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-xl border border-slate-200 bg-white"
      >
        <t-loading v-if="uploading || loadingPreview" size="20px" />
        <button
          v-else-if="previewUrl"
          type="button"
          class="h-full w-full cursor-pointer"
          :title="t('common.clickToZoom')"
          :aria-label="t('common.clickToZoom')"
          @click="previewModalVisible = true"
        >
          <img
            :src="previewUrl"
            :alt="t('students.classinQr')"
            :data-testid="`${testIdPrefix}-preview`"
            class="h-full w-full object-contain p-0.5"
          />
        </button>
        <span v-else class="text-[11px] font-semibold text-slate-600">QR</span>
      </div>

      <div class="min-w-0 flex-1 space-y-1.5">
        <div class="flex flex-wrap items-center gap-2">
          <label
            :for="inputId"
            :class="[
              'inline-flex h-9 items-center justify-center rounded-xl border border-slate-300 bg-white px-3 text-[13px] font-semibold text-slate-800 transition',
              disabled || uploading
                ? 'cursor-not-allowed opacity-60'
                : 'cursor-pointer hover:bg-slate-50',
            ]"
          >
            <input
              :id="inputId"
              type="file"
              accept="image/*"
              :disabled="disabled || uploading"
              :data-testid="`${testIdPrefix}-input`"
              class="hidden"
              @change="handleFileSelect"
            />
            {{
              uploading
                ? t('common.saving')
                : modelValue
                  ? t('students.replaceClassinQr')
                  : t('students.uploadClassinQr')
            }}
          </label>

          <DreamButton
            v-if="modelValue && !disabled"
            variant="compact-pill"
            tone="rose"
            :disabled="uploading"
            :data-testid="`${testIdPrefix}-clear`"
            @click="handleClear"
          >
            {{ t('students.clearClassinQr') }}
          </DreamButton>
        </div>

        <p class="text-[11px] font-medium text-slate-600">
          {{ t('students.classinQrHint') }}
        </p>
      </div>
    </div>

    <p v-if="localError || error" class="px-0.5 text-[12px] font-medium text-rose-600">
      {{ localError || error }}
    </p>

    <DreamImagePreviewModal
      v-model:visible="previewModalVisible"
      :src="previewUrl"
      :title="t('students.classinQr')"
    />
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Loading as TLoading } from 'tdesign-mobile-vue';
import { uploadProportionalWebpAsset } from '../../api/staff';
import { DreamButton, DreamImagePreviewModal } from '../../components/ui';
import { fetchStudentClassinQrReadUrl } from '../../utils/studentContact';

const props = withDefaults(
  defineProps<{
    modelValue: string | null;
    studentId?: string | null;
    disabled?: boolean;
    error?: string;
    inputId?: string;
    testIdPrefix?: string;
  }>(),
  {
    studentId: null,
    disabled: false,
    error: '',
    inputId: 'student-classin-qr-upload',
    testIdPrefix: 'student-classin-qr',
  }
);

const emit = defineEmits<{
  'update:modelValue': [value: string | null];
  'uploading-change': [uploading: boolean];
  error: [message: string];
}>();

const { t } = useI18n();
const uploading = ref(false);
const loadingPreview = ref(false);
const previewUrl = ref('');
const previewModalVisible = ref(false);
const localError = ref('');
let localObjectUrl: string | null = null;
let loadedKeyForPreview: string | null = null;

function revokeLocalObjectUrl() {
  if (localObjectUrl) {
    URL.revokeObjectURL(localObjectUrl);
    localObjectUrl = null;
  }
}

async function syncPreviewFromSavedKey(key: string | null, studentId: string | null) {
  if (!key) {
    revokeLocalObjectUrl();
    previewUrl.value = '';
    loadedKeyForPreview = null;
    return;
  }
  if (localObjectUrl && loadedKeyForPreview === key) {
    return;
  }
  if (!studentId) {
    return;
  }
  if (loadedKeyForPreview === key && previewUrl.value) {
    return;
  }
  loadingPreview.value = true;
  try {
    const signedUrl = await fetchStudentClassinQrReadUrl(key, studentId);
    if (props.modelValue === key) {
      previewUrl.value = signedUrl;
      loadedKeyForPreview = key;
    }
  } catch {
    if (props.modelValue === key && !localObjectUrl) {
      previewUrl.value = '';
    }
  } finally {
    loadingPreview.value = false;
  }
}

async function handleFileSelect(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || props.disabled) {
    return;
  }

  localError.value = '';
  uploading.value = true;
  emit('uploading-change', true);
  try {
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'classin-qr';
    const key = await uploadProportionalWebpAsset(file, 'student_classin_qr', `${baseName}.webp`);
    revokeLocalObjectUrl();
    localObjectUrl = URL.createObjectURL(file);
    previewUrl.value = localObjectUrl;
    loadedKeyForPreview = key;
    emit('update:modelValue', key);
  } catch (err) {
    const msg = err instanceof Error ? err.message : t('common.saveFailed');
    localError.value = msg;
    emit('error', msg);
  } finally {
    uploading.value = false;
    emit('uploading-change', false);
  }
}

function handleClear() {
  if (props.disabled || uploading.value) {
    return;
  }
  localError.value = '';
  revokeLocalObjectUrl();
  previewUrl.value = '';
  loadedKeyForPreview = null;
  emit('update:modelValue', null);
}

watch(
  () => [props.modelValue, props.studentId] as const,
  ([key, studentId]) => {
    void syncPreviewFromSavedKey(key, studentId);
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  revokeLocalObjectUrl();
});
</script>
