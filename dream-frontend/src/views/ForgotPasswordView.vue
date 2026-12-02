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
            {{ t('auth.forgotPassword.title') }}
          </h1>
        </div>
        <div class="inline-flex shrink-0 items-center gap-0.5 rounded-xl bg-white/15 p-0.5 ring-1 ring-white/20">
          <button
            type="button"
            class="rounded-lg px-2.5 py-1 text-[12px] font-semibold transition"
            :class="currentLocale === 'zh-CN' ? 'bg-white text-indigo-700 shadow-sm' : 'text-white/80 hover:bg-white/10'"
            @click="setLocale('zh-CN')"
          >
            中文
          </button>
          <button
            type="button"
            class="rounded-lg px-2.5 py-1 text-[12px] font-semibold transition"
            :class="currentLocale === 'en-US' ? 'bg-white text-indigo-700 shadow-sm' : 'text-white/80 hover:bg-white/10'"
            @click="setLocale('en-US')"
          >
            English
          </button>
        </div>
      </div>
    </header>

    <div class="flex flex-1 flex-col px-5 pt-5 pb-8">
      <!-- Subtitle & Step -->
      <div class="mb-5 max-w-md w-full mx-auto space-y-1">
        <p class="text-[14px] font-medium text-slate-600">{{ t('auth.forgotPassword.subtitle') }}</p>
        <p class="text-[12px] font-bold text-indigo-600">
          {{ step === 1 ? t('auth.forgotPassword.step1Title') : t('auth.forgotPassword.step2Title') }}
        </p>
      </div>

      <!-- Step 1: Email + Mandatory Graphic Captcha -->
      <form
        v-if="step === 1"
        class="flex flex-col gap-4 max-w-md w-full mx-auto"
        @submit.prevent="handleSendCode"
      >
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

        <!-- Mandatory Graphic Captcha -->
        <div class="space-y-1.5">
          <label class="px-0.5 text-[12px] font-semibold text-slate-700">{{ t('auth.common.captcha') }}</label>
          <div class="flex gap-2">
            <t-input
              v-model="formData.captchaText"
              :placeholder="t('auth.common.captchaPlaceholder')"
              class="!bg-slate-50/70 !rounded-xl border border-slate-200 focus-within:border-indigo-500 focus-within:!bg-white transition-colors !text-slate-900 flex-1"
            />
            <button
              type="button"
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

        <button
          type="submit"
          :disabled="sendingCode"
          class="mt-1 h-11 w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-[16px] shadow-sm active:scale-[0.98] transition-all disabled:bg-slate-300 disabled:cursor-not-allowed"
        >
          {{ t('auth.forgotPassword.sendResetCode') }}
        </button>
      </form>

      <!-- Step 2: Locked Email + Verification Code + New Password -->
      <form
        v-else
        class="flex flex-col gap-4 max-w-md w-full mx-auto"
        @submit.prevent="onSubmit"
      >
        <!-- Locked Readonly Email -->
        <div class="space-y-1.5">
          <div class="flex items-center justify-between px-0.5">
            <div class="flex items-center gap-1.5">
              <label class="text-[12px] font-semibold text-slate-700">{{ t('auth.common.email') }}</label>
              <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[12px] font-bold text-slate-700">
                [{{ t('auth.forgotPassword.lockedBadge') }}]
              </span>
            </div>
            <button
              type="button"
              class="text-[12px] text-indigo-600 hover:text-indigo-700 font-semibold"
              @click="backToStep1"
            >
              {{ t('auth.forgotPassword.changeEmailBack') }}
            </button>
          </div>
          <input
            :value="formData.email"
            type="email"
            readonly
            class="w-full h-11 px-3.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 text-[14px] cursor-not-allowed focus:outline-none"
          />
        </div>

        <!-- Verification Code -->
        <div class="space-y-1.5">
          <div class="flex items-center justify-between px-0.5">
            <label class="text-[12px] font-semibold text-slate-700">{{ t('auth.common.verificationCode') }}</label>
            <span v-if="cooldown > 0" class="text-[12px] text-slate-600 font-mono">
              {{ t('auth.common.resendIn', { seconds: cooldown }) }}
            </span>
          </div>
          <t-input
            v-model="formData.verificationCode"
            :placeholder="t('auth.common.verificationCodePlaceholder')"
            class="!bg-slate-50/70 !rounded-xl border border-slate-200 focus-within:border-indigo-500 focus-within:!bg-white transition-colors !text-slate-900"
          />
        </div>

        <!-- New Password + Strength Checklist -->
        <div class="space-y-1.5">
          <label class="px-0.5 text-[12px] font-semibold text-slate-700">{{ t('auth.forgotPassword.newPassword') }}</label>
          <t-input
            v-model="formData.newPassword"
            type="password"
            autocomplete="new-password"
            :placeholder="t('auth.forgotPassword.newPasswordPlaceholder')"
            class="!bg-slate-50/70 !rounded-xl border border-slate-200 focus-within:border-indigo-500 focus-within:!bg-white transition-colors !text-slate-900"
          />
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

        <!-- Confirm New Password -->
        <div class="space-y-1.5">
          <label class="px-0.5 text-[12px] font-semibold text-slate-700">{{ t('auth.forgotPassword.confirmNewPassword') }}</label>
          <t-input
            v-model="formData.confirmPassword"
            type="password"
            autocomplete="new-password"
            :placeholder="t('auth.forgotPassword.confirmNewPasswordPlaceholder')"
            class="!bg-slate-50/70 !rounded-xl border border-slate-200 focus-within:border-indigo-500 focus-within:!bg-white transition-colors !text-slate-900"
          />
          <div
            v-if="formData.confirmPassword && formData.confirmPassword !== formData.newPassword"
            class="text-rose-700 text-[12px] px-0.5"
          >
            {{ t('auth.passwordRules.mismatch') }}
          </div>
        </div>

        <button
          type="submit"
          :disabled="loading"
          class="mt-1 h-11 w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-[16px] shadow-sm active:scale-[0.98] transition-all disabled:bg-slate-300 disabled:cursor-not-allowed"
        >
          {{ loading ? t('auth.forgotPassword.submitting') : t('auth.forgotPassword.submit') }}
        </button>
      </form>

      <div class="mt-auto pt-8 text-center max-w-md w-full mx-auto">
        <router-link to="/login" class="text-[12px] text-indigo-600 font-semibold hover:text-indigo-700">
          {{ t('auth.common.backToLogin') }}
        </router-link>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, onMounted, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Toast, Input as TInput, Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../stores/auth';
