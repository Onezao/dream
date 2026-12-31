<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import { formatPriceTierIconOnly } from '../../utils/priceTierDisplay';
import { useParentBrowseGateStore } from '../../stores/parentBrowseGate';
import { useProfileStore } from '../../stores/profile';
import { usePageHeaderStore } from '../../stores/pageHeader';
import {
  useCalendarStore,
  type CalendarViewKind,
  type DraftSlotItem,
  type DraftSnapshot,
  type RenewalEditContext,
} from '../../stores/calendar';
import { useRenewalDraftStore } from '../../stores/renewalDraft';
import ParentTempBookingSheet from '../../components/calendar/ParentTempBookingSheet.vue';
import MonitorTeachersLoadSheet from '../../components/calendar/MonitorTeachersLoadSheet.vue';
import GroupMakeupQuickSheet from '../../components/calendar/GroupMakeupQuickSheet.vue';
import QuickTrialStudentForm from '../../components/calendar/QuickTrialStudentForm.vue';
import {
  DreamBottomSheet,
  DreamButton,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamFormInput,
  DreamImagePreviewModal,
  DreamModal,
  type DreamSelectOption,
} from '../../components/ui';
import {
  getMonitorTeachersLoad,
  upsertSlotOverride,
  type CalendarCellColor,
  type CalendarCellCoursewareDto,
  type CalendarGridCellDto,
  type LatestUndoableFixedBatchDto,
  type MonitorTeacherWeeklyLoadItem,
  type SlotOverrideAction,
  type StudentUnscheduledSummaryItem,
} from '../../api/calendar';
import { moveSameTeacher } from '../../api/attendance';
import PostStartConfirmModal from '../../components/calendar/PostStartConfirmModal.vue';
import Under3hConfirmModal from '../../components/calendar/Under3hConfirmModal.vue';
import { useUnder3hConfirm } from '../../composables/useUnder3hConfirm';
import {
  extractPostStartConfirmDetails,
  isExpiredNoLessonSlot,
  isSlotNearStartUtc8,
  resolveEffectiveEmptyColor,
} from '../../utils/slotExpiry';
import { getPrivateReadUrl } from '../../api/file';
import {
  findConsecutiveWeekGridCells,
  findWeekGridMoveTargets,
  resolveWeekCellLabel,
} from '../../utils/calendarAlignment';
import {
  areAllGapsExpanded,
  createFoldState,
  isGapExpanded as isFoldGapExpanded,
  isSlotHiddenByFoldGaps,
  toggleAllFoldGapsState,
  toggleFoldGapState,
  type CalendarFoldState,
  type FoldGapRange,
} from '../../utils/calendarFoldState';
import {
  getAvailabilityContexts,
  quickBookAndOrder,
  searchSchedulingStudentCandidates,
  submitSchedulingBatch,
  undoSchedulingBatch,
  type AvailabilityContextClassDto,
  type AvailabilityContextStudentDto,
  type SchedulingBatchMode,
  type SchedulingStudentCandidateDto,
} from '../../api/scheduling';
import { getOrderDetail, getStudentOrderVerificationSummary, listOrders } from '../../api/orders';
import { getPublicTeachers, listAdminTeachers, listMonitorTeachers } from '../../api/staff';
import { listAdminStudents, listMonitorStudents, listParentStudents } from '../../api/students';
import { listClasses } from '../../api/classesCourseware';
import {
  computeHybridSplit,
  computePreScheduleDeadlineIso,
  computePreScheduleExpectedPoints,
  formatOtherPriceTiersReference,
  hasUnder3hHeldSlot,
  isPreScheduleHoldColor,
} from '../../utils/preSchedule';
import { extractApiErrorCode, parseApiFormError } from '../../utils/apiError';
import { createControlledStudentPicker } from '../../utils/controlledStudentPicker';
import { buildIdempotencyKey } from '../../utils/idempotencyKey';
import {
  getStudentPrimaryTierPoints,
  getUtc8TodayIso,
  resolveUiLocale,
} from '../../utils/availabilityBoard';
import {
  buildStep2ConfirmationSummary,
  canSelectAnotherBatchSlot,
  checkCellBookable,
  computeFourWeekPlans,
  computeStep2VisibleRows,
  evaluateStep2BlockingReason,
  evaluateTempDurationOptions,
  getWeekdayIso,
  hmToSlotIndex,
  isCycleBlockedForNewBatch,
  isWithinTempWindowUtc8,
  locateCycleWeekByOffset,
  resolveBatchCycleOffsetFromGrid,
  resolveBatchEntryCycle,
  resolveCycleOffsetForDate,
  resolveCycleWeekForDate,
  slotIndexToHm,
  summarizeBatchConflictWarnings,
  type BatchConflictSummary,
  type PreSchedulePlanContext,
  type Step2WeekPlanStatus,
  type WeekPlanConflict,
} from '../../utils/schedulingStep2';
import M3bActionDrawerContent from '../../components/calendar/M3bActionDrawerContent.vue';
import StudentVerificationCard from '../../components/orders/StudentVerificationCard.vue';
import AvailabilityContextSheet from '../../components/scheduling/AvailabilityContextSheet.vue';
import AvailabilityRulesSheet from '../../components/scheduling/AvailabilityRulesSheet.vue';
import Step2TempDurationSheet from '../../components/scheduling/Step2TempDurationSheet.vue';
import Step2DraftFooter from '../../components/scheduling/Step2DraftFooter.vue';
import QuickTrialBookSheet, {
  type PreselectedQuickTrialStudent,
} from '../../components/scheduling/QuickTrialBookSheet.vue';
import {
  formatGroupGridFullLabel,
  getTeacherCellNameClasses,
} from '../../utils/scheduleNameDisplay';
import { addMinutesToHm, hasLessonStarted } from '../../utils/todayDispatch';
import { getIsoMonday } from '../../utils/sameTeacherMoveSlots';

