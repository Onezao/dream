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
        class="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5"
      >
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0 space-y-0.5">
            <div class="flex items-center gap-2">
              <h3 class="text-[15px] font-bold text-slate-900">
                {{ student.nickname }}
              </h3>
              <span
                :class="[
                  'rounded-md px-2 py-0.5 text-[11px] font-semibold',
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

    <!-- Create / Edit Official Student Modal (Parent) -->
    <div
      v-if="officialModalVisible"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      @click.self="officialModalVisible = false"
    >
      <div class="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4">
        <h2 class="text-[16px] font-bold text-slate-900">
          {{ editingStudentId ? t('students.editOfficialTitle') : t('students.createOfficialTitle') }}
        </h2>

        <div class="space-y-3 text-[13px]">
          <div>
            <label class="block text-[12px] font-medium text-slate-700">{{ t('students.fields.realName') }}</label>
            <input v-model="officialForm.realName" type="text" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5" />
          </div>

          <template v-if="!editingStudentId">
            <div class="grid grid-cols-3 gap-2">
              <div class="col-span-2">
                <label class="block text-[12px] font-medium text-slate-700">{{ t('students.fields.englishName') }}</label>
                <input v-model="officialForm.englishName" type="text" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5" />
              </div>
              <div>
                <label class="block text-[12px] font-medium text-slate-700">{{ t('students.fields.surnameInitial') }}</label>
                <input v-model="officialForm.surnameInitial" maxlength="1" type="text" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5" />
              </div>
            </div>
            <div class="grid grid-cols-2 gap-2">
              <div>
                <label class="block text-[12px] font-medium text-slate-700">{{ t('students.fields.nicknameSuffix') }}</label>
                <input v-model="officialForm.nicknameSuffix" maxlength="2" type="text" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5" />
              </div>
              <div>
                <label class="block text-[12px] font-medium text-slate-700">{{ t('students.fields.age') }}</label>
                <input v-model.number="officialForm.age" type="number" min="1" max="99" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5" />
              </div>
            </div>

            <div class="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
              <span class="text-[12px] text-slate-700">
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
            <p v-if="nicknameCheckResult" class="text-[12px]" :class="nicknameCheckResult.available ? 'text-emerald-700' : 'text-amber-700'">
              {{ nicknameCheckResult.available ? t('students.nicknameAvailable') : t('students.nicknameTaken', { suggestions: nicknameCheckResult.suggestions.join(', ') }) }}
            </p>
          </template>

          <div v-else>
            <label class="block text-[12px] font-medium text-slate-700">{{ t('students.fields.age') }}</label>
            <input v-model.number="officialForm.age" type="number" min="1" max="99" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5" />
          </div>
        </div>

        <div class="flex justify-end gap-2">
          <button type="button" class="rounded-lg border border-slate-200 px-3 py-1.5 text-[12px]" @click="officialModalVisible = false">
            {{ t('common.cancel') }}
          </button>
          <button type="button" class="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-[12px] font-semibold text-white" @click="submitOfficialModal">
            {{ t('common.save') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Self-Claim Modal (Parent) -->
    <div
      v-if="selfClaimModalVisible"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      @click.self="selfClaimModalVisible = false"
    >
      <div class="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4">
        <h2 class="text-[16px] font-bold text-slate-900">{{ t('students.selfClaimTitle') }}</h2>
        <div class="space-y-3 text-[13px]">
          <div>
            <label class="block text-[12px] font-medium text-slate-700">{{ t('students.fields.nickname') }}</label>
            <input v-model="selfClaimForm.nickname" type="text" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5" />
          </div>
          <div>
            <label class="block text-[12px] font-medium text-slate-700">{{ t('students.fields.contactLast4') }}</label>
            <input v-model="selfClaimForm.contactLast4" maxlength="4" type="text" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5" />
          </div>
          <div v-if="selfClaimPreview" class="rounded-lg bg-emerald-50 p-3 text-[12px] text-emerald-800">
            {{ selfClaimPreview.nickname }} · {{ selfClaimPreview.age }}
          </div>
        </div>
        <div class="flex justify-end gap-2">
          <button type="button" class="rounded-lg border border-slate-200 px-3 py-1.5 text-[12px]" @click="selfClaimModalVisible = false">
            {{ t('common.cancel') }}
          </button>
          <button type="button" class="rounded-lg border border-indigo-200 px-3 py-1.5 text-[12px] text-indigo-700" @click="handlePreviewSelfClaim">
            {{ t('students.previewClaim') }}
          </button>
          <button type="button" class="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-[12px] font-semibold text-white" @click="handleConfirmSelfClaim">
            {{ t('students.confirmClaim') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Create Trial Modal (Monitor / Admin) -->
    <div
      v-if="trialModalVisible"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      @click.self="trialModalVisible = false"
    >
      <div class="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4">
        <h2 class="text-[16px] font-bold text-slate-900">{{ t('students.createTrialTitle') }}</h2>
        <div class="space-y-3 text-[13px]">
          <div>
            <label class="block text-[12px] font-medium text-slate-700">{{ t('students.fields.nickname') }}</label>
            <input v-model="trialForm.canonicalNickname" type="text" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5" />
          </div>
          <div>
            <label class="block text-[12px] font-medium text-slate-700">{{ t('students.fields.trialContact') }}</label>
            <input v-model="trialForm.trialContact" type="text" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5" />
          </div>
        </div>
        <div class="flex justify-end gap-2">
          <button type="button" class="rounded-lg border border-slate-200 px-3 py-1.5 text-[12px]" @click="trialModalVisible = false">
            {{ t('common.cancel') }}
          </button>
          <button type="button" class="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-[12px] font-semibold text-white" @click="submitTrialModal">
            {{ t('common.save') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Claim By Email Modal (Monitor / Admin) -->
    <div
      v-if="claimEmailModalVisible"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      @click.self="claimEmailModalVisible = false"
    >
      <div class="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4">
        <h2 class="text-[16px] font-bold text-slate-900">{{ t('students.claimByEmailTitle') }}</h2>
        <div>
          <label class="block text-[12px] font-medium text-slate-700">{{ t('students.fields.parentEmail') }}</label>
          <input v-model="claimEmailTarget.email" type="email" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-[13px]" />
        </div>
        <div class="flex justify-end gap-2">
          <button type="button" class="rounded-lg border border-slate-200 px-3 py-1.5 text-[12px]" @click="claimEmailModalVisible = false">
            {{ t('common.cancel') }}
          </button>
          <button type="button" class="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-[12px] font-semibold text-white" @click="submitClaimByEmail">
            {{ t('students.confirmClaim') }}
          </button>
        </div>
      </div>
    </div>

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
const selfClaimPreview = ref<SelfClaimPreviewDto | null>(null);
const selfClaimForm = reactive({ nickname: '', contactLast4: '' });

const trialModalVisible = ref(false);
const trialForm = reactive({ canonicalNickname: '', trialContact: '' });

const claimEmailModalVisible = ref(false);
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
  officialForm.realName = student.realName;
  officialForm.age = student.age;
  officialModalVisible.value = true;
}

async function handleCheckNickname() {
  if (!previewCanonicalNickname.value) return;
  try {
    nicknameCheckResult.value = await checkNicknameAvailability(previewCanonicalNickname.value);
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.loadFailed');
  }
}

async function submitOfficialModal() {
  try {
    if (editingStudentId.value) {
      await updateParentStudent(editingStudentId.value, {
        realName: officialForm.realName,
        age: officialForm.age,
      });
    } else {
      await createParentStudent({
        realName: officialForm.realName,
        englishName: officialForm.englishName,
        surnameInitial: officialForm.surnameInitial,
        nicknameSuffix: officialForm.nicknameSuffix,
        age: officialForm.age,
      });
    }
    officialModalVisible.value = false;
    await loadStudents();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  }
}

function openSelfClaimModal() {
  selfClaimPreview.value = null;
  selfClaimForm.nickname = '';
  selfClaimForm.contactLast4 = '';
  selfClaimModalVisible.value = true;
}

async function handlePreviewSelfClaim() {
  try {
    selfClaimPreview.value = await previewSelfClaim(
      selfClaimForm.nickname,
      selfClaimForm.contactLast4
    );
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.loadFailed');
  }
}

async function handleConfirmSelfClaim() {
  try {
    await confirmSelfClaim(selfClaimForm.nickname, selfClaimForm.contactLast4);
    selfClaimModalVisible.value = false;
    await loadStudents();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  }
}

function openCreateTrialModal() {
  trialForm.canonicalNickname = '';
  trialForm.trialContact = '';
  trialModalVisible.value = true;
}

async function submitTrialModal() {
  try {
    const payload = {
      mode: 'quick' as const,
      canonicalNickname: trialForm.canonicalNickname,
      trialContact: trialForm.trialContact,
    };
    if (role.value === 'admin') {
      await createAdminTrialStudent(payload);
    } else {
      await createMonitorTrialStudent(payload);
    }
    trialModalVisible.value = false;
    await loadStudents();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  }
}

function openClaimByEmailModal(studentId: string) {
  claimEmailTarget.studentId = studentId;
  claimEmailTarget.email = '';
  claimEmailModalVisible.value = true;
}

async function submitClaimByEmail() {
  if (role.value !== 'monitor' && role.value !== 'admin') return;
  try {
    await claimByEmail(role.value, claimEmailTarget.studentId, claimEmailTarget.email);
    claimEmailModalVisible.value = false;
    await loadStudents();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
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
