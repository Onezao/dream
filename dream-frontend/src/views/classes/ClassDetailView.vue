<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import { usePageHeaderStore } from '../../stores/pageHeader';
import {
  DreamButton,
  DreamCard,
  DreamDrawerSelect,
  DreamEntityErrorState,
  DreamModal,
  type DreamEntityErrorKind,
  type DreamSelectOption,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import { formatStudentAge } from '../../utils/studentAge';
import {
  getPublicTeachers,
  listAdminMonitors,
  listAdminTeachers,
  type MonitorProfileDto,
  type PublicTeacherCardDto,
  type TeacherProfileDto,
} from '../../api/staff';
import {
  archiveClass,
  bindClassStudent,
  bindLearningProgress,
  dissolveClass,
  extractPrivacyConfirmWords,
  getClassById,
  listClassStudents,
  listCoursewareLevels,
  listCoursewares,
  listLearningProgress,
  removeClassStudent,
  searchClassStudentCandidates,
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
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const pageHeaderStore = usePageHeaderStore();

const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const rolePrefix = computed(() => (isAdmin.value ? 'admin' : 'monitor'));
const classId = computed(() => String(route.params.id ?? '').trim());
const fallbackListPath = computed(() => `/${rolePrefix.value}/classes`);

const loading = ref(false);
const saving = ref(false);
const errorKind = ref<DreamEntityErrorKind | null>(null);
const errorDescription = ref('');
const actionError = ref('');
const successMessage = ref('');

const groupClass = ref<GroupClassDto | null>(null);
const isActive = computed(() => groupClass.value?.status === 'ACTIVE');

const teacherOptionsSource = ref<Array<TeacherProfileDto | PublicTeacherCardDto>>([]);
const monitorOptionsSource = ref<MonitorProfileDto[]>([]);

// Roster state
const members = ref<ClassStudentDto[]>([]);
const newStudentId = ref('');
const membersError = ref('');
const studentCandidateOptions = ref<DreamSelectOption[]>([]);
const selectedStudentLabel = ref('');
const studentSearchLoading = ref(false);
const studentSearchHint = ref('');
let studentSearchTimer: ReturnType<typeof setTimeout> | null = null;
let studentSearchSeq = 0;

const studentSelectOptions = computed<DreamSelectOption[]>(() => {
  const enrolledIds = new Set(members.value.map((m) => m.studentProfileId));
  return studentCandidateOptions.value.map((opt) => ({
    ...opt,
    disabled: enrolledIds.has(opt.value),
  }));
});

// Remove student confirmation modal
const showRemoveStudentConfirmModal = ref(false);
const removeStudentTarget = ref<ClassStudentDto | null>(null);
const removeStudentModalError = ref('');

// Learning progress & process note state
const progressError = ref('');
const progressList = ref<LearningProgressDto[]>([]);
const coursewares = ref<CoursewareDto[]>([]);
const levelsByCourseware = ref<Record<string, CoursewareLevelDto[]>>({});
const bindForm = ref({
  coursewareId: '',
  currentLevelId: '',
  processNote: '',
});
const editingNotes = ref<Record<string, { currentLevelId: string; processNote: string; version: number }>>({});

// Privacy confirmation modal
const showPrivacyModal = ref(false);
const sensitiveModalError = ref('');
const privacyMatchedWords = ref<string[]>([]);
const pendingPrivacyAction = ref<{
  mode: 'bind' | 'update';
  progressId?: string;
} | null>(null);

// Archive confirmation modal
const showArchiveConfirmModal = ref(false);
const archiveModalError = ref('');

// Dissolve confirmation modal
const showDissolveModal = ref(false);
const dissolveModalError = ref('');
const dissolveDisclaimerAccepted = ref(false);
const dissolveForm = ref<{
  dissolveReason: DissolveReason;
  dissolveDisposition: DissolveDisposition;
  dissolveRemark: string;
}>({
  dissolveReason: 'SCHEDULE_CONFLICT',
  dissolveDisposition: 'TRANSFER_NEW_CLASS',
  dissolveRemark: '',
});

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

function dissolveReasonLabel(reason: DissolveReason | null): string {
  if (!reason) return '—';
  const found = dissolveReasonOptions.value.find((opt) => opt.value === reason);
  return found?.label ?? reason;
}

function dissolveDispositionLabel(disposition: DissolveDisposition | null): string {
  if (!disposition) return '—';
  const found = dissolveDispositionOptions.value.find((opt) => opt.value === disposition);
  return found?.label ?? disposition;
}

function resolveTeacherName(teacherProfileId: string | null): string {
  if (!teacherProfileId) return t('classes.unassignedBadge');
  const found = teacherOptionsSource.value.find((item) => item.id === teacherProfileId);
  return found?.displayName || t('classes.teacherLabel');
}

function resolveMonitorName(monitorProfileId: string): string {
  if (authStore.dreamContext?.monitorProfile?.id === monitorProfileId) {
    return authStore.dreamContext.monitorProfile.displayName;
  }
  const found = monitorOptionsSource.value.find((item) => item.id === monitorProfileId);
  return found?.displayName || t('classes.currentMonitorFallback');
}

function coursewareLabel(coursewareId: string): string {
  const found = coursewares.value.find((c) => c.id === coursewareId);
  if (!found) return t('classes.unknownCourseware');
  return locale.value === 'en-US' ? found.nameEn : found.nameZh;
}

function isAuthRoute(path: string): boolean {
  return ['/login', '/register', '/signup', '/forgot-password'].some((prefix) =>
    path.startsWith(prefix)
  );
}

function handleBack(): void {
  const historyBack: unknown = typeof window !== 'undefined' ? window.history.state?.back : undefined;
  if (typeof historyBack === 'string' && historyBack.length > 0 && !isAuthRoute(historyBack)) {
    router.back();
    return;
  }
  void router.push(fallbackListPath.value);
}

function goBackToList(): void {
  void router.push(fallbackListPath.value);
}

function syncPageHeader(): void {
  const item = groupClass.value;
  pageHeaderStore.setOverride({
    title: item ? item.shortName || item.name : t('classes.detailTitle'),
    subtitle: item ? item.name : classId.value,
    showBack: true,
    hideBottomTabs: true,
    rightBadge: item ? statusLabel(item.status) : '',
    helpKey: 'classes',
    onBack: handleBack,
  });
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

async function loadStaffOptions(): Promise<void> {
  try {
    teacherOptionsSource.value = isAdmin.value
      ? await listAdminTeachers()
      : await getPublicTeachers();
  } catch {
    try {
      teacherOptionsSource.value = await getPublicTeachers();
    } catch {
      teacherOptionsSource.value = [];
    }
  }
  if (isAdmin.value) {
    try {
      const list = await listAdminMonitors();
      monitorOptionsSource.value = list.filter((m) => m.status === 'ACTIVE');
    } catch {
      monitorOptionsSource.value = [];
    }
  } else {
    monitorOptionsSource.value = [];
  }
}

async function ensureCoursewareLevels(coursewareId: string): Promise<void> {
  if (!coursewareId || levelsByCourseware.value[coursewareId]) return;
  const levels = await listCoursewareLevels(coursewareId, true);
  levelsByCourseware.value = { ...levelsByCourseware.value, [coursewareId]: levels };
}

async function loadProgressAndCatalog(id: string): Promise<void> {
  const [progress, catalog] = await Promise.all([
    listLearningProgress('CLASS', id),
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
}

async function loadDetail(): Promise<void> {
  const id = classId.value;
  if (!id) {
    errorKind.value = 'not_found';
    syncPageHeader();
    return;
  }
  loading.value = true;
  errorKind.value = null;
  errorDescription.value = '';
  actionError.value = '';
  try {
    const item = await getClassById(id);
    groupClass.value = item;
    syncPageHeader();
    const [roster] = await Promise.all([
      listClassStudents(id, 'ACTIVE').catch(() => [] as ClassStudentDto[]),
      loadProgressAndCatalog(id).catch(() => undefined),
    ]);
    members.value = roster;
  } catch (err) {
    groupClass.value = null;
    errorKind.value = resolveErrorKind(err);
    errorDescription.value = parseApiFormError(err).summary || '';
    syncPageHeader();
  } finally {
    loading.value = false;
  }
}

async function refreshDetailInPlace(): Promise<void> {
  const id = classId.value;
  if (!id) return;
  try {
    const item = await getClassById(id);
    groupClass.value = item;
    syncPageHeader();
  } catch {
    // Keep existing view state if background refresh fails
  }
}

async function refreshMembersInPlace(): Promise<void> {
  const id = classId.value;
  if (!id) return;
  members.value = await listClassStudents(id, 'ACTIVE');
}

async function refreshProgressInPlace(): Promise<void> {
  const id = classId.value;
  if (!id) return;
  await loadProgressAndCatalog(id);
}

// Navigation shortcuts
function openEditPage(): void {
  if (!groupClass.value) return;
  void router.push(`/${rolePrefix.value}/classes/${groupClass.value.id}/edit`);
}

function openClassWeekCalendar(): void {
  if (!groupClass.value) return;
  void router.push({
    path: '/calendar',
    query: { classId: groupClass.value.id },
  });
}

function openClassAvailability(): void {
  if (!groupClass.value?.teacherProfileId) return;
  void router.push({
    path: '/scheduling/availability',
    query: {
      classId: groupClass.value.id,
      focusTeacherId: groupClass.value.teacherProfileId,
    },
  });
}

function openClassPurchase(): void {
  if (!groupClass.value) return;
  void router.push({
    path: isAdmin.value ? '/admin/orders/new' : '/monitor/orders/new',
    query: {
      kind: 'GROUP',
      classId: groupClass.value.id,
    },
  });
}

function openStudentSchedule(member: ClassStudentDto): void {
  void router.push({
    path: '/calendar',
    query: {
      studentProfileId: member.studentProfileId,
      from: 'students',
    },
  });
}

// Roster actions
function clearStudentSearchTimer(): void {
  if (studentSearchTimer !== null) {
    clearTimeout(studentSearchTimer);
    studentSearchTimer = null;
  }
}

function resetStudentSearch(): void {
  clearStudentSearchTimer();
  studentSearchSeq += 1;
  studentCandidateOptions.value = [];
  selectedStudentLabel.value = '';
  studentSearchLoading.value = false;
  studentSearchHint.value = '';
}

function handleStudentSelectionChange(studentId: string): void {
  if (!studentId) {
    selectedStudentLabel.value = '';
    return;
  }
  const found = studentCandidateOptions.value.find((opt) => opt.value === studentId);
  if (found?.label) {
    selectedStudentLabel.value = found.label;
  }
}

function handleStudentSearch(q: string): void {
  clearStudentSearchTimer();
  studentSearchSeq += 1;
  const seq = studentSearchSeq;
  const trimmed = q.trim();
  if (trimmed.length < 3) {
    studentCandidateOptions.value = [];
    studentSearchLoading.value = false;
    studentSearchHint.value = t('classes.studentSearchMinLength');
    return;
  }
  studentSearchHint.value = '';
  studentSearchLoading.value = true;
  studentSearchTimer = setTimeout(async () => {
    studentSearchTimer = null;
    try {
      const res = await searchClassStudentCandidates(trimmed);
      if (seq !== studentSearchSeq) return;
      studentCandidateOptions.value = res.items.map((item) => ({
        value: item.id,
        label: item.nickname,
        description:
          item.status === 'UNBOUND'
            ? `${formatStudentAge(item.age, t, 'classes.studentAgeLabel')} · [${t('classes.trialPendingBadge')}]`
            : formatStudentAge(item.age, t, 'classes.studentAgeLabel'),
      }));
    } catch {
      if (seq !== studentSearchSeq) return;
      studentCandidateOptions.value = [];
    } finally {
      if (seq === studentSearchSeq) {
        studentSearchLoading.value = false;
      }
    }
  }, 300);
}

async function submitBindStudent(): Promise<void> {
  if (!groupClass.value || !newStudentId.value.trim()) return;
  saving.value = true;
  membersError.value = '';
  successMessage.value = '';
  try {
    await bindClassStudent(groupClass.value.id, newStudentId.value.trim());
    newStudentId.value = '';
    resetStudentSearch();
    await Promise.all([refreshMembersInPlace(), refreshDetailInPlace()]);
    successMessage.value = t('common.saveSuccess');
  } catch (err) {
    const parsed = parseApiFormError(err);
    membersError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

function promptRemoveStudent(member: ClassStudentDto): void {
  removeStudentTarget.value = member;
  removeStudentModalError.value = '';
  showRemoveStudentConfirmModal.value = true;
}

async function confirmRemoveStudent(): Promise<void> {
  if (!groupClass.value || !removeStudentTarget.value) return;
  saving.value = true;
  removeStudentModalError.value = '';
  membersError.value = '';
  successMessage.value = '';
  try {
    await removeClassStudent(groupClass.value.id, removeStudentTarget.value.studentProfileId);
    showRemoveStudentConfirmModal.value = false;
    removeStudentTarget.value = null;
    await Promise.all([refreshMembersInPlace(), refreshDetailInPlace()]);
    successMessage.value = t('common.saveSuccess');
  } catch (err) {
    const parsed = parseApiFormError(err);
    removeStudentModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

// Progress & privacy confirmation actions
async function submitBindProgress(confirmWords?: string[]): Promise<void> {
  if (!groupClass.value || !bindForm.value.coursewareId) return;
  saving.value = true;
  progressError.value = '';
  sensitiveModalError.value = '';
  successMessage.value = '';
  try {
    await bindLearningProgress('CLASS', groupClass.value.id, {
      coursewareId: bindForm.value.coursewareId,
      currentLevelId: bindForm.value.currentLevelId || null,
      processNote: bindForm.value.processNote,
      ...(confirmWords ? { confirmMatchedWords: confirmWords } : {}),
    });
    showPrivacyModal.value = false;
    pendingPrivacyAction.value = null;
    bindForm.value = { coursewareId: '', currentLevelId: '', processNote: '' };
    await Promise.all([refreshProgressInPlace(), refreshDetailInPlace()]);
    successMessage.value = t('common.saveSuccess');
  } catch (err) {
    const matched = extractPrivacyConfirmWords(err);
    if (matched) {
      privacyMatchedWords.value = matched;
      pendingPrivacyAction.value = { mode: 'bind' };
      showPrivacyModal.value = true;
    } else {
      const parsed = parseApiFormError(err);
      const msg = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
      if (showPrivacyModal.value) {
        sensitiveModalError.value = msg;
      } else {
        progressError.value = msg;
      }
    }
  } finally {
    saving.value = false;
  }
}

async function submitUpdateProgress(progressId: string, confirmWords?: string[]): Promise<void> {
  const draft = editingNotes.value[progressId];
  if (!draft || !groupClass.value) return;
  saving.value = true;
  progressError.value = '';
  sensitiveModalError.value = '';
  successMessage.value = '';
  try {
    await updateLearningProgress(progressId, {
      currentLevelId: draft.currentLevelId || null,
      processNote: draft.processNote,
      version: draft.version,
      ...(confirmWords ? { confirmMatchedWords: confirmWords } : {}),
    });
    showPrivacyModal.value = false;
    pendingPrivacyAction.value = null;
    await Promise.all([refreshProgressInPlace(), refreshDetailInPlace()]);
    successMessage.value = t('common.saveSuccess');
  } catch (err) {
    const matched = extractPrivacyConfirmWords(err);
    if (matched) {
      privacyMatchedWords.value = matched;
      pendingPrivacyAction.value = { mode: 'update', progressId };
      showPrivacyModal.value = true;
    } else {
      const parsed = parseApiFormError(err);
      const msg = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
      if (showPrivacyModal.value) {
        sensitiveModalError.value = msg;
      } else {
        progressError.value = msg;
      }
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

// Governance actions
function openArchiveConfirm(): void {
  archiveModalError.value = '';
  showArchiveConfirmModal.value = true;
}

async function confirmArchive(): Promise<void> {
  if (!groupClass.value) return;
  saving.value = true;
  archiveModalError.value = '';
  successMessage.value = '';
  try {
    await archiveClass(groupClass.value.id);
    showArchiveConfirmModal.value = false;
    await loadDetail();
    successMessage.value = t('common.saveSuccess');
  } catch (err) {
    const parsed = parseApiFormError(err);
    archiveModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

function openDissolveModal(): void {
  dissolveModalError.value = '';
  dissolveDisclaimerAccepted.value = false;
  dissolveForm.value = {
    dissolveReason: 'SCHEDULE_CONFLICT',
    dissolveDisposition: 'TRANSFER_NEW_CLASS',
    dissolveRemark: '',
  };
  showDissolveModal.value = true;
}

async function submitDissolve(): Promise<void> {
  if (!groupClass.value) return;
  if (!dissolveForm.value.dissolveRemark.trim()) {
    dissolveModalError.value = t('classes.validationDissolveRemarkRequired');
    return;
  }
  if (!dissolveDisclaimerAccepted.value) {
    dissolveModalError.value = t('classes.validationDissolveDisclaimerRequired');
    return;
  }
  saving.value = true;
  dissolveModalError.value = '';
  successMessage.value = '';
  try {
    await dissolveClass(groupClass.value.id, {
      ...dissolveForm.value,
      dissolveRemark: dissolveForm.value.dissolveRemark.trim(),
    });
    showDissolveModal.value = false;
    await loadDetail();
    successMessage.value = t('common.saveSuccess');
  } catch (err) {
    const parsed = parseApiFormError(err);
    dissolveModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

watch(classId, () => {
  void loadDetail();
});

onMounted(() => {
  syncPageHeader();
  void loadStaffOptions();
  void loadDetail();
});

onBeforeUnmount(() => {
  clearStudentSearchTimer();
});

onUnmounted(() => {
  pageHeaderStore.reset();
});
</script>

<template>
  <div class="min-h-full bg-slate-50">
    <div v-if="loading" class="mx-auto max-w-3xl px-4 py-12 text-center text-[13px] font-medium text-slate-600">
      {{ $t('common.loading') }}
    </div>

    <DreamEntityErrorState
      v-else-if="errorKind"
      :kind="errorKind"
      :description="errorDescription || undefined"
      @back="goBackToList"
    />

    <div v-else-if="groupClass" class="mx-auto max-w-3xl space-y-4 px-4 py-4 pb-8">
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

      <!-- Section A: Basic Info Card -->
      <DreamCard :variant="isActive ? 'neutral' : 'archived'" class="space-y-3">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[12px] font-bold text-slate-700">
                {{ groupClass.shortName }}
              </span>
              <h2 class="text-[17px] font-bold text-slate-900">{{ groupClass.name }}</h2>
            </div>
          </div>
          <span
            class="shrink-0 rounded-full border px-2.5 py-0.5 text-[12px] font-bold"
            :class="statusBadgeClass(groupClass.status)"
          >
            {{ statusLabel(groupClass.status) }}
          </span>
        </div>

        <dl class="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[13px]">
          <div>
            <dt class="text-[12px] font-medium text-slate-500">{{ $t('classes.monitorLabel') }}</dt>
            <dd class="font-semibold text-slate-900">{{ resolveMonitorName(groupClass.monitorProfileId) }}</dd>
          </div>
          <div>
            <dt class="text-[12px] font-medium text-slate-500">{{ $t('classes.teacherLabel') }}</dt>
            <dd class="font-semibold text-slate-900">{{ resolveTeacherName(groupClass.teacherProfileId) }}</dd>
          </div>
          <div>
            <dt class="text-[12px] font-medium text-slate-500">{{ $t('classes.maxStudentsLabel') }}</dt>
            <dd class="font-semibold text-slate-900">
              {{ members.length }} / {{ groupClass.maxStudents }}
            </dd>
          </div>
          <div>
            <dt class="text-[12px] font-medium text-slate-500">{{ $t('classes.feePointsLabel') }}</dt>
            <dd class="font-semibold text-slate-900">
              {{ groupClass.feePointsPerLesson }} {{ $t('classes.pointsUnit') }}
            </dd>
          </div>
        </dl>

        <div class="flex flex-wrap items-center gap-1.5">
          <span
            v-if="!groupClass.teacherProfileId"
            class="inline-block rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-[12px] font-bold text-amber-900"
          >
            {{ $t('classes.unassignedBadge') }}
          </span>
          <span
            v-if="groupClass.autoRenewalPaused"
            class="inline-block rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-[12px] font-semibold text-slate-700"
          >
            {{ $t('classes.autoRenewalPausedLabel') }}
          </span>
        </div>

        <p
          v-if="isActive && !groupClass.teacherProfileId"
          class="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[12px] font-medium text-amber-900"
        >
          {{ $t('classes.unassignedScheduleHint') }}
        </p>

        <div
          v-if="groupClass.status === 'DISSOLVED_EARLY'"
          class="space-y-1 rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-[12px] text-rose-900"
        >
          <p class="font-bold">{{ $t('classes.dissolveSummaryLabel') }}</p>
          <p>
            {{ $t('classes.dissolveReasonLabel') }}: {{ dissolveReasonLabel(groupClass.dissolveReason) }} ·
            {{ $t('classes.dissolveDispositionLabel') }}: {{ dissolveDispositionLabel(groupClass.dissolveDisposition) }}
          </p>
          <p v-if="groupClass.dissolveRemark" class="whitespace-pre-wrap">{{ groupClass.dissolveRemark }}</p>
        </div>

        <div class="flex flex-wrap gap-2 border-t border-slate-200/80 pt-3">
          <DreamButton
            v-if="isActive"
            variant="compact-pill"
            tone="neutral"
            data-testid="class-detail-edit-btn"
            @click="openEditPage"
          >
            {{ $t('classes.editBtn') }}
          </DreamButton>
          <DreamButton
            variant="compact-pill"
            tone="indigo"
            data-testid="class-detail-calendar-btn"
            @click="openClassWeekCalendar"
          >
            {{ $t('classes.weekCalendarBtn') }}
          </DreamButton>
          <DreamButton
            v-if="isActive"
            variant="compact-pill"
            tone="indigo"
            :disabled="!groupClass.teacherProfileId"
            data-testid="class-detail-schedule-btn"
            @click="openClassAvailability"
          >
            {{ $t('classes.scheduleBtn') }}
          </DreamButton>
          <DreamButton
            v-if="isActive"
            variant="compact-pill"
            tone="amber"
            data-testid="class-detail-purchase-btn"
            @click="openClassPurchase"
          >
            {{ $t('classes.purchaseBtn') }}
          </DreamButton>
        </div>
      </DreamCard>

      <!-- Section B: Roster Management -->
      <section class="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-[15px] font-bold text-slate-900">{{ $t('classes.membersTitle') }}</h3>
          <span class="text-[12px] font-semibold text-slate-600">
            {{ members.length }} / {{ groupClass.maxStudents }}
          </span>
        </div>

        <div
          v-if="membersError"
          class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-700"
        >
          {{ membersError }}
        </div>

        <div v-if="isActive" class="flex items-end gap-2">
          <div class="min-w-0 flex-1">
            <DreamDrawerSelect
              v-model="newStudentId"
              variant="field"
              searchable
              remote-search
              :search-loading="studentSearchLoading"
              :search-hint="studentSearchHint"
              :selected-label-fallback="selectedStudentLabel"
              :placeholder="$t('classes.selectStudentPlaceholder')"
              :search-placeholder="$t('classes.studentSearchPlaceholder')"
              :empty-text="$t('classes.noAvailableStudents')"
              :options="studentSelectOptions"
              @search="handleStudentSearch"
              @change="handleStudentSelectionChange"
            />
          </div>
          <DreamButton
            variant="primary"
            :loading="saving"
            :disabled="!newStudentId.trim()"
            @click="submitBindStudent"
          >
            {{ $t('classes.bindStudentBtn') }}
          </DreamButton>
        </div>

        <div class="space-y-2">
          <div v-if="members.length === 0" class="py-6 text-center text-[12px] font-medium text-slate-500">
            {{ $t('classes.noMembers') }}
          </div>
          <div
            v-for="m in members"
            :key="m.id"
            class="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-[14px]"
          >
            <div class="min-w-0">
              <div class="flex min-w-0 items-center gap-1.5">
                <span class="truncate font-semibold text-slate-900">
                  {{ m.studentNickname || $t('classes.unknownStudent') }}
                </span>
                <span
                  v-if="m.studentStatus === 'UNBOUND'"
                  class="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-bold text-amber-800"
                  :data-testid="`class-member-trial-badge-${m.studentProfileId}`"
                >
                  {{ $t('classes.trialPendingBadge') }}
                </span>
              </div>
              <div
                v-if="m.studentAge !== null && m.studentAge !== undefined"
                class="text-[12px] font-medium text-slate-600"
              >
                {{ formatStudentAge(m.studentAge, t, 'classes.studentAgeLabel') }}
              </div>
            </div>
            <div class="flex shrink-0 items-center gap-1.5">
              <DreamButton
                variant="compact-pill"
                tone="indigo"
                :data-testid="`class-member-schedule-btn-${m.studentProfileId}`"
                @click="openStudentSchedule(m)"
              >
                {{ $t('classes.viewScheduleBtn') }}
              </DreamButton>
              <DreamButton
                v-if="isActive"
                variant="compact-pill"
                tone="rose"
                :disabled="saving"
                @click="promptRemoveStudent(m)"
              >
                {{ $t('classes.removeStudentBtn') }}
              </DreamButton>
            </div>
          </div>
        </div>
      </section>

      <!-- Section C: Learning Progress & Process Note -->
      <section class="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-4">
        <h3 class="text-[15px] font-bold text-slate-900">{{ $t('classes.progressTitle') }}</h3>

        <div
          v-if="progressError"
          class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-700"
        >
          {{ progressError }}
        </div>

        <div
          v-if="isActive"
          class="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5"
        >
          <p class="text-[13px] font-bold text-slate-800">{{ $t('classes.bindCoursewareTitle') }}</p>
          <DreamDrawerSelect
            v-model="bindForm.coursewareId"
            variant="field"
            searchable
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
            class="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[16px] text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
          />
          <div class="flex items-center justify-between text-xs text-slate-500">
            <span>{{ bindForm.processNote.length }} / 3000</span>
            <DreamButton
              variant="primary"
              :loading="saving"
              :disabled="!bindForm.coursewareId"
              @click="submitBindProgress()"
            >
              {{ $t('classes.bindCoursewareTitle') }}
            </DreamButton>
          </div>
        </div>

        <div v-if="progressList.length === 0" class="py-4 text-center text-[12px] font-medium text-slate-500">
          {{ $t('classes.coursewareSummaryEmpty') }}
        </div>

        <div
          v-for="prog in progressList"
          :key="prog.id"
          class="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-[14px] font-semibold text-slate-900">
              {{ coursewareLabel(prog.coursewareId) }}
            </span>
            <span
              v-if="prog.isStale180d"
              class="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700"
            >
              {{ $t('classes.stale180dWarning') }}
            </span>
          </div>
          <DreamDrawerSelect
            v-if="editingNotes[prog.id]"
            v-model="editingNotes[prog.id].currentLevelId"
            variant="field"
            :disabled="!isActive"
            :placeholder="$t('classes.selectLevel')"
            :options="levelSelectOptions(prog.coursewareId)"
          />
          <textarea
            v-if="editingNotes[prog.id]"
            v-model="editingNotes[prog.id].processNote"
            :disabled="!isActive"
            maxlength="3000"
            rows="4"
            :placeholder="$t('classes.processNotePlaceholder')"
            class="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[16px] text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15 disabled:opacity-70"
          />
          <div v-if="editingNotes[prog.id] && isActive" class="flex items-center justify-between text-xs text-slate-500">
            <span>{{ editingNotes[prog.id].processNote.length }} / 3000</span>
            <DreamButton
              variant="primary"
              :loading="saving"
              @click="submitUpdateProgress(prog.id)"
            >
              {{ $t('classes.saveProgressBtn') }}
            </DreamButton>
          </div>
        </div>
      </section>

      <!-- Section D: Status Governance Actions -->
      <section class="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4">
        <h3 class="text-[15px] font-bold text-slate-900">{{ $t('classes.sectionGovernance') }}</h3>
        <div v-if="isActive" class="flex flex-wrap gap-2">
          <DreamButton
            variant="secondary"
            data-testid="class-archive-btn"
            :disabled="saving"
            @click="openArchiveConfirm"
          >
            {{ $t('classes.archiveBtn') }}
          </DreamButton>
          <DreamButton
            variant="danger"
            data-testid="class-dissolve-btn"
            :disabled="saving"
            @click="openDissolveModal"
          >
            {{ $t('classes.dissolveBtn') }}
          </DreamButton>
        </div>
        <p v-else class="text-[13px] font-medium text-slate-600">
          {{ $t('classes.readOnlyClassHint') }}
        </p>
      </section>
    </div>

    <!-- Remove Student Confirmation Modal -->
    <DreamModal
      v-model:visible="showRemoveStudentConfirmModal"
      :title="$t('classes.confirmRemoveStudentTitle')"
      :error-message="removeStudentModalError"
    >
      <p class="text-[14px] leading-relaxed text-slate-700">
        {{ $t('classes.confirmRemoveStudentDesc', { name: removeStudentTarget?.studentNickname || '' }) }}
      </p>
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <DreamButton variant="secondary" :disabled="saving" @click="showRemoveStudentConfirmModal = false">
            {{ $t('common.cancel') }}
          </DreamButton>
          <DreamButton variant="danger" :loading="saving" @click="confirmRemoveStudent">
            {{ $t('classes.confirmRemoveStudentBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- Archive Confirmation Modal -->
    <DreamModal
      v-model:visible="showArchiveConfirmModal"
      :title="$t('classes.confirmArchiveTitle')"
      :error-message="archiveModalError"
    >
      <p class="text-[14px] leading-relaxed text-slate-700">
        {{ $t('classes.confirmArchiveDesc', { name: groupClass?.name || '' }) }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" @click="showArchiveConfirmModal = false">
          {{ $t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          data-testid="class-archive-confirm-btn"
          :loading="saving"
          @click="confirmArchive"
        >
          {{ $t('common.confirm') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Early Dissolve Modal -->
    <DreamModal
      v-model:visible="showDissolveModal"
      :title="groupClass ? `${$t('classes.dissolveTitle')} · ${groupClass.shortName}` : ''"
      :error-message="dissolveModalError"
    >
      <div class="space-y-3 text-sm">
        <DreamDrawerSelect
          v-model="dissolveForm.dissolveReason"
          variant="field"
          :label="$t('classes.dissolveReasonLabel')"
          :options="dissolveReasonOptions"
        />
        <DreamDrawerSelect
          v-model="dissolveForm.dissolveDisposition"
          variant="field"
          :label="$t('classes.dissolveDispositionLabel')"
          :options="dissolveDispositionOptions"
        />
        <div class="space-y-1.5">
          <div class="flex items-center justify-between px-0.5">
            <label class="text-[12px] font-bold text-slate-600">
              {{ $t('classes.dissolveRemarkLabel') }}
              <span class="ml-0.5 text-rose-600">*</span>
            </label>
            <span class="text-[12px] font-medium text-slate-500">
              {{ dissolveForm.dissolveRemark.length }}/200
            </span>
          </div>
          <textarea
            v-model="dissolveForm.dissolveRemark"
            rows="3"
            maxlength="200"
            :placeholder="$t('classes.dissolveRemarkPlaceholder')"
            class="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[16px] text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
          />
        </div>
        <label class="flex cursor-pointer items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 text-[12px] font-medium text-amber-950">
          <input
            v-model="dissolveDisclaimerAccepted"
            type="checkbox"
            class="mt-0.5 h-4 w-4 shrink-0 rounded border-amber-400 text-indigo-600 focus:ring-indigo-500"
          />
          <span>{{ $t('classes.dissolveDisclaimerLabel') }}</span>
        </label>
      </div>

      <template #footer>
        <DreamButton variant="secondary" @click="showDissolveModal = false">
          {{ $t('common.cancel') }}
        </DreamButton>
        <DreamButton variant="danger" :loading="saving" @click="submitDissolve">
          {{ $t('common.confirm') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Privacy Confirmation Modal -->
    <DreamModal
      v-model:visible="showPrivacyModal"
      :title="$t('classes.privacyConfirmTitle')"
      :error-message="sensitiveModalError"
    >
      <div class="space-y-3">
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
      </div>

      <template #footer>
        <DreamButton variant="secondary" @click="showPrivacyModal = false">
          {{ $t('common.cancel') }}
        </DreamButton>
        <DreamButton variant="primary" :loading="saving" @click="confirmPrivacyAndRetry">
          {{ $t('classes.privacyConfirmBtn') }}
        </DreamButton>
      </template>
    </DreamModal>
  </div>
</template>
