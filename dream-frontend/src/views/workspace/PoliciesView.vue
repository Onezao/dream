<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="max-w-2xl mx-auto px-4 py-4 pb-10 space-y-4">
    <DreamCard variant="neutral" padding="p-4 space-y-3">
      <h2 class="text-[16px] font-bold text-slate-900">
        {{ t('policies.pageTitle') }}
      </h2>
      <div v-if="loading" class="py-4 text-center text-[12px] text-slate-600">
        {{ t('common.loading') }}
      </div>
      <div v-else class="space-y-2.5">
        <a
          v-for="item in policyItems"
          :key="item.key"
          :href="item.doc.url"
          target="_blank"
          rel="noopener noreferrer"
          class="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 transition hover:bg-slate-50"
        >
          <div class="min-w-0">
            <div class="text-[14px] font-bold text-slate-900">{{ item.label }}</div>
            <div class="text-[12px] text-slate-600">
              {{
                t('policies.versionMeta', {
                  version: item.doc.version,
                  date: item.doc.effectiveDate,
                })
              }}
            </div>
          </div>
          <t-icon name="chevron-right" size="18px" class="text-slate-500 shrink-0" />
        </a>
      </div>
    </DreamCard>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { fetchCurrentPolicies, type PolicySummaryDto } from '../../api/workspace';
import { DreamCard } from '../../components/ui';

const { t } = useI18n();
const loading = ref(false);
const policies = ref<PolicySummaryDto | null>(null);

const policyItems = computed(() => {
  if (!policies.value) return [];
  return [
    { key: 'about', label: t('policies.about'), doc: policies.value.about },
    { key: 'terms', label: t('policies.terms'), doc: policies.value.terms },
    { key: 'privacy', label: t('policies.privacy'), doc: policies.value.privacy },
  ];
});

onMounted(async () => {
  loading.value = true;
  try {
    policies.value = await fetchCurrentPolicies();
  } catch {
    // Keep empty state on transient error
  } finally {
    loading.value = false;
  }
});
</script>
