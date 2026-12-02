<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="max-w-2xl mx-auto px-4 pt-4 pb-12 space-y-4">
    <!-- Top Summary Card (No duplicate subpage back bar) -->
    <DreamCard variant="neutral" padding="p-4 space-y-3">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-indigo-600">
            <t-icon name="usergroup" size="18px" />
          </span>
          <div class="min-w-0">
            <p class="text-[14px] font-bold text-slate-900 truncate">
              {{ t('adminGovernance.pageTitle') }}
            </p>
            <p class="text-[12px] font-medium text-slate-600 truncate">
              {{ t('adminGovernance.totalSummary', { total: items.length, active: activeCount }) }}
            </p>
          </div>
        </div>
        <DreamButton
          v-if="canManage"
          variant="primary"
          @click="openGrantDialog"
          class="shrink-0"
        >
          <t-icon name="add" size="16px" />
          <span>{{ t('adminGovernance.addAdmin') }}</span>
        </DreamButton>
        <span
          v-else-if="!loading"
          class="shrink-0 rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-[12px] font-bold text-amber-900"
        >
          {{ t('adminGovernance.readonlyShort') }}
        </span>
      </div>
    </DreamCard>

    <!-- Read-only Banner for Ordinary Admins -->
    <DreamCard v-if="!loading && !canManage" variant="amber" padding="px-4 py-3">
      <p class="text-[12px] font-medium text-amber-900 leading-relaxed">
        {{ t('adminGovernance.readonlyBanner') }}
      </p>
    </DreamCard>

    <!-- Client-Side Search & Filter Bar -->
    <DreamCard variant="neutral" padding="p-3.5 space-y-3">
      <DreamFormInput
        v-model.trim="searchKeyword"
        type="text"
        clearable
        :placeholder="t('adminGovernance.searchPlaceholder')"
      >
        <template #prefix>
          <t-icon name="search" size="16px" class="text-slate-500" />
        </template>
      </DreamFormInput>
      <DreamFilterPills
        :model-value="statusFilter"
        :options="statusFilterOptions"
        @update:model-value="handleFilterChange"
      />
    </DreamCard>

    <!-- Admin Roster List (Zero Audit Log UI) -->
    <div v-if="loading" class="py-10 text-center text-[12px] font-medium text-slate-600">
      {{ t('common.loading') }}
    </div>

    <DreamCard v-else-if="filteredItems.length === 0" variant="neutral" padding="py-10 px-4 text-center">
      <p class="text-[12px] font-medium text-slate-600">
        {{ t('adminGovernance.emptyList') }}
      </p>
    </DreamCard>

    <div v-else class="space-y-3">
      <DreamCard
        v-for="item in filteredItems"
        :key="item.id"
        :variant="item.status === 'REVOKED' ? 'archived' : 'neutral'"
        padding="p-4 space-y-3"
      >
        <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div class="space-y-1.5 min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[16px] font-bold text-slate-900 truncate">
                {{ item.displayName || t('auth.profile.defaultUser') }}
              </span>
              <span
                v-if="item.isPermanentPrimary"
                class="inline-flex items-center gap-1 text-[12px] font-bold px-2.5 py-0.5 rounded-full bg-violet-100 text-violet-800 border border-violet-200"
              >
                <span>{{ t('adminGovernance.permanentBadge') }}</span>
                <button
                  type="button"
                  :aria-label="t('adminGovernance.emergencyInfoTitle')"
                  @click="showEmergencyInfo = !showEmergencyInfo"
                  class="w-5 h-5 rounded-full bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold text-[12px] inline-flex items-center justify-center"
                >
                  i
                </button>
              </span>
              <span
                v-else-if="item.status === 'ACTIVE'"
                class="text-[12px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200"
              >
                {{ t('adminGovernance.activeBadge') }}
              </span>
              <span
                v-else
                class="text-[12px] font-bold px-2 py-0.5 rounded-full bg-white text-slate-600 border border-slate-300"
              >
                {{ t('adminGovernance.revokedBadge') }}
              </span>
            </div>

            <p class="text-[12px] font-mono font-medium text-slate-600">{{ item.emailMasked }}</p>

            <!-- Co-Role Badges -->
            <div v-if="item.coRoles.length > 0" class="flex flex-wrap gap-1.5 pt-0.5">
              <span
                v-for="role in item.coRoles"
                :key="role"
                class="text-[12px] font-medium px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-700"
              >
                {{ t(`adminGovernance.roleLabel.${role}`) }}
              </span>
            </div>
          </div>

          <!-- Action Buttons: Only Permanent Master Admin sees write buttons on non-primary admins -->
          <div v-if="canManage && !item.isPermanentPrimary" class="flex items-center gap-2 shrink-0">
            <template v-if="item.status === 'ACTIVE'">
              <DreamButton variant="compact-pill" tone="neutral" @click="openRenameDialog(item)">
                {{ t('adminGovernance.editName') }}
              </DreamButton>
              <DreamButton variant="compact-pill" tone="rose" @click="openRevokeDialog(item)">
                {{ t('adminGovernance.revokeAdmin') }}
              </DreamButton>
            </template>
            <DreamButton
              v-else-if="item.status === 'REVOKED'"
              variant="compact-pill"
              tone="indigo"
              @click="openRegrantDialog(item)"
            >
              {{ t('adminGovernance.regrantAdmin') }}
            </DreamButton>
          </div>
        </div>

        <!-- Collapsible Emergency Recovery Info Popover (Natural Language) -->
        <div
          v-if="item.isPermanentPrimary && showEmergencyInfo"
          class="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-[12px] text-amber-950 space-y-1.5 leading-relaxed"
        >
          <p class="font-bold">{{ t('adminGovernance.emergencyInfoTitle') }}</p>
          <p>{{ t('adminGovernance.emergencyInfoBody') }}</p>
        </div>

        <div
          v-if="item.grantedByName || item.revokedByName"
          class="text-[12px] font-medium text-slate-600 flex flex-wrap gap-x-4 gap-y-1 pt-2 border-t border-slate-200/80"
        >
          <span v-if="item.grantedByName">
            {{ t('adminGovernance.grantedBy', { name: item.grantedByName }) }}
          </span>
          <span v-if="item.revokedByName">
            {{ t('adminGovernance.revokedBy', { name: item.revokedByName }) }}
          </span>
        </div>
      </DreamCard>
    </div>

    <!-- Grant Ordinary Admin Sheet -->
    <DreamBottomSheet
      v-model:visible="grantDialog.visible"
      :title="t('adminGovernance.addAdmin')"
      :error-message="grantDialog.errorMessage"
    >
      <div class="space-y-4">
        <div class="space-y-2">
          <label class="block px-0.5 text-[12px] font-bold text-slate-600">
            {{ t('adminGovernance.lookupEmailLabel') }}
          </label>
          <div class="flex items-start gap-2">
            <div class="min-w-0 flex-1">
              <DreamFormInput
                v-model.trim="grantDialog.email"
                type="text"
                inputmode="email"
                :placeholder="t('adminGovernance.lookupEmailPlaceholder')"
              />
            </div>
            <DreamButton
              variant="secondary"
              :loading="grantDialog.lookingUp"
              @click="handleLookup"
              class="shrink-0"
            >
              {{ t('adminGovernance.lookupBtn') }}
            </DreamButton>
          </div>
        </div>

        <div
          v-if="grantDialog.lookup"
          class="rounded-xl p-3 text-[12px] space-y-1 border"
          :class="
            grantDialog.lookup.isEligibleToGrant
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          "
        >
          <p class="font-bold">{{ grantDialog.lookup.emailMasked }}</p>
          <p class="font-medium">
            {{
              grantDialog.lookup.currentAdminStatus === 'ACTIVE'
                ? t('adminGovernance.lookupAlreadyActive')
                : grantDialog.lookup.isEligibleToGrant
                  ? t('adminGovernance.lookupEligible')
                  : t('adminGovernance.lookupNotActive')
            }}
          </p>
        </div>

        <template v-if="grantDialog.lookup?.isEligibleToGrant">
          <DreamFormInput
            v-model.trim="grantDialog.displayName"
            type="text"
            :maxlength="50"
            :label="t('adminGovernance.displayNameLabel')"
            :placeholder="t('adminGovernance.displayNamePlaceholder')"
          />
          <DreamFormInput
            v-model.trim="grantDialog.confirmText"
            type="text"
            :label="t('adminGovernance.grantConfirmLabel')"
          />
        </template>
      </div>

      <template v-if="grantDialog.lookup?.isEligibleToGrant" #footer>
        <DreamButton
          variant="primary"
          block
          :loading="grantDialog.submitting"
          @click="submitGrant"
        >
          {{ t('adminGovernance.grantSubmit') }}
        </DreamButton>
      </template>
    </DreamBottomSheet>

    <!-- Rename Admin Sheet -->
    <DreamBottomSheet
      v-model:visible="renameDialog.visible"
      :title="t('adminGovernance.renameTitle')"
      :error-message="renameDialog.errorMessage"
    >
      <DreamFormInput
        v-model.trim="renameDialog.displayName"
        type="text"
        :maxlength="50"
        :label="t('adminGovernance.displayNameLabel')"
        :placeholder="t('adminGovernance.displayNamePlaceholder')"
      />
      <template #footer>
        <DreamButton
          variant="primary"
          block
          :loading="renameDialog.submitting"
          @click="submitRename"
        >
          {{ t('auth.profile.confirmSave') }}
        </DreamButton>
      </template>
    </DreamBottomSheet>

    <!-- Revoke Admin Sheet -->
    <DreamBottomSheet
      v-model:visible="revokeDialog.visible"
      :title="t('adminGovernance.revokeTitle')"
      :error-message="revokeDialog.errorMessage"
    >
      <div class="space-y-4">
        <p class="text-[12px] font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-xl p-3 leading-relaxed">
          {{ t('adminGovernance.revokeNotice', { name: revokeDialog.target?.displayName || '' }) }}
        </p>
        <DreamFormInput
          v-model.trim="revokeDialog.confirmText"
          type="text"
          :label="t('adminGovernance.revokeConfirmLabel', { name: revokeDialog.target?.displayName || '' })"
        />
      </div>
      <template #footer>
        <DreamButton
          variant="danger"
          block
          :loading="revokeDialog.submitting"
          :disabled="!revokeDialog.confirmText.trim()"
          @click="submitRevoke"
        >
          {{ t('adminGovernance.revokeSubmit') }}
        </DreamButton>
      </template>
    </DreamBottomSheet>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon, Toast } from 'tdesign-mobile-vue';
