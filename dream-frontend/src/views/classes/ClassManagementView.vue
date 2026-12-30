<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon, Switch as TSwitch } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamFormInput,
  DreamModal,
  type DreamFilterOption,
  type DreamSelectOption,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import { formatStudentAge } from '../../utils/studentAge';
import { formatPriceTierIconOnly } from '../../utils/priceTierDisplay';
import {
  buildTeacherFilterOptions,
  compareGroupClasses,
  formatClassCoursewareSummary,
  isTeacherInService,
} from '../../utils/classBoard';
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
  createClass,
  dissolveClass,
  extractPrivacyConfirmWords,
  listClasses,
  listClassStudents,
  listCoursewareLevels,
  listCoursewares,
  listLearningProgress,
  removeClassStudent,
  searchClassStudentCandidates,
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
const router = useRouter();
const authStore = useAuthStore();

const loading = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const successMessage = ref('');

const classes = ref<GroupClassDto[]>([]);
const searchKeyword = ref('');
const statusFilter = ref<'ALL' | GroupClassStatus>('ALL');
const monitorFilter = ref('');
const teacherFilter = ref('');

const statusFilterOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('classes.filterAll') },
  { value: 'ACTIVE', label: t('classes.filterActive') },
  { value: 'ARCHIVED', label: t('classes.filterArchived') },
  { value: 'DISSOLVED_EARLY', label: t('classes.filterDissolved') },
]);

const filteredClasses = computed(() => {
  const kw = searchKeyword.value.trim().toLowerCase();
  return classes.value
    .filter((item) => {
      if (statusFilter.value !== 'ALL' && item.status !== statusFilter.value) {
        return false;
      }
      if (monitorFilter.value && item.monitorProfileId !== monitorFilter.value) {
        return false;
      }
      if (teacherFilter.value && item.teacherProfileId !== teacherFilter.value) {
        return false;
      }
      if (!kw) return true;
      const teacherName = resolveTeacherName(item.teacherProfileId).toLowerCase();
      const monitorName = resolveMonitorName(item.monitorProfileId).toLowerCase();
      return (
        item.name.toLowerCase().includes(kw) ||
        item.shortName.toLowerCase().includes(kw) ||
        teacherName.includes(kw) ||
        monitorName.includes(kw)
      );
    })
    .slice()
    .sort(compareGroupClasses);
});

// Create / Edit Class Modal
const showClassModal = ref(false);
const editingClassId = ref<string | null>(null);
const editingClass = ref<GroupClassDto | null>(null);
const classModalError = ref('');
const classFieldErrors = ref<Record<string, string>>({});
const classForm = ref({
  name: '',
  shortName: '',
  monitorProfileId: '',
  teacherProfileId: '',
  maxStudents: 3,
  feePointsPerLesson: 50,
  autoRenewalPaused: false,
  carryOverSourceClassId: '',
});

const carryOverCount = ref<number | null>(null);
let carryOverPreviewSeq = 0;

const carryOverSourceOptions = computed<DreamSelectOption[]>(() => {
  const monitorId = classForm.value.monitorProfileId;
  if (!monitorId) return [];
  return classes.value
    .filter(
      (c) => c.status === 'DISSOLVED_EARLY' && c.monitorProfileId === monitorId
    )
    .map((c) => ({
      value: c.id,
      label: `${c.name} (${c.shortName})`,
    }));
});

const carryOverSelectHint = computed(() => {
  if (!classForm.value.carryOverSourceClassId) return '';
  const base = t('classes.carryOverHint');
  if (carryOverCount.value && carryOverCount.value > 0) {
    return `${base} · ${t('classes.carryOverCount', { count: carryOverCount.value })}`;
  }
  return base;
});

function resetCarryOverPreview(): void {
  carryOverPreviewSeq += 1;
  carryOverCount.value = null;
}

async function handleCarryOverSourceChange(sourceClassId: string): Promise<void> {
  carryOverPreviewSeq += 1;
  const seq = carryOverPreviewSeq;
  carryOverCount.value = null;
  if (!sourceClassId) return;
  try {
    const progress = await listLearningProgress('CLASS', sourceClassId);
    if (seq !== carryOverPreviewSeq) return;
    carryOverCount.value = progress.length;
  } catch {
    if (seq !== carryOverPreviewSeq) return;
    carryOverCount.value = null;
  }
}

