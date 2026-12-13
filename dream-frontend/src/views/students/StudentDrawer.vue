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
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-[13px] font-bold text-slate-900">
              {{ t('students.profileSummary') }}
            </h3>
            <div class="flex flex-wrap items-center gap-1.5">
              <DreamButton
                v-if="props.role !== 'teacher' && !isArchived"
                variant="compact-pill"
                tone="indigo"
                data-testid="drawer-availability-board-btn"
                @click="goToAvailabilityBoard"
              >
                {{ t('calendar.availabilityBoardLink') }}
              </DreamButton>
              <DreamButton
                v-if="canEnterDeductions"
                variant="compact-pill"
                tone="rose"
                data-testid="drawer-deduction-entry-btn"
                @click="goToDeductions"
              >
                {{ t('deductions.entryFromStudent') }}
              </DreamButton>
              <DreamButton
                v-if="visibility.canEditContactInfo && !isArchived && !editingContact"
                variant="compact-pill"
                tone="indigo"
                data-testid="drawer-edit-contact-btn"
                @click="startContactEdit"
              >
                {{ t('students.quickEditContactBtn') }}
              </DreamButton>
            </div>
          </div>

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

            <template v-if="visibility.canSeeContactInfo && !editingContact">
              <div class="col-span-2">
                <dt class="text-slate-600 font-medium">{{ t('students.fields.contactInfo') }}</dt>
                <dd class="mt-0.5 flex flex-wrap items-center justify-between gap-2">
                  <span
                    data-testid="drawer-contact-info-value"
                    class="break-all font-semibold text-slate-900"
                  >
                    {{ resolvedContact || '-' }}
                  </span>
                  <DreamButton
                    v-if="resolvedContact"
                    variant="compact-pill"
                    tone="neutral"
                    data-testid="drawer-copy-contact-btn"
                    @click="handleCopyContact"
                  >
                    {{ contactCopied ? t('students.contactCopied') : t('students.copyContact') }}
                  </DreamButton>
                </dd>
              </div>

              <div class="col-span-2">
                <dt class="text-slate-600 font-medium">{{ t('students.classinQr') }}</dt>
                <dd class="mt-1 flex items-center gap-2.5">
                  <template v-if="currentClassinQrKey">
                    <button
                      v-if="qrPreviewUrl"
                      type="button"
                      data-testid="drawer-qr-thumbnail-btn"
                      class="h-12 w-12 shrink-0 cursor-pointer overflow-hidden rounded-xl border border-slate-200 bg-white p-0.5 transition hover:border-indigo-400"
                      :title="t('common.clickToZoom')"
                      :aria-label="t('common.clickToZoom')"
                      @click="openQrLightbox"
                    >
                      <img
                        :src="qrPreviewUrl"
                        :alt="t('students.classinQr')"
                        class="h-full w-full object-contain"
                      />
                    </button>
                    <DreamButton
                      variant="compact-pill"
                      tone="indigo"
                      data-testid="drawer-view-qr-btn"
                      @click="openQrLightbox"
                    >
                      {{ t('students.viewClassinQr') }}
                    </DreamButton>
                  </template>
                  <span v-else class="font-medium text-slate-600">
                    {{ t('students.classinQrEmpty') }}
                  </span>
                </dd>
              </div>
            </template>
          </dl>

          <p v-if="contactFeedback" class="text-[12px] font-semibold text-emerald-700">
            {{ contactFeedback }}
          </p>

          <!-- Inline Quick Contact & ClassIn QR Editor -->
          <div
            v-if="visibility.canEditContactInfo && !isArchived && editingContact"
            class="space-y-3 rounded-xl border border-slate-200 bg-white p-3"
          >
            <DreamFormInput
              v-model="contactDraft.contactInfo"
              name="contactInfo"
              data-testid="drawer-contact-info-input"
              required
              :maxlength="64"
              :label="t('students.fields.contactInfo')"
              :placeholder="t('students.contactInfoPlaceholder')"
              :error="contactFieldErrors.contactInfo"
            />

            <StudentClassinQrField
              v-model="contactDraft.classinQrKey"
              :student-id="drawer.profile.id"
              input-id="drawer-classin-qr-upload"
              test-id-prefix="drawer-classin-qr"
              @uploading-change="uploadingQr = $event"
            />

            <div class="flex items-center justify-end gap-2">
              <DreamButton
                variant="secondary"
                :disabled="savingContact"
                @click="cancelContactEdit"
              >
                {{ t('common.cancel') }}
              </DreamButton>
              <DreamButton
                variant="primary"
                :loading="savingContact"
                :disabled="uploadingQr"
                data-testid="drawer-save-contact-btn"
                @click="handleSaveContact"
              >
                {{ savingContact ? t('common.saving') : t('common.save') }}
              </DreamButton>
            </div>
          </div>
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
    <!-- ClassIn QR Lightbox Modal -->
    <DreamModal
      v-model:visible="qrLightboxVisible"
      :title="t('students.classinQrPreviewTitle')"
      :subtitle="drawer?.profile.nickname || ''"
      :error-message="qrLightboxError"
    >
      <div class="flex flex-col items-center justify-center py-2">
        <p v-if="qrLightboxLoading" class="py-8 text-[13px] text-slate-600">
          {{ t('common.loading') }}
        </p>
        <img
          v-else-if="qrPreviewUrl"
          :src="qrPreviewUrl"
          :alt="t('students.classinQr')"
          class="max-h-64 w-auto rounded-xl border border-slate-200 object-contain"
        />
      </div>
      <template #footer>
        <DreamButton variant="secondary" @click="qrLightboxVisible = false">
          {{ t('common.close') }}
        </DreamButton>
      </template>
    </DreamModal>
  </DreamBottomSheet>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { DreamBottomSheet, DreamButton, DreamCard, DreamFormInput, DreamModal } from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  copyTextToClipboard,
  fetchStudentClassinQrReadUrl,
  resolveStudentContact,
  validateContactInfo,
} from '../../utils/studentContact';
import StudentClassinQrField from './StudentClassinQrField.vue';
import {
  getStudentDrawer,
  getStudentRoleVisibility,
  updateAdminStudent,
  updateMonitorStudent,
  updateParentStudent,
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
const router = useRouter();
const loading = ref(false);
const savingNote = ref(false);
const drawerError = ref('');
const noteFieldErrors = ref<Record<string, string>>({});
const noteFeedback = ref('');
const drawer = ref<StudentDrawerDto | null>(null);
const noteDraft = ref('');

const contactCopied = ref(false);
let copyResetTimer: ReturnType<typeof setTimeout> | null = null;
const editingContact = ref(false);
const savingContact = ref(false);
const uploadingQr = ref(false);
const contactFieldErrors = ref<Record<string, string>>({});
const contactFeedback = ref('');
const contactDraft = reactive({
  contactInfo: '',
  classinQrKey: null as string | null,
});

const qrPreviewUrl = ref('');
const qrLightboxVisible = ref(false);
const qrLightboxLoading = ref(false);
const qrLightboxError = ref('');

const visibility = computed(() => getStudentRoleVisibility(props.role));
const isArchived = computed(() => drawer.value?.profile.status === 'ARCHIVED');
const canEnterDeductions = computed(
  () => (props.role === 'admin' || props.role === 'monitor') && !isArchived.value
);
const resolvedContact = computed(() =>
  visibility.value.canSeeContactInfo ? resolveStudentContact(drawer.value?.profile) : ''
);
const currentClassinQrKey = computed<string | null>(() => {
  const profile = drawer.value?.profile;
  if (!visibility.value.canSeeContactInfo || !profile || !('classinQrKey' in profile)) {
    return null;
  }
  return profile.classinQrKey ?? null;
});

function goToAvailabilityBoard(): void {
  const studentProfileId = drawer.value?.profile.id;
  if (!studentProfileId) return;
  emit('close');
  void router.push({
    path: '/scheduling/availability',
    query: { studentProfileId },
  });
}

function goToDeductions(): void {
  const studentProfileId = drawer.value?.profile.id ?? props.studentId;
  if (!studentProfileId) return;
  const path = props.role === 'admin' ? '/admin/deductions' : '/monitor/deductions';
  emit('close');
  void router.push({
    path,
    query: { studentProfileId },
  });
}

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

async function refreshQrPreview() {
  const profile = drawer.value?.profile;
  const key = currentClassinQrKey.value;
  if (!profile || !key) {
    qrPreviewUrl.value = '';
    return;
  }
  try {
    qrPreviewUrl.value = await fetchStudentClassinQrReadUrl(key, profile.id);
  } catch {
    qrPreviewUrl.value = '';
  }
}

async function openQrLightbox() {
  const profile = drawer.value?.profile;
  const key = currentClassinQrKey.value;
  if (!profile || !key) return;
  qrLightboxError.value = '';
  qrLightboxVisible.value = true;
  if (qrPreviewUrl.value) return;
  qrLightboxLoading.value = true;
  try {
    qrPreviewUrl.value = await fetchStudentClassinQrReadUrl(key, profile.id);
  } catch (err) {
    qrLightboxError.value = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    qrLightboxLoading.value = false;
  }
}

async function handleCopyContact() {
  const text = resolvedContact.value;
  if (!text) return;
  const ok = await copyTextToClipboard(text);
  if (ok) {
    contactCopied.value = true;
    if (copyResetTimer) clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      contactCopied.value = false;
    }, 2000);
  }
}

