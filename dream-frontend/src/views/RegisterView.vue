<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div class="flex min-h-screen flex-col bg-white text-slate-900">
    <!-- h-16 Gradient Auth Banner -->
    <header class="relative flex h-16 shrink-0 items-center overflow-hidden bg-gradient-to-br from-slate-800 via-indigo-950 to-slate-800 px-4 text-white">
      <div class="relative mx-auto flex w-full max-w-md items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2">
          <router-link
            to="/login"
            class="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 -ml-1 text-[13px] font-semibold text-white/90 transition hover:bg-white/10 active:bg-white/15"
            :aria-label="t('common.back')"
          >
            <t-icon name="chevron-left" size="16px" />
            <span>{{ t('common.back') }}</span>
          </router-link>
          <h1 class="truncate text-[18px] font-bold tracking-tight text-white">
            {{ t('auth.register.title') }}
          </h1>
        </div>
        <div class="inline-flex shrink-0 items-center gap-0.5 rounded-xl bg-white/15 p-0.5 ring-1 ring-white/20">
          <button
            type="button"
            class="rounded-lg px-2.5 py-1 text-[12px] font-semibold transition"
            :class="currentLocale === 'zh-CN' ? 'bg-white text-indigo-700 shadow-sm' : 'text-white/80 hover:bg-white/10'"
            @click="handleManualLocale('zh-CN')"
          >
            中文
          </button>
          <button
            type="button"
            class="rounded-lg px-2.5 py-1 text-[12px] font-semibold transition"
            :class="currentLocale === 'en-US' ? 'bg-white text-indigo-700 shadow-sm' : 'text-white/80 hover:bg-white/10'"
            @click="handleManualLocale('en-US')"
          >
            English
          </button>
        </div>
      </div>
    </header>

    <div class="flex flex-1 flex-col px-5 pt-5 pb-8">
      <p class="mb-4 max-w-md w-full mx-auto text-[14px] font-medium text-slate-600">
        {{ t('auth.register.subtitle') }}
      </p>

      <!-- Invite Inspection Loading -->
      <div
        v-if="inviteChecking"
        class="max-w-md w-full mx-auto mb-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-[13px] font-medium text-slate-600"
      >
        {{ t('auth.register.inviteLoading') }}
      </div>

      <!-- Active Invite Banner with Escape Hatch -->
      <div
        v-else-if="isInviteValid && inviteMeta"
        data-testid="invite-active-banner"
        class="max-w-md w-full mx-auto mb-4 flex items-center justify-between gap-2 rounded-2xl border border-indigo-200 bg-indigo-50/80 px-4 py-2.5"
      >
        <span class="min-w-0 truncate text-[12px] font-bold text-indigo-900">
          {{
            inviteMeta.targetRoleHint === 'teacher'
              ? t('auth.register.inviteBadgeTeacher')
              : t('auth.register.inviteBadgeParent')
          }}
        </span>
        <button
          type="button"
          data-testid="invite-escape-btn"
          class="shrink-0 whitespace-nowrap text-[12px] font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-900"
          @click="switchToRegularRegistration"
        >
          {{ t('auth.register.inviteSwitchToRegular') }}
        </button>
      </div>

      <!-- Invalid / Used / Revoked Invite Card -->
      <div
        v-else-if="inviteInvalidState"
        role="alert"
        data-testid="invite-invalid-card"
        class="max-w-md w-full mx-auto mb-4 rounded-2xl border border-amber-300 bg-amber-50/80 px-4 py-4 space-y-2.5"
      >
        <p class="text-[14px] font-bold text-amber-950">{{ inviteInvalidTitle }}</p>
        <p class="text-[12px] leading-relaxed text-amber-900">{{ inviteInvalidDesc }}</p>
        <div class="flex flex-wrap items-center gap-2 pt-1">
          <DreamButton variant="primary" size="sm" @click="router.push('/login')">
            {{ t('auth.register.inviteGoToLogin') }}
          </DreamButton>
          <DreamButton variant="secondary" size="sm" @click="switchToRegularRegistration">
            {{ t('auth.register.inviteSwitchToRegular') }}
          </DreamButton>
        </div>
      </div>

      <!-- Registration Disabled Notice (Only when NOT using a valid invite link) -->
      <div
        v-if="configLoaded && !authStore.sysConfig.allowRegister && !isInviteValid && !inviteInvalidState"
        role="alert"
        class="max-w-md w-full mx-auto mb-4 rounded-2xl border border-amber-300 bg-amber-50/70 px-4 py-3 text-[12px] text-amber-900 space-y-1"
      >
        <p class="font-bold text-amber-950">{{ t('auth.register.disabledTitle') }}</p>
        <p class="leading-relaxed text-amber-900">{{ t('auth.register.disabledNotice') }}</p>
      </div>

      <!-- Form Section -->
      <form class="flex flex-col gap-4 max-w-md w-full mx-auto" @submit.prevent="onSubmit">
        <!-- Nickname -->
        <div class="space-y-1.5">
          <label class="px-0.5 text-[12px] font-semibold text-slate-700">{{ t('auth.register.nickname') }}</label>
          <t-input
            v-model="formData.nickname"
            type="text"
            :maxlength="30"
            autocomplete="nickname"
            :placeholder="t('auth.register.nicknamePlaceholder')"
            :status="nicknameError ? 'error' : 'default'"
            @blur="validateNickname"
            @focus="nicknameError = ''"
            class="!bg-slate-50/70 !rounded-xl border border-slate-200 focus-within:border-indigo-500 focus-within:!bg-white transition-colors !text-slate-900"
          />
          <div v-if="nicknameError" class="text-rose-700 text-[12px] px-0.5">{{ nicknameError }}</div>
        </div>

        <!-- Email -->
        <div class="space-y-1.5">
          <label class="px-0.5 text-[12px] font-semibold text-slate-700">{{ t('auth.common.email') }}</label>
          <t-input
            v-model="formData.email"
            type="text"
            autocomplete="email"
            :placeholder="t('auth.common.emailPlaceholder')"
            :status="emailError ? 'error' : 'default'"
            @blur="validateEmail"
            @focus="emailError = ''"
            class="!bg-slate-50/70 !rounded-xl border border-slate-200 focus-within:border-indigo-500 focus-within:!bg-white transition-colors !text-slate-900"
          />
          <div v-if="emailError" class="text-rose-700 text-[12px] px-0.5">{{ emailError }}</div>
        </div>

        <!-- Preloaded Inline Graphic Captcha (Mandatory before send-code) -->
        <div
          data-testid="inline-captcha-box"
          class="space-y-1.5 rounded-2xl border border-slate-200 bg-slate-50/70 p-3"
        >
          <div class="flex items-center justify-between gap-2">
            <label class="text-[12px] font-semibold text-slate-700">{{ t('auth.register.captchaInlineTitle') }}</label>
            <span class="text-[11px] text-slate-500">{{ t('auth.register.captchaInlineHint') }}</span>
          </div>
          <div class="flex gap-2 mt-1.5">
            <t-input
              v-model="formData.captchaText"
              :placeholder="t('auth.common.captchaPlaceholder')"
              class="!bg-white !rounded-xl border border-slate-200 focus-within:border-indigo-500 transition-colors !text-slate-900 flex-1"
            />
            <button
              type="button"
              data-testid="captcha-refresh-btn"
              class="w-28 h-11 rounded-xl overflow-hidden cursor-pointer bg-slate-100 flex items-center justify-center shrink-0 border border-slate-200 active:scale-95 transition-transform"
              :title="t('auth.common.captchaRefresh')"
              @click="fetchCaptcha"
            >
              <div
                v-if="isSvgCaptcha"
                v-html="captchaImage"
                class="w-full h-full [&>svg]:w-full [&>svg]:h-full"
              ></div>
              <img
                v-else-if="captchaImageSrc"
                :src="captchaImageSrc"
                alt="Captcha"
                class="w-full h-full object-contain"
              />
              <span v-else class="text-[12px] text-slate-600">{{ t('auth.common.captchaLoading') }}</span>
            </button>
          </div>
        </div>

        <!-- Email Verification Code -->
        <div class="space-y-1.5">
          <label class="px-0.5 text-[12px] font-semibold text-slate-700">{{ t('auth.common.verificationCode') }}</label>
          <div class="flex gap-2">
            <t-input
              v-model="formData.verificationCode"
              :placeholder="t('auth.common.verificationCodePlaceholder')"
              class="!bg-slate-50/70 !rounded-xl border border-slate-200 focus-within:border-indigo-500 focus-within:!bg-white transition-colors !text-slate-900 flex-1"
            />
            <DreamButton
              variant="secondary"
              :disabled="cooldown > 0 || !canRegister"
              :loading="sendingCode"
              class="shrink-0"
              @click="handleSendCode"
            >
              {{ cooldown > 0 ? t('auth.common.resendIn', { seconds: cooldown }) : t('auth.common.sendCode') }}
            </DreamButton>
          </div>
        </div>

        <!-- Password + Strength Hint -->
        <div class="space-y-1.5">
          <label class="px-0.5 text-[12px] font-semibold text-slate-700">{{ t('auth.common.password') }}</label>
          <t-input
            v-model="formData.password"
            type="password"
            autocomplete="new-password"
            :placeholder="t('auth.common.passwordPlaceholder')"
            class="!bg-slate-50/70 !rounded-xl border border-slate-200 focus-within:border-indigo-500 focus-within:!bg-white transition-colors !text-slate-900"
          />
          <!-- Real-time Password Strength Checklist -->
          <div class="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1.5 text-[12px]">
            <p class="font-semibold text-slate-700">{{ t('auth.passwordRules.title') }}</p>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-1">
              <span :class="passwordStrength.minLength ? 'text-emerald-700 font-semibold' : 'text-slate-600'">
                {{ passwordStrength.minLength ? '✓' : '○' }} {{ t('auth.passwordRules.minLength') }}
              </span>
              <span :class="passwordStrength.hasLetter ? 'text-emerald-700 font-semibold' : 'text-slate-600'">
                {{ passwordStrength.hasLetter ? '✓' : '○' }} {{ t('auth.passwordRules.letters') }}
              </span>
              <span :class="passwordStrength.hasDigit ? 'text-emerald-700 font-semibold' : 'text-slate-600'">
                {{ passwordStrength.hasDigit ? '✓' : '○' }} {{ t('auth.passwordRules.digit') }}
              </span>
              <span :class="passwordStrength.hasSpecial ? 'text-emerald-700 font-semibold' : 'text-slate-600'">
                {{ passwordStrength.hasSpecial ? '✓' : '○' }} {{ t('auth.passwordRules.special') }}
              </span>
              <span
                :class="passwordStrength.categoryCount >= 2 ? 'text-emerald-700 font-semibold' : 'text-slate-600'"
                class="sm:col-span-2"
              >
                {{ passwordStrength.categoryCount >= 2 ? '✓' : '○' }} {{ t('auth.passwordRules.atLeastTwo') }}
              </span>
            </div>
          </div>
        </div>

        <!-- Confirm Password -->
        <div class="space-y-1.5">
          <label class="px-0.5 text-[12px] font-semibold text-slate-700">{{ t('auth.register.confirmPassword') }}</label>
          <t-input
            v-model="formData.confirmPassword"
            type="password"
            autocomplete="new-password"
            :placeholder="t('auth.register.confirmPasswordPlaceholder')"
            class="!bg-slate-50/70 !rounded-xl border border-slate-200 focus-within:border-indigo-500 focus-within:!bg-white transition-colors !text-slate-900"
          />
          <div
            v-if="formData.confirmPassword && formData.confirmPassword !== formData.password"
            class="text-rose-700 text-[12px] px-0.5"
          >
            {{ t('auth.passwordRules.mismatch') }}
          </div>
        </div>

        <!-- Agreement Checkbox & Policy Links -->
        <div class="mt-0.5 text-left">
          <t-checkbox v-model="formData.agreement" class="!bg-transparent !p-0">
            <span class="text-[12px] text-slate-700 leading-relaxed">
              {{ t('auth.register.agreementPrefix') }}
              <router-link
                to="/policies/terms"
                class="text-indigo-600 hover:text-indigo-700 underline font-semibold"
                @click.stop
              >
                {{ t('auth.register.userAgreement') }}
              </router-link>
              <span> {{ t('auth.register.and') }} </span>
              <router-link
                to="/policies/privacy"
                class="text-indigo-600 hover:text-indigo-700 underline font-semibold"
                @click.stop
              >
                {{ t('auth.register.privacyPolicy') }}
              </router-link>
            </span>
          </t-checkbox>
        </div>

        <button
          type="submit"
          data-testid="register-submit-btn"
          :disabled="!canRegister || loading"
          class="mt-1 h-11 w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-[16px] shadow-sm active:scale-[0.98] transition-all disabled:bg-slate-300 disabled:cursor-not-allowed"
        >
          {{ loading ? t('auth.register.submitting') : t('auth.register.submit') }}
        </button>
      </form>

      <!-- Back to Login -->
      <div class="mt-6 pt-2 text-center max-w-md w-full mx-auto">
        <router-link to="/login" class="text-[12px] text-indigo-600 font-semibold hover:text-indigo-700">
          {{ t('auth.register.hasAccount') }}
        </router-link>
      </div>
      <IcpFooter />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, onMounted, onUnmounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import {
  Toast,
  Input as TInput,
  Checkbox as TCheckbox,
  Icon as TIcon,
} from 'tdesign-mobile-vue';
import { DreamButton, IcpFooter } from '../components/ui';
import { useAuthStore } from '../stores/auth';
import { getCaptcha, sendCode } from '../api/auth';
import {
  inspectInvitePublic,
  registerWithInvite,
  type PublicInviteCheckDto,
} from '../api/invites';
import { loadPolicyDocument } from '../utils/policyLoader';
import { setLocale, type SupportedLocale } from '../i18n';
import { extractApiErrorCode, resolveApiErrorMessage } from '../utils/apiError';
import { isValidEmail, validatePasswordStrength } from '../utils/password';

