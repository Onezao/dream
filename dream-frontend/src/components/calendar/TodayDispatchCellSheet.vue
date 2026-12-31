<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<!-- dream-ui-allow: group-class-teal -->
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import {
  DreamBottomSheet,
  DreamButton,
  DreamDrawerSelect,
  DreamFormInput,
  DreamModal,
  type DreamSelectOption,
} from '../ui';
import type { TodayDispatchCellDto } from '../../api/calendar';
import {
  changeStudent,
  getStudentRecentChangeStats,
  markAttendanceException,
  moveSameTeacher,
  submitOneOnOneLeave,
  submitTeacherLeave,
  type AttendanceExceptionAction,
  type StudentRecentChangeStatsResponse,
  type Under3hDisposition,
} from '../../api/attendance';
import {
  executeOneStepSubstitution,
  getSubstitutionCandidates,
  pauseGroupTimeslots,
  revokeSubstitutionTicket,
  type CandidateTeacherRankedItem,
  type UnavailableCandidateTeacherItem,
} from '../../api/substitution';
import { searchSchedulingStudentCandidates, unscheduleTimeslot } from '../../api/scheduling';
import { executeAnomalyRefund, type AnomalyResponsibility } from '../../api/finance';
import { parseApiFormError } from '../../utils/apiError';
import { extractPostStartConfirmDetails } from '../../utils/slotExpiry';
import PostStartConfirmModal from './PostStartConfirmModal.vue';
import ConsecutiveLessonsBar, { type ConsecutiveLessonItem } from './ConsecutiveLessonsBar.vue';
import {
  addMinutesToHm,
  getWeekdayLabel,
  hasLessonStarted,
} from '../../utils/todayDispatch';

type ActivePanel =
  | 'NONE'
  | 'MOVE'
  | 'ONE_STEP_SUB'
  | 'LEAVE_1V1'
  | 'TEACHER_LEAVE'
  | 'ATTENDANCE'
  | 'CHANGE_STUDENT'
  | 'REVOKE_SUB'
  | 'ANOMALY_REFUND';

const props = defineProps<{
  visible: boolean;
  cell: TodayDispatchCellDto | null;
  consecutiveCells: TodayDispatchCellDto[];
  sameDayFreeSlots: string[];
  viewMode: 'TEACHER' | 'STUDENT_CLASS';
  dayOffset: number;
  serverNowMs: number;
  isAdmin: boolean;
  myMonitorProfileId: string | null;
  isCompareActive: boolean;
  preselectedSubTeacherId?: string | null;
  studentOptions: DreamSelectOption[];
}>();

const emit = defineEmits<{
  'update:visible': [value: boolean];
  'update:selectedTimeslotIds': [ids: string[]];
  done: [];
  toggleCompare: [
    payload: {
      teacherId: string;
      startSlot: string;
      consecutiveSlots: string[];
      isGroup: boolean;
      timeslotIds: string[];
    },
  ];
  startGridMove: [
    payload: {
      teacherId: string;
      timeslotIds: string[];
      isGroup: boolean;
      count: number;
    },
  ];
}>();

const router = useRouter();
const { t, locale } = useI18n();

const modalError = ref('');
const submitting = ref(false);
const postStartVisible = ref(false);
const postStartMinutes = ref(0);
const postStartLoading = ref(false);
const postStartError = ref('');
let pendingPostStartRetry: (() => Promise<void>) | null = null;

function handlePotentialPostStartError(
  err: unknown,
  retry: () => Promise<void>,
  alreadyConfirmed: boolean
): void {
  if (!alreadyConfirmed) {
    const details = extractPostStartConfirmDetails(err);
    if (details) {
      postStartMinutes.value = details.minutesSinceStart;
      postStartError.value = '';
      pendingPostStartRetry = retry;
      postStartVisible.value = true;
      return;
    }
  }
  const summary = parseApiFormError(err).summary;
  if (alreadyConfirmed) {
    postStartError.value = summary;
  } else {
    modalError.value = summary;
  }
}

async function handlePostStartConfirm(): Promise<void> {
  if (!pendingPostStartRetry) return;
  postStartLoading.value = true;
  postStartError.value = '';
  try {
    await pendingPostStartRetry();
    if (!postStartError.value) {
      postStartVisible.value = false;
      pendingPostStartRetry = null;
    }
  } finally {
    postStartLoading.value = false;
  }
}

function handlePostStartCancel(): void {
  pendingPostStartRetry = null;
  postStartError.value = '';
}
const activePanel = ref<ActivePanel>('NONE');
const selectedTimeslotIds = ref<string[]>([]);

// Shared / panel drafts
const reasonDraft = ref('');
const under3hDisposition = ref<Under3hDisposition>('LENIENT_RETURN');
const subMode = ref<'ASSIGN' | 'LEAVE_ONLY' | 'PAUSE'>('ASSIGN');
const subAttribution = ref<'TEACHER_REASON' | 'ADMIN_ADJUST'>('TEACHER_REASON');
const candidateKeyword = ref('');
const candidates = ref<CandidateTeacherRankedItem[]>([]);
const unavailableCandidates = ref<UnavailableCandidateTeacherItem[]>([]);
const loadingCandidates = ref(false);
const selectedSubTeacherId = ref('');
const highTierConfirmVisible = ref(false);
const studentChangeStats = ref<StudentRecentChangeStatsResponse | null>(null);
let studentStatsRequestToken = 0;

// Change student
const targetStudentId = ref('');
const studentSearchQuery = ref('');
const remoteStudentOptions = ref<DreamSelectOption[]>([]);
const studentSearchLoading = ref(false);
const isCrossFamily = ref(false);
const crossFamilyNote = ref('');

// Anomaly refund
const anomalyResponsibility = ref<AnomalyResponsibility>('TEACHER');

const isYesterday = computed(() => props.dayOffset === -1);
const isGroup = computed(() => props.cell?.slotKind === 'GROUP');
const isHold = computed(
  () =>
    props.cell?.color === 'RENEWAL_HOLD' ||
    props.cell?.color === 'PRE_SCHEDULE_FIXED_HOLD' ||
    props.cell?.color === 'PRE_SCHEDULE_TEMP_HOLD'
);
const isPendingSub = computed(
  () =>
    props.cell?.color === 'RED_LEAVE_PENDING' ||
    props.cell?.leaveState === 'PENDING_REASSIGN'
);
const isSubbed = computed(
  () =>
    props.cell?.color === 'BLUE_SUBBED' ||
    props.cell?.color === 'PURPLE_SUB_COVER'
);

const isOwnOwner = computed(() => {
  if (props.isAdmin) return true;
  if (!props.myMonitorProfileId || !props.cell?.monitorProfileId) return false;
  return props.cell.monitorProfileId === props.myMonitorProfileId;
});

const isCrossOther = computed(() => !props.isAdmin && !isOwnOwner.value);
const isCrossRescue = computed(
  () => isCrossOther.value && Boolean(props.cell?.isCrossGroupRescue) && !isYesterday.value
);
const isCrossReadonly = computed(() => isCrossOther.value && !isCrossRescue.value);

const canNavigateStudentQuickLinks = computed(
  () =>
    !isGroup.value &&
    Boolean(props.cell?.studentProfileId) &&
    (props.isAdmin || (isOwnOwner.value && !isCrossReadonly.value))
);

const showSummaryScheduleQuickLink = computed(
  () =>
    canNavigateStudentQuickLinks.value &&
    !(
      props.viewMode === 'STUDENT_CLASS' &&
      props.cell?.studentProfileId &&
      router.currentRoute.value.query.studentProfileId === props.cell.studentProfileId
    )
);

const started = computed(() => {
  if (!props.cell) return false;
  if (isYesterday.value) return true;
  return hasLessonStarted(props.cell.lessonDate, props.cell.slotStartAt, props.serverNowMs);
});

const selectableCells = computed<TodayDispatchCellDto[]>(() => {
  if (props.consecutiveCells.length === 0) return props.cell ? [props.cell] : [];
  if (isCrossRescue.value) {
    return props.consecutiveCells.filter(
      (c) => c.isNearUnder3h || c.timeslotId === props.cell?.timeslotId
    );
  }
  return props.consecutiveCells;
});

const selectedCells = computed<TodayDispatchCellDto[]>(() => {
  const idSet = new Set(selectedTimeslotIds.value);
  const matched = selectableCells.value.filter(
    (c) => c.timeslotId && idSet.has(c.timeslotId)
  );
  if (matched.length > 0) return matched;
  return props.cell?.timeslotId ? [props.cell] : [];
});

const effectiveTimeslotIds = computed<string[]>(() =>
  selectedCells.value.map((c) => c.timeslotId).filter((id): id is string => Boolean(id))
);

