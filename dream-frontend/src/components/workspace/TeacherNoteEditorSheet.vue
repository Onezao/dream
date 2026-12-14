<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <DreamBottomSheet
    :visible="visible"
    :title="sheetTitle"
    :subtitle="studentNickname"
    :error-message="errorMessage"
    @update:visible="emit('update:visible', $event)"
  >
    <div v-if="loading" class="py-6 text-center text-[13px] font-medium text-slate-600">
      {{ t('common.loading') }}
    </div>

    <div
      v-else-if="mode === 'progress' && progressItems.length === 0"
      class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-4 text-center text-[13px] font-medium text-slate-600"
    >
      {{ t('workspaceShell.teacher.noActiveProgress') }}
    </div>

    <div v-else class="space-y-3">
      <div v-if="mode === 'progress' && progressItems.length > 1" class="flex flex-wrap gap-1.5">
        <button
          v-for="item in progressItems"
          :key="item.id"
          type="button"
          :data-testid="`progress-courseware-tab-${item.id}`"
          :class="[
            'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] font-semibold transition',
            selectedProgressId === item.id
              ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
              : 'border-slate-200 bg-white text-slate-600',
          ]"
          @click="selectProgressItem(item)"
        >
          <span class="truncate">{{ progressCoursewareName(item) }}</span>
          <span
            v-if="item.coursewareStatus === 'DISABLED'"
            class="shrink-0 rounded-md border border-slate-300 bg-white px-1 text-[11px] font-bold text-slate-600"
          >
            {{ t('workspaceShell.teacher.coursewareDisabledTag') }}
          </span>
        </button>
      </div>

      <div
        v-if="mode === 'progress' && selectedProgressItem"
        class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="truncate text-[14px] font-bold text-slate-900">
              {{ progressCoursewareName(selectedProgressItem) }}
            </p>
            <p
              v-if="selectedProgressItem.currentLevelNameEn"
              class="mt-0.5 text-[12px] font-medium text-slate-600"
            >
              {{ selectedProgressItem.currentLevelNameEn }}
              <span
                v-if="selectedProgressItem.currentLevelStatus === 'DISABLED'"
                class="ml-0.5 font-bold text-slate-700"
              >
                {{ t('workspaceShell.teacher.coursewareDisabledTag') }}
              </span>
            </p>
          </div>
          <span
            v-if="selectedProgressItem.coursewareStatus === 'DISABLED'"
            class="shrink-0 rounded-md border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-bold text-slate-600"
          >
            {{ t('workspaceShell.teacher.coursewareDisabledTag') }}
          </span>
        </div>
      </div>

      <div v-if="mode === 'progress' && selectedProgressItem" class="space-y-1.5">
        <DreamDrawerSelect
          v-model="selectedLevelValue"
          variant="field"
          :label="t('workspaceShell.teacher.levelLabel')"
          :placeholder="t('workspaceShell.teacher.levelPlaceholder')"
          :options="levelSelectOptions"
          :disabled="levelsLoading || levelSelectOptions.length === 0"
        />
        <p v-if="levelLoadError" class="px-0.5 text-[12px] font-medium text-rose-600">
          {{ levelLoadError }}
        </p>
        <p
          v-else-if="!levelsLoading && activeLevels.length === 0"
          class="px-0.5 text-[12px] font-medium text-slate-600"
        >
          {{ t('workspaceShell.teacher.noActiveLevelHint') }}
        </p>
      </div>

      <DreamFormTextarea
        v-model="draft"
        :label="textareaLabel"
        :placeholder="textareaPlaceholder"
        :maxlength="3000"
        :rows="5"
        show-count
      />

      <div
        v-if="requiresPrivacyConfirm"
        class="space-y-1.5 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5"
      >
        <label class="flex items-start gap-2 text-[12px] font-medium leading-relaxed text-slate-800">
          <input
            v-model="privacyConfirmed"
            type="checkbox"
            data-testid="teacher-note-privacy-checkbox"
            class="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-indigo-600"
          />
          <span>{{ t('workspaceShell.teacher.privacyConfirmLabel') }}</span>
        </label>
        <p class="pl-6 text-[12px] leading-relaxed text-slate-600">
          {{ t('workspaceShell.teacher.privacyConfirmHint') }}
        </p>
      </div>
    </div>

    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <DreamButton
          variant="secondary"
          size="sm"
          @click="emit('update:visible', false)"
        >
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="primary"
          size="sm"
          :loading="saving"
          :disabled="saveDisabled"
          @click="handleSave()"
        >
          {{ t('common.save') }}
        </DreamButton>
      </div>
    </template>
  </DreamBottomSheet>

  <DreamModal
    v-model:visible="privacyConfirmVisible"
    :title="t('workspaceShell.teacher.privacyConfirmTitle')"
  >
    <div class="space-y-2.5">
      <p class="text-[13px] leading-relaxed text-slate-700">
        {{ t('workspaceShell.teacher.privacyConfirmDesc', { words: privacyWordsText }) }}
      </p>
      <div
        v-if="privacyMatchedWords.length > 0"
        class="flex flex-wrap gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2"
      >
        <span
          v-for="word in privacyMatchedWords"
          :key="word"
          class="rounded-full border border-amber-300 bg-white px-2 py-0.5 text-[12px] font-bold text-amber-900"
        >
          {{ word }}
        </span>
      </div>
    </div>
    <template #footer>
      <DreamButton variant="secondary" size="sm" @click="privacyConfirmVisible = false">
        {{ t('common.cancel') }}
      </DreamButton>
      <DreamButton
        variant="primary"
        size="sm"
        :loading="saving"
        @click="handleSave(privacyMatchedWords)"
      >
        {{ t('workspaceShell.teacher.privacyConfirmBtn') }}
      </DreamButton>
    </template>
  </DreamModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  extractPrivacyConfirmWords,
  listCoursewareLevels,
  listLearningProgress,
  updateLearningProgress,
  type CoursewareLevelDto,
  type LearningProgressDto,
} from '../../api/classesCourseware';
import { getStudentDrawer, updateStudentNote } from '../../api/students';
import {
  DreamBottomSheet,
  DreamButton,
  DreamDrawerSelect,
  DreamFormTextarea,
  DreamModal,
  type DreamSelectOption,
} from '../ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  buildProgressLevelOptions,
  resolveLocalizedCoursewareName,
} from '../../utils/coursewareUi';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    mode: 'student' | 'progress';
    studentProfileId: string | null;
    classId: string | null;
    kind: '1v1' | 'group_class';
    studentNickname: string;
    initialNote?: string;
  }>(),
  {
    initialNote: '',
  }
);

