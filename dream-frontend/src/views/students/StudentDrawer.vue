<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <DreamBottomSheet
    :visible="visible"
    body-tone="muted"
    :title="drawer?.profile.nickname || t('students.drawerTitle')"
    :subtitle="drawer ? t(`students.status.${drawer.profile.status}`) : ''"
    :error-message="drawerError"
    @update:visible="(val) => { if (!val) emit('close'); }"
  >
    <div class="space-y-4">
      <div v-if="loading" class="py-10 text-center text-[13px] text-slate-500">
        {{ t('common.loading') }}
      </div>

      <template v-else-if="drawer">
        <!-- Profile Summary -->
        <DreamCard variant="neutral" padding="p-4 space-y-2.5">
          <h3 class="text-[13px] font-bold text-slate-900">
            {{ t('students.profileSummary') }}
          </h3>
          <dl class="grid grid-cols-2 gap-y-2 gap-x-3 text-[12px]">
            <div>
              <dt class="text-slate-600 font-medium">{{ t('students.fields.nickname') }}</dt>
              <dd class="font-mono font-bold text-slate-900">{{ drawer.profile.nickname }}</dd>
            </div>
            <div>
              <dt class="text-slate-600 font-medium">{{ t('students.fields.age') }}</dt>
              <dd class="font-semibold text-slate-900">{{ drawer.profile.age }}</dd>
            </div>
            <div>
              <dt class="text-slate-600 font-medium">{{ t('students.fields.gender') }}</dt>
              <dd class="font-semibold text-slate-900">
                {{ t(`students.gender.${drawer.profile.gender}`) }}
              </dd>
            </div>
            <div v-if="visibility.canSeeRealName && 'realName' in drawer.profile">
              <dt class="text-slate-600 font-medium">{{ t('students.fields.realName') }}</dt>
              <dd class="font-semibold text-slate-900">
                {{ drawer.profile.realName || '-' }}
              </dd>
            </div>
            <div
              v-if="visibility.canSeeTrialContact && 'trialContact' in drawer.profile"
              class="col-span-2"
            >
              <dt class="text-slate-600 font-medium">{{ t('students.fields.trialContact') }}</dt>
              <dd class="font-semibold text-slate-900">
                {{ drawer.profile.trialContact || '-' }}
              </dd>
            </div>
          </dl>
        </DreamCard>

        <!-- Schedule Slot Preferences (Hidden from teacher) -->
        <DreamCard
          v-if="visibility.canSeeSchedulePrefs && 'preferredScheduleSlots' in drawer.profile"
          variant="neutral"
          padding="p-4 space-y-2"
        >
          <h3 class="text-[13px] font-bold text-slate-900">
            {{ t('students.schedulePrefs') }}
          </h3>
          <div
            v-if="drawer.profile.preferredScheduleSlots.length > 0"
            class="flex flex-wrap gap-1.5"
          >
            <span
              v-for="(slot, idx) in drawer.profile.preferredScheduleSlots"
              :key="idx"
              class="rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-700"
            >
              {{ t(`students.weekdays.${slot.weekday}`) }} {{ slot.startTime }}-{{ slot.endTime }}
            </span>
          </div>
          <p v-else class="text-[12px] text-slate-600">
            {{ t('students.noSchedulePrefs') }}
          </p>
        </DreamCard>

        <!-- Optimistic-Locked Student Note Editor -->
        <DreamCard variant="neutral" padding="p-4 space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-[13px] font-bold text-slate-900">
              {{ t('students.studentNote') }}
            </h3>
            <span class="text-[11px] font-semibold text-slate-600">
              {{ noteDraft.length }} / 2000
            </span>
          </div>
          <p class="text-[11px] font-medium text-slate-600">
            {{ isArchived ? t('students.archivedReadonlyHint') : t('students.noteEnglishHint') }}
          </p>
          <textarea
            v-model="noteDraft"
            maxlength="2000"
            rows="4"
            :disabled="isArchived"
            :placeholder="t('students.notePlaceholder')"
            :class="[
              'w-full rounded-xl border bg-white px-3.5 py-2.5 text-[16px] text-slate-900 outline-none transition focus:ring-2 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-600',
              noteFieldErrors.studentNote || noteFieldErrors.note
                ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-rose-500/15'
                : 'border-slate-200 focus:border-indigo-500 focus:ring-indigo-500/15',
            ]"
          />
          <p
            v-if="noteFieldErrors.studentNote || noteFieldErrors.note"
            class="px-0.5 text-[12px] font-medium text-rose-600"
          >
            {{ noteFieldErrors.studentNote || noteFieldErrors.note }}
          </p>
          <div class="flex items-center justify-between gap-2">
            <span v-if="noteFeedback" class="text-[12px] font-semibold text-emerald-700">
              {{ noteFeedback }}
            </span>
            <span v-else class="text-[11px] font-medium text-slate-600">
              v{{ drawer.profile.noteVersion }}
            </span>
            <DreamButton
              variant="primary"
              :disabled="isArchived"
              :loading="savingNote"
              @click="handleSaveNote"
            >
              {{ savingNote ? t('common.saving') : t('students.saveNote') }}
            </DreamButton>
          </div>
        </DreamCard>

        <!-- Lifecycle Logs (Monitor & Admin only) -->
        <DreamCard
          v-if="visibility.canSeeLogs"
          variant="neutral"
          padding="p-4 space-y-2.5"
        >
          <h3 class="text-[13px] font-bold text-slate-900">
            {{ t('students.lifecycleLogs') }}
          </h3>
          <div v-if="drawer.statusLogs && drawer.statusLogs.length > 0" class="space-y-2">
            <div
              v-for="log in drawer.statusLogs"
              :key="log.id"
              class="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-[12px]"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="font-semibold text-slate-900">
                  {{ formatStatusTransition(log.fromStatus, log.toStatus) }}
                </span>
                <span class="text-[11px] font-medium text-slate-600">
                  {{ formatDate(log.createdAt) }}
                </span>
              </div>
              <p class="mt-0.5 text-[11px] font-medium text-slate-600">
                {{ formatTriggerSource(log.triggerSource) }}
                <span v-if="log.reason"> · {{ log.reason }}</span>
              </p>
            </div>
          </div>
          <p v-else class="text-[12px] text-slate-600">
            {{ t('students.noLogs') }}
          </p>
        </DreamCard>
      </template>
    </div>
  </DreamBottomSheet>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { DreamBottomSheet, DreamButton, DreamCard } from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  getStudentDrawer,
  getStudentRoleVisibility,
  updateStudentNote,
  type StudentDrawerDto,
  type StudentProfileStatus,
  type StudentRole,
} from '../../api/students';

