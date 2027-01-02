<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="min-h-full bg-slate-50">
    <form
      class="mx-auto w-full max-w-[640px] space-y-3 px-4 py-4 pb-28"
      novalidate
      @submit.prevent="handleSubmit"
    >
      <!-- Top Error Banner -->
      <DreamCard v-if="formError" variant="rose" padding="p-3">
        <p class="text-[12px] font-medium text-rose-700">{{ formError }}</p>
      </DreamCard>

      <!-- Official Student Mode (Parent Only: /parent/students/new) -->
      <template v-if="isOfficialMode">
        <!-- Section 1: Student Identity Info -->
        <section class="space-y-3.5 rounded-2xl border border-slate-200/80 bg-white p-4">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">
              1
            </span>
            <h2 class="text-[14px] font-bold text-slate-900">
              {{ t('students.form.section1Title') }}
            </h2>
          </div>

          <!-- Pet Name (realName) -->
          <DreamFormInput
            v-model="officialForm.realName"
            :maxlength="32"
            :label="t('students.fields.realName')"
            :error="fieldErrors.realName"
          />

          <!-- English Name + Surname Initial + Age -->
          <div class="grid grid-cols-[1fr_76px_76px] gap-2">
            <DreamFormInput
              v-model="officialForm.englishName"
              required
              :maxlength="24"
              :label="t('students.fields.englishName')"
              :error="fieldErrors.englishName"
            />
            <DreamFormInput
              v-model="officialForm.surnameInitial"
              required
              :maxlength="1"
              :label="t('students.fields.surnameInitial')"
              :error="fieldErrors.surnameInitial"
            />
            <DreamFormInput
              v-model="officialForm.age"
              type="number"
              inputmode="numeric"
              :label="t('students.fields.age')"
              :hint="t('students.ageHintOptional')"
              :error="fieldErrors.age"
            />
          </div>

          <!-- Nickname Suffix -->
          <div class="w-40">
            <DreamFormInput
              v-model="officialForm.nicknameSuffix"
              :maxlength="2"
              :label="t('students.fields.nicknameSuffix')"
              :error="fieldErrors.nicknameSuffix"
            />
          </div>

          <!-- Gender Selector Pills -->
          <div class="space-y-1.5">
            <span class="block px-0.5 text-[12px] font-bold text-slate-600">
              {{ t('students.fields.gender') }}
            </span>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="genderOpt in (['male', 'female', 'undisclosed'] as const)"
                :key="genderOpt"
                type="button"
                :class="[
                  'h-11 rounded-xl border px-2 text-[14px] font-semibold transition',
                  officialForm.gender === genderOpt
                    ? 'border-indigo-500 bg-indigo-50/60 text-indigo-950 ring-1 ring-indigo-500'
                    : 'border-slate-200 bg-slate-50/60 text-slate-700 hover:bg-slate-100',
                ]"
                @click="officialForm.gender = genderOpt"
              >
                {{ t(`students.gender.${genderOpt}`) }}
              </button>
            </div>
          </div>

          <!-- Live Canonical Nickname Preview & Availability -->
          <div class="space-y-1 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
            <div class="flex items-center justify-between text-[12px]">
              <span class="font-semibold text-slate-700">
                {{ t('students.nicknamePreviewTitle') }}
              </span>
              <span class="font-medium text-slate-600">
                {{ t('students.nicknameUniqueHint') }}
              </span>
            </div>
            <div
              class="break-all font-mono text-[18px] font-bold"
              :class="previewCanonicalNickname ? 'text-slate-900' : 'text-slate-600'"
            >
              {{ previewCanonicalNickname || t('students.nicknamePlaceholderHint') }}
            </div>
            <div class="min-h-[18px] text-[12px] font-medium">
              <span v-if="checkingNickname" class="text-amber-700">
                {{ t('students.checkingNickname') }}
              </span>
              <span v-else-if="nicknameCheckResult?.available" class="text-emerald-700">
                ✓ {{ t('students.nicknameAvailable') }}
              </span>
              <span
                v-else-if="nicknameCheckResult && !nicknameCheckResult.available"
                class="text-amber-700"
              >
                {{
                  t('students.nicknameTaken', {
                    suggestions: (nicknameCheckResult.suggestions ?? []).join(', '),
                  })
                }}
              </span>
            </div>
          </div>
        </section>

        <!-- Section 2: Contact Info & ClassIn QR -->
        <section class="space-y-3.5 rounded-2xl border border-slate-200/80 bg-white p-4">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">
              2
            </span>
            <h2 class="text-[14px] font-bold text-slate-900">
              {{ t('students.fields.contactInfo') }}
            </h2>
          </div>

          <DreamFormInput
            v-model="officialForm.contactInfo"
            name="contactInfo"
            data-testid="official-contact-info-input"
            required
            :maxlength="64"
            :label="t('students.fields.contactInfo')"
            :placeholder="t('students.contactInfoPlaceholder')"
            :error="fieldErrors.contactInfo"
          />

          <StudentClassinQrField
            v-model="officialForm.classinQrKey"
            input-id="official-classin-qr-upload"
            test-id-prefix="official-classin-qr"
            @uploading-change="uploadingOfficialQr = $event"
          />
        </section>

        <!-- Section 3: Avatar & Save Hint -->
        <section class="space-y-3.5 rounded-2xl border border-slate-200/80 bg-white p-4">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">
              3
            </span>
            <h2 class="text-[14px] font-bold text-slate-900">
              {{ t('students.form.section3Title') }}
            </h2>
          </div>

          <div class="flex items-center gap-3.5">
            <button
              v-if="officialAvatarPreviewUrl"
              type="button"
              class="relative grid h-16 w-16 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-full border border-slate-300 bg-slate-50/70 transition hover:border-indigo-500"
              :title="t('common.clickToZoom')"
              :aria-label="t('common.clickToZoom')"
              @click="
                openAvatarPreview(
                  officialAvatarPreviewUrl,
                  previewCanonicalNickname || officialForm.realName || ''
                )
              "
            >
              <img :src="officialAvatarPreviewUrl" alt="Avatar" class="h-full w-full object-cover" />
            </button>
            <label
              v-else
              for="student-avatar-upload"
              class="relative grid h-16 w-16 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-full border border-slate-300 bg-slate-50/70 transition hover:border-indigo-500"
            >
              <span class="text-[18px] font-bold text-slate-600">
                {{ (officialForm.englishName || officialForm.realName || '?').slice(0, 1).toUpperCase() }}
              </span>
            </label>
            <div class="min-w-0 flex-1">
              <label
                for="student-avatar-upload"
                class="inline-flex h-9 cursor-pointer items-center rounded-xl border border-slate-300 bg-white px-3 text-[13px] font-semibold text-slate-800 transition hover:bg-slate-50"
              >
                {{ t('students.avatarUploadLabel') }}
                <input
                  id="student-avatar-upload"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  class="hidden"
                  @change="handleOfficialAvatarSelect"
                />
              </label>
              <p class="mt-1 text-[12px] font-medium text-slate-600">
                {{ officialForm.avatarKey ? t('students.avatarUploaded') : t('students.avatarHint') }}
              </p>
            </div>
          </div>

          <p class="text-[12px] font-medium leading-relaxed text-slate-600">
            {{ t('students.form.section3SaveHint') }}
          </p>
        </section>
      </template>

      <!-- Trial Student Mode (Admin / Monitor Only: /admin/students/new or /monitor/students/new) -->
      <template v-else>
        <!-- Full / Quick Mode Toggle -->
        <div class="flex rounded-xl bg-slate-200/70 p-1">
          <button
            type="button"
            :class="[
              'h-9 flex-1 rounded-lg text-[13px] font-semibold transition',
              trialMode === 'full' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600',
            ]"
            @click="trialMode = 'full'"
          >
            {{ t('students.trialModeFull') }}
          </button>
          <button
            type="button"
            :class="[
              'h-9 flex-1 rounded-lg text-[13px] font-semibold transition',
              trialMode === 'quick' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600',
            ]"
            @click="trialMode = 'quick'"
          >
            {{ t('students.trialModeQuick') }}
          </button>
        </div>

        <DreamCard variant="amber" padding="px-3 py-2.5">
          <p class="text-[12px] font-medium leading-relaxed text-amber-900">
            {{ t('students.trial30DayNotice') }}
          </p>
        </DreamCard>

        <!-- Section 1: Trial Student Identity Info -->
        <section class="space-y-3.5 rounded-2xl border border-slate-200/80 bg-white p-4">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">
              1
            </span>
            <h2 class="text-[14px] font-bold text-slate-900">
              {{ t('students.form.section1Title') }}
            </h2>
          </div>

          <template v-if="trialMode === 'quick'">
            <DreamFormInput
              v-model="trialForm.canonicalNickname"
              required
              :label="t('students.fields.nickname')"
              :placeholder="t('students.nicknamePlaceholderHint')"
              :error="fieldErrors.canonicalNickname"
            />
          </template>
          <template v-else>
            <DreamFormInput
              v-model="trialForm.realName"
              :maxlength="32"
              :label="t('students.fields.realName')"
              :error="fieldErrors.realName"
            />
            <div class="grid grid-cols-[1fr_76px_76px] gap-2">
              <DreamFormInput
                v-model="trialForm.englishName"
                required
                :maxlength="24"
                :label="t('students.fields.englishName')"
                :error="fieldErrors.englishName"
              />
              <DreamFormInput
                v-model="trialForm.surnameInitial"
                required
                :maxlength="1"
                :label="t('students.fields.surnameInitial')"
                :error="fieldErrors.surnameInitial"
              />
              <DreamFormInput
                v-model="trialForm.age"
                type="number"
                inputmode="numeric"
                :label="t('students.fields.age')"
                :hint="t('students.ageHintOptional')"
                :error="fieldErrors.age"
              />
            </div>
            <div class="w-40">
              <DreamFormInput
                v-model="trialForm.nicknameSuffix"
                :maxlength="2"
                :label="t('students.fields.nicknameSuffix')"
                :error="fieldErrors.nicknameSuffix"
              />
            </div>
            <div class="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2">
              <span class="text-[11px] font-semibold text-slate-600">
                {{ t('students.nicknamePreviewTitle') }}:
              </span>
              <span class="font-mono text-[14px] font-bold text-slate-900">
                {{ previewTrialNickname || '-' }}
              </span>
            </div>
          </template>
        </section>

        <!-- Section 2: Contact Info & ClassIn QR -->
        <section class="space-y-3.5 rounded-2xl border border-slate-200/80 bg-white p-4">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">
              2
            </span>
            <h2 class="text-[14px] font-bold text-slate-900">
              {{ t('students.fields.contactInfo') }}
            </h2>
          </div>

          <DreamFormInput
            v-model="trialForm.contactInfo"
            name="contactInfo"
            data-testid="trial-contact-info-input"
            required
            :maxlength="64"
            :label="t('students.fields.contactInfo')"
            :placeholder="t('students.contactInfoPlaceholder')"
            :error="fieldErrors.contactInfo"
          />

          <StudentClassinQrField
            v-model="trialForm.classinQrKey"
            input-id="trial-classin-qr-upload"
            test-id-prefix="trial-classin-qr"
            @uploading-change="uploadingTrialQr = $event"
          />
        </section>

        <!-- Section 3: Save Hint -->
        <section class="space-y-2 rounded-2xl border border-slate-200/80 bg-white p-4">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">
              3
            </span>
            <h2 class="text-[14px] font-bold text-slate-900">
              {{ t('students.form.section3Title') }}
            </h2>
          </div>
          <p class="text-[12px] font-medium leading-relaxed text-slate-600">
            {{ t('students.form.section3SaveHint') }}
          </p>
        </section>
      </template>

      <!-- Sticky Bottom CTA Bar -->
      <div class="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div class="mx-auto flex max-w-[640px] gap-2.5">
          <DreamButton variant="secondary" type="button" class="flex-1" @click="handleCancel">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            type="submit"
            class="flex-[2]"
            data-testid="student-create-submit-btn"
            :loading="saving"
            :disabled="uploadingOfficialQr || uploadingTrialQr || uploadingAvatar"
          >
            {{ t('common.save') }}
          </DreamButton>
        </div>
      </div>
    </form>

    <!-- Avatar Cropper Modal (Parent Official Mode) -->
    <AvatarCropperModal
      :visible="cropperVisible"
      :file="pendingAvatarFile"
      :busy="uploadingAvatar"
      @cancel="cropperVisible = false"
      @confirm="handleAvatarCropped"
    />

    <!-- Avatar Lightbox -->
    <DreamImagePreviewModal
      v-model:visible="avatarPreviewVisible"
      :src="avatarPreviewUrl"
      :title="avatarPreviewTitle"
    />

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
  </main>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../../stores/auth';
