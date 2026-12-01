<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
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

async function submitCreate(): Promise<void> {
  saving.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    await createAdminPriceTier({
      points: Number(createForm.value.points),
      labelZh: createForm.value.labelZh.trim(),
      labelEn: createForm.value.labelEn.trim(),
    });
    showCreateModal.value = false;
    createForm.value = { points: 10, labelZh: '', labelEn: '' };
    successMessage.value = t('staff.tierCreated');
    await loadTiers();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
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
        class="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-700"
        @click="showCreateModal = true"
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
        class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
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
              class="rounded-full border px-2.5 py-0.5 text-xs font-medium"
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
    <div
      v-if="showCreateModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
    >
      <div class="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl">
        <h2 class="text-lg font-semibold text-slate-900">{{ t('staff.addPriceTier') }}</h2>
        <div class="space-y-3">
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-700">
              {{ t('staff.pointsLabel') }}
            </label>
            <input
              v-model.number="createForm.points"
              type="number"
              min="1"
              max="200"
              :placeholder="t('staff.pointsPlaceholder')"
              class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-700">
              {{ t('staff.labelZh') }}
            </label>
            <input
              v-model="createForm.labelZh"
              type="text"
              :placeholder="t('staff.labelZhPlaceholder')"
              class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-slate-700">
              {{ t('staff.labelEn') }}
            </label>
            <input
              v-model="createForm.labelEn"
              type="text"
              :placeholder="t('staff.labelEnPlaceholder')"
              class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button
            type="button"
            class="rounded-xl border border-slate-200 px-4 py-2 text-sm text-slate-700"
            @click="showCreateModal = false"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            type="button"
            :disabled="saving || !createForm.labelZh.trim() || !createForm.labelEn.trim()"
            class="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            @click="submitCreate"
          >
            {{ saving ? t('common.saving') : t('common.confirm') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
