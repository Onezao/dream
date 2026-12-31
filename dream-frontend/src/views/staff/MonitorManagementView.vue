<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import DreamBottomSheet from '../../components/ui/DreamBottomSheet.vue';
import DreamButton from '../../components/ui/DreamButton.vue';
import DreamCard from '../../components/ui/DreamCard.vue';
import DreamDrawerSelect from '../../components/ui/DreamDrawerSelect.vue';
import DreamFilterPills from '../../components/ui/DreamFilterPills.vue';
import DreamFormInput from '../../components/ui/DreamFormInput.vue';
import DreamImagePreviewModal from '../../components/ui/DreamImagePreviewModal.vue';
import DreamModal from '../../components/ui/DreamModal.vue';
import DreamRevealableEmail from '../../components/ui/DreamRevealableEmail.vue';
import { type DreamCardVariant, type DreamFilterOption } from '../../components/ui/uiTokens';
import { parseApiFormError } from '../../utils/apiError';
import { getPrivateReadUrl } from '../../api/file';
import {
  appointMonitor,
  handoverMonitor,
  listAdminMonitors,
  lookupMonitorAccountByEmail,
  resignMonitor,
  updateMonitorProfile,
  updateMyMonitorQr,
  ImageUploadValidationError,
  uploadOriginalImageAsset,
  type MonitorProfileDto,
  type StaffAccountLookupResult,
} from '../../api/staff';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();

const isMonitorSelf = computed(
  () => !route.path.startsWith('/admin/') && authStore.primaryRole === 'monitor'
);

const loading = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const successMessage = ref('');
const monitors = ref<MonitorProfileDto[]>([]);
const searchQuery = ref('');
const statusFilter = ref<'ALL' | 'ACTIVE' | 'HANDOVER_FROZEN' | 'RESIGNED'>('ALL');

const statusFilterOptions = computed<DreamFilterOption[]>(() => {
  const all = monitors.value;
  const activeCount = all.filter((m) => m.status === 'ACTIVE').length;
  const frozenCount = all.filter((m) => m.status === 'HANDOVER_FROZEN').length;
  const resignedCount = all.filter((m) => m.status === 'RESIGNED').length;
  return [
    { value: 'ALL', label: `${t('staff.allStatuses')} (${all.length})` },
    { value: 'ACTIVE', label: `${t('staff.statusActive')} (${activeCount})` },
    { value: 'HANDOVER_FROZEN', label: `${t('staff.statusFrozen')} (${frozenCount})` },
    { value: 'RESIGNED', label: `${t('staff.statusResigned')} (${resignedCount})` },
  ];
});

const filteredMonitors = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return monitors.value
    .filter((monitor) => {
      if (statusFilter.value !== 'ALL' && monitor.status !== statusFilter.value) {
        return false;
      }
      if (!q) return true;
      const name = (monitor.displayName || '').toLowerCase();
      const emailSource =
        authStore.isPermanentPrimary && !isMonitorSelf.value
          ? monitor.emailPlaintext || monitor.emailMasked || ''
          : monitor.emailMasked || '';
      const email = emailSource.toLowerCase();
      const phone = (monitor.phone || '').toLowerCase();
      return name.includes(q) || email.includes(q) || phone.includes(q);
    })
    .slice()
    .sort((a, b) => (a.isPlatformDirect === true ? 0 : 1) - (b.isPlatformDirect === true ? 0 : 1));
});

// Appoint modal
const showAppointModal = ref(false);
const appointModalError = ref('');
const appointFieldErrors = ref<Record<string, string>>({});
const appointForm = ref({
  accountEmail: '',
  displayName: '',
  phone: '',
  wechatQrKey: '' as string | null,
});
const appointQrPreviewUrl = ref('');
const uploadingAppointQr = ref(false);
const lookingUpAccount = ref(false);
const appointLookupResult = ref<StaffAccountLookupResult | null>(null);
const appointVerifiedEmail = ref('');