import { usePageHeaderStore } from '../../stores/pageHeader';
import { useUnsavedChangesGuard } from '../../composables/useUnsavedChangesGuard';
import AvatarCropperModal from '../../components/AvatarCropperModal.vue';
import {
  DreamButton,
  DreamCard,
  DreamFormInput,
  DreamImagePreviewModal,
  DreamModal,
} from '../../components/ui';
import { uploadProportionalWebpAsset } from '../../api/staff';
import { parseApiFormError } from '../../utils/apiError';
import { validateContactInfo } from '../../utils/studentContact';
import StudentClassinQrField from './StudentClassinQrField.vue';
import {
  checkNicknameAvailability,
  createAdminTrialStudent,
  createMonitorTrialStudent,
  createParentStudent,
  type CreateTrialStudentPayload,
  type NicknameAvailabilityDto,
  type StudentGender,
} from '../../api/students';

type CreateRole = 'parent' | 'admin' | 'monitor';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const pageHeaderStore = usePageHeaderStore();

// Strictly lock mode by route path (never trust URL query params to prevent privilege escalation)
const role = computed<CreateRole>(() => {
  const path = route.path;
  if (path.startsWith('/admin/')) return 'admin';
  if (path.startsWith('/monitor/')) return 'monitor';
  return 'parent';
});

