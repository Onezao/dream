<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="max-w-2xl mx-auto px-4 py-4 pb-10 space-y-4">
    <!-- Greeting & Teaching Cycle Header -->
    <section class="px-1">
      <div class="min-w-0">
        <h2 class="text-[18px] font-bold tracking-tight text-slate-900 truncate">
          {{ greetingTitle }}
        </h2>
        <p v-if="cycle" class="mt-0.5 text-[12px] font-medium text-slate-600 truncate">
          {{
            t('workspaceShell.teachingCycleLabel', {
              week: cycle.currentCycle.weekIndex,
              start: cycle.currentCycle.startDate,
              end: cycle.currentCycle.endDate,
            })
          }}
        </p>
      </div>
    </section>

    <!-- Parent Quick King Tiles -->
    <section>
      <div class="grid grid-cols-4 gap-2">
        <button
          v-for="item in familyQuickTiles"
          :key="item.id"
          type="button"
          class="relative flex flex-col items-center gap-1 rounded-xl border border-slate-200 bg-slate-50/70 px-0.5 py-2 transition active:scale-95"
          @click="handleTileClick(item.to)"
        >
          <span
            class="relative grid h-8 w-8 place-items-center rounded-full border border-slate-200 bg-white text-indigo-600"
          >
            <t-icon :name="item.icon" size="16px" />
            <span
              v-if="item.to === '/parent/teachers' && !authStore.canBrowseParentHall"
              data-testid="home-tile-book-lock"
              class="absolute -right-1 -top-1 grid h-4 w-4 place-items-center rounded-full border border-slate-200 bg-white text-slate-600"
            >
              <t-icon name="lock-on" size="10px" />
            </span>
          </span>
          <span class="max-w-full truncate text-[12px] font-semibold text-slate-700">
            {{ t(item.labelKey) }}
          </span>
        </button>
      </div>
    </section>

    <!-- Family Home Feed Section -->
    <FamilyHomeFeedSection />
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import { useParentBrowseGateStore } from '../../stores/parentBrowseGate';
import {
  fetchTeachingCycle,
  type TeachingCycleDto,
} from '../../api/workspace';
import FamilyHomeFeedSection from '../../components/workspace/FamilyHomeFeedSection.vue';
import { buildFamilyQuickTiles } from '../../components/workspace/quickTiles';

const { t } = useI18n();
const router = useRouter();
const authStore = useAuthStore();
const gateStore = useParentBrowseGateStore();

function handleTileClick(targetPath: string): void {
  if (targetPath === '/parent/teachers') {
    void gateStore.requestBrowseNavigation(router, targetPath);
    return;
  }
  void router.push(targetPath);
}

const cycle = ref<TeachingCycleDto | null>(null);

const greetingTitle = computed(() => {
  const displayName = authStore.userInfo?.nickname || authStore.userInfo?.username;
  return displayName ? t('home.greeting', { name: displayName }) : t('home.greetingDefault');
});

const familyQuickTiles = buildFamilyQuickTiles('/parent/schedule');

onMounted(async () => {
  try {
    cycle.value = await fetchTeachingCycle();
  } catch {
    // Ignore transient teaching cycle errors
  }
});
</script>
