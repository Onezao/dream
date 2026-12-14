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

        <!-- M1E Courseware & Learning Progress (Read-only in Phase 4) -->
        <DreamCard
          variant="neutral"
          padding="p-4 space-y-2.5"
          data-testid="drawer-courseware-section"
        >
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-[13px] font-bold text-slate-900">
              {{ t('students.courseware.title') }}
            </h3>
            <div class="flex items-center gap-1.5">
              <span
                v-if="!coursewareLoadFailed"
                class="shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-slate-500"
                data-testid="drawer-courseware-count"
              >
                {{ t('students.courseware.count', { count: activeLearningProgress.length }) }}
              </span>
              <span
                class="inline-flex shrink-0 items-center rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-500"
              >
                {{ t('students.courseware.readOnly') }}
              </span>
            </div>
          </div>
          <p class="text-[11px] font-medium text-slate-600">
            {{ t('students.courseware.readOnlyHint') }}
          </p>

          <div v-if="coursewareLoading" class="py-3 text-center text-[12px] text-slate-500">
            {{ t('common.loading') }}
          </div>
          <template v-else>
            <p
              v-if="coursewareLoadFailed"
              class="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-center text-[12px] font-medium text-slate-500"
            >
              {{ t('students.courseware.loadFailed') }}
            </p>
            <div
              v-else-if="activeLearningProgress.length === 0"
              data-testid="drawer-courseware-empty"
              class="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-center text-[12px] font-medium text-slate-500"
            >
              {{ t('students.courseware.empty') }}
            </div>
            <div v-else class="space-y-2">
              <div
                v-for="item in activeLearningProgress"
                :key="item.id"
                data-testid="drawer-courseware-row"
                class="rounded-xl border border-slate-200/80 bg-white px-3 py-2.5"
              >
                <div class="flex items-start justify-between gap-2">
                  <p class="min-w-0 truncate text-[14px] font-bold text-slate-900">
                    {{ coursewareName(item.coursewareId) }}
                  </p>
                  <span
                    v-if="coursewareLevelName(item.currentLevelId)"
                    class="shrink-0 rounded-md border border-indigo-100 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-bold text-indigo-700"
                  >
                    {{ coursewareLevelName(item.currentLevelId) }}
                  </span>
                </div>
                <div class="mt-2 rounded-lg bg-slate-50/80 px-2.5 py-1.5 text-[12px] leading-relaxed">
                  <span class="font-semibold text-slate-500">
                    {{ t('students.courseware.processNoteLabel') }}
                  </span>
                  <span
                    v-if="flattenNoteText(item.processNote) === ''"
                    class="font-medium text-slate-500"
                  >
                    {{ t('students.courseware.noProcessNote') }}
                  </span>
                  <template v-else>
                    <p
                      class="font-medium text-slate-800"
                      :class="
                        expandedProcessNotes[item.id]
                          ? 'whitespace-pre-line break-words'
                          : 'line-clamp-2 break-words'
                      "
                    >
                      {{
                        expandedProcessNotes[item.id]
                          ? item.processNote.trim()
                          : buildNotePreview(item.processNote)
                      }}
                    </p>
                    <button
                      v-if="isProcessNoteExpandable(item.processNote)"
                      type="button"
                      class="mt-1 inline-flex items-center gap-0.5 text-[12px] font-bold text-indigo-600 transition hover:text-indigo-700"
                      :data-testid="`drawer-courseware-note-toggle-${item.id}`"
                      @click="toggleProcessNote(item.id)"
                    >
                      {{
                        expandedProcessNotes[item.id]
                          ? t('students.collapseNote')
                          : t('students.expandNote')
                      }}
                    </button>
                  </template>
                </div>
              </div>
            </div>
          </template>
        </DreamCard>

        <!-- Optimistic-Locked Student Note (folded read-only + inline edit) -->
        <DreamCard variant="neutral" padding="p-4 space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-[13px] font-bold text-slate-900">
              {{ t('students.studentNote') }}
            </h3>
            <div class="flex items-center gap-2">
              <span
                v-if="editingNote"
                data-testid="drawer-note-counter"
                class="text-[11px] font-semibold text-slate-600"
              >
                {{ t('students.noteCount', { count: noteDraft.length }) }}
              </span>
              <DreamButton
                v-if="!editingNote && !isArchived"
                variant="compact-pill"
                tone="indigo"
                data-testid="drawer-edit-note-btn"
                @click="startNoteEdit"
              >
                {{ t('students.editNote') }}
              </DreamButton>
              <span
                v-else-if="isArchived"
                class="inline-flex shrink-0 items-center rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-500"
              >
                {{ t('students.readOnly') }}
              </span>
            </div>
          </div>
          <p class="text-[11px] font-medium text-slate-600">
            {{ isArchived ? t('students.archivedReadonlyHint') : t('students.noteEnglishHint') }}
          </p>

          <template v-if="editingNote && !isArchived">
            <DreamFormTextarea
              v-model="noteDraft"
              :label="t('students.studentNote')"
              :maxlength="3000"
              :rows="5"
              :show-count="false"
              :error="noteFieldErrors.studentNote || noteFieldErrors.note || ''"
              :placeholder="t('students.notePlaceholder')"
              data-testid="drawer-note-textarea"
            />
            <div class="flex items-center justify-end gap-2">
              <DreamButton variant="secondary" :disabled="savingNote" @click="cancelNoteEdit">
                {{ t('students.cancelEditNote') }}
              </DreamButton>
              <DreamButton
                variant="primary"
                :loading="savingNote"
                data-testid="drawer-save-note-btn"
                @click="handleSaveNote"
              >
                {{ savingNote ? t('common.saving') : t('common.save') }}
              </DreamButton>
            </div>
          </template>

          <template v-else>
            <div class="rounded-xl border border-slate-200/80 bg-white px-3 py-2.5">
              <p
                v-if="savedNote === ''"
                class="text-[14px] font-medium text-slate-500"
                data-testid="drawer-note-empty"
              >
                {{ t('students.noteEmpty') }}
              </p>
              <template v-else>
                <p
                  data-testid="drawer-note-preview"
                  class="break-words text-[14px] font-medium text-slate-800"
                  :class="noteExpanded ? 'whitespace-pre-line' : 'line-clamp-2'"
                >
                  {{ noteExpanded ? savedNote : notePreview }}
                </p>
                <button
                  v-if="noteExpandable"
                  type="button"
                  data-testid="drawer-note-toggle"
                  class="mt-1 inline-flex items-center gap-0.5 text-[12px] font-bold text-indigo-600 transition hover:text-indigo-700"
                  @click="noteExpanded = !noteExpanded"
                >
                  {{ noteExpanded ? t('students.collapseNote') : t('students.expandNote') }}
                </button>
              </template>
            </div>
            <div class="flex items-center justify-between gap-2">
              <span v-if="noteFeedback" class="text-[12px] font-semibold text-emerald-700">
                {{ noteFeedback }}
              </span>
              <span v-else class="text-[11px] font-medium text-slate-600">
                v{{ drawer.profile.noteVersion }}
              </span>
            </div>
          </template>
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
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamFormInput,
  DreamFormTextarea,
  DreamModal,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  copyTextToClipboard,
  fetchStudentClassinQrReadUrl,
  resolveStudentContact,
  validateContactInfo,
} from '../../utils/studentContact';
import StudentClassinQrField from './StudentClassinQrField.vue';
import {
  listCoursewareLevels,
  listCoursewares,
  listLearningProgress,
  type CoursewareDto,
  type LearningProgressDto,
} from '../../api/classesCourseware';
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