const isOfficialMode = computed(() => role.value === 'parent');
const fallbackListPath = computed(() => `/${role.value}/students`);

const saving = ref(false);
const formError = ref('');
const fieldErrors = ref<Record<string, string>>({});

// Parent Official Student Form State
const checkingNickname = ref(false);
const nicknameCheckResult = ref<NicknameAvailabilityDto | null>(null);
const officialAvatarPreviewUrl = ref('');
const cropperVisible = ref(false);
const pendingAvatarFile = ref<File | null>(null);
const uploadingAvatar = ref(false);
const uploadingOfficialQr = ref(false);

const officialForm = reactive({
  realName: '',
  englishName: '',
  surnameInitial: '',
  nicknameSuffix: '',
  age: '' as string | number,
  gender: 'undisclosed' as StudentGender,
  avatarKey: null as string | null,
  contactInfo: '',
  classinQrKey: null as string | null,
});

// Staff Trial Student Form State
const trialMode = ref<'full' | 'quick'>('full');
const uploadingTrialQr = ref(false);
const trialForm = reactive({
  canonicalNickname: '',
  realName: '',
  englishName: '',
  surnameInitial: '',
  nicknameSuffix: '',
  age: '' as string | number,
  contactInfo: '',
  classinQrKey: null as string | null,
});

