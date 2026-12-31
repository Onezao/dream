<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  DreamButton,
  DreamDrawerSelect,
  DreamFormInput,
  DreamFormTextarea,
  DreamModal,
  type DreamSelectOption,
} from '../ui';
import {
  changeStudent,
  getStudentRecentChangeStats,
  getTeacherLeaveHandoffContext,
  markAttendanceException,
  moveSameTeacher,
  releasePendingTimeslot,
  releasePendingTimeslots,
  resumeTeacherLeave,
  submitOneOnOneLeave,
  submitTeacherLeave,
  type AttendanceExceptionAction,
  type StudentRecentChangeStatsResponse,
  type TeacherLeaveDaySlotItem,
  type TeacherLeaveHandoffTarget,
  type Under3hDisposition,
} from '../../api/attendance';
import {
  assignSubstitutionTicket,
  executeOneStepSubstitution,
  getSubstitutionCandidates,
  pauseGroupTimeslots,
  revokeSubstitutionTicket,
  type CandidateTeacherRankedItem,
  type UnavailableCandidateTeacherItem,
} from '../../api/substitution';
import {
  searchSchedulingStudentCandidates,
  unscheduleTimeslot,
} from '../../api/scheduling';
import { executeAnomalyRefund, type AnomalyResponsibility } from '../../api/finance';
import {
  getTeacherWeekGrid,
  type CalendarGridCellDto,
} from '../../api/calendar';
import MonitorContactSheet from '../workspace/MonitorContactSheet.vue';
import PostStartConfirmModal from './PostStartConfirmModal.vue';
import ConsecutiveLessonsBar, { type ConsecutiveLessonItem } from './ConsecutiveLessonsBar.vue';
import { parseApiFormError } from '../../utils/apiError';
import {
  extractPostStartConfirmDetails,
  isSlotExpiredUtc8,
} from '../../utils/slotExpiry';
import { extractPrivacyConfirmWords } from '../../api/classesCourseware';
import { hasLessonStarted } from '../../utils/todayDispatch';
import {
  buildHandoffNotePayload,
  filterHandoffTargetsBySlots,
  handoffDraftKey,
  mergeConfirmMatchedWords,
  upsertHandoffDraft,
  type HandoffDraftContent,
} from '../../utils/leaveHandoff';
import { resolveParentLessonActions } from '../../utils/parentLessonActions';
import { getUtc8TodayIso } from '../../utils/availabilityBoard';
import {
  computeInlineMoveSlots,
  filterContiguousPendingCells,
  getWeekStartDatesCovering14Days,
} from '../../utils/sameTeacherMoveSlots';

const props = defineProps<{
  timeslotId?: string | null;
  timeslotIds?: string[];
  consecutiveCells?: CalendarGridCellDto[];
  lessonDate: string;
  slotStartAt: string;
  teacherId?: string | null;
  originalTeacherId?: string | null;
  studentProfileId?: string | null;
  studentNickname?: string | null;
  isGroup?: boolean;
  slotEndAt?: string | null;
  showViewCalendarLink?: boolean;
  isParentOnly?: boolean;
  isTeacherOnly?: boolean;
  isStaff?: boolean;
  isAdmin?: boolean;
  isReadOnly?: boolean;
  studentOptions?: DreamSelectOption[];
  leaveState?: 'NONE' | 'PENDING_REASSIGN' | null;
  ticketId?: string | null;
  monitorProfileId?: string | null;
  monitorWechatQrKey?: string | null;
  monitorName?: string | null;
  status?: string | null;
  lessonStartAt?: string | null;
  serverNowMs?: number;
  canAnomalyRefund?: boolean;
  attendanceMark?: string | null;
  isNearUnder3h?: boolean;
  isCrossGroupRescue?: boolean;
  myMonitorProfileId?: string | null;
  canGridMove?: boolean;
  color?: string | null;
}>();

const emit = defineEmits<{
  done: [];
  error: [message: string];
  startGridMove: [payload: { timeslotIds: string[]; isGroup: boolean; count: number }];
  viewCalendar: [payload: { teacherId: string; lessonDate: string }];
  openCalendarWeek: [payload: { teacherId: string; lessonDate: string }];
}>();

const { t } = useI18n();

type ActivePanel =
  | 'NONE'
  | 'LEAVE_1V1'
  | 'MOVE'
  | 'CHANGE_STUDENT'
  | 'TEACHER_LEAVE'
  | 'ONE_STEP_SUB'
  | 'ATTENDANCE'
  | 'PARENT_SWITCH_TEACHER'
  | 'REVOKE_SUB'
  | 'ANOMALY_REFUND';

