<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div class="flex min-h-screen flex-col bg-white text-slate-900">
    <!-- h-16 Gradient Auth Banner (m0a_auth_and_account.html:758-767) -->
    <header class="relative flex h-16 shrink-0 items-center overflow-hidden bg-gradient-to-br from-slate-800 via-indigo-950 to-slate-800 px-4 text-white">
      <div class="relative mx-auto flex w-full max-w-md items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2.5">
          <span class="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-white/20 text-[14px] font-bold ring-1 ring-white/30">
            D
          </span>
          <h1 class="truncate text-[18px] font-bold tracking-tight text-white">
            {{ t('auth.login.title') }}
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

    <div class="flex flex-1 flex-col px-5 pt-6 pb-8">
      <!-- Subtitle -->
      <p class="mb-5 max-w-md w-full mx-auto text-[14px] font-medium text-slate-600">
        {{ t('auth.login.subtitle') }}
      </p>

      <!-- Form Section -->
      <form class="flex flex-col gap-4 max-w-md w-full mx-auto" @submit.prevent="onSubmit">
        <!-- Error Banner -->
        <div
          v-if="errorBanner"
          role="alert"
          class="rounded-2xl border border-rose-200 border-l-4 border-l-rose-600 bg-rose-50/80 px-4 py-3 text-[12px] text-rose-800 space-y-1.5"
        >
          <p class="font-bold text-rose-900">{{ errorBanner.title }}</p>
          <p v-if="errorBanner.guidance" class="text-rose-800 leading-relaxed">{{ errorBanner.guidance }}</p>
          <div v-if="errorBanner.showForgotLink" class="pt-1">
            <router-link to="/forgot-password" class="font-semibold text-indigo-600 underline hover:text-indigo-700">
              {{ t('auth.login.forgotLink') }}
            </router-link>
          </div>
          <div v-if="errorBanner.showResendActivation" class="pt-1">
            <button
              type="button"
              :disabled="resendCooldown > 0 || resendingActivation"
              @click="handleResendActivation"
              class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white font-semibold text-[12px] transition min-h-[36px]"
            >
              {{
                resendCooldown > 0
                  ? t('auth.login.resendCooldown', { seconds: resendCooldown })
                  : t('auth.login.resendActivation')
              }}
            </button>
          </div>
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
          >
            <template #suffix>
              <t-icon name="mail" class="text-slate-500" size="18px" />
            </template>
          </t-input>
          <div v-if="emailError" class="text-rose-700 text-[12px] px-0.5">{{ emailError }}</div>
        </div>

        <!-- Password -->
        <div class="space-y-1.5">
          <label class="px-0.5 text-[12px] font-semibold text-slate-700">{{ t('auth.common.password') }}</label>
          <t-input
            v-model="formData.password"
            type="password"
            autocomplete="current-password"
            :placeholder="t('auth.common.passwordPlaceholder')"
            :status="passwordError ? 'error' : 'default'"
            @focus="passwordError = ''"
            class="!bg-slate-50/70 !rounded-xl border border-slate-200 focus-within:border-indigo-500 focus-within:!bg-white transition-colors !text-slate-900"
          >
            <template #suffix>
              <t-icon name="lock-on" class="text-slate-500" size="18px" />
            </template>
          </t-input>
          <div v-if="passwordError" class="text-rose-700 text-[12px] px-0.5">{{ passwordError }}</div>
        </div>

        <!-- Security Captcha Check (Triggered dynamically on CAPTCHA_REQUIRED) -->
        <div v-if="showCaptcha" class="space-y-1.5">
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

        <!-- Remember Me -->
        <div class="mt-0.5 flex items-center justify-between">
          <t-checkbox v-model="formData.rememberMe" class="!bg-transparent !p-0">
            <span class="text-[12px] font-medium text-slate-700">{{ t('auth.login.rememberMe') }}</span>
          </t-checkbox>
        </div>

        <button
          type="submit"
          :disabled="loading"
          class="mt-1 h-11 w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-[16px] shadow-sm active:scale-[0.98] transition-all disabled:bg-slate-300 disabled:cursor-not-allowed"
        >
          {{ loading ? t('auth.login.submitting') : t('auth.login.submit') }}
        </button>
      </form>

      <!-- Footer Links -->
      <div class="mt-6 text-center max-w-md w-full mx-auto">
        <div class="flex items-center justify-center gap-4 text-[12px] text-slate-600">
          <router-link to="/register" class="font-bold text-indigo-600 hover:text-indigo-700">
            {{ t('auth.login.registerLink') }}
          </router-link>
          <span class="text-slate-300">|</span>
          <router-link to="/forgot-password" class="font-medium text-slate-600 hover:text-slate-900 transition-colors">
            {{ t('auth.login.forgotLink') }}
          </router-link>
        </div>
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
  Button as TButton,
  Checkbox as TCheckbox,
  Icon as TIcon,
} from 'tdesign-mobile-vue';
import { useAuthStore } from '../stores/auth';
import { IcpFooter } from '../components/ui';
import { getCaptcha, sendCode } from '../api/auth';
import { setLocale } from '../i18n';
import { extractApiErrorCode, resolveApiErrorMessage } from '../utils/apiError';
import { isSafeInternalRedirect, isValidEmail } from '../utils/password';

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const authStore = useAuthStore();

