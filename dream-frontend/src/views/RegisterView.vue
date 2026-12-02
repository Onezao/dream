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
      <p class="mb-4 max-w-md w-full mx-auto text-[14px] font-medium text-slate-600">
        {{ t('auth.register.subtitle') }}
      </p>

      <!-- Registration Disabled Notice -->
      <div
        v-if="configLoaded && !authStore.sysConfig.allowRegister"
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

        <!-- Dynamic Graphic Captcha (Shown when CAPTCHA_REQUIRED) -->
        <div v-if="showCaptcha" class="space-y-1.5 rounded-2xl border border-amber-300 bg-amber-50/50 p-3">
          <div class="flex items-center justify-between">
            <label class="text-[12px] font-semibold text-amber-900">{{ t('auth.register.captchaModalTitle') }}</label>
            <span class="text-[12px] text-slate-600">{{ t('auth.register.captchaPrompt') }}</span>
          </div>
          <div class="flex gap-2 mt-2">
            <t-input
              v-model="formData.captchaText"
              :placeholder="t('auth.common.captchaPlaceholder')"
              class="!bg-white !rounded-xl border border-slate-200 focus-within:border-indigo-500 transition-colors !text-slate-900 flex-1"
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
              :disabled="cooldown > 0 || !authStore.sysConfig.allowRegister"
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
              <button
                type="button"
                class="text-indigo-600 hover:text-indigo-700 underline font-semibold"
                @click.stop.prevent="openPolicyModal('user_agreement')"
              >
                {{ t('auth.register.userAgreement') }}
              </button>
              <span> {{ t('auth.register.and') }} </span>
              <button
                type="button"
                class="text-indigo-600 hover:text-indigo-700 underline font-semibold"
                @click.stop.prevent="openPolicyModal('privacy_policy')"
              >
                {{ t('auth.register.privacyPolicy') }}
              </button>
            </span>
          </t-checkbox>
        </div>

        <button
          type="submit"
          :disabled="!authStore.sysConfig.allowRegister || loading"
          class="mt-1 h-11 w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-[16px] shadow-sm active:scale-[0.98] transition-all disabled:bg-slate-300 disabled:cursor-not-allowed"
        >
          {{ loading ? t('auth.register.submitting') : t('auth.register.submit') }}
        </button>
      </form>

      <!-- Policy Bottom Sheet -->
      <DreamBottomSheet
        v-model:visible="showPolicyModal"
        :title="activePolicyTitle"
        :subtitle="`${t('auth.register.policyVersion', { version: activePolicyVersion })}${activePolicyEffectiveDate ? ' · ' + t('auth.register.policyEffective', { date: activePolicyEffectiveDate }) : ''}`"
      >
        <div class="text-[12px] text-slate-700 leading-relaxed whitespace-pre-wrap">
          {{ activePolicyContent }}
        </div>
      </DreamBottomSheet>

      <!-- Back to Login -->
      <div class="mt-auto pt-8 text-center max-w-md w-full mx-auto">
        <router-link to="/login" class="text-[12px] text-indigo-600 font-semibold hover:text-indigo-700">
          {{ t('auth.register.hasAccount') }}
        </router-link>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, onMounted, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import {
  Toast,
  Input as TInput,
  Checkbox as TCheckbox,
  Icon as TIcon,
} from 'tdesign-mobile-vue';
import { DreamBottomSheet, DreamButton } from '../components/ui';
import { useAuthStore } from '../stores/auth';
import { getCaptcha, getPolicy, sendCode } from '../api/auth';
import { setLocale } from '../i18n';
import { extractApiErrorCode, resolveApiErrorMessage } from '../utils/apiError';
import { isValidEmail, validatePasswordStrength } from '../utils/password';

type PolicyKey = 'user_agreement' | 'privacy_policy';

interface PolicyRecord {
  title: string;
  content: string;
  version: number;
  effectiveDate?: string;
}

const router = useRouter();
const { t, locale } = useI18n();
const authStore = useAuthStore();

const currentLocale = computed(() => locale.value);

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

const showCaptcha = ref(false);
const captchaImage = ref('');
const captchaId = ref('');
let timer: ReturnType<typeof setInterval> | null = null;