// Edit modal
const showEditModal = ref(false);
const editingMonitorId = ref<string | null>(null);
const editModalError = ref('');
const editFieldErrors = ref<Record<string, string>>({});
const editForm = ref({
  displayName: '',
  phone: '',
  wechatQrKey: null as string | null,
});
const editQrPreviewUrl = ref('');
const uploadingEditQr = ref(false);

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
const selfQrKey = ref<string | null>(null);
const selfQrPreviewUrl = ref('');

// QR Preview modal (admin list + local previews)
const showQrPreviewModal = ref(false);
const qrPreviewMonitor = ref<MonitorProfileDto | null>(null);
const qrPreviewSubtitle = ref('');
const qrPreviewUrl = ref('');
const qrPreviewLoading = ref(false);
const qrPreviewError = ref('');

function openLocalQrPreview(url: string, subtitle = ''): void {
  if (!url) return;
  qrPreviewMonitor.value = null;
  qrPreviewSubtitle.value = subtitle;
  qrPreviewUrl.value = url;
  qrPreviewError.value = '';
  qrPreviewLoading.value = false;
  showQrPreviewModal.value = true;
}

// Resign confirmation modal
const showResignConfirmModal = ref(false);
const resignTargetMonitor = ref<MonitorProfileDto | null>(null);

function monitorCardVariant(status: string): DreamCardVariant {
  if (status === 'HANDOVER_FROZEN') return 'amber';
  if (status === 'RESIGNED') return 'archived';
  return 'neutral';
}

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

function revokeUrl(url: string): void {
  if (url && url.startsWith('blob:')) {
    URL.revokeObjectURL(url);
  }
}

function resolveQrUploadErrorMessage(err: unknown): string {
  if (err instanceof ImageUploadValidationError) {
    return err.code === 'IMAGE_TOO_LARGE'
      ? t('staff.qrUploadTooLarge')
      : t('staff.qrUploadInvalid');
  }
  const parsed = parseApiFormError(err);
  return parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
}

function openAppointModal(): void {
  revokeUrl(appointQrPreviewUrl.value);
  appointQrPreviewUrl.value = '';
  appointForm.value = { accountEmail: '', displayName: '', phone: '', wechatQrKey: null };
  appointLookupResult.value = null;
  appointVerifiedEmail.value = '';
  appointModalError.value = '';
  appointFieldErrors.value = {};
  showAppointModal.value = true;
}

async function handleAppointQrUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  uploadingAppointQr.value = true;
  appointModalError.value = '';
  try {
    const key = await uploadOriginalImageAsset(file, 'monitor_wechat_qr', file.name);
    revokeUrl(appointQrPreviewUrl.value);
    appointQrPreviewUrl.value = URL.createObjectURL(file);
    appointForm.value.wechatQrKey = key;
  } catch (err) {
    appointModalError.value = resolveQrUploadErrorMessage(err);
  } finally {
    uploadingAppointQr.value = false;
    input.value = '';
  }
}

function clearAppointQr(): void {
  revokeUrl(appointQrPreviewUrl.value);
  appointQrPreviewUrl.value = '';
  appointForm.value.wechatQrKey = null;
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
  if (!appointForm.value.phone.trim()) {
    errors.phone = t('staff.validationPhoneRequired');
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
      phone: appointForm.value.phone.trim(),
      wechatQrKey: appointForm.value.wechatQrKey || null,
    });
    showAppointModal.value = false;
    revokeUrl(appointQrPreviewUrl.value);
    appointQrPreviewUrl.value = '';
    appointForm.value = { accountEmail: '', displayName: '', phone: '', wechatQrKey: null };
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

async function openEditModal(monitor: MonitorProfileDto): Promise<void> {
  editingMonitorId.value = monitor.id;
  editModalError.value = '';
  editFieldErrors.value = {};
  editForm.value = {
    displayName: monitor.displayName,
    phone: monitor.phone ?? '',
    wechatQrKey: monitor.wechatQrKey ?? null,
  };
  revokeUrl(editQrPreviewUrl.value);
  editQrPreviewUrl.value = '';
  showEditModal.value = true;
  if (!monitor.wechatQrKey) return;
  try {
    const res = await getPrivateReadUrl({
      key: monitor.wechatQrKey,
      resourceType: 'monitor_wechat_qr',
      resourceId: monitor.id,
    });
    editQrPreviewUrl.value = res.readUrl;
  } catch (err) {
    editModalError.value = err instanceof Error ? err.message : t('common.loadFailed');
  }
}