const emit = defineEmits<{
  'update:visible': [value: boolean];
  saved: [];
}>();

const { t, locale } = useI18n();

const loading = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const draft = ref('');
const noteVersion = ref(1);

const progressItems = ref<LearningProgressDto[]>([]);
const selectedProgressId = ref('');
const selectedLevelId = ref<string | null>(null);
const selectedProgressVersion = ref(1);

const activeLevels = ref<CoursewareLevelDto[]>([]);
const levelsLoading = ref(false);
const levelLoadError = ref('');
let levelLoadSeq = 0;

const privacyConfirmed = ref(false);
const privacyConfirmVisible = ref(false);
const privacyMatchedWords = ref<string[]>([]);

const sheetTitle = computed(() =>
  props.mode === 'student'
    ? t('workspaceShell.teacher.editStudentNoteTitle')
    : t('workspaceShell.teacher.editProgressNoteTitle')
);

const textareaLabel = computed(() =>
  props.mode === 'student'
    ? t('workspaceShell.teacher.studentNoteLabel')
    : t('workspaceShell.teacher.progressNoteLabel')
);

const textareaPlaceholder = computed(() =>
  props.mode === 'student'
    ? t('workspaceShell.teacher.studentNotePlaceholder')
    : t('workspaceShell.teacher.progressNotePlaceholder')
);

const selectedProgressItem = computed<LearningProgressDto | null>(
  () => progressItems.value.find((item) => item.id === selectedProgressId.value) ?? null
);

const selectedLevelValue = computed<string>({
  get: () => selectedLevelId.value ?? '',
  set: (value: string) => {
    selectedLevelId.value = value || null;
  },
});

const levelSelectOptions = computed<DreamSelectOption[]>(() => {
  const item = selectedProgressItem.value;
  if (!item) return [];
  return buildProgressLevelOptions(
    activeLevels.value,
    {
      currentLevelId: item.currentLevelId,
      currentLevelNameEn: item.currentLevelNameEn ?? null,
      currentLevelStatus: item.currentLevelStatus ?? null,
    },
    t('workspaceShell.teacher.coursewareDisabledTag')
  );
});

const requiresPrivacyConfirm = computed(
  () =>
    props.mode === 'progress' &&
    props.kind === 'group_class' &&
    draft.value.trim().length > 0
);

const saveDisabled = computed(
  () =>
    loading.value ||
    (props.mode === 'progress' && !selectedProgressId.value) ||
    (requiresPrivacyConfirm.value && !privacyConfirmed.value)
);

