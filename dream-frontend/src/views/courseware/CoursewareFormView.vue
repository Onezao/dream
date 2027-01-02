<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { usePageHeaderStore } from '../../stores/pageHeader';
import { useUnsavedChangesGuard } from '../../composables/useUnsavedChangesGuard';
import {
  DreamButton,
  DreamEntityErrorState,
  DreamFormInput,
  DreamImagePreviewModal,
  DreamModal,
  type DreamEntityErrorKind,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  createCourseware,
  getCoursewareById,
  updateCourseware,
  uploadCoursewareImageAsset,
} from '../../api/classesCourseware';

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const pageHeaderStore = usePageHeaderStore();

const fallbackListPath = '/admin/coursewares';

const editingCoursewareId = computed(() => {
  const raw = route.params.id;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
});
const isEditMode = computed(() => Boolean(editingCoursewareId.value));

const loading = ref(false);
const saving = ref(false);
const uploading = ref(false);
const errorKind = ref<DreamEntityErrorKind | null>(null);
const errorDescription = ref('');
const formError = ref('');
const fieldErrors = ref<Record<string, string>>({});
const coverPreviewObjectUrl = ref<string | null>(null);

const cwForm = ref({
  nameZh: '',
  nameEn: '',
  introZh: '',
  introEn: '',
  coverKey: '',
});

const { showLeaveModal, resetBaseline, markClean, confirmLeave, cancelLeave } =
  useUnsavedChangesGuard(() => JSON.stringify(cwForm.value));

const imagePreview = ref<{
  visible: boolean;
  images: string[];
  initialIndex: number;
  title: string;
}>({
  visible: false,
  images: [],
  initialIndex: 0,
  title: '',
});

function resolveImageUrl(keyOrUrl: string | null | undefined): string | null {
  if (!keyOrUrl) return null;
  if (
    keyOrUrl.startsWith('http://') ||
    keyOrUrl.startsWith('https://') ||
    keyOrUrl.startsWith('data:') ||
    keyOrUrl.startsWith('/')
  ) {
    return keyOrUrl;
  }
  return null;
}

const editorCoverPreviewUrl = computed(
  () => coverPreviewObjectUrl.value || resolveImageUrl(cwForm.value.coverKey)
);

function openImagePreview(images: string[], initialIndex = 0, title = ''): void {
  const valid = images.filter(Boolean);
  if (valid.length === 0) return;
  imagePreview.value = {
    visible: true,
    images: valid,
    initialIndex,
    title,
  };
}

function revokeCoverPreview(): void {
  if (coverPreviewObjectUrl.value) {
    URL.revokeObjectURL(coverPreviewObjectUrl.value);
    coverPreviewObjectUrl.value = null;
  }
}

function resolveErrorKind(err: unknown): DreamEntityErrorKind {
  const errObj = err as { response?: { status?: number }; status?: number; statusCode?: number };
  const status = errObj?.response?.status ?? errObj?.status ?? errObj?.statusCode;
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  const code = parseApiFormError(err).code ?? '';
  if (code.includes('FORBIDDEN')) return 'forbidden';
  if (code.includes('NOT_FOUND')) return 'not_found';
  return 'error';
}

function isAuthRoute(path: string): boolean {
  return ['/login', '/register', '/signup', '/forgot-password'].some((prefix) =>
    path.startsWith(prefix)
  );
}

function navigateBackOrList(): void {
  const historyBack: unknown =
    typeof window !== 'undefined' ? window.history.state?.back : undefined;
  if (typeof historyBack === 'string' && historyBack.length > 0 && !isAuthRoute(historyBack)) {
    router.back();
  } else {
    void router.replace(fallbackListPath);
  }
}

function goBackToList(): void {
  markClean();
  void router.push(fallbackListPath);
}

function handleCancel(): void {
  if (isEditMode.value) {
    navigateBackOrList();
    return;
  }
  void router.push(fallbackListPath);
}