const consecutiveBarItems = computed<ConsecutiveLessonItem[]>(() =>
  selectableCells.value
    .filter((c): c is TodayDispatchCellDto & { timeslotId: string } => Boolean(c.timeslotId))
    .map((c) => ({
      id: c.timeslotId,
      startHm: c.slotStartAt,
      endHm: c.slotEndAt,
      statusLabel: c.isNearUnder3h
        ? '⚡ <3h'
        : c.leaveState === 'PENDING_REASSIGN'
          ? t('dispatch.cellPendingSub')
          : t(`dispatch.statuses.${c.status || 'SCHEDULED'}`),
    }))
);

function handleConsecutiveSelectionUpdate(ids: string[]): void {
  if (ids.length > 0) {
    selectedTimeslotIds.value = ids;
  }
}

const activePanelSupportsMultiSlot = computed(() =>
  ['LEAVE_1V1', 'ONE_STEP_SUB', 'REVOKE_SUB', 'TEACHER_LEAVE', 'MOVE'].includes(
    activePanel.value
  )
);

const activePanelTitle = computed(() => {
  switch (activePanel.value) {
    case 'MOVE':
      return isGroup.value
        ? t('dispatch.sheet.sameDayGroupMoveTitle')
        : t('m3b.drawer.sameTeacherMove');
    case 'LEAVE_1V1':
      return t('dispatch.sheet.btnProxyStudentLeave', {
        name: props.cell?.studentNickname || t('dispatch.studentFallback'),
      });
    case 'ONE_STEP_SUB':
      return isGroup.value
        ? t('dispatch.sheet.btnGroupSubPause')
        : t('dispatch.sheet.btnSubAndLeave');
    case 'REVOKE_SUB':
      return t('dispatch.sheet.btnRevokeSub');
    case 'CHANGE_STUDENT':
      return t('dispatch.sheet.btnChangeStudent');
    case 'TEACHER_LEAVE':
      return t('dispatch.sheet.btnProxyTeacherLeave');
    case 'ATTENDANCE':
      return t('dispatch.sheet.btnAttendance');
    case 'ANOMALY_REFUND':
      return t('dispatch.sheet.btnAnomalyRefund');
    default:
      return '';
  }
});

const hasStreamlinedSecondaryActions = computed(() => {
  const c = props.cell;
  if (!c) return false;
  if (c.status === 'SCHEDULED') {
    const hasChangeStudent = !isGroup.value && !isCrossRescue.value;
    const hasTeacherLeave = !isPendingSub.value && !isSubbed.value;
    const hasAttendance = started.value;
    return hasChangeStudent || hasTeacherLeave || hasAttendance;
  }
  return started.value && Boolean(c.canAnomalyRefund);
});

const hasUnder24hSelected = computed(() =>
  selectedCells.value.some((c) => {
    const startMs = Date.parse(`${c.lessonDate}T${c.slotStartAt}:00+08:00`);
    if (Number.isNaN(startMs)) return true;
    return startMs - props.serverNowMs < 24 * 3600_000;
  })
);

const hasUnder3hSelected = computed(() =>
  selectedCells.value.some((c) => {
    if (c.isNearUnder3h) return true;
    const startMs = Date.parse(`${c.lessonDate}T${c.slotStartAt}:00+08:00`);
    if (Number.isNaN(startMs)) return true;
    return startMs - props.serverNowMs < 3 * 3600_000;
  })
);

const selectedCandidate = computed(
  () => candidates.value.find((c) => c.teacherId === selectedSubTeacherId.value) ?? null
);

const activeStudentOptions = computed<DreamSelectOption[]>(() => {
  if (studentSearchQuery.value.trim().length >= 3) {
    return remoteStudentOptions.value;
  }
  return props.studentOptions;
});

const studentSearchHint = computed(() => {
  const len = studentSearchQuery.value.trim().length;
  if (len > 0 && len < 3) return t('orders.studentSearchMinLength');
  return '';
});

function teacherDisplayName(full?: string | null): string {
  return full ? full.trim() : '';
}

const sheetTitle = computed(() => {
  if (!props.cell) return '';
  if (isHold.value) return t('dispatch.sheet.holdTitle');
  if (isYesterday.value) return t('dispatch.sheet.yesterdayTitle');
  if (isPendingSub.value) return t('dispatch.sheet.pendingTitle');
  if (isGroup.value) return t('dispatch.sheet.groupTitle');
  if (props.cell.isNearUnder3h) return t('dispatch.sheet.nearTitle');
  return t('dispatch.sheet.lessonTitle');
});

const sheetSubtitle = computed(() => {
  if (!props.cell) return '';
  const wd = getWeekdayLabel(props.cell.lessonDate, locale.value);
  const slash = `${Number(props.cell.lessonDate.slice(5, 7))}/${props.cell.lessonDate.slice(8, 10)}`;
  return `${wd} ${slash} ${props.cell.slotStartAt}-${props.cell.slotEndAt}`;
});

const alertBannerText = computed(() => {
  const c = props.cell;
  if (!c) return '';
  const target = isGroup.value
    ? `${t('dispatch.cellGroupBadge')} ${c.classShortName || ''}`.trim()
    : c.studentNickname || t('dispatch.studentFallback');
  if (c.attendanceMark) {
    return t('dispatch.sheet.alertAttendance', {
      mark: t(`dispatch.attendanceMarks.${c.attendanceMark}`),
      target,
    });
  }
  if (isSubbed.value) {
    return t('dispatch.sheet.alertSubbed', {
      teacher: teacherDisplayName(c.currentTeacherName) || t('dispatch.teacherFallback'),
      target,
    });
  }
  if (isPendingSub.value) {
    return t('dispatch.sheet.alertPending');
  }
  if (c.isNearUnder3h) {
    return t('dispatch.sheet.alertNear');
  }
  if (isGroup.value) {
    if (c.isCrossGroupMasked) {
      return t('dispatch.sheet.contextGroupMasked', {
        code: c.classShortName || t('dispatch.groupFallback'),
      });
    }
    return t('dispatch.sheet.contextGroupFull', {
      name: c.className || c.classShortName || t('dispatch.groupFallback'),
      teacher: teacherDisplayName(c.originalTeacherName) || t('dispatch.teacherFallback'),
    });
  }
  return t('dispatch.sheet.contextOneOnOne', {
    student: c.studentNickname || t('dispatch.studentFallback'),
    teacher: teacherDisplayName(c.originalTeacherName) || t('dispatch.teacherFallback'),
  });
});

const contextDetailLine = computed(() => {
  const c = props.cell;
  if (!c) return '';
  if (isGroup.value) {
    if (c.isCrossGroupMasked) {
      return t('dispatch.sheet.contextGroupMasked', {
        code: c.classShortName || t('dispatch.groupFallback'),
      });
    }
    const base = t('dispatch.sheet.contextGroupFull', {
      name: c.className || c.classShortName || t('dispatch.groupFallback'),
      teacher: teacherDisplayName(c.originalTeacherName) || t('dispatch.teacherFallback'),
    });
    return c.monitorDisplayName
      ? `${base} · ${t('dispatch.monitorLabel', { name: c.monitorDisplayName })}`
      : base;
  }
  const base = t('dispatch.sheet.contextOneOnOne', {
    student: c.studentNickname || t('dispatch.studentFallback'),
    teacher: teacherDisplayName(c.originalTeacherName) || t('dispatch.teacherFallback'),
  });
  return c.monitorDisplayName
    ? `${base} · ${t('dispatch.monitorLabel', { name: c.monitorDisplayName })}`
    : base;
});

async function loadSubCandidates(): Promise<void> {
  if (effectiveTimeslotIds.value.length === 0) return;
  loadingCandidates.value = true;
  modalError.value = '';
  try {
    const res = await getSubstitutionCandidates({
      timeslotIds: effectiveTimeslotIds.value,
      keyword: candidateKeyword.value.trim() || undefined,
    });
    candidates.value = res.candidates;
    unavailableCandidates.value = res.unavailableCandidates ?? [];
  } catch (err: unknown) {
    modalError.value = parseApiFormError(err).summary;
  } finally {
    loadingCandidates.value = false;
  }
}

async function loadStudentChangeStats(studentProfileId: string): Promise<void> {
  const token = (studentStatsRequestToken += 1);
  try {
    const res = await getStudentRecentChangeStats(studentProfileId);
    if (token !== studentStatsRequestToken) return;
    studentChangeStats.value = res;
  } catch {
    if (token !== studentStatsRequestToken) return;
    studentChangeStats.value = null;
  }
}