import {
  grantAdmin,
  listAdmins,
  lookupAdminCandidate,
  revokeAdmin,
  updateAdminDisplayName,
  type AdminAccountItem,
  type AdminLookupResult,
} from '../../api/auth';
import { resolveApiErrorMessage } from '../../utils/apiError';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamFilterPills,
  DreamFormInput,
  type DreamFilterOption,
} from '../../components/ui';

type StatusFilter = 'ALL' | 'ACTIVE' | 'REVOKED';

const { t } = useI18n();

const loading = ref(true);
const canManage = ref(false);
const items = ref<AdminAccountItem[]>([]);
const searchKeyword = ref('');
const statusFilter = ref<StatusFilter>('ALL');
const showEmergencyInfo = ref(false);

const activeCount = computed(() => items.value.filter((item) => item.status === 'ACTIVE').length);

const statusFilterOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('adminGovernance.filterAll') },
  { value: 'ACTIVE', label: t('adminGovernance.filterActive') },
  { value: 'REVOKED', label: t('adminGovernance.filterRevoked') },
]);

function handleFilterChange(value: string) {
  if (value === 'ALL' || value === 'ACTIVE' || value === 'REVOKED') {
    statusFilter.value = value;
  }
}

const grantDialog = reactive<{
  visible: boolean;
  email: string;
  lookingUp: boolean;
  lookup: AdminLookupResult | null;
  displayName: string;
  confirmText: string;
  submitting: boolean;
  errorMessage: string;
}>({
  visible: false,
  email: '',
  lookingUp: false,
  lookup: null,
  displayName: '',
  confirmText: '',
  submitting: false,
  errorMessage: '',
});