const PENDING_INVITE_STORAGE_KEY = 'dream_pending_invite_token';

type PolicyKey = 'user_agreement' | 'privacy_policy';
type InviteInvalidKind = 'USED' | 'REVOKED' | 'NOT_FOUND' | null;

interface PolicyRecord {
  title: string;
  content: string;
  version: number;
  effectiveDate?: string;
}

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const authStore = useAuthStore();

const currentLocale = computed(() => locale.value);
const userManuallyChangedLocale = ref(false);

const formData = reactive({
  nickname: '',
  email: '',
  password: '',
  confirmPassword: '',
  verificationCode: '',
  captchaText: '',
  agreement: false,
});

const nicknameError = ref('');
const emailError = ref('');
const configLoaded = ref(false);
const cooldown = ref(0);
const sendingCode = ref(false);
const loading = ref(false);

const captchaImage = ref('');
const captchaId = ref('');
let timer: ReturnType<typeof setInterval> | null = null;

// Invite state
const activeInviteToken = ref('');
const inviteChecking = ref(false);
const inviteMeta = ref<PublicInviteCheckDto | null>(null);
const inviteInvalidState = ref<InviteInvalidKind>(null);

const isInviteValid = computed(
  () => Boolean(activeInviteToken.value && inviteMeta.value?.valid && inviteMeta.value.status === 'UNUSED')
);

