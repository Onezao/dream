<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import DreamButton from '../../components/ui/DreamButton.vue';
import DreamFormInput from '../../components/ui/DreamFormInput.vue';
import DreamModal from '../../components/ui/DreamModal.vue';
import { parseApiFormError } from '../../utils/apiError';
import {
  createAdminPriceTier,
  deleteAdminPriceTier,
  listAdminPriceTiers,
  toggleAdminPriceTierStatus,
  type PriceTierDto,
} from '../../api/staff';

const { t } = useI18n();

const loading = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const successMessage = ref('');
const tiers = ref<PriceTierDto[]>([]);

const showCreateModal = ref(false);
const createModalError = ref('');
const createFieldErrors = ref<Record<string, string>>({});
const createForm = ref({
  points: 10,
  labelZh: '',
  labelEn: '',
});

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
  createForm.value = { points: 10, labelZh: '', labelEn: '' };
  createModalError.value = '';
  createFieldErrors.value = {};
  showCreateModal.value = true;
}

async function submitCreate(): Promise<void> {
  createModalError.value = '';
  const errors: Record<string, string> = {};
  const pts = Number(createForm.value.points);
  if (!Number.isInteger(pts) || pts < 1 || pts > 200) {
    errors.points = t('staff.validationPointsRange');
  }
  if (!createForm.value.labelZh.trim()) {
    errors.labelZh = t('staff.validationLabelZhRequired');
  }
  if (!createForm.value.labelEn.trim()) {
    errors.labelEn = t('staff.validationLabelEnRequired');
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
      labelZh: createForm.value.labelZh.trim(),
      labelEn: createForm.value.labelEn.trim(),
    });
    showCreateModal.value = false;
    createForm.value = { points: 10, labelZh: '', labelEn: '' };
    successMessage.value = t('staff.tierCreated');
    await loadTiers();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      points: t('staff.pointsLabel'),
      labelZh: t('staff.labelZh'),
      labelEn: t('staff.labelEn'),
    });
    createFieldErrors.value = parsed.fieldErrors;
    createModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

async function handleToggleStatus(tier: PriceTierDto): Promise<void> {
  saving.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    const nextStatus = tier.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
    await toggleAdminPriceTierStatus(tier.id, nextStatus);
    successMessage.value = t('staff.tierStatusUpdated');
    await loadTiers();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    saving.value = false;
  }
}

async function handleDeleteTier(id: string): Promise<void> {
  saving.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    await deleteAdminPriceTier(id);
    successMessage.value = t('common.success');
    await loadTiers();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    saving.value = false;
  }
}

onMounted(() => {
  void loadTiers();
});
</script>

<template>
  <div class="mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-xl font-bold text-slate-900">{{ t('staff.priceTierTitle') }}</h1>
      <button
        type="button"
        class="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
        @click="openCreateModal"
      >
        {{ t('staff.addPriceTier') }}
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

    <div v-if="loading" class="py-8 text-center text-sm text-slate-500">
      {{ t('common.loading') }}
    </div>

    <div v-if="!loading" class="space-y-3">
      <div
        v-for="tier in tiers"
        :key="tier.id"
        class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4"
      >
        <div>
          <div class="flex items-center gap-2">
            <span class="text-base font-semibold text-slate-900">
              {{ tier.points }} · {{ tier.labelZh }} / {{ tier.labelEn }}
            </span>
            <span
              :class="
                tier.status === 'ACTIVE'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-slate-200 bg-slate-100 text-slate-600'
              "
              class="rounded-full border px-2.5 py-0.5 text-[11px] font-bold"
            >
              {{ tier.status === 'ACTIVE' ? t('staff.tierActive') : t('staff.tierDisabled') }}
            </span>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <button
            type="button"
            :disabled="saving"
            class="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            @click="handleToggleStatus(tier)"
          >
            {{ tier.status === 'ACTIVE' ? t('staff.disableTier') : t('staff.enableTier') }}
          </button>
          <button
            type="button"
            :disabled="saving"
            class="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
            @click="handleDeleteTier(tier.id)"
          >
            {{ t('staff.deleteTier') }}
          </button>
        </div>
      </div>

      <div
        v-if="tiers.length === 0"
        class="rounded-2xl border border-dashed border-slate-200 py-12 text-center text-sm text-slate-500"
      >
        {{ t('staff.emptyTiers') }}
      </div>
    </div>

    <!-- Create Tier Modal -->
    <DreamModal
      v-model:visible="showCreateModal"
      :title="t('staff.addPriceTier')"
      :error-message="createModalError"
    >
      <div class="space-y-3.5">
        <DreamFormInput
          v-model="createForm.points"
          type="number"
          inputmode="numeric"
          required
          :label="t('staff.pointsLabel')"
          :placeholder="t('staff.pointsPlaceholder')"
          :error="createFieldErrors.points"
        />

        <DreamFormInput
          v-model="createForm.labelZh"
          required
          :label="t('staff.labelZh')"
          :placeholder="t('staff.labelZhPlaceholder')"
          :error="createFieldErrors.labelZh"
        />

        <DreamFormInput
          v-model="createForm.labelEn"
          required
          :label="t('staff.labelEn')"
          :placeholder="t('staff.labelEnPlaceholder')"
          :error="createFieldErrors.labelEn"
        />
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
  </div>
</template>
