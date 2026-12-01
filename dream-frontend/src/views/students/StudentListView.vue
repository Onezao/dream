<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="max-w-3xl mx-auto px-4 py-4 pb-12 space-y-4">
    <!-- Top Action Bar -->
    <section class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-[18px] font-bold text-slate-900">
          {{ t('students.pageTitle') }}
        </h1>
        <p class="text-[12px] text-slate-500">
          {{ t(`students.roleSubtitle.${role}`) }}
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          v-if="visibility.canSelfClaim"
          type="button"
          class="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-[12px] font-semibold text-indigo-700 hover:bg-indigo-100"
          @click="openSelfClaimModal"
        >
          {{ t('students.selfClaimBtn') }}
        </button>

        <button
          v-if="visibility.canCreateOfficial"
          type="button"
          class="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-[12px] font-semibold text-white hover:bg-indigo-700"
          @click="openCreateOfficialModal"
        >
          {{ t('students.createOfficialBtn') }}
        </button>

        <button
          v-if="visibility.canCreateTrial"
          type="button"
          class="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-[12px] font-semibold text-white hover:bg-indigo-700"
          @click="openCreateTrialModal"
        >
          {{ t('students.createTrialBtn') }}
        </button>
      </div>
    </section>

    <!-- Parent Archived Filter -->
    <section v-if="role === 'parent'" class="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-2.5">
      <span class="text-[12px] font-medium text-slate-700">
        {{ t('students.includeArchived') }}
      </span>
      <input
        v-model="includeArchived"
        type="checkbox"
        class="h-4 w-4 rounded border-slate-300 text-indigo-600"
        @change="loadStudents"
      />
    </section>

    <!-- Admin 4-Segment Trial Tabs -->
    <section v-if="role === 'admin'" class="grid grid-cols-2 sm:grid-cols-4 gap-2">
      <button
        v-for="seg in adminSegmentTabs"
        :key="seg.key"
        type="button"
        :class="[
          'rounded-xl border px-3 py-2 text-left transition-colors',
          activeAdminTab === seg.key
            ? 'border-indigo-500 bg-indigo-50 text-indigo-800'
            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
        ]"
        @click="activeAdminTab = seg.key"
      >
        <div class="text-[11px] font-medium">{{ seg.label }}</div>
        <div class="text-[16px] font-bold">{{ seg.count }}</div>
      </button>
    </section>

    <!-- Error Banner -->
    <div v-if="errorMessage" class="rounded-xl bg-rose-50 p-3 text-[12px] text-rose-700">
      {{ errorMessage }}
    </div>

    <!-- Student List -->
    <section class="space-y-2.5">
      <div v-if="loading" class="rounded-xl border border-slate-200 bg-white py-10 text-center text-[13px] text-slate-500">
        {{ t('common.loading') }}
      </div>

      <div
        v-else-if="displayedStudents.length === 0"
        class="rounded-xl border border-dashed border-slate-300 bg-white py-10 text-center text-[13px] text-slate-500"
      >
        {{ t('students.emptyList') }}
      </div>

      <article
        v-for="student in displayedStudents"
        :key="student.id"
        class="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5"
      >
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0 space-y-0.5">
            <div class="flex items-center gap-2">
              <h3 class="text-[15px] font-bold text-slate-900">
                {{ student.nickname }}
              </h3>
              <span
                :class="[
                  'rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                  student.status === 'ACTIVE'
                    ? 'bg-emerald-50 text-emerald-700'
                    : student.status === 'UNBOUND'
                      ? 'bg-amber-50 text-amber-800'
                      : 'bg-slate-100 text-slate-600',
                ]"
              >
                {{ t(`students.status.${student.status}`) }}
              </span>
            </div>
            <p class="text-[12px] text-slate-600">
              {{ t('students.fields.age') }}: {{ student.age }}
              <span v-if="visibility.canSeeRealName && 'realName' in student && student.realName">
                · {{ student.realName }}
              </span>
              <span v-if="visibility.canSeeTrialContact && 'trialContact' in student && student.trialContact">
                · {{ student.trialContact }}
              </span>
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              class="rounded-lg border border-slate-200 px-2.5 py-1 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
              @click="openDrawer(student.id)"
            >
              {{ t('students.openDrawer') }}
            </button>

            <button
              v-if="role === 'parent' && student.status === 'ACTIVE'"
              type="button"
              class="rounded-lg border border-slate-200 px-2.5 py-1 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
              @click="openEditOfficialModal(student as ParentStudentDto)"
            >
              {{ t('common.edit') }}
            </button>

            <button
              v-if="visibility.canClaimByEmail && student.status === 'UNBOUND'"
              type="button"
              class="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[12px] font-semibold text-indigo-700 hover:bg-indigo-100"
              @click="openClaimByEmailModal(student.id)"
            >
              {{ t('students.claimByEmailBtn') }}
            </button>

            <button
              v-if="(role === 'parent' || role === 'monitor' || role === 'admin') && student.status !== 'ARCHIVED'"
              type="button"
              class="rounded-lg border border-amber-200 px-2.5 py-1 text-[12px] font-medium text-amber-700 hover:bg-amber-50"
              @click="handleArchive(student.id)"
            >
              {{ t('students.archiveBtn') }}
            </button>

            <button
              v-if="(role === 'parent' || role === 'monitor' || role === 'admin') && student.status === 'ARCHIVED'"
              type="button"
              class="rounded-lg border border-emerald-200 px-2.5 py-1 text-[12px] font-medium text-emerald-700 hover:bg-emerald-50"
              @click="handleReactivate(student.id)"
            >
              {{ t('students.reactivateBtn') }}
            </button>

            <button
              v-if="role === 'parent'"
              type="button"
              class="rounded-lg border border-rose-200 px-2.5 py-1 text-[12px] font-medium text-rose-700 hover:bg-rose-50"
              @click="handleDelete(student.id)"
            >
              {{ t('common.delete') }}
            </button>
          </div>
        </div>
      </article>
    </section>

    <!-- Create / Edit Official Student Bottom Sheet (Parent) -->
    <DreamBottomSheet
      v-model:visible="officialModalVisible"
      body-tone="muted"
      :title="editingStudentId ? t('students.editOfficialTitle') : t('students.createOfficialTitle')"
      :error-message="officialModalError"
    >
      <div class="space-y-4">
        <section class="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3.5">
          <DreamFormInput
            v-model="officialForm.realName"
            required
            :label="t('students.fields.realName')"
            :error="officialFieldErrors.realName"
          />

          <template v-if="!editingStudentId">
            <div class="grid grid-cols-3 gap-2.5">
              <div class="col-span-2">
                <DreamFormInput
                  v-model="officialForm.englishName"
                  required
                  :label="t('students.fields.englishName')"
                  :error="officialFieldErrors.englishName"
                />
              </div>
              <div>
                <DreamFormInput
                  v-model="officialForm.surnameInitial"
                  required
                  :maxlength="1"
                  :label="t('students.fields.surnameInitial')"
                  :error="officialFieldErrors.surnameInitial"
                />
              </div>
            </div>
            <div class="grid grid-cols-2 gap-2.5">
              <DreamFormInput
                v-model="officialForm.nicknameSuffix"
                :maxlength="2"
                :label="t('students.fields.nicknameSuffix')"
                :error="officialFieldErrors.nicknameSuffix"
              />
              <DreamFormInput
                v-model="officialForm.age"
                type="number"
                inputmode="numeric"
                required
                :label="t('students.fields.age')"
                :error="officialFieldErrors.age"
              />
            </div>

            <div class="flex items-center justify-between rounded-xl border border-slate-200/80 bg-slate-50 px-3.5 py-2.5">
              <span class="text-[12px] font-medium text-slate-700">
                {{ previewCanonicalNickname || '-' }}
              </span>
              <button
                type="button"
                class="text-[12px] font-semibold text-indigo-600 hover:underline"
                @click="handleCheckNickname"
              >
                {{ t('students.checkNickname') }}
              </button>
            </div>
            <p
              v-if="nicknameCheckResult"
              class="px-0.5 text-[12px] font-medium"
              :class="nicknameCheckResult.available ? 'text-emerald-700' : 'text-amber-700'"
            >
              {{ nicknameCheckResult.available ? t('students.nicknameAvailable') : t('students.nicknameTaken', { suggestions: nicknameCheckResult.suggestions.join(', ') }) }}
            </p>
          </template>

          <DreamFormInput
            v-else
            v-model="officialForm.age"
            type="number"
            inputmode="numeric"
            required
            :label="t('students.fields.age')"
            :error="officialFieldErrors.age"
          />
        </section>
      </div>

      <template #footer>
        <div class="flex gap-2.5">
          <DreamButton variant="secondary" class="flex-1" @click="officialModalVisible = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton variant="primary" class="flex-[2]" :loading="savingOfficial" @click="submitOfficialModal">
            {{ t('common.save') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Self-Claim Modal (Parent) -->
    <DreamModal
      v-model:visible="selfClaimModalVisible"
      :title="t('students.selfClaimTitle')"
      :error-message="selfClaimModalError"
    >
      <div class="space-y-3">
        <DreamFormInput
          v-model="selfClaimForm.nickname"
          required
          :label="t('students.fields.nickname')"
          :error="selfClaimFieldErrors.nickname"
        />
        <DreamFormInput
          v-model="selfClaimForm.contactLast4"
          required
          :maxlength="4"
          :label="t('students.fields.contactLast4')"
          :error="selfClaimFieldErrors.contactLast4"
        />
        <div v-if="selfClaimPreview" class="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-[12px] font-medium text-emerald-800">
          {{ selfClaimPreview.nickname }} · {{ selfClaimPreview.age }}
        </div>
      </div>

      <template #footer>
        <DreamButton variant="secondary" @click="selfClaimModalVisible = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton variant="secondary" :loading="previewingSelfClaim" @click="handlePreviewSelfClaim">
          {{ t('students.previewClaim') }}
        </DreamButton>
        <DreamButton variant="primary" :loading="savingSelfClaim" @click="handleConfirmSelfClaim">
          {{ t('students.confirmClaim') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Create Trial Modal (Monitor / Admin) -->
    <DreamModal
      v-model:visible="trialModalVisible"
      :title="t('students.createTrialTitle')"
      :error-message="trialModalError"
    >
      <div class="space-y-3">
        <DreamFormInput
          v-model="trialForm.canonicalNickname"
          required
          :label="t('students.fields.nickname')"
          :error="trialFieldErrors.canonicalNickname"
        />
        <DreamFormInput
          v-model="trialForm.trialContact"
          required
          :label="t('students.fields.trialContact')"
          :error="trialFieldErrors.trialContact"
        />
      </div>

      <template #footer>
        <DreamButton variant="secondary" @click="trialModalVisible = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton variant="primary" :loading="savingTrial" @click="submitTrialModal">
          {{ t('common.save') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Claim By Email Modal (Monitor / Admin) -->
    <DreamModal
      v-model:visible="claimEmailModalVisible"
      :title="t('students.claimByEmailTitle')"
      :error-message="claimEmailModalError"
    >
      <DreamFormInput
        v-model="claimEmailTarget.email"
        required
        :label="t('students.fields.parentEmail')"
        :error="claimEmailFieldErrors.email"
      />

      <template #footer>
        <DreamButton variant="secondary" @click="claimEmailModalVisible = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton variant="primary" :loading="savingClaimEmail" @click="submitClaimByEmail">
          {{ t('students.confirmClaim') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Student Drawer -->
    <StudentDrawer
      :visible="drawerVisible"
      :role="role"
      :student-id="drawerStudentId"
      @close="drawerVisible = false"
      @updated="loadStudents"
    />
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { DreamBottomSheet, DreamButton, DreamFormInput, DreamModal } from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import StudentDrawer from './StudentDrawer.vue';
import {
  archiveStudent,
  checkNicknameAvailability,
  claimByEmail,
  confirmSelfClaim,
  createAdminTrialStudent,
  createMonitorTrialStudent,
  createParentStudent,
  deleteParentStudent,
  getStudentRoleVisibility,
  listAdminTrialSegments,
  listMonitorTrialStudents,
  listParentStudents,
  listTeacherStudents,
  previewSelfClaim,
  reactivateStudent,
  updateParentStudent,
  type AdminTrialSegmentsDto,
  type NicknameAvailabilityDto,
  type ParentStudentDto,
  type RoleScopedStudentDto,
  type SelfClaimPreviewDto,
  type StudentRole,
} from '../../api/students';

const { t } = useI18n();
const route = useRoute();

const role = computed<StudentRole>(() => {
  const path = route.path;
  if (path.startsWith('/admin/')) return 'admin';
  if (path.startsWith('/monitor/')) return 'monitor';
  if (path.startsWith('/teacher/')) return 'teacher';
  return 'parent';
});

const visibility = computed(() => getStudentRoleVisibility(role.value));

const loading = ref(false);
const errorMessage = ref('');
const includeArchived = ref(false);
const students = ref<RoleScopedStudentDto[]>([]);
const adminSegments = ref<AdminTrialSegmentsDto>({
  pendingClaim: [],
  inTrial: [],
  converted: [],
  archived: [],
});
const activeAdminTab = ref<keyof AdminTrialSegmentsDto>('pendingClaim');

const drawerVisible = ref(false);
const drawerStudentId = ref<string | null>(null);

const officialModalVisible = ref(false);
const savingOfficial = ref(false);
const officialModalError = ref('');
const officialFieldErrors = ref<Record<string, string>>({});
const editingStudentId = ref<string | null>(null);
const nicknameCheckResult = ref<NicknameAvailabilityDto | null>(null);
const officialForm = reactive({
  realName: '',
  englishName: '',
  surnameInitial: '',
  nicknameSuffix: '',
  age: 8,
});

const selfClaimModalVisible = ref(false);
const previewingSelfClaim = ref(false);
const savingSelfClaim = ref(false);
const selfClaimModalError = ref('');
const selfClaimFieldErrors = ref<Record<string, string>>({});
const selfClaimPreview = ref<SelfClaimPreviewDto | null>(null);
const selfClaimForm = reactive({ nickname: '', contactLast4: '' });

const trialModalVisible = ref(false);
const savingTrial = ref(false);
const trialModalError = ref('');
const trialFieldErrors = ref<Record<string, string>>({});
const trialForm = reactive({ canonicalNickname: '', trialContact: '' });

const claimEmailModalVisible = ref(false);
const savingClaimEmail = ref(false);
const claimEmailModalError = ref('');
const claimEmailFieldErrors = ref<Record<string, string>>({});
const claimEmailTarget = reactive({ studentId: '', email: '' });

const previewCanonicalNickname = computed(() => {
  if (!officialForm.englishName || !officialForm.surnameInitial || !officialForm.age) {
    return '';
  }
  return `${officialForm.englishName.trim()}${officialForm.surnameInitial.trim().toUpperCase()}${officialForm.nicknameSuffix.trim().toLowerCase()}${officialForm.age}`;
});

const adminSegmentTabs = computed(() => [
  { key: 'pendingClaim' as const, label: t('students.tabs.pendingClaim'), count: adminSegments.value.pendingClaim.length },
  { key: 'inTrial' as const, label: t('students.tabs.inTrial'), count: adminSegments.value.inTrial.length },
  { key: 'converted' as const, label: t('students.tabs.converted'), count: adminSegments.value.converted.length },
  { key: 'archived' as const, label: t('students.tabs.archived'), count: adminSegments.value.archived.length },
]);

const displayedStudents = computed<RoleScopedStudentDto[]>(() => {
  if (role.value === 'admin') {
    return adminSegments.value[activeAdminTab.value] ?? [];
  }
  return students.value;
});

async function loadStudents() {
  loading.value = true;
  errorMessage.value = '';
  try {
    if (role.value === 'parent') {
      students.value = await listParentStudents(includeArchived.value);
    } else if (role.value === 'monitor') {
      students.value = await listMonitorTrialStudents();
    } else if (role.value === 'teacher') {
      students.value = await listTeacherStudents();
    } else {
      adminSegments.value = await listAdminTrialSegments();
    }
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    loading.value = false;
  }
}

function openDrawer(id: string) {
  drawerStudentId.value = id;
  drawerVisible.value = true;
}

function openCreateOfficialModal() {
  editingStudentId.value = null;
  nicknameCheckResult.value = null;
  officialModalError.value = '';
  officialFieldErrors.value = {};
  officialForm.realName = '';
  officialForm.englishName = '';
  officialForm.surnameInitial = '';
  officialForm.nicknameSuffix = '';
  officialForm.age = 8;
  officialModalVisible.value = true;
}

function openEditOfficialModal(student: ParentStudentDto) {
  editingStudentId.value = student.id;
  nicknameCheckResult.value = null;
  officialModalError.value = '';
  officialFieldErrors.value = {};
  officialForm.realName = student.realName;
  officialForm.age = student.age;
  officialModalVisible.value = true;
}

async function handleCheckNickname() {
  if (!previewCanonicalNickname.value) return;
  officialModalError.value = '';
  try {
    nicknameCheckResult.value = await checkNicknameAvailability(previewCanonicalNickname.value);
  } catch (err) {
    const parsed = parseApiFormError(err);
    officialModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  }
}

function validateOfficialForm(): boolean {
  const errors: Record<string, string> = {};
  if (!officialForm.realName.trim()) {
    errors.realName = t('common.fieldRequired', { field: t('students.fields.realName') });
  }
  if (!editingStudentId.value) {
    if (!officialForm.englishName.trim()) {
      errors.englishName = t('common.fieldRequired', { field: t('students.fields.englishName') });
    }
    if (!officialForm.surnameInitial.trim()) {
      errors.surnameInitial = t('common.fieldRequired', { field: t('students.fields.surnameInitial') });
    }
  }
  const ageNum = Number(officialForm.age);
  if (!Number.isFinite(ageNum) || ageNum < 1 || ageNum > 99) {
    errors.age = t('students.validation.ageRange');
  }
  officialFieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    officialModalError.value = firstError;
    return false;
  }
  officialModalError.value = '';
  return true;
}

async function submitOfficialModal() {
  if (!validateOfficialForm()) return;
  savingOfficial.value = true;
  officialModalError.value = '';
  officialFieldErrors.value = {};
  try {
    if (editingStudentId.value) {
      await updateParentStudent(editingStudentId.value, {
        realName: officialForm.realName.trim(),
        age: Number(officialForm.age),
      });
    } else {
      await createParentStudent({
        realName: officialForm.realName.trim(),
        englishName: officialForm.englishName.trim(),
        surnameInitial: officialForm.surnameInitial.trim(),
        nicknameSuffix: officialForm.nicknameSuffix.trim(),
        age: Number(officialForm.age),
      });
    }
    officialModalVisible.value = false;
    await loadStudents();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      realName: t('students.fields.realName'),
      englishName: t('students.fields.englishName'),
      surnameInitial: t('students.fields.surnameInitial'),
      nicknameSuffix: t('students.fields.nicknameSuffix'),
      age: t('students.fields.age'),
    });
    officialFieldErrors.value = parsed.fieldErrors;
    officialModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    savingOfficial.value = false;
  }
}

function openSelfClaimModal() {
  selfClaimPreview.value = null;
  selfClaimModalError.value = '';
  selfClaimFieldErrors.value = {};
  selfClaimForm.nickname = '';
  selfClaimForm.contactLast4 = '';
  selfClaimModalVisible.value = true;
}

function validateSelfClaimForm(): boolean {
  const errors: Record<string, string> = {};
  if (!selfClaimForm.nickname.trim()) {
    errors.nickname = t('common.fieldRequired', { field: t('students.fields.nickname') });
  }
  if (selfClaimForm.contactLast4.trim().length !== 4) {
    errors.contactLast4 = t('students.validation.contactLast4Length');
  }
  selfClaimFieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    selfClaimModalError.value = firstError;
    return false;
  }
  selfClaimModalError.value = '';
  return true;
}

async function handlePreviewSelfClaim() {
  if (!validateSelfClaimForm()) return;
  previewingSelfClaim.value = true;
  selfClaimModalError.value = '';
  selfClaimFieldErrors.value = {};
  try {
    selfClaimPreview.value = await previewSelfClaim(
      selfClaimForm.nickname.trim(),
      selfClaimForm.contactLast4.trim()
    );
  } catch (err) {
    const parsed = parseApiFormError(err, {
      nickname: t('students.fields.nickname'),
      contactLast4: t('students.fields.contactLast4'),
    });
    selfClaimFieldErrors.value = parsed.fieldErrors;
    selfClaimModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  } finally {
    previewingSelfClaim.value = false;
  }
}

async function handleConfirmSelfClaim() {
  if (!validateSelfClaimForm()) return;
  savingSelfClaim.value = true;
  selfClaimModalError.value = '';
  selfClaimFieldErrors.value = {};
  try {
    await confirmSelfClaim(selfClaimForm.nickname.trim(), selfClaimForm.contactLast4.trim());
    selfClaimModalVisible.value = false;
    await loadStudents();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      nickname: t('students.fields.nickname'),
      contactLast4: t('students.fields.contactLast4'),
    });
    selfClaimFieldErrors.value = parsed.fieldErrors;
    selfClaimModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    savingSelfClaim.value = false;
  }
}

function openCreateTrialModal() {
  trialModalError.value = '';
  trialFieldErrors.value = {};
  trialForm.canonicalNickname = '';
  trialForm.trialContact = '';
  trialModalVisible.value = true;
}

function validateTrialForm(): boolean {
  const errors: Record<string, string> = {};
  if (!trialForm.canonicalNickname.trim()) {
    errors.canonicalNickname = t('common.fieldRequired', { field: t('students.fields.nickname') });
  }
  if (!trialForm.trialContact.trim()) {
    errors.trialContact = t('common.fieldRequired', { field: t('students.fields.trialContact') });
  }
  trialFieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    trialModalError.value = firstError;
    return false;
  }
  trialModalError.value = '';
  return true;
}

async function submitTrialModal() {
  if (!validateTrialForm()) return;
  savingTrial.value = true;
  trialModalError.value = '';
  trialFieldErrors.value = {};
  try {
    const payload = {
      mode: 'quick' as const,
      canonicalNickname: trialForm.canonicalNickname.trim(),
      trialContact: trialForm.trialContact.trim(),
    };
    if (role.value === 'admin') {
      await createAdminTrialStudent(payload);
    } else {
      await createMonitorTrialStudent(payload);
    }
    trialModalVisible.value = false;
    await loadStudents();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      canonicalNickname: t('students.fields.nickname'),
      trialContact: t('students.fields.trialContact'),
    });
    trialFieldErrors.value = parsed.fieldErrors;
    trialModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    savingTrial.value = false;
  }
}