async function handleEditQrUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  uploadingEditQr.value = true;
  editModalError.value = '';
  try {
    const key = await uploadOriginalImageAsset(file, 'monitor_wechat_qr', file.name);
    revokeUrl(editQrPreviewUrl.value);
    editQrPreviewUrl.value = URL.createObjectURL(file);
    editForm.value.wechatQrKey = key;
  } catch (err) {
    editModalError.value = resolveQrUploadErrorMessage(err);
  } finally {
    uploadingEditQr.value = false;
    input.value = '';
  }
}

const showClearQrConfirmModal = ref(false);
const pendingClearQrMode = ref<'self' | 'edit' | null>(null);

function promptClearSelfQr(): void {
  pendingClearQrMode.value = 'self';
  showClearQrConfirmModal.value = true;
}

function clearEditQr(): void {
  pendingClearQrMode.value = 'edit';
  showClearQrConfirmModal.value = true;
}

function confirmClearQr(): void {
  const mode = pendingClearQrMode.value;
  showClearQrConfirmModal.value = false;
  pendingClearQrMode.value = null;
  if (mode === 'self') {
    void handleClearSelfQr();
  } else if (mode === 'edit') {
    revokeUrl(editQrPreviewUrl.value);
    editQrPreviewUrl.value = '';
    editForm.value.wechatQrKey = null;
  }
}

function closeEditModal(): void {
  showEditModal.value = false;
  revokeUrl(editQrPreviewUrl.value);
  editQrPreviewUrl.value = '';
  editingMonitorId.value = null;
}

async function submitEdit(): Promise<void> {
  if (!editingMonitorId.value) return;
  editModalError.value = '';
  const errors: Record<string, string> = {};
  if (!editForm.value.displayName.trim()) {
    errors.displayName = t('staff.validationDisplayNameRequired');
  }
  if (Object.keys(errors).length > 0) {
    editFieldErrors.value = errors;
    editModalError.value = Object.values(errors)[0];
    return;
  }

  saving.value = true;
  editFieldErrors.value = {};
  successMessage.value = '';
  try {
    await updateMonitorProfile(editingMonitorId.value, {
      displayName: editForm.value.displayName.trim(),
      phone: editForm.value.phone.trim() || null,
      wechatQrKey: editForm.value.wechatQrKey || null,
    });
    showEditModal.value = false;
    revokeUrl(editQrPreviewUrl.value);
    editQrPreviewUrl.value = '';
    editingMonitorId.value = null;
    successMessage.value = t('staff.monitorSaved');
    await loadMonitors();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      displayName: t('staff.displayName'),
      phone: t('staff.phoneLabel'),
      wechatQrKey: t('staff.wechatQrLabel'),
    });
    editFieldErrors.value = parsed.fieldErrors;
    editModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

function openHandoverModal(fromMonitorId: string): void {
  if (monitors.value.find((m) => m.id === fromMonitorId)?.isPlatformDirect === true) {
    return;
  }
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

function openResignConfirmModal(monitor: MonitorProfileDto): void {
  if (monitor.isPlatformDirect === true) {
    return;
  }
  resignTargetMonitor.value = monitor;
  showResignConfirmModal.value = true;
}

async function confirmResignMonitor(): Promise<void> {
  if (!resignTargetMonitor.value) return;
  saving.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    await resignMonitor(resignTargetMonitor.value.id);
    showResignConfirmModal.value = false;
    resignTargetMonitor.value = null;
    successMessage.value = t('common.success');
    await loadMonitors();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    saving.value = false;
  }
}

