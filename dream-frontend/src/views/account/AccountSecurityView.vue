<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="max-w-xl mx-auto px-4 pt-4 pb-10 space-y-4">
    <!-- Account Status Summary -->
    <DreamCard variant="neutral" padding="p-0 divide-y divide-slate-200 overflow-hidden">
      <div class="px-4 py-3.5 flex items-center justify-between gap-2">
        <span class="text-[14px] font-bold text-slate-800">{{ t('accountSecurity.currentStatusLabel') }}</span>
        <span class="text-[12px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
          {{ t('accountSecurity.statusNormal') }}
        </span>
      </div>
      <div class="px-4 py-3.5 flex items-center justify-between gap-2">
        <span class="text-[14px] font-bold text-slate-800">{{ t('accountSecurity.emailBoundLabel') }}</span>
        <span class="text-[12px] font-mono font-medium text-slate-700">
          {{ authStore.emailMasked || authStore.userInfo?.email || t('auth.profile.unbound') }}
        </span>
      </div>
    </DreamCard>

    <!-- Deactivate Account Card -->
    <DreamCard variant="rose" padding="p-5 space-y-4">
      <h2 class="text-[16px] font-bold text-rose-800">{{ t('accountSecurity.deactivateTitle') }}</h2>
      <p class="text-[12px] font-medium text-rose-900/90 leading-relaxed">
        {{ t('accountSecurity.deactivateWarning') }}
      </p>

      <div
        v-if="authStore.isPermanentPrimary"
        class="rounded-xl bg-amber-50 border border-amber-300 p-3.5 text-[12px] text-amber-900 font-semibold leading-relaxed"
      >
        {{ t('accountSecurity.deactivateBlockedMaster') }}
      </div>

      <form v-else class="space-y-4" @submit.prevent="handleDeactivate">
        <DreamFormInput
          v-model.trim="confirmEmail"
          type="text"
          inputmode="email"
          autocomplete="email"
          :label="t('accountSecurity.deactivateConfirmLabel')"
          :placeholder="t('accountSecurity.deactivateConfirmPlaceholder')"
        />

        <DreamButton
          type="submit"
          variant="danger"
          block
          :loading="submitting"
          :disabled="!confirmEmail.trim()"
        >
          {{ submitting ? t('accountSecurity.deactivating') : t('accountSecurity.deactivateSubmit') }}
        </DreamButton>
      </form>
    </DreamCard>
  </main>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { Toast } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import { resolveApiErrorMessage } from '../../utils/apiError';
import { DreamButton, DreamCard, DreamFormInput } from '../../components/ui';

const { t } = useI18n();
const router = useRouter();
const authStore = useAuthStore();

const confirmEmail = ref('');
const submitting = ref(false);

async function handleDeactivate() {
  const trimmedEmail = confirmEmail.value.trim();
  if (submitting.value || !trimmedEmail) return;
  confirmEmail.value = trimmedEmail;
  submitting.value = true;
  try {
    await authStore.deactivateAccount(trimmedEmail);
    Toast({ message: t('accountSecurity.deactivateSuccess'), theme: 'success' });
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
    submitting.value = false;
  }
}
</script>
