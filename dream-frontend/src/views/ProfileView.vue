<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="max-w-2xl mx-auto px-4 py-4 pb-10 space-y-4">
    <!-- User Info Card -->
    <DreamCard variant="neutral" padding="p-4 sm:p-5 flex items-center gap-4">
      <div class="relative w-16 h-16 rounded-2xl bg-indigo-50 border-2 border-indigo-200 overflow-hidden flex items-center justify-center shrink-0">
        <img
          :src="authStore.userInfo?.avatar_url || authStore.userInfo?.avatar || 'https://tdesign.gtimg.com/mobile/demos/avatar1.png'"
          class="w-full h-full object-cover"
          alt="Avatar"
        />
        <button
          type="button"
          @click="openEdit('avatar')"
          class="absolute bottom-0 inset-x-0 bg-slate-900/75 text-white text-[11px] py-0.5 text-center font-semibold"
        >
          {{ t('auth.profile.modify') }}
        </button>
      </div>
      <div class="flex-1 min-w-0">
        <h2 class="text-[18px] font-bold text-slate-900 truncate">
          {{ authStore.userInfo?.nickname || authStore.userInfo?.username || t('auth.profile.defaultUser') }}
        </h2>
        <p class="text-[12px] font-medium text-slate-600 truncate mt-0.5">
          {{ authStore.emailMasked || maskedCurrentEmail }}
        </p>
      </div>
    </DreamCard>

    <!-- Student Profiles Section -->
    <DreamCard variant="neutral" padding="p-4 sm:p-5 space-y-4">
      <div class="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/80">
        <div class="flex items-center gap-2 min-w-0">
          <h2 class="text-[16px] font-bold text-slate-900 truncate">
            {{ t('profile.switcher.title') }}
          </h2>
          <span class="text-[12px] font-mono font-semibold text-slate-700 bg-white border border-slate-200 px-2 py-0.5 rounded-full shrink-0">
            {{ profileStore.profileCount }}/10
          </span>
        </div>
        <DreamButton
          variant="primary"
          :disabled="profileStore.isMaxProfiles"
          @click="openAddStudentModal"
          class="shrink-0"
        >
          <t-icon name="add" size="16px" />
          <span>{{ t('common.add') }}</span>
        </DreamButton>
      </div>

      <!-- Empty Profiles Warning -->
      <div
        v-if="profileStore.profileCount === 0"
        class="py-6 px-4 text-center rounded-xl border border-dashed border-slate-300 bg-white space-y-3"
      >
        <p class="text-[12px] font-medium text-slate-600">{{ t('profile.switcher.noChild') }}</p>
        <DreamButton variant="secondary" @click="openAddStudentModal">
          {{ t('profile.switcher.addPrompt') }}
        </DreamButton>
      </div>

      <!-- Profiles List -->
      <div v-else class="space-y-3">
        <div
          v-for="student in profileStore.profiles"
          :key="student.id"
          class="p-3.5 rounded-xl border transition flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white"
          :class="student.id === profileStore.activeProfileId ? 'border-indigo-500 ring-1 ring-indigo-500/20' : 'border-slate-200 hover:border-slate-300'"
        >
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-11 h-11 rounded-full overflow-hidden bg-indigo-50 border border-slate-200 shrink-0 flex items-center justify-center">
              <img
                v-if="student.avatarUrl"
                :src="student.avatarUrl"
                class="w-full h-full object-cover"
                :alt="student.nickname"
              />
              <span v-else class="text-[14px] font-bold text-indigo-700">
                {{ student.surnameInitial || 'D' }}
              </span>
            </div>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="font-bold text-[14px] sm:text-[16px] text-slate-900 truncate">{{ student.nickname }}</span>
                <span
                  v-if="student.id === profileStore.activeProfileId"
                  class="text-[12px] font-bold bg-indigo-600 text-white px-2 py-0.5 rounded-full"
                >
                  {{ t('common.current') }}
                </span>
                <span class="text-[12px] font-medium text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full">
                  {{ student.age }}{{ t('profile.switcher.ageSuffix') }} · {{ formatGender(student.gender) }}
                </span>
              </div>
              <div class="text-[12px] font-medium text-slate-600 mt-1 truncate">
                {{ student.realName }} · ID: <span class="font-mono text-slate-700">{{ student.id }}</span>
              </div>
            </div>
          </div>

          <!-- Student Actions -->
          <div class="flex items-center flex-wrap gap-1.5 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
            <DreamButton
              v-if="student.id !== profileStore.activeProfileId"
              variant="compact-pill"
              tone="indigo"
              @click="profileStore.selectProfile(student.id)"
            >
              {{ t('auth.profile.setAsCurrent') }}
            </DreamButton>
            <DreamButton
              variant="compact-pill"
              tone="neutral"
              @click="copyTransferCode(student.nickname)"
            >
              <t-icon name="file-copy" size="13px" />
              <span>{{ t('common.transferCode') }}</span>
            </DreamButton>
            <DreamButton
              variant="compact-pill"
              tone="neutral"
              @click="openEditStudentModal(student)"
            >
              {{ t('common.edit') }}
            </DreamButton>
            <DreamButton
              variant="compact-pill"
              tone="rose"
              @click="confirmDeleteStudent(student)"
            >
              {{ t('common.delete') }}
            </DreamButton>
          </div>
        </div>
      </div>
    </DreamCard>

    <!-- Admin Governance Entry (Shown exclusively when effectiveRoles includes admin) -->
    <router-link
      v-if="authStore.hasAnyRole(['admin'])"
      to="/admin/admins"
      class="block"
    >
      <DreamCard variant="neutral" padding="p-4 flex items-center gap-3 hover:bg-slate-100/70 transition-colors">
        <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-indigo-600 text-white">
          <t-icon name="usergroup" size="20px" />
        </span>
        <div class="min-w-0 flex-1">
          <p class="text-[14px] font-bold text-slate-900">{{ t('adminGovernance.entryTitle') }}</p>
          <p class="text-[12px] font-medium text-slate-600 mt-0.5">{{ t('adminGovernance.entryDesc') }}</p>
        </div>
        <t-icon name="chevron-right" size="18px" class="text-slate-500 shrink-0" />
      </DreamCard>
    </router-link>

    <!-- Preferences & Security Items -->
    <DreamCard variant="neutral" padding="p-0 divide-y divide-slate-200 overflow-hidden">
      <!-- Nickname Edit -->
      <button
        type="button"
        class="w-full px-4 py-3.5 flex justify-between items-center hover:bg-white/70 transition-colors text-left min-h-[52px]"
        @click="openEdit('nickname')"
      >
        <span class="text-[14px] font-bold text-slate-800">{{ t('auth.profile.editNickname') }}</span>
        <div class="flex items-center text-slate-600 gap-1">
          <span class="text-[12px] font-medium text-slate-600">{{ authStore.userInfo?.nickname || t('auth.profile.notSet') }}</span>
          <t-icon name="chevron-right" size="16px" />
        </div>
      </button>

      <!-- Avatar URL Edit -->
      <button
        type="button"
        class="w-full px-4 py-3.5 flex justify-between items-center hover:bg-white/70 transition-colors text-left min-h-[52px]"
        @click="openEdit('avatar')"
      >
        <span class="text-[14px] font-bold text-slate-800">{{ t('auth.profile.editAvatar') }}</span>
        <div class="flex items-center text-slate-600 gap-1">
          <span class="text-[12px] font-medium text-slate-600">{{ t('auth.profile.updateAvatar') }}</span>
          <t-icon name="chevron-right" size="16px" />
        </div>
      </button>

      <!-- Email Edit (Independent Secondary Page) -->
      <router-link
        to="/account/change-email"
        class="w-full px-4 py-3.5 flex justify-between items-center hover:bg-white/70 transition-colors text-left min-h-[52px]"
      >
        <span class="text-[14px] font-bold text-slate-800">{{ t('auth.profile.changeEmail') }}</span>
        <div class="flex items-center text-slate-600 gap-1">
          <span class="text-[12px] font-medium text-slate-600">{{ authStore.emailMasked || maskedCurrentEmail }}</span>
          <t-icon name="chevron-right" size="16px" />
        </div>
      </router-link>

      <!-- Change Password (Independent Secondary Page) -->
      <router-link
        to="/account/change-password"
        class="w-full px-4 py-3.5 flex justify-between items-center hover:bg-white/70 transition-colors text-left min-h-[52px]"
      >
        <span class="text-[14px] font-bold text-slate-800">{{ t('auth.profile.changePassword') }}</span>
        <div class="flex items-center text-slate-600 gap-1">
          <span class="text-[12px] font-medium text-slate-600">{{ t('auth.profile.passwordHint') }}</span>
          <t-icon name="chevron-right" size="16px" />
        </div>
      </router-link>

      <!-- Account Security & Deactivation Center -->
      <router-link
        to="/account/security"
        class="w-full px-4 py-3.5 flex justify-between items-center hover:bg-white/70 transition-colors text-left min-h-[52px]"
      >
        <span class="text-[14px] font-bold text-slate-800">{{ t('accountSecurity.securityCenterTitle') }}</span>
        <div class="flex items-center text-slate-600 gap-1">
          <span class="text-[12px] font-medium text-slate-600">{{ t('accountSecurity.deactivateTitle') }}</span>
          <t-icon name="chevron-right" size="16px" />
        </div>
      </router-link>

      <!-- Language Preference -->
      <div class="px-4 py-3.5 flex justify-between items-center gap-3 min-h-[52px]">
        <span class="text-[14px] font-bold text-slate-800">{{ t('auth.profile.language') }}</span>
        <div class="inline-flex rounded-xl border border-slate-200 bg-white p-1">
          <button
            type="button"
            :disabled="updatingLocale"
            @click="switchLanguage('zh-CN')"
            class="px-3 py-1.5 rounded-lg text-[12px] font-bold transition min-h-[36px]"
            :class="currentLocale === 'zh-CN' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'"
          >
            {{ t('auth.profile.languageZh') }}
          </button>
          <button
            type="button"
            :disabled="updatingLocale"
            @click="switchLanguage('en-US')"
            class="px-3 py-1.5 rounded-lg text-[12px] font-bold transition min-h-[36px]"
            :class="currentLocale === 'en-US' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'"
          >
            {{ t('auth.profile.languageEn') }}
          </button>
        </div>
      </div>

      <!-- Clear Local Cache (Preserves Auth Tokens) -->
      <div class="px-4 py-3.5 flex justify-between items-center gap-3 min-h-[52px]">
        <div class="min-w-0">
          <p class="text-[14px] font-bold text-slate-800">{{ t('auth.profile.clearCache') }}</p>
          <p class="text-[12px] font-medium text-slate-600 mt-0.5">{{ t('auth.profile.clearCacheDesc') }}</p>
        </div>
        <DreamButton
          variant="secondary"
          :loading="clearingCache"
          @click="handleClearCache"
          class="shrink-0"
        >
          {{ t('auth.profile.clearCacheAction') }}
        </DreamButton>
      </div>

      <!-- Logout -->
      <button
        type="button"
        class="w-full px-4 py-3.5 flex justify-between items-center hover:bg-rose-50 transition-colors text-left min-h-[52px]"
        @click="handleLogout"
      >
        <span class="text-[14px] font-bold text-rose-700">{{ t('auth.profile.logout') }}</span>
        <t-icon name="logout" size="18px" class="text-rose-600" />
      </button>
    </DreamCard>

    <!-- Edit Popup Sheet -->
    <DreamBottomSheet
      v-model:visible="editPopup.visible"
      :title="editPopup.title"
    >
      <div class="space-y-4">
        <!-- Nickname Edit -->
        <DreamFormInput
          v-if="editPopup.type === 'nickname'"
          v-model="editForm.nickname"
          :label="t('auth.profile.editNickname')"
          :placeholder="t('auth.profile.editNicknamePlaceholder')"
        />

        <!-- Avatar Edit (Cropper + Presigned Upload) -->
        <div v-if="editPopup.type === 'avatar'" class="space-y-4">
          <div class="flex items-center gap-4">
            <div class="w-16 h-16 rounded-full overflow-hidden bg-slate-100 border border-slate-200 shrink-0">
              <img
                :src="editForm.avatar || authStore.userInfo?.avatar_url || authStore.userInfo?.avatar || 'https://tdesign.gtimg.com/mobile/demos/avatar1.png'"
                class="w-full h-full object-cover"
                alt="Avatar preview"
              />
            </div>
            <div class="space-y-1.5 flex-1">
              <label
                for="account-avatar-file"
                class="h-11 px-4 rounded-xl border border-indigo-600 text-indigo-700 text-[12px] font-semibold hover:bg-indigo-50 cursor-pointer inline-flex items-center min-h-[44px]"
              >
                {{ uploadingAvatar ? t('common.loading') : t('profile.modal.choosePhoto') }}
                <input
                  id="account-avatar-file"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  class="hidden"
                  @change="handleAvatarFilePicked"
                />
              </label>
              <p class="text-[12px] font-medium text-slate-600">{{ t('profile.modal.avatarHint') }}</p>
            </div>
          </div>
        </div>
      </div>

      <template #footer>
        <DreamButton
          variant="primary"
          block
          :loading="saving"
          @click="handleSave"
        >
          {{ saving ? t('auth.profile.saving') : t('auth.profile.confirmSave') }}
        </DreamButton>
      </template>
    </DreamBottomSheet>

    <!-- Delete Student Profile Confirmation Modal -->
    <DreamModal
      v-model:visible="deleteConfirmVisible"
      :title="t('profile.modal.deleteConfirmTitle')"
    >
      <div class="space-y-3 text-center">
        <div class="w-12 h-12 rounded-full bg-rose-50 text-rose-600 border border-rose-200 grid place-items-center mx-auto">
          <t-icon name="delete" size="22px" />
        </div>
        <p class="text-[12px] font-medium text-slate-700 leading-relaxed">
          {{ t('profile.modal.deleteConfirmMsg', { name: studentToDelete?.nickname || '' }) }}
        </p>
      </div>
      <template #footer>
        <DreamButton variant="secondary" @click="deleteConfirmVisible = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          :loading="deletingStudent"
          @click="handleDeleteStudent"
        >
          {{ deletingStudent ? t('common.loading') : t('common.delete') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Student Create/Edit Modal Mount -->
    <StudentCreateModal
      v-model="studentModalVisible"
      :edit-profile="selectedEditProfile"
      @success="handleStudentSuccess"
    />

    <!-- Account Avatar 1:1 Cropper Modal -->
    <AvatarCropperModal
      v-model:visible="accountCropperVisible"
      :file="accountCropperFile"
      :busy="uploadingAvatar"
      @confirm="handleAccountAvatarCropped"
      @cancel="accountCropperFile = null"
    />
  </main>
</template>

<script setup lang="ts">
import { computed, reactive, ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Toast, Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../stores/auth';
import { useProfileStore } from '../stores/profile';
import { updateMePreferences, requestAvatarUploadUrl } from '../api/auth';
import { uploadFileToPresignedUrl } from '../api/file';
import { setLocale, type SupportedLocale } from '../i18n';
import { resolveApiErrorMessage } from '../utils/apiError';
import { clearL3Snapshots } from '../utils/l3Cache';
import { maskEmail } from '../utils/password';
import AvatarCropperModal from '../components/AvatarCropperModal.vue';
import StudentCreateModal from '../components/StudentCreateModal.vue';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamFormInput,
  DreamModal,
} from '../components/ui';
import type { StudentProfileDto, StudentGender } from '../types';

const router = useRouter();
const { t, locale } = useI18n();
const authStore = useAuthStore();
const profileStore = useProfileStore();

const currentLocale = computed(() => locale.value);
const currentAccountEmail = computed(
  () => authStore.userInfo?.email || authStore.dreamContext?.email || ''
);
const maskedCurrentEmail = computed(() =>
  currentAccountEmail.value ? maskEmail(currentAccountEmail.value) : t('auth.profile.unbound')
);

const saving = ref(false);
const updatingLocale = ref(false);
const clearingCache = ref(false);
const uploadingAvatar = ref(false);
const accountCropperVisible = ref(false);
const accountCropperFile = ref<File | null>(null);

function handleAvatarFilePicked(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || uploadingAvatar.value) return;

  accountCropperFile.value = file;
  accountCropperVisible.value = true;
}

async function handleAccountAvatarCropped(payload: { blob: Blob; fileName: string }) {
  if (uploadingAvatar.value) return;
  uploadingAvatar.value = true;
  try {
    const res = await requestAvatarUploadUrl({
      contentType: 'image/webp',
      fileSizeBytes: payload.blob.size,
    });
    const presigned = res.data;
    if (!presigned?.uploadUrl || !presigned.publicUrl) {
      throw new Error('Failed to request upload URL');
    }
    await uploadFileToPresignedUrl(presigned.uploadUrl, payload.blob, 'image/webp');
    editForm.avatar = presigned.publicUrl;
    accountCropperVisible.value = false;
    accountCropperFile.value = null;
    Toast({ message: t('profile.modal.avatarSuccess'), theme: 'success' });
  } catch (error: unknown) {
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    Toast({
      message: resolveApiErrorMessage(
        errData,
        undefined,
        error instanceof Error ? error.message : t('common.failed')
      ),
      theme: 'error',
    });
  } finally {
    uploadingAvatar.value = false;
  }
}

const editPopup = reactive({
  visible: false,
  type: '' as '' | 'nickname' | 'avatar',
  title: '',
});

const editForm = reactive({
  nickname: '',
  avatar: '',
});

// Student Profile Management State
const studentModalVisible = ref(false);
const selectedEditProfile = ref<StudentProfileDto | null>(null);
const deleteConfirmVisible = ref(false);
const studentToDelete = ref<StudentProfileDto | null>(null);
const deletingStudent = ref(false);

onMounted(() => {
  authStore.fetchAuthUser();
  profileStore.fetchProfiles().catch(() => {
    // Ignore initial profile fetch error
  });
});

function formatGender(gender: StudentGender): string {
  switch (gender) {
    case 'male':
      return t('profile.modal.male');
    case 'female':
      return t('profile.modal.female');
    default:
      return t('profile.modal.undisclosed');
  }
}

function openAddStudentModal() {
  if (profileStore.isMaxProfiles) {
    Toast({ message: t('profile.errors.PROFILE_LIMIT_EXCEEDED'), theme: 'warning' });
    return;
  }
  selectedEditProfile.value = null;
  studentModalVisible.value = true;
}

function openEditStudentModal(student: StudentProfileDto) {
  selectedEditProfile.value = student;
  studentModalVisible.value = true;
}

function confirmDeleteStudent(student: StudentProfileDto) {
  studentToDelete.value = student;
  deleteConfirmVisible.value = true;
}

async function handleDeleteStudent() {
  if (!studentToDelete.value) return;
  deletingStudent.value = true;
  try {
    await profileStore.deleteProfile(studentToDelete.value.id);
    Toast({ message: t('common.success'), theme: 'success' });
    deleteConfirmVisible.value = false;
    studentToDelete.value = null;
  } catch (err: unknown) {
    const errData = (err as { response?: { data?: unknown } })?.response?.data;
    const msg = resolveApiErrorMessage(
      errData,
      undefined,
      err instanceof Error ? err.message : t('common.failed')
    );
    Toast({ message: msg, theme: 'error' });
  } finally {
    deletingStudent.value = false;
  }
}

function handleStudentSuccess(_profile: StudentProfileDto) {
  Toast({ message: t('common.success'), theme: 'success' });
}

function copyTransferCode(nickname: string) {
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    navigator.clipboard
      .writeText(nickname)
      .then(() => {
        Toast({ message: `${t('common.copied')}: ${nickname}`, theme: 'success' });
      })
      .catch(() => {
        Toast({ message: nickname, theme: 'success' });
      });
  } else {
    Toast({ message: nickname, theme: 'success' });
  }
}