async function openQrPreviewModal(monitor: MonitorProfileDto): Promise<void> {
  if (!monitor.wechatQrKey) return;
  qrPreviewMonitor.value = monitor;
  qrPreviewSubtitle.value = monitor.displayName || '';
  qrPreviewUrl.value = '';
  qrPreviewError.value = '';
  showQrPreviewModal.value = true;
  qrPreviewLoading.value = true;
  try {
    const res = await getPrivateReadUrl({
      key: monitor.wechatQrKey,
      resourceType: 'monitor_wechat_qr',
      resourceId: monitor.id,
    });
    qrPreviewUrl.value = res.readUrl;
  } catch (err) {
    qrPreviewError.value = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    qrPreviewLoading.value = false;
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
    const key = await uploadOriginalImageAsset(file, 'monitor_wechat_qr', file.name);
    await updateMyMonitorQr(key);
    revokeUrl(selfQrPreviewUrl.value);
    selfQrPreviewUrl.value = URL.createObjectURL(file);
    selfQrKey.value = key;
    successMessage.value = t('staff.qrUploaded');
  } catch (err) {
    errorMessage.value = resolveQrUploadErrorMessage(err);
  } finally {
    uploadingQr.value = false;
    input.value = '';
  }
}

async function handleClearSelfQr(): Promise<void> {
  uploadingQr.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    await updateMyMonitorQr(null);
    revokeUrl(selfQrPreviewUrl.value);
    selfQrPreviewUrl.value = '';
    selfQrKey.value = null;
    successMessage.value = t('staff.qrCleared');
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    uploadingQr.value = false;
  }
}

onMounted(() => {
  void loadMonitors();
});

onBeforeUnmount(() => {
  revokeUrl(appointQrPreviewUrl.value);
  revokeUrl(editQrPreviewUrl.value);
  revokeUrl(selfQrPreviewUrl.value);
});
</script>