function startContactEdit() {
  if (!drawer.value || isArchived.value) return;
  contactFieldErrors.value = {};
  contactFeedback.value = '';
  drawerError.value = '';
  contactDraft.contactInfo = resolvedContact.value;
  contactDraft.classinQrKey = currentClassinQrKey.value;
  editingContact.value = true;
}

function cancelContactEdit() {
  editingContact.value = false;
  contactFieldErrors.value = {};
}

async function handleSaveContact() {
  if (!drawer.value || !props.studentId || isArchived.value || props.role === 'teacher') {
    return;
  }
  const contactErr = validateContactInfo(contactDraft.contactInfo);
  if (contactErr) {
    const msg =
      contactErr === 'required'
        ? t('common.fieldRequired', { field: t('students.fields.contactInfo') })
        : t('students.validation.contactInfoLength');
    contactFieldErrors.value = { contactInfo: msg };
    drawerError.value = msg;
    return;
  }

  savingContact.value = true;
  drawerError.value = '';
  contactFieldErrors.value = {};
  contactFeedback.value = '';
  const payload = {
    contactInfo: contactDraft.contactInfo.trim(),
    classinQrKey: contactDraft.classinQrKey,
  };

  try {
    const updated =
      props.role === 'parent'
        ? await updateParentStudent(props.studentId, payload)
        : props.role === 'monitor'
          ? await updateMonitorStudent(props.studentId, payload)
          : await updateAdminStudent(props.studentId, payload);
    drawer.value = {
      ...drawer.value,
      profile: updated,
    };
    editingContact.value = false;
    contactFeedback.value = t('students.contactSaved');
    await refreshQrPreview();
    emit('updated');
  } catch (err) {
    const parsed = parseApiFormError(err, {
      contactInfo: t('students.fields.contactInfo'),
      classinQrKey: t('students.classinQr'),
    });
    contactFieldErrors.value = parsed.fieldErrors;
    drawerError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    savingContact.value = false;
  }
}

async function loadDrawer() {
  if (!props.visible || !props.studentId) {
    return;
  }
  loading.value = true;
  drawerError.value = '';
  noteFieldErrors.value = {};
  noteFeedback.value = '';
  contactFieldErrors.value = {};
  contactFeedback.value = '';
  editingContact.value = false;
  qrPreviewUrl.value = '';
  try {
    const data = await getStudentDrawer(props.role, props.studentId);
    drawer.value = data;
    noteDraft.value = data.profile.studentNote ?? '';
    await refreshQrPreview();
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

onBeforeUnmount(() => {
  if (copyResetTimer) {
    clearTimeout(copyResetTimer);
  }
});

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
