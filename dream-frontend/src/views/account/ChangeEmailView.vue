<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="min-h-screen bg-slate-50">
    <div class="max-w-xl mx-auto px-4 pt-4 pb-10 space-y-4">
      <DreamCard variant="neutral" padding="p-3.5">
        <p class="text-[12px] font-medium text-slate-700 leading-relaxed">
          {{ t('accountSecurity.changeEmailDesc') }}
        </p>
      </DreamCard>

      <DreamCard variant="form-section" padding="p-5 space-y-4">
        <div class="flex items-center justify-between gap-2">
          <span
            class="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[12px] font-bold text-indigo-700"
          >
            {{ t('auth.profile.emailStepIndicator', { step }) }}
          </span>
          <DreamButton
            v-if="step === 2"
            variant="text-link"
            @click="goBackToStep1"
          >
            {{ t('auth.profile.backToStep1') }}
          </DreamButton>
        </div>

        <div v-if="step === 1" class="space-y-4">
        <p class="text-[12px] font-medium text-indigo-900 leading-relaxed bg-indigo-50 border border-indigo-200 rounded-xl p-3">
          {{ t('auth.profile.emailStep1Desc', { email: currentDisplayEmail }) }}
        </p>

        <div class="flex items-start gap-2">
          <div class="flex-1 min-w-0">
            <DreamFormInput
              v-model="oldCode"
              type="text"
              :maxlength="6"
              inputmode="numeric"
              :placeholder="t('auth.profile.oldCodePlaceholder')"
            />
          </div>
          <DreamButton
            variant="secondary"
            :disabled="oldCooldown > 0 || sendingCode"
            @click="sendOldEmailCode"
            class="shrink-0"
          >
            {{ oldCooldown > 0 ? `${oldCooldown}s` : t('auth.profile.sendCode') }}
          </DreamButton>
        </div>

        <DreamButton
          variant="primary"
          block
          :loading="submitting"
          @click="verifyOldEmailStep"
        >
          {{ submitting ? t('auth.profile.saving') : t('common.confirm') }}
        </DreamButton>
      </div>

      <div v-else class="space-y-4">
        <p class="text-[12px] font-medium text-emerald-800 leading-relaxed bg-emerald-50 border border-emerald-200 rounded-xl p-3">
          {{ t('auth.profile.emailStep2Desc') }}
        </p>

        <DreamFormInput
          v-model="newEmail"
          type="text"
          inputmode="email"
          autocomplete="email"
          :placeholder="t('auth.profile.newEmailPlaceholder')"
        />

        <div class="flex items-start gap-2">
          <div class="flex-1 min-w-0">
            <DreamFormInput
              v-model="newCode"
              type="text"
              :maxlength="6"
              inputmode="numeric"
              :placeholder="t('auth.profile.newCodePlaceholder')"
            />
          </div>
          <DreamButton
            variant="secondary"
            :disabled="newCooldown > 0 || sendingCode"
            @click="sendNewEmailCode"
            class="shrink-0"
          >
            {{ newCooldown > 0 ? `${newCooldown}s` : t('auth.profile.sendCode') }}
          </DreamButton>
        </div>

        <DreamButton
          variant="primary"
          block
          :loading="submitting"
          @click="submitNewEmail"
        >
          {{ submitting ? t('auth.profile.saving') : t('auth.profile.confirmSave') }}
        </DreamButton>
      </div>
      </DreamCard>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { Toast } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import { changeEmail, sendCode, verifyCurrentEmail } from '../../api/auth';
import { extractApiErrorCode, resolveApiErrorMessage } from '../../utils/apiError';
import { DreamButton, DreamCard, DreamFormInput } from '../../components/ui';

const { t } = useI18n();
const router = useRouter();
const authStore = useAuthStore();

const step = ref<1 | 2>(1);
const oldCode = ref('');
const newEmail = ref('');
const newCode = ref('');
const securityToken = ref('');
const sendingCode = ref(false);
const submitting = ref(false);
const oldCooldown = ref(0);
const newCooldown = ref(0);
let timerHandle: ReturnType<typeof setInterval> | null = null;

