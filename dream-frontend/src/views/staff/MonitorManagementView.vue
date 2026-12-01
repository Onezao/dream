<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import DreamBottomSheet from '../../components/ui/DreamBottomSheet.vue';
import DreamButton from '../../components/ui/DreamButton.vue';
import DreamDrawerSelect from '../../components/ui/DreamDrawerSelect.vue';
import DreamFormInput from '../../components/ui/DreamFormInput.vue';
import DreamModal from '../../components/ui/DreamModal.vue';
import { parseApiFormError } from '../../utils/apiError';
import {
  appointMonitor,
  handoverMonitor,
  listAdminMonitors,
  lookupMonitorAccountByEmail,
  resignMonitor,
  updateMyMonitorQr,
  uploadProportionalWebpAsset,
  type MonitorProfileDto,
  type StaffAccountLookupResult,
} from '../../api/staff';

const { t } = useI18n();
const route = useRoute();
const authStore = useAuthStore();

const isMonitorSelf = computed(
  () => !route.path.startsWith('/admin/') && authStore.primaryRole === 'monitor'
);

const loading = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const successMessage = ref('');
const monitors = ref<MonitorProfileDto[]>([]);

// Appoint modal
const showAppointModal = ref(false);
const appointModalError = ref('');
const appointFieldErrors = ref<Record<string, string>>({});
const appointForm = ref({
  accountEmail: '',
  displayName: '',
  phone: '',
});
const lookingUpAccount = ref(false);
const appointLookupResult = ref<StaffAccountLookupResult | null>(null);
const appointVerifiedEmail = ref('');

const isAppointLookupReady = computed(() => {
  if (!appointLookupResult.value) return false;
  if (appointVerifiedEmail.value !== appointForm.value.accountEmail.trim().toLowerCase()) {
    return false;
  }
  return (
    appointLookupResult.value.eligibility === 'ELIGIBLE' ||
    appointLookupResult.value.eligibility === 'ELIGIBLE_REHIRE'
  );
});

const isAppointEmailStale = computed(() => {
  const current = appointForm.value.accountEmail.trim().toLowerCase();
  return Boolean(appointLookupResult.value && appointVerifiedEmail.value !== current);
});

// Handover modal
const showHandoverModal = ref(false);
const handoverFromId = ref('');
const handoverModalError = ref('');
const handoverFieldErrors = ref<Record<string, string>>({});
const handoverForm = ref({
  toMonitorId: '',
  reason: '',
});

const uploadingQr = ref(false);

function statusBadgeClass(status: string): string {
  if (status === 'ACTIVE') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'HANDOVER_FROZEN') return 'bg-amber-50 text-amber-700 border-amber-200';
  return 'bg-slate-100 text-slate-600 border-slate-200';
}

function statusLabel(status: string): string {
  if (status === 'ACTIVE') return t('staff.statusActive');
  if (status === 'HANDOVER_FROZEN') return t('staff.statusFrozen');
  return t('staff.statusResigned');
}

async function loadMonitors(): Promise<void> {
  if (isMonitorSelf.value) return;
  loading.value = true;
  errorMessage.value = '';
  try {
    monitors.value = await listAdminMonitors();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    loading.value = false;
  }
}

function openAppointModal(): void {
  appointForm.value = { accountEmail: '', displayName: '', phone: '' };
  appointLookupResult.value = null;
  appointVerifiedEmail.value = '';
  appointModalError.value = '';
  appointFieldErrors.value = {};
  showAppointModal.value = true;
}

async function handleLookupMonitorEmail(): Promise<void> {
  const email = appointForm.value.accountEmail.trim().toLowerCase();
  if (!email) {
    appointFieldErrors.value = {
      ...appointFieldErrors.value,
      accountEmail: t('staff.validationEmailRequired'),
    };
    appointModalError.value = t('staff.validationEmailRequired');
    return;
  }
  lookingUpAccount.value = true;
  appointModalError.value = '';
  if (appointFieldErrors.value.accountEmail) {
    const { accountEmail: _ignored, ...rest } = appointFieldErrors.value;
    appointFieldErrors.value = rest;
  }
  try {
    const result = await lookupMonitorAccountByEmail(email);
    appointLookupResult.value = result;
    appointVerifiedEmail.value = email;
    if (
      (result.eligibility === 'ELIGIBLE' || result.eligibility === 'ELIGIBLE_REHIRE') &&
      result.displayName &&
      !appointForm.value.displayName.trim()
    ) {
      appointForm.value.displayName = result.displayName;
    }
  } catch (err) {
    const parsed = parseApiFormError(err, {
      accountEmail: t('staff.registeredEmailRequired'),
    });
    appointFieldErrors.value = {
      ...appointFieldErrors.value,
      ...parsed.fieldErrors,
    };
    appointModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  } finally {
    lookingUpAccount.value = false;
  }
}