// Avatar Preview Lightbox State
const avatarPreviewVisible = ref(false);
const avatarPreviewUrl = ref('');
const avatarPreviewTitle = ref('');

let nicknameDebounceTimer: ReturnType<typeof setTimeout> | null = null;

function serializeForm(): string {
  if (isOfficialMode.value) {
    return JSON.stringify({ mode: 'official', officialForm });
  }
  return JSON.stringify({ mode: 'trial', trialMode: trialMode.value, trialForm });
}

const { showLeaveModal, resetBaseline, markClean, confirmLeave, cancelLeave } =
  useUnsavedChangesGuard(serializeForm);

const previewCanonicalNickname = computed(() => {
  const en = officialForm.englishName.trim();
  const initial = officialForm.surnameInitial.trim().toUpperCase();
  if (!en || !initial) {
    return '';
  }
  const ageStr = String(officialForm.age ?? '').trim() || '0';
  const suffix = officialForm.nicknameSuffix.trim().toLowerCase();
  return `${en}${initial}${suffix}${ageStr}`;
});

const previewTrialNickname = computed(() => {
  const en = trialForm.englishName.trim();
  const initial = trialForm.surnameInitial.trim().toUpperCase();
  if (!en || !initial) {
    return '';
  }
  const ageStr = String(trialForm.age ?? '').trim() || '0';
  const suffix = trialForm.nicknameSuffix.trim().toLowerCase();
  return `${en}${initial}${suffix}${ageStr}`;
});

