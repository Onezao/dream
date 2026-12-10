<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  DreamButton,
  DreamDrawerSelect,
  DreamFormInput,
  DreamModal,
  type DreamSelectOption,
} from '../ui';
import {
  changeStudent,
  markAttendanceException,
  moveSameTeacher,
  releasePendingTimeslot,
  resumeTeacherLeave,
  submitOneOnOneLeave,
  submitTeacherLeave,
  type AttendanceExceptionAction,
  type Under3hDisposition,
} from '../../api/attendance';
import {
  assignSubstitutionTicket,
  executeOneStepSubstitution,
  getSubstitutionCandidates,
  type CandidateTeacherRankedItem,
} from '../../api/substitution';
import MonitorContactSheet from '../workspace/MonitorContactSheet.vue';
import { parseApiFormError } from '../../utils/apiError';
import { resolveParentLessonActions } from '../../utils/parentLessonActions';

const props = defineProps<{
  timeslotId?: string | null;
  lessonDate: string;
  slotStartAt: string;
  teacherId?: string | null;
  studentProfileId?: string | null;
  isGroup?: boolean;
  isParentOnly?: boolean;
  isTeacherOnly?: boolean;
  isStaff?: boolean;
  isReadOnly?: boolean;
  studentOptions?: DreamSelectOption[];
  leaveState?: 'NONE' | 'PENDING_REASSIGN' | null;
  ticketId?: string | null;
  monitorProfileId?: string | null;
  monitorWechatQrKey?: string | null;
  monitorName?: string | null;
}>();