function syncPageHeader(): void {
  pageHeaderStore.setOverride({
    title: isEditMode.value ? t('courseware.editBtn') : t('courseware.createBtn'),
    showBack: true,
    hideBottomTabs: true,
    helpKey: 'coursewares',
  });
}

async function initForm(): Promise<void> {
  errorKind.value = null;
  errorDescription.value = '';
  formError.value = '';
  fieldErrors.value = {};
  revokeCoverPreview();

  if (isEditMode.value && editingCoursewareId.value) {
    loading.value = true;
    try {
      const item = await getCoursewareById(editingCoursewareId.value);
      cwForm.value = {
        nameZh: item.nameZh,
        nameEn: item.nameEn,
        introZh: item.introZh,
        introEn: item.introEn,
        coverKey: item.coverKey ?? '',
      };
      resetBaseline();
    } catch (err) {
      errorKind.value = resolveErrorKind(err);
      errorDescription.value = parseApiFormError(err).summary || '';
    } finally {
      loading.value = false;
    }
  } else {
    cwForm.value = {
      nameZh: '',
      nameEn: '',
      introZh: '',
      introEn: '',
      coverKey: '',
    };
    resetBaseline();
  }
}

async function handleCoverUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  uploading.value = true;
  formError.value = '';
  try {
    cwForm.value.coverKey = await uploadCoursewareImageAsset('courseware_cover', file);
    revokeCoverPreview();
    coverPreviewObjectUrl.value = URL.createObjectURL(file);
  } catch (err) {
    const parsed = parseApiFormError(err);
    formError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    uploading.value = false;
    input.value = '';
  }
}

function clearCover(): void {
  revokeCoverPreview();
  cwForm.value.coverKey = '';
}

function validateCoursewareForm(): boolean {
  const errors: Record<string, string> = {};
  if (!cwForm.value.nameZh.trim()) {
    errors.nameZh = t('common.fieldRequired', { field: t('courseware.nameZhLabel') });
  }
  if (!cwForm.value.nameEn.trim()) {
    errors.nameEn = t('common.fieldRequired', { field: t('courseware.nameEnLabel') });
  }
  if (cwForm.value.introZh.length > 3000) {
    errors.introZh = t('courseware.introMaxLengthError');
  }
  if (cwForm.value.introEn.length > 3000) {
    errors.introEn = t('courseware.introMaxLengthError');
  }
  fieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    formError.value = firstError;
    return false;
  }
  formError.value = '';
  return true;
}

