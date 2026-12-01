<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import DreamDrawerSelect from '../../components/ui/DreamDrawerSelect.vue';
import {
  archiveClass,
  bindClassStudent,
  bindLearningProgress,
  createClass,
  dissolveClass,
  extractPrivacyConfirmWords,
  listClasses,
  listClassStudents,
  listCoursewareLevels,
  listCoursewares,
  listLearningProgress,
  removeClassStudent,
  updateClass,
  updateLearningProgress,
  type ClassStudentDto,
  type CoursewareDto,
  type CoursewareLevelDto,
  type DissolveDisposition,
  type DissolveReason,
  type GroupClassDto,
  type GroupClassStatus,
  type LearningProgressDto,
} from '../../api/classesCourseware';

const { t, locale } = useI18n();
const authStore = useAuthStore();

const loading = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const successMessage = ref('');

const classes = ref<GroupClassDto[]>([]);
const searchKeyword = ref('');
const statusFilter = ref<'ALL' | GroupClassStatus>('ALL');

const filteredClasses = computed(() => {
  const kw = searchKeyword.value.trim().toLowerCase();
  return classes.value.filter((item) => {
    if (statusFilter.value !== 'ALL' && item.status !== statusFilter.value) {
      return false;
    }
    if (!kw) return true;
    return (
      item.name.toLowerCase().includes(kw) ||
      item.shortName.toLowerCase().includes(kw) ||
      item.id.toLowerCase().includes(kw)
    );
  });
});

// Create / Edit Class Modal
const showClassModal = ref(false);
const editingClassId = ref<string | null>(null);
const classForm = ref({
  name: '',
  shortName: '',
  monitorProfileId: '',
  teacherProfileId: '',
  maxStudents: 3,
  feePointsPerLesson: 50,
});

// Roster Drawer
const showMembersDrawer = ref(false);
const activeClass = ref<GroupClassDto | null>(null);
const members = ref<ClassStudentDto[]>([]);
const newStudentId = ref('');

// Dissolve Modal
const showDissolveModal = ref(false);
const dissolveForm = ref<{
  dissolveReason: DissolveReason;
  dissolveDisposition: DissolveDisposition;
  dissolveRemark: string;
}>({
  dissolveReason: 'SCHEDULE_CONFLICT',
  dissolveDisposition: 'TRANSFER_NEW_CLASS',
  dissolveRemark: '',
});

// Learning Progress & Process Note Drawer
const showProgressDrawer = ref(false);
const progressList = ref<LearningProgressDto[]>([]);
const coursewares = ref<CoursewareDto[]>([]);
const levelsByCourseware = ref<Record<string, CoursewareLevelDto[]>>({});
const bindForm = ref({
  coursewareId: '',
  currentLevelId: '',
  processNote: '',
});
const editingNotes = ref<Record<string, { currentLevelId: string; processNote: string; version: number }>>({});

// Privacy Confirmation Modal
const showPrivacyModal = ref(false);
const privacyMatchedWords = ref<string[]>([]);
const pendingPrivacyAction = ref<{
  mode: 'bind' | 'update';
  progressId?: string;
} | null>(null);

const dissolveReasonOptions = computed(() => [
  { value: 'TEACHER_RESIGN_OR_ABSENT', label: t('classes.reasonTeacherResign') },
  { value: 'SCHEDULE_CONFLICT', label: t('classes.reasonScheduleConflict') },
  { value: 'PARENTS_REQUEST_SWITCH', label: t('classes.reasonParentsSwitch') },
  { value: 'TEACHER_UNASSIGNED_CANCEL', label: t('classes.reasonTeacherUnassigned') },
  { value: 'OTHER_OBJECTIVE_REASON', label: t('classes.reasonOther') },
]);

const dissolveDispositionOptions = computed(() => [
  { value: 'TRANSFER_NEW_CLASS', label: t('classes.dispositionTransfer') },
  { value: 'REFUND_CLOSE', label: t('classes.dispositionRefund') },
]);

const coursewareSelectOptions = computed(() =>
  coursewares.value.map((cw) => ({
    value: cw.id,
    label: locale.value === 'en-US' ? cw.nameEn : cw.nameZh,
  }))
);