watch(
  () => [
    props.visible,
    props.cell?.timeslotId,
    props.cell?.slotStartAt,
    props.preselectedSubTeacherId,
  ],
  () => {
    modalError.value = '';
    reasonDraft.value = '';
    under3hDisposition.value = 'LENIENT_RETURN';
    subMode.value = 'ASSIGN';
    subAttribution.value = 'TEACHER_REASON';
    candidateKeyword.value = '';
    candidates.value = [];
    unavailableCandidates.value = [];
    highTierConfirmVisible.value = false;
    studentChangeStats.value = null;
    studentStatsRequestToken += 1;
    targetStudentId.value = '';
    studentSearchQuery.value = '';
    remoteStudentOptions.value = [];
    isCrossFamily.value = false;
    crossFamilyNote.value = '';
    anomalyResponsibility.value = 'TEACHER';

    const ids = selectableCells.value
      .map((c) => c.timeslotId)
      .filter((id): id is string => Boolean(id));
    selectedTimeslotIds.value = ids;

    if (props.visible && props.preselectedSubTeacherId && !isYesterday.value && !isCrossReadonly.value) {
      activePanel.value = 'ONE_STEP_SUB';
      selectedSubTeacherId.value = props.preselectedSubTeacherId;
      void loadSubCandidates();
    } else {
      activePanel.value = 'NONE';
      selectedSubTeacherId.value = '';
      if (props.visible && isPendingSub.value && !isYesterday.value && !isCrossReadonly.value) {
        void loadSubCandidates();
      }
    }
  },
  { immediate: true }
);

function openPanel(panel: ActivePanel): void {
  modalError.value = '';
  activePanel.value = activePanel.value === panel ? 'NONE' : panel;
  if (activePanel.value === 'ONE_STEP_SUB') {
    if (subMode.value === 'PAUSE' && (started.value || !isGroup.value)) {
      subMode.value = 'ASSIGN';
    }
    if (subMode.value === 'ASSIGN') {
      void loadSubCandidates();
    }
  } else if (activePanel.value === 'LEAVE_1V1' && !isGroup.value && hasUnder3hSelected.value && props.cell?.studentProfileId) {
    void loadStudentChangeStats(props.cell.studentProfileId);
  }
}

watch(
  selectedTimeslotIds,
  (ids) => {
    emit('update:selectedTimeslotIds', [...ids]);
  },
  { deep: true, immediate: true }
);

function handleToggleCompare(): void {
  if (!props.cell) return;
  const teacherId = props.cell.originalTeacherId || props.cell.currentTeacherId || '';
  if (!teacherId) return;
  const slots: string[] = [];
  for (const c of selectedCells.value) {
    slots.push(c.slotStartAt);
    if (isGroup.value) {
      const half2 = addMinutesToHm(c.slotStartAt, 30);
      if (half2) slots.push(half2);
    }
  }
  emit('toggleCompare', {
    teacherId,
    startSlot: selectedCells.value[0]?.slotStartAt ?? props.cell.slotStartAt,
    consecutiveSlots: slots,
    isGroup: isGroup.value,
    timeslotIds: effectiveTimeslotIds.value,
  });
}

function handleStartGridMove(): void {
  if (!props.cell) return;
  const teacherId = props.cell.originalTeacherId || props.cell.currentTeacherId || '';
  if (!teacherId) return;
  emit('startGridMove', {
    teacherId,
    timeslotIds: effectiveTimeslotIds.value,
    isGroup: isGroup.value,
    count: effectiveTimeslotIds.value.length,
  });
}

function handleMoveButtonClick(): void {
  if (props.viewMode === 'TEACHER' && props.sameDayFreeSlots.length > 0) {
    handleStartGridMove();
  } else {
    openPanel('MOVE');
  }
}

async function handleQuickSameDayMove(
  targetSlot: string,
  confirmPostStart = false
): Promise<void> {
  if (!props.cell || effectiveTimeslotIds.value.length === 0) return;
  submitting.value = true;
  modalError.value = '';
  try {
    await moveSameTeacher({
      timeslotIds: effectiveTimeslotIds.value,
      targetLessonDate: props.cell.lessonDate,
      targetSlotStartAt: targetSlot,
      reason: reasonDraft.value.trim() || undefined,
      ...(confirmPostStart ? { confirmPostStart: true } : {}),
    });
    emit('update:visible', false);
    emit('done');
  } catch (err: unknown) {
    handlePotentialPostStartError(
      err,
      () => handleQuickSameDayMove(targetSlot, true),
      confirmPostStart
    );
  } finally {
    submitting.value = false;
  }
}

async function submitOneStepSub(
  skipHighTierCheck = false,
  overrideSubId?: string,
  confirmPostStart = false
): Promise<void> {
  const chosenSubId = overrideSubId ?? selectedSubTeacherId.value;
  if (effectiveTimeslotIds.value.length === 0) return;

  if (subMode.value === 'PAUSE' && isGroup.value && !started.value) {
    const reason = reasonDraft.value.trim();
    if (!reason) {
      modalError.value = t('m3b.drawer.groupPauseReasonRequired');
      return;
    }
    submitting.value = true;
    modalError.value = '';
    try {
      await pauseGroupTimeslots({
        timeslotIds: effectiveTimeslotIds.value,
        reason,
        ...(confirmPostStart ? { confirmPostStart: true } : {}),
      });
      emit('update:visible', false);
      emit('done');
    } catch (err: unknown) {
      handlePotentialPostStartError(
        err,
        () => submitOneStepSub(skipHighTierCheck, overrideSubId, true),
        confirmPostStart
      );
    } finally {
      submitting.value = false;
    }
    return;
  }

  const cand = candidates.value.find((c) => c.teacherId === chosenSubId);
  if (subMode.value === 'ASSIGN' && !skipHighTierCheck && cand?.isCrossHighTier) {
    selectedSubTeacherId.value = chosenSubId;
    highTierConfirmVisible.value = true;
    return;
  }

  submitting.value = true;
  highTierConfirmVisible.value = false;
  modalError.value = '';
  try {
    await executeOneStepSubstitution({
      timeslotIds: effectiveTimeslotIds.value,
      mode: subMode.value === 'LEAVE_ONLY' ? 'LEAVE_ONLY' : 'ASSIGN',
      subTeacherId: subMode.value === 'ASSIGN' ? chosenSubId : undefined,
      attribution: hasUnder24hSelected.value ? 'TEACHER_REASON' : subAttribution.value,
      reason: reasonDraft.value.trim() || 'Substitution',
      ...(confirmPostStart ? { confirmPostStart: true } : {}),
    });
    emit('update:visible', false);
    emit('done');
  } catch (err: unknown) {
    handlePotentialPostStartError(
      err,
      () => submitOneStepSub(true, chosenSubId, true),
      confirmPostStart
    );
  } finally {
    submitting.value = false;
  }
}

async function handleRevokeSub(confirmPostStart = false): Promise<void> {
  if (!props.cell?.ticketId) return;
  submitting.value = true;
  modalError.value = '';
  try {
    await revokeSubstitutionTicket(
      props.cell.ticketId,
      reasonDraft.value.trim() || 'Revoke substitution',
      confirmPostStart ? { confirmPostStart: true } : undefined
    );
    emit('update:visible', false);
    emit('done');
  } catch (err: unknown) {
    handlePotentialPostStartError(
      err,
      () => handleRevokeSub(true),
      confirmPostStart
    );
  } finally {
    submitting.value = false;
  }
}

async function handleOneOnOneLeave(confirmPostStart = false): Promise<void> {
  if (effectiveTimeslotIds.value.length === 0) return;
  submitting.value = true;
  modalError.value = '';
  try {
    await submitOneOnOneLeave({
      timeslotIds: effectiveTimeslotIds.value,
      under3hDisposition: hasUnder3hSelected.value ? under3hDisposition.value : undefined,
      reason: reasonDraft.value.trim() || undefined,
      ...(confirmPostStart ? { confirmPostStart: true } : {}),
    });
    emit('update:visible', false);
    emit('done');
  } catch (err: unknown) {
    handlePotentialPostStartError(
      err,
      () => handleOneOnOneLeave(true),
      confirmPostStart
    );
  } finally {
    submitting.value = false;
  }
}

async function handleProxyTeacherLeave(confirmPostStart = false): Promise<void> {
  if (!props.cell) return;
  const teacherId = props.cell.originalTeacherId || props.cell.currentTeacherId;
  if (!teacherId) return;
  const slotStarts = selectedCells.value.map((c) => c.slotStartAt);
  if (slotStarts.length === 0) return;

  submitting.value = true;
  modalError.value = '';
  try {
    await submitTeacherLeave({
      teacherId,
      lessonDate: props.cell.lessonDate,
      slotStartAts: slotStarts,
      reason: reasonDraft.value.trim() || 'Leave',
      ...(confirmPostStart ? { confirmPostStart: true } : {}),
    });
    emit('update:visible', false);
    emit('done');
  } catch (err: unknown) {
    handlePotentialPostStartError(
      err,
      () => handleProxyTeacherLeave(true),
      confirmPostStart
    );
  } finally {
    submitting.value = false;
  }
}