const { t, te, locale } = useI18n();
const router = useRouter();
const loading = ref(false);
const savingNote = ref(false);
const drawerError = ref('');
const noteFieldErrors = ref<Record<string, string>>({});
const noteFeedback = ref('');
const drawer = ref<StudentDrawerDto | null>(null);
const noteDraft = ref('');
const editingNote = ref(false);
const noteExpanded = ref(false);

const learningProgress = ref<LearningProgressDto[]>([]);
const coursewareCatalog = ref<CoursewareDto[]>([]);
const coursewareLevelNames = ref<Record<string, string>>({});
const coursewareLoading = ref(false);
const coursewareLoadFailed = ref(false);
const expandedProcessNotes = ref<Record<string, boolean>>({});
let loadGeneration = 0;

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

const savedNote = computed(() => (drawer.value?.profile.studentNote ?? '').trim());
const notePreview = computed(() => buildNotePreview(savedNote.value));
const noteExpandable = computed(() => isTextExpandable(savedNote.value));
const activeLearningProgress = computed(() =>
  learningProgress.value.filter((item) => item.status !== 'REMOVED').slice(0, 6)
);

function flattenNoteText(text: string | null | undefined): string {
  return String(text ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* Drawer/file previews: flatten line breaks first, then cap at 64 chars. */
function buildNotePreview(text: string | null | undefined, max = 64): string {
  const flat = flattenNoteText(text);
  return flat.length > max ? `${flat.slice(0, max).trim()}…` : flat;
}

function isTextExpandable(text: string | null | undefined, max = 64): boolean {
  const raw = String(text ?? '').trim();
  return raw.length > max || /[\r\n]/.test(raw);
}

/* Process notes may wrap past two lines well below 64 CJK chars, so expand earlier. */
function isProcessNoteExpandable(text: string | null | undefined): boolean {
  const raw = String(text ?? '').trim();
  return raw.length > 32 || /[\r\n]/.test(raw);
}

function coursewareName(coursewareId: string): string {
  const courseware = coursewareCatalog.value.find((item) => item.id === coursewareId);
  if (!courseware) {
    return t('students.courseware.unknownCourseware');
  }
  const isZh = locale.value.toLowerCase().startsWith('zh');
  const preferred = isZh ? courseware.nameZh : courseware.nameEn;
  const fallback = isZh ? courseware.nameEn : courseware.nameZh;
  return (
    preferred?.trim() ||
    fallback?.trim() ||
    t('students.courseware.unknownCourseware')
  );
}

function coursewareLevelName(levelId: string | null): string {
  if (!levelId) return '';
  return coursewareLevelNames.value[levelId] ?? '';
}

function toggleProcessNote(progressId: string): void {
  expandedProcessNotes.value = {
    ...expandedProcessNotes.value,
    [progressId]: !expandedProcessNotes.value[progressId],
  };
}

function resetCoursewareState(): void {
  learningProgress.value = [];
  coursewareCatalog.value = [];
  coursewareLevelNames.value = {};
  coursewareLoadFailed.value = false;
  coursewareLoading.value = false;
  expandedProcessNotes.value = {};
}

function isCurrentLoad(generation: number, studentId: string): boolean {
  return generation === loadGeneration && props.studentId === studentId;
}

async function loadCoursewareSection(studentId: string, generation = loadGeneration): Promise<void> {
  if (!isCurrentLoad(generation, studentId)) return;
  coursewareLoading.value = true;
  coursewareLoadFailed.value = false;
  expandedProcessNotes.value = {};
  try {
    const [progress, catalog] = await Promise.all([
      listLearningProgress('STUDENT', studentId),
      listCoursewares('ACTIVE'),
    ]);
    if (!isCurrentLoad(generation, studentId)) return;
    learningProgress.value = progress.filter((item) => item.status !== 'REMOVED').slice(0, 6);
    coursewareCatalog.value = catalog;

    const boundCoursewareIds = Array.from(
      new Set(learningProgress.value.map((item) => item.coursewareId))
    ).slice(0, 6);
    if (boundCoursewareIds.length === 0) {
      coursewareLevelNames.value = {};
      return;
    }

    const levelLists = await Promise.all(
      boundCoursewareIds.map((coursewareId) =>
        listCoursewareLevels(coursewareId, false).catch(() => [])
      )
    );
    if (!isCurrentLoad(generation, studentId)) return;
    const levelNameMap: Record<string, string> = {};
    for (const levels of levelLists) {
      for (const level of levels) {
        levelNameMap[level.id] = level.nameEn;
      }
    }
    coursewareLevelNames.value = levelNameMap;
  } catch {
    if (!isCurrentLoad(generation, studentId)) return;
    learningProgress.value = [];
    coursewareCatalog.value = [];
    coursewareLevelNames.value = {};
    coursewareLoadFailed.value = true;
  } finally {
    if (isCurrentLoad(generation, studentId)) {
      coursewareLoading.value = false;
    }
  }
}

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

async function refreshQrPreview(generation = loadGeneration) {
  const profile = drawer.value?.profile;
  const key = currentClassinQrKey.value;
  if (!profile || !key) {
    if (generation === loadGeneration) {
      qrPreviewUrl.value = '';
    }
    return;
  }
  try {
    const url = await fetchStudentClassinQrReadUrl(key, profile.id);
    if (generation !== loadGeneration) return;
    qrPreviewUrl.value = url;
  } catch {
    if (generation !== loadGeneration) return;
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
  const requestedStudentId: string = props.studentId;
  const generation = ++loadGeneration;
  loading.value = true;
  savingNote.value = false;
  drawerError.value = '';
  noteFieldErrors.value = {};
  noteFeedback.value = '';
  contactFieldErrors.value = {};
  contactFeedback.value = '';
  editingContact.value = false;
  editingNote.value = false;
  noteExpanded.value = false;
  resetCoursewareState();
  qrPreviewUrl.value = '';
  try {
    const data = await getStudentDrawer(props.role, requestedStudentId);
    if (!isCurrentLoad(generation, requestedStudentId)) return;
    drawer.value = data;
    noteDraft.value = data.profile.studentNote ?? '';
    // Courseware is an async enhancement; never block the drawer bootstrap on it.
    void loadCoursewareSection(requestedStudentId, generation);
    await refreshQrPreview(generation);
  } catch (err) {
    if (!isCurrentLoad(generation, requestedStudentId)) return;
    const parsed = parseApiFormError(err);
    drawerError.value = parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  } finally {
    if (generation === loadGeneration) {
      loading.value = false;
    }
  }
}

function startNoteEdit(): void {
  if (!drawer.value || isArchived.value) return;
  noteFieldErrors.value = {};
  noteFeedback.value = '';
  drawerError.value = '';
  noteDraft.value = drawer.value.profile.studentNote ?? '';
  editingNote.value = true;
}

function cancelNoteEdit(): void {
  editingNote.value = false;
  noteExpanded.value = false;
  noteFieldErrors.value = {};
  noteDraft.value = drawer.value?.profile.studentNote ?? '';
}

async function handleSaveNote() {
  if (!drawer.value || !props.studentId || isArchived.value) {
    return;
  }
  const requestedStudentId: string = props.studentId;
  const generation = loadGeneration;
  if (noteDraft.value.length > 3000) {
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
      requestedStudentId,
      noteDraft.value,
      drawer.value.profile.noteVersion
    );
    if (!isCurrentLoad(generation, requestedStudentId)) return;
    drawer.value = {
      ...drawer.value,
      profile: updated,
    };
    editingNote.value = false;
    noteExpanded.value = false;
    noteDraft.value = savedNote.value;
    noteFeedback.value = t('students.noteSaved');
    emit('updated');
  } catch (err) {
    if (!isCurrentLoad(generation, requestedStudentId)) return;
    const parsed = parseApiFormError(err, {
      studentNote: t('students.studentNote'),
      note: t('students.studentNote'),
    });
    noteFieldErrors.value = parsed.fieldErrors;
    drawerError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    if (isCurrentLoad(generation, requestedStudentId)) {
      savingNote.value = false;
    }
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
