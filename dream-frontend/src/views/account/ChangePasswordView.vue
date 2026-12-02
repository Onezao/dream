<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="min-h-screen bg-slate-50">
    <div class="max-w-xl mx-auto px-4 pt-4 pb-10 space-y-4">
      <DreamCard variant="neutral" padding="p-3.5">
        <p class="text-[12px] font-medium text-slate-700 leading-relaxed">
          {{ t('accountSecurity.changePasswordDesc') }}
        </p>
      </DreamCard>

      <DreamCard variant="form-section" padding="p-5">
        <form class="space-y-4" @submit.prevent="handleSubmit">
        <DreamFormInput
          v-model="oldPassword"
          type="password"
          autocomplete="current-password"
          :label="t('auth.profile.oldPassword')"
          :placeholder="t('auth.profile.oldPasswordPlaceholder')"
        />

        <div>
          <DreamFormInput
            v-model="newPassword"
            type="password"
            autocomplete="new-password"
            :label="t('auth.profile.newPassword')"
            :placeholder="t('auth.profile.newPasswordPlaceholder')"
          />
          <div class="mt-2.5 rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1 text-[12px]">
            <p class="font-bold text-slate-700 mb-1">{{ t('auth.passwordRules.title') }}</p>
            <p :class="strength.minLength ? 'text-emerald-700 font-semibold' : 'text-slate-600'">
              {{ strength.minLength ? '✓' : '•' }} {{ t('auth.passwordRules.minLength') }}
            </p>
            <p :class="strength.hasLetter ? 'text-emerald-700 font-semibold' : 'text-slate-600'">
              {{ strength.hasLetter ? '✓' : '•' }} {{ t('auth.passwordRules.letters') }}
            </p>
            <p :class="strength.hasDigit ? 'text-emerald-700 font-semibold' : 'text-slate-600'">
              {{ strength.hasDigit ? '✓' : '•' }} {{ t('auth.passwordRules.digit') }}
            </p>
            <p :class="strength.hasSpecial ? 'text-emerald-700 font-semibold' : 'text-slate-600'">
              {{ strength.hasSpecial ? '✓' : '•' }} {{ t('auth.passwordRules.special') }}
            </p>
            <p :class="strength.categoryCount >= 2 ? 'text-emerald-700 font-semibold' : 'text-slate-600'">
              {{ strength.categoryCount >= 2 ? '✓' : '•' }} {{ t('auth.passwordRules.atLeastTwo') }}
            </p>
          </div>
        </div>

        <DreamFormInput
          v-model="confirmPassword"
          type="password"
          autocomplete="new-password"
          :label="t('auth.profile.confirmNewPassword')"
          :placeholder="t('auth.profile.confirmNewPasswordPlaceholder')"
          :error="passwordMismatch ? t('auth.passwordRules.mismatch') : ''"
        />

        <DreamButton
          type="submit"
          variant="primary"
          block
          :loading="saving"
          :disabled="!canSubmit"
        >
          {{ saving ? t('auth.profile.saving') : t('auth.profile.confirmSave') }}
        </DreamButton>
      </form>
    </DreamCard>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { Toast } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import { updateUser } from '../../api/auth';
import { resolveApiErrorMessage } from '../../utils/apiError';
import { validatePasswordStrength } from '../../utils/password';
import { DreamButton, DreamCard, DreamFormInput } from '../../components/ui';

const { t } = useI18n();
const router = useRouter();
const authStore = useAuthStore();

const oldPassword = ref('');
const newPassword = ref('');
const confirmPassword = ref('');
const saving = ref(false);

const strength = computed(() => validatePasswordStrength(newPassword.value));
const passwordMismatch = computed(
  () => Boolean(confirmPassword.value) && newPassword.value !== confirmPassword.value
);
const canSubmit = computed(
  () =>
    Boolean(oldPassword.value) &&
    strength.value.valid &&
    Boolean(confirmPassword.value) &&
    newPassword.value === confirmPassword.value
);

async function handleSubmit() {
  if (saving.value) return;
  if (!oldPassword.value) {
    Toast({ message: t('auth.profile.oldPasswordRequired'), theme: 'error' });
    return;
  }
  if (!strength.value.valid) {
    Toast({ message: t('auth.passwordRules.invalid'), theme: 'error' });
    return;
  }
  if (newPassword.value !== confirmPassword.value) {
    Toast({ message: t('auth.passwordRules.mismatch'), theme: 'error' });
    return;
  }

  saving.value = true;
  try {
    await updateUser({
      oldPassword: oldPassword.value,
      newPassword: newPassword.value,
    });
    Toast({ message: t('auth.profile.passwordChangedRelogin'), theme: 'success' });
    await authStore.logout();
    await router.push('/login');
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
</script>