function levelSelectOptions(coursewareId: string) {
  return (levelsByCourseware.value[coursewareId] ?? []).map((lvl) => ({
    value: lvl.id,
    label: lvl.nameEn,
  }));
}

function statusBadgeClass(status: GroupClassStatus): string {
  if (status === 'ACTIVE') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'ARCHIVED') return 'bg-slate-100 text-slate-600 border-slate-200';
  return 'bg-rose-50 text-rose-700 border-rose-200';
}

function statusLabel(status: GroupClassStatus): string {
  if (status === 'ACTIVE') return t('classes.statusActive');
  if (status === 'ARCHIVED') return t('classes.statusArchived');
  return t('classes.statusDissolved');
}

async function loadClasses(): Promise<void> {
  loading.value = true;
  errorMessage.value = '';
  try {
    classes.value = await listClasses();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    loading.value = false;
  }
}

function openCreateModal(): void {
  editingClassId.value = null;
  classForm.value = {
    name: '',
    shortName: '',
    monitorProfileId: authStore.dreamContext?.monitorProfile?.id ?? '',
    teacherProfileId: '',
    maxStudents: 3,
    feePointsPerLesson: 50,
  };
  showClassModal.value = true;
}

function openEditModal(item: GroupClassDto): void {
  editingClassId.value = item.id;
  classForm.value = {
    name: item.name,
    shortName: item.shortName,
    monitorProfileId: item.monitorProfileId,
    teacherProfileId: item.teacherProfileId ?? '',
    maxStudents: item.maxStudents,
    feePointsPerLesson: item.feePointsPerLesson,
  };
  showClassModal.value = true;
}

async function submitClassForm(): Promise<void> {
  saving.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    const teacherProfileId = classForm.value.teacherProfileId.trim() || null;
    if (editingClassId.value) {
      await updateClass(editingClassId.value, {
        name: classForm.value.name.trim(),
        shortName: classForm.value.shortName.trim(),
        monitorProfileId: classForm.value.monitorProfileId.trim(),
        teacherProfileId,
        maxStudents: Number(classForm.value.maxStudents),
        feePointsPerLesson: Number(classForm.value.feePointsPerLesson),
      });
    } else {
      await createClass({
        name: classForm.value.name.trim(),
        shortName: classForm.value.shortName.trim(),
        monitorProfileId: classForm.value.monitorProfileId.trim(),
        teacherProfileId,
        maxStudents: Number(classForm.value.maxStudents),
        feePointsPerLesson: Number(classForm.value.feePointsPerLesson),
      });
    }
    showClassModal.value = false;
    successMessage.value = t('common.saveSuccess');
    await loadClasses();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    saving.value = false;
  }
}

async function handleArchive(item: GroupClassDto): Promise<void> {
  saving.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    await archiveClass(item.id);
    successMessage.value = t('common.saveSuccess');
    await loadClasses();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    saving.value = false;
  }
}

function openDissolveModal(item: GroupClassDto): void {
  activeClass.value = item;
  dissolveForm.value = {
    dissolveReason: 'SCHEDULE_CONFLICT',
    dissolveDisposition: 'TRANSFER_NEW_CLASS',
    dissolveRemark: '',
  };
  showDissolveModal.value = true;
}

async function submitDissolve(): Promise<void> {
  if (!activeClass.value) return;
  saving.value = true;
  errorMessage.value = '';
  try {
    await dissolveClass(activeClass.value.id, dissolveForm.value);
    showDissolveModal.value = false;
    successMessage.value = t('common.saveSuccess');
    await loadClasses();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    saving.value = false;
  }
}

async function openMembersDrawer(item: GroupClassDto): Promise<void> {
  activeClass.value = item;
  newStudentId.value = '';
  showMembersDrawer.value = true;
  try {
    members.value = await listClassStudents(item.id, 'ACTIVE');
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.loadFailed');
  }
}

async function submitBindStudent(): Promise<void> {
  if (!activeClass.value || !newStudentId.value.trim()) return;
  saving.value = true;
  errorMessage.value = '';
  try {
    await bindClassStudent(activeClass.value.id, newStudentId.value.trim());
    newStudentId.value = '';
    members.value = await listClassStudents(activeClass.value.id, 'ACTIVE');
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    saving.value = false;
  }
}

