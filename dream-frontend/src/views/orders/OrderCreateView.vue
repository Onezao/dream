<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Toast } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import { usePageHeaderStore } from '../../stores/pageHeader';
import { usePriceTierStore } from '../../stores/priceTier';
import { useRenewalDraftStore } from '../../stores/renewalDraft';
import { useUnsavedChangesGuard } from '../../composables/useUnsavedChangesGuard';
import {
  DreamButton,
  DreamDrawerSelect,
  DreamEntityErrorState,
  DreamFormInput,
  DreamModal,
  type DreamEntityErrorKind,
  type DreamSelectOption,
} from '../../components/ui';
import StudentVerificationCard from '../../components/orders/StudentVerificationCard.vue';
import { parseApiFormError } from '../../utils/apiError';
import { createControlledStudentPicker } from '../../utils/controlledStudentPicker';
import { formatPriceTierWithPoints, sortPriceTiersAsc } from '../../utils/priceTierDisplay';
import {
  RENEWAL_WEEKS,
  countDraftSlots,
  draftSlotsToHoldSlots,
  formatRenewalRemaining,
  groupRenewalHoldsByWeek,
  type RenewalWeekIndex,
} from '../../utils/renewalSchedule';
import {
  createGroupOrder,
  createOneOnOneOrder,
  fetchOrderOperationalLimits,
  getOrderDetail,
  getStudentOrderVerificationSummary,
  searchOrderStudentCandidates,
  updateAutoRenewalOrder,
  type OrderDetailDto,
  type OrderKind,
} from '../../api/orders';
import {
  getPresignedUploadUrl,
  uploadFileToPresignedUrl,
  type AllowedFileContentType,
} from '../../api/file';
import { MAX_PROOF_FILES, prepareProofUploadFile } from '../../utils/proofUpload';
import {
  listAdminStudents,
  listMonitorStudents,
  type AdminStudentDto,
  type MonitorStudentDto,
} from '../../api/students';
import { listClasses, type GroupClassDto } from '../../api/classesCourseware';
import {
  getPublicTeachers,
  type PriceTierDto,
  type PublicTeacherCardDto,
} from '../../api/staff';

interface OrderTierRow {
  priceTierId: string;
  lessonCount: number;
}

const DEFAULT_TRIAL_ORDER_MAX_LESSONS = 50;

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const pageHeaderStore = usePageHeaderStore();
const renewalDraftStore = useRenewalDraftStore();

const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const rolePrefix = computed(() => (isAdmin.value ? 'admin' : 'monitor'));
const fallbackListPath = computed(() => `/${rolePrefix.value}/orders`);

const editingOrderId = computed(() => {
  const raw = route.params.id;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
});
const isEditMode = computed(() => Boolean(editingOrderId.value));

const isOffline = ref(typeof navigator !== 'undefined' ? !navigator.onLine : false);
function syncOnlineStatus(): void {
  isOffline.value = typeof navigator !== 'undefined' ? !navigator.onLine : false;
}

const loading = ref(false);
const saving = ref(false);
const errorKind = ref<DreamEntityErrorKind | null>(null);
const errorTitle = ref('');
const errorDescription = ref('');
const formError = ref('');
const fieldErrors = ref<Record<string, string>>({});

const trialOrderMaxLessons = ref<number>(DEFAULT_TRIAL_ORDER_MAX_LESSONS);
const students = ref<Array<MonitorStudentDto | AdminStudentDto>>([]);
const classesList = ref<GroupClassDto[]>([]);
const teachers = ref<PublicTeacherCardDto[]>([]);
const priceTiers = ref<PriceTierDto[]>([]);

// Create mode state
const createKind = ref<OrderKind>('ONE_ON_ONE');
const createForm = ref({
  studentProfileId: '',
  classId: '',
  intendedTeacherProfileId: '',
  items: [] as OrderTierRow[],
  lessonCount: 8,
  receivedPoints: 144,
  hasExtraPrepFee: false,
  forceSubmit: false,
  forceReason: '',
  businessRemark: '',
  proofKeys: [] as string[],
});
const defaultFirstTierId = ref('');

// Edit mode state
const editDetail = ref<OrderDetailDto | null>(null);
const editForm = reactive({
  lessonCount: 0,
  receivedPoints: 0,
  forceReason: '',
  hasExtraPrepFee: false,
});

const serializeForm = (): string => {
  if (isEditMode.value) {
    return JSON.stringify({
      lessonCount: Number(editForm.lessonCount),
      receivedPoints: Number(editForm.receivedPoints),
      forceReason: editForm.forceReason,
      hasExtraPrepFee: editForm.hasExtraPrepFee,
      draftUpdatedAt: matchingDraft.value?.updatedAt ?? null,
    });
  }
  return JSON.stringify({
    kind: createKind.value,
    form: createForm.value,
  });
};

const { showLeaveModal, resetBaseline, markClean, confirmLeave, cancelLeave } =
  useUnsavedChangesGuard(serializeForm);

const studentOptions = computed<DreamSelectOption[]>(() =>
  students.value
    .filter((s) => s.status !== 'ARCHIVED')
    .map((s) => ({
      value: s.id,
      label: s.nickname,
      description: s.status === 'UNBOUND' ? t('orders.trialTag') : undefined,
    }))
);

const classOptions = computed<DreamSelectOption[]>(() =>
  classesList.value
    .filter((c) => c.status === 'ACTIVE')
    .map((c) => ({
      value: c.id,
      label: c.name,
      description: `${c.feePointsPerLesson} ${t('orders.pointsUnit')}`,
    }))
);

const teacherOptions = computed<DreamSelectOption[]>(() => [
  { value: '', label: t('orders.selectTeacherPlaceholder') },
  ...teachers.value.map((tc) => ({
    value: tc.id,
    label: tc.displayName,
  })),
]);

const priceTierOptions = computed<DreamSelectOption[]>(() =>
  sortPriceTiersAsc(priceTiers.value.filter((pt) => pt.status === 'ACTIVE')).map((pt) => ({
    value: pt.id,
    label: formatPriceTierWithPoints(pt.points, locale.value, pt.icon),
  }))
);