const privacyWordsText = computed(() => {
  const separator = locale.value === 'zh-CN' ? '、' : ', ';
  return privacyMatchedWords.value.join(separator);
});

function progressCoursewareName(item: LearningProgressDto): string {
  return resolveLocalizedCoursewareName(
    {
      coursewareNameZh: item.coursewareNameZh ?? null,
      coursewareNameEn: item.coursewareNameEn ?? null,
    },
    locale.value,
    t('students.courseware.unknownCourseware')
  );
}

function resetPrivacyState(): void {
  privacyConfirmed.value = false;
  privacyConfirmVisible.value = false;
  privacyMatchedWords.value = [];
}

async function loadActiveLevelsFor(item: LearningProgressDto): Promise<void> {
  const seq = ++levelLoadSeq;
  levelsLoading.value = true;
  levelLoadError.value = '';
  activeLevels.value = [];
  try {
    const list = await listCoursewareLevels(item.coursewareId, true);
    if (seq !== levelLoadSeq || selectedProgressId.value !== item.id) return;
    activeLevels.value = list;
  } catch (err) {
    if (seq !== levelLoadSeq || selectedProgressId.value !== item.id) return;
    activeLevels.value = [];
    const parsed = parseApiFormError(err);
    levelLoadError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  } finally {
    if (seq === levelLoadSeq) {
      levelsLoading.value = false;
    }
  }
}

async function selectProgressItem(item: LearningProgressDto): Promise<void> {
  selectedProgressId.value = item.id;
  selectedLevelId.value = item.currentLevelId;
  selectedProgressVersion.value = item.version;
  draft.value = item.processNote ?? '';
  resetPrivacyState();
  await loadActiveLevelsFor(item);
}

async function loadTargetData(): Promise<void> {
  if (!props.visible) return;
  loading.value = true;
  errorMessage.value = '';
  progressItems.value = [];
  selectedProgressId.value = '';
  selectedLevelId.value = null;
  selectedProgressVersion.value = 1;
  activeLevels.value = [];
  levelsLoading.value = false;
  levelLoadError.value = '';
  levelLoadSeq += 1;
  resetPrivacyState();
  draft.value = props.initialNote ?? '';

  try {
    if (props.mode === 'student') {
      if (!props.studentProfileId) return;
      const drawer = await getStudentDrawer('teacher', props.studentProfileId);
      draft.value = drawer.profile.studentNote ?? '';
      noteVersion.value = drawer.profile.noteVersion ?? 1;
    } else {
      const targetType = props.kind === '1v1' ? 'STUDENT' : 'CLASS';
      const targetId = props.kind === '1v1' ? props.studentProfileId : props.classId;
      if (!targetId) return;
      const list = await listLearningProgress(targetType, targetId);
      const active = list.filter((item) => item.status === 'ACTIVE');
      progressItems.value = active;
      if (active.length > 0) {
        await selectProgressItem(active[0]);
      }
    }
  } catch (err) {
    errorMessage.value = parseApiFormError(err).summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  } finally {
    loading.value = false;
  }
}

async function handleSave(confirmMatchedWords?: string[]): Promise<void> {
  if (saving.value) return;
  if (draft.value.length > 3000) {
    errorMessage.value = t('workspaceShell.teacher.noteMaxLengthError');
    return;
  }
  if (requiresPrivacyConfirm.value && !privacyConfirmed.value) {
    return;
  }
  saving.value = true;
  errorMessage.value = '';
  try {
    if (props.mode === 'student') {
      if (!props.studentProfileId) return;
      await updateStudentNote('teacher', props.studentProfileId, draft.value, noteVersion.value);
    } else {
      if (!selectedProgressId.value) return;
      await updateLearningProgress(selectedProgressId.value, {
        currentLevelId: selectedLevelId.value,
        processNote: draft.value,
        version: selectedProgressVersion.value,
        ...(confirmMatchedWords && confirmMatchedWords.length > 0
          ? { confirmMatchedWords }
          : {}),
      });
    }
    privacyConfirmVisible.value = false;
    privacyMatchedWords.value = [];
    emit('saved');
    emit('update:visible', false);
  } catch (err) {
    const matchedWords = extractPrivacyConfirmWords(err);
    if (matchedWords !== null) {
      privacyMatchedWords.value = matchedWords;
      privacyConfirmVisible.value = true;
      return;
    }
    privacyConfirmVisible.value = false;
    const parsed = parseApiFormError(err);
    errorMessage.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

watch(
  () => props.visible,
  (isVisible) => {
    if (isVisible) {
      void loadTargetData();
    }
  }
);
</script>