function openAvatarPreview(url: string, title = ''): void {
  if (!url) return;
  avatarPreviewUrl.value = url;
  avatarPreviewTitle.value = title;
  avatarPreviewVisible.value = true;
}

function handleOfficialAvatarSelect(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  pendingAvatarFile.value = file;
  cropperVisible.value = true;
}

async function handleAvatarCropped(payload: { blob: Blob; fileName: string }): Promise<void> {
  uploadingAvatar.value = true;
  formError.value = '';
  try {
    const key = await uploadProportionalWebpAsset(
      payload.blob,
      'student_avatar',
      payload.fileName || 'avatar.webp'
    );
    officialForm.avatarKey = key;
    officialAvatarPreviewUrl.value = URL.createObjectURL(payload.blob);
    cropperVisible.value = false;
  } catch (err) {
    formError.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    uploadingAvatar.value = false;
  }
}

watch(previewCanonicalNickname, (nextNick) => {
  if (nicknameDebounceTimer) {
    clearTimeout(nicknameDebounceTimer);
    nicknameDebounceTimer = null;
  }
  if (!isOfficialMode.value) {
    return;
  }
  if (!nextNick || !/^[A-Za-z]{1,24}[A-Z][a-z]{0,2}\d{1,2}$/.test(nextNick)) {
    nicknameCheckResult.value = null;
    checkingNickname.value = false;
    return;
  }
  checkingNickname.value = true;
  nicknameDebounceTimer = setTimeout(async () => {
    try {
      nicknameCheckResult.value = await checkNicknameAvailability(nextNick);
    } catch {
      nicknameCheckResult.value = null;
    } finally {
      checkingNickname.value = false;
    }
  }, 350);
});

function validateOfficialForm(): boolean {
  const errors: Record<string, string> = {};
  if (!officialForm.englishName.trim()) {
    errors.englishName = t('common.fieldRequired', { field: t('students.fields.englishName') });
  }
  if (!officialForm.surnameInitial.trim()) {
    errors.surnameInitial = t('common.fieldRequired', {
      field: t('students.fields.surnameInitial'),
    });
  }
  const ageStr = String(officialForm.age ?? '').trim();
  const ageNum = ageStr === '' ? 0 : Number(ageStr);
  if (!Number.isInteger(ageNum) || ageNum < 0 || ageNum > 99) {
    errors.age = t('students.validation.ageRange');
  }
  const contactErr = validateContactInfo(officialForm.contactInfo);
  if (contactErr === 'required') {
    errors.contactInfo = t('common.fieldRequired', { field: t('students.fields.contactInfo') });
  } else if (contactErr === 'length') {
    errors.contactInfo = t('students.validation.contactInfoLength');
  }
  fieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    formError.value = firstError;
    return false;
  }
  formError.value = '';
  return true;
}

function validateTrialForm(): boolean {
  const errors: Record<string, string> = {};
  if (trialMode.value === 'quick') {
    if (!trialForm.canonicalNickname.trim()) {
      errors.canonicalNickname = t('common.fieldRequired', {
        field: t('students.fields.nickname'),
      });
    }
  } else {
    if (!trialForm.englishName.trim()) {
      errors.englishName = t('common.fieldRequired', { field: t('students.fields.englishName') });
    }
    if (!trialForm.surnameInitial.trim()) {
      errors.surnameInitial = t('common.fieldRequired', {
        field: t('students.fields.surnameInitial'),
      });
    }
    const ageStr = String(trialForm.age ?? '').trim();
    const ageNum = ageStr === '' ? 0 : Number(ageStr);
    if (!Number.isInteger(ageNum) || ageNum < 0 || ageNum > 99) {
      errors.age = t('students.validation.ageRange');
    }
  }
  const contactErr = validateContactInfo(trialForm.contactInfo);
  if (contactErr === 'required') {
    errors.contactInfo = t('common.fieldRequired', { field: t('students.fields.contactInfo') });
  } else if (contactErr === 'length') {
    errors.contactInfo = t('students.validation.contactInfoLength');
  }
  fieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    formError.value = firstError;
    return false;
  }
  formError.value = '';
  return true;
}