const renameDialog = reactive<{
  visible: boolean;
  target: AdminAccountItem | null;
  displayName: string;
  submitting: boolean;
  errorMessage: string;
}>({
  visible: false,
  target: null,
  displayName: '',
  submitting: false,
  errorMessage: '',
});

const revokeDialog = reactive<{
  visible: boolean;
  target: AdminAccountItem | null;
  confirmText: string;
  submitting: boolean;
  errorMessage: string;
}>({
  visible: false,
  target: null,
  confirmText: '',
  submitting: false,
  errorMessage: '',
});

const filteredItems = computed(() => {
  const kw = searchKeyword.value.trim().toLowerCase();
  return items.value.filter((item) => {
    if (statusFilter.value !== 'ALL' && item.status !== statusFilter.value) {
      return false;
    }
    if (!kw) return true;
    return (
      item.displayName.toLowerCase().includes(kw) ||
      item.emailMasked.toLowerCase().includes(kw)
    );
  });
});

async function loadRoster() {
  loading.value = true;
  try {
    const res = await listAdmins();
    canManage.value = Boolean(res.data?.canManage);
    items.value = res.data?.items ?? [];
  } catch (error: unknown) {
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    Toast({ message: resolveApiErrorMessage(errData, undefined, t('common.failed')), theme: 'error' });
  } finally {
    loading.value = false;
  }
}

