<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import DreamBottomSheet from '../ui/DreamBottomSheet.vue';
import DreamButton from '../ui/DreamButton.vue';
import { getPrivateReadUrl } from '../../api/file';
import type {
  ParentOpenClassChildDto,
  ParentOpenClassContactDto,
} from '../../api/parentOpenClasses';
import { copyTextToClipboard } from '../../utils/parentOpenClasses';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    contact: ParentOpenClassContactDto | null;
    unenrolledChildren: ParentOpenClassChildDto[];
    loading?: boolean;
    errorMessage?: string;
  }>(),
  {
    loading: false,
    errorMessage: '',
  }
);

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void;
  (e: 'retry-contact'): void;
}>();

const { t } = useI18n();

const selectedChildId = ref('');
const qrReadUrl = ref('');
const qrLoading = ref(false);
const qrLoadError = ref(false);
const copyFeedback = ref<'idle' | 'success' | 'failed'>('idle');
let qrRequestToken = 0;

const selectedChild = computed<ParentOpenClassChildDto | null>(() => {
  if (props.unenrolledChildren.length === 0) return null;
  return (
    props.unenrolledChildren.find((child) => child.id === selectedChildId.value) ??
    props.unenrolledChildren[0] ??
    null
  );
});

const inquiryText = computed(() => {
  if (!props.contact) return '';
  if (selectedChild.value) {
    return t('parentGroupClasses.inquiryTemplate', {
      childName: selectedChild.value.nickname,
      className: props.contact.className,
      shortName: props.contact.shortName,
    });
  }
  return t('parentGroupClasses.inquiryTemplateNoChild', {
    className: props.contact.className,
    shortName: props.contact.shortName,
  });
});

async function loadOwnerQr(): Promise<void> {
  qrRequestToken += 1;
  const currentToken = qrRequestToken;
  qrReadUrl.value = '';
  qrLoadError.value = false;

  const contact = props.contact;
  if (!props.visible || !contact || !contact.hasMonitorWechatQr || !contact.monitorWechatQrKey) {
    qrLoading.value = false;
    return;
  }

  qrLoading.value = true;
  try {
    const result = await getPrivateReadUrl({
      resourceType: 'monitor_wechat_qr',
      resourceId: contact.monitorProfileId,
      key: contact.monitorWechatQrKey,
    });
    if (currentToken !== qrRequestToken) return;
    qrReadUrl.value = result.readUrl;
  } catch {
    if (currentToken !== qrRequestToken) return;
    qrLoadError.value = true;
  } finally {
    if (currentToken === qrRequestToken) {
      qrLoading.value = false;
    }
  }
}

async function handleCopyInquiry(): Promise<void> {
  const ok = await copyTextToClipboard(inquiryText.value);
  copyFeedback.value = ok ? 'success' : 'failed';
}

watch(
  () => [props.visible, props.contact?.classId, props.contact?.monitorWechatQrKey] as const,
  ([visible]) => {
    copyFeedback.value = 'idle';
    if (visible) {
      selectedChildId.value = props.unenrolledChildren[0]?.id ?? '';
      void loadOwnerQr();
    } else {
      qrRequestToken += 1;
      qrLoading.value = false;
      qrReadUrl.value = '';
      qrLoadError.value = false;
    }
  },
  { immediate: true }
);

watch(
  () => props.unenrolledChildren,
  (list) => {
    if (!list.some((child) => child.id === selectedChildId.value)) {
      selectedChildId.value = list[0]?.id ?? '';
    }
  }
);
</script>