const currentLocale = computed(() => locale.value);

const formData = reactive({
  email: '',
  password: '',
  captchaText: '',
  rememberMe: true,
});

const emailError = ref('');
const passwordError = ref('');
const loading = ref(false);

const showCaptcha = ref(false);
const captchaImage = ref('');
const captchaId = ref('');

const errorBanner = ref<{
  title: string;
  guidance?: string;
  showForgotLink?: boolean;
  showResendActivation?: boolean;
} | null>(null);
const resendCooldown = ref(0);
const resendingActivation = ref(false);
let resendTimer: ReturnType<typeof setInterval> | null = null;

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
    console.warn('[LoginView] Failed to load captcha:', error);
  }
}

function buildErrorBanner(error: unknown): {
  title: string;
  guidance?: string;
  showForgotLink?: boolean;
  showResendActivation?: boolean;
} {
  const errCode = extractApiErrorCode(error);
  const errData = (error as { response?: { data?: unknown } })?.response?.data;

  switch (errCode) {
    case 'ACCOUNT_LOCKED':
      return {
        title: t('errors.ACCOUNT_LOCKED'),
        guidance: t('auth.login.lockedGuidance'),
        showForgotLink: true,
      };
    case 'ACCOUNT_BANNED':
      return {
        title: t('errors.ACCOUNT_BANNED'),
        guidance: t('auth.login.bannedGuidance'),
      };
    case 'ACCOUNT_NOT_CONFIRMED':
      return {
        title: t('errors.ACCOUNT_NOT_CONFIRMED'),
        guidance: t('auth.login.notConfirmedGuidance'),
        showResendActivation: true,
      };
    case 'INVALID_CREDENTIALS':
      formData.password = '';
      return {
        title: t('errors.INVALID_CREDENTIALS'),
      };
    default: {
      const fallbackMsg =
        error instanceof Error ? error.message : t('auth.login.failed');
      return {
        title: resolveApiErrorMessage(errData, undefined, fallbackMsg),
      };
    }
  }
}

async function onSubmit() {
  if (loading.value) return;
  emailError.value = '';
  passwordError.value = '';
  errorBanner.value = null;

  if (!validateEmail()) return;
  if (!formData.password) {
    passwordError.value = t('auth.common.passwordRequired');
    return;
  }
  if (showCaptcha.value && !formData.captchaText.trim()) {
    Toast({ message: t('auth.common.captchaRequired'), theme: 'error' });
    return;
  }

  loading.value = true;
  try {
    await authStore.login({
      account: formData.email.trim(),
      password: formData.password,
      rememberMe: formData.rememberMe,
      captchaId: showCaptcha.value ? captchaId.value : undefined,
      captchaText: showCaptcha.value ? formData.captchaText.trim() : undefined,
    });
    Toast({ message: t('auth.login.success'), theme: 'success' });
    const rawRedirect =
      typeof route.query.redirect === 'string' ? route.query.redirect : '';
    const targetPath = isSafeInternalRedirect(rawRedirect) ? rawRedirect : '/';
    await router.push(targetPath);
  } catch (error: unknown) {
    const errCode = extractApiErrorCode(error);
    if (errCode === 'CAPTCHA_REQUIRED' || errCode === 'INVALID_CAPTCHA') {
      showCaptcha.value = true;
      formData.captchaText = '';
      const promptBanner = {
        title:
          errCode === 'INVALID_CAPTCHA'
            ? t('errors.INVALID_CAPTCHA')
            : t('auth.login.captchaPrompt'),
      };
      errorBanner.value = promptBanner;
      Toast({ message: promptBanner.title, theme: 'warning' });
      await fetchCaptcha();
    } else {
      const nextBanner = buildErrorBanner(error);
      errorBanner.value = nextBanner;
      Toast({ message: nextBanner.title, theme: 'error' });
    }
  } finally {
    loading.value = false;
  }
}

async function handleResendActivation() {
  if (resendingActivation.value || resendCooldown.value > 0) return;
  if (!validateEmail()) return;

  resendingActivation.value = true;
  try {
    await sendCode({
      receiver: formData.email.trim(),
      channel: 'email',
      scenario: 'signup',
    });
    Toast({ message: t('auth.login.activationResent'), theme: 'success' });
    resendCooldown.value = 60;
    if (resendTimer) clearInterval(resendTimer);
    resendTimer = setInterval(() => {
      resendCooldown.value -= 1;
      if (resendCooldown.value <= 0 && resendTimer) {
        clearInterval(resendTimer);
        resendTimer = null;
      }
    }, 1000);
  } catch (error: unknown) {
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    Toast({
      message: resolveApiErrorMessage(errData, undefined, t('common.failed')),
      theme: 'error',
    });
  } finally {
    resendingActivation.value = false;
  }
}

onMounted(() => {
  authStore.fetchSystemConfig();
});

onUnmounted(() => {
  if (resendTimer) clearInterval(resendTimer);
});
</script>
