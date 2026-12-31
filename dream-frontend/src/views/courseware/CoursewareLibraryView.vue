<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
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
  buildLevelReorderPlan,
  moveItemByDirection,
  type CoursewareMoveDirection,
} from '../../utils/coursewareUi';
import {
  createCourseware,
  createCoursewareLevel,
  deleteCourseware,
  deleteCoursewareLevel,
  listCoursewareLevels,
  listCoursewares,
  toggleCoursewareStatus,
  updateCourseware,
  updateCoursewareLevel,
  uploadCoursewareImageAsset,
  type CoursewareDto,
  type CoursewareLevelDto,
  type CoursewareStatus,
} from '../../api/classesCourseware';

const { t, locale } = useI18n();
const authStore = useAuthStore();

const isAdmin = computed(() => authStore.primaryRole === 'admin');

const loading = ref(false);
const saving = ref(false);
const uploading = ref(false);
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

// Create / Edit Courseware Modal
const showCoursewareModal = ref(false);
const editingCoursewareId = ref<string | null>(null);
const coursewareModalError = ref('');
const coursewareFieldErrors = ref<Record<string, string>>({});
const coverPreviewObjectUrl = ref<string | null>(null);
const cwForm = ref({
  nameZh: '',
  nameEn: '',
  introZh: '',
  introEn: '',
  coverKey: '' as string,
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

function resolveSampleUrls(keys: string[]): string[] {
  return keys
    .map((key) => resolveImageUrl(key))
    .filter((url): url is string => Boolean(url));
}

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

function openLevelSamplePreview(keys: string[], rawIndex: number, levelTitle: string): void {
  const urls = resolveSampleUrls(keys);
  if (urls.length === 0) return;
  const targetUrl = resolveImageUrl(keys[rawIndex]);
  const resolvedIndex = targetUrl ? Math.max(0, urls.indexOf(targetUrl)) : 0;
  const cwTitle = activeCourseware.value
    ? locale.value === 'en-US'
      ? activeCourseware.value.nameEn
      : activeCourseware.value.nameZh
    : '';
  openImagePreview(urls, resolvedIndex, cwTitle || levelTitle, cwTitle ? levelTitle : '');
}

function removeLevelSampleKey(idx: number): void {
  levelForm.value.sampleImageKeys = levelForm.value.sampleImageKeys.filter((_, i) => i !== idx);
}

function moveSampleKey(idx: number, direction: CoursewareMoveDirection): void {
  levelForm.value.sampleImageKeys = moveItemByDirection(
    levelForm.value.sampleImageKeys,
    idx,
    direction
  );
}

function revokeCoverPreview(): void {
  if (coverPreviewObjectUrl.value) {
    URL.revokeObjectURL(coverPreviewObjectUrl.value);
    coverPreviewObjectUrl.value = null;
  }
}

onBeforeUnmount(() => {
  revokeCoverPreview();
});

// Confirmation Modal (Toggle Status / Delete Courseware / Delete Level)
const confirmDialog = ref<{
  visible: boolean;
  mode: 'toggle' | 'delete' | 'deleteLevel';
  item: CoursewareDto | null;
  level: CoursewareLevelDto | null;
  error: string;
}>({
  visible: false,
  mode: 'toggle',
  item: null,
  level: null,
  error: '',
});

// Levels Drawer
const showLevelsDrawer = ref(false);
const activeCourseware = ref<CoursewareDto | null>(null);
const levels = ref<CoursewareLevelDto[]>([]);
const levelsModalError = ref('');
const levelFieldErrors = ref<Record<string, string>>({});
const reorderingLevels = ref(false);
const sortedLevels = computed(() =>
  [...levels.value].sort((a, b) => a.sortOrder - b.sortOrder)
);

const levelForm = ref({
  id: '' as string,
  nameEn: '',
  sortOrder: 0,
  sampleImageKeys: [] as string[],
  status: 'ACTIVE' as CoursewareStatus,
});

const levelStatusOptions = computed(() => [
  { value: 'ACTIVE', label: t('courseware.statusActive') },
  { value: 'DISABLED', label: t('courseware.statusDisabled') },
]);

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

function openCreateCourseware(): void {
  editingCoursewareId.value = null;
  coursewareModalError.value = '';
  coursewareFieldErrors.value = {};
  revokeCoverPreview();
  cwForm.value = { nameZh: '', nameEn: '', introZh: '', introEn: '', coverKey: '' };
  showCoursewareModal.value = true;
}

function openEditCourseware(item: CoursewareDto): void {
  editingCoursewareId.value = item.id;
  coursewareModalError.value = '';
  coursewareFieldErrors.value = {};
  revokeCoverPreview();
  cwForm.value = {
    nameZh: item.nameZh,
    nameEn: item.nameEn,
    introZh: item.introZh,
    introEn: item.introEn,
    coverKey: item.coverKey ?? '',
  };
  showCoursewareModal.value = true;
}

async function handleCoverUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  uploading.value = true;
  coursewareModalError.value = '';
  try {
    cwForm.value.coverKey = await uploadCoursewareImageAsset('courseware_cover', file);
    revokeCoverPreview();
    coverPreviewObjectUrl.value = URL.createObjectURL(file);
  } catch (err) {
    const parsed = parseApiFormError(err);
    coursewareModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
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
  coursewareFieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    coursewareModalError.value = firstError;
    return false;
  }
  coursewareModalError.value = '';
  return true;
}

async function submitCourseware(): Promise<void> {
  if (!validateCoursewareForm()) return;
  saving.value = true;
  coursewareModalError.value = '';
  coursewareFieldErrors.value = {};
  successMessage.value = '';
  try {
    if (editingCoursewareId.value) {
      await updateCourseware(editingCoursewareId.value, {
        nameZh: cwForm.value.nameZh.trim(),
        nameEn: cwForm.value.nameEn.trim(),
        introZh: cwForm.value.introZh.trim(),
        introEn: cwForm.value.introEn.trim(),
        coverKey: cwForm.value.coverKey.trim() || null,
      });
    } else {
      await createCourseware({
        nameZh: cwForm.value.nameZh.trim(),
        nameEn: cwForm.value.nameEn.trim(),
        introZh: cwForm.value.introZh.trim(),
        introEn: cwForm.value.introEn.trim(),
        coverKey: cwForm.value.coverKey.trim() || null,
      });
    }
    showCoursewareModal.value = false;
    successMessage.value = t('common.saveSuccess');
    await loadCatalog();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      nameZh: t('courseware.nameZhLabel'),
      nameEn: t('courseware.nameEnLabel'),
      introZh: t('courseware.introZhLabel'),
      introEn: t('courseware.introEnLabel'),
      coverKey: t('courseware.coverLabel'),
    });
    coursewareFieldErrors.value = parsed.fieldErrors;
    coursewareModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

function promptToggleStatus(item: CoursewareDto): void {
  confirmDialog.value = {
    visible: true,
    mode: 'toggle',
    item,
    level: null,
    error: '',
  };
}

function promptDeleteCourseware(item: CoursewareDto): void {
  confirmDialog.value = {
    visible: true,
    mode: 'delete',
    item,
    level: null,
    error: '',
  };
}

function promptDeleteLevel(lvl: CoursewareLevelDto): void {
  confirmDialog.value = {
    visible: true,
    mode: 'deleteLevel',
    item: activeCourseware.value,
    level: lvl,
    error: '',
  };
}

const confirmDialogTitle = computed(() => {
  if (confirmDialog.value.mode === 'toggle') return t('courseware.confirmToggleTitle');
  if (confirmDialog.value.mode === 'delete') return t('courseware.confirmDeleteTitle');
  return t('courseware.confirmDeleteLevelTitle');
});

const confirmDialogBody = computed(() => {
  const item = confirmDialog.value.item;
  if (confirmDialog.value.mode === 'toggle' && item) {
    const name = locale.value === 'en-US' ? item.nameEn : item.nameZh;
    return item.status === 'ACTIVE'
      ? t('courseware.confirmToggleDisableDesc', { name })
      : t('courseware.confirmToggleEnableDesc', { name });
  }
  if (confirmDialog.value.mode === 'delete' && item) {
    const name = locale.value === 'en-US' ? item.nameEn : item.nameZh;
    return t('courseware.confirmDeleteDesc', { name });
  }
  if (confirmDialog.value.mode === 'deleteLevel' && confirmDialog.value.level) {
    return t('courseware.confirmDeleteLevelDesc', { name: confirmDialog.value.level.nameEn });
  }
  return '';
});

async function submitConfirmDialog(): Promise<void> {
  saving.value = true;
  confirmDialog.value.error = '';
  try {
    if (confirmDialog.value.mode === 'toggle' && confirmDialog.value.item) {
      const nextStatus: CoursewareStatus =
        confirmDialog.value.item.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
      await toggleCoursewareStatus(confirmDialog.value.item.id, nextStatus);
      await loadCatalog();
    } else if (confirmDialog.value.mode === 'delete' && confirmDialog.value.item) {
      await deleteCourseware(confirmDialog.value.item.id);
      await loadCatalog();
    } else if (
      confirmDialog.value.mode === 'deleteLevel' &&
      activeCourseware.value &&
      confirmDialog.value.level
    ) {
      await deleteCoursewareLevel(activeCourseware.value.id, confirmDialog.value.level.id);
      levels.value = await listCoursewareLevels(activeCourseware.value.id, !isAdmin.value);
    }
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

async function openLevelsDrawer(item: CoursewareDto): Promise<void> {
  activeCourseware.value = item;
  levelsModalError.value = '';
  levelFieldErrors.value = {};
  reorderingLevels.value = false;
  levelForm.value = { id: '', nameEn: '', sortOrder: 0, sampleImageKeys: [], status: 'ACTIVE' };
  showLevelsDrawer.value = true;
  try {
    levels.value = await listCoursewareLevels(item.id, !isAdmin.value);
  } catch (err) {
    const parsed = parseApiFormError(err);
    levelsModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  }
}

async function moveLevel(lvl: CoursewareLevelDto, direction: CoursewareMoveDirection): Promise<void> {
  if (!activeCourseware.value || reorderingLevels.value || saving.value) return;
  const sorted = sortedLevels.value;
  const index = sorted.findIndex((item) => item.id === lvl.id);
  if (index === -1) return;
  const plan = buildLevelReorderPlan(sorted, index, direction);
  if (plan.updates.length === 0) return;
  reorderingLevels.value = true;
  levelsModalError.value = '';
  try {
    for (const update of plan.updates) {
      await updateCoursewareLevel(activeCourseware.value.id, update.levelId, {
        sortOrder: update.sortOrder,
      });
    }
    levels.value = await listCoursewareLevels(activeCourseware.value.id, !isAdmin.value);
  } catch (err) {
    const parsed = parseApiFormError(err);
    levelsModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
    try {
      levels.value = await listCoursewareLevels(activeCourseware.value.id, !isAdmin.value);
    } catch {
      // Keep the current list when the recovery reload also fails.
    }
  } finally {
    reorderingLevels.value = false;
  }
}

function editLevel(lvl: CoursewareLevelDto): void {
  levelsModalError.value = '';
  levelFieldErrors.value = {};
  levelForm.value = {
    id: lvl.id,
    nameEn: lvl.nameEn,
    sortOrder: lvl.sortOrder,
    sampleImageKeys: [...lvl.sampleImageKeys],
    status: lvl.status,
  };
}

async function handleSampleUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file || levelForm.value.sampleImageKeys.length >= 9) return;
  uploading.value = true;
  levelsModalError.value = '';
  try {
    const key = await uploadCoursewareImageAsset('courseware_sample', file);
    levelForm.value.sampleImageKeys = [...levelForm.value.sampleImageKeys, key];
  } catch (err) {
    const parsed = parseApiFormError(err);
    levelsModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    uploading.value = false;
    input.value = '';
  }
}

function validateLevelForm(): boolean {
  const errors: Record<string, string> = {};
  if (!levelForm.value.nameEn.trim()) {
    errors.nameEn = t('common.fieldRequired', { field: t('courseware.levelNameEnLabel') });
  }
  const sortNum = Number(levelForm.value.sortOrder);
  if (!Number.isFinite(sortNum) || sortNum < 0 || sortNum > 30) {
    errors.sortOrder = t('courseware.validation.sortOrderRange');
  }
  levelFieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    levelsModalError.value = firstError;
    return false;
  }
  levelsModalError.value = '';
  return true;
}