const canRegister = computed(() => {
  if (inviteInvalidState.value) return false;
  if (isInviteValid.value) return true;
  return authStore.sysConfig.allowRegister;
});

const inviteInvalidTitle = computed(() => {
  if (inviteInvalidState.value === 'USED') return t('auth.register.inviteUsedTitle');
  if (inviteInvalidState.value === 'REVOKED') return t('auth.register.inviteRevokedTitle');
  return t('auth.register.inviteInvalidTitle');
});

const inviteInvalidDesc = computed(() => {
  if (inviteInvalidState.value === 'USED') return t('auth.register.inviteUsedDesc');
  if (inviteInvalidState.value === 'REVOKED') return t('auth.register.inviteRevokedDesc');
  return t('auth.register.inviteInvalidDesc');
});

const policies = reactive<Record<PolicyKey, PolicyRecord>>({
  user_agreement: { title: '', content: '', version: 1, effectiveDate: '' },
  privacy_policy: { title: '', content: '', version: 1, effectiveDate: '' },
});

const passwordStrength = computed(() => validatePasswordStrength(formData.password));

const isSvgCaptcha = computed(() => captchaImage.value.trim().startsWith('<svg'));
const captchaImageSrc = computed(() => {
  const val = captchaImage.value.trim();
  if (!val || isSvgCaptcha.value) return '';
  if (val.startsWith('data:')) return val;
  return `data:image/png;base64,${val}`;
});

