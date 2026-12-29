/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { listPriceTierCatalog, type PriceTierDto } from '../api/staff';
import { useAuthStore } from './auth';

function currentMinuteBucket(): number {
  return Math.floor(Date.now() / 60_000);
}

function sortByPointsAsc(items: PriceTierDto[]): PriceTierDto[] {
  return [...items].sort((a, b) => a.points - b.points);
}

export const usePriceTierStore = defineStore('priceTier', () => {
  const tiers = ref<PriceTierDto[]>([]);
  const minuteBucket = ref<number | null>(null);
  const loading = ref(false);
  let loadPromise: Promise<PriceTierDto[]> | null = null;

  const byPoints = computed<Map<number, PriceTierDto>>(() => {
    const map = new Map<number, PriceTierDto>();
    for (const tier of tiers.value) {
      map.set(tier.points, tier);
    }
    return map;
  });

  const byId = computed<Map<string, PriceTierDto>>(() => {
    const map = new Map<string, PriceTierDto>();
    for (const tier of tiers.value) {
      map.set(tier.id, tier);
    }
    return map;
  });

  const activeTiers = computed<PriceTierDto[]>(() =>
    sortByPointsAsc(tiers.value.filter((tier) => tier.status === 'ACTIVE'))
  );

  function reset(): void {
    tiers.value = [];
    minuteBucket.value = null;
    loading.value = false;
    loadPromise = null;
  }

  async function fetchCatalog(): Promise<PriceTierDto[]> {
    const authStore = useAuthStore();
    if (!authStore.isLoggedIn || authStore.primaryRole === 'teacher') {
      reset();
      return [];
    }

    if (loadPromise) {
      return loadPromise;
    }

    loading.value = true;
    const targetBucket = currentMinuteBucket();
    const requestPromise = listPriceTierCatalog()
      .then((result) => {
        // Guard against workspace switch / logout during in-flight request
        if (!authStore.isLoggedIn || authStore.primaryRole === 'teacher') {
          reset();
          return [];
        }
        const sorted = sortByPointsAsc(Array.isArray(result) ? result : []);
        tiers.value = sorted;
        minuteBucket.value = targetBucket;
        return sorted;
      })
      .finally(() => {
        loading.value = false;
        if (loadPromise === requestPromise) {
          loadPromise = null;
        }
      });

    loadPromise = requestPromise;
    return requestPromise;
  }

  async function ensureLoaded(): Promise<PriceTierDto[]> {
    const authStore = useAuthStore();
    if (!authStore.isLoggedIn || authStore.primaryRole === 'teacher') {
      reset();
      return [];
    }

    const bucket = currentMinuteBucket();
    if (minuteBucket.value === bucket && tiers.value.length > 0) {
      return tiers.value;
    }

    return fetchCatalog();
  }

  async function forceRefresh(): Promise<PriceTierDto[]> {
    minuteBucket.value = null;
    return fetchCatalog();
  }

  return {
    tiers,
    minuteBucket,
    loading,
    byPoints,
    byId,
    activeTiers,
    ensureLoaded,
    forceRefresh,
    reset,
  };
});