function openClaimByEmailModal(studentId: string) {
  claimEmailModalError.value = '';
  claimEmailFieldErrors.value = {};
  claimEmailTarget.studentId = studentId;
  claimEmailTarget.email = '';
  claimEmailModalVisible.value = true;
}

function validateClaimEmailForm(): boolean {
  const errors: Record<string, string> = {};
  const email = claimEmailTarget.email.trim();
  if (!email) {
    errors.email = t('common.fieldRequired', { field: t('students.fields.parentEmail') });
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = t('common.invalidEmail');
  }
  claimEmailFieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    claimEmailModalError.value = firstError;
    return false;
  }
  claimEmailModalError.value = '';
  return true;
}

async function submitClaimByEmail() {
  if (role.value !== 'monitor' && role.value !== 'admin') return;
  if (!validateClaimEmailForm()) return;
  savingClaimEmail.value = true;
  claimEmailModalError.value = '';
  claimEmailFieldErrors.value = {};
  try {
    await claimByEmail(role.value, claimEmailTarget.studentId, claimEmailTarget.email.trim());
    claimEmailModalVisible.value = false;
    await loadStudents();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      email: t('students.fields.parentEmail'),
      parentEmail: t('students.fields.parentEmail'),
    });
    claimEmailFieldErrors.value = {
      ...parsed.fieldErrors,
      ...(parsed.fieldErrors.parentEmail && !parsed.fieldErrors.email
        ? { email: parsed.fieldErrors.parentEmail }
        : {}),
    };
    claimEmailModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    savingClaimEmail.value = false;
  }
}

async function handleArchive(id: string) {
  if (role.value === 'teacher') return;
  try {
    await archiveStudent(role.value, id);
    await loadStudents();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  }
}

async function handleReactivate(id: string) {
  if (role.value === 'teacher') return;
  try {
    await reactivateStudent(role.value, id);
    await loadStudents();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  }
}

async function handleDelete(id: string) {
  try {
    await deleteParentStudent(id);
    await loadStudents();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  }
}

onMounted(() => {
  void loadStudents();
});

watch(role, () => {
  void loadStudents();
});
</script>
