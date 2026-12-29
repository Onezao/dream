<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import DreamButton from '../../components/ui/DreamButton.vue';
import DreamCard from '../../components/ui/DreamCard.vue';
import DreamFormInput from '../../components/ui/DreamFormInput.vue';
import DreamModal from '../../components/ui/DreamModal.vue';
import { parseApiFormError } from '../../utils/apiError';
import { usePriceTierStore } from '../../stores/priceTier';
import { formatPriceTierWithPoints } from '../../utils/priceTierDisplay';
import {
  createAdminPriceTier,
  deleteAdminPriceTier,
  listAdminPriceTiers,
  toggleAdminPriceTierStatus,
  type PriceTierDto,
} from '../../api/staff';

const { t, locale } = useI18n();
const priceTierStore = usePriceTierStore();

const RECOMMENDED_ICONS = ['🍬', '🍭', '⭐', '💎', '👑', '🔥', '🚀', '🌸', '🎯', '🏅'];

const loading = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const successMessage = ref('');
const tiers = ref<PriceTierDto[]>([]);

const activeTiers = computed(() =>
  tiers.value
    .filter((tier) => tier.status === 'ACTIVE')
    .slice()
    .sort((a, b) => a.points - b.points)
);

const disabledTiers = computed(() =>
  tiers.value
    .filter((tier) => tier.status !== 'ACTIVE')
    .slice()
    .sort((a, b) => a.points - b.points)
);

const showCreateModal = ref(false);
const createModalError = ref('');
const createFieldErrors = ref<Record<string, string>>({});
const createForm = ref({
  points: 10,
  icon: '🍬',
});

type ConfirmActionType = 'disable' | 'enable' | 'delete';
const showConfirmModal = ref(false);
const confirmActionType = ref<ConfirmActionType>('disable');
const confirmTargetTier = ref<PriceTierDto | null>(null);
const confirmModalError = ref('');

async function loadTiers(): Promise<void> {
  loading.value = true;
  errorMessage.value = '';
  try {
    tiers.value = await listAdminPriceTiers();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    loading.value = false;
  }
}

function openCreateModal(): void {
  createForm.value = { points: 10, icon: '🍬' };
  createModalError.value = '';
  createFieldErrors.value = {};
  showCreateModal.value = true;
}