const props = defineProps<{
  visible: boolean;
  role: StudentRole;
  studentId: string | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'updated'): void;
}>();

const { t, te } = useI18n();
const loading = ref(false);
const savingNote = ref(false);
const drawerError = ref('');
const noteFieldErrors = ref<Record<string, string>>({});
const noteFeedback = ref('');
const drawer = ref<StudentDrawerDto | null>(null);
const noteDraft = ref('');

const visibility = computed(() => getStudentRoleVisibility(props.role));
const isArchived = computed(() => drawer.value?.profile.status === 'ARCHIVED');

function formatStatusLabel(status: StudentProfileStatus): string {
  const key = `students.status.${status}`;
  return te(key) ? t(key) : status;
}

function formatStatusTransition(
  fromStatus: StudentProfileStatus | null,
  toStatus: StudentProfileStatus
): string {
  if (!fromStatus) {
    return formatStatusLabel(toStatus);
  }
  return `${formatStatusLabel(fromStatus)} → ${formatStatusLabel(toStatus)}`;
}

function formatTriggerSource(source: string): string {
  const key = `students.triggerSources.${source}`;
  return te(key) ? t(key) : source;
}

async function loadDrawer() {
  if (!props.visible || !props.studentId) {
    return;
  }
  loading.value = true;
  drawerError.value = '';
  noteFieldErrors.value = {};
  noteFeedback.value = '';
  try {
    const data = await getStudentDrawer(props.role, props.studentId);
    drawer.value = data;
    noteDraft.value = data.profile.studentNote ?? '';
  } catch (err) {
    const parsed = parseApiFormError(err);
    drawerError.value = parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  } finally {
    loading.value = false;
  }
}

async function handleSaveNote() {
  if (!drawer.value || !props.studentId || isArchived.value) {
    return;
  }
  if (noteDraft.value.length > 2000) {
    const msg = t('students.validation.noteMaxLength');
    noteFieldErrors.value = { studentNote: msg };
    drawerError.value = msg;
    return;
  }
  savingNote.value = true;
  drawerError.value = '';
  noteFieldErrors.value = {};
  noteFeedback.value = '';
  try {
    const updated = await updateStudentNote(
      props.role,
      props.studentId,
      noteDraft.value,
      drawer.value.profile.noteVersion
    );
    drawer.value = {
      ...drawer.value,
      profile: updated,
    };
    noteFeedback.value = t('students.noteSaved');
    emit('updated');
  } catch (err) {
    const parsed = parseApiFormError(err, {
      studentNote: t('students.studentNote'),
      note: t('students.studentNote'),
    });
    noteFieldErrors.value = parsed.fieldErrors;
    drawerError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    savingNote.value = false;
  }
}

function formatDate(iso: string): string {
  return iso.slice(0, 16).replace('T', ' ');
}

watch(
  () => [props.visible, props.studentId, props.role] as const,
  ([isVisible]) => {
    if (isVisible) {
      void loadDrawer();
    }
  },
  { immediate: true }
);
</script>