const activePanel = ref<ActivePanel>('NONE');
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
): boolean {
  if (!alreadyConfirmed) {
    const details = extractPostStartConfirmDetails(err);
    if (details) {
      postStartMinutes.value = details.minutesSinceStart;
      postStartError.value = '';
      pendingPostStartRetry = retry;
      postStartVisible.value = true;
      return true;
    }
  }
  const summary = parseApiFormError(err).summary;
  if (alreadyConfirmed) {
    postStartError.value = summary;
  } else {
    emit('error', summary);
  }
  return false;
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

// 1v1 Leave
const under3hDisposition = ref<Under3hDisposition>('LENIENT_RETURN');
const reasonDraft = ref('');
const studentChangeStats = ref<StudentRecentChangeStatsResponse | null>(null);
const studentChangeStatsLoading = ref(false);
let studentStatsRequestToken = 0;

// Same-teacher move
const targetDate = ref('');
const targetSlot = ref('');

// Change student
const targetStudentId = ref('');
const studentSearchQuery = ref('');
const remoteStudentOptions = ref<DreamSelectOption[]>([]);
const studentSearchLoading = ref(false);
const isCrossFamily = ref(false);
const crossFamilyNote = ref('');

// Anomaly refund
const anomalyResponsibility = ref<AnomalyResponsibility>('TEACHER');

// Consecutive 2~4 slots selection
const selectedTimeslotIds = ref<string[]>([]);

const started = computed(() => {
  const nowMs = props.serverNowMs ?? Date.now();
  if (props.lessonStartAt) {
    const startMs = Date.parse(props.lessonStartAt);
    if (!Number.isNaN(startMs)) return nowMs >= startMs;
  }
  return hasLessonStarted(props.lessonDate, props.slotStartAt, nowMs);
});

const isScheduled = computed(() => !props.status || props.status === 'SCHEDULED');
const isSubbed = computed(
  () => props.color === 'BLUE_SUBBED' || props.color === 'PURPLE_SUB_COVER'
);

const isOwnOwner = computed(() => {
  if (props.isAdmin) return true;
  if (!props.myMonitorProfileId || !props.monitorProfileId) return true;
  return props.monitorProfileId === props.myMonitorProfileId;
});

const isCrossOther = computed(
  () =>
    Boolean(props.isStaff) &&
    !props.isAdmin &&
    Boolean(props.myMonitorProfileId) &&
    Boolean(props.monitorProfileId) &&
    props.monitorProfileId !== props.myMonitorProfileId
);

const isCrossRescue = computed(
  () => isCrossOther.value && Boolean(props.isCrossGroupRescue) && !started.value
);

const isCrossReadonly = computed(() => isCrossOther.value && !isCrossRescue.value);

const isStaffPendingReassign = computed(
  () =>
    Boolean(props.isStaff) &&
    !isCrossReadonly.value &&
    props.leaveState === 'PENDING_REASSIGN' &&
    isScheduled.value &&
    !started.value
);

const isStreamlinedStaffDrawer = computed(
  () =>
    Boolean(props.isStaff) &&
    !isCrossReadonly.value &&
    !isStaffPendingReassign.value &&
    !props.isParentOnly &&
    !props.isTeacherOnly &&
    Boolean(props.timeslotId)
);

const consecutiveBarItems = computed<ConsecutiveLessonItem[]>(() =>
  selectableCells.value
    .filter((c): c is CalendarGridCellDto & { timeslotId: string } => Boolean(c.timeslotId))
    .map((c) => ({
      id: c.timeslotId,
      startHm: c.slotStartAt,
      endHm: c.slotEndAt,
      statusLabel: c.isNearUnder3h
        ? '⚡ <3h'
        : c.leaveState === 'PENDING_REASSIGN'
          ? t('m3b.drawer.pendingSlotStatusTag')
          : t(`dispatch.statuses.${c.status || 'SCHEDULED'}`),
    }))
);

function handleConsecutiveSelectionUpdate(ids: string[]): void {
  if (ids.length > 0) {
    selectedTimeslotIds.value = ids;
  }
}

const activePanelSupportsMultiSlot = computed(() =>
  ['LEAVE_1V1', 'ONE_STEP_SUB', 'REVOKE_SUB', 'MOVE', 'TEACHER_LEAVE'].includes(activePanel.value)
);

const activePanelTitle = computed(() => {
  switch (activePanel.value) {
    case 'LEAVE_1V1':
      return t('dispatch.sheet.btnProxyStudentLeave', {
        name: props.studentNickname || t('dispatch.studentFallback'),
      });
    case 'MOVE':
      return t('m3b.drawer.sameTeacherMove');
    case 'CHANGE_STUDENT':
      return t('m3b.drawer.changeStudent');
    case 'TEACHER_LEAVE':
      return t('m3b.drawer.teacherBatchLeave');
    case 'ONE_STEP_SUB':
      return t('m3b.drawer.oneStepSub');
    case 'REVOKE_SUB':
      return t('dispatch.sheet.btnRevokeSub');
    case 'ATTENDANCE':
      return t('m3b.drawer.attendanceMark');
    case 'ANOMALY_REFUND':
      return t('dispatch.sheet.btnAnomalyRefund');
    default:
      return '';
  }
});

const hasStreamlinedSecondaryActions = computed(() => {
  if (isScheduled.value) {
    const hasChangeStudent = !props.isGroup && !isCrossRescue.value;
    const hasTeacherLeave = Boolean(props.teacherId);
    const hasAttendance = started.value && !props.isGroup;
    return hasChangeStudent || hasTeacherLeave || hasAttendance;
  }
  if (started.value) {
    return !props.isGroup || Boolean(props.canAnomalyRefund);
  }
  return false;
});

const resolvedMoveTeacherId = computed(
  () => props.originalTeacherId || props.teacherId || ''
);

const selectableCells = computed<CalendarGridCellDto[]>(() => {
  const cells = props.consecutiveCells ?? [];
  if (cells.length === 0) return [];
  if (isStaffPendingReassign.value) {
    return filterContiguousPendingCells(
      cells,
      props.timeslotId,
      isCrossRescue.value
        ? (c) => Boolean(c.isNearUnder3h) || c.timeslotId === props.timeslotId
        : undefined
    );
  }
  if (isCrossRescue.value) {
    return cells.filter((c) => c.isNearUnder3h || c.timeslotId === props.timeslotId);
  }
  return cells;
});

const effectiveTimeslotIds = computed<string[]>(() => {
  if (selectedTimeslotIds.value.length > 0) return selectedTimeslotIds.value;
  if (props.timeslotIds && props.timeslotIds.length > 0) return props.timeslotIds;
  return props.timeslotId ? [props.timeslotId] : [];
});

watch(
  () => [props.timeslotId, props.timeslotIds, props.consecutiveCells, isStaffPendingReassign.value] as const,
  ([tsId, tsIds, , pendingMode]) => {
    activePanel.value = 'NONE';
    reasonDraft.value = '';
    targetStudentId.value = '';
    studentSearchQuery.value = '';
    remoteStudentOptions.value = [];
    if (pendingMode && selectableCells.value.length > 0) {
      selectedTimeslotIds.value = selectableCells.value
        .map((c) => c.timeslotId)
        .filter((id): id is string => Boolean(id));
    } else if (tsIds && tsIds.length > 0) {
      selectedTimeslotIds.value = [...tsIds];
    } else if (tsId) {
      selectedTimeslotIds.value = [tsId];
    } else {
      selectedTimeslotIds.value = [];
    }
  },
  { immediate: true }
);

function selectConsecutiveCount(count: number): void {
  const slice = selectableCells.value
    .slice(0, count)
    .map((c) => c.timeslotId)
    .filter((id): id is string => Boolean(id));
  if (slice.length > 0) {
    selectedTimeslotIds.value = slice;
  }
}

function toggleConsecutiveSlot(tsId: string): void {
  if (selectedTimeslotIds.value.includes(tsId)) {
    if (selectedTimeslotIds.value.length <= 1) return;
    selectedTimeslotIds.value = selectedTimeslotIds.value.filter((id) => id !== tsId);
  } else {
    const ordered = selectableCells.value
      .map((c) => c.timeslotId)
      .filter((id): id is string => Boolean(id));
    const nextSet = new Set([...selectedTimeslotIds.value, tsId]);
    selectedTimeslotIds.value = ordered.filter((id) => nextSet.has(id));
  }
}

const hoursToStart = computed<number | null>(() => {
  if (!props.lessonDate || !props.slotStartAt) return null;
  const ms = Date.parse(`${props.lessonDate}T${props.slotStartAt}:00+08:00`);
  if (Number.isNaN(ms)) return null;
  return (ms - (props.serverNowMs ?? Date.now())) / 3600_000;
});

const isWithin3hKnown = computed(
  () => Boolean(props.isNearUnder3h) || (hoursToStart.value !== null && hoursToStart.value < 3)
);
const showUnder3hRadio = computed(
  () => Boolean(props.isNearUnder3h) || hoursToStart.value === null || hoursToStart.value < 3
);

// Parent self-service thresholds & monitor QR
const parentContactVisible = ref(false);
const parentCandidates = ref<CandidateTeacherRankedItem[]>([]);
const parentCandidatesLoaded = ref(false);
const parentCandidatesError = ref(false);
const parentSelectedSubTeacherId = ref('');
const parentLoadingCandidates = ref(false);
const parentReturnConfirmVisible = ref(false);
let parentCandidatesRequestToken = 0;

const isPendingParentLesson = computed(
  () => props.leaveState === 'PENDING_REASSIGN' && Boolean(props.ticketId)
);

const parentActions = computed(() =>
  resolveParentLessonActions({
    hoursToStart: hoursToStart.value,
    isGroup: Boolean(props.isGroup),
    leaveState: props.leaveState ?? 'NONE',
    hasPendingTicket: Boolean(props.ticketId),
  })
);

const sameTierParentCandidates = computed(() =>
  parentCandidates.value.filter((candidate) => candidate.tierDelta === 0)
);

// Teacher batch leave
const selectedLeaveSlots = ref<string[]>([]);
const daySlots = ref<TeacherLeaveDaySlotItem[]>([]);
const teacherLeaveSubmitted = ref(false);
const handoffTargets = ref<TeacherLeaveHandoffTarget[]>([]);
const handoffDrafts = ref<Record<string, HandoffDraftContent>>({});
const handoffLoading = ref(false);
const handoffError = ref('');
const handoffStudentNoteOpen = ref<Record<string, boolean>>({});
const handoffPrivacyConfirmVisible = ref(false);
const handoffPrivacyMatchedWords = ref<string[]>([]);
let handoffRequestToken = 0;

function slotTimeToMinutes(hm: string): number {
  const [hStr, mStr] = hm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return -1;
  return h * 60 + m;
}

function isLeaveSlotsSpanValid(slots: string[]): boolean {
  if (slots.length === 0 || slots.length > 12) return false;
  const mins = slots.map(slotTimeToMinutes).filter((v) => v >= 0);
  if (mins.length !== slots.length) return false;
  const minVal = Math.min(...mins);
  const maxVal = Math.max(...mins);
  return maxVal - minVal + 30 <= 360;
}

const leaveSlotsSpanError = computed(() => {
  if (selectedLeaveSlots.value.length === 0) return false;
  return !isLeaveSlotsSpanValid(selectedLeaveSlots.value);
});

function isDaySlotDisabled(slot: TeacherLeaveDaySlotItem): boolean {
  if (slot.status === 'REST' || slot.status === 'LOCKED') return true;
  if (slot.status !== 'BOOKED') {
    const nowMs = props.serverNowMs ?? Date.now();
    return isSlotExpiredUtc8(props.lessonDate, slot.slotStartAt, nowMs);
  }
  return false;
}

function toggleLeaveSlot(slotStartAt: string): void {
  if (selectedLeaveSlots.value.includes(slotStartAt)) {
    selectedLeaveSlots.value = selectedLeaveSlots.value.filter((s) => s !== slotStartAt);
  } else {
    selectedLeaveSlots.value = [...selectedLeaveSlots.value, slotStartAt].sort();
  }
}

const visibleHandoffTargets = computed(() =>
  filterHandoffTargetsBySlots(handoffTargets.value, selectedLeaveSlots.value)
);

// One-step substitution
const subMode = ref<'ASSIGN' | 'LEAVE_ONLY' | 'GROUP_PAUSE'>('ASSIGN');
const subAttribution = ref<'TEACHER_REASON' | 'ADMIN_ADJUST'>('TEACHER_REASON');
const candidateKeyword = ref('');
const candidates = ref<CandidateTeacherRankedItem[]>([]);
const unavailableCandidates = ref<UnavailableCandidateTeacherItem[]>([]);
const selectedSubTeacherId = ref('');
const loadingCandidates = ref(false);
const candidatesLoadedOnce = ref(false);
const candidatesLoadError = ref(false);
const showUnavailableCandidates = ref(false);
const highTierConfirmVisible = ref(false);
let subCandidatesRequestToken = 0;
let lastLoadedSubKey = '';

// Unified 3-tab state for staff PENDING_REASSIGN drawer
type PendingReassignTab = 'ASSIGN' | 'MOVE' | 'RELEASE';
const pendingTab = ref<PendingReassignTab>('ASSIGN');
const showManualMoveInputs = ref(false);
const moveGridLoading = ref(false);
const moveGridError = ref(false);
const moveGridCells = ref<CalendarGridCellDto[]>([]);
const moveServerNowMs = ref<number | null>(null);
const moveGridCache = new Map<string, { cells: CalendarGridCellDto[]; serverNowMs: number }>();
let moveGridRequestToken = 0;

const effectiveMoveNowMs = computed(
  () => moveServerNowMs.value ?? props.serverNowMs ?? Date.now()
);
const moveTodayUtc8 = computed(() => getUtc8TodayIso(effectiveMoveNowMs.value));

const inlineMoveDateGroups = computed(() => {
  if (!isStaffPendingReassign.value) return [];
  return computeInlineMoveSlots({
    cells: moveGridCells.value,
    count: Math.max(1, effectiveTimeslotIds.value.length),
    isGroup: Boolean(props.isGroup),
    nowMs: effectiveMoveNowMs.value,
    todayUtc8: moveTodayUtc8.value,
    maxDays: 14,
  });
});

const selectedMoveSlotEnd = computed(() => {
  if (!targetDate.value || !targetSlot.value) return '';
  const group = inlineMoveDateGroups.value.find((g) => g.lessonDate === targetDate.value);
  return group?.slots.find((s) => s.startTime === targetSlot.value)?.endTime ?? '';
});

const selectedCandidate = computed(() =>
  candidates.value.find((c) => c.teacherId === selectedSubTeacherId.value) ?? null
);

function resetHandoffState(): void {
  handoffRequestToken += 1;
  daySlots.value = [];
  teacherLeaveSubmitted.value = false;
  handoffTargets.value = [];
  handoffDrafts.value = {};
  handoffLoading.value = false;
  handoffError.value = '';
  handoffStudentNoteOpen.value = {};
  handoffPrivacyConfirmVisible.value = false;
  handoffPrivacyMatchedWords.value = [];
}

function targetDraftKey(target: TeacherLeaveHandoffTarget): string {
  return handoffDraftKey(target.targetType, target.targetId);
}

function getHandoffDraft(key: string): HandoffDraftContent {
  return handoffDrafts.value[key] ?? { processNote: '', studentNote: '' };
}

function updateHandoffDraft(key: string, patch: Partial<HandoffDraftContent>): void {
  handoffDrafts.value = upsertHandoffDraft(handoffDrafts.value, key, patch);
}

function toggleStudentNote(key: string): void {
  handoffStudentNoteOpen.value[key] = !handoffStudentNoteOpen.value[key];
}

async function loadHandoffContext(teacherId: string, lessonDate: string): Promise<void> {
  const token = (handoffRequestToken += 1);
  handoffLoading.value = true;
  handoffError.value = '';
  handoffTargets.value = [];
  handoffDrafts.value = {};
  handoffStudentNoteOpen.value = {};
  try {
    const result = await getTeacherLeaveHandoffContext({ teacherId, lessonDate });
    if (token !== handoffRequestToken) return;
    const drafts: Record<string, HandoffDraftContent> = {};
    for (const target of result.targets) {
      drafts[handoffDraftKey(target.targetType, target.targetId)] = {
        processNote: '',
        studentNote: '',
      };
    }
    daySlots.value = result.daySlots ?? [];
    handoffTargets.value = result.targets;
    handoffDrafts.value = drafts;
  } catch {
    if (token !== handoffRequestToken) return;
    daySlots.value = [];
    handoffTargets.value = [];
    handoffDrafts.value = {};
    handoffStudentNoteOpen.value = {};
    handoffError.value = t('m3b.drawer.handoffLoadFailed');
  } finally {
    if (token === handoffRequestToken) {
      handoffLoading.value = false;
    }
  }
}

watch(
  () => [props.timeslotId, props.lessonDate, props.slotStartAt, isStaffPendingReassign.value],
  () => {
    activePanel.value = 'NONE';
    reasonDraft.value = '';
    targetDate.value = isStaffPendingReassign.value ? '' : props.lessonDate;
    targetSlot.value = isStaffPendingReassign.value ? '' : props.slotStartAt;
    targetStudentId.value = '';
    isCrossFamily.value = false;
    crossFamilyNote.value = '';
    selectedLeaveSlots.value = props.slotStartAt ? [props.slotStartAt] : [];
    resetHandoffState();
    subMode.value = 'ASSIGN';
    subAttribution.value = 'TEACHER_REASON';
    pendingTab.value = 'ASSIGN';
    candidateKeyword.value = '';
    candidates.value = [];
    unavailableCandidates.value = [];
    selectedSubTeacherId.value = '';
    candidatesLoadedOnce.value = false;
    candidatesLoadError.value = false;
    showUnavailableCandidates.value = false;
    showManualMoveInputs.value = false;
    subCandidatesRequestToken += 1;
    lastLoadedSubKey = '';
    moveGridRequestToken += 1;
    moveGridLoading.value = false;
    moveGridError.value = false;
    moveGridCells.value = [];
    moveServerNowMs.value = null;
    moveGridCache.clear();
    studentChangeStats.value = null;
    studentChangeStatsLoading.value = false;
    studentStatsRequestToken += 1;
    highTierConfirmVisible.value = false;
    parentContactVisible.value = false;
    parentCandidates.value = [];
    parentCandidatesLoaded.value = false;
    parentCandidatesError.value = false;
    parentSelectedSubTeacherId.value = '';
    parentLoadingCandidates.value = false;
    parentCandidatesRequestToken += 1;
    parentReturnConfirmVisible.value = false;
  },
  { immediate: true }
);

watch(
  () => [activePanel.value, props.teacherId, props.lessonDate] as const,
  ([panel, teacherId, lessonDate]) => {
    if (panel !== 'TEACHER_LEAVE' || !teacherId || !lessonDate) {
      resetHandoffState();
      return;
    }
    void loadHandoffContext(teacherId, lessonDate);
  }
);

async function loadStudentChangeStats(studentProfileId: string): Promise<void> {
  const token = (studentStatsRequestToken += 1);
  studentChangeStatsLoading.value = true;
  try {
    const res = await getStudentRecentChangeStats(studentProfileId);
    if (token !== studentStatsRequestToken) return;
    studentChangeStats.value = res;
  } catch {
    if (token !== studentStatsRequestToken) return;
    studentChangeStats.value = null;
  } finally {
    if (token === studentStatsRequestToken) {
      studentChangeStatsLoading.value = false;
    }
  }
}

watch(
  () => [activePanel.value, isWithin3hKnown.value, props.studentProfileId, props.isParentOnly] as const,
  ([panel, under3h, studentProfileId, isParentOnly]) => {
    if (panel === 'LEAVE_1V1' && !isParentOnly && under3h && studentProfileId) {
      void loadStudentChangeStats(studentProfileId);
    } else {
      studentStatsRequestToken += 1;
      studentChangeStats.value = null;
      studentChangeStatsLoading.value = false;
    }
  }
);

function openPanel(panel: ActivePanel): void {
  emit('error', '');
  activePanel.value = activePanel.value === panel ? 'NONE' : panel;
}

async function handleOneOnOneLeave(confirmPostStart = false): Promise<void> {
  if (effectiveTimeslotIds.value.length === 0) return;
  submitting.value = true;
  emit('error', '');
  try {
    await submitOneOnOneLeave({
      timeslotIds: effectiveTimeslotIds.value,
      under3hDisposition:
        props.isParentOnly || !showUnder3hRadio.value ? undefined : under3hDisposition.value,
      reason: reasonDraft.value.trim() || undefined,
      ...(confirmPostStart ? { confirmPostStart: true } : {}),
    });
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

function handleMoveButtonClick(): void {
  if (props.canGridMove && effectiveTimeslotIds.value.length > 0) {
    emit('startGridMove', {
      timeslotIds: effectiveTimeslotIds.value,
      isGroup: Boolean(props.isGroup),
      count: effectiveTimeslotIds.value.length,
    });
    return;
  }
  openPanel('MOVE');
}

async function handleSameTeacherMove(confirmPostStart = false): Promise<void> {
  if (effectiveTimeslotIds.value.length === 0) return;
  submitting.value = true;
  emit('error', '');
  try {
    await moveSameTeacher({
      timeslotIds: effectiveTimeslotIds.value,
      targetLessonDate: targetDate.value.trim(),
      targetSlotStartAt: targetSlot.value.trim(),
      reason: reasonDraft.value.trim() || undefined,
      ...(confirmPostStart ? { confirmPostStart: true } : {}),
    });
    emit('done');
  } catch (err: unknown) {
    handlePotentialPostStartError(
      err,
      () => handleSameTeacherMove(true),
      confirmPostStart
    );
  } finally {
    submitting.value = false;
  }
}

async function handleStudentSearch(q: string): Promise<void> {
  studentSearchQuery.value = q;
  const trimmed = q.trim();
  if (trimmed.length < 3) {
    remoteStudentOptions.value = [];
    return;
  }
  studentSearchLoading.value = true;
  try {
    const res = await searchSchedulingStudentCandidates({
      q: trimmed,
      lessonDate: props.lessonDate,
      slotStartAt: props.slotStartAt,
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
  if (!props.timeslotId || !targetStudentId.value) return;
  submitting.value = true;
  emit('error', '');
  try {
    await changeStudent({
      timeslotId: props.timeslotId,
      targetStudentProfileId: targetStudentId.value,
      crossFamilyNote: isCrossFamily.value ? crossFamilyNote.value.trim() || undefined : undefined,
      ...(confirmPostStart ? { confirmPostStart: true } : {}),
    });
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

async function submitTeacherLeaveRequest(
  confirmWords: string[] = [],
  confirmPostStart = false
): Promise<void> {
  if (!props.teacherId) return;
  const slots = selectedLeaveSlots.value;
  if (!isLeaveSlotsSpanValid(slots)) {
    emit('error', t('m3b.drawer.batchLeaveSpanExceeded'));
    return;
  }

  submitting.value = true;
  emit('error', '');
  try {
    const handoffNotes = buildHandoffNotePayload(
      visibleHandoffTargets.value.map((target) => {
        const key = targetDraftKey(target);
        const draft = getHandoffDraft(key);
        return {
          targetType: target.targetType,
          targetKey: target.targetId,
          processNote: draft.processNote,
          studentNote: draft.studentNote,
          ...(target.targetType === 'CLASS' && confirmWords.length > 0
            ? { confirmMatchedWords: confirmWords }
            : {}),
        };
      })
    );

    await submitTeacherLeave({
      teacherId: props.teacherId,
      lessonDate: props.lessonDate,
      slotStartAts: slots,
      reason: reasonDraft.value.trim() || 'Leave',
      handoffNotes: handoffNotes.length > 0 ? handoffNotes : undefined,
      ...(confirmPostStart ? { confirmPostStart: true } : {}),
    });
    handoffPrivacyConfirmVisible.value = false;
    handoffPrivacyMatchedWords.value = [];
    teacherLeaveSubmitted.value = true;
  } catch (err: unknown) {
    const matchedWords = extractPrivacyConfirmWords(err);
    if (matchedWords !== null) {
      handoffPrivacyMatchedWords.value = mergeConfirmMatchedWords(
        confirmWords,
        matchedWords
      );
      handoffPrivacyConfirmVisible.value = true;
      return;
    }
    handlePotentialPostStartError(
      err,
      () => submitTeacherLeaveRequest(confirmWords, true),
      confirmPostStart
    );
  } finally {
    submitting.value = false;
  }
}

async function handleTeacherBatchLeave(): Promise<void> {
  await submitTeacherLeaveRequest();
}

async function handleHandoffPrivacyConfirm(): Promise<void> {
  await submitTeacherLeaveRequest([...handoffPrivacyMatchedWords.value]);
}

async function handleResumeTeacherLeave(): Promise<void> {
  if (!props.teacherId) return;
  const slots = selectedLeaveSlots.value;
  submitting.value = true;
  emit('error', '');
  try {
    await resumeTeacherLeave({
      teacherId: props.teacherId,
      lessonDate: props.lessonDate,
      slotStartAts: slots.length > 0 ? slots : [props.slotStartAt],
    });
    emit('done');
  } catch (err: unknown) {
    emit('error', parseApiFormError(err).summary);
  } finally {
    submitting.value = false;
  }
}

async function loadSubCandidates(force = false): Promise<void> {
  if (effectiveTimeslotIds.value.length === 0) return;
  const requestKey = `${[...effectiveTimeslotIds.value].sort().join(',')}|${candidateKeyword.value.trim()}`;
  if (!force && requestKey === lastLoadedSubKey && candidatesLoadedOnce.value) {
    return;
  }
  const token = (subCandidatesRequestToken += 1);
  loadingCandidates.value = true;
  candidatesLoadError.value = false;
  emit('error', '');
  try {
    const res = await getSubstitutionCandidates({
      timeslotIds: effectiveTimeslotIds.value,
      keyword: candidateKeyword.value.trim() || undefined,
    });
    if (token !== subCandidatesRequestToken) return;
    candidates.value = res.candidates;
    unavailableCandidates.value = res.unavailableCandidates ?? [];
    candidatesLoadedOnce.value = true;
    lastLoadedSubKey = requestKey;
    if (
      selectedSubTeacherId.value &&
      !res.candidates.some((c) => c.teacherId === selectedSubTeacherId.value)
    ) {
      selectedSubTeacherId.value = '';
    }
  } catch (err: unknown) {
    if (token !== subCandidatesRequestToken) return;
    candidatesLoadError.value = true;
    emit('error', parseApiFormError(err).summary);
  } finally {
    if (token === subCandidatesRequestToken) {
      loadingCandidates.value = false;
    }
  }
}

async function loadInlineMoveGrids(force = false): Promise<void> {
  const teacherId = resolvedMoveTeacherId.value;
  if (!teacherId) {
    moveGridCells.value = [];
    moveGridError.value = false;
    return;
  }
  const nowMs = props.serverNowMs ?? Date.now();
  const todayUtc8 = getUtc8TodayIso(nowMs);
  const studentKey = !props.isGroup && props.studentProfileId ? props.studentProfileId : 'G';
  const cacheKey = `${teacherId}|${studentKey}|${todayUtc8}`;
  const cached = moveGridCache.get(cacheKey);
  if (!force && cached) {
    moveGridCells.value = cached.cells;
    moveServerNowMs.value = cached.serverNowMs;
    moveGridError.value = false;
    return;
  }

  const mondays = getWeekStartDatesCovering14Days(todayUtc8, 14);
  if (mondays.length === 0) {
    moveGridCells.value = [];
    return;
  }

  const token = (moveGridRequestToken += 1);
  moveGridLoading.value = true;
  moveGridError.value = false;
  try {
    const grids = await Promise.all(
      mondays.map((anchorDate) =>
        getTeacherWeekGrid({
          teacherId,
          anchorDate,
          ...(!props.isGroup && props.studentProfileId
            ? { studentProfileId: props.studentProfileId }
            : {}),
        })
      )
    );
    if (token !== moveGridRequestToken) return;
    const flattened = grids.flatMap((grid) =>
      grid.days.flatMap((day) => Object.values(day.cells))
    );
    const serverNow = grids[0]?.serverNowMs ?? nowMs;
    moveGridCache.set(cacheKey, { cells: flattened, serverNowMs: serverNow });
    moveGridCells.value = flattened;
    moveServerNowMs.value = serverNow;
  } catch {
    if (token !== moveGridRequestToken) return;
    moveGridError.value = true;
    moveGridCells.value = [];
  } finally {
    if (token === moveGridRequestToken) {
      moveGridLoading.value = false;
    }
  }
}

function selectPendingTab(tab: PendingReassignTab): void {
  emit('error', '');
  pendingTab.value = tab;
  if (tab === 'ASSIGN') {
    subMode.value = 'ASSIGN';
    subAttribution.value = 'TEACHER_REASON';
    void loadSubCandidates();
  } else if (tab === 'MOVE') {
    void loadInlineMoveGrids();
  }
}

function selectInlineMoveSlot(lessonDate: string, startTime: string): void {
  targetDate.value = lessonDate;
  targetSlot.value = startTime;
  showManualMoveInputs.value = false;
}

function toggleManualMoveInputs(): void {
  showManualMoveInputs.value = !showManualMoveInputs.value;
  if (showManualMoveInputs.value && !targetDate.value) {
    targetDate.value = props.lessonDate;
  }
}

function handleViewCalendar(): void {
  emit('viewCalendar', {
    teacherId: resolvedMoveTeacherId.value,
    lessonDate: props.lessonDate,
  });
}

function handleOpenMoveCalendar(): void {
  if (props.canGridMove) {
    handleMoveButtonClick();
    return;
  }
  emit('openCalendarWeek', {
    teacherId: resolvedMoveTeacherId.value,
    lessonDate: targetDate.value || props.lessonDate,
  });
}

async function handleReleasePendingSlots(): Promise<void> {
  if (effectiveTimeslotIds.value.length === 0) return;
  submitting.value = true;
  emit('error', '');
  try {
    await releasePendingTimeslots({
      timeslotIds: effectiveTimeslotIds.value,
      reason: reasonDraft.value.trim() || undefined,
    });
    emit('done');
  } catch (err: unknown) {
    emit('error', parseApiFormError(err).summary);
  } finally {
    submitting.value = false;
  }
}

async function handlePendingGroupPause(confirmPostStart = false): Promise<void> {
  if (effectiveTimeslotIds.value.length === 0) return;
  const reason = reasonDraft.value.trim();
  if (!reason) {
    emit('error', t('m3b.drawer.groupPauseReasonRequired'));
    return;
  }
  submitting.value = true;
  emit('error', '');
  try {
    await pauseGroupTimeslots({
      timeslotIds: effectiveTimeslotIds.value,
      reason,
      ...(confirmPostStart ? { confirmPostStart: true } : {}),
    });
    emit('done');
  } catch (err: unknown) {
    handlePotentialPostStartError(
      err,
      () => handlePendingGroupPause(true),
      confirmPostStart
    );
  } finally {
    submitting.value = false;
  }
}

async function submitPendingPrimaryAction(): Promise<void> {
  if (pendingTab.value === 'ASSIGN') {
    subMode.value = 'ASSIGN';
    subAttribution.value = 'TEACHER_REASON';
    await submitOneStepSub(false);
  } else if (pendingTab.value === 'MOVE') {
    await handleSameTeacherMove();
  } else if (props.isGroup) {
    await handlePendingGroupPause();
  } else {
    await handleReleasePendingSlots();
  }
}

watch(
  () => [isStaffPendingReassign.value, props.timeslotId, props.lessonDate] as const,
  ([pendingMode]) => {
    if (pendingMode && pendingTab.value === 'ASSIGN') {
      subMode.value = 'ASSIGN';
      subAttribution.value = 'TEACHER_REASON';
      void loadSubCandidates();
    }
  },
  { immediate: true }
);

watch(
  () => [...effectiveTimeslotIds.value].sort().join(','),
  () => {
    if (!isStaffPendingReassign.value) return;
    if (pendingTab.value === 'ASSIGN') {
      void loadSubCandidates();
    }
    if (
      targetDate.value &&
      targetSlot.value &&
      !showManualMoveInputs.value &&
      inlineMoveDateGroups.value.length > 0
    ) {
      const stillAvailable = inlineMoveDateGroups.value.some(
        (g) =>
          g.lessonDate === targetDate.value &&
          g.slots.some((s) => s.startTime === targetSlot.value)
      );
      if (!stillAvailable) {
        targetDate.value = '';
        targetSlot.value = '';
      }
    }
  }
);

async function loadParentCandidates(): Promise<void> {
  if (!props.timeslotId) return;
  const token = (parentCandidatesRequestToken += 1);
  parentLoadingCandidates.value = true;
  parentCandidatesLoaded.value = false;
  parentCandidatesError.value = false;
  parentSelectedSubTeacherId.value = '';
  emit('error', '');
  try {
    const res = await getSubstitutionCandidates({ timeslotIds: [props.timeslotId] });
    if (token !== parentCandidatesRequestToken) return;
    parentCandidates.value = res.candidates;
    parentCandidatesLoaded.value = true;
  } catch (err: unknown) {
    if (token !== parentCandidatesRequestToken) return;
    parentCandidatesError.value = true;
    emit('error', parseApiFormError(err).summary);
  } finally {
    if (token === parentCandidatesRequestToken) {
      parentLoadingCandidates.value = false;
    }
  }
}

function openParentSwitchPanel(): void {
  if (!parentActions.value.canSwitchTeacher) return;
  emit('error', '');
  activePanel.value = 'PARENT_SWITCH_TEACHER';
  void loadParentCandidates();
}

async function handleParentSwitchTeacher(confirmPostStart = false): Promise<void> {
  if (!props.ticketId || !parentSelectedSubTeacherId.value) return;
  submitting.value = true;
  emit('error', '');
  try {
    await assignSubstitutionTicket(props.ticketId, {
      subTeacherId: parentSelectedSubTeacherId.value,
      ...(confirmPostStart ? { confirmPostStart: true } : {}),
    });
    emit('done');
  } catch (err: unknown) {
    handlePotentialPostStartError(
      err,
      () => handleParentSwitchTeacher(true),
      confirmPostStart
    );
  } finally {
    submitting.value = false;
  }
}

async function handleParentReturnPending(): Promise<void> {
  if (!props.timeslotId) return;
  submitting.value = true;
  emit('error', '');
  try {
    await releasePendingTimeslot({ timeslotId: props.timeslotId });
    parentReturnConfirmVisible.value = false;
    emit('done');
  } catch (err: unknown) {
    emit('error', parseApiFormError(err).summary);
  } finally {
    submitting.value = false;
  }
}

async function submitOneStepSub(
  skipHighTierCheck = false,
  confirmPostStart = false
): Promise<void> {
  if (effectiveTimeslotIds.value.length === 0) return;
  if (subMode.value === 'GROUP_PAUSE') {
    const reason = reasonDraft.value.trim();
    if (!reason) {
      emit('error', t('m3b.drawer.groupPauseReasonRequired'));
      return;
    }
    submitting.value = true;
    emit('error', '');
    try {
      await pauseGroupTimeslots({
        timeslotIds: effectiveTimeslotIds.value,
        reason,
        ...(confirmPostStart ? { confirmPostStart: true } : {}),
      });
      emit('done');
    } catch (err: unknown) {
      handlePotentialPostStartError(
        err,
        () => submitOneStepSub(skipHighTierCheck, true),
        confirmPostStart
      );
    } finally {
      submitting.value = false;
    }
    return;
  }
  if (
    subMode.value === 'ASSIGN' &&
    !skipHighTierCheck &&
    selectedCandidate.value?.isCrossHighTier
  ) {
    highTierConfirmVisible.value = true;
    return;
  }

  submitting.value = true;
  highTierConfirmVisible.value = false;
  emit('error', '');
  try {
    await executeOneStepSubstitution({
      timeslotIds: effectiveTimeslotIds.value,
      mode: subMode.value,
      subTeacherId: subMode.value === 'ASSIGN' ? selectedSubTeacherId.value : undefined,
      attribution: subAttribution.value,
      reason: reasonDraft.value.trim() || 'Substitution',
      ...(confirmPostStart ? { confirmPostStart: true } : {}),
    });
    emit('done');
  } catch (err: unknown) {
    handlePotentialPostStartError(
      err,
      () => submitOneStepSub(true, true),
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
  emit('error', '');
  try {
    for (const tsId of effectiveTimeslotIds.value) {
      await unscheduleTimeslot(tsId, confirmPostStart ? { confirmPostStart: true } : undefined);
    }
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

async function handleRevokeSub(confirmPostStart = false): Promise<void> {
  if (!props.ticketId) return;
  submitting.value = true;
  emit('error', '');
  try {
    await revokeSubstitutionTicket(
      props.ticketId,
      reasonDraft.value.trim() || 'Revoke substitution',
      confirmPostStart ? { confirmPostStart: true } : undefined
    );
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

async function handleAnomalyRefund(): Promise<void> {
  if (!props.timeslotId) return;
  const reason = reasonDraft.value.trim();
  if (!reason) {
    emit('error', t('dispatch.sheet.anomalyReasonPlaceholder'));
    return;
  }
  submitting.value = true;
  emit('error', '');
  try {
    await executeAnomalyRefund({
      timeslotId: props.timeslotId,
      responsibility: props.isAdmin ? anomalyResponsibility.value : 'TEACHER',
      reason,
    });
    emit('done');
  } catch (err: unknown) {
    emit('error', parseApiFormError(err).summary);
  } finally {
    submitting.value = false;
  }
}

async function handleAttendanceMark(action: AttendanceExceptionAction): Promise<void> {
  if (!props.timeslotId) return;
  submitting.value = true;
  emit('error', '');
  try {
    await markAttendanceException({
      timeslotId: props.timeslotId,
      action,
      reason: reasonDraft.value.trim() || undefined,
    });
    emit('done');
  } catch (err: unknown) {
    emit('error', parseApiFormError(err).summary);
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div v-if="!isReadOnly" class="space-y-2 border-t border-slate-200 pt-3">
    <!-- Consecutive 2~4 slots quick selector (legacy/non-streamlined views) -->
    <div
      v-if="selectableCells.length > 1 && !isParentOnly && !isCrossReadonly && isScheduled && !isStreamlinedStaffDrawer"
      data-testid="m3b-consecutive-section"
      class="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5"
    >
      <div class="text-[12px] font-bold text-slate-800">
        {{
          t('dispatch.sheet.consecutiveLabel', {
            selected: effectiveTimeslotIds.length,
            total: selectableCells.length,
          })
        }}
      </div>
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="idx in selectableCells.length"
          :key="`m3b-consec-pill-${idx}`"
          type="button"
          :class="[
            'h-7 rounded-full px-2.5 text-[11px] font-bold transition',
            effectiveTimeslotIds.length === idx
              ? 'bg-slate-900 text-white'
              : 'border border-slate-200 bg-white text-slate-700',
          ]"
          @click="selectConsecutiveCount(idx)"
        >
          {{
            idx === 1
              ? t('dispatch.sheet.consecutiveSingle')
              : t('dispatch.sheet.consecutiveN', { n: idx })
          }}
        </button>
      </div>
      <div class="space-y-1">
        <label
          v-for="c in selectableCells"
          :key="`m3b-consec-row-${c.timeslotId}`"
          class="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px]"
        >
          <span class="flex items-center gap-2 font-mono font-semibold text-slate-800">
            <input
              type="checkbox"
              :checked="Boolean(c.timeslotId && effectiveTimeslotIds.includes(c.timeslotId))"
              class="h-4 w-4 rounded border-slate-300 text-indigo-600"
              @change="c.timeslotId && toggleConsecutiveSlot(c.timeslotId)"
            />
            <span>{{ c.slotStartAt }}-{{ c.slotEndAt }}</span>
          </span>
          <span class="text-[11px] font-medium text-slate-600">
            {{
              c.isNearUnder3h
                ? '⚡ <3h'
                : c.leaveState === 'PENDING_REASSIGN'
                  ? t('m3b.drawer.pendingSlotStatusTag')
                  : t(`dispatch.statuses.${c.status || 'SCHEDULED'}`)
            }}
          </span>
        </label>
      </div>
    </div>

    <!-- Staff PENDING_REASSIGN focused 3-tab workflow -->
    <div
      v-if="isStaffPendingReassign"
      data-testid="m3b-pending-reassign-panel"
      class="space-y-3"
    >
      <div
        v-if="showViewCalendarLink"
        class="flex items-center justify-end"
      >
        <button
          type="button"
          data-testid="m3b-pending-view-calendar-link"
          class="text-[12px] font-semibold text-indigo-600 transition hover:text-indigo-800"
          @click="handleViewCalendar"
        >
          {{ t('m3b.drawer.pendingViewCalendar') }}
        </button>
      </div>

      <!-- Unified 3-tab segmented switcher -->
      <div
        data-testid="m3b-pending-tabs"
        class="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1"
      >
        <button
          type="button"
          data-testid="m3b-pending-tab-assign"
          :class="[
            'min-h-[36px] rounded-lg px-2 text-[12px] font-bold transition',
            pendingTab === 'ASSIGN'
              ? 'bg-white text-purple-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900',
          ]"
          @click="selectPendingTab('ASSIGN')"
        >
          {{ t('m3b.drawer.pendingTabAssign') }}
        </button>
        <button
          type="button"
          data-testid="m3b-pending-tab-move"
          :class="[
            'min-h-[36px] rounded-lg px-2 text-[12px] font-bold transition',
            pendingTab === 'MOVE'
              ? 'bg-white text-indigo-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900',
          ]"
          @click="selectPendingTab('MOVE')"
        >
          {{ t('m3b.drawer.pendingTabMove') }}
        </button>
        <button
          type="button"
          data-testid="m3b-pending-tab-release"
          :class="[
            'min-h-[36px] rounded-lg px-2 text-[12px] font-bold transition',
            pendingTab === 'RELEASE'
              ? 'bg-white text-rose-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900',
          ]"
          @click="selectPendingTab('RELEASE')"
        >
          {{ isGroup ? t('m3b.drawer.subModeGroupPause') : t('m3b.drawer.pendingReturn') }}
        </button>
      </div>

      <!-- Tab 1: Assign Substitute -->
      <div v-if="pendingTab === 'ASSIGN'" class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div class="flex gap-2">
          <DreamFormInput
            v-model="candidateKeyword"
            class="flex-1"
            :placeholder="t('common.search')"
            @keydown.enter="loadSubCandidates(true)"
          />
          <DreamButton variant="secondary" :loading="loadingCandidates" @click="loadSubCandidates(true)">
            {{ t('m3b.drawer.loadCandidates') }}
          </DreamButton>
        </div>

        <div
          v-if="loadingCandidates && candidates.length === 0"
          class="py-4 text-center text-[12px] font-medium text-slate-600"
        >
          {{ t('common.loading') }}
        </div>

        <div
          v-else-if="candidatesLoadError && candidates.length === 0"
          class="space-y-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-3 text-center"
        >
          <p class="text-[12px] font-medium text-rose-700">
            {{ t('m3b.drawer.pendingLoadCandidatesError') }}
          </p>
          <DreamButton variant="secondary" @click="loadSubCandidates(true)">
            {{ t('common.retry') }}
          </DreamButton>
        </div>

        <div v-else-if="candidates.length > 0" class="max-h-48 space-y-1.5 overflow-y-auto">
          <button
            v-for="cand in candidates"
            :key="cand.teacherId"
            type="button"
            :class="[
              'flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-[12px] transition',
              selectedSubTeacherId === cand.teacherId
                ? 'border-purple-500 bg-purple-50 text-purple-900'
                : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50',
            ]"
            @click="selectedSubTeacherId = cand.teacherId"
          >
            <div>
              <div class="font-bold">{{ cand.displayName }}</div>
              <div class="text-[11px] text-slate-500">
                <span v-if="cand.hasTaughtBefore" class="mr-1.5 font-semibold text-emerald-700">
                  {{ t('m3b.drawer.taughtBefore') }}
                </span>
                <span>{{ t('m3b.drawer.weeklyLoad', { n: cand.weeklyBookedCount }) }}</span>
                <span v-if="cand.tierDelta !== null" class="ml-1.5">
                  {{ t('m3b.drawer.tierDelta', { d: cand.tierDelta >= 0 ? `+${cand.tierDelta}` : cand.tierDelta }) }}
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

        <div
          v-else-if="candidatesLoadedOnce"
          data-testid="m3b-pending-empty-candidates"
          class="space-y-2 rounded-xl border border-slate-200 bg-white px-3 py-3 text-center"
        >
          <p class="text-[12px] font-medium text-slate-600">
            {{ t('m3b.drawer.pendingEmptyCandidatesHint') }}
          </p>
          <div class="flex flex-wrap justify-center gap-2">
            <DreamButton variant="secondary" @click="selectPendingTab('MOVE')">
              {{ t('m3b.drawer.pendingTabMove') }}
            </DreamButton>
            <DreamButton variant="secondary" @click="selectPendingTab('RELEASE')">
              {{ isGroup ? t('m3b.drawer.subModeGroupPause') : t('m3b.drawer.pendingReturn') }}
            </DreamButton>
          </div>
        </div>

        <!-- Collapsed Unavailable Teachers -->
        <div v-if="unavailableCandidates.length > 0" class="space-y-1 pt-1">
          <button
            type="button"
            data-testid="m3b-pending-unavailable-toggle"
            class="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[11px] font-semibold text-slate-500 transition hover:bg-slate-200/60"
            @click="showUnavailableCandidates = !showUnavailableCandidates"
          >
            <span>{{ t('m3b.drawer.pendingUnavailableToggle', { n: unavailableCandidates.length }) }}</span>
            <span>{{ showUnavailableCandidates ? '▴' : '▾' }}</span>
          </button>
          <div v-if="showUnavailableCandidates" class="max-h-36 space-y-1 overflow-y-auto">
            <div
              v-for="cand in unavailableCandidates"
              :key="`pending-unavail-${cand.teacherId}`"
              class="flex cursor-not-allowed items-center justify-between rounded-xl border border-slate-200 bg-slate-100 px-3 py-1.5 text-[11px] text-slate-500 opacity-65"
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

      <!-- Tab 2: Same-Teacher Inline 14-Day Move -->
      <div v-else-if="pendingTab === 'MOVE'" class="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div class="flex items-center justify-between gap-2 text-[12px]">
          <button
            type="button"
            data-testid="m3b-pending-manual-move-toggle"
            class="font-semibold text-slate-600 transition hover:text-slate-900"
            @click="toggleManualMoveInputs"
          >
            {{
              showManualMoveInputs
                ? t('m3b.drawer.pendingManualTimeHide')
                : t('m3b.drawer.pendingManualTimeToggle')
            }}
          </button>
          <button
            type="button"
            data-testid="m3b-pending-pick-calendar-link"
            class="font-semibold text-indigo-600 transition hover:text-indigo-800"
            @click="handleOpenMoveCalendar"
          >
            {{ t('m3b.drawer.pendingPickOnCalendar') }}
          </button>
        </div>

        <div
          v-if="!resolvedMoveTeacherId"
          class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[12px] font-medium text-amber-900"
        >
          {{ t('m3b.drawer.pendingMoveMissingTeacher') }}
        </div>

        <div
          v-else-if="moveGridLoading"
          class="py-4 text-center text-[12px] font-medium text-slate-600"
        >
          {{ t('m3b.drawer.pendingMoveLoading') }}
        </div>

        <div
          v-else-if="moveGridError"
          class="space-y-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-3 text-center"
        >
          <p class="text-[12px] font-medium text-rose-700">
            {{ t('m3b.drawer.pendingMoveError') }}
          </p>
          <DreamButton variant="secondary" @click="loadInlineMoveGrids(true)">
            {{ t('common.retry') }}
          </DreamButton>
        </div>

        <div
          v-else-if="inlineMoveDateGroups.length === 0"
          data-testid="m3b-pending-move-empty"
          class="rounded-xl border border-slate-200 bg-white px-3 py-3 text-center text-[12px] font-medium text-slate-600"
        >
          {{ t('m3b.drawer.pendingMoveEmpty') }}
        </div>

        <div
          v-else
          data-testid="m3b-pending-move-slots"
          class="max-h-56 space-y-2.5 overflow-y-auto pr-0.5"
        >
          <div
            v-for="group in inlineMoveDateGroups"
            :key="group.lessonDate"
            class="space-y-1"
          >
            <div class="text-[11px] font-bold text-slate-600">
              {{ group.lessonDate }}
            </div>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="slot in group.slots"
                :key="`${group.lessonDate}-${slot.startTime}`"
                type="button"
                :class="[
                  'rounded-full border px-2.5 py-1 font-mono text-[11px] font-semibold transition',
                  targetDate === group.lessonDate && targetSlot === slot.startTime
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:bg-indigo-50',
                ]"
                @click="selectInlineMoveSlot(group.lessonDate, slot.startTime)"
              >
                {{ slot.startTime }}–{{ slot.endTime }}
              </button>
            </div>
          </div>
        </div>

        <div
          v-if="targetDate && targetSlot && selectedMoveSlotEnd && !showManualMoveInputs"
          class="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-[12px] font-semibold text-indigo-900"
        >
          {{
            t('m3b.drawer.pendingMoveSelectedSummary', {
              date: targetDate,
              start: targetSlot,
              end: selectedMoveSlotEnd,
            })
          }}
        </div>

        <div v-if="showManualMoveInputs" class="grid grid-cols-2 gap-2 pt-1">
          <DreamFormInput v-model="targetDate" :label="t('m3b.drawer.targetDate')" placeholder="YYYY-MM-DD" />
          <DreamFormInput v-model="targetSlot" :label="t('m3b.drawer.targetSlot')" placeholder="19:00" />
        </div>
      </div>

      <!-- Tab 3: Return to Unscheduled Pool / Group Pause -->
      <div v-else class="rounded-xl border border-rose-200 bg-rose-50/70 p-3">
        <p class="text-[12px] font-medium leading-relaxed text-rose-900">
          {{ isGroup ? t('m3b.drawer.groupPauseHint') : t('m3b.drawer.pendingReturnStaffHint') }}
        </p>
      </div>

      <!-- Single shared reason input -->
      <DreamFormInput
        v-model="reasonDraft"
        data-testid="m3b-pending-reason-input"
        :label="
          pendingTab === 'RELEASE' && isGroup
            ? t('m3b.drawer.pendingReasonRequiredLabel')
            : t('m3b.drawer.pendingReasonOptionalLabel')
        "
        :placeholder="t('m3b.drawer.reasonPlaceholder')"
      />

      <DreamButton
        :variant="pendingTab === 'RELEASE' ? 'danger' : 'primary'"
        block
        :disabled="
          (pendingTab === 'ASSIGN' && !selectedSubTeacherId) ||
          (pendingTab === 'MOVE' && (!targetDate.trim() || !targetSlot.trim())) ||
          (pendingTab === 'RELEASE' && isGroup && !reasonDraft.trim())
        "
        :loading="submitting"
        @click="submitPendingPrimaryAction"
      >
        {{
          pendingTab === 'ASSIGN'
            ? t('m3b.drawer.pendingAssignConfirmBtn')
            : pendingTab === 'MOVE'
              ? t('m3b.drawer.pendingMoveConfirmBtn')
              : isGroup
                ? t('m3b.drawer.pendingGroupPauseConfirmBtn')
                : t('m3b.drawer.pendingReturnConfirmBtn')
        }}
      </DreamButton>
    </div>

    <template v-else>
    <!-- Cross-group read-only notice -->
    <div
      v-if="isCrossReadonly && timeslotId"
      data-testid="m3b-cross-readonly-notice"
      class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-medium text-amber-900"
    >
      {{ t('dispatch.sheet.crossReadonlyHint') }}
    </div>

    <!-- Streamlined Staff Scheduled/Completed Drawer (3-tier entry + focused sub-panel) -->
    <template v-if="isStreamlinedStaffDrawer">
      <div
        v-if="activePanel === 'NONE'"
        data-testid="m3b-streamlined-entry"
        class="space-y-3"
      >
        <ConsecutiveLessonsBar
          v-if="consecutiveBarItems.length > 1 && isScheduled"
          :items="consecutiveBarItems"
          :model-value="effectiveTimeslotIds"
          :anchor-id="timeslotId ?? undefined"
          @update:model-value="handleConsecutiveSelectionUpdate"
        />

        <!-- Primary Actions Section (max 3 buttons) -->
        <div
          v-if="isScheduled"
          data-testid="m3b-streamlined-primary"
          class="space-y-2"
        >
          <div class="text-[11px] font-bold uppercase tracking-wide text-slate-500">
            {{ t('m3b.drawer.sectionPrimary') }}
          </div>
          <template v-if="!isGroup">
            <div class="grid grid-cols-2 gap-2">
              <DreamButton
                variant="secondary"
                size="sm"
                data-testid="m3b-btn-move"
                @click="handleMoveButtonClick"
              >
                {{ t('m3b.drawer.sameTeacherMove') }}
              </DreamButton>
              <DreamButton
                variant="secondary"
                size="sm"
                data-testid="m3b-btn-leave-1v1"
                @click="openPanel('LEAVE_1V1')"
              >
                {{
                  t('dispatch.sheet.btnProxyStudentLeave', {
                    name: studentNickname || t('dispatch.studentFallback'),
                  })
                }}
              </DreamButton>
            </div>
            <DreamButton
              v-if="isSubbed && ticketId"
              variant="danger"
              size="sm"
              block
              data-testid="m3b-btn-revoke-sub"
              @click="openPanel('REVOKE_SUB')"
            >
              {{ t('dispatch.sheet.btnRevokeSub') }}
            </DreamButton>
            <DreamButton
              v-else
              variant="primary"
              size="sm"
              block
              data-testid="m3b-btn-one-step-sub"
              @click="openPanel('ONE_STEP_SUB')"
            >
              {{ t('m3b.drawer.oneStepSub') }}
            </DreamButton>
          </template>
          <template v-else>
            <div class="grid grid-cols-2 gap-2">
              <DreamButton
                v-if="canGridMove"
                variant="secondary"
                size="sm"
                data-testid="m3b-btn-move"
                @click="handleMoveButtonClick"
              >
                {{ t('m3b.drawer.sameTeacherMove') }}
              </DreamButton>
              <DreamButton
                v-if="isSubbed && ticketId"
                variant="danger"
                size="sm"
                :class="canGridMove ? '' : 'col-span-2'"
                data-testid="m3b-btn-revoke-sub"
                @click="openPanel('REVOKE_SUB')"
              >
                {{ t('dispatch.sheet.btnRevokeSub') }}
              </DreamButton>
              <DreamButton
                v-else
                variant="primary"
                size="sm"
                :class="canGridMove ? '' : 'col-span-2'"
                data-testid="m3b-btn-one-step-sub"
                @click="openPanel('ONE_STEP_SUB')"
              >
                {{ t('m3b.drawer.oneStepSub') }}
              </DreamButton>
            </div>
          </template>
        </div>

        <!-- Secondary Actions Section -->
        <div
          v-if="hasStreamlinedSecondaryActions"
          data-testid="m3b-streamlined-secondary"
          class="space-y-2"
        >
          <div class="text-[11px] font-bold uppercase tracking-wide text-slate-500">
            {{ t('m3b.drawer.sectionSecondary') }}
          </div>
          <div class="flex flex-wrap gap-2">
            <DreamButton
              v-if="isScheduled && !isGroup && !isCrossRescue"
              variant="secondary"
              size="sm"
              data-testid="m3b-btn-change-student"
              @click="openPanel('CHANGE_STUDENT')"
            >
              {{ t('m3b.drawer.changeStudent') }}
            </DreamButton>
            <DreamButton
              v-if="isScheduled && teacherId"
              variant="secondary"
              size="sm"
              data-testid="m3b-btn-teacher-leave"
              @click="openPanel('TEACHER_LEAVE')"
            >
              {{ t('m3b.drawer.teacherBatchLeave') }}
            </DreamButton>
            <DreamButton
              v-if="started && !isGroup"
              variant="secondary"
              size="sm"
              data-testid="m3b-btn-attendance"
              @click="openPanel('ATTENDANCE')"
            >
              {{ t('m3b.drawer.attendanceMark') }}
            </DreamButton>
            <DreamButton
              v-if="!isScheduled && started && canAnomalyRefund"
              variant="danger"
              size="sm"
              data-testid="m3b-btn-anomaly-refund"
              @click="openPanel('ANOMALY_REFUND')"
            >
              {{ t('dispatch.sheet.btnAnomalyRefund') }}
            </DreamButton>
          </div>
        </div>

        <!-- Danger Footer (Unschedule Oops Link) -->
        <div
          v-if="isScheduled"
          class="border-t border-slate-200 pt-2.5 text-center"
        >
          <button
            type="button"
            data-testid="m3b-btn-unschedule-oops"
            :disabled="submitting"
            class="text-[12px] font-semibold text-rose-600 transition hover:text-rose-800 disabled:opacity-50"
            @click="promptUnschedule()"
          >
            {{ isGroup ? t('m3b.drawer.unscheduleOopsGroup') : t('m3b.drawer.unscheduleOops') }}
          </button>
        </div>
      </div>

      <!-- Focused Sub-Panel Header (replaces entry buttons when activePanel !== 'NONE') -->
      <div
        v-else
        data-testid="m3b-subpanel-header-wrap"
        class="space-y-2"
      >
        <div
          data-testid="m3b-subpanel-header"
          class="sticky top-0 z-10 flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-2 backdrop-blur"
        >
          <button
            type="button"
            data-testid="m3b-subpanel-back-btn"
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
          v-if="consecutiveBarItems.length > 1 && isScheduled && activePanelSupportsMultiSlot"
          compact
          :items="consecutiveBarItems"
          :model-value="effectiveTimeslotIds"
          :anchor-id="timeslotId ?? undefined"
          @update:model-value="handleConsecutiveSelectionUpdate"
        />
      </div>
    </template>

    <div v-else class="grid grid-cols-2 gap-2">
      <template v-if="isParentOnly && timeslotId">
        <template v-if="isGroup">
          <div
            v-if="parentActions.showMonitorContact"
            class="col-span-2 space-y-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2"
          >
            <p class="text-[12px] font-medium leading-relaxed text-amber-900">
              {{ t('m3b.drawer.groupContactHint') }}
            </p>
            <DreamButton
              variant="compact-pill"
              tone="amber"
              @click="parentContactVisible = true"
            >
              {{ t('m3b.drawer.monitorContact') }}
            </DreamButton>
          </div>
        </template>

        <template v-else-if="isPendingParentLesson">
          <DreamButton
            variant="secondary"
            size="sm"
            :disabled="!parentActions.canSwitchTeacher"
            @click="openParentSwitchPanel"
          >
            {{ t('m3b.drawer.pendingSwitchTeacher') }}
          </DreamButton>

          <DreamButton
            variant="secondary"
            size="sm"
            :disabled="!parentActions.canReturnPending"
            @click="parentReturnConfirmVisible = true"
          >
            {{ t('m3b.drawer.pendingReturn') }}
          </DreamButton>

          <div
            v-if="!parentActions.canSwitchTeacher"
            class="col-span-2 space-y-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2"
          >
            <p class="text-[12px] font-medium leading-relaxed text-amber-900">
              {{ t(parentActions.blockReasonKey ?? '') }}
            </p>
            <DreamButton
              variant="compact-pill"
              tone="amber"
              @click="parentContactVisible = true"
            >
              {{ t('m3b.drawer.monitorContact') }}
            </DreamButton>
          </div>
        </template>

        <template v-else>
          <DreamButton
            variant="secondary"
            size="sm"
            :disabled="!parentActions.canLeave"
            @click="openPanel('LEAVE_1V1')"
          >
            {{ t('m3b.drawer.leave1v1') }}
          </DreamButton>

          <DreamButton
            variant="secondary"
            size="sm"
            :disabled="!parentActions.canReschedule"
            @click="handleMoveButtonClick"
          >
            {{ t('m3b.drawer.sameTeacherMove') }}
          </DreamButton>

          <div
            v-if="parentActions.showMonitorContact"
            class="col-span-2 space-y-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2"
          >
            <p
              v-if="parentActions.blockReasonKey"
              class="text-[12px] font-medium leading-relaxed text-amber-900"
            >
              {{ t(parentActions.blockReasonKey ?? '') }}
            </p>
            <DreamButton
              variant="compact-pill"
              tone="amber"
              @click="parentContactVisible = true"
            >
              {{ t('m3b.drawer.monitorContact') }}
            </DreamButton>
          </div>
        </template>
      </template>

      <template v-if="isStaff && !isCrossReadonly">
        <DreamButton
          v-if="timeslotId && !isGroup && isScheduled && !started"
          variant="secondary"
          size="sm"
          @click="openPanel('LEAVE_1V1')"
        >
          {{ t('m3b.drawer.leave1v1') }}
        </DreamButton>

        <DreamButton
          v-if="timeslotId && (!isGroup || canGridMove) && isScheduled && !started"
          variant="secondary"
          size="sm"
          @click="handleMoveButtonClick"
        >
          {{ t('m3b.drawer.sameTeacherMove') }}
        </DreamButton>

        <DreamButton
          v-if="timeslotId && !isGroup && !isCrossRescue && isScheduled && !started"
          variant="secondary"
          size="sm"
          @click="openPanel('CHANGE_STUDENT')"
        >
          {{ t('m3b.drawer.changeStudent') }}
        </DreamButton>

        <template v-if="timeslotId && isScheduled && !started">
          <DreamButton
            v-if="isSubbed && ticketId"
            variant="danger"
            size="sm"
            @click="openPanel('REVOKE_SUB')"
          >
            {{ t('dispatch.sheet.btnRevokeSub') }}
          </DreamButton>
          <DreamButton
            v-else
            variant="secondary"
            size="sm"
            @click="openPanel('ONE_STEP_SUB')"
          >
            {{ t('m3b.drawer.oneStepSub') }}
          </DreamButton>
        </template>
      </template>

      <DreamButton
        v-if="teacherId && (isTeacherOnly || (isStaff && !isCrossReadonly)) && (!timeslotId || (isScheduled && !started))"
        variant="secondary"
        size="sm"
        @click="openPanel('TEACHER_LEAVE')"
      >
        {{ t('m3b.drawer.teacherBatchLeave') }}
      </DreamButton>

      <DreamButton
        v-if="timeslotId && !isGroup && (isTeacherOnly || (isStaff && !isCrossReadonly))"
        variant="secondary"
        size="sm"
        :disabled="!started"
        @click="openPanel('ATTENDANCE')"
      >
        {{ started ? t('m3b.drawer.attendanceMark') : t('dispatch.sheet.btnAttendanceDisabled') }}
      </DreamButton>

      <template v-if="timeslotId && isStaff && !isCrossReadonly">
        <DreamButton
          v-if="!started && isScheduled"
          variant="danger"
          size="sm"
          :loading="submitting"
          @click="promptUnschedule()"
        >
          {{ t('calendar.actions.unschedule') }}
        </DreamButton>
        <DreamButton
          v-else-if="started && canAnomalyRefund"
          variant="danger"
          size="sm"
          @click="openPanel('ANOMALY_REFUND')"
        >
          {{ t('dispatch.sheet.btnAnomalyRefund') }}
        </DreamButton>
      </template>
    </div>

    <!-- 1v1 Leave Panel -->
    <div v-if="activePanel === 'LEAVE_1V1'" class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div
        v-if="!isParentOnly && isWithin3hKnown && studentChangeStats"
        class="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[12px] font-semibold text-amber-900"
      >
        {{
          t('m3b.drawer.studentRecentChangeStats', {
            leaveCount: studentChangeStats.leaveCount30d,
            under3hCount: studentChangeStats.under3hCount30d,
          })
        }}
      </div>
      <div v-if="!isParentOnly && showUnder3hRadio" class="space-y-1.5">
        <div class="text-[12px] font-bold text-slate-700">
          {{ isWithin3hKnown ? t('m3b.drawer.leaveUnder3hDisposition') : t('m3b.drawer.under3hUnknownHint') }}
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

    <!-- Same-Teacher Move Panel -->
    <div v-if="activePanel === 'MOVE'" class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <DreamFormInput v-model="targetDate" :label="t('m3b.drawer.targetDate')" placeholder="YYYY-MM-DD" />
      <DreamFormInput v-model="targetSlot" :label="t('m3b.drawer.targetSlot')" placeholder="19:00" />
      <DreamFormInput v-model="reasonDraft" :placeholder="t('m3b.drawer.reasonPlaceholder')" />
      <DreamButton variant="primary" block :loading="submitting" @click="handleSameTeacherMove()">
        {{ t('m3b.drawer.submit') }}
      </DreamButton>
    </div>

    <!-- Parent Switch Same-Tier Teacher Panel -->
    <div
      v-if="activePanel === 'PARENT_SWITCH_TEACHER'"
      class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
    >
      <div
        v-if="parentLoadingCandidates || (!parentCandidatesLoaded && !parentCandidatesError)"
        class="py-3 text-center text-[12px] font-medium text-slate-600"
      >
        {{ t('common.loading') }}
      </div>

      <div
        v-else-if="parentCandidatesError"
        class="space-y-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-3 text-center"
      >
        <p class="text-[12px] font-medium text-rose-700">{{ t('common.loadFailed') }}</p>
        <DreamButton variant="secondary" size="sm" @click="loadParentCandidates">
          {{ t('m3b.drawer.loadCandidates') }}
        </DreamButton>
      </div>

      <div
        v-else-if="sameTierParentCandidates.length === 0"
        class="rounded-xl border border-slate-200 bg-white px-3 py-3 text-center text-[12px] font-medium text-slate-600"
      >
        {{ t('m3b.drawer.noSameTierTeacher') }}
      </div>

      <div v-else class="max-h-44 space-y-1.5 overflow-y-auto">
        <button
          v-for="cand in sameTierParentCandidates"
          :key="cand.teacherId"
          type="button"
          :class="[
            'flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-[12px]',
            parentSelectedSubTeacherId === cand.teacherId
              ? 'border-purple-500 bg-purple-50 text-purple-900'
              : 'border-slate-200 bg-white text-slate-800',
          ]"
          @click="parentSelectedSubTeacherId = cand.teacherId"
        >
          <span class="font-bold">{{ cand.displayName }}</span>
          <span class="text-[11px] text-slate-500">
            {{ t('m3b.drawer.weeklyLoad', { n: cand.weeklyBookedCount }) }}
          </span>
        </button>
      </div>

      <DreamButton
        variant="primary"
        block
        :disabled="!parentSelectedSubTeacherId"
        :loading="submitting"
        @click="handleParentSwitchTeacher()"
      >
        {{ t('m3b.drawer.pendingSwitchTeacher') }}
      </DreamButton>
    </div>

    <!-- Change Student Panel -->
    <div v-if="activePanel === 'CHANGE_STUDENT'" class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <DreamDrawerSelect
        v-model="targetStudentId"
        :options="remoteStudentOptions"
        :label="t('m3b.drawer.targetStudent')"
        :placeholder="t('m3b.drawer.targetStudent')"
        :search-hint="studentSearchQuery.trim().length < 3 ? t('orders.studentSearchMinChars') : ''"
        :search-loading="studentSearchLoading"
        :empty-text="t('orders.studentSearchEmpty')"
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

    <!-- Teacher Batch Leave Panel -->
    <div v-if="activePanel === 'TEACHER_LEAVE'" class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div v-if="teacherLeaveSubmitted" class="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
        <div class="text-[14px] font-bold text-emerald-900">
          {{ t('m3b.drawer.batchLeaveSuccessTitle') }}
        </div>
        <p class="text-[12px] leading-relaxed text-emerald-800">
          {{ t('m3b.drawer.batchLeaveSuccessDesc') }}
        </p>
        <div class="flex gap-2">
          <DreamButton
            variant="secondary"
            class="flex-1"
            @click="parentContactVisible = true"
          >
            {{ t('m3b.drawer.monitorContact') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-1"
            @click="emit('done')"
          >
            {{ t('common.close') }}
          </DreamButton>
        </div>
      </div>

      <template v-else>
        <div class="space-y-1.5">
          <div class="text-[12px] font-bold text-slate-700">
            {{ t('m3b.drawer.daySlotsHint') }}
          </div>
          <div v-if="daySlots.length > 0" class="grid max-h-48 grid-cols-3 gap-1.5 overflow-y-auto">
            <button
              v-for="slot in daySlots"
              :key="slot.slotStartAt"
              type="button"
              :disabled="isDaySlotDisabled(slot)"
              :class="[
                'flex flex-col items-start rounded-lg border px-2 py-1.5 text-left text-[11px] transition',
                isDaySlotDisabled(slot)
                  ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-500 opacity-60'
                  : selectedLeaveSlots.includes(slot.slotStartAt)
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
              ]"
              @click="toggleLeaveSlot(slot.slotStartAt)"
            >
              <span class="font-bold">{{ slot.slotStartAt }}</span>
              <span class="text-[10px]">{{ t(`m3b.drawer.daySlotStatus.${slot.status}`) }}</span>
              <span v-if="slot.targetSummary" class="w-full truncate text-[10px] text-slate-500">
                {{ slot.targetSummary }}
              </span>
            </button>
          </div>
          <div
            v-if="leaveSlotsSpanError"
            class="text-[11px] font-semibold text-rose-600"
          >
            {{ t('m3b.drawer.batchLeaveSpanExceeded') }}
          </div>
        </div>
        <DreamFormInput v-model="reasonDraft" :label="t('m3b.drawer.leaveReason')" :placeholder="t('m3b.drawer.reasonPlaceholder')" />

      <div
        v-if="handoffLoading"
        class="rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-[12px] font-medium text-slate-600"
      >
        {{ t('common.loading') }}
      </div>
      <div
        v-else-if="handoffError"
        class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2"
      >
        <p class="text-[12px] font-medium leading-relaxed text-amber-900">{{ handoffError }}</p>
      </div>
      <div v-else-if="visibleHandoffTargets.length > 0" class="space-y-2">
        <div class="space-y-0.5 px-0.5">
          <div class="text-[12px] font-bold text-slate-700">
            {{ t('m3b.drawer.handoffTitle') }}
          </div>
          <p class="text-[11px] text-slate-500">{{ t('m3b.drawer.handoffHint') }}</p>
        </div>
        <div
          v-for="target in visibleHandoffTargets"
          :key="targetDraftKey(target)"
          class="space-y-2 rounded-xl border border-slate-200 bg-white p-3"
        >
          <div>
            <div class="text-[13px] font-bold text-slate-900">{{ target.displayName }}</div>
            <div class="text-[11px] font-medium text-slate-500">
              {{ t('m3b.drawer.handoffTargetSlots', { slots: target.slotStarts.join(', ') }) }}
            </div>
          </div>

          <DreamFormTextarea
            :model-value="getHandoffDraft(targetDraftKey(target)).processNote"
            :label="t('m3b.teachingHistoryProcessNote')"
            :maxlength="3000"
            :rows="3"
            @update:model-value="updateHandoffDraft(targetDraftKey(target), { processNote: $event })"
          />

          <p
            v-if="target.targetType === 'CLASS'"
            class="text-[11px] leading-relaxed text-slate-500"
          >
            {{ t('m3b.drawer.handoffClassPrivacyHint') }}
          </p>

          <template v-if="target.targetType === 'STUDENT'">
            <button
              type="button"
              class="text-[12px] font-semibold text-indigo-600"
              @click="toggleStudentNote(targetDraftKey(target))"
            >
              {{
                handoffStudentNoteOpen[targetDraftKey(target)]
                  ? t('m3b.drawer.handoffStudentNoteCollapse')
                  : t('m3b.drawer.handoffStudentNoteExpand')
              }}
            </button>
            <DreamFormTextarea
              v-if="handoffStudentNoteOpen[targetDraftKey(target)]"
              :model-value="getHandoffDraft(targetDraftKey(target)).studentNote"
              :label="t('m3b.teachingHistoryStudentNote')"
              :maxlength="3000"
              :rows="2"
              @update:model-value="updateHandoffDraft(targetDraftKey(target), { studentNote: $event })"
            />
          </template>
        </div>
      </div>

      <div class="flex gap-2">
        <DreamButton variant="secondary" class="flex-1" :loading="submitting" @click="handleResumeTeacherLeave">
          {{ t('m3b.drawer.resumeLeave') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          class="flex-1"
          :disabled="selectedLeaveSlots.length === 0 || leaveSlotsSpanError"
          :loading="submitting"
          @click="handleTeacherBatchLeave"
        >
          {{ t('m3b.drawer.submit') }}
        </DreamButton>
      </div>
      </template>
    </div>

    <!-- One-Step Substitution Panel -->
    <div v-if="activePanel === 'ONE_STEP_SUB'" class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div :class="['grid gap-1.5', isGroup ? 'grid-cols-3' : 'grid-cols-2']">
        <button
          type="button"
          :class="[
            'rounded-lg border px-2.5 py-2 text-[12px] font-semibold',
            subMode === 'ASSIGN' ? 'border-purple-500 bg-purple-50 text-purple-900' : 'border-slate-200 bg-white text-slate-700',
          ]"
          @click="subMode = 'ASSIGN'"
        >
          {{ t('m3b.drawer.subModeAssign') }}
        </button>
        <button
          type="button"
          :class="[
            'rounded-lg border px-2.5 py-2 text-[12px] font-semibold',
            subMode === 'LEAVE_ONLY' ? 'border-rose-500 bg-rose-50 text-rose-900' : 'border-slate-200 bg-white text-slate-700',
          ]"
          @click="subMode = 'LEAVE_ONLY'"
        >
          {{ t('m3b.drawer.subModeLeaveOnly') }}
        </button>
        <button
          v-if="isGroup"
          type="button"
          :class="[
            'rounded-lg border px-2.5 py-2 text-[12px] font-semibold',
            subMode === 'GROUP_PAUSE' ? 'border-amber-500 bg-amber-50 text-amber-900' : 'border-slate-200 bg-white text-slate-700',
          ]"
          @click="subMode = 'GROUP_PAUSE'"
        >
          {{ t('m3b.drawer.subModeGroupPause') }}
        </button>
      </div>

      <p v-if="subMode === 'GROUP_PAUSE'" class="text-[12px] font-medium text-slate-600">
        {{ t('m3b.drawer.groupPauseHint') }}
      </p>

      <div v-else class="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          :class="[
            'rounded-lg border px-2 py-1.5 text-[11px] font-semibold',
            subAttribution === 'TEACHER_REASON' ? 'border-amber-500 bg-amber-50 text-amber-900' : 'border-slate-200 bg-white text-slate-700',
          ]"
          @click="subAttribution = 'TEACHER_REASON'"
        >
          {{ t('m3b.drawer.attributionTeacher') }}
        </button>
        <button
          type="button"
          :class="[
            'rounded-lg border px-2 py-1.5 text-[11px] font-semibold',
            subAttribution === 'ADMIN_ADJUST' ? 'border-indigo-500 bg-indigo-50 text-indigo-900' : 'border-slate-200 bg-white text-slate-700',
          ]"
          @click="subAttribution = 'ADMIN_ADJUST'"
        >
          {{ t('m3b.drawer.attributionAdmin') }}
        </button>
      </div>

      <div v-if="subMode === 'ASSIGN'" class="space-y-2">
        <div class="flex gap-2">
          <DreamFormInput v-model="candidateKeyword" class="flex-1" :placeholder="t('common.search')" />
          <DreamButton variant="secondary" size="sm" :loading="loadingCandidates" @click="loadSubCandidates(true)">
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
              <div class="text-[11px] text-slate-500">
                <span v-if="cand.hasTaughtBefore" class="mr-1.5 font-semibold text-emerald-700">
                  {{ t('m3b.drawer.taughtBefore') }}
                </span>
                <span>{{ t('m3b.drawer.weeklyLoad', { n: cand.weeklyBookedCount }) }}</span>
                <span v-if="cand.tierDelta !== null" class="ml-1.5">
                  {{ t('m3b.drawer.tierDelta', { d: cand.tierDelta >= 0 ? `+${cand.tierDelta}` : cand.tierDelta }) }}
                </span>
              </div>
            </div>
            <span
              v-if="cand.isCrossHighTier"
              class="rounded-full bg-yellow-100 px-2 py-0.5 text-[10px] font-bold text-yellow-900 border border-yellow-300"
            >
              {{ t('m3b.operationRecordsCrossHigh') }}
            </span>
          </button>
        </div>

        <div v-if="unavailableCandidates.length > 0" class="space-y-1 pt-1">
          <div class="text-[11px] font-semibold text-slate-500">
            {{ t('m3b.drawer.unavailableCandidatesTitle') }}
          </div>
          <div class="max-h-36 space-y-1 overflow-y-auto">
            <div
              v-for="cand in unavailableCandidates"
              :key="`unavail-${cand.teacherId}`"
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
        :disabled="(subMode === 'ASSIGN' && !selectedSubTeacherId) || (subMode === 'GROUP_PAUSE' && !reasonDraft.trim())"
        :loading="submitting"
        @click="submitOneStepSub(false)"
      >
        {{ t('m3b.drawer.submit') }}
      </DreamButton>
    </div>

    <!-- Attendance Exception Panel -->
    <div v-if="activePanel === 'ATTENDANCE'" class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <DreamFormInput v-model="reasonDraft" :placeholder="t('m3b.drawer.reasonPlaceholder')" />
      <div class="grid grid-cols-2 gap-1.5">
        <DreamButton variant="danger" size="sm" :loading="submitting" @click="handleAttendanceMark('STUDENT_ABSENT')">
          {{ t('m3b.drawer.markStudentAbsent') }}
        </DreamButton>
        <DreamButton
          v-if="isStaff"
          variant="danger"
          size="sm"
          :loading="submitting"
          @click="handleAttendanceMark('TEACHER_ABSENT')"
        >
          {{ t('m3b.drawer.markTeacherAbsent') }}
        </DreamButton>
        <DreamButton
          v-if="isStaff"
          variant="secondary"
          size="sm"
          :loading="submitting"
          @click="handleAttendanceMark('TEACHER_LATE')"
        >
          {{ t('m3b.drawer.markTeacherLate') }}
        </DreamButton>
        <DreamButton
          v-if="isStaff"
          variant="secondary"
          size="sm"
          :loading="submitting"
          @click="handleAttendanceMark('TEACHER_EARLY_LEAVE')"
        >
          {{ t('m3b.drawer.markTeacherEarly') }}
        </DreamButton>
        <DreamButton
          v-if="isStaff"
          variant="secondary"
          size="sm"
          class="col-span-2"
          :loading="submitting"
          @click="handleAttendanceMark('RESTORE_NORMAL')"
        >
          {{ t('m3b.drawer.restoreNormal') }}
        </DreamButton>
      </div>
    </div>

    <!-- Revoke Substitution Panel -->
    <div v-if="activePanel === 'REVOKE_SUB'" class="space-y-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3">
      <DreamFormInput v-model="reasonDraft" :placeholder="t('m3b.drawer.reasonPlaceholder')" />
      <DreamButton variant="danger" block :loading="submitting" @click="handleRevokeSub()">
        {{ t('dispatch.sheet.btnRevokeSub') }}
      </DreamButton>
    </div>

    <!-- Anomaly Refund Panel -->
    <div v-if="activePanel === 'ANOMALY_REFUND'" class="space-y-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3">
      <p class="text-[12px] font-medium text-rose-800">
        {{ t('dispatch.sheet.anomalyRefundHint') }}
      </p>
      <div v-if="isAdmin" class="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          :class="[
            'rounded-lg border px-2 py-1.5 text-[11px] font-semibold',
            anomalyResponsibility === 'TEACHER'
              ? 'border-rose-500 bg-white text-rose-900'
              : 'border-slate-200 bg-white text-slate-700',
          ]"
          @click="anomalyResponsibility = 'TEACHER'"
        >
          {{ t('dispatch.sheet.respTeacher') }}
        </button>
        <button
          type="button"
          :class="[
            'rounded-lg border px-2 py-1.5 text-[11px] font-semibold',
            anomalyResponsibility === 'PLATFORM'
              ? 'border-indigo-500 bg-white text-indigo-900'
              : 'border-slate-200 bg-white text-slate-700',
          ]"
          @click="anomalyResponsibility = 'PLATFORM'"
        >
          {{ t('dispatch.sheet.respPlatform') }}
        </button>
      </div>
      <DreamFormInput
        v-model="reasonDraft"
        :placeholder="t('dispatch.sheet.anomalyReasonPlaceholder')"
      />
      <DreamButton variant="danger" block :loading="submitting" @click="handleAnomalyRefund">
        {{ t('dispatch.sheet.btnAnomalyRefund') }}
      </DreamButton>
    </div>
    </template>

    <!-- Cross High-Tier Warning Modal (>= +2 tiers) -->
    <DreamModal
      v-model:visible="highTierConfirmVisible"
      :title="t('m3b.drawer.highTierWarningTitle')"
      variant="warning"
    >
      <p class="text-[13px] leading-relaxed text-slate-700">
        {{ t('m3b.drawer.highTierWarningDesc') }}
      </p>
      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="highTierConfirmVisible = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton variant="primary" class="flex-1" :loading="submitting" @click="submitOneStepSub(true)">
            {{ t('common.confirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- Parent Return-to-Pool Confirmation -->
    <DreamModal
      v-model:visible="parentReturnConfirmVisible"
      :title="t('m3b.drawer.pendingReturn')"
    >
      <p class="text-[13px] leading-relaxed text-slate-700">
        {{ t('m3b.drawer.pendingReturnConfirm') }}
      </p>
      <template #footer>
        <div class="flex gap-2">
          <DreamButton
            variant="secondary"
            class="flex-1"
            @click="parentReturnConfirmVisible = false"
          >
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="danger"
            class="flex-1"
            :loading="submitting"
            @click="handleParentReturnPending"
          >
            {{ t('common.confirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- Handoff Class Note Privacy Confirmation -->
    <DreamModal
      v-model:visible="handoffPrivacyConfirmVisible"
      :title="t('m3b.drawer.handoffPrivacyConfirmTitle')"
    >
      <div class="space-y-2.5">
        <p class="text-[13px] leading-relaxed text-slate-700">
          {{
            t('m3b.drawer.handoffPrivacyConfirmDesc', {
              words: handoffPrivacyMatchedWords.join(', '),
            })
          }}
        </p>
        <div
          v-if="handoffPrivacyMatchedWords.length > 0"
          class="flex flex-wrap gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2"
        >
          <span
            v-for="word in handoffPrivacyMatchedWords"
            :key="word"
            class="rounded-full border border-amber-300 bg-white px-2 py-0.5 text-[12px] font-bold text-amber-900"
          >
            {{ word }}
          </span>
        </div>
      </div>
      <template #footer>
        <div class="flex gap-2">
          <DreamButton
            variant="secondary"
            class="flex-1"
            @click="handoffPrivacyConfirmVisible = false"
          >
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-1"
            :loading="submitting"
            @click="handleHandoffPrivacyConfirm"
          >
            {{ t('m3b.drawer.handoffPrivacyConfirmBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <MonitorContactSheet
      v-model:visible="parentContactVisible"
      :monitor-profile-id="monitorProfileId ?? null"
      :qr-key="monitorWechatQrKey ?? null"
      :monitor-name="monitorName ?? null"
    />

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
  </div>
</template>