const emit = defineEmits<{
  done: [];
  error: [message: string];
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
  | 'PARENT_SWITCH_TEACHER';

const activePanel = ref<ActivePanel>('NONE');
const submitting = ref(false);

// 1v1 Leave
const under3hDisposition = ref<Under3hDisposition>('LENIENT_RETURN');
const reasonDraft = ref('');

// Same-teacher move
const targetDate = ref('');
const targetSlot = ref('');

// Change student
const targetStudentId = ref('');
const isCrossFamily = ref(false);
const crossFamilyNote = ref('');

const hoursToStart = computed<number | null>(() => {
  if (!props.lessonDate || !props.slotStartAt) return null;
  const ms = Date.parse(`${props.lessonDate}T${props.slotStartAt}:00+08:00`);
  if (Number.isNaN(ms)) return null;
  return (ms - Date.now()) / 3600_000;
});

const isWithin3hKnown = computed(() => hoursToStart.value !== null && hoursToStart.value < 3);
const showUnder3hRadio = computed(() => hoursToStart.value === null || hoursToStart.value < 3);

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
const batchLeaveSlots = ref('');
const handoffProcessNote = ref('');
const handoffStudentNote = ref('');

// One-step substitution
const subMode = ref<'ASSIGN' | 'LEAVE_ONLY'>('ASSIGN');
const subAttribution = ref<'TEACHER_REASON' | 'ADMIN_ADJUST'>('TEACHER_REASON');
const candidateKeyword = ref('');
const candidates = ref<CandidateTeacherRankedItem[]>([]);
const selectedSubTeacherId = ref('');
const loadingCandidates = ref(false);
const highTierConfirmVisible = ref(false);

const selectedCandidate = computed(() =>
  candidates.value.find((c) => c.teacherId === selectedSubTeacherId.value) ?? null
);

watch(
  () => [props.timeslotId, props.lessonDate, props.slotStartAt],
  () => {
    activePanel.value = 'NONE';
    reasonDraft.value = '';
    targetDate.value = props.lessonDate;
    targetSlot.value = props.slotStartAt;
    targetStudentId.value = '';
    isCrossFamily.value = false;
    crossFamilyNote.value = '';
    batchLeaveSlots.value = props.slotStartAt;
    handoffProcessNote.value = '';
    handoffStudentNote.value = '';
    candidates.value = [];
    selectedSubTeacherId.value = '';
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

function openPanel(panel: ActivePanel): void {
  emit('error', '');
  activePanel.value = activePanel.value === panel ? 'NONE' : panel;
}

async function handleOneOnOneLeave(): Promise<void> {
  if (!props.timeslotId) return;
  submitting.value = true;
  emit('error', '');
  try {
    await submitOneOnOneLeave({
      timeslotIds: [props.timeslotId],
      under3hDisposition:
        props.isParentOnly || !showUnder3hRadio.value ? undefined : under3hDisposition.value,
      reason: reasonDraft.value.trim() || undefined,
    });
    emit('done');
  } catch (err: unknown) {
    emit('error', parseApiFormError(err).summary);
  } finally {
    submitting.value = false;
  }
}

async function handleSameTeacherMove(): Promise<void> {
  if (!props.timeslotId) return;
  submitting.value = true;
  emit('error', '');
  try {
    await moveSameTeacher({
      timeslotIds: [props.timeslotId],
      targetLessonDate: targetDate.value.trim(),
      targetSlotStartAt: targetSlot.value.trim(),
      reason: reasonDraft.value.trim() || undefined,
    });
    emit('done');
  } catch (err: unknown) {
    emit('error', parseApiFormError(err).summary);
  } finally {
    submitting.value = false;
  }
}

async function handleChangeStudent(): Promise<void> {
  if (!props.timeslotId || !targetStudentId.value) return;
  submitting.value = true;
  emit('error', '');
  try {
    await changeStudent({
      timeslotId: props.timeslotId,
      targetStudentProfileId: targetStudentId.value,
      crossFamilyNote: isCrossFamily.value ? crossFamilyNote.value.trim() || undefined : undefined,
    });
    emit('done');
  } catch (err: unknown) {
    emit('error', parseApiFormError(err).summary);
  } finally {
    submitting.value = false;
  }
}

async function handleTeacherBatchLeave(): Promise<void> {
  if (!props.teacherId) return;
  const slots = batchLeaveSlots.value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12);
  if (slots.length === 0) return;

  submitting.value = true;
  emit('error', '');
  try {
    const handoffNotes =
      props.studentProfileId && (handoffProcessNote.value.trim() || handoffStudentNote.value.trim())
        ? [
            {
              targetKey: props.studentProfileId,
              processNote: handoffProcessNote.value.trim() || undefined,
              studentNote: handoffStudentNote.value.trim() || undefined,
            },
          ]
        : undefined;

    await submitTeacherLeave({
      teacherId: props.teacherId,
      lessonDate: props.lessonDate,
      slotStartAts: slots,
      reason: reasonDraft.value.trim() || 'Leave',
      handoffNotes,
    });
    emit('done');
  } catch (err: unknown) {
    emit('error', parseApiFormError(err).summary);
  } finally {
    submitting.value = false;
  }
}

async function handleResumeTeacherLeave(): Promise<void> {
  if (!props.teacherId) return;
  const slots = batchLeaveSlots.value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12);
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

async function loadSubCandidates(): Promise<void> {
  if (!props.timeslotId) return;
  loadingCandidates.value = true;
  emit('error', '');
  try {
    const res = await getSubstitutionCandidates({
      timeslotIds: [props.timeslotId],
      keyword: candidateKeyword.value.trim() || undefined,
    });
    candidates.value = res.candidates;
  } catch (err: unknown) {
    emit('error', parseApiFormError(err).summary);
  } finally {
    loadingCandidates.value = false;
  }
}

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

async function handleParentSwitchTeacher(): Promise<void> {
  if (!props.ticketId || !parentSelectedSubTeacherId.value) return;
  submitting.value = true;
  emit('error', '');
  try {
    await assignSubstitutionTicket(props.ticketId, {
      subTeacherId: parentSelectedSubTeacherId.value,
    });
    emit('done');
  } catch (err: unknown) {
    emit('error', parseApiFormError(err).summary);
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

async function submitOneStepSub(skipHighTierCheck = false): Promise<void> {
  if (!props.timeslotId) return;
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
      timeslotIds: [props.timeslotId],
      mode: subMode.value,
      subTeacherId: subMode.value === 'ASSIGN' ? selectedSubTeacherId.value : undefined,
      attribution: subAttribution.value,
      reason: reasonDraft.value.trim() || 'Substitution',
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
    <div class="grid grid-cols-2 gap-2">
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
            @click="openPanel('MOVE')"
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

      <DreamButton
        v-if="timeslotId && !isGroup && isStaff"
        variant="secondary"
        size="sm"
        @click="openPanel('LEAVE_1V1')"
      >
        {{ t('m3b.drawer.leave1v1') }}
      </DreamButton>

      <DreamButton
        v-if="timeslotId && !isGroup && isStaff"
        variant="secondary"
        size="sm"
        @click="openPanel('MOVE')"
      >
        {{ t('m3b.drawer.sameTeacherMove') }}
      </DreamButton>

      <DreamButton
        v-if="timeslotId && !isGroup && isStaff"
        variant="secondary"
        size="sm"
        @click="openPanel('CHANGE_STUDENT')"
      >
        {{ t('m3b.drawer.changeStudent') }}
      </DreamButton>

      <DreamButton
        v-if="timeslotId && isStaff"
        variant="secondary"
        size="sm"
        @click="openPanel('ONE_STEP_SUB')"
      >
        {{ t('m3b.drawer.oneStepSub') }}
      </DreamButton>

      <DreamButton
        v-if="teacherId && (isTeacherOnly || isStaff)"
        variant="secondary"
        size="sm"
        @click="openPanel('TEACHER_LEAVE')"
      >
        {{ t('m3b.drawer.teacherBatchLeave') }}
      </DreamButton>

      <DreamButton
        v-if="timeslotId && !isGroup && (isTeacherOnly || isStaff)"
        variant="secondary"
        size="sm"
        @click="openPanel('ATTENDANCE')"
      >
        {{ t('m3b.drawer.attendanceMark') }}
      </DreamButton>
    </div>

    <!-- 1v1 Leave Panel -->
    <div v-if="activePanel === 'LEAVE_1V1'" class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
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
      <DreamButton variant="primary" block :loading="submitting" @click="handleOneOnOneLeave">
        {{ t('m3b.drawer.submit') }}
      </DreamButton>
    </div>

    <!-- Same-Teacher Move Panel -->
    <div v-if="activePanel === 'MOVE'" class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <DreamFormInput v-model="targetDate" :label="t('m3b.drawer.targetDate')" placeholder="YYYY-MM-DD" />
      <DreamFormInput v-model="targetSlot" :label="t('m3b.drawer.targetSlot')" placeholder="19:00" />
      <DreamFormInput v-model="reasonDraft" :placeholder="t('m3b.drawer.reasonPlaceholder')" />
      <DreamButton variant="primary" block :loading="submitting" @click="handleSameTeacherMove">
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
        @click="handleParentSwitchTeacher"
      >
        {{ t('m3b.drawer.pendingSwitchTeacher') }}
      </DreamButton>
    </div>

    <!-- Change Student Panel -->
    <div v-if="activePanel === 'CHANGE_STUDENT'" class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <DreamDrawerSelect
        v-model="targetStudentId"
        :options="studentOptions ?? []"
        :label="t('m3b.drawer.targetStudent')"
        :placeholder="t('m3b.drawer.targetStudent')"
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
        @click="handleChangeStudent"
      >
        {{ t('m3b.drawer.submit') }}
      </DreamButton>
    </div>

    <!-- Teacher Batch Leave Panel -->
    <div v-if="activePanel === 'TEACHER_LEAVE'" class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <DreamFormInput v-model="batchLeaveSlots" :label="t('m3b.drawer.leaveSlots')" placeholder="09:00, 09:30" />
      <DreamFormInput v-model="reasonDraft" :label="t('m3b.drawer.leaveReason')" :placeholder="t('m3b.drawer.reasonPlaceholder')" />
      <DreamFormInput v-model="handoffProcessNote" :label="t('m3b.teachingHistoryProcessNote')" />
      <DreamFormInput v-model="handoffStudentNote" :label="t('m3b.teachingHistoryStudentNote')" />
      <div class="flex gap-2">
        <DreamButton variant="secondary" class="flex-1" :loading="submitting" @click="handleResumeTeacherLeave">
          {{ t('m3b.drawer.resumeLeave') }}
        </DreamButton>
        <DreamButton variant="danger" class="flex-1" :loading="submitting" @click="handleTeacherBatchLeave">
          {{ t('m3b.drawer.submit') }}
        </DreamButton>
      </div>
    </div>

    <!-- One-Step Substitution Panel -->
    <div v-if="activePanel === 'ONE_STEP_SUB'" class="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div class="grid grid-cols-2 gap-1.5">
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
      </div>

      <div class="grid grid-cols-2 gap-1.5">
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
          <DreamButton variant="secondary" size="sm" :loading="loadingCandidates" @click="loadSubCandidates">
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

    <MonitorContactSheet
      v-model:visible="parentContactVisible"
      :monitor-profile-id="monitorProfileId ?? null"
      :qr-key="monitorWechatQrKey ?? null"
      :monitor-name="monitorName ?? null"
    />
  </div>
</template>