function openGrantDialog() {
  grantDialog.email = '';
  grantDialog.lookup = null;
  grantDialog.displayName = '';
  grantDialog.confirmText = '';
  grantDialog.errorMessage = '';
  grantDialog.visible = true;
}

function openRegrantDialog(item: AdminAccountItem) {
  grantDialog.email = '';
  grantDialog.lookup = null;
  grantDialog.displayName = item.displayName || '';
  grantDialog.confirmText = '';
  grantDialog.errorMessage = '';
  grantDialog.visible = true;
}

async function handleLookup() {
  const email = grantDialog.email.trim();
  if (!email || grantDialog.lookingUp) return;
  grantDialog.email = email;
  grantDialog.errorMessage = '';
  grantDialog.lookingUp = true;
  try {
    const res = await lookupAdminCandidate(email);
    grantDialog.lookup = res.data ?? null;
    if (res.data?.currentDisplayName) {
      grantDialog.displayName = res.data.currentDisplayName;
    }
  } catch (error: unknown) {
    grantDialog.lookup = null;
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    grantDialog.errorMessage = resolveApiErrorMessage(errData, undefined, t('common.failed'));
  } finally {
    grantDialog.lookingUp = false;
  }
}

async function submitGrant() {
  if (grantDialog.submitting) return;
  const email = grantDialog.email.trim();
  const displayName = grantDialog.displayName.trim();
  const confirmText = grantDialog.confirmText.trim();
  grantDialog.email = email;
  grantDialog.displayName = displayName;
  grantDialog.confirmText = confirmText;
  grantDialog.errorMessage = '';
  grantDialog.submitting = true;
  try {
    await grantAdmin({
      email,
      displayName,
      confirmText,
    });
    Toast({ message: t('adminGovernance.grantSuccess'), theme: 'success' });
    grantDialog.visible = false;
    await loadRoster();
  } catch (error: unknown) {
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    grantDialog.errorMessage = resolveApiErrorMessage(errData, undefined, t('common.failed'));
  } finally {
    grantDialog.submitting = false;
  }
}

function openRenameDialog(item: AdminAccountItem) {
  renameDialog.target = item;
  renameDialog.displayName = item.displayName;
  renameDialog.errorMessage = '';
  renameDialog.visible = true;
}

async function submitRename() {
  if (!renameDialog.target || renameDialog.submitting) return;
  const displayName = renameDialog.displayName.trim();
  renameDialog.displayName = displayName;
  renameDialog.errorMessage = '';
  renameDialog.submitting = true;
  try {
    await updateAdminDisplayName(renameDialog.target.id, displayName);
    Toast({ message: t('adminGovernance.renameSuccess'), theme: 'success' });
    renameDialog.visible = false;
    await loadRoster();
  } catch (error: unknown) {
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    renameDialog.errorMessage = resolveApiErrorMessage(errData, undefined, t('common.failed'));
  } finally {
    renameDialog.submitting = false;
  }
}

function openRevokeDialog(item: AdminAccountItem) {
  revokeDialog.target = item;
  revokeDialog.confirmText = '';
  revokeDialog.errorMessage = '';
  revokeDialog.visible = true;
}

async function submitRevoke() {
  if (!revokeDialog.target || revokeDialog.submitting) return;
  const confirmText = revokeDialog.confirmText.trim();
  revokeDialog.confirmText = confirmText;
  revokeDialog.errorMessage = '';
  revokeDialog.submitting = true;
  try {
    await revokeAdmin(revokeDialog.target.id, confirmText);
    Toast({ message: t('adminGovernance.revokeSuccess'), theme: 'success' });
    revokeDialog.visible = false;
    await loadRoster();
  } catch (error: unknown) {
    const errData = (error as { response?: { data?: unknown } })?.response?.data;
    revokeDialog.errorMessage = resolveApiErrorMessage(errData, undefined, t('common.failed'));
  } finally {
    revokeDialog.submitting = false;
  }
}

onMounted(() => {
  void loadRoster();
});
</script>