const priceTierMap = computed(() => {
  const map = new Map<string, PriceTierDto>();
  for (const pt of priceTiers.value) {
    map.set(pt.id, pt);
  }
  return map;
});

const teacherMap = computed(() => {
  const map = new Map<string, PublicTeacherCardDto>();
  for (const tc of teachers.value) {
    map.set(tc.id, tc);
  }
  return map;
});

const studentPicker = createControlledStudentPicker({
  dynamicOptions: studentOptions,
  fetchCandidates: async (q: string) => {
    const res = await searchOrderStudentCandidates(q);
    return res.items.slice(0, 10).map((item) => ({
      value: item.id,
      label: item.nickname,
      description: item.status === 'UNBOUND' ? t('orders.trialTag') : undefined,
    }));
  },
  fetchVerification: getStudentOrderVerificationSummary,
  messages: {
    emptyDynamicGuide: t('orders.studentEmptyGuide'),
    minLengthHint: t('orders.studentSearchMinLength'),
    noMatchText: t('orders.studentSearchNoMatch'),
  },
});

const selectedStudent = computed(() =>
  students.value.find((s) => s.id === createForm.value.studentProfileId)
);

const isTrialStudent = computed(
  () =>
    studentPicker.verificationSummary.value?.status === 'UNBOUND' ||
    studentPicker.selectedOptionCache.value?.status === 'UNBOUND' ||
    selectedStudent.value?.status === 'UNBOUND'
);

const selectedGroupClass = computed(() =>
  classesList.value.find((c) => c.id === createForm.value.classId)
);

const totalCreateLessons = computed(() => {
  if (createKind.value === 'GROUP') {
    return Math.max(0, Number(createForm.value.lessonCount) || 0);
  }
  return createForm.value.items.reduce(
    (sum, row) => sum + Math.max(0, Number(row.lessonCount) || 0),
    0
  );
});

const expectedPointsPreview = computed(() => {
  if (createKind.value === 'GROUP') {
    const unit = selectedGroupClass.value?.feePointsPerLesson ?? 0;
    return unit * totalCreateLessons.value;
  }
  const base = createForm.value.items.reduce((sum, row) => {
    const tier = priceTierMap.value.get(row.priceTierId);
    return sum + (tier?.points ?? 0) * Math.max(0, Number(row.lessonCount) || 0);
  }, 0);
  const prep = createForm.value.hasExtraPrepFee ? totalCreateLessons.value * 10 : 0;
  return base + prep;
});

const leaveQuotaPreview = computed(() =>
  String(Math.floor(totalCreateLessons.value * 0.125))
);

const showNonMultipleOfFourWarning = computed(
  () => totalCreateLessons.value > 0 && totalCreateLessons.value % 4 !== 0
);

const pointsDiff = computed(
  () => Number(createForm.value.receivedPoints || 0) - expectedPointsPreview.value
);

// Edit mode computed helpers
const editOrder = computed(() => editDetail.value?.order ?? null);
const isEditGroup = computed(() => editOrder.value?.orderKind === 'GROUP');
const isEditPreScheduled = computed(() => editOrder.value?.source === 'PRE_SCHEDULED');
const editPermissions = computed(() => ({
  canEditBilling: editDetail.value?.permissions?.canEditBilling ?? false,
  canEditSchedule: editDetail.value?.permissions?.canEditSchedule ?? false,
  canChangeTeacher: editDetail.value?.permissions?.canChangeTeacher ?? false,
}));

const matchingDraft = computed(() => {
  if (!editingOrderId.value || renewalDraftStore.draft?.orderId !== editingOrderId.value) {
    return null;
  }
  return renewalDraftStore.draft;
});

const hasDraft = computed(() => Boolean(matchingDraft.value));

const holdGroups = computed(() =>
  groupRenewalHoldsByWeek(editDetail.value?.renewalHolds ?? [])
);

function weekdayLabel(weekday: number): string {
  const map: Record<number, string> = {
    1: 'Mon',
    2: 'Tue',
    3: 'Wed',
    4: 'Thu',
    5: 'Fri',
    6: 'Sat',
    7: 'Sun',
  };
  return map[weekday] ?? '';
}

function slotTimeLabel(startSlot: number): string {
  const totalMinutes = startSlot * 30;
  const hours = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const minutes = String(totalMinutes % 60).padStart(2, '0');
  return `${hours}:${minutes}`;
}

const draftGroups = computed(() => {
  const grouped: Record<RenewalWeekIndex, Array<{ weekday: number; startSlot: number }>> = {
    1: [],
    2: [],
    3: [],
    4: [],
  };
  const draft = matchingDraft.value;
  if (!draft) return grouped;
  for (const slot of draft.slots) {
    if (slot.weekIndex >= 1 && slot.weekIndex <= 4) {
      grouped[slot.weekIndex as RenewalWeekIndex].push({
        weekday: slot.weekday,
        startSlot: slot.startSlot,
      });
    }
  }
  return grouped;
});

function weekLabels(week: RenewalWeekIndex): string[] {
  if (hasDraft.value) {
    return draftGroups.value[week].map(
      (slot) => `${weekdayLabel(slot.weekday)} ${slotTimeLabel(slot.startSlot)}`
    );
  }
  return holdGroups.value[week].map(
    (item) => `${weekdayLabel(item.weekday)} ${item.slotStartAt}`
  );
}

const editSelectedCount = computed(() => {
  if (matchingDraft.value) {
    return countDraftSlots(matchingDraft.value.slots);
  }
  return RENEWAL_WEEKS.reduce((sum, week) => sum + holdGroups.value[week].length, 0);
});

