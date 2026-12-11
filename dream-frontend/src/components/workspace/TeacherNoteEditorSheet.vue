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
          :class="[
            'rounded-full border px-2.5 py-1 text-[12px] font-semibold transition',
            selectedProgressId === item.id
              ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
              : 'border-slate-200 bg-white text-slate-600',
          ]"
          @click="selectProgressItem(item)"
        >
          {{ item.coursewareId }}
        </button>
      </div>

      <DreamFormTextarea
        v-model="draft"
        :label="textareaLabel"
        :placeholder="textareaPlaceholder"
        :maxlength="2000"
        :rows="5"
        show-count
      />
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
          :disabled="loading || (mode === 'progress' && !selectedProgressId)"
          @click="handleSave"
        >
          {{ t('common.save') }}
        </DreamButton>
      </div>
    </template>
  </DreamBottomSheet>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  listLearningProgress,
  updateLearningProgress,
  type LearningProgressDto,
} from '../../api/classesCourseware';
import { getStudentDrawer, updateStudentNote } from '../../api/students';
import { DreamBottomSheet, DreamButton, DreamFormTextarea } from '../ui';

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

const { t } = useI18n();

const loading = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const draft = ref('');
const noteVersion = ref(1);

const progressItems = ref<LearningProgressDto[]>([]);
const selectedProgressId = ref('');
const selectedLevelId = ref<string | null>(null);
const selectedProgressVersion = ref(1);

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

function selectProgressItem(item: LearningProgressDto): void {
  selectedProgressId.value = item.id;
  selectedLevelId.value = item.currentLevelId;
  selectedProgressVersion.value = item.version;
  draft.value = item.processNote ?? '';
}

async function loadTargetData(): Promise<void> {
  if (!props.visible) return;
  loading.value = true;
  errorMessage.value = '';
  progressItems.value = [];
  selectedProgressId.value = '';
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
        selectProgressItem(active[0]);
      }
    }
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    loading.value = false;
  }
}

async function handleSave(): Promise<void> {
  if (saving.value) return;
  if (draft.value.length > 2000) {
    errorMessage.value = t('workspaceShell.teacher.noteMaxLengthError');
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
      });
    }
    emit('saved');
    emit('update:visible', false);
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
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
