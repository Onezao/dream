<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
  DreamButton,
  DreamDrawerSelect,
  DreamFormInput,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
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

const filteredCoursewares = computed(() => {
  const kw = searchKeyword.value.trim().toLowerCase();
  return coursewares.value.filter((item) => {
    if (statusFilter.value !== 'ALL' && item.status !== statusFilter.value) {
      return false;
    }
    if (!kw) return true;
    return (
      item.nameZh.toLowerCase().includes(kw) ||
      item.nameEn.toLowerCase().includes(kw) ||
      item.id.toLowerCase().includes(kw)
    );
  });
});

// Create / Edit Courseware Modal
const showCoursewareModal = ref(false);
const editingCoursewareId = ref<string | null>(null);
const coursewareModalError = ref('');
const coursewareFieldErrors = ref<Record<string, string>>({});
const cwForm = ref({
  nameZh: '',
  nameEn: '',
  introZh: '',
  introEn: '',
  coverKey: '' as string,
});

// Levels Drawer
const showLevelsDrawer = ref(false);
const activeCourseware = ref<CoursewareDto | null>(null);
const levels = ref<CoursewareLevelDto[]>([]);
const levelsModalError = ref('');
const levelFieldErrors = ref<Record<string, string>>({});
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
  cwForm.value = { nameZh: '', nameEn: '', introZh: '', introEn: '', coverKey: '' };
  showCoursewareModal.value = true;
}

function openEditCourseware(item: CoursewareDto): void {
  editingCoursewareId.value = item.id;
  coursewareModalError.value = '';
  coursewareFieldErrors.value = {};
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
  } catch (err) {
    const parsed = parseApiFormError(err);
    coursewareModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    uploading.value = false;
    input.value = '';
  }
}

