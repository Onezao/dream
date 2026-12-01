<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="max-w-2xl mx-auto px-4 py-4 pb-10 space-y-4">
    <DreamCard variant="neutral" padding="p-4 space-y-3">
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-[16px] font-bold text-slate-900">
          {{ pageTitle }}
        </h2>
        <span
          v-if="cycle"
          class="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700"
        >
          {{
            t('workspaceShell.teachingCycleLabel', {
              week: cycle.currentCycle.weekIndex,
              start: cycle.currentCycle.startDate,
              end: cycle.currentCycle.endDate,
            })
          }}
        </span>
      </div>
      <p class="text-[12px] text-slate-600 leading-relaxed">
        {{ t('home.comingSoon') }}
      </p>
    </DreamCard>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { fetchTeachingCycle, type TeachingCycleDto } from '../../api/workspace';
import { DreamCard } from '../../components/ui';

const { t } = useI18n();
const route = useRoute();
const cycle = ref<TeachingCycleDto | null>(null);

const pageTitle = computed(() =>
  route.meta.titleKey ? t(String(route.meta.titleKey)) : t('nav.home')
);

onMounted(async () => {
  try {
    cycle.value = await fetchTeachingCycle();
  } catch {
    // Ignore transient cycle error
  }
});
</script>
