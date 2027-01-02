<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon, Toast } from 'tdesign-mobile-vue';
import {
  DreamButton,
  DreamCard,
  DreamFilterPills,
  DreamFormInput,
  DreamModal,
  type DreamCardVariant,
  type DreamFilterOption,
} from '../../components/ui';
import {
  createStaffInvite,
  listStaffInvites,
  revokeStaffInvite,
  updateStaffInviteNote,
  type CreateInviteLinkResultDto,
  type InviteLinkListItemDto,
  type InviteListStatusFilter,
  type InviteTargetRoleHint,
} from '../../api/invites';
import { useAuthStore } from '../../stores/auth';
import { usePageHeaderStore } from '../../stores/pageHeader';
import { parseApiFormError } from '../../utils/apiError';

const PAGE_SIZE = 20;

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const pageHeaderStore = usePageHeaderStore();

const rolePrefix = computed<'admin' | 'monitor'>(() =>
  route.path.startsWith('/monitor/') ? 'monitor' : 'admin'
);
const isAdmin = computed(() => rolePrefix.value === 'admin');
const isMonitorFrozen = computed(
  () =>
    !isAdmin.value && authStore.dreamContext?.monitorProfile?.status === 'HANDOVER_FROZEN'
);

const statusFilter = ref<InviteListStatusFilter>('UNUSED');
const searchKeyword = ref('');
const debouncedKeyword = ref('');
const page = ref(1);
const total = ref(0);
const items = ref<InviteLinkListItemDto[]>([]);
const loading = ref(false);
const errorMessage = ref('');

let searchTimer: ReturnType<typeof setTimeout> | null = null;
let requestSeq = 0;

// Create modal
const createModalVisible = ref(false);
const createSubmitting = ref(false);
const createModalError = ref('');
const createFieldErrors = ref<Record<string, string>>({});
const createForm = ref<{
  targetRoleHint: InviteTargetRoleHint;
  internalNote: string;
}>({
  targetRoleHint: 'parent',
  internalNote: '',
});
const createdInvite = ref<CreateInviteLinkResultDto | null>(null);

// Edit note modal
const editNoteVisible = ref(false);
const editNoteSubmitting = ref(false);
const editNoteError = ref('');
const editNoteFieldErrors = ref<Record<string, string>>({});
const editingInvite = ref<InviteLinkListItemDto | null>(null);
const editNoteValue = ref('');

// Revoke confirm modal
const revokeVisible = ref(false);
const revokeSubmitting = ref(false);
const revokeError = ref('');
const revokingInvite = ref<InviteLinkListItemDto | null>(null);

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / PAGE_SIZE)));

const statusOptions = computed<DreamFilterOption[]>(() => [
  { value: 'UNUSED', label: t('invites.tabUnused') },
  { value: 'USED', label: t('invites.tabUsed') },
  { value: 'ALL', label: t('invites.tabAll') },
]);

function syncPageHeader(): void {
  pageHeaderStore.setOverride({
    title: t('invites.pageTitle'),
    showBack: true,
    activeTab: 'workbench',
    onBack: () => {
      void router.push(`/${rolePrefix.value}/ops-todos`);
    },
  });
}