function validateCoursewareForm(): boolean {
  const errors: Record<string, string> = {};
  if (!cwForm.value.nameZh.trim()) {
    errors.nameZh = t('common.fieldRequired', { field: t('courseware.nameZhLabel') });
  }
  if (!cwForm.value.nameEn.trim()) {
    errors.nameEn = t('common.fieldRequired', { field: t('courseware.nameEnLabel') });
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

async function handleToggleStatus(item: CoursewareDto): Promise<void> {
  saving.value = true;
  errorMessage.value = '';
  try {
    const nextStatus: CoursewareStatus = item.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
    await toggleCoursewareStatus(item.id, nextStatus);
    await loadCatalog();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    saving.value = false;
  }
}

async function handleDeleteCourseware(item: CoursewareDto): Promise<void> {
  saving.value = true;
  errorMessage.value = '';
  try {
    await deleteCourseware(item.id);
    await loadCatalog();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    saving.value = false;
  }
}

async function openLevelsDrawer(item: CoursewareDto): Promise<void> {
  activeCourseware.value = item;
  levelsModalError.value = '';
  levelFieldErrors.value = {};
  levelForm.value = { id: '', nameEn: '', sortOrder: 0, sampleImageKeys: [], status: 'ACTIVE' };
  showLevelsDrawer.value = true;
  try {
    levels.value = await listCoursewareLevels(item.id, !isAdmin.value);
  } catch (err) {
    const parsed = parseApiFormError(err);
    levelsModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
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

async function handleDeleteLevel(levelId: string): Promise<void> {
  if (!activeCourseware.value) return;
  saving.value = true;
  levelsModalError.value = '';
  try {
    await deleteCoursewareLevel(activeCourseware.value.id, levelId);
    levels.value = await listCoursewareLevels(activeCourseware.value.id, !isAdmin.value);
  } catch (err) {
    const parsed = parseApiFormError(err);
    levelsModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

onMounted(() => {
  void loadCatalog();
});
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-4 p-4">
    <div class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
      <div>
        <h1 class="text-lg font-semibold text-slate-900">{{ $t('courseware.pageTitle') }}</h1>
        <p class="mt-0.5 text-xs text-slate-500">{{ $t('courseware.pageSubtitle') }}</p>
      </div>
      <button
        v-if="isAdmin"
        type="button"
        class="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
        @click="openCreateCourseware"
      >
        {{ $t('courseware.createBtn') }}
      </button>
    </div>

    <div
      v-if="errorMessage"
      class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700"
    >
      {{ errorMessage }}
    </div>
    <div
      v-if="successMessage"
      class="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-700"
    >
      {{ successMessage }}
    </div>

    <div class="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3">
      <input
        v-model="searchKeyword"
        type="text"
        :placeholder="$t('courseware.searchPlaceholder')"
        class="h-11 min-w-[220px] flex-1 rounded-xl border border-slate-200 bg-white px-3 text-[16px] text-slate-900 outline-none focus:border-indigo-500"
      />
      <div v-if="isAdmin" class="flex gap-1.5">
        <button
          v-for="tab in (['ALL', 'ACTIVE', 'DISABLED'] as const)"
          :key="tab"
          type="button"
          class="rounded-lg px-3 py-1.5 text-xs font-medium"
          :class="
            statusFilter === tab
              ? 'bg-indigo-600 text-white'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          "
          @click="statusFilter = tab"
        >
          {{
            tab === 'ALL'
              ? $t('courseware.filterAll')
              : tab === 'ACTIVE'
                ? $t('courseware.filterActive')
                : $t('courseware.filterDisabled')
          }}
        </button>
      </div>
    </div>

    <div v-if="loading" class="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
      {{ $t('common.loading') }}
    </div>

    <div
      v-else-if="filteredCoursewares.length === 0"
      class="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500"
    >
      {{ $t('courseware.empty') }}
    </div>

    <div v-else class="grid gap-3 md:grid-cols-2">
      <div
        v-for="item in filteredCoursewares"
        :key="item.id"
        class="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4"
      >
        <div class="space-y-2">
          <div class="flex items-start justify-between gap-2">
            <div>
              <h2 class="text-base font-semibold text-slate-900">
                {{ locale === 'en-US' ? item.nameEn : item.nameZh }}
              </h2>
              <p class="text-xs text-slate-500">
                {{ locale === 'en-US' ? item.nameZh : item.nameEn }}
              </p>
            </div>
            <span
              class="rounded-full border px-2.5 py-0.5 text-[11px] font-bold"
              :class="
                item.status === 'ACTIVE'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-slate-200 bg-slate-100 text-slate-600'
              "
            >
              {{ item.status === 'ACTIVE' ? $t('courseware.statusActive') : $t('courseware.statusDisabled') }}
            </span>
          </div>
          <p class="text-xs text-slate-600">
            {{ locale === 'en-US' ? item.introEn : item.introZh }}
          </p>
        </div>

        <div class="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            class="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            @click="openLevelsDrawer(item)"
          >
            {{ $t('courseware.levelsTitle') }}
          </button>
          <template v-if="isAdmin">
            <button
              type="button"
              class="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              @click="openEditCourseware(item)"
            >
              {{ $t('courseware.editBtn') }}
            </button>
            <button
              type="button"
              class="rounded-lg border border-amber-200 px-2.5 py-1 text-xs font-medium text-amber-700 hover:bg-amber-50"
              @click="handleToggleStatus(item)"
            >
              {{ item.status === 'ACTIVE' ? $t('courseware.toggleDisable') : $t('courseware.toggleEnable') }}
            </button>
            <button
              type="button"
              class="rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50"
              @click="handleDeleteCourseware(item)"
            >
              {{ $t('courseware.deleteBtn') }}
            </button>
          </template>
        </div>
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
            <label class="block px-0.5 text-[12px] font-bold text-slate-600">
              {{ $t('courseware.introZhLabel') }}
            </label>
            <textarea
              v-model="cwForm.introZh"
              rows="2"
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
            <label class="block px-0.5 text-[12px] font-bold text-slate-600">
              {{ $t('courseware.introEnLabel') }}
            </label>
            <textarea
              v-model="cwForm.introEn"
              rows="2"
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
            <div class="flex items-center gap-2">
              <label class="cursor-pointer rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
                {{ $t('courseware.uploadCoverBtn') }}
                <input type="file" accept="image/*" class="hidden" @change="handleCoverUpload" />
              </label>
              <span v-if="cwForm.coverKey" class="truncate text-xs text-slate-500">{{ cwForm.coverKey }}</span>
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
          <div class="flex flex-wrap items-center justify-between gap-2">
            <label class="cursor-pointer rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
              {{ $t('courseware.uploadSampleBtn') }} ({{ levelForm.sampleImageKeys.length }}/9)
              <input type="file" accept="image/*" class="hidden" @change="handleSampleUpload" />
            </label>
            <div class="flex items-center gap-2">
              <DreamDrawerSelect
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
          <div v-if="sortedLevels.length === 0" class="py-8 text-center text-xs text-slate-500">
            {{ $t('courseware.noLevels') }}
          </div>
          <div
            v-for="lvl in sortedLevels"
            :key="lvl.id"
            class="flex items-center justify-between rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
          >
            <div>
              <span class="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                #{{ lvl.sortOrder }}
              </span>
              <span class="font-medium text-slate-900">{{ lvl.nameEn }}</span>
              <span class="ml-2 text-xs text-slate-500">({{ lvl.sampleImageKeys.length }}/9)</span>
            </div>
            <div v-if="isAdmin" class="flex items-center gap-2">
              <button type="button" class="text-xs font-medium text-indigo-600 hover:underline" @click="editLevel(lvl)">
                {{ $t('courseware.editBtn') }}
              </button>
              <button type="button" class="text-xs font-medium text-rose-600 hover:underline" @click="handleDeleteLevel(lvl.id)">
                {{ $t('courseware.deleteBtn') }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </DreamBottomSheet>
  </div>
</template>