watch(
  () => classForm.value.monitorProfileId,
  (monitorId) => {
    const selectedId = classForm.value.carryOverSourceClassId;
    if (!selectedId) return;
    const selected = classes.value.find((c) => c.id === selectedId);
    if (!selected || selected.monitorProfileId !== monitorId) {
      classForm.value.carryOverSourceClassId = '';
      resetCarryOverPreview();
    }
  }
);

const isMonitorAndFeeLocked = computed(() =>
  Boolean(editingClass.value?.hasEverOrdered)
);
const isCapacityAndTeacherLocked = computed(() =>
  Boolean(editingClass.value?.firstScheduledAt)
);

const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const teacherOptionsSource = ref<Array<TeacherProfileDto | PublicTeacherCardDto>>([]);
const monitorOptionsSource = ref<MonitorProfileDto[]>([]);

const monitorFilterOptions = computed<DreamSelectOption[]>(() => [
  { value: '', label: t('classes.allMonitorsFilter') },
  ...monitorOptionsSource.value.map((m) => ({
    value: m.id,
    label: m.displayName,
    description: m.emailMasked || undefined,
  })),
]);

function isTeacherEligibleForFilter(teacherProfileId: string): boolean {
  const found = teacherOptionsSource.value.find((item) => item.id === teacherProfileId);
  return found ? isTeacherInService(found) : false;
}

const teacherFilterOptions = computed<DreamFilterOption[]>(() =>
  buildTeacherFilterOptions(
    classes.value,
    isAdmin.value ? monitorFilter.value : '',
    resolveTeacherName,
    t('classes.allTeachersFilter'),
    isTeacherEligibleForFilter
  )
);

watch([monitorFilter, teacherFilterOptions], () => {
  const values = teacherFilterOptions.value.map((option) => option.value);
  if (teacherFilter.value && !values.includes(teacherFilter.value)) {
    teacherFilter.value = '';
  }
});

const teacherSelectOptions = computed<DreamSelectOption[]>(() => {
  const unassigned: DreamSelectOption = {
    value: '',
    label: t('classes.unassignedTeacherOption'),
  };
  const items = teacherOptionsSource.value.map((teacher): DreamSelectOption => {
    const isUnavailable = teacher.status !== 'ACTIVE' || Boolean(teacher.resignationDate);
    const tierIcon =
      teacher.priceTierPoints !== null && teacher.priceTierPoints !== undefined
        ? formatPriceTierIconOnly(teacher.priceTierPoints, teacher.priceTierIcon)
        : '';
    const label = tierIcon ? `${teacher.displayName} · ${tierIcon}` : teacher.displayName;
    let description: string | undefined;
    if (teacher.resignationDate) {
      description = t('classes.teacherResigningTag', { date: teacher.resignationDate });
    } else if (teacher.status !== 'ACTIVE') {
      description = t('classes.teacherInactiveTag');
    } else if (teacher.monitorDisplayName) {
      description = teacher.monitorDisplayName;
    }
    return {
      value: teacher.id,
      label,
      description,
      disabled: isUnavailable,
    };
  });
  return [unassigned, ...items];
});

const monitorSelectOptions = computed<DreamSelectOption[]>(() =>
  monitorOptionsSource.value.map((monitor) => ({
    value: monitor.id,
    label: monitor.displayName,
    description: monitor.emailMasked || undefined,
  }))
);

const lockedMonitorDisplayName = computed(() => {
  const fromContext = authStore.dreamContext?.monitorProfile?.displayName;
  const fromList = monitorOptionsSource.value.find(
    (m) => m.id === classForm.value.monitorProfileId
  )?.displayName;
  const name = fromContext || fromList || t('classes.currentMonitorFallback');
  return `${name} (${t('classes.monitorLockedSuffix')})`;
});

function resolveTeacherName(teacherProfileId: string | null): string {
  if (!teacherProfileId) return t('classes.unassignedBadge');
  const found = teacherOptionsSource.value.find((tItem) => tItem.id === teacherProfileId);
  return found?.displayName || t('classes.teacherLabel');
}

function resolveMonitorName(monitorProfileId: string): string {
  if (authStore.dreamContext?.monitorProfile?.id === monitorProfileId) {
    return authStore.dreamContext.monitorProfile.displayName;
  }
  const found = monitorOptionsSource.value.find((m) => m.id === monitorProfileId);
  return found?.displayName || t('classes.currentMonitorFallback');
}