async function submitCourseware(): Promise<void> {
  if (!validateCoursewareForm()) return;
  saving.value = true;
  formError.value = '';
  fieldErrors.value = {};
  try {
    const payload = {
      nameZh: cwForm.value.nameZh.trim(),
      nameEn: cwForm.value.nameEn.trim(),
      introZh: cwForm.value.introZh.trim(),
      introEn: cwForm.value.introEn.trim(),
      coverKey: cwForm.value.coverKey.trim() || null,
    };
    if (isEditMode.value && editingCoursewareId.value) {
      await updateCourseware(editingCoursewareId.value, payload);
      markClean();
      navigateBackOrList();
    } else {
      const created = await createCourseware(payload);
      markClean();
      await router.replace(`/admin/coursewares/${created.id}/levels`);
    }
  } catch (err) {
    const parsed = parseApiFormError(err, {
      nameZh: t('courseware.nameZhLabel'),
      nameEn: t('courseware.nameEnLabel'),
      introZh: t('courseware.introZhLabel'),
      introEn: t('courseware.introEnLabel'),
      coverKey: t('courseware.coverLabel'),
    });
    fieldErrors.value = parsed.fieldErrors;
    formError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

watch(editingCoursewareId, () => {
  syncPageHeader();
  void initForm();
});

onMounted(() => {
  syncPageHeader();
  void initForm();
});

onBeforeUnmount(() => {
  revokeCoverPreview();
});

onUnmounted(() => {
  pageHeaderStore.reset();
});
</script>

<template>
  <div class="min-h-full bg-slate-50">
    <div v-if="loading" class="mx-auto max-w-2xl px-4 py-12 text-center text-[13px] font-medium text-slate-600">
      {{ $t('common.loading') }}
    </div>

    <DreamEntityErrorState
      v-else-if="errorKind"
      :kind="errorKind"
      :description="errorDescription || undefined"
      @back="goBackToList"
    />

    <form v-else class="mx-auto max-w-2xl space-y-4 px-4 py-4 pb-24" @submit.prevent="submitCourseware">
      <div
        v-if="formError"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-[13px] font-medium text-rose-700"
      >
        {{ formError }}
      </div>

      <!-- Section 1: Bilingual Names & Intro -->
      <section class="rounded-2xl border border-slate-200/80 bg-white p-4">
        <div class="flex items-center gap-2">
          <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">1</span>
          <h2 class="text-[14px] font-bold text-slate-900">{{ $t('courseware.sectionBasicInfo') }}</h2>
        </div>
        <div class="mt-3 space-y-3.5">
          <DreamFormInput
            v-model="cwForm.nameZh"
            required
            :label="$t('courseware.nameZhLabel')"
            :error="fieldErrors.nameZh"
          />
          <DreamFormInput
            v-model="cwForm.nameEn"
            required
            :label="$t('courseware.nameEnLabel')"
            :error="fieldErrors.nameEn"
          />
          <div class="space-y-1.5">
            <div class="flex items-center justify-between px-0.5">
              <label class="block text-[12px] font-bold text-slate-600">
                {{ $t('courseware.introZhLabel') }}
              </label>
              <span
                :class="[
                  'font-mono text-[11px] font-medium',
                  cwForm.introZh.length > 3000 ? 'text-rose-600' : 'text-slate-500',
                ]"
              >
                {{ cwForm.introZh.length }}/3000
              </span>
            </div>
            <textarea
              v-model="cwForm.introZh"
              rows="3"
              maxlength="3000"
              :class="[
                'w-full rounded-xl border bg-slate-50/70 px-3.5 py-2.5 text-[16px] text-slate-900 outline-none transition focus:bg-white focus:ring-2',
                fieldErrors.introZh
                  ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-rose-500/15'
                  : 'border-slate-200 focus:border-indigo-500 focus:ring-indigo-500/15',
              ]"
            />
            <p v-if="fieldErrors.introZh" class="px-0.5 text-[12px] font-medium text-rose-600">
              {{ fieldErrors.introZh }}
            </p>
          </div>
          <div class="space-y-1.5">
            <div class="flex items-center justify-between px-0.5">
              <label class="block text-[12px] font-bold text-slate-600">
                {{ $t('courseware.introEnLabel') }}
              </label>
              <span
                :class="[
                  'font-mono text-[11px] font-medium',
                  cwForm.introEn.length > 3000 ? 'text-rose-600' : 'text-slate-500',
                ]"
              >
                {{ cwForm.introEn.length }}/3000
              </span>
            </div>
            <textarea
              v-model="cwForm.introEn"
              rows="3"
              maxlength="3000"
              :class="[
                'w-full rounded-xl border bg-slate-50/70 px-3.5 py-2.5 text-[16px] text-slate-900 outline-none transition focus:bg-white focus:ring-2',
                fieldErrors.introEn
                  ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-rose-500/15'
                  : 'border-slate-200 focus:border-indigo-500 focus:ring-indigo-500/15',
              ]"
            />
            <p v-if="fieldErrors.introEn" class="px-0.5 text-[12px] font-medium text-rose-600">
              {{ fieldErrors.introEn }}
            </p>
          </div>
        </div>
      </section>

      <!-- Section 2: Cover & Display Attributes -->
      <section class="rounded-2xl border border-slate-200/80 bg-white p-4">
        <div class="flex items-center gap-2">
          <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">2</span>
          <h2 class="text-[14px] font-bold text-slate-900">{{ $t('courseware.sectionCover') }}</h2>
        </div>
        <div class="mt-3 space-y-1.5">
          <label class="block px-0.5 text-[12px] font-bold text-slate-600">
            {{ $t('courseware.coverLabel') }}
          </label>
          <div class="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
            <button
              v-if="editorCoverPreviewUrl"
              type="button"
              class="grid h-14 w-14 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-xl border border-slate-200 bg-white transition hover:border-indigo-400"
              :title="$t('common.clickToZoom')"
              :aria-label="$t('common.clickToZoom')"
              @click="openImagePreview([editorCoverPreviewUrl], 0, (locale === 'en-US' ? cwForm.nameEn : cwForm.nameZh) || $t('courseware.coverLabel'))"
            >
              <img
                :src="editorCoverPreviewUrl"
                :alt="$t('courseware.coverLabel')"
                class="h-full w-full object-cover"
              />
            </button>
            <div
              v-else
              class="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-xl border border-slate-200 bg-white"
            >
              <t-icon
                :name="cwForm.coverKey ? 'image' : 'book'"
                size="22px"
                :class="cwForm.coverKey ? 'text-indigo-600' : 'text-slate-500'"
              />
            </div>
            <div class="min-w-0 flex-1 space-y-1.5">
              <p class="text-[12px] font-semibold" :class="cwForm.coverKey ? 'text-emerald-700' : 'text-slate-600'">
                {{ cwForm.coverKey ? $t('courseware.coverUploaded') : $t('courseware.coverNotUploaded') }}
              </p>
              <div class="flex flex-wrap items-center gap-2">
                <label class="inline-flex h-8 cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 text-[12px] font-semibold text-slate-800 hover:bg-slate-50">
                  {{ $t('courseware.uploadCoverBtn') }}
                  <input type="file" accept="image/*" class="hidden" @change="handleCoverUpload" />
                </label>
                <DreamButton
                  v-if="cwForm.coverKey"
                  variant="compact-pill"
                  tone="rose"
                  type="button"
                  @click="clearCover"
                >
                  {{ $t('courseware.removeCoverBtn') }}
                </DreamButton>
              </div>
            </div>
          </div>
          <p v-if="fieldErrors.coverKey" class="px-0.5 text-[12px] font-medium text-rose-600">
            {{ fieldErrors.coverKey }}
          </p>
        </div>
      </section>

      <!-- Sticky Bottom CTA Bar -->
      <div class="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div class="mx-auto flex max-w-2xl gap-2.5">
          <DreamButton variant="secondary" type="button" class="flex-1" @click="handleCancel">
            {{ $t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            type="submit"
            class="flex-[2]"
            data-testid="courseware-form-submit-btn"
            :loading="saving"
            :disabled="uploading"
          >
            {{ isEditMode ? $t('common.save') : $t('courseware.createSubmitBtn') }}
          </DreamButton>
        </div>
      </div>
    </form>

    <!-- Unsaved Changes Guard Modal -->
    <DreamModal
      v-model:visible="showLeaveModal"
      :title="$t('unsavedChanges.title')"
    >
      <p class="text-[14px] leading-relaxed text-slate-700">
        {{ $t('unsavedChanges.description') }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" @click="cancelLeave">
          {{ $t('unsavedChanges.stayBtn') }}
        </DreamButton>
        <DreamButton variant="danger" @click="confirmLeave">
          {{ $t('unsavedChanges.leaveBtn') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Fullscreen Image Preview Lightbox -->
    <DreamImagePreviewModal
      v-model:visible="imagePreview.visible"
      :images="imagePreview.images"
      :initial-index="imagePreview.initialIndex"
      :title="imagePreview.title"
    />
  </div>
</template>
