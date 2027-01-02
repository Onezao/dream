<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="mx-auto w-full max-w-[640px] space-y-3 px-4 py-4 pb-10">
    <!-- Install hint is only rendered on the My page and never blocks the page. -->
    <PwaInstallHint data-testid="profile-install-hint" @view-guide="openInstallGuideFromHint" />

    <!-- Top Profile Card -->
    <DreamCard variant="neutral" padding="p-4 flex items-center gap-3.5">
      <div
        class="relative h-14 w-14 shrink-0 overflow-hidden rounded-2xl border-2 border-indigo-200 bg-indigo-50 flex items-center justify-center"
      >
        <button
          type="button"
          class="h-full w-full cursor-pointer"
          :title="t('common.clickToZoom')"
          :aria-label="t('common.clickToZoom')"
          @click="openImagePreview(profileAvatarUrl, authStore.nickname || t('auth.profile.defaultUser'))"
        >
          <img
            :src="profileAvatarUrl"
            class="h-full w-full object-cover"
            alt="Avatar"
          />
        </button>
        <button
          type="button"
          data-testid="profile-avatar-edit-btn"
          class="absolute inset-x-0 bottom-0 bg-slate-900/75 py-0.5 text-center text-[12px] font-semibold text-white"
          @click="openEdit('avatar')"
        >
          {{ t('auth.profile.modify') }}
        </button>
      </div>

      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-1.5">
          <h2 class="truncate text-[17px] font-bold text-slate-900">
            {{ authStore.nickname || t('auth.profile.defaultUser') }}
          </h2>
          <button
            type="button"
            data-testid="profile-nickname-edit-btn"
            class="inline-flex h-6 items-center gap-1 rounded-full border border-slate-200 bg-white px-2 text-[12px] font-semibold text-slate-700 hover:bg-slate-50"
            @click="openEdit('nickname')"
          >
            <t-icon name="edit" size="12px" />
            <span>{{ t('common.edit') }}</span>
          </button>
        </div>
        <p class="mt-0.5 truncate text-[12px] font-medium text-slate-600">
          {{ authStore.emailMasked || maskedCurrentEmail }}
        </p>
        <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span
            class="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[12px] font-bold text-indigo-700"
          >
            {{ t(`workspace.${authStore.primaryRole}`) }}
          </span>
          <span
            v-if="authStore.isPermanentPrimary"
            class="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[12px] font-bold text-amber-800"
          >
            {{ t('workspace.permanentMasterBadge') }}
          </span>
        </div>
      </div>
    </DreamCard>

    <!-- Role-Specific Grouped Menu Sections -->
    <section v-for="section in roleSections" :key="section.key">
      <div class="mb-1.5 px-1 text-[12px] font-bold text-slate-600">
        {{ section.title }}
      </div>
      <div
        class="divide-y divide-slate-200/80 overflow-hidden rounded-2xl border border-slate-300 bg-slate-50/70"
      >
        <template v-for="item in section.items" :key="item.key">
          <router-link
            v-if="item.to"
            :to="item.to"
            class="flex min-h-[52px] w-full items-center justify-between gap-2 px-3.5 py-3 text-left transition hover:bg-white/80"
          >
            <div class="flex min-w-0 items-center gap-3">
              <span
                class="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600"
              >
                <t-icon :name="item.icon" size="16px" />
              </span>
              <div class="min-w-0">
                <div class="truncate text-[14px] font-bold text-slate-800">{{ item.title }}</div>
                <div v-if="item.desc" class="truncate text-[12px] font-medium text-slate-600">
                  {{ item.desc }}
                </div>
              </div>
            </div>
            <t-icon name="chevron-right" size="16px" class="shrink-0 text-slate-500" />
          </router-link>

          <button
            v-else
            type="button"
            :disabled="item.disabled"
            :data-testid="`profile-menu-${item.key}`"
            :class="[
              'flex min-h-[52px] w-full items-center justify-between gap-2 px-3.5 py-3 text-left transition',
              item.disabled ? 'cursor-default' : 'hover:bg-white/80',
            ]"
            @click="!item.disabled && item.action?.()"
          >
            <div class="flex min-w-0 items-center gap-3">
              <span
                class="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600"
              >
                <t-icon :name="item.icon" size="16px" />
              </span>
              <div class="min-w-0">
                <div class="truncate text-[14px] font-bold text-slate-800">{{ item.title }}</div>
                <div v-if="item.desc" class="truncate text-[12px] font-medium text-slate-600">
                  {{ item.desc }}
                </div>
              </div>
            </div>
            <t-icon
              v-if="!item.disabled"
              name="chevron-right"
              size="16px"
              class="shrink-0 text-slate-500"
            />
          </button>
        </template>
      </div>
    </section>

    <!-- System Preferences -->
    <section>
      <div class="mb-1.5 px-1 text-[12px] font-bold text-slate-600">
        {{ t('profileMenu.sectionPreferences') }}
      </div>
      <div
        class="divide-y divide-slate-200/80 overflow-hidden rounded-2xl border border-slate-300 bg-slate-50/70"
      >
        <!-- Language Toggle -->
        <div class="flex min-h-[52px] items-center justify-between gap-3 px-3.5 py-3">
          <div class="flex min-w-0 items-center gap-3">
            <span
              class="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600"
            >
              <t-icon name="translate" size="16px" />
            </span>
            <span class="truncate text-[14px] font-bold text-slate-800">
              {{ t('auth.profile.language') }}
            </span>
          </div>
          <div class="inline-flex shrink-0 rounded-xl border border-slate-200 bg-white p-1">
            <button
              type="button"
              :disabled="updatingLocale"
              class="min-h-[34px] rounded-lg px-2.5 py-1 text-[12px] font-bold transition"
              :class="
                currentLocale === 'zh-CN'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              "
              @click="switchLanguage('zh-CN')"
            >
              {{ t('auth.profile.languageZh') }}
            </button>
            <button
              type="button"
              :disabled="updatingLocale"
              class="min-h-[34px] rounded-lg px-2.5 py-1 text-[12px] font-bold transition"
              :class="
                currentLocale === 'en-US'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              "
              @click="switchLanguage('en-US')"
            >
              {{ t('auth.profile.languageEn') }}
            </button>
          </div>
        </div>

        <!-- Install to Desktop -->
        <button
          type="button"
          data-testid="pwa-install-entry"
          class="flex min-h-[52px] w-full items-center justify-between gap-2 px-3.5 py-3 text-left transition hover:bg-white/80"
          @click="installGuideVisible = true"
        >
          <div class="flex min-w-0 items-center gap-3">
            <span
              class="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600"
            >
              <t-icon name="app" size="16px" />
            </span>
            <div class="min-w-0">
              <div class="truncate text-[14px] font-bold text-slate-800">
                {{ t('pwaUpdate.entryInstall') }}
              </div>
              <div class="truncate text-[12px] font-medium text-slate-600">
                {{ installEntryDesc }}
              </div>
            </div>
          </div>
          <t-icon name="chevron-right" size="16px" class="shrink-0 text-slate-500" />
        </button>

        <!-- Check for Updates -->
        <button
          type="button"
          data-testid="pwa-update-check-entry"
          :disabled="checkingUpdate"
          class="flex min-h-[52px] w-full items-center justify-between gap-2 px-3.5 py-3 text-left transition hover:bg-white/80 disabled:opacity-70"
          @click="handleCheckUpdate"
        >
          <div class="flex min-w-0 items-center gap-3">
            <span
              class="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600"
            >
              <t-icon name="refresh" size="16px" />
            </span>
            <div class="min-w-0">
              <div class="truncate text-[14px] font-bold text-slate-800">
                {{ checkingUpdate ? t('pwaUpdate.entryChecking') : t('pwaUpdate.entryCheck') }}
              </div>
              <div class="truncate text-[12px] font-medium text-slate-600">
                {{ t('pwaUpdate.entryCheckDesc', { version: APP_VERSION }) }}
              </div>
            </div>
          </div>
          <t-icon name="chevron-right" size="16px" class="shrink-0 text-slate-500" />
        </button>

        <!-- Clear Offline Data -->
        <button
          type="button"
          data-testid="pwa-clear-offline-entry"
          :disabled="clearingCache"
          class="flex min-h-[52px] w-full items-center justify-between gap-2 px-3.5 py-3 text-left transition hover:bg-white/80 disabled:opacity-70"
          @click="handleClearCache"
        >
          <div class="flex min-w-0 items-center gap-3">
            <span
              class="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600"
            >
              <t-icon name="delete" size="16px" />
            </span>
            <div class="min-w-0">
              <div class="truncate text-[14px] font-bold text-slate-800">
                {{ t('pwaUpdate.entryClear') }}
              </div>
              <div class="truncate text-[12px] font-medium text-slate-600">
                {{ t('pwaUpdate.entryClearDesc') }}
              </div>
            </div>
          </div>
          <t-icon name="chevron-right" size="16px" class="shrink-0 text-slate-500" />
        </button>

        <!-- Sign Out -->
        <button
          type="button"
          data-testid="profile-signout-btn"
          class="flex min-h-[52px] w-full items-center justify-between gap-2 px-3.5 py-3 text-left transition hover:bg-rose-50/70"
          @click="signOutConfirmVisible = true"
        >
          <div class="flex min-w-0 items-center gap-3">
            <span
              class="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-rose-200 bg-white text-rose-600"
            >
              <t-icon name="logout" size="16px" />
            </span>
            <div class="min-w-0">
              <div class="truncate text-[14px] font-bold text-rose-700">
                {{ t('profileMenu.signOut') }}
              </div>
              <div class="truncate text-[12px] font-medium text-slate-600">
                {{ t('profileMenu.signOutDesc') }}
              </div>
            </div>
          </div>
          <t-icon name="chevron-right" size="16px" class="shrink-0 text-slate-500" />
        </button>

        <!-- Deactivate Account -->
        <router-link
          to="/account/security"
          class="flex min-h-[52px] w-full items-center justify-between gap-2 px-3.5 py-3 text-left transition hover:bg-white/80"
        >
          <div class="flex min-w-0 items-center gap-3">
            <span
              class="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600"
            >
              <t-icon name="user-clear" size="16px" />
            </span>
            <div class="min-w-0">
              <div class="truncate text-[14px] font-bold text-slate-800">
                {{ t('profileMenu.deactivateAccount') }}
              </div>
              <div class="truncate text-[12px] font-medium text-slate-600">
                {{ t('profileMenu.deactivateAccountDesc') }}
              </div>
            </div>
          </div>
          <t-icon name="chevron-right" size="16px" class="shrink-0 text-slate-500" />
        </router-link>
      </div>
    </section>

    <!-- Legal & About -->
    <section>
      <div class="mb-1.5 px-1 text-[12px] font-bold text-slate-600">
        {{ t('profileMenu.sectionLegalAbout') }}
      </div>
      <div
        class="divide-y divide-slate-200/80 overflow-hidden rounded-2xl border border-slate-300 bg-slate-50/70"
      >
        <router-link
          v-for="legal in legalItems"
          :key="legal.key"
          :to="`/policies/${legal.key}`"
          class="flex min-h-[52px] w-full items-center justify-between gap-2 px-3.5 py-3 text-left transition hover:bg-white/80"
        >
          <div class="flex min-w-0 items-center gap-3">
            <span
              class="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600"
            >
              <t-icon :name="legal.icon" size="16px" />
            </span>
            <div class="min-w-0">
              <div class="truncate text-[14px] font-bold text-slate-800">{{ legal.title }}</div>
              <div class="truncate text-[12px] font-medium text-slate-600">{{ legal.desc }}</div>
            </div>
          </div>
          <t-icon name="chevron-right" size="16px" class="shrink-0 text-slate-500" />
        </router-link>
      </div>
    </section>

    <!-- Edit Nickname / Avatar Popup Sheet -->
    <DreamBottomSheet v-model:visible="editPopup.visible" :title="editPopup.title">
      <div class="space-y-4">
        <div v-if="editPopup.type === 'nickname'" class="space-y-4">
          <DreamFormInput
            v-model="editForm.nickname"
            :maxlength="30"
            :label="t('auth.profile.editNickname')"
            :placeholder="t('auth.profile.editNicknamePlaceholder')"
          />

          <div class="grid grid-cols-2 gap-3">
            <DreamFormInput
              v-model="editForm.firstName"
              :label="t('auth.profile.firstName')"
              :placeholder="t('auth.profile.firstNamePlaceholder')"
            />
            <DreamFormInput
              v-model="editForm.lastName"
              :label="t('auth.profile.lastName')"
              :placeholder="t('auth.profile.lastNamePlaceholder')"
            />
          </div>

          <div class="space-y-1.5">
            <label class="block px-0.5 text-[12px] font-bold text-slate-600">
              {{ t('auth.profile.gender') }}
            </label>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="opt in genderOptions"
                :key="opt.value"
                type="button"
                class="min-h-[40px] rounded-xl border px-3 text-[13px] font-semibold transition"
                :class="
                  editForm.gender === opt.value
                    ? 'border-indigo-500 bg-indigo-50/60 text-indigo-950 ring-1 ring-indigo-500'
                    : 'border-slate-200 bg-slate-50/60 text-slate-700 hover:bg-slate-100'
                "
                @click="editForm.gender = opt.value"
              >
                {{ opt.label }}
              </button>
            </div>
          </div>
        </div>

        <div v-if="editPopup.type === 'avatar'" class="space-y-4">
          <div class="flex items-center gap-4">
            <button
              type="button"
              class="h-16 w-16 shrink-0 cursor-pointer overflow-hidden rounded-full border border-slate-200 bg-slate-100"
              :title="t('common.clickToZoom')"
              :aria-label="t('common.clickToZoom')"
              @click="openImagePreview(editAvatarPreviewUrl, authStore.nickname || t('auth.profile.defaultUser'))"
            >
              <img
                :src="editAvatarPreviewUrl"
                class="h-full w-full object-cover"
                alt="Avatar preview"
              />
            </button>
            <div class="flex-1 space-y-1.5">
              <label
                for="account-avatar-file"
                class="inline-flex h-11 min-h-[44px] cursor-pointer items-center rounded-xl border border-indigo-600 px-4 text-[12px] font-semibold text-indigo-700 hover:bg-indigo-50"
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
              <p class="text-[12px] font-medium text-slate-600">
                {{ t('profile.modal.avatarHint') }}
              </p>
            </div>
          </div>
        </div>
      </div>

      <template #footer>
        <DreamButton variant="primary" block :loading="saving" @click="handleSave">
          {{ saving ? t('auth.profile.saving') : t('auth.profile.confirmSave') }}
        </DreamButton>
      </template>
    </DreamBottomSheet>

    <!-- WeChat QR Upload Sheet (Admin / Monitor) -->
    <DreamBottomSheet
      v-model:visible="wechatQrVisible"
      :title="t('profileMenu.wechatQrModalTitle')"
    >
      <div class="space-y-4">
        <p class="text-[12px] font-medium text-slate-600">
          {{ t('profileMenu.wechatQrModalHint') }}
        </p>
        <div
          v-if="wechatQrPreviewUrl"
          class="flex flex-col items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-4"
        >
          <button
            type="button"
            class="cursor-pointer overflow-hidden rounded-xl border border-slate-200 bg-white transition hover:border-indigo-400"
            :title="t('common.clickToZoom')"
            :aria-label="t('common.clickToZoom')"
            @click="openImagePreview(wechatQrPreviewUrl, t('profileMenu.myWechatQr'))"
          >
            <img
              :src="wechatQrPreviewUrl"
              alt="WeChat QR"
              class="h-44 w-44 object-contain"
            />
          </button>
        </div>
        <label
          for="monitor-wechat-qr-input"
          class="inline-flex h-11 min-h-[44px] w-full cursor-pointer items-center justify-center rounded-xl border border-indigo-600 bg-indigo-50/50 px-4 text-[13px] font-bold text-indigo-700 hover:bg-indigo-50"
        >
          {{
            uploadingWechatQr
              ? t('common.loading')
              : wechatQrUploaded || wechatQrPreviewUrl
                ? t('staff.wechatQrReplace')
                : t('profileMenu.wechatQrUploadBtn')
          }}
          <input
            id="monitor-wechat-qr-input"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            class="hidden"
            :disabled="uploadingWechatQr || clearingWechatQr"
            @change="handleWechatQrUpload"
          />
        </label>
        <DreamButton
          v-if="wechatQrUploaded || wechatQrPreviewUrl"
          variant="danger"
          block
          :loading="clearingWechatQr"
          :disabled="uploadingWechatQr"
          @click="clearQrConfirmVisible = true"
        >
          {{ t('profileMenu.wechatQrClearBtn') }}
        </DreamButton>
      </div>
    </DreamBottomSheet>

    <!-- Clear WeChat QR Confirmation Modal -->
    <DreamModal
      v-model:visible="clearQrConfirmVisible"
      :title="t('profileMenu.confirmClearQrTitle')"
      :subtitle="t('profileMenu.confirmClearQrDesc')"
    >
      <template #footer>
        <DreamButton variant="secondary" :disabled="clearingWechatQr" @click="clearQrConfirmVisible = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton variant="danger" :loading="clearingWechatQr" @click="handleClearWechatQr">
          {{ t('profileMenu.confirmClearQrBtn') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Sign Out Confirmation Modal -->
    <DreamModal
      v-model:visible="signOutConfirmVisible"
      :title="t('auth.profile.signOutConfirmTitle')"
      :subtitle="t('auth.profile.signOutConfirmDesc')"
    >
      <template #footer>
        <DreamButton
          variant="secondary"
          :disabled="signingOut"
          @click="signOutConfirmVisible = false"
        >
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          data-testid="profile-signout-confirm-btn"
          :loading="signingOut"
          @click="handleLogout"
        >
          {{ t('profileMenu.signOut') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Account Avatar Cropper Modal -->
    <AvatarCropperModal
      v-model:visible="accountCropperVisible"
      :file="accountCropperFile"
      :busy="uploadingAvatar"
      @confirm="handleAccountAvatarCropped"
      @cancel="accountCropperFile = null"
    />

    <PwaInstallGuide
      v-model:visible="installGuideVisible"
      :suppress-on-close="installGuideFromHint"
      @installed="appInstalled = true"
    />

    <DreamImagePreviewModal
      v-model:visible="imagePreviewVisible"
      :src="imagePreviewSrc"
      :title="imagePreviewTitle"
      :subtitle="imagePreviewSubtitle"
      :loading="imagePreviewLoading"
      :error-message="imagePreviewError"
    />
  </main>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Toast, Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../stores/auth';
import { useProfileStore } from '../stores/profile';
import { updateMePreferences, requestAvatarUploadUrl, type AccountGender } from '../api/auth';
import { getPrivateReadUrl, uploadFileToPresignedUrl } from '../api/file';
import {
  getMyTeacherProfile,
  ImageUploadValidationError,
  updateMyMonitorQr,
  uploadOriginalImageAsset,
  type TeacherSelfMonitorInfo,
  type TeacherSelfProfileDto,
} from '../api/staff';
import { setLocale, type SupportedLocale } from '../i18n';
import {
  getPwaInstallState,
  requestManualAppUpdateCheck,
  subscribeInstallEvents,
} from '../pwa/registerPwa';
import { APP_VERSION } from '../utils/appVersion';
import { resolveApiErrorMessage } from '../utils/apiError';
import { clearL3Snapshots } from '../utils/l3Cache';
import { maskEmail } from '../utils/password';
import { readBrowserInstallEnv } from '../utils/pwaBrowserEnv';
import { resolveUpdateNotice } from '../utils/pwaUiLogic';
import AvatarCropperModal from '../components/AvatarCropperModal.vue';
import PwaInstallGuide from '../components/PwaInstallGuide.vue';
import PwaInstallHint from '../components/PwaInstallHint.vue';
import { DreamBottomSheet, DreamButton, DreamCard, DreamFormInput, DreamImagePreviewModal, DreamModal } from '../components/ui';

interface MenuItem {
  key: string;
  icon: string;
  title: string;
  desc?: string;
  to?: string;
  disabled?: boolean;
  action?: () => void;
}

interface MenuSection {
  key: string;
  title: string;
  items: MenuItem[];
}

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
const installEntryDesc = computed(() =>
  appInstalled.value
    ? t('pwaUpdate.entryInstalledDesc')
    : t('pwaUpdate.entryInstallDesc')
);

const saving = ref(false);
const updatingLocale = ref(false);
const clearingCache = ref(false);
const checkingUpdate = ref(false);
const installGuideVisible = ref(false);
// The hint already suppresses for 7 days when opened; the settings row is a
// read-only manual entry and must not re-arm suppression just by being viewed.
const installGuideFromHint = ref(false);
const appInstalled = ref(
  readBrowserInstallEnv(false).isStandalone || getPwaInstallState().isInstalled
);
const uploadingAvatar = ref(false);
const accountCropperVisible = ref(false);
const accountCropperFile = ref<File | null>(null);
const wechatQrVisible = ref(false);
const uploadingWechatQr = ref(false);
const clearingWechatQr = ref(false);
const wechatQrUploaded = ref(false);
const wechatQrPreviewUrl = ref('');
const signOutConfirmVisible = ref(false);
const signingOut = ref(false);
const imagePreviewVisible = ref(false);
const imagePreviewSrc = ref('');
const imagePreviewTitle = ref('');
const imagePreviewSubtitle = ref('');
const imagePreviewLoading = ref(false);
const imagePreviewError = ref('');
let imagePreviewToken = 0;

const teacherSelfProfile = ref<TeacherSelfProfileDto | null>(null);
const teacherSelfLoading = ref(false);

const profileAvatarUrl = computed(
  () =>
    authStore.userInfo?.avatar_url ||
    authStore.userInfo?.avatar ||
    'https://tdesign.gtimg.com/mobile/demos/avatar1.png'
);

const editAvatarPreviewUrl = computed(() => editForm.avatar || profileAvatarUrl.value);

function openImagePreview(src: string, title = '', subtitle = ''): void {
  if (!src) return;
  imagePreviewToken += 1;
  imagePreviewSrc.value = src;
  imagePreviewTitle.value = title;
  imagePreviewSubtitle.value = subtitle;
  imagePreviewLoading.value = false;
  imagePreviewError.value = '';
  imagePreviewVisible.value = true;
}

async function openTeacherMonitorQr(monitor: TeacherSelfMonitorInfo): Promise<void> {
  if (!monitor.wechatQrKey) return;
  imagePreviewToken += 1;
  const currentToken = imagePreviewToken;
  imagePreviewSrc.value = '';
  imagePreviewTitle.value = t('profileMenu.myMonitorWithName', { name: monitor.displayName });
  imagePreviewSubtitle.value = t('staff.wechatQrPreviewTitle');
  imagePreviewLoading.value = true;
  imagePreviewError.value = '';
  imagePreviewVisible.value = true;
  try {
    const res = await getPrivateReadUrl({
      key: monitor.wechatQrKey,
      resourceType: 'monitor_wechat_qr',
      resourceId: monitor.id,
    });
    if (currentToken !== imagePreviewToken || !imagePreviewVisible.value) return;
    imagePreviewSrc.value = res.readUrl;
  } catch (error: unknown) {
    if (currentToken !== imagePreviewToken || !imagePreviewVisible.value) return;
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    imagePreviewError.value = resolveApiErrorMessage(
      errData,
      undefined,
      error instanceof Error ? error.message : t('common.loadFailed')
    );
  } finally {
    if (currentToken === imagePreviewToken) {
      imagePreviewLoading.value = false;
    }
  }
}

async function loadTeacherSelfProfile(): Promise<void> {
  if (teacherSelfLoading.value) return;
  teacherSelfLoading.value = true;
  try {
    teacherSelfProfile.value = await getMyTeacherProfile();
  } catch {
    teacherSelfProfile.value = null;
  } finally {
    teacherSelfLoading.value = false;
  }
}

const editPopup = reactive({
  visible: false,
  type: '' as '' | 'nickname' | 'avatar',
  title: '',
});

const editForm = reactive({
  nickname: '',
  firstName: '',
  lastName: '',
  gender: 'unknown' as AccountGender,
  avatar: '',
});

function normalizeAccountGender(value?: string): AccountGender {
  if (value === 'male' || value === 'female' || value === 'unknown') {
    return value;
  }
  return 'unknown';
}

const genderOptions = computed<Array<{ value: AccountGender; label: string }>>(() => [
  { value: 'male', label: t('auth.profile.genderMale') },
  { value: 'female', label: t('auth.profile.genderFemale') },
  { value: 'unknown', label: t('auth.profile.genderUndisclosed') },
]);

const kidsDesc = computed(() =>
  profileStore.profileCount > 0
    ? t('profileMenu.multiChildProfilesDesc', { count: profileStore.profileCount })
    : t('profileMenu.multiChildProfilesEmptyDesc')
);

const wechatQrDesc = computed(() =>
  wechatQrUploaded.value
    ? t('profileMenu.myWechatQrUploaded')
    : t('profileMenu.myWechatQrEmpty')
);

const accountSecurityItems = computed<MenuItem[]>(() => [
  {
    key: 'change-password',
    icon: 'lock-on',
    title: t('profileMenu.changePassword'),
    desc: t('profileMenu.changePasswordDesc'),
    to: '/account/change-password',
  },
  {
    key: 'change-email',
    icon: 'mail',
    title: t('profileMenu.changeEmail'),
    desc: t('profileMenu.changeEmailDesc'),
    to: '/account/change-email',
  },
  {
    key: 'security',
    icon: 'secured',
    title: t('profileMenu.accountSecurityCenter'),
    desc: t('profileMenu.accountSecurityDesc'),
    to: '/account/security',
  },
]);

const roleSections = computed<MenuSection[]>(() => {
  const role = authStore.primaryRole;

  if (role === 'admin') {
    return [
      {
        key: 'admin-governance',
        title: t('profileMenu.sectionPlatformGovernance'),
        items: [
          {
            key: 'admins',
            icon: 'secured',
            title: t('profileMenu.adminManagement'),
            desc: authStore.isPermanentPrimary
              ? t('profileMenu.adminManagementMasterDesc')
              : t('profileMenu.adminManagementReadonlyDesc'),
            to: '/admin/admins',
          },
          {
            key: 'monitors',
            icon: 'usergroup',
            title: t('profileMenu.monitorManagement'),
            desc: t('profileMenu.monitorManagementDesc'),
            to: '/admin/monitors',
          },
          {
            key: 'invites',
            icon: 'link',
            title: t('profileMenu.accountInviteManagement'),
            desc: t('profileMenu.accountInviteManagementDesc'),
            to: '/admin/invites',
          },
          {
            key: 'teachers',
            icon: 'user-circle',
            title: t('profileMenu.teacherManagement'),
            desc: t('profileMenu.teacherManagementDesc'),
            to: '/admin/teachers',
          },
          {
            key: 'trials',
            icon: 'user-add',
            title: t('profileMenu.trialStudentManagement'),
            desc: t('profileMenu.trialStudentManagementDesc'),
            to: '/admin/students',
          },
          {
            key: 'classes',
            icon: 'view-module',
            title: t('profileMenu.classManagement'),
            desc: t('profileMenu.classManagementDesc'),
            to: '/admin/classes',
          },
        ],
      },
      {
        key: 'admin-dicts',
        title: t('profileMenu.sectionBaseDict'),
        items: [
          ...(authStore.isPermanentPrimary
            ? [
                {
                  key: 'price-tiers',
                  icon: 'currency-exchange',
                  title: t('profileMenu.priceTierDict'),
                  desc: t('profileMenu.priceTierDictDesc'),
                  to: '/admin/price-tiers',
                },
              ]
            : []),
          {
            key: 'coursewares',
            icon: 'book',
            title: t('profileMenu.coursewareLib'),
            desc: t('profileMenu.coursewareLibDesc'),
            to: '/admin/coursewares',
          },
          {
            key: 'system-settings',
            icon: 'setting',
            title: t('profileMenu.systemSettings'),
            desc: t('profileMenu.systemSettingsReadonlyDesc'),
            to: '/admin/settings',
          },
        ],
      },
      {
        key: 'admin-family-account',
        title: t('profileMenu.sectionFamilyAccount'),
        items: [
          {
            key: 'kids',
            icon: 'user',
            title: t('profileMenu.multiChildProfiles'),
            desc: kidsDesc.value,
            to: '/parent/students',
          },
          {
            key: 'orders',
            icon: 'wallet',
            title: t('profileMenu.familyOrdersAdmin'),
            desc: t('profileMenu.familyOrdersAdminDesc'),
            to: '/parent/assets',
          },
          {
            key: 'wechat-qr',
            icon: 'qrcode',
            title: t('profileMenu.myWechatQr'),
            desc: wechatQrDesc.value,
            action: () => {
              wechatQrVisible.value = true;
            },
          },
          ...accountSecurityItems.value,
        ],
      },
    ];
  }

  if (role === 'monitor') {
    return [
      {
        key: 'monitor-family',
        title: t('profileMenu.sectionFamilyKids'),
        items: [
          {
            key: 'kids',
            icon: 'user',
            title: t('profileMenu.multiChildProfiles'),
            desc: kidsDesc.value,
            to: '/parent/students',
          },
          {
            key: 'orders',
            icon: 'wallet',
            title: t('profileMenu.familyOrdersParent'),
            desc: t('profileMenu.familyOrdersParentDesc'),
            to: '/parent/assets',
          },
        ],
      },
      {
        key: 'monitor-card',
        title: t('profileMenu.sectionMonitorCard'),
        items: [
          {
            key: 'monitor-invites',
            icon: 'link',
            title: t('profileMenu.monitorInviteManagement'),
            desc: t('profileMenu.monitorInviteManagementDesc'),
            to: '/monitor/invites',
          },
          {
            key: 'wechat-qr',
            icon: 'qrcode',
            title: t('profileMenu.myWechatQr'),
            desc: wechatQrDesc.value,
            action: () => {
              wechatQrVisible.value = true;
            },
          },
        ],
      },
      {
        key: 'monitor-security',
        title: t('profileMenu.sectionAccountSecurity'),
        items: accountSecurityItems.value,
      },
    ];
  }

  if (role === 'teacher') {
    const monitor = teacherSelfProfile.value?.monitor ?? null;
    const monitorItem: MenuItem = monitor
      ? {
          key: 'teacher-monitor',
          icon: 'qrcode',
          title: t('profileMenu.myMonitorWithName', { name: monitor.displayName }),
          desc: monitor.wechatQrKey
            ? t('profileMenu.myMonitorQrHint')
            : t('profileMenu.myMonitorNoQr'),
          disabled: !monitor.wechatQrKey,
          action: monitor.wechatQrKey ? () => void openTeacherMonitorQr(monitor) : undefined,
        }
      : {
          key: 'teacher-monitor',
          icon: 'user',
          title: t('profileMenu.myMonitorTitle'),
          desc: teacherSelfLoading.value
            ? t('common.loading')
            : t('profileMenu.myMonitorUnbound'),
          disabled: true,
        };

    return [
      {
        key: 'teacher-profile',
        title: t('profileMenu.sectionTeacherProfile'),
        items: [
          {
            key: 'teacher-card',
            icon: 'user-circle',
            title: t('profileMenu.myTeacherCard'),
            desc: t('profileMenu.myTeacherCardDesc'),
            to: '/teacher/card',
          },
          monitorItem,
          {
            key: 'teacher-pay',
            icon: 'wallet',
            title: t('profileMenu.weeklyPayReconcile'),
            desc: t('profileMenu.weeklyPayReconcileDesc'),
            to: '/finance/salary-reports',
          },
          {
            key: 'teacher-reports',
            icon: 'chart-bar',
            title: t('profileMenu.myData'),
            desc: t('profileMenu.myDataDesc'),
            to: '/teacher/reports',
          },
        ],
      },
      {
        key: 'teacher-security',
        title: t('profileMenu.sectionAccountSecurity'),
        items: accountSecurityItems.value,
      },
    ];
  }

  return [
    {
      key: 'parent-family',
      title: t('profileMenu.sectionFamilyKids'),
      items: [
        {
          key: 'kids',
          icon: 'user',
          title: t('profileMenu.multiChildProfiles'),
          desc: kidsDesc.value,
          to: '/parent/students',
        },
        {
          key: 'orders',
          icon: 'wallet',
          title: t('profileMenu.familyOrdersParent'),
          desc: t('profileMenu.familyOrdersParentDesc'),
          to: '/parent/assets',
        },
      ],
    },
    {
      key: 'parent-security',
      title: t('profileMenu.sectionAccountSecurity'),
      items: accountSecurityItems.value,
    },
  ];
});

const legalItems = computed(() => [
  {
    key: 'terms',
    icon: 'file',
    title: t('profileMenu.termsOfService'),
    desc: t('profileMenu.termsOfServiceDesc'),
  },
  {
    key: 'privacy',
    icon: 'secured',
    title: t('profileMenu.privacyPolicy'),
    desc: t('profileMenu.privacyPolicyDesc'),
  },
  {
    key: 'about',
    icon: 'info-circle',
    title: t('profileMenu.aboutDream'),
    desc: t('profileMenu.aboutDreamDesc'),
  },
]);

let unsubscribeInstallEvents: (() => void) | undefined;

watch(installGuideVisible, (visible) => {
  if (!visible) installGuideFromHint.value = false;
});

function openInstallGuideFromHint(): void {
  installGuideFromHint.value = true;
  installGuideVisible.value = true;
}

watch(
  () => authStore.primaryRole,
  (role) => {
    if (role === 'teacher') {
      void loadTeacherSelfProfile();
    }
  },
  { immediate: true }
);

onMounted(() => {
  authStore.fetchAuthUser();
  profileStore.fetchProfiles().catch(() => {
    // Ignore initial profile fetch error
  });
  unsubscribeInstallEvents = subscribeInstallEvents((event) => {
    if (event.isInstalled) appInstalled.value = true;
  });
});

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

onBeforeUnmount(() => {
  revokeQrPreviewUrl();
  unsubscribeInstallEvents?.();
  unsubscribeInstallEvents = undefined;
});

function revokeQrPreviewUrl() {
  if (
    wechatQrPreviewUrl.value &&
    wechatQrPreviewUrl.value.startsWith('blob:') &&
    typeof URL !== 'undefined' &&
    typeof URL.revokeObjectURL === 'function'
  ) {
    URL.revokeObjectURL(wechatQrPreviewUrl.value);
  }
}

function resolveWechatQrUploadErrorMessage(error: unknown): string {
  if (error instanceof ImageUploadValidationError) {
    return error.code === 'IMAGE_TOO_LARGE'
      ? t('staff.qrUploadTooLarge')
      : t('staff.qrUploadInvalid');
  }
  const errData = (error as { response?: { data?: unknown } })?.response?.data;
  return resolveApiErrorMessage(
    errData,
    undefined,
    error instanceof Error ? error.message : t('common.failed')
  );
}

async function handleWechatQrUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || uploadingWechatQr.value) return;
  uploadingWechatQr.value = true;
  try {
    const key = await uploadOriginalImageAsset(file, 'monitor_wechat_qr', file.name);
    const updated = await updateMyMonitorQr(key);
    revokeQrPreviewUrl();
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      wechatQrPreviewUrl.value = URL.createObjectURL(file);
    } else if (updated.wechatQrKey && updated.id) {
      const readRes = await getPrivateReadUrl({
        key: updated.wechatQrKey,
        resourceType: 'monitor_wechat_qr',
        resourceId: updated.id,
      });
      wechatQrPreviewUrl.value = readRes.readUrl;
    }
    wechatQrUploaded.value = true;
    Toast({ message: t('profileMenu.wechatQrUploadedSuccess'), theme: 'success' });
  } catch (error: unknown) {
    Toast({
      message: resolveWechatQrUploadErrorMessage(error),
      theme: 'error',
    });
  } finally {
    uploadingWechatQr.value = false;
  }
}

const clearQrConfirmVisible = ref(false);

async function handleClearWechatQr(): Promise<void> {
  if (clearingWechatQr.value) return;
  clearingWechatQr.value = true;
  try {
    await updateMyMonitorQr(null);
    revokeQrPreviewUrl();
    wechatQrPreviewUrl.value = '';
    wechatQrUploaded.value = false;
    clearQrConfirmVisible.value = false;
    Toast({ message: t('profileMenu.wechatQrClearedSuccess'), theme: 'success' });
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
    clearingWechatQr.value = false;
  }
}

function openEdit(type: 'nickname' | 'avatar') {
  editPopup.type = type;
  editPopup.visible = true;
  if (type === 'nickname') {
    editPopup.title = t('auth.profile.editNickname');
    editForm.nickname = authStore.nickname || '';
    editForm.firstName =
      authStore.userInfo?.firstName || authStore.userInfo?.first_name || '';
    editForm.lastName = authStore.userInfo?.lastName || authStore.userInfo?.last_name || '';
    editForm.gender = normalizeAccountGender(authStore.userInfo?.gender);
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
      if (Array.from(editForm.nickname.trim()).length > 30) {
        Toast({ message: t('auth.profile.nicknameTooLong'), theme: 'error' });
        return;
      }
      await authStore.updateProfile({
        nickname: editForm.nickname.trim(),
        firstName: editForm.firstName.trim() || undefined,
        lastName: editForm.lastName.trim() || undefined,
        gender: normalizeAccountGender(editForm.gender),
      });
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
    Toast({ message: t('auth.profile.languageUpdated'), theme: 'success' });
  } finally {
    updatingLocale.value = false;
  }
}

async function handleCheckUpdate() {
  if (checkingUpdate.value) return;
  checkingUpdate.value = true;
  try {
    const result = await requestManualAppUpdateCheck();
    const notice = resolveUpdateNotice(result);
    Toast({ message: t(notice.copyKey), theme: notice.theme });
  } catch {
    Toast({ message: t('pwaUpdate.updateUnavailable'), theme: 'error' });
  } finally {
    checkingUpdate.value = false;
  }
}

async function handleClearCache() {
  if (clearingCache.value) return;
  clearingCache.value = true;
  try {
    await clearL3Snapshots();
    Toast({ message: t('pwaUpdate.offlineDataCleared'), theme: 'success' });
  } finally {
    clearingCache.value = false;
  }
}

async function handleLogout() {
  if (signingOut.value) return;
  signingOut.value = true;
  try {
    await authStore.logout();
    signOutConfirmVisible.value = false;
    Toast({ message: t('auth.profile.logoutSuccess'), theme: 'success' });
    await router.push('/login');
  } finally {
    signingOut.value = false;
  }
}
</script>
