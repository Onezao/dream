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
          <section class="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
            <h3 class="text-[13px] font-bold text-slate-800">
              {{ t('students.profileSummary') }}
            </h3>
            <dl class="grid grid-cols-2 gap-y-2 gap-x-3 text-[12px]">
              <div>
                <dt class="text-slate-500">{{ t('students.fields.nickname') }}</dt>
                <dd class="font-semibold text-slate-900">{{ drawer.profile.nickname }}</dd>
              </div>
              <div>
                <dt class="text-slate-500">{{ t('students.fields.age') }}</dt>
                <dd class="font-semibold text-slate-900">{{ drawer.profile.age }}</dd>
              </div>
              <div>
                <dt class="text-slate-500">{{ t('students.fields.gender') }}</dt>
                <dd class="font-semibold text-slate-900">
                  {{ t(`students.gender.${drawer.profile.gender}`) }}
                </dd>
              </div>
              <div v-if="visibility.canSeeRealName && 'realName' in drawer.profile">
                <dt class="text-slate-500">{{ t('students.fields.realName') }}</dt>
                <dd class="font-semibold text-slate-900">
                  {{ drawer.profile.realName || '-' }}
                </dd>
              </div>
              <div
                v-if="visibility.canSeeTrialContact && 'trialContact' in drawer.profile"
                class="col-span-2"
              >
                <dt class="text-slate-500">{{ t('students.fields.trialContact') }}</dt>
                <dd class="font-semibold text-slate-900">
                  {{ drawer.profile.trialContact || '-' }}
                </dd>
              </div>
            </dl>
          </section>

          <!-- Schedule Slot Preferences (Hidden from teacher) -->
          <section
            v-if="visibility.canSeeSchedulePrefs && 'preferredScheduleSlots' in drawer.profile"
            class="rounded-2xl border border-slate-200 bg-white p-4 space-y-2"
          >
            <h3 class="text-[13px] font-bold text-slate-800">
              {{ t('students.schedulePrefs') }}
            </h3>
            <div
              v-if="drawer.profile.preferredScheduleSlots.length > 0"
              class="flex flex-wrap gap-1.5"
            >
              <span
                v-for="(slot, idx) in drawer.profile.preferredScheduleSlots"
                :key="idx"
                class="rounded-md bg-indigo-50 px-2.5 py-1 text-[11px] font-medium text-indigo-700"
              >
                {{ t(`students.weekdays.${slot.weekday}`) }} {{ slot.startTime }}-{{ slot.endTime }}
              </span>
            </div>
            <p v-else class="text-[12px] text-slate-500">
              {{ t('students.noSchedulePrefs') }}
            </p>
          </section>

          <!-- Optimistic-Locked Student Note Editor -->
          <section class="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
            <div class="flex items-center justify-between">
              <h3 class="text-[13px] font-bold text-slate-800">
                {{ t('students.studentNote') }}
              </h3>
              <span class="text-[11px] text-slate-500">
                {{ noteDraft.length }} / 3000
              </span>
            </div>
            <textarea
              v-model="noteDraft"
              maxlength="3000"
              rows="4"
              :placeholder="t('students.notePlaceholder')"
              :class="[
                'w-full rounded-xl border bg-slate-50/70 px-3.5 py-2.5 text-[16px] text-slate-900 outline-none transition focus:bg-white focus:ring-2',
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
              <span v-if="noteFeedback" class="text-[12px] text-emerald-700">
                {{ noteFeedback }}
              </span>
              <span v-else class="text-[11px] text-slate-600">
                v{{ drawer.profile.noteVersion }}
              </span>
              <DreamButton
                variant="primary"
                :loading="savingNote"
                @click="handleSaveNote"
              >
                {{ savingNote ? t('common.saving') : t('students.saveNote') }}
              </DreamButton>
            </div>
          </section>

          <!-- Lifecycle Logs (Monitor & Admin only) -->
          <section
            v-if="visibility.canSeeLogs"
            class="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5"
          >
            <h3 class="text-[13px] font-bold text-slate-800">
              {{ t('students.lifecycleLogs') }}
            </h3>
            <div v-if="drawer.statusLogs.length > 0" class="space-y-2">
              <div
                v-for="log in drawer.statusLogs"
                :key="log.id"
                class="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-[12px]"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="font-semibold text-slate-800">
                    {{ log.fromStatus ? `${log.fromStatus} -> ${log.toStatus}` : log.toStatus }}
                  </span>
                  <span class="text-[11px] text-slate-500">
                    {{ formatDate(log.createdAt) }}
                  </span>
                </div>
                <p class="mt-0.5 text-[11px] text-slate-600">
                  {{ log.triggerSource }}
                  <span v-if="log.reason"> - {{ log.reason }}</span>
                </p>
              </div>
            </div>
            <p v-else class="text-[12px] text-slate-500">
              {{ t('students.noLogs') }}
            </p>
          </section>
      </template>
    </div>
  </DreamBottomSheet>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { DreamBottomSheet, DreamButton } from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  getStudentDrawer,
  getStudentRoleVisibility,
  updateStudentNote,
  type StudentDrawerDto,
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

const { t } = useI18n();
const loading = ref(false);
const savingNote = ref(false);
const drawerError = ref('');
const noteFieldErrors = ref<Record<string, string>>({});
const noteFeedback = ref('');
const drawer = ref<StudentDrawerDto | null>(null);
const noteDraft = ref('');

const visibility = computed(() => getStudentRoleVisibility(props.role));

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
  if (!drawer.value || !props.studentId) {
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