async function handleAttendanceMark(action: AttendanceExceptionAction): Promise<void> {
  if (!props.cell?.timeslotId) return;
  submitting.value = true;
  modalError.value = '';
  try {
    await markAttendanceException({
      timeslotId: props.cell.timeslotId,
      action,
      reason: reasonDraft.value.trim() || undefined,
    });
    emit('update:visible', false);
    emit('done');
  } catch (err: unknown) {
    modalError.value = parseApiFormError(err).summary;
  } finally {
    submitting.value = false;
  }
}

async function handleStudentSearch(q: string): Promise<void> {
  studentSearchQuery.value = q;
  const trimmed = q.trim();
  if (trimmed.length < 3 || !props.cell) {
    remoteStudentOptions.value = [];
    return;
  }
  studentSearchLoading.value = true;
  try {
    const res = await searchSchedulingStudentCandidates({
      q: trimmed,
      lessonDate: props.cell.lessonDate,
      slotStartAt: props.cell.slotStartAt,
      count: 1,
    });
    remoteStudentOptions.value = res.items.slice(0, 10).map((item) => ({
      value: item.id,
      label: item.nickname,
      description: item.hasSlotConflict ? t('calendar.quickBookSlotConflict') : undefined,
    }));
  } catch {
    remoteStudentOptions.value = [];
  } finally {
    studentSearchLoading.value = false;
  }
}

async function handleChangeStudent(confirmPostStart = false): Promise<void> {
  if (!props.cell?.timeslotId || !targetStudentId.value) return;
  submitting.value = true;
  modalError.value = '';
  try {
    await changeStudent({
      timeslotId: props.cell.timeslotId,
      targetStudentProfileId: targetStudentId.value,
      crossFamilyNote: isCrossFamily.value ? crossFamilyNote.value.trim() || undefined : undefined,
      ...(confirmPostStart ? { confirmPostStart: true } : {}),
    });
    emit('update:visible', false);
    emit('done');
  } catch (err: unknown) {
    handlePotentialPostStartError(
      err,
      () => handleChangeStudent(true),
      confirmPostStart
    );
  } finally {
    submitting.value = false;
  }
}

const unscheduleConfirmVisible = ref(false);

function promptUnschedule(): void {
  if (effectiveTimeslotIds.value.length === 0) return;
  if (started.value) {
    void handleUnschedule();
    return;
  }
  unscheduleConfirmVisible.value = true;
}

async function handleUnschedule(confirmPostStart = false): Promise<void> {
  if (effectiveTimeslotIds.value.length === 0) return;
  unscheduleConfirmVisible.value = false;
  submitting.value = true;
  modalError.value = '';
  try {
    for (const tsId of effectiveTimeslotIds.value) {
      await unscheduleTimeslot(tsId, confirmPostStart ? { confirmPostStart: true } : undefined);
    }
    emit('update:visible', false);
    emit('done');
  } catch (err: unknown) {
    handlePotentialPostStartError(
      err,
      () => handleUnschedule(true),
      confirmPostStart
    );
  } finally {
    submitting.value = false;
  }
}

async function handleAnomalyRefund(): Promise<void> {
  if (!props.cell?.timeslotId) return;
  const reason = reasonDraft.value.trim();
  if (!reason) {
    modalError.value = t('dispatch.sheet.anomalyReasonPlaceholder');
    return;
  }
  submitting.value = true;
  modalError.value = '';
  try {
    await executeAnomalyRefund({
      timeslotId: props.cell.timeslotId,
      responsibility: props.isAdmin ? anomalyResponsibility.value : 'TEACHER',
      reason,
    });
    emit('update:visible', false);
    emit('done');
  } catch (err: unknown) {
    modalError.value = parseApiFormError(err).summary;
  } finally {
    submitting.value = false;
  }
}

function goWeekCalendar(kind: 'TEACHER' | 'STUDENT' | 'GROUP'): void {
  if (!props.cell) return;
  emit('update:visible', false);
  if (kind === 'TEACHER') {
    const teacherId = props.cell.originalTeacherId || props.cell.currentTeacherId;
    if (!teacherId) return;
    void router.push({ path: '/calendar', query: { teacherId, fromTab: 'ops' } });
    return;
  }
  if (kind === 'STUDENT') {
    const studentProfileId = props.cell.studentProfileId;
    if (!studentProfileId) return;
    void router.push({ path: '/calendar', query: { studentProfileId, fromTab: 'ops' } });
    return;
  }
  const classId = props.cell.classId;
  if (!classId) return;
  void router.push({ path: '/calendar', query: { classId, fromTab: 'ops' } });
}

function goStudentProfile(): void {
  const studentProfileId = props.cell?.studentProfileId;
  if (!studentProfileId) return;
  emit('update:visible', false);
  void router.push(`/${props.isAdmin ? 'admin' : 'monitor'}/students/${studentProfileId}`);
}

function goClassDetail(): void {
  emit('update:visible', false);
  void router.push(props.isAdmin ? '/admin/classes' : '/monitor/classes');
}

function goOrderDetail(): void {
  if (!props.cell?.orderId) return;
  emit('update:visible', false);
  void router.push(`/orders/${props.cell.orderId}`);
}
</script>