// Roster Drawer
const showMembersDrawer = ref(false);
const activeClass = ref<GroupClassDto | null>(null);
const members = ref<ClassStudentDto[]>([]);
const newStudentId = ref('');
const membersModalError = ref('');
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

function openStudentSchedule(m: ClassStudentDto): void {
  void router.push({
    path: '/calendar',
    query: {
      studentProfileId: m.studentProfileId,
      from: 'students',
    },
  });
}

// Dissolve Modal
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

// Learning Progress & Process Note Drawer
const showProgressDrawer = ref(false);
const progressModalError = ref('');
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
const sensitiveModalError = ref('');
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

async function refreshClassesAfterMutation(): Promise<void> {
  // Card refresh failure must not break the completed mutation flow.
  await loadClasses().catch(() => undefined);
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

function openClassAvailability(item: GroupClassDto): void {
  if (!item.teacherProfileId) return;
  void router.push({
    path: '/scheduling/availability',
    query: {
      classId: item.id,
      focusTeacherId: item.teacherProfileId,
    },
  });
}

function openClassPurchase(item: GroupClassDto): void {
  void router.push({
    path: isAdmin.value ? '/admin/orders' : '/monitor/orders',
    query: {
      create: '1',
      kind: 'GROUP',
      classId: item.id,
    },
  });
}

function classCoursewareSummary(item: GroupClassDto): string {
  return formatClassCoursewareSummary(item, locale.value);
}

function openClassWeekCalendar(item: GroupClassDto): void {
  void router.push({
    path: '/calendar',
    query: {
      classId: item.id,
    },
  });
}

function openCreateModal(): void {
  editingClassId.value = null;
  editingClass.value = null;
  classModalError.value = '';
  classFieldErrors.value = {};
  classForm.value = {
    name: '',
    shortName: '',
    monitorProfileId: authStore.dreamContext?.monitorProfile?.id ?? '',
    teacherProfileId: '',
    maxStudents: 3,
    feePointsPerLesson: 50,
    autoRenewalPaused: false,
    carryOverSourceClassId: '',
  };
  resetCarryOverPreview();
  showClassModal.value = true;
  if (teacherOptionsSource.value.length === 0 || (isAdmin.value && monitorOptionsSource.value.length === 0)) {
    void loadStaffOptions();
  }
}

function openEditModal(item: GroupClassDto): void {
  editingClassId.value = item.id;
  editingClass.value = item;
  classModalError.value = '';
  classFieldErrors.value = {};
  classForm.value = {
    name: item.name,
    shortName: item.shortName,
    monitorProfileId: item.monitorProfileId,
    teacherProfileId: item.teacherProfileId ?? '',
    maxStudents: item.maxStudents,
    feePointsPerLesson: item.feePointsPerLesson,
    autoRenewalPaused: Boolean(item.autoRenewalPaused),
    carryOverSourceClassId: '',
  };
  resetCarryOverPreview();
  showClassModal.value = true;
  if (teacherOptionsSource.value.length === 0 || (isAdmin.value && monitorOptionsSource.value.length === 0)) {
    void loadStaffOptions();
  }
}

function validateClassForm(): boolean {
  const errors: Record<string, string> = {};
  if (!classForm.value.name.trim()) {
    errors.name = t('classes.validationNameRequired');
  }
  const shortTrimmed = classForm.value.shortName.trim();
  if (!shortTrimmed) {
    errors.shortName = t('classes.validationShortNameRequired');
  } else if (shortTrimmed.length < 2 || shortTrimmed.length > 12) {
    errors.shortName = t('classes.validationShortNameLength');
  }
  if (!classForm.value.monitorProfileId.trim()) {
    errors.monitorProfileId = t('classes.validationMonitorRequired');
  }
  const maxVal = Number(classForm.value.maxStudents);
  if (!Number.isInteger(maxVal) || maxVal < 2 || maxVal > 20) {
    errors.maxStudents = t('classes.validationMaxStudentsRange');
  }
  const feeVal = Number(classForm.value.feePointsPerLesson);
  if (!Number.isInteger(feeVal) || feeVal < 1) {
    errors.feePointsPerLesson = t('classes.validationFeePointsMin');
  }

  classFieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    classModalError.value = firstError;
    return false;
  }
  classModalError.value = '';
  return true;
}