async function submitOfficialStudent(): Promise<void> {
  if (!validateOfficialForm()) return;
  saving.value = true;
  formError.value = '';
  fieldErrors.value = {};
  try {
    const created = await createParentStudent({
      realName: officialForm.realName.trim(),
      englishName: officialForm.englishName.trim(),
      surnameInitial: officialForm.surnameInitial.trim().toUpperCase(),
      nicknameSuffix: officialForm.nicknameSuffix.trim().toLowerCase(),
      age: String(officialForm.age ?? '').trim() === '' ? 0 : Number(officialForm.age),
      gender: officialForm.gender,
      contactInfo: officialForm.contactInfo.trim(),
      ...(officialForm.classinQrKey ? { classinQrKey: officialForm.classinQrKey } : {}),
      ...(officialForm.avatarKey ? { avatarKey: officialForm.avatarKey } : {}),
    });
    await authStore.fetchDreamContext().catch(() => null);
    markClean();
    await router.replace(`/${role.value}/students/${created.id}`);
  } catch (err) {
    const parsed = parseApiFormError(err, {
      realName: t('students.fields.realName'),
      englishName: t('students.fields.englishName'),
      surnameInitial: t('students.fields.surnameInitial'),
      nicknameSuffix: t('students.fields.nicknameSuffix'),
      age: t('students.fields.age'),
      contactInfo: t('students.fields.contactInfo'),
      classinQrKey: t('students.classinQr'),
    });
    fieldErrors.value = parsed.fieldErrors;
    formError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

async function submitTrialStudent(): Promise<void> {
  if (!validateTrialForm()) return;
  saving.value = true;
  formError.value = '';
  fieldErrors.value = {};
  const trimmedContact = trialForm.contactInfo.trim();
  try {
    const payload: CreateTrialStudentPayload =
      trialMode.value === 'quick'
        ? {
            mode: 'quick',
            canonicalNickname: trialForm.canonicalNickname.trim(),
            contactInfo: trimmedContact,
            trialContact: trimmedContact,
            ...(trialForm.classinQrKey ? { classinQrKey: trialForm.classinQrKey } : {}),
          }
        : {
            realName: trialForm.realName.trim(),
            englishName: trialForm.englishName.trim(),
            surnameInitial: trialForm.surnameInitial.trim().toUpperCase(),
            nicknameSuffix: trialForm.nicknameSuffix.trim().toLowerCase(),
            age: String(trialForm.age ?? '').trim() === '' ? 0 : Number(trialForm.age),
            contactInfo: trimmedContact,
            trialContact: trimmedContact,
            ...(trialForm.classinQrKey ? { classinQrKey: trialForm.classinQrKey } : {}),
          };
    const created =
      role.value === 'admin'
        ? await createAdminTrialStudent(payload)
        : await createMonitorTrialStudent(payload);
    markClean();
    await router.replace(`/${role.value}/students/${created.id}`);
  } catch (err) {
    const parsed = parseApiFormError(err, {
      canonicalNickname: t('students.fields.nickname'),
      englishName: t('students.fields.englishName'),
      surnameInitial: t('students.fields.surnameInitial'),
      nicknameSuffix: t('students.fields.nicknameSuffix'),
      age: t('students.fields.age'),
      contactInfo: t('students.fields.contactInfo'),
      trialContact: t('students.fields.contactInfo'),
      classinQrKey: t('students.classinQr'),
    });
    fieldErrors.value = {
      ...parsed.fieldErrors,
      ...(parsed.fieldErrors.trialContact && !parsed.fieldErrors.contactInfo
        ? { contactInfo: parsed.fieldErrors.trialContact }
        : {}),
    };
    formError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

async function handleSubmit(): Promise<void> {
  if (isOfficialMode.value) {
    await submitOfficialStudent();
    return;
  }
  await submitTrialStudent();
}

function handleCancel(): void {
  void router.push(fallbackListPath.value);
}

function syncPageHeader(): void {
  pageHeaderStore.setOverride({
    title: isOfficialMode.value ? t('students.createOfficialTitle') : t('students.createTrialTitle'),
    showBack: true,
    hideBottomTabs: true,
    helpKey: 'students',
  });
}

onMounted(() => {
  syncPageHeader();
  resetBaseline();
});

watch(role, () => {
  formError.value = '';
  fieldErrors.value = {};
  syncPageHeader();
  resetBaseline();
});

onBeforeUnmount(() => {
  if (nicknameDebounceTimer) {
    clearTimeout(nicknameDebounceTimer);
  }
  pageHeaderStore.reset();
});
</script>