import { getCaptcha, sendCode } from '../api/auth';
import { setLocale } from '../i18n';
import { resolveApiErrorMessage } from '../utils/apiError';
import { isValidEmail, validatePasswordStrength } from '../utils/password';

const router = useRouter();
const { t, locale } = useI18n();
const authStore = useAuthStore();

const currentLocale = computed(() => locale.value);
const step = ref<1 | 2>(1);

const formData = reactive({
  email: '',
  captchaText: '',
  verificationCode: '',
  newPassword: '',
  confirmPassword: '',
});

const emailError = ref('');
const cooldown = ref(0);
const sendingCode = ref(false);
const loading = ref(false);

const captchaImage = ref('');
const captchaId = ref('');
let timer: ReturnType<typeof setInterval> | null = null;

const passwordStrength = computed(() => validatePasswordStrength(formData.newPassword));

const isSvgCaptcha = computed(() => captchaImage.value.trim().startsWith('<svg'));
const captchaImageSrc = computed(() => {
  const val = captchaImage.value.trim();
  if (!val || isSvgCaptcha.value) return '';
  if (val.startsWith('data:')) return val;
  return `data:image/png;base64,${val}`;
});

function toggleLanguage() {
  const next = currentLocale.value === 'zh-CN' ? 'en-US' : 'zh-CN';
  setLocale(next);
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
    console.warn('[ForgotPasswordView] Failed to load captcha:', error);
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

async function backToStep1() {
  step.value = 1;
  formData.captchaText = '';
  await fetchCaptcha();
}

async function handleSendCode() {
  if (sendingCode.value) return;
  if (!validateEmail()) return;
  if (!formData.captchaText.trim()) {
    Toast({ message: t('auth.common.captchaRequired'), theme: 'error' });
    return;
  }

  sendingCode.value = true;
  try {
    await sendCode({
      receiver: formData.email.trim(),
      channel: 'email',
      scenario: 'forgot_password',
      captchaId: captchaId.value,
      captchaText: formData.captchaText.trim(),
    });
    Toast({ message: t('auth.forgotPassword.codeSent'), theme: 'success' });
    step.value = 2;
    startCooldown();
  } catch (error: unknown) {
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    const msg = resolveApiErrorMessage(
      errData,
      undefined,
      error instanceof Error ? error.message : t('common.failed')
    );
    Toast({ message: msg, theme: 'error' });
    formData.captchaText = '';
    await fetchCaptcha();
  } finally {
    sendingCode.value = false;
  }
}

async function onSubmit() {
  if (loading.value) return;
  if (!validateEmail()) return;
  if (!formData.verificationCode.trim()) {
    Toast({ message: t('auth.common.verificationCodeRequired'), theme: 'error' });
    return;
  }
  if (!passwordStrength.value.valid) {
    Toast({ message: t('auth.passwordRules.invalid'), theme: 'error' });
    return;
  }
  if (formData.newPassword !== formData.confirmPassword) {
    Toast({ message: t('auth.passwordRules.mismatch'), theme: 'error' });
    return;
  }

  loading.value = true;
  try {
    await authStore.resetPass({
      email: formData.email.trim(),
      code: formData.verificationCode.trim(),
      newPassword: formData.newPassword,
    });
    Toast({ message: t('auth.forgotPassword.success'), theme: 'success' });
    await router.push('/login');
  } catch (error: unknown) {
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    const msg = resolveApiErrorMessage(
      errData,
      undefined,
      error instanceof Error ? error.message : t('auth.forgotPassword.failed')
    );
    Toast({ message: msg, theme: 'error' });
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  fetchCaptcha();
});

onUnmounted(() => {
  if (timer) clearInterval(timer);
});
</script>
