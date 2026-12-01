<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import DreamDrawerSelect from '../../components/ui/DreamDrawerSelect.vue';
import {
  appointMonitor,
  handoverMonitor,
  listAdminMonitors,
  resignMonitor,
  updateMyMonitorQr,
  uploadProportionalWebpAsset,
  type MonitorProfileDto,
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
const appointForm = ref({
  accountId: '',
  displayName: '',
  phone: '',
});

// Handover modal
const showHandoverModal = ref(false);
const handoverFromId = ref('');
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

async function submitAppoint(): Promise<void> {
  saving.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    await appointMonitor({
      accountId: appointForm.value.accountId.trim(),
      displayName: appointForm.value.displayName.trim(),
      phone: appointForm.value.phone.trim() || null,
    });
    showAppointModal.value = false;
    appointForm.value = { accountId: '', displayName: '', phone: '' };
    successMessage.value = t('common.success');
    await loadMonitors();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    saving.value = false;
  }
}

function openHandoverModal(fromMonitorId: string): void {
  handoverFromId.value = fromMonitorId;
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
  if (!handoverFromId.value || !handoverForm.value.toMonitorId || !handoverForm.value.reason.trim()) {
    return;
  }
  saving.value = true;
  errorMessage.value = '';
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
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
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
        class="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-700"
        @click="showAppointModal = true"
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
      class="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <label class="block text-sm font-medium text-slate-800">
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
        class="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
      >
        <div class="flex items-start justify-between gap-2">
          <div>
            <h3 class="text-base font-semibold text-slate-900">{{ monitor.displayName }}</h3>
            <p class="text-xs text-slate-500">
              {{ monitor.accountId }}
              <span v-if="monitor.phone">· {{ monitor.phone }}</span>
            </p>
          </div>
          <span
            :class="statusBadgeClass(monitor.status)"
            class="rounded-full border px-2.5 py-0.5 text-xs font-medium"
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

    <!-- Appoint Modal -->
    <div
      v-if="showAppointModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
    >
      <div class="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl">
        <h2 class="text-lg font-semibold text-slate-900">{{ t('staff.appointMonitor') }}</h2>
        <div class="space-y-3">
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-700">
              {{ t('staff.accountIdLabel') }}
            </label>
            <input
              v-model="appointForm.accountId"
              type="text"
              :placeholder="t('staff.accountIdPlaceholder')"
              class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-700">
              {{ t('staff.displayName') }}
            </label>
            <input
              v-model="appointForm.displayName"
              type="text"
              :placeholder="t('staff.displayNamePlaceholder')"
              class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-700">
              {{ t('staff.phoneLabel') }}
            </label>
            <input
              v-model="appointForm.phone"
              type="text"
              :placeholder="t('staff.phonePlaceholder')"
              class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button
            type="button"
            class="rounded-xl border border-slate-200 px-4 py-2 text-sm text-slate-700"
            @click="showAppointModal = false"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            type="button"
            :disabled="saving || !appointForm.accountId || !appointForm.displayName"
            class="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            @click="submitAppoint"
          >
            {{ saving ? t('common.saving') : t('common.confirm') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Handover Modal -->
    <div
      v-if="showHandoverModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
    >
      <div class="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl">
        <h2 class="text-lg font-semibold text-slate-900">{{ t('staff.handoverTitle') }}</h2>
        <div class="space-y-3">
          <div>
            <DreamDrawerSelect
              v-model="handoverForm.toMonitorId"
              :label="t('staff.targetMonitor')"
              :placeholder="t('staff.selectTargetMonitor')"
              :options="
                monitors
                  .filter((m) => m.id !== handoverFromId && m.status === 'ACTIVE')
                  .map((target) => ({ value: target.id, label: target.displayName }))
              "
            />
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-700">
              {{ t('staff.reasonLabel') }}
            </label>
            <input
              v-model="handoverForm.reason"
              type="text"
              :placeholder="t('staff.handoverReasonPlaceholder')"
              class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button
            type="button"
            class="rounded-xl border border-slate-200 px-4 py-2 text-sm text-slate-700"
            @click="showHandoverModal = false"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            type="button"
            :disabled="saving || !handoverForm.toMonitorId || !handoverForm.reason.trim()"
            class="rounded-xl bg-amber-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            @click="submitHandover"
          >
            {{ saving ? t('common.saving') : t('common.confirm') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
