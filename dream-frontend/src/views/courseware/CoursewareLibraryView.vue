<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import DreamDrawerSelect from '../../components/ui/DreamDrawerSelect.vue';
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
  cwForm.value = { nameZh: '', nameEn: '', introZh: '', introEn: '', coverKey: '' };
  showCoursewareModal.value = true;
}

function openEditCourseware(item: CoursewareDto): void {
  editingCoursewareId.value = item.id;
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
  errorMessage.value = '';
  try {
    cwForm.value.coverKey = await uploadCoursewareImageAsset('courseware_cover', file);
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    uploading.value = false;
    input.value = '';
  }
}

async function submitCourseware(): Promise<void> {
  saving.value = true;
  errorMessage.value = '';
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
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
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
  levelForm.value = { id: '', nameEn: '', sortOrder: 0, sampleImageKeys: [], status: 'ACTIVE' };
  showLevelsDrawer.value = true;
  try {
    levels.value = await listCoursewareLevels(item.id, !isAdmin.value);
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.loadFailed');
  }
}

function editLevel(lvl: CoursewareLevelDto): void {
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
  errorMessage.value = '';
  try {
    const key = await uploadCoursewareImageAsset('courseware_sample', file);
    levelForm.value.sampleImageKeys = [...levelForm.value.sampleImageKeys, key];
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    uploading.value = false;
    input.value = '';
  }
}

async function submitLevel(): Promise<void> {
  if (!activeCourseware.value || !levelForm.value.nameEn.trim()) return;
  saving.value = true;
  errorMessage.value = '';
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
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    saving.value = false;
  }
}

async function handleDeleteLevel(levelId: string): Promise<void> {
  if (!activeCourseware.value) return;
  saving.value = true;
  errorMessage.value = '';
  try {
    await deleteCoursewareLevel(activeCourseware.value.id, levelId);
    levels.value = await listCoursewareLevels(activeCourseware.value.id, !isAdmin.value);
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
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
    <div class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div>
        <h1 class="text-lg font-semibold text-slate-900">{{ $t('courseware.pageTitle') }}</h1>
        <p class="mt-0.5 text-xs text-slate-500">{{ $t('courseware.pageSubtitle') }}</p>
      </div>
      <button
        v-if="isAdmin"
        type="button"
        class="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-700"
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
        class="min-w-[220px] flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none"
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
        class="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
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
              class="rounded-full border px-2.5 py-0.5 text-xs font-medium"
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

    <!-- Create / Edit Courseware Modal -->
    <div
      v-if="showCoursewareModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
    >
      <div class="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 shadow-xl">
        <h3 class="text-base font-semibold text-slate-900">
          {{ editingCoursewareId ? $t('courseware.editBtn') : $t('courseware.createBtn') }}
        </h3>
        <div class="space-y-3 text-sm">
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-600">{{ $t('courseware.nameZhLabel') }}</label>
            <input v-model="cwForm.nameZh" type="text" class="w-full rounded-xl border border-slate-200 px-3 py-2" />
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-600">{{ $t('courseware.nameEnLabel') }}</label>
            <input v-model="cwForm.nameEn" type="text" class="w-full rounded-xl border border-slate-200 px-3 py-2" />
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-600">{{ $t('courseware.introZhLabel') }}</label>
            <textarea v-model="cwForm.introZh" rows="2" class="w-full rounded-xl border border-slate-200 px-3 py-2" />
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-600">{{ $t('courseware.introEnLabel') }}</label>
            <textarea v-model="cwForm.introEn" rows="2" class="w-full rounded-xl border border-slate-200 px-3 py-2" />
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-600">{{ $t('courseware.coverLabel') }}</label>
            <div class="flex items-center gap-2">
              <label class="cursor-pointer rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                {{ $t('courseware.uploadCoverBtn') }}
                <input type="file" accept="image/*" class="hidden" @change="handleCoverUpload" />
              </label>
              <span v-if="cwForm.coverKey" class="truncate text-xs text-slate-500">{{ cwForm.coverKey }}</span>
            </div>
          </div>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" class="rounded-xl border border-slate-200 px-4 py-2 text-sm text-slate-600" @click="showCoursewareModal = false">
            {{ $t('common.cancel') }}
          </button>
          <button type="button" :disabled="saving || uploading" class="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white" @click="submitCourseware">
            {{ $t('common.confirm') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Levels Drawer -->
    <div
      v-if="showLevelsDrawer && activeCourseware"
      class="fixed inset-0 z-50 flex justify-end bg-slate-900/40"
    >
      <div class="flex h-full w-full max-w-lg flex-col bg-white p-5 shadow-xl">
        <div class="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 class="text-base font-semibold text-slate-900">
            {{ $t('courseware.levelsTitle') }} · {{ locale === 'en-US' ? activeCourseware.nameEn : activeCourseware.nameZh }}
          </h3>
          <button type="button" class="text-sm text-slate-500" @click="showLevelsDrawer = false">
            {{ $t('common.close') }}
          </button>
        </div>

        <div v-if="isAdmin" class="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
          <div class="grid grid-cols-3 gap-2">
            <div class="col-span-2">
              <label class="mb-1 block text-xs font-medium text-slate-600">{{ $t('courseware.levelNameEnLabel') }}</label>
              <input v-model="levelForm.nameEn" type="text" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5" />
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium text-slate-600">{{ $t('courseware.sortOrderLabel') }}</label>
              <input v-model.number="levelForm.sortOrder" type="number" min="0" max="30" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5" />
            </div>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <label class="cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700">
              {{ $t('courseware.uploadSampleBtn') }} ({{ levelForm.sampleImageKeys.length }}/9)
              <input type="file" accept="image/*" class="hidden" @change="handleSampleUpload" />
            </label>
            <div class="flex items-center gap-2">
              <DreamDrawerSelect
                v-model="levelForm.status"
                :options="levelStatusOptions"
              />
              <button
                type="button"
                :disabled="saving || uploading"
                class="rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white"
                @click="submitLevel"
              >
                {{ $t('courseware.addLevelBtn') }}
              </button>
            </div>
          </div>
        </div>

        <div class="mt-4 flex-1 space-y-2 overflow-y-auto">
          <div v-if="sortedLevels.length === 0" class="py-8 text-center text-xs text-slate-500">
            {{ $t('courseware.noLevels') }}
          </div>
          <div
            v-for="lvl in sortedLevels"
            :key="lvl.id"
            class="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-sm"
          >
            <div>
              <span class="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                #{{ lvl.sortOrder }}
              </span>
              <span class="font-medium text-slate-900">{{ lvl.nameEn }}</span>
              <span class="ml-2 text-xs text-slate-500">({{ lvl.sampleImageKeys.length }}/9)</span>
            </div>
            <div v-if="isAdmin" class="flex items-center gap-2">
              <button type="button" class="text-xs text-indigo-600 hover:underline" @click="editLevel(lvl)">
                {{ $t('courseware.editBtn') }}
              </button>
              <button type="button" class="text-xs text-rose-600 hover:underline" @click="handleDeleteLevel(lvl.id)">
                {{ $t('courseware.deleteBtn') }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
