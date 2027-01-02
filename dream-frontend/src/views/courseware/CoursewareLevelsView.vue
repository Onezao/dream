<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { usePageHeaderStore } from '../../stores/pageHeader';
import {
  DreamButton,
  DreamCard,
  DreamEntityErrorState,
  DreamFilterPills,
  DreamFormInput,
  DreamImagePreviewModal,
  DreamModal,
  type DreamEntityErrorKind,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  buildLevelReorderPlan,
  moveItemByDirection,
  type CoursewareMoveDirection,
} from '../../utils/coursewareUi';
import {
  createCoursewareLevel,
  deleteCoursewareLevel,
  getCoursewareById,
  listCoursewareLevels,
  updateCoursewareLevel,
  uploadCoursewareImageAsset,
  type CoursewareDto,
  type CoursewareLevelDto,
  type CoursewareStatus,
} from '../../api/classesCourseware';

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const pageHeaderStore = usePageHeaderStore();

const fallbackListPath = '/admin/coursewares';
const coursewareId = computed(() => String(route.params.id ?? '').trim());

const loading = ref(false);
const saving = ref(false);
const uploading = ref(false);
const reorderingLevels = ref(false);
const errorKind = ref<DreamEntityErrorKind | null>(null);
const errorDescription = ref('');
const actionError = ref('');
const successMessage = ref('');
const levelFieldErrors = ref<Record<string, string>>({});

const courseware = ref<CoursewareDto | null>(null);
const levels = ref<CoursewareLevelDto[]>([]);

const sortedLevels = computed(() =>
  [...levels.value].sort((a, b) => a.sortOrder - b.sortOrder)
);

const levelForm = ref({
  id: '',
  nameEn: '',
  sortOrder: 0,
  sampleImageKeys: [] as string[],
  status: 'ACTIVE' as CoursewareStatus,
});

const levelStatusOptions = computed(() => [
  { value: 'ACTIVE', label: t('courseware.statusActive') },
  { value: 'DISABLED', label: t('courseware.statusDisabled') },
]);

const confirmDialog = ref<{
  visible: boolean;
  mode: 'deleteLevel' | 'toggleLevel' | 'saveDisableLevel';
  level: CoursewareLevelDto | null;
  targetStatus: CoursewareStatus;
  error: string;
}>({
  visible: false,
  mode: 'deleteLevel',
  level: null,
  targetStatus: 'DISABLED',
  error: '',
});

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
  const cwTitle = courseware.value
    ? locale.value === 'en-US'
      ? courseware.value.nameEn
      : courseware.value.nameZh
    : '';
  openImagePreview(urls, resolvedIndex, cwTitle || levelTitle, cwTitle ? levelTitle : '');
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

function goBackToList(): void {
  void router.push(fallbackListPath);
}

function goToEditCourseware(): void {
  if (!courseware.value) return;
  void router.push(`/admin/coursewares/${courseware.value.id}/edit`);
}

function syncPageHeader(): void {
  pageHeaderStore.setOverride({
    title: t('courseware.levelsTitle'),
    showBack: true,
    helpKey: 'coursewares',
  });
}

function resetLevelForm(): void {
  levelFieldErrors.value = {};
  levelForm.value = {
    id: '',
    nameEn: '',
    sortOrder: 0,
    sampleImageKeys: [],
    status: 'ACTIVE',
  };
}

async function refreshLevels(): Promise<void> {
  if (!coursewareId.value) return;
  levels.value = await listCoursewareLevels(coursewareId.value, false);
}

async function loadPage(): Promise<void> {
  if (!coursewareId.value) {
    errorKind.value = 'not_found';
    return;
  }
  loading.value = true;
  errorKind.value = null;
  errorDescription.value = '';
  actionError.value = '';
  successMessage.value = '';
  resetLevelForm();
  try {
    const [cw, levelRows] = await Promise.all([
      getCoursewareById(coursewareId.value),
      listCoursewareLevels(coursewareId.value, false),
    ]);
    courseware.value = cw;
    levels.value = levelRows;
  } catch (err) {
    courseware.value = null;
    errorKind.value = resolveErrorKind(err);
    errorDescription.value = parseApiFormError(err).summary || '';
  } finally {
    loading.value = false;
  }
}