const { t, tm, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const gateStore = useParentBrowseGateStore();
const profileStore = useProfileStore();
const pageHeaderStore = usePageHeaderStore();
const calendarStore = useCalendarStore();
const renewalDraftStore = useRenewalDraftStore();
const renewalOrderOriginalTeacherId = ref<string | null>(null);
const renewalOrderHasProof = ref(false);
const studentPendingRenewalState = ref<{
  studentId: string;
  hasProofPending: boolean;
  hasUnpaid1v1AutoRenewal: boolean;
} | null>(null);
let pendingRenewalFetchSeq = 0;

const FAMILY_TAB_PATHS = new Set(['/parent/schedule', '/monitor/schedule', '/admin/schedule']);

const isStaff = computed(() => authStore.hasAnyRole(['admin', 'monitor']));
const isTeacherOnly = computed(
  () => authStore.hasAnyRole(['teacher']) && !authStore.hasAnyRole(['admin', 'monitor'])
);
const isParentOnly = computed(
  () => authStore.hasAnyRole(['parent']) && !authStore.hasAnyRole(['admin', 'monitor', 'teacher'])
);
const isFamilyTabMode = computed(() => FAMILY_TAB_PATHS.has(route.path));
const isTeacherScheduleMode = computed(
  () => isTeacherOnly.value || route.path === '/teacher/schedule'
);
const showStaffControls = computed(
  () => !isFamilyTabMode.value && !isTeacherScheduleMode.value && isStaff.value
);
const isParentTeacherPickMode = computed(
  () => route.query.mode === 'parent-teacher-book' && isParentOnly.value
);
const lockedPickStudentId = computed(() => {
  const qStudent = typeof route.query.studentProfileId === 'string' ? route.query.studentProfileId : '';
  if (qStudent && familyChildren.value.some((c) => c.id === qStudent)) return qStudent;
  if (
    profileStore.currentProfileId &&
    familyChildren.value.some((c) => c.id === profileStore.currentProfileId)
  ) {
    return profileStore.currentProfileId;
  }
  return familyChildren.value[0]?.id ?? qStudent;
});
const lockedPickStudentName = computed(
  () => familyChildren.value.find((c) => c.id === lockedPickStudentId.value)?.nickname ?? ''
);
const parentTempSheetVisible = ref(false);
const parentTempTarget = ref<{ lessonDate: string; slotStartAt: string } | null>(null);
const parentTempDayCells = computed<Record<string, CalendarGridCellDto>>(() => {
  if (!parentTempTarget.value || !calendarStore.grid) return {};
  return (
    calendarStore.grid.days.find((d) => d.lessonDate === parentTempTarget.value?.lessonDate)
      ?.cells ?? {}
  );
});
const parentTempLockedPriceTier = computed<number | null>(() => {
  if (!isParentTeacherPickMode.value || !parentTempTarget.value) return null;
  const datePrice = calendarStore.grid?.dateEffectivePriceMap?.[parentTempTarget.value.lessonDate];
  return datePrice ?? calendarStore.grid?.teacherMeta?.priceTierPoints ?? null;
});

function isParentStudentTempBookable(cell: CalendarGridCellDto): boolean {
  if (!(isFamilyTabMode.value || isParentOnly.value)) return false;
  if (calendarStore.viewKind !== 'STUDENT' || isStep2Draft.value) return false;
  if (calendarStore.grid?.isArchivedReadOnly) return false;
  if (cell.color !== 'GRAY_OFF' || cell.timeslotId || cell.isReadOnly || cell.conflictReason) {
    return false;
  }
  if (isExpiredNoLessonSlot(cell, calendarStore.serverNowTickMs)) {
    return false;
  }
  return isWithinTempWindowUtc8(cell.lessonDate, calendarStore.serverNowTickMs);
}

async function handleParentTempBooked(flashKeys: string[]): Promise<void> {
  await calendarStore.fetchGrid();
  calendarStore.triggerFlashSlots(flashKeys);
}

const teacherOptions = ref<DreamSelectOption[]>([]);
const studentOptions = ref<DreamSelectOption[]>([]);
const groupClassOptions = ref<DreamSelectOption[]>([]);
const foldState = ref<CalendarFoldState>(createFoldState());
const expandedGaps = computed<Record<string, boolean>>(() => foldState.value.expandedGaps);
const suppressGridWatch = ref(false);

function resetFoldState(): void {
  foldState.value = createFoldState();
}

// Step 2 scheduling context & overlays
const contextStudents = ref<AvailabilityContextStudentDto[]>([]);
const remoteContextStudents = ref<AvailabilityContextStudentDto[] | null>(null);
const contextClasses = ref<AvailabilityContextClassDto[]>([]);
const extraSelectedStudent = ref<AvailabilityContextStudentDto | null>(null);
const contextSheetVisible = ref(false);
const contextSearchLoading = ref(false);
const rulesSheetVisible = ref(false);
const tempSheetVisible = ref(false);
const tempSelectedSlot = ref<{ lessonDate: string; slotStartAt: string } | null>(null);
const tempSubmitting = ref(false);
const tempSheetError = ref('');
const draftSubmitting = ref(false);
const draftSubmitError = ref('');
const batchConfirmVisible = ref(false);
const {
  visible: under3hConfirmVisible,
  slots: under3hConfirmSlots,
  requestUnder3hConfirm,
  confirmUnder3h: handleUnder3hConfirm,
  cancelUnder3h: handleUnder3hCancel,
} = useUnder3hConfirm(() => calendarStore.serverNowTickMs);
const batchConflictSummary = ref<BatchConflictSummary | null>(null);
const batchConflictVisible = computed({
  get: () => batchConflictSummary.value !== null,
  set: (visible: boolean) => {
    if (!visible) batchConflictSummary.value = null;
  },
});

// Cell action sheet state (modalError scoped locally and cleared on open)
const cellSheetVisible = ref(false);
const selectedCell = ref<CalendarGridCellDto | null>(null);
const selectedConsecutiveCells = ref<CalendarGridCellDto[]>([]);
const overrideReason = ref('');
const quickBookMode = ref(false);
const quickBookStudentId = ref('');
const quickBookCount = ref('1');
const quickBookPaymentConfirmed = ref(false);
const quickBookActionMode = ref<'PAID' | 'HOLD'>('PAID');
const quickBookOffline = ref(typeof navigator !== 'undefined' ? !navigator.onLine : false);
function syncOnlineStatus(): void {
  quickBookOffline.value = typeof navigator !== 'undefined' ? !navigator.onLine : false;
}

// Pre-schedule confirm modal state (M3D Step 2 1v1)
const preScheduleConfirmVisible = ref(false);
const preScheduleUseExistingCredits = ref(true);
const preScheduleHasExtraPrepFee = ref(false);
const preScheduleReceivedPoints = ref<number | string>(0);
const preScheduleForceReason = ref('');
const preScheduleDuplicateConfirmed = ref(false);
const preScheduleDuplicateWarning = ref(false);
const preScheduleModalError = ref('');
const preScheduleFieldErrors = ref<Record<string, string>>({});
const preSchedulePendingSlots = ref<DraftSlotItem[]>([]);
const preScheduleSubmitting = ref(false);
const quickBookCandidateMap = ref<Record<string, SchedulingStudentCandidateDto>>({});
const modalError = ref('');
const actionSubmitting = ref(false);

// M3A-3 Group Class Makeup Sheet state
const groupMakeupSheetVisible = ref(false);
const groupMakeupTarget = ref<{ lessonDate: string; slotStartAt: string } | null>(null);

// M3A-4 Sticky Teacher Status Card & Load Sheet state
const teachersLoadItems = ref<MonitorTeacherWeeklyLoadItem[]>([]);
const teachersLoadLoading = ref(false);
const teachersLoadError = ref('');
const teachersLoadSheetVisible = ref(false);

// Grid same-teacher move mode state
const gridMoveState = ref<{
  timeslotIds: string[];
  isGroup: boolean;
  count: number;
  targetKeys: Set<string>;
} | null>(null);
const pendingGridMoveTarget = ref<{ lessonDate: string; slotStartAt: string } | null>(null);
const gridMoveSubmitting = ref(false);

// Inline ClassIn QR preview modal state
const cellClassinQrVisible = ref(false);
const cellClassinQrUrl = ref('');
const cellClassinQrLoading = ref(false);
const cellClassinQrError = ref('');

// Cell multi-courseware note expansion & sample image lightbox state
const coursewareNoteExpanded = ref<Record<string, boolean>>({});
const coursewareImagePreview = ref<{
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

const quickBookStudentPicker = createControlledStudentPicker({
  dynamicOptions: studentOptions,
  fetchCandidates: async (q: string) => {
    if (!selectedCell.value) return [];
    const count = Math.min(4, Math.max(1, Number(quickBookCount.value) || 1));
    const res = await searchSchedulingStudentCandidates({
      q,
      lessonDate: selectedCell.value.lessonDate,
      slotStartAt: selectedCell.value.slotStartAt,
      count,
    });
    return res.items.slice(0, 10).map((item) => {
      quickBookCandidateMap.value[item.id] = item;
      const parts = [
        t('calendar.quickBookAvailableLessons', { count: item.availableLessonCount }),
      ];
      if (item.hasSlotConflict) {
        parts.push(t('calendar.quickBookSlotConflict'));
      }
      return {
        value: item.id,
        label: item.nickname,
        description: parts.join(' · '),
      };
    });
  },
  fetchVerification: getStudentOrderVerificationSummary,
  messages: {
    emptyDynamicGuide: t('orders.studentEmptyGuide'),
    minLengthHint: t('orders.studentSearchMinLength'),
    noMatchText: t('orders.studentSearchNoMatch'),
  },
});

const isGroupClassArchivedReadOnly = computed(
  () =>
    calendarStore.viewKind === 'GROUP_CLASS' &&
    Boolean(calendarStore.grid?.isArchivedReadOnly || calendarStore.grid?.groupMeta?.isArchivedReadOnly)
);

const isStudentArchivedReadOnly = computed(
  () =>
    calendarStore.viewKind === 'STUDENT' &&
    Boolean(
      calendarStore.grid?.isArchivedReadOnly ||
        calendarStore.grid?.days.some((d) =>
          Object.values(d.cells).some((c) => c.isGroupArchivedReadOnly)
        )
    )
);

const showStickyTeacherLoadCard = computed(
  () =>
    showStaffControls.value &&
    !isParentTeacherPickMode.value &&
    calendarStore.viewKind === 'TEACHER' &&
    !isStep2Draft.value &&
    Boolean(calendarStore.grid?.teacherMeta)
);

const currentTeacherLoadItem = computed(
  () => teachersLoadItems.value.find((item) => item.teacherId === calendarStore.targetId) ?? null
);

const selectedQuickBookCandidate = computed<SchedulingStudentCandidateDto | null>(
  () => quickBookCandidateMap.value[quickBookStudentId.value] ?? null
);

const selectedQuickBookContextStudent = computed<AvailabilityContextStudentDto | null>(
  () => contextStudents.value.find((s) => s.id === quickBookStudentId.value) ?? null
);

const quickBookAvailableTsCount = computed(() => {
  if (selectedQuickBookCandidate.value) {
    return selectedQuickBookCandidate.value.availableLessonCount;
  }
  return selectedQuickBookContextStudent.value?.totalUnscheduledCount ?? 0;
});

const quickBookStudentTiers = computed<Array<{ priceTierPoints: number; unscheduledCount: number }>>(
  () => {
    if (selectedQuickBookCandidate.value) {
      return selectedQuickBookCandidate.value.tiersByPrice;
    }
    const ctx = selectedQuickBookContextStudent.value;
    if (!ctx) return [];
    return Object.entries(ctx.tiersByPrice)
      .map(([pts, cnt]) => ({
        priceTierPoints: Number(pts),
        unscheduledCount: Number(cnt),
      }))
      .filter((item) => item.unscheduledCount > 0);
  }
);

const quickBookTeacherPriceTier = computed<number | null>(() => {
  if (selectedCell.value) {
    const datePrice = calendarStore.grid?.dateEffectivePriceMap?.[selectedCell.value.lessonDate];
    if (typeof datePrice === 'number') return datePrice;
  }
  return calendarStore.grid?.teacherMeta?.priceTierPoints ?? null;
});

const quickBookShouldConsumeExistingTs = computed(
  () => quickBookAvailableTsCount.value > 0
);

const quickBookHasCrossTierMismatch = computed(() => {
  if (!quickBookShouldConsumeExistingTs.value) return false;
  if (quickBookTeacherPriceTier.value === null) return false;
  if (quickBookStudentTiers.value.length === 0) return false;
  return !quickBookStudentTiers.value.some(
    (tier) => tier.priceTierPoints === quickBookTeacherPriceTier.value
  );
});

const quickBookCrossTierLabel = computed(() =>
  quickBookStudentTiers.value
    .map((tier) => `${formatPriceTierIconOnly(tier.priceTierPoints)} × ${tier.unscheduledCount}`)
    .join(' / ')
);

const quickBookContactLast4 = computed<string | null>(
  () =>
    selectedQuickBookCandidate.value?.contactPhoneLast4 ??
    quickBookStudentPicker.verificationSummary.value?.contactMask ??
    null
);

const quickBookLastHolderName = computed<string | null>(
  () =>
    selectedQuickBookCandidate.value?.lastPaid1v1HolderMonitorName ??
    quickBookStudentPicker.verificationSummary.value?.lastPaidHolderName ??
    null
);

const quickBookIsCrossMonitorHolder = computed<boolean>(() =>
  Boolean(
    selectedQuickBookCandidate.value?.isCrossMonitorLastHolder ??
      quickBookStudentPicker.verificationSummary.value?.isCrossMonitor
  )
);

const viewKindOptions = computed(() => {
  if (showStaffControls.value) {
    return [
      { value: 'TEACHER', label: t('calendar.teacherView') },
      { value: 'STUDENT', label: t('calendar.studentView') },
      { value: 'GROUP_CLASS', label: t('calendar.groupClassView') },
    ];
  }
  return [];
});

const familyChildren = computed(() => authStore.dreamContext?.studentProfiles ?? []);
const isFamilyEmpty = computed(
  () => isFamilyTabMode.value && familyChildren.value.length === 0
);

const isStep2Draft = computed(
  () => !isFamilyTabMode.value && calendarStore.draftMode !== null
);
const isBatchDraftMode = computed(
  () => calendarStore.draftMode === 'FIXED_4W' || calendarStore.draftMode === 'GROUP_4W'
);
const isTempDraftMode = computed(() => calendarStore.draftMode === 'TEMP_1V1');
const isRenewalMode = computed(() => calendarStore.renewalContext !== null);
const renewalOrderId = computed(() => calendarStore.renewalContext?.orderId ?? '');

const activeContextStudents = computed(
  () => remoteContextStudents.value ?? contextStudents.value
);

const selectedContextStudent = computed<AvailabilityContextStudentDto | null>(() => {
  if (!calendarStore.draftStudentId) return null;
  const fromList = activeContextStudents.value.find(
    (s) => s.id === calendarStore.draftStudentId
  );
  if (fromList) return fromList;
  if (extraSelectedStudent.value?.id === calendarStore.draftStudentId) {
    return extraSelectedStudent.value;
  }
  return null;
});

const selectedContextClass = computed<AvailabilityContextClassDto | null>(() => {
  if (!calendarStore.draftClassId) return null;
  return contextClasses.value.find((c) => c.id === calendarStore.draftClassId) ?? null;
});

const isClassDraftMode = computed(
  () =>
    calendarStore.draftMode === 'GROUP_4W' ||
    calendarStore.draftMode === 'GROUP_MAKEUP' ||
    Boolean(selectedContextClass.value)
);

const step2Role = computed<'admin' | 'monitor' | 'parent' | 'teacher'>(() => {
  if (authStore.hasAnyRole(['admin'])) return 'admin';
  if (authStore.hasAnyRole(['monitor'])) return 'monitor';
  if (authStore.hasAnyRole(['teacher'])) return 'teacher';
  return 'parent';
});

const contextSheetRole = computed<'admin' | 'monitor' | 'parent'>(() => {
  if (step2Role.value === 'admin') return 'admin';
  if (step2Role.value === 'monitor') return 'monitor';
  return 'parent';
});

const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const myMonitorProfileId = computed(
  () => authStore.dreamContext?.monitorProfile?.id ?? null
);
const effectiveServerNowMs = computed(() => calendarStore.grid?.serverNowMs ?? Date.now());

const isSelectedCellStaffPendingReassign = computed(() => {
  const cell = selectedCell.value;
  if (!cell || !cell.timeslotId) return false;
  if (isParentOnly.value || isFamilyTabMode.value || !isStaff.value) return false;
  if (cell.leaveState !== 'PENDING_REASSIGN') return false;
  if (cell.status && cell.status !== 'SCHEDULED') return false;
  if (cell.lessonStartAt) {
    const startMs = Date.parse(cell.lessonStartAt);
    if (!Number.isNaN(startMs) && effectiveServerNowMs.value >= startMs) return false;
  } else if (hasLessonStarted(cell.lessonDate, cell.slotStartAt, effectiveServerNowMs.value)) {
    return false;
  }
  return true;
});

const selectedCellStudentQuickLinkId = computed<string | null>(() => {
  const cell = selectedCell.value;
  if (!cell) return null;
  return (
    cell.studentProfileId ||
    (calendarStore.viewKind === 'STUDENT' ? calendarStore.targetId : null) ||
    null
  );
});

const canNavigateStudentQuickLinks = computed(() => {
  const cell = selectedCell.value;
  if (!cell || !isStaff.value || isFamilyTabMode.value) return false;
  if (cell.classId || calendarStore.viewKind === 'GROUP_CLASS') return false;
  const sid = selectedCellStudentQuickLinkId.value;
  if (!sid) return false;
  if (isAdmin.value) return true;
  if (calendarStore.viewKind === 'STUDENT') return true;
  return Boolean(
    myMonitorProfileId.value &&
      cell.monitorProfileId === myMonitorProfileId.value &&
      !cell.isReadOnly
  );
});

function goToSelectedStudentProfile(): void {
  const sid = selectedCellStudentQuickLinkId.value;
  if (!sid) return;
  void router.push(`/${isAdmin.value ? 'admin' : 'monitor'}/students/${sid}`);
}

function goToSelectedStudentSchedule(): void {
  const sid = selectedCellStudentQuickLinkId.value;
  if (!sid) return;
  void router.push({
    path: '/calendar',
    query: { studentProfileId: sid, from: 'students' },
  });
}

const step2TeacherName = computed(() => {
  if (calendarStore.grid?.teacherMeta?.displayName) {
    return calendarStore.grid.teacherMeta.displayName;
  }
  const found = teacherOptions.value.find((o) => String(o.value) === calendarStore.targetId);
  return found?.label ?? t('calendar.teacherView');
});

const step2TeacherPriceTier = computed<number | null>(
  () => calendarStore.grid?.teacherMeta?.priceTierPoints ?? null
);

const step2TeacherMonitorId = computed<string | null>(
  () => calendarStore.grid?.teacherMeta?.monitorProfileId ?? null
);

const isMonitorCrossGroupTeacher = computed(
  () =>
    step2Role.value === 'monitor' &&
    step2TeacherMonitorId.value !== myMonitorProfileId.value
);

const selectedContextKind = computed<'NONE' | 'STUDENT' | 'CLASS'>(() => {
  if (selectedContextStudent.value) return 'STUDENT';
  if (selectedContextClass.value) return 'CLASS';
  return 'NONE';
});

const selectedContextId = computed(() => {
  if (selectedContextStudent.value) return selectedContextStudent.value.id;
  if (selectedContextClass.value) return selectedContextClass.value.id;
  return '';
});

const selectedStudentPrimaryTier = computed(() =>
  getStudentPrimaryTierPoints(selectedContextStudent.value)
);

const step2StudentAvailableCredits = computed(() => {
  const stu = selectedContextStudent.value;
  if (!stu) return 0;
  if (step2Role.value === 'parent' || calendarStore.draftMode === 'FIXED_4W') {
    return step2TeacherPriceTier.value !== null
      ? (stu.tiersByPrice[String(step2TeacherPriceTier.value)] ?? 0)
      : 0;
  }
  return stu.totalUnscheduledCount;
});

function formatShortMmDd(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[1]}/${parts[2]}`;
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

const cycleWeek1Start = computed(() => {
  const ws = calendarStore.grid?.weekStartDate;
  if (!ws) return '';
  return addDaysIso(ws, -(calendarStore.weekIndex - 1) * 7);
});

const cycleDateRangeText = computed(() => {
  if (!cycleWeek1Start.value) return '';
  const cycleEnd = addDaysIso(cycleWeek1Start.value, 27);
  return t('calendar.cycleRangeLabel', {
    start: formatShortMmDd(cycleWeek1Start.value),
    end: formatShortMmDd(cycleEnd),
  });
});

const weekIndexOptions = computed(() =>
  [1, 2, 3, 4].map((n) => {
    const baseLabel = t('calendar.weekLabel', { n });
    if (!cycleWeek1Start.value) {
      return { value: String(n), label: baseLabel, shortLabel: baseLabel, dateLabel: '' };
    }
    const startMmDd = formatShortMmDd(addDaysIso(cycleWeek1Start.value, (n - 1) * 7));
    return {
      value: String(n),
      label: `${baseLabel} · ${startMmDd}`,
      shortLabel: baseLabel,
      dateLabel: startMmDd,
    };
  })
);

const isAtCurrentWeek = computed(() => {
  const current = locateCycleWeekByOffset(0);
  return (
    calendarStore.cycleOffset === current.cycleOffset &&
    calendarStore.weekIndex === current.weekIndex
  );
});

const canShowBackToCurrentWeek = computed(() => !isRenewalMode.value);

const isBackToCurrentWeekDisabled = computed(
  () =>
    isAtCurrentWeek.value ||
    (isBatchDraftMode.value && step2TotalSelectedCount.value > 0)
);

function handleBackToCurrentWeek(): void {
  if (isRenewalMode.value) return;
  if (isBatchDraftMode.value && step2TotalSelectedCount.value > 0) return;
  const current = locateCycleWeekByOffset(0);
  calendarStore.cycleOffset = current.cycleOffset;
  calendarStore.weekIndex = current.weekIndex;
}

const weekdayNames = computed(() => tm('calendar.weekdays') as string[]);

const currentTargetOptions = computed<DreamSelectOption[]>(() => {
  if (calendarStore.viewKind === 'TEACHER') return teacherOptions.value;
  if (calendarStore.viewKind === 'STUDENT') return studentOptions.value;
  return groupClassOptions.value;
});

const currentTargetPlaceholder = computed(() => {
  if (calendarStore.viewKind === 'TEACHER') return t('calendar.selectTeacher');
  if (calendarStore.viewKind === 'STUDENT') return t('calendar.selectStudent');
  return t('calendar.selectGroupClass');
});

const uiLocale = computed(() => resolveUiLocale(locale.value));
const todayUtc8 = computed(() => getUtc8TodayIso(calendarStore.serverNowTickMs));

const templateWeekIdx = computed<number>(() => calendarStore.templateWeekIndex ?? 4);

const isCurrentCycleWeek4Blocked = computed(
  () =>
    isBatchDraftMode.value &&
    isCycleBlockedForNewBatch(
      calendarStore.cycleOffset,
      isRenewalMode.value,
      calendarStore.serverNowTickMs
    )
);

const fourWeekPlanResult = computed(() => {
  if (!isStep2Draft.value) return null;
  if (isBatchDraftMode.value && calendarStore.lastPlanResult) {
    return calendarStore.lastPlanResult;
  }
  return computeFourWeekPlans({
    templateSlots: calendarStore.templateSlots,
    cycleGridsByWeek: calendarStore.cycleGridsByWeek,
    weekAdjusted: calendarStore.weekAdjusted,
    weekManualSlots: calendarStore.weekManualSlots,
    isClass: isClassDraftMode.value,
    isBatchMode: isBatchDraftMode.value,
    serverNowMs: calendarStore.serverNowTickMs,
    locale: uiLocale.value,
    studentOccupiedKeys: calendarStore.studentOccupiedKeys,
    renewalOrderId: renewalOrderId.value || undefined,
    preScheduleContext: step2PreSchedulePlanContext.value,
  });
});

const step2SkippedSummaryText = computed(() => {
  const plan = fourWeekPlanResult.value;
  if (!plan || !isBatchDraftMode.value) return '';
  const parts: string[] = [];
  if (plan.totalExpiredSkippedCount > 0) {
    parts.push(t('calendar.step2.skippedExpiredPart', { count: plan.totalExpiredSkippedCount }));
  }
  if (plan.totalPreScheduleTooCloseSkippedCount > 0) {
    parts.push(
      t('calendar.step2.skippedPre24hPart', {
        count: plan.totalPreScheduleTooCloseSkippedCount,
      })
    );
  }
  if (parts.length === 0) return '';
  return t('calendar.step2.skippedSummaryLine', {
    parts: parts.join(uiLocale.value === 'en' ? ', ' : '、'),
  });
});

const currentStep2WeekPlan = computed(
  () => fourWeekPlanResult.value?.plansByWeek[calendarStore.weekIndex] ?? null
);

const step2VisibleRowsResult = computed(() => {
  if (!isStep2Draft.value) return null;
  return computeStep2VisibleRows({
    grid: calendarStore.grid,
    allCycleGrids: calendarStore.cycleGridsByWeek,
    isBatchMode: isBatchDraftMode.value,
    onlyAvailable: calendarStore.onlyAvailable,
    isClass: isClassDraftMode.value,
    isTempMode: isTempDraftMode.value,
    serverNowMs: calendarStore.serverNowTickMs,
    expandedGaps: expandedGaps.value,
    renewalOrderId: renewalOrderId.value || undefined,
    allowStaffTempWindow: isTempDraftMode.value && !isParentOnly.value,
  });
});

const foldedGapAtSlot = computed(() => {
  const map = new Map<string, { startAt: string; endAt: string; slotCount: number }>();
  for (const gap of calendarStore.grid?.foldedGaps ?? []) {
    map.set(gap.startAt, gap);
  }
  return map;
});

const activeVisibleTimeSlots = computed(() => {
  if (isStep2Draft.value && step2VisibleRowsResult.value) {
    return step2VisibleRowsResult.value.visibleSlots;
  }
  return calendarStore.grid?.visibleTimeSlots ?? [];
});

const activeFoldedGapAtSlot = computed(() => {
  if (!isStep2Draft.value || !step2VisibleRowsResult.value) {
    return foldedGapAtSlot.value;
  }
  const map = new Map<string, { startAt: string; endAt: string; slotCount: number }>();
  for (const gap of step2VisibleRowsResult.value.foldedGaps) {
    map.set(gap.startAt, gap);
  }
  return map;
});

function isGapExpandedAt(slotTime: string): boolean {
  const gap = activeFoldedGapAtSlot.value.get(slotTime);
  if (!gap) return false;
  return isFoldGapExpanded(foldState.value, gap);
}

function isSlotHiddenByFold(slotTime: string): boolean {
  return isSlotHiddenByFoldGaps(
    foldState.value,
    activeFoldedGapAtSlot.value.values(),
    slotTime
  );
}

function toggleFoldGap(startAt: string): void {
  const gap: FoldGapRange | undefined = activeFoldedGapAtSlot.value.get(startAt);
  if (!gap) return;
  foldState.value = toggleFoldGapState(
    foldState.value,
    gap,
    activeFoldedGapAtSlot.value.values()
  );
}

const canToggleFullDay = computed(
  () =>
    (calendarStore.viewKind === 'STUDENT' ||
      (calendarStore.viewKind === 'TEACHER' && !isParentTeacherPickMode.value)) &&
    !isStep2Draft.value &&
    activeFoldedGapAtSlot.value.size > 0
);

const isAllGapsExpanded = computed(() =>
  areAllGapsExpanded(foldState.value, activeFoldedGapAtSlot.value.values())
);

function toggleAllFoldGaps(): void {
  foldState.value = toggleAllFoldGapsState(
    foldState.value,
    activeFoldedGapAtSlot.value.values()
  );
}

function effectiveCellColor(cell: CalendarGridCellDto): CalendarCellColor {
  return resolveEffectiveEmptyColor(
    cell.color,
    cell.lessonDate,
    cell.slotStartAt,
    calendarStore.serverNowTickMs,
    Boolean(cell.timeslotId)
  );
}

function cellColorClasses(cell: CalendarGridCellDto): string {
  const color = effectiveCellColor(cell);
  if (color === 'GRAY_EXPIRED') {
    return 'bg-slate-100 border-slate-200 text-slate-600';
  }
  const expiredNoLesson = isExpiredNoLessonSlot(cell, calendarStore.serverNowTickMs);
  if (isParentTeacherPickMode.value) {
    if (cell.conflictReason === 'CHILD_CONFLICT') {
      return 'bg-amber-50/80 border-amber-200 text-amber-800 cursor-not-allowed';
    }
    if (color !== 'GREEN_OPEN') {
      return 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed opacity-75';
    }
  }
  if (isParentStudentTempBookable(cell)) {
    return 'bg-slate-100 border-slate-200 text-slate-600 hover:border-indigo-300 hover:bg-indigo-50/60 cursor-pointer';
  }
  const map: Record<CalendarCellColor, string> = {
    ORANGE_FIXED: 'bg-orange-100 border-orange-400 text-orange-950',
    YELLOW_TEMP: 'bg-yellow-50 border-yellow-300 text-yellow-900',
    BLUE_SUBBED: 'bg-blue-50 border-blue-300 text-blue-900',
    PURPLE_SUB_COVER: 'bg-purple-50 border-purple-300 text-purple-900',
    TEAL_GROUP: 'border-2 border-teal-400 bg-teal-50 text-teal-950', // dream-ui-allow: group-class-teal
    RED_LEAVE: 'bg-rose-50 border-rose-200 text-rose-700',
    RED_LEAVE_PENDING: 'bg-rose-50 border-rose-200 text-rose-700',
    GRAY_OFF: 'bg-slate-100 border-slate-200 text-slate-600',
    GRAY_EXPIRED: 'bg-slate-100 border-slate-200 text-slate-600',
    GREEN_OPEN: expiredNoLesson
      ? 'bg-emerald-50/80 border-emerald-200 text-emerald-700'
      : 'bg-emerald-50/80 border-emerald-200 text-emerald-700 hover:bg-emerald-100',
    GRAY_GROUP_OCCUPIED: 'bg-slate-100 border-slate-300 text-slate-600',
    RENEWAL_HOLD: cell.isGroupHold
      ? 'bg-teal-50/70 border-teal-400 border-dashed text-teal-800' // dream-ui-allow: group-class-teal
      : 'bg-orange-50/70 border-orange-400 border-dashed text-orange-800',
    PRE_SCHEDULE_FIXED_HOLD:
      'bg-orange-50/70 border-orange-400 border-dashed text-orange-800',
    PRE_SCHEDULE_TEMP_HOLD:
      'bg-yellow-50/80 border-yellow-400 border-dashed text-yellow-900',
  };
  const baseClass = map[color] ?? 'bg-slate-100 border-slate-200 text-slate-600';
  if (expiredNoLesson) return `${baseClass} opacity-60`;
  if (color === 'GRAY_OFF' && cell.isReadOnly) {
    return `${baseClass} opacity-60 cursor-default`;
  }
  return baseClass;
}

const isResponsibleForCurrentTeacher = computed(() => {
  if (isFamilyTabMode.value || isParentOnly.value || isTeacherScheduleMode.value) return false;
  if (isAdmin.value) return true;
  if (!isStaff.value) return false;
  const teacherMonitorId = calendarStore.grid?.teacherMeta?.monitorProfileId ?? null;
  return Boolean(myMonitorProfileId.value && teacherMonitorId === myMonitorProfileId.value);
});

const step2PreSchedulePlanContext = computed<PreSchedulePlanContext | null>(() => {
  if (calendarStore.draftMode !== 'FIXED_4W' || isRenewalMode.value) return null;
  if (!isResponsibleForCurrentTeacher.value) return null;
  return {
    enabled: true,
    availableSameTierCredits: step2StudentAvailableCredits.value,
    useExistingCreditsFirst: preScheduleConfirmVisible.value
      ? preScheduleUseExistingCredits.value
      : true,
  };
});

watch(preScheduleConfirmVisible, (visible) => {
  if (!visible) {
    preScheduleUseExistingCredits.value = true;
  }
});

watch(
  step2PreSchedulePlanContext,
  (ctx) => {
    calendarStore.setPreScheduleContext(ctx);
  },
  { immediate: true, deep: true }
);

const selectedCellIsPreScheduleHold = computed(() =>
  Boolean(selectedCell.value && isPreScheduleHoldColor(selectedCell.value.color))
);

const preScheduleHoldKindLabel = computed(() =>
  selectedCell.value?.color === 'PRE_SCHEDULE_TEMP_HOLD'
    ? t('calendar.preSchedule.kindTemp')
    : t('calendar.preSchedule.kindFixed')
);

const canManageSelectedTeacherSlot = computed(() => {
  if (calendarStore.viewKind !== 'TEACHER') return false;
  if (isFamilyTabMode.value || isParentOnly.value) return false;
  const cell = selectedCell.value;
  if (!cell || cell.isReadOnly) return false;
  const teacherStatus = calendarStore.grid?.teacherMeta?.status;
  if (teacherStatus === 'PENDING_BIND' || teacherStatus === 'RESIGNED') return false;
  const resignationDate = calendarStore.grid?.resignationDate;
  if (resignationDate && cell.lessonDate >= resignationDate) return false;
  if (isAdmin.value) return true;
  if (isTeacherScheduleMode.value) return true;
  if (isStaff.value) {
    const teacherMonitorId = calendarStore.grid?.teacherMeta?.monitorProfileId ?? null;
    return Boolean(myMonitorProfileId.value && teacherMonitorId === myMonitorProfileId.value);
  }
  return false;
});

const legendItems = computed(() => [
  { color: 'ORANGE_FIXED', swatch: 'bg-orange-100 border-orange-400' },
  { color: 'YELLOW_TEMP', swatch: 'bg-yellow-50 border-yellow-300' },
  { color: 'BLUE_SUBBED', swatch: 'bg-blue-50 border-blue-300' },
  { color: 'PURPLE_SUB_COVER', swatch: 'bg-purple-50 border-purple-300' },
  { color: 'TEAL_GROUP', swatch: 'bg-teal-50 border-2 border-teal-400' }, // dream-ui-allow: group-class-teal
  { color: 'GREEN_OPEN', swatch: 'bg-emerald-50/80 border-emerald-200' },
  { color: 'RED_LEAVE', swatch: 'bg-rose-50 border-rose-200' },
  { color: 'GRAY_OFF', swatch: 'bg-slate-100 border-slate-200' },
  { color: 'RENEWAL_HOLD', swatch: 'bg-orange-50/70 border-orange-400 border-dashed' },
  { color: 'PRE_SCHEDULE_TEMP_HOLD', swatch: 'bg-yellow-50/80 border-yellow-400 border-dashed' },
]);

const studentUnscheduledItems = computed<StudentUnscheduledSummaryItem[]>(() => {
  const items = calendarStore.grid?.unscheduledSummary ?? [];
  return items
    .filter((item) => item.count > 0)
    .slice()
    .sort(
      (a, b) =>
        a.priceTierPoints - b.priceTierPoints ||
        a.extraPrepFeePoints - b.extraPrepFeePoints
    );
});

function formatUnscheduledSummaryItem(item: StudentUnscheduledSummaryItem): string {
  const icon = formatPriceTierIconOnly(item.priceTierPoints);
  if (item.extraPrepFeePoints === 10) {
    return `${icon} (+${item.extraPrepFeePoints}) × ${item.count}`;
  }
  return `${icon} × ${item.count}`;
}

const studentNameMap = computed(() => {
  const map = new Map<string, string>();
  for (const opt of studentOptions.value) {
    map.set(String(opt.value), opt.label);
  }
  return map;
});

function resolveCellLabel(cell: CalendarGridCellDto): string {
  const color = effectiveCellColor(cell);
  if (color === 'GRAY_EXPIRED') {
    return t('calendar.cell.expired');
  }
  if (color === 'GRAY_OFF' && cell.isLocked && !isParentTeacherPickMode.value) {
    return t('calendar.cell.closed');
  }
  if (isParentTeacherPickMode.value) {
    if (cell.conflictReason === 'CHILD_CONFLICT') {
      return t('calendar.parentBooking.childConflictCell');
    }
    if (color !== 'GREEN_OPEN') {
      return t('calendar.parentBooking.unavailableCell');
    }
    return t('calendar.colors.GREEN_OPEN');
  }
  return resolveWeekCellLabel({
    cell: color === cell.color ? cell : { ...cell, color },
    viewKind: calendarStore.viewKind,
    studentNameMap: studentNameMap.value,
    colorLabel: t(`calendar.colors.${color}`),
  });
}

function isGroupWeekCell(cell: CalendarGridCellDto): boolean {
  return cell.spanRows === 2 || cell.color === 'TEAL_GROUP' || Boolean(cell.classId);
}

function isSubbedWeekCell(cell: CalendarGridCellDto): boolean {
  return (
    cell.subRole === 'ORIGINAL' ||
    cell.subRole === 'COVER' ||
    cell.color === 'BLUE_SUBBED' ||
    cell.color === 'PURPLE_SUB_COVER'
  );
}

function resolveWeekCellNameClasses(cell: CalendarGridCellDto): string {
  if (calendarStore.viewKind === 'STUDENT') {
    const teacherName =
      cell.currentTeacherName || cell.originalTeacherName || cell.teacherShortName;
    if (teacherName) return getTeacherCellNameClasses(teacherName);
  }
  return 'text-[10px] leading-tight overflow-hidden whitespace-nowrap text-clip';
}

function resolveCellBadge(cell: CalendarGridCellDto): string {
  if (cell.color === 'RENEWAL_HOLD' || isPreScheduleHoldColor(cell.color)) {
    return t('calendar.badges.hold');
  }
  if (cell.color === 'TEAL_GROUP' || cell.classId) return t('calendar.badges.group');
  if (
    cell.subRole === 'ORIGINAL' ||
    cell.subRole === 'COVER' ||
    cell.color === 'BLUE_SUBBED' ||
    cell.color === 'PURPLE_SUB_COVER'
  ) {
    return t('calendar.badges.sub');
  }
  return '';
}

function selectParentChild(childId: string): void {
  profileStore.selectProfile(childId);
  calendarStore.fetchGrid({ kind: 'STUDENT', id: childId });
}

function isDraftSelected(lessonDate: string, slotStartAt: string): boolean {
  const list = calendarStore.draftSlotsByWeek[calendarStore.weekIndex] ?? [];
  return list.some((s) => s.lessonDate === lessonDate && s.slotStartAt === slotStartAt);
}

function isSecondOfSelectedGroup(lessonDate: string, slotTime: string): boolean {
  if (!isStep2Draft.value || !isClassDraftMode.value) return false;
  const idx = hmToSlotIndex(slotTime);
  if (idx <= 0) return false;
  const prevHm = slotIndexToHm(idx - 1);
  return isDraftSelected(lessonDate, prevHm);
}

const currentConflictMap = computed(() => {
  const map = new Map<string, WeekPlanConflict>();
  for (const c of currentStep2WeekPlan.value?.conflicts ?? []) {
    map.set(`${c.lessonDate}|${c.slotStartAt}`, c);
  }
  return map;
});

function step2ConflictAt(lessonDate: string, slotStartAt: string): WeekPlanConflict | undefined {
  return currentConflictMap.value.get(`${lessonDate}|${slotStartAt}`);
}

function isStudentOccupiedCell(lessonDate: string, slotStartAt: string): boolean {
  return calendarStore.studentOccupiedKeys.has(`${lessonDate}|${slotStartAt}`);
}

function step2CellBookable(lessonDate: string, slotStartAt: string): { ok: boolean; reason?: string } {
  if (isStudentOccupiedCell(lessonDate, slotStartAt)) {
    return { ok: false, reason: t('calendar.step2.studentConflict') };
  }
  if (!calendarStore.grid) return { ok: false };
  return checkCellBookable(
    calendarStore.grid,
    lessonDate,
    slotStartAt,
    isClassDraftMode.value,
    isTempDraftMode.value,
    calendarStore.serverNowTickMs,
    uiLocale.value,
    renewalOrderId.value || undefined,
    isTempDraftMode.value && !isParentOnly.value
  );
}

function canSelectBatchSlotOrWarn(
  lessonDate: string,
  slotStartAt: string,
  slotsToAdd = 1
): boolean {
  if (isDraftSelected(lessonDate, slotStartAt)) return true;
  const mode = calendarStore.draftMode;
  if (mode !== 'FIXED_4W' && mode !== 'GROUP_4W') return true;

  // Responsible monitor / admin on 1v1 fixed mode may select slots beyond K (triggers manual pre-schedule).
  if (mode === 'FIXED_4W' && isResponsibleForCurrentTeacher.value && !isRenewalMode.value) {
    return true;
  }

  const teacherTierCredits =
    mode === 'FIXED_4W' && selectedContextStudent.value
      ? step2TeacherPriceTier.value !== null
        ? (selectedContextStudent.value.tiersByPrice[String(step2TeacherPriceTier.value)] ?? null)
        : selectedContextStudent.value.totalUnscheduledCount
      : null;

  const check = canSelectAnotherBatchSlot({
    mode,
    totalSelectedCount: fourWeekPlanResult.value?.totalSelectedCount ?? 0,
    teacherTierCredits,
    groupUnscheduledCount:
      mode === 'GROUP_4W' ? (selectedContextClass.value?.unscheduledCount ?? null) : null,
    slotsToAdd,
    renewalLessonCount: calendarStore.renewalContext?.lessonCount,
  });

  if (!check.ok) {
    if (check.reasonKey) {
      calendarStore.error = t(check.reasonKey, check.reasonParams ?? {});
    }
    return false;
  }
  return true;
}

function willBatchClickRemove(
  lessonDate: string,
  slotStartAt: string,
  weekday: number
): boolean {
  const week = calendarStore.weekIndex;
  if (week === templateWeekIdx.value) {
    return calendarStore.templateSlots.some(
      (s) => s.weekday === weekday && s.slotStartAt === slotStartAt
    );
  }
  if (week > templateWeekIdx.value) {
    return false;
  }
  if (calendarStore.weekAdjusted[week]) {
    return (calendarStore.weekManualSlots[week] ?? []).some(
      (s) => s.lessonDate === lessonDate && s.slotStartAt === slotStartAt
    );
  }
  return (calendarStore.draftSlotsByWeek[week] ?? []).some(
    (s) => s.lessonDate === lessonDate && s.slotStartAt === slotStartAt
  );
}

function projectTemplateSlotsToAdd(weekday: number, slotStartAt: string): number {
  const before = fourWeekPlanResult.value?.totalSelectedCount ?? 0;
  calendarStore.toggleTemplateSlot(weekday, slotStartAt);
  const after = fourWeekPlanResult.value?.totalSelectedCount ?? 0;
  calendarStore.toggleTemplateSlot(weekday, slotStartAt);
  return Math.max(0, after - before);
}

function step2SelectedTagLabel(): string {
  if (isClassDraftMode.value) return t('calendar.step2.cellSelectedDouble');
  if (isBatchDraftMode.value) {
    if (calendarStore.weekIndex === templateWeekIdx.value) {
      return t('calendar.step2.cellSelectedTemplate');
    }
    if (calendarStore.weekAdjusted[calendarStore.weekIndex]) {
      return t('calendar.step2.cellSelectedAdjusted');
    }
    return t('calendar.step2.cellSelectedFollow');
  }
  return t('calendar.step2.cellSelectedSingle');
}

function isFlashSlot(lessonDate: string, slotStartAt: string): boolean {
  return calendarStore.flashSlotKeys.includes(`${lessonDate}|${slotStartAt}`);
}

const expiredSheetVisible = ref(false);
const expiredSheetSubtitle = ref('');
const expiredSheetTitle = ref('');
const expiredSheetBody = ref('');

function handleCellClick(cell: CalendarGridCellDto, dayWeekday?: number): void {
  const cellColor = effectiveCellColor(cell);
  if (
    cellColor === 'GRAY_EXPIRED' ||
    isExpiredNoLessonSlot(cell, calendarStore.serverNowTickMs)
  ) {
    expiredSheetSubtitle.value = `${cell.lessonDate} ${cell.slotStartAt}-${cell.slotEndAt}`;
    if (cell.color === 'RED_LEAVE') {
      expiredSheetTitle.value = t('calendar.expired.leaveTitle');
      expiredSheetBody.value = t('calendar.expired.leaveBody');
    } else if (cell.color === 'GRAY_OFF' && cell.isLocked) {
      expiredSheetTitle.value = t('calendar.expired.lockedTitle');
      expiredSheetBody.value = t('calendar.expired.lockedBody');
    } else {
      expiredSheetTitle.value = t('calendar.expired.title');
      expiredSheetBody.value = t('calendar.expired.body');
    }
    expiredSheetVisible.value = true;
    return;
  }
  if (isStep2Draft.value) {
    if (cell.color === 'GREEN_OPEN') {
      if (isTempDraftMode.value) {
        if (isRenewalMode.value) {
          const alreadySelected = calendarStore.selectedMakeupSlots.some(
            (s) => s.lessonDate === cell.lessonDate && s.slotStartAt === cell.slotStartAt
          );
          if (alreadySelected) {
            calendarStore.error = '';
            draftSubmitError.value = '';
            calendarStore.toggleMakeupSlot(cell.lessonDate, cell.slotStartAt);
            return;
          }
          const allowStaffTempWindow = !isParentOnly.value;
          const tempWindowErrorKey = allowStaffTempWindow
            ? 'calendar.step2.tempWindowErrorStaff'
            : 'calendar.step2.tempWindowError';
          if (
            !isWithinTempWindowUtc8(
              cell.lessonDate,
              effectiveServerNowMs.value,
              allowStaffTempWindow
            )
          ) {
            calendarStore.error = t(tempWindowErrorKey);
            return;
          }
          const bookCheck = step2CellBookable(cell.lessonDate, cell.slotStartAt);
          if (!bookCheck.ok) {
            calendarStore.error = bookCheck.reason ?? t(tempWindowErrorKey);
            return;
          }
          const maxLessons = calendarStore.renewalContext?.lessonCount ?? 0;
          if (
            maxLessons > 0 &&
            calendarStore.selectedMakeupSlots.length >= maxLessons
          ) {
            calendarStore.error = t('calendar.step2.renewalCountError', {
              selected: calendarStore.selectedMakeupSlots.length + 1,
              total: maxLessons,
            });
            return;
          }
          calendarStore.error = '';
          draftSubmitError.value = '';
          calendarStore.toggleMakeupSlot(cell.lessonDate, cell.slotStartAt);
          return;
        }
        const allowStaffTempWindow = !isParentOnly.value;
        const tempWindowErrorKey = allowStaffTempWindow
          ? 'calendar.step2.tempWindowErrorStaff'
          : 'calendar.step2.tempWindowError';
        if (!isWithinTempWindowUtc8(cell.lessonDate, effectiveServerNowMs.value, allowStaffTempWindow)) {
          calendarStore.error = t(tempWindowErrorKey);
          return;
        }
        if (selectedContextClass.value) {
          calendarStore.error = t('calendar.step2.tempNoClassForTemp');
          return;
        }
        const bookCheck = step2CellBookable(cell.lessonDate, cell.slotStartAt);
        if (!bookCheck.ok) {
          calendarStore.error = bookCheck.reason ?? t(tempWindowErrorKey);
          return;
        }
        calendarStore.error = '';
        tempSelectedSlot.value = { lessonDate: cell.lessonDate, slotStartAt: cell.slotStartAt };
        tempSheetError.value = '';
        tempSheetVisible.value = true;
        return;
      }

      if (isBatchDraftMode.value) {
        if (
          isCurrentCycleWeek4Blocked.value ||
          calendarStore.weekIndex > templateWeekIdx.value ||
          currentStep2WeekPlan.value?.isHardBlockedWeek
        ) {
          return;
        }
        const wd = dayWeekday ?? getWeekdayIso(cell.lessonDate);
        if (!willBatchClickRemove(cell.lessonDate, cell.slotStartAt, wd)) {
          const bookCheck = step2CellBookable(cell.lessonDate, cell.slotStartAt);
          if (!bookCheck.ok) return;
          const slotsToAdd =
            calendarStore.weekIndex === templateWeekIdx.value
              ? projectTemplateSlotsToAdd(wd, cell.slotStartAt)
              : 1;
          if (!canSelectBatchSlotOrWarn(cell.lessonDate, cell.slotStartAt, slotsToAdd)) return;
        }
        calendarStore.error = '';
        draftSubmitError.value = '';
        if (calendarStore.weekIndex === templateWeekIdx.value) {
          calendarStore.toggleTemplateSlot(wd, cell.slotStartAt);
        } else {
          calendarStore.toggleWeekManualSlot(
            calendarStore.weekIndex,
            cell.lessonDate,
            wd,
            cell.slotStartAt,
            currentStep2WeekPlan.value?.slots ?? []
          );
        }
        return;
      }

      if (calendarStore.draftMode === 'GROUP_MAKEUP') {
        const alreadySelected = calendarStore.selectedMakeupSlots.some(
          (s) => s.lessonDate === cell.lessonDate && s.slotStartAt === cell.slotStartAt
        );
        if (alreadySelected) {
          calendarStore.error = '';
          draftSubmitError.value = '';
          calendarStore.toggleMakeupSlot(cell.lessonDate, cell.slotStartAt);
          return;
        }
        const bookCheck = step2CellBookable(cell.lessonDate, cell.slotStartAt);
        if (!bookCheck.ok) return;
        if (
          selectedContextClass.value &&
          calendarStore.selectedMakeupSlots.length >= selectedContextClass.value.unscheduledCount
        ) {
          calendarStore.error = t('calendar.step2.makeupLimitError');
          return;
        }
        calendarStore.error = '';
        draftSubmitError.value = '';
        calendarStore.toggleMakeupSlot(cell.lessonDate, cell.slotStartAt);
        return;
      }
    }

    if (
      isRenewalMode.value &&
      renewalOrderId.value &&
      cell.orderId === renewalOrderId.value &&
      cell.color === 'PRE_SCHEDULE_TEMP_HOLD' &&
      calendarStore.draftMode === 'TEMP_1V1'
    ) {
      const alreadySelected = calendarStore.selectedMakeupSlots.some(
        (s) => s.lessonDate === cell.lessonDate && s.slotStartAt === cell.slotStartAt
      );
      if (!alreadySelected) {
        const bookCheck = step2CellBookable(cell.lessonDate, cell.slotStartAt);
        if (!bookCheck.ok) return;
        const maxLessons = calendarStore.renewalContext?.lessonCount ?? 0;
        if (
          maxLessons > 0 &&
          calendarStore.selectedMakeupSlots.length >= maxLessons
        ) {
          calendarStore.error = t('calendar.step2.renewalCountError', {
            selected: calendarStore.selectedMakeupSlots.length + 1,
            total: maxLessons,
          });
          return;
        }
      }
      calendarStore.error = '';
      draftSubmitError.value = '';
      calendarStore.toggleMakeupSlot(cell.lessonDate, cell.slotStartAt);
      return;
    }

    if (
      ((cell.color === 'RENEWAL_HOLD' && !cell.isGroupHold) ||
        (isRenewalMode.value &&
          renewalOrderId.value &&
          cell.orderId === renewalOrderId.value &&
          cell.color === 'PRE_SCHEDULE_FIXED_HOLD')) &&
      calendarStore.draftMode === 'FIXED_4W'
    ) {
      if (
        isCurrentCycleWeek4Blocked.value ||
        calendarStore.weekIndex > templateWeekIdx.value ||
        currentStep2WeekPlan.value?.isHardBlockedWeek
      ) {
        return;
      }
      const wd = dayWeekday ?? getWeekdayIso(cell.lessonDate);
      if (!willBatchClickRemove(cell.lessonDate, cell.slotStartAt, wd)) {
        const bookCheck = step2CellBookable(cell.lessonDate, cell.slotStartAt);
        if (!bookCheck.ok) return;
        const slotsToAdd =
          calendarStore.weekIndex === templateWeekIdx.value
            ? projectTemplateSlotsToAdd(wd, cell.slotStartAt)
            : 1;
        if (!canSelectBatchSlotOrWarn(cell.lessonDate, cell.slotStartAt, slotsToAdd)) return;
      }
      calendarStore.error = '';
      draftSubmitError.value = '';
      if (calendarStore.weekIndex === templateWeekIdx.value) {
        calendarStore.toggleTemplateSlot(wd, cell.slotStartAt);
      } else {
        calendarStore.toggleWeekManualSlot(
          calendarStore.weekIndex,
          cell.lessonDate,
          wd,
          cell.slotStartAt,
          currentStep2WeekPlan.value?.slots ?? []
        );
      }
    }
    return;
  }

  if (isParentTeacherPickMode.value) {
    if (cell.color === 'GREEN_OPEN' && !cell.isReadOnly && !cell.conflictReason) {
      const target = { lessonDate: cell.lessonDate, slotStartAt: cell.slotStartAt };
      void gateStore.requestBrowseAction(() => {
        parentTempTarget.value = target;
        parentTempSheetVisible.value = true;
      });
    }
    return;
  }

  if (isParentStudentTempBookable(cell)) {
    const target = { lessonDate: cell.lessonDate, slotStartAt: cell.slotStartAt };
    void gateStore.requestBrowseAction(() => {
      parentTempTarget.value = target;
      parentTempSheetVisible.value = true;
    });
    return;
  }

  if (
    calendarStore.viewKind === 'GROUP_CLASS' &&
    !gridMoveState.value &&
    !isGroupClassArchivedReadOnly.value &&
    cell.color === 'GREEN_OPEN' &&
    cell.spanRows === 2 &&
    (calendarStore.grid?.groupMeta?.unscheduledCount ?? 0) >= 1
  ) {
    groupMakeupTarget.value = {
      lessonDate: cell.lessonDate,
      slotStartAt: cell.slotStartAt,
    };
    groupMakeupSheetVisible.value = true;
    return;
  }

  if (isPreScheduleHoldColor(cell.color)) {
    if ((isParentOnly.value || isFamilyTabMode.value) && cell.orderId) {
      void router.push(`/orders/${cell.orderId}`);
      return;
    }
    selectedCell.value = cell;
    selectedConsecutiveCells.value = [];
    overrideReason.value = '';
    quickBookMode.value = false;
    modalError.value = '';
    cellSheetVisible.value = true;
    return;
  }

  if ((cell.isReadOnly && !cell.timeslotId) || cell.color === 'GRAY_GROUP_OCCUPIED') return;

  if (gridMoveState.value) {
    const key = `${cell.lessonDate}|${cell.slotStartAt}`;
    if (gridMoveState.value.targetKeys.has(key)) {
      pendingGridMoveTarget.value = {
        lessonDate: cell.lessonDate,
        slotStartAt: cell.slotStartAt,
      };
    }
    return;
  }

  selectedCell.value = cell;
  const day = calendarStore.grid?.days.find((d) => d.lessonDate === cell.lessonDate);
  selectedConsecutiveCells.value = cell.timeslotId
    ? findConsecutiveWeekGridCells(day?.cells, cell)
    : [];
  overrideReason.value = '';
  quickBookMode.value = false;
  quickBookStudentPicker.reset();
  quickBookStudentId.value = studentOptions.value[0]?.value ? String(studentOptions.value[0].value) : '';
  quickBookCount.value = '1';
  modalError.value = '';
  coursewareNoteExpanded.value = {};
  cellSheetVisible.value = true;
}

// Shared QuickTrialBookSheet state (Teacher Calendar & Step 2 Temp 1v1)
const quickTrialSheetVisible = ref(false);
const quickTrialEntrySource = ref<'TEACHER_CALENDAR' | 'STEP2_TEMP'>('TEACHER_CALENDAR');
const quickTrialLessonDate = ref('');
const quickTrialSlotStartAt = ref('');
const quickTrialMaxOpenSlots = ref(1);
const quickTrialPreselectedStudent = ref<PreselectedQuickTrialStudent | null>(null);
const quickTrialInitialStudentMode = ref<'EXISTING' | 'NEW_TRIAL'>('EXISTING');

function computeMaxConsecutiveOpenInWeekGrid(lessonDate: string, slotStartAt: string): number {
  const day = calendarStore.grid?.days.find((d) => d.lessonDate === lessonDate);
  if (!day) return 1;
  let count = 0;
  let cursor: string | null = slotStartAt;
  while (cursor && count < 4) {
    if (day.cells[cursor]?.color !== 'GREEN_OPEN') break;
    count += 1;
    cursor = addMinutesToHm(cursor, 30);
  }
  return Math.max(1, count);
}

function openQuickTrialFromTeacherCalendar(): void {
  if (!selectedCell.value || !calendarStore.targetId) return;
  quickTrialEntrySource.value = 'TEACHER_CALENDAR';
  quickTrialLessonDate.value = selectedCell.value.lessonDate;
  quickTrialSlotStartAt.value = selectedCell.value.slotStartAt;
  quickTrialMaxOpenSlots.value = computeMaxConsecutiveOpenInWeekGrid(
    selectedCell.value.lessonDate,
    selectedCell.value.slotStartAt
  );
  quickTrialPreselectedStudent.value = null;
  quickTrialInitialStudentMode.value = 'EXISTING';
  cellSheetVisible.value = false;
  quickTrialSheetVisible.value = true;
}

function openQuickTrialFromStep2Temp(): void {
  const slot = tempSelectedSlot.value;
  if (!slot) return;
  quickTrialEntrySource.value = 'STEP2_TEMP';
  quickTrialLessonDate.value = slot.lessonDate;
  quickTrialSlotStartAt.value = slot.slotStartAt;
  quickTrialMaxOpenSlots.value = computeMaxConsecutiveOpenInWeekGrid(
    slot.lessonDate,
    slot.slotStartAt
  );
  quickTrialPreselectedStudent.value = selectedContextStudent.value
    ? {
        id: selectedContextStudent.value.id,
        nickname: selectedContextStudent.value.nickname,
        tiersByPrice: selectedContextStudent.value.tiersByPrice,
      }
    : null;
  quickTrialInitialStudentMode.value = 'EXISTING';
  tempSheetVisible.value = false;
  quickTrialSheetVisible.value = true;
}

function openQuickTrialFromContextSheet(): void {
  contextSheetVisible.value = false;
  const firstOpenDay = calendarStore.grid?.days[0];
  const slot = tempSelectedSlot.value;
  const lessonDate = slot?.lessonDate || firstOpenDay?.lessonDate || '';
  const slotStartAt = slot?.slotStartAt || '18:00';
  quickTrialEntrySource.value = 'STEP2_TEMP';
  quickTrialLessonDate.value = lessonDate;
  quickTrialSlotStartAt.value = slotStartAt;
  quickTrialMaxOpenSlots.value = lessonDate
    ? computeMaxConsecutiveOpenInWeekGrid(lessonDate, slotStartAt)
    : 1;
  quickTrialPreselectedStudent.value = null;
  quickTrialInitialStudentMode.value = 'NEW_TRIAL';
  quickTrialSheetVisible.value = true;
}

async function handleQuickTrialSuccess(): Promise<void> {
  quickTrialSheetVisible.value = false;
  await calendarStore.fetchGrid({
    kind: calendarStore.viewKind,
    id: calendarStore.targetId,
  });
}

function enterQuickBookMode(): void {
  quickBookMode.value = true;
  quickBookPaymentConfirmed.value = false;
  quickBookActionMode.value = 'PAID';
  quickBookOffline.value = typeof navigator !== 'undefined' ? !navigator.onLine : false;
  quickBookStudentPicker.reset();
  const firstId = studentOptions.value[0]?.value ? String(studentOptions.value[0].value) : '';
  quickBookStudentId.value = firstId;
  if (firstId) {
    void quickBookStudentPicker.handleSelectStudent(firstId);
  }
}

function handleQuickTrialCreated(created: {
  id: string;
  nickname: string;
  contactPhoneLast4: string | null;
}): void {
  if (!studentOptions.value.some((opt) => String(opt.value) === created.id)) {
    studentOptions.value = [
      { value: created.id, label: created.nickname },
      ...studentOptions.value,
    ];
  }
  quickBookCandidateMap.value[created.id] = {
    id: created.id,
    nickname: created.nickname,
    status: 'UNBOUND',
    availableLessonCount: 0,
    hasSlotConflict: false,
    tiersByPrice: [],
    contactPhoneLast4: created.contactPhoneLast4,
    lastPaid1v1HolderMonitorName: null,
    isCrossMonitorLastHolder: false,
  };
  quickBookStudentId.value = created.id;
  quickBookPaymentConfirmed.value = false;
  void quickBookStudentPicker.handleSelectStudent(created.id);
}

async function loadMonitorTeachersWeeklyLoad(): Promise<void> {
  if (!showStaffControls.value || calendarStore.viewKind !== 'TEACHER') return;
  const weekStart = calendarStore.grid?.weekStartDate;
  if (!weekStart) return;
  teachersLoadLoading.value = true;
  teachersLoadError.value = '';
  try {
    const res = await getMonitorTeachersLoad(weekStart);
    teachersLoadItems.value = res.items;
  } catch (err: unknown) {
    teachersLoadError.value = parseApiFormError(err).summary;
  } finally {
    teachersLoadLoading.value = false;
  }
}

function openTeachersLoadSheet(): void {
  teachersLoadSheetVisible.value = true;
  void loadMonitorTeachersWeeklyLoad();
}

function handleSelectTeacherFromLoad(teacherId: string): void {
  handleTargetChange(teacherId);
}

function openGroupClassAvailabilityOrMakeup(): void {
  if (!calendarStore.targetId) return;
  const leadTeacherId = calendarStore.grid?.groupMeta?.leadTeacherId;
  void router.push({
    path: '/scheduling/availability',
    query: {
      classId: calendarStore.targetId,
      ...(leadTeacherId ? { focusTeacherId: leadTeacherId } : {}),
    },
  });
}

async function handleGroupMakeupDone(flashKey: string): Promise<void> {
  await calendarStore.fetchGrid();
  calendarStore.triggerFlashSlots([flashKey]);
}

function exitQuickBookMode(): void {
  quickBookMode.value = false;
  quickBookStudentPicker.reset();
}

function handleCellSheetClose(): void {
  quickBookMode.value = false;
  quickBookStudentPicker.reset();
}

async function handleOverrideAction(action: SlotOverrideAction): Promise<void> {
  if (!selectedCell.value || calendarStore.viewKind !== 'TEACHER') return;
  actionSubmitting.value = true;
  modalError.value = '';
  try {
    await upsertSlotOverride({
      teacherId: calendarStore.targetId,
      lessonDate: selectedCell.value.lessonDate,
      slotStartAt: selectedCell.value.slotStartAt,
      action,
      reason: overrideReason.value.trim() || undefined,
    });
    cellSheetVisible.value = false;
    await calendarStore.fetchGrid();
  } catch (err: unknown) {
    modalError.value = parseApiFormError(err).summary;
  } finally {
    actionSubmitting.value = false;
  }
}

function exitGridMove(): void {
  gridMoveState.value = null;
  pendingGridMoveTarget.value = null;
  if (
    route.query.moveTimeslotIds ||
    route.query.moveCount ||
    route.query.moveIsGroup
  ) {
    const nextQuery = { ...route.query };
    delete nextQuery.moveTimeslotIds;
    delete nextQuery.moveCount;
    delete nextQuery.moveIsGroup;
    void router.replace({ query: nextQuery });
  }
}

function applyRouteGridMoveQuery(): void {
  if (!calendarStore.grid || calendarStore.viewKind !== 'TEACHER') return;
  const rawIds = typeof route.query.moveTimeslotIds === 'string'
    ? route.query.moveTimeslotIds
    : '';
  const ids = rawIds
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 4);
  if (ids.length === 0) return;
  const isGroup = route.query.moveIsGroup === '1';
  const count = Math.min(Math.max(Number(route.query.moveCount) || ids.length, 1), 4);
  const targetKeys = findWeekGridMoveTargets({
    grid: calendarStore.grid,
    isGroup,
    count,
    serverNowMs: effectiveServerNowMs.value,
  });
  gridMoveState.value = {
    timeslotIds: ids,
    isGroup,
    count,
    targetKeys,
  };
  pendingGridMoveTarget.value = null;
  cellSheetVisible.value = false;
}

function handleStartGridMove(payload: {
  timeslotIds: string[];
  isGroup: boolean;
  count: number;
}): void {
  if (
    calendarStore.viewKind !== 'TEACHER' &&
    calendarStore.viewKind !== 'GROUP_CLASS'
  ) {
    const originalTeacherId = selectedCell.value?.originalTeacherId;
    if (originalTeacherId) {
      cellSheetVisible.value = false;
      void router.push({
        path: '/calendar',
        query: {
          teacherId: originalTeacherId,
          week: selectedCell.value?.lessonDate || undefined,
          moveTimeslotIds: payload.timeslotIds.join(','),
          moveCount: String(payload.count),
          moveIsGroup: payload.isGroup ? '1' : '0',
        },
      });
      return;
    }
  }
  if (!calendarStore.grid) return;
  const targetKeys = findWeekGridMoveTargets({
    grid: calendarStore.grid,
    isGroup: payload.isGroup,
    count: payload.count,
    serverNowMs: effectiveServerNowMs.value,
  });
  gridMoveState.value = {
    timeslotIds: payload.timeslotIds,
    isGroup: payload.isGroup,
    count: payload.count,
    targetKeys,
  };
  pendingGridMoveTarget.value = null;
  cellSheetVisible.value = false;
}

const postStartVisible = ref(false);
const postStartMinutes = ref(0);
const postStartLoading = ref(false);
const postStartError = ref('');

async function confirmGridMoveTarget(confirmPostStart = false): Promise<void> {
  if (!gridMoveState.value || !pendingGridMoveTarget.value) return;
  gridMoveSubmitting.value = true;
  modalError.value = '';
  try {
    await moveSameTeacher({
      timeslotIds: gridMoveState.value.timeslotIds,
      targetLessonDate: pendingGridMoveTarget.value.lessonDate,
      targetSlotStartAt: pendingGridMoveTarget.value.slotStartAt,
      ...(confirmPostStart ? { confirmPostStart: true } : {}),
    });
    postStartVisible.value = false;
    exitGridMove();
    await calendarStore.fetchGrid();
  } catch (err: unknown) {
    if (!confirmPostStart) {
      const details = extractPostStartConfirmDetails(err);
      if (details) {
        postStartMinutes.value = details.minutesSinceStart;
        postStartError.value = '';
        postStartVisible.value = true;
        return;
      }
    }
    const summary = parseApiFormError(err).summary;
    if (confirmPostStart) {
      postStartError.value = summary;
    } else {
      calendarStore.error = summary;
      pendingGridMoveTarget.value = null;
    }
  } finally {
    gridMoveSubmitting.value = false;
  }
}

async function handlePostStartGridMoveConfirm(): Promise<void> {
  postStartLoading.value = true;
  postStartError.value = '';
  try {
    await confirmGridMoveTarget(true);
  } finally {
    postStartLoading.value = false;
  }
}

function handlePostStartGridMoveCancel(): void {
  postStartError.value = '';
}

const COURSEWARE_NOTE_PREVIEW_MAX_CHARS = 40;

function resolveCoursewareImageUrl(keyOrUrl: string | null | undefined): string | null {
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

function resolveCoursewarePreviewImages(item: CalendarCellCoursewareDto): string[] {
  const sampleUrls = (item.sampleImageKeys ?? [])
    .map((key) => resolveCoursewareImageUrl(key))
    .filter((url): url is string => Boolean(url));
  if (sampleUrls.length > 0) return sampleUrls;
  const coverUrl = resolveCoursewareImageUrl(item.coverKey);
  return coverUrl ? [coverUrl] : [];
}

function coursewarePreviewThumbnails(item: CalendarCellCoursewareDto): string[] {
  return resolveCoursewarePreviewImages(item).slice(0, 3);
}

function coursewareDisplayTitle(item: CalendarCellCoursewareDto): string {
  return item.title?.trim() || t('calendar.coursewares.unknownTitle');
}

function isCoursewareNoteExpandable(note: string): boolean {
  return (
    Array.from(note).length > COURSEWARE_NOTE_PREVIEW_MAX_CHARS ||
    note.includes('\n') ||
    note.includes('\r')
  );
}

function displayCoursewareNote(item: CalendarCellCoursewareDto): string {
  const note = item.processNote ?? '';
  if (coursewareNoteExpanded.value[item.coursewareId]) return note;
  if (!isCoursewareNoteExpandable(note)) return note;
  const collapsed = Array.from(note)
    .slice(0, COURSEWARE_NOTE_PREVIEW_MAX_CHARS)
    .join('')
    .replace(/[\r\n]+/g, ' ')
    .trimEnd();
  return `${collapsed}…`;
}

const selectedCellCoursewareThumbnails = computed<Record<string, string[]>>(() => {
  const result: Record<string, string[]> = {};
  for (const cw of selectedCell.value?.coursewares ?? []) {
    result[cw.coursewareId] = coursewarePreviewThumbnails(cw);
  }
  return result;
});

function toggleCoursewareNote(coursewareId: string): void {
  coursewareNoteExpanded.value = {
    ...coursewareNoteExpanded.value,
    [coursewareId]: !coursewareNoteExpanded.value[coursewareId],
  };
}

function openCoursewareSamplePreview(
  item: CalendarCellCoursewareDto,
  initialIndex = 0
): void {
  const urls = resolveCoursewarePreviewImages(item);
  if (urls.length === 0) return;
  const safeIndex = Math.min(Math.max(0, initialIndex), urls.length - 1);
  coursewareImagePreview.value = {
    visible: true,
    images: urls,
    initialIndex: safeIndex,
    title: coursewareDisplayTitle(item),
    subtitle: item.levelNameEn ?? '',
  };
}

async function openCellClassinQrModal(cell: CalendarGridCellDto): Promise<void> {
  if (!cell.teacherClassinQrKey) return;
  const resourceId =
    cell.currentTeacherId || cell.originalTeacherId || calendarStore.targetId;
  if (!resourceId) return;
  cellClassinQrVisible.value = true;
  cellClassinQrLoading.value = true;
  cellClassinQrError.value = '';
  cellClassinQrUrl.value = '';
  try {
    const res = await getPrivateReadUrl({
      resourceType: 'teacher_classin_qr',
      resourceId,
      key: cell.teacherClassinQrKey,
    });
    cellClassinQrUrl.value = res.readUrl;
  } catch {
    cellClassinQrError.value = t('common.loadFailed');
  } finally {
    cellClassinQrLoading.value = false;
  }
}

async function handleM3bDone(): Promise<void> {
  exitGridMove();
  cellSheetVisible.value = false;
  await calendarStore.fetchGrid();
}

async function performQuickBookSubmit(count: number): Promise<void> {
  if (!selectedCell.value) return;
  actionSubmitting.value = true;
  modalError.value = '';
  try {
    if (quickBookShouldConsumeExistingTs.value) {
      const baseIndex = hmToSlotIndex(selectedCell.value.slotStartAt);
      const slots = Array.from({ length: count }, (_, idx) => ({
        lessonDate: selectedCell.value!.lessonDate,
        slotStartAt: slotIndexToHm(baseIndex + idx),
      }));
      await submitSchedulingBatch({
        mode: 'TEMP_1V1',
        teacherId: calendarStore.targetId,
        studentProfileId: quickBookStudentId.value,
        slots,
      });
    } else if (quickBookActionMode.value === 'HOLD' && isResponsibleForCurrentTeacher.value) {
      const baseIndex = hmToSlotIndex(selectedCell.value.slotStartAt);
      const slots = Array.from({ length: count }, (_, idx) => ({
        lessonDate: selectedCell.value!.lessonDate,
        slotStartAt: slotIndexToHm(baseIndex + idx),
      }));
      const idempotencyKey = buildIdempotencyKey('qbh', [
        authStore.userInfo?.id ?? 'usr',
        calendarStore.targetId,
        selectedCell.value.lessonDate,
        selectedCell.value.slotStartAt,
        count,
      ]);
      await submitSchedulingBatch({
        mode: 'TEMP_1V1',
        teacherId: calendarStore.targetId,
        studentProfileId: quickBookStudentId.value,
        slots,
        idempotencyKey,
        preSchedule: {
          enabled: true,
          useExistingSameTierCredits: true,
          hasExtraPrepFee: false,
        },
      });
    } else {
      const idempotencyKey = buildIdempotencyKey('qb', [
        authStore.userInfo?.id ?? 'usr',
        calendarStore.targetId,
        selectedCell.value.lessonDate,
        selectedCell.value.slotStartAt,
        count,
      ]);
      await quickBookAndOrder({
        studentProfileId: quickBookStudentId.value,
        teacherId: calendarStore.targetId,
        lessonDate: selectedCell.value.lessonDate,
        slotStartAt: selectedCell.value.slotStartAt,
        count,
        idempotencyKey,
      });
    }
    const flashKey = `${selectedCell.value.lessonDate}|${selectedCell.value.slotStartAt}`;
    cellSheetVisible.value = false;
    quickBookPaymentConfirmed.value = false;
    quickBookActionMode.value = 'PAID';
    quickBookStudentPicker.reset();
    await calendarStore.fetchGrid();
    calendarStore.triggerFlashSlots([flashKey]);
  } catch (err: unknown) {
    modalError.value = parseApiFormError(err).summary;
  } finally {
    actionSubmitting.value = false;
  }
}

function handleQuickBookSubmit(): void {
  if (!selectedCell.value) return;
  if (!quickBookStudentId.value) {
    modalError.value = t('calendar.selectStudent');
    return;
  }
  const count = Number(quickBookCount.value);
  if (!Number.isInteger(count) || count < 1 || count > 4) {
    modalError.value = t('calendar.quickBookCountLabel');
    return;
  }
  if (
    !quickBookShouldConsumeExistingTs.value &&
    quickBookActionMode.value !== 'HOLD' &&
    !quickBookPaymentConfirmed.value
  ) {
    modalError.value = t('calendar.quickBook.paymentConfirmRequired');
    return;
  }
  const baseIndex = hmToSlotIndex(selectedCell.value.slotStartAt);
  const rawSlots = Array.from({ length: count }, (_, idx) => ({
    lessonDate: selectedCell.value!.lessonDate,
    slotStartAt: slotIndexToHm(baseIndex + idx),
    slotEndAt: slotIndexToHm(baseIndex + idx + 1),
  }));
  requestUnder3hConfirm(rawSlots, () => {
    void performQuickBookSubmit(count);
  });
}

const tempDurationOptions = computed(() => {
  if (!tempSelectedSlot.value) return [];
  return evaluateTempDurationOptions({
    grid: calendarStore.grid,
    lessonDate: tempSelectedSlot.value.lessonDate,
    slotStartAt: tempSelectedSlot.value.slotStartAt,
    availableCredits: step2StudentAvailableCredits.value,
    studentPreferredSlots: selectedContextStudent.value?.preferredScheduleSlots,
    locale: uiLocale.value,
  });
});

const step2TotalSelectedCount = computed(() => {
  if (isBatchDraftMode.value) {
    return fourWeekPlanResult.value?.totalSelectedCount ?? 0;
  }
  if (
    calendarStore.draftMode === 'GROUP_MAKEUP' ||
    (calendarStore.draftMode === 'TEMP_1V1' && isRenewalMode.value)
  ) {
    return calendarStore.selectedMakeupSlots.length;
  }
  return 0;
});

const renewalFooterInfo = computed(() => {
  const context = calendarStore.renewalContext;
  if (!context) return undefined;
  const selectedCount = step2TotalSelectedCount.value;
  return {
    lessonCount: context.lessonCount,
    selectedCount,
    remainingCount: Math.max(0, context.lessonCount - selectedCount),
  };
});

async function refreshStudentPendingRenewalState(studentId: string): Promise<void> {
  const seq = ++pendingRenewalFetchSeq;
  if (!studentId || isRenewalMode.value) {
    studentPendingRenewalState.value = null;
    return;
  }
  try {
    const res = await listOrders({
      status: 'PENDING_CONFIRM',
      studentProfileId: studentId,
      limit: 20,
    });
    if (seq !== pendingRenewalFetchSeq || calendarStore.draftStudentId !== studentId) return;
    const activeAuto1v1 = res.items.filter(
      (order) =>
        order.source === 'AUTO_RENEWAL' &&
        order.status === 'PENDING_CONFIRM' &&
        order.orderKind === 'ONE_ON_ONE'
    );
    studentPendingRenewalState.value = {
      studentId,
      hasProofPending: activeAuto1v1.some((order) => order.hasProof),
      hasUnpaid1v1AutoRenewal: activeAuto1v1.some((order) => !order.hasProof),
    };
  } catch {
    if (seq !== pendingRenewalFetchSeq) return;
    studentPendingRenewalState.value = null;
  }
}

watch(
  () => [calendarStore.draftStudentId, calendarStore.draftMode, isRenewalMode.value] as const,
  ([studentId, draftMode, renewal]) => {
    if (!studentId || renewal || (draftMode !== 'FIXED_4W' && draftMode !== 'GROUP_4W')) {
      pendingRenewalFetchSeq += 1;
      studentPendingRenewalState.value = null;
      return;
    }
    void refreshStudentPendingRenewalState(studentId);
  },
  { immediate: true }
);

const step2HasRenewalProofPending = computed(() => {
  if (isRenewalMode.value) return renewalOrderHasProof.value;
  const studentId = calendarStore.draftStudentId;
  if (!studentId || studentPendingRenewalState.value?.studentId !== studentId) return false;
  return studentPendingRenewalState.value.hasProofPending;
});

const step2Blocking = computed(() =>
  evaluateStep2BlockingReason({
    mode: calendarStore.draftMode ?? 'TEMP_1V1',
    role: step2Role.value,
    myMonitorId: myMonitorProfileId.value,
    teacherMonitorId: step2TeacherMonitorId.value,
    teacherPriceTier: step2TeacherPriceTier.value,
    selectedStudent: selectedContextStudent.value,
    selectedClass: selectedContextClass.value,
    templateSlotsCount: calendarStore.templateSlots.length,
    totalSelectedCount: step2TotalSelectedCount.value,
    hasRenewalProofPending: step2HasRenewalProofPending.value,
    locale: uiLocale.value,
    renewalLessonCount: calendarStore.renewalContext?.lessonCount,
    renewalOrderId: renewalOrderId.value || undefined,
    allowPreSchedule: isResponsibleForCurrentTeacher.value,
    isCurrentCycleWeek4Blocked: isCurrentCycleWeek4Blocked.value,
  })
);

const step2HasHoldReplacement = computed(() => {
  if (isRenewalMode.value) return false;
  if (calendarStore.draftMode !== 'FIXED_4W' || !fourWeekPlanResult.value) return false;
  for (const weekPlan of fourWeekPlanResult.value.weeks) {
    const wGrid = calendarStore.cycleGridsByWeek[weekPlan.weekIndex];
    if (!wGrid) continue;
    for (const slot of weekPlan.slots) {
      const day = wGrid.days.find((d) => d.lessonDate === slot.lessonDate);
      const cell = day?.cells[slot.slotStartAt];
      if (cell?.color === 'RENEWAL_HOLD' && !cell.isGroupHold) {
        return true;
      }
    }
  }
  const studentId = calendarStore.draftStudentId;
  if (!studentId) return false;
  if (
    studentPendingRenewalState.value?.studentId === studentId &&
    studentPendingRenewalState.value.hasUnpaid1v1AutoRenewal
  ) {
    return true;
  }
  for (const weekIndex of [1, 2, 3, 4]) {
    const wGrid = calendarStore.cycleGridsByWeek[weekIndex];
    if (!wGrid) continue;
    for (const day of wGrid.days) {
      for (const cell of Object.values(day.cells)) {
        if (
          cell.color === 'RENEWAL_HOLD' &&
          !cell.isGroupHold &&
          cell.studentProfileId === studentId
        ) {
          return true;
        }
      }
    }
  }
  return false;
});

const step2ConfirmationSummary = computed(() =>
  buildStep2ConfirmationSummary({
    mode: calendarStore.draftMode ?? 'TEMP_1V1',
    teacherName: step2TeacherName.value,
    selectedStudent: selectedContextStudent.value,
    selectedClass: selectedContextClass.value,
    planResult: fourWeekPlanResult.value,
    makeupSlots: calendarStore.selectedMakeupSlots,
    locale: uiLocale.value,
  })
);

const step2CycleShortRangeText = computed(() => {
  const start = cycleWeek1Start.value;
  if (!start) return '';
  const end = addDaysIso(start, 27);
  const fmt = (iso: string) => `${iso.slice(5, 7)}.${iso.slice(8, 10)}`;
  return t('calendar.step2.cycleRangeShort', { start: fmt(start), end: fmt(end) });
});

const step2WeekHintInfo = computed(() => {
  if (!isBatchDraftMode.value || !currentStep2WeekPlan.value) return null;
  const plan = currentStep2WeekPlan.value;
  if (plan.isHardBlockedWeek) {
    return {
      status: plan.status,
      count: 0,
      detail: '',
      isHardBlocked: true,
    };
  }
  if (calendarStore.weekIndex === templateWeekIdx.value || plan.status === 'TEMPLATE') {
    return {
      status: 'TEMPLATE' as Step2WeekPlanStatus,
      count: plan.slots.length,
      detail: '',
      isHardBlocked: false,
    };
  }
  if (plan.status === 'ADJUSTED') {
    return {
      status: 'ADJUSTED' as Step2WeekPlanStatus,
      count: plan.slots.length,
      detail: '',
      isHardBlocked: false,
    };
  }
  if (plan.status === 'CONFLICT_PENDING') {
    const detail = plan.conflicts
      .map((c) => `${weekdayNames.value[c.weekday - 1] ?? ''} ${c.slotStartAt}`)
      .join(uiLocale.value === 'en' ? ', ' : '、');
    return {
      status: 'CONFLICT_PENDING' as Step2WeekPlanStatus,
      count: plan.conflicts.length,
      detail,
      isHardBlocked: false,
    };
  }
  if (plan.status === 'EXPIRED') {
    return {
      status: 'EXPIRED' as Step2WeekPlanStatus,
      count: plan.expiredSkippedCount,
      detail: '',
      isHardBlocked: false,
    };
  }
  return {
    status: 'FOLLOW_TEMPLATE' as Step2WeekPlanStatus,
    count: plan.slots.length,
    detail: '',
    isHardBlocked: false,
  };
});

function step2WeekCapsuleMeta(weekIdx: number): {
  label: string;
  count: number;
  dotClass: string;
  toneClass: string;
} {
  if (!isBatchDraftMode.value) {
    const count =
      calendarStore.draftMode === 'GROUP_MAKEUP'
        ? (calendarStore.draftSlotsByWeek[weekIdx]?.length ?? 0)
        : 0;
    return {
      label: t('calendar.step2.singleWeekTag'),
      count,
      dotClass: 'bg-slate-300',
      toneClass: 'text-slate-500',
    };
  }
  const plan = fourWeekPlanResult.value?.plansByWeek[weekIdx];
  if (plan?.isHardBlockedWeek) {
    return {
      label: t('calendar.step2.hardBlockedWeekTag'),
      count: 0,
      dotClass: 'bg-slate-400',
      toneClass: 'text-slate-500',
    };
  }
  const status =
    plan?.status ?? (weekIdx === templateWeekIdx.value ? 'TEMPLATE' : 'FOLLOW_TEMPLATE');
  const dotMap: Record<Step2WeekPlanStatus, string> = {
    TEMPLATE: 'bg-indigo-500',
    ADJUSTED: 'bg-amber-500',
    CONFLICT_PENDING: 'bg-rose-500',
    FOLLOW_TEMPLATE: 'bg-emerald-500',
    EXPIRED: 'bg-slate-300',
  };
  const toneMap: Record<Step2WeekPlanStatus, string> = {
    TEMPLATE: 'text-indigo-700',
    ADJUSTED: 'text-amber-800',
    CONFLICT_PENDING: 'text-rose-700',
    FOLLOW_TEMPLATE: 'text-emerald-700',
    EXPIRED: 'text-slate-500',
  };
  return {
    label: t(`calendar.step2.weekStatuses.${status}`),
    count: plan?.slots.length ?? 0,
    dotClass: dotMap[status],
    toneClass: toneMap[status],
  };
}

function resolveStep2BatchCycleOffset(): number {
  return resolveBatchCycleOffsetFromGrid(
    calendarStore.grid,
    calendarStore.weekIndex,
    calendarStore.cycleOffset
  );
}

async function handleStep2ModeSwitch(nextMode: SchedulingBatchMode): Promise<void> {
  if (isRenewalMode.value) return;
  if (step2Role.value === 'parent' && nextMode !== 'TEMP_1V1') return;
  if (nextMode === 'FIXED_4W' && isMonitorCrossGroupTeacher.value) return;
  if (
    nextMode === 'GROUP_4W' &&
    selectedContextClass.value &&
    selectedContextClass.value.unscheduledCount < 4
  ) {
    return;
  }
  draftSubmitError.value = '';
  calendarStore.error = '';
  suppressGridWatch.value = true;
  try {
    calendarStore.startDraft({
      mode: nextMode,
      studentProfileId: calendarStore.draftStudentId || undefined,
      classId: calendarStore.draftClassId || undefined,
      priceTierPoints: step2TeacherPriceTier.value ?? undefined,
      fromAvailability: calendarStore.draftFromAvailability,
    });
    if (nextMode === 'FIXED_4W' || nextMode === 'GROUP_4W') {
      calendarStore.cycleOffset = resolveStep2BatchCycleOffset();
      calendarStore.weekIndex = 4;
      await calendarStore.fetchAllCycleWeeks(
        calendarStore.targetId,
        calendarStore.cycleOffset,
        { snapToTemplateWeek: true, resetBatchDraft: false }
      );
    }
  } finally {
    await nextTick();
    suppressGridWatch.value = false;
  }
}

function handleStep2SelectWeek(weekIdx: number): void {
  calendarStore.weekIndex = weekIdx;
}

function handleSelectStep2Student(student: AvailabilityContextStudentDto): void {
  extraSelectedStudent.value = student;
  draftSubmitError.value = '';
  calendarStore.error = '';
  const nextMode: SchedulingBatchMode =
    calendarStore.draftMode === 'GROUP_4W' || calendarStore.draftMode === 'GROUP_MAKEUP'
      ? 'TEMP_1V1'
      : (calendarStore.draftMode ?? 'TEMP_1V1');
  calendarStore.startDraft({
    mode: nextMode,
    studentProfileId: student.id,
    priceTierPoints: step2TeacherPriceTier.value ?? undefined,
    fromAvailability: calendarStore.draftFromAvailability,
  });
  contextSheetVisible.value = false;
}

async function handleSelectStep2Class(cls: AvailabilityContextClassDto): Promise<void> {
  extraSelectedStudent.value = null;
  draftSubmitError.value = '';
  calendarStore.error = '';
  const nextMode: SchedulingBatchMode =
    cls.unscheduledCount > 0 && cls.unscheduledCount < 4 ? 'GROUP_MAKEUP' : 'GROUP_4W';
  suppressGridWatch.value = true;
  contextSheetVisible.value = false;
  try {
    calendarStore.startDraft({
      mode: nextMode,
      classId: cls.id,
      fromAvailability: calendarStore.draftFromAvailability,
    });
    if (nextMode === 'GROUP_4W') {
      calendarStore.cycleOffset = resolveStep2BatchCycleOffset();
      calendarStore.weekIndex = 4;
      await calendarStore.fetchAllCycleWeeks(
        calendarStore.targetId,
        calendarStore.cycleOffset,
        { snapToTemplateWeek: true, resetBatchDraft: false }
      );
    }
  } finally {
    await nextTick();
    suppressGridWatch.value = false;
  }
}

function handleClearStep2Context(): void {
  extraSelectedStudent.value = null;
  draftSubmitError.value = '';
  calendarStore.error = '';
  const nextMode: SchedulingBatchMode =
    calendarStore.draftMode === 'GROUP_4W' || calendarStore.draftMode === 'GROUP_MAKEUP'
      ? 'TEMP_1V1'
      : (calendarStore.draftMode ?? 'TEMP_1V1');
  calendarStore.startDraft({
    mode: nextMode,
    priceTierPoints: step2TeacherPriceTier.value ?? undefined,
    fromAvailability: calendarStore.draftFromAvailability,
  });
  contextSheetVisible.value = false;
}

let contextSearchSeq = 0;

async function handleContextSearchQuery(query: string): Promise<void> {
  const seq = ++contextSearchSeq;
  if (!query) {
    remoteContextStudents.value = null;
    contextSearchLoading.value = false;
    return;
  }
  contextSearchLoading.value = true;
  try {
    const res = await getAvailabilityContexts(query);
    if (seq === contextSearchSeq) {
      remoteContextStudents.value = res.students;
    }
  } catch {
    if (seq === contextSearchSeq) {
      remoteContextStudents.value = null;
    }
  } finally {
    if (seq === contextSearchSeq) {
      contextSearchLoading.value = false;
    }
  }
}

async function refreshAvailabilityContextsQuietly(): Promise<void> {
  try {
    const contexts = await getAvailabilityContexts();
    contextStudents.value = contexts.students;
    contextClasses.value = contexts.classes;
    if (calendarStore.draftStudentId) {
      const updated = contexts.students.find((s) => s.id === calendarStore.draftStudentId);
      if (updated) extraSelectedStudent.value = updated;
    }
  } catch {
    // Non-blocking context refresh
  }
}

async function performTempSubmit(params: {
  count: 1 | 2 | 3 | 4;
  slots: DraftSlotItem[];
  flashKeys: string[];
  studentProfileId: string;
  teacherId: string;
  priceTierPoints: number | undefined;
}): Promise<void> {
  const idempotencyKey = buildIdempotencyKey('temp', [
    authStore.userInfo?.id ?? 'usr',
    params.teacherId,
    params.slots[0]?.lessonDate ?? '',
    params.slots[0]?.slotStartAt ?? '',
    params.count,
    Date.now(),
  ]);

  tempSubmitting.value = true;
  tempSheetError.value = '';
  try {
    await submitSchedulingBatch({
      mode: 'TEMP_1V1',
      teacherId: params.teacherId,
      studentProfileId: params.studentProfileId,
      priceTierPoints: params.priceTierPoints,
      slots: params.slots,
      idempotencyKey,
    });
    tempSheetVisible.value = false;
    tempSelectedSlot.value = null;
    await Promise.all([calendarStore.fetchGrid(), refreshAvailabilityContextsQuietly()]);
    calendarStore.triggerFlashSlots(params.flashKeys);
  } catch (err: unknown) {
    tempSheetError.value = parseApiFormError(err).summary;
    if (extractApiErrorCode(err) === 'SLOT_CONFLICT_DETECTED') {
      await calendarStore.fetchGrid();
    }
  } finally {
    tempSubmitting.value = false;
  }
}

function handleConfirmTempDuration(count: 1 | 2 | 3 | 4): void {
  if (!tempSelectedSlot.value || !selectedContextStudent.value || !calendarStore.targetId) return;
  const startIdx = hmToSlotIndex(tempSelectedSlot.value.slotStartAt);
  if (startIdx < 0) return;

  const slots: DraftSlotItem[] = Array.from({ length: count }, (_, i) => ({
    lessonDate: tempSelectedSlot.value!.lessonDate,
    slotStartAt: slotIndexToHm(startIdx + i),
  }));
  const flashKeys = slots.map((s) => `${s.lessonDate}|${s.slotStartAt}`);
  const studentProfileId = selectedContextStudent.value.id;
  const teacherId = calendarStore.targetId;
  const priceTierPoints =
    step2Role.value === 'parent' ? (step2TeacherPriceTier.value ?? undefined) : undefined;

  const runSubmit = (): void => {
    void performTempSubmit({
      count,
      slots,
      flashKeys,
      studentProfileId,
      teacherId,
      priceTierPoints,
    });
  };

  if (step2Role.value === 'parent') {
    runSubmit();
    return;
  }

  requestUnder3hConfirm(
    slots.map((slot, index) => ({
      lessonDate: slot.lessonDate,
      slotStartAt: slot.slotStartAt,
      slotEndAt: slotIndexToHm(startIdx + index + 1),
    })),
    runSubmit
  );
}

function renewalOrdersPath(): string {
  return authStore.hasAnyRole(['admin']) ? '/admin/orders' : '/monitor/orders';
}

function handleRenewalSubmit(): void {
  const context = calendarStore.renewalContext;
  if (!context) return;
  const selectedCount = step2TotalSelectedCount.value;

  if (selectedCount === 0) {
    draftSubmitError.value = t('calendar.step2.renewalNoSelectionError');
    return;
  }
  if (selectedCount > context.lessonCount) {
    draftSubmitError.value = t('calendar.step2.renewalCountError', {
      selected: selectedCount,
      total: context.lessonCount,
    });
    return;
  }

  const isPreScheduled = context.source === 'PRE_SCHEDULED';
  const isPreScheduledTemp =
    isPreScheduled && context.preScheduleKind === 'TEMP';

  const rawSlots = isPreScheduledTemp
    ? calendarStore.selectedMakeupSlots.map((slot) => ({
        weekIndex: resolveCycleWeekForDate(slot.lessonDate).weekIndex,
        lessonDate: slot.lessonDate,
        slotStartAt: slot.slotStartAt,
      }))
    : [1, 2, 3, 4].flatMap((weekIndex) =>
        (fourWeekPlanResult.value?.plansByWeek[weekIndex]?.slots ?? []).map(
          (slot) => ({
            weekIndex,
            lessonDate: slot.lessonDate,
            slotStartAt: slot.slotStartAt,
          })
        )
      );

  const slots = rawSlots.map((slot) => ({
    weekIndex: slot.weekIndex,
    weekday: getWeekdayIso(slot.lessonDate),
    startSlot: hmToSlotIndex(slot.slotStartAt),
  }));

  const teacherChanged =
    context.orderKind !== 'GROUP' &&
    calendarStore.targetId !== renewalOrderOriginalTeacherId.value;

  draftSubmitError.value = '';
  calendarStore.error = '';
  renewalDraftStore.setDraft({
    orderId: context.orderId,
    teacherProfileId:
      context.orderKind === 'GROUP'
        ? null
        : teacherChanged
          ? calendarStore.targetId
          : null,
    slots,
    ...(isPreScheduled
      ? {
          preScheduleSlots: rawSlots.map((slot) => ({
            lessonDate: slot.lessonDate,
            slotStartAt: slot.slotStartAt,
          })),
          source: context.source,
          preScheduleKind: context.preScheduleKind ?? 'FIXED',
        }
      : {}),
    selectedCount,
    updatedAt: Date.now(),
  });
  // Keep only the in-memory renewal hand-off; drop the calendar draft/context
  // so a later normal draft cannot inherit renewal state.
  calendarStore.clearDraft();
  void router.push({
    path: renewalOrdersPath(),
    query: { editOrderId: context.orderId },
  });
}

function handleRenewalBack(): void {
  const context = calendarStore.renewalContext;
  if (context) {
    renewalDraftStore.clearDraft(context.orderId);
  }
  draftSubmitError.value = '';
  calendarStore.clearDraft();
  if (context) {
    void router.push({
      path: renewalOrdersPath(),
      query: { editOrderId: context.orderId },
    });
  }
}

const isTempWeekAllOutOfWindow = computed(() => {
  if (calendarStore.draftMode !== 'TEMP_1V1') return false;
  const days = calendarStore.grid?.days ?? [];
  if (days.length === 0) return false;
  const allowStaffTempWindow = !isParentOnly.value;
  const maxDate = addDaysIso(todayUtc8.value, allowStaffTempWindow ? 14 : 7);
  return days.every((day) => {
    const lessonDate = day.lessonDate;
    const beforeMin = allowStaffTempWindow
      ? lessonDate < todayUtc8.value
      : lessonDate <= todayUtc8.value;
    return beforeMin || lessonDate > maxDate;
  });
});

const pendingBatchConfirmSlots = computed(() => {
  const rawSlots = isBatchDraftMode.value
    ? [1, 2, 3, 4].flatMap((w) => fourWeekPlanResult.value?.plansByWeek[w]?.slots ?? [])
    : [...calendarStore.selectedMakeupSlots];
  const sorted = [...rawSlots].sort((a, b) =>
    a.lessonDate !== b.lessonDate
      ? a.lessonDate.localeCompare(b.lessonDate)
      : a.slotStartAt.localeCompare(b.slotStartAt)
  );
  const weekdayShortList = tm('scheduling.weekdaysShort') as string[];
  return sorted.map((slot) => {
    const isoDay = getWeekdayIso(slot.lessonDate);
    const weekdayLabel = Array.isArray(weekdayShortList) ? (weekdayShortList[isoDay - 1] ?? '') : '';
    const mmDd = slot.lessonDate.slice(5, 10);
    const timeText = isClassDraftMode.value
      ? `${slot.slotStartAt}–${slotIndexToHm(hmToSlotIndex(slot.slotStartAt) + 2)}`
      : slot.slotStartAt;
    const displayWeekday = locale.value.toLowerCase().startsWith('en')
      ? weekdayLabel
      : `周${weekdayLabel}`;
    return {
      key: `${slot.lessonDate}|${slot.slotStartAt}`,
      label: `${mmDd} (${displayWeekday}) ${timeText}`,
      lessonDate: slot.lessonDate,
      slotStartAt: slot.slotStartAt,
    };
  });
});

const pendingBatchNearStartSlots = computed(() =>
  pendingBatchConfirmSlots.value.filter((slot) =>
    isSlotNearStartUtc8(slot.lessonDate, slot.slotStartAt, calendarStore.serverNowTickMs)
  )
);

const batchConfirmModeLabel = computed(() => {
  if (calendarStore.draftMode === 'GROUP_4W') return t('calendar.step2.modeBatch4W');
  if (calendarStore.draftMode === 'GROUP_MAKEUP') return t('calendar.step2.modeGroupMakeup');
  if (calendarStore.draftMode === 'FIXED_4W') return t('calendar.step2.modeBatch4W');
  return t('calendar.step2.modeTempSingle');
});

const batchConfirmTargetLabel = computed(() => {
  if (selectedContextClass.value) return selectedContextClass.value.name;
  if (selectedContextStudent.value) return selectedContextStudent.value.nickname;
  return '-';
});

function handleFooterSubmit(): void {
  if (isRenewalMode.value) {
    handleRenewalSubmit();
    return;
  }
  if (!calendarStore.draftMode || !step2Blocking.value.canSubmit) return;
  if (pendingBatchConfirmSlots.value.length === 0) return;
  batchConfirmVisible.value = true;
}

const calendarNowMs = computed(() => calendarStore.serverNowTickMs);

interface RecentUndoBannerState {
  batchId: string;
  scheduledCount: number;
  teacherId: string;
  snapshot: DraftSnapshot;
  slots: Array<{ lessonDate: string; slotStartAt: string }>;
  wasBatch: boolean;
  expiresAt: number;
}

const recentUndoBanner = ref<RecentUndoBannerState | null>(null);
const recentUndoSecondsLeft = ref(0);
const recentUndoSubmitting = ref(false);
const recentUndoError = ref('');
const recentUndoModalVisible = ref(false);
const recentUndoPendingBanner = ref<RecentUndoBannerState | null>(null);
const recentUndoRemainingMs = ref(0);
const recentUndoHasUnder3h = ref(false);
const recentUndoModalError = ref('');
let recentUndoTimer: ReturnType<typeof setInterval> | null = null;

const dismissedFixedUndoBatchId = ref<string | null>(null);
const fixedUndoModalVisible = ref(false);
const fixedUndoSubmitting = ref(false);
const fixedUndoModalError = ref('');
const fixedUndoPendingBatch = ref<LatestUndoableFixedBatchDto | null>(null);
const fixedUndoRestoreSnapshot = ref<{
  teacherId: string;
  snapshot: DraftSnapshot;
  wasBatch: boolean;
} | null>(null);

const activeFixedUndoBatch = computed<LatestUndoableFixedBatchDto | null>(() => {
  if (isFamilyTabMode.value || !isStaff.value) return null;
  if (calendarStore.viewKind !== 'TEACHER' && calendarStore.viewKind !== 'STUDENT') return null;
  if (calendarStore.draftMode !== null) return null;
  const batch = calendarStore.grid?.latestUndoableFixedBatch ?? null;
  if (!batch || batch.undoableCount <= 0) return null;
  if (dismissedFixedUndoBatchId.value === batch.batchId) return null;
  const expiresMs = Date.parse(batch.expiresAt);
  if (!Number.isFinite(expiresMs) || calendarNowMs.value >= expiresMs) return null;
  return batch;
});

const fixedUndoBannerText = computed(() => {
  const batch = activeFixedUndoBatch.value;
  if (!batch) return '';
  if (calendarStore.viewKind === 'STUDENT') {
    return t('calendar.step2.fixedUndoBannerStudent', {
      teacher: batch.teacherDisplayName,
      count: batch.undoableCount,
    });
  }
  return t('calendar.step2.fixedUndoBannerTeacher', {
    student: batch.studentNickname,
    count: batch.undoableCount,
  });
});

function formatUndoSlotLabel(slot: { lessonDate: string; slotStartAt: string }): string {
  const mmdd = slot.lessonDate.slice(5);
  const weekdayLabel = weekdayNames.value[getWeekdayIso(slot.lessonDate) - 1] ?? '';
  return weekdayLabel ? `${mmdd} (${weekdayLabel}) ${slot.slotStartAt}` : `${mmdd} ${slot.slotStartAt}`;
}

function pauseRecentUndoTimer(): void {
  if (recentUndoTimer !== null) {
    clearInterval(recentUndoTimer);
    recentUndoTimer = null;
  }
}

function startRecentUndoTimerLoop(): void {
  pauseRecentUndoTimer();
  recentUndoTimer = setInterval(() => {
    const current = recentUndoBanner.value;
    if (!current) {
      clearRecentUndoBanner();
      return;
    }
    const left = Math.max(0, Math.ceil((current.expiresAt - Date.now()) / 1000));
    recentUndoSecondsLeft.value = left;
    if (left <= 0) {
      clearRecentUndoBanner();
    }
  }, 1000);
}

function clearRecentUndoBanner(): void {
  pauseRecentUndoTimer();
  recentUndoBanner.value = null;
  recentUndoSecondsLeft.value = 0;
  recentUndoError.value = '';
  recentUndoModalVisible.value = false;
  recentUndoPendingBanner.value = null;
  recentUndoRemainingMs.value = 0;
  recentUndoHasUnder3h.value = false;
  recentUndoModalError.value = '';
}

function startRecentUndoBanner(next: RecentUndoBannerState): void {
  clearRecentUndoBanner();
  recentUndoBanner.value = next;
  recentUndoSecondsLeft.value = Math.max(0, Math.ceil((next.expiresAt - Date.now()) / 1000));
  startRecentUndoTimerLoop();
}

watch(
  () => calendarStore.targetId,
  (nextTargetId) => {
    if (recentUndoBanner.value && recentUndoBanner.value.teacherId !== nextTargetId) {
      clearRecentUndoBanner();
    }
  }
);

function openFixedUndoModal(): void {
  const batch = activeFixedUndoBatch.value;
  if (!batch) return;
  fixedUndoPendingBatch.value = batch;
  fixedUndoRestoreSnapshot.value = null;
  fixedUndoModalError.value = '';
  fixedUndoModalVisible.value = true;
}

function handleRecentUndoReschedule(): void {
  const banner = recentUndoBanner.value;
  if (!banner || recentUndoSubmitting.value) return;
  recentUndoRemainingMs.value = Math.max(0, banner.expiresAt - Date.now());
  pauseRecentUndoTimer();
  recentUndoPendingBanner.value = banner;
  recentUndoHasUnder3h.value = hasUnder3hHeldSlot(
    banner.slots.map((s) => ({ ...s, lessonStartAt: '' })),
    calendarStore.grid?.serverNowMs ?? Date.now()
  );
  recentUndoModalError.value = '';
  recentUndoError.value = '';
  recentUndoModalVisible.value = true;
}

function handleCancelRecentUndoModal(): void {
  if (recentUndoSubmitting.value) return;
  const remainingMs = recentUndoRemainingMs.value;
  recentUndoModalVisible.value = false;
  recentUndoModalError.value = '';
  recentUndoPendingBanner.value = null;
  if (!recentUndoBanner.value || remainingMs <= 0) {
    clearRecentUndoBanner();
    return;
  }
  recentUndoBanner.value = {
    ...recentUndoBanner.value,
    expiresAt: Date.now() + remainingMs,
  };
  recentUndoSecondsLeft.value = Math.max(1, Math.ceil(remainingMs / 1000));
  startRecentUndoTimerLoop();
}

async function handleConfirmRecentUndo(): Promise<void> {
  const banner = recentUndoPendingBanner.value;
  if (!banner || recentUndoSubmitting.value) return;
  recentUndoSubmitting.value = true;
  recentUndoModalError.value = '';
  try {
    await undoSchedulingBatch(banner.batchId, {
      confirmUnder3h: recentUndoHasUnder3h.value,
    });
    const { teacherId, snapshot, wasBatch } = banner;
    clearRecentUndoBanner();
    await Promise.all([
      wasBatch
        ? calendarStore.fetchAllCycleWeeks(teacherId, snapshot.cycleOffset)
        : calendarStore.fetchGrid(),
      refreshAvailabilityContextsQuietly(),
    ]);
    calendarStore.restoreDraftSnapshot(snapshot);
  } catch (err: unknown) {
    if (extractApiErrorCode(err) === 'BATCH_UNDO_UNDER_3H_CONFIRM_REQUIRED') {
      recentUndoHasUnder3h.value = true;
      recentUndoModalError.value = '';
      return;
    }
    recentUndoModalError.value = parseApiFormError(err).summary;
  } finally {
    recentUndoSubmitting.value = false;
  }
}

async function handleConfirmFixedUndo(): Promise<void> {
  const batch = fixedUndoPendingBatch.value;
  if (!batch || fixedUndoSubmitting.value) return;
  fixedUndoSubmitting.value = true;
  fixedUndoModalError.value = '';
  try {
    await undoSchedulingBatch(batch.batchId, {
      confirmUnder3h: batch.hasUnder3h,
      confirmHoldNotRestored: Boolean(batch.replacedRenewalOrderId),
    });
    const restore = fixedUndoRestoreSnapshot.value;
    fixedUndoModalVisible.value = false;
    fixedUndoPendingBatch.value = null;
    fixedUndoRestoreSnapshot.value = null;
    if (restore) {
      clearRecentUndoBanner();
      await Promise.all([
        restore.wasBatch
          ? calendarStore.fetchAllCycleWeeks(restore.teacherId, restore.snapshot.cycleOffset)
          : calendarStore.fetchGrid(),
        refreshAvailabilityContextsQuietly(),
      ]);
      calendarStore.restoreDraftSnapshot(restore.snapshot);
      return;
    }
    dismissedFixedUndoBatchId.value = batch.batchId;
    await Promise.all([calendarStore.fetchGrid(), refreshAvailabilityContextsQuietly()]);
  } catch (err: unknown) {
    fixedUndoModalError.value = parseApiFormError(err).summary;
  } finally {
    fixedUndoSubmitting.value = false;
  }
}

const preScheduleKindForModal = computed<'FIXED' | 'TEMP'>(() =>
  calendarStore.draftMode === 'TEMP_1V1' ? 'TEMP' : 'FIXED'
);

const preScheduleHybridSplit = computed(() =>
  computeHybridSplit({
    slots: preSchedulePendingSlots.value,
    availableSameTierCredits: step2StudentAvailableCredits.value,
    useExistingSameTierCredits: preScheduleUseExistingCredits.value,
  })
);

const preScheduleOtherTiersRef = computed(() =>
  formatOtherPriceTiersReference(
    selectedContextStudent.value?.tiersByPrice,
    step2TeacherPriceTier.value
  )
);

const preScheduleUnitPoints = computed<number>(() => {
  const firstHeld = preScheduleHybridSplit.value.heldSlots[0];
  if (firstHeld && calendarStore.grid?.dateEffectivePriceMap?.[firstHeld.lessonDate]) {
    return calendarStore.grid.dateEffectivePriceMap[firstHeld.lessonDate];
  }
  return step2TeacherPriceTier.value ?? 0;
});

const preScheduleExpectedPoints = computed<number>(() =>
  computePreScheduleExpectedPoints(
    preScheduleUnitPoints.value,
    preScheduleHybridSplit.value.heldCount,
    preScheduleHasExtraPrepFee.value
  )
);

const preScheduleDeadlineLabel = computed(() => {
  const iso = computePreScheduleDeadlineIso({
    kind: preScheduleKindForModal.value,
    heldSlots: preScheduleHybridSplit.value.heldSlots,
    baseCreatedAtMs: effectiveServerNowMs.value,
  });
  return iso ? iso.slice(0, 16).replace('T', ' ') : '—';
});

const preScheduleIsPriceMismatch = computed(
  () =>
    preScheduleExpectedPoints.value > 0 &&
    Number(preScheduleReceivedPoints.value) !== preScheduleExpectedPoints.value
);

const preSchedulePureCancel24hBlockedCount = computed(() => {
  if (
    preScheduleKindForModal.value !== 'FIXED' ||
    preScheduleUseExistingCredits.value ||
    step2StudentAvailableCredits.value <= 0
  ) {
    return 0;
  }
  const nowMs = calendarStore.serverNowTickMs;
  const leadMs = 24 * 3_600_000;
  let count = 0;
  for (const slot of preSchedulePendingSlots.value) {
    const startMs = Date.parse(`${slot.lessonDate}T${slot.slotStartAt}:00+08:00`);
    if (Number.isFinite(startMs) && startMs - nowMs < leadMs) {
      count += 1;
    }
  }
  return count;
});

watch(preSchedulePureCancel24hBlockedCount, (count) => {
  if (!preScheduleConfirmVisible.value) return;
  if (count > 0) {
    preScheduleModalError.value = t('calendar.preSchedule.preSchedulePureCancel24hBlocked', {
      count,
    });
  } else {
    preScheduleModalError.value = '';
  }
});

watch(preScheduleExpectedPoints, (next) => {
  if (preScheduleConfirmVisible.value) {
    preScheduleReceivedPoints.value = next;
  }
});

function openPreScheduleConfirmModal(slots: DraftSlotItem[]): void {
  preSchedulePendingSlots.value = [...slots];
  preScheduleUseExistingCredits.value = step2StudentAvailableCredits.value > 0;
  preScheduleHasExtraPrepFee.value = false;
  preScheduleForceReason.value = '';
  preScheduleDuplicateConfirmed.value = false;
  preScheduleDuplicateWarning.value = false;
  preScheduleModalError.value = '';
  preScheduleFieldErrors.value = {};
  preScheduleReceivedPoints.value = preScheduleExpectedPoints.value;
  preScheduleConfirmVisible.value = true;
}

async function handleSubmitPreScheduleConfirm(forceDuplicate = false): Promise<void> {
  if (preSchedulePendingSlots.value.length === 0 || !calendarStore.draftStudentId) return;
  if (preSchedulePureCancel24hBlockedCount.value > 0) {
    preScheduleModalError.value = t('calendar.preSchedule.preSchedulePureCancel24hBlocked', {
      count: preSchedulePureCancel24hBlockedCount.value,
    });
    return;
  }
  if (preScheduleIsPriceMismatch.value && !preScheduleForceReason.value.trim()) {
    preScheduleFieldErrors.value = {
      forceReason: t('calendar.preSchedule.confirmForceReasonPlaceholder'),
    };
    return;
  }
  preScheduleSubmitting.value = true;
  preScheduleModalError.value = '';
  preScheduleFieldErrors.value = {};
  try {
    const mode = preScheduleKindForModal.value === 'TEMP' ? 'TEMP_1V1' : 'FIXED_4W';
    const idempotencyKey = buildIdempotencyKey('ps', [
      mode,
      calendarStore.targetId,
      calendarStore.draftStudentId,
      preSchedulePendingSlots.value.length,
      Date.now(),
    ]);
    await submitSchedulingBatch({
      mode,
      teacherId: calendarStore.targetId,
      studentProfileId: calendarStore.draftStudentId,
      priceTierPoints: preScheduleUnitPoints.value || undefined,
      slots: preSchedulePendingSlots.value,
      idempotencyKey,
      preSchedule: {
        enabled: true,
        useExistingSameTierCredits: preScheduleUseExistingCredits.value,
        confirmDuplicatePreSchedule: forceDuplicate || preScheduleDuplicateConfirmed.value,
        hasExtraPrepFee: preScheduleHasExtraPrepFee.value,
        receivedPoints: Number(preScheduleReceivedPoints.value),
        forceSubmit: preScheduleIsPriceMismatch.value,
        ...(preScheduleIsPriceMismatch.value
          ? { forceReason: preScheduleForceReason.value.trim() }
          : {}),
      },
    });
    const flashKeys = preSchedulePendingSlots.value.map(
      (s) => `${s.lessonDate}|${s.slotStartAt}`
    );
    const wasBatch = mode === 'FIXED_4W';
    preScheduleConfirmVisible.value = false;
    preScheduleDuplicateWarning.value = false;
    calendarStore.clearDraft();
    await Promise.all([
      wasBatch ? calendarStore.fetchAllCycleWeeks() : calendarStore.fetchGrid(),
      refreshAvailabilityContextsQuietly(),
    ]);
    calendarStore.triggerFlashSlots(flashKeys);
  } catch (err: unknown) {
    const parsed = parseApiFormError(err);
    if (parsed.code === 'DUPLICATE_PRE_SCHEDULE_CONFIRM_REQUIRED') {
      preScheduleDuplicateWarning.value = true;
      preScheduleModalError.value = t('calendar.preSchedule.confirmDuplicateBody');
      return;
    }
    preScheduleModalError.value = parsed.summary;
    preScheduleFieldErrors.value = parsed.fieldErrors;
  } finally {
    preScheduleSubmitting.value = false;
  }
}

async function handleSubmitDraftBatch(): Promise<void> {
  if (!calendarStore.draftMode || !step2Blocking.value.canSubmit) return;

  const allSlots = isBatchDraftMode.value
    ? [1, 2, 3, 4].flatMap((w) => fourWeekPlanResult.value?.plansByWeek[w]?.slots ?? [])
    : [...calendarStore.selectedMakeupSlots];
  if (allSlots.length === 0) return;

  if (
    calendarStore.draftMode === 'FIXED_4W' &&
    isResponsibleForCurrentTeacher.value &&
    !isRenewalMode.value &&
    allSlots.length > step2StudentAvailableCredits.value
  ) {
    batchConfirmVisible.value = false;
    openPreScheduleConfirmModal(allSlots);
    return;
  }

  const flashKeys = allSlots.map((s) => `${s.lessonDate}|${s.slotStartAt}`);
  const targetObjId = calendarStore.draftStudentId || calendarStore.draftClassId || 'none';
  const idempotencyKey = buildIdempotencyKey('batch', [
    calendarStore.draftMode,
    calendarStore.targetId,
    targetObjId,
    allSlots.length,
    Date.now(),
  ]);

  draftSubmitting.value = true;
  draftSubmitError.value = '';
  calendarStore.error = '';
  try {
    const result = await submitSchedulingBatch({
      mode: calendarStore.draftMode,
      teacherId: calendarStore.targetId,
      studentProfileId: calendarStore.draftStudentId || undefined,
      classId: calendarStore.draftClassId || undefined,
      priceTierPoints:
        calendarStore.draftMode === 'FIXED_4W'
          ? (step2TeacherPriceTier.value ?? calendarStore.draftPriceTier)
          : undefined,
      slots: allSlots,
      idempotencyKey,
    });
    const conflictSummary = summarizeBatchConflictWarnings(result.conflictWarnings);
    if (!isRenewalMode.value && conflictSummary.total > 0) {
      batchConflictSummary.value = conflictSummary;
    }
    const wasBatch = isBatchDraftMode.value;
    const wasRenewal = isRenewalMode.value;
    const submittedTeacherId = calendarStore.targetId;
    const capturedSnapshot = calendarStore.captureDraftSnapshot();
    batchConfirmVisible.value = false;
    calendarStore.clearDraft();
    await Promise.all([
      wasBatch ? calendarStore.fetchAllCycleWeeks() : calendarStore.fetchGrid(),
      refreshAvailabilityContextsQuietly(),
    ]);
    calendarStore.triggerFlashSlots(flashKeys);
    if (
      !result.preScheduledOrder &&
      result.replacedRenewalOrderId === null &&
      !wasRenewal &&
      isStaff.value &&
      result.batchId &&
      capturedSnapshot
    ) {
      startRecentUndoBanner({
        batchId: result.batchId,
        scheduledCount: result.scheduledCount,
        teacherId: submittedTeacherId,
        snapshot: capturedSnapshot,
        slots: allSlots.map((s) => ({ lessonDate: s.lessonDate, slotStartAt: s.slotStartAt })),
        wasBatch,
        expiresAt: Date.now() + 30_000,
      });
    }
  } catch (err: unknown) {
    batchConfirmVisible.value = false;
    const summary = parseApiFormError(err).summary;
    draftSubmitError.value = summary;
    calendarStore.error = summary;
    if (extractApiErrorCode(err) === 'SLOT_CONFLICT_DETECTED') {
      await calendarStore.applyServerConflictHints(err);
    }
  } finally {
    draftSubmitting.value = false;
  }
}

function handleStep2Back(): void {
  const focusTeacherId = calendarStore.targetId;
  const fromAvail = calendarStore.draftFromAvailability;
  calendarStore.clearDraft();
  if (!fromAvail) return;
  const backPath =
    typeof window !== 'undefined' && typeof window.history.state?.back === 'string'
      ? window.history.state.back
      : '';
  if (backPath.startsWith('/scheduling/availability')) {
    router.back();
    return;
  }
  void router.replace({
    path: '/scheduling/availability',
    query: focusTeacherId ? { focusTeacherId } : undefined,
  });
}

const teacherOriginReturnPath = computed<string | null>(() => {
  if (route.path !== '/calendar') return null;
  const qFrom = typeof route.query.from === 'string' ? route.query.from : '';
  const qFromTab = typeof route.query.fromTab === 'string' ? route.query.fromTab : '';
  if (qFrom === 'availability-calendar' && authStore.hasAnyRole(['admin', 'monitor'])) {
    return '/scheduling/availability';
  }
  if (qFromTab === 'ops' && authStore.hasAnyRole(['admin', 'monitor'])) {
    return '/dispatch/today';
  }
  if (qFrom === 'admin-teachers' && authStore.hasAnyRole(['admin'])) {
    return '/admin/teachers';
  }
  if (qFrom === 'monitor-teachers' && authStore.hasAnyRole(['monitor'])) {
    return '/monitor/teachers';
  }
  if ((qFrom === 'monitor-teachers' || qFrom === 'admin-teachers') && authStore.hasAnyRole(['admin'])) {
    return '/admin/teachers';
  }
  return null;
});

const studentOriginReturnPath = computed<string | null>(() => {
  if (route.path !== '/calendar') return null;
  const qFrom = typeof route.query.from === 'string' ? route.query.from : '';
  if (qFrom !== 'students') return null;
  if (authStore.hasAnyRole(['admin'])) return '/admin/students';
  if (authStore.hasAnyRole(['monitor'])) return '/monitor/students';
  return null;
});

watch(
  () => [
    calendarStore.draftMode,
    calendarStore.viewKind,
    calendarStore.targetId,
    calendarStore.grid?.teacherMeta,
    calendarStore.draftFromAvailability,
    calendarStore.renewalContext,
    teacherOriginReturnPath.value,
    studentOriginReturnPath.value,
    step2TeacherName.value,
    locale.value,
  ],
  () => {
    if (!isFamilyTabMode.value && isRenewalMode.value) {
      pageHeaderStore.setOverride({
        title: t('calendar.step2.renewalHeaderTitle', { name: step2TeacherName.value }),
        showBack: true,
        backLabel: t('calendar.step2.renewalBackBtn'),
        hideBottomTabs: true,
        rightBadge: t('calendar.step2.renewalBadge'),
        onBack: handleRenewalBack,
      });
    } else if (
      !isFamilyTabMode.value &&
      calendarStore.draftMode &&
      calendarStore.viewKind === 'TEACHER'
    ) {
      const price = step2TeacherPriceTier.value;
      pageHeaderStore.setOverride({
        title: t('calendar.step2.headerTitle', { name: step2TeacherName.value }),
        subtitle: price
          ? t('calendar.step2.headerSubtitleWithPrice', { points: price })
          : t('calendar.step2.headerSubtitle'),
        backLabel: calendarStore.draftFromAvailability
          ? t('calendar.step2.backToBoard')
          : t('calendar.step2.exitDraft'),
        showBack: true,
        hideBottomTabs: true,
        rightBadge: t('calendar.step2.draftActiveBadge'),
        onBack: handleStep2Back,
      });
    } else if (!isFamilyTabMode.value && teacherOriginReturnPath.value) {
      const returnPath = teacherOriginReturnPath.value;
      const displayTitle =
        calendarStore.viewKind === 'TEACHER' && calendarStore.targetId
          ? t('calendar.teacherScheduleHeaderTitle', { name: step2TeacherName.value })
          : t('calendar.pageTitle');
      pageHeaderStore.setOverride({
        title: displayTitle,
        showBack: true,
        hideBottomTabs: false,
        activeTab: 'workbench',
        onBack: () => {
          if (
            typeof window !== 'undefined' &&
            typeof window.history.state?.back === 'string' &&
            window.history.state.back.startsWith(returnPath)
          ) {
            router.back();
          } else {
            void router.replace(returnPath);
          }
        },
      });
    } else if (!isFamilyTabMode.value && studentOriginReturnPath.value) {
      const returnPath = studentOriginReturnPath.value;
      const studentName =
        studentNameMap.value.get(calendarStore.targetId) ??
        String(
          studentOptions.value.find(
            (opt) => String(opt.value) === calendarStore.targetId
          )?.label ?? ''
        );
      pageHeaderStore.setOverride({
        title: t('calendar.studentScheduleHeaderTitle', { name: studentName }),
        showBack: true,
        hideBottomTabs: false,
        activeTab: 'workbench',
        onBack: () => {
          void router.push(returnPath);
        },
      });
    } else {
      pageHeaderStore.reset();
    }
  },
  { immediate: true }
);

let stopCalendarClockTick: (() => void) | null = null;

onUnmounted(() => {
  clearRecentUndoBanner();
  stopCalendarClockTick?.();
  stopCalendarClockTick = null;
  window.removeEventListener('online', syncOnlineStatus);
  window.removeEventListener('offline', syncOnlineStatus);
  calendarStore.clearDraft();
  pageHeaderStore.reset();
});

async function loadOptions(): Promise<void> {
  if (isFamilyTabMode.value) {
    studentOptions.value = familyChildren.value.map((item) => ({
      value: item.id,
      label: item.nickname,
    }));
    teacherOptions.value = [];
    groupClassOptions.value = [];
    return;
  }
  try {
    const contextPromise =
      isStaff.value || isParentOnly.value
        ? getAvailabilityContexts().catch(() => ({
            students: [],
            classes: [],
            activePriceTiers: [],
          }))
        : Promise.resolve({ students: [], classes: [], activePriceTiers: [] });

    if (authStore.hasAnyRole(['admin'])) {
      const [teachers, students, classes, contexts] = await Promise.all([
        listAdminTeachers(),
        listAdminStudents(),
        listClasses(),
        contextPromise,
      ]);
      teacherOptions.value = teachers.map((item) => ({
        value: item.id,
        label: item.displayName,
        subLabel: item.priceTierPoints ? formatPriceTierIconOnly(item.priceTierPoints, item.priceTierIcon) : undefined,
      }));
      studentOptions.value = students.map((item) => ({
        value: item.id,
        label: item.nickname,
      }));
      groupClassOptions.value = classes.map((item) => ({
        value: item.id,
        label: item.shortName || item.name,
      }));
      contextStudents.value = contexts.students;
      contextClasses.value = contexts.classes;
    } else if (authStore.hasAnyRole(['monitor'])) {
      const [teachers, students, classes, contexts] = await Promise.all([
        listMonitorTeachers(),
        listMonitorStudents(),
        listClasses(),
        contextPromise,
      ]);
      teacherOptions.value = teachers.map((item) => ({
        value: item.id,
        label: item.displayName,
      }));
      studentOptions.value = students.map((item) => ({
        value: item.id,
        label: item.nickname,
      }));
      groupClassOptions.value = classes.map((item) => ({
        value: item.id,
        label: item.shortName || item.name,
      }));
      contextStudents.value = contexts.students;
      contextClasses.value = contexts.classes;
    } else if (authStore.hasAnyRole(['parent'])) {
      const [children, publicTeachers, contexts] = await Promise.all([
        listParentStudents(),
        getPublicTeachers(),
        contextPromise,
      ]);
      studentOptions.value = children.map((item) => ({
        value: item.id,
        label: item.nickname,
      }));
      teacherOptions.value = publicTeachers.map((item) => ({
        value: item.id,
        label: item.displayName,
      }));
      contextStudents.value = contexts.students;
      contextClasses.value = contexts.classes;
    }
  } catch {
    // Non-blocking option preload failure
  }
}

function handleViewKindChange(nextKind: string | number): void {
  const kind = nextKind as CalendarViewKind;
  let nextId = '';
  if (kind === 'TEACHER') nextId = String(teacherOptions.value[0]?.value ?? '');
  if (kind === 'STUDENT') nextId = String(studentOptions.value[0]?.value ?? '');
  if (kind === 'GROUP_CLASS') nextId = String(groupClassOptions.value[0]?.value ?? '');
  calendarStore.fetchGrid({ kind, id: nextId });
}

function handleTargetChange(nextId: string | number | undefined): void {
  if (!nextId) return;
  calendarStore.fetchGrid({ id: String(nextId) });
}

watch(
  () =>
    [
      selectedContextStudent.value?.id ?? '',
      calendarStore.cycleOffset,
      isStep2Draft.value,
    ] as const,
  ([studentId, cycleOffset, step2]) => {
    if (!step2 || !studentId) {
      calendarStore.clearStudentConflicts();
      return;
    }
    void calendarStore.loadStudentConflicts({
      studentProfileId: studentId,
      cycleOffset,
    });
  },
  { immediate: true }
);

watch(
  () =>
    [
      calendarStore.cycleOffset,
      calendarStore.weekIndex,
      calendarStore.targetId,
      calendarStore.viewKind,
    ] as const,
  () => {
    resetFoldState();
  }
);

watch(
  () => [calendarStore.cycleOffset, calendarStore.weekIndex],
  ([nextCycle, nextWeek], [prevCycle]) => {
    if (isFamilyEmpty.value || !calendarStore.targetId || suppressGridWatch.value) return;
    if (isStep2Draft.value && calendarStore.viewKind === 'TEACHER') {
      if (isBatchDraftMode.value) {
        if (nextCycle !== prevCycle) {
          void calendarStore.fetchAllCycleWeeks(undefined, nextCycle, {
            snapToTemplateWeek: true,
            resetBatchDraft: !isRenewalMode.value,
          });
        } else if (!calendarStore.cycleGridsByWeek[nextWeek]) {
          void calendarStore.fetchAllCycleWeeks();
        } else {
          calendarStore.grid = calendarStore.cycleGridsByWeek[nextWeek];
        }
        return;
      }
      if (calendarStore.cycleGridsByWeek[nextWeek] && nextCycle === prevCycle) {
        calendarStore.grid = calendarStore.cycleGridsByWeek[nextWeek];
        return;
      }
    }
    void calendarStore.fetchGrid();
  }
);

watch(
  () => [showStaffControls.value, calendarStore.viewKind, calendarStore.grid?.weekStartDate] as const,
  ([staffControls, viewKind, weekStart]) => {
    if (staffControls && viewKind === 'TEACHER' && weekStart) {
      void loadMonitorTeachersWeeklyLoad();
    }
  },
  { immediate: true }
);

function mapRouteDraftMode(qMode: string): SchedulingBatchMode | null {
  if (qMode === 'TEMP') return 'TEMP_1V1';
  if (qMode === 'FIXED') return 'FIXED_4W';
  if (qMode === 'GROUP') return 'GROUP_4W';
  if (qMode === 'GROUP_MAKEUP') return 'GROUP_MAKEUP';
  return null;
}

async function initRenewalCalendar(orderId: string): Promise<void> {
  suppressGridWatch.value = true;
  try {
    const detail = await getOrderDetail(orderId);
    const order = detail.order;
    if (
      (order.source !== 'AUTO_RENEWAL' && order.source !== 'PRE_SCHEDULED') ||
      order.status !== 'PENDING_CONFIRM'
    ) {
      calendarStore.clearDraft();
      calendarStore.error = t('calendar.step2.renewalInvalidOrder');
      return;
    }

    const isPreScheduled = order.source === 'PRE_SCHEDULED';
    const preScheduleKind =
      isPreScheduled
        ? (detail.preScheduleKind ?? order.preScheduleKind ?? 'FIXED')
        : null;
    const isPreScheduledTemp =
      isPreScheduled && preScheduleKind === 'TEMP';

    const qTeacher = typeof route.query.teacherId === 'string' ? route.query.teacherId : '';
    const isGroup = order.orderKind === 'GROUP';
    let originalTeacherId: string | null = order.intendedTeacherProfileId ?? null;

    if (isGroup && order.classId) {
      const classList = await listClasses().catch(() => []);
      originalTeacherId =
        classList.find((item) => item.id === order.classId)?.teacherProfileId ?? null;
    }

    // GROUP orders intentionally keep intendedTeacherProfileId NULL; the class
    // lead teacher is the calendar target, never the classId itself.
    const targetTeacherId = qTeacher || originalTeacherId || '';
    renewalOrderOriginalTeacherId.value = originalTeacherId;
    renewalOrderHasProof.value = Boolean(order.hasProof || detail.proofs.length > 0);

    if (!targetTeacherId) {
      calendarStore.clearDraft();
      calendarStore.error = t('calendar.step2.renewalInvalidOrder');
      return;
    }

    const sortedPreHolds = [...(detail.preScheduleHolds ?? [])].sort((a, b) => {
      const dateCmp = a.lessonDate.localeCompare(b.lessonDate);
      if (dateCmp !== 0) return dateCmp;
      return a.slotStartAt.localeCompare(b.slotStartAt);
    });
    const cycleStart = isPreScheduled
      ? (sortedPreHolds[0]?.lessonDate ?? todayUtc8.value)
      : (order.renewalCycleStart ?? todayUtc8.value);
    calendarStore.cycleOffset = resolveCycleOffsetForDate(cycleStart);
    calendarStore.weekIndex = isPreScheduledTemp
      ? resolveCycleWeekForDate(cycleStart).weekIndex
      : 4;

    const context: RenewalEditContext = {
      orderId: order.id,
      orderKind: order.orderKind,
      source: order.source,
      ...(isPreScheduled && preScheduleKind ? { preScheduleKind } : {}),
      lessonCount: order.totalLessons,
      expectedEditVersion: order.editVersion,
      teacherProfileId: targetTeacherId,
      studentProfileId: order.studentProfileId,
      classId: order.classId,
      cycleStart,
      permissions: detail.permissions,
    };
    calendarStore.startRenewalDraft(context);

    await calendarStore.fetchAllCycleWeeks(targetTeacherId, calendarStore.cycleOffset, {
      snapToTemplateWeek: !isPreScheduledTemp,
      resetBatchDraft: false,
    });

    const teacherChanged = Boolean(qTeacher && qTeacher !== originalTeacherId);
    if (!teacherChanged) {
      if (isPreScheduled) {
        calendarStore.preloadPreScheduleHolds(sortedPreHolds);
      } else {
        calendarStore.preloadRenewalHolds(detail.renewalHolds);
      }
    }
  } catch (err: unknown) {
    calendarStore.clearDraft();
    calendarStore.error = parseApiFormError(err).summary;
  } finally {
    await nextTick();
    suppressGridWatch.value = false;
  }
}

async function initCalendarView(): Promise<void> {
  resetFoldState();
  extraSelectedStudent.value = null;
  draftSubmitError.value = '';
  renewalOrderHasProof.value = false;
  if ((isFamilyTabMode.value || isParentOnly.value) && authStore.isLoggedIn) {
    await authStore.fetchDreamContext().catch(() => null);
  }
  await loadOptions();

  const qRenewalOrderId =
    typeof route.query.renewalOrderId === 'string' ? route.query.renewalOrderId : '';
  if (qRenewalOrderId) {
    await initRenewalCalendar(qRenewalOrderId);
    return;
  }

  const qWeek = typeof route.query.week === 'string' ? route.query.week : '';
  const qLessonDate = typeof route.query.lessonDate === 'string' ? route.query.lessonDate : '';
  const resolvedWeekAnchor = qWeek || (qLessonDate ? getIsoMonday(qLessonDate) : '');
  const targetCycleWeek = resolveCycleWeekForDate(resolvedWeekAnchor || undefined);

  if (isFamilyTabMode.value) {
    calendarStore.clearDraft();
    if (familyChildren.value.length === 0) {
      calendarStore.viewKind = 'STUDENT';
      calendarStore.targetId = '';
      calendarStore.grid = null;
      calendarStore.error = '';
      return;
    }
    suppressGridWatch.value = true;
    try {
      if (familyChildren.value.length === 1) {
        const onlyChildId = familyChildren.value[0].id;
        profileStore.selectProfile(onlyChildId);
        await calendarStore.fetchGrid({
          kind: 'STUDENT',
          id: onlyChildId,
          cycleOffset: targetCycleWeek.cycleOffset,
          weekIndex: targetCycleWeek.weekIndex,
        });
        return;
      }
      const qStudent =
        typeof route.query.studentProfileId === 'string' ? route.query.studentProfileId : '';
      const preferredChildId =
        qStudent && familyChildren.value.some((c) => c.id === qStudent)
          ? qStudent
          : profileStore.currentProfileId &&
              familyChildren.value.some((c) => c.id === profileStore.currentProfileId)
            ? profileStore.currentProfileId
            : familyChildren.value[0].id;
      profileStore.selectProfile(preferredChildId);
      await calendarStore.fetchGrid({
        kind: 'STUDENT',
        id: preferredChildId,
        cycleOffset: targetCycleWeek.cycleOffset,
        weekIndex: targetCycleWeek.weekIndex,
      });
    } finally {
      await nextTick();
      suppressGridWatch.value = false;
    }
    return;
  }

  const qTeacher = typeof route.query.teacherId === 'string' ? route.query.teacherId : '';
  const qStudent = typeof route.query.studentProfileId === 'string' ? route.query.studentProfileId : '';
  const qClass = typeof route.query.classId === 'string' ? route.query.classId : '';
  const qMode = typeof route.query.mode === 'string' ? route.query.mode : '';
  const qFrom = typeof route.query.from === 'string' ? route.query.from : '';
  const qWeekOffset = typeof route.query.weekOffset === 'string' ? route.query.weekOffset : '';

  const mappedMode = mapRouteDraftMode(qMode);
  const fromAvailability = qFrom === 'availability';

  if (qStudent) {
    const matchedStudent = contextStudents.value.find((s) => s.id === qStudent) ?? null;
    if (matchedStudent) extraSelectedStudent.value = matchedStudent;
  }

  suppressGridWatch.value = true;
  try {
    if (mappedMode) {
      const effectiveMode: SchedulingBatchMode =
        isParentOnly.value ? 'TEMP_1V1' : mappedMode;
      const isEffectiveBatch =
        effectiveMode === 'FIXED_4W' || effectiveMode === 'GROUP_4W';
      const reqWeekOffset: 0 | 1 = Number(qWeekOffset) === 1 ? 1 : 0;

      let resolvedStudentId = qStudent;
      if (
        isParentOnly.value &&
        !resolvedStudentId &&
        contextStudents.value.length === 1
      ) {
        resolvedStudentId = contextStudents.value[0].id;
        extraSelectedStudent.value = contextStudents.value[0];
      }

      if (isEffectiveBatch) {
        const batchEntry = resolveBatchEntryCycle(reqWeekOffset);
        calendarStore.cycleOffset = batchEntry.cycleOffset;
        calendarStore.weekIndex = batchEntry.weekIndex;

        calendarStore.startDraft({
          mode: effectiveMode,
          studentProfileId: resolvedStudentId || undefined,
          classId: qClass || undefined,
          fromAvailability,
        });

        const resolvedTeacherId =
          qTeacher || String(teacherOptions.value[0]?.value ?? '');
        if (resolvedTeacherId) {
          await calendarStore.fetchAllCycleWeeks(
            resolvedTeacherId,
            batchEntry.cycleOffset,
            { snapToTemplateWeek: true, resetBatchDraft: false }
          );
          return;
        }
      } else {
        const located =
          fromAvailability || qWeekOffset === '0' || qWeekOffset === '1'
            ? locateCycleWeekByOffset(reqWeekOffset)
            : targetCycleWeek;

        calendarStore.cycleOffset = located.cycleOffset;
        calendarStore.weekIndex = located.weekIndex;

        calendarStore.startDraft({
          mode: effectiveMode,
          studentProfileId: resolvedStudentId || undefined,
          classId: effectiveMode === 'GROUP_MAKEUP' && !isParentOnly.value ? qClass || undefined : undefined,
          fromAvailability,
        });

        const resolvedTeacherId =
          qTeacher || String(teacherOptions.value[0]?.value ?? '');
        if (resolvedTeacherId) {
          await calendarStore.fetchGrid({
            kind: 'TEACHER',
            id: resolvedTeacherId,
            cycleOffset: located.cycleOffset,
            weekIndex: located.weekIndex,
          });
          return;
        }
      }
    } else {
      calendarStore.clearDraft();
    }

    if (isTeacherScheduleMode.value) {
      const myTeacherId = authStore.dreamContext?.teacherProfile?.id ?? '';
      await calendarStore.fetchGrid({
        kind: 'TEACHER',
        id: myTeacherId,
        cycleOffset: targetCycleWeek.cycleOffset,
        weekIndex: targetCycleWeek.weekIndex,
      });
      return;
    }

    if (qMode === 'parent-teacher-book' && isParentOnly.value && qTeacher) {
      if (lockedPickStudentId.value) {
        profileStore.selectProfile(lockedPickStudentId.value);
      }
      await calendarStore.fetchGrid({
        kind: 'TEACHER',
        id: qTeacher,
        cycleOffset: targetCycleWeek.cycleOffset,
        weekIndex: targetCycleWeek.weekIndex,
        studentProfileId: lockedPickStudentId.value || undefined,
        bookingMode: 'PARENT_TEACHER_PICK',
      });
      return;
    }

    if (isParentOnly.value && !qTeacher) {
      const childId =
        qStudent || profileStore.currentProfileId || String(studentOptions.value[0]?.value ?? '');
      await calendarStore.fetchGrid({
        kind: 'STUDENT',
        id: childId,
        cycleOffset: targetCycleWeek.cycleOffset,
        weekIndex: targetCycleWeek.weekIndex,
      });
      return;
    }

    if (qTeacher) {
      const reqWeek =
        qWeekOffset === '0' || qWeekOffset === '1'
          ? locateCycleWeekByOffset(Number(qWeekOffset) === 1 ? 1 : 0)
          : targetCycleWeek;
      await calendarStore.fetchGrid({
        kind: 'TEACHER',
        id: qTeacher,
        cycleOffset: reqWeek.cycleOffset,
        weekIndex: reqWeek.weekIndex,
      });
      applyRouteGridMoveQuery();
    } else if (qStudent) {
      await calendarStore.fetchGrid({
        kind: 'STUDENT',
        id: qStudent,
        cycleOffset: targetCycleWeek.cycleOffset,
        weekIndex: targetCycleWeek.weekIndex,
      });
    } else if (qClass) {
      await calendarStore.fetchGrid({
        kind: 'GROUP_CLASS',
        id: qClass,
        cycleOffset: targetCycleWeek.cycleOffset,
        weekIndex: targetCycleWeek.weekIndex,
      });
    } else if (teacherOptions.value[0]?.value) {
      await calendarStore.fetchGrid({
        kind: 'TEACHER',
        id: String(teacherOptions.value[0].value),
        cycleOffset: targetCycleWeek.cycleOffset,
        weekIndex: targetCycleWeek.weekIndex,
      });
    }
  } finally {
    await nextTick();
    suppressGridWatch.value = false;
  }
}

watch(
  () => [
    route.path,
    route.query.from,
    route.query.teacherId,
    route.query.studentProfileId,
    route.query.mode,
    route.query.week,
    route.query.lessonDate,
    route.query.weekOffset,
    route.query.renewalOrderId,
    route.query.classId,
    route.query.moveTimeslotIds,
  ],
  () => {
    void initCalendarView();
  }
);

onMounted(() => {
  syncOnlineStatus();
  window.addEventListener('online', syncOnlineStatus);
  window.addEventListener('offline', syncOnlineStatus);
  stopCalendarClockTick = calendarStore.startClockTick();
  void initCalendarView();
});
</script>

<template>
  <div class="min-h-screen bg-white pb-6">
    <div class="mx-auto max-w-4xl space-y-3 px-3 py-3">
      <!-- M1B Single-Teacher Penetration Header -->
      <div
        v-if="isParentTeacherPickMode"
        data-testid="parent-teacher-pick-header"
        class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-indigo-200 bg-indigo-50/70 px-3 py-2"
      >
        <button
          type="button"
          data-testid="parent-teacher-pick-back"
          class="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[12px] font-semibold text-indigo-800 hover:bg-indigo-100"
          @click="gateStore.requestBrowseNavigation(router, '/parent/teachers')"
        >
          &lt; {{ t('calendar.parentBooking.backToTeachers') }}
        </button>
        <div class="flex flex-wrap items-center gap-2 text-[12px] font-semibold text-indigo-900">
          <span>
            {{
              t('calendar.parentBooking.lockedTeacherBanner', {
                teacher: calendarStore.grid?.teacherMeta?.displayName || '',
              })
            }}
          </span>
          <span
            v-if="lockedPickStudentName"
            class="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-indigo-700"
          >
            {{ t('calendar.parentBooking.lockedChildTag', { child: lockedPickStudentName }) }}
          </span>
        </div>
      </div>

      <!-- Family Multi-Child Switcher (shown only when > 1 child) -->
      <div
        v-if="(isFamilyTabMode || isParentOnly) && !isParentTeacherPickMode && familyChildren.length > 1"
        data-testid="calendar-family-child-switcher"
        class="flex items-center gap-1.5 overflow-x-auto rounded-2xl border border-slate-200 bg-slate-50/70 px-3 py-2"
      >
        <button
          v-for="child in familyChildren"
          :key="child.id"
          type="button"
          :class="[
            'h-8 shrink-0 rounded-full px-3 text-[12px] transition',
            calendarStore.targetId === child.id
              ? 'bg-slate-900 font-semibold text-white'
              : 'bg-white border border-slate-200 font-medium text-slate-700 hover:bg-slate-100',
          ]"
          @click="selectParentChild(child.id)"
        >
          {{ child.nickname }}
        </button>
      </div>

      <!-- Role View Switch & Target Picker (Management Calendar Only) -->
      <div
        v-if="showStaffControls"
        v-show="!calendarStore.draftMode"
        data-testid="calendar-staff-controls"
        class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-3"
      >
        <DreamFilterPills
          v-if="viewKindOptions.length > 0"
          :model-value="calendarStore.viewKind"
          :options="viewKindOptions"
          size="sm"
          @update:model-value="handleViewKindChange"
        />

        <div class="flex flex-wrap items-center gap-2">
          <DreamDrawerSelect
            v-if="currentTargetOptions.length > 0"
            :model-value="calendarStore.targetId"
            :options="currentTargetOptions"
            :placeholder="currentTargetPlaceholder"
            :drawer-title="currentTargetPlaceholder"
            variant="pill"
            searchable
            @update:model-value="handleTargetChange"
          />

          <DreamButton
            variant="compact-pill"
            tone="indigo"
            @click="router.push('/scheduling/availability')"
          >
            {{ t('calendar.availabilityBoardLink') }}
          </DreamButton>

          <DreamButton
            v-if="calendarStore.viewKind === 'TEACHER' && calendarStore.targetId"
            variant="secondary"
            @click="
              calendarStore.draftMode
                ? calendarStore.clearDraft()
                : calendarStore.startDraft({
                    mode: 'TEMP_1V1',
                    studentProfileId: String(studentOptions[0]?.value ?? ''),
                  })
            "
          >
            {{ calendarStore.draftMode ? t('calendar.actions.exitDraft') : t('calendar.actions.enterDraft') }}
          </DreamButton>
        </div>
      </div>

      <!-- Step 2 Top Area (Draft Mode Only) -->
      <div v-if="isStep2Draft" data-testid="step2-top-area" class="space-y-1.5">
        <!-- 1. Object Context Bar -->
        <div
          v-if="isRenewalMode"
          data-testid="step2-renewal-banner"
          class="flex items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/60 px-2.5 py-1.5"
        >
          <span class="flex min-w-0 items-center gap-1.5">
            <span class="shrink-0 rounded bg-indigo-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
              {{ t('calendar.step2.renewalBadge') }}
            </span>
            <span class="truncate text-[12px] font-semibold text-indigo-900">
              {{
                t('calendar.step2.renewalSelectedSummary', {
                  selected: step2TotalSelectedCount,
                  total: calendarStore.renewalContext?.lessonCount ?? 0,
                  remaining: Math.max(
                    0,
                    (calendarStore.renewalContext?.lessonCount ?? 0) - step2TotalSelectedCount
                  ),
                })
              }}
            </span>
          </span>
        </div>

        <button
          v-if="!isRenewalMode && selectedContextStudent"
          type="button"
          data-testid="step2-context-bar-student"
          class="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-300 bg-slate-50/70 px-2.5 py-1.5 text-left transition hover:bg-slate-100"
          @click="contextSheetVisible = true"
        >
          <span class="flex min-w-0 flex-wrap items-center gap-1.5">
            <span
              class="grid h-6 w-6 shrink-0 place-items-center rounded-lg border border-indigo-100 bg-indigo-50 text-[12px] font-bold text-indigo-700"
            >
              {{ selectedContextStudent.nickname.trim().slice(0, 1).toUpperCase() || 'S' }}
            </span>
            <span class="truncate text-[13px] font-bold text-slate-900">
              {{ selectedContextStudent.nickname }}
            </span>
            <span
              v-if="selectedStudentPrimaryTier !== null"
              class="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold text-slate-700"
            >
              {{ t('calendar.step2.studentPriceTag', { points: selectedStudentPrimaryTier }) }}
            </span>
            <span class="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold text-slate-700">
              {{ t('calendar.step2.studentRemainingTag', { count: selectedContextStudent.totalUnscheduledCount }) }}
            </span>
          </span>
          <span class="shrink-0 text-[12px] font-semibold text-indigo-600">
            {{ t('calendar.step2.switchTarget') }}
          </span>
        </button>

        <button
          v-else-if="!isRenewalMode && selectedContextClass"
          type="button"
          data-testid="step2-context-bar-class"
          :class="[
            'flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-left transition',
            selectedContextClass.teacherProfileId
              ? 'border-slate-300 bg-slate-50/70 hover:bg-slate-100'
              : 'border-amber-300 bg-amber-50/50 hover:bg-amber-50',
          ]"
          @click="contextSheetVisible = true"
        >
          <span class="flex min-w-0 flex-wrap items-center gap-1.5">
            <span
              class="rounded bg-teal-50 px-1.5 py-0.5 text-[11px] font-bold text-teal-800 ring-1 ring-inset ring-teal-200"
            >
              {{ selectedContextClass.shortName || selectedContextClass.name }}
            </span>
            <span class="truncate text-[13px] font-bold text-slate-900">
              {{ selectedContextClass.name }}
            </span>
            <span class="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold text-slate-700">
              {{ t('calendar.step2.classRemainingTag', { count: selectedContextClass.unscheduledCount }) }}
            </span>
            <span
              v-if="!selectedContextClass.teacherProfileId"
              class="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-900"
            >
              {{ t('calendar.step2.unassignedTeacherTag') }}
            </span>
          </span>
          <span class="shrink-0 text-[12px] font-semibold text-indigo-600">
            {{ t('calendar.step2.switchTarget') }}
          </span>
        </button>

        <button
          v-else-if="!isRenewalMode"
          type="button"
          data-testid="step2-context-bar-empty"
          class="flex w-full items-center justify-between gap-2 rounded-xl border border-dashed border-amber-300 bg-amber-50/50 px-2.5 py-1.5 text-left transition hover:bg-amber-50"
          @click="contextSheetVisible = true"
        >
          <span class="truncate text-[12px] font-bold text-amber-900">
            {{ t('calendar.step2.emptyContextPrompt') }}
          </span>
          <span class="shrink-0 text-[12px] font-bold text-indigo-600">
            {{ t('calendar.step2.pickTargetBtn') }}
          </span>
        </button>

        <!-- 2. Mode Switch & Only Available Toggle & Draft Badge & Rules -->
        <div class="flex flex-wrap items-center justify-between gap-1.5">
          <div v-if="!isRenewalMode" class="inline-flex rounded-lg bg-slate-100 p-0.5">
            <template v-if="selectedContextClass && step2Role !== 'parent'">
              <button
                type="button"
                data-testid="step2-mode-group-4w"
                :disabled="selectedContextClass.unscheduledCount < 4"
                :class="[
                  'h-7 rounded-md px-2.5 text-[11px] font-semibold transition',
                  calendarStore.draftMode === 'GROUP_4W'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : selectedContextClass.unscheduledCount < 4
                      ? 'cursor-not-allowed text-slate-500 opacity-50'
                      : 'text-slate-600 hover:text-slate-900',
                ]"
                @click="handleStep2ModeSwitch('GROUP_4W')"
              >
                🔁 {{ t('calendar.step2.modeBatch4W') }}
              </button>
              <button
                type="button"
                data-testid="step2-mode-group-makeup"
                :class="[
                  'h-7 rounded-md px-2.5 text-[11px] font-semibold transition',
                  calendarStore.draftMode === 'GROUP_MAKEUP'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900',
                ]"
                @click="handleStep2ModeSwitch('GROUP_MAKEUP')"
              >
                {{ t('calendar.step2.modeGroupMakeup') }}
              </button>
            </template>
            <template v-else>
              <button
                type="button"
                data-testid="step2-mode-temp-1v1"
                :class="[
                  'h-7 rounded-md px-2.5 text-[11px] font-semibold transition',
                  calendarStore.draftMode === 'TEMP_1V1'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900',
                ]"
                @click="handleStep2ModeSwitch('TEMP_1V1')"
              >
                🗓️ {{ t('calendar.step2.modeTempSingle') }}
              </button>
              <button
                v-if="step2Role !== 'parent'"
                type="button"
                data-testid="step2-mode-fixed-4w"
                :disabled="isMonitorCrossGroupTeacher"
                :class="[
                  'h-7 rounded-md px-2.5 text-[11px] font-semibold transition',
                  calendarStore.draftMode === 'FIXED_4W'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : isMonitorCrossGroupTeacher
                      ? 'cursor-not-allowed text-slate-500 opacity-50'
                      : 'text-slate-600 hover:text-slate-900',
                ]"
                @click="handleStep2ModeSwitch('FIXED_4W')"
              >
                🔁
                {{
                  isMonitorCrossGroupTeacher
                    ? t('calendar.step2.modeBatchMonitorLocked')
                    : t('calendar.step2.modeBatch4W')
                }}
              </button>
            </template>
          </div>

          <div class="flex items-center gap-1 text-[11px] font-medium text-slate-600">
            <button
              type="button"
              data-testid="step2-only-available-toggle"
              :aria-pressed="calendarStore.onlyAvailable"
              :class="[
                'inline-flex h-7 items-center gap-1 rounded-md border px-2 font-semibold transition',
                calendarStore.onlyAvailable
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
              ]"
              @click="calendarStore.onlyAvailable = !calendarStore.onlyAvailable"
            >
              <span>👁️</span>
              <span>{{ t('calendar.step2.onlyAvailableToggle') }}</span>
              <span v-if="calendarStore.onlyAvailable">✓</span>
            </button>
            <span
              class="inline-flex h-7 items-center rounded-md border border-slate-200 bg-white px-2 font-bold text-slate-500"
              :title="t('calendar.step2.draftBadgeTitle')"
            >
              {{ t('calendar.step2.draftBadge') }}
            </span>
            <button
              type="button"
              data-testid="step2-rules-btn"
              class="inline-flex h-7 items-center rounded-md bg-slate-100 px-2 font-semibold text-slate-700 hover:bg-slate-200"
              @click="rulesSheetVisible = true"
            >
              {{ t('calendar.step2.rulesBtn') }}
            </button>
          </div>
        </div>

        <!-- 3. Upgraded 4-Week Cycle Nav -->
        <div
          data-testid="step2-cycle-nav"
          class="rounded-xl border border-slate-200 bg-slate-50/70 px-1.5 py-1.5"
        >
          <div class="mb-1 flex items-center justify-between gap-1">
            <div class="flex min-w-0 items-center gap-0.5">
              <button
                v-if="!isRenewalMode"
                type="button"
                data-testid="step2-prev-cycle-btn"
                class="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-md px-1 text-[11px] font-semibold text-slate-600 whitespace-nowrap hover:bg-white"
                @click="calendarStore.cycleOffset -= 1"
              >
                <t-icon name="chevron-left" size="14px" />
                <span>{{ t('calendar.prevCycle') }}</span>
              </button>
              <span class="truncate px-0.5 text-[11px] font-semibold text-slate-600">
                {{ step2CycleShortRangeText || cycleDateRangeText }}
              </span>
              <button
                v-if="!isRenewalMode"
                type="button"
                data-testid="step2-next-cycle-btn"
                class="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-md px-1 text-[11px] font-semibold text-slate-600 whitespace-nowrap hover:bg-white"
                @click="calendarStore.cycleOffset += 1"
              >
                <span>{{ t('calendar.nextCycle') }}</span>
                <t-icon name="chevron-right" size="14px" />
              </button>
            </div>
            <button
              v-if="canShowBackToCurrentWeek"
              type="button"
              data-testid="step2-back-this-week-btn"
              :disabled="isBackToCurrentWeekDisabled"
              :class="[
                'inline-flex h-6 shrink-0 items-center rounded-md border px-1.5 text-[11px] font-semibold whitespace-nowrap transition',
                isBackToCurrentWeekDisabled
                  ? 'border-slate-200 bg-slate-50 text-slate-500 cursor-not-allowed opacity-70'
                  : 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100',
              ]"
              @click="handleBackToCurrentWeek"
            >
              {{ t('calendar.backToThisWeek') }}
            </button>
          </div>
          <div class="grid grid-cols-4 gap-1">
            <button
              v-for="wIdx in [1, 2, 3, 4]"
              :key="wIdx"
              type="button"
              :data-testid="`step2-week-capsule-${wIdx}`"
              :class="[
                'flex h-10 flex-col items-center justify-center rounded-lg px-0.5 transition',
                calendarStore.weekIndex === wIdx
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white text-slate-700 ring-1 ring-inset ring-slate-200 hover:bg-indigo-50',
              ]"
              @click="handleStep2SelectWeek(wIdx)"
            >
              <span class="text-[11px] font-bold leading-none">
                {{ t('calendar.step2.weekNumber', { n: wIdx }) }}
              </span>
              <span
                :class="[
                  'mt-1 flex items-center gap-0.5 text-[10px] font-semibold leading-none',
                  calendarStore.weekIndex === wIdx
                    ? 'text-white/90'
                    : step2WeekCapsuleMeta(wIdx).toneClass,
                ]"
              >
                <span
                  :class="[
                    'h-1 w-1 rounded-full',
                    calendarStore.weekIndex === wIdx
                      ? 'bg-white/80'
                      : step2WeekCapsuleMeta(wIdx).dotClass,
                  ]"
                />
                <span>{{ step2WeekCapsuleMeta(wIdx).label }}</span>
                <span v-if="step2WeekCapsuleMeta(wIdx).count > 0">
                  {{ t('calendar.step2.slotCountUnit', { count: step2WeekCapsuleMeta(wIdx).count }) }}
                </span>
              </span>
            </button>
          </div>
        </div>

        <!-- 4. Option B Current-Cycle Week 4 Block Banner -->
        <div
          v-if="isCurrentCycleWeek4Blocked"
          data-testid="step2-week4-blocked-banner"
          class="flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-900"
        >
          <p class="leading-relaxed">
            {{ t('calendar.step2.currentCycleWeek4BlockedBanner') }}
          </p>
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="step2-week4-go-next-cycle-btn"
              class="inline-flex h-7 items-center rounded-lg border border-amber-400 bg-white px-2.5 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
              @click="calendarStore.cycleOffset = 1"
            >
              {{ t('calendar.step2.goToNextCycleBtn') }}
            </button>
            <button
              type="button"
              data-testid="step2-week4-switch-mode-btn"
              class="inline-flex h-7 items-center rounded-lg bg-indigo-600 px-2.5 text-[11px] font-bold text-white hover:bg-indigo-700"
              @click="
                handleStep2ModeSwitch(
                  calendarStore.draftMode === 'GROUP_4W' ? 'GROUP_MAKEUP' : 'TEMP_1V1'
                )
              "
            >
              {{
                calendarStore.draftMode === 'GROUP_4W'
                  ? t('calendar.step2.switchToMakeupBtn')
                  : t('calendar.step2.switchToTempBtn')
              }}
            </button>
          </div>
        </div>

        <!-- 5. Per-Week Status Hint Banner -->
        <div v-if="step2WeekHintInfo" data-testid="step2-week-hint">
          <div
            v-if="step2WeekHintInfo.isHardBlocked"
            class="rounded-xl border border-slate-200 bg-slate-100 px-2.5 py-1.5"
          >
            <p class="text-[11px] font-medium leading-relaxed text-slate-600">
              <span class="font-bold">{{ t('calendar.step2.hardBlockedWeekTag') }}</span> ·
              {{ t('calendar.step2.hardBlockedHintBody') }}
            </p>
          </div>

          <div
            v-else-if="step2WeekHintInfo.status === 'TEMPLATE'"
            class="rounded-xl border border-indigo-200 bg-indigo-50/60 px-2.5 py-1.5"
          >
            <p class="text-[11px] font-medium leading-relaxed text-indigo-900">
              <span class="font-bold">{{ t('calendar.step2.templateHintTitle') }}</span> ·
              {{
                isClassDraftMode
                  ? t('calendar.step2.templateHintClass')
                  : t('calendar.step2.templateHint1v1')
              }}
            </p>
          </div>

          <div
            v-else-if="step2WeekHintInfo.status === 'ADJUSTED'"
            class="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/60 px-2.5 py-1.5"
          >
            <p class="min-w-0 text-[11px] font-medium leading-relaxed text-amber-900">
              <span class="font-bold">{{ t('calendar.step2.adjustedHintTitle') }}</span> ·
              {{ t('calendar.step2.adjustedHintBody', { count: step2WeekHintInfo.count }) }}
            </p>
            <button
              v-if="calendarStore.weekIndex < templateWeekIdx"
              type="button"
              data-testid="step2-restore-week-btn"
              class="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-md border border-amber-300 bg-white px-1.5 text-[10px] font-bold text-amber-900 hover:bg-amber-100"
              @click="calendarStore.restoreWeekToTemplate(calendarStore.weekIndex)"
            >
              ↺ {{ t('calendar.step2.restoreWeekBtn') }}
            </button>
          </div>

          <div
            v-else-if="step2WeekHintInfo.status === 'CONFLICT_PENDING'"
            class="rounded-xl border border-rose-200 bg-rose-50/60 px-2.5 py-1.5"
          >
            <p class="text-[11px] font-medium leading-relaxed text-rose-800">
              <span class="font-bold">{{ t('calendar.step2.conflictHintTitle') }}</span> ·
              {{
                t('calendar.step2.conflictHintBody', {
                  count: step2WeekHintInfo.count,
                  detail: step2WeekHintInfo.detail,
                })
              }}
            </p>
          </div>

          <div
            v-else-if="step2WeekHintInfo.status === 'EXPIRED'"
            class="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5"
          >
            <p class="text-[11px] font-medium leading-relaxed text-slate-600">
              <span class="font-bold">{{ t('calendar.step2.expiredHintTitle') }}</span> ·
              {{ t('calendar.step2.expiredHintBody') }}
            </p>
          </div>

          <div
            v-else
            class="rounded-xl border border-emerald-200 bg-emerald-50/60 px-2.5 py-1.5"
          >
            <p class="text-[11px] font-medium leading-relaxed text-emerald-800">
              <span class="font-bold">{{ t('calendar.step2.followHintTitle') }}</span> ·
              {{ t('calendar.step2.followHintBody', { count: step2WeekHintInfo.count }) }}
            </p>
          </div>

          <p
            v-if="(fourWeekPlanResult?.totalPreScheduleTooCloseSkippedCount ?? 0) > 0"
            data-testid="step2-pre24h-skipped-notice"
            class="mt-1 rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1 text-[11px] font-medium text-amber-800"
          >
            {{
              t('calendar.step2.preSchedule24hAutoSkippedNotice', {
                count: fourWeekPlanResult?.totalPreScheduleTooCloseSkippedCount ?? 0,
              })
            }}
          </p>
        </div>
      </div>

      <!-- 4-Week Cycle Navigation (Normal Browsing Mode) -->
      <div
        v-if="!isFamilyEmpty && !isStep2Draft"
        data-testid="calendar-cycle-nav"
        class="flex flex-col gap-1.5 rounded-2xl border border-slate-200 bg-slate-50/70 px-2 py-2"
      >
        <div class="flex items-center justify-between gap-1">
          <div class="flex min-w-0 items-center gap-1">
            <button
              type="button"
              class="h-7 shrink-0 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 whitespace-nowrap hover:bg-slate-50"
              @click="calendarStore.cycleOffset -= 1"
            >
              {{ t('calendar.prevCycle') }}
            </button>
            <span
              v-if="cycleDateRangeText"
              class="shrink-0 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 whitespace-nowrap"
            >
              {{ cycleDateRangeText }}
            </span>
            <button
              type="button"
              class="h-7 shrink-0 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 whitespace-nowrap hover:bg-slate-50"
              @click="calendarStore.cycleOffset += 1"
            >
              {{ t('calendar.nextCycle') }}
            </button>
          </div>

          <button
            v-if="canShowBackToCurrentWeek"
            type="button"
            data-testid="calendar-back-this-week-btn"
            :disabled="isBackToCurrentWeekDisabled"
            :class="[
              'h-7 shrink-0 rounded-lg border px-2 text-[11px] font-semibold whitespace-nowrap transition',
              isBackToCurrentWeekDisabled
                ? 'border-slate-200 bg-slate-50 text-slate-500 cursor-not-allowed opacity-70'
                : 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100',
            ]"
            @click="handleBackToCurrentWeek"
          >
            {{ t('calendar.backToThisWeek') }}
          </button>
        </div>

        <div class="grid grid-cols-4 gap-1">
          <button
            v-for="opt in weekIndexOptions"
            :key="opt.value"
            type="button"
            :data-testid="`calendar-week-capsule-${opt.value}`"
            :class="[
              'flex h-9 flex-col items-center justify-center rounded-lg px-0.5 transition',
              String(calendarStore.weekIndex) === opt.value
                ? 'bg-slate-900 text-white shadow-sm'
                : 'bg-white text-slate-700 ring-1 ring-inset ring-slate-200 hover:bg-slate-50',
            ]"
            @click="calendarStore.weekIndex = Number(opt.value)"
          >
            <span class="text-[11px] font-bold leading-none whitespace-nowrap">
              {{ opt.shortLabel }}
            </span>
            <span
              v-if="opt.dateLabel"
              class="mt-0.5 text-[10px] leading-none opacity-80"
            >
              {{ opt.dateLabel }}
            </span>
          </button>
        </div>
      </div>

      <!-- Alerts: Resignation or Pending Price Change -->
      <div
        v-if="showStickyTeacherLoadCard"
        data-testid="sticky-teacher-load-card"
        class="sticky top-2 z-10 flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-indigo-200 bg-white/95 px-3.5 py-2.5 backdrop-blur transition hover:border-indigo-300"
        @click="openTeachersLoadSheet"
      >
        <div class="min-w-0 flex-1 space-y-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="truncate text-[13px] font-bold text-slate-900">
              {{ calendarStore.grid?.teacherMeta?.displayName }}
            </span>
            <span
              v-if="calendarStore.grid?.teacherMeta?.priceTierPoints !== null && calendarStore.grid?.teacherMeta?.priceTierPoints !== undefined"
              class="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700"
            >
              {{ formatPriceTierIconOnly(calendarStore.grid.teacherMeta.priceTierPoints) }}
            </span>
          </div>
          <div v-if="currentTeacherLoadItem" class="flex items-center gap-2">
            <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200">
              <div
                class="h-full rounded-full bg-indigo-600 transition-all"
                :style="{
                  width: `${
                    currentTeacherLoadItem.weeklyCapacity > 0
                      ? Math.min(
                          100,
                          Math.round(
                            (currentTeacherLoadItem.weeklyBookedCount /
                              currentTeacherLoadItem.weeklyCapacity) *
                              100
                          )
                        )
                      : 0
                  }%`,
                }"
              />
            </div>
            <span class="shrink-0 text-[11px] font-semibold text-slate-600">
              {{
                t('calendar.teachersLoad.stickyLoadLabel', {
                  booked: currentTeacherLoadItem.weeklyBookedCount,
                  capacity: currentTeacherLoadItem.weeklyCapacity,
                })
              }}
            </span>
          </div>
        </div>
        <span class="shrink-0 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700">
          {{ t('calendar.teachersLoad.switchTeacherHint') }} ▾
        </span>
      </div>

      <!-- Group Class Pending Pool Bar & Archived Read-Only Banners -->
      <div
        v-if="calendarStore.viewKind === 'GROUP_CLASS' && calendarStore.grid?.groupMeta && !isStep2Draft"
        data-testid="group-unscheduled-summary"
        class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-teal-200 bg-teal-50/70 px-3 py-2.5"
      >
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <span class="truncate text-[13px] font-bold text-teal-950">
            {{ calendarStore.grid.groupMeta.className }}
          </span>
          <span class="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-teal-800 ring-1 ring-inset ring-teal-200">
            {{
              t('calendar.groupClass.unscheduledBanner', {
                count: calendarStore.grid.groupMeta.unscheduledCount,
              })
            }}
          </span>
        </div>
        <DreamButton
          v-if="!isGroupClassArchivedReadOnly"
          variant="compact-pill"
          tone="indigo"
          data-testid="group-schedule-makeup-btn"
          @click="openGroupClassAvailabilityOrMakeup"
        >
          {{ t('calendar.groupClass.scheduleOrMakeupBtn') }}
        </DreamButton>
      </div>

      <div
        v-if="isGroupClassArchivedReadOnly"
        data-testid="group-archived-readonly-banner"
        class="rounded-xl border border-slate-300 bg-slate-100 px-3 py-2 text-[12px] font-semibold text-slate-700"
      >
        {{ t('calendar.groupClass.archivedReadOnlyBanner') }}
      </div>

      <div
        v-if="isStudentArchivedReadOnly"
        data-testid="student-archived-readonly-banner"
        class="rounded-xl border border-slate-300 bg-slate-100 px-3 py-2 text-[12px] font-semibold text-slate-700"
      >
        {{ t('calendar.studentArchivedReadOnlyBanner') }}
      </div>

      <div
        v-if="calendarStore.grid?.resignationDate"
        class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-700"
      >
        {{ t('calendar.resignationNotice', { date: calendarStore.grid.resignationDate }) }}
      </div>
      <div
        v-if="calendarStore.grid?.pendingPriceSchedule"
        class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-medium text-amber-800"
      >
        {{
          t('calendar.pendingPriceNotice', {
            date: calendarStore.grid.pendingPriceSchedule.effectiveDate,
            points: calendarStore.grid.pendingPriceSchedule.toPricePoints,
          })
        }}
      </div>

      <div
        v-if="isTempWeekAllOutOfWindow"
        data-testid="temp-week-out-of-window-banner"
        class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] font-medium text-amber-900"
      >
        <span>
          {{
            isParentOnly
              ? t('calendar.step2.tempWeekOutOfWindowParent')
              : t('calendar.step2.tempWeekOutOfWindowStaff')
          }}
        </span>
        <button
          v-if="!isParentOnly && !isMonitorCrossGroupTeacher"
          type="button"
          data-testid="temp-week-switch-fixed-btn"
          class="inline-flex h-7 shrink-0 items-center rounded-lg border border-amber-400 bg-white px-2.5 text-[11px] font-bold text-amber-900 transition hover:bg-amber-100"
          @click="handleStep2ModeSwitch('FIXED_4W')"
        >
          {{ t('calendar.step2.tempWeekSwitchFixedBtn') }}
        </button>
      </div>

      <div
        v-if="calendarStore.error"
        role="alert"
        class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] font-medium text-rose-700"
      >
        {{ calendarStore.error }}
      </div>

      <!-- Empty or Loading -->
      <div
        v-if="isFamilyEmpty"
        data-testid="calendar-family-empty"
        class="rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-3"
      >
        <div class="space-y-1">
          <p class="text-[15px] font-bold text-slate-900">
            {{ t('calendar.familyNoChildrenTitle') }}
          </p>
          <p class="text-[12px] font-medium text-slate-600">
            {{ t('calendar.familyNoChildrenDesc') }}
          </p>
        </div>
        <DreamButton variant="primary" @click="router.push('/profile')">
          {{ t('calendar.goManageChildren') }}
        </DreamButton>
      </div>

      <div
        v-else-if="calendarStore.loading"
        class="rounded-2xl border border-slate-200 bg-white p-8 text-center text-[13px] text-slate-500"
      >
        {{ t('common.loading') }}
      </div>

      <div
        v-else-if="!calendarStore.grid"
        class="rounded-2xl border border-slate-200 bg-white p-8 text-center text-[13px] text-slate-500"
      >
        {{ t('calendar.emptyTarget') }}
      </div>

      <!-- 7-Column Single-Screen Excel Grid -->
      <div v-else class="space-y-2.5">
        <!-- Entry A: 30s In-Place Undo Banner (monitor/admin only) -->
        <div
          v-if="recentUndoBanner && recentUndoSecondsLeft > 0 && isStaff && !isFamilyTabMode"
          data-testid="batch-undo-toast-banner"
          class="flex flex-col gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="min-w-0 truncate text-[12px] font-bold text-emerald-900">
              {{ t('calendar.step2.batchUndoToastLabel', { count: recentUndoBanner.scheduledCount }) }}
              <span class="ml-1 font-mono font-semibold text-emerald-700">({{ recentUndoSecondsLeft }}s)</span>
            </span>
            <div class="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                data-testid="batch-undo-reschedule-btn"
                :disabled="recentUndoSubmitting"
                class="rounded-lg border border-emerald-400 bg-white px-2.5 py-1 text-[12px] font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-60"
                @click="handleRecentUndoReschedule"
              >
                {{ t('calendar.step2.batchUndoRescheduleBtn') }}
              </button>
              <button
                type="button"
                data-testid="batch-undo-dismiss-btn"
                class="grid h-7 w-7 place-items-center rounded-lg text-emerald-800 hover:bg-emerald-100"
                :aria-label="t('common.close')"
                @click="clearRecentUndoBanner"
              >
                ×
              </button>
            </div>
          </div>
          <p v-if="recentUndoError" class="text-[11px] font-medium text-rose-700">
            {{ recentUndoError }}
          </p>
        </div>

        <!-- Entry B: 24h Latest Undoable FIXED_4W Batch Banner -->
        <div
          v-if="activeFixedUndoBatch"
          data-testid="fixed-undo-batch-banner"
          class="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2"
        >
          <span class="min-w-0 truncate text-[12px] font-semibold text-amber-900">
            {{ fixedUndoBannerText }}
          </span>
          <div class="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="fixed-undo-open-modal-btn"
              class="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[12px] font-semibold text-amber-900 hover:bg-amber-100"
              @click="openFixedUndoModal"
            >
              {{ t('calendar.step2.fixedUndoOpenBtn') }}
            </button>
            <button
              type="button"
              data-testid="fixed-undo-dismiss-btn"
              class="grid h-7 w-7 place-items-center rounded-lg text-amber-800 hover:bg-amber-100"
              :aria-label="t('common.close')"
              @click="dismissedFixedUndoBatchId = activeFixedUndoBatch.batchId"
            >
              ×
            </button>
          </div>
        </div>

        <div
          v-if="gridMoveState"
          data-testid="calendar-grid-move-banner"
          class="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2"
        >
          <span class="min-w-0 truncate text-[12px] font-bold text-emerald-900">
            {{ t('calendar.gridMoveBanner', { count: gridMoveState.count }) }}
          </span>
          <button
            type="button"
            class="shrink-0 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-[12px] font-semibold text-emerald-800 hover:bg-emerald-100"
            @click="exitGridMove"
          >
            {{ t('calendar.exitGridMove') }}
          </button>
        </div>

        <div
          v-if="canToggleFullDay"
          class="flex items-center justify-end"
        >
          <button
            type="button"
            data-testid="calendar-expand-full-day-btn"
            class="inline-flex h-7 items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 whitespace-nowrap shadow-sm transition hover:border-indigo-200 hover:bg-indigo-50/70 hover:text-indigo-700"
            @click="toggleAllFoldGaps"
          >
            {{ isAllGapsExpanded ? t('calendar.collapseIdleSlots') : t('calendar.expandFullDay') }}
          </button>
        </div>

        <div class="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <div class="min-w-[356px]">
            <!-- Sticky Weekday Header -->
            <div class="sticky top-0 z-20 grid grid-cols-[44px_repeat(7,minmax(0,1fr))] border-b border-slate-200 bg-slate-50 text-center">
              <div class="sticky left-0 z-30 bg-slate-50 py-2 text-[10px] font-semibold text-slate-600">UTC+8</div>
              <div
                v-for="(day, idx) in calendarStore.grid.days"
                :key="day.lessonDate"
                class="border-l border-slate-200 py-1.5"
              >
                <div class="text-[11px] font-bold text-slate-800">{{ weekdayNames[idx] ?? '' }}</div>
                <div class="text-[10px] font-mono text-slate-600">{{ day.lessonDate.slice(5) }}</div>
              </div>
            </div>

            <!-- Time Rows -->
            <template v-for="slotTime in activeVisibleTimeSlots" :key="slotTime">
              <!-- Collapsed Gap Row -->
              <button
                v-if="activeFoldedGapAtSlot.has(slotTime) && !isGapExpandedAt(slotTime)"
                type="button"
                class="flex h-[24px] w-full items-center justify-center border-b border-slate-200 bg-slate-100/80 text-[11px] font-medium text-slate-600 hover:bg-slate-200/70"
                @click="toggleFoldGap(slotTime)"
              >
                {{
                  t('calendar.foldGapLabel', {
                    start: activeFoldedGapAtSlot.get(slotTime)?.startAt,
                    end: activeFoldedGapAtSlot.get(slotTime)?.endAt,
                    count: activeFoldedGapAtSlot.get(slotTime)?.slotCount,
                  })
                }}
              </button>

              <template v-else-if="!isSlotHiddenByFold(slotTime)">
                <!-- Expanded Gap Collapse Bar -->
                <button
                  v-if="activeFoldedGapAtSlot.has(slotTime) && isGapExpandedAt(slotTime)"
                  type="button"
                  class="flex h-[22px] w-full items-center justify-center border-b border-indigo-200 bg-indigo-50/70 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100/70"
                  @click="toggleFoldGap(slotTime)"
                >
                  {{
                    t('calendar.collapseGapBar', {
                      start: activeFoldedGapAtSlot.get(slotTime)?.startAt,
                      end: activeFoldedGapAtSlot.get(slotTime)?.endAt,
                      count: activeFoldedGapAtSlot.get(slotTime)?.slotCount,
                    })
                  }}
                </button>

                <div class="grid grid-cols-[44px_repeat(7,minmax(0,1fr))] border-b border-slate-100">
                  <!-- Frozen Time Axis -->
                  <div class="sticky left-0 z-10 flex h-[28px] items-center justify-center border-r border-slate-100 bg-slate-50 font-mono text-[10px] font-medium text-slate-600">
                    {{ slotTime }}
                  </div>

                  <!-- 7 Day Cells -->
                  <div
                    v-for="day in calendarStore.grid.days"
                    :key="`${day.lessonDate}-${slotTime}`"
                    class="relative border-l border-slate-100 p-px"
                  >
                    <template v-if="isStep2Draft">
                      <div
                        v-if="isSecondOfSelectedGroup(day.lessonDate, slotTime)"
                        class="h-[24px] w-full rounded bg-indigo-50/40"
                      />
                      <template v-else-if="day.cells[slotTime] && !day.cells[slotTime].coveredByPrevSlot">
                        <button
                          v-if="isDraftSelected(day.lessonDate, slotTime)"
                          type="button"
                          :data-testid="`step2-cell-${day.lessonDate}-${slotTime}`"
                          :class="[
                            'flex w-full items-center justify-center rounded-md border-2 border-indigo-600 bg-indigo-600 text-[10px] font-bold text-white shadow-sm transition',
                            isClassDraftMode ? 'absolute inset-x-0.5 top-0.5 z-10 h-[54px]' : 'h-[24px]',
                          ]"
                          @click="handleCellClick(day.cells[slotTime], day.weekday)"
                        >
                          ☑ {{ step2SelectedTagLabel() }}
                        </button>

                        <button
                          v-else-if="
                            effectiveCellColor(day.cells[slotTime]) === 'GREEN_OPEN' &&
                            isTempDraftMode &&
                            !isWithinTempWindowUtc8(day.lessonDate, effectiveServerNowMs, !isParentOnly)
                          "
                          type="button"
                          :data-testid="`step2-cell-${day.lessonDate}-${slotTime}`"
                          class="flex h-[24px] w-full items-center justify-center rounded-md border border-slate-200 bg-slate-100 text-[10px] font-medium text-slate-500 opacity-60"
                          @click="handleCellClick(day.cells[slotTime], day.weekday)"
                        >
                          {{ t('calendar.step2.cellWindowBlocked') }}
                        </button>

                        <button
                          v-else-if="
                            effectiveCellColor(day.cells[slotTime]) === 'GREEN_OPEN' &&
                            isStudentOccupiedCell(day.lessonDate, slotTime)
                          "
                          type="button"
                          :data-testid="`step2-cell-${day.lessonDate}-${slotTime}`"
                          class="flex h-[24px] w-full items-center justify-center rounded-md border border-rose-200 bg-rose-50 text-[10px] font-medium text-rose-600"
                          @click="handleCellClick(day.cells[slotTime], day.weekday)"
                        >
                          {{ t('calendar.step2.cellStudentConflict') }}
                        </button>

                        <div
                          v-else-if="
                            effectiveCellColor(day.cells[slotTime]) === 'GREEN_OPEN' &&
                            isClassDraftMode &&
                            !step2CellBookable(day.lessonDate, slotTime).ok
                          "
                          class="flex h-[24px] w-full items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-[10px] font-medium text-slate-500"
                        >
                          {{ t('calendar.step2.cellDoubleMissing') }}
                        </div>

                        <button
                          v-else-if="
                            effectiveCellColor(day.cells[slotTime]) === 'GREEN_OPEN' &&
                            step2CellBookable(day.lessonDate, slotTime).ok
                          "
                          type="button"
                          :data-testid="`step2-cell-${day.lessonDate}-${slotTime}`"
                          :class="[
                            'flex h-[24px] w-full items-center justify-center rounded-md border border-emerald-200 bg-emerald-50/80 text-[10px] font-bold text-emerald-700 transition hover:bg-emerald-100',
                            isFlashSlot(day.lessonDate, slotTime) ? 'animate-pulse ring-2 ring-emerald-500' : '',
                          ]"
                          @click="handleCellClick(day.cells[slotTime], day.weekday)"
                        >
                          {{
                            isClassDraftMode
                              ? t('calendar.step2.cellOpenDouble')
                              : t('calendar.step2.cellOpenBook')
                          }}
                        </button>

                        <button
                          v-else-if="
                            effectiveCellColor(day.cells[slotTime]) === 'GREEN_OPEN' &&
                            !step2CellBookable(day.lessonDate, slotTime).ok
                          "
                          type="button"
                          disabled
                          class="flex h-[24px] w-full cursor-not-allowed items-center justify-center rounded-md border border-slate-200 bg-slate-100 text-[10px] font-medium text-slate-500 opacity-60"
                        >
                          {{ t('calendar.step2.cellWindowBlocked') }}
                        </button>

                        <button
                          v-else-if="
                            (day.cells[slotTime].color === 'RENEWAL_HOLD' ||
                              (isRenewalMode &&
                                isPreScheduleHoldColor(day.cells[slotTime].color) &&
                                day.cells[slotTime].orderId === renewalOrderId)) &&
                            step2CellBookable(day.lessonDate, slotTime).ok
                          "
                          type="button"
                          :data-testid="`step2-cell-${day.lessonDate}-${slotTime}`"
                          :class="[
                            'flex w-full items-center justify-center rounded-md border border-dashed border-orange-400 bg-orange-50/70 text-[10px] font-bold text-orange-800 transition hover:bg-orange-100',
                            isClassDraftMode
                              ? 'absolute inset-x-0.5 top-0.5 z-10 h-[54px]'
                              : 'h-[24px]',
                            isFlashSlot(day.lessonDate, slotTime) ? 'animate-pulse ring-2 ring-emerald-500' : '',
                          ]"
                          @click="handleCellClick(day.cells[slotTime], day.weekday)"
                        >
                          {{
                            isRenewalMode &&
                            day.cells[slotTime].orderId === renewalOrderId
                              ? t('calendar.step2.renewalHoldOwnTag')
                              : t('calendar.step2.cellHoldPrefix') +
                                resolveCellLabel(day.cells[slotTime]).slice(0, 2)
                          }}
                        </button>

                        <div
                          v-else
                          :class="[
                            'flex overflow-hidden rounded-md border font-semibold',
                            day.cells[slotTime].spanRows === 2
                              ? 'absolute inset-x-0.5 top-0.5 z-10 h-[52px] flex-col items-center justify-center px-0.5 py-0.5'
                              : 'relative h-[24px] w-full items-center justify-center px-0.5 text-left',
                            cellColorClasses(day.cells[slotTime]),
                            isFlashSlot(day.lessonDate, slotTime) ? 'animate-pulse ring-2 ring-emerald-500' : '',
                          ]"
                        >
                          <template v-if="isGroupWeekCell(day.cells[slotTime])">
                            <span class="max-h-full w-full overflow-hidden break-all text-center text-[9.5px] font-bold leading-[11.5px]">
                              {{ formatGroupGridFullLabel(resolveCellLabel(day.cells[slotTime])) }}
                            </span>
                            <span
                              v-if="isSubbedWeekCell(day.cells[slotTime])"
                              class="pointer-events-none absolute right-0 top-0 rounded-bl bg-purple-600 px-0.5 text-[7.5px] font-bold leading-[10px] text-white"
                            >
                              {{ t('calendar.badges.sub') }}
                            </span>
                          </template>
                          <template v-else>
                            <span :class="['max-w-full', resolveWeekCellNameClasses(day.cells[slotTime])]">
                              {{ resolveCellLabel(day.cells[slotTime]) }}
                            </span>
                            <span
                              v-if="resolveCellBadge(day.cells[slotTime])"
                              class="pointer-events-none absolute right-0 top-0 rounded-bl bg-white/85 px-0.5 text-[8px] font-bold leading-none text-slate-800"
                            >
                              {{ resolveCellBadge(day.cells[slotTime]) }}
                            </span>
                          </template>
                        </div>
                      </template>
                      <span
                        v-if="step2ConflictAt(day.lessonDate, slotTime)"
                        :title="step2ConflictAt(day.lessonDate, slotTime)?.reason"
                        class="absolute right-0.5 top-0.5 z-20 h-1.5 w-1.5 rounded-full bg-rose-500 ring-1 ring-white"
                      />
                    </template>

                    <template v-else-if="day.cells[slotTime] && !day.cells[slotTime].coveredByPrevSlot">
                      <button
                        type="button"
                        :disabled="
                          Boolean(gridMoveState) &&
                          !gridMoveState?.targetKeys.has(`${day.lessonDate}|${slotTime}`)
                        "
                        :class="[
                          'flex overflow-hidden rounded-md border font-semibold',
                          effectiveCellColor(day.cells[slotTime]) === 'GRAY_EXPIRED' ||
                          isExpiredNoLessonSlot(day.cells[slotTime], calendarStore.serverNowTickMs)
                            ? ''
                            : 'transition',
                          day.cells[slotTime].spanRows === 2
                            ? 'absolute inset-x-0.5 top-0.5 z-10 h-[52px] flex-col items-center justify-center px-0.5 py-0.5'
                            : 'relative h-[24px] w-full items-center justify-center px-0.5 text-left',
                          gridMoveState
                            ? gridMoveState.targetKeys.has(`${day.lessonDate}|${slotTime}`)
                              ? 'border-emerald-400 bg-emerald-100/90 text-emerald-900 ring-2 ring-inset ring-emerald-500 hover:bg-emerald-200'
                              : `${cellColorClasses(day.cells[slotTime])} cursor-not-allowed opacity-40`
                            : cellColorClasses(day.cells[slotTime]),
                          isDraftSelected(day.lessonDate, slotTime)
                            ? 'ring-2 ring-inset ring-indigo-600'
                            : '',
                          isFlashSlot(day.lessonDate, slotTime) ? 'animate-pulse ring-2 ring-emerald-500' : '',
                        ]"
                        @click="handleCellClick(day.cells[slotTime])"
                      >
                        <template v-if="isGroupWeekCell(day.cells[slotTime])">
                          <span class="max-h-full w-full overflow-hidden break-all text-center text-[9.5px] font-bold leading-[11.5px]">
                            {{ formatGroupGridFullLabel(resolveCellLabel(day.cells[slotTime])) }}
                          </span>
                          <span
                            v-if="isSubbedWeekCell(day.cells[slotTime])"
                            class="pointer-events-none absolute right-0 top-0 rounded-bl bg-purple-600 px-0.5 text-[7.5px] font-bold leading-[10px] text-white"
                          >
                            {{ t('calendar.badges.sub') }}
                          </span>
                        </template>
                        <template v-else>
                          <span :class="['max-w-full', resolveWeekCellNameClasses(day.cells[slotTime])]">
                            {{ resolveCellLabel(day.cells[slotTime]) }}
                          </span>
                          <span
                            v-if="resolveCellBadge(day.cells[slotTime])"
                            class="pointer-events-none absolute right-0 top-0 rounded-bl bg-white/85 px-0.5 text-[8px] font-bold leading-none text-slate-800"
                          >
                            {{ resolveCellBadge(day.cells[slotTime]) }}
                          </span>
                        </template>
                      </button>
                    </template>
                  </div>
                </div>
              </template>
            </template>
          </div>
        </div>

        <!-- 7-Color Legend -->
        <div class="rounded-2xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
          <div class="mb-1.5 text-[11px] font-bold text-slate-600">{{ t('calendar.legendTitle') }}</div>
          <div class="flex flex-wrap gap-x-3 gap-y-1.5">
            <div
              v-for="item in legendItems"
              :key="item.color"
              class="flex items-center gap-1.5 text-[11px] font-medium text-slate-700"
            >
              <span :class="['inline-block h-3 w-3 rounded border', item.swatch]" />
              <span>{{ t(`calendar.colors.${item.color}`) }}</span>
            </div>
          </div>
        </div>

        <!-- Student Unscheduled Lessons Read-Only Summary -->
        <div
          v-if="calendarStore.viewKind === 'STUDENT' && !isStep2Draft"
          data-testid="student-unscheduled-summary"
          class="rounded-2xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-[12px] text-slate-700"
        >
          <div class="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <span class="font-bold text-slate-600">{{ t('calendar.unscheduledSummaryLabel') }}</span>
            <span v-if="studentUnscheduledItems.length === 0" class="font-medium text-slate-600">
              {{ t('calendar.unscheduledSummaryZero') }}
            </span>
            <template v-else>
              <span
                v-for="(item, index) in studentUnscheduledItems"
                :key="`${item.priceTierPoints}-${item.extraPrepFeePoints}`"
                class="font-medium text-slate-700"
              >
                {{ formatUnscheduledSummaryItem(item) }}<template v-if="index < studentUnscheduledItems.length - 1">{{ t('calendar.unscheduledSummarySeparator') }}</template>
              </span>
            </template>
          </div>
        </div>
      </div>

      <!-- Step 2 Draft Footer -->
      <div v-if="!isFamilyTabMode && calendarStore.draftMode">
        <div
          v-if="step2SkippedSummaryText"
          data-testid="step2-skipped-summary-bar"
          class="mx-2 mb-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600"
        >
          {{ step2SkippedSummaryText }}
        </div>
        <Step2DraftFooter
          :mode="calendarStore.draftMode"
          :teacher-name="step2TeacherName"
          :is-class="isClassDraftMode"
          :object-label="selectedContextStudent?.nickname || selectedContextClass?.name || ''"
          :plan-result="fourWeekPlanResult"
          :makeup-slots="calendarStore.selectedMakeupSlots"
          :available-credits="
            selectedContextClass
              ? selectedContextClass.unscheduledCount
              : step2StudentAvailableCredits
          "
          :blocking="step2Blocking"
          :has-hold-replacement="step2HasHoldReplacement"
          :confirmation-summary="step2ConfirmationSummary"
          :submitting="draftSubmitting"
          :submit-error="draftSubmitError"
          :renewal="renewalFooterInfo"
          @submit="handleFooterSubmit"
          @cancel="handleRenewalBack"
          @remove-makeup-slot="(s) => calendarStore.toggleMakeupSlot(s.lessonDate, s.slotStartAt)"
        />
      </div>
    </div>

    <!-- Cell Action Bottom Sheet -->
    <DreamBottomSheet
      v-model:visible="cellSheetVisible"
      :title="t('calendar.cellDetailTitle')"
      :subtitle="selectedCell ? `${selectedCell.lessonDate} ${selectedCell.slotStartAt}-${selectedCell.slotEndAt}` : ''"
      :error-message="modalError"
      @close="handleCellSheetClose"
    >
      <div v-if="selectedCell" class="space-y-3">
        <div class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[13px] text-slate-700">
          <div class="font-semibold">
            {{
              selectedCell.color === 'GRAY_OFF' && selectedCell.isLocked
                ? isExpiredNoLessonSlot(selectedCell, calendarStore.serverNowTickMs)
                  ? t('calendar.expired.lockedTitle')
                  : t('dispatch.freeSheet.lockedTitle')
                : t(`calendar.colors.${selectedCell.color}`)
            }}
          </div>
          <div
            v-if="selectedCell.studentNickname || selectedCell.studentEnglishName"
            class="mt-0.5 flex flex-wrap items-center justify-between gap-2"
          >
            <div
              data-testid="calendar-cell-full-student-name"
              class="min-w-0 break-words text-[12px] font-semibold text-slate-800"
            >
              {{ t('calendar.detailFullStudentLabel') }}:
              {{ selectedCell.studentNickname || selectedCell.studentEnglishName }}
            </div>
            <div
              v-if="canNavigateStudentQuickLinks"
              class="flex shrink-0 items-center gap-2 text-[11px] font-semibold"
            >
              <button
                type="button"
                data-testid="calendar-cell-view-profile-link"
                class="text-indigo-600 transition hover:text-indigo-800"
                @click="goToSelectedStudentProfile"
              >
                {{ t('calendar.summaryViewProfile') }}
              </button>
              <button
                v-if="calendarStore.viewKind !== 'STUDENT'"
                type="button"
                data-testid="calendar-cell-view-schedule-link"
                class="text-indigo-600 transition hover:text-indigo-800"
                @click="goToSelectedStudentSchedule"
              >
                {{ t('calendar.summaryViewSchedule') }}
              </button>
            </div>
          </div>
          <div
            v-if="selectedCell.originalTeacherName || selectedCell.currentTeacherName"
            data-testid="calendar-cell-full-teacher-name"
            class="mt-0.5 break-words text-[12px] text-slate-700"
          >
            {{ t('calendar.detailFullTeacherLabel') }}:
            <template
              v-if="
                selectedCell.originalTeacherName &&
                selectedCell.currentTeacherName &&
                selectedCell.originalTeacherName !== selectedCell.currentTeacherName
              "
            >
              {{ selectedCell.originalTeacherName }} → {{ selectedCell.currentTeacherName }}
            </template>
            <template v-else>
              {{ selectedCell.currentTeacherName || selectedCell.originalTeacherName }}
            </template>
          </div>
          <div
            v-if="selectedCell.className || selectedCell.classShortName"
            data-testid="calendar-cell-full-class-name"
            class="mt-0.5 break-words text-[12px] text-slate-700"
          >
            <template v-if="selectedCell.className && selectedCell.classShortName">
              {{ selectedCell.className }} ({{ selectedCell.classShortName }})
            </template>
            <template v-else>
              {{ selectedCell.className || selectedCell.classShortName }}
            </template>
          </div>
          <div v-if="selectedCell.monitorDisplayName" class="mt-0.5 text-[12px] text-slate-500">
            {{ selectedCell.monitorDisplayName }}
          </div>
        </div>

        <div
          v-if="
            selectedCell.coursewares?.length ||
            selectedCell.coursewareTitle ||
            selectedCell.processNote ||
            (!selectedCell.classId && selectedCell.studentNote) ||
            selectedCell.teacherClassinQrKey
          "
          data-testid="calendar-cell-teaching-details"
          class="space-y-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[12px] text-slate-700"
        >
          <template v-if="selectedCell.coursewares?.length">
            <div class="font-semibold text-slate-500">{{ t('calendar.coursewares.title') }}</div>
            <div
              v-for="(cw, cwIdx) in selectedCell.coursewares"
              :key="cw.coursewareId || cwIdx"
              data-testid="calendar-cell-courseware-card"
              class="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5"
            >
              <div class="flex items-start justify-between gap-2">
                <span class="min-w-0 font-bold text-slate-900">{{ coursewareDisplayTitle(cw) }}</span>
                <span
                  v-if="cw.levelNameEn"
                  class="shrink-0 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[12px] font-semibold text-slate-700"
                >
                  {{ t('calendar.coursewares.levelLabel') }}: {{ cw.levelNameEn }}
                </span>
              </div>
              <div v-if="cw.processNote" class="space-y-0.5">
                <div class="font-semibold text-slate-500">{{ t('m3b.teachingHistoryProcessNote') }}</div>
                <p
                  class="leading-relaxed text-slate-700"
                  :class="coursewareNoteExpanded[cw.coursewareId] ? 'whitespace-pre-wrap' : 'line-clamp-2'"
                >
                  {{ displayCoursewareNote(cw) }}
                </p>
                <button
                  v-if="isCoursewareNoteExpandable(cw.processNote)"
                  type="button"
                  data-testid="calendar-courseware-note-toggle"
                  class="text-[12px] font-semibold text-indigo-600"
                  @click="toggleCoursewareNote(cw.coursewareId)"
                >
                  {{
                    coursewareNoteExpanded[cw.coursewareId]
                      ? t('calendar.coursewares.collapseNote')
                      : t('calendar.coursewares.expandNote')
                  }}
                </button>
              </div>
              <div class="space-y-1.5">
                <template v-if="selectedCellCoursewareThumbnails[cw.coursewareId]?.length">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <button
                      v-for="(imgUrl, thumbIdx) in selectedCellCoursewareThumbnails[cw.coursewareId]"
                      :key="`${imgUrl}-${thumbIdx}`"
                      type="button"
                      data-testid="calendar-courseware-sample-thumb"
                      class="h-12 w-12 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-slate-200 bg-white transition hover:border-indigo-400"
                      :title="t('common.clickToZoom')"
                      :aria-label="`${t('common.clickToZoom')} ${coursewareDisplayTitle(cw)} #${thumbIdx + 1}`"
                      @click="openCoursewareSamplePreview(cw, thumbIdx)"
                    >
                      <img
                        :src="imgUrl"
                        :alt="`${coursewareDisplayTitle(cw)} #${thumbIdx + 1}`"
                        class="h-full w-full object-cover"
                      />
                    </button>
                  </div>
                  <DreamButton
                    variant="compact-pill"
                    tone="indigo"
                    data-testid="calendar-courseware-view-samples"
                    @click="openCoursewareSamplePreview(cw, 0)"
                  >
                    [ {{ t('calendar.coursewares.viewSamples') }} ]
                  </DreamButton>
                </template>
                <p v-else class="text-[12px] font-medium text-slate-600">
                  {{ t('calendar.coursewares.noSamples') }}
                </p>
              </div>
            </div>
          </template>
          <template v-else>
            <div v-if="selectedCell.coursewareTitle" class="flex items-start justify-between gap-2">
              <span class="shrink-0 font-semibold text-slate-500">{{ t('calendar.coursewareLabel') }}</span>
              <span class="text-right font-medium text-slate-800">{{ selectedCell.coursewareTitle }}</span>
            </div>
            <div v-if="selectedCell.processNote" class="space-y-0.5">
              <div class="font-semibold text-slate-500">{{ t('m3b.teachingHistoryProcessNote') }}</div>
              <p class="whitespace-pre-wrap leading-relaxed text-slate-700">{{ selectedCell.processNote }}</p>
            </div>
          </template>
          <div v-if="!selectedCell.classId && selectedCell.studentNote" class="space-y-0.5">
            <div class="font-semibold text-slate-500">{{ t('m3b.teachingHistoryStudentNote') }}</div>
            <p class="whitespace-pre-wrap leading-relaxed text-slate-700">{{ selectedCell.studentNote }}</p>
          </div>
          <div v-if="selectedCell.teacherClassinQrKey" class="pt-0.5">
            <DreamButton
              variant="secondary"
              size="sm"
              @click="openCellClassinQrModal(selectedCell)"
            >
              {{ t('calendar.viewClassinQr') }}
            </DreamButton>
          </div>
        </div>

        <!-- Pre-schedule Hold Detail (Teacher Read-Only / Responsible Monitor & Admin) -->
        <div
          v-if="selectedCellIsPreScheduleHold"
          data-testid="pre-schedule-hold-drawer"
          class="space-y-3"
        >
          <div
            v-if="isTeacherScheduleMode || !isResponsibleForCurrentTeacher"
            data-testid="pre-schedule-teacher-readonly-notice"
            class="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-[13px] font-medium leading-relaxed text-amber-900"
          >
            <p class="font-bold text-amber-950">
              {{ t('calendar.preSchedule.teacherReadonlyTitle') }}
            </p>
            <p class="mt-1">
              {{ t('calendar.preSchedule.teacherReadonlyNotice') }}
            </p>
          </div>
          <template v-else>
            <div class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-[12px]">
              <div class="flex items-center justify-between gap-2">
                <span class="font-semibold text-slate-500">
                  {{ t('calendar.preSchedule.kindLabel') }}
                </span>
                <span class="font-bold text-slate-900">
                  {{ preScheduleHoldKindLabel }}
                </span>
              </div>
              <div v-if="selectedCell.studentEnglishName" class="flex items-center justify-between gap-2">
                <span class="font-semibold text-slate-500">
                  {{ t('calendar.preSchedule.studentLabel') }}
                </span>
                <span class="font-bold text-slate-900">
                  {{ selectedCell.studentEnglishName }}
                </span>
              </div>
              <div v-if="selectedCell.orderId" class="flex items-center justify-between gap-2">
                <span class="font-semibold text-slate-500">
                  {{ t('calendar.preSchedule.orderIdLabel') }}
                </span>
                <span class="font-mono font-semibold text-slate-800">
                  {{ selectedCell.orderId }}
                </span>
              </div>
              <div v-if="selectedCell.overdueCancelAt" class="flex items-center justify-between gap-2">
                <span class="font-semibold text-slate-500">
                  {{ t('calendar.preSchedule.deadlineLabel') }}
                </span>
                <span class="font-bold text-rose-700">
                  {{ selectedCell.overdueCancelAt.slice(0, 16).replace('T', ' ') }}
                </span>
              </div>
              <div
                v-if="selectedCell.hasProof"
                class="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-700"
              >
                {{ t('calendar.preSchedule.overdueExemptLabel') }}
              </div>
            </div>
            <DreamButton
              v-if="selectedCell.orderId"
              variant="primary"
              block
              data-testid="pre-schedule-go-order-btn"
              @click="router.push(`/orders/${selectedCell.orderId}`)"
            >
              {{ t('calendar.preSchedule.goOrderBtn') }}
            </DreamButton>
          </template>
        </div>

        <template v-else-if="!isFamilyTabMode && calendarStore.viewKind === 'TEACHER' && !quickBookMode && !isExpiredNoLessonSlot(selectedCell, calendarStore.serverNowTickMs)">
          <div
            v-if="selectedCell.color === 'GRAY_OFF' && selectedCell.isLocked"
            data-testid="calendar-closed-slot-income-hint"
            class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-medium leading-relaxed text-amber-900"
          >
            {{ t('dispatch.freeSheet.closedSlotIncomeHint') }}
          </div>

          <DreamFormInput
            v-if="!selectedCell.timeslotId"
            v-model="overrideReason"
            :label="t('calendar.overrideReasonLabel')"
            :placeholder="t('calendar.overrideReasonLabel')"
          />

          <div class="grid grid-cols-2 gap-2">
            <DreamButton
              v-if="canManageSelectedTeacherSlot && selectedCell.color === 'GRAY_OFF' && !selectedCell.isLocked"
              variant="secondary"
              :disabled="actionSubmitting"
              @click="handleOverrideAction('OPEN')"
            >
              {{ t('calendar.actions.openSlot') }}
            </DreamButton>
            <DreamButton
              v-if="canManageSelectedTeacherSlot && selectedCell.color === 'GREEN_OPEN' && selectedCell.isTempOpen === true"
              variant="secondary"
              :disabled="actionSubmitting"
              @click="handleOverrideAction('RESTORE_OFF')"
            >
              {{ t('calendar.actions.restoreOff') }}
            </DreamButton>
            <DreamButton
              v-if="canManageSelectedTeacherSlot && isStaff && !isFamilyTabMode && selectedCell.color === 'GREEN_OPEN'"
              variant="secondary"
              :disabled="actionSubmitting"
              @click="handleOverrideAction('LOCK')"
            >
              {{ t('calendar.actions.lockSlot') }}
            </DreamButton>
            <DreamButton
              v-if="canManageSelectedTeacherSlot && isStaff && !isFamilyTabMode && selectedCell.color === 'GRAY_OFF' && selectedCell.isLocked"
              variant="secondary"
              :disabled="actionSubmitting"
              @click="handleOverrideAction('UNLOCK')"
            >
              {{ t('calendar.actions.unlockSlot') }}
            </DreamButton>
            <DreamButton
              v-if="selectedCell.color === 'GREEN_OPEN'"
              variant="secondary"
              :disabled="actionSubmitting"
              @click="handleOverrideAction('LEAVE')"
            >
              {{ t('calendar.actions.leaveSlot') }}
            </DreamButton>
            <DreamButton
              v-if="selectedCell.color === 'RED_LEAVE'"
              variant="secondary"
              :disabled="actionSubmitting"
              @click="handleOverrideAction('CANCEL_LEAVE')"
            >
              {{ t('calendar.actions.cancelLeave') }}
            </DreamButton>
            <DreamButton
              v-if="isStaff && !isFamilyTabMode && selectedCell.color === 'GREEN_OPEN'"
              variant="primary"
              :disabled="actionSubmitting"
              @click="enterQuickBookMode"
            >
              {{ t('calendar.actions.quickBook') }}
            </DreamButton>
            <DreamButton
              v-if="
                isStaff &&
                !isFamilyTabMode &&
                calendarStore.viewKind === 'TEACHER' &&
                selectedCell.color === 'GREEN_OPEN'
              "
              variant="secondary"
              :disabled="actionSubmitting"
              data-testid="calendar-open-quick-trial-btn"
              @click="openQuickTrialFromTeacherCalendar"
            >
              {{ t('quickTrial.openEntryBtn') }}
            </DreamButton>
          </div>
        </template>
        <div
          v-else-if="!isFamilyTabMode && calendarStore.viewKind === 'TEACHER' && !quickBookMode && selectedCell && isExpiredNoLessonSlot(selectedCell, calendarStore.serverNowTickMs)"
          data-testid="calendar-drawer-expired-notice"
          class="rounded-xl border border-slate-200 bg-slate-100 p-3 text-[13px] font-medium leading-relaxed text-slate-600"
        >
          {{
            selectedCell.color === 'RED_LEAVE'
              ? t('calendar.expired.leaveBody')
              : selectedCell.isLocked
                ? t('calendar.expired.lockedBody')
                : t('calendar.expired.body')
          }}
        </div>

        <M3bActionDrawerContent
          v-if="!quickBookMode && selectedCell.timeslotId"
          :timeslot-id="selectedCell.timeslotId"
          :consecutive-cells="selectedConsecutiveCells"
          :lesson-date="selectedCell.lessonDate"
          :slot-start-at="selectedCell.slotStartAt"
          :teacher-id="calendarStore.viewKind === 'TEACHER' ? calendarStore.targetId : null"
          :original-teacher-id="selectedCell.originalTeacherId ?? null"
          :student-profile-id="
            selectedCell.studentProfileId ||
            (calendarStore.viewKind === 'STUDENT' ? calendarStore.targetId : null)
          "
          :student-nickname="selectedCell.studentNickname || selectedCell.studentEnglishName || null"
          :is-group="Boolean(selectedCell.classId || calendarStore.viewKind === 'GROUP_CLASS')"
          :is-parent-only="isParentOnly || isFamilyTabMode"
          :is-teacher-only="isTeacherScheduleMode"
          :is-staff="isStaff && !isFamilyTabMode"
          :is-admin="isAdmin"
          :is-read-only="Boolean(selectedCell.isReadOnly)"
          :student-options="studentOptions"
          :leave-state="selectedCell.leaveState ?? 'NONE'"
          :ticket-id="selectedCell.ticketId ?? null"
          :monitor-profile-id="selectedCell.monitorProfileId ?? null"
          :monitor-wechat-qr-key="selectedCell.monitorWechatQrKey ?? null"
          :monitor-name="selectedCell.monitorDisplayName ?? null"
          :status="selectedCell.status ?? 'SCHEDULED'"
          :lesson-start-at="selectedCell.lessonStartAt ?? null"
          :server-now-ms="effectiveServerNowMs"
          :can-anomaly-refund="Boolean(selectedCell.canAnomalyRefund)"
          :attendance-mark="selectedCell.attendanceMark ?? null"
          :is-near-under-3h="Boolean(selectedCell.isNearUnder3h)"
          :is-cross-group-rescue="Boolean(isStaff && !isAdmin && !isFamilyTabMode && selectedCell.isNearUnder3h && (selectedCell.monitorProfileId ? selectedCell.monitorProfileId !== myMonitorProfileId : calendarStore.viewKind === 'TEACHER' && calendarStore.grid?.teacherMeta?.monitorProfileId !== myMonitorProfileId))"
          :my-monitor-profile-id="myMonitorProfileId"
          :can-grid-move="calendarStore.viewKind === 'TEACHER' || calendarStore.viewKind === 'GROUP_CLASS' || Boolean(selectedCell.originalTeacherId)"
          :color="selectedCell.color"
          @done="handleM3bDone"
          @error="(msg) => (modalError = msg)"
          @start-grid-move="handleStartGridMove"
        />

        <template v-else-if="quickBookMode">
          <QuickTrialStudentForm
            :is-admin="isAdmin"
            @created="handleQuickTrialCreated"
          />
          <DreamDrawerSelect
            v-model="quickBookStudentId"
            variant="field"
            :label="t('calendar.selectStudent')"
            :placeholder="t('calendar.selectStudent')"
            :title="t('calendar.selectStudent')"
            :options="quickBookStudentPicker.activeOptions.value"
            :selected-label-fallback="quickBookStudentPicker.selectedLabel.value"
            :search-hint="quickBookStudentPicker.searchHint.value"
            :search-loading="quickBookStudentPicker.searchLoading.value"
            :empty-text="quickBookStudentPicker.emptyText.value"
            :search-placeholder="t('orders.studentSearchPlaceholder')"
            searchable
            remote-search
            @search="quickBookStudentPicker.handleSearchChange"
            @change="(val) => quickBookStudentPicker.handleSelectStudent(val)"
          />
          <div
            v-if="quickBookStudentId && (quickBookContactLast4 || quickBookLastHolderName || quickBookIsCrossMonitorHolder)"
            data-testid="quick-book-student-meta"
            class="space-y-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] text-slate-700"
          >
            <p v-if="quickBookContactLast4" class="font-medium">
              {{ t('calendar.quickBook.contactPhoneLast4', { last4: quickBookContactLast4 }) }}
            </p>
            <p v-if="quickBookLastHolderName" class="font-medium">
              {{ t('calendar.quickBook.lastHolderMonitor', { name: quickBookLastHolderName }) }}
            </p>
            <p
              v-if="quickBookIsCrossMonitorHolder"
              data-testid="quick-book-cross-monitor-notice"
              class="font-semibold text-amber-800"
            >
              {{ t('calendar.quickBook.crossMonitorNotice') }}
            </p>
          </div>
          <StudentVerificationCard
            :visible="Boolean(quickBookStudentId)"
            :summary="quickBookStudentPicker.verificationSummary.value"
            :loading="quickBookStudentPicker.verificationLoading.value"
            :error="quickBookStudentPicker.verificationError.value"
          />
          <div
            v-if="quickBookStudentId && quickBookShouldConsumeExistingTs"
            data-testid="quick-book-consume-ts-notice"
            class="rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-[12px] font-semibold text-indigo-800"
          >
            {{ t('calendar.quickBook.consumeTsNotice', { count: quickBookAvailableTsCount }) }}
          </div>
          <div
            v-if="quickBookStudentId && quickBookHasCrossTierMismatch"
            data-testid="quick-book-cross-tier-warning"
            class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-medium text-amber-800"
          >
            {{
              t('calendar.quickBook.crossTierSoftWarning', {
                teacherTier: quickBookTeacherPriceTier ?? '-',
                studentTiers: quickBookCrossTierLabel,
              })
            }}
          </div>
          <DreamFormInput
            v-model="quickBookCount"
            type="number"
            :label="t('calendar.quickBookCountLabel')"
          />
          <div
            v-if="quickBookStudentId && !quickBookShouldConsumeExistingTs"
            data-testid="quick-book-payment-warning"
            class="space-y-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[12px] text-amber-900"
          >
            <div v-if="isResponsibleForCurrentTeacher" class="grid grid-cols-1 gap-1.5">
              <button
                type="button"
                data-testid="quick-book-mode-paid"
                :class="[
                  'rounded-lg border px-2.5 py-2 text-left text-[12px] font-bold transition',
                  quickBookActionMode === 'PAID'
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-900'
                    : 'border-slate-200 bg-white text-slate-700',
                ]"
                @click="quickBookActionMode = 'PAID'"
              >
                {{ t('calendar.preSchedule.quickBookTogglePaid') }}
              </button>
              <button
                type="button"
                data-testid="quick-book-mode-hold"
                :class="[
                  'rounded-lg border px-2.5 py-2 text-left text-[12px] font-bold transition',
                  quickBookActionMode === 'HOLD'
                    ? 'border-amber-500 bg-amber-100 text-amber-950'
                    : 'border-slate-200 bg-white text-slate-700',
                ]"
                @click="quickBookActionMode = 'HOLD'"
              >
                {{ t('calendar.preSchedule.quickBookToggleHold') }}
              </button>
            </div>
            <template v-if="quickBookActionMode === 'HOLD' && isResponsibleForCurrentTeacher">
              <p class="leading-relaxed font-medium">
                {{
                  t('calendar.preSchedule.quickBookHoldSummary', {
                    count: Number(quickBookCount) || 1,
                  })
                }}
              </p>
            </template>
            <template v-else>
              <div class="font-bold">{{ t('calendar.quickBook.paymentWarningTitle') }}</div>
              <p class="leading-relaxed">{{ t('calendar.quickBook.paymentWarningBody') }}</p>
              <label class="flex cursor-pointer items-start gap-2 pt-0.5 font-semibold">
                <input
                  v-model="quickBookPaymentConfirmed"
                  type="checkbox"
                  data-testid="quick-book-payment-confirm-checkbox"
                  class="mt-0.5 h-4 w-4 rounded border-amber-400 text-indigo-600 focus:ring-indigo-500"
                />
                <span>{{ t('calendar.quickBook.paymentConfirmCheckbox') }}</span>
              </label>
            </template>
          </div>
          <div class="flex gap-2">
            <DreamButton variant="secondary" @click="exitQuickBookMode">
              {{ t('common.cancel') }}
            </DreamButton>
            <DreamButton
              variant="primary"
              data-testid="quick-book-submit-btn"
              :disabled="
                actionSubmitting ||
                quickBookOffline ||
                (!quickBookShouldConsumeExistingTs &&
                  quickBookActionMode !== 'HOLD' &&
                  !quickBookPaymentConfirmed)
              "
              @click="handleQuickBookSubmit"
            >
              {{
                quickBookShouldConsumeExistingTs
                  ? t('calendar.quickBook.submitConsumeTs')
                  : quickBookActionMode === 'HOLD' && isResponsibleForCurrentTeacher
                    ? t('calendar.preSchedule.quickBookHoldSubmitBtn')
                    : t('common.confirm')
              }}
            </DreamButton>
          </div>
        </template>
      </div>
    </DreamBottomSheet>

    <!-- Step 2 Shared Context Sheet -->
    <AvailabilityContextSheet
      v-model:visible="contextSheetVisible"
      :role="contextSheetRole"
      :students="activeContextStudents"
      :classes="contextClasses"
      :selected-kind="selectedContextKind"
      :selected-id="selectedContextId"
      :search-loading="contextSearchLoading"
      @select-student="handleSelectStep2Student"
      @select-class="handleSelectStep2Class"
      @clear-context="handleClearStep2Context"
      @create-trial-student="openQuickTrialFromContextSheet"
      @search-query="handleContextSearchQuery"
    />

    <!-- Step 2 Shared Rules Sheet -->
    <AvailabilityRulesSheet v-model:visible="rulesSheetVisible" />

    <!-- Step 2 Ad-hoc Duration Sheet -->
    <Step2TempDurationSheet
      v-model:visible="tempSheetVisible"
      :lesson-date="tempSelectedSlot?.lessonDate ?? ''"
      :slot-start-at="tempSelectedSlot?.slotStartAt ?? ''"
      :teacher-name="step2TeacherName"
      :teacher-price-tier="step2TeacherPriceTier"
      :student="selectedContextStudent"
      :options="tempDurationOptions"
      :submitting="tempSubmitting"
      :error-message="tempSheetError"
      :is-parent-role="step2Role === 'parent'"
      @confirm-count="handleConfirmTempDuration"
      @open-quick-trial="openQuickTrialFromStep2Temp"
    />

    <!-- Shared 3-in-1 Quick Trial Booking Sheet -->
    <QuickTrialBookSheet
      v-model:visible="quickTrialSheetVisible"
      :entry-source="quickTrialEntrySource"
      :teacher-id="calendarStore.targetId"
      :teacher-display-name="step2TeacherName || ''"
      :effective-price-tier-points="
        (quickTrialLessonDate &&
          calendarStore.grid?.dateEffectivePriceMap?.[quickTrialLessonDate]) ||
        step2TeacherPriceTier ||
        null
      "
      :lesson-date="quickTrialLessonDate"
      :slot-start-at="quickTrialSlotStartAt"
      :max-consecutive-open-slots="quickTrialMaxOpenSlots"
      :can-pre-schedule-hold="isResponsibleForCurrentTeacher"
      :is-cross-group-blocked="false"
      :preselected-student="quickTrialPreselectedStudent"
      :initial-student-mode="quickTrialInitialStudentMode"
      @success="handleQuickTrialSuccess"
    />

    <!-- Batch submitted with student conflict warnings (informational, non-blocking) -->
    <DreamModal
      v-model:visible="batchConflictVisible"
      :title="t('calendar.step2.batchConflictTitle')"
    >
      <p class="text-[14px] leading-relaxed text-slate-700">
        {{
          t('calendar.step2.batchConflictBody', {
            oneOnOne: batchConflictSummary?.oneOnOne ?? 0,
            hold: batchConflictSummary?.hold ?? 0,
          })
        }}
      </p>
      <template #footer>
        <DreamButton variant="primary" @click="batchConflictVisible = false">
          {{ t('calendar.step2.batchConflictConfirm') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Grid Same-Teacher Move Confirmation Modal -->
    <DreamModal
      :visible="Boolean(pendingGridMoveTarget)"
      :title="t('calendar.gridMoveConfirmTitle')"
      @update:visible="(v) => { if (!v) pendingGridMoveTarget = null; }"
    >
      <p class="text-[13px] leading-relaxed text-slate-700">
        {{
          t('calendar.gridMoveConfirmDesc', {
            date: pendingGridMoveTarget?.lessonDate ?? '',
            slot: pendingGridMoveTarget?.slotStartAt ?? '',
          })
        }}
      </p>
      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="pendingGridMoveTarget = null">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-1"
            :loading="gridMoveSubmitting"
            @click="confirmGridMoveTarget()"
          >
            {{ t('common.confirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- Inline Teacher ClassIn QR Preview Modal -->
    <DreamModal
      v-model:visible="cellClassinQrVisible"
      :title="t('calendar.viewClassinQr')"
    >
      <div v-if="cellClassinQrLoading" class="py-6 text-center text-[13px] text-slate-500">
        {{ t('common.loading') }}
      </div>
      <div
        v-else-if="cellClassinQrError"
        class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-3 text-center text-[12px] font-medium text-rose-700"
      >
        {{ cellClassinQrError }}
      </div>
      <div v-else-if="cellClassinQrUrl" class="flex justify-center py-2">
        <img
          :src="cellClassinQrUrl"
          :alt="t('calendar.viewClassinQr')"
          class="h-56 w-56 rounded-xl border border-slate-200 object-contain"
        />
      </div>
      <template #footer>
        <DreamButton variant="secondary" block @click="cellClassinQrVisible = false">
          {{ t('common.close') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Step 2 Pre-Submit Batch Confirmation Modal -->
    <DreamModal
      v-model:visible="batchConfirmVisible"
      :title="t('calendar.step2.batchConfirmTitle')"
    >
      <div class="space-y-3 text-[13px] text-slate-700">
        <div class="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-slate-500">{{ t('calendar.step2.batchConfirmModeLabel') }}</span>
            <span class="font-semibold text-slate-900">{{ batchConfirmModeLabel }}</span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-slate-500">{{ t('calendar.step2.batchConfirmTeacherLabel') }}</span>
            <span class="font-semibold text-slate-900">{{ step2TeacherName }}</span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-slate-500">{{ t('calendar.step2.batchConfirmTargetLabel') }}</span>
            <span class="font-semibold text-slate-900">{{ batchConfirmTargetLabel }}</span>
          </div>
          <div class="flex items-center justify-between gap-2 border-t border-slate-200 pt-1.5">
            <span class="text-slate-500">{{ t('calendar.step2.batchConfirmCountLabel') }}</span>
            <span class="font-bold text-indigo-700">
              {{ t('calendar.step2.batchConfirmCountValue', { count: pendingBatchConfirmSlots.length }) }}
            </span>
          </div>
          <p
            v-if="step2SkippedSummaryText"
            data-testid="batch-confirm-skipped-summary"
            class="pt-0.5 text-[11px] font-medium text-slate-600"
          >
            {{ step2SkippedSummaryText }}
          </p>
        </div>

        <div>
          <p class="mb-1.5 text-[12px] font-semibold text-slate-600">
            {{ t('calendar.step2.batchConfirmSlotsLabel') }}
          </p>
          <ul
            data-testid="batch-confirm-slots-list"
            class="max-h-52 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2"
          >
            <li
              v-for="item in pendingBatchConfirmSlots"
              :key="item.key"
              class="rounded-lg bg-slate-50 px-2.5 py-1.5 font-mono text-[12px] font-medium text-slate-800"
            >
              {{ item.label }}
            </li>
          </ul>
        </div>

        <div
          v-if="step2HasHoldReplacement"
          data-testid="batch-confirm-hold-warning"
          class="rounded-xl border border-orange-300 bg-orange-50 px-3 py-2 text-[12px] font-medium leading-relaxed text-orange-900"
        >
          {{ t('calendar.step2.batchConfirmHoldWarning') }}
        </div>

        <div
          v-if="pendingBatchNearStartSlots.length > 0"
          data-testid="batch-confirm-near-start-warning"
          class="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] font-medium leading-relaxed text-amber-900"
        >
          <p class="font-semibold">
            {{
              t('calendar.step2.batchConfirmNearStartWarning', {
                count: pendingBatchNearStartSlots.length,
              })
            }}
          </p>
          <ul class="mt-1 space-y-0.5 font-mono text-[11px]">
            <li v-for="item in pendingBatchNearStartSlots" :key="item.key">
              {{ item.label }}
            </li>
          </ul>
        </div>
      </div>
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <DreamButton
            variant="secondary"
            :disabled="draftSubmitting"
            @click="batchConfirmVisible = false"
          >
            {{ t('calendar.step2.batchConfirmCancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            :loading="draftSubmitting"
            data-testid="batch-confirm-submit-btn"
            @click="handleSubmitDraftBatch()"
          >
            {{ t('calendar.step2.batchConfirmSubmit') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- 1v1 Manual Pre-Schedule Confirm Modal -->
    <DreamModal
      v-model:visible="preScheduleConfirmVisible"
      :title="t('calendar.preSchedule.confirmModalTitle')"
      :error-message="preScheduleModalError"
    >
      <div class="space-y-3 text-[12px] text-slate-700">
        <label
          v-if="step2StudentAvailableCredits > 0 && step2StudentAvailableCredits < preSchedulePendingSlots.length"
          class="flex items-start gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-2.5 font-semibold text-indigo-900"
        >
          <input
            v-model="preScheduleUseExistingCredits"
            type="checkbox"
            data-testid="pre-schedule-hybrid-toggle"
            class="mt-0.5 h-4 w-4 rounded border-indigo-400 text-indigo-600 focus:ring-indigo-500"
          />
          <span>
            {{
              t('calendar.preSchedule.confirmHybridToggle', {
                k: step2StudentAvailableCredits,
              })
            }}
          </span>
        </label>
        <p
          v-if="step2StudentAvailableCredits > 0 && !preScheduleUseExistingCredits"
          class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 font-medium text-amber-900"
        >
          {{
            t('calendar.preSchedule.confirmHybridOffHint', {
              m: preSchedulePendingSlots.length,
            })
          }}
        </p>

        <div class="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-slate-500">
              {{ t('calendar.preSchedule.confirmScheduledCountLabel') }}
            </span>
            <span class="font-bold text-emerald-700">
              {{ preScheduleHybridSplit.scheduledCount }}
            </span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-slate-500">
              {{ t('calendar.preSchedule.confirmHeldCountLabel') }}
            </span>
            <span class="font-bold text-amber-800">
              {{ preScheduleHybridSplit.heldCount }}
            </span>
          </div>
          <div class="flex items-center justify-between gap-2 border-t border-slate-200 pt-1.5">
            <span class="text-slate-500">
              {{ t('calendar.preSchedule.confirmPricingLabel') }}
            </span>
            <span class="font-bold text-slate-900">
              {{
                t('calendar.preSchedule.confirmPricingDetail', {
                  unit: preScheduleUnitPoints + (preScheduleHasExtraPrepFee ? 10 : 0),
                  count: preScheduleHybridSplit.heldCount,
                  expected: preScheduleExpectedPoints,
                })
              }}
            </span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-slate-500">
              {{ t('calendar.preSchedule.confirmDeadlineLabel') }}
            </span>
            <span class="font-bold text-rose-700">
              {{ preScheduleDeadlineLabel }}
            </span>
          </div>
        </div>

        <p
          v-if="preScheduleOtherTiersRef.length > 0"
          class="rounded-lg bg-slate-100 px-3 py-1.5 text-[11px] font-medium text-slate-600"
        >
          {{
            t('calendar.preSchedule.otherTiersReference', {
              summary: preScheduleOtherTiersRef
                .map((item) => `${formatPriceTierIconOnly(item.priceTierPoints)}×${item.count}`)
                .join(' / '),
            })
          }}
        </p>

        <label class="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 font-semibold text-slate-800">
          <input
            v-model="preScheduleHasExtraPrepFee"
            type="checkbox"
            data-testid="pre-schedule-prep-fee-checkbox"
            class="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
          />
          <span>{{ t('calendar.preSchedule.confirmPrepFeeLabel') }}</span>
        </label>

        <DreamFormInput
          v-model="preScheduleReceivedPoints"
          type="number"
          inputmode="numeric"
          :label="t('calendar.preSchedule.confirmReceivedLabel')"
          :hint="
            preScheduleKindForModal === 'FIXED'
              ? t('calendar.preSchedule.confirmDeadlineFixedNote')
              : t('calendar.preSchedule.confirmDeadlineTempNote')
          "
          :error="preScheduleFieldErrors.receivedPoints"
        />

        <DreamFormInput
          v-if="preScheduleIsPriceMismatch"
          v-model="preScheduleForceReason"
          :label="t('calendar.preSchedule.confirmForceReasonLabel')"
          :placeholder="t('calendar.preSchedule.confirmForceReasonPlaceholder')"
          :error="preScheduleFieldErrors.forceReason"
        />

        <div
          v-if="preScheduleDuplicateWarning"
          data-testid="pre-schedule-duplicate-warning"
          class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-semibold text-rose-800"
        >
          {{ t('calendar.preSchedule.confirmDuplicateBody') }}
        </div>
      </div>
      <template #footer>
        <div class="flex w-full gap-2">
          <DreamButton
            variant="secondary"
            class="flex-1"
            :disabled="preScheduleSubmitting"
            @click="preScheduleConfirmVisible = false"
          >
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            v-if="preScheduleDuplicateWarning"
            variant="danger"
            class="flex-[1.5]"
            :loading="preScheduleSubmitting"
            :disabled="quickBookOffline || preSchedulePureCancel24hBlockedCount > 0"
            data-testid="pre-schedule-duplicate-retry-btn"
            @click="handleSubmitPreScheduleConfirm(true)"
          >
            {{ t('calendar.preSchedule.confirmDuplicateRetryBtn') }}
          </DreamButton>
          <DreamButton
            v-else
            variant="primary"
            class="flex-[1.5]"
            :loading="preScheduleSubmitting"
            :disabled="quickBookOffline || preSchedulePureCancel24hBlockedCount > 0"
            data-testid="pre-schedule-confirm-submit-btn"
            @click="handleSubmitPreScheduleConfirm(false)"
          >
            {{ t('calendar.preSchedule.confirmSubmitBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- 30s In-Place Undo Confirmation Modal -->
    <DreamModal
      :visible="recentUndoModalVisible"
      :title="t('calendar.step2.recentUndoModalTitle')"
      :error-message="recentUndoModalError"
      @update:visible="(v) => { if (!v) handleCancelRecentUndoModal(); }"
    >
      <div v-if="recentUndoPendingBanner" data-testid="recent-undo-confirm-modal" class="space-y-3 text-[13px] text-slate-700">
        <p class="leading-relaxed">
          {{ t('calendar.step2.recentUndoModalDesc', { count: recentUndoPendingBanner.scheduledCount }) }}
        </p>

        <ul
          v-if="recentUndoPendingBanner.slots.length > 0"
          class="max-h-44 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2"
        >
          <li
            v-for="slot in recentUndoPendingBanner.slots"
            :key="`${slot.lessonDate}|${slot.slotStartAt}`"
            class="rounded-lg bg-slate-50 px-2.5 py-1.5 font-mono text-[12px] font-medium text-slate-800"
          >
            {{ formatUndoSlotLabel(slot) }}
          </li>
        </ul>

        <div
          v-if="recentUndoHasUnder3h"
          data-testid="recent-undo-under3h-warning"
          class="rounded-xl border border-orange-300 bg-orange-50 px-3 py-2 text-[12px] font-medium leading-relaxed text-orange-900"
        >
          {{ t('calendar.step2.fixedUndoUnder3hWarning') }}
        </div>
      </div>
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <DreamButton
            variant="secondary"
            :disabled="recentUndoSubmitting"
            @click="handleCancelRecentUndoModal"
          >
            {{ t('calendar.step2.recentUndoCancelBtn') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            :loading="recentUndoSubmitting"
            data-testid="recent-undo-confirm-submit-btn"
            @click="handleConfirmRecentUndo"
          >
            {{ t('calendar.step2.recentUndoConfirmBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- 24h Fixed Batch Undo Confirmation Modal -->
    <DreamModal
      v-model:visible="fixedUndoModalVisible"
      :title="t('calendar.step2.fixedUndoModalTitle')"
      :error-message="fixedUndoModalError"
    >
      <div v-if="fixedUndoPendingBatch" data-testid="fixed-undo-confirm-modal" class="space-y-3 text-[13px] text-slate-700">
        <div class="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-slate-500">{{ t('calendar.step2.fixedUndoStudentLabel') }}</span>
            <span class="font-semibold text-slate-900">{{ fixedUndoPendingBatch.studentNickname || '-' }}</span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-slate-500">{{ t('calendar.step2.fixedUndoTeacherLabel') }}</span>
            <span class="font-semibold text-slate-900">{{ fixedUndoPendingBatch.teacherDisplayName || '-' }}</span>
          </div>
          <div class="flex items-center justify-between gap-2 border-t border-slate-200 pt-1.5">
            <span class="text-slate-500">{{ t('calendar.step2.fixedUndoCountLabel') }}</span>
            <span class="font-bold text-amber-800">
              {{ t('calendar.step2.fixedUndoCountValue', { count: fixedUndoPendingBatch.undoableCount }) }}
            </span>
          </div>
        </div>

        <p
          v-if="fixedUndoPendingBatch.skippedCount > 0"
          class="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] text-slate-600"
        >
          {{ t('calendar.step2.fixedUndoSkippedNotice', { count: fixedUndoPendingBatch.skippedCount }) }}
        </p>

        <div v-if="fixedUndoPendingBatch.undoableSlots.length > 0">
          <p class="mb-1.5 text-[12px] font-semibold text-slate-600">
            {{ t('calendar.step2.fixedUndoSlotsLabel') }}
          </p>
          <ul
            data-testid="fixed-undo-slots-list"
            class="max-h-52 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2"
          >
            <li
              v-for="slot in fixedUndoPendingBatch.undoableSlots"
              :key="slot.timeslotId"
              class="rounded-lg bg-slate-50 px-2.5 py-1.5 font-mono text-[12px] font-medium text-slate-800"
            >
              {{ formatUndoSlotLabel(slot) }}
            </li>
          </ul>
        </div>

        <div
          v-if="fixedUndoPendingBatch.hasUnder3h"
          data-testid="fixed-undo-under3h-warning"
          class="rounded-xl border border-orange-300 bg-orange-50 px-3 py-2 text-[12px] font-medium leading-relaxed text-orange-900"
        >
          {{ t('calendar.step2.fixedUndoUnder3hWarning') }}
        </div>

        <div
          v-if="fixedUndoPendingBatch.replacedRenewalOrderId"
          data-testid="fixed-undo-hold-warning"
          class="rounded-xl border border-orange-300 bg-orange-50 px-3 py-2 text-[12px] font-medium leading-relaxed text-orange-900"
        >
          {{ t('calendar.step2.fixedUndoHoldWarning') }}
        </div>
      </div>
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <DreamButton
            variant="secondary"
            :disabled="fixedUndoSubmitting"
            @click="fixedUndoModalVisible = false"
          >
            {{ t('calendar.step2.fixedUndoCancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            :loading="fixedUndoSubmitting"
            data-testid="fixed-undo-confirm-submit-btn"
            @click="handleConfirmFixedUndo"
          >
            {{ t('calendar.step2.fixedUndoConfirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- Cell Courseware Sample Images Preview Lightbox -->
    <DreamImagePreviewModal
      v-model:visible="coursewareImagePreview.visible"
      :images="coursewareImagePreview.images"
      :initial-index="coursewareImagePreview.initialIndex"
      :title="coursewareImagePreview.title"
      :subtitle="coursewareImagePreview.subtitle"
    />

    <!-- Parent Ad-hoc Booking Drawer (Student Week Grid & M1B Single-Teacher Penetration) -->
    <ParentTempBookingSheet
      v-model:visible="parentTempSheetVisible"
      :student-profile-id="isParentTeacherPickMode ? lockedPickStudentId : calendarStore.targetId"
      :student-name="
        isParentTeacherPickMode
          ? lockedPickStudentName
          : familyChildren.find((c) => c.id === calendarStore.targetId)?.nickname || ''
      "
      :lesson-date="parentTempTarget?.lessonDate ?? ''"
      :slot-start-at="parentTempTarget?.slotStartAt ?? ''"
      :day-cells="parentTempDayCells"
      :unscheduled-summary="calendarStore.grid?.unscheduledSummary ?? []"
      :locked-teacher-id="isParentTeacherPickMode ? calendarStore.targetId : null"
      :locked-teacher-name="
        isParentTeacherPickMode ? calendarStore.grid?.teacherMeta?.displayName ?? null : null
      "
      :locked-date-price-tier="parentTempLockedPriceTier"
      :locked-monitor-profile-id="
        isParentTeacherPickMode ? calendarStore.grid?.teacherMeta?.monitorProfileId ?? null : null
      "
      @booked="handleParentTempBooked"
    />

    <!-- M3A-4 Monitor Teachers Weekly Load Drawer -->
    <MonitorTeachersLoadSheet
      v-model:visible="teachersLoadSheetVisible"
      :week-start="calendarStore.grid?.weekStartDate ?? ''"
      :current-teacher-id="calendarStore.targetId"
      :items="teachersLoadItems"
      :loading="teachersLoadLoading"
      :error-message="teachersLoadError"
      @select="handleSelectTeacherFromLoad"
    />

    <!-- M3A-3 Group Class In-Place Single Makeup Drawer -->
    <GroupMakeupQuickSheet
      v-model:visible="groupMakeupSheetVisible"
      :class-id="calendarStore.grid?.groupMeta?.classId ?? calendarStore.targetId"
      :class-name="calendarStore.grid?.groupMeta?.className ?? ''"
      :lead-teacher-id="calendarStore.grid?.groupMeta?.leadTeacherId ?? null"
      :lead-teacher-name="calendarStore.grid?.groupMeta?.leadTeacherName ?? null"
      :unscheduled-count="calendarStore.grid?.groupMeta?.unscheduledCount ?? 0"
      :lesson-date="groupMakeupTarget?.lessonDate ?? ''"
      :slot-start-at="groupMakeupTarget?.slotStartAt ?? ''"
      :server-now-ms="calendarStore.serverNowTickMs"
      @done="handleGroupMakeupDone"
    />

    <!-- Expired Slot Read-Only Sheet -->
    <DreamBottomSheet
      v-model:visible="expiredSheetVisible"
      :title="expiredSheetTitle"
      :subtitle="expiredSheetSubtitle"
    >
      <div
        data-testid="calendar-expired-readonly-sheet"
        class="rounded-xl border border-slate-200 bg-slate-100 p-3 text-[13px] font-medium leading-relaxed text-slate-600"
      >
        {{ expiredSheetBody }}
      </div>
    </DreamBottomSheet>

    <PostStartConfirmModal
      v-model:visible="postStartVisible"
      :minutes-since-start="postStartMinutes"
      :loading="postStartLoading"
      :error-message="postStartError"
      @confirm="handlePostStartGridMoveConfirm"
      @cancel="handlePostStartGridMoveCancel"
    />

    <Under3hConfirmModal
      v-model:visible="under3hConfirmVisible"
      :slots="under3hConfirmSlots"
      @confirm="handleUnder3hConfirm"
      @cancel="handleUnder3hCancel"
    />
  </div>
</template>
