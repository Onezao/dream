<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="mx-auto max-w-2xl space-y-3 px-4 py-4 pb-10">
    <DreamCard v-if="loading" variant="neutral" padding="p-6 text-center">
      <div class="text-[13px] font-medium text-slate-600">
        {{ t('common.loading') }}
      </div>
    </DreamCard>

    <DreamCard v-else-if="!doc" variant="neutral" padding="p-6 text-center space-y-3">
      <div class="text-[14px] font-bold text-slate-800">
        {{ t('policies.pageTitle') }}
      </div>
      <router-link
        to="/policies"
        class="inline-flex items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"
      >
        {{ t('common.back') }}
      </router-link>
    </DreamCard>

    <template v-else>
      <DreamCard variant="neutral" padding="p-4 space-y-1.5">
        <h1 class="text-[17px] font-extrabold text-slate-900">
          {{ doc.title }}
        </h1>
        <div class="text-[12px] font-medium text-slate-600">
          {{
            t('policies.versionMeta', {
              version: doc.version,
              date: doc.effectiveDate,
            })
          }}
        </div>
      </DreamCard>

      <DreamCard
        v-for="(section, idx) in doc.sections"
        :key="section.id"
        variant="neutral"
        padding="p-4 space-y-2.5"
      >
        <h2
          v-if="!(idx === 0 && section.title === doc.title)"
          class="text-[15px] font-bold text-slate-900"
        >
          {{ section.title }}
        </h2>
        <div class="space-y-2">
          <HelpBlockItem
            v-for="(block, bIdx) in section.blocks"
            :key="bIdx"
            :block="block"
          />
        </div>
      </DreamCard>
    </template>
  </main>
</template>

<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import HelpBlockItem from '../../components/help/HelpBlockItem.vue';
import { DreamCard } from '../../components/ui';
import { usePageHeaderStore } from '../../stores/pageHeader';
import { loadPolicyDocument, type ResolvedPolicyDocument } from '../../utils/policyLoader';

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const pageHeaderStore = usePageHeaderStore();

const loading = ref(false);
const doc = ref<ResolvedPolicyDocument | null>(null);

async function fetchPolicyContent(): Promise<void> {
  const rawKey = typeof route.params.key === 'string' ? route.params.key : '';
  loading.value = true;
  try {
    doc.value = await loadPolicyDocument(rawKey, locale.value);
    if (doc.value) {
      pageHeaderStore.setOverride({
        title: doc.value.title,
        showBack: true,
        onBack: () => {
          if (window.history.length > 1) {
            router.back();
            return;
          }
          void router.push('/policies');
        },
      });
    } else {
      pageHeaderStore.reset();
    }
  } finally {
    loading.value = false;
  }
}

watch(
  () => [route.params.key, locale.value],
  () => {
    void fetchPolicyContent();
  },
  { immediate: true }
);

onUnmounted(() => {
  pageHeaderStore.reset();
});
</script>