function readStoredInviteToken(): string {
  try {
    if (typeof sessionStorage !== 'undefined') {
      return (sessionStorage.getItem(PENDING_INVITE_STORAGE_KEY) || '').trim();
    }
  } catch {
    // Ignore storage access errors
  }
  return '';
}

function saveStoredInviteToken(token: string): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(PENDING_INVITE_STORAGE_KEY, token);
    }
  } catch {
    // Ignore storage access errors
  }
}

function clearStoredInviteToken(): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(PENDING_INVITE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
}

function handleManualLocale(next: SupportedLocale): void {
  userManuallyChangedLocale.value = true;
  setLocale(next);
}

async function switchToRegularRegistration(): Promise<void> {
  clearStoredInviteToken();
  activeInviteToken.value = '';
  inviteMeta.value = null;
  inviteInvalidState.value = null;
  if ('inv' in route.query) {
    const nextQuery = { ...route.query };
    delete nextQuery.inv;
    await router.replace({ query: nextQuery });
  }
}

async function resolveAndInspectInvite(): Promise<void> {
  const queryInv = typeof route.query.inv === 'string' ? route.query.inv.trim() : '';
  const storedInv = readStoredInviteToken();
  let token = '';

  if (queryInv) {
    token = queryInv;
    saveStoredInviteToken(token);
  } else if (storedInv) {
    token = storedInv;
    await router.replace({ query: { ...route.query, inv: savedOrToken(token) } });
  }

  if (!token) return;

  activeInviteToken.value = token;
  inviteChecking.value = true;
  inviteInvalidState.value = null;
  inviteMeta.value = null;

  try {
    const result = await inspectInvitePublic(token);
    if (result.status === 'USED') {
      clearStoredInviteToken();
      inviteInvalidState.value = 'USED';
      return;
    }
    if (result.status === 'REVOKED') {
      clearStoredInviteToken();
      inviteInvalidState.value = 'REVOKED';
      return;
    }
    if (!result.valid) {
      clearStoredInviteToken();
      inviteInvalidState.value = 'NOT_FOUND';
      return;
    }
    inviteMeta.value = result;
    if (result.targetRoleHint === 'teacher' && !userManuallyChangedLocale.value) {
      setLocale('en-US');
    }
  } catch (error: unknown) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    const code = extractApiErrorCode(error);
    clearStoredInviteToken();
    if (code === 'INVITE_LINK_ALREADY_USED') {
      inviteInvalidState.value = 'USED';
    } else if (code === 'INVITE_LINK_REVOKED') {
      inviteInvalidState.value = 'REVOKED';
    } else if (status === 404 || code === 'INVITE_LINK_NOT_FOUND') {
      inviteInvalidState.value = 'NOT_FOUND';
    } else {
      inviteInvalidState.value = 'NOT_FOUND';
    }
  } finally {
    inviteChecking.value = false;
  }
}