<template>
  <DreamBottomSheet
    :visible="visible"
    :title="sheetTitle"
    :subtitle="sheetSubtitle"
    :error-message="modalError"
    @update:visible="(val) => emit('update:visible', val)"
  >
    <div v-if="cell" class="space-y-3">
      <!-- Renewal Hold View -->
      <template v-if="isHold">
        <div class="rounded-xl border border-amber-300 bg-amber-50 p-3 text-[13px] text-amber-900 space-y-1">
          <div class="font-bold">
            {{
              cell.isGroupHold
                ? `${t('dispatch.cellGroupBadge')} ${cell.classShortName || ''}`
                : cell.studentNickname || t('dispatch.studentFallback')
            }}
          </div>
          <p class="text-[12px] text-amber-800">
            {{ t('dispatch.sheet.holdDesc') }}
          </p>
        </div>
        <DreamButton
          v-if="cell.orderId && !cell.isCrossGroupMasked"
          variant="primary"
          block
          @click="goOrderDetail"
        >
          {{ t('dispatch.sheet.viewOrder') }}
        </DreamButton>
      </template>

      <template v-else>
        <!-- Yesterday Banner -->
        <div
          v-if="isYesterday"
          data-testid="sheet-yesterday-banner"
          class="rounded-xl border border-slate-300 bg-slate-100 px-3 py-2 text-[12px] font-medium leading-relaxed text-slate-700"
        >
          {{ t('dispatch.yesterdayReadonlyFull') }}
        </div>

        <!-- Cross-group Rescue Banner -->
        <div
          v-else-if="isCrossRescue"
          data-testid="sheet-cross-rescue-banner"
          class="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] font-bold text-amber-900"
        >
          {{
            t('dispatch.sheet.crossRescueBanner', {
              name: cell.monitorDisplayName || '—',
            })
          }}
        </div>

        <!-- Cross-group Readonly Banner -->
        <div
          v-else-if="isCrossReadonly"
          data-testid="sheet-cross-readonly-banner"
          class="rounded-xl border border-slate-300 bg-slate-100 px-3 py-2"
        >
          <p class="text-[13px] font-bold text-slate-800">
            {{ t('dispatch.sheet.crossReadonlyTitle') }}
          </p>
          <p class="mt-0.5 text-[12px] font-medium leading-relaxed text-slate-600">
            {{
              isGroup
                ? t('dispatch.sheet.crossReadonlyGroupDesc')
                : t('dispatch.sheet.crossReadonly1v1Desc')
            }}
          </p>
        </div>

        <!-- Context Summary Card -->
        <div
          :class="[
            'rounded-xl border px-3 py-2',
            isPendingSub
              ? 'border-rose-200 bg-rose-50'
              : cell.isNearUnder3h
                ? 'border-purple-200 bg-purple-50'
                : isGroup
                  ? 'border-teal-200 bg-teal-50'
                  : 'border-slate-300 bg-slate-50/70',
          ]"
        >
          <p
            :class="[
              'text-[14px] font-bold leading-snug',
              isPendingSub
                ? 'text-rose-800'
                : cell.isNearUnder3h
                  ? 'text-purple-900'
                  : isGroup
                    ? 'text-teal-900'
                    : 'text-slate-900',
            ]"
          >
            {{ alertBannerText }}
          </p>
          <p
            :class="[
              'mt-1 text-[12px] font-medium leading-relaxed',
              isPendingSub
                ? 'text-rose-700'
                : cell.isNearUnder3h
                  ? 'text-purple-800'
                  : isGroup
                    ? 'text-teal-800'
                    : 'text-slate-600',
            ]"
          >
            {{ contextDetailLine }}
          </p>
          <div
            v-if="canNavigateStudentQuickLinks"
            class="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] font-bold"
          >
            <button
              type="button"
              data-testid="dispatch-cell-view-profile-link"
              class="text-indigo-700 hover:underline"
              @click="goStudentProfile"
            >
              {{ t('calendar.summaryViewProfile') }}
            </button>
            <button
              v-if="showSummaryScheduleQuickLink"
              type="button"
              data-testid="dispatch-cell-view-schedule-link"
              class="text-indigo-700 hover:underline"
              @click="goWeekCalendar('STUDENT')"
            >
              {{ t('calendar.summaryViewSchedule') }}
            </button>
          </div>
        </div>

        <!-- Same-Screen Compare Toggle (TEACHER mode, pending sub or active one-step) -->
        <button
          v-if="
            viewMode === 'TEACHER' &&
            !isYesterday &&
            !isCrossReadonly &&
            cell.status === 'SCHEDULED' &&
            (isPendingSub || activePanel === 'ONE_STEP_SUB')
          "
          type="button"
          data-testid="sheet-compare-toggle"
          :class="[
            'flex h-10 w-full items-center justify-center gap-1 rounded-xl border text-[14px] font-semibold transition',
            isCompareActive
              ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
              : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50',
          ]"
          @click="handleToggleCompare"
        >
          {{ t('dispatch.sheet.compareToggle')
          }}{{ isCompareActive ? t('dispatch.sheet.compareActiveSuffix') : '' }}
        </button>

        <!-- Inline Ranked Candidates when RED_LEAVE_PENDING -->
        <div
          v-if="isPendingSub && !isYesterday && !isCrossReadonly && activePanel === 'NONE'"
          class="rounded-xl border border-slate-300 bg-slate-50/70 p-2.5 space-y-2"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-[12px] font-semibold text-slate-700">
              {{ t('dispatch.sheet.candidatesHeader') }}
            </span>
            <span class="text-[11px] font-medium text-slate-600">
              {{
                isGroup
                  ? t('dispatch.sheet.candidatesRankHintGroup')
                  : t('dispatch.sheet.candidatesRankHint1v1')
              }}
            </span>
          </div>
          <div v-if="loadingCandidates" class="py-2 text-center text-[12px] text-slate-500">
            {{ t('common.loading') }}
          </div>
          <div
            v-else-if="candidates.length === 0"
            class="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] font-semibold text-amber-900"
          >
            {{ t('dispatch.sheet.candidatesEmpty') }}
          </div>
          <div v-else class="space-y-1.5 max-h-48 overflow-y-auto">
            <button
              v-for="cand in candidates"
              :key="`pending-cand-${cand.teacherId}`"
              type="button"
              :disabled="submitting"
              class="flex min-h-12 w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left transition hover:bg-slate-50"
              @click="submitOneStepSub(false, cand.teacherId)"
            >
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5">
                  <span class="truncate text-[13px] font-bold text-slate-900">
                    {{ cand.displayName }}
                  </span>
                  <span
                    v-if="cand.hasTaughtBefore"
                    class="shrink-0 rounded border border-emerald-200 bg-emerald-50 px-1 py-0.5 text-[11px] font-bold text-emerald-700"
                  >
                    {{
                      isGroup
                        ? t('dispatch.sheet.candidatesTaughtGroup')
                        : t('dispatch.sheet.candidatesTaught1v1')
                    }}
                  </span>
                  <span
                    v-if="cand.isCrossHighTier"
                    class="shrink-0 rounded-full border border-yellow-300 bg-yellow-100 px-1.5 py-0.5 text-[10px] font-bold text-yellow-900"
                  >
                    {{ t('m3b.operationRecordsCrossHigh') }}
                  </span>
                </div>
                <div class="text-[11px] font-medium text-slate-600">
                  {{ t('m3b.drawer.weeklyLoad', { n: cand.weeklyBookedCount }) }}
                  <span v-if="cand.tierDelta !== null" class="ml-1.5">
                    {{
                      t('m3b.drawer.tierDelta', {
                        d: cand.tierDelta >= 0 ? `+${cand.tierDelta}` : cand.tierDelta,
                      })
                    }}
                  </span>
                </div>
              </div>
              <span class="shrink-0 rounded-lg bg-indigo-600 px-2 py-1 text-[11px] font-bold text-white">
                {{ t('dispatch.sheet.oneStepAssignAction') }}
              </span>
            </button>
          </div>
          <div v-if="unavailableCandidates.length > 0" class="space-y-1 pt-1">
            <div class="text-[11px] font-semibold text-slate-500">
              {{ t('m3b.drawer.unavailableCandidatesTitle') }}
            </div>
            <div class="max-h-32 space-y-1 overflow-y-auto">
              <div
                v-for="cand in unavailableCandidates"
                :key="`pending-unavail-${cand.teacherId}`"
                class="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1.5 text-[11px] text-slate-500 opacity-65 cursor-not-allowed"
              >
                <span class="font-semibold">{{ cand.displayName }}</span>
                <span class="text-right">
                  {{ t(`m3b.drawer.disabledReason.${cand.disabledReasonCode}`) }}
                  <template v-if="cand.conflictSlots.length > 0">
                    ({{ cand.conflictSlots.join(', ') }})
                  </template>
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- ================================================================ -->
        <!-- YESTERDAY (dayOffset === -1) ACTIONS                             -->
        <!-- ================================================================ -->
        <template v-if="isYesterday">
          <div class="grid grid-cols-2 gap-1.5">
            <DreamButton
              v-if="!isCrossOther"
              variant="secondary"
              @click="openPanel('ATTENDANCE')"
            >
              {{ t('dispatch.sheet.btnAttendanceCorrection') }}
            </DreamButton>
            <DreamButton
              v-if="cell.canAnomalyRefund"
              variant="danger"
              @click="openPanel('ANOMALY_REFUND')"
            >
              {{ t('dispatch.sheet.btnAnomalyRefund') }}
            </DreamButton>
            <DreamButton
              v-if="!isGroup && viewMode === 'STUDENT_CLASS' && cell.studentProfileId"
              variant="secondary"
              @click="goWeekCalendar('STUDENT')"
            >
              {{ t('dispatch.sheet.linkStudentSchedule') }}
            </DreamButton>
            <DreamButton
              v-else-if="cell.originalTeacherId || cell.currentTeacherId"
              variant="secondary"
              @click="goWeekCalendar('TEACHER')"
            >
              {{ t('dispatch.sheet.linkTeacherSchedule') }}
            </DreamButton>
            <DreamButton
              v-if="isGroup && (isAdmin || isOwnOwner) && cell.classId"
              variant="secondary"
              @click="goWeekCalendar('GROUP')"
            >
              {{ t('dispatch.sheet.linkClassSchedule') }}
            </DreamButton>
          </div>
        </template>

        <!-- ================================================================ -->
        <!-- CROSS-GROUP READONLY (dayOffset >= 0, >=3h non-owner monitor)    -->
        <!-- ================================================================ -->
        <template v-else-if="isCrossReadonly">
          <div class="grid grid-cols-2 gap-1.5">
            <DreamButton
              v-if="cell.originalTeacherId || cell.currentTeacherId"
              variant="secondary"
              @click="goWeekCalendar('TEACHER')"
            >
              {{ t('dispatch.sheet.linkTeacherSchedule') }}
            </DreamButton>
            <DreamButton
              v-if="cell.canAnomalyRefund"
              variant="danger"
              @click="openPanel('ANOMALY_REFUND')"
            >
              {{ t('dispatch.sheet.btnAnomalyRefund') }}
            </DreamButton>
          </div>
        </template>

        <!-- ================================================================ -->
        <!-- ACTIVE OWNER / ADMIN / <3H RESCUE ACTIONS (dayOffset >= 0)       -->
        <!-- ================================================================ -->
        <template v-else>
          <!-- 3-Tier Streamlined Entry View (activePanel === 'NONE') -->
          <div
            v-if="activePanel === 'NONE'"
            data-testid="dispatch-streamlined-entry"
            class="space-y-3"
          >
            <ConsecutiveLessonsBar
              v-if="consecutiveBarItems.length > 1 && cell.status === 'SCHEDULED'"
              :items="consecutiveBarItems"
              :model-value="effectiveTimeslotIds"
              :anchor-id="cell.timeslotId ?? undefined"
              @update:model-value="handleConsecutiveSelectionUpdate"
            />

            <!-- Primary Actions Section -->
            <div
              v-if="cell.status === 'SCHEDULED'"
              data-testid="dispatch-streamlined-primary"
              class="space-y-2"
            >
              <div class="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                {{ t('m3b.drawer.sectionPrimary') }}
              </div>
              <template v-if="!isGroup">
                <template v-if="isPendingSub">
                  <div class="grid grid-cols-2 gap-2">
                    <DreamButton
                      variant="primary"
                      size="sm"
                      data-testid="dispatch-btn-one-step-sub"
                      @click="openPanel('ONE_STEP_SUB')"
                    >
                      {{ t('dispatch.sheet.oneStepAssignAction') }}
                    </DreamButton>
                    <DreamButton
                      variant="secondary"
                      size="sm"
                      data-testid="dispatch-btn-move"
                      @click="handleMoveButtonClick"
                    >
                      {{ t('m3b.drawer.sameTeacherMove') }}
                    </DreamButton>
                  </div>
                </template>
                <template v-else>
                  <div class="grid grid-cols-2 gap-2">
                    <DreamButton
                      variant="secondary"
                      size="sm"
                      data-testid="dispatch-btn-move"
                      @click="handleMoveButtonClick"
                    >
                      {{ t('m3b.drawer.sameTeacherMove') }}
                    </DreamButton>
                    <DreamButton
                      variant="secondary"
                      size="sm"
                      data-testid="dispatch-btn-leave-1v1"
                      @click="openPanel('LEAVE_1V1')"
                    >
                      {{
                        t('dispatch.sheet.btnProxyStudentLeave', {
                          name: cell.studentNickname || t('dispatch.studentFallback'),
                        })
                      }}
                    </DreamButton>
                  </div>
                  <DreamButton
                    v-if="isSubbed && cell.ticketId"
                    variant="danger"
                    size="sm"
                    block
                    data-testid="dispatch-btn-revoke-sub"
                    @click="openPanel('REVOKE_SUB')"
                  >
                    {{ t('dispatch.sheet.btnRevokeSub') }}
                  </DreamButton>
                  <DreamButton
                    v-else
                    variant="primary"
                    size="sm"
                    block
                    data-testid="dispatch-btn-one-step-sub"
                    @click="openPanel('ONE_STEP_SUB')"
                  >
                    {{ t('dispatch.sheet.btnSubAndLeave') }}
                  </DreamButton>
                </template>
              </template>
              <template v-else>
                <div class="grid grid-cols-2 gap-2">
                  <DreamButton
                    variant="secondary"
                    size="sm"
                    data-testid="dispatch-btn-move"
                    @click="handleMoveButtonClick"
                  >
                    {{ t('m3b.drawer.sameTeacherMove') }}
                  </DreamButton>
                  <DreamButton
                    v-if="isSubbed && cell.ticketId"
                    variant="danger"
                    size="sm"
                    data-testid="dispatch-btn-revoke-sub"
                    @click="openPanel('REVOKE_SUB')"
                  >
                    {{ t('dispatch.sheet.btnRevokeSub') }}
                  </DreamButton>
                  <DreamButton
                    v-else
                    variant="primary"
                    size="sm"
                    data-testid="dispatch-btn-one-step-sub"
                    @click="openPanel('ONE_STEP_SUB')"
                  >
                    {{ t('dispatch.sheet.btnGroupSubPause') }}
                  </DreamButton>
                </div>
              </template>
            </div>

            <!-- Secondary Actions Section -->
            <div
              v-if="hasStreamlinedSecondaryActions"
              data-testid="dispatch-streamlined-secondary"
              class="space-y-2"
            >
              <div class="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                {{ t('m3b.drawer.sectionSecondary') }}
              </div>
              <div class="flex flex-wrap gap-2">
                <DreamButton
                  v-if="!isGroup && !isCrossRescue && cell.status === 'SCHEDULED'"
                  variant="secondary"
                  size="sm"
                  data-testid="dispatch-btn-change-student"
                  @click="openPanel('CHANGE_STUDENT')"
                >
                  {{ t('dispatch.sheet.btnChangeStudent') }}
                </DreamButton>
                <DreamButton
                  v-if="cell.status === 'SCHEDULED' && !isPendingSub && !isSubbed"
                  variant="secondary"
                  size="sm"
                  data-testid="dispatch-btn-teacher-leave"
                  @click="openPanel('TEACHER_LEAVE')"
                >
                  {{ t('dispatch.sheet.btnProxyTeacherLeave') }}
                </DreamButton>
                <DreamButton
                  v-if="started"
                  variant="secondary"
                  size="sm"
                  data-testid="dispatch-btn-attendance"
                  @click="openPanel('ATTENDANCE')"
                >
                  {{ t('dispatch.sheet.btnAttendance') }}
                </DreamButton>
                <DreamButton
                  v-if="started && cell.status !== 'SCHEDULED' && cell.canAnomalyRefund"
                  variant="danger"
                  size="sm"
                  data-testid="dispatch-btn-anomaly-refund"
                  @click="openPanel('ANOMALY_REFUND')"
                >
                  {{ t('dispatch.sheet.btnAnomalyRefund') }}
                </DreamButton>
              </div>
            </div>

            <!-- Danger Footer (Unschedule Oops Link) -->
            <div
              v-if="cell.status === 'SCHEDULED'"
              class="border-t border-slate-200 pt-2.5 text-center"
            >
              <button
                type="button"
                data-testid="dispatch-btn-unschedule-oops"
                :disabled="submitting"
                class="text-[12px] font-semibold text-rose-600 transition hover:text-rose-800 disabled:opacity-50"
                @click="promptUnschedule()"
              >
                {{
                  isGroup
                    ? t('m3b.drawer.unscheduleOopsGroup')
                    : t('m3b.drawer.unscheduleOops')
                }}
              </button>
            </div>

            <!-- Week Calendar & Class Navigation Links (Entry View only) -->
            <div data-testid="dispatch-entry-nav-links" class="grid grid-cols-2 gap-1.5">
              <DreamButton
                v-if="cell.originalTeacherId || cell.currentTeacherId"
                variant="secondary"
                @click="goWeekCalendar('TEACHER')"
              >
                {{ t('dispatch.sheet.linkTeacherSchedule') }}
              </DreamButton>
              <DreamButton
                v-if="!isGroup && cell.studentProfileId"
                variant="secondary"
                @click="goWeekCalendar('STUDENT')"
              >
                {{ t('dispatch.sheet.linkStudentSchedule') }}
              </DreamButton>
              <template v-if="isGroup && !isCrossRescue && cell.classId">
                <DreamButton variant="secondary" @click="goClassDetail">
                  {{ t('dispatch.sheet.linkClassDetail') }}
                </DreamButton>
                <DreamButton variant="secondary" @click="goWeekCalendar('GROUP')">
                  {{ t('dispatch.sheet.linkClassSchedule') }}
                </DreamButton>
              </template>
            </div>
          </div>

          <!-- Focused Sub-Panel Header (replaces entry buttons when activePanel !== 'NONE') -->
          <div
            v-else
            data-testid="dispatch-subpanel-header-wrap"
            class="space-y-2"
          >
            <div
              data-testid="dispatch-subpanel-header"
              class="sticky top-0 z-10 flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-2 backdrop-blur"
            >
              <button
                type="button"
                data-testid="dispatch-subpanel-back-btn"
                class="shrink-0 text-[12px] font-bold text-indigo-600 transition hover:text-indigo-800"
                @click="activePanel = 'NONE'"
              >
                ‹ {{ t('m3b.drawer.backToActions') }}
              </button>
              <span class="truncate text-[12px] font-bold text-slate-900">
                {{ activePanelTitle }}
              </span>
            </div>
            <ConsecutiveLessonsBar
              v-if="
                consecutiveBarItems.length > 1 &&
                cell.status === 'SCHEDULED' &&
                activePanelSupportsMultiSlot
              "
              compact
              :items="consecutiveBarItems"
              :model-value="effectiveTimeslotIds"
              :anchor-id="cell.timeslotId ?? undefined"
              @update:model-value="handleConsecutiveSelectionUpdate"
            />
          </div>
        </template>

        <!-- ================================================================ -->
        <!-- EXPANDABLE SUB-PANELS                                            -->
        <!-- ================================================================ -->

        <!-- Same-Teacher Move Sub-Panel -->
        <div
          v-if="activePanel === 'MOVE'"
          data-testid="dispatch-move-subpanel"
          class="space-y-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3"
        >
          <div class="flex items-center justify-between gap-2 text-[12px]">
            <span class="font-bold text-emerald-900">
              {{
                isGroup
                  ? t('dispatch.sheet.sameDayGroupMoveTitle')
                  : t('dispatch.sheet.sameDayMoveTitle')
              }}
            </span>
            <button
              type="button"
              data-testid="dispatch-move-crossday-link"
              class="font-semibold text-indigo-700 underline"
              @click="goWeekCalendar(isGroup && !isCrossRescue ? 'GROUP' : 'TEACHER')"
            >
              {{
                isGroup && !isCrossRescue
                  ? t('dispatch.sheet.crossDayClassLink')
                  : t('dispatch.sheet.crossDayTeacherLink')
              }}
            </button>
          </div>
          <div v-if="sameDayFreeSlots.length > 0" class="flex flex-wrap gap-1.5">
            <button
              v-for="freeSlot in sameDayFreeSlots"
              :key="`quick-move-${freeSlot}`"
              type="button"
              :disabled="submitting"
              class="h-8 rounded-lg border border-emerald-300 bg-white px-2.5 text-[12px] font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
              @click="handleQuickSameDayMove(freeSlot)"
            >
              {{ freeSlot }}
            </button>
          </div>
          <p v-else data-testid="dispatch-move-no-free" class="text-[12px] font-medium text-slate-600">
            {{ t('dispatch.sheet.noSameDayFree') }}
          </p>
          <button
            v-if="viewMode === 'TEACHER' && sameDayFreeSlots.length > 0"
            type="button"
            class="text-[11px] font-semibold text-indigo-700 hover:underline"
            @click="handleStartGridMove"
          >
            {{ t('dispatch.sheet.pickOnGridMove') }}
          </button>
        </div>

        <!-- One-Step Substitution / Group Pause Panel -->
        <div
          v-if="activePanel === 'ONE_STEP_SUB'"
          class="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3"
        >
          <div :class="['grid gap-1.5', isGroup && !started ? 'grid-cols-3' : 'grid-cols-2']">
            <button
              type="button"
              :class="[
                'rounded-lg border px-2 py-2 text-[12px] font-semibold',
                subMode === 'ASSIGN'
                  ? 'border-purple-500 bg-purple-50 text-purple-900'
                  : 'border-slate-200 bg-white text-slate-700',
              ]"
              @click="subMode = 'ASSIGN'; void loadSubCandidates()"
            >
              {{ t('m3b.drawer.subModeAssign') }}
            </button>
            <button
              type="button"
              :class="[
                'rounded-lg border px-2 py-2 text-[12px] font-semibold',
                subMode === 'LEAVE_ONLY'
                  ? 'border-rose-500 bg-rose-50 text-rose-900'
                  : 'border-slate-200 bg-white text-slate-700',
              ]"
              @click="subMode = 'LEAVE_ONLY'"
            >
              {{ t('m3b.drawer.subModeLeaveOnly') }}
            </button>
            <button
              v-if="isGroup && !started"
              type="button"
              :class="[
                'rounded-lg border px-2 py-2 text-[12px] font-semibold',
                subMode === 'PAUSE'
                  ? 'border-amber-500 bg-amber-50 text-amber-900'
                  : 'border-slate-200 bg-white text-slate-700',
              ]"
              @click="subMode = 'PAUSE'"
            >
              {{ t('dispatch.sheet.pauseToPool') }}
            </button>
          </div>

          <template v-if="subMode === 'PAUSE'">
            <p class="text-[12px] font-medium text-slate-600">
              {{ t('dispatch.sheet.pauseToPoolHint') }}
            </p>
            <DreamFormInput v-model="reasonDraft" :placeholder="t('m3b.drawer.reasonPlaceholder')" />
            <DreamButton
              variant="danger"
              block
              :disabled="!reasonDraft.trim()"
              :loading="submitting"
              @click="submitOneStepSub(false)"
            >
              {{ t('dispatch.sheet.pauseToPoolConfirm') }}
            </DreamButton>
          </template>

          <template v-else>
            <div v-if="hasUnder24hSelected" class="text-[11px] font-semibold text-amber-800">
              {{ t('dispatch.sheet.under24hLockedHint') }}
            </div>
            <div v-else class="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                :class="[
                  'rounded-lg border px-2 py-1.5 text-[11px] font-semibold',
                  subAttribution === 'TEACHER_REASON'
                    ? 'border-amber-500 bg-amber-50 text-amber-900'
                    : 'border-slate-200 bg-white text-slate-700',
                ]"
                @click="subAttribution = 'TEACHER_REASON'"
              >
                {{ t('m3b.drawer.attributionTeacher') }}
              </button>
              <button
                type="button"
                :class="[
                  'rounded-lg border px-2 py-1.5 text-[11px] font-semibold',
                  subAttribution === 'ADMIN_ADJUST'
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-900'
                    : 'border-slate-200 bg-white text-slate-700',
                ]"
                @click="subAttribution = 'ADMIN_ADJUST'"
              >
                {{ t('m3b.drawer.attributionAdmin') }}
              </button>
            </div>

            <div v-if="subMode === 'ASSIGN'" class="space-y-2">
              <div class="flex gap-2">
                <DreamFormInput
                  v-model="candidateKeyword"
                  class="flex-1"
                  :placeholder="t('common.search')"
                />
                <DreamButton
                  variant="secondary"
                  :loading="loadingCandidates"
                  @click="loadSubCandidates"
                >
                  {{ t('m3b.drawer.loadCandidates') }}
                </DreamButton>
              </div>

              <div v-if="candidates.length > 0" class="max-h-44 space-y-1.5 overflow-y-auto">
                <button
                  v-for="cand in candidates"
                  :key="cand.teacherId"
                  type="button"
                  :class="[
                    'flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-[12px]',
                    selectedSubTeacherId === cand.teacherId
                      ? 'border-purple-500 bg-purple-50 text-purple-900'
                      : 'border-slate-200 bg-white text-slate-800',
                  ]"
                  @click="selectedSubTeacherId = cand.teacherId"
                >
                  <div>
                    <div class="font-bold">{{ cand.displayName }}</div>
                    <div class="text-[11px] text-slate-600">
                      <span v-if="cand.hasTaughtBefore" class="mr-1.5 font-semibold text-emerald-700">
                        {{ t('m3b.drawer.taughtBefore') }}
                      </span>
                      <span>{{ t('m3b.drawer.weeklyLoad', { n: cand.weeklyBookedCount }) }}</span>
                      <span v-if="cand.tierDelta !== null" class="ml-1.5">
                        {{
                          t('m3b.drawer.tierDelta', {
                            d: cand.tierDelta >= 0 ? `+${cand.tierDelta}` : cand.tierDelta,
                          })
                        }}
                      </span>
                    </div>
                  </div>
                  <span
                    v-if="cand.isCrossHighTier"
                    class="rounded-full border border-yellow-300 bg-yellow-100 px-2 py-0.5 text-[10px] font-bold text-yellow-900"
                  >
                    {{ t('m3b.operationRecordsCrossHigh') }}
                  </span>
                </button>
              </div>

              <div v-if="unavailableCandidates.length > 0" class="space-y-1 pt-1">
                <div class="text-[11px] font-semibold text-slate-500">
                  {{ t('m3b.drawer.unavailableCandidatesTitle') }}
                </div>
                <div class="max-h-32 space-y-1 overflow-y-auto">
                  <div
                    v-for="cand in unavailableCandidates"
                    :key="`sub-unavail-${cand.teacherId}`"
                    class="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-100 px-3 py-1.5 text-[11px] text-slate-500 opacity-65 cursor-not-allowed"
                  >
                    <span class="font-semibold">{{ cand.displayName }}</span>
                    <span class="text-right">
                      {{ t(`m3b.drawer.disabledReason.${cand.disabledReasonCode}`) }}
                      <template v-if="cand.conflictSlots.length > 0">
                        ({{ cand.conflictSlots.join(', ') }})
                      </template>
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <DreamFormInput v-model="reasonDraft" :placeholder="t('m3b.drawer.reasonPlaceholder')" />
            <DreamButton
              variant="primary"
              block
              :disabled="subMode === 'ASSIGN' && !selectedSubTeacherId"
              :loading="submitting"
              @click="submitOneStepSub(false)"
            >
              {{ t('m3b.drawer.submit') }}
            </DreamButton>
          </template>
        </div>

        <!-- Revoke Substitution Panel -->
        <div
          v-if="activePanel === 'REVOKE_SUB'"
          class="space-y-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3"
        >
          <div class="text-[13px] font-bold text-rose-900">
            {{ t('dispatch.sheet.revokeSubTitle') }}
          </div>
          <p class="text-[12px] text-rose-800">
            {{ t('dispatch.sheet.revokeSubHint') }}
          </p>
          <DreamFormInput v-model="reasonDraft" :placeholder="t('m3b.drawer.reasonPlaceholder')" />
          <DreamButton variant="danger" block :loading="submitting" @click="handleRevokeSub()">
            {{ t('dispatch.sheet.revokeSubConfirm') }}
          </DreamButton>
        </div>

        <!-- 1v1 Student Proxy Leave Panel -->
        <div
          v-if="activePanel === 'LEAVE_1V1' && !isGroup"
          class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
        >
          <div
            v-if="hasUnder3hSelected && studentChangeStats"
            class="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[12px] font-semibold text-amber-900"
          >
            {{
              t('m3b.drawer.studentRecentChangeStats', {
                leaveCount: studentChangeStats.leaveCount30d,
                under3hCount: studentChangeStats.under3hCount30d,
              })
            }}
          </div>
          <div v-if="hasUnder3hSelected" class="space-y-1.5">
            <div class="text-[12px] font-bold text-slate-700">
              {{ t('m3b.drawer.leaveUnder3hDisposition') }}
            </div>
            <div class="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                :class="[
                  'rounded-lg border px-2.5 py-2 text-[12px] font-semibold text-left',
                  under3hDisposition === 'LENIENT_RETURN'
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-900'
                    : 'border-slate-200 bg-white text-slate-700',
                ]"
                @click="under3hDisposition = 'LENIENT_RETURN'"
              >
                {{ t('m3b.drawer.lenientReturn') }}
              </button>
              <button
                type="button"
                :class="[
                  'rounded-lg border px-2.5 py-2 text-[12px] font-semibold text-left',
                  under3hDisposition === 'STUDENT_ABSENT_DEDUCT'
                    ? 'border-rose-500 bg-rose-50 text-rose-900'
                    : 'border-slate-200 bg-white text-slate-700',
                ]"
                @click="under3hDisposition = 'STUDENT_ABSENT_DEDUCT'"
              >
                {{ t('m3b.drawer.studentAbsentDeduct') }}
              </button>
            </div>
          </div>
          <DreamFormInput v-model="reasonDraft" :placeholder="t('m3b.drawer.reasonPlaceholder')" />
          <DreamButton variant="primary" block :loading="submitting" @click="handleOneOnOneLeave()">
            {{ t('m3b.drawer.submit') }}
          </DreamButton>
        </div>

        <!-- Proxy Teacher Leave Panel -->
        <div
          v-if="activePanel === 'TEACHER_LEAVE'"
          class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
        >
          <DreamFormInput
            v-model="reasonDraft"
            :label="t('m3b.drawer.leaveReason')"
            :placeholder="t('m3b.drawer.reasonPlaceholder')"
          />
          <DreamButton
            variant="danger"
            block
            :loading="submitting"
            @click="handleProxyTeacherLeave()"
          >
            {{ t('m3b.drawer.submit') }}
          </DreamButton>
        </div>

        <!-- Attendance / Exception Panel -->
        <div
          v-if="activePanel === 'ATTENDANCE'"
          class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
        >
          <DreamFormInput v-model="reasonDraft" :placeholder="t('m3b.drawer.reasonPlaceholder')" />
          <div class="grid grid-cols-2 gap-1.5">
            <DreamButton
              v-if="!isGroup"
              variant="danger"
              :loading="submitting"
              @click="handleAttendanceMark('STUDENT_ABSENT')"
            >
              {{ t('m3b.drawer.markStudentAbsent') }}
            </DreamButton>
            <DreamButton
              variant="danger"
              :loading="submitting"
              @click="handleAttendanceMark('TEACHER_ABSENT')"
            >
              {{ t('m3b.drawer.markTeacherAbsent') }}
            </DreamButton>
            <DreamButton
              variant="secondary"
              :loading="submitting"
              @click="handleAttendanceMark('TEACHER_LATE')"
            >
              {{ t('m3b.drawer.markTeacherLate') }}
            </DreamButton>
            <DreamButton
              variant="secondary"
              :loading="submitting"
              @click="handleAttendanceMark('TEACHER_EARLY_LEAVE')"
            >
              {{ t('m3b.drawer.markTeacherEarly') }}
            </DreamButton>
            <DreamButton
              variant="secondary"
              class="col-span-2"
              :loading="submitting"
              @click="handleAttendanceMark('RESTORE_NORMAL')"
            >
              {{ t('m3b.drawer.restoreNormal') }}
            </DreamButton>
          </div>
        </div>

        <!-- Change Student Panel (1v1 only) -->
        <div
          v-if="activePanel === 'CHANGE_STUDENT' && !isGroup"
          class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
        >
          <DreamDrawerSelect
            v-model="targetStudentId"
            variant="field"
            :options="activeStudentOptions"
            :label="t('m3b.drawer.targetStudent')"
            :placeholder="t('m3b.drawer.targetStudent')"
            :title="t('m3b.drawer.targetStudent')"
            :search-hint="studentSearchHint"
            :search-loading="studentSearchLoading"
            :search-placeholder="t('orders.studentSearchPlaceholder')"
            searchable
            remote-search
            @search="handleStudentSearch"
          />
          <label class="flex cursor-pointer items-center gap-2 text-[12px] font-medium text-slate-700">
            <input
              v-model="isCrossFamily"
              type="checkbox"
              class="h-4 w-4 rounded border-slate-300 text-indigo-600"
            />
            <span>{{ t('m3b.drawer.crossFamilyCheckbox') }}</span>
          </label>
          <DreamFormInput
            v-if="isCrossFamily"
            v-model="crossFamilyNote"
            :label="t('m3b.drawer.crossFamilyNote')"
            :placeholder="t('m3b.drawer.reasonPlaceholder')"
          />
          <DreamButton
            variant="primary"
            block
            :disabled="!targetStudentId"
            :loading="submitting"
            @click="handleChangeStudent()"
          >
            {{ t('m3b.drawer.submit') }}
          </DreamButton>
        </div>

        <!-- Anomaly Refund Panel -->
        <div
          v-if="activePanel === 'ANOMALY_REFUND'"
          class="space-y-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3"
        >
          <div class="text-[13px] font-bold text-rose-900">
            {{ t('dispatch.sheet.anomalyRefundTitle') }}
          </div>
          <p class="text-[12px] text-rose-800">
            {{ t('dispatch.sheet.anomalyRefundHint') }}
          </p>
          <div class="space-y-1">
            <div class="text-[12px] font-bold text-slate-700">
              {{ t('dispatch.sheet.responsibilityLabel') }}
            </div>
            <div class="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                :class="[
                  'rounded-lg border px-2.5 py-2 text-[12px] font-semibold',
                  anomalyResponsibility === 'TEACHER'
                    ? 'border-rose-500 bg-white text-rose-900'
                    : 'border-slate-200 bg-white text-slate-700',
                ]"
                @click="anomalyResponsibility = 'TEACHER'"
              >
                {{ t('dispatch.sheet.respTeacher') }}
              </button>
              <button
                v-if="isAdmin"
                type="button"
                :class="[
                  'rounded-lg border px-2.5 py-2 text-[12px] font-semibold',
                  anomalyResponsibility === 'PLATFORM'
                    ? 'border-indigo-500 bg-white text-indigo-900'
                    : 'border-slate-200 bg-white text-slate-700',
                ]"
                @click="anomalyResponsibility = 'PLATFORM'"
              >
                {{ t('dispatch.sheet.respPlatform') }}
              </button>
            </div>
          </div>
          <DreamFormInput
            v-model="reasonDraft"
            :placeholder="t('dispatch.sheet.anomalyReasonPlaceholder')"
          />
          <DreamButton
            variant="danger"
            block
            :loading="submitting"
            @click="handleAnomalyRefund"
          >
            {{ t('dispatch.sheet.confirmAnomalyRefund') }}
          </DreamButton>
        </div>
      </template>
    </div>

    <!-- Cross High-Tier Warning Modal (>= +2 tiers) -->
    <DreamModal
      v-model:visible="highTierConfirmVisible"
      :title="t('m3b.drawer.highTierWarningTitle')"
    >
      <p class="text-[13px] leading-relaxed text-slate-700">
        {{ t('m3b.drawer.highTierWarningDesc') }}
      </p>
      <template #footer>
        <div class="flex gap-2">
          <DreamButton
            variant="secondary"
            class="flex-1"
            @click="highTierConfirmVisible = false"
          >
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-1"
            :loading="submitting"
            @click="submitOneStepSub(true)"
          >
            {{ t('common.confirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <DreamModal
      v-model:visible="unscheduleConfirmVisible"
      :title="t('m3b.drawer.confirmUnscheduleTitle')"
      :subtitle="t('m3b.drawer.confirmUnscheduleDesc')"
    >
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <DreamButton variant="secondary" @click="unscheduleConfirmVisible = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton variant="danger" :loading="submitting" @click="handleUnschedule()">
            {{ t('m3b.drawer.confirmUnscheduleBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <PostStartConfirmModal
      v-model:visible="postStartVisible"
      :minutes-since-start="postStartMinutes"
      :loading="postStartLoading"
      :error-message="postStartError"
      @confirm="handlePostStartConfirm"
      @cancel="handlePostStartCancel"
    />
  </DreamBottomSheet>
</template>