const editExpectedPoints = computed<number | null>(() => {
  if (isEditGroup.value || !editOrder.value) return null;
  const draftTeacherId = matchingDraft.value?.teacherProfileId;
  const teacherChanged = Boolean(
    draftTeacherId && draftTeacherId !== editOrder.value.intendedTeacherProfileId
  );
  let unitPoints: number | null = null;
  const currentExpected = editOrder.value.expectedPoints;
  if (teacherChanged) {
    unitPoints = draftTeacherId
      ? teacherMap.value.get(draftTeacherId)?.priceTierPoints ?? null
      : null;
  } else if (
    currentExpected !== null &&
    currentExpected !== undefined &&
    editOrder.value.totalLessons > 0
  ) {
    unitPoints =
      isEditPreScheduled.value && editOrder.value.hasExtraPrepFee
        ? Math.max(0, currentExpected - 10) / editOrder.value.totalLessons
        : currentExpected / editOrder.value.totalLessons;
  } else if (editOrder.value.intendedTeacherProfileId) {
    unitPoints =
      teacherMap.value.get(editOrder.value.intendedTeacherProfileId)?.priceTierPoints ?? null;
  }
  const lessonCount = Number(editForm.lessonCount);
  if (unitPoints === null || !Number.isFinite(unitPoints) || unitPoints <= 0 || !(lessonCount > 0)) {
    return null;
  }
  const prepFee = isEditPreScheduled.value && editForm.hasExtraPrepFee ? 10 : 0;
  return Math.round(unitPoints * lessonCount) + prepFee;
});

const editIsMismatch = computed(
  () =>
    editExpectedPoints.value !== null &&
    Number(editForm.receivedPoints) !== editExpectedPoints.value
);

const editIsTeacherChanged = computed(() => {
  if (!matchingDraft.value?.teacherProfileId) return false;
  return matchingDraft.value.teacherProfileId !== editOrder.value?.intendedTeacherProfileId;
});

const editShowForceReason = computed(
  () => !isEditGroup.value && (editIsMismatch.value || editIsTeacherChanged.value)
);

const editCurrentTeacherName = computed(() => {
  const teacherId = editOrder.value?.intendedTeacherProfileId;
  if (!teacherId) return t('orders.renewalNoTeacher');
  return teacherMap.value.get(teacherId)?.displayName ?? teacherId;
});

const editCurrentClassName = computed(() => {
  const classId = editOrder.value?.classId;
  if (!classId) return '';
  return classesList.value.find((c) => c.id === classId)?.name ?? classId;
});

const editLeaveQuotaPreview = computed(() =>
  String(Math.floor(Math.max(0, Number(editForm.lessonCount) || 0) * 0.125))
);

watch([expectedPointsPreview, isTrialStudent], ([nextExpected, trial]) => {
  if (!isEditMode.value && createKind.value === 'ONE_ON_ONE' && trial && !createForm.value.forceSubmit) {
    createForm.value.receivedPoints = nextExpected;
  }
});

watch(isTrialStudent, (trial) => {
  if (
    !isEditMode.value &&
    createKind.value === 'ONE_ON_ONE' &&
    trial &&
    totalCreateLessons.value > trialOrderMaxLessons.value &&
    createForm.value.items[0]
  ) {
    createForm.value.items[0].lessonCount = trialOrderMaxLessons.value;
  }
});

watch(
  () => createForm.value.intendedTeacherProfileId,
  (teacherId) => {
    if (isEditMode.value || !teacherId) return;
    const teacher = teachers.value.find((item) => item.id === teacherId);
    const tierId = teacher?.currentPriceTierId;
    if (!tierId) return;
    const firstRow = createForm.value.items[0];
    if (!firstRow) return;
    if (!firstRow.priceTierId || firstRow.priceTierId === defaultFirstTierId.value) {
      firstRow.priceTierId = tierId;
    }
  }
);

watch(createKind, (kind) => {
  if (!isEditMode.value && kind === 'GROUP') {
    createForm.value.forceSubmit = false;
    createForm.value.forceReason = '';
  }
});

function addTierRow(): void {
  const defaultTier = priceTiers.value.find((pt) => pt.status === 'ACTIVE');
  createForm.value.items.push({ priceTierId: defaultTier?.id ?? '', lessonCount: 4 });
}

function removeTierRow(idx: number): void {
  if (createForm.value.items.length <= 1) return;
  createForm.value.items.splice(idx, 1);
}

// Proof upload
const proofFileInputRef = ref<HTMLInputElement | null>(null);
const proofUploading = ref(false);
const proofUploadProgress = ref(0);

function triggerProofFileSelect(): void {
  proofFileInputRef.value?.click();
}

async function handleProofFileSelected(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (createForm.value.proofKeys.length >= MAX_PROOF_FILES) {
    formError.value = t('m5.proofMaxFiveError');
    return;
  }
  proofUploading.value = true;
  proofUploadProgress.value = 0;
  formError.value = '';
  try {
    const preparedFile = await prepareProofUploadFile(file);
    const contentType = preparedFile.type as AllowedFileContentType;
    const presigned = await getPresignedUploadUrl({
      bizType: 'order_payment_proof',
      contentType,
      fileSizeBytes: preparedFile.size,
      fileName: preparedFile.name,
    });
    await uploadFileToPresignedUrl(presigned.uploadUrl, preparedFile, contentType, (pct) => {
      proofUploadProgress.value = pct;
    });
    createForm.value.proofKeys.push(presigned.key);
  } catch (err) {
    formError.value = parseApiFormError(err).summary;
  } finally {
    proofUploading.value = false;
  }
}

function removeProofKey(index: number): void {
  createForm.value.proofKeys.splice(index, 1);
}

function syncPageHeader(): void {
  pageHeaderStore.setOverride({
    title: isEditMode.value ? t('orders.editOrderTitle') : t('orders.createSheetTitle'),
  });
}

function goBackToList(): void {
  markClean();
  void router.replace(fallbackListPath.value);
}

function handleCancel(): void {
  if (typeof window !== 'undefined' && window.history.state?.back) {
    router.back();
  } else {
    void router.replace(fallbackListPath.value);
  }
}