async function handleRemoveStudent(studentProfileId: string): Promise<void> {
  if (!activeClass.value) return;
  saving.value = true;
  errorMessage.value = '';
  try {
    await removeClassStudent(activeClass.value.id, studentProfileId);
    members.value = await listClassStudents(activeClass.value.id, 'ACTIVE');
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    saving.value = false;
  }
}

async function ensureCoursewareLevels(coursewareId: string): Promise<void> {
  if (!coursewareId || levelsByCourseware.value[coursewareId]) return;
  const levels = await listCoursewareLevels(coursewareId, true);
  levelsByCourseware.value = { ...levelsByCourseware.value, [coursewareId]: levels };
}

async function openProgressDrawer(item: GroupClassDto): Promise<void> {
  activeClass.value = item;
  showProgressDrawer.value = true;
  bindForm.value = { coursewareId: '', currentLevelId: '', processNote: '' };
  try {
    const [progress, catalog] = await Promise.all([
      listLearningProgress('CLASS', item.id),
      listCoursewares('ACTIVE'),
    ]);
    progressList.value = progress;
    coursewares.value = catalog;
    const noteMap: Record<string, { currentLevelId: string; processNote: string; version: number }> = {};
    for (const p of progress) {
      noteMap[p.id] = {
        currentLevelId: p.currentLevelId ?? '',
        processNote: p.processNote,
        version: p.version,
      };
      await ensureCoursewareLevels(p.coursewareId);
    }
    editingNotes.value = noteMap;
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.loadFailed');
  }
}

async function submitBindProgress(confirmWords?: string[]): Promise<void> {
  if (!activeClass.value || !bindForm.value.coursewareId) return;
  saving.value = true;
  errorMessage.value = '';
  try {
    await bindLearningProgress('CLASS', activeClass.value.id, {
      coursewareId: bindForm.value.coursewareId,
      currentLevelId: bindForm.value.currentLevelId || null,
      processNote: bindForm.value.processNote,
      ...(confirmWords ? { confirmMatchedWords: confirmWords } : {}),
    });
    showPrivacyModal.value = false;
    pendingPrivacyAction.value = null;
    await openProgressDrawer(activeClass.value);
  } catch (err) {
    const matched = extractPrivacyConfirmWords(err);
    if (matched) {
      privacyMatchedWords.value = matched;
      pendingPrivacyAction.value = { mode: 'bind' };
      showPrivacyModal.value = true;
    } else {
      errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
    }
  } finally {
    saving.value = false;
  }
}

async function submitUpdateProgress(progressId: string, confirmWords?: string[]): Promise<void> {
  const draft = editingNotes.value[progressId];
  if (!draft || !activeClass.value) return;
  saving.value = true;
  errorMessage.value = '';
  try {
    await updateLearningProgress(progressId, {
      currentLevelId: draft.currentLevelId || null,
      processNote: draft.processNote,
      version: draft.version,
      ...(confirmWords ? { confirmMatchedWords: confirmWords } : {}),
    });
    showPrivacyModal.value = false;
    pendingPrivacyAction.value = null;
    successMessage.value = t('common.saveSuccess');
    await openProgressDrawer(activeClass.value);
  } catch (err) {
    const matched = extractPrivacyConfirmWords(err);
    if (matched) {
      privacyMatchedWords.value = matched;
      pendingPrivacyAction.value = { mode: 'update', progressId };
      showPrivacyModal.value = true;
    } else {
      errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
    }
  } finally {
    saving.value = false;
  }
}

async function confirmPrivacyAndRetry(): Promise<void> {
  if (!pendingPrivacyAction.value) return;
  const words = [...privacyMatchedWords.value];
  if (pendingPrivacyAction.value.mode === 'bind') {
    await submitBindProgress(words);
  } else if (pendingPrivacyAction.value.progressId) {
    await submitUpdateProgress(pendingPrivacyAction.value.progressId, words);
  }
}

function coursewareLabel(coursewareId: string): string {
  const found = coursewares.value.find((c) => c.id === coursewareId);
  if (!found) return coursewareId;
  return locale.value === 'en-US' ? found.nameEn : found.nameZh;
}