const policies = reactive<Record<PolicyKey, PolicyRecord>>({
  user_agreement: { title: '', content: '', version: 1, effectiveDate: '' },
  privacy_policy: { title: '', content: '', version: 1, effectiveDate: '' },
});

const showPolicyModal = ref(false);
const activePolicyKey = ref<PolicyKey>('user_agreement');
const policyLoading = ref(false);
const policyLoadFailed = ref(false);

const passwordStrength = computed(() => validatePasswordStrength(formData.password));

const isSvgCaptcha = computed(() => captchaImage.value.trim().startsWith('<svg'));
const captchaImageSrc = computed(() => {
  const val = captchaImage.value.trim();
  if (!val || isSvgCaptcha.value) return '';
  if (val.startsWith('data:')) return val;
  return `data:image/png;base64,${val}`;
});

const activePolicyTitle = computed(() => {
  const policy = policies[activePolicyKey.value];
  if (policy.title) return policy.title;
  return activePolicyKey.value === 'user_agreement'
    ? t('auth.register.userAgreement')
    : t('auth.register.privacyPolicy');
});

const activePolicyVersion = computed(() => policies[activePolicyKey.value].version);
const activePolicyEffectiveDate = computed(() => policies[activePolicyKey.value].effectiveDate || '');

const activePolicyContent = computed(() => {
  if (policyLoading.value) return t('auth.register.policyLoading');
  if (policyLoadFailed.value) return t('auth.register.policyLoadFailed');
  return policies[activePolicyKey.value].content || t('auth.register.policyEmpty');
});

function toggleLanguage() {
  const next = currentLocale.value === 'zh-CN' ? 'en-US' : 'zh-CN';
  setLocale(next);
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

async function loadPolicy(key: PolicyKey) {
  try {
    const res = await getPolicy(key);
    const data = (res?.data || res || {}) as {
      title?: string;
      content?: string;
      version?: number | string;
      effectiveDate?: string;
      effective_date?: string;
      updatedAt?: string;
    };
    policies[key] = {
      title: data.title || '',
      content: data.content || '',
      version: Number(data.version) || 1,
      effectiveDate: data.effectiveDate || data.effective_date || data.updatedAt || '',
    };
    return true;
  } catch {
    return false;
  }
}

async function openPolicyModal(key: PolicyKey) {
  activePolicyKey.value = key;
  policyLoadFailed.value = false;
  showPolicyModal.value = true;
  if (!policies[key].content) {
    policyLoading.value = true;
    const ok = await loadPolicy(key);
    policyLoading.value = false;
    if (!ok) {
      policyLoadFailed.value = true;
    }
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
  if (!authStore.sysConfig.allowRegister) {
    Toast({ message: t('auth.register.disabledNotice'), theme: 'warning' });
    return;
  }
  if (!validateEmail()) return;
  if (showCaptcha.value && !formData.captchaText.trim()) {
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
      captchaId: showCaptcha.value ? captchaId.value : undefined,
      captchaText: showCaptcha.value ? formData.captchaText.trim() : undefined,
    });
    Toast({ message: t('auth.common.codeSent'), theme: 'success' });
    startCooldown();
  } catch (error: unknown) {
    const errCode = extractApiErrorCode(error);
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    if (errCode === 'CAPTCHA_REQUIRED' || errCode === 'INVALID_CAPTCHA') {
      showCaptcha.value = true;
      formData.captchaText = '';
      await fetchCaptcha();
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
  if (!authStore.sysConfig.allowRegister) {
    Toast({ message: t('auth.register.disabledNotice'), theme: 'error' });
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
    await authStore.register({
      email: formData.email.trim(),
      password: formData.password,
      verificationCode: formData.verificationCode.trim(),
      agreements: [
        { key: 'user_agreement', version: policies.user_agreement.version },
        { key: 'privacy_policy', version: policies.privacy_policy.version },
      ],
      data: { nickname: formData.nickname.trim() },
    });
    Toast({ message: t('auth.register.success'), theme: 'success' });
    await router.push('/login');
  } catch (error: unknown) {
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    const msg = resolveApiErrorMessage(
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
  ]);
});

onUnmounted(() => {
  if (timer) clearInterval(timer);
});
</script>