async function submitAppoint(): Promise<void> {
  appointModalError.value = '';
  const errors: Record<string, string> = {};
  if (!appointForm.value.accountEmail.trim()) {
    errors.accountEmail = t('staff.validationEmailRequired');
  } else if (!isAppointLookupReady.value) {
    errors.accountEmail = t('staff.validationEmailVerifyRequired');
  }
  if (!appointForm.value.displayName.trim()) {
    errors.displayName = t('staff.validationDisplayNameRequired');
  }
  if (Object.keys(errors).length > 0) {
    appointFieldErrors.value = errors;
    appointModalError.value = Object.values(errors)[0];
    return;
  }

  saving.value = true;
  appointFieldErrors.value = {};
  successMessage.value = '';
  try {
    await appointMonitor({
      accountEmail: appointForm.value.accountEmail.trim().toLowerCase(),
      displayName: appointForm.value.displayName.trim(),
      phone: appointForm.value.phone.trim() || null,
    });
    showAppointModal.value = false;
    appointForm.value = { accountEmail: '', displayName: '', phone: '' };
    appointLookupResult.value = null;
    appointVerifiedEmail.value = '';
    successMessage.value = t('common.success');
    await loadMonitors();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      accountEmail: t('staff.registeredEmailRequired'),
      displayName: t('staff.displayName'),
      phone: t('staff.phoneLabel'),
    });
    appointFieldErrors.value = parsed.fieldErrors;
    appointModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

function openHandoverModal(fromMonitorId: string): void {
  handoverFromId.value = fromMonitorId;
  handoverModalError.value = '';
  handoverFieldErrors.value = {};
  const firstOther = monitors.value.find(
    (m) => m.id !== fromMonitorId && m.status === 'ACTIVE'
  );
  handoverForm.value = {
    toMonitorId: firstOther?.id ?? '',
    reason: '',
  };
  showHandoverModal.value = true;
}

async function submitHandover(): Promise<void> {
  if (!handoverFromId.value) return;
  handoverModalError.value = '';
  const errors: Record<string, string> = {};
  if (!handoverForm.value.toMonitorId) {
    errors.toMonitorId = t('staff.validationTargetMonitorRequired');
  }
  if (!handoverForm.value.reason.trim()) {
    errors.reason = t('staff.validationHandoverReasonRequired');
  }
  if (Object.keys(errors).length > 0) {
    handoverFieldErrors.value = errors;
    handoverModalError.value = Object.values(errors)[0];
    return;
  }

  saving.value = true;
  handoverFieldErrors.value = {};
  successMessage.value = '';
  try {
    const result = await handoverMonitor(
      handoverFromId.value,
      handoverForm.value.toMonitorId,
      handoverForm.value.reason.trim()
    );
    showHandoverModal.value = false;
    successMessage.value = t('staff.handoverSuccess', {
      teachers: result.reassignedTeacherCount,
      students: result.reassignedTrialStudentCount,
    });
    await loadMonitors();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      toMonitorId: t('staff.targetMonitor'),
      reason: t('staff.reasonLabel'),
    });
    handoverFieldErrors.value = parsed.fieldErrors;
    handoverModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

async function handleResignMonitor(id: string): Promise<void> {
  saving.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    await resignMonitor(id);
    successMessage.value = t('common.success');
    await loadMonitors();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    saving.value = false;
  }
}

async function handleQrUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  uploadingQr.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    const key = await uploadProportionalWebpAsset(file, 'monitor_wechat_qr', `${file.name}.webp`);
    await updateMyMonitorQr(key);
    successMessage.value = t('staff.qrUploaded');
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    uploadingQr.value = false;
    input.value = '';
  }
}