onMounted(() => {
  void loadClasses();
});
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-4 p-4">
    <div class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div>
        <h1 class="text-lg font-semibold text-slate-900">{{ $t('classes.pageTitle') }}</h1>
        <p class="mt-0.5 text-xs text-slate-500">{{ $t('classes.pageSubtitle') }}</p>
      </div>
      <button
        type="button"
        class="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-700"
        @click="openCreateModal"
      >
        {{ $t('classes.createBtn') }}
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
        :placeholder="$t('classes.searchPlaceholder')"
        class="min-w-[220px] flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none"
      />
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="tab in (['ALL', 'ACTIVE', 'ARCHIVED', 'DISSOLVED_EARLY'] as const)"
          :key="tab"
          type="button"
          class="rounded-lg px-3 py-1.5 text-xs font-medium transition"
          :class="
            statusFilter === tab
              ? 'bg-indigo-600 text-white'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          "
          @click="statusFilter = tab"
        >
          {{
            tab === 'ALL'
              ? $t('classes.filterAll')
              : tab === 'ACTIVE'
                ? $t('classes.filterActive')
                : tab === 'ARCHIVED'
                  ? $t('classes.filterArchived')
                  : $t('classes.filterDissolved')
          }}
        </button>
      </div>
    </div>

    <div v-if="loading" class="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
      {{ $t('common.loading') }}
    </div>

    <div
      v-else-if="filteredClasses.length === 0"
      class="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500"
    >
      {{ $t('classes.empty') }}
    </div>

    <div v-else class="grid gap-3 md:grid-cols-2">
      <div
        v-for="item in filteredClasses"
        :key="item.id"
        class="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
      >
        <div class="space-y-2">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="flex items-center gap-2">
                <span class="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                  {{ item.shortName }}
                </span>
                <h2 class="text-base font-semibold text-slate-900">{{ item.name }}</h2>
              </div>
              <p class="mt-1 text-xs text-slate-500">
                {{ $t('classes.maxStudentsLabel') }}: {{ item.maxStudents }} ·
                {{ $t('classes.feePointsLabel') }}: {{ item.feePointsPerLesson }}
              </p>
            </div>
            <span
              class="rounded-full border px-2.5 py-0.5 text-xs font-medium"
              :class="statusBadgeClass(item.status)"
            >
              {{ statusLabel(item.status) }}
            </span>
          </div>

          <div v-if="!item.teacherProfileId" class="inline-block rounded-lg bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
            {{ $t('classes.unassignedBadge') }}
          </div>
        </div>

        <div class="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            class="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            @click="openMembersDrawer(item)"
          >
            {{ $t('classes.membersBtn') }}
          </button>
          <button
            type="button"
            class="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            @click="openProgressDrawer(item)"
          >
            {{ $t('classes.progressBtn') }}
          </button>
          <button
            v-if="item.status === 'ACTIVE'"
            type="button"
            class="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            @click="openEditModal(item)"
          >
            {{ $t('classes.editBtn') }}
          </button>
          <button
            v-if="item.status === 'ACTIVE'"
            type="button"
            class="rounded-lg border border-amber-200 px-2.5 py-1 text-xs font-medium text-amber-700 hover:bg-amber-50"
            @click="handleArchive(item)"
          >
            {{ $t('classes.archiveBtn') }}
          </button>
          <button
            v-if="item.status === 'ACTIVE'"
            type="button"
            class="rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50"
            @click="openDissolveModal(item)"
          >
            {{ $t('classes.dissolveBtn') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Create / Edit Class Modal -->
    <div
      v-if="showClassModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
    >
      <div class="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
        <h3 class="text-base font-semibold text-slate-900">
          {{ editingClassId ? $t('classes.editBtn') : $t('classes.createBtn') }}
        </h3>
        <div class="space-y-3 text-sm">
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-600">{{ $t('classes.nameLabel') }}</label>
            <input v-model="classForm.name" type="text" class="w-full rounded-xl border border-slate-200 px-3 py-2" />
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-600">{{ $t('classes.shortNameLabel') }}</label>
            <input v-model="classForm.shortName" type="text" class="w-full rounded-xl border border-slate-200 px-3 py-2" />
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-600">{{ $t('classes.monitorLabel') }}</label>
            <input v-model="classForm.monitorProfileId" type="text" class="w-full rounded-xl border border-slate-200 px-3 py-2" />
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-600">{{ $t('classes.teacherLabel') }}</label>
            <input v-model="classForm.teacherProfileId" type="text" class="w-full rounded-xl border border-slate-200 px-3 py-2" />
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="mb-1 block text-xs font-medium text-slate-600">{{ $t('classes.maxStudentsLabel') }}</label>
              <input v-model.number="classForm.maxStudents" type="number" min="2" max="20" class="w-full rounded-xl border border-slate-200 px-3 py-2" />
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium text-slate-600">{{ $t('classes.feePointsLabel') }}</label>
              <input v-model.number="classForm.feePointsPerLesson" type="number" min="1" class="w-full rounded-xl border border-slate-200 px-3 py-2" />
            </div>
          </div>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" class="rounded-xl border border-slate-200 px-4 py-2 text-sm text-slate-600" @click="showClassModal = false">
            {{ $t('common.cancel') }}
          </button>
          <button type="button" :disabled="saving" class="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white" @click="submitClassForm">
            {{ $t('common.confirm') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Roster Drawer -->
    <div
      v-if="showMembersDrawer && activeClass"
      class="fixed inset-0 z-50 flex justify-end bg-slate-900/40"
    >
      <div class="flex h-full w-full max-w-md flex-col bg-white p-5 shadow-xl">
        <div class="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 class="text-base font-semibold text-slate-900">
            {{ $t('classes.membersTitle') }} · {{ activeClass.shortName }}
          </h3>
          <button type="button" class="text-sm text-slate-500" @click="showMembersDrawer = false">
            {{ $t('common.close') }}
          </button>
        </div>
        <div class="mt-4 flex gap-2">
          <input
            v-model="newStudentId"
            type="text"
            :placeholder="$t('classes.studentIdPlaceholder')"
            class="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm"
          />
          <button
            type="button"
            :disabled="saving"
            class="rounded-xl bg-indigo-600 px-3 py-2 text-xs font-medium text-white"
            @click="submitBindStudent"
          >
            {{ $t('classes.bindStudentBtn') }}
          </button>
        </div>
        <div class="mt-4 flex-1 space-y-2 overflow-y-auto">
          <div v-if="members.length === 0" class="py-8 text-center text-xs text-slate-500">
            {{ $t('classes.noMembers') }}
          </div>
          <div
            v-for="m in members"
            :key="m.id"
            class="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-sm"
          >
            <span class="font-medium text-slate-800">{{ m.studentProfileId }}</span>
            <button
              type="button"
              class="text-xs font-medium text-rose-600 hover:underline"
              @click="handleRemoveStudent(m.studentProfileId)"
            >
              {{ $t('classes.removeStudentBtn') }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Dissolve Modal -->
    <div
      v-if="showDissolveModal && activeClass"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
    >
      <div class="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
        <h3 class="text-base font-semibold text-slate-900">
          {{ $t('classes.dissolveTitle') }} · {{ activeClass.shortName }}
        </h3>
        <div class="space-y-3 text-sm">
          <div>
            <DreamDrawerSelect
              v-model="dissolveForm.dissolveReason"
              variant="field"
              :label="$t('classes.dissolveReasonLabel')"
              :options="dissolveReasonOptions"
            />
          </div>
          <div>
            <DreamDrawerSelect
              v-model="dissolveForm.dissolveDisposition"
              variant="field"
              :label="$t('classes.dissolveDispositionLabel')"
              :options="dissolveDispositionOptions"
            />
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-600">{{ $t('classes.dissolveRemarkLabel') }}</label>
            <textarea v-model="dissolveForm.dissolveRemark" rows="3" class="w-full rounded-xl border border-slate-200 px-3 py-2" />
          </div>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" class="rounded-xl border border-slate-200 px-4 py-2 text-sm text-slate-600" @click="showDissolveModal = false">
            {{ $t('common.cancel') }}
          </button>
          <button type="button" :disabled="saving" class="rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white" @click="submitDissolve">
            {{ $t('common.confirm') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Learning Progress & Process Note Drawer -->
    <div
      v-if="showProgressDrawer && activeClass"
      class="fixed inset-0 z-50 flex justify-end bg-slate-900/40"
    >
      <div class="flex h-full w-full max-w-lg flex-col bg-white p-5 shadow-xl">
        <div class="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 class="text-base font-semibold text-slate-900">
            {{ $t('classes.progressTitle') }} · {{ activeClass.shortName }}
          </h3>
          <button type="button" class="text-sm text-slate-500" @click="showProgressDrawer = false">
            {{ $t('common.close') }}
          </button>
        </div>

        <div class="mt-4 flex-1 space-y-4 overflow-y-auto">
          <div class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p class="text-xs font-semibold text-slate-700">{{ $t('classes.bindCoursewareTitle') }}</p>
            <DreamDrawerSelect
              v-model="bindForm.coursewareId"
              variant="field"
              :placeholder="$t('classes.selectCourseware')"
              :options="coursewareSelectOptions"
              @update:modelValue="ensureCoursewareLevels"
            />
            <DreamDrawerSelect
              v-if="bindForm.coursewareId"
              v-model="bindForm.currentLevelId"
              variant="field"
              :placeholder="$t('classes.selectLevel')"
              :options="levelSelectOptions(bindForm.coursewareId)"
            />
            <textarea
              v-model="bindForm.processNote"
              maxlength="3000"
              rows="3"
              :placeholder="$t('classes.processNotePlaceholder')"
              class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
            />
            <div class="flex items-center justify-between text-xs text-slate-500">
              <span>{{ bindForm.processNote.length }} / 3000</span>
              <button
                type="button"
                :disabled="saving || !bindForm.coursewareId"
                class="rounded-xl bg-indigo-600 px-3 py-1.5 font-medium text-white disabled:opacity-50"
                @click="submitBindProgress()"
              >
                {{ $t('classes.bindCoursewareTitle') }}
              </button>
            </div>
          </div>

          <div
            v-for="prog in progressList"
            :key="prog.id"
            class="space-y-2 rounded-xl border border-slate-200 p-3"
          >
            <div class="flex items-center justify-between">
              <span class="text-sm font-semibold text-slate-900">
                {{ coursewareLabel(prog.coursewareId) }}
              </span>
              <span
                v-if="prog.isStale180d"
                class="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700"
              >
                {{ $t('classes.stale180dWarning') }}
              </span>
            </div>
            <DreamDrawerSelect
              v-if="editingNotes[prog.id]"
              v-model="editingNotes[prog.id].currentLevelId"
              variant="field"
              :placeholder="$t('classes.selectLevel')"
              :options="levelSelectOptions(prog.coursewareId)"
            />
            <textarea
              v-if="editingNotes[prog.id]"
              v-model="editingNotes[prog.id].processNote"
              maxlength="3000"
              rows="4"
              :placeholder="$t('classes.processNotePlaceholder')"
              class="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
            <div v-if="editingNotes[prog.id]" class="flex items-center justify-between text-xs text-slate-500">
              <span>{{ editingNotes[prog.id].processNote.length }} / 3000</span>
              <button
                type="button"
                :disabled="saving"
                class="rounded-xl bg-indigo-600 px-3 py-1.5 font-medium text-white"
                @click="submitUpdateProgress(prog.id)"
              >
                {{ $t('classes.saveProgressBtn') }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Privacy Confirmation Modal -->
    <div
      v-if="showPrivacyModal"
      class="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div class="w-full max-w-sm space-y-3 rounded-2xl bg-white p-5 shadow-xl">
        <h4 class="text-base font-semibold text-slate-900">{{ $t('classes.privacyConfirmTitle') }}</h4>
        <p class="text-sm text-slate-600">{{ $t('classes.privacyConfirmBody') }}</p>
        <div class="flex flex-wrap gap-1.5">
          <span
            v-for="word in privacyMatchedWords"
            :key="word"
            class="rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800"
          >
            {{ word }}
          </span>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button
            type="button"
            class="rounded-xl border border-slate-200 px-3 py-1.5 text-sm text-slate-600"
            @click="showPrivacyModal = false"
          >
            {{ $t('common.cancel') }}
          </button>
          <button
            type="button"
            :disabled="saving"
            class="rounded-xl bg-amber-600 px-3 py-1.5 text-sm font-medium text-white"
            @click="confirmPrivacyAndRetry"
          >
            {{ $t('classes.privacyConfirmBtn') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