async function submitCreate(): Promise<void> {
  createModalError.value = '';
  const errors: Record<string, string> = {};
  const pts = Number(createForm.value.points);
  const icon = createForm.value.icon.trim();
  if (!Number.isInteger(pts) || pts < 1 || pts > 200) {
    errors.points = t('staff.validationPointsRange');
  }
  if (!icon || /\d/.test(icon)) {
    errors.icon = t('errors.INVALID_PRICE_TIER_ICON');
  }
  if (Object.keys(errors).length > 0) {
    createFieldErrors.value = errors;
    createModalError.value = Object.values(errors)[0];
    return;
  }

  saving.value = true;
  createFieldErrors.value = {};
  successMessage.value = '';
  try {
    await createAdminPriceTier({
      points: pts,
      icon,
      labelZh: `${pts}积分`,
      labelEn: `${pts} Pts`,
    });
    showCreateModal.value = false;
    createForm.value = { points: 10, icon: '🍬' };
    successMessage.value = t('staff.tierCreated');
    await Promise.all([loadTiers(), priceTierStore.forceRefresh()]);
  } catch (err) {
    const parsed = parseApiFormError(err, {
      points: t('staff.pointsLabel'),
      icon: t('staff.tierIconLabel'),
    });
    createFieldErrors.value = parsed.fieldErrors;
    createModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

function openConfirmModal(action: ConfirmActionType, tier: PriceTierDto): void {
  confirmActionType.value = action;
  confirmTargetTier.value = tier;
  confirmModalError.value = '';
  showConfirmModal.value = true;
}

const confirmModalTitle = computed(() => {
  if (confirmActionType.value === 'disable') return t('staff.tierDisableConfirmTitle');
  if (confirmActionType.value === 'enable') return t('staff.tierEnableConfirmTitle');
  return t('staff.tierDeleteConfirmTitle');
});

const confirmModalDesc = computed(() => {
  const tier = confirmTargetTier.value;
  const label = tier
    ? formatPriceTierWithPoints(tier.points, locale.value, tier.icon)
    : '';
  if (confirmActionType.value === 'disable') {
    return t('staff.tierDisableConfirmDesc', { label });
  }
  if (confirmActionType.value === 'enable') {
    return t('staff.tierEnableConfirmDesc', { label });
  }
  return t('staff.tierDeleteConfirmDesc', { label });
});

async function submitConfirmAction(): Promise<void> {
  const tier = confirmTargetTier.value;
  if (!tier) return;
  saving.value = true;
  confirmModalError.value = '';
  errorMessage.value = '';
  successMessage.value = '';
  try {
    if (confirmActionType.value === 'delete') {
      await deleteAdminPriceTier(tier.id);
      successMessage.value = t('common.success');
    } else {
      const nextStatus = confirmActionType.value === 'disable' ? 'DISABLED' : 'ACTIVE';
      await toggleAdminPriceTierStatus(tier.id, nextStatus);
      successMessage.value = t('staff.tierStatusUpdated');
    }
    showConfirmModal.value = false;
    confirmTargetTier.value = null;
    await Promise.all([loadTiers(), priceTierStore.forceRefresh()]);
  } catch (err) {
    confirmModalError.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    saving.value = false;
  }
}

onMounted(() => {
  void loadTiers();
});
</script>

<template>
  <div class="min-h-screen bg-white">
    <div class="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h1 class="text-[18px] font-bold tracking-tight text-slate-900">
          {{ t('staff.priceTierTitle') }}
        </h1>
        <DreamButton variant="primary" @click="openCreateModal">
          {{ t('staff.addPriceTier') }}
        </DreamButton>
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

      <div v-if="loading" class="py-8 text-center text-sm text-slate-500">
        {{ t('common.loading') }}
      </div>

      <div v-if="!loading" class="space-y-5">
        <!-- Active Tiers Section -->
        <section class="space-y-2">
          <div class="px-1">
            <h2 class="text-[14px] font-bold text-slate-900">
              {{ t('staff.tierActive') }}
              <span class="text-slate-500">({{ activeTiers.length }})</span>
            </h2>
            <p class="mt-0.5 text-[12px] font-medium text-slate-500">
              {{ t('staff.tierActiveSectionHint') }}
            </p>
          </div>

          <div v-if="activeTiers.length" class="space-y-2">
            <DreamCard
              v-for="tier in activeTiers"
              :key="tier.id"
              variant="neutral"
              padding="p-4"
              class="flex flex-wrap items-center justify-between gap-3"
            >
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="text-[16px] font-bold text-slate-900">
                    {{ formatPriceTierWithPoints(tier.points, locale, tier.icon) }}
                  </span>
                  <span
                    class="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[12px] font-bold text-emerald-700"
                  >
                    {{ t('staff.tierActive') }}
                  </span>
                </div>
              </div>

              <div class="flex items-center gap-1.5">
                <DreamButton
                  variant="compact-pill"
                  tone="rose"
                  :disabled="saving"
                  @click="openConfirmModal('disable', tier)"
                >
                  {{ t('staff.disableTier') }}
                </DreamButton>
                <DreamButton
                  variant="compact-pill"
                  tone="amber"
                  :disabled="saving"
                  @click="openConfirmModal('delete', tier)"
                >
                  {{ t('staff.deleteTier') }}
                </DreamButton>
              </div>
            </DreamCard>
          </div>

          <div
            v-else
            class="rounded-2xl border border-dashed border-slate-200 py-8 text-center text-sm text-slate-500"
          >
            {{ t('staff.emptyTiers') }}
          </div>
        </section>

        <!-- Disabled Tiers Section -->
        <section class="space-y-2">
          <div class="px-1">
            <h2 class="text-[14px] font-bold text-slate-900">
              {{ t('staff.tierDisabled') }}
              <span class="text-slate-500">({{ disabledTiers.length }})</span>
            </h2>
            <p class="mt-0.5 text-[12px] font-medium text-slate-500">
              {{ t('staff.tierDisabledSectionHint') }}
            </p>
          </div>

          <div v-if="disabledTiers.length" class="space-y-2">
            <DreamCard
              v-for="tier in disabledTiers"
              :key="tier.id"
              variant="archived"
              padding="p-4"
              class="flex flex-wrap items-center justify-between gap-3"
            >
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="text-[16px] font-bold text-slate-900">
                    {{ formatPriceTierWithPoints(tier.points, locale, tier.icon) }}
                  </span>
                  <span
                    class="rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-[12px] font-bold text-slate-600"
                  >
                    {{ t('staff.tierDisabled') }}
                  </span>
                </div>
              </div>

              <div class="flex items-center gap-1.5">
                <DreamButton
                  variant="compact-pill"
                  tone="indigo"
                  :disabled="saving"
                  @click="openConfirmModal('enable', tier)"
                >
                  {{ t('staff.enableTier') }}
                </DreamButton>
                <DreamButton
                  variant="compact-pill"
                  tone="amber"
                  :disabled="saving"
                  @click="openConfirmModal('delete', tier)"
                >
                  {{ t('staff.deleteTier') }}
                </DreamButton>
              </div>
            </DreamCard>
          </div>

          <div
            v-else
            class="rounded-2xl border border-dashed border-slate-200 py-8 text-center text-sm text-slate-500"
          >
            {{ t('staff.emptyTiers') }}
          </div>
        </section>
      </div>
    </div>

    <!-- Create Tier Modal -->
    <DreamModal
      v-model:visible="showCreateModal"
      :title="t('staff.addPriceTier')"
      :error-message="createModalError"
    >
      <div class="space-y-3.5">
        <div class="flex items-end gap-2">
          <div class="min-w-0 flex-1">
            <DreamFormInput
              v-model="createForm.points"
              type="number"
              inputmode="numeric"
              required
              :label="t('staff.pointsLabel')"
              :placeholder="t('staff.pointsPlaceholder')"
              :error="createFieldErrors.points"
            />
          </div>
          <span class="flex h-11 shrink-0 items-center px-1 text-[14px] font-semibold text-slate-600">
            {{ t('orders.pointsUnit') }}
          </span>
        </div>

        <div class="space-y-2">
          <div class="px-0.5 text-[12px] font-bold text-slate-600">
            {{ t('staff.tierIconQuickPickLabel') }}
          </div>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="emoji in RECOMMENDED_ICONS"
              :key="emoji"
              type="button"
              :class="[
                'flex h-10 w-10 items-center justify-center rounded-xl border text-[18px] transition',
                createForm.icon === emoji
                  ? 'border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500'
                  : 'border-slate-200 bg-white hover:bg-slate-50',
              ]"
              @click="createForm.icon = emoji"
            >
              {{ emoji }}
            </button>
          </div>
          <DreamFormInput
            v-model="createForm.icon"
            required
            :label="t('staff.tierIconLabel')"
            :placeholder="t('staff.tierIconPlaceholder')"
            :error="createFieldErrors.icon"
          />
        </div>

        <div class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[12px] text-slate-600">
          <div class="font-medium text-slate-500">
            {{ t('staff.tierPreviewLabel') }}
          </div>
          <div class="mt-0.5 text-[14px] font-bold text-slate-900">
            {{ formatPriceTierWithPoints(Number(createForm.points) || 0, locale, createForm.icon) }}
          </div>
        </div>

        <div class="space-y-1 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[12px] font-medium leading-relaxed text-amber-900">
          <div>· {{ t('staff.tierCreateRule1') }}</div>
          <div>· {{ t('staff.tierCreateRule2') }}</div>
          <div>· {{ t('staff.tierCreateRule3') }}</div>
        </div>
      </div>

      <template #footer>
        <DreamButton variant="secondary" @click="showCreateModal = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="primary"
          :disabled="saving"
          :loading="saving"
          @click="submitCreate"
        >
          {{ saving ? t('common.saving') : t('common.confirm') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Toggle Status / Delete Confirmation Modal -->
    <DreamModal
      v-model:visible="showConfirmModal"
      :title="confirmModalTitle"
      :error-message="confirmModalError"
    >
      <p class="text-[14px] leading-relaxed text-slate-700">
        {{ confirmModalDesc }}
      </p>

      <template #footer>
        <DreamButton variant="secondary" @click="showConfirmModal = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          :variant="confirmActionType === 'enable' ? 'primary' : 'danger'"
          :disabled="saving"
          :loading="saving"
          @click="submitConfirmAction"
        >
          {{ saving ? t('common.saving') : t('common.confirm') }}
        </DreamButton>
      </template>
    </DreamModal>
  </div>
</template>
