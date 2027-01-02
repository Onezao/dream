<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import {
  DreamButton,
  DreamCard,
  DreamFilterPills,
  DreamFormInput,
  DreamImagePreviewModal,
  DreamModal,
  type DreamFilterOption,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  deleteCourseware,
  listCoursewares,
  toggleCoursewareStatus,
  type CoursewareDto,
  type CoursewareStatus,
} from '../../api/classesCourseware';

const { t, locale } = useI18n();
const router = useRouter();
const authStore = useAuthStore();

const isAdmin = computed(() => authStore.primaryRole === 'admin');

const loading = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const successMessage = ref('');

const coursewares = ref<CoursewareDto[]>([]);
const searchKeyword = ref('');
const statusFilter = ref<'ALL' | CoursewareStatus>('ALL');

const statusFilterOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('courseware.filterAll') },
  { value: 'ACTIVE', label: t('courseware.filterActive') },
  { value: 'DISABLED', label: t('courseware.filterDisabled') },
]);

const totalCount = computed(() => coursewares.value.length);
const activeCount = computed(
  () => coursewares.value.filter((item) => item.status === 'ACTIVE').length
);
const disabledCount = computed(
  () => coursewares.value.filter((item) => item.status === 'DISABLED').length
);

const filteredCoursewares = computed(() => {
  const kw = searchKeyword.value.trim().toLowerCase();
  return coursewares.value.filter((item) => {
    if (statusFilter.value !== 'ALL' && item.status !== statusFilter.value) {
      return false;
    }
    if (!kw) return true;
    return (
      item.nameZh.toLowerCase().includes(kw) ||
      item.nameEn.toLowerCase().includes(kw)
    );
  });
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

// Image Lightbox Preview
const imagePreview = ref<{
  visible: boolean;
  images: string[];
  initialIndex: number;
  title: string;
  subtitle: string;
}>({
  visible: false,
  images: [],
  initialIndex: 0,
  title: '',
  subtitle: '',
});

function openImagePreview(images: string[], initialIndex = 0, title = '', subtitle = ''): void {
  const valid = images.filter(Boolean);
  if (valid.length === 0) return;
  imagePreview.value = {
    visible: true,
    images: valid,
    initialIndex,
    title,
    subtitle,
  };
}

// Lightweight Confirmation Modal (Toggle Status / Delete Courseware)
const confirmDialog = ref<{
  visible: boolean;
  mode: 'toggle' | 'delete';
  item: CoursewareDto | null;
  error: string;
}>({
  visible: false,
  mode: 'toggle',
  item: null,
  error: '',
});

async function loadCatalog(): Promise<void> {
  loading.value = true;
  errorMessage.value = '';
  try {
    coursewares.value = await listCoursewares();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    loading.value = false;
  }
}

function goToCreateCourseware(): void {
  void router.push('/admin/coursewares/new');
}

function goToEditCourseware(item: CoursewareDto): void {
  void router.push(`/admin/coursewares/${item.id}/edit`);
}

function goToLevelsPage(item: CoursewareDto): void {
  void router.push(`/admin/coursewares/${item.id}/levels`);
}

function promptToggleStatus(item: CoursewareDto): void {
  confirmDialog.value = {
    visible: true,
    mode: 'toggle',
    item,
    error: '',
  };
}

function promptDeleteCourseware(item: CoursewareDto): void {
  confirmDialog.value = {
    visible: true,
    mode: 'delete',
    item,
    error: '',
  };
}

const confirmDialogTitle = computed(() =>
  confirmDialog.value.mode === 'toggle'
    ? t('courseware.confirmToggleTitle')
    : t('courseware.confirmDeleteTitle')
);

const confirmDialogBody = computed(() => {
  const item = confirmDialog.value.item;
  if (!item) return '';
  const name = locale.value === 'en-US' ? item.nameEn : item.nameZh;
  if (confirmDialog.value.mode === 'toggle') {
    return item.status === 'ACTIVE'
      ? t('courseware.confirmToggleDisableDesc', { name })
      : t('courseware.confirmToggleEnableDesc', { name });
  }
  return t('courseware.confirmDeleteDesc', { name });
});

async function submitConfirmDialog(): Promise<void> {
  if (!confirmDialog.value.item) return;
  saving.value = true;
  confirmDialog.value.error = '';
  try {
    if (confirmDialog.value.mode === 'toggle') {
      const nextStatus: CoursewareStatus =
        confirmDialog.value.item.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
      await toggleCoursewareStatus(confirmDialog.value.item.id, nextStatus);
    } else {
      await deleteCourseware(confirmDialog.value.item.id);
    }
    await loadCatalog();
    confirmDialog.value.visible = false;
    successMessage.value = t('common.saveSuccess');
  } catch (err) {
    const parsed = parseApiFormError(err);
    confirmDialog.value.error =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

onMounted(() => {
  void loadCatalog();
});
</script>

<template>
  <div class="min-h-full bg-white">
    <div class="mx-auto w-full min-w-0 max-w-4xl space-y-4 px-4 py-4">
      <!-- Header directly on bg-white -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0">
          <h1 class="text-[18px] font-bold tracking-tight text-slate-900">
            {{ $t('courseware.pageTitle') }}
          </h1>
          <p class="mt-0.5 text-[12px] font-medium text-slate-600">
            {{ $t('courseware.pageSubtitle') }}
          </p>
        </div>
        <DreamButton v-if="isAdmin" variant="primary" @click="goToCreateCourseware">
          {{ $t('courseware.createBtn') }}
        </DreamButton>
      </div>

      <!-- 3-col KPI summary -->
      <div class="grid grid-cols-3 gap-2.5">
        <div class="rounded-2xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
          <p class="text-[12px] font-medium text-slate-600">{{ $t('courseware.kpiTotal') }}</p>
          <p class="mt-0.5 font-mono text-[18px] font-bold text-slate-900">{{ totalCount }}</p>
        </div>
        <div class="rounded-2xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
          <p class="text-[12px] font-medium text-slate-600">{{ $t('courseware.kpiActive') }}</p>
          <p class="mt-0.5 font-mono text-[18px] font-bold text-emerald-700">{{ activeCount }}</p>
        </div>
        <div class="rounded-2xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
          <p class="text-[12px] font-medium text-slate-600">{{ $t('courseware.kpiDisabled') }}</p>
          <p class="mt-0.5 font-mono text-[18px] font-bold text-slate-700">{{ disabledCount }}</p>
        </div>
      </div>

      <div
        v-if="errorMessage"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-[13px] font-medium text-rose-700"
      >
        {{ errorMessage }}
      </div>
      <div
        v-if="successMessage"
        class="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[13px] font-medium text-emerald-700"
      >
        {{ successMessage }}
      </div>

      <!-- Search + Filter Pills -->
      <div class="space-y-2.5">
        <DreamFormInput
          v-model="searchKeyword"
          clearable
          :placeholder="$t('courseware.searchPlaceholder')"
        >
          <template #prefix>
            <t-icon name="search" size="16px" class="text-slate-500" />
          </template>
        </DreamFormInput>

        <DreamFilterPills
          v-if="isAdmin"
          v-model="statusFilter"
          :options="statusFilterOptions"
        />
      </div>

      <div
        v-if="loading"
        class="rounded-2xl border border-slate-200 bg-slate-50/70 p-8 text-center text-[13px] font-medium text-slate-600"
      >
        {{ $t('common.loading') }}
      </div>

      <div
        v-else-if="filteredCoursewares.length === 0"
        class="rounded-2xl border border-dashed border-slate-300 bg-slate-50/60 p-8 text-center text-[13px] font-medium text-slate-600"
      >
        {{ $t('courseware.empty') }}
      </div>

      <div v-else class="grid w-full min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
        <DreamCard
          v-for="item in filteredCoursewares"
          :key="item.id"
          :variant="item.status === 'ACTIVE' ? 'neutral' : 'archived'"
          class="flex min-w-0 flex-col justify-between"
        >
          <div class="space-y-2.5">
            <div class="flex items-start gap-3">
              <!-- Cover Thumbnail Preview -->
              <button
                v-if="resolveImageUrl(item.coverKey)"
                type="button"
                class="grid h-14 w-14 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-xl border border-slate-200 bg-white transition hover:border-indigo-400"
                :title="$t('common.clickToZoom')"
                :aria-label="$t('common.clickToZoom')"
                @click="openImagePreview([resolveImageUrl(item.coverKey)!], 0, locale === 'en-US' ? item.nameEn : item.nameZh)"
              >
                <img
                  :src="resolveImageUrl(item.coverKey)!"
                  :alt="locale === 'en-US' ? item.nameEn : item.nameZh"
                  class="h-full w-full object-cover"
                />
              </button>
              <div
                v-else
                class="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-xl border border-slate-200 bg-white"
              >
                <t-icon
                  :name="item.coverKey ? 'image' : 'book'"
                  size="22px"
                  :class="item.coverKey ? 'text-indigo-600' : 'text-slate-500'"
                />
              </div>

              <div class="min-w-0 flex-1">
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0">
                    <h2 class="truncate text-[16px] font-bold text-slate-900">
                      {{ locale === 'en-US' ? item.nameEn : item.nameZh }}
                    </h2>
                    <p class="truncate text-[12px] font-medium text-slate-600">
                      {{ locale === 'en-US' ? item.nameZh : item.nameEn }}
                    </p>
                  </div>
                  <span
                    class="shrink-0 rounded-full border px-2.5 py-0.5 text-[12px] font-bold"
                    :class="
                      item.status === 'ACTIVE'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-slate-300 bg-white text-slate-700'
                    "
                  >
                    {{ item.status === 'ACTIVE' ? $t('courseware.statusActive') : $t('courseware.statusDisabled') }}
                  </span>
                </div>
              </div>
            </div>

            <p
              v-if="locale === 'en-US' ? item.introEn : item.introZh"
              class="line-clamp-2 text-[12px] font-medium text-slate-600"
            >
              {{ locale === 'en-US' ? item.introEn : item.introZh }}
            </p>
          </div>

          <div v-if="isAdmin" class="mt-4 flex flex-wrap gap-1.5 border-t border-slate-200/80 pt-3">
            <DreamButton variant="compact-pill" tone="indigo" @click="goToLevelsPage(item)">
              {{ $t('courseware.levelsTitle') }}
            </DreamButton>
            <DreamButton variant="compact-pill" tone="neutral" @click="goToEditCourseware(item)">
              {{ $t('courseware.editBtn') }}
            </DreamButton>
            <DreamButton variant="compact-pill" tone="amber" @click="promptToggleStatus(item)">
              {{ item.status === 'ACTIVE' ? $t('courseware.toggleDisable') : $t('courseware.toggleEnable') }}
            </DreamButton>
            <DreamButton variant="compact-pill" tone="rose" @click="promptDeleteCourseware(item)">
              {{ $t('courseware.deleteBtn') }}
            </DreamButton>
          </div>
        </DreamCard>
      </div>
    </div>

    <!-- Lightweight Confirmation Modal -->
    <DreamModal
      v-model:visible="confirmDialog.visible"
      :title="confirmDialogTitle"
      :error-message="confirmDialog.error"
    >
      <p class="text-[14px] leading-relaxed text-slate-700">
        {{ confirmDialogBody }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" @click="confirmDialog.visible = false">
          {{ $t('common.cancel') }}
        </DreamButton>
        <DreamButton
          :variant="confirmDialog.mode === 'toggle' ? 'primary' : 'danger'"
          :loading="saving"
          @click="submitConfirmDialog"
        >
          {{ $t('common.confirm') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Fullscreen Image Preview Lightbox -->
    <DreamImagePreviewModal
      v-model:visible="imagePreview.visible"
      :images="imagePreview.images"
      :initial-index="imagePreview.initialIndex"
      :title="imagePreview.title"
      :subtitle="imagePreview.subtitle"
    />
  </div>
</template>