function openRescheduleBoard(): void {
  if (!editingOrderId.value) return;
  markClean();
  void router.push({
    path: '/scheduling/availability',
    query: { renewalOrderId: editingOrderId.value },
  });
}

async function loadReferenceData(): Promise<void> {
  const priceTierStore = usePriceTierStore();
  const [stuList, clsList, tcList, tierList, limits] = await Promise.all([
    (isAdmin.value ? listAdminStudents() : listMonitorStudents()).catch(() => []),
    listClasses().catch(() => []),
    getPublicTeachers().catch(() => []),
    priceTierStore.ensureLoaded().catch(() => []),
    fetchOrderOperationalLimits().catch(() => null),
  ]);
  students.value = stuList;
  classesList.value = clsList;
  teachers.value = tcList;
  priceTiers.value = tierList;
  const parsed = Number(limits?.trialOrderMaxLessons);
  trialOrderMaxLessons.value =
    Number.isInteger(parsed) && parsed >= 1 ? parsed : DEFAULT_TRIAL_ORDER_MAX_LESSONS;
}

async function initCreateMode(): Promise<void> {
  loading.value = true;
  errorKind.value = null;
  errorTitle.value = '';
  errorDescription.value = '';
  formError.value = '';
  fieldErrors.value = {};
  studentPicker.reset();
  try {
    await loadReferenceData();
    const queryKind = route.query.kind === 'GROUP' ? 'GROUP' : 'ONE_ON_ONE';
    const queryClassId = typeof route.query.classId === 'string' ? route.query.classId.trim() : '';
    const queryStudentId =
      typeof route.query.studentProfileId === 'string'
        ? route.query.studentProfileId.trim()
        : '';

    createKind.value = queryKind;
    const defaultTier = sortPriceTiersAsc(priceTiers.value.filter((pt) => pt.status === 'ACTIVE'))[0];
    defaultFirstTierId.value = defaultTier?.id ?? '';
    const defaultExpected = defaultTier ? defaultTier.points * 8 : 144;
    const initialStudentId =
      queryStudentId ||
      (studentOptions.value[0]?.value ? String(studentOptions.value[0].value) : '');
    const initialClassId =
      queryClassId || (classOptions.value[0]?.value ? String(classOptions.value[0].value) : '');

    createForm.value = {
      studentProfileId: initialStudentId,
      classId: initialClassId,
      intendedTeacherProfileId: '',
      items: [{ priceTierId: defaultTier?.id ?? '', lessonCount: 8 }],
      lessonCount: 8,
      receivedPoints: defaultExpected,
      hasExtraPrepFee: false,
      forceSubmit: false,
      forceReason: '',
      businessRemark: '',
      proofKeys: [],
    };
    resetBaseline();
    if (queryKind === 'ONE_ON_ONE' && initialStudentId) {
      void studentPicker.handleSelectStudent(initialStudentId);
    }
  } finally {
    loading.value = false;
  }
}

async function initEditMode(orderId: string): Promise<void> {
  loading.value = true;
  errorKind.value = null;
  errorTitle.value = '';
  errorDescription.value = '';
  formError.value = '';
  fieldErrors.value = {};
  editDetail.value = null;
  try {
    const [detail, teacherList, classList, limits] = await Promise.all([
      getOrderDetail(orderId),
      getPublicTeachers().catch(() => [] as PublicTeacherCardDto[]),
      listClasses().catch(() => [] as GroupClassDto[]),
      fetchOrderOperationalLimits().catch(() => null),
    ]);
    teachers.value = teacherList;
    classesList.value = classList;
    const parsedLimit = Number(limits?.trialOrderMaxLessons);
    trialOrderMaxLessons.value =
      Number.isInteger(parsedLimit) && parsedLimit >= 1
        ? parsedLimit
        : DEFAULT_TRIAL_ORDER_MAX_LESSONS;

    const editable =
      detail.order.status === 'PENDING_CONFIRM' &&
      (detail.order.source === 'AUTO_RENEWAL' || detail.order.source === 'PRE_SCHEDULED');
    if (!editable) {
      errorKind.value = 'error';
      errorTitle.value = t('orders.editNotEditableTitle');
      errorDescription.value = t('orders.editNotEditableDesc');
      resetBaseline();
      return;
    }

    editDetail.value = detail;
    editForm.lessonCount = detail.order.totalLessons;
    editForm.receivedPoints = detail.order.receivedPoints;
    editForm.forceReason = detail.order.forceSubmitReason ?? '';
    editForm.hasExtraPrepFee = Boolean(detail.order.hasExtraPrepFee);
    resetBaseline();
  } catch (err) {
    const status = (err as { response?: { status?: number } })?.response?.status;
    if (status === 403) {
      errorKind.value = 'forbidden';
    } else if (status === 404) {
      errorKind.value = 'not_found';
    } else {
      errorKind.value = 'error';
      errorDescription.value = parseApiFormError(err).summary;
    }
    resetBaseline();
  } finally {
    loading.value = false;
  }
}

async function initPage(): Promise<void> {
  syncPageHeader();
  if (editingOrderId.value) {
    await initEditMode(editingOrderId.value);
  } else {
    await initCreateMode();
  }
}

function validateCreateLocally(): boolean {
  const errors: Record<string, string> = {};
  if (createKind.value === 'GROUP') {
    if (!createForm.value.classId) {
      errors.classId = t('orders.selectClassPlaceholder');
    }
    if (!(Number(createForm.value.lessonCount) > 0)) {
      errors.lessonCount = t('orders.lessonCountLabel');
    }
  } else {
    if (!createForm.value.studentProfileId) {
      errors.studentProfileId = t('orders.selectStudentPlaceholder');
    }
    const invalidRow = createForm.value.items.some(
      (row) => !row.priceTierId || !(Number(row.lessonCount) > 0)
    );
    if (createForm.value.items.length === 0 || invalidRow) {
      errors.items = t('orders.selectTierPlaceholder');
    }
    if (createForm.value.forceSubmit && !createForm.value.forceReason.trim()) {
      errors.forceReason = t('orders.forceReasonPlaceholder');
    }
  }
  if (Number(createForm.value.receivedPoints) < 0 || Number.isNaN(Number(createForm.value.receivedPoints))) {
    errors.receivedPoints = t('orders.receivedPointsLabel');
  }
  fieldErrors.value = errors;
  return Object.keys(errors).length === 0;
}