async function submitLevel(): Promise<void> {
  if (!activeCourseware.value) return;
  if (!validateLevelForm()) return;
  saving.value = true;
  levelsModalError.value = '';
  levelFieldErrors.value = {};
  try {
    const clampedSort = Math.max(0, Math.min(30, Number(levelForm.value.sortOrder) || 0));
    if (levelForm.value.id) {
      await updateCoursewareLevel(activeCourseware.value.id, levelForm.value.id, {
        nameEn: levelForm.value.nameEn.trim(),
        sortOrder: clampedSort,
        sampleImageKeys: levelForm.value.sampleImageKeys,
        status: levelForm.value.status,
      });
    } else {
      await createCoursewareLevel(activeCourseware.value.id, {
        nameEn: levelForm.value.nameEn.trim(),
        sortOrder: clampedSort,
        sampleImageKeys: levelForm.value.sampleImageKeys,
        status: levelForm.value.status,
      });
    }
    levelForm.value = { id: '', nameEn: '', sortOrder: 0, sampleImageKeys: [], status: 'ACTIVE' };
    levels.value = await listCoursewareLevels(activeCourseware.value.id, !isAdmin.value);
  } catch (err) {
    const parsed = parseApiFormError(err, {
      nameEn: t('courseware.levelNameEnLabel'),
      sortOrder: t('courseware.sortOrderLabel'),
      status: t('courseware.statusActive'),
    });
    levelFieldErrors.value = parsed.fieldErrors;
    levelsModalError.value =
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
        <DreamButton v-if="isAdmin" variant="primary" @click="openCreateCourseware">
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

          <div class="mt-4 flex flex-wrap gap-1.5 border-t border-slate-200/80 pt-3">
            <DreamButton variant="compact-pill" tone="indigo" @click="openLevelsDrawer(item)">
              {{ $t('courseware.levelsTitle') }}
            </DreamButton>
            <template v-if="isAdmin">
              <DreamButton variant="compact-pill" tone="neutral" @click="openEditCourseware(item)">
                {{ $t('courseware.editBtn') }}
              </DreamButton>
              <DreamButton variant="compact-pill" tone="amber" @click="promptToggleStatus(item)">
                {{ item.status === 'ACTIVE' ? $t('courseware.toggleDisable') : $t('courseware.toggleEnable') }}
              </DreamButton>
              <DreamButton variant="compact-pill" tone="rose" @click="promptDeleteCourseware(item)">
                {{ $t('courseware.deleteBtn') }}
              </DreamButton>
            </template>
          </div>
        </DreamCard>
      </div>
    </div>

    <!-- Create / Edit Courseware Bottom Sheet -->
    <DreamBottomSheet
      v-model:visible="showCoursewareModal"
      body-tone="muted"
      :title="editingCoursewareId ? $t('courseware.editBtn') : $t('courseware.createBtn')"
      :error-message="coursewareModalError"
    >
      <div class="space-y-4">
        <section class="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3.5">
          <DreamFormInput
            v-model="cwForm.nameZh"
            required
            :label="$t('courseware.nameZhLabel')"
            :error="coursewareFieldErrors.nameZh"
          />
          <DreamFormInput
            v-model="cwForm.nameEn"
            required
            :label="$t('courseware.nameEnLabel')"
            :error="coursewareFieldErrors.nameEn"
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
              rows="2"
              maxlength="3000"
              :class="[
                'w-full rounded-xl border bg-slate-50/70 px-3.5 py-2.5 text-[16px] text-slate-900 outline-none transition focus:bg-white focus:ring-2',
                coursewareFieldErrors.introZh
                  ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-rose-500/15'
                  : 'border-slate-200 focus:border-indigo-500 focus:ring-indigo-500/15',
              ]"
            />
            <p v-if="coursewareFieldErrors.introZh" class="px-0.5 text-[12px] font-medium text-rose-600">
              {{ coursewareFieldErrors.introZh }}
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
              rows="2"
              maxlength="3000"
              :class="[
                'w-full rounded-xl border bg-slate-50/70 px-3.5 py-2.5 text-[16px] text-slate-900 outline-none transition focus:bg-white focus:ring-2',
                coursewareFieldErrors.introEn
                  ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-rose-500/15'
                  : 'border-slate-200 focus:border-indigo-500 focus:ring-indigo-500/15',
              ]"
            />
            <p v-if="coursewareFieldErrors.introEn" class="px-0.5 text-[12px] font-medium text-rose-600">
              {{ coursewareFieldErrors.introEn }}
            </p>
          </div>
          <div class="space-y-1.5">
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
                    @click="clearCover"
                  >
                    {{ $t('courseware.removeCoverBtn') }}
                  </DreamButton>
                </div>
              </div>
            </div>
            <p v-if="coursewareFieldErrors.coverKey" class="px-0.5 text-[12px] font-medium text-rose-600">
              {{ coursewareFieldErrors.coverKey }}
            </p>
          </div>
        </section>
      </div>

      <template #footer>
        <div class="flex gap-2.5">
          <DreamButton variant="secondary" class="flex-1" @click="showCoursewareModal = false">
            {{ $t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-[2]"
            :loading="saving"
            :disabled="uploading"
            @click="submitCourseware"
          >
            {{ $t('common.confirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Levels Bottom Sheet -->
    <DreamBottomSheet
      v-model:visible="showLevelsDrawer"
      :title="activeCourseware ? `${$t('courseware.levelsTitle')} · ${locale === 'en-US' ? activeCourseware.nameEn : activeCourseware.nameZh}` : $t('courseware.levelsTitle')"
      :error-message="levelsModalError"
    >
      <div v-if="activeCourseware" class="space-y-4">
        <div v-if="isAdmin" class="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm">
          <div class="grid grid-cols-3 gap-2.5">
            <div class="col-span-2">
              <DreamFormInput
                v-model="levelForm.nameEn"
                required
                :label="$t('courseware.levelNameEnLabel')"
                :error="levelFieldErrors.nameEn"
              />
            </div>
            <div>
              <DreamFormInput
                v-model="levelForm.sortOrder"
                type="number"
                inputmode="numeric"
                :label="$t('courseware.sortOrderLabel')"
                :error="levelFieldErrors.sortOrder"
              />
            </div>
          </div>
          <div v-if="levelForm.sampleImageKeys.length > 0" class="flex flex-wrap gap-2">
            <div
              v-for="(sampleKey, idx) in levelForm.sampleImageKeys"
              :key="`${sampleKey}-${idx}`"
              class="relative h-12 w-12 shrink-0"
            >
              <button
                v-if="resolveImageUrl(sampleKey)"
                type="button"
                class="h-full w-full cursor-pointer overflow-hidden rounded-lg border border-slate-200 bg-white transition hover:border-indigo-400"
                :title="$t('common.clickToZoom')"
                :aria-label="$t('common.clickToZoom')"
                @click="openLevelSamplePreview(levelForm.sampleImageKeys, idx, levelForm.nameEn || $t('courseware.sampleImagesLabel'))"
              >
                <img
                  :src="resolveImageUrl(sampleKey)!"
                  :alt="`${levelForm.nameEn || $t('courseware.sampleImagesLabel')} #${idx + 1}`"
                  class="h-full w-full object-cover"
                />
              </button>
              <div
                v-else
                class="grid h-full w-full place-items-center rounded-lg border border-slate-200 bg-white text-indigo-600"
              >
                <t-icon name="image" size="18px" />
              </div>
              <button
                type="button"
                class="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full border border-white bg-rose-600 text-[11px] font-bold text-white hover:bg-rose-700"
                :aria-label="$t('courseware.removeSampleBtn')"
                :title="$t('courseware.removeSampleBtn')"
                @click="removeLevelSampleKey(idx)"
              >
                ×
              </button>
              <div class="absolute inset-x-0 bottom-0 flex items-center justify-between gap-0.5 rounded-b-lg bg-white/90 px-0.5 py-0.5">
                <button
                  type="button"
                  :data-testid="`sample-move-up-${idx}`"
                  class="grid h-4 w-4 place-items-center rounded bg-white text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-30"
                  :disabled="idx === 0"
                  :aria-label="$t('courseware.moveUp')"
                  :title="$t('courseware.moveUp')"
                  @click="moveSampleKey(idx, 'up')"
                >
                  <t-icon name="chevron-up" size="10px" />
                </button>
                <button
                  type="button"
                  :data-testid="`sample-move-down-${idx}`"
                  class="grid h-4 w-4 place-items-center rounded bg-white text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-30"
                  :disabled="idx === levelForm.sampleImageKeys.length - 1"
                  :aria-label="$t('courseware.moveDown')"
                  :title="$t('courseware.moveDown')"
                  @click="moveSampleKey(idx, 'down')"
                >
                  <t-icon name="chevron-down" size="10px" />
                </button>
              </div>
            </div>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <label class="inline-flex h-9 cursor-pointer items-center rounded-xl border border-slate-300 bg-white px-3 text-[12px] font-semibold text-slate-800 hover:bg-slate-50">
              {{ $t('courseware.uploadSampleBtn') }} ({{ levelForm.sampleImageKeys.length }}/9)
              <input type="file" accept="image/*" class="hidden" @change="handleSampleUpload" />
            </label>
            <div class="flex flex-wrap items-center gap-2">
              <DreamFilterPills
                v-model="levelForm.status"
                :options="levelStatusOptions"
              />
              <DreamButton
                variant="primary"
                :loading="saving"
                :disabled="uploading"
                @click="submitLevel"
              >
                {{ levelForm.id ? $t('common.save') : $t('courseware.addLevelBtn') }}
              </DreamButton>
            </div>
          </div>
        </div>

        <div class="space-y-2">
          <div v-if="sortedLevels.length === 0" class="py-8 text-center text-[12px] font-medium text-slate-500">
            {{ $t('courseware.noLevels') }}
          </div>
          <div
            v-for="(lvl, idx) in sortedLevels"
            :key="lvl.id"
            class="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[14px]"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <span class="mr-2 rounded bg-white border border-slate-200 px-1.5 py-0.5 text-[12px] font-bold text-slate-700">
                  #{{ lvl.sortOrder }}
                </span>
                <span class="font-semibold text-slate-900">{{ lvl.nameEn }}</span>
                <span class="ml-2 text-[12px] font-medium text-slate-600">({{ lvl.sampleImageKeys.length }}/9)</span>
              </div>
              <div v-if="isAdmin" class="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  :data-testid="`level-move-up-${lvl.id}`"
                  class="grid h-7 w-7 place-items-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-30"
                  :disabled="reorderingLevels || saving || idx === 0"
                  :aria-label="$t('courseware.moveUp')"
                  :title="$t('courseware.moveUp')"
                  @click="moveLevel(lvl, 'up')"
                >
                  <t-icon name="chevron-up" size="14px" />
                </button>
                <button
                  type="button"
                  :data-testid="`level-move-down-${lvl.id}`"
                  class="grid h-7 w-7 place-items-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-30"
                  :disabled="reorderingLevels || saving || idx === sortedLevels.length - 1"
                  :aria-label="$t('courseware.moveDown')"
                  :title="$t('courseware.moveDown')"
                  @click="moveLevel(lvl, 'down')"
                >
                  <t-icon name="chevron-down" size="14px" />
                </button>
                <DreamButton variant="compact-pill" tone="neutral" @click="editLevel(lvl)">
                  {{ $t('courseware.editBtn') }}
                </DreamButton>
                <DreamButton variant="compact-pill" tone="rose" @click="promptDeleteLevel(lvl)">
                  {{ $t('courseware.deleteBtn') }}
                </DreamButton>
              </div>
            </div>
            <div v-if="lvl.sampleImageKeys.length > 0" class="flex flex-wrap gap-1.5">
              <template
                v-for="(sampleKey, idx) in lvl.sampleImageKeys"
                :key="`${lvl.id}-sample-${idx}`"
              >
                <button
                  v-if="resolveImageUrl(sampleKey)"
                  type="button"
                  class="h-10 w-10 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-slate-200 bg-white transition hover:border-indigo-400"
                  :title="$t('common.clickToZoom')"
                  :aria-label="$t('common.clickToZoom')"
                  @click="openLevelSamplePreview(lvl.sampleImageKeys, idx, lvl.nameEn)"
                >
                  <img
                    :src="resolveImageUrl(sampleKey)!"
                    :alt="`${lvl.nameEn} #${idx + 1}`"
                    class="h-full w-full object-cover"
                  />
                </button>
              </template>
            </div>
          </div>
        </div>
      </div>
    </DreamBottomSheet>

    <!-- Confirmation Modal -->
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