<template>
  <DreamBottomSheet
    :visible="visible"
    :title="t('parentGroupClasses.contactModalTitle')"
    :error-message="errorMessage"
    data-testid="parent-class-contact-modal"
    @update:visible="emit('update:visible', $event)"
  >
    <div v-if="loading" class="space-y-3" data-testid="parent-class-contact-loading">
      <div class="h-16 animate-pulse rounded-2xl border border-slate-200 bg-slate-100" />
      <div class="h-28 animate-pulse rounded-2xl border border-slate-200 bg-slate-100" />
      <div class="h-20 animate-pulse rounded-xl border border-slate-200 bg-slate-100" />
    </div>

    <div v-else-if="contact" class="space-y-3">
      <div class="rounded-2xl border border-slate-300 bg-slate-50/70 p-3 text-[14px]">
        <p class="font-bold text-slate-900" data-testid="contact-modal-class-title">
          {{ contact.className }}（{{ contact.shortName }}）
        </p>
        <p class="mt-0.5 text-[12px] font-medium text-slate-600">
          {{ t('parentGroupClasses.ownerSubtitle', { name: contact.monitorDisplayName }) }}
        </p>
      </div>

      <div
        v-if="unenrolledChildren.length >= 2"
        class="space-y-1.5"
        data-testid="contact-modal-child-selector"
      >
        <p class="text-[12px] font-semibold text-slate-600">
          {{ t('parentGroupClasses.selectChildLabel') }}
        </p>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="child in unenrolledChildren"
            :key="child.id"
            type="button"
            :data-testid="`contact-child-pill-${child.id}`"
            :class="[
              'h-9 rounded-xl px-3.5 text-[14px] font-semibold transition',
              selectedChild?.id === child.id
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
            ]"
            @click="selectedChildId = child.id"
          >
            {{ child.nickname }}
          </button>
        </div>
      </div>

      <div
        v-if="contact.hasMonitorWechatQr && contact.monitorWechatQrKey"
        class="flex items-center gap-3.5 rounded-2xl border border-slate-300 bg-white p-3"
        data-testid="contact-modal-qr-section"
      >
        <div
          v-if="qrLoading"
          class="h-24 w-24 shrink-0 animate-pulse rounded-xl border border-slate-200 bg-slate-100"
          data-testid="contact-modal-qr-skeleton"
        />
        <div
          v-else-if="qrLoadError"
          class="flex h-24 w-24 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-amber-300 bg-amber-50 p-1.5 text-center"
          data-testid="contact-modal-qr-error"
        >
          <span class="text-[12px] font-semibold leading-tight text-amber-800">
            {{ t('parentGroupClasses.retryBtn') }}
          </span>
          <DreamButton variant="compact-pill" tone="neutral" @click="loadOwnerQr">
            {{ t('parentGroupClasses.retryBtn') }}
          </DreamButton>
        </div>
        <div
          v-else-if="qrReadUrl"
          class="h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white p-1"
        >
          <img
            :src="qrReadUrl"
            :alt="t('parentGroupClasses.ownerWechatTitle', { name: contact.monitorDisplayName })"
            class="h-full w-full object-contain"
            data-testid="contact-modal-qr-image"
          />
        </div>

        <div class="min-w-0 space-y-1">
          <p class="text-[14px] font-bold text-slate-900">
            {{ t('parentGroupClasses.ownerWechatTitle', { name: contact.monitorDisplayName }) }}
          </p>
          <p class="text-[12px] font-medium leading-relaxed text-slate-600">
            {{
              qrLoadError
                ? t('parentGroupClasses.qrLoadFailed')
                : t('parentGroupClasses.qrSaveHint')
            }}
          </p>
        </div>
      </div>

      <div
        v-else
        class="flex items-start gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-[14px] font-semibold leading-relaxed text-amber-900"
        data-testid="contact-modal-missing-qr"
      >
        <t-icon name="info-circle" size="16px" class="mt-0.5 shrink-0 text-amber-700" />
        <span>{{ t('parentGroupClasses.ownerMissingQrPrompt') }}</span>
      </div>

      <p
        class="rounded-xl border border-slate-300 bg-slate-50/70 px-3 py-2 text-[12px] font-semibold text-slate-700"
      >
        {{ t('parentGroupClasses.tuitionOfflineNote') }}
      </p>

      <div class="space-y-1.5">
        <label for="parentInquiryTextarea" class="block text-[12px] font-semibold text-slate-600">
          {{ t('parentGroupClasses.inquiryLabel') }}
        </label>
        <textarea
          id="parentInquiryTextarea"
          :value="inquiryText"
          readonly
          rows="3"
          data-testid="contact-modal-inquiry-text"
          class="w-full resize-none rounded-xl border border-slate-300 bg-slate-50 p-3 text-[14px] font-medium leading-relaxed text-slate-800 focus:outline-none"
        />
      </div>

      <div
        v-if="copyFeedback === 'success'"
        class="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[12px] font-semibold text-emerald-800"
        data-testid="contact-modal-copy-success"
      >
        {{ t('parentGroupClasses.copySuccessToast') }}
      </div>
      <div
        v-else-if="copyFeedback === 'failed'"
        class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-semibold text-amber-800"
        data-testid="contact-modal-copy-failed"
      >
        {{ t('parentGroupClasses.copyFailedToast') }}
      </div>
    </div>

    <div
      v-else-if="errorMessage"
      class="flex justify-center py-4"
    >
      <DreamButton variant="secondary" @click="emit('retry-contact')">
        {{ t('parentGroupClasses.retryBtn') }}
      </DreamButton>
    </div>

    <template v-if="contact && !loading" #footer>
      <DreamButton
        variant="primary"
        class="w-full"
        data-testid="contact-modal-copy-btn"
        @click="handleCopyInquiry"
      >
        {{ t('parentGroupClasses.copyBtn') }}
      </DreamButton>
    </template>
  </DreamBottomSheet>
</template>