onMounted(() => {
  void loadMonitors();
});
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-xl font-bold text-slate-900">{{ t('staff.monitorManagementTitle') }}</h1>
      <button
        v-if="!isMonitorSelf"
        type="button"
        class="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
        @click="openAppointModal"
      >
        {{ t('staff.appointMonitor') }}
      </button>
    </div>

    <div
      v-if="errorMessage"
      class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
    >
      {{ errorMessage }}
    </div>

    <div
      v-if="successMessage"
      class="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700"
    >
      {{ successMessage }}
    </div>

    <!-- Monitor Self QR Upload -->
    <div
      v-if="isMonitorSelf"
      class="space-y-3 rounded-2xl border border-slate-200 bg-white p-5"
    >
      <label class="block text-[13px] font-semibold text-slate-700">
        {{ t('staff.uploadWechatQr') }}
      </label>
      <input
        type="file"
        accept="image/*"
        :disabled="uploadingQr"
        class="block w-full text-sm text-slate-600"
        @change="handleQrUpload"
      />
    </div>

    <div v-if="loading" class="py-8 text-center text-sm text-slate-500">
      {{ t('common.loading') }}
    </div>

    <!-- Admin Monitor List -->
    <div v-if="!loading && !isMonitorSelf" class="grid gap-4 sm:grid-cols-2">
      <div
        v-for="monitor in monitors"
        :key="monitor.id"
        class="space-y-3 rounded-2xl border border-slate-200 bg-white p-4"
      >
        <div class="flex items-start justify-between gap-2">
          <div>
            <h3 class="text-base font-semibold text-slate-900">{{ monitor.displayName }}</h3>
            <p class="text-xs text-slate-500">
              <span v-if="monitor.phone">{{ monitor.phone }}</span>
            </p>
          </div>
          <span
            :class="statusBadgeClass(monitor.status)"
            class="rounded-full border px-2.5 py-0.5 text-[11px] font-bold"
          >
            {{ statusLabel(monitor.status) }}
          </span>
        </div>

        <div class="flex flex-wrap gap-2 pt-1">
          <button
            v-if="monitor.status === 'ACTIVE'"
            type="button"
            class="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
            @click="openHandoverModal(monitor.id)"
          >
            {{ t('staff.handoverAction') }}
          </button>
          <button
            v-if="monitor.status !== 'RESIGNED'"
            type="button"
            :disabled="saving"
            class="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
            @click="handleResignMonitor(monitor.id)"
          >
            {{ t('staff.resignMonitor') }}
          </button>
        </div>
      </div>

      <div
        v-if="monitors.length === 0"
        class="col-span-full rounded-2xl border border-dashed border-slate-200 py-12 text-center text-sm text-slate-500"
      >
        {{ t('staff.emptyMonitors') }}
      </div>
    </div>

    <!-- Appoint Bottom Sheet -->
    <DreamBottomSheet
      v-model:visible="showAppointModal"
      body-tone="muted"
      :title="t('staff.appointMonitor')"
      :error-message="appointModalError"
    >
      <div class="space-y-3.5">
        <div class="space-y-1.5">
          <label class="block px-0.5 text-[12px] font-bold text-slate-600">
            {{ t('staff.registeredEmailRequired') }}
          </label>
          <div class="flex items-start gap-2">
            <div class="min-w-0 flex-1">
              <DreamFormInput
                v-model="appointForm.accountEmail"
                inputmode="email"
                :placeholder="t('staff.registeredEmailPlaceholder')"
                :error="appointFieldErrors.accountEmail"
              />
            </div>
            <DreamButton
              variant="secondary"
              :disabled="lookingUpAccount || !appointForm.accountEmail.trim()"
              :loading="lookingUpAccount"
              class="shrink-0"
              @click="handleLookupMonitorEmail"
            >
              {{ lookingUpAccount ? t('staff.lookupChecking') : t('staff.lookupVerify') }}
            </DreamButton>
          </div>
          <p v-if="isAppointEmailStale" class="px-0.5 text-xs font-medium text-amber-700">
            {{ t('staff.lookupReverifyHint') }}
          </p>
          <div
            v-else-if="appointLookupResult"
            :class="
              isAppointLookupReady
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            "
            class="mt-2 space-y-1 rounded-xl border px-3 py-2 text-xs"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="font-semibold">
                {{ appointLookupResult.emailMasked || appointForm.accountEmail.trim() }}
              </span>
              <span
                :class="
                  isAppointLookupReady
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-rose-100 text-rose-800'
                "
                class="rounded-full px-2.5 py-0.5 text-[11px] font-bold"
              >
                {{ appointLookupResult.eligibility }}
              </span>
            </div>
            <p v-if="appointLookupResult.displayName" class="text-[11px] opacity-90">
              {{ appointLookupResult.displayName }}
            </p>
            <p>{{ t(`staff.lookupEligibility.${appointLookupResult.eligibility}`) }}</p>
          </div>
        </div>

        <DreamFormInput
          v-model="appointForm.displayName"
          required
          :label="t('staff.displayName')"
          :placeholder="t('staff.displayNamePlaceholder')"
          :error="appointFieldErrors.displayName"
        />

        <DreamFormInput
          v-model="appointForm.phone"
          type="tel"
          :label="t('staff.phoneLabel')"
          :placeholder="t('staff.phonePlaceholder')"
          :error="appointFieldErrors.phone"
        />
      </div>

      <template #footer>
        <div class="flex justify-end gap-2.5">
          <DreamButton variant="secondary" @click="showAppointModal = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            :disabled="saving"
            :loading="saving"
            @click="submitAppoint"
          >
            {{ saving ? t('common.saving') : t('common.confirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Handover Modal -->
    <DreamModal
      v-model:visible="showHandoverModal"
      :title="t('staff.handoverTitle')"
      :error-message="handoverModalError"
    >
      <div class="space-y-3.5">
        <DreamDrawerSelect
          v-model="handoverForm.toMonitorId"
          required
          :label="t('staff.targetMonitor')"
          :placeholder="t('staff.selectTargetMonitor')"
          :error="handoverFieldErrors.toMonitorId"
          :options="
            monitors
              .filter((m) => m.id !== handoverFromId && m.status === 'ACTIVE')
              .map((target) => ({ value: target.id, label: target.displayName }))
          "
        />

        <DreamFormInput
          v-model="handoverForm.reason"
          required
          :label="t('staff.reasonLabel')"
          :placeholder="t('staff.handoverReasonPlaceholder')"
          :error="handoverFieldErrors.reason"
        />
      </div>

      <template #footer>
        <DreamButton variant="secondary" @click="showHandoverModal = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="primary"
          :disabled="saving"
          :loading="saving"
          @click="submitHandover"
        >
          {{ saving ? t('common.saving') : t('common.confirm') }}
        </DreamButton>
      </template>
    </DreamModal>
  </div>
</template>