async function submitCreate(): Promise<void> {
  if (!validateCreateLocally()) return;
  saving.value = true;
  formError.value = '';
  fieldErrors.value = {};
  try {
    const proofKeys =
      createForm.value.proofKeys.length > 0 ? createForm.value.proofKeys : undefined;
    const created =
      createKind.value === 'GROUP'
        ? await createGroupOrder({
            classId: createForm.value.classId,
            lessonCount: Number(createForm.value.lessonCount),
            receivedPoints: Number(createForm.value.receivedPoints),
            businessRemark: createForm.value.businessRemark.trim() || undefined,
            proofKeys,
          })
        : await createOneOnOneOrder({
            studentProfileId: createForm.value.studentProfileId,
            intendedTeacherProfileId: createForm.value.intendedTeacherProfileId || undefined,
            hasExtraPrepFee: createForm.value.hasExtraPrepFee,
            items: createForm.value.items.map((row) => ({
              priceTierId: row.priceTierId,
              lessonCount: Number(row.lessonCount),
            })),
            receivedPoints: Number(createForm.value.receivedPoints),
            forceSubmit: createForm.value.forceSubmit,
            forceReason: createForm.value.forceSubmit
              ? createForm.value.forceReason.trim()
              : undefined,
            proofKeys,
          });
    markClean();
    studentPicker.reset();
    Toast.success(t('common.saveSuccess'));
    await router.replace(`/orders/${created.id}`);
  } catch (err) {
    const parsed = parseApiFormError(err);
    formError.value = parsed.summary;
    fieldErrors.value = parsed.fieldErrors;
  } finally {
    saving.value = false;
  }
}

async function submitEdit(): Promise<void> {
  if (!editOrder.value || !editingOrderId.value) return;
  saving.value = true;
  formError.value = '';
  fieldErrors.value = {};
  try {
    const draft = matchingDraft.value;
    const teacherProfileId =
      draft?.teacherProfileId && editPermissions.value.canChangeTeacher
        ? draft.teacherProfileId
        : undefined;
    const holdSlots =
      draft && editPermissions.value.canEditSchedule
        ? draftSlotsToHoldSlots(draft)
        : undefined;
    await updateAutoRenewalOrder(editingOrderId.value, {
      expectedEditVersion: editOrder.value.editVersion,
      lessonCount: Number(editForm.lessonCount),
      receivedPoints: Number(editForm.receivedPoints),
      ...(teacherProfileId ? { teacherProfileId } : {}),
      ...(holdSlots ? { holdSlots } : {}),
      ...(isEditPreScheduled.value ? { hasExtraPrepFee: editForm.hasExtraPrepFee } : {}),
      ...(editShowForceReason.value && editForm.forceReason.trim()
        ? { forceReason: editForm.forceReason.trim() }
        : {}),
    });
    renewalDraftStore.clearDraft(editingOrderId.value);
    markClean();
    Toast.success(t('common.saveSuccess'));
    if (typeof window !== 'undefined' && window.history.state?.back) {
      router.back();
    } else {
      await router.replace(`/orders/${editingOrderId.value}`);
    }
  } catch (err) {
    const parsed = parseApiFormError(err);
    formError.value = parsed.summary;
    fieldErrors.value = parsed.fieldErrors;
  } finally {
    saving.value = false;
  }
}

function handleSubmit(): void {
  if (isEditMode.value) {
    void submitEdit();
  } else {
    void submitCreate();
  }
}

watch(editingOrderId, () => {
  void initPage();
});

onMounted(() => {
  window.addEventListener('online', syncOnlineStatus);
  window.addEventListener('offline', syncOnlineStatus);
  void initPage();
});

onUnmounted(() => {
  window.removeEventListener('online', syncOnlineStatus);
  window.removeEventListener('offline', syncOnlineStatus);
  pageHeaderStore.reset();
});
</script>