async function submitClassForm(): Promise<void> {
  if (!validateClassForm()) return;
  saving.value = true;
  classModalError.value = '';
  classFieldErrors.value = {};
  successMessage.value = '';
  try {
    const teacherProfileId = classForm.value.teacherProfileId.trim() || null;
    if (editingClassId.value) {
      await updateClass(editingClassId.value, {
        name: classForm.value.name.trim(),
        shortName: classForm.value.shortName.trim(),
        ...(isMonitorAndFeeLocked.value
          ? {}
          : {
              monitorProfileId: classForm.value.monitorProfileId.trim(),
              feePointsPerLesson: Number(classForm.value.feePointsPerLesson),
            }),
        ...(isCapacityAndTeacherLocked.value
          ? {}
          : {
              teacherProfileId,
              maxStudents: Number(classForm.value.maxStudents),
            }),
        autoRenewalPaused: classForm.value.autoRenewalPaused,
      });
    } else {
      await createClass({
        name: classForm.value.name.trim(),
        shortName: classForm.value.shortName.trim(),
        monitorProfileId: classForm.value.monitorProfileId.trim(),
        teacherProfileId,
        maxStudents: Number(classForm.value.maxStudents),
        feePointsPerLesson: Number(classForm.value.feePointsPerLesson),
        ...(classForm.value.carryOverSourceClassId
          ? {
              carryOverLearningProgress: {
                sourceClassId: classForm.value.carryOverSourceClassId,
              },
            }
          : {}),
      });
    }
    showClassModal.value = false;
    successMessage.value = t('common.saveSuccess');
    await loadClasses();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      name: t('classes.nameLabel'),
      shortName: t('classes.shortNameLabel'),
      monitorProfileId: t('classes.monitorLabel'),
      teacherProfileId: t('classes.teacherLabel'),
      maxStudents: t('classes.maxStudentsLabel'),
      feePointsPerLesson: t('classes.feePointsLabel'),
      carryOverLearningProgress: t('classes.carryOverSourceLabel'),
      'carryOverLearningProgress.sourceClassId': t('classes.carryOverSourceLabel'),
    });
    const fieldErrors = { ...parsed.fieldErrors };
    if (
      fieldErrors['carryOverLearningProgress.sourceClassId'] &&
      !fieldErrors.carryOverLearningProgress
    ) {
      fieldErrors.carryOverLearningProgress =
        fieldErrors['carryOverLearningProgress.sourceClassId'];
    }
    classFieldErrors.value = fieldErrors;
    classModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

// Archive Confirm Modal
const showArchiveConfirmModal = ref(false);
const archiveTargetClass = ref<GroupClassDto | null>(null);
const archiveModalError = ref('');

function openArchiveConfirm(item: GroupClassDto): void {
  archiveTargetClass.value = item;
  archiveModalError.value = '';
  showArchiveConfirmModal.value = true;
}