function savedOrToken(token: string): string {
  return token;
}

function validateNickname(): boolean {
  nicknameError.value = '';
  const val = formData.nickname.trim();
  if (!val) {
    nicknameError.value = t('auth.register.nicknameRequired');
    return false;
  }
  if (Array.from(val).length > 30) {
    nicknameError.value = t('auth.register.nicknameTooLong');
    return false;
  }
  formData.nickname = val;
  return true;
}

function validateEmail(): boolean {
  emailError.value = '';
  const val = formData.email.trim();
  if (!val) {
    emailError.value = t('auth.common.emailRequired');
    return false;
  }
  if (!isValidEmail(val)) {
    emailError.value = t('auth.common.emailInvalid');
    return false;
  }
  return true;
}

async function fetchCaptcha() {
  try {
    const res = await getCaptcha();
    captchaId.value = res.id;
    captchaImage.value = res.data;
  } catch (error) {
    console.warn('[RegisterView] Failed to load captcha:', error);
  }
}

async function loadPolicy(key: PolicyKey): Promise<boolean> {
  try {
    const doc = await loadPolicyDocument(key, locale.value);
    if (!doc) return false;
    const parsedVersion = parseInt(doc.version, 10);
    policies[key] = {
      title: doc.title,
      content: '',
      version: Number.isFinite(parsedVersion) && parsedVersion > 0 ? parsedVersion : 1,
      effectiveDate: doc.effectiveDate,
    };
    return true;
  } catch {
    return false;
  }
}