<template>
  <div class="min-h-screen bg-white">
    <div class="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h1 class="text-[18px] font-bold tracking-tight text-slate-900">
          {{ t('staff.monitorManagementTitle') }}
        </h1>
        <div v-if="!isMonitorSelf" class="flex flex-wrap items-center gap-2">
          <DreamButton
            v-if="authStore.isPermanentPrimary"
            variant="secondary"
            @click="router.push('/admin/price-tiers')"
          >
            {{ t('staff.priceTierDictAction') }}
          </DreamButton>
          <DreamButton variant="primary" @click="openAppointModal">
            {{ t('staff.appointMonitor') }}
          </DreamButton>
        </div>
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
      <DreamCard v-if="isMonitorSelf" variant="form-section" padding="p-5" class="space-y-3">
        <div class="flex items-center justify-between gap-2">
          <label class="block text-[14px] font-bold text-slate-800">
            {{ t('staff.uploadWechatQr') }}
          </label>
          <span
            :class="selfQrKey || selfQrPreviewUrl ? 'text-emerald-700' : 'text-slate-500'"
            class="text-[12px] font-semibold"
          >
            {{ selfQrKey || selfQrPreviewUrl ? t('staff.wechatQrUploaded') : t('staff.wechatQrNotUploaded') }}
          </span>
        </div>
        <p class="text-[12px] font-medium text-slate-500">
          {{ t('staff.wechatQrUploadHint') }}
        </p>
        <div class="flex items-center gap-3">
          <div class="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50 p-1">
            <button
              v-if="selfQrPreviewUrl"
              type="button"
              class="h-full w-full cursor-pointer"
              :title="t('common.clickToZoom')"
              :aria-label="t('common.clickToZoom')"
              @click="openLocalQrPreview(selfQrPreviewUrl, t('staff.wechatQrLabel'))"
            >
              <img
                :src="selfQrPreviewUrl"
                :alt="t('staff.wechatQrLabel')"
                class="h-full w-full object-contain"
              />
            </button>
            <t-icon v-else name="qrcode" size="28px" class="text-slate-300" />
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <label
              class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/80 px-3 text-[12px] font-bold text-indigo-700 transition hover:bg-indigo-100/70"
            >
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                :disabled="uploadingQr"
                class="hidden"
                @change="handleQrUpload"
              />
              {{ selfQrKey || selfQrPreviewUrl ? t('staff.wechatQrReplace') : t('staff.uploadWechatQr') }}
            </label>
            <DreamButton
              v-if="selfQrKey || selfQrPreviewUrl"
              variant="compact-pill"
              tone="neutral"
              :disabled="uploadingQr"
              @click="promptClearSelfQr"
            >
              {{ t('staff.wechatQrClear') }}
            </DreamButton>
          </div>
        </div>
      </DreamCard>

      <div v-if="loading" class="py-8 text-center text-sm text-slate-500">
        {{ t('common.loading') }}
      </div>

      <!-- Search & Filter Pills -->
      <div v-if="!loading && !isMonitorSelf" class="space-y-2.5">
        <DreamFormInput
          v-model="searchQuery"
          type="search"
          clearable
          :placeholder="t('staff.monitorSearchPlaceholder')"
        >
          <template #prefix>
            <t-icon name="search" size="18px" class="text-slate-500" />
          </template>
        </DreamFormInput>

        <DreamFilterPills v-model="statusFilter" :options="statusFilterOptions" />
      </div>

      <!-- Admin Monitor List -->
      <div
        v-if="!loading && !isMonitorSelf"
        class="space-y-2 md:grid md:grid-cols-2 md:gap-2 md:space-y-0"
      >
        <DreamCard
          v-for="monitor in filteredMonitors"
          :key="monitor.id"
          :variant="monitorCardVariant(monitor.status)"
          padding="p-4"
          class="space-y-3"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <span
                :class="
                  monitor.status === 'RESIGNED'
                    ? 'bg-slate-200 text-slate-500'
                    : 'bg-slate-900 text-amber-300'
                "
                class="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[16px] font-bold"
              >
                {{ (monitor.displayName || '?').charAt(0).toUpperCase() }}
              </span>
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  <h3 class="truncate text-[16px] font-bold text-slate-900">
                    {{ monitor.displayName }}
                  </h3>
                  <span
                    v-if="monitor.isPlatformDirect === true"
                    class="shrink-0 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[12px] font-bold text-indigo-700"
                    :title="t('staff.platformDirectProtected')"
                  >
                    {{ t('staff.platformDirect') }}
                  </span>
                  <span
                    :class="statusBadgeClass(monitor.status)"
                    class="shrink-0 rounded-full border px-2 py-0.5 text-[12px] font-bold"
                  >
                    {{ statusLabel(monitor.status) }}
                  </span>
                </div>
                <DreamRevealableEmail
                  class="mt-0.5 text-[12px] font-medium text-slate-500"
                  :masked="monitor.emailMasked"
                  :plaintext="authStore.isPermanentPrimary && !isMonitorSelf ? monitor.emailPlaintext : null"
                />
                <p v-if="monitor.phone" class="truncate font-mono text-[12px] font-medium text-slate-500">
                  {{ monitor.phone }}
                </p>
                <div class="mt-1 flex items-center gap-1.5">
                  <button
                    v-if="monitor.wechatQrKey"
                    type="button"
                    class="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[12px] font-semibold text-emerald-700 transition hover:bg-emerald-100/70"
                    @click="openQrPreviewModal(monitor)"
                  >
                    <t-icon name="qrcode" size="12px" class="shrink-0" />
                    {{ t('staff.wechatQrLabel') }} · {{ t('staff.wechatQrPreview') }}
                  </button>
                  <span
                    v-else
                    class="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[12px] font-medium text-slate-500"
                  >
                    <t-icon name="qrcode" size="12px" class="shrink-0" />
                    {{ t('staff.wechatQrNotUploaded') }}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-end gap-1.5 border-t border-slate-200/70 pt-2.5">
            <DreamButton
              v-if="!isMonitorSelf && monitor.status !== 'RESIGNED'"
              variant="compact-pill"
              tone="neutral"
              @click="openEditModal(monitor)"
            >
              {{ t('staff.editMonitor') }}
            </DreamButton>
            <DreamButton
              v-if="monitor.status === 'ACTIVE' && monitor.isPlatformDirect !== true"
              variant="compact-pill"
              tone="amber"
              @click="openHandoverModal(monitor.id)"
            >
              {{ t('staff.handoverAction') }}
            </DreamButton>
            <DreamButton
              v-if="monitor.status !== 'RESIGNED' && monitor.isPlatformDirect !== true"
              variant="compact-pill"
              tone="rose"
              :disabled="saving"
              @click="openResignConfirmModal(monitor)"
            >
              {{ t('staff.resignMonitor') }}
            </DreamButton>
          </div>
        </DreamCard>

        <div
          v-if="filteredMonitors.length === 0"
          class="col-span-full rounded-2xl border border-dashed border-slate-200 py-12 text-center text-sm text-slate-500"
        >
          {{ t('staff.emptyMonitors') }}
        </div>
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
          <p v-if="isAppointEmailStale" class="px-0.5 text-[12px] font-medium text-amber-700">
            {{ t('staff.lookupReverifyHint') }}
          </p>
          <div
            v-else-if="appointLookupResult"
            :class="
              isAppointLookupReady
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            "
            class="mt-2 space-y-1 rounded-xl border px-3 py-2 text-[12px]"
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
                class="rounded-full px-2.5 py-0.5 text-[12px] font-bold"
              >
                {{ t(`staff.lookupEligibilityBadge.${appointLookupResult.eligibility}`) }}
              </span>
            </div>
            <p v-if="appointLookupResult.displayName" class="text-[12px] opacity-90">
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
          required
          :label="t('staff.phoneLabel')"
          :placeholder="t('staff.phonePlaceholder')"
          :error="appointFieldErrors.phone"
        />

        <!-- Optional WeChat QR Upload -->
        <div class="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[12px] font-bold text-slate-700">
              {{ t('staff.wechatQrLabel') }}
              <span class="font-medium text-slate-500">({{ t('staff.wechatQrOptional') }})</span>
            </span>
            <span
              :class="appointForm.wechatQrKey ? 'text-emerald-700' : 'text-slate-500'"
              class="text-[12px] font-medium"
            >
              {{ appointForm.wechatQrKey ? t('staff.wechatQrUploaded') : t('staff.wechatQrNotUploaded') }}
            </span>
          </div>
          <div class="flex items-center gap-3">
            <div class="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50 p-1">
              <button
                v-if="appointQrPreviewUrl"
                type="button"
                class="h-full w-full cursor-pointer"
                :title="t('common.clickToZoom')"
                :aria-label="t('common.clickToZoom')"
                @click="openLocalQrPreview(appointQrPreviewUrl, appointForm.displayName || t('staff.wechatQrLabel'))"
              >
                <img
                  :src="appointQrPreviewUrl"
                  :alt="t('staff.wechatQrLabel')"
                  class="h-full w-full object-contain"
                />
              </button>
              <t-icon v-else name="qrcode" size="24px" class="text-slate-300" />
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <label
                class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/80 px-3 text-[12px] font-bold text-indigo-700 transition hover:bg-indigo-100/70"
              >
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  :disabled="uploadingAppointQr"
                  class="hidden"
                  @change="handleAppointQrUpload"
                />
                {{ appointForm.wechatQrKey ? t('staff.wechatQrReplace') : t('staff.clickToUploadQr') }}
              </label>
              <DreamButton
                v-if="appointForm.wechatQrKey"
                variant="compact-pill"
                tone="neutral"
                @click="clearAppointQr"
              >
                {{ t('staff.wechatQrClear') }}
              </DreamButton>
            </div>
          </div>
        </div>
      </div>

      <template #footer>
        <div class="flex justify-end gap-2.5">
          <DreamButton variant="secondary" @click="showAppointModal = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            :disabled="saving || uploadingAppointQr"
            :loading="saving"
            @click="submitAppoint"
          >
            {{ saving ? t('common.saving') : t('common.confirm') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Edit Monitor Bottom Sheet -->
    <DreamBottomSheet
      v-model:visible="showEditModal"
      body-tone="muted"
      :title="t('staff.editMonitorTitle')"
      :subtitle="t('staff.editMonitorSubtitle')"
      :error-message="editModalError"
    >
      <div class="space-y-3.5">
        <DreamFormInput
          v-model="editForm.displayName"
          required
          :maxlength="64"
          :label="t('staff.displayName')"
          :placeholder="t('staff.monitorDisplayNamePlaceholder')"
          :error="editFieldErrors.displayName"
        />

        <DreamFormInput
          v-model="editForm.phone"
          type="tel"
          :maxlength="32"
          :label="t('staff.phoneLabel')"
          :placeholder="t('staff.phonePlaceholder')"
          :error="editFieldErrors.phone"
        />

        <div class="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[12px] font-bold text-slate-700">
              {{ t('staff.wechatQrLabel') }}
              <span class="font-medium text-slate-500">({{ t('staff.wechatQrOptional') }})</span>
            </span>
            <span
              :class="editForm.wechatQrKey ? 'text-emerald-700' : 'text-slate-500'"
              class="text-[12px] font-medium"
            >
              {{ editForm.wechatQrKey ? t('staff.wechatQrUploaded') : t('staff.wechatQrNotUploaded') }}
            </span>
          </div>
          <div class="flex items-center gap-3">
            <div class="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50 p-1">
              <button
                v-if="editQrPreviewUrl"
                type="button"
                class="h-full w-full cursor-pointer"
                :title="t('common.clickToZoom')"
                :aria-label="t('common.clickToZoom')"
                @click="openLocalQrPreview(editQrPreviewUrl, editForm.displayName || t('staff.wechatQrLabel'))"
              >
                <img
                  :src="editQrPreviewUrl"
                  :alt="t('staff.wechatQrLabel')"
                  class="h-full w-full object-contain"
                />
              </button>
              <t-icon v-else name="qrcode" size="24px" class="text-slate-300" />
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <label
                class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/80 px-3 text-[12px] font-bold text-indigo-700 transition hover:bg-indigo-100/70"
              >
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  :disabled="uploadingEditQr"
                  class="hidden"
                  @change="handleEditQrUpload"
                />
                {{ editForm.wechatQrKey ? t('staff.wechatQrReplace') : t('staff.clickToUploadQr') }}
              </label>
              <DreamButton
                v-if="editForm.wechatQrKey"
                variant="compact-pill"
                tone="neutral"
                :disabled="uploadingEditQr"
                @click="clearEditQr"
              >
                {{ t('staff.wechatQrClear') }}
              </DreamButton>
            </div>
          </div>
        </div>
      </div>

      <template #footer>
        <div class="flex justify-end gap-2.5">
          <DreamButton variant="secondary" @click="closeEditModal">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            :disabled="saving || uploadingEditQr"
            :loading="saving"
            @click="submitEdit"
          >
            {{ saving ? t('common.saving') : t('common.save') }}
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

    <!-- Resign Confirmation Modal -->
    <DreamModal
      v-model:visible="showResignConfirmModal"
      :title="t('staff.resignMonitorConfirmTitle')"
    >
      <p class="text-[14px] leading-relaxed text-slate-700">
        {{ t('staff.resignMonitorConfirmDesc', { name: resignTargetMonitor?.displayName || '' }) }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" @click="showResignConfirmModal = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          :disabled="saving"
          :loading="saving"
          @click="confirmResignMonitor"
        >
          {{ saving ? t('common.saving') : t('common.confirm') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Clear WeChat QR Confirmation Modal -->
    <DreamModal
      v-model:visible="showClearQrConfirmModal"
      :title="t('profileMenu.confirmClearQrTitle')"
      :subtitle="t('profileMenu.confirmClearQrDesc')"
    >
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <DreamButton variant="secondary" @click="showClearQrConfirmModal = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton variant="danger" :loading="uploadingQr" @click="confirmClearQr">
            {{ t('profileMenu.confirmClearQrBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- QR Preview Lightbox -->
    <DreamImagePreviewModal
      v-model:visible="showQrPreviewModal"
      :src="qrPreviewUrl"
      :title="t('staff.wechatQrPreviewTitle')"
      :subtitle="qrPreviewSubtitle || qrPreviewMonitor?.displayName || ''"
      :alt="t('staff.wechatQrLabel')"
      :loading="qrPreviewLoading"
      :error-message="qrPreviewError"
    />
  </div>
</template>