function openEdit(type: 'nickname' | 'avatar') {
  editPopup.type = type;
  editPopup.visible = true;
  if (type === 'nickname') {
    editPopup.title = t('auth.profile.editNickname');
    editForm.nickname = authStore.userInfo?.nickname || '';
  } else if (type === 'avatar') {
    editPopup.title = t('auth.profile.updateAvatar');
    editForm.avatar = authStore.userInfo?.avatar || authStore.userInfo?.avatar_url || '';
  }
}

async function handleSave() {
  if (saving.value) return;
  saving.value = true;
  try {
    if (editPopup.type === 'nickname') {
      if (!editForm.nickname.trim()) {
        Toast({ message: t('auth.profile.nicknameEmpty'), theme: 'error' });
        return;
      }
      await authStore.updateProfile({ nickname: editForm.nickname.trim() });
      Toast({ message: t('auth.profile.nicknameSuccess'), theme: 'success' });
      editPopup.visible = false;
    } else if (editPopup.type === 'avatar') {
      if (!editForm.avatar.trim()) {
        Toast({ message: t('auth.profile.avatarEmpty'), theme: 'error' });
        return;
      }
      await authStore.updateProfile({ avatar: editForm.avatar.trim() });
      Toast({ message: t('auth.profile.avatarSuccess'), theme: 'success' });
      editPopup.visible = false;
    }
  } catch (error: unknown) {
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    const msg = resolveApiErrorMessage(
      errData,
      undefined,
      error instanceof Error ? error.message : t('common.failed')
    );
    Toast({ message: msg, theme: 'error' });
  } finally {
    saving.value = false;
  }
}

async function switchLanguage(nextLocale: SupportedLocale) {
  if (currentLocale.value === nextLocale || updatingLocale.value) return;
  setLocale(nextLocale);
  updatingLocale.value = true;
  try {
    await updateMePreferences({ locale: nextLocale });
    if (authStore.dreamContext) {
      authStore.dreamContext.preferences = {
        ...authStore.dreamContext.preferences,
        locale: nextLocale,
      };
    }
    Toast({ message: t('auth.profile.languageUpdated'), theme: 'success' });
  } catch {
    // Keep local dream_locale applied even if remote sync fails
    Toast({ message: t('auth.profile.languageUpdated'), theme: 'success' });
  } finally {
    updatingLocale.value = false;
  }
}

async function handleClearCache() {
  if (clearingCache.value) return;
  clearingCache.value = true;
  try {
    await clearL3Snapshots();
    Toast({ message: t('auth.profile.cacheCleared'), theme: 'success' });
  } finally {
    clearingCache.value = false;
  }
}

async function handleLogout() {
  await authStore.logout();
  Toast({ message: t('auth.profile.logoutSuccess'), theme: 'success' });
  await router.push('/login');
}
</script>