function startCooldown() {
  if (timer) clearInterval(timer);
  cooldown.value = 60;
  timer = setInterval(() => {
    cooldown.value--;
    if (cooldown.value <= 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  }, 1000);
}

async function handleSendCode() {
  if (!canRegister.value) {
    Toast({
      message: inviteInvalidState.value
        ? inviteInvalidTitle.value
        : t('auth.register.disabledNotice'),
      theme: 'warning',
    });
    return;
  }
  if (!validateEmail()) return;
  if (!formData.captchaText.trim()) {
    Toast({ message: t('auth.common.captchaRequired'), theme: 'error' });
    return;
  }
  if (cooldown.value > 0 || sendingCode.value) return;

  sendingCode.value = true;
  try {
    await sendCode({
      receiver: formData.email.trim(),
      channel: 'email',
      scenario: 'signup',
      captchaId: captchaId.value,
      captchaText: formData.captchaText.trim(),
      ...(isInviteValid.value && activeInviteToken.value
        ? { inviteToken: activeInviteToken.value }
        : {}),
    });
    Toast({ message: t('auth.common.codeSent'), theme: 'success' });
    startCooldown();
  } catch (error: unknown) {
    const errCode = extractApiErrorCode(error);
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    formData.captchaText = '';
    await fetchCaptcha();
    if (errCode === 'CAPTCHA_REQUIRED' || errCode === 'INVALID_CAPTCHA') {
      Toast({
        message:
          errCode === 'INVALID_CAPTCHA'
            ? t('errors.INVALID_CAPTCHA')
            : t('auth.register.captchaPrompt'),
        theme: 'warning',
      });
    } else {
      const msg = resolveApiErrorMessage(
        errData,
        undefined,
        error instanceof Error ? error.message : t('common.failed')
      );
      Toast({ message: msg, theme: 'error' });
    }
  } finally {
    sendingCode.value = false;
  }
}

async function onSubmit() {
  if (loading.value) return;
  if (!canRegister.value) {
    Toast({
      message: inviteInvalidState.value
        ? inviteInvalidTitle.value
        : t('auth.register.disabledNotice'),
      theme: 'error',
    });
    return;
  }
  if (!validateNickname()) return;
  if (!validateEmail()) return;
  if (!formData.verificationCode.trim()) {
    Toast({ message: t('auth.common.verificationCodeRequired'), theme: 'error' });
    return;
  }
  if (!passwordStrength.value.valid) {
    Toast({ message: t('auth.passwordRules.invalid'), theme: 'error' });
    return;
  }
  if (formData.password !== formData.confirmPassword) {
    Toast({ message: t('auth.passwordRules.mismatch'), theme: 'error' });
    return;
  }
  if (!formData.agreement) {
    Toast({ message: t('auth.register.agreementRequired'), theme: 'error' });
    return;
  }

  loading.value = true;
  try {
    const agreements: Array<{ key: PolicyKey; version: number }> = [
      { key: 'user_agreement', version: policies.user_agreement.version },
      { key: 'privacy_policy', version: policies.privacy_policy.version },
    ];

    if (isInviteValid.value && activeInviteToken.value) {
      await registerWithInvite(activeInviteToken.value, {
        nickname: formData.nickname.trim(),
        email: formData.email.trim(),
        password: formData.password,
        verificationCode: formData.verificationCode.trim(),
        agreements,
      });
      clearStoredInviteToken();
    } else {
      await authStore.register({
        email: formData.email.trim(),
        password: formData.password,
        verificationCode: formData.verificationCode.trim(),
        agreements,
        data: { nickname: formData.nickname.trim() },
      });
    }

    Toast({ message: t('auth.register.success'), theme: 'success' });
    await router.push('/login');
  } catch (error: unknown) {
    const errCode = extractApiErrorCode(error);
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    if (errCode === 'INVITE_LINK_ALREADY_USED') {
      clearStoredInviteToken();
      inviteMeta.value = null;
      inviteInvalidState.value = 'USED';
    } else if (errCode === 'INVITE_LINK_REVOKED') {
      clearStoredInviteToken();
      inviteMeta.value = null;
      inviteInvalidState.value = 'REVOKED';
    } else if (errCode === 'INVITE_LINK_NOT_FOUND') {
      clearStoredInviteToken();
      inviteMeta.value = null;
      inviteInvalidState.value = 'NOT_FOUND';
    }
    const msg =
      errCode === 'INVITE_REGISTRATION_FINALIZE_FAILED'
        ? t('auth.register.inviteFinalizeFallback')
        : resolveApiErrorMessage(
            errData,
            undefined,
            error instanceof Error ? error.message : t('auth.register.failed')
          );
    Toast({ message: msg, theme: 'error' });
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  await Promise.all([
    authStore.fetchSystemConfig().finally(() => {
      configLoaded.value = true;
    }),
    loadPolicy('user_agreement'),
    loadPolicy('privacy_policy'),
    fetchCaptcha(),
    resolveAndInspectInvite(),
  ]);
});

onUnmounted(() => {
  if (timer) clearInterval(timer);
});
</script>