<template>
  <div class="min-h-full bg-slate-50">
    <div v-if="loading" class="mx-auto max-w-2xl px-4 py-12 text-center text-[13px] font-medium text-slate-600">
      {{ t('common.loading') }}
    </div>

    <DreamEntityErrorState
      v-else-if="errorKind"
      :kind="errorKind"
      :title="errorTitle || undefined"
      :description="errorDescription || undefined"
      @back="goBackToList"
    />

    <form
      v-else
      class="mx-auto max-w-2xl space-y-3 px-4 py-4 pb-28"
      @submit.prevent="handleSubmit"
    >
      <div
        v-if="isOffline"
        class="rounded-xl border border-amber-300 bg-amber-50/80 px-3.5 py-2 text-[12px] font-semibold text-amber-900"
      >
        {{ t('orders.offlineBanner') }}
      </div>

      <div
        v-if="formError"
        data-testid="order-form-error"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-[13px] font-medium text-rose-700"
      >
        {{ formError }}
      </div>

      <!-- CREATE MODE -->
      <template v-if="!isEditMode">
        <!-- Section 1: Student & Kind -->
        <section class="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3.5">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">1</span>
            <h2 class="text-[14px] font-bold text-slate-900">{{ t('orders.sectionStudentKind') }}</h2>
          </div>

          <div>
            <label class="mb-1.5 block text-[12px] font-semibold text-slate-700">
              {{ t('orders.orderKindLabel') }}
            </label>
            <div class="grid grid-cols-2 gap-2">
              <button
                v-for="kind in (['ONE_ON_ONE', 'GROUP'] as const)"
                :key="kind"
                type="button"
                :class="[
                  'h-11 rounded-xl border text-[13px] font-semibold transition',
                  createKind === kind
                    ? 'border-indigo-500 bg-indigo-50/60 text-indigo-950 ring-1 ring-indigo-500'
                    : 'border-slate-200 bg-slate-50/60 text-slate-700',
                ]"
                @click="createKind = kind"
              >
                {{ kind === 'ONE_ON_ONE' ? t('orders.kindOneOnOne') : t('orders.kindGroup') }}
              </button>
            </div>
          </div>

          <template v-if="createKind === 'ONE_ON_ONE'">
            <DreamDrawerSelect
              v-model="createForm.studentProfileId"
              variant="field"
              :label="t('orders.studentLabel')"
              :placeholder="t('orders.selectStudentPlaceholder')"
              :options="studentPicker.activeOptions.value"
              :selected-label-fallback="studentPicker.selectedLabel.value"
              :search-hint="studentPicker.searchHint.value"
              :search-loading="studentPicker.searchLoading.value"
              :empty-text="studentPicker.emptyText.value"
              :search-placeholder="t('orders.studentSearchPlaceholder')"
              :error="fieldErrors.studentProfileId"
              searchable
              remote-search
              @search="studentPicker.handleSearchChange"
              @change="(val) => studentPicker.handleSelectStudent(val)"
            />
            <StudentVerificationCard
              :visible="Boolean(createForm.studentProfileId)"
              :summary="studentPicker.verificationSummary.value"
              :loading="studentPicker.verificationLoading.value"
              :error="studentPicker.verificationError.value"
            />
            <p
              v-if="isTrialStudent"
              class="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[12px] font-medium text-amber-900"
            >
              {{ t('orders.trialRestrictionHint', { max: trialOrderMaxLessons }) }}
            </p>
            <DreamDrawerSelect
              v-model="createForm.intendedTeacherProfileId"
              variant="field"
              :label="t('orders.teacherLabel')"
              :placeholder="t('orders.selectTeacherPlaceholder')"
              :options="teacherOptions"
              searchable
            />
          </template>
          <template v-else>
            <DreamDrawerSelect
              v-model="createForm.classId"
              variant="field"
              :label="t('orders.classLabel')"
              :placeholder="t('orders.selectClassPlaceholder')"
              :options="classOptions"
              :error="fieldErrors.classId"
              searchable
            />
            <p
              v-if="selectedGroupClass && selectedGroupClass.teacherProfileId === null"
              data-testid="group-unassigned-teacher-hint"
              class="rounded-xl border border-indigo-200 bg-indigo-50/60 px-3 py-2 text-[12px] font-medium leading-relaxed text-indigo-900"
            >
              {{ t('orders.groupUnassignedTeacherHint') }}
            </p>
          </template>
        </section>

        <!-- Section 2: Lessons & Pricing -->
        <section class="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3.5">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">2</span>
              <h2 class="text-[14px] font-bold text-slate-900">{{ t('orders.sectionLessonsPricing') }}</h2>
            </div>
            <DreamButton
              v-if="createKind === 'ONE_ON_ONE'"
              variant="text-link"
              @click="addTierRow"
            >
              {{ t('orders.addTierRowBtn') }}
            </DreamButton>
          </div>

          <template v-if="createKind === 'ONE_ON_ONE'">
            <div
              v-for="(row, idx) in createForm.items"
              :key="idx"
              class="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3"
            >
              <div class="grid grid-cols-3 items-end gap-2">
                <div class="col-span-2">
                  <DreamDrawerSelect
                    v-model="row.priceTierId"
                    variant="field"
                    :label="t('orders.tierRowLabel')"
                    :placeholder="t('orders.selectTierPlaceholder')"
                    :options="priceTierOptions"
                    :error="idx === 0 ? fieldErrors.items : undefined"
                  />
                </div>
                <DreamFormInput
                  v-model="row.lessonCount"
                  type="number"
                  :label="t('orders.tierLessonsLabel')"
                />
              </div>
              <div v-if="createForm.items.length > 1" class="flex justify-end">
                <DreamButton variant="text-link" @click="removeTierRow(idx)">
                  {{ t('orders.removeTierRowBtn') }}
                </DreamButton>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              :aria-checked="createForm.hasExtraPrepFee"
              class="flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition"
              :class="
                createForm.hasExtraPrepFee
                  ? 'border-indigo-500 bg-indigo-50/60 text-indigo-950'
                  : 'border-slate-200 bg-slate-50/60 text-slate-700'
              "
              @click="createForm.hasExtraPrepFee = !createForm.hasExtraPrepFee"
            >
              <span class="text-[13px] font-medium">{{ t('orders.extraPrepLabel') }}</span>
              <span
                class="grid h-5 w-5 place-items-center rounded-md border text-[12px] font-bold"
                :class="
                  createForm.hasExtraPrepFee
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-slate-300 bg-white text-transparent'
                "
              >
                ✓
              </span>
            </button>
          </template>
          <template v-else>
            <DreamFormInput
              v-model="createForm.lessonCount"
              type="number"
              :label="t('orders.lessonCountLabel')"
              :error="fieldErrors.lessonCount"
            />
          </template>

          <DreamFormInput
            v-model="createForm.receivedPoints"
            type="number"
            :label="t('orders.receivedPointsLabel')"
            :error="fieldErrors.receivedPoints"
          />

          <div
            v-if="showNonMultipleOfFourWarning"
            data-testid="create-non-multiple-warning"
            class="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[12px] font-medium leading-relaxed text-amber-900"
          >
            {{ t('orders.nonMultipleOfFourWarning', { lessons: totalCreateLessons }) }}
          </div>

          <p
            v-if="createKind === 'GROUP'"
            class="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-[12px] font-medium leading-relaxed text-slate-600"
          >
            {{ t('orders.groupExpectedNote') }}
          </p>

          <template v-if="createKind === 'ONE_ON_ONE' && pointsDiff !== 0">
            <button
              type="button"
              role="switch"
              :aria-checked="createForm.forceSubmit"
              class="flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition"
              :class="
                createForm.forceSubmit
                  ? 'border-amber-500 bg-amber-50/70 text-amber-950'
                  : 'border-slate-200 bg-slate-50/60 text-slate-700'
              "
              @click="createForm.forceSubmit = !createForm.forceSubmit"
            >
              <span class="text-[13px] font-semibold">{{ t('orders.forceSubmitLabel') }}</span>
              <span
                class="grid h-5 w-5 place-items-center rounded-md border text-[12px] font-bold"
                :class="
                  createForm.forceSubmit
                    ? 'border-amber-600 bg-amber-600 text-white'
                    : 'border-slate-300 bg-white text-transparent'
                "
              >
                ✓
              </span>
            </button>
            <DreamFormInput
              v-if="createForm.forceSubmit"
              v-model="createForm.forceReason"
              :label="t('orders.forceReasonLabel')"
              :placeholder="t('orders.forceReasonPlaceholder')"
              :error="fieldErrors.forceReason"
            />
          </template>
        </section>

        <!-- Section 3: Proofs & Remark -->
        <section class="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3.5">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">3</span>
            <h2 class="text-[14px] font-bold text-slate-900">{{ t('orders.sectionProofsRemark') }}</h2>
          </div>

          <div class="space-y-2">
            <input
              ref="proofFileInputRef"
              type="file"
              accept="image/webp,image/jpeg,image/png,application/pdf"
              class="hidden"
              @change="handleProofFileSelected"
            />
            <div class="flex items-center justify-between gap-2">
              <DreamButton
                variant="secondary"
                size="sm"
                :loading="proofUploading"
                @click="triggerProofFileSelect"
              >
                {{
                  proofUploading
                    ? t('orders.uploadingProof', { percent: proofUploadProgress })
                    : t('orders.uploadProofFileBtn')
                }}
              </DreamButton>
              <span v-if="createForm.proofKeys.length > 0" class="text-[12px] font-semibold text-emerald-700">
                {{ t('orders.uploadedProofCount', { count: createForm.proofKeys.length }) }}
              </span>
            </div>
          </div>

          <div v-if="createForm.proofKeys.length > 0" class="flex flex-wrap gap-1.5">
            <span
              v-for="(key, index) in createForm.proofKeys"
              :key="`${key}-${index}`"
              data-testid="proof-chip"
              class="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800"
            >
              {{ t('orders.proofChipLabel', { index: index + 1 }) }}
              <button
                type="button"
                :aria-label="t('orders.proofChipRemoveAria', { index: index + 1 })"
                class="grid h-4 w-4 place-items-center rounded-full text-emerald-700 transition hover:bg-emerald-100"
                @click="removeProofKey(index)"
              >
                ×
              </button>
            </span>
          </div>

          <DreamFormInput
            v-if="createKind === 'GROUP'"
            v-model="createForm.businessRemark"
            :label="t('orders.remarkLabel')"
            :error="fieldErrors.businessRemark"
          />
        </section>

        <!-- Live Summary Card -->
        <section
          data-testid="order-live-summary-card"
          class="rounded-2xl border border-indigo-200/80 bg-indigo-50/50 p-3.5 space-y-1.5"
        >
          <div class="flex items-center justify-between">
            <span class="text-[12px] font-semibold text-slate-700">{{ t('orders.createSummaryTotalLessons') }}</span>
            <span class="text-[16px] font-bold text-slate-900">
              {{ totalCreateLessons }} {{ t('orders.lessonsUnit') }}
            </span>
          </div>
          <div class="flex items-center justify-between">
            <span class="text-[12px] font-semibold text-slate-700">{{ t('orders.createSummaryTotalPoints') }}</span>
            <span class="text-[16px] font-bold text-indigo-900">
              {{ Number(createForm.receivedPoints) || 0 }} {{ t('orders.pointsUnit') }}
            </span>
          </div>
          <div
            v-if="createKind === 'ONE_ON_ONE'"
            class="flex items-center justify-between text-[12px] font-semibold text-slate-700"
          >
            <span>{{ t('orders.expectedSummaryLabel') }}</span>
            <span>{{ expectedPointsPreview }} {{ t('orders.pointsUnit') }}</span>
          </div>
          <div
            v-if="createKind === 'ONE_ON_ONE'"
            class="flex items-center justify-between text-[12px] font-semibold"
          >
            <span class="text-slate-600">{{ t('orders.receivedLabel') }}</span>
            <span :class="pointsDiff === 0 ? 'text-emerald-700' : 'text-amber-800'">
              {{
                pointsDiff === 0
                  ? t('orders.diffIndicatorMatch')
                  : t('orders.diffIndicatorMismatch', { diff: pointsDiff > 0 ? `+${pointsDiff}` : pointsDiff })
              }}
            </span>
          </div>
          <div class="flex items-center justify-between text-[12px] font-medium text-slate-600">
            <span>{{ t('orders.leaveQuotaPreviewLabel') }}</span>
            <span>{{ leaveQuotaPreview }} {{ t('orders.lessonsUnit') }}</span>
          </div>
          <p class="pt-1 text-[12px] font-medium text-slate-600">
            {{ t('orders.lessonDurationAnchor') }}
          </p>
        </section>
      </template>

      <!-- EDIT MODE (Pending Auto-Renewal / Pre-Scheduled) -->
      <template v-else-if="editOrder">
        <section class="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">1</span>
            <h2 class="text-[14px] font-bold text-slate-900">{{ t('orders.sectionStudentKind') }}</h2>
          </div>
          <div class="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
            <div class="min-w-0">
              <div class="text-[12px] font-medium text-slate-600">
                {{ t('orders.renewalCurrentTeacherLabel') }}
              </div>
              <div class="mt-0.5 truncate text-[14px] font-bold text-slate-900">
                {{ editCurrentTeacherName }}
                <span v-if="editCurrentClassName" class="font-medium text-slate-600">
                  · {{ editCurrentClassName }}
                </span>
              </div>
            </div>
            <span class="shrink-0 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
              {{ editOrder.id }}
            </span>
          </div>

          <div class="grid grid-cols-4 gap-1.5">
            <div
              v-for="week in RENEWAL_WEEKS"
              :key="week"
              class="rounded-xl border border-slate-200 bg-slate-50/70 px-1.5 py-2"
            >
              <div class="text-center text-[11px] font-bold text-slate-600">
                {{ t('orders.renewalWeekLabel', { week }) }}
              </div>
              <div
                v-if="weekLabels(week).length === 0"
                class="mt-1 text-center text-[11px] font-semibold text-rose-600"
              >
                {{ t('orders.renewalWeekEmpty') }}
              </div>
              <div v-else class="mt-1 space-y-0.5">
                <div
                  v-for="(label, idx) in weekLabels(week)"
                  :key="idx"
                  class="text-center text-[11px] font-semibold leading-tight text-slate-900"
                >
                  {{ label }}
                </div>
              </div>
            </div>
          </div>

          <DreamButton
            v-if="editPermissions.canEditSchedule"
            variant="secondary"
            block
            @click="openRescheduleBoard"
          >
            {{ t('orders.renewalRescheduleBtn') }}
          </DreamButton>
        </section>

        <section
          v-if="editPermissions.canEditBilling"
          class="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3.5"
        >
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">2</span>
            <h2 class="text-[14px] font-bold text-slate-900">{{ t('orders.sectionLessonsPricing') }}</h2>
          </div>

          <DreamFormInput
            v-model="editForm.lessonCount"
            type="number"
            :label="t('orders.lessonCountLabel')"
            :error="fieldErrors.lessonCount"
          />
          <DreamFormInput
            v-model="editForm.receivedPoints"
            type="number"
            :label="t('orders.receivedPointsLabel')"
            :error="fieldErrors.receivedPoints"
          />
          <button
            v-if="isEditPreScheduled && !isEditGroup"
            type="button"
            role="switch"
            :aria-checked="editForm.hasExtraPrepFee"
            class="flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition"
            :class="
              editForm.hasExtraPrepFee
                ? 'border-indigo-500 bg-indigo-50/60 text-indigo-950'
                : 'border-slate-200 bg-slate-50/60 text-slate-700'
            "
            @click="editForm.hasExtraPrepFee = !editForm.hasExtraPrepFee"
          >
            <span class="text-[13px] font-medium">{{ t('orders.extraPrepLabel') }}</span>
            <span
              class="grid h-5 w-5 place-items-center rounded-md border text-[12px] font-bold"
              :class="
                editForm.hasExtraPrepFee
                  ? 'border-indigo-600 bg-indigo-600 text-white'
                  : 'border-slate-300 bg-white text-transparent'
              "
            >
              ✓
            </span>
          </button>
          <DreamFormInput
            v-if="editShowForceReason"
            v-model="editForm.forceReason"
            :label="t('orders.forceReasonLabel')"
            :placeholder="t('orders.forceReasonPlaceholder')"
            :error="fieldErrors.forceReason"
          />
        </section>

        <section
          data-testid="order-live-summary-card"
          class="rounded-2xl border border-indigo-200/80 bg-indigo-50/50 p-3.5 space-y-1.5"
        >
          <div class="flex items-center justify-between">
            <span class="text-[12px] font-semibold text-slate-700">{{ t('orders.createSummaryTotalLessons') }}</span>
            <span class="text-[16px] font-bold text-slate-900">
              {{ Number(editForm.lessonCount) || 0 }} {{ t('orders.lessonsUnit') }}
            </span>
          </div>
          <div class="flex items-center justify-between">
            <span class="text-[12px] font-semibold text-slate-700">{{ t('orders.createSummaryTotalPoints') }}</span>
            <span class="text-[16px] font-bold text-indigo-900">
              {{ Number(editForm.receivedPoints) || 0 }} {{ t('orders.pointsUnit') }}
            </span>
          </div>
          <div
            v-if="!isEditGroup && editExpectedPoints !== null"
            class="flex items-center justify-between text-[12px] font-semibold text-slate-700"
          >
            <span>{{ t('orders.expectedSummaryLabel') }}</span>
            <span>{{ editExpectedPoints }} {{ t('orders.pointsUnit') }}</span>
          </div>
          <div v-if="hasDraft" class="text-[12px] font-medium text-indigo-900">
            {{
              t('orders.renewalSelectedSummary', {
                selected: editSelectedCount,
                total: Number(editForm.lessonCount) || 0,
                remaining: formatRenewalRemaining(editSelectedCount, Number(editForm.lessonCount) || 0),
              })
            }}
          </div>
          <div class="flex items-center justify-between text-[12px] font-medium text-slate-600">
            <span>{{ t('orders.leaveQuotaPreviewLabel') }}</span>
            <span>{{ editLeaveQuotaPreview }} {{ t('orders.lessonsUnit') }}</span>
          </div>
          <p class="pt-1 text-[12px] font-medium text-slate-600">
            {{ t('orders.lessonDurationAnchor') }}
          </p>
        </section>
      </template>

      <!-- Sticky Bottom CTA Bar -->
      <div class="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div class="mx-auto flex max-w-2xl gap-2.5">
          <DreamButton variant="secondary" type="button" class="flex-1" @click="handleCancel">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            type="submit"
            class="flex-[2]"
            data-testid="order-form-submit-btn"
            :loading="saving"
            :disabled="isOffline"
          >
            {{ isEditMode ? t('orders.renewalSaveBtn') : t('orders.submitCreateBtn') }}
          </DreamButton>
        </div>
      </div>
    </form>

    <!-- Unsaved Changes Guard Modal -->
    <DreamModal v-model:visible="showLeaveModal" :title="t('unsavedChanges.title')">
      <p class="text-[14px] leading-relaxed text-slate-700">
        {{ t('unsavedChanges.description') }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" @click="cancelLeave">
          {{ t('unsavedChanges.stayBtn') }}
        </DreamButton>
        <DreamButton variant="danger" @click="confirmLeave">
          {{ t('unsavedChanges.leaveBtn') }}
        </DreamButton>
      </template>
    </DreamModal>
  </div>
</template>