async function confirmArchive(): Promise<void> {
  if (!archiveTargetClass.value) return;
  saving.value = true;
  archiveModalError.value = '';
  successMessage.value = '';
  try {
    await archiveClass(archiveTargetClass.value.id);
    showArchiveConfirmModal.value = false;
    archiveTargetClass.value = null;
    successMessage.value = t('common.saveSuccess');
    await loadClasses();
  } catch (err) {
    const parsed = parseApiFormError(err);
    archiveModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

function openDissolveModal(item: GroupClassDto): void {
  activeClass.value = item;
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
  if (!activeClass.value) return;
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
  try {
    await dissolveClass(activeClass.value.id, {
      ...dissolveForm.value,
      dissolveRemark: dissolveForm.value.dissolveRemark.trim(),
    });
    showDissolveModal.value = false;
    successMessage.value = t('common.saveSuccess');
    await loadClasses();
  } catch (err) {
    const parsed = parseApiFormError(err);
    dissolveModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

watch(showMembersDrawer, (visible) => {
  if (!visible) {
    newStudentId.value = '';
    resetStudentSearch();
  }
});

async function openMembersDrawer(item: GroupClassDto): Promise<void> {
  activeClass.value = item;
  newStudentId.value = '';
  membersModalError.value = '';
  resetStudentSearch();
  showMembersDrawer.value = true;
  try {
    members.value = await listClassStudents(item.id, 'ACTIVE');
  } catch (err) {
    const parsed = parseApiFormError(err);
    membersModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  }
}

async function submitBindStudent(): Promise<void> {
  if (!activeClass.value || !newStudentId.value.trim()) return;
  saving.value = true;
  membersModalError.value = '';
  try {
    await bindClassStudent(activeClass.value.id, newStudentId.value.trim());
    newStudentId.value = '';
    resetStudentSearch();
    members.value = await listClassStudents(activeClass.value.id, 'ACTIVE');
    await refreshClassesAfterMutation();
  } catch (err) {
    const parsed = parseApiFormError(err);
    membersModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

const showRemoveStudentConfirmModal = ref(false);
const removeStudentTarget = ref<ClassStudentDto | null>(null);
const removeStudentModalError = ref('');

function promptRemoveStudent(member: ClassStudentDto): void {
  removeStudentTarget.value = member;
  removeStudentModalError.value = '';
  showRemoveStudentConfirmModal.value = true;
}

async function confirmRemoveStudent(): Promise<void> {
  if (!activeClass.value || !removeStudentTarget.value) return;
  saving.value = true;
  removeStudentModalError.value = '';
  membersModalError.value = '';
  try {
    await removeClassStudent(activeClass.value.id, removeStudentTarget.value.studentProfileId);
    members.value = await listClassStudents(activeClass.value.id, 'ACTIVE');
    showRemoveStudentConfirmModal.value = false;
    removeStudentTarget.value = null;
    await refreshClassesAfterMutation();
  } catch (err) {
    const parsed = parseApiFormError(err);
    removeStudentModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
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
  progressModalError.value = '';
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
    const parsed = parseApiFormError(err);
    progressModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  }
}

async function submitBindProgress(confirmWords?: string[]): Promise<void> {
  if (!activeClass.value || !bindForm.value.coursewareId) return;
  saving.value = true;
  progressModalError.value = '';
  sensitiveModalError.value = '';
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
    await refreshClassesAfterMutation();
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
        progressModalError.value = msg;
      }
    }
  } finally {
    saving.value = false;
  }
}

async function submitUpdateProgress(progressId: string, confirmWords?: string[]): Promise<void> {
  const draft = editingNotes.value[progressId];
  if (!draft || !activeClass.value) return;
  saving.value = true;
  progressModalError.value = '';
  sensitiveModalError.value = '';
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
    await refreshClassesAfterMutation();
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
        progressModalError.value = msg;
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

function coursewareLabel(coursewareId: string): string {
  const found = coursewares.value.find((c) => c.id === coursewareId);
  if (!found) return t('classes.unknownCourseware');
  return locale.value === 'en-US' ? found.nameEn : found.nameZh;
}

onMounted(() => {
  void loadClasses();
  void loadStaffOptions();
});

onBeforeUnmount(() => {
  clearStudentSearchTimer();
});
</script>

<template>
  <div class="min-h-full bg-white">
    <div class="mx-auto max-w-4xl space-y-4 px-4 py-4">
      <!-- Header directly on bg-white -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0">
          <h1 class="text-[18px] font-bold tracking-tight text-slate-900">
            {{ $t('classes.pageTitle') }}
          </h1>
          <p class="mt-0.5 text-[12px] font-medium text-slate-600">
            {{ $t('classes.pageSubtitle') }}
          </p>
        </div>
        <DreamButton variant="primary" @click="openCreateModal">
          {{ $t('classes.createBtn') }}
        </DreamButton>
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

      <!-- Search + Filter Pills + Admin Owner Drawer Filter -->
      <div class="space-y-2.5">
        <DreamFormInput
          v-model="searchKeyword"
          clearable
          :placeholder="$t('classes.searchPlaceholder')"
        >
          <template #prefix>
            <t-icon name="search" size="16px" class="text-slate-500" />
          </template>
        </DreamFormInput>

        <div class="flex flex-wrap items-center justify-between gap-2">
          <DreamFilterPills v-model="statusFilter" :options="statusFilterOptions" />

          <div v-if="isAdmin" class="flex flex-wrap items-center gap-1.5">
            <DreamDrawerSelect
              v-if="monitorOptionsSource.length > 0"
              v-model="monitorFilter"
              variant="pill"
              searchable
              allow-reset
              :placeholder="$t('classes.allMonitorsFilter')"
              :options="monitorFilterOptions"
            />
          </div>
        </div>

        <DreamFilterPills v-model="teacherFilter" :options="teacherFilterOptions" />
      </div>

      <div
        v-if="loading"
        class="rounded-2xl border border-slate-200 bg-slate-50/70 p-8 text-center text-[13px] font-medium text-slate-600"
      >
        {{ $t('common.loading') }}
      </div>

      <div
        v-else-if="filteredClasses.length === 0"
        class="rounded-2xl border border-dashed border-slate-300 bg-slate-50/60 p-8 text-center text-[13px] font-medium text-slate-600"
      >
        {{ $t('classes.empty') }}
      </div>

      <div v-else class="grid gap-3 md:grid-cols-2">
        <DreamCard
          v-for="item in filteredClasses"
          :key="item.id"
          :variant="item.status === 'ACTIVE' ? 'neutral' : 'archived'"
          class="flex flex-col justify-between"
        >
          <div class="space-y-2">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="rounded-md bg-white px-2 py-0.5 text-[12px] font-bold text-slate-700 border border-slate-200">
                    {{ item.shortName }}
                  </span>
                  <h2 class="truncate text-[16px] font-bold text-slate-900">{{ item.name }}</h2>
                </div>
                <p class="mt-1.5 text-[12px] font-medium text-slate-600">
                  {{ $t('classes.monitorPrefix') }}: {{ resolveMonitorName(item.monitorProfileId) }}
                  ·
                  {{ $t('classes.teacherPrefix') }}: {{ resolveTeacherName(item.teacherProfileId) }}
                </p>
                <p class="mt-0.5 text-[12px] font-semibold text-slate-700">
                  {{ $t('classes.maxStudentsLabel') }}: {{ item.maxStudents }} ·
                  {{ $t('classes.feePointsLabel') }}: {{ item.feePointsPerLesson }} {{ $t('classes.pointsUnit') }}
                </p>
                <p
                  class="mt-0.5 text-[12px] font-medium text-slate-600"
                  :data-testid="`class-enrolled-count-${item.id}`"
                >
                  {{ $t('classes.enrolledCountLabel', { current: item.activeStudentCount ?? 0, max: item.maxStudents }) }}
                </p>
                <p
                  class="mt-0.5 truncate text-[12px] font-medium text-slate-500"
                  :data-testid="`class-courseware-summary-${item.id}`"
                >
                  {{ classCoursewareSummary(item) || $t('classes.coursewareSummaryEmpty') }}
                </p>
              </div>
              <span
                class="shrink-0 rounded-full border px-2.5 py-0.5 text-[12px] font-bold"
                :class="statusBadgeClass(item.status)"
              >
                {{ statusLabel(item.status) }}
              </span>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <span
                v-if="!item.teacherProfileId"
                class="inline-block rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-[12px] font-bold text-amber-900"
              >
                {{ $t('classes.unassignedBadge') }}
              </span>
              <span
                v-if="item.autoRenewalPaused"
                class="inline-block rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-[12px] font-semibold text-slate-700"
              >
                {{ $t('classes.autoRenewalPausedLabel') }}
              </span>
            </div>
          </div>

          <p
            v-if="item.status === 'ACTIVE' && !item.teacherProfileId"
            class="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[12px] font-medium text-amber-900"
            :data-testid="`class-unassigned-hint-${item.id}`"
          >
            {{ $t('classes.unassignedScheduleHint') }}
          </p>

          <div class="mt-4 flex flex-wrap gap-1.5 border-t border-slate-200/80 pt-3">
            <DreamButton
              variant="compact-pill"
              tone="indigo"
              :data-testid="`class-week-calendar-btn-${item.id}`"
              @click="openClassWeekCalendar(item)"
            >
              {{ $t('classes.weekCalendarBtn') }}
            </DreamButton>
            <DreamButton
              v-if="item.status === 'ACTIVE'"
              variant="compact-pill"
              tone="indigo"
              :disabled="!item.teacherProfileId"
              :data-testid="`class-availability-btn-${item.id}`"
              @click="openClassAvailability(item)"
            >
              {{ $t('classes.scheduleBtn') }}
            </DreamButton>
            <DreamButton
              v-if="item.status === 'ACTIVE'"
              variant="compact-pill"
              tone="amber"
              :data-testid="`class-purchase-btn-${item.id}`"
              @click="openClassPurchase(item)"
            >
              {{ $t('classes.purchaseBtn') }}
            </DreamButton>
            <DreamButton variant="compact-pill" tone="neutral" @click="openMembersDrawer(item)">
              {{ $t('classes.membersBtn') }}
            </DreamButton>
            <DreamButton variant="compact-pill" tone="indigo" @click="openProgressDrawer(item)">
              {{ $t('classes.progressBtn') }}
            </DreamButton>
            <DreamButton
              v-if="item.status === 'ACTIVE'"
              variant="compact-pill"
              tone="neutral"
              @click="openEditModal(item)"
            >
              {{ $t('classes.editBtn') }}
            </DreamButton>
            <DreamButton
              v-if="item.status === 'ACTIVE'"
              variant="compact-pill"
              tone="amber"
              data-testid="class-archive-btn"
              @click="openArchiveConfirm(item)"
            >
              {{ $t('classes.archiveBtn') }}
            </DreamButton>
            <DreamButton
              v-if="item.status === 'ACTIVE'"
              variant="compact-pill"
              tone="rose"
              @click="openDissolveModal(item)"
            >
              {{ $t('classes.dissolveBtn') }}
            </DreamButton>
          </div>
        </DreamCard>
      </div>
    </div>

    <!-- Create / Edit Class Bottom Sheet -->
    <DreamBottomSheet
      v-model:visible="showClassModal"
      body-tone="muted"
      :title="editingClassId ? $t('classes.editBtn') : $t('classes.createBtn')"
      :error-message="classModalError"
    >
      <div class="space-y-4">
        <!-- Section 1: Basic Info -->
        <section class="rounded-2xl border border-slate-200/80 bg-white p-4">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">1</span>
            <h2 class="text-[14px] font-bold text-slate-900">{{ $t('classes.sectionBasicInfo') }}</h2>
          </div>
          <div class="mt-3 space-y-3.5">
            <DreamFormInput
              v-model="classForm.name"
              required
              :maxlength="64"
              :label="$t('classes.nameLabel')"
              :placeholder="$t('classes.namePlaceholder')"
              :error="classFieldErrors.name"
            />
            <DreamFormInput
              v-model="classForm.shortName"
              required
              :maxlength="12"
              :label="$t('classes.shortNameLabel')"
              :placeholder="$t('classes.shortNamePlaceholder')"
              :error="classFieldErrors.shortName"
            />
            <DreamDrawerSelect
              v-model="classForm.teacherProfileId"
              variant="field"
              searchable
              allow-reset
              :disabled="isCapacityAndTeacherLocked"
              :label="$t('classes.teacherLabel')"
              :placeholder="$t('classes.unassignedTeacherOption')"
              :hint="isCapacityAndTeacherLocked ? $t('classes.lockedAfterScheduleHint') : ''"
              :options="teacherSelectOptions"
              :error="classFieldErrors.teacherProfileId"
            />
            <DreamDrawerSelect
              v-if="isAdmin"
              v-model="classForm.monitorProfileId"
              variant="field"
              searchable
              required
              :disabled="isMonitorAndFeeLocked"
              :label="$t('classes.monitorLabel')"
              :placeholder="$t('classes.selectMonitor')"
              :hint="isMonitorAndFeeLocked ? $t('classes.lockedAfterOrderHint') : ''"
              :options="monitorSelectOptions"
              :error="classFieldErrors.monitorProfileId"
            />
            <div v-else class="space-y-1.5">
              <label class="block px-0.5 text-[12px] font-bold text-slate-600">
                <span>{{ $t('classes.monitorLabel') }}</span>
                <span class="ml-0.5 text-rose-600">*</span>
              </label>
              <div class="flex h-11 min-h-[44px] items-center justify-between rounded-xl border border-slate-200 bg-slate-100 px-3.5 text-[14px] font-medium text-slate-600">
                <span class="truncate">{{ lockedMonitorDisplayName }}</span>
                <t-icon name="lock-on" size="16px" class="shrink-0 text-slate-500" />
              </div>
              <p v-if="classFieldErrors.monitorProfileId" class="px-0.5 text-[12px] font-medium text-rose-600">
                {{ classFieldErrors.monitorProfileId }}
              </p>
            </div>
            <DreamDrawerSelect
              v-if="!editingClassId"
              v-model="classForm.carryOverSourceClassId"
              variant="field"
              searchable
              allow-reset
              :label="$t('classes.carryOverSourceLabel')"
              :placeholder="$t('classes.carryOverSourcePlaceholder')"
              :hint="carryOverSelectHint"
              :options="carryOverSourceOptions"
              :error="
                classFieldErrors.carryOverLearningProgress ||
                classFieldErrors['carryOverLearningProgress.sourceClassId']
              "
              @change="handleCarryOverSourceChange"
            />
          </div>
        </section>

        <!-- Section 2: Class Capacity -->
        <section class="rounded-2xl border border-slate-200/80 bg-white p-4">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">2</span>
              <h2 class="text-[14px] font-bold text-slate-900">{{ $t('classes.sectionCapacity') }}</h2>
            </div>
            <span class="text-[12px] font-medium text-slate-500">2~20</span>
          </div>
          <div class="mt-3">
            <DreamFormInput
              v-model="classForm.maxStudents"
              type="number"
              inputmode="numeric"
              required
              :disabled="isCapacityAndTeacherLocked"
              :label="$t('classes.maxStudentsLabel')"
              :hint="isCapacityAndTeacherLocked ? $t('classes.lockedAfterScheduleHint') : $t('classes.maxStudentsHint')"
              :error="classFieldErrors.maxStudents"
            />
          </div>
        </section>

        <!-- Section 3: Finance -->
        <section class="rounded-2xl border border-slate-200/80 bg-white p-4">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">3</span>
            <h2 class="text-[14px] font-bold text-slate-900">{{ $t('classes.sectionFinance') }}</h2>
          </div>
          <div class="mt-3 space-y-3.5">
            <DreamFormInput
              v-model="classForm.feePointsPerLesson"
              type="number"
              inputmode="numeric"
              required
              :disabled="isMonitorAndFeeLocked"
              :label="$t('classes.feePointsLabel')"
              :hint="isMonitorAndFeeLocked ? $t('classes.lockedAfterOrderHint') : $t('classes.feePointsHint')"
              :error="classFieldErrors.feePointsPerLesson"
            />
            <div
              v-if="editingClassId"
              class="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5"
            >
              <div class="min-w-0">
                <p class="text-[14px] font-semibold text-slate-900">
                  {{ $t('classes.autoRenewalPausedLabel') }}
                </p>
                <p class="text-[12px] text-slate-600">
                  {{ $t('classes.autoRenewalPausedHint') }}
                </p>
              </div>
              <t-switch v-model="classForm.autoRenewalPaused" />
            </div>
          </div>
        </section>
      </div>

      <template #footer>
        <div class="flex gap-2.5">
          <DreamButton variant="secondary" class="flex-1" @click="showClassModal = false">
            {{ $t('common.cancel') }}
          </DreamButton>
          <DreamButton variant="primary" class="flex-[2]" :loading="saving" @click="submitClassForm">
            {{ editingClassId ? $t('common.save') : $t('classes.createSubmitBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Roster Bottom Sheet -->
    <DreamBottomSheet
      v-model:visible="showMembersDrawer"
      :title="activeClass ? `${$t('classes.membersTitle')} · ${activeClass.shortName}` : ''"
      :error-message="membersModalError"
    >
      <div class="space-y-4">
        <div class="flex items-end gap-2">
          <div class="flex-1 min-w-0">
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
          <div v-if="members.length === 0" class="py-8 text-center text-[12px] font-medium text-slate-500">
            {{ $t('classes.noMembers') }}
          </div>
          <div
            v-for="m in members"
            :key="m.id"
            class="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-[14px]"
          >
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 min-w-0">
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
      </div>
    </DreamBottomSheet>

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
        {{ $t('classes.confirmArchiveDesc', { name: archiveTargetClass?.name || '' }) }}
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
      :title="activeClass ? `${$t('classes.dissolveTitle')} · ${activeClass.shortName}` : ''"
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
        <label class="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 text-[12px] font-medium text-amber-950 cursor-pointer">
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

    <!-- Learning Progress & Process Note Bottom Sheet -->
    <DreamBottomSheet
      v-model:visible="showProgressDrawer"
      body-tone="muted"
      :title="activeClass ? `${$t('classes.progressTitle')} · ${activeClass.shortName}` : ''"
      :error-message="progressModalError"
    >
      <div class="space-y-4">
        <div class="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4">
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
            class="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[16px] text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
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

        <div
          v-for="prog in progressList"
          :key="prog.id"
          class="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4"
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
            class="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[16px] text-slate-900 outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
          />
          <div v-if="editingNotes[prog.id]" class="flex items-center justify-between text-xs text-slate-500">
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
      </div>
    </DreamBottomSheet>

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