function editLevel(lvl: CoursewareLevelDto): void {
  actionError.value = '';
  levelFieldErrors.value = {};
  levelForm.value = {
    id: lvl.id,
    nameEn: lvl.nameEn,
    sortOrder: lvl.sortOrder,
    sampleImageKeys: [...lvl.sampleImageKeys],
    status: lvl.status,
  };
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

async function handleSampleUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file || levelForm.value.sampleImageKeys.length >= 9) return;
  uploading.value = true;
  actionError.value = '';
  try {
    const key = await uploadCoursewareImageAsset('courseware_sample', file);
    levelForm.value.sampleImageKeys = [...levelForm.value.sampleImageKeys, key];
  } catch (err) {
    const parsed = parseApiFormError(err);
    actionError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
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
    actionError.value = firstError;
    return false;
  }
  actionError.value = '';
  return true;
}

async function persistLevelForm(): Promise<void> {
  if (!courseware.value) return;
  saving.value = true;
  actionError.value = '';
  levelFieldErrors.value = {};
  successMessage.value = '';
  try {
    const clampedSort = Math.max(0, Math.min(30, Number(levelForm.value.sortOrder) || 0));
    if (levelForm.value.id) {
      await updateCoursewareLevel(courseware.value.id, levelForm.value.id, {
        nameEn: levelForm.value.nameEn.trim(),
        sortOrder: clampedSort,
        sampleImageKeys: levelForm.value.sampleImageKeys,
        status: levelForm.value.status,
      });
    } else {
      await createCoursewareLevel(courseware.value.id, {
        nameEn: levelForm.value.nameEn.trim(),
        sortOrder: clampedSort,
        sampleImageKeys: levelForm.value.sampleImageKeys,
        status: levelForm.value.status,
      });
    }
    resetLevelForm();
    await refreshLevels();
    successMessage.value = t('common.saveSuccess');
  } catch (err) {
    const parsed = parseApiFormError(err, {
      nameEn: t('courseware.levelNameEnLabel'),
      sortOrder: t('courseware.sortOrderLabel'),
      status: t('courseware.statusActive'),
    });
    levelFieldErrors.value = parsed.fieldErrors;
    actionError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

async function submitLevel(): Promise<void> {
  if (!courseware.value) return;
  if (!validateLevelForm()) return;

  if (levelForm.value.id && levelForm.value.status === 'DISABLED') {
    const existing = levels.value.find((item) => item.id === levelForm.value.id);
    if (existing && existing.status === 'ACTIVE') {
      confirmDialog.value = {
        visible: true,
        mode: 'saveDisableLevel',
        level: existing,
        targetStatus: 'DISABLED',
        error: '',
      };
      return;
    }
  }

  await persistLevelForm();
}

async function moveLevel(lvl: CoursewareLevelDto, direction: CoursewareMoveDirection): Promise<void> {
  if (!courseware.value || reorderingLevels.value || saving.value) return;
  const sorted = sortedLevels.value;
  const index = sorted.findIndex((item) => item.id === lvl.id);
  if (index === -1) return;
  const plan = buildLevelReorderPlan(sorted, index, direction);
  if (plan.updates.length === 0) return;
  reorderingLevels.value = true;
  actionError.value = '';
  try {
    for (const update of plan.updates) {
      await updateCoursewareLevel(courseware.value.id, update.levelId, {
        sortOrder: update.sortOrder,
      });
    }
    await refreshLevels();
  } catch (err) {
    const parsed = parseApiFormError(err);
    actionError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
    try {
      await refreshLevels();
    } catch {
      // Keep the current list when the recovery reload also fails.
    }
  } finally {
    reorderingLevels.value = false;
  }
}

function promptDeleteLevel(lvl: CoursewareLevelDto): void {
  confirmDialog.value = {
    visible: true,
    mode: 'deleteLevel',
    level: lvl,
    targetStatus: lvl.status,
    error: '',
  };
}

function promptToggleLevelStatus(lvl: CoursewareLevelDto): void {
  const nextStatus: CoursewareStatus = lvl.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
  confirmDialog.value = {
    visible: true,
    mode: 'toggleLevel',
    level: lvl,
    targetStatus: nextStatus,
    error: '',
  };
}

const confirmDialogTitle = computed(() => {
  if (confirmDialog.value.mode === 'deleteLevel') {
    return t('courseware.confirmDeleteLevelTitle');
  }
  return t('courseware.confirmToggleLevelTitle');
});

const confirmDialogBody = computed(() => {
  const lvl = confirmDialog.value.level;
  if (!lvl) return '';
  if (confirmDialog.value.mode === 'deleteLevel') {
    return t('courseware.confirmDeleteLevelDesc', { name: lvl.nameEn });
  }
  if (confirmDialog.value.targetStatus === 'DISABLED') {
    return t('courseware.confirmToggleLevelDisableDesc', { name: lvl.nameEn });
  }
  return t('courseware.confirmToggleLevelEnableDesc', { name: lvl.nameEn });
});

async function submitConfirmDialog(): Promise<void> {
  if (!courseware.value || !confirmDialog.value.level) return;
  saving.value = true;
  confirmDialog.value.error = '';
  try {
    if (confirmDialog.value.mode === 'deleteLevel') {
      await deleteCoursewareLevel(courseware.value.id, confirmDialog.value.level.id);
      if (levelForm.value.id === confirmDialog.value.level.id) {
        resetLevelForm();
      }
      await refreshLevels();
      confirmDialog.value.visible = false;
      successMessage.value = t('common.saveSuccess');
    } else if (confirmDialog.value.mode === 'toggleLevel') {
      await updateCoursewareLevel(courseware.value.id, confirmDialog.value.level.id, {
        status: confirmDialog.value.targetStatus,
      });
      await refreshLevels();
      confirmDialog.value.visible = false;
      successMessage.value = t('common.saveSuccess');
    } else {
      confirmDialog.value.visible = false;
      saving.value = false;
      await persistLevelForm();
      return;
    }
  } catch (err) {
    const parsed = parseApiFormError(err);
    confirmDialog.value.error =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

watch(coursewareId, () => {
  syncPageHeader();
  void loadPage();
});

onMounted(() => {
  syncPageHeader();
  void loadPage();
});

onUnmounted(() => {
  pageHeaderStore.reset();
});
</script>

<template>
  <div class="min-h-full bg-slate-50">
    <div v-if="loading" class="mx-auto max-w-4xl px-4 py-12 text-center text-[13px] font-medium text-slate-600">
      {{ $t('common.loading') }}
    </div>

    <DreamEntityErrorState
      v-else-if="errorKind"
      :kind="errorKind"
      :description="errorDescription || undefined"
      @back="goBackToList"
    />

    <div v-else-if="courseware" class="mx-auto w-full min-w-0 max-w-4xl space-y-4 px-4 py-4">
      <!-- Upper Section: Courseware Summary Card -->
      <DreamCard :variant="courseware.status === 'ACTIVE' ? 'neutral' : 'archived'">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="flex min-w-0 flex-1 items-start gap-3">
            <button
              v-if="resolveImageUrl(courseware.coverKey)"
              type="button"
              class="grid h-14 w-14 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-xl border border-slate-200 bg-white transition hover:border-indigo-400"
              :title="$t('common.clickToZoom')"
              :aria-label="$t('common.clickToZoom')"
              @click="openImagePreview([resolveImageUrl(courseware.coverKey)!], 0, locale === 'en-US' ? courseware.nameEn : courseware.nameZh)"
            >
              <img
                :src="resolveImageUrl(courseware.coverKey)!"
                :alt="locale === 'en-US' ? courseware.nameEn : courseware.nameZh"
                class="h-full w-full object-cover"
              />
            </button>
            <div
              v-else
              class="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-xl border border-slate-200 bg-white"
            >
              <t-icon
                :name="courseware.coverKey ? 'image' : 'book'"
                size="22px"
                :class="courseware.coverKey ? 'text-indigo-600' : 'text-slate-500'"
              />
            </div>

            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <h1 class="truncate text-[16px] font-bold text-slate-900">
                  {{ locale === 'en-US' ? courseware.nameEn : courseware.nameZh }}
                </h1>
                <span
                  class="shrink-0 rounded-full border px-2.5 py-0.5 text-[12px] font-bold"
                  :class="
                    courseware.status === 'ACTIVE'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-slate-300 bg-white text-slate-700'
                  "
                >
                  {{ courseware.status === 'ACTIVE' ? $t('courseware.statusActive') : $t('courseware.statusDisabled') }}
                </span>
              </div>
              <p class="truncate text-[12px] font-medium text-slate-600">
                {{ locale === 'en-US' ? courseware.nameZh : courseware.nameEn }}
              </p>
            </div>
          </div>

          <DreamButton
            variant="compact-pill"
            tone="neutral"
            data-testid="courseware-levels-edit-btn"
            @click="goToEditCourseware"
          >
            {{ $t('courseware.editBtn') }}
          </DreamButton>
        </div>
      </DreamCard>

      <div
        v-if="actionError"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-[13px] font-medium text-rose-700"
      >
        {{ actionError }}
      </div>
      <div
        v-if="successMessage"
        class="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[13px] font-medium text-emerald-700"
      >
        {{ successMessage }}
      </div>

      <!-- Lower Section: Inline Add / Edit Level Form -->
      <section class="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 text-sm">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-[14px] font-bold text-slate-900">
            {{
              levelForm.id
                ? $t('courseware.editingLevelHint', { name: levelForm.nameEn || '...' })
                : $t('courseware.addLevelBtn')
            }}
          </h2>
          <DreamButton
            v-if="levelForm.id"
            variant="compact-pill"
            tone="neutral"
            type="button"
            @click="resetLevelForm"
          >
            {{ $t('courseware.cancelEditLevelBtn') }}
          </DreamButton>
        </div>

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
              data-testid="level-form-submit-btn"
              :loading="saving"
              :disabled="uploading"
              @click="submitLevel"
            >
              {{ levelForm.id ? $t('common.save') : $t('courseware.addLevelBtn') }}
            </DreamButton>
          </div>
        </div>
      </section>

      <!-- Levels List -->
      <section class="space-y-2.5 rounded-2xl border border-slate-200/80 bg-white p-4">
        <div class="flex items-center justify-between">
          <h2 class="text-[14px] font-bold text-slate-900">{{ $t('courseware.levelsListTitle') }}</h2>
          <span class="font-mono text-[12px] font-medium text-slate-600">{{ sortedLevels.length }}</span>
        </div>

        <div v-if="sortedLevels.length === 0" class="py-8 text-center text-[12px] font-medium text-slate-500">
          {{ $t('courseware.noLevels') }}
        </div>

        <div
          v-for="(lvl, idx) in sortedLevels"
          :key="lvl.id"
          class="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[14px]"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex min-w-0 flex-wrap items-center gap-2">
              <span class="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[12px] font-bold text-slate-700">
                #{{ lvl.sortOrder }}
              </span>
              <span class="font-semibold text-slate-900">{{ lvl.nameEn }}</span>
              <span
                class="rounded-full border px-2 py-0.5 text-[11px] font-bold"
                :class="
                  lvl.status === 'ACTIVE'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-slate-300 bg-white text-slate-700'
                "
              >
                {{ lvl.status === 'ACTIVE' ? $t('courseware.statusActive') : $t('courseware.statusDisabled') }}
              </span>
              <span class="text-[12px] font-medium text-slate-600">({{ lvl.sampleImageKeys.length }}/9)</span>
            </div>

            <div class="flex shrink-0 flex-wrap items-center gap-1.5">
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
              <DreamButton
                variant="compact-pill"
                tone="amber"
                :data-testid="`level-toggle-${lvl.id}`"
                @click="promptToggleLevelStatus(lvl)"
              >
                {{ lvl.status === 'ACTIVE' ? $t('courseware.toggleDisable') : $t('courseware.toggleEnable') }}
              </DreamButton>
              <DreamButton
                variant="compact-pill"
                tone="rose"
                :data-testid="`level-delete-${lvl.id}`"
                @click="promptDeleteLevel(lvl)"
              >
                {{ $t('courseware.deleteBtn') }}
              </DreamButton>
            </div>
          </div>

          <div v-if="lvl.sampleImageKeys.length > 0" class="flex flex-wrap gap-1.5">
            <template
              v-for="(sampleKey, sIdx) in lvl.sampleImageKeys"
              :key="`${lvl.id}-sample-${sIdx}`"
            >
              <button
                v-if="resolveImageUrl(sampleKey)"
                type="button"
                class="h-10 w-10 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-slate-200 bg-white transition hover:border-indigo-400"
                :title="$t('common.clickToZoom')"
                :aria-label="$t('common.clickToZoom')"
                @click="openLevelSamplePreview(lvl.sampleImageKeys, sIdx, lvl.nameEn)"
              >
                <img
                  :src="resolveImageUrl(sampleKey)!"
                  :alt="`${lvl.nameEn} #${sIdx + 1}`"
                  class="h-full w-full object-cover"
                />
              </button>
            </template>
          </div>
        </div>
      </section>
    </div>

    <!-- Confirmation Modal (Delete / Toggle Status) -->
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
          :variant="confirmDialog.mode === 'deleteLevel' ? 'danger' : 'primary'"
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