const currentRawEmail = computed(() => authStore.userInfo?.email || '');
const currentDisplayEmail = computed(
  () => authStore.emailMasked || t('auth.profile.unbound')
);

function goBackToStep1() {
  step.value = 1;
  securityToken.value = '';
  newCode.value = '';
}

function startCooldown(target: typeof oldCooldown) {
  target.value = 60;
  if (timerHandle) clearInterval(timerHandle);
  timerHandle = setInterval(() => {
    if (oldCooldown.value > 0) oldCooldown.value -= 1;
    if (newCooldown.value > 0) newCooldown.value -= 1;
    if (oldCooldown.value <= 0 && newCooldown.value <= 0 && timerHandle) {
      clearInterval(timerHandle);
      timerHandle = null;
    }
  }, 1000);
}

onUnmounted(() => {
  if (timerHandle) clearInterval(timerHandle);
});

async function sendOldEmailCode() {
  if (!currentRawEmail.value || sendingCode.value || oldCooldown.value > 0) return;
  sendingCode.value = true;
  try {
    await sendCode({
      receiver: currentRawEmail.value,
      channel: 'email',
      scenario: 'change_email_verify_old',
    });
    Toast({ message: t('auth.common.codeSent'), theme: 'success' });
    startCooldown(oldCooldown);
  } catch (error: unknown) {
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    Toast({ message: resolveApiErrorMessage(errData, undefined, t('common.failed')), theme: 'error' });
  } finally {
    sendingCode.value = false;
  }
}

async function sendNewEmailCode() {
  const email = newEmail.value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    Toast({ message: t('auth.profile.newEmailInvalid'), theme: 'error' });
    return;
  }
  if (sendingCode.value || newCooldown.value > 0) return;
  sendingCode.value = true;
  try {
    await sendCode({
      receiver: email,
      channel: 'email',
      scenario: 'change_email_verify_new',
    });
    Toast({ message: t('auth.common.codeSent'), theme: 'success' });
    startCooldown(newCooldown);
  } catch (error: unknown) {
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    Toast({ message: resolveApiErrorMessage(errData, undefined, t('common.failed')), theme: 'error' });
  } finally {
    sendingCode.value = false;
  }
}

async function verifyOldEmailStep() {
  if (!oldCode.value.trim()) {
    Toast({ message: t('auth.profile.oldCodeRequired'), theme: 'error' });
    return;
  }
  submitting.value = true;
  try {
    const res = await verifyCurrentEmail({ code: oldCode.value.trim() });
    securityToken.value = res.securityToken;
    step.value = 2;
    Toast({ message: t('auth.profile.step1Verified'), theme: 'success' });
  } catch (error: unknown) {
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    Toast({ message: resolveApiErrorMessage(errData, undefined, t('common.failed')), theme: 'error' });
  } finally {
    submitting.value = false;
  }
}

async function submitNewEmail() {
  const email = newEmail.value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    Toast({ message: t('auth.profile.newEmailInvalid'), theme: 'error' });
    return;
  }
  if (!newCode.value.trim()) {
    Toast({ message: t('auth.profile.newCodeRequired'), theme: 'error' });
    return;
  }
  submitting.value = true;
  try {
    await changeEmail({
      newEmail: email,
      code: newCode.value.trim(),
      securityToken: securityToken.value,
    });
    await authStore.fetchAuthUser();
    await authStore.fetchDreamContext();
    Toast({ message: t('auth.profile.emailChanged'), theme: 'success' });
    await router.push('/profile');
  } catch (error: unknown) {
    const errCode = extractApiErrorCode(error);
    if (errCode === 'SECURITY_TOKEN_INVALID') {
      step.value = 1;
      securityToken.value = '';
      oldCode.value = '';
      newCode.value = '';
      Toast({ message: t('auth.profile.securityTokenExpired'), theme: 'warning' });
      return;
    }
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    Toast({ message: resolveApiErrorMessage(errData, undefined, t('common.failed')), theme: 'error' });
  } finally {
    submitting.value = false;
  }
}
</script>
