<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div class="space-y-2">
    <div class="flex items-center justify-between">
      <button
        type="button"
        data-testid="quick-trial-toggle-btn"
        class="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/80 px-2.5 py-1 text-[12px] font-semibold text-indigo-700 hover:bg-indigo-100"
        @click="expanded = !expanded"
      >
        {{ t('calendar.quickBook.newTrialBtn') }}
      </button>
    </div>

    <div
      v-if="expanded"
      data-testid="quick-trial-form"
      class="space-y-2.5 rounded-xl border border-indigo-200 bg-indigo-50/40 p-3"
    >
      <div class="text-[12px] font-bold text-slate-800">
        {{ t('calendar.quickBook.trialTitle') }}
      </div>
      <div
        v-if="errorMessage"
        role="alert"
        class="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[12px] font-medium text-rose-700"
      >
        {{ errorMessage }}
      </div>
      <DreamFormInput
        v-model="canonicalNickname"
        data-testid="quick-trial-nickname-input"
        :label="t('calendar.quickBook.trialNicknameLabel')"
        :placeholder="t('calendar.quickBook.trialNicknamePlaceholder')"
        :maxlength="32"
      />
      <DreamFormInput
        v-model="contactInfo"
        data-testid="quick-trial-contact-input"
        :label="t('calendar.quickBook.trialContactLabel')"
        :placeholder="t('calendar.quickBook.trialContactPlaceholder')"
        :maxlength="64"
      />
      <div class="flex justify-end gap-2">
        <DreamButton
          variant="secondary"
          size="sm"
          :disabled="submitting"
          @click="expanded = false"
        >
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="primary"
          size="sm"
          data-testid="quick-trial-submit-btn"
          :disabled="submitting || !canonicalNickname.trim() || !contactInfo.trim()"
          @click="handleSubmit"
        >
          {{ t('calendar.quickBook.trialSubmitBtn') }}
        </DreamButton>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { DreamButton, DreamFormInput } from '../ui';
import {
  createAdminTrialStudent,
  createMonitorTrialStudent,
} from '../../api/students';
import { parseApiFormError } from '../../utils/apiError';

const props = defineProps<{
  isAdmin: boolean;
}>();

const emit = defineEmits<{
  created: [
    payload: {
      id: string;
      nickname: string;
      contactPhoneLast4: string | null;
    },
  ];
}>();

const { t } = useI18n();
const expanded = ref(false);
const canonicalNickname = ref('');
const contactInfo = ref('');
const submitting = ref(false);
const errorMessage = ref('');

function extractLast4(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length >= 4) return digits.slice(-4);
  return null;
}

async function handleSubmit(): Promise<void> {
  const nickname = canonicalNickname.value.trim();
  const contact = contactInfo.value.trim();
  if (!nickname || !contact) return;

  submitting.value = true;
  errorMessage.value = '';
  try {
    const payload = {
      mode: 'quick' as const,
      canonicalNickname: nickname,
      contactInfo: contact,
    };
    const created = props.isAdmin
      ? await createAdminTrialStudent(payload)
      : await createMonitorTrialStudent(payload);

    emit('created', {
      id: created.id,
      nickname: created.nickname,
      contactPhoneLast4: extractLast4(contact),
    });
    canonicalNickname.value = '';
    contactInfo.value = '';
    expanded.value = false;
  } catch (err: unknown) {
    errorMessage.value = parseApiFormError(err).summary;
  } finally {
    submitting.value = false;
  }
}
</script>