function resolveFullInviteUrl(item: { inviteUrl: string; inviteToken: string }): string {
  const raw = (item.inviteUrl || '').trim();
  if (/^https?:\/\//i.test(raw)) return raw;
  const path = raw || `/register?inv=${encodeURIComponent(item.inviteToken)}`;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}${path.startsWith('/') ? path : `/${path}`}`;
  }
  return path;
}

function buildInviteGuideMessage(item: {
  targetRoleHint: InviteTargetRoleHint;
  inviteUrl: string;
  inviteToken: string;
}): string {
  const url = resolveFullInviteUrl(item);
  // Strictly exclude internalNote from any user-facing share message
  return item.targetRoleHint === 'teacher'
    ? t('invites.teacherInviteGuide', { url })
    : t('invites.parentInviteGuide', { url });
}

async function copyText(text: string): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else if (typeof document !== 'undefined') {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', 'true');
      textarea.className = 'sr-only';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    Toast({ message: t('invites.copiedSuccess'), theme: 'success' });
  } catch {
    Toast({ message: t('invites.copyFailed'), theme: 'error' });
  }
}

function cardVariant(status: string): DreamCardVariant {
  if (status === 'REVOKED') return 'archived';
  return 'neutral';
}

function statusBadgeClass(status: string): string {
  if (status === 'UNUSED') return 'border-indigo-200 bg-indigo-50 text-indigo-700';
  if (status === 'USED') return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  return 'border-slate-200 bg-slate-100 text-slate-600';
}

function statusLabel(status: string): string {
  if (status === 'UNUSED') return t('invites.statusUnused');
  if (status === 'USED') return t('invites.statusUsed');
  return t('invites.statusRevoked');
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function fetchList(): Promise<void> {
  const seq = ++requestSeq;
  loading.value = true;
  errorMessage.value = '';
  try {
    const res = await listStaffInvites({
      page: page.value,
      pageSize: PAGE_SIZE,
      status: statusFilter.value,
      q: debouncedKeyword.value || undefined,
    });
    if (seq !== requestSeq) return;
    items.value = res.items;
    total.value = res.total;
  } catch (err) {
    if (seq !== requestSeq) return;
    const parsed = parseApiFormError(err);
    errorMessage.value = parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  } finally {
    if (seq === requestSeq) {
      loading.value = false;
    }
  }
}

function handleStatusChange(val: string): void {
  if (val !== 'UNUSED' && val !== 'USED' && val !== 'ALL') return;
  statusFilter.value = val;
  page.value = 1;
  void fetchList();
}

function goPage(nextPage: number): void {
  if (nextPage < 1 || nextPage > totalPages.value || nextPage === page.value) return;
  page.value = nextPage;
  void fetchList();
}

function openCreateModal(presetRole?: InviteTargetRoleHint): void {
  if (isMonitorFrozen.value) return;
  createdInvite.value = null;
  createModalError.value = '';
  createFieldErrors.value = {};
  createForm.value = {
    targetRoleHint: presetRole === 'teacher' ? 'teacher' : 'parent',
    internalNote: '',
  };
  createModalVisible.value = true;
}

function resetCreateModalForAnother(): void {
  const prevRole = createdInvite.value?.targetRoleHint ?? 'parent';
  createdInvite.value = null;
  createModalError.value = '';
  createFieldErrors.value = {};
  createForm.value = {
    targetRoleHint: prevRole,
    internalNote: '',
  };
}

async function submitCreate(): Promise<void> {
  createModalError.value = '';
  createFieldErrors.value = {};
  const note = createForm.value.internalNote.trim();
  if (!note) {
    createFieldErrors.value = { internalNote: t('invites.noteRequired') };
    return;
  }
  if (Array.from(note).length > 50) {
    createFieldErrors.value = { internalNote: t('invites.noteTooLong') };
    return;
  }

  createSubmitting.value = true;
  try {
    const result = await createStaffInvite({
      targetRoleHint: createForm.value.targetRoleHint,
      internalNote: note,
    });
    createdInvite.value = result;
    page.value = 1;
    await fetchList();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      internalNote: t('invites.noteLabel'),
      targetRoleHint: t('invites.targetRoleLabel'),
    });
    createFieldErrors.value = parsed.fieldErrors;
    createModalError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    createSubmitting.value = false;
  }
}

function openEditNoteModal(item: InviteLinkListItemDto): void {
  if (isMonitorFrozen.value || item.status === 'REVOKED') return;
  editingInvite.value = item;
  editNoteValue.value = item.internalNote;
  editNoteError.value = '';
  editNoteFieldErrors.value = {};
  editNoteVisible.value = true;
}

async function submitEditNote(): Promise<void> {
  if (!editingInvite.value) return;
  editNoteError.value = '';
  editNoteFieldErrors.value = {};
  const note = editNoteValue.value.trim();
  if (!note) {
    editNoteFieldErrors.value = { internalNote: t('invites.noteRequired') };
    return;
  }
  if (Array.from(note).length > 50) {
    editNoteFieldErrors.value = { internalNote: t('invites.noteTooLong') };
    return;
  }

  editNoteSubmitting.value = true;
  try {
    await updateStaffInviteNote(editingInvite.value.id, note);
    editNoteVisible.value = false;
    Toast({ message: t('invites.noteUpdated'), theme: 'success' });
    await fetchList();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      internalNote: t('invites.noteLabel'),
    });
    editNoteFieldErrors.value = parsed.fieldErrors;
    editNoteError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    editNoteSubmitting.value = false;
  }
}

function openRevokeModal(item: InviteLinkListItemDto): void {
  if (isMonitorFrozen.value || item.status !== 'UNUSED') return;
  revokingInvite.value = item;
  revokeError.value = '';
  revokeVisible.value = true;
}

async function submitRevoke(): Promise<void> {
  if (!revokingInvite.value) return;
  revokeError.value = '';
  revokeSubmitting.value = true;
  try {
    await revokeStaffInvite(revokingInvite.value.id);
    revokeVisible.value = false;
    Toast({ message: t('invites.revokeSuccess'), theme: 'success' });
    await fetchList();
  } catch (err) {
    const parsed = parseApiFormError(err);
    revokeError.value = parsed.summary || (err instanceof Error ? err.message : t('common.failed'));
  } finally {
    revokeSubmitting.value = false;
  }
}

function goTeacherProfileEdit(teacherProfileId: string): void {
  void router.push(`/${rolePrefix.value}/teachers/${encodeURIComponent(teacherProfileId)}/edit`);
}

watch(searchKeyword, (val) => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    searchTimer = null;
    debouncedKeyword.value = val.trim();
    page.value = 1;
    void fetchList();
  }, 300);
});

watch(rolePrefix, () => {
  syncPageHeader();
  void fetchList();
});

onMounted(() => {
  syncPageHeader();
  void fetchList();
  if (route.query.preset === 'teacher' && !isMonitorFrozen.value) {
    openCreateModal('teacher');
  }
});

onBeforeUnmount(() => {
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
  pageHeaderStore.reset();
});
</script>

<template>
  <div class="min-h-screen bg-white">
    <main class="mx-auto max-w-4xl space-y-4 px-4 py-4 pb-12">
      <!-- Page Action Bar -->
      <div class="flex h-14 items-center justify-between gap-3 border-b border-slate-100 pb-2">
        <div class="flex min-w-0 items-center gap-2">
          <button
            type="button"
            class="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-100"
            @click="router.push(`/${rolePrefix}/ops-todos`)"
          >
            <t-icon name="chevron-left" size="16px" />
            <span>{{ t('common.back') }}</span>
          </button>
          <h1 class="truncate text-[18px] font-bold tracking-tight text-slate-900">
            {{ t('invites.pageTitle') }}
          </h1>
        </div>
        <DreamButton
          variant="primary"
          size="sm"
          class="shrink-0"
          data-testid="invite-create-btn"
          :disabled="isMonitorFrozen"
          @click="openCreateModal()"
        >
          {{ t('invites.createBtn') }}
        </DreamButton>
      </div>

      <!-- Handover Frozen Banner -->
      <div
        v-if="isMonitorFrozen"
        class="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-[13px] font-medium text-amber-900"
      >
        {{ t('invites.frozenBanner') }}
      </div>

      <!-- Segmented Status Filter + Search -->
      <div class="space-y-3">
        <DreamFilterPills
          :model-value="statusFilter"
          :options="statusOptions"
          size="md"
          data-testid="invite-status-filter"
          @update:model-value="handleStatusChange"
        />
        <DreamFormInput
          v-model="searchKeyword"
          clearable
          maxlength="100"
          :placeholder="t('invites.searchPlaceholder')"
          data-testid="invite-search-input"
        >
          <template #prefix>
            <t-icon name="search" size="16px" class="text-slate-500" />
          </template>
        </DreamFormInput>
      </div>

      <!-- Error Notice -->
      <div
        v-if="errorMessage"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-700"
      >
        {{ errorMessage }}
      </div>

      <!-- Loading -->
      <div v-if="loading && items.length === 0" class="py-10 text-center text-[13px] text-slate-500">
        {{ t('common.loading') }}
      </div>

      <!-- Empty State -->
      <DreamCard
        v-else-if="!loading && items.length === 0"
        variant="neutral"
        padding="py-12 px-4 text-center"
      >
        <p class="text-[14px] font-medium text-slate-600">
          {{ debouncedKeyword ? t('invites.emptyFiltered') : t('invites.emptyList') }}
        </p>
      </DreamCard>

      <!-- Invite List -->
      <div v-else class="space-y-2.5">
        <DreamCard
          v-for="item in items"
          :key="item.id"
          :variant="cardVariant(item.status)"
          padding="p-4 space-y-2.5"
          :data-testid="`invite-card-${item.id}`"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="truncate text-[15px] font-bold text-slate-900">
                  {{ item.internalNote }}
                </span>
                <button
                  v-if="item.status !== 'REVOKED' && !isMonitorFrozen"
                  type="button"
                  class="inline-flex h-6 items-center gap-0.5 rounded-md border border-slate-200 bg-white px-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                  :aria-label="t('invites.editNoteBtn')"
                  @click="openEditNoteModal(item)"
                >
                  <t-icon name="edit" size="12px" />
                </button>
              </div>
              <div class="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                <span
                  :class="
                    item.targetRoleHint === 'teacher'
                      ? 'border-purple-200 bg-purple-50 text-purple-700'
                      : 'border-sky-200 bg-sky-50 text-sky-700'
                  "
                  class="rounded-full border px-2 py-0.5"
                >
                  {{
                    item.targetRoleHint === 'teacher'
                      ? t('invites.roleTeacher')
                      : t('invites.roleParent')
                  }}
                </span>
                <span
                  :class="statusBadgeClass(item.status)"
                  class="rounded-full border px-2 py-0.5"
                >
                  {{ statusLabel(item.status) }}
                </span>
                <span
                  v-if="isAdmin && item.createdByName"
                  class="font-medium text-slate-600"
                >
                  {{ t('invites.createdByLabel', { name: item.createdByName }) }}
                </span>
              </div>
            </div>
          </div>

          <!-- Registered Info (USED) -->
          <div
            v-if="item.status === 'USED'"
            class="space-y-1.5 rounded-xl border border-emerald-200/80 bg-white/80 p-3 text-[12px]"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="min-w-0 space-y-0.5">
                <div v-if="item.registeredNickname" class="font-semibold text-slate-900">
                  {{ item.registeredNickname }}
                </div>
                <div v-if="item.registeredEmail" class="truncate font-mono text-slate-700">
                  {{ item.registeredEmail }}
                </div>
              </div>
              <DreamButton
                v-if="item.registeredEmail"
                variant="compact-pill"
                tone="neutral"
                @click="copyText(item.registeredEmail)"
              >
                {{ t('invites.copyEmailBtn') }}
              </DreamButton>
            </div>
            <div v-if="item.usedAt" class="text-[11px] text-slate-500">
              {{ t('invites.usedAtLabel', { time: formatDateTime(item.usedAt) }) }}
            </div>
          </div>

          <!-- Timestamps for UNUSED / REVOKED -->
          <div v-else class="text-[11px] text-slate-500">
            <span v-if="item.status === 'REVOKED' && item.revokedAt">
              {{ t('invites.revokedAtLabel', { time: formatDateTime(item.revokedAt) }) }}
            </span>
            <span v-else>
              {{ t('invites.createdAtLabel', { time: formatDateTime(item.createdAt) }) }}
            </span>
          </div>

          <!-- Card Actions -->
          <div class="flex flex-wrap items-center gap-2 border-t border-slate-200/70 pt-2.5">
            <template v-if="item.status === 'UNUSED'">
              <DreamButton
                variant="compact-pill"
                tone="indigo"
                @click="copyText(resolveFullInviteUrl(item))"
              >
                {{ t('invites.copyLinkBtn') }}
              </DreamButton>
              <DreamButton
                variant="compact-pill"
                tone="neutral"
                @click="copyText(buildInviteGuideMessage(item))"
              >
                {{ t('invites.copyGuideBtn') }}
              </DreamButton>
              <DreamButton
                variant="compact-pill"
                tone="rose"
                :disabled="isMonitorFrozen"
                @click="openRevokeModal(item)"
              >
                {{ t('invites.revokeBtn') }}
              </DreamButton>
            </template>

            <DreamButton
              v-if="item.status === 'USED' && item.teacherProfileId"
              variant="compact-pill"
              tone="indigo"
              :data-testid="`invite-go-teacher-${item.id}`"
              @click="goTeacherProfileEdit(item.teacherProfileId)"
            >
              {{ t('invites.goTeacherProfile') }}
            </DreamButton>
          </div>
        </DreamCard>
      </div>

      <!-- Pagination -->
      <div
        v-if="total > PAGE_SIZE"
        class="flex items-center justify-between gap-2 pt-2 text-[12px] text-slate-600"
      >
        <span>
          {{ t('invites.pageSummary', { page, totalPages, total }) }}
        </span>
        <div class="flex items-center gap-2">
          <DreamButton
            variant="secondary"
            size="sm"
            :disabled="page <= 1 || loading"
            @click="goPage(page - 1)"
          >
            {{ t('invites.prevPage') }}
          </DreamButton>
          <DreamButton
            variant="secondary"
            size="sm"
            :disabled="page >= totalPages || loading"
            @click="goPage(page + 1)"
          >
            {{ t('invites.nextPage') }}
          </DreamButton>
        </div>
      </div>
    </main>

    <!-- Create Invite Modal -->
    <DreamModal
      v-model:visible="createModalVisible"
      :title="createdInvite ? t('invites.createSuccessTitle') : t('invites.createModalTitle')"
      :subtitle="createdInvite ? '' : t('invites.createModalSubtitle')"
      :error-message="createModalError"
    >
      <!-- Form View -->
      <div v-if="!createdInvite" class="space-y-4">
        <div class="space-y-1.5">
          <label class="block text-[12px] font-bold text-slate-600">
            {{ t('invites.targetRoleLabel') }}
          </label>
          <div class="grid grid-cols-1 gap-2">
            <button
              type="button"
              data-testid="invite-role-parent"
              :class="[
                'rounded-xl border px-3.5 py-2.5 text-left text-[13px] font-semibold transition',
                createForm.targetRoleHint === 'parent'
                  ? 'border-indigo-500 bg-indigo-50 text-indigo-900 ring-1 ring-indigo-500'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100',
              ]"
              @click="createForm.targetRoleHint = 'parent'"
            >
              {{ t('invites.roleParentOption') }}
            </button>
            <button
              type="button"
              data-testid="invite-role-teacher"
              :class="[
                'rounded-xl border px-3.5 py-2.5 text-left text-[13px] font-semibold transition',
                createForm.targetRoleHint === 'teacher'
                  ? 'border-indigo-500 bg-indigo-50 text-indigo-900 ring-1 ring-indigo-500'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100',
              ]"
              @click="createForm.targetRoleHint = 'teacher'"
            >
              {{ t('invites.roleTeacherOption') }}
            </button>
          </div>
        </div>

        <DreamFormInput
          v-model="createForm.internalNote"
          required
          maxlength="50"
          :label="t('invites.noteLabel')"
          :placeholder="t('invites.notePlaceholder')"
          :error="createFieldErrors.internalNote"
          data-testid="invite-note-input"
        />
      </div>

      <!-- Delivery View after creation -->
      <div v-else class="space-y-3" data-testid="invite-delivery-view">
        <p class="text-[12px] leading-relaxed text-slate-600">
          {{ t('invites.createSuccessHint') }}
        </p>
        <div class="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 space-y-2">
          <div class="break-all font-mono text-[12px] text-slate-900">
            {{ resolveFullInviteUrl(createdInvite) }}
          </div>
          <div class="flex flex-wrap gap-2">
            <DreamButton
              variant="primary"
              size="sm"
              data-testid="invite-copy-guide-btn"
              @click="copyText(buildInviteGuideMessage(createdInvite))"
            >
              {{ t('invites.copyGuideBtn') }}
            </DreamButton>
            <DreamButton
              variant="secondary"
              size="sm"
              @click="copyText(resolveFullInviteUrl(createdInvite))"
            >
              {{ t('invites.copyLinkBtn') }}
            </DreamButton>
          </div>
        </div>
      </div>

      <template #footer>
        <template v-if="!createdInvite">
          <DreamButton variant="secondary" @click="createModalVisible = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            :loading="createSubmitting"
            :disabled="createSubmitting"
            data-testid="invite-submit-create-btn"
            @click="submitCreate"
          >
            {{ createSubmitting ? t('invites.creatingBtn') : t('invites.submitCreateBtn') }}
          </DreamButton>
        </template>
        <template v-else>
          <DreamButton variant="secondary" @click="resetCreateModalForAnother">
            {{ t('invites.createAnotherBtn') }}
          </DreamButton>
          <DreamButton variant="primary" @click="createModalVisible = false">
            {{ t('invites.closeBtn') }}
          </DreamButton>
        </template>
      </template>
    </DreamModal>

    <!-- Edit Note Modal -->
    <DreamModal
      v-model:visible="editNoteVisible"
      :title="t('invites.editNoteTitle')"
      :error-message="editNoteError"
    >
      <DreamFormInput
        v-model="editNoteValue"
        required
        maxlength="50"
        :label="t('invites.noteLabel')"
        :placeholder="t('invites.notePlaceholder')"
        :error="editNoteFieldErrors.internalNote"
      />
      <template #footer>
        <DreamButton variant="secondary" @click="editNoteVisible = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="primary"
          :loading="editNoteSubmitting"
          :disabled="editNoteSubmitting"
          @click="submitEditNote"
        >
          {{ t('common.save') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Revoke Confirm Modal -->
    <DreamModal
      v-model:visible="revokeVisible"
      :title="t('invites.revokeConfirmTitle')"
      :error-message="revokeError"
    >
      <p class="text-[13px] leading-relaxed text-slate-700">
        {{ t('invites.revokeConfirmDesc') }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" @click="revokeVisible = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          :loading="revokeSubmitting"
          :disabled="revokeSubmitting"
          @click="submitRevoke"
        >
          {{ t('invites.revokeConfirmBtn') }}
        </DreamButton>
      </template>
    </DreamModal>
  </div>
</template>
